// Verify — volet ancré (dock.js) : à côté du fil, jamais par-dessus au large.
//   A. pousse le fil, sans voile ; second clic et Échap ferment
//   B. onglets ; bibliothèque unique, logée dans la page ou dans le volet
//   C. changement de conversation : l'appel se ferme, contexte et fichiers restent
//   D. le fil suivi au fond le reste à l'ouverture
//   E. largeur réglable, gardée
//   F. moins de 1 100 px : par-dessus ; mobile : plein écran
//   G. déposer un fichier sur le volet l'ajoute à l'Espace, pas au message
import { launchIsolated } from './stub-backend.js';
import { seedAll } from './seed-fixtures.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dist = process.env.VERIFY_DIST || path.join(root, 'dist/miaou.html');
const failures = [];
const check = (l, c, d) => { console.log((c ? '  ok   ' : '  FAIL ') + l + (c || d === undefined ? '' : ' — ' + JSON.stringify(d))); if (!c) failures.push(l); };
const browser = await launchIsolated();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const boot = async () => {
  await page.waitForSelector('#composer-text');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('boot-overlay')).opacity === '0');
};
await page.goto('file://' + dist); await boot();
await seedAll(page); await page.reload(); await boot();
// Une conversation longue, avec un appel d'outil, et une courte.
await page.evaluate(() => {
  const msgs = [];
  for (let i = 0; i < 24; i++) { msgs.push({ role: 'user', content: 'Question ' + i, ts: i + 1 }); msgs.push({ role: 'assistant', content: ('Réponse ' + i + ' ').repeat(60), ts: i + 1, model: 'm' }); }
  msgs.push({ role: 'user', content: 'Lis.', ts: 90 }, { role: 'tool-ack', kind: 'mcp_call', name: 'web__fetch', server: 'web', args: { url: 'https://example.org' }, result: 'corps du résultat', ts: 91 }, { role: 'assistant', content: 'Lu.', ts: 92, model: 'm' });
  saveConversation({ id: 'dock-long', title: 'Longue', timestamp: Date.now(), messages: msgs, spaceId: DEFAULT_SPACE_ID });
  saveConversation({ id: 'dock-court', title: 'Courte', timestamp: Date.now(), messages: [{ role: 'user', content: 'a', ts: 1 }, { role: 'assistant', content: 'b', ts: 2, model: 'm' }], spaceId: DEFAULT_SPACE_ID });
});
const openConv = async (id) => { await page.evaluate((x) => selectConv(x, true), id); await page.waitForFunction((x) => currentConvId === x && document.querySelector('#thread .msg.assistant'), id); await page.waitForTimeout(250); };
await openConv('dock-long');
const settled = () => page.waitForFunction(() => { const d = document.getElementById('dock'); return dockVisible() ? Math.abs(d.offsetWidth - (innerWidth < 768 ? innerWidth : _dockW)) < 1 : d.offsetWidth === 0 || getComputedStyle(d).visibility === 'hidden'; });
const geo = () => page.evaluate(() => { const c = document.getElementById('chat-col').getBoundingClientRect(), d = document.getElementById('dock').getBoundingClientRect(), t = document.querySelector('.topbar').getBoundingClientRect();
  return { colW: c.width, colR: c.right, dockL: d.left, dockR: d.right, dockT: d.top, topB: t.bottom, topR: t.right, vw: innerWidth }; });

console.log('A. À côté du fil');
const g0 = await geo();
await page.click('#ctx-counter'); await settled();
const g1 = await geo();
check('le compteur ouvre le contexte, le fil rétrécit d\'autant', await page.evaluate(() => dockShown('ctx')) && Math.abs(g0.colW - g1.colW - (g1.dockR - g1.dockL)) <= 1 && Math.abs(g1.colR - g1.dockL) <= 1, g1);
check('sous la topbar, qui garde toute la largeur', Math.abs(g1.dockT - g1.topB) <= 1 && g1.topR === g1.vw, g1);
check('aucun voile', await page.evaluate(() => !document.querySelector('.backdrop.show')));
check('on peut écrire pendant qu\'il est ouvert', await page.evaluate(() => { const t = document.getElementById('composer-text'); t.focus(); const r = t.getBoundingClientRect(); return document.activeElement === t && t.contains(document.elementFromPoint(r.x + 5, r.y + 5)); }));
await page.click('#ctx-counter'); await settled();
check('second clic : fermé, le fil reprend sa largeur', await page.evaluate(() => !dockVisible()) && (await geo()).colW === g0.colW);
await page.evaluate(() => openContextInspector()); await settled();
await page.mouse.move(700, 300); await page.waitForTimeout(150); await page.evaluate(() => hideTip());
const sb = await page.evaluate(() => document.getElementById('app').classList.contains('sidebar-open'));
await page.keyboard.press('Escape');
check('Échap ferme le volet, pas la barre latérale', await page.evaluate(() => !dockVisible()) && await page.evaluate(() => document.getElementById('app').classList.contains('sidebar-open')) === sb);

console.log('B. Onglets et bibliothèque');
await page.click('#dock-files-btn'); await settled();
check('fichiers : panneau logé dans le volet, bouton enfoncé', await page.evaluate(() => dockShown('files') && document.getElementById('dock-files').contains(document.getElementById('space-files-panel')) && document.getElementById('dock-files-btn').getAttribute('aria-pressed') === 'true'));
check('pas d\'onglet « Appel » sans appel', await page.evaluate(() => document.getElementById('dock-tab-call').hidden));
await page.evaluate(() => openSpacePage('files')); await page.waitForTimeout(300);
check('sur la page de l\'Espace : le panneau y revient, l\'onglet s\'efface', await page.evaluate(() => document.getElementById('space-panel-files').contains(document.getElementById('space-files-panel')) && !dockVisible() && document.querySelectorAll('#space-files-panel').length === 1));
await page.evaluate(() => hideTip()); await page.keyboard.press('Escape'); await page.waitForTimeout(100);
check('Échap n\'y ferme pas un volet qu\'on ne voit pas', await page.evaluate(() => _dockTab === 'files'));
await page.evaluate(() => { if (!document.getElementById('app').classList.contains('sidebar-open')) toggleSidebar(); });
await openConv('dock-long'); await settled();
check('la conversation suivante retrouve les fichiers', await page.evaluate(() => dockShown('files') && document.getElementById('dock-files').contains(document.getElementById('space-files-panel'))));

console.log('C. Appel d\'outil');
await page.evaluate(() => document.querySelector('#thread .ack-inspect').click()); await settled();
check('la loupe ouvre l\'onglet « Appel », rempli', await page.evaluate(() => dockShown('call') && document.getElementById('inspect-body').textContent.includes('corps du résultat') && !document.getElementById('dock-tab-call').hidden));
await page.click('#dock-tab-ctx');
check('l\'onglet Contexte n\'oublie pas l\'appel', await page.evaluate(() => dockShown('ctx') && !document.getElementById('dock-tab-call').hidden));
await page.click('#dock-tab-call');
await openConv('dock-court');
check('changer de conversation ferme le détail d\'un appel', await page.evaluate(() => !dockVisible() && _inspectEntry === null));
await page.evaluate(() => openContextInspector()); await settled();
const before = await page.textContent('#ctx-table-body');
await openConv('dock-long');
check('le contexte reste ouvert et suit la conversation', await page.evaluate(() => dockShown('ctx')) && await page.textContent('#ctx-table-body') !== before);
await page.evaluate(() => { document.querySelector('#thread .ack-inspect').click(); selectDockTab('ctx'); });
await openConv('dock-court');
check('un appel laissé derrière un autre onglet ne survit pas non plus', await page.evaluate(() => dockShown('ctx') && _inspectEntry === null && document.getElementById('dock-tab-call').hidden));
await page.evaluate(() => closeDock());

console.log('D. Suivi du fond');
await openConv('dock-long'); await page.waitForTimeout(700);
const atEnd = () => page.evaluate(() => { const m = document.getElementById('messages'); return m.scrollHeight - m.scrollTop - m.clientHeight; });
check('prémisse : au fond', await atEnd() < 4, await atEnd());
await page.evaluate(() => openDock('ctx')); await settled(); await page.waitForTimeout(500);
check('ouvert : toujours au fond', await atEnd() < 4, await atEnd());
await page.evaluate(() => closeDock()); await settled(); await page.waitForTimeout(500);
check('fermé : toujours au fond', await atEnd() < 4, await atEnd());

console.log('E. Largeur');
await page.evaluate(() => openDock('ctx')); await settled();
const w0 = await page.evaluate(() => _dockW);
const h = await page.evaluate(() => { const r = document.getElementById('dock-resizer').getBoundingClientRect(); return { x: r.x + 3, y: r.y + 300 }; });
await page.mouse.move(h.x, h.y); await page.mouse.down(); await page.mouse.move(h.x - 120, h.y, { steps: 5 }); await page.mouse.up();
check('la poignée élargit', await page.evaluate(() => _dockW) === w0 + 120, await page.evaluate(() => _dockW));
await page.reload(); await boot();
check('largeur gardée après rechargement', await page.evaluate(() => _dockW) === w0 + 120);

console.log('F. Fenêtre étroite');
await page.setViewportSize({ width: 1000, height: 800 });
await openConv('dock-long');
const n0 = (await geo()).colW;
await page.evaluate(() => openDock('ctx')); await settled();
const n1 = await geo();
check('1 000 px : par-dessus, le fil garde sa largeur', n1.colW === n0 && n1.dockL < n1.colR - 100, n1);
await page.setViewportSize({ width: 390, height: 800 });
await page.waitForFunction(() => document.getElementById('dock').getBoundingClientRect().width === innerWidth);
check('mobile : plein écran, contenu sans débordement', await page.evaluate(() => { const r = document.getElementById('dock').getBoundingClientRect(), b = document.getElementById('dock-ctx'); return r.left === 0 && r.top === 0 && b.scrollWidth <= b.clientWidth; }));
await page.evaluate(() => closeDock());
await page.setViewportSize({ width: 1440, height: 800 });

console.log('G. Dépôt de fichier');
await openConv('dock-long'); await page.evaluate(() => openDock('files')); await settled();
const drop = (sel) => page.evaluate((s) => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'depose.txt', { type: 'text/plain' }));
  const el = document.querySelector(s); for (const t of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt })); }, sel);
await drop('#space-files-drop');
const inLib = await page.waitForFunction(() => /depose\.txt/.test(document.getElementById('space-files-list').textContent), null, { timeout: 4000 }).then(() => true, () => false);
check('sur le volet : ajouté à l\'Espace, rien au message', inLib && await page.evaluate(() => pendingAttachments.length === 0));
await drop('#messages');
check('sur le fil : joint au message, rien de plus dans l\'Espace', await page.waitForFunction(() => pendingAttachments.length === 1, null, { timeout: 4000 }).then(() => true, () => false)
  && await page.evaluate(async () => (await countResourcesBySpace(activeSpaceId)) === 1));

check('aucune erreur console', errors.length === 0, errors.slice(0, 4));
await browser.close();
console.log(failures.length ? '\n' + failures.length + ' ÉCHEC(S)' : '\nTout est vert.');
process.exit(failures.length ? 1 : 0);
