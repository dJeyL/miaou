#!/usr/bin/env node
// Lot BC — branches de conversation : éditer ou régénérer garde la suite écartée,
// le sélecteur « ‹ 2/3 › » y revient. Spécification : docs/branches.md.
//
// Modèle factice : chaque réponse porte un numéro d'appel et cite le dernier
// message user, donc deux versions ne se confondent jamais. `__chat` garde les
// corps envoyés ; `__fail` fait échouer l'appel, `__hold` le suspend.
//
// Le dossier de captures (argument facultatif) reçoit l'aspect du sélecteur.
//
// Usage : node verify-branches.mjs [dossier-captures] [--headed]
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
const ctx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
await ctx.addInitScript(() => {
  window.__chat = []; window.__n = 0; window.__fail = false; window.__hold = null;
  const real = window.fetch.bind(window);
  window.fetch = async (input, opts) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/\/v1\/models$/.test(url)) return new Response(JSON.stringify({ data: [{ id: 'stub-model' }] }), { headers: { 'Content-Type': 'application/json' } });
    if (!/\/chat\/completions$/.test(url)) return real(input, opts);
    const body = JSON.parse(opts.body);
    if (!body.stream) {
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '{"summary":"s","keywords":["k"]}' }, finish_reason: 'stop' }] }), { headers: { 'Content-Type': 'application/json' } });
    }
    window.__chat.push(body);
    if (window.__hold) await window.__hold;
    if (window.__fail) return new Response('{"error":{"message":"panne simulée"}}', { status: 500, headers: { 'Content-Type': 'application/json' } });
    const last = body.messages.filter((m) => m.role === 'user').pop();
    const text = 'Réponse ' + (++window.__n) + ' à « ' + String(last.content).trim().split('\n').pop() + ' ».' + (window.__long ? '\n\nParagraphe.'.repeat(window.__long) : '');
    const sse = [{ delta: { content: text } }, { delta: {}, finish_reason: 'stop' }].map((c) => 'data: ' + JSON.stringify({ choices: [c] }) + '\n\n').join('') + 'data: [DONE]\n\n';
    return new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } });
  };
});
const errors = [];
const open = async () => {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load|500/.test(m.text())) errors.push(m.text()); });
  await p.goto(dist);
  await p.waitForSelector('#composer-text');
  await p.waitForFunction(() => { const o = document.getElementById('boot-overlay'); return !o || getComputedStyle(o).opacity === '0'; });
  return p;
};
const page = await open();

const idle = (p = page) => p.waitForFunction(() => !sending && !_sendResolving && !_activeGenerations.size);
const send = async (text) => { await page.fill('#composer-text', text); await page.evaluate(() => onSendBtn()); await page.waitForFunction((t) => currentThread.some((m) => m.role === 'user' && (m.displayText || m.content) === t), text); await idle(); };
const edit = async (i, text) => { await page.evaluate(([i, t]) => editUserMessage(i, t), [i, text]); await idle(); };
const regen = async () => { await page.evaluate(() => regenerateResponse()); await idle(); };
const thread = (p = page) => p.evaluate(() => currentThread.map((m) => m.displayText || m.content));
// Sélecteurs VISIBLES : place (rôle et index de la bulle porteuse), texte, boutons actifs.
const selectors = (p = page) => p.evaluate(() => [...document.querySelectorAll('#thread .msg-branch')].filter((e) => e.getClientRects().length).map((e) => {
  const w = e.closest('.msg');
  return [w.classList.contains('user') ? 'user' : 'assistant', msgIndex(w), e.querySelector('.msg-branch-count').textContent, [...e.querySelectorAll('button')].map((b) => !b.disabled)];
}));
const click = async (at, dir) => {
  const before = await page.evaluate(() => currentThread.length + '|' + JSON.stringify(currentThread));
  await page.click(`#thread .msg-branch[data-at="${at}"] [data-dir="${dir}"]`);
  await page.waitForFunction((b) => currentThread.length + '|' + JSON.stringify(currentThread) !== b, before);
};
const stored = () => page.evaluate(async () => { const id = currentConvId; const r = await readBranchRecord(id); const c = await readConversationFromDB(id); return { rec: r, msgs: c.messages.map((m) => m.displayText || m.content) }; });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log('\n1. Édition');
await send('Alpha'); await send('Beta');
const v1 = await thread();
check('témoin : quatre messages, aucun sélecteur', v1.length === 4 && (await selectors()).length === 0, v1);
await edit(2, 'Beta bis');
const v2 = await thread();
check('la nouvelle suite est à l\'écran', v2.length === 4 && v2[2] === 'Beta bis' && v2[3] !== v1[3], v2);
check('sélecteur 2/2 sur le message édité, seul « précédente » actif', same(await selectors(), [['user', 2, '2/2', [true, false]]]), await selectors());
await click(2, 'prev');
check('précédente : la suite d\'origine revient, texte et réponse', same(await thread(), v1), await thread());
check('sélecteur 1/2, seul « suivante » actif', same(await selectors(), [['user', 2, '1/2', [false, true]]]), await selectors());
let s = await stored();
check('la base suit : fil actif et suite rangée', same(s.msgs, v1) && s.rec.forks[0].alts[1].messages[0].content.includes('Beta bis'), s);
for (let i = 0; i < 2; i++) { await click(2, 'next'); await click(2, 'prev'); }
check('trois allers-retours : fil identique', same(await thread(), v1), await thread());

console.log('\n2. Ce que voit le modèle');
await send('Gamma');
const sent = await page.evaluate(() => JSON.stringify(__chat[__chat.length - 1].messages));
check('le modèle reçoit la branche active, pas l\'autre', sent.includes('Beta') && sent.includes('Gamma') && !sent.includes('Beta bis'));

console.log('\n3. Régénération, bifurcation profonde');
const g1 = await thread();
await regen();
const g2 = await thread();
check('nouvelle réponse, même question', g2.length === 6 && g2[4] === 'Gamma' && g2[5] !== g1[5], g2);
check('un sélecteur par bifurcation', same(await selectors(), [['user', 2, '1/2', [false, true]], ['assistant', 5, '2/2', [true, false]]]), await selectors());
await click(2, 'next');
check('la bifurcation profonde part avec sa branche', same(await thread(), v2) && (await selectors()).length === 1, await selectors());
await click(2, 'prev');
check('elle revient avec elle', same(await thread(), g2) && (await selectors()).length === 2, await selectors());
await click(5, 'prev');
check('première réponse retrouvée', same(await thread(), g1), await thread());

console.log('\n4. Rechargement et second onglet');
await page.waitForTimeout(150);
await page.reload();
await page.waitForFunction(() => currentThread.length > 0 && !!document.querySelector('.msg-branch'));
await page.waitForFunction(() => getComputedStyle(document.getElementById('boot-overlay')).opacity === '0');
check('fil et sélecteurs après rechargement', same(await thread(), g1) && same((await selectors()).map((x) => x[2]), ['1/2', '1/2']), await selectors());
const convId = await page.evaluate(() => currentConvId);
const other = await open();
await other.evaluate((id) => openConversation(id, true), convId);
await other.waitForFunction(() => document.querySelectorAll('.msg-branch').length === 2);
await click(2, 'next');
await other.waitForFunction(() => currentThread.length === 4);
check('l\'autre onglet suit', same(await thread(other), v2) && same((await selectors(other)).map((x) => x[2]), ['2/2']), await selectors(other));
await other.close();
await click(2, 'prev');

console.log('\n5. Occupation');
await page.evaluate(() => { __hold = new Promise((r) => { window.__release = r; }); });
await page.fill('#composer-text', 'Delta');
await page.evaluate(() => { onSendBtn(); });
await page.waitForFunction(() => sending);
const busy = await selectors();
check('pendant une génération : sélecteurs présents, inertes', busy.length === 2 && busy.every((x) => !x[3][0] && !x[3][1]), busy);
check('et le geste est refusé', await page.evaluate(() => switchThreadBranch(2, 1)) === false);
await page.evaluate(() => { __release(); __hold = null; });
await idle();
check('actifs de nouveau ensuite', (await selectors()).every((x) => x[3][0] || x[3][1]), await selectors());
await page.evaluate(() => { window.__realHWA = window.hasWorkingAgent; window.hasWorkingAgent = () => true; syncLastAssistantActions(); });
check('agent au travail : sélecteurs inertes', (await selectors()).every((x) => !x[3][0] && !x[3][1]));
await page.evaluate(() => { window.hasWorkingAgent = window.__realHWA; syncLastAssistantActions(); });

console.log('\n6. Régénération en échec');
const f1 = await thread();
await page.evaluate(() => { __fail = true; });
await regen();
await page.evaluate(() => { __fail = false; rerenderCurrentThread(); });
const f2 = await selectors();
check('réponse jamais arrivée : le sélecteur passe sur la question', same(f2[f2.length - 1], ['user', 6, '2/2', [true, false]]), f2);
await click(7, 'prev');
check('la réponse d\'avant revient, la version vide disparaît', same(await thread(), f1) && (await selectors()).length === 2, await selectors());

console.log('\n7. Lecture : position et résumé');
await page.evaluate(() => { __long = 60; });
await regen(); await regen();
await page.evaluate(() => { __long = 0; });
await page.locator('#thread .msg-branch[data-at="7"]').scrollIntoViewIfNeeded();
await page.waitForTimeout(700);   // THREAD_SETTLE_MS : le collage au fond doit être retombé
const topOf = () => page.evaluate(() => document.querySelector('.msg-branch[data-at="7"]').getBoundingClientRect().top);
const t0 = await topOf();
await click(7, 'prev');
await page.waitForTimeout(700);
const t1 = await topOf();
check('le message comparé ne bouge pas à l\'écran', Math.abs(t0 - t1) < 3, [t0, t1]);
if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'branches.png') }); }
await page.evaluate(() => saveSummary(currentConvId, { summary: 's', keywords: [], messageCount: currentThread.length }));
await click(7, 'next');
check('résumé marqué à refaire, à longueur égale', await page.evaluate(() => getSummaryEntry(currentConvId).messageCount) === -1);
await page.focus('#thread .msg-branch[data-at="7"] [data-dir="prev"]');
await page.keyboard.press('Enter');
await page.waitForFunction(() => document.querySelector('.msg-branch[data-at="7"] .msg-branch-count').textContent === '2/3');
check('au clavier, le focus reste sur le sélecteur', await page.waitForFunction(() => document.activeElement.classList.contains('msg-branch-btn'), null, { timeout: 2000 }).then(() => true, () => false));

console.log('\n8. Sauvegarde, puis suppression');
const back = await page.evaluate(async () => {
  const all = await readAllBranchRecords();
  const p = JSON.parse(JSON.stringify(buildExportPayload({}, [], [], await readAllConversationsFromDB(), [], [], all)));
  const got = extractImportedBranches(p, p.idb.conversations.map((c) => c.id));
  await clearIdbStore('branches');
  const emptied = (await readAllBranchRecords()).length;
  await replaceBranchesFromImport(got);
  return { n: all.length, emptied, equal: JSON.stringify(await readAllBranchRecords()) === JSON.stringify(all) };
});
check('aller-retour de sauvegarde identique', back.n === 1 && back.emptied === 0 && back.equal, back);
await page.evaluate((id) => deleteConv(id), convId);
await page.waitForFunction(async (id) => !(await readConversationFromDB(id)), convId);
check('les suites rangées partent avec la conversation', await page.evaluate(async () => (await readAllBranchRecords()).length) === 0);
check('aucune erreur de page', errors.length === 0, errors);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s)` : '\nTout vert');
process.exit(failures.length ? 1 : 0);
