#!/usr/bin/env node
// Vérifie le lot AZ-1 — édition par passages et empreintes, sur la vraie IDB :
//   1. res_ : l'empreinte rendue par resource__create est celle des octets
//      STOCKÉS (relus par getResource) ; resource__edit avec elle → contenu et
//      empreinte relus en IDB, empreinte nouvelle dans le résultat ;
//   2. empreinte périmée refusée ; deux éditions lancées ensemble à la même
//      empreinte → la seconde refusée, le contenu = la première seule (F7) ;
//   3. pièce jointe texte : le bloc envoyé au modèle porte l'empreinte du record
//      (buildOutgoingContentForAttachments, vrai chemin) ; resource__edit(att-N)
//      → nouvelle res_, pièce jointe intacte en IDB ;
//   4. alias d'agent d'une pièce jointe (F5 (b)) → copie dans la conversation
//      de l'agent ; alias d'un fichier de bibliothèque → refus ;
//   5. skill : skills__read donne l'en-tête, resource__edit(skill:<slug>) crée la
//      copie, skills__replace la ramène ; empreinte périmée refusée ;
//   6. append concurrent (F7) : deux ajouts lancés ensemble, tous deux gardés ;
//   7. rechargement : contenu et empreinte persistés ; un renommage (relecture
//      IDB, tampon neuf) garde l'empreinte ;
//   8. autre onglet : l'éviction de cache suit l'édition, la relecture voit le
//      nouveau contenu.
//
// Handlers appelés directement (callInternalTool), comme verify-resource-append :
// AZ-1 ne touche pas la boucle d'outils. L'oracle est toujours le record RELU
// (getResource = IDB), jamais le texte que l'outil affirme.
//
// Usage : node verify-resource-edit.mjs [--headed]
import { launchIsolated } from './stub-backend.js';
import { assumeSkillsRead } from './skill-reads.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = process.env.VERIFY_DIST || path.join(repoRoot, 'dist/miaou.html');
const headed = process.argv.includes('--headed');

const failures = [];
const check = (label, cond) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label);
  if (!cond) failures.push(label);
};

const browser = await launchIsolated({ headless: !headed });
const context = await browser.newContext();   // un seul profil : les deux onglets partagent IDB et le canal de synchro
const page = await context.newPage();
const consoleErrors = [];
const watch = (p) => {
  p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  p.on('pageerror', (e) => consoleErrors.push(String(e)));
};
watch(page);

async function boot(p) {
  await p.goto('file://' + distPath);
  await p.waitForSelector('#composer-text', { timeout: 10000 });
  await p.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 15000 });
  await assumeSkillsRead(p);
  await p.evaluate(() => {
    window.__CONV = 'conv_verify_az1';
    if (!loadConversation(window.__CONV)) {
      saveConversation({ id: window.__CONV, title: 'az1', timestamp: 1, messages: [], spaceId: activeSpaceId });
    }
    window.__call = async (name, args, convId) => {
      const r = await callInternalTool(name, args, { convId: convId || window.__CONV, spaceId: activeSpaceId });
      return { text: r.content[0].text, isError: !!r.isError };
    };
    window.__idb = async (id) => {
      const rec = await getResource(id);
      return rec ? { text: utf8Decode(rec.data), sha: rec.sha256 || null, real: sha256Hex(new Uint8Array(rec.data)) } : null;
    };
    window.__shaIn = (t) => (String(t).match(/Empreinte : sha256 ([0-9a-f]{64})\./) || [])[1] || null;
    window.__resIn = (t) => (String(t).match(/blob=(res_[a-z0-9]+)/) || [])[1] || null;
  });
}
await boot(page);

// ── 1. res_ : empreinte stockée, édition ─────────────────────────────────────
const s1 = await page.evaluate(async () => {
  const c = await window.__call('resource__create', { content: 'un\ndeux\ntrois\n', name: 'liste.txt' });
  const id = window.__resIn(c.text);
  const shaCreate = window.__shaIn(c.text);
  const stored = await window.__idb(id);
  const e = await window.__call('resource__edit', { id, edits: [{ old: 'deux', new: 'DEUX' }], expected_sha256: shaCreate });
  const after = await window.__idb(id);
  return { id, shaCreate, stored, e, after, shaEdit: window.__shaIn(e.text) };
});
check('1 — resource__create rend une empreinte', /^[0-9a-f]{64}$/.test(s1.shaCreate || ''));
check('1 — l\'empreinte rendue = celle des octets relus en IDB, et le champ persisté', s1.shaCreate === s1.stored.real && s1.stored.sha === s1.stored.real);
check('1 — édition : contenu relu en IDB', s1.after.text === 'un\nDEUX\ntrois\n');
check('1 — édition : empreinte persistée juste', s1.after.sha === s1.after.real);
check('1 — édition : le résultat rend la nouvelle empreinte', s1.shaEdit === s1.after.real && /1 passage remplacé/.test(s1.e.text));

// ── 2. Empreinte périmée, éditions concurrentes ─────────────────────────────
const s2 = await page.evaluate(async ({ id, stale }) => {
  const r = await window.__call('resource__edit', { id, edits: [{ old: 'un', new: 'UN' }], expected_sha256: stale });
  const unchanged = await window.__idb(id);
  const c = await window.__call('resource__create', { content: 'a b\n', name: 'conc.txt' });
  const cid = window.__resIn(c.text);
  const sha = window.__shaIn(c.text);
  const [x, y] = await Promise.all([
    window.__call('resource__edit', { id: cid, edits: [{ old: 'a', new: 'A' }], expected_sha256: sha }),
    window.__call('resource__edit', { id: cid, edits: [{ old: 'b', new: 'B' }], expected_sha256: sha }),
  ]);
  return { r, unchanged, x, y, conc: await window.__idb(cid) };
}, { id: s1.id, stale: s1.shaCreate });
check('2 — empreinte périmée refusée, sans citer l\'actuelle', /a changé depuis la lecture/.test(s2.r.text) && s2.r.text.indexOf(s1.after.real) < 0);
check('2 — refus : rien écrit', s2.unchanged.text === 'un\nDEUX\ntrois\n');
check('2 — concurrentes : la première passe, la seconde est refusée', /passage remplacé/.test(s2.x.text) && /a changé depuis la lecture/.test(s2.y.text));
check('2 — concurrentes : contenu = la première seule', s2.conc.text === 'A b\n');

// ── 3. Pièce jointe texte : empreinte du bloc, copie ────────────────────────
const s3 = await page.evaluate(async () => {
  const attId = reserveAttIdFor(window.__CONV);
  const recId = await storeAttachment(attId, 'text/plain', 'piece.txt', utf8Encode('original\n'), 'inline', window.__CONV, Date.now(), Math.random);
  const content = await buildOutgoingContentForAttachments('voici', [{ kind: 'text', attId, name: 'piece.txt', mime: 'text/plain' }]);
  const block = typeof content === 'string' ? content : content[0].text;
  const blockSha = (block.match(/sha256 ([0-9a-f]{64})\]/) || [])[1] || null;
  const rid = typeof recId === 'string' ? recId : (getCachedRecordByAttId(attId, window.__CONV) || {}).id;
  const e = await window.__call('resource__edit', { id: attId, edits: [{ old: 'original', new: 'modifié' }], expected_sha256: blockSha });
  const copyId = (e.text.match(/nouvelle ressource (res_[a-z0-9]+)/) || [])[1];
  return { attId, block, blockSha, att: await window.__idb(rid), e, copy: copyId ? await window.__idb(copyId) : null,
    copyConv: copyId ? (getCachedRecord(copyId) || {}).conversationId : null };
});
check('3 — le bloc de la pièce jointe porte l\'empreinte des octets stockés', !!s3.blockSha && s3.blockSha === s3.att.real);
check('3 — copie créée avec le texte modifié', !!s3.copy && s3.copy.text === 'modifié\n');
check('3 — la pièce jointe est intacte en IDB', s3.att.text === 'original\n');
check('3 — la copie appartient à la conversation de la génération', s3.copyConv === 'conv_verify_az1');
check('3 — le résultat nomme la copie et l\'empreinte', /est une pièce jointe, en lecture seule/.test(s3.e.text) && !!(s3.e.text.match(/Empreinte : sha256 [0-9a-f]{64}/)));

// ── 4. Agent : alias d'une pièce jointe → copie ; d'un fichier de bibliothèque → refus
const s4 = await page.evaluate(async () => {
  const attId = reserveAttIdFor(window.__CONV);
  await storeAttachment(attId, 'text/plain', 'deleg.txt', utf8Encode('délégué\n'), 'inline', window.__CONV, Date.now(), Math.random);
  const att = getCachedRecordByAttId(attId, window.__CONV);
  const agentConv = 'conv_agent_verify_az1';
  saveConversation({ id: agentConv, title: 'agent', timestamp: 2, messages: [], spaceId: activeSpaceId, parentConvId: window.__CONV });
  const libRec = { id: 'file_verifyaz1', kind: 'library', spaceId: activeSpaceId, class: 'inline', mime: 'text/plain',
    name: 'biblio.txt', size: 3, data: utf8Encode('abc') };
  _cacheRecord(libRec);
  _activeGenerations.set(agentConv, { convId: agentConv, spaceId: activeSpaceId, agentFiles: [
    { alias: 'res_aliasattaz1', recordId: att.id, name: 'deleg.txt' },
    { alias: 'res_aliaslibaz1', recordId: libRec.id, name: 'biblio.txt' },
  ] });
  const sha = sha256Hex(new Uint8Array(att.data));
  const a = await window.__call('resource__edit', { id: 'res_aliasattaz1', edits: [{ old: 'délégué', new: 'copié' }], expected_sha256: sha }, agentConv);
  const libSha = sha256Hex(new Uint8Array(libRec.data));
  const b = await window.__call('resource__edit', { id: 'res_aliaslibaz1', edits: [{ old: 'abc', new: 'x' }], expected_sha256: libSha }, agentConv);
  _activeGenerations.delete(agentConv);
  const copyId = (a.text.match(/nouvelle ressource (res_[a-z0-9]+)/) || [])[1];
  return { a, b, att: utf8Decode(att.data), copyConv: copyId ? (getCachedRecord(copyId) || {}).conversationId : null,
    copy: copyId ? utf8Decode(getCachedRecord(copyId).data) : null, lib: utf8Decode(getCachedRecord(libRec.id).data) };
});
check('4 — agent : la pièce jointe déléguée est copiée dans SA conversation', s4.copy === 'copié\n' && s4.copyConv === 'conv_agent_verify_az1');
check('4 — agent : la pièce jointe déléguée reste intacte', s4.att === 'délégué\n');
check('4 — agent : un fichier de bibliothèque délégué est refusé', /bibliothèque/.test(s4.b.text) && s4.lib === 'abc');

// ── 5. Skill : lecture, copie modifiée, remplacement ─────────────────────────
const s5 = await page.evaluate(async () => {
  await window.__call('skills__write', { slug: 'verif-az1', name: 'Vérif', description: 'd', content: 'Étape 1\nÉtape 2\n' });
  const r = await window.__call('skills__read', { slug: 'verif-az1' });
  const sha = (r.text.match(/^skill:verif-az1 · [^\n]* · sha256 ([0-9a-f]{64})\n\n/) || [])[1] || null;
  const e = await window.__call('resource__edit', { id: 'skill:verif-az1', edits: [{ old: 'Étape 2', new: 'Étape deux' }], expected_sha256: sha });
  const copyId = (e.text.match(/nouvelle ressource (res_[a-z0-9]+)/) || [])[1];
  const untouched = await getSkillContent('verif-az1');
  // Empreinte de la COPIE au lieu de celle de la skill : refus qui le dit.
  const copySha = (e.text.match(/Empreinte : sha256 ([0-9a-f]{64})\./) || [])[1];
  const wrongSha = await window.__call('skills__replace', { slug: 'verif-az1', from: copyId, expected_sha256: copySha });
  const rep = await window.__call('skills__replace', { slug: 'verif-az1', from: copyId, expected_sha256: sha });
  const after = await getSkillContent('verif-az1');
  const meta = getSkillMeta('verif-az1');
  const stale = await window.__call('skills__replace', { slug: 'verif-az1', from: copyId, expected_sha256: sha });
  return { r, sha, e, copyId, untouched, wrongSha, rep, after, name: meta && meta.name, stale };
});
check('5 — skills__read : en-tête skill:<slug> avec empreinte, puis le corps', !!s5.sha && s5.r.text.endsWith('Étape 1\nÉtape 2\n'));
check('5 — resource__edit(skill:) : copie créée, skill intacte', !!s5.copyId && s5.untouched === 'Étape 1\nÉtape 2\n');
check('5 — le résultat de la copie renvoie vers skills__replace', /miaou__skills__replace/.test(s5.e.text));
check('5 — le résultat de la copie dit qu\'elle contient déjà le remplacement, et cite l\'empreinte de la skill', /contient déjà ton remplacement/.test(s5.e.text) && s5.e.text.indexOf(s5.sha) >= 0);
check('5 — skills__replace avec l\'empreinte de la copie : refus qui le dit, rien écrit', /empreinte de res_[a-z0-9]+, la source/.test(s5.wrongSha.text));
check('5 — skills__replace : corps remplacé, nom conservé', s5.after === 'Étape 1\nÉtape deux\n' && s5.name === 'Vérif' && /Skill modifiée/.test(s5.rep.text));
check('5 — skills__replace avec l\'empreinte d\'avant : refusé', /a changé depuis la lecture/.test(s5.stale.text));

// ── 6. Append concurrent (F7) ───────────────────────────────────────────────
const s6 = await page.evaluate(async () => {
  const c = await window.__call('resource__create', { content: 'BASE\n', name: 'app.txt' });
  const id = window.__resIn(c.text);
  await Promise.all([
    window.__call('resource__append', { id, content: 'A\n' }),
    window.__call('resource__append', { id, content: 'B\n' }),
  ]);
  return { id, idb: await window.__idb(id) };
});
check('6 — deux ajouts lancés ensemble : les deux en IDB', s6.idb.text === 'BASE\nA\nB\n');
check('6 — empreinte persistée juste après les ajouts', s6.idb.sha === s6.idb.real);

// ── 7. Rechargement, renommage ──────────────────────────────────────────────
await page.reload();
await boot(page);
const s7 = await page.evaluate(async (id) => {
  const before = await window.__idb(id);
  // Le record en cache, comme à l'ouverture de sa conversation (une bibliothèque
  // l'est par loadSpaceLibrary) : c'est contre lui que (c') compare.
  await loadConversationResources(window.__CONV);
  // Relecture IDB puis réécriture (comme renameLibraryFile) : tampon neuf, mêmes octets.
  const rec = await getResource(id);
  rec.name = 'renommée.txt';
  // Compteur d'appels de sha256Hex pendant la réécriture : F1 (c') reprend
  // l'empreinte du cache quand les octets sont égaux, sans recalcul.
  const real = sha256Hex;
  let hashed = 0;
  sha256Hex = function (b) { hashed++; return real(b); };
  try { await putResource(rec); } finally { sha256Hex = real; }
  const after = await window.__idb(id);
  return { before, after, hashed };
}, s1.id);
check('7 — après rechargement : contenu et empreinte persistés', s7.before.text === 'un\nDEUX\ntrois\n' && s7.before.sha === s7.before.real);
check('7 — réécriture d\'un record relu (renommage) : empreinte juste', s7.after.sha === s7.after.real);
check('7 — réécriture d\'un record relu (renommage) : aucun recalcul (F1 (c\'))', s7.hashed === 0);

// ── 8. Autre onglet ─────────────────────────────────────────────────────────
const page2 = await context.newPage();
watch(page2);
await boot(page2);
const s8 = await (async () => {
  const id = await page.evaluate(async () => {
    const c = await window.__call('resource__create', { content: 'onglet A\n', name: 'tab.txt' });
    return window.__resIn(c.text);
  });
  await page2.evaluate(async (rid) => { _cacheRecord(await getResource(rid)); }, id);
  const sha = await page.evaluate(async (rid) => (await getResource(rid)).sha256, id);
  await page.evaluate(async ({ rid, sha }) => window.__call('resource__edit',
    { id: rid, edits: [{ old: 'onglet A', new: 'modifié en A' }], expected_sha256: sha }), { rid: id, sha });
  await page2.waitForFunction((rid) => !getCachedRecord(rid) || utf8Decode(getCachedRecord(rid).data) !== 'onglet A\n', id, { timeout: 5000 })
    .catch(() => {});
  return page2.evaluate(async (rid) => ({ cached: getCachedRecord(rid) ? utf8Decode(getCachedRecord(rid).data) : null,
    idb: (await window.__idb(rid)).text }), id);
})();
check('8 — l\'autre onglet évince sa copie périmée', s8.cached !== 'onglet A\n');
check('8 — l\'autre onglet relit le nouveau contenu', s8.idb === 'modifié en A\n');

const errs = consoleErrors.filter(e => !/favicon|net::ERR_FILE/.test(e));
check('aucune erreur console', errs.length === 0);
if (errs.length) console.log('  info  console : ' + JSON.stringify(errs.slice(0, 5)));

await browser.close();
console.log('\n' + (failures.length ? 'ÉCHEC — ' + failures.length + ' : ' + failures.join(' | ')
  : 'OK — toutes les vérifications passent'));
process.exit(failures.length ? 1 : 0);
