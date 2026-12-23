#!/usr/bin/env node
// Qui a généré un texte (docs/generated-by.md) : titre, résumé, description, souvenir,
// compaction, plus les échecs d'une régénération demandée. Deux serveurs stubés : la
// conversation est sur Beta, l'écran d'accueil sur Alpha, donc une marque prise au
// mauvais endroit se voit. Tous les textes viennent des vrais chemins d'appel.
// Usage : node verify-generated-by.mjs [--headed]      (VERIFY_DIST=<bundle> accepté)
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = 'file://' + (process.env.VERIFY_DIST || path.resolve(here, '../../../dist/miaou.html'));
let failed = 0, total = 0;
const check = (label, cond, got) => {
  total++;
  if (!cond) failed++;
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (cond ? '' : ' — obtenu : ' + JSON.stringify(got)));
};
const browser = await launchIsolated({ headless: !process.argv.includes('--headed') }, { serve: false, native: false });
const page = await (await browser.newContext({ viewport: { width: 1200, height: 860 } })).newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript(() => {
  if (!localStorage.getItem('gb-ready')) {
    localStorage.setItem('gb-ready', '1');
    localStorage.setItem('miaou-api-servers', JSON.stringify([
      { id: 'a', name: 'Alpha', url: 'http://stub.local/a', key: 'k', model: 'm-un' },
      { id: 'b', name: 'Beta', url: 'http://stub.local/b', key: 'k', model: 'm-deux' }]));
    localStorage.setItem('miaou-active-api-server', 'a');
    localStorage.setItem('miaou-settings', JSON.stringify({ showModelSelector: true, autoMemoryNoticed: true, autoMemorySince: 1 }));
  }
  const real = window.fetch;
  window.__calls = [];
  window.__fail = '';       // 'summary/b' : cette nature d'appel échoue sur ce serveur
  const KINDS = [['summary', /module de résumé/], ['compaction', /compacter le contexte/], ['file', /module de description/],
    ['memory', /retient de son utilisateur/], ['title', /titre court/]];
  window.fetch = async (url, init) => {
    const u = String(url && url.url || url);
    if (!u.startsWith('http://stub.local/')) return real(url, init);
    const json = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
    if (/\/models$/.test(u)) return json({ data: [{ id: /\/a\//.test(u) ? 'm-un' : 'm-deux' }] });
    if (!/chat\/completions/.test(u)) return json({ error: 'absent' }, 404);
    const body = JSON.parse(init.body), srv = /\/a\//.test(u) ? 'a' : 'b';
    if (!body.stream) {
      const found = KINDS.find(([, re]) => re.test(body.messages[0].content));
      const kind = found ? found[0] : 'autre';
      window.__calls.push(kind + '/' + srv + '/' + body.model);
      if (window.__fail === kind + '/' + srv) return json({ error: { message: 'refus voulu' } }, 400);
      const n = window.__calls.length;
      const content = kind === 'summary' ? JSON.stringify({ summary: 'Résumé numéro ' + n + '.', state: 'État ' + n + '.', keywords: ['sql'] })
        : kind === 'compaction' ? JSON.stringify({ summary: Array(12).fill('Résumé de compaction, un paragraphe.').join('\n\n') })
        : kind === 'file' ? 'Description numéro ' + n + '.'
        : kind === 'memory' ? JSON.stringify({ elsewhere: false, changes: [{ op: 'add', scope: 'space', content: 'Le projet Alpha utilise PostgreSQL.', quote: 'On part sur PostgreSQL', reason: 'Choix arrêté' }] })
        : 'Titre numéro ' + n;
      return json({ choices: [{ message: { content } }] });
    }
    const users = body.messages.filter((m) => m.role === 'user'), last = JSON.stringify(users[users.length - 1].content);
    const tool = /souviens-toi/.test(last) && !body.messages.some((m) => m.role === 'tool');
    const deltas = tool
      ? [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'miaou__memory__create', arguments: JSON.stringify({ content: 'Les livraisons ont lieu le mardi.', scope: 'space' }) } }] } }, { delta: {}, finish_reason: 'tool_calls' }]
      : [{ delta: { content: 'Réponse assez longue pour être titrée.' } }, { delta: {}, finish_reason: 'stop' }];
    return new Response(deltas.map((c) => 'data: ' + JSON.stringify({ choices: [c] }) + '\n\n').join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  };
});
const boot = async () => {
  await page.waitForSelector('#composer-text');
  await page.waitForFunction(() => document.querySelector('.boot-done') && getComputedStyle(document.getElementById('boot-overlay')).opacity === '0');
};
const send = async (text) => {
  await page.evaluate((t) => { document.getElementById('composer-text').value = t; sendMessage(); }, text);
  await page.waitForFunction((t) => !_activeGenerations.size && currentThread.some((m) => m.role === 'user' && m.content === t)
    && currentThread[currentThread.length - 1].role === 'assistant', text);
};
// Vrai survol : rend le texte de la bulle, '' si rien ne se montre.
const tipOf = async (sel) => {
  await page.mouse.move(2, 2);
  await page.waitForFunction(() => !document.querySelector('.tip.tip-shown'));
  await page.locator(sel).first().hover();
  try { await page.waitForSelector('.tip.tip-shown', { timeout: 3000 }); } catch (e) { return ''; }
  return page.evaluate(() => {   // sans détail, la bulle est un texte nu
    const tip = document.querySelector('.tip.tip-shown'), parts = [...tip.querySelectorAll('.tip-label, .tip-detail')];
    return parts.length ? parts.map((e) => e.textContent).join(' | ') : tip.textContent;
  });
};
// `checkVisibility` : un <details> fermé garde des boîtes (content-visibility), donc des getClientRects.
const marks = (sel) => page.evaluate((s) => [...document.querySelectorAll(s + ' .gen-by')].filter((e) => e.checkVisibility()).map((e) => e.textContent), sel);
const calls = (kind) => page.evaluate((k) => window.__calls.filter((c) => c.startsWith(k + '/')), kind);
const toast = async (re) => {
  await page.waitForFunction((r) => [...document.querySelectorAll('.toast.toast-in')].some((t) => new RegExp(r).test(t.textContent)), re.source).catch(() => {});
  return page.evaluate((r) => ([...document.querySelectorAll('.toast.toast-in')].find((t) => new RegExp(r).test(t.textContent)) || { textContent: '' }).textContent, re.source);
};
const button = (sel, name) => page.locator(sel).getByRole('button', { name, exact: true });
const conv = (id) => page.evaluate((i) => { const c = loadConversation(i); return { title: c.title, by: c.titleBy || null }; }, id);

await page.goto(dist);
await boot();
const RETITLE = '.conv-retitle-btn';

console.log('A. Titre');
await page.evaluate(() => setConvModel('m-deux', 'b'));
await send('On part sur PostgreSQL pour Alpha. ' + 'Contexte du projet. '.repeat(400).trim());
const id = await page.evaluate(() => currentConvId);
await page.waitForFunction((i) => !!loadConversation(i).titleBy && document.getElementById('conv-title').isContentEditable, id);
let c = await conv(id);
check('titre automatique : modèle et serveur de la conversation', c.by && c.by.model === 'm-deux' && c.by.server === 'Beta', c);
let t = await tipOf(RETITLE);
check('infobulle du bouton : geste, puis auteur du titre', /^Régénérer le titre \| Titre actuel.*Beta › m-deux$/.test(t), t);
await page.evaluate(() => { const e = document.getElementById('conv-title'); e.focus(); e.blur(); });
c = await conv(id);
check('sortir du champ sans rien changer garde l\'auteur', !!c.by, c);
await page.evaluate(() => { const e = document.getElementById('conv-title'); e.focus(); e.textContent = 'Titre tapé'; e.blur(); });
c = await conv(id); t = await tipOf(RETITLE);
check('titre retapé : plus d\'auteur, infobulle nue', c.title === 'Titre tapé' && !c.by && t === 'Régénérer le titre', { c, t });
await page.click(RETITLE);
await page.waitForFunction((i) => /^Titre numéro/.test(loadConversation(i).title), id);
t = await tipOf(RETITLE);
check('titre régénéré : l\'auteur revient', /Beta › m-deux$/.test(t), t);

console.log('B. Souvenirs');
await page.evaluate((i) => runMemoryPass(i), id);
await send('souviens-toi que les livraisons ont lieu le mardi');
await page.evaluate(() => openSpacePage('memories'));
const card = (text) => page.locator('#space-memory-list .mem-item', { hasText: text });
await card('livraisons').waitFor();
check('automatique et à la demande : chacun son modèle, dans la carte',
  await card('PostgreSQL').locator('.mem-origin .gen-by').innerText().catch(() => '') === 'm-deux'
  && await card('livraisons').locator('.mem-origin .gen-by').innerText().catch(() => '') === 'm-deux', await marks('#space-memory-list'));
t = await tipOf('#space-memory-list .mem-origin .gen-by');
check('survol : serveur et modèle', t === 'Généré par | Beta › m-deux', t);
await card('livraisons').getByRole('button', { name: 'Modifier', exact: true }).click();
await card('livraisons').locator('textarea').fill('Les livraisons ont lieu le jeudi.');
await card('livraisons').getByRole('button', { name: 'Enregistrer', exact: true }).click();
await card('jeudi').waitFor();
check('corrigé à la main : plus de modèle', await card('jeudi').locator('.gen-by').count() === 0, await marks('#space-memory-list'));
await page.click('#space-memory-list [data-fold="log"] > summary');
const log = page.locator('#space-memory-list .mem-log');
check('historique : le modèle sur ses écritures, pas sur la mienne',
  await log.filter({ hasText: 'À la main' }).locator('.gen-by').count() === 0 && await log.locator('.gen-by').count() === 2, await log.allInnerTexts());
await log.filter({ hasText: 'À la main' }).getByRole('button', { name: 'Annuler', exact: true }).click();
await card('mardi').waitFor();
check('correction annulée : le modèle revient', await card('mardi').locator('.mem-origin .gen-by').count() === 1, await marks('#space-memory-list'));

console.log('C. Résumé, échec et recours');
await page.evaluate((i) => summarizeIfNeeded(i), id);
await page.evaluate(() => { saveConversation({ id: 'vieux', title: 'Ancienne', timestamp: 1, updatedAt: 1, spaceId: DEFAULT_SPACE_ID, messages: [{ role: 'user', content: 'x', ts: 1 }] });
  saveSummary('vieux', { title: 'Ancienne', timestamp: 1, summary: 'Sans marque.', keywords: [], messageCount: 1 }); selectSpaceTab('summaries'); });
const item = `#summary-list .mem-item[data-id="${id}"]`;
check('le modèle après la date', (await marks(item)).join() === 'm-deux', await marks(item));
check('résumé d\'avant la marque : rien', (await marks('#summary-list .mem-item[data-id="vieux"]')).length === 0, await marks('#summary-list'));
t = await tipOf(item + ' .gen-by');
check('survol : serveur et modèle', t === 'Généré par | Beta › m-deux', t);
await page.locator(item + ' .mem-title').click();
const before = await page.evaluate((i) => getSummaryEntry(i).summary, id);
await page.evaluate(() => { window.__fail = 'summary/b'; });
await button(item, 'Régénérer le résumé').click();
t = await toast(/pas pu être régénéré/);
check('échec : le toast nomme la paire essayée et offre l\'active', /avec m-deux \(Beta\)/.test(t) && /Réessayer avec m-un \(Alpha\)/.test(t), t);
check('l\'ancien résumé reste, rien n\'est parti chez Alpha', await page.evaluate((i) => getSummaryEntry(i).summary, id) === before
  && !(await calls('summary')).some((x) => x.startsWith('summary/a')), await calls('summary'));
check('la carte reste dépliée, bouton de nouveau actif', await button(item, 'Régénérer le résumé').isEnabled(), null);
await page.locator('.toast', { hasText: 'Réessayer avec' }).locator('.toast-body').click();
await page.waitForFunction(([i, b]) => getSummaryEntry(i).summary !== b, [id, before]);
await page.waitForFunction((s) => (document.querySelector(s + ' .gen-by') || {}).textContent === 'm-un', item).catch(() => {});
t = await tipOf(item + ' .gen-by');
check('recours accepté : envoyé à Alpha, marqué Alpha', (await calls('summary')).pop() === 'summary/a/m-un' && t === 'Généré par | Alpha › m-un', { t, calls: await calls('summary') });

console.log('D. Descriptions de fichiers');
const [f1, f2] = await page.evaluate(async () => {
  const add = (n) => storeLibraryFile(DEFAULT_SPACE_ID, 'text/plain', n, new TextEncoder().encode('Contenu de ' + n), 'inline', undefined, undefined, Date.now(), Math.random);
  const r = [(await add('un.txt')).id, (await add('deux.txt')).id];
  selectSpaceTab('files');
  return r;
});
const line = (f) => page.locator('#file-description-' + f), fbtn = (f) => page.locator(`#file-btns-${f} .drawer-btn`).first();
await fbtn(f1).click();
await page.waitForFunction((f) => /^Description numéro/.test((document.getElementById('file-description-' + f) || {}).textContent) , f1);
check('à la fin de la description, sur la paire active', /^Description numéro \d+\. m-un$/.test(await line(f1).innerText()), await line(f1).innerText());
check('pas sur la ligne de faits du fichier', await page.locator('#space-files-list .file-meta .gen-by').count() === 0, null);
const kept = await line(f1).innerText();
await page.evaluate(() => { window.__fail = 'file/a'; });
await fbtn(f1).click();
t = await toast(/un\.txt.*pas pu être générée/);
check('échec : description et modèle toujours affichés, bouton inchangé', await line(f1).innerText() === kept && await fbtn(f1).innerText() === 'Régénérer la description', { l: await line(f1).innerText(), b: await fbtn(f1).innerText() });
check('échec dit par un toast, l\'ancienne est conservée', /l'ancienne est conservée/.test(t), t);
await fbtn(f2).click();
t = await toast(/deux\.txt.*pas pu être générée/);
check('échec sans description d\'avant : « Générer », sans parler d\'ancienne', await line(f2).innerText() === '' && await fbtn(f2).innerText() === 'Générer une description' && !!t && !/ancienne/.test(t), { t, b: await fbtn(f2).innerText() });

console.log('E. Compaction');
await page.evaluate((i) => openConversation(i, true), id);
await page.waitForFunction((i) => currentConvId === i && !!document.querySelector('#thread .msg.assistant'), id);
const res = await page.evaluate(() => compactCurrentConversation());
check('prémisse : la compaction a abouti', !(res && res.refusal) && (await calls('compaction')).join() === 'compaction/b/m-deux', { res, calls: await calls('compaction') });
const checkMark = async (when) => {
  await page.waitForSelector('#thread .compaction-mark-body > summary');
  check(when + ' : replié, le modèle ne se voit pas', (await marks('#thread .compaction-mark')).length === 0, await marks('#thread .compaction-mark'));
  for (const n of [1, 2]) {
    await page.click('#thread .compaction-mark-body > summary');
    await page.waitForFunction(() => document.querySelector('#thread .compaction-mark-body').open);
    const g = await page.evaluate(() => {
      const s = document.querySelector('#thread .compaction-mark-summary').getBoundingClientRect(), b = document.querySelector('#thread .compaction-mark .gen-by').getBoundingClientRect();
      return { inner: Math.round(s.top - document.querySelector('#thread .compaction-mark-fold').getBoundingClientRect().top), under: Math.round(b.top - s.bottom), right: Math.round(s.right - b.right), text: document.querySelector('#thread .compaction-mark .gen-by').textContent };
    }).catch(() => ({}));
    check(`${when}, dépli ${n} : le modèle sous le résumé, à droite`, g.text === 'm-deux' && g.under >= 0 && g.under < 12 && Math.abs(g.right) <= 1, g);
    check(`${when}, dépli ${n} : la marge du résumé est dans la boîte qui se replie`, g.inner > 0, g);
    // Hauteurs image par image : la dernière marche est la fermeture elle-même.
    const steps = await page.evaluate(() => new Promise((done) => {
      const body = document.querySelector('#thread .compaction-mark-body'), hs = [];
      body.querySelector('summary').click();
      const tick = () => { hs.push(body.getBoundingClientRect().height); if (body.open) requestAnimationFrame(tick); else done(hs); };
      requestAnimationFrame(tick);
    }));
    const last = steps[steps.length - 2] - steps[steps.length - 1];
    check(`${when}, repli ${n} : animé jusqu'au bout, sans saut final`, steps.length > 4 && last < 15, { n: steps.length, last, first: steps[0] });
  }
};
await checkMark('sur place');
await page.waitForFunction(async (i) => { const db = await openConvDB(); return new Promise((ok) => { const r = db.transaction('conversations').objectStore('conversations').get(i);
  r.onsuccess = () => ok(r.result.messages.some((m) => m.role === 'compaction' && m.server === 'Beta')); }); }, id);

console.log('F. Après rechargement');
await page.reload();
await boot();
await page.evaluate((i) => openConversation(i, true), id);
await checkMark('relu');
t = await tipOf(RETITLE);
check('titre : auteur relu', /Beta › m-deux$/.test(t), t);
await page.evaluate(() => openSpacePage('files'));
await line(f1).waitFor();
check('description : modèle relu', await line(f1).innerText() === kept, await line(f1).innerText());

// Les refus voulus sont des 400 fabriqués dans la page : le navigateur n'en journalise aucun.
check('aucune erreur console', errors.length === 0, errors);
console.log(`\n${total - failed}/${total}`);
await browser.close();
process.exit(failed ? 1 : 0);
