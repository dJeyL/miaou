#!/usr/bin/env node
// « défaire / refaire » d'une écriture d'un serveur `local` (mcp-local-restore.js,
// lot AY-2d), de bout en bout : modèle stubé, VRAI proxy de miaou-mcp-servers
// lancé par ce script, VRAI serveur `local` sur deux racines jetables (un dépôt
// git, un dossier hors dépôt), MIAOU servi par le proxy sous /app/ (garde
// d'origine de `miaou/local/restore`). Les jetons et les restaurations sont ceux
// du serveur : rien n'est fabriqué ici.
//
// Une seule conversation (la règle du dernier geste est par conversation), mode
// « Bac à sable » : fichiers et git local sans question.
//
//   A. Écriture → « défaire » ; confirmation (arbre entier du dépôt, pas
//      d'avertissement) ; « Défaire » → fichier supprimé du disque, ack
//      « défait · 1 supprimé » + « refaire » ; état gardé au rechargement.
//   B. « refaire » → fichier revenu, « défaire » offert de nouveau.
//   C. Requête suivante au modèle : les deux lignes (défait, refait) dans le
//      préfixe, pour tout le tour ; la première requête sans geste depuis
//      (en E) : plus rien.
//   D. Règle du dernier geste : défaire la 2e écriture puis la 1re → le bilan
//      de la 2e tombe (écran ET record) ; puis une écriture du modèle → le
//      bilan de la 1re tombe aussi (D4).
//   E. Écriture suivie de git_add + git_commit : avertissement de commit dans
//      la confirmation ; ni add ni commit n'offrent « défaire ».
//   F. Pendant une réponse retenue : « défaire » grisé, avec sa raison ;
//      rendu à la fin.
//   G. Dossier hors dépôt : la confirmation cite le fichier, la restauration
//      le retire.
//   H. Export Markdown : « Défait par l'utilisateur » sur le bilan valide, rien
//      sur le bilan périmé.
//
// Prérequis : le dépôt miaou-mcp-servers à côté de celui-ci (ou
// MIAOU_MCP_SERVERS=<chemin>), uv. Port du proxy : VERIFY_PROXY_PORT (18826).
// Usage : node verify-mcp-local-restore.mjs [--headed]
import { launchIsolated } from './stub-backend.js';
import { pairedKeys } from './local-pairing.js';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const serversRepo = process.env.MIAOU_MCP_SERVERS || path.resolve(repoRoot, '../miaou-mcp-servers');
const PORT = Number(process.env.VERIFY_PROXY_PORT || 18826);
const BASE = `http://127.0.0.1:${PORT}`;
const headed = process.argv.includes('--headed');

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined && !cond ? '  → ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

// ── Racines jetables ────────────────────────────────────────────────────────
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'verify-local-restore-')));
const repo = path.join(tmp, 'atelier');
const loose = path.join(tmp, 'notes');
const gitEnv = Object.assign({}, process.env,
  { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.org' });
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { env: gitEnv }).toString();
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
mkdirSync(loose);
writeFileSync(path.join(repo, 'README.md'), '# Atelier\n');
git('add', '-A');
git('commit', '-q', '-m', 'Premier');
// Identité du commit du modèle : dans la config du dépôt (le serveur ne
// transmet pas GIT_AUTHOR_*).
git('config', 'user.name', 'Test');
git('config', 'user.email', 't@example.org');
writeFileSync(path.join(tmp, 'test.jsonc'), JSON.stringify({
  port: PORT,
  miaou_dist: path.join(repoRoot, 'dist'),
  self_update: false,
  mcpServers: {
    weather: { disabled: true },
    web: { disabled: true },
    local: { disabled: false, config: { roots: [{ path: repo, ceiling: 'unrestricted' }, { path: loose, ceiling: 'unrestricted' }] } },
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

// ── Navigateur ──────────────────────────────────────────────────────────────
const browser = await launchIsolated({ headless: !headed }, { serve: false });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

// Modèle stubé, aiguillé sur le CONTENU du dernier message user :
// « APPELLE <outil> <arguments JSON> » → p__local__<outil> ; tour suivant →
// « Fait. ». « RETIENS » : réponse texte retenue jusqu'à `releaseHold()`.
// `stub.users` garde le dernier message user de chaque requête de chat (C).
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const stub = { toolTurns: 0, users: [], held: 0 };
let releaseHold = () => {};
const holdGate = { promise: null };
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
  const lastUser = String((msgs[lastU] || {}).content || '');
  stub.users.push(lastUser);
  if (/RETIENS\s*$/.test(lastUser) && holdGate.promise) { stub.held++; await holdGate.promise; }
  const m = lastUser.match(/APPELLE (\w+) (\{.*\})\s*$/s);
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

const boot = async () => {
  await page.waitForSelector('#composer-text', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 20000 });
};
const connected = async () => {
  await page.waitForFunction(() => _remoteStatus.p && _remoteStatus.p.state === 'ok', null, { timeout: 20000 });
  await page.waitForFunction(() => _localStatus.p && _localStatus.p.status, null, { timeout: 20000 });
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
await connected();
await page.evaluate(() => { window.mcpRemoteSkillGateRefusal = () => null; });   // garde de skill : hors sujet ici
check('prémisse : extension miaou/local déclarée, statut lu',
  await page.evaluate(() => _remoteStatus.p.localDeclared === true && Object.keys(_localStatus.p.status.servers).join() === 'local'));

const waitIdle = () => page.waitForFunction(() => sending === false && _activeGenerations.size === 0, null, { timeout: 15000 });
const send = async (text) => {
  await page.fill('#composer-text', text);
  await page.click('#send-btn');
  await waitIdle();
};
const call = (tool, args) => send('APPELLE ' + tool + ' ' + JSON.stringify(args));

// État d'affordance de l'ack dont l'écriture a touché `p` (chemin) ou est
// l'opération `op` : lu sur le nœud peint (ackNodeOf) et sur l'entrée.
const ackState = (key) => page.evaluate((k) => {
  const e = currentThread.find((m) => m && m.localWrite && (k.op ? m.localWrite.op === k.op : m.localWrite.paths.indexOf(k.path) >= 0));
  if (!e) return null;
  const node = ackNodeOf.get(e);
  const btns = node ? [...node.querySelectorAll(':scope > .ack-local-restore')].filter((b) => b.tagName === 'BUTTON') : [];
  const done = node && node.querySelector(':scope > .ack-local-done');
  return {
    buttons: btns.map((b) => b.textContent),
    disabled: btns.map((b) => b.disabled),
    tip: btns.length ? getTip(btns[0]) : null,
    done: done ? done.textContent : null,
    restore: e.localRestore || null,
    write: e.localWrite,
  };
}, key);
// Clic DOM (le pointage n'est pas le sujet) sur un bouton d'ack ou de confirmation.
const clickIn = (key, text) => page.evaluate(({ k, t }) => {
  const e = currentThread.find((m) => m && m.localWrite && (k.op ? m.localWrite.op === k.op : m.localWrite.paths.indexOf(k.path) >= 0));
  const node = ackNodeOf.get(e);
  const b = [...node.querySelectorAll('button')].find((x) => x.textContent === t);
  if (!b) return false;
  b.click();
  return true;
}, { k: key, t: text });
const confirmOf = (key) => page.evaluate((k) => {
  const e = currentThread.find((m) => m && m.localWrite && (k.op ? m.localWrite.op === k.op : m.localWrite.paths.indexOf(k.path) >= 0));
  const box = ackNodeOf.get(e).querySelector(':scope > .ack-local-confirm');
  if (!box) return null;
  const warn = box.querySelector('.ack-local-confirm-warn');
  return {
    text: box.querySelector('.ack-local-confirm-text').textContent,
    codes: [...box.querySelectorAll('.ack-local-confirm-text code')].map((c) => c.textContent),
    warn: warn ? warn.textContent : null,
    buttons: [...box.querySelectorAll('button')].map((b) => b.textContent),
    error: (() => { const x = box.querySelector('.ack-local-confirm-error'); return x && !x.hidden ? x.textContent : null; })(),
  };
}, key);
// Défaire : ouvre la confirmation, la lit, confirme, attend le bilan.
const undo = async (key) => {
  await clickIn(key, 'défaire');
  const c = await confirmOf(key);
  if (c) {
    await page.evaluate((k) => {
      const e = currentThread.find((m) => m && m.localWrite && (k.op ? m.localWrite.op === k.op : m.localWrite.paths.indexOf(k.path) >= 0));
      [...ackNodeOf.get(e).querySelectorAll(':scope > .ack-local-confirm button')].find((b) => b.textContent === 'Défaire').click();
    }, key);
    await page.waitForFunction((k) => {
      const e = currentThread.find((m) => m && m.localWrite && (k.op ? m.localWrite.op === k.op : m.localWrite.paths.indexOf(k.path) >= 0));
      return !!(e.localRestore && e.localRestore.state === 'undone');
    }, key, { timeout: 15000 });
  }
  return c;
};

const f1 = path.join(repo, 'nouveau.txt');
const f2 = path.join(repo, 'second.txt');
const f3 = path.join(repo, 'troisieme.txt');
const f4 = path.join(loose, 'brouillon.md');
const K1 = { path: f1 }, K2 = { path: f2 }, K3 = { path: f3 }, K4 = { path: f4 };

await page.evaluate(() => newConversation());
await page.evaluate(() => setLocalState(currentConvId, { mode: 'sandboxed', grants: [] }));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nA. Défaire une écriture');
// ════════════════════════════════════════════════════════════════════════════
await call('write', { path: f1, content: 'un\n' });
check('prémisse : fichier écrit', existsSync(f1));
let s = await ackState(K1);
check('ack porteur de l\'écriture : jeton et dépôt', s && s.write.checkpoint && s.write.checkpoint.startsWith('v1.')
  && JSON.stringify(s.write.repos) === JSON.stringify([repo]), s && s.write);
check('« défaire » offert, actif', s && JSON.stringify(s.buttons) === '["défaire"]' && s.disabled[0] === false, s);
await clickIn(K1, 'défaire');
let c = await confirmOf(K1);
check('confirmation en ligne : arbre entier du dépôt nommé, index non touché',
  c && c.text.startsWith('Remet tout l’arbre de travail de ' + repo) && c.text.includes('L’index git n’est pas touché')
  && JSON.stringify(c.codes) === JSON.stringify([repo]), c);
check('pas d\'avertissement de commit (aucun n\'a suivi)', c && c.warn === null, c);
check('« Défaire » et « Annuler »', c && JSON.stringify(c.buttons) === '["Défaire","Annuler"]', c);
await clickIn(K1, 'Annuler');
check('« Annuler » referme sans rien faire', (await confirmOf(K1)) === null && existsSync(f1));
await undo(K1);
check('défait : fichier retiré du disque', !existsSync(f1));
s = await ackState(K1);
check('bilan « défait · 1 supprimé » et « refaire »', s && s.done === 'défait · 1 supprimé' && JSON.stringify(s.buttons) === '["refaire"]', s);

const convId = await page.evaluate(() => currentConvId);
await page.reload();
await boot();
await connected();
await page.evaluate((id) => openConversation(id, true), convId);
// Attente sur les ACKS, pas sur `localWrite` : un champ non persisté doit
// tomber au contrôle qui suit, nommé, plutôt qu'en délai dépassé.
await page.waitForFunction(() => currentThread.some((m) => m && isAckRole(m.role)), null, { timeout: 15000 });
await page.evaluate(() => { window.mcpRemoteSkillGateRefusal = () => null; });
s = await ackState(K1);
check('rechargement : bilan et « refaire » gardés', s && s.done === 'défait · 1 supprimé' && JSON.stringify(s.buttons) === '["refaire"]', s);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nB. Refaire');
// ════════════════════════════════════════════════════════════════════════════
await clickIn(K1, 'refaire');
await page.waitForFunction(() => currentThread.some((m) => m && m.localRestore && m.localRestore.state === 'redone'), null, { timeout: 15000 });
check('refait : fichier revenu', existsSync(f1));
s = await ackState(K1);
check('« défaire » offert de nouveau, plus de bilan', s && s.done === null && JSON.stringify(s.buttons) === '["défaire"]', s);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nC. Ligne au modèle');
// ════════════════════════════════════════════════════════════════════════════
let before = stub.users.length;
await call('write', { path: f2, content: 'deux\n' });
const firstReq = stub.users[before] || '';
check('requête suivante : « a défait » et « a refait » dans le préfixe',
  firstReq.includes('Fichiers locaux :') && firstReq.includes('L’utilisateur a défait l’appel p__local__write')
  && firstReq.includes('L’utilisateur a refait l’appel p__local__write'), firstReq.slice(0, 600));
check('… et dans la requête qui suit l\'appel d\'outil (même tour)', (stub.users[before + 1] || '').includes('Fichiers locaux :'),
  stub.users.length - before);
check('lignes retirées de la conversation une fois prises',
  await page.evaluate(() => !(loadConversation(currentConvId).localRestoreNotes || []).length));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nD. Règle du dernier geste');
// ════════════════════════════════════════════════════════════════════════════
await undo(K2);
check('2e écriture défaite : second.txt retiré, nouveau.txt gardé', !existsSync(f2) && existsSync(f1));
s = await ackState(K2);
check('prémisse : bilan de la 2e', s && s.done !== null, s);
await undo(K1);
check('1re défaite ensuite : nouveau.txt retiré', !existsSync(f1));
s = await ackState(K2);
check('le bilan de la 2e tombe (restauration plus récente du dépôt)', s && s.done === null && JSON.stringify(s.buttons) === '["défaire"]', s);
check('… et quitte le record', s && s.restore === null, s && s.restore);
s = await ackState(K1);
check('prémisse D4 : la 1re affiche son bilan', s && s.done !== null, s);
before = stub.users.length;
await call('write', { path: f3, content: 'trois\n' });
const dReq = stub.users[before] || '';
check('les deux « défaire » partent avec cette requête, chacun nommant son fichier',
  dReq.includes('L’utilisateur a défait l’appel p__local__write (' + f2 + ')')
  && dReq.includes('L’utilisateur a défait l’appel p__local__write (' + f1 + ')'), dReq.slice(0, 900));
s = await ackState(K1);
check('D4 : une écriture du modèle fait tomber le bilan de la 1re', s && s.done === null && JSON.stringify(s.buttons) === '["défaire"]', s);
check('… et quitte le record', await page.evaluate(() => {
  const conv = loadConversation(currentConvId);
  return (conv.messages || []).filter((m) => m && m.localRestore && m.localRestore.state === 'undone').length === 0;
}));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nE. Commit qui a suivi');
// ════════════════════════════════════════════════════════════════════════════
before = stub.users.length;
await call('git_add', { path: repo, paths: ['troisieme.txt'] });
check('aucun geste depuis : plus de ligne au modèle', stub.users.length > before && !(stub.users[before] || '').includes('Fichiers locaux :'));
await call('git_commit', { path: repo, message: 'Trois' });
check('prémisse : commit fait', git('log', '--format=%s', '-1').trim() === 'Trois');
const addAck = await ackState({ op: 'git_add' });
const commitAck = await ackState({ op: 'git_commit' });
check('ni add ni commit n\'offrent « défaire »', addAck && commitAck && addAck.buttons.length === 0 && commitAck.buttons.length === 0,
  [addAck, commitAck]);
check('prémisse : le commit porte son dépôt', commitAck && JSON.stringify(commitAck.write.repos) === JSON.stringify([repo]), commitAck && commitAck.write);
await clickIn(K3, 'défaire');
c = await confirmOf(K3);
check('avertissement : un commit a suivi', c && c.warn === 'Un commit a suivi cet appel\u00a0: il reste dans l’historique. L’arbre restauré en diffère, et git le verra modifié.', c);
await clickIn(K3, 'Annuler');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nF. Pendant une réponse');
// ════════════════════════════════════════════════════════════════════════════
holdGate.promise = new Promise((r) => { releaseHold = r; });
await page.fill('#composer-text', 'RETIENS');
await page.click('#send-btn');
await page.waitForFunction(() => _activeGenerations.size === 1, null, { timeout: 10000 });
for (let i = 0; i < 80 && !stub.held; i++) await new Promise((r) => setTimeout(r, 50));
check('prémisse : réponse retenue', stub.held === 1, stub.held);
s = await ackState(K3);
check('« défaire » grisé, avec sa raison', s && s.disabled[0] === true && s.tip === 'Indisponible pendant que le modèle travaille.', s);
check('… et inerte au clic', (await clickIn(K3, 'défaire')) && (await confirmOf(K3)) === null);
releaseHold();
holdGate.promise = null;
await waitIdle();
s = await ackState(K3);
check('rendu à la fin de la réponse', s && s.disabled[0] === false && !s.tip, s);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nG. Hors dépôt');
// ════════════════════════════════════════════════════════════════════════════
await call('write', { path: f4, content: 'brouillon\n' });
s = await ackState(K4);
check('prémisse : écriture hors dépôt, sans dépôt dans sa portée', s && s.write.repos.length === 0, s && s.write);
c = await undo(K4);
check('confirmation : le fichier, pas un dépôt', c && c.text.startsWith('Remet ' + f4 + ' dans leur état d’avant cet appel')
  && JSON.stringify(c.codes) === JSON.stringify([f4]), c);
check('restauré : fichier retiré', !existsSync(f4));
s = await ackState(K4);
check('bilan hors dépôt', s && s.done === 'défait · 1 supprimé', s);
s = await ackState(K3);
check('portée disjointe : l\'ack du dépôt n\'est pas touché', s && s.done === null && JSON.stringify(s.buttons) === '["défaire"]', s);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nH. Export');
// ════════════════════════════════════════════════════════════════════════════
const md = await page.evaluate(() => {
  const acks = currentThread.filter((m) => m && m.localWrite);
  return acks.map((m) => formatToolAcksMd([m]));
});
const mdOf = (p) => md.find((t) => t.includes(p)) || '';
check('bilan valide exporté', mdOf(f4).includes('Défait par l\'utilisateur (1 supprimé)'), mdOf(f4));
check('bilan périmé non exporté', !mdOf(f2).includes('Défait') && !mdOf(f1).includes('Défait'), [mdOf(f1), mdOf(f2)]);

const realErrors = consoleErrors.filter((t) => !/status of 400/.test(t));
check('aucune erreur console hors 400 du protocole', realErrors.length === 0, realErrors);
// f1, f2, f3, git_add, git_commit, f4.
check('stub sollicité à chaque appel', stub.toolTurns === 6, stub.toolTurns);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s)` : '\nOK — tout passe');
process.exit(failures.length ? 1 : 0);
