# Spaces / « Espaces » (lot C)

Espaces de travail mutuellement hermétiques : un Space regroupe des
conversations (et leurs pièces jointes) et des souvenirs qui lui sont propres.
La zone hors-Space historique est elle-même un Space — le **default Space**
(id fixe `DEFAULT_SPACE_ID`, actuellement `'default'`, nom d'affichage
« Général ») — pas de cas particulier structurel. Un scope `'profile'`
existe **au-dessus** des Spaces pour les souvenirs uniquement : global,
injecté dans tous les Spaces.

Décisions actées (lot C,
décisions reprises ici) :
- Nom d'affichage du default Space : « Général ».
- Ligne « Espace : &lt;nom&gt; » dans `<miaou_context>` (visible au modèle).
- Space actif persisté entre sessions (`miaou-active-space`, string brute).
- Badge topbar masqué dans le default Space (posé avec l'UI du lot C).

## Schéma (voir `docs/storage.md` pour le détail complet)

- `miaou-spaces` : `[{ id, name, description?, createdAt }]`. `description`
  (texte libre) est **ajoutée après** le prompt système utilisateur global —
  ce n'est PAS un system prompt de substitution.
- `includeUserPrompt` (booléen, absent = `true`) : l'Espace inclut-il le
  prompt système utilisateur des Paramètres ? Cf. § dédié plus bas.
- `miaou-active-space` : string brute, id du Space actif.
- Conversations : `spaceId?` (absent = `DEFAULT_SPACE_ID`).
- Souvenirs (`miaou-memories`) : `scope?` (`'profile'` ou un `spaceId`, absent
  = `DEFAULT_SPACE_ID` après migration).
- Migration idempotente `migrateSpacesIfNeeded()` (storage.js), rejouée à
  chaque chargement (`init()`, avant tout rendu) — pas un one-shot.

## Herméticité (voir piège n°18, `CLAUDE.md`, et `docs/pitfalls-detail.md`)

Prédicat unique `spaceConvIds(spaceId, convs)` (storage.js, pur). Sites
branchés avec l'herméticité :
- `renderConvList()` (ui.js) : filtre `listAllConversations()` sur
  `c.spaceId === activeSpaceId`.
- `conv__list` / `conv__get` (tools.js) : réponse
  « introuvable » identique à un id inexistant pour toute conversation hors
  Space actif — pas d'oracle. Résumé orphelin (conversation supprimée) traité
  comme default Space.
- Sélection d'injection de résumés : `searchSummaries(text, excludeId,
  spaceId)` (api.js) exclut les résumés hors-Space.
- Mémoire : `buildMemoryEntriesBlock()` injecte scope `'profile'` +
  `activeSpaceId` ; `memory__create` stampe le Space actif ; `memory__update`/
  `memory__delete` refusent hors-**portée** (« Souvenir introuvable. »).
  **La portée est `memoryScopesForSpace(activeSpaceId)`** (storage.js, pure) =
  `['profile', activeSpaceId]`, et c'est la MÊME source pour ce qui est injecté
  au modèle et pour ce qu'il peut modifier — prédicat `isMemoryInScope`, jamais
  un filtre réécrit localement (même discipline que `spaceConvIds`, piège 18).
  `'profile'` est un scope **transverse**, pas « un autre Space » : il est
  au-dessus de la frontière que protège l'herméticité, pas de l'autre côté.
  *Régression corrigée* : les deux handlers testaient `scope !== activeSpaceId`,
  ce qui excluait `'profile'` — le modèle recevait « introuvable » sur une
  entrée qu'on venait de lui injecter avec son id (mensonge, pas herméticité).
  Un souvenir d'un autre Space, lui, reste bien invisible ET intouchable.
- **Asymétrie assumée de `memory__create`** : le modèle peut corriger et
  supprimer en profil, jamais y créer — `create` stampe toujours `activeSpaceId`,
  la promotion Space → profil restant une action UI (`promoteMemoryEntry`).
  Décision maintenue explicitement : corriger un fait déjà accepté en profil est
  un geste moins engageant que d'en installer un nouveau.
- **Tout ce qui décrit l'Espace actif vit dans UNE part du message système** :
  `buildSpaceBlock(space, libraryNote, memories)` (main.js, pure) — en-tête
  nommant l'Espace, puis description (`formatSpaceDescription`), note de
  bibliothèque et souvenirs de scope Space. La `description` reste **ajoutée**,
  jamais substituée au prompt système global (brief C, corrigé) : les deux
  coexistent, en deux parts distinctes mais **adjacentes** — le bloc Espace
  ferme le message système, juste après le prompt utilisateur, parce que celui-ci
  est général et que la description d'Espace en est un complément (ordre de
  lecture d'avant le regroupement, quand elle lui était concaténée ; garde de
  position testée sur le join réel, cf. `docs/context-inspector.md`). Changer de Space change
  donc le system message (assumé, casse le préfixe KV le temps du switch —
  piège 16), mais **en une seule césure** puisque tout ce qu'un switch invalide
  est contigu.
- **L'en-tête du bloc porte le référentiel.** `<miaou_context>` portait
  auparavant une ligne « Espace : &lt;nom&gt; » ; elle en a été retirée (le nom
  y était repayé à chaque tour pour redire ce que le système disait déjà), et
  c'est l'en-tête qui établit désormais, une fois, que ce qui suit décrit
  l'Espace COURANT. Ne pas retirer cet en-tête en croyant supprimer du
  décorum : sans lui le bloc ne dit plus de quel Espace il parle.

**Inclusion du prompt système utilisateur, par Espace.** Par défaut chaque
Espace reçoit le prompt utilisateur des Paramètres (part `user`) ; un Espace
peut s'en passer (`includeUserPrompt: false`, interrupteur de l'écran Espace).
Prédicat UNIQUE `spaceIncludesUserPrompt(space)` (storage.js, pur), lu par
`systemMessageParts` (sur le MÊME `space` que le bloc Espace), l'écran Espace et
la mention des Paramètres (`spacesExcludingUserPrompt` → `userPromptSpacesHint`,
sous le champ du prompt) — jamais `space.includeUserPrompt` relu à côté, qui
oublierait le défaut (champ absent sur les Espaces antérieurs) ou l'exception.
**Le default Space l'inclut toujours** : interrupteur coché, figé, ligne grisée
(`.check-row.is-locked`) et raison dans le hint ; forcé à `true` aussi à
l'écriture (`normalizeSpace`), pour qu'un import ou un pair n'y écrive pas
`false`. La description reste envoyée dans tous les cas : l'exclusion ne touche
que la part `user`. Côté inspecteur, l'exclusion d'un prompt NON VIDE produit
une ligne `user_prompt` à zéro, libellée « exclu par l'Espace », plutôt qu'une
absence indiscernable d'un prompt vide (`userPromptForm`, cf.
`docs/context-inspector.md`). Basculer le réglage de l'Espace actif invalide le
manifeste du dernier envoi (hors génération en vol), comme un changement MCP ;
un pair qui modifie le registre fait de même (`space-list`, multitab.js).
Coût KV : une bascule change le message système une fois (piège 16, assumé).
Couvert en navigateur par `verify-spaces-batch.mjs` (bloc 12), et en QuickJS
par `test-context.js`/`test-storage.js`/`test-ui.js`.

**Exception cross-Space assumée n°1 (lot F).** Le sous-mode « recherche de
conversation » de la palette de commandes (`cmdkConvItems`, ui.js) perce
délibérément cette herméticité : il cherche dans **tous** les Spaces (`listAllConversations()`, pas `spaceConvIds`), annote chaque résultat
de son Space, priorise le Space actif en tête (`rankConvResults`, pur) et
**suit** le Space cible (`followSpace`) avant d'ouvrir une conversation d'un
autre Space. La recherche sidebar (`renderConvList`) reste scopée. Décision
Julien 2026-07-11 — cf. `docs/command-palette.md` et piège n°18.

**Exception cross-Space assumée n°2 (lot T-2, badges d'activité).** Les
pastilles d'agrégation du sélecteur d'Espaces et du hamburger
(`spaceBadgeState` / `aggregateBadgeState`, main.js) lisent l'activité de
**tous** les Spaces. C'est le sens même de l'affordance : sans elle, une
génération lancée dans un autre Space serait totalement silencieuse une fois
qu'on l'a quitté (T-1 fait survivre la génération, encore faut-il pouvoir la
retrouver). Portée strictement bornée — on expose l'**existence** d'une
activité et le **nom de l'Espace**, jamais un titre de conversation ni un
contenu : un Space reste hermétique quant à ce qu'il contient, on ne divulgue
que le fait qu'il travaille. La source du working est `gen.spaceId` (figé au
démarrage de la génération, T-1), jamais un filtre `c.spaceId === x` réécrit
hors de ces deux fonctions. Cliquer une ligne d'Espace **bascule** dessus
(`pickSpace`, comportement inchangé) : aller directement au fil concerné depuis
un autre Space reste hors périmètre. Cf. `docs/badges.md` et piège n°18.

**Exception cross-Space assumée n°3 (lot AG, toasts).** Les toasts qui mènent à
une conversation — réveil de parent échoué (`wake:<parentId>`), et le nom cité
par une troncature refusée (`truncate:<convId>`) — sont affichés quel que soit
le Space de la conversation : l'événement survient là où l'utilisateur ne
regarde pas, et le taire parce qu'il est ailleurs serait le défaut même que le
toast corrige. Le clic emprunte le geste déjà sanctionné de l'inventaire des
agents (`gotoAgentInventoryRow` : `followSpace` puis `selectConv`), donc ne
montre jamais un fil hors du Space actif. Décision Julien, S5 du lot AG — cf.
`docs/toasts.md`.

## UI

- **Sélecteur de Space** (`#space-select`, tête de sidebar, au-dessus de la
  recherche) : bouton pilule (`toggleSpaceMenu`) + menu `.model-menu`
  générique (`renderSpaceMenu`, ui.js) — même mécanique que le sélecteur de
  modèle du composer, **pas de `<select>` natif** (règle projet). Chaque ligne
  affiche le nom du Space ; clic sur le nom ou le check → `pickSpace(id)` ;
  crayon (`.space-opt-edit`) → `openSpaceScreen(id)` sans changer de Space
  actif. Ligne finale « + Nouvel espace » → `createSpaceAndOpen()` (génère un
  id, crée le Space nommé « Nouvel espace », ouvre son écran pour saisie
  immédiate du vrai nom).
- **Switch de Space** (`pickSpace`, ui.js) : no-op si déjà actif ; sinon fige
  `currentConvId` avant de le perdre (comme `newConversation`/`selectConv`),
  `activeSpaceId` + persistance (`setActiveSpaceId`), `resetToEmpty()` (fil +
  sidebar vidés/re-rendus dans le nouveau Space), `syncSpaceUI()` (pilule +
  badge), puis `summarizeIfNeeded(leaving)` en arrière-plan sur la
  conversation quittée — même pattern que `newConversation`.
- **Badge topbar** (`#topbar-space-badge`, `.topbar-left`) : même fondu que
  `.topbar-brand` (visible sidebar repliée uniquement, classe
  `.app.booted:not(.sidebar-open)`), **masqué en plus** par `[hidden]` posé
  côté JS (`syncSpaceUI`) quand `activeSpaceId === DEFAULT_SPACE_ID` — deux
  conditions indépendantes qui se cumulent, ne pas les confondre.
- **Écran Space** (`#space-drawer`, pattern sous-drawer MCP, seul drawer ouvert
  à GAUCHE — `.drawer-left`, il naît du sélecteur dans la sidebar) : `openSpaceScreen(id)`
  peuple nom/description, désactive le champ nom et masque le bouton
  suppression si `id === DEFAULT_SPACE_ID` (non renommable-nom-vide, non
  supprimable). **Depuis le passage aux onglets sidebar (ci-dessous), le
  drawer ne porte plus que nom/description/suppression** — souvenirs et
  fichiers en ont été retirés (ne s'y rendent plus à l'ouverture).
  `onSaveSpaceScreen()` valide un nom non vide (sauf default, dont le
  nom est laissé intact si le champ est vidé par erreur) et persiste via
  `upsertSpace`. **Suppression d'un Space** (`onDeleteSpaceScreen`) : arm-then-run
  (`armThenRun`, même pattern que la poubelle sidebar) avec le libellé du
  bouton portant les comptes (« Supprimer (N conv., M souvenirs) ») ; la
  confirmation exécute la cascade = boucle `deleteConv` sur chaque conversation
  du Space (cascade IDB attachments déjà gérée par `deleteConv`) + `forgetMemory`
  sur chaque souvenir scopé (hard delete, pas de tombstone : le Space entier
  disparaît) + `deleteSpaceEntry`. Si le Space supprimé était l'actif, bascule
  immédiatement vers le default Space (`resetToEmpty` + persistance). Profile
  intact dans tous les cas — jamais touché par cette cascade.
- **Onglets sidebar « Conversations / Fichiers / Souvenirs »** (`#space-tabs`,
  sous le sélecteur de Space, `selectSpaceTab(tab)` ui.js) : remplacent
  l'ancien emplacement drawer pour la gestion courante des fichiers/souvenirs
  d'un Space — swap complet d'une zone unique (`#conv-list` /
  `#space-files-panel` / `#space-memory-panel`), pas trois zones de scroll
  indépendantes. Conversations reste seul onglet à porter `#sidebar-search`
  (masquée sur les deux autres) et le mode déplacement (`exitMoveModeIfActive()`
  appelé en quittant l'onglet Conversations). L'onglet actif retombe sur
  Conversations à chaque changement de Space actif (`resetSpaceTab()`, appelé
  depuis `pickSpace`/`followSpace`) — jamais de bibliothèque affichée « en
  retard » sur le Space qu'on vient de quitter. Les rendus (`renderSpaceFilesList`,
  `renderMemoryList('space-memory-list', activeSpaceId)`) sont déclenchés à
  la sélection de l'onglet, pas à l'ouverture du drawer.
- **Liste mémoire paramétrée** (`renderMemoryList(containerId, scope)`,
  ui.js) : un seul jeu de fonctions pour le drawer réglages (profile,
  `containerId` et `scope` par défaut) et l'onglet Souvenirs sidebar (`scope` =
  id du Space actif). L'input d'ajout est namespacé par conteneur
  (`mem-add-input-<containerId>`) ; les ids par entrée restent globaux (id de
  souvenir unique). **Promotion Space → profile** (`promoteMemoryEntry`,
  bouton visible uniquement quand `scope !== 'profile'`) : réécrit `scope` en
  place, pas de nouvelle entrée. **Démotion volontairement absente en v1** —
  non-goal, à revalider explicitement si demandée plus tard. CRUD (ajout,
  suppression, oubli, restauration) rafraîchit en plus le libellé du bouton
  de suppression du drawer Space si celui-ci est ouvert sur le même Space
  (`_spaceScreenId === scope` → `syncSpaceDeleteLabel`), pour ne pas afficher
  un compte périmé si les deux surfaces sont ouvertes en même temps.
- **Rafraîchissement au point d'écriture** : `persistMemories` (storage.js)
  appelle `refreshVisibleMemoryLists` (ui.js), qui re-rend les deux listes
  déjà rendues et resynchronise le libellé de suppression du drawer Space —
  quel que soit l'écrivain, outils `memory__*` du modèle compris (sans DOM,
  ils n'avaient personne pour le faire : la liste ouverte à côté du fil
  gardait l'ancien contenu). Une liste en cours de saisie (focus dedans,
  édition ouverte, brouillon d'ajout) est laissée telle quelle ; le geste qui
  conclut la saisie re-rend de toute façon. Vérifié de bout en bout, appel
  par un modèle stubé compris, par `verify-memory-update.mjs`.
- **Drawer réglages « Souvenirs »** devient l'onglet **Profil** (libellé
  renommé côté HTML et bouton d'ouverture) : gère exclusivement le scope
  `'profile'` (appel `renderMemoryList()` sans argument = défaut) — pas de
  liste mixte, pas de badge de scope à afficher.
- **Création de conversation** : `ensureConversation()` (main.js) stampe
  `spaceId: activeSpaceId` au moment de la création (point unique).
- **Déplacement de conversation entre Spaces (brief Cter, livré)** :
  lot-C livrait l'herméticité d'abord et différait le déplacement (non-goal
  v1 initial, **levé**). Seule mutation : `conv.spaceId` — résumés,
  souvenirs et pièces jointes suivent automatiquement (scopés par `convId`,
  jamais de copie côté Space).
  - **Persistance (lot U-1)** : `moveSelectedConversations(targetSpaceId)`
    (main.js) écrit `spaceId` par id déplacé via `persistConversationField`,
    qui ne touche **jamais** `messages` — une conversation froide n'a pas les
    siens en RAM (cache LRU d'étage 2), un `saveConversation` du record
    reconstruit la viderait. L'ancien helper pur `moveConversationsToSpace`
    est supprimé : il produisait un tableau complet destiné à un
    `persistConversations` global, primitive qui n'existe plus.
  - **UX (rien de visible au repos, contrainte dure)** : déclenchée par
    l'item « Déplacer des conversations… » du menu Space (`renderSpaceMenu`,
    après « + Nouvel espace », masqué si `loadSpaces().length < 2`) →
    `enterMoveMode()`. Bascule `#conv-list` en `.select-mode` (ui.js,
    `_moveMode`/`_moveSelection`), fait apparaître une checkbox par
    conversation (`convItemEl`, `toggleConvSelection`). Dès ≥1 sélection,
    une barre contextuelle (`#move-bar`, `renderMoveBar`) apparaît sous la
    liste : compteur, destination via `cfgPillSelect` (jamais de `<select>`
    natif), bouton Déplacer, bouton Annuler.
  - **Sortie du mode sélection** — un point de sortie unique,
    `exitMoveModeIfActive()`, appelé depuis `runGenerationFromCurrentThread()`
    (main.js) : ce point couvre `sendMessage`, `editUserMessage` ET
    `regenerateResponse` (piège 12 — les trois partagent ce même point de
    convergence, contrairement à une lecture littérale du brief qui ne
    nommait que `sendMessage`). Sortie aussi sur Cancel (`exitMoveMode()`)
    et sur move effectué. Changer de Space actif (`pickSpace`) pendant une
    sélection en cours vide aussi la sélection (décision : le switch
    équivaut à un changement d'intention, symétrique à la sortie du mode sélection).
  - **Follow post-déplacement** : si la conversation ouverte fait partie du
    lot déplacé, la vue bascule vers le Space destination SANS vider le fil
    (`followSpace(id)`, variante de `pickSpace` sans `resetToEmpty()` ni
    `summarizeIfNeeded` — on ne quitte rien, on suit). Si la conversation
    ouverte n'est PAS dans le lot, rien ne bouge pour elle : le follow est
    strictement borné à son propre cas, pas de bascule de filtre par
    ricochet. `_lastContextManifest` est invalidé dans les deux branches où
    la conv suivie change de Space (piège 16/18).
  - Décisions et audit complet (alternatives écartées, ambiguïtés tranchées) :
    lot Cter.

## Bibliothèque de fichiers d'espace (lot Cbis)

Non-goal v1 (ci-dessous) **levé** : chaque Space a sa propre bibliothèque de
fichiers, hermétique comme le reste (piège 18), persistante à travers les
conversations. Distincte des pièces jointes de message (lot A, `att-N`,
ephémères — restent inchangées) : la bibliothèque est le chemin persistant.

- **Stockage** : store IDB `resources` réutilisé (pas de store dédié, pas de
  clé localStorage), discriminant `kind:'library'` + `spaceId`, index `by_space`
  (IDB v3). Détail complet : `docs/storage.md`.
- **Ingestion** — trois chemins :
  1. **Upload direct** depuis l'onglet sidebar « Fichiers » (`ingestLibraryFile`,
     main.js) — mêmes caps que les pièces jointes (image 1536px q0.85, texte
     sous `ATTACHMENT_TEXT_MAX_BYTES` inline, binaire tel quel — le seuil est
     lu depuis la constante, jamais recopié : c'est une borne de contexte, pas
     de stockage, et il a déjà bougé). Cible `activeSpaceId` (pas
     `_spaceScreenId` — indépendant du drawer, cf. section UI ci-dessus).
     **Deux gestes, un seul chemin** : le bouton « Ajouter un fichier »
     (`<input type=file>` masqué) et le **drag&drop sur le panneau**
     (`#space-files-panel`, `onSpaceFilesDrop`) convergent tous deux vers
     `ingestLibraryFiles` (ui.js) — ingestion séquentielle, re-render, puis
     déclenchement d'une description par fichier. La restriction « seulement en mode
     bibliothèque » est **structurelle** : le panneau porte `hidden` sur les
     deux autres onglets et ne reçoit alors aucun événement de drag, donc rien
     à resynchroniser depuis `selectSpaceTab`. Pas de filtre de type au drop
     (contrairement au drawer skills, restreint au `.md`) : le tri par caps est
     celui d'`ingestLibraryFile`. Retour visuel `.dragover` sur
     `.space-side-panel` (sidebar.css), même vocabulaire que `.main.dragover`
     et `.drawer.dragover`.
  2. **Promotion utilisateur** : action « Ajouter à la bibliothèque de
     l'espace » sur un attachment de message déjà envoyé (chip, `.att-promote`,
     `promoteAttachmentToLibrary`, ui.js) — copie immédiate, pas de gate (déjà
     une action utilisateur explicite), l'attachment d'origine reste intact.
  3. **Promotion modèle** via l'outil `miaou__files__promote(ref, description,
     name?)` — **sous le mode de la bibliothèque** (lot AZ-2, voir ci-dessous). Depuis le
     lot V, `ref` accepte **deux familles de handle** : `att-N` (pièce jointe du
     tour courant) et `res_<id>` (ressource de session). Cette seconde famille
     ouvre le **dépôt d'un contenu produit par le modèle lui-même** :
     `resource__create` puis `files__promote` sur le handle renvoyé. Avant, un
     contenu généré en réponse (un CSV, un script) n'avait **aucun** chemin vers
     la bibliothèque — le modèle ne pouvait que proposer à l'utilisateur de le
     copier, l'enregistrer sur sa machine, puis le rejoindre. `file-<id>` est
     **refusé explicitement** (déjà dans la bibliothèque) plutôt que traité en
     « introuvable » : ce n'est pas une question d'herméticité, et le silence
     laisserait le modèle croire à une copie effectuée.
     La résolution passe par `resolveHandleRecord` (tools.js, source de vérité
     unique handle → record, partagée avec `js__eval` et le chemin d'inflation
     docs), **pas** par un `getCachedRecordByAttId` direct : l'herméticité
     (piège 18) est héritée gratuitement — le cache session EST le filtre,
     aucun scope réécrit dans le handler. La décision de famille vit dans
     `validateFilesPromoteArgs` (pure, testée QuickJS).
- **Accès modèle (lecture)** : `miaou__files__list` / `miaou__files__read`,
  read-only, scopés au Space actif (`getCachedLibraryEntriesBySpace`), même
  posture no-oracle que `conv__get` sur id étranger/inconnu. Lecture
  binaire routée via le hook d'inflation mcp_docs généralisé (att-N ou
  file-<id>, cf. `docs/mcp.md`). Détail : `docs/tools.md`.
- **Contexte** : deux formes exclusives et **co-localisées**, arbitrées par le
  réglage `libraryManifestInContext` (storage.js, **défaut `false`**). Toutes
  deux vivent **dans le bloc Espace** du message système, au même endroit — et
  non comme une part autonome : elles décrivent l'Espace, donc elles vivent avec
  le reste de ce qui le décrit.
  - **Défaut — note courte** (`buildLibraryNoteBlock`, resources.js) : une
    phrase annonçant le cardinal de la bibliothèque et renvoyant à `files__list`
    pour le détail. C'est ce régime qui rend la `description` d'un fichier
    nécessaire dans la réponse de `files__list` : sans elle, elle serait
    inatteignable par défaut.
  - **Sur demande — manifeste complet** (`buildLibraryManifestBlock`) : une
    ligne d'intro nommant le Space (« Fichiers disponibles dans l'espace X : »),
    puis une ligne par fichier, description incluse si elle existe. `''` si la
    bibliothèque est vide.
  - **Exclusivité** : l'une REMPLACE l'autre, jamais les deux — le bloc
    n'annonce pas un cardinal qu'il développe juste en dessous. Gardé par un
    test, sur une bibliothèque réellement peuplée (sans fichier, les deux
    producteurs rendent `''` et l'assertion serait verte sans rien prouver).

  **Le manifeste a d'abord vécu dans le préfixe éphémère**, au motif que « sa
  taille suit la bibliothèque, donc chaque dépôt de fichier invaliderait un
  préfixe d'autant plus cher ». Le motif était faux, et c'est la faute
  symétrique du piège 16 : la taille d'un bloc ne le rend pas invalidant, seule
  sa **fréquence de changement** le fait. Cette liste ne bouge qu'à un geste
  explicite — déposer un fichier, en retirer un, changer d'Espace —, jamais d'un
  tour à l'autre. En système elle est donc cachée une fois puis servie
  gratuitement, alors qu'en éphémère elle glissait derrière chaque nouveau
  message user et se repayait à **chaque tour**, d'autant plus cher qu'elle est
  grosse. Un gros bloc stable est exactement ce qu'un cache par préfixe sert le
  mieux.

  Côté inspecteur, les deux formes partagent l'entrée `space` puisqu'elles
  partagent un emplacement : le libellé reste court et fixe, c'est la **tooltip**
  qui dit laquelle est là, depuis `systemMessageParts().libraryForm`.
  Cf. `docs/context-inspector.md`.
  Détail : pitfalls-detail.md, piège 18.
- **Mode de la bibliothèque (lot AZ-2).** Les écritures du modèle — dépôt
  (`files__promote`), édition par passages (`files__edit`), remplacement
  complet (`files__write`) — passent par un mode, les trois premiers de `local`
  (mêmes ids, mêmes noms, `LIBRARY_MODE_IDS`, modes.js) : « Lecture seule »
  refuse, « Demander » pose une carte (file de questions d'AZ-0), « Fichiers
  libres » écrit. L'Espace porte un défaut (`libraryMode`, absent = Demander)
  et un plafond (`libraryMaxMode`, absent = Fichiers libres), gardés par
  `normalizeSpace` (`normalizeSpaceLibraryModes` : valeurs illisibles retirées,
  défaut ramené au plafond) et réglés dans l'écran d'Espace (Général compris).
  Une conversation surcharge le défaut (`conv.libraryMode`, variable d'écran
  `currentConvLibraryMode` avant le premier envoi), jamais au-dessus du
  plafond. LA lecture : `libraryModeFor(ctx)` — conversation racine d'un agent,
  Espace de la GÉNÉRATION (`ctx.spaceId`, jamais l'Espace affiché), relue à
  chaque appel ; pur `effectiveLibraryMode`. LE point d'écriture :
  `setLibraryMode(convId, mode | null)`. Le consentement par doctrine (voie B,
  décision Cbis-4, et son exception « la demande EST le consentement ») a
  disparu : la carte est bâtie sur les arguments réels de l'appel, il n'y a
  plus de question `ask_confirmation` avant un dépôt. Un agent ne modifie rien
  dans la bibliothèque et n'y dépose qu'en Fichiers libres (règle d'AZ-i).
  Pilule et menu communs avec `local` : voir `docs/tools.md` (« Écritures dans
  la bibliothèque »).
- **Suppression** : cascade de suppression de Space purge aussi ses fichiers
  (`getResourcesBySpace` + `deleteResource` par entrée) ; suppression d'une
  conversation ne touche jamais les fichiers d'espace, y compris ceux promus
  depuis elle (copiés, provenance informationnelle via `source`).
- **Non-goals (bibliothèque)** : pas de suppression de fichier par le modèle
  (AZ-j) ; la mise à jour par le modèle, longtemps hors champ, existe depuis le
  lot AZ-2 (`files__edit`, `files__write`, sous le mode). Pas de partage
  inter-Space, pas de dédup/dossiers/tags, pas de pagination de `files__list`.
  Les versions (AZ-2) servent le « défaire » des écritures du modèle, pas un
  historique consultable.

### Descriptions de fichiers (lot Cbis-5)

Transforme le manifeste de métadonnées froides en index sémantique — même
posture que les résumés de conversation (`summarizeIfNeeded`/
`miaou-summaries`), pas le même contenu : **ce n'est pas un résumé du
contenu du fichier**, c'est une description de ce que le fichier EST (nature,
sujets couverts, structure) pour que le modèle juge s'il doit l'ouvrir
(`files__read`) avant de s'en servir — un résumé condenserait l'information,
une description aide à décider de la lire ou non. Revu après retour
utilisateur (le prompt initial produisait un résumé exploitable seul, pas une
aide à la décision de lecture).

- **Trigger à l'ingestion, jamais un daemon.** `describeFileIfNeeded(fileId,
  onStatus, force?)` (main.js) est appelée une fois par fichier :
  - upload direct (voie 1, `onSpaceFilesSelected`) — fire-and-forget après
    le re-render de la liste, un appel par fichier, indépendants entre eux ;
  - promotion utilisateur (voie 2, `promoteAttachmentToLibrary`) —
    fire-and-forget, sans callback de statut : l'utilisateur est dans une
    conversation, et l'onglet « Fichiers » de la sidebar, s'il est ouvert,
    montrera la description à son prochain re-render plutôt qu'en direct.
    Le fichier lui-même, en revanche, y apparaît immédiatement (cf.
    « Rafraîchissement de la bibliothèque affichée » ci-dessous) ;
  - **jamais** pour la promotion modèle (voie 3, `files__promote`) : la
    `description` y est déjà fournie par le modèle et stockée telle quelle (arbitrage confirmé), une génération de description supplémentaire serait un doublon.
  Pas de queue, pas de retry : un échec laisse le fichier sans description,
  plus une action manuelle « Régénérer la description » sur la carte
  (`onRegenerateFileDescription`, paramètre `force=true` — ignore le toggle ET
  une description déjà présente).
  **Le record est relu APRÈS la rédaction**, jamais l'instantané lu avant
  réécrit : `putResource` étant un `put` intégral, cet instantané écraserait un
  renommage fait pendant la rédaction (jusqu'à 60 s) et ressusciterait un
  fichier supprimé entre-temps. Disparu → statut `failed`, rien d'écrit
  (piège 24 b, même discipline que les résumés au piège 20). C'est le pendant
  de la relecture de `renameLibraryFile` : les deux écrivains relisent, dans
  les deux sens.
- **Extraction** : texte (`class:'inline'`) → contenu déchiffré, tronqué à
  `FILE_DESCRIPTION_EXTRACT_MAX_CHARS` (8 kB, proposition confirmée) ;
  binaire → **appel direct** à `mcpRpc` via `findDocsInflationTool()` +
  `extractBinaryFileTextForDescription()` (tools.js) — **PAS** le hook
  dispatcher `callDocsInflatedRemoteTool` du §4 (accès modèle en lecture) : celui-ci est conçu pour un
  tool_call du **modèle** (pousse un ack visible, dépend d'une conversation en
  cours), alors qu'une description de fichier est une opération applicative en
  arrière-plan, sans ack, potentiellement hors de toute conversation ouverte
  (upload direct). `findDocsInflationTool()` reproduit la même détection sans
  nom en dur (`ref`+`content_b64` déclarés) mais retourne `(server, toolName)`
  pour un appel `mcpRpc(server, 'tools/call', …)` direct ; `session_id`
  synthétique `'lib-description-' + fileId` (pas un id de conversation —
  l'ingestion n'en a pas forcément une).
  **Bug corrigé après retour utilisateur** : un serveur d'extraction expose
  souvent plusieurs outils déclarant `ref`+`content_b64` (mcp_docs :
  `list`/`read`/`search`) — le premier trouvé n'est pas forcément celui qui
  lit du contenu. `findDocsInflationTool()` filtre désormais aussi sur
  `_declaresContentReadSignature` (présence de `char_start`/`line_start`,
  absence de `query`), cf. `docs/mcp.md` point 14 pour le détail complet et la
  convention à respecter par tout futur serveur d'extraction.
- **Appel de description** : `silentCompletion` + no-think (`silentReasoningEffort`, api.js),
  prompt constant dédié `FILE_DESCRIPTION_PROMPT` (**distinct** de
  `SUMMARY_PROMPT`, qui cible une conversation en JSON summary+keywords, et
  sémantiquement distinct d'un résumé — cf. plus haut) — sortie texte libre,
  cap strict ≤ 2 phrases, interdiction explicite des expressions temporelles
  relatives (la description atterrit dans le manifeste `<miaou_context>`,
  byte-stable tant qu'elle ne change pas — piège 18/16). Stockée dans
  `record.description` via `capFileDescription` (cap dur 240 car., cf.
  `docs/storage.md`).
- **Description par l'image (lot V-9)** — deux fichiers dont l'extraction texte
  ne donne RIEN par nature sont décrits en donnant l'image à voir au modèle,
  plutôt que d'échouer. C'est le même principe qu'au lot V-8 côté conversation
  (`docs__render_page`, cf. `docs/documents.md`) : quand le texte manque, on
  rend la page.
  - **PDF scanné** : `describePdfForLibrary` (docs.js) pose `scanned: true` sur
    l'objet `out` que lui passe l'appelant quand la page 1 ne rend aucun texte
    alors que le document a bien une page. Canal de retour **annexe** (objet
    muté) plutôt qu'un type de retour élargi : `DOC_DESCRIBERS` est une table
    dont toutes les entrées rendent `string|null`, et faire diverger le PDF seul
    obligerait chaque consommateur de la table à connaître l'exception.
    `extractBinaryFileTextForDescription` (tools.js) ne fait que le propager.
    L'image est alors rendue par `renderPdfPageImage` — **la même fonction que
    `docs__render_page`**, jamais un second chemin de rendu (il divergerait en
    silence sur les caps et les échelles de dégradation). **Page 1 seulement** :
    c'est une description, pas une lecture, même borne que
    `describePdfForLibrary` lui-même.
  - **Image de bibliothèque** : le skip « v1, pas de modèle vision dédié » des descriptions
    est **levé**. Le modèle actif est celui-là même qui lit une page rendue en
    conversation depuis V-8 : le tenir pour aveugle a priori n'avait plus de
    raison d'être. Base64 direct depuis les octets du record (`arrayBufferToBase64`),
    aucun ré-encodage canvas — le modèle n'a pas besoin d'un PNG de ce qui est
    déjà un JPEG. Le texte d'accompagnement est `formatLibraryFileHeadline`
    (main.js, **pure**, dérivée des seuls champs figés `name`/`mime`/`size` :
    aucun octet, aucune date — la description atterrit dans le manifeste
    `<miaou_context>`, qui doit rester byte-stable, piège 16).
  - **Fallback si le backend refuse l'image** : `silentCompletion` dégrade et
    rejoue **sans elle** (cf. juste en dessous). Le modèle rédige alors une
    description à partir de ce qui reste — en-tête PDF, ou identité du fichier —
    fût-ce pour dire qu'il n'a pas de matière. Ce n'est PAS un échec de
    description : d'où le choix de joindre l'en-tête PDF **en plus** de l'image
    plutôt que l'image seule, sans quoi le rejeu dégradé n'aurait plus rien du
    tout à décrire.
  - **Un échec de rendu** (cap `PDF_RENDER_MAX_B64` dépassé, pdf.js indisponible)
    retombe sur le chemin texte seul (`libraryDescriptionImage` rend `null`) —
    dégradé, jamais bloquant, comme tout ce chemin d'ingestion.
- **Dégradation vision-less de `silentCompletion` (lot V-9)** : ce chemin envoie
  désormais des content parts image, donc il lui faut la même dégradation que le
  chemin de génération — via les **mêmes helpers** (`shouldDegradeVision` /
  `applyVisionDegradation` / `claimVisionRetry`, api.js), extraits à cette
  occasion et partagés avec `streamCompletion`. Deux formules séparées
  divergeraient en silence : un endpoint marqué non-vision par une génération
  continuerait de recevoir des images depuis l'ingestion, et re-essuierait le
  même 400 à chaque dépôt de fichier. Trois points de vigilance :
  - **Volatile uniquement.** `markVisionRejected` est une mémoire de **session**
    (`_visionRejected`, api.js). Le flag **persistant** `server.vision[model]`
    reste piloté à la main par l'utilisateur dans les réglages : ce chemin ne
    l'écrit jamais. Il le **lit** en revanche, via `serverModelVisionEnabled`,
    pour la dégradation proactive.
  - **Le modèle est `activeModel()`, override du composer inclus**, passé
    explicitement via `o.model` (paramètre ajouté à `silentCompletion` pour ça ;
    titrage et résumé ne le passent pas et restent sur le modèle du serveur).
    Première version : `activeApiConfig().model`, au motif qu'une ingestion n'a
    pas de conversation — **corrigé après retour utilisateur**. L'override du
    composer est reflété dans la pilule en haut à droite : c'est le modèle que
    l'écran annonce comme actif, donc celui qu'on attend au travail, y compris
    pour un fichier déposé depuis cet écran. Le flag vision est interrogé sur ce
    MÊME modèle (`descModel`, figé avant l'appel) — un flag lu sur une autre
    ligne que le modèle appelé dégraderait sur la mauvaise base.
  - **Le rejeu vision se place APRÈS la cascade NOTHINK**, jamais dans
    `_attempt`. Un endpoint qui rejette `reasoning_effort` échoue dès le premier
    essai ; imputer cet échec aux images marquerait le (endpoint, modèle)
    non-vision **à tort**, pour toute la session et pour tous les chemins,
    générations comprises. On ne suspecte les images qu'après l'échec du dernier
    essai, celui qui ne porte plus aucun paramètre exotique.
  - **L'ordonnancement ne suffit pas : encore faut-il que l'échec DISE quelque
    chose.** Les deux dégradations de ce chemin (no-think, vision) posent un
    flag de SESSION sur une hypothèse tirée d'un échec — elles sont donc toutes
    deux gardées par le pur `serverVerdictOnFailure` (api.js), qui répond « cet
    échec porte-t-il un verdict du serveur ? ». Un `AbortError` (timeout du
    garde-fou local) ou un `TypeError` (fetch mort avant toute réponse) n'a
    jamais atteint le serveur : il n'apprend rien sur ce qu'il accepte. Défaut
    payé le 2026-09-22 sur backend lent (Ollama) — un premier timeout brûlait
    le no-think pour la session entière, ce qui rallongeait les réponses
    suivantes (donc d'autres timeouts) et faisait partir le modèle en prose au
    lieu du JSON attendu ; le même `catch` marquait aussi le modèle non-vision
    à tort dès que le payload portait une image. Même règle pour une réponse
    HTTP : seul un 4xx (hors 408/429) est un verdict (`httpStatusIsVerdict`,
    appliqué aussi aux deux dégradations de `streamCompletion`) — un 5xx, un
    502/504 de proxy devant un backend lent notamment, dit « j'ai un problème »
    et non « ta requête ne me convient pas » (revue du 2026-09-22). Le prédicat est
    **conservateur** : une erreur de forme inconnue reste traitée comme un
    rejet. Corollaire : après un échec non concluant on ne rejoue pas non plus
    sans le paramètre — le rejeu redoublerait l'attente (deux timeouts pleins)
    en retirant justement le no-think sur un backend déjà trop lent.
- **Réglage** : `describeFiles` (storage.js `DEFAULT_SETTINGS`, **défaut
  `true`**, décidé), case dans le drawer réglages (« Descriptions de
  fichiers »), rejoint `settingsFormDirty`. **Pas de model picker** (décidé) :
  la génération de description utilise le modèle de chat actif — `activeModel()`,
  donc l'override du composer s'il y en a un (cf. ci-dessus ; c'était
  `activeApiConfig().model` jusqu'au correctif V-9). Le coût de contention
  multi-modèle est accepté (YAGNI, revisiter seulement si ça gêne en usage réel).
- **Rafraîchissement de la bibliothèque affichée** (`refreshVisibleSpaceLibrary`,
  ui.js) : un fichier qui rejoint la bibliothèque apparaît dans le panneau si
  celui-ci est **présentement affiché**, et la liste l'amène en vue.
  L'appel vit dans `storeLibraryFile` (resources.js), **point d'écriture unique
  des trois voies** — pas chez les trois appelants : une quatrième voie
  l'oublierait en silence. Deux gardes portées par le helper, non redondantes :
  le Space (le panneau ne montre que `activeSpaceId`, or une génération d'agent
  ou d'une conversation d'un autre Space promeut dans le SIEN — piège 18), et
  `#space-files-panel.hidden` (un autre onglet actif ⇒ rien à faire,
  `selectSpaceTab` re-rendra à l'ouverture). Le scrolleur est le panneau entier
  (`.space-side-panel`, `overflow-y: auto`), pas `.mem-list`. Le même helper est
  appelé à la **réception** d'un `resources-updated` portant un `spaceId`
  (cf. `docs/multitab-sync.md`) : un onglet voisin ouvert sur la bibliothèque du
  même Space se met à jour.

  **Quelles cartes amener en vue** : le pur `libraryRevealTargets`
  (resources.js) les désigne par **diff des cartes affichées** avant et après le
  re-rendu — les arrivants —, plus les `followIds` de l'appelant. Le diff a
  remplacé un « scroll en bas » qui n'était juste que sous le tri par date
  croissante : l'arrivant est n'importe où dès que l'utilisateur choisit son
  tri. Un `resources-updated` qui ne porte qu'un renommage ou une description
  aboutie, sur une carte déjà affichée, ne fait donc pas défiler — y descendre
  ferait sauter le panneau sous les yeux de qui lit plus haut —, et c'est le
  récepteur qui en décide, par ce qu'il affiche, sans drapeau « ajout » dans le
  payload. Deux appelants suivent explicitement : le **renommage local sous tri
  par nom** (la carte change de place ; sinon le renommage ne re-rend rien) et
  `ingestLibraryFiles`, qui passe tous les ids déposés — ses rafraîchissements
  intermédiaires (un par `storeLibraryFile`) les ont déjà peints, son rendu
  final ne verrait plus d'arrivant. Les cartes ciblées reçoivent le liseré
  `is-target` de `revealAndFlashCards` (ui.js), partagé avec les cartes de
  serveur menées par un toast (cf. `docs/toasts.md`) : défilement de la
  première seulement, toutes signalées. Un rafraîchissement **différé** pendant
  une saisie de nom (`_libraryRefreshDeferred`) garde la détection des
  arrivants (le DOM d'avant est resté) mais abandonne ses `followIds`.
- **Vue : tri et densité** (`libraryView`) : barre au-dessus des cartes, masquée
  sur bibliothèque vide. Tri par nom, date de dépôt ou taille, segmented
  control de forme discrète (segments bordés fusionnés, `.library-sort-btn`,
  actif NEUTRE — dans la sidebar, l'accent plein est réservé à l'onglet
  d'espace actif, « vous êtes ici » ; le contraste franc du `.seg-group` aussi,
  la navigation que cette barre prolonge) où le critère actif inverse son sens
  au clic ;
  égalités départagées par `createdAt` puis `id` croissants
  (`sortLibraryEntries`, pur, resources.js — collateur `Intl` français injecté
  par l'UI, `numeric` et insensible aux accents, repli sans Intl pour QuickJS).
  Défaut = date croissante, l'ordre historique du panneau. Changer de tri
  remonte en tête. La **vue concise** masque la description ET la rangée
  d'actions (« Régénérer la description » perd son objet sans la description
  affichée) : nom, ligne méta, téléchargement et chevron, par une classe sur
  `#space-files-list`, sans re-rendu. Chaque carte s'y **déplie seule**
  (`onLibraryCardFold`, par le chevron ou un clic sur la carte hors du nom, des
  boutons et du contenu déplié) : ids dans `_libraryUnfolded`, hors du DOM pour
  survivre à un re-rendu, non persistés, vidés à chaque bascule de vue.
  Préférence de vue **globale** (pas par Space :
  c'est une manière de lire, pas une propriété de la bibliothèque), en
  `localStorage` (`miaou-library-view`), **ni diffusée ni exportée** : changer
  son tri ne doit pas réordonner la liste qu'un autre onglet est en train de
  lire. Affichage seulement — le manifeste de contexte garde son ordre
  `createdAt`→`id`, byte-stable (piège 16). Non-régression navigateur (tri, concise, dépli par carte,
  persistance, arrivant sous date décroissante, renommage sous tri par nom) :
  `verify-library-view.mjs`.
- **Statut par carte** (`renderSpaceFilesList`/`setFileDescriptionStatus`,
  ui.js) : « description en cours… » sur la ligne d'excerpt + bouton désactivé
  pendant le calcul, puis contenu (`done`) ou retour à l'état neutre avec
  bouton « Générer une description » (`failed`) — pas de message d'erreur
  intrusif, cohérent avec la posture « dégradé, jamais bloquant ».

- **Téléchargement** (`onDownloadSpaceFile`, ui.js, lot V) : **glyphe**
  (`.mem-dl`, `ICON_DOWNLOAD`) dans l'**en-tête** de carte, pas un bouton texte
  dans la rangée. La colonne latérale n'offre que ~210 px utiles : un troisième
  bouton texte faisait wrapper la rangée (mesuré). L'en-tête est déjà le porteur
  d'actions des cartes (cf. cartes de résumé) et surplombe directement le nom ;
  ne PAS le poser dans `.mem-content`, en `word-break: break-word` — un nom long
  y ferait flotter l'icône à une position imprévisible. Même glyphe et même
  classe d'état `unavailable` que `.ack-dl` : un seul vocabulaire visuel entre
  les deux surfaces de téléchargement. À noter : la carte **sans** description
  wrappe toujours (« Générer une description » ~148 px + « Supprimer » ~76 px),
  ce qui était déjà le cas avant ce lot — sans rapport avec le glyphe.
  Les bytes ne sont pas dans
  l'entrée listée — `getResource` (IDB) est la source, le cache session n'étant
  qu'un raccourci ; même posture et même nommage (`resourceDownloadName`) que le
  téléchargement depuis un ack (cf. `docs/tools.md`), pour qu'il n'existe pas
  deux règles de nom de fichier. Aucune vérification de Space au clic : l'id
  vient d'une liste déjà scopée par `getResourcesBySpace` (piège 18).
  Indisponibilité → le bouton passe à « Indisponible » et reste inerte.

- **Ligne méta d'une carte** (`renderSpaceFilesList`, ui.js ;
  `libraryFileDate` + `libraryFileTypeLabel`, resources.js, purs) :
  `type · taille · date · provenance`, sur UNE ligne — la colonne fait ~210 px
  utiles et la carte wrappe déjà sur ses boutons, donc la hauteur est la
  contrainte, mesurée et non supposée.
  - **Type lisible plutôt que mime brut**, mime exact en tooltip. Motif chiffré :
    `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` fait 68
    caractères et poussait à lui seul la ligne sur **quatre** lignes une fois la
    date ajoutée (mesuré). Les familles Office sont nommées par leur MARQUE
    seule (`MIME_LABELS`) — « Excel », « Word », « PowerPoint », jamais
    « Classeur Excel » ni « Présentation PowerPoint » : la marque dit déjà le
    genre du document, et la périphrase rallonge la ligne qu'on cherche à
    raccourcir (décision Julien 2026-09-20). Le registre est alors le même qu'à
    l'étage suivant — un nom de format, jamais une phrase. Tout le reste passe
    par `mimeExt` (utils.js) en capitales — source VIVANTE des correspondances
    mime→type, jamais recopiée ici.
  - **Provenance abrégée en « promu »**, phrase complète en tooltip : ~25
    caractères rendus à une ligne qui porte trois autres informations.
    Le cumul le plus défavorable mesuré (« PowerPoint » + date portant l'année +
    « promu ») tient sur UNE ligne, glyphe de téléchargement aligné — la
    géométrie est vérifiée par `verify-resource-download.mjs`, dont la fixture
    ne couvre en revanche aucun mime Office : elle mesure les boîtes, jamais le
    texte du type.
  - **Date de DÉPÔT (`createdAt`), montrée NUE** — sans verbe l'introduisant :
    un verbe ne sert qu'à distinguer deux dates possibles, et il n'y en a
    qu'une. Formatée par `formatDateRelative` et **non** `relativeWhen` (qui
    sert la liste des conversations) : celui-ci rend l'heure nue pour
    aujourd'hui, or une carte de fichier annonce une date, pas un instant.
    Date complète en tooltip (`formatFullDateFr`), même patron que la sidebar.
  - **Pas de date de « dernière modification », décision explicite** (Julien,
    2026-09-20). La modification qu'elle annoncerait est celle du CONTENU, et
    aucun chemin ne réécrit les octets d'un fichier de bibliothèque :
    `storeLibraryFile` crée, et les deux seuls `putResource` sur un record
    `library` (renommage, description générée) ne touchent que des métadonnées.
    Un champ `updatedAt` a été écrit puis **retiré** pour ce motif — ne pas le
    réintroduire sans un chemin qui remplace réellement le contenu, lequel
    justifierait alors aussi le retour d'un verbe (deux dates à distinguer).
    Un test QuickJS garde la règle : `libraryFileDate` ignore un `updatedAt`
    présent sur un record (import, version future).

- **Renommage en place** (`wireLibraryNameEditing` ui.js, `renameLibraryFile` +
  `normalizeLibraryName` resources.js, 2026-09-20) : le nom de la carte
  (`.mem-content.file-name-edit`) est `contenteditable`, avec le MÊME triptyque
  que le titre de conversation (`wireTitleEditing`, main.js) — Entrée valide,
  Échap restaure le nom d'avant, blur persiste, saisie vide restaure. Un seul
  vocabulaire de renommage dans l'appli, c'est le motif du calque ; le CSS
  décalque de même les états de `.conv-title-edit` (repos transparent, survol
  et focus en fond), d'un palier plus haut parce que `.mem-item` est déjà sur
  `surface-2`.

  **Présélection du radical au focus** (`libraryNameStemLength` resources.js,
  pur ; `selectLibraryNameStem` ui.js pour le geste DOM) : le clic surligne tout
  sauf l'extension, de sorte que taper remplace « export-final-v2 » en laissant
  « .csv ». Divergence DÉLIBÉRÉE avec le titre de conversation, qui pose le
  caret en fin (`placeCaretEnd`) parce qu'un titre n'a pas de suffixe à
  préserver. Le point est cherché en DERNIER (`archive.tar.gz` → `archive.tar`),
  et trois cas rendent la longueur entière, donc « sélectionne tout » plutôt
  qu'une sélection vide : pas de point, un point en tête et lui seul
  (`.gitignore`, fichier caché sans extension), un point final (extension vide).
  Le `requestAnimationFrame` n'est pas décoratif : poser la Range dans le
  handler de `focus` la fait écraser par le placement de caret que le navigateur
  effectue derrière un clic.

  Les autres points qui ne se déduisent pas du calque :
  - **Le nom est libre, aucune garde d'extension** (décision Julien
    2026-09-20). `normalizeLibraryName` normalise les blancs (un nom collé peut
    porter un saut de ligne, qui casserait une ligne du manifeste) et **cape à
    `LIBRARY_NAME_MAX_CHARS`** — le nom part dans le message système
    (`buildLibraryManifestBlock` ou la note courte) et dans `files__list`, donc
    un nom non borné s'y paierait à chaque tour. Cap **sans ellipse** : on ne
    fabrique pas un nom de fichier qui mentirait sur son extension. La même
    normalisation s'applique **à l'ingestion** (`normalizeLibraryRecord`,
    repli `'file'`) : le nom de `files__promote` est un texte libre du modèle
    que rien d'autre ne valide, et un saut de ligne y casserait le manifeste
    tout autant.
  - **La description ne bouge pas** (décision Julien 2026-09-20) : elle décrit
    le CONTENU, que le renommage ne touche pas. « Régénérer la description »
    reste la voie explicite.
  - **`renameLibraryFile` relit le record depuis IDB** au lieu d'écrire celui
    capturé au rendu de la carte : une description peut avoir abouti entre les
    deux (calcul async), et écrire l'instantané l'écraserait — relecture
    post-await, piège 24.
  - **Aucun type de message de synchro nouveau** : `putResource` porte déjà le
    broadcast post-commit avec `spaceId`, donc un onglet voisin ouvert sur la
    même bibliothèque se rafraîchit par le chemin existant
    (`refreshVisibleSpaceLibrary`). Le nom vit dans le message système, statique
    et cachable : un renommage l'invalide **une fois**, ce que le piège 16 admet
    explicitement (le veto vise le dynamique récurrent).

  - **Un rafraîchissement arrivé pendant la saisie est DIFFÉRÉ** jusqu'à la
    sortie du champ (`_libraryRefreshDeferred`, `flushDeferredLibraryRefresh`,
    ui.js), sur toutes ses sorties — Entrée, Échap, nom inchangé. Re-rendre
    tout de suite retire le champ focalisé ; le navigateur émet alors un `blur`
    dont le handler persiste le BROUILLON comme un renommage validé, pendant que
    la carte re-rendue affiche l'ancien nom (mesuré le 2026-09-24 : n'importe
    quelle écriture de bibliothèque dans un autre onglet suffisait). La liste
    reste figée le temps d'une saisie, prix accepté ; les `ids` différés sont
    cumulés pour que le rendu d'après sache encore s'il doit montrer un arrivant.

  Échec d'écriture (IDB indisponible, record disparu) → le nom affiché revient à
  celui d'avant : l'affordance ne ment jamais sur l'état du store.

## Non-goals v1

- Pas de configuration MCP ni de skills par Space (restent globaux).
- Pas d'export/import par Space (l'export global inclut les Spaces, cf.
  `docs/storage.md`).
