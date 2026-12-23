#!/usr/bin/env node
// Mesures par réponse et décompte réel conservé (docs/response-metrics.md).
//
// Un modèle stubé streame AVEC des silences (sans eux, la phase de génération
// dure 0 ms et le débit n'est jamais mesuré), rapporte son usage et son coût, et
// appelle un outil interne sur demande. On regarde l'écran, pas les purs : la
// ligne sous la réponse, la pilule du composer après être parti et revenu, après
// un rechargement, et ce qui doit la faire RETOMBER sur l'estimation.
// Usage : node verify-response-metrics.mjs [--headed]   (VERIFY_DIST=<bundle>)
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = process.env.VERIFY_DIST || path.resolve(here, '../../../dist/miaou.html');
let failed = 0, total = 0;
const check = (label, cond, got) => {
  total++;
  if (!cond) failed++;
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (cond ? '' : ' — obtenu : ' + JSON.stringify(got)));
};

const browser = await launchIsolated({ headless: !process.argv.includes('--headed') }, { serve: false });
const page = await (await browser.newContext({ viewport: { width: 1100, height: 850 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.addInitScript(() => {
  const real = window.fetch;
  window.__chatHits = 0;
  window.fetch = async (url, init) => {
    const u = String(url);
    if (/\/models$/.test(u)) return new Response(JSON.stringify({ data: [{ id: 'm-test' }, { id: 'm-autre' }] }), { headers: { 'Content-Type': 'application/json' } });
    if (!/chat\/completions/.test(u)) return real(url, init);
    const body = JSON.parse(init.body);
    if (!body.stream) return new Response(JSON.stringify({ choices: [{ message: { content: 'Titre de test' } }] }), { headers: { 'Content-Type': 'application/json' } });
    window.__chatHits++;
    const users = body.messages.filter(m => m.role === 'user');
    const ask = JSON.stringify(users[users.length - 1].content);
    const wantsTool = /OUTIL/.test(ask) && !body.messages.some(m => m.role === 'tool');
    const noUsage = /SANSUSAGE/.test(ask);
    const parts = wantsTool
      ? [{ content: 'Je cherche.' }, { tool_calls: [{ index: 0, id: 'c1', function: { name: 'miaou__about', arguments: '{"topic":"apercu"}' } }] }]
      : [{ role: 'assistant' }, { content: 'Voici ' }, { content: 'une réponse ' }, { content: 'de test.' }];
    const enc = new TextEncoder();
    const send = (c, o) => c.enqueue(enc.encode('data: ' + JSON.stringify(o) + '\n\n'));
    const gap = /LENT/.test(ask) ? 700 : 170;
    const stream = new ReadableStream({ async start(c) {
      for (const d of parts) { await new Promise(r => setTimeout(r, gap)); send(c, { choices: [{ delta: d }] }); }
      send(c, { choices: [{ delta: {}, finish_reason: wantsTool ? 'tool_calls' : 'stop' }] });
      if (!noUsage) send(c, { choices: [], usage: { prompt_tokens: 23456, completion_tokens: 40, cost: 0.0012,
        prompt_tokens_details: { cached_tokens: 20000 } } });
      c.enqueue(enc.encode('data: [DONE]\n\n')); c.close();
    } });
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  };
});

const boot = async () => {
  await page.waitForSelector('#composer-text');
  await page.waitForFunction(() => document.querySelector('.boot-done') !== null);
};
const idle = () => page.waitForFunction(() => !_activeGenerations.size, null, { timeout: 15000 });
const say = async (text) => {
  await page.evaluate((t) => { document.getElementById('composer-text').value = t; sendMessage(); }, text);
  await page.waitForFunction(() => _activeGenerations.size > 0);
};
const pill = () => page.evaluate(() => document.getElementById('ctx-counter-label').textContent);
const line = () => page.evaluate(() => {
  const all = [...document.querySelectorAll('#thread .msg.assistant')];
  const el = all.length && all[all.length - 1].querySelector('.msg-metrics > span');
  return el && el.getClientRects().length ? { text: el.textContent, tip: getTip(el), n: document.querySelectorAll('.msg-metrics').length } : null;
});
const open = async (id) => {
  await page.evaluate((i) => openConversation(i), id);
  await page.waitForFunction((i) => currentConvId === i && currentThread.length > 0, id);
};

await page.goto('file://' + dist);
await boot();

console.log('A. Réponse simple');
await say('Bonjour');
await idle();
let l = await line();
check('la ligne donne la durée et le débit', !!l && /^\d+,\d\u00a0s · \d+\u00a0tok\/s$/.test(l.text), l);
check('le détail porte premier token, tokens générés et coût', !!l && /Premier token/.test(l.tip) && /Tokens générés\u00a0: 40/.test(l.tip) && /Coût\u00a0: 0,0012\u00a0\$/.test(l.tip), l);
const live = await pill();
check('prémisse : la pilule vient du serveur', /^23/.test(live) && !/≈/.test(live), live);
const a = await page.evaluate(() => currentConvId);
const liveLine = l && l.text;

console.log('B. Partir et revenir');
await page.evaluate(() => resetToEmpty());
check('témoin : l\'accueil est une estimation', /≈/.test(await pill()), await pill());
await open(a);
check('la pilule retrouve le même décompte', (await pill()) === live, await pill());
l = await line();
check('la ligne est identique', !!l && l.text === liveLine, l);
const cache = await page.evaluate(() => usageDerived(effectiveContextManifest().apiUsage).cachedTokens);
check('la part de cache n\'est pas conservée', cache === null, cache);

console.log('C. Rechargement');
await page.waitForFunction(async (id) => { const c = loadConversation(id); return c && c.messages.some(m => m.ctx); }, a).catch(() => {});
await page.waitForTimeout(300);   // écritures IndexedDB du tour (piège du banc)
await page.reload();
await boot();
await open(a);
await page.waitForFunction((v) => document.getElementById('ctx-counter-label').textContent === v, live, { timeout: 5000 }).catch(() => {});
check('même décompte après rechargement', (await pill()) === live, await pill());
l = await line();
check('même ligne après rechargement', !!l && l.text === liveLine, l);

console.log('D. Ce qui périme le décompte');
await page.evaluate(() => { window.__rootBefore = window.toolDefinitions; window.toolDefinitions = () => []; syncContextCounter(); });
check('outils changés : estimation', /≈/.test(await pill()), await pill());
await page.evaluate(() => { window.toolDefinitions = window.__rootBefore; syncContextCounter(); });
check('outils revenus : décompte réel', (await pill()) === live, await pill());

console.log('E. Tour d\'outil, fini hors écran');
await say('OUTIL LENT');
await page.waitForTimeout(300);
await page.evaluate(() => resetToEmpty());
await idle();
await open(a);
l = await line();
check('la réponse finie hors écran a ses mesures', !!l && /Appels au modèle\u00a0: 2/.test(l.tip) && /Tokens générés\u00a0: 80/.test(l.tip), l);
check('une seule ligne par réponse (pas sur le tour d\'outil)', !!l && l.n === 2, l);
check('et son décompte', !/≈/.test(await pill()), await pill());

console.log('F. Serveur sans usage');
await say('SANSUSAGE');
await idle();
l = await line();
check('durée seule, pas de débit estimé', !!l && /^\d+,\d\u00a0s$/.test(l.text), l);
check('la pilule redevient une estimation', /≈/.test(await pill()), await pill());

console.log('G. Visible au survol de la réponse seulement');
// Opacité calculée de la ligne de chaque réponse, une fois les fondus finis.
const shown = async () => {
  await page.waitForFunction(() => [...document.querySelectorAll('.msg-metrics')]
    .every(e => !e.getAnimations().length));
  return page.evaluate(() => [...document.querySelectorAll('.msg-metrics')].map(e => getComputedStyle(e).opacity).join(' '));
};
const bodyPoint = (fromEnd) => page.evaluate((k) => {
  const all = [...document.querySelectorAll('.msg-metrics')];
  const r = all[all.length - k].closest('.msg').querySelector('.body').getBoundingClientRect();
  return { x: r.left + 20, y: r.top + r.height / 2 };
}, fromEnd);
const height = () => page.evaluate(() => document.getElementById('thread').scrollHeight);
const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
// Le fil est collé en bas : sans remonter, l'avant-dernière réponse est sous la
// barre du haut, et c'est elle que la souris survolerait.
await page.mouse.move(500, 450);
await page.mouse.wheel(0, -100000);
await page.waitForFunction(() => document.getElementById('messages').scrollTop === 0);
await page.mouse.move(2, 2);
await frames();
const onReply = (p, k) => page.evaluate(({ p, k }) => {
  const all = [...document.querySelectorAll('.msg-metrics')];
  const at = document.elementFromPoint(p.x, p.y);
  return !!at && at.closest('.msg') === all[all.length - k].closest('.msg');
}, { p, k });
for (const k of [1, 2]) check(`prémisse : le point ${k} tombe sur sa réponse`, await onReply(await bodyPoint(k), k), await bodyPoint(k));
const rest = await shown(), restHeight = await height();
check('prémisse : trois réponses mesurées', rest.split(' ').length === 3, rest);
check('au repos, aucune ligne visible', rest === '0 0 0', rest);
for (let i = 1; i <= 3; i++) {
  for (const [k, want] of [[1, '0 0 1'], [2, '0 1 0']]) {
    const p = await bodyPoint(k);
    await page.mouse.move(p.x, p.y);
    await frames();
    const got = await shown();
    check(`tour ${i} : seule la réponse survolée montre sa ligne (${want})`, got === want, got);
  }
  check(`tour ${i} : le fil ne change pas de hauteur`, (await height()) === restHeight, await height());
  await page.mouse.move(2, 2);
  await frames();
  const back = await shown();
  check(`tour ${i} : la souris partie, plus rien`, back === '0 0 0', back);
}

check('le stub a servi les tours', await page.evaluate(() => window.__chatHits) === 3, await page.evaluate(() => window.__chatHits));
check('aucune erreur console', errors.length === 0, errors);
console.log(`\n${total - failed}/${total}`);
await browser.close();
process.exit(failed ? 1 : 0);
