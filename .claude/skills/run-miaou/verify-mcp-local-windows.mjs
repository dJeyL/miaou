#!/usr/bin/env node
// Présentation des commandes SANS bac à sable (Windows, lot AY-4b :
// mcp-local.js, mcp-local-card.js, mcp-elicit.js), de bout en bout : modèle
// stubé, VRAI proxy de miaou-mcp-servers lancé par ce script, VRAI serveur
// `local` à famille `shell` sur une racine jetable, MIAOU servi sous /app/.
//
// Le proxy tourne sous macOS ou Linux : le script RÉÉCRIT en route ce qu'un
// serveur Windows publierait (AY-4a, F4), et rien d'autre :
//   - `miaou/local/status` : `sandbox` = {available: false, kind: null,
//     fallback: "integrity-levels", labeled: [racine]} ;
//   - carte d'une commande (`_meta["miaou/local"].questions.<clé>` de
//     l'InputRequiredResult) : `sandbox` = {kind: null, network: "open",
//     fallback: "integrity-levels"}.
// Le serveur exécute donc ses vraies règles macOS/Linux (pas la grille
// Windows : « Bac à sable » n'y pose pas de question, rien de tel n'est testé
// ici) ; ce qui est vérifié est ce que MIAOU en montre et en garde.
//
//   A. Carte : « aucun (Windows) · réseau ouvert », encadré ambre de F4,
//      avertissement F3 sous la ligne de « Toujours » ; « élargir… », coupe
//      sur un mot : portée « aucun bac à sable ne s'applique ici » et F3
//      répété, avertissement gardé sous la ligne. « Toujours » : accord par
//      préfixe réseau ouvert au record. Commande composée (sans préfixe) :
//      avertissement posé par mcp-elicit.js seul.
//   B. Pilule : section « Commandes » Windows avec la racine étiquetée,
//      interrupteur réseau visible, coché, figé, avec sa raison ; ni globe ni
//      bandeau, même la valeur choisie à « ouvert » ; accord marqué « sans bac
//      à sable », F3 au survol ; descriptions de « Lecture seule » et « Bac à
//      sable ».
//   C. Modale de « Tout accepter » : hooks non confinés, commandes à écriture
//      limitée aux racines (et dossiers Low de Windows), lecture et réseau ouverts.
//
// REG=1 : réécriture SANS `fallback` (bac à sable seulement absent) ; chaque
// contrôle de la présentation Windows doit alors rougir.
//
// Prérequis : miaou-mcp-servers à côté (ou MIAOU_MCP_SERVERS=<chemin>), uv,
// macOS ou Linux (bac à sable du vrai serveur). Port : VERIFY_PROXY_PORT (18828).
// Usage : node verify-mcp-local-windows.mjs [--headed]
import { launchIsolated } from './stub-backend.js';
import { pairedKeys } from './local-pairing.js';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const serversRepo = process.env.MIAOU_MCP_SERVERS || path.resolve(repoRoot, '../miaou-mcp-servers');
const PORT = Number(process.env.VERIFY_PROXY_PORT || 18828);
const BASE = `http://127.0.0.1:${PORT}`;
const headed = process.argv.includes('--headed');
const REG = process.env.REG === '1';
const NB = ' ';
const FALLBACK = REG ? {} : { fallback: 'integrity-levels' };
const WARN = 'Sous Windows, une commande accordée exécute sans question ce que le modèle écrit dans le projet, réseau et identifiants compris.';
const SENTENCE = 'Aucun bac à sable' + NB + ': la commande a tes droits en lecture, réseau compris' + NB + '; elle n’écrit que dans les racines, les dossiers de travail et les dossiers que Windows laisse en intégrité basse.';

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined && !cond ? '  → ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

// ── Racine jetable : un dépôt plafonné à « Tout accepter » ──────────────────
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'verify-local-win-')));
const repo = path.join(tmp, 'atelier');
const gitEnv = Object.assign({}, process.env,
  { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.org' });
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
writeFileSync(path.join(repo, 'a.txt'), 'a\n');
execFileSync('git', ['-C', repo, 'add', '-A'], { env: gitEnv });
execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'Premier'], { env: gitEnv });
writeFileSync(path.join(tmp, 'test.jsonc'), JSON.stringify({
  port: PORT,
  miaou_dist: path.join(repoRoot, 'dist'),
  self_update: false,
  mcpServers: {
    weather: { disabled: true },
    web: { disabled: true },
    local: { disabled: false, config: { families: { shell: true }, roots: [{ path: repo, ceiling: 'unrestricted' }] } },
  },
}));
const proxy = spawn('uv', ['run', 'mcp_proxy', '--config', 'config.defaults.jsonc', '--config', path.join(tmp, 'test.jsonc')],
  { cwd: serversRepo, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { MIAOU_LOCAL_STATE_DIR: path.join(tmp, 'state') }) });
let proxyLog = '';
proxy.stdout.on('data', (d) => { proxyLog += d; });
proxy.stderr.on('data', (d) => { proxyLog += d; });
const stopProxy = () => { try { process.kill(-proxy.pid, 'SIGTERM'); } catch { /* déjà parti */ } };
process.on('exit', () => { stopProxy(); rmSync(tmp, { recursive: true, force: true }); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

for (let i = 0; ; i++) {
  try { const r = await fetch(BASE + '/app/'); if (r.ok) break; } catch { /* pas encore */ }
  if (i > 120) { console.error('Le proxy de test ne répond pas sur ' + BASE + '\n' + proxyLog); process.exit(2); }
  await new Promise((r) => setTimeout(r, 250));
}

// ── Navigateur ──────────────────────────────────────────────────────────────
const browser = await launchIsolated({ headless: !headed }, { serve: false });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

// Modèle stubé, aiguillé sur le CONTENU du dernier message user (cf.
// verify-mcp-local-shell.mjs) : « APPELLE <outil> <arguments JSON> ».
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const stub = { toolTurns: 0 };
await page.route('**/chat/completions', async (route) => {
  if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: CORS }); return; }
  let body = {};
  try { body = JSON.parse(route.request().postData() || '{}'); } catch { /* illisible */ }
  if (!body.stream) {
    await route.fulfill({ status: 200, contentType: 'application/json', headers: CORS,
      body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Titre' } }] }) });
    return;
  }
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const sse = (o) => 'data: ' + JSON.stringify(o) + '\n\n';
  let lastU = -1;
  msgs.forEach((m, i) => { if (m && m.role === 'user') lastU = i; });
  const hasTool = msgs.slice(lastU + 1).some((m) => m && m.role === 'tool');
  const m = String((msgs[lastU] || {}).content || '').match(/APPELLE (\w+) (\{.*\})\s*$/s);
  let out;
  if (!hasTool && m) {
    stub.toolTurns++;
    out = sse({ choices: [{ delta: { role: 'assistant', content: '' } }] })
      + sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c' + stub.toolTurns, type: 'function',
          function: { name: 'p__local__' + m[1], arguments: '' } }] } }] })
      + sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: m[2] } }] } }] })
      + sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
      + 'data: [DONE]\n\n';
  } else {
    out = sse({ choices: [{ delta: { role: 'assistant', content: 'Fait.' } }] })
      + sse({ choices: [{ delta: {}, finish_reason: 'stop' }] })
      + 'data: [DONE]\n\n';
  }
  await route.fulfill({ status: 200, contentType: 'text/event-stream', headers: CORS, body: out });
});
await page.route('**/models', (r) => r.request().method() === 'OPTIONS'
  ? r.fulfill({ status: 204, headers: CORS })
  : r.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ data: [{ id: 'stub-model' }] }) }));

// ── Réécriture « Windows » des réponses du proxy ────────────────────────────
const rewritten = { status: 0, card: 0 };
const asWindows = (method, msg) => {
  const r = msg && msg.result;
  if (!r) return msg;
  if (method === 'miaou/local/status' && r.servers && r.servers.local) {
    r.servers.local.sandbox = Object.assign({ available: false, kind: null, reports_denials: false,
      reason: 'Windows' + NB + ': pas de bac à sable', labeled: [repo], unrestricted_wide: false }, FALLBACK);
    rewritten.status++;
  }
  const qs = method === 'tools/call' && r._meta && r._meta['miaou/local'] && r._meta['miaou/local'].questions;
  if (qs && typeof qs === 'object') {
    for (const k of Object.keys(qs)) {
      if (qs[k] && qs[k].operation === 'bash') {
        qs[k].sandbox = Object.assign({ kind: null, network: 'open' }, FALLBACK);
        rewritten.card++;
      }
    }
  }
  return msg;
};
await page.route(BASE + '/mcp', async (route) => {
  const req = route.request();
  let method = null;
  if (req.method() === 'POST') {
    try { method = JSON.parse(req.postData() || '{}').method || null; } catch { /* lot ou corps illisible */ }
  }
  if (method !== 'miaou/local/status' && method !== 'tools/call') { await route.continue(); return; }
  // Une requête en vol au rechargement de la page meurt avec son contexte.
  let resp, text;
  try { resp = await route.fetch(); text = await resp.text(); } catch { return; }
  const type = resp.headers()['content-type'] || '';
  if (/event-stream/.test(type)) {
    text = text.split('\n').map((l) => {
      if (!l.startsWith('data:')) return l;
      try { return 'data: ' + JSON.stringify(asWindows(method, JSON.parse(l.slice(5)))); } catch { return l; }
    }).join('\n');
  } else {
    try { text = JSON.stringify(asWindows(method, JSON.parse(text))); } catch { /* laissé tel quel */ }
  }
  try { await route.fulfill({ response: resp, body: text }); } catch { /* page rechargée entre-temps */ }
});

const boot = async () => {
  await page.waitForSelector('#composer-text', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 20000 });
};
await page.goto(BASE + '/app/');
await boot();
// Appairé d'emblée (A1) : le parcours du code est couvert par verify-mcp-local-pairing.mjs.
const localKeys = await pairedKeys(BASE, () => proxyLog);
await page.evaluate(({ url, keys }) => {
  localStorage.setItem('miaou-mcp-servers', JSON.stringify([{ name: 'p', url, enabled: true }]));
  localStorage.setItem('miaou-mcp-local-keys', JSON.stringify(keys));
}, { url: BASE + '/mcp', keys: localKeys });
await page.reload();
await boot();
await page.waitForFunction(() => _remoteStatus.p && _remoteStatus.p.state === 'ok', null, { timeout: 20000 });
await page.waitForFunction(() => _localStatus.p && _localStatus.p.status, null, { timeout: 20000 });
await page.evaluate(() => { window.mcpRemoteSkillGateRefusal = () => null; });   // garde de skill : hors sujet ici
const premise = await page.evaluate(() => { const s = _localStatus.p.status.servers.local; return { shell: s.shell, sandbox: s.sandbox }; });
check('prémisse : famille shell active, statut réécrit (bac à sable absent)', premise.shell === true && premise.sandbox.available === false
  && rewritten.status >= 1, premise);

const waitIdle = () => page.waitForFunction(() => sending === false && _activeGenerations.size === 0, null, { timeout: 30000 });
const setLocal = (s) => page.evaluate((st) => setLocalState(currentConvId, st), s);
const send = async (tool, args) => {
  await page.fill('#composer-text', 'APPELLE ' + tool + ' ' + JSON.stringify(args));
  await page.click('#send-btn');
  await page.waitForFunction(() => !!document.querySelector('#thread .mcp-question-wrap')
    || (sending === false && _activeGenerations.size === 0), null, { timeout: 30000 });
  return readCard();
};
const readCard = () => page.evaluate(() => {
  const card = document.querySelector('#thread .mcp-question-wrap .mcp-question');
  if (!card) return null;
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  const color = (v) => { const d = document.createElement('div'); d.style.color = v; document.body.appendChild(d);
    const c = getComputedStyle(d).color; d.remove(); return c; };
  const why = card.querySelector('.mcp-q-why');
  const warn = why ? why.querySelector('.lq-why-warn') : null;
  const unboxed = card.querySelector('.lq-unboxed li');
  return {
    kv: [...card.querySelectorAll(':scope > .lq-kv dt')].map((d) => d.textContent + '=' + d.nextElementSibling.textContent),
    unboxed: vis(unboxed) ? unboxed.textContent : null,
    unboxedColor: unboxed ? getComputedStyle(unboxed).color : null,
    warn: vis(warn) ? warn.textContent : null,
    warnColor: warn ? getComputedStyle(warn).color : null,
    warningColor: color('var(--callout-warning)'),
    widen: [...card.querySelectorAll('.lq-widen')].filter(vis).map((b) => b.textContent),
    words: [...card.querySelectorAll('.lq-words button')].map((b) => b.textContent),
    scopeHints: [...card.querySelectorAll('.lq-hints.lq-amber:not(.lq-unboxed) li')].map((l) => l.textContent),
  };
});
const clickIn = (sel, text) => page.evaluate(({ s, t }) => {
  const b = [...document.querySelectorAll('#thread .mcp-question-wrap ' + s)].find((x) => x.textContent === t);
  if (b) b.click();
  return !!b;
}, { s: sel, t: text });
const grants = () => page.evaluate(() => (loadConversation(currentConvId) || {}).localGrants || null);
const menu = () => page.evaluate(() => {
  const m = document.getElementById('composer-local-menu');
  const row = m.querySelector('.local-net-row');
  const input = row ? row.querySelector('input') : null;
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  return {
    net: row ? { visible: vis(row), checked: input.checked, disabled: input.disabled, locked: row.classList.contains('local-locked'),
      desc: row.querySelector('.local-mode-desc').textContent, why: (row.querySelector('.local-why') || {}).textContent || null } : null,
    shell: [...m.querySelectorAll('.local-shell > span')].map((s) => s.textContent),
    shellCodes: [...m.querySelectorAll('.local-shell code')].map((c) => c.textContent),
    grants: [...m.querySelectorAll('.local-grant')].map((g) => {
      const tag = g.querySelector('.local-grant-unboxed');
      return { tag: vis(tag) ? tag.textContent : null, tip: tag ? tag.getAttribute('data-tip') : null };
    }),
    descs: Object.fromEntries([...m.querySelectorAll('.local-mode')].map((r) => [r.dataset.mode,
      (r.querySelector('.local-mode-desc') || {}).textContent || null])),
  };
});
const openMenu = async () => {
  await page.evaluate(() => { const m = document.getElementById('composer-local-menu'); if (!m.classList.contains('show')) toggleComposerLocalMenu(); });
  return menu();
};
const closeMenu = () => page.evaluate(() => document.getElementById('composer-local-menu').classList.remove('show'));
const surfaces = () => page.evaluate(() => {
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  return {
    netBar: vis(document.getElementById('local-net-bar')),
    pillNet: vis(document.getElementById('composer-local-btn').querySelector('.local-net-mark')),
  };
});

// ════════════════════════════════════════════════════════════════════════════
console.log('\nA. Carte d\'une commande sans bac à sable');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => newConversation());
await setLocal({ mode: 'ask', grants: [], network: false });
const CMD = 'ls -la';
let c = await send('bash', { command: CMD, cwd: repo });
check('prémisse : carte de commande reçue et réécrite', c !== null && rewritten.card >= 1, { card: !!c, rewritten });
check('ligne « Bac à sable » : aucun (Windows), réseau ouvert', c && c.kv.includes('Bac à sable=aucun (Windows) · réseau ouvert'), c && c.kv);
check('encadré ambre de la phrase de F4', c && c.unboxed === SENTENCE && c.unboxedColor === c.warningColor, c && [c.unboxed, c.unboxedColor]);
check('avertissement F3 sous la ligne de « Toujours », en ambre', c && c.warn === WARN && c.warnColor === c.warningColor, c && [c.warn, c.warnColor]);
check('« élargir… » offert', c && c.widen.includes('élargir…'), c && c.widen);
await clickIn('.lq-widen', 'élargir…');
await clickIn('.lq-words button', 'ls');
c = await readCard();
check('préfixe : mots en boutons', c && JSON.stringify(c.words) === JSON.stringify(['ls', '-la']), c && c.words);
check('préfixe : aucun bac à sable ne s’applique, F3 répété', c && c.scopeHints.length >= 2
  && /aucun bac à sable ne s’applique ici\.$/.test(c.scopeHints[0]) && c.scopeHints[1] === WARN, c && c.scopeHints);
check('préfixe : avertissement gardé sous la ligne au re-rendu', c && c.warn === WARN, c && c.warn);
await page.evaluate(() => [...document.querySelectorAll('#thread .mcp-question-wrap button')]
  .find((b) => b.textContent === 'Toujours dans cette conversation').click());
await waitIdle();
check('accord au record : préfixe, réseau ouvert (carte Windows)',
  JSON.stringify(await grants()) === JSON.stringify([{ tool: 'bash', prefix: ['ls'], cwd: repo, network: 'open' }]), await grants());
// Commande composée : pas de mots publiés, donc pas de « élargir… » ; la ligne
// de « Toujours » est alors posée par mcp-elicit.js seul (sur une carte à
// préfixe, wireLocalPrefix la réécrit et reposerait l'avertissement).
c = await send('bash', { command: 'ls -la | head -1', cwd: repo });
check('composée : pas de « élargir… », avertissement F3 sous « Toujours »', c && c.widen.length === 0 && c.warn === WARN, c && [c.widen, c.warn]);
await page.evaluate(() => [...document.querySelectorAll('#thread .mcp-question-wrap button')]
  .find((b) => b.textContent === 'Refuser').click());
await waitIdle();

// ════════════════════════════════════════════════════════════════════════════
console.log('\nB. Pilule');
// ════════════════════════════════════════════════════════════════════════════
let mn = await openMenu();
check('« Commandes » : pas de bac à sable (Windows), ce qui en tient lieu', mn.shell[0] === 'Pas de bac à sable (Windows)'
  && /Écriture limitée aux racines, aux dossiers de travail et aux dossiers que Windows laisse en intégrité basse/.test(mn.shell[1] || ''), mn.shell);
check('« Commandes » : la racine étiquetée', JSON.stringify(mn.shellCodes) === JSON.stringify([repo])
  && /intégrité basse/.test(mn.shell[2] || ''), [mn.shell, mn.shellCodes]);
check('interrupteur réseau visible, coché, figé, avec sa raison', mn.net && mn.net.visible && mn.net.checked && mn.net.disabled
  && mn.net.locked && mn.net.why === 'Toujours ouvert sous Windows' + NB + ': sans bac à sable, le réseau des commandes ne se coupe pas.', mn.net);
check('accord marqué « sans bac à sable », F3 au survol', mn.grants.length === 1 && mn.grants[0].tag === 'sans bac à sable'
  && mn.grants[0].tip === WARN, mn.grants);
check('« Lecture seule » : aucune commande', /aucune commande sur ce serveur/.test(mn.descs['read-only'] || ''), mn.descs);
check('« Bac à sable » : commandes approuvées', /commandes approuvées \(pas de bac à sable sur ce serveur\)/.test(mn.descs.sandboxed || ''), mn.descs);
await closeMenu();
let s = await surfaces();
check('ni globe ni bandeau réseau (rien à couper)', !s.pillNet && !s.netBar, s);
await setLocal({ mode: 'ask', grants: await grants(), network: true });
s = await surfaces();
check('ni globe ni bandeau, même la valeur choisie à « ouvert »', !s.pillNet && !s.netBar, s);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nC. Modale de « Tout accepter »');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => openLocalDangerDialog());
const dlg = await page.evaluate(() => {
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  return { open: document.getElementById('local-danger-dialog').open,
    hooks: document.getElementById('local-danger-hooks').textContent,
    shell: vis(document.getElementById('local-danger-shell')),
    wide: document.getElementById('local-danger-wide').textContent };
});
check('hooks : sans confinement', dlg.open && dlg.hooks === 'qui s’exécutent sans confinement', dlg);
check('commandes : écriture limitée aux racines et dossiers Low, lecture et réseau ouverts, sans question', dlg.shell
  && dlg.wide === NB + ': écriture limitée aux racines, aux dossiers de travail et aux dossiers que Windows laisse en intégrité basse' + NB + '; lecture et réseau ouverts, sans question', dlg);
await page.evaluate(() => closeLocalDangerDialog());

const realErrors = consoleErrors.filter((t) => !/status of 400/.test(t));
check('aucune erreur console hors 400 du protocole', realErrors.length === 0, realErrors);
check('stub sollicité', stub.toolTurns === 2, stub.toolTurns);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s)` : '\nOK — tout passe');
process.exit(failures.length ? 1 : 0);
