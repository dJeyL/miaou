#!/usr/bin/env node
// Lot BD — aparté (/btw) : question à côté du fil, dans le volet. Spécification :
// docs/aside.md.
//
// Modèle factice : la réponse dépend du CONTENU de la requête (aparté reconnu à
// `<miaou_aside>`), jamais d'un compteur. `__hold` / `__holdAside` suspendent la
// réponse du fil / de l'aparté après un premier fragment ; `__asideMode` :
// 'tool' (une amorce, puis un appel d'outil, tant qu'on lui en envoie) ou 'fail'.
//
// Usage : node verify-aside.mjs [dossier-captures] [--headed]
import { launchIsolated } from './stub-backend.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = 'file://' + (process.env.VERIFY_DIST || path.resolve(here, '../../../dist/miaou.html'));
const shots = process.argv.slice(2).find((a) => !a.startsWith('--'));
const failures = [];
const check = (label, ok, got) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + label + (ok || got === undefined ? '' : ' — obtenu : ' + JSON.stringify(got)));
  if (!ok) failures.push(label);
};

const browser = await launchIsolated({ headless: !process.argv.includes('--headed') }, { serve: false });
const ctx = await browser.newContext({ viewport: { width: 1300, height: 800 } });
await ctx.addInitScript(() => {
  window.__main = []; window.__aside = []; window.__asideMode = ''; window.__hold = null; window.__holdAside = null;
  const real = window.fetch.bind(window);
  const json = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (input, opts) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/\/v1\/models$/.test(url)) return json({ data: [{ id: 'stub-model' }] });
    if (!/\/chat\/completions$/.test(url)) return real(input, opts);
    const body = JSON.parse(opts.body);
    if (!body.stream) return json({ choices: [{ message: { role: 'assistant', content: '{"summary":"s","keywords":["k"]}' }, finish_reason: 'stop' }] });
    const last = body.messages[body.messages.length - 1];
    const aside = String(last.content).includes('<miaou_aside>');
    (aside ? window.__aside : window.__main).push(body);
    if (aside && window.__asideMode === 'fail') return json({ error: { message: 'panne simulée' } }, 400);
    const q = String(last.content).trim().split('\n').pop();
    const hold = aside ? window.__holdAside : window.__hold;
    const enc = new TextEncoder();
    const chunk = (c) => enc.encode('data: ' + JSON.stringify({ choices: [c] }) + '\n\n');
    return new Response(new ReadableStream({
      async start(ctl) {
        opts.signal && opts.signal.addEventListener('abort', () => { try { ctl.error(new DOMException('aborted', 'AbortError')); } catch (e) {} });
        try {
          if (aside && window.__asideMode === 'tool' && body.tools) {
            ctl.enqueue(chunk({ delta: { content: 'Voici la liste :' } }));
            ctl.enqueue(chunk({ delta: { tool_calls: [{ index: 0, id: 'x1', function: { name: 'miaou__conv__list', arguments: '{}' } }] } }));
            ctl.enqueue(chunk({ delta: {}, finish_reason: 'tool_calls' }));
          } else if (aside && window.__asideMode === 'table') {
            const row = (f) => '| ' + Array.from({ length: 12 }, (_, i) => f(i)).join(' | ') + ' |\n';
            ctl.enqueue(chunk({ delta: { content: row((i) => 'Colonne' + i) + row(() => '---') + row(() => 'valeurlongue') } }));
            ctl.enqueue(chunk({ delta: {}, finish_reason: 'stop' }));
          } else {
            if (!(aside && window.__silent)) ctl.enqueue(chunk({ delta: { content: (aside ? 'Aparté' : 'Fil') + ' : début ' } }));
            if (hold) await hold;
            ctl.enqueue(chunk({ delta: { content: 'fin de réponse à « ' + q + ' ».' } }));
            ctl.enqueue(chunk({ delta: {}, finish_reason: 'stop' }));
          }
          ctl.enqueue(enc.encode('data: [DONE]\n\n')); ctl.close();
        } catch (e) { /* flux coupé par un arrêt */ }
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  };
});
const errors = [];
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load|400/.test(m.text())) errors.push(m.text()); });
const booted = () => page.waitForFunction(() => { const o = document.getElementById('boot-overlay'); return !o || getComputedStyle(o).opacity === '0'; });
await page.goto(dist);
await page.waitForSelector('#composer-text');
await booted();

const idle = () => page.waitForFunction(() => !sending && !_sendResolving && !_activeGenerations.size);
const type = async (text) => { await page.fill('#composer-text', text); await page.focus('#composer-text'); await page.keyboard.press('Escape'); await page.focus('#composer-text'); await page.keyboard.press('Enter'); };
const send = async (text) => { await type(text); await page.waitForFunction((t) => currentThread.some((m) => m.content === t), text); };
// Avant un rechargement : le fil affiché est validé dans IndexedDB. Le script enchaîne
// en 30 ms, la validation en prend parfois 40 : le rechargement annulait l'écriture.
const stored = () => page.waitForFunction(async () => {
  const db = await openConvDB();
  const rec = await new Promise((r) => { const q = db.transaction('conversations').objectStore('conversations').get(currentConvId); q.onsuccess = () => r(q.result); });
  return !!rec && rec.messages.length === currentThread.length;
});
const asideIdle = () => page.waitForFunction(() => asideItems(currentConvId).length && !asidePending(currentConvId));
const settled = () => page.waitForFunction(() => { const d = document.getElementById('dock'); return d.offsetWidth === (dockVisible() ? _dockW : 0); });
const thread = () => page.evaluate(() => currentThread.map((m) => m.content));
const vis = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => !e.hidden && e.getClientRects().length && getComputedStyle(e).visibility === 'visible').map((e) => e.textContent.trim()), sel);
const hold = (name) => page.evaluate((n) => { window[n] = new Promise((r) => { window[n + 'Go'] = () => { window[n] = null; r(); }; }); }, name);
const release = (name) => page.evaluate((n) => window[n + 'Go'](), name);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shot = async (name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, name + '.png') }); } };

console.log('\n1. Sans conversation');
await type('/btw hors sujet');
check('refus dit sous la saisie, texte gardé', (await vis('#composer-error')).length === 1 && (await page.inputValue('#composer-text')) === '/btw hors sujet');
check('rien envoyé, aucun onglet Aparté', (await page.evaluate(() => __aside.length)) === 0 && (await vis('#dock-tab-aside')).length === 0);

console.log('\n2. Au repos');
await send('Alpha'); await idle();
const before = await thread();
await type('/btw Pourquoi alpha ?');
await asideIdle(); await settled();
check('la réponse s\'affiche dans le volet', same(await vis('#dock .aside-a .body'), ['Aparté : début fin de réponse à « Pourquoi alpha ? ».']), await vis('#dock .aside-a .body'));
check('fil inchangé, zone de saisie vidée', same(await thread(), before) && (await page.inputValue('#composer-text')) === '');
const cmp = await page.evaluate(() => { const m = __main[__main.length - 1], a = __aside[0]; return { sys: m.messages[0].content === a.messages[0].content, tools: !!a.tools && JSON.stringify(m.tools) === JSON.stringify(a.tools), choice: [m.tool_choice, a.tool_choice], roles: a.messages.map((x) => x.role) }; });
check('même message système, mêmes outils, même tool_choice que le fil', cmp.sys && cmp.tools && cmp.choice[0] === cmp.choice[1], cmp);
check('alternance stricte', same(cmp.roles, ['system', 'user', 'assistant', 'user']), cmp.roles);
await page.evaluate(() => { window.__moved = 0; new MutationObserver((l) => l.forEach((m) => { window.__moved += m.removedNodes.length; })).observe(document.getElementById('aside-list'), { childList: true }); });
await page.fill('#aside-text', 'Et ensuite ?'); await page.press('#aside-text', 'Enter');
await page.waitForFunction(() => asideItems(currentConvId).length === 2); await asideIdle();
const second = await page.evaluate(() => __aside[1].messages.map((m) => m.content));
check('le second échange porte le premier, préfixe identique', same(second.slice(0, 4), await page.evaluate(() => __aside[0].messages.map((m) => m.content))) && second.length === 6, second.length);
check('le premier échange n\'est pas réinséré (pas d\'animation rejouée)', (await page.evaluate(() => __moved)) === 0);
await shot('aside-repos');

console.log('\n3. Pendant une génération');
await hold('__hold');
await send('Beta');
await page.waitForFunction(() => streamGenerationFor(currentConvId) && streamGenerationFor(currentConvId).partialContent);
await type('/btw Vite fait'); await asideIdle();
const held = await page.evaluate(() => { const n = currentThread.length; insertAsideIntoThread(); return { sending, disabled: document.getElementById('aside-insert').disabled, same: currentThread.length === n, kept: asideItems(currentConvId).length }; });
check('aparté répondu, génération en vol : insertion refusée, rien de perdu', held.sending && held.disabled && held.same && held.kept === 3, held);
await page.evaluate(() => { window.__silent = true; });
await hold('__holdAside');
await type('/btw Tu en es où ?');
await page.waitForFunction(() => __aside.length === 4);
await page.waitForFunction(() => document.querySelector('#dock .aside-item:last-child .aside-note:not([hidden])'));
check('l\'attente possible est annoncée', (await vis('#dock .aside-note')).some((t) => /une requête à la fois/.test(t)), await vis('#dock .aside-note'));
const mid = await page.evaluate(() => __aside[3].messages.map((m) => [m.role, m.content]));
check('le texte en cours est transmis, marqué inachevé', mid.some(([r, c]) => r === 'assistant' && c === 'Fil : début\n\n[réponse en cours de rédaction]'), mid.map((m) => m[0]));
check('pas de mise en file, génération toujours en vol', await page.evaluate(() => interjectionsFor(currentConvId).length === 0 && sending));
await shot('aside-attente');
await release('__hold'); await idle();
check('le fil finit sa réponse sans l\'aparté', (await thread()).slice(-1)[0] === 'Fil : début fin de réponse à « Beta ».', await thread());
check('la mention d\'attente retombe', (await vis('#dock .aside-note')).every((t) => !/une requête à la fois/.test(t)));
await release('__holdAside'); await asideIdle();
await page.evaluate(() => { window.__silent = false; });
check('insertion possible une fois tout fini', await page.evaluate(() => !document.getElementById('aside-insert').disabled));

console.log('\n4. Outils, erreur, arrêt');
await page.evaluate(() => { window.__asideMode = 'tool'; window.__ran = 0; const c = callTool; callTool = function () { window.__ran++; return c.apply(this, arguments); }; });
const n4 = await page.evaluate(() => __aside.length);
await page.fill('#aside-text', 'Liste mes conversations'); await page.press('#aside-text', 'Enter');
await page.waitForFunction((n) => __aside.length > n, n4); await asideIdle();
const t4 = await page.evaluate((n) => ({ sent: __aside.slice(n).map((b) => !!b.tools), ran: __ran, last: asideItems(currentConvId).slice(-1)[0].a }), n4);
check('appel d\'outil jamais exécuté, un seul rejeu, sans outils', same(t4.sent, [true, false]) && t4.ran === 0 && /Liste mes conv/.test(t4.last) && !/Voici/.test(t4.last), t4);
await page.evaluate(() => { window.__asideMode = 'fail'; });
await page.fill('#aside-text', 'Panne'); await page.press('#aside-text', 'Enter');
await page.waitForFunction(() => asideItems(currentConvId).slice(-1)[0].status === 'error');
check('erreur du serveur affichée', (await vis('#dock .aside-note.is-error')).some((t) => /panne simulée/.test(t)), await vis('#dock .aside-note'));
await page.evaluate(() => { window.__asideMode = ''; });
const count = await page.evaluate(() => asideItems(currentConvId).length);
await page.click('#dock .aside-retry'); await page.waitForFunction(() => asideItems(currentConvId).slice(-1)[0].status === 'done');
check('Réessayer remplace la question en échec', (await page.evaluate(() => asideItems(currentConvId).length)) === count && (await vis('#dock .aside-note.is-error')).length === 0);
await hold('__holdAside');
await page.fill('#aside-text', 'Longue'); await page.press('#aside-text', 'Enter');
await page.waitForFunction(() => asideItems(currentConvId).slice(-1)[0].status === 'streaming');
await page.click('#aside-send');
await page.waitForFunction(() => asideItems(currentConvId).slice(-1)[0].status === 'stopped');
check('arrêt : texte reçu gardé', (await page.evaluate(() => asideItems(currentConvId).slice(-1)[0].a)).startsWith('Aparté : début'));
await release('__holdAside');

console.log('\n5. Navigation');
const A = await page.evaluate(() => currentConvId);
await page.fill('#aside-text', 'brouillon A');
await hold('__holdAside');
await page.evaluate(() => { askAside('Réponse ailleurs'); });
await page.evaluate(() => newConversation());
check('accueil : volet et onglet effacés', (await page.evaluate(() => dockVisible())) === false && (await vis('#dock-tab-aside')).length === 0);
await send('Autre'); await idle(); await settled();
check('autre conversation : aparté vide, brouillon resté chez A', (await vis('#dock .aside-item')).length === 0 && (await page.inputValue('#aside-text')) === '', await page.inputValue('#aside-text'));
await release('__holdAside');
await page.waitForSelector('.toast[data-key^="aside:"]');
check('réponse arrivée ailleurs : signalée', /aparté a sa réponse/.test((await vis('.toast'))[0]), await vis('.toast'));
await page.click('.toast[data-key^="aside:"] .toast-body');
await page.waitForFunction((id) => currentConvId === id && dockShown('aside'), A);
await page.waitForFunction(() => currentThread.length > 2); await settled();
check('le toast ramène à l\'aparté, brouillon compris', (await vis('#dock .aside-a .body')).slice(-1)[0].includes('Réponse ailleurs') && (await page.inputValue('#aside-text')) === 'brouillon A');

console.log('\n6. Sorties');
const exchanges = await page.evaluate(() => asideThreadEntries(asideItems(currentConvId)).map((m) => m.content));
const t6 = await thread();
await page.click('#aside-insert');
check('échanges ajoutés en fin de fil', same(await thread(), t6.concat(exchanges)));
check('à l\'écran aussi, volet fermé, aparté vidé', await page.evaluate((n) => document.querySelectorAll('#thread .msg').length === n && !_dockTab && !asideItems(currentConvId).length, t6.length + exchanges.length));
await page.evaluate(async (id) => { await readConversationFromDB(id); }, A);
await stored(); await page.reload(); await page.waitForSelector('#composer-text'); await booted();
await page.waitForFunction(() => currentThread.length > 2);
check('insertion gardée au rechargement', same(await thread(), t6.concat(exchanges)));
await type('/btw Suite à part'); await asideIdle(); await settled();
await page.click('#aside-fork');
await page.waitForFunction((id) => currentConvId !== id && currentThread.length === 2, A);
const f = await page.evaluate(() => ({ shown: currentThread[0].displayText, content: currentThread[0].content, bubble: document.querySelector('#thread .msg.user .body').textContent.trim(), space: loadConversation(currentConvId).spaceId === activeSpaceId }));
check('nouvelle conversation : question seule à l\'écran, renvoi pour le modèle', f.shown === 'Suite à part' && f.bubble === 'Suite à part' && f.content.includes('[conv_ref:' + A + ']') && f.space, f);
await send('Continue'); await idle();
check('elle se poursuit', (await thread()).length === 4);
await type('/btw Éphémère'); await asideIdle();
await stored(); await page.reload(); await page.waitForSelector('#composer-text'); await booted();
await page.waitForFunction(() => currentThread.length === 4);
check('un aparté non repris disparaît au rechargement', (await page.evaluate(() => _asides.size)) === 0);

console.log('\n7. Bords');
check('/btw refusé en édition d\'un message passé', /ne s'exécute pas en modifiant/.test(await page.evaluate(() => editUserMessage(0, '/btw truc'))));
await type('/btw');
await page.waitForFunction(() => document.activeElement.id === 'aside-text');
check('/btw seul ouvre le volet et y met le curseur', true);
await page.evaluate(() => { window.__asideMode = 'table'; askAside('Un tableau large'); });
await page.waitForFunction(() => document.querySelector('#dock .aside-a .table-bleed')); await asideIdle(); await settled();
const wide = await page.evaluate(() => { const t = document.querySelector('#dock .aside-a .table-bleed'), s = document.getElementById('aside-scroll'); window.__asideMode = ''; return { scrolls: t.scrollWidth - t.clientWidth, over: s.scrollWidth - s.clientWidth }; });
check('tableau large : défile dans son cadre, sans écraser ses colonnes', wide.scrolls > 1 && wide.over <= 0, wide);
await page.evaluate(() => { _inspectEntry = { role: 'tool-ack' }; applyDockWidth(DOCK_MIN_W); syncDock(); });
await settled();
const tabs = await page.evaluate(() => { const c = document.querySelector('.dock-tabs').getBoundingClientRect(); const last = [...document.querySelectorAll('.dock-tab')].filter((t) => !t.hidden).pop().getBoundingClientRect(); return { n: [...document.querySelectorAll('.dock-tab')].filter((t) => !t.hidden).length, over: last.right - c.right }; });
check('quatre onglets tiennent à la largeur minimale', tabs.n === 4 && tabs.over <= 0, tabs);
await shot('aside-etroit');
await page.evaluate(() => { _inspectEntry = null; askAside('À supprimer'); deleteConv(currentConvId); });
check('conversation supprimée : aparté parti avec elle', (await page.evaluate(() => _asides.size)) === 0);
check('aucune erreur console', errors.length === 0, errors);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s) :\n - ` + failures.join('\n - ') : '\nTout est vert.');
process.exit(failures.length ? 1 : 0);
