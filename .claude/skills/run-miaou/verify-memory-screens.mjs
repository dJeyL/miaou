#!/usr/bin/env node
// Écrans des souvenirs (docs/memory.md, « Écrans ») : page de l'Espace et Réglages ›
// Mémoire. Provenance, avis, historique et annulation, occupation, propositions,
// saisie épargnée, autre onglet. Gestes faits par clic sur les boutons ; les écritures
// `auto` sont fabriquées par commitMemoryOps.
//
// Usage : node verify-memory-screens.mjs [--headed]      (VERIFY_DIST=<bundle> accepté)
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
const browser = await launchIsolated({ headless: !process.argv.includes('--headed') });
const context = await browser.newContext({ viewport: { width: 1300, height: 900 } });
const errors = [];
const open = async () => {
  const p = await context.newPage();
  p.setDefaultTimeout(5000);
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error' && !/échec d'écriture localStorage/.test(m.text())) errors.push(m.text()); });
  await p.goto(dist);
  await p.waitForSelector('#composer-text');
  await p.waitForFunction(() => { const o = document.getElementById('boot-overlay'); return !o || getComputedStyle(o).opacity === '0'; });
  return p;
};
const page = await open();
const SP = '#space-memory-list', PR = '#memory-list';

// Clic sur un bouton par son texte, dans la carte ou la ligne qui contient `text`. Rend
// faux s'il n'existe pas : le contrôle qui suit rougit, le script continue.
const click = (list, text, name, p = page) => p.evaluate(({ list, text, name }) => {
  const host = [...document.querySelectorAll(`${list} .mem-item, ${list} .mem-log`)].find((e) => e.textContent.includes(text)
    && [...e.querySelectorAll('button')].some((b) => b.textContent === name && b.getClientRects().length));
  const b = host && [...host.querySelectorAll('button')].find((x) => x.textContent === name && x.getClientRects().length);
  if (b) b.click();
  return !!b;
}, { list, text, name });
const visible = (sel, p = page) => p.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).map((e) => e.textContent.trim()), sel);
const card = async (list, text) => (await visible(`${list} .mem-item`)).find((t) => t.includes(text)) || '';
const rowOf = async (list, text) => (await visible(`${list} .mem-log`)).find((t) => t.includes(text)) || '';
const mem = (id) => page.evaluate((id) => loadMemories().find((m) => m.id === id) || null, id);
const fold = async (list, key, on = true) => {
  await page.evaluate(({ list, key, on }) => { const d = document.querySelector(`${list} [data-fold="${key}"]`); if (d && d.open !== on) d.querySelector('summary').click(); }, { list, key, on });
};
const auto = (p, ops, meta = {}) => p.evaluate(({ ops, meta }) => {
  const now = Date.now();
  const r = commitMemoryOps(ops.map((o) => o.op === 'add' ? { op: 'add', entry: { id: o.id, content: o.content, created_at: now, updated_at: now, suppressed: false, scope: o.scope || DEFAULT_SPACE_ID } } : o),
    Object.assign({ by: 'auto', pass: 'p' + now }, meta));
  if (!r.applied.length) throw new Error('rien écrit');
}, { ops, meta });

await page.evaluate(() => {
  const now = Date.now();
  upsertSpace({ id: 'sp2', name: 'Bêta', createdAt: now });
  saveConversation({ id: 'cici', title: 'Conversation d\'ici', timestamp: now, updatedAt: now, spaceId: DEFAULT_SPACE_ID, messages: [{ role: 'user', content: 'x', ts: now }] });
  saveConversation({ id: 'cailleurs', title: 'Titre secret', timestamp: now, updatedAt: now, spaceId: 'sp2', messages: [{ role: 'user', content: 'x', ts: now }] });
  const add = (id, content, scope, more) => saveMemory(Object.assign({ id, content, created_at: now, updated_at: now, suppressed: false, scope }, more));
  add('main', 'Fait main', DEFAULT_SPACE_ID);
  add('prof', 'Fait profil', 'profile');
  commitMemoryOps([{ op: 'add', entry: { id: 'dem', content: 'Fait demandé', created_at: now, updated_at: now, suppressed: false, scope: DEFAULT_SPACE_ID } }], { by: 'model', convId: 'cailleurs' });
});
await auto(page, [{ op: 'add', id: 'a1', content: 'Fait auto un' }], { convId: 'cici', quote: 'mot <b>à</b> mot', reason: 'habitude' });
await auto(page, ['a2', 'a3', 'a4'].map((id) => ({ op: 'add', id, content: 'Fait auto ' + id })), { convId: 'cici' });

console.log('\nA. Cartes');
await page.evaluate(() => openSpacePage('memories'));
const c1 = await card(SP, 'Fait auto un');
check('automatique : origine, conversation, citation en texte, raison', /Retenu automatiquement/.test(c1) && c1.includes('Conversation d\'ici') && c1.includes('mot <b>à</b> mot') && c1.includes('habitude'), c1);
check('automatique : Juste, Faux, Inutile, pas « Oublier »', /Juste.*Faux.*Inutile/.test(c1) && !/Oublier/.test(c1), c1);
const c2 = await card(SP, 'Fait demandé');
check('demandé : « Oublier », pas d\'avis', /À la demande/.test(c2) && /Oublier/.test(c2) && !/Juste/.test(c2), c2);
check('conversation d\'un autre Espace : ni titre ni nom d\'Espace', /déplacée ou supprimée/.test(c2) && !/secret|Bêta/.test(c2), c2);
check('écrit à la main : dit', /Écrit à la main/.test(await card(SP, 'Fait main')));

console.log('\nB. Avis');
const epoch = () => page.evaluate(() => JSON.stringify(loadMemoryJournal().epochs));
const e0 = await epoch();
await click(SP, 'Fait auto un', 'Juste');
check('Juste : allumé et verrouillé, rien au journal, conversations en cours intactes', (await mem('a1')).verdict === 'right' && /verrouillé/.test(await card(SP, 'Fait auto un')) && await epoch() === e0);
await click(SP, 'Fait auto un', 'Juste');
check('Juste, second clic : retiré', !(await mem('a1')).verdict && !/verrouillé/.test(await card(SP, 'Fait auto un')));
await click(SP, 'Fait auto a2', 'Faux'); await click(SP, 'Fait auto a3', 'Inutile'); await click(SP, 'Fait main', 'Oublier');
check('Faux, Inutile, Oublier : partis de la liste', !(await visible(SP + ' > .mem-item')).some((t) => /a2|a3|Fait main/.test(t)) && (await mem('a2')).suppressed === true);
await fold(SP, 'discarded');
const gone = await visible(SP + ' .mem-item.suppressed');
check('repli « Écartés » : un motif chacun', gone.some((t) => /Jugé faux.*a2/.test(t)) && gone.some((t) => /Jugé inutile.*a3/.test(t)) && gone.some((t) => /Oublié.*Fait main/.test(t)), gone);
await click(SP, 'Fait auto a2', 'Rétablir');
check('Rétablir : revenu, repli resté ouvert', !(await mem('a2')).suppressed && (await visible(SP + ' .mem-item.suppressed')).length === 2);
await click(SP, 'Fait auto a3', 'Supprimer');
check('Supprimer : un premier clic ne fait rien', !!(await mem('a3')));
await click(SP, 'Fait auto a3', 'Confirmer\u00a0?');
check('Supprimer, confirmé : effacé, historique compris', await mem('a3') === null && !(await page.evaluate(() => loadMemoryJournal().entries.some((e) => e.memId === 'a3' || JSON.stringify([e.before, e.after]).includes('a3')))));

console.log('\nC. Historique');
await fold(SP, 'log');
check('auteur et avis dits', /MIAOU, automatiquement/.test(await rowOf(SP, 'Fait auto a4')) && (await visible(SP + ' .mem-log')).some((t) => /À la main, jugé faux/.test(t)));
await click(SP, 'Fait auto un', 'Modifier');
await page.fill('#mem-edit-input-a1', 'Fait repris');
await click(SP, 'Conversation d\'ici', 'Enregistrer');
const edited = await mem('a1');
check('Modifier : écrit à la main, sans l\'ancienne citation', edited.content === 'Fait repris' && edited.origin === 'user' && !edited.quote, edited);
const r1 = await rowOf(SP, 'Correction');
check('correction : ancien → nouveau', /Fait auto un → Fait repris/.test(r1), r1);
await click(SP, 'Fait auto un → Fait repris', 'Annuler');
const undone = await mem('a1');
check('Annuler : texte, origine et citation d\'avant', undone.content === 'Fait auto un' && undone.origin === 'auto' && undone.quote === 'mot <b>à</b> mot', undone);
check('ligne « annulé », sans bouton', /annulé$/.test(await rowOf(SP, 'Correction')), await rowOf(SP, 'Correction'));
await page.evaluate(() => editMemory('a4', 'Fait a4 changé'));
const blocked = (await visible(SP + ' .mem-log')).find((t) => t.startsWith('Ajout') && t.includes('Fait auto a4')) || '';
check('modifié depuis : dit, sans bouton', /modifié depuis$/.test(blocked), blocked);
await click(SP, 'Fait auto a2', 'Annuler');
await page.evaluate(() => { for (let i = 0; i < 25; i++) editMemory('a4', 'version ' + i); });
const n0 = (await visible(SP + ' .mem-log')).length;
await page.evaluate((s) => { const b = document.querySelector(s + ' [data-act="log-more"]'); if (b) b.click(); }, SP);
const n1 = (await visible(SP + ' .mem-log')).length;
check('« Afficher les plus anciens »', n0 === 20 && n1 > n0, [n0, n1]);

console.log('\nD. Occupation');
const usage = async () => (await visible(SP + ' .mem-usage')).join().replace(/\s/g, ' ');
const chars = await page.evaluate(() => listMemoryEntries([DEFAULT_SPACE_ID]).reduce((n, e) => n + e.content.length, 0));
check('compte des actifs, sur 4 000', await usage() === chars + ' / 4 000 caractères', [await usage(), chars]);
await auto(page, [{ op: 'add', id: 'gros', content: 'z'.repeat(4100) }]);
check('dépassée : signalée', await page.evaluate((s) => { const u = document.querySelector(s + ' .mem-usage'), t = document.createElement('i'); if (!u) return false; t.style.color = 'var(--err)'; document.body.append(t); const same = getComputedStyle(u).color === getComputedStyle(t).color; t.remove(); return same; }, SP));
await page.evaluate(() => forgetMemory('gros'));

console.log('\nE. Saisie en cours');
await page.fill('#mem-add-input-space-memory-list', 'brouillon');
await page.evaluate(() => { const b = [...document.querySelectorAll('#space-memory-list .mem-item')].find((e) => e.dataset.id === 'dem'); [...b.querySelectorAll('button')].find((x) => x.textContent === 'Modifier').click(); });
await page.fill('#mem-edit-input-dem', 'édition en cours');
await click(SP, 'Fait auto un', 'Juste');
check('geste sur une autre carte : fait, brouillon et édition gardés', (await mem('a1')).verdict === 'right'
  && await page.inputValue('#mem-add-input-space-memory-list') === 'brouillon'
  && await page.evaluate(() => { const a = document.getElementById('mem-edit-input-dem'); return a.getClientRects().length > 0 && a.value; }) === 'édition en cours');
await auto(page, [{ op: 'edit', id: 'a4', content: 'arrivé pendant la saisie' }]);
check('écriture d\'ailleurs : liste épargnée', !(await card(SP, 'arrivé pendant')) && await page.inputValue('#mem-edit-input-dem') === 'édition en cours');
await page.evaluate(() => pickSpace('sp2')); await page.evaluate(() => openSpacePage('memories'));
check('autre Espace : le brouillon n\'y suit pas', await page.inputValue('#mem-add-input-space-memory-list') === '');
await page.evaluate(() => pickSpace(DEFAULT_SPACE_ID)); await page.evaluate(() => openSpacePage('memories'));
await page.evaluate(() => document.querySelector('#space-memory-list button').focus());
await auto(page, [{ op: 'edit', id: 'a4', content: 'bouton focalisé' }]);
check('un bouton qui a le focus ne bloque pas la liste', !!(await card(SP, 'bouton focalisé')));
await page.focus(SP + ' .mem-add-btn'); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
await auto(page, [{ op: 'edit', id: 'a4', content: 'focus clavier' }]);
check('focus clavier retrouvé après le re-rendu', !!(await card(SP, 'focus clavier')) && await page.evaluate(() => document.activeElement.textContent) === 'Ajouter');

console.log('\nF. Réglages : propositions');
const propose = (op, memId, content, convId, copy) => page.evaluate(({ op, memId, content, convId, copy }) => {
  const id = genMemoryProposalId(), before = memId ? loadMemories().find((m) => m.id === memId).content : null, now = Date.now(), ops = [];
  if (copy) ops.push({ op: 'add', entry: { id: copy, content, created_at: now, updated_at: now, suppressed: false, scope: DEFAULT_SPACE_ID } });
  ops.push({ op: 'propose', proposal: { id, spaceId: DEFAULT_SPACE_ID, target: 'profile', op, memId, spaceMemId: copy, before, content } });
  commitMemoryOps(ops, { by: 'model', convId });
}, { op, memId, content, convId, copy });
await propose('add', null, 'Vaut partout', 'cici', 'k1');
await propose('edit', 'prof', 'Fait profil corrigé', 'cailleurs', 'k2');
await page.evaluate(() => openMemoryDrawer());
await page.waitForFunction(() => getComputedStyle(document.getElementById('settings')).opacity === '1');
check('en tête, comptées', (await visible(PR + ' > *'))[0] === 'En attente d\'accord (2)', (await visible(PR + ' > *'))[0]);
const p1 = await card(PR, 'Fait profil corrigé');
check('correction : ancien et nouveau ; autre Espace nommé, titre tu', p1.includes('Fait profilFait profil corrigé') && /depuis l'espace Bêta/.test(p1) && !/secret/.test(p1), p1);
const spaceRow = () => page.evaluate(() => { const r = [...document.querySelectorAll('#memory-spaces .space-row')].find((x) => !x.textContent.includes('Bêta')); return r.querySelector('small').textContent; });
const before = await spaceRow();
await click(PR, 'Vaut partout', 'Accepter');
check('Accepter un ajout : passé au profil', (await mem('k1')).scope === 'profile' && /Vaut partout/.test(await card(PR, 'Vaut partout')));
check('« Par espace » suit, page ouverte', await spaceRow() !== before && parseInt(await spaceRow(), 10) === parseInt(before, 10) - 1, [before, await spaceRow()]);
await click(PR, 'Fait profil corrigé', 'Accepter');
check('Accepter une correction : profil corrigé, copie partie', (await mem('prof')).content === 'Fait profil corrigé' && await mem('k2') === null);
await fold(PR, 'log');
check('historique du profil : les deux, « Proposition acceptée »', (await visible(PR + ' .mem-log')).filter((t) => /Proposition acceptée/.test(t)).length === 2, await visible(PR + ' .mem-log'));
await click(PR, 'Correction', 'Annuler'); await click(PR, 'Passage au profil', 'Annuler');
check('annulées depuis le profil : ancien texte, retour dans l\'Espace', (await mem('prof')).content === 'Fait profil' && (await mem('k1')).scope === 'default');
await propose('remove', 'prof', '', 'cici', null);
await click(PR, 'Retrait proposé', 'Refuser');
check('Refuser : souvenir gardé, carte partie', !(await mem('prof')).suppressed && !(await card(PR, 'Retrait proposé')) && await page.evaluate(() => loadMemoryProposals().some((p) => p.state === 'refused' && p.op === 'remove')));

console.log('\nG. Autre onglet, écriture refusée, lien');
const other = await open();
await other.evaluate(() => openMemoryDrawer());
const seen = (sel, text, want, p) => p.waitForFunction(({ sel, text, want }) => document.querySelector(sel).textContent.includes(text) === want, { sel, text, want }, { timeout: 4000 }).then(() => true, () => false);
await auto(page, [{ op: 'edit', id: 'prof', content: 'Vu d\'ailleurs' }]);
check('l\'autre onglet suit, historique compris', await seen(PR, 'Fait profil → Vu d\'ailleurs', true, other));
const count = await other.evaluate(() => document.querySelector('#memory-spaces small').textContent);
await auto(page, [{ op: 'add', id: 'neuf', content: 'neuf' }]);
check('son compte « Par espace » aussi', await other.waitForFunction((c) => document.querySelector('#memory-spaces small').textContent !== c, count, { timeout: 4000 }).then(() => true, () => false));
await other.close();
await page.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'miaou-memories') throw new DOMException('plein', 'QuotaExceededError'); return window.__set.call(this, k, v); }; });
await click(PR, 'Fait profil → Vu d\'ailleurs', 'Annuler');
check('annulation refusée par le navigateur : dite sur la ligne', /refusé l'écriture/.test(await rowOf(PR, 'Fait profil → Vu')) && (await mem('prof')).content === 'Vu d\'ailleurs', await rowOf(PR, 'Fait profil → Vu'));
await page.evaluate(() => { Storage.prototype.setItem = window.__set; closeSettings(); openSpacePage('memories'); });
await click(SP, 'Fait auto un', 'Conversation d\'ici');
check('le titre ouvre la conversation', await page.waitForFunction(() => currentConvId === 'cici', null, { timeout: 4000 }).then(() => true, () => false));

await page.evaluate(() => { newConversation(); openSpacePage('memories'); });
await page.setViewportSize({ width: 390, height: 800 });
await page.waitForFunction(() => document.documentElement.clientWidth === 390);
await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const wide = await page.evaluate((s) => { const l = document.querySelector(s), r = l.getBoundingClientRect(); return { w: r.width, over: [...l.querySelectorAll('*')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > r.right + 1).map((e) => e.className) }; }, SP);
check('téléphone : rien ne déborde de la liste', wide.w > 0 && wide.w <= 390 && wide.over.length === 0, wide);
check('aucune erreur console', errors.length === 0, errors);
await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s) :\n- ` + failures.join('\n- ') : '\nTout est vert.');
process.exit(failures.length ? 1 : 0);
