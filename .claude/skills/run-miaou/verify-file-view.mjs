// Verify — lecture d'un fichier sans téléchargement (file-view.js), onglet
// « Lecture » du volet.
//   A. œil des cartes : sur ce qui se consulte seulement ; image en visionneuse
//   B. Markdown : document (retours simples réenroulés), en-tête YAML, liens et
//      images relatifs, sommaire, tableau large contenu, script neutralisé
//   C. bascule Source ; code long : en-tête fixe, le code défile, lignes longues
//   D. fichier modifié, renommé, décrit, supprimé pendant la lecture
//   E. portée : conversation, Espace ; F. cinq onglets au plus étroit ; clair ; mobile
//   G. au-delà de 512 Ko : brut, sans bascule
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dist = process.env.VERIFY_DIST || path.join(root, 'dist/miaou.html');
const failures = [];
const check = (l, c, d) => { console.log((c ? '  ok   ' : '  FAIL ') + l + (c || d === undefined ? '' : ' — ' + JSON.stringify(d))); if (!c) failures.push(l); };
const browser = await launchIsolated();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 800 }, acceptDownloads: true })).newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
let downloads = 0;
page.on('download', () => { downloads++; });
await page.goto('file://' + dist);
await page.waitForSelector('#composer-text');
await page.waitForFunction(() => getComputedStyle(document.getElementById('boot-overlay')).opacity === '0');

const MD = ['---', 'auteur: Test', '---', '# Guide', '', '- [Fin](#la-fin-dété)', '- [voisin](autre.md)', '- [site](https://example.org)', '',
  'Ligne une', 'ligne deux.', '', '![schéma](img/a.png)', '', '<img src="x:y" onerror="window.__pwned=1"><script>window.__pwned=1</script>', '',
  '| ' + Array.from({ length: 12 }, (_, i) => 'Colonne' + i).join(' | ') + ' |', '|' + '---|'.repeat(12), '| ' + Array(12).fill('valeurlongue').join(' | ') + ' |', '',
  '```python', 'def f():', '    return 1', '```', '', ...Array.from({ length: 60 }, (_, i) => 'Paragraphe ' + i + '.\n'), '## La fin d’été', '', 'Dernier mot.'].join('\n');
await page.evaluate(async (md) => {
  const enc = (s) => new TextEncoder().encode(s).buffer;
  const png = await new Promise(r => { const c = document.createElement('canvas'); c.width = 40; c.height = 20; c.toBlob(b => b.arrayBuffer().then(r)); });
  const lib = (id, name, mime, data, cls) => ({ id, kind: 'library', spaceId: DEFAULT_SPACE_ID, class: cls || 'inline', name, mime, data, size: data.byteLength, createdAt: Date.now() });
  const code = Array.from({ length: 400 }, (_, i) => 'const v' + i + ' = "' + 'x'.repeat(i === 3 ? 400 : 5) + '";').join('\n');
  for (const r of [
    lib('file_md', 'guide.md', 'text/markdown', enc(md)),
    lib('file_js', 'long.js', 'text/javascript', enc(code)),
    lib('file_png', 'image.png', 'image/png', png, 'binary'),
    lib('file_pdf', 'doc.pdf', 'application/pdf', enc('%PDF-1.4'), 'binary'),
    lib('file_big', 'gros.md', 'text/markdown', enc('# Titre\n' + 'ligne\n'.repeat(100000))),
    lib('file_del', 'jetable.txt', 'text/plain', enc('à supprimer')),
    { id: 'res_conv', conversationId: 'fv-a', class: 'inline', name: 'conv.txt', mime: 'text/plain', data: enc('de la conversation'), size: 18, createdAt: Date.now() },
  ]) await putResource(r);
  for (const id of ['fv-a', 'fv-b']) saveConversation({ id, title: id, timestamp: Date.now(), spaceId: DEFAULT_SPACE_ID,
    messages: [{ role: 'user', content: 'q', ts: 1 }, { role: 'assistant', content: 'voir [file_ref:res_conv]', ts: 2, model: 'm' }] });
}, MD);
const openConv = async (id) => { await page.evaluate(x => selectConv(x, true), id); await page.waitForFunction(x => currentConvId === x && document.querySelector('#thread .msg.assistant'), id); };
const settled = () => page.waitForFunction(() => { const d = document.getElementById('dock'); if (d.getAnimations().length) return false; return dockVisible() ? Math.abs(d.offsetWidth - (innerWidth < 768 ? innerWidth : _dockW)) < 1 : d.offsetWidth === 0 || getComputedStyle(d).visibility === 'hidden'; });
const read = async (id) => {
  await page.evaluate(() => openDock('files'));
  await page.waitForSelector(`#space-files-list .mem-item[data-id="${id}"]`);
  await settled();
  await page.click(`#space-files-list .mem-item[data-id="${id}"] .file-read-btn`);
  await page.waitForFunction(() => dockShown('file'));
};
await openConv('fv-a');

console.log('A. Cartes');
await page.evaluate(() => openDock('files'));
await page.waitForFunction(() => document.querySelectorAll('#space-files-list .mem-item').length === 6);
const eyes = await page.evaluate(() => [...document.querySelectorAll('#space-files-list .mem-item')].filter(i => i.querySelector('.file-read-btn')).map(i => i.dataset.id).sort());
check('œil sur tout sauf le PDF', eyes.join() === 'file_big,file_del,file_js,file_md,file_png', eyes);
check('pas d\'onglet « Lecture » sans fichier', await page.evaluate(() => document.getElementById('dock-tab-file').hidden));
await settled();
await page.click('#space-files-list .mem-item[data-id="file_png"] .file-read-btn');
await page.waitForSelector('.mermaid-lightbox.show img');
check('image : visionneuse, l\'onglet reste Fichiers', await page.evaluate(() => dockShown('files')));
await page.evaluate(() => closeMermaidLightbox());

console.log('B. Markdown');
await read('file_md');
await page.waitForFunction(() => document.querySelector('#file-view .body .token'), null, { timeout: 8000 }).catch(() => {});
const b = await page.evaluate(() => {
  const v = document.getElementById('file-view'), body = v.querySelector('.body'), sc = v.querySelector('.file-view-scroll');
  const t = body.querySelector('.table-bleed'), a = (s) => [...body.querySelectorAll('a')].find(x => x.textContent === s);
  const p = [...body.querySelectorAll('p')].find(x => x.textContent.startsWith('Ligne une'));
  return { h1: body.querySelector('h1').textContent, br: !!p.querySelector('br'), yaml: sc.querySelector(':scope > pre code').textContent, yamlInBody: body.textContent.includes('auteur'),
    rel: a('voisin').hasAttribute('href'), ext: a('site').target, alt: body.textContent.includes('[image\u00a0: schéma]'),
    overX: sc.scrollWidth - sc.clientWidth, tScroll: t.scrollWidth > t.clientWidth + 1, tIn: t.getBoundingClientRect().right <= sc.getBoundingClientRect().right && t.getBoundingClientRect().left >= sc.getBoundingClientRect().left,
    token: !!body.querySelector('.token'), copy: !!body.querySelector('.code-copy'), pwned: window.__pwned };
});
check('mis en forme, retours simples réenroulés', b.h1 === 'Guide' && !b.br, b);
check('en-tête YAML à part', b.yaml === 'auteur: Test' && !b.yamlInBody, b);
check('lien relatif inerte, lien web en nouvel onglet, image relative dite', !b.rel && b.ext === '_blank' && b.alt, b);
check('tableau large contenu, défile chez lui', b.overX <= 1 && b.tScroll && b.tIn, b);
check('code coloré, copiable', b.token && b.copy, b);
check('aucun script du document exécuté', b.pwned === undefined);
await page.click('#file-view .body a[href^="#"]');
await page.waitForFunction(() => { const h = document.querySelector('#file-view .body h2').getBoundingClientRect(), s = document.querySelector('.file-view-scroll').getBoundingClientRect(); return h.top >= s.top - 1 && h.bottom <= s.bottom; }, null, { timeout: 4000 }).then(() => check('sommaire : mène au titre', true), () => check('sommaire : mène au titre', false));
check('… sans toucher à l\'adresse', await page.evaluate(() => location.hash === ''));

console.log('C. Source');
await page.click('#file-view .seg:not(.active)');
const c = await page.evaluate(() => ({ code: document.querySelector('#file-view .is-source code').textContent, body: !!document.querySelector('#file-view .body'), focus: document.activeElement.textContent }));
check('source intégrale, focus gardé', c.code === MD && !c.body && c.focus === 'Source', { focus: c.focus });
await page.click('#file-view .seg:not(.active)');
check('retour à la mise en forme', await page.evaluate(() => !!document.querySelector('#file-view .body h1')));
await read('file_js');
const j = await page.evaluate(() => {
  const code = document.querySelector('#file-view .is-source code'), head = document.querySelector('#file-view .code-head'), v = document.getElementById('file-view').getBoundingClientRect();
  const t0 = head.getBoundingClientRect().top; code.scrollTop = 1e6;
  const r = code.getBoundingClientRect();
  return { scrolled: code.scrollTop, moved: head.getBoundingClientRect().top - t0, gapB: Math.round(v.bottom - r.bottom), over: code.scrollWidth > code.clientWidth, seg: !!document.querySelector('#file-view .seg'),
    dl: [...document.querySelectorAll('#file-view [data-tip="Télécharger"]')].filter(e => e.getClientRects().length).length, fold: getComputedStyle(code).whiteSpace };
});
check('le code défile, son en-tête reste', j.scrolled > 1000 && j.moved === 0, j);
check('il occupe l\'onglet jusqu\'en bas', j.gapB >= 0 && j.gapB <= 2, j);
check('ligne longue : défilement horizontal, pas de repli', j.over && j.fold === 'pre', j);
check('pas de bascule ; un seul bouton de téléchargement', !j.seg && j.dl === 1, j);
check('rien ne s\'est téléchargé en lisant', downloads === 0, downloads);
const ev = page.waitForEvent('download', { timeout: 4000 });
await page.click('#file-view .file-view-head .mem-dl');
check('téléchargement depuis la lecture', (await ev).suggestedFilename() === 'long.js');

console.log('D. Fraîcheur');
await page.evaluate(async () => { document.querySelector('#file-view .is-source code').scrollTop = 900; const r = await freshLibraryRecord('file_js'); const data = new TextEncoder().encode('// neuf\n' + utf8Decode(r.data)).buffer; await writeLibraryRecord(Object.assign({}, r, { data, size: data.byteLength })); });
await page.waitForFunction(() => document.querySelector('#file-view code').textContent.startsWith('// neuf'), null, { timeout: 4000 }).then(() => check('écriture : l\'affichage suit', true), () => check('écriture : l\'affichage suit', false));
check('… sans perdre la position', await page.evaluate(() => Math.abs(document.querySelector('#file-view .is-source code').scrollTop - 900) < 3));
await page.evaluate(async () => { document.querySelector('#file-view code').dataset.mark = '1'; await updateLibraryRecordFields('file_js', () => ({ description: 'décrit' })); await new Promise(r => setTimeout(r, 300)); });
check('description refaite : rien n\'est repeint', await page.evaluate(() => document.querySelector('#file-view code').dataset.mark === '1'));
await page.evaluate(() => renameLibraryFile('file_js', 'autre.js'));
await page.waitForFunction(() => document.querySelector('.file-view-name').textContent === 'autre.js', null, { timeout: 4000 }).then(() => check('renommé : le nom suit', true), () => check('renommé : le nom suit', false));
await read('file_del');
await page.evaluate(() => deleteResource('file_del'));
await page.waitForFunction(() => !dockVisible(), null, { timeout: 4000 }).catch(() => {});
check('supprimé : la lecture se ferme', await page.evaluate(() => !dockVisible() && document.getElementById('dock-tab-file').hidden));

console.log('E. Portée');
await page.evaluate(() => document.querySelector('#thread a.file-ref').click());
check('prémisse : fichier de la conversation ouvert', await page.evaluate(() => dockShown('file') && document.querySelector('#file-view code').textContent === 'de la conversation'));
await openConv('fv-b');
check('fichier de conversation : fermé en la quittant', await page.evaluate(() => !dockVisible() && !fileViewOpen()));
await read('file_md');
await openConv('fv-a');
check('fichier de bibliothèque : reste d\'une conversation à l\'autre', await page.evaluate(() => dockShown('file')));
await page.evaluate(() => openSpacePage('files'));
await page.waitForFunction(() => homeMode() === 'page');
check('… et sur la page de l\'Espace', await page.evaluate(() => dockShown('file') && document.getElementById('dock-tab-files').hidden));
await page.evaluate(() => { createSpaceAndOpen(); });
check('changement d\'Espace : fermé', await page.evaluate(() => activeSpaceId !== DEFAULT_SPACE_ID && !dockVisible() && !fileViewOpen()));
await page.evaluate(() => pickSpace(DEFAULT_SPACE_ID));

console.log('F. Étroit, clair, mobile');
await openConv('fv-a'); await read('file_md');
await page.evaluate(() => { _inspectEntry = { role: 'tool-ack' }; applyDockWidth(DOCK_MIN_W); syncDock(); });
await settled();
const n = await page.evaluate(() => {
  const strip = document.querySelector('.dock-tabs'), out = {};
  const seen = (t) => { const s = strip.getBoundingClientRect(), r = t.getBoundingClientRect(); return r.left >= s.left - 1 && r.right <= s.right + 1; };
  const tabs = [...strip.children].filter(t => !t.hidden);
  out.n = tabs.length;
  _dockTab = 'call'; syncDock(); out.last = seen(document.getElementById('dock-tab-call'));
  _dockTab = 'ctx'; syncDock(); out.first = seen(document.getElementById('dock-tab-ctx'));
  _dockTab = 'file'; syncDock(); out.file = seen(document.getElementById('dock-tab-file'));
  const x = document.querySelector('.dock-head .icon-btn').getBoundingClientRect();
  out.close = x.right <= document.getElementById('dock').getBoundingClientRect().right && x.left >= strip.getBoundingClientRect().right;
  out.vScroll = strip.scrollHeight - strip.clientHeight;
  const h = document.querySelector('.file-view-head'); out.headOver = h.scrollWidth - h.clientWidth;
  return out;
});
check('cinq onglets : l\'actif toujours en vue, la croix aussi', n.n === 5 && n.last && n.first && n.file && n.close, n);
check('la rangée ne défile pas en hauteur ; l\'en-tête du fichier tient', n.vScroll <= 0 && n.headOver <= 0, n);
await page.evaluate(() => { _inspectEntry = null; applyTheme('light'); syncDock(); });
const contrast = () => page.evaluate(() => {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
  const lum = (c) => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const bg = (e) => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] === 255) return c; } return [255, 255, 255]; };
  const el = document.querySelector('#file-view .is-source code') || document.querySelector('#file-view .body p');
  const a = lum(rgb(getComputedStyle(el).color).slice(0, 3)), b = lum(bg(el).slice(0, 3));
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
});
const k1 = await contrast();
await page.click('#file-view .seg:not(.active)');
const k2 = await contrast();
check('thème clair : document et source lisibles (4,5)', k1 >= 4.5 && k2 >= 4.5, { k1, k2 });
await page.evaluate(() => closeDock()); await settled();
await page.setViewportSize({ width: 390, height: 800 });
await page.waitForFunction(() => isMobileLayout() && document.getElementById('chat-col').getBoundingClientRect().width <= 390);
await page.evaluate(async () => openFileView(await getResource('file_md'))); await settled();
const m = await page.evaluate(() => { const r = document.getElementById('file-view').getBoundingClientRect(), s = document.querySelector('.file-view-scroll'); return { w: r.width, over: s.scrollWidth - s.clientWidth }; });
check('mobile : plein écran, sans débordement', m.w === 390 && m.over <= 1, m);
await page.evaluate(() => closeDock());
await page.setViewportSize({ width: 1440, height: 800 });

console.log('G. Gros fichier');
const g = await page.evaluate(async () => { openFileView(await getResource('file_big')); return { seg: !!document.querySelector('#file-view .seg'), md: !!document.querySelector('#file-view .body'), len: document.querySelector('#file-view code').textContent.length, tok: document.querySelectorAll('#file-view .token').length }; });
check('plus de 512 Ko : brut, entier, sans bascule ni couleur', !g.seg && !g.md && g.len === 600008 && g.tok === 0, g);
const ms = await page.evaluate(async () => {
  const data = new TextEncoder().encode('une ligne de journal ordinaire, ni courte ni longue\n'.repeat(100000)).buffer;
  const t = performance.now(); openFileView({ id: 'file_max', kind: 'library', spaceId: activeSpaceId, class: 'inline', name: 'max.log', mime: 'text/plain', data });
  document.querySelector('#file-view code').getBoundingClientRect(); return { size: data.byteLength, ms: Math.round(performance.now() - t) };
});
console.log('  mesure : ' + ms.size + ' octets affichés en ' + ms.ms + ' ms');
check('proche du plafond : ouvert', await page.evaluate(() => document.querySelector('.file-view-name').textContent === 'max.log'));

check('aucune erreur console', errors.length === 0, errors);
await browser.close();
console.log(failures.length ? '\n' + failures.length + ' échec(s)' : '\nTout est vert');
process.exit(failures.length ? 1 : 0);
