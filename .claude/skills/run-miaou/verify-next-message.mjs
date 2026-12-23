#!/usr/bin/env node
// Prochain message suggéré dans le composer (docs/next-message.md) : présentation,
// Tabulation, persistance, et ce qui la fait disparaître.
//
// Le modèle est stubé ; l'appel de suggestion est reconnu à son prompt système,
// jamais à son rang (titrage et résumé partent aussi).
// Usage : node verify-next-message.mjs [--headed]   (SHOTS=<dossier> : captures)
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
const page = await (await browser.newContext({ viewport: { width: 1000, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript(() => {
  const real = window.fetch;
  window.__sugg = [];
  window.__answer = 'SUITE\nOui, ajoute aussi des tests.';
  window.fetch = async (url, init) => {
    const u = String(url);
    const json = (o) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
    if (/\/models$/.test(u)) return json({ data: [{ id: 'stub-model' }, { id: 'autre-modele' }] });
    if (!/chat\/completions/.test(u)) return real(url, init);
    const body = JSON.parse(init.body);
    if (!body.stream) {
      if (!/Tu devines le prochain message/.test(body.messages[0].content)) return json({ choices: [{ message: { content: 'Titre' } }] });
      window.__sugg.push({ model: body.model, user: body.messages[1].content, tools: !!body.tools });
      if (window.__hold) await window.__hold;
      return json({ choices: [{ message: { content: window.__answer } }], usage: { prompt_tokens: 5, completion_tokens: 5 } });
    }
    const sse = [{ choices: [{ delta: { content: 'Voici la fonction. Je peux ajouter des tests.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }]
      .map(o => 'data: ' + JSON.stringify(o) + '\n\n').join('') + 'data: [DONE]\n\n';
    return new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } });
  };
});
const boot = async () => {
  await page.waitForSelector('#composer-text');
  await page.waitForFunction(() => { const o = document.getElementById('boot-overlay'); return document.querySelector('.boot-done') && getComputedStyle(o).opacity === '0'; });
};
const ta = () => page.evaluate(() => {
  const t = document.getElementById('composer-text');
  return { ph: t.placeholder, v: t.value, italic: getComputedStyle(t, '::placeholder').fontStyle, focus: document.activeElement === t, fits: t.scrollHeight <= t.clientHeight + 1 };
});
const calls = () => page.evaluate(() => window.__sugg.length);
const send = async (text) => {
  const before = await page.evaluate(() => currentThread.length);
  await page.focus('#composer-text');
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await page.waitForFunction((n) => currentThread.length >= n + 2 && !_activeGenerations.size, before);
};
const shown = (t) => page.waitForFunction((x) => document.getElementById('composer-text').placeholder === x, t, { timeout: 5000 }).then(() => true, () => false);
const S = 'Oui, ajoute aussi des tests.';

await page.goto('file://' + dist);
await boot();

console.log('A. Éteint par défaut');
await send('Bonjour');
await page.waitForTimeout(300);
check('aucun appel, texte grisé ordinaire', (await calls()) === 0 && (await ta()).ph === 'Message…', { n: await calls(), t: await ta() });
await page.evaluate(() => { const c = document.getElementById('set-suggest-next'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
check('l\'interrupteur des Réglages s\'enregistre', await page.evaluate(() => loadSettings().suggestNext === true), null);

console.log('B. Présentation');
await send('Écris une fonction');
check('la suggestion est le texte grisé', await shown(S), await ta());
let t = await ta();
check('en italique, champ vide', t.italic === 'italic' && t.v === '', t);
const c1 = await page.evaluate(() => window.__sugg[0]);
check('l\'appel : modèle de la conversation, fin de l\'échange, sans outils', c1 && c1.model === 'stub-model' && /Utilisateur : Écris une fonction/.test(c1.user) && /Assistant : Voici la fonction/.test(c1.user) && !c1.tools, c1);
if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/suggestion.png' });
await page.focus('#composer-text');
await page.keyboard.type('N');
await page.keyboard.press('Tab');
t = await ta();
check('champ rempli : Tabulation ne le remplace pas et quitte le champ', t.v === 'N' && !t.focus, t);
await page.focus('#composer-text');
await page.keyboard.press('Backspace');
for (const n of [1, 2]) {
  await page.keyboard.press('Tab');
  t = await ta();
  check(`Tabulation la recopie, sans envoyer (${n})`, t.v === S && t.focus && await page.evaluate(() => currentThread.length === 4), t);
  await page.keyboard.press('Meta+A'); await page.keyboard.press('Backspace');
  t = await ta();
  check(`tout vider la re-propose (${n})`, t.v === '' && t.ph === S, t);
}
await page.keyboard.press('Shift+Tab');
t = await ta();
check('Maj+Tabulation quitte le champ', t.v === '' && !t.focus, t);

console.log('C. Conservée, sans nouvel appel');
const conv = await page.evaluate(() => currentConvId);
const n0 = await calls();
await page.evaluate(() => resetToEmpty());
check('accueil : pas de suggestion', (await ta()).ph === 'Message…', await ta());
await page.focus('#composer-text');
await page.keyboard.press('Tab');
check('accueil : Tabulation navigue', !(await ta()).focus, await ta());
await page.evaluate(() => openSpacePageOf(activeSpaceId, 'memories'));
await page.evaluate(() => { setSending(false); syncLastAssistantActions(); });
check('page de l\'Espace : son propre texte, en romain', /^Nouvelle conversation dans /.test((await ta()).ph) && (await ta()).italic === 'normal', await ta());
await page.evaluate((id) => openConversation(id), conv);
check('au retour', await shown(S), await ta());
await page.evaluate(() => syncHome(true));
check('une resynchro de l\'accueil ne l\'efface pas', (await ta()).ph === S, await ta());
await page.waitForFunction(async (id) => { const db = await openConvDB(); return new Promise(r => { const q = db.transaction('conversations').objectStore('conversations').get(id); q.onsuccess = () => r(!!(q.result && q.result.suggestion)); }); }, conv);
await page.reload();
await boot();
await page.evaluate((id) => openConversation(id), conv);
check('après rechargement', await shown(S), await ta());
check('et sans rien redemander', (await calls()) === 0 && n0 === 1, { n0, after: await calls() });

console.log('D. Quand il n\'y en a pas');
await page.evaluate(() => { window.__answer = 'QUESTION\nMon budget est de 300 euros.'; });
await send('Continue');
await page.waitForFunction(() => window.__sugg.length === 1);
await page.waitForTimeout(200);
check('réponse inventée à une question : refusée, l\'ancienne ne revient pas', (await ta()).ph === 'Message…', await ta());
await page.evaluate(() => { window.__answer = 'SUITE\nEncore.'; window.__hold = new Promise(r => { window.__release = r; }); });
await send('Encore un');
await page.waitForFunction(() => window.__sugg.length === 2);
await page.evaluate(() => resetToEmpty());
await page.evaluate(() => { window.__release(); window.__hold = null; });
await page.waitForFunction((id) => (loadConversation(id).suggestion || {}).text === 'Encore.', conv);
check('arrivée hors écran : rien sur l\'accueil', (await ta()).ph === 'Message…', await ta());
await page.evaluate((id) => openConversation(id), conv);
check('elle attend dans sa conversation', await shown('Encore.'), await ta());
await page.evaluate(() => { const c = document.getElementById('set-suggest-next'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); });
check('réglage coupé : elle disparaît', (await ta()).ph === 'Message…', await ta());

console.log('E. Longue, fenêtre étroite');
await page.evaluate(() => { saveSettings({ suggestNext: true }); window.__answer = 'SUITE\n' + 'Peux-tu détailler les étapes de la migration et leurs risques '.repeat(2).trim() + ' ?'; });
await page.setViewportSize({ width: 390, height: 780 });
await page.waitForFunction(() => document.getElementById('composer-text').getBoundingClientRect().right <= innerWidth);
await send('Dis');
await page.waitForFunction(() => document.getElementById('composer-text').placeholder.startsWith('Peux-tu'));
t = await ta();
check('elle tient entière dans le champ', t.fits, t);
if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/suggestion-390.png' });

check('aucune erreur console', errors.length === 0, errors);
console.log(`\n${total - failed}/${total}`);
await browser.close();
process.exit(failed ? 1 : 0);
