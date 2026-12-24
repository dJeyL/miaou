# Outils (`tools.js`), acks, et références de conversation

## Registre d'outils

Les outils internes sont les entrées du tableau `TOOLS` (le lire là-bas pour
la liste) ; leur description au modèle dérive **du registre**
(`toolDefinitions()`) — ne jamais la coder en dur. `ask_confirmation` y est une
entrée ordinaire depuis le lot AZ (exposé `miaou__ask_confirmation`), marquée
`asksUser` (cf. « Question à l'utilisateur dans le tour », plus bas).

**Lecture de l'historique :**
- `conv__get(id, with_contents=false)` — lit l'**index des résumés**
  (`getSummaryEntry`). Introuvable si pas d'entrée ou tombstone. **Herméticité
  des Spaces (brief C, herméticité)** : une conversation d'un autre Space que
  `activeSpaceId` répond le même message « Conversation introuvable ou
  souvenir supprimé. » — pas d'oracle qui distinguerait « hors-Space » de
  « n'existe pas ». Un résumé orphelin (conversation supprimée) vaut default
  Space. Cf. piège n°18, `CLAUDE.md`.
- `conv__list(since?, query?, with_contents=false)` — entrées
  non-tombstone dont `timestamp >= Date.parse(since)`, **exclut toujours la
  conversation courante** (`currentConvId`, global de main.js — accès défensif
  via `typeof … !== 'undefined'` car tools.js est aussi évalué seul par le test
  runner) : « conversations passées » n'inclut pas celle en cours. Filtrée en
  amont par Space actif (même posture d'herméticité que `conv__get`,
  résumé orphelin = default Space). `since` et
  `query` optionnels, filtres cumulables (since puis query). `query` réutilise
  le **même moteur que la recherche sidebar** (`tokenize` + `scoreSummary`,
  utils.js, seuil `score >= 1`) — mots-clés pèsent 2, mots du résumé/titre
  pèsent 1. Une suite entre GUILLEMETS (`"nid de poule"`) doit en revanche se
  retrouver telle quelle : les termes exacts (`parseSearchTerms`, utils.js) sont
  appliqués en filtre **supplémentaire** au scoring, jamais en remplacement —
  `scoreSummary` est un recouvrement pondéré où « exiger une suite » n'a pas de
  sens. Même syntaxe qu'à l'écran, exprès : une syntaxe qui marcherait dans
  l'interface mais pas dans l'outil piégerait le modèle comme l'utilisateur qui
  la lui dicte. Attention, « même moteur » vaut
  pour le SCORING du résumé seulement : la sidebar y ajoute le substring de titre
  et le scan du contenu des messages, que cet outil n'a pas.
  Avec `query`, chaque entrée porte en plus `match` : un court extrait du résumé
  (ou, à défaut, du titre) montrant où la recherche a porté, produit par le
  moteur d'extraits commun à l'interface (`buildExcerpt`, utils.js), ellipses
  incluses et **sans balisage** — l'extrait est du texte, le surlignage est une
  affaire d'écran. Il est INDICATIF : tronqué par construction, et absent quand
  l'entrée a matché par ses seuls `keywords` (rien à montrer dans le résumé),
  ce que la description de l'outil dit au modèle pour qu'il n'en conclue pas
  l'absence du sujet. Sans `query`, aucun champ n'est ajouté : le cas « tout
  lister » ne grossit pas.
  L'extrait ne vient JAMAIS du contenu des messages, contrairement à celui de
  l'interface : le handler est synchrone et le contenu vit en IDB. Le lire ici
  imposerait de passer l'outil en async, ou de se contenter du cache chaud —
  donc de rendre un résultat dépendant de ce que l'utilisateur a ouvert
  récemment. `with_contents` reste la voie pour le contenu.

**Écriture de souvenirs (sur demande explicite de l'utilisateur) :**
- `memory__create(content, scope)`, `memory__update(id, scope, content)`, `memory__delete(id,
  scope)`. `scope` est requis, `'space'` ou `'profile'`.
- `'space'` : écrit aussitôt, dans l'Espace de la génération. `memory__delete` écarte
  (`suppressed: true`), rétablissable.
- `'profile'` : le profil n'est jamais écrit par le modèle, une **proposition** attend l'accord de
  l'utilisateur. Le résultat dit ce qui est fait et ce qui attend.
- Id hors portée : « Souvenir introuvable. », même posture sans-oracle que `conv__get`. Portée déclarée
  fausse, souvenir déjà retiré, contenu identique : refus qui le dit.
- Détail, plafonds et doublons : `docs/memory.md`.

**Présentation de ressource :**
- `resource__present(id)` — handler **synchrone** (lookup `_resourceCache`) ; pousse
  un ack `resource_presented` — le rendu du bloc (image, code, téléchargement) est
  délégué à `placeToolAck` (même chemin live et reload via IDB). Renvoie une erreur
  textuelle si l'id est inconnu du cache session.

**Rappel de pièce jointe (brief A, lot 3) :**
- `recall_attachment(ref)` — `ref` = `att-N` (id conversation-scopé d'une pièce
  jointe de message, cf. `docs/storage.md`). Handler **synchrone**, lookup
  `getCachedRecordByAttId(ref, currentConvId)` (resources.js — même session
  cache que `resource__present`, peuplé par `loadConversationResources` à
  l'ouverture). Distinct de `resource__present` : id-space différent (`att-N`
  vs `res_...`), paramètre `ref` (pas `id`) — collision de nom évitée
  volontairement (décision actée lot 2, cf. handover). Comportement par
  `kind` du record : **image** → **les pixels SONT ré-injectés au modèle**
  (brief A2, canal de retour — voie (b) validée par probe le 2026-07-05 : la voie (a) — part
  image dans le message `role:'tool'` — transmet bien les pixels sur Ollama mais
  **confabule silencieusement** quand la part est strippée ; la voie (b) échoue
  honnêtement « AUCUNE IMAGE », d'où le choix). Le handler renvoie un tool result
  **textuel annonciateur** (« Image att-N affichée à l'utilisateur… son contenu suit
  dans le message suivant ») et pousse un ack `attachment_recalled`. « Affichée »
  et non « ré-affichée » : dans la bulle qui l'affiche déjà (image rendue par un
  outil puis rappelée pour être regardée), le rappel ne la répète pas
  (`recallImageShownEarlier`, utils.js, prédicat partagé par l'écran et l'export ;
  identité par id de record ; Playwright :
  `.claude/skills/run-miaou/verify-recall-image-no-duplicate.mjs`). La ré-injection
  proprement dite est un **message user synthétique** porteur de la part image,
  **généré à la volée par `expandThread`** (utils.js, pur) et inséré APRÈS tous
  les tool results du groupe — jamais un entry `currentThread` persisté. La
  dataUrl est posée sur une copie de l'ack (champ `recallImage`) par le pré-pass
  **`resolveRecallImages`** (resources.js, navigateur) qui la reconstruit depuis
  le record en cache (`arrayBufferToBase64(record.data)`) à **chaque** envoi —
  byte-stable (dérivée du record figé), **jamais persistée** (absente
  d'`ACK_COPY_FIELDS`, seul `attId` l'est). Branché dans `dispatchSend` :
  `expandThread(resolveRecallImages(resolveResourceRefs(currentThread)))`. Record
  purgé du cache → pas de `recallImage` → aucun message synthétique émis, seul le
  tool result textuel subsiste (dégradation propre). L'ack pousse aussi le bloc
  image affiché à l'utilisateur via `placeToolAck` (lookup par `attId` **pas**
  par `id` — seule différence de contrat avec `resource_presented`) ; **texte**
  → renvoie le contenu déchiffré en clair (`utf8Decode`) ; **binaire** → renvoie
  `formatResourceDescriptor(...)` + note « contenu non lisible directement »
  (les outils `docs__*` restent la voie d'extraction pour ce cas). « Texte » est
  décidé par `recordTextPayload` (resources.js, pur, partagé avec `files__read`) :
  un record `inline`, rendu entier comme avant, OU un record `binary` dont les
  **octets** passent `bytesLookLikeText` (UTF-8 strict, aucun contrôle C0 hors
  blancs et ESC, `%PDF` écarté) — texte rétrogradé par sa taille, fichier stocké
  avant la détection à l'ingestion (cf. `docs/storage.md`), ressource MCP typée
  `application/octet-stream`. Un tel texte au-delà de `recallTextMaxBytes()` (le
  plafond d'injection d'un fichier joint) n'est pas rendu d'un bloc :
  `tooLargeTextNotice` dit que c'est du texte et nomme `js__eval` avec le handle.
  Motif : une iRule `.tcl` arrivée en `octet-stream` recevait « non lisible », et
  le modèle essayait `resource__present`, `recall_attachment` puis `docs__read`
  avant de la lire par `text()` dans `js__eval`. Erreur textuelle si `ref` inconnu du
  cache session ou absent de la conversation courante. La forme cross-turn
  **persistée** reste le descripteur (`formatAttachmentDescriptor`, resources.js,
  piège n°17) : le message user d'origine porte toujours le descripteur `att-N`,
  la ré-injection image n'est que transitoire (recomputée par le pré-pass, jamais
  écrite). Un recall rigoureusement identique répété dans le même échange est
  SERVI et ré-injecte l'image à nouveau ; seule la borne `TOOL_REPEAT_MAX`
  (api.js, piège n°3) le refuse au-delà de son compte. Le coût contexte d'une
  répétition est réel mais borné, et préférable au refus sec d'avant le
  2026-09-22, qui prétendait au modèle que le contenu lui avait déjà été fourni.
  Doctrine dédiée
  `ATTACHMENT_DOCTRINE` (tools.js, partie de `ROOT_SYSTEM_PROMPT`) : distincte de
  `BINARY_DOCTRINE` (qui couvre les ressources produites par un outil, pas les
  fichiers attachés par l'utilisateur). Elle est calée sur l'implémentation
  réelle : fichier texte → contenu toujours inline (ne jamais rappeler) ;
  image → rappel qui **ré-injecte les pixels** dans le contexte (et l'affiche à
  l'utilisateur, sauf doublon dans la même bulle), interdiction de décrire une image « de mémoire » sans l'avoir
  rappelée ; binaire → descripteur seul.

**Skills (sous-namespace `miaou__skills__`, cf. `docs/skills.md`) :**
- `skills__list()` — méta (`slug`, `name`, `description`) des skills **activés
  uniquement**, depuis le cache mémoire (synchrone), suivies des skills servies
  par les serveurs MCP connectés (`mcpSkillListEntries` : sans slug, avec
  `server`, `uri`, `source: 'mcp'`). Pousse un ack `skill_list`
  (informatif, sans undo, icône `ICON_LIST` réutilisée de `conversation_list`).
- `skills__read(slug)` — corps Markdown complet d'une skill activée. Contrôles
  introuvable/désactivé sur le cache mémoire = **erreur synchrone** (testable
  QuickJS) ; le contenu vient d'IDB = **handler asynchrone** (renvoie une
  `Promise<string>`). `callInternalTool` détecte un retour thenable et le mappe.
  `api.js` calcule `isMcp` par le registre (`isRemoteToolCall`, utils.js), **pas**
  par duck-typing `.then`, sinon cet outil interne async serait pris pour un appel
  distant. Pousse un ack `skill_read` (informatif, sans undo) — nom de la skill stocké
  dans `title` (pas `name` : `onEnrichLastAck` écrase `name` avec le nom canonique
  de l'outil pour la réinjection cross-turn). **Lit aussi une skill servie par un
  serveur MCP**, par `server` et `uri` (cf. `docs/skills.md`, point 10) : ces
  deux paramètres n'existent au schéma que si un serveur connecté sert des
  skills (`skillsReadToolDef`, composé par `exposedTools` comme `agent__spawn`),
  et une `uri` présente désigne toujours une skill MCP. Ack `skill_read` portant
  `server` et `uri` (jamais de `slug`), ou `skill_file_read` pour un fichier
  annexe. Un slug sans skill locale mais qui nomme une skill MCP rend les
  arguments exacts de la lecture distante plutôt qu'un « introuvable » sec.
- `skills__write(slug, name?, description?, content?, enabled?, overwrite?)` —
  crée ou modifie une skill. Slug existant sans `overwrite:true` → erreur claire,
  **aucune écriture** (garde-fou anti-écrasement accidentel). En modification,
  merge partiel : tout champ omis (`name`/`description`/`content`/`enabled`)
  conserve la valeur actuelle, lue depuis IDB (`getSkillRecord`, async) avant
  écriture. `autotrigger` n'est **pas** exposé au modèle (réservé au toggle
  utilisateur du drawer, stage 2) : toujours préservé tel quel depuis
  l'enregistrement existant, `false` par défaut en création — comme `putSkill`.
  Nouvelle skill activée par défaut (`enabled` omis → `true`). Contrôles
  slug/existence sur le cache mémoire (synchrone, `validateSkillSlug`/
  `getSkillMeta`) ; lecture de l'existant + écriture via `putSkill` (async,
  pattern `skills__read`). Pousse un ack `skill_write` (informatif, sans undo —
  cohérent avec l'absence de tombstone sur `deleteSkillDb`) portant `created`
  (bool) pour distinguer création/modification dans le libellé.

**Aide utilisateur (lot I) :**
- `about(topic?)` — sert une section de l'aide utilisateur de MIAOU depuis
  `HELP_CONTENT` (objet `{slug: markdown}` injecté au build depuis `src/help.md`
  par `parse_help_sections`, cf. `CLAUDE.md` section pipeline). Handler
  **synchrone** (const en mémoire) → testable QuickJS. L'`enum` du paramètre
  `topic` dérive de `Object.keys(HELP_CONTENT)` (même source que le contenu, pas
  de drift) ; `required` vide → un `topic` absent **ou inconnu** retombe sur
  `apercu` (défaut). Pousse un ack `about_read` (informatif, sans undo, icône
  `ICON_BOOK` réutilisée de `skill_read`/`files_read`, champ `topic`). Le contenu
  d'aide **n'est jamais dans le contexte** : seuls le blurb d'identité
  (`IDENTITY_BLURB`, statique, en tête du system message) et l'`enum` de slugs y
  vont ; les sections n'arrivent qu'en tool result, une par appel. Sous QuickJS
  `HELP_CONTENT` vaut `{}` (marqueur non substitué → enum vide) : les tests du
  parseur couvrent le découpage côté `build.py`, ceux du handler couvrent la
  mécanique (fallback apercu, ack) — le lookup positif est garanti par le build
  (dist/ contient les topics).
- `about_search(query)` — cherche des mots-clefs (séparés par des espaces) dans
  `HELP_CONTENT` et renvoie les topics qui les contiennent TOUS (ET logique,
  pas OU — un OU noierait le résultat dès 2-3 mots courants), chacun avec un
  tableau `excerpts` : **un extrait par occurrence** de chaque mot-clef (~100
  caractères de rayon, ellipses `…` aux bords coupés), pas seulement la
  première occurrence du premier mot-clef — correction post-lot suite à un cas
  observé (Mistral, query « fichier Markdown HTML » sur `exports`) où centrer
  sur le 1er hit ratait le paragraphe pertinent plus loin dans la section, et
  le modèle concluait à tort à l'absence d'une fonctionnalité pourtant
  documentée. Fenêtres qui se chevauchent fusionnées en un seul extrait ;
  plafond `HELP_SEARCH_MAX_EXCERPTS` (5) par topic — au-delà, `truncated: true`
  signale qu'il reste des occurrences non montrées. La description de l'outil
  rend explicite que les extraits sont indicatifs et qu'il faut appeler
  `about(topic)` pour lire la section entière avant de conclure à une absence.
  Délègue à `searchHelpContent(helpContent, query)` (utils.js, **pure**, ne lit
  aucun global — même garantie que `buildContextManifest`) : le handler ne fait
  que lui passer `HELP_CONTENT` et sérialiser le résultat en JSON. `query` vide
  → `toolFail`. Aucun résultat → message explicite plutôt qu'un tableau vide
  silencieux. Pousse un ack `about_search` (informatif, sans undo, icône
  `ICON_LIST`, champs `query`/`count` — `count` = nombre de topics matchés, pas
  d'extraits) — pensé comme un préalable à `about` : trouver le bon `topic`
  sans lister tous les sujets ni deviner.

**Bibliothèque de fichiers d'espace (lot Cbis, read-only v1) :**
- `files__list()` — entrées de la bibliothèque de l'**espace actif uniquement**
  (`getCachedLibraryEntriesBySpace(activeSpaceId)`, cache session unifié avec
  les attachments — cf. `docs/storage.md`) : `{ id: file-<id>, name, mime,
  size, source }`. Pas de pagination v1. Pousse un ack `files_list` (informatif,
  sans undo, icône `ICON_LIST` réutilisée de `skill_list`/`conversation_list`).
- `files__read(id)` — `id` = `file-<id>` (obtenu via `files__list`, cf.
  `libraryRefFromId`/`parseLibraryRef`, resources.js). Handler **synchrone**,
  lookup `getCachedRecord(parseLibraryRef(id))` puis vérification
  `record.kind === 'library' && record.spaceId === activeSpaceId` — même
  posture no-oracle que `conv__get`/`memory__update` : id malformé,
  inconnu, ou d'un **autre Space** répondent tous « Fichier introuvable. »,
  aucune distinction de message. Comportement par mime : **texte** (`class ===
  'inline'`) → contenu en clair (`utf8Decode`, mêmes caps que lot A) ; **image**
  → soumise au flag vision `serverModelVisionEnabled(activeApiServer(),
  activeModel())` — sur un modèle sans vision, posture explicite (« ne peut pas
  être présenté… pas de capacité de vision »), jamais de placeholder muet ; v1
  ne ré-injecte pas les pixels depuis cet outil (contrairement à
  `recall_attachment` — pas de besoin identifié pour l'instant, même mécanisme
  transposable si un besoin se confirme) ; **binaire** (PDF/Office/zip) →
  descripteur + renvoi explicite vers les outils mcp_docs (le modèle enchaîne
  via `files__read` puis les outils de lecture de documents, comme pour un
  attachment de message). Pousse un ack `files_read` (informatif, sans undo,
  icône `ICON_BOOK` réutilisée de `skill_read`).
- **Nom d'outil avec double underscore interne** (`files__list`/`files__read`,
  comme `skills__list`/`skills__read`) : `parseToolName` (utils.js) splitte sur
  le **premier** `__` seulement, donc le nom exposé au modèle
  (`miaou__files__list`) reste sans ambiguïté (`serverPrefix='miaou'`,
  `toolName='files__list'`). **Piège en test/debug direct** : appeler
  `callTool('files__list', …)` **sans** le préfixe `miaou__` route à tort vers
  un serveur MCP distant nommé `files` (le split se ferait alors sur `files` /
  `list`) — toujours tester/appeler avec le nom complet `miaou__files__list`
  (cf. `tests/test-tools.js`, même piège déjà présent pour `skills__*`).
- **Hook d'inflation généralisé (§4 audit Cbis)** : la lecture d'un fichier
  binaire de bibliothèque passe par `callDocsInflatedRemoteTool` (tools.js),
  **le même hook que pour les attachments de message** (brief H), pas un
  second mécanisme. Généralisation : `_resolveInflationRef(ref)` reconnaît
  `att-N` (résolution par `getCachedRecordByAttId`, conversation-scopée) OU
  `file-<id>` (résolution par `getCachedRecord` + vérification `spaceId`,
  Space-scopée) et renvoie un objet `{ record, sessionId, isPushed, markPushed
  }` uniforme. **Depuis le lot L, le lookup record lui-même est factorisé dans
  `resolveHandleRecord(ref)`** (tools.js — source unique « quel record derrière
  ce handle », les trois branches sans push-state), au-dessus de la
  classification pure `classifyHandleRef(ref)` → `'att'|'file'|'resource'|null`
  (réutilise les trois `*_REF_RE`, jamais dupliquées). `_resolveInflationRef`
  **consomme** `resolveHandleRecord` et n'ajoute QUE le descripteur push-MCP
  (sessionId + tables) par famille — refactor à comportement constant, mêmes
  deux tables d'état poussé distinctes (`_attachmentPushState`
  clé `(conversationId, attId)`, `_filePushState` clé `(spaceId, fileId)`) —
  pas de format de clé partagé entre les deux familles de refs. `session_id`
  reste **toujours** la conversation courante, même pour un fichier d'espace
  (le serveur mcp_docs ne connaît que des sessions de conversation) : un
  fichier lu depuis une conversation est poussé dans LA session de cette
  conversation — pas de partage de session inter-conversation pour un fichier
  (dette assumée, cf. `docs/mcp.md`).
  - **Troisième famille `res_…` (lot K)** : le même hook reconnaît aussi
    `RESOURCE_REF_RE` (`res_<base36>`, underscore) — un `res_…` est directement
    l'id d'un record (`getCachedRecord(ref)`), scopé conversation par le cache
    session (herméticité). Troisième table `_resourcePushState` clé
    `(conversationId, resId)`, purgée par `deleteConv`. Source phare : les octets
    d'une ressource web transférés par `web__fetch_resource` et matérialisés en
    `res_…` binaire (lot K §4.1) — mais tout `res_…` binaire est injectable, pas
    seulement web. Détail complet : `docs/mcp.md` point 13bis.

**Écritures dans la bibliothèque d'espace (lot Cbis, puis AZ-2) :**
- `files__promote(ref, description, name?)` — copie un contenu dans la
  bibliothèque du Space de la génération. Deux familles de `ref` (lot V) :
  `att-N` (pièce jointe du tour courant) et `res_<id>` (ressource de session,
  dont celles que le modèle a créées). `file-<id>` refusé explicitement (« déjà
  dans la bibliothèque »). `description` obligatoire (ce que le fichier EST),
  `name` facultatif. Validation pure `validateFilesPromoteArgs` ; résolution par
  `resolveHandleRecord` (herméticité héritée du cache de session). Le résultat
  se termine par l'empreinte du fichier déposé (`shaSentence`).
- `files__edit(id, edits, expected_sha256, description?)` — passages d'un
  fichier texte, même noyau et mêmes refus que `resource__edit`
  (`editTextRecord` avec `opts.library`, qui lève la seule garde de nature
  « fichier de bibliothèque »). `description` seulement si ce que le fichier EST
  change (AZ-f), jamais rappelée dans le résultat.
- `files__write(id, from, expected_sha256, description?)` — remplacement complet
  par une `res_` ou une `att-N` (AZ-h ; `file-` refusé en source), binaire
  accepté, nom conservé, type et classe de la source. L'empreinte attendue est
  celle du fichier REMPLACÉ : celle de la source a son propre refus (mesuré sur
  `skills__replace` en AZ-1) ; une source aux octets identiques est refusée
  (« contient déjà ») sans rien écrire ; le résultat rappelle la description.
  `files__read` donne l'en-tête (empreinte comprise) aux images et binaires
  aussi (`binaryReadHeader`) : sans lui, l'empreinte d'un binaire n'était donnée
  nulle part.
- **Mode** (modes.js, cf. `docs/spaces.md`) lu UNE fois, à l'appel :
  `_libraryGate` (agent, puis mode). « Demander » : la carte part par
  `askInternalQuestion` (vue `libraryCardView` : nom, diff de lignes ou résumé,
  description avant/après, passée par `localVisibleView`), choix « Modifier » /
  « Remplacer » / « Ajouter » et « Refuser », plus « Répondre autrement… »
  (B6, résultat « Refusé : … L'utilisateur a répondu : « … » »). Le handler
  pousse son ack AVANT l'attente et rend une promesse MARQUÉE `asksUser` :
  api.js et `callTool` lisent la marque au retour synchrone de l'appel (vidage
  précoce, persistance à la pose avec `questionPendingResult(nom)`, appels
  suivants du tour non exécutés) — l'outil n'est pas marqué dans `TOOLS`, la
  question ne partant qu'en Demander (B3). À la réponse, l'empreinte est
  revérifiée sur le record le plus frais (cache, sinon IDB) : « a changé
  pendant la question » / « retiré pendant la question », rien écrit.
- **Écrivain unique** `writeLibraryRecord` (library.js) : dépôt (y compris
  l'upload et la promotion utilisateur, via `storeLibraryFile`), renommage et
  description (`updateLibraryRecordFields`, base = `freshLibraryRecord`),
  édition, remplacement, défaire. Cache posé avant tout await, version de
  l'état d'avant rangée si demandée, rafraîchissement du panneau. Avant AZ-2,
  la description générée n'atteignait que IDB : un record reconstruit depuis
  le cache l'aurait effacée.
- **Versions et défaire** (AZ-e) : store `versions` (cf. `docs/storage.md`),
  `pruneVersions` (20 par fichier, 64 Mo, 30 jours, la plus récente gardée),
  purgées avec leur fichier (`onDeleteSpaceFile`) ou leur Espace, vidées par
  l'import. L'ack (`file_promote`, `file_edited`, `file_written`,
  `libraryWriteAckKind`, libellé selon la réponse) porte `libraryWrite` {op,
  fileId, versionId, shaAfter} et `libraryDiff` (diff unifié de
  `lineDiffUnified`, Myers borné, coupé à 64 000 caractères comme `local`,
  rendu dans l'inspecteur). « défaire » (`appendLibraryRestoreAffordance`,
  confirmation en ligne, mêmes classes que `local`) : remet la version d'avant
  (un dépôt est retiré, ses octets gardés en version) ; si le fichier a changé
  depuis, la confirmation le dit et « Défaire quand même » écrase (B5), l'état
  écrasé rangé en version ; « refaire » si le fichier est resté dans l'état du
  défaire. Jamais pendant une génération de la conversation ni dans le fil d'un
  agent ; une ligne au modèle au tour suivant (`libraryRestoreNotes`, bloc
  « Bibliothèque de l'Espace » de `<miaou_context>`). Les exports disent
  « Défait par l'utilisateur », sans diff (comme `local`).
- **Agent** : `files__edit`, `files__write` et `skills__replace` hors de sa
  trousse (`AGENT_EXCLUDED_TOOLS`), refusés aussi par leur handler.
- **Textes** : skill système `files-library` (ex-`files-promote` : dépôt,
  approbation, modification) ; `FILES_DOCTRINE` nomme les trois outils et la
  frontière avec la mémoire ; `MEMORY_DOCTRINE` dit qu'un document n'est
  jamais un souvenir (mesuré en AZ-0e : un glossaire joint « pour toutes nos
  conversations » partait en souvenir 17 fois sur 18).
- **Libellé de l'ack pendant la carte** : « Modification demandée » (`pending`).
  Peint par `onEarlyAcks` AVANT que `markEarlyAckPending` pose le drapeau, il
  disait « Fichier modifié » pendant toute la question ; `markEarlyAckPending`
  refait donc le libellé (`refreshAckLabel`, genres `relabelOnSettle` seuls).
- Verify : `verify-library-edit.mjs` (modèle stubé, vraie IDB, deux onglets :
  carte et diff, Modifier / Refuser, Fichiers libres, Lecture seule, héritage
  et plafond, herméticité de l'Espace, changé pendant la question,
  `files__write` depuis `js__eval` + `emit`, dépôt sous carte, défaire /
  refaire et ligne au modèle à travers un rechargement, B5, description
  générée gardée, record d'un autre onglet rechargé (B14), purges, export
  sans versions). Rejoué sur six régressions injectées (revérification après
  la carte, deux purges, relecture B14, description hors écrivain unique,
  libellé en attente) : chacune rougit son contrôle.

**Question à l'utilisateur dans le tour (lot AZ) :**
- `ask_confirmation(question)` — pose une question fermée et rend la réponse
  comme **résultat d'outil, dans le même échange** : la génération attend, puis
  continue. Jusqu'au lot AZ, l'outil arrêtait la génération et la question
  devenait un message texte auquel on répondait au tour suivant.
  - **Carte** : celle de la file de questions d'AY (`askInternalQuestion`,
    mcp-elicit.js, cf. `docs/mcp.md` point 26), bandeau « MIAOU », boutons
    « Oui » / « Non », et « Répondre autrement… » qui déplie un champ libre
    (brouillon gardé sur l'entrée de la file, `q.draft`). Même voile, toast,
    pastille `asking` et abandon (Stop, conversation supprimée) que les questions
    d'un serveur. Un message tapé dans le composer part en interjection, donc
    après la réponse.
  - **Résultats** (texte, `isError: false`, `askConfirmationResultText`) :
    « L'utilisateur a répondu : oui. », « … : non. N'agis pas. », « … ni oui ni
    non ; sa réponse : « … » » (texte libre cité en entier), « Question
    abandonnée : … », et « Question restée sans réponse : la page a été
    rechargée. ».
  - **Refus** : un agent (et un appel hors conversation) n'a personne à qui
    demander — `askUserRefusal`/`canAskUser` (mcp-elicit.js), source unique
    partagée avec les capacités d'un appel MCP. L'outil est aussi absent de
    `agentDelegatableToolNames`, donc refusé par `validateAgentToolList`.
  - **Marque `asksUser`** (lue par `toolAsksUser`) et contrat du handler : il
    pousse son ack (`user_question`, champ `question`) **de façon synchrone**,
    avant toute attente. `callTool` règle alors l'ack (neutre `tool_called` s'il
    manque, intent) **au retour synchrone** et non à la résolution : api.js vide
    la file pendant l'attente (`onEarlyAcks`), et un règlement tardif poserait un
    `tool_called` parasite. Un handler async peut résoudre en `{ text,
    ackFields }` : `callInternalTool` en fait `{ content, isError, ackFields }`,
    et api.js passe `answer`/`answerText` à l'enrichissement.
  - **Boucle** (api.js) : pour un outil marqué, `onEarlyAcks` comme pour un MCP,
    puis `onQuestionPosed` (champs d'un appel servi et résultat provisoire
    `questionPendingResult()`, puis `persistGeneration`) : une page rechargée
    pendant l'attente garde un groupe complet et rejouable, dont le résultat dit
    « restée sans réponse ». Les appels émis **après** la question dans le même
    tour ne partent pas (`TOOL_NOT_RUN_AFTER_QUESTION`, servis avec un résultat
    comme sous un Stop ; un Stop l'emporte). La charge d'`onEnrichLastAck` porte
    `early` (ack déjà sorti de la file : MCP ou outil marqué) au lieu de l'ancien
    `isMcp`.
  - **Autre onglet** : la question n'est posée que dans l'onglet qui génère.
    L'écriture à la pose est diffusée comme toute écriture ; un autre onglet
    qui affiche la conversation (en lecture seule pendant la génération) y lit
    donc « Question · restée sans réponse » jusqu'à la réponse. Accepté : la
    fenêtre dure l'attente, et c'est le texte juste si l'onglet qui pose la
    question est fermé.
  - **Vérifié** : `.claude/skills/run-miaou/verify-ask-confirmation.mjs` (modèle
    stubé, sans proxy) — carte, oui, non, réponse libre, brouillon, interjection,
    Stop, deux conversations, toast et pastille, même tour, rechargement, agent.
    Rejoué sur cinq régressions injectées (même tour, vidage précoce, règlement
    au retour synchrone, champ vide, brouillon) : chacune tombe en nommant son
    contrôle.
  - **Ack** `user_question` : « Question · réponse : oui » (`userQuestionAckLabel`,
    utils.js, partagé avec les exports), la question entière dessous, la réponse
    libre citée ; libellé refait à la réponse (`relabelOnSettle`,
    `refreshAckLabel`). Champs persistés : `question`, `answer` (`yes`, `no`,
    `text`, `stopped`, `reloaded`), `answerText`. Exports : question et réponse
    libre en entier, hors de la troncature des arguments.

**Compute sandboxé sur un blob client (lot L, `js__eval`) :**
- `js__eval(code, input_handles?, output_handle?)` — exécute du JavaScript **écrit par le modèle** dans
  un bac à sable **QuickJS-WASM**, éventuellement sur le contenu **textuel** de
  **zéro à `JS_EVAL_MAX_INPUTS` ressources** (lot L-2), chacune référencée par handle
  (`att-N` / `file-<id>` / `res_<id>`) sous une **clé choisie par le modèle**,
  **sans jamais charger les octets bruts dans le contexte du modèle**. Cas
  d'usage : interroger un gros fichier (log, JSON-lines, CSV, texte volumineux) —
  compter, filtrer, agréger, extraire un sous-ensemble — quand le lire en entier
  serait inutile ou impossible ; et, depuis L-2, **croiser plusieurs ressources**
  dans une même exécution (jointure de deux résultats d'outils, comparaison de
  deux versions). Un `res_<id>` peut désormais provenir de `docs__extract` (lot M,
  cf. `docs/mcp.md` point 13bis) : le texte complet d'un membre de zip, transféré
  par le canal binaire mais stocké en classe `'inline'` — `js__eval` ne
  distingue pas cette provenance de `web__fetch_resource`, la décode identique. Handler **asynchrone** (lazy-load de l'engine + exécution VM) →
  renvoie une `Promise<string>` mappée par `callInternalTool` (précédent
  `skills__read`). Contrôles synchrones d'abord (forme de
  `input_handles` **quand il est présent** — objet non tableau,
  ≤ `JS_EVAL_MAX_INPUTS` clés —,
  `code` manquant → messages d'erreur testables QuickJS) ; puis, **par clé** et
  dans l'ordre d'insertion, `classifyHandleRef` / `resolveHandleRecord` (impur,
  cache session → herméticité piège 18, handle hors-scope = « introuvable », pas
  d'oracle) / `utf8Decode(record.data)` (contenu textuel, AL3), agrégés dans un
  objet `texts` passé à `runInQuickJs(texts, code)`.
- **Entrée : `input_handles`, objet de handles nommés (lot L-2), FACULTATIF.**
  L'`inputSchema` ne déclare que `code` requis. `input_handles` est un **objet**
  `{clé: handle}` de **0 à `JS_EVAL_MAX_INPUTS`** (défaut 10, surchargeable par la
  clé de config `js_eval_max_inputs` — déclarée dans `storage.js` avec les autres
  bornes configurables, cf. README) entrées ; la clé porte l'intention du modèle (« quelle ressource je croise avec quelle autre ») et
  c'est elle qu'il réutilise dans son code (`text("clé")`), pas le handle.
  Renversement **assumé** du YAGNI posé au lot L et réaffirmé au lot Y (« un seul
  handle d'entrée, le modèle itère ») : le cas qui l'invalide est arrivé — deux
  gros JSON obtenus par deux outils différents, impossibles à **croiser** sans
  faire transiter l'un des deux par le contexte, c'est-à-dire exactement ce que
  `js__eval` existe pour éviter. Pas de forme scalaire conservée en parallèle
  (breaking change assumé) : deux syntaxes seraient deux choses à documenter au
  modèle, et une clé obligatoire dès qu'on fournit des entrées garde une seule
  grammaire d'appel. Le modèle ne fournit **jamais** le contenu ni un chemin : le
  contenu vient des primitives guest. **Zéro entrée est un mode à part entière**
  (« calcul pur ») : `input_handles` omis — ou fourni vide — exécute le `code`
  sans rien lire, pour de l'arithmétique exacte, de la manipulation de chaînes ou
  la vérification d'une formule. Le prélude guest ne dépend pas de `texts` (seules
  les primitives de lecture le font, et ne pas les appeler suffit), donc aucune
  garde n'est levée pour ça : seul le refus « au moins une ressource est requise »
  disparaît. Distinction load-bearing dans le handler : `input_handles` **absent**
  est légitime, **présent mais malformé** (tableau, string) reste refusé — les
  confondre obligeait le modèle à fabriquer une ressource factice pour obtenir le
  droit d'exécuter du code, exactement ce que ce mode supprime. Le paramètre **optionnel** `output_handle`
  (lot Y) est une ressource de **sortie**, indépendante des entrées — rien
  n'interdit qu'un handle soit à la fois lu en entrée et écrit en sortie (relire
  un CSV commencé pour savoir où reprendre est un usage légitime).
- **Refus TOTAL sur clé fautive.** La **première** clé dont le handle est vide,
  malformé (`classifyHandleRef` → `null`) ou non résoluble arrête l'appel **avant
  tout `runInQuickJs`** ; le message **nomme la clé** (et le handle qu'elle
  portait). Pas d'exécution partielle : un code écrit pour croiser deux
  ressources et n'en recevant qu'une produirait un résultat faux d'apparence
  valide — bien pire qu'un refus. Même doctrine que le refus de cap en sortie.
- **Surface guest FERMÉE** (`JS_EVAL_GUEST_PRELUDE`, tools.js) : quatre primitives
  de **lecture** définies en **JS pur côté guest** au-dessus d'UNE seule host
  function `__miaou_text(key)` (le seul pont host→guest d'entrée) — `text(key)`
  (contenu entier), `lines(key)` (découpe sur `\n`, miroir de `splitLines`),
  `jsonLines(key)` (une ligne JSON parsée par élément, lignes vides/invalides
  ignorées), `parse(key)` (document JSON entier). Le lot L-2 a **élargi la
  signature** de cette host function (un argument `key`), **jamais ajouté une
  seconde** : le compte de `ctx.newFunction` dans `runInQuickJs` reste à **deux**,
  et un test le garde (piège 25). La clé est **obligatoire**, y compris à une
  seule ressource ; la mémoïsation guest passe du scalaire `__t` à un objet
  indexé par clé (chaque ressource n'est marshalée qu'une fois, même relue
  plusieurs fois). Une clé absente de `input_handles` lève une **exception
  catchable côté guest** — protocole `{ error: ctx.newError(...) }` de
  quickjs-emscripten (`ctx.throwError` n'existe pas en 0.32.0, vérifié en spike
  sur la version gelée) — jamais un `undefined` silencieux. Plus les globals JS standard. **RIEN d'autre** : ni
  `fetch`, ni réseau, ni DOM, ni `globalThis` hôte. Discipline de marshaling : une
  seule valeur traverse (la string), tout le reste est du JS guest — pas de
  marshaling manuel de tableaux/objets (coûteux, source de fuites de handles).
  Depuis le lot Y, une **cinquième** primitive, `emit(chunk)`, s'ajoute à cette
  liste — la seule d'**écriture**, et la seule addition à la surface fermée du
  piège 25 (cf. « Écriture incrémentale » plus bas).
- **Trois guards** (`runInQuickJs`, tools.js, dispose de tous les handles en
  `try/finally`) : `setInterruptHandler` wall-time (timeout `JS_EVAL_TIMEOUT_MS`,
  défaut 10 s → boucle infinie tuée ; 2 s à l'origine, puis 5 s après qu'un
  `split('\n')` + regex + agrégation sur un log de 21 Mo réel a dépassé 2 s,
  puis 10 s au lot V-1 quand le cap d'entrée a doublé — configurable depuis via
  `js_eval_timeout_s`, la garde elle-même restant non désactivable),
  `setMemoryLimit`
  (`JS_EVAL_MEM_BYTES` = 256 Mo, contrepartie aval de `MAX_INLINE_BYTES`
  (utils.js) = 64 Mo — les deux portées ensemble au lot V-1, un test d'ancrage
  sur la source réelle garde le rapport ≥ 4× →
  OOM catchable, tab intact), et cap de sortie `JS_EVAL_OUTPUT_CAP` = 20000 chars
  appliqué **après** dump via `checkOutputCap` (utils.js, pure).
- **Refus, pas troncature (§3).** Sortie > cap → **message de refus explicite**
  renvoyé comme tool result texte **non-erreur** (pas `isError`, pour que le
  modèle re-cible dans le même tour, borné par `MAX_TURNS`) : « ta sortie fait N
  chars > cap M, réduis-la (compte/top-N/échantillon) ». Throw guest / timeout /
  OOM → également un result texte cadré (« erreur d'exécution … vérifie ton
  code »), pas `isError`.
- **Ack `js_eval`** poussé **après résolution** (pattern `skills__read`) :
  `{ kind:'js_eval', inputHandles, ok, outLen, code }` — `inputHandles` est l'objet
  `{clé: handle}` **brut** (lot L-2, remplace le `handle` scalaire du lot L) : la
  mise en forme est un problème d'affichage, pas de collecte. Informatif, **pas
  d'undo** (pur compute, aucune écriture d'état). La ligne de thread annonce
  seulement les entrées **résumées** par `jsEvalHandlesSummary` (utils.js, pure —
  handle nu à une clé, « N ressources (clés…) » au-delà ; partagée avec les
  exports, jamais réécrite localement) et l'issue (`ICON_CODE`). **Cas « aucune
  entrée » (calcul pur) : prédicat séparé `jsEvalHasNoInputs`** (utils.js, pure),
  partagé par les MÊMES trois surfaces (libellé de thread, export Markdown, export
  HTML) et jamais réécrit en `!Object.keys(…).length` sur place. Il ne se confond
  pas avec le `?` de `jsEvalHandlesSummary` : celui-ci reste la réponse à « quelles
  entrées ? » quand elles sont **inconnues** (ack ancien ou tronqué, forme
  inattendue), là où l'absence d'entrées est un **mode d'usage normal** — le
  thread écrit « Code exécuté sans ressource », les exports « Entrées : aucune
  (calcul pur) ». Confondre les deux affichait « exécuté sur › ? », qui suggère une
  ressource non identifiée là où il n'y en a aucune — **le code exécuté n'est PAS rendu dans le thread**
  (brief §3 : la doctrine no-silent-action vise les écritures d'état inférées, pas
  le compute pur). Le `code` n'est capté que **dans l'ack, pour l'export**
  (`formatToolAcksHtml`/`_formatToolCallMd`, champ `code` rendu COMPLET, non
  tronqué contrairement aux args). Les **deux** formats d'export énumèrent en
  revanche les entrées **clé par clé** (`clé=handle`) là où le thread live les
  résume : un export est une archive, son lecteur doit pouvoir rattacher chaque
  clé du code à son handle. Champs dans `ACK_COPY_FIELDS` (utils.js) :
  `inputHandles` y a été **ajouté** sans retirer `handle`, toujours porté par les
  acks `docs_list`/`docs_read` — la whitelist est partagée entre kinds.
- **Sécurité — parenté piège 23 (iframe sandbox), nouveau piège CLAUDE.md.** Le
  monde guest est **clos** : surface vide par défaut, on n'injecte QUE
  `__miaou_text` (élargi à un argument au lot L-2, pas dédoublé) + le prélude. **Ne JAMAIS** y injecter `fetch`, un accès DOM, un
  pont vers le host au-delà des primitives énumérées, ni ré-exposer `globalThis`
  hôte — l'équivalent QuickJS du « jamais `allow-same-origin` ». Le `code` est
  d'origine **modèle** : dans l'export (`_formatToolCallHtml`), `escHtml` est
  impératif (exception piège 21). Depuis L-2, les **clés** de `input_handles` le
  sont aussi (le modèle les écrit) : chaque fragment clé et handle passe par
  `escHtml` **individuellement**, jamais une concaténation échappée après coup. L'engine est chargé en lazy-load calqué sur
  Mermaid (`ensureQuickJs`, ui.js — promesse mémoïsée, reset-on-reject) mais
  l'échec CDN **ne se dégrade PAS en silence** : il se propage en erreur d'outil
  propre (un compute demandé qui ne peut tourner doit le dire). Artefact figé :
  `quickjs-emscripten@0.32.0/dist/index.global.min.js` (IIFE `window.QJS`, WASM
  `RELEASE_SYNC` inliné, un seul `<script src>` — spike L0, cf. `AUDIT-L.md`).
- **Guidage des modèles — pièges du mode global (skill système `js-eval`, ex-
  `JS_EVAL_DOCTRINE`).** Le code modèle est évalué en **mode global** (pas dans
  une fonction — l'enveloppe IIFE a été retirée car elle supprimait la
  completion-value). Ce mode expose des pièges que des modèles moins solides
  déclenchent en boucle (constaté sur des exports réels : mistral tâtonnait ~10
  tours là où gemma4 réussissait du premier coup) — c'est de la **doctrine**,
  jamais un changement du harnais d'évaluation (fragile, cf. bug IIFE) :
  1. **Collision de noms** — `const lines = lines()` → `invalid redefinition of
     global identifier` (les primitives sont des globals). La skill liste les
     noms réservés ; `_jsEvalErrText` **accole en plus un hint** au message
     d'erreur brut (qui ne nomme ni l'identifiant ni la cause).
  2. **Objet nu final** — `{ a: 1 }` en dernière ligne est lu comme un **bloc**, pas
     une valeur → `expecting ';'`. La skill impose `JSON.stringify({…})` ou
     `({…})` (ce que gemma4 fait spontanément).
  3. **ASI** — instructions sans point-virgule + `const` en mode global →
     `ReferenceError: X is not initialized`. La skill réclame les points-virgules.
  4. **Faux diagnostic « moteur trop ancien »** — le moteur est récent (mesuré
     sur l'artefact épinglé : ES2025 complet, une partie d'ES2026), mais il tourne
     en **script** (`await` global → `expecting ';'`, même message que le 2),
     n'expose **aucune API d'hôte** (`console`, `TextEncoder`, `atob`, `URL`…
     → `ReferenceError`) et n'a **pas d'`Intl`** — `toLocale*` ignore alors locale
     et options SANS erreur. Mistral en concluait qu'il visait une ES trop récente
     et régressait sa syntaxe. La skill nomme ces trois causes plutôt qu'un numéro
     de version, qui se périmerait au prochain bump de l'artefact.
  La skill incite aussi à **enchaîner plusieurs petits appels** (inspecter puis
  cibler) plutôt qu'un gros script unique, et à ne PAS raccourcir vers un one-liner
  (contre-productif : le problème n'est jamais la longueur mais la forme du retour).
  C'est pourquoi `MAX_TURNS` (api.js) est passé de 20 à 40, puis **de 40 à 100**
  (2026-09) : un usage sain de `js__eval` consomme légitimement beaucoup de
  tours, et le plafond de 40 était atteint **fréquemment** en usage quotidien
  intensif — à ce stade la borne ne protège plus d'une boucle folle, elle coupe
  du travail en cours.
  Depuis l'extraction en skill système (cf. `docs/skills.md` §8), ce guidage
  (le COMMENT) vit dans `src/system-skills/js-eval.md` ; `JS_EVAL_DOCTRINE`
  (tools.js) ne garde que le QUAND (cas d'usage, fallback `docs__read`, cap de
  sortie chiffré) et un pointeur `miaou__skills__read('js-eval')`, lecture
  désormais imposée par le handler (« Lecture de skill imposée avant un
  outil », plus haut) — décision
  volontaire d'invalider une fois le préfixe KV cache (piège 16) en réduisant
  cette doctrine, la plus grosse des sept de `ROOT_SYSTEM_PROMPT`, jugée plus
  coûteuse à garder entière sur chaque tour qu'à payer une fois l'invalidation.

- **Consigne contre le calcul de tête (`CALC_DOCTRINE`, tools.js)** : part `calc` du
  message système, inconditionnelle, juste après `CODEBLOCK_DOCTRINE`. Elle n'est PAS
  dans `JS_EVAL_DOCTRINE`, et nomme `miaou__js__eval` : les deux sont mesurés
  (2026-12-21, Mistral Medium 3.5, somme d'une vingtaine de montants, totaux justes
  sur 10) — sans consigne 0, dans `JS_EVAL_DOCTRINE` sans nommer l'outil 2, au même
  endroit en le nommant 7, en fin de message système 10. Prix : la lecture de la
  skill et un calcul de plus, soit environ le double du coût et de la durée sur ce
  cas. Un agent la reçoit comme son parent (préfixe KV partagé), même si
  `js__eval` ne lui est pas délégué, comme `JS_EVAL_DOCTRINE`.

**Matérialisation de ressource model-side (lot O, étendue au lot Y) :**
- `resource__create(content, name?, mime?)` — le modèle range un texte qu'il
  fournit **directement dans l'appel** en ressource `res_…` classe `'inline'`,
  via `_storeBlock` (brique existante depuis les lots K/L/M, rien de neuf côté
  stockage). Handler asynchrone : `validateResourceCreateArgs` (tools.js, pure,
  testable QuickJS malgré le handler async — même motif que
  `validateFilesPromoteArgs`) vérifie `content` non vide en amont, le site de
  sortie pousse l'échec via `toolFail` (non-`isError`, cf. section acks). Succès
  → renvoie **toujours** `formatInlineHandleForModel(id, mime, record)` — jamais
  `_makeResourceRef`/`[resource_ref:…]` : ce marqueur, résolu par
  `assembleToolResultForModel` en `utf8Decode(data)` au tour suivant pour un
  record `'inline'`, ré-inlinerait tout le contenu dans le contexte (le piège
  `resource_ref` payé au lot M, ~5,6M tokens fantômes). L'ack `resource_stored`
  est déjà poussé par `_storeBlock`, aucun ack supplémentaire à câbler ici.
- `resource__from_result(ref, description, name?)` (lot O-2) — convertit un
  **résultat d'outil déjà présent dans l'historique** en ressource `res_…`
  `'inline'`, ET **allège le contexte** : le gros contenu quitte l'historique,
  remplacé par le handle compact + la `description` (résumé fourni par le modèle,
  qui a lu le contenu). Deux outils distincts plutôt qu'un seul bimodal :
  `content` (mode libre) et `ref` vers un tool result passé sont deux paramètres
  dont la présence s'exclut, contrainte que JSON Schema ne porte pas nativement ;
  deux `inputSchema` pleinement contraints (`resource__from_result` requiert `ref`
  ET `description`, sans condition) évitent ce trou de validation et lèvent
  l'ambiguïté pour des modèles qui tâtonnent déjà sur la forme (`js__eval`
  ci-dessus). Mécanique :
  - **Adressage `[call:…]`** : `expandThread` (utils.js) préfixe le `content` de
    chaque tool result réinjecté par `formatCallMarker(id)` = `[call:<id>]\n`, où
    `<id>` est le `tool_call_id` déjà dérivé (`_hashId9(prefix + '\x00' + k)`).
    Byte-stable → coût KV **permanent et constant** (le marqueur grossit le
    préfixe d'un montant fixe sur TOUS les tours à outils, sans l'invalider),
    distinct de l'invalidation ponctuelle de la conversion (ci-dessous). Ce
    marqueur est ajouté **à l'émission uniquement**, jamais stocké dans l'ack.
  - **Source unique de dérivation** : `enrichedAckGroups(thread)` (utils.js, pure)
    regroupe les acks enrichis et dérive les ids ; `expandThread` (émission) ET
    `findAckByCallId` (résolution) la consomment — jamais deux formules, sinon
    dérive de ciblage muette. `findAckByCallId(thread, callId)` accepte le hash
    nu ou la forme `[call:…]`, renvoie `{ ack, group, k, callId }` ou `null`.
    Le `prefix` de `_hashId9` est la valeur de `group` (source api.js, unique
    par tour) pour les acks groupés, et `solo:<start>` (index du groupe dans le
    thread) pour les acks **« solo » legacy** sans `group` — d'avant le
    groupement. Le préfixe positionnel garantit un id distinct par ack solo dans
    un même fil (un préfixe `'solo'` constant les faisait tous collisionner :
    `tool_call_id` dupliqués côté payload, `findAckByCallId` renvoyant le premier
    match, donc réécriture du mauvais ack). Il change les ids émis pour ces
    vieux threads : marqueurs `[call:]` **non persistés** (pas de casse de
    données), seule invalidation = le KV cache de ces fils, une fois.
  - **Fil visé** : celui de la conversation qui APPELLE, jamais celui de l'écran
    (piège 28). `workingThreadFor(ctx.convId)` (main.js) rend le fil de sa
    génération et l'écriture qui va avec (`persistGeneration`), ou le fil affiché
    (`persistCurrent`) pour un appel hors génération. Lire `currentThread` faisait
    répondre « introuvable » à un agent et à toute génération quittée des yeux.
  - **Réentrance** (mémoire `await_reentrancy_guard`) : la cible est résolue et
    gelée AVANT l'`await _storeBlock`, puis **re-résolue APRÈS** ; si la cible a
    disparu (suppression concurrente) ou est déjà un handle, on ne
    réécrit pas mais on renvoie quand même le handle (la ressource est valide —
    dégradation propre).
  - **Idempotence** : `isInlineHandleResult(result)` détecte qu'un `result` est
    déjà une sortie de `formatInlineHandleForModel` → refus propre via `toolFail`
    (« Ce résultat est déjà une ressource. »), pas de double matérialisation.
  - **Réécriture d'historique** : le SEUL champ muté est `entry.result` de l'ack
    ciblé (= `handle + ' — ' + description`) ; `result` est déjà dans
    `ACK_COPY_FIELDS`, rien à whitelister. Le `persist` du fil visé durabilise et émet
    `conv-updated` post-commit (piège 24, via `saveConversation`). Le **rendu UI**
    de l'ack d'origine ne lit pas `result` (kinds `mcp_call`/`files_read`/…
    rendent depuis `intent`/breadcrumb/titre) → inchangé. Sûreté anti-`resource_ref`
    identique à `resource__create` : **toujours** `formatInlineHandleForModel`,
    jamais `_makeResourceRef`.
  - **Type de contenu** : `internResourcesFromResult` tourne AVANT
    `flattenToolResult` (api.js) — un blob binaire est déjà un handle dans
    `entry.result`, donc la conversion ne rencontre que du **texte aplati** (le
    cas visé : gros `fetch_url`/`docs__read`). Aucune garde de type à ajouter.
**Microcompaction des tool results (lot AE) — le même geste, décidé par
l'utilisateur.** `microcompactToolResults(thread, convId, now, rand)`
(resources.js) évacue d'un coup **tous** les `result` d'acks dépassant
`TOOL_RESULT_EVACUATION_MIN_CHARS` (2 000 caractères), par le même chemin que
`resource__from_result` : `_storeBlock` classe `'inline'` puis
`formatInlineHandleForModel`, **jamais** `_makeResourceRef`. Trois écarts avec
son aîné, tous conséquents :

- **pas de `findAckByCallId`** — la cible n'est pas adressée par un `call:…`,
  on balaie le thread. Les ids `solo:N` positionnels des acks legacy ne sont
  donc jamais sollicités ;
- **N awaits au lieu d'un** — la population est gelée en **références d'objet**
  avant le premier, et chaque cible est re-cherchée **par identité** (`indexOf`)
  après le sien, jamais par index : la fenêtre de réentrance est N fois plus
  large. Le prédicat est re-évalué à chaque tour, un geste concurrent ayant pu
  évacuer la cible ;
- **la note MIAOU de queue est préservée** — `splitToolResultNoteRaw` (utils.js)
  détache `NOT_PRESENTED_NOTE`/`PRESENTED_NOTE` sous leur forme **brute**, le
  corps part dans la ressource, la note est recollée derrière le handle. Elle
  conditionne le comportement du modèle (« l'utilisateur ne voit PAS ce
  contenu ») : l'évacuer en silence le ferait de nouveau répondre comme si
  l'utilisateur avait le résultat sous les yeux. Distincte de
  `splitToolResultNote`, qui démaquille pour l'AFFICHAGE — la réutiliser
  ajouterait des crochets à `PRESENTED_NOTE`, qui n'en porte pas.

Un ack **non expansable** (`ackIsExpandable` faux) n'est jamais évacué : il est
déjà élagué à l'émission, la ressource créée ne serait transmise à personne.

**L'ack `resource_stored` que `_storeBlock` pousse d'ordinaire n'est pas
écrit** (`opts.noAck`) : hors d'un tour d'outils personne ne draine
`_pendingToolAcks`, et ces acks atterriraient dans la bulle du tour **suivant**,
présentant une évacuation comme un appel d'outil du modèle. Une première version
les retirait après coup en tronquant la file à une longueur relevée — mais la
file est GLOBALE, partagée avec une génération en vol sur une autre
conversation, dont la troncature pouvait couper les acks (revue du 2026-09-22).
Cf. `docs/compaction.md`.

- **Doctrine `RESOURCE_DOCTRINE`** (tools.js, inconditionnelle comme
  `JS_EVAL_DOCTRINE`) : porte le QUAND commun aux **trois** outils —
  `resource__create` pour un texte que le modèle vient de produire/recomposer,
  `resource__from_result` pour un tool result déjà en contexte qui l'encombre,
  `resource__append` (lot Y) pour prolonger une ressource déjà créée. Posée dès
  le commit de `resource__create` en couvrant DÉJÀ le second outil (pas encore
  livré) : le texte de doctrine est stable, évite une deuxième invalidation du
  préfixe KV cache (piège 16) à l'arrivée de `resource__from_result`. La clause
  `resource__append` est la **seconde** invalidation ponctuelle de ce bloc,
  assumée pour la même raison qu'à l'origine : une clause de plus dans le bloc
  existant, jamais un deuxième bloc doctrinal. Le QUOI de chaque outil (dont le
  renvoi vers `js__eval` pour l'exploitation du handle) reste dans sa propre
  description, pas dans la doctrine — pas de duplication.

### Écriture incrémentale d'une ressource (lot Y)

`resource__create` est *create-only* (tout le contenu en un appel) et le seul
retour de `js__eval` est une string bornée par `JS_EVAL_OUTPUT_CAP`. Un modèle
qui devait **produire** un gros contenu par morceaux n'avait donc qu'une voie :
relire et réécrire l'intégralité à chaque étape — O(n²) caractères transmis sur
n étapes. Le lot Y ouvre la voie manquante, sous deux formes qui partagent la
même primitive de stockage.

- `resource__append(id, content)` — ajoute `content` **à la fin** d'une ressource
  `res_…` existante. `id` et `content` requis, ni `mime` ni `name` (le record
  existe déjà) : outil séparé plutôt qu'un mode de `resource__create`, pour la
  même raison qu'au lot O — les formes de paramètres divergent, et deux
  `inputSchema` pleinement contraints valent mieux qu'une exclusivité que JSON
  Schema ne sait pas exprimer. Retourne le handle **inchangé** (via
  `formatInlineHandleForModel`, jamais `_makeResourceRef` — piège du lot M) suivi
  du nombre de caractères ajoutés.
- **Garde de famille** — `resource__append` n'accepte que la famille `resource`
  (`classifyHandleRef(id) !== 'resource'` → refus). `att-N` et `file-<id>` sont
  refusés **au niveau du schéma** (`validateResourceAppendArgs`, pure, testée) :
  ce ne sont pas des records `_storeBlock`, leur cycle de vie diffère (une pièce
  jointe est figée, un fichier de bibliothèque est un dépôt utilisateur), et les
  accepter pour échouer plus profond serait moins clair qu'un refus nommant le
  format attendu. Ce n'est qu'une garde de **forme** : elle juge le handle, pas
  le record qu'il désigne.
- **Garde de nature, sur le record** (`appendRefusalFor`, `resources.js`, pure) :
  seule une ressource de session — record `_storeBlock`, id `res_…`, hors
  `kind:'library'` — se prolonge. Jugée sur l'id du record (`att_…` = pièce
  jointe), pas sur `attId`, que `recall_attachment` pose aussi sur un `res_…`
  qu'il rappelle. Elle est appelée par `appendTextToRecord`,
  donc au point d'écriture commun à `resource__append` et à
  `js__eval`/`output_handle`, et en plus par `js__eval` avant d'exécuter (pour
  ne pas faire calculer la VM vers une écriture refusée). La garde de famille ne
  suffit pas : dans un agent, un fichier délégué au spawn a **toujours** la
  forme `res_…` (`agentDelegatedAlias`), que le record soit une ressource, une
  pièce jointe ou un fichier de bibliothèque — jusqu'au 2026-12-19, un agent
  à qui l'on déléguait `resource__append` et un `att-N` ou un `file-<id>`
  prolongeait la pièce jointe ou le fichier de bibliothèque en place. Le refus
  nomme le fichier (l'agent n'en voit que l'alias) et dit quoi faire à la place
  (`resource__create`).
- **Shape de stockage : read-concat-rewrite, pas d'append en place.** Le store
  IDB `resources` n'offre aucun patch partiel (`putResource` fait un `put`
  intégral, `record.data` est un `ArrayBuffer` entier) — le coût est donc
  O(taille totale) par appel, **assumé** : le gain visé est le contexte du modèle
  (ne pas repayer le déjà-écrit en tokens), pas le coût de stockage local.
- **Noyau pur / wrapper impur** (`resources.js`) : `appendTextToRecord(record,
  extraText, cap?)` porte le décodage/concaténation/réencodage ET la garde de
  taille, sans IDB, donc testable en QuickJS (motif
  `project_extract_pure_helper_over_idb_stub`) ; elle rend un **nouvel** objet
  record, sans muter l'entrée. `_appendBlock(id, extraText)` en est le wrapper
  impur (lecture du cache session, `putResource`, `_cacheRecord`,
  `requestPersistence`, ack `resource_appended`). Le `cap` injectable n'existe
  que pour les tests ; aucun appelant de production ne le passe.
- **Garde d'entrée vs capacité aval** : le plafond de l'append est
  `MAX_INLINE_BYTES` — le même que celui du blob adressable par `js__eval`. Sans
  lui, des appends répétés fabriqueraient une ressource que l'outil aval
  refuserait de lire. Le dépassement est un **refus explicite**, jamais une
  troncature, et il est vérifié **avant** de matérialiser les octets (le contrôle
  porte sur des tailles).
- **`js__eval(handle, code, output_handle?)` + `emit(chunk)`** — quand
  `output_handle` (un `res_…` créé au préalable par `resource__create`) est
  fourni, la cinquième primitive guest devient disponible et écrit dans cette
  ressource au fil du calcul. La cible est **explicite**, jamais créée
  implicitement par le guest : les décisions de cycle de vie (`mime`, `name`)
  n'ont pas leur place dans du code modèle, et l'entrée suit déjà cette forme
  (un handle, pas « crée-moi quelque chose à lire »).
- **Pont dédié, jamais une extension de `__miaou_text`** (piège 25) : `emit` est
  bâti sur une **seconde** host function, `__miaou_emit`, posée par un
  `ctx.newFunction` distinct et disposée dans le même `try/finally`. Le pont
  d'entrée reste ce qu'il était ; on en ouvre un second, explicitement, pour la
  sortie. Aucun autre pont — un test compte les `ctx.newFunction` de
  `runInQuickJs` pour que l'ajout d'un troisième ne passe pas inaperçu.
- **Bufferisation HOST-side, jamais guest-side.** Chaque `emit(chunk)` marshale
  immédiatement le chunk vers un tableau JS **local à l'appel** (jamais un état
  de module : deux générations concurrentes peuvent exécuter du `js__eval` en
  parallèle, piège 28) ; rien ne s'accumule dans la VM, dont la mémoire est
  bornée par `JS_EVAL_MEM_BYTES` et déjà partagée avec le texte d'entrée — y
  accumuler la sortie recréerait le plafond que la feature existe pour lever. Le
  buffer part ensuite en **un seul** `_appendBlock` : un append par `emit()`
  redonnerait le O(n²) qu'on corrige, simplement déplacé côté host.
- **`runInQuickJs` ne touche pas au stockage.** Elle rend le buffer tel quel dans
  `emitted` ; c'est le handler `js__eval` qui décide d'écrire. La VM reste de la
  plomberie sans dépendance IDB.
- **Flush INCONDITIONNEL** : `emitted` est renseigné sur **tous** les chemins de
  retour — succès, refus de cap, throw guest, timeout, OOM — et le handler écrit
  dans tous les cas. Ce n'est pas une troncature déguisée : la doctrine « refus
  explicite, pas troncature » porte sur le **canal de retour**, pas sur du
  travail déjà produit. 900 lignes émises avant un timeout valent mieux que rien.
- **Écriture partielle : dite au modèle ET à l'utilisateur.** Le flush crée un
  état qu'il faut signaler des deux côtés, sinon on livre en silence un fichier
  qui s'arrête au milieu. Côté modèle, le result texte dit que la ressource est
  **incomplète** et l'invite à la relire avant de reprendre (pas seulement « N
  caractères ajoutés », qui se lit comme un succès). Côté utilisateur, l'ack
  `resource_appended` porte `ok: false` → `ackIsError` le rend rouge, et son
  libellé ajoute « interrompu » **sans retirer** le décompte — contrairement au
  « (refusé) » de `js_eval`/`docs_pack` qui remplace la queue informative : ici
  ce qui a été écrit avant l'interruption est précisément ce qui a été **sauvé**,
  l'effacer cacherait l'information utile. Aucun mécanisme neuf : `ok` était déjà
  dans `ACK_COPY_FIELDS` et `ackIsError` ne branche jamais par `kind`.
- **`ok: false` ne veut pas dire « l'écriture a échoué ».** `_appendBlock` est
  atomique — il écrit tout le buffer ou rien. Ce qui est partiel est le **calcul**
  qui l'a produit. D'où la garde qui compte : `partial` vaut
  `!r.ok && r.reason === 'error'`, **jamais** `!r.ok`. Un refus de cap
  (`reason: 'cap'`) signifie que le code est allé au bout et que seul le retour
  texte a été refusé : l'écriture est **complète**, et la peindre en rouge serait
  un faux positif. Seul l'appelant connaît cette distinction, d'où le paramètre
  passé à `_appendBlock` plutôt qu'une déduction locale.
- **`emit` absent quand `output_handle` l'est.** La primitive n'est PAS définie
  dans le prélude sans handle de sortie : un `ReferenceError: 'emit' is not
  defined` remonte au modèle par le chemin d'erreur guest normal et lui dit
  exactement ce qui manque. Une primitive toujours présente mais no-op
  documenterait un comportement muet qui inviterait à l'appeler sans handle, et
  perdrait le travail en silence. Le prélude `emit` vit donc dans une constante
  **séparée** (`JS_EVAL_EMIT_PRELUDE`), concaténée conditionnellement.
- **`readOnlyHint: false` inconditionnel sur `js__eval`** — l'outil écrit dès
  qu'un `output_handle` est fourni. JSON Schema ne sait pas conditionner une
  annotation à la présence d'un paramètre optionnel, et un hint qui **ment** dans
  un mode d'usage réel est pire qu'un hint légèrement pessimiste dans l'autre.
  L'annotation était `true` depuis le lot L ; c'est une correction, pas un choix
  nouveau.
- **`output_handle` validé AVANT l'exécution** : famille + existence, mêmes
  gardes que `resource__append`. Un handle de sortie invalide échoue sans faire
  calculer la VM pour rien, et sans exposer un `emit()` qui n'aurait nulle part
  où écrire.
- **Adressage par ID DE RECORD, jamais par le handle.** `_appendBlock` reçoit
  `record.id` (le résultat de `resolveHandleRecord`), pas la chaîne fournie par
  le modèle : dans un agent, un `res_…` peut être un **alias** délégué au spawn
  (`resolveDelegatedRecordId`, lot X-1b) qui n'est l'id d'aucun record — le
  relire par handle échouerait. `resolveHandleRecord` reste le résolveur unique
  et c'est **son résultat** qui adresse l'écriture.
- **Agents : déléguer, c'est confier** (décision Julien, 2026-08-31). La table de
  délégation figée au spawn ouvrait un droit de **lecture** sur les ressources
  que le parent a nommées ; depuis le lot Y elle ouvre du même geste un droit
  d'**écriture** — un agent peut `resource__append`/`emit` dans une ressource
  déléguée, et l'écriture atterrit dans le record du parent. Ce droit ne vaut
  que pour une **ressource de session** : la décision ne pesait que les `res_…`,
  alors que la table délègue aussi des pièces jointes et des fichiers de
  bibliothèque, sous le même alias `res_…`. Ceux-là restent en lecture seule
  pour l'agent comme pour le parent (garde de nature ci-dessus). Ce n'est pas un
  élargissement de scope : `agentDelegatedFilesOf` rend `[]` pour toute
  conversation racine, et la table ne contient que ce que le parent a
  explicitement nommé — un alias non délégué reste « introuvable ». Aucun code
  de délégation n'a été modifié par le lot Y ; le comportement est celui dont
  l'append hérite en passant par `resolveHandleRecord`.
- **Ack `resource_appended`** (poussé par `_appendBlock`) : parallèle à
  `resource_stored`, informatif, sans undo, même icône (`ICON_PACKAGE` — c'est la
  même métaphore « ranger dans une ressource », l'action se distingue par le
  libellé). Porte `appendedLen` (caractères **ajoutés**) ET `size` (total après
  ajout) : seul le couple dit ce qui vient de se passer. C'est le **seul** ack de
  l'appel — d'où son entrée dans `ackDownloadTarget`, sans laquelle la ressource
  complétée n'aurait aucune affordance de téléchargement (contrairement à
  `docs__pack`/`docs__extract`, qui laissent `_storeBlock` pousser un
  `resource_stored` porteur du bouton). L'ack `js_eval` d'un run avec
  `output_handle` gagne `outputHandle` et `appendedLen` ; les trois champs sont
  dans `ACK_COPY_FIELDS`, jamais recopiés à la main.

**Ouverture native de documents (lot V, `docs__*`) :**
- `docs__list(ref)` — structure d'un document (membres d'archive, pages et
  sommaire d'un PDF, feuilles d'un classeur, sections d'un document Word, slides
  d'une présentation), **sans en rendre le contenu**.
- `docs__extract(ref, path)` — matérialise **un** membre d'archive en ressource
  `res_…` adressable par `js__eval`.
- `docs__read(ref, selector, as_resource?)` — lecture **par unité** d'un PDF,
  d'un classeur, d'un document Word ou d'une présentation.
- `docs__render_page(ref, page)` — rend **une** page de PDF en image et la montre
  au modèle, pour qu'il la lise avec sa vision (page scannée, OCR trop abîmé,
  schéma ou graphique). Ce n'est pas de l'OCR : MIAOU rend, le modèle lit.
- `docs__pack(handles?, base?, remove?, rename?, name?)` — agrège N ressources
  en **une** archive zip téléchargeable, ou, avec `base`, produit une copie
  modifiée d'une archive existante (zip ou Office) : membres ajoutés,
  remplacés, renommés ou retirés, les autres recopiés sans recompression.

**Le détail est dans `docs/documents.md`** : formats et artefacts CDN, versions
gelées, forme des selectors par format, caps de lecture, table `DOC_READERS`,
descripteurs de bibliothèque, et la ligne de partage `docs.js` / `utils.js`
(lot V-7).

### Édition par passages et empreintes (lot AZ-1)

**Empreinte d'un record.** `record.sha256` (64 hex minuscules) est l'empreinte
de `record.data` tel que stocké, BOM et fins de ligne compris. C'est une
**sortie** de `putResource` (resources.js), point d'écriture unique du store,
jamais une entrée : un écrivain qui recopie un record par `Object.assign` avec
des octets neufs y laisse l'ancienne empreinte, et elle n'est pas crue.
`resolveRecordSha256(record, cached)` prend, dans l'ordre : l'empreinte déjà
calculée pour CE tampon (`_shaByData`, WeakMap dont la clé est l'objet `data`,
posée par `bytesSha256` — donc par l'édition et l'append, qui la calculent pour
la rendre au modèle) ; celle du record en cache sous le même id si ses octets
sont égaux (`sameBytes`) — un renommage ou une description générée relisent le
record dans IDB et reçoivent un tampon NEUF aux mêmes octets, d'où la
comparaison plutôt qu'un test d'identité (F1 (c') de la spec) ; sinon un calcul
(`sha256Hex`, déplacé de mcp-skills.js vers utils.js, ≈ 110 Mo/s sous V8).
`_cacheStoredRecord` (les chargements depuis IDB) mémorise l'empreinte persistée
pour le tampon lu. Angle mort assumé : un écrivain qui muterait `data` SUR PLACE
garderait l'empreinte du mémo ; aucun ne le fait. Un record écrit avant AZ-1
n'en a pas : `recordSha256` la calcule à la première lecture et la pose sur
l'objet du cache, sans écriture IDB (F2).

**En-tête des lectures.** `files__read`, `recall_attachment` et `skills__read`
font précéder un texte d'une ligne `<handle> · <nom> · <taille> · <N lignes> ·
sha256 <hex>` puis d'une ligne vide (`textReadHeader`, `recordReadHeader`,
`skillReadHeader`). Le handle est celui que le modèle a passé, alias d'agent
compris : c'est celui qu'il repassera à l'édition. Les deux notices « trop
volumineux » portent aussi l'en-tête ; images et binaires sont inchangés. Le
bloc d'une pièce jointe texte (`formatTextAttachmentBlock`) porte l'empreinte
dans son descripteur (`… — full content inlined below, sha256 <hex>]`), pour
les blocs NOUVEAUX seulement : sans elle, le modèle devrait rappeler un texte
qu'il a sous les yeux, ce que `ATTACHMENT_DOCTRINE` interdit. Les résultats de
`resource__create`, `resource__append`, de l'`emit` de `js__eval` et de
`resource__edit` se terminent par ` Empreinte : sha256 <hex>.` (`shaSentence`),
phrase à part du descripteur, que d'autres textes persistés partagent (F3).

**Noyau.** `applyTextEdits(text, edits, name)` (utils.js, pur) réimplémente le
contrat d'`edit` du serveur `local` (miaou-mcp-servers, `fswrite.plan_edit`) :
`edits` de 1 à `EDITS_MAX` = 50 entrées `{old, new}`, `old` non vide et différent
de `new`, pas de NUL dans `new` ; chaque `old` jugé contre le texte LU, unique,
sans chevauchement ; CRLF seul normalisé puis remis ; remplacements en un seul
passage ; positions rendues (`spans`) pour le diff d'AZ-2. Écarts : pas de repli
latin-1 (MIAOU ne lit pas le latin-1 comme du texte) ; l'indice « sans les numéros
de ligne » devient « sans l'en-tête de la lecture » (`EDIT_HEADER_HINT_RE`).
`editTextRecord(record, edits, expectedSha, cap, opts)` (resources.js) y ajoute la
garde de nature (`writeRefusalFor(record, 'edit')`, sauf `opts.copy`), l'empreinte
attendue (préfixe `sha256:` et casse tolérés ; un écart ne cite JAMAIS
l'empreinte actuelle, relecture S2-10 de `local`), le texte (`recordIsEditableText`,
sans plafond de lecture), le BOM retiré puis remis, le plafond `MAX_INLINE_BYTES`.
**Vecteurs communs** : `tests/vectors/edit-vectors.json`, copié à l'identique dans
miaou-mcp-servers, joué ici contre `editTextRecord` (`tests/test-edit.js`) et là
contre `plan_edit` (`tests/test_local_edit_vectors.py`) ; chaque côté compare
l'empreinte du fichier à la même constante. Modifier la table = la recopier ET
changer les deux constantes.

**`resource__edit(id, edits, expected_sha256)`**, forme unique, tout requis.
- `res_…` : `_editBlock` pose le cache AVANT l'`await putResource` (pas d'await
  entre lecture et mise à jour du cache), donc une seconde édition du même onglet
  lancée pendant l'écriture lit la nouvelle empreinte et est refusée au lieu
  d'écraser ; un échec d'écriture remet le cache. `_appendBlock` suit le même
  ordre depuis AZ-1 : avant, deux appends concurrents (un agent et son parent sur
  une `res_` déléguée) perdaient le premier sans erreur — reproduit le
  2026-12-20.
- `att-N`, ou l'alias d'agent d'une pièce jointe (F5) : **copie sur écriture** —
  le noyau s'applique à la pièce jointe (empreinte comprise), la version modifiée
  devient une nouvelle `res_` de la conversation de la GÉNÉRATION (`ctx.convId`),
  même nom et type ; le résultat dit « Modifie désormais <res_…> ».
- `skill:<slug>` (`parseSkillRef`, volontairement hors de `classifyHandleRef`) :
  copie sur écriture du corps de la skill, lu dans IDB (`getSkillContent`), par
  `skillEditSource` ; la copie se ramène dans la skill par
  **`skills__replace(slug, from, expected_sha256)`**, qui remplace le corps par
  le texte d'une `res_`, d'une `att-N` ou d'un `file-`, garde nom, description,
  activation et autotrigger, refuse une skill système, et juge l'empreinte de la
  SKILL remplacée (`skillContentSha`, celle de l'en-tête de `skills__read`). Outil
  à part plutôt qu'un `from` sur `skills__write`, dont tout est facultatif.
- `file-…` : refus de forme, en lecture seule (l'édition de la bibliothèque est
  l'objet d'AZ-2) ; l'alias d'un fichier de bibliothèque délégué est refusé par
  la garde de nature.
- Ack `resource_edited` (`resourceEditedAckParts`) : « Ressource modifiée › nom (N
  passages) », ou « Pièce jointe / Skill copiée et modifiée › nom → res_… » ;
  `editsCount` et `copiedFrom` dans `ACK_COPY_FIELDS` ; téléchargeable
  (`ackDownloadTarget`) ; ni diff (F6, comme l'édition de `local`), ni défaire
  (versions en AZ-2).
- Multi-onglets : rien de neuf, `resources-updated` (posté par `putResource`)
  évince la copie de l'autre onglet. La latence du broadcast reste une fenêtre.

**Textes fixés par la mesure** (vrais modèles, 2026-12-20, quatre passages dont Mistral
Medium) :
- une empreinte qui n'a pas la forme de 64 hex reçoit un refus de forme
  (`EXPECTED_SHA_MALFORMED`), jamais « a changé depuis la lecture » (glm en recopiait 29
  caractères) ; `skills__replace` qui reçoit l'empreinte de sa SOURCE le dit ;
- le résultat d'une copie dit qu'elle « contient déjà » le ou les remplacements : « Modifie
  désormais res_… » seul faisait rejouer le remplacement sur la copie ; pour une skill, il
  nomme l'appel `skills__replace` avec l'empreinte de la skill citée ;
- `ATTACHMENT_DOCTRINE` dit comment corriger une pièce jointe texte (son att-N, l'empreinte
  de son descripteur) : sans la phrase, des réécritures complètes par `resource__create` ;
- `skills__write` en modification sans aucun champ est refusé (`skillsWriteChangesNothing`) :
  le merge partiel répondait « Skill modifiée » sans rien changer, et gpt-oss l'appelait
  ainsi trois fois sur trois.

Verify : `verify-resource-edit.mjs` (vraie IDB : empreintes stockées, concurrence,
copie, agent, skill, append concurrent, rechargement, renommage sans recalcul,
autre onglet).

### Lecture de skill imposée avant un outil (`requiresSkill`)

Des doctrines demandent de lire une skill système avant le premier appel à un
outil : `AGENT_DOCTRINE` (skill `agents`, pour `agent__spawn`), `DOCS_DOCTRINE`
(`docs`, pour les `docs__*` natifs) et `JS_EVAL_DOCTRINE` (`js-eval`, pour
`js__eval`). Une doctrine se saute : un modèle a lancé ses agents sans jamais
ouvrir la sienne (mesuré le 2026-09-30). La lecture est donc **imposée** : l'outil
porte `requiresSkill: '<slug>'` dans `TOOLS`, et son handler refuse tant que la
lecture n'est pas constatée.

- **Constat** — `skillReadSince(identity, thread, pendingAcks)` (pur) : un ack
  `skill_read` de l'identité, non en échec, dans le fil APRÈS la dernière frontière de
  compaction (une lecture d'avant n'est plus dans le contexte émis), ou plus tôt
  dans le MÊME lot d'appels (la file d'acks du tour, `sinkOf(ctx).acks`). Le fil est celui de la
  génération appelante quand elle tourne (`toolConvThread`). L'identité est
  le slug d'une skill LOCALE, ou `{ server, uri }` pour une skill servie par un
  serveur MCP ; `ackSatisfiesSkillRead` (pur, mcp-skills.js) tranche, et les
  deux espaces de noms ne se croisent jamais — un ack de skill MCP ne porte pas
  de `slug`, et la lecture d'une skill locale homonyme ne satisfait pas une
  exigence distante.
- **Même lot accepté, pour toutes les skills gardées.** L'appel de ce lot-là a été écrit
  sans la skill, mais un refus ne coûte pas moins qu'un appel écrit à l'aveugle
  qui échoue — le modèle se corrige skill en main dans les deux cas —, et un
  appel à l'aveugle qui réussit ne coûte rien. Pour `agents`, c'est de plus le
  suivi qui importait, pas le premier prompt. Exclure le même lot coûterait une
  manche d'outils (les acks d'une manche précédente rejoignent le fil à chaque
  `onToolAcks`), pas un message utilisateur.
- **Refus** — `skillGateRefusal` : nomme la skill, dit que **rien n'a été fait**
  (le modèle ne doit pas croire son appel passé) et ce que la skill apporte,
  motif lu dans `SKILL_GATE_REASONS` (une entrée par skill, pas par outil). Échec
  MÉTIER poussé par `toolFail` (ack `tool_failed`), pas `isError`.
- **Dans le handler, pas dans `callInternalTool`** — `refuseUnlessSkillRead(name,
  c)`, appelé en tête de chaque handler gardé, sauf `agent__spawn` qui l'appelle
  après sa garde de profondeur : un refus structurel doit passer avant, sans quoi
  un agent qui appelle `agent__spawn` serait envoyé lire une skill (souvent avec
  un outil qu'il n'a pas) pour s'entendre refuser ensuite. Ce qui protège de
  l'oubli, c'est un test QuickJS qui appelle **tout** outil déclarant
  `requiresSkill` sans lecture et exige le refus. Les handlers `docs__*` sont
  async : la garde tourne avant leur premier `await`, son ack est donc dans la
  file au retour synchrone de l'appel.
- **Trousse d'agent** — un outil gardé est inutilisable sans `skills__read`, que
  le parent n'a aucune raison de penser à déléguer : `withSkillReaderIfGated`
  (pur) l'ajoute d'office à la liste validée d'`agent__spawn`, et le retour du
  lancement l'annonce parmi les outils délégués. Les outils DISTANTS délégués
  comptent aussi (troisième argument, `remoteToolDefs()`).
- **Outils distants** — un outil MCP dont le `tools/list` déclare
  `_meta["miaou/requiresSkill"]` (URI du SKILL.md exigé, cf. `docs/mcp.md`
  point 21) est gardé dans la **branche distante de `callTool`**, entre la
  résolution du serveur et `callDocsInflatedRemoteTool` : un outil distant n'a
  pas de handler, et le motif qui place la garde native dans le sien (la
  profondeur d'`agent__spawn`) n'existe pas ici. `mcpRemoteSkillGateRefusal`
  (pur) rend le refus : ack `tool_failed` au nom complet, intent conservé,
  « rien n'a été fait », et les arguments exacts de lecture (`server`, `uri`).
  **Garde ouverte** quand personne ne peut corriger depuis MIAOU : serveur sans
  l'extension, catalogue illisible, skill absente ou invalide. Une skill
  présente mais **non approuvée** bloque, elle, son outil : un geste de
  l'utilisateur la débloque (cf. `docs/skills.md`).
- **Hors périmètre** : `mermaid` (aucun outil, le diagramme sort en texte) ;
  `files-library` (pas imposée : le dépôt et la modification passent sous le
  mode de la bibliothèque, dont la carte porte l'approbation, lot AZ-2) ; les `docs__*` d'un serveur MCP, que la
  doctrine ne vise pas (un serveur qui veut l'exiger le déclare lui-même, cf.
  « Outils distants »).

Aucun texte adressé au modèle n'a bougé dans le contexte fixe : le refus n'existe
qu'en tool result, les doctrines sont inchangées.

## Agents (`agent__*`, lot X-1)

Quatre outils — `agent__spawn`, `agent__status`, `agent__result`, `agent__abort`
— qui permettent au modèle de confier une tâche à une sous-conversation
autonome. Ils partagent une **garde de parenté unique** (`resolveOwnedAgent`,
agents.js), également consommée par la branche agent de `conv__get` : un agent
d'une autre conversation répond **exactement** comme un id inexistant, sans
oracle.

`toolDefinitions(allow, ctx)` a gagné deux paramètres à cette occasion : une
**liste blanche** qui restreint le payload d'un agent aux seuls outils délégués
(ils sont **absents** de `body.tools`, pas « appelables et refusés » ;
`miaou__ask_confirmation` et les `miaou__memory__*` ne sont jamais délégables, cf. `AGENT_EXCLUDED_TOOLS`), et un `ctx` pour les descriptions dynamiques. La
description d'`agent__spawn` est construite à chaque appel parce qu'elle annonce
le niveau de raisonnement courant comme défaut ; ce défaut et son application
côté handler viennent d'**une seule fonction**, `agentDefaultReasoningEffort`.

**La résolution de cette définition dynamique vit dans `exposedTools(ctx)`, pas
dans `toolDefinitions`** (déplacée en X-1e). Dans `TOOLS`, `agent__spawn` porte
`description: ''` et un `inputSchema` vide — sa vraie définition est
`agentSpawnToolDef`. Tant que la substitution se faisait chez l'appelant, le seul
consommateur qui la voyait était le payload modèle : le drawer « Voir les outils
exposés », qui lit `exposedTools()`, affichait `agent__spawn` **sans description
ni paramètre**, comme un outil vide (constat de test Julien, X-1). La fonction
s'appelle `exposedTools` : ce qu'elle rend doit être ce qui est réellement
exposé, pour **tous** ses lecteurs — un consommateur qui doit connaître une
exception pour obtenir la vraie valeur est un consommateur qui l'oubliera.

Doctrine de déclenchement : `AGENT_DOCTRINE`, statique et inconditionnelle dans
`ROOT_SYSTEM_PROMPT` ; mode d'emploi en skill système `agents`. Détail complet :
`docs/agents.md`.

**Regroupement du drawer en sous-namespaces.** Le drawer « Voir les outils
exposés » range les outils internes plats sous `memory__` / `conv__` /
`resource__` via `groupByNamespace` — un **préfixage des noms dans `TOOLS`**,
sans aucun stockage ni table parallèle. Vérifié par
`.claude/skills/run-miaou/verify-tool-namespaces.mjs` : la composition de chaque namespace y est assertée **par noms, jamais par cardinal**
— un compte nu périme au premier outil ajouté (ce qui est arrivé quand
`resource__append` a porté `resource` de trois à quatre) et, plus gênant, ne dit
pas *lequel* manque quand il tombe. Le script couvre aussi l'ordre en trois
familles (MIAOU plat, internes, distants — sans entrelacement) et surtout le
**routage** : un nom sous-namespacé doit rester résolu en interne par
`callTool`, pas expédié vers un serveur MCP.

## Acks d'outils côté client (`tool-ack`, ex-`memory-ack`)

Où vit le code : le côté producteur (file du tour, handlers) est dans
`tools.js`, les purs partagés (`ackIsError`, `ackHasInspectableDetail`,
`ACK_COPY_FIELDS`…) dans `utils.js`, et tout le rendu — table `ACK_KINDS`,
`buildToolAck`/`placeToolAck`, groupe d'acks, inspecteur d'appel, blocs non-texte
d'un résultat distant — dans `acks.js`, séparé d'`ui.js` le 2026-09-25 et chargé
juste après lui.

Mécanisme **générique** couvrant les écritures mémoire, les lectures d'historique
et les appels MCP distants. Chaque handler traçable pousse un descripteur
`{ kind, … }` dans la file d'acks de SA boucle d'outils (`toolAcks()` dans la
partie synchrone, `sinkOf(ctx).acks` après un await ; file globale
`_pendingToolAcks` hors boucle — cf. `docs/generations.md`, « Les registres
pendants ont une file par boucle d'outils ») — `kind` est une clé de la
table `ACK_KINDS` (acks.js), seule énumération des kinds : la lire là-bas. Elle
était recopiée ici et avait perdu dix kinds en route (`resource_appended`,
`about_search`, les `docs_*`, les `agent_*`).
Les hooks `onEarlyAcks()` et `onToolAcks()` (main.js) consomment la file de leur
boucle, reçue dans la charge (`sink`), via `drainToolAcks(sink)`, et injectent des messages
`{ role: 'tool-ack', kind, id?, content?, prevContent?, title?, count?, server?,
name?, error?, resolved?, mime?, size?, attId?, args?, result?, ts?, group?,
assistantText?, intent?, slug?, convId?, message? }` dans `currentThread`.
La whitelist de champs est **unique** : `ACK_COPY_FIELDS` + `copyAckFields`
(utils.js), partagée par les quatre sites de copie (`onToolAcks`/`onEarlyAcks`
dans main.js pour le rendu live, `openConversation`/`persistCurrent` pour la
persistance). Ajouter un champ à un `kind` = **une ligne** dans
`ACK_COPY_FIELDS` — historiquement trois copies manuelles divergentes, un champ
oublié était silencieusement perdu au premier rendu live ou à la première
réouverture (piège payé avec `convId`/`slug`). `error`/`resolved` sont copiés
en sémantique truthy, les autres champs en présence (`!= null`).

Les champs `args` (objet d'arguments), `result` (résultat aplati par
`flattenToolResult`), `ts` (epoch ms de l'appel), `group` (id partagé par
tous les tool_calls d'un même tour modèle) et `assistantText` (texte produit
par le modèle au même tour que les tool_calls, rare) sont **les champs de
réinjection cross-turn** — voir `expandThread` ci-dessous. Ils sont posés
par le hook `onEnrichLastAck` (main.js), appelé après chaque outil par api.js,
et doivent être préservés par `persistCurrent` / `openConversation`.
`intent` (texte de `miaou_intent`) était d'abord réservé à `mcp_call`
(rendu à deux niveaux, cf. `renderLabel`/`renderIntentTwoLevel` ci-dessous) ;
il est désormais capturé pour **tous** les outils internes aussi (`callTool`,
tools.js, branche `miaou`/nue) via `updateLastPendingToolAck` — extrait des
args **avant** le strip de `miaou_intent`, attaché au dernier ack en attente.
Cas particulier : un handler qui pousse son ack **après** résolution d'une
Promise (ex. `skills__read`) ne peut pas être enrichi avant que cette Promise
ne se résolve — `callTool` attend donc cette résolution dans ce cas précis
avant d'attacher `intent`.
Certains modèles abrègent le nom en `intent`. Les outils internes ne valident
pas leurs arguments et l'ignorent sans rien dire (l'ack reste alors sans
intention) ; un serveur MCP qui refuse les arguments inconnus le rejette dans
un texte de validation brut. Si le résultat d'un outil distant est en erreur,
que l'appel portait `intent`, que le schéma de l'outil ne le déclare pas et
que le traçage est actif, `callTool` ajoute en bloc texte à part une note qui
renvoie vers `miaou_intent` (`misnamedIntentNote`, utils.js ;
`withMisnamedIntentNote`, tools.js). Rien n'est renommé : les arguments
partent tels quels, et un appel réussi ne reçoit aucune note.

`toolDefinitions` place `miaou_intent` en PREMIÈRE propriété de chaque schéma
et l'ajoute à son `required`. Ce sont ces deux gestes, et non la doctrine, qui
le font remplir aux modèles qui l'omettaient : sondé le 2026-12-19 sur le
contexte réel, GLM 5.3 Flash passe de 54 % à 100 % des appels, Qwen 3.8 27B de
90 % à 98 %, gpt-oss-120b de 94 % à 100 %. Gemma 4 31B et Mistral Medium 3.5
restent à 100 %. Chacun seul ne suffit pas : en tête sans `required` fait
moins bien que le témoin chez Qwen et GLM, et `required` seul laisse GLM à 82 %.
Le serveur ne voit jamais ce `required` : `miaou_intent` est retiré des
arguments avant le dispatch, et le schéma déclaré par le serveur reste intact.

Rendu : `mcp_call`, `conversation_list`, `skill_list`, `conversation_read` et
`skill_read` partagent tous le même rendu à deux niveaux quand `m.intent` est
présent — intention en langage naturel (niveau 1, visible) + détail technique
(niveau 2, replié par défaut derrière un chevron `mcp-chevron`), via le helper
`renderIntentTwoLevel(el, intent, detailText, detailBuilder?)` (acks.js). Sans
intent, chaque kind retombe sur son rendu simple d'origine (texte brut ou
breadcrumb direct pour `mcp_call`). La classe `has-intent` (icône alignée en
haut, pas centrée) s'applique dès que `m.intent` est présent, quel que soit
le kind — pas seulement `mcp_call`.
`conversation_read` va plus loin : son détail replié rend le titre de la
conversation sous forme de lien cliquable (`.ack-conv-link`, `onclick =>
openConversation(m.convId)`), donc `convId` doit être renseigné par le
handler (`conv__get`, tools.js) et préservé dans toutes les whitelists
de champs (voir avertissement ci-dessus).

### But d'une suite d'appels : l'étiqueteur d'étapes (lot AW)

Une bulle qui enchaîne plusieurs appels est découpée en étapes nommées
(« Recherche des offres », « Lecture des conditions ») : en-tête au-dessus de
l'ack visible en compact, intertitre et retrait par étape en liste, badge
« n buts · m étapes » dès deux étapes, suffixe du placeholder du composer
pendant les phases d'outils. À l'écran le mot est « but », parce que « étape »
y désigne déjà UN appel (badge « n étapes ») ; dans le code, c'est l'étape.

**Ce n'est pas le modèle qui travaille qui les nomme.** Le lot a d'abord posé
une propriété `miaou_goal` sur chaque schéma (comme `miaou_intent`), puis un
outil d'étape dédié, puis un plan avec rappel : sur quatre modèles et environ
250 runs, aucun ne tient un intitulé d'étape d'un appel à l'autre (ils
écrivent un « pourquoi » par appel, ou reformulent la demande). Rien n'est donc
demandé au modèle : ni propriété, ni doctrine, ni outil, et le contexte de la
conversation est inchangé.

**MIAOU nomme lui-même, tour par tour.** À chaque frontière de tour d'une
conversation racine, `noteToolTourForSteps` (main.js) chaîne une requête
`generateStepLabels` (api.js) : `silentCompletion`, prompt `STEP_LABEL_PROMPT`,
modèle de la génération, sans outils, bornée par `STEP_LABEL_TIMEOUT_MS`. Elle
part pendant que les outils du tour s'exécutent. Ce qui lui est soumis vient de
`stepLabelPlan` (utils.js, pur) : la demande, les étapes déjà nommées de la
bulle avec leurs derniers appels, puis le tour qui commence (et les tours
précédents restés sans étiquette, typiquement un premier tour d'un seul appel,
qui n'est jamais soumis seul). Chaque appel y est une ligne « outil — intention
», ou les valeurs de ses arguments sans intention (`stepLabelCallLine`). Elle
répond une ligne par tour, « = » ou un intitulé, lue par `parseStepLabels`.
Pas de requête quand la bulle compte moins de deux appels : une étape d'un seul
appel ne s'affiche pas.

**Donnée.** L'étiquette est posée par `applyStepLabels` (main.js, seul point
d'écriture en génération) sur le champ `goal` des entrées d'ack du tour
(`ACK_COPY_FIELDS`), y compris un ack MCP peint avant de connaître son `group`
(tout ack poussé depuis la frontière du tour en est). C'est cette donnée
persistée que segmentent `ackGoalSegments` (règles dans son en-tête) et
`composerToolGoal`, en live comme au reload. Fin de génération :
`settleStepLabels` attend une requête en vol (`STEP_LABEL_SETTLE_MS`), réécrit
la conversation si une étiquette est arrivée après sa dernière écriture, puis
ferme l'étiqueteur ; une étiquette plus tardive est ignorée, pour que l'écran
reste ce qui est persisté. Un étiquetage raté laisse le tour hériter de
l'étape courante.

**Rattrapage.** `maybeBackfillStepLabels`, appelé par `openConversation`,
nomme les bulles d'au moins deux appels sans étape d'une conversation plus
ancienne (`stepBackfillBubbles`), une requête par bulle, en arrière-plan, et
écrit dans le record réchauffé puis relu (piège 29). Pas de drapeau sur la
conversation : une bulle nommée l'est pour de bon, et une bulle dont
l'étiquetage en direct a échoué est rattrapée à la prochaine ouverture. Une
conversation n'est tentée qu'une fois par session.

**Réglage `toolSteps`** (« Buts des appels d'outils », défaut actif),
indépendant d'`intentTracing` : sans intentions, l'étiqueteur lit les
arguments. Coût : une requête de quelques centaines de tokens par tour d'une
bulle d'au moins deux appels, hors du contexte de la conversation (mesuré au
lot : ~550 tokens d'entrée). Sur un serveur local à un seul emplacement, elle
s'intercale entre deux tours de la génération et peut évincer son cache KV
(piège 16) : c'est la raison d'être de l'interrupteur. Les agents ne sont pas
étiquetés en direct (seuls `dispatchSend` et le réveil d'une conversation
racine appellent l'étiqueteur) ; le rattrapage les nomme si on ouvre leur fil.

Non-régression : `verify-ack-goals.mjs` (rendu compact et liste, génération
stubée avec étiqueteur, payload sans aucune trace d'étape, reload, réglage
coupé, rattrapage — y compris d'une bulle à deux étapes restée en compact, dont
l'ack visible ne porte pas l'étiquette) et les tests QuickJS de
`ackGoalSegments`, `stepLabelPlan`, `parseStepLabels`, `stepBackfillBubbles`.

### Téléchargement de la ressource désignée par un ack (lot V)

Quatre kinds d'ack désignent un fichier récupérable : `resource_stored`,
`resource_presented`, `attachment_recalled`, et `resource_appended` (lot Y —
seul ack de son appel, donc porteur du bouton, cf. « Écriture incrémentale »).
Chacun porte un bouton icône
`.ack-dl` placé après le label et avant `undo` (c'est une action sur la **cible**
de l'ack, pas sur l'ack).

**Prédicat unique : `ackDownloadTarget(m)`** (utils.js, pur, testé). Seule source
de vérité de « cet ack désigne-t-il une ressource téléchargeable ? » — ne jamais
réécrire une liste de kinds ailleurs. Il renvoie une **cible typée**, pas un id
nu, parce que les deux familles ne se résolvent pas par la même clé :

| `by` | clé | résolution |
|---|---|---|
| `'resource'` | `id` | cache session, **puis** `getResource` (IDB) |
| `'attachment'` | `attId` + `convId` | `getCachedRecordByAttId` — cache session **seul** |

L'asymétrie est structurelle : il n'existe pas d'accès IDB indexé par `attId`.
Le cache étant peuplé par `loadConversationResources` à l'ouverture de la
conversation, le cas nominal est couvert ; sinon dégradation gracieuse
(`markAckDlUnavailable` : bouton inerte, jamais retiré du DOM — l'ack reste vrai,
la ressource *a* été enregistrée).

**Pourquoi sur l'ack et pas seulement sur le bloc.** Les blocs rendus sous un ack
portaient déjà des affordances de téléchargement (`renderBinaryBlock`, le chrome
de `decoratePre`, la lightbox), mais seulement **quand un bloc est rendu** — ce
qui laissait trois trous : `resource_stored` de classe `inline` (aucun bloc),
`resource_stored` binaire en live (bloc délégué à `placeToolBlocks`), et
`attachment_recalled` non-image. Cas le plus visible : un CSV produit par un
outil part en `store_inline_from_bytes`, dont le bloc est **délibérément retiré**
de la file d'affichage (`retainPendingToolBlocks`, resources.js — on ne veut pas
afficher un blob destiné à `js__eval`). L'ack était alors le seul témoin, sans
aucun moyen de récupérer le fichier. Le bouton sur la ligne d'ack comble ce trou
sans revenir sur cette décision.

**Nommage : `resourceDownloadName(name, mime)`** (utils.js, pur, testé). Le nom
d'une ressource est d'origine **modèle ou outil** — potentiellement vide, absurde
ou sans extension, contrairement à un attachment utilisateur issu d'un vrai
fichier. D'où une extension dérivée du **mime** (`mimeExt`, table `MIME_TO_EXT` +
replis génériques `image/<x>` et `+xml`/`+json`), et non d'un langage de fence
comme `sanitizeDownloadName`/`langExt`. Les deux nommeurs partagent désormais
`sanitizeFileStem` (assainissement sans suffixage) et `hasFileExt` : l'ordre
compte, assainir **avant** de suffixer — sur un nom réduit à des points (`'...'`),
suffixer d'abord produit `'....csv'`, que le strip de points de tête ramène à
`'.csv'`, un fichier caché. Limite assumée : on suit le mime déclaré, donc un CSV
annoncé `text/plain` par le modèle se télécharge en `.txt` (le nom du record
prime s'il porte déjà l'extension).

**`sanitizeFileStem` coupe la query string et le fragment** (`?…`, `#…`) avant
tout le reste. Le nom d'une ressource web est le dernier segment de son URL
(`r.uri.split('/').pop()`, `extractResultParts`) : pour une image Unsplash, cela
donne `photo-1537…?fm=jpg&q=60&…&ixlib=rb-4.1.0&ixid=…`. Sans la coupe, deux
défauts — la query part dans le nom du fichier téléchargé, et surtout le `.1.0`
d'un `ixlib=rb-4.1.0` fait répondre **vrai** à `hasFileExt`, donc l'extension du
mime n'est jamais ajoutée : l'image se télécharge sans `.jpg` (observé en prod).
La coupe est dans le cœur d'assainissement **partagé**, donc les deux nommeurs
et les deux boutons (fil et inspecteur, qui appellent tous deux
`downloadAckResource`) en bénéficient par construction. Elle vaut aussi pour les
ressources **déjà stockées**, dont le `name` porte l'URL entière — c'est
précisément pourquoi elle est au nommage et pas seulement à la dérivation.
`extractResultParts` coupe **aussi** à la source, pour que le nom affiché dans le
fil et l'inspecteur soit propre lui aussi ; `originUrl` conserve l'URL complète,
la traçabilité n'est pas perdue. Un chemin finissant par `/` retombe sur le repli
`'resource'`, jamais un nom vide.

**Absent des exports** (piège 21) : un HTML standalone n'a ni IDB ni globals
MIAOU. Le bouton est construit dans `buildToolAck` (chemin DOM live) uniquement ;
`formatToolAcksHtml` est inchangée.

**Vérification :** `.claude/skills/run-miaou/verify-resource-download.mjs`
couvre les deux surfaces derrière le nommeur unique — la
bibliothèque d'un Espace et les acks de conversation — avec leurs contre-exemples :
un ack sans `id` ne porte aucune icône, une ressource inline n'expose jamais son
contenu (le bouton est le seul accès), une ressource supprimée garde son bouton
mais inerte (l'ack reste vrai), et le CSV annoncé `text/plain` se télécharge bien
en `.txt` — la limite assumée ci-dessus, tenue par une assertion plutôt que par un
commentaire.

### Lien d'autorisation sur un ack refusé (campagne AB)

**Troisième affordance conditionnelle d'un ack**, après le téléchargement et la
loupe, et bâtie sur le même patron : un prédicat unique et pur dans `utils.js`,
jamais un test de `kind` ni de code dans `buildToolAck`. Le contrat serveur
(`error.data.code === "AUTHORIZATION_REQUIRED"`) est décrit dans `docs/mcp.md`
point 15 ; ce qui suit ne couvre que le rendu.

**Prédicat : `ackAuthorizationTarget(m, mcpServerUrl)`** → `{url, origin,
upstream}` ou `null`. Cible typée et non booléen, pour la même raison que
`ackDownloadTarget` : le consommateur a besoin de l'origine à afficher, et un
booléen l'aurait forcé à re-parser l'URL — deux formules d'analyse là où il en
faut une. **Les deux** champs `errorCode` et `authorizationUrl` sont requis : le
code seul dit qu'il faut autoriser sans dire où, l'URL seule ne distingue pas un
refus d'une erreur ordinaire.

`authorizationUrl` prend **deux formes** depuis la campagne AB : un chemin
relatif (ce que publie `mcp_proxy` désormais) ou une URL absolue (acks déjà
persistés, serveur non-proxy). Chacune a **sa** garde — la relative passe par
`composeAuthorizationUrl` avec l'origine du serveur configuré, l'absolue par
`authorizationUrlOrigin`, qui reste la garde des URL venues du réseau. Le second
argument est cette origine, résolue par `_ackMcpServerUrl` (acks.js, impure) depuis
le champ d'ack `mcpServer` — le **nom** du serveur, jamais son URL : celle-ci est
relue dans la config à chaque affichage, pour qu'un ack rouvert des mois plus
tard pointe là où le proxy est aujourd'hui. Serveur non résoluble et chemin
relatif → **pas de lien** : une affordance ne se devine pas.

**Seule affordance de fin d'ack rendue en TEXTE et non en icône** (le lien de
page, section suivante, vit dans le libellé et non dans cette colonne). Ses voisines
(`.ack-dl`, `.ack-inspect`, `.ack-open-agent`) agissent *sur* l'ack ou sa cible
et se lisent d'un pictogramme ; celle-ci
**sort de MIAOU** vers un tiers, et l'origine doit être lisible avant le clic —
ce qu'aucune icône ne porte. La clé (`ICON_KEY`, métaphore réservée) est **dans**
le lien et non à côté : une seule cible de clic. L'origine, elle, n'est pas
cliquable (information, pas seconde cible) et n'est **jamais tronquée par
ellipse** — un nom d'hôte coupé en son milieu est ce qu'une adresse trompeuse
exploiterait.

**Couleur** : `--accent` alors que l'ack est en erreur (`--err-soft`). C'est la
sortie de l'impasse, pas une aggravation du constat ; le teinter comme l'erreur
le ferait lire comme une partie du verdict. Souligné **au repos**, contrairement
à `.ack-conv-link` qui peut s'en remettre au survol parce qu'il hérite sa
couleur : ici c'est le seul élément cliquable d'une ligne rouge.

**Construction DOM stricte** : `href` posé par **propriété**, jamais par template
string — cette URL vient du réseau, et l'interpoler la mettrait sur un chemin
string→HTML, c'est-à-dire la voie que le piège 21 réserve à `formatToolAcksHtml`.
`rel="noopener noreferrer"` (couper `window.opener`, et ne pas annoncer au
serveur d'où vient le clic). `appendChild(createTextNode(...))` pour le libellé,
car `textContent` effacerait l'icône insérée juste avant.

**Rétro-application, comme la loupe.** Un ack MCP est peint par `onEarlyAcks`
**avant** le round-trip, donc avant que le refus n'existe :
`refreshAckAuthorizationAffordance(node, entry)` le fait apparaître depuis
`onToolAcks`, en même temps que l'état d'erreur. Doctrine du piège 28 respectée :
la donnée est mutée **toujours** (via `copyAckFields`, whitelist unique), le nœud
n'est peint que s'il existe — une génération détachée verra l'affordance au
rendu à l'attache, le prédicat étant relu à ce moment-là.

**Absent des deux exports** (piège 21), comme ses deux voisines : un HTML
standalone circule, et un lien d'autorisation externe cliquable y serait sans
contexte ni fraîcheur. `_formatToolCallHtml`/`_formatToolCallMd` énumèrent ce
qu'ils émettent et n'en font rien — épinglé par un test qui vérifie **aussi** que
l'ack lui-même est bien rendu, sans quoi les assertions négatives passeraient sur
un export vide.

### « Saisir le mot de passe » sur un ack refusé (lot AU)

Même patron que le lien d'autorisation : prédicat unique et pur
`ackSecretTarget(m, cardExists)` (utils.js) → `{ server, upstream }` ou `null`,
lu par les deux chemins de rendu (`buildToolAck` et
`refreshAckAuthorizationAffordance`, qui pose l'affordance après le
round-trip sur un ack peint tôt), jamais un test de code dans le rendu. Requis :
`errorCode === 'SECRET_REQUIRED'` et `mcpServer` d'une carte qui existe encore
(résolu par `_ackSecretTarget`, impure). Marqueurs posés par
`applySecretRefusal` (mcp.js), les mêmes champs d'ack que le refus
d'autorisation, retirés ensemble par `clearAuthorizationRefusal` au rejeu
réussi. **Un bouton, pas un lien** : l'action reste dans MIAOU, elle ouvre la
carte du serveur (`openMcpServerCard`), où sont le formulaire et les services
en attente ; même puce et même place que le lien d'autorisation (classes
`ack-authorize ack-secret`). Absent des exports, comme ses voisines. Contrat et
rejeu : `docs/mcp.md`, point 23.

### Lien vers la page visée

**Prédicat : `ackPageLink(m)`** (utils.js, pur, testé) → `{url, domain}` ou
`null`. Critère de FORME, jamais une liste d'outils — le même que la provenance
« consultée » de `webSourceRegistry` : tout ack dont `args.url` est une URL
http(s). Refus de tout caractère ≤ 0x20 (un espace ou un saut de ligne masquerait
à l'œil ce que le navigateur ouvre) et d'une autorité vide. Le libellé est
`webRefDomain` — l'hôte réel sans `www.`, userinfo et port retirés, le même que
celui des pastilles de source : `https://banque.test@ailleurs.test` s'affiche
`ailleurs.test`. Un ack en erreur garde son lien (c'est bien cette page qui a été
demandée). `args` et non `webMeta.canonical_url` : le lien dit ce que le modèle a
demandé, pas où la redirection a mené.

**Rendu** (`refreshAckTail`, acks.js) : ` · domaine` en queue de la ligne
technique — le détail replié (`.mcp-breadcrumb-detail`) quand l'ack a un intent,
la ligne unique sinon ; hors de `.mcp-intent-row`, donc le clic ne replie rien.
Précédé de la favicon de `webMeta` quand elle est là, sinon de celle que le
registre des sources (`webSourceRegistry`, via le mémo de vue
`displayedWebSources`) connaît pour la **même page** — un `fetch_read` qui
poursuit la lecture ne publie pas de `webMeta`, l'appel qui a ouvert la page
l'a fait. Par page normalisée et jamais par domaine : une icône ne se devine pas
depuis une page voisine. Revalidée par `isSafeIconSrc` à l'affichage comme pour
les pastilles ; absente, aucune icône (pas de globe : le domaine dit déjà où
mène le lien). Nouvel onglet, `href` et
`src` par propriété, `rel="noopener noreferrer"`, URL complète en infobulle.
Couleur héritée, donc souligné au repos (trait fin et pâli). **Absent des deux
exports**, comme les affordances de fin d'ack : `_formatToolCallHtml` ne passe
pas par `buildToolAck`.

**Moteur de recherche** : même fonction, même queue de ligne, après le lien de
page — ` · moteur : <nom>` quand l'ack porte `searchEngine` (lu dans
`_meta["miaou/search"]` d'un `search`/`image_search` de `mcp_web`, cf.
`docs/mcp.md` point 19). Texte nu en `textContent`, conteneur `.ack-engine`
retiré et reposé à chaque appel comme `.ack-page`. Absent des exports pour la
même raison.

**Idempotente et rappelée, comme la loupe.** Un ack MCP est peint par
`onEarlyAcks` avant que `args` n'y soit posé, et `webMeta` n'arrive qu'avec la
réponse : sans rappel, le lien n'apparaissait qu'après un rechargement. Elle est
donc rappelée par `markEarlyAckPending` (args) et `settleEarlyAckPending`
(webMeta), et après les deux re-rendus du libellé de la rétro-application
d'erreur, qui l'effaçaient. Le lien vit dans un conteneur `.ack-page` retiré puis
reposé à chaque appel.

### Échecs d'outils : `tool_failed` et `toolFail()`

**Tout échec d'un outil natif pousse un ack.** Un handler qui sort en erreur ne
retourne JAMAIS sa chaîne nue : il passe par `toolFail(toolName, message)`
(tools.js), qui pousse un ack `{ kind: 'tool_failed', name, message, error: true }`
**et** renvoie le message — le site d'appel reste une ligne
(`return toolFail('memory__update', 'Souvenir introuvable.')`).

Le retour est la chaîne **inchangée** : le tool result envoyé au modèle est
byte-identique à ce qu'il était avant l'introduction de ces acks (aucun effet sur
le comportement du modèle ni sur le KV cache). Un ack est une trace **purement
UI** — son contenu n'entre jamais dans le contexte. `toolFail` ajoute le préfixe
`miaou__` en un seul endroit ; les sites d'appel passent le nom **nu** du handler.

Historiquement, ces échecs étaient **totalement invisibles** : le handler faisait
`return 'Souvenir introuvable.'` sans pousser d'ack. Le modèle recevait bien
l'erreur en tool result, mais l'appel n'apparaissait nulle part dans le fil (pas
un ack blanc — *aucun* ack), et il **disparaissait aussi de la réinjection
cross-turn** (`expandThread` ne réinjecte que les acks réinjectables, cf.
`ackIsExpandable` — à l'époque : les porteurs d'`args`) : au tour
suivant le modèle ne voyait plus qu'il avait essayé et raté, ce qui l'invitait à
retenter à l'identique. Corollaire réglé au passage : `onEnrichLastAck`
(sans `minLength`) enrichissait alors l'ack de l'outil **précédent** du même tour
avec les `name`/`args`/`result` de l'outil échoué — même famille que la garde de réentrance.

**Depuis le lot AW, la règle est structurelle.** Corriger site par site ne
garantissait rien : `agent__abort` sur un agent déjà terminé rendait sa chaîne
sans ack, et l'écrasement de l'ack précédent était revenu. `callTool` (tools.js,
branche interne) compare la file à sa longueur d'avant l'appel. Si le handler
n'a rien poussé, une fois sa Promise résolue s'il en rend une, `callTool` pose
un ack neutre `{ kind: 'tool_called', name }`. Cet ack ne s'affiche ni comme un
succès métier ni comme un échec : il porte l'intention s'il y en a une, et le
nom de l'outil. C'est un filet, pas un rendu à viser : un handler doit toujours
pousser l'ack qui décrit ce qu'il a fait. `agent__abort` sur un agent terminé
pousse donc un `agent_status`, puisque rien n'a été interrompu.

Deux nuances à connaître avant d'ajouter un site d'échec :

- **Échec métier ≠ échec technique.** Les échecs métier (« Souvenir introuvable »)
  ne sont **pas** des `isError` : le modèle doit pouvoir se corriger sans que la
  boucle d'outils soit coupée. Les trois `isError` de `callInternalTool` (outil
  inconnu, throw d'un handler = bug) poussent eux aussi un `tool_failed` — avant,
  le plus anormal était le plus muet : un plantage JS ne laissait aucune trace.
- **La borne de répétition pousse aussi un `tool_failed`.** Quand `callCounts`
  (api.js, piège n°3) refuse un tool_call identique au-delà de
  `TOOL_REPEAT_MAX`, aucun handler ne tourne — donc aucun ack par
  le chemin normal. `pushRepeatLimitAck(name, message)` (tools.js) pousse la
  trace : même forme que `toolFail`, mais `name` arrive déjà canonique (nom
  exact du tool_call, interne ou distant) — pas de préfixe ajouté. api.js
  enchaîne avec `onEnrichLastAck` (args/result/ts/group) pour la fidélité
  reload/export.
- **Échec APRÈS le push d'un ack : marquer, ne pas repousser.** Si le handler a
  déjà poussé son ack métier et échoue ensuite (seul cas actuel : `files__read` sur
  une image, modèle sans vision — le fichier a bien été lu, c'est sa *présentation*
  qui échoue), ne pas appeler `toolFail` (il pousserait un SECOND ack : le fil
  afficherait « fichier lu » puis « échec » pour un unique appel). Marquer l'ack
  existant : `updateLastPendingToolAck({ error: true })` — il vire au rouge en
  gardant sa trace. Même logique pour `js__eval`, dont les échecs d'exécution
  (cap, throw guest) gardent leur ack `js_eval` porteur du code et de `ok: false` ;
  seules ses sorties *précoces* (avant exécution) passent par `toolFail`.

Les **échecs MCP distants** ne passent pas par `toolFail` : ils gardent leur kind
`mcp_call` (avec son breadcrumb) et sont colorés via `error`, posé par
`callRemoteTool`. Dans tous les cas, la couleur est décidée par le prédicat unique
`ackIsError` (voir Rendu ci-dessous).

La table `ACK_KINDS` (acks.js) est **l'unique source de vérité** : par kind,
un `label(m)` (texte brut), une capacité d'annulation `undo` (fonction
`(id) => void`, ou **`null`** = variante informative), une icône SVG statique,
optionnellement `renderLabel(m, labelEl)` pour les kinds nécessitant un rendu DOM
riche (rendu à deux niveaux via `renderIntentTwoLevel`, breadcrumb `<code>` pour
`mcp_call`, lien cliquable pour `conversation_read`), et optionnellement
`expand(m, containerEl)` pour les kinds avec contenu dépliable au clic (chip
« voir »/« masquer » avec rendu paresseux).
`buildToolAck` appelle `spec.renderLabel` si présent, sinon `label.textContent` ;
si `spec.expand` est présent et `!m.resolved`, ajoute le chip expandable.

> **⚠️ `expand` est DORMANT / non branché (audit F, 2026-07-10).** Aucune
> entrée d'`ACK_KINDS` ne définit `expand:` → le bloc correspondant de `buildToolAck` (acks.js)
> ne s'exécute **jamais**, les classes `.ack-expand`/`.ack-expand-content` n'ont
> aucun style CSS, et `presentResourceFromChip` (acks.js, le `spec.expand` attendu)
> n'est appelée nulle part. Chaîne à moitié écrite puis jamais câblée, **conservée
> sciemment** comme jalon d'une feature « déplier une ressource stockée depuis son
> ack ». Pour l'activer : poser `expand: presentResourceFromChip` sur le spec
> `resource_stored` ET styler `.ack-expand*`. Ne pas la croire vivante en lisant
> le code.
Ajouter un outil traçable = ajouter une ligne à `ACK_KINDS`, pas toucher au renderer.

**Séparateur « Action › cible ».** Les acks sans intent affichent leur libellé en
deux temps, séparés par un chevron coloré (`.ack-sep`, `›`) et non par un
deux-points littéral — `appendAckSep` pose le nœud, tous les kinds concernés
passent par lui. Vérifié par `.claude/skills/run-miaou/verify-ack-sep-chevron.mjs` : chaque kind porte bien un `.ack-sep`, plus aucun `" : "` littéral
ne subsiste dans les libellés, et **tous les séparateurs partagent la teinte
accent** — la couleur est mesurée sur le rendu, pas supposée depuis la feuille.
Le script garde au passage la taille lisible affichée par `resource_stored`, qui
passe par `humanSize` (unité **française**, « Ko ») et non `modelSize`
(« KB », figé pour les descripteurs adressés au modèle, cf. resources.js) : deux
formateurs, deux publics, et l'ack est une surface d'interface.

- **Rendu** : `buildToolAck(m)` (acks.js) construit en `createElement` + `textContent`
  pour toute donnée modèle (label/title/content) ; `innerHTML` réservé à l'icône
  SVG author-controlled. La classe `ack-error` est ajoutée si **`ackIsError(m)`**
  (utils.js, pure) — prédicat UNIQUE partagé avec les deux exports
  (`_formatToolCallMd`/`_formatToolCallHtml`), qui couvre **deux** signaux jamais
  fusionnés dans l'objet persisté : `m.error === true` (appel MCP distant en
  erreur, posé par `callRemoteTool`) **ou** `m.ok === false` (`js__eval` : refus de
  cap ET plantage guest). Ce second signal existe parce que, côté modèle, ces deux
  cas ne sont volontairement **pas** des `isError` (result texte cadré, pour laisser
  le modèle se re-cibler sans couper la boucle d'outils) : l'échec n'est donc porté
  que par l'ack. Tester `m.error` seul laissait les `js__eval` en échec en blanc ;
  tester `!m.ok` serait un faux positif sur tout ack ne portant pas le champ, d'où
  la comparaison stricte à `false`. L'action « annuler » (kinds undoables uniquement) est liée par
  `addEventListener` → `undoToolAck(entry, wrap)` (main.js), qui dispatche via
  `ACK_KINDS[kind].undo(entry)`. Les trois kinds de
  souvenir passent par `undoMemoryAck` (memory.js) : annulation de l'entrée de
  journal `journalId`, gardée par l'état actuel du souvenir ; un refus se dit sur la
  ligne et l'ack n'est pas marqué « annulé » (cf. `docs/memory.md`). **Pas de
  lookup par `id`** : un create et un delete du même souvenir partagent `entry.id`,
  donc le handler reçoit l'entrée et le nœud DOM exacts (closure de `buildToolAck`) ;
  `entry.id` ne sert qu'à l'opération mémoire.
- **Ack de souvenir** (`memoryAckText`) : destination, portée, et « ancien » → « nouveau ». Sans
  `scope`, c'est un ack d'avant la portée, qui garde son libellé. Une proposition pour le profil ajoute
  une ligne dessous, avec « accepter » et « refuser » (`syncMemoryProposalRow`). Les exports disent
  l'issue (`memoryProposalExportText`) : le résultat de l'outil y dit encore qu'elle attend.
- **Placement = provenance, DANS la bulle** : les acks s'affichent à l'intérieur
  de la bulle assistant (`.msg.assistant`, colonne flex), **entre l'en-tête**
  (`.meta` : icône + nom du modèle) **et le corps** (`.body` : patienteur puis
  réponse). Helper unique `placeToolAck(wrap, entry)` (acks.js) : `insertBefore(node,
  wrap.querySelector('.body'))`. Ordre à l'écran : icône+modèle → acks (au fil des tours) →
  patienteur → réponse. `resetAssistant` ne touchant que `.body`, les acks survivent
  à la reprise d'attente entre tours. **Reload** :
  `renderThread` tamponne les acks (qui précèdent l'assistant dans `currentThread`,
  ordre `[user, …acks, assistant]`) et les replace dans la bulle assistant suivante
  via `placeToolAck` ; repli en blocs autonomes s'ils ne précèdent pas un assistant.
- **Repli à deux étages (ticker, brief N) — LIVE-ONLY.** `placeToolAck` route
  chaque nœud `.tool-ack` vers un groupe (`wrap._ackGroup`, acks.js), créé
  paresseusement au 1er ack de la bulle et posé **avant** `.body`, transparent
  tant que `count < 2` (pas de re-parent au franchissement du seuil). État pur
  testable QuickJS : `ackGroupReduce(state, action)` (`arrive` / `toggleMode` /
  `toggleSlot`), dérivées `ackGroupIsCompact`/`ackGroupCount`/`ackGroupVisibleAck`.
  Compact : un slot montre le dernier ack, arrivée animée en ticker vertical
  (`transform: translateY`, jamais de layout) sauf reduced-motion (dry swap).
  Liste : tous les acks empilés (`.ack-list`, rebuild depuis `state.acks` à
  l'ouverture — un ack a pu arriver pendant que le groupe était compact, donc
  jamais append à `.ack-list` sur le moment), chevrons individuels inchangés
  (`renderIntentTwoLevel`). Un seul badge pilule persistant (« N étapes » /
  « ▴ N étapes », `aria-expanded`), toggle animé par agrandissement/repli
  vertical SIMULTANÉS des deux panneaux (`animateGroupPanelSwap`, appelée
  APRÈS `renderAckGroup` — le sortant garde son contenu DOM intact sous
  `hidden`, le mode compact ne vide jamais `.ack-list`) : hauteur du sortant
  mesurée AVANT le re-render, les deux `height` animées dans le même rAF
  (jamais de séquencement repli-puis-agrandissement, qui laissait voir un
  flash de groupe vide). Transition posée seulement pendant l'anim, jamais en
  permanence. Indépendant du ticker, sauté si reduced-motion. Expansion du slot
  (`slotExpanded`) synchronisée par délégation de clic sur `.ack-slot`
  (`renderIntentTwoLevel` garde son toggle DOM self-contained, inchangé) — hérite
  à l'ack suivant sans toucher à `buildToolAck`. `placeToolAck(wrap, entry,
  animate)` : `animate=false` au reload (`renderThread`), pas d'animation pour
  une reconstruction. État **tab-local éphémère**, rien en IDB, rien broadcast
  (lot J) ; export HTML **inchangé** (le repli ne concerne que le rendu live,
  `renderExportBody`/`EXPORT_CSS`/`formatToolAcksHtml` n'y touchent pas). Réglage
  **Animations** associé (`storage.js` `motion`, `'normal'|'reduced'|'system'`) :
  accessor `motionReduced()`, gate `html[data-motion="reduced"]`, même doctrine
  que `data-theme` (jamais `@media` seul).
- **Timing des hooks live.** La plupart des outils internes sont synchrones : leur ack est
  poussé dans la file du tour à l'intérieur du handler, et `onToolAcks()` vide
  la file **après** l'exécution de tous les outils d'un tour. Les outils MCP distants
  sont asynchrones : `callRemoteTool` pousse l'ack **de manière synchrone** (avant
  son premier `await`), puis api.js appelle `onEarlyAcks()` **avant** d'attendre la
  réponse réseau — la ligne d'appel s'affiche **pendant** le round-trip. Après
  l'`await`, si `isError`, `callRemoteTool` pose `ackEntry.error = true` sur le même
  objet ; `onToolAcks()` le détecte et rétro-applique la classe `.ack-error` + remet
  à jour le label DOM. En pratique : `onEarlyAcks` pour les pré-acks MCP et
  l'ack d'un outil qui attend l'utilisateur (`asksUser`, lot AZ) ;
  `onToolAcks` pour les acks internes + la mise à jour d'erreur MCP + les blocs non-text
  (cf. `docs/mcp.md`).
- **Payload API — `expandThread(currentThread)`** (utils.js, pur, testé QuickJS).
  Remplace l'ancien filtre `!isAckRole`. Acks **réinjectables** → expansés en
  paire `[assistant+tool_calls, tool…]` pour réinjecter les résultats d'outils
  passés dans les tours suivants ; les autres → élagués (compat ascendante).

  Le prédicat est `ackIsExpandable(m)` — **`args` ET `name`**, source unique
  partagée par les trois sites qui en dépendent (ouverture de groupe et
  agrégation dans `enrichedAckGroups`, branchement dans `expandThread`, qui
  teste la PRÉSENCE du groupe plutôt qu'une copie locale du prédicat : les
  trois doivent répondre la même chose, sinon `byStart[i]` est `undefined`).
  `name` y est exigé parce que c'est lui, et lui seul, que l'expansion pose en
  `function.name` : un ack qui en manque produisait un tool_call sans nom,
  **rejeté en 422** par les backends stricts, avec un message `tool` réduit à
  son seul marqueur `[call:…]` (`stampTs` d'un `result` absent rend `''`).
  Le couple `args`+`name` était garanti tant qu'`onEnrichLastAck` en était la
  seule source (il pose `name`/`args`/`result`/`ts` **ensemble**) ; il ne l'est
  plus depuis que `markEarlyAckPending` (main.js, lot Z-2) pose `args` **seul**
  avant le round-trip, pour montrer les arguments d'un appel en vol.

  **Distinct d'`ackHasInspectableDetail` à dessein** : un appel en vol n'est
  pas réinjectable (rien à réinjecter) mais reste inspectable — c'est tout
  l'intérêt de la loupe pendant qu'un outil lent travaille. Ne pas fusionner.

  Deuxième voie vers le même 422, **hors** `expandThread` et corrigée à sa
  source (api.js) : un tool_call annoncé par l'assistant du tour sans que son
  message `tool` soit jamais poussé (handler sorti en exception, abort
  mid-tour). Le message assistant est désormais émis **après** la boucle
  d'exécution, avec les seuls appels **servis** — un tour dont aucun appel
  n'aboutit n'émet rien du tout (un `tool_calls: []` serait rejeté à son tour,
  cf. piège 27). Ce cas ne laissait **aucun** ack dans le thread (l'ack est
  poussé par le handler, dans l'`await` qui n'est jamais revenu), donc aucune
  garde côté `expandThread` ne pouvait le rattraper. Le pur
  `unservedToolCallIds(messages)` nomme les appels sans résultat : garde de
  diagnostic, jamais un filtre de rattrapage — réparer le payload après coup
  masquerait la cause. `streamCompletion` l'applique au payload juste avant
  l'envoi et nomme les ids fautifs en `console.warn` (elle n'était appelée que
  par les tests jusqu'au 2026-09-25 : la garde annoncée ne gardait rien).

  **Non-régression e2e** : `.claude/skills/run-miaou/verify-toolcall-payload-integrity.mjs`
  (modèle stubé en SSE, payloads capturés à la sortie de `fetch`). Il injecte un
  ack tel que le laisse un appel interrompu en vol — `args` seul —, puis audite
  le payload de l'envoi suivant. Rejoué sous l'ancien prédicat, il tombe en
  nommant le tool_call anonyme ; c'est ce rejeu qui le qualifie, pas son vert.
  **Ce qu'il ne couvre pas**, mesuré en l'écrivant plutôt que supposé : le
  chemin d'émission d'api.js est INOBSERVABLE depuis le payload, parce qu'un
  handler qui lève ne laisse aucun ack et que le tableau `messages` de la boucle
  ne repart jamais sur le fil (l'exception sort de `runConversation`). Ce chemin
  est couvert par `test-api.js`, qui inspecte le tableau directement — une
  première version du verify, bâtie sur l'hypothèse inverse, passait au vert
  avant comme après correctif. Si le
  premier ack d'un groupe porte `assistantText`, le message assistant standalone
  qui le précède immédiatement est absorbé dans le `content` de l'assistant
  expansé pour éviter la duplication. `stampTs(ts, result)` (utils.js) préfixe
  le résultat d'une date absolue immuable pour signaler l'ancienneté au modèle
  sans muter le préfixe d'historique (préserve le KV cache). **Ne jamais**
  recalculer ce stamp à chaque envoi — il est fixé à l'instant de l'appel.
  Le format est **ISO 8601 en heure locale avec offset explicite**
  (`[Résultat du 2026-06-26T14:30+02:00]`, via `isoLocalStamp`/`isoOffset`,
  purs et testés) — **jamais** un horodatage sans zone : le corps du résultat
  vient d'un outil quelconque et peut porter ses propres heures dans un autre
  référentiel (cas payé : un MCP météo annonçant de l'UTC, préfixé d'une heure
  locale muette → le modèle mélangeait les deux). Le préfixe est un canal
  machine→machine, jamais affiché à l'utilisateur : sa lisibilité française n'a
  aucune valeur, son absence d'ambiguïté en a. `isoOffset` **inverse le signe**
  de `getTimezoneOffset()` (qui rend les minutes à soustraire pour obtenir UTC).
  L'ack `user_question` d'`ask_confirmation` est réinjectable comme les autres :
  le modèle relit la question et sa réponse dans le même groupe d'appels.
  Les acks enrichis ne sont jamais envoyés directement au modèle — c'est
  l'expansion qui génère les messages `role:'tool'` correspondants.
- **Compat legacy sans migration** : les entrées `role:'memory-ack'` (champ
  `ackType`) déjà en storage sont reconnues partout (`isAckRole`, `ackKindOf`
  mappe `ackType` → `memory_*`) et **jamais réécrites** (`persistCurrent` /
  `openConversation` re-sérialisent le rôle et `ackType` tels quels). CSS :
  `.memory-ack` reste un alias de `.tool-ack`.
- Survivent au rechargement (sérialisés par `persistCurrent`, restaurés par
  `openConversation`). Traiter comme un journal d'événements immuable, pas un
  miroir de l'état mémoire. Helpers purs `isAckRole` / `ackKindOf` dans utils.js,
  `ackLabel` dans acks.js (testés QuickJS).

### Inspecteur d'appel d'outil (lot Z)

Surface de **consultation** du détail d'un appel : arguments envoyés, résultat
reçu, code exécuté, méta, et la ressource produite. Ouvert par une **loupe**
(`.ack-inspect`, `ICON_INSPECT`) posée sur chaque ack éligible, dans l'onglet
« Appel » du volet (`#inspect-body`, `docs/dock.md`), dit « le drawer » plus bas.

**Rien n'est collecté par ce lot.** `args`, `result`, `code`, `ts`, `server`,
`intent` sont déjà persistés sur l'entrée par `ACK_COPY_FIELDS` — l'inspecteur
ne fait que présenter ce qui était déjà là, y compris sur des conversations
anciennes. Aucun changement de schéma, aucun effet sur le contexte modèle ni sur
le KV cache. Corollaire : ce que l'inspecteur peut montrer est exactement ce que
la whitelist retient — un champ qui n'y est pas n'est pas inspectable.

- **Éligibilité** : `ackHasInspectableDetail(m)` (utils.js, pure) — prédicat
  UNIQUE, jamais un test de `kind` dans acks.js. Porte sur la PRÉSENCE des champs,
  pas sur la famille d'outil : ce qui rend un ack inspectable n'est pas ce qu'il
  a fait, c'est qu'on ait gardé de quoi le montrer. Un ack legacy (poussé hors
  d'un tool_call, ou antérieur à l'enrichissement) répond faux et n'affiche
  aucune loupe — pas de drawer vide.
- **Listener sur le NŒUD, jamais en délégation.** En mode compact, un seul
  `.tool-ack` est dans le DOM ; les autres sont **détachés** et ne vivent que
  comme valeurs de `ackNodeOf` (WeakMap). Une délégation au niveau du groupe ne
  verrait jamais les acks masqués — c'est-à-dire précisément les appels
  intermédiaires d'un enchaînement, le besoin qui a motivé le lot. Les nœuds
  détachés survivent intacts, listeners compris.
- **Identité par l'objet.** La closure capture l'ENTRÉE, jamais `m.id` (non
  unique : un create et un delete du même souvenir le partagent). Idem pour la
  garde de fenêtre d'await du volet ressource (`_inspectEntry !== m`).
- **Ordre des icônes** : la loupe est en **dernière** position, quelles que
  soient les autres présentes (`.ack-dl`, `.ack-open-agent` — cf.
  `docs/agents.md`). Formulé comme une règle et non comme une liste : c'est ce
  qui la garde vraie quand une affordance s'ajoute. Elle tient ainsi la même
  abscisse d'un ack à l'autre ; l'ordre inverse la décalait sur les seules
  lignes porteuses d'un téléchargement, cassant l'alignement de la colonne dans
  un groupe déplié.
- **Frontière string→HTML (piège 21)** : tout ce qui est affiché est d'origine
  modèle ou serveur distant. `textContent` ou `escHtml` dans un `<pre>`, jamais
  `renderMd`, jamais d'interpolation en template string. C'est le SECOND chemin
  à risque du projet après `formatToolAcksHtml` — toute extension de
  l'inspecteur hérite de cette contrainte.
- **Frontière de rendu (piège 23)** : un SVG est affiché en **source**, et son
  aperçu passe par le bouton `decoratePre` existant, donc par l'iframe
  `sandbox="allow-scripts"` sans `allow-same-origin`. Aucune seconde voie de
  rendu n'est ouverte ; jamais de SVG d'origine modèle injecté dans le DOM du
  drawer.
- **Diff lisible** (`docs/rendering.md`) : le résultat d'un `git_diff` d'un
  serveur `local` (`localGitDiff`) et le diff d'une écriture de fichier
  (section « Diff », `localDiff` — seuls champs d'ack ajoutés POUR
  l'inspecteur, persistés depuis leur introduction : une écriture plus
  ancienne n'a pas de section « Diff »). Rendu en `textContent`, comme le reste.
- **Présentation par nature, pas brute** : `inspectValueShape` (multiligne →
  bloc), `inspectResultShape` (JSON ré-indenté s'il parse, texte brut sinon),
  `inspectLangForMime` (langue Prism dérivée de `mimeExt`, source unique).
  Toutes pures, testées QuickJS.
- **L'affordance est RÉÉVALUÉE quand l'ack est enrichi** (lot Z-2).
  `buildToolAck` décide de la loupe au moment où l'ack est **créé** ; or un ack
  MCP est peint par `onEarlyAcks` AVANT le round-trip réseau — donc avant que
  `onEnrichLastAck` ne pose `args`/`result`, donc sans loupe. Le prédicat était
  juste, il n'était simplement jamais relu : l'affordance n'apparaissait qu'après
  avoir quitté et rouvert la conversation, le reload relisant l'entrée enrichie.
  `refreshAckInspectAffordance(node, entry)` (acks.js) la pose après coup, appelée
  depuis `onEnrichLastAck` — donc **par outil**, dès que celui-ci répond, et non
  en fin de tour. Même doctrine que la rétro-application d'erreur de
  `onToolAcks` : muter la donnée TOUJOURS, peindre si le nœud existe (`node` est
  `null` quand la génération est détachée — le rendu à l'attache lira alors le
  prédicat à jour). Idempotente. Le bouton lui-même est construit par
  `_appendAckInspectBtn`, extrait exprès parce qu'il a désormais **deux** sites
  d'appel : le dupliquer ferait diverger la classe, l'icône ou le
  `stopPropagation`. Il s'insère AVANT `.ack-undo`/`.ack-resolved` (et non par
  `appendChild`, qui le mettrait derrière « annuler » en rétro-application).
  La closure capture la **référence** de l'entrée, donc l'enrichissement par
  `Object.assign` sur ce même objet est vu à l'ouverture du drawer sans qu'il
  faille re-poser de listener.
- **Un appel EN VOL est inspectable, et son drawer se complète tout seul.**
  La rétro-application ci-dessus fait apparaître la loupe *à la réponse* — donc
  pas pendant l'attente, qui est précisément le moment où l'on veut voir ce qui
  a été envoyé (un appel distant lent est le cas qui motive la surface entière).
  Un quatrième cas d'éligibilité couvre l'attente : `pending === true`, posé sur
  l'entrée par `markEarlyAckPending` depuis les **trois** `onEarlyAcks` (écran et
  les deux chemins d'agent), retiré par `settleEarlyAckPending`.
  - Le drapeau est **volatil** : hors `ACK_COPY_FIELDS`, donc filtré par
    `copyAckFields` à la projection, donc jamais persisté. Un ack relu au reload
    n'est jamais en vol, et le persister rouvrirait un drawer en attente d'une
    réponse qui n'arrivera plus.
  - Il est posé sur l'**entrée**, jamais sur le descripteur brut `ack` : c'est
    l'entrée que le thread porte, que le drawer affiche et que la closure de la
    loupe capture.
  - Il vaut strictement `true` — un drapeau, pas un message : le prédicat teste
    l'égalité, pour qu'un futur `pending: 'oui'` ne se faufile pas.
  - **Deux points de retrait, et le second est inconditionnel.**
    `enrichLastEarlyAck` le retire à la réponse ; `applyEarlyAckError` le retire
    en fin de tour **quoi qu'il soit arrivé à l'appel**. Sans ce second point, un
    ack dont la réponse n'est jamais revenue (abort, transport en échec) n'aurait
    pas vu l'enrichissement et resterait « en attente » indéfiniment à l'écran.
  - Le marquage n'est PAS dans `pushGenToolAck`, que `onToolAcks` appelle aussi :
    les acks d'outils **internes** qui y transitent ont déjà répondu, et les
    marquer en attente serait faux. Même raison dans `onEarlyAcks`, qui vide
    avec l'appel en vol les acks des outils internes qui l'ont précédé dans le
    tour : seul le **dernier** vidé est marqué (jusqu'au lot AZ, tous l'étaient,
    et restaient « en attente » à l'écran jusqu'à la fin du tour).
  - **Les ARGUMENTS sont lisibles pendant le vol, et c'est le point de la
    surface** : inspecter un appel en cours sans voir ce qu'on lui a demandé
    n'aurait pas d'intérêt. `args` ne peut donc pas attendre `onEnrichLastAck` —
    il est passé au hook `onEarlyAcks({ args })` par **api.js**, qui tient les
    arguments ORIGINAUX du tool_call, ceux-là mêmes que l'enrichissement posera à
    la réponse : une seule source, donc aucune valeur qui change sous les yeux de
    l'utilisateur. Ils ne viennent **pas** de `callRemoteTool` (mcp.js), qui
    serait pourtant le site naturel puisqu'il construit l'ack : sur le chemin
    d'inflation documentaire il reçoit des `wireArgs` gonflés d'un `content_b64`
    de plusieurs Mo, que l'inspecteur afficherait — la doctrine existante veut
    que l'ack porte les args non inflés (cf. `callDocsInflatedRemoteTool`).
  - Côté drawer, ce qui reste absent pendant le vol est dit comme tel, jamais
    conclu : la **Réponse** rend `.inspect-pending` (« Réponse en attente… »,
    pastille pulsante, `prefers-reduced-motion` à 0.01ms et jamais `none`) au
    lieu de « Aucun résultat enregistré » ; l'**issue** affiche « en cours »
    plutôt que « succès » — `ackIsError` répond faux par défaut, donc sans ce cas
    l'inspecteur affirmait le succès d'un appel dont rien n'était revenu ;
    l'**horodatage** est simplement omis, `ts` étant calculé APRÈS l'await
    (api.js), donc un horodatage de réponse qui n'existe pas pendant l'attente —
    aucun `tsStart` n'a été ajouté, ce qui aurait été un changement de schéma
    persisté pour une ligne d'affichage. La **Requête**, elle, n'a pas de
    formulation d'attente : arriver dans sa branche vide avec `pending` signifie
    un appel réellement sans arguments, pas des arguments à venir.
  - **Le drawer déjà ouvert se met à jour** : `settleEarlyAckPending` appelle
    `refreshToolInspectorIfOpen(entry)` (acks.js), qui re-rend si et seulement si
    `_inspectEntry` est **cette entrée** (identité d'objet, jamais `m.id` — même
    garde que la fenêtre d'await du volet ressource, et même risque : l'utilisateur
    a pu ouvrir un autre appel pendant le round-trip). Sans lui, le drawer
    resterait sur « réponse en attente » alors que la réponse est arrivée — un
    état faux affiché à l'écran, que seule une réouverture corrigerait.
- **La note de présentation est détachée du résultat avant affichage**
  (`splitToolResultNote`, utils.js, pure). L'ack persiste UN champ `result` qui
  sert deux destinataires : le modèle, à qui `internResourcesFromResult`
  concatène `NOT_PRESENTED_NOTE`/`PRESENTED_NOTE` en queue, et l'inspecteur, qui
  montre ce que l'**outil** a répondu. Sans séparation la note s'affiche comme
  si le serveur l'avait renvoyée, et surtout elle empêche `inspectResultShape`
  de reconnaître un JSON — plus de ré-indentation ni de coloration, tout le
  retour sur une ligne (observé sur un MCP météo renvoyant du JSON en resource).
  Le strip est fait à l'**affichage**, pas à l'écriture : les acks déjà
  persistés portent la note fusionnée, et un champ séparé posé maintenant ne les
  réparerait pas. Reconnaissance par **suffixe** seulement — les notes sont
  ajoutées en queue par construction, et un résultat qui les citerait ne doit
  pas être amputé. Les deux constantes vivent dans `utils.js` (et non dans
  `resources.js` qui les émet) parce qu'un second consommateur doit les
  reconnaître : deux littéraux dériveraient au premier reformulage, et le
  reconnaisseur cesserait de reconnaître sans rien casser de visible. La note
  est rendue **sous** le bloc, en `.inspect-note` — c'est une glose de ce qui
  précède ; son `margin-top` est **négatif** parce que `.inspect-section` est un
  flex à `row-gap` (les marges ne fusionnent pas : celle du `<pre>`, le gap et
  la sienne s'additionnaient, l'éloignant du bloc au point de la rapprocher du
  titre de la section suivante).
- **Un appel qui produit une ressource la MONTRE, il n'en montre pas la
  référence** (lot Z-2). `ackDownloadTarget` désigne par le `kind` de l'ack
  (`resource_*`) plus un champ `id` — un `mcp_call` n'a ni l'un ni l'autre : la
  ressource n'y est désignée que par un marqueur que `internResourcesFromResult`
  laisse dans le texte aplati. **Il y en a deux formes**, selon la branche de
  stockage : `[resource_ref:res_…]` (`_makeResourceRef`, binaires présentés) et
  le descripteur statique `[resource id=… mime=… name="…" size=…]`
  (`formatResourceDescriptor` / `formatInlineHandleForModel`) pour un blob à
  mime textuel, où poser un ref ré-inlinerait tout le contenu au tour suivant
  (lot M). Les deux sont lues : n'en lire qu'une laissait l'inspecteur d'un
  appel renvoyant du JSON sur son seul texte brut, sans téléchargement ni
  aperçu, alors que la ressource était bien en IDB. Le descripteur donne au
  passage `mime`/`name` (le record les écrase dès qu'il est résolu) ; son corps
  est capturé large — `size=251.2 KB` n'est pas entre guillemets et porte un
  espace. L'inspecteur passe
  donc par `ackInspectResourceTargets` (utils.js, pure), qui **appelle**
  `ackDownloadTarget` pour le cas qu'il couvre déjà et n'ajoute que la lecture
  des marqueurs — deux prédicats, jamais deux formules. Toutes les références,
  dans l'ordre du texte, dédoublonnées : un appel peut en produire plusieurs, et
  n'en montrer qu'une serait la troncature muette que ce lot existe pour
  supprimer. Le volet lui-même n'a pas bougé : `inspectResourcePresentation`
  décidait déjà vignette / descripteur+téléchargement / bloc colorisé.
  **Pourquoi un prédicat DÉDIÉ et non un élargissement de `ackDownloadTarget`** :
  celui-ci est partagé avec le bouton de téléchargement du fil, où l'élargir
  ferait doublon — un appel MCP produisant une ressource pousse déjà, une ligne
  plus bas dans le même groupe, un ack `resource_stored` porteur de son propre
  bouton et de son nom de fichier (constaté en capture, décision Julien
  2026-09-02).
- **Nom / type / taille du volet viennent du RECORD quand l'ack ne les porte
  pas.** Ces champs ne sont copiés dans l'ack que pour les kinds `resource_*` ;
  un `mcp_call` n'en a aucun et le volet n'afficherait qu'un identifiant nu, là
  où le fil annonce « photo-labrador.png (1.5 MB) ». Les lignes manquantes sont
  **réservées à leur place définitive** (nom, identifiant, type, taille) puis
  remplies à la résolution — les créer dans le `.then` les rejetterait en fin de
  volet, derrière l'identifiant, alors que le nom se lit en premier.
- **La lightbox se dimensionne sur l'image, pas sur le record.**
  `openLightboxWith` pose une boîte de taille FIXE que le contenu remplit : un
  `w`/`h` faux **étire** l'image. Or `record.w`/`record.h` ne sont pas
  universels — figés au stockage pour une pièce jointe, absents d'un binaire
  interné depuis un résultat d'outil — et le repli `800×600` imposait alors un
  ratio arbitraire (mesuré 1.333 contre 1.5 réel). `_inspectThumbnail` passe donc
  `naturalWidth`/`naturalHeight` de la vignette, disponibles sans attente
  puisque c'est son clic qui ouvre la lightbox. La vignette, elle, n'imposant
  aucune dimension, restait juste — d'où un défaut visible au clic seulement.
- **Un marqueur de ressource n'est jamais rendu en bloc de code**
  (`splitResultResourceMarkers`, pure). Le marqueur reste affiché — l'inspecteur
  montre ce que l'outil a littéralement renvoyé — mais en ligne discrète
  (`.inspect-ref`) : un `<pre>` à en-tête de langue et boutons
  copier/télécharger donnerait à un identifiant le poids visuel d'un contenu,
  quand le contenu est peint juste en dessous, dans son volet.
  **La fonction SCINDE au lieu de décider en bloc**, et c'est le point : le
  marqueur arrive dans le MÊME champ qu'une prose authentique — un serveur MCP
  écrit volontiers « Météo transférée au client comme ressource … » avant son
  descripteur — et cette prose est bien la réponse de l'outil. Le prédicat
  booléen d'origine (« n'y a-t-il QUE des marqueurs ? ») basculait alors tout
  dans un `<pre>`, marqueur compris : la présence du marqueur dictait le format
  du reste. Désormais le corps est rendu à son registre, les marqueurs au leur,
  et aucun texte n'est jeté. Le corps amputé est **re-typé** par
  `inspectResultShape` : retirer un marqueur peut rendre au JSON sa forme
  parsable, et garder la `lang` calculée avant la scission colorierait le
  mauvais langage. **Un corps qui tient sur une ligne est rendu sans `<pre>`**
  (`.inspect-line`) : c'est la doctrine déjà appliquée aux arguments de la
  Requête par `inspectValueShape` (pas de saut de ligne → inline), étendue au
  résultat. Le seuil est le saut de ligne et non une longueur — une chaîne
  longue mais monoligne ne gagne rien à être encadrée, et le drawer sait déjà la
  faire passer à la ligne. La classe n'est pas monospace, contrairement à
  `.inspect-val` : celle-ci porte des ids et des clés d'API, celle-là une phrase
  rédigée par le serveur. Une ligne réduite à ses seuls marqueurs disparaît du corps ;
  un résultat sans marqueur ressort **byte-identique** (nettoyage restreint aux
  lignes touchées — un collapse global écraserait l'indentation d'un JSON).
  La **note `js__eval`** de `formatInlineHandleForModel` part avec le
  descripteur qu'elle suit (`INLINE_HANDLE_NOTE_PATTERN`, utils.js) : c'est une
  troisième note MIAOU adressée au modèle, de même nature que `PRESENTED_NOTE`
  et `NOT_PRESENTED_NOTE`, mais elle porte l'id (donc un motif, pas un littéral)
  et se concatène en **queue de ligne** derrière le descripteur plutôt qu'en fin
  de résultat — `splitToolResultNote`, qui teste un suffixe strict, ne peut pas
  la voir. La laisser suffisait à faire tenir le corps sur deux lignes, donc à
  le renvoyer en bloc de code, avec en prime un tiret cadratin orphelin. Elle
  n'est retirée que sur une ligne portant un marqueur : une prose serveur qui la
  citerait n'est pas amputée. `formatInlineHandleForModel` reste l'**émetteur
  unique** de la phrase, avec deux reconnaisseurs aux portées délibérément
  différentes : ce motif, qui doit matcher **exactement** ce qu'il retire (une
  approximation amputerait le corps), et `isInlineHandleResult` (tools.js), qui
  n'en teste qu'un fragment court pour répondre vrai même sur une note tronquée.
  Deux expressions, donc, mais une seule phrase — la reformuler oblige à
  repasser sur les trois points.
- **Volet ressource** : désigné par `ackDownloadTarget` (prédicat unique partagé
  avec le bouton de téléchargement de l'ack). Quatre présentations décidées par
  `inspectResourcePresentation(mime, size)` — vignette (image bitmap), source +
  aperçu sandboxé (SVG), bloc colorisé (autre textuel), descripteur seul
  (binaire opaque) — le téléchargement étant offert dans les quatre cas, via
  `downloadAckResource` (donc `resourceDownloadName` : assainissement PUIS
  extension depuis le mime). Le record résolu **prime** sur les champs de l'ack
  (celui-ci en est une copie potentiellement plus ancienne).
- **`_isTextualMime` (resources.js) est LE prédicat de textualité**, celui qui
  décide déjà du stockage inline vs binary : `inspectResourcePresentation` s'y
  branche plutôt que d'en écrire un second, qui divergerait (ressource stockée
  inline mais jugée binaire à l'affichage). Il est injectable en 3e paramètre
  **pour les tests seulement** — utils.js est évalué seul par le runner, donc
  sans injection cette branche serait morte sous QuickJS et un test vert ne
  prouverait rien d'elle.
- **Nommage des téléchargements de blocs** : chaque bloc pose un
  `data-filename` sur son `<code>`, que `decoratePre` lit déjà — sans lui, tout
  snippet sort en « miaou-snippet.<ext> » alors que l'information est sous les
  yeux. Le nom est `<préfixe>-<quoi>`, composé par `_inspectBlockName(m, what)`
  — **jamais** concaténé sur un site d'appel, sinon la formule diverge entre les
  quatre blocs. Le préfixe (`_inspectNamePrefix`) est le **dernier segment du
  nom d'outil** (`splunk__search` → `search`, `miaou__js__eval` → `eval`),
  replié sur le kind pour un ack sans nom. Il est **systématique**, et c'est là
  qu'il gagne son coût : deux outils exposant tous deux un paramètre `query`
  produiraient sinon deux `query.txt` qui s'écrasent dans le dossier de
  téléchargements — on obtient `search-query.txt` et `list-query.txt`. D'où :
  `<outil>-<clé>` pour un argument multiligne, `<outil>-code` pour le code
  `js__eval`, `<outil>-resultat` pour la réponse. **Seule exception** : une
  ressource garde le nom de son **record** (figé au stockage, déjà spécifique et
  portant son extension) ; seul son repli est préfixé. Le nom traverse
  `sanitizeDownloadName` chez `decoratePre` : une valeur d'origine modèle n'a
  pas besoin d'une précaution supplémentaire au point de pose.
- **Cap de prévisualisation** (`INSPECT_PREVIEW_MAX_BYTES`) : au-delà, **refus
  explicite** + téléchargement, jamais de troncature silencieuse — un extrait
  qui se ferait passer pour le tout est exactement le défaut de l'export que
  cet inspecteur existe pour corriger.
- **Résolution asynchrone** : le descripteur et le bouton sont peints
  immédiatement depuis l'ack ; la prévisualisation arrive après résolution
  cache→IDB. L'ouverture du drawer ne dépend d'aucun `await`.
- **Exports NON touchés** (décision d'ouverture). `_formatToolCallMd` /
  `_formatToolCallHtml` gardent leur troncature à 300 caractères, et la loupe
  est absente des exports comme l'est `.ack-dl` (un HTML standalone n'a ni IDB
  ni globals MIAOU). Un export byte-identique avant/après est un contrôle de
  non-régression du lot.
- **Chrome des blocs de code partagé** : `.inspect-body pre` est joint aux
  sélecteurs `.body pre` / `.tool-block pre` de `chat.css` (fond, bordure,
  padding, couleur, `overflow-x`), plutôt que restylé. Un bloc absent de cette
  liste hérite de la couleur de texte de son conteneur sur le fond de code :
  illisible tant que Prism ne recolore pas, donc invisible sur `language-text`
  et vu seulement sur les langues colorisées — défaut effectivement observé et
  corrigé au lot.
- **Échap** ferme le volet, dont l'onglet n'est pas une surface à part
  (`closeDock` remet `_inspectEntry` à null).

Vérification : `.claude/skills/run-miaou/verify-tool-inspector.mjs` (45
contrôles — poignée présente/absente, groupe compact et liste, alignement des
icônes, volets empilés, densité, multiligne, `js__eval`, quatre présentations
de ressource, propriété du scroll et en-tête de bloc épinglé, nommage préfixé
des téléchargements, Escape). Deux scripts frères couvrent le lot Z-2 :
`verify-tool-inspector-note.mjs` (note de présentation détachée, ressource
désignée par un `[resource_ref:…]`, proportions de la lightbox) et
`verify-tool-inspector-live-ack.mjs` (apparition de la loupe PENDANT la
génération — un stub MCP suspendu sur `tools/call` seul y ouvre la fenêtre
« ack peint, pas encore enrichi », que rien d'autre ne peut reproduire).

## Références dans le texte du modèle (`conv_ref`, `file_ref`, `web_ref`)

Le modèle écrit un **marqueur**, l'application le résout en lien : jamais un
lien construit par le modèle. Trois marqueurs, même mécanique :
`[conv_ref:ID]` cite une conversation passée (l'ouvrir d'un clic, sans exposer
son ID), `[file_ref:HANDLE]` un fichier que l'utilisateur doit pouvoir
récupérer (le télécharger, ou ouvrir l'image), `[web_ref:URL]` la source web
d'une affirmation (pastille au nom du site, qui dit si la page a été lue dans
la conversation). Les points 1 à 4 décrivent `conv_ref`, les suivants ce qui
s'y ajoute.

1. **Doctrine `REFS_DOCTRINE`** (tools.js, qui a remplacé `CONV_REF_DOCTRINE`
   à la même position), **toujours injectée** dès que
   des outils existent (même statut que `BINARY_DOCTRINE`, partie de
   `ROOT_SYSTEM_PROMPT`, constante build-time). Demande au modèle d'utiliser le
   marqueur `[conv_ref:ID]` ou `[conv_ref:ID|Titre]` (titre optionnel, connu du
   modèle depuis le JSON de `conv__get`/`conv__list`) plutôt que
   d'écrire l'ID en clair (backticks, guillemets, texte brut).
2. **Parsing** : la regex `CONV_REF_RE` (utils.js) — id délimité par `|` ou `]`
   (jamais ces deux caractères), titre optionnel après `|`, jamais de `]` non
   plus (pas de lookahead/lookbehind variable). Le rendu l'applique directement
   dans `resolveConvRefs` ; `parseConvRefs(text)` (pure, rend les marqueurs
   `{ match, id, title }`) n'a AUCUN appelant applicatif : elle n'existe que pour
   que les tests QuickJS exercent la regex partagée, `resolveConvRefs` dépendant
   de l'index des résumés.
3. **Résolution = AVANT `marked.parse`, jamais après.** `resolveConvRefs(text)`
   (ui.js, testée) remplace chaque marqueur par un lien en HTML inline
   `<a class="conv-ref" href="#miaou-conv:ID">Titre</a>` porteur d'une infobulle
   (« Ouvrir la conversation », `tipAttrs`) — un lien Markdown jusqu'au lot AI,
   qui ne pouvait pas porter d'infobulle ; libellé échappé par `refLabelHtml`
   (utils.js), qui passe aussi en entités ce que marked interpréterait —
   avant le rendu Markdown — traiter ça en
   post-traitement HTML casserait, les crochets bruts auraient déjà été
   interprétés par le parseur Markdown comme une syntaxe de lien incomplète.
   Titre : celui du marqueur si fourni, sinon lookup dans l'index des résumés
   (`getSummaryEntry`, storage.js) — **y compris une entrée tombstone**
   (`suppressed:true` ne concerne QUE le résumé/mémoire, cf. piège #6 dans
   `docs/pitfalls-detail.md` : la conversation elle-même reste intacte et
   ouvrable, son titre reste affichable normalement) ; repli sur l'ID brut si
   aucun titre n'est connu par ailleurs. **Conversation réellement supprimée**
   (`deleteConv` → `deleteSummaryEntry`, hard delete des deux, chemin *distinct*
   du tombstone) : la source de vérité pour « ouvrable » est
   **`loadConversation(id)`**, pas la présence d'un résumé (cas limite existant
   où le résumé peut survivre sans la conversation, cf. `conv__get`).
   Dans ce cas, rendu en **texte barré NON cliquable** `~~Titre (supprimée)~~`
   (Markdown GFM standard, `marked` le rend en `<del>` sans configuration)
   plutôt qu'un lien mort — pas de post-traitement DOM. `renderMd`
   appelle `resolveRefMarkers` (point unique des marqueurs, qui appelle
   `resolveConvRefs`) en tête, avant `marked.parse` — pas `renderUserMd`
   (les messages utilisateur ne contiennent jamais ce marqueur).
4. **Navigation = délégation de clic unique**, posée une fois dans `init()`
   (main.js) sur `#messages` (pas un `onclick` par lien reconstruit à chaque
   rendu) : intercepte `a[href^="#miaou-conv:"]`, bloque si `sending` (pas de
   navigation pendant un stream, même garde que l'édition de message), route
   vers **`selectConv(id)`** — la même fonction que le clic sidebar, qui gère
   déjà le garde `id === currentConvId`, le résumé de sortie
   (`settleConversation(leaving)`) et le mode mobile. Un `id` inconnu (conv
   supprimée) est un no-op silencieux (`openConversation` retourne tôt si
   `loadConversation` échoue) — pas de fonction de navigation dédiée créée,
   pas de duplication du chemin existant.
5. **Deux points de résolution, une fonction.** `resolveRefMarkers` (ui.js) est
   appelée par `renderMd` ET par le rendu par blocs du streaming
   (`renderStreamBlocks`). Elle ne résout **rien dans le code** : la
   normalisation passe sur le texte entier (ses formes multi-lignes écartent
   le code d'elles-mêmes), puis les trois résolveurs ne voient que les segments
   de prose (`mapOutsideCode`, utils.js — lignes d'un bloc clôturé et code
   inline rendus intacts). Un modèle qui explique la syntaxe des marqueurs
   affichait sinon du HTML de pastille échappé dans son exemple. Elle ramène d'abord au marqueur la **forme
   déviante** où le modèle l'emballe dans un lien Markdown,
   `[test.txt](file_ref:file-…)` ou `[Titre](conv_ref:ID)`
   (`normalizeRefLinkForms`, utils.js — observée sur un modèle de 9B pour une
   liste de fichiers ; sans elle, marked en fait un lien vers un schéma
   inexistant). Tolérance sans ambiguïté, `file_ref:` n'étant un schéma d'URL
   nulle part : c'est pourquoi elle se règle dans le parseur et non par la
   doctrine. La neutralisation et le masquage en streaming la reconnaissent
   aussi. `renderMd(text, { refs: false })` ne résout rien :
   prompt racine affiché, consignes MCP et contenu de skill citent les
   marqueurs en exemple et ne désignent rien. `renderUserMd` ne résout rien non
   plus : une bulle utilisateur n'a pas de marqueur.
6. **`file_ref`.** `[file_ref:HANDLE]` ou `[file_ref:HANDLE|Libellé]`, HANDLE
   étant un `att-N`, un `file-<id>` ou un `res_<id>` (`FILE_REF_MARKER_RE`,
   utils.js — nom distinct du `FILE_REF_RE` de tools.js, qui valide un handle
   `file-`). `resolveFileRefMarkers(text, lookup, opts)` (utils.js, pure)
   émet `<a class="file-ref" data-file-kind="image|read|file"
   href="#miaou-file:HANDLE">` : **rendu synchrone, sans vérification** ; le
   record en cache au rendu ne sert qu'au libellé de repli (libellé > nom du
   record > handle), au glyphe (`::after` en CSS selon `data-file-kind`,
   chat.css : flèche de téléchargement, œil, cadre d'image) et à l'infobulle
   (« Télécharger » / « Lire » / « Ouvrir l'image », nom du fichier en second étage).
   `read` (`fileOpensInReader`, `docs/dock.md`) : le lien ouvre le fichier dans le
   volet, et un second lien `#miaou-file-dl:HANDLE`, la flèche seule, le télécharge.
   Le clic suit le glyphe PEINT : un record absent du cache au rendu reste un
   téléchargement.
   Le texte du lien reste le seul libellé, ce que lit la règle ARIA.
   **Résolution au clic** (`openFileRef`, ui.js), délégation sur `#messages`
   dans `init()` à côté de celle de `#miaou-conv:`, **sans** le blocage sur
   `sending`. `fileRefRecord` passe par `resolveHandleRecord` (dérogation
   d'agent comprise) **sans lecture IDB en repli**, puis par
   `fileRefRecordInScope` (utils.js, pure) : **le cache session n'est PAS
   scopé** — il accumule les records de toutes les conversations ouvertes depuis
   le chargement, et `resolveHandleRecord` ne filtre que `att-` (convId) et
   `file-` (Space). Un `res_…` d'une autre conversation y résoudrait selon ce
   qu'on a ouvert avant : un oracle (piège 18). Seul l'alias d'un fichier
   délégué à un agent (id réel ≠ handle) passe. Rien ne résout : toast
   « Fichier introuvable dans cette conversation. » (`toastFileRefMissing`).
   Image : `openImageRecordLightbox`, qui mesure l'image quand le record n'a pas
   de `w`/`h` (un `res_…` de `_storeBlock` n'en a pas, contrairement à une pièce
   jointe) avant `openAttachmentLightbox` ; sinon `downloadFile` nommé par
   `resourceDownloadName`, comme le bouton d'un ack. Conséquence connue : un
   `res_…` produit par un agent et cité par le PARENT ne se résout pas (record
   d'une autre conversation) — mesuré, non corrigé.
7. **Neutralisation hors écran.** `neutralizeRefMarkers(text, mode, lookups)`
   (utils.js, pure) sert les surfaces où rien ne résoudrait un marqueur :
   `copy` (`copyMsg`, bulle assistant), `md` (`downloadConvMd`,
   `downloadMsgMd`) — libellés, `web_ref` en `[domaine](url)` — et `summary`
   (`projectThreadForRecap`, texte assistant et résumé de compaction ; le texte
   utilisateur, qui alimente aussi l'extrait de secours, reste intact) —
   libellés, `web_ref` retiré. `lookups` (`refMarkerLookups`, ui.js) retrouve
   le titre d'une conversation et le nom d'un fichier. L'export HTML garde
   `renderMd(…, { asPlainText: true, refCtx, webSources })` : libellés nus, et
   `web_ref` en pastilles comme à l'écran mais toutes visibles, sans « +N »
   (cf. point 9 et `docs/exports.md`).
8. **Masquage en streaming.** `maskOpenRefMarker` (utils.js, pure) retire un
   marqueur ouvert en queue (ou son nom en cours d'écriture) sur le SEUL chemin
   de streaming (`renderStreamBlocks` avec `caret`). Le rendu final ne masque
   rien : un marqueur resté ouvert est une faute du modèle, qui doit se voir.
9. **`web_ref` : registre et pastilles.** `[web_ref:URL]`, une source par
   marqueur, URL en clair ; `WEB_REF_MARKER_RE` (utils.js) se restreint à
   `https?://` sans espace ni `]`, ce qui est AUSSI la garde contre
   `javascript:`/`data:` — ne pas l'assouplir. La consigne est dans la branche
   `<ACCES_WEB>` de `WEB_DOCTRINE` (conditionnée aux outils web), pas dans
   `REFS_DOCTRINE`. Elle pose l'interdit sur l'USAGE et non sur la citation
   (« ce que tu ne peux pas citer, tu ne l'écris pas ») : formulée « seule une
   page lue se cite, et donc s'utilise », elle laissait la sortie « je
   n'écris pas le marqueur » à un modèle dont la lecture avait échoué, qui
   affirmait alors l'extrait sans source (gemma4:26b). Elle nomme aussi le
   repli (autre page, ou « pas pu vérifier »).
   - **Provenance** — `webSourceRegistry(thread)` (utils.js, pure) rend
     `Map(urlNormalisée → { consulted, relayed, title, site, favicon })`,
     dérivé du thread ENTIER et jamais de la projection émise (il survit à une
     compaction), jamais persisté. **Consultée** = l'`args.url` d'un ack qui
     n'est pas en erreur (`ackIsError`), quel que soit l'outil — la forme, pas
     une liste de noms —, plus l'URL finale (`canonical_url`) de son `webMeta`,
     issue du même appel. **Jamais depuis `result`** : l'évacuation et
     `resource__from_result` le réécrivent en place, `args` jamais — une
     pastille passerait sinon de « consultée » à « non consultée » après une
     évacuation. Une URL vue seulement en résultat de recherche n'est pas
     consultée. **Relayée** : un `[web_ref:…]` écrit par un agent, lu dans le
     compte rendu que reçoit le parent (message `user` à `agentResult`, jamais
     évacué) ou dans le `result` d'un `agent__result` (évacuable, d'où la
     première source) ; une consultation directe l'emporte. Comparaison sur
     `normalizeWebUrl` : fragment retiré, slash final ignoré, schéma et hôte
     en minuscules, rien d'autre.
   - **Titre et libellé** — `webMeta` (cf. `docs/mcp.md`) fait foi ; sinon le
     titre d'un résultat de recherche encore inline (`searchResultItems` :
     tableau JSON `{title, url|page_url}`). N'alimente que le libellé et
     l'infobulle, jamais la provenance. Libellé : nom de site > titre >
     domaine sans `www.` (`webSourceLabel`).
   - **Notes numérotées** — habitude plus tenace que le lien Markdown, observée
     jusque sur un 26B malgré la doctrine : des `[1]` dans le texte, renvoyant à
     une liste « Sources » en fin de réponse. `convertSourceFootnotes` (utils.js,
     pure, premier temps de `normalizeRefLinkForms`) remplace chaque renvoi par
     `[web_ref:URL]` et retire la liste, avec son intitulé et son filet. Elle
     ne convertit RIEN sans une liste de définitions en fin de réponse, hors
     code, dont chaque entrée porte une URL http(s) et est citée au moins une
     fois : un `[1]` d'indice ou de renvoi juridique reste intact, et retirer la
     liste ne perd jamais un lien. Formes reconnues : `[1] [Titre](url)`,
     `[1]: url`, `[1] url`, `[1] Titre — url`, `1. [Titre](url)`, `[^1]: url`.
     La provenance reste celle du registre : une note vers une page non lue
     donne une pastille en pointillé.
   - **Ponctuation** — la plupart des petits modèles posent la source AVANT le
     point qui clôt la phrase, malgré la doctrine. `moveWebRefsAfterPunctuation`
     (utils.js, pure, appelée par `normalizeRefLinkForms`, donc au rendu comme
     à la copie et au `.md`) remonte la ponctuation qui suit immédiatement un
     groupe (`.`, `,`, `;`, `:`, `!`, `?`, `…`, avec son blanc insécable)
     devant lui. C'est de la typographie : la citation reste dans la même
     phrase, l'application ne déplace pas une source d'un paragraphe à un
     autre. Parenthèses et guillemets fermants ne bougent pas.
   - **Rendu** — `resolveWebRefMarkers(text, registry, opts)` (utils.js, pure),
     dernier temps de `resolveRefMarkers`. Les marqueurs contigus, séparés
     seulement par des espaces, forment un groupe `<span class="web-refs">`
     (`webRefGroups`) ; trois pastilles visibles, au-delà un bouton « +N » s'il
     en masque au moins deux (`WEB_REF_GROUP_VISIBLE`), déplié par délégation
     sur `#messages` (main.js — un `onclick` inline serait retiré par
     DOMPurify). Pastille : `<a class="web-ref">` avec favicon (`<img>` dont le
     `src` a passé `isSafeIconSrc`) ou globe CSS, classe `unverified` (bordure
     pointillée) ou `relayed` (aspect normal) ; `target`/`rel` posés par le
     hook DOMPurify. Infobulle à deux étages avec icône (`webSourceTip` : titre,
     puis site · domaine, puis « Consultée par un agent » ou « Page absente des
     outils de cette conversation » — un constat, pas une accusation : l'URL a
     pu venir de l'utilisateur). Le registre arrive par `opts.webSources`, par
     défaut celui du fil affiché (`displayedWebSources`, ui.js), mémoïsé sur
     `webSourceRegistrySignature` : le streaming passe à chaque delta, le
     registre ne change qu'à l'arrivée d'un ack. Export HTML : lien externe
     ordinaire entre parenthèses, au libellé de la pastille, sans style
     (`EXPORT_CSS` figé, piège 22).
   - **URL nue collée à un deux-points** — `blabla:https://site/page/.`, le
     marqueur privé de `[web_ref` et de `]`, observé sur Mistral Medium 3.5
     qui sait pourtant réécrire en marqueurs quand on le lui signale.
     `convertColonUrlCitations` (utils.js, pure) la ramène à
     `blabla. [web_ref:URL]`, appelée par `resolveRefMarkers` avant les
     pastilles. Une URL nue ayant des usages légitimes, la conversion exige la
     forme (deux-points COLLÉ, ponctuation de fin de phrase ou fin de ligne,
     hors code) ET une page lue d'après le registre (consultée ou relayée) :
     une URL jamais lue reste un lien ordinaire. Rendu seulement — à la copie
     et au `.md`, une URL nue est déjà un lien.
   - **Marqueur tout prêt en queue de résultat** — la consigne de
     `WEB_DOCTRINE` est lue au début du contexte, loin du moment où le modèle
     écrit. Le résultat d'un appel porteur de `webMeta`, non en erreur et qui
     n'est pas un binaire présenté, reçoit en DERNIÈRE position
     `\nPour citer cette page, à la fin de chaque paragraphe qui s'en sert :
     [web_ref:URL]` (`webCiteNoteFor`, utils.js,
     URL finale sinon celle de l'appel), ajouté à `out` dans la boucle
     d'outils d'api.js : même octets dans le message `tool` et dans le
     `result` persisté. C'est une note MIAOU comme `NOT_PRESENTED_NOTE` :
     `splitToolResultNote` et `splitToolResultNoteRaw` la détachent d'abord
     (`splitWebCiteNote`), l'inspecteur l'affiche avec la note de
     présentation, et l'évacuation la recolle derrière le handle — le
     marqueur survit à un allègement. La clause de placement a été ajoutée
     quand le même modèle, format acquis, regroupait ses sources en fin de
     réponse ; le motif (`WEB_CITE_NOTE_RE`) reconnaît encore la forme courte,
     sans elle, des premiers résultats persistés. Coût : environ 80 caractères
     plus l'URL, par page lue.
   - **Note de recherche** — pendant de la précédente, en queue d'un
     résultat de RECHERCHE : les extraits contiennent souvent déjà la
     réponse, et un modèle modeste s'en contente sans lire ni citer (observé
     sur gemma4:26b, qui attribuait ses chiffres par un domaine entre
     parenthèses). `webSearchNoteFor` (utils.js, pure) reconnaît un résultat
     de recherche à sa FORME — `searchResultItems` non vide, au moins une URL
     http(s) —, jamais au nom de l'outil, et ajoute le littéral fixe
     `WEB_SEARCH_NOTE` (« ces extraits ne sont pas des sources… lis sa page
     avec fetch_url ; son résultat te donnera le marqueur ») : il renvoie à la
     note de citation que la lecture fera apparaître. Exclusive de la note de
     citation (un résultat n'est pas les deux), détachée par le même
     `splitWebCiteNote`. Environ 190 caractères par recherche. Effet mesuré
     partiel : gemma a lu deux pages sur cinq au premier essai.
   - **Sources en liste** — des marqueurs séparés par une virgule ou un
     point-virgule forment UN groupe : `moveWebRefsAfterPunctuation` retire
     d'abord ces séparateurs, sans quoi chaque virgule remontait devant le
     marqueur précédent (`Sources : [a], [b]` rendait `Sources :, [a], [b]`).
     Puis `reduceSourceLines` (utils.js, pure, dernier temps de
     `normalizeRefLinkForms`) réduit à ses seuls marqueurs une ligne qui ne
     contient QUE des marqueurs, un intitulé facultatif (`Sources`,
     `Références`, `Liens`), de l'emphase, une puce et de la ponctuation ;
     un intitulé seul part avec la liste qui le suit, et les lignes de
     marqueurs consécutives fusionnent en un groupe. Ça rend lisible une liste
     finale, sans la redistribuer : rien ne dit quelle page nourrit quel
     paragraphe. Une ligne qui porte un autre mot n'est jamais touchée.

Couche DOM (marked et DOMPurify réels, clic, lightbox, téléchargement, toast,
infobulle d'un lien coupé sur deux lignes, copie et export `.md`) :
`.claude/skills/run-miaou/verify-refs.mjs`. Il rougit si l'on retire le filtre
`fileRefRecordInScope` ou l'ancrage par ligne (`tipAnchorRect`), vérifié par
mutation. Pastilles de source (HTML inline gardé par marked en paragraphe et
en liste, favicon et `data-tip-icon` gardés par DOMPurify, pointillé calculé,
dépli du « +N », infobulle à icône, largeur fixe au survol, stabilité après
évacuation, export, relais du `_meta` par `callRemoteTool`) :
`verify-web-refs.mjs`. Il rougit si `webMeta` sort d'`ACK_COPY_FIELDS`, si le
mémo du registre n'est plus invalidé, ou si la provenance lit `result`,
vérifié par mutation.

## Nom de fichier proposé par le modèle pour un bloc de code (`filename=`)

Le bouton « Télécharger » d'un `<pre>` (posé par `decoratePre`, ui.js) propose
par défaut un nom générique `miaou-snippet.<ext>` (`langExt(lang)`, utils.js).
Le modèle peut fournir un nom explicite sur la ligne d'ouverture de la fence.

1. **Doctrine `CODEBLOCK_DOCTRINE`** (tools.js), **toujours injectée**
   (`systemMessageParts()`/`buildSystemMessage()`, main.js), **inconditionnellement**
   — contrairement aux six doctrines de `ROOT_SYSTEM_PROMPT` (gouvernées par
   `TOOLS.length`) : générer un codeblock n'a aucun rapport avec la présence
   d'outils. Demande au modèle le format `filename=nom.ext` après le langage,
   séparé par un **espace** (pas une virgule — cf. point 2), sans espace dans le
   nom, avec extension. Depuis le lot E3 (`v2`), la doctrine demande aussi le
   `filename=` sur les blocs `mermaid` (ex. `flux-auth.mmd`) : il nomme les
   exports d'image du diagramme, extension remplacée côté application par
   `diagramImageName` (utils.js — cf. `docs/rendering.md`). Constante
   build-time (`v2`), même statut KV cache
   (piège #16) que `ROOT_SYSTEM_PROMPT` : une modification invalide le préfixe
   une fois au déploiement. **Bug payé à l'introduction de cette doctrine** :
   `dispatchSend` (main.js, chemin d'envoi réel) ne construisait PAS le message
   système via `buildSystemMessage()`, mais recopiait localement sa formule de
   concaténation (`[sysParts.root, ..., sysParts.user].filter(Boolean).join(...)`)
   — ajouter `sp.codeblock` dans `buildSystemMessage()` seule ne suffisait donc
   pas, la doctrine restait absente du payload réel malgré un test QuickJS vert
   (le test ne couvre que `buildSystemMessage()`, jamais appelée en prod).
   Corrigé en faisant de `buildSystemMessage(sp)` la fonction réutilisée par
   `dispatchSend` (paramètre `sp` optionnel pour éviter un second appel de
   `systemMessageParts()`, `sysParts` restant par ailleurs nécessaire à
   `buildContextManifest` plus loin dans la même fonction) — un seul point de
   concaténation désormais, conforme à l'audit §6 déjà énoncé mais pas respecté
   dans les faits.
2. **Pourquoi l'espace, pas la virgule.** marked 12.0.0 prend `^\S*` sur l'info
   string pour construire la classe `language-xxx` (renderer par défaut,
   vérifié en désassemblant le bundle CDN). `python, filename=foo.py` (virgule
   collée) produit `class="language-python,"` → Prism ne reconnaît pas le
   langage → coloration cassée. `python filename=foo.py` (espace) produit
   `class="language-python"` correct, mais le renderer par défaut ignore
   silencieusement le reste de l'info string (le filename est perdu) — d'où le
   renderer custom au point 3.
3. **Parsing** : `parseCodeFenceInfo(info)` (utils.js, pure, testée) sépare
   `{ lang, filename }` — `lang` = premier segment `^\S*`, **virgule terminale
   retirée** (tolérance à l'ancienne forme cassée, non-régression) ; `filename`
   cherché dans le reste via `filename=valeur` ou `filename="valeur avec espaces"`
   (guillemets retirés).
4. **Rendu = renderer marked custom**, posé une fois via `marked.use({ renderer:
   { code } })` (ui.js, près de la config Prism), signature `code(text, lang,
   escaped)` — reprend le corps du renderer par défaut (échappement identique,
   pas de double-échappement) en ajoutant l'attribut `data-filename` sur le
   `<code>`, **jamais dans la classe**. Pur/déterministe. S'applique aussi à
   `renderUserMd` (même instance `marked` globale, souhaité : un message
   utilisateur collé peut porter un codeblock nommé).
5. **Consommation au download** : `decoratePre` lit `code.getAttribute('data-filename')`,
   passe par `sanitizeDownloadName(name, lang)` (utils.js, pure, testée) —
   retire séparateurs de chemin (`/`, `\`), caractères de contrôle, points de
   tête (anti path-traversal ceinture-bretelles ; `downloadFile` n'écrit que via
   `<a download>`, pas de risque serveur, mais un nom absurde ne doit pas être
   proposé) ; suffixe `.<langExt>` si l'extension est absente (filet de
   sécurité, la doctrine demande l'extension au modèle). Chaîne vide en sortie
   → repli sur `miaou-snippet.<ext>`. Si `data-filename` absent : comportement
   inchangé.
5bis. **Bloc de ressource présenté par MIAOU** (`renderResourceText`, acks.js) :
   ce `<pre>` n'est pas issu d'une fence du modèle, donc **aucun `filename=`
   n'existe** pour l'alimenter — il retombait sur `miaou-snippet.txt`, perdant
   à la fois le nom choisi par le modèle à la création de la ressource et
   l'extension du mime. `renderResourceText` pose donc lui-même le
   `data-filename` que `decoratePre` lira, calculé par le nommeur **partagé**
   `resourceDownloadName(uri, mimeType)` (cf. section « Nommage » plus haut) —
   pas une seconde règle de nommage. Le nom transite par `resource.uri`, que
   `makeResourcePresentBlock` (resources.js) renseigne désormais pour la classe
   `inline` comme il le faisait déjà pour la classe `binary`. Le nom étant déjà
   extensionné, `sanitizeDownloadName` de l'étape 5 le laisse intact.
   L'étiquette de langage du même bloc vient de `mimeToLang` (acks.js), qui
   connaît `csv` : un `text/csv` s'affiche `csv` et non plus `text`.
6. **Pas d'affichage du filename dans le header `.code-head`** dans ce lot
   (décision explicite : pas de spec visuelle pour ce header, et un composant
   visuel ne se redessine pas sans spec) — le nom n'est utilisé que pour le
   download. `decoratePre` reste le **chemin unique** de décoration des `<pre>`
   (rendu message ET rendu ressource texte en bloc de code, `renderResourceText`).
