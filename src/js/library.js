// ── Bibliothèque de l'Espace : écritures, versions, défaire (lot AZ-2) ──────
//
// Point d'écriture UNIQUE des fichiers de bibliothèque (`writeLibraryRecord`) :
// dépôt, renommage, description, édition, remplacement et défaire y passent.
// Il range la version d'avant quand l'appelant la demande, met le cache de
// session à jour AVANT d'attendre l'écriture (une seconde écriture du même
// onglet lancée pendant l'attente lit l'état neuf), écrit, et rafraîchit le
// panneau Fichiers. Sans lui, une description générée n'atteignait pas le cache
// de l'onglet (un record reconstruit depuis le cache l'aurait effacée), et le
// panneau dépendait de chaque appelant.
//
// Versions : store IDB `versions` (hors `resources` : ni chargé avec la
// bibliothèque, ni exporté), une entrée par état remplacé, purgée avec son
// fichier ou son Espace, et à l'écriture au-delà de 20 versions, 64 Mo ou
// 30 jours par fichier (la plus récente toujours gardée).

const LIBRARY_VERSIONS_MAX = 20;
const LIBRARY_VERSIONS_MAX_AGE_MS = 30 * 24 * 3600 * 1000;

function generateVersionId(rand) {
  return 'ver_' + Math.floor((typeof rand === 'function' ? rand() : Math.random()) * 1e12).toString(36) +
    Date.now().toString(36);
}

// Version d'un record de bibliothèque tel qu'il est (son état d'AVANT une
// écriture). `reason` : 'edit' | 'write' | 'undo' | 'redo' | 'promote'. Pure au
// sens du cache d'empreintes (l'empreinte est relue, jamais crue du champ).
function makeLibraryVersion(record, reason, now, rand) {
  const v = {
    id: generateVersionId(rand), targetId: record.id, spaceId: record.spaceId || null,
    createdAt: now, reason: reason,
    name: record.name, mime: record.mime, class: record.class,
    description: record.description || '', size: record.data && record.data.byteLength != null ? record.data.byteLength : (record.size || 0),
    sha256: recordSha256(record), data: record.data,
  };
  if (record.descriptionBy) v.descriptionBy = record.descriptionBy;
  if (record.w && record.h) { v.w = record.w; v.h = record.h; }
  if (record.source) v.source = record.source;
  if (record.createdAt) v.fileCreatedAt = record.createdAt;
  return v;
}

// Ids des versions à retirer d'un fichier (pur) : au plus `max` versions,
// `maxBytes` octets cumulés et aucune plus vieille que `maxAge`, la plus récente
// toujours gardée. `list` : [{ id, createdAt, size }].
function pruneVersions(list, now, opts) {
  const o = opts || {};
  const max = o.max != null ? o.max : LIBRARY_VERSIONS_MAX;
  const maxBytes = o.maxBytes != null ? o.maxBytes : MAX_INLINE_BYTES;
  const maxAge = o.maxAge != null ? o.maxAge : LIBRARY_VERSIONS_MAX_AGE_MS;
  const sorted = (Array.isArray(list) ? list : []).slice().sort((a, b) => (b.createdAt - a.createdAt) || (a.id < b.id ? 1 : -1));
  const drop = [];
  let bytes = 0;
  sorted.forEach((v, i) => {
    bytes += Number(v.size) || 0;
    if (i === 0) return;
    if (i >= max || bytes > maxBytes || now - v.createdAt > maxAge) drop.push(v.id);
  });
  return drop;
}

// ── Store `versions` ─────────────────────────────────────────────────────────

function _versionsTx(mode, fn) {
  return openResourceDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction('versions', mode);
    const out = fn(tx.objectStore('versions'));
    tx.oncomplete = () => resolve(out && out.value !== undefined ? out.value : undefined);
    tx.onerror = e => reject(e.target.error);
    tx.onabort = () => {
      if (mode === 'readwrite') noteStorageWriteFailure('version', '', tx.error);
      reject(tx.error || new Error('transaction avortée'));
    };
  }));
}

function putLibraryVersion(v) {
  return _versionsTx('readwrite', store => { store.put(v); return null; });
}

function getLibraryVersion(id) {
  return _versionsTx('readonly', store => {
    const box = { value: null };
    store.get(id).onsuccess = e => { box.value = e.target.result || null; };
    return box;
  });
}

function getLibraryVersionsByTarget(targetId) {
  return _versionsTx('readonly', store => {
    const box = { value: [] };
    store.index('by_target').getAll(targetId).onsuccess = e => { box.value = e.target.result || []; };
    return box;
  });
}

function _deleteVersionsBy(indexName, key) {
  return _versionsTx('readwrite', store => {
    const req = store.index(indexName).openCursor(IDBKeyRange.only(key));
    req.onsuccess = e => { const c = e.target.result; if (c) { c.delete(); c.continue(); } };
    return null;
  });
}
function deleteLibraryVersionsByTarget(targetId) { return _deleteVersionsBy('by_target', targetId); }
function deleteLibraryVersionsBySpace(spaceId) { return _deleteVersionsBy('by_space', spaceId); }

function deleteLibraryVersions(ids) {
  if (!ids || !ids.length) return Promise.resolve();
  return _versionsTx('readwrite', store => { for (const id of ids) store.delete(id); return null; });
}

// Range une version et fait le ménage de son fichier. Rend l'id de la version.
async function storeLibraryVersion(record, reason) {
  const v = makeLibraryVersion(record, reason, Date.now(), Math.random);
  await putLibraryVersion(v);
  try {
    const all = await getLibraryVersionsByTarget(record.id);
    await deleteLibraryVersions(pruneVersions(all.map(x => ({ id: x.id, createdAt: x.createdAt, size: x.size })), Date.now()));
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] ménage des versions :', e && e.message);
  }
  return v.id;
}

// ── Écrivain unique ──────────────────────────────────────────────────────────

// Écrit `next` (record complet de bibliothèque). `opts.versionOf` : record dont
// l'état est rangé en version AVANT l'écriture (`opts.reason`). Cache posé avant
// tout await ; un échec le remet. Rend { ok: true, record, versionId } ou
// { ok: false, message }.
async function writeLibraryRecord(next, opts) {
  const o = opts || {};
  const prev = getCachedRecord(next.id);
  _cacheRecord(next);
  let versionId = null;
  try {
    if (o.versionOf) versionId = await storeLibraryVersion(o.versionOf, o.reason || 'edit');
    await putResource(next);
  } catch (e) {
    if (getCachedRecord(next.id) === next) { if (prev) _cacheRecord(prev); else _uncacheRecord(next.id); }
    if (typeof console !== 'undefined') console.warn('[miaou] writeLibraryRecord:', e && e.message);
    return { ok: false, message: 'Échec de l’écriture dans la bibliothèque.' };
  }
  if (typeof requestPersistence === 'function') requestPersistence();
  // Rafraîchissement au point d'écriture (le helper garde Espace actif et
  // panneau visible). `typeof` : le runner QuickJS charge ce fichier sans ui.js.
  if (typeof refreshVisibleSpaceLibrary === 'function') refreshVisibleSpaceLibrary(next.spaceId);
  return { ok: true, record: next, versionId: versionId };
}

// Record de bibliothèque le plus frais pour cet onglet : le cache s'il le
// tient (toute écriture de l'onglet l'y pose avant d'attendre), sinon IDB (un
// autre onglet l'a écrit et l'a fait évincer). null s'il n'existe pas ou n'est
// pas un fichier de bibliothèque.
async function freshLibraryRecord(id) {
  const cached = getCachedRecord(id);
  if (cached) return cached.kind === 'library' ? cached : null;
  let rec = null;
  try { rec = await getResource(id); } catch (e) { rec = null; }
  if (!rec || rec.kind !== 'library') return null;
  // Écrit dans l'onglet pendant l'attente : le cache gagne.
  const again = getCachedRecord(id);
  if (again) return again.kind === 'library' ? again : null;
  _cacheStoredRecord(rec);
  return getCachedRecord(id);
}

// Change des métadonnées (nom, description) sans toucher aux octets : base
// lue par freshLibraryRecord, `patch(base)` rend les champs à changer, ou null
// pour ne rien écrire. Rend le record écrit, ou null.
async function updateLibraryRecordFields(id, patch) {
  const base = await freshLibraryRecord(id);
  if (!base) return null;
  const fields = patch(base);
  if (!fields) return base;
  const out = await writeLibraryRecord(Object.assign({}, base, fields));
  return out.ok ? out.record : null;
}

// Records de bibliothèque écrits par un autre onglet (`invalidate-resources`) :
// évincés du cache par le message, relus dans IDB pour que les outils de
// l'onglet les trouvent encore (sans cela : « introuvable » jusqu'au prochain
// chargement de la bibliothèque). Un record supprimé n'est pas relu.
function reloadLibraryRecords(ids) {
  for (const id of ids || []) {
    if (!/^file_/.test(String(id))) continue;
    getResource(id).then(rec => {
      if (rec && rec.kind === 'library' && !getCachedRecord(id)) _cacheStoredRecord(rec);
    }).catch(() => {});
  }
}

// Purges en cascade des versions (suppression d'un fichier, d'un Espace).
function purgeLibraryVersionsOf(fileId) {
  return deleteLibraryVersionsByTarget(fileId).catch(e => {
    if (typeof console !== 'undefined') console.warn('[miaou] purge des versions :', e && e.message);
  });
}
function purgeLibraryVersionsOfSpace(spaceId) {
  return deleteLibraryVersionsBySpace(spaceId).catch(e => {
    if (typeof console !== 'undefined') console.warn('[miaou] purge des versions :', e && e.message);
  });
}

// ── Défaire, refaire ─────────────────────────────────────────────────────────
//
// Ack d'une écriture du modèle : `libraryWrite` = { op: 'edit'|'write'|'promote',
// fileId, versionId (état d'avant ; null pour un dépôt), shaAfter }. Geste de
// l'utilisateur : `libraryRestore` = { state: 'undone', at, versionId (état
// d'avant le défaire), shaAfter (empreinte après lui ; null : fichier retiré) }
// ou { state: 'redone', at } (l'ack retrouve son « défaire »).
// Le fichier a changé depuis (empreinte différente) : défaire écrase après
// confirmation (B5), l'état écrasé est rangé en version. Refaire n'est offert
// que si le fichier est encore dans l'état laissé par le défaire. Jamais pendant
// une génération de la conversation, ni dans le fil d'un agent (comme `local`).
// Une ligne dit le geste au modèle au tour suivant (`<miaou_context>`).

const LIBRARY_UNDOABLE_OPS = ['edit', 'write', 'promote'];

// Vue de l'affordance d'un ack (pure, `current` = record actuel ou null) :
// null (rien à offrir), ou { state: 'ready'|'undone', changed, canRedo }.
// `changed` : le fichier n'est plus dans l'état laissé par l'appel (ou, défait,
// par le défaire).
function libraryRestoreView(entry, current) {
  const lw = entry && entry.libraryWrite;
  if (!lw || LIBRARY_UNDOABLE_OPS.indexOf(lw.op) < 0 || !lw.fileId) return null;
  if (lw.op !== 'promote' && !lw.versionId) return null;
  const r = entry.libraryRestore;
  const sha = current && current.data ? recordSha256(current) : null;
  if (r && r.state === 'undone') {
    const canRedo = !!r.versionId && (r.shaAfter == null ? !current : sha === r.shaAfter);
    return { state: 'undone', changed: !canRedo, canRedo: canRedo };
  }
  return { state: 'ready', changed: !current || sha !== lw.shaAfter, gone: !current };
}

// Ligne au modèle après un geste. Pure.
function libraryRestoreNoteText(entry, kind) {
  const lw = entry.libraryWrite;
  const name = '« ' + (entry.resourceName || 'fichier') + ' » (' + libraryRefFromId(lw.fileId) + ')';
  const tool = lw.op === 'promote' ? 'miaou__files__promote' : lw.op === 'write' ? 'miaou__files__write' : 'miaou__files__edit';
  if (lw.op === 'promote') {
    return kind === 'redo'
      ? 'L’utilisateur a remis dans la bibliothèque ' + name + ', qu’il avait retiré : il est de nouveau là, tel que ' + tool + ' l’a déposé.'
      : 'L’utilisateur a défait le dépôt de ' + name + ' par ' + tool + ' : le fichier n’est plus dans la bibliothèque.';
  }
  return kind === 'redo'
    ? 'L’utilisateur a refait l’appel ' + tool + ' sur ' + name + ' qu’il avait défait : le fichier est revenu à son état d’après cet appel ; relis-le avant de le modifier.'
    : 'L’utilisateur a défait l’appel ' + tool + ' sur ' + name + ' : le fichier est revenu à son état d’avant cet appel ; relis-le avant de le modifier.';
}

function _addLibraryRestoreNote(convId, text) {
  const conv = convId && typeof loadConversation === 'function' ? loadConversation(convId) : null;
  if (!conv) return;
  const list = Array.isArray(conv.libraryRestoreNotes) ? conv.libraryRestoreNotes.filter(v => typeof v === 'string' && v) : [];
  persistConversationField(convId, { libraryRestoreNotes: list.concat([text]) });
}

// Description et modèle qui l'a rédigée, ensemble (mute `rec`).
function setLibraryDescription(rec, description, by) {
  if (description) rec.description = description; else delete rec.description;
  if (description && by) rec.descriptionBy = by; else delete rec.descriptionBy;
}

// Restaure un record depuis une version : octets, type, nom, description.
function _recordFromVersion(base, v) {
  const next = Object.assign({}, base, {
    data: v.data, size: v.size, mime: v.mime, class: v.class, name: v.name,
  });
  setLibraryDescription(next, v.description, v.descriptionBy);
  if (v.w && v.h) { next.w = v.w; next.h = v.h; } else { delete next.w; delete next.h; }
  return next;
}

// Le geste. `kind` : 'undo' | 'redo'. Rend '' ou le motif d'un échec.
async function runLibraryRestore(entry, kind) {
  const lw = entry.libraryWrite;
  const current = await freshLibraryRecord(lw.fileId);
  const at = Date.now();
  if (kind === 'undo') {
    if (lw.op === 'promote') {
      if (!current) return 'Le fichier n’est plus dans la bibliothèque.';
      const versionId = await storeLibraryVersion(current, 'promote');
      await deleteResource(lw.fileId);
      if (typeof refreshVisibleSpaceLibrary === 'function') refreshVisibleSpaceLibrary(current.spaceId);
      entry.libraryRestore = { state: 'undone', at, versionId, shaAfter: null };
      return '';
    }
    if (!current) return 'Le fichier n’est plus dans la bibliothèque.';
    const v = await getLibraryVersion(lw.versionId);
    if (!v) return 'La version d’avant cet appel n’est plus conservée.';
    const out = await writeLibraryRecord(_recordFromVersion(current, v), { versionOf: current, reason: 'undo' });
    if (!out.ok) return out.message;
    entry.libraryRestore = { state: 'undone', at, versionId: out.versionId, shaAfter: recordSha256(out.record) };
    return '';
  }
  const r = entry.libraryRestore;
  if (!r || r.state !== 'undone' || !r.versionId) return 'Rien à refaire.';
  const v = await getLibraryVersion(r.versionId);
  if (!v) return 'L’état à refaire n’est plus conservé.';
  if (lw.op === 'promote') {
    if (current) return 'Un fichier porte déjà cet identifiant.';
    const rec = _recordFromVersion({ id: lw.fileId, spaceId: v.spaceId, kind: 'library', createdAt: v.fileCreatedAt || at }, v);
    if (v.source) rec.source = v.source;
    const out = await writeLibraryRecord(rec);
    if (!out.ok) return out.message;
  } else {
    if (!current) return 'Le fichier n’est plus dans la bibliothèque.';
    if (recordSha256(current) !== r.shaAfter) return 'Le fichier a changé depuis le « défaire ».';
    const out = await writeLibraryRecord(_recordFromVersion(current, v), { versionOf: current, reason: 'redo' });
    if (!out.ok) return out.message;
  }
  entry.libraryRestore = { state: 'redone', at };
  return '';
}

// ── Surfaces ─────────────────────────────────────────────────────────────────

function libraryRestoreBlockReason() {
  if (typeof isGenerating === 'function' && typeof currentConvId !== 'undefined' && isGenerating(currentConvId)) {
    return 'Indisponible pendant que le modèle travaille.';
  }
  return '';
}

// (Re)pose l'affordance d'un ack : « défaire », ou « défait » + « refaire ».
// Mêmes classes que celle de `local` (`ack-local-restore`, confirmation en
// ligne `ack-local-confirm`) : même vocabulaire visuel, même place.
function appendLibraryRestoreAffordance(wrap, entry) {
  if (!wrap || !entry || !entry.libraryWrite) return;
  for (const old of wrap.querySelectorAll(':scope > .ack-local-restore')) old.remove();
  if (typeof _lrOnAgentThread === 'function' && _lrOnAgentThread()) return;
  if (entry.pending) return;
  const view = libraryRestoreView(entry, getCachedRecord(entry.libraryWrite.fileId));
  if (!view) return;
  const blocked = libraryRestoreBlockReason();
  const confirm = wrap.querySelector(':scope > .ack-local-confirm');
  if (view.state === 'undone') {
    const done = document.createElement('span');
    done.className = 'ack-local-restore ack-local-done';
    done.textContent = entry.libraryWrite.op === 'promote' ? 'défait · retiré de la bibliothèque' : 'défait';
    wrap.insertBefore(done, confirm);
    if (view.canRedo) wrap.insertBefore(_lrButton('refaire', blocked, () => _libraryGesture(entry, wrap, 'redo')), confirm);
  } else {
    wrap.insertBefore(_lrButton('défaire', blocked, () => toggleLibraryRestoreConfirm(entry, wrap)), confirm);
  }
  if (view.state === 'undone' || blocked) closeLocalRestoreConfirm(wrap);
}

function toggleLibraryRestoreConfirm(entry, wrap) {
  if (wrap.querySelector(':scope > .ack-local-confirm')) { closeLocalRestoreConfirm(wrap); return; }
  const view = libraryRestoreView(entry, getCachedRecord(entry.libraryWrite.fileId));
  if (!view || view.state !== 'ready') return;
  const lw = entry.libraryWrite;
  const box = document.createElement('div');
  box.className = 'ack-local-confirm';
  box.addEventListener('click', ev => ev.stopPropagation());
  const p = document.createElement('div');
  p.className = 'ack-local-confirm-text';
  const name = document.createElement('b');
  name.textContent = entry.resourceName || 'le fichier';
  if (lw.op === 'promote') {
    p.appendChild(document.createTextNode('Retire '));
    p.appendChild(name);
    p.appendChild(document.createTextNode(' de la bibliothèque. Son contenu reste conservé : « refaire » le remet.'));
  } else {
    p.appendChild(document.createTextNode('Remet '));
    p.appendChild(name);
    p.appendChild(document.createTextNode(' dans son état d’avant cet appel. L’état actuel est conservé : « refaire » le remet.'));
  }
  box.appendChild(p);
  if (view.changed && !view.gone) {
    const w = document.createElement('div');
    w.className = 'ack-local-confirm-warn';
    const b = document.createElement('b');
    b.textContent = 'Le fichier a changé depuis cet appel :';
    w.appendChild(b);
    w.appendChild(document.createTextNode(lw.op === 'promote'
      ? ' il sera retiré tel qu’il est maintenant.'
      : ' ces changements-là seront défaits aussi.'));
    box.appendChild(w);
  }
  const err = document.createElement('div');
  err.className = 'ack-local-confirm-error';
  err.hidden = true;
  box.appendChild(err);
  const actions = document.createElement('div');
  actions.className = 'ack-local-confirm-actions';
  const go = document.createElement('button');
  go.className = 'mb-btn primary';
  go.textContent = view.changed && !view.gone ? 'Défaire quand même' : 'Défaire';
  go.disabled = !!view.gone;
  go.addEventListener('click', () => _libraryGesture(entry, wrap, 'undo'));
  const cancel = document.createElement('button');
  cancel.className = 'mb-btn';
  cancel.textContent = 'Annuler';
  cancel.addEventListener('click', () => closeLocalRestoreConfirm(wrap));
  actions.appendChild(go);
  actions.appendChild(cancel);
  box.appendChild(actions);
  if (view.gone) { err.hidden = false; err.textContent = 'Le fichier n’est plus dans la bibliothèque.'; }
  wrap.classList.add('has-local-confirm');
  wrap.appendChild(box);
}

async function _libraryGesture(entry, wrap, kind) {
  if (libraryRestoreBlockReason()) return;
  const convId = currentConvId;
  const busy = Array.from(wrap.querySelectorAll(':scope > .ack-local-restore, :scope > .ack-local-confirm button'));
  for (const b of busy) b.disabled = true;
  let failure;
  try { failure = await runLibraryRestore(entry, kind); } catch (e) { failure = (e && e.message) || 'échec'; }
  if (failure) {
    for (const b of busy) b.disabled = false;
    _lrShowError(wrap, entry, kind, failure);
    return;
  }
  _addLibraryRestoreNote(convId, libraryRestoreNoteText(entry, kind));
  closeLocalRestoreConfirm(wrap);
  if (convId === currentConvId && !isGenerating(convId)) persistCurrent();
  syncLibraryRestoreUI();
}

// Repeint l'affordance de chaque ack de bibliothèque du fil affiché.
function syncLibraryRestoreUI() {
  if (typeof currentThread === 'undefined' || !Array.isArray(currentThread) || typeof ackNodeOf === 'undefined') return;
  for (const m of currentThread) {
    if (!m || !m.libraryWrite || !isAckRole(m.role)) continue;
    const node = ackNodeOf.get(m);
    if (node) appendLibraryRestoreAffordance(node, m);
  }
}

// ── Libellés des acks ────────────────────────────────────────────────────────

// Libellé d'un ack d'écriture dans la bibliothèque (file_edited, file_written,
// file_promote), en deux morceaux autour du séparateur. Il dépend de la
// réponse quand une carte a été posée (`answer`) : refait à la réponse
// (`relabelOnSettle`). Un ack de dépôt d'avant AZ-2 n'a ni réponse ni écriture :
// « ajouté », comme avant. Pure.
const LIBRARY_ACK_VERBS = {
  file_edited: { done: 'Fichier modifié', asked: 'Modification demandée', refused: 'Modification refusée', open: 'Modification sans réponse', failed: 'Modification non faite' },
  file_written: { done: 'Fichier remplacé', asked: 'Remplacement demandé', refused: 'Remplacement refusé', open: 'Remplacement sans réponse', failed: 'Remplacement non fait' },
  file_promote: { done: 'Fichier ajouté à la bibliothèque', asked: 'Dépôt demandé', refused: 'Dépôt refusé', open: 'Dépôt sans réponse', failed: 'Dépôt non fait' },
};
function libraryWriteAckParts(m) {
  const verbs = LIBRARY_ACK_VERBS[m.kind] || LIBRARY_ACK_VERBS.file_edited;
  let verb = verbs.done;
  if (m.pending) verb = verbs.asked;
  else if (m.answer === 'refuse' || m.answer === 'text') verb = verbs.refused;
  else if (m.answer === 'stopped' || m.answer === 'reloaded') verb = verbs.open;
  else if (m.answer === 'changed' || m.answer === 'failed') verb = verbs.failed;
  const name = m.resourceName || m.id || '?';
  const n = m.editsCount;
  const count = m.kind === 'file_edited' && verb === verbs.done && n != null ? ' (' + n + (n > 1 ? ' passages)' : ' passage)') : '';
  return { verb, rest: name + count };
}
function libraryWriteAckText(m) {
  const t = libraryWriteAckParts(m);
  return t.verb + ' : ' + t.rest;
}
