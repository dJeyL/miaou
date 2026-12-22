/* ── storage.js ────────────────────────────────────────────────────────────
   Persistance localStorage : réglages, serveurs API (+ serveur actif),
   serveurs MCP, historique des conversations, index des résumés (tombstones
   réversibles), souvenirs utilisateur. Schéma détaillé : docs/storage.md.
   ────────────────────────────────────────────────────────────────────────── */

const SETTINGS_KEY  = 'miaou-settings';
const CONV_KEY      = 'miaou-conversations';
const SUMMARIES_KEY = 'miaou-summaries';
const SPACES_KEY        = 'miaou-spaces';
const ACTIVE_SPACE_KEY  = 'miaou-active-space';
const DEFAULT_SPACE_ID  = 'default';

// Config injectée au build : un seul marqueur (le jeton en position de valeur
// ligne suivante), l'objet config.jsonc entier (build.py le sérialise en JSON,
// qui est un littéral objet JS valide). Forme tolérante via try : si le marqueur
// n'a pas été remplacé (sources non buildées, ex. tests QuickJS), c'est un
// identifiant nu → ReferenceError attrapée → {} → les défauts ci-dessous.
// Marqueur à occurrence unique, en position de valeur, pour ne pas être
// substitué deux fois (ne jamais réécrire son nom littéral en commentaire : le
// .replace de build.py est global). Toutes les valeurs
// dérivées sont déclarées ici (même fichier) : un `const` ne franchit pas les
// frontières de fichier dans le test runner, on ne les référence ailleurs qu'en
// corps de fonction. cf. CLAUDE.md « Pipeline de build ».
const BUILD_CONFIG = (function () { try { return __MIAOU_CONFIG__; } catch (e) { return {}; } })();

const REQUIRE_API_KEY = BUILD_CONFIG.require_api_key !== false;   // défaut true (sécurisé)
const MAX_SUMMARIES   = (typeof BUILD_CONFIG.max_summaries === 'number') ? BUILD_CONFIG.max_summaries : 3;
// Serveur(s) API pré-configurés au build, ajoutés au parc par
// `seedBuildApiServersIfNeeded`. Deux formes, exclusives (le build ÉCHOUE si
// elles coexistent, `check_api_server_keys`) : le tableau `api_servers`
// (`{ name, url, model }`, jeton par `authorization_token_env` comme pour MCP,
// résolu au build en `authorization_token`), et la paire plate historique
// `api_url`/`api_model`, lue comme un serveur unique « Par défaut » marqué
// `legacy` — c'est elle que la migration des champs plats a déjà consommée chez
// toute installation existante (cf. `apiSeedPlan`).
const BUILD_API_SERVERS = (function () {
  const raw = BUILD_CONFIG.api_servers;
  if (raw) {
    return (Array.isArray(raw) ? raw : [raw]).filter(c => c && typeof c === 'object');
  }
  if (BUILD_CONFIG.api_url) {
    return [{ name: 'Par défaut', url: BUILD_CONFIG.api_url, model: BUILD_CONFIG.api_model || '', legacy: true }];
  }
  return [];
})();
// Premier serveur de build : filet de `loadSettings()` (url/model plats), lu par
// les rares consommateurs historiques de ces champs.
const BUILD_API_URL   = (BUILD_API_SERVERS[0] && BUILD_API_SERVERS[0].url) || '';
const BUILD_API_MODEL = (BUILD_API_SERVERS[0] && BUILD_API_SERVERS[0].model) || BUILD_CONFIG.api_model || '';
const BUILD_TS        = BUILD_CONFIG.build_ts  || 0;   // epoch Unix (s), 0 si sources non buildées
// Empreinte du contenu de miaou.html (build.py, compute_build_id), aussi écrite
// dans dist/version.json : la page servie la compare à celle du fichier pour
// signaler une nouvelle version. Vide hors build. Marqueur à occurrence unique,
// compte vérifié par build.py — même règle de nommage que ci-dessus.
const BUILD_ID = (function () { try { return __MIAOU_BUILD_ID__; } catch (e) { return ''; } })();
// Titrage précoce (lot AA) : défaut de build, surchargeable par l'utilisateur
// dans le panneau. Booléen, donc « absent » ne se distingue pas de « false » à
// la lecture des réglages : le défaut se résout dans DEFAULT_SETTINGS et non
// dans loadSettings, contrairement à `url`/`model`.
const BUILD_EARLY_TITLE = BUILD_CONFIG.early_title !== false;   // défaut true
// Astuce d'accueil sous l'écran d'accueil. Même forme que
// BUILD_EARLY_TITLE ci-dessus (booléen → défaut résolu dans DEFAULT_SETTINGS).
// Clef de build parce qu'elle engage un APPEL MODÈLE non demandé par
// l'utilisateur : un déploiement sur API facturée doit pouvoir l'éteindre
// d'emblée, sans que chaque utilisateur ait à le décocher.
const BUILD_DID_YOU_KNOW = BUILD_CONFIG.did_you_know !== false;   // défaut true
// Bornes d'agents (lot X-1). Deux bornes, pas une — un refus doit pouvoir
// NOMMER laquelle est atteinte : « 3 agents déjà sur cette conversation » et
// « 5 agents au total » appellent des gestes différents du parent (attendre l'un
// des siens, ou constater que la machine est saturée). Motif exact de
// MAX_SUMMARIES ci-dessus : valeur en l'absence de clé de config, surchargeable
// par config.jsonc (les clés sont documentées dans config.sample.jsonc et au
// README). BUILD_CONFIG étant injecté DANS ce fichier, elles y vivent — et
// agents.js/tools.js ne les référencent qu'en corps de fonction (contrainte
// structurelle dure : un const ne franchit pas la frontière dans le test runner).
const MAX_AGENTS_PER_CONV = (typeof BUILD_CONFIG.max_agents_per_conv === 'number') ? BUILD_CONFIG.max_agents_per_conv : 3;
const MAX_AGENTS_TOTAL    = (typeof BUILD_CONFIG.max_agents_total    === 'number') ? BUILD_CONFIG.max_agents_total    : 5;
// Borne de TOURS d'un agent (décision 9) : une borne sur les échanges enchaînés,
// pas un budget de tokens — le problème est le temps et l'agent zombie qui tient
// un slot, pas le coût. Atteinte → arrêt d'office, statut `exhausted`, et le
// résultat PARTIEL est quand même délivré au parent (avec la mention explicite).
const MAX_AGENT_TURNS     = (typeof BUILD_CONFIG.max_agent_turns     === 'number') ? BUILD_CONFIG.max_agent_turns     : 20;
// Cap sur le NOMBRE de ressources en entrée de js__eval (lot L-2). Garde-fou
// anti-abus sur le nombre de clés, indépendant du volume : setMemoryLimit
// (JS_EVAL_MEM_BYTES, tools.js) reste la seule garde sur le volume cumulé. La
// valeur vivait en dur dans tools.js ; elle rejoint les bornes configurables ici
// parce que le plafond a été atteint en usage réel (un prompt croisant plus de
// quatre ressources), et que la bonne valeur dépend du déploiement.
const JS_EVAL_MAX_INPUTS  = (typeof BUILD_CONFIG.js_eval_max_inputs  === 'number') ? BUILD_CONFIG.js_eval_max_inputs  : 10;
// URL du dépôt, liée sur le mot « MIAOU » du footer des exports HTML. Trois
// états DISTINCTS, d'où le typeof plutôt qu'un `||` : clé absente ou null →
// dépôt public par défaut ; chaîne vide → pas de lien du tout (le mot reste du
// texte, cas d'un fork interne qu'on ne veut pas exposer) ; chaîne non vide →
// lien vers cette URL. Lue en corps de fonction seulement (portée inter-fichier,
// cf. CLAUDE.md).
// Complément d'identité propre au déploiement : texte ajouté au message
// système juste après IDENTITY_BLURB, DANS la même part (`identityPrompt`,
// tools.js), donc compté avec lui par l'inspecteur de contexte. Sert à situer
// le modèle dans un contexte qu'un build générique ignore (organisation,
// usage attendu, conventions maison). Figé au build et statique : il entre
// dans le préfixe caché comme le blurb (piège 16). Chaîne, ou tableau de
// lignes jointes par '\n' — un long texte se maintient mal en une seule
// chaîne JSON. Toute autre forme, ou un texte blanc, vaut « pas de complément ».
function normalizeIdentityAddendum(raw) {
  if (Array.isArray(raw)) {
    raw = raw.every(l => typeof l === 'string') ? raw.join('\n') : '';
  }
  return (typeof raw === 'string') ? raw.trim() : '';
}
const BUILD_IDENTITY_ADDENDUM = normalizeIdentityAddendum(BUILD_CONFIG.identity_addendum);
const DEFAULT_REPO_URL = 'https://github.com/dJeyL/miaou';
const BUILD_REPO_URL   = (typeof BUILD_CONFIG.repo_url === 'string') ? BUILD_CONFIG.repo_url : DEFAULT_REPO_URL;
// Température des envois de chat (streamCompletion uniquement — les appels
// silencieux gardent la valeur explicite de leur site d'appel). Le typeof
// rejette une clé absente, une chaîne ou null : tous retombent sur 0.7 plutôt
// que d'envoyer une valeur invalide à l'endpoint.
const BUILD_CHAT_TEMPERATURE = (typeof BUILD_CONFIG.chat_temperature === 'number') ? BUILD_CONFIG.chat_temperature : 0.7;
// Fenêtre de contexte par défaut (tokens) : DERNIER recours de la chaîne de
// `resolveContextWindow`, quand ni le serveur ni l'utilisateur n'en disent rien.
// 0 = pas de défaut de build (`contextWindowFor` renvoie alors null).
const BUILD_DEFAULT_CONTEXT_WINDOW =
  (typeof BUILD_CONFIG.default_context_window === 'number') ? BUILD_CONFIG.default_context_window : 0;

// ── Bornes de déploiement (dépendent de l'infra, pas de MIAOU) ───────────────
// Même motif que ci-dessus. Ces cinq-là ont en commun de ne PAS être des choix
// d'UX arbitrés une fois pour toutes : leur bonne valeur dépend du backend
// servi, du parc MCP et de la machine hôte, donc d'un déploiement à l'autre.
// Elles vivent ici (BUILD_CONFIG est injecté dans ce fichier) et sont lues
// UNIQUEMENT en corps de fonction par api.js/tools.js/main.js — contrainte
// structurelle dure, cf. CLAUDE.md.
//
// CONVENTION : toute durée s'exprime en SECONDES dans config.jsonc (suffixe
// `_s`), et la conversion en millisecondes se fait ici, au seul point de
// lecture. Mélanger les deux unités dans le fichier de config obligerait
// celui qui l'édite à retenir laquelle s'applique à quelle clé — et une
// erreur d'un facteur 1000 sur un timeout ne se voit pas à la lecture.
// Les constantes gardent le suffixe `_MS` : c'est leur unité réelle.

// Chien de garde d'inactivité du streaming (piège 10) : réarmé à chaque chunk,
// il couvre connexion ET flux. Configurable parce qu'un backend lent ou un
// modèle à long raisonnement avant premier token peut légitimement dépasser la
// valeur calibrée pour un Ollama local — sans cette clé, la tentation face à un
// faux positif serait de retirer la garde, ce que le piège 10 interdit.
// Depuis la modale de silence (stall.js), l'expiration n'est plus une coupure
// pour une conversation racine : c'est une QUESTION posée à l'utilisateur
// (attendre ou abandonner). D'où un défaut plus court qu'avant (180 s) — la
// question vient plus tôt, sans rien couper.
const STREAM_IDLE_TIMEOUT_MS = (typeof BUILD_CONFIG.stream_idle_timeout_s === 'number') ? BUILD_CONFIG.stream_idle_timeout_s * 1000 : 90000;
// Plafond de silence, en nombre de périodes STREAM_IDLE_TIMEOUT_MS : la seule
// borne DURE du flux. Un agent (pas de modale) est coupé après ce nombre de
// périodes de silence d'affilée ; une modale restée sans réponse abandonne
// d'elle-même au bout de ce nombre de périodes après son apparition. Sans lui,
// une modale laissée ouverte devant une fenêtre désertée recréerait exactement
// le bug que le chien de garde corrige (génération jamais désenregistrée).
const STALL_CEILING_PERIODS = 3;
// Délai avant de demander l'astuce de l'écran d'accueil.
// Défaut 0 : l'astuce part dès l'affichage. Le délai reste réglable pour qui
// veut épargner l'appel quand la conversation vierge n'est qu'une étape de
// passage (nouvelle conversation aussitôt quittée). Même à 0, le setTimeout
// diffère au tour de boucle suivant, donc la garde `isConnected` de
// scheduleDidYouKnow (ui.js) reste effective. Motif de `stream_idle_timeout_s` :
// clef en secondes, stockée en ms.
const DID_YOU_KNOW_DELAY_MS = (typeof BUILD_CONFIG.did_you_know_delay_s === 'number') ? BUILD_CONFIG.did_you_know_delay_s * 1000 : 0;
// Timeout par défaut d'un appel MCP distant. Reste surchargeable
// PAR SERVEUR dans l'UI : cette clé ne fixe que le défaut proposé, qui dépend
// du parc MCP déployé.
// En SECONDES, comme la clef de config dont elle dérive et comme le champ
// `timeout_s` des cartes : plus aucune conversion d'unité dans ce domaine.
// La multiplication par 1000 vit désormais au SEUL point qui parle à
// `setTimeout` (`mcpRpc`, mcp.js).
const MCP_DEFAULT_TIMEOUT_S = (typeof BUILD_CONFIG.mcp_default_timeout_s === 'number' && BUILD_CONFIG.mcp_default_timeout_s > 0) ? BUILD_CONFIG.mcp_default_timeout_s : 30;
// Intervalle minimum entre deux vérifications d'un serveur MCP SAIN au retour
// de l'utilisateur (les serveurs en défaut sont retentés sans délai, cf.
// `shouldRecheckMcpServer`). Borne un confort — relire la liste d'outils d'un
// serveur qui va bien —, pas une garde de sûreté : la relever ne fait que
// retarder la découverte d'un outil ajouté côté serveur.
const MCP_RECHECK_MIN_INTERVAL_MS = 120000;
// Intervalle minimum entre deux sondes du backend API SAIN au retour de
// l'utilisateur (un backend en défaut est sondé sans délai, cf.
// `shouldProbeBackend`). Même nature que son homologue MCP ci-dessus : borne un
// confort, pas une garde de sûreté.
const API_PROBE_MIN_INTERVAL_MS = 120000;
// Serveur(s) MCP pré-configurés au build : permet de livrer un binaire déjà
// branché sur un proxy MCP partagé (déploiement d'équipe) sans faire saisir la
// carte à chaque utilisateur. Deux clefs, exclusives (le build ÉCHOUE si les
// deux sont posées, `check_mcp_server_keys`) : `mcp_servers`, tableau, et le
// singulier historique `mcp_server`, objet unique ou tableau.
// Le délai s'y nomme `timeout_s`, suffixe d'unité de toutes les durées de
// `config.jsonc` (`mcp_default_timeout_s`, `stream_idle_timeout_s`…) et du champ
// homonyme de la carte : tout le domaine MCP est en secondes, la seule
// conversion vers les millisecondes vit dans `mcpRpcAttempt`, au contact de
// `setTimeout`. Absent → le défaut.
// Jeton : jamais en clair dans `config.jsonc`. L'entrée nomme une variable
// d'environnement (`authorization_token_env`), que le build résout en
// `authorization_token` et refuse si elle manque (`resolve_server_token_env`) —
// seul le build qui la définit embarque le secret, lisible par quiconque reçoit
// CE bundle-là.
const BUILD_MCP_SERVERS = (function () {
  const raw = BUILD_CONFIG.mcp_servers || BUILD_CONFIG.mcp_server;
  if (!raw) return [];
  return Array.isArray(raw) ? raw.filter(Boolean) : [raw];
})();
// Temps d'exécution max d'un js__eval dans la VM QuickJS-WASM (garde obligatoire
// du piège 25, avec la mémoire et le cap de sortie). Configurable comme fonction
// de la machine hôte ; la garde elle-même n'est pas désactivable (0 ou négatif
// retombe sur le défaut).
const JS_EVAL_TIMEOUT_MS = (typeof BUILD_CONFIG.js_eval_timeout_s === 'number' && BUILD_CONFIG.js_eval_timeout_s > 0) ? BUILD_CONFIG.js_eval_timeout_s * 1000 : 10000;
// Ordre d'assemblage du prompt par le backend : où il place les définitions
// d'outils par rapport au message système. Propriété MESURÉE du serveur, portée
// par chaque carte (`promptOrder`), dont voici le défaut — réglable au build
// pour qu'un déploiement interne arrive préconfiguré sur son backend.
//
// Contrairement à BUILD_API_URL/BUILD_API_MODEL, qui ne servent qu'à la
// MIGRATION d'une config plate historique, celui-ci est le défaut PERMANENT de
// tout serveur dont le champ n'est pas explicitement posé : un serveur ajouté à
// la main des mois après l'installation doit en hériter aussi, sinon le
// préréglage ne vaudrait que pour la première carte.
const PROMPT_ORDERS = ['tools-first', 'tools-last'];
const DEFAULT_PROMPT_ORDER =
  PROMPT_ORDERS.indexOf(String(BUILD_CONFIG.prompt_order || '')) >= 0
    ? String(BUILD_CONFIG.prompt_order) : 'tools-first';
// Plafond de taille d'une IMAGE jointe, appliqué avant resize/base64 (le cap
// texte/binary est MAX_INLINE_BYTES, utils.js). Dépend du modèle vision servi et
// de son num_ctx : une image trop lourde se paie en troncature silencieuse côté
// backend. Le LIBELLÉ du refus est dérivé de cette valeur, jamais écrit en dur.
const ATTACHMENT_IMAGE_MAX_BYTES = (typeof BUILD_CONFIG.attachment_image_max_bytes === 'number') ? BUILD_CONFIG.attachment_image_max_bytes : 10 * 1024 * 1024;
// Nombre max d'images par message. Même motif : c'est le modèle vision servi qui
// décide de la valeur tenable, pas MIAOU.
const ATTACHMENT_MAX_IMAGES = (typeof BUILD_CONFIG.attachment_max_images === 'number') ? BUILD_CONFIG.attachment_max_images : 4;
// Borne sur les tours de la boucle tool_calls (piège 3). Pendant non-agent de
// MAX_AGENT_TURNS ci-dessus, exposée pour la même raison.
const MAX_TURNS = (typeof BUILD_CONFIG.max_turns === 'number') ? BUILD_CONFIG.max_turns : 100;
// Borne sur les appels RIGOUREUSEMENT IDENTIQUES d'un même échange (piège 3) :
// au-delà, l'appel est refusé sans exécuter d'outil. Filet contre le modèle qui
// boucle, PAS une interdiction de re-sonder — un outil qui observe un état
// vivant (agent__status) se rappelle légitimement avec les mêmes arguments.
// D'où une valeur très au-dessus de tout sondage plausible, et très en dessous
// de MAX_TURNS pour couper la pathologie bien avant le plafond de tours.
const TOOL_REPEAT_MAX = (typeof BUILD_CONFIG.tool_repeat_max === 'number') ? BUILD_CONFIG.tool_repeat_max : 20;

const DEFAULT_SETTINGS = {
  url: '',
  key: '',
  model: '',
  systemPrompt: '',
  highlight: true,
  summaryInjectionMode: 'propose',   // 'auto' | 'propose' | 'never'
  theme: 'system',         // 'light' | 'dark' | 'system'
  palette: 'ambre',        // 'ambre' | 'encre' | 'foret' (axe orthogonal au thème, lot S-a)
  fonts: 'graphite',      // 'graphite' | 'atelier' | 'chaleur' (lot de fontes, lot S-b)
  showModelSelector: false, // sélecteur serveur/modèle dans le composer
  // Sélecteur de serveurs MCP dans le composer. Défaut TRUE (contrairement au
  // sélecteur de raisonnement) : il ne s'affiche de toute façon que si au moins
  // une carte MCP est activée (syncMcpSelectorUI), donc l'install neuve sans
  // serveur ne le voit jamais ; le montrer dès qu'un serveur existe évite
  // d'enfouir la fonctionnalité dans les réglages.
  showMcpSelector: true,
  // Filtre du contexte (context-filter.js) : cases à cocher dans l'inspecteur.
  // Aucune surface dans les Réglages, bascule par la palette seulement. La
  // sélection vit sur la conversation (`contextExcluded`) et dort mode éteint.
  contextFilter: false,
  showComposerHint: true,   // ligne des raccourcis sous la zone de saisie
  showConvModel: false,     // modèle à droite de l'horodatage dans la liste des conversations
  sidebarWidth: 264,       // largeur de la sidebar (px), redimensionnable 264 → 528
  colWidth: 0,             // largeur de la colonne centrale : index dans COL_WIDTH_STEPS (ui.js), 0 = la plus étroite
  intentTracing: true,      // demander au modèle de décrire ses appels d'outils en langage naturel
  toolSteps: true,          // lot AW — MIAOU nomme les étapes d'une suite d'appels (requête courte par tour, hors contexte)
  describeFiles: true, // description auto des fichiers de bibliothèque d'espace à l'ingestion (lot Cbis)
  // Manifeste COMPLET de la bibliothèque d'espace (une ligne par fichier, avec
  // description). Défaut false : la note courte annonce le nombre de fichiers
  // et renvoie à files__list, qui sert la même information à la demande.
  // Passer à true remplace cette note par le manifeste, AU MÊME ENDROIT — le
  // bloc Espace du message système. Les deux formes sont exclusives et
  // co-localisées.
  //
  // Le manifeste a d'abord vécu dans le préfixe ÉPHÉMÈRE, au motif que « sa
  // taille croît avec la bibliothèque et il redeviendrait un invalidant
  // récurrent du préfixe KV ». Le motif était faux : la taille d'un bloc ne le
  // rend pas invalidant, seule sa fréquence de changement le fait. Cette liste
  // ne bouge qu'à un geste explicite (déposer un fichier, en retirer un,
  // changer d'Espace), jamais d'un tour à l'autre — donc en système elle est
  // cachée une fois puis servie gratuitement, tandis qu'en éphémère elle
  // glissait derrière chaque nouveau message user et se repayait à CHAQUE
  // tour, d'autant plus cher qu'elle est grosse. C'est la faute symétrique du
  // piège 16, celle qui ne se voit pas.
  libraryManifestInContext: false,
  exportInteractive: true, // export HTML : inclure le <script> copier/télécharger sur les blocs de code (zéro-JS révisé, brief G)
  motion: 'system', // animations UI : 'normal' | 'reduced' | 'system' (brief N, ticker d'acks)
  pinSentMessage: true, // à l'envoi, la bulle user se place en haut de l'écran et la réponse s'écrit sans défilement
  mergeAssistantTurns: true, // les bulles assistant successives d'un même échange s'affichent comme une seule réponse
  wideTables: true, // laisser un grand tableau déborder (centré) de la colonne de lecture ; vaut aussi pour les exports HTML
  earlyTitle: BUILD_EARLY_TITLE, // titrer dès l'envoi, sans attendre la fin de l'échange (lot AA)
  // Retitrer en fin d'échange (niveau 3) même quand le titrage précoce a
  // abouti. Défaut EN DUR à true, sans clef config.jsonc : `early_title` en a
  // une parce qu'il arbitre la LATENCE DU PREMIER TOKEN (Ollama sérialise,
  // le titrage précoce fait attendre la génération) ; ce réglage-ci ne coûte
  // qu'un appel de fin d'échange, hors du chemin de latence perçue.
  retitleAfterReply: true, // (complément lot AA)
  didYouKnow: BUILD_DID_YOU_KNOW, // astuce d'aide sous l'écran d'accueil
};

// ── Réglages ────────────────────────────────────────────────────────────────

// Valeur EFFECTIVE du retitrage de fin d'échange, prédicat unique — lu par
// l'UI (case + comparaison dirty), par la persistance et par maybeEarlyTitle.
// Sans titrage précoce il n'y a rien à régénérer : le niveau 3 est le SEUL
// titrage, donc toujours armé quoi que porte le storage. Une valeur `false`
// laissée en base par un passage antérieur ne doit jamais transparaître ici —
// c'est aussi pourquoi SETTING_TOGGLES (settings.js) la remet à true à la bascule, plutôt que
// de la laisser dormir et ressurgir au ré-activage du précoce.
function effectiveRetitleAfterReply(s) {
  if (!s || !s.earlyTitle) return true;
  return s.retitleAfterReply !== false;
}

function loadSettingsRaw() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; }
  catch (e) { return {}; }
}

function loadSettings() {
  const s = Object.assign({}, DEFAULT_SETTINGS, loadSettingsRaw());
  // Défauts de build seulement si l'utilisateur n'a rien saisi.
  if (!s.url   && BUILD_API_URL)   s.url   = BUILD_API_URL;
  if (!s.model && BUILD_API_MODEL) s.model = BUILD_API_MODEL;
  return s;
}

function saveSettings(obj) {
  const next = Object.assign({}, loadSettingsRaw(), obj || {});
  writeLocalStorage(SETTINGS_KEY, JSON.stringify(next));
  // Broadcast post-commit (piège 24 ; setItem synchrone donc déjà durable) : les
  // pairs relisent+ré-appliquent les clés modifiées (thème, modèle, sélecteurs…).
  syncPost('settings-updated', { keys: Object.keys(obj || {}) });
  return next;
}

// ── Fenêtre de contexte (lot AF) ─────────────────────────────────────────────
// Chaîne de précédence, de la plus sûre à la plus théorique. Une MESURE n'est
// jamais écrasée par une saisie ; la saisie passe devant le maximum déclaré, ce
// qui corrige une passerelle qui coupe plus bas qu'elle ne le déclare.
//   served-now  : servie, lue sur `/api/ps` pendant cette session ;
//   configured  : `num_ctx` du Modelfile (Ollama applique cette valeur au
//                 chargement, avant `OLLAMA_CONTEXT_LENGTH` — mesuré) ;
//   served-last : servie, dernière mesure d'une session antérieure ;
//   user        : saisie pour ce modèle sur la carte du serveur ;
//   declared    : maximum déclaré par le serveur (`/models`, `/api/show`) ;
//   build       : `default_context_window` de config.jsonc.
// Rend {value, source, at} (`at` : date de la mesure, pour les deux `served-*`),
// ou {value: null, source: null, at: null} si rien n'est connu.
const MODEL_PROPS_SESSION_START = Date.now();

function resolveContextWindow(record, userOverride, buildDefault, sessionStart) {
  const r = record || {};
  const sv = r.served;
  const at = sv ? sv.at : null;
  if (sv && sv.value > 0 && at >= sessionStart) return { value: sv.value, source: 'served-now', at };
  if (r.contextConfigured > 0) return { value: r.contextConfigured, source: 'configured', at: null };
  if (sv && sv.value > 0) return { value: sv.value, source: 'served-last', at };
  if (userOverride > 0) return { value: userOverride, source: 'user', at: null };
  if (r.contextMax > 0) return { value: r.contextMax, source: 'declared', at: null };
  if (buildDefault > 0) return { value: buildDefault, source: 'build', at: null };
  return { value: null, source: null, at: null };
}

// Saisie de l'utilisateur pour (serveur, modèle), ou null.
function serverModelContextWindow(server, model) {
  const map = server && server.contextWindows;
  const v = map && model ? map[model] : null;
  return (typeof v === 'number' && Number.isInteger(v) && v > 0) ? v : null;
}

// Fenêtre d'un modèle sur un serveur (par défaut le serveur actif — c'est lui
// que sert `activeModel()`, un modèle d'un autre serveur basculant le serveur
// actif). Consommateurs : pilule, inspecteur, seuils de compaction, et le hint
// de la carte serveur.
function contextWindowInfo(model, server) {
  const srv = server || activeApiServer();
  return resolveContextWindow(modelPropsFor(srv, model), serverModelContextWindow(srv, model),
    BUILD_DEFAULT_CONTEXT_WINDOW, MODEL_PROPS_SESSION_START);
}

// Accesseur historique (brief B) : la valeur seule, null = inconnue.
function contextWindowFor(model) {
  return contextWindowInfo(model).value;
}

// ── Serveurs API (multi-backends) ────────────────────────────────────────────
// Remplace les champs plats url/key/model de miaou-settings. Tableau d'objets :
//   { id, name, url, key, model }
// `id` (pas `name`) est la clé d'identité : contrairement aux serveurs MCP, on
// veut pouvoir renommer une carte sans perdre la référence "actif" persistée
// séparément. Le token est stocké EN CLAIR, même posture non-prod assumée que pour MCP.
const API_SERVERS_KEY = 'miaou-api-servers';
const ACTIVE_API_SERVER_KEY = 'miaou-active-api-server';

function genApiServerId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'srv_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Transformation silencieuse : si aucun tableau de serveurs n'a jamais été
// écrit et qu'une config url/key/model plate SAISIE existe en localStorage,
// crée un unique serveur "Par défaut" et l'active. Ne s'exécute qu'une fois :
// la simple présence de la clé miaou-api-servers (même tableau vide, si tout a
// été supprimé depuis) la court-circuite pour toujours.
//
// Les réglages BRUTS, sans le filet de build de loadSettings() : les serveurs
// de config.jsonc arrivent par le seed (`seedBuildApiServersIfNeeded`), avec
// leur nom et leur jeton. Lus ici, le premier serait créé sous « Par défaut »
// sans jeton, et le seed l'écarterait ensuite comme déjà présent par son URL.
function migrateApiServersIfNeeded() {
  if (localStorage.getItem(API_SERVERS_KEY) !== null) return;
  const s = loadSettingsRaw();
  if (!s.url) { saveApiServersRaw([]); return; }
  const server = normalizeApiServer({ name: 'Par défaut', url: s.url, key: s.key, model: s.model });
  saveApiServersRaw([server]);
  writeLocalStorage(ACTIVE_API_SERVER_KEY, server.id);
}

function saveApiServersRaw(arr) {
  writeLocalStorage(API_SERVERS_KEY, JSON.stringify(Array.isArray(arr) ? arr : []));
  syncPost('settings-updated', { keys: ['api-servers'] });   // post-commit (piège 24)
  return arr;
}

// Sentinelle du seed des serveurs API de build : la liste des entrées de config
// DÉJÀ TRAITÉES (`[{ name, url }]`), même rôle que `miaou-mcp-seeded` (cf. son
// commentaire). Son ABSENCE sur une installation existante a un sens propre :
// la version qui l'introduit n'a jamais seedé, mais la migration des champs
// plats a déjà consommé la paire historique `api_url` (cf. `apiSeedPlan`).
const API_SEEDED_KEY = 'miaou-api-seeded';

// Ajoute au parc les serveurs API de config.jsonc pas encore traités. `fresh` :
// aucun tableau de serveurs n'existait avant ce chargement (installation
// neuve) — seul cas où le premier serveur seedé devient l'actif, et où la
// paire historique est insérée. Chez un utilisateur existant, le serveur actif
// n'est jamais touché, et une entrée dont l'URL a déjà une carte n'ajoute rien.
// `configured` en paramètre (BUILD_API_SERVERS au runtime) : les tests QuickJS
// n'ont pas de config de build.
function seedBuildApiServersIfNeeded(configured, fresh) {
  if (!Array.isArray(configured) || !configured.length) return;
  const rawSeeded = localStorage.getItem(API_SEEDED_KEY);
  let existing = [];
  try {
    const arr = JSON.parse(localStorage.getItem(API_SERVERS_KEY));
    if (Array.isArray(arr)) existing = arr;
  } catch (e) { existing = []; }
  const plan = apiSeedPlan(configured, existing, parseApiSeededSentinel(rawSeeded), fresh);
  // Écrite même sans insertion, et seulement si elle change (chaque lecture du
  // parc passe ici) — cf. seedBuildMcpServersIfNeeded.
  const nextSeeded = JSON.stringify(plan.seeded);
  if (nextSeeded !== rawSeeded) writeLocalStorage(API_SEEDED_KEY, nextSeeded);
  if (!plan.insert.length) return;
  const added = plan.insert.map(c => normalizeApiServer({
    name: c.name,
    url: c.url,
    model: c.model,
    key: c.authorization_token,
  }));
  saveApiServersRaw(existing.concat(added));   // post-commit + broadcast (piège 24)
  if (fresh && !getActiveApiServerId()) writeLocalStorage(ACTIVE_API_SERVER_KEY, added[0].id);
}

function loadApiServers() {
  const fresh = localStorage.getItem(API_SERVERS_KEY) === null;
  migrateApiServersIfNeeded();
  seedBuildApiServersIfNeeded(BUILD_API_SERVERS, fresh);
  try {
    const arr = JSON.parse(localStorage.getItem(API_SERVERS_KEY));
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function saveApiServers(arr) {
  return saveApiServersRaw(arr);
}

function normalizeApiServer(s) {
  const o = s || {};
  // `vision` : map { [nomModèle]: false } — flag MANUEL (brief A2). Seule la
  // valeur `false` est signifiante (« ce modèle sur ce serveur n'a pas la
  // vision » — mitigation du silent-failure Ollama, aucun 400 renvoyé).
  // Absence d'entrée = inconnu = on envoie les parts image (comportement par
  // défaut). Distinct du cache SESSION _visionRejected (api.js, réactif sur 400,
  // non persisté) : ici c'est un réglage utilisateur persisté. On ne conserve
  // que les entrées explicitement `false` (une entrée `true` équivaut à absente).
  const vision = {};
  if (o.vision && typeof o.vision === 'object') {
    for (const k in o.vision) { if (o.vision[k] === false) vision[k] = false; }
  }
  // `contextWindows` (lot AF) : map { [nomModèle]: tokens } — fenêtre SAISIE
  // par l'utilisateur pour ce modèle sur ce serveur. Seuls les entiers
  // strictement positifs sont gardés ; absence = pas de saisie.
  const contextWindows = {};
  if (o.contextWindows && typeof o.contextWindows === 'object') {
    for (const k in o.contextWindows) {
      const v = o.contextWindows[k];
      if (typeof v === 'number' && Number.isInteger(v) && v > 0) contextWindows[k] = v;
    }
  }
  return {
    id: o.id || genApiServerId(),
    name: String(o.name || '').trim(),
    url: String(o.url || '').trim(),
    key: o.key ? String(o.key) : '',
    model: String(o.model || '').trim(),
    // `disabled` (défaut false) : serveur mis de côté. Il n'est plus interrogé
    // pour peupler le sélecteur serveur/modèle du composer, et n'est plus
    // éligible comme repli d'`activeApiServer()`. Il reste sélectionnable
    // explicitement depuis sa carte (« Utiliser ce serveur ») — sinon on ne
    // pourrait plus le réactiver.
    disabled: o.disabled === true,
    vision,
    contextWindows,
    promptOrder: normalizePromptOrder(o.promptOrder),
    // Visibilité des modèles au composer et à la palette, à double mode :
    // `newHidden: false` (défaut) → `except` liste les MASQUÉS, tout nouveau
    // modèle arrive affiché ; `newHidden: true` → `except` liste les AFFICHÉS,
    // tout nouveau modèle arrive masqué. Lue par le seul `isModelShown`.
    modelVisibility: normalizeModelVisibility(o.modelVisibility),
    // Modèles saisis à la main, absents (ou pas encore présents) de la liste du
    // serveur. Entrée conservée même si la liste finit par les exposer : elle
    // reprend effet s'ils en sortent (`serverModelEntries`).
    handcraftedModels: normalizeModelNameList(o.handcraftedModels),
  };
}

// Pure : noms de modèles trimés, non vides, sans doublon, ordre conservé. Toute
// valeur qui n'est pas un tableau donne une liste vide.
function normalizeModelNameList(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const n = x.trim();
    if (n && out.indexOf(n) < 0) out.push(n);
  }
  return out;
}

function normalizeModelVisibility(v) {
  const o = (v && typeof v === 'object') ? v : {};
  return { newHidden: o.newHidden === true, except: normalizeModelNameList(o.except) };
}

// Pure : le modèle est-il masqué par l'utilisateur sur ce serveur ? Le modèle
// par défaut ne l'est jamais, quoi que disent les exceptions (un modèle masqué
// puis devenu le défaut garde son entrée, sans effet). Correspondance EXACTE
// des noms, jamais l'alias Ollama `:latest` : deux noms, deux lignes.
function modelHiddenByUser(server, model) {
  const m = String(model || '');
  if (!server || !m || m === server.model) return false;
  const vis = normalizeModelVisibility(server.modelVisibility);
  const listed = vis.except.indexOf(m) >= 0;
  return vis.newHidden ? !listed : listed;
}

// Prédicat UNIQUE de visibilité au composer et à la palette. `pinnedModel` est
// le modèle actif de la conversation ouverte, que l'appelant passe pour le seul
// serveur actif ('' pour les autres) : masqué ou non, il reste montré.
function isModelShown(server, model, pinnedModel) {
  const m = String(model || '');
  if (pinnedModel && m === pinnedModel) return true;
  return !modelHiddenByUser(server, m);
}

// Pure : modèle par défaut à poser sur un serveur qui n'en a pas, d'après sa
// liste fraîchement lue — le premier modèle montré au menu, à défaut le premier
// listé ; '' si le serveur a déjà un défaut ou si la liste est vide. Une fiche
// neuve s'enregistre sans défaut (il se choisit dans le catalogue, qui n'existe
// qu'une fois la fiche enregistrée), une entrée `api_servers` de config.jsonc
// peut n'en pas porter : sans ce choix, `activeApiConfig` retomberait sur le
// modèle des réglages, celui d'un AUTRE serveur, et le premier message
// partirait vers un modèle que ce serveur ne connaît pas.
function seedDefaultModel(server, listedIds) {
  if (!server || String(server.model || '').trim()) return '';
  const ids = (Array.isArray(listedIds) ? listedIds : []).filter(id => typeof id === 'string' && id);
  return ids.find(id => isModelShown(server, id, '')) || ids[0] || '';
}

// Pure : liste effective d'un serveur, `[{id, origin}]`.
//   'listed'      — exposé par le serveur (ordre du serveur) ; un modèle aussi
//                   ajouté à la main y est rangé : la liste l'emporte ;
//   'handcrafted' — ajouté à la main et absent de la liste (ordre d'ajout) ;
//   'absent'      — le défaut, ni listé ni ajouté à la main, rendu seulement
//                   quand la liste est connue.
// `listedIds` vaut null tant que la liste n'est pas chargée (ou en erreur) :
// seuls les modèles ajoutés à la main sortent alors, jamais d'« absent ».
function serverModelEntries(server, listedIds) {
  const s = server || {};
  const known = Array.isArray(listedIds);
  const listed = known ? listedIds : [];
  const out = [];
  const seen = new Set();
  for (const id of listed) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, origin: 'listed' });
  }
  for (const id of normalizeModelNameList(s.handcraftedModels)) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, origin: 'handcrafted' });
  }
  const def = String(s.model || '').trim();
  if (known && def && !seen.has(def)) out.push({ id: def, origin: 'absent' });
  return out;
}

// Pure : ordre du tableau de la fiche — le défaut, puis les affichés, puis les
// masqués ; l'ordre effectif dans chaque tranche. Le tableau montre l'état
// réel : pas d'exception pour le modèle actif.
function modelTableOrder(server, entries) {
  const def = String((server && server.model) || '');
  const head = [], shown = [], hidden = [];
  for (const e of (entries || [])) {
    if (def && e.id === def) head.push(e);
    else if (modelHiddenByUser(server, e.id)) hidden.push(e);
    else shown.push(e);
  }
  return head.concat(shown, hidden);
}

// Pure : ordre du menu du composer — le défaut en tête, puis l'ordre effectif ;
// masqués exclus (sauf `pinnedModel`, cf. `isModelShown`), et le défaut absent
// de la liste aussi : le menu ne propose que ce que le serveur connaît ou ce
// qu'on a ajouté à la main.
function modelMenuOrder(server, entries, pinnedModel) {
  const def = String((server && server.model) || '');
  const head = [], rest = [];
  for (const e of (entries || [])) {
    if (e.origin === 'absent') continue;
    if (!isModelShown(server, e.id, pinnedModel)) continue;
    if (def && e.id === def) head.push(e); else rest.push(e);
  }
  return head.concat(rest);
}

// Pure : correspondance du filtre de modèles, partagée par le composer et la
// palette. Chaque mot de la requête (insensible à la casse) doit se trouver dans
// le nom du modèle OU dans celui du serveur — « ollama qwen » trouve les qwen du
// serveur Ollama. Requête vide : tout correspond.
function modelFilterMatches(query, modelName, serverName) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const m = String(modelName || '').toLowerCase();
  const s = String(serverName || '').toLowerCase();
  return words.every(w => m.indexOf(w) >= 0 || s.indexOf(w) >= 0);
}

// Pure : ce que proposent le menu du composer ET la palette, par serveur, dans
// l'ordre de `modelMenuOrder`. Point de passage commun des deux listes : même
// prédicat de visibilité, même correspondance du filtre. `listsById` : liste de
// chaque serveur (null tant qu'elle n'est pas lue : ses modèles ajoutés à la
// main sont alors seuls proposés) ; le modèle actif de la conversation
// (`activeModelName`) reste proposé sur le seul serveur actif, même masqué.
// Rend `[{server, entries}]`, un groupe par serveur, même vide.
function modelMenuChoices(servers, listsById, activeServerId, activeModelName, query) {
  const lists = listsById || {};
  return (servers || []).map(s => {
    const listed = Object.prototype.hasOwnProperty.call(lists, s.id) ? lists[s.id] : null;
    const pin = s.id === activeServerId ? String(activeModelName || '') : '';
    const entries = modelMenuOrder(s, serverModelEntries(s, listed), pin)
      .filter(e => modelFilterMatches(query, e.id, s.name));
    return { server: s, entries };
  });
}

// ── Gestes du catalogue de modèles (fiche serveur) ─────────────────────────
// Purs : chacun rend les champs à écrire (`{handcraftedModels, modelVisibility}`
// ou `{modelVisibility}`), ou `{refusal}` quand le geste est refusé, ou null
// quand il n'y a rien à faire. L'appelant les applique à l'enregistrement FRAIS
// (`getApiServer`) sans await entre la lecture et l'écriture : le formulaire de
// la fiche est un second écrivain du même enregistrement.

// Bascule l'appartenance d'un modèle à la liste d'exceptions du mode courant :
// masquer un affiché, afficher un masqué. Sans effet sur le défaut, toujours
// visible.
function toggleModelVisibility(server, model) {
  const m = String(model || '').trim();
  const vis = normalizeModelVisibility(server && server.modelVisibility);
  if (!m || m === String((server && server.model) || '')) return null;
  const i = vis.except.indexOf(m);
  const except = i >= 0 ? vis.except.filter(x => x !== m) : vis.except.concat([m]);
  return { modelVisibility: { newHidden: vis.newHidden, except } };
}

// Ajout d'un modèle non listé. Refusé si le nom est déjà une ligne du tableau
// (listé ou déjà ajouté) ; un défaut « absent de la liste » peut en revanche
// être ajouté, c'est même la façon de le garder. En mode « tout masquer », le
// modèle est inscrit dans les exceptions : on ne l'ajoute pas pour le voir
// disparaître du menu. `listedIds` : liste du serveur, null si inconnue.
function addHandcraftedModel(server, name, listedIds) {
  const n = String(name || '').trim();
  if (!n) return null;
  const entries = serverModelEntries(server, listedIds);
  if (entries.some(e => e.id === n && e.origin !== 'absent')) {
    return { refusal: '« ' + n + ' » est déjà dans le tableau.' };
  }
  const handcraftedModels = normalizeModelNameList(server && server.handcraftedModels).concat([n]);
  const vis = normalizeModelVisibility(server && server.modelVisibility);
  let except = vis.except;
  if (vis.newHidden && except.indexOf(n) < 0) except = except.concat([n]);
  // En mode « tout afficher », une exception laissée par un ancien retrait ne
  // doit pas faire arriver masqué un modèle qu'on vient d'ajouter.
  if (!vis.newHidden) except = except.filter(x => x !== n);
  return { handcraftedModels, modelVisibility: { newHidden: vis.newHidden, except } };
}

// Flag vision manuel d'un modèle : `off` pose `false` (« Sans vision »),
// sinon retire l'entrée (retour à « inconnu = envoyer »), jamais de `true`.
function setModelVisionOff(server, model, off) {
  const m = String(model || '').trim();
  if (!m) return null;
  const vision = Object.assign({}, (server && server.vision) || {});
  if (off) vision[m] = false; else delete vision[m];
  return { vision };
}

// Fenêtre saisie pour un modèle, depuis le texte du champ : un entier
// strictement positif la pose, tout le reste (vide compris) la retire.
function setModelContextWindow(server, model, raw) {
  const m = String(model || '').trim();
  if (!m) return null;
  const contextWindows = Object.assign({}, (server && server.contextWindows) || {});
  const s = String(raw == null ? '' : raw).trim();
  const n = /^[0-9]+$/.test(s) ? parseInt(s, 10) : NaN;
  if (Number.isInteger(n) && n > 0) contextWindows[m] = n; else delete contextWindows[m];
  return { contextWindows };
}

// Retrait d'un modèle ajouté à la main : il quitte aussi la liste d'exceptions,
// pour ne laisser aucune trace qui reprendrait effet à un ajout ultérieur.
// Refusé sur le modèle par défaut, avec la marche à suivre.
function removeHandcraftedModel(server, name) {
  const n = String(name || '').trim();
  const list = normalizeModelNameList(server && server.handcraftedModels);
  if (!n || list.indexOf(n) < 0) return null;
  if (n === String((server && server.model) || '')) {
    return { refusal: 'C’est le modèle par défaut : cocher d’abord un autre modèle dans la colonne « Déf. », puis le retirer.' };
  }
  const vis = normalizeModelVisibility(server && server.modelVisibility);
  return {
    handcraftedModels: list.filter(x => x !== n),
    modelVisibility: { newHidden: vis.newHidden, except: vis.except.filter(x => x !== n) },
  };
}

// Où CE backend place-t-il les définitions d'outils dans le prompt qu'il
// assemble ? Propriété du serveur, MESURÉE, pas une préférence d'affichage :
// l'ordre d'assemblage est un détail d'implémentation serveur, et le protocole
// OpenAI n'en garantit rien (l'ordre des clés du corps JSON ne le dit pas non
// plus — cf. l'en-tête de `buildContextManifest`).
//
// Deux valeurs mesurées à ce jour, chacune par le protocole du § « deux ordres
// mesurés » de `docs/context-inspector.md` (invalider la SEULE fin du message
// système, tools inchangés, lire `cached_tokens`) :
//   - 'tools-first' : Ollama 0.34, mesuré le 2026-09-14 — DÉFAUT, donc les
//     serveurs déjà enregistrés ne changent pas de comportement.
//   - 'tools-last'  : vLLM (mistral-medium-3-5-0), mesuré le 2026-09-15.
//
// Le réglage est MANUEL et le restera : la détection automatique a été tentée
// puis écartée le 2026-09-15. Le seul témoin disponible était un header maison
// (`X-Endpoint-Type: vllm`), visible dans les devtools mais ABSENT
// d'`Access-Control-Expose-Headers` — donc `headers.get()` rend `null` depuis la
// page. Aucun header standard ne désigne un backend, et un reverse proxy
// masque `Server:`. Ne pas réintroduire un mode 'auto' sans un témoin
// réellement lisible en CORS : le piège est qu'il « marche » en test manuel.
//
// N'affecte QUE l'inspecteur de contexte (la position de l'entrée
// `tool_definitions` dans le manifeste). Rien de ce qui part à l'API n'en
// dépend — le corps JSON est identique dans les deux cas.
// Toute valeur inconnue retombe sur le défaut, y compris `undefined` (serveur
// enregistré avant ce champ) : même esprit que `vision`, où seules les entrées
// explicitement signifiantes sont conservées.
function normalizePromptOrder(v) {
  return PROMPT_ORDERS.indexOf(String(v || '')) >= 0 ? String(v) : DEFAULT_PROMPT_ORDER;
}

// Ordre d'assemblage du serveur ACTIF, pour les appelants qui composent le
// manifeste (main.js). Prédicat unique : ne pas relire `promptOrder` à la main
// ailleurs — un serveur absent ou un champ jamais écrit doit rendre le défaut,
// pas `undefined`, sinon `buildContextManifest` reçoit une valeur qu'il
// traiterait comme inconnue au lieu de la normaliser ici.
function activePromptOrder() {
  const s = activeApiServer();
  return normalizePromptOrder(s && s.promptOrder);
}

// Serveurs candidats à la découverte de modèles (sélecteur composer) : tous les
// serveurs non désactivés ayant une URL. Prédicat unique, à réutiliser partout
// plutôt que de réécrire un filtre `!s.disabled` local.
function listSelectableApiServers() {
  return loadApiServers().filter(s => !s.disabled && (s.url || '').trim());
}

// Vision d'un couple (serveur, modèle). Deux sources, dans cet ordre (lot AF) :
//   1. la capacité DÉCLARÉE par le serveur (`modelPropsFor`, tri-état) : quand
//      elle a tranché, elle fait foi dans les deux sens, flag manuel compris —
//      on ne force pas la vision contre une déclaration (décision du lot) ;
//   2. à défaut (inconnue), le flag MANUEL « Sans vision » de la fiche serveur.
// Pur : `declared` (true/false/null) et `manualOff` (booléen) en arguments.
// Rend {enabled, source} ; `source` ∈ 'declared' | 'manual' | 'unknown'.
// « enabled » = « envoyer les parts image », pas « vision confirmée » : l'état
// inconnu envoie, comme avant le lot (unknown = send anyway).
function resolveModelVision(declared, manualOff) {
  if (declared === true) return { enabled: true, source: 'declared' };
  if (declared === false) return { enabled: false, source: 'declared' };
  if (manualOff) return { enabled: false, source: 'manual' };
  return { enabled: true, source: 'unknown' };
}

function modelVisionState(server, model) {
  const m = String(model || '');
  const manualOff = !!(server && server.vision && server.vision[m] === false);
  return resolveModelVision(modelPropsFor(server, m).caps.vision, manualOff);
}

// Prédicat unique consommé par l'envoi (dispatchSend), la description de
// fichier et `files__read`. `false` déclenche la dégradation proactive.
function serverModelVisionEnabled(server, model) {
  return modelVisionState(server, model).enabled;
}

// Raisonnement DÉCLARÉ (true/false/null). Ne pilote que le sélecteur et l'envoi
// de `reasoning_effort` — jamais l'affichage du raisonnement, qui se détecte sur
// le delta (piège 14).
function modelThinkingDeclared(server, model) {
  return modelPropsFor(server, String(model || '')).caps.thinking;
}

// Insère ou remplace un serveur par `id` (clé d'identité). Retourne le tableau.
function upsertApiServer(server) {
  const next = normalizeApiServer(server);
  const arr = loadApiServers();
  const i = arr.findIndex(s => s.id === next.id);
  if (i >= 0) arr[i] = next; else arr.push(next);
  saveApiServers(arr);
  return arr;
}

function deleteApiServer(id) {
  const arr = loadApiServers().filter(s => s.id !== id);
  saveApiServers(arr);
  return arr;
}

function getApiServer(id) {
  return loadApiServers().find(s => s.id === id) || null;
}

function getActiveApiServerId() {
  return localStorage.getItem(ACTIVE_API_SERVER_KEY) || '';
}

function setActiveApiServerId(id) {
  writeLocalStorage(ACTIVE_API_SERVER_KEY, id || '');
  syncPost('settings-updated', { keys: ['active-api-server'] });   // post-commit (piège 24)
}

// Serveur PAR DÉFAUT (« Utiliser ce serveur ») : le point de départ des
// nouvelles conversations, et le repli de tout ce qui n'a pas de conversation.
// Une conversation commencée porte le sien (`targetForConv`, main.js).
// L'id persisté s'il pointe encore sur un serveur
// existant, sinon le premier du tableau (jamais d'état "configuré=true sans
// serveur" tant qu'au moins une carte existe), sinon null.
function defaultApiServer() {
  const servers = loadApiServers();
  if (!servers.length) return null;
  const byId = getApiServer(getActiveApiServerId());
  // Le repli ignore les serveurs désactivés ; un serveur désactivé EXPLICITEMENT
  // actif (via sa carte) reste actif — le flag exclut de la découverte et du
  // repli automatique, jamais d'un choix délibéré de l'utilisateur.
  return byId || servers.find(s => !s.disabled) || servers[0];
}

// Serveur en vigueur À L'ÉCRAN : celui de la conversation affichée, sinon le
// défaut. Toujours la moitié « serveur » de la paire dont `activeModel()` est la
// moitié « modèle » : les deux sortent du même résolveur, sans quoi un modèle
// partirait vers un serveur qui ne le connaît pas. Un travail qui survit à
// l'écran (génération, tâche de fond) ne lit pas ceci : il porte son serveur.
function activeApiServer() {
  return typeof activeTarget === 'function' ? activeTarget().server : defaultApiServer();
}

// Serveur d'un appel : l'enregistrement FRAIS du serveur capturé par
// l'appelant (clef ou URL corrigée entre-temps), l'objet capturé s'il a été
// supprimé depuis, le serveur de l'écran si l'appelant n'en a pas.
function serverForCall(server) {
  if (!server) return activeApiServer();
  return getApiServer(server.id) || server;
}

// Config url/key/model résolue pour les appels API (api.js). Seule source
// légitime depuis la migration — loadSettings().url/.key/.model restent en
// lecture pour la migration elle-même et comme filet historique (serveur sans
// modèle par défaut), jamais réécrits ailleurs. Le modèle DOIT venir d'ici et
// non de loadSettings() : sinon titrage/résumé (silentCompletion) enverraient
// le modèle legacy du serveur migré à l'endpoint du serveur actif.
function activeApiConfig() {
  return apiConfigOf(activeApiServer());
}

// Même résolution pour un serveur donné (`null` = aucun serveur configuré).
function apiConfigOf(s) {
  return {
    url: (s && s.url) || '',
    key: (s && s.key) || '',
    model: (s && s.model) || loadSettings().model || '',
  };
}

// ── Propriétés des modèles, persistées (lot AF) ───────────────────────────────
// Ce que le backend déclare de chaque modèle (records de `modelPropsFrom*`,
// api.js), gardé d'une session à l'autre par (serveur, modèle) :
//   { [serverId]: { url, models: { [modelId]: record } } }
// `url` date l'entrée : un serveur dont l'URL a changé repart de zéro (la clef
// n'y entre pas, elle ne change pas ce que le backend déclare). C'est un CACHE
// reconstructible : hors EXPORT_KEYS, et sans broadcast — un onglet voisin le
// relit à sa prochaine lecture, chaque écriture relisant le stockage juste avant
// d'écrire (lecture-modification-écriture synchrone).
const MODEL_PROPS_KEY = 'miaou-model-props';

// Mémo sur la chaîne brute : chaque ligne du catalogue et du menu de modèles
// lit ces propriétés, et la clé pèse ~100 Ko pour un agrégateur (centaines de
// modèles) — un JSON.parse par ligne rendait la frappe dans le filtre
// saccadée. Toute écriture, d'ici ou d'un autre onglet, change la chaîne et
// invalide d'elle-même. Les appelants ne mutent jamais le résultat
// (saveModelProps reçoit une copie construite par l'écrivain).
let _modelPropsRaw = null;
let _modelPropsParsed = {};

function loadModelProps() {
  const raw = localStorage.getItem(MODEL_PROPS_KEY);
  if (raw === _modelPropsRaw) return _modelPropsParsed;
  let m = null;
  try { m = JSON.parse(raw); } catch (e) { m = null; }
  _modelPropsRaw = raw;
  _modelPropsParsed = (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
  return _modelPropsParsed;
}

function saveModelProps(map) {
  writeLocalStorage(MODEL_PROPS_KEY, JSON.stringify(map || {}));
}

function _modelPropsUrl(url) { return String(url || '').trim(); }

// ── Conversations non lues, persistées ────────────────────────────────────────
// Le « non lu » des badges d'activité (docs/badges.md) : un tableau d'ids de
// conversations. Volatile jusqu'au 2026-09-27, persisté depuis pour survivre au
// reload et se propager aux onglets voisins — c'est un état de l'UTILISATEUR
// (« je n'ai pas encore regardé cette réponse »), pas de l'onglet qui l'a posé.
//
// Clé localStorage à part plutôt qu'un champ du record de conversation : le
// marquage tombe juste après le `persistGeneration` final, et l'effacement à
// chaque ouverture — un champ du record ferait de chacun un second écrivain de
// la conversation, et diffuserait un `conv-updated` qui réhydrate le fil chez
// le pair qui l'affiche. Hors EXPORT_KEYS : l'état de lecture n'est pas du
// contenu, et un import remplace les conversations dont il parle.
//
// Le miroir RAM (`_unreadConvs`, main.js) n'est jamais la source d'une
// écriture : chaque mutation relit le stockage juste avant d'écrire
// (lecture-modification-écriture synchrone), sans quoi deux onglets qui
// marquent chacun une conversation s'écraseraient.
const UNREAD_CONVS_KEY = 'miaou-unread';

// Pure : un tableau de chaînes non vides, sans doublon, quoi qu'on lui donne.
function normalizeUnreadConvIds(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const id of raw) {
    if (typeof id === 'string' && id && out.indexOf(id) === -1) out.push(id);
  }
  return out;
}

function loadUnreadConvIds() {
  try { return normalizeUnreadConvIds(JSON.parse(localStorage.getItem(UNREAD_CONVS_KEY))); }
  catch (e) { return []; }
}

// Écrit puis diffuse, post-commit (piège 24 (a)) ; le pair relit aussi sur
// l'événement `storage` (piège 24 (c), `storageEventDecision`).
function saveUnreadConvIds(ids) {
  if (writeLocalStorage(UNREAD_CONVS_KEY, JSON.stringify(normalizeUnreadConvIds(ids)))) {
    syncPost('unread-updated', {});
  }
}

// Vue de la bibliothèque de fichiers (tri, densité) : préférence de lecture
// globale, propre à l'onglet. Ni diffusée (aucun `syncPost`, et
// `storageEventDecision` ne la route pas : changer son tri ne réordonne pas
// la liste qu'un autre onglet est en train de lire), ni dans EXPORT_KEYS — ce
// n'est pas du contenu. Forme portée par le pur `normalizeLibraryView`
// (resources.js).
const LIBRARY_VIEW_KEY = 'miaou-library-view';

function loadLibraryView() {
  try { return normalizeLibraryView(JSON.parse(localStorage.getItem(LIBRARY_VIEW_KEY))); }
  catch (e) { return normalizeLibraryView(null); }
}

function saveLibraryView(view) {
  writeLocalStorage(LIBRARY_VIEW_KEY, JSON.stringify(normalizeLibraryView(view)));
}

// Pure : ne garde que les ids de conversations RACINE qui existent encore. Une
// conversation supprimée (ici ou ailleurs, onglet fermé entre-temps) laisserait
// sinon un id que rien n'efface, puisque seule son ouverture le fait.
function pruneUnreadConvIds(ids, convs) {
  const alive = new Set();
  for (const c of (convs || [])) {
    if (c && c.id != null && isRootConversation(c)) alive.add(c.id);
  }
  return normalizeUnreadConvIds(ids).filter(id => alive.has(id));
}

// Pure : record persisté d'un modèle, ou null si rien n'est connu (entrée
// absente, ou datée d'une autre URL). À défaut du nom exact, la forme complète
// d'Ollama : un modèle saisi `llama3` est listé `llama3:latest`, et c'est sous
// l'id listé que les lectures s'écrivent. Sans objet ailleurs (un id qui porte
// déjà une étiquette, ou un backend qui ne liste pas les deux formes).
function modelPropsEntry(map, serverId, url, modelId) {
  const srv = map && map[serverId];
  if (!srv || srv.url !== _modelPropsUrl(url) || !srv.models) return null;
  if (srv.models[modelId]) return srv.models[modelId];
  const full = ollamaFullModelName(modelId);
  return (full && full !== modelId && srv.models[full]) || null;
}

// Pure : superpose plusieurs records ({id: record}) aux modèles d'un serveur,
// sans élaguer (lectures natives d'Ollama, déjà alignées sur les ids listés).
function mergeManyModelProps(map, serverId, url, recordsById) {
  let out = map || {};
  for (const id of Object.keys(recordsById || {})) {
    out = mergeOneModelProps(out, serverId, url, id, recordsById[id]);
  }
  return out;
}

// Écrit des lectures natives. Relit le stockage juste avant d'écrire.
function recordModelProps(server, recordsById) {
  if (!server || !server.id) return;
  saveModelProps(mergeManyModelProps(loadModelProps(), server.id, server.url, recordsById));
}

// Pure : intègre une lecture réussie de la liste (`ids` : les modèles listés,
// `propsById` : leurs records, un id sans record ne déclarant rien). Chaque record lu est
// superposé au persisté (`mergeModelProps` : ce que la lecture sait remplace,
// une inconnue n'efface rien — le `/v1/models` d'Ollama, entièrement inconnu,
// laisse donc intact ce que `/api/show` avait appris). Les modèles absents de
// la liste sont oubliés : la liste fait foi de ce qui existe — sauf ceux de
// `sparedIds` (modèles ajoutés à la main), qui gardent leur record tel quel.
// `knownServerIds` (Set, optionnel) élague les serveurs supprimés depuis.
function mergeListedModelProps(map, serverId, url, ids, propsById, knownServerIds, sparedIds) {
  const out = {};
  for (const id of Object.keys(map || {})) {
    if (id === serverId) continue;
    if (knownServerIds && !knownServerIds.has(id)) continue;
    out[id] = map[id];
  }
  const u = _modelPropsUrl(url);
  const prev = (map && map[serverId] && map[serverId].url === u && map[serverId].models) || {};
  const models = {};
  const props = propsById || {};
  for (const modelId of (ids || [])) {
    models[modelId] = mergeModelProps(prev[modelId] || null, props[modelId] || null);
  }
  for (const modelId of (sparedIds || [])) {
    if (!Object.prototype.hasOwnProperty.call(models, modelId) && prev[modelId]) models[modelId] = prev[modelId];
  }
  out[serverId] = { url: u, models };
  return out;
}

// Pure : superpose un record à UN modèle déjà listé (lecture `/api/show`), sans
// toucher aux autres ni élaguer.
function mergeOneModelProps(map, serverId, url, modelId, record) {
  const u = _modelPropsUrl(url);
  const srv = (map && map[serverId] && map[serverId].url === u) ? map[serverId] : { url: u, models: {} };
  const models = Object.assign({}, srv.models || {});
  models[modelId] = mergeModelProps(models[modelId] || null, record);
  return Object.assign({}, map || {}, { [serverId]: { url: u, models } });
}

// Écrit une lecture réussie de la liste d'un serveur. Les modèles ajoutés à la
// main se relisent sur l'enregistrement FRAIS, pas sur `server` : l'appelant
// l'a capturé au lancement du fetch, et un ajout fait pendant la lecture serait
// sinon élagué à la réponse.
function recordListedModelProps(server, ids, propsById) {
  if (!server || !server.id) return;
  const servers = loadApiServers();
  const known = new Set(servers.map(s => s.id));
  const fresh = servers.find(s => s.id === server.id);
  const spared = normalizeModelNameList(fresh && fresh.handcraftedModels);
  saveModelProps(mergeListedModelProps(loadModelProps(), server.id, server.url, ids, propsById, known, spared));
}

// Propriétés connues d'un modèle sur un serveur. Toujours un record : un modèle
// dont on ne sait rien rend un record entièrement inconnu, jamais null.
function modelPropsFor(server, modelId) {
  const rec = server ? modelPropsEntry(loadModelProps(), server.id, server.url, modelId) : null;
  return rec ? mergeModelProps(null, rec) : modelPropsRecord();
}

// ── Serveurs MCP distants ─────────────────────────────────────────────────────
// Configuration des backends MCP délégués (brief de délégation MCP). Tableau d'objets :
//   { name, url, enabled, authorization_token?, timeout_s,
//     toolAllowlist?, toolDenylist? }
// `name` est le préfixe d'outil (unique, charset contraint, `miaou` interdit).
// Le token est stocké EN CLAIR (posture assumée non-prod) : tout ce que
// JS peut lire, un XSS le peut ; un chiffrement client a besoin d'une clef
// client, donc ne protège pas le secret. Le correctif prod est un proxy
// (token côté serveur), hors périmètre V2.
const MCP_SERVERS_KEY = 'miaou-mcp-servers';

// MCP_DEFAULT_TIMEOUT_S (défaut, éditable par serveur) est déclaré
// plus haut avec les autres bornes configurables.

// Sentinelle du seed de build : la liste des serveurs de config DÉJÀ TRAITÉS
// (`[{ name, url }]`, cf. `mcpSeedPlan`). Il lui faut sa propre clef : à la
// différence des serveurs API (où l'absence de `miaou-api-servers` prouve qu'on
// n'a jamais rien écrit), `miaou-mcp-servers` existe déjà chez tout utilisateur
// ayant ouvert le drawer MCP — elle ne dit donc rien du seed.
//
// Une liste d'identités et non un drapeau : chaque serveur de config est seedé
// UNE fois, à la première rencontre, même s'il arrive dans un build ultérieur
// à côté d'un serveur déjà livré. Un drapeau unique (la valeur `'1'` d'avant
// les serveurs multiples) ne mémorisait aucune identité, donc brûlait d'un coup
// le seed de tout serveur ajouté plus tard. Cette valeur héritée est lue comme
// une liste vide (`parseMcpSeededSentinel`) : un serveur de config sans carte
// équivalente est alors inséré, au prix assumé de faire revenir une fois une
// carte seedée sous l'ancien drapeau puis supprimée — les deux cas sont
// indiscernables, et le second serveur n'arriverait sinon jamais chez les
// installations existantes.
//
// Conséquence assumée : un serveur seedé puis supprimé par l'utilisateur reste
// supprimé, et une URL de proxy changée dans un build ultérieur ne se propage
// PAS aux installations existantes (le nom suffit à reconnaître l'entrée déjà
// traitée ; ce serait sinon une resynchronisation qui annulerait les
// suppressions).
const MCP_SEEDED_KEY = 'miaou-mcp-seeded';

function seedBuildMcpServersIfNeeded() {
  // Config vide → on ne touche à RIEN. Un build sans serveur n'a rien à
  // ajouter à la liste, et la réécrire n'apprendrait rien au build suivant.
  if (!BUILD_MCP_SERVERS.length) return;
  const rawSeeded = localStorage.getItem(MCP_SEEDED_KEY);
  let existing = [];
  try {
    const arr = JSON.parse(localStorage.getItem(MCP_SERVERS_KEY));
    if (Array.isArray(arr)) existing = arr;
  } catch (e) { existing = []; }
  const plan = mcpSeedPlan(BUILD_MCP_SERVERS, existing, parseMcpSeededSentinel(rawSeeded));
  // Écrite même sans insertion : une entrée de config dont la carte équivalente
  // existe déjà EST traitée — sinon supprimer cette carte la ferait revenir au
  // démarrage suivant. Réécrite seulement si elle change (chaque démarrage
  // passe ici).
  const nextSeeded = JSON.stringify(plan.seeded);
  if (nextSeeded !== rawSeeded) writeLocalStorage(MCP_SEEDED_KEY, nextSeeded);
  if (!plan.insert.length) return;
  const next = existing.concat(plan.insert.map(c => normalizeMcpServer({
    name: c.name,
    url: c.url,
    enabled: c.enabled,
    authorization_token: c.authorization_token,
    timeout_s: c.timeout_s,
    toolAllowlist: c.toolAllowlist,
    toolDenylist: c.toolDenylist,
  })));
  saveMcpServers(next);      // post-commit + broadcast (piège 24)
}

function loadMcpServers() {
  seedBuildMcpServersIfNeeded();
  try {
    const arr = JSON.parse(localStorage.getItem(MCP_SERVERS_KEY));
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function saveMcpServers(arr) {
  writeLocalStorage(MCP_SERVERS_KEY, JSON.stringify(Array.isArray(arr) ? arr : []));
  syncPost('settings-updated', { keys: ['mcp-servers'] });   // post-commit (piège 24)
  return arr;
}

// Normalise un serveur saisi : défauts de timeout/enabled, filtres en tableaux
// de noms nus. Ne valide PAS le nom (cf. validateMcpServerName, utils).
//
// Seul streamable-http est parlé : le transport HTTP+SSE historique, déprécié
// par la spec MCP, n'a jamais été implémenté et son champ `transport` a été
// retiré. Une carte ancienne qui le porte encore le perd ici, à sa prochaine
// écriture ; d'ici là il reste inerte, plus rien ne le lit.
function normalizeMcpServer(s) {
  const o = s || {};
  return {
    name: String(o.name || '').trim(),
    url: String(o.url || '').trim(),
    enabled: o.enabled !== false,
    authorization_token: o.authorization_token ? String(o.authorization_token) : '',
    // En SECONDES, et le nom le dit. Les millisecondes n'avaient aucun intérêt
    // ici (personne ne règle un timeout MCP à 1500 ms) et créaient le seul
    // endroit de l'application où deux unités se croisaient : `config.jsonc` en
    // secondes, la carte en ms.
    //
    // MIGRATION des cartes existantes, qui portent un `timeout` en ms : elle
    // vit ici plutôt que dans une passe de démarrage parce que `normalizeMcpServer`
    // est le passage obligé de toute lecture de carte — y compris à l'import
    // d'un `.zip` exporté avant ce changement, qu'aucune migration de boot ne
    // rattraperait. Pas de seuil heuristique (« > 1000 donc des ms ») : le NOM
    // du champ tranche, donc la conversion est exacte et ne peut pas se
    // déclencher sur une valeur légitime.
    timeout_s: mcpTimeoutSeconds(o) || MCP_DEFAULT_TIMEOUT_S,
    toolAllowlist: Array.isArray(o.toolAllowlist) ? o.toolAllowlist : [],
    toolDenylist: Array.isArray(o.toolDenylist) ? o.toolDenylist : [],
  };
}

// Insère ou remplace un serveur par `name` (clé d'identité). Retourne le tableau.
function upsertMcpServer(server) {
  const next = normalizeMcpServer(server);
  const arr = loadMcpServers();
  const i = arr.findIndex(s => s.name === next.name);
  if (i >= 0) arr[i] = next; else arr.push(next);
  saveMcpServers(arr);
  return arr;
}

function deleteMcpServer(name) {
  const arr = loadMcpServers().filter(s => s.name !== name);
  saveMcpServers(arr);
  return arr;
}

function getMcpServer(name) {
  return loadMcpServers().find(s => s.name === name) || null;
}

function listEnabledMcpServers() {
  return loadMcpServers().filter(s => s.enabled !== false && s.url);
}

// Approbations des skills servies par les serveurs MCP (cf. mcp-skills.js) :
// `{ <carte>: { <name>: { uri, manifest, title, description, approvedAt } } }`.
// Clé DÉDIÉE plutôt qu'un champ de la carte : la carte est réécrite en entier
// par son formulaire (`normalizeMcpServer` ne garde qu'une liste fermée de
// champs), qui deviendrait un second écrivain des approbations. Écrite par les
// seuls gestes de la fiche, la suppression et le renommage d'une carte, et le
// retrait d'une approbation dont le contenu n'a pas passé la vérification.
// Exportée avec les serveurs : une approbation est liée aux empreintes, la
// restaurer ailleurs n'approuve que le contenu exact déjà vu.
const MCP_SKILL_APPROVALS_KEY = 'miaou-mcp-skill-approvals';

function loadMcpSkillApprovals() {
  try {
    const o = JSON.parse(localStorage.getItem(MCP_SKILL_APPROVALS_KEY));
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch (e) { return {}; }
}

function saveMcpSkillApprovals(all) {
  writeLocalStorage(MCP_SKILL_APPROVALS_KEY, JSON.stringify(all && typeof all === 'object' ? all : {}));
  syncPost('settings-updated', { keys: ['mcp-skill-approvals'] });   // post-commit (piège 24)
  return all;
}

// Toute mutation relit la table FRAÎCHE juste avant d'écrire (rien entre les
// deux n'attend) : un autre onglet a pu approuver une autre skill entre-temps,
// et une écriture intégrale périmée ressusciterait ce qu'il a retiré.
function updateMcpSkillApprovals(fn) {
  return saveMcpSkillApprovals(fn(loadMcpSkillApprovals()));
}

// Clefs d'appairage des serveurs `local` (relecture croisée d'AY, A1) : URL de
// la carte → clef rendue par `miaou/local/pair`, posée en `Miaou-Local-Key` sur
// chaque requête vers cette URL (`mcpRpcAttempt`). Le proxy ne sert ses outils
// `local` qu'à un MIAOU appairé. HORS `EXPORT_KEYS` : un secret de ce
// navigateur, à refaire ailleurs (un code du terminal du proxy suffit). Relue à
// chaque requête, sans cache : un autre onglet peut appairer.
const MCP_LOCAL_KEYS_KEY = 'miaou-mcp-local-keys';

function loadLocalPairingKeys() {
  try {
    const o = JSON.parse(localStorage.getItem(MCP_LOCAL_KEYS_KEY));
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch (e) { return {}; }
}

function localPairingKeyFor(url) {
  if (typeof url !== 'string' || !url) return null;
  const k = loadLocalPairingKeys()[url];
  return typeof k === 'string' && k ? k : null;
}

function saveLocalPairingKey(url, key) {
  const all = loadLocalPairingKeys();
  all[url] = key;
  return writeLocalStorage(MCP_LOCAL_KEYS_KEY, JSON.stringify(all));
}

// Seconde relecture, n° 24 : une clef dont l'URL n'est plus celle d'aucune
// carte (carte supprimée, URL changée) est retirée — un secret qu'aucun geste
// n'utilise plus n'a pas à rester dans ce navigateur. Par URL et non par nom :
// deux cartes vers le même proxy partagent la clef, elle reste tant que l'une
// existe. Appelée après la suppression et l'enregistrement d'une carte.
function pruneLocalPairingKeys() {
  const all = loadLocalPairingKeys();
  const used = new Set(loadMcpServers().map(s => s.url));
  const gone = Object.keys(all).filter(url => !used.has(url));
  if (!gone.length) return true;
  gone.forEach(url => { delete all[url]; });
  return writeLocalStorage(MCP_LOCAL_KEYS_KEY, JSON.stringify(all));
}

// Défauts GLOBAUX de désactivation de serveurs MCP (sélecteur du composer,
// mcp-select.js) : liste de clés DÉSACTIVÉES, même forme que le champ
// `mcpDisabled` d'une conversation. Une conversation qui n'en porte pas encore
// suit cette liste (resolveMcpDisabled) — c'est le geste sur une conversation
// VIERGE qui l'écrit, pour ne pas figer un défaut dans un historique qui n'existe
// pas encore.
//
// PAS de cache mémoire, contrairement aux approbations : `mcpDisabledFor` et le
// sélecteur du composer (`pickComposerMcpKey`, `syncMcpSelectorUI`) relisent ce
// réglage à chaque appel, et la liste ne change qu'aux gestes. Un cache ferait un
// second porteur de la même donnée, à tenir en phase avec les onglets.
const MCP_DISABLED_DEFAULTS_KEY = 'miaou-mcp-disabled';

// Absent, illisible ou d'un type faux → `[]` (jamais d'exception : la clé est
// une donnée utilisateur, une valeur abîmée ne doit pas casser le démarrage).
function loadMcpDisabledDefaults() {
  try {
    return normalizeMcpDisabled(JSON.parse(localStorage.getItem(MCP_DISABLED_DEFAULTS_KEY)));
  } catch (e) { return []; }
}

function saveMcpDisabledDefaults(list) {
  const next = normalizeMcpDisabled(list);
  writeLocalStorage(MCP_DISABLED_DEFAULTS_KEY, JSON.stringify(next));
  syncPost('settings-updated', { keys: ['mcp-disabled-defaults'] });   // post-commit (piège 24)
  return next;
}

// ── Couche IDB conversations/résumés + cache RAM (lot U-1) ──────────────────
// localStorage saturait (~5-10 Mo) : `miaou-conversations` et `miaou-summaries`
// sont les deux seules clés qui grossissent sans borne. Elles vivent désormais
// dans la base IDB `miaou` (v4), aux côtés de `resources`/`skills`.
//
// L'API publique reste SYNCHRONE (~100 call-sites, dont le rendu, le chemin
// chaud du streaming et des handlers d'outils synchrones : propager `await`
// rouvrirait des fenêtres de réentrance dans du code qui n'en a pas). Elle est
// adossée à un cache RAM à deux étages ; seules les ÉCRITURES sont async.
//
// Étage 1 — métadonnées de TOUTES les conversations, permanent. Alimente tout
//   le rendu (renderConvList, palette, tri, spaceConvIds) : ces call-sites
//   restent synchrones et inchangés. Jamais `messages`.
// Étage 2 — `messages`, borné en LRU. Seules restent chaudes la conversation
//   affichée, les dernières ouvertes, et OBLIGATOIREMENT toute conversation
//   portant une génération en vol (piège 28 : `_activeGenerations` épingle ses
//   entrées, jamais évincées — sinon la génération perd ses messages sous les
//   pieds).
//
// Fenêtre assumée : entre la mutation du cache et `tx.oncomplete`, la RAM est
// en avance sur le disque ; un reload dans cet intervalle (quelques ms) perd la
// dernière écriture. C'est déjà le cas de facto pour les resources.

// Version du schéma de la base `miaou` — PARTAGÉE par les deux points
// d'ouverture (`openConvDB` ici, `openResourceDB` dans resources.js), puisque
// l'un ou l'autre peut ouvrir la base en premier. Une seule constante, jamais
// deux littéraux : `openResourceDB` était resté en `3` après le bump v4 du lot
// U-1, et demander une version INFÉRIEURE à celle de la base la fait rejeter
// (`VersionError`) — tout ce qui passe par lui (bibliothèque d'espace, skills
// système, pièces jointes) tombait en silence sur un historique déjà migré.
// Bumper le schéma = changer CE nombre, et ajouter le palier aux DEUX
// `onupgradeneeded`, qui doivent rester identiques.
const MIAOU_DB_VERSION = 7;
const CONV_MESSAGES_LRU_MAX = 12;

let _convDbPromise = null;

// Étage 1 : Map<id, meta> — meta = conversation SANS `messages`.
let _convMetaCache = new Map();
// Étage 2 : Map<id, messages> — ordre d'insertion = ordre LRU (Map le garantit).
let _convMessagesCache = new Map();
// Index des résumés, intégralement en RAM (taille bornée : une entrée courte
// par conversation, pas de contenu de messages).
let _summariesCache = {};
let _convCacheHydrated = false;

// ── Montée de version de la base par un autre onglet ───────────────────────
// Quand un onglet ouvre la base avec une version PLUS HAUTE (nouveau bundle
// déployé, onglet rechargé), chaque connexion ouverte ailleurs reçoit
// `versionchange` ; tant qu'une seule reste ouverte, l'ouverture du nouvel
// onglet est BLOQUÉE — sans erreur, sans délai : son `init()` attend
// l'hydratation et l'écran de démarrage ne se lève jamais. D'où la règle
// standard : fermer sa connexion sur `versionchange`, et le dire. Cet onglet
// tourne alors sur un code périmé face à une base qu'il ne sait plus lire ; il
// doit être rechargé, ce que le bandeau multi-onglets annonce (`_dbSuperseded`,
// prioritaire dans refreshTabBanner, multitab.js).
//
// Les DEUX points d'ouverture (openConvDB ici, openResourceDB dans
// resources.js) posent le handler : chacun tient sa propre connexion, et une
// seule oubliée suffit à bloquer. Le handler n'aide que les onglets chargés
// APRÈS son introduction (2026-09-25) : il doit être en place AVANT le prochain
// bump de MIAOU_DB_VERSION, pas livré avec lui.
let _dbSuperseded = false;
function releaseSupersededDb(db) {
  try { db.close(); } catch (e) { /* déjà fermée */ }
  _dbSuperseded = true;
  console.warn('[miaou] base IndexedDB mise à niveau par un autre onglet : connexion fermée, recharger cet onglet');
  if (typeof refreshTabBanner === 'function') refreshTabBanner();
}
// Côté onglet NEUF : un pair ancien (chargé avant le handler ci-dessus) tient
// encore sa connexion. L'ouverture reste en attente jusqu'à ce qu'il se ferme
// — rien d'autre à faire qu'en laisser la trace, l'écran de démarrage couvrant
// toute surface d'interface à ce moment-là.
function warnDbOpenBlocked() {
  console.warn('[miaou] ouverture de la base bloquée par un autre onglet MIAOU resté sur une version antérieure : le fermer ou le recharger');
}

function openConvDB() {
  if (_convDbPromise) return _convDbPromise;
  _convDbPromise = new Promise(function(resolve, reject) {
    // v4 (lot U) : ajout des stores `conversations` et `summaries`. v5 :
    // store `usage_stats` (statistiques de consommation, usage-stats.js). v6 (lot AZ-2) :
    // store `versions` (états remplacés des fichiers de bibliothèque). v7 (lot BC) :
    // store `branches` (suites de fil écartées, branches.js). Comme les
    // paliers précédents, `onupgradeneeded` est idempotent (contains-check par
    // store/index) → chaque palier ne touche que ce qui manque.
    const req = indexedDB.open('miaou', MIAOU_DB_VERSION);
    req.onupgradeneeded = function(e) {
      const db = e.target.result;
      const tx = e.target.transaction;
      if (!db.objectStoreNames.contains('resources')) {
        const store = db.createObjectStore('resources', { keyPath: 'id' });
        store.createIndex('by_conversation', 'conversationId', { unique: false });
        store.createIndex('by_space', 'spaceId', { unique: false });
      } else if (e.oldVersion < 3) {
        const store = tx.objectStore('resources');
        if (!store.indexNames.contains('by_space')) {
          store.createIndex('by_space', 'spaceId', { unique: false });
        }
      }
      if (!db.objectStoreNames.contains('skills')) {
        db.createObjectStore('skills', { keyPath: 'slug' });
      }
      if (!db.objectStoreNames.contains('conversations')) {
        const store = db.createObjectStore('conversations', { keyPath: 'id' });
        store.createIndex('by_space', 'spaceId', { unique: false });
      }
      if (!db.objectStoreNames.contains('summaries')) {
        db.createObjectStore('summaries', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('usage_stats')) {
        db.createObjectStore('usage_stats', { keyPath: ['day', 'serverId', 'model', 'purpose'] });
      }
      if (!db.objectStoreNames.contains('versions')) {
        const store = db.createObjectStore('versions', { keyPath: 'id' });
        store.createIndex('by_target', 'targetId', { unique: false });
        store.createIndex('by_space', 'spaceId', { unique: false });
      }
      if (!db.objectStoreNames.contains('branches')) {
        db.createObjectStore('branches', { keyPath: 'id' });
      }
    };
    req.onsuccess = function(e) {
      const db = e.target.result;
      db.onversionchange = function() { _convDbPromise = null; releaseSupersededDb(db); };
      resolve(db);
    };
    req.onblocked = warnDbOpenBlocked;
    req.onerror = function(e) {
      // Ne pas figer la promesse mémoïsée sur un échec (transitoire) : la
      // remettre à null pour qu'un appel ultérieur retente l'ouverture.
      _convDbPromise = null;
      reject(e.target.error);
    };
  });
  return _convDbPromise;
}

// Sépare une conversation en (métadonnées, messages). Pure, QuickJS-testable :
// c'est la forme de l'étage 1 qui porte l'invariant « jamais de messages en
// étage 1 ». Les champs listés sont exactement ceux que consomment
// listAllConversations, renderConvList, la palette, le tri et spaceConvIds.
function splitConvRecord(conv) {
  const meta = {};
  for (const k of Object.keys(conv)) {
    if (k === 'messages') continue;
    meta[k] = conv[k];
  }
  // Compte de messages porté par l'ÉTAGE 1, donc survivant à l'éviction de
  // l'étage 2. Il n'existe que pour rendre observable, sur une conversation
  // FROIDE, la différence entre « vide » et « pas chargée » — que
  // `loadConversation` confond par contrat (les deux rendent `messages: []`).
  // C'est cette confusion qui a permis d'écraser une conversation parente le
  // 2026-09-07 (cf. generationWouldTruncate, main.js).
  //
  // Nom préfixé `_` et retiré par `joinConvRecord` : il ne doit JAMAIS
  // ressortir dans un record rendu aux appelants, sous peine d'être réécrit tel
  // quel en base au saveConversation suivant et de devenir un second porteur
  // d'état, périmable indépendamment de ce qu'il compte.
  meta._messageCount = Array.isArray(conv.messages) ? conv.messages.length : 0;
  // Dernier modèle ayant répondu, pour la ligne de la sidebar (réglage
  // « modèle dans la liste des conversations »). Même statut que
  // `_messageCount` : dérivé des messages à chaque passage ici, donc jamais
  // périmé, et retiré par `joinConvRecord`. C'est ce qui le rend gratuit sur
  // une conversation FROIDE : l'hydratation lit les records complets avant de
  // les scinder, on le calcule au passage plutôt que de rouvrir IDB au rendu.
  const last = lastAnsweringModel(conv.messages);
  if (last) { meta._lastModel = last.model; meta._lastServer = last.server; }
  else { delete meta._lastModel; delete meta._lastServer; }
  return { meta: meta, messages: Array.isArray(conv.messages) ? conv.messages : [] };
}

// Modèle (et serveur, tel que nommé au moment de la génération) de la DERNIÈRE
// réponse assistant qui en porte un. Rend null si aucune — conversation vide,
// ou réponses antérieures à la persistance du modèle que le backfill n'a pas
// encore traitées. Pure.
function lastAnsweringModel(messages) {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.role === 'assistant' && typeof m.model === 'string' && m.model) {
      return { model: m.model, server: typeof m.server === 'string' ? m.server : '' };
    }
  }
  return null;
}

// Modèle à afficher sur la ligne d'une conversation : celui de la dernière
// réponse, sinon l'override enregistré sur la conversation (sans serveur
// connu), sinon rien. Prend la projection de `listAllConversations`. Pure.
function convDisplayModel(c) {
  if (!c) return null;
  if (c.lastModel) return { model: c.lastModel, server: c.lastServer || '' };
  if (c.model) return { model: c.model, server: '' };
  return null;
}

// Id du serveur d'une conversation, ou ''. `serverId` est écrit depuis que la
// conversation porte sa paire (serveur, modèle) ; avant, seul `model` l'était,
// et le serveur se déduit de la dernière réponse : même modèle, et un nom porté
// par UN seul serveur. Dans le doute, '' (le serveur par défaut).
function convServerIdOf(conv) {
  if (!conv) return '';
  if (conv.serverId) return conv.serverId;
  if (!conv.model) return '';
  const meta = _convMetaCache.get(conv.id) || {};
  const last = lastAnsweringModel(conv.messages) || { model: meta._lastModel, server: meta._lastServer };
  return inferServerId(conv.model, last, loadApiServers());
}

// Pure : cf. ci-dessus.
function inferServerId(model, last, servers) {
  if (!model || !last || last.model !== model || !last.server) return '';
  const named = (servers || []).filter(s => s.name === last.server);
  return named.length === 1 ? named[0].id : '';
}

// Compte de messages d'une conversation, CHAUDE OU FROIDE. Lit l'étage 1, seul
// étage permanent. Rend `null` — jamais 0 — pour une conversation inconnue :
// « je ne sais pas » et « elle est vide » ne doivent pas se confondre, c'est
// précisément la confusion qu'on répare ici.
function conversationMessageCount(id) {
  const meta = _convMetaCache.get(id);
  if (!meta) return null;
  return typeof meta._messageCount === 'number' ? meta._messageCount : null;
}

// Recompose une conversation complète depuis les deux étages. `messages` est
// toujours un tableau (jamais undefined) : les consommateurs le supposent.
function joinConvRecord(meta, messages) {
  const out = Object.assign({}, meta, { messages: Array.isArray(messages) ? messages : [] });
  delete out._messageCount;   // interne au cache, jamais réécrit en base (cf. splitConvRecord)
  delete out._lastModel;
  delete out._lastServer;
  return out;
}

// Éviction LRU de l'étage 2. Une conversation portant une génération en vol est
// épinglée (piège 28) : `isConvPinnedInCache` est le SEUL prédicat d'épinglage.
function isConvPinnedInCache(id) {
  // _activeGenerations vit dans main.js (Map<convId, gen>) ; référencé ici en
  // corps de fonction uniquement (un const ne franchit pas les frontières de
  // fichier dans le test runner).
  try { return _activeGenerations.has(id); }
  catch (e) { return false; }
}

function touchConvMessages(id, messages) {
  // Ré-insertion = passage en queue de Map → position LRU la plus récente.
  _convMessagesCache.delete(id);
  _convMessagesCache.set(id, messages);
  evictConvMessages();
}

function evictConvMessages() {
  if (_convMessagesCache.size <= CONV_MESSAGES_LRU_MAX) return;
  for (const id of Array.from(_convMessagesCache.keys())) {
    if (_convMessagesCache.size <= CONV_MESSAGES_LRU_MAX) break;
    if (id === currentConvIdSafe()) continue;   // conversation affichée : jamais évincée
    if (isConvPinnedInCache(id)) continue;      // génération en vol (piège 28)
    _convMessagesCache.delete(id);
  }
}

// `currentConvId` vit dans main.js ; lecture défensive (tests QuickJS, boot).
function currentConvIdSafe() {
  try { return currentConvId; } catch (e) { return null; }
}

// Réinitialise les deux étages et l'index des résumés. Point d'entrée unique
// pour les tests (QuickJS n'a pas IndexedDB : le cache EST la source de vérité
// observable, cf. project_extract_pure_helper_over_idb_stub — on ne stube pas
// IDB, on repart d'un cache vide). Marque le cache comme hydraté : en test, il
// n'y a rien à charger.
function resetConvCacheForTests() {
  _convMetaCache = new Map();
  _convMessagesCache = new Map();
  _summariesCache = {};
  _summariesInFlight = new Map();   // sinon une écriture en vol fuit d'un cas de test au suivant
  _convCacheHydrated = true;
}

// Hydratation au boot : étage 1 (métadonnées de TOUTES les conversations) +
// index des résumés. `init()` l'attend avant le premier rendu, sinon la sidebar
// s'affiche vide puis se remplit. Les `messages` ne sont PAS chargés ici.
async function hydrateConvCache() {
  const db = await openConvDB();
  const [convs, summaries] = await Promise.all([
    new Promise(function(resolve, reject) {
      const tx = db.transaction('conversations', 'readonly');
      const req = tx.objectStore('conversations').getAll();
      req.onsuccess = function(e) { resolve(e.target.result || []); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    }),
    new Promise(function(resolve, reject) {
      const tx = db.transaction('summaries', 'readonly');
      const req = tx.objectStore('summaries').getAll();
      req.onsuccess = function(e) { resolve(e.target.result || []); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    })
  ]);
  _convMetaCache = new Map();
  for (const rec of convs) {
    const split = splitConvRecord(rec);
    _convMetaCache.set(rec.id, split.meta);
  }
  _summariesCache = {};
  for (const e of summaries) _summariesCache[e.id] = e;
  _convCacheHydrated = true;
}

// Charge les `messages` d'une conversation en étage 2 (appelé par
// openConversation avant de projeter le thread).
//
// **Relit IDB même si la conversation est déjà chaude.** La version U-1 sortait
// immédiatement dans ce cas — « en RAM » y valait « à jour », ce qui n'est vrai
// que dans un onglet seul. Avec deux onglets sur la même conversation, le cache
// du second ne se rafraîchissait JAMAIS : ni au broadcast, ni en sortant et
// revenant sur la conversation (le seul chemin de relecture, `warmConversation`,
// court-circuitait). L'onglet restait sur son instantané jusqu'au reload. Avant
// U-1 le problème n'existait pas : `loadConversation` lisait localStorage,
// partagé entre onglets.
//
// Coût : un `get` IDB par ouverture de conversation, sur un chemin déjà async et
// déjà en attente des ressources (`Promise.all` dans `openConversation`).
//
// **Exception, impérative** : une conversation portant une génération en vol
// n'est jamais relue (piège 28). Son thread de travail est en AVANCE sur le
// storage — l'unique écriture d'un échange a lieu dans `onFinal` —, et
// écraser l'étage 2 avec les octets du disque lui retirerait le tour en cours
// sous les pieds. On rafraîchit seulement sa position LRU.
async function warmConversation(id) {
  if (isConvPinnedInCache(id)) {
    if (_convMessagesCache.has(id)) touchConvMessages(id, _convMessagesCache.get(id));
    return;
  }
  const db = await openConvDB();
  const rec = await new Promise(function(resolve, reject) {
    const tx = db.transaction('conversations', 'readonly');
    const req = tx.objectStore('conversations').get(id);
    req.onsuccess = function(e) { resolve(e.target.result || null); };
    tx.onerror = function(e) { reject(e.target.error); };
    tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
  });
  if (!rec) return;
  const split = splitConvRecord(rec);
  _convMetaCache.set(id, split.meta);
  touchConvMessages(id, split.messages);
}

// Lecture complète d'UNE conversation depuis IDB, hors cache. Utilisé par les
// consommateurs froids en masse (recherche U-3, backfill) qui ne doivent pas
// polluer l'étage 2 ni en dépendre.
async function readConversationFromDB(id) {
  const db = await openConvDB();
  return new Promise(function(resolve, reject) {
    const tx = db.transaction('conversations', 'readonly');
    const req = tx.objectStore('conversations').get(id);
    req.onsuccess = function(e) { resolve(e.target.result || null); };
    tx.onerror = function(e) { reject(e.target.error); };
    tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
  });
}

// Toutes les conversations COMPLÈTES depuis IDB (messages inclus), hors cache.
// Réservé aux consommateurs froids en masse : recherche plein-texte (U-3) et
// backfill de résumés. Ne jamais l'appeler dans un chemin de rendu.
async function readAllConversationsFromDB() {
  const db = await openConvDB();
  return new Promise(function(resolve, reject) {
    const tx = db.transaction('conversations', 'readonly');
    const req = tx.objectStore('conversations').getAll();
    req.onsuccess = function(e) { resolve(e.target.result || []); };
    tx.onerror = function(e) { reject(e.target.error); };
    tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
  });
}

// Table des conversations dont le CONTENU matche `query` (recherche plein-texte,
// U-3) : `Map` id → extrait du passage matché ({text, ranges, leading, trailing},
// cf. `convContentMatch`).
//
// C'était un `Set` d'ids jusqu'à l'ajout des extraits de recherche. Le passage au
// `Map` ne change RIEN pour les appelants qui ne veulent que l'appartenance : un
// `Map` répond `has()` comme un `Set`, et `searchConversations` (ui.js) garde son
// contrat mot pour mot. Le remplacer par une seconde passe qui aurait collecté
// les extraits à côté aurait donné deux parcours pouvant diverger — celui qui
// décide de l'affichage et celui qui l'explique.
// Le prédicat de recherche (`searchConversations`, ui.js) reste synchrone pour
// le titre et le résumé ; le scan de contenu, lui, a perdu sa source synchrone
// avec le passage à IDB (une conversation froide n'a pas ses `messages` en RAM).
// Il est donc PRÉCALCULÉ ici, en async, et le résultat — un simple `Set` d'ids —
// est passé au prédicat qui redevient une consultation O(1).
//
// Option (a) du brief U : relecture IDB complète par frappe débouncée, pas
// d'index RAM entretenu. Mesuré avant de trancher : ~14 ms pour 100
// conversations / 3,8 Mo, ~70 ms pour 500 / 20 Mo en régime chaud, derrière un
// debounce de 150 ms. Un index RAM garderait tout le texte en mémoire en
// permanence — exactement ce que l'étage 2 du cache évite — pour gagner des
// millisecondes invisibles. Ne pas le construire par anticipation.
//
// Sous le seuil de longueur (CONTENT_SCAN_MIN_CHARS), aucune lecture n'est faite
// du tout : on rend un Set vide sans toucher à la base.
async function collectContentSearchHits(query) {
  const q = (query || '').trim().toLowerCase();
  const hits = new Map();
  // Seuil mesuré sur le plus long TERME, pas sur la requête brute : les
  // guillemets comptent des caractères qui ne sont pas cherchés, et `"ab"` (4
  // caractères) déclencherait sinon un scan pour un motif de 2 — exactement le
  // bruit que le seuil existe pour éviter.
  const longest = excerptKeywords(q).reduce((n, t) => Math.max(n, t.length), 0);
  if (longest < CONTENT_SCAN_MIN_CHARS) return hits;
  for (const conv of await readAllConversationsFromDB()) {
    const ex = convContentMatch(conv, q);
    if (ex) hits.set(conv.id, ex);
  }
  return hits;
}

// Écriture d'UNE conversation. Le cache est muté SYNCHRONEMENT (source de
// vérité pour les lecteurs synchrones) puis le `put` est planifié. Le broadcast
// part sur `tx.oncomplete` — POST-COMMIT, jamais `req.onsuccess` (piège 24) :
// un pair qui relit le store sur onsuccess verrait l'ancien état.
// `mutateBranches` (lot BC) : suites écartées écrites dans la MÊME transaction que
// le fil (putBranchesInTx, branches.js).
function persistConversation(conv, mutateBranches) {
  const split = splitConvRecord(conv);
  _convMetaCache.set(conv.id, split.meta);
  touchConvMessages(conv.id, split.messages);
  const spaceId = conv.spaceId || DEFAULT_SPACE_ID;
  openConvDB().then(function(db) {
    const tx = db.transaction(mutateBranches ? ['conversations', 'branches'] : 'conversations', 'readwrite');
    tx.objectStore('conversations').put(conv);
    if (mutateBranches) putBranchesInTx(tx, conv.id, mutateBranches);
    tx.oncomplete = function() {
      syncPost('conv-updated', { convId: conv.id, spaceId: spaceId });
    };
    tx.onabort = function() { noteStorageWriteFailure('conversation', conv.id, tx.error); };
  }).catch(function(err) { noteStorageWriteFailure('conversation', conv.id, err); });
}

// Écriture d'un record complet SANS le mettre au chaud. Même transaction et
// même broadcast post-commit que `persistConversation`, mais le cache d'étage 2
// n'est pas touché : la conversation reste froide si elle l'était.
//
// Réservé aux écritures en masse d'un consommateur froid — aujourd'hui le seul
// est `backfillMessageModels`, qui relit TOUTES les conversations en IDB et
// réécrit celles dont les réponses assistant n'ont pas de `model` (il y en a de
// vieilles dans un historique réel). Passer par `persistConversation` y laissait
// l'étage 2 rempli de 12 conversations arbitraires — les dernières backfillées,
// que personne n'a demandées — au lieu de le laisser disponible pour ce que
// l'utilisateur ouvre vraiment. Borné et sans corruption, mais sans objet.
//
// Les métadonnées, elles, sont bien rafraîchies : elles alimentent le rendu, et
// l'étage 1 porte TOUTES les conversations de toute façon.
function persistConversationCold(conv) {
  const split = splitConvRecord(conv);
  _convMetaCache.set(conv.id, split.meta);
  const spaceId = conv.spaceId || DEFAULT_SPACE_ID;
  openConvDB().then(function(db) {
    const tx = db.transaction('conversations', 'readwrite');
    tx.objectStore('conversations').put(conv);
    tx.oncomplete = function() {
      syncPost('conv-updated', { convId: conv.id, spaceId: spaceId });
    };
    tx.onabort = function() { noteStorageWriteFailure('conversation', conv.id, tx.error); };
  }).catch(function(err) { noteStorageWriteFailure('conversation', conv.id, err); });
}

function removeConversationRecord(id, spaceId) {
  _convMetaCache.delete(id);
  _convMessagesCache.delete(id);
  openConvDB().then(function(db) {
    const tx = db.transaction(['conversations', 'branches'], 'readwrite');
    tx.objectStore('conversations').delete(id);
    tx.objectStore('branches').delete(id);
    tx.oncomplete = function() {
      syncPost('conv-deleted', { convId: id, spaceId: spaceId });
      noteStorageSpaceFreed();
    };
    tx.onabort = function() { noteStorageWriteFailure('conversation', id, tx.error); };
  }).catch(function(err) { noteStorageWriteFailure('conversation', id, err); });
}

// Recharge depuis IDB ce qu'un AUTRE onglet vient d'écrire.
//
// Le piège 24 dit « relire APRÈS l'await ». Depuis U-1, ça ne suffit plus : la
// relecture passe par un cache RAM **par onglet**, que le broadcast n'invalide
// pas. Utilisé par le récepteur de synchro pour les conversations NON affichées
// (branche `render-list`) : leurs métadonnées — titre, updatedAt, épinglage —
// alimentent la sidebar et vivent dans le cache d'étage 1. La conversation
// affichée, elle, passe par `openConversation`/`warmConversation`.
//
// Il **relit**, il ne se contente pas de vider : un simple `delete` rendrait
// `messages: []` sur une conversation chaude (contrat U-1). Une conversation
// absente d'IDB (supprimée par le pair) est retirée des deux étages.
async function refreshConversationFromDB(id) {
  const rec = await readConversationFromDB(id);
  if (!rec) {
    _convMetaCache.delete(id);
    _convMessagesCache.delete(id);
    return null;
  }
  const split = splitConvRecord(rec);
  _convMetaCache.set(id, split.meta);
  // Étage 2 seulement si la conversation y était déjà : re-hydrater une
  // conversation froide la réchaufferait sans que personne l'ait demandé.
  if (_convMessagesCache.has(id)) touchConvMessages(id, split.messages);
  return rec;
}

// Recharge l'index des résumés depuis IDB. Même raison que
// `refreshConversationFromDB` : le cache est par onglet, et les résumés
// n'émettent aucun broadcast propre (lot J). L'index est petit et intégralement
// en RAM, donc on le relit en entier — pas de granularité par entrée à gérer.
// Appelé en arrière-plan par le récepteur de synchro, jamais dans un chemin
// d'envoi (cf. applySyncDecision, multitab.js).
async function refreshSummariesFromDB() {
  // Attendre les écritures locales en vol AVANT de lire, puis FUSIONNER plutôt
  // qu'écraser (cf. _summariesInFlight / mergeSummaryIndex) : les deux
  // ensemble ferment la fenêtre où un résumé fraîchement calculé disparaissait
  // du cache parce qu'un `conv-updated` d'un pair avait déclenché la relecture
  // entre la mutation du cache et le commit IDB.
  await awaitPendingSummaryWrites();
  const entries = await readAllSummariesFromDB();
  _summariesCache = mergeSummaryIndex(_summariesCache, entries);
}

// Tous les records du store `summaries`, hors cache. Deux appelants : la
// relecture de synchro ci-dessus et l'export complet (U-4), qui doit écrire ce
// qui est EN BASE et non l'index RAM de cet onglet.
async function readAllSummariesFromDB() {
  const db = await openConvDB();
  return new Promise(function(resolve, reject) {
    const tx = db.transaction('summaries', 'readonly');
    const req = tx.objectStore('summaries').getAll();
    req.onsuccess = function(e) { resolve(e.target.result || []); };
    tx.onerror = function(e) { reject(e.target.error); };
    tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
  });
}

// ── Statistiques de consommation (store `usage_stats`) ─────────────────────
// Incrément d'un record d'agrégat (purs dans usage-stats.js). Le `get` et le
// `put` vivent dans UNE SEULE transaction `readwrite` : c'est ce qui sérialise
// deux onglets qui génèrent en même temps — en localStorage, la
// lecture-modification-écriture de l'un écraserait l'incrément de l'autre.
//
// Pas d'ack ni de trace dans le fil non plus : c'est une télémétrie locale de
// l'application, pas une écriture de contenu à l'initiative du modèle.
//
// Ne rejette JAMAIS (résout `true`/`false`) : l'appelant ne l'attend pas, et une
// statistique ratée ne doit pas faire échouer une génération. Un quota plein
// pose l'état « stockage plein » comme toute autre écriture (`onabort`).
function recordModelUsage(key, delta, serverName) {
  if (typeof indexedDB === 'undefined') return Promise.resolve(false);
  const k = usageStatsKey(key);
  const label = k.join(' / ');
  return openConvDB().then(function(db) {
    return new Promise(function(resolve) {
      const tx = db.transaction('usage_stats', 'readwrite');
      const store = tx.objectStore('usage_stats');
      const req = store.get(k);
      req.onsuccess = function() {
        store.put(mergeUsageStatsRecord(req.result, delta, key, serverName));
      };
      // Diffusé APRÈS le commit (piège 24 (a)) : un pair qui relirait avant
      // verrait l'état d'avant. Un message par appel au modèle ; le récepteur
      // regroupe ses relectures (scheduleUsageStatsRefresh).
      tx.oncomplete = function() { syncPost('usage-updated', {}); resolve(true); };
      tx.onabort = function() {
        noteStorageWriteFailure('statistique d\'usage', label, tx.error);
        resolve(false);
      };
    });
  }).catch(function(err) {
    noteStorageWriteFailure('statistique d\'usage', label, err);
    return false;
  });
}

// Tous les records du store `usage_stats` (vue, export, rapport de stockage).
// Le volume reste petit : une entrée par (jour, serveur, modèle, nature).
async function readAllUsageStats() {
  const db = await openConvDB();
  return new Promise(function(resolve, reject) {
    const tx = db.transaction('usage_stats', 'readonly');
    const req = tx.objectStore('usage_stats').getAll();
    req.onsuccess = function(e) { resolve(e.target.result || []); };
    tx.onerror = function(e) { reject(e.target.error); };
    tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
  });
}

// Réinsertion en masse des conversations et résumés d'un import (U-4). Les deux
// stores sont écrits dans UNE SEULE transaction, comme la migration U-2 et pour
// la même raison : c'est ce qui rend un état partiellement importé inatteignable
// par interruption (onglet fermé pendant → transaction avortée, rien d'écrit).
// L'appelant a vidé les stores juste avant ; il recharge la page juste après, ce
// qui réhydrate le cache RAM — aucune mutation de cache ici, elle serait
// aussitôt jetée. Pas de broadcast non plus : `applyImportedData` émet un
// `full-reload` unique pour les pairs, plutôt qu'une grêle de `conv-updated`.
// La promesse est ATTENDUE par l'appelant (au contraire des écritures
// fire-and-forget du reste du fichier) : un échec doit empêcher le reload de
// masquer un import à moitié fait.
async function replaceConvRecordsFromImport(conversations, summaries) {
  const db = await openConvDB();
  return new Promise(function(resolve, reject) {
    const tx = db.transaction(['conversations', 'summaries'], 'readwrite');
    const convStore = tx.objectStore('conversations');
    const sumStore = tx.objectStore('summaries');
    for (const rec of (conversations || [])) convStore.put(rec);
    for (const rec of (summaries || [])) sumStore.put(rec);
    tx.oncomplete = function() { resolve({ conversations: (conversations || []).length, summaries: (summaries || []).length }); };
    tx.onerror = function(e) { reject(e.target.error); };
    tx.onabort = function() {
      noteStorageWriteFailure('import', 'conversations+résumés', tx.error);
      reject(tx.error || new Error('transaction avortée'));
    };
  });
}

// Réinsertion des statistiques d'usage d'un import, dans une transaction.
// L'appelant a vidé le store juste avant (remplacement intégral, même vers
// rien) ; comme pour les conversations, la promesse est ATTENDUE, un échec ne
// doit pas être masqué par le reload qui suit.
async function replaceUsageStatsFromImport(records) {
  const db = await openConvDB();
  return new Promise(function(resolve, reject) {
    const tx = db.transaction('usage_stats', 'readwrite');
    const store = tx.objectStore('usage_stats');
    for (const rec of (records || [])) store.put(rec);
    tx.oncomplete = function() { resolve((records || []).length); };
    tx.onerror = function(e) { reject(e.target.error); };
    tx.onabort = function() {
      noteStorageWriteFailure('import', 'statistiques d\'usage', tx.error);
      reject(tx.error || new Error('transaction avortée'));
    };
  });
}

// Écritures de résumé dont la transaction IDB n'a pas encore commité. Le cache
// RAM est muté immédiatement (synchrone) mais le `put` part dans un `.then()` :
// entre les deux, `refreshSummariesFromDB` pouvait lire un IDB qui ne portait
// pas encore l'entrée, puis écraser le cache avec ce snapshot — le résumé
// fraîchement calculé disparaissait, et la conversation redevenait candidate au
// backfill (« pas enregistré, refait au reload »).
//
// C'est le piège 24 pris par l'autre bout : la doctrine y couvre « broadcast
// APRÈS commit », le trou ici était une RELECTURE sans commit. Les résumés
// n'émettant aucun broadcast propre (choix du lot J : état invisible), rien ne
// recollait après coup. Ce registre rend la fenêtre observable ; la fusion de
// `mergeSummaryIndex` la referme même si une écriture arrive pendant la lecture.
let _summariesInFlight = new Map();

function trackSummaryWrite(id, promise) {
  const done = promise.catch(function() {}).then(function() {
    if (_summariesInFlight.get(id) === done) _summariesInFlight.delete(id);
  });
  _summariesInFlight.set(id, done);
  return done;
}

// Rend la promesse du COMMIT (`tx.oncomplete`), pas celle du `put`. Rejet sur
// `abort` et non `error` (cf. noteStorageWriteFailure) : sur un échec au commit,
// `error` ne vient jamais, et la promesse que `refreshSummariesFromDB` attend
// restait pendante pour toujours. Les
// appelants restent libres de l'ignorer — l'écriture demeure fire-and-forget du
// point de vue de l'UI (l'échec aboutit à noteStorageWriteFailure) ; seul
// `refreshSummariesFromDB` l'attend, pour ne pas lire par-dessus.
function persistSummaryRecord(entry) {
  _summariesCache[entry.id] = entry;
  return trackSummaryWrite(entry.id, openConvDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('summaries', 'readwrite');
      tx.objectStore('summaries').put(entry);
      tx.oncomplete = function() { resolve(); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };   // tracé par le .catch
    });
  }).catch(function(err) { noteStorageWriteFailure('résumé', entry.id, err); }));
}

// Symétrique : une suppression en vol doit être attendue elle aussi, sinon la
// fusion ressusciterait l'entrée depuis le snapshot IDB pré-suppression.
function removeSummaryRecord(id) {
  delete _summariesCache[id];
  return trackSummaryWrite(id, openConvDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('summaries', 'readwrite');
      tx.objectStore('summaries').delete(id);
      tx.oncomplete = function() { resolve(); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };   // tracé par le .catch
    });
  }).catch(function(err) { noteStorageWriteFailure('résumé', id, err); }));
}

// Attend les écritures de résumé en vol. Le set est relu APRÈS l'attente et
// l'attente rejouée tant qu'il en reste : une écriture peut en déclencher une
// autre, et se contenter d'un instantané laisserait la dernière hors du filet.
// Borné par `rounds` — un flux d'écritures continu ne doit pas retarder
// indéfiniment la relecture, qui n'est de toute façon qu'un rafraîchissement.
async function awaitPendingSummaryWrites(rounds) {
  let left = rounds == null ? 3 : rounds;
  while (_summariesInFlight.size && left-- > 0) {
    await Promise.all(Array.from(_summariesInFlight.values()));
  }
}

// Fusion d'un snapshot IDB dans l'index en mémoire. PURE et QuickJS-testable :
// c'est elle qui porte l'invariant, la coquille async ne fait que lui fournir
// les entrées lues (cf. project_extract_pure_helper_over_idb_stub).
//
// Le snapshot fait autorité sur ce qu'il contient — c'est le point de la
// relecture : capter ce qu'un pair a écrit. Mais il ne fait PAS autorité sur ce
// qu'il ne contient pas : une entrée locale absente du snapshot est une écriture
// plus récente que la lecture, pas une suppression par un pair. La version
// précédente repartait d'un objet vide et perdait donc exactement ces entrées-là.
//
// Corollaire assumé : une suppression faite par un PAIR n'est plus propagée par
// cette relecture (l'entrée locale survit). C'est le bon compromis — la
// suppression d'une conversation émet `conv-deleted`, qui passe par
// `deleteSummaryEntry` chez le récepteur, et `pruneOrphanSummariesOnInit`
// rattrape au démarrage. Perdre un résumé fraîchement calculé, à l'inverse,
// n'avait aucun filet.
function mergeSummaryIndex(local, snapshot) {
  const out = Object.assign({}, local || {});
  for (const e of (snapshot || [])) {
    if (e && e.id != null) out[e.id] = e;
  }
  return out;
}

// ── Échecs d'écriture et état « stockage plein » (lot AG) ───────────────────
// Les écritures sont fire-and-forget : personne n'attend la promesse. Point
// UNIQUE où aboutit l'échec de toute écriture IndexedDB — conversations,
// résumés, ressources, skills, migration et import compris. Il trace en
// console, et sur un dépassement de quota (`classifyStorageError`, utils.js)
// pose l'état de session « stockage plein ». La décision U-1 (« pas de surface
// d'erreur dédiée ») est levée par le lot AG : le quota est désormais porté par
// l'expression du chat, et son front par un toast.
//
// Écouté sur `abort` et non `error` : un échec au COMMIT (quota dépassé,
// typiquement) avorte la transaction sans émettre `error`, et une requête en
// erreur non rattrapée l'avorte aussi — `abort` couvre donc les deux, là où
// `error` laissait le quota sans la moindre trace, console comprise. Les sites
// qui rendent une promesse appellent ce point DANS `onabort`, indépendamment de
// leur `reject` : `putResource` résout sur `req.onsuccess`, et son rejet au
// commit n'atteint plus personne.
function noteStorageWriteFailure(kind, id, err) {
  console.error('[miaou] échec d\'écriture ' + kind + ' ' + id, err);
  if (classifyStorageError(err) === 'quota') setStorageFull(true, true);
}

// État de SESSION, jamais persisté : un onglet ouvert après coup ne le connaît
// qu'à sa première écriture en échec (limite assumée, décision D4 du lot AG).
// Pas de levée sur écriture réussie : au bord du quota, une petite écriture de
// méta passe juste avant qu'un gros message échoue, et l'état alternerait à
// chaque tour. Seule une suppression le lève (`noteStorageSpaceFreed`).
let _storageFull = false;

function isStorageFull() { return _storageFull; }

// Seul écrivain de `_storageFull`. Rend le FRONT (`'set'`, `'cleared'`) ou
// `null` si l'état ne change pas : c'est le front, et lui seul, qui s'annonce.
// `broadcast` est vrai chez l'onglet qui constate ou qui supprime, faux chez le
// pair qui applique un `storage-state` reçu (pas de rebond). La levée est
// diffusée même quand cet onglet n'était pas plein : un pair peut l'être sans
// que cet onglet, ouvert après la pose, le sache.
function setStorageFull(full, broadcast) {
  const next = full === true;
  const front = next === _storageFull ? null : (next ? 'set' : 'cleared');
  _storageFull = next;
  // Au front, le chat change d'expression et un toast l'annonce — dans chaque
  // onglet, le pair qui applique un `storage-state` compris (S3). Garde
  // `typeof` : ui.js et toasts.js ne sont pas chargés par tous les contextes
  // qui atteignent ce point (tests QuickJS).
  if (front && typeof document !== 'undefined' && document.body && typeof syncWorriedLogo === 'function') {
    syncWorriedLogo();
    toastStorageFront(front);
  }
  if (broadcast && (front || !next)) syncPost('storage-state', { full: next });
  return front;
}

// Appelé sur le `tx.oncomplete` d'une suppression qui a libéré de la place —
// conversation, ressource(s), skill ; l'Espace en hérite par sa cascade. Le
// commit est la condition (piège 24 (a)) : une suppression avortée n'a rien
// libéré.
function noteStorageSpaceFreed() {
  return setStorageFull(false, true);
}

// Écriture localStorage protégée (décision S2 du lot AG). `setItem` lève en
// SYNCHRONE sur un dépassement de quota, et l'exception remontait jusqu'au
// handler, interrompu en route — le broadcast post-commit, entre autres, n'était
// jamais émis. Rend `true` si l'écriture a eu lieu.
// Le quota localStorage (~5 Mo) est DISTINCT de celui d'IndexedDB : supprimer
// une conversation ne le soulage pas. Il ne pose donc pas `_storageFull`.
// L'import (`applyImportedData`) n'y passe PAS : il a sa propre surface d'erreur
// et doit s'interrompre pour ne pas recharger sur un import à moitié fait.
function writeLocalStorage(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    console.error('[miaou] échec d\'écriture localStorage ' + key, err);
    if (classifyStorageError(err) === 'quota' && typeof document !== 'undefined' && document.body
        && typeof toastLocalQuota === 'function') toastLocalQuota();
    return false;
  }
}

// Écriture CIBLÉE de quelques champs d'une conversation, sans jamais toucher
// `messages`. Indispensable : `loadConversation` d'une conversation FROIDE rend
// `messages: []` (contrat de l'étage 2), donc persister le record reconstruit
// depuis le cache écraserait en base les messages d'une conversation ancienne —
// épingler une vieille conversation depuis la sidebar suffirait à la vider.
// Le read-modify-write a lieu DANS la transaction, seul endroit où le record
// complet est disponible à coup sûr.
// Une valeur `undefined` SUPPRIME le champ (Object.assign copierait la clé à
// undefined) : c'est la sémantique attendue par les appelants qui faisaient
// `delete conv.model` quand l'override repasse au défaut global.
function applyConvFields(target, fields) {
  for (const k of Object.keys(fields)) {
    if (fields[k] === undefined) delete target[k];
    else target[k] = fields[k];
  }
  return target;
}

function persistConversationField(id, fields) {
  const meta = _convMetaCache.get(id);
  if (!meta) return;
  applyConvFields(meta, fields);
  const spaceId = meta.spaceId || DEFAULT_SPACE_ID;
  openConvDB().then(function(db) {
    const tx = db.transaction('conversations', 'readwrite');
    const store = tx.objectStore('conversations');
    const req = store.get(id);
    req.onsuccess = function(e) {
      const rec = e.target.result;
      if (!rec) return;   // supprimée entre-temps : ne pas ressusciter
      store.put(applyConvFields(Object.assign({}, rec), fields));
    };
    tx.oncomplete = function() {
      syncPost('conv-updated', { convId: id, spaceId: spaceId });
    };
    tx.onabort = function() { noteStorageWriteFailure('conversation', id, tx.error); };
  }).catch(function(err) { noteStorageWriteFailure('conversation', id, err); });
}

// ── Migration localStorage → IDB (lot U-2) ──────────────────────────────────
// Motif du lot : le quota localStorage (~5-10 Mo) est atteint en usage réel et
// l'échec de `setItem` est silencieux. La purge des deux clés est donc le BUT,
// pas un nettoyage cosmétique — mais elle n'a lieu qu'après `tx.oncomplete`.

// Parse le contenu historique de `miaou-conversations` : un tableau de
// conversations complètes. Pure, QuickJS-testable — c'est elle qui porte
// l'invariant « ne migrer que ce qui a une identité exploitable ».
// Tolérante : une clé absente, un JSON illisible ou une entrée sans `id` ne
// font pas échouer la migration, ils sont ignorés (le reste passe).
function parseLegacyConversations(raw) {
  if (raw === null || raw === undefined) return [];   // clé absente : rien à faire
  let arr;
  // `null` = contenu PRÉSENT mais inexploitable. Distinct de `[]` (rien à
  // migrer) : l'appelant doit alors s'abstenir de purger, sous peine de
  // détruire des octets encore récupérables à la main.
  try { arr = JSON.parse(raw); } catch (e) { return null; }
  if (!Array.isArray(arr)) return null;
  return arr.filter(c => c && typeof c.id === 'string' && c.id);
}

// Parse le contenu historique de `miaou-summaries` : un OBJET { id: entry },
// là où le store IDB veut un tableau de records à keyPath 'id'. La conversion
// de forme est ici. `id` est réaffirmé depuis la clé : les entrées récentes le
// portent déjà (saveSummary le force), les anciennes pas forcément, et c'est le
// keyPath — sans lui le `put` jette.
function parseLegacySummaries(raw) {
  if (raw === null || raw === undefined) return [];   // clé absente : rien à faire
  let obj;
  try { obj = JSON.parse(raw); } catch (e) { return null; }   // présent mais illisible (cf. parseLegacyConversations)
  return normalizeLegacySummaryMap(obj);
}

// Conversion de forme SEULE, à partir d'un objet DÉJÀ parsé : objet indexé
// { id: entry } → tableau de records portant leur `id`. Pure, QuickJS-testable.
// Deux appelants, délibérément : la migration localStorage (U-2, via
// `parseLegacySummaries`) et l'import d'un fichier `version: 1` (U-4), qui porte
// les résumés dans la MÊME forme héritée. Une seule formule pour les deux — un
// second convertisseur écrit sur place divergerait en silence.
// Rend `null` sur une entrée qui n'est pas un objet indexé exploitable ; les
// appelants traitent `null` comme « présent mais illisible », jamais comme vide.
function normalizeLegacySummaryMap(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const out = [];
  for (const id of Object.keys(obj)) {
    const e = obj[id];
    if (!e || typeof e !== 'object') continue;
    out.push(Object.assign({}, e, { id: id }));
  }
  return out;
}

// Décide ce qu'il reste à écrire, connaissant les ids DÉJÀ présents en IDB.
// Pure. Une entrée déjà en base gagne toujours sur celle de localStorage : IDB
// est le support courant, localStorage un résidu. Ce cas n'arrive que si une
// migration précédente a écrit puis échoué à purger.
// `legacy` à `null` (contenu illisible) donne un tableau vide : rien n'est
// écrit pour cette clé, et l'appelant s'abstient par ailleurs de la purger.
function selectRecordsToMigrate(legacy, existingIds) {
  const set = existingIds instanceof Set ? existingIds : new Set(existingIds || []);
  return (legacy || []).filter(r => r && !set.has(r.id));
}

// Migration one-shot au boot. Court-circuit sur l'ABSENCE des clés localStorage,
// pas sur « le store IDB est peuplé » : après une migration réussie les clés
// sont purgées, donc `getItem === null` court-circuite pour toujours — alors
// qu'un critère « store peuplé » ressusciterait l'historique si l'utilisateur
// supprimait toutes ses conversations après une purge ratée.
// Appelée AVANT hydrateConvCache() : sans quoi le cache s'hydraterait depuis
// des stores encore vides et la sidebar s'afficherait sans historique.
// Contrat d'échec : on ne purge rien, localStorage reste intact, on trace. Le
// prochain boot retentera.
async function migrateConversationsToIdbIfNeeded() {
  const rawConvs = localStorage.getItem(CONV_KEY);
  const rawSummaries = localStorage.getItem(SUMMARIES_KEY);
  if (rawConvs === null && rawSummaries === null) return null;

  const legacyConvs = parseLegacyConversations(rawConvs);
  const legacySummaries = parseLegacySummaries(rawSummaries);
  // `null` = contenu présent mais inexploitable. On migre l'autre clé si elle
  // est saine, mais on ne purge JAMAIS celle qu'on n'a pas su lire : ses octets
  // restent récupérables à la main. Conséquence assumée : la migration sera
  // retentée à chaque boot tant que la clé abîmée est là (trace en console).
  if (legacyConvs === null) console.error('[miaou] ' + CONV_KEY + ' est présent mais illisible : conservé tel quel, non migré');
  if (legacySummaries === null) console.error('[miaou] ' + SUMMARIES_KEY + ' est présent mais illisible : conservé tel quel, non migré');
  const db = await openConvDB();

  // Une seule transaction pour les deux stores : l'atomicité est gratuite et
  // le `oncomplete` — donc le feu vert à la purge — est unique.
  const written = await new Promise(function(resolve, reject) {
    const tx = db.transaction(['conversations', 'summaries'], 'readwrite');
    const convStore = tx.objectStore('conversations');
    const sumStore = tx.objectStore('summaries');
    const counts = { conversations: 0, summaries: 0 };

    // getAllKeys plutôt que getAll : on ne veut que les ids, pas rapatrier
    // tout le volume déjà en base pour décider de ne pas l'écraser.
    convStore.getAllKeys().onsuccess = function(e) {
      const todo = selectRecordsToMigrate(legacyConvs, new Set(e.target.result || []));
      counts.conversations = todo.length;
      for (const rec of todo) convStore.put(rec);
    };
    sumStore.getAllKeys().onsuccess = function(e) {
      const todo = selectRecordsToMigrate(legacySummaries, new Set(e.target.result || []));
      counts.summaries = todo.length;
      for (const rec of todo) sumStore.put(rec);
    };


    tx.oncomplete = function() { resolve(counts); };
    tx.onerror = function(e) { reject(e.target.error); };
    tx.onabort = function() {
      noteStorageWriteFailure('migration', 'conversations+résumés', tx.error);
      reject(tx.error || new Error('transaction avortée'));
    };
  });

  // POST-COMMIT uniquement (piège 24 dans sa forme la plus littérale : ici
  // « commit » gouverne une SUPPRESSION de la source, pas un simple broadcast).
  if (legacyConvs !== null) localStorage.removeItem(CONV_KEY);
  if (legacySummaries !== null) localStorage.removeItem(SUMMARIES_KEY);
  console.info('[miaou] migration localStorage → IndexedDB : '
    + written.conversations + ' conversation(s), '
    + written.summaries + ' résumé(s)');
  return written;
}

// ── Conversations ───────────────────────────────────────────────────────────
// Stockage : un record par conversation dans le store IDB `conversations`
// ({ id, title, timestamp, messages, … }), servi par le cache RAM ci-dessus.
// Les signatures restent SYNCHRONES (cf. la note de la couche IDB).

// Toutes les conversations, messages inclus POUR CELLES QUI SONT CHAUDES
// (étage 2). Une conversation froide sort avec `messages: []` — c'est le
// contrat : ce lecteur sert le rendu, le tri et l'herméticité (spaceConvIds),
// qui ne lisent que des métadonnées. Les DEUX consommateurs qui ont besoin du
// contenu à froid en masse (recherche plein-texte, backfill de résumés) passent
// par `readAllConversationsFromDB()` et vivent en async.
function loadConversations() {
  const out = [];
  for (const [id, meta] of _convMetaCache) {
    out.push(joinConvRecord(meta, _convMessagesCache.get(id)));
  }
  return out;
}

function listAllConversations() {
  const out = [];
  for (const [id, c] of _convMetaCache) {
    // `parentConvId` / `agentIntent` (lot X-1) : cette projection est la SEULE
    // source de agentChildrenOf/isRootConversation (agents.js), qui balaient
    // l'étage 1 permanent. Les omettre ici rendrait tout agent invisible comme
    // agent — donc jamais exclu de la sidebar, du backfill ni de la recherche,
    // sans qu'aucun test ne le voie. `agentIntent` tient lieu de titre : un agent
    // n'est jamais titré (exclusion 3ter), le libellé doit voyager avec la méta.
    // `snippet` (lot AA) y est pour LA MÊME raison, et c'est le point unique
    // d'échec du lot : c'est un libellé, il doit voyager avec la méta. L'omettre
    // donnerait un extrait correct sur la conversation CHAUDE et muet sur toutes
    // les lignes froides de la sidebar, de façon intermittente, sans qu'aucun
    // test de fonction pure ne le voie.
    out.push({ id: id, title: c.title, timestamp: c.timestamp, updatedAt: c.updatedAt, pinned: !!c.pinned, spaceId: c.spaceId || DEFAULT_SPACE_ID,
      parentConvId: c.parentConvId, agentIntent: c.agentIntent, snippet: c.snippet,
      // Modèle de la ligne (convDisplayModel) : même raison que `snippet`, un
      // libellé lu par la sidebar doit voyager avec la méta, sinon il manque
      // sur toutes les lignes froides.
      model: c.model, lastModel: c._lastModel, lastServer: c._lastServer });
  }
  return out.sort((a, b) => (b.updatedAt || b.timestamp || 0) - (a.updatedAt || a.timestamp || 0));
}

// Une conversation par id. `messages` est peuplé si la conversation est chaude
// (affichée, récemment ouverte, ou portant une génération en vol) ; sinon vide.
// Les appelants qui ont besoin du contenu appellent `warmConversation(id)`
// avant (openConversation le fait, à côté de loadConversationResources).
function loadConversation(id) {
  const meta = _convMetaCache.get(id);
  if (!meta) return null;
  return joinConvRecord(meta, _convMessagesCache.get(id));
}

function saveConversation(conv, mutateBranches) {
  // Mute le cache puis planifie le put ; broadcast post-commit côté primitive
  // (piège 24). Les pairs re-hydratent si affichée, sinon rafraîchissent la
  // liste (herméticité de Space tranchée côté récepteur via spaceConvIds,
  // piège 18).
  persistConversation(conv, mutateBranches);
  return conv;
}

function deleteConversation(id) {
  // Résoudre le spaceId AVANT suppression (le payload en a besoin ; après, la
  // conv a disparu). Émettre seulement si la conv existait réellement.
  const existing = loadConversation(id);
  if (!existing) return;
  removeConversationRecord(id, existing.spaceId || DEFAULT_SPACE_ID);
}

// Épingle/désépingle une conversation. Retourne le nouvel état (bool) ou null
// si la conversation n'existe pas (création à la volée pas encore matérialisée).
function toggleConversationPin(id) {
  const meta = _convMetaCache.get(id);
  if (!meta) return null;
  const pinned = !meta.pinned;
  // Écriture ciblée : on repart du record complet (métadonnées + messages
  // chauds s'il y en a) pour ne pas écraser en base les messages d'une
  // conversation froide par un tableau vide.
  persistConversationField(id, { pinned: pinned });
  return pinned;
}

// Substance réelle : au moins un échange complet (≥1 user ET ≥1 assistant) au
// contenu non trivial. Le but est d'écarter une conversation à peine née ou
// avortée (pas de vraie réponse), pas d'exiger plusieurs allers-retours — sans
// quoi les conversations courantes en 1 Q/R ne seraient jamais résumées.
function hasSubstance(messages) {
  if (!Array.isArray(messages)) return false;
  let u = 0, a = 0;
  for (const m of messages) {
    const len = (m && typeof m.content === 'string') ? m.content.trim().length : 0;
    if (len < 8) continue;
    if (m.role === 'user') u++;
    else if (m.role === 'assistant') a++;
  }
  return u >= 1 && a >= 1;
}

// ── Index des résumés (miaou-summaries) ─────────────────────────────────────
// Entrée présente : { id, title, timestamp, summary, keywords, messageCount }
// Tombstone        : { id, suppressed: true }   ← compte comme « présente »
// Absente          : candidate au backfill / à la génération en sortie.

// Index des résumés : servi par le cache RAM `_summariesCache`, hydraté au
// boot avec les métadonnées. Taille bornée (une entrée courte par conversation,
// jamais de contenu de messages) → intégralement en mémoire, contrairement aux
// messages qui sont en LRU.
function loadSummaries() {
  return _summariesCache;
}

function getSummaryEntry(id) {
  return Object.prototype.hasOwnProperty.call(_summariesCache, id) ? _summariesCache[id] : null;
}

// Toutes les entrées de l'index NON tombstonées, sous forme de tableau.
function listSummaryEntries() {
  return Object.values(_summariesCache).filter(e => e && !e.suppressed);
}

function saveSummary(id, data) {
  persistSummaryRecord(Object.assign({ id }, data, { id }));
}

// Suppression volontaire : pose une tombstone (réversible). On CONSERVE les
// données du résumé (titre, texte, mots-clés, messageCount) sous le flag, pour
// une ré-autorisation instantanée sans régénérer. Le flag suspend l'usage :
// recherche et outils ignorent les entrées `suppressed`.
function suppressSummary(id) {
  const prev = _summariesCache[id] || { id };
  persistSummaryRecord(Object.assign({}, prev, { id, suppressed: true }));
}

// Ré-autorisation : si le résumé a été conservé sous la tombstone, on retire
// simplement le flag (retour instantané à l'état d'avant). Sinon (tombstone
// sans données), on retire l'entrée → la conversation redevient candidate.
function restoreSummary(id) {
  const e = _summariesCache[id];
  if (!e) return;
  if (e.summary) {
    const next = Object.assign({}, e);
    delete next.suppressed;
    persistSummaryRecord(next);
  } else {
    removeSummaryRecord(id);
  }
}

// Effacement dur (utilisé quand la conversation elle-même disparaît).
function deleteSummaryEntry(id) {
  removeSummaryRecord(id);
}

// Candidate = absente de l'index (ni résumé, ni tombstone).
function isSummaryCandidate(id) {
  return getSummaryEntry(id) === null;
}

// Retire de l'index les entrées dont la conversation n'existe plus (fonction
// pure, QuickJS-testable). Cas normal : `deleteConv` appelle déjà
// `deleteSummaryEntry` — ceci couvre les résidus (interruption avant ce point,
// résumé généré/sauvegardé après une suppression concurrente, ancien état
// pré-fix). Renvoie l'objet résumés nettoyé ; ne touche pas à `localStorage`.
// Exclusion des agents (lot X-1, étape 2, exclusion 5 de 3ter) : une
// conversation d'agent n'est jamais résumée, donc l'index ne doit JAMAIS porter
// d'entrée pour elle. Sans cette ligne, un résumé créé avant que l'exclusion
// n'existe (ou par un chemin qu'on aurait manqué) survivrait indéfiniment.
// `isRootConversation` vit dans agents.js et n'est référencé qu'ici, en corps de
// fonction (contrainte de portée inter-fichier, CLAUDE.md).
function pruneOrphanSummaries(summaries, convs) {
  const ids = new Set((convs || []).filter(isRootConversation).map(c => c.id));
  const out = {};
  for (const id of Object.keys(summaries)) {
    if (ids.has(id)) out[id] = summaries[id];
  }
  return out;
}

// Copies de titre à corriger : [{ id, title }] pour chaque résumé (tombstones
// comprises) dont la conversation porte un titre différent. Un titre de
// conversation vide n'efface jamais la copie : il n'y a rien de mieux à y mettre.
function staleSummaryTitles(summaries, convs) {
  const out = [];
  for (const c of convs || []) {
    const e = c && summaries[c.id];
    if (e && typeof c.title === 'string' && c.title && e.title !== c.title) out.push({ id: c.id, title: c.title });
  }
  return out;
}

// Conversations à résumer au démarrage : absentes de l'index et substantielles.
// `hasSubstance` porte sur les MESSAGES : lecture froide en masse (la plupart
// des conversations ne sont pas en RAM), donc IDB et non loadConversations —
// qui rendrait `messages: []` et ne trouverait jamais aucun candidat. Appelé une
// seule fois, depuis runBackfill (déjà async).
// Cœur décisionnel, PUR et QuickJS-testable : c'est lui qui porte l'invariant
// (absente de l'index ET substantielle). La coquille async ne fait que lui
// fournir les conversations lues d'IDB — on teste le prédicat, pas l'E/S
// (cf. project_extract_pure_helper_over_idb_stub).
// Exclusion des agents (lot X-1, étape 2) : c'est LA ligne qui empêche
// l'exclusion de « tenir tant que la page est ouverte et sauter au reload ».
// Un agent n'est jamais résumé en vol (summarizeIfNeeded le refuse) ; sans ce
// filtre, il redeviendrait candidat au prochain démarrage, et le lot serait vert
// et faux (project_second_writer_must_realign_the_first).
function selectBackfillCandidates(convs, summaries) {
  return (convs || []).filter(c =>
    c && isRootConversation(c) &&
    !Object.prototype.hasOwnProperty.call(summaries || {}, c.id) && hasSubstance(c.messages));
}

async function backfillCandidates() {
  return selectBackfillCandidates(await readAllConversationsFromDB(), loadSummaries());
}

// ── Souvenirs utilisateur (miaou-memories) ───────────────────────────────────
// Schéma : { id, content, created_at, updated_at, suppressed }
// Tombstone : { ..., suppressed: true }  ← conserve content pour affichage

const MEMORIES_KEY = 'miaou-memories';

// Suffixe aléatoire (même gabarit que genSpaceId/genApiServerId) : deux
// memory__create dans le même tour d'outils s'exécutent en séquence
// sub-milliseconde — un id purement horodaté ferait écraser le premier
// souvenir par le second (saveMemory upsert par id).
function genMemoryId() { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

function loadMemories() {
  try { return JSON.parse(localStorage.getItem(MEMORIES_KEY)) || []; }
  catch (e) { return []; }
}

// Point d'écriture unique des souvenirs : le rafraîchissement des listes
// affichées vit ici, pas chez les appelants. Les gestes UI re-rendaient déjà
// leur propre liste, mais les outils memory__* (tools.js, sans DOM) n'avaient
// personne pour le faire — la liste de l'Espace, ouverte à côté du fil, montrait
// l'ancien contenu après un memory__update réussi. Garde typeof : le runner
// QuickJS charge storage.js sans ui.js.
function persistMemories(arr) {
  writeLocalStorage(MEMORIES_KEY, JSON.stringify(arr));
  if (typeof refreshVisibleMemoryLists === 'function') refreshVisibleMemoryLists();
}

// Entrées actives : non-supprimées. `scopes` optionnel (tableau de scopes
// autorisés, ex. ['profile', activeSpaceId]) ; omis = toutes (usage
// historique, ex. export/import). Migration garantit `scope` toujours posé
// (default Space) donc pas de filet 'pas de scope = visible partout' ici.
// Scopes de souvenirs visibles ET modifiables depuis le Space actif : le scope
// transverse 'profile' PLUS le Space courant. Source unique partagée par
// l'injection au modèle et par
// `memory__update`/`memory__delete` (ce que le modèle peut toucher) — les deux
// doivent coïncider, sinon on montre au modèle une entrée avec son id puis on
// lui répond « introuvable » quand il la vise (bug payé au lot C : le prédicat
// d'herméticité inter-Spaces avait été recopié tel quel dans les handlers, où
// il excluait 'profile' — qui n'est pas « un autre Space » mais un scope
// AU-DESSUS de la frontière que l'herméticité protège).
// Côté injection, l'ensemble est SERVI EN DEUX BLOCS de destinations
// différentes (`buildProfileMemoriesBlock` vers le message système,
// `buildSpaceMemoriesBlock` vers le préfixe éphémère, main.js) : c'est une
// scission de PLACEMENT, pas de portée — leur réunion doit rester exactement
// ce que rend cette fonction, et un test le garde.
// `create` reste volontairement asymétrique : il stampe toujours le Space actif,
// la promotion vers 'profile' restant une action UI (décision lot C, maintenue).
function memoryScopesForSpace(spaceId) {
  return ['profile', spaceId || DEFAULT_SPACE_ID];
}

// Un souvenir est-il atteignable depuis `spaceId` ? Prédicat pur, partagé par
// les handlers d'outils. Une entrée sans scope (pré-migration) vaut default Space.
function isMemoryInScope(entry, spaceId) {
  if (!entry) return false;
  return memoryScopesForSpace(spaceId).indexOf(entry.scope || DEFAULT_SPACE_ID) !== -1;
}

function listMemoryEntries(scopes) {
  const all = loadMemories().filter(e => e && !e.suppressed);
  if (!Array.isArray(scopes)) return all;
  return all.filter(e => scopes.indexOf(e.scope) !== -1);
}

function saveMemory(entry) {
  const arr = loadMemories();
  const i = arr.findIndex(e => e.id === entry.id);
  if (i >= 0) arr[i] = entry; else arr.push(entry);
  persistMemories(arr);
}

// Édition directe (utilisateur) : in-place.
function editMemory(id, newContent) {
  const arr = loadMemories();
  const e = arr.find(x => x.id === id);
  if (!e) return;
  e.content = newContent;
  e.updated_at = Date.now();
  persistMemories(arr);
}

function suppressMemory(id) {
  const arr = loadMemories();
  const e = arr.find(x => x.id === id);
  if (e) { e.suppressed = true; persistMemories(arr); }
}

function restoreMemory(id) {
  const arr = loadMemories();
  const e = arr.find(x => x.id === id);
  if (e) { delete e.suppressed; persistMemories(arr); }
}

function forgetMemory(id) {
  persistMemories(loadMemories().filter(x => x.id !== id));
}

// ── Espaces (miaou-spaces) — feature Spaces (lot C) ──────────────────────────
// Registre : { id, name, description?, createdAt }. `description` (texte
// libre du Space) est CONCATÉNÉE après le prompt système utilisateur global
// dans buildSystemMessage() — ce n'est PAS un system prompt de substitution
// (correction actée : le brief C d'origine, qui proposait un remplacement,
// est inversé). Le default Space (id fixe
// DEFAULT_SPACE_ID) est l'espace hors-Space historique : non supprimable,
// renommable, toujours présent en tête après migration (cf.
// migrateSpacesIfNeeded). Calqué sur le pattern serveurs API (id = clé
// d'identité, tableau brut en localStorage).

function genSpaceId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'sp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function loadSpaces() {
  try {
    const arr = JSON.parse(localStorage.getItem(SPACES_KEY));
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function saveSpaces(arr) {
  writeLocalStorage(SPACES_KEY, JSON.stringify(Array.isArray(arr) ? arr : []));
  // Post-commit (piège 24) : le registre des Espaces a changé (création/renommage/
  // suppression) → les pairs re-render leur sélecteur/liste de Spaces. Pas de
  // spaceId précis (saveSpaces reçoit le tableau entier) : le récepteur recharge
  // la liste complète. `miaou-active-space` n'est JAMAIS diffusé (état par onglet).
  syncPost('space-changed', {});
  return arr;
}

// Teintes proposées pour la vignette d'un Espace, assez écartées pour se
// distinguer à 26 px. La première est celle de Général.
const SPACE_HUES = [30, 200, 330, 150, 265, 80, 0, 235];
const SPACE_HUE_NAMES = { 30: 'Orange', 200: 'Bleu ciel', 330: 'Rose', 150: 'Vert', 265: 'Violet', 80: 'Olive', 0: 'Rouge', 235: 'Bleu' };
function isSpaceHue(h) { return typeof h === 'number' && isFinite(h) && h >= 0 && h < 360; }
// Pure : teinte déduite de l'id, pour un enregistrement qui n'en porte pas.
function autoSpaceHue(id) {
  if (!id || id === DEFAULT_SPACE_ID) return SPACE_HUES[0];
  let n = 0;
  for (const ch of String(id)) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return SPACE_HUES[1 + n % (SPACE_HUES.length - 1)];
}
// Lecture unique de la teinte d'un Espace.
function spaceHue(space) { return space && isSpaceHue(space.hue) ? space.hue : autoSpaceHue(space && space.id); }
// Pure : la teinte la moins employée, dans l'ordre de la liste.
function nextSpaceHue(spaces) {
  const used = {};
  for (const s of (spaces || [])) { const h = spaceHue(s); used[h] = (used[h] || 0) + 1; }
  return SPACE_HUES.reduce((best, h) => (used[h] || 0) < (used[best] || 0) ? h : best, SPACE_HUES[0]);
}

function normalizeSpace(s) {
  const o = s || {};
  return {
    id: o.id || genSpaceId(),
    name: String(o.name || '').trim(),
    description: o.description ? String(o.description) : '',
    // Absent = inclus : les Espaces antérieurs au réglage n'ont pas le champ, et
    // l'inclusion est le défaut. Le default Space est forcé à `true` ici, au
    // point d'écriture unique, en plus d'être lu comme inclus par
    // `spaceIncludesUserPrompt` — un import ou un pair qui écrirait `false`
    // dessus ne doit pas le faire taire.
    includeUserPrompt: o.id === DEFAULT_SPACE_ID ? true : o.includeUserPrompt !== false,
    createdAt: o.createdAt || Date.now(),
    // Teinte de la vignette (barre latérale, menu, page). Absente d'un import
    // ou d'un Espace antérieur : tirée de l'id, donc stable, et posée une fois
    // pour toutes par `migrateSpacesIfNeeded`.
    hue: isSpaceHue(o.hue) ? o.hue : autoSpaceHue(o.id),
    // Créé et jamais touché (createSpaceAndOpen) : présent seulement dans ce cas.
    ...(o.fresh === true ? { fresh: true } : {}),
    // Mode de la bibliothèque (lot AZ-2) : défaut et plafond, gardés s'ils sont
    // lisibles, le défaut ramené au plafond (normalizeSpaceLibraryModes,
    // modes.js). Absents = « Demander » et « Fichiers libres ».
    ...normalizeSpaceLibraryModes(o),
  };
}

// L'Espace inclut-il le prompt système utilisateur (Réglages) dans son
// message système ? Prédicat UNIQUE, lu par la composition du message système
// (`systemMessageParts`), par l'écran Espace et par la mention des Réglages
// (`spacesExcludingUserPrompt`) — jamais un `space.includeUserPrompt` relu à
// côté, qui oublierait le défaut (champ absent) ou l'exception du default
// Space. Le default Space l'inclut toujours : c'est la référence des
// Réglages, s'en passer là revient à vider le prompt. `null` (Espace
// introuvable) = inclus, comme avant l'existence du réglage.
function spaceIncludesUserPrompt(space) {
  if (!space || space.id === DEFAULT_SPACE_ID) return true;
  return space.includeUserPrompt !== false;
}

// Noms des Espaces qui se passent du prompt système utilisateur, dans l'ordre
// du registre (pure). Alimente la mention sous le prompt dans les Réglages.
function spacesExcludingUserPrompt(spaces) {
  return (Array.isArray(spaces) ? spaces : [])
    .filter(s => !spaceIncludesUserPrompt(s))
    .map(s => String(s.name || '').trim() || 'Sans nom');
}

// Insère ou remplace un Space par `id`. Retourne le tableau.
function upsertSpace(space) {
  const next = normalizeSpace(space);
  const arr = loadSpaces();
  const i = arr.findIndex(s => s.id === next.id);
  if (i >= 0) arr[i] = next; else arr.push(next);
  saveSpaces(arr);
  return arr;
}

// Le default Space n'est jamais supprimable par ce chemin (l'appelant doit de
// toute façon garder l'UI de suppression désactivée dessus).
function deleteSpaceEntry(id) {
  if (id === DEFAULT_SPACE_ID) return loadSpaces();
  const arr = loadSpaces().filter(s => s.id !== id);
  saveSpaces(arr);
  return arr;
}

function getSpace(id) {
  return loadSpaces().find(s => s.id === id) || null;
}

function getActiveSpaceId() {
  return localStorage.getItem(ACTIVE_SPACE_KEY) || DEFAULT_SPACE_ID;
}

function setActiveSpaceId(id) {
  writeLocalStorage(ACTIVE_SPACE_KEY, id || DEFAULT_SPACE_ID);
}

// Migration idempotente (PAS un one-shot façon migrateApiServersIfNeeded) :
// backfill à chaque chargement, cf. audit §3. Garantit le registre + le
// default Space + spaceId sur chaque conv + scope sur chaque souvenir. Rejoué
// sans effet une fois l'état déjà cohérent (double passe = même état).
function migrateSpacesIfNeeded() {
  const spaces = loadSpaces();
  if (!spaces.some(s => s.id === DEFAULT_SPACE_ID)) {
    spaces.unshift(normalizeSpace({ id: DEFAULT_SPACE_ID, name: 'Général', createdAt: Date.now() }));
    saveSpaces(spaces);
  }
  // Teinte : donnée une fois aux Espaces qui n'en ont pas, en évitant celles déjà
  // prises, puis gardée.
  if (spaces.some(s => !isSpaceHue(s.hue))) {
    const done = spaces.filter(s => isSpaceHue(s.hue));
    for (const s of spaces) {
      if (isSpaceHue(s.hue)) continue;
      s.hue = s.id === DEFAULT_SPACE_ID ? SPACE_HUES[0] : nextSpaceHue(done);
      done.push(s);
    }
    saveSpaces(spaces);
  }
  // Backfill spaceId : écriture CIBLÉE par conversation touchée
  // (persistConversationField ne touche jamais `messages` — une conversation
  // froide n'a pas les siens en RAM, cf. couche IDB).
  for (const c of loadConversations()) {
    if (!c.spaceId) persistConversationField(c.id, { spaceId: DEFAULT_SPACE_ID });
  }
  const memories = loadMemories();
  let memoriesChanged = false;
  for (const m of memories) {
    if (!m.scope) { m.scope = DEFAULT_SPACE_ID; memoriesChanged = true; }
  }
  if (memoriesChanged) persistMemories(memories);
}

// Prédicat d'herméticité UNIQUE (audit §4, brief C) : ids des conversations
// appartenant à `spaceId` parmi `convs` (déjà chargées par l'appelant — pas de
// rechargement caché). Pure, testable QuickJS ; tous les sites listés dans
// l'audit (sidebar, recherche, outils, injection résumés) doivent passer par
// elle, jamais par un filtre `c.spaceId === x` réécrit localement.
function spaceConvIds(spaceId, convs) {
  const set = new Set();
  for (const c of (convs || [])) {
    if (c && (c.spaceId || DEFAULT_SPACE_ID) === spaceId) set.add(c.id);
  }
  return set;
}

// ── Conversation rouverte au rechargement ───────────────────────────────────
// La conversation affichée est notée dans `sessionStorage` au départ de la page
// (pagehide, main.js) et rouverte au démarrage suivant. `sessionStorage` est
// PROPRE À L'ONGLET et survit à un rechargement (geste du navigateur, ou
// location.reload d'un toast) : une nouvelle fenêtre ou un nouvel onglet
// démarre vide, Ctrl/Cmd+N compris (window.open en noopener ne recopie pas la
// session). Une écriture au départ plutôt qu'à chaque changement de
// conversation : un seul point, et un crash ne restaure rien, ce qui est admis.
const OPEN_CONV_SESSION_KEY = 'miaou-open-conv';

// Pure : l'id noté est-il encore rouvrable dans le Space actif ? Une
// conversation supprimée, ou passée dans un autre Space (un pair a changé le
// Space actif, ou déplacé la conversation), rend null : on retombe sur l'écran
// vide, jamais sur un changement de Space implicite (piège 18).
function restorableConvId(savedId, spaceId, convs) {
  if (!savedId) return null;
  return spaceConvIds(spaceId, convs).has(savedId) ? savedId : null;
}

function _openConvSession() {
  try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null; } catch (e) { return null; }
}

function rememberOpenConvForReload(id) {
  const ss = _openConvSession();
  if (!ss) return;
  try {
    if (id) ss.setItem(OPEN_CONV_SESSION_KEY, id);
    else ss.removeItem(OPEN_CONV_SESSION_KEY);
  } catch (e) { /* stockage de session refusé ou plein : rien à restaurer */ }
}

// Lit ET consomme la clé : une lecture unique par démarrage.
function takeOpenConvForReload() {
  const ss = _openConvSession();
  if (!ss) return null;
  try {
    const id = ss.getItem(OPEN_CONV_SESSION_KEY);
    ss.removeItem(OPEN_CONV_SESSION_KEY);
    return id || null;
  } catch (e) { return null; }
}

// ── Export / import complet des données (feature E) ─────────────────────────
// Assurance-vie : tout l'état de MIAOU (localStorage + IndexedDB) tient dans un
// unique fichier JSON, réimportable par REMPLACEMENT INTÉGRAL (pas de fusion,
// décision actée). Format détaillé : docs/storage.md.
//
// Version du format de fichier d'export. v1 : conversations et résumés sous
// `localStorage`. v2 (lot U-4) : sous `idb`, comme skills et resources, puisque
// c'est là qu'ils vivent depuis U-2. v3 (lot V-3) : le conteneur devient un
// `.zip` — `manifest.json` porte tout l'état SAUF les octets binaires, qui
// vivent dans un membre `resources/<id>` par ressource. Plus de base64 nulle
// part : ni à l'export, ni à l'import. L'écriture est toujours à la version
// courante ; la lecture accepte toutes les versions ≤ celle-ci.
const EXPORT_FORMAT_VERSION = 3;

// Les clés localStorage EXPORTÉES — pas tout le schéma : un marqueur
// d'installation (`miaou-mcp-seeded`, `miaou-api-seeded`) ou un cache reconstructible
// (`miaou-model-props`) n'y entre pas. Référencée uniquement en corps de
// fonction depuis les autres fichiers (contrainte test runner, cf. CLAUDE.md)
// — jamais au top-level d'un fichier tiers.
//
// `miaou-conversations` et `miaou-summaries` en sont SORTIES au lot U-4 : elles
// n'existent plus en localStorage depuis la migration U-2. Les y laisser ne
// cassait rien de visible — `JSON.parse(null)` donne `null`, normalisé en vide —
// donc l'export continuait de se produire, silencieusement amputé de tout
// l'historique. Elles vivent désormais sous la section `idb` du payload, aux
// côtés de `skills`/`resources`.
const EXPORT_KEYS = [
  'miaou-settings',
  'miaou-memories',
  'miaou-api-servers',
  'miaou-active-api-server',
  'miaou-mcp-servers',
  'miaou-mcp-skill-approvals',
  'miaou-spaces',
  'miaou-active-space',
];

// Construit le payload d'export complet. `lsSnapshot` : objet { clé: valeur
// DÉSÉRIALISÉE } pour les clés d'`EXPORT_KEYS` (l'appelant lit localStorage + JSON.parse, ou
// fournit la string brute pour miaou-active-api-server / miaou-active-space —
// seules clés non-JSON du schéma). `skills` : tableau brut issu de
// getAllSkillRecords().
//
// `resources` : depuis v3 (lot V-3), les MÉTADONNÉES des ressources, sans
// octets — `buildResourceMemberIndex` les a séparées, `data` est remplacé par
// `member` (le nom du membre du zip qui porte les octets bruts). C'est ce qui
// supprime le base64 du chemin d'export. Cette fonction reste pure et ne
// connaît pas le conteneur : elle reçoit ce qu'on lui donne.
//
// `usageStats` : records du store `usage_stats` (docs/usage-stats.md). Section
// ajoutée SANS bump d'`EXPORT_FORMAT_VERSION` : c'est un champ optionnel en
// plus, qu'un lecteur antérieur ignore, et dont l'absence à l'import se lit
// comme « aucune statistique » (remplacement intégral, même vers rien).
function buildExportPayload(lsSnapshot, skills, resources, conversations, summaries, usageStats, branches) {
  const ls = lsSnapshot || {};
  return {
    format: 'miaou-export',
    version: EXPORT_FORMAT_VERSION,
    exportedAt: Date.now(),
    localStorage: {
      'miaou-settings': ls['miaou-settings'] || {},
      'miaou-memories': Array.isArray(ls['miaou-memories']) ? ls['miaou-memories'] : [],
      'miaou-api-servers': Array.isArray(ls['miaou-api-servers']) ? ls['miaou-api-servers'] : [],
      'miaou-active-api-server': typeof ls['miaou-active-api-server'] === 'string' ? ls['miaou-active-api-server'] : '',
      'miaou-mcp-servers': Array.isArray(ls['miaou-mcp-servers']) ? ls['miaou-mcp-servers'] : [],
      'miaou-mcp-skill-approvals': (ls['miaou-mcp-skill-approvals'] && typeof ls['miaou-mcp-skill-approvals'] === 'object' && !Array.isArray(ls['miaou-mcp-skill-approvals'])) ? ls['miaou-mcp-skill-approvals'] : {},
      'miaou-spaces': Array.isArray(ls['miaou-spaces']) ? ls['miaou-spaces'] : [],
      'miaou-active-space': typeof ls['miaou-active-space'] === 'string' ? ls['miaou-active-space'] : '',
    },
    idb: {
      skills: Array.isArray(skills) ? skills : [],
      resources: Array.isArray(resources) ? resources : [],
      conversations: Array.isArray(conversations) ? conversations : [],
      summaries: Array.isArray(summaries) ? summaries : [],
      usageStats: Array.isArray(usageStats) ? usageStats : [],
      branches: Array.isArray(branches) ? branches : [],
    },
  };
}

// Records de statistiques d'usage d'un payload importé, prêts pour le `put`.
// Pure, QuickJS-testable. Garde les seuls records dont les QUATRE champs de clef
// (keyPath composé du store) sont valides — `day` au format `YYYY-MM-DD`, les
// trois autres des chaînes, nature non vide —, comme `extractImportedConvRecords`
// filtre sur `id` : un `put` sans clef valide avorterait toute la transaction
// d'import. Chaque record retenu est reconstruit par `mergeUsageStatsRecord`
// sur un record vide, ce qui ramène un compteur absent ou non numérique à 0 et
// ne laisse passer aucun champ inconnu.
// Section absente (sauvegarde antérieure aux statistiques) → tableau vide :
// l'import REMPLACE les statistiques locales par rien, comme tout le reste.
function extractImportedUsageStats(payload) {
  const obj = payload || {};
  const idb = (obj.idb && typeof obj.idb === 'object') ? obj.idb : {};
  const arr = Array.isArray(idb.usageStats) ? idb.usageStats : [];
  const isStr = v => typeof v === 'string';
  return arr
    .filter(r => r && isStr(r.day) && /^\d{4}-\d{2}-\d{2}$/.test(r.day) &&
      isStr(r.serverId) && isStr(r.model) && isStr(r.purpose) && r.purpose.trim())
    .map(r => mergeUsageStatsRecord(r, null, r, r.serverName));
}

// Extrait conversations et résumés d'un payload importé, QUELLE QUE SOIT sa
// version, sous la forme des records IDB attendus par l'import. Pure,
// QuickJS-testable. C'est LE point unique où la différence v1/v2 est traitée :
// tout le reste de l'import ignore la version du fichier.
//
// v2 : section `idb`, déjà des tableaux de records → passés tels quels (filtrés
//      sur la présence d'un `id`, seul champ dont dépend le `put` : keyPath).
// v1 : section `localStorage`, sous les deux clés purgées depuis U-2 — les
//      conversations y sont déjà un tableau, les résumés un OBJET indexé
//      { id: entry } converti par `normalizeLegacySummaryMap`, la même fonction
//      que la migration U-2. Importer un fichier v1 EST une migration : ne pas
//      en écrire une seconde formule.
//
// Un fichier v2 dont la section `idb` est vide n'est PAS complété depuis
// `localStorage` : la section a autorité pour sa version, et un export v2
// légitime peut n'avoir aucune conversation.
function extractImportedConvRecords(payload) {
  const obj = payload || {};
  const idb = (obj.idb && typeof obj.idb === 'object') ? obj.idb : {};
  const ls = (obj.localStorage && typeof obj.localStorage === 'object') ? obj.localStorage : {};
  const withId = arr => (Array.isArray(arr) ? arr : []).filter(r => r && typeof r.id === 'string' && r.id);

  if (obj.version >= 2) {
    return { conversations: withId(idb.conversations), summaries: withId(idb.summaries) };
  }
  return {
    conversations: withId(ls['miaou-conversations']),
    summaries: withId(normalizeLegacySummaryMap(ls['miaou-summaries'])),
  };
}

// Valide un objet importé (déjà JSON.parse). Ne vérifie PAS le contenu détaillé
// des entrées (conversations, résumés, …) — seulement la forme d'ensemble et les
// types des sections, pour rester tolérant à un schéma qui a évolué depuis
// l'export. Sections manquantes → défauts vides (pas une erreur, cf. brief) ;
// seuls le format et la version sont bloquants. Retourne { ok: true, counts }
// (nombre de conversations/souvenirs/skills/ressources/serveurs) ou
// { ok: false, error }.
function validateImportPayload(obj) {
  if (!obj || typeof obj !== 'object') return { ok: false, error: 'Fichier illisible : contenu invalide.' };
  if (obj.format !== 'miaou-export') return { ok: false, error: 'Format inconnu : ce n\'est pas un export MIAOU.' };
  if (typeof obj.version !== 'number' || obj.version > EXPORT_FORMAT_VERSION) {
    return { ok: false, error: 'Version d\'export non supportée (' + obj.version + ').' };
  }
  const ls = (obj.localStorage && typeof obj.localStorage === 'object') ? obj.localStorage : {};
  const idb = (obj.idb && typeof obj.idb === 'object') ? obj.idb : {};
  // Conversations et résumés sont comptés via le MÊME extracteur que l'import
  // applique ensuite : un décompte qui divergerait de ce qui est réellement
  // écrit ferait mentir le récapitulatif de confirmation.
  const extracted = extractImportedConvRecords(obj);
  const conversations = extracted.conversations;
  const memories = Array.isArray(ls['miaou-memories']) ? ls['miaou-memories'] : [];
  const apiServers = Array.isArray(ls['miaou-api-servers']) ? ls['miaou-api-servers'] : [];
  const mcpServers = Array.isArray(ls['miaou-mcp-servers']) ? ls['miaou-mcp-servers'] : [];
  const spaces = Array.isArray(ls['miaou-spaces']) ? ls['miaou-spaces'] : [];
  const skills = Array.isArray(idb.skills) ? idb.skills : [];
  const resources = Array.isArray(idb.resources) ? idb.resources : [];
  return {
    ok: true,
    counts: {
      conversations: conversations.length,
      summaries: extracted.summaries.length,
      memories: memories.length,
      skills: skills.length,
      resources: resources.length,
      servers: apiServers.length + mcpServers.length,
      spaces: spaces.length,
      // Ressources dont les octets manquaient à la lecture d'une archive v3
      // (membre absent : transfert interrompu, zip retouché à la main). Elles
      // sont importées VIDES plutôt que de faire échouer tout l'import — un
      // binaire perdu ne doit pas coûter conversations, souvenirs et réglages.
      // Le compteur remonte jusqu'au récapitulatif de confirmation, pour que
      // ce soit dit AVANT le clic d'application, pas découvert après.
      // Clé transitoire posée par `readBackupFromZip` : elle naît du
      // réassemblage, jamais du fichier, d'où le souligné.
      missingResourceData: typeof obj._missingResourceData === 'number' ? obj._missingResourceData : 0,
    },
  };
}

// ── Sauvegarde v3 : forme des données binaires et index de membres (lot V-3) ─

// Forme du champ `data` d'un record de ressource importé. Retourne
// 'base64' | 'bytes' | 'absent'.
//
// C'est le JUMEAU d'`extractImportedConvRecords` : là où celui-ci est LE point
// unique où la différence de version est traitée pour les conversations,
// celui-ci est LE point unique où la différence de FORME des octets est traitée
// (base64 en v1/v2, octets bruts en v3). Tout le reste de l'import ignore la
// compression — ne pas réintroduire un second test de forme ailleurs.
//
// Une string vide rend 'base64' et non 'absent' : un binaire de zéro octet est
// légitime, et `base64ToArrayBuffer('')` rend un buffer vide. Le distinguer de
// l'absence évite d'écrire un cas particulier chez l'appelant.
function resourceDataShape(data) {
  if (typeof data === 'string') return 'base64';
  if (data == null) return 'absent';
  if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) return 'bytes';
  // Uint8Array et vues typées : `buffer` + `byteLength` suffisent à les
  // reconnaître sans dépendre d'`ArrayBuffer.isView` (absent de QuickJS).
  if (typeof data === 'object' && data.buffer && typeof data.byteLength === 'number') return 'bytes';
  return 'absent';
}

// Sépare les records de ressources en MÉTADONNÉES (pour le manifeste) et OCTETS
// (pour les membres du zip). Retourne { entries, members, skipped } :
//   - `entries` : les records sans `data`, avec un champ `member` en plus →
//     ce qui va dans `manifest.idb.resources` ;
//   - `members` : [{ member, data }] → ce qui va dans le zip ;
//   - `skipped` : nombre de records écartés faute d'`id`.
//
// Le nom de membre est `'resources/' + rec.id`, et rien d'autre. C'est un
// IDENTIFIANT : lui seul rattache les octets à leur entrée de manifeste, et
// s'il ne fait pas l'aller-retour à travers zipSync/parseZipCentralDirectory la
// ressource devient INATTEIGNABLE à l'import — le mode de défaillance des noms
// non-UTF-8 payé en clôture V-1. L'`id` est unique par construction (suffixe
// aléatoire) et en ASCII imprimable : structurellement sûr, contrairement à
// `rec.name`, rédigé par l'utilisateur ou le modèle, unicode arbitraire et
// collisionnant régulièrement. NE JAMAIS dériver le nom de membre de `rec.name` :
// le `member` est un détail de transport, le nom lisible continue de vivre dans
// `rec.name`, à l'intérieur du manifeste.
//
// Aucune déduplication n'est nécessaire ici, contrairement à `buildZipMemberName`
// (lot V-2) où les noms viennent du record : deux `id` ne collisionnent pas.
//
// Un record SANS `id` est écarté et compté, jamais passé sans membre : `id` est
// le keyPath du store, un tel record ne pourrait pas être réimporté (`put`
// jetterait), et l'import v1/v2 les filtre déjà.
// Un record sans octets (`data` absent) n'a PAS de `member` : cas licite.
function buildResourceMemberIndex(resources) {
  const list = Array.isArray(resources) ? resources : [];
  const entries = [];
  const members = [];
  let skipped = 0;
  for (const rec of list) {
    if (!rec || typeof rec.id !== 'string' || !rec.id) { skipped++; continue; }
    const meta = Object.assign({}, rec);
    delete meta.data;
    if (resourceDataShape(rec.data) === 'absent') {
      entries.push(meta);
      continue;
    }
    const member = 'resources/' + rec.id;
    meta.member = member;
    entries.push(meta);
    members.push({ member: member, data: rec.data });
  }
  return { entries: entries, members: members, skipped: skipped };
}

// ── État des lieux du stockage (Réglages › Données) ─────────────────
// L'occupation affichée est MESURÉE par MIAOU (somme exacte, ventilable par
// catégorie), pas lue dans `navigator.storage.estimate()`. De cette API on ne
// garde QUE `quota`.
//
// 🚨 Ne pas « rétablir » estimate().usage comme chiffre principal : c'est une
// régression déjà payée (2026-08-26). Cette valeur est délibérément quantifiée
// par le navigateur (anti-fingerprinting) et, sur un stockage best-effort, elle
// plafonne : mesuré sur une base réelle de 44,2 Mo, `usage` annonçait 30,4 Mo,
// et l'écriture d'une sonde d'1 Mo ne la faisait pas bouger (delta 0,0 Mo).
// Affichée comme total au-dessus d'un détail exact, elle produisait un rapport
// visiblement incohérent (détail > total). Le sens de l'écart avait d'ailleurs
// été supposé à l'envers : c'est le chiffre du navigateur qui est approximatif,
// la somme interne qui est exacte.
//
// Corollaire : le pourcentage se calcule sur la mesure interne rapportée au
// quota. Il minore légèrement l'occupation réelle de l'origine (index, overhead
// de sérialisation, caches hors MIAOU ne sont pas comptés) — assumé, et sans
// commune mesure avec l'erreur d'estimate().
//
// Coût : la mesure interne relit conversations, résumés et ressources. Le
// parcours des ressources se fait au CURSEUR (un record à la fois, GC-able)
// et non via `getAll()` qui matérialiserait tous les binaires en RAM d'un coup.
// Elle n'est déclenchée qu'à l'ouverture du drawer, jamais en fond.

// Poids d'une valeur localStorage. Pur : les chaînes JS sont UTF-16, mais ce
// qui est persisté est de l'UTF-8 — on mesure donc en octets UTF-8, cohérent
// avec la façon dont IDB et l'estimation du navigateur comptent.
function utf8ByteLength(str) {
  const s = String(str == null ? '' : str);
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xDC00 && next <= 0xDFFF) { n += 4; i++; continue; }
      n += 3;
    } else n += 3;
  }
  return n;
}

// Poids d'un enregistrement structuré (conversation, résumé, skill). La
// sérialisation JSON est une approximation du format interne d'IDB (structured
// clone), pas une mesure exacte — assumé, cf. l'écart documenté ci-dessus.
function recordByteLength(rec) {
  try { return utf8ByteLength(JSON.stringify(rec)); } catch (e) { return 0; }
}

// Somme des poids d'un lot d'enregistrements. Pure, testable.
function sumRecordBytes(records) {
  let n = 0;
  for (const r of (records || [])) n += recordByteLength(r);
  return n;
}

// Assemble le rapport final à partir des mesures brutes. Pure : toute
// l'arithmétique à risque est ici, donc testable. `estimate` n'est consulté que
// pour son `quota` — cf. la note en tête de section sur le rejet de son `usage`.
function buildStorageReport(parts, estimate) {
  const detail = {
    settings: parts.settings || 0,
    conversations: parts.conversations || 0,
    summaries: parts.summaries || 0,
    resources: parts.resources || 0,
    skills: parts.skills || 0,
    usageStats: parts.usageStats || 0,
  };
  let total = 0;
  for (const k of Object.keys(detail)) total += detail[k];
  const quota = (estimate && typeof estimate.quota === 'number') ? estimate.quota : null;
  return {
    detail: detail,
    measured: total,
    quota: quota,
    // Part du quota occupée par les données MIAOU, arrondie à l'entier. Assise
    // sur `measured` (exact), jamais sur estimate().usage. null si le
    // navigateur ne fournit pas de quota (Safari ancien, contexte non sécurisé)
    // ou s'il est nul — pas de division par zéro.
    percent: quota ? Math.round((total / quota) * 100) : null,
  };
}

// Poids cumulé des clefs `miaou-*` de localStorage HORS conversations et
// résumés (migrés en IDB au lot U ; d'éventuels reliquats non purgés ne sont
// pas comptés deux fois). Clef ET valeur pèsent dans le quota.
function measureLocalStorageBytes() {
  if (typeof localStorage === 'undefined') return 0;
  let n = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || k.indexOf('miaou-') !== 0) continue;
    if (k === CONV_KEY || k === SUMMARIES_KEY) continue;
    n += utf8ByteLength(k) + utf8ByteLength(localStorage.getItem(k) || '');
  }
  return n;
}

// Poids du store `resources`, mesuré au curseur : `size` porte déjà les octets
// utiles du blob (champ figé à l'écriture), on n'ajoute que la métadonnée.
// Aucun `getAll()` ici — cf. la note de coût en tête de section.
function measureResourcesBytes() {
  return openConvDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('resources', 'readonly');
      const req = tx.objectStore('resources').openCursor();
      let n = 0;
      req.onsuccess = function(e) {
        const cursor = e.target.result;
        if (!cursor) return;
        const rec = cursor.value;
        n += Number(rec && rec.size) || 0;
        n += utf8ByteLength(rec && rec.name || '') + utf8ByteLength(rec && rec.id || '');
        cursor.continue();
      };
      tx.oncomplete = function() { resolve(n); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    });
  });
}

function measureSkillsBytes() {
  return openConvDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('skills', 'readonly');
      const req = tx.objectStore('skills').getAll();
      let n = 0;
      req.onsuccess = function(e) { n = sumRecordBytes(e.target.result || []); };
      tx.oncomplete = function() { resolve(n); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    });
  });
}

// Point d'entrée unique de l'état des lieux. Jamais de rejet : une mesure
// partiellement indisponible (IDB inaccessible, estimate() absent) doit
// dégrader l'affichage, pas le casser.
async function collectStorageReport() {
  const settings = measureLocalStorageBytes();
  let conversations = 0, summaries = 0, resources = 0, skills = 0, usageStats = 0;
  try { conversations = sumRecordBytes(await readAllConversationsFromDB()); } catch (e) {}
  // Les suites écartées (lot BC) comptent avec leur conversation.
  try { conversations += sumRecordBytes(await readAllBranchRecords()); } catch (e) {}
  try { summaries = sumRecordBytes(await readAllSummariesFromDB()); } catch (e) {}
  try { usageStats = sumRecordBytes(await readAllUsageStats()); } catch (e) {}
  try { resources = await measureResourcesBytes(); } catch (e) {}
  try { skills = await measureSkillsBytes(); } catch (e) {}
  // Appelé pour son `quota` UNIQUEMENT (son `usage` est écarté, cf. la note en
  // tête de section) : l'appel n'est donc pas superflu, ne pas le retirer.
  let estimate = null;
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
    try { estimate = await navigator.storage.estimate(); } catch (e) {}
  }
  return buildStorageReport(
    { settings, conversations, summaries, resources, skills, usageStats },
    estimate
  );
}
