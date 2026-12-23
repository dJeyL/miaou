/* ── aside.js ────────────────────────────────────────────────────────────────
   Aparté (`/btw`) : une question posée à côté de la conversation, avec tout son
   contexte, répondue dans le volet. Le fil n'en sait rien. Rien n'est écrit : un
   aparté vit en mémoire et disparaît au rechargement, sauf inséré dans le fil ou
   devenu une conversation. Spécification et mesures : docs/aside.md.

   Un aparté n'est PAS une génération : il n'entre jamais dans
   `_activeGenerations`, n'occupe pas sa conversation et se pose pendant qu'elle
   répond. Aucun outil n'y est exécuté, quoi que rende le modèle.
   ────────────────────────────────────────────────────────────────────────── */

// Posée devant CHAQUE question. Le texte est celui qui a été mesuré : deux
// modèles sur six ont quand même appelé un outil (docs/aside.md).
const ASIDE_FRAME = '<miaou_aside>\nQuestion posée en aparté, à côté de la conversation. Réponds-y directement et brièvement, ' +
  'à partir de ce que tu sais déjà. Aucun outil n\'est disponible pour cette réponse : n\'en appelle pas, et dis-le ' +
  'si la question en demanderait un.\n</miaou_aside>\n\n';
const ASIDE_PARTIAL_MARK = '[réponse en cours de rédaction]';
const ASIDE_PAINT_MS = 90;

// convId → { ctxBlock, items: [{ q, ts, a, status, error, model, server, truncated, call }] }
// status : 'waiting' | 'streaming' | 'done' | 'stopped' | 'error'
const _asides = new Map();
const _asideDrafts = new Map();        // convId → question en cours de frappe
const _asideEls = new WeakMap();       // item → { el, final } : état de vue, jamais sur l'item
let _asideShownConv = null;            // conversation peinte dans le volet
let _asideTimer = null;

// ── Purs ────────────────────────────────────────────────────────────────────

// `/btw`, seul ou suivi de la question. Rend la question ('' si seul), ou null.
function matchAsideCommand(literal) {
  const m = /^\/btw(?:\s+([\s\S]*))?$/.exec(String(literal == null ? '' : literal).trim());
  return m ? (m[1] || '').trim() : null;
}

function asideItemPending(it) { return it.status === 'waiting' || it.status === 'streaming'; }
function asideItemAnswered(it) { return !asideItemPending(it) && !!String(it.a || '').trim(); }
function asideAnswered(items) { return (items || []).filter(asideItemAnswered); }

// Messages de l'aparté : le fil tel qu'il part au modèle, puis les échanges déjà
// répondus, puis la question. Le fil finit TOUJOURS sur un assistant : en plein
// tour il s'arrête sur un message user ou un résultat d'outil, et deux user de
// suite (ou un user après un `tool`) sont refusés par les backends stricts.
function asideMessages(threadMsgs, partial, items, question, ctxBlock) {
  const out = (threadMsgs || []).slice();
  const text = String(partial || '').trim();
  const last = out[out.length - 1];
  if (text) out.push({ role: 'assistant', content: text + '\n\n' + ASIDE_PARTIAL_MARK });
  else if (last && last.role !== 'assistant') out.push({ role: 'assistant', content: ASIDE_PARTIAL_MARK });
  const past = asideAnswered(items);
  past.forEach(function(it, i) {
    out.push({ role: 'user', content: (i === 0 ? (ctxBlock || '') : '') + ASIDE_FRAME + it.q });
    out.push({ role: 'assistant', content: it.a });
  });
  out.push({ role: 'user', content: (past.length ? '' : (ctxBlock || '')) + ASIDE_FRAME + question });
  return out;
}

// Échanges répondus → messages d'un fil. Une réponse interrompue le reste, avec
// son bandeau « Continuer ». Une question sans réponse n'est pas reprise.
function asideThreadEntries(items) {
  const out = [];
  asideAnswered(items).forEach(function(it) {
    out.push({ role: 'user', content: it.q, ts: it.ts });
    const a = { role: 'assistant', content: it.a, model: it.model, ts: it.answeredAt || it.ts };
    if (it.server) a.server = it.server;
    if (it.truncated) a.truncated = true;
    out.push(a);
  });
  return out;
}

// Premier message d'une conversation tirée d'un aparté : ses échanges parlent
// d'un fil qu'elle n'a pas. Le renvoi permet au modèle de le lire ; la bulle ne
// montre que la question (`displayText`).
function asideSeededEntries(entries, convId) {
  if (!entries.length) return entries;
  const first = entries[0];
  const note = '<miaou_aside_origin>\nCette conversation prolonge un aparté né dans la conversation [conv_ref:' + convId + ']. ' +
    'Si une question porte sur son contenu, lis-la avec miaou__conv__get (id "' + convId + '", with_contents true).\n</miaou_aside_origin>\n\n';
  return [Object.assign({}, first, { content: note + first.content, displayText: first.content })].concat(entries.slice(1));
}

// ── État ────────────────────────────────────────────────────────────────────

function asideItems(convId) { const a = _asides.get(convId); return a ? a.items : []; }
function asidePending(convId) { return asideItems(convId).find(asideItemPending) || null; }
function asidesInFlight() {
  let n = 0;
  _asides.forEach(function(a) { n += a.items.filter(asideItemPending).length; });
  return n;
}

function dropAside(convId) {
  const it = asidePending(convId);
  _asides.delete(convId);
  _asideDrafts.delete(convId);
  if (it && it.call.abort) it.call.abort.abort();
}

// ── Question ────────────────────────────────────────────────────────────────

// Rend un refus à afficher, ou null si la question est partie.
function askAside(question) {
  const convId = currentConvId;
  const q = String(question || '').trim();
  if (!q) return null;
  if (!configured) return 'Aucun serveur de modèle n\'est configuré.';
  if (!convId) return 'Un aparté se pose à côté d\'une conversation' + NBSP + ': il faut d\'abord en ouvrir une.';
  if (asidePending(convId)) return 'L\'aparté répond déjà à une question. Attends sa réponse, ou arrête-la.';
  const gen = streamGenerationFor(convId);
  const target = gen ? { server: gen.server, model: gen.model } : activeTarget();
  let aside = _asides.get(convId);
  if (!aside) {
    // Date et modèle : figés à la première question, pour que les suivantes
    // gardent leur préfixe.
    aside = { ctxBlock: buildContextBlock([], target.model, undefined, { convId: convId, spaceId: activeSpaceId }), items: [] };
    _asides.set(convId, aside);
  }
  const item = {
    q: q, ts: Date.now(), a: '', status: 'waiting', error: '',
    model: target.model, server: (target.server || {}).name || '', serverId: (target.server || {}).id || '',
    // Porteur du serveur et de l'AbortController pour streamCompletion.
    call: { server: target.server || null, abort: null, stopped: false },
    throttle: null,   // attente d'une limite de débit (throttle.js)
  };
  const payload = asideRequest(convId, gen, target, aside, q);
  aside.items = aside.items.filter(function(it) { return asideItemAnswered(it); });   // les questions sans réponse cèdent la place
  aside.items.push(item);
  runAsideItem(convId, item, payload);
  renderAside();
  return null;
}

// Même composition que `dispatchSend`, pour tomber sur le même préfixe en cache :
// message système, fil, définitions d'outils identiques. Le contexte de la
// génération s'il y en a une (sa sélection MCP, sa trousse d'agent).
function asideRequest(convId, gen, target, aside, q) {
  const ctx = { convId: convId, spaceId: gen ? gen.spaceId : activeSpaceId };
  const thread = gen ? gen.thread : currentThread;
  pinConvMemories(ctx);   // memory.js
  const sys = buildSystemMessage(systemMessageParts(ctx));
  const msgs = expandThread(resolveRecallImages(resolveResourceRefs(thread)))
    .map(function(m) { return m && m._synthetic ? { role: m.role, content: m.content } : m; }).filter(Boolean);
  const lastUser = thread.filter(function(m) { return m.role === 'user'; }).pop();
  const images = lastUser && Array.isArray(lastUser.content) && lastUser.attachments
    ? lastUser.attachments.filter(function(a) { return a && a.kind === 'image'; }).map(formatAttachmentDescriptor) : undefined;
  return {
    messages: (sys.content ? [sys] : []).concat(asideMessages(msgs, gen && gen.partialContent, aside.items, q, aside.ctxBlock)),
    tools: toolDefsWithheld(ctx) ? undefined : toolDefinitions(gen && gen.agentTools, ctx),
    reasoningEffort: gen ? gen.reasoningEffort : activeReasoningEffort(),
    imageDescriptors: images,
    visionDisabled: !serverModelVisionEnabled(target.server, target.model),
  };
}

async function runAsideItem(convId, item, payload) {
  const call = function(tools) {
    return streamCompletion(payload.messages, {
      gen: item.call, model: item.model, purpose: 'aside', tools: tools,
      reasoningEffort: payload.reasoningEffort, imageDescriptors: payload.imageDescriptors, visionDisabled: payload.visionDisabled,
      onDelta: function(full) { item.a = full; item.status = 'streaming'; scheduleAsidePaint(convId); },
      onThrottle: function(info) { item.throttle = info; if (asideOnScreen(convId)) renderAside(); },
    });
  };
  try {
    let res = await call(payload.tools);
    // Les définitions d'outils sont envoyées pour le cache, jamais pour servir.
    // Un modèle qui en appelle un quand même est relancé UNE fois sans elles. Le
    // texte qui accompagnait l'appel est jeté : c'est une amorce (« Voici la
    // météo : »), pas une réponse.
    if (!res.aborted && res.toolCalls.length && !item.call.stopped) {
      item.a = '';
      item.status = 'waiting';
      if (asideOnScreen(convId)) renderAside();
      res = await call(undefined);
    }
    item.a = res.content;
    item.truncated = res.aborted || res.finishReason === 'length';
    if (item.a.trim()) item.status = res.aborted ? 'stopped' : 'done';
    else {
      item.status = item.call.stopped ? 'stopped' : 'error';
      item.error = item.call.stopped ? 'Arrêté avant la réponse.'
        : res.stalled ? 'Le serveur n\'a rien envoyé pendant trop longtemps.' : 'Le modèle n\'a rien répondu.';
    }
    if (res.stalled) setConnDot('err', item.serverId || null);
  } catch (e) {
    const detail = (e && e.message) || String(e);
    item.status = 'error';
    item.truncated = true;
    item.error = /^HTTP \d/.test(detail) ? detail : 'Erreur réseau' + NBSP + ': ' + detail;
    if (failureMeansBackendDown(e)) setConnDot('err', item.serverId || null);
  }
  item.answeredAt = Date.now();
  if (asideItems(convId).indexOf(item) < 0) return;   // effacé, ou conversation supprimée, pendant l'attente
  if (asideOnScreen(convId)) renderAside();
  else if (!item.call.stopped) toastAsideAnswered(convId, item);
}

function stopAside() {
  const it = asidePending(currentConvId);
  if (!it) return;
  it.call.stopped = true;
  if (it.call.abort) it.call.abort.abort();
}

// ── Sorties ─────────────────────────────────────────────────────────────────

// Pourquoi l'aparté ne peut pas rejoindre le fil maintenant, '' s'il le peut. En
// fin de fil seulement : une insertion au milieu décalerait les branches.
function asideInsertRefusal() {
  if (!asideAnswered(asideItems(currentConvId)).length) return 'Aucune réponse à reprendre pour l\'instant.';
  if (asidePending(currentConvId)) return 'L\'aparté est en train de répondre.';
  const busy = reclaimOccupation(currentConvId);
  if (busy === 'finished-agent') return 'Cet agent a terminé' + NBSP + ': sa conversation ne se modifie plus.';
  if (busy || sending || _sendResolving) return 'La conversation est occupée' + NBSP + ': insertion possible une fois la réponse terminée.';
  return '';
}

function insertAsideIntoThread() {
  if (asideInsertRefusal()) return;
  const entries = asideThreadEntries(asideItems(currentConvId));
  currentThread.push.apply(currentThread, entries);
  dropAside(currentConvId);
  persistCurrent();
  rerenderCurrentThread();
  _lastContextManifest = null;   // le fil a grandi sans envoi : retour à la simulation
  syncContextCounter();
  armIdleSummaryTimer();
  closeDock();   // sur mobile il couvre le fil où l'aparté vient d'arriver
}

function asideToConversation() {
  const from = currentConvId;
  const entries = asideThreadEntries(asideItems(from));
  if (!entries.length || asidePending(from)) return;
  const src = loadConversation(from) || {};
  const now = Date.now();
  const conv = {
    id: 'c' + now.toString(36) + Math.random().toString(36).slice(2, 8), title: '', timestamp: now, updatedAt: now,
    messages: projectThreadToMessages(asideSeededEntries(entries, from)), spaceId: src.spaceId || activeSpaceId,
  };
  if (currentConvModel) conv.model = currentConvModel;
  if (currentConvServerId) conv.serverId = currentConvServerId;
  if (currentConvReasoningEffort) conv.reasoningEffort = currentConvReasoningEffort;
  if (Array.isArray(currentConvMcpDisabled)) conv.mcpDisabled = currentConvMcpDisabled.slice();
  saveConversation(conv);
  maybeWriteSnippet(conv.id, conv.messages[0]);
  dropAside(from);
  closeDock();
  selectConv(conv.id, true);
}

function clearAside() {
  dropAside(currentConvId);
  renderAside();
  $('aside-text').focus();
}

// ── Volet ───────────────────────────────────────────────────────────────────

function asideOnScreen(convId) { return convId === currentConvId && dockShown('aside'); }

function openAside() {
  if (!currentConvId) return;
  openDock('aside');
  const ta = $('aside-text');
  // Le volet s'ouvre `visibility: hidden`, qui refuse le focus : au premier frame.
  requestAnimationFrame(function() { requestAnimationFrame(function() { if (dockShown('aside')) ta.focus({ preventScroll: true }); }); });
}

// `/btw` tapé dans la zone de saisie, génération en cours ou non.
function runAsideCommand(question) {
  const ta = $('composer-text');
  if (!currentConvId) { showComposerError('Un aparté se pose à côté d\'une conversation' + NBSP + ': il faut d\'abord en ouvrir une.'); return; }
  const refusal = question ? askAside(question) : null;
  if (refusal) { showComposerError(refusal); return; }
  ta.value = ''; ta.style.height = 'auto';
  clearComposerError();
  hideSkillAutocomplete();
  if (question) openDock('aside'); else openAside();
}

function onAsideKey(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!asidePending(currentConvId)) submitAside(); }
}
function onAsideInput() { autoGrow($('aside-text'), 0, 160); $('aside-error').hidden = true; syncAsideActions(); }
function onAsideSendBtn() { if (asidePending(currentConvId)) stopAside(); else submitAside(); }

function submitAside() {
  const ta = $('aside-text');
  const refusal = askAside(ta.value);
  const err = $('aside-error');
  err.textContent = refusal || '';
  err.hidden = !refusal;
  if (refusal || !ta.value.trim()) return;
  ta.value = '';
  autoGrow(ta, 0, 160);
  syncAsideActions();
}

function retryAside(item) {
  const err = $('aside-error');
  const refusal = askAside(item.q);
  err.textContent = refusal || '';
  err.hidden = !refusal;
}

// Le volet suit la conversation affichée ; sa question en cours de frappe reste
// avec celle qu'on quitte.
function onAsideConversationShown() {
  syncDock();
  if (_asideShownConv === currentConvId) { syncAsideActions(); return; }
  const ta = $('aside-text');
  if (_asideShownConv && ta.value.trim()) _asideDrafts.set(_asideShownConv, ta.value);
  else _asideDrafts.delete(_asideShownConv);
  _asideShownConv = currentConvId;
  ta.value = _asideDrafts.get(currentConvId) || '';
  $('aside-error').hidden = true;
  $('aside-list').replaceChildren();
  renderAside();
}

function scheduleAsidePaint(convId) {
  if (_asideTimer || !asideOnScreen(convId)) return;
  _asideTimer = setTimeout(function() { _asideTimer = null; renderAside(); }, ASIDE_PAINT_MS);
}

function renderAside() {
  const list = $('aside-list');
  if (!list || !list.replaceChildren) return;
  const items = asideItems(currentConvId);
  const box = $('aside-scroll');
  const follow = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const els = items.map(asideItemEl);
  // Jamais de réinsertion d'un nœud déjà en place : il rejouerait son animation
  // d'entrée et perdrait la sélection. L'ordre ne change que par la fin.
  Array.from(list.children).forEach(function(el) { if (els.indexOf(el) < 0) el.remove(); });
  els.forEach(function(el) { if (el.parentNode !== list) list.appendChild(el); });
  let deferred = false;
  items.forEach(function(it) { if (paintAsideItem(it)) deferred = true; });
  $('aside-intro').hidden = items.length > 0;
  syncAsideActions();
  if (follow) box.scrollTop = box.scrollHeight;
  if (deferred) scheduleAsidePaint(currentConvId);
}

function asideItemEl(item) {
  const known = _asideEls.get(item);
  if (known) return known.el;
  const el = document.createElement('div');
  el.className = 'aside-item';
  const q = document.createElement('div');
  q.className = 'aside-q';
  q.textContent = item.q;
  const a = document.createElement('div');
  a.className = 'msg assistant aside-a';
  const body = document.createElement('div');
  body.className = 'body';
  a.appendChild(body);
  const note = document.createElement('div');
  note.className = 'aside-note';
  el.append(q, a, note);
  _asideEls.set(item, { el: el, final: false });
  return el;
}

// Peint la réponse et sa ligne d'état. Rend true si une sélection de texte a fait
// différer le rendu.
function paintAsideItem(item) {
  const view = _asideEls.get(item);
  if (view.final) return false;
  const answer = view.el.querySelector('.aside-a');
  const body = answer.querySelector('.body');
  const note = view.el.querySelector('.aside-note');
  const pending = asideItemPending(item);
  let deferred = false;
  answer.hidden = !item.a.trim();
  if (!answer.hidden) {
    const res = renderStreamBlocks(answer, body, item.a, pending ? { caret: true } : { force: true, noHtml: true });
    deferred = res === 'deferred';
    if (!pending) { if (res === 'done') highlightUncolored(body); renderMermaidUnder(answer); }
  }
  note.className = 'aside-note' + (item.status === 'error' ? ' is-error' : '');
  if (item.status === 'waiting' && item.throttle) {
    if (!note.querySelector('.throttle')) note.textContent = '';
    renderThrottleRow(note, item.throttle, stopAside);
    note.hidden = false;
    return deferred;
  }
  note.textContent = '';
  if (item.status === 'waiting') {
    const dot = document.createElement('span');
    dot.className = 'waiter-dot';
    const text = document.createElement('span');
    text.textContent = asideWaitText(item);
    note.append(dot, text);
  } else if (!pending) {
    const text = document.createElement('span');
    text.textContent = item.error || (item.status === 'stopped' ? 'Réponse interrompue.' : item.truncated ? 'Réponse incomplète.' : '');
    note.appendChild(text);
    if (!asideItemAnswered(item) || item.status === 'error') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'aside-retry';
      btn.textContent = 'Réessayer';
      btn.onclick = function() { retryAside(item); };
      note.appendChild(btn);
    }
  }
  note.hidden = !note.textContent;
  view.final = !pending;
  return deferred;
}

// Un serveur local traite souvent une requête à la fois. MIAOU ne peut pas le
// savoir : il dit que c'est possible, seulement quand une réponse y est en cours.
function asideServerBusy(serverId) {
  let busy = false;
  _activeGenerations.forEach(function(g) { if (g.kind === 'stream' && (g.serverId || '') === (serverId || '')) busy = true; });
  return busy;
}
function asideWaitText(item) {
  return asideServerBusy(item.serverId)
    ? 'En attente. Une autre réponse est en cours sur ce serveur' + NBSP + ': s\'il ne traite qu\'une requête à la fois, celle-ci passera après.'
    : 'En attente de la réponse…';
}

// Une réponse commence ou finit quelque part : insertion possible ou non, et
// ligne d'attente à jour.
function syncAsideBusy() {
  if (!dockShown('aside')) return;
  const it = asidePending(currentConvId);
  const view = it && it.status === 'waiting' && _asideEls.get(it);
  if (view) paintAsideItem(it);
  syncAsideActions();
}

function syncAsideActions() {
  const send = $('aside-send');
  if (!send || !send.classList) return;
  const pending = !!asidePending(currentConvId);
  send.classList.toggle('streaming', pending);
  send.disabled = !pending && !$('aside-text').value.trim();
  setTip(send, pending ? 'Arrêter' : 'Envoyer');
  const items = asideItems(currentConvId);
  $('aside-actions').hidden = !items.length;
  const insert = $('aside-insert');
  const why = asideInsertRefusal();
  insert.disabled = !!why;
  setTip(insert, why || 'Ajouter ces échanges à la fin de la conversation');
  $('aside-fork').disabled = pending || !asideAnswered(items).length;
}

function toastAsideAnswered(convId, item) {
  const failed = item.status === 'error';
  showToast({
    key: 'aside:' + convId, level: failed ? 'warn' : 'info', theme: 'aside',
    text: (failed ? 'L\'aparté a échoué dans ' : 'L\'aparté a sa réponse dans ') + toastTitleOf(convId) + '.',
    action: { label: 'Ouvrir l\'aparté', run: function() {
      if (!loadConversation(convId)) return;
      selectConv(convId, true);   // ferme aussi les Réglages ; no-op si déjà affichée
      openDock('aside');
    } },
  });
}
