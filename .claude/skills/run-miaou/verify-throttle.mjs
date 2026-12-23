#!/usr/bin/env node
// Limite de débit (throttle.js, lot BH) : ce que l'écran montre d'un 429 daté.
// La porte et les reprises sont testées en pur (tests/test-throttle.js).
// Spécification : docs/throttling.md.
//
// Montage. Le chat est stubé dans la page : chaque requête est aiguillée sur le
// TAG en majuscules de son DERNIER message user, et sert la suite `__plan[tag]`
// (un nombre ou une chaîne = 429 avec ce Retry-After, null = 429 sans, 'ok' =
// réponse) ; suite épuisée = 'ok'. Chaque requête est notée dans `__hits`.
// Attentes réelles, courtes (Retry-After 0 à 3, plus la seconde de marge).
//
// Usage : node verify-throttle.mjs [--headed]
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = 'file://' + (process.env.VERIFY_DIST || path.resolve(here, '../../../dist/miaou.html'));
const failures = [];
const check = (label, ok, got) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + label + (ok || got === undefined ? '' : ' — obtenu : ' + JSON.stringify(got)));
  if (!ok) failures.push(label);
};

const browser = await launchIsolated({ headless: !process.argv.includes('--headed') }, { serve: false });
const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
await ctx.addInitScript(() => {
  window.__plan = {}; window.__hits = []; window.__silent = 0;
  const real = window.fetch.bind(window);
  const json = (o, status, headers) => new Response(JSON.stringify(o), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json' }, headers) });
  window.fetch = async (input, opts) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/\/v1\/models$/.test(url)) return json({ data: [{ id: 'stub-model' }] });
    if (!/\/chat\/completions$/.test(url)) return real(input, opts);
    const body = JSON.parse(opts.body);
    if (!body.stream) { window.__silent++; return json({ choices: [{ message: { role: 'assistant', content: 'Titre' }, finish_reason: 'stop' }] }); }
    const users = body.messages.filter((m) => m.role === 'user');
    const tag = (JSON.stringify(users[users.length - 1].content).match(/\[([A-Z0-9]+)\]/) || [])[1] || '?';
    window.__hits.push({ tag, at: Date.now(), body: opts.body });
    const step = (window.__plan[tag] || []).length ? window.__plan[tag].shift() : 'ok';
    if (step !== 'ok') return json({ error: { message: 'trop vite' } }, 429, step === null ? {} : { 'Retry-After': String(step) });
    const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'Réponse ' + tag }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n';
    return new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } });
  };
});
const errors = [];
const page = await ctx.newPage();
page.setDefaultTimeout(8000);
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(dist);
await page.waitForSelector('#composer-text');
await page.waitForFunction(() => { const o = document.getElementById('boot-overlay'); return !o || getComputedStyle(o).opacity === '0'; });
// Chien de garde raccourci : armé pendant l'attente, il ouvrirait la modale de silence.
await page.evaluate(() => {
  const st = window.setTimeout, W = STREAM_IDLE_TIMEOUT_MS;
  window.__watchdogs = 0; window.__stalls = 0;
  window.setTimeout = (fn, ms, ...r) => { if (ms === W) { window.__watchdogs++; ms = 700; } return st(fn, ms, ...r); };
  setInterval(() => { if (document.getElementById('stall-dialog').open) window.__stalls++; }, 50);
});

const make = (id) => page.evaluate((id) => saveConversation({ id, title: 'Conv ' + id, timestamp: Date.now(), updatedAt: Date.now(), spaceId: DEFAULT_SPACE_ID,
  messages: [{ role: 'user', content: 'Une question assez longue ici.' }, { role: 'assistant', content: 'Une réponse assez longue ici.' }] }), id);
const open = async (id) => { await page.evaluate((id) => selectConv(id), id); await page.waitForFunction((id) => currentConvId === id && currentThread.length > 0, id); };
const plan = (tag, steps) => page.evaluate(([t, s]) => { window.__plan[t] = s; }, [tag, steps]);
const send = async (tag) => {
  await page.fill('#composer-text', '[' + tag + '] message de test');
  await page.evaluate(() => { onSendBtn(); });
};
const hits = (tag) => page.evaluate((t) => window.__hits.filter((h) => h.tag === t), tag);
// textContent et non innerText : `.msg` est en content-visibility: auto, un message
// que le navigateur n'a pas encore peint a un innerText vide.
const row = () => page.evaluate(() => {
  const all = [...document.querySelectorAll('#thread .throttle')];
  if (!all.length) return null;
  const el = all[0], r = el.getBoundingClientRect(), th = el.closest('.msg').getBoundingClientRect();
  const vis = (n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility === 'visible';
  return { n: all.length, text: el.querySelector('.throttle-state').textContent.replace(/\s+/g, ' ').trim(), waiters: document.querySelectorAll('#thread .waiter').length,
    btns: [...el.querySelectorAll('button')].filter(vis).map((b) => b.textContent), inside: r.left >= th.left - 1 && r.right <= th.right + 1 && r.height > 0,
    kids: [...el.querySelectorAll('button, .throttle-state')].every((k) => { const b = k.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; }), last: !!el.closest('.msg').matches('#thread .msg:last-of-type') };
});
const waitRow = () => page.waitForFunction(() => document.querySelector('#thread .throttle'));
const idle = (id) => page.waitForFunction((id) => !isGenerating(id), id);
const lastBody = () => page.evaluate(() => { const b = [...document.querySelectorAll('#thread .msg.assistant .body')].pop(); return { text: b.textContent, err: b.classList.contains('msg-error') }; });
const toasts = () => page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const reopen = () => page.evaluate(() => { _throttleGates.forEach((g) => clearTimeout(g.timer)); _throttleGates.clear(); });

// ── A. Attente puis reprise ─────────────────────────────────────────────────
await make('ca'); await open('ca'); await plan('AA', [3]); await send('AA'); await waitRow();
let r = await row();
check('A. la ligne dit la limite et le compte à rebours', /^Limite de débit atteinte, reprise dans 0:0[1-4]$/.test(r.text), r);
check('A. une seule ligne, à la place du patienteur', r.n === 1 && r.waiters === 0, r);
check('A. les deux boutons sont visibles', r.btns.join('|') === 'Réessayer maintenant|Abandonner', r.btns);
check('A. la ligne tient dans la bulle', r.inside && r.kids, r);
const ph = await page.evaluate(() => document.getElementById('composer-text').placeholder);
check('A. le composer annonce l\'attente et garde la file', /^Le serveur .*Entrée ajoute à la file/.test(ph), ph);
const first = r.text;
await page.waitForFunction((t) => { const e = document.querySelector('#thread .throttle-state'); return e && e.textContent.replace(/\s+/g, ' ').trim() !== t; }, first);
const second = (await row()) || {};
check('A. le compte à rebours descend', Number(String(second.text).slice(-1)) < Number(first.slice(-1)), [first, second.text]);
await idle('ca');
let h = await hits('AA');
check('A. la même requête est repartie, une fois', h.length === 2 && h[0].body === h[1].body, h.length);
check('A. après l\'attente demandée, pas avant', h[1].at - h[0].at >= 3900, h[1].at - h[0].at);
check('A. la réponse remplace la ligne', (await row()) === null && /Réponse AA/.test((await lastBody()).text), await lastBody());
const ms = await page.evaluate(() => (currentThread[currentThread.length - 1].metrics || {}).ms);
check('A. la durée de la réponse ne compte pas l\'attente', typeof ms === 'number' && ms < 1500, ms);
check('A. aucun toast de refus', !(await toasts()).some((t) => /refusé la requête/.test(t)), await toasts());
const wd = await page.evaluate(() => [window.__watchdogs, window.__stalls]);
check('A. chien de garde raccourci (prémisse), et jamais de modale de silence', wd[0] > 0 && wd[1] === 0, wd);

// ── B. Deux conversations, aller-retour ─────────────────────────────────────
await make('cb'); await make('cc');
await open('cb'); await plan('BB', [3]); await send('BB'); await waitRow();
await open('cc');
check('B. la ligne ne suit pas l\'écran', (await row()) === null);
await send('CC'); await waitRow();
check('B. l\'autre conversation attend sans rien envoyer', (await hits('CC')).length === 0 && /^Limite de débit atteinte/.test((await row()).text), await row());
await open('cb');
r = await row();
check('B. de retour, la ligne est là, compte à rebours compris', r && r.n === 1 && /dans 0:0\d$/.test(r.text) && r.waiters === 0, r);
await open('cc');
await idle('cb'); await idle('cc');
const order = await page.evaluate(() => window.__hits.filter((x) => x.tag === 'BB' || x.tag === 'CC').map((x) => x.tag).join());
check('B. la conversation affichée passe en premier', order === 'BB,CC,BB', order);
check('B. chacune a sa réponse', await page.evaluate(() => ['cb', 'cc'].every((id) => loadConversation(id).messages.at(-1).content === 'Réponse ' + (id === 'cb' ? 'BB' : 'CC'))));

// ── C. Réessayer maintenant, focus ──────────────────────────────────────────
await make('cd'); await open('cd'); await plan('DD', [100]); await send('DD'); await waitRow();
await page.focus('#thread .throttle [data-act="retry"]');
await page.evaluate(() => _throttleGates.forEach(notifyThrottleWaiters));
check('C. une mise à jour de la ligne garde le focus', await page.evaluate(() => (document.activeElement.dataset || {}).act) === 'retry');
check('C. au-delà d\'une minute', /dans 1:\d\d$/.test((await row()).text), (await row()).text);
await page.click('#thread .throttle [data-act="retry"]');
await idle('cd');
h = await hits('DD');
check('C. « Réessayer maintenant » repart sans attendre', h.length === 2 && h[1].at - h[0].at < 5000 && /Réponse DD/.test((await lastBody()).text), await lastBody());

// ── D. Abandonner, Stop ─────────────────────────────────────────────────────
for (const [tag, id, sel, name] of [['EE', 'ce', '#thread .throttle [data-act="drop"]', 'Abandonner'], ['FF', 'cf', '#send-btn', 'Stop']]) {
  await make(id); await open(id); await plan(tag, [100]); await send(tag); await waitRow();
  await page.click(sel); await idle(id);
  const b = await lastBody();
  check('D. ' + name + ' : la bulle montre le refus du serveur', b.err && /HTTP 429.*trop vite/.test(b.text), b);
  check('D. ' + name + ' : pas de toast, composer rendu, rien de renvoyé', !(await toasts()).some((t) => /refusé la requête/.test(t))
    && !(await page.evaluate(() => sending)) && (await hits(tag)).length === 1, await toasts());
  await reopen();
}

// ── E. Reprises épuisées ; F. 429 sans date ─────────────────────────────────
await make('cg'); await open('cg'); await plan('GG', [0, 0, 0, 0]); await send('GG');
await page.waitForFunction(() => /reprise 2.sur.3/.test((document.querySelector('#thread .throttle') || {}).textContent || ''));
check('E. la deuxième reprise porte son numéro', /^Toujours limité, reprise 2 sur 3 dans/.test((await row()).text), (await row()).text);
await idle('cg');
let b = await lastBody();
check('E. l\'erreur finale dit la cause probable', b.err && /trop vite.*Compacter/.test(b.text) && (await hits('GG')).length === 4, b);
check('E. et un toast la signale', (await toasts()).some((t) => /refusé la requête/.test(t)), await toasts());
await reopen();
await make('ch'); await open('ch'); await plan('HH', [null]); await send('HH'); await idle('ch');
b = await lastBody();
check('F. 429 sans Retry-After : erreur immédiate, une seule requête', b.err && /trop vite/.test(b.text) && !/Compacter/.test(b.text) && (await hits('HH')).length === 1, b);

// ── G. Aparté ───────────────────────────────────────────────────────────────
await plan('II', [100]);
await page.evaluate(() => { openDock('aside'); askAside('[II] question en aparté'); });
await page.waitForFunction(() => document.querySelector('#aside-list .throttle'));
await page.waitForFunction(() => document.getElementById('dock').offsetWidth === _dockW);
const ga = await page.evaluate(() => { const e = document.querySelector('#aside-list .throttle'), d = document.getElementById('dock').getBoundingClientRect();
  return { vis: e.checkVisibility(), text: e.innerText.replace(/\s+/g, ' '), fits: [...e.querySelectorAll('button, .throttle-state')].every((k) => k.getBoundingClientRect().right <= d.right && k.getBoundingClientRect().left >= d.left) }; });
check('G. l\'aparté montre la même ligne, contenue dans le volet', ga.vis && ga.fits && /Limite de débit atteinte, reprise dans 1:/.test(ga.text), ga);
await page.click('#aside-list .throttle [data-act="drop"]');
await page.waitForFunction(() => !asidePending(currentConvId));
const gn = await page.evaluate(() => document.querySelector('#aside-list .aside-note').textContent);
check('G. « Abandonner » l\'arrête comme son bouton d\'arrêt', /Arrêté avant la réponse/.test(gn) && !/Limite/.test(gn), gn);
await page.evaluate(() => closeDock()); await reopen();

// ── H. Fil sans moitié écran (parent réveillé), ouvert pendant l'attente ────
await page.evaluate(() => { saveConversation({ id: 'cj', title: 'J', timestamp: Date.now(), updatedAt: Date.now(), spaceId: DEFAULT_SPACE_ID, messages: [{ role: 'user', content: '[JJ] tâche' }] }); window.__plan.JJ = [3];
  runDetachedGeneration('cj', loadConversation('cj').messages.slice()); });
await page.waitForFunction(() => { const g = generationFor('cj'); return g && g.throttle; });
await open('cj');
r = await row();
check('H. ouvert pendant l\'attente, le fil montre la ligne', r && r.n === 1 && /dans 0:0\d$/.test(r.text), r);
await idle('cj');
check('H. puis la réponse', /Réponse JJ/.test((await lastBody()).text) && (await row()) === null, await lastBody());

// ── I. Largeur téléphone ────────────────────────────────────────────────────
await page.setViewportSize({ width: 360, height: 740 });
await page.waitForFunction(() => document.getElementById('composer-text').getBoundingClientRect().right <= 360);
await make('ck'); await open('ck'); await plan('KK', [100]); await send('KK'); await waitRow();
r = await row();
check('I. à 360 px, tout tient dans l\'écran', r.inside && r.kids && r.btns.length === 2, r);
await page.evaluate(() => abortStream('ck')); await idle('ck');

check('aucune exception de page', errors.length === 0, errors);
await browser.close();
console.log(failures.length ? '\n' + failures.length + ' échec(s)' : '\nOK');
process.exit(failures.length ? 1 : 0);
