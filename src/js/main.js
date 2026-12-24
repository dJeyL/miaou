/* ── main.js ───────────────────────────────────────────────────────────────
   Orchestration : init, câblage des événements, construction du contexte
   d'appel (message système unique), flux d'envoi, titrage, résumé en sortie,
   backfill au démarrage. Charge en dernier dans le build.
   ────────────────────────────────────────────────────────────────────────── */

// MAX_SUMMARIES (plafond de résumés injectés) est déclaré dans storage.js,
// dérivé de BUILD_CONFIG — n'est référencé ici/ailleurs qu'en corps de fonction.

// ── Overlay de préchargement (boot) ─────────────────────────────────────────
// Le déclenchement du fade-in + blink (_bootReady/_bootReadyAt, classe
// .boot-ready) est posé par un <script> inline dans index.html, PLACÉ AVANT
// les <script src> CDN (marked/dompurify/prism) : ces derniers sont bloquants
// et retardaient sinon visiblement l'apparition du logo le temps de leur
// fetch. _bootReady/_bootReadyAt sont donc des globals déjà posés quand ce
// fichier s'exécute — ne pas les redéclarer ici.
// Le délai minimum d'affichage est mesuré depuis l'instant où fade-in + blink
// DÉMARRENT réellement (_bootReadyAt), PAS depuis le chargement du script :
// sur Chrome .boot-ready peut arriver sensiblement après le parse (paint
// retardé), et mesurer depuis le parse faisait disparaître l'overlay PENDANT
// le clignement (retour Julien). En calant sur _bootReadyAt, le double-clin
// (fin ~1.7s après ready) a toujours le temps de jouer. finishBoot() est
// appelée depuis init() sur DOMContentLoaded, qui peut tirer avant que le rAF
// du script inline n'ait posé .boot-ready : sans garde, _bootReadyAt à 0
// serait lu comme « ready depuis toujours » et le setTimeout(1800) expirerait
// parfois avant même le démarrage du fade-in — _bootReady fait attendre le
// vrai rAF avant de planifier.
const BOOT_MIN_AFTER_READY_MS = 1800;
// Plancher allongé quand le chat est soucieux : le temps du clin nominal, plus
// celui de voir l'expression s'installer (transition des sourcils : 260ms).
const BOOT_MIN_WORRIED_MS = 3000;
// Borne DURE du sursis accordé aux verdicts de santé encore en vol : au-delà,
// l'overlay part même sans réponse. Calée au-dessus du refus de connexion d'un
// MCP (~2 s, tranché par l'OS) et très en dessous d'un timeout applicatif, qui
// se compte en dizaines de secondes.
const BOOT_MAX_WAIT_MS = 2600;
// Vrai quand les deux sondes de santé lancées par `init()` ont conclu — ce que
// `finishBoot` attend avant de décider de son plancher. Posé par `init()`, qui
// est le seul endroit où les deux promesses sont en vue.
let _healthSettled = false;

function finishBoot() {
  const el = document.getElementById('boot-overlay');
  if (!el) return;
  // typeof (pas de référence directe) : le test runner QuickJS évalue ce
  // fichier seul, jamais index.html — _bootReady/_bootReadyAt n'y sont posés
  // par aucun script.
  if (typeof _bootReady === 'undefined' || !_bootReady) { requestAnimationFrame(() => finishBoot()); return; }
  // Le chat soucieux ne vaut au boot que s'il est VU : le plancher nominal est
  // calé sur un clin, pas sur une expression qui apparaît en fin de course. On
  // rallonge donc quand le verdict est déjà tombé — « d'abord je cligne,
  // ensuite je soupçonne ».
  //
  // On rallonge, on n'ATTEND pas : le boot ne se suspend jamais pour un verdict
  // réseau. Si le diagnostic arrive après le plancher ALLONGÉ, l'overlay part
  // et c'est la topbar qui prend le relais — les trois surfaces portant la même
  // classe, il n'y a rien à rattraper.
  //
  // La classe est relue À L'ÉCHÉANCE, jamais au moment d'armer le timer :
  // `finishBoot` est appelée en fin d'`init()`, donc AVANT que `prefetchModels`
  // et `reconnectMcpServers` — lancées quelques lignes plus haut sans être
  // attendues — aient rendu leur verdict. Un plancher calculé ici serait figé
  // sur un état encore vierge, et le fronçage qui tombe 50 ms plus tard
  // n'allongerait rien (piège 24(b) : relire après l'attente, pas un
  // instantané pris avant). Le défaut se voyait surtout côté MCP, dont le
  // handshake conclut un peu après la sonde backend : le chat fronçait au boot
  // pour un backend mort, mais pas pour un serveur MCP mort.
  const decide = () => {
    const elapsed = Date.now() - _bootReadyAt;
    // Même plancher allongé pour les deux expressions (froncement, stockage
    // plein) : c'est le temps qu'il faut pour qu'une expression soit vue.
    const bodyCls = document.body.classList;
    const floor = (bodyCls.contains('miaou-worried') || bodyCls.contains('miaou-storage'))
      ? BOOT_MIN_WORRIED_MS : BOOT_MIN_AFTER_READY_MS;
    const left = Math.max(0, floor - elapsed);
    if (left > 0) { setTimeout(decide, Math.min(left, 120)); return; }
    // Plancher atteint, mais un verdict de santé peut être encore EN VOL : un
    // serveur MCP refusé par l'OS conclut vers 2s, soit juste après le plancher
    // nominal de 1.8s. Sans ce sursis le chat fronçait systématiquement 200 ms
    // trop tard — l'overlay parti, l'expression n'apparaissait qu'en topbar
    // (constaté par Julien, `ERR_CONNECTION_REFUSED` à ~2s au Network).
    //
    // On attend le verdict, pas une durée devinée, et sous une borne DURE :
    // au-delà de BOOT_MAX_WAIT_MS le boot part quoi qu'il arrive, sinon un
    // serveur qui pend (timeout applicatif à 130 s sur une carte d'ici) tiendrait
    // l'écran de démarrage en otage. C'est la limite de la règle « on rallonge,
    // on n'attend pas » : on accorde un sursis borné, on ne suspend pas.
    if (!_healthSettled && elapsed < BOOT_MAX_WAIT_MS) { setTimeout(decide, 120); return; }
    hideBootOverlay(el);
  };
  decide();
}

function hideBootOverlay(el) {
  el.classList.add('boot-done');
  // Animation d'entrée de la liste jouée PENDANT l'estompage de l'overlay
  // (320ms), pas après : accrochée à la fin du fade, la sidebar resterait
  // figée le temps qu'il se termine, puis s'animerait — décalage visible.
  // Ici la liste se met en place au moment même où l'app se découvre. Le
  // re-render est le seul du démarrage à ce titre (celui d'init() a déjà eu
  // lieu, sous l'overlay opaque, donc invisible).
  animateNextConvList();
  renderConvList();
}

// ── Logo : le data-URI, pour ce qui n'accepte pas un noeud SVG ─────────────
// La forme du chat vit dans src/svg/cat.svg, injectée INLINE par le build aux
// trois surfaces qui l'animent (boot, sidebar, topbar — cf. build.py). Ce
// data-URI en est dérivé au build depuis le MÊME fichier, et ne subsiste que
// pour les trois points où un noeud SVG n'est pas une option : le favicon
// (<link rel="icon">), le glyphe de source du fil (ui.js) et l'export
// standalone. Il porte donc toujours le chat NORMAL : un favicon soucieux
// n'apporte rien, et un export ne doit pas figer un incident passé.
// Garde try/catch : les tests QuickJS lisent la source non buildée, où le
// marqueur n'est pas substitué.
const LOGO_SRC = (function () {
  try { return __MIAOU_LOGO_DATA__; } catch (e) { return ''; }
})();

function applyLogo() {
  $('favicon').href = LOGO_SRC;
}

// ── État de session ─────────────────────────────────────────────────────────
let currentConvId = null;
let activeSpaceId = DEFAULT_SPACE_ID;   // Space actif (feature Spaces, lot C) — init() le réhydrate depuis miaou-active-space
let currentThread = [];   // [{ role, content }] — fil visible courant
let needTitle = false;    // titrage auto en attente (conversation neuve)
let titleBefore = '';
let currentConvModel = '';  // override de modèle de la conversation courante ('' = modèle par défaut)
let currentConvServerId = '';  // id du serveur de ce modèle ('' = serveur par défaut) : les deux forment une paire, jamais l'un sans l'autre
let currentConvReasoningEffort = '';  // override de reasoning_effort de la conversation courante ('' = défaut, pas de paramètre)
// Sélection de serveurs MCP de la conversation courante : liste de clés
// DÉSACTIVÉES (mcp-select.js), `null` quand la conversation ne porte rien de
// propre ET suit donc les défauts globaux. Version d'ÉCRAN de la sélection :
// la génération en vol a la sienne, figée à sa création (`gen.mcpDisabled`), et
// `mcpDisabledFor` la préfère pour tout ce qui construit un payload.
let currentConvMcpDisabled = null;
// Mode « fichiers de l'ordinateur » (serveur `local`) de la conversation
// affichée : `{ mode, grants }` (mcp-local.js). Version d'écran, posée à
// l'ouverture et à chaque geste ; seule à exister avant le premier envoi, où
// `ensureConversation` la recopie. `null` : la conversation suit son record
// (ou, vierge, le défaut « Demander »). Jamais figée par une génération : le
// mode est relu à chaque appel d'outil (`localStateFor`).
let currentConvLocal = null;
// Mode de la bibliothèque choisi pour la conversation affichée (lot AZ-2) :
// `null` = hérite de son Espace. Même régime que `currentConvLocal` : posée à
// l'ouverture et à chaque geste, seule à exister avant le premier envoi, lue
// par `libraryModeFor` (modes.js), jamais figée par une génération.
let currentConvLibraryMode = null;
// Sections du contexte retirées pour la conversation affichée
// (context-filter.js) : `null` = rien de propre. Posée à l'ouverture et à chaque
// geste, seule à exister avant le premier envoi. La génération en vol a la
// sienne, figée (`gen.contextExcluded`).
let currentConvContextExcluded = null;
let pendingAttachments = [];   // pièces jointes du composer, en attente d'envoi (cf. §Pièces jointes)
let attachIngestInFlight = 0;  // ingestions en cours (garde anti-course : envoi refusé tant que ≠ 0)
let _sendResolving = false;    // verrou anti double-envoi pendant l'await resolveSend — cf. sendMessage
let _lastContextManifest = null;   // manifeste du dernier envoi RÉEL (brief B) — null si aucun envoi cette session
let _lastContextManifestMidTurn = false;   // true si _lastContextManifest a été recalculé PENDANT une boucle d'outils (tour non terminé), cf. recomputeLastContextManifest

// ── Registre des générations actives (lot T-1) ──────────────────────────────
// Une « génération » = un échange en vol (stream SSE + boucle d'outils) qui
// APPARTIENT à une conversation, pas à l'écran. Elle continue de recevoir, de
// muter SON thread et de persister dans SA conversation même si l'utilisateur
// navigue ailleurs — voire change d'Espace.
//
// Portée de survie : l'onglet ouvert seulement. Aucun état de stream partiel
// n'est persisté ; un reload perd les générations en vol (décision de lot).
//
// Clé par convId, PAS par gen.id : tous les consommateurs (rebranchement ici,
// badge T-2, drawer T-3) posent la même question — « cette conversation
// génère-t-elle ? ». Corollaire voulu : deux générations concurrentes sur la
// MÊME conversation sont impossibles par construction (un second envoi reste
// refusé/mis en file par les interjections, lot Q).
const _activeGenerations = new Map();   // Map<convId, gen>

// Objet génération. `thread` est SON tableau de travail : les hooks le mutent
// au lieu de currentThread, et persistGeneration l'écrit dans gen.convId.
// `spaceId` est figé au démarrage : une génération lancée dans l'Espace X reste
// dans le référentiel de X même si l'utilisateur bascule sur Y (herméticité,
// piège 18 — exploité par T-1c pour le contexte d'exécution des outils).
//
// `kind` — NATURE de l'entrée du registre, et non un statut. Deux valeurs :
//   'stream'     : une génération au sens plein (un modèle répond, il y a un
//                  stream, une bulle, des tours d'outils). Le défaut.
//   'compaction' : un geste de RÉÉCRITURE d'historique qui occupe la
//                  conversation sans rien peindre (lot AE, étape 8).
//
// Pourquoi une compaction entre au registre. Elle dure plusieurs secondes
// (aller-retour modèle) et réécrit l'historique ; pendant ce temps un onglet
// voisin peut éditer un message, régénérer, ou lancer sa propre compaction. Le
// registre porte DÉJÀ tout ce qu'il faut pour l'empêcher — relais readonly
// multi-onglets (`startGenerationRelay`), fermeture automatique des deux gardes
// AE-7 via `isGenerating`, badge « working », retrait de « régénérer ». Un
// second mécanisme de verrou serait le deuxième porteur du même état, contre
// quoi met en garde `concurrent-writers`.
//
// L'objet est construit ICI, complet, et jamais en littéral ad hoc : un
// consommateur qui déréférencerait `gen.thread` sur une entrée tronquée
// planterait au premier chemin oublié. Ce qu'une compaction ne remplit pas,
// elle le remplit VIDE (`abort: null`, `wrap: null`), pas en l'omettant.
//
// Trois exemptions nommées en découlent, et trois seulement — chacune
// commentée à son point de code : `genOwnsScreen` (une compaction ne peint
// rien), `streamGenerationFor` (rebranchement d'écran et composer), et
// `abortStream` (il n'y a pas de stream à interrompre).
function createGeneration(convId, thread, opts) {
  const o = opts || {};
  const server = o.server || null;
  return {
    id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    kind: o.kind || 'stream',
    convId,
    spaceId: activeSpaceId,
    thread,
    model: o.model || '',
    // Serveur de la génération, figé avec le modèle : tous ses appels partent
    // vers lui (serverForCall), tours d'outils, titrage et étiquetage compris,
    // quel que soit le serveur de la conversation affichée entre-temps.
    server: server,
    serverName: (server && server.name) || '',
    serverId: (server && server.id) || '',          // cible du toast de refus (noms non uniques)
    reasoningEffort: o.reasoningEffort || '',
    convModel: currentConvModel,                    // paire de la conv, figée (persistGeneration ne lit pas l'écran)
    convServerId: currentConvServerId,
    convReasoningEffort: currentConvReasoningEffort,
    // Sélection de serveurs MCP FIGÉE au démarrage, comme le modèle et le
    // niveau de raisonnement : c'est elle qui filtre les outils de CET échange
    // (mcpDisabledFor, mcp-select.js), même si l'utilisateur rebascule le
    // sélecteur pendant que la génération tourne. Un appelant peut la POSER
    // (`o.mcpDisabled`, ex. un agent qui hérite de son parent) : elle est alors
    // prise telle quelle, normalisée. Sinon `mcpDisabledFor` lit la conversation
    // affichée ou le record au moment de la création (aucune génération n'existe
    // pour ce convId — enregistrement APRÈS construction).
    mcpDisabled: Array.isArray(o.mcpDisabled) ? normalizeMcpDisabled(o.mcpDisabled) : mcpDisabledFor({ convId: convId }),
    // Sections du contexte retirées, FIGÉES pour la même raison : le message
    // système part une fois, les définitions d'outils à chaque tour.
    contextExcluded: contextExcludedFor({ convId: convId }),
    needTitle: needTitle,                           // besoin de titrage figé au démarrage (piège 9 : ne pas lire l'écran à la fin)
    abort: null,                                    // AbortController du stream courant (posé par streamCompletion)
    stopRequested: false,                           // Stop cliqué pendant un tour d'outils (gen.abort momentanément null) : honoré à la frontière de tour suivante (runConversation)
    // Étape courante, TELLE QUE LE COMPOSER L'ANNONCE (jamais un statut de
    // cycle de vie : pour « ça tourne encore », c'est le registre qui répond).
    // waiting (rien reçu de ce tour) | reasoning | answering | tools, plus les
    // deux étapes D'APRÈS un tour d'outils : analyzing (l'attente qui suit la
    // remontée des résultats) et pondering (son raisonnement). Ces deux-là ne
    // sont pas des phases de plus dans le cycle : ce sont waiting et reasoning
    // vus depuis l'autre côté d'une frontière de tour — d'où leur dérivation
    // dans setGenPhase plutôt qu'un point d'appel qui les choisirait.
    // Écrite UNIQUEMENT par setGenPhase — jamais une affectation nue, sinon le
    // placeholder ne suit plus la moitié des transitions.
    // `throttled` s'intercale à tout moment où un appel va partir, puis rend la
    // phase d'avant (throttleHookFor, throttle.js).
    phase: 'waiting',
    // Formulation tirée pour la phase courante (cf. COMPOSER_PHASE_LABELS,
    // ui.js) : un entier quelconque, que la table ramène modulo sa longueur.
    // Il vit ICI et non dans ui.js parce qu'un tirage fait à l'affichage
    // changerait le texte à chaque repeinture — rebrancher l'écran sur une
    // génération en cours le ferait clignoter sans qu'aucun état n'ait bougé.
    // 0 au démarrage : la formulation historique ouvre toujours l'échange.
    phaseVariant: 0,
    phaseGoal: null,
    startedAt: Date.now(),
    // ── Présentation (lot T-1b) ──────────────────────────────────────────
    // `wrap` : bulle assistant en cours DANS LE DOM, ou null si la génération
    // ne possède pas l'écran. Jamais lu pour construire une entrée de thread —
    // les données ne dépendent jamais de l'affichage (invariant du lot).
    wrap: null,
    // Texte partiel du tour COURANT. Sans lui, il ne vivrait que dans le DOM
    // (body.dataset.raw) : c'est la seule donnée réellement perdue par un
    // détachement, et donc la seule chose que le rebranchement ne pourrait pas
    // restituer. Remis à zéro à chaque frontière de tour.
    partialContent: '',
    partialReasoning: '',
    // Attente d'une limite de débit en cours (throttle.js), ou null.
    throttle: null,
  };
}

// LE prédicat de possession d'écran (lot T-1b). Un seul, jamais réécrit
// localement — même discipline que spaceConvIds (piège 18) et generationFor.
// TOUS les effets d'écran des hooks passent par lui.
//
// Invariant du lot : les hooks se scindent en deux temps, dans cet ordre —
//   (a) muter gen.thread            → TOUJOURS
//   (b) refléter dans le DOM        → seulement si genOwnsScreen(gen)
// et (a) ne doit JAMAIS dépendre de (b).
// EXEMPTION 1 (lot AE, étape 8) : une compaction ne possède JAMAIS l'écran.
// Le prédicat reste unique — c'est ici qu'on répond, jamais par un test `kind`
// réécrit chez un consommateur. Une compaction n'a ni bulle, ni stream, ni ack
// à peindre : les deux temps de l'invariant (muter / refléter) n'ont pour elle
// qu'un seul temps, et il ne passe pas par le DOM. Laisser ce prédicat vrai
// ferait passer tous les hooks de peinture sur une génération qui n'a rien à
// peindre, en commençant par la bulle assistant vide qu'ouvrirait
// `attachGenerationToScreen`.
//
// Test en `=== 'stream'`, à l'INVERSE d'`abortStream` (qui teste
// `=== 'compaction'`), et pour la même méthode : on regarde de quel côté tombe
// le défaut. Ici, peindre sur une entrée qui n'a pas de quoi être peinte
// (thread absent, wrap absent) casse ; ne pas peindre est bénin. Le doute doit
// donc aller vers « ne possède pas l'écran ». Là-bas c'était le contraire.
function genOwnsScreen(gen) {
  return !!gen && gen.kind === 'stream' && gen.convId === currentConvId;
}

// ── Peinture partagée d'une génération (correctif du trou T/X) ──────────────
// Les hooks de `dispatchSend` portent leur propre moitié écran (rétro-
// application d'erreur, affordances, manifeste de contexte) ; ceux d'un agent
// et d'un parent réveillé (agents.js) n'ont QUE la moitié données, parce que le
// lot X les a écrits sous la prémisse « cette génération ne possède jamais
// l'écran ». Cette prémisse est fausse dès qu'on OUVRE la conversation en
// question pendant qu'elle travaille : `attachGenerationToScreen` rebranche
// bien `gen.wrap`, mais plus personne ne peint dedans — on voit le partiel figé
// à l'instant du rebranchement, puis rien jusqu'à la fin (le contenu, lui,
// arrive bien : il est persisté, donc visible après un aller-retour).
//
// Le correctif ne duplique PAS les hooks : il factorise les trois écritures
// qu'une génération sans écran effectue (partiel, ack, message poussé) en trois
// fonctions qui muent TOUJOURS puis peignent si l'écran est possédé. C'est la
// scission du piège 28, rendue appelable depuis agents.js au lieu d'être
// recopiée. `dispatchSend` garde ses hooks : il en fait davantage à chaque
// point, et les réécrire par-dessus ces helpers ferait perdre ce surplus.

// Écriture du texte partiel du tour. LE point d'écriture de gen.partialContent
// pour les chemins sans moitié écran — jamais une affectation nue à côté, sinon
// le rebranchement redevient muet exactement comme avant.
function setGenPartialContent(gen, full) {
  gen.partialContent = full;
  setGenPhase(gen, 'answering');
  if (genOwnsScreen(gen)) streamInto(gen.wrap, full);
}

function setGenPartialReasoning(gen, full) {
  gen.partialReasoning = full;
  setGenPhase(gen, 'reasoning');
  if (genOwnsScreen(gen)) setReasoning(gen.wrap, full);
}

// Étape annoncée par le composer. Même scission que les trois points ci-dessus
// (piège 28) : muter TOUJOURS, peindre si l'écran est possédé. Muter même hors
// écran n'est pas gratuit — c'est ce qui permet à openConversation de reprendre
// à la bonne étape en rebranchant une génération déjà en cours d'écriture.
//
// Les transitions ne reviennent jamais en arrière DANS un tour (le
// raisonnement précède le contenu, cf. api.js), mais une frontière de tour
// d'outils, elle, rejoue le cycle : onToolTour repasse en 'tools', et le tour
// suivant repart de 'analyzing' (onToolAcks) — l'équivalent de 'waiting' pour
// un tour qui, lui, a des résultats d'outils à digérer.
//
// Les appelants ne connaissent que le cycle nominal (waiting/reasoning/…) :
// c'est ICI qu'un raisonnement demandé depuis l'après-outils devient
// 'pondering'. Le motif est celui de la garde ci-dessous — les trois émetteurs
// (dispatchSend et les deux helpers partagés, dont dépendent les agents)
// recopieraient sinon un choix qui divergerait au premier oubli.
function setGenPhase(gen, phase) {
  if (!gen) return;
  if (phase === 'reasoning' && gen.phase === 'analyzing') phase = 'pondering';
  if (gen.phase === phase) return;
  // Un backend qui entrelace raisonnement et contenu ferait sinon clignoter le
  // placeholder : le premier token de réponse clôt le raisonnement du point de
  // vue de l'annonce. La règle vit ICI et non aux points d'appel — recopiée à
  // chacun (dispatchSend et les deux helpers partagés), elle divergerait.
  // Les deux étapes d'attente sont traitées ensemble : après un tour d'outils
  // le raisonnement part de 'analyzing', et ne lister que 'waiting' ici le
  // rendrait indicible exactement là où on vient de l'ajouter.
  if ((phase === 'reasoning' || phase === 'pondering')
      && gen.phase !== 'waiting' && gen.phase !== 'analyzing' && gen.phase !== 'throttled') return;
  gen.phase = phase;
  // Une entrée dans la phase, un tirage. C'est le seul point où il se fait :
  // toute repeinture ultérieure (rebranchement d'écran, recalcul du composer)
  // relit `gen.phaseVariant` au lieu de retirer, donc le texte ne bouge que
  // quand l'étape bouge. Un modulo est appliqué à la LECTURE (ui.js) et pas
  // ici : ce point n'a pas à connaître le nombre de formulations, et en
  // ajouter une ne doit périmer aucun tirage en vol.
  gen.phaseVariant = Math.floor(Math.random() * 1e6);
  // Étape de la suite d'appels (lot AW), annoncée aux seules phases d'outils.
  // Calculée ici sur le fil de la génération, pas sur l'écran : un
  // rebranchement la relit dans `gen.phaseGoal`, comme la formulation.
  gen.phaseGoal = genComposerGoal(gen);
  if (genOwnsScreen(gen)) setComposerPhase(phase, gen.phaseVariant, gen.phaseGoal);
}

// ── Étapes des suites d'appels (lot AW) ─────────────────────────────────────
// MIAOU nomme les étapes : à chaque tour d'outils d'une conversation racine,
// une requête courte au modèle de la génération (generateStepLabels, api.js),
// hors de son contexte, pendant que les outils du tour s'exécutent. Les
// étiquettes sont rangées par groupe de tour dans `gen.stepLabels`, puis
// posées sur les entrées d'ack du fil (`goal`) par applyStepLabels, seul point
// d'écriture : c'est la DONNÉE persistée que lisent le fil, le reload et les
// exports (ackGoalSegments). Réglage `toolSteps`, indépendant d'intentTracing :
// l'étiqueteur lit les intentions quand elles existent, les arguments sinon.
//
// Coût : une requête par tour d'une bulle qui compte au moins deux appels,
// quelques centaines de tokens, jamais dans le contexte de la génération. Sur
// un serveur local à un seul emplacement, elle s'intercale entre deux tours et
// peut évincer le cache KV de la conversation (piège 16) : c'est la raison
// d'être de l'interrupteur.

// Étape à annoncer dans le composer pour la phase en cours, ou null. En phase
// d'outils, la bulle AVANT le tour qui s'exécute (ses acks arrivent pendant la
// phase, ils seraient comptés deux fois) plus ses appels, avec l'étiquette
// déjà reçue pour eux.
function genComposerGoal(gen) {
  const thread = Array.isArray(gen.thread) ? gen.thread : [];
  if (gen.phase === 'tools') {
    const before = thread.slice(0, gen.stepTourStart == null ? thread.length : gen.stepTourStart);
    return composerToolGoal(before, gen.upcomingCalls, (gen.stepLabels || {})[gen.upcomingGroup]);
  }
  // La réflexion qui suit un tour d'outils (`pondering`) en fait partie : sans
  // elle, le suffixe s'allumait et s'éteignait à chaque tour.
  if (gen.phase === 'analyzing' || gen.phase === 'pondering') return composerToolGoal(thread, null);
  return null;
}

// Frontière de tour : retient le tour qui commence et chaîne sa requête
// d'étiquetage derrière la précédente. Chaînée, parce que nommer un tour
// suppose de connaître l'étiquette du précédent (« = » ou nouvelle étape).
// À appeler APRÈS le message de tour éventuel (il ferme la bulle) et AVANT
// setGenPhase(gen, 'tools'), qui lit le tour retenu.
function noteToolTourForSteps(gen, toolCalls, group) {
  if (!gen || !group) return;
  gen.upcomingCalls = Array.isArray(toolCalls) ? toolCalls : [];
  gen.upcomingGroup = group;
  gen.stepTourStart = gen.thread.length;
  if (loadSettings().toolSteps === false || gen.stepsClosed) return;
  // Figés MAINTENANT : les acks des tours précédents de la bulle (références,
  // dont `goal` sera relu après l'await), et la demande qui situe le travail.
  const acks = bubbleTailAcks(gen.thread);
  const userMsg = gen.thread.slice().reverse().find(m => m.role === 'user' && !m._synthetic);
  const request = userMsg ? userContentText(userMsg.content) : '';
  const calls = gen.upcomingCalls;
  gen.stepChain = (gen.stepChain || Promise.resolve()).then(async () => {
    if (gen.stepsClosed) return;
    applyStepLabels(gen);   // l'étiquette du tour précédent, relue après l'await (piège 24 b)
    const plan = stepLabelPlan(acks, calls, group);
    if (!plan) return;
    let labels;
    try { labels = await generateStepLabels(request, plan, gen.model, gen.server); }
    catch (e) { return; }   // étiquetage raté : le tour hérite de l'étape courante (ackGoalSegments)
    if (gen.stepsClosed) return;
    gen.stepLabels = Object.assign(gen.stepLabels || {}, labels);
    applyStepLabels(gen);
  });
}

// Pose les étiquettes reçues sur les entrées d'ack du fil de la génération, et
// rafraîchit ce qui les affiche. Une entrée du tour en cours peut ne pas
// encore porter son `group` (ack MCP peint avant sa réponse) : tout ack poussé
// depuis la frontière du tour lui appartient. Idempotente.
function applyStepLabels(gen) {
  const labels = gen.stepLabels;
  if (!labels || gen.stepsClosed) return;
  const touched = [];
  for (let i = gen.thread.length - 1; i >= 0; i--) {
    const m = gen.thread[i];
    if (!m || m.role === 'user') break;   // une bulle ne survit pas à un message utilisateur
    if (!isAckRole(m.role)) continue;
    const grp = m.group != null ? m.group : (i >= gen.stepTourStart ? gen.upcomingGroup : null);
    const label = grp != null ? labels[grp] : null;
    if (label && m.goal !== label) { m.goal = label; touched.push(m); }
  }
  if (touched.length) {
    gen.stepLabelsDirty = true;
    refreshAckGroupGoalsOf(touched);
  }
  const goal = genComposerGoal(gen);
  if (goal !== gen.phaseGoal) {
    gen.phaseGoal = goal;
    if (genOwnsScreen(gen)) setComposerPhase(gen.phase, gen.phaseVariant, goal);
  }
}

// Rattrapage des conversations d'avant l'étiqueteur, à l'ouverture : chaque
// bulle d'au moins deux appels sans étape reçoit une requête (tous ses tours
// d'un coup), en arrière-plan et l'une après l'autre. Une bulle nommée l'est
// pour de bon (l'étape est persistée sur ses acks, stepBackfillBubbles écarte
// toute bulle qui en porte une) : c'est ce qui fait le « une fois pour
// toutes », sans drapeau sur la conversation — un drapeau empêcherait aussi
// de rattraper une bulle dont l'étiquetage en direct a échoué. Une conversation
// n'est tentée qu'une fois par session (`_stepBackfillTried`) : une bulle que
// l'étiqueteur ne sait pas nommer ne coûte pas une requête à chaque ouverture.
//
// Écriture : dans le RECORD (réchauffé puis relu après chaque await, pièges 24 b
// et 29 ; même longueur exigée, l'écriture ne fait que poser des champs), et
// dans le fil affiché s'il s'agit toujours de cette conversation. Jamais
// pendant qu'elle génère : son fil de travail est en avance sur le stockage.
const _stepBackfillTried = new Set();
async function maybeBackfillStepLabels(id) {
  if (!id || loadSettings().toolSteps === false || _stepBackfillTried.has(id) || isGenerating(id)) return;
  const conv0 = loadConversation(id);
  if (!conv0) return;
  const bubbles = stepBackfillBubbles(id === currentConvId ? currentThread : conv0.messages);
  if (!bubbles.length) return;
  _stepBackfillTried.add(id);
  const target = targetOfConv(conv0);   // la paire de CETTE conversation
  await runBackgroundTask('buts des appels…', async () => {
    for (const b of bubbles) {
      let labels;
      try { labels = await generateStepLabels(b.request, b.plan, target.model, target.server); }
      catch (e) { continue; }   // réseau, délai : la bulle reste sans étape
      if (!Object.keys(labels).length || isGenerating(id)) continue;
      await warmConversation(id);
      const conv = loadConversation(id);
      if (!conv || isGenerating(id) || conv.messages.length !== conversationMessageCount(id)) return;
      if (applyStepLabelsToMessages(conv.messages, labels).length) saveConversation(conv);
      if (id === currentConvId) refreshAckGroupGoalsOf(applyStepLabelsToMessages(currentThread, labels));
    }
  });
}

// Fin de génération : attend un étiquetage encore en vol, borné, puis ferme
// l'étiqueteur (une étiquette plus tardive est ignorée, pour que le fil
// affiché reste celui qui est persisté). Réécrit la conversation si une
// étiquette est arrivée après sa dernière écriture — jamais si la génération
// n'a rien écrit (échec avant la première persistance).
const STEP_LABEL_SETTLE_MS = 3000;
async function settleStepLabels(gen) {
  if (!gen || !gen.stepChain) { if (gen) gen.stepsClosed = true; return; }
  let timer = 0;
  await Promise.race([gen.stepChain, new Promise(r => { timer = setTimeout(r, STEP_LABEL_SETTLE_MS); })]);
  clearTimeout(timer);
  gen.stepsClosed = true;
  if (gen.stepLabelsDirty && gen.persistedOnce) persistGeneration(gen);
}

// Pousse une entrée d'ack dans le fil et la peint dans la bulle vive si elle
// est à l'écran. Rend `{entry, node}` : l'entrée est LA donnée (persistée,
// relue au reload, seule cible de la reprise quand la génération n'a pas
// d'écran) ; `node` est null hors écran, et les affordances différées savent
// l'accepter.
// `liveBlocks` : blocs non-texte du tour encore en file (cf. placeToolAck).
function pushGenToolAck(gen, ack, liveBlocks) {
  const entry = copyAckFields(ack, { role: 'tool-ack' });
  gen.thread.push(entry);
  const node = genOwnsScreen(gen) ? placeToolAck(gen.wrap, entry, undefined, liveBlocks) : null;
  return { entry, node };
}

// Registre des acks MCP peints AVANT leur round-trip réseau (onEarlyAcks), à
// reprendre après (onToolAcks/onEnrichLastAck). `dispatchSend` en tient un en
// closure ; les chemins agents n'en avaient AUCUN, et c'est ce qui leur coûtait
// la loupe de l'inspecteur : leur onEarlyAcks retirait l'ack de
// _pendingToolAcks pour le copier dans le fil, si bien que le
// updateLastPendingToolAck de leur onEnrichLastAck enrichissait une file vide.
// Les args/result n'atteignaient jamais l'entrée persistée, donc
// ackHasInspectableDetail répondait faux — ni pendant, ni après reload.
//
// Une génération sans écran a `node: null` : la reprise porte alors sur la
// seule DONNÉE, ce qui suffit — c'est elle qui est persistée et relue.
function createEarlyAckRegistry() {
  return [];
}

// Reprise des champs posés sur le descripteur brut APRÈS coup par
// callRemoteTool (error, autorisation) et par onEnrichLastAck (args, result…).
// Whitelist unique copyAckFields, jamais une copie champ par champ.
function applyEarlyAckError(registry) {
  for (const { ack, entry, node } of registry) {
    // Point de retrait INCONDITIONNEL du drapeau d'attente : ce vidage de
    // registre a lieu en fin de tour quoi qu'il soit arrivé à l'appel. Un ack
    // dont la réponse n'est jamais revenue (abort, transport en échec) n'a pas
    // vu `enrichLastEarlyAck` et resterait « en attente » indéfiniment.
    settleEarlyAckPending(entry, node);
    if (ack.error && !entry.error) {
      entry.error = true;
      copyAckFields(ack, entry);
      if (node) {
        node.classList.add('ack-error');
        const lbl = node.querySelector('.ack-label');
        if (lbl) {
          lbl.textContent = '';
          ACK_KINDS.mcp_call.renderLabel(entry, lbl);
          refreshAckTail(lbl, entry);
        }
        refreshAckAuthorizationAffordance(node, entry);
      }
    }
  }
  registry.length = 0;
}

// Enrichissement de l'ack MCP le plus récent du registre. Mute la donnée
// TOUJOURS ; rafraîchit l'affordance de loupe si le nœud existe (l'ack a été
// peint avant le round-trip, donc sans args/result, donc sans loupe).
function enrichLastEarlyAck(registry, fields) {
  const last = registry[registry.length - 1];
  if (!last) return false;
  Object.assign(last.entry, fields);
  settleEarlyAckPending(last.entry, last.node);
  return true;
}

// Marque une entrée d'ack « appel parti, réponse pas encore là », et fait
// apparaître la loupe TOUT DE SUITE — c'est-à-dire pendant le round-trip, le
// seul moment où l'on gagne quelque chose à voir ce qui a été envoyé.
//
// Le drapeau est VOLATIL : hors ACK_COPY_FIELDS, donc jamais persisté (la
// whitelist de `copyAckFields` le filtre à la projection). Un ack relu au
// reload n'est jamais en vol ; le persister ferait rouvrir un drawer en attente
// d'une réponse qui n'arrivera plus.
//
// Sur l'ENTRÉE, pas sur le descripteur brut `ack` : c'est l'entrée que le
// thread porte, que le drawer affiche et que la closure de la loupe capture.
// Le nœud peut être null (génération détachée) — la donnée est marquée quand
// même, et le rendu à l'attache lira le prédicat à jour, exactement comme pour
// l'affordance de loupe elle-même.
// `args` sont les arguments ORIGINAUX du tool_call, passés par api.js dès
// l'émission : sans eux l'inspection d'un appel en vol ne montrerait que son
// nom, alors que ce qu'on veut voir pendant qu'un outil lent travaille est
// précisément CE QU'ON LUI A DEMANDÉ. Ils sont identiques à ceux que
// `onEnrichLastAck` posera à la réponse — même objet, donc rien ne change sous
// les yeux de l'utilisateur.
function markEarlyAckPending(entry, node, args) {
  if (!entry) return;
  entry.pending = true;
  // `!= null` et non `if (args)` : un appel sans argument rend `{}`, qui est
  // falsy-adjacent en apparence mais parfaitement légitime — l'inspecteur sait
  // déjà afficher « Aucun argument ».
  if (args != null && entry.args == null) entry.args = args;
  refreshAckInspectAffordance(node, entry);
  // Libellé qui dépend de l'attente (`relabelOnSettle` : écriture de la
  // bibliothèque sous carte, AZ-2) : peint avant ce drapeau, il disait déjà
  // « Fichier modifié » pendant la question. Refait ici (sans effet pour les
  // autres genres), la queue avec lui ; sinon la queue seule.
  if (node && typeof refreshAckLabel === 'function') refreshAckLabel(node, entry);
  // Même différé pour le lien de page : il dépend de ces mêmes `args`.
  refreshAckTail(node, entry);
  // Et pour l'étape de la suite d'appels : `group`, `args` décident du tour.
  refreshAckGroupGoals(node);
}

// Retire le drapeau d'attente et remet l'affichage d'accord avec la donnée.
// Appelée à la réponse (enrichissement) ET à toute fin de tour (onToolAcks) :
// une réponse peut ne JAMAIS arriver — abort, erreur de transport, génération
// interrompue — et un drapeau posé sans point de retrait inconditionnel
// laisserait l'ack « en attente » à l'écran pour toujours.
//
// `refreshAckInspectAffordance` reste appelée après le retrait : l'entrée
// enrichie porte alors `args`/`result`, donc le prédicat répond vrai par son
// contenu et la loupe posée à l'émission garde sa raison d'être. Dans le cas
// d'un abort sans aucun champ, elle ne repose rien (idempotente) — le bouton
// déjà là ouvrirait un drawer disant « aucun résultat enregistré », ce qui est
// alors la vérité.
function settleEarlyAckPending(entry, node) {
  if (!entry) return;
  delete entry.pending;
  // Libellé qui dépend de la réponse (question à l'utilisateur, AZ-0) : refait
  // avant la queue, que refreshAckLabel repose elle-même.
  refreshAckLabel(node, entry);
  refreshAckInspectAffordance(node, entry);
  // `webMeta` (favicon) n'arrive qu'avec la réponse.
  refreshAckTail(node, entry);
  // `group` non plus : il décide à quel tour l'appel appartient (ackGoalSegments).
  refreshAckGroupGoals(node);
  // Le drawer peut être ouvert SUR cette entrée : sans ce rafraîchissement il
  // resterait sur « réponse en attente » alors que la réponse est arrivée.
  refreshToolInspectorIfOpen(entry);
}

// Pousse un message déjà construit dans le fil et le peint. Trois `kind`, qui
// se distinguent par ce qu'ils laissent dans `gen.wrap` :
//  - 'assistant' : finalise la bulle vive et en OUVRE UNE NEUVE — le travail
//    continue (frontière de tour d'outils) ;
//  - 'user' : insère une bulle utilisateur (interjection dans un fil d'agent,
//    résultat d'agent réinjecté chez le parent) puis rouvre une bulle
//    assistant, même raison ;
//  - 'final' : finalise SANS rouvrir — la génération se termine, et une bulle
//    vive de plus resterait à l'écran en attente de rien.
// Les deux premiers laissent donc toujours `gen.wrap` sur une bulle vive, ce
// que le rebranchement et les hooks suivants supposent.
//
// `meta` (fins seulement) : usage et mesures remis par la boucle, posés sur le
// message avant sa peinture.
function pushGenMessage(gen, msg, kind, meta) {
  gen.thread.push(msg);
  if (meta) noteResponseMeasures(gen, msg, meta);
  if (!genOwnsScreen(gen)) return;
  if (kind === 'user') {
    // `msg.agentResult` transmis par COHÉRENCE de signature avec l'autre point
    // d'écriture live (le drain d'écran de dispatchSend), pas parce que le cas
    // se produit : la seule entrée qui en porte un est un résultat d'agent, et
    // il est toujours destiné à une RACINE — un agent ne peut pas être parent
    // d'un agent (borne de profondeur, handler agent__spawn). La branche
    // 'user' d'ici ne sert donc aujourd'hui qu'aux interjections d'un fil
    // d'agent, qui n'ont pas d'`agentResult`. Omettre l'argument marcherait,
    // mais rouvrirait le défaut au premier assouplissement de cette borne.
    appendUserMessage(msg.content, msg.ts, undefined, msg.agentResult);
  } else {
    finalizeAssistant(gen.wrap, msg.content, msg.truncated, msg.metrics);
    revealMsgTimestamp(gen.wrap, msg.ts);
    if (msg.reasoning && msg.reasoning.trim()) flushReasoning(gen.wrap, msg.reasoning);
  }
  gen.wrap = (kind === 'final') ? null : startAssistantMessage(gen.model, gen.serverName);
  scrollBottomCapped(gen.convId);
}

// Nettoyage d'écran en fin de génération sans écran nominale. Sur une sortie
// SANS onFinal (abort utilisateur, borne de tours épuisée, parent supprimé),
// aucun pushGenMessage 'final' n'a fermé la bulle vive : elle resterait à
// l'écran avec son patienteur en train de tourner pour un travail terminé.
// À appeler dans le finally des boucles sans moitié écran (agents.js) — les
// hooks de dispatchSend, eux, finalisent par leurs propres chemins.
function clearGenLiveBubble(gen) {
  if (!gen || !genOwnsScreen(gen) || !gen.wrap) return;
  stopWaiter();
  cancelStreamRender();
  cancelReasoningRender();
  // Bulle jamais alimentée (aucun texte, aucun ack) : la retirer plutôt que de
  // laisser une coquille vide. Sinon on la garde — elle porte les acks du tour
  // interrompu, qui sont dans le fil et doivent rester visibles.
  const body = gen.wrap.querySelector('.body');
  const empty = (!body || !body.textContent.trim()) && !gen.wrap.querySelector('.tool-ack');
  if (empty && gen.wrap.parentNode) gen.wrap.remove();
  else if (body) {
    const caret = body.querySelector('.cursor-blink');
    if (caret) caret.remove();
  }
  gen.wrap = null;
}

function registerGeneration(gen) {
  _activeGenerations.set(gen.convId, gen);
  startGenerationRelay(gen.convId);
  // Les deux surfaces à rafraîchir (lot T-2) : la liste de gauche (badge de
  // conversation) et le sélecteur d'espaces + hamburger (agrégats).
  renderConvList();
  syncSpaceUI();
  // Troisième surface : le bouton « régénérer » du fil AFFICHÉ, masqué tant
  // qu'un agent du parent travaille (syncLastAssistantActions, ui.js). Le
  // spawn d'un agent ne passe par aucun des points d'appel existants de cette
  // synchro (renderThread, finalizeAssistant, setSending) : sans ce rappel, le
  // bouton resterait offert jusqu'au prochain rendu du fil, c'est-à-dire
  // précisément pendant la fenêtre qu'on veut fermer.
  syncLastAssistantActions();
  // « défaire » des écritures `local` du fil affiché : grisé pendant que sa
  // conversation génère (mcp-local-restore.js).
  if (typeof syncLocalRestoreUI === 'function') syncLocalRestoreUI();
  // Quatrième surface (lot AE, étape 8) : le verrou de la conversation
  // AFFICHÉE. Une compaction locale doit verrouiller SON onglet — les trois
  // rappels ci-dessus ne le font pas, et `setSending` (qui borde une
  // génération ordinaire) n'est jamais appelé par ce geste. Posé ici plutôt
  // que dans le geste : le cycle de vie du registre est le seul endroit qui
  // voie les deux bornes, et `applyReadonlyState` reste le point de décision
  // unique.
  //
  // Conditionné au kind, et pas seulement parce que l'appel serait un no-op
  // pour un stream : `applyReadonlyState` touche l'UI (`setConvReadonly`,
  // `renderInterjectionRail`), là où le reste de `registerGeneration` ne le
  // fait qu'à travers des synchros que le harnais QuickJS fournit. L'appeler
  // inconditionnellement rendait `agent__spawn` dépendant de l'UI et faisait
  // tomber huit tests d'agents — une génération d'agent passe par ici.
  if (isHistoryRewriteKind(gen.kind)) { applyReadonlyState(); syncCompactionActivitySurface(); }
}

function unregisterGeneration(gen) {
  // Ne retirer que SI c'est bien cette génération : une conversation supprimée
  // puis recréée, ou un enchaînement rapide, ne doit pas faire sauter la
  // génération d'une autre.
  if (_activeGenerations.get(gen.convId) === gen) _activeGenerations.delete(gen.convId);
  stopGenerationRelay(gen.convId);
  // « Non lu » (lot T-2) : la génération se termine alors que l'utilisateur
  // regarde AILLEURS. Évalué APRÈS le retrait du registre, pour que
  // convBadgeState bascule bien sur 'unread' et pas sur un 'working' résiduel.
  //
  // RESTREINT AUX RACINES. Une génération d'AGENT n'est par construction jamais
  // à l'écran (les agents sont exclus de la sidebar, le spawn n'y bascule pas) :
  // sans ce filtre, chaque agent qui finit se marquait non lu, et RIEN ne
  // pouvait plus l'effacer — markConvRead n'a qu'un point d'appel,
  // openConversation, et ouvrir le PARENT ne nettoie rien pour ses enfants. Le
  // marqueur survivait donc à toute la session, invisible de la liste (filtrée
  // sur isRootConversation) mais bien présent dans les agrégats, qui ne le sont
  // pas : pastille allumée sur le hamburger et sur la ligne de l'Espace, sans
  // rien à déplier qui l'explique. C'est le corollaire du dépliage retourné
  // contre lui-même (docs/badges.md), et le bug payé en usage réel le
  // 2026-09-05 (trois agents terminés, tout lu, pastille persistante).
  //
  // Rien n'est perdu par cette restriction : la fin d'un agent RÉVEILLE son
  // parent, qui reprend donc un tour et porte son propre working puis, s'il
  // finit hors écran, son propre unread. C'est déjà la raison pour laquelle
  // `unread` n'est pas étendu au parent (docs/badges.md) — cette ligne se
  // contentait de ne pas en tirer la conséquence côté enfant.
  // Le record doit EXISTER, pas seulement être une racine : `loadConversation`
  // rend null pour une conversation supprimée pendant sa génération, et
  // `isRootConversation(null)` vaut true par construction (une chaîne vide n'est
  // pas un parent). Sans ce test, une conversation détruite laisserait un non-lu
  // que plus aucune ouverture ne peut effacer — le même fantôme sous une autre
  // cause, dans un Set que rien ne purge (même famille que le piège 20).
  //
  // POSSÉDER L'ÉCRAN NE VAUT PAS « VU » (décision du 2026-09-13, qui renverse
  // celle du lot précédent). La fin d'une génération regardée peut très bien
  // laisser du contenu hors de vue : la vue est remontée dans le fil, ou le
  // plafond d'ancrage a arrêté le suivi et la réponse s'est écrite sous le
  // fold. Le bouton « aller tout en bas » brille alors déjà, mais il ne
  // survit pas au premier regard ailleurs, et surtout il ne dit rien tant
  // qu'on ne revient pas sur cette fenêtre. La pastille de sidebar, elle,
  // tient — d'où la pose ici MÊME sur la conversation affichée, dès lors que
  // `hasThreadUnseen` le dit. Le report au départ (`carryThreadUnseenToBadge`)
  // reste, il couvre le non-vu sans génération qui finit ; les deux passent par
  // `markConvUnread`, un seul écrivain, et l'acquittement commun est
  // `ackThreadContentSeen` (atteindre le fond efface les deux porteurs).
  // La question est « la conversation est-elle SOUS LES YEUX ? », pas « cette
  // génération possédait-elle l'écran ? ». Pour un stream les deux coïncident,
  // et `genOwnsScreen` tenait lieu des deux ; pour une compaction non : elle
  // est exemptée de `genOwnsScreen` par construction (elle ne peint rien), donc
  // la lire ici posait un non-lu même quand on regardait la conversation,
  // scrollé au fond, sans rien de non vu. La pastille ne s'effaçait alors qu'en
  // partant puis revenant. Le test est donc l'écran lui-même ; `hasThreadUnseen`
  // garde son rôle de second motif quand l'écran est bien là.
  //
  // « Sous les yeux » exige aussi que la fenêtre ait le FOCUS (2026-10-10, avec
  // la pastille d'icône d'appli) : une fin de génération pendant qu'on est dans
  // une autre application n'a été vue par personne, même suivie jusqu'au fond
  // par l'autoscroll. Le retour efface ce non-lu si la vue montre déjà le bas
  // (`ackDisplayedConvOnReturn`) ; s'il reste du non-vu, il tient jusqu'au fond.
  const genConv = loadConversation(gen.convId);
  const onScreen = gen.convId === currentConvId && windowHasFocus();
  if ((!onScreen || hasThreadUnseen(gen.convId)) && genConv && isRootConversation(genConv)) {
    markConvUnread(gen.convId);
  }
  renderConvList();
  syncSpaceUI();
  // Symétrique du rappel de registerGeneration : le bouton « régénérer » doit
  // REVENIR quand le dernier agent du parent a fini. Poser la garde sans ce
  // retour la rendrait permanente pour la session — le prédicat serait juste,
  // et l'affordance perdue.
  syncLastAssistantActions();
  // Symétrique aussi : « défaire » redevient offert, et les écritures de ce
  // tour, peintes avant leur résultat, reçoivent le leur.
  if (typeof syncLocalRestoreUI === 'function') syncLocalRestoreUI();
  // Symétrique du verrou local posé par registerGeneration (étape 8) : sans
  // cette levée, l'onglet qui vient de compacter resterait en lecture seule
  // jusqu'au prochain recalcul fortuit — et le geste, qui n'a pas d'autre
  // surface, laisserait la conversation morte sous les yeux de qui l'a lancé.
  // Conditionné au kind pour la même raison qu'à la pose : cette fonction
  // touche l'UI, et une génération d'agent passe aussi par ici.
  if (isHistoryRewriteKind(gen.kind)) { applyReadonlyState(); syncCompactionActivitySurface(); }
  // Actions de synchro multi-onglets différées (lot J, réception) : rejouées quand
  // PLUS AUCUNE génération ne tourne. Le drain vivait dans setSending(false)
  // avant T-1a ; il ne pouvait plus y rester, `sending` ne parlant que de
  // l'écran (un simple changement de conversation le fait basculer alors qu'une
  // génération mute encore son thread). La condition est bien « aucune
  // génération », pas « pas celle-ci » : une action différée relit le storage.
  if (!_activeGenerations.size) drainPendingSync();
  // Même condition pour les reconnexions qu'une acceptation de mot de passe
  // volatil a dû différer (mcp-secrets.js) : elles retirent les outils du
  // serveur pendant leur aller-retour.
  if (!_activeGenerations.size && typeof flushVolatileSecretReconnects === 'function') flushVolatileSecretReconnects();
}

// LE prédicat de génération en vol. Un seul, jamais réécrit localement (même
// discipline que spaceConvIds, piège 18) : tous les call-sites qui demandent
// « cette conv est-elle occupée ? » passent par ici.
function generationFor(convId) {
  return convId == null ? null : (_activeGenerations.get(convId) || null);
}

function isGenerating(convId) {
  return !!generationFor(convId);
}

// EXEMPTION 2 (lot AE, étape 8) : filtre du registre par NATURE d'entrée.
//
// Ce n'est PAS un second prédicat de possession d'écran — `genOwnsScreen` reste
// seul à répondre à cette question-là. Celui-ci répond à une autre, qui est une
// question de DONNÉES : « cette conversation a-t-elle un thread de travail en
// avance sur le storage, sur lequel il faut rebrancher l'affichage ? ». Une
// génération de stream, oui : son tour courant n'est persisté qu'à onFinal. Une
// compaction, non : elle mute `currentThread` EN PLACE, donc l'écran est déjà
// sur les bonnes données et il n'y a rien à rebrancher.
//
// Trois appelants, tous des points de rebranchement d'écran :
// `rerenderCurrentThread`, `openConversation`, `resetToEmpty`/`detach`. Les
// consommateurs qui posent la question « cette conv est-elle occupée ? »
// (gardes AE-7, badges, agents) continuent d'appeler `generationFor` /
// `isGenerating` sans filtre — c'est tout l'intérêt de faire entrer la
// compaction au registre.
function streamGenerationFor(convId) {
  const gen = generationFor(convId);
  return gen && gen.kind === 'stream' ? gen : null;
}

// Pendant du précédent, côté réécriture d'historique. Un seul prédicat pour
// cette question aussi : les surfaces qui doivent distinguer les occupations
// (verrou local, statut de la ligne d'inventaire, motif de refus) passent par
// ici, jamais par un `generationFor(id).kind` relu sur place. Remplace
// `isCompacting` depuis que l'évacuation entre elle aussi au registre.
//
// Ne remplace PAS `isGenerating` : les consommateurs qui demandent « cette
// conv est-elle occupée ? » (gardes AE-7, badges, bornes d'agents) doivent
// continuer de répondre vrai pour ces gestes — c'est la raison même de leur
// entrée au registre.
// Les kinds de RÉÉCRITURE D'HISTORIQUE : des gestes qui occupent la
// conversation au registre sans stream ni bulle — la compaction, et depuis la
// revue du 2026-09-22 l'évacuation des résultats d'outils, qui n'y entrait pas
// (ni verrou local, ni relais aux onglets voisins, et un abandon silencieux sur
// navigation que l'étape 8 avait corrigé chez sa voisine seulement).
//
// Liste EXPLICITE et non `!== 'stream'`, pour la raison qu'`abortStream` donne :
// une entrée sans `kind` doit tomber du côté du stream, que les exemptions
// n'écartent pas. Les sites qui traitent les deux gestes pareil (verrou local,
// surfaces d'annonce, abort) passent par ici ; ceux qui doivent les distinguer
// (libellés, motif de refus) lisent `historyRewriteKind`.
function isHistoryRewriteKind(kind) {
  return kind === 'compaction' || kind === 'evacuation';
}

// Le kind de réécriture d'historique en vol sur cette conversation, ou null.
function historyRewriteKind(convId) {
  const gen = generationFor(convId);
  return gen && isHistoryRewriteKind(gen.kind) ? gen.kind : null;
}

// Y a-t-il une compaction en vol dont la conversation n'est PAS affichée ?
// Cette question-là n'a qu'un client : l'arbitrage entre les deux surfaces qui
// annoncent le geste (cf. ci-dessous). Elle balaie le registre plutôt que
// d'interroger `currentConvId` seul — la compaction peut avoir été lancée
// depuis une conversation qu'on a quittée, c'est même le cas nominal.
function hasOffscreenCompaction() {
  for (const gen of _activeGenerations.values()) {
    if (isHistoryRewriteKind(gen.kind) && gen.convId !== currentConvId) return true;
  }
  return false;
}

// Arbitrage entre les DEUX surfaces qui annoncent une compaction (lot AE,
// étape 8 — signalé par Julien le 2026-09-22) : l'indicateur d'activité de
// fond (`.bg-activity`, anonyme et global) et la pilule d'activité de la
// topbar (qui NOMME la conversation et permet d'y revenir d'un clic).
//
// Chacune parle exactement là où l'autre se tait :
//  - on REGARDE la conversation qui compacte → la pilule se tait
//    (`resolveAgentCount` : une pastille n'annonce que ce qu'on ne voit pas),
//    donc l'indicateur de fond est la seule surface, et il reste ;
//  - on a NAVIGUÉ ailleurs → la pilule prend le relais et dit mieux, donc
//    l'indicateur s'efface.
//
// Appelé aux mêmes points que `applyReadonlyState` (les deux chemins de
// navigation) mais écrit à côté de lui, pas dedans : le verrou et cet
// arbitrage sont deux décisions distinctes, et les fondre ferait une fonction
// qui répond à deux questions.
function syncCompactionActivitySurface() {
  setBgActivitySuppressed(hasOffscreenCompaction());   // ui.js
}

// Stop déjà demandé sur CETTE conversation, pas encore honoré (tour d'outils
// en vol). Distinct de isGenerating : sert à bloquer les clics répétés sur le
// bouton composer pendant l'attente (cf. abortStream).
function isStopRequested(convId) {
  const gen = generationFor(convId);
  return !!gen && gen.stopRequested;
}

// ── Badges d'activité (lot T-2) ─────────────────────────────────────────────
// « Non lu » = une génération s'est terminée pendant que l'utilisateur
// regardait AILLEURS, et il n'est pas revenu depuis.
//
// PERSISTÉ depuis le 2026-09-27 (`miaou-unread`, storage.js), à la demande de
// Julien : il était volatile au lot T-2, au motif qu'une génération ne survit
// pas au reload et que son « non lu » n'avait pas à lui survivre non plus. Le
// motif confondait la génération et son RÉSULTAT — la réponse, elle, est
// persistée, et le reload ne l'a pas fait lire. Même raisonnement pour les
// onglets : l'état de lecture est celui de l'utilisateur, pas d'un onglet.
//
// Ce Set est le MIROIR du stockage, lu par `convBadgeState` à chaque ligne
// rendue (d'où un miroir plutôt qu'un JSON.parse par appel). Muté EN PLACE,
// jamais réaffecté : les tests QuickJS le manipulent directement. Il n'est
// jamais la source d'une écriture — cf. `markConvUnread`.
const _unreadConvs = new Set();

// Recopie l'état persisté dans le miroir. Appelé au démarrage, après chaque
// écriture locale, et à la réception d'un `unread-updated` d'un pair.
function refreshUnreadConvs(ids) {
  _unreadConvs.clear();
  for (const id of (ids || loadUnreadConvIds())) _unreadConvs.add(id);
}

// Démarrage : charge l'état persisté, élagué des conversations disparues ou
// qui ne sont pas des racines (même garde qu'aux deux producteurs). N'écrit
// que si l'élagage a retiré quelque chose. Appelé avant le branchement du
// canal : l'écriture éventuelle n'est pas diffusée, et n'a pas à l'être (un
// pair élaguera à son propre démarrage, et un id mort n'allume rien — les
// agrégats ne balaient que les conversations existantes).
function loadUnreadConvsOnInit() {
  const stored = loadUnreadConvIds();
  const kept = pruneUnreadConvIds(stored, listAllConversations());
  if (kept.length !== stored.length) saveUnreadConvIds(kept);
  refreshUnreadConvs(kept);
}

// Marquage à la FIN d'une génération, si la conversation n'était pas à l'écran
// — ou si elle y était mais que la fin s'est écrite hors de vue
// (`hasThreadUnseen`, 2026-09-13). « Regarder la conversation » ne veut pas dire
// « avoir vu la réponse » : le plafond d'ancrage arrête le suivi dès qu'elle
// dépasse l'écran. La condition elle-même vit chez l'appelant
// (`unregisterGeneration`) — cette fonction est le seul ÉCRIVAIN du Set, pas
// l'arbitre.
//
// Lecture-modification-écriture sur le STOCKAGE, pas sur le miroir : un pair a
// pu marquer ou effacer une autre conversation depuis la dernière recopie, et
// écrire le miroir tel quel annulerait son geste. N'écrit (donc ne diffuse)
// que si l'état change.
function markConvUnread(convId) {
  if (convId == null) return;
  const ids = loadUnreadConvIds();
  if (ids.indexOf(convId) === -1) {
    ids.push(convId);
    saveUnreadConvIds(ids);
  }
  refreshUnreadConvs(ids);
}

// L'ouverture de la conversation SUFFIT à marquer comme lu. Pas de
// sémantique par message ni de « bas du fil atteint » — MIAOU n'en a nulle part
// ailleurs, en introduire une ici serait disproportionné. Rend vrai si un
// non-lu a effectivement été retiré (les appelants ne repeignent qu'alors).
// Même lecture-modification-écriture que `markConvUnread`, et pour la même
// raison.
function markConvRead(convId) {
  if (convId == null) return false;
  const ids = loadUnreadConvIds();
  const at = ids.indexOf(convId);
  const had = at !== -1 || _unreadConvs.has(convId);
  if (at !== -1) {
    ids.splice(at, 1);
    saveUnreadConvIds(ids);
  }
  refreshUnreadConvs(ids);
  return had;
}

// La fenêtre a-t-elle le focus ? `document.hidden` ne suffit pas : il ne voit
// que l'onglet changé ou la fenêtre réduite, pas une fenêtre recouverte par une
// autre application. Sans `hasFocus` (harnais de test), on suppose le focus —
// c'est le comportement d'avant.
function windowHasFocus() {
  return typeof document === 'undefined' || typeof document.hasFocus !== 'function'
    || document.hasFocus();
}

// Retour dans la fenêtre : la conversation affichée, marquée non lue pendant
// l'absence (`unregisterGeneration`), redevient lue si la vue en montre déjà la
// fin — autoscroll resté actif. Si le plafond d'ancrage a arrêté le suivi,
// `hasThreadUnseen` est vrai et le non-lu tient jusqu'à ce qu'on atteigne le
// fond (`ackThreadContentSeen`). Appelé sur `focus` ET `visibilitychange` : le
// recouvrement est sans effet, `markConvRead` n'écrit que s'il y a à retirer.
function ackDisplayedConvOnReturn() {
  if (currentConvId == null || hasThreadUnseen(currentConvId)) return;
  if (markConvRead(currentConvId)) { renderConvList(); syncSpaceUI(); }
}

// LE prédicat d'état de badge d'une conversation. Un seul, jamais réécrit
// localement (même discipline que spaceConvIds, piège 18) : liste de gauche,
// agrégation par Espace et agrégation hamburger en dérivent toutes.
// L'ordre compte : une conversation qui a du non-lu ET qui regénère affiche
// 'working' — l'activité en cours est l'information la plus fraîche.
// Depuis le lot X-1, `working` couvre AUSSI « au moins un de mes agents
// travaille » : une conversation parente qui ne génère pas elle-même mais dont
// un enfant tourne EST en train de travailler du point de vue de l'utilisateur.
// Le fait que le calcul se passe dans une sous-conversation est un détail
// d'implémentation qu'il n'a pas à connaître — et les agents n'ayant AUCUNE
// surface propre (exclus de la sidebar), sans cette extension lancer un agent
// rendrait la conversation parente totalement muette.
// `hasWorkingAgent` vit dans agents.js : jamais un balayage de
// _activeGenerations réécrit ici.
// `convs` optionnel : propagé jusqu'à hasWorkingAgent pour que les agrégats,
// qui balaient déjà toutes les conversations, ne relisent pas la liste à chaque
// ligne (le balayage deviendrait quadratique).
// État d'une génération du registre, pour les boucles d'agrégation qui le
// lisent sans passer par `convBadgeState` : `working`, sauf question d'un
// serveur MCP en attente (même prédicat que `convBadgeState`).
function generationBadgeState(gen) {
  return (typeof mcpQuestionPendingFor === 'function' && mcpQuestionPendingFor(gen.convId)) ? 'asking' : 'working';
}

function convBadgeState(convId, convs) {
  // Une question d'un serveur MCP attend l'utilisateur (lot AY) : l'emporte sur
  // `working`, qu'elle suspend — c'est la seule des trois qui demande un geste.
  if (typeof mcpQuestionPendingFor === 'function' && mcpQuestionPendingFor(convId)) return 'asking';
  if (isGenerating(convId) || hasWorkingAgent(convId, convs)) return 'working';
  return _unreadConvs.has(convId) ? 'unread' : null;
}

// Agrégation par Espace — LECTURE CROSS-SPACE ASSUMÉE (deuxième exception
// sanctionnée au piège 18, cf. CLAUDE.md et docs/spaces.md). Portée strictement
// bornée : on expose l'EXISTENCE d'une activité et le NOM de l'Espace, jamais
// un titre de conversation ni un contenu. Un Espace reste hermétique quant à ce
// qu'il contient ; on ne divulgue que le fait qu'il travaille.
//
// La source de l'appartenance est `gen.spaceId` (figé au démarrage de la
// génération, T-1) pour le working, et le spaceId de la conversation pour
// l'unread — jamais un filtre `c.spaceId === x` réécrit localement.
// ALIGNEMENT (lot X-1, étape 7) — décision explicite, pas subie.
// Jusqu'au lot X, les deux agrégats itéraient `_activeGenerations` DIRECTEMENT
// et ne passaient jamais par `convBadgeState`, alors que le commentaire de
// celui-ci affirmait que « liste de gauche, agrégation par Espace et agrégation
// hamburger en dérivent toutes » : vrai au sens de la SÉMANTIQUE, faux au sens
// de l'APPEL. Un commentaire qui affirme un invariant tient lieu de
// vérification et empêche de la faire (project_comment_asserting_invariant_ages_like_test).
//
// Ils dérivent désormais RÉELLEMENT de `convBadgeState`, et le commentaire est
// devenu vrai. Deux raisons de trancher pour l'alignement plutôt que pour
// « nommer l'écart » :
//  1. Le coût, mesuré et non supposé : les deux agrégats appelaient DÉJÀ
//     `listAllConversations()` pour la branche `unread`. Balayer les mêmes
//     conversations pour le `working` ne change pas l'ordre de grandeur — la
//     raison qui aurait justifié l'écart (« itérer le registre est moins cher »)
//     ne tient pas.
//  2. Sans alignement, le working d'un PARENT à enfant actif serait invisible
//     des deux agrégats. Le résultat aurait été fortuitement correct — l'enfant
//     étant lui-même une entrée du registre, dans le même Espace que son parent
//     (X-a) — mais pour une raison qui n'est pas la bonne, et un jour où la
//     règle X-a bougerait, l'écart deviendrait un bug silencieux.
//
// La source de l'appartenance reste `gen.spaceId` pour une génération en vol
// (figé au démarrage, T-1) ; pour un parent sans génération propre dont l'enfant
// travaille, c'est le spaceId du RECORD — ils coïncident par X-a.
//
// FILTRE DE RACINE sur la boucle des CONVERSATIONS, jamais sur celle du
// registre : un agrégat ne doit rien remonter qu'aucune surface de détail ne
// puisse expliquer. La liste de gauche est filtrée sur `isRootConversation`
// (renderConvList) ; un agent qui y entrerait par l'agrégat produirait une
// pastille que le dépliage ne justifie pas — exactement le bug du 2026-09-05.
// C'est la deuxième garde du même défaut, l'autre étant à la source
// (unregisterGeneration ne marque plus un agent non lu) : celle-ci tient même
// si un futur chemin réintroduisait un non-lu d'agent.
//
// La boucle du REGISTRE, elle, n'est PAS filtrée, et c'est essentiel : un agent
// EN VOL doit allumer l'agrégat. Son parent le porte déjà via
// `hasWorkingAgent`, mais s'appuyer là-dessus rendrait l'agrégat correct pour
// une raison indirecte — et faux le jour où un agent n'aurait plus de parent
// visible. Le `working` reste donc adressé par la génération, l'`unread` par la
// conversation : deux questions, deux sources, la ligne de partage passe ici.
function spaceBadgeState(spaceId) {
  const states = [];
  const seen = new Set();
  for (const gen of _activeGenerations.values()) {
    if (gen.spaceId === spaceId) { states.push(generationBadgeState(gen)); seen.add(gen.convId); }
  }
  const convs = listAllConversations();
  const inSpace = spaceConvIds(spaceId, convs);   // piège 18 : LE prédicat, jamais c.spaceId relu ici
  for (const c of convs) {
    if (!inSpace.has(c.id) || seen.has(c.id)) continue;
    if (!isRootConversation(c)) continue;
    const st = convBadgeState(c.id, convs);
    if (st) states.push(st);
  }
  return resolveActivityBadge(states);
}

// Agrégat de TOUS les Espaces sauf ceux exclus. Deux appelants, deux portées :
//  - sélecteur d'espaces REPLIÉ → exclut l'Espace actif : il répond « y a-t-il
//    de l'activité AILLEURS ? » (le détail par Espace se lit au dépliage).
//  - hamburger → n'exclut aucun ESPACE : sidebar repliée, l'utilisateur ne voit
//    ni la liste des conversations ni le sélecteur, c'est le SEUL indicateur
//    disponible. Le restreindre à l'ailleurs laisserait muette une conversation
//    active de l'Espace courant, précisément celle qu'il ne peut pas voir.
//    Il exclut en revanche la conversation AFFICHÉE (cf. `excludeConvId`).
// Aligné sur convBadgeState comme spaceBadgeState (lot X-1, étape 7) : même
// décision, même motif — cf. le commentaire ci-dessus. Même ligne de partage
// aussi pour le filtre de racine : sur la boucle des conversations, jamais sur
// celle du registre (motif détaillé au-dessus de spaceBadgeState).
//
// `excludeConvId` — même famille de règle que `resolveAgentCount` (utils.js) :
// une pastille n'annonce que ce qu'on ne voit PAS. Le hamburger dit « il y a
// quelque chose à voir là-dedans » ; la conversation affichée n'est justement
// pas « là-dedans » — elle est sous les yeux, son activité étant déjà portée
// par le composer en mode stop et par la bulle qui se remplit. Ce qui est
// exclu, c'est le SOUS-ARBRE de cette conversation, pas la seule racine : le
// travail d'un de ses agents est annoncé par la pilule « n agents » de la
// topbar, visible sidebar repliée elle aussi (et `resolveAgentCount` ne la tait
// que lorsque l'unique chose à annoncer est la génération regardée).
// L'exclusion PEUT désormais masquer un `unread` de la conversation affichée,
// depuis que `unregisterGeneration` en pose un sur une génération qui possède
// l'écran mais dont la fin est hors de vue (2026-09-13). C'est assumé, et c'est
// la même règle qu'au-dessus : le hamburger n'annonce que ce qu'on ne voit pas,
// or ce non-lu-là concerne la conversation SOUS LES YEUX — il est annoncé par
// le bouton « aller tout en bas » qui brille dans le fil, et par la pastille de
// sidebar dès qu'on la déplie. Étendre le hamburger à ce cas ferait pastiller
// « il y a quelque chose ailleurs » pour du contenu à un scroll de la vue.
function aggregateBadgeState(excludeSpaceId, excludeConvId) {
  const states = [];
  const seen = new Set();
  // Sous-arbre exclu : la conversation affichée ET ses agents. Calculé une
  // fois, jamais un test `c.parentConvId === x` réécrit dans les boucles.
  const hidden = new Set();
  if (excludeConvId != null) {
    hidden.add(excludeConvId);
    for (const c of agentChildrenOf(excludeConvId, listAllConversations())) hidden.add(c.id);
  }
  for (const gen of _activeGenerations.values()) {
    if (excludeSpaceId != null && gen.spaceId === excludeSpaceId) continue;
    if (hidden.has(gen.convId)) continue;
    states.push(generationBadgeState(gen));
    seen.add(gen.convId);
  }
  const convs = listAllConversations();
  const excluded = excludeSpaceId != null ? spaceConvIds(excludeSpaceId, convs) : null;
  for (const c of convs) {
    if (excluded && excluded.has(c.id)) continue;
    if (seen.has(c.id) || hidden.has(c.id)) continue;
    if (!isRootConversation(c)) continue;
    const st = convBadgeState(c.id, convs);
    if (st) states.push(st);
  }
  return resolveActivityBadge(states);
}

// ── Rebranchement / débranchement de l'écran (lot T-1b) ─────────────────────
// Le fil d'une génération en vol se termine par les acks du tour courant SANS
// l'assistant qui les clôt (il n'existe qu'à onFinal). renderThread les rendrait
// donc en blocs autonomes (sa branche « acks orphelins »), c'est-à-dire nus,
// hors bulle — divergence live/reload. On sépare donc le fil en deux :
// tout ce qui précède la queue d'acks part au rendu normal, la queue est
// replacée dans la bulle vive. Pur, testable QuickJS.
function splitTrailingAcks(thread) {
  const t = thread || [];
  let i = t.length;
  while (i > 0 && isAckRole(t[i - 1].role)) i--;
  return { body: t.slice(0, i), trailingAcks: t.slice(i) };
}

// Re-rendu du fil AFFICHÉ, conscient d'une génération en vol (lot T-1b). Tout
// appelant qui reconstruit `#thread` de fond en comble (bascule de coloration,
// réglages, édition/troncature de message) DOIT passer par ici : un
// renderThread(currentThread) nu détruirait la bulle vive et laisserait
// gen.wrap pointer sur un nœud orphelin — le stream continuerait d'écrire dans
// le vide jusqu'à la fin du tour, sans erreur visible.
function rerenderCurrentThread() {
  // `streamGenerationFor` et non `generationFor` : une compaction en vol est
  // bien au registre, mais elle n'a pas de thread de travail à rebrancher — la
  // rebrancher ouvrirait une bulle assistant vive vide au bas du fil. Et ce
  // chemin est emprunté PAR la compaction elle-même, qui appelle
  // `rerenderCurrentThread` après avoir poussé sa frontière.
  const gen = streamGenerationFor(currentConvId);
  if (gen) attachGenerationToScreen(gen);
  else renderThread(currentThread);
}

// Rebranche l'affichage sur une génération en vol. Appelé par openConversation
// quand la conversation ouverte génère.
//
// Le rendu de l'historique déjà produit passe par renderThread — LE MÊME CHEMIN
// QUE LE RELOAD, jamais une reconstruction dédiée : c'est l'invariant live=reload
// du lot Q qui paie ici (la piste « chemin de rendu spécial » avait produit le
// .ack-shell et une divergence à rustiner).
function attachGenerationToScreen(gen) {
  if (!gen) return;
  const split = splitTrailingAcks(gen.thread);
  renderThread(split.body);
  // Bulle vive pour la suite : elle héberge les acks du tour courant puis
  // recevra le stream. Même geste qu'au démarrage d'un échange.
  const wrap = startAssistantMessage(gen.model, gen.serverName);
  gen.wrap = wrap;
  for (const a of split.trailingAcks) placeToolAck(wrap, a, false);
  // Restitution de l'état courant du tour. Le patienteur (posé par
  // startAssistantMessage) tient déjà l'état WAITING/TOOLS ; s'il y a du texte
  // partiel, streamInto le remplace (il coupe le patienteur lui-même).
  if (gen.partialReasoning) flushReasoning(wrap, gen.partialReasoning);
  if (gen.partialContent) streamInto(wrap, gen.partialContent);
  if (gen.throttle) paintGenThrottle(gen);   // throttle.js
  // Question d'un serveur MCP posée pendant le tour en cours (lot AY) : sa carte
  // vit hors du fil persisté, elle est repeinte au bas du fil reconstruit.
  if (typeof renderMcpQuestionCard === 'function') renderMcpQuestionCard();
  // Ouvrir une conversation qui génère amène au fond ET lève le plafond : on
  // vient explicitement REGARDER ce travail, l'énoncé n'est plus ce qu'on
  // cherche à garder à l'écran. Le plafond se réarmera au tour suivant
  // (nouvelle bulle user), ou sur un scroll manuel vers le haut.
  releaseScrollCap(gen.convId);
  scrollBottom(true);
}

// Débranche une génération de l'écran (l'utilisateur la quitte). Ne coupe RIEN
// de la génération elle-même : surtout pas d'abort. Le patienteur appartient à
// l'écran (piège 13) et suit la bulle qui disparaît.
function detachGenerationFromScreen(gen) {
  if (!gen) return;
  gen.wrap = null;
  stopWaiter();
  cancelStreamRender();
  cancelReasoningRender();
}

// Persistance d'une génération : même corps que persistCurrent, mais lit
// gen.thread et écrit dans gen.convId — jamais l'état d'écran. C'est LE point
// qui rend une génération détachée inoffensive : sans lui, une génération sur A
// écrirait le thread de A dans la conversation affichée B (corruption franche).
// Une génération ne RACCOURCIT jamais son thread : elle y pousse (acks, tours,
// réponse finale). Les seules troncatures légitimes de l'application — édition
// d'un message user, régénération — passent par `persistCurrent`, jamais par
// ici. Un thread plus court que ce qui est déjà en base signale donc qu'on
// s'apprête à écraser un historique avec un thread construit sur une lecture
// vide, et le seul producteur connu d'une telle lecture est l'étage 2 borné du
// cache (une conversation froide rend `messages: []`).
//
// GARDE DE FOND, pas le correctif : le correctif est de réchauffer avant de
// lire (cf. wakeParentWithPendingAgentResults). Celle-ci existe parce que le
// défaut est SILENCIEUX et DESTRUCTIF — l'historique parti n'est récupérable
// nulle part — et parce que douze call-sites peuvent l'atteindre. Elle refuse
// l'écriture au lieu de la faire à moitié : mieux vaut un tour perdu qu'une
// conversation vidée.
// `had` vient de `conversationMessageCount` (étage 1, PERMANENT), jamais de
// `conv.messages` : sur une conversation froide ce dernier vaut `[]`, si bien
// que la garde aurait été aveugle exactement dans le cas qu'elle vise — le
// thread vide et la base vue vide se seraient dit d'accord. C'est le piège du
// « contrôle vert qui ne prouve rien » sous sa forme prémisse fausse, et il a
// été attrapé par le test de régression, pas par la relecture.
// `null` = conversation inconnue : on ne bloque pas ce qu'on ne sait pas juger.
function generationWouldTruncate(had, threadMessages) {
  if (typeof had !== 'number') return false;
  const now = (threadMessages || []).length;
  return had > 0 && now < had;
}

function persistGeneration(gen) {
  if (!gen || !gen.convId) return;
  const conv = loadConversation(gen.convId);
  if (!conv) return;   // conversation supprimée pendant la génération : ne pas la ressusciter
  // Règle du dernier geste (mcp-local-restore.js) : une écriture du modèle
  // périme le bilan « défait » d'une restauration de même portée. Appliquée au
  // point d'écriture du fil, pour que le record dise ce que l'écran dit.
  if (typeof settleLocalRestores === 'function') settleLocalRestores(gen.thread);
  const projected = projectThreadToMessages(gen.thread);
  if (generationWouldTruncate(conversationMessageCount(gen.convId), projected)) {
    // Trace explicite : ce refus est un symptôme, pas un fonctionnement normal.
    // Sans le log, la garde transformerait une corruption bruyante en perte
    // silencieuse du tour — le même défaut de nature, plus difficile à voir.
    console.error('[miaou] persistGeneration refusé : le thread de la génération (' +
      projected.length + ' messages) est plus court que la conversation ' + gen.convId +
      ' en base (' + conversationMessageCount(gen.convId) + '). Écriture abandonnée pour ne pas détruire l\'historique.');
    toastTruncateRefused(gen.convId);
    return;
  }
  conv.messages = projected;
  if (!conv.timestamp) conv.timestamp = Date.now();
  conv.updatedAt = Date.now();
  // Paire (serveur, modèle) : même règle que la sélection MCP ci-dessous, posée
  // seulement si le record n'en porte pas. L'envoi l'y a déjà écrite
  // (pinScreenTarget) ; recopier le gel écraserait un choix fait pendant la
  // génération.
  if (!conv.model && !conv.serverId) {
    if (gen.convModel) conv.model = gen.convModel;
    if (gen.convServerId) conv.serverId = gen.convServerId;
  }
  if (gen.convReasoningEffort) conv.reasoningEffort = gen.convReasoningEffort; else delete conv.reasoningEffort;
  // Sélection MCP : recopiée sur la conversation UNIQUEMENT si elle n'en porte
  // pas encore (premier enregistrement). Une conversation qui a déjà la sienne
  // ne doit JAMAIS être écrasée par le gel d'une génération — même règle que le
  // sélecteur, seul écrivain autorisé à modifier une sélection existante.
  if (!Array.isArray(conv.mcpDisabled) && Array.isArray(gen.mcpDisabled)) conv.mcpDisabled = gen.mcpDisabled.slice();
  saveConversation(conv);
  // Étiquettes d'étapes (settleStepLabels) : ce qui est posé avant cette
  // écriture y est compris.
  gen.persistedOnce = true;
  gen.stepLabelsDirty = false;
  renderConvList();
}

// Fil de TRAVAIL d'une conversation et l'écriture qui va avec, pour un outil qui
// réécrit le passé (`resource__from_result`) : celui de sa génération, affichée
// ou non ; à défaut le fil d'écran si c'est bien elle qu'on affiche (appel hors
// génération). null sinon : aucun fil vivant à réécrire. À redemander après
// chaque await, jamais à garder.
function workingThreadFor(convId) {
  const gen = generationFor(convId);
  if (gen) return { thread: gen.thread, persist: () => persistGeneration(gen) };
  if (convId === currentConvId) return { thread: currentThread, persist: () => persistCurrent() };
  return null;
}

// ── Résumé sur inactivité ────────────────────────────────────────────────────
// Durée d'inactivité avant déclenchement d'un résumé de la conversation
// courante (si substance). Réarmée par l'activité SUR CETTE CONVERSATION :
// frappe composer, envoi, édition d'un message ou du titre, changement de
// conversation, fin de réponse assistant.
//
// Le réarmement est délibérément ÉTROIT (cf. wireIdleSummaryActivity). Il l'a
// été document-wide jusqu'ici — trois listeners sur `document` — et le timer
// devenait alors inatteignable : il résume `currentConvId`, mais n'importe quel
// clic ailleurs dans l'app (réglages, recherche d'historique, carte MCP, onglet
// de Space, repli d'un ack) le repoussait de 60 s. Une session où l'on travaille
// dans l'UI périphérique avec une conversation ouverte derrière ne produisait
// jamais son résumé. Portée du réarmement = portée de ce qui est résumé.
const IDLE_SUMMARY_MS = 60000;
let _idleSummaryTimer = null;

function armIdleSummaryTimer() {
  if (_idleSummaryTimer) clearTimeout(_idleSummaryTimer);
  _idleSummaryTimer = setTimeout(() => {
    _idleSummaryTimer = null;
    // Ne jamais résumer une conversation qui génère — y compris une génération
    // DÉTACHÉE (`sending` ne parle plus que de l'écran depuis T-1a, il ne
    // suffirait plus). Résumé et mémoire re-vérifient de leur côté.
    settleConversation(currentConvId);
  }, IDLE_SUMMARY_MS);
}

// Câblage du réarmement, appelé une fois depuis init(). Trois surfaces, et
// elles seules : le composer, le fil de messages (délégation — les zones
// éditables d'un message en cours d'édition sont créées dynamiquement, sans
// listener propre), et le titre de la conversation. Tout ce qui vit ailleurs
// (drawers, sidebar, palette, écrans de Space) n'est PAS de l'activité sur la
// conversation courante et ne doit rien repousser.
//
// Les changements de conversation ne passent pas par ici : selectConv,
// newConversation et pickSpace appellent armIdleSummaryTimer directement, après
// avoir résumé celle qu'ils quittent.
function wireIdleSummaryActivity() {
  const composer = $('composer-text');
  if (composer) {
    composer.addEventListener('input', armIdleSummaryTimer);
    composer.addEventListener('keydown', armIdleSummaryTimer);
  }
  const messages = $('messages');
  if (messages) {
    messages.addEventListener('input', armIdleSummaryTimer);
    messages.addEventListener('keydown', armIdleSummaryTimer);
    messages.addEventListener('click', armIdleSummaryTimer);
  }
  const title = $('conv-title');
  if (title) title.addEventListener('input', armIdleSummaryTimer);

  // Départ de l'onglet : le seul moment où l'on sait que l'utilisateur cesse de
  // regarder cette conversation, et le seul qui échappe au throttling des
  // timers d'arrière-plan (un onglet caché voit ses setTimeout ramenés à ~1/min
  // par le navigateur, puis bien au-delà une fois son budget épuisé — le cycle
  // de 60 s pouvait dériver de plusieurs heures).
  //
  // `visibilitychange` et non pagehide/beforeunload : la génération du résumé
  // est asynchrone et n'aboutirait pas sur une page qui se décharge. Ici la page
  // reste vivante, seul l'onglet passe au second plan.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) settleConversation(currentConvId);
    else { maybeAnnounceAutoMemory(); flushMemoryNotices(); refreshVisibleMemoryLists(); recheckMcpServers(); maybeProbeBackend(); checkForNewVersion(); checkProxyUpdates(); checkVolatileSecrets(); ackDisplayedConvOnReturn(); }
  });

  // DEUXIÈME signal de retour, et non un doublon du précédent : `visibilitychange`
  // ne couvre QUE le changement d'onglet. Un serveur MCP se démarre en console —
  // le navigateur reste visible pendant toute l'opération, l'onglet ne se cache
  // jamais, et seul le passage du focus de fenêtre au terminal puis retour est
  // observable. Sans celui-ci, le cas d'usage principal (« je lance le proxy,
  // je reviens ») ne déclencherait aucune revérification.
  //
  // Le recouvrement des deux signaux est sans conséquence : `recheckMcpServers`
  // ne fait rien quand aucun serveur n'est en défaut, et un double appel
  // rapproché relance au pire un handshake déjà en cours, que `connectMcpServer`
  // absorbe (il réécrit le statut, il n'accumule pas).
  window.addEventListener('focus', () => { recheckMcpServers(); maybeProbeBackend(); checkForNewVersion(); checkProxyUpdates(); checkVolatileSecrets(); ackDisplayedConvOnReturn(); });
}

// Le parcours d'autorisation se déroule entièrement côté proxy, dans un AUTRE
// onglet, et rien ne prévient MIAOU qu'il a abouti : le proxy n'a aucun canal
// vers lui. Le retour de focus est le seul signal disponible et il est exact —
// c'est le moment où l'utilisateur revient, typiquement après avoir cliqué
// « Autoriser ». Pas de polling : on ne sonde pas, on réagit.
//
// Ne reconnecte QUE les serveurs qui attendaient quelque chose. Reconnecter tout
// à chaque retour d'onglet serait un effet de bord que personne n'a demandé, sur
// le chemin le plus fréquent de l'application. Sans serveur en attente, cette
// fonction ne fait rien et ne coûte rien.
//
// Un serveur qui attend toujours après reconnexion reste simplement en attente :
// la pastille et la carte se recalculent depuis le `_meta` fraîchement relu, donc
// un parcours abandonné ou échoué se lit correctement, sans état à réconcilier.
//
// Élargie aux serveurs en ERREUR (au-delà des seuls en attente d'autorisation
// dont elle tient son origine) : un proxy redémarré, une machine réveillée, un
// VPN reconnecté sont exactement ce qu'on découvre en revenant sur l'onglet, et
// le seul recours était jusqu'ici d'ouvrir le drawer pour sauvegarder la carte.
// La décision d'origine — ne pas reconnecter à chaque retour d'onglet — reste
// respectée : un serveur SAIN n'est jamais retouché, donc le chemin fréquent de
// l'application ne porte aucun handshake nouveau.
//
// Ne lit PAS `pending.servers` pour décider quoi reconnecter : ce champ ne porte
// que les serveurs du niveau de sévérité affiché (l'erreur masque l'attente,
// cf. `resolveAuthorizationPending`), alors qu'ici on veut retenter les DEUX.
// La pastille répond à « qu'affiche-t-on ? », pas à « que retente-t-on ? », et
// c'est `shouldRecheckMcpServer` (pur) qui répond à la seconde question.
//
// Les serveurs SAINS y sont inclus, mais throttlés par serveur
// (`MCP_RECHECK_MIN_INTERVAL_MS`) : relire leur liste d'outils est utile — un
// proxy peut gagner un upstream sans rien dire — sans pour autant transformer
// chaque retour de fenêtre en handshake, ce qui était la réserve d'origine.
async function recheckMcpServers() {
  const statuses = mcpStatusSnapshot();
  const now = Date.now();
  const servers = listEnabledMcpServers().filter(s => shouldRecheckMcpServer(
    statuses && statuses[s.name], mcpLastAttempt(s.name), now, MCP_RECHECK_MIN_INTERVAL_MS,
  ));
  if (!servers.length) return;
  await runBackgroundTask('vérification MCP…', () => Promise.all(servers.map(s => connectMcpServer(s))));
  renderMcpServersIfOpen();
}

// Overrides de conversation tels qu'ils S'APPLIQUENT. Le sélecteur du composer
// masqué (`showModelSelector` / `showReasoningSelector` faux, défaut), l'override
// est en sommeil : rien n'est effacé — le record et les variables d'écran le
// gardent, la persistance le recopie tel quel —, mais aucune lecture ne le sert,
// et il reprend effet au réaffichage. Sans ça, un choix fait avant le masquage
// restait en vigueur sans qu'on puisse plus le changer. Même règle que la
// sélection MCP (`mcpDisabledFor`).
//
// Tout lecteur d'un override (écran, record d'une conversation détachée,
// description d'`agent__spawn`) passe par ces deux fonctions, jamais par le
// champ nu : `modelForConv` / `reasoningEffortForConv` ci-dessous.
function convModelInEffect(m) {
  const v = (typeof m === 'string') ? m.trim() : '';
  return (v && loadSettings().showModelSelector) ? v : '';
}

function convReasoningEffortInEffect(v) {
  const e = (typeof v === 'string') ? v.trim() : '';
  return (e && loadSettings().showReasoningSelector) ? e : '';
}

// Paire (serveur, modèle) en vigueur pour une conversation dont on tient les
// deux champs. RÉSOLVEUR UNIQUE : le modèle et le serveur en sortent ensemble,
// jamais recomposés par un appelant. `lost` : le serveur enregistré n'existe
// plus ; la conversation retombe alors sur la paire par défaut ENTIÈRE, son
// modèle n'ayant de sens que sur le serveur perdu.
// Sélecteur masqué : la paire est en sommeil, tout suit le défaut.
// apiConfigOf() (storage.js) résout le modèle d'un serveur : le sien, sinon
// settings.model legacy.
function targetForConv(convModel, convServerId) {
  const awake = !!loadSettings().showModelSelector;
  const own = (awake && convServerId) ? getApiServer(convServerId) : null;
  const lost = !!(awake && convServerId && !own);
  const server = own || defaultApiServer();
  return { server, model: (!lost && convModelInEffect(convModel)) || apiConfigOf(server).model, lost };
}

// Même chose depuis un RECORD : toute tâche de fond qui travaille sur une
// conversation (résumé, buts d'appels, agent, réveil) passe par ici, jamais par
// l'écran, qui peut en afficher une autre.
function targetOfConv(conv) {
  return targetForConv(conv && conv.model, convServerIdOf(conv));
}

// Paire de l'écran : `activeApiServer()` et `activeModel()` en sont les moitiés.
function activeTarget() {
  return targetForConv(currentConvModel, currentConvServerId);
}

function modelForConv(convModel, convServerId) {
  return targetForConv(convModel, convServerId).model;
}

// Fige la paire de l'écran sur la conversation affichée, à l'envoi : une
// conversation commencée ne suit plus le serveur par défaut, donc ni
// « Utiliser ce serveur » ni un choix fait ailleurs ne la déplacent, résumés
// compris. Rien sous sélecteur masqué : la paire enregistrée dort, l'écraser la
// perdrait.
function pinScreenTarget(target) {
  if (!loadSettings().showModelSelector) return;
  const model = target.model || '', serverId = (target.server || {}).id || '';
  currentConvModel = model;
  currentConvServerId = serverId;
  const conv = currentConvId ? loadConversation(currentConvId) : null;
  if (!conv || ((conv.model || '') === model && (conv.serverId || '') === serverId)) return;
  persistConversationField(currentConvId, { model: model || undefined, serverId: serverId || undefined });
}

// Même chose pour reasoning_effort ; '' = défaut = pas de paramètre envoyé.
function reasoningEffortForConv(convLevel) {
  return convReasoningEffortInEffect(convLevel) || (loadSettings().reasoningEffort || '');
}

// Modèle effectif pour l'échange courant : override de conversation s'il existe
// (et s'applique), sinon le modèle par défaut des réglages. Ne JAMAIS mélanger
// les deux dans une même variable d'état (override conv vs défaut global).
function activeModel() {
  return activeTarget().model;
}

// Fixe l'override de modèle de la conversation courante (choix dans le composer).
// Persiste sur l'objet conversation si elle existe déjà ; n'efface ni ne tronque
// jamais l'historique.
// `serverId` : le serveur de ce modèle ; omis, celui de l'écran. '' pour `m`
// lève la paire entière.
function setConvModel(m, serverId) {
  const sid = m ? (serverId || (activeApiServer() || {}).id || '') : '';
  currentConvModel = m || '';
  currentConvServerId = sid;
  if (currentConvId) {
    // Métadonnée seule → écriture ciblée (ne jamais réécrire `messages` depuis
    // le cache : une conversation froide les a vides).
    if (loadConversation(currentConvId)) {
      persistConversationField(currentConvId, { model: currentConvModel || undefined, serverId: sid || undefined });
    }
  }
  syncModelUI();
}

// Niveau de reasoning_effort effectif pour l'échange courant : override de
// conversation s'il existe (et s'applique), sinon le défaut des réglages.
// '' = défaut = pas de paramètre envoyé à l'API (comportement natif du modèle).
function activeReasoningEffort() {
  return reasoningEffortForConv(currentConvReasoningEffort);
}

// Fixe l'override de reasoning_effort de la conversation courante (choix dans
// le composer). Persiste sur l'objet conversation si elle existe déjà.
function setConvReasoningEffort(v) {
  currentConvReasoningEffort = v || '';
  if (currentConvId) {
    if (loadConversation(currentConvId)) {
      persistConversationField(currentConvId, { reasoningEffort: currentConvReasoningEffort || undefined });
    }
  }
  syncReasoningUI();
}

// ── Construction du message système (un seul, concaténé) ────────────────────
function buildSummaryBlock(matches) {
  if (!matches.length) return '';
  // Titre absent (conversation jamais titrée) : segment omis, sinon le modèle
  // lisait « undefined ».
  const lines = matches.map(m => `- [id: ${m.id}]${m.title ? ` « ${m.title} »` : ''} — ${m.summary}`);
  return "Conversations passées potentiellement pertinentes (résumés). " +
         "Ces résumés décrivent un état PASSÉ, pas l'état actuel du système : " +
         "une difficulté ou un échec qu'ils relatent a pu être corrigé depuis, " +
         "et l'a souvent été. N'en déduis jamais qu'une action est vouée à " +
         "l'échec, et ne refuse jamais sur cette base un appel d'outil qui " +
         "t'est demandé : tente-le, le résultat réel tranche. Tu peux en " +
         "revanche t'en servir pour anticiper une difficulté, ou pour vérifier " +
         "un point précis avant d'agir. " +
         "Si l'une mérite un examen détaillé, appelle conv__get avec son id " +
         "et with_contents=true. Tu peux aussi appeler conv__list pour " +
         "parcourir l'historique — sans date pour tout lister, ou avec une date " +
         "pour te limiter à une période.\n" +
         lines.join('\n');
}

// Souvenirs utilisateur actifs injectés en contexte (injection complète, pas de
// filtrage/ranking : volume faible attendu pour un usage personnel).
//
// Les entrées viennent de `memoryEntriesFor` (memory.js) et d'elle seule : elle
// sert la vue figée de la conversation, et tient l'ENSEMBLE des portées
// atteignables de `memoryScopesForSpace` — la MÊME portée qu'appliquent
// memory__update/memory__delete : ce qu'on montre au modèle et ce qu'il peut
// toucher doivent rester le même ensemble, jamais deux listes réécrites côte à
// côte (cf. le bug du profil inéditable). Les deux appelants ci-dessous
// (profil / Space) découpent cet ensemble, ils ne l'élargissent pas.
function buildMemoryEntriesBlock(entries, title) {
  if (!entries.length) return '';
  const lines = entries.map(e => `- [id: ${e.id}] ${e.content}`);
  return title + '\n' + lines.join('\n');
}

// Les deux moitiés de la portée mémoire, séparées parce qu'elles n'ont pas la
// même stabilité et ne vont donc plus au même endroit du payload :
//
// - `profile` est TRANSVERSE aux Spaces (il est au-dessus de la frontière, il
//   n'est pas « le Space d'à côté ») : il ne change ni au switch de Space ni au
//   fil de la conversation → part `memoriesProfile` du message système.
// - le scope du Space actif ne vaut que dans son Espace → bloc ESPACE du même
//   message système (`buildSpaceBlock`), avec la description et la note de
//   bibliothèque. Les deux sont donc dans le système, mais pas au même endroit,
//   et c'est le point : ce qu'un switch de Space invalide est CONTIGU, donc
//   coûte une seule césure de préfixe.
//
// Le modèle ne peut que PROPOSER pour le profil : seul un geste de l'utilisateur
// le change, et invalide alors le préfixe système une fois. C'est une
// invalidation PONCTUELLE, le cas que le piège 16 dit de ne pas traiter en veto.
//
// Chaque titre dit sa portée : le modèle la déclare dans `scope` (memory__*).
function buildProfileMemoriesBlock(ctx) {
  return buildMemoryEntriesBlock(memoryEntriesFor('profile', ctx), "Souvenirs de profil (valables partout), à respecter et prendre en compte :");
}

// `ctx` : la génération pour laquelle le message est construit ; repli sur
// l'écran pour les appels sans argument (tests, simulation), cf. `toolCtx`.
function buildSpaceMemoriesBlock(ctx) {
  return buildMemoryEntriesBlock(memoryEntriesFor('space', ctx), "Souvenirs de cet espace (en cas de contradiction, ils l'emportent sur le profil), à respecter et prendre en compte :");
}

// ── Mode bare : override console ──────────────────────────────────────────
// Instrument de mesure, au même titre que setChatTemperature (api.js) : aucune
// surface UI, non persisté, non broadcasté. Sert à interroger un modèle local
// en pur question/réponse sans lui faire relire à chaque envoi les ~12 000
// tokens du contexte fixe. Actif, il retire TOUT ce que MIAOU injecte :
// définitions d'outils, identité, doctrines, consignes MCP, souvenirs, skills,
// bibliothèque, prompt système utilisateur, résumés injectés. Seule reste la
// description de l'Espace, envoyée brute comme message système (absente → pas
// de message système du tout), plus, sur demande, la ligne date/modèle.
// Lu aux points de composition (systemMessageParts, contextBlockParts,
// runConversation, manifeste) : l'inspecteur décrit donc le payload réduit.
let _bareMode = null;   // null = inactif ; sinon { dateModel: bool }

function setBareMode(on) {
  if (!on) {
    _bareMode = null;
    console.log('[miaou] mode bare : désactivé (contexte complet aux prochains envois)');
  } else {
    const dateModel = !!(on && typeof on === 'object' && on.dateModel);
    _bareMode = { dateModel };
    console.log('[miaou] mode bare : activé — description d\'Espace seule' +
      (dateModel ? ', plus date et modèle' : '') + ' (prochains envois)');
  }
  // L'inspecteur suit tout de suite : le manifeste du dernier envoi décrit
  // l'autre mode, on retombe sur la simulation du prochain envoi. Gardé
  // pendant une génération, comme syncContextAfterMcpChange (ui.js) : il sera
  // recalculé au prochain tour, et le jeter ferait simuler en plein échange.
  if (typeof _activeGenerations !== 'undefined' && !_activeGenerations.size) _lastContextManifest = null;
  if (typeof syncContextCounter === 'function' && typeof document !== 'undefined') syncContextCounter();
}

function bareModeActive() {
  return _bareMode != null;
}

// Définitions d'outils telles que le payload les porte, pour le manifeste :
// '' quand le mode bare ou le filtre les retire (convention de buildContextManifest).
function payloadToolDefsJson(ctx) {
  return toolDefsWithheld(ctx) ? '' : JSON.stringify(toolDefinitions());
}

// Manifeste d'un envoi, réel ou simulé : point unique des trois appelants, pour
// que les sections retirées y soient décrites de la même façon.
function contextManifestFrom(sysParts, dynParts, threadMsgs, ctx) {
  return buildContextManifest(sysParts, dynParts, threadMsgs, payloadToolDefsJson(ctx), null,
    activePromptOrder(), contextManifestFilter(sysParts, dynParts, ctx));
}

// Ce que l'inspecteur montre en plus quand le filtre est actif : les sections
// retirées (texte mesuré, hors total) et, d'avance, la ligne des résumés —
// calculés à l'envoi seulement, la simulation ne peut pas les prévoir, et on
// n'aurait pu les retirer qu'après une première injection. `null` : rien.
function contextManifestFilter(sysParts, dynParts, ctx) {
  if (!contextFilterActive()) return null;
  const withheld = Object.assign({}, sysParts.withheld, dynParts.withheld);
  if (toolDefsWithheld(ctx)) withheld.tool_definitions = JSON.stringify(toolDefinitions());
  return {
    withheld,
    offerSummaries: !bareModeActive() && loadSettings().summaryInjectionMode !== 'never',
  };
}

// Sous-blocs du contexte dynamique, AVANT concaténation (brief B) — même
// principe que systemMessageParts() : source unique pour buildContextBlock()
// ET pour le manifeste de contexte. Réduit par la campagne cache à ce qui
// change vraiment d'un tour à l'autre (cf. buildContextBlock).
//
// `model` : celui de la GÉNÉRATION qui envoie (`gen.model`), jamais relu sur
// l'écran par l'appelant qui en a une (piège 28) — un agent ou un parent
// réveillé tourne pendant qu'une autre conversation est affichée, avec son
// propre override, et la ligne « Modèle : » lui annonçait sinon le modèle de
// l'écran. Omis (simulation et rejeu du manifeste, qui décrivent l'écran) :
// repli sur `activeModel()`.
//
// `ctx` : la conversation pour laquelle le bloc est construit, dont le filtre
// du contexte s'applique (context-filter.js). Omis : l'écran.
function contextBlockParts(matches, model, localNotes, ctx) {
  const now = new Date();
  const dateStr = now.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' });
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  model = String(model !== undefined ? model : activeModel()).trim();
  const lines = ['Date et heure : ' + dateStr + ' (' + tz + ')'];
  if (model) lines.push('Modèle : ' + model);
  // Pas de ligne « Espace : <nom> » ici : le nom de l'Espace est porté par
  // l'en-tête du bloc Espace (message système, `buildSpaceBlock`), qui établit
  // le référentiel une fois pour toutes. Le redire à chaque tour le faisait
  // payer deux fois pour la même information.
  // Mode bare : jamais de résumés ; date/modèle seulement si demandés.
  // Restaurations de fichiers locaux faites par l'utilisateur depuis le tour
  // précédent (mcp-local-restore.js) : un état du disque, pas un décor — le
  // mode bare les garde.
  const localRestores = typeof localRestoreNotesBlock === 'function' ? localRestoreNotesBlock(localNotes) : '';
  const full = {
    contextDateModel: lines.join('\n'),
    summaries: buildSummaryBlock(matches || []),
    localRestores: localRestores,
  };
  if (bareModeActive()) {
    const bare = { contextDateModel: _bareMode.dateModel ? full.contextDateModel : '', summaries: '', localRestores: localRestores };
    bare.withheld = withheldByBareMode(full, bare);
    return bare;
  }
  return withholdContextParts(full, contextExcludedFor(ctx));
}

// Contenu dynamique par tour : date/heure, modèle actif, résumés injectés.
// Injecté en préfixe du dernier message utilisateur, pas dans le system message,
// pour préserver le préfixe stable et permettre le KV cache prefix matching.
//
// Ce qui n'est PLUS ici : le nom de l'Espace, ses souvenirs et la note de
// bibliothèque (campagne cache), puis le manifeste complet de la bibliothèque,
// qui les a rejoints dans le bloc Espace du message système — il ne changeait
// pas non plus d'un tour à l'autre, seulement à un dépôt de fichier, et le
// garder ici le faisait repayer à chaque envoi. Ce bloc-ci ne garde que ce qui
// change d'un TOUR à l'autre — l'heure, et les résumés, qui dépendent du
// message envoyé.
function buildContextBlock(matches, model, localNotes, ctx) {
  const dp = contextBlockParts(matches, model, localNotes, ctx);
  const parts = [dp.contextDateModel, dp.summaries, dp.localRestores].filter(Boolean);
  // Vide en mode bare sans date/modèle, ou toutes parts filtrées : pas de bloc du tout.
  if (!parts.length) return '';
  const inner = parts.join('\n\n');
  return '<miaou_context>\nCe bloc est injecté automatiquement par l\'application.' +
    ' Utilise ces informations si elles sont pertinentes,' +
    ' mais ne les mentionne pas spontanément ni ne les acquitte.\n\n' +
    inner + '\n</miaou_context>\n\n';
}

// Listing dynamique des skills autotrigger (stage 2) : SIBLING de buildContextBlock/
// <miaou_context>, PAS une section dedans — mécanisme structurellement distinct
// (cf. brief stage 2). Recalculé à chaque tour depuis le cache courant, comme
// <miaou_context> ; reflète tout changement enabled/autotrigger entre deux tours
// sans cas particulier. '' si aucune skill éligible (pas de tokens pour une liste
// vide). JAMAIS construit via resolveSend/bakeSkillMessage (chemin slash, stage 1,
// figé au moment de l'envoi) — ce bloc-ci est éphémère et n'entre jamais dans
// currentThread/localStorage.
//
// L'EXCEPTION « une doctrine te le demande nommément » N'EST PAS COSMÉTIQUE.
// Deux textes parlaient de la même skill au modèle : DOCS_DOCTRINE (prompt
// système) « avant ton PREMIER appel à un outil miaou__docs__*, appelle
// skills__read avec le slug docs », et ce bloc-ci « aucune n'est obligatoire,
// n'en lis pas au cas où ». Contradiction pure — et ce bloc gagne. Il la gagnait
// à l'origine par PROXIMITÉ (recalculé à chaque tour, donc collé au dernier
// message user, loin devant le prompt système) ; depuis que la campagne cache
// l'a remonté DANS le message système, la proximité a disparu et seul l'ordre du
// join la rejoue — d'où la garde de position dans `buildSystemMessage()`, qui
// n'est pas cosmétique. Payé en test réel (gemma-4-e4b, 2026-08-29) : le modèle a
// listé la skill `docs` dans son raisonnement, a explicitement statué « the
// available skills context includes docs », ne l'a pas lue, et a inventé le
// selector `'scanned2'` (le titre du document) là où la skill dit en toutes
// lettres « un numéro, jamais un mot ». Un tour perdu sur exactement ce que la
// lecture aurait évité.
// La formulation dissuasive reste — elle corrige un vrai défaut (mémoire
// project_weak_model_discovery_tool_oversweep : Devstral balayait toutes les
// skills). C'est une EXCEPTION NOMMÉE, pas un assouplissement : ne pas la
// généraliser en « lis ce qui te semble utile », le balayage reviendrait.
// Couvre aussi FILES_PROMOTE_DOCTRINE, qui pose la même obligation.
//
// Les skills MCP APPROUVÉES y sont listées à la suite des locales : leur
// description porte souvent les déclencheurs (« à lire quand… »), et sans ce
// listing le modèle ne pouvait rapprocher une demande d'une skill servie qu'en
// appelant skills__list — ce qu'il ne fait pas sans raison. Elles n'ont pas de
// slug : la ligne porte les deux arguments de leur lecture, `server` et `uri`.
//
// Les deux listes peuvent être PASSÉES : `systemMessageParts` les lit une fois
// et en dérive aussi `skillsContextForm`, pour que la forme annoncée par
// l'inspecteur et le bloc envoyé ne puissent pas lire deux états différents.
// Sans argument (tests, appel isolé), lecture directe.
function buildSkillsContextBlock(localSkills, servedSkills) {
  const skills = localSkills || getAutotriggerSkillsMeta();
  const served = servedSkills || approvedMcpSkillsForContext();
  if (!skills.length && !served.length) return '';
  const lines = skills.map(s => '- [slug: ' + s.slug + ']' + (s.system ? ' [système]' : '') + ' ' +
    (s.name || s.slug) + (s.description ? ' — ' + s.description : ''))
    .concat(served.map(s => '- [server: ' + s.server + '] [uri: ' + s.uri + '] ' +
      s.name + (s.description ? ' — ' + s.description : '')));
  const mcpNote = served.length
    ? ' Celles marquées [server: …] [uri: …] sont servies par un serveur MCP : elles n\'ont pas de slug, ' +
      'lis-les avec miaou__skills__read en passant ces deux valeurs telles quelles.'
    : '';
  // Mention des skills système AJOUTÉE seulement s'il y en a dans cette liste :
  // sans elle le modèle tente de les réécrire (miaou__skills__write refuse, un
  // tour perdu) ou promet à l'utilisateur de les modifier.
  const systemNote = skills.some(s => s.system)
    ? ' Celles marquées [système] sont fournies par l\'application : tu peux les lire, ' +
      'mais ni les modifier ni les supprimer — ne propose pas de le faire.'
    : '';
  return '<miaou_skills_context>\nSkills que l\'utilisateur a rendues disponibles pour un usage ' +
    'proactif : tu PEUX en lire une (miaou__skills__read) si la situation courante y correspond ' +
    'vraiment, mais aucune n\'est obligatoire de ce seul fait. N\'en lis pas par curiosité ni ' +
    '« au cas où » — une skill hors sujet consomme un tour pour rien. EXCEPTION : quand une ' +
    'doctrine de tes instructions te demande NOMMÉMENT de lire une skill avant un geste précis ' +
    '(« avant ton premier appel à … »), cette lecture-là est obligatoire — ce « tu peux » ne la ' +
    'lève pas. D\'autres skills existent que l\'utilisateur ' +
    'invoque lui-même à sa discrétion ; elles ne sont pas listées ici et tu n\'as pas à les ' +
    'chercher.' + systemNote + mcpNote + '\n\n' + lines.join('\n') + '\n</miaou_skills_context>\n\n';
}

// Ce que porte le bloc <miaou_skills_context>, pour l'inspecteur de contexte :
// '' (bloc absent), 'local' (skills autotrigger seules), 'mcp' (skills MCP
// approuvées seules) ou 'both'. Même condition de vide que le bloc. Pure.
function skillsContextFormFor(localCount, servedCount) {
  if (localCount && servedCount) return 'both';
  if (servedCount) return 'mcp';
  return localCount ? 'local' : '';
}

// Résolution pure (testable QuickJS) : la description du Space actif est
// AJOUTÉE après le prompt système utilisateur global (brief C, corrigé — la
// version d'origine proposait un remplacement, inversée par décision
// explicite : un Space porte une description, pas un system prompt de
// substitution). `space` peut être null (Space introuvable/default sans
// description) → seul le prompt global s'applique alors.
function resolveUserSystemPrompt(globalSystemPrompt) {
  return (globalSystemPrompt || '').trim();
}

// Formate la description de l'Espace actif pour le bloc Espace. Extraite de
// `resolveUserSystemPrompt`, qui la composait avec le prompt système global :
// la description ayant rejoint le bloc Espace unifié, ce call-site passait
// `null` en second argument et la moitié « description » de la fonction n'était
// plus atteignable que depuis ses propres tests — un vert qui ne prouvait plus
// rien (cf. le motif du gate mort). Séparée plutôt qu'entretenue morte.
//
// La règle du lot C n'est PAS levée pour autant : la description reste
// AJOUTÉE au contexte, jamais substituée au prompt système global — les deux
// coexistent, à deux endroits distincts du même message système.
function formatSpaceDescription(space) {
  const description = (space && space.description || '').trim();
  if (!description) return '';
  const name = (space && space.name || '').trim();
  const intro = name
    ? 'Description de l\'espace ' + name + ' :'
    : 'Description de cet espace :';
  return intro + '\n' + description;
}

// Tout ce qui décrit l'Espace ACTIF, en UN SEUL bloc contigu du message système
// (pure, testable QuickJS — `libraryNote` et `memories` arrivent déjà formatés,
// la description est mise en forme par `formatSpaceDescription`).
//
// Regroupement décidé après coup : la première version de la
// campagne cache répartissait ces éléments par fréquence de changement, ce qui
// les avait éparpillés en quatre endroits — description en fin de système, note
// de bibliothèque au milieu, nom de l'Espace et souvenirs en préfixe éphémère.
// Incohérent à trois titres :
//
//   1. Le nom de l'Espace était écrit DEUX FOIS, dont une en éphémère, donc
//      repayée à chaque tour pour redire ce que le système disait déjà.
//   2. Le motif qui gardait les souvenirs d'Espace en éphémère (« ils changent
//      au switch de Space ») vaut MOT POUR MOT pour la description de Space,
//      qui est en système depuis le lot C sans que ça pose problème. Un switch
//      de Space invalide de toute façon déjà le préfixe système : garder les
//      souvenirs dehors ne protégeait rien et coûtait leur re-envoi non caché.
//   3. Le vrai critère n'est pas « à quelle fréquence ça change » mais « qu'est-ce
//      qui invalide quoi » : ce qu'un même geste invalide doit être contigu, pour
//      qu'il coûte UNE césure de préfixe et non plusieurs.
//
// L'EN-TÊTE N'EST PAS DÉCORATIF. Il porte le référentiel : une fois la ligne
// « Espace : <nom> » retirée du bloc éphémère, plus rien n'aurait dit que ce
// qui suit décrit l'Espace COURANT et non un Espace quelconque. Le nom y est
// donc rappelé une fois, en tête, pour tout le bloc.
function buildSpaceBlock(space, libraryNote, memories) {
  const name = (space && space.name || '').trim();
  const description = formatSpaceDescription(space);
  const body = [];
  if (description) body.push(description);
  if (libraryNote) body.push(libraryNote);
  if (memories) body.push(memories);
  if (!body.length) return '';
  const intro = name
    ? 'Tu travailles dans l\'espace « ' + name +' » (l\'espace actif). ' +
      'Ce qui suit ne concerne que lui.'
    : 'Ce qui suit décrit l\'espace de travail actif, et lui seul.';
  return intro + '\n\n' + body.join('\n\n');
}

// Sous-blocs du system message, AVANT concaténation (brief B) : source
// unique pour buildSystemMessage() ET pour le manifeste de contexte — jamais
// de re-split du séparateur '\n\n---\n\n' (fragile, audit §6). '' pour un
// sous-bloc absent/désactivé.
//
// Ajouter un contenu CONDITIONNEL à l'un de ces blocs (ici ou dans son
// constructeur) change ce que l'inspecteur de contexte doit en dire : son
// libellé et sa tooltip décrivent ce que le bloc porte dans l'état courant,
// jamais ce qu'il peut porter. D'où les métadonnées de forme `libraryForm` et
// `skillsContextForm` ci-dessous. Cf. docs/context-inspector.md.
//
// Parts ENVOYÉES : le contexte complet (`fullSystemMessageParts`), réduit par le
// mode bare ou par le filtre de la conversation (context-filter.js). `withheld`
// garde le texte des parts retirées, pour l'inspecteur seul.
function systemMessageParts(ctx) {
  const full = fullSystemMessageParts(ctx);
  if (!bareModeActive()) return withholdContextParts(full, contextExcludedFor(ctx));
  // Mode bare (setBareMode) : la description BRUTE de l'Espace de la
  // génération, sans l'en-tête de buildSpaceBlock, tient lieu de prompt
  // système ; toutes les autres parts et formes restent ''.
  const out = {};
  Object.keys(full).forEach(k => { out[k] = ''; });
  const bareSpace = getSpace(toolCtx(ctx).spaceId);
  out.space = (bareSpace && bareSpace.description || '').trim();
  out.withheld = withheldByBareMode(full, out);
  return out;
}

function fullSystemMessageParts(ctx) {
  const settings = loadSettings();
  // Sélection MCP de la conversation POUR LAQUELLE ce message est construit
  // (`ctx` transmis par dispatchSend). Un seul calcul, réutilisé par les trois
  // parts MCP ci-dessous (consignes, contexte skills, doctrine skills) : les
  // lire séparément laisserait l'inspecteur annoncer une forme que le bloc
  // envoyé ne porte pas. Sans ctx, repli d'écran documenté de mcpDisabledFor.
  const mcpDisabled = mcpDisabledFor(ctx);
  const out = {
    identity: '', root: '', intent: '',
    mcpInstructions: '', memoriesProfile: '', space: '', skillsContext: '',
    skills: '', codeblock: '', calc: '', user: '',
    // PAS un sous-bloc : métadonnée sur le contenu de `space` (voir plus bas).
    // Le manifeste l'utilise pour libeller, jamais pour mesurer.
    libraryForm: '',
    // Idem pour `skillsContext` : skills autotrigger, skills MCP approuvées, ou
    // les deux (`skillsContextFormFor`). Le libellé et la tooltip de
    // l'inspecteur n'annoncent les skills MCP que si le bloc en porte.
    skillsContextForm: '',
    // Idem pour `user` : 'excluded' quand l'Espace actif se passe d'un prompt
    // utilisateur non vide (la part est alors ''), '' sinon.
    userPromptForm: '',
    // Idem pour `identity` : 'addendum' quand le build y ajoute un complément
    // (`identity_addendum`), '' sinon.
    identityForm: '',
  };
  // identity, root, codeblock, calc : INCONDITIONNELLES (TOOLS est une const build-time
  // non vide — l'ancien gate `if (TOOLS.length)` était une branche morte, retirée).
  // Les gardes RÉELLES restent internes à chaque helper : intentTracing (intent),
  // skills autotrigger (skills). Zéro changement de comportement (gate toujours
  // vrai). La part `docs` a disparu au lot V-1 : DOCS_DOCTRINE est désormais
  // statique et intégrée à ROOT_SYSTEM_PROMPT (piège 16 — elle ne dépend plus de
  // l'état de branchement MCP).
  out.identity = identityPrompt();
  out.identityForm = BUILD_IDENTITY_ADDENDUM ? 'addendum' : '';
  out.root = ROOT_SYSTEM_PROMPT;
  out.intent = intentDoctrinePrompt();
  // Blocs remontés du préfixe éphémère vers le système (campagne cache) :
  // consignes MCP, souvenirs de profil, contexte skills, et tout ce qui décrit
  // l'Espace actif. Ils ne changent qu'à un geste explicite (brancher un
  // serveur, écrire un souvenir, déposer un fichier, changer d'Espace), jamais
  // d'un tour à l'autre — donc les laisser dans le préfixe éphémère les faisait
  // glisser derrière chaque nouveau message utilisateur, sans jamais bénéficier
  // du cache. Cf. la garde de position de `skillsContext` juste en dessous, et
  // `buildSystemMessage()` pour l'ordre du join.
  out.mcpInstructions = buildMcpInstructionsBlock(mcpInstructionSources(), mcpDisabled);
  out.memoriesProfile = buildProfileMemoriesBlock(ctx);
  // L'Espace de la conversation POUR LAQUELLE ce message est construit, pas
  // celui de l'écran (piège 28, « dans quel référentiel je réponds ? ») : un
  // agent, un parent réveillé ou une conversation détachée tournent pendant
  // qu'un autre Espace est affiché, et recevaient sinon la description, la
  // bibliothèque, les souvenirs et l'inclusion du prompt utilisateur de cet
  // autre Espace — pendant que leurs outils, eux, agissaient déjà sur le leur
  // (`toolCtx`). Même normalisation que les handlers : sans ctx, l'écran.
  //
  // La bibliothèque est lue dans le cache session, peuplé à l'activation d'un
  // Espace (`loadSpaceLibrary`) et jamais purgé au switch : une génération ne
  // naît que dans un Espace activé pendant cette session (les générations ne
  // survivent pas au rechargement), donc le sien y est déjà.
  const spaceId = toolCtx(ctx).spaceId;
  const space = getSpace(spaceId);
  // Bibliothèque : les deux formes sont EXCLUSIVES et vivent au même endroit,
  // ici. Le manifeste complet quand l'utilisateur l'a demandé, la note courte
  // (cardinal + renvoi à files__list) sinon. Toutes deux ne changent qu'à un
  // geste explicite, donc toutes deux sont cachables — cf. le commentaire de
  // `libraryManifestInContext` (storage.js) pour le motif du déplacement depuis
  // le préfixe éphémère.
  const libraryEntries = getCachedLibraryEntriesBySpace(spaceId);
  const libraryNote = settings.libraryManifestInContext
    ? buildLibraryManifestBlock(libraryEntries, space && space.name)
    : buildLibraryNoteBlock(libraryEntries, space && space.name);
  // Quelle FORME de bibliothèque le bloc Espace porte, pour l'inspecteur de
  // contexte : les deux vivent dans la même part `space`, donc le manifeste ne
  // peut plus le déduire d'une entrée séparée. Drapeau explicite plutôt que
  // reniflage du texte produit — un prédicat réécrit sur la forme d'une chaîne
  // diverge au premier reword de `buildLibraryNoteBlock`. '' quand la
  // bibliothèque est vide : les deux producteurs rendent '' dans ce cas, et le
  // bloc ne dit alors rien d'elle.
  out.libraryForm = !libraryNote
    ? ''
    : (settings.libraryManifestInContext ? 'manifest' : 'note');
  out.space = buildSpaceBlock(space, libraryNote, buildSpaceMemoriesBlock(ctx));
  const localSkills = getAutotriggerSkillsMeta();
  const servedSkills = filterMcpSkillEntries(approvedMcpSkillsForContext(), mcpDisabled);
  out.skillsContext = buildSkillsContextBlock(localSkills, servedSkills);
  out.skillsContextForm = skillsContextFormFor(localSkills.length, servedSkills.length);
  out.skills = skillDoctrinePrompt(servedSkills);
  out.codeblock = CODEBLOCK_DOCTRINE;
  out.calc = CALC_DOCTRINE;
  // `null` en second argument, PAS `space` : la description de l'Espace vit
  // désormais dans `out.space` (bloc unifié ci-dessus). La lui repasser ici
  // l'écrirait deux fois dans le même message système. `resolveUserSystemPrompt`
  // garde sa signature à deux arguments — elle reste la source unique de la
  // composition « prompt global + description d'Espace » et un test l'assert
  // encore telle quelle ; c'est le CALL-SITE qui a changé d'avis, pas la règle
  // (la description reste concaténée au prompt, jamais substituée — lot C).
  //
  // Un Espace peut se passer du prompt utilisateur (`spaceIncludesUserPrompt`,
  // prédicat unique ; jamais le default Space). Lu sur le MÊME `space` que le
  // bloc Espace ci-dessus : les deux parts décrivent le même référentiel. La
  // part est alors vide, et `userPromptForm` le dit à l'inspecteur — sans quoi
  // l'entrée disparaîtrait sans explication, indiscernable d'un prompt vide.
  // '' quand rien n'est exclu (prompt inclus, ou vide de toute façon).
  const userPrompt = resolveUserSystemPrompt(settings.systemPrompt);
  const includeUser = spaceIncludesUserPrompt(space);
  out.user = includeUser ? userPrompt : '';
  out.userPromptForm = (!includeUser && userPrompt) ? 'excluded' : '';
  return out;
}

// Ordre : identité (toujours, EN TÊTE) → racine (DOCS_DOCTRINE y est incluse
// depuis V-1) → doctrine intent (si ON) → consignes MCP → souvenirs de profil →
// bloc Espace (description + bibliothèque + souvenirs de l'Espace) →
// contexte skills autotrigger →
// doctrine skills (si skills autotrigger) → doctrine codeblock (toujours) →
// consigne de calcul (toujours, sa place en fin est mesurée, cf. CALC_DOCTRINE) →
// utilisateur → description du Space actif (concaténée, jamais substituée —
// description de Space corrigée). Piège 18 (CLAUDE.md) : cette dernière part varie d'un Space à
// l'autre — changer de Space change donc le system message (assumé, documenté),
// mais il reste statique tant qu'on reste dans le même Space (KV cache, piège 16).
// `sp` optionnel : réutilise des parts déjà calculées (dispatchSend en a déjà
// besoin pour buildContextManifest) plutôt que de rappeler systemMessageParts()
// une deuxième fois — un seul point de concaténation malgré tout (audit §6).
function buildSystemMessage(sp) {
  sp = sp || systemMessageParts();
  // Toute modification de cet ordre se répercute sur le manifeste de
  // l'inspecteur de contexte, qui DOIT rester représentatif de l'ordre réel
  // d'envoi (`buildContextManifest`, utils.js — lire `docs/context-inspector.md`
  // avant d'y toucher) : c'est lui qui rend les mauvais placements visibles,
  // et deux défauts de cache ont été trouvés comme ça.
  //
  // L'ORDRE EST UN CONTRAT, pas une mise en page. `skillsContext` doit rester
  // APRÈS `root` : c'est sa position qui tranche une contradiction réelle entre
  // deux textes qui parlent au modèle de la même skill. DOCS_DOCTRINE (dans
  // `root`) dit « avant ton PREMIER appel à un outil docs, lis la skill docs » ;
  // `skillsContext` dit « aucune n'est obligatoire, n'en lis pas au cas où ».
  // Tant que `skillsContext` vivait dans le préfixe éphémère, il gagnait par
  // proximité avec le dernier message user ; en le remontant dans le système on
  // perd cette proximité, et seul l'ordre du join la rejoue. L'inverser
  // ressusciterait un défaut mesuré en test réel (gemma-4-e4b, 2026-08-29 : la
  // skill listée, statuée disponible, non lue, et un selector inventé).
  //
  // `space` est le DERNIER, juste après `user`, et c'est également un contrat :
  // le prompt utilisateur est général, la description d'Espace en est un
  // complément propre à l'Espace actif — elle se lit donc après lui, comme
  // quand elle lui était concaténée (`resolveUserSystemPrompt`, avant la
  // campagne cache). C'est aussi la bonne place par cachabilité : un switch
  // d'Espace ou un dépôt de fichier invalide ce bloc, là où `skills`,
  // `codeblock`, `calc` et `user` sont bien plus stables — le placer avant eux faisait
  // repayer leur recalcul à chaque geste sur l'Espace.
  const parts = [
    sp.identity, sp.root, sp.intent,
    sp.mcpInstructions, sp.memoriesProfile, sp.skillsContext,
    sp.skills, sp.codeblock, sp.calc, sp.user, sp.space,
  ].filter(Boolean);
  return { role: 'system', content: parts.join('\n\n---\n\n') };
}

// Texte affiché sous « Prompt système racine (non modifiable) » dans les réglages
// (openSettings, ui.js). Reconstitue les SEULES parts INCONDITIONNELLES du message
// système — identity, root, codeblock, calc — dans l'ordre exact du join de
// buildSystemMessage() (identity EN TÊTE, codeblock puis calc juste avant la part user).
// PAS les parts conditionnelles (intent/skills) : elles dépendent de
// réglages runtime, donc ni « racine » ni « non modifiable ». Même séparateur
// que le message réel : ce que voit l'utilisateur est byte-identique au préfixe
// statique effectivement envoyé au modèle. Constante build-time, jamais mutée.
function rootSystemPromptDisplay() {
  return [identityPrompt(), ROOT_SYSTEM_PROMPT, CODEBLOCK_DOCTRINE, CALC_DOCTRINE].join('\n\n---\n\n');
}

// Simulation « prochain envoi » au repos (brief B) : mêmes fonctions pures
// que dispatchSend (systemMessageParts, contextBlockParts, expandThread,
// toolDefinitions), jamais rejouée avec des résumés (matches=[] — non
// simulables hors déclenchement d'envoi réel, audit §9). Purement lecture :
// ne modifie ni currentThread ni localStorage. Compteur compact et ouverture
// du drawer l'appellent tant qu'aucun `_lastContextManifest` n'existe encore.
function computeContextManifestNow() {
  const sysParts = systemMessageParts();
  const dynParts = contextBlockParts([]);
  const threadMsgs = expandThread(resolveRecallImages(resolveResourceRefs(currentThread)));
  return contextManifestFrom(sysParts, dynParts, threadMsgs);
}

// Rejoue le manifeste du DERNIER ENVOI RÉEL, à la fin du tour (onFinal,
// midTurn=false) ou PENDANT une boucle d'outils encore ouverte (onToolAcks,
// midTurn=true — cf. dispatchSend) : la capture faite avant `runConversation`
// (dispatchSend) ne voit ni les tool-acks ni la réponse assistant produits
// pendant la boucle d'outils, ce qui sous-évaluait durablement le compteur —
// potentiellement plusieurs tours d'affilée si un outil renvoie beaucoup de
// volume — jusqu'à la fin de l'échange complet (bug payé : écart ~50% vs un
// reload qui recalcule sur le thread complet). Rejouer aussi à CHAQUE tour
// d'outils (pas seulement en fin d'échange) rend la pilule/le drawer
// représentatifs en continu, y compris à mi-échange. `matches` = les résumés
// effectivement injectés à CE tour (reçus en paramètre de dispatchSend, non
// simulables après coup — audit §9). expandThread tolère un thread se
// terminant par un groupe de tool-acks sans réponse assistant qui le clôt
// (tour en cours) : pas de lookahead exigeant une suite.
function recomputeLastContextManifest(matches, midTurn, localNotes) {
  const sysParts = systemMessageParts();
  const dynParts = contextBlockParts(matches, undefined, localNotes);
  const threadMsgs = expandThread(resolveRecallImages(resolveResourceRefs(currentThread)));
  _lastContextManifest = contextManifestFrom(sysParts, dynParts, threadMsgs);
  _lastContextManifestMidTurn = !!midTurn;
}

// Calibre `_lastContextManifest` sur l'usage réel du tour qui vient de
// terminer (Bbis) — appelée APRÈS recomputeLastContextManifest (estimé pur),
// jamais avant : la séparation reste nette entre « rejeu du thread » (estimé)
// et « calibrage sur l'API » (passe optionnelle). `usage` null (backend sans
// stream_options, ex. beaucoup de configs Ollama) → no-op, scaleManifestToUsage
// renvoie déjà le manifeste inchangé dans ce cas. Dernier tour reçu :
// chaque appel écrase, jamais de somme entre tours.
function applyUsageToLastManifest(usage) {
  if (!usage || !_lastContextManifest) return;
  _lastContextManifest = scaleManifestToUsage(_lastContextManifest, usage);
}

// Mesures d'une réponse qui vient de finir, posées sur son message. Appelée
// APRÈS l'ajout du message au fil et AVANT la persistance, par toutes les
// fins de génération (envoi, agent, parent réveillé). Le décompte est mesuré
// avec le contexte de la GÉNÉRATION : elle peut finir hors écran.
function noteResponseMeasures(gen, msg, meta) {
  const m = meta || {};
  if (m.metrics) msg.metrics = m.metrics;
  delete msg.ctx;
  if (!m.usage || !(m.usage.prompt_tokens > 0)) return;
  const ctx = { convId: gen.convId, spaceId: gen.spaceId };
  const manifest = contextManifestFrom(systemMessageParts(ctx), contextBlockParts([], gen.model, undefined, ctx),
    expandThread(resolveRecallImages(resolveResourceRefs(gen.thread))), ctx);
  msg.ctx = { in: m.usage.prompt_tokens, base: contextBaseChars(manifest) };
}

// ── Navigation entre conversations ──────────────────────────────────────────
// Pur : projette les messages persistés (conv.messages) vers currentThread
// (whitelist ACK_COPY_FIELDS pour les acks, champs affichables sinon). Extrait
// pour être appelé APRÈS l'await de openConversation (cf. ci-dessous).
function projectConvMessages(conv) {
  return ((conv && conv.messages) || []).filter(Boolean).map(m => {
    if (isAckRole(m.role)) {
      // Whitelist unique ACK_COPY_FIELDS (utils.js) — ne plus jamais énumérer
      // les champs à la main ici.
      return copyAckFields(m, { role: m.role });
    }
    const o = { role: m.role, content: m.content, model: m.model };
    if (m.server) o.server = m.server;   // provenance (serveur API), assistant uniquement
    if (m.ts) o.ts = m.ts;
    if (m.reasoning) o.reasoning = m.reasoning;
    if (m.truncated) o.truncated = true;   // réponse incomplète (feature C)
    // littéral (slash-commande skill). Normalise l'ancien champ `display` (données
    // de test antérieures au renommage) vers `displayText` à la lecture.
    if (m.displayText != null) o.displayText = m.displayText;
    else if (m.display != null) o.displayText = m.display;
    if (m.attachments) o.attachments = m.attachments;   // pièces jointes (user uniquement, brief A)
    if (m.quotes) o.quotes = m.quotes;   // passages cités (user uniquement, annotations.js)
    // Message de réveil d'agent (lot X-1) : le discriminant d'AFFICHAGE
    // porté par la bulle user authentique. Cette projection est une WHITELIST —
    // un champ absent d'ici ne survit pas à la persistance, donc pas au reload.
    // Sans cette ligne, le message se relit comme une bulle user ordinaire :
    // rien ne casse, aucun test pur ne le voyait, et X-3 stylerait un champ qui
    // n'existe plus au rechargement (project_ack_field_whitelists, même motif
    // que la projection méta de listAllConversations).
    if (m.agentResult) o.agentResult = m.agentResult;
    // Tokens récupérés par une compaction, affichés par son séparateur dans le
    // fil. Même raison que la ligne du dessus : whitelist, donc un champ absent
    // d'ici ne survit pas au reload. Il faut la ligne dans les DEUX sens du
    // voyage (lecture `projectConvMessages` / écriture `projectThreadToMessages`) :
    // n'en faire qu'un perdrait le chiffre à l'aller ou au retour.
    // `!= null` et non truthy : un gain nul est une information (le geste a eu
    // lieu et n'a rien rapporté), pas une absence de mesure.
    if (m.reclaimed != null) o.reclaimed = m.reclaimed;
    if (m.metrics) o.metrics = m.metrics;   // durée, débit, coût (assistant uniquement)
    if (m.ctx) o.ctx = m.ctx;   // décompte réel du contexte à cette réponse (keptUsageFor)
    return o;
  });
}

// Jeton de séquence. openConversation contient un `await`
// (loadConversationResources) ; un second appel (ex. deux conv-updated
// multi-onglets rapprochés) peut démarrer pendant cet await. DEUX invariants :
//  1. On (re)lit conv.messages APRÈS l'await, jamais avant : sinon un
//     saveConversation d'un pair survenu PENDANT l'await (typiquement la réponse
//     assistant persistée juste après conv-generation-ended) serait ignoré — le
//     thread resterait figé sur l'état d'avant, et la dernière réponse
//     n'apparaîtrait jamais en live (visible seulement après navigation). C'était
//     LE bug multi-onglets « toujours en retard d'un tour ».
//  2. Un appel devenu obsolète pendant son await (un openConversation plus
//     récent a démarré) abandonne avant de toucher currentThread/DOM : le plus
//     récent, qui relira le storage le plus frais, gagne. Le départ vers
//     l'accueil (`resetToEmpty`) le rend obsolète aussi : sans quoi l'ouverture
//     en vol finit par-dessus l'accueil, et la conversation créée au premier
//     envoi hérite du mode `local` de la quittée (lot AY).
let _openConvSeq = 0;
async function openConversation(id, reveal) {
  if (!loadConversation(id)) return;   // existence seulement ; le contenu est relu après l'await
  const mySeq = ++_openConvSeq;
  // Soft-lock : signaler le changement de conv affichée aux autres onglets,
  // SEULEMENT sur un vrai switch. Une re-hydratation (récepteur `rehydrate`
  // rappelle openConversation sur la MÊME conv) ne doit pas émettre closed/opened
  // ni vider le peer state — d'où le garde `id !== currentConvId`.
  const switching = id !== currentConvId;
  if (switching) {
    onDockConversationChange();   // dock.js : le détail d'un appel se ferme
    // Les bilans d'allègement décrivent un geste fait sur la conversation qu'on
    // QUITTE : les laisser les collerait au hint de la suivante, avec le drawer
    // ouvert. Sous `switching` à dessein — une re-hydratation rappelle
    // openConversation sur la MÊME conv et ne doit rien effacer.
    clearReclaimReports();
    // Même raison pour l'avis « compaction annulée » : il décrit un geste fait
    // sur la conversation qu'on quitte.
    clearCompactionUndoneBanner();   // ui.js
    announceConvClosed(currentConvId);   // quitte l'ancienne (no-op si null)
    resetPeerState();                    // repart d'un set vide pour la nouvelle
    // On quitte une conversation qui génère (lot T-1b) : la génération perd
    // l'écran mais CONTINUE. Débranchement AVANT l'await : les hooks doivent
    // cesser d'écrire dans un DOM qui va être vidé dès maintenant, pas
    // seulement après le chargement des ressources de la conv d'arrivée.
    detachGenerationFromScreen(streamGenerationFor(currentConvId));
    // Du contenu non vu dans la conversation qu'on quitte devient un non-lu de
    // sidebar : tant qu'on y était, le bouton « aller tout en bas » suffisait à
    // le dire ; en partant, il n'y a plus de surface pour l'annoncer. AVANT
    // l'await, comme le débranchement, et sur `currentConvId` — après, il
    // désigne la conversation d'ARRIVÉE.
    carryThreadUnseenToBadge(currentConvId);
  }
  currentConvId = id;
  onAsideConversationShown();   // aside.js : l'aparté suit la conversation affichée
  onAnnotationsScreenChanged();   // annotations.js : les passages en attente aussi
  clearThreadTailSpace();   // espace de la bulle envoyée : propre à la conversation quittée
  // Réchauffe les messages en étage 2 (lot U-1) AVANT la relecture post-await :
  // une conversation froide sort de loadConversation avec `messages: []`. Même
  // bloc await que les ressources — le jeton _openConvSeq couvre les deux.
  const opened = await Promise.all([
    loadConversationResources(id),   // peuple le session cache avant renderThread
    warmConversation(id),
    loadBranchRecordSafe(id),        // suites écartées (branches.js)
  ]);
  // Un openConversation plus récent a pris la main pendant l'await : abandonner
  // avant toute écriture d'état/DOM (invariant 2).
  if (mySeq !== _openConvSeq) return;
  // (Re)lecture APRÈS l'await (invariant 1) : capte un saveConversation survenu
  // entre-temps (réponse d'un pair persistée après -ended).
  const conv = loadConversation(id);
  if (!conv) return;   // supprimée pendant l'await
  // Rebranchement sur une génération en vol (lot T-1a) — lu APRÈS l'await, comme
  // le reste (invariant read-after-await, piège 24) : une génération peut avoir
  // démarré ou fini pendant loadConversationResources.
  //
  // Si cette conversation génère, son thread de travail (gen.thread) est en
  // AVANCE sur le storage : l'unique écriture d'un échange a lieu dans
  // onFinal, donc les acks et bulles du tour courant n'y sont pas encore.
  // Relire le storage effacerait visuellement le tour en cours. On adopte donc
  // la MÊME référence de tableau, pas une copie : les mutations des hooks
  // restent directement visibles par renderThread, exactement comme si la
  // génération n'avait jamais quitté l'écran.
  // `streamGenerationFor` : seule une génération de stream porte un thread de
  // travail en avance sur le storage. Une compaction mute `currentThread` en
  // place — adopter « son » thread serait adopter celui qu'on a déjà, et
  // `setSending(!!gen)` plus bas mettrait le composer en mode stop avec un
  // bouton qui n'interrompt rien.
  setCurrentBranchRecord(id, opened[2]);
  const gen = streamGenerationFor(id);
  currentThread = gen ? gen.thread : projectConvMessages(conv);
  currentConvModel = conv.model || '';
  currentConvServerId = convServerIdOf(conv);
  if (switching && activeTarget().lost) toastConvServerMissing(id);
  currentConvReasoningEffort = conv.reasoningEffort || '';
  // Sélection MCP de la conversation affichée : sa liste propre, ou `null` pour
  // « suit les défauts globaux » quand elle n'en porte pas. Copie défensive
  // (`.slice`) : la variable d'écran ne doit jamais aliasing le record chargé.
  currentConvMcpDisabled = Array.isArray(conv.mcpDisabled) ? conv.mcpDisabled.slice() : null;
  // Mode `local` : celui du record (un agent suit sa racine, lue par
  // `localStateFor` : la variable d'écran ne vaut que pour une racine).
  currentConvLocal = isRootConversation(conv) ? localStateOfConv(conv) : null;
  currentConvLibraryMode = isRootConversation(conv) ? normalizeLibraryMode(conv.libraryMode) : null;
  currentConvContextExcluded = isRootConversation(conv) ? normalizeContextExcluded(conv.contextExcluded) : null;
  needTitle = !conv.title;   // conversation rouverte sans titre (streaming arrêté, etc.) : retitrer à la reprise
  // convLabel, pas `conv.title` nu (lot X-1) : un agent n'est jamais titré, son
  // libellé EST son agentIntent. Prédicat unique, partagé avec le bandeau.
  setTitle(convLabel(conv));
  // Un agent n'est pas renommable à la main : son libellé appartient au modèle
  // qui l'a lancé, et le rendre éditable laisserait l'utilisateur écrire dans un
  // champ `title` que rien ne relit (convLabel préfère `title` s'il existe — la
  // saisie « prendrait » visuellement, puis figerait un libellé concurrent de
  // l'intent affiché partout ailleurs dans les acks).
  setTitleEditableForConv(conv);
  syncAgentBanner(conv);
  // Rebranchement de l'AFFICHAGE (lot T-1b) : attachGenerationToScreen rend
  // l'historique par renderThread — le même chemin que le reload — puis rouvre
  // une bulle vive pour la suite du tour en cours. Sans génération, rendu normal.
  // Lot T-2 : ouvrir la conversation SUFFIT à la marquer lue. Avant
  // renderConvList, pour que la liste soit rendue une seule fois, déjà à jour.
  //
  // Reste vrai avec le non-lu issu du non-vu (`carryThreadUnseenToBadge`) :
  // toute réouverture atterrit au FOND (`scrollBottom(true)` en fin de
  // renderThread, et de attachGenerationToScreen pour une conv qui génère
  // encore). Ouvrir EST donc atteindre le fond, et l'acquittement des deux
  // porteurs se fait de lui-même par ackThreadContentSeen au premier scroll.
  // Une exception « ne pas marquer lu si non-vu » a été écrite ici puis
  // retirée : elle décrivait un acquittement différé qui n'a jamais lieu.
  markConvRead(id);
  rerenderCurrentThread();
  renderConvList();
  syncSpaceUI();
  // L'écran passe d'une conv qui génère à une qui ne génère pas (ou l'inverse) :
  // composer, bouton stop et mode file des interjections suivent la conv
  // AFFICHÉE, pas « une génération tourne quelque part ». Sans cet appel, le
  // composer resterait en mode « stop » sur une conversation inerte.
  setSending(!!gen, gen && gen.stopRequested, gen && gen.phase, gen && gen.phaseVariant, gen && gen.phaseGoal);
  // File d'interjections (X-1e) : le rail montre celle de la conversation qu'on
  // vient d'afficher — vide si elle n'en a pas. APRÈS setSending, qui remet le
  // composer dans le mode de CETTE conversation.
  renderInterjectionRail();
  // Question d'un serveur MCP en attente (lot AY) : celle de la conversation
  // affichée a sa carte dans le fil (rerenderCurrentThread l'a repeinte), celle
  // qu'on quitte passe en toast.
  syncMcpQuestionSurfaces();
  // Lecture seule (X-1e) : un agent dont le travail est terminé ne reçoit plus
  // de message. Recalculé ici parce que la cause dépend de la conversation
  // AFFICHÉE, contrairement au readonly cross-onglets qui dépend des pairs.
  applyReadonlyState();
  // Même dépendance à la conversation affichée, autre décision : laquelle des
  // deux surfaces annonce une compaction en vol (cf. syncCompactionActivitySurface).
  syncCompactionActivitySurface();
  // Ouverture depuis hors de la sidebar (palette, lien conv_ref du fil…) : ramener la conv
  // fraîchement chargée dans la liste visible, même sidebar masquée (reveal),
  // centrée pour ne pas la coller au bord.
  if (reveal) revealActiveConv('center');
  // Buts des appels d'outils d'avant l'étiqueteur (lot AW) : une fois pour
  // toutes, en arrière-plan.
  maybeBackfillStepLabels(id);
  syncModelUI();
  syncReasoningUI();
  syncMcpSelectorUI();   // libellé + visibilité du sélecteur MCP de la conversation qu'on affiche
  _lastContextManifest = null;   // switch de conv : le dernier envoi réel ne s'applique plus, retombe sur simulation
  syncContextCounter();
  // Soft-lock : annoncer la conv nouvellement affichée (déclenche le
  // handshake côté pairs qui l'affichent déjà). Seulement sur un vrai switch.
  if (switching) announceConvOpened(id);
}

function resetToEmpty() {
  // Une ouverture en vol (`init` rouvre sans `await` au rechargement) abandonne
  // à son retour d'await, avant toute écriture d'écran (invariant 2 d'openConversation).
  ++_openConvSeq;
  clearCompactionUndoneBanner();   // l'avis décrit la conversation qu'on quitte (ui.js)
  // Soft-lock : on quitte la conv affichée (le cas échéant) vers l'accueil.
  if (currentConvId) { announceConvClosed(currentConvId); resetPeerState(); onDockConversationChange(); }
  // L'écran part à l'accueil : une génération en vol sur la conv quittée perd
  // sa bulle (vidée juste en dessous) mais continue (lot T-1b).
  detachGenerationFromScreen(streamGenerationFor(currentConvId));
  // Départ vers l'accueil : même report du non-vu qu'au switch de conversation
  // (openConversation), ce chemin ne passant pas par lui. Avant la mise à null.
  carryThreadUnseenToBadge(currentConvId);
  currentConvId = null;
  onAsideConversationShown();
  onAnnotationsScreenChanged();
  clearThreadTailSpace();
  // L'accueil ne génère jamais : le composer doit sortir du mode « stop » même
  // si la conversation qu'on quitte, elle, génère encore (symétrique du
  // setSending d'openConversation — sans lui le bouton reste un stop inerte).
  setSending(false);
  // L'accueil n'a pas de file (X-1e) : le rail se vide, les puces éventuelles de
  // la conversation quittée restent dans sa file, pas à l'écran.
  renderInterjectionRail();
  syncMcpQuestionSurfaces();   // une question de la conversation quittée passe en toast
  // Lecture seule (X-1e) : recalcul APRÈS `currentConvId = null`, jamais avant.
  // `resetPeerState()` plus haut appelle déjà `applyReadonlyState`, mais il
  // s'exécute alors que `currentConvId` désigne ENCORE la conversation qu'on
  // quitte — quitter un agent terminé pour l'accueil y laissait donc le verrou
  // posé, et plus rien ne le levait : composer mort sur l'écran d'accueil.
  // L'ordre est la garde ; ce second appel est celui qui voit l'état final.
  applyReadonlyState();
  // Départ vers l'accueil : une compaction en vol n'a plus d'écran, donc la
  // pilule prend le relais et l'indicateur de fond s'efface.
  syncCompactionActivitySurface();
  currentThread = [];
  currentConvModel = '';   // nouvelle conversation → serveur et modèle par défaut
  currentConvServerId = '';
  currentConvReasoningEffort = '';   // nouvelle conversation → reasoning_effort par défaut
  currentConvMcpDisabled = null;     // nouvelle conversation → suit les défauts globaux du sélecteur MCP
  currentConvLocal = null;           // nouvelle conversation → « Demander », sans mémoire d'une conversation à l'autre
  currentConvContextExcluded = null; // nouvelle conversation → contexte complet
  currentConvLibraryMode = null;     // nouvelle conversation → hérite du mode de bibliothèque de son Espace
  needTitle = false;
  // Titre du welcome courant AVANT vidage : Nouvelle conversation répétée depuis
  // l'écran d'accueil re-tire un accueil DIFFÉRENT (changement visible).
  const prevWelcome = ($('thread').querySelector('.welcome-screen .welcome-title') || {}).textContent || '';
  $('thread').innerHTML = '';
  // Carte de question détruite avec le thread : le voile suit le DOM.
  syncConfirmOverlay();
  showWelcome(prevWelcome || undefined);
  setTitle('');
  // L'accueil n'est pas un agent : bandeau masqué, titre réouvert à l'édition.
  // Sans ces deux lignes, quitter un agent par « Nouvelle conversation »
  // laisserait son bandeau et son titre verrouillé sur un écran vide — le
  // chemin ne passe pas par openConversation, qui les repose.
  setTitleEditableForConv(null);
  syncAgentBanner(null);
  syncConvDownloadBtn();
  renderConvList();
  // Le compteur d'agents dépend de « la conv affichée génère-t-elle ? »
  // (lot T-2bis) : partir à l'accueil fait passer une génération unique hors
  // écran, donc de masquée à affichée. syncSpaceUI n'est pas appelé ici (le
  // Space ne change pas), d'où l'appel direct.
  syncAgentCount();
  // Même motif pour la pastille du hamburger, qui exclut la conversation
  // AFFICHÉE : quitter une conversation active pour l'accueil la fait passer
  // de « sous les yeux » à « ailleurs », donc de tue à annoncée. Sans cet
  // appel, elle resterait muette jusqu'au prochain syncSpaceUI.
  syncActivityBadges();
  syncModelUI();
  syncReasoningUI();
  syncMcpSelectorUI();   // accueil : défauts globaux, pilule masquée si aucune carte MCP activée
  // L'accueil ne défile pas : aucun `scroll` ne viendra rafraîchir le bouton
  // « aller tout en bas », qui resterait donc affiché avec l'état du fil
  // qu'on vient de quitter. openConversation n'a pas ce défaut (son
  // `scrollBottom(true)` final synchronise) ; ce chemin-ci doit le faire
  // explicitement.
  syncScrollBottomBtn();
  _lastContextManifest = null;
  syncContextCounter();
}

// POINT D'ENTRÉE UNIQUE d'un changement de conversation déclenché par
// l'utilisateur — sidebar, palette, lien d'ack `conv_ref`, lien d'ack d'agent,
// bandeau d'agent vers son parent. Il porte trois choses qu'`openConversation`
// n'a pas à connaître : le résumé de la conversation quittée, le réarmement du
// timer d'inactivité, et la fermeture de la sidebar mobile.
//
// Appeler `openConversation` directement depuis un point de navigation laisse
// donc tomber la conversation qu'on quitte, silencieusement — c'était le cas des
// liens d'ack et du bandeau d'agent, quatre chemins qui contournaient tout ceci.
// `openConversation` reste réservé aux ré-hydratations (récepteur de synchro),
// qui ne quittent aucune conversation.
function selectConv(id, reveal) {
  closeSettings();   // un toast ou la palette y mènent aussi : le fil doit se voir
  if (id === currentConvId) {
    // Déjà ouverte : rien à charger, mais un appel « reveal » (palette) doit
    // quand même ramener la conv en vue (centrée, comme à l'ouverture).
    if (reveal) revealActiveConv('center');
    return;
  }
  const leaving = currentConvId;
  openConversation(id, reveal);
  settleConversation(leaving);   // résumé et mémoire de la conversation quittée (arrière-plan)
  armIdleSummaryTimer();
  if (isMobileLayout()) closeSidebarMobile();
}

// Déplacement effectif du lot sélectionné (brief Cter). Mutation UNIQUE
// de conv.spaceId via une écriture ciblée par id (persistConversationField :
// jamais `messages`, absents en RAM pour une conversation froide). Résumés,
// souvenirs et pièces jointes suivent automatiquement : ils scopent par convId,
// jamais par une copie côté Space.
function moveSelectedConversations(targetSpaceId) {
  if (!targetSpaceId || !_moveSelection.size) return;
  // RE-VÉRIFICATION au commit (lot X-1) : la case grisée est posée au rendu
  // de la liste, mais un agent peut DÉMARRER pendant que le mode sélection est
  // ouvert — la fenêtre de réentrance signalée par X-a. Sans cette relecture, la
  // garde tiendrait sur l'état au moment du rendu, pas sur l'état au moment de
  // l'écriture (project_await_reentrancy_guard, même famille).
  const selected = Array.from(_moveSelection).filter(id => !hasWorkingAgent(id));
  if (!selected.length) { exitMoveMode(); return; }
  // Les enfants INERTES suivent leur parent (X-a) : un agent dont le spaceId ne
  // correspondrait plus à celui de son parent continuerait de répondre dans
  // l'ancien référentiel — précisément la violation d'herméticité du piège 18.
  // La combinaison refus (enfant actif) + emport (enfant inerte) supprime la
  // fenêtre au lieu de la garder sous une garde subtile.
  const allConvs = listAllConversations();
  const ids = [];
  for (const id of selected) {
    ids.push(id);
    for (const child of agentChildrenOf(id, allConvs)) ids.push(child.id);
  }
  // Écriture ciblée par id déplacé : seule la métadonnée `spaceId` bouge, et
  // persistConversationField ne touche jamais `messages` (une conversation
  // froide n'a pas les siens en RAM — les écraser la viderait).
  noteConversationsLeaving(ids, Date.now());   // memory-auto.js, avant que l'Espace quitté soit perdu
  for (const id of ids) persistConversationField(id, { spaceId: targetSpaceId });
  // Post-commit (piège 24) : un conv-updated par id déplacé (nouveau spaceId).
  // Le récepteur coalesce le re-render de liste via sa file (réception) ; l'herméticité
  // de Space est tranchée à la réception (spaceConvIds, piège 18).
  for (const id of ids) syncPost('conv-updated', { convId: id, spaceId: targetSpaceId });

  // Follow post-déplacement : seulement si la conversation ouverte fait partie du lot
  // déplacé — sinon rien ne bouge pour elle (audit §3, décision Julien
  // 2026-07-07 : pas de cas ambigu, le follow est borné à son propre cas).
  const shouldFollow = currentConvId && ids.includes(currentConvId);
  exitMoveMode();
  if (shouldFollow) followSpace(targetSpaceId);
  else renderConvList();
}

// `keepPage` : vrai pour la page d'un Espace (openSpacePage) ; « Nouvelle » ramène
// Général à son accueil épuré.
function newConversation(keepPage) {
  if (keepPage !== true) _spacePageWanted = false;
  closeSettings();   // elle couvrirait l'accueil demandé (palette, raccourci)
  const leaving = currentConvId;
  resetToEmpty();
  const ta = $('composer-text');
  if (ta && !ta.disabled) ta.focus();
  settleConversation(leaving);   // résumé et mémoire de la conversation quittée (arrière-plan)
  armIdleSummaryTimer();
}

// Clic sur le logo ou le mot MIAOU (barre latérale, ou topbar quand elle est
// fermée) : une conversation neuve sur l'accueil épuré de Général, d'où qu'on parte.
function goHome() {
  if (activeSpaceId === DEFAULT_SPACE_ID) newConversation();
  else {
    pickSpace(DEFAULT_SPACE_ID);   // vide le fil et résume la conversation quittée
    const ta = $('composer-text');
    if (ta && !ta.disabled) ta.focus();
  }
  if (isMobileLayout()) closeSidebarMobile();
}

function togglePin(id) {
  toggleConversationPin(id);
  renderConvList();
}

// Bouton d'export unique de la topbar (onclick="onExportConv(event)").
// Un seul bouton pour deux formats : HTML par défaut (autonome, embarque les
// traces d'outils), Markdown avec Shift. L'affordance vit dans l'infobulle du
// bouton (`data-tip` statique d'index.html), qui suit Shift pendant qu'on la
// lit (wireExportShiftTip). C'est le clic qui décide du format (`ev.shiftKey`),
// jamais l'état de l'infobulle. Corollaire assumé : sans clavier (tactile), seul
// l'export HTML est atteignable depuis la topbar, le Markdown restant
// accessible par la palette de commandes.
function onExportConv(ev) {
  if (ev && ev.shiftKey) downloadConvMd();
  else exportConvHtml();
}

// Infobulle du bouton d'export sous Shift (lot AH). Avant le lot, l'infobulle
// native ne se rafraîchissait pas sous le pointeur : l'affordance restait
// statique. La bulle MIAOU suit `setTip` en place, d'où l'ajustement.
//
// N'ajuste QUE la bulle AFFICHÉE sur le bouton (`tipShownOn`) : un Shift tapé
// ailleurs (une majuscule dans le composer, pointeur posé sur la topbar) ne
// fait rien apparaître. Tient parce que Shift seul ne masque pas la bulle
// (`tipKeyHides`) : sans cette exemption, la règle « toute frappe masque » l'aurait masquée
// avant ce handler.
// Au relâchement (ou à la perte de focus de la fenêtre, qui avale le keyup), le
// texte de repos est TOUJOURS rétabli, affiché ou non — sans quoi un Shift
// relâché hors du bouton laisserait « Markdown » au prochain survol.
// Shift DÉJÀ enfoncé quand le pointeur arrive : `pointerover` porte `shiftKey`.
// Écouté sur le bouton lui-même, il passe AVANT le listener délégué du module
// (sur document, en bulle) : le module ne tient pas encore le bouton pour
// « sous le pointeur », donc ce setTip change le texte sans rien afficher, et
// la bulle suit son délai normal. Sur document, le même setTip déclencherait
// le réaffichage immédiat sous le pointeur et sauterait le délai à froid.
const EXPORT_TIP_SHIFT = 'Exporter la conversation en Markdown';
let _exportTipRest = null;   // texte de repos, lu une fois sur le data-tip statique

function wireExportShiftTip() {
  const btn = document.querySelector('.conv-dl-btn');
  if (!btn) return;
  _exportTipRest = getTip(btn);
  const restore = () => {
    if (getTip(btn) !== _exportTipRest) setTip(btn, _exportTipRest);
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Shift' && tipShownOn(btn) && getTip(btn) !== EXPORT_TIP_SHIFT) setTip(btn, EXPORT_TIP_SHIFT);
  });
  btn.addEventListener('pointerover', (e) => {
    if (e.shiftKey && getTip(btn) !== EXPORT_TIP_SHIFT) setTip(btn, EXPORT_TIP_SHIFT);
  });
  document.addEventListener('keyup', (e) => { if (e.key === 'Shift') restore(); });
  window.addEventListener('blur', restore);
}

// Exporte la conversation courante en Markdown. Messages visibles (user +
// assistant) ; les acks d'outils ENRICHIS (args+result présents) précédant un
// message assistant sont rendus en trace (formatToolAcksMd) juste avant le
// texte de ce tour — acks legacy (sans args) silencieusement omis, comme avant.
// Appelé depuis la palette de commandes, et depuis le bouton topbar via
// onExportConv() quand Shift est enfoncé.
function downloadConvMd() {
  if (!currentThread || !currentThread.length) return;
  const conv = currentConvId ? loadConversation(currentConvId) : null;
  const title = (conv && conv.title) || 'miaou-conversation';

  const lines = [];
  const refLookups = refMarkerLookups({ convId: currentConvId, spaceId: activeSpaceId });
  let pendingAcks = [];
  for (const m of currentThread) {
    if (isAckRole(m.role)) {
      if (m.args != null) pendingAcks.push(m);   // legacy (sans args) : omis de l'export
      continue;
    }
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const timeStr = m.ts ? ' — ' + formatMessageTime(m.ts, Date.now()) : '';
    const modelStr = (m.role === 'assistant' && m.model) ? ' (' + m.model + ')' : '';
    const label = (m.role === 'user' ? '### Vous' : '### MIAOU' + modelStr) + timeStr;
    lines.push(label);
    lines.push('');
    if (m.role === 'assistant' && pendingAcks.length) {
      lines.push(formatToolAcksMd(pendingAcks));
      lines.push('');
    }
    pendingAcks = [];
    // Export = littéral affiché (displayText) si présent (slash-commande skill),
    // pas le corps de skill injecté dans content. Côté assistant, les marqueurs
    // de référence sont neutralisés : un .md n'a personne pour les résoudre.
    lines.push(m.role === 'user'
      ? withQuotesMarkdown(m, (m.displayText != null ? m.displayText : m.content) || '')
      : neutralizeRefMarkers(m.content || '', 'md', refLookups));
    lines.push('');
    lines.push('---');
    lines.push('');
  }
  downloadFile(exportConvFilename(title, Date.now(), 'md'),
    lines.join('\n').trimEnd() + '\n', 'text/markdown');
}

// Annulation d'un ack : dispatch via ACK_KINDS[kind].undo, qui rend { ok, reason }.
// Les lectures (undo: null) n'ont pas de bouton, donc n'arrivent jamais ici. Reçoit
// l'ENTRÉE et le NŒUD exacts (closure de buildToolAck) : un create et un delete du
// même souvenir partagent le même `entry.id`, donc on ne peut PAS retrouver l'ack
// par id sans ambiguïté.
// Un refus se dit sur la ligne et laisse le bouton : l'ack ne passe « annulé » que
// si l'annulation a eu lieu.
function undoToolAck(entry, wrap) {
  if (!entry || entry.resolved) return;
  const spec = ACK_KINDS[ackKindOf(entry)];
  if (!spec || !spec.undo) return;
  const r = spec.undo(entry);
  const old = wrap && wrap.querySelector('.ack-undo-refused');
  if (old) old.remove();
  if (!r || !r.ok) {
    const btn = wrap && wrap.querySelector('.ack-undo');
    if (btn) btn.after(Object.assign(document.createElement('span'),
      { className: 'ack-undo-refused', role: 'alert', textContent: memoryUndoRefusalText(r && r.reason) }));
    return;
  }
  entry.resolved = true;
  if (wrap) {
    wrap.classList.add('resolved');
    syncMemoryProposalRow(wrap, entry);   // acks.js : l'annulation emporte la proposition
    const btn = wrap.querySelector('.ack-undo');
    if (btn) btn.replaceWith(Object.assign(document.createElement('span'), { className: 'ack-resolved', textContent: 'annulé' }));
  }
  persistCurrent();
}

function deleteConv(id) {
  // Agents enfants (lot X-1, X-c) : résolus AVANT la suppression du parent —
  // après, `parentConvId` pointerait sur un record disparu. Ils sont récupérables
  // dans l'autre ordre, mais celui-ci est le seul qui n'ait pas à l'être.
  const children = agentChildrenOf(id, listAllConversations());
  for (const child of children) {
    // ABORT ACTIF, pas passif. `persistGeneration` ne ressuscite pas une
    // conversation supprimée (piège 20) donc rien ne se corromprait — mais
    // l'agent CONTINUERAIT à tourner et à consommer, en silence, pour un parent
    // qui n'existe plus. Laisser la persistance échouer sans bruit n'est pas une
    // garde, c'est une fuite.
    abortStream(child.id);
  }
  // La conversation elle-même (relecture M1-2) : une génération qui attend la
  // réponse à une question de son serveur (lot AY) ne finirait jamais — toast
  // persistant sans action, pastilles allumées. Questions abandonnées d'abord
  // (abortStream ne le fait pas quand un stream est en cours), puis arrêt.
  if (typeof cancelMcpQuestions === 'function') cancelMcpQuestions(id);
  abortStream(id);
  dropAside(id);   // aside.js : sa requête en vol comprise
  dropAnnotations(id);
  deleteConversation(id);
  deleteSummaryEntry(id);   // l'index de résumé devient orphelin sinon
  dropMemoryConversation(id);   // memory.js — ses citations, pas les souvenirs
  deleteResourcesByConversation(id).catch(function() {});   // cascade IDB (hard-delete)
  clearAttachmentPushState(id);   // libère l'état de push MCP scopé à la conversation
  clearResourcePushState(id);     // idem pour les res_… (lot K, même scope conversation)
  // Cascade : un agent est supprimé AVEC son parent (X-c). Récursion volontaire
  // par le même point d'entrée — la profondeur est bornée à 1 (X-b), et passer
  // par deleteConv garantit que ses ressources et son index suivent le même
  // chemin que ceux d'une conversation ordinaire.
  for (const child of children) deleteConv(child.id);
  if (id === currentConvId) resetToEmpty();
  else renderConvList();
}

// Cause (b) du readonly : conversation d'agent dont le travail est terminé.
// UN prédicat, dérivé de `agentStatus` (agents.js) qui est lui-même LA source
// de vérité du statut — `running` dérivé du registre de générations, sinon un
// des cinq statuts terminaux. Aucune exception parmi eux : `done`, `exhausted`,
// `aborted`, `stopped` et `error` ont tous en commun que deliverAgentResult a
// notifié le parent et que la génération est finie. Distinguer ici ferait un
// deuxième prédicat de statut d'agent, concurrent du premier.
function isFinishedAgentConv(convId) {
  if (!convId) return false;
  if (!isAgentConversation(loadConversation(convId))) return false;
  return agentStatus(convId) !== 'running';
}

// Crée la conversation à la volée au premier envoi (pas avant). Stampée dans
// le Space actif (seul point de création — brief C, UI).
function ensureConversation() {
  if (currentConvId) return;
  const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const manualTitle = $('conv-title').textContent.trim();
  const conv = { id, title: manualTitle, timestamp: Date.now(), messages: [], spaceId: activeSpaceId };
  // Mode `local` choisi avant le premier message : il n'existait qu'à l'écran.
  if (currentConvLocal && !localStateIsDefault(currentConvLocal)) {
    conv.localMode = normalizeLocalMode(currentConvLocal.mode);
    conv.localGrants = normalizeLocalGrants(currentConvLocal.grants);
    if (currentConvLocal.network === true) conv.localNetwork = true;
  }
  // Mode de la bibliothèque choisi avant le premier message, de même.
  if (currentConvLibraryMode) conv.libraryMode = currentConvLibraryMode;
  // Sections retirées du contexte avant le premier message, de même.
  if (currentConvContextExcluded && currentConvContextExcluded.length) conv.contextExcluded = currentConvContextExcluded.slice();
  saveConversation(conv);
  currentConvId = id;
  currentThread = [];
  onAsideConversationShown();   // aside.js : comme openConversation, sinon son brouillon suivrait ailleurs
  needTitle = !manualTitle;   // titre déjà saisi → pas d'auto-titrage
  renderConvList();
}

// Pur : projette un thread de travail (currentThread ou gen.thread) vers la
// forme persistée (conv.messages). Réciproque de projectConvMessages. Extrait
// du corps de persistCurrent (lot T-1a) pour être partagé avec
// persistGeneration : les deux chemins d'écriture — écran et génération
// détachée — doivent produire des messages STRICTEMENT identiques, sinon une
// conversation persistée par une génération de fond divergerait de la même
// conversation persistée depuis l'écran. Une seule formule, testable QuickJS.
function projectThreadToMessages(thread) {
  return (thread || []).map(m => {
    if (isAckRole(m.role)) {
      // Whitelist unique ACK_COPY_FIELDS (utils.js) — ne plus jamais énumérer
      // les champs à la main ici.
      return copyAckFields(m, { role: m.role });
    }
    const o = { role: m.role, content: m.content };
    if (m.model) o.model = m.model;
    if (m.server) o.server = m.server;   // provenance (serveur API), assistant uniquement
    if (m.ts) o.ts = m.ts;
    if (m.reasoning) o.reasoning = m.reasoning;
    if (m.truncated) o.truncated = true;   // réponse incomplète (feature C)
    if (m.displayText != null) o.displayText = m.displayText;   // littéral (slash-commande skill)
    if (m.attachments) o.attachments = m.attachments;   // pièces jointes (user uniquement, brief A)
    if (m.quotes) o.quotes = m.quotes;   // passages cités (user uniquement, annotations.js)
    // Message de réveil d'agent (lot X-1) : le discriminant d'AFFICHAGE
    // porté par la bulle user authentique. Cette projection est une WHITELIST —
    // un champ absent d'ici ne survit pas à la persistance, donc pas au reload.
    // Sans cette ligne, le message se relit comme une bulle user ordinaire :
    // rien ne casse, aucun test pur ne le voyait, et X-3 stylerait un champ qui
    // n'existe plus au rechargement (project_ack_field_whitelists, même motif
    // que la projection méta de listAllConversations).
    if (m.agentResult) o.agentResult = m.agentResult;
    // Tokens récupérés par une compaction, affichés par son séparateur dans le
    // fil. Même raison que la ligne du dessus : whitelist, donc un champ absent
    // d'ici ne survit pas au reload. Il faut la ligne dans les DEUX sens du
    // voyage (lecture `projectConvMessages` / écriture `projectThreadToMessages`) :
    // n'en faire qu'un perdrait le chiffre à l'aller ou au retour.
    // `!= null` et non truthy : un gain nul est une information (le geste a eu
    // lieu et n'a rien rapporté), pas une absence de mesure.
    if (m.reclaimed != null) o.reclaimed = m.reclaimed;
    if (m.metrics) o.metrics = m.metrics;   // durée, débit, coût (assistant uniquement)
    if (m.ctx) o.ctx = m.ctx;   // décompte réel du contexte à cette réponse (keptUsageFor)
    return o;
  });
}

// `mutateBranches` : cf. persistConversation (storage.js).
function persistCurrent(mutateBranches) {
  if (!currentConvId) return;
  const conv = loadConversation(currentConvId) || { id: currentConvId, timestamp: Date.now() };
  conv.messages = projectThreadToMessages(currentThread);
  if (!conv.timestamp) conv.timestamp = Date.now();
  conv.updatedAt = Date.now();
  if (currentConvModel) conv.model = currentConvModel; else delete conv.model;
  if (currentConvServerId) conv.serverId = currentConvServerId; else delete conv.serverId;
  if (currentConvReasoningEffort) conv.reasoningEffort = currentConvReasoningEffort; else delete conv.reasoningEffort;
  // Sélection MCP : même règle que persistGeneration — on ne pose la copie
  // d'écran que sur une conversation qui n'en porte pas encore. Une sélection
  // déjà enregistrée (par le sélecteur ou un tour antérieur) reste intacte.
  if (!Array.isArray(conv.mcpDisabled) && Array.isArray(currentConvMcpDisabled)) conv.mcpDisabled = currentConvMcpDisabled.slice();
  // N'écrit AUCUN titre, et ne doit jamais en écrire. Le libellé d'attente
  // existe depuis le lot AA (`snippet`), mais il vit sur la MÉTA — écrit une
  // fois par maybeWriteSnippet via persistConversationField, jamais par cette
  // fonction, qui persiste les messages. Y ajouter une écriture de titre
  // ouvrirait un second écrivain du libellé, concurrent des trois niveaux de
  // titrage.
  saveConversation(conv, mutateBranches);
  renderConvList();
}

// ── Titre éditable ──────────────────────────────────────────────────────────
function wireTitleEditing() {
  const titleEl = $('conv-title');
  titleEl.addEventListener('focus', () => {
    titleBefore = titleEl.textContent;
    requestAnimationFrame(() => placeCaretEnd(titleEl));
  });
  titleEl.addEventListener('keydown', onTitleKey);
  titleEl.addEventListener('blur', onTitleBlur);
}
function onTitleKey(e) {
  if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.target.textContent = titleBefore; e.target.blur(); }
}
function onTitleBlur(e) {
  const el = e.target;
  const t = el.textContent.trim();
  if (!t) {
    el.textContent = titleBefore;
    document.title = documentTitleFor(titleBefore, isStandaloneDisplay());
    return;
  }
  document.title = documentTitleFor(t, isStandaloneDisplay());
  if (currentConvId) {
    needTitle = false;   // titre fixé manuellement : on ne le régénère plus
    const conv = loadConversation(currentConvId);
    // `autoTitled: false` explicite, jamais l'omission : la conversation peut
    // porter le marqueur d'un titrage automatique antérieur, que cette saisie
    // doit effacer — sinon un retitrage de fin d'échange écraserait ce titre-ci.
    // Sortir du champ sans rien changer passe aussi ici : le titre garde son auteur.
    if (conv) { persistConvTitle(currentConvId, t, false, t === conv.title ? conv.titleBy : undefined); renderConvList(); }
  }
}

// Titre d'une conversation : point d'écriture UNIQUE de ses deux porteurs, la
// conversation et la copie que garde son résumé (drawer, recherche, liste des
// résumés servie au modèle). Seul le renommage manuel tenait la copie à jour :
// un titre généré après le résumé — titrage de fin d'échange, ou titrage qui
// avait échoué puis réussi — laissait le résumé sur l'ancien, souvent vide,
// donc affiché « Nouvelle conversation ». Une tombstone est mise à jour aussi :
// elle garde ses données pour une ré-autorisation.
// `by` : modèle qui l'a rédigé (`authorOf`) ; omis, titre tapé, l'ancienne marque tombe.
function persistConvTitle(convId, title, autoTitled, by) {
  persistConversationField(convId, { title: title, autoTitled: autoTitled, titleBy: by });
  if (convId === currentConvId) syncRetitleTip();
  const entry = getSummaryEntry(convId);
  if (entry && entry.title !== title) saveSummary(convId, Object.assign({}, entry, { title: title }));
}

// Charge la liste des modèles du serveur ACTIF (cache de session) puis met à
// jour l'UI. Échec silencieux : le sélecteur reste masqué, le modèle par défaut
// reste utilisé. Les AUTRES serveurs ne sont pas interrogés ici : leur liste est
// chargée à l'ouverture du sélecteur (loadAllServerModels), pour ne pas payer N
// requêtes au démarrage si le menu n'est jamais ouvert.
async function prefetchModels() {
  const server = activeApiServer();
  try { await loadModelsCached(); } catch (e) { /* sélecteur masqué */ }
  // Le verdict de CE chargement alimente la pastille, au même titre qu'une
  // sonde explicite : c'est le premier contact avec le backend, et sans lui un
  // serveur déjà mort au démarrage laissait la pastille au vert optimiste
  // (`probe: null`) jusqu'au premier retour de focus. `loadModelsCached` ne
  // rejette pas — l'échec vit dans l'entrée de cache, relue APRÈS l'await.
  //
  // Seulement si un serveur est configuré : sans ça on poserait un verdict de
  // panne sur une install neuve, qui doit rester 'unconfigured' (la pastille y
  // envoie aux réglages, pas vers un serveur à attendre).
  if (server) {
    markBackendProbed(Date.now());
    noteBackendProbe(!_modelsEntryOf(server).error, server.id);
  }
  syncModelUI();
}

// ── Sonde de santé du backend API ───────────────────────────────────────────
// Rend la pastille de connexion honnête : avant ce lot elle ne repassait verte
// qu'au prochain ÉCHANGE réussi, donc restait rouge indéfiniment après une
// panne réparée tant qu'on n'envoyait pas de message. Le signal disait « le
// dernier échange a échoué » là où sa forme — une pastille d'état permanente —
// promettait « le backend est joignable ».
//
// La sonde réutilise `/models` (`fetchModels`), déjà appelé au démarrage et à
// chaque changement de serveur, et dont l'échec était jusqu'ici avalé en
// silence par `prefetchModels`. Aucune requête d'un nouveau genre : on branche
// le verdict d'une requête qui existait déjà.
//
// `force: true` est IMPÉRATIF. `loadServerModels` sert un cache de session par
// serveur : sans le forçage, la sonde répondrait « ok » depuis une entrée mise
// en cache AVANT la panne — un vert qui ne prouve rien, précisément le défaut
// qu'on corrige. Le succès rafraîchit le cache au passage.
async function probeBackend() {
  const server = activeApiServer();
  if (!server) { noteBackendProbe(false); return; }
  markBackendProbed(Date.now());
  // Ne rejette jamais : l'échec est mémorisé dans l'entrée de cache, qu'on relit
  // APRÈS l'await — un instantané pris avant serait celui de l'état précédent.
  await loadServerModels(server, true);
  const entry = _modelsEntryOf(server);
  noteBackendProbe(!entry.error, server.id);
  syncModelUI();
}

// Sonde au retour de l'utilisateur, si l'état courant le justifie
// (`shouldProbeBackend` : jamais en 'unconfigured', sans délai en 'down',
// throttlé en 'ok'). Même paire de signaux que `recheckMcpServers`, et pour la
// même raison : `visibilitychange` ne couvre que le changement d'onglet, alors
// qu'on relance un backend en console sans jamais cacher la fenêtre.
function maybeProbeBackend() {
  if (!backendProbeDue(Date.now())) return;
  probeBackend();
}

// ── Serveurs MCP distants : orchestration ────────────────────────────────────
// Connecte (handshake + tools/list) tous les serveurs activés. Fire-and-forget,
// encadré par l'indicateur d'activité. Échec d'un serveur = dégradation gracieuse
// (ses outils n'apparaissent pas), les autres tiennent (dégradation gracieuse).
async function reconnectMcpServers() {
  const servers = listEnabledMcpServers();   // storage.js
  if (!servers.length) return;
  await runBackgroundTask('connexion MCP…', () => Promise.all(servers.map(s => connectMcpServer(s))));
  renderMcpServersIfOpen();
}

// Reconnecte UN serveur à la demande (glyphe de sa carte). Lié par
// addEventListener dans buildMcpCard (closure : nom d'origine + le bouton).
//
// Désarme son propre bouton pendant le handshake : deux clics rapprochés
// lanceraient deux `connectMcpServer` concurrents sur le même serveur, dont le
// second écraserait le statut du premier — le résultat serait juste par
// accident, pas par construction. Le bouton n'est PAS réarmé à la main : le
// `renderMcpServers()` final reconstruit la carte, donc un bouton neuf.
//
// `getMcpServer(name)` et non l'objet capturé à la construction de la carte :
// entre-temps un autre onglet a pu changer l'URL ou le jeton (synchro lot J).
// Un serveur supprimé ou désactivé depuis ne se reconnecte pas.
async function onRefreshMcpCard(name, btnEl) {
  const server = getMcpServer(name);
  if (!server || server.enabled === false) { renderMcpServers(); return; }
  if (btnEl) btnEl.disabled = true;
  try {
    disconnectMcpServer(name);            // session morte : ne pas renvoyer l'id
    await runBackgroundTask('connexion MCP…', () => connectMcpServer(server));
  } finally {
    renderMcpServers();
  }
}

// Persiste une carte serveur (valide → upsert → (re)connecte → re-rend). Lié par
// addEventListener dans buildMcpCard (closure : carte + nom d'origine).
async function onSaveMcpCard(cardEl, originalName) {
  const get = (sel) => { const el = cardEl.querySelector(sel); return el ? el.value : ''; };
  const name = get('.mcp-name').trim();
  const others = loadMcpServers().map(s => s.name).filter(n => n !== originalName);
  const nameErr = validateMcpServerName(name, others);
  if (nameErr) { showCardError(cardEl, nameErr); return; }
  const url = get('.mcp-url').trim();
  if (!url) { showCardError(cardEl, 'URL requise.'); return; }
  const enabledEl = cardEl.querySelector('.mcp-enabled');
  const tmoRaw = parseInt(get('.mcp-timeout'), 10);
  const server = {
    name, url,
    enabled: enabledEl ? enabledEl.checked : true,
    authorization_token: get('.mcp-token'),
    timeout_s: (Number.isFinite(tmoRaw) && tmoRaw > 0) ? tmoRaw : MCP_DEFAULT_TIMEOUT_S,
    toolAllowlist: parseToolFilterList(get('.mcp-allow')),
    toolDenylist: parseToolFilterList(get('.mcp-deny')),
  };
  // Renommage : l'identité est le `name`, on retire l'ancienne entrée + cache.
  // Les approbations de skills suivent la carte (même serveur, renommé).
  if (originalName && originalName !== name) {
    deleteMcpServer(originalName);
    disconnectMcpServer(originalName);
    updateMcpSkillApprovals(all => renameMcpSkillApprovals(all, originalName, name));
    renameMcpSkillSessionApprovals(originalName, name);
  }
  upsertMcpServer(server);
  pruneLocalPairingKeys();    // URL changée : la clef de l'ancienne n'a plus de carte
  disconnectMcpServer(name);
  // Carte désactivée ou renommée : ses skills ne sont plus « à approuver »
  // sous ce nom, le toast persistant ne doit pas les annoncer encore.
  syncMcpSkillApprovalToast(false);
  renderMcpServers();
  if (server.enabled) {
    await runBackgroundTask('connexion MCP…', () => connectMcpServer(getMcpServer(name)));
    renderMcpServers();
  }
}

async function onDeleteMcpCard(cardEl, originalName) {
  if (originalName) {
    deleteMcpServer(originalName);
    disconnectMcpServer(originalName);
    updateMcpSkillApprovals(all => removeMcpSkillApprovals(all, originalName));
    removeMcpSkillSessionApprovals(originalName);
    pruneVolatileSecrets();   // valeurs gardées en session : supprimées avec la carte
    pruneLocalPairingKeys();  // clef d'appairage `local` de son URL, si plus aucune carte n'y pointe
    syncMcpSkillApprovalToast(false);
  }
  renderMcpServers();
}

// ── Skills servies par les serveurs MCP : gestes de la fiche ─────────────────
// Approuver lie l'approbation au manifeste de l'entrée PRÉSENTÉE (catalogue de
// la connexion, ou entrée fraîche que la lecture vient d'afficher) : c'est ce
// que l'utilisateur a vu. Un contenu changé depuis échouera à la vérification
// du chargement, et la skill repassera à approuver. Une skill dynamique ne
// s'approuve que pour la session de cet onglet.
function onApproveMcpSkill(card, name, freshEntry) {
  const st = getMcpStatus(card);
  const entry = freshEntry || (st && Array.isArray(st.skillCatalogue)
    ? st.skillCatalogue.find(e => e.name === name && !e.problem) : null);
  if (!entry) return;
  if (entry.dynamic) setMcpSkillSessionApproval(card, name, entry.uri);
  else updateMcpSkillApprovals(all => approveMcpSkill(all, card, entry, Date.now()));
  dismissToast(mcpSkillRefusalToastKey(card, name));
  syncMcpSkillApprovalToast(false);
  renderMcpServersIfOpen();
}

function onDisapproveMcpSkill(card, name) {
  setMcpSkillSessionApproval(card, name, null);
  updateMcpSkillApprovals(all => disapproveMcpSkill(all, card, name));
  renderMcpServersIfOpen();
}

const MCP_SKILL_APPROVAL_TOAST_KEY = 'mcp-skill-approval';

// Lecture d'une skill MCP refusée au modèle (non approuvée, modifiée, ou
// contenu non conforme) : un toast mène l'utilisateur à la fiche, où le geste
// qui débloque se trouve. Clé par (carte, skill) : deux refus de la même skill
// ne s'empilent pas. Appelé depuis tools.js sous garde `typeof`.
function notifyMcpSkillRefused(card, name, state) {
  const why = state === 'changed' ? 'a changé depuis son approbation' : 'n\u2019est pas approuvée';
  showToast({
    key: mcpSkillRefusalToastKey(card, name), level: 'warn', theme: 'services', persistent: true,
    text: 'La skill MCP «\u00a0' + name + '\u00a0» (' + card + ') ' + why + '\u00a0: le modèle n\u2019a pas pu la lire.',
    action: { label: 'Ouvrir les serveurs MCP', run: () => openMcpServerCard(card) },
  });
  renderMcpServersIfOpen();
}

// Carte visée par le toast « à approuver » quand plusieurs attendent : la
// première dans l'ORDRE DU DRAWER (celui des serveurs enregistrés), pas celle
// du statut, trié par nom — les autres se trouvent en dessous.
function firstMcpCardOf(waiting) {
  const cards = new Set(waiting.map(w => w.card));
  const hit = loadMcpServers().find(s => cards.has(s.name));
  return hit ? hit.name : (waiting[0] && waiting[0].card) || '';
}

function mcpSkillRefusalToastKey(card, name) { return 'mcp-skill-refused:' + card + ':' + name; }

// Toast « des skills sont à approuver ». Montré au démarrage seulement
// (`mayShow`), une fois la première vague de connexions réglée ; un geste
// d'approbation ne fait que le RETIRER quand il n'y a plus rien à approuver,
// jamais le reposer — un rappel qui revient à chaque clic serait du bruit.
// Persistant : l'action demande d'aller dans une fiche, ce qu'un toast qui
// s'efface laisse rarement le temps de décider.
function syncMcpSkillApprovalToast(mayShow) {
  const waiting = mcpSkillsAwaitingApproval(mcpStatusSnapshot(), loadMcpSkillApprovals());
  if (!waiting.length) { dismissToast(MCP_SKILL_APPROVAL_TOAST_KEY); return; }
  if (!mayShow) return;
  const text = waiting.length === 1
    ? 'Une skill MCP est à approuver avant usage\u00a0: ' + waiting[0].name + ' (' + waiting[0].card + ').'
    : waiting.length + ' skills MCP sont à approuver avant usage.';
  showToast({
    key: MCP_SKILL_APPROVAL_TOAST_KEY, level: 'warn', theme: 'services', text: text, persistent: true,
    action: { label: 'Ouvrir les serveurs MCP', run: () => openMcpServerCard(firstMcpCardOf(waiting)) },
  });
}

// ── Serveurs API : persistance + activation (orchestration depuis le drawer) ─
// Même pattern que les cartes MCP (onSaveMcpCard/onDeleteMcpCard), mais `id`
// fait clé d'identité (cf. storage.js) et il y a une notion supplémentaire de
// "serveur actif" (bouton Utiliser ce serveur, pas de toggle enabled).
function onSaveApiCard(cardEl, originalId) {
  const get = (sel) => { const el = cardEl.querySelector(sel); return el ? el.value : ''; };
  const name = get('.api-name').trim();
  if (!name) { showCardError(cardEl, 'Nom requis.'); return; }
  const url = get('.api-url').trim();
  if (!url) { showCardError(cardEl, 'URL requise.'); return; }
  const wasEmpty = !loadApiServers().length;
  const prior = originalId ? getApiServer(originalId) : null;
  // Le défaut et les réglages par modèle (flag vision manuel, fenêtre saisie)
  // se règlent dans le tableau de la fiche, par gestes immédiats : repris de
  // l'enregistrement frais, comme les autres champs du catalogue.
  const model = prior ? prior.model : '';
  const vision = prior ? prior.vision : undefined;
  const contextWindows = prior ? prior.contextWindows : undefined;
  const server = {
    id: originalId || undefined,
    name, url,
    key: get('.api-key'),
    model,
    disabled: get('.api-disabled') === 'off',
    vision,
    contextWindows,
    // Normalisé par normalizeApiServer ; une carte rendue avant ce champ (ou un
    // sélecteur absent du DOM) donne '' et retombe donc sur le défaut de build.
    promptOrder: get('.api-prompt-order'),
    // Écrits par les gestes immédiats du catalogue de modèles, jamais par ce
    // formulaire : repris de l'enregistrement FRAIS (`prior`, relu au clic),
    // jamais de la carte rendue — un second écrivain du même enregistrement.
    modelVisibility: prior ? prior.modelVisibility : undefined,
    handcraftedModels: prior ? prior.handcraftedModels : undefined,
  };
  const arr = upsertApiServer(server);
  if (wasEmpty) {
    const saved = arr.find(s => s.name === name && s.url === url);
    if (saved) setActiveApiServerId(saved.id);
  }
  renderApiServers();
  syncConfigured();
  syncModelUI();
  prefetchModels();
}

function onDeleteApiCard(cardEl, id) {
  const arr = loadApiServers();
  if (arr.length <= 1) { showCardError(cardEl, 'Impossible de supprimer le dernier serveur.'); return; }
  const wasActive = (defaultApiServer() || {}).id === id;
  deleteApiServer(id);
  if (wasActive) {
    const remaining = loadApiServers();
    if (remaining.length) setActiveApiServerId(remaining[0].id);
  }
  renderApiServers();
  syncConfigured();
  syncModelUI();
  prefetchModels();
}

function onUseApiServer(id) {
  setActiveApiServerId(id);
  // Le défaut ne vaut que pour les conversations à venir : celle qui est
  // ouverte garde sa paire (serveur, modèle). Sur l'accueil, un choix du
  // composer pas encore envoyé cède à ce geste, plus récent.
  if (!currentConvId) setConvModel('');
  renderApiServers();
  syncConfigured();
  syncModelUI();
  prefetchModels();   // cache par id (_modelsById) : re-fetch seulement si ce serveur est inconnu
}

// ── Catalogue de modèles : gestes immédiats du tableau de la fiche ─────────
// Chaque geste relit l'enregistrement FRAIS et l'écrit dans la foulée, sans
// await entre les deux : le formulaire de la fiche (`onSaveApiCard`) et la
// relecture de liste (`recordListedModelProps`) écrivent le même enregistrement.
// Rend le texte d'un refus, '' sinon.
function applyApiServerModelsPatch(serverId, compute) {
  const fresh = getApiServer(serverId);
  if (!fresh) { renderApiServersIfOpen(); return ''; }
  const patch = compute(fresh);
  if (!patch) return '';
  if (patch.refusal) return patch.refusal;
  upsertApiServer(Object.assign({}, fresh, patch));
  refreshApiCatalogue(serverId, { animate: true });
  // Le défaut peut avoir changé : libellé de la connexion, et modèle effectif
  // d'une conversation sans modèle choisi.
  syncModelUI();
  return '';
}

function onApiModelSetDefault(serverId, model) {
  return applyApiServerModelsPatch(serverId, () => ({ model: String(model || '').trim() }));
}

function onApiModelToggleShown(serverId, model) {
  return applyApiServerModelsPatch(serverId, s => toggleModelVisibility(s, model));
}

// « Tout afficher » / « Tout masquer » : change le mode ET vide les exceptions.
function onApiModelsSetMode(serverId, newHidden) {
  return applyApiServerModelsPatch(serverId, () => ({ modelVisibility: { newHidden: !!newHidden, except: [] } }));
}

function onApiModelAdd(serverId, name) {
  const s = getApiServer(serverId);
  const listed = s ? (_modelsEntryOf(s).models || null) : null;
  return applyApiServerModelsPatch(serverId, fresh => addHandcraftedModel(fresh, name, listed));
}

function onApiModelRemove(serverId, name) {
  return applyApiServerModelsPatch(serverId, s => removeHandcraftedModel(s, name));
}

function onApiModelSetVisionOff(serverId, model, off) {
  return applyApiServerModelsPatch(serverId, s => setModelVisionOff(s, model, off));
}

// Fenêtre saisie : appliquée sur un geste explicite (bouton ou Entrée), jamais
// au blur — un re-rendu qui retire le champ focalisé enregistrerait sinon le
// brouillon.
function onApiModelSetContextWindow(serverId, model, raw) {
  return applyApiServerModelsPatch(serverId, s => setModelContextWindow(s, model, raw));
}

// « Lire les propriétés » d'une ligne : `/api/show` de CE modèle, sur un Ollama
// reconnu. Jamais en rafale : un POST par clic. Rend true si une lecture a été
// persistée.
async function onApiModelReadProps(serverId, model) {
  const s = getApiServer(serverId);
  if (!s) return false;
  const wrote = await readOllamaShowOnDemand(s, model);
  if (wrote) onModelPropsChanged();
  return wrote;
}

// Glyphe de relecture d'une fiche serveur (AF-9). Redondant avec un reload de
// la page (AF-7), sur le même motif que la reconnexion des fiches MCP. Le
// serveur actif passe par `probeBackend`, dont le chargement forcé vaut aussi
// verdict de santé ; un autre serveur recharge sa seule liste. Dans les deux
// cas on attend la lecture native qui suit (`e.native`) avant de re-rendre.
// Une fiche non active lit `/api/show` de son modèle par défaut, que sa fiche
// affiche : le chargement de liste ne le fait que pour le serveur actif.
async function onRefreshApiCard(id, btnEl) {
  const server = getApiServer(id);
  if (!server) { renderApiServers(); return; }
  if (btnEl) btnEl.disabled = true;
  try {
    await runBackgroundTask('lecture du serveur…', async () => {
      const active = activeApiServer();
      const isActive = !!(active && active.id === server.id);
      if (isActive) await probeBackend();
      else await loadServerModels(server, true);
      const e = _modelsEntryOf(server);
      if (e.native) await e.native;
      if (!isActive && server.model) {
        if (await readOllamaShow(server, server.model)) onModelPropsChanged();
      }
    });
  } finally {
    renderApiServers();
    syncModelUI();
  }
}

// ── Skills : persistance (orchestration depuis le drawer de gestion) ──────────
// Valide → écrit IDB (putSkill synchronise le cache mémoire) → re-rend la liste.
// Le rendu/édition des cartes vit dans ui.js (buildSkillCard) ; ici la logique de
// validation + persistance, comme onSaveMcpCard.
async function onSaveSkillCard(cardEl, originalSlug) {
  const get = (sel) => { const el = cardEl.querySelector(sel); return el ? el.value : ''; };
  const slug = get('.skill-slug').trim();
  const others = listAllSkillsCache().map(s => s.slug).filter(sl => sl !== originalSlug);
  const slugErr = validateSkillSlug(slug, others);
  if (slugErr) { showCardError(cardEl, slugErr); return; }
  const enabledEl = cardEl.querySelector('.skill-enabled');
  const autotriggerEl = cardEl.querySelector('.skill-autotrigger');
  const record = {
    slug,
    name: get('.skill-name').trim(),
    description: get('.skill-desc').trim(),
    enabled: enabledEl ? enabledEl.checked : true,
    autotrigger: autotriggerEl ? autotriggerEl.checked : false,
    content: get('.skill-content'),
  };
  // Renommage de slug : la clé IDB change → retirer l'ancien enregistrement.
  if (originalSlug && originalSlug !== slug) { await deleteSkillDb(originalSlug); }
  await putSkill(record);
  renderSkills();
}

// Import d'un fichier .md dans le drawer skills (drag&drop sur le drawer, ou
// copier-coller Finder/Explorateur hors d'une card déjà en édition — cf.
// docs/skills.md). Décide création vs édition via resolveSkillDropTarget (pur,
// skills.js) : slug résolu — `name` du cartouche, à défaut nom du fichier —
// qui matche une skill EXISTANTE → bascule sur sa card ; sinon nouvelle card.
// Remplit les champs comme le paste texte dans la textarea (même
// parseSkillFrontmatter), contenu intégral posé dans .skill-content quel que
// soit le mode.
function ingestSkillMarkdownFile(text, filename) {
  const fm = parseSkillFrontmatter(text);
  const existing = listAllSkillsCache().map(s => s.slug);
  const target = resolveSkillDropTarget(fm, existing, filename);
  renderSkills();   // ferme toute card restée en édition, repart d'un état propre
  const wrap = $('skill-list');
  if (!wrap) return;
  // Ne PAS passer par enterSkillEdit (charge l'ancien contenu depuis IDB, async) :
  // le texte importé est posé plus bas et ne doit pas être écrasé par cette lecture
  // qui résoudrait après coup.
  let card;
  if (target.mode === 'edit') {
    card = wrap.querySelector('.skill-card[data-slug="' + target.slug + '"]');
  }
  if (!card) {
    const empty = wrap.querySelector('.mem-empty');
    if (empty) empty.remove();
    card = buildSkillCard({ slug: target.slug, name: '', description: '', enabled: true }, true);
    wrap.insertBefore(card, wrap.firstChild);
  }
  card.classList.add('is-editing');
  const contentT = card.querySelector('.skill-content');
  if (contentT) contentT.value = text;
  applySkillFrontmatterToCard(card, text, filename);
  card.scrollIntoView({ block: 'nearest' });
}

async function onDeleteSkillCard(cardEl, originalSlug) {
  if (originalSlug) await deleteSkillDb(originalSlug);
  renderSkills();
}

// Toggle enabled depuis la vue liste : bascule IDB + cache, puis re-rend.
async function onToggleSkill(slug) {
  await toggleSkillEnabled(slug);
  renderSkills();
}

// ── Export / import complet des données (feature E) ──────────────────────────
// Assurance-vie : snapshot des clés localStorage d'`EXPORT_KEYS` + IDB (skills, resources),
// remplacement intégral à l'import (pas de fusion, décision actée). Format et
// posture (clefs API en clair) documentés dans docs/storage.md.

// Lit les clés d'`EXPORT_KEYS` désérialisées (miaou-active-api-server et
// miaou-active-space sont des strings brutes, seules exceptions du schéma)
// pour buildExportPayload (storage.js).
function snapshotLocalStorageForExport() {
  const snap = {};
  for (const key of EXPORT_KEYS) {
    if (key === 'miaou-active-api-server' || key === 'miaou-active-space') { snap[key] = localStorage.getItem(key) || ''; continue; }
    try { snap[key] = JSON.parse(localStorage.getItem(key)); }
    catch (e) { snap[key] = null; }
  }
  return snap;
}

// Handler global (bouton « Exporter les données »). Snapshot localStorage +
// lecture de chaque store IDB, puis téléchargement
// d'une archive zip : `manifest.json` porte tout l'état SAUF les octets
// binaires, qui vivent chacun dans un membre `resources/<id>`.
//
// Les conversations sont lues par `readAllConversationsFromDB()`, JAMAIS par
// `loadConversations()` : ce dernier sert le cache, où une conversation froide
// sort avec `messages: []` (contrat de l'étage 2, U-1). L'export y aurait perdu
// tout le contenu sauf celui des quelques conversations chaudes — le même
// silence que celui qu'U-4 corrige, sous une autre forme.
//
// POURQUOI le zip multi-membres et pas simplement un .json compressé (lot V-3) :
// le base64 n'était pas qu'un surcoût de 33 %. À l'instant du JSON.stringify
// coexistaient en RAM les ArrayBuffer d'origine, TOUTES les strings base64, et
// la string JSON finale qui les recontient — sur 40 Mo de binaires, ~148 Mo. Et
// `JSON.stringify` produisait une string UNIQUE, dont l'échec est brutal et
// survient au pire moment : quand l'utilisateur essaie de sauvegarder.
// Le format v3 supprime le base64 des deux chemins (export ET import) et fait
// disparaître la string géante.
//
// Le pic n'est pas éliminé, il est DIVISÉ : `zipSync` construit sa sortie en
// mémoire, donc les ArrayBuffer d'origine et le buffer de sortie coexistent
// (~78 Mo contre ~148). fflate expose bien une API streaming (`Zip`,
// `ZipDeflate`), qui descendrait à ~40 Mo — écartée en V-3 : une API à
// callbacks et une agrégation manuelle de chunks sur un chemin
// destructif-adjacent, pour un gain marginal face à celui déjà acquis.
// Le format s'y prête déjà si un profil réel le demande, sans nouvelle version.
async function exportAllData() {
  showExportDataError('');
  const lsSnapshot = snapshotLocalStorageForExport();
  const skills = await getAllSkillRecords();
  const rawResources = await getAllResources();
  const conversations = await readAllConversationsFromDB();
  const summaries = await readAllSummariesFromDB();
  const usageStats = await readAllUsageStats();
  const branches = await readAllBranchRecords();

  // Séparation métadonnées / octets : `entries` va dans le manifeste (sans
  // `data`, avec un `member`), `members` devient les membres du zip.
  const index = buildResourceMemberIndex(rawResources);
  const manifest = buildExportPayload(lsSnapshot, skills, index.entries, conversations, summaries, usageStats, branches);

  let ff;
  try { ff = await ensureFflate(); }
  catch (e) {
    showExportDataError('Moteur de compression indisponible (' +
      (e && e.message ? e.message : 'erreur inconnue') +
      '). Réessaie une fois en ligne.');
    return;
  }

  const files = { 'manifest.json': ff.strToU8(JSON.stringify(manifest)) };
  for (const it of index.members) {
    files[it.member] = it.data instanceof Uint8Array ? it.data : new Uint8Array(it.data);
  }

  let data;
  try { data = ff.zipSync(files, { level: 6 }); }
  catch (e) {
    showExportDataError('Échec de la compression : ' + (e && e.message ? e.message : 'erreur inconnue') + '.');
    return;
  }

  const stamp = exportDateTimeStamp(Date.now());
  downloadFile('miaou-export-' + stamp + '.zip', data, 'application/zip');
}

// Handler global (bouton « Importer les données ») : déclenche l'input file caché.
function onImportDataClick() {
  const input = $('import-data-input');
  if (input) { input.value = ''; input.click(); }
}

// Lit une sauvegarde v3 (conteneur zip) et rend un payload de la MÊME FORME
// qu'un v2 — à ceci près que `resources[].data` porte des octets bruts et non
// une string base64. C'est `resourceDataShape` (storage.js) qui absorbe cette
// différence à l'application ; tout le reste de l'import ignore le conteneur.
//
// Lève une Error au message actionnable : l'appelant l'affiche inline.
async function readBackupFromZip(u8) {
  // Le sniff a dit « ça ressemble à un zip » ; le central directory tranche.
  // Un fichier tronqué passe le sniff et doit produire ce message-là, pas une
  // exception fflate ni un « JSON invalide » qui enverrait chercher ailleurs.
  const entries = parseZipCentralDirectory(u8);
  if (!entries || !entries.length) throw new Error('Archive illisible ou tronquée.');

  // Garde du lot V-1, qui vaut ici aussi : fflate extrait un membre chiffré SANS
  // lever d'erreur, en rendant des octets bruts. Un JSON.parse sur ce bruit
  // dirait « JSON invalide » — un message qui envoie l'utilisateur au mauvais
  // endroit. Le prédicat est unique (decideZipMemberExtraction), jamais un
  // second test d'`entry.encrypted` écrit à la main.
  const manifestPick = decideZipMemberExtraction(entries, 'manifest.json', 0);
  if (!manifestPick.ok) {
    if (manifestPick.reason === 'encrypted') {
      throw new Error('Archive protégée par mot de passe : MIAOU ne peut pas la déchiffrer.');
    }
    throw new Error('Ce zip n\'est pas une sauvegarde MIAOU : aucun manifest.json à la racine.');
  }

  const ff = await ensureFflate();
  let files;
  try { files = ff.unzipSync(u8); }
  catch (e) { throw new Error('Archive illisible : ' + (e && e.message ? e.message : 'décompression impossible')); }

  const raw = files['manifest.json'];
  if (!raw) throw new Error('Ce zip n\'est pas une sauvegarde MIAOU : aucun manifest.json à la racine.');
  let obj;
  try { obj = JSON.parse(new TextDecoder('utf-8').decode(raw)); }
  catch (e) { throw new Error('Manifeste illisible : JSON invalide.'); }

  // Réassemblage AVANT validation : `validateImportPayload` compte
  // `idb.resources.length` pour le récapitulatif affiché avant confirmation.
  // Valider d'abord ferait mentir ce décompte.
  //
  // Un membre manquant (transfert interrompu, zip retouché à la main) importe la
  // ressource avec des octets VIDES — jamais un refus global : un binaire perdu
  // ne doit pas coûter conversations, souvenirs et réglages (décision Julien,
  // 2026-08-28). Mais il est SIGNALÉ, et signalé AVANT le clic d'application :
  // le récapitulatif de confirmation est l'endroit naturel, `renderImportSummary`
  // porte la ligne. Le compte voyage dans le payload sous `_missingResourceData`,
  // clé transitoire lue par `validateImportPayload` — préfixée d'un souligné
  // parce qu'elle ne fait PAS partie du format v3 (elle naît du réassemblage,
  // pas du fichier) et qu'elle ne doit jamais être confondue avec une section
  // de manifeste.
  const idb = (obj && obj.idb && typeof obj.idb === 'object') ? obj.idb : null;
  let missing = 0;
  if (idb && Array.isArray(idb.resources)) {
    idb.resources = idb.resources.map(rec => {
      if (!rec || typeof rec.member !== 'string' || !rec.member) return rec;
      const bytes = files[rec.member];
      if (!bytes) missing++;
      const out = Object.assign({}, rec, { data: bytes || new Uint8Array(0) });
      delete out.member;
      return out;
    });
  }
  if (missing) obj._missingResourceData = missing;
  return obj;
}

// Jeton de séquence de l'import (motif `_openConvSeq`, piège 24b). Le chemin
// d'import est devenu ASYNCHRONE en V-3 (ensureFflate + décompression) : entre
// la sélection du fichier et le rendu du récapitulatif, l'utilisateur peut en
// sélectionner un second. Deux récapitulatifs se disputeraient
// `#import-data-summary`, et le bouton armé pourrait appliquer le PREMIER
// payload alors que l'écran affiche le second — sur un chemin destructif.
let _importSeq = 0;

// Handler global (onchange de l'input file) : lit + détecte le conteneur +
// parse + valide. Une erreur s'affiche inline (registre showCardError/hint,
// jamais d'alert) ; un payload valide affiche un récapitulatif dont le bouton
// d'application est arm-then-run (remplacement intégral = destructif).
//
// Le conteneur est reconnu aux OCTETS (`sniffBackupFormat`, utils.js), pas à
// l'extension : d'où `readAsArrayBuffer` là où V-2 lisait encore du texte. Le
// chemin JSON reste STRICTEMENT inchangé dans son comportement — les
// sauvegardes v1 et v2 non compressées doivent continuer de passer.
function onImportFileSelected(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const seq = ++_importSeq;
  const reader = new FileReader();
  // `onload` est async depuis V-3 : un throw non capturé y partirait en rejet
  // silencieux et l'interface resterait muette — l'utilisateur verrait un import
  // qui ne fait rien. D'où le try/catch, obligatoire.
  reader.onload = async () => {
    const u8 = new Uint8Array(reader.result);
    let obj;
    if (sniffBackupFormat(u8) === 'zip') {
      try { obj = await readBackupFromZip(u8); }
      catch (e) {
        if (seq !== _importSeq) return;
        showImportDataError(e && e.message ? e.message : 'Archive illisible.');
        return;
      }
      if (seq !== _importSeq) return;   // relu APRÈS l'await, jamais avant
    } else {
      // TextDecoder est légitime ici (chemin navigateur, pas QuickJS) — ne pas
      // réutiliser `_zipDecodeName`, qui décode des NOMS de membres.
      let text;
      try { text = new TextDecoder('utf-8').decode(u8); }
      catch (e) { showImportDataError('Fichier illisible : encodage invalide.'); return; }
      try { obj = JSON.parse(text); }
      catch (e) { showImportDataError('Fichier illisible : JSON invalide.'); return; }
    }
    const res = validateImportPayload(obj);
    if (!res.ok) { showImportDataError(res.error); return; }
    renderImportSummary(res.counts, () => applyImportedData(obj));
  };
  reader.onerror = () => showImportDataError('Échec de lecture du fichier.');
  reader.readAsArrayBuffer(file);
}

// Applique un payload d'import validé : écrit les clés d'`EXPORT_KEYS` (clé
// absente du fichier → removeItem, pour ne pas laisser d'état résiduel
// incohérent), vide puis réinsère chaque store IDB, puis recharge la page — l'état de session (caches,
// thread courant, statut MCP) se reconstruit proprement au boot, aucune
// resynchronisation manuelle à écrire. C'est aussi ce reload qui rend le cache
// RAM des conversations (U-1) cohérent : il est réhydraté depuis les stores
// fraîchement réécrits, sans qu'aucune invalidation ait à être posée à la main.
//
// Le CONTENEUR (zip v3 ou JSON nu v1/v2) a déjà été absorbé par
// `onImportFileSelected`/`readBackupFromZip` : ce qui arrive ici est un payload
// de forme uniforme, à ceci près que `resources[].data` porte du base64 (v1/v2)
// ou des octets bruts (v3). `resourceDataShape` tranche, en un point unique.
//
// Un fichier `version: 1` porte ses conversations sous `localStorage` : elles
// sont routées vers IDB comme les autres, par `extractImportedConvRecords`.
// Elles ne sont JAMAIS réécrites dans localStorage — les deux clés ont été
// purgées par U-2 et les y remettre ré-armerait la migration de boot, qui les
// reprendrait au tour suivant. Ça marcherait par ricochet ; on ne s'appuie pas
// dessus, l'import fait lui-même le travail.
async function applyImportedData(payload) {
  const ls = payload.localStorage || {};
  for (const key of EXPORT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(ls, key)) { localStorage.removeItem(key); continue; }
    const val = ls[key];
    if (key === 'miaou-active-api-server' || key === 'miaou-active-space') localStorage.setItem(key, typeof val === 'string' ? val : '');
    else localStorage.setItem(key, JSON.stringify(val));
  }
  // Repères de la base remplacée : ses conversations n'existent plus.
  localStorage.removeItem(MEMORY_MARKS_KEY);
  // La mémoire automatique repart de maintenant : l'historique importé n'est pas
  // analysé. Une sauvegarde d'avant l'annonce n'a pas de date, elle s'annoncera.
  if (loadSettings().autoMemorySince) localStorage.setItem(SETTINGS_KEY, JSON.stringify(Object.assign(loadSettingsRaw(), { autoMemorySince: Date.now() })));
  const idb = payload.idb || {};
  const skills = Array.isArray(idb.skills) ? idb.skills : [];
  const resources = Array.isArray(idb.resources) ? idb.resources : [];
  await clearIdbStore('skills');
  for (const rec of skills) await putSkill(rec);
  await clearIdbStore('resources');
  // Versions des fichiers de bibliothèque (lot AZ-2) : celles de la base
  // remplacée survivraient sinon, orphelines.
  await clearIdbStore('versions');
  for (const rec of resources) {
    // `resourceDataShape` (storage.js, pur) est LE point unique où la forme des
    // octets est traitée — base64 en v1/v2, octets bruts en v3 — exactement
    // comme `extractImportedConvRecords` l'est pour la version des
    // conversations. Ne pas réintroduire un second test de forme ailleurs.
    const shape = resourceDataShape(rec.data);
    const data = shape === 'base64' ? base64ToArrayBuffer(rec.data)
               : shape === 'bytes'  ? rec.data
               : new ArrayBuffer(0);
    const out = Object.assign({}, rec, { data: data });
    // `member` est un détail de TRANSPORT : il n'a rien à faire dans le store.
    // Un champ parasite ne casserait rien (IDB stocke des objets libres) mais il
    // se propagerait au prochain export et polluerait le schéma documenté.
    // `readBackupFromZip` le retire déjà ; la garde reste parce que les deux
    // fonctions composent, et une composition non gardée est précisément ce qui
    // a coûté le contrat zipMemberMime × _isTextualMime en V-1.
    delete out.member;
    await putResource(out);
  }
  const convRecords = extractImportedConvRecords(payload);
  await clearIdbStore('conversations');
  await clearIdbStore('summaries');
  await replaceConvRecordsFromImport(convRecords.conversations, convRecords.summaries);
  await clearIdbStore('branches');
  await replaceBranchesFromImport(extractImportedBranches(payload, convRecords.conversations.map(c => c.id)));
  // Statistiques d'usage : remplacées comme le reste, y compris par RIEN quand
  // la sauvegarde n'en porte pas. Les garder ici à côté de serveurs réimportés
  // les rattacherait peut-être au mauvais serveur ; fusionner jour par jour va
  // plus loin que ce qu'une sauvegarde promet.
  await clearIdbStore('usage_stats');
  await replaceUsageStatsFromImport(extractImportedUsageStats(payload));
  // Prévenir les autres onglets AVANT de recharger celui-ci : remplacement
  // intégral destructif → les pairs doivent repartir d'un état frais, pas
  // re-render par bribes sur les resources-updated émis pendant la réinsertion
  // (un seul full-reload, cf. PLAN-J / doctrine post-commit). Cet onglet-ci
  // recharge juste après ; les pairs rechargent sur réception.
  syncPost('full-reload', {});
  location.reload();
}

// ── Pièces jointes (composer) ────────────────────────────────────────────────
// Attache de fichiers au message en cours de saisie : trombone + drag&drop,
// downscale image côté client, lecture texte plafonnée, stockage IDB (store
// `resources` existant, cf. resources.js). LOT 1 (brief A) : ingestion,
// downscale, stockage IDB, chips. LOT 2 (ici) : construction du
// contenu envoyé au modèle au tour d'attache (content parts image + injection
// texte) et politique de persistance (réécriture unique parts→descripteur
// après le tour, cf. rewriteAttachedUserMessage/onFinal de dispatchSend).
//
// Constantes ajustables, regroupées ici :
// Deux caps distincts, appliqués APRÈS classifyAttachmentKind (le seuil dépend
// du kind) : une image est plafonnée avant resize/base64 canvas ; un fichier
// texte/binary sert de blob source à js__eval et est borné par MAX_INLINE_BYTES
// (utils.js, 64 Mo — cf. tools.js : mémoire VM 256 Mo). Un log de 22 Mo doit
// passer côté texte/binary sans être bloqué par la borne image.
//
// ATTACHMENT_IMAGE_MAX_BYTES et ATTACHMENT_MAX_IMAGES vivent dans storage.js
// (bornes configurables : leur bonne valeur dépend du modèle vision servi et de
// son num_ctx), lues ici en corps de fonction seulement.
const ATTACHMENT_IMAGE_MAX_EDGE = 1536;                // plus grand côté après downscale
const ATTACHMENT_IMAGE_JPEG_QUALITY = 0.85;            // ré-encodage JPEG
// 50 kB, au-delà → binary. Ce cap n'est PAS une borne de stockage (le blob est
// stocké dans tous les cas, seule sa classe change) : c'est une borne de
// CONTEXTE. Le contenu inline est réinjecté à chaque tour, et ~4 octets/token en
// UTF-8 font de 200 kB (valeur d'origine) quelque 50k tokens payés à chaque
// requête — abaissé à 50 kB le 2026-09-09, soit ~12k tokens. Au-delà, le fichier
// reste adressable par son handle (recall_attachment, js__eval) : on échange une
// lecture d'office contre une lecture à la demande, pas contre un refus.
const ATTACHMENT_TEXT_MAX_BYTES = 50 * 1024;

// Cap de taille selon le kind classifié (pure) : image → borne pré-resize,
// texte/binary → borne blob js__eval. Retourne { bytes, label } (label pour le
// message d'erreur, ex. « 10 Mo »). Une seule source pour les deux ingesteurs
// (message + bibliothèque de Space).
function attachmentCapForKind(kind) {
  const bytes = kind === 'image' ? ATTACHMENT_IMAGE_MAX_BYTES : MAX_INLINE_BYTES;
  return { bytes: bytes, label: capLabel(bytes) };
}

// Downscale une image (File/Blob) via canvas : plus grand côté ≤
// ATTACHMENT_IMAGE_MAX_EDGE, ré-encodage JPEG qualité ATTACHMENT_IMAGE_JPEG_QUALITY,
// PNG conservé si son encodage est plus petit que le JPEG après downscale.
// Dimensions finales calculées ICI et retournées : FIGÉES pour tout le cycle
// de vie de l'attachment (nécessaire au lot 2 pour le descripteur byte-stable
// — ne jamais recalculer plus tard). Retourne { blob, mime, w, h }.
async function downscaleImageFile(file) {
  const bitmap = await createImageBitmap(file);
  const srcW = bitmap.width, srcH = bitmap.height;
  const scale = Math.min(1, ATTACHMENT_IMAGE_MAX_EDGE / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);
  if (typeof bitmap.close === 'function') bitmap.close();

  const toBlob = (mime, quality) => new Promise(resolve => canvas.toBlob(resolve, mime, quality));
  const jpegBlob = await toBlob('image/jpeg', ATTACHMENT_IMAGE_JPEG_QUALITY);

  const isPng = /png/i.test(file.type);
  if (isPng) {
    const pngBlob = await toBlob('image/png');
    if (pngBlob && (!jpegBlob || pngBlob.size <= jpegBlob.size)) {
      return { blob: pngBlob, mime: 'image/png', w, h };
    }
  }
  return { blob: jpegBlob, mime: 'image/jpeg', w, h };
}

// Lit un fichier texte via FileReader, en Promise. Retourne la string décodée.
function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Échec de lecture du fichier'));
    reader.readAsText(file);
  });
}

// Lit un fichier binaire (image, ou tout fichier) en ArrayBuffer, en Promise.
function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Échec de lecture du fichier'));
    reader.readAsArrayBuffer(file);
  });
}

// Affiche un message d'erreur d'attache visible (jamais silencieux, cf. brief
// cap images). Zone dédiée du composer, distincte du canal générique
// `composer-error` : préoccupation différente ET cycle de vie différent — ce
// canal-ci survit à la frappe (son objet est la pile d'attachements), l'autre
// est purgé à chaque caractère tapé. Cf. `showComposerError` (ui.js).
function showComposerAttachError(msg) {
  const el = $('composer-attach-error');
  if (el) { el.textContent = msg; el.removeAttribute('hidden'); }
}
function clearComposerAttachError() {
  const el = $('composer-attach-error');
  if (el) { el.setAttribute('hidden', ''); el.textContent = ''; }
}

// Ingestion d'un seul fichier : classification, downscale/lecture selon le
// kind, allocation attId, stockage IDB. Retourne le descripteur attachment
// (poussé dans pendingAttachments par l'appelant) ou null si rejeté (message
// d'erreur déjà affiché). Appelle ensureConversation() inconditionnellement :
// la conversation est créée dès la PREMIÈRE attache (pas seulement au premier
// envoi), pour disposer d'un currentConvId stable — clef de rattachement IDB
// (conversationId toujours renseigné, GC couvert par
// deleteResourcesByConversation) et support du compteur attSeq persisté.
async function ingestAttachmentFile(file) {
  const kind0 = classifyAttachmentKind(file.name, file.type);
  const cap = attachmentCapForKind(kind0);
  if (file.size > cap.bytes) {
    showComposerAttachError('« ' + file.name + ' » dépasse ' + cap.label + ' — fichier ignoré.');
    return null;
  }
  if (kind0 === 'image') {
    const imgCount = pendingAttachments.filter(a => a.kind === 'image').length;
    if (imgCount >= ATTACHMENT_MAX_IMAGES) {
      showComposerAttachError('Maximum ' + ATTACHMENT_MAX_IMAGES + ' images par message.');
      return null;
    }
  }

  ensureConversation();   // conversationId stable pour le rattachement IDB
  // Le numéro est RÉSERVÉ ici — lecture, incrément et persistance dans la même
  // passe synchrone, AVANT tout await (reserveAttIdFor, resources.js). L'ordre
  // inverse (allouer, stocker, persister après l'await) a tenu tant que le
  // composer était le seul allocateur : sa fenêtre était fermée par la
  // sérialisation de l'ingestion d'une FileList (attachIngestInFlight). Depuis
  // V-8, docs__render_page alloue sur LE MÊME compteur depuis une génération —
  // que rien ne sérialise avec le composer. Persister après l'await écraserait
  // alors un numéro déjà réservé par un rendu, et deux records porteraient le
  // même att-N : getCachedRecordByAttId rend le PREMIER trouvé, donc la
  // ré-injection cross-turn et le bouton de téléchargement serviraient la
  // mauvaise image. Un seul allocateur, un seul ordre.
  const attId = reserveAttIdFor(currentConvId);   // resources.js
  if (!attId) { showComposerAttachError('Échec du traitement de « ' + file.name + ' ».'); return null; }
  const now = Date.now();

  try {
    if (kind0 === 'image') {
      const { blob, mime, w, h } = await downscaleImageFile(file);
      const buf = await blob.arrayBuffer();
      const rec = await storeAttachment(attId, mime, file.name, buf, 'binary', currentConvId, now, Math.random, { w, h });
      if (!rec) { showComposerAttachError('Échec du stockage de « ' + file.name + ' ».'); return null; }
      return { attId, name: file.name, mime, size: buf.byteLength, kind: 'image', w, h };
    }

    // Extension inconnue : on regarde les octets (bytesLookLikeText,
    // resources.js). Une iRule .tcl, un .drawio, une config sans extension sont
    // du texte que l'étiquette du navigateur (vide ou application/octet-stream)
    // ne dit pas — les classer binaires ne laissait au modèle que js__eval.
    const raw = kind0 === 'binary' ? await readFileAsArrayBuffer(file) : null;
    if (kind0 === 'text' || bytesLookLikeText(raw)) {
      const text = raw ? utf8Decode(raw).replace(/^\uFEFF/, '') : await readFileAsText(file);
      const buf = utf8Encode(text);
      const mime = textAttachmentMime(file.type);
      if (buf.byteLength > ATTACHMENT_TEXT_MAX_BYTES) {
        // Rétrogradé à binary : trop volumineux pour une injection texte. Le
        // drapeau `textual` fait dire au descripteur « texte », pas « binaire ».
        const rec = await storeAttachment(attId, mime, file.name, buf, 'binary', currentConvId, now, Math.random);
        if (!rec) { showComposerAttachError('Échec du stockage de « ' + file.name + ' ».'); return null; }
        return { attId, name: file.name, mime, size: buf.byteLength, kind: 'binary', textual: true };
      }
      const rec = await storeAttachment(attId, mime, file.name, buf, 'inline', currentConvId, now, Math.random);
      if (!rec) { showComposerAttachError('Échec du stockage de « ' + file.name + ' ».'); return null; }
      return { attId, name: file.name, mime, size: buf.byteLength, kind: 'text' };
    }

    // binary
    const buf = raw;
    const rec = await storeAttachment(attId, file.type || 'application/octet-stream', file.name, buf, 'binary', currentConvId, now, Math.random);
    if (!rec) { showComposerAttachError('Échec du stockage de « ' + file.name + ' ».'); return null; }
    return { attId, name: file.name, mime: file.type || 'application/octet-stream', size: buf.byteLength, kind: 'binary' };
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] ingestAttachmentFile:', e && e.message);
    showComposerAttachError('Échec du traitement de « ' + file.name + ' ».');
    return null;
  }
}

// Erreur d'upload direct dans la bibliothèque d'espace (voie 1, lot Cbis) —
// zone dédiée du drawer Space, distincte de composer-attach-error (préoccupation
// différente, cf. showComposerAttachError).
function showSpaceFilesError(msg) {
  const el = $('space-files-error');
  if (el) { el.textContent = msg; el.removeAttribute('hidden'); }
}
function clearSpaceFilesError() {
  const el = $('space-files-error');
  if (el) { el.setAttribute('hidden', ''); el.textContent = ''; }
}

// Ingestion d'un fichier de bibliothèque d'espace (voie 1, lot Cbis) :
// mêmes caps/downscale que ingestAttachmentFile (image 1536px q0.85, texte
// ≤200kB inline-able), mais stocke via storeLibraryFile (kind:'library',
// spaceId) au lieu de storeAttachment (attId, conversationId) — pas d'attId,
// pas de conversation, pas de pendingAttachments : chemins distincts,
// mêmes helpers de traitement bas niveau réutilisés. Pas de résumé à
// l'ingestion (séparé). Retourne le record stocké ou null (message
// d'erreur déjà affiché).
async function ingestLibraryFile(spaceId, file) {
  const kind0 = classifyAttachmentKind(file.name, file.type);
  const cap = attachmentCapForKind(kind0);
  if (file.size > cap.bytes) {
    showSpaceFilesError('« ' + file.name + ' » dépasse ' + cap.label + ' — fichier ignoré.');
    return null;
  }
  const now = Date.now();
  try {
    if (kind0 === 'image') {
      const { blob, mime, w, h } = await downscaleImageFile(file);
      const buf = await blob.arrayBuffer();
      const rec = await storeLibraryFile(spaceId, mime, file.name, buf, 'binary', undefined, undefined, now, Math.random, { w, h });
      if (!rec) showSpaceFilesError('Échec du stockage de « ' + file.name + ' ».');
      return rec;
    }
    // Même détection par le contenu que le composer (ingestAttachmentFile).
    const raw = kind0 === 'binary' ? await readFileAsArrayBuffer(file) : null;
    if (kind0 === 'text' || bytesLookLikeText(raw)) {
      const text = raw ? utf8Decode(raw).replace(/^\uFEFF/, '') : await readFileAsText(file);
      const buf = utf8Encode(text);
      const cls = buf.byteLength > ATTACHMENT_TEXT_MAX_BYTES ? 'binary' : 'inline';
      const rec = await storeLibraryFile(spaceId, textAttachmentMime(file.type), file.name, buf, cls, undefined, undefined, now, Math.random);
      if (!rec) showSpaceFilesError('Échec du stockage de « ' + file.name + ' ».');
      return rec;
    }
    const buf = raw;
    const rec = await storeLibraryFile(spaceId, file.type || 'application/octet-stream', file.name, buf, 'binary', undefined, undefined, now, Math.random);
    if (!rec) showSpaceFilesError('Échec du stockage de « ' + file.name + ' ».');
    return rec;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] ingestLibraryFile:', e && e.message);
    showSpaceFilesError('Échec du traitement de « ' + file.name + ' ».');
    return null;
  }
}

// Traite une FileList (picker ou drop) : ingère chaque fichier séquentiellement
// (le compteur attId doit avancer dans l'ordre d'attache), pousse les
// descripteurs obtenus dans pendingAttachments, puis rafraîchit les chips.
// Garde anti-course : attachIngestInFlight compte les ingestions en vol
// (try/finally) — sendMessage refuse l'envoi tant qu'il est non nul, sinon un
// drop suivi d'un Entrée immédiat verrait pendingAttachments vidé pendant
// l'ingestion, et l'attachment en retard accroché au message SUIVANT.
async function handleAttachFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  clearComposerAttachError();
  attachIngestInFlight++;
  try {
    for (const file of files) {
      const att = await ingestAttachmentFile(file);
      if (att) pendingAttachments.push(att);
    }
  } finally {
    attachIngestInFlight--;
  }
  renderComposerAttachments();
}

// Handler global (bouton trombone) : déclenche l'input file caché. Pattern
// identique à onImportDataClick (main.js).
function onAttachClick() {
  const input = $('attach-file-input');
  if (input) { input.value = ''; input.click(); }
}

// Handler global (onchange de l'input file caché).
function onAttachFilesSelected(input) {
  handleAttachFiles(input.files);
}

// Retrait d'une pièce jointe EN ATTENTE (avant envoi) — pas de suppression
// après envoi (non-goal du brief, cf. editUserMessage pour ce cas). L'entrée
// IDB déjà stockée devient orpheline (collectée à la suppression de la
// conversation, comportement assumé identique à une troncature par édition).
function removeComposerAttachment(attId) {
  pendingAttachments = pendingAttachments.filter(a => a.attId !== attId);
  renderComposerAttachments();
}

// ── Flux d'envoi ────────────────────────────────────────────────────────────
// Bouton unique du composer : envoie, ou interrompt si un stream est en cours.
function onSendBtn() {
  // Abort CIBLÉ (lot T-1a) : le bouton stop du composer n'interrompt que la
  // génération de la conversation AFFICHÉE. Les générations détachées (autres
  // conversations, autres Espaces) continuent — c'est tout l'objet du lot.
  // Un stop déjà demandé (gen.stopRequested) ne se reclique pas : le bouton
  // est désactivé côté UI (setStopping) le temps que la frontière de tour le
  // honore, pour ne pas laisser croire à des clics supplémentaires un effet
  // qu'ils n'ont pas (cf. échange sur le Stop inopérant pendant un tour d'outils).
  if (sending) { if (!isStopRequested(currentConvId)) abortStream(currentConvId); }
  else sendMessage();
}

// Interrompt la génération d'UNE conversation (si elle en a une). Deux cas :
// - un stream de complétion est en vol (gen.abort posé) → abort immédiat,
//   comportement historique.
// - un tour d'outils est en vol (MCP distant, js__eval…) : gen.abort est
//   momentanément null (streamCompletion ne le porte QUE pendant son fetch,
//   cf. api.js) — rien à annuler dans l'instant. On pose gen.stopRequested :
//   runConversation le consulte à la frontière de tour suivante (juste avant
//   de relancer un appel) et sort comme un abort classique, sans rollback ni
//   nouveau tour (piège 10). L'écran reflète l'attente (setStopping) pour que
//   l'utilisateur comprenne que c'est pris en compte, en différé.
// Vit dans main.js et non api.js : c'est le registre de générations qui
// détient les controllers/flags depuis T-1a.
function abortStream(convId) {
  const gen = generationFor(convId);
  if (!gen) return;
  // EXEMPTION 3 (lot AE, étape 8) : une compaction ne s'interrompt pas ici.
  // Elle n'a pas de stream (`gen.abort` reste null), donc on tomberait sur la
  // branche du stop différé — qui poserait `gen.stopRequested` que PERSONNE
  // n'honore (il n'y a pas de boucle de tours pour le consulter) et
  // `setStopping(true)`, figeant le bouton composer jusqu'à la fin du geste.
  // Un refus muet plutôt qu'une promesse d'arrêt qui ne sera pas tenue.
  //
  // Test en `=== 'compaction'` et NON en `!== 'stream'` : le sens du défaut
  // n'est pas symétrique. Ne pas interrompre un stream est silencieux (il
  // continue de consommer, personne ne le voit) ; refuser d'interrompre une
  // compaction ne l'est pas. Une entrée de registre sans `kind` — une fixture,
  // un chemin futur qui construirait l'objet à la main — doit donc tomber du
  // côté qui INTERROMPT.
  if (isHistoryRewriteKind(gen.kind)) return;
  if (gen.abort) { gen.abort.abort(); return; }
  gen.stopRequested = true;
  if (genOwnsScreen(gen)) setStopping(true);
  // Un appel d'outil qui attend la réponse de l'utilisateur à une question de
  // son serveur (lot AY) ne finirait jamais seul : l'abandonner rend la main à
  // la boucle, qui honore le Stop à la frontière de tour.
  if (typeof cancelMcpQuestions === 'function') cancelMcpQuestions(convId);
}

// Résout une saisie utilisateur (littéral) en payload d'envoi. CHEMIN UNIQUE de
// détection/injection de slash-commande skill, partagé par la saisie composer
// (sendMessage) ET la réédition d'un message (editUserMessage) — pas de duplication.
// Le contenu de chaque skill est re-résolu à CHAQUE appel (contenu COURANT, jamais
// figé d'un envoi antérieur) : éditer un message au tour N rebake avec le contenu
// actuel. Injection DÉTERMINISTE côté client (≠ buildContextBlock/miaou_context,
// recalculé par tour). Multi-skill : toutes les occurrences `/slug` détectées par
// findSlashTriggers (position 0 OU précédées d'un espace, cf. skills.js) sont
// résolues et bakées en fin de message, dans l'ordre d'apparition. SEULE
// l'occurrence en position 0 bloque l'envoi si non reconnue — ailleurs un `/slug`
// non matché reste du texte littéral, sans bake ni blocage (brief §2). Retours :
//   { ok:true,  literal, content }            — texte normal (content === literal)
//   { ok:true,  literal, content, isSkill }   — au moins un slash résolu (content = bakové)
//   { ok:false, error }                        — slug en position 0 inconnu / désactivé / indisponible
async function resolveSend(literal) {
  const triggers = findSlashTriggers(literal);
  if (!triggers.length) return { ok: true, literal, content: literal, isSkill: false };
  // Aucune skill activée : rien à reconnaître — un `/mot` (même en position 0)
  // est du texte comme un autre, jamais un blocage « skill inconnue ».
  //
  // EXCEPTION lot AE : une commande MIAOU existe indépendamment des skills, et
  // son refus de forme (« elle s'envoie seule ») doit sortir même sans aucune
  // skill activée. Sans cette exception, `/compact et au fait, …` partirait
  // silencieusement au modèle comme du texte, sur une install sans skill — la
  // plus courante. `sendMessage` a déjà exécuté la forme correcte en amont :
  // ce qui arrive ici est forcément mal formé.
  if (!listEnabledSkills().length) {
    const bad = triggers.find(t => t.atStart && commandSlugs().indexOf(t.slug) >= 0);
    if (!bad) return { ok: true, literal, content: literal, isSkill: false };
    return { ok: false, error: commandFormRefusal(bad.slug) };
  }

  const resolved = [];
  for (const t of triggers) {
    const meta = getSkillMeta(t.slug);   // cache mémoire (skills.js)
    const known = meta && meta.enabled !== false;
    if (!known) {
      // Slug d'une COMMANDE MIAOU en position 0 sans être seul dans le champ :
      // `sendMessage` a déjà écarté la forme reconnue (littéral trimé ===
      // `/compact`), donc on est forcément sur `/compact et au fait, …`. Le
      // refus « skill inconnue » serait faux ET désorientant — le slug est
      // connu, c'est sa FORME qui ne l'est pas. Nommer la vraie contrainte.
      if (t.atStart && commandSlugs().indexOf(t.slug) >= 0) {
        return { ok: false, error: commandFormRefusal(t.slug) };
      }
      if (t.atStart) return { ok: false, error: 'Skill inconnue ou désactivée : /' + t.slug };
      continue;   // mid-message non reconnu : reste texte littéral, pas de blocage
    }
    let content = null;
    try { content = await getSkillContent(t.slug); } catch (e) { content = null; }
    if (content == null) {
      if (t.atStart) return { ok: false, error: 'Contenu de la skill indisponible : /' + t.slug };
      continue;
    }
    resolved.push({ slug: t.slug, content });
  }
  if (!resolved.length) return { ok: true, literal, content: literal, isSkill: false };
  return { ok: true, literal, content: bakeSkillMessage(literal, resolved), isSkill: true };
}

// ── Interjections mid-génération (lot Q) ────────────────────────────────────
// File des messages tapés PENDANT une génération (Entrée en mode file, cf.
// onComposerKey, ui.js). Mémoire seulement, locale à l'onglet : jamais
// persistée ni broadcastée (lot J non concerné — meurt avec l'onglet, comme la
// génération qu'elle attend : un reload ne laisse ni l'une ni l'autre).
// Chaque entrée : { id, literal } — LITTÉRAL uniquement, jamais de contenu
// baké : les slash-skills sont re-résolues au drain (contenu COURANT, même
// doctrine que editUserMessage).
//
// CLEFÉE PAR CONVERSATION (Map<convId, items[]>, révision X-1e). Le lot Q en
// avait fait un état d'ÉCRAN — un tableau unique, drainé par la génération qui
// possédait l'écran. Avec le multitâche (lot T) cette forme ne pouvait plus
// répondre à la question « qui va recevoir cette interjection ? » : les puces
// restaient affichées en changeant de conversation, sur un fil qui ne générait
// pas, sans destinataire lisible (constat de test X-1). La file appartient
// désormais à la conversation où elle a été tapée, comme _pendingAgentResults,
// et les deux drains la ciblent par `gen.convId` — jamais par l'écran.
//
// Deux points de vidange, une seule mécanique :
//   drain B (nominal)  — hook onInterjections (runConversation) : à la
//     frontière de tour de la boucle d'outils, le modèle voit l'interjection
//     AVANT son prochain geste (réaiguillage mid-boucle) ;
//   drain A (résiduel) — settleInterjectionQueue : fin d'échange nominale
//     (finish 'stop'), la file part comme NOUVEL échange — par le composer si
//     la conversation est affichée, par le chemin détaché du réveil de parent
//     sinon. Toute fin NON-nominale (stop manuel,
//     erreur, MAX_TURNS) REFOULE les littéraux dans le composer quand la
//     conversation est à l'écran — jamais d'envoi auto après un arrêt
//     (arbitrages lot Q) — et laisse la file en place sinon (le reflux vise un
//     composer qui affiche autre chose ; l'utilisateur retrouve ses puces en
//     revenant).
const _pendingInterjections = new Map();
let _ijResolving = false;   // garde de réentrance : double-Entrée pendant l'await resolveSend de l'enqueue

// Lecture de la file d'une conversation. Jamais un `.get()` nu au point
// d'usage : sans conv (accueil) la réponse est une liste vide, pas undefined.
function interjectionsFor(convId) {
  return (convId && _pendingInterjections.get(convId)) || [];
}

// Splice SYNCHRONE du snapshot (invariant réentrance, mémoire projet) : les
// éléments sortent du registre AVANT tout await du drain — un clic éditer/
// annuler pendant la résolution ne peut plus saisir un élément en vol. Les
// puces correspondantes passent en état « draining » (non interactif) —
// seulement si la conversation drainée est celle affichée : les puces d'une
// file détachée ne sont pas dans le DOM (markInterjectionChipsDraining est
// alors un no-op, mais l'appel resterait un mensonge sur l'intention).
function takePendingInterjections(convId) {
  if (!convId) return [];
  const q = _pendingInterjections.get(convId);
  if (!q || !q.length) return [];
  const batch = q.splice(0, q.length);
  _pendingInterjections.delete(convId);
  if (convId === currentConvId) markInterjectionChipsDraining(batch.map(b => b.id));
  return batch;
}

// Entrée en mode file (Entrée pendant `sending`). Validation du slug À LA MISE
// EN FILE (arbitrage lot Q) : même chemin que sendMessage — resolveSend sur le
// littéral, un /slug inconnu/désactivé en position 0 bloque ici avec l'erreur
// composer habituelle, saisie préservée. Le contenu baké est JETÉ : la file ne
// garde que le littéral, re-résolu à frais au drain.
async function enqueueInterjection() {
  if (!sending || _ijResolving) return;
  // La file appartient à la conversation où l'on tape (X-1e), pas à l'écran :
  // `convId` est figé ICI, avant l'await de résolution, et c'est lui qui clefe
  // le push plus bas — naviguer pendant la résolution ne doit pas ranger
  // l'interjection dans le fil d'arrivée.
  const convId = currentConvId;
  if (!convId) return;
  // Pas de garde « conversation d'agent » ici (retirée en X-1f) : un agent
  // draine désormais sa file à la frontière de tour, comme toute autre
  // génération (`onInterjections`, agents.js). Le refus posé en X-1e découlait
  // d'un `onInterjections: () => null` dont la justification (« la file est un
  // état d'écran ») était déjà périmée quand elle a été écrite.
  // Aparté : fait pour être posé pendant que la réponse s'écrit (aside.js). Avant
  // la garde de pièce jointe, qui ne concerne que la file.
  const aside = matchAsideCommand($('composer-text').value);
  if (aside !== null) { runAsideCommand(aside); return; }
  // Texte seul (arbitrage lot Q) : une pièce jointe en attente ne rejoint pas
  // la file — refus visible, jamais de détachement silencieux.
  if (pendingAttachments.length) {
    showComposerAttachError('Pièce jointe impossible pendant la génération — attends la fin de la réponse.');
    return;
  }
  // Passages cités : même règle, la file ne garde que du texte.
  if (annotationsFor(convId).length) {
    showComposerError('Les passages cités partent avec un message envoyé hors génération' + NBSP + ': attends la fin de la réponse, ou retire-les.');
    return;
  }
  const ta = $('composer-text');
  const text = ta.value.trim();
  if (!text) return;
  // Commande bien formée tapée pendant une génération : refus nommant la vraie
  // borne (AE-7), AVANT `resolveSend`, qui n'en connaît que la forme.
  const command = matchMiaouCommand(text);
  if (command) { showComposerError(commandContextRefusal(command, 'generating')); return; }
  let r;
  _ijResolving = true;
  try {
    r = await resolveSend(text);
  } finally {
    _ijResolving = false;
  }
  if (!r.ok) { showComposerError(r.error); return; }
  // La génération s'est terminée PENDANT l'await : plus de mode file — la
  // saisie (intacte dans la textarea) part en envoi normal, jamais en file morte.
  if (!sending) { sendMessage(); return; }
  ta.value = ''; ta.style.height = 'auto';
  clearComposerError();
  hideSkillAutocomplete();
  // Id : jamais Date.now() seul (mémoire projet) — suffixe aléatoire.
  const q = _pendingInterjections.get(convId) || [];
  q.push({
    id: 'ij-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    literal: text,
  });
  _pendingInterjections.set(convId, q);
  renderInterjectionRail();
}

// Annulation (croix d'une puce) : retire du registre, la puce plonge.
// Introuvable = déjà drainée pendant la fenêtre de clic : no-op.
function cancelInterjection(id) {
  // Les puces affichées sont celles de la conversation à l'écran (X-1e) : c'est
  // donc sa file, et elle seule, qu'un clic peut atteindre.
  const q = interjectionsFor(currentConvId);
  const idx = q.findIndex(it => it.id === id);
  if (idx < 0) return;
  q.splice(idx, 1);
  if (!q.length) _pendingInterjections.delete(currentConvId);
  dismissInterjectionChip(id, 'down');
}

// Édition (clic sur le corps d'une puce) : retire du registre et re-remplit le
// composer, préfixé à un brouillon éventuel. Ré-appuyer Entrée RE-MET EN FILE
// (le mode file reste actif tant que `sending`) — jamais d'envoi direct.
//
// REFUS en lecture seule (X-1f) : le composer d'un agent terminé est verrouillé,
// et y déverser le littéral produirait une textarea remplie ET `disabled` — le
// texte serait visible, non modifiable, non envoyable, et la puce détruite en
// échange. Pire que ne rien faire. La puce reste donc en place ; annuler et
// copier restent offerts (cf. rail en lecture seule).
function editInterjection(id) {
  if (isComposerReadonly()) return;
  const q = interjectionsFor(currentConvId);
  const idx = q.findIndex(it => it.id === id);
  if (idx < 0) return;
  const item = q.splice(idx, 1)[0];
  if (!q.length) _pendingInterjections.delete(currentConvId);
  dismissInterjectionChip(id, 'down');
  const ta = $('composer-text');
  ta.value = item.literal + (ta.value.trim() ? '\n\n' + ta.value : '');
  autoGrow(ta);
  ta.focus();
}

// Fin d'échange (finally de dispatchSend, APRÈS setSending(false) — appel
// fire-and-forget). `convId` est celui de la GÉNÉRATION qui se termine (X-1e),
// jamais l'écran : c'est sa file qu'on solde, et elle peut appartenir à une
// conversation qu'on ne regarde plus.
//
// Quatre cas, deux axes (fin nominale ou non × conversation affichée ou non) :
//  - nominal + affiché  → drain A par le chemin d'envoi normal (composer).
//  - nominal + détaché  → drain A par le chemin DÉTACHÉ du réveil de parent
//    (parentThreadFor + startParentWakeGeneration, agents.js). Le même geste
//    exactement : pousser une entrée user dans le thread d'une conversation
//    puis démarrer une génération dessus. On ne rouvre pas un second chemin
//    pour ça — `sendUserText` écrit dans `currentThread`/`persistCurrent`,
//    il rangerait l'interjection dans le fil AFFICHÉ (piège 28).
//  - non-nominal + affiché → reflux composer (« stop veut dire stop »).
//  - non-nominal + détaché → la file RESTE en place. Le reflux vise un composer
//    qui affiche autre chose ; y déverser les littéraux les perdrait de vue et
//    les mélangerait au brouillon d'un autre fil. L'utilisateur retrouve ses
//    puces intactes en revenant sur la conversation.
async function settleInterjectionQueue(convId, nominal) {
  const onScreen = convId === currentConvId;
  // Non-nominal détaché : ne rien prendre — la file reste pour le retour.
  if (!nominal && !onScreen) return;
  const batch = takePendingInterjections(convId);
  if (!batch.length) return;
  const literal = joinInterjectionLiterals(batch.map(b => b.literal));
  if (onScreen) batch.forEach(b => dismissInterjectionChip(b.id, nominal ? 'up' : 'down'));
  if (!literal) return;
  if (!nominal) {
    const ta = $('composer-text');
    ta.value = literal + (ta.value.trim() ? '\n\n' + ta.value : '');
    autoGrow(ta);
    ta.focus();
    return;
  }
  // Drain A. Échec résiduel de résolution (skill désactivée/supprimée PENDANT
  // la génération — chaque littéral a déjà passé la garde à l'enqueue) : envoi
  // du littéral tel quel, sans erreur bloquante (arbitrage lot Q).
  let r = null;
  _sendResolving = true;
  try {
    r = await resolveSend(literal);
  } catch (e) {
    r = null;
  } finally {
    _sendResolving = false;
  }
  const text = (r && r.ok) ? r.literal : literal;
  const baked = (r && r.ok && r.isSkill) ? r.content : undefined;
  if (onScreen) { await sendUserText(text, baked); return; }
  // Chemin détaché. Relecture APRÈS l'await de résolution (piège 24 b) : la
  // conversation a pu être supprimée, ou l'écran être revenu dessus pendant
  // qu'on résolvait.
  if (!loadConversation(convId)) return;
  if (convId === currentConvId) { await sendUserText(text, baked); return; }
  const thread = parentThreadFor(convId);
  const msg = { role: 'user', content: baked != null ? baked : text, ts: Date.now() };
  if (baked != null) msg.displayText = text;   // doctrine displayText (invariant n°1)
  thread.push(msg);
  startParentWakeGeneration(convId, thread);
}

async function sendMessage() {
  // `sending` ne passe à true que dans dispatchSend, APRÈS l'await resolveSend
  // ci-dessous ; ce dernier peut attendre IDB (getSkillContent d'une slash-skill),
  // laissant une fenêtre où deux Entrée rapides franchiraient toutes deux la garde
  // et pousseraient deux messages. `_sendResolving` ferme cette fenêtre.
  if (!configured || sending || _sendResolving) return;
  // Garde anti-course : une ingestion de pièce jointe encore en vol (drop puis
  // Entrée immédiat) — refuser l'envoi avec un message visible, sinon le
  // message partirait incomplet et l'attachment en retard s'accrocherait au
  // message suivant. Chemin unique : onComposerKey (Entrée) et onSendBtn
  // passent tous deux par ici, le garde couvre les deux.
  if (attachIngestInFlight > 0) {
    showComposerAttachError('Pièce jointe en cours de traitement… réessaie dans un instant.');
    return;
  }
  const ta = $('composer-text');
  const text = ta.value.trim();
  // Texte vide toléré SI des pièces jointes sont en attente (message
  // « image seule », cas naturel avec le trombone/drag&drop).
  // Des passages cités suffisent aussi, si l'un d'eux est commenté.
  if (!text && !pendingAttachments.length && !quotesStandAlone(annotationQuotes(annotationsFor(currentConvId)))) {
    if (annotationsFor(currentConvId).length) showComposerError('Ajoute un message, ou un commentaire à un passage cité.');
    return;
  }

  // ── Commandes MIAOU (lot AE, AE-8) ─────────────────────────────────────────
  // Reconnaissance ICI, dans sendMessage, et surtout PAS dans resolveSend :
  // celui-ci a SIX appelants, dont les deux drains d'interjection (main.js et
  // agents.js) qui re-résolvent le littéral à la frontière de tour. Y placer le
  // prédicat rendrait `/compact` exécutable par interjection — or AE-7 refuse
  // de compacter pendant une génération, et une interjection n'existe QUE
  // pendant une génération. Le cas doit rester vide par construction, pas
  // rattrapé par une garde.
  //
  // Le placement règle du même coup le court-circuit de tête de resolveSend
  // (« aucune skill activée → un /mot est du texte ») : une commande n'est pas
  // une skill, elle n'a pas à en hériter. Sans aucune skill, /compact marche.
  // `/btw question` (aside.js) : rien ne part dans le fil, les pièces jointes en
  // attente restent pour le prochain message.
  const aside = matchAsideCommand(text);
  if (aside !== null) { runAsideCommand(aside); return; }
  const command = matchMiaouCommand(text);
  if (command) {
    // Pièces jointes en attente : ni jeter (perte silencieuse), ni envoyer
    // comme texte (la commande ne serait pas exécutée). On refuse en nommant la
    // raison, et rien n'est consommé — ni la saisie, ni les pièces jointes.
    if (pendingAttachments.length) {
      showComposerError('Retire d\'abord la pièce jointe : une commande ne s\'envoie pas avec un fichier.');
      return;
    }
    await runMiaouCommand(command);
    return;
  }

  // On résout AVANT de vider le composer : un slug invalide ne perd pas la saisie
  // ni ne consomme un tour modèle. Le verrou couvre exactement cet await.
  let r;
  _sendResolving = true;
  try {
    r = await resolveSend(text);
  } finally {
    _sendResolving = false;
  }
  if (!r.ok) { showComposerError(r.error); return; }

  ta.value = ''; ta.style.height = 'auto';
  clearComposerError();
  clearComposerAttachError();   // l'envoi effectif lève le message « en cours de traitement » d'un essai précédent
  hideSkillAutocomplete();

  const attachments = pendingAttachments;
  pendingAttachments = [];
  renderComposerAttachments();
  await sendUserText(r.literal, r.isSkill ? r.content : undefined, attachments, takeAnnotations(currentConvId));
}

// ── Exécution d'une commande MIAOU (lot AE) ──────────────────────────────────
// Dispatch par slug, table plutôt que cascade de `if` : une commande de plus se
// pose ici, à côté de son entrée de `MIAOU_COMMANDS` (skills.js), sans toucher
// à `sendMessage`.
//
// Une commande ne pousse AUCUN message : rien ne part au modèle, le thread
// n'est pas muté par l'envoi lui-même (le geste, lui, peut l'être). Le composer
// est vidé comme pour un envoi normal — la saisie a été consommée.
//
// Verrou de réentrance propre au geste : `_sendResolving` est relâché avant que
// la commande ne s'exécute, et la rédaction du résumé de compaction est un
// aller-retour réseau de plusieurs secondes. Deux Entrée rapides poseraient
// sinon deux frontières (même raison que le `btn.disabled` de l'affordance du
// drawer, ui.js).
let _commandRunning = false;

async function runMiaouCommand(slug) {
  if (_commandRunning) return;
  const ta = $('composer-text');
  _commandRunning = true;
  try {
    ta.value = ''; ta.style.height = 'auto';
    clearComposerError();
    hideSkillAutocomplete();
    if (slug === 'compact') {
      // Le geste rend `{ refusal }` ou `{ done }` — même protocole qu'au bouton
      // du drawer. Le REFUS passe par le canal d'erreur du composer : c'est là
      // que l'utilisateur vient de taper, et c'est bien une erreur.
      //
      // Le BILAN, lui, n'y va pas. `showComposerError` est un canal d'erreur
      // (rouge, purgé à la frappe) et son propre commentaire met en garde
      // contre l'élargissement par commodité. Le bilan est donc posé dans le
      // hint du drawer, où il sera lu si celui-ci est ouvert — et où le bouton
      // l'aurait mis de toute façon. Un succès silencieux au composer est
      // acceptable : le fil se re-rend, la pilule descend.
      //
      // Pas de `runBackgroundTask` ici : `compactCurrentConversation` porte
      // déjà le sien autour de la rédaction du résumé (piège 8). En imbriquer
      // un second compterait deux fois la même tâche dans l'indicateur.
      const out = await compactCurrentConversation();
      if (out && out.refusal) showComposerError(out.refusal);
    }
  } finally {
    _commandRunning = false;
  }
}

// Construit le `content` d'un message porteur d'attachments au tour d'attache
// Lit chaque attachment depuis le cache session (déjà peuplé par
// storeAttachment à l'ingestion — cf. ingestAttachmentFile) et délègue à
// buildAttachedMessageContent (resources.js, fonction pure) la construction
// finale (string si aucune image, sinon tableau de content parts OpenAI).
// `baseText` : littéral ou contenu baké (slash-skill) déjà résolu par
// l'appelant — les DEUX doctrines (attachments + skill) composent : le texte
// baké (skill) reste la partie 'text' de base, les blocs texte-attachment
// et les parts image s'y ajoutent, sans interférence entre les deux
// mécanismes (bakeSkillMessage ignore tout ce qui concerne les attachments).
// Attachment introuvable en cache (rare : cache vidé sans reload) → dégradé
// silencieusement en descripteur direct plutôt que de bloquer l'envoi.
async function buildOutgoingContentForAttachments(baseText, attachments) {
  const textAttachments = [];
  const imageAttachments = [];
  const binaryAttachments = [];
  for (const att of attachments) {
    if (att.kind === 'text') {
      const rec = getCachedRecordByAttId(att.attId, currentConvId);
      const text = rec ? utf8Decode(rec.data) : '';
      textAttachments.push({ att, text, sha: rec ? recordSha256(rec) : '' });   // AZ-1 : empreinte du bloc
    } else if (att.kind === 'image') {
      const rec = getCachedRecordByAttId(att.attId, currentConvId);
      const dataUrl = rec ? ('data:' + att.mime + ';base64,' + arrayBufferToBase64(rec.data)) : null;
      if (dataUrl) imageAttachments.push({ att, dataUrl });
    } else if (att.kind === 'binary') {
      // Brief H : aucun octet à envoyer, seulement son descripteur générique
      // (formatBinaryAttachmentDescriptor, resources.js) — le modèle l'ouvre
      // ensuite via un outil d'ouverture de documents, natif ou serveur (DOCS_DOCTRINE).
      binaryAttachments.push(att);
    }
  }
  return buildAttachedMessageContent(baseText, textAttachments, imageAttachments, binaryAttachments);
}

// Cœur d'un envoi utilisateur : crée la conv au besoin, pousse le message,
// persiste, relance la génération. Partagé par la saisie composer (sendMessage)
// et le drain A des interjections (settleInterjectionQueue).
// `bakedContent` (optionnel) : contenu réellement envoyé/stocké pour le modèle
// (slash-commande skill = littéral + corps de la skill). `text` reste le littéral
// affiché dans la bulle et conservé en `displayText`. `attachments` (optionnel,
// brief A) : tableau de descripteurs {attId,name,mime,size,kind,w?,h?} déjà
// stockés en IDB par ingestAttachmentFile. LOT 2 : si des attachments
// image/text sont présents, `content` devient les content parts OpenAI (image)
// et/ou les blocs texte injectés — SEULEMENT au tour d'attache ; la
// réécriture parts→descripteur a lieu une fois le tour terminé (onFinal de
// dispatchSend, cf. rewriteAttachedUserMessage).
// `quotes` (optionnel) : passages de réponses cités (annotations.js), placés devant
// le texte dans `content` et portés à part par le message.
async function sendUserText(text, bakedContent, attachments, quotes) {
  clearComposerError();   // tout envoi effectif lève l'erreur affichée sous le composer
  ensureConversation();
  const ts = Date.now();
  appendUserMessage(text, ts, attachments, undefined, quotes);
  const baseText = annotatedContent(quotes, bakedContent != null ? bakedContent : text);
  let content = baseText;
  if (attachments && attachments.length) {
    content = await buildOutgoingContentForAttachments(baseText, attachments);
  }
  const msg = { role: 'user', content, ts };
  // Doctrine displayText (invariant n°1, META) : displayText = source UNIQUE
  // de la bulle dès que `content` diverge du littéral tapé. Trois causes,
  // cumulables : slash-skill bakée (bakedContent), passages cités, et attachments (content
  // parts au tour d'attache, puis texte + descripteurs après réécriture, ou
  // bloc fencé persistant pour un fichier texte) — sans displayText, la bulle
  // et la textarea d'édition fuiteraient descripteurs/fence après reload.
  if (bakedContent != null || content !== text) {
    msg.displayText = text;
  }
  if (attachments && attachments.length) msg.attachments = attachments;
  if (quotes && quotes.length) msg.quotes = quotes;
  currentThread.push(msg);
  maybeWriteSnippet(currentConvId, msg);
  persistCurrent();
  armIdleSummaryTimer();

  runGenerationFromCurrentThread();
}

// Extrait de secours (lot AA, niveau 1) : écrit UNE SEULE FOIS, au premier
// message user authentique d'une conversation, jamais recalculé ni invalidé
// ensuite — même discipline figée que le descripteur d'image (piège 17).
//
// Ancré dans sendUserText et non dans sendMessage : sendUserText est le cœur
// d'envoi PARTAGÉ (composer et drain A des interjections), donc le seul point
// d'écriture qui ne manque aucun chemin.
//
// Persisté sur la MÉTA, et c'est le point dur du lot : depuis le lot U,
// `messages` n'est peuplé que pour les conversations CHAUDES, donc un extrait
// dérivé à la volée serait correct sur la conversation affichée et muet sur
// toutes les lignes FROIDES de la sidebar, sans qu'aucun test pur ne le voie.
// Même raisonnement, mot pour mot, que celui qui a fait monter `agentIntent`
// à la méta (listAllConversations, storage.js).
//
// Passe OBLIGATOIREMENT par persistConversationField : c'est lui qui émet
// `conv-updated` sur tx.oncomplete (piège 24 a), donc la propagation
// multi-onglets. Une voie parallèle la perdrait en silence, sans rien casser
// de visible en mono-onglet.
//
// Cinq gardes, chacune pour une raison DISTINCTE — les énumérer ici pour
// qu'une simplification future n'en fusionne pas deux :
//   conv.title           titre manuel saisi avant l'envoi (ensureConversation le
//                        lit dans la topbar) : ne jamais le concurrencer ;
//   conv.snippet         écriture unique — le 2e message user ne réécrit rien ;
//   isAgentConversation  abstention EXPLICITE : un agent a déjà son libellé
//                        définitif (agentIntent), un snippet y serait une donnée
//                        morte que convLabel n'atteindrait jamais ;
//   msg._synthetic       message user non authentique (recall d'image) ;
//   !text                message sans texte (image seule) : rien à afficher, on
//                        laisse le placeholder et le niveau 2 titrera.
function maybeWriteSnippet(convId, msg) {
  if (!convId || !msg) return;
  const conv = loadConversation(convId);
  if (!conv) return;
  if (conv.title || conv.snippet) return;
  if (isAgentConversation(conv)) return;
  if (msg._synthetic) return;
  const text = conversationSnippet(messageTextForSummary(msg));
  if (!text) return;
  persistConversationField(convId, { snippet: text });
  // Les DEUX surfaces d'écran, comme applyGeneratedTitle : persister ne peint
  // rien. La sidebar serait rafraîchie de toute façon par le renderConvList de
  // persistCurrent juste après, mais s'appuyer là-dessus lierait l'affichage du
  // libellé à l'ordre de deux appels indépendants — la topbar, elle, n'a AUCUN
  // rafraîchisseur sur ce chemin (défaut relevé au premier passage du script de
  // vérification : l'extrait apparaissait en sidebar et pas en topbar).
  if (convId === currentConvId) setTitle(convLabel(loadConversation(convId)));
  renderConvList();
}

// Cœur de l'envoi : recherche mémoire (sur le dernier message utilisateur),
// bannière éventuelle, puis dispatch. Partagé par l'envoi normal et la relance
// après édition d'un message — pour ne pas dupliquer la logique mémoire+outils.
// Pré-requis : le dernier message utilisateur est déjà dans currentThread.
function runGenerationFromCurrentThread() {
  // Sortie du mode sélection (brief Cter) : point de convergence réel de
  // sendMessage/editUserMessage/regenerateResponse (piège 12) — un seul call
  // site plutôt que dispersé dans les 3 points d'entrée (décision Cter §2).
  exitMoveModeIfActive();
  // Erreur du tour PRÉCÉDENT levée ici, pour la même raison que l'armScrollCap
  // juste en dessous : les autres points d'effacement sont tous des gestes de
  // COMPOSER (frappe, envoi), et l'édition comme la régénération relancent un
  // tour sans jamais en passer par là. Le bandeau d'un stream mort survivait
  // donc au geste qui le répare — « Régénérer » sur une bulle vide laissait
  // affiché « Connexion interrompue » pendant le nouveau tour.
  clearComposerError();
  // Réarmement du plafond d'autoscroll : ICI et non dans `appendUserMessage`,
  // qui est une fonction d'AFFICHAGE — l'édition, la régénération et la reprise
  // d'une troncature relancent un tour sans jamais l'appeler (elles passent par
  // renderThread), et héritaient donc du plafond du tour précédent, levé. Ce
  // point de convergence est le même que celui du piège 12.
  armScrollCap(currentConvId);
  // Bulle envoyée gardée en haut de l'écran (réglage `pinSentMessage`) : posé
  // ICI pour la même raison que l'armScrollCap — l'édition et la régénération
  // relancent un tour sans passer par appendUserMessage. L'espace vide fait
  // coïncider le fond avec le plafond ; la bulle y est menée par une descente
  // animée (cf. pinSentMessageToTop / scrollToPinnedSentMessage, ui.js).
  if (loadSettings().pinSentMessage !== false) {
    pinSentMessageToTop(currentConvId);
    scrollToPinnedSentMessage();
  } else {
    clearThreadTailSpace();
    // Le tour qui démarre gouverne le défilement : la phase de stabilisation du
    // rendu qui précède (renderThread après troncature) n'a plus à coller au fond.
    scrollBottom(true);
  }
  const lastUser = currentThread.slice().reverse().find(m => m.role === 'user');
  // displayText = littéral tapé (slash-commande skill) ; à défaut, content. La
  // recherche mémoire porte sur le littéral, pas sur le corps de la skill injecté.
  const text = lastUser ? userTypedText(lastUser) : '';

  const settings = loadSettings();
  let matches = [];
  // Mode bare, ou résumés retirés par le filtre du contexte : aucune recherche,
  // donc ni injection ni bandeau de proposition.
  if (settings.summaryInjectionMode !== 'never' && !bareModeActive() && !contextExcludes('summaries')) matches = searchSummaries(text, currentConvId, activeSpaceId);

  if (settings.summaryInjectionMode === 'propose' && matches.length) {
    showSummaryBanner(matches, {
      inject: () => dispatchSend(matches),
      ignore: () => dispatchSend([]),
      always: () => { saveSettings({ summaryInjectionMode: 'auto' });  setSummaryInjectionModeUI('auto');  dispatchSend(matches); },
      never:  () => { saveSettings({ summaryInjectionMode: 'never' }); setSummaryInjectionModeUI('never'); dispatchSend([]); },
    });
    return;
  }

  dispatchSend(settings.summaryInjectionMode === 'auto' ? matches : []);
}

// Édition d'un message utilisateur passé (par index dans currentThread) :
// tronque tout ce qui suit, remplace le contenu, persiste, puis relance la
// génération par le même chemin que l'envoi normal. Passe par resolveSend (même
// détection/injection slash que l'envoi composer) : éditer en `/slug …` réinjecte
// le contenu COURANT de la skill, et un slug invalide n'altère PAS le thread.
// Retourne le message d'erreur (slug invalide) pour que l'appelant l'affiche SOUS
// LA ZONE D'ÉDITION (pas le composer) ; null en cas de succès.
// Refus commun aux deux réécritures d'historique (édition d'un message passé,
// régénération de la dernière réponse) quand un agent de CETTE conversation
// travaille. Un seul prédicat, `hasWorkingAgent` — le même que les gardes de
// suppression et de déplacement, et que `convBadgeState` : la question « cette
// conversation a-t-elle un enfant en vol ? » a UNE fonction (piège 18).
//
// Le motif n'est pas la concurrence d'écriture — l'agent écrit dans SON thread,
// pas dans celui du parent (piège 28) — mais la cohérence de ce que l'agent
// finira par réveiller. Le parent reprend un tour à la fin de son enfant, avec
// un résultat qui répond au fil TEL QU'IL ÉTAIT au spawn. Tronquer ce fil
// entre-temps fait atterrir le compte rendu derrière un message qui n'existait
// pas, ou pire, réécrit après coup : le modèle reçoit la réponse d'une question
// que l'historique ne pose plus.
//
// `sending` ne couvre pas ce cas et ne peut pas le couvrir : c'est un reflet
// d'ÉCRAN (piège 28). Un parent inerte dont trois agents tournent a
// `sending === false`, et les deux boutons étaient donc pleinement actifs.
function agentBusyRewriteRefusal(convId) {
  if (!hasWorkingAgent(convId)) return null;
  return 'Un agent de cette conversation travaille : son résultat va revenir ' +
    'dans ce fil. Attends qu\'il termine, ou interromps-le, avant de réécrire ' +
    'l\'historique.';
}

async function editUserMessage(index, newText) {
  if (sending || _sendResolving) return null;   // pas d'édition pendant un stream ni une résolution en vol
  // Agent en vol sur cette conversation : réécrire l'historique ferait revenir
  // son compte rendu dans un fil qui n'est plus celui qu'il a reçu. Message
  // rendu à l'appelant, qui l'affiche SOUS LA ZONE D'ÉDITION comme une erreur
  // de slug — même canal, l'utilisateur garde son texte et sa bulle ouverte.
  // C'est ici que le thread est muté : la garde d'UI ne remplace pas celle-ci.
  const agentRefusal = agentBusyRewriteRefusal(currentConvId);
  if (agentRefusal) return agentRefusal;
  const t = (newText || '').trim();
  if (index < 0 || index >= currentThread.length) return null;
  if (currentThread[index].role !== 'user') return null;
  if (!t && !quotesStandAlone(currentThread[index].quotes)) return null;
  // Réponse d'agent (X-1e) : jamais éditable — le message est le compte rendu
  // d'un travail réel, réécrire le ferait diverger de ce que l'agent a produit.
  // Troisième et DERNIÈRE voie fermée, celle qui compte : l'UI a retiré le
  // bouton et fermé enterEditMode (ui.js), mais c'est ici que le thread est
  // muté — une garde d'affichage ne protège pas un thread.
  if (currentThread[index].agentResult) return null;

  // Pièces jointes du message édité (c20) : figées AVANT tout await. Éditer le
  // texte ne touche jamais à la liste (ni ajout ni retrait) — elle est reportée
  // telle quelle sur le message réécrit, et l'édition re-déclenche un tour
  // d'attache (piège 17) : le content repart en content parts (image) / blocs
  // fencés (texte) / descripteurs (binaire) par le MÊME chemin que l'envoi
  // initial, puis onFinal de dispatchSend re-collapse en descripteur
  // (ils reciblent le dernier index user, donc le message édité après troncature).
  // Sans ça, l'édition détachait silencieusement l'image : le modèle régénérait
  // sa réponse sans la voir.
  const old = currentThread[index];
  const oldAttachments = old.attachments;
  const oldQuotes = old.quotes;   // passages cités : reportés tels quels, eux aussi
  // Commande bien formée en édition : même raison qu'à l'enqueue d'une
  // interjection — `resolveSend` n'en refuserait que la forme, à tort.
  const command = matchAsideCommand(t) !== null ? 'btw' : matchMiaouCommand(t);
  if (command) return commandContextRefusal(command, 'editing');

  // Résoudre AVANT toute mutation : un slug invalide laisse le thread intact et la
  // bulle en mode édition (l'utilisateur corrige), erreur remontée à l'appelant.
  // Même verrou que sendMessage : l'await resolveSend peut attendre IDB.
  // buildOutgoingContentForAttachments est async lui aussi : il rentre dans le
  // MÊME bloc _sendResolving/finally (garde de réentrance) — sinon ce second await rouvre
  // une fenêtre de double-tir entre la résolution et la mutation du thread. Il
  // ne touche pas au thread, il peut donc précéder la troncature.
  let r, content;
  _sendResolving = true;
  try {
    r = await resolveSend(t);
    if (r.ok && oldAttachments && oldAttachments.length) {
      content = await buildOutgoingContentForAttachments(annotatedContent(oldQuotes, r.content), oldAttachments);
    }
  } finally {
    _sendResolving = false;
  }
  if (!r.ok) return r.error;
  if (content === undefined) content = annotatedContent(oldQuotes, r.content);

  // Calculé AVANT la troncature : c'est elle qui retire la frontière.
  const undone = compactionUndoneNotice(currentThread, index + 1);
  const branches = stowThreadTail(index);   // la suite écartée est gardée (branches.js)
  if (undone) showCompactionUndoneBanner(undone);   // ui.js
  const msg = { role: 'user', content, ts: Date.now() };
  // Doctrine displayText alignée sur sendUserText : source UNIQUE de la bulle
  // dès que `content` diverge du littéral tapé. Trois causes cumulables — skill
  // bakée, passages cités, et attachments (parts/blocs fencés/descripteurs). Sans l'élargir aux
  // attachments, la textarea d'une future ré-édition fuiterait fences/descripteurs.
  if (r.isSkill || content !== r.literal) msg.displayText = r.literal;
  if (oldAttachments) msg.attachments = oldAttachments;
  if (oldQuotes) msg.quotes = oldQuotes;
  currentThread[index] = msg;
  persistCurrent(branches);                             // troncature écrite avant relance
  renderThread(currentThread);                  // détruit la bulle d'édition (+ son erreur)
  runGenerationFromCurrentThread();
  return null;
}

// Régénère la dernière réponse assistant : tronque après le dernier message
// user (élimine la réponse, ses acks d'outils et les bulles de tours
// intermédiaires), puis relance par le cœur commun — même chemin que l'envoi
// et l'édition (piège n°12), pas de duplication de la logique mémoire/outils.
// Un seul clic, pas de confirmation (cohérent avec editUserMessage) : le
// bouton n'est de toute façon visible que sur la dernière bulle assistant
// (cf. syncLastAssistantActions, ui.js), donc le geste est déjà borné.
function regenerateResponse() {
  if (!configured || sending) return;
  // Agent en vol : même motif que dans editUserMessage — tronquer le fil ferait
  // revenir le compte rendu de l'agent derrière un historique qui n'est plus
  // celui auquel il répond. Refus SILENCIEUX ici, à dessein : le bouton est
  // déjà masqué par syncLastAssistantActions dans cet état, donc ce chemin
  // n'est atteint que par un DOM périmé (même raisonnement que la double
  // vérification de continueTruncated). Il n'y a personne à qui expliquer quoi
  // que ce soit — la garde n'est là que pour que le thread ne soit pas muté.
  if (agentBusyRewriteRefusal(currentConvId)) return;
  const kept = regenerateKeptLength(currentThread);   // utils.js — coupe partagée avec onRegenBtn
  if (!kept) return;
  // Calculé AVANT la troncature : c'est elle qui retire la frontière.
  const undone = compactionUndoneNotice(currentThread, kept);
  const branches = stowThreadTail(kept);   // la réponse écartée est gardée (branches.js)
  if (undone) showCompactionUndoneBanner(undone);   // ui.js
  persistCurrent(branches);                             // troncature écrite avant relance
  renderThread(currentThread);
  runGenerationFromCurrentThread();
}

// Reprend la génération d'une réponse assistant tronquée (finish_reason:
// 'length', feature C) : appelle dispatchSend en mode continuation, SANS
// passer par runGenerationFromCurrentThread — pas de recherche mémoire ni de
// bannière résumés pour un simple raccord de texte coupé (le dernier message
// user, lui, a déjà été traité lors du tour qui a produit la troncature).
function continueTruncated(btn) {
  if (!configured || sending) return;
  const wrap = btn.closest('.msg');
  if (!wrap) return;
  const idx = msgIndex(wrap);
  if (idx < 0) return;
  const msg = currentThread[idx];
  // Garde : le message doit être le DERNIER assistant du fil (cohérent avec le
  // bouton, déjà désactivé ailleurs par syncLastAssistantActions — double
  // vérification ici car le DOM peut être périmé si l'utilisateur a été rapide)
  // et porter encore le flag truncated.
  if (!msg || msg.role !== 'assistant' || !msg.truncated) return;
  const lastAssistantIdx = currentThread.reduce((acc, m, i) => (m.role === 'assistant' ? i : acc), -1);
  if (idx !== lastAssistantIdx) return;
  // Même garde au point de mutation que sur le bouton : une compaction posée
  // après cette réponse l'a retirée de ce qui part au modèle (compactionFollows).
  if (compactionFollows(currentThread, idx)) return;
  // Second point d'effacement, non couvert par runGenerationFromCurrentThread :
  // cette reprise appelle dispatchSend directement (pas de recherche mémoire
  // pour un raccord de texte). C'est le cas le plus criant — le bandeau annonce
  // une réponse incomplète, et « Continuer » est précisément ce qu'il invite à
  // faire : le laisser affiché contredit le geste qu'il a provoqué.
  clearComposerError();
  dispatchSend([], { continueIndex: idx, wrap });
}

// Réécriture UNIQUE parts→descripteur (politique de persistance) : mute en
// place le message user à `idx` de currentThread si son `content` est encore
// un tableau de content parts (collapseAttachedMessageContent, resources.js,
// IDEMPOTENTE — no-op si déjà une string). Appelée depuis onFinal de
// dispatchSend (couvre à la fois une fin normale ET un tour avorté : les deux
// chemins de runConversation appellent onFinal, cf. api.js) : après un tour
// avorté, le message NE DOIT PAS rester en parts indéfiniment, sinon le
// prochain envoi repousserait le même base64 (violation de « images envoyées
// SEULEMENT au tour d'attache »). Filet supplémentaire au tout début de
// dispatchSend (voir plus bas) pour le cas plus rare d'une exception réseau
// qui court-circuite onFinal.
// `thread` explicite depuis T-1a : cette réécriture appartient à la génération
// qui vient de terminer son tour, pas à l'écran. Lire currentThread ici ferait
// collapser le message d'une AUTRE conversation dès que l'utilisateur navigue
// pendant la génération.
function rewriteAttachedUserMessage(thread, idx) {
  if (idx < 0 || idx >= thread.length) return;
  const m = thread[idx];
  if (m.role !== 'user' || !Array.isArray(m.content)) return;
  m.content = collapseAttachedMessageContent(m.content, m.attachments);
}

async function dispatchSend(matches, continuation) {
  hideSummaryBanner();
  // Filet : toute ANCIENNE pièce jointe encore en content-parts (message
  // user antérieur au dernier, dont le tour précédent n'a pas pu réécrire —
  // ex. exception réseau qui a court-circuité onFinal) est collapsée avant de
  // reconstruire le payload, pour ne jamais repousser deux fois le même
  // base64. Le dernier message user (tour courant) n'est jamais concerné ici :
  // s'il porte des attachments fraîchement attachés, c'est lui qui doit partir
  // en parts CE tour-ci.
  // Paire (serveur, modèle) qui va produire cette réponse, capturée ici pour
  // tout l'échange et figée sur la conversation.
  const target = activeTarget();
  pinScreenTarget(target);
  const model = target.model;
  const serverName = (target.server || {}).name || '';   // provenance, persistée sur chaque message assistant
  // Les verdicts de santé posés en fin d'échange jugent le serveur interrogé,
  // pas celui de la conversation affichée entre-temps.
  const serverId = (target.server || {}).id || null;
  const reasoningEffort = activeReasoningEffort();

  // Génération de cet échange (lot T-1a). À partir d'ici, TOUS les hooks mutent
  // `gen.thread` et persistent via persistGeneration(gen) — jamais currentThread
  // / persistCurrent, qui suivent l'ÉCRAN et pointeraient sur une autre
  // conversation dès que l'utilisateur navigue. Le thread de la génération EST
  // celui de l'écran (même référence, pas une copie) tant que la conversation
  // reste affichée : les mutations des hooks restent donc directement visibles
  // par renderThread, exactement comme avant le lot.
  //
  // Déclarée AVANT le filet de collapse ci-dessous, qui opère déjà sur
  // `gen.thread` : l'ordre inverse touchait une TDZ (« Cannot access 'gen'
  // before initialization ») qui avortait tout envoi.
  const gen = createGeneration(currentConvId, currentThread, { model, server: target.server, reasoningEffort });
  registerGeneration(gen);
  // Lignes « l'utilisateur a défait … » en attente (mcp-local-restore.js) :
  // prises par CETTE génération, portées par toutes ses requêtes du tour.
  // Section retirée par le filtre : elles RESTENT en attente, les prendre les
  // effacerait du record sans que le modèle les ait jamais reçues.
  gen.localNotes = typeof takeLocalRestoreNotes === 'function' && gen.contextExcluded.indexOf('local_restores') < 0
    ? takeLocalRestoreNotes(gen.convId) : [];
  // Titrage précoce (lot AA, niveau 2). Émis ICI, sans être attendu : c'est le
  // seul point où le modèle est résolu, où `gen` existe, et où le fetch de
  // titrage peut partir AVANT celui de la génération — un await l'inverserait.
  maybeEarlyTitle(gen);
  {
    const lastUserAt = gen.thread.reduce((acc, m, i) => (m.role === 'user' ? i : acc), -1);
    for (let i = 0; i < gen.thread.length; i++) {
      if (i !== lastUserAt) rewriteAttachedUserMessage(gen.thread, i);
    }
  }
  // Le contexte de la GÉNÉRATION, pas de l'écran : la sélection MCP et les
  // descriptions dynamiques sont celles figées par `gen` (créé juste au-dessus),
  // donc `mcpDisabledFor` lit son champ plutôt que l'état d'écran qui a pu
  // changer depuis.
  const genCtx = { convId: gen.convId, spaceId: gen.spaceId };
  pinConvMemories(genCtx);   // memory.js
  const sysParts = systemMessageParts(genCtx);
  const sys = buildSystemMessage(sysParts);
  // Résout les références de ressources ([resource_ref:…]) dans les entry.result
  // des tool-acks avant d'appeler expandThread. Inline → contenu UTF-8 décodé
  // (byte-identique d'un tour à l'autre via session cache) ; binary → descripteur.
  const threadMsgs = expandThread(resolveRecallImages(resolveResourceRefs(gen.thread)));

  // Injection éphémère du contexte dynamique (date/heure, modèle, mémoire) +,
  // en sibling, le listing skills autotrigger — en préfixe du dernier message
  // utilisateur, pour préserver le préfixe stable (system + historique[0..N-1])
  // et permettre le KV cache prefix matching. Deux blocs distincts, concaténés
  // côte à côte (skills puis contexte), pas fusionnés en un seul appel.
  // Exclut les messages user SYNTHÉTIQUES (recall image, expandThread — flag
  // _synthetic) : l'injection <miaou_context> doit viser le dernier message user
  // AUTHENTIQUE, pas une ré-injection d'image (brief A2).
  // Prédicat PARTAGÉ avec buildContextManifest (utils.js), qui scinde le fil au
  // même endroit pour l'inspecteur de contexte : le réécrire ici ferait décrire
  // à la barre un découpage que le payload ne suit pas.
  const lastUserIdx = lastAuthenticUserIndex(threadMsgs);
  const dynParts = contextBlockParts(matches, gen.model, gen.localNotes, genCtx);
  // Photo du thread AVANT injection du préfixe dynamique, pour le manifeste de
  // contexte (plus bas) : buildContextManifest compte déjà `dynParts` en entrées
  // séparées — lui passer le thread préfixé recompterait les blocs dynamiques
  // une deuxième fois dans l'agrégat thread (bug payé : pilule gonflée de
  // ~600 tokens entre l'envoi et le calibrage sur l'usage réel). Les deux
  // autres call-sites (computeContextManifestNow, recomputeLastContextManifest)
  // passent naturellement un thread sans préfixe : même convention ici.
  const manifestThreadMsgs = threadMsgs.slice();
  // Bloc vide (mode bare sans date/modèle, parts filtrées) : rien à préfixer.
  const ctxBlock = buildContextBlock(matches, gen.model, gen.localNotes, genCtx);
  if (lastUserIdx >= 0 && ctxBlock) {
    // Le préfixe éphémère ne porte plus que ce qui bouge VRAIMENT d'un tour à
    // l'autre : date/heure, résumés injectés (fonction du message envoyé),
    // souvenirs du Space, et le manifeste de bibliothèque quand l'utilisateur
    // l'a explicitement demandé. Le contexte skills et les consignes MCP sont
    // remontés dans le message système (systemMessageParts) — ils ne changeaient
    // qu'à un geste explicite, et les garder ici les faisait glisser derrière
    // chaque nouveau message user sans jamais être servis du cache.
    const prefix = ctxBlock + '\n\n---\n\n';
    const lastContent = threadMsgs[lastUserIdx].content;
    // Tour d'attache (brief A lot 2) : `content` peut être un tableau de
    // content parts OpenAI (image jointe) — le préfixe dynamique s'insère alors
    // DANS la première part texte (créée si absente), jamais par concaténation
    // de chaîne sur le tableau (produirait "[object Object]…").
    threadMsgs[lastUserIdx] = {
      role: 'user',
      content: Array.isArray(lastContent)
        ? prefixTextInContentParts(lastContent, prefix)
        : prefix + lastContent,
    };
  }

  // `_synthetic` est un marqueur interne : on le retire du payload
  // réseau — chaque message ne porte que {role, content} comme le reste.
  // Message système vide (mode bare sans description d'Espace) : omis plutôt
  // qu'envoyé à content '' — certains backends stricts le refusent.
  const apiMessages = (sys.content ? [sys] : []).concat(threadMsgs.map(m =>
    m && m._synthetic ? { role: m.role, content: m.content } : m
  )).filter(Boolean);

  // Manifeste du DERNIER ENVOI RÉEL (brief B) : dérivé des mêmes sous-parts
  // que le payload qui part sur le fil, jamais re-parsé depuis les strings déjà
  // concaténées (audit §6). Thread SANS le préfixe dynamique (photo
  // manifestThreadMsgs prise avant l'injection ci-dessus) : les blocs
  // dynamiques sont déjà ventilés en entrées séparées via `dynParts`.
  // Recalculé à nouveau en fin de tour (recomputeLastContextManifest) une fois
  // les tool-acks/la réponse assistant ajoutés ; ici il doit déjà être posé
  // AVANT l'appel réseau pour que la pilule (syncContextCounter ci-dessous) et
  // le drawer, ouvert pendant le streaming, montrent la même chose — bug payé :
  // sans ce syncContextCounter(), la pilule restait au total du tour précédent
  // tant que le tour en cours n'était pas terminé, alors que le drawer (ouvert
  // au clic, recalculé à l'instant) affichait déjà le nouveau total.
  _lastContextManifest = contextManifestFrom(sysParts, dynParts, manifestThreadMsgs, genCtx);
  syncContextCounter();

  // Descripteurs byte-stables des images du TOUR COURANT (brief A lot 2) :
  // si le dernier message user part en content parts (tour d'attache), on
  // pré-calcule les mêmes lignes de descripteur que la réécriture définitive
  // post-tour (formatAttachmentDescriptor, depuis les champs FIGÉS de
  // message.attachments). streamCompletion (api.js) les utilise UNIQUEMENT si
  // la dégradation vision-less remplace les parts image — le brief exige
  // « texte + descripteur à la place », jamais un strip sans équivalent
  // textuel. Seul le dernier message user peut porter des parts (le filet en
  // tête de cette fonction a collapsé les messages antérieurs).
  let imageDescriptors;
  {
    const lastUserMsg = gen.thread.reduce((acc, m) => (m.role === 'user' ? m : acc), null);
    if (lastUserMsg && Array.isArray(lastUserMsg.content) && lastUserMsg.attachments) {
      imageDescriptors = lastUserMsg.attachments
        .filter(a => a && a.kind === 'image')
        .map(formatAttachmentDescriptor);
    }
  }

  // Flag vision manuel (brief A2) : le modèle qui va produire cette réponse
  // (`model` = activeModel(), override conv inclus) est-il marqué « sans vision »
  // sur le serveur actif ? Si oui, streamCompletion dégrade proactivement les
  // parts image en descripteur, sans attendre un 400 qu'Ollama ne renvoie pas.
  const visionDisabled = !serverModelVisionEnabled(target.server, model);

  // Mode continuation (feature C) : reprise d'une réponse assistant tronquée
  // (finish_reason: 'length'). Le thread ci-dessus se termine déjà par ce
  // message assistant — le payload API est construit EXACTEMENT comme pour un
  // envoi normal (system + historique + injection de contexte sur le dernier
  // message user), le modèle voit sa propre réponse coupée en dernier tour et
  // la continue. `prefix` = contenu déjà persisté de ce message ; la bulle
  // existante (`continuation.wrap`) est réutilisée, pas de nouvelle bulle.
  const isContinuation = !!continuation;
  const prefix = isContinuation ? gen.thread[continuation.continueIndex].content : '';

  // La bulle vive vit sur `gen` depuis T-1b (plus une variable en closure) :
  // c'est ce qui permet à un détachement de la mettre à null et aux hooks de
  // tester genOwnsScreen(gen) avant tout effet DOM. Un envoi part toujours de la
  // conversation affichée, donc on possède l'écran ici.
  if (isContinuation) {
    gen.wrap = continuation.wrap;
    // Retire le bandeau de troncature au démarrage : la génération reprend,
    // le message n'est plus dans un état "en attente de continuation".
    const banner = gen.wrap.querySelector('.msg-truncated');
    if (banner) banner.remove();
    startWaiter(gen.wrap.querySelector('.body'));   // état WAITING, comme startAssistantMessage
    scrollBottom(true);   // clic "continuer" explicite : toujours suivre
  } else {
    gen.wrap = startAssistantMessage(model, serverName);
  }
  // Acks MCP pré-rendus (avant await réseau) : { ack: descripteur brut, entry:
  // entrée currentThread, node: nœud DOM }. Stockés ici pour que onToolAcks
  // puisse rétro-appliquer la classe d'erreur si ack.error a été posé après l'await.
  let earlyRendered = [];
  // Fin nominale (finish 'stop') : seul cas où la file d'interjections
  // résiduelle part en drain A (settleInterjectionQueue, finally ci-dessous).
  // 'aborted'/'length'/erreur → reflux composer (arbitrages lot Q).
  let endedNominal = false;
  setSending(true);
  try {
    await runConversation(apiMessages, {
      gen,   // porteur de l'AbortController du tour (abort ciblé, lot T-1a)
      model,
      purpose: 'chat',   // statistiques d'usage (usage-stats.js)
      reasoningEffort,
      imageDescriptors,   // descripteurs du tour courant pour la dégradation vision-less
      visionDisabled,     // brief A2 : modèle marqué sans vision → dégradation proactive
      // Une continuation ne relance JAMAIS d'outils : autoriser des tool_calls
      // ici ouvrirait des cas de raccord ingérables (tours intermédiaires qui
      // pousseraient de nouvelles bulles alors qu'on veut concaténer le texte
      // dans la bulle existante). Cf. h.noTools, api.js/runConversation.
      noTools: isContinuation,
      // Stop pendant l'attente d'une limite de débit : la bulle montre le refus du
      // serveur plutôt que rien. Pas sur une continuation, qui garde son texte.
      dropAsRefusal: !isContinuation,
      // (a) mémoriser le partiel du tour sur la génération — TOUJOURS : c'est
      // la seule donnée qui ne vit nulle part ailleurs (le DOM ne survit pas au
      // détachement), et sans elle le rebranchement mid-stream perdrait le texte
      // déjà reçu. (b) peindre — seulement si on possède l'écran : sinon
      // streamInto/setReasoning enfileraient un `wrap` détaché dans leur slot de
      // throttle partagé, et le timer repeindrait un sous-arbre orphelin (voire
      // écraserait le rendu de la génération qui, elle, possède l'écran).
      onDelta: (full) => {
        gen.partialContent = isContinuation ? prefix + full : full;
        setGenPhase(gen, 'answering');
        if (genOwnsScreen(gen)) streamInto(gen.wrap, gen.partialContent);
      },
      onReasoning: (full) => {
        gen.partialReasoning = full;
        setGenPhase(gen, 'reasoning');
        if (genOwnsScreen(gen)) setReasoning(gen.wrap, full);
      },
      onToolTour: (content, toolCalls, group) => {
        // Frontière de tour : le partiel accumulé est consommé (soit finalisé
        // en message, soit abandonné) — le remettre à zéro, sinon un
        // rebranchement ultérieur ré-afficherait le texte du tour précédent.
        gen.partialContent = '';
        gen.partialReasoning = '';
        if (content && content.trim()) {
          // Le tour tool_calls a produit du texte visible : on le finalise dans
          // sa propre bulle et on en ouvre une nouvelle pour la suite.
          const tourTs = Date.now();
          const tourMsg = { role: 'assistant', content, model, ts: tourTs };
          if (serverName) tourMsg.server = serverName;
          gen.thread.push(tourMsg);   // avant finalizeAssistant, cf. onFinal
          if (genOwnsScreen(gen)) {
            finalizeAssistant(gen.wrap, content);
            revealMsgTimestamp(gen.wrap, tourTs);
            gen.wrap = startAssistantMessage(model, serverName);
          }
          persistGeneration(gen);
        } else if (genOwnsScreen(gen)) {
          resetAssistant(gen.wrap);
        }
        // Les outils du tour s'exécutent maintenant, et jusqu'à onToolAcks.
        // APRÈS le message de tour éventuel : il ferme la bulle, et l'étape
        // annoncée (genComposerGoal) ne se calcule que sur la bulle qui s'ouvre.
        noteToolTourForSteps(gen, toolCalls, group);
        setGenPhase(gen, 'tools');
      },
      // Vidange ANTICIPÉE des acks MCP poussés de manière synchrone par
      // callRemoteTool AVANT son premier await — et de celui d'un outil interne
      // qui attend l'utilisateur (ask_confirmation, AZ-0), même contrat. Appelé
      // par api.js juste après le démarrage de callTool() et AVANT l'await,
      // pour que la ligne s'affiche pendant l'attente (pas seulement après).
      // Les acks des outils internes précédents du tour, déjà servis, partent
      // avec : seul le DERNIER, celui de l'appel en vol, est marqué en attente.
      onEarlyAcks: ({ args, sink } = {}) => {
        const owns = genOwnsScreen(gen);
        // Lu avant les insertions DOM ci-dessous : cf. streamInto/finalizeAssistant,
        // sinon isAtBottom() verrait déjà le nouveau contenu et répondrait "faux"
        // même quand l'utilisateur suivait le fil.
        const follow = owns && shouldFollowStream(gen.convId);
        // La file du tour de CETTE boucle (AZ-0a), jamais une file partagée.
        const pending = drainToolAcks(sink);
        pending.forEach((ack, i) => {
          // Whitelist unique ACK_COPY_FIELDS (utils.js) : couvre aussi les
          // champs d'enrichissement cross-turn, déjà posés si un outil interne
          // précédent a été drainé ici en même temps qu'un MCP.
          const entry = copyAckFields(ack, { role: 'tool-ack' });
          gen.thread.push(entry);
          // node null si détachée : earlyRendered garde l'entrée (la rétro-
          // application d'erreur en onToolAcks porte sur la DONNÉE, elle doit
          // avoir lieu dans les deux cas), seul le nœud DOM manque.
          const node = owns ? placeToolAck(gen.wrap, entry, undefined, pendingToolBlockCount(sink)) : null;
          // Appel parti, réponse pas encore là : la loupe s'affiche DÈS
          // MAINTENANT, et la fiche porte déjà les ARGUMENTS — sans eux,
          // inspecter un appel en vol ne montrerait que son nom, ce qui rate
          // l'intérêt de la surface. Drapeau volatil, retiré par
          // settleEarlyAckPending. Seulement l'appel en vol (le dernier) : les
          // précédents ont déjà répondu, les marquer en attente serait faux.
          if (i === pending.length - 1) markEarlyAckPending(entry, node, args);
          earlyRendered.push({ ack, entry, node });
        });
        applyStepLabels(gen);   // étiquette déjà reçue pour ce tour (lot AW)
        if (follow) scrollBottomCapped(gen.convId);
      },
      // Question à l'utilisateur posée par un outil interne (AZ-0) : son
      // ack vient de passer dans le fil (onEarlyAcks). Il reçoit les champs
      // d'un appel servi et un résultat provisoire, puis la conversation est
      // écrite : rechargée pendant l'attente, elle garde un groupe complet.
      // L'enrichissement à la réponse (onEnrichLastAck, `early`) remplace le
      // résultat ; onFinal réécrit tout.
      onQuestionPosed: (payload) => {
        const last = earlyRendered[earlyRendered.length - 1];
        if (!last) return;
        Object.assign(last.entry, ackEnrichmentFields(payload));
        refreshAckInspectAffordance(last.node, last.entry);
        persistGeneration(gen);
      },
      // Vidange des acks d'outils APRÈS l'exécution des outils d'un tour, donc
      // AVANT la réponse finale : ils sont la provenance de la réponse et doivent
      // la précéder. Placés DANS la bulle assistant (`wrap`), entre l'en-tête
      // (icône + nom du modèle) et le corps (patienteur puis réponse), via
      // placeToolAck. Pas de persistCurrent ici (mutation mémoire + DOM seulement) :
      // l'unique écriture de l'échange a lieu dans onFinal.
      onToolAcks: ({ usage, sink } = {}) => {
        // Rétro-application de l'état d'erreur sur les acks MCP déjà rendus : après
        // l'await réseau, callRemoteTool a pu poser ack.error = true sur le descripteur
        // brut. On met à jour l'entrée currentThread et le nœud DOM si présent.
        // La mutation de `entry` (donnée) a lieu dans TOUS les cas — c'est elle
        // qui est persistée et rendue au reload. Le nœud DOM est null si la
        // génération était détachée au moment de l'ack : rien à rétro-appliquer.
        for (const { ack, entry, node } of earlyRendered) {
          if (ack.error && !entry.error) {
            entry.error = true;
            // Refus d'autorisation (campagne AB) : posé par callRemoteTool sur
            // le descripteur brut dans le même `catch` que `error`, donc APRÈS
            // que onEarlyAcks a copié l'entrée. Sans cette reprise, les champs
            // resteraient sur `ack` et ne seraient ni persistés ni rendus — le
            // lien n'existerait que dans un objet que personne ne relit.
            // Whitelist unique : copyAckFields, jamais une copie champ par champ.
            copyAckFields(ack, entry);
            if (node) {
              node.classList.add('ack-error');
              const lbl = node.querySelector('.ack-label');
              if (lbl) {
                lbl.textContent = '';
                ACK_KINDS.mcp_call.renderLabel(entry, lbl);
                refreshAckTail(lbl, entry);
              }
              // Même différé que la loupe (cf. onEnrichLastAck) : l'ack a été
              // peint avant le round-trip, l'entrée ne portait alors rien qui
              // permette de décider de cette affordance.
              refreshAckAuthorizationAffordance(node, entry);
            }
          }
        }
        earlyRendered = [];

        const owns = genOwnsScreen(gen);
        // Lu avant les insertions DOM ci-dessous, même raison que onEarlyAcks.
        const follow = owns && shouldFollowStream(gen.convId);
        // Files du tour de CETTE boucle (AZ-0a). Blocs vidés AVANT de peindre
        // les acks : placeToolAck en lit le nombre (resource_stored d'un
        // binaire rendu par placeToolBlocks, pas en double).
        const pending = drainToolAcks(sink);
        // Blocs NON-text renvoyés par un outil distant (image/resource/binaire) :
        // rendus DANS la bulle courante via la cascade de blocs non-text, purement éphémères —
        // jamais poussés dans currentThread ni persistés. Une génération
        // détachée les PERD (ils ne sont ni persistés ni reconstructibles) : c'est
        // la contrepartie assumée de leur nature éphémère.
        const blocks = drainToolBlocks(sink);
        for (const ack of pending) {
          // Whitelist unique ACK_COPY_FIELDS (utils.js) : couvre aussi les
          // champs d'enrichissement cross-turn (posés par updateLastPendingToolAck
          // via le hook onEnrichLastAck, après exécution de chaque outil interne).
          const entry = copyAckFields(ack, { role: 'tool-ack' });
          gen.thread.push(entry);
          if (owns) placeToolAck(gen.wrap, entry, undefined, blocks.length);
        }
        if (owns && blocks.length) placeToolBlocks(gen.wrap, blocks);
        applyStepLabels(gen);   // étiquette déjà reçue pour ce tour (lot AW)
        if (follow) scrollBottomCapped(gen.convId);

        // Recalcul MI-ÉCHANGE (pas seulement en fin de tour) : un tour d'outils
        // vient de se clore (tool-acks poussés dans currentThread ci-dessus),
        // potentiellement pas le dernier de la boucle (api.js relance tant que
        // finish_reason === 'tool_calls', jusqu'à MAX_TURNS). Sans ce recalcul,
        // un outil qui renvoie beaucoup de volume (ex. lecture de fichier
        // volumineuse) restait invisible dans la pilule/le drawer tant que
        // l'échange entier (potentiellement plusieurs tours) n'était pas
        // terminé — l'utilisateur ne pouvait pas réagir avant d'avoir déjà
        // saturé le contexte. midTurn=true : le drawer distingue ce total
        // encore provisoire d'un total de fin d'échange stable.
        // Effets d'ÉCRAN : le manifeste de contexte affiché décrit l'envoi de la
        // conversation AFFICHÉE. Une génération détachée qui les déclencherait
        // ferait afficher le contexte d'une autre conversation dans la pilule et
        // le drawer.
        if (owns) {
          recomputeLastContextManifest(matches, true, gen.localNotes);
          applyUsageToLastManifest(usage);
          syncContextCounter();
        }
        // Outils du tour exécutés : api.js relance aussitôt le modèle. Le tour
        // qui s'ouvre n'a encore rien reçu — on repart de l'attente, et le
        // cycle raisonnement/réponse se rejoue. C'est l'attente D'APRÈS des
        // résultats d'outils : la distinguer de 'waiting' est tout l'intérêt
        // de l'étape, sans quoi le composer réannonce « le modèle travaille »
        // alors que ce qu'il fait — digérer ce que les outils ont rendu — est
        // justement ce que l'utilisateur attend de voir nommé. Si la boucle
        // s'arrête ici (dernier tour), onFinal enchaîne sur setSending(false)
        // et le placeholder quitte de toute façon le mode génération.
        setGenPhase(gen, 'analyzing');
      },
      // Enrichit l'ack du tool_call qui vient de s'exécuter avec les champs
      // nécessaires à la réinjection cross-turn. Appelé par api.js après chaque
      // outil, AVANT onToolAcks. Pour les outils distants et ceux qui attendent
      // l'utilisateur (`early`) l'ack est déjà dans earlyRendered ; pour les
      // autres internes il est dans la file du tour (`sink`).
      // Liste des champs : ackEnrichmentFields (utils.js), partagée avec les
      // deux hooks d'agents.js — dont `webMeta` d'un appel MCP (lot AI).
      onEnrichLastAck: (payload) => {
        const early = payload && payload.early;
        const fields = ackEnrichmentFields(payload);
        if (early) {
          const last = earlyRendered[earlyRendered.length - 1];
          if (last) {
            Object.assign(last.entry, fields);
            // L'ack MCP a été PEINT par onEarlyAcks, avant le round-trip
            // réseau — donc avant que `args`/`result` n'existent. `pending` lui
            // donne sa loupe dès ce moment-là ; ici on retire le drapeau, on
            // repose l'affordance si elle manquait (lot Z-2 : sans cette
            // rétro-application elle n'apparaissait qu'après avoir quitté et
            // rouvert la conversation, le reload relisant l'entrée enrichie), et
            // on rafraîchit le drawer s'il est ouvert SUR cette entrée — sinon
            // il resterait sur « réponse en attente » alors qu'elle est arrivée.
            // Même motif que la rétro-application d'erreur de `onToolAcks` :
            // muter la donnée TOUJOURS, peindre si le nœud existe (null quand la
            // génération est détachée — le rendu à l'attache lira alors le
            // prédicat à jour).
            settleEarlyAckPending(last.entry, last.node);
          }
        } else {
          updateLastPendingToolAck(fields, undefined, payload && payload.sink);
        }
      },
      // Interjections (lot Q, drain B) : appelé par runConversation à la
      // frontière de tour, APRÈS onToolAcks — les acks du tour sont déjà dans
      // currentThread, l'entrée user s'insère donc TOUJOURS entre deux groupes
      // (enrichedAckGroups/[call:…] intacts par construction). Splice synchrone
      // (réentrance) puis résolution ; content = ce qui part réellement sur le
      // fil (skill bakée au contenu COURANT), displayText = littéral. Pas de
      // persistCurrent ici (même doctrine que onToolAcks) : l'unique écriture
      // de l'échange a lieu dans onFinal. Côté DOM : la bulle en cours est
      // close en « shell » d'acks (revue maquette 2026-07-17 : la suite du
      // travail se matérialise SOUS l'interjection), la bulle user apparaît,
      // et un wrap NEUF s'ouvre — l'ancien ne reçoit plus jamais rien.
      onInterjections: async () => {
        // La file appartient à la CONVERSATION où l'interjection a été tapée
        // (X-1e), plus à l'écran : cette génération draine la sienne, qu'on la
        // regarde ou non. C'est ce qui donne une réponse stable à « qui va
        // recevoir ce message ? » — sous la forme précédente (un tableau unique
        // gardé par genOwnsScreen), la même file suivait l'écran d'une
        // conversation à l'autre et son destinataire changeait avec lui.
        // Les effets DOM plus bas restent gardés par genOwnsScreen, un par un :
        // muter le thread TOUJOURS, peindre seulement si l'écran est possédé
        // (piège 28).
        const batch = takePendingInterjections(gen.convId);
        if (!batch.length) return null;
        const literal = joinInterjectionLiterals(batch.map(b => b.literal));
        if (!literal) return null;
        // Échec résiduel (skill désactivée pendant la génération) : littéral
        // tel quel — chaque élément a déjà passé la garde à l'enqueue.
        let r = null;
        try { r = await resolveSend(literal); } catch (e) { r = null; }
        const content = (r && r.ok) ? r.content : literal;

        // Clôture du tour interrompu en une VRAIE bulle assistant (revue
        // maquette 2026-07-17 : la suite du travail se matérialise SOUS
        // l'interjection). État de `wrap` à ce point : onToolTour a DÉJÀ tourné
        // (api.js l'appelle avant les acks) — si le tour a produit du texte, il
        // l'a finalisé dans SA propre bulle et ouvert ce `wrap` neuf ; sinon il
        // a reposé le patienteur. Le texte du tour n'est donc JAMAIS dans `wrap`
        // ici : cette bulle ne porte que les acks du tour. On matérialise un
        // message assistant à content VIDE (surtout pas re-lire un texte déjà
        // consommé — double bulle), pour donner aux acks un hôte dans
        // currentThread. Sans lui, renderThread les rendrait nus au reload
        // (branche orpheline). Live ET reload passent alors par le MÊME chemin
        // (placeToolAck dans cette bulle), sans classe spéciale. finalizeAssistant
        // clôt la bulle avec son chrome, horodatage inclus (exigence du brief).
        const tourTs = Date.now();
        // `_acksOnly` : marque cette bulle comme hôte d'acks sans texte, pour
        // que expandThread l'élague du payload (assistant vide = bruit KV) sans
        // toucher à un éventuel assistant final réellement vide venu d'ailleurs.
        const tourMsg = { role: 'assistant', content: '', model, ts: tourTs, _acksOnly: true };
        if (serverName) tourMsg.server = serverName;
        gen.thread.push(tourMsg);
        if (genOwnsScreen(gen)) {
          finalizeAssistant(gen.wrap, '');
          revealMsgTimestamp(gen.wrap, tourTs);
        }

        // Message user de l'interjection : authentique (jamais _synthetic —
        // l'injection <miaou_context> doit pouvoir le viser), content = ce qui
        // part sur le fil, displayText = littéral. Bulle rendue comme n'importe
        // quel message user envoyé, horodatage compris (exigence du brief).
        const userTs = Date.now();
        gen.thread.push(buildInterjectionEntry(literal, content, userTs));
        batch.forEach(b => dismissInterjectionChip(b.id, 'up'));
        // Wrap neuf : la suite (acks du tour suivant, réponse finale) s'y place ;
        // l'ancien ne reçoit plus jamais rien (invariant lot N préservé : un seul
        // groupe d'acks contigu par bulle assistant).
        if (genOwnsScreen(gen)) {
          appendUserMessage(literal, userTs);
          gen.wrap = startAssistantMessage(model, serverName);
        }
        return [{ role: 'user', content }];
      },
      // Résultats d'agent (lot X-1) : drainés à la frontière de tour d'une
      // génération EN COURS. Contrairement aux interjections juste au-dessus,
      // AUCUNE garde genOwnsScreen — un résultat d'agent appartient à la
      // CONVERSATION, pas à l'écran : le parent peut très bien générer en
      // arrière-plan pendant qu'on regarde ailleurs (piège 28). Le mutera de
      // gen.thread a lieu TOUJOURS ; seul le reflet DOM est conditionnel.
      onAgentResults: () => {
        const batch = takePendingAgentResults(gen.convId);
        if (!batch.length) return null;
        // Clôture du tour en cours AVANT d'insérer les résultats, exactement
        // comme le drain d'interjections juste au-dessus (piège 27) : à ce point
        // `gen.wrap` est une bulle assistant OUVERTE — celle qu'`onToolAcks` a
        // posée pour les acks du tour — et elle porte son patienteur. L'abandonner
        // pour en ouvrir une neuve en laissait deux à l'écran, chacune avec son
        // mot ; les timers d'animation étant GLOBAUX (`_waiterRotate`, ui.js) et
        // `startWaiter` commençant par `stopWaiter()`, seule la dernière tournait
        // et les autres restaient figées jusqu'au prochain re-rendu du fil.
        // L'hôte matérialisé (`_acksOnly`) donne aux acks du tour un message dans
        // le thread, sans quoi `renderThread` les rendrait nus au reload.
        const tourTs = Date.now();
        const tourMsg = { role: 'assistant', content: '', model, ts: tourTs, _acksOnly: true };
        if (serverName) tourMsg.server = serverName;
        gen.thread.push(tourMsg);
        if (genOwnsScreen(gen)) {
          finalizeAssistant(gen.wrap, '');
          revealMsgTimestamp(gen.wrap, tourTs);
        }
        const out = [];
        for (const entry of batch) {
          gen.thread.push(entry);
          if (genOwnsScreen(gen)) {
            appendUserMessage(entry.content, entry.ts, undefined, entry.agentResult);
          }
          out.push({ role: 'user', content: entry.content });
        }
        // UNE seule bulle assistant pour TOUT le batch, ouverte après la boucle —
        // jamais une par entrée. Deux agents qui finissent pendant le même tour
        // sont drainés ensemble, et rouvrir une bulle à chaque tour de boucle en
        // laissait N-1 derrière soi, chacune peinte avec son patienteur : les
        // timers d'animation sont GLOBAUX (`_waiterRotate`, ui.js) et `startWaiter`
        // commence par `stopWaiter()`, donc seul le dernier tournait — les autres
        // restaient figées sur leur mot, visibles jusqu'au prochain re-rendu du
        // fil. Même forme que le drain d'interjections juste au-dessus, qui fusionne
        // son batch en un seul message et n'ouvre donc qu'une bulle ; et même
        // invariant du lot N derrière (un seul groupe d'acks contigu par bulle
        // assistant), qui suppose une bulle vive UNIQUE.
        if (genOwnsScreen(gen)) gen.wrap = startAssistantMessage(model, serverName);
        persistGeneration(gen);
        return out;
      },
      onFinal: (content, reasoning, finishReason, { usage, stalled, metrics } = {}) => {
        if (finishReason === 'stop') endedNominal = true;
        if (isContinuation) {
          // Mute le message existant au lieu d'en pousser un nouveau : même
          // horodatage, même identité de message, juste plus de contenu.
          // finishReason === 'length' : re-troncature possible (chaîne de
          // continuations). 'aborted' (stop manuel pendant la continuation) :
          // le raccord est resté partiel, le flag reste — le bandeau reste et
          // « Continuer » peut reprendre. Seule une fin normale le retire.
          const m = gen.thread[continuation.continueIndex];
          m.content = prefix + content;
          if (finishReason === 'length' || finishReason === 'aborted') m.truncated = true;
          else delete m.truncated;
          if (reasoning && reasoning.trim()) m.reasoning = joinReasoning(m.reasoning, reasoning);
          noteResponseMeasures(gen, m, { usage, metrics: mergeResponseMetrics(m.metrics, metrics) });
          if (genOwnsScreen(gen)) {
            const body = gen.wrap.querySelector('.body');
            if (body) body.dataset.raw = m.content;
            finalizeAssistant(gen.wrap, m.content, m.truncated, m.metrics);
            if (m.reasoning) flushReasoning(gen.wrap, m.reasoning);
          }
          persistGeneration(gen);
          if (genOwnsScreen(gen)) {
            recomputeLastContextManifest(matches, false, gen.localNotes);
            applyUsageToLastManifest(usage);
            syncContextCounter();
          }
          setConnDot('ok', serverId);
          // Ni maybeTitle() ni nouveau ts : le message garde son horodatage
          // d'origine, la conversation a déjà été titrée (ou pas) à sa création.
          return;
        }
        const ts = Date.now();
        const msg = { role: 'assistant', content, model, ts };
        if (serverName) msg.server = serverName;
        if (reasoning && reasoning.trim()) msg.reasoning = reasoning;   // champ séparé, persisté
        // Réponse incomplète : champ optionnel, absent sinon. Trois causes —
        // coupe backend ('length', limite de tokens), stop manuel, ou flux mort
        // coupé par le chien de garde d'inactivité (les deux derniers arrivent
        // en 'aborted', et seulement si du contenu a été reçu : couper avant le
        // premier token laisse une bulle vide, « Régénérer » suffit). Permet
        // « Continuer ».
        if (finishReason === 'length' || (finishReason === 'aborted' && content && content.trim())) {
          msg.truncated = true;
        }
        // Coupure SUBIE, pas demandée : sans ce signal, un stream mort est
        // indiscernable d'un Stop volontaire — l'utilisateur voit une réponse
        // tronquée sans savoir que sa connexion a lâché, et croit le modèle
        // fautif. Le bandeau « Continuer » reste disponible par ailleurs.
        // Le VERDICT sur le backend n'est pas conditionné à l'écran : un flux
        // mort est un fait sur la connexion, pas sur la conversation regardée
        // (le `catch` de fin de fonction ne l'a jamais conditionné non plus).
        // Seul le bandeau d'erreur l'est — il parle de la conversation affichée.
        if (stalled) {
          setConnDot('err', serverId);
          if (genOwnsScreen(gen)) {
            showComposerError('Connexion interrompue : le flux s\'est tu trop longtemps. La réponse est incomplète.');
          }
        }
        // Réécriture UNIQUE parts→descripteur : le tour vient de se
        // terminer (normalement OU avorté, cf. commentaire de
        // rewriteAttachedUserMessage) — le message user qui portait les
        // attachments de CE tour ne doit plus repartir en content parts au
        // tour suivant. AVANT de pousser le message assistant : l'index du
        // dernier user est stable tant qu'on n'a rien ajouté après lui.
        {
          const lastUserIdx = gen.thread.reduce((acc, m, i) => (m.role === 'user' ? i : acc), -1);
          rewriteAttachedUserMessage(gen.thread, lastUserIdx);
        }
        // Poussé AVANT finalizeAssistant : ce dernier appelle syncConvDownloadBtn(),
        // qui teste currentThread.some(role==='assistant') — sur une conversation
        // fraîche (premier tour), un ordre inversé laisserait le bouton caché
        // malgré la réponse déjà affichée (bug payé : visible seulement après reload).
        gen.thread.push(msg);
        noteResponseMeasures(gen, msg, { usage, metrics });
        if (genOwnsScreen(gen)) {
          finalizeAssistant(gen.wrap, content, msg.truncated, msg.metrics);
          revealMsgTimestamp(gen.wrap, ts);
          if (reasoning && reasoning.trim()) flushReasoning(gen.wrap, reasoning);   // écrit la valeur finale au live (le throttle a pu sauter les derniers tokens)
        }
        persistGeneration(gen);
        if (genOwnsScreen(gen)) {
          recomputeLastContextManifest(matches, false, gen.localNotes);
          applyUsageToLastManifest(usage);
          syncContextCounter();
        }
        setConnDot('ok', serverId);
        maybeTitle(gen);
      },
      onError: (msg) => { if (genOwnsScreen(gen)) finalizeAssistantError(gen.wrap, msg); },
    });
  } catch (e) {
    // Message brut confié à finalizeAssistantError, qui l'échappe (textContent) —
    // le message d'un backend peut porter un JSON multi-ligne. Cohérent avec
    // onError ci-dessus (non-convergence) : même rendu .msg-error. Une réponse
    // HTTP d'erreur (streamCompletion throw « HTTP <code> : … », détail extrait
    // par formatErrorDetail) porte déjà son préfixe et n'est PAS une erreur
    // réseau au sens strict — on ne re-préfixe « Erreur réseau » que le vrai
    // échec de transport (fetch rejeté : DNS, CORS, connexion refusée).
    const detail = (e && e.message) || String(e);
    if (genOwnsScreen(gen)) finalizeAssistantError(gen.wrap, /^HTTP \d/.test(detail) ? detail : 'Erreur réseau : ' + detail);
    // Rouge seulement si l'échec dit que le serveur ne répond pas : un 4xx
    // (dont le 429 d'une rafale) est une réponse (failureMeansBackendDown).
    if (failureMeansBackendDown(e)) setConnDot('err', serverId);
    else toastApiRequestRefused(e, serverName, serverId);   // 4xx : le serveur répond, mais refuse
  } finally {
    // Étiquetage d'étapes encore en vol : borné, AVANT le désenregistrement
    // (la génération écrit encore sa conversation).
    await settleStepLabels(gen);
    // Désenregistrement AVANT setSending : ce dernier dérive `sending` du
    // registre (« la conv AFFICHÉE génère-t-elle ? »), il doit donc voir un
    // registre déjà à jour.
    unregisterGeneration(gen);
    const stillGen = generationFor(currentConvId);
    setSending(!!stillGen, stillGen && stillGen.stopRequested, stillGen && stillGen.phase, stillGen && stillGen.phaseVariant, stillGen && stillGen.phaseGoal);
    syncReasoningUI();       // masque le sélecteur si reasoning_effort a été rejeté pendant le tour (cf. api.js), y compris quand le retry sans paramètre a réussi
    armIdleSummaryTimer();   // réarme quelle que soit l'issue du tour (réponse, erreur)
    // Interjections restantes (lot Q, révisé X-1e) : drain A si fin nominale,
    // reflux composer sinon. APRÈS setSending(false) — le drain A repart par le
    // chemin d'envoi normal quand la conversation est affichée. Fire-and-forget.
    // Ciblé par `gen.convId`, plus par l'écran : une génération détachée solde
    // SA file (drain A par le chemin détaché du réveil de parent), et laisse
    // intacte celle de la conversation qu'on regarde.
    const queued = interjectionsFor(gen.convId).length > 0;   // lu avant que la file ne soit vidée
    settleInterjectionQueue(gen.convId, endedNominal);
    if (endedNominal && !queued && !hasPendingAgentResults(gen.convId)) maybeSuggestNext(gen);
    // Résultats d'agent arrivés APRÈS la dernière frontière de tour (lot X-1) :
    // la génération se termine, plus aucun drain n'aura lieu — le résultat
    // resterait dans la file pour toujours et le parent attendrait un réveil
    // qui ne vient jamais. C'est la fenêtre de course que le drain à la
    // frontière de tour ne peut structurellement pas couvrir : deliverAgentResult
    // teste `generationFor(parent)` APRÈS son await, et cette génération-ci est
    // encore enregistrée à ce moment-là — elle est désenregistrée juste au-dessus.
    // Réveil différé, jamais un drain silencieux : la conversation redémarre.
    // Fire-and-forget, comme le drain A des interjections.
    if (hasPendingAgentResults(gen.convId)) {
      // Fire-and-forget, mais JAMAIS nu : la fonction est async depuis le
      // correctif de réchauffage, et une promesse rejetée sans catch remonterait
      // en unhandledrejection sans que personne ne la lise.
      wakeParentWithPendingAgentResults(gen.convId).catch(function(e) { toastWakeFailed(gen.convId, e); });
    }
  }
}

// Démarre un tour du parent avec les résultats d'agent en attente (lot X-1,
// étape 6). Deux appelants, un seul chemin : deliverAgentResult sur un parent
// INERTE, et le filet de fin de génération ci-dessus (résultat arrivé après la
// dernière frontière de tour).
//
// `parentThreadFor` (agents.js) tranche LA question dangereuse du lot : deux
// sources possibles pour le thread du parent selon qu'il est affiché ou non, et
// un choix erroné écrase des messages.
//
// ASYNC, et c'est le fond du correctif : `parentThreadFor` lit l'étage 2 du
// cache, qui est BORNÉ (CONV_MESSAGES_LRU_MAX). Un parent évincé rend
// `messages: []` — contrat explicite de `loadConversation` — et le tour qui
// démarre alors persiste un thread réduit au seul message de réveil, ÉCRASANT
// l'historique en base. `deliverAgentResult` réchauffe depuis toujours pour
// cette raison exacte, en le disant en toutes lettres ; ce chemin-ci, ouvert
// plus tard comme filet de la fenêtre de course de fin de génération, ne l'avait
// pas repris. Le défaut ne se déclenche que quand le parent est FROID, donc
// jamais sur un aller-retour simple : il faut plus de douze conversations
// touchées depuis (chaque spawn en touche une), ce qu'une arborescence d'agents
// un peu large atteint seule. Payé en usage réel le 2026-09-07 — conversation
// parente réduite au prompt d'un de ses agents, premiers échanges et acks de
// spawn disparus.
//
// Le désenregistrement de la génération (`unregisterGeneration`, juste avant
// l'appel dans le finally) RETIRE l'épinglage du parent au moment précis où on
// va lire son thread : le pire instant possible, et c'est bien celui-ci.
async function wakeParentWithPendingAgentResults(parentConvId) {
  if (!hasPendingAgentResults(parentConvId)) return;
  if (!loadConversation(parentConvId)) return;   // supprimée avant même de commencer
  // Réchauffage AVANT toute lecture de thread. Seul await de la fonction, donc
  // seul point après lequel l'état doit être relu (piège 24 (b)).
  await warmConversation(parentConvId);
  // RELECTURE APRÈS L'AWAIT, jamais un instantané pris avant : le parent a pu
  // être supprimé, ou avoir redémarré une génération, pendant le chargement.
  if (!loadConversation(parentConvId)) return;   // piège 20
  // Une génération a repris sur le parent pendant l'await : lui pousser un
  // thread concurrent le ferait diverger de `gen.thread`. On remet en file —
  // son drain de frontière de tour (`onAgentResults`) s'en chargera, et son
  // propre finally rappellera ce filet si le tour se termine avant.
  if (generationFor(parentConvId)) return;
  // Batch pris APRÈS l'await, jamais avant : `takePendingAgentResults` RETIRE
  // les entrées, et une sortie anticipée entre-temps les perdrait sans trace.
  const batch = takePendingAgentResults(parentConvId);
  if (!batch.length) return;
  const thread = parentThreadFor(parentConvId);
  for (const entry of batch) thread.push(entry);
  startParentWakeGeneration(parentConvId, thread);
}

// ── Mécanique réutilisable : tâche LLM « en arrière-plan » ───────────────────
// Encadre une tâche asynchrone (appel LLM silencieux) par l'indicateur
// d'activité, avec garde try/finally et échec silencieux (retourne null).
// Sert au titrage comme à la génération de résumés.
// `taskFn` reçoit `setLabel(label)` : relibelle SA tâche, pas la dernière
// démarrée (cf. bgActivityLabel).
async function runBackgroundTask(label, taskFn) {
  const task = bgActivityStart(label);
  try {
    return await taskFn((l) => bgActivityLabel(task, l));
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] tâche « ' + label + ' » échouée :', (e && e.message) || e);
    return null;   // abandon silencieux côté UI
  } finally {
    bgActivityEnd(task);
  }
}

// ── Titrage automatique (après la première réponse) ─────────────────────────
// `force` : seul regenerateTitle (bouton topbar) l'arme — un renommage DEMANDÉ
// écrase tout, y compris un titre manuel. Les titrages automatiques ne le
// passent jamais.
function applyGeneratedTitle(convId, title, force, by) {
  // Écriture ciblée : le titrage arrive APRÈS onFinal, donc potentiellement
  // après le désenregistrement de la génération — la conversation peut être
  // froide (messages évincés de l'étage 2), et un saveConversation la viderait.
  const conv = loadConversation(convId);
  if (!conv) return;
  // GARDE DU TITRE MANUEL, ici et pas chez les appelants : c'est le point
  // d'écriture unique des trois titrages (précoce, fin d'échange, régénération),
  // et chacun a sa propre fenêtre d'await pendant laquelle l'utilisateur peut
  // renommer. La poser chez un seul appelant laisserait les autres écraser —
  // défaut mesuré : le titrage précoce revenant APRÈS un renommage effaçait le
  // titre choisi ET son marqueur, ce qui rouvrait la garde du niveau 3.
  //
  // `autoTitled` marque un titre écrit par la MACHINE : sans lui, un titre
  // précoce (qu'on doit pouvoir régénérer) et un titre choisi (jamais écrasé)
  // sont tous deux un `title` non vide. onTitleBlur écrit `autoTitled: false`.
  if (!force && conv.title && conv.autoTitled === false) return;
  persistConvTitle(convId, title, !force, by);
  if (convId === currentConvId) setTitle(title);   // barre du haut + <title> de la page
  renderConvList();                                 // liste de gauche
}

// Titrage précoce (lot AA, niveau 2), lancé sans être attendu depuis
// dispatchSend, juste avant l'appel de génération.
//
// Le PRIX est assumé, ce n'est pas un défaut à corriger : l'ordre d'ÉMISSION ne
// détermine pas l'ordre de SERVICE. Ollama sérialise par modèle, donc le
// titrage arrivé premier dans la file fait attendre la génération principale et
// retarde son premier token d'autant. C'est la conséquence directe de la
// priorité choisie (avoir le titre tôt prime sur démarrer la réponse tôt), et
// c'est ce que le réglage `earlyTitle` permet d'inverser.
//
// Pas de setTitleEditable ici, contrairement à maybeTitle : le verrou
// transitoire se justifiait sur un titrage de fin d'échange, où l'utilisateur
// regarde une conversation posée. Surtout, le poser depuis DEUX chemins qui
// peuvent se chevaucher (précoce et fin d'échange) ferait déverrouiller le
// premier fini pendant que l'autre tourne. Un seul chemin pose ce verrou :
// celui qui l'avait.
//
// Deux titrages peuvent avoir lieu, et leur STATUT dépend du réglage
// `retitleAfterReply` :
//
// - retitrage ARMÉ (défaut) : le niveau 3 n'est pas désarmé, les deux titrages
//   sont NOMINAUX ET ORDONNÉS. Le second écrase le premier, et c'est la
//   fonction demandée — le titre de fin d'échange voit ce que la réponse a
//   traité, là où le précoce ne titre qu'une demande.
// - retitrage DÉSARMÉ : on retombe sur le comportement d'origine du lot AA, un
//   seul titrage par conversation. Subsiste alors une course bénigne : si ce
//   titrage-ci revient APRÈS onFinal, maybeTitle aura déjà tourné (gen.needTitle
//   était encore vrai) et le dernier arrivé écrase l'autre. Fenêtre étroite
//   (titrer un seul message sans raisonnement est structurellement plus court
//   qu'un échange complet à tours d'outils) et préjudice nul, les deux titres
//   étant plausibles. Un verrou coûterait un état de plus pour rien.
async function maybeEarlyTitle(gen) {
  if (!gen || !gen.needTitle || !gen.convId) return;
  if (!loadSettings().earlyTitle) return;
  const conv = loadConversation(gen.convId);
  if (!conv || conv.title || isAgentConversation(conv)) return;
  // Dernier message user AUTHENTIQUE : un recall d'image est un message user
  // synthétique émis par expandThread, pas une demande de l'utilisateur.
  const lastUser = gen.thread.slice().reverse().find(m => m.role === 'user' && !m._synthetic);
  if (!lastUser) return;
  const text = messageTextForSummary(lastUser);
  if (!text.trim()) return;   // image seule : rien à titrer, le niveau 3 fera le travail
  const convId = gen.convId;  // figé avant l'async (piège 9), comme maybeTitle
  const title = await runBackgroundTask('titrage…', () => generateEarlyTitle(text, gen.model, gen.server));
  if (!title) return;         // échec : gen.needTitle reste armé, le niveau 3 sert de filet
  // Désarmer le niveau 3 sur les DEUX porteurs, ou sur AUCUN. `gen.needTitle`
  // est une COPIE figée au démarrage de la génération (createGeneration,
  // piège 9) et c'est la SEULE que maybeTitle lit : éteindre la globale d'écran
  // seule ne désarmerait rien du tout. Symétriquement, n'en conditionner qu'une
  // au réglage produirait un désarmement dont l'effet dépendrait de la
  // conversation AFFICHÉE — un défaut d'aiguillage au sens du piège 28, qu'aucun
  // test pur ne verrait. Les deux sautent ensemble.
  if (!effectiveRetitleAfterReply(loadSettings())) {
    gen.needTitle = false;
    if (convId === currentConvId) needTitle = false;
  }
  applyGeneratedTitle(convId, title, false, authorOf(gen));
}

// `gen` (lot T-1a) : le besoin de titrage et le thread appartiennent à la
// GÉNÉRATION, pas à l'écran — une génération détachée qui se termine doit
// pouvoir titrer SA conversation. `needTitle` reste figé au démarrage de la
// génération (createGeneration), ce qui préserve le piège 9 : la globale
// d'écran ne gouverne plus rien ici, et un titrage ne peut plus atterrir sur la
// conversation affichée par erreur.
async function maybeTitle(gen) {
  if (!gen || !gen.needTitle || !gen.convId) return;
  if (!gen.thread.some(m => m.role === 'assistant' && m.content && m.content.trim().length >= 8)) return;
  // Le titre manuel posé PENDANT la génération est gardé par
  // applyGeneratedTitle, pas ici : onTitleBlur éteint la globale d'écran, jamais
  // la copie figée dans `gen`, et la fenêtre couvre tout l'échange depuis que le
  // retitrage laisse `gen.needTitle` armé jusqu'à onFinal. La garde est au point
  // d'écriture parce que le titrage précoce a la MÊME fenêtre.
  gen.needTitle = false;
  // L'écran ne doit plus réclamer ce titrage s'il affiche la même conversation.
  if (gen.convId === currentConvId) needTitle = false;
  const convId = gen.convId;                        // figé : l'utilisateur peut naviguer
  const thread = gen.thread.slice();
  setTitleEditable(convId, false);
  const title = await runBackgroundTask('titrage…', () => generateTitle(thread, gen.model, gen.server));
  if (title) applyGeneratedTitle(convId, title, false, authorOf(gen));    // sinon on garde le titre provisoire
  setTitleEditable(convId, true);
}

// Bouton topbar (onclick="regenerateTitle()") : force un nouveau titrage même
// si un titre manuel a déjà été fixé (contrairement à maybeTitle, qui ne
// tourne qu'une fois via needTitle). Mêmes garde-fous que maybeTitle sinon :
// convId/thread figés avant l'appel async, pas de titre provisoire.
async function regenerateTitle() {
  if (!currentConvId || !currentThread.length) return;
  const convId = currentConvId;
  const thread = currentThread.slice();
  setTitleEditable(convId, false);
  const target = activeTarget();
  const title = await runBackgroundTask('titrage…', () => generateTitle(thread, target.model, target.server));
  if (title) applyGeneratedTitle(convId, title, true, authorOf(target));   // renommage DEMANDÉ : écrase même un titre manuel
  setTitleEditable(convId, true);
}

// Verrouille/déverrouille l'édition du titre pendant un (re)titrage async ;
// no-op si l'utilisateur a navigué ailleurs entre-temps (convId figé vs
// currentConvId courant), pour ne pas rendre éditable le titre d'une autre conv.
function setTitleEditable(convId, editable) {
  if (convId !== currentConvId) return;
  applyConvTitleEditable($('conv-title'), editable);   // attribut + infobulle (ui.js)
}

// ── Prochain message suggéré ────────────────────────────────────────────────
// Appelée par les fins de génération d'une conversation racine. Un appel de
// plus au modèle, d'où le réglage, éteint par défaut. Le résultat est écrit sur
// la conversation (`suggestion: { ts, text }`) : y revenir ne le redemande pas.
async function maybeSuggestNext(gen) {
  if (!loadSettings().suggestNext || bareModeActive() || !gen || !gen.convId) return;
  const conv = loadConversation(gen.convId);
  const last = gen.thread[gen.thread.length - 1];
  if (!conv || !isRootConversation(conv) || !last || last.role !== 'assistant' || last.truncated
      || !last.ts || !String(last.content || '').trim()) return;
  const convId = gen.convId;
  const ts = last.ts;
  const text = await runBackgroundTask('suggestion…', () => generateSuggestion(gen.thread.slice(), gen.model, gen.server));
  // Relu après l'await : réglage coupé, conversation supprimée.
  if (!text || !loadSettings().suggestNext || !loadConversation(convId)) return;
  persistConversationField(convId, { suggestion: { ts: ts, text: text } });
  if (convId === currentConvId) syncComposerSuggestion();
}

// ── Résumé / mots-clés à la sortie d'une conversation ───────────────────────
async function summarizeIfNeeded(id) {
  if (!id) return;
  // Génération en vol sur cette conversation (lot T-1a) : son thread n'est pas
  // stabilisé et la persistance n'a pas encore eu lieu pour le tour courant —
  // résumer maintenant produirait un résumé d'un état intermédiaire, et le
  // messageCount enregistré empêcherait le vrai résumé plus tard. Vaut aussi
  // pour la conversation qu'on QUITTE (selectConv → summarizeIfNeeded(leaving)),
  // qui est précisément le cas nouveau que ce lot rend possible.
  if (isGenerating(id)) return;
  const conv = loadConversation(id);
  if (!conv || !hasSubstance(conv.messages)) return;     // pas de conversation fraîche
  // Agent (lot X-1, exclusion 1 de 3ter) : une sous-conversation lancée par le
  // modèle n'est jamais résumée. Le prédicat est UNIQUE (isRootConversation,
  // agents.js) — jamais un `conv.parentConvId` réécrit ici. L'exclusion en vol
  // ne suffit pas : selectBackfillCandidates porte la même garde au démarrage.
  if (!isRootConversation(conv)) return;
  const entry = getSummaryEntry(id);
  if (entry && entry.suppressed) return;                  // tombstone : exclu
  if (entry && entry.messageCount === conv.messages.length) return;  // inchangé

  const s = await runBackgroundTask('résumé…', () => generateSummary(conv.messages, targetOfConv(conv)));
  // Échec : réseau tombé (avalé par runBackgroundTask), timeout, ou JSON non
  // parsable rendu par le modèle (generateSummary rend null, cf. piège 7). Rien
  // n'est écrit, et sans ce réarmement plus RIEN ne réessaierait avant un
  // changement de conversation ou un reload — un modèle qui sort du JSON une
  // fois sur dix produisait alors « parfois pas de résumé, refait au reload ».
  //
  // Réarmement UNIQUEMENT ici, jamais sur les sorties précoces ci-dessus
  // (génération en vol, pas de substance, agent, tombstone, messageCount
  // inchangé) : celles-ci sont des états stables, les réarmer entretiendrait un
  // timer perpétuel sur une conversation inerte. Pas de compteur ni de backoff
  // non plus — le cycle est déjà d'une minute, et la garde `messageCount` rend
  // la tentative suivante gratuite dès qu'une a réussi.
  if (!s) { toastSummaryFailed(id); armIdleSummaryTimer(); return; }
  const fresh = loadConversation(id);
  if (!fresh) return;   // supprimée pendant la génération (async) : ne pas ressusciter l'entrée
  saveSummary(id, {
    // Titre relu APRÈS l'await (piège 24 (b)) : le titrage tourne en parallèle
    // et peut aboutir pendant le résumé. Le reste décrit ce qui a été résumé,
    // donc l'instantané d'avant l'appel.
    title: fresh.title,
    timestamp: conv.updatedAt || conv.timestamp,
    summary: s.summary,
    keywords: s.keywords,
    state: s.state,
    generatedBy: s.generatedBy,
    messageCount: conv.messages.length,
  });
}

// ── Geste de compaction du contexte (lot AE, étape 3) ───────────────────────
// Le geste complet, déclenché par l'utilisateur sur la conversation AFFICHÉE :
// le modèle actif rédige un résumé structuré, la frontière est posée dans le
// thread, la microcompaction de l'étape 2 est déclenchée par le même geste
// (AE-5), et le tout est persisté une fois.
//
// PÉRIMÈTRE : la conversation à l'écran, et elle seule. C'est ce qui neutralise
// les pièges 28 et 29 — `currentThread` EST le thread chaud de `currentConvId`,
// donc pas de `warmConversation`, pas de lecture froide qui rendrait
// `messages: []` et ferait écraser l'historique.
//
// Rend un message de refus (string) ou null en cas de succès — même protocole
// que `editUserMessage`, dont il partage la nature de réécriture d'historique.
// Rend un OBJET, jamais une string nue : `{ refusal }` ou `{ done }` (bilan
// chiffré), et `null` quand il n'y a rien à dire (parti ailleurs en cours de
// route). Le protocole « string = refus » d'origine ne pouvait pas porter le
// bilan d'après-coup sans que l'appelant devine lequel des deux il lit.
// Occupation d'une conversation au sens des gestes d'allègement — premier
// argument de `compactionRefusal` (utils.js, qui en documente les valeurs).
// Lit les registres, d'où sa place ici et non dans le pur.
//
// C'est la garde AU POINT DE MUTATION de la lecture seule : les boutons du
// drawer ne sont pas couverts par `setConvReadonly` (qui ne verrouille que le
// composer et les actions de message), et les deux gestes ne regardaient que le
// registre LOCAL — un onglet voisin pouvait compacter pendant qu'un autre
// générait, et un agent terminé se laissait réécrire (revue du 2026-09-22).
// Mêmes causes que `applyReadonlyState`, relues à la source plutôt que sur
// l'état d'UI qu'elle écrit : `_peersGenerating` ne concerne que la
// conversation AFFICHÉE, d'où le test sur `currentConvId`.
function reclaimOccupation(convId) {
  if (isFinishedAgentConv(convId)) return 'finished-agent';
  const rewrite = historyRewriteKind(convId);
  if (rewrite === 'compaction') return 'compacting';
  if (rewrite === 'evacuation') return 'evacuating';
  if (isGenerating(convId)) return 'generating';
  if (convId === currentConvId && _peersGenerating.size > 0) return 'peer';
  return false;
}

async function compactCurrentConversation() {
  if (!currentConvId) return null;
  const convId = currentConvId;

  // ── Gardes AE-7, AU POINT DE MUTATION ──────────────────────────────────
  // Ici et pas seulement sur le bouton : griser une affordance ne protège pas
  // un thread (précédent `editUserMessage`, et sa troisième voie fermée).
  //
  // DEUX gardes distinctes, jamais une seule, et chacune NOMME sa borne :
  // « attends la fin de la génération » et « attends tes agents » appellent des
  // gestes différents (précédent `agentSpawnLimitError`).
  //
  // `isGenerating(convId)` et JAMAIS `sending` : celui-ci est un reflet d'ÉCRAN
  // (piège 28). Une conversation qui génère sans être affichée a
  // `sending === false` — et comme ce geste peut être déclenché depuis le
  // drawer après avoir navigué, la distinction n'est pas théorique.
  const refusal = compactionRefusal(
    reclaimOccupation(convId),
    agentBusyRewriteRefusal(convId),
    hasCompactableSubstance(currentThread));
  if (refusal) return { refusal };

  // ── Occupation de la conversation, TOUS ONGLETS (lot AE, étape 8) ───────
  // La compaction entre au registre des générations le temps du geste. Elle y
  // gagne, sans qu'aucun code nouveau ne les porte : le relais readonly
  // multi-onglets (`conv-generation-started`, qui verrouille le composer et les
  // mutations chez les pairs affichant cette conversation), la fermeture
  // automatique des deux gardes AE-7 contre un second geste local — y compris
  // une seconde compaction, ce qui rend inutile toute garde de réentrance ad
  // hoc —, le badge « working », et le retrait de « régénérer ».
  //
  // APRÈS la garde d'entrée, jamais avant : `isGenerating(convId)` en fait
  // partie, et s'enregistrer d'abord ferait refuser le geste par sa propre
  // occupation (motif `predicate-killed-by-feature`).
  //
  // `thread: currentThread` — la même RÉFÉRENCE que le thread affiché, pas une
  // copie. Le geste mute en place ; l'entrée du registre ne sert pas à porter
  // un thread de travail (aucun consommateur ne l'y lira, `streamGenerationFor`
  // les en écarte), mais le contrat de l'objet est rempli plutôt que troué.
  const gen = createGeneration(convId, currentThread, { kind: 'compaction' });
  registerGeneration(gen);
  try {
    return await runCompaction(gen, convId);
  } finally {
    // `finally` et pas une sortie par chemin : le geste a sept retours (refus,
    // abandon, succès) et un `await` qui peut jeter. Un seul point de
    // libération, comme pour les générations de stream — sans quoi la
    // conversation resterait verrouillée sur TOUS les onglets, et la seule
    // façon d'en sortir serait de recharger la page.
    unregisterGeneration(gen);
  }
}

// Corps du geste, une fois la conversation occupée (cf. ci-dessus). Séparé de
// son enveloppe pour que le `try/finally` du désenregistrement n'ait pas à
// englober le corps entier avec ses sept retours.
async function runCompaction(gen, convId) {
  // Indicateur d'activité (piège 8) : try/finally porté par runBackgroundTask.
  const target = activeTarget();
  const summary = await runBackgroundTask('compaction…',
    () => generateCompactionSummary(currentThread, target));
  // Échec de rédaction (réseau, timeout, JSON non parsable — piège 7) : on ne
  // pose AUCUNE frontière. Une frontière sans résumé élaguerait l'historique en
  // ne le remplaçant par rien, soit une perte de contexte pure.
  if (!summary) {
    return { refusal: 'Le résumé de compaction n\'a pas pu être produit (le ' +
      'modèle n\'a pas répondu, ou sa réponse était inexploitable). Rien n\'a ' +
      'été modifié, tu peux réessayer.' };
  }

  // Relecture APRÈS l'await (piège 24 b) : la génération du résumé a pris du
  // temps réseau, et tout peut avoir bougé pendant. L'utilisateur a pu changer
  // de conversation, en relancer une génération, ou lancer un agent pendant
  // qu'on rédigeait.
  //
  // PARTI AILLEURS : on TERMINE QUAND MÊME (correctif du 2026-09-22).
  // Le geste abandonnait ici, silencieusement — le résumé était rédigé, l'appel
  // modèle payé, puis jeté, et l'utilisateur retrouvait sa conversation sans
  // aucune trace de la compaction qu'il avait demandée. Une perte de travail,
  // pas un défaut d'affichage.
  //
  // Cet abandon était JUSTE avant l'étape 8, et il ne l'est plus : sa prémisse
  // était que rien ne protégeait la conversation pendant le geste, donc
  // qu'écrire dedans à l'aveugle était dangereux. Depuis, elle est au registre
  // et verrouillée sur tous les onglets — personne d'autre n'a pu la muter.
  //
  // Ce qui change quand l'écran est parti, c'est le RÉFÉRENTIEL d'écriture,
  // exactement la scission du piège 28 : `currentThread` a été réaffecté au
  // thread de la conversation d'ARRIVÉE par `openConversation`, donc y pousser
  // la frontière l'écrirait dans la mauvaise conversation. On écrit dans
  // `gen.thread` — la référence capturée à l'enregistrement, c'est-à-dire le
  // tableau de CETTE conversation — et on persiste par `persistGeneration`,
  // qui écrit dans `gen.convId` et porte la garde anti-troncature (piège 29).
  //
  // Le piège 29 est neutralisé sans `warmConversation` : `gen.thread` a été
  // capturé alors que la conversation était AFFICHÉE, donc chaud par
  // construction. C'est la même raison qui valait pour le périmètre d'origine,
  // et elle survit au départ de l'écran.
  // Le référentiel se décide sur l'IDENTITÉ du tableau, pas sur l'égalité des
  // ids. Les deux divergent dans un cas réel : partir puis REVENIR pendant la
  // rédaction. `openConversation` réaffecte alors `currentThread` depuis le
  // storage (`projectConvMessages`) — un tableau NEUF, et non `gen.thread`,
  // puisque `streamGenerationFor` écarte les compactions du rebranchement.
  // `currentConvId === convId` serait donc vrai, mais `currentThread` ne
  // serait plus le tableau que ce geste a mesuré : y pousser la frontière la
  // poserait dans une copie, et `persistCurrent` écraserait l'autre.
  //
  // On écrit donc TOUJOURS dans `gen.thread` — la référence capturée à
  // l'enregistrement, seule à être restée la même d'un bout à l'autre du
  // geste — et on ne peint que si l'écran affiche EXACTEMENT ce tableau.
  const thread = gen.thread;
  const onScreen = (currentConvId === convId) && (currentThread === thread);
  // `generationFor(convId) !== gen` et NON `isGenerating(convId)` : depuis
  // l'étape 8 cette compaction est elle-même au registre, donc `isGenerating`
  // répondrait vrai à cause d'elle et le geste se refuserait à lui-même juste
  // avant d'aboutir (motif `predicate-killed-by-feature`, et le registre étant
  // clé par convId, il ne peut de toute façon porter qu'UNE entrée). La
  // question posée reste exactement la même — « quelqu'un d'autre occupe-t-il
  // cette conversation ? » — mais elle s'exprime par identité plutôt que par
  // présence. Le cas n'est pas théorique : une génération lancée depuis un
  // autre onglet passe par le registre local via la rehydratation.
  const refusalAfter = compactionRefusal(
    generationFor(convId) !== gen,
    agentBusyRewriteRefusal(convId),
    hasCompactableSubstance(thread));
  if (refusalAfter) return { refusal: refusalAfter };

  // PAS de microcompaction ici — AE-5 est ANNULÉ (décision du 2026-09-22).
  //
  // Le geste couplé était sans effet observable : `expandThread` élague tout ce
  // qui précède la frontière, et la frontière est posée en FIN de thread, donc
  // il n'y a rien en aval qu'une évacuation pourrait alléger. Elle mutait le
  // thread persisté sans rien changer à ce qui part au modèle. Aucun test ne
  // pouvait l'attraper : les purs de l'évacuation vérifiaient qu'elle évacue
  // (vrai), ceux de la frontière qu'elle élague (vrai aussi) — le défaut était
  // dans le JOINT (souvenir `green-check-proves-nothing`).
  //
  // L'évacuation est désormais un geste autonome (`evacuateToolResults`,
  // ci-dessous), où elle retrouve son sens : alléger les gros résultats SANS
  // couper l'historique ni appeler le modèle.

  // Poids AVANT, pour le bilan. La frontière qu'on s'apprête à poser ne
  // déplace rien en base, elle change ce qui est ÉMIS — donc le gain se lit sur
  // ce que `expandThread` cessera d'envoyer : tout ce qui suit la frontière
  // précédente, PLUS le résumé qu'elle portait, que le nouveau intègre et
  // remplace (`emittedHistoryCharCount`).
  const reclaimedChars = emittedHistoryCharCount(thread);

  // La frontière. Une ENTRÉE du thread, pas un message (cf. docs/compaction.md)
  // — `expandThread` élaguera tout ce qui la précède à l'ÉMISSION, sans rien
  // détruire en base (AE-2).
  //
  // `reclaimed` (tokens récupérés) est PERSISTÉ sur l'entrée, pas recalculé au
  // rendu : après coup, la matière d'origine n'est plus mesurable depuis le
  // thread (la frontière est posée, mais c'est l'émission qui change — et un
  // rendu ne doit pas rejouer un calcul dont l'entrée a bougé). C'est une
  // donnée du geste, au même titre que son horodatage (souvenir
  // `random-belongs-to-data` : ce qui ne se redérive pas du rendu appartient à
  // l'état). Le séparateur du fil l'affiche, donc le chiffre survit au reload
  // et se lit sans ouvrir le drawer.
  const reclaimed = estimateTokensFromChars(reclaimedChars) -
                    estimateTokensFromChars(summary.length);
  // `model`/`server` : à plat, comme sur une réponse, donc déjà dans les deux projections.
  thread.push(Object.assign({ role: 'compaction', content: summary, ts: Date.now(),
                reclaimed: reclaimed > 0 ? reclaimed : 0 }, authorOf(target)));
  // L'historique part de zéro : autant prendre les souvenirs à jour (memory.js).
  // Avant toute synchro du compteur, qui relit le message système.
  dropConvMemories(convId);

  // Persistance selon le RÉFÉRENTIEL, pas selon l'écran (piège 28, les deux
  // chemins de `docs/generations.md`) :
  //  - écran possédé → `persistCurrent`, le chemin historique ;
  //  - parti ailleurs → `persistGeneration(gen)`, qui écrit dans `gen.convId`
  //    et porte la garde anti-troncature (`generationWouldTruncate`, piège 29).
  // Les DEUX héritent leur `syncPost` post-commit de `persistConversation`
  // (émis sur `tx.oncomplete`) : il ne faut SURTOUT pas en écrire un second.
  if (onScreen) persistCurrent();
  else persistGeneration(gen);
  // Peinture : seulement si l'écran est encore sur cette conversation. C'est
  // la seconde moitié de la scission — muter TOUJOURS, refléter SI on possède
  // l'écran. Rien à peindre sinon : la frontière apparaîtra au retour, par le
  // chemin de rendu normal (`openConversation` relit le storage), ce qui est
  // exactement l'invariant live = reload.
  if (onScreen) rerenderCurrentThread();   // jamais `renderThread` nu (piège 28)
  else if (currentConvId === convId) {
    // Cas « parti puis REVENU pendant la rédaction » : l'écran affiche bien
    // cette conversation, mais sur un tableau relu du storage, distinct de
    // `gen.thread`. La frontière vient d'être persistée ; sans ce rechargement
    // elle n'apparaîtrait qu'au prochain rendu fortuit — le même symptôme
    // d'« aucune trace de la compaction » que ce correctif ferme, sous une
    // variante plus rare. `openConversation` relit le storage et resynchronise
    // pilule et inspecteur au passage.
    openConversation(convId);
  }
  // Le résumé REMPLACE ce qu'il couvre : le gain net déduit son propre poids.
  const done = formatReclaimSummary('Historique résumé', reclaimedChars, summary.length);
  // Bilan posé AVANT la synchro, et par le GESTE plutôt que par ses appelants :
  // `syncContextCounter` re-rend le drawer s'il est ouvert, donc le bilan est
  // affiché sans que chaque voie de déclenchement (bouton, `/compact`) ait à
  // s'en charger — deux poseurs divergeraient, et la commande resterait muette.
  // Bilan et synchro de pilule : des surfaces d'ÉCRAN, donc conditionnées au
  // référentiel comme la peinture. Parti ailleurs, `_reclaimReports` est un
  // état de VUE purgé au changement de conversation (docs/compaction.md) — le
  // poser viserait le drawer de la conversation d'ARRIVÉE, et le manifeste à
  // invalider est le sien, pas celui qu'on vient de compacter. Le retour sur
  // la conversation compactée passe par `openConversation`, qui remet
  // `_lastContextManifest` à null et resynchronise : la pilule y sera juste
  // sans qu'on ait rien à faire ici.
  if (!onScreen) return { done };

  setReclaimReport('compact', done);
  // Une nouvelle frontière rend caduc l'avis d'une annulation précédente.
  clearCompactionUndoneBanner();   // ui.js
  // Le manifeste du dernier ENVOI RÉEL est périmé par ce geste, et doit être
  // annulé AVANT la synchro — sinon la pilule et l'inspecteur réaffichent la
  // photo d'AVANT la compaction. `effectiveContextManifest()` rend
  // `_lastContextManifest || computeContextManifestNow()` : tant que la photo
  // existe elle GAGNE, et ce geste n'envoie rien qui la rafraîchisse. C'est la
  // même ligne que les six autres sites qui périment le manifeste (bibliothèque
  // de Space, MCP, skills, switch de Space, switch de conversation) ; les deux
  // gestes d'allègement étaient les seuls à l'omettre, alors que réduire ce qui
  // sera envoyé est précisément leur raison d'être.
  //
  // Le défaut avait été soupçonné comme un problème d'onglet MASQUÉ. La
  // visibilité n'y est pour rien : il vaut aussi au premier plan, drawer
  // ouvert. Ce qui l'a rendu insaisissable, c'est qu'`openConversation` remet
  // le manifeste à null — changer de conversation et revenir EFFACE le
  // symptôme, donc toute reproduction passant par la sidebar le rate.
  _lastContextManifest = null;
  syncContextCounter();      // la pilule doit refléter le contexte allégé
  return { done };
}

// ── Évacuation des résultats d'outils volumineux (geste autonome) ───────────
// Décision du 2026-09-22, qui annule AE-5 : la microcompaction était couplée au
// geste de compaction, où elle n'avait aucun effet observable (tout ce qui
// précède la frontière est élagué à l'émission, et la frontière est posée en
// fin de thread). Détachée, elle répond à un besoin réel et distinct : alléger
// les gros résultats d'outils SANS couper l'historique ni appeler le modèle.
//
// C'est le geste LÉGER des deux : pas d'aller-retour réseau, rien de résumé,
// rien qui cesse d'être transmis — les résultats restent intégralement
// récupérables par leur handle. D'où sa place AU-DESSUS de la compaction dans
// le drawer : les deux affordances y sont rangées par coût croissant.
//
// MÊME PÉRIMÈTRE que la compaction — la conversation AFFICHÉE et elle seule.
// C'est ce qui neutralise les pièges 28 et 29 : `currentThread` EST le thread
// chaud de `currentConvId`, donc pas de `warmConversation`, pas de lecture
// froide qui rendrait `messages: []` et ferait écraser l'historique.
//
// Même protocole de retour que sa voisine : `{ refusal }`, `{ done }`, ou null.
async function evacuateToolResults() {
  if (!currentConvId) return null;
  const convId = currentConvId;

  // Gardes AE-7, AU POINT DE MUTATION comme pour la compaction : ce geste
  // réécrit lui aussi des entrées du thread persisté, donc il tombe sous les
  // mêmes bornes. Elles sont RELAYÉES TELLES QUELLES, jamais reformulées — deux
  // rédactions du même refus divergeraient (souvenir `single-predicate-consumers`).
  const EVACUATE_GESTURE = 'évacuer les résultats d\'outils';
  const occupied = reclaimOccupation(convId);
  if (occupied) {
    return { refusal: compactionRefusal(occupied, null, true, EVACUATE_GESTURE) };
  }
  const agentBusy = agentBusyRewriteRefusal(convId);
  if (agentBusy) return { refusal: compactionRefusal(false, agentBusy, true, EVACUATE_GESTURE) };

  // Troisième borne, PROPRE à ce geste : la matière est ici « des résultats
  // d'outils assez gros », pas « assez d'historique ». Le prédicat de la
  // compaction (`hasCompactableSubstance`) répondrait à côté — une conversation
  // fournie peut n'avoir aucun résultat éligible, et une conversation courte
  // avec un seul énorme résultat en a un.
  const before = evacuableToolResults(currentThread, TOOL_RESULT_EVACUATION_MIN_CHARS,
                                      isInlineHandleResult);
  if (!before.count) {
    return { refusal: 'Aucun résultat d\'outil assez volumineux pour valoir ' +
      'd\'être évacué.' };
  }

  // ── Occupation de la conversation (revue du 2026-09-22) ────────────────
  // Même montage que la compaction (étape 8), que ce geste n'avait pas reçu :
  // entrée au registre le temps du geste, d'où le verrou local et chez les
  // onglets voisins (relais readonly), la fermeture des gardes contre un second
  // geste, et le badge « working ». APRÈS les gardes d'entrée, pour ne pas se
  // refuser soi-même (motif `predicate-killed-by-feature`).
  const gen = createGeneration(convId, currentThread, { kind: 'evacuation' });
  registerGeneration(gen);
  try {
    return await runEvacuation(gen, convId);
  } finally {
    unregisterGeneration(gen);
  }
}

// Corps de l'évacuation, une fois la conversation occupée. Même schéma que
// `runCompaction`, et pour les mêmes raisons (cf. son commentaire développé) :
//  - on écrit TOUJOURS dans `gen.thread`, la référence capturée à
//    l'enregistrement — chaude par construction, puisque la conversation était
//    affichée (piège 29) ;
//  - PARTI AILLEURS, on termine quand même : le geste abandonnait ici,
//    laissant des ressources orphelines en IDB et des acks mutés dans un
//    tableau que plus rien ne persistait. C'est le défaut que l'étape 8 avait
//    corrigé chez la compaction, jamais reporté sur sa voisine ;
//  - persistance et peinture selon le RÉFÉRENTIEL (piège 28) : écran possédé →
//    `persistCurrent` et re-rendu ; sinon `persistGeneration(gen)`, et
//    `openConversation` si l'on est revenu sur un tableau relu du storage.
async function runEvacuation(gen, convId) {
  const thread = gen.thread;
  const charsBefore = emittedHistoryCharCount(thread);
  // Indicateur d'activité (piège 8) : try/finally porté par runBackgroundTask.
  // `microcompactToolResults` n'écrit pas d'ack `resource_stored` (`noAck`) et
  // ne persiste rien — la persistance appartient à l'appelant, qui sait dans
  // quelle conversation il écrit (piège 28) et hérite son `syncPost`
  // post-commit de `persistConversation` (piège 24).
  const evacuated = await runBackgroundTask('évacuation…',
    () => microcompactToolResults(thread, convId));
  if (!evacuated) {
    return { refusal: 'Aucun résultat n\'a pu être évacué. Rien n\'a été modifié.' };
  }

  // Relecture APRÈS les awaits (piège 24 b), sur l'IDENTITÉ du tableau.
  const onScreen = (currentConvId === convId) && (currentThread === thread);
  if (onScreen) persistCurrent();
  else persistGeneration(gen);
  if (onScreen) rerenderCurrentThread();   // jamais `renderThread` nu (piège 28)
  else if (currentConvId === convId) openConversation(convId);

  const head = evacuated + (evacuated > 1 ? ' résultats évacués' : ' résultat évacué');
  const done = formatReclaimSummary(head, charsBefore, emittedHistoryCharCount(thread));
  // Bilan et pilule : surfaces d'ÉCRAN, conditionnées au référentiel comme la
  // peinture (même raisonnement que `runCompaction`).
  if (!onScreen) return { done };
  // Bilan posé AVANT la synchro, et par le GESTE — même règle que sa voisine :
  // `syncContextCounter` re-rend le drawer s'il est ouvert, donc le poser après
  // arriverait trop tard et le hint garderait son texte d'avant le geste
  // (défaut attrapé par le verify, qui lisait « Aucun résultat… » alors que le
  // geste rendait le bon bilan).
  setReclaimReport('evacuate', done);
  // Manifeste du dernier envoi réel périmé par ce geste : même raison et même
  // ligne que sa voisine (cf. le commentaire développé dans
  // `compactCurrentConversation`). Sans elle, le thread maigrit réellement mais
  // la pilule reste figée sur la photo d'avant — mesuré, elle affichait encore
  // le poids des résultats évacués.
  _lastContextManifest = null;
  syncContextCounter();
  return { done };
}

// ── Description de fichier de bibliothèque d'espace (lot Cbis) ─────────
// Nommée « description », PAS « résumé » : le texte ne condense pas le
// contenu, il décrit ce que le fichier EST (nature, sujets, structure) pour
// que le modèle juge s'il doit l'ouvrir (files__read) — cf. FILE_DESCRIPTION_PROMPT.
// Budget d'extraction pour un binaire routé via mcp_docs (proposition confirmée,
// confirmée) : suffisant pour une description ≤2 phrases via NOTHINK, sans
// solliciter excessivement le modèle actif sur un document volumineux.
const FILE_DESCRIPTION_EXTRACT_MAX_CHARS = 8 * 1024;

// Identité textuelle d'un fichier de bibliothèque, pour accompagner une image
// envoyée au modèle (lot V-9). PURE et testable : dérivée des seuls champs figés
// du record (name, mime, size), aucun octet lu, aucune date — la description
// atterrit dans le manifeste <miaou_context>, qui doit rester byte-stable
// (piège 16). Sert de matière RESTANTE quand le backend refuse l'image : sans
// elle, le rejeu dégradé n'aurait plus rien à décrire du tout.
function formatLibraryFileHeadline(record) {
  const r = record || {};
  return 'Fichier image « ' + (r.name || 'sans nom') + ' », ' +
    (r.mime || 'image') + ', ' + modelSize(r.size || (r.data && r.data.byteLength) || 0) + '.';
}

// Descripteur textuel de l'image jointe à une demande de description (lot V-9),
// substitué à la part image_url sur un rejeu vision-less. DISTINCT de
// formatAttachmentDescriptor / formatBinaryAttachmentDescriptor (resources.js) :
// ceux-là portent un `attId` et promettent un rappel via
// miaou__recall_attachment — or un fichier de bibliothèque décrit à l'ingestion
// n'a aucun attachment de conversation, et promettre un handle inexistant ferait
// exactement l'erreur « capacité annoncée sans handle ». Ici on décrit ce que
// l'image ÉTAIT, sans rien promettre.
function formatDescriptionImageDescriptor(kind) {
  return kind === 'pdf-page'
    ? "[image : rendu de la première page du document, non transmissible à ce " +
      "modèle/endpoint — le document est scanné, il n'a aucune couche texte exploitable]"
    : "[image : contenu du fichier, non transmissible à ce modèle/endpoint]";
}

// Produit l'image à joindre à la demande de description, ou null s'il n'y en a
// pas lieu (fichier texte, PDF portant une couche texte…) ou si son rendu échoue.
// Deux sources, une seule forme de retour : l'image de bibliothèque est déjà des
// octets d'image (base64 direct, aucun canvas — le modèle n'a pas besoin d'un
// ré-encodage PNG de ce qui est déjà un JPEG) ; le PDF scanné passe par
// renderPdfPageImage (docs.js), la MÊME fonction que docs__render_page du lot
// V-8 — un second chemin de rendu divergerait en silence sur les caps et les
// échelles de dégradation.
async function libraryDescriptionImage(record, isImage, scanned) {
  try {
    if (isImage) {
      return {
        dataUrl: 'data:' + (record.mime || 'image/png') + ';base64,' + arrayBufferToBase64(record.data),
        descriptor: formatDescriptionImageDescriptor('file'),
      };
    }
    if (!scanned) return null;
    // Page 1 seulement : c'est une description, pas une lecture — même borne que
    // describePdfForLibrary, qui ne regarde jamais au-delà de la première page.
    const out = await renderPdfPageImage(new Uint8Array(record.data), record, 1, createToolSink());   // hors tour : traces jetées
    if (!out || out.fail || !out.dataUrl) return null;   // cap dépassé, moteur absent : texte seul
    return { dataUrl: out.dataUrl, descriptor: formatDescriptionImageDescriptor('pdf-page') };
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] libraryDescriptionImage:', e && e.message);
    return null;
  }
}

// Trigger à l'INGESTION (upload direct voie 1, promotion utilisateur
// voie 2), jamais un daemon — pas de queue/retry (dégradé, jamais
// bloquant). PAS appelé pour la promotion modèle (voie 3, files__promote) :
// la description y est déjà fournie par le modèle et stockée telle quelle (arbitrage
// confirmé), cette fonction ne s'applique qu'aux deux chemins SANS
// description d'origine. Gouverné par le toggle describeFiles (défaut ON) —
// no-op silencieux si OFF (pas de statut "désactivé" par carte, juste
// l'absence de description, comme un échec ordinaire). `force` (action manuelle
// « Régénérer la description » d'une carte, cf. renderSpaceFilesList) : ignore
// le toggle ET une description déjà présente — sinon (trigger d'ingestion), les deux
// court-circuitent silencieusement (pas un échec, juste un no-op).
//
// Lot V-9 — deux fichiers dont l'extraction texte ne donne RIEN par nature sont
// désormais décrits par l'image plutôt que d'échouer : le PDF scanné (aucune
// couche texte, `out.scanned` remonté par describePdfForLibrary) et l'image de
// bibliothèque (le skip « v1, pas de modèle vision dédié » est levé — le
// modèle actif est le même que celui qui décrit une page rendue en conversation
// depuis V-8, il n'y a plus de raison de le tenir pour aveugle a priori).
// C'est le MÊME principe qu'au lot V-8 (docs__render_page) : quand le texte
// manque, on donne la page à voir. Si le backend refuse l'image, silentCompletion
// dégrade et rejoue sans elle (helpers partagés d'api.js) — le modèle décrit
// alors ce qui reste, fût-ce pour dire qu'il n'a pas de matière ; ce n'est pas un
// échec de description.
async function describeFileIfNeeded(fileId, onStatus, force) {
  if (!force && !loadSettings().describeFiles) return;
  const record = await getResource(fileId);
  if (!record || record.kind !== 'library') return;
  if (!force && record.description) return;

  if (onStatus) onStatus('loading');
  const isImage = !!(record.mime && record.mime.startsWith('image/'));
  const probe = {};
  let text = null;
  if (isImage) {
    // Rien à extraire : l'image EST le contenu. Le texte d'accompagnement se
    // limite à son identité, comme l'en-tête d'un PDF.
    text = formatLibraryFileHeadline(record);
  } else if (record.class === 'inline') {
    text = utf8Decode(record.data).slice(0, FILE_DESCRIPTION_EXTRACT_MAX_CHARS);
  } else {
    text = await extractBinaryFileTextForDescription(record, FILE_DESCRIPTION_EXTRACT_MAX_CHARS, probe);
  }
  if (!text) { if (onStatus) onStatus('failed'); return; }   // pas d'outil qualifiant, ou extraction vide

  // Image à joindre, s'il y en a une à produire. Un échec de rendu (page trop
  // lourde, pdf.js indisponible) retombe sur le chemin texte seul plutôt que
  // d'abandonner : dégradé, jamais bloquant, comme tout ce chemin d'ingestion.
  const image = await libraryDescriptionImage(record, isImage, probe.scanned);
  const content = image
    ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: image.dataUrl } }]
    : text;

  const descTarget = activeTarget();   // paire figée au lancement : la pilule peut changer pendant l'appel
  const description = await runBackgroundTask('description de fichier…', () => silentCompletion([
    { role: 'system', content: FILE_DESCRIPTION_PROMPT },
    { role: 'user', content },
  ], {
    temperature: 0.2,
    timeout: 60000,
    purpose: 'file-description',   // statistiques d'usage (usage-stats.js)
    // Le modèle COURANT (`activeModel()`, override du composer inclus), pas le
    // modèle par défaut du serveur : c'est celui que la pilule annonce comme
    // actif, et l'utilisateur attend que ce soit lui qui décrive (retour
    // utilisateur, lot V-9). Il faut donc le passer explicitement —
    // silentCompletion retomberait sinon sur activeApiConfig().model.
    model: descTarget.model,
    server: descTarget.server,
    // Dégradation vision-less : le descripteur remplace la part image sur le
    // rejeu. Volatile — `visionDisabled` vient du réglage manuel du serveur
    // actif (serverModelVisionEnabled), jamais réécrit par ce chemin. Interrogé
    // sur le MÊME modèle que celui qui répondra : un flag vision lu sur une
    // autre ligne que le modèle appelé dégraderait sur la mauvaise base.
    imageDescriptors: image ? [image.descriptor] : null,
    visionDisabled: !serverModelVisionEnabled(descTarget.server, descTarget.model),
  }));
  if (!description) { if (onStatus) onStatus('failed'); return; }

  // Relire le record APRÈS l'await de rédaction, jamais écrire l'instantané
  // capturé avant (piège 24 b) : `putResource` est un `put` intégral, donc
  // l'instantané écraserait un renommage survenu pendant la rédaction — et
  // RESSUSCITERAIT un fichier supprimé entre-temps. Disparu : on abandonne
  // (même discipline que summarizeIfNeeded, piège 20).
  // Par l'écrivain unique (library.js) : le cache de l'onglet reçoit la
  // description (avant, seul IDB l'avait, et un record reconstruit depuis le
  // cache l'aurait effacée), et le record de base est le plus frais de l'onglet.
  const written = await updateLibraryRecordFields(fileId, () => ({ description: capFileDescription(description), descriptionBy: authorOf(descTarget) }));
  if (onStatus) onStatus(written ? 'done' : 'failed');
}

// ── Nettoyage des résumés orphelins (démarrage) ──────────────────────────────
// Résidus d'une suppression concurrente à une génération de résumé (race
// corrigée à la source dans summarizeIfNeeded/restoreSummaryItem/runBackfill,
// ceci couvre l'état déjà écrit par une race passée, ou une interruption avant
// deleteSummaryEntry dans deleteConv). pruneOrphanSummaries (storage.js) est pure.
function pruneOrphanSummariesOnInit() {
  const all = loadSummaries();
  const pruned = pruneOrphanSummaries(all, listAllConversations());
  // pruneOrphanSummaries est pure : elle rend l'index nettoyé. On en déduit les
  // ids réellement retirés pour les supprimer un à un du store.
  for (const id of Object.keys(all)) {
    if (!Object.prototype.hasOwnProperty.call(pruned, id)) removeSummaryRecord(id);
  }
}

// Copies de titre périmées (démarrage). `persistConvTitle` les tient à jour
// depuis qu'il existe ; ce passage corrige celles écrites avant, et celles
// qu'un import ou un pair aurait laissées. staleSummaryTitles (storage.js) est pure.
function reconcileSummaryTitlesOnInit() {
  for (const fix of staleSummaryTitles(loadSummaries(), listAllConversations())) {
    saveSummary(fix.id, Object.assign({}, getSummaryEntry(fix.id), { title: fix.title }));
  }
}

// ── Backfill modèle : attribue le modèle courant aux réponses sans modèle ───
// Cœur décisionnel, PUR et QuickJS-testable : mute les réponses assistant sans
// modèle et rend true si quelque chose a bougé (donc s'il faut réécrire). La
// coquille async ne fait que l'alimenter depuis IDB.
function applyMessageModelBackfill(conv, model) {
  if (!conv || !Array.isArray(conv.messages) || !model) return false;
  let dirty = false;
  for (const m of conv.messages) {
    if (m && m.role === 'assistant' && !m.model) { m.model = model; dirty = true; }
  }
  return dirty;
}

async function backfillMessageModels() {
  // Modèle du serveur actif (activeApiConfig, filet legacy inclus) : sur une
  // install configurée uniquement via les cartes serveurs, loadSettings().model
  // est vide et le backfill serait inerte.
  const model = apiConfigOf(defaultApiServer()).model;
  if (!model) return;
  // Lecture FROIDE en masse : les `messages` de toutes les conversations, dont
  // la plupart ne sont pas en RAM (étage 2 borné). Passe par IDB, jamais par
  // loadConversation qui rendrait `messages: []` sur une conversation froide et
  // rendrait la migration silencieusement inopérante.
  for (const conv of await readAllConversationsFromDB()) {
    if (applyMessageModelBackfill(conv, model)) {
      // Écriture FROIDE : le record complet relu d'IDB porte bien ses messages,
      // mais les remettre au chaud remplirait l'étage 2 (borné à 12) de
      // conversations que personne n'a ouvertes — cf. persistConversationCold.
      persistConversationCold(conv);
    }
  }
}

// ── Backfill au démarrage (séquentiel, indicateur continu) ──────────────────
async function runBackfill() {
  // Le résumé n'a besoin que de l'URL (clef optionnelle) : ne pas dépendre de
  // `configured`, qui exige aussi une clef (utile pour un endpoint sans auth).
  if (!loadSettings().url) return;
  const cands = await backfillCandidates();
  if (!cands.length) return;
  const N = cands.length;
  await runBackgroundTask('résumés 0/' + N, async (setLabel) => {
    let n = 0;
    for (const c of cands) {
      n++;
      setLabel('résumés ' + n + '/' + N);            // maj du libellé de CETTE tâche
      if (!isSummaryCandidate(c.id)) continue;        // re-vérif (suppression entre-temps)
      try {
        const s = await generateSummary(c.messages, targetOfConv(c));
        if (s && loadConversation(c.id)) saveSummary(c.id, {
          title: c.title,
          timestamp: c.updatedAt || c.timestamp,
          summary: s.summary,
          keywords: s.keywords,
          state: s.state,
          generatedBy: s.generatedBy,
          messageCount: c.messages.length,
        });
      } catch (e) { /* on saute cette conversation */ }
    }
  });
}

// ── Init ────────────────────────────────────────────────────────────────────
async function init() {
  applyLogo();
  syncPaletteHintUI();   // libellé Cmd+K / Ctrl+K selon la plateforme (statique, une fois)
  initTooltips();        // listeners délégués + règle ARIA des data-tip statiques (lot AH)
  wireExportShiftTip();  // infobulle d'export qui suit Shift (lot AH)

  // Hydratation du cache conversations/résumés (lot U-1) AVANT tout rendu et
  // avant migrateSpacesIfNeeded (qui lit loadConversations) : les lecteurs sont
  // synchrones et serviraient un cache vide. L'attente est masquée par
  // l'overlay de boot, qui ne s'estompe qu'à finishBoot().
  // Migration localStorage → IDB (lot U-2) AVANT l'hydratation : le cache se
  // remplit depuis les stores IDB, qui doivent donc déjà porter l'historique.
  // Échec → on n'a rien purgé, localStorage reste intact, le prochain boot
  // retentera ; on hydrate quand même (le cache servira ce qui est en base).
  try {
    await migrateConversationsToIdbIfNeeded();
  } catch (e) {
    console.error('[miaou] migration des conversations vers IndexedDB impossible (localStorage laissé intact)', e);
  }
  try {
    await hydrateConvCache();
  } catch (e) {
    console.error('[miaou] hydratation du cache conversations impossible', e);
  }

  migrateSpacesIfNeeded();   // backfill idempotent spaceId/scope + registre miaou-spaces, avant tout rendu
  activeSpaceId = getActiveSpaceId();   // persistance miaou-active-space ; défaut DEFAULT_SPACE_ID
  loadUnreadConvsOnInit();   // non-lus persistés (badges), après l'hydratation qui fournit les conversations à élaguer, avant le premier rendu des badges
  // Fire-and-forget (résolution après le premier rendu) : la pilule/l'inspecteur
  // calculés avant résolution ignorent la bibliothèque du Space, sous-évaluant le
  // total tant que ce .then() n'a pas rafraîchi le compteur (cf. commentaire de
  // loadSpaceLibrary, resources.js — écart pilule/inspecteur/nouvelle conv payé
  // en prod, brief bugfix contexte).
  loadSpaceLibrary(activeSpaceId).then(() => {
    _lastContextManifest = null;   // le manifeste calculé avant résolution est périmé (biblio absente)
    syncContextCounter();
  });
  syncSpaceUI();
  loadApiServers();   // déclenche la migration silencieuse url/key/model → serveur "Par défaut"
  await backfillMessageModels();   // migration : idem, doit tourner avant le branchement du canal (désormais async : ses écritures émettraient sinon des conv-updated après branchement)
  // Synchro multi-onglets : branche le récepteur ET construit le canal, APRÈS
  // les migrations de boot (Spaces + serveurs API + backfill modèles). Tant
  // que _syncChannel était null, syncPost restait no-op — les migrations
  // n'ont émis aucun broadcast parasite. À partir d'ici, cet onglet émet
  // (post-commit) ET écoute (handleSyncMessage → routeMessage →
  // applySyncDecision).
  syncOnMessage(handleSyncMessage);
  // Écritures localStorage d'un pair, relues quand elles sont VISIBLES ici
  // (cf. storageEventDecision, sync.js) : le message du canal peut arriver
  // avant, et faire appliquer un état périmé que rien ne corrige ensuite.
  window.addEventListener('storage', function(e) {
    const d = storageEventDecision(e.key, e.oldValue, e.newValue);
    if (d) applySyncDecision(d);
  });
  // Soft-lock : à la fermeture/masquage de l'onglet, signaler best-effort
  // qu'on lâche la conv affichée (les pairs retirent le bandeau). pagehide couvre
  // le cas mobile/bfcache où beforeunload ne tire pas ; les deux sont tolérés en
  // double (le pair déduplique par tabId dans son set). Le TTL du relais readonly est le vrai
  // filet contre un crash sans événement ; ceci est l'accélérateur du cas propre.
  const onTabLeaving = function () {
    // Best-effort : libérer le readonly des pairs si on générait AVANT de
    // lâcher la conv (soft-lock). stopGenerationRelay est idempotent et émet -ended ;
    // le TTL reste le filet si l'onglet meurt sans que ces events partent.
    stopAllGenerationRelays();
    if (currentConvId) announceConvClosed(currentConvId);
    // Rouverte au démarrage suivant de CET onglet (rechargement), cf.
    // takeOpenConvForReload plus bas.
    rememberOpenConvForReload(currentConvId);
  };
  window.addEventListener('pagehide', onTabLeaving);
  window.addEventListener('beforeunload', onTabLeaving);
  // Modale de silence (stall.js) : clavier, focus de fenêtre, adieu aux pairs.
  initStallDialog();
  const s = loadSettings();
  loadSystemPromptField(s);
  $('set-highlight').checked = s.highlight !== false;
  highlightEnabled = s.highlight !== false;
  $('set-pin-sent-message').checked = s.pinSentMessage !== false;
  $('set-wide-tables').checked = s.wideTables !== false;
  $('set-conv-model').checked = !!s.showConvModel;
  applyWideTables(s.wideTables !== false);
  applyComposerHint(s.showComposerHint !== false);
  $('set-merge-turns').checked = s.mergeAssistantTurns !== false;
  applyMergeTurns(s.mergeAssistantTurns !== false);
  $('set-modelselector').checked = !!s.showModelSelector;
  $('set-reasoning-effort').value = s.reasoningEffort || '';
  syncSettingsReasoningLabel();
  $('set-reasoningselector').checked = !!s.showReasoningSelector;
  $('set-mcpselector').checked = !!s.showMcpSelector;
  setSummaryInjectionModeUI(s.summaryInjectionMode);
  setThemeUI(s.theme || 'system');
  applyTheme(s.theme || 'system');
  setPaletteUI(s.palette || 'ambre');
  applyPalette(s.palette || 'ambre');
  setFontsUI(s.fonts || 'graphite');
  applyFonts(s.fonts || 'graphite');
  prefetchFontLots();   // lots inactifs, pendant que l'overlay de boot masque l'écran
  setMotionUI(s.motion || 'system');
  applyMotion(s.motion || 'system');
  syncModelUI();
  syncReasoningUI();
  syncMcpSelectorUI();

  // Colonne de texte d'une .check-row cliquable (cf. onCheckRowLabelClick,
  // ui.js). Délégation sur document et non sur la modale : la structure est
  // générique et vaut partout où on l'emploierait.
  document.addEventListener('click', onCheckRowLabelClick);

  // Réglages : chaque interrupteur s'applique au changement ; le prompt, lui,
  // se compare à la frappe (cf. settings.js).
  $('settings').addEventListener('change', (e) => onSettingChange(e.target));
  $('set-system').addEventListener('input', syncSystemPromptDraft);

  renderConvList();
  resetToEmpty();
  syncConfigured();
  const ta = $('composer-text');
  if (ta && !ta.disabled) ta.focus();
  if (!isMobileLayout() && listAllConversations().length > 0) $('app').classList.add('sidebar-open');
  // Rechargement : rouvrir la conversation qu'affichait cet onglet, si elle
  // existe encore dans le Space actif (restorableConvId). Après la décision
  // sidebar-open, pour que le reveal la centre dans une liste visible.
  const reopenId = restorableConvId(takeOpenConvForReload(), activeSpaceId, listAllConversations());
  if (reopenId) openConversation(reopenId, true);
  // Posée APRÈS la décision sidebar-open : le brand topbar et le « + » sont
  // masqués en dur tant que .booted est absente (pas de flash au chargement
  // quand l'historique non vide va ouvrir la sidebar).
  $('app').classList.add('booted');
  initSidebarResize();
  initDock();
  wireSpaceName();
  discardStaleFreshSpaces();
  applyColWidth(loadSettings().colWidth);   // largeur de colonne persistée (cran)
  initComposerModelLabelFit();
  initConvModelLabelFit();
  initVisualViewport();
  wireTitleEditing();

  // Résumé sur inactivité : réarmement scopé à la conversation courante, plus
  // départ d'onglet (cf. wireIdleSummaryActivity).
  wireIdleSummaryActivity();

  // Délégation unique pour les liens [conv_ref:ID] résolus par resolveConvRefs
  // (ui.js) en <a href="#miaou-conv:ID">. Un seul listener, posé une fois, plutôt
  // qu'un onclick par lien reconstruit à chaque rendu.
  $('messages').addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#miaou-conv:"]');
    if (!a) return;
    e.preventDefault();
    if (sending) return;   // pas de navigation pendant un stream en cours
    const id = decodeURIComponent(a.getAttribute('href').slice('#miaou-conv:'.length));
    // reveal : la cible, choisie hors de la sidebar, peut y être hors champ.
    selectConv(id, true);
  });
  // Même délégation pour les liens [file_ref:…] (lot AI, openFileRef, ui.js),
  // SANS le blocage sur `sending` : télécharger ou ouvrir une image ne touche
  // ni au fil ni à la génération en cours.
  $('messages').addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#miaou-file:"], a[href^="#miaou-file-dl:"]');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    openFileRef(decodeURIComponent(href.slice(href.indexOf(':') + 1)), a.dataset.fileKind === 'read');
  });
  // « +N » d'un groupe de pastilles de source (lot AI, resolveWebRefMarkers) :
  // déplie le groupe. Délégation et non `onclick` inline, que DOMPurify
  // retirerait. Le bouton disparaît ; s'il avait le focus (clavier), celui-ci
  // passe à la première pastille révélée plutôt que de retomber sur `body`.
  $('messages').addEventListener('click', (e) => {
    const more = e.target.closest('button.web-ref-more');
    if (!more) return;
    const group = more.closest('.web-refs');
    if (!group) return;
    const hadFocus = document.activeElement === more;
    group.classList.add('expanded');
    more.remove();
    hideTip();
    const first = group.querySelector('a.web-ref.wr-overflow');
    if (hadFocus && first) first.focus();
  });

  // Visibilité du bouton « aller tout en bas » + levée du plafond d'autoscroll
  // quand l'utilisateur redescend au fond à la main (ui.js). Passif : le
  // handler ne fait que lire des mesures et basculer un attribut.
  $('messages').addEventListener('scroll', onMessagesScroll, { passive: true });
  // Rail de navigation du fil (nav-rail.js) : écoute ses propres événements.
  initNavRail();
  // Gestes de défilement de l'utilisateur. Ils servent à deux choses, toutes
  // deux impossibles à déduire de l'événement `scroll` lui-même (identique
  // qu'il vienne d'un geste ou d'un autoscroll) : abandonner la descente animée
  // du bouton, et autoriser la levée du plafond d'autoscroll quand elle amène
  // au fond (cf. noteUserScrollIntent / cancelScrollBottomAnim, ui.js).
  const onUserScrollGesture = (e) => {
    noteUserScrollIntent();
    cancelScrollBottomAnim();
    if (e.type === 'wheel' || e.type === 'keydown') releaseScrollCapOnPushAtBottom(e);
  };
  $('messages').addEventListener('pointerdown', onMessagesPointerDown, { passive: true });
  $('messages').addEventListener('wheel', onUserScrollGesture, { passive: true });
  $('messages').addEventListener('touchstart', onUserScrollGesture, { passive: true });
  $('messages').addEventListener('touchmove', onUserScrollGesture, { passive: true });
  // Clavier : PageUp/Down, flèches, Home/End défilent aussi le fil quand il a
  // le focus. Posé sur le conteneur (pas sur document) pour ne pas compter une
  // frappe dans le composer comme une intention de défilement.
  $('messages').addEventListener('keydown', onUserScrollGesture);
  // Voile d'une question : il recouvre le fil, molette et doigt y passent.
  wireQuestionVeilScroll($('confirm-backdrop'), $('messages'), onUserScrollGesture);

  // Les deux sondes de santé du démarrage. `finishBoot` accorde un sursis borné
  // à leur verdict (cf. _healthSettled) : un MCP refusé par l'OS conclut vers
  // 2 s, juste après le plancher nominal, et le chat fronçait sinon une fois
  // l'overlay parti. Leurs échecs sont déjà absorbés chacun de leur côté
  // (`prefetchModels` avale, `connectMcpServer` dégrade) — d'où le `catch`
  // défensif ici, qui ne sert qu'à garantir que le drapeau tombe.
  const modelsReady = prefetchModels();   // liste des modèles → sélecteur composer
  // handshake + tools/list des serveurs MCP activés. La pilule de contexte suit
  // d'elle-même : chaque `connectMcpServer` la resynchronise (syncContextAfterMcpChange).
  const mcpReady = reconnectMcpServers().then(() => {
    syncMcpSkillApprovalToast(true);
  });
  Promise.all([
    Promise.resolve(modelsReady).catch(() => {}),
    Promise.resolve(mcpReady).catch(() => {}),
  ]).then(() => { _healthSettled = true; });
  // skills système (upsert inconditionnel depuis src/system-skills/*.md, cf.
  // skills.js) PUIS méta des skills en mémoire → autocomplétion + outils +
  // légende « / » ; rafraîchit aussi la pilule de contexte, sous-évaluée tant
  // que le bloc skills autotrigger (buildSkillsContextBlock, désormais part du
  // message système) n'a pas ces données (même écart que loadSpaceLibrary).
  // Légende « / » posée AVANT (et hors) de la chaîne IDB : depuis le lot AE
  // elle annonce aussi les commandes MIAOU, qui n'ont besoin d'aucun store. La
  // laisser derrière ce `then` la garderait cachée à jamais sur un échec IDB,
  // alors que `/compact` fonctionnerait. Le `then` la repose ensuite, le
  // libellé changeant s'il existe des skills activées.
  syncSkillHintUI();
  ensureSystemSkills().then(loadSkillsCache).then(() => {
    syncSkillHintUI();
    _lastContextManifest = null;
    syncContextCounter();
  });
  pruneOrphanSummariesOnInit();   // résidus d'une suppression concurrente à une génération (avant le backfill, sinon liste faussée)
  reconcileSummaryTitlesOnInit(); // copies de titre restées sur un ancien titre (persistConvTitle)
  runBackfill().then(settleMemoryBacklog)   // auto-gardés sur la présence d'URL
    .catch(e => console.warn('[miaou] rattrapage', e));
  armIdleSummaryTimer(); // résumé sur inactivité, réarmé à chaque activité
  registerServiceWorker();   // page servie seulement (pwa.js)
  checkForNewVersion();      // idem : une page lancée depuis le cache du SW (proxy lent) peut être en retard
  probeServedApp();         // file:// seulement : le proxy MCP sert-il MIAOU ?
  startProxyUpdatePolling(); // minuteur de l'état des proxys MCP ; la première lecture suit chaque connexion (mcp-update.js)
  startVolatileSecretsPolling(); // minuteur des mots de passe volatils ; la première lecture suit chaque connexion (mcp-secrets.js)

  // L'UI est montée (.booted posée, sidebar décidée, thread rendu) : estompe
  // l'overlay de préchargement, en garantissant un temps d'affichage minimum
  // (finishBoot) pour laisser jouer le clignement même si tout est allé vite.
  // Les tâches async ci-dessus (prefetch/reconnect/skills) ne bloquent pas le
  // visuel — pas la peine de les attendre.
  finishBoot();
  maybeAnnounceAutoMemory();   // memory-auto.js
}

if (typeof __TEST_ENV__ === 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
