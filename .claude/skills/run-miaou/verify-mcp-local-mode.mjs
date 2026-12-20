#!/usr/bin/env node
// Mode de la conversation pour les serveurs `local` (mcp-local.js), de bout en
// bout : modèle stubé, VRAI proxy de miaou-mcp-servers lancé par ce script,
// VRAI serveur `local` sur deux racines jetables, MIAOU servi par le proxy sous
// /app/ (le serveur `local` refuse MIAOU en file://).
//
//   A. Pilule et menu : présente avec `local`, « Demander » neutre, cinq modes,
//      racines avec plafond et état git, ramenée au plafond, aucun accord.
//   B. « Fichiers libres » : `_meta["miaou/local"]` reçu (mode, conversation),
//      écriture sans question, ack sans marque.
//   C. Accord « toujours » : la question git offre le choix, l'accord rejoint
//      la pilule et le record, l'appel suivant passe sans question ; « retirer ».
//   D. « Tout accepter » : modale (focus sur Annuler, Annuler ne change rien),
//      bandeau nommant la seule racine qui le permet, ack marqué ; racine
//      plafonnée : écrite sans question mais NON marquée (mode effectif rendu
//      par le serveur) ; marque et mode relus après rechargement ;
//      « Revenir à Demander » retire bandeau et rouge.
//   E. Conversation vierge : mode choisi avant le premier message, enregistré
//      au premier envoi ; une nouvelle conversation repart sur « Demander ».
//   F. Agent : appel sous le mode de sa conversation racine, sans question.
//   G. Sélecteur MCP : serveur `local` décoché → pilule masquée.
//   H. Bascule EN PLEINE génération : deux écritures dans un même tour, le
//      modèle retenu entre les deux ; « Fichiers libres » → « Demander »
//      pendant l'attente : la seconde écriture pose une question.
//   I. « Nouvelle conversation » pendant l'ouverture d'une autre (chargement
//      IndexedDB retenu) : l'ouverture abandonnée n'écrit rien à l'écran, le
//      mode de la conversation quittée ne passe pas à la suivante, le mode
//      choisi entre-temps survit.
//
// Prérequis : le dépôt miaou-mcp-servers à côté de celui-ci (ou
// MIAOU_MCP_SERVERS=<chemin>), uv. Port du proxy : VERIFY_PROXY_PORT (18823).
// Usage : node verify-mcp-local-mode.mjs [--headed]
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
const PORT = Number(process.env.VERIFY_PROXY_PORT || 18823);
const BASE = `http://127.0.0.1:${PORT}`;
const headed = process.argv.includes('--headed');

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined && !cond ? '  → ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

// ── Proxy jetable : un dépôt git (plafond « Tout accepter ») et un dossier
//    plafonné à « Fichiers libres » ───────────────────────────────────────────
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'verify-local-mode-')));
const repo = path.join(tmp, 'atelier');
const notes = path.join(tmp, 'notes');
execFileSync('git', ['init', '-q', repo]);
mkdirSync(notes);
writeFileSync(path.join(repo, 'README.md'), '# Atelier\n');
writeFileSync(path.join(repo, 'x1.txt'), 'x1\n');
writeFileSync(path.join(repo, 'x2.txt'), 'x2\n');
writeFileSync(path.join(tmp, 'test.jsonc'), JSON.stringify({
  port: PORT,
  miaou_dist: path.join(repoRoot, 'dist'),
  self_update: false,
  mcpServers: {
    weather: { disabled: true },
    web: { disabled: true },
    local: { disabled: false, config: { roots: [{ path: repo, ceiling: 'unrestricted' }, { path: notes, ceiling: 'accept-edits' }] } },
  },
}));
const proxy = spawn('uv', ['run', 'mcp_proxy', '--config', 'config.defaults.jsonc', '--config', path.join(tmp, 'test.jsonc')],
  { cwd: serversRepo, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let proxyLog = '';
proxy.stdout.on('data', (d) => { proxyLog += d; });
proxy.stderr.on('data', (d) => { proxyLog += d; });
const stopProxy = () => { try { process.kill(-proxy.pid, 'SIGTERM'); } catch { /* déjà parti */ } };
process.on('exit', () => { stopProxy(); rmSync(tmp, { recursive: true, force: true }); });
// Interrompu (Ctrl-C, délai d'un banc de rejeu) : passer par `exit`, sinon le
// proxy détaché survit sur le port.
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

// Modèle stubé, aiguillé sur le CONTENU du message user : « ÉCRIS <chemin> »
// → local__write, « INDEXE <fichier> » → local__git_add ; tour suivant (un
// role:'tool' présent) → « Fait. ». Titrage et résumé passent sans stream.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const stub = { toolTurns: 0, held: false, release: null };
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
  // Seuls les messages APRÈS le dernier user comptent : la conversation garde
  // les tours d'outils des scénarios précédents.
  let lastU = -1;
  msgs.forEach((m, i) => { if (m && m.role === 'user') lastU = i; });
  const toolsAfter = msgs.slice(lastU + 1).filter((m) => m && m.role === 'tool').length;
  const hasTool = toolsAfter > 0;
  const lastUser = String((msgs.filter((m) => m.role === 'user').pop() || {}).content || '');
  const w = lastUser.match(/ÉCRIS (\S+)/);
  const a = lastUser.match(/INDEXE (\S+)/);
  const two = lastUser.match(/DEUX (\S+) (\S+)/);
  let call = null;
  if (two && toolsAfter < 2) {
    // H : la seconde écriture attend que le test l'ait relâchée (bascule de
    // mode faite entre-temps), sur le CONTENU de la requête, pas un compteur.
    if (toolsAfter === 1) {
      await new Promise((res) => { stub.held = true; stub.release = res; });
      stub.held = false;
    }
    call = { name: 'p__local__write', args: { path: two[toolsAfter + 1], content: 'contenu\n' } };
  } else if (!hasTool && w) call = { name: 'p__local__write', args: { path: w[1], content: 'contenu\n' } };
  else if (!hasTool && a) call = { name: 'p__local__git_add', args: { path: repo, paths: [a[1]] } };
  let out;
  if (call) {
    stub.toolTurns++;
    out = sse({ choices: [{ delta: { role: 'assistant', content: '' } }] })
      + sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c' + stub.toolTurns, type: 'function',
          function: { name: call.name, arguments: '' } }] } }] })
      + sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(call.args) } }] } }] })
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
// Après chaque chargement : garde de skill levée (hors sujet ici), espion des
// `_meta` envoyés sur `tools/call`.
const instrument = () => page.evaluate(() => {
  window.mcpRemoteSkillGateRefusal = () => null;
  window.__metas = [];
  const orig = window.mcpRpc;
  window.mcpRpc = function (server, method, params) {
    if (method === 'tools/call') window.__metas.push(params && params._meta ? JSON.parse(JSON.stringify(params._meta)) : null);
    return orig.apply(this, arguments);
  };
});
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
await instrument();
check('prémisse : extension miaou/local déclarée, statut lu',
  await page.evaluate(() => _remoteStatus.p.localDeclared === true && Object.keys(_localStatus.p.status.servers).join() === 'local'));

const pill = () => page.evaluate(() => {
  const box = document.getElementById('composer-local');
  const btn = document.getElementById('composer-local-btn');
  return { shown: !box.hidden && box.getClientRects().length > 0, text: btn.textContent.trim(),
    neutral: btn.classList.contains('is-default'), danger: btn.classList.contains('local-danger'),
    color: getComputedStyle(btn).color, beacon: !!btn.querySelector('.local-beacon') };
});
const bar = () => page.evaluate(() => {
  const b = document.getElementById('local-danger-bar');
  return { shown: !b.hidden && b.getClientRects().length > 0, text: b.textContent.replace(/\s+/g, ' ').trim(),
    roots: [...b.querySelectorAll('#local-danger-bar-roots code')].map((c) => ({ label: c.textContent, tip: c.getAttribute('data-tip') })) };
});
const openMenu = async () => {
  await page.evaluate(() => { if (!document.getElementById('composer-local-menu').classList.contains('show')) toggleComposerLocalMenu(); });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('composer-local-menu')).visibility === 'visible');
};
const closeMenu = () => page.evaluate(() => document.getElementById('composer-local-menu').classList.remove('show'));
const menu = () => page.evaluate(() => {
  const m = document.getElementById('composer-local-menu');
  return {
    // `:not(.lib-mode)` : depuis AZ-2, le panneau ouvre sur les modes de la
    // bibliothèque, mêmes classes et mêmes `data-mode` que ceux de `local`.
    modes: [...m.querySelectorAll('.local-mode:not(.lib-mode)')].map((r) => ({ id: r.dataset.mode, selected: r.classList.contains('selected'),
      locked: r.classList.contains('local-locked'), text: r.textContent })),
    roots: [...m.querySelectorAll('.local-root')].map((r) => r.textContent),
    grants: [...m.querySelectorAll('.local-grant span')].map((s) => s.textContent),
    empty: !!m.querySelector('.local-empty'),
  };
});
// Clic sur une ligne du menu : c'est son propre handler qui est le sujet.
const pickRow = (id) => page.evaluate((i) => {
  const r = document.querySelector('#composer-local-menu .local-mode:not(.lib-mode)[data-mode="' + i + '"]');
  r.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}, id);
const send = async (text, fresh) => {
  if (fresh) await page.evaluate(() => newConversation());
  await page.fill('#composer-text', text);
  await page.click('#send-btn');
};
const waitIdle = () => page.waitForFunction(() => sending === false && _activeGenerations.size === 0, null, { timeout: 15000 });
const cardShown = () => page.evaluate(() => !!document.querySelector('#thread .mcp-question-wrap'));
const waitCardOrIdle = () => page.waitForFunction(() => !!document.querySelector('#thread .mcp-question-wrap')
  || (sending === false && _activeGenerations.size === 0), null, { timeout: 15000 });
const lastAck = () => page.evaluate(() => {
  const a = [...document.querySelectorAll('#thread .tool-ack')].pop();
  return a ? { text: a.textContent, mark: !!a.querySelector('.ack-all-accepted'), danger: a.classList.contains('ack-danger'),
    border: getComputedStyle(a).borderLeftColor } : null;
});
const lastMeta = () => page.evaluate(() => (window.__metas[window.__metas.length - 1] || {})['miaou/local'] || null);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nA. Pilule et menu');
// ════════════════════════════════════════════════════════════════════════════
let p = await pill();
check('pilule présente, « Demander », neutre', p.shown && p.text === 'Demander' && p.neutral && !p.danger, p);
await openMenu();
let mn = await menu();
check('menu : les cinq modes, « Demander » coché', JSON.stringify(mn.modes.map((x) => x.id)) === JSON.stringify(['read-only', 'ask', 'accept-edits', 'sandboxed', 'unrestricted'])
  && mn.modes.find((x) => x.id === 'ask').selected, mn.modes);
check('menu : aucun mode bloqué (une racine permet tout)', mn.modes.every((x) => !x.locked), mn.modes);
check('menu : racines avec chemin, plafond et état git', mn.roots.length === 2
  && mn.roots[0].includes(repo) && mn.roots[0].includes('plafond : Tout accepter') && mn.roots[0].includes('git ')
  && mn.roots[1].includes(notes) && mn.roots[1].includes('Fichiers libres') && mn.roots[1].includes('pas un dépôt git'), mn.roots);
check('menu : aucun accord', mn.empty && mn.grants.length === 0, mn);
await closeMenu();

// ════════════════════════════════════════════════════════════════════════════
console.log('\nB. « Fichiers libres » : mode envoyé, écriture sans question');
// ════════════════════════════════════════════════════════════════════════════
await send('bonjour', true);   // conversation enregistrée d'abord
await waitIdle();
await openMenu();
await pickRow('accept-edits');
p = await pill();
check('pilule « Fichiers libres », accent (non neutre)', p.text === 'Fichiers libres' && !p.neutral && !p.danger, p);
check('mode enregistré sur la conversation', await page.evaluate(() => loadConversation(currentConvId).localMode === 'accept-edits'));
await send('ÉCRIS ' + path.join(repo, 'b.txt'));
await waitCardOrIdle();
check('écriture sans question', !(await cardShown()));
await waitIdle();
check('fichier écrit', existsSync(path.join(repo, 'b.txt')));
let meta = await lastMeta();
const convB = await page.evaluate(() => currentConvId);
check('_meta reçu : mode et conversation', meta && meta.mode === 'accept-edits' && meta.conversation === convB
  && Array.isArray(meta.grants) && meta.grants.length === 0, meta);
let ack = await lastAck();
check('ack sans marque « tout accepté »', ack && !ack.mark && !ack.danger, ack);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nC. Accord « toujours » d\'une opération git');
// ════════════════════════════════════════════════════════════════════════════
await send('INDEXE x1.txt');
await page.waitForFunction(() => !!document.querySelector('#thread .mcp-question-wrap'), null, { timeout: 15000 });
const buttons = await page.evaluate(() => [...document.querySelectorAll('#thread .mcp-question-wrap button')].map((b) => b.textContent));
check('question git : « Toujours dans cette conversation » offert', buttons.includes('Toujours dans cette conversation'), buttons);
await page.evaluate(() => [...document.querySelectorAll('#thread .mcp-question-wrap button')].find((b) => b.textContent === 'Toujours dans cette conversation').click());
await waitIdle();
check('premier git add exécuté', execFileSync('git', ['-C', repo, 'diff', '--cached', '--name-only']).toString().includes('x1.txt'));
p = await pill();
check('pilule : « 1 accord »', p.text === 'Fichiers libres · 1 accord', p);
check('accord enregistré sur la conversation', await page.evaluate(() => JSON.stringify(loadConversation(currentConvId).localGrants) === '["git_add"]'));
check('rejeu : accord déjà dans le _meta', JSON.stringify((await lastMeta()).grants) === '[{"tool":"git_add"}]', await lastMeta());
await send('INDEXE x2.txt');
await waitCardOrIdle();
check('git add suivant : sans question', !(await cardShown()));
await waitIdle();
check('second git add exécuté', execFileSync('git', ['-C', repo, 'diff', '--cached', '--name-only']).toString().includes('x2.txt'));
await openMenu();
mn = await menu();
check('menu : l\'accord listé', JSON.stringify(mn.grants) === '["Indexer (git add)"]', mn.grants);
await page.evaluate(() => document.querySelector('#composer-local-menu .local-grant button')
  .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
check('« retirer » : accord ôté du record et de la pilule',
  await page.evaluate(() => (loadConversation(currentConvId).localGrants || []).length === 0)
  && (await pill()).text === 'Fichiers libres');
await closeMenu();

// ════════════════════════════════════════════════════════════════════════════
console.log('\nD. « Tout accepter »');
// ════════════════════════════════════════════════════════════════════════════
await openMenu();
await pickRow('unrestricted');
await page.waitForFunction(() => document.getElementById('local-danger-dialog').open);
const dlg = await page.evaluate(() => ({
  focus: document.activeElement && document.activeElement.id,
  roots: document.getElementById('local-danger-roots').textContent,
}));
check('modale : focus sur « Annuler »', dlg.focus === 'local-danger-cancel', dlg);
check('modale : nomme la racine qui le permet, pas l\'autre', dlg.roots === repo, dlg.roots);
await page.click('#local-danger-cancel');
check('Annuler : mode inchangé', (await pill()).text === 'Fichiers libres'
  && await page.evaluate(() => !document.getElementById('local-danger-dialog').open));
// Escape = « Annuler », et rien d'autre : la touche ne remonte pas au
// gestionnaire global (qui basculait la barre latérale, relevé le 2026-12-12).
await openMenu();
await pickRow('unrestricted');
await page.waitForFunction(() => document.getElementById('local-danger-dialog').open);
const sidebarBefore = await page.evaluate(() => document.getElementById('app').classList.contains('sidebar-open'));
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.getElementById('local-danger-dialog').open);
check('Escape : modale fermée, mode inchangé', (await pill()).text === 'Fichiers libres');
check('Escape : barre latérale inchangée', await page.evaluate((b) => document.getElementById('app').classList.contains('sidebar-open') === b, sidebarBefore));
await openMenu();
await pickRow('unrestricted');
await page.waitForFunction(() => document.getElementById('local-danger-dialog').open);
await page.click('#local-danger-dialog .local-danger-btn');
p = await pill();
const errColor = await page.evaluate(() => {
  const d = document.createElement('div');
  d.style.color = 'var(--err)';
  document.body.appendChild(d);
  const c = getComputedStyle(d).color;
  d.remove();
  return c;
});
check('pilule rouge à gyrophare', p.text === 'Tout accepter' && p.danger && p.beacon && p.color === errColor, { p, errColor });
let b = await bar();
// Nom court dans la phrase, chemin entier au survol (localShortRoots) ; il
// remplace le chemin entier qu'affichait la phrase avant le 2026-12-12.
check('bandeau : visible, nomme la seule racine qui le permet', b.shown && b.roots.length === 1
  && b.roots[0].label === path.basename(repo) && b.roots[0].tip === repo && !b.text.includes(path.basename(notes)), b);
await send('ÉCRIS ' + path.join(repo, 'd.txt'));
await waitCardOrIdle();
check('écriture sans question', !(await cardShown()));
await waitIdle();
ack = await lastAck();
check('ack marqué « tout accepté », bord rouge', ack && ack.mark && ack.danger && ack.border === errColor, ack);
await send('ÉCRIS ' + path.join(notes, 'n.txt'));
await waitCardOrIdle();
check('racine plafonnée : écrite sans question', !(await cardShown()));
await waitIdle();
check('racine plafonnée : fichier écrit', existsSync(path.join(notes, 'n.txt')));
ack = await lastAck();
check('racine plafonnée : ack NON marqué (mode effectif « Fichiers libres »)', ack && !ack.mark && !ack.danger, ack);
const convD = await page.evaluate(() => currentConvId);
await page.reload();
await boot();
await connected();
await instrument();
await page.evaluate((id) => openConversation(id, true), convD);
await page.waitForFunction(() => document.querySelectorAll('#thread .tool-ack').length >= 4, null, { timeout: 15000 });
p = await pill();
check('après rechargement : mode relu', p.text === 'Tout accepter' && p.danger, p);
const marks = await page.evaluate(() => [...document.querySelectorAll('#thread .tool-ack')].map((a) => a.classList.contains('ack-danger')));
check('après rechargement : seule l\'écriture de d.txt reste marquée', marks.filter(Boolean).length === 1, marks);
check('après rechargement : bandeau', (await bar()).shown);
await page.click('#local-danger-bar .mb-btn');
p = await pill();
check('« Revenir à Demander » : pilule neutre, bandeau retiré, record', p.text === 'Demander' && p.neutral && !(await bar()).shown
  && await page.evaluate(() => loadConversation(currentConvId).localMode === 'ask'), p);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nE. Conversation vierge');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => newConversation());
check('nouvelle conversation : « Demander »', (await pill()).text === 'Demander');
await openMenu();
await pickRow('sandboxed');
check('avant le premier message : pilule « Bac à sable »', (await pill()).text === 'Bac à sable');
await send('ÉCRIS ' + path.join(repo, 'e.txt'));
await waitCardOrIdle();
check('premier message : écriture sans question', !(await cardShown()));
await waitIdle();
check('mode enregistré à la création', await page.evaluate(() => loadConversation(currentConvId).localMode === 'sandboxed'));
const convE = await page.evaluate(() => currentConvId);
check('_meta du premier appel : sandboxed', (await lastMeta() || {}).mode === 'sandboxed', await lastMeta());
await page.evaluate(() => newConversation());
check('conversation suivante : de nouveau « Demander »', (await pill()).text === 'Demander');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nF. Agent : mode de la conversation racine');
// ════════════════════════════════════════════════════════════════════════════
// Parent : la conversation de E, désignée par son id (jamais retrouvée par son
// mode, qu'une régression de E effacerait). Appel borné : sous un mauvais
// mode, le serveur poserait une question que personne ne verrait.
const f = await page.evaluate(async ({ target, parent }) => {
  const agentId = 'cagentverify';
  const orig = loadConversation;
  window.loadConversation = (cid) => cid === agentId ? { id: agentId, parentConvId: parent, messages: [] } : orig(cid);
  try {
    const call = callRemoteTool(getMcpServer('p'), 'local__write', { path: target, content: 'x' }, undefined, null, { convId: agentId, spaceId: activeSpaceId });
    const r = await Promise.race([call, new Promise((res) => setTimeout(() => res(null), 8000))]);
    const meta = (window.__metas[window.__metas.length - 1] || {})['miaou/local'];
    if (!r) { cancelMcpQuestions(agentId); return { isError: true, text: 'question posée', meta }; }
    clearPendingToolAcks();
    return { isError: r.isError, text: r.content[0].text, meta };
  } finally {
    window.loadConversation = orig;
  }
}, { target: path.join(repo, 'f.txt'), parent: convE });
check('agent : mode de la racine envoyé, conversation de l\'agent', f.meta && f.meta.mode === 'sandboxed' && f.meta.conversation === 'cagentverify', f);
check('agent : écrit sans question', !f.isError && existsSync(path.join(repo, 'f.txt')), f);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nG. Sélecteur MCP : `local` décoché');
// ════════════════════════════════════════════════════════════════════════════
await send('bonjour', true);
await waitIdle();
await page.evaluate(() => pickComposerMcpKey('p__local'));
// Depuis AZ-2, la pilule reste sans `local` (icône seule de la bibliothèque,
// seul accès à son mode) : on attendait `!shown`, on attend la partie `local`
// retirée (texte vide), puis revenue.
let pg = await pill();
check('`local` décoché : pilule réduite à l\'icône de la bibliothèque', pg.shown && pg.text === '', pg);
await page.evaluate(() => pickComposerMcpKey('p__local'));
pg = await pill();
check('partie `local` de retour quand il est recoché', pg.shown && pg.text !== '', pg);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nH. Bascule de mode en pleine génération');
// ════════════════════════════════════════════════════════════════════════════
const h1 = path.join(repo, 'h1.txt');
const h2 = path.join(repo, 'h2.txt');
await send('bonjour', true);
await waitIdle();
await openMenu();
await pickRow('accept-edits');
await send('DEUX ' + h1 + ' ' + h2);
for (let i = 0; !stub.held; i++) {
  if (i > 150) break;
  await new Promise((r) => setTimeout(r, 100));
}
check('prémisse : modèle retenu entre les deux écritures, la première faite sans question',
  stub.held && existsSync(h1) && !(await cardShown()), { held: stub.held, h1: existsSync(h1) });
check('prémisse : la génération court toujours', await page.evaluate(() => _activeGenerations.size === 1));
await openMenu();
await pickRow('ask');
check('pilule « Demander » pendant la génération', (await pill()).text === 'Demander');
if (stub.release) stub.release();
await waitCardOrIdle();
check('seconde écriture : question posée (mode relu à l\'appel)', await cardShown());
check('seconde écriture : _meta au mode « Demander »', (await lastMeta() || {}).mode === 'ask', await lastMeta());
check('rien d\'écrit avant la réponse', !existsSync(h2));
if (await cardShown()) {
  await page.evaluate(() => [...document.querySelectorAll('#thread .mcp-question-wrap button')].find((b) => b.textContent === 'Refuser').click());
}
await waitIdle();
check('refusé : second fichier absent', !existsSync(h2));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nI. Nouvelle conversation pendant l\'ouverture d\'une autre');
// ════════════════════════════════════════════════════════════════════════════
// Fenêtre réelle : `init` rouvre sans `await` la conversation affichée au
// rechargement, et un clic sur « + » peut tomber pendant le chargement
// IndexedDB. La porte sur `loadConversationResources` tient cette fenêtre
// ouverte. Source : la conversation de E, en « Bac à sable » (désignée par
// son id).
const raceOpen = async (between) => {
  await page.evaluate(() => {
    const real = loadConversationResources;
    window.__realLCR = real;
    window.__gate = null;
    window.__openDone = false;
    window.loadConversationResources = (id) => new Promise((r) => { window.__gate = () => r(real(id)); });
  });
  await page.evaluate(() => newConversation());
  await page.evaluate((id) => { openConversation(id, false).then(() => { window.__openDone = true; }); }, convE);
  await page.waitForFunction(() => typeof window.__gate === 'function');
  await page.evaluate(() => newConversation());
  if (between) await between();
  await page.evaluate(() => window.__gate());
  await page.waitForFunction(() => window.__openDone === true);
  await page.evaluate(() => { window.loadConversationResources = window.__realLCR; });
  const screen = await page.evaluate(() => ({ id: currentConvId, thread: currentThread.length,
    title: document.getElementById('conv-title').textContent }));
  const pillText = (await pill()).text;
  await send('bonjour');
  await waitIdle();
  const born = await page.evaluate(() => { const c = loadConversation(currentConvId); return { id: c.id, localMode: c.localMode || null }; });
  return { screen, pillText, born };
};
check('prémisse : la conversation source est en « Bac à sable »',
  await page.evaluate((id) => loadConversation(id).localMode === 'sandboxed', convE));
let r = await raceOpen();
check('« + » seul : accueil vide, sans le thread ni le titre de la conversation quittée',
  r.screen.id === null && r.screen.thread === 0 && r.screen.title === '', r.screen);
check('« + » seul : pilule « Demander »', r.pillText === 'Demander', r.pillText);
check('« + » seul : la conversation née ne porte pas le mode de la quittée', r.born.id !== convE && r.born.localMode === null, r.born);
r = await raceOpen(async () => { await openMenu(); await pickRow('accept-edits'); await closeMenu(); });
check('mode choisi pendant l\'ouverture : il survit', r.pillText === 'Fichiers libres', r.pillText);
check('mode choisi pendant l\'ouverture : enregistré à la création', r.born.localMode === 'accept-edits', r.born);

const realErrors = consoleErrors.filter((t) => !/status of 400/.test(t));
check('aucune erreur console hors 400 du protocole', realErrors.length === 0, realErrors);
// Tours d'appel servis : B, C (deux), D (deux), E, H (deux) ; F appelle directement.
check('stub sollicité', stub.toolTurns === 8, stub.toolTurns);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s)` : '\nOK — tout passe');
process.exit(failures.length ? 1 : 0);
