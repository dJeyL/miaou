#!/usr/bin/env node
// Vérif e2e — la paire (serveur, modèle) d'une conversation (piège 15).
//
// Défaut corrigé : `conv.model` n'était qu'un nom, le serveur un réglage global.
// Rouvrir une conversation envoyait son modèle au serveur d'une autre, naviguer
// pendant une génération détournait ses tours suivants, et le résumé d'une
// conversation quittée partait vers le serveur du moment.
//
// La preuve est toujours l'appel REÇU par le stub (hôte + modèle), jamais l'état
// de l'appli : c'est la destination réelle qui était fausse. Chaque lecture part
// de la longueur du journal AVANT le geste, et exige qu'il ait grandi.
//
// Conditions dont dépendent les assertions :
//   - deux serveurs aux listes de modèles DISJOINTES (alpha-*, bravo-*) : un
//     modèle commun rendrait un envoi mal aiguillé indiscernable ;
//   - `showModelSelector` vrai : masqué (défaut), la paire est en sommeil ;
//   - bloc 4 : le premier tour est retenu, puis appelle un outil ; c'est le
//     SECOND tour, parti une fois l'écran sur l'autre serveur, qui est jugé.
//
// Usage : node verify-conv-server.mjs [--headed]   (MIAOU_DIST=<bundle> pour rejouer une autre version)
import { launchIsolated, seededApiSentinel } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const distPath = process.env.MIAOU_DIST || path.resolve(here, '../../..', 'dist/miaou.html');

const failures = [];
function check(label, cond, detail) {
  const d = detail === undefined ? '' : '  (' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) + ')';
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + d);
  if (!cond) failures.push(label);
}

function installStub(apiSentinel) {
  if (localStorage.getItem('miaou-api-servers') === null) {
    localStorage.setItem('miaou-api-servers', JSON.stringify([
      { id: 'srv-a', name: 'Alpha', url: 'http://stub.local/v1', key: 'k', model: 'alpha-1' },
      { id: 'srv-b', name: 'Bravo', url: 'http://stub-b.local/v1', key: 'k', model: 'bravo-1' },
    ]));
    localStorage.setItem('miaou-active-api-server', 'srv-a');
    // Sans elle, les serveurs de config.jsonc s'ajoutent aux deux du stub.
    localStorage.setItem('miaou-api-seeded', apiSentinel);
    localStorage.setItem('miaou-settings', JSON.stringify({ showModelSelector: true, didYouKnow: false }));
  }
  const S = window.__stub = {
    log: [], models: { alpha: 0, bravo: 0 }, down: {}, hold: false, _w: [],
    release() { S.hold = false; S._w.splice(0).forEach(f => f()); },
  };
  const realFetch = window.fetch.bind(window);
  const json = (b, s) => new Response(JSON.stringify(b), { status: s || 200, headers: { 'Content-Type': 'application/json' } });
  const text = (m) => typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
  window.fetch = async function (input, opts) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const h = /^http:\/\/stub(-b)?\.local\//.exec(url);
    if (!h) return realFetch(input, opts);
    const srv = h[1] ? 'bravo' : 'alpha';
    if (/\/v1\/models$/.test(url)) {
      S.models[srv]++;
      if (S.down[srv]) return json({ error: 'down' }, 503);
      return json({ object: 'list', data: [srv + '-1', srv + '-2'].map(id => ({ id, object: 'model' })) });
    }
    if (!/\/chat\/completions$/.test(url)) return json({ error: 'not found' }, 404);
    // En panne pour tout : un résumé servi prouverait que le serveur répond.
    if (S.down[srv]) return json({ error: 'down' }, 503);
    const body = JSON.parse(opts.body);
    const msgs = body.messages || [];
    const sys = msgs[0] ? text(msgs[0]) : '';
    const kind = body.stream ? 'chat' : sys === SUMMARY_PROMPT ? 'summary'
      : (sys === TITLE_PROMPT || sys === EARLY_TITLE_PROMPT) ? 'title' : 'other';
    const toolDone = msgs.some(m => m.role === 'tool');
    const last = msgs.filter(m => m.role === 'user').map(text).pop() || '';
    S.log.push({ srv, model: body.model, kind, toolDone, tag: (/TAG[A-Z0-9]+/.exec(msgs.map(text).reverse().join(' ')) || [''])[0] });
    if (!body.stream) {
      return json({ choices: [{ message: { role: 'assistant', content: kind === 'summary'
        ? '{"summary":"Un échange factice.","keywords":["factice"]}' : 'Titre factice' }, finish_reason: 'stop' }] });
    }
    const wantsTool = /AVECOUTIL/.test(last) && !toolDone;
    const enc = (o) => new TextEncoder().encode('data: ' + JSON.stringify(o) + '\n\n');
    return new Response(new ReadableStream({
      async start(c) {
        if (S.hold) await new Promise(r => S._w.push(r));
        c.enqueue(enc(wantsTool
          ? { choices: [{ delta: { tool_calls: ['apercu', 'interface'].map((t, i) => (   // deux appels : un seul n'est pas étiqueté
            { index: i, id: 'call_' + i, function: { name: 'miaou__about', arguments: JSON.stringify({ topic: t }) } })) } }] }
          : { choices: [{ delta: { content: 'Réponse factice assez longue pour être résumée.' } }] }));
        c.enqueue(enc({ choices: [{ delta: {}, finish_reason: wantsTool ? 'tool_calls' : 'stop' }] }));
        c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        c.close();
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
}

const browser = await launchIsolated({ headless: !process.argv.includes('--headed') }, { serve: false, server: false, native: false });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript(installStub, seededApiSentinel());
page.setDefaultTimeout(8000);

const boot = async () => {
  await page.waitForSelector('#composer-text');
  await page.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 15000 });
};
const mark = () => page.evaluate(() => window.__stub.log.length);
const since = (n, kind) => page.evaluate(([a, k]) => window.__stub.log.slice(a).filter(e => !k || e.kind === k), [n, kind]);
const pair = (l) => l.map(e => e.srv + '/' + e.model);
const same = (l, want, n) => l.length === n && pair(l).every(p => p === want);
const idle = () => page.waitForFunction(() => _activeGenerations.size === 0, null, { timeout: 10000 });
const pill = () => page.evaluate(() => { const s = activeApiServer(); return s.name + '/' + activeModel(); });
const label = () => page.evaluate(() => document.getElementById('model-label').textContent);
async function send(text) {
  const n = await mark();
  await page.fill('#composer-text', text);
  await page.evaluate(() => sendMessage());
  await page.waitForFunction((a) => window.__stub.log.slice(a).some(e => e.kind === 'chat'), n, { timeout: 10000 });
  return n;
}
async function open(id) {
  await page.evaluate((i) => selectConv(i), id);
  await page.waitForFunction((i) => currentConvId === i && currentThread.length > 0
    && document.querySelectorAll('#thread .msg').length > 0, id, { timeout: 10000 });
  // openConversation est asynchrone : la pilule est écrite en fin de parcours.
  await page.waitForFunction(() => document.getElementById('model-label').textContent === activeModel(), null, { timeout: 5000 }).catch(() => {});
}
// Choix par la LIGNE du menu, pas par la fonction : c'est elle qui passe le serveur.
async function pick(model) {
  await page.evaluate(() => { if (!$('composer-model-menu').classList.contains('show')) toggleComposerModelMenu(); });
  const row = page.locator('#composer-model-menu .model-opt', { hasText: model });
  await row.waitFor({ state: 'visible', timeout: 5000 });
  await row.dispatchEvent('mousedown');
}
const waitSummary = (n) => page.waitForFunction((a) => window.__stub.log.slice(a).some(e => e.kind === 'summary'), n, { timeout: 5000 })
  .then(() => true, () => false);

try {
  await page.goto('file://' + distPath);
  await boot();
  check('prémisse : départ sur Alpha', (await pill()) === 'Alpha/alpha-1', await pill());

  console.log('\n1. Aller-retour entre deux conversations');
  let n = await send('Bonjour TAGUN');
  await idle();
  const c1 = await page.evaluate(() => currentConvId);
  check('la première conversation part vers Alpha', same(await since(n, 'chat'), 'alpha/alpha-1', 1), pair(await since(n)));

  n = await mark();
  await page.evaluate(() => newConversation());
  await pick('bravo-2');
  check('la pilule annonce le modèle choisi', (await label()) === 'bravo-2', await label());
  n = await send('Bonjour TAGDEUX');
  await idle();
  const c2 = await page.evaluate(() => currentConvId);
  check('la seconde part vers Bravo', same(await since(n, 'chat'), 'bravo/bravo-2', 1), pair(await since(n)));
  const titles = await since(n, 'title');
  check('son titrage aussi', titles.length > 0 && same(titles, 'bravo/bravo-2', titles.length), pair(titles));

  await open(c1);
  check('retour : la pilule annonce Alpha', (await pill()) === 'Alpha/alpha-1' && (await label()) === 'alpha-1', await pill());
  n = await send('Encore TAGTROIS');
  await idle();
  check('retour : l\'envoi part vers Alpha, avec SON modèle', same(await since(n, 'chat'), 'alpha/alpha-1', 1), pair(await since(n, 'chat')));

  console.log('\n2. « Nouvelle » : le résumé suit la conversation quittée');
  await open(c2);
  n = await send('Suite TAGQUATRE');
  await idle();
  n = await mark();
  await page.evaluate(() => newConversation());
  check('témoin : un résumé est parti', await waitSummary(n));
  const sums = await since(n, 'summary');
  check('il part vers Bravo, pas vers le serveur par défaut', same(sums, 'bravo/bravo-2', 1), pair(sums));
  check('la nouvelle conversation repart du défaut', (await pill()) === 'Alpha/alpha-1', await pill());

  console.log('\n3. Rechargement');
  await open(c2);
  await page.evaluate(async (id) => { const db = await openConvDB(); await new Promise(r => { const q = db.transaction('conversations').objectStore('conversations').get(id); q.onsuccess = r; }); }, c2);
  await page.reload();
  await boot();
  await open(c2);
  check('la paire est relue de la base', (await pill()) === 'Bravo/bravo-2', await pill());

  console.log('\n4. Navigation pendant une génération');
  await open(c1);
  await page.evaluate(() => { window.__stub.hold = true; });
  n = await send('AVECOUTIL TAGCINQ');
  await open(c2);
  check('prémisse : l\'écran est sur Bravo, la génération en vol',
    (await pill()) === 'Bravo/bravo-2' && await page.evaluate((i) => isGenerating(i), c1));
  await page.evaluate(() => window.__stub.release());
  await idle();
  const tours = await since(n, 'chat');
  check('témoin : un second tour a suivi l\'outil', tours.length === 2 && tours[1].toolDone, tours.length + ' tour(s)');
  check('les deux tours partent vers Alpha', same(tours, 'alpha/alpha-1', 2), pair(tours));
  const steps = await since(n, 'other');
  check('les buts d\'appels aussi', steps.length > 0 && same(steps, 'alpha/alpha-1', steps.length), pair(steps));

  console.log('\n5. Changer de serveur en cours de conversation, pendant une réponse');
  await open(c1);
  await page.evaluate(() => { window.__stub.hold = true; });
  n = await send('Question TAGSIX');
  await pick('bravo-1');
  await page.evaluate(() => window.__stub.release());
  await idle();
  await open(c2);
  await open(c1);
  check('au retour, c\'est le DERNIER couple choisi', (await pill()) === 'Bravo/bravo-1', await pill());
  n = await send('Question TAGSEPT');
  await idle();
  check('et l\'envoi suivant le prend', same(await since(n, 'chat'), 'bravo/bravo-1', 1), pair(await since(n, 'chat')));

  console.log('\n6. « Utiliser ce serveur »');
  await page.evaluate(() => { openSettings('modeles'); });
  await page.waitForFunction(() => document.querySelectorAll('.api-card').length === 2);
  const cards = () => page.evaluate(() => [...document.querySelectorAll('.api-card')]
    .filter(c => c.querySelector('.api-status.active')).map(c => c.dataset.serverId + ' ' + c.querySelector('.api-status').textContent));
  check('la fiche marquée est celle du défaut, pas de la conversation', JSON.stringify(await cards()) === '["srv-a ● Par défaut"]', await cards());
  await page.evaluate(() => onUseApiServer('srv-b'));
  check('la marque suit le geste', JSON.stringify(await cards()) === '["srv-b ● Par défaut"]', await cards());
  await page.evaluate(() => { onUseApiServer('srv-a'); closeSettings(); });
  check('la conversation ouverte ne bouge pas', (await pill()) === 'Bravo/bravo-1', await pill());

  console.log('\n7. Pastille de santé');
  const c3 = await page.evaluate(() => { newConversation(); return null; }) || await (async () => {
    await send('Bonjour TAGHUIT'); await idle(); return page.evaluate(() => currentConvId);
  })();
  check('prémisse : conversation tenue sur Alpha', (await pill()) === 'Alpha/alpha-1', await pill());
  await page.evaluate(() => { window.__stub.down.alpha = true; return probeBackend(); });
  const dot = () => page.evaluate(() => document.getElementById('conn-dot').className);
  check('état sale : Alpha est rouge', (await dot()) === 'dot err', await dot());
  await open(c2);
  check('sur Bravo, la pastille est verte', (await dot()) === 'dot ok', await dot());
  const before = await page.evaluate(() => window.__stub.models.alpha);
  await open(c3);
  check('de retour sur Alpha, rouge', (await dot()) === 'dot err', await dot());
  check('et Alpha est resondé', (await page.evaluate(() => window.__stub.models.alpha)) > before);
  await page.evaluate(() => { window.__stub.down.alpha = false; });
  await open(c2);
  await open(c3);
  const green = await page.waitForFunction(() => document.getElementById('conn-dot').className === 'dot ok', null, { timeout: 5000 }).then(() => true, () => false);
  check('revenu, il reverdit sans envoi', green);

  console.log('\n8. Serveur supprimé');
  await page.evaluate(() => { deleteApiServer('srv-b'); });
  await open(c2);
  const toast = await page.waitForFunction(() => [...document.querySelectorAll('#toasts .toast-text')]
    .map(e => e.textContent).find(t => /introuvable/.test(t)), null, { timeout: 5000 }).then(h => h.jsonValue(), () => '');
  check('l\'ouverture le signale et nomme le repli', /introuvable.*Alpha/.test(toast), toast);
  check('la paire entière retombe sur le défaut', (await pill()) === 'Alpha/alpha-1', await pill());
  n = await send('Bonjour TAGNEUF');
  await idle();
  check('l\'envoi part vers Alpha avec un modèle d\'Alpha', same(await since(n, 'chat'), 'alpha/alpha-1', 1), pair(await since(n, 'chat')));

  check('aucune exception dans la page', errors.length === 0, errors);
} catch (e) {
  console.log('  ERREUR  ' + (e && e.stack || e));
  failures.push('interruption');
} finally {
  await browser.close();
}
console.log(failures.length ? '\n' + failures.length + ' échec(s)' : '\nOK — tout est passé');
process.exit(failures.length ? 1 : 0);
