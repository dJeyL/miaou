#!/usr/bin/env node
// Minimal Playwright driver for MIAOU (dist/miaou.html, file:// — no server needed).
// Usage: node driver.mjs <screenshot-path> [--headed]
//
// Opens dist/miaou.html, dismisses the empty-state welcome screen if present,
// types into the composer to prove the page is interactive, and screenshots.
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = path.join(repoRoot, 'dist/miaou.html');
const outPath = process.argv[2] || path.join(__dirname, 'screenshot.png');
const headed = process.argv.includes('--headed');

const browser = await launchIsolated({ headless: !headed });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

const consoleErrors = [];
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
page.on('pageerror', (err) => consoleErrors.push(String(err)));

await page.goto('file://' + distPath);

// Composer textarea is always present once the app boots (#composer-text).
await page.waitForSelector('#composer-text', { timeout: 10000 });

// Ouvre les Réglages, page « Outils » : la surface la plus souvent touchée, au
// balisage imbriqué à la main (check-row / label-col), qui casse sans erreur.
await page.click('button[onclick="openSettings()"]');
await page.waitForSelector('#settings.show', { timeout: 5000 });
await page.click('.set-nav-btn[data-page="outils"]');
await page.waitForTimeout(300);   // fin du fondu d'ouverture
await page.locator('#set-describe-files').scrollIntoViewIfNeeded();

await page.screenshot({ path: outPath });
await browser.close();

console.log('Screenshot saved to', outPath);
if (consoleErrors.length) {
  console.log('Console errors:', JSON.stringify(consoleErrors, null, 2));
  process.exitCode = 1;
} else {
  console.log('No console errors.');
}
