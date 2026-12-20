#!/usr/bin/env node
// Vérifie le lot AZ-2 — la bibliothèque sous mode : files__edit, files__write,
// files__promote, versions, défaire / refaire, sur la vraie IDB et le vrai fil.
//
// Scénarios par le modèle (stub SSE, une conversation neuve chacun) :
//   1. Demander : carte (titre, diff, boutons), Modifier → IDB modifiée, ack
//      « Fichier modifié » avec « défaire », rafraîchissement du panneau appelé.
//   2. Demander, Refuser → IDB intacte, texte du refus dans le message tool.
//   3. Fichiers libres : pas de carte, écrit ; défaire → contenu d'avant, ack
//      « défait » + « refaire » ; ligne au modèle au tour suivant ; après
//      rechargement : état persisté, refaire, puis défaire de nouveau.
//   4. Lecture seule : refus qui nomme mode et source, rien écrit, pas de carte.
//   5. Héritage : Espace en Fichiers libres sans surcharge → pas de carte ;
//      surcharge Demander → carte ; plafond de l'Espace à Demander, conversation
//      en Fichiers libres → bornée, carte.
//   6. Herméticité : écran basculé sur un Espace B (lecture seule) pendant la
//      génération lancée dans A → mode et bibliothèque de A.
//   7. Fichier changé par un SECOND ONGLET pendant la question → refus « a
//      changé pendant la question », contenu du second onglet gardé.
//   8. files__write depuis une res_ remplie par js__eval + emit.
//   9. Dépôt en Demander : carte « Ajouter », fichier ajouté ; défaire le retire.
//  10. Défaire après un changement ultérieur (B5) : avertissement, « Défaire
//      quand même », état écrasé rangé en version.
// Appels directs (callInternalTool, sans modèle) :
//  11. Description générée (describeFileIfNeeded) gardée par un files__edit qui
//      n'en passe pas (P2 : écrivain unique, cache à jour).
//  12. Record écrit par l'autre onglet : rechargé en cache (B14), files__edit le
//      trouve (sans cela : « introuvable »).
//  13. Suppression d'un fichier, puis d'un Espace → versions purgées (store relu).
//  14. Export : aucune version dans le zip.
//
// Montage : modèle stubé en SSE, branché sur le CONTENU (tag CONV-X du premier
// message user) ; plan = étapes d'appels d'outils, l'étape k servie quand le
// payload porte k messages assistant à tool_calls (un tour d'outils par étape,
// jamais un compteur de requêtes). `$RES` dans les arguments = premier res_…
// lu dans le dernier message tool. Gate de skill levé par assumeSkillsRead.
// Deux onglets du MÊME contexte (IDB et canal de synchro partagés).
//
// Usage : node verify-library-edit.mjs [--headed]
//         VERIFY_DIST=<chemin de miaou.html> pour rejouer un autre bundle.
import { launchIsolated } from './stub-backend.js';
import { assumeSkillsRead } from './skill-reads.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = process.env.VERIFY_DIST || path.join(repoRoot, 'dist/miaou.html');
const headed = process.argv.includes('--headed');

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (!cond && detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

const NOTES = ['# Réunion', '', 'Lieu : salle Rivoli', 'Budget : 12 000 €', 'Planning : Paul', ''].join('\n');
const NOTES_EDITED = NOTES.replace('Rivoli', 'Opéra');

const initScript = () => {
  if (localStorage.getItem('miaou-settings') === null) {
    localStorage.setItem('miaou-settings', JSON.stringify({
      url: 'http://stub.local/v1', key: 'stub-key', model: 'stub-model', summaryInjectionMode: 'never',
    }));
  }
  window.__sent = [];
  window.__plans = {};
  window.__hold = {};
  window.__held = {};
  const tagOf = (body) => {
    for (const m of (body && body.messages) || []) {
      if (m.role !== 'user') continue;
      const hit = (typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '')).match(/CONV-([A-Z0-9]+)/);
      if (hit) return hit[1];
    }
    return '?';
  };
  const text = (c) => typeof c === 'string' ? c : JSON.stringify(c || '');
  const realFetch = window.fetch.bind(window);
  window.fetch = async function (input, opts) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/chat/completions') < 0) {
      if (url.indexOf('/models') >= 0) return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return realFetch(input, opts);
    }
    let body = {};
    try { body = JSON.parse(opts.body); } catch (e) {}
    if (body.stream !== true) {   // titrage, résumé, description de fichier
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Compte rendu de réunion de travail.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const tag = tagOf(body);
    const msgs = body.messages || [];
    const step = msgs.filter(m => m.role === 'assistant' && (m.tool_calls || []).length).length;
    const toolContents = msgs.filter(m => m.role === 'tool').map(m => text(m.content));
    const plan = window.__plans[tag];
    const call = plan && step < plan.length ? plan[step] : null;
    window.__sent.push({ tag, step, served: !!call, toolContents, all: msgs.map(m => text(m.content)).join('\n') });
    if (call && step === 0 && window.__hold[tag]) {
      window.__held[tag] = true;
      while (window.__hold[tag]) await new Promise(r => setTimeout(r, 30));
    }
    let args = JSON.stringify(call ? call.args : {});
    if (call && args.indexOf('$RES') >= 0) {
      const last = toolContents[toolContents.length - 1] || '';
      const res = (last.match(/res_[a-z0-9]+/) || [])[0] || 'res_absent';
      args = args.split('$RES').join(res);
    }
    const enc = new TextEncoder();
    return new Response(new ReadableStream({
      start(controller) {
        const send = (o) => controller.enqueue(enc.encode('data: ' + JSON.stringify(o) + '\n\n'));
        if (call) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_' + tag + step, type: 'function',
            function: { name: call.name, arguments: args } }] } }] });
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
const watch = (p) => {
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('pageerror', (e) => errors.push(String(e)));
};
const page = await context.newPage();
watch(page);

const helpers = () => {
  window.__mkFile = async (name, text, spaceId, description) => {
    const rec = await storeLibraryFile(spaceId || activeSpaceId, 'text/markdown', name, utf8Encode(text), 'inline', null,
      description === undefined ? 'Fichier de travail.' : description, Date.now(), Math.random);
    return { id: rec.id, ref: libraryRefFromId(rec.id), sha: recordSha256(rec) };
  };
  window.__lib = async (id) => {
    const r = await getResource(id);
    return r ? { text: utf8Decode(r.data), desc: r.description || '', sha: sha256Hex(new Uint8Array(r.data)) } : null;
  };
  window.__spaceModes = (mode, max) => {
    upsertSpace(Object.assign({}, getSpace(DEFAULT_SPACE_ID), { libraryMode: mode, libraryMaxMode: max || 'accept-edits' }));
    syncLocalModeUI();
  };
  window.__refreshCalls = [];
  const realRefresh = refreshVisibleSpaceLibrary;
  window.refreshVisibleSpaceLibrary = function (spaceId, follow) {
    window.__refreshCalls.push(spaceId);
    return realRefresh(spaceId, follow);
  };
};
const boot = async (p) => {
  await p.waitForSelector('#composer-text', { timeout: 10000 });
  await p.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 15000 });
  await assumeSkillsRead(p);
  await p.evaluate(helpers);
};
await page.goto('file://' + distPath);
await boot(page);

const send = async (text) => {
  await page.fill('#composer-text', text);
  await page.press('#composer-text', 'Enter');
};
const newConv = async () => {
  await page.evaluate(() => resetToEmpty());
  await page.waitForFunction(() => currentThread.length === 0);
};
const plan = (tag, steps) => page.evaluate(({ t, v }) => { window.__plans[t] = v; }, { t: tag, v: steps });
const edit = (ref, sha, from, to) => ({ name: 'miaou__files__edit', args: { id: ref, edits: [{ old: from, new: to }], expected_sha256: sha } });
const sentFor = (tag) => page.evaluate((t) => window.__sent.filter(s => s.tag === t), tag);
const lastTool = async (tag) => { const s = await sentFor(tag); const l = s[s.length - 1]; return l ? l.toolContents[l.toolContents.length - 1] || '' : ''; };
const hasCard = () => page.evaluate(() => !!document.querySelector('#thread .mcp-question-wrap'));
const waitCard = () => page.waitForFunction(() => !!document.querySelector('#thread .mcp-question-wrap'), null, { timeout: 8000 });
const waitGenDone = (id) => page.waitForFunction((cid) => !_activeGenerations.has(cid), id, { timeout: 15000 });
const convId = () => page.evaluate(() => currentConvId);
const clickChoice = (label) => page.evaluate((l) => {
  const b = [...document.querySelectorAll('#thread .mcp-question-wrap .mcp-q-actions button')].find(x => x.textContent === l);
  b.click();
}, label);
const card = () => page.evaluate(() => {
  const c = document.querySelector('#thread .mcp-question-wrap');
  return c ? { title: (c.querySelector('.mcp-q-title') || {}).textContent, text: c.textContent,
    buttons: [...c.querySelectorAll('.mcp-q-actions button')].map(b => b.textContent) } : null;
});
const ack = (kind) => page.evaluate((k) => {
  const n = [...document.querySelectorAll('#thread .tool-ack.ack-' + k)].pop();
  if (!n) return null;
  return { label: (n.querySelector('.ack-label') || {}).textContent || '',
    restore: [...n.querySelectorAll(':scope > .ack-local-restore')].map(b => b.textContent + (b.disabled ? '(off)' : '')),
    confirm: n.querySelector(':scope > .ack-local-confirm') ? n.querySelector(':scope > .ack-local-confirm').textContent : null };
}, kind);
// Geste de défaire / refaire sur le dernier ack du genre. `go` : bouton de la
// confirmation (« Défaire » ou « Défaire quand même »), null pour refaire.
const gesture = async (kind, which, go) => {
  await page.evaluate(({ k, w }) => {
    const n = [...document.querySelectorAll('#thread .tool-ack.ack-' + k)].pop();
    [...n.querySelectorAll(':scope > .ack-local-restore')].find(b => b.textContent === w).click();
  }, { k: kind, w: which });
  if (go) {
    await page.waitForFunction((k) => !![...document.querySelectorAll('#thread .tool-ack.ack-' + k)].pop().querySelector(':scope > .ack-local-confirm'), kind);
    const confirmText = (await ack(kind)).confirm;
    await page.evaluate(({ k, g }) => {
      const n = [...document.querySelectorAll('#thread .tool-ack.ack-' + k)].pop();
      [...n.querySelectorAll('.ack-local-confirm-actions button')].find(b => b.textContent === g).click();
    }, { k: kind, g: go });
    return confirmText;
  }
  return null;
};
const waitAck = (kind, re) => page.waitForFunction(({ k, s }) => {
  const n = [...document.querySelectorAll('#thread .tool-ack.ack-' + k)].pop();
  return !!n && new RegExp(s).test(n.textContent);
}, { k: kind, s: re }, { timeout: 8000 });

// ── 1. Demander, Modifier ────────────────────────────────────────────────────
console.log('\n— 1. Demander, Modifier');
await newConv();
await page.evaluate(() => window.__spaceModes('ask'));
const f1 = await page.evaluate((t) => window.__mkFile('reunion.md', t), NOTES);
await plan('ED', [edit(f1.ref, f1.sha, 'salle Rivoli', 'salle Opéra')]);
await send('CONV-ED corrige le lieu.');
await waitCard();
const c1 = await card();
const cid1 = await convId();
check('1. carte « Modifier un fichier de la bibliothèque »', c1.title === 'Modifier un fichier de la bibliothèque', c1.title);
check('1. la carte montre le diff (ligne retirée et ajoutée)', /Lieu : salle Rivoli/.test(c1.text) && /Lieu : salle Opéra/.test(c1.text), c1.text);
check('1. boutons Modifier et Refuser', JSON.stringify(c1.buttons) === '["Modifier","Refuser"]', c1.buttons);
check('1. rien écrit tant que la carte attend', (await page.evaluate((id) => window.__lib(id), f1.id)).text === NOTES);
const pend1 = await ack('file_edited');
check('1. ack en attente « Modification demandée »', !!pend1 && /^Modification demandée/.test(pend1.label), pend1);
await page.evaluate(() => { window.__refreshCalls.length = 0; });
await clickChoice('Modifier');
await waitGenDone(cid1);
const l1 = await page.evaluate((id) => window.__lib(id), f1.id);
check('1. IDB : contenu modifié', l1.text === NOTES_EDITED, l1.text);
const t1 = await lastTool('ED');
check('1. le message tool dit le passage et la nouvelle empreinte', /1 passage remplacé/.test(t1) && t1.indexOf(l1.sha) >= 0, t1);
const a1 = await ack('file_edited');
check('1. ack « Fichier modifié » avec « défaire »', /^Fichier modifié/.test(a1.label) && JSON.stringify(a1.restore) === '["défaire"]', a1);
check('1. rafraîchissement du panneau demandé pour l\'Espace', (await page.evaluate(() => window.__refreshCalls.slice())).includes('default'));

// ── 2. Demander, Refuser ─────────────────────────────────────────────────────
console.log('\n— 2. Demander, Refuser');
await newConv();
const f2 = await page.evaluate((t) => window.__mkFile('refus.md', t), NOTES);
await plan('RF', [edit(f2.ref, f2.sha, 'salle Rivoli', 'salle Opéra')]);
await send('CONV-RF corrige le lieu.');
await waitCard();
const cid2 = await convId();
await clickChoice('Refuser');
await waitGenDone(cid2);
check('2. IDB intacte', (await page.evaluate((id) => window.__lib(id), f2.id)).text === NOTES);
const t2 = await lastTool('RF');
check('2. message tool : refus de l\'utilisateur, ne pas reposer la question',
  /^Refusé par l'utilisateur sur la carte de MIAOU : rien n'a été modifié\./.test(t2) && /ne lui repose pas la question/.test(t2), t2);
const a2 = await ack('file_edited');
check('2. ack « Modification refusée », sans « défaire »', /^Modification refusée/.test(a2.label) && a2.restore.length === 0, a2);

// ── 3. Fichiers libres, défaire, ligne au modèle, rechargement, refaire ─────
console.log('\n— 3. Fichiers libres, défaire / refaire');
await newConv();
await page.evaluate(() => window.__spaceModes('accept-edits'));
const f3 = await page.evaluate((t) => window.__mkFile('libre.md', t), NOTES);
await plan('AE', [edit(f3.ref, f3.sha, 'salle Rivoli', 'salle Opéra')]);
await send('CONV-AE corrige le lieu.');
const cid3 = await convId();
await waitGenDone(cid3);
check('3. aucune carte en Fichiers libres', !(await hasCard()));
check('3. IDB : contenu modifié', (await page.evaluate((id) => window.__lib(id), f3.id)).text === NOTES_EDITED);
await gesture('file_edited', 'défaire', 'Défaire');
await waitAck('file_edited', 'défait');
check('3. défaire : contenu d\'avant en IDB', (await page.evaluate((id) => window.__lib(id), f3.id)).text === NOTES);
const a3 = await ack('file_edited');
check('3. ack « défait » + « refaire »', JSON.stringify(a3.restore) === '["défait","refaire"]', a3);
const NOTE_UNDO = 'L’utilisateur a défait l’appel miaou__files__edit sur « libre.md » (' + f3.ref + ')';
const before3 = (await sentFor('AE')).length;
await send('CONV-AE suite.');
await waitGenDone(cid3);
const s3 = await sentFor('AE');
check('3. ligne au modèle au tour suivant', s3.length === before3 + 1 && s3[s3.length - 1].all.indexOf(NOTE_UNDO) >= 0,
  s3.length ? s3[s3.length - 1].all.slice(-600) : null);
// Le tour du stub finit en quelques ms : recharger aussitôt annule les
// écritures IDB du tour encore en file (dont la prise des lignes), et la base
// rend l'état d'avant (ligne remise deux fois, 1 passage sur 6, mesuré le
// 2026-12-20). Une lecture se range derrière elles : attendre ce terminal-là.
const idbNotes3 = await page.evaluate(async (cid) => {
  const db = await openConvDB();
  const rec = await new Promise(r => { const q = db.transaction('conversations').objectStore('conversations').get(cid); q.onsuccess = () => r(q.result); });
  return rec ? (rec.libraryRestoreNotes || []).length : -1;
}, cid3);
check('3. prémisse : la prise des lignes est écrite en IDB avant le rechargement', idbNotes3 === 0, idbNotes3);
await page.reload();
await boot(page);
await page.evaluate((id) => openConversation(id, true), cid3);
await page.waitForFunction(() => !!document.querySelector('#thread .tool-ack.ack-file_edited .ack-local-restore'), null, { timeout: 10000 });
const a3r = await ack('file_edited');
check('3. après rechargement : « défait » + « refaire » persistés', JSON.stringify(a3r.restore) === '["défait","refaire"]', a3r);
await gesture('file_edited', 'refaire', null);
await waitAck('file_edited', 'défaire');
check('3. refaire : contenu d\'après l\'appel', (await page.evaluate((id) => window.__lib(id), f3.id)).text === NOTES_EDITED);
await gesture('file_edited', 'défaire', 'Défaire');
await waitAck('file_edited', 'défait');
check('3. défaire de nouveau après rechargement', (await page.evaluate((id) => window.__lib(id), f3.id)).text === NOTES);
const before3b = (await sentFor('AE')).length;
await send('CONV-AE encore.');
await waitGenDone(cid3);
const s3b = await sentFor('AE');
const NOTE_REDO = 'L’utilisateur a refait l’appel miaou__files__edit sur « libre.md »';
check('3. lignes du refaire et du second défaire, une fois chacune', s3b.length === before3b + 1
  && s3b[s3b.length - 1].all.split(NOTE_REDO).length === 2 && s3b[s3b.length - 1].all.split(NOTE_UNDO).length === 2,
  { requests: s3b.length - before3b, last: s3b.length ? s3b[s3b.length - 1].all.slice(-900) : null });

// ── 4. Lecture seule ─────────────────────────────────────────────────────────
console.log('\n— 4. Lecture seule');
await newConv();
await page.evaluate(() => window.__spaceModes('read-only'));
const f4 = await page.evaluate((t) => window.__mkFile('lecture.md', t), NOTES);
await plan('RO', [edit(f4.ref, f4.sha, 'salle Rivoli', 'salle Opéra')]);
await send('CONV-RO corrige le lieu.');
const cid4 = await convId();
await waitGenDone(cid4);
check('4. pas de carte', !(await hasCard()));
check('4. IDB intacte', (await page.evaluate((id) => window.__lib(id), f4.id)).text === NOTES);
const t4 = await lastTool('RO');
check('4. refus qui nomme le mode et sa source', t4 === 'La bibliothèque est en lecture seule pour cette conversation (réglage de l\'Espace). Rien n\'a été modifié.', t4);

// ── 5. Héritage et plafond ───────────────────────────────────────────────────
console.log('\n— 5. Héritage et plafond');
const inherit = async (tag, spaceMode, spaceMax, convMode, wantCard) => {
  await newConv();
  await page.evaluate(({ m, x, c }) => { window.__spaceModes(m, x); setLibraryMode(currentConvId, c); }, { m: spaceMode, x: spaceMax, c: convMode });
  const eff = await page.evaluate(() => libraryModeOnScreen());
  const f = await page.evaluate(({ t, n }) => window.__mkFile(n, t), { t: NOTES, n: tag.toLowerCase() + '.md' });
  await plan(tag, [edit(f.ref, f.sha, 'salle Rivoli', 'salle Opéra')]);
  await send('CONV-' + tag + ' corrige le lieu.');
  const cid = await convId();
  if (wantCard) {
    await waitCard();
    const c = await card();
    await clickChoice('Modifier');
    await waitGenDone(cid);
    return { eff, card: c, text: (await page.evaluate((id) => window.__lib(id), f.id)).text };
  }
  await waitGenDone(cid);
  return { eff, card: null, sawCard: await hasCard(), text: (await page.evaluate((id) => window.__lib(id), f.id)).text };
};
const h1 = await inherit('HA', 'accept-edits', 'accept-edits', null, false);
check('5a. Espace en Fichiers libres, sans surcharge : hérité, pas de carte, écrit',
  h1.eff.mode === 'accept-edits' && h1.eff.source === 'space' && !h1.sawCard && h1.text === NOTES_EDITED, h1);
const h2 = await inherit('HB', 'accept-edits', 'accept-edits', 'ask', true);
check('5b. surcharge Demander : carte, puis écrit', h2.eff.mode === 'ask' && h2.eff.source === 'conversation'
  && !!h2.card && h2.text === NOTES_EDITED, h2);
const h3 = await inherit('HC', 'ask', 'ask', 'accept-edits', true);
check('5c. plafond Demander, conversation en Fichiers libres : bornée, carte qui le dit', h3.eff.mode === 'ask' && h3.eff.bounded
  && !!h3.card && /plafond de l'Espace/.test(h3.card.text) && h3.text === NOTES_EDITED, h3);
await page.evaluate(() => setLibraryMode(currentConvId, null));

// ── 6. Herméticité ───────────────────────────────────────────────────────────
console.log('\n— 6. Herméticité : écran basculé pendant la génération');
await newConv();
await page.evaluate(() => {
  window.__spaceModes('accept-edits');
  upsertSpace({ id: 'spc_verify_b', name: 'Espace B', createdAt: Date.now(), libraryMode: 'read-only' });
});
const f6 = await page.evaluate((t) => window.__mkFile('hermetique.md', t), NOTES);
await page.evaluate(() => { window.__hold.HE = true; });
await plan('HE', [edit(f6.ref, f6.sha, 'salle Rivoli', 'salle Opéra')]);
await send('CONV-HE corrige le lieu.');
const cid6 = await convId();
await page.waitForFunction(() => window.__held.HE === true, null, { timeout: 8000 });
await page.evaluate(() => pickSpace('spc_verify_b'));
check('6. prémisse : l\'écran est sur B, en lecture seule', await page.evaluate(() => activeSpaceId === 'spc_verify_b' && libraryModeOnScreen().mode === 'read-only'));
await page.evaluate(() => { window.__hold.HE = false; });
await waitGenDone(cid6);
check('6. le fichier de A est modifié (mode et bibliothèque de A)', (await page.evaluate((id) => window.__lib(id), f6.id)).text === NOTES_EDITED);
const t6 = await lastTool('HE');
check('6. message tool : écrit, ni refus ni « introuvable »', /1 passage remplacé/.test(t6), t6);
await page.evaluate(() => pickSpace(DEFAULT_SPACE_ID));

// ── 7. Fichier changé par un autre onglet pendant la question ───────────────
console.log('\n— 7. Changé pendant la question (second onglet)');
await newConv();
await page.evaluate(() => window.__spaceModes('ask'));
const f7 = await page.evaluate((t) => window.__mkFile('concurrent.md', t), NOTES);
await plan('CH', [edit(f7.ref, f7.sha, 'salle Rivoli', 'salle Opéra')]);
await send('CONV-CH corrige le lieu.');
await waitCard();
const cid7 = await convId();
const page2 = await context.newPage();
watch(page2);
await page2.goto('file://' + distPath);
await boot(page2);
const T7 = NOTES.replace('Paul', 'Lucie');
await page2.evaluate(async ({ id, t }) => {
  const r = await freshLibraryRecord(id);
  await writeLibraryRecord(Object.assign({}, r, { data: utf8Encode(t), size: utf8Encode(t).byteLength }));
}, { id: f7.id, t: T7 });
// L'onglet de la carte reçoit l'éviction (et la relecture, B14) avant la réponse.
await page.waitForFunction(({ id, t }) => { const r = getCachedRecord(id); return !r || utf8Decode(r.data) === t; }, { id: f7.id, t: T7 }, { timeout: 8000 });
await clickChoice('Modifier');
await waitGenDone(cid7);
const t7 = await lastTool('CH');
check('7. message tool : « a changé pendant la question »', t7 === '« concurrent.md » a changé pendant la question : relis-le avant de le modifier. Rien n\'a été modifié.', t7);
check('7. IDB : le contenu du second onglet, intact', (await page.evaluate((id) => window.__lib(id), f7.id)).text === T7);
const a7 = await ack('file_edited');
check('7. ack « Modification non faite », sans « défaire »', /^Modification non faite/.test(a7.label) && a7.restore.length === 0, a7);

// ── 8. files__write depuis une res_ remplie par js__eval + emit ─────────────
console.log('\n— 8. files__write depuis js__eval + emit');
await newConv();
await page.evaluate(() => window.__spaceModes('accept-edits'));
const CSV = 'date,qte\n2026-03-01,5\n2026-01-02,7\n';
const CSV_SORTED = 'date,qte\n2026-01-02,7\n2026-03-01,5\n';
const f8 = await page.evaluate((t) => window.__mkFile('commandes.csv', t), CSV);
await plan('WR', [
  { name: 'miaou__resource__create', args: { content: 'date,qte\n', name: 'tri.csv' } },
  { name: 'miaou__js__eval', args: { code: 'emit("2026-01-02,7\\n"); emit("2026-03-01,5\\n"); "ok"', output_handle: '$RES' } },
  { name: 'miaou__files__write', args: { id: f8.ref, from: '$RES', expected_sha256: f8.sha } },
]);
await send('CONV-WR trie le fichier.');
const cid8 = await convId();
await waitGenDone(cid8);
const t8 = await lastTool('WR');
check('8. message tool : « contenu remplacé par celui de res_… »', /contenu remplacé par celui de res_[a-z0-9]+\./.test(t8), t8);
check('8. IDB : contenu émis par js__eval', (await page.evaluate((id) => window.__lib(id), f8.id)).text === CSV_SORTED);
const a8 = await ack('file_written');
check('8. ack « Fichier remplacé » avec « défaire »', !!a8 && /^Fichier remplacé/.test(a8.label) && JSON.stringify(a8.restore) === '["défaire"]', a8);

// ── 9. Dépôt en Demander ─────────────────────────────────────────────────────
console.log('\n— 9. Dépôt en Demander');
await newConv();
await page.evaluate(() => window.__spaceModes('ask'));
await plan('PR', [
  { name: 'miaou__resource__create', args: { content: '# Glossaire\n- jalon : revue\n', name: 'glossaire.md' } },
  { name: 'miaou__files__promote', args: { ref: '$RES', name: 'glossaire.md', description: 'Glossaire du projet.' } },
]);
await send('CONV-PR garde ça.');
await waitCard();
const cid9 = await convId();
const c9 = await card();
check('9. carte « Ajouter un fichier à la bibliothèque », boutons Ajouter et Refuser',
  c9.title === 'Ajouter un fichier à la bibliothèque' && JSON.stringify(c9.buttons) === '["Ajouter","Refuser"]', c9);
const libGloss = () => page.evaluate(async () => (await getResourcesBySpace(DEFAULT_SPACE_ID)).filter(r => r.name === 'glossaire.md').map(r => ({ id: r.id, desc: r.description })));
check('9. rien déposé tant que la carte attend', (await libGloss()).length === 0);
await clickChoice('Ajouter');
await waitGenDone(cid9);
const g9 = await libGloss();
check('9. déposé une fois, avec sa description', g9.length === 1 && g9[0].desc === 'Glossaire du projet.', g9);
const a9 = await ack('file_promote');
check('9. ack de dépôt avec « défaire »', !!a9 && /^Fichier ajouté à la bibliothèque/.test(a9.label) && JSON.stringify(a9.restore) === '["défaire"]', a9);
await gesture('file_promote', 'défaire', 'Défaire');
await waitAck('file_promote', 'retiré de la bibliothèque');
check('9. défaire le dépôt : fichier retiré', (await libGloss()).length === 0);

// ── 10. Défaire après un changement ultérieur (B5) ──────────────────────────
console.log('\n— 10. Défaire après un changement ultérieur');
await newConv();
await page.evaluate(() => window.__spaceModes('accept-edits'));
const f10 = await page.evaluate((t) => window.__mkFile('b5.md', t), NOTES);
await plan('BV', [edit(f10.ref, f10.sha, 'salle Rivoli', 'salle Opéra')]);
await send('CONV-BV corrige le lieu.');
const cid10 = await convId();
await waitGenDone(cid10);
const T10 = NOTES_EDITED.replace('Paul', 'Lucie');
await page.evaluate(async ({ id, t }) => {
  const r = await freshLibraryRecord(id);
  await writeLibraryRecord(Object.assign({}, r, { data: utf8Encode(t), size: utf8Encode(t).byteLength }), { versionOf: r, reason: 'edit' });
  syncLibraryRestoreUI();
}, { id: f10.id, t: T10 });
const warn10 = await gesture('file_edited', 'défaire', 'Défaire quand même');
check('10. confirmation : « Le fichier a changé depuis cet appel »', /Le fichier a changé depuis cet appel/.test(warn10 || ''), warn10);
await waitAck('file_edited', 'défait');
check('10. contenu d\'avant l\'appel', (await page.evaluate((id) => window.__lib(id), f10.id)).text === NOTES);
const v10 = await page.evaluate(async ({ id, t }) => (await getLibraryVersionsByTarget(id))
  .filter(v => v.reason === 'undo' && utf8Decode(v.data) === t).length, { id: f10.id, t: T10 });
check('10. l\'état écrasé est rangé en version d\'undo', v10 === 1, v10);

// ── 11. Description générée gardée par une édition ──────────────────────────
console.log('\n— 11. Description générée, puis files__edit');
const r11 = await page.evaluate(async (t) => {
  window.__spaceModes('accept-edits');
  const f = await window.__mkFile('decrit.md', t, null, '');
  await describeFileIfNeeded(f.id, null, true);
  const described = await window.__lib(f.id);
  const conv = 'conv_verify_az2_desc';
  saveConversation({ id: conv, title: 'desc', timestamp: 1, messages: [], spaceId: activeSpaceId });
  const r = await callInternalTool('files__edit', { id: f.ref, edits: [{ old: 'Rivoli', new: 'Opéra' }], expected_sha256: described.sha },
    { convId: conv, spaceId: activeSpaceId });
  return { described, after: await window.__lib(f.id), text: r.content[0].text };
}, NOTES);
check('11. prémisse : description générée en IDB', !!r11.described.desc, r11.described);
check('11. l\'édition a eu lieu', /1 passage remplacé/.test(r11.text) && r11.after.text === NOTES_EDITED, r11.text);
check('11. la description générée est gardée', r11.after.desc === r11.described.desc, r11);

// ── 12. Record écrit par l'autre onglet : rechargé, trouvé ──────────────────
console.log('\n— 12. Record écrit par l\'autre onglet (B14)');
const T12 = T7.replace('12 000', '15 000');
await page2.evaluate(async ({ id, t }) => {
  const r = await freshLibraryRecord(id);
  await writeLibraryRecord(Object.assign({}, r, { data: utf8Encode(t), size: utf8Encode(t).byteLength }));
}, { id: f7.id, t: T12 });
const reloaded = await page.waitForFunction(({ id, t }) => { const r = getCachedRecord(id); return !!r && utf8Decode(r.data) === t; },
  { id: f7.id, t: T12 }, { timeout: 5000 }).then(() => true, () => false);
check('12. le record écrit ailleurs revient dans le cache de cet onglet', reloaded);
const r12 = await page.evaluate(async ({ ref, t }) => {
  const conv = 'conv_verify_az2_b14';
  saveConversation({ id: conv, title: 'b14', timestamp: 1, messages: [], spaceId: activeSpaceId });
  const r = await callInternalTool('files__edit', { id: ref, edits: [{ old: 'Lucie', new: 'Anne' }], expected_sha256: sha256Hex(utf8Encode(t)) },
    { convId: conv, spaceId: activeSpaceId });
  return r.content[0].text;
}, { ref: f7.ref, t: T12 });
check('12. files__edit le trouve et l\'écrit', /1 passage remplacé/.test(r12), r12);
await page2.close();

// ── 13. Purges en cascade ────────────────────────────────────────────────────
console.log('\n— 13. Purges des versions');
await page.evaluate((id) => { window.__f3id = id; }, f3.id);
const r13b = await page.evaluate(async () => {
  const before = (await getLibraryVersionsByTarget(window.__f3id)).length;
  const btn = document.createElement('button');
  btn.classList.add('armed');
  onDeleteSpaceFile(btn, window.__f3id, DEFAULT_SPACE_ID);
  for (let i = 0; i < 100 && await getResource(window.__f3id); i++) await new Promise(r => setTimeout(r, 30));
  await new Promise(r => setTimeout(r, 150));
  return { before, gone: !(await getResource(window.__f3id)), after: (await getLibraryVersionsByTarget(window.__f3id)).length };
});
check('13a. prémisse : le fichier avait des versions', r13b.before >= 3, r13b);
check('13a. fichier supprimé → ses versions purgées', r13b.gone && r13b.after === 0, r13b);
const r13c = await page.evaluate(async (t) => {
  const sid = 'spc_verify_purge';
  upsertSpace({ id: sid, name: 'À supprimer', createdAt: Date.now(), libraryMode: 'accept-edits' });
  const f = await window.__mkFile('purge.md', t, sid);
  const conv = 'conv_verify_az2_purge';
  saveConversation({ id: conv, title: 'purge', timestamp: 1, messages: [], spaceId: sid });
  const r = await callInternalTool('files__edit', { id: f.ref, edits: [{ old: 'Rivoli', new: 'Opéra' }], expected_sha256: f.sha }, { convId: conv, spaceId: sid });
  const before = (await getLibraryVersionsByTarget(f.id)).length;
  openSpaceScreen(sid);
  document.getElementById('space-delete-btn').classList.add('armed');
  await onDeleteSpaceScreen();
  for (let i = 0; i < 100 && getSpace(sid); i++) await new Promise(r2 => setTimeout(r2, 30));
  await new Promise(r2 => setTimeout(r2, 150));
  return { edit: r.content[0].text, before, spaceGone: !getSpace(sid), after: (await getLibraryVersionsByTarget(f.id)).length };
}, NOTES);
check('13b. prémisse : le fichier de l\'Espace avait une version', r13c.before === 1, r13c);
check('13b. Espace supprimé → versions de ses fichiers purgées', r13c.spaceGone && r13c.after === 0, r13c);

// ── 14. Export ───────────────────────────────────────────────────────────────
console.log('\n— 14. Export sans versions');
const r14 = await page.evaluate(async (fid) => {
  const versions = await getLibraryVersionsByTarget(fid);
  let zip = null;
  const real = downloadFile;
  window.downloadFile = (name, data) => { zip = data; };
  try { await exportAllData(); } finally { window.downloadFile = real; }
  if (!zip) return { versions: versions.length, zip: false };
  const ff = await ensureFflate();
  const files = ff.unzipSync(zip instanceof Uint8Array ? zip : new Uint8Array(zip));
  const manifest = ff.strFromU8(files['manifest.json']);
  // Un id de version figure légitimement dans le manifeste, sur l'ack qui le
  // cite (`libraryWrite.versionId`, persisté avec la conversation) : ce qu'on
  // cherche, c'est un RECORD de version (objet d'`id` ver_…) ou un membre.
  const ids = new Set(versions.map(v => v.id));
  const records = [];
  const walk = (o) => {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (!o || typeof o !== 'object') return;
    if (typeof o.id === 'string' && ids.has(o.id)) records.push(o.id);
    Object.values(o).forEach(walk);
  };
  walk(JSON.parse(manifest));
  return { versions: versions.length, zip: true, members: Object.keys(files).length,
    leaked: records.concat(Object.keys(files).filter(k => [...ids].some(id => k.indexOf(id) >= 0))),
    cited: [...ids].filter(id => manifest.indexOf(id) >= 0).length,
    hasKey: /"versions"\s*:/.test(manifest) };
}, f10.id);
check('14. prémisse : des versions existent et l\'export a produit un zip', r14.versions >= 2 && r14.zip, r14);
check('14. prémisse : le manifeste cite des versions (acks), le contrôle peut donc les voir', r14.cited >= 1, r14);
check('14. aucun record de version dans le zip', r14.zip && r14.leaked.length === 0 && !r14.hasKey, r14);

check('aucune erreur console', errors.length === 0, errors.slice(0, 5));

await browser.close();
console.log('\n' + (failures.length ? failures.length + ' FAIL' : 'OK') + ' — ' + failures.length + ' échec(s)');
process.exit(failures.length ? 1 : 0);
