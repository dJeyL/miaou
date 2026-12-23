#!/usr/bin/env node
// « Où on en était » au retour sur une conversation (docs/recap.md). La phrase est
// produite par le vrai chemin de résumé (modèle stubé) ; seule l'absence est
// simulée, en vieillissant les horodatages.
// Usage : node verify-recap.mjs [--headed]   (SHOTS=<dossier> : captures)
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
const page = await (await browser.newContext({ viewport: { width: 1000, height: 760 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript(() => {
  const real = window.fetch;
  window.__summaries = 0;
  window.fetch = async (url, init) => {
    const u = String(url);
    const json = (o) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
    if (/\/models$/.test(u)) return json({ data: [{ id: 'stub-model' }] });
    if (!/chat\/completions/.test(u)) return real(url, init);
    const body = JSON.parse(init.body);
    if (!body.stream) {
      if (!/module de résumé/.test(body.messages[0].content)) return json({ choices: [{ message: { content: 'Titre' } }] });
      window.__summaries++;
      return json({ choices: [{ message: { content: JSON.stringify({ summary: 'PostgreSQL retenu.\nMigration discutée <b>sans</b> décision.', state: 'Table clients créée ; reste à choisir la stratégie de <i>migration</i>, en une fois avec une coupure ou progressive avec une double écriture.', keywords: ['sql'] }) } }] });
    }
    const sse = [{ choices: [{ delta: { content: 'Deux stratégies sont possibles.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }]
      .map(o => 'data: ' + JSON.stringify(o) + '\n\n').join('') + 'data: [DONE]\n\n';
    return new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } });
  };
});
const send = async (text) => {
  await page.evaluate((t) => { document.getElementById('composer-text').value = t; sendMessage(); }, text);
  await page.waitForFunction((t) => !_activeGenerations.size && currentThread.length >= 2 && currentThread[currentThread.length - 1].role === 'assistant'
    && currentThread[currentThread.length - 2].content === t, text);
};
const line = () => page.evaluate(() => {
  const el = document.getElementById('recap-line');
  const r = el.getBoundingClientRect(), last = [...document.querySelectorAll('#thread .msg')].pop();
  const m = document.getElementById('messages').getBoundingClientRect();
  return { shown: el.getClientRects().length > 0, open: el.open, state: document.getElementById('recap-state').textContent,
    gap: last ? Math.round(r.top - last.getBoundingClientRect().bottom) : null, inView: r.bottom <= m.bottom + 1 && r.top >= m.top,
    tags: el.querySelectorAll('i, b').length, h: Math.round(document.getElementById('recap-summary').getBoundingClientRect().height),
    clip: Math.round(r.height), over: el.scrollWidth > el.clientWidth };
});
const reopen = async (id) => {
  await page.evaluate(() => resetToEmpty());
  await page.evaluate((i) => openConversation(i), id);
  await page.waitForFunction((i) => currentConvId === i && document.querySelector('#thread .msg.assistant'), id);
};

await page.goto('file://' + dist);
await page.waitForSelector('#composer-text');
await page.waitForFunction(() => document.querySelector('.boot-done') && getComputedStyle(document.getElementById('boot-overlay')).opacity === '0');

console.log('A. Conversation récente');
await send('Comment migrer les données existantes ?');
const id = await page.evaluate(() => currentConvId);
await page.evaluate((i) => summarizeIfNeeded(i), id);
check('prémisse : le résumé porte la phrase d\'état', await page.evaluate((i) => /^Table clients/.test((getSummaryEntry(i) || {}).state), id), null);
await reopen(id);
check('rien moins d\'un jour après', !(await line()).shown, await line());

console.log('B. Deux jours après');
await page.evaluate(() => { currentThread.forEach(m => { m.ts -= 2 * 86400000; }); persistCurrent(); });
await reopen(id);
let l = await line();
check('la phrase est affichée, visible sans défiler', l.shown && l.inView && /^Table clients créée/.test(l.state), l);
check('juste sous le dernier message', l.gap !== null && l.gap >= 0 && l.gap < 60, l);
check('repliée, texte du modèle jamais interprété', !l.open && l.tags === 0 && /<i>/.test(l.state), l);
if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/recap.png' });
for (const n of [1, 2]) {
  const before = (await line()).clip;
  await page.click('#recap-line summary');
  await page.waitForFunction((b) => { const e = document.getElementById('recap-line'); return e.open && !e.getAnimations({ subtree: true }).length && e.getBoundingClientRect().height > b + 20; }, before);
  l = await line();
  check(`un clic déplie le résumé (${n})`, l.open && l.h > 20, l);
  if (process.env.SHOTS && n === 1) await page.screenshot({ path: process.env.SHOTS + '/recap-open.png' });
  await page.click('#recap-line summary');
  await page.waitForFunction((b) => Math.abs(document.getElementById('recap-line').getBoundingClientRect().height - b) < 2, before);
  check(`un autre le replie (${n})`, !(await line()).open, await line());
}
await page.setViewportSize({ width: 390, height: 760 });
await page.waitForFunction(() => document.getElementById('messages').getBoundingClientRect().right <= innerWidth + 1);
l = await line();
check('étroit : pas de débordement', l.shown && !l.over, l);
await page.setViewportSize({ width: 1000, height: 760 });

console.log('C. Ce qui la retire');
await page.evaluate((i) => suppressSummary(i), id);
check('résumé supprimé', !(await line()).shown, await line());
await page.evaluate((i) => restoreSummary(i), id);
check('résumé rétabli', (await line()).shown, await line());
await page.evaluate(() => resetToEmpty());
check('accueil', !(await line()).shown, await line());
await reopen(id);
check('de retour, avant l\'envoi', (await line()).shown, await line());
await send('Je prends la progressive.');
check('message envoyé', !(await line()).shown, await line());
await page.evaluate((i) => summarizeIfNeeded(i), id);
await page.evaluate(() => { currentThread.forEach(m => { m.ts -= 2 * 86400000; }); persistCurrent(); });
await reopen(id);
check('résumé à jour : la ligne revient', (await line()).shown, await line());
await page.evaluate((i) => { const e = getSummaryEntry(i); saveSummary(i, Object.assign({}, e, { messageCount: e.messageCount - 2 })); }, id);
check('résumé en retard sur le fil : rien plutôt qu\'un état dépassé', !(await line()).shown, await line());
const n = await page.evaluate(() => window.__summaries);
check('aucun appel propre au récapitulatif : un résumé par état du fil', n === 2, n);

check('aucune erreur console', errors.length === 0, errors);
console.log(`\n${total - failed}/${total}`);
await browser.close();
process.exit(failed ? 1 : 0);
