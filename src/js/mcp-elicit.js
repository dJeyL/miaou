// ── Questions d'un serveur MCP en cours d'appel (élicitation) ─────────────────
// Révision 2026-07-28 : un outil qui a besoin d'une réponse de l'utilisateur
// (une approbation, une précision) ne la demande plus par une requête du
// serveur vers le client ; il rend un `InputRequiredResult` à la place de son
// résultat — `{ resultType: 'input_required', inputRequests: { <clé>: { method,
// params } }, requestState }` — et le client REJOUE l'appel avec
// `inputResponses` (mêmes clés) et `requestState` tel quel. Rien n'est en vol
// côté serveur entre les deux : l'humain prend le temps qu'il veut, dans la
// limite de la validité du `requestState` (600 s derrière le proxy).
//
// MIAOU ne déclare que l'élicitation en mode formulaire, et seulement sur
// `tools/call` (`mcpToolCallCapabilities`, appelé par `callRemoteTool`) : un
// `elicitation/create` est la seule question qu'il sache poser. La boucle de
// rejeu vit dans `callRemoteTool` (mcp.js) ; ce fichier porte les purs (lecture
// de la question, réponse tirée du formulaire) et la carte posée dans le fil.
//
// Une génération écrit dans SA conversation (piège 28) : la question est rangée
// par conversation, peinte seulement si celle-ci est affichée, et repeinte quand
// on y revient (`renderMcpQuestionCard`, appelé au rebranchement de l’écran).
// Ailleurs, un toast et la pastille d'activité `asking` y mènent.
//
// Aucun bouton n'a le focus : la carte ne prend pas la main sur le composer, où
// un message tapé pendant la question part en interjection (file du lot Q) et
// attend la fin de l'appel. Rien n'est envoyé sans clic.

const MCP_ELICIT_METHOD = 'elicitation/create';

// Capacités déclarées sur un `tools/call` d'une conversation racine.
const MCP_ELICITATION_CAPABILITIES = { elicitation: { form: {} } };

// Rounds de questions pour UN appel. Un outil en pose une, parfois deux ; au-delà,
// c'est une boucle (serveur qui redemande sans fin), coupée net.
const MCP_INPUT_ROUNDS_MAX = 8;

// Rejeux refusés en `-32602` (question expirée, proxy redémarré) tolérés pour
// UN appel. Chacun repose la question ; un troisième refus n'est plus une
// expiration mais un serveur qui rejette ce que MIAOU renvoie.
const MCP_INPUT_EXPIRED_REPLAYS_MAX = 2;

// Valeurs de choix d'une approbation, comprises par MIAOU. Ailleurs, la valeur
// est affichée telle que le serveur la nomme (titre du schéma, sinon brute).
const MCP_CHOICE_LABELS = {
  once: 'Autoriser cette fois',
  conversation: 'Toujours dans cette conversation',
  refuse: 'Refuser',
};

// Verdict d'une question, porté par l'ack (`approval`, persisté) et lu en queue.
const MCP_APPROVAL_LABELS = {
  once: 'autorisé une fois',
  conversation: 'accordé pour la conversation',
  refuse: 'refusé',
  declined: 'refusé',
  sent: 'réponse envoyée',
  stopped: 'question abandonnée',
};

// ── Purs ──────────────────────────────────────────────────────────────────────

// Capacités client d'un `tools/call`. Un agent n'en déclare aucune : personne ne
// regarde son fil, et une question y attendrait sans fin. Le serveur répond
// alors `-32021`, rendu au modèle par `mcpQuestionUnavailableText`. Ce que le
// mode de la conversation libère passe sans question, agent compris.
// Sans conversation (appel hors génération), pas de fil où poser la question :
// rien n'est déclaré non plus.
function mcpToolCallCapabilities(ctx) {
  const convId = mcpQuestionConvId(ctx);
  if (convId == null) return {};
  const conv = convId && typeof loadConversation === 'function' ? loadConversation(convId) : null;
  if (conv && typeof isAgentConversation === 'function' && isAgentConversation(conv)) return {};
  return JSON.parse(JSON.stringify(MCP_ELICITATION_CAPABILITIES));
}

function mcpQuestionConvId(ctx) {
  if (typeof toolCtx === 'function') return toolCtx(ctx).convId;
  return ctx && ctx.convId != null ? ctx.convId : null;
}

function mcpIsInputRequired(result) {
  return !!(result && typeof result === 'object' && result.resultType === 'input_required');
}

// Questions d'un InputRequiredResult, dans l'ordre des clés : [{ key, method, params }].
function mcpInputRequestsOf(result) {
  const reqs = result && result.inputRequests;
  if (!reqs || typeof reqs !== 'object' || Array.isArray(reqs)) return [];
  return Object.keys(reqs).map(key => {
    const r = reqs[key] || {};
    return { key: key, method: typeof r.method === 'string' ? r.method : '', params: (r.params && typeof r.params === 'object') ? r.params : {} };
  });
}

// Paramètres du rejeu : ceux de l'appel d'origine, plus les réponses et l'état
// reçu, tel quel (`undefined` s'il manque : le serveur n'en a pas posé).
function mcpReplayParams(base, responses, requestState) {
  const p = Object.assign({}, base, { inputResponses: responses });
  if (typeof requestState === 'string') p.requestState = requestState;
  return p;
}

function _elicitOptions(prop) {
  if (Array.isArray(prop.enum)) {
    const names = Array.isArray(prop.enumNames) ? prop.enumNames : [];
    return prop.enum.filter(v => typeof v === 'string').map((v, i) => ({ value: v, label: typeof names[i] === 'string' && names[i] ? names[i] : v }));
  }
  const alts = Array.isArray(prop.oneOf) ? prop.oneOf : (Array.isArray(prop.anyOf) ? prop.anyOf : null);
  if (alts && alts.every(a => a && typeof a.const === 'string')) {
    return alts.map(a => ({ value: a.const, label: typeof a.title === 'string' && a.title ? a.title : a.const }));
  }
  return null;
}

// Champ du schéma d'élicitation → champ de formulaire, ou null si MIAOU ne sait
// pas le présenter. Le schéma est un sous-ensemble plat de JSON Schema (pas
// d'imbrication) : chaînes (énumérées ou libres), nombres, booléens, tableaux de
// chaînes énumérées.
function _elicitField(name, prop, required) {
  if (!prop || typeof prop !== 'object') return null;
  const f = {
    name: name,
    title: typeof prop.title === 'string' && prop.title ? prop.title : name,
    description: typeof prop.description === 'string' ? prop.description : '',
    required: required,
  };
  if (prop.default !== undefined) f.default = prop.default;
  const type = prop.type;
  if (type === 'string' || (type === undefined && _elicitOptions(prop))) {
    const opts = _elicitOptions(prop);
    if (opts) { if (!opts.length) return null; f.kind = 'enum'; f.options = opts; return f; }
    f.kind = 'text';
    return f;
  }
  if (type === 'number' || type === 'integer') {
    f.kind = type;
    if (typeof prop.minimum === 'number') f.minimum = prop.minimum;
    if (typeof prop.maximum === 'number') f.maximum = prop.maximum;
    return f;
  }
  if (type === 'boolean') { f.kind = 'boolean'; return f; }
  if (type === 'array' && prop.items && typeof prop.items === 'object') {
    const opts = _elicitOptions(prop.items);
    if (!opts || !opts.length) return null;
    f.kind = 'multi';
    f.options = opts;
    return f;
  }
  return null;
}

// Question `elicitation/create` → { message, fields } ou null (mode URL, schéma
// illisible, champ que MIAOU ne sait pas présenter). Null = la question n'est pas
// posée : mieux vaut un appel en échec qu'un formulaire qui ne demande pas tout.
function normalizeElicitationForm(params) {
  const p = params || {};
  if (p.mode !== undefined && p.mode !== 'form') return null;
  const schema = p.requestedSchema;
  if (!schema || typeof schema !== 'object' || !schema.properties || typeof schema.properties !== 'object') return null;
  const required = Array.isArray(schema.required) ? schema.required : [];
  const fields = [];
  for (const name of Object.keys(schema.properties)) {
    const f = _elicitField(name, schema.properties[name], required.indexOf(name) >= 0);
    if (!f) return null;
    fields.push(f);
  }
  return { message: typeof p.message === 'string' ? p.message : '', fields: fields };
}

// La question n'est qu'un choix (un seul champ, énuméré, requis) : elle se
// présente en boutons, un par valeur, sans bouton « Envoyer ». C'est la forme
// d'une approbation.
function elicitationChoiceField(form) {
  if (!form || form.fields.length !== 1) return null;
  const f = form.fields[0];
  return f.kind === 'enum' && f.required ? f : null;
}

// Libellé d'un bouton de choix : celui de MIAOU pour une valeur qu'il comprend,
// sinon celui du serveur.
function elicitationChoiceLabel(option) {
  return Object.prototype.hasOwnProperty.call(MCP_CHOICE_LABELS, option.value) ? MCP_CHOICE_LABELS[option.value] : option.label;
}

// Valeurs saisies → `content` d'un ElicitResult, ou { error } nommant le premier
// champ fautif. `values[name]` : chaîne pour text/enum/number/integer, booléen,
// tableau de chaînes pour multi. Un champ facultatif laissé vide est omis.
function elicitationContentFrom(form, values) {
  const v = values || {};
  const content = {};
  for (const f of form.fields) {
    const raw = v[f.name];
    if (f.kind === 'boolean') { content[f.name] = !!raw; continue; }
    if (f.kind === 'multi') {
      const arr = Array.isArray(raw) ? raw.filter(x => f.options.some(o => o.value === x)) : [];
      if (!arr.length && f.required) return { error: 'Champ requis : ' + f.title + '.' };
      if (arr.length) content[f.name] = arr;
      continue;
    }
    const s = typeof raw === 'string' ? raw.trim() : '';
    if (!s) {
      if (f.required) return { error: 'Champ requis : ' + f.title + '.' };
      continue;
    }
    if (f.kind === 'enum') {
      if (!f.options.some(o => o.value === s)) return { error: 'Valeur inattendue : ' + f.title + '.' };
      content[f.name] = s;
      continue;
    }
    if (f.kind === 'number' || f.kind === 'integer') {
      const n = Number(s.replace(',', '.'));
      if (!isFinite(n) || (f.kind === 'integer' && Math.floor(n) !== n)) {
        return { error: (f.kind === 'integer' ? 'Nombre entier attendu : ' : 'Nombre attendu : ') + f.title + '.' };
      }
      if (f.minimum !== undefined && n < f.minimum) return { error: f.title + ' : au moins ' + f.minimum + '.' };
      if (f.maximum !== undefined && n > f.maximum) return { error: f.title + ' : au plus ' + f.maximum + '.' };
      content[f.name] = n;
      continue;
    }
    content[f.name] = s;
  }
  return { content: content };
}

// Verdict à porter sur l'ack pour une réponse donnée. Une approbation garde sa
// valeur (once, conversation, refuse) ; tout autre envoi vaut `sent`.
function elicitationVerdict(form, response) {
  if (!response || response.action === 'decline' || response.action === 'cancel') return 'declined';
  const choice = elicitationChoiceField(form);
  if (choice) {
    const val = response.content && response.content[choice.name];
    if (val === 'once' || val === 'conversation' || val === 'refuse') return val;
  }
  return 'sent';
}

function mcpApprovalLabel(verdict) {
  return Object.prototype.hasOwnProperty.call(MCP_APPROVAL_LABELS, verdict) ? MCP_APPROVAL_LABELS[verdict] : '';
}

// Qui pose la question : l'upstream pour un outil agrégé par un proxy
// (`local__write` → `local`), sinon le serveur configuré.
function mcpQuestionAsker(serverName, toolName) {
  const t = String(toolName || '');
  const i = t.indexOf('__');
  return i > 0 ? t.slice(0, i) : String(serverName || '');
}

// Textes rendus au modèle (pas d'insécable : lus par le modèle, cf. mcp.js).
function mcpQuestionStoppedText(fullName) {
  return 'Appel de ' + fullName + ' non abouti : il attendait une réponse de l\'utilisateur à une question, et la génération a été arrêtée avant.';
}
function mcpQuestionUnreadableText(fullName, what) {
  return 'Appel de ' + fullName + ' non abouti : le serveur a posé une question que MIAOU ne sait pas présenter (' + what + ').';
}
function mcpInputRoundsExceededText(fullName) {
  return 'Appel de ' + fullName + ' interrompu : le serveur a reposé des questions plus de ' + MCP_INPUT_ROUNDS_MAX + ' fois de suite.';
}
function mcpQuestionUnavailableText(fullName, ctx) {
  const convId = mcpQuestionConvId(ctx);
  const conv = convId && typeof loadConversation === 'function' ? loadConversation(convId) : null;
  const agent = !!(conv && typeof isAgentConversation === 'function' && isAgentConversation(conv));
  return agent
    ? 'Appel de ' + fullName + ' refusé : cette action demande l\'accord de l\'utilisateur, qu\'un agent ne peut pas obtenir. Rien n\'a été fait. Signale-le dans ton compte rendu : la conversation principale peut la refaire.'
    : 'Appel de ' + fullName + ' refusé : cette action demande l\'accord de l\'utilisateur, et ce serveur ne reçoit pas la capacité de le demander. Rien n\'a été fait.';
}

// ── Questions en attente, par conversation ───────────────────────────────────

// convId → [{ id, serverName, toolName, asker, form, expired, resolve }]. Une
// génération exécute ses appels d'outils l'un après l'autre : en pratique une
// seule question par conversation, la file n'est qu'une défense.
const _mcpQuestions = new Map();
let _mcpQuestionSeq = 0;

function mcpQuestionPendingFor(convId) {
  const q = _mcpQuestions.get(convId);
  return !!(q && q.length);
}

// Pose les questions d'un InputRequiredResult et attend les réponses.
// Rend { responses, verdict, grantCard } (responses = inputResponses du rejeu ;
// grantCard : carte de la question répondue « Toujours », ou null), ou
// { responses: null, text, verdict? } quand l'appel s'arrête là.
async function answerMcpInputRequests(server, toolName, result, ctx, opts) {
  const fullName = server.name + '__' + toolName;
  const o = opts || {};
  const reqs = mcpInputRequestsOf(result);
  if (!reqs.length) return { responses: null, text: mcpQuestionUnreadableText(fullName, 'aucune question lisible') };
  const responses = {};
  let verdict = null;
  let grantCard = null;
  let grantCut = null;
  for (const r of reqs) {
    if (r.method !== MCP_ELICIT_METHOD) return { responses: null, text: mcpQuestionUnreadableText(fullName, r.method || 'méthode absente') };
    const form = normalizeElicitationForm(r.params);
    if (!form) return { responses: null, text: mcpQuestionUnreadableText(fullName, 'formulaire') };
    // Serveur `local` (mcp-local-card.js) : données de la carte riche, jointes
    // par le proxy au résultat sous la clé de la question, et mode de la
    // conversation de ce round (pour dire qu'un plafond l'a ramené).
    // Serveur `local` : jugé sur le dernier statut lisible (comme le `_meta`
    // de l'appel, A2), pas sur la carte `ok` : une question sans carte riche
    // n'offre alors que « Refuser » (A5).
    const local = typeof localCallMetaFor === 'function' && localCallMetaFor(server, toolName, ctx) !== null;
    const card = local && typeof localQuestionCardOf === 'function' ? localQuestionCardOf(result, r.key) : null;
    // Coupe d'un accord par préfixe (E13), écrite par la carte élargie
    // (wireLocalPrefix) : même objet dans l'entrée de la file.
    const grant = { cut: null };
    const answer = await askMcpQuestion(mcpQuestionConvId(ctx), {
      serverName: server.name, toolName: toolName, asker: mcpQuestionAsker(server.name, toolName),
      form: form, expired: !!o.expired,
      local: local,
      card: card,
      grant: grant,
      convMode: local && typeof localStateFor === 'function' ? localStateFor(ctx).mode : null,
    });
    if (!answer) return { responses: null, text: mcpQuestionStoppedText(fullName), verdict: 'stopped' };
    responses[r.key] = answer;
    // Le refus d'une question l'emporte sur l'accord d'une autre : c'est lui
    // qui décide de l'appel.
    const v = elicitationVerdict(form, answer);
    if (!verdict || v === 'refuse' || v === 'declined') verdict = v;
    // Carte de la question répondue « Toujours » : l'accord d'une commande en
    // tire sa commande, son dossier et son réseau (noteLocalGrant).
    if (v === 'conversation' && card) { grantCard = card; grantCut = grant.cut; }
  }
  return { responses: responses, verdict: verdict, grantCard: grantCard, grantCut: grantCut };
}

// Enregistre une question et rend la promesse de sa réponse (ElicitResult), ou
// null si elle est abandonnée (génération arrêtée).
function askMcpQuestion(convId, spec) {
  // Stop déjà demandé (relecture A6) : la question n'est pas posée, l'appel
  // rend la main comme une question abandonnée.
  if (typeof isStopRequested === 'function' && isStopRequested(convId)) return Promise.resolve(null);
  return new Promise(resolve => {
    const entry = Object.assign({ id: 'mcpq-' + (++_mcpQuestionSeq) + Math.random().toString(36).slice(2, 6), resolve: resolve }, spec);
    const list = _mcpQuestions.get(convId) || [];
    list.push(entry);
    _mcpQuestions.set(convId, list);
    onMcpQuestionsChanged(convId);
  });
}

function _settleMcpQuestion(convId, id, answer) {
  const list = _mcpQuestions.get(convId);
  if (!list) return;
  const i = list.findIndex(e => e.id === id);
  if (i < 0) return;
  const entry = list[i];
  list.splice(i, 1);
  if (!list.length) _mcpQuestions.delete(convId);
  entry.resolve(answer);
  onMcpQuestionsChanged(convId);
}

// Abandon des questions d'une conversation (Stop) : l'appel rend la main sans
// rien renvoyer au serveur.
function cancelMcpQuestions(convId) {
  const list = _mcpQuestions.get(convId);
  if (!list || !list.length) return;
  _mcpQuestions.delete(convId);
  for (const e of list) e.resolve(null);
  onMcpQuestionsChanged(convId);
}

// ── Surfaces ──────────────────────────────────────────────────────────────────

function mcpQuestionToastKey(convId) { return 'mcp-question:' + convId; }

// Point unique après tout changement de la file : carte, toast, pastilles.
function onMcpQuestionsChanged(convId) {
  if (typeof document === 'undefined') return;
  renderMcpQuestionCard();
  syncMcpQuestionToast(convId);
  if (typeof syncActivityBadges === 'function') syncActivityBadges();
  if (typeof renderConvList === 'function') renderConvList();
}

// Après un changement de conversation affichée : la carte suit l'écran, les
// questions des autres conversations passent en toast.
function syncMcpQuestionSurfaces() {
  if (typeof document === 'undefined') return;
  renderMcpQuestionCard();
  for (const convId of _mcpQuestions.keys()) syncMcpQuestionToast(convId);
}

// Toast : seulement quand la conversation qui attend n'est pas affichée.
function syncMcpQuestionToast(convId) {
  if (typeof showToast !== 'function') return;
  const list = _mcpQuestions.get(convId);
  if (!list || !list.length || convId === currentConvId) { dismissToast(mcpQuestionToastKey(convId)); return; }
  const conv = typeof loadConversation === 'function' ? loadConversation(convId) : null;
  showToast({
    key: mcpQuestionToastKey(convId), level: 'warn', theme: 'services', persistent: true,
    text: list[0].asker + ' attend une réponse dans ' + toastTitleOf(convId) + '.',
    action: conv ? { label: 'Ouvrir la conversation', run: function() { gotoAgentInventoryRow(conv); } } : null,
  });
}

// Carte de la question en tête de file de la conversation AFFICHÉE, au bas du
// fil. Idempotente : réconcilie le DOM avec la file, appelée au rebranchement
// de l'écran comme à chaque changement de la file.
function renderMcpQuestionCard() {
  if (typeof document === 'undefined') return;
  const thread = document.getElementById('thread');
  if (!thread) return;
  const list = currentConvId != null ? _mcpQuestions.get(currentConvId) : null;
  const head = list && list.length ? list[0] : null;
  for (const old of thread.querySelectorAll('.mcp-question-wrap')) {
    if (!head || old.dataset.qid !== head.id) old.remove();
  }
  if (head && !thread.querySelector('.mcp-question-wrap')) {
    const wrap = buildMcpQuestionCard(currentConvId, head);
    thread.appendChild(wrap);
    wrap.scrollIntoView({ behavior: motionReduced() ? 'auto' : 'smooth', block: 'nearest' });
  }
  if (head) dismissToast(mcpQuestionToastKey(currentConvId));
  if (typeof syncConfirmOverlay === 'function') syncConfirmOverlay();
}

function buildMcpQuestionCard(convId, q) {
  const wrap = document.createElement('div');
  wrap.className = 'memory-proposals mcp-question-wrap';
  wrap.dataset.conv = String(convId);
  wrap.dataset.qid = q.id;
  const card = document.createElement('div');
  card.className = 'proposal-card mcp-question';
  wrap.appendChild(card);

  const choice = elicitationChoiceField(q.form);
  const opts = choice ? choice.options.filter(opt => mcpChoiceSupported(q, opt.value)) : null;
  // Carte riche d'un serveur `local` (mcp-local-card.js) : elle remplace le
  // message, qui n'en est que le texte de repli.
  const view = q.card && choice && typeof localQuestionView === 'function'
    ? localQuestionView(q.card, q.convMode, opts.map(o => o.value)) : null;
  let parts = null;
  if (view) {
    card.classList.add('local-question');
    parts = buildLocalCardParts(q, view);
    card.appendChild(parts.head);
  } else {
    const head = document.createElement('div');
    head.className = 'mcp-q-head';
    const icon = document.createElement('span');
    icon.className = 'mcp-q-icon';
    icon.innerHTML = ICON_WRENCH;   // SVG statique author-controlled
    const title = document.createElement('span');
    title.className = 'mcp-q-title';
    title.textContent = q.asker + ' demande une réponse';
    const chip = document.createElement('span');
    chip.className = 'mcp-q-chip';
    chip.textContent = 'serveur MCP · ' + q.serverName;
    head.appendChild(icon); head.appendChild(title); head.appendChild(chip);
    card.appendChild(head);
  }

  if (q.expired) {
    const note = document.createElement('div');
    note.className = 'mcp-q-expired';
    note.textContent = 'La question précédente a expiré (ou le serveur a redémarré) : le serveur la repose, à relire avant de répondre.';
    card.appendChild(note);
  }
  if (parts) {
    card.appendChild(parts.body);
  } else if (q.form.message) {
    const msg = document.createElement('div');
    msg.className = 'mcp-q-message';
    msg.textContent = q.form.message;   // texte d'un serveur
    card.appendChild(msg);
    if (q.local) {
      const fb = document.createElement('div');
      fb.className = 'mcp-q-fallback';
      fb.textContent = 'Détail structuré non reçu : texte du serveur, tel quel.';
      card.appendChild(fb);
    }
  }

  const err = document.createElement('div');
  err.className = 'mcp-q-error';
  err.hidden = true;
  const actions = document.createElement('div');
  actions.className = 'mcp-q-actions';
  const settle = answer => _settleMcpQuestion(convId, q.id, answer);
  if (choice) {
    // Boutons, un par valeur. « Toujours dans cette conversation » n'est offert
    // que si MIAOU sait garder l'accord (mcpChoiceSupported) : sinon le bouton
    // promettrait ce qui n'arrive pas.
    opts.forEach((opt, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mb-btn' + (i === 0 && opt.value !== 'refuse' ? ' primary' : '');
      b.textContent = elicitationChoiceLabel(opt);
      b.addEventListener('click', () => {
        const c = {}; c[choice.name] = opt.value;
        settle({ action: 'accept', content: c });
      });
      actions.appendChild(b);
    });
    if (!opts.some(opt => opt.value === 'refuse')) actions.appendChild(_mcpDeclineBtn(settle));
    if (view && view.why) {
      const why = document.createElement('span');
      why.className = 'mcp-q-why';
      why.textContent = view.why;
      if (typeof appendLocalWhyWarn === 'function') appendLocalWhyWarn(why, view.whyWarn);
      actions.appendChild(why);
      // Commande : lien « élargir… » vers l'accord par préfixe (E13).
      if (view.prefix && typeof wireLocalPrefix === 'function') wireLocalPrefix(q, view, card, why);
    }
  } else {
    const formEl = buildElicitationFormEl(q.form, q.id);
    card.appendChild(formEl);
    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'mb-btn primary';
    send.textContent = 'Envoyer';
    send.addEventListener('click', () => {
      const r = elicitationContentFrom(q.form, readElicitationFormValues(formEl, q.form));
      if (r.error) { err.textContent = r.error; err.hidden = false; return; }
      settle({ action: 'accept', content: r.content });
    });
    actions.appendChild(send);
    actions.appendChild(_mcpDeclineBtn(settle));
    const why = document.createElement('span');
    why.className = 'mcp-q-why';
    why.textContent = 'Formulaire tiré de la question du serveur. Rien n’est envoyé sans clic.';
    actions.appendChild(why);
  }
  card.appendChild(err);
  card.appendChild(actions);
  return wrap;
}

function _mcpDeclineBtn(settle) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mb-btn';
  b.textContent = 'Refuser';
  b.addEventListener('click', () => settle({ action: 'decline' }));
  return b;
}

// Le choix `conversation` engage MIAOU à garder l'accord et à le renvoyer : il
// n'est offert que là où ce geste existe.
function mcpChoiceSupported(q, value) {
  // Question d'un serveur `local` arrivée sans sa carte (A5) : le texte de
  // repli peut être forgé ou coupé, rien ne s'y approuve — « Refuser » seul.
  if (q && q.local && !q.card) return value === 'refuse';
  if (value !== 'conversation') return true;
  return typeof mcpGrantSupported === 'function' && mcpGrantSupported(q);
}

function buildElicitationFormEl(form, qid) {
  const box = document.createElement('div');
  box.className = 'mcp-q-form';
  form.fields.forEach((f, idx) => {
    const name = qid + '-' + idx;
    if (f.kind === 'enum' || f.kind === 'multi') {
      const fs = document.createElement('fieldset');
      fs.className = 'mcp-q-radios';
      fs.dataset.field = f.name;
      const lg = document.createElement('legend');
      lg.textContent = f.title + (f.required ? '' : ' (facultatif)');
      fs.appendChild(lg);
      for (const opt of f.options) {
        const lb = document.createElement('label');
        const inp = document.createElement('input');
        inp.type = f.kind === 'enum' ? 'radio' : 'checkbox';
        inp.name = name;
        inp.value = opt.value;
        if (f.kind === 'enum' ? f.default === opt.value : (Array.isArray(f.default) && f.default.indexOf(opt.value) >= 0)) inp.checked = true;
        lb.appendChild(inp);
        lb.appendChild(document.createTextNode(opt.label));
        fs.appendChild(lb);
      }
      _appendFieldHint(fs, f);
      box.appendChild(fs);
      return;
    }
    const lb = document.createElement('label');
    lb.className = f.kind === 'boolean' ? 'mcp-q-check' : 'mcp-q-field';
    lb.dataset.field = f.name;
    const inp = document.createElement('input');
    if (f.kind === 'boolean') {
      inp.type = 'checkbox';
      inp.checked = f.default === true;
      lb.appendChild(inp);
      lb.appendChild(document.createTextNode(f.title));
    } else {
      inp.type = 'text';
      if (f.kind === 'number' || f.kind === 'integer') inp.inputMode = f.kind === 'integer' ? 'numeric' : 'decimal';
      if (f.default !== undefined && f.default !== null) inp.value = String(f.default);
      lb.appendChild(document.createTextNode(f.title + (f.required ? '' : ' (facultatif)')));
      lb.appendChild(inp);
    }
    _appendFieldHint(lb, f);
    box.appendChild(lb);
  });
  return box;
}

function _appendFieldHint(el, f) {
  if (!f.description) return;
  const d = document.createElement('span');
  d.className = 'mcp-q-hint';
  d.textContent = f.description;
  el.appendChild(d);
}

function readElicitationFormValues(formEl, form) {
  const values = {};
  for (const f of form.fields) {
    const el = formEl.querySelector('[data-field="' + CSS.escape(f.name) + '"]');
    if (!el) continue;
    if (f.kind === 'enum') {
      const c = el.querySelector('input:checked');
      values[f.name] = c ? c.value : '';
    } else if (f.kind === 'multi') {
      values[f.name] = Array.from(el.querySelectorAll('input:checked')).map(i => i.value);
    } else if (f.kind === 'boolean') {
      values[f.name] = el.querySelector('input').checked;
    } else {
      values[f.name] = el.querySelector('input').value;
    }
  }
  return values;
}
