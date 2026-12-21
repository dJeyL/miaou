#!/usr/bin/env node
// Filtre du contexte (docs/context-inspector.md, « Filtre du contexte ») :
// ce que les tests QuickJS n'atteignent pas — la commande de palette, les cases
// réellement cliquées, le corps réellement envoyé, la persistance.
//
// Checklist :
//   A. mode éteint : aucune case ; la commande existe, sans touche
//   B. activation : inspecteur ouvert, avertissement, cases, lignes verrouillées
//   C. conversation vierge : sections décochées → absentes du corps envoyé
//      (outils, prompt racine, date), recherche de résumés non lancée
//   D. rétablir les outils → ils repartent ; rechargement → sélection relue
//   E. nouvelle conversation : contexte complet, pas d'entonnoir
//   F. geste pendant un échange : annoncé pour le prochain envoi
//   G. mode bare : cases vides et grisées, puis sélection rendue (deux cycles)
//   H. mode éteint : tout repart, la sélection dort, puis revient
//   I. géométrie : pastilles alignées, tableau contenu dans le tiroir
//
// `--shots <dossier>` : captures claire et sombre de l'inspecteur et de la pilule.
// VERIFY_DIST=<chemin> rejoue sur un autre build.
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = process.env.VERIFY_DIST || path.resolve(here, '../../../dist/miaou.html');
const shotsAt = process.argv.indexOf('--shots');
const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : '';

const browser = await launchIsolated({ headless: true }, { serve: false });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource.*404/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));
let bad = 0;
const check = (name, ok, detail) => { if (!ok) bad++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : ' — ' + JSON.stringify(detail))); };

await page.route('**/models', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[{"id":"stub-model"}]}' }));
const sent = [];
let release = null;   // tient ouverte la requête dont le message contient RETENIR
await page.route('**/chat/completions', async route => {
  const body = JSON.parse(route.request().postData() || '{}');
  if (!body.stream) {
    return route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Titre' }, finish_reason: 'stop' }] }) });
  }
  sent.push(body);
  if (/RETENIR/.test(JSON.stringify(body.messages.at(-1)))) await new Promise(r => { release = r; });
  const chunks = [{ choices: [{ delta: { content: 'Réponse de test suffisamment longue.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }];
  await route.fulfill({ status: 200, contentType: 'text/event-stream', body: chunks.map(c => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n' });
});

const boot = async () => {
  await page.waitForSelector('#composer-text');
  await page.waitForFunction(() => { const o = document.getElementById('boot-overlay'); return document.querySelector('.boot-done') && getComputedStyle(o).opacity === '0'; });
};
const settled = () => page.waitForFunction(() => { const d = $('ctx-drawer'); const t = getComputedStyle(d).transform; return d.classList.contains('show') && (t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)'); });
const openInspector = async () => { await page.evaluate(() => openContextInspector()); await settled(); };
const closeInspector = () => page.evaluate(() => closeContextInspector());
const rows = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#ctx-table .ctx-check')].map(c => [c.dataset.source,
  { checked: c.checked, disabled: c.disabled, off: c.closest('tr').classList.contains('ctx-row-excluded'), cells: [...c.closest('tr').cells].slice(1).map(t => t.textContent), opacity: getComputedStyle(c).opacity }])));
const click = source => page.click(`#ctx-table .ctx-check[data-source="${source}"]`);
const funnel = () => page.evaluate(() => $('ctx-counter-filter').getClientRects().length > 0);
const viaPalette = async () => {
  await page.evaluate(() => closeContextInspector());
  await page.keyboard.press('Meta+k');
  await page.waitForSelector('.cmdk-item');
  await page.keyboard.press('Space');
  await page.keyboard.type('filtrer les sections');
  await page.waitForFunction(() => document.querySelectorAll('.cmdk-item').length === 1);
  const item = await page.evaluate(() => ({ text: document.querySelector('.cmdk-item').textContent, key: (document.querySelector('.cmdk-item-key') || {}).textContent || '' }));
  await page.keyboard.press('Enter');
  return item;
};
const send = async text => {
  const n = sent.length;
  await closeInspector();
  await page.evaluate(t => { $('composer-text').value = t; onSendBtn(); }, text);
  for (let i = 0; i < 200 && sent.length === n; i++) await page.waitForTimeout(25);
  if (sent.length !== n + 1) throw new Error('envoi attendu : ' + (sent.length - n));
  return sent[n];
};
const idle = () => page.waitForFunction(() => !_activeGenerations.size);
const sys = b => (b.messages.find(m => m.role === 'system') || {}).content || '';
const last = b => b.messages.at(-1).content;

await page.goto('file://' + dist);
await boot();
await page.evaluate(() => {
  saveSettings({ earlyTitle: false, toolSteps: false, didYouKnow: false, summaryInjectionMode: 'auto', systemPrompt: 'PROMPT-PERSO' });
});
// À reposer après chaque rechargement, qui rend la fonction d'origine.
const spySearches = () => page.evaluate(() => {
  window.__searches = 0;
  const real = searchSummaries;
  window.searchSummaries = function () { window.__searches++; return real.apply(this, arguments); };
});
await spySearches();
const ROOT = await page.evaluate(() => ROOT_SYSTEM_PROMPT.slice(0, 200));

// A
await openInspector();
check('A mode éteint : aucune case, pas d\'avertissement', await page.evaluate(() => !document.querySelector('.ctx-check') && !$('ctx-filter-warn').getClientRects().length));
// B
const item = await viaPalette();
check('A commande trouvée, sans touche', /Filtrer les sections/.test(item.text) && item.key.trim() === '', item);
await settled();
check('B avertissement visible', await page.evaluate(() => $('ctx-filter-warn').getClientRects().length > 0));
let r = await rows();
check('B toutes les cases sont cochées', Object.keys(r).length > 5 && Object.values(r).every(x => x.checked), r);
check('B résumés proposés d\'avance', !!r.summaries && !r.summaries.disabled);
check('B pas d\'entonnoir sans exclusion', !(await funnel()));
// C
const full = await page.evaluate(() => effectiveContextManifest().totalTokens);
for (const s of ['tool_definitions', 'root_prompt', 'context_date_model', 'summaries']) await click(s);
check('C focus gardé sur la case cliquée', await page.evaluate(() => document.activeElement.dataset.source === 'summaries'));
r = await rows();
check('C lignes gardées, grisées, poids évité lisible', r.root_prompt && r.root_prompt.off && !r.root_prompt.checked && Number(r.root_prompt.cells[0]) > 0 && r.root_prompt.cells[2] === '—', r.root_prompt);
check('C total allégé', await page.evaluate(() => effectiveContextManifest().totalTokens) < full / 2);
check('C entonnoir affiché', await funnel());
let b = await send('bonjour');
await idle();
check('C corps sans outils', !('tools' in b));
check('C corps sans prompt racine', !sys(b).includes(ROOT));
check('C le reste du système part', sys(b).includes('PROMPT-PERSO'));
check('C corps sans date', !/Date et heure/.test(last(b)) && /bonjour/.test(last(b)), last(b));
check('C aucune recherche de résumés', await page.evaluate(() => window.__searches) === 0);
await openInspector();
r = await rows();
check('B/C historique et dernier message verrouillés, cochés', ['thread_history', 'thread_last_user'].every(s => r[s] && r[s].checked && r[s].disabled), r);
if (shots) {
  for (const theme of ['dark', 'light']) {
    await page.evaluate(t => selectTheme(t), theme);
    await page.waitForTimeout(400);
    await page.locator('#ctx-drawer').screenshot({ path: path.join(shots, `ctx-filter-${theme}.png`) });
    await closeInspector(); await page.waitForTimeout(400);
    await page.locator('.composer-selectors').screenshot({ path: path.join(shots, `ctx-filter-pill-${theme}.png`) });
    await openInspector();
  }
}
// I
const geo = await page.evaluate(() => {
  const x = [...document.querySelectorAll('#ctx-table .ctx-swatch')].map(e => Math.round(e.getBoundingClientRect().left * 2) / 2);
  const t = $('ctx-table').getBoundingClientRect(), d = $('ctx-drawer').getBoundingClientRect();
  return { xs: [...new Set(x)], n: x.length, inside: t.left >= d.left && t.right <= d.right };
});
check('I pastilles alignées, tableau contenu', geo.n > 5 && geo.xs.length === 1 && geo.inside, geo);
// D
await click('tool_definitions');
b = await send('encore');
await idle();
check('D outils rétablis dans le corps, racine toujours absente', Array.isArray(b.tools) && b.tools.length > 0 && !sys(b).includes(ROOT));
const conv = await page.evaluate(() => currentConvId);
const stored = await page.evaluate(id => openConvDB().then(db => new Promise(ok => { const q = db.transaction('conversations').objectStore('conversations').get(id); q.onsuccess = () => ok(q.result.contextExcluded); })), conv);
const expected = ['root_prompt', 'context_date_model', 'summaries'];
check('D sélection en base', JSON.stringify(stored) === JSON.stringify(expected), stored);
await page.reload();
await boot();
await page.waitForFunction(id => currentConvId === id && currentThread.length > 0, conv);
check('D après rechargement : sélection et entonnoir', JSON.stringify(await page.evaluate(() => contextExcludedOnScreen())) === JSON.stringify(expected) && await funnel());
b = await send('après reload');
await idle();
check('D après rechargement : l\'envoi reste filtré', !sys(b).includes(ROOT) && !/Date et heure/.test(last(b)));
// E
await spySearches();
await page.evaluate(() => newConversation());
check('E nouvelle conversation : pas d\'entonnoir', !(await funnel()));
b = await send('neuve');
await idle();
check('E témoin : la recherche de résumés a lieu', await page.evaluate(() => window.__searches) === 1);
check('E nouvelle conversation : contexte complet', sys(b).includes(ROOT) && !!b.tools && /Date et heure/.test(last(b)));
// F
b = await send('RETENIR cette réponse');
await openInspector();
check('F avant le geste : aucune note', await page.evaluate(() => $('ctx-filter-note').hidden));
await click('user_prompt');
r = await rows();
check('F geste en plein échange : case vide, note affichée', !r.user_prompt.checked && await page.evaluate(() => !$('ctx-filter-note').hidden && /prochain/.test($('ctx-filter-note').textContent)), r.user_prompt);
release();
await idle();
b = await send('suite');
await idle();
check('F appliqué à l\'envoi suivant', !sys(b).includes('PROMPT-PERSO') && sys(b).includes(ROOT));
// G
await openInspector();
for (const cycle of [1, 2]) {
  await page.evaluate(() => setBareMode(true));
  r = await rows();
  const inj = Object.entries(r).filter(([s]) => !s.startsWith('thread_') && s !== 'space');
  check(`G mode bare (${cycle}) : cases vides et grisées`, inj.length > 4 && inj.every(([, x]) => !x.checked && x.disabled && Number(x.opacity) < 1), r);
  await page.evaluate(() => setBareMode(false));
  r = await rows();
  check(`G mode bare levé (${cycle}) : sélection rendue`, !r.user_prompt.checked && r.root_prompt.checked && !r.root_prompt.disabled, r);
}
// H
await viaPalette();
check('H mode éteint : entonnoir absent', !(await funnel()));
b = await send('sans filtre');
await idle();
check('H mode éteint : tout repart', sys(b).includes('PROMPT-PERSO') && sys(b).includes(ROOT));
await viaPalette();
await settled();
r = await rows();
check('H mode rallumé : sélection revenue', !r.user_prompt.checked && r.root_prompt.checked);
check('aucune erreur console', errors.length === 0, errors);
await browser.close();
console.log(bad ? `ÉCHEC — ${bad}` : 'OK');
process.exit(bad ? 1 : 0);
