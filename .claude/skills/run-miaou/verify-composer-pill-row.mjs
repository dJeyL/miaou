#!/usr/bin/env node
// Rangée de pilules du compositeur au cran 0 (720 px) : place du nom du modèle
// et paliers de compaction (`fitComposerRow`, ui.js ; classes `tight-1` /
// `tight-2` sur `.composer-selectors`, formes `pill-wide-N` / `pill-short-N`).
//
// Montage : aucun proxy, aucun MCP réel. Après le démarrage, les sources des
// pilules sont remplacées par des globales de la page : `activeModel` et
// `modelVisionState` (nom choisi par scénario, vision déclarée),
// `loadMcpServers` / `countActiveMcp` (5 MCP), `localActiveEntries` + l'état de
// la conversation (« Fichiers libres », réseau ouvert, 7 accords),
// `activeReasoningOptions` (« défaut (high) »), `effectiveContextManifest` /
// `contextWindowFor` (≈ 89697 tok, 9 %). C'est le cas de la capture du
// 2026-12-13, où le modèle tombait à « d… ».
//
// Checklist :
//   1. prémisse : rangée ≈ 718 px, les cinq pilules visibles, formes longues
//   2. deepseek/deepseek-v3.2 + local chargée → palier 1 seul, « deepseek-v3.2 »
//      entier ; MCP « 5 », globe sans « réseau », double coche + 7
//   3. textContent des formes longues intact au palier 1 (contrat des verifies)
//   4. puces de la pilule local : même style, espaces gardées, texte et marque
//      réseau sur la même ligne
//   5. nom long (28 car. sans auteur) → palier 2 : « high », « ≈ 89,7k (9%) »,
//      nom entier ; nom démesuré → abrégé par la fin, jamais vide
//   6. pilule local retirée SANS appel de fitComposerRow (ResizeObserver) →
//      palier 0, nom complet avec auteur ; remise → palier 1 ; deux cycles
//   7. colonne au cran 2 (1080 px, applyColWidth) → palier 0 ; cran 0 → palier 1
//   8. aucune erreur console (dont « ResizeObserver loop »)
//
// VERIFY_DIST=<chemin> rejoue sur un autre build (rouge attendu sur le code
// d'avant : pas de palier, « d… » au point 2).
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = process.env.VERIFY_DIST || path.join(repoRoot, 'dist/miaou.html');
const headed = process.argv.includes('--headed');

const browser = await launchIsolated({ headless: !headed });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));
await page.addInitScript(() => {
  window.__winErrors = [];
  window.addEventListener('error', (e) => window.__winErrors.push(String(e.message)));
});

const failures = [];
let passed = 0;
function check(label, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + label); return; }
  failures.push(label);
  console.log('  FAIL  ' + label + (detail !== undefined ? '  → ' + JSON.stringify(detail) : ''));
}

await page.goto('file://' + distPath);
await page.waitForSelector('#composer-text');
await page.waitForFunction(() => document.querySelector('.boot-done') !== null);

const LONG_LOCAL = 'Fichiers libres · réseau · 7 accords';
await page.evaluate(() => {
  saveSettings({ ...loadSettings(), showModelSelector: true, showReasoningSelector: true });
  window.__model = 'deepseek/deepseek-v3.2';
  window.activeModel = () => window.__model;
  window.modelVisionState = () => ({ source: 'declared', enabled: true });
  window.loadMcpServers = () => [{ name: 'proxy', url: 'http://stub.local/mcp', enabled: true }];
  window.countActiveMcp = () => 5;
  window.activeReasoningOptions = () => [{ value: '', label: 'défaut (high)' }, { value: 'low', label: 'low' }];
  window.reasoningEffortBlocked = () => false;
  window.effectiveContextManifest = () => ({ real: false, totalTokens: 89697, apiUsage: null });
  window.contextWindowFor = () => 1000000;
  const st = normalizeLocalStatus({ servers: { local: {
    roots: [{ path: '/home/u/dev/atelier', ceiling: 'unrestricted', max_mode: 'unrestricted', git: null }],
    modes: ['read-only', 'ask', 'accept-edits', 'sandboxed', 'unrestricted'],
    dangerous_modes: true,
    families: { fs: true, git: true, shell: true },
    sandbox: { available: true, kind: 'seatbelt', reports_denials: true, unrestricted_wide: true },
  } } });
  window.__localEntries = [{ server: 'proxy', upstream: 'local', status: st.servers.local }];
  window.__entries = window.__localEntries;
  window.localActiveEntries = () => window.__entries;
  setLocalState(currentConvId, { mode: 'accept-edits', network: true, grants: [
    'git_add', 'git_commit', 'git_init', 'git_switch', 'git_restore',
    { tool: 'bash', command: 'npm test', cwd: '/home/u/dev/atelier' },
    { tool: 'bash', command: 'make', cwd: '/home/u/dev/atelier' },
  ] });
  syncMcpSelectorUI();
  syncModelUI();
});

const state = () => page.evaluate(() => {
  const row = document.getElementById('composer-selectors');
  const vis = (el) => !!el && el.getClientRects().length > 0;
  const lab = document.getElementById('composer-model-label');
  const btn = document.getElementById('composer-local-btn');
  const net = btn.querySelector('.local-net-mark');
  // Absents du code d'avant (VERIFY_DIST) : null, pour un rouge lisible plutôt qu'un plantage.
  const txt = (id) => { const e = document.getElementById(id); return e ? e.textContent : null; };
  const on = (id) => vis(document.getElementById(id));
  return {
    row: Math.round(row.getBoundingClientRect().width),
    t1: row.classList.contains('tight-1'), t2: row.classList.contains('tight-2'),
    label: lab.textContent, labelFits: lab.scrollWidth <= lab.clientWidth + 1, labelW: Math.round(lab.getBoundingClientRect().width),
    pills: ['composer-model', 'composer-mcp', 'composer-local', 'composer-reasoning', 'ctx-counter'].map((id) => vis(document.getElementById(id))),
    mcpLong: txt('composer-mcp-label'), mcpLongVis: on('composer-mcp-label'),
    mcpShort: txt('composer-mcp-label-short'), mcpShortVis: on('composer-mcp-label-short'),
    localText: btn.textContent.replace(/\s+/g, ' ').trim(),
    reseauVis: !!net && vis(net.querySelector('.pill-wide-1')), globeVis: !!net && vis(net.querySelector('.local-globe')),
    grantsIconVis: vis(btn.querySelector('.local-grants-icon')),
    grantsWordVis: vis(btn.querySelector('.local-grants .pill-wide-1')),
    reasLong: txt('composer-reasoning-label'), reasLongVis: on('composer-reasoning-label'),
    reasShort: txt('composer-reasoning-label-short'), reasShortVis: on('composer-reasoning-label-short'),
    ctxLong: txt('ctx-counter-label'), ctxLongVis: on('ctx-counter-label'),
    ctxShort: txt('ctx-counter-label-short'), ctxShortVis: on('ctx-counter-label-short'),
  };
});
const waitTier = (t1, t2) => page.waitForFunction(([a, b]) => {
  const row = document.getElementById('composer-selectors');
  return row.classList.contains('tight-1') === a && row.classList.contains('tight-2') === b;
}, [t1, t2], { timeout: 5000 }).then(() => true, () => false);
// Laisse passer deux frames : le rappel du ResizeObserver reporte à la suivante.
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

// ═══ 1–4. Cas de la capture ═══
console.log('\n1–4. Cas de la capture (deepseek/deepseek-v3.2, local chargée)');
await frames();
let s = await state();
check('1. prémisse : rangée au cran 0, cinq pilules visibles', s.row >= 700 && s.row <= 720 && s.pills.every(Boolean), [s.row, s.pills]);
check('1. prémisse : formes longues posées', s.mcpLong === '5 MCP' && s.localText === LONG_LOCAL
  && s.reasLong === 'défaut (high)' && s.ctxLong === '≈ 89,7k tok (9%)', [s.mcpLong, s.localText, s.reasLong, s.ctxLong]);
check('2. palier 1 seul', s.t1 && !s.t2, [s.t1, s.t2]);
check('2. « deepseek-v3.2 » entier, sans auteur', s.label === 'deepseek-v3.2' && s.labelFits, [s.label, s.labelFits, s.labelW]);
check('2. MCP en nombre seul', s.mcpShort === '5' && s.mcpShortVis && !s.mcpLongVis, [s.mcpShort, s.mcpShortVis, s.mcpLongVis]);
check('2. local : globe sans « réseau », double coche sans « accords »',
  s.globeVis && !s.reseauVis && s.grantsIconVis && !s.grantsWordVis, [s.globeVis, s.reseauVis, s.grantsIconVis, s.grantsWordVis]);
check('2. raisonnement et contexte en forme longue', s.reasLongVis && !s.reasShortVis && s.ctxLongVis && !s.ctxShortVis);
check('3. textContent des formes longues intact', s.mcpLong === '5 MCP' && s.localText === LONG_LOCAL, [s.mcpLong, s.localText]);

const seps = await page.evaluate(() => {
  const btn = document.getElementById('composer-local-btn');
  const out = [...btn.querySelectorAll('.local-sep')].map((e) => {
    const cs = getComputedStyle(e);
    return { text: e.textContent, ws: cs.whiteSpace, op: cs.opacity, color: cs.color, w: Math.round(e.getBoundingClientRect().width * 10) / 10 };
  });
  const txt = btn.querySelector('.local-txt');
  if (!txt) return { seps: out, modeMid: null, netMid: -100 };   // code d'avant (VERIFY_DIST)
  const range = document.createRange();
  range.selectNodeContents(txt.firstChild);
  const r1 = range.getBoundingClientRect();
  const r2 = btn.querySelector('.local-net-mark').getBoundingClientRect();
  return { seps: out, modeMid: (r1.top + r1.bottom) / 2, netMid: (r2.top + r2.bottom) / 2 };
});
check('4. deux puces, « · » entouré d\'espaces gardées', seps.seps.length === 2
  && seps.seps.every((p) => p.text === ' · ' && p.ws === 'pre' && p.w > 12), seps.seps);
check('4. même style pour les deux puces', seps.seps.length === 2 && seps.seps[0].op === seps.seps[1].op
  && seps.seps[0].color === seps.seps[1].color && seps.seps[0].w === seps.seps[1].w, seps.seps);
check('4. nom du mode et marque réseau sur la même ligne (±1 px)', Math.abs(seps.modeMid - seps.netMid) <= 1, [seps.modeMid, seps.netMid]);

// ═══ 5. Nom long ═══
console.log('\n5. Nom long → palier 2');
await page.evaluate(() => { window.__model = 'hf.co/unsloth/qwen3-coder-30b-a3b-instruct'; syncModelUI(); });
check('5. palier 2', await waitTier(true, true));
s = await state();
check('5. raisonnement « high », contexte « ≈ 89,7k (9%) »', s.reasShort === 'high' && s.reasShortVis && !s.reasLongVis
  && s.ctxShort === '≈ 89,7k (9%)' && s.ctxShortVis && !s.ctxLongVis, [s.reasShort, s.reasShortVis, s.ctxShort, s.ctxShortVis]);
check('5. formes longues toujours en textContent', s.reasLong === 'défaut (high)' && s.ctxLong === '≈ 89,7k tok (9%)');
check('5. nom sans auteur entier (28 car.), et il tient', s.label === 'qwen3-coder-30b-a3b-instruct' && s.labelFits, [s.label, s.labelFits]);
await page.evaluate(() => { window.__model = 'hf.co/org/' + 'very-long-model-name-'.repeat(4) + 'q4'; syncModelUI(); });
await frames();
s = await state();
check('5. nom démesuré : palier 2, sans auteur, abrégé par la fin, ≥ 16 car., et il tient',
  s.t1 && s.t2 && s.label.startsWith('very-long-model') && s.label.endsWith('…') && s.label.length >= 16 && s.labelFits, [s.t2, s.label, s.labelFits]);

// ═══ 6. Pilule local retirée / remise, par le seul ResizeObserver ═══
console.log('\n6. Pilule local retirée / remise (ResizeObserver seul)');
await page.evaluate(() => { window.__model = 'deepseek/deepseek-v3.2'; syncModelUI(); });
check('6. prémisse : retour au palier 1', await waitTier(true, false));
for (let cycle = 1; cycle <= 2; cycle++) {
  await page.evaluate(() => { window.__entries = []; syncLocalModeUI(); });
  const t0 = await waitTier(false, false);
  s = await state();
  // Depuis AZ-2, la pilule reste sans `local` (icône seule de la bibliothèque,
  // seul accès au mode de la conversation) : on attendait `!s.pills[2]`.
  check(`6. cycle ${cycle} : sans local → palier 0, pilule réduite à l'icône, nom complet`, t0 && s.pills[2] && s.localText === '' && s.label === 'deepseek/deepseek-v3.2' && s.labelFits
    && s.mcpLongVis && !s.mcpShortVis, [t0, s.pills[2], s.localText, s.label, s.labelFits]);
  await page.evaluate(() => { window.__entries = window.__localEntries; syncLocalModeUI(); });
  const t1 = await waitTier(true, false);
  s = await state();
  check(`6. cycle ${cycle} : local remise → palier 1, « deepseek-v3.2 »`, t1 && s.label === 'deepseek-v3.2' && s.labelFits, [t1, s.label]);
}

// ═══ 7. Largeur de la rangée ═══
console.log('\n7. Colonne élargie puis ramenée');
await page.evaluate(() => applyColWidth(2));
await page.waitForFunction(() => document.getElementById('composer-selectors').getBoundingClientRect().width > 1000);
const w0 = await waitTier(false, false);
s = await state();
check('7. cran 2 → palier 0, nom complet', w0 && s.label === 'deepseek/deepseek-v3.2' && s.labelFits
  && s.localText === LONG_LOCAL && s.reseauVis, [w0, s.row, s.label]);
await page.evaluate(() => applyColWidth(0));
await page.waitForFunction(() => document.getElementById('composer-selectors').getBoundingClientRect().width < 730);
const w1 = await waitTier(true, false);
s = await state();
check('7. cran 0 → palier 1', w1 && s.label === 'deepseek-v3.2', [w1, s.row, s.label]);

// ═══ 8. Console ═══
await frames();
const winErrors = await page.evaluate(() => window.__winErrors);
check('8. aucune erreur console ni erreur de fenêtre', consoleErrors.length === 0 && winErrors.length === 0, [consoleErrors, winErrors]);

await browser.close();
console.log(`\n${passed} PASS, ${failures.length} FAIL`);
process.exit(failures.length ? 1 : 0);
