#!/usr/bin/env node
// Patienteur (« Cogite », « Tisse »…) figé dans une bulle après un tour
// d'outils qui n'a streamé que des blancs.
//
// Mécanisme (2026-12-16) : un tour qui streame « \n\n » avant ses tool_calls
// laisse au rendu par blocs (renderStreamBlocks, ui.js) un état dont le seul
// bloc, un token `space`, ne produit AUCUN nœud. onToolTour, le texte étant
// blanc, repasse au patienteur (resetAssistant → startWaiter). Au tour suivant,
// le contrôle « tous les nœuds de l'état sont encore dans le .body » est vrai à
// vide : l'état est gardé, le .body n'est pas vidé, et le texte s'ajoute SOUS le
// patienteur, qui reste à la finalisation (mot figé, rotation arrêtée).
//
// Conditions nécessaires, sans lesquelles le scénario ne montre rien :
//   - le « \n\n » doit être PEINT avant les tool_calls : streamInto est
//     throttlé à 90 ms et resetAssistant annule un rendu en attente. Le stub
//     sert donc un vrai flux, avec une pause de 400 ms après les blancs ;
//   - le tour 2 doit streamer du texte dans la même bulle.
// Prémisse vérifiée par le script : la bulle a bien affiché le patienteur
// pendant le tour d'outils (sinon l'absence finale serait creuse).
//
// Usage : node verify-waiter-after-blank-tour.mjs [--headed]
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

// Chat stubé ici (serve: false). Branché sur le CONTENU : le tour qui suit
// l'outil porte un message `role: tool`. Titrage, résumé, étiqueteur : JSON.
const browser = await launchIsolated({ headless: !headed }, { serve: false });
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
await page.addInitScript(() => {
  window.__chat = { toolTurns: 0, finalTurns: 0 };
  const realFetch = window.fetch;
  const enc = new TextEncoder();
  const line = (c) => enc.encode('data: ' + JSON.stringify(c) + '\n\n');
  // Flux réel : chaque élément est un chunk, ou un nombre = pause en ms.
  const stream = (parts) => new Response(new ReadableStream({
    async start(ctl) {
      for (const p of parts) {
        if (typeof p === 'number') await new Promise(r => setTimeout(r, p));
        else ctl.enqueue(line(p));
      }
      ctl.enqueue(enc.encode('data: [DONE]\n\n'));
      ctl.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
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
    const msgs = body.messages || [];
    if (!msgs.some(m => m.role === 'tool')) {
      window.__chat.toolTurns++;
      return stream([
        { choices: [{ delta: { content: '\n\n' } }] },
        400,   // laisse peindre les blancs (throttle de 90 ms)
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_w0', type: 'function',
          function: { name: 'miaou__conv__list', arguments: JSON.stringify({ miaou_intent: 'Liste des conversations' }) } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      ]);
    }
    window.__chat.finalTurns++;
    return stream([
      300,   // le patienteur du tour 2 est observable pendant cette pause
      { choices: [{ delta: { content: 'Réponse finale' } }] },
      200,
      { choices: [{ delta: { content: ' après l\'outil.' } }] },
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

// Relevé continu de l'état des bulles assistant : le patienteur du tour
// d'outils est transitoire, un instantané le raterait.
await page.evaluate(() => {
  window.__seenWaiterDuringTools = false;
  const obs = new MutationObserver(() => {
    if (window.__chat.toolTurns >= 1 && window.__chat.finalTurns === 0
      && document.querySelector('#thread .msg.assistant .body .waiter')) window.__seenWaiterDuringTools = true;
  });
  obs.observe(document.getElementById('thread'), { childList: true, subtree: true });
});

await page.fill('#composer-text', 'Liste mes conversations');
await page.evaluate(() => onSendBtn());
await page.waitForFunction(() => window.__chat.finalTurns === 1, null, { timeout: 10000 });
await page.waitForFunction(() => !sending, null, { timeout: 10000 });

const r = await page.evaluate(() => {
  const wraps = Array.from(document.querySelectorAll('#thread .msg.assistant'));
  const last = wraps[wraps.length - 1];
  const body = last && last.querySelector('.body');
  return {
    wraps: wraps.length,
    waiters: document.querySelectorAll('#thread .waiter').length,
    text: body ? body.textContent.trim() : null,
    firstChild: body && body.firstElementChild ? body.firstElementChild.className || body.firstElementChild.tagName : null,
    acks: document.querySelectorAll('#thread .tool-ack').length,
  };
});
const chat = await page.evaluate(() => window.__chat);
const seen = await page.evaluate(() => window.__seenWaiterDuringTools);

check('stub sollicité : un tour d\'outils, un tour final', chat.toolTurns === 1 && chat.finalTurns === 1, chat);
check('prémisse : le patienteur a été affiché pendant le tour d\'outils', seen === true, seen);
check('un appel d\'outil rendu dans le fil', r.acks >= 1, r);
check('aucun patienteur dans le fil après la fin du tour', r.waiters === 0, r);
check('la bulle finale ne contient que la réponse', r.text === 'Réponse finale après l\'outil.', r);
check('aucune erreur console', consoleErrors.length === 0, consoleErrors);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s)` : '\nOK');
process.exit(failures.length ? 1 : 0);
