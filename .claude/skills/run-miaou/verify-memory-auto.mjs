#!/usr/bin/env node
// Mémoire automatique (docs/memory.md, « La passe ») : annonce, déclencheurs, gardes
// relues après l'appel, échecs, signalement (toast, ligne, marque), interrupteurs.
// Le serveur est servi ici : `reply` décide de la réponse à la passe, `hold` la retient.
//
// Usage : node verify-memory-auto.mjs [--headed]      (VERIFY_DIST=<bundle> accepté)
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
const browser = await launchIsolated({ headless: !process.argv.includes('--headed') }, { serve: false, memory: false });
const context = await browser.newContext({ viewport: { width: 1300, height: 900 } });
const errors = [];

const log = [];                 // { kind: 'memory' | 'summary' | 'chat' | 'other', body, end }
let reply = () => ({ elsewhere: false, changes: [] });
let gate = null, chatGate = null, summaryGate = null;
let gates = [];                 // retient les passes une à une, dans l'ordre d'arrivée
const hold = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };
const passes = () => log.filter((c) => c.kind === 'memory');
await context.route('**/models', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'stub-model' }] }) }));
await context.route('**/chat/completions', async (route) => {
  const body = JSON.parse(route.request().postData() || '{}');
  const sys = String((body.messages.find((m) => m.role === 'system') || {}).content || '');
  const kind = body.stream ? 'chat' : sys.startsWith('Tu tiens à jour ce qu') ? 'memory' : /keywords/.test(sys) ? 'summary' : 'other';
  const call = { kind, body, start: Date.now(), end: 0 };
  log.push(call);
  try {
    if (kind === 'chat') {
      if (chatGate) await chatGate.p;
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'data: {"choices":[{"delta":{"content":"Réponse assez longue."}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' });
    } else {
      const own = kind === 'memory' ? gates.shift() : null;
      if (own) await own.p;
      if (kind === 'memory' && gate) await gate.p;
      if (kind === 'summary' && summaryGate) await summaryGate.p;
      const out = kind === 'memory' ? reply(body) : kind === 'summary' ? { summary: 'Un résumé.', keywords: ['x'] } : 'Titre';
      if (out === 'réseau') await route.abort();
      else await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: typeof out === 'string' ? out : JSON.stringify(out) }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } }) });
    }
  } catch (e) { /* page rechargée pendant l'appel */ }
  call.end = Date.now();
});

const booted = async (p) => {
  await p.waitForSelector('#composer-text');
  await p.waitForFunction(() => { const o = document.getElementById('boot-overlay'); return o.classList.contains('boot-done') && getComputedStyle(o).opacity === '0'; });
};
const open = async () => {
  const p = await context.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  await p.goto(dist);
  await booted(p);
  return p;
};
const until = async (label, f) => {
  for (let i = 0; i < 160; i++) { if (await f()) return true; await new Promise((r) => setTimeout(r, 50)); }
  console.log('  …     attente sans suite : ' + label);
  return false;
};
const page = await open();
const toastText = (sel, p = page) => p.evaluate((s) => { const el = document.querySelector('.toast' + s + ':not(.toast-leaving) .toast-text'); return el ? el.textContent : ''; }, sel);
const settings = () => page.evaluate(() => loadSettings());
const visible = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).map((e) => e.textContent.replace(/\s+/g, ' ').trim()), sel);
const state = () => page.evaluate(() => ({ memories: loadMemories(), marks: loadMemoryMarks(), journal: loadMemoryJournal(), proposals: loadMemoryProposals() }));
const clearToasts = async () => {
  await page.evaluate(() => [..._toastLive.keys()].forEach(dismissToast));
  await page.waitForFunction(() => !document.querySelector('.toast'));
};
const FACT = 'On a décidé de partir sur PostgreSQL';
let n = 0;
// Une conversation dont le dernier message utilisateur est neuf.
const conv = (more = {}) => page.evaluate(({ id, more, FACT }) => {
  const now = Date.now();
  saveConversation(Object.assign({ id, title: 'Conversation ' + id, timestamp: now, updatedAt: now, spaceId: DEFAULT_SPACE_ID, messages: [
    { role: 'user', content: 'Message ancien et sans suite.', ts: 1000 }, { role: 'assistant', content: 'Réponse ancienne, assez longue.', ts: 1001 },
    { role: 'user', content: FACT + ' pour ' + id + '.', ts: now }, { role: 'assistant', content: 'Très bien, c\'est compris.', ts: now + 1 }] }, more));
  return id;
}, { id: 'cv' + (++n), more, FACT });
const add = (content, more) => ({ elsewhere: false, changes: [Object.assign({ op: 'add', about: 'subject', scope: 'space', content, quote: FACT, reason: 'Choix arrêté' }, more)] });
const settle = (id, p = page) => p.evaluate((i) => settleConversation(i), id);
const contents = async () => (await state()).memories.filter((m) => !m.suppressed).map((m) => m.content);
const openConv = async (id) => {
  await page.evaluate((i) => selectConv(i, true), id);
  await page.waitForFunction((i) => currentConvId === i && document.querySelectorAll('#thread .msg').length > 0, id);
};

console.log('\nA. Annonce');
check('montrée au démarrage, sans fermeture automatique', /retient désormais de lui-même/.test(await toastText('[data-key="memory-notice"]')) && await page.evaluate(() => _toastLive.get('memory-notice').timer === null));
const since = (await settings()).autoMemorySince;
check('la date d\'activation est posée au même moment', since > Date.now() - 60000);
await page.reload(); await booted(page);
check('rechargée sans avoir été fermée : remontrée, date inchangée', !!(await toastText('[data-key="memory-notice"]')) && (await settings()).autoMemorySince === since, [await toastText('[data-key="memory-notice"]'), (await settings()).autoMemorySince - since]);
await page.click('.toast[data-key="memory-notice"] .toast-x');
await page.reload(); await booted(page);
check('fermée : plus jamais remontrée', !(await toastText('[data-key="memory-notice"]')) && (await settings()).autoMemoryNoticed === true);

console.log('\nB. Une passe');
const c1 = await conv();
await openConv(c1);
reply = () => add('Le projet utilise PostgreSQL.');
summaryGate = hold();
await page.evaluate(() => newConversation());
await until('résumé parti', async () => log.some((c) => c.kind === 'summary'));
await page.waitForTimeout(300);   // de quoi laisser partir une passe qui n'attendrait pas
const early = passes().length;
summaryGate.open(); summaryGate = null;
await until('souvenir écrit', async () => (await contents()).length === 1);
const call = passes()[0];
const sent = call ? call.body.messages[1].content : '';
check('résumé d\'abord, mémoire ensuite, sans se chevaucher', early === 0 && log.filter((c) => c.kind === 'summary').length === 1, early);
check('seul le message neuf part, historique non analysé', sent.includes(FACT) && !sent.includes('Message ancien') && call.body.temperature === 0.2 && !call.body.tools, sent.slice(0, 300));
const s1 = await state(), m1 = s1.memories[0], e1 = s1.journal.entries[0];
check('souvenir et journal : origine, conversation, citation, raison, passe', m1.origin === 'auto' && m1.convId === c1 && m1.quote === FACT && m1.reason === 'Choix arrêté' && e1.by === 'auto' && !!e1.pass && e1.seen === false, [m1, e1]);
check('repère posé sur le dernier message analysé', s1.marks[c1] > since);
check('toast : le texte, puisque l\'Espace est affiché', /Ajouté à la mémoire de MIAOU.*PostgreSQL/.test(await toastText(`[data-key="memory:${c1}"]`)));
await until('usage enregistré', () => page.evaluate(async () => (await readAllUsageStats()).some((r) => r.purpose === 'memory')));
check('consommation : nature memory', await page.evaluate(async () => (await readAllUsageStats()).some((r) => r.purpose === 'memory')));
await settle(c1);
check('rien de neuf : pas de second appel', passes().length === 1, passes().length);

console.log('\nC. Marque et ligne');
const dot = (id) => page.evaluate((i) => { const e = document.getElementById(i); return e.getClientRects().length > 0; }, id);
check('barre latérale : marque', await dot('space-open-new'));
await page.click(`.toast[data-key="memory:${c1}"] .toast-body`);
await page.waitForFunction((i) => currentConvId === i, c1);
await until('ligne', async () => (await visible('#memory-pass')).length === 1);
const line = (await visible('.mem-pass-row'))[0] || '';
check('« Voir » mène à la ligne : changement, raison, Annuler', /Ajouté.*PostgreSQL.*Choix arrêté.*Annuler/.test(line), line);
const inView = await page.evaluate(() => { const l = document.getElementById('memory-pass').getBoundingClientRect(), m = document.getElementById('messages').getBoundingClientRect(), t = document.querySelector('#thread .msg:last-child').getBoundingClientRect(); return { under: l.top >= t.bottom - 1, near: l.top - t.bottom < 60, seen: l.top >= m.top && l.bottom <= m.bottom + 1 }; });
check('ligne sous le dernier message, à l\'écran', inView.under && inView.near && inView.seen, inView);
check('la ligne n\'est pas un message', await page.evaluate(() => currentThread.length === 4 && !document.querySelector('#thread .mem-pass')));
await page.evaluate(() => openSpacePage('memories'));
await until('marque levée', async () => !(await dot('space-open-new')));
check('onglet montré : vu, la carte garde « Nouveau » pendant la visite', /Nouveau/.test((await visible('#space-memory-list .mem-item'))[0]) && (await state()).journal.entries[0].seen === true);
await page.evaluate(() => { selectSpaceTab('files'); selectSpaceTab('memories'); });
check('visite suivante : plus de marque', !/Nouveau/.test((await visible('#space-memory-list .mem-item'))[0]));
await openConv(c1);
await page.reload(); await booted(page);
await until('ligne relue', async () => (await visible('#memory-pass')).length === 1);
check('la ligne survit au rechargement', (await visible('#memory-pass')).length === 1);
const convOfLine = await page.evaluate(() => currentConvId);
await page.evaluate(() => resetToEmpty());
check('accueil : la ligne ne suit pas', (await visible('#memory-pass')).length === 0);
await page.evaluate((id) => openConversation(id), convOfLine);
await until('ligne au retour', async () => (await visible('#memory-pass')).length === 1);
await page.click('.mem-pass-row [data-act="undo"]');
const after = (await state()).memories[0];
check('Annuler : retiré, rétablissable, dit sur la ligne', after.suppressed && after.verdict === 'useless' && /annulé/.test((await visible('.mem-pass-row'))[0]), after);
await page.fill('#composer-text', 'Suite de la discussion en cours.');
await page.click('#send-btn');
await page.waitForFunction(() => !sending && currentThread.length === 6);
check('message suivant : la ligne disparaît', (await visible('#memory-pass')).length === 0);
await until('titrage fini', () => page.evaluate(() => _activeGenerations.size === 0));

console.log('\nD. Réponse vide, déclencheurs');
reply = () => ({ elsewhere: false, changes: [] });
await clearToasts();
const c2 = await conv();
await settle(c2);
check('réponse vide : repère avancé, rien d\'affiché', !!(await state()).marks[c2] && !(await toastText('[data-key^="memory"]')) && !(await contents()).length);
await page.evaluate(() => { upsertSpace({ id: 'sp2', name: 'Bêta', createdAt: Date.now() }); });
const other = await conv();
for (const [name, act] of [
  ['selectConv', (o) => page.evaluate((i) => selectConv(i, true), o)],
  ['pickSpace', () => page.evaluate(() => pickSpace('sp2'))],
  ['onglet masqué', () => page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); })],
]) {
  await page.evaluate(() => { if (activeSpaceId !== DEFAULT_SPACE_ID) pickSpace(DEFAULT_SPACE_ID); });
  const c = await conv();
  await openConv(c);
  await page.evaluate(() => _settleQueue);
  const before = (await state()).marks[c];
  await act(other);
  const ok = await until(name, async () => !!(await state()).marks[c]);
  check(`déclencheur : ${name}`, !before && ok);
  await page.evaluate(() => { delete document.hidden; });
}
{
  const c = await conv();
  await openConv(c);
  await page.evaluate(() => { const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === IDLE_SUMMARY_MS ? 50 : ms, ...a); armIdleSummaryTimer(); window.setTimeout = real; });
  check('déclencheur : une minute au repos', await until('minuterie', async () => !!(await state()).marks[c]));
}

console.log('\nE. Ce qui bouge pendant l\'appel');
const during = async (label, act, more) => {
  const c = await conv(more);
  const count = passes().length;
  gate = hold();
  reply = () => add('Fait écrit à tort : ' + label);
  const p = page.evaluate((i) => { window.__settled = settleConversation(i); }, c);
  await until('appel parti', async () => passes().length === count + 1);
  await p;
  await act(c);
  gate.open(); gate = null;
  await page.evaluate(() => window.__settled);
  const s = await state();
  check(label + ' : rien n\'est écrit, le repère n\'avance pas', passes().length === count + 1 && !s.memories.some((m) => m.content.includes(label)) && !(s.marks[c] > since), s.marks[c]);
  return c;
};
const movedOne = await during('conversation déplacée', (c) => page.evaluate((i) => persistConversationField(i, { spaceId: 'sp2' }), c));
const gone = await during('conversation supprimée', (c) => page.evaluate((i) => deleteConv(i), c));
check('supprimée : aucun repère laissé', !(gone in (await state()).marks));
await during('Espace coupé', () => page.evaluate(() => upsertSpace(Object.assign(getSpace(DEFAULT_SPACE_ID), { autoMemory: false }))));
await page.evaluate(() => upsertSpace(Object.assign(getSpace(DEFAULT_SPACE_ID), { autoMemory: true })));
await during('résumé supprimé', async (c) => page.evaluate((i) => saveSummary(i, Object.assign({}, getSummaryEntry(i), { suppressed: true })), c));
const busy = await during('génération commencée', async (c) => {
  await openConv(c);
  chatGate = hold();
  await page.fill('#composer-text', 'Un message pendant la passe.');
  await page.click('#send-btn');
  await page.waitForFunction((i) => isGenerating(i), c);
});
const count0 = passes().length;
await settle(busy);
check('génération en cours : pas d\'appel', passes().length === count0);
chatGate.open(); chatGate = null;
await page.waitForFunction((i) => !isGenerating(i) && !sending, busy);
reply = () => add('Le projet garde PostgreSQL.');
await settle(busy);
check('une fois finie : la passe reprend, avec les deux messages', (await contents()).includes('Le projet garde PostgreSQL.') && /Message 2 de l'utilisateur/.test(passes().at(-1).body.messages[1].content));

console.log('\nF. Deux onglets');
reply = () => ({ elsewhere: false, changes: [] });
const peer = await open();
// Son démarrage rattrape la conversation déplacée plus haut : la laisser finir.
await until('rattrapage du second onglet', async () => !!(await state()).marks[movedOne]);
await peer.evaluate(() => _settleQueue);
const c3 = await conv();
await peer.waitForFunction((i) => !!loadConversation(i), c3);
const count1 = passes().length;
const first = hold(), second = hold();
gates = [first, second];
// Deux textes : au même texte, le second serait refusé comme doublon, repère ou pas.
let twin = 0;
reply = () => add('Écrit une seule fois, version ' + (++twin));
await page.evaluate((i) => { window.__settled = settleConversation(i); }, c3);
await peer.evaluate((i) => { window.__settled = settleConversation(i); }, c3);
await until('deux appels', async () => passes().length === count1 + 2);
// L'une finit, l'autre voit son repère, puis reçoit sa réponse : le pire ordre.
const tabs = [page, peer], done = (p) => p.evaluate(() => _settling.size === 0);
first.open();
await until('une passe finie', async () => (await done(page)) || (await done(peer)));
const late = (await done(page)) ? peer : page;
await late.waitForFunction((i) => !!loadMemoryMarks()[i], c3);
second.open();
for (const t of tabs) await t.evaluate(() => window.__settled);
check('deux passes en même temps : une seule écriture', passes().length === count1 + 2 && (await state()).journal.entries.filter((e) => /^Écrit une seule fois/.test((e.after || {}).content || '')).length === 1);
const c4 = await conv();
await page.waitForFunction(() => !!_syncChannel);
await peer.evaluate((i) => startGenerationRelay(i), c4);
await page.waitForFunction((i) => peerGenerating(i), c4).catch(() => {});
const count2 = passes().length;
await settle(c4);
check('génération dans l\'autre onglet, conversation non affichée : pas d\'appel', passes().length === count2);
await peer.evaluate((i) => stopGenerationRelay(i), c4);
await page.waitForFunction((i) => !peerGenerating(i), c4).catch(() => {});
reply = () => ({ elsewhere: false, changes: [] });
await settle(c4);
check('finie là-bas : la passe a lieu', passes().length === count2 + 1);
await peer.close();

console.log('\nG. Échecs');
await clearToasts();
const c5 = await conv();
await openConv(c5);
const count3 = passes().length;
reply = () => 'réseau';
await settle(c5); reply = () => 'pas du JSON'; await settle(c5); reply = () => ({ summary: 'x' }); await settle(c5);
check('réseau, texte illisible, objet sans changes : trois essais, repère immobile, pas de toast', passes().length === count3 + 3 && !(await state()).marks[c5] && !(await toastText('[data-key^="memory"]')), passes().length - count3);
await settle(c5);
check('puis plus rien pour la session', passes().length === count3 + 3);

console.log('\nH. Autre Espace, onglet masqué');
await clearToasts();
reply = () => add('Contenu confidentiel de Bêta.');
const label = () => page.evaluate(() => document.getElementById('space-open-new').getAttribute('aria-label'));
const label0 = await label();
const c6 = await conv({ spaceId: 'sp2' });
await settle(c6);
const t6 = await toastText(`[data-key="memory:${c6}"]`);
check('toast d\'un autre Espace : son nom, pas le contenu', /Bêta/.test(t6) && !/confidentiel/.test(t6), t6);
check('la marque de l\'Espace affiché n\'en compte rien', await label() === label0, [label0, await label()]);
await page.evaluate(() => openSettings('memoire'));
check('Réglages : « 1 nouveauté » sur Bêta', (await visible('#memory-spaces .space-row')).some((t) => /Bêta.*1 nouveauté/.test(t)), await visible('#memory-spaces .space-row'));
await page.evaluate(() => closeSettings());
await clearToasts();
await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));
let k = 0;
reply = () => add('Fait masqué ' + (++k));
await settle(await conv()); await settle(await conv());
check('onglet masqué : toast retenu', !(await toastText('[data-key^="memory"]')) && (await contents()).includes('Fait masqué 2'));
await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
const grouped = await toastText('[data-key="memory"]');
check('au retour : un seul toast, groupé', /2 ajouts, d'après 2 conversations/.test(grouped) && await page.evaluate(() => document.querySelectorAll('.toast[data-key^="memory"]').length === 1), grouped);

console.log('\nI. Propositions');
await clearToasts();
reply = () => add('Répondre en français.', { scope: 'profile', about: 'user' });
const c7 = await conv();
await settle(c7);
check('profil : proposé, rien d\'écrit', (await state()).proposals.length === 1 && !(await contents()).includes('Répondre en français.') && /propose pour le profil/.test(await toastText(`[data-key="memory:${c7}"]`)));
await openConv(c7);
await until('ligne', async () => (await visible('.mem-pass-row')).length === 1);
await page.click('.mem-pass-row [data-act="accept"]');
check('acceptée depuis la ligne : dans le profil, la ligne le dit', (await state()).memories.some((m) => m.scope === 'profile' && m.content === 'Répondre en français.') && /Accepté/.test((await visible('.mem-pass-row'))[0] || ''), await visible('.mem-pass-row'));
await page.evaluate(() => { const now = Date.now(); saveMemory({ id: 'juste', content: 'La base est MySQL.', created_at: now, updated_at: now, suppressed: false, scope: DEFAULT_SPACE_ID }); judgeMemory('juste', 'right'); });
reply = () => ({ elsewhere: false, changes: [{ op: 'edit', id: 'juste', content: 'La base est PostgreSQL.', quote: FACT, reason: 'Contredit' }] });
await settle(await conv());
await page.evaluate(() => openSpacePage('memories'));
const prop = (await visible('#space-memory-list .mem-prop'))[0] || '';
check('souvenir jugé juste : correction proposée dans l\'onglet de l\'Espace', /Correction proposée.*MySQL.*PostgreSQL.*le souvenir ne change pas/.test(prop) && (await contents()).includes('La base est MySQL.'), prop);
await page.evaluate(() => { const now = Date.now(); saveMemory({ id: 'gros', content: 'z'.repeat(4000), created_at: now, updated_at: now, suppressed: false, scope: DEFAULT_SPACE_ID }); });
check('place prise par le protégé : dit', (await visible('#space-memory-list .mem-usage-note')).length === 1);
await page.evaluate(() => forgetMemory('gros'));
check('place rendue : la phrase part', (await visible('#space-memory-list .mem-usage-note')).length === 0);

console.log('\nJ. Interrupteurs');
await page.evaluate(() => openSpacePage('settings'));
await page.click('#space-panel-settings .toggle:has(#space-auto-memory)');
reply = () => add('Écrit Espace coupé.');
const count4 = passes().length;
const c8 = await conv();
await settle(c8);
check('Espace coupé : pas d\'appel', passes().length === count4 && (await page.evaluate(() => getSpace(DEFAULT_SPACE_ID).autoMemory)) === false);
await page.evaluate((i) => { _moveSelection.add(i); moveSelectedConversations('sp2'); }, c8);
await settle(c8);
check('déplacée hors d\'un Espace coupé : ce qui y a été écrit n\'est pas analysé', passes().length === count4 && (await state()).marks[c8] > since);
const c9 = await conv();
await page.evaluate(() => { if (activeSpaceId !== DEFAULT_SPACE_ID) pickSpace(DEFAULT_SPACE_ID); openSpacePage('settings'); });
await page.waitForTimeout(5);
await page.click('#space-panel-settings .toggle:has(#space-auto-memory)');
await settle(c9);
check('réactivé : la coupure n\'est pas analysée', passes().length === count4 && (await page.evaluate(() => getSpace(DEFAULT_SPACE_ID).autoMemorySince)) > since);
await page.evaluate(() => openSettings('memoire'));
await page.click('.toggle:has(#set-auto-memory)');
await settle(await conv());
check('interrupteur général coupé : pas d\'appel', passes().length === count4 && (await settings()).autoMemory === false);
await page.evaluate(() => { closeSettings(); openSpacePage('settings'); });
check('la ligne de l\'Espace est grisée, avec le motif', await page.evaluate(() => { const c = document.getElementById('space-auto-memory'), r = c.closest('.check-row'); return c.disabled && !c.checked && getComputedStyle(r.querySelector('.label-col')).opacity < 0.9 && /Désactivée pour tous/.test(r.textContent); }));
const old = (await settings()).autoMemorySince;
await page.evaluate(() => openSettings('memoire'));
await page.click('.toggle:has(#set-auto-memory)');
check('réactivé : date reposée', (await settings()).autoMemory === true && (await settings()).autoMemorySince > old);
await page.evaluate(() => closeSettings());

console.log('\nK. Mode épuré, rattrapage, import');
await page.evaluate(() => setBareMode(true));
const c10 = await conv();
await settle(c10);
check('mode épuré : pas d\'appel', passes().length === count4);
await page.evaluate(() => setBareMode(false));
reply = () => add('Rattrapé au démarrage.');
await page.evaluate(async (i) => { await readConversationFromDB(i); }, c10);
await page.reload(); await booted(page);
check('démarrage : conversation laissée sans analyse, rattrapée', await until('rattrapage', async () => (await contents()).includes('Rattrapé au démarrage.')));
check('et elle seule', passes().length === count4 + 1, passes().length - count4);
await page.evaluate(() => { window.__old = true; applyImportedData({ localStorage: { 'miaou-settings': { autoMemorySince: 5, autoMemoryNoticed: true, theme: 'dark' } }, idb: {} }); });
await page.waitForFunction(() => !window.__old && typeof loadSettings === 'function').catch(() => {});
await booted(page);
const imp = await settings();
check('import : date reposée à maintenant, repères vidés, réglages gardés', imp.autoMemorySince > old && imp.theme === 'dark' && !Object.keys((await state()).marks).length, imp);

check('aucune erreur de page', !errors.length, errors);
await browser.close();
console.log(failures.length ? `\nÉCHEC : ${failures.length}\n- ` + failures.join('\n- ') : '\nTout est vert.');
process.exit(failures.length ? 1 : 0);
