#!/usr/bin/env node
// File du tour par boucle d'outils (lot AZ-0a) — deux générations concurrentes.
//
// Le défaut couvert : les trois files d'un tour d'outils (acks, blocs non-texte
// d'un MCP, injections d'image) étaient globales à la page. Pendant l'await d'un
// outil interne ASYNC d'une génération, une autre génération qui finissait son
// tour les vidait dans SON fil (docs/generations.md, « Les registres pendants ont
// une file par boucle d'outils »). Le scénario 3bis de verify-generations ne le
// voyait pas : ses outils sont synchrones, rien ne reste en file pendant un await.
//
// Scénarios :
//   0. Témoin — C fait [conv__list, js__eval] seule : forme correcte des acks.
//   1. Acks — A fait le même tour ; pendant l'await de js__eval, B fait
//      [conv__list] et le termine. Chaque conversation garde SES acks, pas de
//      `tool_called` parasite, l'ack js_eval de A porte son résultat et son intent.
//   2. Blocs et images — D fait [srv__get_image (MCP), recall_attachment,
//      js__eval lent] ; E finit un tour pendant l'await. Aucun bloc de D peint
//      dans E, l'image rappelée par D part au modèle de D et pas à celui de E.
// « aucune erreur console » couvre aussi la garde de toolSink (tools.js) : une
// trace poussée hors de sa file pendant une boucle ouverte y logge une erreur.
//
// Montage : js__eval reste le VRAI handler ; seul `runInQuickJs` est remplacé
// par une promesse que le script résout à la main (déterministe, sans VM ni
// CDN). Le gate de skill est neutralisé par assumeSkillsRead (pose et retrait au
// retour SYNCHRONE : rien ne reste en file pendant l'await). Le MCP est stubé au
// niveau de mcpRpc (chemin réel en aval). Contre le code d'avant (file globale) :
// 8 FAIL (5 au scénario 1, 3 au scénario 2), témoin du scénario 0 vert
// (mesuré le 2026-12-19).
//
// `--bare` rejoue avec les noms d'outils NUS (`js__eval`), que callTool accepte :
// api.js doit les traiter en internes (isRemoteToolCall), pas en MCP.
//
// Usage : node verify-tool-sink-cross-gen.mjs [--bare] [--headed]
//         VERIFY_DIST=<chemin de miaou.html> pour rejouer un autre bundle.
import { launchIsolated } from './stub-backend.js';
import { assumeSkillsRead } from './skill-reads.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = process.env.VERIFY_DIST || path.join(repoRoot, 'dist/miaou.html');
const headed = process.argv.includes('--headed');
// --bare : noms d'outils NUS (js__eval, conv__list), que callTool accepte aussi.
const P = process.argv.includes('--bare') ? '' : 'miaou__';

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

const initScript = () => {
  try {
    localStorage.setItem('miaou-settings', JSON.stringify({
      url: 'http://stub.local/v1', key: 'stub-key', model: 'stub-model',
      summaryInjectionMode: 'never',
    }));
  } catch (e) {}
  window.__sent = [];          // { tag, tool } par requête streamée servie
  window.__plans = {};         // tag → [{ name, args }] : tour d'outils de ce tag
  const tagOf = (body) => {
    const msgs = (body && body.messages) || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.role !== 'user') continue;
      const hit = (typeof m.content === 'string' ? m.content : '').match(/CONV-([A-Z])/);
      if (hit) return hit[1];
    }
    return '?';
  };
  const realFetch = window.fetch.bind(window);
  window.fetch = async function (input, opts) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/chat/completions') < 0) {
      if (url.indexOf('/models') >= 0) {
        return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return realFetch(input, opts);
    }
    let body = {};
    try { body = JSON.parse(opts.body); } catch (e) {}
    if (body.stream !== true) {   // titrage / résumé
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Titre stub' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const tag = tagOf(body);
    // Résultats d'outil APRÈS le dernier message user seulement : une
    // conversation peut porter un second échange à outils (scénario 2).
    const msgs = body.messages || [];
    let lu = -1;
    msgs.forEach((m, k) => { if (m.role === 'user' && typeof m.content === 'string') lu = k; });
    const hasToolResult = msgs.slice(lu + 1).some(m => m.role === 'tool');
    const plan = window.__plans[tag];
    const wantTool = !!plan && !hasToolResult;
    // Une part image dans le payload (injection de recall_attachment, brief A2).
    const hasImage = msgs.some(m => Array.isArray(m.content)
      && m.content.some(p => p && p.type === 'image_url'));
    window.__sent.push({ tag, tool: wantTool, hasImage });
    const enc = new TextEncoder();
    return new Response(new ReadableStream({
      start(controller) {
        const send = (o) => controller.enqueue(enc.encode('data: ' + JSON.stringify(o) + '\n\n'));
        if (wantTool) {
          send({ choices: [{ delta: { tool_calls: plan.map((c, i) => ({
            index: i, id: 'call_' + tag + i, type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        } else {
          send({ choices: [{ delta: { content: 'Fin-' + tag + '.' } }] });
          send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
        }
        controller.enqueue(enc.encode('data: [DONE]\n\n'));
        controller.close();
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
};

const browser = await launchIsolated({ headless: !headed }, { serve: false });
const context = await browser.newContext({ viewport: { width: 1100, height: 820 } });
await context.addInitScript(initScript);
const errors = [];
const page = await context.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto('file://' + distPath);
await page.waitForSelector('#composer-text', { timeout: 10000 });
await page.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 10000 });
await assumeSkillsRead(page);

// runInQuickJs remplacé APRÈS le boot (déclaration de fonction du bundle).
await page.evaluate(() => {
  window.__jsWaiting = 0;
  window.__jsResolvers = [];
  window.runInQuickJs = function () {
    window.__jsWaiting++;
    return new Promise((res) => { window.__jsResolvers.push(() => res({ ok: true, output: '42', emitted: null })); });
  };
});

const send = async (text) => {
  await page.fill('#composer-text', text);
  await page.press('#composer-text', 'Enter');
};
const newConv = async () => {
  await page.evaluate(() => resetToEmpty());
  await page.waitForFunction(() => currentThread.length === 0);
};
const waitJsWaiting = (n) => page.waitForFunction((want) => window.__jsWaiting === want, n, { timeout: 8000 });
const releaseJs = () => page.evaluate(() => { const r = window.__jsResolvers.shift(); r(); });
const waitGenDone = (id) => page.waitForFunction((cid) => !_activeGenerations.has(cid), id, { timeout: 8000 });
const acksOf = (id) => page.evaluate((cid) => {
  const conv = loadConversation(cid);
  return (conv ? conv.messages : []).filter(m => m.role === 'tool-ack').map(m => ({
    kind: m.kind, name: m.name || null, hasResult: typeof m.result === 'string',
    result: typeof m.result === 'string' ? m.result.slice(0, 40) : null,
    intent: m.intent || null,
  }));
}, id);

const PLAN_A = [
  { name: P + 'conv__list', args: { miaou_intent: 'Liste A' } },
  { name: P + 'js__eval', args: { code: '6*7', miaou_intent: 'Calcul A' } },
];

// ── Scénario 0 : témoin, sans concurrence ───────────────────────────────────
console.log('\n— Scénario 0 : témoin (C seule)');
await page.evaluate((p) => { window.__plans.C = p; }, PLAN_A);
await newConv();
await send('CONV-C question.');
await waitJsWaiting(1);
const convC = await page.evaluate(() => currentConvId);
await releaseJs();
await waitGenDone(convC);
const acksC = await acksOf(convC);
console.log('  acks C :', JSON.stringify(acksC));
check('témoin : C a exactement [conversation_list, js_eval]',
  acksC.map(a => a.kind).join(',') === 'conversation_list,js_eval');
check('témoin : l\'ack js_eval porte le résultat de son appel et son intent',
  acksC[1] && acksC[1].hasResult && acksC[1].intent === 'Calcul A', acksC[1]);
check('témoin : l\'ack conversation_list porte son intent', acksC[0] && acksC[0].intent === 'Liste A', acksC[0]);

// ── Scénario 1 : B finit un tour d'outils pendant l'await de A ──────────────
console.log('\n— Scénario 1 : A attend js__eval, B fait [conv__list] pendant ce temps');
await page.evaluate(({ a, b }) => { window.__plans.A = a; window.__plans.B = b; },
  { a: PLAN_A, b: [{ name: P + 'conv__list', args: { miaou_intent: 'Liste B' } }] });
await newConv();
await send('CONV-A question.');
await waitJsWaiting(2);
const convA = await page.evaluate(() => currentConvId);
const queueDuringA = await page.evaluate(() => getPendingToolAcks().map(a => a.kind));
// Avant AZ-0a, l'ack du conv__list de A était dans la file GLOBALE pendant
// l'await ; depuis, il est dans la file de la boucle de A. Simple relevé.
console.log('  file globale pendant l\'await de A :', JSON.stringify(queueDuringA));

await newConv();
await send('CONV-B question.');
const convB = await page.evaluate(() => currentConvId);
check('prémisse : A et B sont deux conversations distinctes', convA && convB && convA !== convB);
await waitGenDone(convB);
check('prémisse : A attend toujours js__eval quand B a fini', await page.evaluate((a) => _activeGenerations.has(a), convA));

await releaseJs();
await waitGenDone(convA);
const acksA = await acksOf(convA);
const acksB = await acksOf(convB);
console.log('  acks A :', JSON.stringify(acksA));
console.log('  acks B :', JSON.stringify(acksB));
const sent = await page.evaluate(() => window.__sent);
check('stub sollicité : deux tours d\'outils (A, B) et deux réponses finales servis',
  sent.filter(s => (s.tag === 'A' || s.tag === 'B') && s.tool).length === 2
  && sent.filter(s => (s.tag === 'A' || s.tag === 'B') && !s.tool).length === 2, sent);

check('B a exactement [conversation_list] (son seul appel)',
  acksB.map(a => a.kind).join(',') === 'conversation_list');
check('aucun ack de A dans B (intent « Liste A »)', !acksB.some(a => a.intent === 'Liste A'));
check('A a exactement [conversation_list, js_eval]',
  acksA.map(a => a.kind).join(',') === 'conversation_list,js_eval');
check('aucun ack neutre tool_called parasite dans A', !acksA.some(a => a.kind === 'tool_called'));
const jsA = acksA.find(a => a.kind === 'js_eval');
check('l\'ack js_eval de A porte le résultat de son appel et son intent',
  !!jsA && jsA.hasResult && jsA.intent === 'Calcul A', jsA);

// ── Scénario 2 : les deux autres canaux du tour (blocs MCP, injection d'image) ──
// D fait [srv__get_image (MCP : blocs non-texte), recall_attachment (injection
// d'image pour le tour suivant), js__eval lent]. E fait [conv__list] pendant
// l'await de D, depuis l'écran. Les blocs de D ne doivent pas être peints dans E,
// et l'image rappelée par D ne doit partir qu'au modèle de D.
console.log('\n— Scénario 2 : blocs MCP et injection d\'image de D, E finit un tour pendant l\'await');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const mcpTools = await page.evaluate(async (png) => {
  window.__mcpCalls = 0;
  mcpRpc = async function (server, method) {
    if (method === 'initialize') return { protocolVersion: '2024-11-05', capabilities: {} };
    if (method === 'notifications/initialized') return {};
    if (method === 'tools/list') {
      return { tools: [{ name: 'get_image', description: 'Rend une image',
        inputSchema: { type: 'object', properties: {} } }] };
    }
    if (method !== 'tools/call') return {};
    window.__mcpCalls++;
    return { content: [{ type: 'image', mimeType: 'image/png', data: png }] };
  };
  if (typeof mcpRemoteSkillGateRefusal === 'function') window.mcpRemoteSkillGateRefusal = () => null;
  saveMcpServers([{ name: 'srv', url: 'http://stub.local/mcp', enabled: true }]);
  await connectMcpServer(loadMcpServers()[0]);
  return remoteToolDefs().map(t => t.name);
}, PNG);
check('prémisse : l\'outil MCP srv__get_image est au registre', mcpTools.indexOf('srv__get_image') >= 0, mcpTools);

// Premier échange de D : l'image est stockée en ressource (res_…), pour le rappel.
await page.evaluate(() => { window.__plans.D = [{ name: 'srv__get_image', args: {} }]; });
await newConv();
await send('CONV-D image.');
const convD = await page.evaluate(() => currentConvId);
await waitGenDone(convD);
const resId = await page.evaluate((cid) => {
  const conv = loadConversation(cid);
  for (const m of (conv ? conv.messages : [])) {
    const hit = typeof m.result === 'string' && m.result.match(/res_[A-Za-z0-9_-]+/);
    if (hit) return hit[0];
  }
  return null;
}, convD);
check('prémisse : D a stocké l\'image sous un handle res_', !!resId, resId);

// Second échange de D (tag F, même conversation), puis E pendant l'await.
await page.evaluate(({ res }) => {
  window.__plans.F = [
    { name: 'srv__get_image', args: {} },
    { name: 'miaou__recall_attachment', args: { ref: res } },
    { name: 'miaou__js__eval', args: { code: '1', miaou_intent: 'Calcul D' } },
  ];
  window.__plans.E = [{ name: 'miaou__conv__list', args: {} }];
}, { res: resId });
await send('CONV-F rappel.');
await waitJsWaiting(3);
const queued = await page.evaluate(() => ({
  acks: getPendingToolAcks().map(a => a.kind),
  blocks: typeof getPendingToolBlocks === 'function' ? getPendingToolBlocks().length : -1,
  images: getPendingImageInjections().length,
}));
console.log('  file globale pendant l\'await de D :', JSON.stringify(queued));
await newConv();
await send('CONV-E question.');
const convE = await page.evaluate(() => currentConvId);
await waitGenDone(convE);
const imgsInE = await page.evaluate(() => document.querySelectorAll('#thread .tool-block-img').length);
await releaseJs();
await waitGenDone(convD);
const sent2 = await page.evaluate(() => window.__sent);
const eFinal = sent2.filter(s => s.tag === 'E' && !s.tool);
const fFinal = sent2.filter(s => s.tag === 'F' && !s.tool);
check('stub sollicité : une réponse finale pour E et pour F', eFinal.length === 1 && fFinal.length === 1, sent2.slice(-6));
check('aucun bloc image de D peint dans E', imgsInE === 0, imgsInE);
check('l\'image rappelée par D ne part pas au modèle de E', eFinal.length === 1 && eFinal[0].hasImage === false, eFinal);
check('l\'image rappelée par D part au modèle de D (purgée par la boucle de E avant AZ-0a)', fFinal.length === 1 && fFinal[0].hasImage === true, fFinal);
const acksE = await acksOf(convE);
check('E a exactement [conversation_list]', acksE.map(a => a.kind).join(',') === 'conversation_list', acksE);

check('aucune erreur console', errors.length === 0, errors.slice(0, 3));
await browser.close();
console.log(failures.length ? '\n' + failures.length + ' FAIL' : '\nOK');
process.exit(failures.length ? 1 : 0);
