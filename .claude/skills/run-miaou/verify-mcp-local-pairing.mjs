#!/usr/bin/env node
// Appairage de MIAOU avec le proxy (relecture croisée d'AY, A1) et carte
// d'approbation sans caractère invisible (A5), de bout en bout : VRAI proxy de
// miaou-mcp-servers lancé par ce script, VRAI serveur `local` sur une racine
// jetable, MIAOU servi sous /app/, modèle stubé.
//
//   A. Non appairé : le statut est refusé (LOCAL_PAIRING_REQUIRED), un toast
//      persistant demande le code, aucune clef gardée.
//   B. Code faux saisi dans le toast : toast d'erreur, toujours pas de clef.
//   C. Code du terminal (lu au journal du proxy) : toast retiré, clef gardée
//      sous l'URL de la carte, statut lu, et la requête suivante porte
//      `Miaou-Local-Key`.
//   D. Après rechargement : rien n'est redemandé (clef durable).
//   E. Carte d'un `write` dont le chemin et le contenu portent U+202E : la
//      marque ⟨U+202E⟩ est affichée, le caractère n'est nulle part dans la
//      carte.
//
// Prérequis : miaou-mcp-servers à côté (ou MIAOU_MCP_SERVERS), uv.
// Port : VERIFY_PROXY_PORT (18829). Usage : node verify-mcp-local-pairing.mjs [--headed]
import { launchIsolated } from './stub-backend.js';
import { pairingCode } from './local-pairing.js';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const serversRepo = process.env.MIAOU_MCP_SERVERS || path.resolve(repoRoot, '../miaou-mcp-servers');
const PORT = Number(process.env.VERIFY_PROXY_PORT || 18829);
const BASE = `http://127.0.0.1:${PORT}`;
const CARD_URL = BASE + '/mcp';
const headed = process.argv.includes('--headed');

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined && !cond ? '  → ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'verify-local-pairing-')));
const root = path.join(tmp, 'racine');
mkdirSync(root);
writeFileSync(path.join(root, 'a.txt'), 'un\n');
writeFileSync(path.join(tmp, 'test.jsonc'), JSON.stringify({
  port: PORT,
  miaou_dist: path.join(repoRoot, 'dist'),
  self_update: false,
  mcpServers: {
    weather: { disabled: true },
    web: { disabled: true },
    local: { disabled: false, config: { roots: [{ path: root, ceiling: 'unrestricted' }] } },
  },
}));
const proxy = spawn('uv', ['run', 'mcp_proxy', '--config', 'config.defaults.jsonc', '--config', path.join(tmp, 'test.jsonc')],
  { cwd: serversRepo, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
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
// Le state de ce proxy est sous le dossier de la config jetable : neuf, donc
// non appairé (prémisse de A).
check('prémisse : état d\'appairage neuf', !existsSync(path.join(tmp, 'state', 'test', 'local-pairing.json')));

const browser = await launchIsolated({ headless: !headed }, { serve: false });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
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
  const out = !hasTool && m
    ? sse({ choices: [{ delta: { role: 'assistant', content: '' } }] })
      + sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'p__local__' + m[1], arguments: '' } }] } }] })
      + sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: m[2] } }] } }] })
      + sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) + 'data: [DONE]\n\n'
    : sse({ choices: [{ delta: { role: 'assistant', content: 'Fait.' } }] })
      + sse({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n';
  await route.fulfill({ status: 200, contentType: 'text/event-stream', headers: CORS, body: out });
});
await page.route('**/models', (r) => r.request().method() === 'OPTIONS'
  ? r.fulfill({ status: 204, headers: CORS })
  : r.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ data: [{ id: 'stub-model' }] }) }));

// Journal des requêtes vers /mcp : méthode et présence de la clef.
const sent = [];
page.on('request', (req) => {
  if (req.url() !== CARD_URL || req.method() !== 'POST') return;
  let method = '';
  try { method = JSON.parse(req.postData() || '{}').method || ''; } catch { /* illisible */ }
  sent.push({ method, key: req.headers()['miaou-local-key'] || null });
});

const boot = async () => {
  await page.waitForSelector('#composer-text', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 20000 });
};
const keys = () => page.evaluate(() => JSON.parse(localStorage.getItem('miaou-mcp-local-keys') || '{}'));
const pairToast = '#toasts .toast[data-key="local-pairing:p"]';

// ════════════════════════════════════════════════════════════════════════════
console.log('\nA. Non appairé');
// ════════════════════════════════════════════════════════════════════════════
await page.goto(BASE + '/app/');
await boot();
await page.evaluate((url) => localStorage.setItem('miaou-mcp-servers', JSON.stringify([{ name: 'p', url, enabled: true }])), CARD_URL);
await page.reload();
await boot();
await page.waitForFunction(() => _remoteStatus.p && _remoteStatus.p.state === 'ok', null, { timeout: 20000 });
await page.waitForFunction(() => _localStatus.p && _localStatus.p.pairing === true, null, { timeout: 20000 })
  .catch(() => {});
check('statut refusé faute d\'appairage', await page.evaluate(() => !!(_localStatus.p && _localStatus.p.pairing && !_localStatus.p.status)));
await page.waitForSelector(pairToast + ' .local-pair-form', { timeout: 10000 }).catch(() => {});
check('toast persistant à formulaire', await page.evaluate((s) => {
  const t = document.querySelector(s);
  return !!(t && t.querySelector('input.local-pair-code') && t.textContent.indexOf('terminal du proxy') >= 0);
}, pairToast));
check('aucune clef gardée', Object.keys(await keys()).length === 0);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nB. Code faux');
// ════════════════════════════════════════════════════════════════════════════
await page.fill(pairToast + ' input.local-pair-code', 'AAAAA-AAAAA');
await page.press(pairToast + ' input.local-pair-code', 'Enter');
await page.waitForSelector('#toasts .toast[data-key="local-pairing:p:error"]', { timeout: 10000 }).catch(() => {});
check('toast d\'erreur « Code refusé »', await page.evaluate(() => {
  const t = document.querySelector('#toasts .toast[data-key="local-pairing:p:error"]');
  return !!(t && t.textContent.indexOf('Code refusé') >= 0);
}));
check('toujours aucune clef', Object.keys(await keys()).length === 0);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nC. Code du terminal');
// ════════════════════════════════════════════════════════════════════════════
// Avant l'appairage, le navigateur journalise les 400 du statut refusé et du
// code faux (réponses d'erreur JSON-RPC) : attendus, et rien d'autre.
const errorsBeforePairing = consoleErrors.length;
check('avant appairage : seulement des 400 attendus', errorsBeforePairing > 0
  && consoleErrors.every((e) => e.indexOf('status of 400') >= 0), consoleErrors);
const code = await pairingCode(() => proxyLog);
await page.waitForFunction((s) => { const i = document.querySelector(s + ' input.local-pair-code'); return i && !i.disabled; },
  pairToast, { timeout: 10000 });
await page.fill(pairToast + ' input.local-pair-code', code.toLowerCase());
await page.press(pairToast + ' input.local-pair-code', 'Enter');
await page.waitForFunction(() => _localStatus.p && _localStatus.p.status && !_localStatus.p.pairing, null, { timeout: 15000 })
  .catch(() => {});
const k = await keys();
check('clef gardée sous l\'URL de la carte', typeof k[CARD_URL] === 'string' && k[CARD_URL].length > 20, Object.keys(k));
check('statut lu', await page.evaluate(() => !!(_localStatus.p.status && _localStatus.p.status.servers.local)));
await page.waitForFunction((s) => !document.querySelector(s), pairToast, { timeout: 10000 }).catch(() => {});
check('toast retiré', await page.evaluate((s) => !document.querySelector(s), pairToast));
const lastStatus = sent.filter((r) => r.method === 'miaou/local/status').pop();
check('le statut relu porte Miaou-Local-Key', !!(lastStatus && lastStatus.key === k[CARD_URL]));
check('un nouveau code journalisé après l\'appairage', (await pairingCode(() => proxyLog)) !== code);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nD. Après rechargement');
// ════════════════════════════════════════════════════════════════════════════
await page.reload();
await boot();
await page.waitForFunction(() => _localStatus.p && (_localStatus.p.status || _localStatus.p.pairing), null, { timeout: 20000 });
check('statut lu sans redemander', await page.evaluate(() => !!(_localStatus.p.status && !_localStatus.p.pairing)));
check('pas de toast d\'appairage', await page.evaluate((s) => !document.querySelector(s), pairToast));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nE. Carte sans caractère invisible');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => { window.mcpRemoteSkillGateRefusal = () => null; });   // garde de skill : hors sujet
await page.evaluate(() => newConversation());
await page.evaluate(() => setLocalState(currentConvId, { mode: 'ask', grants: [] }));
const RLO = '‮';
const target = path.join(root, 'facture' + RLO + 'fdp.exe');
await page.fill('#composer-text', 'APPELLE write ' + JSON.stringify({ path: target, content: 'ok ' + RLO + 'txt\n' }));
await page.click('#send-btn');
await page.waitForSelector('#thread .mcp-question-wrap .local-question', { timeout: 15000 }).catch(() => {});
const card = await page.evaluate(() => {
  const c = document.querySelector('#thread .mcp-question-wrap .mcp-question');
  if (!c) return null;
  const p = c.querySelector('.lq-path');
  return { text: c.textContent, path: p ? p.textContent : null,
    diff: [...c.querySelectorAll('.lq-diff .ln')].map((l) => l.textContent) };
});
check('carte riche affichée', !!card);
check('chemin : marque visible', !!(card && card.path && card.path.indexOf('facture⟨U+202E⟩fdp.exe') >= 0), card && card.path);
check('diff : marque visible', !!(card && card.diff.some((l) => l.indexOf('ok ⟨U+202E⟩txt') >= 0)), card && card.diff);
check('aucun U+202E dans la carte', !!(card && card.text.indexOf(RLO) < 0));
await page.evaluate(() => [...document.querySelectorAll('#thread .mcp-question-wrap button')].find((b) => b.textContent === 'Refuser').click());
await page.waitForFunction(() => sending === false && _activeGenerations.size === 0, null, { timeout: 15000 });
check('refusé : rien d\'écrit', !existsSync(target));

check('aucune erreur console après l\'appairage', consoleErrors.length === errorsBeforePairing, consoleErrors.slice(errorsBeforePairing));
await browser.close();
console.log(failures.length ? `\nÉCHEC — ${failures.length} contrôle(s) rouge(s)` : '\nOK — tous les contrôles passent');
process.exit(failures.length ? 1 : 0);
