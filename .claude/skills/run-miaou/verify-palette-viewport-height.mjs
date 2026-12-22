#!/usr/bin/env node
// La palette de commandes n'est plafonnée que par la place à l'écran
// (.cmdk-box, max-height: calc(100vh - 16vh)), jamais par une hauteur fixe.
//   A. écran bas (715px, laptop pro), liste de l'accueil : pas de coupe à 60vh ;
//   B. grand écran, TOUTES les commandes visibles : pas de scrollbar tant que
//      la liste tient. C'est le cas qui a cassé deux fois (plafonds de 540 puis
//      620px), que A ne voit pas : sans conversation, les commandes
//      conditionnelles y sont absentes.
// Usage : node verify-palette-viewport-height.mjs <dossier-captures> [--headed]
import { launchIsolated } from './stub-backend.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = path.join(repoRoot, 'dist/miaou.html');
const outDir = process.argv[2] || path.join(__dirname, 'shots-palette-viewport-height');
const headed = process.argv.includes('--headed');
fs.mkdirSync(outDir, { recursive: true });

const failures = [];
const check = (label, cond) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label);
  if (!cond) failures.push(label);
};

const browser = await launchIsolated({ headless: !headed });
const page = await browser.newPage({ viewport: { width: 1280, height: 715 } });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

await page.goto('file://' + distPath);
await page.waitForSelector('#composer-text', { timeout: 10000 });
await page.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 10000 });
await page.waitForTimeout(1800);

const MOD = 'Meta';
await page.keyboard.press(MOD + '+KeyK');
await page.waitForTimeout(150);

const metrics = await page.evaluate(() => {
  const box = document.querySelector('.cmdk-box');
  const list = document.getElementById('cmdk-list');
  const r = box.getBoundingClientRect();
  return {
    boxHeight: r.height,
    boxBottom: r.bottom,
    viewportHeight: window.innerHeight,
    listScrollHeight: list.scrollHeight,
    listClientHeight: list.clientHeight,
    itemCount: document.querySelectorAll('#cmdk-list .cmdk-item').length,
  };
});
console.log(JSON.stringify(metrics, null, 2));

check('viewport = 715px', metrics.viewportHeight === 715);
check('boîte reste dans le viewport (bottom <= viewport)', metrics.boxBottom <= metrics.viewportHeight);
check('pas de scroll interne nécessaire pour la liste racine (tous les items tiennent, plus de coupe artificielle à 60vh)',
  metrics.listScrollHeight <= metrics.listClientHeight + 1);

await page.screenshot({ path: path.join(outDir, 'palette-715.png') });
console.log('  shot  palette-715.png');

// ── B. Grand écran, toutes les commandes visibles ──────────────────────────
const big = await browser.newPage({ viewport: { width: 1512, height: 1160 } });
big.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
big.on('pageerror', (e) => consoleErrors.push(String(e)));
await big.goto('file://' + distPath);
await big.waitForSelector('#composer-text', { timeout: 10000 });
await big.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 10000 });

// Prédicats neutralisés plutôt qu'état réel construit (conversation, agent au
// travail, plusieurs Espaces) : la hauteur est la même, et une commande
// conditionnelle ajoutée plus tard est couverte sans toucher au script.
const total = await big.evaluate(() => {
  COMMANDS.forEach((c) => { if (c.enabled) c.enabled = () => true; });
  return COMMANDS.length;
});
await big.keyboard.press(MOD + '+KeyK');
await big.waitForFunction(() => document.querySelectorAll('#cmdk-list .cmdk-item').length > 0);

const full = await big.evaluate(() => {
  const r = document.querySelector('.cmdk-box').getBoundingClientRect();
  const list = document.getElementById('cmdk-list');
  return {
    boxTop: r.top,
    boxHeight: r.height,
    boxBottom: r.bottom,
    available: window.innerHeight * 0.84,
    // Hauteur qu'aurait la boîte sans aucun plafond.
    needed: r.height - list.clientHeight + list.scrollHeight,
    listScrollHeight: list.scrollHeight,
    listClientHeight: list.clientHeight,
    itemCount: list.querySelectorAll('.cmdk-item').length,
  };
});
console.log(JSON.stringify(full, null, 2));

check(`prémisse : les ${total} commandes sont affichées`, full.itemCount === total);
check('prémisse : la liste complète tient dans la place disponible (sinon agrandir le viewport du test)',
  full.needed <= full.available);
check('grand écran : la liste complète s\'affiche sans scroll',
  full.listScrollHeight <= full.listClientHeight + 1);
check('grand écran : boîte dans le viewport',
  full.boxTop >= 0 && full.boxBottom <= 1160);

await browser.close();

console.log('');
if (consoleErrors.length) {
  console.log('Console errors:', JSON.stringify(consoleErrors, null, 2));
  failures.push('console errors');
} else {
  console.log('No console errors.');
}
console.log(failures.length ? `ÉCHEC — ${failures.length} vérification(s) : ${failures.join(' | ')}` : 'OK — toutes les vérifications passent');
process.exitCode = failures.length ? 1 : 0;
