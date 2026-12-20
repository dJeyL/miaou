#!/usr/bin/env node
// Commandes confinées et accès réseau d'un serveur `local` (mcp-local.js,
// mcp-local-card.js, mcp-local-restore.js ; lots AY-3b et AY-3c), de bout en
// bout : modèle stubé, VRAI proxy de miaou-mcp-servers lancé par ce script,
// VRAI serveur `local` à famille `shell` (bac à sable du système : macOS ou
// Linux) sur deux racines jetables, MIAOU servi par le proxy sous /app/.
//
//   A. Carte d'une commande (« Demander ») : titre, commande en chasse fixe,
//      dossier, bac à sable et réseau coupé, écriture, portée de « défaire »,
//      trois choix, « Toujours » qui dit la commande exacte. « Toujours » :
//      accord {tool: bash, command, cwd} sans réseau au record ; ack « code 0 »
//      et « défaire » ; la même commande repasse ensuite sans question.
//   B. Pilule : section « Commandes » (bac à sable du poste), interrupteur
//      réseau coupé, accord de commande lisible, descriptions de mode qui
//      parlent des commandes.
//   C. Réseau : la ligne ouvre une modale (focus « Annuler », Échap n'ouvre
//      rien), « Ouvrir le réseau » → `network: "open"` dans le `_meta`, bandeau
//      ambre, globe dans la pilule. L'accord donné réseau coupé repose la
//      question réseau ouvert ; la carte dit « réseau ouvert » en ambre, et
//      « Toujours » le dit ; l'accord passe réseau ouvert (un seul) et porte un
//      globe. « Couper » referme sans modale.
//   D. Verrous : « Lecture seule » (décoché, figé, sans globe ni bandeau),
//      « Tout accepter » (coché, figé, un seul bandeau, le rouge, complété), et
//      la valeur choisie qui revient en « Demander ». Modale de « Tout
//      accepter » : commandes, hooks confinés.
//   E. Hors dépôt, avertissements : racine sans git → « Défaire impossible »,
//      liste « À savoir » (sudo).
//   F. Accord par préfixe (E13) : pas de lien « élargir… » sur une commande
//      composée ; sur une commande simple, lien au bout de la ligne de
//      « Toujours », mots en boutons (lanceur `env` grisé, tous allumés =
//      exact, focus sur le premier mot actif), coupe sur un mot = portée et
//      encadré ambre, « revenir à la commande exacte » remet l'exact. Accord
//      {tool: bash, prefix, cwd} au record, marqué « préfixe » dans la
//      pilule ; même préfixe ensuite sans question, autre mot ou commande
//      composée : question (jugé par le vrai serveur).
//   G. Marques d'ack (« Bac à sable ») : code non nul en rouge doux, « dépôt
//      défait » (dépôt « bare » créé par la commande ; sous macOS, construit
//      dans le dossier de travail puis déplacé), dépliable sur son chemin ;
//      sous macOS, « bloqué » sur une lecture refusée (journal du système, non
//      exhaustif : sauté si le poste n'a pas de ~/.ssh) ; marques gardées au
//      rechargement.
//
// Prérequis : miaou-mcp-servers à côté (ou MIAOU_MCP_SERVERS=<chemin>), uv,
// macOS ou Linux (bac à sable). Port : VERIFY_PROXY_PORT (18827).
// Usage : node verify-mcp-local-shell.mjs [--headed]
import { launchIsolated } from './stub-backend.js';
import { pairedKeys } from './local-pairing.js';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const serversRepo = process.env.MIAOU_MCP_SERVERS || path.resolve(repoRoot, '../miaou-mcp-servers');
const PORT = Number(process.env.VERIFY_PROXY_PORT || 18827);
const BASE = `http://127.0.0.1:${PORT}`;
const headed = process.argv.includes('--headed');
const IS_MAC = process.platform === 'darwin';
const KIND_LABEL = IS_MAC ? 'macOS (Seatbelt)' : 'Linux (Landlock)';
const NB = ' ';

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined && !cond ? '  → ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

// ── Racines jetables : un dépôt (plafond « Tout accepter ») et un dossier
//    sans git plafonné à « Demander » ───────────────────────────────────────
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'verify-local-shell-')));
const repo = path.join(tmp, 'atelier');
const notes = path.join(tmp, 'notes');
const gitEnv = Object.assign({}, process.env,
  { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.org' });
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { env: gitEnv }).toString();
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
writeFileSync(path.join(repo, 'a.txt'), 'a\n');
git('add', '-A');
git('commit', '-q', '-m', 'Premier');
mkdirSync(notes);
writeFileSync(path.join(notes, 'n.md'), '# Notes\n');
writeFileSync(path.join(tmp, 'test.jsonc'), JSON.stringify({
  port: PORT,
  miaou_dist: path.join(repoRoot, 'dist'),
  self_update: false,
  mcpServers: {
    weather: { disabled: true },
    web: { disabled: true },
    local: { disabled: false, config: { families: { shell: true },
      roots: [{ path: repo, ceiling: 'unrestricted' }, { path: notes, ceiling: 'ask' }] } },
  },
}));
const proxy = spawn('uv', ['run', 'mcp_proxy', '--config', 'config.defaults.jsonc', '--config', path.join(tmp, 'test.jsonc')],
  { cwd: serversRepo, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    // État du serveur (dossiers de travail, instantanés) hors du clone de
    // l'utilisateur : rien d'une exécution ne survit au script.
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

// Modèle stubé, aiguillé sur le CONTENU du dernier message user :
// « APPELLE <outil> <arguments JSON> » → p__local__<outil> ; après le résultat
// (un role:'tool' après ce message) → « Fait. ».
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
  const lastUser = String((msgs[lastU] || {}).content || '');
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

// `_meta["miaou/local"]` de chaque `tools/call` envoyé au proxy, relevé en route.
const sentMeta = [];
await page.route(BASE + '/mcp', async (route) => {
  const req = route.request();
  if (req.method() === 'POST') {
    try {
      const o = JSON.parse(req.postData() || '{}');
      if (o.method === 'tools/call') sentMeta.push(((o.params || {})._meta || {})['miaou/local'] || null);
    } catch { /* lot ou corps illisible */ }
  }
  await route.continue();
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
check('prémisse : famille shell active, bac à sable disponible', premise.shell === true && premise.sandbox.available === true, premise);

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
  const wrap = document.querySelector('#thread .mcp-question-wrap');
  if (!wrap) return null;
  const card = wrap.querySelector('.mcp-question');
  const t = (sel) => { const e = card.querySelector(sel); return e ? e.textContent : null; };
  const net = card.querySelector('.lq-net-on');
  const color = (v) => { const d = document.createElement('div'); d.style.color = v; document.body.appendChild(d);
    const c = getComputedStyle(d).color; d.remove(); return c; };
  const cmd = card.querySelector('.lq-cmd');
  return {
    rich: card.classList.contains('local-question'),
    title: t('.mcp-q-title'), chip: t('.mcp-q-chip'),
    cmd: cmd ? cmd.textContent : null,
    cmdMono: cmd ? getComputedStyle(cmd).fontFamily === getComputedStyle(document.documentElement).getPropertyValue('--mono').trim()
      || /mono/i.test(getComputedStyle(cmd).fontFamily) : false,
    cmdLigatures: cmd ? getComputedStyle(cmd).fontVariantLigatures : null,
    kv: [...card.querySelectorAll(':scope > .lq-kv dt')].map((d) => d.textContent + '=' + d.nextElementSibling.textContent),
    netOn: net ? net.textContent : null,
    netColor: net ? getComputedStyle(net).color : null,
    warningColor: color('var(--callout-warning)'),
    hints: [...card.querySelectorAll('.lq-hints li')].map((l) => l.textContent),
    hintsTitle: t('.lq-hints-title'),
    scope: t('.lq-scope'), scopeNone: !!card.querySelector('.lq-scope.lq-scope-none'),
    warns: [...card.querySelectorAll('.lq-warn')].map((w) => w.textContent),
    tech: t('.lq-tech summary'),
    buttons: [...card.querySelectorAll('.mcp-q-actions button')].map((b) => b.textContent),
    why: t('.mcp-q-why'),
  };
});
const choose = async (label) => {
  await page.evaluate((l) => [...document.querySelectorAll('#thread .mcp-question-wrap button')].find((b) => b.textContent === l).click(), label);
  await waitIdle();
};
const lastAck = () => page.evaluate(() => {
  const a = [...document.querySelectorAll('#thread .tool-ack')].pop();
  if (!a) return null;
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  const exit = a.querySelector(':scope > .ack-local-exit');
  return {
    exit: exit ? exit.textContent : null,
    exitError: !!exit && exit.classList.contains('is-error'),
    exitColor: exit ? getComputedStyle(exit).color : null,
    tags: [...a.querySelectorAll(':scope > .ack-local-blocked-tag')].filter(vis).map((b) => b.textContent),
    undo: [...a.querySelectorAll(':scope > .ack-local-restore')].filter(vis).map((b) => b.textContent),
  };
});
const grants = () => page.evaluate(() => (loadConversation(currentConvId) || {}).localGrants || null);
const menu = () => page.evaluate(() => {
  const m = document.getElementById('composer-local-menu');
  const row = m.querySelector('.local-net-row');
  const input = row ? row.querySelector('input') : null;
  return {
    shown: m.classList.contains('show'),
    secs: [...m.querySelectorAll('.local-sec')].map((s) => s.textContent),
    net: row ? { checked: input.checked, disabled: input.disabled, locked: row.classList.contains('local-locked'),
      desc: row.querySelector('.local-mode-desc').textContent, why: (row.querySelector('.local-why') || {}).textContent || null } : null,
    shell: [...m.querySelectorAll('.local-shell span')].map((s) => s.textContent),
    grants: [...m.querySelectorAll('.local-grant')].map((g) => ({ label: g.querySelector('.local-grant-label').textContent,
      globe: !!g.querySelector('.local-grant-net'), tip: g.querySelector('.local-grant-label').getAttribute('data-tip') })),
    // `:not(.lib-mode)` : depuis AZ-2 les modes de la bibliothèque précèdent.
    descs: [...m.querySelectorAll('.local-mode:not(.lib-mode) .local-mode-desc')].map((d) => d.textContent),
  };
});
const openMenu = async () => {
  await page.evaluate(() => { const m = document.getElementById('composer-local-menu'); if (!m.classList.contains('show')) toggleComposerLocalMenu(); });
  return menu();
};
const closeMenu = () => page.evaluate(() => document.getElementById('composer-local-menu').classList.remove('show'));
const surfaces = () => page.evaluate(() => {
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  const btn = document.getElementById('composer-local-btn');
  return {
    netBar: vis(document.getElementById('local-net-bar')),
    dangerBar: vis(document.getElementById('local-danger-bar')),
    dangerText: (document.querySelector('#local-danger-bar .local-bar-txt') || {}).textContent || '',
    pillNet: vis(btn.querySelector('.local-net-mark')),
    pill: btn.textContent,
  };
});

// ════════════════════════════════════════════════════════════════════════════
console.log('\nA. Carte d\'une commande');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => newConversation());
await setLocal({ mode: 'ask', grants: [], network: false });
const CMD = 'echo bonjour > sortie.txt';
let c = await send('bash', { command: CMD, cwd: repo });
check('carte riche, titre « Lancer une commande », chip au mode effectif',
  c && c.rich && c.title === 'Lancer une commande' && c.chip === 'local · mode Demander', c && [c.rich, c.title, c.chip]);
check('commande en entier, chasse fixe, sans ligatures', c && c.cmd === CMD && c.cmdMono && c.cmdLigatures === 'none', c && [c.cmd, c.cmdLigatures]);
check('dossier, bac à sable et réseau coupé, écriture', c && JSON.stringify(c.kv) === JSON.stringify(['Dossier=' + repo,
  'Bac à sable=' + KIND_LABEL + ' · réseau coupé', 'Écriture=racines et dossier de travail de la conversation']), c && c.kv);
check('pas d\'ambre réseau coupé', c && c.netOn === null, c && c.netOn);
check('portée de « défaire » : le dépôt', c && !c.scopeNone && c.scope === 'Défaire possible ensuite' + NB + ': dépôt ' + repo + ' seulement' + NB + '; ailleurs, rien de récupérable.', c && c.scope);
check('trois choix', c && JSON.stringify(c.buttons) === '["Autoriser cette fois","Toujours dans cette conversation","Refuser"]', c && c.buttons);
check('« Toujours » : la commande exacte, sans mot du réseau', c && /cette commande exacte, dans ce dossier/.test(c.why || '') && !/réseau/.test(c.why || ''), c && c.why);
check('détail technique : commande', c && c.tech === 'Détail technique (commande)', c && c.tech);
await choose('Toujours dans cette conversation');
check('accord au record : commande et dossier exacts, sans réseau',
  JSON.stringify(await grants()) === JSON.stringify([{ tool: 'bash', command: CMD, cwd: repo }]), await grants());
check('commande exécutée', existsSync(path.join(repo, 'sortie.txt')) && readFileSync(path.join(repo, 'sortie.txt'), 'utf8') === 'bonjour\n');
let a = await lastAck();
check('ack : « code 0 », neutre, « défaire », aucune marque « bloqué »', a && a.exit === 'code 0' && !a.exitError
  && JSON.stringify(a.undo) === '["défaire"]' && a.tags.length === 0, a);
check('rejeu : l\'accord est dans le _meta', JSON.stringify((sentMeta[sentMeta.length - 1] || {}).grants || null)
  === JSON.stringify([{ tool: 'bash', command: CMD, cwd: repo }]), sentMeta[sentMeta.length - 1]);
c = await send('bash', { command: CMD, cwd: repo });
await waitIdle();
check('même commande ensuite : sans question (accord)', c === null && (await lastAck()).exit === 'code 0', c);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nB. Pilule');
// ════════════════════════════════════════════════════════════════════════════
let mn = await openMenu();
// Depuis AZ-2, le panneau ouvre sur la section de la bibliothèque, et celle des
// modes de `local` s'appelle « Fichiers de l'ordinateur » (était « Mode de cette
// conversation »).
check('sections : bibliothèque, modes, réseau, commandes, racines, accords', JSON.stringify(mn.secs) === JSON.stringify(['Bibliothèque de l’Espace', 'Fichiers de l’ordinateur',
  'Accès réseau des commandes', 'Commandes', 'Racines', 'Accords «' + NB + 'toujours' + NB + '»']), mn.secs);
check('interrupteur réseau coupé, libre', mn.net && !mn.net.checked && !mn.net.disabled && !mn.net.locked
  && mn.net.desc === 'Coupé' + NB + ': les commandes ne joignent aucun serveur.', mn.net);
check('bac à sable du poste', mn.shell[0] === 'Bac à sable ' + KIND_LABEL
  && (IS_MAC ? /signalés sur les commandes/.test(mn.shell[1]) : /non signalés par ce système/.test(mn.shell[1])), mn.shell);
check('accord de commande lisible, entier au survol, sans globe', mn.grants.length === 1
  && mn.grants[0].label === 'Commande «' + NB + CMD + NB + '» dans ' + repo && !mn.grants[0].globe
  && mn.grants[0].tip === mn.grants[0].label, mn.grants);
check('descriptions des modes : les commandes', mn.descs.length === 5 && mn.descs.every((d) => /commande/.test(d)), mn.descs);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nC. Réseau');
// ════════════════════════════════════════════════════════════════════════════
const rowDown = () => page.evaluate(() => document.querySelector('#composer-local-menu .local-net-row')
  .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
const dialog = () => page.evaluate(() => {
  const d = document.getElementById('local-net-dialog');
  return { open: d.open, focus: document.activeElement && document.activeElement.id };
});
await rowDown();
let d = await dialog();
check('la ligne ouvre la modale, focus sur « Annuler », menu fermé', d.open && d.focus === 'local-net-cancel' && !(await menu()).shown, d);
// Échap sur une infobulle visible ne ferme qu'elle (tooltips.js, en capture) :
// le pointeur restait sur le bouton d'envoi après `page.click`, et sa bulle
// consommait l'Échap environ une fois sur dix. Corrigé dans l'appli (une bulle
// derrière une modale ne s'affiche plus et ne retient plus Échap,
// verify-tooltips.mjs) ; pointeur écarté quand même : ce scénario teste la
// modale, pas les bulles.
await page.mouse.move(2, 2);
await page.evaluate(() => hideTip());
await page.waitForFunction(() => !tipIsVisible(), null, { timeout: 3000 });
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.getElementById('local-net-dialog').open, null, { timeout: 3000 }).catch(() => {});
d = await dialog();
check('Échap : modale fermée, rien d\'ouvert', !d.open && (await page.evaluate(() => localStateOnScreen().network)) === false
  && !(await surfaces()).netBar, d);
await openMenu();
await rowDown();
await page.evaluate(() => document.querySelector('#local-net-dialog .local-net-btn').click());
let sf = await surfaces();
check('« Ouvrir le réseau » : état, bandeau ambre, globe dans la pilule', (await page.evaluate(() => localStateOnScreen().network)) === true
  && sf.netBar && sf.pillNet && !sf.dangerBar, sf);
check('gardé au record', (await page.evaluate(() => loadConversation(currentConvId).localNetwork)) === true);
c = await send('bash', { command: CMD, cwd: repo });
check('_meta : network "open"', (sentMeta[sentMeta.length - 1] || {}).network === 'open', sentMeta[sentMeta.length - 1]);
check('accord donné réseau coupé : la question revient réseau ouvert', !!c, c);
check('carte : « réseau ouvert » en ambre', c && c.netOn === 'réseau ouvert' && c.netColor === c.warningColor
  && c.kv[1] === 'Bac à sable=' + KIND_LABEL + ' · réseau ouvert', c && [c.netOn, c.netColor, c.warningColor, c.kv]);
check('« Toujours » dit le réseau ouvert', c && /réseau ouvert \(l’accord vaut aussi réseau coupé\)/.test(c.why || ''), c && c.why);
await choose('Toujours dans cette conversation');
check('un seul accord, passé réseau ouvert', JSON.stringify(await grants())
  === JSON.stringify([{ tool: 'bash', command: CMD, cwd: repo, network: 'open' }]), await grants());
mn = await openMenu();
check('pilule : l\'accord porte un globe ; interrupteur ouvert', mn.grants.length === 1 && mn.grants[0].globe
  && mn.net.checked && mn.net.desc === 'Ouvert' + NB + ': téléchargements et envois possibles.', mn);
await closeMenu();
await page.evaluate(() => document.querySelector('#local-net-bar .mb-btn').click());
sf = await surfaces();
check('« Couper » : coupé sans modale, bandeau et globe retirés', !(await page.evaluate(() => localStateOnScreen().network))
  && !sf.netBar && !sf.pillNet && !(await dialog()).open, sf);
c = await send('bash', { command: CMD, cwd: repo });
await waitIdle();
check('accord réseau ouvert : vaut aussi réseau coupé (sans question)', c === null, c);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nD. Verrous');
// ════════════════════════════════════════════════════════════════════════════
await setLocal({ mode: 'read-only', grants: [], network: true });
mn = await openMenu();
sf = await surfaces();
check('« Lecture seule » : décoché, figé, raison', mn.net.locked && mn.net.disabled && !mn.net.checked
  && mn.net.why === 'Jamais en «' + NB + 'Lecture seule' + NB + '».', mn.net);
check('« Lecture seule » : ni globe ni bandeau', !sf.pillNet && !sf.netBar, sf);
await closeMenu();
await setLocal({ mode: 'unrestricted', grants: [], network: true });
mn = await openMenu();
sf = await surfaces();
check('« Tout accepter » : coché, figé, compris', mn.net.locked && mn.net.disabled && mn.net.checked
  && mn.net.why === 'Compris dans «' + NB + 'Tout accepter' + NB + '».', mn.net);
check('« Tout accepter » : un seul bandeau, le rouge, qui dit commandes et réseau', sf.dangerBar && !sf.netBar
  && /lance des commandes sans demander/.test(sf.dangerText) && /, réseau ouvert\.$/.test(sf.dangerText.trim()), sf);
await closeMenu();
await page.evaluate(() => openLocalDangerDialog());
const dd = await page.evaluate(() => ({
  shell: !document.getElementById('local-danger-shell').hidden,
  hooks: document.getElementById('local-danger-hooks').textContent,
  wide: document.getElementById('local-danger-wide').textContent,
}));
check('modale de « Tout accepter » : commandes, hooks confinés, portée', dd.shell && dd.hooks === 'confinés comme les commandes'
  && (IS_MAC ? /hors des racines/.test(dd.wide) : /que dans les racines/.test(dd.wide)), dd);
await page.evaluate(() => closeLocalDangerDialog());
await setLocal({ mode: 'ask', grants: [], network: true });
sf = await surfaces();
check('retour à « Demander » : la valeur choisie revient (ouvert)', sf.netBar && sf.pillNet && !sf.dangerBar, sf);
await setLocal({ mode: 'ask', grants: [], network: false });

// ════════════════════════════════════════════════════════════════════════════
console.log('\nE. Hors dépôt, avertissements');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => newConversation());
await setLocal({ mode: 'ask', grants: [], network: false });
c = await send('bash', { command: 'sudo ls', cwd: notes });
check('« Défaire impossible », ton d\'attente', c && c.scopeNone && c.scope === 'Défaire impossible' + NB + ': le dossier n’est dans aucun dépôt git.', c && c.scope);
check('« À savoir (indicatif, ne décide rien) » : sudo, en liste et non en avertissement',
  c && c.hintsTitle === 'À savoir (indicatif, ne décide rien)' && c.hints.some((h) => /sudo/.test(h)) && c.warns.length === 0, c && [c.hintsTitle, c.hints, c.warns]);
await choose('Refuser');
a = await lastAck();
check('refusé : ni code ni marque', a && a.exit === null && a.tags.length === 0, a);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nF. Accord par préfixe (E13)');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => newConversation());
await setLocal({ mode: 'ask', grants: [], network: false });
const prefixCard = () => page.evaluate(() => {
  const card = document.querySelector('#thread .mcp-question-wrap .mcp-question');
  if (!card) return null;
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  const link = card.querySelector('.mcp-q-why .lq-widen');
  const words = [...card.querySelectorAll('.lq-words button')];
  const amber = card.querySelector('.lq-hints.lq-amber');
  return {
    link: vis(link) ? link.textContent : null,
    cmdShown: vis(card.querySelector('.lq-cmd')),
    words: words.filter(vis).map((b) => b.textContent),
    on: words.map((b) => b.classList.contains('on')),
    disabled: words.map((b) => b.disabled),
    greyOpacity: words.length ? Number(getComputedStyle(words[0]).opacity) : null,
    help: (card.querySelector('.lq-words-help') || {}).textContent || null,
    amber: vis(amber) ? [...amber.querySelectorAll('li')].map((l) => l.textContent) : null,
    amberTitle: vis(amber) ? amber.querySelector('.lq-hints-title').textContent : null,
    why: (card.querySelector('.mcp-q-why') || {}).textContent || null,
    focus: document.activeElement && card.contains(document.activeElement) ? document.activeElement.textContent : null,
  };
});
const clickIn = (sel, text) => page.evaluate(({ s, t }) => {
  const b = [...document.querySelectorAll('#thread .mcp-question-wrap ' + s)].find((x) => x.textContent === t);
  b.click();
  return true;
}, { s: sel, t: text });

c = await send('bash', { command: 'echo a; echo b', cwd: repo });
let p = await prefixCard();
check('commande composée : carte sans lien « élargir… »', !!c && p && p.link === null && p.cmdShown, p);
await choose('Refuser');

const PCMD = 'env echo e13 premier';
c = await send('bash', { command: PCMD, cwd: repo });
p = await prefixCard();
check('commande simple : bloc, accord exact, lien « élargir… » au bout de la ligne',
  p && p.cmdShown && p.link === 'élargir…' && p.words.length === 0 && /cette commande exacte, dans ce dossier/.test(p.why), p);
await clickIn('.lq-widen', 'élargir…');
p = await prefixCard();
check('élargi : mots en boutons à la place du bloc, tous allumés (exact)', p && !p.cmdShown
  && JSON.stringify(p.words) === '["env","echo","e13","premier"]' && p.on.every(Boolean) && /cette commande exacte/.test(p.why), p);
check('lanceur grisé (refusé par le serveur), les autres actifs', p && JSON.stringify(p.disabled) === '[true,false,false,false]'
  && p.greyOpacity < 1 && /Mots grisés/.test(p.help) && /env lance n’importe quel programme/.test(p.help), p);
check('focus sur le premier mot actif ; lien devenu « revenir à la commande exacte »',
  p && p.focus === 'echo' && p.link === 'revenir à la commande exacte', p);
check('exact : pas d\'encadré ambre', p && p.amber === null, p);
await clickIn('.lq-words button', 'e13');
p = await prefixCard();
check('coupe sur « e13 » : trois mots allumés, portée dite', p && JSON.stringify(p.on) === '[true,true,true,false]'
  && /toute commande commençant par env echo e13, dans ce dossier, quels qu’en soient les arguments/.test(p.why), p);
check('encadré ambre « Portée de l\'accord » : arguments libres', p && p.amberTitle === 'Portée de l’accord'
  && p.amber.length === 1 && /Les arguments restent libres/.test(p.amber[0]), p);
await clickIn('.lq-widen', 'revenir à la commande exacte');
p = await prefixCard();
check('repli : bloc remis, exact, encadré retiré', p && p.cmdShown && p.words.length === 0 && p.amber === null
  && /cette commande exacte/.test(p.why) && p.link === 'élargir…', p);
await clickIn('.lq-widen', 'élargir…');
await clickIn('.lq-words button', 'e13');
await choose('Toujours dans cette conversation');
const PREFIX_GRANT = { tool: 'bash', prefix: ['env', 'echo', 'e13'], cwd: repo };
check('accord au record : préfixe de mots, dossier, sans réseau',
  JSON.stringify(await grants()) === JSON.stringify([PREFIX_GRANT]), await grants());
check('rejeu : le préfixe est dans le _meta', JSON.stringify((sentMeta[sentMeta.length - 1] || {}).grants || null)
  === JSON.stringify([PREFIX_GRANT]), sentMeta[sentMeta.length - 1]);
check('commande lancée après la réponse', (await lastAck()).exit === 'code 0', await lastAck());
mn = await openMenu();
const kind = await page.evaluate(() => {
  const k = document.querySelector('#composer-local-menu .local-grant .local-grant-kind');
  return k ? { text: k.textContent, visible: k.getClientRects().length > 0 } : null;
});
check('pilule : marque « préfixe », libellé « Commandes commençant par », entier au survol',
  mn.grants.length === 1 && kind && kind.visible && kind.text === 'préfixe'
  && mn.grants[0].label === 'préfixeCommandes commençant par «' + NB + 'env echo e13' + NB + '» dans ' + repo
  && mn.grants[0].tip === 'Commandes commençant par «' + NB + 'env echo e13' + NB + '» dans ' + repo, [kind, mn.grants]);
await closeMenu();
c = await send('bash', { command: 'env echo e13 second -n', cwd: repo });
await waitIdle();
check('même préfixe, autres arguments : sans question (serveur)', c === null && (await lastAck()).exit === 'code 0', c);
c = await send('bash', { command: 'env echo autre', cwd: repo });
check('autre mot après le lanceur : question', !!c, c);
await choose('Refuser');
c = await send('bash', { command: 'env echo e13 x; echo y', cwd: repo });
check('même préfixe en commande composée : question', !!c, c);
await choose('Refuser');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nG. Marques d\'ack');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => newConversation());
await setLocal({ mode: 'sandboxed', grants: [], network: false });
const sshDir = path.join(os.homedir(), '.ssh');
const probeDenial = IS_MAC && existsSync(sshDir);
// Sous macOS, le profil refuse de CRÉER un `HEAD` sous une racine (S3-3) : un
// `git init --bare` sur place donne « bloqué » et rien à défaire. Le dépôt est
// donc construit dans le dossier de travail ($HOME de la commande), où c'est
// permis, puis déplacé sous la racine : c'est ce déplacement qui est défait.
const MAKE_BARE = IS_MAC ? 'git init -q --bare "$HOME/nu.git" && mv "$HOME/nu.git" nu.git; ' : 'git init -q --bare nu.git; ';
const FCMD = MAKE_BARE + (probeDenial ? 'ls ' + JSON.stringify(sshDir) + ' >/dev/null 2>&1; ' : '') + 'exit 3';
c = await send('bash', { command: FCMD, cwd: repo });
await waitIdle();
check('« Bac à sable » : sans question', c === null, c);
a = await lastAck();
check('code non nul en rouge doux', a && a.exit === 'code 3' && a.exitError
  && a.exitColor === await page.evaluate(() => { const x = document.createElement('div'); x.style.color = 'var(--err-soft)';
    document.body.appendChild(x); const v = getComputedStyle(x).color; x.remove(); return v; }), a);
check('« dépôt défait » (dépôt « bare » neutralisé sur le disque)', a && a.tags.includes('dépôt défait')
  && !existsSync(path.join(repo, 'nu.git', 'HEAD')), a && a.tags);
if (probeDenial) {
  check('« bloqué · n » sur la lecture refusée (macOS)', a && a.tags.some((t) => /^bloqué · \d+$/.test(t)), a && a.tags);
} else {
  console.log('  SKIP  « bloqué » : ' + (IS_MAC ? 'pas de ~/.ssh à lire' : 'Linux ne signale pas les refus'));
}
const fold = (label) => page.evaluate((l) => {
  const ack = [...document.querySelectorAll('#thread .tool-ack')].pop();
  const tags = [...ack.querySelectorAll(':scope > .ack-local-blocked-tag')];
  const btn = tags.find((b) => b.textContent === l);
  if (!btn) return { open: false, missing: true, tags: tags.map((b) => b.textContent) };   // un rouge, pas un plantage
  btn.click();
  const box = ack.querySelector(':scope > .ack-local-blocked');
  return box && box.getClientRects().length > 0
    ? { open: true, items: [...box.querySelectorAll('li')].map((li) => li.textContent), text: box.textContent } : { open: false };
}, label);
let f = await fold('dépôt défait');
check('« dépôt défait » déplié : opération en français, chemin', f.open && f.items.length === 1
  && f.items[0] === 'dépôt git créé, défait' + path.join(repo, 'nu.git'), f);
f = await fold('dépôt défait');
check('replié au second clic', !f.missing && !f.open, f);
if (probeDenial) {
  const lab = (await lastAck()).tags.find((t) => /^bloqué/.test(t));
  f = await fold(lab);
  check('« bloqué » déplié : au moins un exemple nommé, note non exhaustive', f.open && f.items.length >= 1
    && /Liste non exhaustive/.test(f.text), f);
  await fold(lab);
}
check('« défaire » sur une commande dans un dépôt', JSON.stringify((await lastAck()).undo) === '["défaire"]', await lastAck());
const convId = await page.evaluate(() => currentConvId);
await page.reload();
await boot();
await page.evaluate((id) => openConversation(id, true), convId);
await page.waitForFunction(() => !!document.querySelector('#thread .tool-ack .ack-local-exit'), null, { timeout: 15000 });
const after = await lastAck();
check('rechargement : code et marques gardés', after.exit === 'code 3' && after.tags.includes('dépôt défait')
  && (!probeDenial || after.tags.some((t) => /^bloqué/.test(t))), after);

const realErrors = consoleErrors.filter((t) => !/status of 400/.test(t));
check('aucune erreur console hors 400 du protocole', realErrors.length === 0, realErrors);
check('stub sollicité à chaque appel', stub.toolTurns === 11, stub.toolTurns);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s)` : '\nOK — tout passe');
process.exit(failures.length ? 1 : 0);
