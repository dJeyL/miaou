/* ── memory-auto.js ────────────────────────────────────────────────────────
   Mémoire automatique : quand une conversation se pose, un appel au modèle
   relève ce qui mérite d'être retenu, MIAOU contrôle et écrit. Rien n'est écrit
   sans être signalé (annonce, toast, ligne au bas du fil, marque « nouveau »).
   Données et écrivain unique : memory.js. Cf. docs/memory.md, « La passe ».
   ────────────────────────────────────────────────────────────────────────── */

// Mesuré tel quel sur six modèles, avec la forme de l'entrée (`memoryPassInput`) :
// ne retoucher ni l'un ni l'autre sans rejouer la mesure.
const MEMORY_PASS_PROMPT = `Tu tiens à jour ce qu'une application de chat retient de son utilisateur, d'une conversation à l'autre.
On te donne les souvenirs actuels, ce que l'utilisateur a écarté, et ses nouveaux messages.
La plupart du temps il n'y a rien à changer : réponds alors {"elsewhere":false,"changes":[]}.

Retiens seulement ce que l'utilisateur dit lui-même et qui servira encore dans des semaines : qui il
est, son contexte de travail, ses préférences durables (« toujours », « en général »), les choix
arrêtés d'un projet (« on a décidé de… »).
Cherche-les aussi au milieu d'une question sur autre chose : c'est là qu'ils sont le plus souvent.
Ne retiens pas : la demande du moment, une panne ou un état passager, une hypothèse, un exemple, ce que dit
l'assistant, un texte que l'utilisateur ne fait que coller ou citer, un mot de passe ou une clef, une donnée de
santé, de religion, d'opinion politique ou de vie intime, un fait privé sur quelqu'un d'autre. Dans une
histoire, un jeu de rôle ou un texte à écrire, « je » est un personnage, pas l'utilisateur : ne retiens rien.

"elsewhere" : true seulement si la description de l'espace dit que les connaissances ou la documentation sont
tenues dans une base à part (« les connaissances sur X sont dans telle base », « la documentation de X est tenue
dans tel dépôt, c'est elle qui fait référence »). Les faits, règles et décisions sur X iront là-bas : ne retiens
alors que ce que l'utilisateur dit de lui-même, son rôle ou ses préférences par exemple.
false dans tous les autres cas (pas de description, « cet espace parle de X », « le code est dans tel dossier »,
« les fichiers sont dans la bibliothèque ») : les choix arrêtés du projet sont alors à retenir comme le reste.

Chaque changement cite dans "quote" un extrait recopié à l'identique d'un message de l'utilisateur.
- ajouter : {"op":"add","about":"user","scope":"space","content":"…","quote":"…","reason":"…"}
  "about" : "user" si le fait décrit l'utilisateur lui-même (son rôle, ses préférences), "subject" s'il
  décrit ce sur quoi il travaille (un projet, un produit, une équipe).
- corriger un souvenir devenu faux : {"op":"edit","id":"…","content":"…","quote":"…","reason":"…"}
- retirer un souvenir contredit : {"op":"remove","id":"…","quote":"…","reason":"…"}
  Un souvenir dont les messages ne parlent pas se garde.
Deux retraits se font sans "quote", même si les messages n'en parlent pas :
- un souvenir marqué [date passée] qui n'a plus d'objet (une échéance, un rendez-vous) :
  {"op":"remove","id":"…","why":"expired","reason":"…"}. Un événement passé qui reste vrai
  (un début, une naissance, un achat) se garde.
- quand la place est dite PLEINE et que tu ajoutes : le ou les deux souvenirs les moins utiles, jamais un
  [demandé] ni un [verrouillé] : {"op":"remove","id":"…","why":"room","reason":"…"}
"scope":"profile" seulement pour un fait vrai partout, quel que soit le sujet (son prénom, sa langue,
sa façon de vouloir les réponses) : il sera soumis à l'utilisateur.
Corrige un souvenir existant plutôt que d'en ajouter un voisin. Ne réécris jamais ce qui a été écarté,
même autrement. "content" : une phrase à la 3e personne (« L'utilisateur… », jamais « il » ou « elle »),
300 caractères au plus, dates absolues.
"reason" : quelques mots pour l'utilisateur. Trois ajouts au plus.
Réponds uniquement par l'objet JSON {"elsewhere":…,"changes":[…]}.`;

const MEMORY_PASS_INPUT_MAX = 24000;     // nouveaux messages envoyés, les plus récents gardés
const MEMORY_PASS_CONTEXT_MAX = 600;     // réponse citée avant chacun
const MEMORY_PASS_DISCARDED_MAX = 30;    // par liste : jugés faux, jugés inutiles
const MEMORY_PASS_FULL_BELOW = 300;      // place restante dite PLEINE
const MEMORY_PASS_ADDS_MAX = 3;
const MEMORY_PASS_CONTENT_MAX = 300;
const MEMORY_PASS_TRIES_MAX = 3;         // par conversation et par session
const MEMORY_BACKLOG_MAX = 5;            // passes de rattrapage au démarrage
const MEMORY_BACKLOG_SCAN = 50;          // conversations relues pour les trouver

const MEMORY_MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MEMORY_DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

// ── Contrôles, purs ─────────────────────────────────────────────────────────

// Forme comparable : casse, espaces, apostrophes et guillemets ne distinguent rien.
function memoryNorm(s) {
  return String(s == null ? '' : s).normalize('NFC').toLowerCase()
    .replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'")
    .replace(/\u00ab\s*|\s*\u00bb|[\u201c\u201d\u201e]/g, '"')
    .replace(/[\s\u200b]+/g, ' ').trim();
}

// Le message sans ce qu'il cite (bloc de code, texte entre deux « --- », ligne
// « > », guillemets longs) : ce n'est pas la parole de l'utilisateur, donc jamais
// une preuve.
function memoryOwnWords(text) {
  return String(text || '').replace(
    /```[\s\S]*?(?:```|(?![\s\S]))|^-{3,}[ \t]*\n[\s\S]*?(?:^-{3,}[ \t]*$|(?![\s\S]))|^[ \t]*>[^\n]*$|\u00ab[^\u00bb]{40,}\u00bb|\u201c[^\u201d]{40,}\u201d|"[^"\n]{40,}"/gm,
    ' \u2026 ');
}

function memoryHasSecret(text) {
  return /\bsk-[A-Za-z0-9_-]{8,}|\bghp_[A-Za-z0-9]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._-]{8,}/.test(String(text || ''));
}

// Le contenu porte-t-il une date entièrement passée ? « depuis <date> » dit un état
// qui dure, pas une échéance.
function memoryHasPastDate(text, now) {
  const d = new Date(now), today = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  const t = memoryNorm(text).replace(/\bdepuis (?:le |l'|fin |début |mi-)?(?:\d{1,2}(?:er)? )?(?:[a-zéû]+ )?\d{4}\b/g, ' ');
  const past = (y, m, day) => m >= 1 && m <= 12 && day >= 1 && day <= new Date(y, m, 0).getDate() && y * 10000 + m * 100 + day < today;
  const month = name => MEMORY_MONTHS.indexOf(name) + 1;
  const names = MEMORY_MONTHS.join('|');
  let m;
  const full = new RegExp('\\b(\\d{1,2})(?:er)? (' + names + ') (\\d{4})\\b', 'g');
  while ((m = full.exec(t))) if (past(+m[3], month(m[2]), +m[1])) return true;
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  while ((m = iso.exec(t))) if (past(+m[1], +m[2], +m[3])) return true;
  const slashed = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;
  while ((m = slashed.exec(t))) if (past(+m[3], +m[2], +m[1])) return true;
  const alone = new RegExp('(\\d )?\\b(' + names + ') (\\d{4})\\b', 'g');
  while ((m = alone.exec(t))) if (!m[1] && +m[3] * 100 + month(m[2]) < Math.floor(today / 100)) return true;
  return false;
}

// Tri des changements proposés par le modèle : il étiquette, le code tranche. Pure.
//   state : memoryPassState au moment d'écrire ; sent : le même à l'envoi. Un souvenir
//   changé entre les deux ne se corrige ni ne se retire.
//   texts : les messages analysés.
// Rend [{ change, verdict: 'write' | 'propose' | 'refuse', why }], ajouts en dernier.
function validateMemoryChanges(changes, state, texts, now, elsewhere, sent) {
  if (!Array.isArray(changes)) return [{ change: changes, verdict: 'refuse', why: 'changes n\'est pas une liste' }];
  const own = texts.map(t => memoryNorm(memoryOwnWords(t))), full = texts.map(memoryNorm);
  const byId = list => new Map(list.map(m => [m.id, Object.assign({}, m)]));
  const space = byId(state.space), profile = byId(state.profile);
  const known = sent ? new Map(sent.space.concat(sent.profile).map(m => [m.id, m])) : null;
  const dead = new Set(state.wrong.concat(state.useless).map(memoryNorm));
  const used = () => [...space.values()].reduce((n, m) => n + m.content.length, 0);
  const isObject = c => !!c && typeof c === 'object' && !Array.isArray(c);
  const isAdd = c => isObject(c) && c.op === 'add';
  const inSpace = c => (c.scope === undefined ? 'space' : c.scope) === 'space';
  const wanted = changes.reduce((n, c) => isAdd(c) && inSpace(c) ? n + String(c.content || '').length : n, 0);
  let adds = 0;

  const quoteFault = c => {
    const q = memoryNorm(c.quote);
    if (q.length < 8 || q.length > 300) return 'citation absente, trop courte ou trop longue';
    if (!full.some(t => t.includes(q))) return 'citation introuvable';
    return own.some(t => t.includes(q)) ? '' : 'passage cité par l\'utilisateur';
  };
  const contentFault = c => {
    const t = typeof c.content === 'string' ? c.content.trim() : '';
    if (!t || t.length > MEMORY_PASS_CONTENT_MAX) return 'contenu vide ou trop long';
    if (memoryHasSecret(t)) return 'secret reconnaissable';
    if (dead.has(memoryNorm(t))) return 'identique à un écarté';
    return [...space.values(), ...profile.values()].some(m => memoryNorm(m.content) === memoryNorm(t)) ? 'identique à un actif' : '';
  };
  const judge = c => {
    if (!isObject(c)) return ['refuse', 'pas un objet'];
    if (memoryHasSecret(c.quote)) return ['refuse', 'secret reconnaissable'];
    if (c.op === 'add') {
      if (elsewhere === true && state.description && c.about !== 'user') return ['refuse', 'sujet tenu ailleurs'];
      if (!inSpace(c) && c.scope !== 'profile') return ['refuse', 'portée inconnue'];
      const fault = quoteFault(c) || contentFault(c);
      if (fault) return ['refuse', fault];
      if (++adds > MEMORY_PASS_ADDS_MAX) return ['refuse', 'trop d\'ajouts'];
      if (!inSpace(c)) return ['propose', ''];
      const content = c.content.trim();
      if (used() + content.length > MEMORY_BUDGET) return ['refuse', 'budget dépassé'];
      space.set('+' + adds, { id: '+' + adds, content: content });
      return ['write', ''];
    }
    if (c.op !== 'edit' && c.op !== 'remove') return ['refuse', 'opération inconnue'];
    const m = space.get(c.id) || profile.get(c.id);
    if (!m || (known && !known.has(c.id))) return ['refuse', 'id inconnu'];
    if (known && known.get(c.id).content !== m.content) return ['refuse', 'souvenir modifié depuis'];
    const why = c.op === 'remove' ? c.why : null;
    if (why === 'expired') {
      if (!memoryHasPastDate(m.content, now)) return ['refuse', 'aucune date passée'];
    } else if (why === 'room') {
      if (space.has(c.id) && (m.origin !== 'auto' || m.verdict)) return ['refuse', 'souvenir protégé'];
      if (space.has(c.id) && used() + wanted <= MEMORY_BUDGET) return ['refuse', 'la place ne manque pas'];
    } else if (why) {
      return ['refuse', 'motif inconnu'];
    } else {
      const fault = quoteFault(c);
      if (fault) return ['refuse', fault];
    }
    if (c.op === 'edit') {
      const fault = contentFault(c);
      if (fault) return ['refuse', fault];
    }
    if (profile.has(c.id) || m.verdict === 'right') return ['propose', ''];
    if (c.op === 'edit') m.content = c.content.trim(); else space.delete(c.id);
    return ['write', ''];
  };

  const out = changes.filter(c => !isAdd(c)).concat(changes.filter(isAdd)).map(c => {
    const r = judge(c);
    return { change: c, verdict: r[0], why: r[1] };
  });
  // Un retrait faute de place sans ajout pour la prendre perdrait un souvenir pour rien.
  if (!out.some(r => r.verdict === 'write' && r.change.op === 'add')) {
    for (const r of out) {
      if (r.verdict === 'write' && r.change.op === 'remove' && r.change.why === 'room') { r.verdict = 'refuse'; r.why = 'aucun ajout n\'en a besoin'; }
    }
  }
  return out;
}

// Opérations de `commitMemoryOps` pour les changements retenus. Pure, aux ids près.
function memoryPassOps(results, state, spaceId, now) {
  const all = state.space.concat(state.profile);
  const ops = [];
  for (const r of results) {
    const c = r.change;
    if (r.verdict === 'refuse') continue;
    const own = { reason: String(c.reason == null ? '' : c.reason).trim().slice(0, 200) || undefined,
      quote: c.why ? undefined : String(c.quote).trim() };
    const content = c.op === 'remove' ? null : c.content.trim();
    if (r.verdict === 'propose') {
      const target = all.find(m => m.id === c.id) || null;
      const toSpace = !!target && state.space.indexOf(target) >= 0;
      ops.push(Object.assign({ op: 'propose', proposal: { id: genMemoryProposalId(), spaceId: spaceId, target: toSpace ? spaceId : 'profile',
        op: c.op, memId: target ? target.id : null, spaceMemId: null, before: target ? target.content : null, content: content } }, own));
      if (c.why === 'room') ops[ops.length - 1].proposal.pruned = true;
    } else if (c.op === 'add') {
      ops.push(Object.assign({ op: 'add', entry: { id: genMemoryId(), content: content, created_at: now, updated_at: now, suppressed: false, scope: spaceId } }, own));
    } else if (c.op === 'edit') {
      ops.push(Object.assign({ op: 'edit', id: c.id, content: content }, own));
    } else {
      ops.push(Object.assign({ op: 'remove', id: c.id }, c.why === 'room' ? { pruned: true } : {}, own));
    }
  }
  return ops;
}

// ── Ce que reçoit le modèle, pur ────────────────────────────────────────────

// Ce que la passe sait de la mémoire. Un souvenir oublié et une proposition refusée
// comptent comme inutiles ; un retrait faute de place n'est pas un jugement.
function memoryPassState(state, space) {
  const id = space.id;
  const live = scope => state.memories.filter(m => m && !m.suppressed && (m.scope || DEFAULT_SPACE_ID) === scope)
    .map(m => ({ id: m.id, content: m.content || '', origin: m.origin || 'asked', verdict: m.verdict || '' }));
  const gone = state.memories.filter(m => m && m.suppressed && !m.pruned && (m.scope || DEFAULT_SPACE_ID) === id);
  const declined = (state.proposals || []).filter(p => p.state === 'refused' && p.spaceId === id && p.content);
  const last = list => list.map(m => m.content || '').filter(Boolean).slice(-MEMORY_PASS_DISCARDED_MAX);
  return {
    description: (space.description || '').trim(), space: live(id), profile: live('profile'),
    wrong: last(gone.filter(m => m.verdict === 'wrong')), useless: last(gone.filter(m => m.verdict !== 'wrong').concat(declined)),
  };
}

// Messages à analyser : ceux que l'utilisateur a tapés après `since`, chacun avec la
// réponse qu'il suit. `last` : le nouveau repère. Au-delà du plafond, les plus
// anciens sont laissés.
function memoryPassMessages(messages, since) {
  const items = [];
  let before = '', last = 0;
  for (const m of messages || []) {
    if (!m || m._synthetic) continue;
    if (m.role === 'assistant') { before = userContentText(m.content).trim() || before; continue; }
    if (m.role !== 'user') continue;
    const text = m.agentResult ? '' : userContentText(userTypedText(m)).trim();
    if (text && m.ts > since) {
      items.push({ text: text, before: before.slice(0, MEMORY_PASS_CONTEXT_MAX) });
      last = Math.max(last, m.ts);
    }
    before = '';
  }
  const kept = [];
  let room = MEMORY_PASS_INPUT_MAX;
  for (let i = items.length - 1; i >= 0; i--) {
    const size = items[i].text.length + items[i].before.length;
    if (size > room && kept.length) break;
    kept.unshift(size > room ? { text: items[i].text.slice(0, room - items[i].before.length), before: items[i].before } : items[i]);
    room -= size;
  }
  return { items: kept, last: last };
}

function memoryPassInput(state, items, now) {
  const d = new Date(now);
  const left = Math.max(0, MEMORY_BUDGET - state.space.reduce((n, m) => n + m.content.length, 0));
  const isFull = left < MEMORY_PASS_FULL_BELOW;
  const line = m => '- [id: ' + m.id + ']' + (m.verdict === 'right' ? ' [verrouillé]' : m.origin === 'auto' ? '' : ' [demandé]') +
    (memoryHasPastDate(m.content, now) ? ' [date passée]' : '') + ' ' + m.content;
  const list = (items2, f) => items2.map(f).join('\n') || '(aucun)';
  const dash = t => '- ' + t.slice(0, 200);
  const parts = [
    'Date du jour : ' + MEMORY_DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MEMORY_MONTHS[d.getMonth()] + ' ' + d.getFullYear(),
    'Description de l\'espace :\n' + (state.description || '(aucune)'),
    'Souvenirs de l\'espace (place restante : ' + left + ' caractères.' + (isFull ? ' PLEINE' : '') + ') :\n' + list(state.space, line),
    'Souvenirs de profil :\n' + list(state.profile, line),
  ];
  if (state.wrong.length) parts.push('Écartés par l\'utilisateur, jugés FAUX :\n' + list(state.wrong, dash));
  if (state.useless.length) parts.push('Écartés par l\'utilisateur, jugés INUTILES :\n' + list(state.useless, dash));
  parts.push('NOUVEAUX MESSAGES');
  items.forEach((it, i) => parts.push(
    (it.before ? '[Réponse de l\'assistant juste avant, pour comprendre seulement]\n' + it.before + '\n\n' : '') +
    '[Message ' + (i + 1) + ' de l\'utilisateur]\n' + it.text));
  if (isFull) parts.push('RAPPEL : la place est PLEINE. Si tu ajoutes un souvenir, retire dans la même réponse le moins utile, avec "why":"room".');
  return [{ role: 'system', content: MEMORY_PASS_PROMPT }, { role: 'user', content: parts.join('\n\n') }];
}

// ── Activation ──────────────────────────────────────────────────────────────

// Active dans cet Espace ? Sans date d'activation, l'annonce n'a pas encore été
// montrée : rien ne tourne. Pure.
function autoMemoryOn(settings, space) {
  return settings.autoMemory !== false && !!settings.autoMemorySince && !!space && space.autoMemory !== false;
}
// Rien de ce qui a été écrit avant n'est analysé. Pure.
function autoMemorySince(settings, space) {
  return Math.max(settings.autoMemorySince || 0, space.autoMemorySince || 0);
}

// Montrée à chaque démarrage tant qu'elle n'a été ni fermée ni suivie. La date
// d'activation, elle, est celle du premier affichage.
function maybeAnnounceAutoMemory() {
  const s = loadSettings();
  if (s.autoMemory === false || s.autoMemoryNoticed || !configured || document.hidden) return;
  if (!s.autoMemorySince) saveSettings({ autoMemorySince: Date.now() });
  if (loadSettings().autoMemorySince) toastAutoMemoryNotice();
}
function noteAutoMemoryNoticed() { if (!loadSettings().autoMemoryNoticed) saveSettings({ autoMemoryNoticed: true }); }

// Conversations qui quittent un Espace où la mémoire est coupée : ce qui y a été
// écrit ne sera pas analysé dans l'autre. À appeler AVANT le déplacement.
function noteConversationsLeaving(ids, now) {
  const spaces = new Map(loadSpaces().map(s => [s.id, s]));
  const marks = loadMemoryMarks();
  let changed = false;
  for (const id of ids) {
    const conv = loadConversation(id);
    const space = conv && spaces.get(conv.spaceId || DEFAULT_SPACE_ID);
    if (space && space.autoMemory === false && isRootConversation(conv)) { marks[id] = now; changed = true; }
  }
  if (changed) writeLocalStorage(MEMORY_MARKS_KEY, JSON.stringify(marks));
}

// ── Déroulé ─────────────────────────────────────────────────────────────────

// Une conversation se pose (quittée, une minute au repos, onglet masqué) : résumé
// puis mémoire, l'un après l'autre et une conversation à la fois, un serveur local
// n'ayant souvent qu'un emplacement. L'échec de l'un n'arrête pas l'autre.
const _settling = new Set();
let _settleQueue = Promise.resolve();
function settleConversation(id) { return _enqueueSettle(id, true); }
function _enqueueSettle(id, withSummary) {
  if (!id || _settling.has(id)) return _settleQueue;
  _settling.add(id);
  _settleQueue = _settleQueue.then(async () => {
    try {
      const conv = loadConversation(id);
      if (withSummary && conv && !conv.messages.length) await warmConversation(id);   // évincée pendant l'attente
      if (withSummary) await summarizeIfNeeded(id);
    } catch (e) { console.warn('[miaou] résumé', e); }
    try { await runMemoryPass(id); } catch (e) { console.warn('[miaou] mémoire', e); }
    _settling.delete(id);
  });
  return _settleQueue;
}

// Ce qui permet une passe sur cette conversation, relu avant ET après l'appel :
// { conv, space, since, mark }, ou null.
function memoryPassGate(id) {
  const conv = loadConversation(id);
  if (!conv || !isRootConversation(conv) || isGenerating(id) || peerGenerating(id)) return null;
  const summary = getSummaryEntry(id);
  if (summary && summary.suppressed) return null;   // écartée par l'utilisateur, pour la mémoire aussi
  const space = getSpace(conv.spaceId || DEFAULT_SPACE_ID), settings = loadSettings();
  if (!autoMemoryOn(settings, space)) return null;
  return { conv: conv, space: space, since: autoMemorySince(settings, space), mark: loadMemoryMarks()[id] || 0 };
}

const _memoryPassFailures = new Map();
function _memoryPassFailed(id) {
  const n = (_memoryPassFailures.get(id) || 0) + 1;
  _memoryPassFailures.set(id, n);
  if (n < MEMORY_PASS_TRIES_MAX && id === currentConvId) armIdleSummaryTimer();
  return false;
}

// Rend vrai si le modèle a été appelé et que sa réponse a compté, vide comprise.
// Un échec ne se voit pas : le repère n'avance pas, le prochain repos réessaie. Une
// conversation qui a bougé pendant l'appel (génération, déplacement, suppression,
// autre onglet passé avant) fait tout abandonner, sans compter comme un échec.
async function runMemoryPass(id) {
  if (bareModeActive() || !loadSettings().url) return false;
  maybeAnnounceAutoMemory();
  if ((_memoryPassFailures.get(id) || 0) >= MEMORY_PASS_TRIES_MAX || !memoryPassGate(id)) return false;
  await warmConversation(id);
  const start = memoryPassGate(id);
  if (!start) return false;
  const batch = memoryPassMessages(start.conv.messages, Math.max(start.mark, start.since));
  if (!batch.items.length) return false;
  const sent = memoryPassState(loadMemoryState(), start.space);
  const target = targetOfConv(start.conv);
  const raw = await runBackgroundTask('mémoire…', () => silentCompletion(memoryPassInput(sent, batch.items, Date.now()),
    { temperature: 0.2, timeout: 60000, model: target.model, server: target.server, purpose: 'memory' }));

  const end = memoryPassGate(id);
  if (!end || end.space.id !== start.space.id || end.since !== start.since || end.mark !== start.mark) return false;
  const answer = parseSummaryJSON(raw);
  if (!answer || !Array.isArray(answer.changes)) return _memoryPassFailed(id);

  const now = Date.now();
  const state = memoryPassState(loadMemoryState(), end.space);
  const ops = memoryPassOps(validateMemoryChanges(answer.changes, state, batch.items.map(i => i.text), now, answer.elsewhere, sent), state, end.space.id, now);
  // Le repère d'abord : une écriture suivie d'un repère refusé serait refaite.
  const rawMarks = localStorage.getItem(MEMORY_MARKS_KEY);
  if (!writeLocalStorage(MEMORY_MARKS_KEY, JSON.stringify(Object.assign(loadMemoryMarks(), { [id]: batch.last })))) return _memoryPassFailed(id);
  const done = ops.length ? commitMemoryOps(ops, { by: 'auto', generatedBy: authorOf(target), pass: genMemoryPassId(now), convId: id }) : { applied: [] };
  if (done.reason === 'write') { _restoreLocalStorageRaw(MEMORY_MARKS_KEY, rawMarks); return _memoryPassFailed(id); }
  _memoryPassFailures.delete(id);
  const counted = done.applied.map(a => a.op === 'propose' ? 'propose:' + ops.find(o => o.proposal && o.proposal.id === a.proposalId).proposal.op : a.op);
  if (counted.length) announceMemoryPass({ convId: id, spaceId: end.space.id, kinds: counted, text: memoryPassSubject(ops, done.applied) });
  return true;
}

// Conversations laissées sans analyse (onglet fermé trop tôt), au démarrage.
async function settleMemoryBacklog() {
  if (bareModeActive() || !loadSettings().url) return;
  const settings = loadSettings(), marks = loadMemoryMarks(), spaces = new Map(loadSpaces().map(s => [s.id, s]));
  const recent = listAllConversations().filter(c => {
    const space = spaces.get(c.spaceId || DEFAULT_SPACE_ID);
    return isRootConversation(c) && autoMemoryOn(settings, space) && (c.updatedAt || 0) > Math.max(marks[c.id] || 0, autoMemorySince(settings, space));
  }).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MEMORY_BACKLOG_SCAN);
  let left = MEMORY_BACKLOG_MAX;
  _memoryNoticesHeld = true;
  try {
    for (const c of recent) {
      if (!left) break;
      const conv = await readConversationFromDB(c.id);
      const since = Math.max(marks[c.id] || 0, autoMemorySince(settings, spaces.get(c.spaceId || DEFAULT_SPACE_ID)));
      if (!conv || !memoryPassMessages(conv.messages, since).items.length) continue;
      left--;
      await _enqueueSettle(c.id, false);
    }
  } finally {
    _memoryNoticesHeld = false;
    flushMemoryNotices();
  }
}

// ── Signalement ─────────────────────────────────────────────────────────────

// Une passe porte son heure dans son id : c'est elle qui dit si un message l'a suivie.
function genMemoryPassId(now) { return 'mq' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 8); }
function memoryPassTime(pass) { return parseInt(String(pass || '').slice(2).split('_')[0], 36) || 0; }

// Le texte à citer quand la passe n'a fait qu'une chose. Pure.
function memoryPassSubject(ops, applied) {
  if (applied.length !== 1) return '';
  const a = applied[0];
  const op = ops.find(o => a.proposalId ? o.proposal && o.proposal.id === a.proposalId : (o.id || (o.entry || {}).id) === a.memId);
  if (!op) return '';
  if (op.proposal) return op.proposal.content || op.proposal.before || '';
  if (op.op !== 'remove') return (op.entry || op).content;
  const m = loadMemories().find(e => e && e.id === op.id);
  return m ? m.content : '';
}

// « 2 ajouts, 1 retrait ». Pure.
function memoryPassCounts(kinds) {
  return [['add', 'ajout', 'ajouts'], ['edit', 'correction', 'corrections'], ['remove', 'retrait', 'retraits'], ['propose', 'proposition', 'propositions']]
    .map(k => [kinds.filter(x => x.split(':')[0] === k[0]).length, k[1], k[2]]).filter(k => k[0]).map(k => k[0] + ' ' + (k[0] > 1 ? k[2] : k[1])).join(', ');
}

// Toasts retenus tant que personne ne regarde : au retour, un seul pour tous.
let _memoryNotices = [];
let _memoryNoticesHeld = false;
function announceMemoryPass(notice) {
  _memoryNotices = _memoryNotices.concat([notice]);
  flushMemoryNotices();
}
function flushMemoryNotices() {
  if (_memoryNoticesHeld || document.hidden || !_memoryNotices.length) return;
  const notices = _memoryNotices.filter(n => getSpace(n.spaceId));   // Espace supprimé entre-temps : plus rien à voir
  _memoryNotices = [];
  if (notices.length) toastMemoryPasses(notices);
}

// Ce que dit le toast. Le contenu n'y est que si tout vient de l'Espace affiché ;
// sinon le nom de l'Espace seul (piège 18). Pure.
function memoryNoticeText(notices, activeId, spaces) {
  const ids = [...new Set(notices.map(n => n.spaceId))];
  if (ids.length > 1) return 'Mémoire de MIAOU mise à jour dans ' + ids.length + ' espaces.';
  if (ids[0] !== activeId) {
    const space = spaces.find(s => s.id === ids[0]);
    return 'Mémoire de MIAOU mise à jour dans l\'espace «\u00a0' + ((space && space.name) || '') + '\u00a0».';
  }
  const kinds = [].concat(...notices.map(n => n.kinds));
  const text = notices.length === 1 ? notices[0].text : '';
  if (kinds.length !== 1 || !text) {
    return 'Mémoire de MIAOU mise à jour\u00a0: ' + memoryPassCounts(kinds) + (notices.length > 1 ? ', d\'après ' + notices.length + ' conversations.' : '.');
  }
  const cited = text.length > 140 ? text.slice(0, 139).trimEnd() + '…' : text;
  return { add: 'Ajouté à la mémoire de MIAOU', edit: 'Corrigé dans la mémoire de MIAOU', remove: 'Retiré de la mémoire de MIAOU',
    'propose:add': 'MIAOU propose pour le profil', 'propose:edit': 'MIAOU propose une correction', 'propose:remove': 'MIAOU propose un retrait' }[kinds[0]] + '\u00a0: «\u00a0' + cited + '\u00a0»';
}

// « Voir » : la ligne au bas de la conversation, où l'on peut annuler. Si un message
// l'a remplacée, ou s'il y a plusieurs conversations, les souvenirs.
async function openMemoryNotice(notices) {
  const ids = [...new Set(notices.map(n => n.spaceId))];
  if (notices.length === 1) {
    const id = notices[0].convId;
    if (loadConversation(id)) await warmConversation(id);
    const conv = loadConversation(id);
    if (conv && (conv.spaceId || DEFAULT_SPACE_ID) === ids[0]
        && memoryPassRows(loadMemoryState(), id, ids[0], lastUserMessageTs(conv.messages)).length) {
      const shown = id === currentConvId;
      gotoAgentInventoryRow(conv);
      if (shown) scrollBottom(true);
      return;
    }
  }
  if (ids.length === 1 && getSpace(ids[0])) openSpacePageOf(ids[0], 'memories');
  else openMemoryDrawer();
}

function lastUserMessageTs(messages) {
  return (messages || []).reduce((t, m) => m && m.role === 'user' && !m._synthetic && m.ts > t ? m.ts : t, 0);
}

// Lignes de la dernière passe d'une conversation, tant qu'aucun message ne l'a
// suivie : [{ entry } | { proposal }]. Celles restées dans un autre Espace après un
// déplacement n'y sont pas (piège 18). Une proposition acceptée y revient par son
// entrée de journal. Pure.
function memoryPassRows(state, convId, spaceId, lastUserTs) {
  const mine = x => x.convId === convId && x.pass;
  const entries = state.journal.entries.filter(mine), proposals = state.proposals.filter(mine);
  const pass = entries.concat(proposals).reduce((p, x) => memoryPassTime(x.pass) > memoryPassTime(p) ? x.pass : p, '');
  if (!pass || memoryPassTime(pass) <= lastUserTs) return [];
  return entries.filter(e => e.pass === pass && (e.proposalId ? e.spaceId : e.scope) === spaceId).map(e => ({ entry: e }))
    .concat(proposals.filter(p => p.pass === pass && p.spaceId === spaceId).map(p => ({ proposal: p })));
}

function _memPassRowHtml(row, state) {
  const p = row.proposal, e = row.entry, x = p || e;
  const change = (op, before, content) => op === 'edit' ? `<del>${escHtml(before)}</del> → ${escHtml(content)}` : _memQuoted(op === 'remove' ? before : content);
  let label, text, right;
  if (p) {
    label = { add: 'Proposé pour le profil', edit: 'Correction proposée', remove: 'Retrait proposé' }[p.op];
    text = change(p.op, p.before, p.content);
    right = p.state === 'refused' ? '<span class="mem-log-state">refusé</span>' : _memBtn('accept', 'Accepter', 'primary') + _memBtn('refuse', 'Refuser');
  } else {
    label = e.proposalId ? 'Accepté' : { add: 'Ajouté', edit: 'Corrigé', remove: 'Retiré' }[e.op];
    text = change(e.op, (e.before || {}).content, (e.after || {}).content);
    const block = memoryUndoState(state.memories, e);
    right = block ? `<span class="mem-log-state">${block}</span>` : _memBtn('undo', 'Annuler');
  }
  const why = x.reason || (e && e.pruned ? 'Faute de place' : '');
  return `<div class="mem-pass-row" data-id="${escHtml(x.id)}"><div><b>${label}</b> ${text}${why ? `<small>${escHtml(why)}</small>` : ''}</div>${right}</div>`;
}

// Hors du fil : ni message ni trace, donc ni compté, ni exporté, ni envoyé au modèle.
function renderMemoryPassLine() {
  const el = $('memory-pass');
  if (!el || !el.classList) return;
  const conv = currentConvId ? loadConversation(currentConvId) : null;
  const state = conv ? loadMemoryState() : null;
  const rows = conv ? memoryPassRows(state, currentConvId, conv.spaceId || DEFAULT_SPACE_ID, lastUserMessageTs(currentThread)) : [];
  const wasAtBottom = isAtBottom();
  const wasHidden = el.hidden;
  el.hidden = !rows.length;
  $('memory-pass-rows').innerHTML = rows.map(r => _memPassRowHtml(r, state)).join('');
  if (threadTailSpacePinned()) syncThreadTailSpace();
  else if (rows.length && wasHidden && wasAtBottom) scrollBottom(true);
}
function onMemoryPassClick(ev) {
  const btn = ev.target.closest('[data-act]');
  if (!btn) return;
  const row = btn.closest('[data-id]'), id = row.dataset.id;
  const r = { undo: undoMemoryJournal, accept: acceptMemoryProposal, refuse: refuseMemoryProposal }[btn.dataset.act](id);
  renderMemoryPassLine();
  if (r.ok || r.reason !== 'write') return;   // sinon l'état a changé ailleurs : la ligne à jour le montre
  const again = [...$('memory-pass-rows').children].find(el => el.dataset.id === id);
  if (again) again.appendChild(Object.assign(document.createElement('div'), { className: 'cfg-err', textContent: 'Rien n\'a changé\u00a0: le navigateur a refusé l\'écriture.' }));
}

// ── Marque « nouveau » ──────────────────────────────────────────────────────

// Écritures automatiques pas encore vues d'une portée. Pure.
function memoryUnseen(entries, scope) {
  return entries.filter(e => e.by === 'auto' && e.seen === false && !e.undone && e.scope === scope);
}
function memoryNewsText(n) { return n + (n > 1 ? ' nouveautés' : ' nouveauté'); }

// Souvenirs dont la marque reste affichée pendant la visite en cours de l'onglet.
let _memoryVisit = null;
function endMemoryVisit() { _memoryVisit = null; }

// L'onglet Souvenirs de l'Espace est-il sous les yeux ?
function spaceMemoriesShown() {
  return homeMode() === 'page' && _spaceTab === 'memories' && !settingsOpen() && !document.hidden;
}
// Appelée au rendu de la liste d'un Espace : ce qu'elle montre est vu. Rend les
// souvenirs à marquer.
function visitMemories(scope) {
  if (!_memoryVisit || _memoryVisit.scope !== scope) _memoryVisit = { scope: scope, ids: new Set() };
  const visit = _memoryVisit;
  if (!spaceMemoriesShown()) return new Set([...visit.ids, ...memoryUnseen(loadMemoryJournal().entries, scope).map(e => e.memId)]);
  const unseen = memoryUnseen(loadMemoryJournal().entries, scope);
  for (const e of unseen) visit.ids.add(e.memId);
  if (unseen.length) commitMemoryOps([{ op: 'seen', scope: scope }]);
  return new Set(visit.ids);
}

function syncMemoryMarks() {
  const n = memoryUnseen(loadMemoryJournal().entries, activeSpaceId).length;
  for (const id of ['space-open-new', 'space-tab-memories-new']) {
    const el = $(id);
    if (!el || !el.setAttribute) continue;
    el.hidden = !n;
    el.setAttribute('aria-label', memoryNewsText(n));
  }
}
