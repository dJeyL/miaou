#!/usr/bin/env node
// memory__update de bout en bout, appelé par un modèle (stubé) au fil d'un vrai
// échange — pas par callTool direct :
//
//   A. Le modèle lit l'id du souvenir dans SON contexte (bloc ESPACE du message
//      système), l'appelle, et reçoit « Souvenir corrigé. ». Le stub extrait
//      l'id du payload plutôt que de le connaître d'avance : si l'id servi au
//      modèle ne correspondait pas au stockage, l'appel raterait ici aussi.
//   B. Le stockage a changé pour CE souvenir, et pour lui seul (voisin du même
//      Space et souvenir de profil intacts).
//   C. La liste « Souvenirs » de l'Espace, ouverte à côté du fil pendant
//      l'appel, montre le nouveau contenu sans geste (rafraîchissement au point
//      d'écriture, persistMemories → refreshVisibleMemoryLists). Avant, elle
//      gardait l'ancien jusqu'au prochain rendu.
//   D. Une liste où l'utilisateur a un brouillon n'est PAS re-rendue (sa saisie
//      serait détruite) ; sans brouillon, elle l'est.
//   E. Après reload, le nouveau contenu est toujours là (stockage ET liste).
//   F. Écriture refusée par le navigateur (quota) : l'outil rend un échec, l'écran
//      le dit et garde la saisie. Stockage réellement plein : « Oublier » passe,
//      le journal cède la place (celui-ci ne peut pas rougir sur l'ancien code,
//      qui n'avait pas de journal).
//   G. Annuler depuis l'ack : refusé si le souvenir a changé depuis, possible
//      s'il est revenu à l'état laissé par l'appel.
//   H. Second onglet : sa liste suit, sauf saisie en cours, rattrapée en
//      annulant l'édition.
//   J. Incident du 2026-10-10 : le modèle vise un souvenir de PROFIL. Le profil
//      reste intact, une copie s'écrit dans l'Espace, une proposition attend sous
//      l'ack ; refuser, redemander, accepter, annuler, retirer ; portée fausse.
//   I. Import d'une sauvegarde d'avant le journal : journal, propositions et
//      repères locaux vidés, souvenirs repris.
//
// Usage : node verify-memory-update.mjs [--headed]
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = process.env.VERIFY_DIST || path.join(repoRoot, 'dist/miaou.html');
const headed = process.argv.includes('--headed');

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined && !cond ? '  → ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

const OLD = "L'utilisateur boit du thé le matin.";
const NEW = "L'utilisateur boit du café le matin.";
const NEIGHBOUR = "L'utilisateur range ses notes par projet.";
const PROFILE = "L'utilisateur préfère des réponses courtes.";

const browser = await launchIsolated({ headless: !headed }, { serve: false });
const context = await browser.newContext({ viewport: { width: 1300, height: 900 } });
const page = await context.newPage();
const consoleErrors = [];
// Un refus d'écriture (F) est journalisé par l'application : attendu là, compté à part.
const refusedWrites = [];
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  (/échec d'écriture localStorage/.test(m.text()) ? refusedWrites : consoleErrors).push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(String(e)));

// ── Modèle stubé ────────────────────────────────────────────────────────────
// Tour discriminé sur le CONTENU (présence d'un role:'tool'), jamais sur un
// compteur : titrage et résumé passent aussi par ici (SKILL.md).
// `target`/`content` : ce que le modèle corrige, et par quoi, au prochain tour d'appel ;
// `tool`/`scope` : par quel outil, et la portée qu'il déclare.
const stub = { toolTurns: 0, seenId: null, toolResult: null, target: "L'utilisateur boit du thé", content: NEW, tool: 'update', scope: 'space' };
await context.route('**/chat/completions', async (route) => {
  let body = {};
  try { body = JSON.parse(route.request().postData() || '{}'); } catch { /* illisible */ }
  if (!body.stream) {
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Titre' } }] }) });
    return;
  }
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const sse = (o) => 'data: ' + JSON.stringify(o) + '\n\n';
  const toolMsg = msgs.find((m) => m && m.role === 'tool');
  let out;
  if (!toolMsg) {
    stub.toolTurns++;
    const sys = msgs.filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n');
    const line = sys.split('\n').find((l) => l.includes('] ' + stub.target));
    const m = line && line.match(/\[id: ([^\]]+)\]/);
    stub.seenId = m ? m[1] : null;
    const args = JSON.stringify({ id: stub.seenId || 'absent-du-contexte', scope: stub.scope, content: stub.tool === 'update' ? stub.content : undefined });
    out = sse({ choices: [{ delta: { role: 'assistant', content: 'Je corrige.' } }] })
      + sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function',
          function: { name: 'miaou__memory__' + stub.tool, arguments: '' } }] } }] })
      + sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args } }] } }] })
      + sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
      + 'data: [DONE]\n\n';
  } else {
    stub.toolResult = typeof toolMsg.content === 'string' ? toolMsg.content : JSON.stringify(toolMsg.content);
    out = sse({ choices: [{ delta: { role: 'assistant', content: 'C\'est corrigé.' } }] })
      + sse({ choices: [{ delta: {}, finish_reason: 'stop' }] })
      + 'data: [DONE]\n\n';
  }
  await route.fulfill({ status: 200, contentType: 'text/event-stream', body: out });
});
await context.route('**/models', (r) => r.fulfill({ status: 200, contentType: 'application/json',
  body: JSON.stringify({ data: [{ id: 'stub-model' }] }) }));

const boot = async () => {
  await page.waitForSelector('#composer-text', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('.boot-done') !== null, { timeout: 15000 });
};
await page.goto('file://' + distPath);
await boot();

// Fixtures : deux souvenirs dans le Space par défaut, un de profil.
const ids = await page.evaluate(({ OLD, NEIGHBOUR, PROFILE }) => {
  const now = Date.now();
  const mk = (content, scope) => {
    const id = genMemoryId();
    saveMemory({ id, content, created_at: now, updated_at: now, suppressed: false, scope });
    return id;
  };
  return { target: mk(OLD, DEFAULT_SPACE_ID), neighbour: mk(NEIGHBOUR, DEFAULT_SPACE_ID), profile: mk(PROFILE, 'profile') };
}, { OLD, NEIGHBOUR, PROFILE });

// La liste de l'Espace, ouverte AVANT l'échange — c'est elle qu'on regardait.
await page.evaluate(() => openSpacePage('memories'));
// Les cartes seules : l'historique, dessous, garde l'ancien contenu à bon droit.
const listText = () => page.evaluate(() => [...document.querySelectorAll('#space-memory-list > .mem-item')].map((e) => e.textContent).join('|'));
const listVisible = await page.evaluate(() => $('space-memory-list').getClientRects().length > 0);
check('prémisse : liste des souvenirs de l\'Espace visible', listVisible);
check('prémisse : la liste montre l\'ancien contenu', (await listText()).includes(OLD));

// ════════════════════════════════════════════════════════════════════════════
console.log('\nA. Appel par le modèle');
// ════════════════════════════════════════════════════════════════════════════
await page.evaluate(() => newConversation());
await page.fill('#composer-text', 'Corrige : je bois du café, pas du thé.');
await page.click('#send-btn');
await page.waitForFunction(() => document.querySelector('#thread .tool-ack') !== null, { timeout: 10000 });
await page.waitForFunction(() => typeof sending !== 'undefined' && sending === false, { timeout: 15000 });

check('stub sollicité pour le tour d\'appel', stub.toolTurns >= 1, stub.toolTurns);
check('l\'id lu dans le contexte du modèle est celui du stockage', stub.seenId === ids.target, { seen: stub.seenId, stored: ids.target });
check('le modèle reçoit « Souvenir corrigé. »', (stub.toolResult || '').includes('Souvenir corrigé.'), stub.toolResult);
const ackText = await page.evaluate(() => document.querySelector('#thread .tool-ack').textContent);
check('ack : destination, portée, « ancien » → « nouveau »', ackText.includes('mémoire de MIAOU (espace)') && ackText.indexOf('thé') < ackText.indexOf('→') && ackText.indexOf('→') < ackText.indexOf('café') && ackText.includes('→'), ackText);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nB. Stockage');
// ════════════════════════════════════════════════════════════════════════════
const stored = () => page.evaluate(() => Object.fromEntries(loadMemories().map((m) => [m.id, m.content])));
const s1 = await stored();
check('souvenir ciblé réécrit', s1[ids.target] === NEW, s1[ids.target]);
check('voisin du même Space intact', s1[ids.neighbour] === NEIGHBOUR, s1[ids.neighbour]);
check('souvenir de profil intact', s1[ids.profile] === PROFILE, s1[ids.profile]);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nC. Liste ouverte rafraîchie sans geste');
// ════════════════════════════════════════════════════════════════════════════
const t1 = await listText();
check('la liste montre le nouveau contenu', t1.includes(NEW), t1);
check('la liste ne montre plus l\'ancien', !t1.includes(OLD), t1);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nD. Brouillon protégé, puis rafraîchi sans brouillon');
// ════════════════════════════════════════════════════════════════════════════
// Écriture directe par editMemory : même point d'écriture que le handler, seul
// l'état de la liste change entre les deux essais.
const d = await page.evaluate(({ id }) => {
  const input = $('mem-add-input-space-memory-list');
  input.value = 'brouillon en cours';
  input.blur();
  editMemory(id, 'Version pendant le brouillon.');
  const kept = $('mem-add-input-space-memory-list').value;
  const staleWhileDraft = !$('space-memory-list').textContent.includes('Version pendant le brouillon.');
  $('mem-add-input-space-memory-list').value = '';
  editMemory(id, 'Version sans brouillon.');
  const fresh = $('space-memory-list').textContent.includes('Version sans brouillon.');
  return { kept, staleWhileDraft, fresh };
}, { id: ids.target });
check('brouillon conservé pendant une écriture', d.kept === 'brouillon en cours', d.kept);
check('liste NON re-rendue tant qu\'il y a un brouillon', d.staleWhileDraft);
check('liste re-rendue une fois le brouillon vide', d.fresh);
// Retour au contenu posé par le modèle pour le bloc E.
await page.evaluate(({ id, NEW }) => editMemory(id, NEW), { id: ids.target, NEW });

// ════════════════════════════════════════════════════════════════════════════
console.log('\nE. Après reload');
// ════════════════════════════════════════════════════════════════════════════
await page.reload();
await boot();
const s2 = await stored();
check('stockage : nouveau contenu persisté', s2[ids.target] === NEW, s2[ids.target]);
await page.evaluate(() => openSpacePage('memories'));
const t2 = await listText();
check('liste après reload : nouveau contenu', t2.includes(NEW) && !t2.includes(OLD), t2);

// Un échange où le modèle corrige `target` en `content`, dans une conversation neuve.
const ask = async (target, content, tool = 'update', scope = 'space') => {
  stub.target = target; stub.content = content; stub.tool = tool; stub.scope = scope; stub.toolResult = null;
  await page.evaluate(() => newConversation());
  await page.fill('#composer-text', 'Corrige ce souvenir.');
  await page.click('#send-btn');
  await page.waitForFunction(() => document.querySelector('#thread .tool-ack') !== null, null, { timeout: 10000 });
  await page.waitForFunction(() => sending === false, null, { timeout: 15000 });
};
// Le navigateur refuse d'écrire les souvenirs, avec l'erreur d'un vrai quota.
const refuseWrites = (on) => page.evaluate((on) => {
  if (!window.__setItem) window.__setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = on ? function (k, v) {
    if (k === 'miaou-memories') throw new DOMException('plein', 'QuotaExceededError');
    return window.__setItem.call(this, k, v);
  } : window.__setItem;
}, on);
const visibleText = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)]
  .filter((el) => el.getClientRects().length > 0).map((el) => el.textContent).join('|'), sel);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nF. Écriture refusée par le navigateur');
// ════════════════════════════════════════════════════════════════════════════
await refuseWrites(true);
await ask(NEW, 'Contenu refusé.');
check('prémisse : le modèle a visé le bon souvenir', stub.seenId === ids.target, stub.seenId);
check('prémisse : le navigateur a refusé l\'écriture', refusedWrites.length > 0);
check('outil : le modèle reçoit un échec, pas « corrigé »', /non corrigé/.test(stub.toolResult || ''), stub.toolResult);
check('outil : ack en échec, sans « annuler »', await page.evaluate(() =>
  !!document.querySelector('#thread .tool-ack.ack-error') && !document.querySelector('#thread .tool-ack .ack-undo')));
check('stockage inchangé', (await stored())[ids.target] === NEW);

await page.evaluate(() => openSpacePage('memories'));
const ADD = '#mem-add-input-space-memory-list';
await page.fill(ADD, 'Saisie à ne pas perdre.');
await page.evaluate(() => document.querySelector('#space-memory-list .mem-add-btn').click());
check('écran, ajout refusé : saisie gardée', await page.inputValue(ADD) === 'Saisie à ne pas perdre.', await page.inputValue(ADD));
check('écran, ajout refusé : dit sous le champ', /refusé/.test(await visibleText('#space-memory-list .mem-add .cfg-err')));
const card = `#space-memory-list .mem-item[data-id="${ids.target}"]`;
await page.evaluate((id) => startEditMemoryEntry(id), ids.target);
await page.fill('#mem-edit-input-' + ids.target, 'Correction à ne pas perdre.');
await page.evaluate((sel) => document.querySelector(sel + ' .mem-edit-actions .primary').click(), card);
check('écran, correction refusée : saisie gardée, champ ouvert', await page.evaluate((id) => {
  const a = $('mem-edit-input-' + id);
  return !!a && a.getClientRects().length > 0 && a.value === 'Correction à ne pas perdre.';
}, ids.target));
check('écran, correction refusée : dit sur la carte', /refusé/.test(await visibleText(card + ' .cfg-err')));
await refuseWrites(false);
await page.evaluate(() => document.querySelector('#space-memory-list .mem-add-btn').click());
check('écriture de nouveau possible : ajouté, message parti', (await listText()).includes('Saisie à ne pas perdre.')
  && await visibleText('#space-memory-list .cfg-err') === '' && await page.inputValue(ADD) === '');
await page.evaluate(() => dismissToast('local-quota'));

const full = await page.evaluate(({ id }) => {
  let pad = 'x'.repeat(1024 * 1024), fill = '';
  while (pad.length) {
    try { localStorage.setItem('miaou-fill', fill + pad); fill += pad; }
    catch (e) { pad = pad.slice(0, Math.floor(pad.length / 2)); }
  }
  let isFull = false;
  try { localStorage.setItem('miaou-fill-probe', 'x'); localStorage.removeItem('miaou-fill-probe'); } catch (e) { isFull = true; }
  document.querySelector(`#space-memory-list .mem-item[data-id="${id}"] .danger`).click();
  const suppressed = !!loadMemories().find((m) => m.id === id).suppressed;
  localStorage.removeItem('miaou-fill');
  return { isFull, suppressed };
}, { id: ids.neighbour });
check('prémisse : stockage réellement plein', full.isFull);
check('stockage plein : « Oublier » passe quand même', full.suppressed);

// ════════════════════════════════════════════════════════════════════════════
console.log('\nG. Annuler après une modification');
// ════════════════════════════════════════════════════════════════════════════
const BY_MODEL = "L'utilisateur boit du thé vert.", BY_HAND = "L'utilisateur ne boit que de l'eau.";
await ask(NEW, BY_MODEL);
check('prémisse : correction du modèle faite', (await stored())[ids.target] === BY_MODEL, await stored());
await page.evaluate(({ id, c }) => { editMemory(id, c); }, { id: ids.target, c: BY_HAND });
await page.click('#thread .tool-ack .ack-undo');
check('modification postérieure gardée', (await stored())[ids.target] === BY_HAND, (await stored())[ids.target]);
check('refus dit sur la ligne', /modifié depuis/.test(await visibleText('#thread .tool-ack .ack-undo-refused')));
check('pas marqué « annulé », bouton toujours là', await page.evaluate(() =>
  !document.querySelector('#thread .ack-resolved') && !!document.querySelector('#thread .ack-undo')));
await page.evaluate(({ id, c }) => { editMemory(id, c); }, { id: ids.target, c: BY_MODEL });
if (await page.$('#thread .tool-ack .ack-undo')) await page.click('#thread .tool-ack .ack-undo');
check('revenu à l\'état laissé par l\'appel : annulation faite', (await stored())[ids.target] === NEW, (await stored())[ids.target]);
check('« annulé », refus effacé', await visibleText('#thread .ack-resolved') === 'annulé' && await visibleText('.ack-undo-refused') === '');

// ════════════════════════════════════════════════════════════════════════════
console.log('\nH. Second onglet');
// ════════════════════════════════════════════════════════════════════════════
// État posé ici : cette section ne doit pas hériter d'un échec de G.
await page.evaluate(({ id, c }) => { editMemory(id, c); }, { id: ids.target, c: NEW });
const other = await context.newPage();
other.on('pageerror', (e) => consoleErrors.push('onglet 2 : ' + e));
await other.goto('file://' + distPath);
await other.waitForSelector('#composer-text', { timeout: 15000 });
await other.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 15000 });
await other.evaluate(() => openSpacePage('memories'));
const otherText = () => other.evaluate(() => $('space-memory-list').textContent);
check('prémisse : l\'autre onglet montre le souvenir', (await otherText()).includes(NEW));
const FROM_PEER = 'Écrit par le premier onglet.', DURING_EDIT = 'Écrit pendant une édition.';
await page.evaluate(({ id, c }) => { editMemory(id, c); }, { id: ids.target, c: FROM_PEER });
const followed = await other.waitForFunction((c) => $('space-memory-list').textContent.includes(c), FROM_PEER, { timeout: 4000 }).then(() => true, () => false);
check('sa liste suit sans geste', followed);
await other.evaluate((id) => startEditMemoryEntry(id), ids.target);
await other.fill('#mem-edit-input-' + ids.target, 'saisie en cours');
await page.evaluate(({ id, c }) => { editMemory(id, c); }, { id: ids.target, c: DURING_EDIT });
await other.waitForFunction((c) => localStorage.getItem('miaou-memories').includes(c), DURING_EDIT, { timeout: 4000 });
await other.evaluate(() => new Promise((r) => setTimeout(r, 200)));   // laisse passer l'événement `storage`
check('saisie en cours épargnée', await other.inputValue('#mem-edit-input-' + ids.target) === 'saisie en cours');
await other.evaluate((sel) => document.querySelector(sel + ' .mem-edit-actions .drawer-btn:not(.primary)').click(), card);
check('édition annulée : la liste rattrape l\'écriture', (await otherText()).includes(DURING_EDIT), await otherText());

// ════════════════════════════════════════════════════════════════════════════
console.log('\nJ. Souvenir de profil : proposer, jamais écrire');
// ════════════════════════════════════════════════════════════════════════════
const PROFILE_NEW = "L'utilisateur préfère des réponses détaillées.";
const profileNow = async () => (await stored())[ids.profile];
const copies = () => page.evaluate((c) => loadMemories().filter((m) => !m.suppressed && m.scope !== 'profile' && m.content === c).length, PROFILE_NEW);
const pendingCount = () => page.evaluate(() => JSON.parse(localStorage.getItem('miaou-memory-proposals') || '[]').filter((p) => p.state === 'pending').length);
const rowText = () => visibleText('#thread .ack-proposal-text');
const buttons = () => visibleText('#thread .ack-proposal-btn');
// Clic par le nom du bouton ; absent (ancien code) : rien, et le contrôle suivant rougit.
const decide = (name) => page.evaluate((n) => { const b = [...document.querySelectorAll('#thread .ack-proposal-btn')].find((x) => x.textContent === n); if (b) b.click(); return !!b; }, name);

await ask(PROFILE, PROFILE_NEW, 'update', 'profile');
check('prémisse : le modèle a visé le souvenir de profil', stub.seenId === ids.profile, stub.seenId);
check('incident : le profil reste intact', await profileNow() === PROFILE, await profileNow());
check('incident : une proposition attend', await pendingCount() === 1, await pendingCount());
check('la correction est écrite dans l\'Espace', await copies() === 1, await copies());
check('le modèle sait que ça attend', /ATTEND/.test(stub.toolResult || ''), stub.toolResult);
check('sous l\'ack : la proposition, « accepter » et « refuser »', /proposée/.test(await rowText()) && await buttons() === 'accepter|refuser', [await rowText(), await buttons()]);

await decide('refuser');
check('refusée : profil intact, copie gardée, boutons partis', await profileNow() === PROFILE && await copies() === 1
  && /Refusée/.test(await rowText()) && await buttons() === '', [await rowText(), await buttons()]);
const refusedConv = await page.evaluate(() => currentConvId);

await ask(PROFILE, PROFILE_NEW, 'update', 'profile');
check('redemandée : de nouveau en attente, sans seconde copie', await pendingCount() === 1 && await copies() === 1, [await pendingCount(), await copies()]);
await decide('accepter');
check('acceptée : profil corrigé, copie partie', await profileNow() === PROFILE_NEW && await copies() === 0, [await profileNow(), await copies()]);
check('acceptée : dit, plus rien à cliquer', /Acceptée/.test(await rowText()) && await buttons() === '' && await visibleText('#thread .ack-undo') === '', await rowText());

await page.evaluate((id) => openConversation(id, true), refusedConv);
await page.waitForFunction((id) => currentConvId === id && !!document.querySelector('#thread .tool-ack'), refusedConv, { timeout: 5000 });
check('conversation rouverte : le premier ack dit toujours « refusée »', /Refusée/.test(await rowText()), await rowText());

// Retour au contenu de départ, puis une correction annulée par l'ack.
await page.evaluate(({ id, c }) => { editMemory(id, c); }, { id: ids.profile, c: PROFILE });
await ask(PROFILE, PROFILE_NEW, 'update', 'profile');
if (await page.$('#thread .tool-ack .ack-undo')) await page.click('#thread .tool-ack .ack-undo');
check('« annuler » : copie et proposition parties, profil intact', await copies() === 0 && await pendingCount() === 0
  && await visibleText('#thread .ack-resolved') === 'annulé' && await rowText() === '' && await profileNow() === PROFILE, [await copies(), await pendingCount(), await rowText()]);

const suppressedNow = () => page.evaluate((id) => !!loadMemories().find((m) => m.id === id).suppressed, ids.profile);
await ask(PROFILE, null, 'delete', 'profile');
check('retrait : rien n\'est retiré, une proposition attend, pas d\'« annuler »', !(await suppressedNow()) && await pendingCount() === 1
  && await visibleText('#thread .ack-undo') === '', await rowText());
// Tranchée dans l'autre onglet : la ligne de celui-ci suit.
await other.evaluate(() => { const p = JSON.parse(localStorage.getItem('miaou-memory-proposals') || '[]').find((x) => x.state === 'pending'); if (p) refuseMemoryProposal(p.id); });
check('refusée dans l\'autre onglet : la ligne suit', await page.waitForFunction(() => /Refusé/.test((document.querySelector('#thread .ack-proposal-text') || {}).textContent || ''), null, { timeout: 4000 }).then(() => true, () => false));
await page.evaluate((id) => restoreMemory(id), ids.profile);   // sans effet ici ; remet l'ancien code d'aplomb pour la suite
await ask(PROFILE, null, 'delete', 'profile');
await decide('accepter');
check('retrait accepté : souvenir retiré, la ligne le dit', await suppressedNow() && /retiré du profil/.test(await rowText()), await rowText());
await page.evaluate((id) => restoreMemory(id), ids.profile);

await ask(PROFILE, PROFILE_NEW, 'update', 'space');
check('portée déclarée fausse : refus qui dit la vraie, rien d\'écrit', /scope "profile"/.test(stub.toolResult || '') && await profileNow() === PROFILE
  && await copies() === 0 && await page.evaluate(() => !!document.querySelector('#thread .tool-ack.ack-error')), stub.toolResult);

await other.close();

// ════════════════════════════════════════════════════════════════════════════
console.log('\nI. Import d\'une sauvegarde sans journal');
// ════════════════════════════════════════════════════════════════════════════
const EXTRA = ['miaou-memory-journal', 'miaou-memory-proposals', 'miaou-memory-marks'];
await page.evaluate((keys) => {
  localStorage.setItem(keys[0], JSON.stringify({ entries: [{ id: 'j' }], epochs: {} }));
  localStorage.setItem(keys[1], '[{"id":"p"}]');
  localStorage.setItem(keys[2], '{"c1":5}');
}, EXTRA);
const reloaded = page.waitForEvent('load', { timeout: 15000 });
await page.evaluate((keys) => {
  const payload = buildExportPayload(snapshotLocalStorageForExport(), [], [], [], []);
  for (const k of keys) delete payload.localStorage[k];
  payload.localStorage['miaou-memories'] = [{ id: 'imp', content: 'Souvenir importé.', created_at: 1, updated_at: 1, suppressed: false, scope: 'default' }];
  applyImportedData(payload);
}, EXTRA);
await reloaded;
await boot();
const left = await page.evaluate((keys) => keys.filter((k) => localStorage.getItem(k) !== null), EXTRA);
check('journal, propositions et repères locaux vidés', left.length === 0, left);
check('souvenirs de la sauvegarde repris', Object.keys(await stored()).join() === 'imp', await stored());

check('aucune erreur console', consoleErrors.length === 0, consoleErrors);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s)` : '\nOK — tout passe');
process.exit(failures.length ? 1 : 0);
