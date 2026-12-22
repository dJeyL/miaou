// Verify — accueil, page de l'Espace, création et couleur (space-page.js).
//   A. Général : accueil épuré ; sa page par la ligne sous le nom ; « Nouvelle » y ramène
//   B. un autre Espace s'ouvre sur sa page ; chaque onglet a son contenu ; comptes
//   C. premier message : la page s'efface, la zone de saisie va en bas
//   D. renommer, instructions (brouillon par Espace), couleur : gardés après rechargement
//   E. nouvel Espace : disparaît intact, reste dès qu'on y touche
//   F. suppression : cascade, retour à Général
//   G. Réglages › Mémoire, « par espace »
//   H. mobile : rien ne déborde
//   I. menus de la zone de saisie : du côté où ils tiennent
import { launchIsolated } from './stub-backend.js';
import { seedAll } from './seed-fixtures.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dist = process.env.VERIFY_DIST || path.join(root, 'dist/miaou.html');
const failures = [];
const check = (l, c, d) => { console.log((c ? '  ok   ' : '  FAIL ') + l + (c || d === undefined ? '' : ' — ' + JSON.stringify(d))); if (!c) failures.push(l); };
const browser = await launchIsolated();
const errors = [];
const PRO = 'space-seed-pro';
async function open(viewport) {
  const page = await (await browser.newContext({ viewport })).newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.boot = async () => {
    await page.waitForSelector('#composer-text');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('boot-overlay')).opacity === '0');
  };
  await page.goto('file://' + dist); await page.boot();
  await seedAll(page); await page.reload(); await page.boot();
  return page;
}
const page = await open({ width: 1280, height: 820 });
const mode = (p = page) => p.evaluate(() => homeMode());
const seen = (s, p = page) => p.evaluate((x) => { const e = document.querySelector(x); return !!e && e.getClientRects().length > 0; }, s);
const counts = (re) => page.waitForFunction((r) => new RegExp(r).test(document.getElementById('space-counts').textContent), re, { timeout: 4000 }).then(() => true, () => false);

console.log('A. Accueil de Général');
check('au démarrage : épuré, sans contenu d\'Espace', await mode() === 'calm' && !(await seen('#space-body')) && !(await seen('#space-head')));
const calm = await page.evaluate(() => { const r = document.querySelector('.input-wrap').getBoundingClientRect(), c = document.getElementById('chat-col').getBoundingClientRect();
  return { mid: (r.top + r.bottom) / 2 - c.top, h: c.height }; });
check('la zone de saisie est vers le milieu de la colonne', calm.mid > calm.h * .35 && calm.mid < calm.h * .62, calm);
const topBefore = await page.evaluate(() => composerTopPx());
await page.evaluate(() => renderWelcomeTipFitted(document.querySelector('.welcome-screen'), 'Une astuce assez courte pour tenir ici.', false));
check('l\'astuce est sous la zone de saisie et ne la déplace pas', await seen('#home-tip .welcome-tip') && await page.evaluate((t) => composerTopPx() === t
  && document.querySelector('.welcome-tip-content').getBoundingClientRect().top > document.querySelector('.composer').getBoundingClientRect().bottom, topBefore));
await page.click('#space-open');
check('la ligne sous le nom ouvre la page', await mode() === 'page' && await seen('#space-body') && await seen('#space-head') && !(await seen('#home-tip')));
check('nom de Général non modifiable, pas de suppression', await page.evaluate(() => { selectSpaceTab('settings'); return document.getElementById('space-name').contentEditable === 'false' && document.getElementById('space-delete-row').hidden; }));
await page.click('.new-btn');
check('« Nouvelle » ramène à l\'accueil épuré', await mode() === 'calm');

console.log('B. Page d\'un Espace');
await page.click('#space-select-btn');
await page.waitForFunction(() => getComputedStyle(document.getElementById('space-menu')).opacity === '1');
await page.waitForFunction(() => [...document.querySelectorAll('#space-menu small')].every(s => s.textContent), null, { timeout: 4000 });
check('menu : vignette et contenu par Espace', await page.evaluate(() => document.querySelectorAll('#space-menu .space-tile').length === loadSpaces().length));
await page.locator('#space-menu .model-opt', { hasText: 'Pro' }).click();
check('changer d\'Espace mène à sa page', await mode() === 'page' && await page.evaluate(() => document.getElementById('space-name').textContent) === 'Pro');
check('la zone de saisie nomme l\'Espace', await page.evaluate(() => document.getElementById('composer-text').placeholder.includes('Pro')));
await page.evaluate(async (id) => { await ingestLibraryFiles([new File(['a;b'], 'inventaire.csv', { type: 'text/csv' }), new File(['# t'], 'charte.md', { type: 'text/markdown' })]); }, PRO);
check('comptes de l\'en-tête, à jour après un dépôt', await counts('^5 conversations, 2 fichiers, 2 souvenirs$'), await page.evaluate(() => document.getElementById('space-counts').textContent));
check('même compte dans la barre latérale', await page.evaluate(() => document.getElementById('space-open-label').textContent === '2 fichiers, 2 souvenirs'));
const WITNESS = { files: '#space-files-list .mem-item', memories: '#space-memory-list .mem-item', summaries: '#summary-list .mem-item', instructions: '#space-instructions-input', settings: '#space-hues .space-hue.active' };
for (const [t, w] of Object.entries(WITNESS)) {
  await page.click('#space-tab-' + t);
  const ok = await page.waitForFunction((s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; }, w, { timeout: 3000 }).then(() => true, () => false);
  const only = await page.evaluate(() => [...document.querySelectorAll('.space-panel')].filter(p => p.getClientRects().length).length);
  check('onglet ' + t + ' : son contenu, seul', ok && only === 1, { ok, only });
}
await page.focus('#space-tab-settings'); await page.keyboard.press('ArrowRight');
check('flèches entre onglets, en boucle', await page.evaluate(() => document.activeElement.id === 'space-tab-files' && _spaceTab === 'files'));
await page.fill('#library-filter', 'chart');
check('filtre des fichiers', await page.evaluate(() => [...document.querySelectorAll('#space-files-list .mem-item')].filter(e => e.getClientRects().length).length === 1));
await page.fill('#library-filter', 'zzz');
check('filtre sans résultat : le dit', await seen('#library-filter-empty'));
await page.fill('#library-filter', '');
await page.evaluate(() => { callInternalTool('memory__create', { content: 'Écrit par le modèle', scope: 'space' }, { convId: null, spaceId: activeSpaceId }); });
check('un souvenir écrit par le modèle change le compte', await counts('3 souvenirs'));

const greet = () => page.evaluate(() => { const k = [...document.querySelectorAll('.welcome-screen > *')].map(e => e.getBoundingClientRect()), w = document.querySelector('.input-wrap').getBoundingClientRect();
  return Math.abs((Math.min(...k.map(r => r.left)) + Math.max(...k.map(r => r.right))) / 2 - (w.left + w.right) / 2); });
check('mot d\'accueil centré sur la zone de saisie', await greet() < 2, await greet());

console.log('C. Premier message');
await page.evaluate(() => { document.getElementById('chat-col').scrollTop = 200; });
await page.fill('#composer-text', 'Bonjour'); await page.click('#send-btn');
await page.waitForFunction(() => homeMode() === null && document.querySelector('#thread .msg.assistant .body'), null, { timeout: 8000 });
await page.waitForTimeout(500);
const after = await page.evaluate(() => { const c = document.querySelector('.composer').getBoundingClientRect(), col = document.getElementById('chat-col').getBoundingClientRect();
  return { gap: col.bottom - c.bottom, scroll: document.getElementById('chat-col').scrollTop, msg: document.querySelector('#thread .msg.user').getBoundingClientRect().top >= col.top }; });
check('la saisie est au bas de la colonne, le message visible', Math.abs(after.gap) <= 1 && after.scroll === 0 && after.msg, after);
check('plus rien de la page', !(await seen('#space-head')) && !(await seen('#space-body')));
check('la conversation est dans l\'Espace', await page.evaluate((id) => loadConversation(currentConvId).spaceId === id, PRO));
await page.waitForFunction(() => !sending, null, { timeout: 8000 });

console.log('D. Écritures');
await page.click('#space-open');
await page.click('#space-name'); await page.keyboard.press('Meta+A'); await page.keyboard.type('Atelier'); await page.keyboard.press('Escape');
check('Échap annule le nom, la page reste', await page.evaluate(() => document.getElementById('space-name').textContent) === 'Pro' && await mode() === 'page');
await page.click('#space-name'); await page.keyboard.press('Meta+A'); await page.keyboard.type('Atelier'); await page.keyboard.press('Enter');
check('Entrée renomme, partout', await page.evaluate(() => getSpace(activeSpaceId).name === 'Atelier' && document.getElementById('space-select-label').textContent === 'Atelier' && document.querySelector('#space-select-tile').textContent === 'A'));
await page.click('#space-name'); await page.keyboard.press('Meta+A'); await page.keyboard.press('Backspace'); await page.keyboard.press('Enter');
check('un nom vide est refusé', await page.evaluate(() => document.getElementById('space-name').textContent === 'Atelier' && getSpace(activeSpaceId).name === 'Atelier'));
await page.click('#space-tab-instructions');
await page.fill('#space-instructions-input', 'Réponds en vers.');
await page.evaluate(() => { pickSpace(DEFAULT_SPACE_ID); });
await page.evaluate((id) => openSpacePageOf(id, 'instructions'), PRO);
check('le brouillon survit à un détour par un autre Espace', await page.inputValue('#space-instructions-input') === 'Réponds en vers.' && await page.evaluate(() => document.getElementById('space-tab-instructions').classList.contains('has-draft')));
check('rien d\'écrit avant Enregistrer', await page.evaluate(() => !getSpace(activeSpaceId).description.includes('vers')));
await page.waitForTimeout(250); await page.click('#space-instructions-save');
check('Enregistrer : envoyées au modèle', await page.evaluate(() => buildSystemMessage().content.includes('Réponds en vers.')));
await page.click('#space-tab-settings');
await page.click('.space-hue[data-hue="265"]');
check('couleur : la vignette suit, partout', await page.evaluate(() => [...document.querySelectorAll('#space-page-tile .space-tile, #space-select-tile .space-tile')].every(t => t.style.getPropertyValue('--sh') === '265')));
const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent'));
await page.click('#space-lib-max .seg[data-mode="read-only"]');
check('plafond abaissé : le défaut suit, appliqué aussitôt', await page.evaluate(() => { const m = effectiveLibraryMode(null, getSpace(activeSpaceId)); return m.max === 'read-only' && m.spaceMode === 'read-only'; }));
await page.reload(); await page.boot();
check('après rechargement : nom, instructions, couleur', await page.evaluate((id) => { const s = getSpace(id); return s.name === 'Atelier' && s.description === 'Réponds en vers.' && s.hue === 265; }, PRO));
check('l\'accent de l\'interface n\'a pas bougé', await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent')) === accent);
check('chaque Espace existant a reçu une teinte', await page.evaluate(() => loadSpaces().every(s => isSpaceHue(s.hue))));

console.log('E. Nouvel Espace');
const n0 = await page.evaluate(() => loadSpaces().length);
const spaces = () => page.evaluate(() => loadSpaces().length);
const gone = () => page.waitForFunction((n) => loadSpaces().length === n, n0, { timeout: 3000 }).then(() => true, () => false);
await page.evaluate(() => createSpaceAndOpen());
check('créé tout de suite, page affichée, nom prêt', await spaces() === n0 + 1 && await mode() === 'page' && await page.evaluate(() => document.activeElement.id === 'space-name' && getSelection().toString() === 'Nouvel espace'));
await page.evaluate((id) => pickSpace(id), PRO);
check('quitté intact : il disparaît', await gone());
await page.evaluate(() => createSpaceAndOpen());
await page.keyboard.type('Gardé'); await page.keyboard.press('Enter');
await page.evaluate((id) => pickSpace(id), PRO); await page.waitForTimeout(300);
check('renommé : il reste', await spaces() === n0 + 1 && await page.evaluate(() => loadSpaces().some(s => s.name === 'Gardé')));
await page.evaluate(() => createSpaceAndOpen());
await page.evaluate(() => saveMemory({ id: genMemoryId(), content: 'x', created_at: 1, updated_at: 1, suppressed: false, scope: activeSpaceId }));
await page.evaluate((id) => pickSpace(id), PRO); await page.waitForTimeout(300);
check('non renommé mais rempli : il reste', await spaces() === n0 + 2);
check('teintes distinctes à la création', await page.evaluate(() => { const h = loadSpaces().map(spaceHue); return new Set(h).size === h.length; }), await page.evaluate(() => loadSpaces().map(spaceHue)));

console.log('F. Suppression');
await page.evaluate(() => openSpacePageOf(loadSpaces().find(s => s.name === 'Atelier').id, 'settings'));
await page.waitForFunction(() => /Emporte 6 conversations/.test(document.getElementById('space-delete-hint').textContent), null, { timeout: 3000 }).catch(() => {});
check('dit ce qu\'il emporte', await page.evaluate(() => /^Emporte 6 conversations, 3 souvenirs, 2 fichiers\. Sans retour\.$/.test(document.getElementById('space-delete-hint').textContent)), await page.evaluate(() => document.getElementById('space-delete-hint').textContent));
await page.click('#space-delete-btn');
check('un premier clic arme seulement', await page.evaluate((id) => !!getSpace(id) && document.getElementById('space-delete-btn').classList.contains('armed'), PRO));
const other = await page.evaluate(() => { const id = loadSpaces().find(s => s.name === 'Gardé').id; openSpacePageOf(id, 'settings'); return id; });
await page.click('#space-delete-btn');
check('armé pour un Espace, il ne supprime pas celui qu\'on ouvre ensuite', await page.evaluate((id) => !!getSpace(id) && activeSpaceId === id, other));
await page.evaluate((id) => openSpacePageOf(id, 'settings'), PRO);
check('revenu au repos en changeant d\'Espace', await page.evaluate(() => { const b = document.getElementById('space-delete-btn'); return !b.classList.contains('armed') && b.textContent === 'Supprimer…'; }));
await page.click('#space-delete-btn');
await page.click('#space-delete-btn');
await page.waitForFunction((id) => !getSpace(id), PRO, { timeout: 5000 }).catch(() => {});
check('supprimé avec son contenu, retour à Général', await page.evaluate(async (id) => !getSpace(id) && activeSpaceId === DEFAULT_SPACE_ID && !spaceConvIds(id, loadConversations()).size
  && !loadMemories().some(m => m.scope === id) && !(await countResourcesBySpace(id)), PRO) && await mode() === 'calm');

console.log('G. Réglages › Mémoire');
await page.evaluate(() => openMemoryDrawer());
await page.waitForFunction(() => document.querySelectorAll('#memory-spaces .space-row').length === loadSpaces().length, null, { timeout: 3000 }).catch(() => {});
await page.locator('#memory-spaces .space-row', { hasText: 'Gardé' }).click();
check('« par espace » mène aux souvenirs de l\'Espace, réglages fermés', await page.evaluate(() => getSpace(activeSpaceId).name === 'Gardé' && _spaceTab === 'memories' && homeMode() === 'page' && !settingsOpen()));

console.log('I. Menus de la zone de saisie : visibles en entier, sur les deux accueils');
await page.evaluate(() => { for (const id of ['composer-model', 'composer-mcp', 'composer-local', 'composer-reasoning']) document.getElementById(id).hidden = false;
  // Aucun serveur dans la fixture : le menu MCP reçoit de quoi remplir sa hauteur.
  window.renderComposerMcpOptions = () => { document.getElementById('composer-mcp-menu').innerHTML = '<div class="model-opt"><span>serveur</span></div>'.repeat(14); }; });
// Une bibliothèque garnie : sa barre de tri (z-index propres) est sous les menus.
const LIB = await page.evaluate(async () => { const id = loadSpaces().find(s => s.name === 'Gardé').id; await ingestLibraryFile(id, new File(['a'], 'a.txt', { type: 'text/plain' })); return id; });
await page.waitForFunction(() => getComputedStyle(document.getElementById('settings')).visibility === 'hidden');
for (const h of [820, 560]) for (const where of ['page', 'calm']) {
  await page.setViewportSize({ width: 1280, height: h });
  await page.evaluate((w) => { if (w[0] === 'page') openSpacePageOf(w[1], 'files'); else { pickSpace(DEFAULT_SPACE_ID); newConversation(); } document.getElementById('chat-col').scrollTop = 0; }, [where, LIB]);
  if (where === 'page') await page.waitForSelector('#library-sort-date.active');
  await page.waitForFunction((x) => homeMode() === x && innerHeight > 0, where);
  for (const [id, open] of [['composer-model-menu', 'toggleComposerModelMenu'], ['composer-mcp-menu', 'toggleComposerMcpMenu'], ['composer-local-menu', 'toggleComposerLocalMenu'], ['composer-reasoning-menu', 'toggleComposerReasoningMenu'], ['skill-ac', null]]) {
    if (open) await page.evaluate((f) => { document.querySelectorAll('.composer .pill-select, .composer .composer-model').forEach(e => { e.hidden = false; }); window[f] ? window[f]() : eval(f)(); }, open);
    else { await page.focus('#composer-text'); await page.keyboard.type('/'); }
    await page.waitForFunction((x) => { const e = document.getElementById(x), c = getComputedStyle(e); return c.visibility === 'visible' && c.opacity === '1' && e.getClientRects().length > 0 && !e.getAnimations().length; }, id, { timeout: 3000 }).catch(() => {});
    const g = await page.evaluate((x) => { const r = document.getElementById(x).getBoundingClientRect(), c = document.getElementById('chat-col').getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height), col: [Math.round(c.top), Math.round(c.bottom)] }; }, id);
    check(where + ' ' + h + ' : ' + id, g.h > 40 && g.t >= g.col[0] && g.b <= g.col[1], g);
    // Rien du contenu ne traverse le menu : le point touché lui appartient partout.
    const holes = await page.evaluate((x) => { const e = document.getElementById(x), r = e.getBoundingClientRect(), out = [];
      for (let y = r.top + 4; y < r.bottom - 4; y += 8) for (let i = r.left + 4; i < r.right - 4; i += 12) { const t = document.elementFromPoint(i, y); if (!e.contains(t)) out.push(t && (t.id || t.className)); }
      return [...new Set(out)]; }, id);
    check(where + ' ' + h + ' : ' + id + ', rien ne passe par-dessus', !holes.length, holes);
    if (open) await page.evaluate((x) => { document.getElementById(x).classList.remove('show'); }, id).then(() => page.waitForFunction((x) => getComputedStyle(document.getElementById(x)).visibility === 'hidden', id));
    else { await page.keyboard.press('Backspace'); await page.waitForFunction(() => document.getElementById('skill-ac').hidden); }
  }
}

console.log('H. Mobile');
const m = await open({ width: 390, height: 800 });
await m.evaluate((id) => openSpacePageOf(id), PRO);
for (const t of Object.keys(WITNESS)) {
  await m.evaluate((x) => selectSpaceTab(x), t); await m.waitForTimeout(120);
  check(t + ' : son onglet est amené en vue', await m.waitForFunction((x) => { const b = document.getElementById('space-tab-' + x).getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; }, t, { timeout: 2000 }).then(() => true, () => false));
  check(t + ' : pas de débordement horizontal', await m.evaluate(() => { const c = document.getElementById('chat-col'); return c.scrollWidth <= c.clientWidth && document.documentElement.scrollWidth <= innerWidth; }));
}
await m.evaluate(() => {   // le cas chargé : serveurs injoignables, et un agent au travail
  for (const [id, label] of [['auth-pending', '2 serveurs injoignables'], ['agent-count', '2 agents']]) { document.getElementById(id).hidden = false; document.getElementById(id + '-label').textContent = label; }
});
check('prémisse : les deux témoins sont affichés', await seen('#auth-pending', m) && await seen('#agent-count', m) && await seen('.topbar .icon-btn[onclick="openSettings()"]', m));
check('topbar chargée : tout tient, réglages compris', await m.evaluate(() => { const r = [...document.querySelectorAll('.topbar .icon-btn')].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect()); return r.every(x => x.left >= 0 && x.right <= innerWidth); }));

check('aucune erreur console', errors.length === 0, errors.slice(0, 4));
await browser.close();
console.log(failures.length ? '\n' + failures.length + ' ÉCHEC(S)' : '\nTout est vert.');
process.exit(failures.length ? 1 : 0);
