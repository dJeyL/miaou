#!/usr/bin/env node
// Rappel d'une image que la bulle affiche déjà : une seule image.
//
// Cas réel (2026-12-16) : un outil MCP rend une image (local__read) ; MIAOU la
// stocke et l'AFFICHE (ack resource_stored), mais le modèle n'en a que le handle
// (BINARY_DOCTRINE), donc il la rappelle (miaou__recall_attachment) pour la
// regarder — et le rappel l'affichait une seconde fois dans la même bulle.
// Règle : recallImageShownEarlier (utils.js), partagée écran/export.
//
//   A. Live : deux acks (stockage puis rappel du MÊME record), une image.
//   B. Les pixels sont toujours ré-injectés au modèle (tour suivant le rappel).
//   C. Le résultat du rappel dit « affichée à l'utilisateur » (vrai sans doublon).
//   D. Reload : une image.
//   E. Export HTML : une image.
//   F. Témoin : dans la bulle SUIVANTE de la même conversation, le rappel du
//      même record est affiché (sans lui, un prédicat qui masquerait tout
//      rappel, ou qui jugerait sur la conversation, passerait A-E).
//
// Usage : node verify-recall-image-no-duplicate.mjs [--headed]
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = process.env.VERIFY_DIST || path.join(repoRoot, 'dist/miaou.html');
const headed = process.argv.includes('--headed');

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (!cond && detail !== undefined ? '  → ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

// Chat stubé (serve: false), branché sur le CONTENU, compté depuis le DERNIER
// message utilisateur :
//   - « Regarde » : outil MCP qui rend l'image, puis rappel du res_ lu dans son
//     résultat, puis réponse finale (payload gardé pour B) ;
//   - « Rappelle » (F, bulle suivante) : rappel du res_ du premier échange,
//     puis réponse finale.
const browser = await launchIsolated({ headless: !headed }, { serve: false });
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
await page.addInitScript(() => {
  window.__chat = { turns: 0, finalBodies: [] };
  const realFetch = window.fetch;
  const sse = (chunks) => new Response(chunks.map(c => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n',
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  const call = (id, name, args) => sse([
    { choices: [{ delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ]);
  const text = (t) => (typeof t === 'string' ? t : JSON.stringify(t || ''));
  window.fetch = async function (input, opts) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/\/v1\/models$/.test(url)) {
      return new Response(JSON.stringify({ object: 'list', data: [{ id: 'stub-model', object: 'model' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (!/\/chat\/completions$/.test(url)) return realFetch(input, opts);
    let body = {};
    try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) { /* corps illisible */ }
    if (!body.stream) {
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Titre' }, finish_reason: 'stop' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    window.__chat.turns++;
    const msgs = body.messages || [];
    let lu = -1;
    msgs.forEach((m, k) => { if (m.role === 'user' && typeof m.content === 'string') lu = k; });
    const lastUser = lu >= 0 ? msgs[lu].content : '';
    const tools = msgs.slice(lu + 1).filter(m => m.role === 'tool');
    const allIds = msgs.filter(m => m.role === 'tool')
      .map(m => (text(m.content).match(/res_[A-Za-z0-9_-]+/) || [])[0]).filter(Boolean);
    if (/Regarde/.test(lastUser)) {
      if (tools.length === 0) return call('c_img', 'srv__get_image', { name: 'a' });
      if (tools.length === 1) return call('c_rec', 'miaou__recall_attachment', { ref: allIds[allIds.length - 1] });
    } else if (/Rappelle/.test(lastUser)) {
      if (tools.length === 0) return call('c_rec2', 'miaou__recall_attachment', { ref: allIds[0] });
    }
    window.__chat.finalBodies.push(body);
    return sse([
      { choices: [{ delta: { content: 'Décrite.' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ]);
  };
});
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

await page.goto('file://' + distPath);
await page.waitForSelector('#composer-text', { timeout: 10000 });
await page.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 10000 });

// Serveur MCP stubé au niveau de mcpRpc (tout le chemin réel en aval), handshake
// servi, deux PNG distincts selon `name` (le témoin compare deux records).
const PNG_A = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const PNG_B = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const installMcp = () => page.evaluate(async ({ a, b }) => {
  window.__mcpCalls = 0;
  mcpRpc = async function (server, method, params) {
    if (method === 'initialize') return { protocolVersion: '2024-11-05', capabilities: {} };
    if (method === 'notifications/initialized') return {};
    if (method === 'tools/list') {
      return { tools: [{ name: 'get_image', description: 'Rend une image',
        inputSchema: { type: 'object', properties: { name: { type: 'string' } } } }] };
    }
    if (method !== 'tools/call') return {};
    window.__mcpCalls++;
    const n = params && params.arguments && params.arguments.name;
    return { content: [{ type: 'image', mimeType: 'image/png', data: n === 'c' ? b : a }] };
  };
  // Contrôle de lecture de skill neutralisé : le stub ne sert aucune skill.
  if (typeof mcpRemoteSkillGateRefusal === 'function') window.mcpRemoteSkillGateRefusal = () => null;
  saveMcpServers([{ name: 'srv', url: 'http://stub.local/mcp', enabled: true }]);
  await connectMcpServer(loadMcpServers()[0]);
  return remoteToolDefs().map(t => t.name);
}, { a: PNG_A, b: PNG_B });
const tools = await installMcp();
check('prémisse : l\'outil MCP est au registre', tools.indexOf('srv__get_image') >= 0, tools);

const bubbleState = () => page.evaluate(() => {
  const wraps = Array.from(document.querySelectorAll('#thread .msg.assistant'));
  const last = wraps[wraps.length - 1];
  return {
    wraps: wraps.length,
    imgs: last ? last.querySelectorAll('.tool-block-img').length : -1,
    allImgs: document.querySelectorAll('#thread .tool-block-img').length,
  };
});
const ackKinds = () => page.evaluate(() => currentThread.filter(m => isAckRole(m.role))
  .map(m => ({ kind: ackKindOf(m), id: m.id || null, recordId: m.recordId || null, result: m.result || null })));

// ── A. Live ────────────────────────────────────────────────────────────────
console.log('\nA. Live : stockage puis rappel du même record');
await page.fill('#composer-text', 'Regarde cette image');
await page.evaluate(() => onSendBtn());
await page.waitForFunction(() => window.__chat.finalBodies.length === 1, null, { timeout: 15000 });
await page.waitForFunction(() => !sending, null, { timeout: 10000 });
const kindsA = await ackKinds();
const stored = kindsA.find(k => k.kind === 'resource_stored');
const recalled = kindsA.find(k => k.kind === 'attachment_recalled');
check('prémisse : un resource_stored et un attachment_recalled', !!stored && !!recalled, kindsA);
check('prémisse : le rappel vise le record stocké', !!stored && !!recalled && recalled.recordId === stored.id, kindsA);
const a = await bubbleState();
check('une seule bulle assistant', a.wraps === 1, a);
check('une seule image dans la bulle', a.imgs === 1, a);

// ── B. Pixels toujours ré-injectés ─────────────────────────────────────────
const injected = await page.evaluate(() => {
  const b = window.__chat.finalBodies[0];
  return (b.messages || []).some(m => m.role === 'user' && Array.isArray(m.content)
    && m.content.some(p => p && p.type === 'image_url'));
});
check('B. les pixels sont ré-injectés au tour suivant le rappel', injected === true);

// ── C. Texte du résultat ───────────────────────────────────────────────────
check('C. le résultat du rappel dit « affichée à l\'utilisateur »',
  !!recalled && /affichée à l'utilisateur/.test(String(recalled.result)) && !/ré-affichée/.test(String(recalled.result)),
  recalled && recalled.result);

// ── D. Reload ──────────────────────────────────────────────────────────────
console.log('\nD. Reload');
const convA = await page.evaluate(() => currentConvId);
await page.reload();
await page.waitForSelector('#composer-text');
await page.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 10000 });
await page.evaluate((id) => openConversation(id, true), convA);
// Acks comptés dans currentThread, pas dans le DOM : le groupe compact ne garde
// qu'un nœud .tool-ack (l'ack visible).
await page.waitForFunction(() => currentThread.filter(m => isAckRole(m.role)).length >= 2
  && document.querySelectorAll('#thread .tool-block-img').length >= 1, null, { timeout: 10000 });
// Laisse aux rendus d'image asynchrones éventuels le temps d'arriver.
await page.waitForTimeout(500);
const d = await bubbleState();
check('D. une seule image après reload', d.imgs === 1, d);

// ── E. Export ──────────────────────────────────────────────────────────────
console.log('\nE. Export HTML');
const exportImgs = await page.evaluate(async (id) => {
  const c = await renderExportBody(currentThread, id);
  return (String(c).match(/class="tool-block-img"/g) || []).length;
}, convA);
check('E. une seule image dans l\'export', exportImgs === 1, exportImgs);

// ── F. Témoin : bulle suivante ─────────────────────────────────────────────
console.log('\nF. Témoin : rappel du même record dans la bulle suivante');
await installMcp();   // le reload a effacé le stub
const nFinal = await page.evaluate(() => window.__chat.finalBodies.length);
await page.fill('#composer-text', 'Rappelle-la');
await page.evaluate(() => onSendBtn());
await page.waitForFunction((n) => window.__chat.finalBodies.length === n + 1, nFinal, { timeout: 15000 });
await page.waitForFunction(() => !sending, null, { timeout: 10000 });
const kindsF = await ackKinds();
const recallsF = kindsF.filter(k => k.kind === 'attachment_recalled');
check('prémisse témoin : un second rappel, du même record',
  recallsF.length === 2 && recallsF[1].recordId === (stored && stored.id), kindsF);
const f = await bubbleState();
check('F. la bulle suivante affiche l\'image rappelée', f.wraps === 2 && f.imgs === 1 && f.allImgs === 2, f);

check('aucune erreur console', consoleErrors.length === 0, consoleErrors);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s)` : '\nOK');
process.exit(failures.length ? 1 : 0);
