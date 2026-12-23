/* ── settings.js ─────────────────────────────────────────────────────────────
   Modale des Réglages : coquille (ouverture, pages, focus, Échap) et formulaire.
   Le CONTENU d'une page reste chez son domaine (cartes MCP et API, skills,
   souvenirs, outils : ui.js ; consommation : usage-stats.js ; installation :
   pwa.js) ; ici, seulement quelle page est montrée et quoi rendre en y arrivant.

   Modale maison et non `<dialog>` : toasts (z-index 55), infobulles (100) et
   visionneuse d'images vivent sur `body`, et le top layer d'un `showModal()`
   les recouvrirait. Contrepartie portée ici : `inert` sur le reste de
   l'application, focus rendu à la fermeture.
   ────────────────────────────────────────────────────────────────────────── */

// Page montrée, gardée d'une ouverture à l'autre (mémoire de session : le
// bouton Réglages ramène où l'on était). Une sous-page n'est jamais gardée.
let _settingsPage = 'apparence';
let _settingsFocusBefore = null;

// Sous-pages : atteintes depuis leur parente, absentes de la navigation. Échap
// et « Retour » y ramènent à la parente au lieu de fermer.
const SETTINGS_SUBPAGES = { 'mcp-skill': 'mcp' };

function settingsOpen() {
  const el = $('settings');
  return !!(el && el.classList && el.classList.contains('show'));
}

// La page `key` est-elle sous les yeux ? Prédicat des rendus « seulement si
// ouvert » (cartes, consommation, skills) : la modale ouverte ne suffit pas.
function settingsPageShown(key) {
  return settingsOpen() && _settingsPage === key;
}

// Une carte en cours d'édition n'est pas reconstruite en revenant sur sa page :
// passer voir un autre réglage ne doit pas perdre une saisie.
function _settingsCardsBusy(listId) {
  const list = $(listId);
  return !!(list && list.querySelector('.is-editing'));
}

// Ce que chaque page doit relire en arrivant. Les pages absentes d'ici sont des
// champs de formulaire, posés par syncSettingsForm à l'ouverture.
function _settingsPageEnter(key) {
  if (key === 'memoire') { renderMemoryList(); renderMemorySpaces(); }
  else if (key === 'modeles') { if (!_settingsCardsBusy('api-list')) renderApiServers(); }
  else if (key === 'mcp') { if (!_settingsCardsBusy('mcp-list')) renderMcpServers(); }
  else if (key === 'skills') { if (!_settingsCardsBusy('skill-list')) renderSkills(); }
  else if (key === 'outils') renderToolsList();
  else if (key === 'usage') loadUsageStats();
  else if (key === 'donnees') refreshStorageReport();   // asynchrone : le bloc se remplit ensuite
  else if (key === 'application') syncInstallSurface(); // dépend du contexte (pwa.js)
}

function _settingsPageLeave(key) {
  if (key === 'usage') cancelUsageStatsRead();
  if (key === 'mcp-skill') _mcpSkillView = null;   // une lecture en vol ne peindra rien
}

// Montre `key`. `inPage` : sur mobile, la page prend l'écran (sinon la liste).
function showSettingsPage(key, inPage) {
  const root = $('settings');
  const page = $('set-page-' + key);
  if (!root || !page) return;
  const changed = _settingsPage !== key;
  if (changed) _settingsPageLeave(_settingsPage);
  _settingsPage = key;
  root.querySelectorAll('.set-page').forEach(p => { p.hidden = p !== page; });
  const nav = SETTINGS_SUBPAGES[key] || key;
  root.querySelectorAll('.set-nav-btn').forEach(b => {
    const on = b.dataset.page === nav;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $('settings-title').textContent = page.dataset.heading || 'Réglages';
  root.classList.toggle('is-subpage', !!SETTINGS_SUBPAGES[key]);
  root.classList.toggle('in-page', inPage !== false);
  // Remontée en haut au changement de page ; le retour d'une sous-page garde
  // la place de la carte qu'on lisait.
  if (changed && !SETTINGS_SUBPAGES[key] && !_settingsReturning) page.scrollTop = 0;
  _settingsPageEnter(key);
}

function onSettingsNav(key) {
  // Par la navigation, la consommation s'ouvre sans filtre ; celui d'une fiche
  // de serveur ne vaut que pour ce geste-là.
  if (key === 'usage') openUsageStats(); else showSettingsPage(key);
  _settingsFromList = true;
}

let _settingsReturning = false;
function onSettingsBack() {
  const parent = SETTINGS_SUBPAGES[_settingsPage];
  if (parent) {
    _settingsReturning = true;
    try { showSettingsPage(parent); } finally { _settingsReturning = false; }
    return;
  }
  $('settings').classList.remove('in-page');   // mobile : retour à la liste
}

// Un cran de moins sous Échap, avant la fermeture : quitter une sous-page, vider
// la recherche, ou, sur mobile, revenir de la page à la liste si l'on en vient.
function settingsStepBack() {
  if (SETTINGS_SUBPAGES[_settingsPage]) { onSettingsBack(); return true; }
  if (clearSettingsSearch()) return true;
  if (isMobileLayout() && _settingsFromList && $('settings').classList.contains('in-page')) { onSettingsBack(); return true; }
  return false;
}
let _settingsFromList = false;

// Le reste de l'application, hors de portée tant que la modale est ouverte.
function _settingsSetInert(on) {
  document.querySelectorAll('#app > .sidebar, #app > .main').forEach(el => { el.inert = on; });
}

// Relit dans le formulaire l'état persisté. Les réglages auto-persistés peuvent
// avoir changé ailleurs (bannière, palette de commandes, autre onglet).
function syncSettingsForm() {
  const s = loadSettings();
  syncUserPromptSpacesHint();
  setSummaryInjectionModeUI(s.summaryInjectionMode);   // peut changer via la bannière
  setThemeUI(s.theme || 'system');
  setPaletteUI(s.palette || 'ambre');
  setFontsUI(s.fonts || 'graphite');
  setMotionUI(s.motion || 'system');
  $('set-highlight').checked = s.highlight !== false;
  $('set-conv-model').checked = !!s.showConvModel;
  $('set-modelselector').checked = !!s.showModelSelector;
  $('set-reasoningselector').checked = !!s.showReasoningSelector;
  $('set-mcpselector').checked = s.showMcpSelector !== false;
  $('set-composer-hint').checked = s.showComposerHint !== false;
  $('set-reasoning-effort').value = s.reasoningEffort || '';
  syncSettingsReasoningLabel();
  $('set-intent-tracing').checked = !!s.intentTracing;
  $('set-tool-steps').checked = s.toolSteps !== false;
  $('set-suggest-next').checked = !!s.suggestNext;
  $('set-early-title').checked = !!s.earlyTitle;
  $('set-did-you-know').checked = !!s.didYouKnow;
  $('set-retitle-after-reply').checked = effectiveRetitleAfterReply(s);
  $('set-auto-memory').checked = s.autoMemory !== false;
  $('set-describe-files').checked = s.describeFiles !== false;
  $('set-library-manifest').checked = !!s.libraryManifestInContext;
  $('set-export-interactive').checked = s.exportInteractive !== false;
  $('set-pin-sent-message').checked = s.pinSentMessage !== false;
  $('set-merge-turns').checked = s.mergeAssistantTurns !== false;
  $('set-wide-tables').checked = s.wideTables !== false;
  const pre = $('root-prompt-pre');
  if (pre && !pre.dataset.loaded) {
    pre.innerHTML = renderMd(rootSystemPromptDisplay(), { refs: false });
    pre.dataset.loaded = '1';
  }
  syncProxyUpdatePointer();
  // Date ET heure du build, page Application.
  const built = BUILD_TS
    ? new Date(BUILD_TS * 1000).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'medium' }) : '';
  $('set-version').textContent = built ? 'Build du ' + built : 'Date de build inconnue.';
  syncRetitleUI();
  if (!systemPromptDirty()) loadSystemPromptField(s);   // un brouillon, lui, survit à la fermeture
  syncSystemPromptDraft();
}

// Sans `key`, la dernière page vue (sur mobile : la liste).
function openSettings(key) {
  const root = $('settings');
  const wasOpen = settingsOpen();
  if (!wasOpen) {
    hideTip();   // la bulle d'un porteur devenu inerte garderait Échap pour elle
    _settingsFocusBefore = document.activeElement;
    syncSettingsForm();
  }
  _settingsFromList = !key;
  showSettingsPage(key || SETTINGS_SUBPAGES[_settingsPage] || _settingsPage, !!key || !isMobileLayout());
  if (wasOpen) return;
  root.classList.add('show');
  $('settings-backdrop').classList.add('show');
  _settingsSetInert(true);
  root.focus({ preventScroll: true });
}

// Page désignée par sa clé (`data-page`, index.html) : cible des toasts, des
// liens internes et des commandes de la palette.
function openSettingsCategory(key) { openSettings(key); }

function closeSettings() {
  if (!settingsOpen()) return;
  $('settings').classList.remove('show');
  $('settings-backdrop').classList.remove('show');
  _settingsSetInert(false);
  clearSettingsSearch();
  _settingsPageLeave(_settingsPage);
  if (SETTINGS_SUBPAGES[_settingsPage]) _settingsPage = SETTINGS_SUBPAGES[_settingsPage];
  $('settings').querySelectorAll('.model-menu.show').forEach(m => m.classList.remove('show'));
  const back = _settingsFocusBefore;
  _settingsFocusBefore = null;
  if (!$('settings').contains(document.activeElement) && document.activeElement !== document.body) return;
  if (back && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
  else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}

const _tSettings = trackDrawer(openSettings, closeSettings, settingsStepBack);
openSettings = _tSettings.open; closeSettings = _tSettings.close;

// ── Application immédiate ───────────────────────────────────────────────────
// Un interrupteur s'applique et se persiste au changement : id de la case →
// clé du réglage, et ce que la bascule doit rafraîchir. Ceux qui ont un effet à
// l'écran gardent leur handler (`onToggleHighlight`, `onToggleWideTables`…).
// Seuls les textes longs et les fiches de serveur ont un « Enregistrer ».
//
// Coût accepté : une bascule qui change le message système ou les outils
// invalide le cache KV du backend à chaque geste, là où « Enregistrer » les
// groupait. Ponctuel, le préfixe se re-stabilise (piège 16).
const SETTING_TOGGLES = {
  'set-modelselector': { key: 'showModelSelector', after: afterComposerSelectorToggle },
  'set-reasoningselector': { key: 'showReasoningSelector', after: afterComposerSelectorToggle },
  'set-mcpselector': { key: 'showMcpSelector', after: afterComposerSelectorToggle },
  'set-composer-hint': { key: 'showComposerHint', after: applyComposerHint },
  'set-intent-tracing': { key: 'intentTracing', after: afterContextSettingChange },
  'set-library-manifest': { key: 'libraryManifestInContext', after: afterContextSettingChange },
  'set-tool-steps': { key: 'toolSteps' },
  'set-suggest-next': { key: 'suggestNext', after: syncComposerSuggestion },
  'set-describe-files': { key: 'describeFiles' },
  'set-did-you-know': { key: 'didYouKnow' },
  'set-export-interactive': { key: 'exportInteractive' },
  // Régler l'interrupteur vaut lecture de l'annonce. Réactiver repart de maintenant.
  'set-auto-memory': { key: 'autoMemory',
    patch: (on) => on ? { autoMemorySince: Date.now(), autoMemoryNoticed: true } : { autoMemoryNoticed: true }, after: afterAutoMemoryToggle },
  'set-retitle-after-reply': { key: 'retitleAfterReply' },
  // Titrage précoce éteint : l'autre case est REMISE à vrai en base, pas
  // seulement forcée à la lecture — un `false` dormant ressurgirait au
  // ré-activage, alors que le réglage doit repartir armé.
  'set-early-title': { key: 'earlyTitle',
    patch: (on) => on ? {} : { retitleAfterReply: true }, after: syncRetitleUI },
};

function onSettingChange(input) {
  const spec = input && SETTING_TOGGLES[input.id];
  if (!spec) return;
  const on = input.checked;
  saveSettings(Object.assign({ [spec.key]: on }, spec.patch ? spec.patch(on) : {}));
  if (spec.after) spec.after(on);
}

function afterAutoMemoryToggle() {
  dismissToast('memory-notice');
  refreshVisibleMemoryLists();
  if (homeMode() === 'page') syncSpaceSettings();
}

// Masquer ou réafficher un sélecteur du composer endort ou réveille ce qu'il
// porte (`mcpDisabledFor`, `convModelInEffect`, `convReasoningEffortInEffect`) :
// outils, consignes, modèle du prochain envoi changent, le manifeste du dernier
// envoi ne décrit plus le contexte.
function afterComposerSelectorToggle() {
  _lastContextManifest = null;
  syncConfigured();
  syncModelUI();
  syncReasoningUI();
  syncMcpSelectorUI();
  prefetchModels();   // (re)charge la liste si besoin, puis re-synchronise
  syncContextCounter();
}

// Réglage qui change ce qui part au modèle. Le manifeste est gardé pendant une
// génération, comme syncContextAfterMcpChange.
function afterContextSettingChange() {
  if (!_activeGenerations.size) _lastContextManifest = null;
  syncContextCounter();
}

// ── Prompt utilisateur : le seul champ à enregistrer ────────────────────────
// `_systemPromptLoaded` : le texte persisté tel que le champ l'a reçu. Le champ
// en diverge = brouillon, gardé d'une ouverture à l'autre et signalé dans la
// navigation. Sans brouillon, il suit l'état persisté (autre onglet).
let _systemPromptLoaded = '';
function loadSystemPromptField(s) {
  _systemPromptLoaded = (s && s.systemPrompt) || '';
  $('set-system').value = _systemPromptLoaded;
}
function systemPromptDirty() { return $('set-system').value !== _systemPromptLoaded; }
function syncSystemPromptDraft() {
  const dirty = systemPromptDirty();
  $('set-system-savebar').classList.toggle('show', dirty);
  $('set-nav-dot-instructions').hidden = !dirty;
}
function onSaveSystemPrompt() {
  const v = $('set-system').value;
  saveSettings({ systemPrompt: v });
  _systemPromptLoaded = v;
  syncSystemPromptDraft();
  afterContextSettingChange();
}
function onCancelSystemPrompt() {
  loadSystemPromptField(loadSettings());
  syncSystemPromptDraft();
}

// ── Recherche dans les réglages ─────────────────────────────────────────────
// L'index est lu dans le DOM des pages à chaque frappe : une ligne ajoutée au
// balisage est trouvée sans rien déclarer. `data-words` d'une page ajoute les
// mots qu'elle n'affiche pas (« clef API », « prompt système »).

// Pur (testé) : minuscules sans accents, apostrophes et espaces unifiés.
function settingsSearchFold(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
}

// Pur (testé). `entries` : [{ page, pageTitle, label, text }], `label` vide pour
// la page elle-même. Tous les mots de la requête doivent être présents. Rang :
// titre qui commence par la requête, titre qui contient tous les mots, texte ;
// à rang égal, l'ordre des pages.
function settingsSearch(entries, query) {
  const q = settingsSearchFold(query);
  if (!q) return [];
  const words = q.split(' ');
  const out = [];
  entries.forEach((e, i) => {
    const title = settingsSearchFold(e.label || e.pageTitle);
    const all = title + ' ' + settingsSearchFold(e.text) + ' ' + settingsSearchFold(e.pageTitle);
    if (!words.every(w => all.indexOf(w) >= 0)) return;
    const rank = title.indexOf(q) === 0 ? 0 : (words.every(w => title.indexOf(w) >= 0) ? 1 : 2);
    out.push({ entry: e, rank: rank, i: i });
  });
  return out.sort((a, b) => a.rank - b.rank || a.i - b.i).map(x => x.entry);
}

function settingsSearchEntries() {
  const out = [];
  document.querySelectorAll('#settings .set-page').forEach(page => {
    const key = page.dataset.page;
    if (SETTINGS_SUBPAGES[key]) return;
    const pageTitle = page.dataset.heading;
    out.push({ page: key, pageTitle: pageTitle, label: '', text: page.dataset.words || '', el: null });
    page.querySelectorAll('.set-row, .set-group > h3').forEach(el => {
      const lab = el.matches('h3') ? el : el.querySelector('.label-col > label');
      const label = lab ? lab.textContent.trim() : '';
      if (!label) return;
      const col = el.matches('h3') ? null : el.querySelector('.label-col');
      const opts = [...el.querySelectorAll('.seg')].map(b => b.textContent).join(' ');
      out.push({ page: key, pageTitle: pageTitle, label: label, text: (col ? col.textContent : '') + ' ' + opts, el: el });
    });
  });
  return out;
}

let _settingsHits = [];
function onSettingsSearch() {
  const q = $('set-search-input').value;
  const box = $('set-nav-results');
  const on = !!q.trim();
  box.hidden = !on;
  $('set-nav-list').hidden = on;
  box.innerHTML = '';
  _settingsHits = on ? settingsSearch(settingsSearchEntries(), q) : [];
  if (!on) return;
  if (!_settingsHits.length) {
    const none = document.createElement('p');
    none.className = 'hint';
    none.textContent = 'Aucun réglage ne correspond.';
    box.appendChild(none);
    return;
  }
  _settingsHits.forEach((h, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'set-nav-btn set-hit';
    const t = document.createElement('span');
    t.textContent = h.label || h.pageTitle;
    b.appendChild(t);
    if (h.label) {
      const p = document.createElement('small');
      p.textContent = h.pageTitle;
      b.appendChild(p);
    }
    b.addEventListener('click', () => goToSettingsHit(i));
    box.appendChild(b);
  });
}

function goToSettingsHit(i) {
  const h = _settingsHits[i];
  if (!h) return;
  onSettingsNav(h.page);
  if (!h.el) return;
  h.el.scrollIntoView({ block: 'center', behavior: motionReduced() ? 'auto' : 'smooth' });
  h.el.classList.remove('is-hit');
  void h.el.offsetWidth;   // relance le signal si on revient sur la même ligne
  h.el.classList.add('is-hit');
  setTimeout(() => h.el.classList.remove('is-hit'), 1800);
}

function clearSettingsSearch() {
  const input = $('set-search-input');
  if (!input || !input.value) return false;
  input.value = '';
  onSettingsSearch();
  return true;
}

// Clavier de la recherche : Entrée ouvre le premier résultat, les flèches
// parcourent la liste (résultats, ou pages sans recherche).
function onSettingsNavKey(e) {
  const inInput = e.target.id === 'set-search-input';
  if (e.key === 'Enter' && inInput) { if (_settingsHits.length) { e.preventDefault(); goToSettingsHit(0); } return; }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const btns = [...document.querySelectorAll('#settings .set-nav-btn')].filter(b => b.getClientRects().length);
  if (!btns.length) return;
  e.preventDefault();
  const i = btns.indexOf(e.target);
  const n = e.key === 'ArrowDown' ? i + 1 : i - 1;
  if (n < 0) { $('set-search-input').focus(); return; }
  btns[Math.min(n, btns.length - 1)].focus();
}

// Portes d'entrée des écrans devenus des pages.
function openMcpServers() { openSettings('mcp'); }
function openApiServers() { openSettings('modeles'); }
function openSkills() { openSettings('skills'); }
function openTools() { openSettings('outils'); }
function openMemoryDrawer() { openSettings('memoire'); }
