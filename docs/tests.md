# Couverture de tests

Squelettes dans `tests/` exécutés par `tests/runner.py` (QuickJS, stubs
navigateur + framework maison).

## Tests asynchrones — `runAsync`, jamais un `it` async

QuickJS **ne pompe pas sa file de microtâches tout seul** : une promesse laissée
telle quelle reste `pending` pour toujours. Le runner expose donc `__pump`
(pont vers `execute_pending_job`, côté Python — la méthode est invisible du JS),
et le framework en tire deux helpers :

- **`runAsync(promise)`** — déroule la chaîne d'`await` et rend la valeur, ou
  relance le rejet pour qu'un `it` le voie comme n'importe quelle exception.
- **`runAsyncReject(promise)`** — pour un rejet ATTENDU : rend l'erreur au lieu
  de la relancer, sans obliger chaque test d'échec à son propre `try/catch`
  (où un `catch` vide masquerait une promesse qui ne retombe jamais).

**Le helper est explicite à dessein : ne jamais le rendre implicite dans `it`.**
Un `it` qui se contenterait de retourner une promesse rendrait la main sans
avoir rien exécuté, donc **passerait au vert sans rien tester** — défaillance
invisible à la lecture, et la pire qu'un harnais puisse porter. Nommer le
pompage rend l'omission visible : pas de `runAsync`, pas d'asynchrone. Une
promesse qui ne retombe pas échoue franchement (« jamais retombée »), jamais en
silence ; quatre tests de `test-api.js` gardent ce comportement, dont celui du
faux vert.

Ce que ça ouvre reste borné : l'asynchrone n'est plus un obstacle, **IDB et
`fetch` le restent** (le harnais ne les fournit pas). Un chemin async pur, ou
dont les frontières sont stubables, est désormais testable ; un chemin qui lit
la base ne l'est pas davantage qu'avant.

**Premier usage — `runConversation` (boucle d'outils, `test-api.js`).** Deux
propriétés du projet le rendent possible : `messages` est muté EN PLACE, donc
l'appelant garde la référence et peut l'inspecter après coup (ce que font les
trois appelants de production) ; et `streamCompletion`/`callTool` sont des
déclarations `function`, donc des globals réassignables dans le realm partagé —
la contrainte « tout est global » joue ici en faveur du test. **Portée à
respecter** : ces deux frontières étant stubées, seule la BOUCLE est couverte
(ce qu'elle laisse dans `messages`), rien du streaming SSE, du routage d'outil
ni du transport. Élargir le `describe` sans élargir les stubs en ferait une
fixture partielle. Sont couverts : l'invariant « tout `tool_call` a son message
`tool` » (`unservedToolCallIds`), l'ordre assistant → tools, et l'échec de
handler en première comme en dernière position — la variante de position
existe parce qu'un correctif ne traitant que « le dernier appel » passerait
sinon pour bon.

**Complément e2e** : `verify-toolcall-payload-integrity.mjs` couvre l'autre
voie du même 422 (réinjection d'un ack interrompu en vol) en auditant le
payload réellement sorti de `fetch`. La répartition entre les deux n'est pas
un choix de confort : le chemin d'émission d'api.js est **inobservable depuis
le payload** (un handler qui lève ne laisse aucun ack, et le tableau de la
boucle ne repart jamais sur le fil), donc il ne peut être couvert QUE par le
test pur ; la réinjection, elle, se voit sur le fil. Cf. `docs/tools.md`. Le runner exécute d'abord quelques **tests
unitaires Python de build.py** (`run_build_unit_tests` : strip des commentaires
JS/CSS/HTML — strings, templates, regex, commentaire non terminé ;
`parse_help_sections` — nominal, ordre, fence, slug dupliqué, fichier sans
section ; `parse_system_skill_file`/`load_system_skills` — cartouche nominal,
description absente, cartouche/`name`/corps manquant → `ValueError`, lecture
réelle de `src/system-skills/*.md`, dossier absent → `{}` via un `SRC` de test
temporaire), comptés dans le même total. S'y ajoutent les **contrôles
source-à-source** (QuickJS n'a ni système de fichiers ni IndexedDB) :
`run_docs_index_check` (tout `docs/*.md` figure dans l'index de `CLAUDE.md`,
et chaque entrée y tient sous le plafond `ENTRY_MAX_LINES`, dans l'ordre des
noms de doc),
`run_help_enumerations_check` (les énumérations de formats de `src/help.md`
citent tous les lecteurs de `DOC_READERS`, et chacun y est nommé — angle mort
payé **six fois**, cf. la question `help.md` de `CLAUDE.md` : le paragraphe de
la nouvelle capacité est écrit, et c'est une phrase ailleurs dans le fichier,
que le diff du lot ne montre pas, qui devient fausse ; l'unité d'analyse est le
**paragraphe**, pas la ligne, parce que `help.md` est reflué) et
`run_idb_schema_check` (les deux points d'ouverture de la base `miaou` —
`openConvDB`/`openResourceDB` — demandent la même version via
`MIAOU_DB_VERSION` et portent des `onupgradeneeded` identiques ; la divergence
laissée par U-1 a rendu muets skills système, bibliothèque d'espace et pièces
jointes, chaque appelant avalant le `VersionError` en `console.warn`) et
`run_help_placeholders_check` (les jetons `{{NOM}}` de `src/help.md` sont tous
connus de `helpPlaceholderValues`, et aucune entrée de cette table n'est
inemployée — la table JS est lue dans la source, jamais recopiée ici, sans quoi
le contrôle serait lui-même une énumération fermée à maintenir). Seules les **fonctions pures** sont
couvertes
(pas de `fetch` dans QuickJS) : tokenisation/scoring, les trois états de l'index
de résumés, le registre d'outils, parsing SSE/résumés, **horodatages**
(`formatMessageTime`, `formatFullDateFr`, `formatDateRelative`), **agrégation MCP**
(`parseToolName`, `groupByNamespace`, `validateMcpServerName`,
`filterMcpTools`, routage `callTool` interne/erreur, CRUD `miaou-mcp-servers`
— y compris `normalizeMcpServer` défauts/coercition, `getMcpServer`/`deleteMcpServer`
par `name`), **serveurs API** (`miaou-api-servers` : `migrateApiServersIfNeeded`
one-shot gardé sur la présence de clé, CRUD `upsertApiServer`/`deleteApiServer`/
`getApiServer`, `activeApiServer` avec repli sur le premier serveur si l'id actif
est périmé, `activeApiConfig` avec filet `loadSettings().model`), **`hasSubstance`**
(piège 5 — seuil `trim().length >= 8`, comptage user/assistant distinct, garde
`Array.isArray`) et `backfillCandidates`,
**ressources** (`humanSize` et `modelSize` — dont une assertion conjointe que
les deux restent distincts, l'interface en français et les descripteurs modèle
en anglais figé —, `formatResourceDescriptor`,
`generateResourceId`, `arrayBufferToBase64`/`base64ToArrayBuffer`,
`utf8Encode`/`utf8Decode`, `extractResultParts`, `assembleToolResultForModel`),
**pièces jointes — envoi et persistance (brief A lot 2)** :
`formatAttachmentDescriptor` (format exact byte-stable, dérivé uniquement des
champs figés), `formatTextAttachmentBlock` (en-tête + fence, texte vide),
`buildAttachedMessageContent` (texte seul → string, image → tableau de content
parts avec une part par image, composition texte+image), `prefixTextInContentParts`
(insertion dans la première part texte, création si absente, non-mutation),
`collapseAttachedMessageContent` (réécriture parts→descripteur : idempotence
sur une string déjà réécrite, une ligne par image dans l'ordre des
attachments, attachments non-image ignorés, parts texte multiples concaténées),
`messageTextForSummary` (durcissement generateTitle/generateSummary :
`displayText` prioritaire, extraction des parts texte d'un tableau de content
parts sans jamais produire `[object Object]`), `expandThread` (passthrough
inchangé d'un `content` en tableau de parts), et le **cache session de rejet
vision** (`isVisionRejected`/`markVisionRejected`, clé composite endpoint+modèle
— indépendance par modèle sur un même endpoint), `messagesHaveImageParts`,
`degradeVisionMessages` (collapse content-parts→string, non-mutation),
`injectVisionDegradedNote` (insertion dans un `<miaou_context>` existant,
préfixe simple sinon, ciblage du dernier message user, system message intact).
Le rejeu réseau (400 → retry sans images) et la construction du contenu depuis
le cache session IDB (`buildOutgoingContentForAttachments`, main.js) restent
manuels (pas de `fetch`/IDB sous QuickJS) — cf. `docs/manual-tests.md`.
**Pièces jointes — rappel et hook d'inflation (brief A lots 3-4)** :
`ATTACHMENT_DOCTRINE` (présence dans `ROOT_SYSTEM_PROMPT`), `recall_attachment`
(chemins d'erreur synchrones : ref manquant, ref inconnu du cache session — le
round-trip complet image/texte/binaire reste manuel, IDB non disponible sous
QuickJS), et le hook d'inflation : `toolDeclaresAttachmentInflation` (capability via
`ref`+`content_b64` déclarés dans l'`inputSchema` distant, sans nom de serveur
en dur), `ATTACHMENT_REF_RE`, la table d'état poussé/non-poussé
(`isAttachmentPushed`/`markAttachmentPushed`/`clearAttachmentPushState`, scopée
par conversation), `_isRefUnknownError` (code machine `errorCode`, jamais une
sous-chaîne du texte libre). `callDocsInflatedRemoteTool` lui-même (le
round-trip réseau complet + le rejeu `REF_UNKNOWN`) reste manuel — nécessite un
serveur `mcp_docs` réel, cf. `docs/manual-tests.md` (test 57) ; le stub `fetch`
du runner QuickJS (`tests/runner.py`) ne résout ni ne rejette jamais, un test
qui l'exercerait resterait bloqué silencieusement.
**Refus d'autorisation MCP (campagne AB)** : `authorizationUrlOrigin` (schémas
acceptés/refusés, loopback littéral, userinfo, caractères de contrôle, port non
numérique, normalisation de casse), `ackAuthorizationTarget` (les deux champs
requis, autre code machine, URL irrecevable, lecture par égalité et non par
sous-chaîne du message, et les **deux formes** d'URL — relative composée,
absolue gardée comme avant, serveur non résoluble),
`unauthorizedUpstreamsFromList` (extraction défensive : clé absente, `_meta`
mal formé, entrée sans nom écartée, entrée sans chemin conservée),
`composeAuthorizationUrl` (garde de **composition** : chemin non enraciné,
protocol-relative, porteur de schéma), `mcpStatusPill` (les quatre états, dont
le `pending` qui n'est ni succès ni panne) et `resolveAuthorizationPending`
(apparition, pluriel, comptage par **serveur** et non par upstream), `applyAuthorizationRefusal`/`clearAuthorizationRefusal`
(pose et retrait des trois champs **ensemble** — l'invariant qui empêche un lien
périmé de subsister sur un ack redevenu vert au rejeu), la traversée de
`ACK_COPY_FIELDS`, le texte modèle (`formatAuthorizationRefusalForModel` : qui
agit, lien déjà affiché, échec temporaire, URL non répétée) et l'absence des
**deux** exports — ce dernier avec le cas témoin qui vérifie que l'ack *est*
rendu, sans quoi les assertions négatives passeraient sur un export vide. Le
round-trip, le rendu du lien, la survie au rechargement et la génération
détachée relèvent du Playwright : `verify-authorization-required.mjs`
(62 contrôles, MCP stubé au niveau de `mcpRpc` — pas de proxy à lancer), qui
couvre aussi la matrice complète de la garde d'URL sur le chemin réel et le
rejeu effaçant les marqueurs sur la **même** entrée d'ack (un appel neuf qui
réussit ne teste pas cet invariant : il n'a rien à nettoyer).

Le **signalement avant l'échec** (AB-5) a son propre script,
`verify-authorization-pending.mjs` (28 contrôles, même montage stubé) : le
`_meta` qui traverse `connectMcpServer` sans dégrader le serveur, la pastille et
la carte peintes, l'URL composée — y compris derrière un hôte non-loopback, le
seul cas où une composition fautive serait visible —, le retour de focus qui
efface l'état, le témoin d'un serveur sain, et quatre `_meta` malformés qui ne
doivent jamais faire basculer la connexion en erreur. Deux pièges de montage y
sont documentés, tous deux payés : attendre `.boot-done` avant toute capture
(l'écran de démarrage recouvre l'application alors que les mesures DOM sont
déjà justes — trois captures vides et un clip accusé à tort), et un stub qui
**discrimine par serveur**, faute de quoi le témoin sain est un second serveur
dégradé et prouve l'inverse de ce qu'il annonce.

Restent hors de portée depuis MIAOU, cf. `docs/manual-tests.md` : le callback OAuth réel et la
distinction d'un 403 de scope, qui vit dans `mcp_proxy`.
**ressources — cache session** (`getCachedRecordByAttId` : match exact attId+conversationId,
conversationId omis, conversationId différent, attId absent ; `getCachedLibraryEntriesBySpace` :
filtre `kind==='library'` et `spaceId`, spaceId sans fichier), **doctrines conditionnelles**
`intentDoctrinePrompt` (gate `TOOLS.length && settings.intentTracing`, défaut `true`) et
les **blocs de contexte dynamique** (main.js : `buildSummaryBlock` — vide/1+ match avec
id/titre/résumé —, `buildProfileMemoriesBlock`/`buildSpaceMemoriesBlock` — profil + Space actif, absent hors
scope ; la vue figée par conversation est dans `tests/test-memory.js` — et `buildSkillsContextBlock` — vide sans autotrigger, listing sinon ; `contextBlockParts`/
`buildContextBlock` ne sont PAS testés directement, `Intl.DateTimeFormat` n'étant pas
stubé sous QuickJS),
**skills** (`validateSkillSlug`, `findSlashTriggers`, `bakeSkillMessage`, sync du
cache mémoire `setSkillsCache`/`upsertSkillCache`/`removeSkillCache`/
`listEnabledSkills`/`matchSkillCompletions`, `skills__list` activés-seulement,
chemins d'erreur synchrones de `skills__read`, arithmétique d'index de
`moveSkillAcSelection` — entrée par ↑ sans sélection = dernière option, wraps,
garde liste vide —, projection `autotrigger` de
`_skillMeta`, `getAutotriggerSkillsMeta` (filtrage enabled+autotrigger, cas liste
vide), `skillDoctrinePrompt` conditionnel sur skills autotrigger, jamais de
confirmation), **export Markdown des
traces d'outils** (`formatToolAcksMd` : singulier/pluriel, `intent` présent/absent,
erreur, troncature args/résultat/nom de ressource, `resource_presented` sans
data embarquée, ack sans `args`), **`conv__list`** (filtre `query` via
`tokenize`/`scoreSummary` cumulable avec `since`, exclusion de la conversation
courante via `currentConvId`, capture de `miaou_intent` sur un outil interne y
compris via un handler async), **acks — label avec intent** (`ackLabel`
`conversation_list` et `skill_list` : préfixe `"<intent> : "` si présent — c'est
le texte brut de secours ; le rendu DOM à deux niveaux effectivement affiché
par `renderLabel`/`renderIntentTwoLevel`, avec chevron et détail replié, n'est
pas couvert ici, faute de DOM riche dans QuickJS — vérification manuelle),
**`conv_ref`**
(`parseConvRefs` : marqueur avec/sans titre, titre contenant `:`, plusieurs
marqueurs ; `resolveConvRefs` : lien avec titre fourni, lookup storage si titre
absent, lien conservé avec titre sur une entrée tombstone (conversation
existante), texte barré `~~...(supprimée)~~` si `loadConversation` échoue —
avec titre du marqueur, avec titre orphelin en résumé, ou repli sur l'ID si
aucun titre connu —, encodage URL de l'id ; le lien est du HTML inline porteur
d'infobulle depuis le lot AI), les **références de fichier et de source**
(lot AI : `resolveFileRefMarkers` — trois familles, libellé explicite, repli
sur le nom puis le handle, caractères Markdown en entités, HTML échappé,
`asPlainText` ; forme lien Markdown ramenée au marqueur,
`normalizeRefLinkForms` ; regex `web_ref` contre `javascript:`, `data:`, espace et
parenthèses ; `neutralizeRefMarkers` trois modes × trois marqueurs, et sa
portée dans `projectThreadForRecap` — assistant seulement ; `maskOpenRefMarker` ;
`fileRefRecordInScope` ; `REFS_DOCTRINE` à sa position), l'**ancrage d'infobulle
par ligne** (`tipAnchorRect`), et la **recherche plein texte de la
sidebar** (`searchConversations` : titre en substring, résumé via
`tokenize`/`scoreSummary`, tombstone ignoré, et — depuis U-3 — appartenance à
l'ensemble `contentHits` fourni par l'appelant, ainsi que le comportement quand
il est omis : titre et résumé seulement, jamais le contenu). Le scan de contenu
lui-même est testé sur `convContentMatches` (utils.js, pure) : match message
user, match message assistant, priorité `displayText` sur le `content` baké
d'une slash-skill (un mot présent uniquement dans le corps injecté ne doit pas
matcher), exclusion des entrées ack (dont le `result` peut être volumineux et
hors-sujet), entrées dégénérées (conversation sans messages, requête vide,
`null`), et la valeur du seuil `CONTENT_SCAN_MIN_CHARS`. Le seuil est **appliqué**
par `collectContentSearchHits` (async, IDB) : son câblage relève du Playwright
(`verify-conv-search.mjs`), pas de QuickJS.

Depuis les extraits de recherche, `convContentMatches` n'est que le `!!` de
`convContentMatch`, testée sur les mêmes exclusions plus : extrait du PREMIER
message matché, surlignage de chaque mot de la requête à l'intérieur, et le fait
la syntaxe de termes : ET sur tous les termes (« petits chats » remonte les deux
mots même éloignés, « petits girafes » ne remonte rien) et suites exactes entre
guillemets (`"chien de race"` refuse un texte où les mots sont dispersés, et
marque la suite d'un seul bloc plutôt que d'en surligner le « de » de tête).
`parseSearchTerms` a son propre bloc : guillemets droits et typographiques,
guillemet non refermé, groupes vides, normalisation. Le moteur lui-même est couvert dans `test-utils.js` :
`findMatchRanges` (occurrences multiples, fusion des recouvrements et des
adjacences, entrées dégénérées) et `buildExcerpt` (offsets recalés sur le texte
découpé, drapeaux de bord, rognage des blancs sans désalignement, `windowIndex`,
absence de match → `null`). Les tests existants de `searchHelpContent`, inchangés,
servent de non-régression : elle consomme désormais ce moteur au lieu de porter
sa propre copie. En revanche `applyHighlight`/`searchExcerptEl` (pose des
`<mark>`, ui.js) touchent le DOM et sortent de QuickJS.

Couvert aussi : l'**export/import complet des données** (feature E, format v2
depuis le lot U-4) — `EXPORT_KEYS` (les **7** clés, et l'absence explicite de
`miaou-conversations`/`miaou-summaries`), `buildExportPayload` (structure
`format`/`version`/`exportedAt` avec `version` à 2, les 7 clés localStorage
reprises désérialisées, `miaou-active-api-server` et `miaou-active-space` qui
restent des strings brutes, sections manquantes → défauts vides tableau/objet,
skills/resources **et conversations/résumés** embarqués sous `idb`, messages
conservés intégralement), `validateImportPayload` (payload valide avec compteurs
`conversations`/`summaries`/`memories`/`skills`/`resources`/`servers`/`spaces`,
format inconnu, format absent, version future ou non-numérique, `null`/
`undefined` sans crash, sections `localStorage`/`idb` manquantes → comptées
vides sans erreur, types invalides — ex. un tableau attendu remplacé par un
objet — comptés à 0 sans crash, versions 1 et 2 acceptées).

Les deux helpers purs du lot U-4 portent l'invariant de rétrocompatibilité :
`normalizeLegacySummaryMap` (objet indexé → records, `id` réaffirmé depuis la
clé, entrées non-objet ignorées, tableau/non-objet → `null` distinct du vide, et
le fait que `parseLegacySummaries` **délègue** bien à elle — une seule formule de
conversion pour la migration U-2 et l'import v1) et
`extractImportedConvRecords` (routage v1 depuis `localStorage` / v2 depuis
`idb`, messages intacts, records sans `id` écartés, une section fait autorité
pour sa version dans les deux sens, sections absentes sans crash, aller-retour
`buildExportPayload` → `extract` à l'identique, et la **cohérence entre le
compte affiché par `validateImportPayload` et ce qu'`extract` rendra**).

Le round-trip base64 d'une ressource
(`arrayBufferToBase64`/`base64ToArrayBuffer`) était déjà couvert par la suite
existante, réutilisé tel quel pour l'export. `snapshotLocalStorageForExport`
(main.js) est couvert : les 7 clés JSON valides désérialisées,
`miaou-active-api-server`/`miaou-active-space` conservées en string brute, une
clé au JSON corrompu → `null` sans crash, et le fait qu'un résidu
`miaou-conversations` en localStorage n'est **plus lu**.

La plomberie IDB (`getAllResources`, `clearIdbStore`,
`readAllConversationsFromDB`, `readAllSummariesFromDB`,
`replaceConvRecordsFromImport`) et l'orchestration (`exportAllData`,
`onImportFileSelected`, `applyImportedData` — lecture fichier, `FileReader`,
`location.reload()`) ne sont pas QuickJS-testables : elles relèvent du Playwright
(`verify-conv-export-import.mjs`, 26 contrôles) et de la vérification manuelle
(`docs/manual-tests.md`). C'est là que se joue le vrai risque du palier :
l'export ne se lit pas dans sa forme mais dans son **contenu** (une conversation
froide doit sortir avec ses messages), et l'import d'un fichier v1 **est une
migration**, donc doit être exercé sur une base déjà peuplée — jamais vierge.

Couvert aussi : les **Spaces** (lot C, herméticité) — CRUD du registre
(`upsertSpace`/`getSpace`/`deleteSpaceEntry` no-op sur le default Space/
`getActiveSpaceId`/`setActiveSpaceId`, défaut `DEFAULT_SPACE_ID`),
`migrateSpacesIfNeeded` (création du registre + default Space, backfill
`spaceId`/`scope` manquants, **idempotence** vérifiée par double appel sans
écrasement des valeurs déjà posées), le prédicat d'herméticité
`spaceConvIds` (filtrage par Space, conversation sans `spaceId` traitée comme
default), `listMemoryEntries(scopes?)` (comportement historique sans argument,
filtrage par liste de scopes, tombstones toujours respectées), et
`listAllConversations` qui expose `spaceId` résolu. Mémoire automatique : `tests/test-memory-auto.js` (contrôles des
changements, entrée du modèle à l'octet, signalement) ; `verify-memory-auto.mjs` (serveur factice : annonce, déclencheurs, tout
ce qui bouge pendant l'appel, deux onglets, échecs, interrupteurs, rattrapage). La couche UI (sélecteur de
Space, écran Space, switch avec `resetToEmpty`) et le branchement herméticité
sur `renderConvList`/`searchConversations`/les outils modèle arrivent avec l'herméticité et l'UI du lot C
— non couverts ici.

Couvert aussi : la **résolution multi-serveurs des chemins legacy**
(`modelName` et `backfillMessageModels` lisent `activeApiConfig().model`, jamais
`loadSettings().model` directement — serveur actif prioritaire, filet legacy,
cas « rien de résolu »), et le **cache session de rejet de `reasoning_effort`**
(`markReasoningEffortRejected`/`isReasoningEffortRejected`, clé composite
endpoint+modèle — indépendance par URL et par modèle). Le retry de
`streamCompletion` sans le paramètre après rejet passe par `fetch` : manuel.
Le rejeu sans **température** est, lui, couvert dans les deux chemins
(`test-api.js`, `withBackend` : `fetch` et lecteur de flux factices, corps
envoyés relus un par un).

Le contenu skill lu en IDB (`getSkillContent`/`getSkillRecord`, chemin async)
se vérifie à la main, comme la garde « aucune skill activée » de `resolveSend` —
non pas parce que l'asynchrone serait hors d'atteinte (il ne l'est plus, cf.
`runAsync` ci-dessous), mais parce que ces chemins dépendent d'IDB, que le
harness ne fournit pas. IDB, `internResourcesFromResult`, `loadConversationResources`
et la cascade de blocs non-text (cf. `docs/mcp.md`) se vérifient à la main (tests 28–34 dans
`docs/manual-tests.md`).

Couvert aussi : le **rendu par blocs pendant le streaming** (cf.
`docs/rendering.md`) — `streamBlockKeepCount` (préfixe commun gardé, blocs
seulement ajoutés, signature de liens changée, absence d'état, bloc requalifié
au milieu) et `appendOnlySuffix` (prolongement, identité, réécriture,
raccourcissement, précédent absent). Le DOM se vérifie à la main.

Couvert aussi : le **nom de fichier proposé par le modèle pour un bloc de code**
(`filename=`, cf. `docs/tools.md`) — `parseCodeFenceInfo` (lang seul, lang +
filename séparés par un espace, espaces multiples, filename entre guillemets
avec espace interne, virgule terminale sur le lang nettoyée — ancienne forme
cassée, non-régression —, info string vide ou absente) et
`sanitizeDownloadName` (nom simple inchangé, séparateurs de chemin neutralisés,
traversée de répertoire, suffixe d'extension dérivée du langage si absente,
caractères de contrôle retirés, chaîne vide/`undefined` → chaîne vide). Le
renderer marked custom (`marked.use({ renderer: { code } })`, ui.js) et la
lecture de `data-filename` par `decoratePre` ne sont pas QuickJS-testables (pas
de DOM riche/Prism) : vérification manuelle (`docs/manual-tests.md`).

**Rendu Mermaid et préviz sandboxée (lot E, cf. `docs/rendering.md`)** : seuls
les helpers purs sont couverts — `isMermaidLang` (casse, langues voisines,
vide/`undefined`), `mermaidThemeFor` (`dark` → `dark`, tout le reste →
`default`), `mermaidSourcePinsTheme` (directive ou frontmatter avec `theme`,
`themeVariables` seul et mot `theme` dans un label exclus) et
`mermaidSourceWithTheme` (directive en tête, ou après le frontmatter),
`isPreviewableLang` (html/svg seuls, casse, xml/xhtml exclus) et
`buildPreviewSrcdoc` (html passthrough byte-identique, svg enveloppé dans un
document minimal, contenu vide/null), `diagramImageName` (remplacement
d'extension, nom générique, assainissement via `sanitizeDownloadName`). Le
lazy-load CDN, la passe `renderMermaidUnder`, le toggle, le hook thème,
l'iframe sandbox, la lightbox pan/zoom, le canvas PNG, la passe d'export
`embedExportMermaid` (E4, DOM/async) et les fallbacks
d'erreur sont du territoire manuel (tests 71–88 dans `docs/manual-tests.md`).

**Groupe d'acks (ticker, brief N, cf. `docs/tools.md`)** : le réducteur pur
`ackGroupReduce` (arrivée, franchissement du seuil à 2 acks, héritage
`slotExpanded`, bascule `toggleMode` dans les deux sens mid-stream) et ses
dérivées `ackGroupIsCompact`/`ackGroupCount`/`ackGroupVisibleAck`, ainsi que
`resolveMotionReduced` (les 3 réglages, préférence système injectée en
paramètre) sont couverts QuickJS. Le DOM (ticker `translateY`, agrandissement
vertical `height` à la bascule, badge, reduced-motion appliqué) et le drawer
Apparence sont vérifiés à la main (scénario ajouté dans
`docs/manual-tests.md`).

**Synchro multi-onglets (lot J, cf. `docs/multitab-sync.md`)** : le noyau pur de
`sync.js` est couvert par `tests/test-sync.js` — `makeEnvelope`/`validateEnvelope`
(version, type dans la liste fermée, `tabId` non vide, rejet des formes
invalides), `routeMessage` (présélection d'action par type × conv affichée ou
non, `ignore-self` par `tabId`), `generateTabId` (préfixe, suffixe aléatoire).
`tests/test-main.js` couvre `projectConvMessages` (projection fidèle des
messages persistés vers `currentThread` : user/assistant avec champs affichables,
`displayText` et normalisation `display`→`displayText`, attachments, acks via la
whitelist `ACK_COPY_FIELDS`, ordre et cardinalité 1:1, et l'invariant du fix
piège 24 — la projection reflète la DERNIÈRE réponse présente, base de la
relecture post-await). L'adaptateur impur (`BroadcastChannel`, `initSyncChannel`,
`syncPost`, `syncOnMessage`), le câblage `openConversation` (l'`await` et le jeton
`_openConvSeq`) et tout le comportement inter-onglets réel (soft-lock, readonly,
heartbeat/TTL, rehydratation post-await) ne sont pas QuickJS-testables : script de
non-régression Playwright `verify-multitab-sync.mjs` (deux pages sur un contexte
partagé, `fetch` stubé) et scénarios manuels deux-onglets (`docs/manual-tests.md`).

**`js__eval` — briques pures du sandbox de compute (lot L, cf. `docs/tools.md`)** :
la frontière pure est couverte avant tout câblage VM. `tests/test-utils.js`
couvre `splitLines` (multi-lignes sur `\n`, dernier fragment sans `\n` final
conservé, normalisation CRLF/CR→LF, `\n` final → dernier fragment vide, texte
vide → `['']`, null/undefined) — substrat de la primitive guest `lines()` — et
`checkOutputCap` (sous/à/au-dessus du cap avec borne inclusive, null/undefined →
longueur 0) — garde de refus §3, la logique isolée du marshaling VM.
`tests/test-tools.js` couvre `classifyHandleRef` (positifs `att-N`/`file-<id>`/
`res_<id>` → tag de famille ; rejets vide/`res-x`/`attN`/`file-ABC`/non-string →
null) — le cœur de décision « quelle famille de handle », pur, réutilisant les
trois regex existantes. Impurs, NON QuickJS-testables (vérif runtime L3 via
`verify-js-eval.mjs`) : `resolveHandleRecord` (lit le cache session), le
lazy-load CDN de l'engine, la création VM, l'injection de globals, l'exécution
guest et les guards timeout/mémoire — tout l'embedding QuickJS-WASM chargé en
browser, autre embedding que le `qjs` du runner.

**Écriture incrémentale — lot Y (cf. `docs/tools.md` § « Écriture incrémentale
d'une ressource »)**. Le noyau pur `appendTextToRecord` (`tests/test-resources.js`)
porte tout ce qui peut casser sans IDB : concaténation et `size` recalculé,
**non-mutation** du record d'origine, préservation des autres champs, cumul sur
appends successifs, distinction octets/caractères en UTF-8 multi-octets, refus
sur contenu vide et sur record absent, et la garde de plafond — dont le `cap`
est **injectable** précisément pour que ce refus soit testable sans allouer
64 Mo dans QuickJS (le défaut `MAX_INLINE_BYTES` est vérifié à part, sur un
`data` factice qui ne porte que son `byteLength`, le contrôle de taille ayant
lieu avant tout décodage). Chaque refus est doublé d'un **contrôle de prémisse**
(« sans la garde, ce même append aboutirait ») pour qu'un test ne puisse pas
passer en étant vide. `tests/test-agents.js` rejoue la garde de nature
(`appendRefusalFor`) sur des fichiers délégués à un agent : pièce jointe et
fichier de bibliothèque intacts après `resource__append`, `js__eval` refusé
avant d'exécuter (VM stubée, compteur à 0), et la ressource de session déléguée
toujours prolongée. `tests/test-tools.js` couvre `validateResourceAppendArgs`
(garde de famille sur `att-N`/`file-<id>`, refus du contenu vide, et le cas
inverse — un `\n` seul reste un ajout légitime), la forme des deux outils
(`resource__append` requiert `id`+`content` et n'expose ni `mime` ni `name` ;
`output_handle` est optionnel sur `js__eval`, `readOnlyHint` est `false` sur les
deux), la doctrine (« Trois outils », les trois noms dans `ROOT_SYSTEM_PROMPT`)
et **la surface guest** : le prélude de base ne contient pas `emit`, le prélude
`emit` est séparé et passe par `__miaou_emit` et non `__miaou_text`, et un test
**compte les `ctx.newFunction` de `runInQuickJs`** (deux) — un troisième pont ne
peut pas apparaître en silence. `tests/test-utils.js` couvre le signalement de
l'écriture partielle par `ackIsError` (ack nominal neutre, `ok: false` rouge) et
**pin l'absence de branchement par `kind`** dans ce prédicat. Impurs, couverts
par `verify-resource-append.mjs` (cf. `docs/manual-tests.md`) : l'atterrissage
réel en IDB, l'exécution guest de `emit`, le flush sur échec, l'append d'un agent
sur une ressource déléguée, et la **distinction cap / error** — un refus de cap
laisse l'écriture complète et l'ack neutre, c'est le contrôle qui casserait en
silence si `partial` était déduit de `!r.ok`.

**Agents — `tests/test-agents.js` (lot X-1, cf. `docs/agents.md`)** : le prédicat
de racine et ses cas limites (chaîne vide = racine), `agentChildrenOf`, la
**composition** `spaceConvIds ∘ isRootConversation` — le joint entre deux
fonctions pures étant précisément ce qui n'est jamais testé —, les exclusions de
backfill et d'orphelins, `validateAgentToolList`, les deux bornes d'agents
simultanés **et leur câblage** dans le handler, `shouldStopAgent`, les cinq
statuts terminaux distincts dans le message délivré (dont `exhausted` disant
« PARTIEL », et `stopped` ≠ `aborted`), la trace d'échecs d'outils dérivée via
`ackIsError`, `parentThreadFor` dans ses deux branches, la file dédiée,
`convBadgeState` étendu et l'**équivalence des trois prédicats de badge**, le
défaut de `reasoning_effort` **réellement appliqué** par le handler et pas
seulement annoncé par le schéma, la garde de parenté (agent étranger et agent
inexistant → **message identique**), la restriction de payload par liste blanche,
la cascade de suppression avec abort actif, et le déplacement (exclusion de
présélection, emport des inertes, re-lecture de la garde au commit).

Le lancement **effectif** d'un agent est couvert — conversation créée, thread
initial cadré, Space hérité du `ctx` et non de l'écran, libellé non normalisé :
tester qu'une fonction de borne existe sans tester que le handler l'appelle est
exactement le trou d'orchestration déjà payé
(`project_quickjs_tests_dont_cover_orchestration_scope`). Le harnais a gagné
trois stubs à cette occasion — `insertBefore`, `Intl`, les timers — parce que ces
chemins n'avaient jamais été empruntés par un test.

Non couvrable en QuickJS : le câblage bout-en-bout spawn → exécution → réveil →
badge, objet du verify e2e (non encore écrit).

**Titre disponible tôt — lot AA (cf. `docs/storage.md`, `docs/agents.md`)** :
`conversationSnippet` (`test-utils.js`) sur ses sept cas, dont la **borne exacte
à 60**, la coupe sur frontière de mot, la coupe sèche quand les soixante premiers
caractères ne portent aucun espace (sans quoi un `lastIndexOf` à `-1` rendrait la
chaîne vide sur une URL), et le **non**-nettoyage du Markdown — l'invariant qui
le distingue de `normalizeTitle`, lequel traite une sortie de modèle et non une
saisie. `convLabel` (`test-agents.js`) sur ses cinq retours, avec deux cas qui
sont l'invariant du lot plus que des cas limites : un **titre bat un snippet**
(l'extrait n'est pas effacé quand le titre arrive, c'est l'ORDRE du prédicat qui
le neutralise — inverser deux lignes le ferait réapparaître), et `agentIntent`
rendu **non provisoire** (un libellé définitif, pas une attente : c'est la seule
chose qui empêchera un futur lot d'« harmoniser » les deux cas sans titre).

`TITLE_PROMPT` (`test-api.js`) est comparé en **égalité stricte au littéral
historique recopié en dur dans le test** — le seul endroit du dépôt où recopier
un littéral est correct, parce que le test EST l'oracle attestant que
l'extraction de la racine commune `TITLE_RULES` (partagée avec
`EARLY_TITLE_PROMPT`) n'a rien changé au prompt affûté. L'espace en tête de
`TITLE_RULES` suffirait sinon à faire diverger la chaîne sans que rien n'échoue.

Ce que ces tests **ne** couvrent pas, et qui serait vert en test tout en étant
cassé en usage (`project_quickjs_tests_dont_cover_orchestration_scope`) : la
projection de `snippet` dans `listAllConversations` (correct sur la conversation
chaude, muet sur les lignes froides), le passage obligatoire par
`persistConversationField` (une voie parallèle perd la propagation multi-onglets
sans rien casser en mono-onglet), et l'extinction de `gen.needTitle` **en plus**
de la globale d'écran (n'éteindre que la seconde laisse le niveau 3 retitrer, ce
qui ne se voit qu'en fin d'échange). Les trois sont dans `docs/manual-tests.md`.

**Ouverture de documents — `tests/test-zip.js` et `tests/test-docs.js`
(lots V-1 à V-5, cf. `docs/tools.md`)** : les deux fichiers construisent leurs
fixtures en **tableaux d'octets littéraux** plutôt que de lire des fichiers —
QuickJS n'a pas d'accès disque, et le test doit rester hermétique. Un central
directory zip synthétique et un en-tête `%PDF` suffisent.

`test-zip.js` couvre le chemin zip : `parseZipCentralDirectory` (dont le bit 11
d'encodage de nom, seul discriminant UTF-8/CP437 du format), `isZipSlipPath`,
`sniffZipOfficeKind`, `formatZipListing`, `zipMemberMime`, `zipMemberBaseName`,
`decideZipMemberExtraction` (les cinq refus, pris sur le seul central directory
donc avant toute allocation), les helpers de création de V-2
(`buildZipMemberName`, `validateZipPlan`, `ZIP_EXT_BY_MIME`,
`normalizeArchiveName`), `resolveZipMemberPath` (les quatre branches de nommage
d'un membre, la dedup clefée sur le chemin **complet** — `a/x.md` et `b/x.md`
sont deux membres légitimes —, et la frontière dedup/refus selon que le nom est
hérité du record ou écrit par le modèle) et `sniffBackupFormat` de V-3.

`test-docs.js` (V-4) couvre le pur du chemin « document natif » :
`sniffDocumentKind` (reconnaissance **aux octets** — dont deux cas qui figent
l'invariant : des octets PDF sous un nom `.zip` restent `'pdf'`, un docx nommé
`.zip` reste `'docx'` ; le nom ne décide jamais), `parsePageSelector`
(`'N'`/`'N-M'`, clamp **avec notice**, refus d'une plage hors document, `'page 3'`
refusé **en rappelant la forme attendue**), `formatPdfListing`,
`formatNativeDocKindsLabel` (le libellé dérivé de `DOC_READERS`),
`joinPdfTextItems` (le piège des phrases collées : `hasEOL`, et le repli par
ordonnée dont le seuil suit la hauteur de l'item), `formatPdfRead` (la notice de
page scannée, qui doit dire la cause **sans promettre d'OCR**),
`pdfReadResourceName`, et les quatre helpers de libellé d'ack — dont l'accord de
genre, qui a **effectivement attrapé un bug** (« aucun page »).

`test-docs.js` gagne en **V-5 (étape 1)** le pur du chemin Excel :
`colLetterToIndex`/`colIndexToLetter` (base 26 **bijective** — le décalage de
`AA` ne se voit qu'au-delà de la colonne Z, donc jamais sur une fixture jouet ;
gardé par un aller-retour sur 800 colonnes), `parseA1Range`/`formatA1Range`
(dont une origine qui n'est **pas** A1, le cas du classeur réel, et le refus de
`'FEUILLE1'` — une référence de cellule syntaxiquement valide sans la borne à
trois lettres), `parseSheetSelector` (le `split("!", 1)` du serveur, son repli
sur le nom exact, le rattrapage de casse et son refus quand elle est ambiguë,
et le message qui **nomme les feuilles disponibles**), `restrictSheetRange`
(la garde du format : `A1:Z999` sur une feuille `B2:E31` est **ramené**, pas
déroulé en 999 lignes de vide ; l'intersection vide est un **échec**, pas un
rendu blanc), `formatXlsxListing`, `formatXlsxSheet` (le cap qui ne mord que
sans plage explicite, la troncature qui **se dit** ; il a remplacé
`formatXlsxRead` au lot AC-3, avec `formatSheetCell` et `formatMergeRanges`),
et
`docReadResourceName`/`slugifyResourceSuffix`. Les libellés d'ack gagnent leurs
unités « feuille » (féminin — même piège d'accord qu'en V-4) et la distinction
par **forme du selector** plutôt que par extension.

L'**étape 2** ajoute le pur du chemin Word : `decodeHtmlEntities` (dont le cas
`&amp;lt;`, qui ne doit **pas** se décoder deux fois — sinon un `<` littéral du
document deviendrait une balise), `htmlFragmentToInlineText` (une cellule à
plusieurs `<p>`, cas **majoritaire** sur la fixture réelle, se joint par un
espace : un `\n` casserait la ligne « a | b | c » qui l'entoure),
`htmlTableToText` (`thead`/`tbody` traversés sans distinction, cellule vide
préservée comme colonne vide), `docxHtmlToBlocks` (l'ordre du document, tableaux
compris — c'est le gain sur le serveur ; et le titre **décodé**, sans quoi aucun
selector ne viserait « 3. Gateway `&amp;` styles »), `docxSections` (un `h2` ne
ferme pas un `h1` ; `(préambule)` et `(corps)`), `resolveDocxSection` (les trois
tolérances, dont le préfixe **ambigu rendu au modèle** plutôt que tranché) et
`formatDocxListing`/`formatDocxRead`. Les libellés d'ack gagnent « section »
(féminin) et la déduction du mot depuis `sourceName` — `resourceName` étant, en
`as_resource`, l'extrait `.txt` produit et non le document lu.

L'**étape 3** ajoute le pur du chemin PowerPoint, dont la particularité est que
la part testable y est **plus étroite qu'ailleurs** : QuickJS n'a pas de
`DOMParser`, donc les purs prennent des structures déjà parsées (décision 3) et
tout le parsing XML (`pptxShapeBlocks`, `pptxSlideTitle`) n'est exercé que par le
verify. Ce qui est couvert est ce qui **décide** : `ooxmlRelationshipMap` (l'ordre
des attributs d'un `.rels` n'étant pas garanti, `Id`/`Target` sont cherchés
séparément — et une relation sans `Target` est ignorée, pas rendue à moitié),
`ooxmlResolveTarget` (les `..` relatifs, et le `/` de tête d'un target **absolu au
package**, qui produirait sinon `ppt/ppt/slides/…`), `pptxSlideOrder` — **la
garde critique du format, et l'exception regex assumée de la décision 3** : un
`sldIdLst` réordonné doit primer sur le numéro de fichier, une pièce hors
`sldIdLst` n'est pas de la présentation, un `r:id` non résolu est sauté, et
l'absence de source retombe sur le fallback plutôt que sur rien —,
`pptxNotesTarget` (la liaison par **type de relation**, qui ne confond pas
`notesSlide` avec `notesMaster`), `pptxSlideExcerpt`/`pptxSlideLabel` (le repli
d'extrait borné, coupé sur un mot entier, et le titre **préféré** quand il
existe), `formatPptxListing`/`formatPptxRead` (la numérotation, le marquage des
slides à notes, l'intertitre qui sépare les notes du corps, et le fait qu'une
slide muette **mais porteuse de notes** ne compte pas comme vide) et
`pptxReadResourceName` (`-sN`, pas `-pN`). Les libellés d'ack gagnent « slide »
(féminin) **et la dérivation du mot sur la branche numérique** : elle codait
« Page » en dur, et deux tests figent désormais que le PDF et le PowerPoint
prennent tous deux leur mot dans la même table.

Le **lot V-8** ajoute le pur de ses deux chantiers. Côté sommaire :
`destIsResolvable` et `outlinePageFromIndex`, extraites de `resolveOutlinePage`
(async, donc hors QuickJS) parce que **c'est là que sont les cas limites** — et
ça a payé immédiatement : `Number(null)` valant `0`, un `Math.floor(Number(idx))`
naïf transformait une destination non résoluble en **page 1**, un numéro faux là
où on voulait aucun numéro. Le test l'a attrapé au premier lancement. S'y ajoute
le cas **mixte** de `formatPdfListing` (des entrées numérotées à côté d'une qui
ne l'est pas), qu'aucun test ne couvrait puisque `page` valait toujours `0`.
Côté rendu image : `docsRenderAckHead`/`docsRenderAckLabel` (dont **le test qui
empêche le littéral `'Page '` de revenir** : le mot vient de `DOC_ACK_UNITS`, un
nom hors table retombe sur le défaut avec son accord), `pdfRenderResourceName`,
et `dataUrlBase64Payload` — dont le contrôle décisif est qu'une chaîne sans
préfixe rende une charge **vide** plutôt que la chaîne entière, le préfixe
`data:image/png;base64` contenant des lettres valides en base64 qui décaleraient
tout le flux d'octets. La notice de `formatPdfRead` gagne un test sur son
**issue** (le renvoi vers `docs__render_page`) et un **test négatif** qui garde
le retour de « si tu as la vision » : cette condition, qu'un modèle ne peut pas
évaluer sur lui-même, l'a fait s'abstenir alors qu'il avait la vision (cf.
`docs/documents.md`). S'ajoute enfin `ackImageIsDisplayable`, **prédicat unique
d'affichage d'une image d'ack** partagé par l'écran et l'export : une page rendue
(`origin: 'docs_render'`) est exclue des deux surfaces, tandis qu'une image
rapportée du web (`resource_stored`, `resource_presented`) et le rappel d'une
pièce jointe utilisateur restent affichés — ces **contre-exemples** sont l'essentiel
du test, ils gardent la voie que le changement ne devait pas toucher.
`exportableAckImageKey` garde ses propres tests, qui vérifient qu'il **hérite**
bien de ce prédicat plutôt que d'en réécrire un.

Impurs, NON QuickJS-testables : `ensurePdfJs`/`ensureSheetJs`/`ensureMammoth`
(lazy-load CDN, worker `blob:` pour le premier), l'ouverture pdf.js, SheetJS et
mammoth, **tout le parsing XML du pptx** (`DOMParser`), les quatre
`describe*ForLibrary`, le rendu `page.render()` et la réservation d'`attId`
(`reserveAttIdFor`, V-8), et le routage `DOC_READERS`
dans les handlers — c'est le rôle des `verify-*.mjs`. Rappel du trou structurel : deux
fonctions pures correctes dont la **composition** n'est pas gardée passent les
tests sans que le câblage soit vérifié.

Adapter un squelette est permis si le comportement testé est respecté (un cas l'a
été : `indexOf` vaut 0 pour le premier élément, donc tester la présence avec
`>= 0`, pas `toBeTruthy`). La boucle `tool_calls`, `silentCompletion` et **tout
le chemin MCP distant** (fetch JSON-RPC, SSE réel, AbortController, cascade de blocs non-text) se
vérifient à la main (checklist dans `docs/manual-tests.md`). Le banc d'essai MCP
(`mcp_bench.py`) a été extrait dans le projet `miaou-mcp-servers`.

**Ordre d'assemblage du prompt (`promptOrder`).** Les positions relatives des
entrées du manifeste sont gardées en QuickJS pour les deux ordres, avec une
assertion conjointe qui vérifie qu'ils **diffèrent réellement** et que seule
l'entrée `tool_definitions` se déplace — deux branches identiques passeraient
sinon les deux tests sans rien distinguer. Ce que QuickJS ne peut pas atteindre,
c'est le câblage DOM du réglage (pilule `cfgPillSelect` → input hidden →
`onSaveApiCard` → `localStorage` → `activePromptOrder()` → manifeste) :
`verify-prompt-order.mjs` le parcourt de bout en bout, par le geste réel de clic
sur l'option et non en forçant la valeur du hidden, sur les deux parcours
(édition d'une carte existante, et création via `addApiServerCard`). C'est
précisément le chemin qui a cassé en cours de lot — le champ s'affichait, la
valeur se perdait à l'enregistrement, et aucun test unitaire ne bronchait.

**Fixtures de développement (`.claude/skills/run-miaou/seed-fixtures.js`).**
Jeu de données réaliste — 26 conversations (dont 5 dans un second Space
« Pro »), leurs résumés, 4 souvenirs, 2 skills et les pièces jointes de
`seed-10b` — utilisé par les scripts Playwright pour peupler la page dist avant
vérification. C'était `tests/dev-seed.html` jusqu'au lot U-5 : une page qu'on
ouvrait à la main, dont les verify extrayaient le `<script>` par regex pour
l'évaluer dans la page. L'enveloppe HTML a disparu (Playwright avait remplacé
l'usage manuel) et les fixtures vivent maintenant dans un module ES importé par
les scripts : `seedAll(page)` sème tout, `seedConversations(page)` seulement
l'historique. Chaque fonction résout **après `tx.oncomplete`**, donc l'appelant
enchaîne `page.reload()` sans attente arbitraire.

Deux points à ne pas redécouvrir :

- Conversations et résumés sont écrits en **IndexedDB** depuis le lot U ; le
  module ouvre la base sur sa constante `MIAOU_DB_VERSION`, qui **doit rester
  alignée sur celle de `storage.js`** — un script qui ouvre `miaou` sur un
  littéral périmé bloque l'ouverture (le cas s'est produit).
- Plusieurs verify portent des **assertions chiffrées** sur ces fixtures
  (nombre de conversations en sidebar, comptes d'acks, cartes de skills). Elles
  se périment quand le fixture grandit ou quand une skill système s'ajoute :
  les corriger avec le compte réel, jamais assouplir l'assertion.

Les scripts verify **écrits depuis** construisent leurs propres fixtures en
`page.evaluate` plutôt que de dépendre du module : c'est la pratique cible pour
tout nouveau script, le module reste pour ceux qui en dépendent déjà.

**Serveur factice commun (`.claude/skills/run-miaou/stub-backend.js`).** Tout
verify versionné se lance par `launchIsolated()` et non `chromium.launch()`.
La page testée embarque le `config.jsonc` LOCAL (serveur API de la machine,
serveur MCP seedé au démarrage, délais) : sans isolation, un verify teste la
machine autant que le code. Le rejeu complet du 2026-09-25 l'a montré, avec des
rouges qui changeaient selon que le proxy MCP tournait ou non. Le module pose
dans chaque contexte un serveur API fixture, zéro serveur MCP (sentinelle de
seed posée), une sonde native d'Ollama en 404, et sert modèles et chat pour les
scripts qui ne les stubent pas eux-mêmes. `VERIFY_NET_AUDIT=<fichier>` journalise
toute requête qui sortirait quand même vers la machine. Le mode d'emploi détaillé
est dans le SKILL.md de run-miaou.

**Lecture de skill imposée (`.claude/skills/run-miaou/skill-reads.js`).** Les
outils qui portent `requiresSkill` (`docs__*`, `js__eval`, `agent__spawn`, cf.
`docs/tools.md`) refusent tant que leur skill n'a pas été lue. Un verify qui
appelle ces handlers directement, sans modèle, appelle `assumeSkillsRead(page)`
après le chargement de la page et après chaque `reload` : elle enveloppe
`callInternalTool` pour poser l'ack de lecture juste avant chaque appel gardé et
le retirer au retour. La garde n'est pas le sujet de ces verify ; elle est
couverte par les tests QuickJS. Un stub de modèle qui émet un appel gardé
émet plutôt un `skills__read` en tête du même lot, comme le font les verify
d'agents.

Les verify obsolètes gardés comme archives exécutables vivent dans
`run-miaou/archives/`, hors du parc rejoué.
