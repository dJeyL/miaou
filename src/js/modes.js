// ── Modes d'écriture d'une conversation (lot AZ-2) ───────────────────────────
// Vocabulaire commun aux deux axes qui écrivent sous un mode : la bibliothèque
// de l'Espace et les fichiers de l'ordinateur (serveur `local`). La pilule et
// le panneau sont communs : la bibliothèque y a sa section, `local` les siennes
// (renderLocalMenuSections, mcp-local.js).

// Modes, du plus restrictif au plus permissif : l'ordre EST le rang.
// `shellDesc` : la description quand un serveur actif lance des commandes.
const LOCAL_MODES = [
  { id: 'read-only', name: 'Lecture seule', desc: 'Le modèle lit, n’écrit rien.',
    shellDesc: 'Le modèle lit, n’écrit rien ; ses commandes n’écrivent nulle part.' },
  { id: 'ask', name: 'Demander', desc: 'Chaque écriture, fichier ou git, passe par une question.',
    shellDesc: 'Chaque écriture et chaque commande passent par une question.' },
  { id: 'accept-edits', name: 'Fichiers libres', desc: 'Fichiers écrits sans demander ; git sur question.',
    shellDesc: 'Fichiers écrits sans demander ; git et commandes sur question.' },
  { id: 'sandboxed', name: 'Bac à sable', desc: 'Fichiers et git local sans demander, un instantané avant chaque geste git.',
    shellDesc: 'Fichiers, git local et commandes sans demander ; commandes confinées aux racines, un instantané avant chaque geste.' },
  { id: 'unrestricted', name: 'Tout accepter', desc: 'Tout sans demander, hooks de commit compris.',
    shellDesc: 'Tout sans demander, hooks et commandes compris, réseau ouvert.', danger: true },
];

// ── Bibliothèque de l'Espace : mode d'écriture ───────────────────────────────
// Les trois premiers modes de `local`, mêmes ids, mêmes noms, même rang (AZ-c) ;
// descriptions propres à la bibliothèque. Défaut d'un Espace : « Demander »,
// plafond « Fichiers libres » (B1). Une conversation peut surcharger le défaut
// de son Espace, jamais au-dessus du plafond (AZ-b).
const LIBRARY_MODE_IDS = ['read-only', 'ask', 'accept-edits'];
const LIBRARY_MODE_DESC = {
  'read-only': 'Le modèle lit la bibliothèque, n’y écrit rien.',
  ask: 'Chaque dépôt ou modification passe par une question.',
  'accept-edits': 'Dépôts et modifications sans demander ; chacun se défait depuis le fil.',
};
const LIBRARY_DEFAULT_MODE = 'ask';
const LIBRARY_DEFAULT_MAX_MODE = 'accept-edits';
const LIBRARY_ICON = '<svg class="local-icon lib-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>';

function libraryModeRank(id) { return LIBRARY_MODE_IDS.indexOf(id); }

// Mode de la bibliothèque, ou null pour une valeur illisible. Pure.
function normalizeLibraryMode(v) { return libraryModeRank(v) >= 0 ? v : null; }

// { id, name, desc } d'un mode de la bibliothèque. Pure.
function libraryModeSpec(id) {
  const m = LOCAL_MODES.find(x => x.id === id) || LOCAL_MODES.find(x => x.id === LIBRARY_DEFAULT_MODE);
  return { id: m.id, name: m.name, desc: LIBRARY_MODE_DESC[m.id] };
}

// Champs de mode d'un Espace, normalisés pour `normalizeSpace` : seuls les
// valides sont gardés (absent = défaut), et le défaut est ramené au plafond.
// Pure.
function normalizeSpaceLibraryModes(o) {
  const out = {};
  const max = normalizeLibraryMode(o && o.libraryMaxMode);
  let def = normalizeLibraryMode(o && o.libraryMode);
  const ceiling = max || LIBRARY_DEFAULT_MAX_MODE;
  if (def && libraryModeRank(def) > libraryModeRank(ceiling)) def = ceiling;
  if (def) out.libraryMode = def;
  if (max) out.libraryMaxMode = max;
  return out;
}

// Mode effectif (pur) : `convMode` = surcharge de la conversation (absente ou
// illisible = hérite de l'Espace), `space` = l'Espace de la GÉNÉRATION.
// Rend { mode, want, source: 'space'|'conversation', bounded, max, spaceMode }.
function effectiveLibraryMode(convMode, space) {
  const spaceMode = normalizeLibraryMode(space && space.libraryMode) || LIBRARY_DEFAULT_MODE;
  const max = normalizeLibraryMode(space && space.libraryMaxMode) || LIBRARY_DEFAULT_MAX_MODE;
  const own = normalizeLibraryMode(convMode);
  const want = own || spaceMode;
  const bounded = libraryModeRank(want) > libraryModeRank(max);
  return { mode: bounded ? max : want, want, source: own ? 'conversation' : 'space', bounded, max, spaceMode };
}

// LA lecture du mode de la bibliothèque pour un contexte d'outil, relue à
// chaque appel (jamais figée par une génération). Conversation propriétaire :
// la racine d'un agent (`localOwnerConvId`). Espace : celui de la GÉNÉRATION
// (`ctx.spaceId`), jamais l'Espace affiché. La conversation affichée lit la
// variable d'écran (seule à exister avant le premier envoi).
function libraryModeFor(ctx) {
  const c = (typeof toolCtx === 'function') ? toolCtx(ctx) : (ctx || {});
  const convId = c && c.convId !== undefined ? c.convId : null;
  const owner = typeof localOwnerConvId === 'function' ? localOwnerConvId(convId) : convId;
  let convMode = null;
  if (typeof currentConvId !== 'undefined' && owner === currentConvId && typeof currentConvLibraryMode !== 'undefined') {
    convMode = currentConvLibraryMode;
  } else if (owner && typeof loadConversation === 'function') {
    const conv = loadConversation(owner);
    convMode = conv ? conv.libraryMode : null;
  }
  const space = c && c.spaceId && typeof getSpace === 'function' ? getSpace(c.spaceId) : null;
  return effectiveLibraryMode(convMode, space);
}

// Mode de la conversation affichée, dans son Espace (pilule, panneau).
function libraryModeOnScreen() {
  const convId = typeof currentConvId !== 'undefined' ? currentConvId : null;
  const conv = convId && typeof loadConversation === 'function' ? loadConversation(convId) : null;
  const spaceId = (conv && conv.spaceId) || (typeof activeSpaceId !== 'undefined' ? activeSpaceId : null);
  return libraryModeFor({ convId, spaceId });
}

// La pilule nomme-t-elle le mode de la bibliothèque ? Seulement hors du défaut
// codé (B4) : une surcharge, un Espace réglé autrement ou un plafond qui borne
// se voient en toutes lettres. Au défaut, l'axe reste là en icône seule : la
// pilule est le seul accès au mode d'une conversation, la cacher retirait le
// réglage lui-même (décidé le 2026-12-20 sur maquette). Pure.
function libraryPillNamed(eff) { return !!eff && eff.mode !== LIBRARY_DEFAULT_MODE; }

// LE point d'écriture du mode d'une conversation : `mode` null = revenir au
// réglage de l'Espace. Variable d'écran si elle est affichée, record s'il
// existe (une conversation vierge n'en a pas encore : `ensureConversation`
// recopiera l'écran au premier envoi).
function setLibraryMode(convId, mode) {
  const m = mode == null ? null : normalizeLibraryMode(mode);
  if (mode != null && !m) return;
  if (typeof currentConvId !== 'undefined' && convId === currentConvId) currentConvLibraryMode = m;
  const conv = convId && typeof loadConversation === 'function' ? loadConversation(convId) : null;
  if (conv) persistConversationField(convId, { libraryMode: m || undefined });
  syncLocalModeUI();
}

function pickLibraryMode(id) {
  closeComposerLocalMenu();
  setLibraryMode(typeof currentConvId !== 'undefined' ? currentConvId : null, id);
}

function resetLibraryMode() {
  setLibraryMode(typeof currentConvId !== 'undefined' ? currentConvId : null, null);
}

// Section « Bibliothèque de l'Espace » du panneau des modes : les trois modes
// (ceux au-dessus du plafond grisés), puis d'où vient le mode et, pour une
// surcharge, le retour au réglage de l'Espace.
function _libraryMenuSection(left, sec) {
  const lib = libraryModeOnScreen();
  sec(left, 'Bibliothèque de l’Espace');
  const group = document.createElement('div');
  group.className = 'local-modes lib-modes';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', 'Bibliothèque de l’Espace');
  const ids = LIBRARY_MODE_IDS.filter(id => libraryModeRank(id) <= libraryModeRank(lib.max));
  const stop = ids.indexOf(lib.mode) >= 0 ? lib.mode : ids[0];
  for (const id of LIBRARY_MODE_IDS) {
    const spec = libraryModeSpec(id);
    const lock = libraryModeRank(id) > libraryModeRank(lib.max);
    const row = document.createElement('div');
    row.className = 'model-opt local-mode lib-mode' + (id === lib.mode ? ' selected' : '') + (lock ? ' local-locked' : '');
    row.dataset.mode = id;
    row.setAttribute('role', 'radio');
    row.setAttribute('aria-checked', id === lib.mode ? 'true' : 'false');
    const txt = document.createElement('span');
    txt.className = 'local-mode-txt';
    const name = document.createElement('span');
    name.className = 'local-mode-name';
    name.textContent = spec.name;
    if (id === lib.spaceMode) {
      const d = document.createElement('span');
      d.className = 'local-mode-default';
      d.textContent = ' · réglage de l’Espace';
      name.appendChild(d);
    }
    txt.appendChild(name);
    const desc = document.createElement('span');
    desc.className = 'local-mode-desc';
    desc.textContent = spec.desc;
    txt.appendChild(desc);
    if (lock) {
      const why = document.createElement('span');
      why.className = 'local-why';
      why.textContent = 'Au-dessus du plafond de l’Espace.';
      txt.appendChild(why);
    }
    row.appendChild(txt);
    const check = document.createElement('span');
    check.className = 'check';
    check.textContent = '✓';
    row.appendChild(check);
    if (lock) {
      row.setAttribute('aria-disabled', 'true');
    } else {
      row.dataset.kb = 'lib:' + id;
      row.tabIndex = id === stop ? 0 : -1;
      _localPress(row, () => pickLibraryMode(id));
    }
    group.appendChild(row);
  }
  left.appendChild(group);
  const src = document.createElement('div');
  src.className = 'local-empty lib-source';
  if (lib.source === 'conversation') {
    src.appendChild(document.createTextNode(lib.bounded
      ? 'Choisi pour cette conversation, ramené au plafond de l’Espace. '
      : 'Choisi pour cette conversation. '));
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'local-more';
    back.dataset.kb = 'lib:reset';
    back.textContent = 'Revenir au réglage de l’Espace';
    _localPress(back, () => resetLibraryMode());
    src.appendChild(back);
  } else {
    src.textContent = 'Réglage de l’Espace.';
  }
  left.appendChild(src);
}

// ── Pilule et panneau communs ─────────────────────────────────────────────────

// Pilule + bandeaux. Deux axes dans une seule pilule (AZ-c) : la bibliothèque
// de l'Espace, montrée quand son mode effectif n'est pas « Demander » (le
// défaut codé n'apprend rien), et les fichiers de l'ordinateur, montrés quand
// un serveur `local` est actif. Absente quand aucun des deux ne l'est.
// Appelée par `syncMcpSelectorUI` (connexion, ouverture d'une conversation,
// réglages, sélecteur MCP), après chaque écriture d'un mode, et au changement
// d'Espace ou de son réglage.
function syncLocalModeUI() {
  if (typeof document === 'undefined') return;
  const box = $('composer-local');
  if (!box) return;
  const entries = localEntriesOnScreen();
  const state = localStateOnScreen();
  const lib = libraryModeOnScreen();
  const showLocal = entries.length > 0;
  // La pilule est toujours là : elle est le seul accès au mode de la
  // bibliothèque d'une conversation (tout Espace en a une). Le nom du mode
  // n'apparaît que hors du défaut ; au défaut, l'icône seule, et rien du tout
  // quand la partie `local` est affichée (la pilule donne déjà accès au
  // panneau, et la rangée saturée n'a pas 30 px à perdre).
  const namedLib = libraryPillNamed(lib);
  box.hidden = false;
  const btn = $('composer-local-btn');
  if (btn) {
    const spec = localModeSpec(state.mode);
    const t = localPillText(state);
    const quiet = (!showLocal || state.mode === 'ask' || state.mode === 'read-only')
      && lib.mode !== 'accept-edits';
    btn.className = 'pill-select-btn'
      + (quiet ? ' is-default' : '')
      + (showLocal && spec.danger ? ' local-danger' : '');
    // Séparateurs en éléments propres (`.local-sep`, espaces gardées) : logés
    // dans la marque réseau, conteneur flex, leur espace de tête sautait
    // (« libres· »), et les deux puces ne portaient pas le même style. Au
    // palier 1, « réseau » et « accords » cèdent : globe seul, double coche et
    // nombre ; avec les deux axes, le nom du mode de la bibliothèque cède aussi
    // (icône seule). Le textContent reste celui de la forme longue.
    const sep = '<span class="local-sep"> · </span>';
    const libName = escHtml(libraryModeSpec(lib.mode).name);
    const libPart = namedLib
      ? LIBRARY_ICON + '<span class="lib-txt">' + (showLocal ? '<span class="pill-wide-1">' + libName + '</span>' : libName) + '</span>'
      : (showLocal ? '' : LIBRARY_ICON);
    let localPart = '';
    if (showLocal) {
      // Réseau EFFECTIF des commandes (« Tout accepter » compris) : marqué
      // d'un globe, comme le bandeau et les accords.
      const net = localNetworkFlagged(state, entries);
      localPart = (spec.danger ? '<span class="local-beacon"></span>' : LOCAL_FOLDER_ICON)
        + '<span class="local-txt">' + escHtml(t.mode)
        + (net ? sep + '<span class="local-net-mark">' + LOCAL_GLOBE_ICON + '<span class="pill-wide-1">réseau</span></span>' : '')
        + (t.grants ? sep + '<span class="local-grants">' + LOCAL_GRANTS_ICON + t.count
          + '<span class="pill-wide-1">' + escHtml(t.grants.slice(String(t.count).length)) + '</span></span>' : '')
        + '</span>';
    }
    const html = libPart + (namedLib && showLocal ? sep : '') + localPart + LOCAL_CHEV_ICON;
    // La pilule est resynchronisée à chaque ouverture du panneau (statut relu),
    // pointeur encore dessus : rien n'y est réécrit qui n'a pas changé. Sinon la
    // bulle, masquée par le clic, revenait par-dessus le panneau, de deux
    // façons : un contenu remplacé fait « entrer » le pointeur dans ses nouveaux
    // nœuds au moindre mouvement (`pointerover`), et setTip réaffiche la bulle
    // d'un porteur survolé. La règle ARIA suit quand même le libellé visible.
    if (btn.dataset.html !== html) {
      btn.innerHTML = html;
      btn.dataset.html = html;
    }
    // Icône seule : la bulle porte le nom du mode, que la pilule tait.
    const libMode = libraryModeSpec(lib.mode).name;
    const tip = showLocal ? 'Bibliothèque (' + libMode + ') et fichiers de l’ordinateur : modes de cette conversation'
      : 'Bibliothèque de l’Espace (' + libMode + ') : mode de cette conversation';
    if (getTip(btn) !== tip) setTip(btn, tip);
    else refreshTipAria(btn);
  }
  const menu = $('composer-local-menu');
  if (menu && menu.classList.contains('show')) {
    renderComposerLocalOptions();
  }
  syncLocalDangerBar(showLocal ? entries : [], state);
  syncLocalNetBar(showLocal ? entries : [], state);
}

// Racines et accords dépliés (« tout voir »), le temps d'une ouverture du
// panneau : chaque ouverture repart pliée, un re-rendu (retrait, statut relu)
// garde l'état.
let _localUnfold = {};
// Clé `data-kb` à focaliser au prochain rendu, posée par un geste clavier.
let _localFocusNext = null;

// `ev` : clic sur la pilule. Ouvert au clavier (Entrée ou Espace : `detail`
// nul), le focus entre dans le panneau, sur le mode choisi ; à la souris, il
// reste où il était (le champ).
function toggleComposerLocalMenu(ev) {
  const menu = $('composer-local-menu');
  if (!menu) return;
  if (menu.classList.contains('show')) { closeComposerLocalMenu(); return; }
  if (typeof isComposerReadonly === 'function' && isComposerReadonly()) return;
  _wireComposerLocalMenu(menu);
  _localUnfold = {};
  renderComposerLocalOptions();
  placeComposerLocalMenu();
  menu.classList.add('show');
  if (ev && ev.detail === 0) {
    const first = menu.querySelector('.local-mode[tabindex="0"]');
    if (first) first.focus();
  }
  // Plafonds et état git bougent (commit, autre onglet, config du proxy) :
  // relus à chaque ouverture, le menu se re-rend à l'arrivée.
  const seen = {};
  for (const e of localEntriesOnScreen()) {
    if (seen[e.server]) continue;
    seen[e.server] = true;
    const card = (typeof loadMcpServers === 'function' ? loadMcpServers() : []).find(s => s && s.name === e.server);
    if (card) readLocalStatus(card);
  }
}

// Fermeture. Un focus resté dans le panneau (geste clavier) revient à la
// pilule : un panneau masqué ne peut pas le garder, et une modale ouverte
// ensuite le rendra là à sa fermeture.
function closeComposerLocalMenu() {
  const menu = $('composer-local-menu');
  if (!menu) return;
  if (menu.contains(document.activeElement)) {
    const btn = $('composer-local-btn');
    if (btn) btn.focus({ preventScroll: true });
  }
  menu.classList.remove('show');
}

// Géométrie : centré sur le cadre du compositeur (plus aligné sur la pilule),
// dans la fenêtre ; hauteur bornée à l'espace au-dessus de la pilule (ou dessous,
// sur l'accueil : placeComposerMenu, space-page.js), le panneau
// entier défile au-delà. En deux colonnes, celle du mode fixe la hauteur et
// celle de droite défile (CSS).
function placeComposerLocalMenu() {
  const menu = $('composer-local-menu');
  const anchor = $('composer-local');
  if (!menu || !anchor || anchor.hidden) return;
  const wrap = anchor.closest('.input-wrap') || anchor;
  const a = anchor.getBoundingClientRect();
  const w = wrap.getBoundingClientRect();
  menu.style.left = localMenuLeft(w.left, w.width, a.left, menu.offsetWidth, window.innerWidth) + 'px';
  menu.style.right = 'auto';
  if (!placeComposerMenu(menu, true)) menu.style.maxHeight = Math.max(160, Math.floor(a.top - 4 - LOCAL_MENU_MARGIN)) + 'px';
}

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('resize', () => {
    const menu = $('composer-local-menu');
    if (menu && menu.classList.contains('show')) placeComposerLocalMenu();
  });
}

// Clavier du panneau, posé une fois. Les modes forment un groupe radio (un seul
// arrêt de tabulation, ↑/↓ entre les modes proposés, Entrée ou Espace choisit) ;
// tout élément qui porte `_localAct` (réseau, « tout voir », « retirer ») agit
// sur Entrée ou Espace. Échap ferme et rend le focus à la pilule ; le focus qui
// sort du panneau (Tab au-delà du dernier, Maj+Tab avant le premier) le ferme.
// Pas de piège à focus : c'est un menu, pas une modale.
function _wireComposerLocalMenu(menu) {
  if (menu.dataset.wired) return;
  menu.dataset.wired = '1';
  menu.addEventListener('keydown', ev => {
    const t = ev.target;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      closeComposerLocalMenu();
      return;
    }
    if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && t.classList && t.classList.contains('local-mode')) {
      ev.preventDefault();
      // Un groupe radio par axe (bibliothèque, ordinateur) : ↑/↓ restent
      // dans le groupe du mode focalisé.
      const group = t.closest('[role="radiogroup"]') || menu;
      const rows = [...group.querySelectorAll('.local-mode:not(.local-locked)')];
      const i = rows.indexOf(t);
      if (i < 0 || !rows.length) return;
      const next = rows[(i + (ev.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length];
      rows.forEach(r => { r.tabIndex = r === next ? 0 : -1; });
      next.focus();
      return;
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && typeof t._localAct === 'function') {
      ev.preventDefault();
      ev.stopPropagation();
      t._localAct(true);
    }
  });
  menu.addEventListener('focusout', ev => {
    const to = ev.relatedTarget;
    // `to` nul : élément retiré par un re-rendu, ou fenêtre quittée.
    if (to && !menu.contains(to) && menu.classList.contains('show')) menu.classList.remove('show');
  });
}

// Action d'un élément du panneau : à la souris sur `mousedown` (le champ garde
// le focus, comme les autres menus du compositeur), au clavier par
// `_wireComposerLocalMenu`. `fn(byKey)`.
function _localPress(el, fn) {
  el._localAct = fn;
  el.onmousedown = ev => { ev.preventDefault(); fn(false); };
}

function _localFocusables(menu) {
  return [...menu.querySelectorAll('[data-kb]')];
}

// Panneau des modes : la bibliothèque d'abord (toujours là), puis les fichiers
// de l'ordinateur quand un serveur `local` est actif (renderLocalMenuSections,
// mcp-local.js), qui ajoute la colonne de droite.
function renderComposerLocalOptions() {
  const menu = $('composer-local-menu');
  if (!menu) return;
  const entries = localEntriesOnScreen();
  const state = localStateOnScreen();
  const hasLocal = entries.length > 0;
  // Focus et défilement survivent au re-rendu : même élément (clé `data-kb`),
  // sinon celui qui a pris sa place (un accord retiré : le suivant).
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const hadFocus = !!(active && menu.contains(active));
  const want = _localFocusNext || (hadFocus && active.dataset ? active.dataset.kb : null);
  const at = hadFocus ? _localFocusables(menu).indexOf(active) : -1;
  _localFocusNext = null;
  const oldScroll = menu.querySelector('.local-col-scroll');
  const scrollRight = oldScroll ? oldScroll.scrollTop : 0;
  const scrollMenu = menu.scrollTop;

  menu.innerHTML = '';
  // Bibliothèque seule : une colonne (rien à consulter à droite).
  menu.classList.toggle('lib-only', !hasLocal);
  const cols = document.createElement('div');
  cols.className = 'local-cols';
  const left = document.createElement('div');
  left.className = 'local-col';
  const right = document.createElement('div');
  right.className = 'local-col local-col-right';
  // En tête de la droite, hors défilement : le réglage du réseau (à côté des
  // commandes qu'il gouverne) ; dessous, ce qu'on consulte, qui défile.
  const top = document.createElement('div');
  top.className = 'local-col-top';
  const fill = document.createElement('div');
  fill.className = 'local-col-fill';
  const scroll = document.createElement('div');
  scroll.className = 'local-col-scroll';
  fill.appendChild(scroll);
  right.appendChild(top);
  right.appendChild(fill);
  cols.appendChild(left);
  if (hasLocal) cols.appendChild(right);
  menu.appendChild(cols);
  const sec = (parent, text, count) => {
    const el = document.createElement('div');
    el.className = 'local-sec';
    el.textContent = text;
    // Total dans le titre dès trois éléments : c'est là qu'une section se plie.
    if (count >= LOCAL_FOLD_AT) {
      const n = document.createElement('span');
      n.className = 'local-count';
      n.textContent = ' · ' + count;
      el.appendChild(n);
    }
    parent.appendChild(el);
  };
  const more = (parent, key, fold, noun, revealKb) => {
    if (!fold.foldable) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'local-more';
    b.dataset.kb = 'more:' + key;
    b.textContent = localFoldText(fold, noun);
    // Au clavier, déplier va au premier élément révélé qui prend le focus
    // (`revealKb`, un « retirer ») ; sinon, et pour replier, le lien garde le
    // focus.
    _localPress(b, byKey => {
      const unfolding = !_localUnfold[key];
      _localUnfold[key] = unfolding;
      if (byKey) _localFocusNext = unfolding && revealKb ? revealKb : 'more:' + key;
      renderComposerLocalOptions();
    });
    parent.appendChild(b);
  };

  _libraryMenuSection(left, sec);
  if (hasLocal) renderLocalMenuSections({ menu, left, top, scroll, sec, more, entries, state });

  scroll.scrollTop = scrollRight;
  menu.scrollTop = scrollMenu;
  if (want || hadFocus) {
    const all = _localFocusables(menu);
    let el = want ? all.find(e => e.dataset.kb === want) : null;
    if (!el && hadFocus && all.length) el = all[Math.max(0, Math.min(at, all.length - 1))];
    if (el) {
      // Un mode focalisé devient l'arrêt de tabulation du groupe.
      if (el.classList.contains('local-mode')) {
        const group = el.closest('[role="radiogroup"]') || menu;
        group.querySelectorAll('.local-mode[data-kb]').forEach(r => { r.tabIndex = r === el ? 0 : -1; });
      }
      el.focus();
    }
  }
}

