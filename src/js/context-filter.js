/* ── Filtre du contexte (mode avancé) ────────────────────────────────────────
   Retire, conversation par conversation, des sections de ce que MIAOU injecte :
   parts du message système, parts du bloc <miaou_context>, définitions d'outils.
   Le mode s'active depuis la palette de commandes seulement ; il ajoute des
   cases à cocher au tableau de l'inspecteur de contexte.

   Deux états distincts, à ne pas confondre :
     - le MODE (`settings.contextFilter`), global et persisté ;
     - la LISTE des sections retirées (`conv.contextExcluded`), propre à une
       conversation. Mode éteint, elle dort : rien n'est effacé, rien n'est
       retiré.

   Une section se désigne par la `source` de son entrée au manifeste
   (`buildContextManifest`, utils.js) : c'est la ligne que l'utilisateur coche.
   Cf. docs/context-inspector.md, « Filtre du contexte ».
   ───────────────────────────────────────────────────────────────────────── */

// Source du manifeste → nom de la part qui la porte (systemMessageParts et
// contextBlockParts, main.js). Une source absente d'ici n'est PAS filtrable :
// l'historique, le dernier message et ses images appartiennent à la
// conversation, pas à ce que MIAOU injecte. `null` : les définitions d'outils,
// qui voyagent hors des messages.
const CONTEXT_FILTER_PARTS = {
  tool_definitions: null,
  identity_blurb: 'identity', root_prompt: 'root', intent_doctrine: 'intent',
  mcp_instructions: 'mcpInstructions', memories_profile: 'memoriesProfile',
  skills_context: 'skillsContext', skills_doctrine: 'skills',
  codeblock_doctrine: 'codeblock', calc_doctrine: 'calc',
  user_prompt: 'user', space: 'space',
  context_date_model: 'contextDateModel', summaries: 'summaries',
  local_restores: 'localRestores',
};

function contextSourceFilterable(source) {
  return Object.prototype.hasOwnProperty.call(CONTEXT_FILTER_PARTS, source);
}

// Liste propre : sources connues, sans doublon, dans l'ordre de la table. Une
// source disparue d'une version ultérieure est ignorée au lieu de compter comme
// une exclusion que plus aucune case ne pourrait lever.
function normalizeContextExcluded(list) {
  const src = Array.isArray(list) ? list : [];
  return Object.keys(CONTEXT_FILTER_PARTS).filter(k => src.indexOf(k) >= 0);
}

function toggleContextExcluded(list, source) {
  const cur = normalizeContextExcluded(list);
  if (!contextSourceFilterable(source)) return cur;
  return cur.indexOf(source) >= 0
    ? cur.filter(k => k !== source)
    : normalizeContextExcluded(cur.concat([source]));
}

// Vide les parts exclues et garde leur texte sous `withheld` ({source: texte}),
// que le manifeste mesure pour dire ce que l'exclusion économise. Une section
// exclue mais vide y figure aussi ('') : sans sa ligne, plus de case pour la
// rétablir. Pure, ne mute pas `parts`.
function withholdContextParts(parts, excluded) {
  const out = Object.assign({}, parts);
  const withheld = {};
  normalizeContextExcluded(excluded).forEach(source => {
    const part = CONTEXT_FILTER_PARTS[source];
    if (!part || !Object.prototype.hasOwnProperty.call(out, part)) return;
    withheld[source] = out[part] || '';
    out[part] = '';
  });
  out.withheld = withheld;
  return out;
}

// Même forme pour le mode bare, qui compose ses propres parts : ce que le
// contexte complet portait et que `bare` n'envoie pas. Pure.
function withheldByBareMode(full, bare) {
  const withheld = {};
  Object.keys(CONTEXT_FILTER_PARTS).forEach(source => {
    const part = CONTEXT_FILTER_PARTS[source];
    if (part && full[part] && !bare[part]) withheld[source] = full[part];
  });
  return withheld;
}

// Une sélection d'écran diffère-t-elle de ce que le manifeste décrit ? Vrai
// quand une case a bougé depuis cet envoi (génération en vol). Pure.
function contextFilterPending(entries, excluded) {
  return (entries || []).some(e => contextSourceFilterable(e.source)
    && !e.blocked && (excluded.indexOf(e.source) >= 0) !== !!e.excluded);
}

/* ── Câblage IMPUR ───────────────────────────────────────────────────────── */

function contextFilterActive() {
  return loadSettings().contextFilter === true;
}

// Liste enregistrée d'une conversation, mode éteint compris : variable d'écran
// pour la conversation affichée (seule à exister avant le premier envoi),
// record sinon.
function contextExcludedStored(convId) {
  if (typeof currentConvId !== 'undefined' && convId === currentConvId
      && typeof currentConvContextExcluded !== 'undefined' && Array.isArray(currentConvContextExcluded)) {
    return normalizeContextExcluded(currentConvContextExcluded);
  }
  const conv = convId ? loadConversation(convId) : null;
  return normalizeContextExcluded(conv && conv.contextExcluded);
}

// LA lecture pour tout ce qui construit un payload. La génération en vol passe
// AVANT le mode, à l'inverse de `mcpDisabledFor` : son message système est déjà
// parti, donc éteindre le mode en plein échange rendrait au tour suivant des
// outils que ce message ne présente pas. Un agent n'hérite de rien : sa
// conversation est à lui, son record ne porte pas de liste.
function contextExcludedFor(ctx) {
  const convId = toolCtx(ctx).convId;
  const gen = typeof generationFor === 'function' ? generationFor(convId) : null;
  if (gen && Array.isArray(gen.contextExcluded)) return gen.contextExcluded.slice();
  return contextFilterActive() ? contextExcludedStored(convId) : [];
}

function contextExcludes(source, ctx) {
  return contextExcludedFor(ctx).indexOf(source) >= 0;
}

// Les définitions d'outils partent-elles ? Prédicat unique du payload
// (runConversationLoop) et du manifeste (payloadToolDefsJson).
function toolDefsWithheld(ctx) {
  return (typeof bareModeActive === 'function' && bareModeActive()) || contextExcludes('tool_definitions', ctx);
}

// Sélection de la conversation AFFICHÉE, pour l'interface : le geste de
// l'utilisateur, pas la liste figée de l'échange en cours.
function contextExcludedOnScreen() {
  return contextFilterActive() ? contextExcludedStored(currentConvId) : [];
}

// Pourquoi les cases sont bloquées, '' si elles répondent.
function contextFilterLockReason() {
  if (bareModeActive()) {
    return 'Mode bare actif : les sections sont retirées d\'office. La sélection reprendra à sa désactivation.';
  }
  if (currentConvId && !isRootConversation(loadConversation(currentConvId))) {
    return 'Conversation d\'agent : le filtre ne s\'y applique pas.';
  }
  if (isComposerReadonly()) return 'Conversation en lecture seule : sélection non modifiable.';
  return '';
}

// Le manifeste du dernier envoi ne décrit plus le prochain : retour à la
// simulation. Gardé pendant un échange, qui le recalcule lui-même.
function syncContextAfterFilterChange() {
  if (!generationFor(currentConvId)) _lastContextManifest = null;
  syncContextCounter();   // re-rend aussi l'inspecteur s'il est ouvert
}

// Case d'une ligne de l'inspecteur.
function onToggleContextSource(source) {
  if (contextFilterActive() && !contextFilterLockReason()) {
    currentConvContextExcluded = toggleContextExcluded(contextExcludedStored(currentConvId), source);
    // Avant le premier envoi, seule la variable d'écran existe :
    // `ensureConversation` la recopie.
    if (currentConvId) persistConversationField(currentConvId, { contextExcluded: currentConvContextExcluded });
  }
  syncContextAfterFilterChange();
  // Le tableau vient d'être reconstruit : rendre le focus à la case actionnée,
  // sinon la suite au clavier repart du début du document.
  const box = document.querySelector('#ctx-table .ctx-check[data-source="' + source + '"]');
  if (box) box.focus({ preventScroll: true });
}

// Commande de palette. À l'activation, l'inspecteur s'ouvre : c'est là que
// vivent l'avertissement et les cases.
function toggleContextFilterMode() {
  const on = !contextFilterActive();
  saveSettings({ contextFilter: on });
  syncContextAfterFilterChange();
  if (on) { openContextInspector(); return; }
  showToast({
    key: 'context-filter', level: 'info', theme: 'services',
    text: 'Filtre du contexte désactivé : toutes les sections repartent au prochain envoi.',
  });
}
