#!/usr/bin/env node
// Lot BD — annotations : passage d'une réponse sélectionné, commenté, envoyé avec
// le message suivant. Spécification : docs/annotations.md.
//
// Modèle factice : réponse à plusieurs paragraphes pour « long », sinon courte.
// `__hold` suspend la réponse après son premier fragment. Sélections faites à la
// vraie souris (triple clic, glisser) là où le geste est le sujet.
//
// Usage : node verify-annotations.mjs [dossier-captures] [--headed]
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const browser = await launchIsolated({ headless: !process.argv.includes('--headed') }, { serve: false });
const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.addInitScript(() => {
  window.__sent = []; window.__hold = null;
  const real = window.fetch.bind(window);
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const LONG = 'Premier paragraphe **important** du texte.\n\nDeuxième paragraphe à commenter.\n\n```js\nconst a = 1;\n```\n\nDernier paragraphe.';
  window.fetch = async (input, opts) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/\/v1\/models$/.test(url)) return json({ data: [{ id: 'stub-model' }] });
    if (!/\/chat\/completions$/.test(url)) return real(input, opts);
    const body = JSON.parse(opts.body);
    if (!body.stream) return json({ choices: [{ message: { role: 'assistant', content: '{"summary":"s","keywords":["k"]}' }, finish_reason: 'stop' }] });
    window.__sent.push(body);
    const hold = window.__hold;
    const enc = new TextEncoder();
    const chunk = (c) => enc.encode('data: ' + JSON.stringify({ choices: [c] }) + '\n\n');
    return new Response(new ReadableStream({
      async start(ctl) {
        ctl.enqueue(chunk({ delta: { content: LONG + '\n\n' } }));
        if (hold) await hold;
        ctl.enqueue(chunk({ delta: { content: 'Fin.' } }));
        ctl.enqueue(chunk({ delta: {}, finish_reason: 'stop' }));
        ctl.enqueue(enc.encode('data: [DONE]\n\n')); ctl.close();
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  };
});
const errors = [];
const page = await ctx.newPage();
page.setDefaultTimeout(8000);
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load/.test(m.text())) errors.push(m.text()); });
const booted = () => page.waitForFunction(() => { const o = document.getElementById('boot-overlay'); return !o || getComputedStyle(o).opacity === '0'; });
await page.goto(dist);
await page.waitForSelector('#composer-text');
await booted();

const idle = () => page.waitForFunction(() => !sending && !_sendResolving && !_activeGenerations.size);
const enter = async (text) => { await page.fill('#composer-text', text); await page.focus('#composer-text'); await page.keyboard.press('Enter'); };
const say = async (text) => { const n = await page.evaluate(() => __sent.length); await enter(text); await page.waitForFunction((k) => __sent.length > k, n); await idle(); };
const btnShown = () => page.waitForFunction(() => { const b = document.getElementById('annotate-btn'); const c = getComputedStyle(b); return c.visibility === 'visible' && c.opacity === '1'; });
const btnHidden = () => page.waitForFunction(() => getComputedStyle(document.getElementById('annotate-btn')).visibility === 'hidden');
const pending = () => page.evaluate(() => annotationsFor(currentConvId).map((a) => [a.text, a.comment]));
const chips = () => page.evaluate(() => [...document.querySelectorAll('#ann-rail .ann-chip')].filter((e) => e.getClientRects().length).map((e) => e.querySelector('.ann-text').textContent));
const err = () => page.evaluate(() => { const e = document.getElementById('composer-error'); return e.hidden ? '' : e.textContent; });
const lastSent = () => page.evaluate(() => { const m = __sent[__sent.length - 1].messages; return m[m.length - 1].content; });
const lastUser = () => page.evaluate(() => currentThread.filter((m) => m.role === 'user').pop());
// Paragraphe n de la dernière réponse, amené à l'écran, sélectionné par triple clic.
const para = async (n) => {
  const p = page.locator('#thread .msg.assistant > .body').last().locator('p').nth(n);
  await p.scrollIntoViewIfNeeded();
  return p;
};
const pick = async (n) => { await (await para(n)).click({ clickCount: 3 }); await btnShown(); };
// Résultat d'une sélection posée par script : la cible retenue, ou null.
const target = (fn) => page.evaluate((src) => {
  const r = document.createRange(); (0, eval)('(' + src + ')')(r);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  const t = annotationTargetFromSelection(); return t && t.passage.text;
}, fn.toString());
const shot = async (name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.waitForTimeout(700); await page.screenshot({ path: path.join(shots, name + '.png') }); } };

console.log('\n1. Sélection');
await say('Alpha');
await pick(1);
const geo = await page.evaluate(() => { const b = document.getElementById('annotate-btn').getBoundingClientRect(); const r = getSelection().getRangeAt(0).getClientRects()[0]; const m = document.getElementById('messages').getBoundingClientRect(); return { below: b.top - r.bottom, in: b.left >= m.left && b.right <= m.right && b.bottom <= m.bottom, top: document.elementFromPoint(b.left + 5, b.top + 5).closest('#annotate-btn') !== null }; });
check('triple clic : bouton sous le passage, dans le fil, au premier plan', geo.below >= 0 && geo.below < 40 && geo.in && geo.top, geo);
await shot('annotation-selection');
const side = await page.evaluate(() => document.body.className + document.querySelector('.sidebar').className);
await page.keyboard.press('Escape'); await btnHidden();
check('Échap retire la sélection, et rien d\'autre', (await page.evaluate(() => getSelection().isCollapsed)) && side === await page.evaluate(() => document.body.className + document.querySelector('.sidebar').className));
check('à cheval sur la question et la réponse : pas d\'annotation', (await target((r) => { r.setStart(document.querySelector('#thread .msg.user .body').firstChild.firstChild, 0); r.setEnd(document.querySelector('#thread .msg.assistant .body p').firstChild, 5); })) === null);
check('dans une question : pas d\'annotation', (await target((r) => r.selectNodeContents(document.querySelector('#thread .msg.user .body')))) === null);
check('témoin : la même sélection dans une réponse est retenue', (await target((r) => r.selectNodeContents(document.querySelector('#thread .msg.assistant .body p')))) === 'Premier paragraphe important du texte.');
await page.evaluate(() => setConvReadonly(true));
check('conversation en lecture seule : pas d\'annotation', (await target((r) => r.selectNodeContents(document.querySelector('#thread .msg.assistant .body p')))) === null);
await page.evaluate(() => { setConvReadonly(false); getSelection().removeAllRanges(); });

console.log('\n2. Puces');
await pick(1); await page.click('#annotate-btn');
await page.waitForFunction(() => document.activeElement.classList.contains('ann-comment'));
check('puce créée, curseur dans son commentaire, bouton parti', same(await chips(), ['Deuxième paragraphe à commenter.']) && !(await page.evaluate(() => document.getElementById('annotate-btn').classList.contains('show'))), await chips());
await page.keyboard.type('Trop vague');
await pick(0); await page.click('#annotate-btn');
await page.waitForFunction(() => document.activeElement.closest('.ann-chip') === document.querySelectorAll('.ann-chip')[1]);
check('l\'arrivée d\'une puce ne fait pas défiler les autres', (await page.evaluate(() => { const c = document.getElementById('ann-chips'); return c.scrollTop === 0 && c.scrollHeight <= c.clientHeight; })));
check('seconde puce ; le commentaire de la première est gardé', same(await pending(), [['Deuxième paragraphe à commenter.', 'Trop vague'], ['Premier paragraphe important du texte.', '']]), await pending());
await page.evaluate(() => { document.querySelector('.ann-chip .ann-comment').__same = true; renderAnnotationRail(); });
check('un nouveau rendu garde les puces en place', await page.evaluate(() => document.querySelector('.ann-chip .ann-comment').__same === true && document.activeElement.classList.contains('ann-comment')));
await page.keyboard.press('Enter');
check('Entrée ramène à la saisie, sans rien envoyer', (await page.evaluate(() => document.activeElement.id)) === 'composer-text' && (await page.evaluate(() => __sent.length)) === 1);
await shot('annotation-puces');
await page.click('.ann-chip:nth-child(1) .ann-x');
await page.waitForFunction(() => document.querySelectorAll('.ann-chip').length === 1);
await page.focus('#composer-text'); await page.keyboard.press('Enter');
check('citation sans commentaire ni message : refus dit, rien envoyé, puce gardée', /Ajoute un message/.test(await err()) && (await page.evaluate(() => __sent.length)) === 1 && (await chips()).length === 1, await err());
check('un rechargement est retenu', /rédaction/.test(await page.evaluate(() => reloadBlockReason(reloadBlockState()))));

console.log('\n3. Conversation');
const A = await page.evaluate(() => currentConvId);
await page.evaluate(() => newConversation());
await page.waitForFunction(() => !currentConvId);
check('accueil : aucune puce', (await chips()).length === 0);
await say('Autre conversation');
check('une autre conversation n\'emporte pas les citations', !/miaou_annotations/.test(await lastSent()));
await page.evaluate((id) => openConversation(id, true), A);
await page.waitForFunction((id) => currentConvId === id && currentThread.length === 2, A);
check('retour : la puce est là', (await chips()).length === 1);

console.log('\n4. Envoi');
await page.fill('.ann-chip .ann-comment', 'Précise');
await say('Corrige ça');
const u = await lastUser();
const wire = await lastSent();
check('le modèle reçoit passage, commentaire et message', wire.includes('> Premier paragraphe important du texte.\nCommentaire : Précise\n</miaou_annotations>\n\nCorrige ça'), wire);
check('le message porte le texte tapé et les citations à part', u.displayText === 'Corrige ça' && same(u.quotes, [{ text: 'Premier paragraphe important du texte.', comment: 'Précise' }]), u);
check('attente vidée', (await chips()).length === 0 && await page.evaluate(() => document.getElementById('ann-rail').hidden));
const bubble = () => page.evaluate(() => { const b = [...document.querySelectorAll('#thread .msg.user .bubble')].pop(); return [...b.querySelectorAll('.msg-quote-text, .msg-quote-comment, .body')].map((e) => e.textContent.trim()); });
const shown = ['Premier paragraphe important du texte.', 'Précise', 'Corrige ça'];
check('bulle : passage, commentaire, texte', same(await bubble(), shown), await bubble());
await shot('annotation-bulle');
await say('Suite');
check('au tour suivant, le message cité repart à l\'identique', await page.evaluate((w) => { const c = __sent[__sent.length - 1].messages.map((m) => m.content); return c.some((x) => typeof x === 'string' && x.startsWith('<miaou_annotations>') && w.endsWith(x)); }, wire));
await page.evaluate(async (id) => { await readConversationFromDB(id); }, A);
await page.reload(); await page.waitForSelector('#composer-text'); await booted();
await page.waitForFunction(() => currentThread.length === 6);
const reloaded = await page.evaluate(() => [...document.querySelectorAll('#thread .msg.user')][1].querySelector('.bubble').innerText);
check('rechargement : citation toujours dans la bulle', shown.every((t) => reloaded.includes(t)), reloaded);

console.log('\n5. Édition, copie, exports');
await page.evaluate(() => enterEditMode(document.querySelectorAll('#thread .msg.user')[1]));
check('en édition, la citation reste visible et le champ n\'a que le texte', await page.evaluate(() => { const b = document.querySelector('.msg.user.editing .bubble'); return b.querySelector('.msg-quote') !== null && b.querySelector('textarea').value === 'Corrige ça'; }));
await page.keyboard.press('Escape');
check('annuler rend la bulle entière', await page.evaluate(() => { const b = document.querySelectorAll('#thread .msg.user')[1].querySelector('.bubble'); return !!b.querySelector('.msg-quote') && b.querySelector('.body').textContent.trim() === 'Corrige ça'; }));
await page.evaluate(() => copyMsg(document.querySelectorAll('#thread .msg.user')[1].querySelector('.msg-copy-user')));
await page.waitForFunction(() => document.querySelector('.msg-copy--checked'));
const md = '> Premier paragraphe important du texte.\n\nPrécise\n\nCorrige ça';
check('copie lisible', (await page.evaluate(() => navigator.clipboard.readText())) === md);
const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => downloadConvMd())]);
const file = fs.readFileSync(await dl.path(), 'utf8');
check('export Markdown', file.includes(md) && !file.includes('miaou_annotations'));
const html = await page.evaluate(async () => { const r = await renderExportBody(currentThread, currentConvId); const el = typeof r === 'string' ? r : (r.innerHTML || JSON.stringify(r)); return el; });
check('export HTML', html.includes('msg-quote-comment') && html.includes('Précise') && !html.includes('miaou_annotations'));
const nEdit = await page.evaluate(() => __sent.length);
await page.evaluate(() => { editUserMessage(2, 'Corrige mieux'); });
await page.waitForFunction((n) => __sent.length > n, nEdit); await idle();
const e = await lastUser();
check('édition : citation reportée, contenu recomposé', e.displayText === 'Corrige mieux' && (e.quotes || []).length === 1 && (await lastSent()).endsWith('Commentaire : Précise\n</miaou_annotations>\n\nCorrige mieux'), e);

console.log('\n6. Pendant une réponse, et sans texte');
await page.evaluate(() => { window.__hold = new Promise((r) => { window.__go = () => { window.__hold = null; r(); }; }); });
await enter('Beta');
await page.waitForFunction(() => { const b = [...document.querySelectorAll('#thread .msg.assistant > .body')].pop(); return sending && b.querySelectorAll('p').length >= 3; });
await pick(1); await page.click('#annotate-btn');
await page.keyboard.type('Vu en direct'); await page.keyboard.press('Enter');
check('annotation possible pendant que la réponse s\'écrit', same(await pending(), [['Deuxième paragraphe à commenter.', 'Vu en direct']]), await pending());
await enter('vite');
check('mise en file refusée et dite, saisie gardée', /passages cités/.test(await err()) && (await page.inputValue('#composer-text')) === 'vite' && (await page.evaluate(() => interjectionsFor(currentConvId).length)) === 0, await err());
await page.evaluate(() => window.__go()); await idle();
check('la réponse finie n\'a pas emporté l\'annotation', (await chips()).length === 1);
await say('');
const solo = await lastUser();
check('commentaire seul : envoyé sans texte', solo.displayText === '' && (await lastSent()).endsWith('Commentaire : Vu en direct\n</miaou_annotations>'), solo);
check('bulle sans corps vide', same(await bubble(), ['Deuxième paragraphe à commenter.', 'Vu en direct']), await bubble());

console.log('\n7. Skill, pièce jointe, téléphone');
await pick(2); await page.click('#annotate-btn');
await page.keyboard.type('Avec fichier'); await page.keyboard.press('Enter');
await page.setInputFiles('#attach-file-input', { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('contenu du fichier') });
await page.waitForFunction(() => pendingAttachments.length === 1 && attachIngestInFlight === 0);
await say('Avec les deux');
const both = await lastUser(); const w7 = await lastSent();
check('citation et pièce jointe cumulées', both.quotes.length === 1 && both.attachments.length === 1 && both.displayText === 'Avec les deux' && w7.includes('Commentaire : Avec fichier') && w7.includes('contenu du fichier'), w7);
await page.evaluate(() => putSkill({ slug: 'revue', name: 'revue', description: 'd', content: 'CORPS DE SKILL', enabled: true }));
// Glisser : le bouton n'apparaît qu'une fois la souris relâchée.
const box = await (await para(1)).boundingBox();
await page.mouse.move(box.x + 2, box.y + box.height / 2); await page.mouse.down();
await page.mouse.move(box.x + 90, box.y + box.height / 2, { steps: 6 });
await page.waitForTimeout(400);   // plus que ANNOTATION_SETTLE_MS : l'absence se juge après le délai
const during = await page.evaluate(() => [getSelection().toString().length > 3, document.getElementById('annotate-btn').classList.contains('show')]);
await page.mouse.up(); await btnShown();
check('glisser : bouton seulement une fois relâché', same(during, [true, false]), during);
const part = await page.evaluate(() => getSelection().toString().trim());
await page.click('#annotate-btn'); await page.keyboard.press('Escape');
check('Échap dans le commentaire : retour à la saisie, citation gardée', (await page.evaluate(() => document.activeElement.id)) === 'composer-text' && same(await pending(), [[part, '']]), await pending());
await page.fill('#composer-text', '/revue Regarde'); await page.evaluate(() => { hideSkillAutocomplete(); });
{ const n = await page.evaluate(() => __sent.length); await page.click('#send-btn'); await page.waitForFunction((k) => __sent.length > k, n); await idle(); }
const sk = await lastUser(); const w8 = await lastSent();
check('citation et skill cumulées', sk.displayText === '/revue Regarde' && w8.includes('> ' + part) && w8.includes('CORPS DE SKILL') && w8.indexOf('> ' + part) < w8.indexOf('/revue Regarde'), w8);
await page.setViewportSize({ width: 390, height: 700 });
await page.waitForFunction(() => document.getElementById('composer-text').getBoundingClientRect().bottom <= innerHeight && document.getElementById('messages').getBoundingClientRect().width <= 390);
await page.evaluate(() => { closeSidebarViaEscape(); });
await page.waitForFunction(() => { const r = document.querySelector('.sidebar').getBoundingClientRect(); return r.right <= 0 || r.width === 0; });
await pick(0);
const narrow = await page.evaluate(() => { const b = document.getElementById('annotate-btn').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; });
await page.click('#annotate-btn');
await page.waitForFunction(() => document.activeElement.classList.contains('ann-comment'));
const fit = await page.evaluate(() => { const r = document.querySelector('.ann-chip').getBoundingClientRect(); return { l: r.left, r: r.right, b: r.bottom, sw: document.documentElement.scrollWidth }; });
check('écran étroit : bouton et puce dans l\'écran', narrow && fit.l >= 0 && fit.r <= 390 && fit.b <= 700 && fit.sw <= 390, fit);
await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
await shot('annotation-etroit-sombre');
await page.evaluate(() => deleteConv(currentConvId));
check('conversation supprimée : annotations parties avec elle', (await page.evaluate(() => _annotations.size)) === 0);
check('aucune erreur console', errors.length === 0, errors);

await browser.close();
console.log(failures.length ? `\n${failures.length} échec(s) :\n - ` + failures.join('\n - ') : '\nTout est vert.');
process.exit(failures.length ? 1 : 0);
