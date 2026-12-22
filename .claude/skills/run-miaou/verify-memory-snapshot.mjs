#!/usr/bin/env node
// Souvenirs figés par conversation (docs/memory.md) : ce qui part vraiment au modèle,
// lu dans le message système reçu par le stub. Une écriture automatique n'y change pas
// un octet, une écriture explicite l'y fait entrer. Les écritures `auto` sont
// fabriquées par commitMemoryOps.
//
// Usage : node verify-memory-snapshot.mjs [--headed]      (VERIFY_DIST=<bundle> accepté)
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = 'file://' + (process.env.VERIFY_DIST || path.resolve(here, '../../../dist/miaou.html'));
const failures = [];
const check = (label, ok, got) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + label + (ok || got === undefined ? '' : ' — obtenu : ' + JSON.stringify(got)));
  if (!ok) failures.push(label);
};

const browser = await launchIsolated({ headless: !process.argv.includes('--headed') }, { serve: false });
const context = await browser.newContext({ viewport: { width: 1300, height: 850 } });
const errors = [];
// Chaque requête de chat : { sys, last }. `compaction` : ce que rend l'appel non streamé.
const sent = [];
let compaction = 'illisible';
await context.route('**/models', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'stub-model' }] }) }));
await context.route('**/chat/completions', async (route) => {
  const body = JSON.parse(route.request().postData());
  if (!body.stream) {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: compaction } }] }) });
    return;
  }
  sent.push({ sys: body.messages[0].content, last: String(body.messages[body.messages.length - 1].content) });
  const sse = (o) => 'data: ' + JSON.stringify(o) + '\n\n';
  await route.fulfill({ status: 200, contentType: 'text/event-stream',
    body: sse({ choices: [{ delta: { content: 'Réponse du modèle, assez longue pour compter. '.repeat(120) } }] }) + sse({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' });
});
const newPage = async () => {
  const p = await context.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(dist);
  await boot(p);
  return p;
};
const boot = async (p) => {
  await p.waitForSelector('#composer-text');
  await p.waitForFunction(() => document.querySelector('.boot-done') !== null);
};
const page = await newPage();

const idle = () => page.waitForFunction(() => !sending && !_sendResolving && !_activeGenerations.size);
// Exécute un geste qui doit produire UNE requête de chat, et rend son message système.
const captured = async (gesture) => {
  const n = sent.length;
  await gesture();
  for (let i = 0; sent.length === n && i < 200; i++) await page.waitForTimeout(25);
  await idle();
  if (sent.length !== n + 1) throw new Error('attendu une requête, obtenu ' + (sent.length - n));
  return sent[n].sys;
};
const send = (text) => captured(async () => { await page.fill('#composer-text', text); await page.click('#send-btn'); });
const auto = (ops) => page.evaluate((ops) => {
  const now = Date.now();
  const r = commitMemoryOps(ops.map((o) => o.op === 'add'
    ? { op: 'add', entry: { id: o.id, content: o.content, created_at: now, updated_at: now, suppressed: false, scope: o.scope } } : o), { by: 'auto', pass: 'p' + now });
  if (!r.ok || r.applied.length !== ops.length) throw new Error('écriture auto non faite');
}, ops);
const explicit = (p, id, content) => p.evaluate(({ id, content }) => { if (!editMemory(id, content).ok) throw new Error('non écrit'); }, { id, content });
const simulated = () => page.evaluate(() => buildSystemMessage().content);

await page.evaluate(() => {
  const now = Date.now();
  upsertSpace({ id: 'sp2', name: 'Autre', createdAt: now });
  [['ma', 'Fait ma0', DEFAULT_SPACE_ID], ['mb', 'Fait mb0', DEFAULT_SPACE_ID], ['mx', 'Fait mx0', 'sp2'], ['mp', 'Fait mp0', 'profile']]
    .forEach(([id, content, scope]) => saveMemory({ id, content, created_at: now, updated_at: now, suppressed: false, scope }));
});

console.log('\nA. Écriture automatique');
await page.evaluate(() => newConversation());
const first = await send('Premier message.');
check('prémisse : les souvenirs des deux portées partent', first.includes('Fait ma0') && first.includes('Fait mp0') && !first.includes('Fait mx0'));
await auto([{ op: 'edit', id: 'ma', content: 'Fait ma1' }, { op: 'remove', id: 'mb' }, { op: 'add', id: 'mc', content: 'Fait mc0', scope: 'default' }, { op: 'edit', id: 'mp', content: 'Fait mp1' }]);
check('correction, retrait et ajout, profil et Espace : identique à l\'octet', await send('Deuxième message.') === first);

console.log('\nB. Inspecteur');
const tips = () => page.evaluate(() => {
  openContextInspector();
  return [...document.querySelectorAll('#ctx-table-body .ctx-label-explained')].filter((e) => /^(Souvenirs de profil|Espace)/.test(e.textContent)).map((e) => getTip(e));
});
check('simule le même message que l\'envoi', await simulated() === first);
const heldTips = await tips();
check('dit que les souvenirs sont ceux du début, sur les deux lignes', heldTips.length === 2 && heldTips.every((t) => /Souvenirs du début de la conversation/.test(t)), heldTips);

console.log('\nC. Les autres envois de cette conversation');
const parent = await page.evaluate(() => currentConvId);
check('aparté : même message système', await captured(async () => { await page.evaluate(() => askAside('Une question ?')); await page.waitForFunction(() => !asidePending(currentConvId)); }) === first);
const beforeAgent = sent.length;
await page.evaluate(() => { spawnAgent({ parentConvId: currentConvId, spaceId: activeSpaceId, prompt: 'Tâche', intent: 'Essai', tools: [], reasoningEffort: '' }); });
// L'agent répond, puis son résultat réveille le parent : deux requêtes.
await page.waitForFunction(() => currentThread.some((m) => m.agentResult) && !_activeGenerations.size);
const byAgent = sent.slice(beforeAgent);
check('prémisse : une requête de l\'agent, une du parent réveillé', byAgent.length === 2 && byAgent[0].last.includes('Tâche'), byAgent.map((x) => x.last.slice(-60)));
check('agent : même message système que son parent', byAgent[0].sys === first);
check('parent réveillé : toujours identique', byAgent[1].sys === first);

console.log('\nD. Conversation neuve');
await page.evaluate(() => newConversation());
const fresh = await send('Autre conversation.');
check('prend les souvenirs à jour', fresh.includes('Fait ma1') && fresh.includes('Fait mc0') && fresh.includes('Fait mp1') && !fresh.includes('Fait mb0'));
check('inspecteur : rien de figé à signaler', (await tips()).every((t) => !/début de la conversation/.test(t)));
const detached = sent.length;
await page.evaluate(async (id) => {
  await warmConversation(id);
  const t = projectConvMessages(loadConversation(id));
  t.push({ role: 'user', content: 'Réveil', ts: Date.now() });
  runDetachedGeneration(id, t);
}, parent);
await page.waitForFunction(() => !_activeGenerations.size);
check('la première, reprise en arrière-plan : toujours identique', sent.length === detached + 1 && sent[detached].sys === first);

console.log('\nE. Écriture explicite');
await page.evaluate((id) => openConversation(id, true), parent);
await page.waitForFunction((id) => currentConvId === id && currentThread.length > 0, parent);
await explicit(page, 'mx', 'Fait mx1');
check('dans un autre Espace : identique à l\'octet', await send('Troisième message.') === first);
await explicit(page, 'mp', 'Fait mp2');
const afterProfile = await send('Quatrième message.');
check('dans le profil : elle entre, les automatiques en attente aussi', afterProfile.includes('Fait mp2') && afterProfile.includes('Fait ma1') && !afterProfile.includes('Fait ma0'));
await auto([{ op: 'edit', id: 'mc', content: 'Fait mc1' }]);
const other = await newPage();
await explicit(other, 'ma', 'Fait ma2');
await page.waitForFunction(() => localStorage.getItem('miaou-memories').includes('Fait ma2'));
const afterPeer = await send('Cinquième message.');
check('depuis un autre onglet : elle entre', afterPeer.includes('Fait ma2') && afterPeer.includes('Fait mc1'));
await other.close();

console.log('\nF. Compaction');
await auto([{ op: 'edit', id: 'ma', content: 'Fait ma3' }]);
const failed = await page.evaluate(async () => (await compactCurrentConversation()) || {});
check('prémisse : résumé illisible, compaction refusée', !!failed.refusal, failed);
check('refusée : identique à l\'octet', await send('Sixième message.') === afterPeer);
compaction = JSON.stringify({ summary: 'Résumé de la conversation.' });
const done = await page.evaluate(async () => (await compactCurrentConversation()) || {});
check('prémisse : compaction faite', !!done.done, done);
check('faite : l\'inspecteur montre déjà les souvenirs à jour', (await simulated()).includes('Fait ma3'));
const compacted = await send('Septième message.');
check('faite : l\'envoi suivant les porte', compacted.includes('Fait ma3'));

console.log('\nG. Autre Espace, rechargement, suppression');
await auto([{ op: 'edit', id: 'ma', content: 'Fait ma4' }]);
check('prémisse : figée', await send('Huitième message.') === compacted);
await page.evaluate(async (id) => { await warmConversation(id); pickSpace('sp2'); newConversation(); }, parent);
await page.waitForFunction(() => activeSpaceId === 'sp2');
const inOther = await send('Dans l\'autre Espace.');
check('autre Espace : ses souvenirs, pas ceux du premier', inOther.includes('Fait mx1') && !inOther.includes('Fait ma'));
const convs = await page.evaluate((id) => { const last = currentConvId; persistConversationField(last, { spaceId: DEFAULT_SPACE_ID }); return [last, id]; }, parent);
const moved = sent.length;
await page.evaluate(async (id) => {
  const t = projectConvMessages(loadConversation(id));
  t.push({ role: 'user', content: 'Déplacée', ts: Date.now() });
  newConversation();
  runDetachedGeneration(id, t);
}, convs[0]);
await page.waitForFunction(() => !_activeGenerations.size);
check('déplacée : souvenirs de l\'Espace d\'arrivée', sent[moved] && sent[moved].sys.includes('Fait ma4') && !sent[moved].sys.includes('Fait mx1'));
await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
await page.evaluate(() => { pickSpace(DEFAULT_SPACE_ID); });
await page.reload();
await boot(page);
await page.evaluate((id) => openConversation(id, true), parent);
await page.waitForFunction((id) => currentConvId === id && currentThread.length > 0, parent);
await page.evaluate(() => openContextInspector());
await auto([{ op: 'edit', id: 'ma', content: 'Fait ma5' }]);
check('rechargée, inspecteur ouvert avant l\'écriture : il n\'a rien figé', (await send('Neuvième message.')).includes('Fait ma5'));
const kept = await page.evaluate((id) => {
  if (typeof _convMemories === 'undefined') return 'absent';
  const before = _convMemories.has(id);
  deleteConv(id);
  return before && !_convMemories.has(id);
}, parent);
check('supprimée : rien ne reste en mémoire', kept === true, kept);

check('aucune erreur console', errors.length === 0, errors);
await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s) :\n- ` + failures.join('\n- ') : '\nTout est vert.');
process.exit(failures.length ? 1 : 0);
