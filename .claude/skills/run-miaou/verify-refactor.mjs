#!/usr/bin/env node
// Vérification visuelle post-refactor (un seul lancement) :
//   - seed des fixtures (seed-fixtures.js) écrit DANS la page dist (même origine),
//   - sidebar (épinglé, sections), acks enrichis (intent 2 niveaux, erreur,
//     multi-outils + conv_ref), displayText slash-skill, raisonnement,
//   - suppression armée (sidebar + carte skill), cartes cfg (API/MCP/skills),
//   - dropdown pilule (cfgPillSelect) sur la carte API, carte MCP sans transport,
//   - thème clair résolu en JS.
// Usage : node verify-refactor.mjs <dossier-captures> [--headed]
import { launchIsolated } from './stub-backend.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedAll, SEED_COUNTS } from './seed-fixtures.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = path.join(repoRoot, 'dist/miaou.html');
const outDir = process.argv[2] || path.join(__dirname, 'shots');
const headed = process.argv.includes('--headed');
fs.mkdirSync(outDir, { recursive: true });

const failures = [];
const check = (label, cond) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label);
  if (!cond) failures.push(label);
};

const browser = await launchIsolated({ headless: !headed });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));
const shot = async (name) => {
  await page.screenshot({ path: path.join(outDir, name) });
  console.log('  shot  ' + name);
};

await page.goto('file://' + distPath);
await page.waitForSelector('#composer-text', { timeout: 10000 });

// ── Seed : fixtures du module seed-fixtures.js écrites dans la page dist ──
await seedAll(page);
await page.reload();
await page.waitForSelector('#composer-text', { timeout: 10000 });
await page.waitForTimeout(400);   // loadSkillsCache + rendus initiaux

// ── 1. Sidebar : conversations + section Épinglé ─────────────────────────────
const sidebar = await page.evaluate(() => ({
  convs: document.querySelectorAll('#conv-list .conv').length,
  sections: Array.from(document.querySelectorAll('#conv-list .conv-section')).map(s => s.textContent),
}));
// La sidebar est scopée au Space actif (default) : les conversations seedées
// dans le Space « Pro » n'y sont pas. Compte lu dans SEED_COUNTS, jamais écrit
// ici en dur (le littéral précédent a expiré à l'ajout d'une fixture).
check(`sidebar : ${SEED_COUNTS.defaultSpace} conversations seedées visibles dans le Space par défaut`,
  sidebar.convs === SEED_COUNTS.defaultSpace);
check('sidebar : section « Épinglé » en tête', sidebar.sections[0] === 'Épinglé');

// ── 2. seed-18 : deux acks enrichis + conv_ref cliquable ─────────────────────
await page.click('.conv-title:text("Multi-outils : mémoire + historique")');
await page.waitForTimeout(300);
// Lot N : un groupe de 2+ acks est rendu en mode COMPACT (ticker) — un seul
// `.tool-ack` est dans le DOM, les autres vivent dans la WeakMap `ackNodeOf`.
// On bascule en mode liste (clic sur `.ack-badge`) avant de compter.
await page.click('#thread .ack-badge');
await page.waitForTimeout(400);   // animation de bascule compact → liste
const s18 = await page.evaluate(() => ({
  acks: document.querySelectorAll('#thread .ack-list .tool-ack').length,
  intents: document.querySelectorAll('#thread .mcp-intent-row').length,
  undo: document.querySelectorAll('#thread .ack-undo').length,
  convLink: !!document.querySelector('#thread a[href^="#miaou-conv:"]'),
}));
check('seed-18 : 2 acks dans la bulle', s18.acks === 2);
// Un seul rendu deux-niveaux attendu : memory_create n'a pas de renderLabel
// (label texte simple même avec intent) ; seul conversation_read l'a ici.
check('seed-18 : rendu intent à deux niveaux (conversation_read seul)', s18.intents === 1);
check('seed-18 : bouton annuler sur le memory_create', s18.undo >= 1);
check('seed-18 : conv_ref rendu en lien', s18.convLink);
// déplie le détail technique du premier ack
await page.click('#thread .mcp-intent-row');
await page.waitForTimeout(150);
await shot('01-seed18-acks-convref.png');

// ── 3. seed-16 : mcp_call + raisonnement ; seed-17 : ack en erreur ───────────
await page.click('.conv-title:text("Météo Brest via outil MCP")');
await page.waitForTimeout(300);
await page.click('#thread .reasoning-toggle');
await page.click('#thread .mcp-intent-row');
await page.waitForTimeout(150);
const s16 = await page.evaluate(() => ({
  reasoningVisible: !!document.querySelector('#thread .reasoning:not([hidden])'),
  breadcrumb: (document.querySelector('#thread .mcp-breadcrumb-detail') || {}).textContent || '',
}));
check('seed-16 : panneau raisonnement déplié', s16.reasoningVisible);
check('seed-16 : breadcrumb meteo › get_weather', s16.breadcrumb.includes('get_weather'));
await shot('02-seed16-reasoning-intent.png');

await page.click('.conv-title:text("Appel MCP en échec — timeout")');
await page.waitForTimeout(300);
check('seed-17 : ack en erreur (.ack-error)', await page.evaluate(() =>
  !!document.querySelector('#thread .tool-ack.ack-error')));

// ── 4. seed-19 : displayText (littéral affiché, pas le corps baké) ───────────
await page.click('.conv-title:text("Slash-skill : revue de code")');
await page.waitForTimeout(300);
const s19 = await page.evaluate(() => document.querySelector('#thread .msg.user .body').textContent);
check('seed-19 : bulle user = littéral /revue…', s19.startsWith('/revue'));
check('seed-19 : corps de skill invisible', !s19.includes('--- skill:'));

// ── 5. Suppression armée : poubelle sidebar ──────────────────────────────────
const firstConv = page.locator('#conv-list .conv').last();   // une non-active
await firstConv.hover();
await firstConv.locator('.conv-del').click();
check('conv-del : armé après 1er clic', await page.evaluate(() =>
  !!document.querySelector('#conv-list .conv-del.armed')));
await shot('03-conv-del-armed.png');
await page.waitForTimeout(3000);
const afterDisarm = await page.evaluate(() => ({
  armed: !!document.querySelector('#conv-list .conv-del.armed'),
  convs: document.querySelectorAll('#conv-list .conv').length,
}));
check('conv-del : désarmé après timeout, rien supprimé', !afterDisarm.armed && afterDisarm.convs === SEED_COUNTS.defaultSpace);

// ── 6. Réglages + serveurs API (cartes cfg) ──────────────────────────────────
await page.evaluate(() => openSettings());
await page.waitForSelector('#settings.show');
await page.waitForTimeout(350);
await shot('04-settings.png');
await page.evaluate(() => { closeSettings(); openApiServers(); });
await page.waitForSelector('#settings.show #set-page-modeles:not([hidden])');
await page.waitForTimeout(350);
const api = await page.evaluate(() => ({
  cards: document.querySelectorAll('#api-list .cfg-card').length,
  active: !!document.querySelector('#api-list .api-status.active'),
}));
check('API : carte migrée « Par défaut » présente et active', api.cards >= 1 && api.active);
await page.click('#api-list .drawer-btn:text("Modifier")');
await page.waitForTimeout(200);
await shot('05-api-card-edit.png');

// ── 7. Pilule cfgPillSelect (carte API) + carte MCP sans transport ──────────
// La pilule générique se vérifiait jadis sur le transport MCP ; ce champ a été
// retiré (streamable-http seul), la mécanique se vérifie donc sur la première
// pilule de la carte API, ouverte en édition au bloc 6.
await page.click('#api-list .cfg-card.is-editing .cfg-pill-select .pill-select-btn');
await page.waitForTimeout(150);
check('pilule : menu ouvert avec coche sur la valeur courante', await page.evaluate(() =>
  !!document.querySelector('#api-list .cfg-card.is-editing .cfg-pill-select .model-menu.show .model-opt.selected')));
await shot('06-cfg-pill.png');
await page.evaluate(() => document.getElementById('set-page-modeles')
  .dispatchEvent(new MouseEvent('click', { bubbles: true })));
await page.waitForTimeout(150);
check('pilule : fermée au clic ailleurs', await page.evaluate(() =>
  !document.querySelector('#api-list .cfg-pill-select .model-menu.show')));

await page.evaluate(() => { closeSettings(); openMcpServers(); });
await page.waitForSelector('#settings.show #set-page-mcp:not([hidden])');
await page.waitForTimeout(350);
await page.evaluate(() => addMcpServerCard());
const mcpCard = await page.evaluate(() => {
  const card = document.querySelector('#mcp-list .cfg-card');
  return {
    card: !!card,
    url: !!(card && card.querySelector('.mcp-url')),
    transportInput: !!(card && card.querySelector('.mcp-transport')),
    pills: card ? card.querySelectorAll('.cfg-pill-select').length : -1,
  };
});
// Prémisse d'abord : sans elle les deux absences qui suivent seraient vides.
check('MCP : carte neuve rendue en édition (champ URL présent)', mcpCard.card && mcpCard.url);
check('MCP : aucun champ transport sur la carte', !mcpCard.transportInput && mcpCard.pills === 0);

// ── 8. Skills : cartes seedées + suppression armée « Confirmer ? » ──────────
await page.evaluate(() => { closeSettings(); openSkills(); });
await page.waitForSelector('#settings.show #set-page-skills:not([hidden])');
await page.waitForTimeout(350);
const skills = await page.evaluate(() => document.querySelectorAll('#skill-list .cfg-card').length);
// Les 2 skills seedées (`revue`, `cr`) + les skills SYSTÈME upsertées au
// démarrage par ensureSystemSkills(). Leur nombre est LU depuis la source
// vivante (SYSTEM_SKILLS_CONTENT, injectée au build depuis
// src/system-skills/) : un compte en dur ici devient faux au premier fichier
// ajouté là-bas, sans que rien ne le signale.
const sysSkillCount = await page.evaluate(() => Object.keys(SYSTEM_SKILLS_CONTENT).length);
check(`skills : 2 seedées + ${sysSkillCount} système (IDB)`, skills === 2 + sysSkillCount);
await page.locator('#skill-list .drawer-btn:text("Modifier")').first().click();
await page.waitForTimeout(200);
await page.locator('#skill-list .skill-del').first().click();
check('skill-del : libellé « Confirmer ? » armé', await page.evaluate(() =>
  document.querySelector('#skill-list .skill-del.armed') !== null &&
  document.querySelector('#skill-list .skill-del').textContent === 'Confirmer\u00a0?'));
await shot('07-skill-del-armed.png');
await page.waitForTimeout(3000);
check('skill-del : désarmé, libellé restauré, rien supprimé', await page.evaluate((n) =>
  !document.querySelector('#skill-list .skill-del.armed') &&
  document.querySelector('#skill-list .skill-del').textContent === 'Supprimer' &&
  document.querySelectorAll('#skill-list .cfg-card').length === n, 2 + sysSkillCount));

// ── 9. Thème clair (résolu en JS) ────────────────────────────────────────────
await page.evaluate(() => { closeSettings(); selectTheme('light'); });
await page.click('.conv-title:text("Multi-outils : mémoire + historique")');
await page.waitForTimeout(300);
check('thème : data-theme=light posé', await page.evaluate(() =>
  document.documentElement.getAttribute('data-theme') === 'light'));
await shot('08-light-theme.png');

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
