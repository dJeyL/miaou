/* ── space-page.js ───────────────────────────────────────────────────────────
   L'accueil d'une conversation neuve. Deux formes :
     - 'page' : la page de l'Espace — nom, accueil, zone de saisie, puis fichiers,
       souvenirs, résumés, instructions et réglages de l'Espace ;
     - 'calm' : l'accueil épuré de Général, zone de saisie au centre et astuce
       dessous. Sa page s'ouvre par la ligne « n fichiers, n souvenirs ».

   Source de vérité : la PRÉSENCE de l'écran d'accueil dans #thread (showWelcome),
   jamais un drapeau à tenir en parallèle. `syncHome` en dérive `data-home` sur la
   colonne ; tout le reste est du CSS (space-page.css). La zone de saisie ne bouge
   pas dans le DOM : c'est la mise en page autour d'elle qui change.
   ────────────────────────────────────────────────────────────────────────── */

const SPACE_TABS = ['files', 'memories', 'summaries', 'instructions', 'settings'];
const NEW_SPACE_NAME = 'Nouvel espace';

let _spacePageWanted = false;   // Général : page demandée, au lieu de l'accueil épuré
let _spaceTab = 'files';
let _homeShown = null;          // dernière forme appliquée

function homeMode() {
  const thread = $('thread');
  if (!thread || !thread.querySelector || !thread.querySelector('.welcome-screen')) return null;
  return activeSpaceId === DEFAULT_SPACE_ID && !_spacePageWanted ? 'calm' : 'page';
}

// À appeler dès que l'écran d'accueil paraît ou disparaît, et quand l'Espace
// change. `force` : re-rendre la page même si la forme n'a pas bougé.
function syncHome(force) {
  const col = $('chat-col');
  if (!col || !col.dataset) return;
  const mode = homeMode();
  const changed = mode !== _homeShown;
  _homeShown = mode;
  if (mode) col.dataset.home = mode; else delete col.dataset.home;
  const line = $('space-open');
  if (line) line.classList.toggle('active', mode === 'page');
  if (mode !== 'calm') $('home-tip').textContent = '';
  syncComposerSuggestion();   // texte grisé du composer, propre à la page de l'Espace
  // L'accueil ne passe pas par renderThread : les lignes au bas du fil quitté y resteraient.
  if (mode) { $('recap-line').hidden = true; $('memory-pass').hidden = true; }
  if (mode !== 'page') endMemoryVisit();   // memory-auto.js
  if (changed || force) {
    syncDock();
    if (mode === 'page') { if (changed) col.scrollTop = 0; renderSpacePage(); }
  }
}

// Premier message : la zone de saisie descend de l'accueil vers le bas du fil.
// `fromTop` : sa position d'avant, mesurée par l'appelant.
const COMPOSER_SETTLE_MS = 260;
function composerTopPx() {
  const c = document.querySelector('.composer');
  return c && c.getBoundingClientRect ? c.getBoundingClientRect().top : 0;
}
function animateComposerFrom(fromTop) {
  const c = document.querySelector('.composer');
  if (!c || motionReduced() || typeof c.animate !== 'function') return;
  const dy = fromTop - composerTopPx();
  if (Math.abs(dy) < 2) return;
  c.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }],
    { duration: COMPOSER_SETTLE_MS, easing: 'cubic-bezier(.4, 0, .2, 1)' });
}

// ── Menus de la zone de saisie ──────────────────────────────────────────────
// Dans un fil, ils s'ouvrent vers le haut : la zone est au bas de la colonne. Sur
// l'accueil elle est au milieu, ou tout en haut de la page de l'Espace, et un menu
// long sortirait de l'écran : il s'ouvre du côté où il tient.
const COMPOSER_MENU_MARGIN = 12;

// Pure : côté d'ouverture, vers le haut tant qu'il y tient ou qu'il n'y a pas
// mieux dessous.
function composerMenuSide(above, below, want) {
  return want <= above || above >= below ? 'up' : 'down';
}

// Avant l'ouverture (un `.model-menu` fermé a déjà sa géométrie). `lift` : le menu
// n'a pas de plafond à lui, il prend la place. Rend la place retenue, ou 0 dans un
// fil, où l'appelant garde ses propres bornes.
function placeComposerMenu(menu, lift) {
  menu.classList.remove('opens-down');
  menu.style.maxHeight = '';
  if (!homeMode()) return 0;
  const a = menu.parentNode.getBoundingClientRect();
  const col = $('chat-col').getBoundingClientRect();
  const above = a.top - col.top - COMPOSER_MENU_MARGIN;
  const below = Math.min(col.bottom, window.innerHeight) - a.bottom - COMPOSER_MENU_MARGIN;
  // Le plafond plutôt que la hauteur du moment : la liste des modèles s'allonge
  // après l'ouverture, le côté ne doit pas en dépendre.
  const want = lift ? menu.scrollHeight + 2 : parseFloat(getComputedStyle(menu).maxHeight) || menu.offsetHeight;
  const side = composerMenuSide(above, below, want);
  const room = Math.floor(side === 'up' ? above : below);
  menu.classList.toggle('opens-down', side === 'down');
  if (lift || room < want) menu.style.maxHeight = room + 'px';
  return room;
}

// ── Aller à la page ─────────────────────────────────────────────────────────
// Quitte la conversation affichée s'il y en a une, comme « Nouvelle ».
function openSpacePage(tab) {
  closeSettings();
  if (tab && SPACE_TABS.indexOf(tab) >= 0) _spaceTab = tab;
  _spacePageWanted = true;
  if (homeMode()) syncHome(true);
  else newConversation(true);
  if (isMobileLayout()) closeSidebarMobile();
}

// Page d'un Espace désigné (Réglages › Mémoire, « par espace »).
function openSpacePageOf(id, tab) {
  closeSettings();
  if (id !== activeSpaceId) pickSpace(id);
  openSpacePage(tab);
}

// ── Comptes ─────────────────────────────────────────────────────────────────
function spaceCountText(n, one, many) { return n ? n + ' ' + (n > 1 ? many : one) : 'aucun ' + one; }

// « 4 fichiers, 2 souvenirs » : ligne de la barre latérale et du menu.
function spaceContentLabel(c) {
  if (!c.files && !c.memories) return 'aucun fichier ni souvenir';
  return spaceCountText(c.files, 'fichier', 'fichiers') + ', ' + spaceCountText(c.memories, 'souvenir', 'souvenirs');
}

async function spaceCounts(id) {
  const convs = loadConversations();
  const ids = spaceConvIds(id, convs);
  const sums = loadSummaries();
  let files = 0;
  try { files = await countResourcesBySpace(id); } catch (e) { /* IDB indisponible : zéro affiché */ }
  return {
    convs: convs.filter(c => ids.has(c.id) && isRootConversation(c)).length,
    files: files,
    memories: loadMemories().filter(m => (m.scope || DEFAULT_SPACE_ID) === id && !m.suppressed).length,
    summaries: Object.keys(sums).filter(k => ids.has(k) && !sums[k].suppressed).length,
  };
}

// Regroupé : une rafale d'écritures (import, suppression en cascade) ne relit
// qu'une fois. Appelé par les points de rendu des listes (conversations,
// souvenirs, bibliothèque, résumés), donc aussi quand c'est le modèle qui écrit.
let _spaceCountsTimer = null;
let _spaceCountsSeq = 0;
function syncSpaceCounts() {
  syncMemoryMarks();   // memory-auto.js
  if (_spaceCountsTimer || typeof $('space-open') !== 'object' || !$('space-open')) return;
  _spaceCountsTimer = setTimeout(async () => {
    _spaceCountsTimer = null;
    const seq = ++_spaceCountsSeq;
    const id = activeSpaceId;
    const c = await spaceCounts(id);
    if (seq !== _spaceCountsSeq || id !== activeSpaceId) return;
    $('space-open-label').textContent = spaceContentLabel(c);
    $('space-counts').textContent = [spaceCountText(c.convs, 'conversation', 'conversations').replace('aucun ', 'aucune '),
      spaceContentLabel(c)].join(', ');
    for (const [tab, n] of [['files', c.files], ['memories', c.memories], ['summaries', c.summaries]]) {
      $('space-tab-' + tab).querySelector('em').textContent = n || '';
    }
    const del = $('space-delete-hint');
    if (del) {
      del.textContent = c.convs || c.files || c.memories
        ? 'Emporte ' + [[c.convs, 'conversation', 'conversations'], [c.memories, 'souvenir', 'souvenirs'], [c.files, 'fichier', 'fichiers']]
          .filter(x => x[0]).map(x => spaceCountText(x[0], x[1], x[2])).join(', ') + '. Sans retour.'
        : 'Il est vide.';
    }
  }, 40);
}

// ── Vignette ────────────────────────────────────────────────────────────────
// Initiale sur la teinte de l'Espace. Elle ne colore QUE la vignette, jamais
// l'accent de l'interface.
function spaceTileHtml(space, cls) {
  const name = String((space && space.name) || '').trim();
  const ch = Array.from(name)[0] || '?';
  return '<span class="space-tile' + (cls ? ' ' + cls : '') + '" style="--sh:' + spaceHue(space) + '" aria-hidden="true">' + escHtml(ch.toUpperCase()) + '</span>';
}

// ── Rendu de la page ────────────────────────────────────────────────────────
function renderSpacePage() {
  const space = getSpace(activeSpaceId);
  if (!space || homeMode() !== 'page') return;
  const isDefault = space.id === DEFAULT_SPACE_ID;
  $('space-page-tile').innerHTML = spaceTileHtml(space, 'big');
  const name = $('space-name');
  if (document.activeElement !== name) name.textContent = space.name || '';
  name.contentEditable = isDefault ? 'false' : 'true';
  setTip(name, isDefault ? '' : { text: space.name || '', label: 'Renommer l\'espace' });
  $('space-delete-row').hidden = isDefault;
  // Armé pour l'Espace qu'on quitte, il supprimerait celui-ci au clic suivant.
  const del = $('space-delete-btn');
  if (del.dataset.space !== space.id) { disarmBtn(del); del.dataset.space = space.id; }
  selectSpaceTab(_spaceTab);
  syncSpaceCounts();
}

function selectSpaceTab(tab) {
  _spaceTab = SPACE_TABS.indexOf(tab) >= 0 ? tab : 'files';
  for (const t of SPACE_TABS) {
    const on = t === _spaceTab;
    const btn = $('space-tab-' + t);
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
    $('space-panel-' + t).hidden = !on;
  }
  if (_spaceTab !== 'memories') endMemoryVisit();
  revealSpaceTab($('space-tab-' + _spaceTab));
  if (_spaceTab === 'files') { clearSpaceFilesError(); renderSpaceFilesList(activeSpaceId); }
  else if (_spaceTab === 'memories') renderMemoryList('space-memory-list', activeSpaceId);
  else if (_spaceTab === 'summaries') renderSummaryList();
  else if (_spaceTab === 'instructions') syncSpaceInstructions();
  else syncSpaceSettings();
  syncSpaceDraftMark();
}

// Sur mobile la barre d'onglets défile : l'onglet choisi y est amené en vue, sans
// toucher au défilement de la page (d'où pas de scrollIntoView).
function revealSpaceTab(btn) {
  const bar = btn.parentNode;
  if (!bar || bar.scrollWidth <= bar.clientWidth) return;
  const b = btn.getBoundingClientRect(), r = bar.getBoundingClientRect();
  bar.scrollTo({ left: bar.scrollLeft + (b.left + b.right - r.left - r.right) / 2, behavior: motionReduced() ? 'auto' : 'smooth' });
}

// Flèches entre onglets (motif ARIA « tablist »).
function onSpaceTabKey(e) {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  e.preventDefault();
  const n = SPACE_TABS.length;
  const i = (SPACE_TABS.indexOf(_spaceTab) + (e.key === 'ArrowRight' ? 1 : n - 1)) % n;
  selectSpaceTab(SPACE_TABS[i]);
  $('space-tab-' + SPACE_TABS[i]).focus();
}

// La bibliothèque est-elle sous les yeux, ici ou dans le volet ?
function libraryShown() {
  return homeMode() === 'page' ? _spaceTab === 'files' : dockShown('files');
}
// Ce qui défile autour d'elle.
function libraryScroller() {
  return homeMode() === 'page' ? $('chat-col') : $('dock-files');
}

// ── Écritures ───────────────────────────────────────────────────────────────
// Tout s'applique au changement. Toute écriture retire `fresh` : l'Espace a été
// touché, il ne disparaîtra plus de lui-même.
function patchSpace(patch) {
  const space = getSpace(activeSpaceId);
  if (!space) return null;
  upsertSpace(Object.assign({}, space, patch, { fresh: false }));
  syncSpaceUI();
  return getSpace(activeSpaceId);
}

function wireSpaceName() {
  const el = $('space-name');
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); el.blur(); const ta = $('composer-text'); if (ta && !ta.disabled) ta.focus(); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();   // on annule une saisie, pas un écran
      el.textContent = (getSpace(activeSpaceId) || {}).name || '';
      el.blur();
    }
  });
  el.addEventListener('blur', () => {
    const space = getSpace(activeSpaceId);
    if (!space || space.id === DEFAULT_SPACE_ID) return;
    const name = el.textContent.replace(/\s+/g, ' ').trim();
    if (name && name !== space.name) { patchSpace({ name: name }); syncHome(true); }
    else el.textContent = space.name || '';
    el.scrollLeft = 0;
  });
}

// Instructions : seul texte à enregistrer. Un brouillon par Espace, gardé tant
// que la page vit : changer d'onglet, d'Espace ou de conversation ne le perd pas.
const _spaceInstructionDrafts = Object.create(null);
function syncSpaceInstructions() {
  const space = getSpace(activeSpaceId);
  if (!space) return;
  const draft = _spaceInstructionDrafts[space.id];
  const ta = $('space-instructions-input');
  if (document.activeElement !== ta) ta.value = draft != null ? draft : (space.description || '');
  syncSpaceUserPromptToggle(space);
  syncSpaceDraftMark();
}
function onSpaceInstructionsInput() {
  const space = getSpace(activeSpaceId);
  const v = $('space-instructions-input').value;
  if (!space) return;
  if (v === (space.description || '')) delete _spaceInstructionDrafts[space.id];
  else _spaceInstructionDrafts[space.id] = v;
  syncSpaceDraftMark();
}
function syncSpaceDraftMark() {
  const dirty = _spaceInstructionDrafts[activeSpaceId] != null;
  $('space-savebar').classList.toggle('show', dirty);
  $('space-tab-instructions').classList.toggle('has-draft', dirty);
}
function onSaveSpaceInstructions() {
  patchSpace({ description: $('space-instructions-input').value });
  delete _spaceInstructionDrafts[activeSpaceId];
  syncSpaceDraftMark();
  afterContextSettingChange();
}
function onCancelSpaceInstructions() {
  delete _spaceInstructionDrafts[activeSpaceId];
  $('space-instructions-input').value = (getSpace(activeSpaceId) || {}).description || '';
  syncSpaceDraftMark();
}

const SPACE_USER_PROMPT_HINT = 'Celui des Réglages, page Instructions. Désactivé, seules les instructions de l\'espace complètent le prompt racine.';
const SPACE_USER_PROMPT_HINT_DEFAULT = 'Toujours inclus dans Général\u00a0: pour s\'en passer ici, vider le prompt dans les Réglages.';

// Lu par le prédicat unique (`spaceIncludesUserPrompt`) : coché pour un Espace
// sans le champ, et pour Général, où il est figé (ligne grisée, raison dans
// l'explication plutôt qu'une absence).
function syncSpaceUserPromptToggle(space) {
  const cb = $('space-user-prompt-input');
  const isDefault = space.id === DEFAULT_SPACE_ID;
  cb.checked = spaceIncludesUserPrompt(space);
  cb.disabled = isDefault;
  cb.closest('.check-row').classList.toggle('is-locked', isDefault);
  $('space-user-prompt-hint').textContent = isDefault ? SPACE_USER_PROMPT_HINT_DEFAULT : SPACE_USER_PROMPT_HINT;
}
function onToggleSpaceUserPrompt() {
  patchSpace({ includeUserPrompt: $('space-user-prompt-input').checked });
  syncUserPromptSpacesHint();
  afterContextSettingChange();
}

// Mode de la bibliothèque : défaut et plafond. Le défaut suit le plafond quand
// on l'abaisse sous lui (normalizeSpaceLibraryModes le ferait aussi à l'écriture).
function syncSpaceSettings() {
  const space = getSpace(activeSpaceId);
  if (!space) return;
  const m = effectiveLibraryMode(null, space);
  const paint = (groupId, value, lockAbove) => {
    $(groupId).querySelectorAll('.seg').forEach(b => {
      b.classList.toggle('active', b.dataset.mode === value);
      b.disabled = !!lockAbove && libraryModeRank(b.dataset.mode) > libraryModeRank(lockAbove);
    });
  };
  paint('space-lib-mode', m.spaceMode, m.max);
  paint('space-lib-max', m.max, null);
  $('space-lib-mode-hint').textContent = libraryModeSpec(m.spaceMode).desc + ' Une conversation peut en choisir un autre, sous le plafond.';
  const general = loadSettings().autoMemory !== false;
  const auto = $('space-auto-memory');
  auto.checked = general && space.autoMemory !== false;
  auto.disabled = !general;
  auto.closest('.check-row').classList.toggle('is-locked', !general);
  $('space-auto-memory-hint').textContent = general
    ? 'MIAOU retient de lui-même des faits utiles, tirés des conversations de cet espace.'
    : 'Désactivée pour tous les espaces, dans Réglages, Mémoire.';
  const hue = spaceHue(space);
  const box = $('space-hues');
  box.innerHTML = '';
  for (const h of SPACE_HUES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'space-hue' + (h === hue ? ' active' : '');
    b.dataset.hue = h;
    b.style.setProperty('--sh', h);
    b.setAttribute('aria-pressed', h === hue ? 'true' : 'false');
    b.setAttribute('aria-label', SPACE_HUE_NAMES[h]);
    setTip(b, SPACE_HUE_NAMES[h]);
    b.addEventListener('click', () => { patchSpace({ hue: h }); renderSpacePage(); $('space-hues').querySelector('.active').focus(); });
    box.appendChild(b);
  }
}
// Réactiver repart de maintenant : ce qui a été écrit pendant la coupure n'est pas analysé.
function onToggleSpaceAutoMemory() {
  patchSpace($('space-auto-memory').checked ? { autoMemory: true, autoMemorySince: Date.now() } : { autoMemory: false });
  syncSpaceSettings();
}
function selectSpaceLibraryMode(which, mode) {
  const space = getSpace(activeSpaceId);
  if (!space || libraryModeRank(mode) < 0) return;
  const m = effectiveLibraryMode(null, space);
  const next = { libraryMode: m.spaceMode, libraryMaxMode: m.max };
  if (which === 'max') {
    next.libraryMaxMode = mode;
    if (libraryModeRank(next.libraryMode) > libraryModeRank(mode)) next.libraryMode = mode;
  } else if (libraryModeRank(mode) <= libraryModeRank(m.max)) {
    next.libraryMode = mode;
  } else return;
  patchSpace(next);
  syncSpaceSettings();
}

// ── Création ────────────────────────────────────────────────────────────────
// Créé tout de suite, nom prêt à être saisi. `fresh` le marque comme jamais
// touché : quitté dans cet état et vide, il disparaît (discardFreshSpace). Le
// drapeau vit sur l'enregistrement, que toute écriture efface (patchSpace).
function createSpaceAndOpen() {
  const id = genSpaceId();
  upsertSpace({ id: id, name: NEW_SPACE_NAME, hue: nextSpaceHue(loadSpaces()), fresh: true });
  _spaceTab = 'files';
  pickSpace(id);
  const el = $('space-name');
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

// Rend vrai si l'Espace a été retiré.
async function discardFreshSpace(id) {
  const space = getSpace(id);
  if (!space || !space.fresh || id === DEFAULT_SPACE_ID || _spaceInstructionDrafts[id] != null) return false;
  const c = await spaceCounts(id);
  const again = getSpace(id);   // relu après l'await : renommé entre-temps, il reste
  if (!again || !again.fresh || id === activeSpaceId || c.convs || c.files || c.memories) return false;
  deleteSpaceEntry(id);
  syncSpaceUI();
  return true;
}

// Au démarrage : ceux qu'une fermeture d'onglet a laissés. Pas ceux de l'heure
// écoulée, qu'un autre onglet est peut-être en train de nommer.
const FRESH_SPACE_KEEP_MS = 60 * 60 * 1000;
function discardStaleFreshSpaces() {
  for (const s of loadSpaces()) {
    if (s.fresh && s.id !== activeSpaceId && Date.now() - (s.createdAt || 0) > FRESH_SPACE_KEEP_MS) discardFreshSpace(s.id);
  }
}

// ── Suppression ─────────────────────────────────────────────────────────────
// Arm-then-run ; cascade = boucle deleteConv sur les conversations de l'Espace +
// purge des souvenirs scopés + purge de la bibliothèque et de ses versions. Les
// souvenirs du profil restent.
function onDeleteSpace() {
  const id = activeSpaceId;
  if (id === DEFAULT_SPACE_ID) return;
  armThenRun($('space-delete-btn'), async () => {
    for (const convId of spaceConvIds(id, loadConversations())) deleteConv(convId);
    for (const f of await getResourcesBySpace(id)) await deleteResource(f.id);
    await purgeLibraryVersionsOfSpace(id);   // library.js — versions de ses fichiers
    delete _spaceInstructionDrafts[id];
    if (activeSpaceId === id) pickSpace(DEFAULT_SPACE_ID);
    deleteSpaceEntry(id);   // emporte aussi les souvenirs de l'Espace et leur journal
    syncSpaceUI();
  }, 'Confirmer ?');
}
