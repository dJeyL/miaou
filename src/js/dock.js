/* ── dock.js ─────────────────────────────────────────────────────────────────
   Volet ancré à droite du fil : ce qu'on regarde À CÔTÉ d'une conversation —
   contexte, fichiers de l'Espace, lecture d'un fichier, aparté, détail d'un appel d'outil. Il pousse le fil au
   lieu de le voiler : on lit le contexte en écrivant. Sous 1 100 px (dock.css)
   il passe par-dessus, sur mobile il prend l'écran.

   Le contenu de chaque onglet reste chez son domaine : renderContextInspector et
   la bibliothèque (ui.js), renderFileView (file-view.js), renderAside (aside.js), renderToolInspector (acks.js). Un seul panneau de
   bibliothèque existe, que `syncDock` loge ici ou dans la page de l'Espace
   (space-page.js) : jamais deux exemplaires aux mêmes ids.
   ────────────────────────────────────────────────────────────────────────── */

const DOCK_MIN_W = 320;
const DOCK_DEFAULT_W = 420;
// Plafond en part de la fenêtre : le fil garde de quoi se lire.
const DOCK_MAX_RATIO = 0.6;

let _dockTab = null;    // 'ctx' | 'files' | 'file' | 'aside' | 'call', ou null : fermé
let _dockW = DOCK_DEFAULT_W;

// Les fichiers sont déjà sous les yeux sur la page de l'Espace : l'onglet s'y
// efface, et revient avec la conversation suivante sans qu'on le rouvre. L'aparté
// de même, tant qu'aucune conversation n'est affichée.
function dockVisible() {
  return !!_dockTab && !(_dockTab === 'files' && homeMode() === 'page') && !(_dockTab === 'aside' && !currentConvId);
}
function dockShown(tab) { return _dockTab === tab && dockVisible(); }

// Largeur prise à droite de la fenêtre (placement des toasts). La largeur VISÉE,
// pas mesurée : elle est animée à l'ouverture.
function dockInsetPx() {
  if (!dockVisible()) return 0;
  return isMobileLayout() ? window.innerWidth : _dockW;
}

function openDock(tab) {
  const wasVisible = dockVisible();
  // Le fil rétrécit, donc s'allonge : qui suivait la fin continue de la suivre.
  const follow = !wasVisible && currentConvId && isAtBottom();
  _dockTab = tab;
  syncDock();
  if (tab === 'files') showDockFiles();
  if (tab === 'aside') renderAside();
  if (follow) stickToBottomWhileSettling();
}

function closeDock() {
  if (!_dockTab) return;
  const follow = dockVisible() && currentConvId && isAtBottom();
  const held = $('dock').contains(document.activeElement);
  _dockTab = null;
  _inspectEntry = null;
  forgetFileView();
  syncDock();
  if (held) { const ta = $('composer-text'); if (ta && !ta.disabled) ta.focus(); }
  if (follow) stickToBottomWhileSettling();
}

const _tDock = trackDrawer(openDock, closeDock, null, dockVisible);
openDock = _tDock.open; closeDock = _tDock.close;

// Bouton d'un onglet hors du volet (compteur de contexte, fichiers en topbar) :
// second clic = fermeture.
function toggleDock(tab) {
  if (dockShown(tab)) { closeDock(); return; }
  if (tab === 'ctx') openContextInspector(); else openDock(tab);
}

// Clic sur un onglet du volet.
function selectDockTab(tab) {
  if (tab === _dockTab) return;
  if (tab === 'ctx') openContextInspector(); else if (tab === 'aside') openAside(); else openDock(tab);
}

// Le détail d'un appel appartient à la conversation qu'on quitte, comme un de ses
// fichiers en lecture ; contexte, bibliothèque et fichier de bibliothèque restent.
function onDockConversationChange() {
  if (_fileView && _fileView.convId) forgetFileView();
  if (_dockTab === 'call' || (_dockTab === 'file' && !fileViewOpen())) { closeDock(); return; }
  _inspectEntry = null;
  syncDock();
}

function showDockFiles() {
  clearSpaceFilesError();
  renderSpaceFilesList(activeSpaceId);
}

// Applique l'état : visibilité, onglet, logement de la bibliothèque, boutons.
function syncDock() {
  const dock = $('dock');
  if (!dock || !dock.classList) return;
  const shown = dockVisible();
  dock.classList.toggle('show', shown);
  dock.inert = !shown;
  document.querySelectorAll('#dock .dock-tab').forEach(b => {
    const on = b.dataset.tab === _dockTab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $('dock-tab-call').hidden = !_inspectEntry;
  $('dock-tab-files').hidden = homeMode() === 'page';
  $('dock-tab-file').hidden = !fileViewOpen();
  $('dock-tab-aside').hidden = !currentConvId;
  // Rangée plus large que le volet (cinq onglets au plus étroit) : l'actif en vue.
  const active = shown && document.querySelector('#dock .dock-tab.active');
  if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  // Fermeture : le contenu reste en place le temps de la transition.
  if (_dockTab) {
    document.querySelectorAll('#dock .dock-body').forEach(b => { b.hidden = b.dataset.tab !== _dockTab; });
  }
  const panel = $('space-files-panel');
  const host = homeMode() === 'page' ? $('space-panel-files') : $('dock-files');
  if (panel && host && panel.parentNode !== host) host.appendChild(panel);
  const filesBtn = $('dock-files-btn');
  if (filesBtn) {
    filesBtn.hidden = homeMode() === 'page';
    filesBtn.classList.toggle('active', dockShown('files'));
    filesBtn.setAttribute('aria-pressed', dockShown('files') ? 'true' : 'false');
  }
  const counter = $('ctx-counter');
  if (counter) counter.setAttribute('aria-pressed', dockShown('ctx') ? 'true' : 'false');
  layoutToasts();
}

// ── Largeur ─────────────────────────────────────────────────────────────────
// Réglable à la poignée, gardée dans les réglages (`dockWidth`) : le détail d'un
// appel demande plus de place que le contexte.
function clampDockWidth(w, vw) {
  const max = Math.max(DOCK_MIN_W, Math.round(vw * DOCK_MAX_RATIO));
  const n = Number(w);
  return Math.min(max, Math.max(DOCK_MIN_W, Math.round(isFinite(n) && n > 0 ? n : DOCK_DEFAULT_W)));
}

function applyDockWidth(w) {
  _dockW = clampDockWidth(w, window.innerWidth);
  $('dock').style.setProperty('--dock-w', _dockW + 'px');
}

function initDock() {
  applyDockWidth(loadSettings().dockWidth);
  syncDock();
  const handle = $('dock-resizer');
  const dock = $('dock');
  let startX = 0, startW = 0, dragging = false;
  handle.addEventListener('pointerdown', (e) => {
    dragging = true; startX = e.clientX; startW = _dockW;
    handle.setPointerCapture(e.pointerId);
    dock.classList.add('resizing');
    e.preventDefault();
  });
  handle.addEventListener('pointermove', (e) => { if (dragging) { applyDockWidth(startW + startX - e.clientX); layoutToasts(); } });
  const stop = () => {
    if (!dragging) return;
    dragging = false;
    dock.classList.remove('resizing');
    saveSettings({ dockWidth: _dockW });
  };
  handle.addEventListener('pointerup', stop);
  handle.addEventListener('pointercancel', stop);
  window.addEventListener('resize', () => applyDockWidth(loadSettings().dockWidth));
}
