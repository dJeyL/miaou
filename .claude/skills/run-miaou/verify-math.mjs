#!/usr/bin/env node
// Formules LaTeX : rendu à l'écran, en flux, dans une bulle utilisateur, et dans
// les deux exports (docs/rendering.md, « Formules »). Temml vient du vrai CDN.
//
// Ce que les tests purs ne voient pas : l'ordre des tokenizers de marked (code,
// échappements), ce que DOMPurify laisse d'un <math>, et l'export ouvert SEUL,
// sans réseau.
// Usage : node verify-math.mjs [--headed]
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

const browser = await launchIsolated({ headless: !process.argv.includes('--headed') });
const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
let temmlHits = 0;
page.on('request', (r) => { if (/temml\.min\.js/.test(r.url())) temmlHits++; });

await page.goto('file://' + dist);
await page.waitForSelector('#composer-text');
await page.waitForFunction(() => document.querySelector('.boot-done') !== null);

console.log('A. Rien sans formule');
await page.evaluate(() => {
  currentThread = [{ role: 'user', content: 'Prix ?', ts: 1 },
    { role: 'assistant', model: 'm', ts: 2, content: 'Entre 5 $ et 10 $, soit $20 (environ 18$). `$x$` et `$HOME`.\n\n```sh\necho $A$B$\n```\n\nVoir \\[note\\] et \\[1\\].' }];
  renderThread(currentThread);
});
await page.waitForTimeout(400);
let r = await page.evaluate(() => { const b = document.querySelector('.msg.assistant .body'); return { n: b.querySelectorAll('.math').length, t: b.textContent }; });
check('prix, code et crochets échappés restent du texte', r.n === 0 && /5 \$ et 10 \$, soit \$20 \(environ 18\$\)/.test(r.t) && /echo \$A\$B\$/.test(r.t) && /\[note\] et \[1\]/.test(r.t), r);
check('Temml n\'est pas chargé', temmlHits === 0, temmlHits);

console.log('B. Formules');
const SRC = 'Soit $E = mc^2$ et \\(\\frac{a}{b}\\).\nAlors :\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$\nPuis\n\n1. un point\n   \\[ \\sum_{i=1}^n i \\]\n\n| f | g |\n|---|---|\n| $x^2$ | 5 $ |\n\nErreur : $\\frac{1$ fin, et $\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$.\n\nPiège : $\\href{javascript:alert(1)}{x}$';
await page.evaluate((s) => {
  currentThread = [{ role: 'user', content: 'Si $a < b$ & $b > 0$ ?', ts: 1 }, { role: 'assistant', model: 'm', ts: 2, content: s }];
  renderThread(currentThread);
}, SRC);
await page.waitForFunction(() => document.querySelectorAll('.math[data-tex]').length === 0 && document.querySelector('.body math'), null, { timeout: 20000 });
r = await page.evaluate(() => {
  const b = document.querySelector('.msg.assistant .body');
  const u = document.querySelector('.msg.user .bubble');
  const shown = (el) => { const q = el.getBoundingClientRect(); return q.width > 3 && q.height > 3; };
  return {
    math: b.querySelectorAll('math').length, display: b.querySelectorAll('.math-display math').length,
    allShown: [...b.querySelectorAll('math')].every(shown),
    inList: !!b.querySelector('li .math-display math'), inTable: !!b.querySelector('td math'),
    frac: !!b.querySelector('mfrac'), matrix: b.querySelectorAll('mtable mtr').length,
    code: [...b.querySelectorAll('.math > code')].map(e => e.textContent), href: b.querySelectorAll('[href^="javascript"]').length,
    links: b.querySelectorAll('.math a, .math [href]').length,
    user: u.querySelectorAll('math').length, userText: u.textContent, para: b.textContent.includes('Alors :'),
    css: !!document.getElementById('math-css'),
    cell: getComputedStyle(b.querySelector('mtd')).paddingTop,
  };
});
check('toutes les formules valides sont rendues et visibles', r.math === 6 && r.allShown && r.code.length === 2, r);
check('à part : entre deux lignes de texte et dans une liste', r.display === 2 && r.inList && r.para, r);
check('dans une cellule de tableau', r.inTable, r);
check('fraction, et matrice aux cellules espacées (reset de la page)', r.frac && r.matrix === 2 && parseFloat(r.cell) > 2, r);
check('aucun lien ne sort d\'une formule', r.href === 0 && r.links === 0, r);
check('bulle utilisateur : < et & intacts', r.user === 2 && /a\s*<\s*b/.test(r.userText) && !/&lt;|&amp;/.test(r.userText), r);
await page.evaluate(() => { currentThread[1].content = 'Raté : $\\frac{1}{$ fin, $\\inconnue{x}$.'; renderThread(currentThread); });
r = await page.evaluate(() => { const b = document.querySelector('.msg.assistant .body'); return { code: [...b.querySelectorAll('.math > code')].map(e => e.textContent), t: b.textContent }; });
check('formule invalide : sa source, en code', r.code.length === 2 && r.code[1] === '$\\inconnue{x}$', r);

console.log('C. En flux');
r = await page.evaluate(async (s) => {
  currentThread = [{ role: 'user', content: 'q', ts: 1 }];
  renderThread(currentThread);
  const w = startAssistantMessage('m', 'Stub');
  const body = w.querySelector('.body');
  for (let i = 1; i <= s.length; i += 7) renderStreamBlocks(w, body, s.slice(0, i), { caret: true });
  finalizeAssistant(w, s);
  const live = body.querySelectorAll('math').length;
  const tmp = document.createElement('div');
  tmp.innerHTML = renderMd(s);
  return { live, full: tmp.querySelectorAll('math').length, carets: body.querySelectorAll('.cursor-blink').length };
}, SRC);
check('le flux finit comme un rendu d\'un seul tenant', r.live === r.full && r.live === 6 && r.carets === 0, r);

console.log('D. Exports');
const files = await page.evaluate(async (s) => {
  const out = [];
  const real = window.downloadFile;
  window.downloadFile = (name, text) => out.push(text);
  currentThread = [{ role: 'user', content: 'Si $a<b$ ?', ts: 1 }, { role: 'assistant', model: 'm', ts: 2, content: s }];
  await exportConvHtml();
  await convertMarkdownToHtmlFile('# Titre\n\nSoit $x^2$.\n\n$$\n\\hat{y} = 1\n$$\n', 'a.md');
  await convertMarkdownToHtmlFile('# Sans\n\n5 $ et 10 $\n', 'b.md');
  window.downloadFile = real;
  return out;
}, SRC);
check('prémisse : trois fichiers produits', files.length === 3, files.length);
check('un document sans formule n\'embarque pas la feuille', !/tml-/.test(files[2] || 'tml-'), 0);
for (const [i, name, min] of [[0, 'conversation', 7], [1, 'conversion .md', 2]]) {
  const offline = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const asked = [];
  await offline.route('**/*', (route) => { const u = route.request().url(); if (/^https?:/.test(u)) { asked.push(u); route.abort(); } else route.continue(); });
  const p = await offline.newPage();
  await p.setContent(files[i] || '');
  await p.waitForTimeout(200);
  const e = await p.evaluate(() => ({ n: document.querySelectorAll('math').length, left: document.querySelectorAll('[data-tex]').length,
    h: Math.min(...[...document.querySelectorAll('math')].map(m => m.getBoundingClientRect().height)),
    block: getComputedStyle(document.querySelector('.math-display')).display }));
  check(`export ${name} : formules rendues sans réseau`, e.n >= min && e.left === 0 && e.h > 3 && e.block === 'block', e);
  check(`export ${name} : rien demandé pour les formules`, !asked.some(u => /temml/i.test(u)), asked);
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + `/export-${i}.png`, fullPage: true });
  await offline.close();
}

console.log('E. CDN injoignable');
const off = await browser.newContext();
await off.route(/temml/, (route) => route.abort());
const q = await off.newPage();
await q.goto('file://' + dist);
await q.waitForFunction(() => document.querySelector('.boot-done') !== null);
await q.evaluate(() => { currentThread = [{ role: 'assistant', model: 'm', ts: 2, content: 'Soit $x^2$ ici.' }]; renderThread(currentThread); });
await q.waitForFunction(() => _temmlPromise === null, null, { timeout: 10000 }).catch(() => {});
r = await q.evaluate(() => ({ t: document.querySelector('.msg.assistant .body').textContent.trim(), retry: _temmlPromise === null }));
check('la source reste lisible, le prochain rendu retentera', r.t === 'Soit $x^2$ ici.' && r.retry, r);

if (process.env.SHOTS) {
  await page.evaluate((s) => { currentThread = [{ role: 'user', content: 'Si $a < b$ ?', ts: 1 }, { role: 'assistant', model: 'm', ts: 2, content: s }]; renderThread(currentThread); }, SRC);
  await page.waitForFunction(() => getComputedStyle(document.getElementById('boot-overlay')).opacity === '0');
  await page.waitForTimeout(400);
  await page.screenshot({ path: process.env.SHOTS + '/screen.png' });
}
check('aucune erreur console', errors.length === 0, errors);
console.log(`\n${total - failed}/${total}`);
await browser.close();
process.exit(failed ? 1 : 0);
