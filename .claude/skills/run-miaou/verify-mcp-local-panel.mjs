#!/usr/bin/env node
// Panneau de la pilule `local` en deux colonnes (lot AY, après E13 ; cf.
// docs/mcp.md, point 27, « Surfaces »). Vérifie ce que les tests QuickJS
// n'atteignent pas : géométrie réelle (colonnes, hauteur fixée par la colonne
// du mode, centrage sur le compositeur, repli à une colonne), sections pliées
// cliquées pour de vrai, et clavier.
//
// Montage : aucun proxy. Après le démarrage, `localActiveEntries` est remplacé
// par un serveur `local` chargé (six racines, famille shell, bac à sable
// Seatbelt, « Tout accepter » permis), et la conversation affichée reçoit huit
// accords (cinq git, trois commandes dont un préfixe). Le statut n'est relu
// pour aucune carte (aucune carte MCP configurée) : rien ne part au réseau.
//
// Checklist :
//   A. large (1400×900), souris
//      1. prémisse : pilule visible, « Demander · 8 accords »
//      2. ouvert au clic : deux colonnes côte à côte, 680 px
//      3. hauteur : la colonne de droite = celle du mode, elle ne la pousse pas
//      4. centré sur le cadre du compositeur, dans la fenêtre, au-dessus de la pilule
//      5. pliage : 2 racines + « 10 autres racines · tout voir », total « · 12 » ;
//         2 accords + « 6 autres accords · tout voir », « · 8 »
//      6. vrai clic sur « tout voir » : panneau ouvert, 12 racines, « replier »,
//         hauteur inchangée, colonne de droite qui défile
//      7. vrai clic sur « retirer » : panneau ouvert, 7 accords
//      8. refermé puis rouvert : replié de nouveau
//   B. clavier
//      9. Entrée sur la pilule : focus sur le mode choisi de la bibliothèque
//     10. un arrêt de tabulation par groupe ; Tab vers les modes de `local`,
//         ↓/↑ entre eux, bouclage
//     11. Tab : interrupteur réseau ; Entrée l'ouvre par la modale, qui rend
//         ensuite le focus à la pilule
//     12. Espace sur « tout voir » : déplié, focus gardé (« replier »)
//     13. Entrée sur « retirer » : accord ôté, panneau ouvert, focus sur le suivant
//     14. Entrée sur « tout voir » des accords : focus sur le premier révélé
//     15. Échap : fermé, focus sur la pilule
//     16. Maj+Tab avant le premier : fermé
//     17. Entrée sur un mode : choisi, fermé, focus sur la pilule
//   C. étroit (740×700)
//     18. une colonne, 340 px, dans la fenêtre, borné au-dessus de la pilule, défile
//   19. aucune erreur console
//
// VERIFY_DIST=<chemin> rejoue sur un autre build (rouge attendu sur le code
// d'avant : une colonne, alignée sur la pilule, rien de plié, pas de clavier).
import { launchIsolated } from './stub-backend.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = process.env.VERIFY_DIST || path.join(repoRoot, 'dist/miaou.html');
const headed = process.argv.includes('--headed');

const browser = await launchIsolated({ headless: !headed });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

const failures = [];
let passed = 0;
function check(label, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + label); return; }
  failures.push(label);
  console.log('  FAIL  ' + label + (detail !== undefined ? '  → ' + JSON.stringify(detail) : ''));
}

await page.goto('file://' + distPath);
await page.waitForSelector('#composer-text');
await page.waitForFunction(() => {
  const o = document.getElementById('boot-overlay');
  return !o || getComputedStyle(o).opacity === '0';
}, null, { timeout: 15000 });

await page.evaluate(() => {
  const st = normalizeLocalStatus({ servers: { local: {
    roots: [
      { path: '/home/u/dev/atelier', ceiling: 'unrestricted', max_mode: 'unrestricted', git: { branch: 'main', dirty: true, ahead: 2 } },
      { path: '/home/u/dev/galerie', ceiling: 'unrestricted', max_mode: 'unrestricted', git: { branch: 'feat/upload' } },
      { path: '/home/u/dev/notes', ceiling: 'accept-edits', max_mode: 'accept-edits', git: null },
      { path: '/home/u/dev/api', ceiling: 'sandboxed', max_mode: 'sandboxed', git: { branch: 'main' } },
      { path: '/home/u/dev/site', ceiling: 'ask', max_mode: 'ask', git: { branch: 'main' } },
      { path: '/home/u/docs', ceiling: 'read-only', max_mode: 'read-only', git: null },
      // Six de plus depuis AZ-2 : la section de la bibliothèque allonge la colonne
      // de gauche, et six racines dépliées tenaient sans défiler (point 6).
      ...[1, 2, 3, 4, 5, 6].map((n) => ({ path: '/home/u/dev/extra-' + n, ceiling: 'ask', max_mode: 'ask', git: null })),
    ],
    modes: ['read-only', 'ask', 'accept-edits', 'sandboxed', 'unrestricted'],
    dangerous_modes: true,
    families: { fs: true, git: true, shell: true },
    sandbox: { available: true, kind: 'seatbelt', reports_denials: true, unrestricted_wide: true },
  } } });
  window.__entries = [{ server: 'proxy', upstream: 'local', status: st.servers.local }];
  window.localActiveEntries = () => window.__entries;
  setLocalState(currentConvId, { mode: 'ask', network: false, grants: [
    'git_add', 'git_commit', 'git_init', 'git_switch', 'git_restore',
    { tool: 'bash', command: 'uv run pytest tests/test_x.py -q', cwd: '/home/u/dev/atelier' },
    { tool: 'bash', prefix: ['uv', 'run', 'pytest'], cwd: '/home/u/dev/atelier' },
    { tool: 'bash', command: 'npm test', cwd: '/home/u/dev/galerie', network: 'open' },
  ] });
});

const menuSel = '#composer-local-menu';
const settled = () => page.waitForFunction((s) => {
  const m = document.querySelector(s);
  const cs = getComputedStyle(m);
  return m.classList.contains('show') && cs.visibility === 'visible' && cs.opacity === '1' && cs.transform === 'none';
}, menuSel);
const closed = () => page.waitForFunction((s) => !document.querySelector(s).classList.contains('show'), menuSel);
const isOpen = () => page.evaluate((s) => document.querySelector(s).classList.contains('show'), menuSel);
const geo = () => page.evaluate((s) => {
  const r = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
  const m = document.querySelector(s);
  const cols = m.querySelectorAll('.local-col');
  const sc = m.querySelector('.local-col-scroll');
  return {
    menu: r(m), left: r(cols[0]), right: r(cols[1]),
    wrap: r(document.querySelector('.input-wrap')), pill: r(document.getElementById('composer-local-btn')),
    vw: innerWidth, vh: innerHeight,
    scroll: { sh: sc.scrollHeight, ch: sc.clientHeight },
    menuScroll: { sh: m.scrollHeight, ch: m.clientHeight },
  };
}, menuSel);
const panel = () => page.evaluate((s) => {
  const m = document.querySelector(s);
  const secs = [...m.querySelectorAll('.local-sec')].map((e) => e.textContent);
  return {
    secs,
    roots: m.querySelectorAll('.local-root').length,
    grants: m.querySelectorAll('.local-grant').length,
    more: [...m.querySelectorAll('.local-more')].map((e) => e.textContent),
    stateGrants: localStateOnScreen().grants.length,
  };
}, menuSel);
const focusInfo = () => page.evaluate(() => {
  const a = document.activeElement;
  return { id: a && a.id, kb: a && a.dataset ? a.dataset.kb || null : null, text: a ? (a.textContent || '').slice(0, 40) : null };
});
const quietPointer = async () => {
  await page.mouse.move(2, 2);
  await page.evaluate(() => { if (typeof hideTip === 'function') hideTip(); });
  await page.waitForFunction(() => typeof tipIsVisible !== 'function' || !tipIsVisible());
};
const clickCenter = async (sel) => {
  const b = await page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
  await page.mouse.click(b.x, b.y);
};

// ═══ A. Large, souris ═══
console.log('\nA. Large (1400×900), souris');
const pillText = await page.evaluate(() => document.getElementById('composer-local-btn').textContent.trim());
check('1. prémisse : pilule « Demander · 8 accords »', pillText === 'Demander · 8 accords', pillText);
// Le textContent garde l'espace même quand le rendu l'avale (« 8accords » vu le
// 2026-12-14) : écart MESURÉ entre la fin du nombre et le début du mot.
const gap = await page.evaluate(() => {
  const g = document.querySelector('#composer-local-btn .local-grants');
  const num = [...g.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
  const r = document.createRange(); r.selectNodeContents(num);
  const word = g.querySelector('.pill-wide-1');
  const w = document.createRange(); w.selectNodeContents(word.firstChild);
  // Premier glyphe visible : le rectangle du mot sans son espace de tête.
  w.setStart(word.firstChild, word.firstChild.textContent.search(/\S/));
  return w.getBoundingClientRect().left - r.getBoundingClientRect().right;
});
check('1a. espace rendue entre le nombre et « accords »', gap >= 2, gap);

// Geste réel : le pointeur survole la pilule (sa bulle s'affiche), puis clique.
const pillBox = await page.evaluate(() => { const r = document.getElementById('composer-local-btn').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
await page.mouse.move(pillBox.x, pillBox.y);
await page.waitForFunction(() => tipIsVisible());
await page.mouse.click(pillBox.x, pillBox.y);
await settled();
// À l'ouverture, le statut relu re-rend la pilule (syncLocalModeUI) sous le
// pointeur immobile ; le moindre mouvement de la main fait ensuite entrer le
// pointeur dans le nouveau contenu. Ici aucun statut n'est relu (pas de carte) :
// le re-rendu est provoqué à la main.
await page.evaluate(() => syncLocalModeUI());
await page.mouse.move(pillBox.x + 1, pillBox.y);
await page.waitForTimeout(400);
const tipAfter = await page.evaluate(() => ({ visible: tipIsVisible(), owner: _tipOwner && (_tipOwner.id || _tipOwner.className) }));
check('1b. clic sur la pilule : pas d\'infobulle par-dessus le panneau', !tipAfter.visible, tipAfter);
let g = await geo();
check('2. deux colonnes côte à côte', g.right.l >= g.left.r - 1 && Math.abs(g.right.t - g.left.t) < 1, g);
check('2. largeur 680 px', Math.abs(g.menu.w - 680) < 1, g.menu.w);
check('3. colonne de droite à la hauteur de celle du mode', Math.abs(g.right.h - g.left.h) < 1, { left: g.left.h, right: g.right.h });
const wrapMid = (g.wrap.l + g.wrap.r) / 2, menuMid = (g.menu.l + g.menu.r) / 2;
check('4. centré sur le cadre du compositeur', Math.abs(wrapMid - menuMid) <= 1, { wrapMid, menuMid });
check('4. dans la fenêtre', g.menu.l >= 12 - 0.5 && g.menu.r <= g.vw - 12 + 0.5 && g.menu.t >= 0, g.menu);
check('4. au-dessus de la pilule, ou dessous si elle n\'y tient pas (accueil)', g.menu.b <= g.pill.t || g.menu.t >= g.pill.b, { menuBottom: g.menu.b, pillTop: g.pill.t });
let p = await panel();
check('5. racines pliées : deux montrées', p.roots === 2, p.roots);
check('5. accords pliés : deux montrés', p.grants === 2, p.grants);
check('5. liens « tout voir »', JSON.stringify(p.more) === JSON.stringify(['10 autres racines · tout voir', '6 autres accords · tout voir']), p.more);
check('5. totaux dans les titres', p.secs.includes('Racines · 12') && p.secs.includes('Accords «\u00a0toujours\u00a0» · 8'), p.secs);

const heightBefore = g.menu.h;
await clickCenter(menuSel + ' [data-kb="more:roots"]');
await page.waitForTimeout(200);
p = await panel();
check('6. vrai clic sur « tout voir » : panneau ouvert', await isOpen());
check('6. douze racines, « replier »', p.roots === 12 && p.more[0] === 'replier', p);
g = await geo();
check('6. hauteur inchangée (la colonne du mode la fixe)', Math.abs(g.menu.h - heightBefore) < 1, { before: heightBefore, after: g.menu.h });
check('6. la colonne de droite défile', g.scroll.sh > g.scroll.ch + 10, g.scroll);

// Douze racines dépliées poussent les accords sous le bas de la colonne qui
// défile : l'amener à l'écran avant le vrai clic (scrollIntoView du bouton
// lui-même, ce que ferait l'utilisateur à la molette).
await page.evaluate((s) => document.querySelector(s + ' .local-grant button').scrollIntoView({ block: 'nearest' }), menuSel);
await clickCenter(menuSel + ' .local-grant button');
await page.waitForTimeout(200);
p = await panel();
check('7. vrai clic sur « retirer » : panneau ouvert', await isOpen());
check('7. sept accords', p.stateGrants === 7, p.stateGrants);

await quietPointer();
await page.keyboard.press('Escape');
await closed();
await clickCenter('#composer-local-btn');
await settled();
p = await panel();
check('8. rouvert : replié de nouveau', p.roots === 2 && p.more[0] === '10 autres racines · tout voir', p);
await quietPointer();
await page.keyboard.press('Escape');
await closed();

// ═══ B. Clavier ═══
console.log('\nB. Clavier');
await page.evaluate(() => document.getElementById('composer-local-btn').focus());
await page.keyboard.press('Enter');
await settled();
// Depuis AZ-2, le panneau ouvre sur la section de la bibliothèque (ses modes
// portent `.lib-mode`) : le focus va au mode choisi de CE groupe, et chaque
// groupe de modes a son arrêt de tabulation. Tab passe aux modes de `local`.
let f = await focusInfo();
check('9. Entrée sur la pilule : focus sur le mode choisi de la bibliothèque', f.kb === 'lib:ask', f);
const stops = await page.evaluate((s) => {
  const rows = [...document.querySelectorAll(s + ' .local-mode')].filter((r) => r.tabIndex === 0);
  return { lib: rows.filter((r) => r.classList.contains('lib-mode')).length, local: rows.filter((r) => !r.classList.contains('lib-mode')).length };
}, menuSel);
check('10. un arrêt de tabulation par groupe de modes', stops.lib === 1 && stops.local === 1, stops);
await page.keyboard.press('Tab');
f = await focusInfo();
check('10. Tab : mode choisi de `local`', f.kb === 'mode:ask', f);
await page.keyboard.press('ArrowDown');
f = await focusInfo();
check('10. ↓ : mode suivant', f.kb === 'mode:accept-edits', f);
await page.keyboard.press('ArrowUp');
await page.keyboard.press('ArrowUp');
f = await focusInfo();
check('10. ↑↑ : premier mode', f.kb === 'mode:read-only', f);
await page.keyboard.press('ArrowUp');
f = await focusInfo();
check('10. ↑ au premier : boucle au dernier', f.kb === 'mode:unrestricted', f);
await page.keyboard.press('Tab');
f = await focusInfo();
check('11. Tab : interrupteur réseau', f.kb === 'net', f);
await page.keyboard.press('Enter');
// Attente bornée : sans l'action clavier, la modale ne vient jamais, et le
// script doit le dire en rouge plutôt que de pendre.
const netDialog = await page.waitForFunction(() => document.getElementById('local-net-dialog').open, null, { timeout: 3000 })
  .then(() => true, () => false);
check('11. Entrée : modale du réseau, panneau fermé', netDialog && !(await isOpen()));
if (!netDialog) { console.log(`\n${passed} PASS, ${failures.length} FAIL (arrêt : clavier inopérant)`); await browser.close(); process.exit(1); }
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.getElementById('local-net-dialog').open);
f = await focusInfo();
check('11. modale fermée : focus sur la pilule', f.id === 'composer-local-btn', f);

await page.keyboard.press('Enter');
await settled();
await page.keyboard.press('Tab');
await page.keyboard.press('Tab');
await page.keyboard.press('Tab');
f = await focusInfo();
check('12. Tab×3 (bibliothèque, mode, réseau) : « tout voir » des racines', f.kb === 'more:roots', f);
await page.keyboard.press(' ');
p = await panel();
f = await focusInfo();
check('12. Espace : déplié, focus gardé sur « replier »', p.roots === 12 && f.kb === 'more:roots' && f.text === 'replier', { p, f });
await page.keyboard.press('Tab');
f = await focusInfo();
const firstGrantKb = f.kb;
check('13. Tab : premier « retirer »', /^rm:/.test(f.kb || ''), f);
await page.keyboard.press('Enter');
p = await panel();
f = await focusInfo();
const nextKb = await page.evaluate((s) => document.querySelector(s + ' .local-grant button').dataset.kb, menuSel);
check('13. Entrée : accord ôté, panneau ouvert', p.stateGrants === 6 && (await isOpen()), p);
check('13. focus sur le « retirer » suivant', f.kb === nextKb && f.kb !== firstGrantKb, { f, nextKb });
await page.keyboard.press('Tab');
await page.keyboard.press('Tab');
f = await focusInfo();
check('14. « tout voir » des accords atteint', f.kb === 'more:grants', f);
const revealKb = await page.evaluate(() => 'rm:' + localGrantKey(localStateOnScreen().grants[2]));
await page.keyboard.press('Enter');
f = await focusInfo();
p = await panel();
check('14. Entrée : déplié, focus sur le premier révélé', p.grants === 6 && f.kb === revealKb, { f, revealKb, grants: p.grants });
await page.keyboard.press('Escape');
await closed();
f = await focusInfo();
check('15. Échap : fermé, focus sur la pilule', f.id === 'composer-local-btn', f);

await page.keyboard.press('Enter');
await settled();
await page.keyboard.press('Shift+Tab');
await closed();
f = await focusInfo();
check('16. Maj+Tab avant le premier : fermé, focus sur la pilule', f.id === 'composer-local-btn', f);

await page.keyboard.press('Enter');
await settled();
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
await closed();
const libMode = await page.evaluate(() => libraryModeOnScreen().mode);
check('17. bibliothèque : Entrée sur un mode, choisi', libMode === 'accept-edits', libMode);
await page.evaluate(() => setLibraryMode(currentConvId, null));
await page.waitForFunction(() => libraryModeOnScreen().mode === 'ask');

await page.keyboard.press('Enter');
await settled();
await page.keyboard.press('Tab');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
await closed();
f = await focusInfo();
const mode = await page.evaluate(() => localStateOnScreen().mode);
check('17. Entrée sur un mode : choisi', mode === 'sandboxed', mode);
check('17. fermé, focus sur la pilule', f.id === 'composer-local-btn', f);

// ═══ C. Étroit ═══
console.log('\nC. Étroit (740×700)');
await page.setViewportSize({ width: 740, height: 700 });
// La mise en page suit le redimensionnement un peu plus tard : sans attendre,
// le clic visait la pilule à son ancienne place, hors de la fenêtre.
await page.waitForFunction(() => document.getElementById('composer-local-btn').getBoundingClientRect().bottom <= innerHeight);
// Puis qu'elle s'arrête : la barre latérale se replie en transition, et sur
// l'accueil la zone de saisie, au milieu, bouge avec la mise en page.
await page.waitForFunction(() => {
  const y = document.getElementById('composer-local-btn').getBoundingClientRect().top, now = performance.now();
  if (window.__pillY !== y) { window.__pillY = y; window.__pillAt = now; }
  return now - window.__pillAt > 300;
});
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await clickCenter('#composer-local-btn');
await settled();
g = await geo();
check('18. une colonne (droite sous gauche)', g.right.t >= g.left.b - 1, { left: g.left, right: g.right });
check('18. largeur 340 px', Math.abs(g.menu.w - 340) < 1, g.menu.w);
check('18. dans la fenêtre', g.menu.l >= 12 - 0.5 && g.menu.r <= g.vw - 12 + 0.5 && g.menu.t >= 12 - 0.5, { menu: g.menu, vw: g.vw });
check('18. au-dessus de la pilule, ou dessous si elle n\'y tient pas (accueil)', g.menu.b <= g.pill.t || g.menu.t >= g.pill.b, { menuBottom: g.menu.b, pillTop: g.pill.t });
check('18. le panneau entier défile', g.menuScroll.sh > g.menuScroll.ch + 10, g.menuScroll);
await quietPointer();
await page.keyboard.press('Escape');
await closed();

check('19. aucune erreur console', consoleErrors.length === 0, consoleErrors);

await browser.close();
console.log(`\n${passed} PASS, ${failures.length} FAIL`);
process.exit(failures.length ? 1 : 0);
