// ── Branches de conversation (lot BC) ───────────────────────────────────────
// Éditer un message ou régénérer une réponse n'efface plus la suite du fil : elle
// est rangée à côté, et un sélecteur « ‹ 2/3 › » permet d'y revenir. Spécification :
// docs/branches.md.
//
// `conv.messages` reste le fil ACTIF, linéaire : aucun de ses lecteurs (envoi,
// recherche, résumé, exports, outils) ne connaît les branches. Les suites
// écartées vivent dans le store `branches`, un record par conversation :
//
//   { id: convId, forks: [ { at, active, alts: [ alt | null, … ] } ] }
//   alt = { ts, messages: [ … ], forks: [ … ] }
//
// `at` : index, dans le fil, du premier message qui diffère. Il reste juste parce
// que le fil ne change qu'en FIN (ajouts) ou par ces deux gestes. `alts[active]`
// vaut toujours null : cette suite-là est celle du fil. Une suite rangée emporte
// les bifurcations plus profondes qu'elle.

// ── Purs ────────────────────────────────────────────────────────────────────

function branchForks(rec) {
  return rec && Array.isArray(rec.forks) ? rec.forks : [];
}

// Range la suite `tail` (forme persistée) du fil, coupée à `at`. Rend le record
// suivant ; l'entrée n'est pas mutée. Une suite VIDE (réponse jamais arrivée)
// n'est pas une version : rien à garder.
function branchStow(rec, convId, at, tail, ts) {
  const forks = branchForks(rec);
  const before = forks.filter(f => f.at < at);
  const same = forks.find(f => f.at === at);
  if (!tail || !tail.length) return { id: convId, forks: same ? before.concat([same]) : before };
  const alt = { ts: ts, messages: tail, forks: forks.filter(f => f.at > at) };
  const alts = same ? same.alts.slice() : [null];
  alts[same ? same.active : 0] = alt;
  alts.push(null);
  return { id: convId, forks: before.concat([{ at: at, active: alts.length - 1, alts: alts }]) };
}

// Passe la bifurcation `at` sur sa version `to`. `tail` : la suite active, rangée
// à la place de celle qu'on reprend. Rend { rec, messages } — la suite à remettre
// dans le fil — ou null si la version n'existe pas.
function branchSwitch(rec, at, to, tail, ts) {
  const forks = branchForks(rec);
  const same = forks.find(f => f.at === at);
  if (!same || to === same.active || !same.alts[to]) return null;
  const target = same.alts[to];
  const alts = same.alts.slice();
  let active = to;
  alts[to] = null;
  if (tail && tail.length) {
    alts[same.active] = { ts: ts, messages: tail, forks: forks.filter(f => f.at > at) };
  } else {
    // Version active vide (régénération en échec) : elle disparaît en la quittant.
    alts.splice(same.active, 1);
    if (same.active < to) active--;
  }
  const kept = alts.length > 1 ? [{ at: at, active: active, alts: alts }] : [];
  return {
    rec: { id: rec.id, forks: forks.filter(f => f.at < at).concat(kept, branchForks(target)) },
    messages: target.messages,
  };
}

// Position affichée d'une bifurcation : { n, count, prev, next } (`prev`/`next` :
// index de la version voisine, ou -1).
function branchPosition(fork) {
  const count = fork.alts.length;
  return {
    n: fork.active + 1, count: count,
    prev: fork.active > 0 ? fork.active - 1 : -1,
    next: fork.active < count - 1 ? fork.active + 1 : -1,
  };
}

// Les bilans « défait » (et leur « refaire ») des écritures `local` se périment sur
// les gestes qui suivent DANS LE FIL. Une branche qu'on quitte emporte les siens :
// `refaire` remettrait alors des fichiers que ses commandes ont changés depuis. On
// retire donc ces bilans du fil repris ; « défaire », lui, reste, avec sa confirmation.
function dropUndoneLocalRestores(thread) {
  let n = 0;
  for (const m of thread || []) {
    if (m && m.localRestore && m.localRestore.state === 'undone') { delete m.localRestore; n++; }
  }
  return n;
}

// Records `branches` d'une sauvegarde, prêts pour le `put`. Section absente
// (sauvegarde antérieure) → tableau vide. Une forme illisible est écartée : le fil
// actif n'en dépend pas.
function extractImportedBranches(payload, convIds) {
  const idb = payload && payload.idb && typeof payload.idb === 'object' ? payload.idb : {};
  const known = new Set(convIds || []);
  const cleanForks = (forks) => (Array.isArray(forks) ? forks : []).map(f => {
    if (!f || !Number.isInteger(f.at) || f.at < 0 || !Array.isArray(f.alts)) return null;
    if (!Number.isInteger(f.active) || f.active < 0 || f.active >= f.alts.length) return null;
    const alts = f.alts.map((a, i) => i === f.active ? null
      : (a && Array.isArray(a.messages) && a.messages.length)
        ? { ts: Number(a.ts) || 0, messages: a.messages, forks: cleanForks(a.forks) } : undefined);
    return alts.length < 2 || alts.indexOf(undefined) >= 0 ? null : { at: f.at, active: f.active, alts: alts };
  }).filter(Boolean);
  return (Array.isArray(idb.branches) ? idb.branches : [])
    .filter(r => r && typeof r.id === 'string' && known.has(r.id))
    .map(r => ({ id: r.id, forks: cleanForks(r.forks) }))
    .filter(r => r.forks.length);
}

// ── Stockage ────────────────────────────────────────────────────────────────

// Record de la conversation AFFICHÉE, seul gardé en mémoire : les suites écartées
// ne pèsent rien tant qu'on n'ouvre pas la conversation. C'est la raison d'un store
// à part (un champ de la conversation irait dans l'étage 1 du cache, permanent).
let _branchRecord = null;

function currentBranchRecord() {
  return _branchRecord && _branchRecord.id === currentConvId ? _branchRecord : null;
}

function setCurrentBranchRecord(convId, rec) {
  if (convId === currentConvId) _branchRecord = rec || null;
}

function readBranchRecord(convId) {
  return openConvDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction('branches', 'readonly');
    const req = tx.objectStore('branches').get(convId);
    req.onsuccess = () => resolve(req.result || null);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('transaction avortée'));
  }));
}

// Pour openConversation : une lecture en échec n'empêche pas d'ouvrir le fil.
function loadBranchRecordSafe(convId) {
  return readBranchRecord(convId).catch(e => {
    console.error('[miaou] branches illisibles :', e && e.message);
    return null;
  });
}

function readAllBranchRecords() {
  return openConvDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction('branches', 'readonly');
    const req = tx.objectStore('branches').getAll();
    req.onsuccess = () => resolve(req.result || []);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('transaction avortée'));
  }));
}

function replaceBranchesFromImport(records) {
  return openConvDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction('branches', 'readwrite');
    for (const r of records || []) tx.objectStore('branches').put(r);
    tx.oncomplete = () => resolve((records || []).length);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => {
      noteStorageWriteFailure('import', 'branches', tx.error);
      reject(tx.error || new Error('transaction avortée'));
    };
  }));
}

// À poser dans la transaction qui écrit la conversation (persistConversation) :
// le fil raccourci et la suite rangée partent ENSEMBLE, ou pas du tout. `mutate`
// est appliqué au record LU dans la transaction, pas à la copie en mémoire.
function putBranchesInTx(tx, convId, mutate) {
  const store = tx.objectStore('branches');
  const req = store.get(convId);
  req.onsuccess = () => {
    const next = mutate(req.result || null);
    if (next && next.forks.length) store.put(next);
    else store.delete(convId);
  };
}

// Le résumé se juge à jour sur le NOMBRE de messages : deux branches de même
// longueur se confondraient. Le compte est donc effacé, le résumé reste servi en
// attendant d'être refait.
function markSummaryOutdated(convId) {
  const e = getSummaryEntry(convId);
  if (e && !e.suppressed && e.messageCount >= 0) saveSummary(convId, Object.assign({}, e, { messageCount: -1 }));
}

// ── Gestes ──────────────────────────────────────────────────────────────────

// Coupe le fil affiché à `at` et range ce qui suit. Rend la mutation à passer à
// `persistCurrent`, pour que l'appelant n'écrive qu'une fois.
function stowThreadTail(at) {
  const tail = projectThreadToMessages(currentThread.slice(at));
  const convId = currentConvId;
  const ts = Date.now();
  const mutate = rec => branchStow(rec, convId, at, tail, ts);
  setCurrentBranchRecord(convId, mutate(currentBranchRecord()));
  currentThread = currentThread.slice(0, at);
  markSummaryOutdated(convId);
  return mutate;
}

// Motif de refus d'un changement de version, ou ''. Mêmes occupations que les
// gestes d'allègement (`reclaimOccupation`) : autre onglet et agent terminé compris.
function branchSwitchRefusal(convId) {
  if (sending || _sendResolving || reclaimOccupation(convId)) return 'La conversation est occupée ou en lecture seule.';
  if (hasWorkingAgent(convId)) return 'Un agent de cette conversation travaille : impossible de changer de version pour l\'instant.';
  return '';
}

let _branchSwitching = false;
async function switchThreadBranch(at, to) {
  const convId = currentConvId;
  if (!convId || _branchSwitching || branchSwitchRefusal(convId)) return false;
  _branchSwitching = true;
  try {
    const thread = currentThread;
    const rec = await readBranchRecord(convId);
    // Relu après l'await : la conversation a pu changer, repartir ou être rechargée.
    if (currentConvId !== convId || currentThread !== thread || branchSwitchRefusal(convId)) return false;
    const outgoing = projectThreadToMessages(thread.slice(at));
    const res = branchSwitch(rec, at, to, outgoing, Date.now());
    if (!res) { setCurrentBranchRecord(convId, rec); syncBranchSelectors(); return false; }
    currentThread = thread.slice(0, at).concat(projectConvMessages({ messages: res.messages }));
    if (outgoing.some(m => m.localWrite)) dropUndoneLocalRestores(currentThread);
    setCurrentBranchRecord(convId, res.rec);
    markSummaryOutdated(convId);
    persistCurrent(() => res.rec);
    clearCompactionUndoneBanner();
    _lastContextManifest = null;   // le dernier envoi décrivait l'autre branche
    syncContextCounter();
    return true;
  } catch (e) {
    console.error('[miaou] changement de version :', e && e.message);
    return false;
  } finally {
    _branchSwitching = false;
  }
}

// ── Sélecteur ───────────────────────────────────────────────────────────────

const ICON_BRANCH_PREV = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 6 9 12 15 18"/></svg>';
const ICON_BRANCH_NEXT = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"/></svg>';

// Bulle qui porte le sélecteur : la première de la suite, tête de son groupe si
// c'est une réponse. Suite vide (réponse jamais arrivée) : la bulle d'avant, seul
// endroit d'où revenir.
function branchHost(at) {
  const bubbles = Array.from($('thread').querySelectorAll('.msg'));
  const first = bubbles.find(b => msgIndex(b) >= at);
  if (first) return { wrap: isAssistantMsgEl(first) ? assistantGroupLeader(first) : first, empty: false };
  return bubbles.length ? { wrap: bubbles[bubbles.length - 1], empty: true } : null;
}

function buildBranchSelector(fork, disabledHint) {
  const pos = branchPosition(fork);
  const el = document.createElement('span');
  el.className = 'msg-branch';
  el.dataset.at = fork.at;
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Version ' + pos.n + ' sur ' + pos.count);
  const button = (dir, to, icon, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'msg-branch-btn';
    b.dataset.dir = dir;
    b.innerHTML = icon;
    b.disabled = to < 0 || !!disabledHint;
    setTip(b, disabledHint || label);
    b.onclick = (e) => onBranchBtn(fork.at, to, dir, e.detail === 0);
    return b;
  };
  const count = document.createElement('span');
  count.className = 'msg-branch-count';
  count.textContent = pos.n + '/' + pos.count;
  el.append(button('prev', pos.prev, ICON_BRANCH_PREV, 'Version précédente'), count,
    button('next', pos.next, ICON_BRANCH_NEXT, 'Version suivante'));
  return el;
}

// Repeint les sélecteurs du fil affiché. Appelé par syncLastAssistantActions, donc
// à chaque rendu du fil et à chaque changement d'occupation.
function syncBranchSelectors() {
  const thread = $('thread');
  const forks = branchForks(currentBranchRecord());
  if (sending) {
    // Le fil est en avance sur l'écran : on ne replace rien. Le sélecteur posé
    // faute de réponse n'a plus lieu d'être, elle arrive.
    for (const el of thread.querySelectorAll('.msg-branch')) {
      if (el.classList.contains('msg-branch--empty')) el.remove();
      else for (const b of el.querySelectorAll('button')) b.disabled = true;
    }
    return;
  }
  for (const el of thread.querySelectorAll('.msg-branch')) el.remove();
  if (!forks.length || !currentConvId) return;
  const hint = hasWorkingAgent(currentConvId) ? branchSwitchRefusal(currentConvId) : '';
  for (const fork of forks) {
    const host = branchHost(fork.at);
    if (!host) continue;
    const el = buildBranchSelector(fork, hint);
    if (host.empty) el.classList.add('msg-branch--empty');
    const user = host.wrap.querySelector('.msg-user-footer');
    if (user) user.prepend(el);
    else { const meta = host.wrap.querySelector('.meta-actions'); if (meta) meta.prepend(el); }
  }
}

async function onBranchBtn(at, to, dir, fromKeyboard) {
  const m = $('messages');
  const before = branchHost(at);
  const top = before ? before.wrap.getBoundingClientRect().top : null;
  if (!await switchThreadBranch(at, to)) return;
  clearThreadTailSpace();   // la place gardée sous la dernière bulle envoyée valait pour l'autre version
  rerenderCurrentThread();
  // Le rendu descend au fond du fil ; ici on reste sur le message dont on compare
  // les versions. Tenu pendant la stabilisation : hors écran, une bulle neuve n'a
  // qu'une hauteur estimée (`content-visibility`), une seule correction viserait faux.
  const after = branchHost(at);
  if (after && top != null) {
    const place = () => { m.scrollTop += after.wrap.getBoundingClientRect().top - top; };
    place();
    stickToBottomWhileSettling(place);
  }
  for (const b of $('thread').querySelectorAll('.msg')) if (msgIndex(b) >= at) b.classList.add('branch-in');
  if (!fromKeyboard) return;
  // Le bouton pressé a disparu avec l'ancien rendu : le focus passe à son successeur.
  const sel = $('thread').querySelector('.msg-branch[data-at="' + at + '"]');
  const next = sel && (sel.querySelector('[data-dir="' + dir + '"]:not(:disabled)') || sel.querySelector('button:not(:disabled)'));
  if (next) next.focus({ preventScroll: true });
}
