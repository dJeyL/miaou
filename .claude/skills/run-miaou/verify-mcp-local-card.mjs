#!/usr/bin/env node
// Carte d'approbation d'un serveur `local` (mcp-local-card.js, lot AY-2c), de
// bout en bout : modèle stubé, VRAI proxy de miaou-mcp-servers lancé par ce
// script, VRAI serveur `local` sur deux racines jetables, MIAOU servi par le
// proxy sous /app/ (le serveur `local` refuse MIAOU en file://). Les données de
// la carte sont celles que le proxy joint à l'InputRequiredResult : rien n'est
// fabriqué ici, sauf le repli (K), où le `_meta` est retiré en route.
//
//   A. Modifier un fichier : titre, mode effectif, chemin absolu, diff replié à
//      14 lignes puis déplié, taille, « Détail technique » replié (empreintes,
//      chevron), deux choix, aucun bouton focalisé, message remplacé.
//   B. Créer un fichier : « Dossiers créés », « nouveau fichier ».
//   C. Déplacer : « de → vers ».
//   D. Commit sans hook : dépôt, branche, message, fichiers à lettre d'état,
//      trois choix, « Toujours » expliqué.
//   E. Commit avec hooks dans l'arbre (`core.hooksPath` = .husky), en
//      « Demander » : hooks confinés par le bac à sable (macOS, Linux), dits
//      tels dans l'avertissement, qui les nomme ; trois choix, « Toujours »
//      sans réserve de hook. (Jusqu'à AY-3a, « sans confinement » et deux choix
//      en « Bac à sable » : depuis, un commit à hooks confinés y passe sans
//      question. Le cas sans bac à sable, Windows, est couvert en QuickJS.)
//   F. git restore : modifications perdues en avertissement, puis leur diff.
//   G. Push d'une branche jamais poussée : historique complet, commits.
//   H. Clone : depuis, dans ; toujours une question.
//   I. Racine plafonnée : conversation en « Bac à sable », racine à
//      « Demander » : avertissement en tête, mode effectif dans le chip.
//   J. Après décision : la carte cède la place à l'ack, verdict en queue.
//   K. Repli : `_meta` retiré de la réponse → message du serveur tel quel et
//      « Détail structuré non reçu ».
//
// Chaque question est refusée (sauf A, autorisée) : rien ne sort du poste (push,
// clone) et l'état des racines ne dérive pas d'un scénario à l'autre.
//
// Prérequis : le dépôt miaou-mcp-servers à côté de celui-ci (ou
// MIAOU_MCP_SERVERS=<chemin>), uv. Port du proxy : VERIFY_PROXY_PORT (18825).
// Captures : shots-mcp-local-card/ (A déplié, D, E, G, I, K).
// Usage : node verify-mcp-local-card.mjs [--headed]
import { launchIsolated } from './stub-backend.js';
import { pairedKeys } from './local-pairing.js';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const serversRepo = process.env.MIAOU_MCP_SERVERS || path.resolve(repoRoot, '../miaou-mcp-servers');
const PORT = Number(process.env.VERIFY_PROXY_PORT || 18825);
const BASE = `http://127.0.0.1:${PORT}`;
const headed = process.argv.includes('--headed');
const shots = path.join(__dirname, 'shots-mcp-local-card');
mkdirSync(shots, { recursive: true });

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined && !cond ? '  → ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

// ── Racines jetables : un dépôt (plafond « Tout accepter », un remote nu
//    local, des hooks husky inactifs tant que core.hooksPath n'y pointe pas) et
//    un dossier plafonné à « Demander » ─────────────────────────────────────
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'verify-local-card-')));
const repo = path.join(tmp, 'atelier');
const notes = path.join(tmp, 'notes');
const bare = path.join(tmp, 'remote.git');
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { env: Object.assign({}, process.env,
  { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.org' }) }).toString();
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
execFileSync('git', ['init', '-q', '--bare', bare]);
mkdirSync(notes);
const CONFIG_LINES = Array.from({ length: 40 }, (_, i) => `VALEUR_${i} = ${i}`);
writeFileSync(path.join(repo, 'config.py'), CONFIG_LINES.join('\n') + '\n');
writeFileSync(path.join(repo, 'cli.py'), 'def main():\n    return 0\n');
writeFileSync(path.join(repo, 'a-deplacer.txt'), 'x\n');
mkdirSync(path.join(repo, '.husky'));
for (const h of ['pre-commit', 'commit-msg']) {
  writeFileSync(path.join(repo, '.husky', h), '#!/bin/sh\nexit 0\n');
  chmodSync(path.join(repo, '.husky', h), 0o755);
}
git('add', '-A');
git('commit', '-q', '-m', 'Premier');
git('remote', 'add', 'origin', bare);
writeFileSync(path.join(notes, 'n.md'), '# Notes\n');
writeFileSync(path.join(tmp, 'test.jsonc'), JSON.stringify({
  port: PORT,
  miaou_dist: path.join(repoRoot, 'dist'),
  self_update: false,
  mcpServers: {
    weather: { disabled: true },
    web: { disabled: true },
    local: { disabled: false, config: { roots: [{ path: repo, ceiling: 'unrestricted' }, { path: notes, ceiling: 'ask' }] } },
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

// Modèle stubé, aiguillé sur le CONTENU du dernier message user :
// « APPELLE <outil> <arguments JSON> » → p__local__<outil> ; tour suivant (un
// role:'tool' après ce message) → « Fait. ». Titrage et résumé sans stream.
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

// Repli (K) : quand `stripMeta.on`, le `_meta` de chaque réponse `tools/call`
// du proxy est retiré (JSON ou flux SSE), comme d'un proxy qui ne joindrait
// pas la carte. `stripMeta.hits` prouve que la route a vu un InputRequiredResult.
const stripMeta = { on: false, hits: 0 };
await page.route(BASE + '/mcp', async (route) => {
  const req = route.request();
  if (!stripMeta.on || req.method() !== 'POST' || !/"tools\/call"/.test(req.postData() || '')) { await route.continue(); return; }
  const resp = await route.fetch();
  let text = await resp.text();
  const strip = (s) => {
    const o = JSON.parse(s);
    if (o && o.result && o.result.resultType === 'input_required' && o.result._meta) { delete o.result._meta; stripMeta.hits++; }
    return JSON.stringify(o);
  };
  if (/^\s*\{/.test(text)) text = strip(text);
  else text = text.split('\n').map((l) => (l.startsWith('data: ') && l.length > 6 ? 'data: ' + strip(l.slice(6)) : l)).join('\n');
  const headers = Object.assign({}, resp.headers());
  delete headers['content-length'];
  await route.fulfill({ status: resp.status(), headers, body: text });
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
check('prémisse : extension miaou/local déclarée, statut lu',
  await page.evaluate(() => _remoteStatus.p.localDeclared === true && Object.keys(_localStatus.p.status.servers).join() === 'local'));

const waitIdle = () => page.waitForFunction(() => sending === false && _activeGenerations.size === 0, null, { timeout: 15000 });
const setMode = (mode) => page.evaluate((m) => setLocalState(currentConvId, { mode: m, grants: [] }), mode);
// Un scénario = une conversation neuve (le stub n'enchaîne qu'un appel par
// message user), mode posé avant l'envoi, puis attente de la carte.
// Scénarios lancés, comparés aux tours d'outil du stub en fin de script : un
// compte écrit en dur périmait à chaque scénario ajouté.
let asked = 0;
const ask = async (tool, args, mode) => {
  asked++;
  await page.evaluate(() => newConversation());
  await setMode(mode || 'ask');
  await page.fill('#composer-text', 'APPELLE ' + tool + ' ' + JSON.stringify(args));
  await page.click('#send-btn');
  await page.waitForFunction(() => !!document.querySelector('#thread .mcp-question-wrap')
    || (sending === false && _activeGenerations.size === 0), null, { timeout: 15000 });
  return readCard();
};
const readCard = () => page.evaluate(() => {
  const wrap = document.querySelector('#thread .mcp-question-wrap');
  if (!wrap) return null;
  const card = wrap.querySelector('.mcp-question');
  const t = (sel) => { const e = card.querySelector(sel); return e ? e.textContent : null; };
  const lines = [...card.querySelectorAll('.lq-diff .ln')];
  const det = card.querySelector('.lq-tech');
  return {
    rich: card.classList.contains('local-question'),
    title: t('.mcp-q-title'), chip: t('.mcp-q-chip'),
    path: t('.lq-path'),
    kv: [...card.querySelectorAll(':scope > .lq-kv dt')].map((d) => d.textContent + '=' + d.nextElementSibling.textContent),
    msg: t('.lq-msg'),
    files: [...card.querySelectorAll('.lq-files li')].map((l) => l.textContent),
    fileStatus: [...card.querySelectorAll('.lq-files .st')].map((s) => s.className),
    commits: [...card.querySelectorAll('.lq-commits li')].map((l) => l.textContent),
    warns: [...card.querySelectorAll('.lq-warn')].map((w) => w.textContent),
    warnColor: card.querySelector('.lq-warn') ? getComputedStyle(card.querySelector('.lq-warn')).borderLeftColor : null,
    // Couleur « warning » des callouts du thème courant, résolue de la même façon.
    calloutWarning: (() => { const d = document.createElement('div'); d.style.color = 'var(--callout-warning)';
      document.body.appendChild(d); const v = getComputedStyle(d).color; d.remove(); return v; })(),
    notes: [...card.querySelectorAll('.lq-note')].map((n) => n.textContent),
    order: [...card.children].map((c) => c.className.split(' ')[0] || c.tagName.toLowerCase()),
    diffLines: lines.length,
    diffShown: lines.filter((l) => !l.hidden && l.getClientRects().length > 0).length,
    diffAdd: card.querySelector('.lq-diff .ln-add') ? getComputedStyle(card.querySelector('.lq-diff .ln-add')).backgroundColor : null,
    more: t('.lq-diff-more'),
    tech: det ? { open: det.open, summary: det.querySelector('summary').textContent, chevron: !!det.querySelector('summary .mcp-chevron svg'),
      rows: [...det.querySelectorAll('dt')].map((d) => d.textContent),
      visible: det.querySelector('dl').checkVisibility() } : null,
    buttons: [...card.querySelectorAll('.mcp-q-actions button')].map((b) => b.textContent),
    why: t('.mcp-q-why'),
    message: t('.mcp-q-message'),
    fallback: t('.mcp-q-fallback'),
    focusInCard: card.contains(document.activeElement),
  };
});
const choose = async (label) => {
  await page.evaluate((l) => [...document.querySelectorAll('#thread .mcp-question-wrap button')].find((b) => b.textContent === l).click(), label);
  await waitIdle();
};
const shot = (name) => page.locator('#thread .mcp-question-wrap').screenshot({ path: path.join(shots, name + '.png') });
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nA. Modifier un fichier');
// ════════════════════════════════════════════════════════════════════════════
const cfg = path.join(repo, 'config.py');
const OLD = CONFIG_LINES.slice(5, 15).join('\n');
const NEW = CONFIG_LINES.slice(5, 15).map((l) => l + '  # revu').join('\n');
let c = await ask('edit', { path: cfg, edits: [{ old: OLD, new: NEW }], expected_sha256: sha(cfg) });
check('carte riche', c && c.rich, c);
check('titre « Modifier un fichier », chip au mode effectif', c && c.title === 'Modifier un fichier' && c.chip === 'local · mode Demander', c && [c.title, c.chip]);
check('chemin absolu tel que le serveur le donne', c && c.path === cfg, c && c.path);
check('message du serveur remplacé par la carte', c && c.message === null, c && c.message);
check('diff replié : 14 lignes visibles sur ' + (c && c.diffLines), c && c.diffLines > 14 && c.diffShown === 14, c && [c.diffLines, c.diffShown]);
check('« Afficher les n lignes suivantes » compte le reste', c && c.more === 'Afficher les ' + (c.diffLines - 14) + ' lignes suivantes', c && c.more);
check('ligne ajoutée colorée', c && c.diffAdd && c.diffAdd !== 'rgba(0, 0, 0, 0)', c && c.diffAdd);
check('taille après modification', c && c.notes.some((n) => /octets après modification$/.test(n)), c && c.notes);
check('détail technique replié, nommé, chevron des acks', c && c.tech && !c.tech.open && !c.tech.visible
  && c.tech.summary === 'Détail technique (empreintes)' && c.tech.chevron
  && JSON.stringify(c.tech.rows) === '["SHA-256 avant","SHA-256 après"]', c && c.tech);
check('deux choix, sans « Toujours »', c && JSON.stringify(c.buttons) === '["Autoriser cette fois","Refuser"]', c && c.buttons);
check('aucun bouton de la carte n\'a le focus', c && !c.focusInCard);
check('ligne « pourquoi » : le mode « Fichiers libres »', c && /Fichiers libres/.test(c.why || ''), c && c.why);
await page.evaluate(() => document.querySelector('#thread .lq-diff-more').click());
await page.evaluate(() => { document.querySelector('#thread .lq-tech').open = true; });
c = await readCard();
check('dépli : toutes les lignes, bouton retiré', c.diffShown === c.diffLines && c.more === null, [c.diffShown, c.diffLines, c.more]);
check('détail technique ouvert : empreintes visibles', c.tech.open && c.tech.visible);
await shot('a-edit');
await choose('Autoriser cette fois');
check('autorisé : fichier modifié', readFileSync(cfg, 'utf8').includes('VALEUR_5 = 5  # revu'));
// J. Après décision
const ackA = await page.evaluate(() => {
  const a = [...document.querySelectorAll('#thread .tool-ack')].pop();
  return { card: !!document.querySelector('#thread .mcp-question-wrap'), text: a ? a.textContent : '' };
});
check('J : la carte cède la place à l\'ack, verdict en queue', !ackA.card && ackA.text.includes('autorisé une fois'), ackA);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nB. Créer un fichier');
// ════════════════════════════════════════════════════════════════════════════
const created = path.join(repo, 'docs', 'arch', 'decisions.md');
c = await ask('write', { path: created, content: '# Décisions\n\nJSON.\n' });
check('titre « Créer un fichier »', c && c.title === 'Créer un fichier', c && c.title);
check('dossiers créés nommés', c && c.warns.length === 1 && /^Dossiers créés\u00a0:/.test(c.warns[0]) && c.warns[0].includes(path.join(repo, 'docs')), c && c.warns);
check('« nouveau fichier · n octets »', c && c.notes.some((n) => /^nouveau fichier · \d+ octets$/.test(n)), c && c.notes);
check('empreinte avant « (absent) »', c && c.tech && JSON.stringify(c.tech.rows) === '["SHA-256 avant","SHA-256 après"]');
await choose('Refuser');
check('refusé : rien de créé', !existsSync(created));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nC. Déplacer');
// ════════════════════════════════════════════════════════════════════════════
c = await ask('move', { source: path.join(repo, 'a-deplacer.txt'), target: path.join(repo, 'deplace.txt') });
check('titre et « de → vers »', c && c.title === 'Déplacer un fichier'
  && c.path === path.join(repo, 'a-deplacer.txt') + ' → ' + path.join(repo, 'deplace.txt'), c && [c.title, c.path]);
await choose('Refuser');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nD0. Indexer');
// ════════════════════════════════════════════════════════════════════════════
// Une lettre par fichier, colorée comme au commit : M (config.py, modifié en A),
// D (supprimé du disque, `remove '…'` de `git add --dry-run`), A (nouveau).
// Refusé, puis l'arbre remis : D attend config.py seul à indexer.
const doomed = path.join(repo, 'a-deplacer.txt');
const fresh = path.join(repo, 'nouveau.txt');
rmSync(doomed);
writeFileSync(fresh, 'n\n');
c = await ask('git_add', { path: repo, paths: ['config.py', 'a-deplacer.txt', 'nouveau.txt'] });
check('titre « Indexer des fichiers »', c && c.title === 'Indexer des fichiers', c && c.title);
check('lettre d\'état par fichier', c && JSON.stringify([...c.files].sort()) === '["Anouveau.txt","Da-deplacer.txt","Mconfig.py"]'
  && JSON.stringify([...c.fileStatus].sort()) === '["st st-A","st st-D","st st-M"]', c && [c.files, c.fileStatus]);
const addColors = await page.evaluate(() => {
  const card = document.querySelector('#thread .mcp-question');
  const col = (v) => { const d = document.createElement('span'); d.style.color = v; card.appendChild(d);
    const c = getComputedStyle(d).color; d.remove(); return c; };
  const of = (cls) => { const e = card.querySelector('.lq-files .' + cls); return e ? getComputedStyle(e).color : null; };
  return { A: of('st-A'), D: of('st-D'), M: of('st-M'), ok: col('var(--ok)'), err: col('var(--err-soft)'), pending: col('var(--pending)') };
});
check('lettres colorées comme au commit', addColors.A === addColors.ok && addColors.D === addColors.err && addColors.M === addColors.pending, addColors);
await choose('Refuser');
writeFileSync(doomed, 'x\n');
rmSync(fresh);
check('refusé : rien d\'indexé', git('diff', '--cached', '--name-only').trim() === '');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nD. Commit sans hook');
// ════════════════════════════════════════════════════════════════════════════
git('add', 'config.py');
c = await ask('git_commit', { path: repo, message: 'Revoir la config\n\nCommentaires ajoutés.' });
check('titre « Commit », chip au mode effectif', c && c.title === 'Commit' && c.chip === 'local · mode Demander', c && [c.title, c.chip]);
check('dépôt et branche', c && c.kv.join('|') === 'Dépôt=' + repo + '|Branche=main', c && c.kv);
check('message entier', c && c.msg === 'Revoir la config\n\nCommentaires ajoutés.', c && c.msg);
check('fichiers à lettre d\'état', c && JSON.stringify(c.files) === '["Mconfig.py"]' && c.fileStatus[0] === 'st st-M', c && [c.files, c.fileStatus]);
check('« Aucun hook ne s\'exécutera. »', c && c.notes.includes('Aucun hook ne s’exécutera.'), c && c.notes);
check('trois choix', c && JSON.stringify(c.buttons) === '["Autoriser cette fois","Toujours dans cette conversation","Refuser"]', c && c.buttons);
check('« Toujours » expliqué', c && /les commits suivants/.test(c.why || ''), c && c.why);
// Seconde relecture, n° 7 : la carte de commit porte l'arbre de l'index
// (`tree`), rangé sous « empreintes » — le résumé était « (commande) ».
check('détail technique : arbre indexé et commande', c && c.tech && c.tech.summary === 'Détail technique (empreintes, commande)'
  && JSON.stringify(c.tech.rows) === '["arbre indexé","commande"]', c && c.tech);
await shot('d-commit');
await choose('Refuser');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nE. Commit avec hooks dans l\'arbre');
// ════════════════════════════════════════════════════════════════════════════
git('config', 'core.hooksPath', '.husky');
c = await ask('git_commit', { path: repo, message: 'Avec hooks' }, 'ask');
const hookWarn = c ? c.warns.find((w) => /hooks? s’exécut/.test(w)) : null;
check('avertissement : deux hooks confinés, nommés, dossier de l\'arbre', !!hookWarn && hookWarn.startsWith('2 hooks s’exécuteront, confinés dans le bac à sable\u00a0:')
  && hookWarn.includes('commit-msg') && hookWarn.includes('pre-commit') && hookWarn.includes(path.join(repo, '.husky') + '/')
  && hookWarn.includes('le modèle a pu les écrire'), c && c.warns);
check('avertissement au ton « warning »', c && c.warnColor === c.calloutWarning, c && [c.warnColor, c.calloutWarning]);
check('trois choix : hooks confinés, commit comme les autres', c && JSON.stringify(c.buttons) === '["Autoriser cette fois","Toujours dans cette conversation","Refuser"]', c && c.buttons);
check('« Toujours » sans réserve de hook', c && /les commits suivants/.test(c.why || '') && !/aucun hook/.test(c.why || ''), c && c.why);
check('détail technique : arbre indexé, hooks et commande', c && c.tech && c.tech.summary === 'Détail technique (empreintes, hooks, commande)'
  && JSON.stringify(c.tech.rows) === '["arbre indexé","hooks","commande"]', c && c.tech);
await shot('e-commit-hooks');
await choose('Refuser');
git('config', '--unset', 'core.hooksPath');
git('reset', '-q');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nF. git restore');
// ════════════════════════════════════════════════════════════════════════════
writeFileSync(path.join(repo, 'cli.py'), 'def main():\n    return 1\n');
c = await ask('git_restore', { path: repo, paths: ['cli.py'] });
check('titre', c && c.title === 'Rétablir des fichiers (git restore)', c && c.title);
check('modifications perdues : avertissement puis diff', c && c.warns.length === 1 && /^Modifications non commitées perdues/.test(c.warns[0])
  && c.order.indexOf('lq-warn') < c.order.indexOf('lq-diff') && c.diffLines > 0, c && [c.warns, c.order]);
await choose('Refuser');
check('refusé : modification gardée', readFileSync(path.join(repo, 'cli.py'), 'utf8').includes('return 1'));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nG. Push');
// ════════════════════════════════════════════════════════════════════════════
c = await ask('git_push', { path: repo }, 'unrestricted');
check('titre « Push », question même en « Tout accepter »', c && c.title === 'Push' && c.chip === 'local · mode Tout accepter', c && [c.title, c.chip]);
check('vers : remote et URL ; branche pas encore suivie', c && c.kv.includes('Vers=origin · ' + bare) && c.kv.includes('Branche=main (pas encore suivie sur ce remote)'), c && c.kv);
check('historique complet signalé', c && c.warns.some((w) => /^Historique complet\u00a0:/.test(w)), c && c.warns);
check('commits listés', c && c.commits.length === 1 && /Premier$/.test(c.commits[0]) && c.notes.includes('Un commit partira\u00a0:'), c && [c.commits, c.notes]);
check('« pourquoi » : sortie du poste', c && /Sortie du poste/.test(c.why || ''), c && c.why);
await shot('g-push');
await choose('Refuser');
check('refusé : rien de poussé', execFileSync('git', ['-C', bare, 'branch']).toString().trim() === '');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nH. Clone');
// ════════════════════════════════════════════════════════════════════════════
const cloneUrl = 'https://git.example.org/outils/parseur.git';
c = await ask('git_clone', { url: cloneUrl, path: path.join(repo, 'parseur') }, 'unrestricted');
check('titre, depuis, dans', c && c.title === 'Cloner un dépôt' && c.kv.join('|') === 'Depuis=' + cloneUrl + '|Dans=' + path.join(repo, 'parseur'), c && [c.title, c.kv]);
check('deux choix, « toujours une question »', c && c.buttons.length === 2 && /toujours une question/.test(c.why || ''), c && [c.buttons, c.why]);
await choose('Refuser');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nI. Racine plafonnée');
// ════════════════════════════════════════════════════════════════════════════
c = await ask('write', { path: path.join(notes, 'plafond.md'), content: 'x\n' }, 'sandboxed');
check('carte posée sous « Bac à sable » (racine à « Demander »)', !!c, c);
check('chip : mode effectif « Demander »', c && c.chip === 'local · mode Demander', c && c.chip);
check('avertissement de plafond en tête du corps', c && c.order[1] === 'lq-warn' && /^Racine plafonnée\u00a0:/.test(c.warns[0])
  && c.warns[0].includes('«\u00a0Bac à sable\u00a0»') && c.warns[0].includes('«\u00a0Demander\u00a0»'), c && [c.order, c.warns]);
check('pas de conseil de mode (il serait faux)', c && c.why === null, c && c.why);
await shot('i-plafond');
await choose('Refuser');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nK. Repli : carte non reçue');
// ════════════════════════════════════════════════════════════════════════════
stripMeta.on = true;
c = await ask('write', { path: path.join(repo, 'repli.md'), content: 'repli\n' });
stripMeta.on = false;
check('prémisse : la route a retiré le _meta d\'un InputRequiredResult', stripMeta.hits >= 1, stripMeta.hits);
check('carte générique : message du serveur tel quel', c && !c.rich && (c.message || '').includes(path.join(repo, 'repli.md')), c && [c.rich, c.message]);
check('« Détail structuré non reçu »', c && c.fallback === 'Détail structuré non reçu\u00a0: texte du serveur, tel quel.', c && c.fallback);
// Relecture A5 : sans sa carte, une question `local` n'offre que « Refuser »
// (le texte de repli peut être coupé ou forgé). Avant : les choix du schéma.
check('sans carte : « Refuser » seul', c && JSON.stringify(c.buttons) === '["Refuser"]', c && c.buttons);
await shot('k-repli');
await choose('Refuser');

const realErrors = consoleErrors.filter((t) => !/status of 400/.test(t));
check('aucune erreur console hors 400 du protocole', realErrors.length === 0, realErrors);
check('stub sollicité à chaque scénario', asked > 0 && stub.toolTurns === asked, [stub.toolTurns, asked]);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s)` : '\nOK — tout passe');
process.exit(failures.length ? 1 : 0);
