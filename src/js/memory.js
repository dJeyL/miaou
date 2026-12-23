/* ── memory.js ─────────────────────────────────────────────────────────────
   Souvenirs : données, écrivain unique, journal des écritures, annulation,
   cascades. L'écran est dans ui.js, les outils memory__* dans tools.js,
   l'injection au modèle dans main.js. Cf. docs/memory.md.
   ────────────────────────────────────────────────────────────────────────── */

const MEMORIES_KEY         = 'miaou-memories';
const MEMORY_JOURNAL_KEY   = 'miaou-memory-journal';
const MEMORY_PROPOSALS_KEY = 'miaou-memory-proposals';
// Repères d'analyse par conversation : propres à cette installation, hors export.
const MEMORY_MARKS_KEY     = 'miaou-memory-marks';

const MEMORY_JOURNAL_MAX = 300;
const MEMORY_PROPOSALS_PENDING_MAX = 20;
const MEMORY_PROPOSALS_REFUSED_MAX = 50;
// Place visée par portée, en caractères de souvenirs actifs. Une écriture demandée
// n'est jamais refusée pour l'avoir dépassée.
const MEMORY_BUDGET = 4000;

// Suffixe aléatoire (même gabarit que genSpaceId/genApiServerId) : deux
// memory__create dans le même tour d'outils s'exécutent en séquence
// sub-milliseconde — un id purement horodaté ferait écraser le premier
// souvenir par le second (saveMemory upsert par id).
function genMemoryId() { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function genMemoryProposalId() { return 'mp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function genMemoryJournalId() { return 'mj' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

// ── Lecture ─────────────────────────────────────────────────────────────────

function loadMemories() {
  try { return JSON.parse(localStorage.getItem(MEMORIES_KEY)) || []; }
  catch (e) { return []; }
}

// Forme sûre du journal, quelle que soit la source (stockage, sauvegarde). Pure.
function normalizeMemoryJournal(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    entries: (Array.isArray(o.entries) ? o.entries : []).filter(e => e && typeof e.id === 'string' && e.id),
    epochs: o.epochs && typeof o.epochs === 'object' && !Array.isArray(o.epochs) ? o.epochs : {},
  };
}

function loadMemoryJournal() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(MEMORY_JOURNAL_KEY)); } catch (e) { raw = null; }
  return normalizeMemoryJournal(raw);
}

function loadMemoryProposals() {
  try {
    const raw = JSON.parse(localStorage.getItem(MEMORY_PROPOSALS_KEY));
    return Array.isArray(raw) ? raw.filter(p => p && p.id) : [];
  } catch (e) { return []; }
}

function loadMemoryMarks() {
  try {
    const raw = JSON.parse(localStorage.getItem(MEMORY_MARKS_KEY));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch (e) { return {}; }
}

function loadMemoryState() {
  return { memories: loadMemories(), journal: loadMemoryJournal(), proposals: loadMemoryProposals() };
}

// Portées de souvenirs visibles ET modifiables depuis un Espace : la portée
// transverse 'profile' PLUS l'Espace. Source unique partagée par l'injection au
// modèle et par `memory__update`/`memory__delete` — les deux doivent coïncider,
// sinon on montre au modèle une entrée avec son id puis on lui répond
// « introuvable » quand il la vise (bug payé au lot C : le prédicat
// d'herméticité inter-Espaces avait été recopié tel quel dans les handlers, où
// il excluait 'profile' — qui n'est pas « un autre Espace » mais une portée
// AU-DESSUS de la frontière que l'herméticité protège).
// L'injection sert cet ensemble EN DEUX BLOCS (`buildProfileMemoriesBlock`,
// `buildSpaceMemoriesBlock`, main.js) : une scission de PLACEMENT, pas de
// portée — leur réunion doit rester ce que rend cette fonction, un test le garde.
function memoryScopesForSpace(spaceId) {
  return ['profile', spaceId || DEFAULT_SPACE_ID];
}

// Un souvenir est-il atteignable depuis `spaceId` ? Prédicat pur, partagé par
// les handlers d'outils. Une entrée sans scope (pré-migration) vaut default Space.
function isMemoryInScope(entry, spaceId) {
  if (!entry) return false;
  return memoryScopesForSpace(spaceId).indexOf(entry.scope || DEFAULT_SPACE_ID) !== -1;
}

// Entrées actives. `scopes` facultatif (tableau de portées) ; omis = toutes.
function listMemoryEntries(scopes) {
  const all = loadMemories().filter(e => e && !e.suppressed);
  if (!Array.isArray(scopes)) return all;
  return all.filter(e => scopes.indexOf(e.scope) !== -1);
}

// ── Ce que voit une conversation ────────────────────────────────────────────

// Souvenirs envoyés au premier envoi de chaque conversation, tenus en RAM :
//   convId → { spaceId, epochs: { profile, space }, profile: [], space: [] }
// Ils sont dans le message système : y faire entrer une écriture automatique en
// cours de conversation en recalculerait tout le préfixe (piège 16). Une écriture
// explicite, elle, avance un epoch et périme la vue.
const _convMemories = new Map();

function _convMemoryEpochs(spaceId) {
  const epochs = loadMemoryJournal().epochs;
  return { profile: epochs.profile || '', space: epochs[spaceId] || '' };
}

// Pure.
function convMemoriesValid(view, spaceId, epochs) {
  return !!view && view.spaceId === spaceId
    && view.epochs.profile === epochs.profile && view.epochs.space === epochs.space;
}

// Entrées actives des portées d'une part, telles que stockées. L'union des deux
// parts est `memoryScopesForSpace`, dont 'space' est le complément du profil.
function _liveMemoryEntries(part, spaceId) {
  const scopes = memoryScopesForSpace(spaceId).filter(sc => (sc === 'profile') === (part === 'profile'));
  return listMemoryEntries(scopes).map(e => ({ id: e.id, content: e.content }));
}

// LA lecture des souvenirs servis au modèle. `part` : 'profile' ou 'space'.
// Ne crée jamais de vue : l'inspecteur passe aussi par ici.
function memoryEntriesFor(part, ctx) {
  const c = toolCtx(ctx);
  const view = _convMemories.get(c.convId);
  return convMemoriesValid(view, c.spaceId, _convMemoryEpochs(c.spaceId)) ? view[part] : _liveMemoryEntries(part, c.spaceId);
}

// À appeler à chaque ENVOI, avant de composer le message système. `parentConvId` :
// un agent reprend la vue de son parent, dont il partage le message système.
function pinConvMemories(ctx, parentConvId) {
  const c = toolCtx(ctx);
  if (!c.convId) return;
  const epochs = _convMemoryEpochs(c.spaceId);
  if (convMemoriesValid(_convMemories.get(c.convId), c.spaceId, epochs)) return;
  const inherited = parentConvId ? _convMemories.get(parentConvId) : null;
  _convMemories.set(c.convId, convMemoriesValid(inherited, c.spaceId, epochs) ? inherited : {
    spaceId: c.spaceId, epochs: epochs,
    profile: _liveMemoryEntries('profile', c.spaceId), space: _liveMemoryEntries('space', c.spaceId),
  });
}

function dropConvMemories(convId) { _convMemories.delete(convId); }

// La conversation garde-t-elle des souvenirs que le stockage a dépassés ?
function convMemoriesHeld(part, ctx) {
  return JSON.stringify(memoryEntriesFor(part, ctx)) !== JSON.stringify(_liveMemoryEntries(part, toolCtx(ctx).spaceId));
}

// ── Écrivain unique ─────────────────────────────────────────────────────────

// Ce qu'une écriture change et qu'une annulation compare. Pure.
function memorySnapshot(entry) {
  if (!entry) return null;
  return { content: entry.content || '', suppressed: !!entry.suppressed, scope: entry.scope || DEFAULT_SPACE_ID };
}

function sameMemorySnapshot(a, b) {
  if (!a || !b) return !a && !b;
  return a.content === b.content && a.suppressed === b.suppressed && a.scope === b.scope;
}

function _liftMemorySuppression(entry) {
  delete entry.suppressed;
  delete entry.pruned;
  if (entry.verdict === 'wrong' || entry.verdict === 'useless') delete entry.verdict;
}

// Provenance et avis : hors de `memorySnapshot`, donc jamais un motif de refus. Une
// écriture qui les change garde les anciens dans `prior`, pour l'annulation.
const MEMORY_PROVENANCE = ['origin', 'convId', 'quote', 'reason', 'verdict', 'generatedBy'];
function _memoryPrior(before, after) {
  if (!before || !MEMORY_PROVENANCE.some(k => before[k] !== after[k])) return null;
  const out = {};
  for (const k of MEMORY_PROVENANCE) if (before[k] != null) out[k] = before[k];
  return out;
}

// Un texte neuf a la provenance de celui qui l'écrit : l'ancienne citation ne le
// prouve plus, l'ancien avis ne le juge plus. La passe automatique, elle, ne
// s'approprie pas un souvenir demandé.
function _reattributeMemory(next, op, m, by) {
  if (by !== 'auto') { next.origin = op.origin || (by === 'model' || m.proposalId ? 'asked' : 'user'); delete next.verdict; }
  for (const k of ['convId', 'quote', 'reason', 'generatedBy']) { if (m[k] != null) next[k] = m[k]; else delete next[k]; }
}

// Applique des opérations à l'état. Pure : ne mute rien, reçoit l'heure et, dans
// chaque opération, l'id de son entrée de journal.
//   ops  : { op: 'add', entry } | { op: 'edit', id, content }
//        | { op: 'remove', id, verdict?: 'wrong' | 'useless', pruned?: true }
//        | { op: 'restore' | 'promote' | 'forget', id }, + journalId
//        | { op: 'judge', id, verdict: 'right' | null }
//        | { op: 'propose', proposal } | { op: 'refuse', id: <proposition> } | { op: 'seen', scope }
//   `quote` et `reason` d'une opération passent devant ceux de `meta` : une passe
//   automatique en a par changement.
//   meta : { by: 'auto' | 'model' | 'user', generatedBy?, pass?, convId?, quote?, reason?, proposalId?, spaceId? }
//   `generatedBy` : modèle qui a rédigé le texte (`authorOf`), jamais pour un texte tapé.
// Rend { state, applied, unchanged, refused } : une opération sans effet n'est ni
// une écriture ni un refus, et n'entre pas au journal.
//
// 'judge' pose ou retire « juste » : rien ne change pour le modèle, donc ni entrée de
// journal ni epoch. 'seen' lève la marque « nouveau » d'une portée, de même.
//
// 'forget' efface pour de bon : le journal et les propositions du souvenir
// partent avec, sinon son contenu y survivrait (et partirait dans l'export).
function memoryApply(state, ops, meta, now) {
  const base = meta || {};
  const by = base.by || 'user';
  let memories = state.memories.slice();
  let proposals = state.proposals || [];
  let entries = state.journal.entries.slice();
  const epochs = Object.assign({}, state.journal.epochs);
  const applied = [], unchanged = [], refused = [];

  for (const op of ops || []) {
    const m = Object.assign({}, base);
    for (const k of ['quote', 'reason']) if (k in op) m[k] = op[k];
    if (op.op === 'seen') {
      const isNew = e => e.seen === false && e.scope === op.scope;
      const found = entries.some(isNew);
      if (found) entries = entries.map(e => isNew(e) ? Object.assign({}, e, { seen: true }) : e);
      (found ? applied : unchanged).push({ op: 'seen' });
      continue;
    }
    if (op.op === 'propose' || op.op === 'refuse') {
      const r = op.op === 'propose' ? _proposeMemory(proposals, op.proposal, m, by, now) : _refuseMemoryProposal(proposals, op.id);
      proposals = r.proposals;
      if (r.reason) refused.push({ op, reason: r.reason });
      else (r.applied ? applied : unchanged).push({ op: op.op, proposalId: r.id });
      continue;
    }
    const id = op.op === 'add' ? op.entry && op.entry.id : op.id;
    const i = memories.findIndex(e => e && e.id === id);
    const current = i >= 0 ? memories[i] : null;
    if (!id) { refused.push({ op, reason: 'invalid' }); continue; }
    if (!current && op.op !== 'add') { refused.push({ op, reason: 'missing' }); continue; }
    const before = memorySnapshot(current);

    if (op.op === 'judge') {
      const verdict = op.verdict === 'right' ? 'right' : undefined;
      if (current.suppressed) { refused.push({ op, reason: 'invalid' }); continue; }
      if (current.verdict === verdict) { unchanged.push({ op: 'judge', memId: id }); continue; }
      const judged = Object.assign({}, current);
      if (verdict) judged.verdict = verdict; else delete judged.verdict;
      memories[i] = judged;
      applied.push({ op: 'judge', memId: id });
      continue;
    }

    if (op.op === 'forget') {
      memories.splice(i, 1);
      entries = entries.filter(e => e.memId !== id);
      proposals = proposals.filter(p => p.memId !== id && p.spaceMemId !== id);
      if (by !== 'auto') epochs[before.scope] = op.journalId;
      applied.push({ op: 'forget', memId: id });
      continue;
    }

    const next = Object.assign({}, op.op === 'add' ? op.entry : current);
    if (op.op === 'add') {
      if (!next.origin) next.origin = by === 'model' ? 'asked' : by;
      for (const k of ['convId', 'quote', 'reason', 'generatedBy']) if (m[k] != null && next[k] == null) next[k] = m[k];
    } else if (op.op === 'edit') {
      next.content = op.content;
      next.updated_at = now;
      _reattributeMemory(next, op, m, by);
    } else if (op.op === 'remove') {
      next.suppressed = true;
      if (op.verdict) next.verdict = op.verdict;
      if (op.pruned) next.pruned = true;
    } else if (op.op === 'restore') {
      _liftMemorySuppression(next);
    } else if (op.op === 'promote') {
      next.scope = 'profile';
    } else { refused.push({ op, reason: 'invalid' }); continue; }

    const after = memorySnapshot(next);
    if (sameMemorySnapshot(before, after)) { unchanged.push({ op: op.op, memId: id }); continue; }
    if (current) memories[i] = next; else memories.push(next);

    // La portée d'une entrée est celle où le souvenir se trouvait : une
    // promotion s'inscrit dans l'Espace qu'il quitte.
    const entry = { id: op.journalId, at: now, scope: (before || after).scope, by: by, op: op.op, memId: id, before: before, after: after };
    for (const k of ['pass', 'convId', 'quote', 'reason', 'proposalId', 'spaceId', 'generatedBy']) if (m[k] != null) entry[k] = m[k];
    if (op.op === 'remove' && op.verdict) entry.verdict = op.verdict;
    if (op.op === 'remove' && op.pruned) entry.pruned = true;
    const prior = _memoryPrior(current, next);
    if (prior) entry.prior = prior;
    if (by === 'auto') entry.seen = false;
    entries.push(entry);
    if (by !== 'auto') {
      epochs[after.scope] = op.journalId;
      if (before) epochs[before.scope] = op.journalId;
    }
    applied.push({ op: op.op, memId: id, journalId: op.journalId });
  }

  if (entries.length > MEMORY_JOURNAL_MAX) entries = entries.slice(-MEMORY_JOURNAL_MAX);
  proposals = reconcileMemoryProposals(proposals, memories);
  return { state: { memories, journal: { entries, epochs }, proposals }, applied, unchanged, refused };
}

// ── Propositions ────────────────────────────────────────────────────────────

// Ce que le modèle ne peut que proposer : l'utilisateur seul accepte.
//   { id, at, spaceId, target, op: 'add' | 'edit' | 'remove', memId, spaceMemId,
//     before, content, convId?, quote?, reason?, pass?, by, state: 'pending' | 'refused' }
// `target` : 'profile', ou l'Espace d'un souvenir jugé juste. `memId` : le souvenir
// visé (null pour un ajout). `spaceMemId` : la copie écrite dans l'Espace en
// attendant, null si la passe automatique propose : elle n'écrit alors rien. `before` : le contenu visé au moment de proposer.

function sameMemoryProposal(a, b) {
  return a.target === b.target && a.op === b.op && (a.memId || null) === (b.memId || null)
    && (a.content || '') === (b.content || '');
}

// Ajoute une proposition. Pure. Une identique en attente en tient lieu ;
// une identique refusée arrête la passe automatique, pas une demande de
// l'utilisateur. File pleine : refus, jamais d'éviction silencieuse.
function _proposeMemory(proposals, proposal, meta, by, now) {
  const twin = proposals.find(p => sameMemoryProposal(p, proposal));
  if (twin && twin.state === 'pending') return { proposals, id: twin.id };
  if (twin && twin.state === 'refused' && by === 'auto') return { proposals, reason: 'declined' };
  if (proposals.filter(p => p.state === 'pending').length >= MEMORY_PROPOSALS_PENDING_MAX) return { proposals, reason: 'full' };
  const next = Object.assign({}, proposal, { at: now, by: by, state: 'pending' });
  for (const k of ['pass', 'convId', 'quote', 'reason', 'generatedBy']) if (meta[k] != null) next[k] = meta[k];
  return { proposals: proposals.filter(p => p !== twin).concat([next]), id: next.id, applied: true };
}

// Refuse une proposition en attente. Pure. Gardée, bornée, pour ne pas la refaire.
function _refuseMemoryProposal(proposals, id) {
  const p = proposals.find(x => x.id === id && x.state === 'pending');
  if (!p) return { proposals, reason: 'closed' };
  const refused = proposals.filter(x => x.state === 'refused').concat([Object.assign({}, p, { state: 'refused' })]);
  const kept = refused.slice(-MEMORY_PROPOSALS_REFUSED_MAX);
  return { proposals: proposals.filter(x => x !== p && (x.state !== 'refused' || kept.indexOf(x) >= 0)).concat(kept.slice(-1)), id: id, applied: true };
}

// Après toute écriture : une proposition en attente tombe si le souvenir visé ou
// la copie d'Espace n'est plus là où elle l'a laissé, et suit le texte de sa
// copie. Ce qui est accepté est donc toujours ce qui est affiché. Pure.
function reconcileMemoryProposals(proposals, memories) {
  const entryOf = id => memories.find(e => e && e.id === id && !e.suppressed) || null;
  const live = id => memorySnapshot(entryOf(id));
  const out = [];
  for (const p of proposals || []) {
    if (p.state !== 'pending') { out.push(p); continue; }
    if (p.memId) {
      const target = live(p.memId);
      if (!target || target.scope !== p.target || target.content !== p.before) continue;
    }
    const copy = p.spaceMemId ? live(p.spaceMemId) : null;
    if (p.spaceMemId && (!copy || copy.scope !== p.spaceId)) continue;
    if (!copy || copy.content === p.content) { out.push(p); continue; }
    // Le texte suit la copie, son auteur aussi : aucun si l'utilisateur l'a retapé.
    const next = Object.assign({}, p, { content: copy.content }), by = entryOf(p.spaceMemId).generatedBy;
    if (by) next.generatedBy = by; else delete next.generatedBy;
    out.push(next);
  }
  return out;
}

// Opérations qui exécutent une proposition acceptée. La copie d'une correction
// est effacée, pas écartée : son texte est passé dans le souvenir corrigé, elle
// n'est pas un contre-exemple. Pure.
function memoryProposalOps(p) {
  if (p.op === 'add') return [p.spaceMemId ? { op: 'promote', id: p.spaceMemId }
    : { op: 'add', entry: { id: 'm' + p.id, content: p.content, created_at: p.at, updated_at: p.at, suppressed: false, scope: p.target, origin: 'auto' } }];
  if (p.op === 'remove') return [Object.assign({ op: 'remove', id: p.memId }, p.pruned ? { pruned: true } : {})];
  const ops = [{ op: 'edit', id: p.memId, content: p.content }];
  if (p.spaceMemId) ops.push({ op: 'forget', id: p.spaceMemId });
  return ops;
}

// Gestes de l'utilisateur. Rendent { ok, reason } ; `reason` : 'closed' (déjà
// tranchée ou sans objet), 'write'.
function acceptMemoryProposal(id) {
  const state = loadMemoryState();
  const p = reconcileMemoryProposals(state.proposals, state.memories).find(x => x.id === id && x.state === 'pending');
  if (!p) return { ok: false, reason: 'closed' };
  const r = commitMemoryOps(memoryProposalOps(p), { by: 'user', convId: p.convId, quote: p.quote, reason: p.reason, generatedBy: p.generatedBy, proposalId: id, pass: p.pass, spaceId: p.spaceId });
  return { ok: r.ok, reason: r.reason || null };
}
function refuseMemoryProposal(id) {
  const r = commitMemoryOps([{ op: 'refuse', id: id }], { by: 'user' });
  return { ok: r.ok, reason: r.reason || null };
}

// Correction du profil déjà en attente pour ce souvenir, depuis cet Espace.
function pendingMemoryEdit(memId, spaceId) {
  return loadMemoryProposals().find(p => p.state === 'pending' && p.op === 'edit' && p.memId === memId && p.spaceId === spaceId) || null;
}

// Où en est la proposition d'un ack : null (il n'en porte pas) ou { state,
// content? }, `state` parmi 'pending', 'refused', 'accepted', 'closed' (sans
// objet), 'full' (jamais créée). Le stockage fait foi, puis ce que l'ack a
// retenu du geste : une proposition refusée ou un journal finissent par sortir.
// Pure.
function memoryProposalView(ack, proposals, entries) {
  if (!ack) return null;
  if (!ack.proposalId) return ack.proposalState === 'full' ? { state: 'full' } : null;
  const p = proposals.find(x => x.id === ack.proposalId);
  if (p) return { state: p.state, content: p.content };
  const done = entries.find(e => e.proposalId === ack.proposalId);
  if (done) return { state: done.undone ? 'closed' : 'accepted' };
  return { state: ack.proposalState || 'closed' };
}

// Écriture des souvenirs et rafraîchissement des surfaces : le second vit ici,
// pas chez les appelants. Les outils memory__* n'ont pas de DOM, et la liste de
// l'Espace, ouverte à côté du fil, montrait l'ancien contenu après un
// memory__update réussi. Rend `false` si le navigateur a refusé l'écriture.
function persistMemories(arr, quiet) {
  if (!writeLocalStorage(MEMORIES_KEY, JSON.stringify(arr), quiet)) return false;
  if (typeof refreshVisibleMemoryLists === 'function') refreshVisibleMemoryLists();
  return true;
}

function _restoreLocalStorageRaw(key, raw) {
  try { if (raw === null) localStorage.removeItem(key); else localStorage.setItem(key, raw); }
  catch (e) { console.error('[miaou] retour arrière impossible sur ' + key, e); }
}

// Écrit l'état entier ou rien. Les souvenirs passent en dernier : leur écriture
// rafraîchit l'écran, qui lira aussi le journal.
//
// Stockage plein : le journal n'est qu'un historique, il cède la place. Ses
// entrées les plus anciennes sortent par moitiés jusqu'à ce que tout tienne,
// sinon « Oublier », qui n'ajoute que quelques octets, serait refusé à cause de
// lui. Seule la dernière tentative, journal vide, est annoncée par un toast.
function writeMemoryState(next) {
  const rawJournal = localStorage.getItem(MEMORY_JOURNAL_KEY);
  const rawProposals = localStorage.getItem(MEMORY_PROPOSALS_KEY);
  const proposals = JSON.stringify(next.proposals || []);
  const writeProposals = proposals !== (rawProposals === null ? '[]' : rawProposals);
  let entries = next.journal.entries;
  for (;;) {
    const quiet = entries.length > 0;
    if ((!writeProposals || writeLocalStorage(MEMORY_PROPOSALS_KEY, proposals, quiet))
        && writeLocalStorage(MEMORY_JOURNAL_KEY, JSON.stringify({ entries: entries, epochs: next.journal.epochs }), quiet)
        && persistMemories(next.memories, quiet)) return true;
    if (!entries.length) break;
    entries = entries.slice(Math.ceil(entries.length / 2));
  }
  if (writeProposals) _restoreLocalStorageRaw(MEMORY_PROPOSALS_KEY, rawProposals);
  _restoreLocalStorageRaw(MEMORY_JOURNAL_KEY, rawJournal);
  return false;
}

// Point d'écriture des souvenirs. Rend { ok, reason?, applied, unchanged, refused } ;
// `reason` : 'write' (le navigateur a refusé), 'missing' ou 'invalid' (aucune
// opération retenue). Un appelant qui reçoit `ok: false` le dit.
function commitMemoryOps(ops, meta) {
  const stamped = (ops || []).map(op => Object.assign({ journalId: genMemoryJournalId() }, op));
  const r = memoryApply(loadMemoryState(), stamped, meta, Date.now());
  const out = { ok: true, applied: r.applied, unchanged: r.unchanged, refused: r.refused };
  if (r.applied.length) {
    if (!writeMemoryState(r.state)) return { ok: false, reason: 'write', applied: [], unchanged: [], refused: r.refused };
  } else if (r.refused.length && !r.unchanged.length) {
    out.ok = false;
    out.reason = r.refused[0].reason;
  }
  return out;
}

function _commitMemoryOp(op, meta) {
  const r = commitMemoryOps([op], meta);
  const journalId = r.ok && r.applied[0] ? r.applied[0].journalId || null : null;
  return { ok: r.ok, reason: r.reason || null, journalId: journalId };
}

// Gestes sur UN souvenir. `meta` omis = geste de l'utilisateur dans l'écran.
// Rendent { ok, reason, journalId }.
function saveMemory(entry, meta)         { return _commitMemoryOp({ op: 'add', entry: entry }, meta); }
function editMemory(id, content, meta)   { return _commitMemoryOp({ op: 'edit', id: id, content: content }, meta); }
function suppressMemory(id, meta)        { return _commitMemoryOp({ op: 'remove', id: id }, meta); }
function judgeMemory(id, verdict)        { return _commitMemoryOp({ op: verdict === 'wrong' || verdict === 'useless' ? 'remove' : 'judge', id: id, verdict: verdict }); }
function restoreMemory(id, meta)         { return _commitMemoryOp({ op: 'restore', id: id }, meta); }
function promoteMemory(id, meta)         { return _commitMemoryOp({ op: 'promote', id: id }, meta); }
function forgetMemory(id, meta)          { return _commitMemoryOp({ op: 'forget', id: id }, meta); }

// ── Annulation ──────────────────────────────────────────────────────────────

// Ce qui empêche d'annuler une entrée : 'gone', 'changed', ou null. Pure.
function memoryUndoBlock(memories, entry) {
  const current = memories.find(e => e && e.id === entry.memId);
  if (!current) return 'gone';
  return sameMemorySnapshot(memorySnapshot(current), entry.after) ? null : 'changed';
}

// Annule une entrée du journal, si le souvenir est encore dans l'état qu'elle a
// laissé. Pure. Rend { ok, reason?, state? } ; `reason` : 'evicted' (l'entrée
// n'est plus au journal), 'gone' (souvenir supprimé depuis), 'changed'.
// Déjà annulée ailleurs : rien à refaire, ce n'est pas un refus.
// Un ajout automatique annulé devient un contre-exemple rétablissable ; un ajout
// demandé disparaît, comme s'il n'avait pas eu lieu.
function memoryUndo(state, journalId, epochId, now) {
  const k = state.journal.entries.findIndex(e => e.id === journalId);
  if (k < 0) return { ok: false, reason: 'evicted' };
  const entry = state.journal.entries[k];
  if (entry.undone) return { ok: true, state: null };
  const block = memoryUndoBlock(state.memories, entry);
  if (block) return { ok: false, reason: block };
  const i = state.memories.findIndex(e => e && e.id === entry.memId);

  const memories = state.memories.slice();
  const next = Object.assign({}, memories[i]);
  if (entry.before) {
    if (next.content !== entry.before.content) { next.content = entry.before.content; next.updated_at = now; }
    next.scope = entry.before.scope;
    if (entry.before.suppressed) next.suppressed = true; else _liftMemorySuppression(next);
    if (entry.prior) for (const k of MEMORY_PROVENANCE) { if (entry.prior[k] != null) next[k] = entry.prior[k]; else delete next[k]; }
    memories[i] = next;
  } else if (entry.by === 'auto') {
    next.suppressed = true;
    next.verdict = 'useless';
    memories[i] = next;
  } else {
    memories.splice(i, 1);
  }
  const entries = state.journal.entries.slice();
  entries[k] = Object.assign({}, entry, { undone: now });
  const epochs = Object.assign({}, state.journal.epochs);
  epochs[entry.after.scope] = epochId;
  if (entry.before) epochs[entry.before.scope] = epochId;
  return { ok: true, state: { memories, journal: { entries, epochs }, proposals: reconcileMemoryProposals(state.proposals, memories) } };
}

function undoMemoryJournal(journalId) {
  const r = memoryUndo(loadMemoryState(), journalId, genMemoryJournalId(), Date.now());
  if (!r.ok) return { ok: false, reason: r.reason };
  if (r.state && !writeMemoryState(r.state)) return { ok: false, reason: 'write' };
  return { ok: true };
}

// Annulation d'un ack sans entrée de journal : ack d'avant le journal, entrée
// sortie du journal, ou sauvegarde importée. Même garde, sur ce que l'ack
// porte. Pure : rend { op } à appliquer, ou { reason }.
function legacyMemoryUndoOp(kind, ack, current) {
  if (!current) return { reason: 'gone' };
  const same = ack.content == null || current.content === ack.content;
  if (kind === 'memory_create') {
    return same && !current.suppressed ? { op: { op: 'forget', id: ack.id } } : { reason: 'changed' };
  }
  if (kind === 'memory_update') {
    // Correction d'un souvenir de profil : l'ack porte la copie d'Espace, pas lui.
    if (ack.scope === 'profile') return same && !current.suppressed ? { op: { op: 'forget', id: ack.id } } : { reason: 'changed' };
    if (ack.prevContent == null) return { reason: 'unknown' };
    return same ? { op: { op: 'edit', id: ack.id, content: ack.prevContent, origin: 'asked' } } : { reason: 'changed' };
  }
  if (kind === 'memory_delete') {
    return same && current.suppressed ? { op: { op: 'restore', id: ack.id } } : { reason: 'changed' };
  }
  return { reason: 'unknown' };
}

// `undo` des trois kinds memory_* (ACK_KINDS). Rend { ok, reason? }.
function undoMemoryAck(ack) {
  if (ack.journalId) {
    const r = undoMemoryJournal(ack.journalId);
    if (r.ok || r.reason !== 'evicted') return r;
  }
  const d = legacyMemoryUndoOp(ackKindOf(ack), ack, loadMemories().find(e => e && e.id === ack.id) || null);
  return d.op ? _commitMemoryOp(d.op) : { ok: false, reason: d.reason };
}

// Ce que l'écran dit d'une annulation refusée : une cause par refus. Pure.
function memoryUndoRefusalText(reason) {
  const why = {
    changed: 'souvenir modifié depuis',
    gone: 'souvenir supprimé depuis',
    unknown: 'ancien contenu inconnu',
    write: 'le navigateur a refusé l\'écriture',
  }[reason] || 'souvenir introuvable';
  return 'Non annulé\u00a0: ' + why;
}

// Pourquoi une entrée ne s'annule plus, pour l'écran, '' si elle le peut. Pure.
function memoryUndoState(memories, entry) {
  return entry.undone ? 'annulé' : { changed: 'modifié depuis', gone: 'supprimé depuis' }[memoryUndoBlock(memories, entry)] || '';
}

// ── Ce que l'écran en montre ────────────────────────────────────────────────
// Purs : l'écran (ui.js) ne fait que composer.

function memoryUsage(memories, scope) {
  return memories.reduce((n, e) => e && !e.suppressed && (e.scope || DEFAULT_SPACE_ID) === scope ? n + (e.content || '').length : n, 0);
}

// Part que la passe automatique n'a pas le droit d'élaguer. Pure.
function memoryProtectedUsage(memories, scope) {
  return memoryUsage(memories.filter(e => e && !(e.origin === 'auto' && !e.verdict)), scope);
}

// Vide pour un souvenir d'avant le journal : sa provenance est inconnue.
function memoryOriginText(e) {
  return { auto: 'Retenu automatiquement', asked: 'À la demande', user: 'Écrit à la main' }[e.origin] || '';
}

function memoryDiscardText(e) {
  return { wrong: 'Jugé faux', useless: 'Jugé inutile' }[e.verdict] || (e.pruned ? 'Retiré faute de place' : 'Oublié');
}

// Date du dernier retrait, null si le journal l'a perdue.
function memoryDiscardedAt(entries, id) {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].memId === id && !entries[i].undone && entries[i].after && entries[i].after.suppressed) return entries[i].at;
  }
  return null;
}

// Entrées d'une portée, la plus récente d'abord. Un passage au profil est inscrit
// dans l'Espace quitté : le profil le montre aussi, c'est là qu'on viendra l'annuler.
function memoryJournalFor(entries, scope) {
  return entries.filter(e => e.before !== undefined && (e.scope === scope || (e.after && e.after.scope === scope))).reverse();
}

function memoryJournalLabel(e) {
  return { add: 'Ajout', edit: 'Correction', remove: 'Retrait', restore: 'Rétablissement', promote: 'Passage au profil' }[e.op] || '';
}

function memoryJournalAuthor(e) {
  const who = e.proposalId ? 'Proposition acceptée'
    : { auto: 'MIAOU, automatiquement', model: 'Le modèle, à la demande', user: 'À la main' }[e.by] || '';
  return who + (e.verdict === 'wrong' ? ', jugé faux' : e.verdict === 'useless' ? ', jugé inutile' : e.pruned ? ', faute de place' : '');
}

// D'où vient un souvenir ou une proposition : { id, title } si la conversation est
// dans l'Espace affiché, sinon son Espace seul ({ space }), jamais son titre
// (piège 18). { gone } : supprimée, ou partie ailleurs quand on regarde un Espace,
// qui ne dit pas où. null : provenance inconnue.
function memoryConvRef(convId, scope, spaceId, convs, spaces) {
  if (!convId) return null;
  const conv = convs.find(c => c.id === convId);
  if (conv && spaceConvIds(spaceId, convs).has(convId)) return { id: convId, title: convLabel(conv).text };
  const space = conv && scope === 'profile' ? spaces.find(s => s.id === (conv.spaceId || DEFAULT_SPACE_ID)) : null;
  return space ? { space: space.name || '' } : { gone: true };
}

// ── Cascades ────────────────────────────────────────────────────────────────

// Une conversation supprimée emporte ses citations, pas les souvenirs qu'elle a
// donnés. Pure ; rend null si rien ne la citait.
function memoryStateWithoutConversation(state, convId) {
  let changed = false;
  const strip = e => {
    if (!e) return e;
    const own = e.convId === convId && e.quote != null;
    const old = e.prior && e.prior.convId === convId && e.prior.quote != null;
    if (!own && !old) return e;
    changed = true;
    const out = Object.assign({}, e);
    if (own) delete out.quote;
    if (old) { out.prior = Object.assign({}, e.prior); delete out.prior.quote; }
    return out;
  };
  const next = {
    memories: state.memories.map(strip),
    journal: { entries: state.journal.entries.map(strip), epochs: state.journal.epochs },
    proposals: (state.proposals || []).map(strip),
  };
  return changed ? next : null;
}

function dropMemoryConversation(convId) {
  dropConvMemories(convId);
  const next = memoryStateWithoutConversation(loadMemoryState(), convId);
  if (next) writeMemoryState(next);
  const marks = loadMemoryMarks();
  if (Object.prototype.hasOwnProperty.call(marks, convId)) {
    delete marks[convId];
    writeLocalStorage(MEMORY_MARKS_KEY, JSON.stringify(marks));
  }
}

// Un Espace supprimé emporte tout de sa portée : souvenirs (oubliés compris),
// journal, propositions. Pure ; rend null si rien ne s'y rattachait.
function memoryStateWithoutScope(state, scope) {
  const proposals = state.proposals || [];
  const next = {
    memories: state.memories.filter(m => (m && m.scope || DEFAULT_SPACE_ID) !== scope),
    journal: { entries: state.journal.entries.filter(e => e.scope !== scope), epochs: Object.assign({}, state.journal.epochs) },
    proposals: proposals.filter(p => p.spaceId !== scope),
  };
  delete next.journal.epochs[scope];
  const changed = next.memories.length !== state.memories.length || next.proposals.length !== proposals.length
    || next.journal.entries.length !== state.journal.entries.length || state.journal.epochs[scope] !== undefined;
  return changed ? next : null;
}

function dropMemoryScope(scope) {
  const next = memoryStateWithoutScope(loadMemoryState(), scope);
  if (next) writeMemoryState(next);
}
