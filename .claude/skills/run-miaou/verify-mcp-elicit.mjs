#!/usr/bin/env node
// Questions d'un serveur MCP en cours d'appel (élicitation, révision 2026-07-28),
// de bout en bout : modèle stubé, VRAI proxy de miaou-mcp-servers lancé par ce
// script, VRAI serveur `local` sur un dépôt jetable, MIAOU servi par le proxy
// sous /app/ (le serveur `local` refuse MIAOU en file://).
//
//   A. Approbation : carte au bas du fil, aucun bouton focalisé, voile posé ;
//      un message tapé pendant la question part en interjection et la carte
//      reste ; « Autoriser cette fois » écrit le fichier, ack « autorisé une fois ».
//   B. Refus : fichier absent, ack « refusé » (classe refused), le modèle lit le refus.
//   C. Stop pendant la question : rien d'écrit, ack « question abandonnée », voile levé.
//   D. Rejeu refusé (requestState altéré une fois, comme après expiration) :
//      la carte revient avec la mention d'expiration, la réponse aboutit.
//   E. Conversation quittée : carte retirée, toast et pastille `asking` ; au
//      retour la carte est repeinte, le toast levé.
//   F. Formulaire générique (question fabriquée en page) : champ requis nommé
//      au refus, puis envoi du contenu typé.
//   G. Agent : l'élicitation n'est pas déclarée, le texte dédié revient, rien d'écrit.
//
// Prérequis : le dépôt miaou-mcp-servers à côté de celui-ci (ou
// MIAOU_MCP_SERVERS=<chemin>), uv. Port du proxy : VERIFY_PROXY_PORT (18822).
// Usage : node verify-mcp-elicit.mjs [--headed]
import { launchIsolated } from './stub-backend.js';
import { pairedKeys } from './local-pairing.js';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const serversRepo = process.env.MIAOU_MCP_SERVERS || path.resolve(repoRoot, '../miaou-mcp-servers');
const PORT = Number(process.env.VERIFY_PROXY_PORT || 18822);
const BASE = `http://127.0.0.1:${PORT}`;
const headed = process.argv.includes('--headed');

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined && !cond ? '  → ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

// ── Proxy jetable : dépôt git et config sous un dossier temporaire ──────────
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'verify-elicit-')));
const root = path.join(tmp, 'root');
execFileSync('git', ['init', '-q', root]);
writeFileSync(path.join(root, 'README.md'), '# Atelier\n');
writeFileSync(path.join(tmp, 'test.jsonc'), JSON.stringify({
  port: PORT,
  miaou_dist: path.join(repoRoot, 'dist'),
  self_update: false,
  mcpServers: {
    weather: { disabled: true },
    web: { disabled: true },
    local: { disabled: false, config: { roots: [{ path: root }] } },
  },
}));
const proxy = spawn('uv', ['run', 'mcp_proxy', '--config', 'config.defaults.jsonc', '--config', path.join(tmp, 'test.jsonc')],
  { cwd: serversRepo, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let proxyLog = '';
proxy.stdout.on('data', (d) => { proxyLog += d; });
proxy.stderr.on('data', (d) => { proxyLog += d; });
const stopProxy = () => { try { process.kill(-proxy.pid, 'SIGTERM'); } catch { /* déjà parti */ } };
process.on('exit', () => { stopProxy(); rmSync(tmp, { recursive: true, force: true }); });

for (let i = 0; ; i++) {
  try { const r = await fetch(BASE + '/app/'); if (r.ok) break; } catch { /* pas encore */ }
  if (i > 120) { console.error('Le proxy de test ne répond pas sur ' + BASE + '\n' + proxyLog); process.exit(2); }
  await new Promise((r) => setTimeout(r, 250));
}

const fileIn = (name) => path.join(root, name);

// ── Navigateur ──────────────────────────────────────────────────────────────
const browser = await launchIsolated({ headless: !headed }, { serve: false });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

// Modèle stubé. Le tour d'appel se reconnaît au CONTENU : un message user
// « ÉCRIS <fichier> » et pas encore de role:'tool' (titrage et résumé passent
// aussi par ici, sans stream).
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const stub = { toolTurns: 0, toolResults: [] };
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
  const toolMsg = msgs.find((m) => m && m.role === 'tool');
  const userText = msgs.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n');
  const target = (userText.match(/ÉCRIS (\S+)/) || [])[1];
  let out;
  if (!toolMsg && target) {
    stub.toolTurns++;
    const args = JSON.stringify({ path: fileIn(target), content: 'contenu ' + target + '\n' });
    out = sse({ choices: [{ delta: { role: 'assistant', content: '' } }] })
      + sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c' + stub.toolTurns, type: 'function',
          function: { name: 'p__local__write', arguments: '' } }] } }] })
      + sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args } }] } }] })
      + sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
      + 'data: [DONE]\n\n';
  } else {
    if (toolMsg) stub.toolResults.push(String(toolMsg.content));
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
await page.goto(BASE + '/app/');
await boot();
// Le proxy de test comme seul serveur MCP, posé APRÈS le premier chargement
// (le stub commun vide la liste au premier chargement seulement), puis reload.
// Appairé d'emblée (A1) : le parcours du code est couvert par verify-mcp-local-pairing.mjs.
const localKeys = await pairedKeys(BASE, () => proxyLog);
await page.evaluate(({ url, keys }) => {
  localStorage.setItem('miaou-mcp-servers', JSON.stringify([{ name: 'p', url, enabled: true }]));
  localStorage.setItem('miaou-mcp-local-keys', JSON.stringify(keys));
}, { url: BASE + '/mcp', keys: localKeys });
await page.reload();
await boot();
await page.waitForFunction(() => _remoteStatus.p && _remoteStatus.p.state === 'ok', null, { timeout: 20000 });
check('prémisse : proxy connecté en ère moderne, p__local__write listé',
  await page.evaluate(() => _remoteStatus.p.era === 'modern' && (_remoteTools.p || []).some((t) => t.name === 'p__local__write')));

// `local` exige la lecture de sa skill MCP avant tout appel : hors sujet ici,
// la garde est levée (après chaque chargement de la page).
const liftSkillGate = () => page.evaluate(() => { window.mcpRemoteSkillGateRefusal = () => null; });
await liftSkillGate();

const send = async (text) => {
  await page.evaluate(() => newConversation());
  await page.fill('#composer-text', text);
  await page.click('#send-btn');
};
const waitCard = async () => {
  try {
    await page.waitForFunction(() => !!document.querySelector('#thread .mcp-question-wrap'), null, { timeout: 15000 });
  } catch (e) {
    console.log('DBG stub', JSON.stringify(stub), await page.evaluate(() => JSON.stringify({
      sending, acks: [...document.querySelectorAll('#thread .tool-ack')].map((a) => a.textContent),
      last: (currentThread[currentThread.length - 1] || {}) })));
    throw e;
  }
};
const waitIdle = () => page.waitForFunction(() => sending === false && _activeGenerations.size === 0, null, { timeout: 15000 });
const lastAck = () => page.evaluate(() => {
  const a = [...document.querySelectorAll('#thread .tool-ack')].pop();
  return a ? { text: a.textContent, refused: !!a.querySelector('.ack-approval.refused'), error: a.classList.contains('ack-error') } : null;
});
const clickCardButton = (label) => page.evaluate((l) => {
  const b = [...document.querySelectorAll('#thread .mcp-question-wrap button')].find((x) => x.textContent === l);
  if (!b) return false;
  b.click();
  return true;
}, label);
const overlayOn = () => page.evaluate(() => document.getElementById('confirm-backdrop').classList.contains('show'));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nA. Approbation, interjection pendant la question');
// ════════════════════════════════════════════════════════════════════════════
await send('ÉCRIS a.txt');
await waitCard();
const cardA = await page.evaluate(() => {
  const w = document.querySelector('#thread .mcp-question-wrap');
  return {
    buttons: [...w.querySelectorAll('button')].map((b) => b.textContent),
    focusInside: w.contains(document.activeElement),
    path: w.querySelector('.lq-path') ? w.querySelector('.lq-path').textContent : '',
    title: w.querySelector('.mcp-q-title').textContent,
    chip: w.querySelector('.mcp-q-chip').textContent,
    last: document.getElementById('thread').lastElementChild === w,
  };
});
check('carte : boutons once/refuse seulement', JSON.stringify(cardA.buttons) === JSON.stringify(['Autoriser cette fois', 'Refuser']), cardA.buttons);
check('carte : aucun bouton n\'a le focus', !cardA.focusInside);
// Depuis AY-2c, une question de `local` porte sa carte riche (le message du
// serveur n'en est plus que le repli, verify-mcp-local-card.mjs) : chemin et
// upstream se lisent sur elle.
check('carte : chemin absolu du fichier', cardA.path === fileIn('a.txt'), cardA.path);
check('carte : posée par l\'upstream local, au bas du fil', cardA.title === 'Créer un fichier' && cardA.chip.startsWith('local · ') && cardA.last, cardA);
check('voile posé pendant la question', await overlayOn());
check('rien d\'écrit avant la réponse', !existsSync(fileIn('a.txt')));
await page.focus('#composer-text');
await page.keyboard.type('Pense aussi au changelog.');
await page.keyboard.press('Enter');
await page.waitForFunction(() => interjectionsFor(currentConvId).length === 1, null, { timeout: 5000 });
check('message tapé pendant la question : interjection en file, carte toujours là',
  await page.evaluate(() => !!document.querySelector('#thread .mcp-question-wrap')));
check('clic « Autoriser cette fois »', await clickCardButton('Autoriser cette fois'));
await waitIdle();
check('fichier écrit après l\'autorisation', existsSync(fileIn('a.txt')) && readFileSync(fileIn('a.txt'), 'utf-8') === 'contenu a.txt\n');
const ackA = await lastAck();
check('ack : « autorisé une fois », sans erreur', !!ackA && ackA.text.includes('autorisé une fois') && !ackA.error, ackA);
check('carte retirée, voile levé', !(await page.evaluate(() => !!document.querySelector('.mcp-question-wrap'))) && !(await overlayOn()));
check('approval persisté sur l\'entrée du fil', await page.evaluate(() =>
  currentThread.some((m) => m.role === 'tool-ack' && m.approval === 'once')));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nB. Refus');
// ════════════════════════════════════════════════════════════════════════════
const resultsBefore = stub.toolResults.length;
await send('ÉCRIS b.txt');
await waitCard();
check('clic « Refuser »', await clickCardButton('Refuser'));
await waitIdle();
check('fichier absent après le refus', !existsSync(fileIn('b.txt')));
const ackB = await lastAck();
check('ack : « refusé » en rouge doux', !!ackB && ackB.text.includes('refusé') && ackB.refused, ackB);
check('le modèle lit le refus du serveur', stub.toolResults.slice(resultsBefore).some((t) => t.includes('Refusé')), stub.toolResults.slice(resultsBefore));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nC. Stop pendant la question');
// ════════════════════════════════════════════════════════════════════════════
await send('ÉCRIS c.txt');
await waitCard();
await page.click('#send-btn');   // bouton en mode stop
await waitIdle();
check('rien d\'écrit après le Stop', !existsSync(fileIn('c.txt')));
const ackC = await lastAck();
check('ack : « question abandonnée », en erreur', !!ackC && ackC.text.includes('question abandonnée') && ackC.error, ackC);
check('carte retirée et voile levé après le Stop',
  !(await page.evaluate(() => !!document.querySelector('.mcp-question-wrap'))) && !(await overlayOn()));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nD. Rejeu refusé (state altéré une fois) : question reposée');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => {
  const orig = mcpReplayParams;
  window.__replays = 0;
  window.mcpReplayParams = function (base, responses, state) {
    window.__replays++;
    return orig(base, responses, window.__replays === 1 ? state + 'x' : state);
  };
});
await send('ÉCRIS d.txt');
await waitCard();
check('première carte sans mention d\'expiration', !(await page.evaluate(() => !!document.querySelector('.mcp-q-expired'))));
await clickCardButton('Autoriser cette fois');
await page.waitForFunction(() => !!document.querySelector('#thread .mcp-question-wrap .mcp-q-expired'), null, { timeout: 15000 });
check('question reposée avec la mention d\'expiration, rien d\'écrit entre-temps', !existsSync(fileIn('d.txt')));
await clickCardButton('Autoriser cette fois');
await waitIdle();
check('fichier écrit après la seconde réponse', existsSync(fileIn('d.txt')));
check('deux rejeux exactement', (await page.evaluate(() => window.__replays)) === 2, await page.evaluate(() => window.__replays));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nE. Conversation quittée puis rouverte');
// ════════════════════════════════════════════════════════════════════════════
await page.reload();   // retire le patch de D : une fonction globale remplacée ne se restaure pas
await boot();
await page.waitForFunction(() => _remoteStatus.p && _remoteStatus.p.state === 'ok', null, { timeout: 20000 });
await liftSkillGate();
await send('ÉCRIS e.txt');
await waitCard();
const convE = await page.evaluate(() => currentConvId);
await page.evaluate(() => newConversation());
await page.waitForFunction((id) => !!document.querySelector('.toast[data-key="mcp-question:' + id + '"]'), convE, { timeout: 5000 });
check('carte retirée de l\'écran, voile levé',
  !(await page.evaluate(() => !!document.querySelector('.mcp-question-wrap'))) && !(await overlayOn()));
const dot = await page.evaluate((id) => {
  // La ligne ne porte pas son id : on la retrouve par sa case de sélection.
  const box = document.querySelector('#conv-list .conv-select[onclick*="' + id + '"]') || document.querySelector('.conv .conv-select[onclick*="' + id + '"]');
  const row = box && box.closest('.conv');
  const d = row && row.querySelector('.activity-dot');
  return d ? { asking: d.classList.contains('asking'), hidden: d.hidden, w: getComputedStyle(d).width } : null;
}, convE);
check('pastille « asking » (7 px) sur la conversation qui attend', !!dot && dot.asking && !dot.hidden && dot.w === '7px', dot);
check('convBadgeState : asking', (await page.evaluate((id) => convBadgeState(id), convE)) === 'asking');
await page.evaluate((id) => openConversation(id, true), convE);
await waitCard();
check('au retour : carte repeinte, voile posé, toast levé', (await overlayOn())
  && !(await page.evaluate((id) => _toastLive.has('mcp-question:' + id), convE)));
await clickCardButton('Refuser');
await waitIdle();
check('pastille levée après la réponse', (await page.evaluate((id) => convBadgeState(id), convE)) !== 'asking');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nF. Formulaire générique');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => {
  const form = normalizeElicitationForm({ mode: 'form', message: 'Le ticket existe en double. Lequel garder ?', requestedSchema: {
    type: 'object', required: ['ticket'], properties: {
      ticket: { type: 'string', title: 'Ticket à garder', oneOf: [{ const: 'T-1', title: 'T-1 (ouvert)' }, { const: 'T-2', title: 'T-2 (fermé)' }] },
      note: { type: 'string', title: 'Commentaire' },
      n: { type: 'integer', title: 'Priorité' },
    } } });
  window.__generic = null;
  askMcpQuestion(currentConvId, { serverName: 'tickets', toolName: 'merge', asker: 'tickets', form, expired: false })
    .then((a) => { window.__generic = a; });
});
await waitCard();
const formF = await page.evaluate(() => ({
  radios: document.querySelectorAll('.mcp-question .mcp-q-radios input[type=radio]').length,
  texts: document.querySelectorAll('.mcp-question .mcp-q-field input').length,
  buttons: [...document.querySelectorAll('.mcp-question button')].map((b) => b.textContent),
}));
check('formulaire : 2 radios, 2 champs, Envoyer / Refuser', formF.radios === 2 && formF.texts === 2
  && JSON.stringify(formF.buttons) === JSON.stringify(['Envoyer', 'Refuser']), formF);
await clickCardButton('Envoyer');
const errF = await page.evaluate(() => { const e = document.querySelector('.mcp-question .mcp-q-error'); return e && !e.hidden ? e.textContent : null; });
check('envoi sans le champ requis : refusé, champ nommé, rien envoyé', !!errF && errF.includes('Ticket à garder')
  && (await page.evaluate(() => window.__generic === null)), errF);
await page.evaluate(() => {
  document.querySelector('.mcp-question .mcp-q-radios input[value="T-2"]').checked = true;
  const [note, n] = document.querySelectorAll('.mcp-question .mcp-q-field input');
  note.value = 'fusion'; n.value = '3';
});
await clickCardButton('Envoyer');
await page.waitForFunction(() => window.__generic !== null, null, { timeout: 5000 });
const answerF = await page.evaluate(() => window.__generic);
check('réponse envoyée, contenu typé', JSON.stringify(answerF) === JSON.stringify({ action: 'accept', content: { ticket: 'T-2', note: 'fusion', n: 3 } }), answerF);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nG. Appel depuis un agent');
// ════════════════════════════════════════════════════════════════════════════
const g = await page.evaluate(async (target) => {
  const id = currentConvId;
  const orig = loadConversation;
  window.loadConversation = (cid) => { const c = orig(cid); return cid === id && c ? Object.assign({}, c, { parentConvId: 'parent-x' }) : c; };
  try {
    const caps = mcpToolCallCapabilities({ convId: id, spaceId: activeSpaceId });
    const r = await callRemoteTool(getMcpServer('p'), 'local__write', { path: target, content: 'x' }, undefined, null, { convId: id, spaceId: activeSpaceId });
    clearPendingToolAcks();
    return { caps, isError: r.isError, text: r.content[0].text, card: !!document.querySelector('.mcp-question-wrap') };
  } finally {
    window.loadConversation = orig;
  }
}, fileIn('g.txt'));
check('agent : aucune capacité déclarée', JSON.stringify(g.caps) === '{}', g.caps);
check('agent : refus au texte dédié, sans carte, rien d\'écrit', g.isError && g.text.includes('qu\'un agent ne peut pas obtenir')
  && !g.card && !existsSync(fileIn('g.txt')), g);

// Les refus du proxy (-32021 de G, -32602 de D) arrivent en HTTP 400 : Chromium
// journalise la ressource en échec, c'est le protocole et non une erreur de page.
const realErrors = consoleErrors.filter((t) => !/status of 400/.test(t));
check('aucune erreur console hors 400 du protocole', realErrors.length === 0, realErrors);
check('stub sollicité', stub.toolTurns >= 5, stub.toolTurns);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s)` : '\nOK — tout passe');
process.exit(failures.length ? 1 : 0);
