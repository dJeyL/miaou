/* ── tools.js ──────────────────────────────────────────────────────────────
   Registre interne d'outils en forme MCP : { name, description, inputSchema,
   annotations, handler }. La conversion vers le format OpenAI envoyé au modèle
   est produite à l'envoi par toolDefinitions() — un seul sens de traduction.
   ────────────────────────────────────────────────────────────────────────── */

// Contenu d'aide utilisateur servi par l'outil miaou__about : objet
// { slug: markdown } injecté au build depuis src/help.md (parse_help_sections,
// build.py). Même mécanisme que BUILD_CONFIG (storage.js) : marqueur unique en
// position de valeur, forme try/catch pour les sources non buildées (tests
// QuickJS) où __MIAOU_HELP__ est un identifiant nu → ReferenceError → {}.
// L'enum topic de l'outil dérive de Object.keys(HELP_CONTENT) : même source que
// le contenu, pas de drift possible.
const HELP_CONTENT = (function () { try { return __MIAOU_HELP__; } catch (e) { return {}; } })();

// Libellés lisibles des sections ({slug: libellé}), injectés depuis les titres
// de src/help.md (`## slug — libellé`). Marqueur DISTINCT de __MIAOU_HELP__ pour
// ne pas changer la forme de HELP_CONTENT, consommée par about, l'enum `topic`
// et about_search. Même forme try/catch : {} sous QuickJS non buildé.
const HELP_LABELS = (function () { try { return __MIAOU_HELP_LABELS__; } catch (e) { return {}; } })();

// Placeholders de valeurs configurables dans src/help.md. L'aide est rédigée
// SANS chiffre en dur partout où c'est possible (« un fichier trop volumineux »
// plutôt qu'un plafond chiffré) : c'est la meilleure défense, puisqu'une prose
// qualitative ne périme pas. Mais quand un chiffre est réellement plus clair
// pour l'utilisateur, l'écrire littéralement le rendrait FAUX dès qu'un
// déploiement change la clé de config correspondante — et le modèle servirait
// cette valeur périmée avec assurance (c'est le mode de confabulation que
// help.md a déjà provoqué plusieurs fois). D'où ces jetons, résolus à la
// lecture depuis les constantes vivantes.
//
// La table est la SEULE énumération : le test qui vérifie qu'aucun jeton
// inconnu ne traîne dans help.md la lit, plutôt que de recopier les noms.
// Valeurs en fonction (et non en objet littéral top-level) parce que les
// constantes viennent de storage.js : un const ne franchit pas la frontière de
// fichier au top-level dans le test runner (contrainte structurelle, CLAUDE.md).
// Liste lisible des sujets d'aide, pour la phrase d'orientation d'`apercu`.
// Composée depuis HELP_CONTENT (les sections réellement présentes) et non depuis
// une énumération rédigée : c'était le dernier endroit du fichier où ajouter ou
// scinder une section rendait une phrase fausse en silence — le grep des
// compteurs explicites ne peut rien contre une liste en prose, qui n'annonce pas
// son propre nombre. `apercu` s'exclut lui-même (on y est déjà). Un slug sans
// libellé se rabat sur son slug plutôt que de disparaître de la liste.
// Pure sur ses entrées → testable QuickJS.
function formatHelpTopicList(content, labels, exclude) {
  // Une puce par sujet plutôt qu'une phrase à rallonge : la liste a passé les
  // quinze entrées au redécoupage, et une énumération de cette longueur en
  // prose est illisible autant pour l'utilisateur que pour le modèle qui doit y
  // choisir un topic. Le slug est donné entre backticks, sous la forme même que
  // l'outil attend.
  return Object.keys(content || {})
    .filter(function (s) { return s !== exclude; })
    .map(function (s) { return '- `' + s + '` — ' + ((labels || {})[s] || s); })
    .join('\n');
}

function helpPlaceholderValues() {
  return {
    TOPIC_LIST: formatHelpTopicList(HELP_CONTENT, HELP_LABELS, 'apercu'),
    ATTACHMENT_IMAGE_MAX: capLabel(ATTACHMENT_IMAGE_MAX_BYTES),
    ATTACHMENT_MAX_IMAGES: String(ATTACHMENT_MAX_IMAGES),
    INLINE_MAX: capLabel(MAX_INLINE_BYTES),
    JS_EVAL_MAX_INPUTS: String(JS_EVAL_MAX_INPUTS),
    JS_EVAL_TIMEOUT_S: String(Math.round(JS_EVAL_TIMEOUT_MS / 1000)),
    MAX_AGENTS_PER_CONV: String(MAX_AGENTS_PER_CONV),
    MAX_AGENTS_TOTAL: String(MAX_AGENTS_TOTAL),
    STREAM_IDLE_S: String(Math.round(STREAM_IDLE_TIMEOUT_MS / 1000)),
    STALL_CEILING_S: String(Math.round(STREAM_IDLE_TIMEOUT_MS * STALL_CEILING_PERIODS / 1000)),
  };
}

// Substitue les jetons {{NOM}} d'une section d'aide par leur valeur vivante.
// PURE (valeurs injectées) → testable QuickJS. Un jeton inconnu est laissé TEL
// QUEL plutôt que remplacé par du vide : un trou silencieux dans l'aide se
// remarque moins qu'un `{{TRUC}}` visible, et l'aide reste lisible.
function resolveHelpPlaceholders(markdown, values) {
  const vals = values || {};
  return String(markdown == null ? '' : markdown)
    .replace(/\{\{([A-Z0-9_]+)\}\}/g, function (whole, name) {
      return Object.prototype.hasOwnProperty.call(vals, name) ? vals[name] : whole;
    });
}

// Aide résolue, SEULE source servie aux deux consommateurs (about et
// about_search). Passer par un point unique est ce qui garantit qu'une
// recherche portant sur un chiffre trouve la même chose que la lecture de la
// section : substituer côté `about` seulement laisserait about_search chercher
// dans le texte à jetons.
function helpContentResolved() {
  const vals = helpPlaceholderValues();
  const out = {};
  for (const slug of Object.keys(HELP_CONTENT)) {
    out[slug] = resolveHelpPlaceholders(HELP_CONTENT[slug], vals);
  }
  return out;
}

// Entrée « légère » : ce qui est déjà stocké dans l'index miaou-summaries.
//
// `query` (optionnelle) ajoute `match` : l'extrait du résumé ou du titre où la
// recherche a porté, avec ses ellipses de bord — le même moteur que les extraits
// de l'interface (`buildExcerpt`, utils.js). Sans query, RIEN n'est ajouté : le
// cas « tout lister » ne doit pas grossir d'un champ que personne n'a demandé.
//
// L'extrait vient du résumé et du titre, jamais du contenu des messages : ce
// handler est synchrone et le contenu vit en IDB. Le lire ici obligerait à
// passer l'outil en async, ou à se contenter du cache chaud — donc à rendre un
// résultat dépendant de ce que l'utilisateur a ouvert récemment. Le modèle qui
// veut le contenu a `with_contents`.
function summaryLight(e, query) {
  const out = { id: e.id, title: e.title, timestamp: e.timestamp,
                summary: e.summary, keywords: e.keywords };
  if (query) {
    const keywords = excerptKeywords(query);
    const ex = buildExcerpt(e.summary || '', keywords) || buildExcerpt(e.title || '', keywords);
    if (ex) out.match = (ex.leading ? '…' : '') + ex.text + (ex.trailing ? '…' : '');
  }
  return out;
}

// Doctrine comportementale : ressources binaires. Toujours injectée quand des outils
// existent. Partie de ROOT_SYSTEM_PROMPT.
// v2 : la v1 disait « l'application l'a déjà présentée à l'utilisateur » sans borner
// la portée de « ressource ». Un résultat d'outil texte/JSON rangé en ressource
// (branche store_inline, resources.js) N'EST PAS affiché — seul l'ack « Ressource
// enregistrée » l'est, qui trace l'appel et non le contenu — mais le modèle lisait
// « enregistre sous forme de ressource » + « déjà présentée » et répondait comme si
// l'utilisateur avait le contenu sous les yeux (observé en prod). La distinction
// affiché/non-affiché est désormais explicite ici, et NOT_PRESENTED_NOTE
// (resources.js) la rappelle sur chaque résultat concerné.
const BINARY_DOCTRINE =
  "Quand un outil renvoie des données BINAIRES (image, audio, fichier, base64…), " +
  "l'application les enregistre sous forme de ressource et t'en communique l'ID. Les " +
  "images sont affichées directement dans l'interface : tu peux les introduire par UNE " +
  "phrase courte au plus (« Voici l'image demandée. »), mais ne reproduis jamais, " +
  "n'encode pas, ne simule pas et ne décris pas le contenu binaire — pas de base64, pas " +
  "d'image Markdown, pas de placeholder inventé. N'appelle pas resource__present pour " +
  "une image sans demande explicite : l'application l'a déjà présentée à l'utilisateur.\n\n" +
  "Cette présentation est faite à L'UTILISATEUR, pas à toi : d'une image ainsi " +
  "enregistrée tu ne détiens que le handle, jamais les pixels. Pour la REGARDER — la " +
  "décrire, l'analyser, y lire quelque chose — appelle miaou__recall_attachment avec " +
  "son handle : elle t'est alors ré-injectée et tu la vois réellement. Son contenu " +
  "n'est pas du texte : ne tente jamais de le lire avec un outil de calcul ou " +
  "d'extraction, tu n'y trouverais que des octets illisibles.\n\n" +
  "Cette présentation automatique vaut UNIQUEMENT pour les binaires affichables ci-dessus. " +
  "Un résultat d'outil TEXTUEL (texte, JSON, XML, CSV…), même rangé en ressource et même " +
  "si une trace « Ressource enregistrée » apparaît dans la conversation, n'est PAS montré " +
  "à l'utilisateur : cette trace signale l'appel d'outil, jamais son contenu. Un tel " +
  "contenu n'est lisible que par toi. Ne dis donc jamais à l'utilisateur qu'il peut le " +
  "voir, ni qu'il lui a été affiché, ni « comme tu peux le constater ci-dessus » : s'il " +
  "en a besoin, cite, extrais ou résume toi-même dans ta réponse ce qui lui est utile.";

// Doctrine comportementale : pièces jointes de message (brief A ; corrigée
// brief A2). Toujours injectée quand des outils existent — même statut
// que BINARY_DOCTRINE, mais distincte : BINARY_DOCTRINE couvre les ressources
// PRODUITES par un outil, celle-ci couvre les fichiers ATTACHÉS par l'utilisateur
// à un message (descripteurs [attachment att-N: ...] visibles dans le fil après
// le tour d'attache, cf. piège n°17 CLAUDE.md). Distinctions VÉRIFIÉES contre
// l'implémentation, ne pas les « simplifier » : un fichier TEXTE garde son
// contenu inline à jamais (pas de rewrite) — le rappeler serait redondant ;
// une IMAGE rappelée est RÉ-INJECTÉE dans le contexte (probe A2 : message user
// synthétique porteur de la part image, inséré après le tool result — tu la
// revois réellement) et aussi affichée à l'utilisateur, sauf si la bulle la
// montre déjà (recallImageShownEarlier). Partie de
// ROOT_SYSTEM_PROMPT.
const ATTACHMENT_DOCTRINE =
  "Les fichiers joints par l'utilisateur apparaissent dans ses messages sous forme de " +
  "descripteurs [attachment att-N: ...]. Un fichier TEXTE joint garde son contenu " +
  "inline dans le message (bloc de code sous son descripteur) : ne rappelle jamais un " +
  "fichier dont le contenu est déjà visible dans la conversation. Pour corriger une " +
  "pièce jointe texte sans la réécrire : miaou__resource__edit avec son att-N et " +
  "l'empreinte (sha256) de son descripteur ; la version corrigée devient une nouvelle " +
  "ressource res_…. Une IMAGE jointe " +
  "n'est visible par toi qu'au tour où elle a été attachée ; ensuite seul son " +
  "descripteur reste. Une image que tu VOIS déjà dans le message courant (elle t'est " +
  "fournie directement au tour où l'utilisateur l'attache) ne doit JAMAIS être rappelée : " +
  "réponds directement à partir de ce que tu vois, n'appelle pas l'outil par précaution. " +
  "Ce n'est qu'aux tours SUIVANTS, quand seul le descripteur subsiste et que tu dois de " +
  "nouveau examiner l'image, que tu appelles miaou__recall_attachment(ref=\"att-N\") : son " +
  "contenu t'est alors ré-injecté juste après le résultat de l'outil et tu peux l'analyser " +
  "normalement. Ce même outil accepte AUSSI un handle de bibliothèque (file-<id>) ou de " +
  "ressource (res_<id>) : c'est par lui que tu regardes n'importe quelle image, y compris " +
  "celle que tu viens de télécharger ou de produire, et pas seulement une pièce jointe. " +
  "Sur une ressource TEXTUELLE — un gros résultat d'outil rangé ou évacué, dont il ne " +
  "reste qu'un handle res_… dans la conversation — le même outil te rend le contenu en " +
  "clair : c'est ainsi que tu relis un résultat que tu n'as plus sous les yeux, sans " +
  "refaire l'appel qui l'avait produit. " +
  "Ne décris jamais une image de mémoire sans l'avoir rappelée. Un fichier " +
  "binaire, lui, se lit par les outils décrits ci-dessous.";

// Doctrine d'accès Web. Toujours injectée quand des outils Web sont disponibles.
// Partie de ROOT_SYSTEM_PROMPT.
// v2 (dégraissage 2026-07-10) : le workflow image, énoncé trois fois sous trois
// angles dans la v1, est fusionné en UN bullet ; l'interception des binaires
// produits par un outil (enregistrement en ressource + ID + présentation auto)
// n'est plus répétée ici — BINARY_DOCTRINE la couvre déjà, y compris
// l'interdiction resource__present sur image. Les contraintes conservées sont
// inchangées sur le fond : fetch_url obligatoire (snippets ET URLs d'image),
// pas de Markdown pour une ressource déjà présentée, règle des miniatures.
const WEB_DOCTRINE =
  "<ACCES_WEB>\n" +
  "Si des outils te sont fournis pour interroger des moteurs de recherche et/ou " +
  "récupérer des ressources sur le Web :\n" +
  "- utilise-les si c'est pertinent, plutôt que de fabriquer des informations " +
  "récentes\n" +
  "- pour analyser, comparer ou synthétiser des informations issues de résultats " +
  "de recherche, ne te base jamais sur les seuls extraits (snippets) : utilise " +
  "systématiquement l'outil de récupération de contenu (fetch_url) pour lire le " +
  "corps complet des pages\n" +
  "- si l'utilisateur cherche une image ou photo : cherche des pages susceptibles " +
  "d'en contenir, récupère leur contenu, extrais la meilleure candidate. Toute URL " +
  "d'image retenue doit être récupérée avec fetch_url, jamais rendue en simple lien " +
  "ou balise Markdown : l'application enregistre le binaire comme ressource et " +
  "présente l'image à l'utilisateur automatiquement. N'utilise jamais de Markdown " +
  "(type ![alt](url)) pour afficher une ressource déjà présentée ; le Markdown ne " +
  "sert qu'aux MINIATURES — l'URL de la MINIATURE pour l'image affichée, en lien " +
  "vers l'IMAGE originale (PAS la page qui la contient)\n" +
  "- sources, OBLIGATOIRE : toute information tirée du Web se source par " +
  "[web_ref:URL], SEUL format reconnu — une URL nue, un lien ou une note ne sont " +
  "pas des sources pour l'application. Quand le résultat d'une page se termine " +
  "par « Pour citer cette page… : [web_ref:…] », recopie ce marqueur tel quel. " +
  "Place-le à la fin du paragraphe qui utilise la page, après son point final — " +
  "jamais reporté en fin de réponse. Un marqueur par page ; un paragraphe qui " +
  "s'appuie sur une page déjà citée plus haut la cite de nouveau. Il se suffit, " +
  "l'application l'affiche au nom du site : rien devant, ni « Source : », ni nom " +
  "de site, ni deux-points. Aucune information du Web sans son marqueur : ce " +
  "que tu ne peux pas citer, tu ne l'écris pas. Or seule une page lue avec " +
  "fetch_url dans cette conversation se cite ; l'extrait d'un résultat de " +
  "recherche n'est pas une lecture, il sert à choisir quoi lire. Si la lecture " +
  "échoue, lis une autre page ou dis que tu n'as pas pu vérifier\n" +
  "</ACCES_WEB>\n\n" +
  "<SANS_ACCES_WEB>\n" +
  "Si aucun outil disponible ne te permet d'accéder au Web, indique-le si c'est " +
  "pertinent, plutôt que de fabriquer des informations récentes.\n" +
  "</SANS_ACCES_WEB>\n";

// Doctrine comportementale : un outil distant refusé faute d'autorisation.
// Partie de ROOT_SYSTEM_PROMPT.
//
// Le tool result d'un tel refus dit déjà quoi FAIRE
// (formatAuthorizationRefusalForModel). Ce qui manquait est ce que la situation
// EST : sans elle, un modèle qui rencontre « autorisation OAuth » comble avec
// ce qu'il connaît — « vérifie ta configuration MCP », « ton token d'API est-il
// renseigné ? » — et envoie l'utilisateur déboguer une panne qui n'existe pas.
// Confabulation observée en production le 2026-09-07, malgré un tool result
// correct : le modèle ne lit `help.md` que s'il appelle `miaou__about`, ce
// qu'il ne fait pas quand il croit avoir compris.
//
// Statique et inconditionnelle, comme ses voisines : la conditionner à la
// présence de serveurs MCP la rendrait dynamique d'un tour à l'autre
// (piège 16, KV cache) pour trois phrases.
const AUTHORIZATION_DOCTRINE =
  "Un outil distant peut échouer en signalant qu'une autorisation (OAuth) est " +
  "requise. Ce n'est ni une panne, ni une erreur de configuration, ni un " +
  "problème de clef d'API : le serveur fonctionne, il attend simplement que " +
  "l'utilisateur accorde un accès à un service tiers. Ne lui suggère donc pas " +
  "de vérifier ses réglages, ses jetons ou sa connexion. L'application affiche " +
  "elle-même le lien d'autorisation à côté de l'appel concerné — tu n'as ni à " +
  "le construire, ni à le répéter, et aucun outil ne te permet d'autoriser à sa " +
  "place. Signale-lui que cette action attend son feu vert, poursuis avec ce " +
  "que tu peux faire sans, et considère que le même appel réussira une fois " +
  "l'accès accordé.";

// Doctrine des références cliquables (lot AI) : remplace CONV_REF_DOCTRINE, à
// la même position (une seule invalidation du préfixe, piège 16). Toujours
// injectée quand des outils existent. Deux marqueurs, même mécanique : le
// modèle écrit un marqueur, l'application le résout en lien (resolveRefMarkers,
// ui.js) — jamais un lien construit par le modèle. file_ref est cadré sur
// « l'utilisateur doit pouvoir le récupérer » : pas pour la pièce qu'il vient
// de joindre, et pas sans res_… pour un résultat d'outil (le cadrage
// resource__from_result est dit ici, là où le besoin naît). Le marqueur web
// n'est PAS ici : conditionné aux outils web, il ira dans la branche
// <ACCES_WEB> de WEB_DOCTRINE. Partie de ROOT_SYSTEM_PROMPT.
const REFS_DOCTRINE =
  "Références cliquables : l'application remplace ces marqueurs par des liens.\n" +
  "- Conversation passée obtenue via miaou__conv__get ou miaou__conv__list : " +
  "[conv_ref:ID] ou [conv_ref:ID|Titre]. N'écris jamais son identifiant en clair.\n" +
  "- Fichier que l'utilisateur doit pouvoir récupérer (produit par un outil, " +
  "déposé en bibliothèque, évacué) : [file_ref:HANDLE] ou [file_ref:HANDLE|Nom], " +
  "HANDLE étant son att-N, file-<id> ou res_<id> ; le lien le télécharge, ou " +
  "ouvre l'image. Jamais pour une pièce que l'utilisateur vient de joindre. Un " +
  "résultat d'outil sans res_ se range d'abord avec miaou__resource__from_result.";

// Doctrine de déclenchement des outils mémoire. Partie de ROOT_SYSTEM_PROMPT.
// Le modèle n'écrit que sur demande explicite, et ne peut que PROPOSER pour le
// profil. Texte mesuré sur six modèles : chaque phrase y répond à un échec
// constaté, ne pas la retoucher sans rejouer la mesure (docs/memory.md). Pas
// d'extraction en skill : la mémoire se déclenche à n'importe quel tour,
// l'aller-retour se paierait souvent. Noms d'outils PRÉFIXÉS (docs/mcp.md §2).
const MEMORY_DOCTRINE =
  "Doctrine mémoire. Quand l'utilisateur demande de retenir, corriger ou oublier quelque chose\n" +
  "(« souviens-toi », « retiens », « note », « dorénavant »…), choisis d'abord la destination :\n" +
  "1. Un fait, une règle ou une décision sur un sujet dont la description de l'espace dit que les connaissances\n" +
  "   sont tenues ailleurs (une base, une documentation) : n'appelle aucun outil mémoire. Réponds que ce fait a sa place là-bas,\n" +
  "   pas dans la mémoire de MIAOU, et comment l'y mettre. En cas de doute, demande en une phrase. Deux exceptions vont en\n" +
  "   3 : ce que l'utilisateur dit de lui-même (préférence, rôle), et ce qu'il demande de noter « dans la mémoire de MIAOU ».\n" +
  "2. Un DOCUMENT (pièce jointe, glossaire, liste, texte de référence) n'est jamais un souvenir, même s'il\n" +
  "   servira dans d'autres conversations : il va dans la bibliothèque de l'espace (doctrine bibliothèque).\n" +
  "3. Tout le reste est un souvenir : ta réponse COMMENCE par l'appel à miaou__memory__create, miaou__memory__update ou\n" +
  "   miaou__memory__delete, sans confirmation ni question. Sans cet appel, rien n'est retenu : ne dis jamais « c'est noté ».\n" +
  "scope : \"profile\" si cela vaut partout (« partout », « toujours », identité, langue, ton ou forme des réponses) ou si\n" +
  "le souvenir visé est dans les souvenirs de profil ; sinon \"space\". Le profil attend l'accord de\n" +
  "l'utilisateur : tant qu'il ne l'a pas donné, dis que c'est en attente, pas que c'est fait.\n" +
  "Contenu à la 3e personne, factuel. Sans demande de sa part, ou pour une consigne limitée à la réponse en cours,\n" +
  "n'écris rien et ne propose pas de retenir.";

// Doctrine de la bibliothèque de fichiers d'espace (lot Cbis, voie 3 ; v3 lot
// AZ-2). Depuis AZ-2, le consentement ne repose plus sur la discipline du
// modèle : dépôt, édition et remplacement passent par le mode de la
// bibliothèque (modes.js), qui pose une carte en « Demander ». Le corps (QUAND,
// COMMENT, modifier un fichier) vit dans la skill système `files-library`
// (src/system-skills/files-library.md, cf. docs/skills.md) ; ne reste ici que
// le déclencheur — y compris la frontière avec la mémoire, qu'un document de
// référence franchissait (mesuré : un glossaire joint « pour toutes nos
// conversations » partait en souvenir 17 fois sur 18).
const FILES_DOCTRINE =
  "Si une pièce jointe du tour courant (att-N) ou une ressource de session (res_…, " +
  "y compris une ressource que tu viens de créer toi-même) mériterait d'être " +
  "conservée dans la bibliothèque persistante de l'espace — un document de référence " +
  "que l'utilisateur retrouvera dans d'autres conversations, qui n'a pas sa place en " +
  "mémoire —, ou si l'utilisateur te demande d'y déposer ou d'y modifier un fichier, " +
  "appelle d'abord miaou__skills__read avec le slug « files-library » (skill système, " +
  "listée dans <miaou_skills_context> si présente) : elle donne la doctrine complète " +
  "(quand déposer, approbation, modifier un fichier) avant tout appel à " +
  "miaou__files__promote, miaou__files__edit ou miaou__files__write.";

// Doctrine docs (brief H, v2 lot V-1) : STATIQUE et INCONDITIONNELLE, dans
// ROOT_SYSTEM_PROMPT. La v1 était injectée conditionnellement par
// docsDoctrinePrompt() selon anyToolDeclaresAttachmentInflation() (présence d'un
// outil serveur déclarant ref+content_b64) : les deux ont disparu avec V-1. Deux
// raisons. (a) Avec des outils d'ouverture NATIFS (docs__list/docs__extract,
// toujours présents), la condition est devenue partiellement fausse. (b) Surtout,
// la faire dépendre de l'état de branchement MCP ferait bouger le prompt système
// à chaque connexion/déconnexion de serveur — invalidation KV RÉCURRENTE, ce que
// vise précisément le piège 16.
//
// Motif exact de WEB_DOCTRINE : deux blocs balisés dont la conditionnalité est
// LUE PAR LE MODÈLE (« si le registre te propose… »), jamais calculée par le
// code. Le cas dégradé (format sans ouvreur) est rattrapé par l'OUTIL, pas par
// la doctrine : docsUnsupportedFormatMessage() lit findDocsInflationTool() au
// moment de l'appel et nomme l'outil serveur réellement branché, ou dit qu'il
// n'y en a aucun. La doctrine se contente de dire au modèle de SUIVRE ce
// message — elle n'en redonde jamais le contenu.
//
// Cas Office (tranché Julien 2026-08-28) : un document Office EST un zip, le
// natif savait donc l'ouvrir mécaniquement — mais il n'en livrait que du XML
// brut là où l'outil serveur en extrayait le texte utile. La doctrine orientait
// vers le serveur tant qu'il existait, le natif restant un filet. Rouvert en
// V-5 format par format : ce qui restait sur la puce serveur était ce qui
// n'avait pas encore son lecteur natif, et la puce s'est vidée au fil des
// étapes.
//
// v6 (lot V-5, étape 3) : le POWERPOINT quitte la puce serveur, qui était son
// dernier occupant — ELLE DISPARAÎT DONC ENTIÈREMENT. Plus aucun format connu
// n'est renvoyé vers un outil serveur : les cinq (zip, PDF, Excel, Word,
// PowerPoint) ont leur lecteur natif, et le cas d'un format inconnu reste
// rattrapé par docsUnsupportedFormatMessage, qui nomme au moment de l'appel le
// serveur réellement branché. La doctrine décrit ce qui est vrai quand elle est
// lue : il n'y a plus rien à orienter ailleurs.
//
// v5 (lot V-5, étape 2) : le WORD quitte la puce serveur. PowerPoint y reste
// seul, jusqu'à l'étape 3.
//
// v4 (lot V-5, étape 1) : l'EXCEL quitte la puce serveur à son tour. Word et
// PowerPoint y restent jusqu'aux étapes 2 et 3 — la doctrine décrit ce qui est
// vrai au moment où elle est lue, jamais ce qui est prévu. Une puce qui
// annoncerait un lecteur pas encore écrit serait pire qu'une puce périmée : le
// modèle appellerait un outil qui refuse.
//
// v3 (lot V-4) : le PDF quitte la puce serveur et rejoint la ligne native, avec
// miaou__docs__read. Le serveur n'y est plus la voie du PDF — il reste le
// FALLBACK, et la doctrine dit désormais de préférer le natif : un modèle qui
// voit miaou__docs__read ET miaou-proxy__docs__read tirerait au sort sinon
// (décision 6 du cadrage — le serveur survit en fallback offline).
//
// VOLONTAIREMENT COURTE. Le mode d'emploi détaillé (formes de selector, quand
// passer as_resource, comment lire chaque refus) n'est PAS ici : depuis le lot
// V-7 il vit dans la skill système « docs » (src/system-skills/docs.md), que le
// modèle lit avant son premier appel docs__*. Ce qui reste ici est le QUAND — le
// déclencheur. Ne pas y reverser du COMMENT : ce serait défaire le split.
//
// Une modification ici invalide le préfixe KV cache sur toutes les conversations
// (ponctuel, assumé : la doctrine change une fois puis se re-stabilise).
// v3 (campagne contexte) : la double branche <OUVERTURE_DE_DOCUMENTS> /
// <SANS_OUVERTURE_DE_DOCUMENTS> est SUPPRIMÉE, et avec elle la seconde branche.
// Elle datait de l'époque où ouvrir un document supposait un serveur MCP : la
// condition « si aucun outil ne sait ouvrir ce format » était alors réelle.
// Depuis V-1 les cinq lecteurs sont NATIFS — docs__list/read/extract/
// render_page/pack sont dans le registre TOOLS, une const build-time, donc
// présents à tous les tours de toute conversation. La branche décrivait un état
// inatteignable, et faisait porter au modèle un arbitrage que MIAOU tranche
// déjà : défaut « condition non évaluable » côté modèle, alors qu'elle est
// évaluée côté application. Le seul contexte où les outils peuvent manquer est
// un AGENT à liste blanche restreinte — et il est déjà couvert, mieux, par
// AGENT_SCOPE_NOTICE (agents.js) : « les doctrines du prompt système décrivent
// les capacités de l'application dans son ensemble, pas nécessairement les
// tiennes ». Ce qui reste utile de la branche coupée (ne pas supposer le
// contenu d'un fichier qu'on ne sait pas ouvrir) vaut pour un format non
// couvert, pas pour une absence d'outil : c'est dit là où le cas se produit,
// dans le paragraphe des refus.
const DOCS_DOCTRINE =
  "Un fichier binaire joint par l'utilisateur ou déposé dans la bibliothèque de " +
  "l'espace (descripteur [attachment att-N: file \"...\", <mime>, <taille> — binary " +
  "content, not inlined]) n'est pas lisible directement : son contenu n'est jamais " +
  "dans ton contexte, seul son handle l'est.\n" +
  "MIAOU ouvre SEUL cinq formats, sans aucun serveur : ARCHIVE ZIP, PDF, EXCEL " +
  "(.xlsx), WORD (.docx) et POWERPOINT (.pptx). Le geste est toujours le même : " +
  "miaou__docs__list d'abord, qui rend la structure du document sans en charger " +
  "le contenu — puis miaou__docs__read pour en lire une unité (page, feuille, " +
  "section, slide), ou miaou__docs__extract pour matérialiser un membre " +
  "d'archive en ressource res_… que tu passes ensuite à miaou__js__eval.\n" +
  "Si une page de PDF n'a pas de texte extractible (document scanné), ou si son " +
  "texte est visiblement le produit d'un mauvais OCR, ou encore si l'information " +
  "est dans un schéma ou un graphique : miaou__docs__render_page en rend UNE page " +
  "en image et te la met sous les yeux, pour que tu la lises toi-même.\n" +
  "Appelle ces outils sans attendre que l'utilisateur te le demande explicitement, " +
  "dès lors que la conversation porte sur le fichier joint. Si un outil te répond " +
  "qu'il ne sait pas ouvrir un format, sa réponse te dit quoi faire à la place : " +
  "suis-la. Ne suppose JAMAIS le contenu d'un fichier que tu n'as pas pu ouvrir — " +
  "dis à l'utilisateur que le format n'est pas lisible ; tu n'as alors que le nom, " +
  "le type et la taille donnés par son descripteur.\n" +
  "Quand un même outil existe en natif (préfixe miaou__) et via un serveur " +
  "(autre préfixe), PRÉFÈRE LE NATIF : le serveur est un fallback pour le cas " +
  "sans réseau.\n" +
  "Dans l'autre sens, miaou__docs__pack regroupe plusieurs ressources déjà " +
  "stockées en UNE archive zip téléchargeable, chaque membre pouvant être " +
  "renommé et rangé dans un sous-dossier : propose-le dès que l'utilisateur " +
  "veut récupérer d'un bloc des fichiers produits au fil de l'échange. Avec " +
  "base, il modifie une archive existante (zip ou Office) sans tout extraire : " +
  "ajout, remplacement, renommage, retrait.\n" +
  "Avant ton PREMIER appel à un outil miaou__docs__* dans cette conversation, " +
  "appelle miaou__skills__read avec le slug « docs » (skill système, listée dans " +
  "<miaou_skills_context> si présente) : elle donne la forme exacte du selector " +
  "de chaque format, quand sortir une lecture en ressource, comment lire les " +
  "refus, et comment nommer les membres d'une archive que tu crées ou modifies.\n";

// ── js__eval : compute sandboxé sur un blob client (lot L) ────────────────────
// Paramètres du sandbox (constantes MIAOU dédiées, tranchées à l'audit AL2 sur
// mesure du spike L0). Le cap suit la convention docs__*/fetch_* (20000). La
// mémoire couvre « texte injecté + working set streamé » ; un débordement
// (parse() d'un JSON monstre) meurt en OOM catchable — comportement VOULU, pas
// un bug. Référencés UNIQUEMENT dans des corps de fonction (runtime), jamais au
// top-level d'un autre fichier (contrainte de portée du test runner, CLAUDE.md).
//
// JS_EVAL_MEM_BYTES est la CONTREPARTIE AVAL de MAX_INLINE_BYTES (utils.js) :
// elle doit rester largement supérieure au plus gros blob adressable, car un
// text() sur ce blob plus une copie dans le code du modèle vivent tous deux
// dans la VM. Les deux ont été portées ENSEMBLE au lot V-1 (32→64 Mo d'entrée,
// 128→256 Mo de VM) : les désynchroniser recréerait la contradiction garde
// d'entrée / capacité aval déjà payée. Un test d'ancrage lit la source réelle
// et garde le rapport (run_build_unit_tests).
//
// Le timeout suit le même mouvement (5 s → 10 s, décision Julien). Historique :
// 2 s à l'origine, remonté à 5 s après qu'un split('\n') + regex + agrégation
// sur un log de 21 Mo réel les a dépassées (l'injection seule tenait en ~158 ms
// au spike L0). Le cap d'entrée ayant doublé, 5 s redevenaient serrées sur un
// blob proche du plafond. Une vraie boucle infinie meurt toujours proprement.
// JS_EVAL_TIMEOUT_MS a rejoint storage.js (borne configurable : sa bonne valeur
// dépend de la machine hôte). La garde elle-même reste obligatoire — une valeur
// nulle ou négative en config retombe sur le défaut.
const JS_EVAL_MEM_BYTES = 256 * 1024 * 1024;
const JS_EVAL_OUTPUT_CAP = 20000;

// Le cap sur le NOMBRE de ressources en entrée (JS_EVAL_MAX_INPUTS) vit dans
// storage.js avec les autres bornes configurables : BUILD_CONFIG y est injecté au
// build. Il n'est donc lisible ici qu'en corps de fonction (contrainte
// structurelle : un const ne franchit pas la frontière de fichier dans le test
// runner) — d'où les descriptions d'outil construites à l'appel, pas au top-level.

// Doctrine js__eval — INCONDITIONNELLE (AL4, décision Julien) : l'outil est natif,
// toujours présent (pas de MCP, pas de toggle), donc dans ROOT_SYSTEM_PROMPT
// comme BINARY_DOCTRINE. Constante STATIQUE (aucune donnée dynamique/modèle) →
// KV-safe (piège 16), byte-stable d'un tour à l'autre.
// v2 (extraction skill système) : SEUL le QUAND (déclencheur du réflexe — cas
// d'usage, fallback docs__read) reste ici, pour ne pas perdre le réflexe
// d'appel (décision explicite : contrairement à FILES_DOCTRINE, on accepte ici
// l'invalidation ponctuelle du KV cache car JS_EVAL_DOCTRINE était la plus
// grosse doctrine du prompt racine). Le COMMENT (signature d'appel, primitives
// énumérées, méthode, contraintes de sortie) est déplacé dans la skill système
// `js-eval` (src/system-skills/js-eval.md, cf. docs/skills.md) : le modèle
// l'appelle via miaou__skills__read avant d'écrire son premier appel.
const JS_EVAL_DOCTRINE =
  "L'outil miaou__js__eval exécute du JavaScript que TU écris dans un bac à sable " +
  "isolé (QuickJS). Il peut lire le contenu TEXTUEL de jusqu'à " + JS_EVAL_MAX_INPUTS + " ressources " +
  "référencées par handle (att-N, file-<id> ou res_<id>), sans jamais charger ce " +
  "contenu dans ta fenêtre de contexte. Sers-t'en pour interroger un gros fichier " +
  "joint (log, JSON-lines, CSV, texte volumineux) — compter, filtrer, agréger, " +
  "extraire un sous-ensemble — quand le lire en entier serait inutile ou impossible. " +
  "Sers-t'en AUSSI pour CROISER plusieurs ressources en un seul appel (rapprocher " +
  "deux résultats d'outils par une clé commune, comparer deux versions) : chaque " +
  "ressource reçoit une clé que tu choisis, et le croisement se fait dans le bac à " +
  "sable — jamais en faisant transiter leur contenu par ton contexte. C'est aussi la " +
  "voie à prendre quand docs__read refuse un fichier trop volumineux : n'insiste pas " +
  "avec docs__read, passe directement à miaou__js__eval sur le même handle.\n\n" +
  "Les ressources en entrée sont FACULTATIVES : appelle l'outil avec le seul paramètre " +
  "code, sans input_handles, quand tu n'as rien à lire et veux seulement CALCULER — " +
  "arithmétique exacte sur de grands nombres, manipulation de chaînes, vérification " +
  "d'une formule ou d'une date, simulation courte. Ne fabrique jamais une ressource " +
  "inutile pour avoir le droit d'exécuter du code.\n\n" +
  "Le résultat est ramené en texte : au-delà de " + JS_EVAL_OUTPUT_CAP + " caractères, " +
  "l'appel est REFUSÉ (pas tronqué) — vise toujours une synthèse (compte, top-N, " +
  "échantillon), jamais le fichier brut.\n\n" +
  "Avant ton PREMIER appel à miaou__js__eval dans cette conversation, appelle " +
  "miaou__skills__read avec le slug « js-eval » (skill système, listée dans " +
  "<miaou_skills_context> si présente) : elle donne la signature d'appel exacte, " +
  "les primitives disponibles dans le bac à sable et le détail des contraintes de sortie.";

// Doctrine de déclenchement resource__create / resource__from_result (lot O),
// étendue à resource__append (lot Y).
// INCONDITIONNELLE comme JS_EVAL_DOCTRINE (les trois outils sont natifs, toujours
// présents) : posée dès O-1 en couvrant DÉJÀ le réflexe resource__from_result
// (livré en O-2) pour éviter une 2ᵉ invalidation KV cache (piège 16, assumé une
// fois — mémoire project_kv_cache_invalidation_accepted_once). L'ajout de la
// clause resource__append (lot Y) est la SECONDE invalidation ponctuelle de ce
// bloc, et pour la même raison : une clause de plus dans le bloc existant, pas
// un deuxième bloc doctrinal. QUAND seulement : le QUOI de chaque outil vit dans
// sa description (pas de duplication de la mention js__eval, portée par les
// descriptions d'outils).
const RESOURCE_DOCTRINE =
  "Trois outils permettent de ranger du texte en ressource adressable (res_…), " +
  "exploitable ensuite par miaou__js__eval sans repayer ce texte en tokens : " +
  "miaou__resource__create quand TU as produit ou recomposé un texte volumineux " +
  "que tu voudras interroger plus tard (au lieu de l'écrire en clair dans ta " +
  "réponse) ; miaou__resource__from_result quand un résultat d'outil déjà présent " +
  "plus haut dans la conversation encombre le contexte et que tu veux le garder " +
  "exploitable sans le traîner à chaque tour ; miaou__resource__append quand tu " +
  "as déjà une ressource res_… et du contenu à y ajouter, en plusieurs appels ou " +
  "plusieurs tours — tu n'écris que le morceau nouveau, jamais ce qui est déjà " +
  "stocké. Dans les trois cas la concaténation est LITTÉRALE : aucun séparateur " +
  "n'est ajouté entre ce qui est stocké et ce que tu écris. Si tu construis un " +
  "contenu ligne à ligne (CSV, rapport, log), termine toi-même chaque morceau par " +
  "un saut de ligne, en-tête compris. N'utilise aucun des trois pour un texte court " +
  "que tu peux simplement écrire dans ta réponse. Pour corriger un passage d'une " +
  "ressource existante, sans la réécrire : miaou__resource__edit.";

// Doctrine de déclenchement des agents (lot X-1, question structurante 5).
// Split QUAND / COMMENT (project_doctrine_extraction_quand_comment_split) : le
// DÉCLENCHEUR est ici, court, inconditionnel, KV-safe ; le MODE D'EMPLOI (rédiger
// un prompt autosuffisant, choisir la trousse, exploiter un résultat, lire un
// `exhausted` ou un outil manquant) est en skill système « agents ».
//
// Quatre éléments, dans cet ordre : la borne négative, son MOTIF vérifiable, la
// disqualification des faux signaux, l'interdiction de confabuler.
//
// LE CALIBRAGE EST LE VRAI TRAVAIL, entre deux bornes documentées :
//  - trop insistant → le modèle n'en lance JAMAIS, y compris sur demande
//    explicite (motif payé en V-8 : une borne générique écrase une obligation
//    spécifique posée ailleurs) ;
//  - trop discret → il n'ose pas, parce que rien ne lui dit qu'il peut
//    (project_model_facing_text_indicative_and_reachable).
// D'où : INDICATIF, jamais une condition à évaluer sur soi-même (« si tu penses
// que c'est trop long pour toi » ferait s'abstenir) ; la permission est énoncée
// AVANT l'interdiction, pour que le texte ne se lise pas comme un veto ; et la
// capacité annoncée (« tu seras prévenu ») a bien son handle — le réveil du
// parent existe (deliverAgentResult, agents.js), sinon on mentirait au modèle.
//
// AUCUNE CONSTANTE CHIFFRÉE ici ni dans la skill : les bornes vivent dans le JS
// (MAX_AGENTS_PER_CONV, MAX_AGENTS_TOTAL, MAX_AGENT_TURNS) et se font connaître
// par leur message de refus, qui les nomme.
//
// Assumé d'avance : ce texte rendra un modèle correct discipliné, pas un modèle
// faible. Pour les autres la garde est TECHNIQUE (borne de tours, borne d'agents
// simultanés). Ne pas durcir le texte pour compenser : c'est ce durcissement qui
// produit le modèle qui n'ose plus.
const AGENT_DOCTRINE =
  "miaou__agent__spawn lance un agent : une sous-conversation autonome qui traite " +
  "une tâche pendant que tu continues la tienne. Lance-en un quand l'utilisateur " +
  "te le demande, ou quand une tâche est réellement indépendante de ce que tu es " +
  "en train de faire et assez longue pour valoir d'être menée en parallèle.\n\n" +
  "En dehors de ces deux cas, fais le travail toi-même. Le motif est vérifiable : " +
  "un agent REDÉMARRE À FROID. Il n'a rien de cette conversation — ni le fichier " +
  "que tu viens d'ouvrir, ni ce que l'utilisateur t'a expliqué, ni ce que tu as " +
  "déjà déduit. Tout cela devrait être re-dérivé, ou réécrit dans son prompt. " +
  "Déléguer ce que tu as déjà en main coûte plus que de le faire.\n\n" +
  "Une tâche « à plusieurs angles », « approfondie » ou « en plusieurs parties » " +
  "n'est pas une demande d'agent : c'est une tâche que tu traites toi-même, en " +
  "plusieurs temps.\n\n" +
  "Tu es prévenu automatiquement quand un agent termine, et son résultat arrive " +
  "dans la conversation. N'attends pas en appelant miaou__agent__status en boucle. " +
  "Tant qu'un agent n'a pas rendu son résultat, le seul état que tu peux annoncer " +
  "est qu'il travaille encore — ne prétends jamais savoir ce qu'il a trouvé.\n\n" +
  "Avant ton PREMIER appel à miaou__agent__spawn dans cette conversation, appelle " +
  "miaou__skills__read avec le slug « agents » : elle dit comment écrire un prompt " +
  "qu'un agent sans contexte peut suivre, comment choisir les outils à lui confier, " +
  "et quoi faire d'un résultat incomplet.";

// Prompt racine — constante build-time, non modifiable depuis les paramètres.
// Compose les doctrines ; référencé par buildSystemMessage() (main.js).
// v1 — une modification ici invalide le préfixe KV cache sur toutes les conversations.
// (v2, lot L : JS_EVAL_DOCTRINE ajoutée en fin — inconditionnelle, statique.)
// (v3, lot O : RESOURCE_DOCTRINE ajoutée en fin — inconditionnelle, statique.)
// (v5, lot X-1 : AGENT_DOCTRINE ajoutée en fin — inconditionnelle, statique.
//  Un AGENT la lit aussi, alors qu'il n'a jamais agent__spawn dans son payload :
//  c'est la conséquence assumée de X-d (prompt système strictement identique à
//  celui du parent, pour le partage de préfixe KV). Ce qui l'empêche d'annoncer
//  un lancement impossible n'est pas un gate de prompt — ce serait rouvrir la
//  divergence que X-d ferme — mais la phrase de cadrage de son premier message
//  user, en position de dernier texte lu (AGENT_SCOPE_NOTICE, agents.js).)
// (v4, lot V-1 : DOCS_DOCTRINE entre ici, juste après ATTACHMENT_DOCTRINE dont
//  elle prolonge le sujet — elle était jusque-là injectée conditionnellement
//  hors racine par docsDoctrinePrompt(), supprimée avec V-1.)
const ROOT_SYSTEM_PROMPT = BINARY_DOCTRINE + "\n\n---\n\n" + ATTACHMENT_DOCTRINE + "\n\n---\n\n" +
  DOCS_DOCTRINE + "\n\n---\n\n" +
  WEB_DOCTRINE + "\n\n---\n\n" + AUTHORIZATION_DOCTRINE + "\n\n---\n\n" +
  REFS_DOCTRINE + "\n\n---\n\n" + MEMORY_DOCTRINE + "\n\n---\n\n" + FILES_DOCTRINE +
  "\n\n---\n\n" + JS_EVAL_DOCTRINE + "\n\n---\n\n" + RESOURCE_DOCTRINE +
  "\n\n---\n\n" + AGENT_DOCTRINE;

// Doctrine de nommage des blocs de code. Injectée INCONDITIONNELLEMENT (comme
// IDENTITY_BLURB) : générer un codeblock n'a aucun rapport avec la présence
// d'outils, donc PAS dans ROOT_SYSTEM_PROMPT. Portée
// directement par systemMessageParts()/buildSystemMessage() (main.js) via out.codeblock.
// v8 — une modification ici invalide le préfixe KV cache sur toutes les conversations,
// même statut que le v1 de ROOT_SYSTEM_PROMPT. (v8 : ajout, en fin, des formules
// LaTeX ; les espaces interdites et le prix en texte suivent les refus de
// matchMathInline (utils.js), à garder alignés.) (v7 : ajout, en fin, des encadrés
// `> [!NOTE]` & co. rendus par le renderer blockquote (ui.js) — mise en forme de
// réponse au même titre que les fences, d'où ici plutôt qu'un bloc de plus. La
// liste des types est celle de CALLOUT_TITLES (utils.js), à garder alignée ; le
// « un ou deux au plus » vise l'inflation d'encadrés qu'un modèle inspiré
// produirait sinon.) (v6 : la règle des fences imbriquées
// de v5 est REFORMULÉE et DÉPLACÉE en fin de doctrine. Retour d'usage Julien, trois
// défauts de la v5 : (a) elle était insérée entre la convention filename= et le renvoi
// vers la skill mermaid, coupant en deux le fil mermaid alors qu'elle n'a aucun rapport
// avec lui ; (b) « un backtick de plus par niveau d'imbrication supplémentaire » ne
// disait pas À QUI l'ajouter et se lisait naturellement comme « aux enfants » — l'exact
// inverse de la règle ; (c) elle exposait le pourquoi (CommonMark) avant le quoi. D'où
// une consigne impérative en tête, la raison ensuite, et le sens de l'imbrication nommé
// explicitement (vers l'EXTÉRIEUR). Ne règle PAS à soi seul le cas observé d'un modèle
// qui ignore la règle : aucun lien de causalité établi entre ces défauts de forme et ce
// refus, cf. la limite d'obéissance des modèles faibles. (v5 : ajout de la règle des
// fences imbriquées. Constat d'usage : le modèle produit trois backticks pour la fence
// externe ET pour la fence interne — markdown RÉELLEMENT ambigu, pas un défaut de
// parseur : en CommonMark trois backticks seuls ferment la fence ouverte, marked a
// donc raison de couper là. Avec quatre backticks en fence externe l'imbrication
// est rendue correctement (vérifié sur marked 12.0.0), d'où un correctif côté
// génération et rien à changer au rendu — aucune heuristique de re-balancement,
// elle casserait les cas légitimes.) (v4 : les règles de syntaxe mermaid-only
// — ex-v2/v3 — sont retirées d'ici et déplacées dans la skill système `mermaid`
// (src/system-skills/mermaid.md, cf. docs/skills.md) : le modèle l'appelle via
// miaou__skills__read avant de générer un diagramme, autotrigger listant sa
// disponibilité dans <miaou_skills_context>. Ne reste ici que la convention
// filename=, générique à tout langage.)
const CODEBLOCK_DOCTRINE =
  "Quand tu génères un bloc de code destiné à être enregistré comme fichier (script, " +
  "config, module…), fournis un nom de fichier sur la ligne d'ouverture de la fence, " +
  "après le langage, séparé par un espace, au format filename=nom.ext (sans espace " +
  "dans le nom, avec son extension). Exemple : trois backticks suivis de " +
  "`python filename=fibonacci.py`. L'application proposera ce nom au téléchargement. " +
  "Fais-le aussi pour les blocs mermaid (trois backticks suivis de " +
  "`mermaid filename=flux-auth.mmd`) : ce nom sert à nommer les exports " +
  "d'image du diagramme, l'extension est ajustée automatiquement. Pour un extrait " +
  "illustratif court sans vocation de fichier, tu peux l'omettre.\n\n" +
  "Pour générer un diagramme mermaid valide, appelle d'abord miaou__skills__read " +
  "avec le slug « mermaid » (skill système, listée dans <miaou_skills_context> si " +
  "présente) : elle donne les règles de syntaxe à respecter.\n\n" +
  "Un bloc de code qui contient lui-même une fence s'ouvre et se ferme avec QUATRE " +
  "backticks ; les fences à l'intérieur gardent leurs trois backticks, inchangées. " +
  "C'est TOUJOURS le bloc ENGLOBANT qui en porte le plus, jamais celui qu'il " +
  "contient.\n\n" +
  "Raison : une fence se ferme sur toute ligne portant au moins autant de backticks " +
  "que son ouverture. Avec trois backticks des deux côtés, la fermeture du bloc " +
  "intérieur ferme aussi le bloc englobant et la mise en page est cassée.\n\n" +
  "Si ce bloc englobant en contient lui-même un autre déjà imbriqué, monte à cinq " +
  "backticks, et ainsi de suite : chaque niveau vers l'EXTÉRIEUR ajoute un backtick.\n\n" +
  "Hors code, une citation dont la première ligne est `> [!NOTE]`, `> [!TIP]`, " +
  "`> [!IMPORTANT]`, `> [!WARNING]` ou `> [!CAUTION]`, seul sur sa ligne, s'affiche " +
  "en encadré coloré titré (remarque, conseil, important, avertissement, attention) ; " +
  "le texte suit sur les lignes `>` suivantes. Réserve-le à ce qui doit ressortir " +
  "de la réponse, un ou deux au plus.\n\n" +
  "Une formule mathématique s'écrit en LaTeX, hors bloc de code : `$…$` dans la " +
  "ligne, sans espace juste après le premier `$` ni juste avant le dernier, ou " +
  "`$$…$$` à part. Elle s'affiche mise en forme. Un prix ou un simple nombre " +
  "reste du texte.";

// Consigne contre le calcul de tête, INCONDITIONNELLE (miaou__js__eval est
// natif). Mesurée le 2026-12-21 sur Mistral Medium 3.5, somme d'une vingtaine de
// montants, 10 conversations par cas : 0 total juste sans elle ; 2 dans
// JS_EVAL_DOCTRINE sans nommer l'outil ; 7 au même endroit en le nommant ; 10 en
// FIN de message système. D'où un bloc à part, placé après CODEBLOCK_DOCTRINE
// (buildSystemMessage, main.js), et le nom de l'outil en toutes lettres : ne
// pas le fondre dans JS_EVAL_DOCTRINE. La dernière phrase retient l'outil sur
// une addition de deux nombres, où lire la skill js-eval coûterait plus que le
// calcul. Constante statique, KV-safe (piège 16).
const CALC_DOCTRINE =
  "N'additionne jamais de tête plus de quelques nombres, et ne calcule jamais de " +
  "tête un pourcentage, une moyenne ou un total sur une liste : recopie les valeurs " +
  "dans le code de miaou__js__eval et fais-lui faire le calcul, même quand les " +
  "nombres sont petits. Un calcul à deux ou trois termes se fait sans outil.";

// Blurb d'identité — constante build-time, INCONDITIONNELLE (même statut que
// CODEBLOCK_DOCTRINE) : quelques phrases situant l'application et renvoyant vers
// l'outil miaou__about pour les détails. STATIQUE : aucun contenu dynamique
// (date, état, config). Le contenu d'aide lourd vit derrière l'outil, pas ici.
// Portée par systemMessageParts()/buildSystemMessage() (main.js) via out.identity,
// placée EN TÊTE du join. Une modification re-stabilise le préfixe au tour suivant :
// pas de coût récurrent à surveiller (cf. piège 16).
const IDENTITY_BLURB =
  "Tu opères dans MIAOU, un client de chat web pour dialoguer avec un modèle de " +
  "langage via une API compatible OpenAI. MIAOU tourne entièrement dans le " +
  "navigateur de l'utilisateur : conversations, souvenirs, skills, espaces et " +
  "fichiers sont stockés localement. Il offre des espaces de travail étanches, " +
  "une mémoire (souvenirs et résumés), des pièces jointes, des skills, l'agrégation " +
  "d'outils MCP distants, et des exports Markdown/HTML.\n" +
  "Quand l'utilisateur pose une question sur MIAOU lui-même — comment joindre un " +
  "fichier, ce que sont les espaces, où sont stockées ses données, etc. — appelle " +
  "l'outil miaou__about (paramètre topic) plutôt que de deviner : il sert une aide " +
  "utilisateur fiable, section par section.\n" +
  "Les outils de découverte (miaou__about, skills) répondent à un besoin précis du " +
  "moment ; ce ne sont PAS des étapes préalables à franchir avant d'agir. Ne les " +
  "parcours pas de façon exhaustive ni par curiosité : lis seulement ce que la tâche " +
  "ou la question en cours réclame réellement, puis avance.";

// La part `identity` telle qu'envoyée : le blurb, suivi du complément de build
// (`identity_addendum`, storage.js) s'il y en a un. Séparateur de paragraphe et
// non le `---` du join : c'est un même bloc, mesuré comme tel par l'inspecteur.
// Pure (le complément arrive en argument) ; `identityPrompt` est le seul point
// qui lit la constante de build — en corps de fonction, cf. CLAUDE.md.
function composeIdentity(blurb, addendum) {
  return addendum ? blurb + '\n\n' + addendum : blurb;
}
function identityPrompt() {
  return composeIdentity(IDENTITY_BLURB, BUILD_IDENTITY_ADDENDUM);
}

// Doctrine de déclenchement des skills (stage 2 — autotrigger). Injectée
// conditionnellement (cf. skillDoctrinePrompt) quand des outils skill sont
// présents, comme INTENT_DOCTRINE. PAS dans ROOT_SYSTEM_PROMPT (constante
// build-time inconditionnelle) : ce bloc dépend de la disponibilité des outils
// skill au runtime, même mécanisme que intentDoctrinePrompt()/INTENT_DOCTRINE.
//
// Émise sous la MÊME condition que le bloc <miaou_skills_context> (au moins une
// skill autotrigger), dont le préambule porte déjà « quand lire, quand ne pas
// lire ». Ne pas le répéter ici : jusqu'au 2026-09-25 un premier paragraphe
// redisait mot pour mot ce préambule, ~560 caractères payés à chaque tour.
const SKILL_DOCTRINE_BASE =
  "Pour utiliser une skill listée (qu'elle vienne de <miaou_skills_context> ou d'un " +
  "appel préalable à miaou__skills__list), appelle miaou__skills__read avec son slug.\n\n";
const SKILL_DOCTRINE_BASE_MCP =
  "Pour utiliser une skill listée (qu'elle vienne de <miaou_skills_context> ou d'un " +
  "appel préalable à miaou__skills__list), appelle miaou__skills__read avec son slug, " +
  "ou avec server et uri si elle est servie par un serveur MCP.\n\n";

// PAS de variante CONFIRM_ON : une confirmation après skills__read ne
// protégerait rien, lire une skill n'ayant pas d'effet de bord (cf.
// skillDoctrinePrompt).
const SKILL_DOCTRINE_CONFIRM_OFF =
  "Tu peux agir directement sur le contenu renvoyé par miaou__skills__read, sans " +
  "confirmation préalable.\n\n";

const SKILL_DOCTRINE_TAIL =
  "Ne JAMAIS affirmer avoir appliqué les instructions d'une skill si tu n'as pas " +
  "appelé miaou__skills__read dans ce même tour.";

// Doctrine de traçage des intentions (traces en langage naturel). Injectée
// conditionnellement dans buildSystemMessage() selon le toggle intentTracing.
const INTENT_DOCTRINE =
  "Pour chaque appel d'outil, inclus miaou_intent dans les ARGUMENTS de l'appel (jamais dans le nom de l'outil). " +
  "Sa valeur est une courte phrase décrivant le but de l'action à l'utilisateur — " +
  "pas une paraphrase du nom technique, mais l'intention concrète. " +
  "Exemples : « Récupération de la météo à Paris », « Enregistrement de la préférence de langue », " +
  "« Liste des conversations de la semaine passée ». Nom d'action sans point final, sans guillemets supplémentaires.";

// File d'attente des acks côté client : chaque handler d'outil (écriture mémoire
// OU lecture d'historique) y pousse un descripteur portant son `kind` ; main.js la
// consomme dans onFinal pour injecter les messages 'tool-ack' dans le thread
// (jamais envoyés au modèle). Les returns model-facing restent inchangés.
let _pendingToolAcks = [];
function getPendingToolAcks() { return _pendingToolAcks.slice(); }
function clearPendingToolAcks() { _pendingToolAcks = []; }

// ── Files d'un tour d'outils, par boucle (AZ-0a) ────────────────────────────
// Les trois files du tour (acks, blocs non-texte d'un MCP, injections d'image)
// étaient GLOBALES à la page. Pendant l'await d'un outil async d'une génération
// A, une génération B qui finissait son tour d'outils vidait dans SON fil ce que
// A y avait laissé : acks de A persistés dans B, image de A peinte dans B,
// injection d'image de A purgée au démarrage de B, `tool_called` parasite dans A
// (mesuré, sonde à deux conversations, 2026-12-19).
//
// Chaque boucle d'outils (runConversation, api.js) a désormais SA file
// (`createToolSink`), portée par son contexte d'exécution (`ctx.sink`) et vidée
// par ses propres hooks (charge `sink`). Hors boucle (drawer d'outils, tests),
// la file est la file historique (`GLOBAL_TOOL_SINK`, getters sur les trois
// globales, que getPendingToolAcks & co. lisent toujours).
//
// Comment un handler atteint sa file sans recevoir de paramètre : callTool et
// callInternalTool la DÉSIGNENT (`_activeToolSink`) le temps de la partie
// SYNCHRONE de l'appel, et la retirent au retour (`withToolSink`). Tout ce qui
// pousse avant le premier await (toolFail, `toolAcks().push`) tombe donc dans la
// bonne file. Après un await, la désignation n'existe plus — une autre
// génération a pu tourner entre-temps : le code ASYNC pousse dans la file qu'il
// tient (`ctx.sink`, ou le `sink` passé à un helper), jamais par toolSink().
// Un oubli n'est pas silencieux : une poussée sans file désignée PENDANT
// qu'une boucle d'outils est ouverte est loggée en erreur (console), au lieu de
// partir sans bruit dans le fil d'une autre génération.
function createToolSink() { return { acks: [], blocks: [], images: [] }; }
const GLOBAL_TOOL_SINK = {
  get acks() { return _pendingToolAcks; },
  get blocks() { return _pendingToolBlocks; },
  get images() { return _pendingImageInjections; },
};
let _activeToolSink = null;
// Boucles d'outils ouvertes (runConversation) : seule condition du signalement.
let _openToolLoops = 0;
function noteToolLoopOpen() { _openToolLoops++; }
function noteToolLoopClosed() { if (_openToolLoops > 0) _openToolLoops--; }
function withToolSink(sink, fn) {
  const prev = _activeToolSink;
  _activeToolSink = sink || GLOBAL_TOOL_SINK;
  try { return fn(); } finally { _activeToolSink = prev; }
}
function toolSink() {
  if (_activeToolSink) return _activeToolSink;
  if (_openToolLoops > 0 && typeof console !== 'undefined') {
    console.error('[miaou] trace d\'outil poussée hors de la partie synchrone d\'un appel : ' +
      'le code async doit pousser dans la file qu\'il tient (ctx.sink).');
  }
  return GLOBAL_TOOL_SINK;
}
function toolAcks() { return toolSink().acks; }
// File TENUE par un handler : celle de son ctx (callInternalTool la pose
// toujours), sinon la file désignée. À lire à l'ENTRÉE (partie synchrone).
function sinkOf(ctx) { return (ctx && ctx.sink) || toolSink(); }
// Vidages, par les hooks de la boucle propriétaire (sink absent = file globale).
function drainToolAcks(sink) {
  const s = sink || GLOBAL_TOOL_SINK;
  return s.acks.splice(0, s.acks.length);
}
function drainToolBlocks(sink) {
  const s = sink || GLOBAL_TOOL_SINK;
  return s.blocks.splice(0, s.blocks.length);
}
// Nombre de blocs non-texte en attente dans la file d'une boucle (sans vider) :
// placeToolAck en dépend pour ne pas peindre deux fois un binaire stocké.
function pendingToolBlockCount(sink) { return (sink || GLOBAL_TOOL_SINK).blocks.length; }
function drainImageInjections(sink) {
  const s = sink || GLOBAL_TOOL_SINK;
  return s.images.splice(0, s.images.length);
}
// Brief A2 — injections image du tour COURANT. Un recall_attachment sur une
// image ne peut pas remettre les pixels dans son résultat role:'tool' (textuel) :
// il annonce l'image et pousse ici { dataUrl, attId }. La boucle runConversation
// (api.js) draine ce registre APRÈS avoir poussé les tool results du tour et,
// pour chaque entrée, pousse un message user synthétique porteur de la part
// image DANS `messages` — pour que le tour suivant (relance de la boucle) le
// voie. C'est le pendant intra-échange de resolveRecallImages/expandThread, qui
// eux ne régénèrent le message qu'aux ENVOIS ultérieurs (thread rechargé). Sans
// ce canal, le modèle répondrait au tour d'après sans jamais recevoir l'image
// (il ne verrait que « son contenu suit ») et confabulerait.
let _pendingImageInjections = [];
function getPendingImageInjections() { return _pendingImageInjections.slice(); }
function clearPendingImageInjections() { _pendingImageInjections = []; }
// Enrichit le dernier ack en attente (outils internes synchrones). Les outils
// distants (asynchrones) voient leur ack déjà drainé dans earlyRendered ; leur
// enrichissement est fait directement par le hook onEnrichLastAck dans main.js.
// `minLength` (optionnel) : n'enrichit que si la file a CRÛ au-delà de
// cette borne — garde-fou contre l'enrichissement de l'ack d'un AUTRE outil
// quand le handler courant sort en erreur précoce sans pousser d'ack (tour
// multi-outils : sinon l'intent du 2e appel écrase celui du 1er). Voir callTool.
// `sink` : la file de la boucle propriétaire ; absente, la file désignée
// (handler synchrone qui marque son propre ack), sinon la globale.
function updateLastPendingToolAck(fields, minLength, sink) {
  const q = (sink || toolSink()).acks;
  if (!q.length) return;
  if (typeof minLength === 'number' && q.length <= minLength) return;
  Object.assign(q[q.length - 1], fields);
}

// Sortie en échec d'un outil NATIF : pousse un ack `tool_failed` (rouge, cf.
// ackIsError) ET retourne le message, pour que le site d'appel reste une seule
// ligne — `return toolFail('memory__update', 'Souvenir introuvable.')`.
//
// Le retour est la chaîne NUE, inchangée : le tool result envoyé au modèle reste
// byte-identique à ce qu'il était avant l'introduction des acks d'échec (aucun
// effet sur le comportement du modèle, ni sur le KV cache). L'ack est une trace
// PUREMENT UI — le contenu d'un ack n'entre jamais dans le contexte.
//
// Historique : les handlers faisaient `return 'Souvenir introuvable.'` sans
// pousser d'ack. Le modèle recevait bien l'erreur, mais l'appel n'apparaissait
// NULLE PART dans le fil (pas un ack blanc : aucun ack). L'utilisateur ne voyait
// donc pas passer un memory__update qui avait raté sa cible.
//
// `toolName` est le nom NU du handler (`memory__update`), comme déclaré dans TOOLS ;
// le préfixe `miaou__` est ajouté ICI, une seule fois, pour que l'ack porte le nom
// canonique que le modèle a réellement appelé (cohérent avec mcp_call qui affiche
// `server__tool`) sans dupliquer le préfixe sur chaque site d'appel.
function toolFail(toolName, message, fields) {
  return toolFailIn(toolSink(), toolName, message, fields);
}
// Même geste dans une file TENUE : obligatoire après un await (cf. toolSink).
function toolFailIn(sink, toolName, message, fields) {
  (sink || toolSink()).acks.push(Object.assign({ kind: 'tool_failed', name: 'miaou__' + toolName, message, error: true }, fields || null));
  return message;
}

// Écriture d'un souvenir refusée par le navigateur (stockage plein, le plus
// souvent). `done` : le participe du geste qui n'a pas eu lieu.
function memoryWriteFailText(done) {
  return 'Souvenir non ' + done + ' : le navigateur a refusé l\'écriture (stockage local plein ou bloqué). Rien n\'a changé.';
}

// ── Outils memory__* ────────────────────────────────────────────────────────
// Portée requise, déclarée par le modèle : sans elle, une correction visait un
// souvenir de profil en croyant viser l'Espace.
const MEMORY_TOOL_SCOPES = ['space', 'profile'];

// Textes rendus au modèle : ce qui EST fait, ce qui ATTEND. Mesurés, comme la
// doctrine. `full` : trop de propositions en attente.
const MEMORY_TOOL_RESULTS = {
  create: {
    space: "Souvenir enregistré dans la mémoire de MIAOU, pour cet espace. Identifiant : {id}",
    profile: "Souvenir enregistré dans la mémoire de MIAOU, pour cet espace. Identifiant : {id}\nPour qu'il vaille partout (profil), une proposition ATTEND l'accord de l'utilisateur, à donner dans l'interface. Tant qu'il n'a pas accepté, le profil est inchangé.",
  },
  update: {
    space: "Souvenir corrigé.",
    profile: "Correction enregistrée pour cet espace. Identifiant : {id}\nLa correction du profil ATTEND l'accord de l'utilisateur, à donner dans l'interface. Tant qu'il n'a pas accepté, le profil est inchangé.",
  },
  delete: {
    space: "Souvenir retiré (rétablissable depuis l'interface).",
    profile: "Rien n'est encore retiré : c'est un souvenir de profil. Une proposition de retrait ATTEND l'accord de l'utilisateur, à donner dans l'interface.",
  },
  full: {
    create: "Souvenir enregistré dans la mémoire de MIAOU, pour cet espace. Identifiant : {id}\nIl n'est PAS proposé pour le profil, qui est inchangé : trop de propositions attendent déjà l'accord de l'utilisateur. Dis-lui d'en accepter ou d'en refuser dans l'interface.",
    update: "Correction enregistrée pour cet espace. Identifiant : {id}\nElle n'est PAS proposée pour le profil, qui est inchangé : trop de propositions attendent déjà l'accord de l'utilisateur. Dis-lui d'en accepter ou d'en refuser dans l'interface.",
    delete: "Rien n'a changé : c'est un souvenir de profil, et trop de propositions attendent déjà l'accord de l'utilisateur. Dis-lui d'en accepter ou d'en refuser dans l'interface.",
  },
};
function memoryToolResult(tool, scope, id, proposalState) {
  const text = proposalState === 'full' ? MEMORY_TOOL_RESULTS.full[tool] : MEMORY_TOOL_RESULTS[tool][scope];
  return text.replace('{id}', id || '');
}

// Refus commun aux trois outils, ou ''. `target` : le souvenir visé, omis pour
// une création. Hors de la portée de l'Espace (`isMemoryInScope`), il répond comme
// inexistant ; dans la portée, le refus dit la vraie portée, que le contexte
// montrait déjà au modèle.
function memoryToolRefusal(args, ctx, target) {
  if (typeof askUserRefusal === 'function' && askUserRefusal(ctx) === 'agent') {
    return 'Un agent n\'écrit pas dans la mémoire de MIAOU. Rien n\'a changé : signale dans ton compte rendu ce qui mérite d\'être retenu.';
  }
  if (MEMORY_TOOL_SCOPES.indexOf(args.scope) < 0) return 'Portée manquante ou inconnue : passe scope, "space" ou "profile". Rien n\'a changé.';
  if (arguments.length < 3) return '';
  if (!isMemoryInScope(target, ctx.spaceId)) return 'Souvenir introuvable.';
  if (target.suppressed) return 'Ce souvenir est déjà retiré (rétablissable depuis l\'interface) : rien n\'a changé.';
  const actual = target.scope === 'profile' ? 'profile' : 'space';
  if (actual === args.scope) return '';
  return (actual === 'profile' ? 'C\'est un souvenir de profil, pas de cet espace' : 'C\'est un souvenir de cet espace, pas de profil') +
    ' : rien n\'a changé. Rappelle l\'outil avec scope "' + actual + '".';
}

// Modèle de l'échange qui appelle l'outil : le texte qu'il passe est de lui. undefined
// hors génération.
function toolAuthor(ctx) {
  const gen = ctx && typeof generationFor === 'function' ? generationFor(ctx.convId) : null;
  return gen ? authorOf(gen) : undefined;
}

function memoryProposeOp(op, spaceId, fields) {
  return { op: 'propose', proposal: Object.assign({ id: genMemoryProposalId(), spaceId: spaceId, target: 'profile', op: op,
    memId: null, spaceMemId: null, before: null, content: null }, fields) };
}
// Ce qui vise le profil s'écrit dans l'Espace de la génération et attend l'accord
// de l'utilisateur. Un souvenir de l'Espace au même texte sert de copie (demande
// répétée, ou refusée puis redemandée) : l'ack n'a alors pas de `journalId`, il
// n'a rien écrit à annuler. Rend les champs de l'ack, ou null si rien n'est écrit.
function proposeWithSpaceCopy(op, content, ctx, target) {
  const copy = loadMemories().find(e => e && !e.suppressed && e.scope === ctx.spaceId && e.content === content);
  const id = copy ? copy.id : genMemoryId(), now = Date.now(), ops = [];
  if (!copy) ops.push({ op: 'add', entry: { id, content, created_at: now, updated_at: now, suppressed: false, scope: ctx.spaceId } });
  ops.push(memoryProposeOp(op, ctx.spaceId, { memId: target ? target.id : null, before: target ? target.content : null, spaceMemId: id, content }));
  const r = commitMemoryOps(ops, { by: 'model', generatedBy: toolAuthor(ctx), convId: ctx.convId });
  if (!r.ok && r.reason !== 'full') return null;
  const added = r.applied.find(a => a.op === 'add');
  return Object.assign({ id, journalId: added ? added.journalId : null }, memoryProposalFields(r));
}
// Champs d'ack d'une proposition, depuis ce que commitMemoryOps rend.
function memoryProposalFields(r) {
  const p = r.applied.concat(r.unchanged).find(a => a.proposalId);
  return p ? { proposalId: p.proposalId } : { proposalState: 'full' };
}

// Échec d'une lecture de skill MCP. Refusée faute d'autorisation ou de mot de
// passe (cf. `withMcpReadRefusal`), l'ack porte les marqueurs du refus — le
// lien « Autoriser » ou le bouton « Saisir le mot de passe » s'y affiche comme
// sous un appel d'outil distant — et le modèle reçoit la même consigne : c'est
// à l'utilisateur d'agir, le moyen est déjà affiché. La consigne va au modèle
// seul, pas dans le message de l'ack, que lit l'utilisateur.
// `sink` : la file du tour, tenue par l'appelant (appelé après un await).
function mcpSkillReadFail(sink, message, failure, card) {
  if (failure && failure.authorization) {
    toolFailIn(sink, 'skills__read', message,
      applyAuthorizationRefusal({}, AUTHORIZATION_REQUIRED_ERROR_CODE, failure.authorization, card));
    return message + authorizationPendingNoticeForModel();
  }
  if (failure && failure.secret) {
    toolFailIn(sink, 'skills__read', message, applySecretRefusal({}, SECRET_REQUIRED_ERROR_CODE, failure.secret, card));
    return message + secretPendingNoticeForModel();
  }
  return toolFailIn(sink, 'skills__read', message);
}

// Une étape de lecture de skill MCP (`fetchMcpSkillEntry`,
// `readVerifiedMcpSkillFile`) refusée faute de mot de passe : si MIAOU détient
// une valeur acceptée que le proxy a oubliée (il a redémarré), il la renvoie et
// rejoue l'étape UNE fois, comme `callRemoteTool` pour un appel d'outil — le
// modèle ne voit pas l'échec. `run` rend le résultat de l'étape, sans lever.
async function withMcpSkillSecretRecovery(server, run) {
  const r = await run();
  if (r && r.secret && typeof recoverVolatileSecretForCall === 'function'
    && await recoverVolatileSecretForCall(server, typeof r.secret.upstream === 'string' ? r.secret.upstream : null)) {
    return run();
  }
  return r;
}

// Ack de la borne de répétition (callCounts, api.js — piège n°3) : au-delà de
// TOOL_REPEAT_MAX appels rigoureusement identiques dans le même échange, l'appel
// est refusé SANS exécuter d'outil — aucun handler ne tourne, donc aucun ack
// n'est poussé par le chemin normal, et le refus serait totalement invisible
// dans le fil (même angle mort que l'historique de toolFail).
// Kind `tool_failed` (rouge, triangle) : du point de vue du tour c'est bien un
// appel qui n'a rien produit. Contrairement à toolFail, `name` arrive déjà
// CANONIQUE (le nom exact du tool_call, préfixé `miaou__…` ou distant
// `server__…`) : pas de préfixe ajouté ici.
// Sert aussi à l'appel que le Stop a devancé (relecture A6, api.js).
function pushRepeatLimitAck(name, message, sink) {
  (sink || toolSink()).acks.push({ kind: 'tool_failed', name, message, error: true });
}

// ── Lecture de skill imposée avant un outil ─────────────────────────────────
// Plusieurs doctrines demandent de lire une skill système avant le premier appel
// à un outil (AGENT_DOCTRINE, DOCS_DOCTRINE, JS_EVAL_DOCTRINE). Une doctrine se
// saute : un modèle a lancé ses agents sans jamais ouvrir « agents » (mesuré le
// 2026-09-30), et toutes ses consignes lui restaient inconnues. Un outil qui
// porte `requiresSkill: '<slug>'` dans TOOLS est donc refusé tant que la lecture
// n'est pas constatée (skillReadSince), par son handler via refuseUnlessSkillRead.
// Dans le handler et pas dans callInternalTool : un refus structurel doit passer
// AVANT, sans quoi un agent qui appelle agent__spawn serait envoyé lire une skill
// (avec un outil qu'il n'a souvent pas) pour s'entendre refuser ensuite la
// profondeur. Qu'aucun outil gardé n'oublie l'appel, un test le vérifie sur tout
// le registre.
// Le motif d'un refus — ce que la skill apporte — est ici, une fois par skill,
// pas sur chacun des outils qu'elle couvre (cinq pour « docs »).
const SKILL_GATE_REASONS = {
  'agents': 'Elle dit comment rédiger le prompt d\'un agent qui démarre sans rien de cette ' +
    'conversation, et comment suivre plusieurs agents jusqu\'à leurs résultats.',
  'docs': 'Elle donne la forme exacte du selector de chaque format, quand sortir une ' +
    'lecture en ressource, comment lire les refus, et comment nommer les membres ' +
    'd\'une archive.',
  'js-eval': 'Elle donne la signature d\'appel exacte, les primitives disponibles dans ' +
    'le bac à sable et les contraintes de sortie.',
};

// La skill `slug` a-t-elle été lue dans cette conversation ? Constatée :
//   - dans le fil, APRÈS la dernière frontière de compaction (seul l'aval est
//     émis : une lecture d'avant n'est plus dans le contexte) ;
//   - ou plus tôt dans le MÊME lot d'appels (`pendingAcks`, la file des acks de
//     la manche en cours), sans quoi un modèle qui lit puis appelle dans un seul
//     lot paierait un aller-retour de plus. L'appel de ce lot-là a été écrit sans
//     la skill ; c'est accepté pour toutes les skills gardées, parce qu'un refus
//     ne coûte pas moins qu'un appel écrit à l'aveugle qui échoue (le modèle se
//     corrige skill en main dans les deux cas), et qu'un appel à l'aveugle qui
//     réussit ne coûte rien.
// Une lecture en échec (slug inconnu, skill désactivée) ne compte pas.
//
// `identity` : le slug d'une skill LOCALE (chaîne), ou `{ server, uri }` pour
// une skill servie par un serveur MCP — carte et URI de son SKILL.md. Les deux
// espaces de noms ne se croisent jamais (`ackSatisfiesSkillRead`).
// Pure, testable en QuickJS.
function skillReadSince(identity, thread, pendingAcks) {
  const isRead = (m) => ackSatisfiesSkillRead(m, identity);
  const t = thread || [];
  for (let i = lastCompactionIndex(t) + 1; i < t.length; i++) {
    if (isAckRole(t[i] && t[i].role) && isRead(t[i])) return true;
  }
  return (pendingAcks || []).some(isRead);
}

// Refus d'un outil gardé dont la skill n'a pas été lue, ou null. Le texte nomme
// la skill, dit que rien n'a été fait (le modèle ne doit pas croire son appel
// passé) et ce que la skill apporte.
function skillGateRefusal(slug, thread, pendingAcks) {
  if (!slug || skillReadSince(slug, thread, pendingAcks)) return null;
  return 'Refusé : lis d\'abord la skill « ' + slug + ' » avec miaou__skills__read, ' +
    'puis relance cet appel. Rien n\'a été fait. ' + (SKILL_GATE_REASONS[slug] || '');
}

// Garde d'un handler d'outil gardé : le refus (poussé en ack tool_failed par
// toolFail) si la skill déclarée par `requiresSkill` n'a pas été lue, sinon
// null. `c` est le ctx résolu du handler (toolCtx).
function refuseUnlessSkillRead(toolName, c) {
  const tool = TOOLS.find(t => t.name === toolName);
  const refusal = skillGateRefusal(tool && tool.requiresSkill,
    toolConvThread(c && c.convId), sinkOf(c).acks);
  return refusal ? toolFailIn(sinkOf(c), toolName, refusal) : null;
}

// Lecture d'une skill servie par un serveur MCP, pour le modèle. Ordre voulu :
// entrée FRAÎCHE, approbation, puis seulement la lecture du contenu — une skill
// non approuvée n'est jamais récupérée. Vérifiée (taille, empreinte,
// frontmatter) avant d'entrer en contexte ; tout échec de vérification retire
// l'approbation, la skill est à réapprouver. Une annexe n'est lisible que si
// le SKILL.md de sa skill a été chargé depuis la dernière frontière, et si elle
// figure au manifeste frais (liste blanche de la spec).
//
// L'interface (toast, fiche) n'est atteinte que par des fonctions d'autres
// fichiers, sous garde `typeof` : tools.js est évalué seul par le runner.
async function readMcpSkillForModel(target, c) {
  const sink = sinkOf(c);   // file du tour, tenue pour l'après-await (AZ-0a)
  const card = target.card;
  const name = target.entry.name;
  const server = getMcpServer(card);
  if (!server || server.enabled === false) return toolFailIn(sink, 'skills__read', 'Serveur MCP inconnu ou désactivé : ' + card);
  // Carte ou enfant coupé par le sélecteur du composer pour la conversation qui
  // demande : même refus que le serveur absent. La lecture directe par (server,
  // uri) est ainsi fermée au même titre que la liste (`skills__list`).
  const disabledKeys = mcpDisabledFor(c);
  if (!mcpSkillAllowed(card, target.entry.uri, disabledKeys)) {
    const cut = disabledKeys.find(k => typeof k === 'string' && k && k.indexOf(card + '__') === 0
      && target.entry.uri.indexOf('skill://' + k.slice(card.length + 2) + '/') === 0);
    return toolFailIn(sink, 'skills__read', 'Serveur MCP inconnu ou désactivé : ' + (cut || card));
  }
  const skillIdentity = { server: card, uri: target.entry.uri };
  if (!target.isSkillMd && !skillReadSince(skillIdentity, toolConvThread(c && c.convId), sink.acks)) {
    return toolFailIn(sink, 'skills__read', 'Refusé : lis d\'abord la skill elle-même avec ' +
      mcpSkillReadArgsText(card, target.entry.uri) + ', puis ce fichier. Rien n\'a été lu.');
  }
  const fresh = await withMcpSkillSecretRecovery(server, () => fetchMcpSkillEntry(server, target.entry.uri));
  if (fresh.problem) return mcpSkillReadFail(sink, 'Skill MCP « ' + name + ' » du serveur « ' + card + ' » illisible : ' + fresh.problem + '. Rien n\'a été lu.', fresh, card);
  const approvals = loadMcpSkillApprovals()[card] || {};
  const state = mcpSkillApprovalState(fresh.entry,
    Object.prototype.hasOwnProperty.call(approvals, name) ? approvals[name] : null,
    mcpSkillSessionApprovalsFor(card)[name] || null);
  if (!mcpSkillStateAllowsLoad(state)) {
    if (typeof notifyMcpSkillRefused === 'function') notifyMcpSkillRefused(card, name, state);
    return toolFailIn(sink, 'skills__read', mcpSkillNotApprovedText(card, name, state));
  }
  const read = await withMcpSkillSecretRecovery(server, () => readVerifiedMcpSkillFile(server, fresh.entry, target.uri));
  if (read.problem && !read.integrity) {
    // Fichier hors manifeste ou lecture ratée : rien ne dit que la skill a
    // changé, l'approbation reste (cf. readVerifiedMcpSkillFile).
    return mcpSkillReadFail(sink, 'Fichier ' + target.uri + ' de la skill MCP « ' + name + ' » non lu : ' +
      read.problem + '. Rien n\'a été lu ; l\'approbation de la skill est intacte.', read, card);
  }
  if (read.problem) {
    // Le contenu ne correspond pas à l'entrée approuvée : l'approbation tombe.
    setMcpSkillSessionApproval(card, name, null);
    if (!fresh.entry.dynamic) updateMcpSkillApprovals(all => disapproveMcpSkill(all, card, name));
    if (typeof notifyMcpSkillRefused === 'function') notifyMcpSkillRefused(card, name, 'changed');
    return toolFailIn(sink, 'skills__read', mcpSkillVerifyFailedText(card, name, read.problem));
  }
  if (read.text == null) return toolFailIn(sink, 'skills__read', 'Fichier binaire, non lisible par cet outil : ' + target.uri);
  sink.acks.push(target.isSkillMd
    ? { kind: 'skill_read', server: card, uri: target.uri, title: name }
    : { kind: 'skill_file_read', server: card, uri: target.uri, skillUri: fresh.entry.uri, title: name });
  return formatMcpSkillForModel({ card: card, uri: target.uri, entry: fresh.entry, text: read.text, isSkillMd: target.isSkillMd });
}

// Définition de `skills__read` quand au moins un serveur connecté sert des
// skills (composée par `exposedTools`). `slug` n'est plus requis : une skill
// MCP se lit par `server` et `uri`. Rend null sans tel serveur — le registre
// garde alors sa forme statique, à l'octet.
function skillsReadToolDef() {
  if (!Object.keys(mcpSkillCatalogues()).length) return null;
  return {
    description:
      "Lit le contenu complet d'une skill. Skill locale : par son slug (obtenu via miaou__skills__list). " +
      "Skill MCP, servie par un serveur d'outils : par server et uri, jamais par son nom seul ; " +
      "même chemin pour un fichier annexe d'une skill MCP déjà lue. " +
      "Renvoie les instructions de la skill, à suivre pour la suite de la réponse.",
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Slug d\'une skill locale' },
        server: { type: 'string', description: 'Skill MCP : nom du serveur (début des noms de ses outils)' },
        uri: { type: 'string', description: 'Skill MCP : URI skill:// complète du SKILL.md ou d\'un fichier annexe' },
      },
    },
  };
}

// Trousse d'un agent : un outil gardé lui est inutilisable sans l'outil de
// lecture, que le parent n'a aucune raison de penser à déléguer. Il est donc
// ajouté d'office dès qu'un outil délégué porte `requiresSkill`. `names` sont les
// noms exposés (`miaou__…`, ou distants) ; `tools` le registre ; `remoteDefs`
// les définitions distantes (`remoteToolDefs()`), dont `requiresSkill` est
// l'URI de la skill MCP exigée — la même lecture la satisfait. Pure.
function withSkillReaderIfGated(names, tools, remoteDefs) {
  const list = names || [];
  const remote = Array.isArray(remoteDefs) ? remoteDefs : [];
  const entry = (n) => {
    const k = resolveInternalToolName(n, tools);
    return k == null ? (remote.find(t => t.name === n) || null) : tools.find(t => t.name === k);
  };
  if (!list.some(n => { const t = entry(n); return !!(t && t.requiresSkill); })) return list;
  if (list.some(n => { const t = entry(n); return !!(t && t.name === 'skills__read'); })) return list;
  return list.concat(['miaou__skills__read']);
}

// File des blocs NON-text renvoyés par un outil distant (image / resource /
// binaire). Vidée par le hook UI au même moment que les acks (après l'exécution
// des outils d'un tour) et rendue dans la bulle assistant courante via la cascade
// Purement éphémère, RIEN n'est persisté (cf. la cascade de blocs non-text, persistance des
// pièces jointes explicitement reportée). Les blocs `text` ne passent JAMAIS par
// ici : ils sont aplatis pour le modèle (flattenToolResult), pas affichés.
let _pendingToolBlocks = [];
function getPendingToolBlocks() { return _pendingToolBlocks.slice(); }
function clearPendingToolBlocks() { _pendingToolBlocks = []; }
// Filtre in-place les blocs du tour (appelé par internResourcesFromResult pour
// retirer les blocs non-text dont le stockage IDB prend le relais).
// `sink` : la file de la boucle propriétaire (absente : la file désignée).
function retainPendingToolBlocks(keepFn, sink) {
  const q = (sink || toolSink()).blocks;
  const kept = q.filter(keepFn);
  q.splice(0, q.length, ...kept);
}

// Validation pure des arguments de files__promote (lot Cbis) — extraite du
// handler (async, non testable synchrone via callTool/QuickJS, cf. pattern
// callInternalTool : un handler async renvoie TOUJOURS un thenable, même sur
// un retour anticipé avant le premier await) pour rester couverte par les
// tests QuickJS. Retourne un message d'erreur si invalide, '' sinon.
//
// Depuis le lot V, `ref` accepte DEUX familles de handle (pas seulement att-N) :
// une pièce jointe du tour courant, ou une ressource de session res_… — ce qui
// ouvre le chemin « le modèle produit un contenu → resource__create → promotion »,
// absent jusque-là (le modèle ne pouvait déposer aucun fichier qu'il avait
// lui-même fabriqué). `file-<id>` est REFUSÉ explicitement : promouvoir un
// fichier de bibliothèque dans la bibliothèque n'a pas de sens, et le silence
// laisserait le modèle croire à une copie. La décision de famille reste ici
// (pure, testée) ; le lookup du record est délégué à resolveHandleRecord.
function validateFilesPromoteArgs(args) {
  const ref = String((args && args.ref) || '');
  const description = String((args && args.description) || '').trim();
  if (!ref || !description) return 'Paramètres invalides (ref et description requis).';
  const family = classifyHandleRef(ref);
  if (family === 'file') return 'Ce fichier est déjà dans la bibliothèque de l\'espace.';
  if (family !== 'att' && family !== 'resource') {
    return 'Handle invalide : ' + ref + ' (attendu att-N ou res_<id>).';
  }
  return '';
}

// Message d'erreur d'un docs__* natif appelé sur un format qu'il ne sait pas
// ouvrir (lot V-1). C'est ICI que vit le rattrapage du cas dégradé, PAS dans la
// doctrine : DOCS_DOCTRINE est statique et ne connaît jamais l'état de
// branchement MCP (piège 16 — sinon le prompt système bougerait à chaque
// connexion/déconnexion de serveur). L'outil, lui, tourne au moment de l'appel :
// il peut donc regarder ce qui est RÉELLEMENT branché et nommer l'outil serveur
// disponible, ou dire qu'il n'y en a aucun. Impure par nature (lit _remoteTools).
function docsUnsupportedFormatMessage(record) {
  const what = record && record.name ? '« ' + record.name + ' »' : 'ce fichier';
  const mime = record && record.mime ? ' (' + record.mime + ')' : '';
  const head = what + mime + " n'est pas un format que MIAOU sait ouvrir seul : " +
    'son ouverture native ne gère à ce jour que ' + formatNativeDocKindsLabel(nativeDocKinds()) + '.';
  const inflation = findDocsInflationTool();
  if (inflation) {
    return head + ' Un serveur d\'extraction documentaire est branché : utilise ' +
      inflation.server.name + '__' + inflation.toolName + ' pour ce format.';
  }
  return head + " Aucun outil branché ne sait ouvrir ce format — dis-le plutôt que " +
    'de supposer son contenu.';
}

// Validation pure des arguments de resource__create (lot O) — même motif que
// validateFilesPromoteArgs : extraite pour rester testable QuickJS malgré le
// handler async. Retourne un message d'erreur si invalide, '' sinon.
function validateResourceCreateArgs(args) {
  const content = String((args && args.content) || '');
  if (!content) return 'Contenu vide.';
  return '';
}

// Validation pure des arguments de resource__from_result (lot O-2) — schéma
// pleinement contraint (pas de conditionnalité hors-schéma, tout le gain des
// deux outils séparés) : `ref` (id call:…) ET `description` (résumé modèle)
// requis, sans exclusivité à gérer. Testable QuickJS malgré le handler async.
function validateResourceFromResultArgs(args) {
  const ref = String((args && args.ref) || '').trim();
  const description = String((args && args.description) || '').trim();
  if (!ref || !description) return 'Paramètres invalides (ref et description requis).';
  return '';
}

// Validation pure des arguments de resource__append (lot Y) — même motif que
// ses siblings, testable QuickJS malgré le handler async. La GARDE DE FAMILLE
// est ici, au niveau du schéma, pas plus bas : `att-N` et `file-<id>` ne sont
// pas des records appendables (cycle de vie différent — une pièce jointe est
// figée, un fichier de bibliothèque est un dépôt utilisateur), et les accepter
// pour échouer plus profond serait moins clair qu'un refus nommant le format
// attendu. Garde de FORME seulement : un alias d'agent délégué a la forme res_…
// quelle que soit la nature du record qu'il désigne (pièce jointe, fichier de
// bibliothèque) ; c'est appendRefusalFor (resources.js), au point d'écriture,
// qui juge le record. Retourne un message d'erreur si invalide, '' sinon.
// Phrase d'empreinte en queue d'un résultat d'écriture de ressource (F3 d'AZ-1) :
// à part du descripteur, que d'autres textes persistés partagent. C'est
// l'empreinte qu'attend miaou__resource__edit. Vide sans record. Pure au sens
// du cache d'empreintes.
function shaSentence(record) {
  const sha = record ? recordSha256(record) : '';
  return sha ? ' Empreinte : sha256 ' + sha + '.' : '';
}

// Handle d'une skill locale dans les outils de ressource (F11 d'AZ-1) :
// `skill:<slug>`. Le charset d'un slug (validateSkillSlug) exclut « : », donc
// la forme ne collisionne avec aucun slug ni aucune autre famille. Volontairement
// HORS de classifyHandleRef : seul resource__edit l'accepte (copie sur écriture),
// et les autres consommateurs de familles (js__eval, docs__*, recall) n'ont pas
// à le connaître. Rend le slug, ou '' si la forme ne va pas. Pure.
const SKILL_REF_RE = /^skill:([A-Za-z0-9_-]+)$/;
function parseSkillRef(ref) {
  const m = SKILL_REF_RE.exec(String(ref == null ? '' : ref).trim());
  return m ? m[1] : '';
}

// Garde de FORME de resource__edit (pure). La nature du record (pièce jointe,
// bibliothèque déléguée sous alias) est jugée au point d'écriture
// (writeRefusalFor), comme pour l'append.
function validateResourceEditArgs(args) {
  const id = String((args && args.id) || '').trim();
  if (!id) return 'Handle manquant.';
  if (!parseSkillRef(id)) {
    const family = classifyHandleRef(id);
    if (family === 'file') {
      return id + ' est un fichier de la bibliothèque de l\'Espace : il se modifie avec miaou__files__edit (par passages) ou miaou__files__write (en entier).';
    }
    if (family !== 'resource' && family !== 'att') {
      return 'Handle invalide : ' + id + ' (attendu res_<id>, att-N ou skill:<slug>).';
    }
  }
  if (!args || !Array.isArray(args.edits) || !args.edits.length) return 'edits vide : au moins un remplacement {old, new}.';
  if (!String((args && args.expected_sha256) || '').trim()) {
    return 'expected_sha256 requis : l\'empreinte que donne l\'en-tête de la dernière lecture.';
  }
  return '';
}

// skills__write en modification ne porte-t-il aucun champ à changer ? Pure.
function skillsWriteChangesNothing(args) {
  const a = args || {};
  return a.name == null && a.description == null && a.content == null && a.enabled == null;
}

// Empreinte du corps d'une skill : SHA-256 de son encodage UTF-8. Même calcul
// pour l'en-tête de skills__read, la copie de resource__edit et la garde de
// skills__replace. Pure.
function skillContentSha(content) {
  return sha256Hex(new Uint8Array(utf8Encode(String(content == null ? '' : content))));
}

// En-tête de skills__read (F11b) : « skill:<slug> · <nom> · taille · lignes ·
// sha256 … », même forme que l'en-tête des lectures de fichier. Pure.
function skillReadHeader(slug, name, content) {
  const c = String(content == null ? '' : content);
  return textReadHeader('skill:' + slug, name || slug, utf8ByteLength(c), c, skillContentSha(c));
}

// Record de travail d'une skill pour le noyau d'édition (jamais écrit dans le
// store `resources`) : le corps encodé en UTF-8, comme l'empreinte de l'en-tête
// de skills__read. Pure.
function skillEditSource(slug, content) {
  const data = utf8Encode(String(content == null ? '' : content));
  return { id: 'skill:' + slug, name: slug + '.md', mime: 'text/markdown', class: 'inline',
    data, size: data.byteLength };
}

// Copie sur écriture (pièce jointe, skill) : le noyau s'applique à la SOURCE
// (empreinte comprise : le modèle a lu la source), la version modifiée devient
// une nouvelle res_ de la conversation de la GÉNÉRATION, la source n'est pas
// touchée. Rend { ok, id, record, count, sha } ou { ok: false, message }.
async function copyEditedSource(source, edits, expected, ctx, sink) {
  const out = editTextRecord(source, edits, expected, null, { copy: true });
  if (!out.ok) return out;
  const mime = source.mime || 'text/plain';
  const newId = await _storeBlock(mime, source.name, out.record.data, 'inline', ctx.convId,
    Date.now(), Math.random, null, { sink, noAck: true });
  if (!newId) return { ok: false, message: 'Échec de stockage de la copie.' };
  const stored = getCachedRecord(newId);
  return { ok: true, id: newId, record: stored, count: out.count, sha: out.sha };
}

function validateResourceAppendArgs(args) {
  const id = String((args && args.id) || '').trim();
  const content = args && args.content != null ? String(args.content) : '';
  if (!id) return 'Handle manquant.';
  if (!content) return 'Contenu vide, rien à ajouter.';
  if (classifyHandleRef(id) !== 'resource') {
    return 'Handle invalide : ' + id + ' (attendu res_<id> — seule une ressource ' +
      'peut être prolongée).';
  }
  return '';
}

// Détecte qu'un `result` d'ack est DÉJÀ un handle inline model-side (sortie de
// formatInlineHandleForModel) — idempotence de resource__from_result : convertir
// deux fois un même tool result est un refus propre, pas une double
// matérialisation. Marqueur stable de formatInlineHandleForModel (resources.js,
// émetteur unique de la phrase). Fragment volontairement court, et non le motif
// complet d'`INLINE_HANDLE_NOTE_PATTERN` (utils.js) : ici on veut répondre vrai
// même sur une note tronquée, là-bas on doit matcher exactement ce qu'on retire.
function isInlineHandleResult(result) {
  return /texte adressable par js__eval \(blob=/.test(String(result || ''));
}

// Extrait l'id res_… porté par un handle inline (même note, même émetteur
// unique `formatInlineHandleForModel`), ou '' si le résultat n'en est pas un.
//
// Troisième lecteur de la phrase, avec sa propre portée : les deux autres
// répondent « est-ce un handle ? » (isInlineHandleResult) et « quelle tranche
// retirer ? » (INLINE_HANDLE_NOTE_PATTERN, utils.js) ; celui-ci répond
// « LEQUEL ? », la seule question dont dépend un refus actionnable. Le motif
// d'id reste celui du pattern d'utils.js ([A-Za-z0-9_]+), sans le reste de la
// note : comme `isInlineHandleResult` il doit rendre l'id même sur une note
// tronquée en queue. Pur, testable QuickJS.
function inlineHandleResourceId(result) {
  const m = /texte adressable par js__eval \(blob=([A-Za-z0-9_]+)/.exec(String(result || ''));
  return m ? m[1] : '';
}

// ── Registre MCP interne ─────────────────────────────────────────────────────
// Forme canonique : { name, description, inputSchema (JSON Schema), annotations,
// handler }. Champ facultatif `asksUser` : l'outil attend une réponse de
// l'utilisateur (toolAsksUser, ask_confirmation).
const TOOLS = [
  {
    name: 'conv__get',
    description:
      "Récupère une conversation passée par son identifiant. Par défaut " +
      "(with_contents=false), retourne seulement son résumé et ses mots-clés ; " +
      "passer with_contents=true pour obtenir le contenu complet des messages. " +
      "Ce que tu y lis décrit un état PASSÉ : un échec relaté a pu être corrigé " +
      "depuis. N'en conclus jamais qu'une action échouera, ni ne refuse sur " +
      "cette base un appel qui t'est demandé.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Identifiant de la conversation' },
        with_contents: { type: 'boolean', description: 'Inclure le contenu complet (défaut false)' },
      },
      required: ['id'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args, ctx) => {
      // Branche AGENT (lot X-1, 3bis) : le parent atteint ses enfants PAR ID —
      // « pas trouvable » n'est pas « pas atteignable ». Elle est nécessaire et
      // pas seulement permissive : un agent n'est jamais résumé, donc
      // getSummaryEntry ne rendrait rien et la lecture échouerait alors que la
      // décision 3bis l'autorise explicitement.
      // Garde de parenté UNIQUE (resolveOwnedAgent, agents.js), partagée avec
      // les quatre handlers agent__* : un agent d'une autre conversation répond
      // comme inexistant, sans oracle (même posture que le hors-Space juste
      // en dessous). `ctx` explicite, jamais currentConvId (piège 28).
      const owned = resolveOwnedAgent(args.id, ctx);
      if (owned) {
        const label = owned.agentIntent || 'Agent sans libellé';
        toolAcks().push({ kind: 'conversation_read', title: label, convId: args.id });
        const head = { id: owned.id, intent: owned.agentIntent || '', status: agentStatus(owned.id) };
        if (!args.with_contents) return JSON.stringify(head);
        return JSON.stringify(Object.assign({}, head, { messages: owned.messages || [] }));
      }
      // Un agent qui n'est PAS le sien (ou une conversation d'agent atteinte
      // depuis ailleurs) doit répondre comme inexistant, pas retomber sur la
      // branche résumé ci-dessous : sans ce court-circuit, la réponse
      // différerait selon que l'agent a ou non un résumé — donc un oracle.
      const targetConv = loadConversation(args.id);
      if (targetConv && isAgentConversation(targetConv)) {
        return toolFail('conv__get', 'Conversation introuvable ou souvenir supprimé.');
      }
      const entry = getSummaryEntry(args.id);   // storage.js
      // Herméticité (brief C, piège 18) : les DEUX sorties ci-dessous partagent le
      // même message ET le même ack — l'absence d'oracle vise le MODÈLE, et un ack
      // `tool_failed` identique dans les deux cas n'en crée aucun. (L'utilisateur,
      // lui, doit bien voir que le modèle a tenté la lecture : c'est le but.)
      if (!entry || entry.suppressed) return toolFail('conv__get', 'Conversation introuvable ou souvenir supprimé.');
      // Espace de la GÉNÉRATION qui exécute cet outil (ctx, lot T-1c) — jamais
      // celui de l'écran. Un résumé orphelin (conversation supprimée, index
      // conservé) n'a pas de Space propre : traité comme default Space.
      const spaceId = ctx.spaceId;
      const conv = loadConversation(args.id);   // storage.js — un seul chargement (herméticité ET contenu)
      const convSpace = conv ? (conv.spaceId || DEFAULT_SPACE_ID) : DEFAULT_SPACE_ID;
      if (convSpace !== spaceId) return toolFail('conv__get', 'Conversation introuvable ou souvenir supprimé.');
      const light = summaryLight(entry);
      toolAcks().push({ kind: 'conversation_read', title: light.title, convId: args.id });
      if (!args.with_contents) return JSON.stringify(light);
      if (!conv) return JSON.stringify(light);   // résumé présent mais conversation absente : cas limite
      return JSON.stringify(Object.assign({}, light, { messages: conv.messages ?? conv }));
    },
  },
  {
    name: 'conv__list',
    // Description dégraissée (campagne contexte) : les développements retirés
    // n'étaient pas du contrat d'appel. Le caractère indicatif de `match` est
    // désormais dit en une clause dans la description du paramètre `query`, là
    // où il se lit au moment de choisir (mémoire
    // project_search_excerpt_indicative_not_exhaustive : la règle est de le
    // DIRE dans la description de l'outil, pas de le développer en trois
    // phrases). La mise en garde « état PASSÉ » RESTE, en une phrase au lieu de
    // trois : aucune doctrine racine ne la porte (REFS_DOCTRINE ne traite
    // que des marqueurs de lien), et son seul autre porteur —
    // buildSummaryBlock, main.js — est CONDITIONNEL aux résumés injectés. Un
    // conv__list sans résumé pertinent ne la lirait donc nulle part.
    description:
      "Liste les conversations passées (résumé + mots-clés par défaut), hors " +
      "la conversation en cours. since est OPTIONNEL : l'omettre liste TOUTES " +
      "les conversations — appelle l'outil sans hésiter même sans date en tête ; " +
      "le préciser (date ISO 8601) limite aux conversations actives depuis " +
      "cette date. query ne garde que celles dont le résumé ou les mots-clés " +
      "correspondent, pour retrouver un sujet précis sans tout lister. " +
      "with_contents=true inclut le contenu complet de chacune (potentiellement " +
      "volumineux) ; pour lire une seule conversation, conv__get. Ce que tu y " +
      "lis décrit un état PASSÉ : un échec relaté a pu être corrigé depuis, " +
      "n'en conclus jamais qu'une action échouera.",
    inputSchema: {
      type: 'object',
      properties: {
        since: { type: 'string', description: 'Optionnel — date ISO 8601. Omettre pour tout lister.' },
        // La syntaxe des guillemets et le caractère indicatif de `match` ont
        // quitté la description de l'outil pour ATTERRIR ICI, pas pour
        // disparaître : le handler implémente réellement la suite exacte
        // (parseSearchTerms), et un extrait présenté comme exhaustif ferait
        // conclure au modèle qu'il a tout lu
        // (project_search_excerpt_indicative_not_exhaustive). C'est le lieu où
        // ça se lit au moment de remplir le paramètre.
        query: { type: 'string', description: 'Optionnel — mots-clés cherchés dans le résumé/titre, séparément ; ' +
          'une suite entre guillemets ("nid de poule") doit être retrouvée telle quelle. ' +
          'Chaque résultat porte alors un champ match : un court extrait INDICATIF qui situe ' +
          'la correspondance, jamais tout ce que la conversation dit du sujet.' },
        with_contents: { type: 'boolean', description: 'Inclure le contenu complet (défaut false)' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args, ctx) => {
      let entries = listSummaryEntries();        // storage.js — entrées non-tombstone
      // Herméticité (brief C) : ne jamais exposer une conversation d'un autre
      // Space au modèle. Espace de la GÉNÉRATION (ctx, lot T-1c). Un
      // résumé orphelin (conversation supprimée) est traité comme default Space.
      const spaceId = ctx.spaceId;
      const allConvs = loadConversations();
      const idsInSpace = spaceConvIds(spaceId, allConvs);
      // Agents (lot X-1, exclusion 4 de 3ter) : jamais trouvables par le modèle.
      // Garde EXPLICITE et non déduite — un agent n'étant jamais résumé, il
      // n'atteindrait déjà pas cette liste, mais s'appuyer sur cette propriété
      // d'une autre couche ferait dépendre l'exclusion d'un invariant qu'aucun
      // test ne relie ici. Deux filtres qui composent (piège 18), jamais fusionnés.
      const agentIds = new Set(allConvs.filter(isAgentConversation).map(c => c.id));
      entries = entries.filter(e => !agentIds.has(e.id));
      const convIds = new Set(allConvs.map(c => c.id));
      entries = entries.filter(e => idsInSpace.has(e.id) || (!convIds.has(e.id) && spaceId === DEFAULT_SPACE_ID));
      // Exclut la conversation en cours : lister "les conversations passées" n'a
      // Exclut la conversation en cours : lister "les conversations passées" n'a
      // de sens que pour les AUTRES — et « en cours » est celle de la GÉNÉRATION
      // (ctx, lot T-1c), pas celle affichée.
      const activeId = ctx.convId;
      if (activeId) entries = entries.filter(e => e.id !== activeId);
      if (args.since != null && args.since !== '') {
        const sinceMs = Date.parse(args.since);
        if (Number.isNaN(sinceMs)) return toolFail('conv__list', 'Date "since" invalide (attendu ISO 8601).');
        entries = entries.filter(e => (e.timestamp || 0) >= sinceMs);
      }
      if (args.query != null && args.query !== '') {
        const qTokens = tokenize(args.query);     // utils.js
        entries = entries.filter(e => scoreSummary(qTokens, e) >= 1);
        // Termes entre guillemets : contrainte SUPPLÉMENTAIRE au scoring, pas un
        // remplacement. `scoreSummary` est un recouvrement pondéré, où « exiger
        // une suite exacte » n'a pas de sens ; on garde donc son tri, et on
        // écarte ensuite ce qui ne porte pas la suite littérale. Même syntaxe
        // qu'à l'écran — une syntaxe qui marcherait dans l'interface mais pas
        // dans l'outil serait un piège pour le modèle comme pour l'utilisateur
        // qui la lui dicte.
        const exact = parseSearchTerms(args.query).filter(t => t.exact).map(t => t.text);
        if (exact.length) {
          entries = entries.filter(e => {
            const hay = ((e.summary || '') + ' ' + (e.title || '')).toLowerCase();
            return exact.every(t => hay.indexOf(t) !== -1);
          });
        }
      }
      const light = entries.map(e => summaryLight(e, args.query));
      toolAcks().push({ kind: 'conversation_list', count: light.length });
      if (!args.with_contents) return JSON.stringify(light);
      return JSON.stringify(light.map(e => {
        const conv = loadConversation(e.id);
        return conv ? Object.assign({}, e, { messages: conv.messages ?? conv }) : e;
      }));
    },
  },
  {
    name: 'memory__create',
    description: "Enregistre un souvenir persistant que l'utilisateur vient de demander. Voir doctrine mémoire.",
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: "Contenu du souvenir (3e personne, factuel)" },
        scope: { type: 'string', enum: MEMORY_TOOL_SCOPES, description: "space : cet espace ; profile : partout, soumis à l'accord de l'utilisateur" },
      },
      required: ['content', 'scope'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    handler: (args, ctx) => {
      if (!args.content || !args.content.trim()) return toolFail('memory__create', 'Contenu vide — souvenir ignoré.');
      const refusal = memoryToolRefusal(args, ctx);
      if (refusal) return toolFail('memory__create', refusal);
      const content = args.content.trim();
      const ack = { kind: 'memory_create', content, scope: args.scope };
      if (args.scope === 'profile') {
        const w = proposeWithSpaceCopy('add', content, ctx, null);
        if (!w) return toolFail('memory__create', memoryWriteFailText('enregistré'));
        toolAcks().push(Object.assign(ack, w));
        return memoryToolResult('create', 'profile', w.id, w.proposalState);
      }
      const id = genMemoryId(), now = Date.now();
      const saved = saveMemory({ id, content, created_at: now, updated_at: now, suppressed: false, scope: ctx.spaceId },
        { by: 'model', generatedBy: toolAuthor(ctx), convId: ctx.convId });
      if (!saved.ok) return toolFail('memory__create', memoryWriteFailText('enregistré'));
      toolAcks().push(Object.assign(ack, { id, journalId: saved.journalId }));
      return memoryToolResult('create', 'space', id);
    },
  },
  {
    name: 'memory__update',
    description: "Corrige un souvenir existant, à la demande de l'utilisateur. Voir doctrine mémoire.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: "Identifiant du souvenir à corriger" },
        scope: { type: 'string', enum: MEMORY_TOOL_SCOPES, description: "Portée du souvenir visé" },
        content: { type: 'string', description: "Nouveau contenu (3e personne, factuel)" },
      },
      required: ['id', 'scope', 'content'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    handler: (args, ctx) => {
      if (!args.id || !args.content || !args.content.trim()) return toolFail('memory__update', 'Paramètres invalides.');
      const existing = loadMemories().find(e => e.id === args.id);
      const refusal = memoryToolRefusal(args, ctx, existing);
      if (refusal) return toolFail('memory__update', refusal);
      const content = args.content.trim(), meta = { by: 'model', generatedBy: toolAuthor(ctx), convId: ctx.convId };
      if (content === existing.content) return toolFail('memory__update', 'Ce souvenir a déjà ce contenu : rien n\'a changé.');
      const ack = { kind: 'memory_update', id: args.id, content, prevContent: existing.content, scope: args.scope };
      if (args.scope === 'space') {
        const saved = editMemory(args.id, content, meta);
        if (!saved.ok) return toolFail('memory__update', memoryWriteFailText('corrigé'));
        toolAcks().push(Object.assign(ack, { journalId: saved.journalId }));
        return memoryToolResult('update', 'space');
      }
      // Profil : la correction s'écrit dans une copie d'Espace, et attend. Une
      // seconde correction du même souvenir reprend la copie de la première : la
      // proposition suit son texte (reconcileMemoryProposals).
      const pending = pendingMemoryEdit(args.id, ctx.spaceId);
      if (pending) {
        const saved = editMemory(pending.spaceMemId, content, meta);
        if (!saved.ok) return toolFail('memory__update', memoryWriteFailText('corrigé'));
        toolAcks().push(Object.assign(ack, { id: pending.spaceMemId, journalId: saved.journalId, proposalId: pending.id }));
        return memoryToolResult('update', 'profile', pending.spaceMemId);
      }
      const w = proposeWithSpaceCopy('edit', content, ctx, existing);
      if (!w) return toolFail('memory__update', memoryWriteFailText('corrigé'));
      toolAcks().push(Object.assign(ack, w));
      return memoryToolResult('update', 'profile', w.id, w.proposalState);
    },
  },
  {
    name: 'resource__present',
    description:
      "Présente une ressource stockée (image, texte, fichier binaire) à l'utilisateur " +
      "en l'affichant dans le thread. Utiliser l'identifiant renvoyé lors du stockage de " +
      "la ressource (commence par res_). Pour une image, elle s'affiche inline ; pour un " +
      "texte/JSON, un bloc de code surligné ; pour un binaire, un bouton de téléchargement.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Identifiant de la ressource (res_…)' },
      },
      required: ['id'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args) => {
      const id = String(args.id || '');
      if (!id) return toolFail('resource__present', 'Identifiant manquant.');
      // getCachedRecord et makeResourcePresentBlock sont dans resources.js (chargé avant).
      const record = getCachedRecord(id);
      if (!record) return toolFail('resource__present', 'Ressource introuvable (identifiant inconnu ou non disponible en session).');
      // Le rendu du bloc est délégué à placeToolAck (live et reload via même chemin).
      toolAcks().push({ kind: 'resource_presented', id, resourceName: record.name, mime: record.mime });
      return 'Ressource présentée à l\'utilisateur.';
    },
  },
  {
    name: 'recall_attachment',
    // Description v2 (dégraissage 2026-07-10) : le QUAND appeler (image visible
    // au tour courant = jamais, tours suivants = oui, texte inline = jamais) vit
    // dans ATTACHMENT_DOCTRINE, toujours injectée — la description ne garde que
    // le QUOI par type de contenu. La mention « tu la revois réellement » est
    // conservée : patch comportemental payé (probe A2), pas du verbiage.
    description:
      "Ramène le contenu d'un fichier dans ton contexte pour l'examiner : une pièce " +
      "jointe de l'utilisateur (att-N, vue dans un descripteur [attachment att-N: ...] " +
      "du fil), un fichier de la bibliothèque (file-<id>) ou une ressource (res_<id>) — " +
      "y compris une IMAGE que tu as toi-même téléchargée ou produite. Image : " +
      "ré-injectée juste après le résultat de l'outil, tu en vois réellement les pixels. " +
      "C'est le SEUL moyen de regarder une image : son handle seul ne te la montre pas, " +
      "et son contenu binaire n'est pas lisible comme du texte. Texte : contenu en " +
      "clair, précédé d'une ligne d'en-tête (handle, nom, taille, lignes, empreinte " +
      "sha256). Binaire non-image : descripteur seul.",
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Handle du fichier : att-N, file-<id> ou res_<id>' },
      },
      required: ['ref'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
    // Handler ASYNC depuis X-1d : élargi aux handles de RESSOURCE, une image
    // stockée par _storeBlock (fetch_url, docs__extract) n'ayant aucun attId —
    // or c'est l'attId, et lui seul, qui adresse le chemin de ré-injection des
    // pixels (piège 19). Il faut donc pouvoir en allouer un à la volée, ce qui
    // impose une écriture IDB, donc l'asynchronie.
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const ref = String(args.ref || '');
      if (!ref) return toolFailIn(sink, 'recall_attachment', 'Identifiant manquant.');
      // getCachedRecordByAttId est dans resources.js (chargé avant). La
      // conversation de rattachement est celle de la GÉNÉRATION (ctx, lot
      // T-1c), même pattern que conv__list ci-dessus.
      const activeId = ctx.convId;
      // DEUX familles de ref (X-1d). `att-N` garde son lookup conversation-scopé
      // historique ; tout autre handle passe par resolveHandleRecord — LE
      // résolveur unique, donc la délégation d'agent (X-1b) s'applique
      // gratuitement. Sans cette branche, un agent à qui son parent a confié une
      // image ne pouvait pas en voir les pixels : il tenait un handle, et aucun
      // outil de sa trousse ne le convertissait en image (il finissait par
      // tenter de lire le PNG avec js__eval).
      const family = classifyHandleRef(ref);
      let record = (family === 'att')
        ? getCachedRecordByAttId(ref, activeId)
        : resolveHandleRecord(ref, ctx);
      const invalid = recallableImageError(record);
      if (invalid) return toolFailIn(sink, 'recall_attachment', invalid);
      // L'attId est la CLEF du chemin de ré-injection, pas un attribut décoratif :
      // l'ack le porte, resolveRecallImages le relit à chaque envoi ultérieur.
      // Un record qui n'en a pas (tout ce qui vient de _storeBlock) s'en voit
      // donc attribuer un ici, UNE fois — idempotent, puisqu'on ne le fait que
      // s'il est absent, et le record muté est celui du cache session comme du
      // store. reserveAttIdFor reste le SEUL allocateur (resources.js).
      let attRef = record.attId || '';
      if (!attRef) {
        attRef = reserveAttIdFor(activeId);
        if (!attRef) return toolFailIn(sink, 'recall_attachment', 'Conversation introuvable pour rattacher l\'image.');
        record.attId = attRef;
        // `conversationId` n'est JAMAIS réécrit : le record appartient à la
        // conversation qui l'a stocké. Le réaffecter à l'agent volerait le
        // fichier à son parent — et c'est précisément pour cela que le rappel
        // s'adresse désormais par `recordId` plutôt que par le couple
        // (attId, convId), qui ment dès que les deux diffèrent.
        try { await putResource(record); } catch (e) { /* cache session déjà à jour */ }
      }
      sink.acks.push({ kind: 'attachment_recalled', attId: attRef, recordId: record.id,
        resourceName: record.name, mime: record.mime, convId: activeId });
      if (record.mime && record.mime.startsWith('image/')) {
        // Brief A2 (probe validée 2026-07-05, voie (b)) : les pixels SONT
        // ré-injectés au modèle, non pas dans ce résultat role:'tool' (textuel,
        // et un contenu image y confabule quand il est strippé — cf. contrôle
        // de probe), mais via un message user SYNTHÉTIQUE porteur de la part
        // image. Deux voies complémentaires selon le moment :
        //  - tour COURANT : on empile ici l'injection ; la boucle runConversation
        //    (api.js) la draine et pousse le message user DANS `messages` après
        //    les tool results, pour que le tour suivant le voie ;
        //  - envois ULTÉRIEURS (thread rechargé) : resolveRecallImages +
        //    expandThread régénèrent le message depuis l'ack persisté (attId).
        // La dataUrl est reconstruite depuis le record FIGÉ (byte-stable) et
        // n'est jamais persistée (seul attId l'est). Le tool result ci-dessous
        // ne fait qu'annoncer l'image qui suit.
        if (record.data) {
          sink.images.push({
            attId: attRef,
            dataUrl: 'data:' + record.mime + ';base64,' + arrayBufferToBase64(record.data),
          });
        }
        // « affichée », pas « ré-affichée » : vrai aussi quand la bulle la montre
        // déjà et que le rappel ne la répète pas (recallImageShownEarlier).
        return 'Image ' + attRef + ' affichée à l\'utilisateur ; son contenu suit dans le message suivant.';
      }
      // Texte en clair : inline par construction, ou binaire dont les OCTETS
      // sont du texte (recordTextPayload, resources.js) — texte rétrogradé par
      // sa taille, fichier stocké avant la détection par contenu, ressource MCP
      // typée application/octet-stream. Rendre « non lisible » sur un texte
      // envoyait le modèle essayer tous les outils avant js__eval.
      // En-tête (AZ-g) : handle tel que passé, nom, taille, lignes, empreinte
      // — celle qu'attend miaou__resource__edit.
      const textual = recordTextPayload(record, recallTextMaxBytes());
      if (textual && textual.text != null) return recordReadHeader(ref, record, textual.text) + '\n\n' + textual.text;
      const desc = formatResourceDescriptor({ id: record.id, mime: record.mime, name: record.name, size: record.size });
      if (textual && textual.tooLarge) return recordReadHeader(ref, record, null) + '\n\n' + desc + ' — ' + tooLargeTextNotice(ref);
      return desc + ' — contenu non lisible directement.';
    },
  },
  {
    name: 'files__list',
    description:
      "Liste les fichiers de la bibliothèque de l'espace actif (id, nom, type, " +
      "taille, provenance, description quand elle existe). Utiliser avant " +
      "files__read pour retrouver l'identifiant d'un fichier (file-N).",
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args, ctx) => {
      // Herméticité (piège 18, lot Cbis) : bibliothèque du Space actif SEULEMENT.
      // Espace de la GÉNÉRATION (ctx, lot T-1c), jamais celui affiché —
      // même pattern que conv__get.
      const spaceId = ctx.spaceId;
      const entries = getCachedLibraryEntriesBySpace(spaceId);   // resources.js (chargé avant)
      // `description` incluse : c'est ici, et plus dans un manifeste injecté à
      // chaque tour, qu'elle est servie au modèle (la note du message système
      // annonce le nombre de fichiers et renvoie à cet outil). L'omettre
      // rendrait la description inatteignable dès que le réglage
      // `libraryManifestInContext` est à false, c'est-à-dire par défaut.
      const light = entries.map(e => {
        const row = {
          id: libraryRefFromId(e.id), name: e.name, mime: e.mime, size: e.size,
          source: e.source || null,
        };
        if (e.description) row.description = e.description;
        return row;
      });
      toolAcks().push({ kind: 'files_list', count: light.length });
      return JSON.stringify(light);
    },
  },
  {
    name: 'files__read',
    description:
      "Lit un fichier de la bibliothèque de l'espace actif par son identifiant " +
      "(file-N, obtenu via files__list). Un fichier texte est renvoyé en clair, " +
      "précédé d'une ligne d'en-tête (handle, nom, taille, lignes, empreinte sha256) ; " +
      "un binaire (PDF, Office, zip…) est routé vers les outils d'extraction de " +
      "documents ; une image est soumise à la capacité de vision du modèle actif.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Identifiant du fichier (file-N)' },
      },
      required: ['id'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args, ctx) => {
      const spaceId = ctx.spaceId;
      const recordId = parseLibraryRef(String(args.id || ''));   // resources.js
      if (!recordId) return toolFail('files__read', 'Fichier introuvable.');
      const record = getCachedRecord(recordId);   // resources.js — cache session unifié
      // Foreign-Space ou id inconnu → même posture no-oracle que conv__get/mémoires
      // (message ET ack identiques dans les deux sorties : aucun oracle créé).
      if (!record || record.kind !== 'library' || record.spaceId !== spaceId) return toolFail('files__read', 'Fichier introuvable.');
      toolAcks().push({ kind: 'files_read', id: args.id, resourceName: record.name, mime: record.mime });
      if (record.mime && record.mime.startsWith('image/')) {
        // La paire de la génération qui appelle, pas celle de l'écran.
        const gen = typeof generationFor === 'function' ? generationFor(ctx.convId) : null;
        const model = gen ? gen.model : (typeof activeModel === 'function' ? activeModel() : '');
        const server = (gen && gen.server) || (typeof activeApiServer === 'function' ? activeApiServer() : null);
        if (!serverModelVisionEnabled(server, model)) {
          // Seul échec de ce fichier qui survient APRÈS le push de l'ack files_read
          // (le fichier a bien été trouvé et lu — c'est sa PRÉSENTATION au modèle qui
          // échoue). Pas de toolFail ici : il pousserait un SECOND ack, et le fil
          // afficherait « fichier lu » suivi de « échec » pour un unique appel. On
          // marque l'ack déjà poussé, qui vire au rouge (ackIsError) en gardant sa
          // trace (nom du fichier, mime).
          updateLastPendingToolAck({ error: true });
          return binaryReadHeader(String(args.id), record) + '\n\n' +
            'Ce contenu (image) ne peut pas être présenté à ce modèle (pas de capacité de vision).';
        }
        // Pas de placeholder muet, mais pas non plus de ré-injection de pixels ici :
        // v1 se limite à la posture explicite ; la ré-injection suivrait le même
        // mécanisme que recall_attachment si un besoin se confirme (hors scope Cbis-3).
        return binaryReadHeader(String(args.id), record) + '\n\n' +
          formatResourceDescriptor({ id: record.id, mime: record.mime, name: record.name, size: record.size }) +
          ' — image, capacité de vision présente mais non ré-injectée par cet outil.';
      }
      const textual = recordTextPayload(record, recallTextMaxBytes());
      if (textual && textual.text != null) return recordReadHeader(String(args.id), record, textual.text) + '\n\n' + textual.text;
      if (textual && textual.tooLarge) {
        return recordReadHeader(String(args.id), record, null) + '\n\n' +
          formatResourceDescriptor({ id: record.id, mime: record.mime, name: record.name, size: record.size }) +
          ' — ' + tooLargeTextNotice(String(args.id));
      }
      // Binaire (PDF/Office/zip…) : routé via le hook d'inflation généralisé
      // (callDocsInflatedRemoteTool, accès modèle en lecture) — le modèle lit via les outils
      // mcp_docs list/read, comme pour un attachment de message.
      return binaryReadHeader(String(args.id), record) + '\n\n' +
        formatResourceDescriptor({ id: record.id, mime: record.mime, name: record.name, size: record.size }) +
        ' — contenu binaire, non inlinable directement ; utiliser les outils de lecture de documents (mcp_docs).';
    },
  },
  {
    name: 'files__promote',
    // Description v4 (lot AZ-2) : le dépôt passe sous le mode de la bibliothèque
    // (« Demander » pose une carte, « Fichiers libres » dépose, « Lecture seule »
    // refuse) ; le consentement ne repose plus sur la doctrine. Le QUAND reste
    // dans FILES_DOCTRINE et la skill système files-library.
    description:
      "Copie un contenu dans la bibliothèque persistante de l'espace actif, avec une " +
      "description de ce que le fichier EST (pas un résumé de son contenu). La source " +
      "est soit une pièce jointe du tour courant (att-N), soit une ressource de session " +
      "res_… — y compris une ressource que TU as toi-même créée via " +
      "miaou__resource__create, ce qui te permet de déposer dans la bibliothèque un " +
      "fichier que tu as produit. Selon le réglage de la conversation, le dépôt peut " +
      "attendre l'approbation de l'utilisateur.",
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Source à déposer : pièce jointe du tour courant (att-N) ou ressource de session (res_<id>)' },
        description: { type: 'string', description: 'Description factuelle de ce que le fichier EST, pas un résumé de son contenu. Phrase complète : majuscule initiale, point final, ≤ 2 phrases' },
        name: { type: 'string', description: 'Nom optionnel (défaut : nom du fichier d\'origine ; à fournir pour une ressource créée sans nom)' },
      },
      required: ['ref', 'description'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    handler: (args, ctx) => filesPromoteHandler(args, ctx),
  },
  {
    // Lot AZ-2 — édition par passages d'un fichier de la bibliothèque, sous le
    // mode de la conversation. Même contrat que resource__edit (noyau
    // applyTextEdits, empreinte attendue) ; forme unique, tout requis sauf la
    // description (AZ-f).
    name: 'files__edit',
    description:
      "Remplace un ou plusieurs passages d'un fichier texte de la bibliothèque (file-<id>), " +
      "listés dans edits : chaque old est recopié exactement du texte lu et n'y figure qu'une " +
      "fois ; tous les passages du fichier en un seul appel, appliqué en entier ou pas du tout. " +
      "expected_sha256 est l'empreinte que donne l'en-tête de miaou__files__read (ou le " +
      "résultat de la dernière écriture). description : seulement si ce que le fichier EST " +
      "change, jamais pour résumer la modification. Selon le réglage de la conversation, " +
      "l'écriture peut attendre l'approbation de l'utilisateur.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Fichier de la bibliothèque à modifier (file-<id>)' },
        edits: {
          type: 'array', minItems: 1, maxItems: EDITS_MAX,
          description: 'Remplacements {old, new} ; un seul pour un passage',
          items: {
            type: 'object',
            properties: {
              old: { type: 'string', description: 'Passage à remplacer, recopié exactement du texte lu' },
              new: { type: 'string', description: 'Texte qui le remplace' },
            },
            required: ['old', 'new'],
          },
        },
        expected_sha256: { type: 'string', description: 'Empreinte de la dernière lecture (en-tête de miaou__files__read) ou de la dernière écriture' },
        description: { type: 'string', description: 'Nouvelle description, seulement si ce que le fichier EST change' },
      },
      required: ['id', 'edits', 'expected_sha256'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    handler: (args, ctx) => filesEditHandler(args, ctx),
  },
  {
    // Lot AZ-2 — remplacement complet d'un fichier de la bibliothèque par une
    // ressource ou une pièce jointe (AZ-h) : le chemin d'une réécriture calculée
    // (js__eval qui écrit avec emit). Nom conservé, binaire accepté.
    name: 'files__write',
    description:
      "Remplace tout le contenu d'un fichier de la bibliothèque (file-<id>) par celui d'une " +
      "ressource res_… ou d'une pièce jointe att-N (from) — par exemple le résultat de " +
      "miaou__js__eval écrit avec emit(). Le nom du fichier est conservé, son type devient " +
      "celui de la source. expected_sha256 est l'empreinte du fichier REMPLACÉ (en-tête de " +
      "miaou__files__read), pas celle de la source. description : seulement si ce que le " +
      "fichier EST change. Selon le réglage de la conversation, l'écriture peut attendre " +
      "l'approbation de l'utilisateur.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Fichier de la bibliothèque à remplacer (file-<id>)' },
        from: { type: 'string', description: 'Source du nouveau contenu : res_<id> ou att-N' },
        expected_sha256: { type: 'string', description: 'Empreinte du fichier remplacé (en-tête de miaou__files__read)' },
        description: { type: 'string', description: 'Nouvelle description, seulement si ce que le fichier EST change' },
      },
      required: ['id', 'from', 'expected_sha256'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    handler: (args, ctx) => filesWriteHandler(args, ctx),
  },
  {
    name: 'resource__create',
    // Description v1 (lot O) : QUOI (ranger un texte fourni en ressource res_…)
    // + l'aval js__eval (AUDIT-O §7bis) pour guider le modèle sans dupliquer le
    // QUAND, porté par RESOURCE_DOCTRINE (ROOT_SYSTEM_PROMPT). Mode inline
    // UNIQUEMENT — la conversion d'un tool result passé est un outil séparé
    // (resource__from_result).
    description:
      "Range un texte que TU fournis directement (contenu déjà en main : composé, " +
      "recomposé, ou recopié) en ressource res_… adressable, sans l'afficher tel quel " +
      "dans ta réponse. Le handle renvoyé se passe ensuite à miaou__js__eval(handle, code) " +
      "pour compter/filtrer/agréger/extraire sans repayer ce texte en tokens à chaque tour. " +
      "N'accepte PAS de référence à un résultat d'outil passé — pour convertir un tool " +
      "result déjà dans l'historique, utilise miaou__resource__from_result. Le contenu " +
      "est stocké tel quel : si tu poses une amorce destinée à être prolongée (en-tête " +
      "de CSV, préambule de rapport), termine-la toi-même par un saut de ligne — rien " +
      "n'en ajoutera un avant le premier ajout.",
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Texte à matérialiser en ressource' },
        // Le nom n'est pas qu'une étiquette interne : il s'affiche À L'UTILISATEUR
        // dans la trace « Ressource enregistrée › <nom> » du fil. L'ancienne
        // rédaction annonçait le repli (« défaut : "resource" »), ce qui en
        // faisait une issue légitime — et un modèle qui l'a prise au mot a
        // produit une trace « Ressource enregistrée › resource », où le nom
        // occupe la place d'un nom sans en être un. Le repli EXISTE toujours
        // côté handler (contrat inchangé, `name` reste optionnel, aucun appel
        // existant ne casse) ; ce qui change est qu'on cesse de l'annoncer.
        name: { type: 'string',
          description: 'Nom du fichier, avec son extension (ex. "rapport.md"). ' +
            "Affiché tel quel à l'utilisateur dans la trace de l'appel : nomme ce que ce " +
            'contenu EST, jamais un terme générique.' },
        mime: { type: 'string', description: 'Type MIME optionnel (défaut : "text/plain")' },
      },
      required: ['content'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      // validateResourceCreateArgs reste PURE (testée à part) : elle renvoie le
      // message, c'est le site de sortie qui pousse l'ack (cf. toolFail).
      const invalid = validateResourceCreateArgs(args);
      if (invalid) return toolFailIn(sink, 'resource__create', invalid);
      const content = String(args.content || '');
      const mime = args.mime ? String(args.mime).trim() : 'text/plain';
      const name = args.name ? String(args.name).trim() : 'resource';
      const activeId = ctx.convId;
      const id = await _storeBlock(mime, name, utf8Encode(content), 'inline', activeId, Date.now(), Math.random, null, { sink });
      if (!id) return toolFailIn(sink, 'resource__create', 'Échec de stockage.');
      // JAMAIS _makeResourceRef ici (AUDIT-O §5) : un [resource_ref:…] vers un
      // record 'inline' ré-inlinerait tout le contenu au tour suivant. L'ack
      // resource_stored est déjà poussé par _storeBlock, rien à pousser ici.
      const stored = getCachedRecord(id);
      return formatInlineHandleForModel(id, mime, stored) + shaSentence(stored);
    },
  },
  {
    name: 'resource__from_result',
    // Description v1 (lot O-2) : QUOI (convertir un tool result passé en
    // ressource res_… + ALLÉGER le contexte, le gros contenu quitte l'historique)
    // + l'aval js__eval mutualisé avec resource__create. Le QUAND est en doctrine
    // (RESOURCE_DOCTRINE). Adressage par id call:… exposé sur chaque tool result
    // réinjecté (expandThread, marqueur [call:…]).
    description:
      "Convertit un RÉSULTAT d'outil déjà présent plus haut dans la conversation " +
      "(ciblé par son id call:… affiché en tête du résultat) en ressource res_… " +
      "adressable, ET allège le contexte : le gros contenu quitte l'historique, " +
      "remplacé par un handle compact + ta description. Le handle se passe ensuite à " +
      "miaou__js__eval(handle, code) pour compter/filtrer/agréger/extraire sans " +
      "repayer ce texte en tokens. Pour ranger un texte que TU fournis directement " +
      "(pas un résultat d'outil passé), utilise miaou__resource__create.",
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Id call:… du résultat d\'outil à convertir (affiché en tête de ce résultat)' },
        description: { type: 'string', description: 'Court résumé de ce que contient le résultat converti (tu l\'as lu) — remplace le contenu dans l\'historique' },
        // Le nom n'est pas qu'une étiquette interne : il s'affiche À L'UTILISATEUR
        // dans la trace « Ressource enregistrée › <nom> » du fil. L'ancienne
        // rédaction annonçait le repli (« défaut : "resource" »), ce qui en
        // faisait une issue légitime — et un modèle qui l'a prise au mot a
        // produit une trace « Ressource enregistrée › resource », où le nom
        // occupe la place d'un nom sans en être un. Le repli EXISTE toujours
        // côté handler (contrat inchangé, `name` reste optionnel, aucun appel
        // existant ne casse) ; ce qui change est qu'on cesse de l'annoncer.
        name: { type: 'string',
          description: 'Nom du fichier, avec son extension (ex. "reponse-api.json"). ' +
            "Affiché tel quel à l'utilisateur dans la trace de l'appel : nomme ce que ce " +
            'résultat CONTIENT, jamais un terme générique.' },
      },
      required: ['ref', 'description'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const invalid = validateResourceFromResultArgs(args);
      if (invalid) return toolFailIn(sink, 'resource__from_result', invalid);
      const ref = String(args.ref || '').trim();
      const description = String(args.description || '').trim();
      const name = args.name ? String(args.name).trim() : 'resource';
      // Fil de la conversation qui APPELLE, pas celui de l'écran (piège 28) : un
      // agent ou une génération quittée des yeux répondaient « introuvable ».
      const target = workingThreadFor(ctx.convId);
      // Résolution + gel de la cible AVANT tout await (réentrance, mémoire
      // await_reentrancy_guard) : findAckByCallId partage la dérivation d'id
      // avec expandThread (source unique, jamais dupliquée).
      const hit = findAckByCallId(target ? target.thread : [], ref);
      if (!hit) return toolFailIn(sink, 'resource__from_result', 'Résultat introuvable.');
      const targetAck = hit.ack;
      if (isInlineHandleResult(targetAck.result)) {
        // Refus ACTIONNABLE : nommer la ressource, pas seulement constater.
        // « Ce résultat est déjà une ressource. » est vrai mais ne dit pas
        // LAQUELLE — le modèle doit alors la retrouver lui-même, et faute d'y
        // arriver il rappelle au hasard ou re-fetch l'URL (observé en prod le
        // 2026-09-22 : deux tours perdus, puis une conclusion fausse sur ses
        // propres capacités). L'id est dans le résultat ciblé : le lire coûte
        // une regex (souvenir `model-facing-text`, défaut « refus qui affirme
        // un fait vrai mais inactionnable »).
        // `recall_attachment` d'abord, et non `js__eval` : sur une ressource
        // 'inline' il rend le texte EN CLAIR (utf8Decode, handler ci-dessus),
        // donc c'est le geste qui répond littéralement à « je veux relire ce
        // résultat ». js__eval sert à en faire quelque chose sans le repayer
        // en tokens — autre besoin, cité ensuite.
        const already = inlineHandleResourceId(targetAck.result);
        return toolFailIn(sink, 'resource__from_result', already
          ? 'Ce résultat est déjà la ressource ' + already + ' — rien à convertir. '
            + 'Pour en relire le contenu : miaou__recall_attachment(ref="' + already + '"). '
            + 'Pour l\'exploiter sans le ramener dans ton contexte : passe ' + already
            + ' à miaou__js__eval.'
          : 'Ce résultat est déjà une ressource.');
      }
      const text = targetAck.result != null ? String(targetAck.result) : '';
      if (!text) return toolFailIn(sink, 'resource__from_result', 'Résultat vide, rien à convertir.');
      const mime = 'text/plain';
      const activeId = ctx.convId;
      const id = await _storeBlock(mime, name, utf8Encode(text), 'inline', activeId, Date.now(), Math.random, null, { sink });
      if (!id) return toolFailIn(sink, 'resource__from_result', 'Échec de stockage.');
      // JAMAIS _makeResourceRef (AUDIT-O §5) — record 'inline', un ref
      // ré-inlinerait tout au tour suivant. Handle compact + description modèle.
      const handle = formatInlineHandleForModel(id, mime, getCachedRecord(id)) + ' — ' + description;
      // APRÈS l'await : re-vérifier que la cible existe toujours (suppression/
      // navigation concurrente). Absente → la ressource reste valide, on renvoie
      // le handle sans réécrire (dégradation propre, PLAN-O étape 5).
      const now = workingThreadFor(ctx.convId);
      const still = now && findAckByCallId(now.thread, ref);
      if (still && !isInlineHandleResult(still.ack.result)) {
        // SEUL champ muté : le `result` de l'ack passé (payload modèle). Le rendu
        // UI de l'ack d'origine ne lit pas `result` → inchangé. `persist`
        // durabilise et émet conv-updated post-commit (piège 24, via saveConversation).
        still.ack.result = handle;
        now.persist();
      }
      // L'ack resource_stored est déjà poussé par _storeBlock ; rien à pousser.
      return handle;
    },
  },
  {
    name: 'resource__append',
    // Lot Y — écriture INCRÉMENTALE. Outil séparé plutôt qu'un mode de
    // resource__create (précédent lot O : deux outils plutôt qu'un bimodal, les
    // formes de paramètres divergent — ici `id` requis, ni `mime` ni `name`).
    // Le QUAND vit en doctrine (RESOURCE_DOCTRINE), le QUOI dans cette
    // description.
    description:
      "Ajoute du texte À LA FIN d'une ressource res_… existante, sans jamais " +
      "retransmettre ce qu'elle contient déjà. Sers-t'en pour construire un gros " +
      "contenu (CSV, rapport, agrégat) en plusieurs appels ou plusieurs tours : tu " +
      "n'écris à chaque fois que le morceau nouveau. Le handle reste le même et " +
      "s'utilise ensuite avec miaou__js__eval. La concaténation est LITTÉRALE : ton texte " +
      "est collé au dernier caractère déjà stocké, aucun séparateur n'est ajouté. Pour " +
      "construire un contenu ligne à ligne, termine chaque `content` par un saut de " +
      "ligne. Ne fonctionne que sur une ressource " +
      "res_… (pas sur une pièce jointe att-N ni un fichier de bibliothèque file-<id>).",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Handle res_<id> de la ressource existante à prolonger' },
        content: { type: 'string', description: 'Texte à ajouter à la fin du contenu actuel (le morceau NOUVEAU seulement) ; collé littéralement au dernier caractère stocké, donc termine-le par un saut de ligne si tu écris des lignes' },
      },
      required: ['id', 'content'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const invalid = validateResourceAppendArgs(args);
      if (invalid) return toolFailIn(sink, 'resource__append', invalid);
      const id = String(args.id || '').trim();
      // Cache session (herméticité, piège 18) : un res_… hors-scope y est absent
      // → « introuvable », jamais un oracle d'existence.
      const record = resolveHandleRecord(id, ctx);   // ctx EXPLICITE (piège 28)
      if (!record) return toolFailIn(sink, 'resource__append', 'Ressource introuvable : ' + id + '.');
      // _appendBlock est adressé par l'ID DE RECORD (record.id), JAMAIS par le
      // handle : pour un agent, un res_… peut être un ALIAS délégué au spawn
      // (resolveDelegatedRecordId, lot X-1b) qui n'est l'id d'aucun record — le
      // relire par handle échouerait silencieusement. resolveHandleRecord est le
      // seul résolveur, et c'est SON résultat qui adresse l'écriture.
      const out = await _appendBlock(record.id, String(args.content), false, sink);
      if (!out.ok) return toolFailIn(sink, 'resource__append', out.message);
      // JAMAIS _makeResourceRef (record 'inline' → ré-inlinerait tout au tour
      // suivant, piège du lot M) : handle compact, comme resource__create.
      return formatInlineHandleForModel(id, out.record.mime, out.record) +
        ' Ajout de ' + out.appendedLen + ' caractères.' + shaSentence(out.record);
    },
  },
  {
    // Lot AZ-1 — édition PAR PASSAGES d'une ressource texte, contrat d'`edit` du
    // serveur `local` (applyTextEdits, utils.js). Forme unique, tout requis
    // (mémoire `tool_schema_optional_only_forms`). Une pièce jointe ou une skill
    // n'est jamais modifiée : copie sur écriture vers une nouvelle res_.
    name: 'resource__edit',
    description:
      "Remplace un ou plusieurs passages d'une ressource texte res_…, listés dans edits : " +
      "chaque old est recopié exactement du texte lu et n'y figure qu'une fois ; tous les " +
      "passages d'une ressource en un seul appel, appliqué en entier ou pas du tout. " +
      "expected_sha256 est l'empreinte que donne l'en-tête de la dernière lecture (ou le " +
      "résultat de la dernière écriture ; pour une pièce jointe texte, son descripteur " +
      "[attachment att-N: …]). Sur une pièce jointe att-N ou une skill " +
      "skill:<slug>, rien n'est modifié : la version modifiée devient une nouvelle " +
      "ressource res_…, dont le résultat donne le handle.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Handle de la ressource (res_<id>), de la pièce jointe (att-N) ou de la skill (skill:<slug>)' },
        edits: {
          type: 'array', minItems: 1, maxItems: EDITS_MAX,
          description: 'Remplacements {old, new} ; un seul pour un passage',
          items: {
            type: 'object',
            properties: {
              old: { type: 'string', description: 'Passage à remplacer, recopié exactement du texte lu' },
              new: { type: 'string', description: 'Texte qui le remplace' },
            },
            required: ['old', 'new'],
          },
        },
        expected_sha256: { type: 'string',
          description: "Empreinte de la dernière lecture (en-tête de files__read, recall_attachment ou skills__read, descripteur d'une pièce jointe texte) ou de la dernière écriture" },
      },
      required: ['id', 'edits', 'expected_sha256'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const invalid = validateResourceEditArgs(args);
      if (invalid) return toolFailIn(sink, 'resource__edit', invalid);
      const id = String(args.id).trim();
      const expected = args.expected_sha256;
      // Mesuré le 2026-12-20 (Mistral Medium, 9 sur 10) : « Modifie désormais
      // res_… » seul se lisait « applique maintenant ta modification à res_… » —
      // le modèle rejouait le même remplacement sur la copie, refusé faute de
      // `old`. D'où « contient déjà », et la suite dite pour la seule suite à donner.
      const copied = (from, out, sourceLabel, then) => {
        sink.acks.push({ kind: 'resource_edited', id: out.id, resourceName: out.record.name,
          mime: out.record.mime, size: out.record.size, editsCount: out.count, copiedFrom: from });
        return sourceLabel + ' : la version modifiée est une nouvelle ressource ' + out.id +
          ' (« ' + out.record.name + ' »), qui contient déjà ' + (out.count > 1 ? 'tes ' + out.count + ' remplacements' : 'ton remplacement') +
          '. ' + then + ' ' + formatInlineHandleForModel(out.id, out.record.mime, out.record) + shaSentence(out.record);
      };
      const slug = parseSkillRef(id);
      if (slug) {
        // Skill (F11) : lue dans IDB (le cache de skills.js ne tient que les
        // méta). Système comprise : la copie en dérive une skill utilisateur.
        const meta = getSkillMeta(slug);
        if (!meta) return toolFailIn(sink, 'resource__edit', 'Skill introuvable : ' + slug + '.');
        const content = await getSkillContent(slug);
        if (content == null) return toolFailIn(sink, 'resource__edit', 'Contenu indisponible pour la skill : ' + slug + '.');
        const out = await copyEditedSource(skillEditSource(slug, content), args.edits, expected, ctx, sink);
        if (!out.ok) return toolFailIn(sink, 'resource__edit', out.message);
        return copied(id, out, id + ' est une skill, elle n\'est pas modifiée ici',
          meta.system === true
            ? 'Pour un autre changement, modifie désormais ' + out.id + '.'
            : 'Pour l\'appliquer à la skill : miaou__skills__replace avec slug « ' + slug + ' », from ' + out.id +
              ' et expected_sha256 = l\'empreinte de la SKILL (' + normalizeExpectedSha(expected) + '), pas celle de la copie. ' +
              'Pour un autre changement avant, modifie d\'abord ' + out.id + '.');
      }
      const record = resolveHandleRecord(id, ctx);   // ctx EXPLICITE (piège 28)
      if (!record) return toolFailIn(sink, 'resource__edit', 'Ressource introuvable : ' + id + '.');
      // Pièce jointe — y compris sous l'alias d'un agent (F5 (b)) : copie dans la
      // conversation de la génération, la pièce jointe déléguée n'est pas écrite.
      if (/^att_/.test(String(record.id || ''))) {
        const out = await copyEditedSource(record, args.edits, expected, ctx, sink);
        if (!out.ok) return toolFailIn(sink, 'resource__edit', out.message);
        return copied(id, out, id + ' est une pièce jointe, en lecture seule',
          'Pour un autre changement, modifie désormais ' + out.id + '.');
      }
      // _editBlock adressé par l'ID DE RECORD (alias d'agent : cf. resource__append).
      const out = await _editBlock(record.id, args.edits, expected, sink);
      if (!out.ok) return toolFailIn(sink, 'resource__edit', out.message);
      return formatInlineHandleForModel(id, out.record.mime, out.record) + ' ' + out.count +
        (out.count > 1 ? ' passages remplacés.' : ' passage remplacé.') + shaSentence(out.record);
    },
  },
  {
    name: 'memory__delete',
    description: "Retire un souvenir, à la demande de l'utilisateur (rétablissable depuis l'interface). Voir doctrine mémoire.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: "Identifiant du souvenir à retirer" },
        scope: { type: 'string', enum: MEMORY_TOOL_SCOPES, description: "Portée du souvenir visé" },
      },
      required: ['id', 'scope'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    handler: (args, ctx) => {
      if (!args.id) return toolFail('memory__delete', 'Identifiant manquant.');
      const existing = loadMemories().find(e => e.id === args.id);
      const refusal = memoryToolRefusal(args, ctx, existing);
      if (refusal) return toolFail('memory__delete', refusal);
      const meta = { by: 'model', convId: ctx.convId };
      const ack = { kind: 'memory_delete', id: args.id, content: existing.content, scope: args.scope };
      if (args.scope === 'space') {
        const saved = suppressMemory(args.id, meta);
        if (!saved.ok) return toolFail('memory__delete', memoryWriteFailText('retiré'));
        toolAcks().push(Object.assign(ack, { journalId: saved.journalId }));
        return memoryToolResult('delete', 'space');
      }
      const r = commitMemoryOps([memoryProposeOp('remove', ctx.spaceId, { memId: args.id, before: existing.content })], meta);
      if (!r.ok) return toolFail('memory__delete', r.reason === 'full' ? MEMORY_TOOL_RESULTS.full.delete : memoryWriteFailText('retiré'));
      toolAcks().push(Object.assign(ack, memoryProposalFields(r)));
      return memoryToolResult('delete', 'profile');
    },
  },
  {
    // Sous-namespace miaou__skills__ : énumère les skills ACTIVÉES (slug + name +
    // description + system) pour que le modèle découvre ce qu'il peut lire via
    // skills__read. `system` est exposé pour qu'il sache d'avance lesquelles
    // skills__write refusera (sinon il l'apprend par l'échec, ou promet à
    // l'utilisateur une modification impossible).
    // Les skills désactivées n'apparaissent JAMAIS (l'utilisateur les a coupées).
    name: 'skills__list',
    description:
      "Liste les skills disponibles (méta : slug, nom, description, system). Une skill est " +
      "un fragment d'instructions réutilisable. Appelle cet outil quand la demande " +
      "de l'utilisateur pourrait correspondre à une skill ; lis ensuite son contenu " +
      "avec miaou__skills__read en passant le slug. Ne liste que les skills activées. " +
      "Une skill dont `system` vaut true est fournie par l'application : lisible, mais " +
      "ni modifiable ni supprimable — miaou__skills__write la refuse.",
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args, ctx) => {
      // listEnabledSkills (skills.js) lit le cache mémoire — synchrone.
      // Skills servies par les serveurs MCP connectés en queue, marquées
      // `source: 'mcp'` et sans slug (cf. mcpSkillListEntries). Une skill d'une
      // carte (ou d'un enfant) coupée par le sélecteur du composer n'est PAS
      // listée : lister ce que le serveur ne sert plus enverrait le modèle
      // appeler une lecture qui sera refusée.
      const list = listEnabledSkills().map(s => ({ slug: s.slug, name: s.name, description: s.description, system: s.system === true }))
        .concat(filterMcpSkillEntries(mcpSkillListEntries(mcpSkillCatalogues()), mcpDisabledFor(ctx)));
      toolAcks().push({ kind: 'skill_list', count: list.length });
      return JSON.stringify(list);
    },
  },
  {
    // miaou__skills__read : renvoie le contenu Markdown complet d'une skill activée.
    // Les contrôles (introuvable / désactivé) lisent le cache mémoire → ERREUR
    // SYNCHRONE (testable QuickJS). Le contenu lui-même est en IDB → fetch ASYNC
    // (Promise) ; callInternalTool gère un handler thenable. NE passe PAS par
    // l'injection figée de la slash-commande : c'est un tool_result normal, dont
    // le contenu doit être disponible au modèle dès ce tour.
    name: 'skills__read',
    // Description et schéma ci-dessous : forme SANS serveur de skills MCP. Dès
    // qu'un serveur connecté déclare l'extension, `skillsReadToolDef` les
    // remplace (composé par `exposedTools`, comme `agent__spawn`) : `server`
    // et `uri` ne sont payés à chaque tour que par qui en a l'usage.
    description:
      "Lit le contenu complet d'une skill par son slug (obtenu via miaou__skills__list). " +
      "Renvoie les instructions de la skill, à suivre pour la suite de la réponse. " +
      "Erreur claire si le slug est inconnu ou la skill désactivée.",
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Slug de la skill à lire' },
      },
      required: ['slug'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args, c) => {
      const sink = sinkOf(c);   // file du tour, tenue pour l'après-await (AZ-0a)
      const target = resolveSkillReadTarget(args, mcpSkillCatalogues());
      if (target.error) return toolFailIn(sink, 'skills__read', target.error);
      if (target.kind === 'mcp') return readMcpSkillForModel(target, c);
      const slug = target.slug;   // non vide : resolveSkillReadTarget refuse l'appel sans argument
      const meta = getSkillMeta(slug);                 // cache mémoire (synchrone)
      if (!meta) return toolFailIn(sink, 'skills__read', mcpSkillHintForSlug(slug, mcpSkillCatalogues()) || ('Skill introuvable : ' + slug));
      if (meta.enabled === false) return toolFailIn(sink, 'skills__read', 'Skill désactivée : ' + slug);
      // Activée : fetch IDB async. L'ack est poussé une fois le contenu obtenu.
      return getSkillContent(slug).then(content => {
        if (content == null) return toolFailIn(sink, 'skills__read', 'Contenu indisponible pour la skill : ' + slug);
        // Nom d'affichage de la skill stocké en `title` (pas `name` : onEnrichLastAck
        // écrase `name` avec le nom canonique de l'outil pour la réinjection cross-turn).
        sink.acks.push({ kind: 'skill_read', slug, title: meta.name });
        // En-tête (F11b d'AZ-1) : handle `skill:<slug>` et empreinte du corps
        // encodé en UTF-8, celle qu'attendent resource__edit et skills__replace.
        return skillReadHeader(slug, meta.name, content) + '\n\n' + content;
      });
    },
  },
  {
    // miaou__skills__write : crée ou modifie une skill. Garde-fou : modifier un
    // slug EXISTANT exige overwrite:true explicite (sinon erreur claire, aucune
    // écriture) — évite qu'un modèle écrase une skill par un slug déjà pris sans
    // s'en rendre compte. Merge partiel en modification : les champs omis
    // (name/description/content) conservent la valeur existante ; `autotrigger`
    // n'est PAS exposé au modèle (réservé au toggle utilisateur du drawer,
    // cf. docs/skills.md stage 2) et est toujours préservé tel quel depuis
    // l'enregistrement existant (false par défaut en création, comme putSkill).
    // Contrôles slug/existence = cache mémoire (synchrone) ; lecture de
    // l'existant + écriture = IDB (async, pattern skills__read/putSkill).
    name: 'skills__write',
    description:
      "Crée ou modifie une skill (fragment d'instructions Markdown réutilisable). " +
      "Si le slug existe déjà, passe overwrite:true pour la modifier (sinon erreur, " +
      "aucune écriture) ; les champs omis conservent leur valeur actuelle. Une " +
      "nouvelle skill est activée par défaut. Les skills système (marquées `system` " +
      "par miaou__skills__list, ou [système] dans le contexte) sont fournies par " +
      "l'application et refusées ici : ne tente pas de les modifier. Pour changer " +
      "quelques passages d'une skill existante sans la réécrire : " +
      "miaou__resource__edit sur skill:<slug>, puis miaou__skills__replace.",
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Identifiant de la skill (charset lettres/chiffres/tiret/underscore, sans espace)' },
        name: { type: 'string', description: 'Nom affiché de la skill' },
        description: { type: 'string', description: 'Description courte de la skill' },
        content: { type: 'string', description: 'Corps Markdown complet de la skill' },
        enabled: { type: 'boolean', description: 'Skill activée (défaut : true à la création, inchangé en modification)' },
        overwrite: { type: 'boolean', description: 'Requis (true) pour modifier une skill dont le slug existe déjà' },
      },
      required: ['slug'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    handler: (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const slug = String((args && args.slug) || '').trim();
      const existingMeta = slug ? getSkillMeta(slug) : null;
      if (existingMeta && existingMeta.system === true) {
        return toolFailIn(sink, 'skills__write', 'Skill système : « ' + slug + ' » n\'est pas modifiable par cet outil.');
      }
      // validateSkillSlug reste PURE (testée à part) : elle renvoie le message,
      // c'est le site de sortie qui pousse l'ack.
      const err = validateSkillSlug(slug, existingMeta ? [] : listAllSkillsCache().map(s => s.slug));
      if (err) return toolFailIn(sink, 'skills__write', err);
      if (existingMeta && args.overwrite !== true) {
        return toolFailIn(sink, 'skills__write', 'Une skill « ' + slug + ' » existe déjà. Passe overwrite:true pour la modifier.');
      }
      // Modification SANS aucun champ (lot AZ-1, mesuré le 2026-12-20 : gpt-oss
      // appelait overwrite:true sans content, 3 fois sur 3) : le merge partiel
      // gardait tout et l'outil répondait « Skill modifiée » — le modèle annonçait
      // une modification qui n'avait pas eu lieu. Refus qui dit quoi passer.
      if (existingMeta && skillsWriteChangesNothing(args)) {
        return toolFailIn(sink, 'skills__write', 'Rien à modifier dans « ' + slug + ' » : passe content (le corps complet), ' +
          'name, description ou enabled. Pour changer quelques passages sans tout réécrire : miaou__resource__edit sur skill:' +
          slug + ', puis miaou__skills__replace.');
      }
      const created = !existingMeta;
      const finish = (base) => {
        const rec = {
          slug,
          name: args.name != null ? String(args.name) : (base ? base.name : ''),
          description: args.description != null ? String(args.description) : (base ? base.description : ''),
          content: args.content != null ? String(args.content) : (base ? base.content : ''),
          enabled: args.enabled != null ? args.enabled === true : (base ? base.enabled !== false : true),
          autotrigger: base ? base.autotrigger === true : false,
        };
        return putSkill(rec).then(() => {
          sink.acks.push({ kind: 'skill_write', slug, title: rec.name, created });
          return (created ? 'Skill créée : ' : 'Skill modifiée : ') + slug;
        });
      };
      return created ? finish(null) : getSkillRecord(slug).then(finish);
    },
  },
  {
    // F11 d'AZ-1 — remplacement du CORPS d'une skill par le contenu d'un texte
    // déjà stocké (res_, pièce jointe, fichier de bibliothèque), calqué sur
    // files__write (AZ-2) : la skill s'édite par passages sur sa copie
    // (resource__edit sur skill:<slug>), puis la copie revient ici. Outil à part
    // plutôt qu'un `from` sur skills__write, dont tout est facultatif : une forme
    // exclusive toute facultative faisait boucler les modèles (F11a). Nom,
    // description, activation et autotrigger conservés.
    name: 'skills__replace',
    description:
      "Remplace tout le contenu d'une skill existante (non système) par celui d'un texte " +
      "déjà stocké : une ressource res_… (typiquement la copie modifiée que " +
      "miaou__resource__edit rend pour skill:<slug>), une pièce jointe att-N ou un fichier " +
      "file-<id>. Nom, description et activation sont conservés. expected_sha256 est " +
      "l'empreinte de la SKILL telle que lue (en-tête de miaou__skills__read).",
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Slug de la skill à remplacer' },
        from: { type: 'string', description: 'Handle du texte source : res_<id>, att-N ou file-<id>' },
        expected_sha256: { type: 'string', description: "Empreinte de la skill lue (en-tête de miaou__skills__read)" },
      },
      required: ['slug', 'from', 'expected_sha256'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const slug = String((args && args.slug) || '').trim();
      const from = String((args && args.from) || '').trim();
      const expected = normalizeExpectedSha(args && args.expected_sha256);
      // Un agent n'écrit que ses ressources (AZ-i) : exclu de sa trousse
      // (agentDelegatableToolNames), refusé ici en défense.
      if (typeof askUserRefusal === 'function' && askUserRefusal(ctx) === 'agent') {
        return toolFailIn(sink, 'skills__replace', 'Un agent ne modifie pas les skills : rends le texte (handle res_…) dans ton compte rendu ; la conversation qui t\'a lancé l\'appliquera.');
      }
      if (!slug) return toolFailIn(sink, 'skills__replace', 'Slug manquant.');
      if (!from) return toolFailIn(sink, 'skills__replace', 'Source manquante (from).');
      if (!expected) return toolFailIn(sink, 'skills__replace', 'expected_sha256 requis : l\'empreinte de l\'en-tête de miaou__skills__read.');
      if (!/^[0-9a-f]{64}$/.test(expected)) return toolFailIn(sink, 'skills__replace', EXPECTED_SHA_MALFORMED);
      const meta = getSkillMeta(slug);
      if (!meta) return toolFailIn(sink, 'skills__replace', 'Skill introuvable : ' + slug + '. Pour en créer une, utilise miaou__skills__write.');
      if (meta.system === true) {
        return toolFailIn(sink, 'skills__replace', 'Skill système : « ' + slug + ' » n\'est pas modifiable par cet outil.');
      }
      const family = classifyHandleRef(from);
      if (family !== 'resource' && family !== 'att' && family !== 'file') {
        return toolFailIn(sink, 'skills__replace', 'Source invalide : ' + from + ' (attendu res_<id>, att-N ou file-<id>).');
      }
      // Source résolue AVANT tout await (cache session, ctx explicite).
      const source = family === 'att'
        ? (getCachedRecordByAttId(from, ctx.convId) || resolveHandleRecord(from, ctx))
        : resolveHandleRecord(from, ctx);
      if (!source) return toolFailIn(sink, 'skills__replace', 'Source introuvable : ' + from + '.');
      if (!recordIsEditableText(source)) {
        return toolFailIn(sink, 'skills__replace', '« ' + (source.name || from) + ' » n\'est pas un texte : une skill ne peut pas en reprendre le contenu.');
      }
      let text = utf8Decode(source.data);
      if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
      const base = await getSkillRecord(slug);
      if (!base) return toolFailIn(sink, 'skills__replace', 'Skill introuvable : ' + slug + '.');
      // Garde sur la SKILL remplacée (édition concurrente dans le tiroir ou un
      // autre onglet) ; l'empreinte actuelle n'est pas citée (S2-10 de `local`).
      // L'empreinte de la SOURCE au lieu de celle de la skill (mesuré le 2026-12-20,
      // Mistral Medium) : le dire, plutôt que « la skill a changé », qui est faux.
      if (expected !== skillContentSha(base.content) && expected === recordSha256(source)) {
        return toolFailIn(sink, 'skills__replace', 'expected_sha256 est l\'empreinte de ' + from + ', la source : ' +
          'passe celle de la skill « ' + slug + ' » telle que lue (en-tête skill:' + slug + ' de miaou__skills__read).');
      }
      if (skillContentSha(base.content) !== expected) {
        return toolFailIn(sink, 'skills__replace', 'La skill « ' + slug + ' » a changé depuis la lecture : relis-la (miaou__skills__read) avant de la remplacer.');
      }
      const rec = Object.assign({}, base, { content: text });
      await putSkill(rec);
      sink.acks.push({ kind: 'skill_write', slug, title: rec.name, created: false });
      return 'Skill modifiée : ' + slug + ' (contenu remplacé par celui de ' + from + '). Empreinte : sha256 ' +
        skillContentSha(text) + '.';
    },
  },
  {
    // Aide utilisateur servie à la demande depuis HELP_CONTENT (contenu build-time
    // injecté depuis src/help.md). Handler SYNCHRONE (const en mémoire) → testable
    // QuickJS. L'enum `topic` dérive de Object.keys(HELP_CONTENT) : même source que
    // le contenu, pas de drift. `required` vide : topic absent/inconnu → apercu.
    // Sous QuickJS HELP_CONTENT vaut {} → enum vide (assumé par les tests).
    name: 'about',
    description:
      "Sert l'aide utilisateur de MIAOU (l'application), section par section. Appelle " +
      "cet outil quand l'utilisateur demande comment faire quelque chose dans MIAOU, " +
      "ce qu'est une fonctionnalité (espaces, pièces jointes, mémoire, skills, MCP, " +
      "exports…), ou où sont ses données — plutôt que de deviner. Passe un topic ; " +
      "sans topic, tu obtiens la vue d'ensemble. Consulte UN topic ciblé, celui qui " +
      "répond à la question posée. Ne parcours JAMAIS tous les topics par principe ou " +
      "par curiosité : c'est une perte de temps qui ne sert pas l'utilisateur. Si tu " +
      "ne sais pas quel topic viser, utilise about_search plutôt que de tout lire.",
    inputSchema: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          description: 'Sujet d\'aide à consulter (défaut : apercu).',
          enum: Object.keys(HELP_CONTENT),
        },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args) => {
      const requested = String((args && args.topic) || '').trim();
      // topic inconnu/absent → apercu (défaut). Fallback string vide si même
      // apercu manque (HELP_CONTENT={} sous QuickJS non stubé).
      const topic = HELP_CONTENT[requested] != null ? requested : 'apercu';
      const content = HELP_CONTENT[topic];
      toolAcks().push({ kind: 'about_read', topic });
      // Jetons {{…}} résolus depuis les constantes vivantes (cf.
      // resolveHelpPlaceholders) : l'aide ne cite jamais une valeur figée au
      // build alors que la config du déploiement en dit une autre.
      return content != null ? resolveHelpPlaceholders(content, helpPlaceholderValues()) : 'Aide indisponible.';
    },
  },
  {
    // Recherche de mots-clefs dans les sections d'aide, pour trouver le bon
    // `topic` sans deviner ou lister tous les sujets. Délègue à
    // searchHelpContent (utils.js, pure) — même garantie que `about` : aucun
    // drift possible, HELP_CONTENT est la seule source. Handler SYNCHRONE.
    name: 'about_search',
    description:
      "Cherche un ou plusieurs mots-clefs (séparés par des espaces) dans l'aide " +
      "utilisateur de MIAOU et renvoie les sections (topics) qui contiennent TOUS " +
      "ces mots-clefs, avec des extraits de chacune. Ces extraits sont indicatifs " +
      "et PEUVENT NE PAS couvrir le passage pertinent (une section peut mentionner " +
      "autre chose ailleurs). Ne conclus JAMAIS qu'une fonctionnalité n'existe pas " +
      "sur la seule base des extraits : si un topic est trouvé et que la question " +
      "porte sur un détail précis, appelle `about(topic)` pour lire la section " +
      "entière avant de répondre.",
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Mots-clefs à chercher, séparés par des espaces (ET logique).',
        },
      },
      required: ['query'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args) => {
      const query = String((args && args.query) || '').trim();
      if (!query) return toolFail('about_search', 'query manquant.');
      const results = searchHelpContent(helpContentResolved(), query);
      toolAcks().push({ kind: 'about_search', query, count: results.length });
      if (results.length === 0) {
        return 'Aucun sujet d\'aide ne contient tous ces mots-clefs : ' + query;
      }
      return JSON.stringify(results);
    },
  },
  {
    // miaou__js__eval (lot L) : exécute du JS écrit par le modèle dans un bac à
    // sable QuickJS-WASM sur le contenu TEXTUEL de ZÉRO à JS_EVAL_MAX_INPUTS ressources
    // clientes, chacune référencée par handle (att-N/file-<id>/res_<id>) sous une clé
    // que le modèle choisit (lot L-2), sans jamais charger les octets bruts en
    // contexte. Zéro entrée est un mode à part entière (calcul pur) : le prélude
    // guest ne dépend pas de `texts`, seules les primitives de lecture le font — ne
    // pas en appeler suffit. Handler ASYNC (lazy-load engine + exécution VM) → renvoie une
    // Promise<string> ; callInternalTool la mappe (précédent skills__read). Les
    // contrôles d'args (forme d'input_handles, code manquant) sont synchrones ; la
    // résolution des handles et l'exécution sont async. Résolution en REFUS TOTAL :
    // la PREMIÈRE clé fautive arrête tout, aucune exécution partielle sur des
    // entrées incomplètes (même doctrine que le refus de cap : refuser, pas dégrader). L'ack est poussé APRÈS résolution (le
    // résultat — ok/refus/erreur — n'est connu qu'à ce moment), pattern
    // skills__read. Herméticité (piège 18) : resolveHandleRecord lit le cache
    // session, un handle hors-scope → null → « handle introuvable » (pas d'oracle).
    name: 'js__eval',
    requiresSkill: 'js-eval',   // lecture imposée, cf. skillReadSince
    // Description dégraissée (campagne contexte) : ce qui EST parti est ce que
    // la skill système `js-eval` dit déjà, et mieux — l'énumération des
    // primitives et leur sémantique (§ « Primitives disponibles », liste
    // FERMÉE), le comportement littéral d'emit() et le MONTAGE output_handle en
    // 4 étapes (§ « Écrire un gros résultat »), le détail du mode calcul pur
    // (§ « Calcul sans aucune ressource »). Ce qui NE pouvait pas partir, et
    // que deux tests gardent : l'EXISTENCE de `output_handle`/`emit()` et le
    // caractère FACULTATIF d'input_handles. Une capacité que le modèle ne lit
    // qu'en skill est inatteignable pour qui n'ouvre pas la skill — les tests
    // exigent les deux porteurs, doctrine ET description, et ils ont raison :
    // c'est la description qu'on lit en composant l'appel. Le cap chiffré reste porté par
    // JS_EVAL_DOCTRINE (prompt racine), à laquelle la skill renvoie
    // explicitement — la description n'a jamais été le porteur de ce chiffre.
    // Ce qui RESTE est le contrat d'appel et le déclencheur : sans lui, le
    // modèle n'a aucune raison d'aller lire la skill. La clause de lecture
    // OBLIGATOIRE est le pivot du montage (JS_EVAL_DOCTRINE la pose aussi) :
    // la retirer romprait la chaîne doctrine → skill → appel correct.
    description:
      "Exécute du JavaScript (que tu écris) dans un bac à sable isolé, qui peut lire le " +
      "contenu TEXTUEL de ressources référencées par handle (att-N, file-<id> ou " +
      "res_<id>) sans le charger dans ton contexte. Sers-t'en pour interroger un gros " +
      "fichier (log, JSON-lines, CSV, texte) — compter, filtrer, agréger, extraire —, " +
      "pour CROISER plusieurs ressources en un seul appel, ou pour un calcul pur sans " +
      "rien lire : input_handles est FACULTATIF. La dernière valeur évaluée du code est " +
      "renvoyée ; une sortie trop grosse est refusée, et pour PRODUIRE un gros contenu " +
      "il faut passer output_handle et écrire au fil de l'eau avec emit(). N'inclus " +
      "jamais le contenu d'une ressource dans le code : il vient des primitives de " +
      "lecture du bac à sable. Lecture OBLIGATOIRE de la skill 'js-eval' avant " +
      "utilisation dans une conversation : elle donne les primitives, la forme exacte " +
      "des paramètres et les contraintes de sortie.",
    inputSchema: {
      type: 'object',
      properties: {
        input_handles: {
          type: 'object',
          description: 'Optionnel — ressources en entrée, sous la forme {"cle": "handle"} : ' +
            'jusqu\'à ' + JS_EVAL_MAX_INPUTS + ' clés (handles att-N, file-<id> ou res_<id> ; ' +
            'jamais le contenu ni un chemin). Tu choisis chaque clé : elle nomme la ressource ' +
            'dans ton code, où text("cle") la lit. Omets ce paramètre pour un calcul qui ne ' +
            'lit aucune ressource',
        },
        code: { type: 'string', description: 'Code JavaScript à exécuter ; sa dernière valeur évaluée est le résultat renvoyé' },
        output_handle: { type: 'string', description: 'Optionnel — handle res_<id> d\'une ressource existante (créée via miaou__resource__create) où écrire au fil de l\'eau. Sans ce paramètre, la primitive emit() n\'existe pas dans le bac à sable' },
      },
      required: ['code'],
    },
    // readOnlyHint: false INCONDITIONNEL (lot Y). L'outil ÉCRIT dès qu'un
    // output_handle est fourni ; JSON Schema ne sait pas conditionner une
    // annotation à la présence d'un paramètre optionnel, et un hint qui MENT dans
    // un mode d'usage réel est pire qu'un hint légèrement pessimiste dans l'autre.
    annotations: { readOnlyHint: false, destructiveHint: false },
    handler: (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const skillRefusal = refuseUnlessSkillRead('js__eval', toolCtx(ctx));
      if (skillRefusal) return skillRefusal;
      // `input_handles` ABSENT est un cas légitime (calcul pur : arithmétique,
      // manipulation de chaînes, vérification d'une formule — rien à lire). On
      // distingue donc « absent » de « présent mais malformé » : le premier passe,
      // le second reste refusé avec toutes les gardes d'origine. Confondre les
      // deux obligerait le modèle à fabriquer une ressource inutile pour avoir le
      // droit d'exécuter du JS, exactement ce que cette voie supprime.
      const hasInputs = !!(args && args.input_handles !== undefined && args.input_handles !== null);
      const rawInputs = hasInputs ? args.input_handles : null;
      const code = args && args.code != null ? String(args.code) : '';
      // Sorties PRÉCOCES (rien n'a été exécuté) → ack tool_failed. Les échecs de
      // l'exécution elle-même (cap, throw guest) gardent leur ack js_eval propre,
      // porteur du code et de ok:false — également rouge (ackIsError), mais avec
      // sa trace complète. Les deux ne se cumulent jamais : une sortie précoce
      // n'atteint pas le .then.
      //
      // Array.isArray est indispensable en plus du typeof : un tableau JSON est un
      // `typeof === 'object'`, et Object.keys y rendrait des indices numériques —
      // on accepterait silencieusement une forme positionnelle que le schéma ne
      // déclare pas, et dont les « clés » (0, 1, 2) ne porteraient aucune intention.
      if (hasInputs && (typeof rawInputs !== 'object' || Array.isArray(rawInputs))) {
        return toolFailIn(sink, 'js__eval', 'input_handles invalide (attendu un objet {"cle": "handle"}, ou rien du tout pour un calcul sans ressource).');
      }
      const inputKeys = hasInputs ? Object.keys(rawInputs) : [];
      if (inputKeys.length > JS_EVAL_MAX_INPUTS) {
        return toolFailIn(sink, 'js__eval', 'input_handles porte ' + inputKeys.length + ' clés, maximum ' +
          JS_EVAL_MAX_INPUTS + '.');
      }
      if (!code) return toolFailIn(sink, 'js__eval', 'Code manquant.');
      // REFUS TOTAL (décision 4 du brief) : la PREMIÈRE clé fautive arrête tout,
      // avant le moindre runInQuickJs. Pas d'exécution partielle sur des entrées
      // incomplètes — un code qui croise deux ressources et n'en reçoit qu'une
      // produirait un résultat faux d'apparence valide, bien pire qu'un refus.
      // Le message nomme la clé ET le handle : la clé est ce que le modèle a écrit
      // lui-même dans son code, la retrouver dans l'erreur lui dit quoi corriger.
      const texts = {};
      for (const key of inputKeys) {
        const handle = String(rawInputs[key] || '').trim();
        if (!handle) return toolFailIn(sink, 'js__eval', 'Handle manquant pour la clé "' + key + '".');
        if (classifyHandleRef(handle) === null) {
          return toolFailIn(sink, 'js__eval', 'Handle invalide pour la clé "' + key + '" : ' + handle +
            ' (attendu att-N, file-<id> ou res_<id>).');
        }
        const record = resolveHandleRecord(handle, ctx);   // ctx EXPLICITE (piège 28) ; impur : cache session (herméticité)
        if (!record || !record.data) {
          return toolFailIn(sink, 'js__eval', 'Handle introuvable pour la clé "' + key + '" : ' + handle + '.');
        }
        texts[key] = utf8Decode(record.data);   // resources.js — AL3 : contenu textuel
      }
      // output_handle (lot Y) — validé AVANT d'exécuter quoi que ce soit : un
      // handle de sortie invalide doit échouer sans faire calculer la VM pour
      // rien, et sans exposer un emit() qui n'aurait nulle part où écrire.
      // Même garde de famille que resource__append : SEULE la famille res_…
      // (les records _storeBlock) est appendable. Garde de forme seulement — la
      // nature du record est jugée plus bas (appendRefusalFor).
      const outHandle = String((args && args.output_handle) || '').trim();
      let outRecordId = null;
      if (outHandle) {
        if (classifyHandleRef(outHandle) !== 'resource') {
          return toolFailIn(sink, 'js__eval', 'output_handle invalide : ' + outHandle +
            ' (attendu res_<id> — seule une ressource peut recevoir emit()).');
        }
        const outRec = resolveHandleRecord(outHandle, ctx);   // ctx EXPLICITE (piège 28)
        if (!outRec) return toolFailIn(sink, 'js__eval', 'output_handle introuvable : ' + outHandle + '.');
        // Garde de NATURE, avant d'exécuter : la famille du handle ne suffit pas
        // (un alias d'agent délégué a la forme res_… quel que soit le record).
        // appendTextToRecord la porte aussi ; la poser ici évite de faire calculer
        // la VM pour une écriture qui sera refusée.
        const outRefusal = appendRefusalFor(outRec);   // resources.js
        if (outRefusal) return toolFailIn(sink, 'js__eval', 'output_handle refusé : ' + outRefusal);
        // Même raison qu'en resource__append : c'est l'id de RECORD résolu qui
        // adresse l'écriture, pas le handle (qui peut être un alias d'agent).
        outRecordId = outRec.id;
      }
      return runInQuickJs(texts, code, { emit: !!outHandle }).then(async r => {   // ui.js/tools.js — async, lazy-load + VM
        // FLUSH INCONDITIONNEL (tranché, PLAN-Y étape 2) : le buffer part en un
        // SEUL _appendBlock, y compris quand l'exécution guest a échoué (throw,
        // timeout, OOM) ou que le retour texte a été refusé au cap. Ce n'est pas
        // une troncature déguisée (doctrine « refus explicite, pas troncature »,
        // qui porte sur le CANAL DE RETOUR) mais l'inverse : ne pas jeter un
        // travail déjà committé par le guest — 900 lignes émises avant un timeout
        // valent mieux que rien, et le modèle apprend l'échec par le result texte,
        // donc sait que l'écriture est partielle.
        let appendedLen = null;
        let appendError = '';
        let emittedSha = '';
        // « Le calcul s'est-il interrompu ? » — VRAI seulement pour reason
        // 'error' (throw guest / timeout / OOM). Un refus de cap laisse
        // l'écriture COMPLÈTE : le code est allé au bout, seul le retour texte
        // a été refusé. Confondre les deux peindrait en rouge une ressource
        // parfaitement finie.
        const partial = !r.ok && r.reason === 'error';
        if (outHandle && r.emitted) {
          const out = await _appendBlock(outRecordId, r.emitted, partial, sink);
          if (out.ok) { appendedLen = out.appendedLen; emittedSha = shaSentence(out.record); }
          else appendError = ' (échec d\'écriture dans ' + outHandle + ' : ' + out.message + ')';
        }
        const emitNote = appendedLen != null
          ? ' ' + appendedLen + ' caractères ont été ajoutés à ' + outHandle +
            (partial ? ' AVANT l\'interruption : cette ressource est incomplète, ' +
              'relis-la avant de reprendre pour ne pas réécrire ce qui y est déjà.' : '.') + emittedSha
          : (appendError || '');
        if (r.ok) {
          sink.acks.push({ kind: 'js_eval', inputHandles: rawInputs, ok: true, outLen: r.output.length, code,
            outputHandle: outHandle || null, appendedLen });
          return r.output + (emitNote ? '\n' + emitNote : '');
        }
        if (r.reason === 'cap') {
          sink.acks.push({ kind: 'js_eval', inputHandles: rawInputs, ok: false, outLen: r.len, code,
            outputHandle: outHandle || null, appendedLen });
          // REFUS explicite (§3), PAS un isError : result texte cadré pour que le
          // modèle re-cible dans le même tour (borné par MAX_TURNS). isError
          // pourrait couper la boucle.
          return 'Sortie refusée : ' + r.len + ' caractères dépassent la limite de ' +
            r.cap + '. Réécris ton code pour renvoyer une synthèse plus petite ' +
            '(un compte, un top-N, un échantillon), jamais le fichier brut.' + emitNote;
        }
        // reason === 'error' : throw guest / timeout / OOM. result texte (pas
        // isError) pour laisser le modèle corriger son code au tour suivant.
        sink.acks.push({ kind: 'js_eval', inputHandles: rawInputs, ok: false, code,
          outputHandle: outHandle || null, appendedLen });
        return 'Erreur d\'exécution dans le bac à sable : ' + r.message +
          '. Vérifie ton code (syntaxe, borne mémoire/temps).' + emitNote;
      });
    },
  },
  {
    // miaou__docs__list (lot V-1, élargi V-4) : décrit la structure d'un document
    // référencé par handle, SANS EN RENDRE LE CONTENU. Le type est reconnu AUX
    // OCTETS par sniffDocumentKind (docs.js, pur), jamais au mime ni à
    // l'extension — tous deux déclaratifs.
    //
    // Sur un zip, le central directory suffit (AUDIT §2) : on ne charge même pas
    // fflate, le listing est un parsing d'en-têtes, pur et testé en QuickJS. Les
    // autres formats passent par DOC_READERS, dont les lecteurs sont lazy-loadés.
    //
    // Handler ASYNC depuis V-4 (il était le seul du couple à être synchrone, et
    // ce commentaire l'affirmait — le lazy-load d'un lecteur l'a rendu faux).
    // callInternalTool mappe déjà les handlers thenables, rien à changer côté
    // plomberie ; la branche zip reste synchrone dans les faits.
    //
    // Herméticité (piège 18) : resolveHandleRecord lit le cache session, un
    // handle hors-scope → null → « introuvable » (no-oracle, comme conv__get).
    name: 'docs__list',
    requiresSkill: 'docs',   // lecture imposée, cf. skillReadSince
    description:
      "Donne la STRUCTURE d'un document référencé par son handle (att-N, file-<id> " +
      "ou res_<id>), sans en renvoyer le contenu : les pages et le sommaire d'un " +
      "PDF, les feuilles et leurs dimensions d'un classeur Excel, les sections " +
      "d'un document Word, les slides d'une présentation PowerPoint, ou les " +
      "membres d'une archive zip (nom et taille, avec " +
      "mention explicite de ceux qui ne sont pas extractibles — chiffrés, chemin " +
      "non sûr). Appelle-le TOUJOURS en premier : ce qu'il rend est exactement ce " +
      "que tu peux ensuite demander à miaou__docs__read (par un selector) ou à " +
      "miaou__docs__extract (par un chemin de membre).",
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Handle du document : att-N, file-<id> ou res_<id> (jamais son contenu ni un chemin disque)' },
      },
      required: ['ref'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },   // lecture seule, aucune écriture d'état
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const skillRefusal = refuseUnlessSkillRead('docs__list', toolCtx(ctx));
      if (skillRefusal) return skillRefusal;
      const ref = String((args && args.ref) || '').trim();
      if (!ref) return toolFailIn(sink, 'docs__list', 'Handle manquant.');
      if (classifyHandleRef(ref) === null) {
        return toolFailIn(sink, 'docs__list', 'Handle invalide : ' + ref + ' (attendu att-N, file-<id> ou res_<id>).');
      }
      const record = resolveHandleRecord(ref, ctx);   // ctx EXPLICITE (piège 28)
      if (!record || !record.data) return toolFailIn(sink, 'docs__list', 'Handle introuvable : ' + ref + '.');
      const u8 = new Uint8Array(record.data);
      const kind = sniffDocumentKind(u8, record.name);   // utils.js, pur — aux octets

      // Le handler ne fait plus que router : tout ce qui sait lire un format
      // vit dans DOC_READERS, y compris le zip. Un type sans lecteur est refusé
      // par un message qui nomme ce que MIAOU ouvre réellement et l'outil
      // serveur branché s'il y en a un — le cas dégradé est rattrapé par
      // l'outil, jamais par la doctrine (décision 6 du cadrage).
      const reader = DOC_READERS[kind];
      if (!reader || !reader.list) return toolFailIn(sink, 'docs__list', docsUnsupportedFormatMessage(record));
      return reader.list(u8, record, ref, sink);
    },
  },
  {
    // miaou__docs__extract (lot V-1) : matérialise UN membre d'archive en
    // ressource res_… adressable par js__eval. Handler ASYNC (lazy-load fflate +
    // _storeBlock) → Promise<string>, mappée par callInternalTool comme js__eval.
    // Les quatre refus (membre introuvable, répertoire, chiffré, zip-slip, cap)
    // vivent dans decideZipMemberExtraction (utils.js, PUR et testé) : ils sont
    // pris sur le seul central directory, donc AVANT toute allocation — on ne
    // décompresse jamais pour découvrir après coup que c'était trop gros.
    name: 'docs__extract',
    requiresSkill: 'docs',   // lecture imposée, cf. skillReadSince
    description:
      "Extrait UN membre d'une archive zip (handle + chemin exact du membre, tel que " +
      "donné par miaou__docs__list) et le matérialise en ressource res_… adressable, " +
      "sans charger son contenu dans ton contexte. Le handle renvoyé se passe ensuite " +
      "à miaou__js__eval(handle, code) pour compter/filtrer/agréger/extraire. Un seul " +
      "membre par appel : pour en analyser plusieurs, rejoue l'extraction puis le même " +
      "script sur chaque handle.",
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Handle de l\'archive : att-N, file-<id> ou res_<id>' },
        path: { type: 'string', description: 'Chemin exact du membre dans l\'archive, tel que listé par miaou__docs__list' },
      },
      required: ['ref', 'path'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },   // écrit un record IDB
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const skillRefusal = refuseUnlessSkillRead('docs__extract', toolCtx(ctx));
      if (skillRefusal) return skillRefusal;
      const ref = String((args && args.ref) || '').trim();
      const path = String((args && args.path) || '').trim();
      if (!ref) return toolFailIn(sink, 'docs__extract', 'Handle manquant.');
      if (!path) return toolFailIn(sink, 'docs__extract', 'Chemin de membre manquant.');
      if (classifyHandleRef(ref) === null) {
        return toolFailIn(sink, 'docs__extract', 'Handle invalide : ' + ref + ' (attendu att-N, file-<id> ou res_<id>).');
      }
      const record = resolveHandleRecord(ref, ctx);   // ctx EXPLICITE (piège 28)
      if (!record || !record.data) return toolFailIn(sink, 'docs__extract', 'Handle introuvable : ' + ref + '.');
      const u8 = new Uint8Array(record.data);
      const entries = parseZipCentralDirectory(u8);
      if (!entries) return toolFailIn(sink, 'docs__extract', docsUnsupportedFormatMessage(record));

      const decision = decideZipMemberExtraction(entries, path, MAX_INLINE_BYTES);   // utils.js, pur
      if (!decision.ok) {
        // REFUS métier : ack rouge (ok:false, lu par ackIsError) mais result
        // TEXTE non-isError — le modèle doit pouvoir re-cibler dans le même tour
        // sans que la boucle d'outils soit coupée (doctrine js__eval, piège 25).
        sink.acks.push({ kind: 'docs_extract', handle: ref, path, ok: false, message: decision.message });
        return decision.message;
      }

      let ff;
      try { ff = await ensureFflate(); }   // ui.js — échec PROPAGÉ, pas dégradé
      catch (e) {
        return toolFailIn(sink, 'docs__extract', 'Moteur de décompression indisponible : ' +
          (e && e.message ? e.message : 'échec de chargement') + '.');
      }

      let data;
      try {
        // Le filtre borne la décompression au SEUL membre visé : fflate ne
        // décompresse rien d'autre (AUDIT §2). La garde de taille est déjà
        // passée (decideZipMemberExtraction), elle est ici redondante par
        // prudence — `size` du central directory est déclaratif donc
        // falsifiable, et originalSize vu par fflate en est une seconde lecture.
        const out = ff.unzipSync(u8, {
          filter: f => f.name === decision.entry.name && Number(f.originalSize) <= MAX_INLINE_BYTES,
        });
        data = out && out[decision.entry.name];
      } catch (e) {
        return toolFailIn(sink, 'docs__extract', 'Échec de décompression du membre ' + path + ' : ' +
          (e && e.message ? e.message : 'archive illisible') + '.');
      }
      if (!data) return toolFailIn(sink, 'docs__extract', 'Le membre ' + path + ' n\'a pas pu être décompressé.');

      // Classement inline/binary par la fonction EXISTANTE (resources.js) : un
      // membre image ou PDF imbriqué suit la règle commune, on ne force jamais
      // 'inline' (brief §3). Le mime vient de l'extension du membre : c'est la
      // seule information disponible dans un zip.
      const mime = zipMemberMime(decision.entry.name);   // utils.js, pur
      const cls = _isTextualMime(mime) ? 'inline' : 'binary';
      const name = zipMemberBaseName(decision.entry.name);   // utils.js, pur
      const id = await _storeBlock(mime, name, data, cls, ctx.convId, Date.now(), Math.random, null, { sink });
      if (!id) return toolFailIn(sink, 'docs__extract', 'Échec de stockage du membre extrait.');

      sink.acks.push({
        kind: 'docs_extract', handle: ref, path, ok: true,
        resourceName: name, mime, size: data.byteLength,
      });
      // JAMAIS _makeResourceRef ici (piège 26c) : un [resource_ref:…] vers un
      // record 'inline' serait résolu en utf8Decode(data) au tour suivant et
      // ré-inlinerait le membre ENTIER dans le contexte (bug lot M : ~5,6M
      // tokens fantômes puis 400). Le handle transporte l'id, jamais le texte.
      return formatInlineHandleForModel(id, mime, getCachedRecord(id));
    },
  },
  {
    // miaou__docs__read (lot V-4) : lecture PAGINÉE d'un document, par UNITÉ
    // (page pour un PDF ; V-5 étendra aux feuilles et aux slides). Handler ASYNC.
    //
    // FORME TRANCHÉE (décision 2) : selector 'N' ou 'N-M', et RIEN d'autre. Le
    // serveur mcp_docs offre en plus une fenêtre char_start/line_start ; elle
    // n'est PAS portée, et c'est le seul écart assumé du lot au principe
    // « aucune perte de capacité ». La raison : MIAOU a déjà une pagination fine
    // et plus puissante — js__eval — et en faire naître une seconde, concurrente,
    // coûterait le portage de _apply_range (69 lignes denses, quatre notices, le
    // cas « la ligne unique dépasse le cap » déjà payé côté serveur).
    // Ce qui est perdu : « lis les lignes 500-800 de la page 3 » en un appel.
    // La contrepartie : as_resource + js__eval, en deux appels, sur n'importe
    // quelle taille de document.
    name: 'docs__read',
    requiresSkill: 'docs',   // lecture imposée, cf. skillReadSince
    description:
      "Lit une partie d'un document référencé par handle (att-N, file-<id> ou " +
      "res_<id>) : PDF, classeur Excel, document Word et présentation PowerPoint. " +
      "Appelle miaou__docs__list d'abord : il te donne les unités disponibles, " +
      "donc ce que tu peux écrire en selector. Pour un zip, ce n'est pas cet " +
      "outil : liste avec miaou__docs__list puis matérialise un membre avec " +
      "miaou__docs__extract.",
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Handle du document : att-N, file-<id> ou res_<id> (jamais son contenu ni un chemin disque)' },
        // V-7 : les quatre formes détaillées (une par format) sont parties dans
        // la skill système « docs ». Ce qui reste dit COMMENT trouver la forme
        // (la lire dans le listing), pas quelle elle est — et un selector mal
        // formé est de toute façon refusé par un message qui rappelle la forme
        // attendue, garde posée délibérément en V-4.
        selector: { type: 'string', description: "L'unité à lire, dans la forme propre au format : une page ou une plage de pages pour un PDF, une feuille (éventuellement restreinte à une plage de cellules) pour un classeur, un titre de section pour un document Word, un numéro de slide ou une plage pour une présentation. Reprends-la telle que miaou__docs__list vient de la rendre — c'est lui qui te donne les unités disponibles. La skill système « docs » donne la forme exacte de chaque format." },
        // Le « parce que » est OBLIGATOIRE dans la description d'un booléen
        // (mémoire project_model_written_field_shape_two_levels) : un modèle
        // faible à qui on donne « si true, alors X » choisit au hasard. Ici il
        // doit comprendre le CRITÈRE — le volume — pas la mécanique.
        as_resource: { type: 'boolean', description: "Range le texte lu dans une ressource res_… au lieu de le renvoyer dans ton contexte, parce qu'une lecture large (des dizaines de pages, une feuille de plusieurs milliers de lignes, une section de document longue, des dizaines de slides) le saturerait. Le handle rendu se passe ensuite à miaou__js__eval pour chercher, compter ou filtrer dedans. Par défaut false : une ou deux pages, une petite plage de cellules, ou une section ordinaire, se lisent directement." },
      },
      required: ['ref', 'selector'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },   // as_resource écrit un record IDB
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const skillRefusal = refuseUnlessSkillRead('docs__read', toolCtx(ctx));
      if (skillRefusal) return skillRefusal;
      const ref = String((args && args.ref) || '').trim();
      const selector = String((args && args.selector) || '').trim();
      const asResource = !!(args && args.as_resource);
      if (!ref) return toolFailIn(sink, 'docs__read', 'Handle manquant.');
      if (!selector) return toolFailIn(sink, 'docs__read', "Selector manquant (attendu 'N' ou 'N-M', par exemple '3' ou '2-5').");
      if (classifyHandleRef(ref) === null) {
        return toolFailIn(sink, 'docs__read', 'Handle invalide : ' + ref + ' (attendu att-N, file-<id> ou res_<id>).');
      }
      const record = resolveHandleRecord(ref, ctx);   // ctx EXPLICITE (piège 28)
      if (!record || !record.data) return toolFailIn(sink, 'docs__read', 'Handle introuvable : ' + ref + '.');
      const u8 = new Uint8Array(record.data);
      const kind = sniffDocumentKind(u8, record.name);   // utils.js, pur — aux octets

      // Même routage que docs__list, mais sur la capacité `read` : un format
      // peut être listable sans être lisible page à page (le zip l'est — ses
      // « unités » sont des membres, et c'est docs__extract qui les sert).
      const reader = DOC_READERS[kind];
      if (!reader || !reader.read) {
        if (reader && reader.list) {
          return toolFailIn(sink, 'docs__read', 'Ce document (' + kind + ') ne se lit pas par unités : ' +
            'appelle miaou__docs__list pour en voir la structure, puis miaou__docs__extract ' +
            'sur le membre qui t\'intéresse.');
        }
        return toolFailIn(sink, 'docs__read', docsUnsupportedFormatMessage(record));
      }

      const out = await reader.read(u8, record, ref, selector, sink);
      if (typeof out === 'string') return out;   // refus déjà formaté par le lecteur
      const text = out.text;
      // Ce qui a été EFFECTIVEMENT servi (après clamp), et sous quel nom le
      // ranger : les deux viennent du lecteur, seul à savoir ce qu'est une unité
      // de son format (une page se dit '2-5', une feuille se dit
      // 'Synthèse!B2:E31'). Repli sur le selector brut pour un lecteur qui ne
      // les fournirait pas — mais tous les lecteurs de la table les fournissent.
      const label = out.label || selector;

      if (!asResource) {
        sink.acks.push({
          kind: 'docs_read', handle: ref, resourceName: record.name,
          selector: label, sourceName: record.name,
          size: text.length,
        });
        // Cap de contexte : REFUS explicite plutôt que troncature (doctrine du
        // cap js__eval, piège 25). La notice renvoie vers as_resource, qui est
        // la réponse — pas vers une pagination char/ligne, qui n'existe pas.
        if (text.length > JS_EVAL_OUTPUT_CAP) {
          return 'Lecture trop volumineuse pour le contexte : ' + text.length +
            ' caractères, au-delà de la limite de ' + JS_EVAL_OUTPUT_CAP + '. ' +
            'Relance le même appel avec as_resource: true (le texte ira dans une ' +
            'ressource res_… interrogeable par miaou__js__eval), ou demande une ' +
            'plage plus courte.';
        }
        return text;
      }

      const name = out.resourceName || docReadResourceName(record.name, '');   // utils.js, pur
      const id = await _storeBlock('text/plain', name, utf8Encode(text), 'inline',
        ctx.convId, Date.now(), Math.random, null, { sink });
      if (!id) return toolFailIn(sink, 'docs__read', 'Échec de stockage du texte lu.');
      sink.acks.push({
        kind: 'docs_read', handle: ref, ok: true, resourceName: name,
        // sourceName = le document LU, resourceName = l'extrait PRODUIT : c'est
        // du premier que se déduit le mot d'unité de l'ack (« Section … lue »),
        // le second étant ici un .txt qui ne dit plus rien du format d'origine.
        selector: label, sourceName: record.name,
        mime: 'text/plain', size: text.length,
      });
      // JAMAIS _makeResourceRef (piège 26c) : un [resource_ref:…] vers un record
      // 'inline' ré-inlinerait le texte ENTIER au tour suivant.
      return formatInlineHandleForModel(id, 'text/plain', getCachedRecord(id));
    },
  },
  {
    // miaou__docs__render_page (lot V-8) : rend UNE page de PDF en image, pour
    // qu'un modèle à vision la lise lui-même. Ce n'est PAS de l'OCR — MIAOU rend,
    // le modèle lit.
    //
    // OUTIL SÉPARÉ, et pas un booléen as_image sur docs__read (arbitrage V-8) :
    // un second booléen sur le même outil est ce qui fait trébucher les modèles
    // faibles (mémoire project_weak_model_discovery_tool_oversweep), les deux ne
    // sont pas orthogonaux (as_image + as_resource n'a aucun sens et demanderait
    // un refus de plus), et surtout le CONTRAT DE SORTIE change de nature : un
    // texte d'un côté, une annonce + une injection d'image de l'autre. Le coût
    // (un schéma de plus à chaque tour) est assumé, borné par une description
    // courte — le COMMENT vit dans la skill système « docs », comme le reste du
    // namespace depuis V-7.
    //
    // UNE PAGE PAR APPEL, structurellement : le selector est un entier, pas une
    // plage. C'est la garde qui applique le « jamais de rendu en lot » (chaque
    // page coûte du contexte) — pas une valeur à surveiller, une forme d'API.
    name: 'docs__render_page',
    requiresSkill: 'docs',   // lecture imposée, cf. skillReadSince
    description:
      "Rend UNE page d'un PDF (handle att-N, file-<id> ou res_<id>) en image et te la " +
      "met sous les yeux, pour que tu la lises toi-même. À utiliser quand la " +
      "page n'a pas de texte extractible (document scanné), quand son texte est " +
      "visiblement issu d'un OCR de mauvaise qualité, ou quand l'information est dans " +
      "un schéma, un graphique ou un tableau mis en forme que l'extraction de texte " +
      "perd. Une page par appel : demande la suivante seulement si tu en as besoin. " +
      "Si l'image te revient illisible, dis-le et lis le texte avec miaou__docs__read.",
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Handle du PDF : att-N, file-<id> ou res_<id> (jamais son contenu ni un chemin disque)' },
        page: { type: 'integer', description: "Numéro de la page à rendre, tel que miaou__docs__list l'a annoncé (le sommaire donne la page de chaque section). Une seule page par appel — pas de plage." },
      },
      required: ['ref', 'page'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },   // stocke un attachment IDB
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const skillRefusal = refuseUnlessSkillRead('docs__render_page', toolCtx(ctx));
      if (skillRefusal) return skillRefusal;
      const ref = String((args && args.ref) || '').trim();
      if (!ref) return toolFailIn(sink, 'docs__render_page', 'Handle manquant.');
      const pageNum = Math.floor(Number(args && args.page));
      if (!(pageNum >= 1)) {
        return toolFailIn(sink, 'docs__render_page', "Numéro de page invalide (attendu un entier ≥ 1, par exemple 3).");
      }
      if (classifyHandleRef(ref) === null) {
        return toolFailIn(sink, 'docs__render_page', 'Handle invalide : ' + ref + ' (attendu att-N, file-<id> ou res_<id>).');
      }
      const record = resolveHandleRecord(ref, ctx);   // ctx EXPLICITE (piège 28)
      if (!record || !record.data) return toolFailIn(sink, 'docs__render_page', 'Handle introuvable : ' + ref + '.');
      const u8 = new Uint8Array(record.data);
      const kind = sniffDocumentKind(u8, record.name);   // utils.js, pur — aux octets
      if (kind !== 'pdf') {
        // Refus MÉTIER : seul le PDF se rend en image aujourd'hui. Le message
        // nomme la voie qui existe pour ce document plutôt que de constater.
        return toolFailIn(sink, 'docs__render_page', 'Seul un PDF peut être rendu en image ; ' +
          'ce document est ' + (kind ? 'de type ' + kind : 'de format inconnu') + '. ' +
          'Utilise miaou__docs__list pour voir sa structure.');
      }

      // L'attId est RÉSERVÉ avant tout await (réentrance — cf. reserveAttIdFor,
      // resources.js) et dans la conversation de LA GÉNÉRATION, jamais celle
      // affichée (piège 28).
      const attId = reserveAttIdFor(ctx.convId);   // resources.js
      if (!attId) return toolFailIn(sink, 'docs__render_page', 'Conversation introuvable pour rattacher l\'image.');

      const out = await renderPdfPageImage(u8, record, pageNum, sink);   // docs.js
      if (out.fail) return out.fail;   // ack d'échec déjà poussé par toolFail

      const name = pdfRenderResourceName(record.name, pageNum);   // docs.js, pur
      const b64 = dataUrlBase64Payload(out.dataUrl);              // docs.js, pur
      if (!b64) return toolFailIn(sink, 'docs__render_page', 'Image illisible après rendu.');
      const bytes = base64ToArrayBuffer(b64);                      // resources.js
      const stored = await storeAttachment(attId, 'image/png', name, bytes, 'binary',
        ctx.convId, Date.now(), Math.random, { w: out.w, h: out.h });   // resources.js
      if (!stored) return toolFailIn(sink, 'docs__render_page', 'Échec du stockage de l\'image rendue.');

      // MÊME kind que recall_attachment, DÉLIBÉRÉMENT : c'est lui qui fait que
      // resolveRecallImages (resources.js) reprend l'image aux envois ultérieurs,
      // sans un second prédicat de ré-injection à maintenir en parallèle (le
      // chemin image est unique, piège 19). `origin` ne sert qu'à l'AFFICHAGE de
      // l'ack — libellé et icône (ui.js) —, jamais au routage.
      sink.acks.push({
        kind: 'attachment_recalled', origin: 'docs_render',
        attId, resourceName: name, sourceName: record.name,
        selector: String(pageNum), mime: 'image/png', convId: ctx.convId,
      });
      // Tour COURANT : les pixels partent par le registre d'injections, drainé
      // par runConversation (api.js) après les tool results. Le result ci-dessous
      // ne fait qu'annoncer l'image qui suit — un contenu image dans un
      // role:'tool' confabule (probe du brief A2).
      sink.images.push({ attId, dataUrl: out.dataUrl });
      // « te la montre » et pas « affichée à l'utilisateur » : c'est le DERNIER
      // texte que le modèle lit avant de recevoir les pixels, et la version
      // précédente lui désignait l'utilisateur comme destinataire — un modèle de
      // test en a conclu « Julien a la vision » et a failli s'abstenir. Le
      // destinataire de l'image, ici, c'est LUI et lui seul : l'image n'est PAS
      // affichée dans le fil (matière de travail — ackImageIsDisplayable,
      // utils.js), seul l'ack y paraît avec son bouton de téléchargement.
      //
      // L'ID DU RECORD EST DONNÉ, et c'est la contrepartie du masquage : sans
      // lui, le modèle n'aurait aucun moyen de montrer la page à l'utilisateur
      // qui la demande. C'est le handle qu'il passe à miaou__resource__present.
      return 'Page ' + pageNum + ' de « ' + record.name + ' » rendue en image (' +
        out.w + 'x' + out.h + ') ; MIAOU te la montre, ' +
        'son contenu suit dans le message suivant. ' +
        "Elle n'est pas affichée dans la conversation : si l'utilisateur demande à " +
        'la voir, montre-la-lui avec miaou__resource__present (identifiant : ' +
        stored.id + ').';
    },
  },
  {
    // miaou__docs__pack (lot V-2) : agrège N ressources déjà stockées en UNE
    // archive zip téléchargeable. Premier outil du namespace docs__ à ÉCRIRE un
    // format plutôt qu'à le lire — le namespace suit le format, pas le sens de
    // l'opération (décision 1 du lot : nom identique au serveur pour que la
    // disparition de mcp_docs reste invisible au modèle).
    // Handler ASYNC (lazy-load fflate + _storeBlock). Le PUR — nom de membre et
    // validation du plan — vit dans utils.js et est testé en QuickJS.
    // Herméticité (piège 18) : resolveHandleRecord lit le cache session, un
    // handle hors-scope → null → « introuvable » (no-oracle, comme docs__list).
    name: 'docs__pack',
    requiresSkill: 'docs',   // lecture imposée, cf. skillReadSince
    description:
      "Regroupe plusieurs ressources déjà stockées (handles att-N, file-<id> ou res_<id>) " +
      "en une seule archive zip que l'utilisateur peut télécharger depuis le fil. " +
      "À utiliser quand tu as produit ou rassemblé plusieurs fichiers au cours de " +
      "l'échange et que l'utilisateur veut le tout d'un bloc, parce qu'un téléchargement " +
      "unique lui évite de récupérer les pièces une par une. Chaque membre peut être " +
      "renommé et rangé dans un sous-dossier via son champ path. Avec base, modifie une archive " +
      "existante (zip ou document Office) au lieu d'en créer une : ajoute, remplace, renomme ou retire " +
      "des membres sans toucher aux autres, et rend une NOUVELLE ressource. Ne crée aucun contenu : les " +
      "ressources doivent déjà exister. Le contenu des membres n'entre jamais dans ton contexte.",
    inputSchema: {
      type: 'object',
      properties: {
        handles: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              handle: {
                type: 'string',
                description: 'Handle de la ressource à archiver : att-N, file-<id> ou res_<id>.',
              },
              path: {
                type: 'string',
                description: 'Chemin du membre DANS l\'archive, facultatif. Omis : le nom ' +
                  'de la ressource d\'origine, à la racine (les homonymes sont renommés ' +
                  'automatiquement). Un chemin de fichier ("machins/machin.json") est pris ' +
                  'littéralement, extension comprise — deux membres ne peuvent pas viser le ' +
                  'même. Terminé par "/" ("machins/"), il range le membre dans ce dossier en ' +
                  'gardant son nom d\'origine. Chemin absolu ou remontant refusé.',
              },
            },
            required: ['handle'],
          },
          description: 'Ressources à archiver, une entrée { handle, path? } par membre. Avec base, ' +
            'un path identique à un membre existant le REMPLACE.',
        },
        base: {
          type: 'string',
          description: 'Handle d\'une archive à modifier (zip, docx, xlsx, pptx…). Ses membres sont ' +
            'recopiés tels quels, sans être recompressés.',
        },
        remove: {
          type: 'array',
          items: { type: 'string' },
          description: 'Avec base : chemins exacts des membres à retirer, tels que rendus par ' +
            'docs__list ; terminé par "/", retire le dossier entier.',
        },
        rename: {
          type: 'array',
          items: {
            type: 'object',
            properties: { from: { type: 'string' }, to: { type: 'string' } },
            required: ['from', 'to'],
          },
          description: 'Avec base : membres à renommer ou déplacer, { from, to } en chemins ' +
            'exacts ; un dossier ("a/" → "b/") emporte son contenu.',
        },
        name: {
          type: 'string',
          description: 'Nom du fichier produit (défaut : archive.zip, ou le nom de base)',
        },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false },   // écrit un record IDB
    handler: async (args, ctx) => {
      const sink = sinkOf(ctx);   // file du tour, tenue pour l'après-await (AZ-0a)
      const skillRefusal = refuseUnlessSkillRead('docs__pack', toolCtx(ctx));
      if (skillRefusal) return skillRefusal;
      const handles = args && Array.isArray(args.handles) ? args.handles : [];
      const baseRef = args && args.base != null ? String(args.base).trim() : '';
      const removes = args && Array.isArray(args.remove) ? args.remove : [];
      const renames = args && Array.isArray(args.rename) ? args.rename : [];
      if (!baseRef && (removes.length || renames.length)) {
        return toolFailIn(sink, 'docs__pack', (removes.length ? 'remove' : 'rename') +
          ' n\'a de sens qu\'avec base : indique l\'archive à modifier.');
      }
      if (!baseRef && !handles.length) {
        return toolFailIn(sink, 'docs__pack', 'Aucun handle fourni : passe au moins une ressource à archiver.');
      }
      const refuse = message => {
        // REFUS métier : ack rouge (ok:false) mais result TEXTE non-isError —
        // le modèle re-cible dans le même tour (même posture que docs__extract).
        sink.acks.push({ kind: 'docs_pack', ok: false, message, count: handles.length });
        return message;
      };

      // Archive de BASE (modification). Résolue, gelée et analysée AVANT le
      // premier await, comme les handles d'ajout. Reconnue aux OCTETS
      // (parseZipLayout), jamais au mime : un .docx est un zip sous un autre nom.
      let baseRecord = null, baseU8 = null, layout = null, baseNames = new Set(), drop = new Set();
      let renameMap = new Map();
      const renamedTargets = new Set();
      if (baseRef) {
        if (classifyHandleRef(baseRef) === null) {
          return toolFailIn(sink, 'docs__pack', 'Handle de base invalide : ' + baseRef + ' (attendu att-N, file-<id> ou res_<id>).');
        }
        baseRecord = resolveHandleRecord(baseRef, ctx);   // ctx EXPLICITE (piège 28)
        if (!baseRecord || !baseRecord.data) return toolFailIn(sink, 'docs__pack', 'Handle introuvable : ' + baseRef + '.');
        baseU8 = new Uint8Array(baseRecord.data);
        layout = parseZipLayout(baseU8);   // utils.js, pur
        if (!layout.ok) return refuse(layout.message);
        const removal = resolveZipRemovals(layout.entries.map(e => e.name), removes);   // utils.js, pur
        if (!removal.ok) return refuse(removal.message);
        drop = removal.drop;
        const renaming = resolveZipRenames(layout.entries.map(e => e.name), renames, drop);   // utils.js, pur
        if (!renaming.ok) return refuse(renaming.message);
        renameMap = renaming.map;
        for (const t of renameMap.values()) renamedTargets.add(t);
        // Noms APRÈS renommage : ce sont eux que les ajouts voient (dedup,
        // remplacement). Un nom libéré par un renommage peut être réoccupé.
        for (const e of layout.entries) {
          if (!drop.has(e.name)) baseNames.add(renameMap.has(e.name) ? renameMap.get(e.name) : e.name);
        }
      }
      const removedCount = drop.size;

      // Résolution de CHAQUE handle AVANT le premier await, ctx EXPLICITE
      // (piège 28). Les records sont GELÉS ici : le handler est async, et un
      // état relu après un await appartiendrait peut-être à une autre
      // génération (piège 26b). Échec NOMINATIF — le modèle doit savoir lequel.
      const resolved = [];
      const taken = new Set();
      let replaced = 0;
      for (const item of handles) {
        // Entrée { handle, path? }. Une chaîne nue n'est PAS acceptée : le
        // schéma a changé de forme au lot des chemins de membres, et accepter
        // silencieusement l'ancienne laisserait le modèle croire que `path`
        // a été pris en compte alors qu'il n'aurait pas pu être fourni.
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return toolFailIn(sink, 'docs__pack', 'Chaque entrée de handles doit être un objet ' +
            '{ handle, path? } — reçu : ' + JSON.stringify(item) + '.');
        }
        const ref = String(item.handle == null ? '' : item.handle).trim();
        if (!ref) return toolFailIn(sink, 'docs__pack', 'Handle vide dans la liste.');
        if (classifyHandleRef(ref) === null) {
          return toolFailIn(sink, 'docs__pack', 'Handle invalide : ' + ref + ' (attendu att-N, file-<id> ou res_<id>).');
        }
        const record = resolveHandleRecord(ref, ctx);   // ctx EXPLICITE (piège 28)
        if (!record || !record.data) return toolFailIn(sink, 'docs__pack', 'Handle introuvable : ' + ref + '.');
        // resolveZipMemberPath (utils.js, pur) porte les quatre branches de
        // nommage ET la dedup ; en modification, resolveZipEditMemberPath y
        // ajoute la collision avec la base (remplacement ou dedup).
        const placed = baseRecord
          ? resolveZipEditMemberPath(record, item.path, taken, baseNames)
          : resolveZipMemberPath(record, item.path, taken);
        if (!placed.ok) return refuse(placed.message);
        if (placed.replaces && renamedTargets.has(placed.name)) {
          // Remplacer un membre qu'on renomme dans le même appel : deux intentions
          // sur un seul membre, dont l'une serait perdue. Le modèle tranche.
          return refuse('« ' + placed.name + ' » est la cible d\'un renommage ET d\'un ajout : ' +
            'renomme ou remplace, pas les deux dans le même appel.');
        }
        if (placed.replaces) { drop.add(placed.name); baseNames.delete(placed.name); replaced++; }
        taken.add(placed.name);
        resolved.push({ ref, record, name: placed.name, size: record.data.byteLength });
      }

      if (resolved.length) {
        const plan = validateZipPlan(resolved.map(r => ({ name: r.name, size: r.size })));   // utils.js, pur
        if (!plan.ok) return refuse(plan.message);
      }
      if (baseRecord) {
        const edit = validateZipEditPlan(baseU8.byteLength, resolved, removedCount, baseNames.size, renameMap.size);   // utils.js, pur
        if (!edit.ok) return refuse(edit.message);
      }

      // fflate n'est chargé que s'il y a quelque chose à compresser : un retrait
      // pur est un simple déplacement d'octets.
      let addU8 = null;
      if (resolved.length) {
        let ff;
        try { ff = await ensureFflate(); }   // ui.js — échec PROPAGÉ, pas dégradé
        catch (e) {
          return toolFailIn(sink, 'docs__pack', 'Moteur de compression indisponible : ' +
            (e && e.message ? e.message : 'échec de chargement') + '.');
        }
        try {
          // zipSync prend un objet { nom: octets } : c'est PRÉCISÉMENT pourquoi la
          // déduplication de buildZipMemberName n'est pas cosmétique — deux clés
          // homonymes s'écraseraient ici en silence, sans que fflate y soit pour
          // quoi que ce soit. validateZipPlan a déjà refusé ce cas.
          const files = {};
          for (const r of resolved) files[r.name] = new Uint8Array(r.record.data);
          addU8 = ff.zipSync(files, { level: 6 });
        } catch (e) {
          return toolFailIn(sink, 'docs__pack', 'Échec de compression : ' +
            (e && e.message ? e.message : 'inconnu') + '.');
        }
      }

      let data = addU8, count = resolved.length;
      if (baseRecord) {
        // Les membres gardés sont RECOPIÉS octet pour octet (chiffrés compris) ;
        // seuls central directory et EOCD sont réécrits, plus les deux en-têtes
        // d'un membre renommé — ses données restent intactes (spliceZipArchive, pur).
        const spliced = spliceZipArchive(baseU8, layout, drop, addU8, renameMap);
        if (!spliced.ok) return refuse(spliced.message);
        data = spliced.data;
        count = spliced.count;
      }

      // Classe 'binary' EXPLICITE : un application/zip n'est pas textuel, et son
      // contenu ne doit jamais pouvoir être inliné dans le contexte. Une base
      // Office garde son mime ET son extension : un .docx modifié reste un .docx.
      const archiveName = baseRecord
        ? normalizeEditedArchiveName(args && args.name, baseRecord.name)   // utils.js, pur
        : normalizeArchiveName(args && args.name);   // utils.js, pur
      const baseMime = baseRecord ? String(baseRecord.mime || '').split(';')[0].trim() : '';
      const mime = baseMime && baseMime !== 'application/octet-stream' ? baseMime : 'application/zip';
      const id = await _storeBlock(mime, archiveName, data, 'binary',
                                   ctx.convId, Date.now(), Math.random, null, { sink });
      if (!id) return toolFailIn(sink, 'docs__pack', 'Échec de stockage de l\'archive.');

      const ack = {
        kind: 'docs_pack', ok: true, resourceName: archiveName,
        mime, size: data.byteLength, count, id,
      };
      if (baseRecord) {
        ack.zipEdit = { added: resolved.length - replaced, replaced, removed: removedCount, renamed: renameMap.size };
      }
      sink.acks.push(ack);

      // DESCRIPTEUR, jamais le contenu, et JAMAIS _makeResourceRef (piège 26c).
      // formatInlineHandleForModel ne conviendrait PAS ici : sa note « texte
      // adressable par js__eval » serait FAUSSE sur un binaire — js__eval y
      // décoderait les octets compressés en UTF-8 et rendrait du bruit.
      // La mention du téléchargement est délibérée : sans elle, le modèle peut
      // annoncer à l'utilisateur qu'il doit demander autre chose alors que le
      // bouton est déjà dans le fil (précédent NOT_PRESENTED_NOTE, resources.js).
      const rec = getCachedRecord(id);
      const desc = rec ? formatResourceDescriptor(rec)
                       : '[resource id=' + id + ' mime=' + mime + ' name="' + archiveName + '"]';
      const members = count === 1 ? '1 membre' : count + ' membres';
      const what = baseRecord
        ? 'copie modifiée de ' + baseRef + ' (' + members + ' : ' + formatZipEditTally(ack.zipEdit) +
          ' ; l\'original est inchangé)'
        : 'archive de ' + members;
      return desc + ' — ' + what +
        ', déjà proposée au téléchargement dans le fil : l\'utilisateur n\'a rien d\'autre à demander.';
    },
  },

  // ── Agents (lot X-1) ──────────────────────────────────────────────────────
  // Quatre outils, tous passés à l'examen de la décision 6 (« ne pas
  // multiplier ») : spawn (lancer), status (consulter), result (relire), abort
  // (interrompre). `agent__status` a été conservé pour une raison PRÉCISE et
  // pas pour le polling — cf. sa description.
  //
  // GARDE DE PARENTÉ commune aux quatre (3bis) : un agent n'est adressable que
  // par SON parent. Prédicat UNIQUE resolveOwnedAgent (agents.js), partagé avec
  // l'extension de conv__get. Un agent d'une autre conversation répond comme
  // inexistant — MÊME message, pas d'oracle (posture du piège 18).
  // `ctx` en argument explicite partout (piège 28) : jamais currentConvId.
  {
    name: 'agent__spawn',
    requiresSkill: 'agents',   // lecture imposée, cf. skillReadSince
    // Description construite DYNAMIQUEMENT (agentSpawnToolDef, plus bas) : le
    // défaut annoncé de reasoning_effort est le niveau COURANT de la
    // conversation, sans dire que c'est le sien (astuce X-h). Ce qui suit est le
    // gabarit statique ; la partie variable est injectée à la construction.
    description: '',
    inputSchema: { type: 'object', properties: {}, required: ['prompt', 'intent'] },
    annotations: { readOnlyHint: false, destructiveHint: false },   // crée une conversation et démarre une génération
    handler: (args, ctx) => {
      const prompt = String((args && args.prompt) || '').trim();
      const intent = String((args && args.intent) || '').trim();
      if (!prompt) return toolFail('agent__spawn', 'Paramètre « prompt » manquant : décris la tâche à confier.');
      if (!intent) return toolFail('agent__spawn', 'Paramètre « intent » manquant : décris en une phrase ce que tu demandes à l\'agent.');
      const c = toolCtx(ctx);
      if (!c.convId) return toolFail('agent__spawn', 'Aucune conversation active : impossible de lancer un agent.');
      // Un agent ne lance pas d'agent (X-b) : la garde est ici EN PLUS du filtre
      // de liste d'outils, parce qu'un agent qui recevrait agent__spawn par un
      // autre chemin doit être arrêté au handler, pas seulement à la validation.
      const self = loadConversation(c.convId);
      if (self && isAgentConversation(self)) {
        return toolFail('agent__spawn', 'Un agent ne peut pas en lancer un autre : la profondeur est bornée à un niveau.');
      }
      // Lecture préalable de la skill « agents » (requiresSkill). Après la garde
      // de profondeur, qui ne se lève pas en lisant quoi que ce soit ; avant les
      // bornes, qui ne concernent qu'un lancement légitime.
      const skillRefusal = refuseUnlessSkillRead('agent__spawn', c);
      if (skillRefusal) return skillRefusal;
      // Deux bornes, et le refus NOMME celle qui est atteinte. Les
      // constantes vivent dans storage.js (dérivation BUILD_CONFIG) et ne sont
      // lues qu'ici, en corps de fonction (contrainte de portée inter-fichier).
      const limitError = agentSpawnLimitError(
        countWorkingAgentsOf(c.convId), countWorkingAgentsTotal(),
        MAX_AGENTS_PER_CONV, MAX_AGENTS_TOTAL);
      if (limitError) return toolFail('agent__spawn', limitError);
      // Validation de la liste d'outils déléguée : nom inconnu → refus listant
      // les noms valides (referme la découverte sans outil dédié).
      const v = validateAgentToolList(args && args.tools, agentDelegatableToolNames(c));
      if (!v.ok) return toolFail('agent__spawn', v.error);
      // Un outil délégué qui exige une skill emmène l'outil de lecture avec lui
      // (withSkillReaderIfGated) : le retour l'annonce, l'agent l'a vraiment.
      const agentTools = withSkillReaderIfGated(v.tools, TOOLS, remoteToolDefs());
      // Fichiers délégués (X-1b) : résolus ICI, dans le référentiel du PARENT
      // (`c`), parce que c'est le seul instant et le seul ctx où les handles du
      // parent résolvent quelque chose. Ce qui est figé est l'ID DE RECORD, pas
      // le handle : l'agent recevra un alias res_… (agents.js). Le lookup
      // (impur) reste ici, la décision (pure, testée) est dans
      // buildAgentDelegatedFiles — même partage que validateAgentToolList.
      const refs = (args && args.attachments != null) ? args.attachments : null;
      let files = [];
      if (refs != null) {
        if (!Array.isArray(refs)) {
          return toolFail('agent__spawn', 'Le paramètre « attachments » doit être un tableau de handles.');
        }
        const resolved = refs.map(r => {
          const ref = (typeof r === 'string') ? r.trim() : '';
          return { ref: ref, record: ref ? resolveHandleRecord(ref, c) : null };
        });
        const fv = buildAgentDelegatedFiles(resolved);
        if (!fv.ok) return toolFail('agent__spawn', fv.error);
        files = fv.files;
      }
      // Le défaut de reasoning_effort DOIT être réellement appliqué ici : un
      // schéma qui annonce un niveau pendant que le code retombe sur '' est
      // project_doc_promises_intent_code_never_confronted — ça n'échoue jamais,
      // et un lot suivant le fossilise. C'est agentDefaultReasoningEffort(ctx)
      // qui répond, la MÊME fonction que celle qui construit la description.
      const effort = (args && typeof args.reasoning_effort === 'string' && args.reasoning_effort.trim())
        ? args.reasoning_effort.trim()
        : agentDefaultReasoningEffort(c);
      const id = spawnAgent({
        parentConvId: c.convId,
        spaceId: c.spaceId,
        prompt: prompt,
        intent: intent,   // JAMAIS de normalisation de casse : c'est le libellé rédigé par le modèle
        tools: agentTools,
        files: files,
        reasoningEffort: effort,
      });
      if (!id) return toolFail('agent__spawn', 'Lancement impossible.');
      toolAcks().push({ kind: 'agent_spawn', convId: id, title: intent });
      // Le retour NOMME les fichiers délégués avec l'alias vu par l'agent : le
      // parent doit pouvoir en reparler dans un prompt de relance, et sans cette
      // ligne il ne connaîtrait que ses propres handles (que l'agent, lui,
      // n'accepte pas).
      const filesLine = files.length
        ? files.map(f => f.ref + ' → ' + f.alias + ' (« ' + f.name + ' »)').join(', ')
        : 'aucun';
      return 'Agent lancé — identifiant : ' + id + '.\n' +
        'Ton tour continue : ne l\'attends pas. Tu seras prévenu automatiquement quand il aura terminé.\n' +
        'Outils qui lui ont été délégués : ' + (agentTools.length ? agentTools.join(', ') : 'aucun') + '.\n' +
        'Fichiers qui lui ont été délégués : ' + filesLine + '.';
    },
  },
  {
    name: 'agent__status',
    // La DEUXIÈME phrase est ce qui transforme un outil de polling en outil de
    // consultation. Sans elle, le modèle appelle en boucle pour « attendre » et
    // brûle des tours pour rien — alors qu'un parent dont le tour est fini ne
    // peut rien appeler du tout, et qu'un parent dont le tour est en cours sera
    // de toute façon réveillé.
    description:
      "Renvoie l'état d'un agent que tu as lancé, À L'INSTANT DE L'APPEL. Tu seras " +
      "prévenu automatiquement quand un agent termine — n'appelle donc pas cet outil " +
      "pour attendre, il ne t'apprendra rien de plus. Sers-t'en pour jeter un œil " +
      "pendant que tu fais autre chose. Pour voir comment il travaille (son fil " +
      "complet, plus coûteux), utilise miaou__conv__get avec son identifiant.",
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Identifiant de l\'agent, rendu par agent__spawn' } },
      required: ['id'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args, ctx) => {
      const conv = resolveOwnedAgent(args && args.id, toolCtx(ctx));
      if (!conv) return toolFail('agent__status', AGENT_NOT_FOUND);
      const st = agentStatus(conv.id);
      toolAcks().push({ kind: 'agent_status', convId: conv.id, title: conv.agentIntent || '' });
      return JSON.stringify({
        id: conv.id,
        intent: conv.agentIntent || '',
        status: st,
        status_label: AGENT_STATUS_LABELS[st] || st,
        turns: conv.agentTurns || 0,
        messages: (conv.messages || []).length,
      });
    },
  },
  {
    name: 'agent__result',
    // Reste utile MALGRÉ le réveil : un parent peut vouloir RELIRE un résultat
    // plusieurs tours plus tard sans l'avoir gardé en contexte.
    description:
      "Renvoie le résultat d'un agent terminé, ou l'indication qu'il travaille encore. " +
      "Utile pour relire un résultat que tu n'as plus sous les yeux — tu n'as pas " +
      "besoin de l'appeler pour recevoir un résultat, il t'est transmis " +
      "automatiquement quand l'agent termine.",
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Identifiant de l\'agent, rendu par agent__spawn' } },
      required: ['id'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args, ctx) => {
      const conv = resolveOwnedAgent(args && args.id, toolCtx(ctx));
      if (!conv) return toolFail('agent__result', AGENT_NOT_FOUND);
      const st = agentStatus(conv.id);
      toolAcks().push({ kind: 'agent_result', convId: conv.id, title: conv.agentIntent || '' });
      // Réponse lue au moment où le modèle est tenté d'attendre en boucle :
      // « tu seras prévenu » ne lui disait pas quoi faire EN ATTENDANT, et un
      // modèle qui voulait tous les résultats avant de synthétiser a rappelé
      // l'outil trois fois de suite sur le même agent (mesuré le 2026-09-30).
      // Le geste attendu — finir son tour — est donc nommé ici, au point d'usage.
      if (st === 'running') {
        return 'Agent ' + conv.id + ' : toujours en cours. N\'appelle pas cet outil pour ' +
          'l\'attendre, il ne t\'apprendrait rien de plus : poursuis ce que tu as à faire ' +
          'sans lui, ou termine ton tour. Tu seras réveillé avec son résultat dès qu\'il ' +
          'aura terminé.';
      }
      // Déjà reçu, ou sur le point de l'être : ne pas le renvoyer en double
      // (agentResultDelivery). Le fil lu est celui de la génération du parent
      // quand elle tourne — c'est lui qui appelle —, le record sinon.
      const c = toolCtx(ctx);
      const delivery = agentResultDelivery(toolConvThread(c.convId), peekPendingAgentResults(c.convId), conv.id);
      if (delivery === 'emitted') {
        return 'Agent ' + conv.id + ' : son résultat t\'a déjà été transmis dans cette ' +
          'conversation — c\'est le message qui commence par « [Résultat d\'agent » et ' +
          'porte « Identifiant : ' + conv.id + ' ». Relis-le là plutôt que de le redemander.';
      }
      if (delivery === 'pending') {
        return 'Agent ' + conv.id + ' : il vient de terminer, et son résultat t\'arrive juste ' +
          'après cet appel, dans un message qui commence par « [Résultat d\'agent ». ' +
          'Inutile de le redemander.';
      }
      // Même formatage que la délivrance automatique : une seule formule, sinon
      // relire un résultat ne dirait pas la même chose que le recevoir.
      return formatAgentResultForParent({
        id: conv.id,
        status: st,
        intent: conv.agentIntent || '',
        text: lastAgentText(conv.messages),
        toolFailures: collectAgentToolFailures(conv.messages),
      });
    },
  },
  {
    name: 'agent__abort',
    description:
      "Interrompt un agent que tu as lancé et qui travaille encore. Son travail " +
      "partiel reste consultable. Utilise-le quand tu constates qu'il part dans une " +
      "mauvaise direction ou que sa tâche n'a plus lieu d'être.",
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Identifiant de l\'agent, rendu par agent__spawn' } },
      required: ['id'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    handler: (args, ctx) => {
      const conv = resolveOwnedAgent(args && args.id, toolCtx(ctx));
      if (!conv) return toolFail('agent__abort', AGENT_NOT_FOUND);
      if (agentStatus(conv.id) !== 'running') {
        // Rien n'a été interrompu : ce qui s'est passé est une lecture d'état,
        // et l'ack le dit (agent_abort annoncerait une interruption qui n'a
        // pas eu lieu).
        toolAcks().push({ kind: 'agent_status', convId: conv.id, title: conv.agentIntent || '' });
        return 'Agent ' + conv.id + ' : déjà terminé, rien à interrompre.';
      }
      // Statut posé AVANT l'abort : deliverAgentResult, appelé depuis le finally
      // du cycle de vie, relit le statut terminal du record. Le poser après
      // laisserait la délivrance retomber sur le défaut « aborted » du reload —
      // qui se trouve être la bonne valeur ici, mais par coïncidence.
      setAgentTerminalStatus(conv.id, 'aborted');
      abortStream(conv.id);
      toolAcks().push({ kind: 'agent_abort', convId: conv.id, title: conv.agentIntent || '' });
      return 'Agent ' + conv.id + ' interrompu.';
    },
  },
  // Question fermée posée à l'utilisateur, réponse rendue comme résultat dans le
  // même tour (AZ-0) : la carte de la file de questions (mcp-elicit.js), le
  // modèle attend. `asksUser` : le handler attend un humain, sans plafond —
  // api.js vide sa trace du tour avant l'attente et la persiste à la pose
  // (onQuestionPosed), et les appels suivants du même tour ne partent pas.
  // Exclu de la trousse d'un agent (agentDelegatableToolNames).
  {
    name: 'ask_confirmation',
    asksUser: true,
    description:
      "Pose une question fermée à l'utilisateur et attends sa réponse : le résultat te " +
      "la donne (oui, non, ou une réponse libre) et tu continues dans le même tour. À " +
      "utiliser quand une doctrine exige une confirmation (ajout à la " +
      "bibliothèque…). La question inclut littéralement le contenu concerné. " +
      "Un autre outil appelé après la question, dans le même tour, n'est pas exécuté : " +
      "appelle-le une fois la réponse reçue. N'agis jamais sans la confirmation.",
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'Question fermée à poser, contenu inclus littéralement' },
      },
      required: ['question'],
    },
    // Rien n'est écrit : répondre est le seul effet, et il est celui de l'utilisateur.
    annotations: { readOnlyHint: true, destructiveHint: false },
    handler: (args, ctx) => askConfirmationHandler(args, ctx),
  },
];

// ── Liste des outils délégables à un agent (X-e + X-i) ──────────────────────
// UN paramètre, une liste de noms d'outils : le modèle ne distingue pas les
// outils natifs des MCP, il voit une liste de noms préfixés. Jamais un second
// axe « serveurs » à tenir en phase avec le premier.
//
// Les quatre agent__* en sont exclus : agent__spawn par la borne de profondeur
// (X-b), les trois autres parce qu'un agent n'a pas d'enfants à consulter — les
// lui donner serait annoncer une capacité sans handle atteignable
// (project_model_facing_text_indicative_and_reachable).
//
// `ctx` (optionnel) : la liste suit `exposedTools`, donc la sélection MCP de la
// conversation qui SPAWNE. Un agent ne peut pas recevoir d'outil d'un serveur que
// son parent a coupé — la validation et la trousse liront la même sélection.
// `ask_confirmation` aussi : un agent n'a personne à qui poser une question
// (canAskUser, mcp-elicit.js), son handler la refuserait.
// Les écritures dans la bibliothèque et dans une skill aussi (AZ-2, règle
// d'AZ-i) : un agent n'écrit que ses ressources res_…, que la conversation qui
// l'a lancé applique. Leurs handlers le refusent aussi, en défense.
// `files__promote` reste délégable : il dépose en « Fichiers libres ».
// Les écritures en mémoire aussi : aucun utilisateur ne parle à un agent, donc
// personne ne lui dit « souviens-toi » (memoryToolRefusal le refuse, en défense).
const AGENT_EXCLUDED_TOOLS = ['miaou__memory__create', 'miaou__memory__update', 'miaou__memory__delete',
  'miaou__ask_confirmation', 'miaou__files__edit', 'miaou__files__write', 'miaou__skills__replace'];
function agentDelegatableToolNames(ctx) {
  return exposedTools(ctx).map(t => t.name)
    .filter(n => n.indexOf('miaou__agent__') !== 0 && AGENT_EXCLUDED_TOOLS.indexOf(n) < 0);
}

// Défaut de reasoning_effort annoncé ET appliqué (X-h). UNE fonction pour les
// deux usages : la description d'outil et le handler. Deux formules
// divergentes, c'est exactement le schéma qui promet ce que le code ne fait pas.
//
// `ctx` optionnel : hors génération (drawer d'outils, inspecteur de contexte),
// on retombe sur l'état d'écran via toolCtx — c'est le repli documenté, pas une
// lecture de globale déguisée.
function agentDefaultReasoningEffort(ctx) {
  const c = toolCtx(ctx);
  const conv = c.convId ? loadConversation(c.convId) : null;
  // Même prédicat que l'envoi : override en sommeil si le sélecteur est masqué.
  return reasoningEffortForConv(conv && conv.reasoningEffort);
}

// Description dynamique d'agent__spawn. Appelée par toolDefinitions() : la
// description CHANGE avec le réglage de raisonnement de la conversation —
// invalidation KV PONCTUELLE au geste utilisateur, cas explicitement autorisé
// par le piège 16 (et déjà le régime d'intentTracing, qui modifie
// toolDefinitions() de la même façon).
//
// Le défaut est annoncé SANS dire que c'est le niveau courant du parent : le
// modèle lit une valeur par défaut comme dans n'importe quel schéma, et n'a
// aucune raison de se demander d'où elle sort. C'est ce qui évite d'ajouter au
// contexte une information sur LUI-MÊME, dont il tirerait des conclusions
// (motif payé en V-8).
function agentSpawnToolDef(ctx) {
  const effort = agentDefaultReasoningEffort(ctx);
  return {
    // Description dégraissée (campagne contexte) : c'était le 2e outil le plus
    // lourd du payload (2044 chars en forme wire), et la skill système `agents`
    // couvre CHACUN de ses paramètres plus en détail qu'elle ne le faisait —
    // le § « test de l'enveloppe fermée » pour `prompt`, un § entier pour
    // `tools` et pour `attachments` (dont le défaut AUCUN, les handles réécrits
    // et le refus qui renvoie la liste des noms valides), un § pour
    // `reasoning_effort`. AGENT_DOCTRINE impose nommément sa lecture avant le
    // premier appel, et <miaou_skills_context> reconnaît cette exception au
    // « aucune skill n'est obligatoire » : la skill est SUR le chemin, pas à
    // côté — c'est ce qui rend le dégraissage sûr ici et pas sur un outil
    // ordinaire. Ce qui reste : le QUOI, le fait que l'appel rend la main
    // immédiatement, et une ligne de contrat par paramètre.
    description:
      "Lance un agent : une sous-conversation autonome à qui tu confies une tâche " +
      "précise, et qui travaille en parallèle pendant que tu continues. Rend son " +
      "identifiant IMMÉDIATEMENT — tu ne l'attends pas, tu seras prévenu avec son " +
      "résultat quand il aura terminé. Il démarre À FROID : ni ton historique, ni " +
      "ton contexte, ni tes fichiers. Voir la skill 'agents' pour rédiger son " +
      "prompt, choisir sa trousse d'outils et exploiter son résultat.",
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string',
          description: 'La tâche confiée, rédigée pour quelqu\'un qui n\'a AUCUN contexte : elle doit tenir seule, forme de sortie attendue comprise.' },
        intent: { type: 'string',
          description: 'Ce que tu demandes à l\'agent, en une phrase, tel que tu l\'expliquerais à l\'utilisateur — ce libellé s\'affiche à la place d\'un titre.' },
        tools: { type: 'array', items: { type: 'string' },
          description: 'Noms des outils délégués (ex. "miaou__js__eval"). Par défaut AUCUN : nomme ce dont la tâche a besoin, et rien de plus.' },
        attachments: { type: 'array', items: { type: 'string' },
          description: 'Handles des fichiers confiés à l\'agent (att-N, file-<id> ou res_<id>), tels que TU les adresses. Par défaut AUCUN : sans cela il ne voit aucun de tes fichiers.' },
        reasoning_effort: { type: 'string',
          description: 'Effort de raisonnement de l\'agent' + (effort ? ' (par défaut : ' + effort + ')' : ' (par défaut : celui de l\'application)') + '.' },
      },
      required: ['prompt', 'intent'],
    },
  };
}

// ── ask_confirmation : question posée dans le tour (AZ-0) ────────────────────
// Le handler pose la question par la file de questions (askInternalQuestion,
// mcp-elicit.js) et rend la promesse du résultat. Il pousse son ack de façon
// SYNCHRONE, avant tout await : api.js le vide dans le fil juste après l'appel
// (outil marqué `asksUser`), pour qu'il s'affiche, et se persiste, pendant
// l'attente — qui dure ce que dure la réflexion de l'utilisateur.

// Champ unique du formulaire de la carte, et ses deux valeurs.
const ASK_CONFIRMATION_FIELD = 'decision';

// Textes rendus au modèle (pas d'insécable : lus par le modèle seul). Une
// réponse libre est citée telle quelle, sans troncature : c'est l'utilisateur
// qui l'a tapée.
const ASK_CONFIRMATION_RESULTS = {
  yes: "L'utilisateur a répondu : oui.",
  no: "L'utilisateur a répondu : non. N'agis pas.",
  stopped: 'Question abandonnée : la génération a été arrêtée avant la réponse.',
  reloaded: 'Question restée sans réponse : la page a été rechargée.',
};
const ASK_CONFIRMATION_REFUSED_AGENT =
  "Question impossible : un agent ne peut pas interroger l'utilisateur. Rien n'a été demandé. " +
  'Signale-le dans ton compte rendu.';
const ASK_CONFIRMATION_REFUSED_NO_CONV = 'Question impossible hors conversation.';

// Résultat provisoire d'une question à la pose, lu par api.js : persisté
// avec l'ack et remplacé par la réponse. Une page rechargée pendant l'attente
// le laisse en place, et c'est alors le bon texte. Par outil :
// questionPendingResult (section de la bibliothèque, plus bas).

// Issue d'une réponse de la carte : 'yes' | 'no' | 'text' | 'stopped'. Pur.
// `null` = question abandonnée (Stop, conversation supprimée). Un refus nu
// (`decline`, qu'aucun bouton ne pose pour MIAOU) vaut non.
function askConfirmationOutcome(answer) {
  if (!answer) return 'stopped';
  if (answer.action !== 'accept') return 'no';
  const c = answer.content || {};
  if (typeof c.text === 'string') return 'text';
  return c[ASK_CONFIRMATION_FIELD] === 'yes' ? 'yes' : 'no';
}

// Résultat rendu au modèle pour une issue. Pur.
function askConfirmationResultText(outcome, text) {
  if (outcome === 'text') return "L'utilisateur n'a répondu ni oui ni non ; sa réponse : « " + String(text || '') + ' »';
  return ASK_CONFIRMATION_RESULTS[outcome] || ASK_CONFIRMATION_RESULTS.stopped;
}

// Formulaire et vue de la carte (forme de buildQuestionCardParts, mcp-elicit.js).
function askConfirmationForm(question) {
  return {
    message: question,
    fields: [{
      name: ASK_CONFIRMATION_FIELD, title: 'Réponse', description: '', required: true, kind: 'enum',
      options: [{ value: 'yes', label: 'Oui' }, { value: 'no', label: 'Non' }],
    }],
  };
}
function askConfirmationView(question) {
  return {
    icon: 'question',
    title: 'Confirmation demandée',
    why: 'Un message tapé en bas attendra la réponse à cette question.',
    sections: [{ kind: 'msg', text: question }],
    tech: [],
  };
}

function askConfirmationHandler(args, ctx) {
  const question = args && typeof args.question === 'string' ? args.question.trim() : '';
  if (!question) return toolFail('ask_confirmation', 'Question vide : passe la question à poser dans question.');
  const refusal = typeof askUserRefusal === 'function' ? askUserRefusal(ctx) : 'no-conversation';
  if (refusal) {
    return toolFail('ask_confirmation', refusal === 'agent' ? ASK_CONFIRMATION_REFUSED_AGENT : ASK_CONFIRMATION_REFUSED_NO_CONV);
  }
  // Ack poussé AVANT l'attente (contrat d'un outil `asksUser`) : api.js le vide
  // dans le fil dès le retour synchrone de l'appel.
  sinkOf(ctx).acks.push({ kind: 'user_question', name: 'miaou__ask_confirmation', question });
  return askInternalQuestion(ctx, {
    form: askConfirmationForm(question),
    view: askConfirmationView(question),
    freeText: { label: 'Répondre autrement…' },
  }).then(answer => {
    const outcome = askConfirmationOutcome(answer);
    const text = outcome === 'text' ? answer.content.text : undefined;
    // `ackFields` : champs de l'ack posés à la réponse (enrichissement, api.js).
    return {
      text: askConfirmationResultText(outcome, text),
      ackFields: { answer: outcome, answerText: text },
    };
  });
}

// ── Écritures dans la bibliothèque sous le mode de la conversation (AZ-2) ────
// files__edit, files__write, files__promote. Le mode (libraryModeFor, modes.js)
// est lu UNE fois, à l'appel : « Lecture seule » refuse, « Fichiers libres »
// écrit, « Demander » pose une carte par la file de questions
// (askInternalQuestion) et rend une promesse MARQUÉE `asksUser` — api.js et
// callTool lisent cette marque au retour synchrone de l'appel : ack vidé tout
// de suite, persistance à la pose, appels suivants du tour non exécutés. Hors
// de « Demander », l'outil est un outil ordinaire. À l'accord, l'empreinte est
// revérifiée : le fichier a pu changer pendant que l'utilisateur lisait.

const LIBRARY_DECISION_FIELD = 'decision';
const LIBRARY_NO_AGENT_EDIT =
  "Un agent ne modifie pas les fichiers de la bibliothèque : écris le résultat dans une ressource " +
  "res_… et rends-la ; la conversation qui t'a lancé l'appliquera. Rien n'a été modifié.";
const LIBRARY_NO_AGENT_PROMOTE =
  "Un agent ne dépose dans la bibliothèque qu'en mode « Fichiers libres », et ce n'est pas le mode de " +
  "cette conversation : rends le contenu (handle res_…) dans ton compte rendu. Rien n'a été ajouté.";
const LIBRARY_NO_CONVERSATION = "Question impossible hors conversation : rien n'a été écrit.";

// Ce que l'appel aurait fait, dit dans les refus et les résultats : « modifié »
// (édition, remplacement) ou « ajouté » (dépôt).
function _libNothing(op) { return op === 'promote' ? "Rien n'a été ajouté." : "Rien n'a été modifié."; }

// D'où vient le mode, en clair pour le modèle et pour la carte. Pure.
function libraryModeSourceText(eff) {
  if (eff.bounded) return 'plafond de l\'Espace';
  return eff.source === 'conversation' ? 'choisi pour cette conversation' : 'réglage de l\'Espace';
}

function libraryReadOnlyRefusal(eff, op) {
  return 'La bibliothèque est en lecture seule pour cette conversation (' + libraryModeSourceText(eff) + '). ' + _libNothing(op);
}

// Issue d'une réponse de la carte : 'apply' | 'refuse' | 'text' | 'stopped'. Pure.
function libraryAnswerOutcome(answer) {
  if (!answer) return 'stopped';
  if (answer.action !== 'accept') return 'refuse';
  const c = answer.content || {};
  if (typeof c.text === 'string') return 'text';
  return c[LIBRARY_DECISION_FIELD] === 'apply' ? 'apply' : 'refuse';
}

// Résultat rendu au modèle pour une issue sans écriture. Pure.
function libraryAnswerResultText(outcome, op, text) {
  const nothing = _libNothing(op);
  const lower = nothing.charAt(0).toLowerCase() + nothing.slice(1);
  if (outcome === 'text') return 'Refusé : ' + lower + " L'utilisateur a répondu : « " + String(text || '') + ' »';
  if (outcome === 'refuse') return 'Refusé par l\'utilisateur sur la carte de MIAOU : ' + lower
    + ' C\'est sa décision : ne lui repose pas la question et ne refais pas l\'appel de toi-même ; dis-lui que rien n\'a changé.';
  if (outcome === 'reloaded') return 'Question restée sans réponse : la page a été rechargée. ' + nothing;
  return 'Question abandonnée : la génération a été arrêtée avant la réponse. ' + nothing;
}

// Résultat provisoire persisté à la pose d'une question (api.js) : celui
// d'ask_confirmation, ou celui d'une écriture de bibliothèque. Pur.
function questionPendingResult(name) {
  const internal = name ? resolveInternalToolName(name, TOOLS) : null;
  if (internal === 'files__edit' || internal === 'files__write') return libraryAnswerResultText('reloaded', 'edit');
  if (internal === 'files__promote') return libraryAnswerResultText('reloaded', 'promote');
  return ASK_CONFIRMATION_RESULTS.reloaded;
}

function libraryQuestionForm(message, applyLabel) {
  return {
    message: message,
    fields: [{
      name: LIBRARY_DECISION_FIELD, title: 'Réponse', description: '', required: true, kind: 'enum',
      options: [{ value: 'apply', label: applyLabel }, { value: 'refuse', label: 'Refuser' }],
    }],
  };
}

// Section de diff d'une carte, ou une note quand il n'y en a pas (binaire,
// trop gros, rien qui change). Pure.
function libraryDiffSection(diff, fallback) {
  const d = diff && diff.diff ? localCardDiff(diff.diff) : null;
  if (d) return { kind: 'diff', lines: d.lines, cut: d.cut, byMiaou: true };
  return { kind: 'note', text: fallback };
}

// Vue de carte commune (forme de buildQuestionCardParts). Les textes venus du
// modèle (nom, description, diff) passent par localVisibleView (caractères
// invisibles rendus visibles), comme sur une carte de `local`.
function libraryCardView(title, sections, eff) {
  const view = {
    icon: 'library', title: title, mode: libraryModeSpec(eff.mode).name, sections: sections,
    why: 'Mode « Demander » de la bibliothèque (' + libraryModeSourceText(eff) + '). Un message tapé en bas attendra la réponse.',
    tech: [],
  };
  return typeof localVisibleView === 'function' ? localVisibleView(view) : view;
}

function _libDescriptionRows(before, after) {
  if (after == null || after === before) return null;
  return { kind: 'kv', rows: [['Description avant', before || '(aucune)'], ['Description après', after]] };
}

// Texte du résultat d'une écriture réussie. Pure au sens du cache d'empreintes.
function libraryWriteResultText(op, record, extra) {
  const head = libraryRefFromId(record.id) + ' (« ' + record.name + ' »)';
  if (op === 'promote') return 'Fichier ajouté à la bibliothèque de l\'espace. Identifiant : ' + libraryRefFromId(record.id) + '.' + shaSentence(record);
  if (op === 'write') {
    return head + ' : contenu remplacé par celui de ' + extra.from + '.' + shaSentence(record) +
      ' Description actuelle : ' + (record.description ? '« ' + record.description + ' »' : 'aucune') + '.';
  }
  return head + ' : ' + extra.count + (extra.count > 1 ? ' passages remplacés.' : ' passage remplacé.') + shaSentence(record);
}

// Lance l'écriture planifiée `plan` = { op, next, versionOf, ack, resultExtra }
// et rend { text, ackFields } ; `diff` : diff unifié pour l'ack.
// Un échec d'écriture rend { failed: true, text } : hors question, l'appelant
// le pousse en ack d'échec ; après une question, l'ack déjà posé le porte.
async function _libraryCommit(sink, plan, answered) {
  const out = await writeLibraryRecord(plan.next, plan.versionOf ? { versionOf: plan.versionOf, reason: plan.op } : {});
  if (!out.ok) return { failed: true, text: out.message + ' ' + _libNothing(plan.op), ackFields: { answer: 'failed' } };
  const libraryWrite = { op: plan.op, fileId: out.record.id, versionId: out.versionId, shaAfter: recordSha256(out.record) };
  const ackFields = { libraryWrite, libraryDiff: plan.diff || undefined, editsCount: plan.ack.editsCount };
  if (answered) ackFields.answer = 'apply';
  return { text: libraryWriteResultText(plan.op, out.record, plan.resultExtra), ackFields };
}

// Pose la carte et rend la promesse marquée. `recheck()` rejoue la garde à la
// réponse : '' ou le motif du refus ; puis `replan()` rend le plan à écrire sur
// l'état du moment (synchrone : rien ne s'intercale avant l'écriture).
function _libraryAsk(ctx, sink, plan, view, form, recheck, replan) {
  sink.acks.push(plan.ack);
  const p = askInternalQuestion(ctx, { form, view, freeText: { label: 'Répondre autrement…' } }).then(async answer => {
    const outcome = libraryAnswerOutcome(answer);
    if (outcome !== 'apply') {
      const text = outcome === 'text' ? answer.content.text : undefined;
      return { text: libraryAnswerResultText(outcome, plan.op, text), ackFields: { answer: outcome, answerText: text } };
    }
    const why = await recheck();
    if (why) return { text: why, ackFields: { answer: 'changed' } };
    return _libraryCommit(sink, replan(), true);
  });
  p.asksUser = true;
  return p;
}

// Garde commune : agent (édition, remplacement), mode. Rend { eff } ou
// { refusal }.
// Écriture hors question (« Fichiers libres ») : l'ack part à la fin, avec les
// champs de l'écriture, ou un ack d'échec.
function _libraryCommitNow(sink, plan, tool) {
  return _libraryCommit(sink, plan, false).then(r => {
    if (r.failed) return toolFailIn(sink, tool, r.text);
    sink.acks.push(Object.assign({}, plan.ack, r.ackFields || null));
    return r;
  });
}

function _libraryGate(ctx, op) {
  const asker = typeof askUserRefusal === 'function' ? askUserRefusal(ctx) : 'no-conversation';
  const eff = libraryModeFor(ctx);
  if (asker === 'agent') {
    if (op !== 'promote') return { refusal: LIBRARY_NO_AGENT_EDIT };
    if (eff.mode !== 'accept-edits') return { refusal: LIBRARY_NO_AGENT_PROMOTE };
  }
  if (eff.mode === 'read-only') return { refusal: libraryReadOnlyRefusal(eff, op) };
  if (eff.mode === 'ask' && asker) return { refusal: asker === 'agent' ? LIBRARY_NO_AGENT_PROMOTE : LIBRARY_NO_CONVERSATION };
  return { eff };
}

// Record d'un fichier de la bibliothèque de l'Espace de la génération, par
// son handle `file-<id>` (forme et nature). null s'il n'y est pas.
function _libraryTarget(id, ctx) {
  if (classifyHandleRef(id) !== 'file') return null;
  const rec = resolveHandleRecord(id, ctx);
  return rec && rec.kind === 'library' && rec.spaceId === ctx.spaceId ? rec : null;
}

// Fichier relu à la réponse (cache, sinon IDB : un autre onglet l'a écrit).
async function _libraryCurrent(recordId) {
  if (!getCachedRecord(recordId)) await freshLibraryRecord(recordId);
  return getCachedRecord(recordId);
}

function _libChangedDuringQuestion(record) {
  return '« ' + record.name + ' » a changé pendant la question : relis-le avant de le modifier. Rien n\'a été modifié.';
}
function _libGoneDuringQuestion(record) {
  return '« ' + record.name + ' » a été retiré de la bibliothèque pendant la question. Rien n\'a été modifié.';
}

function filesEditHandler(args, ctx) {
  const sink = sinkOf(ctx);
  const id = String((args && args.id) || '').trim();
  if (!id) return toolFailIn(sink, 'files__edit', 'Handle manquant (id, file-<id>).');
  const family = classifyHandleRef(id);
  if (family !== 'file') {
    return toolFailIn(sink, 'files__edit', family === 'resource' || family === 'att' || parseSkillRef(id)
      ? id + ' n\'est pas un fichier de la bibliothèque : il se modifie avec miaou__resource__edit.'
      : 'Handle invalide : ' + id + ' (attendu file-<id>).');
  }
  if (!args || !Array.isArray(args.edits) || !args.edits.length) return toolFailIn(sink, 'files__edit', 'edits vide : au moins un remplacement {old, new}.');
  const gate = _libraryGate(ctx, 'edit');
  if (gate.refusal) return toolFailIn(sink, 'files__edit', gate.refusal);
  const record = _libraryTarget(id, ctx);
  if (!record) return toolFailIn(sink, 'files__edit', 'Fichier introuvable : ' + id + '.');
  const description = args.description != null ? capFileDescription(String(args.description).trim()) : null;
  const planOn = (base) => {
    const out = editTextRecord(base, args.edits, args.expected_sha256, undefined, { library: true });
    if (!out.ok) return out;
    const next = out.record;
    const descChanged = !!description && description !== (base.description || '');
    if (descChanged) setLibraryDescription(next, description, toolAuthor(ctx));
    return {
      ok: true, op: 'edit', next, versionOf: base, count: out.count, descChanged,
      diff: lineDiffUnified(base.name, utf8Decode(base.data), utf8Decode(next.data)),
    };
  };
  const first = planOn(record);
  if (!first.ok) return toolFailIn(sink, 'files__edit', first.message);
  const ack = { kind: 'file_edited', id, resourceName: record.name, editsCount: first.count };
  const asPlan = p => ({ op: 'edit', next: p.next, versionOf: p.versionOf, ack, diff: p.diff && p.diff.diff, resultExtra: { count: p.count } });
  if (gate.eff.mode === 'accept-edits') {
    // Écriture lancée SANS await avant elle : le cache est posé tout de suite.
    return _libraryCommitNow(sink, asPlan(first), 'files__edit');
  }
  const sections = [
    { kind: 'path', text: record.name },
    libraryDiffSection(first.diff, 'Différences trop étendues pour être montrées.'),
  ];
  const desc = first.descChanged ? _libDescriptionRows(record.description || '', description) : null;
  if (desc) sections.push(desc);
  sections.push({ kind: 'note', text: first.count > 1
    ? first.count + ' passages, appliqués ensemble ou pas du tout.'
    : '1 passage.' });
  const view = libraryCardView('Modifier un fichier de la bibliothèque', sections, gate.eff);
  const form = libraryQuestionForm('MIAOU demande l\'autorisation de modifier « ' + record.name + ' » dans la bibliothèque de l\'Espace.', 'Modifier');
  let replanned = null;
  return _libraryAsk(ctx, sink, asPlan(first), view, form, async () => {
    const current = await _libraryCurrent(record.id);
    if (!current) return _libGoneDuringQuestion(record);
    if (recordSha256(current) !== recordSha256(record)) return _libChangedDuringQuestion(record);
    replanned = planOn(current);
    return replanned.ok ? '' : replanned.message;
  }, () => asPlan(replanned));
}

function filesWriteHandler(args, ctx) {
  const sink = sinkOf(ctx);
  const id = String((args && args.id) || '').trim();
  const from = String((args && args.from) || '').trim();
  if (!id) return toolFailIn(sink, 'files__write', 'Handle manquant (id, file-<id>).');
  if (classifyHandleRef(id) !== 'file') return toolFailIn(sink, 'files__write', 'Handle invalide : ' + id + ' (attendu file-<id>, le fichier à remplacer).');
  if (!from) return toolFailIn(sink, 'files__write', 'Source manquante (from : res_<id> ou att-N).');
  const fromFamily = classifyHandleRef(from);
  if (fromFamily === 'file') return toolFailIn(sink, 'files__write', from + ' est un fichier de la bibliothèque : la source est une ressource res_… ou une pièce jointe att-N.');
  if (fromFamily !== 'resource' && fromFamily !== 'att') return toolFailIn(sink, 'files__write', 'Source invalide : ' + from + ' (attendu res_<id> ou att-N).');
  const expected = normalizeExpectedSha(args && args.expected_sha256);
  if (!expected) return toolFailIn(sink, 'files__write', 'expected_sha256 requis : l\'empreinte du fichier remplacé, que donne l\'en-tête de miaou__files__read.');
  if (!/^[0-9a-f]{64}$/.test(expected)) return toolFailIn(sink, 'files__write', EXPECTED_SHA_MALFORMED);
  const gate = _libraryGate(ctx, 'write');
  if (gate.refusal) return toolFailIn(sink, 'files__write', gate.refusal);
  const record = _libraryTarget(id, ctx);
  if (!record) return toolFailIn(sink, 'files__write', 'Fichier introuvable : ' + id + '.');
  const source = resolveHandleRecord(from, ctx);
  if (!source || !source.data) return toolFailIn(sink, 'files__write', 'Source introuvable : ' + from + '.');
  const target = recordSha256(record);
  if (expected !== target) {
    if (expected === recordSha256(source)) {
      return toolFailIn(sink, 'files__write', 'expected_sha256 est l\'empreinte de ' + from + ', la source : passe celle du fichier remplacé, ' +
        id + ', telle que l\'en-tête de miaou__files__read la donne.');
    }
    return toolFailIn(sink, 'files__write', '« ' + record.name + ' » a changé depuis la lecture : relis-le avant de le remplacer.');
  }
  if (sameBytes(source.data, record.data)) {
    return toolFailIn(sink, 'files__write', '« ' + record.name + ' » contient déjà exactement le contenu de ' + from + ' : rien à remplacer.');
  }
  if (source.data.byteLength > MAX_INLINE_BYTES) {
    return toolFailIn(sink, 'files__write', 'Source trop volumineuse : ' + humanSize(source.data.byteLength) + ', au-delà de la limite de ' + humanSize(MAX_INLINE_BYTES) + '.');
  }
  const description = args.description != null ? capFileDescription(String(args.description).trim()) : null;
  const planOn = (base) => {
    const next = Object.assign({}, base, {
      data: source.data, size: source.data.byteLength, mime: source.mime || base.mime,
      class: source.class || (recordIsEditableText(source) ? 'inline' : 'binary'),
    });
    delete next.w; delete next.h;
    if (source.w && source.h) { next.w = source.w; next.h = source.h; }
    const descChanged = !!description && description !== (base.description || '');
    if (descChanged) setLibraryDescription(next, description, toolAuthor(ctx));
    const texts = recordIsEditableText(base) && recordIsEditableText(source);
    return {
      op: 'write', next, versionOf: base, descChanged, texts,
      diff: texts ? lineDiffUnified(base.name, utf8Decode(base.data), utf8Decode(source.data)) : null,
    };
  };
  const first = planOn(record);
  const ack = { kind: 'file_written', id, resourceName: record.name, from };
  const asPlan = p => ({ op: 'write', next: p.next, versionOf: p.versionOf, ack, diff: p.diff && p.diff.diff, resultExtra: { from } });
  if (gate.eff.mode === 'accept-edits') {
    return _libraryCommitNow(sink, asPlan(first), 'files__write');
  }
  const typeRow = record.mime !== first.next.mime ? [['Type', record.mime + ' → ' + first.next.mime]] : [['Type', record.mime]];
  const sections = [
    { kind: 'path', text: record.name },
    { kind: 'kv', rows: typeRow.concat([['Taille', humanSize(record.data.byteLength) + ' → ' + humanSize(source.data.byteLength)], ['Source', from + ' (« ' + (source.name || from) + ' »)']]) },
    first.texts
      ? libraryDiffSection(first.diff, 'Différences trop étendues pour être montrées : remplacement complet.')
      : { kind: 'note', text: 'Contenu non textuel : remplacement complet, sans aperçu des différences.' },
  ];
  const desc = first.descChanged ? _libDescriptionRows(record.description || '', description) : null;
  if (desc) sections.push(desc);
  sections.push({ kind: 'note', text: 'Le nom du fichier est conservé ; son contenu entier est remplacé.' });
  const view = libraryCardView('Remplacer un fichier de la bibliothèque', sections, gate.eff);
  const form = libraryQuestionForm('MIAOU demande l\'autorisation de remplacer le contenu de « ' + record.name + ' » dans la bibliothèque de l\'Espace.', 'Remplacer');
  let replanned = null;
  return _libraryAsk(ctx, sink, asPlan(first), view, form, async () => {
    const current = await _libraryCurrent(record.id);
    if (!current) return _libGoneDuringQuestion(record);
    if (recordSha256(current) !== target) return _libChangedDuringQuestion(record);
    replanned = planOn(current);
    return '';
  }, () => asPlan(replanned));
}

function filesPromoteHandler(args, ctx) {
  const sink = sinkOf(ctx);
  const invalid = validateFilesPromoteArgs(args);
  if (invalid) return toolFailIn(sink, 'files__promote', invalid);
  const ref = String(args.ref || '');
  const description = capFileDescription(String(args.description || '').trim());
  const gate = _libraryGate(ctx, 'promote');
  if (gate.refusal) return toolFailIn(sink, 'files__promote', gate.refusal);
  // resolveHandleRecord (source de vérité unique handle → record, lot L) :
  // att-N ET res_… d'un seul geste, avec l'herméticité du cache de session.
  const record = resolveHandleRecord(ref, ctx);
  if (!record) return toolFailIn(sink, 'files__promote', 'Fichier introuvable.');
  const name = normalizeLibraryName(args.name ? String(args.name).trim() : record.name, 'file');
  const spaceId = ctx.spaceId;
  const make = () => {
    const rec = Object.assign(
      normalizeLibraryRecord({ id: generateFileId(Math.random), spaceId, name, mime: record.mime, size: record.data.byteLength,
        createdAt: Date.now(), source: ctx.convId, description, descriptionBy: toolAuthor(ctx) }),
      { class: record.class, data: record.data });
    if (record.w && record.h) { rec.w = record.w; rec.h = record.h; }
    return rec;
  };
  // Ack nommé par la source jusqu'à l'écriture : l'identifiant du fichier
  // n'existe qu'à ce moment-là (`libraryWrite.fileId`).
  const ack = { kind: 'file_promote', id: ref, resourceName: name };
  const asPlan = next => ({ op: 'promote', next, versionOf: null, ack, resultExtra: {} });
  if (gate.eff.mode === 'accept-edits') return _libraryCommitNow(sink, asPlan(make()), 'files__promote');
  const view = libraryCardView('Ajouter un fichier à la bibliothèque', [
    { kind: 'path', text: name },
    { kind: 'kv', rows: [['Type', record.mime || 'application/octet-stream'], ['Taille', humanSize(record.data.byteLength)], ['Source', ref]] },
    { kind: 'msg', text: description },
  ], gate.eff);
  const form = libraryQuestionForm('MIAOU demande l\'autorisation d\'ajouter « ' + name + ' » à la bibliothèque de l\'Espace, avec cette description : « ' + description + ' »', 'Ajouter');
  let next = null;
  return _libraryAsk(ctx, sink, asPlan(null), view, form, async () => {
    if (!getCachedRecord(record.id)) return 'La source ' + ref + ' n\'est plus disponible. Rien n\'a été ajouté.';
    next = make();
    return '';
  }, () => asPlan(next));
}

// Outil qui attend une réponse de l'utilisateur (`asksUser` sur son entrée de
// TOOLS). Nom nu ou préfixé, résolu comme callTool. Pur. Une question posée
// seulement selon l'état (bibliothèque en « Demander ») ne passe pas par ici :
// la promesse que rend son handler porte `asksUser` (lue par api.js et callTool).
function toolAsksUser(name) {
  const internal = resolveInternalToolName(name, TOOLS);
  if (internal == null) return false;
  const t = TOOLS.find(x => x.name === internal);
  return !!(t && t.asksUser);
}

// ── Registre exposé au modèle ────────────────────────────────────────────────
// Registre EXPOSÉ au modèle (forme canonique MCP) : outils internes préfixés
// `miaou__` + outils distants (déjà préfixés). Le préfixe interne est ajouté ICI,
// à l'exposition seulement — TOOLS reste stocké en noms NUS (le préfixe est une
// vue, pas un stockage).
//
// Les définitions DYNAMIQUES sont résolues ici (X-1e), pas chez l'appelant.
// `agent__spawn` porte `description: ''` et un `inputSchema` vide dans TOOLS :
// sa vraie définition est construite par `agentSpawnToolDef` (le défaut annoncé
// de `reasoning_effort` est le niveau courant de la conversation). Tant que
// cette résolution vivait dans `toolDefinitions`, le SEUL consommateur qui la
// voyait était le payload modèle — le drawer « Voir les outils exposés », qui
// lit `exposedTools()`, affichait donc `agent__spawn` sans description ni
// paramètre, comme un outil vide. La fonction s'appelle « exposedTools » : ce
// qu'elle rend doit être ce qui est réellement exposé, pour tous ses lecteurs.
// `ctx` optionnel : repli documenté de `toolCtx` quand l'appelant n'en a pas
// (le drawer n'en a pas — il décrit l'outil, il ne l'appelle pas).
function exposedTools(ctx) {
  const internal = TOOLS.map(t => {
    const dyn = t.name === 'agent__spawn' ? agentSpawnToolDef(ctx)
      : t.name === 'skills__read' ? skillsReadToolDef() : null;
    return {
      name: 'miaou__' + t.name,
      description: dyn ? dyn.description : t.description,
      inputSchema: dyn ? dyn.inputSchema : t.inputSchema,
    };
  });
  // Les outils DISTANTS passent par le filtre de sélection de la conversation
  // (`mcpDisabledFor`, mcp-select.js) : un serveur ou un enfant coupé par le
  // sélecteur du composer n'est plus proposé au modèle — il n'est pas
  // « appelable et refusé ». `ctx` optionnel, même repli documenté que le reste
  // (drawer d'outils : il décrit, il ne s'exécute pas).
  return internal.concat(filterMcpToolDefs(remoteToolDefs(), mcpDisabledFor(ctx)));
}

// ── Contexte d'exécution d'un outil (lot T-1c) ──────────────────────────────
// Un outil s'exécute POUR une conversation et DANS un Espace — ceux de la
// génération qui l'a demandé, jamais ceux de l'écran. Avec N générations
// concurrentes (lot T), un conv__get / files__list / recall_attachment lancé par
// la génération de A pendant que l'écran affiche B répondrait dans le
// référentiel de B : mauvaise réponse, silencieuse, herméticité des Spaces
// comprise (piège 18).
//
// Le contexte transite en ARGUMENT EXPLICITE (arbitrage du lot T-1), jamais en variable
// de module : trois handlers sont `async` (files__promote, resource__create,
// resource__from_result) et tout état de module relu APRÈS leur premier `await`
// verrait le contexte d'une AUTRE génération — le bug d'origine sous une forme
// plus difficile à détecter.
//
// `toolCtx(ctx)` normalise et est LE seul point de lecture. Le repli sur les
// globales d'écran couvre les appels hors génération (drawer d'outils, tests) ;
// aucun site ne lit `currentConvId`/`activeSpaceId` directement — c'est
// vérifiable par grep, cf. docs/generations.md.
// Fil de la conversation qui APPELLE un outil : celui de sa génération quand
// elle tourne (c'est elle qui appelle, et son fil peut précéder le record
// persisté), le record sinon.
function toolConvThread(convId) {
  const g = typeof generationFor === 'function' ? generationFor(convId) : null;
  return g ? g.thread : ((loadConversation(convId) || {}).messages || []);
}

function toolCtx(ctx) {
  if (ctx && ctx.convId !== undefined && ctx.spaceId !== undefined) return ctx;
  return {
    convId: (ctx && ctx.convId !== undefined)
      ? ctx.convId
      : (typeof currentConvId !== 'undefined' ? currentConvId : null),
    spaceId: (ctx && ctx.spaceId !== undefined)
      ? ctx.spaceId
      : (typeof activeSpaceId !== 'undefined' ? activeSpaceId : DEFAULT_SPACE_ID),
    // File du tour (AZ-0a) : gardée telle quelle, absente hors boucle d'outils.
    sink: (ctx && ctx.sink) || undefined,
  };
}

// ── Dispatcher MCP ───────────────────────────────────────────────────────────
// Dispatch interne synchrone (outils miaou, noms NUS). Cœur unit-testé.
//
// Les échecs MÉTIER (« Souvenir introuvable ») sont poussés par les handlers via
// toolFail et ne sont PAS des isError : le modèle doit pouvoir se corriger sans
// que la boucle d'outils soit coupée. Les trois isError ci-dessous sont les échecs
// TECHNIQUES (outil inconnu, throw d'un handler — un bug) : eux aussi poussent
// désormais un ack `tool_failed`, sinon un plantage JS ne laissait AUCUNE trace à
// l'écran (le plus anormal était le plus invisible). toolFail renvoie le message,
// ce qui évite de le dupliquer entre l'ack et le tool result.
function callInternalTool(toolName, args, ctx) {
  // File du tour (AZ-0a) : celle du contexte, sinon celle que callTool a déjà
  // désignée, sinon la file globale (appel direct hors boucle : tests, drawer).
  // Le handler la reçoit dans `ctx.sink` — le code qu'il exécute APRÈS un await
  // doit pousser là, la désignation ne couvrant que la partie synchrone.
  const sink = (ctx && ctx.sink) || _activeToolSink || GLOBAL_TOOL_SINK;
  return withToolSink(sink, () => {
    const tool = TOOLS.find(t => t.name === toolName);
    if (!tool) return { content: [{ type: 'text', text: toolFail(toolName, 'Outil inconnu : ' + toolName) }], isError: true };
    try {
      // ctx normalisé UNE fois ici : chaque handler le reçoit déjà résolu et n'a
      // plus aucune raison de lire une globale (ni de garde `typeof`).
      let hctx = toolCtx(ctx);
      if (hctx.sink !== sink) hctx = Object.assign({}, hctx, { sink });
      const text = tool.handler(args || {}, hctx);
      // Handler ASYNC (ex. skills__read lit le contenu en IDB) : il renvoie une
      // Promise<string>. On la mappe vers la forme MCP. Les handlers synchrones
      // (tous les autres) restent synchrones → branche interne testable sans async.
      // Un handler async peut résoudre en `{ text, ackFields }` : `ackFields`,
      // champs de son ack connus seulement à la résolution (réponse d'une
      // question, AZ-0), voyage jusqu'à l'enrichissement (api.js).
      if (text && typeof text.then === 'function') {
        const mapped = text.then(
          t => (t && typeof t === 'object' && typeof t.text === 'string')
            ? { content: [{ type: 'text', text: t.text }], isError: false, ackFields: t.ackFields || undefined }
            : { content: [{ type: 'text', text: String(t) }], isError: false },
          e => ({ content: [{ type: 'text', text: toolFailIn(sink, toolName, 'Erreur outil ' + toolName + ' : ' + ((e && e.message) || e)) }], isError: true })
        );
        // Question posée selon l'état (bibliothèque en « Demander ») : la marque
        // suit la promesse jusqu'à api.js.
        if (text.asksUser === true) mapped.asksUser = true;
        return mapped;
      }
      return { content: [{ type: 'text', text: String(text) }], isError: false };
    } catch (e) {
      return { content: [{ type: 'text', text: toolFail(toolName, 'Erreur outil ' + toolName + ' : ' + e.message) }], isError: true };
    }
  });
}

// Point d'entrée unique de dispatch. Splitte le nom canonique sur
// le PREMIER `__` : préfixe `miaou` (ou absent) → dispatch interne SYNCHRONE ;
// sinon → serveur distant activé portant ce nom → appel ASYNCHRONE (fetch).
// Préfixe inconnu / serveur désactivé → erreur propre. Résultat :
// { content:[...blocks], isError }.
// Type de retour MIXTE assumé : objet (interne/erreur) OU Promise (distant) — les
// appelants font `await callTool(...)`, et `await` sur un objet le renvoie tel
// quel. Cela garde les branches interne/erreur synchrones, donc testables sans
// async (le runner QuickJS n'attend pas les promesses).
// miaou_intent est strippé des args avant tout dispatch : les handlers internes
// et serveurs MCP ne doivent jamais le recevoir. Pour les outils distants, l'intent
// est passé à callRemoteTool pour être stocké dans l'ack. Les args originaux
// (avec miaou_intent) restent dans l'objet référencé par api.js → stockés dans
// entry.args via onEnrichLastAck → réinjectés tels quels aux tours suivants.
function callTool(name, args, ctx) {
  // File du tour (AZ-0a) : celle de la boucle (ctx.sink), désignée pendant
  // toute la partie synchrone de l'appel (cf. toolSink, tools.js).
  const sink = (ctx && ctx.sink) || _activeToolSink || GLOBAL_TOOL_SINK;
  return withToolSink(sink, () => callToolIn(sink, name, args, ctx));
}
function callToolIn(sink, name, args, ctx) {
  const parsed = parseToolName(name);
  // Le REGISTRE tranche, pas la forme du nom : depuis que des outils internes
  // portent un sous-namespace (`memory__`, `conv__`, `resource__`, lot P), le
  // split de parseToolName sur le PREMIER `__` prendrait `memory` pour un préfixe
  // serveur MCP et `memory__update` serait routé vers un serveur inexistant.
  // resolveInternalToolName (utils.js, pur) rend le nom canonique interne si le
  // nom — nu ou préfixé `miaou__` — existe dans TOOLS, sinon null → vrai serveur.
  const internalName = resolveInternalToolName(name, TOOLS);
  if (internalName != null) {
    const intent = args && typeof args.miaou_intent === 'string' ? args.miaou_intent : undefined;
    const cleanArgs = args ? Object.assign({}, args) : {};
    delete cleanArgs.miaou_intent;
    // Repère la position AVANT l'appel, pour savoir si CE handler a poussé un
    // ack (length > baseAcks).
    const baseAcks = sink.acks.length;
    const result = callInternalTool(internalName, cleanArgs, ctx);
    // Tout appel interne laisse UN ack à lui : s'il n'en a poussé aucun, on en
    // pose un neutre. Sans lui, `onEnrichLastAck` (main.js, agents.js), qui
    // enrichit le dernier ack en attente SANS borne, écrasait name/args/result
    // de l'ack de l'outil PRÉCÉDENT du même tour : l'appel antérieur prenait
    // l'identité du suivant, à l'écran comme dans le payload rejoué (cf.
    // enrichedAckGroups). La règle « chaque handler pousse son ack » tenait site
    // par site (toolFail) ; un seul retour oublié suffisait à la casser. Ensuite
    // seulement, l'intent : posé sur l'ack de CE handler, neutre compris.
    // La plupart des handlers poussent leur ack de façon synchrone ; certains
    // (ex. skills__read) ne le poussent qu'après résolution de leur Promise —
    // les deux gestes attendent alors cette résolution. Ils portent sur la file
    // de CET appel (`sink`), que la résolution ne peut plus retrouver autrement :
    // une autre génération a pu tourner pendant l'await (AZ-0a).
    const settle = () => {
      if (sink.acks.length <= baseAcks) {
        sink.acks.push({ kind: 'tool_called', name: 'miaou__' + internalName });
      }
      if (intent != null) updateLastPendingToolAck({ intent }, baseAcks, sink);
    };
    // Outil qui attend l'utilisateur (`asksUser`, AZ-0) : le règlement se fait
    // au RETOUR SYNCHRONE. api.js vide son ack dans le fil dès ce retour
    // (onEarlyAcks), et l'attente peut durer : résolu à la fin, `settle`
    // comparerait `baseAcks` à une file déjà vidée et poserait un `tool_called`
    // parasite, l'intent allant sur cet ack au lieu du sien.
    if (result && typeof result.then === 'function' && !toolAsksUser(internalName) && result.asksUser !== true) {
      return result.then(r => { settle(); return r; });
    }
    settle();
    return result;
  }
  // Préfixe `miaou`/absent mais nom non résolu en interne → outil interne INCONNU
  // (pas un serveur MCP nommé `miaou` ou `''`) : garde la sémantique d'origine
  // (« Outil inconnu ») + son ack d'échec, plutôt qu'un trompeur « Serveur MCP … ».
  if (parsed.serverPrefix === 'miaou' || parsed.serverPrefix === '') {
    const cleanArgs = args ? Object.assign({}, args) : {};
    delete cleanArgs.miaou_intent;
    return callInternalTool(parsed.toolName, cleanArgs, ctx);
  }
  const server = getMcpServer(parsed.serverPrefix);   // storage.js
  if (!server || server.enabled === false) {
    return { content: [{ type: 'text', text: 'Serveur MCP inconnu ou désactivé : ' + parsed.serverPrefix }], isError: true };
  }
  // Carte (ou enfant d'agrégateur) COUPÉE pour CETTE conversation par le
  // sélecteur du composer : même refus que « inconnu ou désactivé », parce que
  // c'est le même fait vu du modèle — l'outil n'est pas à sa disposition. Le
  // préfixe annoncé est la CLÉ désactivée qui l'écarte (`p` pour la carte,
  // `p__bench` pour l'enfant), sinon le nom de la carte. Pas d'ack : comme le
  // serveur inconnu, le refus vient d'un appel que le modèle ne devrait pas
  // tenter (l'outil est ABSENT de sa liste, cf. `exposedTools`).
  const fullName = server.name + '__' + parsed.toolName;
  const disabledKeys = mcpDisabledFor(ctx);
  if (!mcpToolAllowed(fullName, disabledKeys)) {
    const cut = disabledKeys.find(k => typeof k === 'string' && k && fullName.indexOf(k + '__') === 0);
    return { content: [{ type: 'text', text: 'Serveur MCP inconnu ou désactivé : ' + (cut || server.name) }], isError: true };
  }
  const intent = args && typeof args.miaou_intent === 'string' ? args.miaou_intent : undefined;
  // Garde des skills MCP exigées (`requiresSkill` du `_meta` de l'outil). Ici,
  // entre la résolution du serveur et l'appel, et non dans un handler : un outil
  // distant n'en a pas, et rien d'autre ne se tranche avant lui.
  const refusal = mcpRemoteSkillGateRefusal(server.name, remoteToolRequiresSkill(fullName),
    mcpSkillCatalogues(), toolConvThread(toolCtx(ctx).convId), sink.acks);
  if (refusal) {
    const ack = { kind: 'tool_failed', name: fullName, message: refusal, error: true };
    if (intent != null) ack.intent = intent;
    sink.acks.push(ack);
    return { content: [{ type: 'text', text: refusal }], isError: true };
  }
  const serverArgs = args ? Object.assign({}, args) : {};
  delete serverArgs.miaou_intent;
  // `intent` passé au lieu de `miaou_intent` : le refus du serveur reçoit une
  // note qui dit quoi faire (`misnamedIntentNote`). Les outils internes ne
  // valident pas leurs arguments, donc rien à y ajouter.
  const note = misnamedIntentNote(args, remoteToolInputSchema(fullName), !!loadSettings().intentTracing);
  const pending = callDocsInflatedRemoteTool(server, parsed.toolName, serverArgs, intent, ctx);
  if (!note) return pending;
  return pending.then(r => withMisnamedIntentNote(r, note));
}

// Ajoute la note d'`intent` mal nommé au résultat d'un appel EN ERREUR, dans
// un bloc texte à part (le texte du serveur reste intact). Rend une copie.
// Pure.
function withMisnamedIntentNote(result, note) {
  if (!result || !result.isError || !note) return result;
  const content = Array.isArray(result.content) ? result.content.slice() : [];
  content.push({ type: 'text', text: note });
  return Object.assign({}, result, { content: content });
}

// Refus d'un outil distant dont la skill MCP exigée n'a pas été lue, ou null.
// GARDE OUVERTE (null) dans les cas que personne ne peut corriger depuis
// MIAOU : serveur qui ne déclare pas l'extension, catalogue illisible, skill
// absente du catalogue ou invalide. Une skill présente mais non approuvée, elle,
// BLOQUE son outil : un geste de l'utilisateur la débloque, et la lecture
// refusée le lui dit. `catalogues` : `mcpSkillCatalogues()`. Pure.
function mcpRemoteSkillGateRefusal(card, requiresSkill, catalogues, thread, pendingAcks) {
  if (!requiresSkill) return null;
  const cats = catalogues || {};
  if (!Object.prototype.hasOwnProperty.call(cats, card) || !Array.isArray(cats[card])) return null;
  const cov = mcpSkillForUri(cats[card], requiresSkill);
  if (!cov || !cov.isSkillMd) return null;
  if (skillReadSince({ server: card, uri: requiresSkill }, thread, pendingAcks)) return null;
  return 'Refusé : lis d\'abord la skill MCP « ' + cov.entry.name + ' » avec ' +
    mcpSkillReadArgsText(card, requiresSkill) + ', puis relance cet appel. Rien n\'a été fait.';
}

// ── Hook d'inflation dispatcher (brief A — moitié client du lot D) ───────
// Table d'état poussé/non-poussé par (conversationId, attId) : évite de
// réinjecter le contenu à chaque appel une fois le serveur docs l'a matérialisé
// en session. En mémoire uniquement (comme _remoteStatus/_remoteTools), pas de
// persistance — un rechargement de page revient à "non poussé", cohérent avec
// la session serveur elle-même éphémère (TTL sweep, brief D).
let _attachmentPushState = {};
function _conversationScopedPushKey(conversationId, attId) { return (conversationId || '') + '|' + attId; }
function isAttachmentPushed(conversationId, attId) { return !!_attachmentPushState[_conversationScopedPushKey(conversationId, attId)]; }
function markAttachmentPushed(conversationId, attId) { _attachmentPushState[_conversationScopedPushKey(conversationId, attId)] = true; }
// Appelée par deleteConv (main.js) à la suppression d'une conversation : purge
// les clés (conversationId, *) de la table de push, sinon elles fuient jusqu'au
// rechargement de page.
function clearAttachmentPushState(conversationId) {
  for (const k in _attachmentPushState) {
    if (k.indexOf((conversationId || '') + '|') === 0) delete _attachmentPushState[k];
  }
}

// Table d'état poussé/non-poussé pour les fichiers de bibliothèque d'espace
// (lot Cbis, §4) — même principe que ci-dessus mais scopée (spaceId, fileId)
// plutôt que (conversationId, attId) : un fichier d'espace n'a pas de
// conversation propre. Table distincte (pas de collision de clé possible avec
// _attachmentPushState — formats de ref différents, att-N vs file-<id>).
let _filePushState = {};
function _filePushStateKey(spaceId, fileId) { return (spaceId || '') + '|' + fileId; }
function isFilePushed(spaceId, fileId) { return !!_filePushState[_filePushStateKey(spaceId, fileId)]; }
function markFilePushed(spaceId, fileId) { _filePushState[_filePushStateKey(spaceId, fileId)] = true; }

// Table d'état poussé/non-poussé pour les ressources de session (res_<id>, lot K,
// §4.2) — scopée (conversationId, resId), même forme que _attachmentPushState
// (un res_… porte un conversationId comme un attachment). Table DISTINCTE des deux
// autres (doctrine « tables distinctes, formats de ref différents » ci-dessus) :
// pas de collision de clé possible (att-N vs file-<id> vs res_<id>). Purgée par
// deleteConv via clearResourcePushState, comme clearAttachmentPushState.
let _resourcePushState = {};
function isResourcePushed(conversationId, resId) { return !!_resourcePushState[_conversationScopedPushKey(conversationId, resId)]; }
function markResourcePushed(conversationId, resId) { _resourcePushState[_conversationScopedPushKey(conversationId, resId)] = true; }
function clearResourcePushState(conversationId) {
  for (const k in _resourcePushState) {
    if (k.indexOf((conversationId || '') + '|') === 0) delete _resourcePushState[k];
  }
}

// Détection de capability SANS nom de serveur en dur (cf. audit lot A) :
// l'outil distant déclare, dans son inputSchema (issu de tools/list, mis en
// cache par connectMcpServer), à la fois `ref` et `content_b64` — signature
// stable du contrat brief D, peu de faux positifs, aucune dépendance à un nom
// de serveur/outil précis (l'utilisateur peut nommer son serveur MCP docs
// comme il veut).
function toolDeclaresAttachmentInflation(server, toolName) {
  const fullName = server.name + '__' + toolName;
  const list = _remoteTools[server.name] || [];
  const def = list.find(t => t.name === fullName);
  const props = def && def.inputSchema && def.inputSchema.properties;
  return !!(props && props.ref && props.content_b64);
}

// Motif conversation-scopé des attachments (att-1, att-2, …) — même forme que
// allocateAttId (resources.js).
const ATTACHMENT_REF_RE = /^att-\d+$/;

// Motif des refs de bibliothèque d'espace (file-<id>, lot Cbis) — même forme
// que LIBRARY_REF_RE (resources.js), dupliqué ici pour ne pas coupler tools.js
// au détail interne du parsing (parseLibraryRef fait le travail réel).
const FILE_REF_RE = /^file-[a-z0-9]+$/;

// Motif des refs de ressource de session (res_<id>, lot K) — même forme que
// generateResourceId (resources.js) : 'res_' + base36, underscore après "res"
// (PAS un tiret comme att-/file-). Un res_… est directement l'id d'un record du
// store `resources` (getCachedRecord), matérialisé par store_binary (attachment
// binaire, résultat d'outil, ou octets web via web__fetch_resource, lot K §4.1).
const RESOURCE_REF_RE = /^res_[a-z0-9]+$/;

// Un serveur d'extraction documentaire (brief D/H) expose typiquement PLUSIEURS
// outils qui déclarent tous `ref`+`content_b64` (structure/lecture/recherche —
// ex. mcp_docs list/read/search), car les trois partagent le même mécanisme de
// matérialisation de fichier. Quand c'est le MODÈLE qui choisit l'outil (hook
// §4, toolDeclaresAttachmentInflation), il voit les vrais noms et description
// et choisit lui-même — aucune ambiguïté à lever côté client. Mais un appel
// APPLICATIF direct (description de fichier, ci-dessous) doit choisir tout seul : il lui faut un
// signal qui distingue « renvoie du contenu texte lisible en continu » de
// « renvoie une structure » ou « cherche un motif ». Convention de contrat
// (brief D/H, documentée pour tout futur serveur d'extraction) : l'outil de
// LECTURE déclare en plus, dans son schéma, au moins un paramètre de bornage
// de contenu (`char_start` ou `line_start` — pagination d'un extrait) et
// aucun paramètre `query` obligatoire-par-nature (une recherche). C'est déjà
// le contrat réel de mcp_docs (`read` déclare char_start/line_start, ni
// `list` ni `search` ne les déclarent).
function _declaresContentReadSignature(props) {
  return !!(props && (props.char_start || props.line_start) && !props.query);
}

// Trouve le (server, toolName nu) qui déclare le contrat d'inflation ET le
// signal de lecture de contenu ci-dessus (lot Cbis) — utilisé pour
// l'extraction binaire d'un résumé de fichier, un appel APPLICATIF direct
// (pas un tool_call du modèle, aucune conversation en cours). Même discipline
// no-hardcode que DOCS_DOCTRINE (nommage par contrat) : aucun nom de serveur ni
// d'outil en dur, seulement des signatures de schéma. `getMcpServer`
// (storage.js) résout l'objet serveur complet depuis son nom ; un serveur peut
// avoir disparu du registre localStorage entre la connexion et cet appel
// (désactivé/supprimé) → filtré (server null).
function findDocsInflationTool() {
  for (const serverName of Object.keys(_remoteTools)) {
    const server = getMcpServer(serverName);
    if (!server) continue;
    for (const t of _remoteTools[serverName]) {
      const props = t && t.inputSchema && t.inputSchema.properties;
      if (props && props.ref && props.content_b64 && _declaresContentReadSignature(props)) {
        const bareName = t.name.indexOf(serverName + '__') === 0 ? t.name.slice(serverName.length + 2) : t.name;
        return { server, toolName: bareName };
      }
    }
  }
  return null;
}

// Extrait le texte d'un fichier binaire de bibliothèque pour la description de fichier.
// Deux chemins depuis V-1 : archive zip → listing natif (voir la bifurcation en
// tête de corps), sinon le contrat d'inflation serveur ci-dessous.
// Chemin serveur : même contrat d'inflation que le hook dispatcher (§4), en appel
// APPLICATIF direct (mcpRpc, pas callRemoteTool) : aucun ack ne doit apparaître
// dans un thread (l'ingestion peut survenir hors de toute conversation
// ouverte, ex. upload direct depuis l'écran Space). `session_id` synthétique
// dédié (PAS un id de conversation — l'ingestion n'en a pas forcément une) :
// le serveur mcp_docs traite chaque session comme un répertoire de travail
// isolé, une valeur stable par fichier suffit à ne pas collisionner. Retourne
// le texte extrait (tronqué au cap fourni) ou null si aucun outil ne qualifie
// ou si l'appel échoue (dégradé, jamais bloquant — cf. « pas de queue/retry »).
// `out` (objet optionnel) : canal de retour annexe traversant, lot V-9. Passé tel
// quel au describer de la table ; seul le PDF y écrit aujourd'hui (`scanned`),
// et un describer qui l'ignore ne change rien. L'appelant (describeFileIfNeeded)
// s'en sert pour décider s'il vaut la peine de rendre une image de la page 1.
async function extractBinaryFileTextForDescription(record, maxChars, out) {
  // Bifurcation par type EN AMONT du chemin serveur (lot V-1, §6 du brief) :
  // une archive zip se décrit par la LISTE de son contenu (noms + tailles
  // décompressées indicatives), jamais par le contenu d'un membre — décision
  // Julien. Le listing natif produit exactement ça sans rien décompresser (le
  // central directory suffit), donc sans charger fflate. Placé avant
  // findDocsInflationTool() pour que MIAOU seul, sans serveur compagnon,
  // décrive quand même ses archives : le dégradé du chemin serveur ne doit pas
  // masquer un format que le natif SAIT traiter (leçon U-1 — un console.warn
  // sur un chemin d'infrastructure achète du silence, pas de la robustesse).
  // Posture du chemin préservée : aucun ack (l'ingestion peut survenir hors
  // conversation), jamais bloquant.
  //
  // V-4 : le PDF rejoint cette bifurcation (décision 3). Un fichier de
  // bibliothèque décrit par son CONTENU vaut infiniment mieux qu'un mime et une
  // taille, et la version serveur savait déjà le faire — le natif doit suivre,
  // sinon rapatrier le PDF ferait RÉGRESSER la description.
  //
  // Ce que ça implique et qu'on assume : ce chemin tourne hors conversation, au
  // dépôt d'un fichier, et déclenchera donc le lazy-load de 1,4 Mo de pdf.js
  // sans qu'aucune conversation ne l'ait demandé. La variante « seulement si
  // pdf.js est déjà chargé » a été ÉCARTÉE : elle rendait la description non
  // déterministe, ce qui est pire qu'un téléchargement.
  const u8 = record && record.data ? new Uint8Array(record.data) : null;
  const kind = u8 ? sniffDocumentKind(u8, record.name) : null;   // utils.js, pur

  // V-5 : l'Excel puis le Word rejoignent la bifurcation, pour la même raison
  // que le PDF en V-4 (décrire par le CONTENU plutôt que par le mime) — et de
  // façon plus tranchée encore : le listing zip d'un .xlsx ou d'un .docx ne
  // montre que sa plomberie XML.
  //
  // Table plutôt que cascade de `kind !== 'x' && kind !== 'y'` : c'est le même
  // motif que DOC_READERS, et pour la même raison. La cascade s'allonge d'un
  // terme par format, et chaque terme oublié fait silencieusement retomber un
  // format sur son listing zip — l'exact défaut qu'on vient de corriger.
  const describer = DOC_DESCRIBERS[kind];
  if (kind && !describer) {
    const zipEntries = parseZipCentralDirectory(u8);
    if (zipEntries) return formatZipListing(zipEntries, { maxBytes: MAX_INLINE_BYTES }).slice(0, maxChars);
  }

  if (describer) {
    const text = await describer(u8, maxChars, out);
    if (text) return text;
    // Échec de lazy-load ou document illisible : on RETOMBE sur le chemin
    // serveur plutôt que d'abandonner. Un serveur branché sait peut-être le
    // lire, et le dégradé de ce chemin est « description vide », jamais
    // « dépôt refusé ».
  }

  const found = findDocsInflationTool();
  if (!found) return null;
  try {
    const result = await mcpRpc(found.server, 'tools/call', {
      name: found.toolName,
      arguments: {
        ref: libraryRefFromId(record.id),
        content_b64: arrayBufferToBase64(record.data),
        session_id: 'lib-description-' + record.id,
      },
    });
    const content = (result && Array.isArray(result.content)) ? result.content : [];
    const text = content.filter(b => b && b.type === 'text').map(b => b.text).join('\n');
    return text ? text.slice(0, maxChars) : null;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] extractBinaryFileTextForDescription:', e && e.message);
    return null;
  }
}

// Classification pure de la famille d'un handle (lot L, §checkpoint 4). Retourne
// 'att' | 'file' | 'resource' | null en réutilisant les trois regex existantes
// (JAMAIS de duplication de leur motif ici — source de vérité unique
// ATTACHMENT_REF_RE/FILE_REF_RE/RESOURCE_REF_RE). Pure et QuickJS-testable :
// c'est le cœur de décision « quelle famille de handle », isolé du lookup record
// (impur, lit le cache session). Consommée par resolveHandleRecord et par le
// handler js__eval.
// Décision pure : ce record peut-il être ramené en PIXELS dans le contexte ?
// (lot X-1d). Extraite du handler (async, non testable en QuickJS via callTool)
// pour rester couverte — même motif que validateFilesPromoteArgs.
//
// Le seul chemin qui met des pixels dans un contexte est celui du piège 19
// (ack `attachment_recalled` + `attId` → resolveRecallImages → message user
// synthétique). Il est adressé par `attId`, jamais par id de record : une image
// stockée par `_storeBlock` (fetch_url, docs__extract) n'en a donc AUCUN et
// reste hors du chemin, alors que le modèle en détient le handle et lit une
// doctrine qui lui dit qu'il sait examiner des images. Capacité annoncée sans
// prise (project_model_facing_text_indicative_and_reachable).
// Retourne '' si le rappel est possible, sinon le message de refus.
// Plafond d'un texte rendu d'un bloc par recall_attachment / files__read quand
// il n'est pas déjà 'inline' : le même que l'injection d'un fichier joint
// (ATTACHMENT_TEXT_MAX_BYTES, main.js — lu au runtime seulement, d'où la garde
// pour le runner QuickJS qui peut ne pas l'avoir).
function recallTextMaxBytes() {
  return typeof ATTACHMENT_TEXT_MAX_BYTES === 'number' ? ATTACHMENT_TEXT_MAX_BYTES : 50 * 1024;
}

// Refus d'un texte trop long pour être rendu d'un bloc : il DIT que c'est du
// texte et NOMME la voie qui le lit, avec le handle — un refus qui constate sans
// nommer sa cible coûte un tour de tâtonnement.
function tooLargeTextNotice(ref) {
  return 'texte trop volumineux pour être rendu d\'un bloc ; lis-le par morceaux avec ' +
    'miaou__js__eval (input_handles {"f": "' + ref + '"}, puis text("f")).';
}

function recallableImageError(record) {
  if (!record) return 'Pièce jointe introuvable (identifiant inconnu ou non disponible en session).';
  if (!record.data) return 'Contenu indisponible en session pour ce handle.';
  return '';
}

function classifyHandleRef(ref) {
  if (typeof ref !== 'string') return null;
  if (ATTACHMENT_REF_RE.test(ref)) return 'att';
  if (FILE_REF_RE.test(ref)) return 'file';
  if (RESOURCE_REF_RE.test(ref)) return 'resource';
  return null;
}

// Résolution handle → record IDB, par famille (lot L, factorisation §checkpoint 1).
// LA source de vérité unique pour « quel record derrière ce handle », consommée
// par _resolveInflationRef (chemin docs, wire MCP) ET par le handler js__eval
// (compute sandboxé). Impure (lit le cache session — getCachedRecord*), donc
// PAS QuickJS-testable ; la décision de famille (classifyHandleRef) l'est.
// Retourne le `record` (dont `record.data` est un ArrayBuffer) ou null si la ref
// n'est d'aucune famille reconnue, ou si le record est introuvable/hors scope.
//
// Herméticité (piège 18) — un seul prédicat, hérité gratuitement : les trois
// lookups lisent le cache session (peuplé par loadConversationResources scopé à
// la conversation/Space courant). Un handle d'une autre conversation/Space n'y
// est pas → null → traité comme inexistant (pas d'oracle). AUCUN filtre de scope
// réécrit : le cache EST le filtre (cf. AUDIT-K §2).
function resolveHandleRecord(ref, ctx) {
  const c = toolCtx(ctx);
  const family = classifyHandleRef(ref);
  // DÉROGATION D'AGENT (X-1b), AVANT tout lookup de famille. Un agent démarre
  // dans SA conversation : les handles du parent n'y résolvent rien, et le
  // partage passe donc par une table FIGÉE au spawn (alias res_… → id de record
  // réel). Placée en tête parce qu'un alias a la forme d'un res_… : sans cela,
  // le lookup `resource` répondrait le premier — et il répondrait null (l'alias
  // n'est l'id d'aucun record), donc l'ordre n'est pas une commodité, il décide.
  //
  // Ce n'est PAS un élargissement de scope : agentDelegatedFilesOf rend [] pour
  // toute conversation racine, et la table ne contient que ce que le parent a
  // NOMMÉ. Un agent n'atteint rien de plus — même posture que la trousse
  // d'outils, où le non-délégué est absent plutôt que refusé.
  const delegatedId = resolveDelegatedRecordId(ref, agentDelegatedFilesOf(c.convId));
  if (delegatedId) return getCachedRecord(delegatedId) || null;
  if (family === 'att') {
    return getCachedRecordByAttId(ref, c.convId) || null;
  }
  if (family === 'file') {
    const recordId = parseLibraryRef(ref);   // resources.js (chargé avant)
    const record = recordId ? getCachedRecord(recordId) : null;
    if (!record || record.kind !== 'library' || record.spaceId !== c.spaceId) return null;
    return record;
  }
  if (family === 'resource') {
    // res_… EST directement l'id du record (le plus simple des trois lookups :
    // pas de getCachedRecordByAttId ni de parseLibraryRef).
    return getCachedRecord(ref) || null;
  }
  return null;
}

// Prélude JS injecté dans le guest AVANT le code du modèle (lot L). Définit les
// quatre primitives de la surface FERMÉE (brief §6) en JS pur côté guest, au-
// dessus d'UNE seule host function `__miaou_text()` qui renvoie le contenu
// textuel décodé. Choix de discipline VM : ne marshaler qu'UNE valeur host→guest
// (la string), et construire lines()/jsonLines()/parse() en JS standard DANS le
// guest — pas de marshaling manuel de tableaux/objets (coûteux, source de fuites
// de handles). splitLines/checkOutputCap (utils.js) restent la référence pure
// testée ; la découpe guest ci-dessous en est le miroir volontaire (même
// sémantique : normalisation CRLF/CR→LF puis split sur \n). \n est écrit ici en
// séquence d'échappement JS classique (ce prélude est une string source JS
// normale de tools.js, PAS un template imbriqué — le piège d'échappement du
// spike ne s'applique pas, cf. AUDIT-L §Spike note harnais).
// Lot L-2 : les quatre primitives prennent désormais une clé OBLIGATOIRE — celle
// sous laquelle le modèle a rangé la ressource dans input_handles. Pas de forme
// sans argument conservée en raccourci : une seule syntaxe à documenter, et un
// text() nu sur un appel à deux ressources serait une ambiguïté silencieuse.
// La mémoïsation passe du scalaire à un objet indexé par clé (chaque ressource
// n'est marshalée du host qu'une fois, même relue plusieurs fois dans le code).
const JS_EVAL_GUEST_PRELUDE =
  "var __t = {};\n" +
  "function text(key){ if(!(key in __t)){__t[key]=__miaou_text(key);} return __t[key]; }\n" +
  "function lines(key){ return text(key).replace(/\\r\\n/g,'\\n').replace(/\\r/g,'\\n').split('\\n'); }\n" +
  "function jsonLines(key){ var out=[]; var ls=lines(key); for(var i=0;i<ls.length;i++){ var s=ls[i]; if(!s) continue; try{ out.push(JSON.parse(s)); }catch(e){} } return out; }\n" +
  "function parse(key){ return JSON.parse(text(key)); }\n";

// Cinquième primitive (lot Y), AJOUTÉE AU PRÉLUDE UNIQUEMENT quand l'appel porte
// un `output_handle`. C'est la seule primitive d'ÉCRITURE de la surface guest, et
// la seule addition à la liste fermée du piège 25 — au-dessus d'un host bridge
// DÉDIÉ (`__miaou_emit`), jamais d'une extension de `__miaou_text` : le pont
// d'entrée reste ce qu'il était, on en ouvre un second, explicitement, pour la
// sortie. Aucun autre pont.
//
// TRANCHÉ (PLAN-Y étape 2, recommandation suivie) : `emit` n'est PAS défini quand
// `output_handle` est absent. Un `ReferenceError: emit is not defined` remonte au
// modèle par le chemin d'erreur guest normal et lui dit exactement ce qui manque ;
// une primitive toujours présente mais no-op documenterait un comportement muet
// qui inviterait à l'appeler sans handle, et perdrait le travail en silence.
const JS_EVAL_EMIT_PRELUDE =
  "function emit(chunk){ __miaou_emit(String(chunk)); }\n";

// Exécute le code modèle dans un bac à sable QuickJS-WASM sur les textes fournis
// (`texts` : objet {clé: string}, zéro à JS_EVAL_MAX_INPUTS entrées depuis le lot
// L-2 ; le handler a déjà résolu et décodé chaque handle — zéro entrée est le mode
// calcul pur, que le prélude supporte sans rien de spécial : seules les primitives
// de lecture consultent `texts`, et ne pas les appeler suffit) (lot L, cœur impur — NON testable QuickJS, vérif runtime manuelle). Discipline VM
// stricte : tous les handles créés côté host sont disposés en try/finally, le
// runtime porte les guards (setInterruptHandler wall-time, setMemoryLimit), la
// sortie est bornée APRÈS dump (checkOutputCap). Retourne un objet discriminé :
//   { ok:true, output }                    — succès, `output` = string bornée
//   { ok:false, reason:'cap', len, cap }   — sortie trop grosse (REFUS §3)
//   { ok:false, reason:'error', message }  — throw guest / timeout / OOM
// L'appelant (handler js__eval) transforme chaque cas en tool result texte.
// Sécurité (parenté piège 23) : le monde guest est CLOS — on n'injecte QUE
// __miaou_text (host, élargi à un argument `key` au lot L-2 — élargi, PAS
// dédoublé) et, SI et seulement si un `emit` est demandé (lot Y),
// __miaou_emit ; jamais fetch, DOM, globalThis hôte, ni aucun autre pont.
// Équivalent QuickJS du « jamais allow-same-origin » de l'iframe. Ne JAMAIS
// élargir cette surface sans repenser la posture.
//
// Lot Y — `opts.emit` (booléen) active la primitive de sortie. Ce qui est émis
// est BUFFERISÉ CÔTÉ HOST (jamais accumulé dans le guest : la mémoire VM est
// bornée par JS_EVAL_MEM_BYTES et déjà partagée avec le texte d'entrée — y
// accumuler la sortie recréerait exactement le plafond que cette feature existe
// pour lever), puis retourné TEL QUEL à l'appelant dans `emitted`. Cette
// fonction NE TOUCHE PAS au stockage : c'est le handler js__eval qui décide
// d'écrire, en un seul _appendBlock. Séparation voulue — la VM reste de la
// plomberie sans dépendance IDB.
//
// `emitted` est renseigné dans TOUS les cas de retour, succès comme échec :
// cf. la doctrine de flush, côté handler.
async function runInQuickJs(texts, code, opts) {
  const timeoutMs = opts && opts.timeoutMs != null ? opts.timeoutMs : JS_EVAL_TIMEOUT_MS;
  const memBytes = opts && opts.memBytes != null ? opts.memBytes : JS_EVAL_MEM_BYTES;
  const cap = opts && opts.cap != null ? opts.cap : JS_EVAL_OUTPUT_CAP;
  const wantEmit = !!(opts && opts.emit);

  const QuickJS = await ensureQuickJs();   // ui.js — lazy-load, rejet propagé en erreur d'outil
  const ctx = QuickJS.newContext();
  const rt = ctx.runtime;
  let textFn = null;
  let emitFn = null;
  // Buffer LOCAL À L'APPEL (jamais un état de module — deux générations
  // concurrentes peuvent exécuter du js__eval en parallèle, piège 28).
  const buffered = [];
  const emittedSoFar = () => buffered.join('');
  try {
    rt.setMemoryLimit(memBytes);
    const start = Date.now();
    rt.setInterruptHandler(() => Date.now() - start > timeoutMs);

    // UNIQUE pont host→guest d'ENTRÉE : renvoie le contenu textuel décodé de la
    // ressource rangée sous `key`. newString crée un handle host qu'il FAUT
    // disposer (retourné au guest qui en prend copie).
    //
    // Lot L-2 : la signature est ÉLARGIE (un argument `key`), PAS doublée d'un
    // second pont — le compte de ctx.newFunction reste à deux, et un test le
    // vérifie (piège 25). Une clé absente lève une exception CATCHABLE côté guest
    // via le protocole { error: handle } de quickjs-emscripten (`ctx.throwError`
    // n'existe pas en 0.32.0, vérifié en spike sur la version gelée) : le modèle
    // reçoit un vrai throw JS qu'il peut corriger, jamais un undefined silencieux
    // qui produirait un résultat faux d'apparence valide.
    textFn = ctx.newFunction('__miaou_text', keyHandle => {
      const key = ctx.getString(keyHandle);
      if (!Object.prototype.hasOwnProperty.call(texts, key)) {
        return { error: ctx.newError('Clé "' + key + '" absente de input_handles (clés fournies : ' +
          Object.keys(texts).join(', ') + ').') };
      }
      return ctx.newString(texts[key]);
    });
    ctx.setProp(ctx.global, '__miaou_text', textFn);

    // SECOND pont (lot Y), présent seulement sur demande : sortie guest→host.
    // Le chunk est marshalé immédiatement (ctx.getString) et empilé côté host ;
    // rien n'est conservé côté guest. Retourne undefined au guest (ctx.undefined
    // est une valeur constante du contexte, pas un handle à disposer).
    if (wantEmit) {
      emitFn = ctx.newFunction('__miaou_emit', chunkHandle => {
        buffered.push(ctx.getString(chunkHandle));
        return ctx.undefined;
      });
      ctx.setProp(ctx.global, '__miaou_emit', emitFn);
    }

    // Prélude (définit text/lines/jsonLines/parse) puis code modèle : évalués
    // ensemble en mode GLOBAL, la dernière valeur du code est le retour. Le
    // prélude est neutre (déclarations, completion-value undefined), le résultat
    // vient de la completion-value du dernier statement du `code`. PAS d'enveloppe
    // IIFE : dans une fonction, un statement d'expression (`lines().length`) n'est
    // PAS retourné sans `return` explicite — l'IIFE forçait donc undefined et
    // contredisait la doctrine « dernière valeur évaluée ». En mode global d'une
    // VM jetable, isoler les `var` du modèle n'apporte rien (aucun état ne survit).
    const prelude = JS_EVAL_GUEST_PRELUDE + (wantEmit ? JS_EVAL_EMIT_PRELUDE : '');
    const res = ctx.evalCode(prelude + '\n' + code);
    if (res.error) {
      const errObj = ctx.dump(res.error);   // { name, message, stack } — objet, pas string
      res.error.dispose();
      return { ok: false, reason: 'error', message: _jsEvalErrText(errObj), emitted: emittedSoFar() };
    }
    // Marshale le retour ; sérialise en JSON si ce n'est pas déjà une string
    // (un objet/tableau doit sortir en texte lisible, cf. doctrine SORTIE).
    const val = ctx.dump(res.value);
    res.value.dispose();
    const output = typeof val === 'string' ? val : _jsEvalStringify(val);
    const capped = checkOutputCap(output, cap);   // utils.js — REFUS, pas troncature
    if (!capped.ok) return { ok: false, reason: 'cap', len: capped.len, cap: capped.cap, emitted: emittedSoFar() };
    return { ok: true, output, emitted: emittedSoFar() };
  } catch (e) {
    // Interruption (timeout) et OOM se manifestent soit en res.error ci-dessus,
    // soit en throw host selon l'engine — filet ici pour les deux. `emitted` est
    // renseigné ici AUSSI : c'est précisément le cas (timeout après 900 lignes
    // sur 1000) où le travail partiel a le plus de valeur.
    return { ok: false, reason: 'error', message: _jsEvalErrText((e && e.message) || String(e)),
      emitted: emittedSoFar() };
  } finally {
    if (textFn) textFn.dispose();
    if (emitFn) emitFn.dispose();
    ctx.dispose();   // dispose le runtime lié
  }
}

// Sérialisation du retour non-string (objet/tableau/nombre…) en texte. JSON pour
// les structures ; String() pour les scalaires non-JSON-ables (undefined, etc.).
function _jsEvalStringify(val) {
  if (val == null) return String(val);
  try { return JSON.stringify(val); } catch (e) { return String(val); }
}

// Message d'erreur guest normalisé, tronqué (une stack QuickJS peut être longue ;
// le modèle a besoin du message, pas de 40 lignes de trace). Un throw guest
// dumpé par ctx.dump(res.error) est un OBJET { name, message, stack } (pas une
// string) : on en extrait « name: message » — un String() nu donnerait
// « [object Object] », inexploitable pour corriger le code au tour suivant.
function _jsEvalErrText(raw) {
  let s;
  if (raw && typeof raw === 'object') {
    const name = raw.name ? String(raw.name) : 'Error';
    const msg = raw.message != null ? String(raw.message) : '';
    s = msg ? name + ': ' + msg : name;
  } else {
    s = String(raw == null ? 'erreur inconnue' : raw);
  }
  s = s.length > 500 ? s.slice(0, 500) + '…' : s;
  // « invalid redefinition of global identifier » (QuickJS mode global) survient
  // typiquement quand le modèle redéclare une primitive du prélude en const/let
  // (ex. `const lines = lines()`). Le message brut ne nomme NI l'identifiant NI
  // la cause — sans ce hint, les modèles tâtonnent (observé : ~10 tours perdus).
  // On rattache la cause probable et le remède directement au message d'erreur.
  if (/invalid redefinition of global identifier/i.test(s)) {
    s += " — tu as probablement redéclaré (const/let) une variable portant le nom " +
      "d'une primitive du bac à sable (text, lines, jsonLines, parse). Ces noms sont " +
      "réservés : renomme ta variable (ex. `const rows = lines();`).";
  }
  return s;
}

// Résolution polymorphe d'une ref d'inflation (lot Cbis, généralisation §4) :
// att-N (conversation-scopé, cache par attId) OU file-<id> (Space-scopé, cache
// unifié par id de record — herméticité : un fichier d'un autre Space n'est
// PAS résolu, comme s'il n'existait pas localement). Retourne null si la ref
// ne correspond à aucune forme reconnue ou si le record est introuvable/hors
// scope. Le record lui-même vient de resolveHandleRecord (source unique, lot L) ;
// cette fonction n'ajoute QUE le descripteur push-MCP (sessionId + tables d'état
// poussé/non-poussé), spécifique au wire docs et distinct par famille de ref
// (les deux tables _attachmentPushState / _filePushState restent séparées).
function _resolveInflationRef(ref, ctx) {
  const c = toolCtx(ctx);
  const record = resolveHandleRecord(ref, c);
  if (!record) return null;
  const activeId = c.convId;
  const family = classifyHandleRef(ref);
  if (family === 'att') {
    return {
      record, sessionId: activeId,
      isPushed: () => isAttachmentPushed(activeId, ref),
      markPushed: () => markAttachmentPushed(activeId, ref),
    };
  }
  if (family === 'file') {
    // session_id reste la conversation courante (le serveur mcp_docs ne connaît
    // que des sessions de conversation) : un fichier d'espace lu depuis une
    // conversation est poussé dans LA session de CETTE conversation — pas de
    // partage de session inter-conversation pour un fichier (dette assumée,
    // le brief H ne le promet pas).
    const recordId = parseLibraryRef(ref);
    const spaceId = c.spaceId;
    return {
      record, sessionId: activeId,
      isPushed: () => isFilePushed(spaceId, recordId),
      markPushed: () => markFilePushed(spaceId, recordId),
    };
  }
  // family === 'resource' (resolveHandleRecord a déjà écarté null/inconnu)
  return {
    record, sessionId: activeId,
    isPushed: () => isResourcePushed(activeId, ref),
    markPushed: () => markResourcePushed(activeId, ref),
  };
}

// Point d'accroche du hook d'inflation : juste avant callRemoteTool. Si l'outil ciblé déclare le
// contrat d'inflation ET que args.ref référence un att-N ou un file-<id> connu
// (lot Cbis, §4 — généralisation, PAS de duplication du hook), injecte SUR LE
// WIRE UNIQUEMENT — les `args` déjà capturés par l'appelant (callTool) pour la
// réinjection cross-turn via onEnrichLastAck restent les args ORIGINAUX, non
// inflés (contexte modèle intact, cf. brief) :
// - session_id (= conversation id courante, quelle que soit la forme de ref)
//   sur CHAQUE appel : le serveur docs en a besoin pour localiser son
//   répertoire de session, et le modèle ne connaît pas l'id de la conversation
//   courante — il ne peut pas le fournir lui-même ;
// - content_b64 seulement au premier appel pour cette ref (table d'état
//   adaptée à la forme de ref, cf. _resolveInflationRef).
// Sur erreur REF_UNKNOWN (contenu pas encore matérialisé côté serveur malgré
// notre état "pushed" — ex. session serveur TTL-expirée), UN seul rejeu avec le
// contenu inliné, puis on marque poussé si ce rejeu réussit.
async function callDocsInflatedRemoteTool(server, toolName, args, intent, ctx) {
  const ref = args && typeof args.ref === 'string' ? args.ref : null;
  const capable = ref && toolDeclaresAttachmentInflation(server, toolName);
  if (!capable) return callRemoteTool(server, toolName, args, intent, null, ctx);

  const resolved = _resolveInflationRef(ref, ctx);
  if (!resolved) return callRemoteTool(server, toolName, args, intent, null, ctx);   // ref inconnue/hors scope localement, laisser le serveur répondre

  const { record, sessionId, isPushed, markPushed } = resolved;
  const alreadyPushed = isPushed();
  const wireArgs = Object.assign({}, args);
  if (sessionId != null) wireArgs.session_id = sessionId;
  if (!alreadyPushed) wireArgs.content_b64 = arrayBufferToBase64(record.data);
  const result = await callRemoteTool(server, toolName, wireArgs, intent, null, ctx);
  if (!alreadyPushed && !result.isError) { markPushed(); return result; }
  if (alreadyPushed && result.isError && _isRefUnknownError(result)) {
    // Rejeu unique avec contenu inliné (discipline "un seul rejeu", cf.
    // mcpRpc/staleSession). result.ackEntry réutilisé : une seule ligne d'ack
    // pour l'échange complet, l'erreur transitoire s'efface si le rejeu réussit.
    const retryArgs = Object.assign({}, wireArgs, { content_b64: arrayBufferToBase64(record.data) });
    const retryResult = await callRemoteTool(server, toolName, retryArgs, intent, result.ackEntry, ctx);
    if (!retryResult.isError) markPushed();
    return retryResult;
  }
  return result;
}

// Lit le code machine porté par callRemoteTool (result.errorCode, depuis
// err.data.code — cf. mcpRpcAttempt/callRemoteTool) plutôt que de chercher une
// sous-chaîne dans le texte d'erreur (fragile, dépendrait de la formulation
// libre du message serveur).
function _isRefUnknownError(result) {
  return !!(result && result.errorCode === REF_UNKNOWN_ERROR_CODE);
}

// Aplatit un résultat MCP en string pour le message role:'tool' renvoyé au modèle.
// Blocs `text` → passés tels quels. Blocs `resource` avec `resource.text` → passés
// tels quels (JSON ou texte structuré renvoyé par le serveur, utile au LLM).
// Blocs non-text sans contenu textuel (image, audio, resource binaire) → MARQUEUR
// NEUTRE (jamais le base64). Ces blocs sont rendus par l'UI ; le marqueur
// évite qu'un résultat image/resource-only laisse un message `tool` vide, ce qui
// pousserait le modèle à simuler/encoder le contenu. Fonction pure, unit-testable.
function flattenToolResult(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content.map(b => {
    if (b.type === 'text') return b.text;
    if (b.type === 'image')    return '[image rendue dans l\'interface]';
    if (b.type === 'resource') return b.resource && b.resource.text != null ? b.resource.text : '[ressource rendue dans l\'interface]';
    if (b.type === 'audio')    return '[audio rendu dans l\'interface]';
    return '[contenu rendu dans l\'interface]';
  }).filter(s => s != null && s !== '').join('\n');
}

// Dérive le tableau OpenAI tools depuis le registre EXPOSÉ (interne préfixé +
// distant). Les noms d'outils internes y sont désormais
// `miaou__*` : V2 rompt délibérément le byte-identical de V1 (le préfixe sert à
// router interne vs distant sans cas particulier).
// Si intentTracing est activé, `miaou_intent` est ajouté au schema de chaque
// outil pour que le modèle décrive son intention.
// Nom sans underscore initial : évite les traitements spéciaux des parsers de
// grammar (Ollama/llama.cpp) qui peuvent interpréter `_xxx` comme un champ privé.
// `allow` (lot X-1) : liste BLANCHE de noms d'outils exposés à CET envoi, ou
// null/undefined pour tout exposer (le cas de toute conversation ordinaire).
// C'est ce paramètre qui restreint le payload d'un agent — les outils non
// délégués ne sont pas « appelables et refusés », ils sont ABSENTS du payload.
// `miaou__ask_confirmation` n'est jamais dans la liste d'un agent
// (agentDelegatableToolNames) : un agent n'a personne à qui poser une question.
//
// `ctx` (lot X-1) : contexte d'exécution pour les descriptions dynamiques
// (agent__spawn annonce le niveau de raisonnement courant, X-h). Optionnel — le
// repli sur l'écran est celui de toolCtx, documenté.
function toolDefinitions(allow, ctx) {
  const intentEnabled = !!loadSettings().intentTracing;
  // Propriété NUE, sans `title` ni `description` : elle est répétée sur CHAQUE
  // outil exposé, donc chaque mot y est payé autant de fois qu'il y a d'outils
  // (≈35 en usage réel — 132 chars × 35 = 4620, 12 % des définitions). Ce
  // qu'elle disait est déjà dit UNE fois par INTENT_DOCTRINE dans le message
  // système, et mieux : consigne, critère (« pas une paraphrase du nom
  // technique »), trois exemples et contrainte de forme. Le `title` ne servait
  // rien ici (pas de formulaire à étiqueter). La doctrine PORTE désormais seule
  // la consigne : la retirer du prompt système sans remettre une description
  // ici laisserait `miaou_intent` sans aucun énoncé nulle part.
  const intentProp = { type: 'string' };
  // Propriété placée EN TÊTE et déclarée dans `required` : sondé le 2026-12-19
  // (contexte réel, 18 conversations par modèle, 9 pour Mistral), GLM 5.3 Flash passe de 54 % à
  // 100 % des appels avec intention, Qwen 3.8 27B de 90 à 98 %, gpt-oss-120b de
  // 94 à 100 % ; Gemma 4 31B et Mistral Medium 3.5 restent à 100 %. Les deux
  // gestes vont ensemble : en tête SANS `required`, Qwen et GLM tombaient sous le
  // témoin (60 et 58 %) ; `required` seul laissait GLM à 82 %. Coût : le nom
  // répété une fois de plus par outil dans `required`, ≈ 2 % des définitions.
  const allowSet = Array.isArray(allow) ? new Set(allow) : null;
  // Les définitions dynamiques (agent__spawn) sont déjà résolues par
  // exposedTools(ctx) — d'où le ctx passé ici. UNE source pour la description
  // et pour le handler (agentDefaultReasoningEffort) : deux formules
  // divergentes seraient le schéma qui promet ce que le code ne fait pas.
  const mcpDefs = exposedTools(ctx)
    .filter(t => !allowSet || allowSet.has(t.name))
    .map(t => {
    const schema = t.inputSchema;
    const required = Array.isArray(schema.required) ? schema.required : [];
    const params = intentEnabled
      ? Object.assign({}, schema, {
          // Premier objet = ordre des clés : miaou_intent d'abord, même si le
          // schéma d'origine le déclarait (sa valeur est alors remplacée).
          properties: Object.assign({ miaou_intent: intentProp }, schema.properties || {}, { miaou_intent: intentProp }),
          required: required.includes('miaou_intent') ? required : required.concat(['miaou_intent']),
        })
      : schema;
    return { type: 'function', function: { name: t.name, description: t.description, parameters: params } };
  });
  return mcpDefs;
}

function intentDoctrinePrompt() {
  return loadSettings().intentTracing ? INTENT_DOCTRINE : '';
}

// Doctrine de déclenchement des skills (stage 2). Injectée seulement si AU
// MOINS une skill autotrigger existe (≈ getAutotriggerSkillsMeta non vide) —
// inutile de payer des tokens de doctrine pour une fonctionnalité sans skill
// éligible à l'utiliser. miaou__skills__read est dans TOOLS inconditionnellement
// (stage 1), donc gater sur sa présence serait toujours vrai (TOOLS est une const
// build-time non vide) ; on gate ici sur le contenu réel du cache skills à la
// place. PAS de confirmation ask_confirmation après skills__read (ex-réglage
// confirmSkillAutoUse, retiré) : lire une skill n'a pas d'effet de bord, seul
// agir dessus en a un, et l'utilisateur voit l'appel d'outil dans l'ack. Le
// réglage avait été retiré pour une autre raison, tombée depuis (AZ-0) : la
// question arrêtait alors la génération et jetait le contenu lu avec le tour.
//
// Même condition que <miaou_skills_context>, skills MCP approuvées comprises :
// le bloc peut n'en lister que des MCP. La base nomme alors leur forme de
// lecture, sans quoi « avec son slug » renverrait le modèle chercher un slug
// qu'elles n'ont pas.
//
// `servedSkills` optionnel : la liste MCP DÉJÀ FILTRÉE par la sélection du
// sélecteur (systemMessageParts la calcule une fois et la passe ici et à
// buildSkillsContextBlock, pour que les deux lisent le même état). Sans
// argument, lecture directe — et le drapeau MCP retombe alors à faux quand la
// simple coupure d'une carte retire la dernière skill servie.
function skillDoctrinePrompt(servedSkills) {
  const served = (servedSkills || approvedMcpSkillsForContext()).length > 0;
  if (!getAutotriggerSkillsMeta().length && !served) return '';
  return (served ? SKILL_DOCTRINE_BASE_MCP : SKILL_DOCTRINE_BASE) + SKILL_DOCTRINE_CONFIRM_OFF + SKILL_DOCTRINE_TAIL;
}

// ── Astuce d'accueil (encart sous l'écran d'accueil) ──────────────────────
// Pioche une section de l'aide, en extrait un passage contigu, et demande au
// modèle d'en tirer une ou deux phrases affichables. Le tirage se fait sur
// helpContentResolved() (jetons {{…}} déjà substitués), jamais sur HELP_CONTENT
// brut : un extrait citant `{{TOPIC_LIST}}` ferait écrire au modèle une phrase
// sur un jeton de gabarit.
const DID_YOU_KNOW_MAX_CHARS = 1200;

// « tutoiement » seul est ambigu et a été lu à l'envers par un modèle, qui a
// produit « Tutoie MIAOU pour… » : l'encart s'adresse à l'utilisateur, c'est
// MIAOU qui tutoie, jamais l'inverse. Le sens de l'adresse est donc explicite.
// La consigne de sortie est en tête ET en queue : un modèle qui raisonne en
// clair dans `content` (pas de canal reasoning séparé) rend sinon son
// cheminement, son décompte de caractères et ses variantes dans le même flot.
const DID_YOU_KNOW_PROMPT =
  "Tu écris une astuce pour l'encart d'accueil de MIAOU, " +
  "un client de chat web. On te donne un extrait de la documentation " +
  "utilisateur. Choisis-y UNE capacité concrète et écris une ou deux phrases " +
  "courtes qui la font découvrir à quelqu'un qui ne la connaît pas.\n" +
  "L'astuce s'adresse à l'utilisateur de MIAOU et lui parle à la deuxième " +
  "personne du singulier (« tu peux… », « ton historique ») : c'est MIAOU qui " +
  "le tutoie, jamais lui qui tutoierait MIAOU.\n" +
  "Forme imposée : l'astuce ÉNONCE une capacité, elle ne donne pas d'ordre. " +
  "Commence par « Tu peux… », « MIAOU te permet de… » ou « Le modèle peut… » " +
  "(ou une tournure équivalente à l'indicatif). Jamais d'impératif : pas " +
  "« Exporte tout en zip », mais « Tu peux exporter tout MIAOU en un fichier " +
  "zip ». L'utilisateur découvre ce qui existe, on ne lui demande pas de le " +
  "faire.\n" +
  "Le choix de l'amorce n'est pas libre : il suit le sujet de l'extrait. Si " +
  "l'extrait dit que le MODÈLE fait quelque chose de sa propre initiative " +
  "(« le modèle peut ranger », « il va chercher »), l'astuce dit « Le modèle " +
  "peut… » — surtout pas « Tu peux… », qui attribuerait à l'utilisateur une " +
  "capacité qui n'est pas la sienne. Réserve « Tu peux… » à ce que " +
  "l'utilisateur fait lui-même. Ne transpose jamais une capacité d'un sujet " +
  "à l'autre pour rentrer dans une tournure.\n" +
  "Contraintes : 200 caractères maximum, ton posé, pas de préambule " +
  "annonçant l'astuce (« Le savais-tu ? », « Astuce : » — l'encart porte " +
  "déjà sa propre introduction), pas de Markdown, pas de guillemets " +
  "englobants.\n" +
  "L'astuce se lit SEULE, hors de tout contexte : elle est affichée sans " +
  "l'extrait. Chaque « cette base », « ce panneau », « ce bouton », « il » " +
  "doit donc être remplacé par ce qu'il désigne, ou la phrase reformulée " +
  "sans lui. Un mot que l'extrait définissait mais que l'astuce ne reprend " +
  "pas ne veut plus rien dire pour le lecteur.\n" +
  "Le message donne d'abord le SUJET dont l'extrait est tiré, puis l'extrait. " +
  "Ce sujet est souvent ce que l'extrait laisse implicite parce qu'il n'en " +
  "parle que sous forme de « ton fil », « ces fichiers », « le panneau » : " +
  "nomme-le dans l'astuce quand elle serait sinon ambiguë (« ton fil » seul " +
  "ne dit pas qu'il s'agit d'une conversation d'agent). Le sujet n'est pas " +
  "l'astuce : ne le recopie pas tel quel en préambule.\n" +
  "Annonce ce que MIAOU permet AUJOURD'HUI, jamais son histoire ni ses " +
  "évolutions : pas de « désormais », « autrefois », « ne fait plus », pas de " +
  "migration ni de changement passé. Qui lit l'encart découvre l'appli, il " +
  "n'a pas connu l'état antérieur. Si le passage tiré ne raconte qu'une " +
  "évolution, réponds PASS.\n" +
  "Une astuce annonce une CAPACITÉ — quelque chose que l'utilisateur ou le " +
  "modèle peut faire. Une garantie (« tes données ne quittent pas ton " +
  "navigateur »), un principe de fonctionnement, une mise en garde ou un " +
  "renvoi vers un autre sujet n'en sont pas : il n'y a rien à y découvrir " +
  "ni à y faire. Si le passage tiré n'énonce que cela, réponds PASS.\n" +
  "Si l'extrait ne contient rien d'intéressant à annoncer, réponds " +
  "exactement : PASS\n" +
  "Ta réponse entière est l'astuce elle-même, et rien d'autre : pas de " +
  "raisonnement, pas de préambule, pas de décompte de caractères, pas de " +
  "variante alternative, pas de commentaire sur l'extrait ou sur ces " +
  "consignes. Une seule proposition, deux phrases au maximum.";

// Retient la première phrase utile et jette le bavardage qui suit. Un modèle
// sans canal de raisonnement séparé rend son cheminement dans `content` : on a
// observé l'astuce correcte en tête, puis « Note : je dois respecter… », un
// décompte de caractères et une variante — d'où la coupe au premier saut de
// ligne (le bavardage arrive en bloc détaché), puis le rejet des amorces
// méta connues si l'une ouvre malgré tout la réponse.
const DID_YOU_KNOW_CHATTER_RE = /^(note|remarque|explication|justification|analyse|comptons|décompte|réflexion|voici|proposition|réponse)\b[\s:,-]/i;

function cleanDidYouKnowTip(raw) {
  let t = String(raw == null ? '' : raw).trim();
  // Bloc détaché après l'astuce : tout ce qui suit une ligne vide part.
  t = t.split(/\n\s*\n/)[0].trim();
  // Puis ligne à ligne : on garde les premières lignes tant qu'elles ne sont
  // pas une amorce méta (une astuce sur deux lignes reste possible).
  const kept = [];
  for (const line of t.split('\n')) {
    if (DID_YOU_KNOW_CHATTER_RE.test(line.trim())) break;
    kept.push(line.trim());
  }
  t = kept.join(' ').trim();
  t = t.replace(/[*_`~]+/g, '');                       // marqueurs Markdown, pas leur contenu
  t = t.replace(/^["'«»\s]+|["'«»\s]+$/g, '').trim();  // guillemets englobants
  return t;
}

// Découpe une section en blocs. Un bloc est un paragraphe (séparé par une ligne
// vide) OU un item de liste — help.md énumère ses capacités en listes `- **X** :`
// sans ligne vide entre les items, si bien qu'un split sur ligne vide seule rend
// la liste entière comme UN bloc : la section `interface` donnait deux blocs,
// une phrase d'intro de 46 caractères et un mur de 6 000. Or l'item de liste est
// justement l'unité « une capacité » que cherche ce générateur. Les lignes de
// continuation indentées d'un item restent avec lui.
function splitHelpBlocks(markdown) {
  const out = [];
  for (const para of String(markdown == null ? '' : markdown).split(/\n\s*\n/)) {
    let cur = null;
    for (const line of para.split('\n')) {
      if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) {
        if (cur != null) out.push(cur);
        cur = line;
      } else if (cur != null) {
        cur += '\n' + line;
      } else {
        cur = line;
      }
    }
    if (cur != null) out.push(cur);
  }
  return out.map(b => b.trim()).filter(b => b.length > 0);
}

// Rend une fenêtre de blocs contigus tirée au hasard et plafonnée à `maxChars`.
// Contiguë et non « un bloc isolé » : dans help.md une phrase seule perd souvent
// son référent (« ce bouton », « les deux modes ») laissé au bloc voisin.
// Pure : `rnd` injecté pour être testable.
function pickHelpExcerpt(markdown, maxChars, rnd) {
  const random = rnd || Math.random;
  const limit = maxChars || DID_YOU_KNOW_MAX_CHARS;
  const paras = splitHelpBlocks(markdown);
  if (!paras.length) return { text: '', from: 0, count: 0, total: 0 };
  let start = Math.floor(random() * paras.length);
  const picked = [];
  let total = 0;
  for (let i = start; i < paras.length; i++) {
    const next = total + (picked.length ? 2 : 0) + paras[i].length;
    if (picked.length && next > limit) break;
    picked.push(paras[i]);
    total = next;
  }
  // Extension VERS L'ARRIÈRE quand la fenêtre reste maigre. Sans elle, un tirage
  // en fin de section rend le dernier bloc seul : la contiguïté vers l'avant
  // n'amortit rien là où il n'y a plus rien devant. C'est le cas qui a produit
  // « Le reste de tes données… », dont le référent était resté dans le bloc
  // précédent, hors extrait. Le seuil est la moitié du plafond : au-delà, la
  // fenêtre porte déjà assez de matière pour se suffire.
  while (start > 0 && total < limit / 2) {
    const prev = paras[start - 1];
    if (total + 2 + prev.length > limit) break;
    picked.unshift(prev);
    total += 2 + prev.length;
    start--;
  }
  return { text: picked.join('\n\n'), from: start, count: picked.length, total: paras.length };
}

// Sections écartées du tirage : `apercu` n'est qu'un sommaire, `genese` un récit
// — ni l'un ni l'autre ne porte de capacité à annoncer.
const DID_YOU_KNOW_EXCLUDED_TOPICS = ['apercu', 'genese'];

function pickHelpTopic(content, rnd) {
  const random = rnd || Math.random;
  const slugs = Object.keys(content || {}).filter(s => DID_YOU_KNOW_EXCLUDED_TOPICS.indexOf(s) === -1);
  if (!slugs.length) return null;
  return slugs[Math.floor(random() * slugs.length)];
}

// Compose le message user : le SUJET d'abord, puis l'extrait. Sans le sujet, un
// extrait qui ne parle que de « ton fil » ou « ces fichiers » produit une astuce
// ambiguë — le modèle voit l'extrait dans une section titrée, le lecteur de
// l'encart n'a que la phrase. Le libellé lisible (HELP_LABELS) plutôt que le
// slug : « agents » dit moins que « agents : sous-conversations lancées par le
// modèle », et c'est le libellé qui porte la désambiguïsation.
function formatDidYouKnowInput(topic, excerpt, labels) {
  const table = labels || (typeof HELP_LABELS === 'object' ? HELP_LABELS : {});
  const label = (table && table[topic]) || topic;
  return 'Sujet : ' + label + '\n\nExtrait :\n' + excerpt;
}

// Texte pré-rempli au composer quand on clique l'astuce d'accueil pour la faire
// développer. Pur, et volontairement ici plutôt qu'en ui.js : c'est un texte
// adressé au MODÈLE, voisin de DID_YOU_KNOW_PROMPT qui l'a produite.
//
// Le SLUG est cité et non le libellé lisible : c'est lui qui est la valeur
// attendue par l'enum `topic` de miaou__about. Le libellé, lui, ne désigne rien
// d'appelable — le donner ferait deviner le slug au modèle, quand on l'a sous
// la main. Le backtick le marque comme identifiant plutôt que comme prose.
//
// `tip` est le texte INTÉGRAL de l'astuce, pas celui affiché : le rendu est
// élagué par la fin selon la place disponible (fitWelcomeTipByDroppingLines),
// donc lire le DOM amputerait le prompt des phrases qui n'ont pas tenu, sans
// que rien ne le signale. L'appelant lit _welcomeTipText.
//
// Formulé à l'impératif et en deux temps, l'ordre comptant : lire l'aide AVANT
// d'expliquer. Une astuce est un extrait d'une fenêtre de quelques blocs
// (pickHelpExcerpt) — développer depuis la seule astuce, c'est développer
// depuis moins que ce que le générateur avait lu.
//
// La demande porte sur CE QUE L'ASTUCE DIT et son voisinage immédiat, pas sur
// le sujet entier : le slug situe OÙ lire, il ne définit pas le périmètre de la
// réponse. Une section d'aide couvre bien plus que l'astuce tirée (`interface`
// fait des milliers de caractères), et « développe tout le sujet » ferait
// répondre à côté — un exposé de section quand la question est une capacité.
//
// Le dernier paragraphe fixe QUI est « tu » dans la réponse. Deux textes lus
// par le modèle s'y contredisent : l'aide tutoie l'utilisateur et dit « le
// modèle » pour ce que fait le modèle, les doctrines du message système
// tutoient le MODÈLE. Observé le 2026-09-23 : l'explication recopiait la voix
// des doctrines (« le texte te revient en clair ») et imputait à l'utilisateur
// la fin de ligne de chaque `resource__append`. L'astuce elle-même peut s'être
// trompée de sujet malgré DID_YOU_KNOW_PROMPT (« Tu peux enrichir… » pour une
// capacité du modèle — vu sur un 9B comme sur mistral-medium) : c'est l'aide
// qui tranche, pas l'astuce citée. En italique : la bulle utilisateur rend le
// Markdown (renderUserMd), et la consigne s'y distingue de la demande.
function formatTipFollowUpPrompt(tip, topic) {
  const t = String(tip == null ? '' : tip).trim();
  if (!t) return '';
  const slug = String(topic == null ? '' : topic).trim();
  const where = slug ? 'le sujet `' + slug + '` de l\'aide' : 'le sujet de l\'aide concerné';
  return 'Développe cette astuce : « ' + t + ' »\n\n'
    + 'Retrouve-la dans ' + where + ', lis ce qui l\'entoure, '
    + 'puis explique-moi concrètement ce point-là et ce qui s\'y rattache '
    + 'de près — pas la section entière.\n\n'
    + '*Dans ta réponse, « tu » me désigne, moi l\'utilisateur, et personne '
    + 'd\'autre. Ce que fait le modèle, dis « le modèle » ou « je », jamais '
    + '« tu ». Attribue chaque geste à qui le fait réellement selon l\'aide, '
    + 'même si l\'astuce me prête une capacité qui est celle du modèle.*';
}

// Découpe une astuce en phrases, pour les afficher une par ligne. Coupe après
// . ! ? suivis d'une espace et d'une majuscule : la condition sur la majuscule
// évite de couper « 1.5 Mo », « cf. plus bas » ou une abréviation, là où un
// split sur la seule ponctuation le ferait. Rend toujours au moins une entrée
// (le texte entier) — une astuce sans ponctuation finale reste affichable.
function splitTipSentences(tip) {
  const t = String(tip == null ? '' : tip).trim();
  if (!t) return [];
  return t.split(/(?<=[.!?])\s+(?=[A-ZÀ-ÖØ-Þ])/).map(x => x.trim()).filter(x => x.length > 0);
}

// Rend insécable l'espace qui précède une ponctuation haute française, et
// celle qui suit un chevron ouvrant / précède un chevron fermant. Sans ça le
// repli de ligne laisse le signe seul en début de ligne — vu sur le `:` de la
// tête d'astuce, mais le corps vient du modèle et porte les mêmes signes.
// Insécable FINE (U+202F) pour ; ! ? et les chevrons ; insécable PLEINE
// (U+00A0) pour le deux-points, conformément à l'usage français. Idempotente :
// une espace déjà insécable n'est pas retouchée (la classe source ne vise que
// les espaces ordinaires). Pure.
function hardenFrenchSpacing(s) {
  return String(s == null ? '' : s)
    .replace(/[ \t]+:/g, '\u00a0:')
    .replace(/[ \t]+([;!?])/g, '\u202f$1')
    .replace(/\u00ab[ \t]+/g, '\u00ab\u202f')
    .replace(/[ \t]+\u00bb/g, '\u202f\u00bb');
}

// Tire un couple (sujet, extrait) hors de ceux déjà essayés. `seen` est un Set
// de clefs `topic#from`, pas de sujets : deux fenêtres distinctes d'une même
// section sont deux sources différentes, et exclure le sujet entier après un
// PASS jetterait le reste de la section avec l'extrait fautif. Rend null quand
// l'aide est vide ou quand le tirage retombe sur du déjà-vu (l'appelant décide
// alors d'abandonner plutôt que de boucler à la recherche d'un inédit —
// `DID_YOU_KNOW_MAX_TRIES` borne le nombre d'appels au modèle, pas le nombre de
// tirages). Pure : `rnd` injecté.
function pickDidYouKnowSource(content, seen, rnd) {
  const topic = pickHelpTopic(content, rnd);
  if (!topic || !content || content[topic] == null) return null;
  const excerpt = pickHelpExcerpt(content[topic], DID_YOU_KNOW_MAX_CHARS, rnd);
  if (!excerpt.text) return null;
  const key = topic + '#' + excerpt.from;
  if (seen && seen.has(key)) return null;
  return { topic, key, text: excerpt.text };
}

// Un PASS ne dit rien de l'aide, seulement de l'extrait tiré : c'est un verdict
// sur un tirage, pas sur MIAOU. Un autre passage a donc de bonnes chances de
// porter une capacité annonçable — d'où ces nouvelles tentatives, chacune sur
// un tirage COMPLET (sujet ET fenêtre re-tirés), jamais un second essai sur le
// même extrait. Borne basse assumée : trois appels au modèle au maximum, sur un
// écran que l'utilisateur n'a rien demandé de remplir.
const DID_YOU_KNOW_MAX_TRIES = 3;

// Génère une astuce, ou rend null (réglage éteint, aide indisponible, PASS du
// modèle à chaque tentative, appel en échec). Ne journalise rien et ne lève
// jamais : l'encart est une coquetterie, son échec ne doit pas se voir.
// Volontairement PAS de runBackgroundTask : l'indicateur d'activité annoncerait
// un travail que l'utilisateur n'a pas demandé, sur un écran vierge.
// Un échec RÉSEAU n'est pas rejoué : il ne vient pas de l'extrait, et le
// prochain appel échouerait pareil — seul le PASS relance.
async function generateDidYouKnowTip() {
  if (!loadSettings().didYouKnow) return null;
  const content = helpContentResolved();
  const seen = new Set();
  const target = activeTarget();
  for (let i = 0; i < DID_YOU_KNOW_MAX_TRIES; i++) {
    const src = pickDidYouKnowSource(content, seen);
    if (!src) return null;
    seen.add(src.key);
    let out;
    try {
      out = await silentCompletion([
        { role: 'system', content: DID_YOU_KNOW_PROMPT },
        { role: 'user', content: formatDidYouKnowInput(src.topic, src.text) },
      ], { temperature: 0.8, timeout: 60000, model: target.model, server: target.server, purpose: 'did-you-know' });
    } catch (e) {
      return null;
    }
    const tip = cleanDidYouKnowTip(out);
    if (tip && tip !== 'PASS') return { topic: src.topic, tip };
  }
  return null;
}
