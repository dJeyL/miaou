// Verify — modale des Réglages (settings.js) : une page par sujet, jamais de
// second voile, reste de l'application inerte, toasts et infobulles au-dessus.
//   A. ouverture, inertie, focus rendu, Échap
//   B. chaque page de la navigation s'affiche avec son contenu
//   C. sous-page (skill MCP) : Échap et « Retour » ramènent à la parente
//   D. toast et infobulle au-dessus de la modale, cliquables
//   E. une carte en édition survit à un détour par une autre page
//   F. ouvrir une conversation ferme la modale
//   G. mobile : liste, page, retour
//   H. chaque interrupteur s'applique et se persiste au clic
//   I. prompt utilisateur : brouillon, Annuler, Enregistrer
//   J. recherche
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
async function open(viewport) {
  const page = await (await browser.newContext({ viewport })).newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const boot = async () => {
    await page.waitForSelector('#composer-text');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('boot-overlay')).opacity === '0');
  };
  await page.goto('file://' + dist); await boot();
  await seedAll(page); await page.reload(); await boot();
  return page;
}
const page = await open({ width: 1280, height: 800 });
const isOpen = (p = page) => p.evaluate(() => document.getElementById('settings').classList.contains('show'));
const settled = (p = page) => p.waitForFunction(() => { const c = getComputedStyle(document.getElementById('settings')); return c.opacity === '1' && c.transform === 'none'; });

console.log('A. Ouverture, inertie, focus');
await page.focus('#composer-text');
await page.click('button[data-tip="Réglages"]');
await settled();
check('la modale est ouverte', await isOpen());
check('le focus est dans la modale', await page.evaluate(() => document.getElementById('settings').contains(document.activeElement)));
check('le reste est inerte', await page.evaluate(() => document.querySelector('.main').inert && document.querySelector('.sidebar').inert));
for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
check('25 tabulations ne mènent pas au composer', await page.evaluate(() => !document.querySelector('.main').contains(document.activeElement)));
await page.mouse.move(2, 2);
await page.keyboard.press('Escape');
check('Échap ferme', !(await isOpen()));
check('plus rien d\'inerte après fermeture', await page.evaluate(() => !document.querySelector('.main').inert && !document.querySelector('.sidebar').inert));
await page.focus('#composer-text');
await page.evaluate(() => openSettings());
await page.keyboard.press('Escape');
check('le focus revient à la saisie', await page.evaluate(() => document.activeElement.id === 'composer-text'));
await page.evaluate(() => openSettings()); await settled();
await page.mouse.click(20, 400);
check('un clic sur le voile ferme', !(await isOpen()));

console.log('B. Pages');
await page.evaluate(() => openSettings()); await settled();
const SIGN = { apparence: '#theme-mode .seg.active', conversation: '#set-merge-turns-label', instructions: '#set-system', memoire: '#memory-list .mem-add',
  modeles: '#api-list .api-card', mcp: '#mcp-list > *', skills: '#skill-list .cfg-card', outils: '#tools-list .tool-item', usage: '#usage-body > *, #usage-body .usage-empty',
  donnees: '#storage-report-detail .storage-bytes', application: '#set-version' };
const nav = await page.evaluate(() => [...document.querySelectorAll('.set-nav-btn')].map(b => b.dataset.page));
check('la navigation couvre toutes les pages hors sous-pages', await page.evaluate((n) => [...document.querySelectorAll('.set-page')].every(p => n.includes(p.dataset.page) || SETTINGS_SUBPAGES[p.dataset.page]), nav), nav);
check('chaque page de la navigation a son témoin ici', nav.every(k => SIGN[k]), nav);
for (const k of nav) {
  await page.click('.set-nav-btn[data-page="' + k + '"]');
  const ok = await page.waitForFunction((s) => [...document.querySelectorAll(s)].some(e => e.getClientRects().length > 0), SIGN[k], { timeout: 4000 }).then(() => true, () => false);
  const st = await page.evaluate(() => ({ shown: [...document.querySelectorAll('.set-page')].filter(p => p.getClientRects().length).map(p => p.dataset.page),
    title: document.getElementById('settings-title').textContent, cur: document.querySelector('.set-nav-btn[aria-current]').textContent.trim(), veils: document.querySelectorAll('.backdrop.show').length,
    over: (() => { const p = [...document.querySelectorAll('.set-page')].find(x => !x.hidden); return p.scrollWidth - p.clientWidth; })() }));
  check(k + ' : contenu présent, seule page visible, titre et entrée courante accordés, un voile, pas de débordement',
    ok && st.shown.length === 1 && st.shown[0] === k && st.title === st.cur && st.veils === 1 && st.over <= 0, { ok, ...st });
}
check('page Application : date et heure du build', await page.evaluate(() => /^Build du .*\d{1,2}:\d{2}:\d{2}/.test(document.getElementById('set-version').textContent)));

await page.evaluate(() => { openSettings('application'); });
check('page Application : renvoi vers les cartes MCP renseigné', await page.evaluate(() => {
  syncProxyUpdatePointer();
  return document.getElementById('proxy-update-pointer-hint').textContent === proxyUpdatePointerText(proxyUpdateCardNames()); }));
await page.click('[onclick="onProxyUpdatePointerClick()"]');
check('le renvoi mène à la page Serveurs MCP', await page.evaluate(() => settingsPageShown('mcp')));

console.log('C. Sous-page');
await page.evaluate(() => { openMcpServers(); openMcpSkillViewer('absent', 'essai'); });
check('la sous-page est montrée, titrée, entrée parente active', await page.evaluate(() => settingsPageShown('mcp-skill') && document.getElementById('settings-title').textContent === 'essai'
  && document.querySelector('.set-nav-btn[aria-current]').dataset.page === 'mcp' && document.querySelector('.set-back').getClientRects().length > 0));
await page.mouse.move(2, 2);
await page.keyboard.press('Escape');
check('Échap ramène à la page parente, modale ouverte', await page.evaluate(() => settingsPageShown('mcp')));
await page.evaluate(() => openMcpSkillViewer('absent', 'essai'));
await page.click('.set-back');
check('« Retour » aussi', await page.evaluate(() => settingsPageShown('mcp')));
await page.keyboard.press('Escape');
check('puis Échap ferme', !(await isOpen()));

console.log('D. Au-dessus de la modale');
await page.evaluate(() => { openSettings('apparence'); window.__hit = 0; showToast({ key: 'v', text: 'Essai', persistent: true, action: { label: 'Aller', run: () => { window.__hit++; } } }); });
await settled(); await page.waitForTimeout(400);
await page.click('.toast[data-key="v"] .toast-body');
check('un toast se clique par-dessus la modale', await page.evaluate(() => window.__hit === 1));
await page.hover('.toast-x').catch(() => {});
await page.evaluate(() => { const b = document.querySelector('.set-close'); setTip(b, 'Fermer les réglages'); });
await page.mouse.move(600, 400); await page.waitForTimeout(700);
const c = await page.evaluate(() => { const r = document.querySelector('.set-close').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
await page.mouse.move(c.x, c.y);
check('une infobulle s\'affiche par-dessus la modale', await page.waitForFunction(() => tipIsVisible(), null, { timeout: 3000 }).then(() => true, () => false)
  && await page.evaluate(() => { const t = [...document.querySelectorAll('.tip-shown')][0]; return !!t && +getComputedStyle(t).zIndex > +getComputedStyle(document.getElementById('settings')).zIndex; }));
await page.mouse.move(600, 400);
await page.evaluate(() => { hideTip(); closeSettings(); });

console.log('E. Carte en édition');
await page.evaluate(() => { openApiServers(); document.querySelector('#api-list .api-card').classList.add('is-editing'); document.querySelector('#api-list .api-card .api-name').value = 'Brouillon'; });
await page.click('.set-nav-btn[data-page="apparence"]'); await page.click('.set-nav-btn[data-page="modeles"]');
check('la saisie est toujours là après un détour', await page.evaluate(() => { const i = document.querySelector('#api-list .api-card.is-editing .api-name'); return !!i && i.value === 'Brouillon'; }));
await page.evaluate(() => { document.querySelector('#api-list .api-card').classList.remove('is-editing'); closeSettings(); });

console.log('F. Le fil demandé se voit');
await page.evaluate(() => { openSettings(); selectConv(listAllConversations().find(c => (c.spaceId || 'default') === 'default').id); });
check('ouvrir une conversation ferme la modale', !(await isOpen()));

console.log('H. Application immédiate');
{
  await page.evaluate(() => openSettings('apparence')); await settled();
  const all = await page.evaluate(() => Object.entries(SETTING_TOGGLES).map(([id, t]) => ({ id, key: t.key, page: document.getElementById(id).closest('.set-page').dataset.page })));
  // Aucun interrupteur orphelin : chacun est dans la table, ou a son handler.
  check('chaque interrupteur des réglages est branché', await page.evaluate(() => [...document.querySelectorAll('.set-row .toggle input')].every(i => SETTING_TOGGLES[i.id] || i.getAttribute('onchange'))));
  const bad = [];
  for (const t of all.filter(x => x.id !== 'set-retitle-after-reply')) {
    await page.evaluate((k) => showSettingsPage(k), t.page);
    const read = () => page.evaluate((x) => ({ stored: loadSettings()[x.key], box: document.getElementById(x.id).checked }), t);
    const before = await read();
    for (let i = 0; i < 2; i++) {   // aller, retour
      await page.click('label.toggle:has(#' + t.id + ')');
      const now = await read();
      if (now.box !== (i ? before.box : !before.box) || !!now.stored !== now.box) bad.push([t.id, i, before, now]);
    }
  }
  check('chaque bascule est persistée au clic, dans les deux sens', bad.length === 0, bad);
  await page.evaluate(() => showSettingsPage('memoire'));
  await page.click('#summary-injection-mode .seg[data-mode="never"]');
  check('conversations passées : persisté au clic', await page.evaluate(() => loadSettings().summaryInjectionMode === 'never'));
  await page.evaluate(() => showSettingsPage('modeles'));
  await page.click('#set-reasoning-btn');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('set-reasoning-menu')).opacity === '1');
  await page.locator('#set-reasoning-menu .model-opt').nth(2).dispatchEvent('mousedown');
  check('raisonnement par défaut : persisté au choix', await page.evaluate(() => loadSettings().reasoningEffort === REASONING_EFFORT_OPTIONS[2].value && !!loadSettings().reasoningEffort));
  await page.evaluate(() => showSettingsPage('conversation'));
  const pill = () => page.evaluate(() => document.getElementById('composer-model').hidden);
  if (!(await page.evaluate(() => loadSettings().showModelSelector))) await page.click('label.toggle:has(#set-modelselector)');
  const shown = !(await pill());
  await page.click('label.toggle:has(#set-modelselector)');
  check('masquer le choix du modèle agit tout de suite sur la zone de saisie', shown && await pill());
  // Rappel des raccourcis : masqué d'un clic sur la ligne, rendu par le toast ou ici.
  await page.evaluate(() => closeSettings()); await page.waitForFunction(() => getComputedStyle(document.getElementById('settings')).visibility === 'hidden');
  const hint = () => page.evaluate(() => ({ seen: document.getElementById('composer-hint').getClientRects().length > 0, stored: loadSettings().showComposerHint, box: document.getElementById('set-composer-hint').checked, ctl: Math.round(document.querySelector('.col-width-ctl').getBoundingClientRect().right) }));
  const h0 = await hint();
  check('la ligne des raccourcis est une cible de clic', h0.seen && await page.evaluate(() => getComputedStyle(document.getElementById('composer-hint')).cursor === 'pointer'), h0);
  await page.click('#composer-hint');
  const h1 = await hint();
  check('un clic la masque, l\'écrit, et les boutons de largeur ne bougent pas', !h1.seen && h1.stored === false && !h1.box && h1.ctl === h0.ctl, h1);
  await page.reload(); await page.waitForFunction(() => document.querySelector('.boot-done') && getComputedStyle(document.getElementById('boot-overlay')).opacity === '0');
  check('masquée après rechargement', !(await hint()).seen);
  await page.evaluate(() => { document.getElementById('set-composer-hint').click(); });
  check('le réglage la rend', (await hint()).seen);
  await page.click('#composer-hint'); await page.click('.toast[data-key="composer-hint"] .toast-body');
  const h2 = await hint();
  check('« Réafficher » du toast aussi, réglage compris', h2.seen && h2.stored === true && h2.box, h2);
  await page.evaluate(() => openSettings('conversation')); await settled();
}

console.log('I. Prompt utilisateur : brouillon, annuler, enregistrer');
{
  await page.evaluate(() => showSettingsPage('instructions'));
  const bar = () => page.evaluate(() => document.getElementById('set-system-savebar').classList.contains('show') && !document.getElementById('set-nav-dot-instructions').hidden);
  check('rien à enregistrer au départ', !(await bar()));
  await page.fill('#set-system', 'Réponds court.');
  check('la frappe propose d\'enregistrer, rien n\'est écrit', await bar() && await page.evaluate(() => (loadSettings().systemPrompt || '') === ''));
  await page.evaluate(() => { closeSettings(); openSettings(); });
  check('le brouillon survit à la fermeture', await bar() && await page.inputValue('#set-system') === 'Réponds court.');
  await settled(); await page.waitForTimeout(250);
  await page.click('#set-system-savebar .btn-ghost');
  check('Annuler rend le texte enregistré', !(await bar()) && await page.inputValue('#set-system') === '');
  await page.fill('#set-system', 'Réponds court.');
  await page.waitForTimeout(250);
  await page.click('#set-system-save');
  check('Enregistrer écrit et range la barre', !(await bar()) && await page.evaluate(() => loadSettings().systemPrompt === 'Réponds court.'));
}

check('prompt racine : le code en ligne reste sous le corps du texte', await page.evaluate(() => {
  document.getElementById('root-prompt-details').open = true;
  const size = (e) => parseFloat(getComputedStyle(e).fontSize);
  const codes = [...document.querySelectorAll('#root-prompt-pre code')];
  return codes.length > 0 && codes.every(c => size(c) < size(c.parentElement) || c.parentElement.tagName === 'PRE');
}));

console.log('J. Recherche');
{
  const hits = () => page.evaluate(() => [...document.querySelectorAll('.set-hit')].map(b => b.querySelector('span').textContent));
  await page.fill('#set-search-input', 'titre');
  const h = await hits();
  check('« titre » trouve les deux réglages de titre d\'abord', h.length >= 2 && h.slice(0, 2).every(t => /^Titre/.test(t)), h);
  await page.fill('#set-search-input', 'elargir');
  check('sans accent aussi', (await hits())[0] === 'Élargir les grands tableaux', await hits());
  await page.fill('#set-search-input', 'clef api');
  check('un mot que la page n\'affiche pas y mène', (await hits()).includes('Modèles'), await hits());
  await page.fill('#set-search-input', 'elargir');
  await page.keyboard.press('Enter');
  check('Entrée ouvre la page et signale la ligne', await page.evaluate(() => settingsPageShown('conversation') && document.getElementById('set-wide-tables').closest('.set-row').classList.contains('is-hit')));
  await page.fill('#set-search-input', 'zzz');
  check('aucun résultat : le dit', await page.evaluate(() => /Aucun réglage/.test(document.getElementById('set-nav-results').textContent)));
  await page.keyboard.press('Escape');
  check('Échap vide la recherche, modale ouverte', await isOpen() && await page.evaluate(() => !document.getElementById('set-nav-list').hidden && !document.getElementById('set-search-input').value));
  await page.keyboard.press('ArrowDown');
  check('flèche bas : première page', await page.evaluate(() => document.activeElement.dataset.page === 'apparence'));
  await page.keyboard.press('Escape');
}

console.log('G. Mobile');
const m = await open({ width: 390, height: 800 });
await m.evaluate(() => openSettings()); await settled(m);
const vis = (s) => m.evaluate((x) => { const e = document.querySelector(x); return !!e && e.getClientRects().length > 0; }, s);
check('la liste d\'abord, plein écran', await vis('.set-nav-list') && !(await vis('.set-pane')) && await m.evaluate(() => document.getElementById('settings').offsetWidth === innerWidth));
await m.click('.set-nav-btn[data-page="conversation"]');
check('puis la page seule', !(await vis('.set-nav-list')) && await vis('#set-page-conversation'));
check('pas de débordement horizontal', await m.evaluate(() => { const p = document.getElementById('set-page-conversation'); return p.scrollWidth <= p.clientWidth; }));
await m.keyboard.press('Escape');
check('Échap revient à la liste', await vis('.set-nav-list') && await isOpen(m));
await m.keyboard.press('Escape');
check('puis ferme', !(await isOpen(m)));
await m.evaluate(() => openSettingsCategory('donnees')); await settled(m);
check('une page désignée s\'ouvre directement', await vis('#set-page-donnees'));
await m.keyboard.press('Escape');
check('et Échap la ferme sans passer par la liste', !(await isOpen(m)));

check('aucune erreur console', errors.length === 0, errors.slice(0, 4));
await browser.close();
console.log(failures.length ? '\n' + failures.length + ' ÉCHEC(S)' : '\nTout est vert.');
process.exit(failures.length ? 1 : 0);
