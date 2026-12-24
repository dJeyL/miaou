# Agrégation MCP distante (V2)

MIAOU est un **client/agrégateur MCP** : il fusionne ses outils internes et ceux
de N serveurs MCP distants en **un seul registre**, invisible au modèle. Les
invariants ci-dessous sont déjà payés — ne pas les ré-introduire de travers.

**Où vit ce code.** Le côté **distant** est dans `src/js/mcp.js` (chargé avant
`tools.js` dans `JS_ORDER`) : protocole et état de session (`_remoteTools`/
`_remoteStatus`), client JSON-RPC (`mcpRpcAttempt`/`mcpRpc`/`readSseJsonRpc`),
sonde d'ère et handshake (`probeMcpEra`/`connectMcpServer`/`disconnectMcpServer`,
point 20), marqueurs de refus
d'autorisation et `callRemoteTool`. Ce qui **compose** interne et distant reste
dans `tools.js` — `exposedTools` (elle lit `TOOLS`), le dispatcher `callTool`/
`callInternalTool`, le hook d'inflation `callDocsInflatedRemoteTool` et les
doctrines. La frontière est « parle au réseau » contre « décide où router » :
une fonction qui a besoin de `TOOLS` n'est pas du MCP distant.

1. **Le préfixe est une VUE, pas un stockage.** `TOOLS` reste en noms **nus**
   (`memory__create`, …). Le préfixe `miaou__` est ajouté **à l'exposition
   seulement** par `exposedTools()` (consommé par `toolDefinitions()`). Les
   outils distants sont mis en cache **déjà préfixés**
   `servername__`. `parseToolName(name)` (utils, pur) splitte sur le **PREMIER**
   `__` uniquement — un `toolName` distant peut lui-même contenir `__`, un
   `split('__')` naïf le corromprait. `groupByNamespace` (pur) projette le nom
   canonique en `{namespace, bareName}` pour le page Outils des Réglages — rien n'est stocké, tout dérive du nom. Le tri d'affichage
   (namespaces en trois familles, puis outils alpha par `bareName` dans chaque
   groupe) vit dans `renderToolsList` (ui.js), purement présentationnel :
   `groupByNamespace` reste en ordre d'apparition.
2. **V2 rompt délibérément le byte-identical de V1.** Les outils internes sont
   désormais envoyés au modèle préfixés (`miaou__memory__create`). Assumé : le
   préfixe sert à router interne vs distant sans cas particulier. La doctrine
   mémoire (`MEMORY_DOCTRINE`) emploie donc les noms **préfixés**,
   `miaou__ask_confirmation` compris depuis le lot AZ (il était nu tant qu'il
   restait hors registre).
3. **`callTool(name, args)` est le routeur unique, à retour MIXTE assumé.** Split
   sur le 1er `__` : préfixe `miaou` (ou absent) → `callInternalTool` **synchrone**
   (objet `{content, isError}`) ; sinon → serveur distant activé → `callRemoteTool`
   **asynchrone** (Promise). Préfixe inconnu / serveur désactivé → objet d'erreur
   **synchrone**. Les appelants font `await callTool(...)` (api.js) ; `await` sur
   un objet le renvoie tel quel. Cette asymétrie est **voulue** : elle garde les
   branches interne/erreur synchrones, donc **testables sans async** — le runner
   QuickJS exécute `it()` sans attendre les promesses (le chemin distant se
   vérifie à la main, cf. `docs/manual-tests.md`).
4. **Transport : `streamable-http`, et lui seul** (JSON-RPC 2.0 ; un seul
   endpoint POST, réponse JSON **ou** flux SSE `event:message`/`data:` agrégé
   par `readSseJsonRpc`). Le transport HTTP+SSE historique (GET `EventSource`
   plus endpoint POST séparé) a été d'abord différé, puis **abandonné** : la
   spec MCP l'a déprécié au profit de streamable-http, et un upstream qui ne
   parlerait que lui se branche derrière le proxy MCP, qui fait le pont — pas
   dans un client navigateur, où il serait le plus coûteux à porter (deux
   canaux, CORS sur le GET long). Le champ `transport` des cartes a disparu
   avec sa pilule et la devinette d'URL qui pouvait choisir d'elle-même
   l'option non implémentée. Une carte ancienne qui le porte encore le perd à
   sa prochaine normalisation (`normalizeMcpServer`) ; d'ici là il est inerte.
   Côté `config.jsonc`, la clef `transport` d'une entrée de `mcp_server`/`mcp_servers` lève
   désormais le WARN de clef inconnue au build.
   Sur ce transport, deux révisions de protocole coexistent depuis le lot AM :
   le handshake `initialize` à session (ère `legacy`) et la révision 2026-07-28
   sans session (ère `modern`). Même endpoint, même POST, même lecture JSON ou
   SSE ; ce qui change par requête est décrit au point 20.
5. **Timeout via `AbortController`.** Chaque appel `mcpRpc` arme un
   `setTimeout` → `abort()` ; sur abort, résultat `{ isError: true }` au
   message clair. Sans ça le champ `timeout_s` serait décoratif. **Tout le
   domaine MCP compte en SECONDES** (clef de config, champ de carte, défaut) ;
   `mcpRpcAttempt` est le SEUL point de conversion vers les millisecondes, au
   contact de `setTimeout`. Les cartes d'avant ce changement portent un
   `timeout` en ms, migré à la lecture par `mcpTimeoutSeconds` (utils, pur) —
   sur le NOM du champ, jamais sur un seuil de valeur, et dans
   `normalizeMcpServer` plutôt qu'en passe de démarrage pour couvrir aussi
   l'import d'un `.zip` exporté avant. `Mcp-Session-Id`
   capturé sur l'`initialize` et renvoyé sur les appels suivants, **en legacy
   seulement** : en moderne il n'est ni envoyé ni capturé (point 20). Le délai
   dépassé lève une erreur marquée `timeout`, que la sonde d'ère lit pour NE PAS
   se replier (lot AM).
6. **Dégradation gracieuse.** `connectMcpServer` (sonde `server/discover` →
   en legacy initialize → notification initialized → tools/list → préfixe +
   filtre + cache) **ne lève jamais** vers
   l'appelant : tout échec marque le serveur en erreur et **n'expose aucun** de
   ses outils ; le reste du registre (interne + autres serveurs) tient. Un mauvais
   backend ne gèle pas MIAOU. Connexion au démarrage via `reconnectMcpServers`
   (fire-and-forget dans `init`), et à chaque save de carte.
7. **Filtres `toolAllowlist`/`toolDenylist` au merge** (`filterMcpTools`,
   pur, appliqué dans `connectMcpServer` après `tools/list`). **Denylist gagne**
   en conflit ; allowlist vide → tout passe. Portent sur le nom **nu**.
7b. **Acks `mcp_call` (visibilité des appels dans le thread).** Chaque appel
   `callRemoteTool` pousse un ack `{ kind:'mcp_call', server, name }` dans la
   file d'acks du tour (`sink.acks`, tenue dès l'entrée) **de manière synchrone**
   (avant le premier `await`), ce qui
   permet à `onEarlyAcks` de le peindre **pendant** le round-trip. Le champ `server`
   (= premier segment, l'identité du serveur) identifie le serveur d'origine.
   `name` est le nom complet `a__b__c`, découpé sur **chaque** `__` pour le breadcrumb
   (segments vides ignorés). Sur erreur, `callRemoteTool` pose `ackEntry.error = true`
   sur l'objet partagé ; `onToolAcks` rétro-applique `.ack-error` sur le nœud DOM
   déjà rendu. Ces acks sont persistés dans `currentThread` / IndexedDB (champs
   `server`, `name`, `error`) et restaurés au reload. Ils sont filtrés du payload
   modèle par le filtre rôle existant — aucune liste blanche par kind à maintenir.
   **Toujours affichés** dans le thread, sans toggle de masquage — posture de
   transparence de MIAOU.
8. **Blocs non-text = données persistées en IDB, rendu via IDB au reload.**
   `callRemoteTool` pousse tous les blocs non-text reçus du serveur dans la file
   de blocs du tour (`sink.blocks`, jamais une file partagée avec une autre
   génération). `internResourcesFromResult` (api.js) intercepte
   le résultat **avant** `flattenToolResult` :
   - Blocs **inline** (`resource.text`) → stocke en IDB (persistance, accès via
     `resource__present`) ; appelle `retainPendingToolBlocks` pour retirer le bloc de
     la queue de rendu (pas d'affichage automatique côté UI) ; pousse dans le résultat le
     texte brut **suivi de `NOT_PRESENTED_NOTE`** (composition par
     `formatInlineTextForModel`, resources.js, pure et testée) — le modèle reçoit le
     contenu, et l'information qu'il est **le seul** à l'avoir sous les yeux.
     - **Pourquoi la note.** Cette branche est la seule où un contenu **substantiel**
       part au modèle sans que rien ne soit affiché : le bloc est retiré de la queue de rendu,
       et le seul signal visible est le chip `resource_stored` (« Ressource
       enregistrée »), qui trace **l'appel d'outil, jamais son contenu**. Sans note, le
       modèle ne reçoit aucun marqueur — contrairement au `[ressource rendue dans
       l'interface]` de `flattenToolResult`, réservé aux blocs **sans** texte — et
       applique alors `BINARY_DOCTRINE` (« l'application l'a déjà présentée à
       l'utilisateur ») : il répond « comme tu peux le voir ci-dessus » sur un JSON que
       l'utilisateur n'a **jamais** vu. Observé en prod (serveur MCP maison renvoyant
       une réponse d'API distante en `resource`). `BINARY_DOCTRINE` (tools.js, v2) borne
       désormais explicitement la présentation automatique aux **binaires affichables** ;
       la note est le rappel per-résultat, la doctrine la règle générale — les deux
       ensemble, car la doctrine seule laisse le silence s'interpréter.
     - Pas de descripteur `[resource id=…]` ici (contrairement aux binaires et au handle
       `store_inline_from_bytes`) : le modèle a déjà le contenu en clair, un ID ne lui
       servirait qu'à un `resource__present` non désiré.
   - Blocs **binaires** (image, audio, resource blob) → stocke en IDB + remplace par
     `[resource_ref:res_…]` + note « présentée » (`entry.result` = ref).
   `flattenToolResult` voit ensuite uniquement des blocs `text` et les aplatit.
   Son fallback `[image rendue dans l'interface]` ne se déclenche que si le bloc
   échappe à `internResourcesFromResult` — le marqueur (pas le vide) est délibéré :
   un message `tool` vide poussait le modèle à **simuler/encoder** l'image.
   Les blocs **binaires** de la file du tour sont drainés par `onToolAcks` et
   rendus dans la bulle par `placeToolBlocks` (image → `<img>` ; binaire →
   téléchargement éphémère). **Les blocs inline ont été retirés de la queue** par
   `retainPendingToolBlocks` — seul le chip `resource_stored` reste visible.
   **Au reload**, `placeToolAck` re-rend les blocs **binaires** depuis IDB
   (`getPendingToolBlocks().length === 0` + `record.class !== 'inline'`) ; les inline
   sont dans l'IDB mais non affichés (accessibles via `resource__present` si besoin).
   Au payload API, `resolveResourceRefs` remplace les refs **binaires** par le
   descripteur statique ; les inline ont le texte brut dans `entry.result` — pas de ref.
   DOM-safe : seule exception « HTML-ish » = le `src` data-URI de l'`<img>`, qui
   n'injecte aucun markup. **Deux couches pour DEUX
   échecs distincts** (pas primaire/repli) : le marqueur de `flattenToolResult` empêche
   le base64 d'**atteindre** le modèle ; une règle de **formulation** l'empêche de
   **narrer/simuler** l'image même sans déclencheur. Cette règle est une doctrine
   **comportementale transverse** → `BINARY_DOCTRINE` (constante dans `tools.js`,
   partie de `ROOT_SYSTEM_PROMPT`), **toujours injectée** dès que des outils existent.
   Surtout pas dans `MEMORY_DOCTRINE` (sans rapport avec la mémoire) ni dans une
   entrée par outil.
9. **Ré-handshake paresseux sur session invalidée (Correction B).** streamable-http
   est *stateful* : `initialize` renvoie un `Mcp-Session-Id` que le client renvoie à
   chaque appel. Un serveur **redémarré** ne reconnaît plus l'ancien id et répond
   **404**. `mcpRpcAttempt` tague l'erreur `staleSession` **uniquement si on détenait
   une session** (sinon un 404 est un vrai mauvais endpoint) ; `mcpRpc` refait alors
   `initialize` (`mcpReinitialize`, sans re-`tools/list`) et **rejoue l'appel une
   seule fois**. Échec du ré-handshake ou du rejeu → propagé → dégradation gracieuse. Jamais
   de re-sonde préventive, jamais plus d'une tentative (pas de boucle sur un serveur
   mort). `initialize`/notifications passent par `mcpRpcAttempt` directement → pas de
   récursion.
   **Ordre préservé par le lot AM** : depuis que le corps d'une réponse non 2xx
   est lu (point 20), le 404 avec session détenue se tranche sur le statut SEUL,
   AVANT cette lecture (`isMcpStaleSessionResponse`, pur) — le ré-handshake ne
   dépend donc pas de ce que le serveur écrit dans sa réponse. **Legacy
   seulement** : la révision 2026-07-28 n'a pas de session, `staleSession` y est
   inatteignable et `mcpReinitialize` n'a rien à faire.
10. **Auth : posture ASSUME (non-prod).** `authorization_token` en clair dans
    localStorage. Décision consciente : tout ce que JS lit, un XSS le lit ; un
    chiffrement client a besoin d'une clef client → ne protège rien. Le correctif
    prod est un **proxy** (token côté serveur) — mentionné comme la voie, **non
    implémenté en V2**. Caveat sobre affiché dans la carte serveur.
    **Suite donnée (campagne AB, point 14 ci-dessous)** : `mcp_proxy` détient
    désormais les jetons OAuth des serveurs tiers sur disque, et MIAOU ne
    manipule plus qu'un bearer opaque vers ce proxy local. Le caveat reste
    valable pour ce bearer-là.
11. **Le sous-écran « Serveurs MCP » est un drawer à part** (`#mcp-drawer`, cartes
    éditables construites en `createElement`/`textContent`), pas une ligne de plus
    dans des Réglages déjà chargés. `validateMcpServerName` (pur) refuse
    espace, `__`, `miaou`, et les doublons.

11b. **Serveurs pré-configurés au build (`mcp_servers` / `mcp_server` de
    `config.jsonc`).** Un déploiement d'équipe veut livrer un bundle déjà branché
    sur son ou ses proxys MCP sans faire saisir les cartes à chacun. Deux clefs,
    **exclusives** : `mcp_servers` (tableau) et le singulier historique
    `mcp_server` (objet, tableau toléré), lues en `BUILD_MCP_SERVERS`
    (storage.js). Le build **échoue** si les deux sont posées
    (`check_mcp_server_keys`, build.py), valeur nulle comprise : ni la fusion
    (un singulier oublié en migrant livrerait un serveur en double) ni la
    préférence (l'autre clef ignorée en silence) n'est une lecture juste. Le
    délai s'y nomme `timeout_s`, comme le champ de la carte. Le jeton n'est
    **jamais écrit dans `config.jsonc`** : l'entrée nomme une variable
    d'environnement (`authorization_token_env`), que le build résout en
    `authorization_token` (`resolve_server_token_env`, build.py, commune aux
    serveurs API pré-configurés) et dont
    l'absence le fait échouer — un `authorization_token` en clair aussi. La
    config est sérialisée dans `dist/miaou.html`, versionné et publié : le
    secret n'entre que dans le bundle du build qui définit la variable (le
    déploiement), et reste lisible par qui reçoit CE fichier. Comme l'URL, un
    jeton changé dans un build ultérieur n'atteint pas une carte déjà seedée.

    Le seed se fait **une fois par serveur de config**, gardé par sa propre clef
    `miaou-mcp-seeded` : `miaou-mcp-servers` existe déjà chez tout utilisateur
    ayant ouvert le drawer, elle ne peut donc pas servir de marqueur comme
    `miaou-api-servers` le fait pour les serveurs API. La sentinelle est la
    **liste des serveurs de config déjà traités** (`[{ name, url }]`), pas un
    drapeau : un serveur ajouté à la config d'un build ultérieur arrive chez
    les installations existantes, un serveur déjà traité n'est jamais
    réinséré. Entre dans la liste toute entrée valide rencontrée, insérée ou
    écartée parce qu'une carte équivalente existait — sans quoi supprimer
    cette carte la ferait revenir au démarrage suivant. Une entrée invalide
    (sans URL, nom refusé) n'y entre PAS : c'est une faute de config, et la
    consigner brûlerait par son URL le seed de la version corrigée. Config
    vide → rien n'est écrit.

    L'ancienne valeur `'1'` (drapeau d'avant les serveurs multiples, qui ne
    disait pas QUELS serveurs il couvrait) est lue comme une liste vide
    (`parseMcpSeededSentinel`) : tout serveur de config sans carte équivalente
    est alors inséré. Prix assumé : une carte seedée sous l'ancien drapeau puis
    supprimée revient une fois — indiscernable d'un serveur nouveau, et le
    second serveur n'arriverait sinon jamais chez les installations existantes.

    Conséquences assumées : une carte seedée puis supprimée ne revient pas, et
    changer l'URL d'un serveur dans un build ultérieur ne la propage PAS aux
    installations existantes (le nom suffit à reconnaître l'entrée déjà
    traitée ; propager serait un re-seed récurrent, qui annulerait les
    suppressions).

    Le plan est pur et testé : `mcpSeedPlan(configured, existing, seeded)`
    (utils) rend `{ insert, seeded }` — il retire les entrées déjà traitées
    (même nom OU même URL qu'une entrée de la sentinelle) puis délègue à
    `mcpSeedCandidates(configured, existing)`, qui écarte tout candidat ayant
    un équivalent **par nom** (le nom est le préfixe d'outil, donc l'identité)
    ou **par URL** au sens de `mcpUrlIdentity` — trim, casse, slash final, et
    rien de plus : l'équivalence d'hôtes (`localhost` vs `127.0.0.1`) serait une
    devinette sur un déploiement qu'on ne connaît pas. Les candidats sont aussi
    dédupliqués entre eux, et un nom invalide est écarté plutôt que de créer
    une carte au préfixe cassé. `miaou-mcp-seeded` n'est **pas** dans
    `EXPORT_KEYS` : c'est un marqueur d'installation, pas une donnée
    utilisateur — l'exporter empêcherait un import sur machine neuve de
    recevoir le seed de son propre build.

    Les verify Playwright neutralisent le seed en posant la sentinelle à
    `seededMcpSentinel()` (`stub-backend.js`), composée depuis le
    `config.jsonc` local : `'1'` ne neutralise plus rien.

12. **Hook d'inflation dispatcher pour les pièces jointes (brief A — moitié
    client du lot D `mcp_docs`).** `callTool` route désormais les appels
    distants via `callDocsInflatedRemoteTool(server, toolName, args, intent)`
    (tools.js), point d'accroche juste avant `callRemoteTool` (mcp.js). But : injecter
    le contenu base64 d'une pièce jointe (`att-N`) **sur le wire uniquement**
    quand l'outil distant ciblé en a besoin, sans jamais toucher aux `args`
    capturés par l'appelant pour la réinjection cross-turn (`onEnrichLastAck`)
    — le contexte modèle reste les args **originaux**, non inflés.
    - **Détection de capability SANS nom de serveur en dur** (contrainte
      explicite de l'audit lot A) : `toolDeclaresAttachmentInflation(server,
      toolName)` lit l'`inputSchema` mis en cache dans `_remoteTools` (issu du
      `tools/list` du serveur) et vérifie que les propriétés `ref` **et**
      `content_b64` y sont **toutes deux** déclarées — signature stable du
      contrat brief D, indépendante du nom que l'utilisateur donne à son
      serveur MCP docs.
    - Ne se déclenche que si `args.ref` matche `ATTACHMENT_REF_RE` (`att-N`,
      même forme que `allocateAttId`, resources.js) ET que
      `getCachedRecordByAttId(ref, currentConvId)` trouve un enregistrement en
      session cache (sinon la ref est inconnue localement — on laisse le
      serveur distant répondre lui-même, pas de matérialisation à l'aveugle).
    - **Table d'état poussé/non-poussé** `_attachmentPushState`, clé
      `(conversationId, attId)`, EN MÉMOIRE uniquement (comme
      `_remoteStatus`/`_remoteTools` — pas de persistance ; un rechargement de
      page revient à « non poussé », cohérent avec la session serveur
      elle-même éphémère, TTL sweep côté serveur docs). `session_id`
      (= `currentConvId`) est injecté sur **chaque** appel capable à ref
      connue — le serveur en a besoin pour localiser sa session, et le modèle
      ne connaît pas l'id de la conversation courante, il ne peut pas le
      fournir lui-même. `content_b64` n'est ajouté qu'au **premier** appel
      pour un `(conversationId, attId)` non encore poussé ; succès →
      `markAttachmentPushed`, les appels suivants repartent sans le contenu
      (le serveur a déjà matérialisé le fichier dans sa session).
    - **Contrat d'erreur partagé `REF_UNKNOWN`** (brief D, transport et ingestion) : porté par le
      serveur dans `error.data.code` (JSON-RPC 2.0, `code` reste l'entier
      protocolaire, `data` est le slot applicatif). `mcpRpcAttempt` attache
      `err.data = msg.error.data` ; `callRemoteTool` le recopie dans
      `result.errorCode` sur le chemin `catch` (jamais persisté — lu
      synchrone par l'appelant immédiat, pas dans `ACK_COPY_FIELDS`).
      `_isRefUnknownError(result)` teste `result.errorCode ===
      REF_UNKNOWN_ERROR_CODE` (constante unique, mcp.js) — **jamais** une
      recherche de sous-chaîne dans le texte d'erreur (fragile, dépendrait de
      la formulation libre du message serveur).
    - Si l'état local dit « déjà poussé » mais le serveur répond
      `REF_UNKNOWN` (ex. session serveur expirée par TTL malgré notre table
      client) : **un seul rejeu** avec le contenu inliné, même discipline
      « un seul rejeu » que le ré-handshake `staleSession` (point 9
      ci-dessus), mais implémentée à un niveau **au-dessus** de `mcpRpc` (le
      le hook d'inflation vit dans `callDocsInflatedRemoteTool`, pas dans `mcpRpc` lui-même
      — cf. audit lot A, section 4). Le rejeu passe `result.ackEntry` en 5ᵉ
      argument de `callRemoteTool` (`reuseAckEntry`) : il **réutilise la ligne
      d'ack du premier essai** au lieu d'en pousser une seconde, et l'erreur
      transitoire est effacée (`delete ackEntry.error`) si le rejeu réussit —
      une seule ligne d'appel visible pour l'échange complet, identique au
      rendu d'un rejeu `staleSession` (dont le retry vit sous UN
      `callRemoteTool`). `errorCode`/`ackEntry` sur l'objet résultat de
      `callRemoteTool` sont des champs internes, jamais persistés (hors
      `ACK_COPY_FIELDS`), consommés en synchrone par le hook seul.
    - Hook **inerte** tant qu'aucun serveur ne déclare le contrat `ref` +
      `content_b64` : `toolDeclaresAttachmentInflation` renvoie `false`, la
      fonction délègue directement à `callRemoteTool` sans changement de
      comportement — le lot D peut brancher son serveur sans retoucher MIAOU.
    - **Déclencheur côté modèle (brief H) : le descripteur binaire est ce qui
      amorce toute cette mécanique.** Les points ci-dessus décrivent l'aval
      (le hook, une fois que le modèle a choisi d'appeler l'outil) ; en amont,
      un attachment `kind:'binary'` (fichier joint non-image/texte : .docx,
      .zip, .pdf, …) émet dans le message user un descripteur générique
      `formatBinaryAttachmentDescriptor` (resources.js) — `[attachment att-N:
      file "...", <mime>, <taille> — binary content, not inlined]`, dérivé
      des champs figés du schéma, byte-stable, câblé dans
      `buildAttachedMessageContent`/`buildOutgoingContentForAttachments`
      (même famille que le bloc texte des fichiers texte : pas de content part, pas de
      rewrite ultérieur nécessaire — un binaire n'a aucun octet à envoyer).
      Le modèle voit systématiquement la pièce, quel que soit le type de
      fichier et indépendamment de la présence d'un serveur `mcp_docs` —
      c'est délibéré (nommage par capability, pas par type en dur).
    - Le **guidage** (« comment » ouvrir la pièce) est porté séparément par
      `DOCS_DOCTRINE` (tools.js). Elle était conditionnelle au lot H
      (`docsDoctrinePrompt()` / `anyToolDeclaresAttachmentInflation()`, injectée
      seulement si un outil du registre distant déclarait `ref`+`content_b64`) ;
      **le lot V-1 l'a rendue statique et inconditionnelle**, intégrée à
      `ROOT_SYSTEM_PROMPT`, et les deux helpers ont disparu. Motif : des outils
      d'ouverture **natifs** (`docs__list`/`docs__extract`) sont désormais
      toujours présents, et surtout un prompt système indexé sur l'état de
      branchement MCP bougerait à chaque connexion/déconnexion de serveur —
      invalidation KV récurrente, précisément ce que vise le piège 16.
      La conditionnalité est **lue par le modèle** (motif `WEB_DOCTRINE`, deux
      blocs balisés) et le cas dégradé est rattrapé par l'outil :
      `docsUnsupportedFormatMessage()` (tools.js) lit `findDocsInflationTool()`
      **au moment de l'appel** et nomme le serveur réellement branché, ou dit
      qu'il n'y en a aucun. Nommage toujours par **critère** (« un outil
      déclarant `ref` et `content_b64` ») **et exemple** (`docs__read`) : le
      prompt reste correct si l'utilisateur renomme son serveur MCP docs.
      **Attention à l'homonymie depuis V-4** : le `docs__read` cité ici est
      l'outil **serveur** (celui qui déclare `content_b64`) ; MIAOU en a
      désormais un **natif** du même nom, sans `content_b64`. Les préfixes
      racines les séparent (`miaou__docs__read` face à
      `miaou-proxy__docs__read`) — c'est la décision 1 du lot V, qui reprend
      délibérément les noms du serveur pour que la bascule natif/serveur reste
      invisible au modèle. Le critère `ref`+`content_b64` reste donc le seul
      discriminant fiable côté code.
      La phrase binaire d'`ATTACHMENT_DOCTRINE` (inconditionnelle) a été nuancée
      en conséquence (« pas lisible directement, sauf si un outil d'extraction
      est disponible ») plutôt que de rester catégorique comme avant le lot D.
      Depuis que les lecteurs sont natifs (lot V), la condition était toujours
      vraie : la phrase renvoie désormais sans réserve aux outils de
      `DOCS_DOCTRINE`, qui la suit dans le message système (2026-09-25).

13. **Généralisation du hook d'inflation aux fichiers de bibliothèque d'espace
    (lot Cbis, `files__read` — §4 audit).** Le hook du point 12 était câblé en
    dur sur la forme `att-N` (regex, cache par `attId`+`conversationId`, clé de
    push `(conversationId, attId)`) : un `file-<id>` d'espace ne passait aucune
    des trois conditions. Généralisation, **pas de second hook** :
    - `_resolveInflationRef(ref)` (tools.js) reconnaît `ATTACHMENT_REF_RE`
      (`att-N`) OU `FILE_REF_RE` (`file-<id>`, même forme que
      `LIBRARY_REF_RE`/resources.js) et renvoie un objet uniforme `{ record,
      sessionId, isPushed, markPushed }` — `callDocsInflatedRemoteTool` ne
      connaît plus la forme de la ref, seulement ce contrat.
    - `att-N` → résolution par `getCachedRecordByAttId(ref, currentConvId)`
      (conversation-scopée, inchangé) ; `file-<id>` → `parseLibraryRef(ref)`
      puis `getCachedRecord(recordId)` (cache session **unifié** avec les
      attachments) suivi d'une vérification `record.kind === 'library' &&
      record.spaceId === activeSpaceId` — **herméticité** : un fichier d'un
      autre Space n'est pas résolu, exactement comme s'il était inconnu (pas
      d'oracle, cf. piège 18).
    - **Deux tables de push distinctes** : `_attachmentPushState` (clé
      `(conversationId, attId)`, inchangée) et `_filePushState` (nouvelle, clé
      `(spaceId, fileId)`) — les deux familles de refs ne partagent jamais un
      format de clé, aucun risque de collision entre un `attId` et un `fileId`
      qui se ressembleraient.
    - `session_id` reste **toujours** = `currentConvId`, même pour un
      `file-<id>` : le serveur mcp_docs ne connaît que des sessions de
      conversation (`session_id` keyé sur `conversationId`), pas de notion de
      session de Space. **Conséquence assumée (dette documentée)** : un
      fichier d'espace lu depuis la conversation A puis relu depuis la
      conversation B est poussé (et payé en `content_b64`) **deux fois**, une
      fois par session de conversation — pas de partage de session
      inter-conversation pour un fichier de bibliothèque. Le brief H ne
      promettait pas ce partage ; revisiter seulement si le coût se révèle
      significatif en usage réel.
    - `clearAttachmentPushState`/`_filePushState` restent des tables purement
      en mémoire (comme le reste du hook) : un rechargement de page les vide,
      cohérent avec la session serveur elle-même éphémère.

13bis. **Troisième famille de ref : ressources de session `res_…` (lot K, §4.2).**
    Même généralisation, **toujours pas de second hook** : `_resolveInflationRef`
    reconnaît une troisième forme `RESOURCE_REF_RE` (`res_<base36>`, underscore
    après `res` — PAS un tiret comme att-/file-). Un `res_…` est **directement
    l'id** d'un record du store `resources` : résolution par `getCachedRecord(ref)`
    (le plus simple des trois lookups, sans `getCachedRecordByAttId` ni
    `parseLibraryRef`). **Herméticité par le cache session** : ce cache ne contient
    que les records de la conversation courante (`loadConversationResources`) —
    un `res_…` d'une autre conversation n'y est pas, `getCachedRecord` renvoie
    `null`, la résolution retourne `null` et le serveur répond REF_UNKNOWN. Aucun
    filtre de scope réécrit : le cache EST le filtre.
    - **Troisième table de push distincte** : `_resourcePushState`, clé
      `(conversationId, resId)` (même forme que `_attachmentPushState`, un `res_…`
      porte un `conversationId`) — purgée par `deleteConv` via
      `clearResourcePushState`, comme les attachments (les fichiers d'espace, eux,
      space-scopés, ne sont pas purgés par `deleteConv`).
    - **Provenance web (lot K §4.1).** La source phare d'un `res_…` binaire est
      `web__fetch_resource` : le serveur renvoie deux blocs — un descripteur `text`
      (passthrough → modèle) et un `resource.blob` que `extractResultParts` route
      en `store_binary` → record `res_…` en IDB (canal existant, pas un nouveau).
      Mais la capacité n'est **pas web-only** : tout `res_…` binaire (image
      d'outil, résultat MCP quelconque) devient injectable vers `docs__*`/`js__eval`
      — un blob est un blob.
    - **Provenance texte intégral, `docs__extract` (lot M).** Deuxième source d'un
      `res_…`, mais de **classe `'inline'`** plutôt que binaire : `docs__extract`
      renvoie le texte complet d'un membre de zip (JSON/texte/CSV/XML/NDJSON) en
      `resource.blob` (canal transfert `content_b64`, jamais en contexte modèle —
      c'est le point de l'outil : contourner `docs__read`/`READ_CAP` sans payer de
      tokens). Côté client, `extractResultParts` (resources.js) route ce cas via
      `_isTextualMime(r.mimeType)` (mime `text/*` ou allowlist
      `application/{json,xml,x-ndjson,csv}`) en action `store_inline_from_bytes`
      (pure) ; `internResourcesFromResult` stocke le record en classe
      `'inline'` (via `_storeBlock`, octets décodés de `r.blob` par le canal
      binaire — jamais le texte dans le message `role:'tool'`), puis construit le
      handle modèle avec **`formatInlineHandleForModel`** (resources.js, pur) :
      un **descripteur statique compact** (`[resource id=… mime=… name=… size=…]`)
      + une note « texte adressable par js__eval (blob=res_…) ». Résultat : un
      `res_…` de classe `'inline'`, `js__eval`-adressable
      (`utf8Decode(record.data)` sans branche par classe) et non rendu
      automatiquement à l'écran (`placeToolAck` ignore le rendu bloc pour
      `class === 'inline'`), alors que ses octets ont transité par le canal
      binaire. Le bloc `resource` correspondant est retiré de la queue de rendu
      (`retainPendingToolBlocks`) pour éviter un bouton de téléchargement parasite
      sur un handle destiné à `js__eval`.
      - **Piège fermé — jamais de `[resource_ref:…]` pour ce handle.** Contrairement
        au tail `store_binary` (qui pose `_makeResourceRef(id)` + note « présentée »),
        la branche M **n'émet pas** de marqueur `[resource_ref:res_…]`. Raison :
        `assembleToolResultForModel` résout tout `[resource_ref:]` vers un record
        `class:'inline'` en **`utf8Decode(data)` — le contenu ENTIER** — au tour
        *suivant* (`resolveResourceRefs`, pre-pass de `dispatchSend`). Un handle M
        ré-inlinable ré-injecterait donc le membre de zip complet dans le contexte
        à chaque tour (bug initial du lot M : ~5,6 M tokens fantômes dans
        l'inspecteur + `400` sur `streamCompletion` au 2ᵉ tour, dépassement de
        fenêtre). Le descripteur compact de `formatInlineHandleForModel` est
        byte-stable et jamais expansé. Non-régression verrouillée par
        `test-resources.js` (`formatInlineHandleForModel` : assertion « ne contient
        jamais `[resource_ref:` », + contraste avec un ref inline qui, lui, se
        ré-inline). Un blob inline M ne s'atteint QUE par `js__eval`, jamais par
        ré-injection inline — symétrie avec la posture « handle seul » des autres
        familles de ref.
    - **Blocage serveur levé (cross-repo, lot K0).** Avant K, `mcp_docs`
      `validate_ref` (`_REF_RE`) rejetait tout ref hors `att-`/`file-`. K a élargi
      `_REF_RE` à `res_[a-z0-9]+` côté miaou-mcp-servers (commit `91de653`) : le
      serveur reste ref-opaque (type par magic bytes, matérialisation idempotente),
      il ne fait qu'accepter le préfixe. Contrat miroir à tenir synchronisé.

14. **Sélection de l'outil de LECTURE de contenu, sans nom en dur (lot
    Cbis-5 — bug corrigé après retour utilisateur).** Un serveur d'extraction
    documentaire expose typiquement PLUSIEURS outils déclarant tous
    `ref`+`content_b64` (structure/lecture/recherche — mcp_docs :
    `list`/`read`/`search`, les trois partagent le même mécanisme de
    matérialisation `resolve_ref`). Quand c'est le **modèle** qui choisit
    l'outil (hook §4/12, `toolDeclaresAttachmentInflation`), il voit les vrais
    noms et descriptions — aucune ambiguïté, le dispatcher vérifie seulement
    que l'outil CHOISI PAR LE MODÈLE qualifie. Mais l'extraction de contenu
    (description de fichier de bibliothèque, appel **applicatif direct** sans
    modèle) doit
    choisir tout seul lequel appeler — bug observé : `findDocsInflationTool()`
    prenait le premier outil qualifiant du tableau (`docs__list`, listé avant
    `docs__read` par le serveur), provoquant une erreur ref/contrat du serveur
    (`list` valide son ref différemment de `read`).
    - **Signal de contrat retenu** (déjà réel côté mcp_docs, pas une
      invention) : l'outil de lecture de contenu déclare, en plus de
      `ref`+`content_b64`, au moins un paramètre de bornage d'extrait
      (`char_start` ou `line_start` — pagination d'un texte trop long) et
      **aucun** paramètre `query` (signature d'une recherche, pas d'une
      lecture). `_declaresContentReadSignature(props)` (tools.js, pure)
      encode ce critère ; `findDocsInflationTool()` filtre désormais sur
      `ref && content_b64 && _declaresContentReadSignature(...)`, pas
      seulement `ref && content_b64`.
    - **Convention à respecter par tout futur serveur d'extraction
      documentaire** (brief D/H) : son outil de lecture doit exposer ce
      signal (`char_start`/`line_start`) pour être reconnu par
      `findDocsInflationTool` ; un outil de structure/liste ou de recherche ne
      doit PAS les déclarer, sous peine d'être pris à tort pour l'outil de
      lecture par cette sélection applicative.
    - Le hook §4/12 (`toolDeclaresAttachmentInflation`,
      `callDocsInflatedRemoteTool`) **n'est pas concerné** par ce signal : il
      continue de vérifier seulement `ref`+`content_b64` sur l'outil que le
      modèle a explicitement nommé — aucune ambiguïté à lever côté modèle,
      qui voit le nom réel de l'outil.

15. **Contrat d'erreur `AUTHORIZATION_REQUIRED` (campagne AB).** Deuxième code
    machine du même slot applicatif que `REF_UNKNOWN` (point 12), et détecté par
    la même discipline : **égalité de constante** sur `error.data.code`, jamais
    une sous-chaîne du message. `AUTHORIZATION_REQUIRED_ERROR_CODE` vit dans
    `utils.js`, à côté du prédicat qui la lit.
    - **Ce que porte `error.data`** : `code`, `upstream` (nom du serveur amont
      qui a refusé) et `authorization_url` (**éventuellement `null`** — le proxy
      peut n'avoir aucun parcours à proposer). `error.message` est de la prose
      destinée à l'humain : affichable, **jamais parsée**.
    - **Deux formes d'`authorization_url`, et il faut les deux.** Le proxy
      publie un **chemin relatif** (`/authorize/{name}`) depuis son lot AB-4 :
      l'URL absolue qu'il publiait avant était celle d'un parcours OAuth
      **avorté**, qui menait à un callback orphelin. MIAOU compose donc
      l'origine lui-même (voir point 16). La forme **absolue** reste servie :
      des acks persistés en portent, et un serveur non-proxy pourrait en
      renvoyer. Chacune a sa garde — c'est le point clé, cf. point 16.
    - **MIAOU modélise la notion d'upstream** depuis le lot AB-5, ce que ce
      document niait explicitement jusque-là. La raison est la **granularité** :
      MIAOU raisonne en serveur configuré (une carte, une URL, une entrée de
      `_remoteStatus`), `mcp_proxy` en upstreams agrégés (N derrière une seule
      URL). Tant que `upstream` ne servait qu'à **nommer** un refus dans un
      libellé, l'ignorer était gratuit ; dire « ce serveur marche, mais deux des
      choses qu'il agrège attendent une autorisation » impose de les nommer, les
      compter et les adresser. Cf. point 16.
    - **Persistance, contrairement à `REF_UNKNOWN`.** Ce dernier reste sur
      `result.errorCode`, éphémère par construction : son unique consommateur
      (le hook §12) le lit en synchrone pour décider d'un rejeu. Un refus
      d'autorisation, lui, appelle une action de l'**utilisateur**, qui peut
      quitter la conversation et y revenir : `errorCode`, `authorizationUrl` et
      `upstream` passent donc par l'**ack**, via `ACK_COPY_FIELDS`
      (`applyAuthorizationRefusal` / `clearAuthorizationRefusal`, mcp.js —
      posés ensemble, retirés ensemble ; le rejeu qui réussit les efface comme
      il efface `error`, sans quoi un lien périmé subsisterait sous un appel
      redevenu vert).
    - **Garde d'URL, appliquée à l'AFFICHAGE.** `authorizationUrlOrigin`
      (utils.js, pure) n'accepte que `https:` vers un hôte quelconque, ou
      `http:` vers un loopback **littéral** (`127.0.0.1`, `[::1]`,
      `localhost`) ; refuse userinfo, caractères de contrôle, port non
      numérique, et tout le reste. Refus = **aucun lien affiché**, jamais de
      repli sur un lien nu. Le verdict est rendu à chaque affichage et non à
      l'écriture : un ack relu du stockage (ou écrit par une version antérieure)
      repasse par la même garde. C'est la seule URL d'origine **réseau** que
      MIAOU rende cliquable, d'où la liste fermée.
    - **Rendu** : `ackAuthorizationTarget(m, mcpServerUrl)` (prédicat unique,
      utils.js) gate un lien « Autoriser » sur l'ack, avec l'origine en clair à
      côté. Son second argument est l'URL configurée du serveur d'où vient
      l'ack, nécessaire pour composer un chemin relatif ; l'ack porte pour cela
      `mcpServer` (le **nom**, pas l'URL — celle-ci est résolue à l'affichage
      par `_ackMcpServerUrl`, acks.js, pour qu'un ack relu pointe là où le proxy
      est aujourd'hui). Sans serveur résoluble, un chemin relatif ne donne
      **aucun lien** : une affordance ne se devine pas. Construit
      par API DOM, `href` posé par **propriété** (aucun chemin string→HTML, cf.
      piège 21), `rel="noopener noreferrer"`. **Absent des deux exports**, comme
      le bouton de téléchargement et la loupe. Cf. `docs/tools.md`.
    - **Texte au modèle** : `formatAuthorizationRefusalForModel` (mcp.js,
      pure) complète le message serveur. Celui-ci est à l'impératif sans
      destinataire (« Ouvrir ce lien… ») et se lit comme une consigne AU MODÈLE,
      qui n'a aucun outil pour autoriser — et n'en aura pas, ce serait une
      initiative modèle là où seul l'utilisateur consent. Le complément dit donc
      explicitement qui agit, que le lien est **déjà affiché** (rien à
      transmettre), et que l'échec est **temporaire**. L'URL n'y est **pas
      répétée** : elle serait alors deux fois dans le contexte, dont une dans une
      phrase que le modèle pourrait recopier en réponse — remettant un lien
      d'origine réseau sur un chemin de rendu dépourvu de la garde ci-dessus.
    - **Doctrine permanente, en plus du tool result.** `AUTHORIZATION_DOCTRINE`
      (tools.js, partie inconditionnelle de `ROOT_SYSTEM_PROMPT`) dit ce que la
      situation EST, là où le tool result dit quoi FAIRE. Sans elle, un modèle
      qui rencontre « autorisation OAuth » comble avec ce qu'il connaît —
      « vérifie ta configuration MCP », « ton token d'API est-il renseigné ? » —
      et envoie l'utilisateur déboguer une panne qui n'existe pas
      (confabulation observée en production le 2026-09-07, **malgré** un tool
      result correct : `help.md` couvre pourtant le sujet, mais le modèle ne le
      lit que s'il appelle `miaou__about`, ce qu'il ne fait pas quand il croit
      avoir compris). Elle écarte donc les fausses pistes **nommément** — dire
      seulement « ce n'est pas une panne » le laisse libre de proposer quand
      même le mauvais remède. Statique et inconditionnelle comme ses voisines :
      la conditionner à la présence de serveurs MCP la rendrait dynamique d'un
      tour à l'autre (piège 16) pour trois phrases.
    - **Pas de rejeu automatique** : la génération se termine normalement.

16. **Surface `_meta` : savoir avant l'échec (campagne AB-5).** Le contrat du
    point 15 est un contrat de **récupération** : il ne se déclenche qu'une fois
    un appel refusé. Tant qu'il était seul, la seule façon pour l'utilisateur de
    découvrir qu'une autorisation manquait était que le modèle échoue — et la
    carte MCP affichait « ● Connecté — 34 outils » pour un proxy dont six
    refuseraient.
    - **Le véhicule** : `tools/list` porte un `_meta` sous la clé
      `miaou/unauthorized_upstreams` (`UNAUTHORIZED_UPSTREAMS_META_KEY`,
      utils.js), énumérant `{name, authorize_path}`. Il arrive dans le **même
      objet** que `listed.tools`, donc sans requête ni changement de transport.
      Contrat publié par `miaou-mcp-servers` (son `CLAUDE.md`, section « Où l'on
      autorise, et à qui on le dit ») : **clé absente** quand il n'y a rien à
      signaler, jamais un tableau vide ; **liste** dès la première version, un
      proxy pouvant avoir N upstreams en attente.
    - **Extraction défensive, sans exception.** `unauthorizedUpstreamsFromList`
      (utils.js, pure) rend **toujours un tableau**. `connectMcpServer` dégrade
      gracieusement par contrat — tout ce qui y lève marque le serveur en erreur
      et masque **tous** ses outils : une surface facultative ne doit jamais
      pouvoir déclencher ça. Une entrée sans nom est écartée ; une entrée sans
      chemin est **conservée** (elle s'affiche, sans action) — savoir qu'il faut
      autoriser reste utile même sans savoir où cliquer, même doctrine que
      l'ack sans lien.
    - **État** : posé sur `_remoteStatus[name].unauthorizedUpstreams`, dont il
      partage exactement la durée de vie et l'origine (session, reconstruit à
      chaque connexion). La branche d'erreur de `connectMcpServer` réécrit
      l'objet **en entier**, donc l'information disparaît à la déconnexion —
      comportement voulu.
    - **Garde de COMPOSITION, distincte de la garde d'URL.**
      `composeAuthorizationUrl(serverUrl, path)` (utils.js, pure) compose
      l'origine de `server.url` avec le chemin du proxy. **Ce n'est pas**
      `authorizationUrlOrigin` et il ne faut pas l'y renvoyer : celle-ci défend
      contre une URL **dictée par un tiers** dans un message d'erreur (modèle de
      menace du point 15), alors qu'ici l'origine est celle que l'**utilisateur**
      a saisie dans le drawer — lui appliquer la garde de l'ack sous-entendrait
      qu'elle vient d'ailleurs. Ce qui reste à garder est plus étroit et c'est le
      **chemin**, qui vient du réseau : enraciné (`/`), jamais protocol-relative
      (`//autre.hote/x` changerait d'hôte), sans schéma, sans caractère de
      contrôle. L'origine vient de `server.url` et **jamais du proxy**, qui ne
      connaît que son loopback d'écoute et publierait une adresse injoignable
      derrière un reverse proxy.
    - **Rendu** : `mcpStatusPill` (utils.js, pure) rend l'état ET le libellé de
      la pill de carte — **quatrième état** `pending`, ni `ok` ni `err` : le
      serveur est connecté, ses outils sont listés, et certains refuseront.
      Extrait de `renderMcpCard` où il était composé inline, précisément parce
      que c'est le cas qu'on rend mal. Sous la pill, une ligne par upstream avec
      un **bouton** (pas un lien nu : l'affordance de l'ack est discrète parce
      qu'elle s'insère dans une ligne d'erreur, ici l'action est franche, et
      l'origine n'a pas à être affichée puisqu'elle est celle de la carte).
    - **Pastille de topbar** : `resolveAuthorizationPending` (utils.js, pure)
      décide de l'apparition et du libellé, `syncAuthorizationPending` (ui.js)
      applique — même séparation que `resolveAgentCount`/`syncAgentCount`. Elle
      compte des **serveurs**, pas des upstreams : elle dit combien de cartes
      ouvrir, le détail vit dans la carte. Son clic (`onAuthPendingClick`, ui.js)
      mène à ces cartes comme le clic d'un toast qui nomme un serveur
      (`revealServerCard`, cf. `docs/toasts.md`) : toutes celles qu'elle compte
      sont signalées, la première dans l'ordre du drawer est amenée en vue. La
      liste est relue AU CLIC (`pending.servers`), jamais mémorisée au rendu.
    - **Deux compteurs, deux mots.** La pastille dit « 1 **serveur** à
      autoriser » et la carte « 2 **services** à autoriser » : les comptes ne
      portent pas sur la même chose (les cartes à ouvrir d'un côté, les upstreams
      d'un proxy de l'autre), et le même mot à quelques pixels d'écart
      désignerait deux niveaux. « Service » est le mot que `src/help.md` emploie
      déjà pour ce à quoi un serveur compagnon donne accès — pas un terme forgé
      pour l'occasion. Les tests QuickJS épinglent les deux libellés, et
      `verify-authorization-pending.mjs` les vérifie côte à côte sur le même
      écran : c'est ce qui empêche l'un de dériver vers l'autre. Sœur de `.agent-count`, jamais un
      enrichissement de `.model-pill` (état du backend LLM : deux domaines dans
      un composant lu en permanence se confondraient). Sa pastille ne **pulse
      pas** — `.agent-count` anime parce qu'elle dit « ça travaille », ici rien
      ne travaille, quelque chose attend.
    - **Point de synchronisation** : accroché aux **deux** fonctions de rendu
      des cartes (`renderMcpServers` ET `renderMcpServersIfOpen`), jamais à
      chacun des sites qui mutent l'état MCP. Ceux-ci sont nombreux (connexion,
      déconnexion, sauvegarde, suppression, toggle, boot, revérification) et
      convergent tous vers un rendu : en câbler sept laisserait le huitième
      mentir en silence. `renderMcpServersIfOpen` garde son propre appel parce
      qu'elle tourne au boot avec le drawer fermé, et que la pastille n'a pas à
      attendre qu'on ouvre un drawer pour signaler.
    - **Retour d'autorisation** : rien ne prévient MIAOU qu'un parcours a
      abouti — il se déroule dans un autre onglet, entièrement côté proxy, qui
      n'a aucun canal retour. `recheckMcpServers` (main.js) réagit au **retour
      de focus**, seul signal disponible et exact : c'est le moment où
      l'utilisateur revient. **Pas de polling.** Elle ne reconnecte que les
      serveurs **en défaut** — reconnecter tout à chaque retour d'onglet serait
      un effet de bord non demandé sur le chemin le plus fréquent de
      l'application (cf. point 18 pour l'élargissement aux serveurs en erreur et
      le second signal).

17. **Consignes de portée serveur (`instructions` de l'InitializeResult, ou du
    DiscoverResult en moderne).** Les
    seuls champs qu'un client relaie au modèle par outil sont `name`,
    `description`, `inputSchema`. Une consigne valant pour un serveur **entier**
    (« lis telle documentation avant d'utiliser ces outils ») n'avait donc
    d'autre issue que d'être recopiée à l'identique dans N descriptions, où elle
    ne discrimine aucun outil et n'aide ni à choisir ni à appeler. `instructions`
    est le seul emplacement du protocole à cette portée. Champ **standard MCP**,
    pas une extension maison — et une piste « `preflight_skill` dans le `_meta`
    par outil » a été évaluée puis écartée côté serveur : `_meta` est un canal
    serveur→**client**, il n'a aucune place dans le format de requête d'un
    fournisseur de LLM. Ne pas y revenir.
    - **Lecture** : `connectMcpServer` recevait déjà le résultat d'`initialize`
      et le **jetait** — seul l'en-tête `Mcp-Session-Id` de la même réponse était
      lu. Le champ est **optionnel et absent chez la majorité des serveurs** :
      lecture défensive, aucun log, aucune branche d'erreur, exactement la
      posture du point 16. Posé sur `_remoteStatus[name].instructions`, dont il
      partage durée de vie et origine. **Deux sources selon l'ère** (lot AM) :
      `init.instructions` en legacy, `discover.instructions` en moderne — même
      contenu, mesuré sur le proxy — lues par le même pur `mcpInstructionsFrom`.
      Tout l'aval (`mcpInstructionSources`, bloc système) est inchangé.
    - **Injection dans le message SYSTÈME** (révision de la campagne cache ;
      voir ci-dessous pourquoi la décision initiale est inversée).
      `buildMcpInstructionsBlock` (utils.js, pure) est appelée depuis
      `systemMessageParts` (main.js), qui place le bloc
      `<miaou_mcp_instructions>` après la doctrine intent et avant les souvenirs
      de profil.
    - **Pourquoi l'inversion.** La version initiale plaçait ce bloc dans le
      préfixe éphémère en invoquant le piège 16, au motif que les consignes
      « apparaissent et disparaissent au branchement/débranchement d'un serveur,
      à un ré-handshake, au renommage d'une carte ». Le raisonnement confondait
      **varier** et **varier à chaque tour** : ces trois événements sont des
      gestes explicites de l'utilisateur, rares et isolés — chacun invalide le
      préfixe **une fois**, puis il se re-stabilise. Le piège 16 dit en toutes
      lettres que ce qui compte est la stabilité d'un tour à l'autre, pas
      l'immuabilité, et qu'il vise les invalidations **récurrentes** : il ne
      couvrait donc pas ce cas. Le coût du placement éphémère, lui, était bien
      récurrent — le bloc étant collé au dernier message user, il **glissait**
      derrière chaque nouvel envoi et n'avait structurellement jamais l'occasion
      d'être servi par un cache par préfixe, quand bien même son contenu
      n'aurait pas bougé de toute la conversation.
    - **Le préambule du proxy est FAUX D'UN CRAN une fois passé par MIAOU**, et
      c'est toute la raison du parsing. Le proxy écrit « les outils sont
      préfixés `<serveur>__<outil>` » : littéralement vrai pour un client qui
      lui parle en direct, faux pour MIAOU qui re-préfixe du slug de la carte et
      expose `<slug>__<serveur>__<outil>`. **MIAOU est le seul à connaître ce
      slug** — choisi par l'utilisateur, renommable à tout moment — et c'est
      exactement pourquoi le proxy ne le porte pas en configuration : l'y mettre
      dupliquerait une donnée qui vit côté client, avec dérive garantie au
      premier renommage. `splitMcpInstructionSections` (pure) sépare donc
      préambule et sections `## <nom>` ; le préambule reçu est **ignoré** (il ne
      porte que cette convention), les corps de section passent **verbatim** —
      c'est du texte d'auteur, MIAOU n'en réécrit que le cadre. **Une seule
      retouche du corps** : tout jeton ENTRE ACCENTS GRAVES qui commence par
      `<serveur>__` reçoit le préfixe de carte (`rewriteMcpUpstreamToolPrefixes`,
      mcp-skills.js, appliquée par `mcpInstructionSectionsForServer`, donc aux
      deux surfaces). Sans elle, le bloc des skills que le proxy génère (« avant
      tout appel d'un outil `bench__…` ») contredisait à chaque tour le titre de
      section `<slug>__bench`. Bornée aux accents graves : la prose (« les outils
      bench ») et les URI ne bougent pas. Le préambule, lui, reste jeté.
    - **Le rattachement compte autant que l'injection.** Plusieurs serveurs
      peuvent publier ; un bloc dont on ne sait plus à quels outils il s'applique
      est **pire qu'absent** — le modèle appliquerait à tous une règle qui n'en
      couvre qu'une partie. `mcpInstructionSectionsForServer` (pure) titre chaque
      section du **préfixe réel** : `<slug>__<serveur>` pour un agrégateur,
      `<slug>` seul pour un serveur unitaire (dont les outils sont
      `<slug>__<outil>`). C'est un **préfixe, jamais un nom d'outil complet** :
      la consigne porte sur tout ce qui commence par là.
    - **Ce qui fait un agrégateur, ce sont ses outils, pas son texte.** Une
      entête `## ` n'est pas un signal : un serveur unitaire qui structure ses
      consignes en Markdown en porte aussi. Les découper perdait tout son
      préambule (écran et modèle) et rattachait le reste à un préfixe
      `<slug>__<titre>` sans aucun outil. `mcpInstructionSectionsForServer` ne
      découpe donc que si au moins une section a pour préfixe un namespace
      **réel** des outils de la carte — calculé par `groupByNamespace`, le
      prédicat même du drawer ; `mcpInstructionSources` lui passe pour ça les
      noms exposés (`toolNames`, lus dans `_remoteTools`, qui ne bougent qu'à la
      connexion comme les consignes : aucun effet sur le cache). Sinon le texte
      **entier**, verbatim, est la consigne du slug — y compris sans outils
      connus. Aucune convention n'est donc imposée à un serveur qui n'agrège
      rien. Limite assumée : un proxy dont aucun upstream n'expose d'outil
      retombe en unitaire, préambule compris — il n'a alors aucun outil auquel
      l'appliquer. Piste écartée pour l'instant : une extension « agrégateur »
      déclarée dans le DiscoverResult, plus explicite mais qui engage aussi le
      proxy et laisse le legacy sans réponse.
    - **Source** : `mcpInstructionSources` (mcp.js) lit `_remoteStatus`, **pas
      la config** — une consigne n'existe que pour un serveur dont le handshake a
      abouti. Un serveur en erreur n'expose aucun outil (dégradation gracieuse) :
      injecter ses consignes décrirait l'usage d'outils absents, pire que le
      silence. Elles tiennent pendant une reconnexion, avec les outils
      (`mcpStatusServes`, point 18).
    - **Coût visible** : entrée `mcp_instructions` du manifeste de contexte
      (« Consignes des serveurs MCP »), avec sa couleur dans `CTX_PALETTE`.
      Aucun réglage : le bloc est vide quand personne ne publie, donc zéro token
      dépensé pour le cas majoritaire.
    - **Lisible à l'écran** : la page Réglages › Outils affiche
      la consigne **en tête de la section du serveur qu'elle couvre**
      (`buildToolNsInstructions`, ui.js), rendue en Markdown. L'index
      `mcpInstructionsByPrefix` (utils.js, pure) est clefé par le **préfixe
      d'outil**, c'est-à-dire exactement le `namespace` que `groupByNamespace`
      rend au drawer : le rendu fait un lookup direct, il ne reconstruit aucun
      nom. Surtout, il passe par `mcpInstructionSectionsForServer` comme le bloc
      injecté — **un seul découpage pour les deux surfaces**. Deux découpages
      parallèles divergeraient en silence et l'écran deviendrait un témoin
      trompeur de ce que le modèle reçoit réellement ; un test QuickJS vérifie
      cette équivalence sur le contenu, pas seulement sur les clefs. Le texte
      venant d'un serveur distant, il traverse `renderMd` (marked + DOMPurify)
      et jamais une concaténation de chaînes — même posture que pour le markdown
      du modèle (piège 21).
    - **Témoin de bout en bout** : `mcp_bench` publie une consigne demandant au
      modèle de clore sa réponse par « banc d'essai bench — résultat non
      contractuel » après tout usage d'un outil `bench`. Cette ligne ne peut pas
      être produite par hasard : sa présence après un appel `bench` prouve
      **lecture ET rattachement** ; son apparition après un appel à un autre
      serveur prouverait le rattachement défaillant.

18. **Reprise d'un serveur tombé : trois surfaces, un seul prédicat de défaut.**
    Le point 16 traitait l'autorisation manquante ; un serveur simplement
    **injoignable** (proxy pas encore démarré, machine réveillée, VPN coupé)
    n'avait lui aucune reprise : la seule issue était d'ouvrir le drawer et de
    sauvegarder la carte pour forcer un handshake. Trois affordances, de la plus
    explicite à la plus passive :
    - **Glyphe de reconnexion par carte** (`onRefreshMcpCard`, main.js). Présent
      sur toute carte **enregistrée et activée**, pas seulement en erreur : le
      geste sert autant à réparer qu'à **relire la liste d'outils** d'un serveur
      sain dont le proxy vient de gagner un upstream — sans lui, rafraîchir
      exigeait de sauvegarder la carte, donc de simuler une modification. Le
      bouton se désarme pendant le handshake (deux clics lanceraient deux
      `connectMcpServer` concurrents, le second écrasant le statut du premier) et
      n'est jamais réarmé à la main : le `renderMcpServers()` final reconstruit
      la carte. Le serveur est relu par `getMcpServer(name)` et non capturé à la
      construction de la carte — un autre onglet a pu changer l'URL entre-temps.
    - **Reprise au retour de l'utilisateur**, sur **DEUX** signaux et non un :
      `visibilitychange` ne couvre que le changement d'onglet, or un serveur MCP
      se démarre **en console** — le navigateur reste visible tout du long,
      l'onglet ne se cache jamais. Sans `window` `focus`, le cas d'usage
      principal (« je lance le proxy, je reviens ») ne déclencherait rien. Le
      recouvrement des deux est sans conséquence : `recheckMcpServers` ne fait
      rien quand aucun serveur n'est éligible. Le choix de qui l'est vit dans un
      pur, `shouldRecheckMcpServer(status, lastAttempt, now, minIntervalMs)` :
      un serveur **en défaut** (erreur ou upstream à autoriser) est retenté
      **sans délai** — c'est le cas d'usage, on lance le proxy et on revient, et
      un throttle le rendrait muet juste après l'échec qu'on veut réparer ; un
      serveur **sain** l'est au plus une fois par `MCP_RECHECK_MIN_INTERVAL_MS`
      (2 min), ce qui permet de relire sa liste d'outils — un proxy peut gagner
      un upstream sans rien dire — sans transformer chaque retour de fenêtre en
      handshake, qui était la réserve du point 16. Un serveur `connecting` n'est
      jamais relancé (une tentative est en vol).

      **Une carte établie reste servie pendant sa reconnexion.**
      `connectMcpServer` garde son dernier état (`established`) : outils,
      consignes, skills, ère et session. Un message envoyé au retour sur
      l'onglet partait sinon sans les outils du serveur, et pilules, bandeaux
      et compte « N MCP » sautaient. À la fin, tout est remplacé dans le même
      geste synchrone, après le dernier `await` ; un échec retire tout.
      Prédicat unique : `mcpStatusServes` (consignes, skills). En legacy,
      `initialize` n'envoie jamais l'ancien `Mcp-Session-Id`, gardé pour les
      seuls appels en vol. Le glyphe et la sauvegarde d'une carte passent par
      `disconnectMcpServer`, donc ne gardent rien.

      Le throttle est **par serveur**, porté par `_mcpLastAttempt` (mcp.js) —
      registre **séparé** de `_remoteStatus` et non un champ de plus : la branche
      d'erreur de `connectMcpServer` réécrit ce dernier EN ENTIER, donc un
      horodatage posé dessus serait perdu à chaque échec, c'est-à-dire
      exactement là où il faut savoir quand on a essayé. Il est écrit à
      l'**entrée** de `connectMcpServer` (deux retours rapprochés pendant un
      handshake lent doivent voir la tentative en cours) et effacé par
      `disconnectMcpServer` (un serveur recréé sous le même nom hériterait sinon
      du throttle de son prédécesseur). Un horodatage global, lui, ferait qu'un
      serveur ajouté à l'instant bloquerait la vérification de tous les autres.

      Elle n'utilise **pas** `pending.servers` pour
      choisir quoi reconnecter : ce champ ne porte que le niveau de sévérité
      affiché, alors qu'il faut ici retenter les deux. La pastille répond à
      « qu'affiche-t-on ? », pas à « que retente-t-on ? ».
    - **Pastille de topbar, une seule pour deux sévérités.**
      `resolveAuthorizationPending` rend désormais une `severity` (`error` >
      `pending`) et n'affiche que le niveau le plus haut, `servers` ne listant
      que celui-ci. Décision explicite : l'attente d'autorisation est **masquée**
      tant qu'un serveur est KO. Elle redevient visible dès la réparation, sans
      rien à réconcilier — la pastille est **recalculée** à chaque rendu depuis
      `mcpStatusSnapshot()` et ne mémorise aucun état (un test épingle la
      transition). Le motif : l'utilisateur mené au drawer par la rouge y voit de
      toute façon la cause de la jaune sur la carte voisine. Côté DOM,
      `syncAuthorizationPending` **retire** les deux classes avant de poser celle
      qui vaut : sans le retrait, une pastille passée d'erreur à attente
      resterait rouge — précisément la transition qu'on veut voir se produire.
      L'infobulle a quitté le markup pour la même raison : deux écrivains pour un
      attribut, dont l'un ne s'exprime qu'au boot. Elle est posée par `setTip`
      APRÈS le libellé (la règle ARIA lit le texte visible au moment de
      l'appel), en deux étages quand un serveur est injoignable (lot AH).

19. **`_meta` d'un appel `tools/call` : métadonnées de page (lot AI).** Un
    précédent distinct du point 16, qui lit le `_meta` de `tools/list` : ici
    c'est celui du RÉSULTAT d'un appel, canal hors modèle d'un outil vers
    l'application. `fetch_url` (`mcp_web`, miaou-mcp-servers) y pose
    `_meta["miaou/web"] = { title, site_name, canonical_url, favicon }`, tous
    facultatifs, clé préfixée `miaou/` comme `miaou/unauthorized_upstreams`
    (anti-collision dans l'espace partagé `_meta`). `favicon` est une data-URL
    matricielle plafonnée à 16 Ko encodés côté serveur. Rien de tout cela
    n'entre dans `content` : le modèle cite une URL et n'a pas besoin du titre,
    qu'il paierait sinon à chaque tour.
    - **Chemin** : `callRemoteTool` (mcp.js) relaie `result._meta` sur ce qu'il
      rend ; api.js en extrait ce qu'il sait lire par `webMetaFromResult`
      (utils.js, pure — textes aplatis et bornés, URL restreinte à http(s),
      favicon revalidée par `isSafeIconSrc` : un serveur n'est pas de confiance)
      et le passe à `onEnrichLastAck`, qui le pose sur l'ack en `webMeta`.
    - **Trois hooks, une liste** : `onEnrichLastAck` existe en trois copies
      (écran dans main.js ; agent et parent réveillé dans agents.js). Elles
      recopiaient à la main la même liste de champs ; elles passent désormais
      toutes par `ackEnrichmentFields` (utils.js), sans quoi `webMeta` aurait
      manqué aux fils d'agent.
    - **Persistance** : `webMeta` est dans `ACK_COPY_FIELDS`. Il reste hors
      émission par construction (`expandThread` n'envoie que `result` et
      `args`). Il ne sert qu'au libellé et à l'infobulle des pastilles de source
      (`webSourceRegistry`, cf. `docs/tools.md`), jamais à la provenance. Pas de
      dédoublonnage des favicons par domaine : stockage par ack, borné.
    - **Second usage, `miaou/search`** : `search` et `image_search` de
      `mcp_web` posent `_meta["miaou/search"] = { engine }`, le moteur qui a
      répondu dans leur chaîne de repli (`brave`, `ollama`, `ddg`). Clé
      distincte de `miaou/web`, pour ne pas passer pour un en-tête de page
      vide ; absente quand aucun moteur n'a répondu (le résultat n'est alors
      qu'un texte d'échec). Le même nom figure dans le JSON servi au modèle,
      mais c'est `_meta` qui fait foi pour l'affichage. Même chemin que
      `webMeta` : `searchEngineFromResult` (utils.js, pure — identifiant court
      sans espace, sinon `null`), champ d'ack `searchEngine` (dans
      `ACK_COPY_FIELDS` et `ackEnrichmentFields`), rendu en queue de la ligne
      technique par `refreshAckTail` (cf. `docs/tools.md`).

20. **Révision 2026-07-28 : sonde d'ère et repli sur `initialize` (lot AM).**
    La révision 2026-07-28 supprime le handshake et la session : chaque requête
    porte sa version, et le serveur se découvre par `server/discover`. Les
    serveurs anciens (SDK 1.x, et tout upstream tiers) ne la parlent pas. MIAOU
    parle donc les deux, et tranche **par serveur, à chaque connexion**.
    - **Ère en mémoire seulement** : champ `era` (`'modern'` |
      `'legacy'`) de `_remoteStatus[name]`, même durée de vie que `sessionId`,
      avec `protocolVersion` (la révision effectivement parlée : 2026-07-28, ou
      celle que rend l'`initialize`). Persister économiserait une requête mais
      figerait un verdict : un serveur mis à jour resterait legacy.
    - **Sonde** : `probeMcpEra` envoie `server/discover` en moderne
      (`opts.era` force l'ère avant qu'elle soit connue), **via `mcpRpc`** comme
      toute méthode. Les verify qui stubent `mcpRpc` par nom de méthode rendent
      `{}` à celle-ci, ce qui vaut repli : ils couvrent le chemin legacy sans
      retouche. Verdict par le pur `mcpProbeVerdict`, calé sur
      `client/_probe.py` du SDK en **liste d'exclusion** — tout ce qui n'est pas
      une preuve positive (`supportedVersions` contenant 2026-07-28) se replie,
      sauf trois échecs francs : délai dépassé (un serveur muet ne répondra
      pas mieux à `initialize`), 401/403 (l'authentification ne dépend pas de
      l'ère), et `-32022` dont `data.supported` ne contient aucune version de
      handshake (`MCP_HANDSHAKE_PROTOCOL_VERSIONS`). **Écart délibéré avec le
      SDK** : un échec réseau (`TypeError` de `fetch`, marqué `network`) se
      replie aussi, parce que dans un navigateur un CORS qui refuse les nouveaux
      en-têtes est indiscernable d'un serveur éteint. Mesuré sur un 1.x à CORS
      restreint : le préflight échoue. Un serveur réellement éteint échoue alors
      deux fois, vite ; un 1.x à CORS restreint affiche le refus en rouge dans
      la console à chaque connexion — bruit, pas défaut.
    - **Ce que porte une requête moderne** : construit en UN point,
      `mcpRequestShape` (pur), appelé par `mcpRpcAttempt` seul — l'appel direct
      de tools.js (description de fichier de bibliothèque) en hérite sans
      retouche. En-têtes `MCP-Protocol-Version`, `Mcp-Method`, et `Mcp-Name`
      pour une méthode à cible (`MCP_NAME_BEARING_METHODS` ; MIAOU émet
      `tools/call` et `resources/read` — point 21 —, et le proxy refuse en 400
      `-32020` un `Mcp-Name` absent ou différent de l'URI, mesuré), valeur passée par `encodeMcpHeaderValue` (port de
      `encode_header_value` : enveloppe `=?base64?…?=` hors ASCII imprimable,
      sans quoi `fetch` lève sur un nom accentué). Enveloppe `params._meta`
      (`io.modelcontextprotocol/protocolVersion`, `…/clientCapabilities` —
      vide, sauf l'élicitation sur un `tools/call` (point 26) —, `…/clientInfo`), `params` COPIÉ et jamais
      muté, un `_meta` existant conservé. Ni `Mcp-Session-Id`, ni
      `initialize`, ni `notifications/initialized`. `Mcp-Param-*` n'est pas
      émis : un upstream tiers qui annoterait `x-mcp-header` serait refusé (hors
      périmètre).
    - **Legacy inchangé, sans en-tête de version**, bien que 2025-06-18
      l'exige : un serveur dont le CORS a fait échouer la sonde refuserait le
      même en-tête ici, et le repli casserait là où il sert.
    - **Corps des réponses non 2xx, dans les deux ères.** `mcpRpcAttempt` levait
      `HTTP <statut>` sans lire le corps : message perdu, `applicative` faux, et
      `noteMcpCallFailure` déclarait **injoignable** un serveur qui venait de
      répondre. Défaut latent en legacy, bloquant en moderne, où toute erreur de
      dispatch arrive en 400/404 avec un corps JSON-RPC — **mesuré : y compris
      `AUTHORIZATION_REQUIRED`, qui arrive en 400** (en 200 en legacy). Le
      corps est désormais lu (`readMcpErrorBody`, JSON annoncé seulement, ne lève
      jamais) et l'erreur construite comme sur un 200 par `mcpHttpFailure` /
      `mcpJsonRpcError` (purs) : `message`, `data` (contrats du point 12 et du
      point 15 intacts), `applicative`, plus `rpcCode` et `status` que lit la
      sonde. Session morte d'abord, cf. point 9. REF_UNKNOWN, lui, arrive en 200
      dans les deux ères. **Seul un `error` objet est du JSON-RPC** : le 401 de
      la couche bearer du SDK porte un corps OAuth (RFC 6750, `error` en chaîne,
      `error_description`), qui affichait « Erreur JSON-RPC. » et passait
      `applicative` à tort. Il donne désormais « Authentification refusée
      (HTTP 401) : description du serveur » (`mcpHttpFailureMessage`, idem 403), non
      applicatif : un jeton refusé en cours de conversation bascule la pastille.
    - **Changement d'ère en cours de vie** : rien d'automatique. Une
      requête moderne vers un serveur redescendu en 1.x reçoit 400 « Missing
      session ID », affiché comme erreur ; la reconnexion (glyphe, retour de
      focus, point 18) refait la sonde. Un rejeu calqué sur `staleSession`
      manquerait de signal propre : ce 400 ne dit pas « je suis legacy ».
    - **Visibilité** : la révision parlée est dans l'infobulle de la pill
      de carte (`mcpStatusPill` rend `tip`, serveur connecté seulement), pour le
      diagnostic. Pas de `help.md` : aucune capacité nouvelle pour
      l'utilisateur.
    - **Ignoré pour l'instant** : `capabilities` du DiscoverResult hors
      `extensions` (lue pour les skills, point 21),
      `_meta["io.modelcontextprotocol/serverInfo"]` (la clé
      apparaît aussi dans le `_meta` de `tools/list` et `tools/call`, que
      `unauthorizedUpstreamsFromList` et `webMetaFromResult` ignorent puisqu'ils
      ne lisent que leur propre clé), et `ttlMs`/`cacheScope`. `resultType: "input_required"` est traité depuis le
      lot AY (point 26).
    - **Tests** : les purs en QuickJS (test-tools.js, une ligne de verdict par
      cas) ; le chemin async ne l'est pas (point 3). Vérifié sur le fil contre
      le proxy migré (branche moderne, AUTHORIZATION_REQUIRED entre deux proxys)
      et contre un serveur SDK 1.28.1 (repli sur 400, port fermé, `staleSession`
      par redémarrage). Le repli sur `TypeError` de CORS ne se voit que dans un
      navigateur.

21. **Skills servies par le serveur (extension `io.modelcontextprotocol/skills`).**
    Un serveur peut servir des skills (format Agent Skills, une ressource MCP par
    fichier, `skill://…`) et en exiger une avant l'appel de ses outils. Le
    transport est l'extension standard (spec : `specification/stable/skills.mdx`
    du dépôt `modelcontextprotocol/ext-skills`) ; l'**obligation** est un ajout
    privé de miaou-mcp-servers (`_meta["miaou/requiresSkill"]` par outil, contrat
    dans son `docs/miaou-contract.md`). Les purs vivent dans `mcp-skills.js`
    (intégrité, catalogue, approbations, lecture), le réseau ici, la lecture et
    la garde dans `tools.js` (cf. `docs/tools.md`, `docs/skills.md`).
    - **Déclaration** : présence de la CLÉ dans
      `capabilities.extensions` du DiscoverResult (`mcpDeclaresSkillsExtension`) —
      la valeur publiée est un objet vide, mesuré. Ère moderne seulement : un
      `initialize` legacy ne publie jamais `extensions`, même s'il annonce
      `resources`. État `_remoteStatus[name].skillsDeclared`.
    - **Catalogue** : `skills/list` à la connexion (`listMcpSkills`, curseur
      suivi au plus `MCP_SKILLS_LIST_MAX_PAGES` fois), entrées validées et
      normalisées par `normalizeMcpSkillEntry` (URI, dernier segment = `name`,
      manifeste complet, bornes de la spec 512 fichiers / 16 Mio), rangées dans
      `_remoteStatus[name].skillCatalogue`. **Métadonnées seulement** : aucun
      contenu n'est lu à la connexion (la spec l'interdit). Une entrée invalide
      reste au catalogue avec son `problem`, pour que la fiche dise pourquoi.
      Un échec de `skills/list` rend `null` et ne fait **jamais** échouer la
      connexion : les outils sont servis, la garde reste ouverte.
    - **`_meta` des outils** : `requiresSkill` (URI relative au serveur) est
      gardé sur l'entrée de `_remoteTools` ; le reste est toujours jeté. L'outil
      de **repli** de lecture (marque `_meta["miaou/skillsFallback"]`, jamais son
      nom) est retiré de `_remoteTools` à la connexion (`shouldHideMcpTool`),
      donc aussi du drawer des outils — **seulement** si l'extension est
      déclarée : sans elle (legacy), il est le seul chemin de lecture et reste.
      Mesuré sur le proxy avec bench : 709 caractères de définitions en moins.
    - **Lecture réseau** : `fetchMcpSkillEntry` (`skills/get`, entrée FRAÎCHE,
      jamais gardée entre deux lectures — c'est l'approbation, liée au
      manifeste, qui tient lieu d'« entrée détenue » de la spec) et
      `readVerifiedMcpSkillFile` (`resources/read`, liste blanche du manifeste,
      taille puis SHA-256, frontmatter du SKILL.md). Ni l'une ni l'autre
      n'approuve rien : la lecture par le modèle exige l'approbation, le lecteur
      de la fiche (geste de l'utilisateur) non. Forme mesurée : `skills/get`
      enveloppe l'entrée sous `skill`, `skills/list` la donne nue
      (`mcpSkillEntryFromResult` accepte les deux).
    - **Identité** : (libellé de carte, URI), jamais l'URI seule ni le `name`,
      ni `serverInfo.name`. `mcpSkillCatalogues()` rend les catalogues clefés
      par carte, pour la résolution d'une lecture et la garde.
    - **Upstreams stdio et http du proxy** : le proxy les aborde en legacy et
      ne relaie pas leurs skills ; rien à faire côté MIAOU.
    - **Vérifié** : `verify-mcp-skills.mjs` (modèle stubé, proxy réel avec
      bench), rouge contre le code d'avant.

22. **Mise à jour à la demande du proxy (extension `miaou/self-update`).**
    Extension privée de miaou-mcp-servers, publiée seulement si le proxy a
    `self_update` à `true` ; contrat dans son `docs/miaou-contract.md`
    (« Mise à jour du proxy »), qui fait foi. Tout le côté MIAOU vit dans
    `mcp-update.js` : purs, lecture de l'état, surfaces et déclenchement.
    - **Déclaration** : même lecture que les skills (`mcpDeclaresUpdateExtension`,
      présence de la clé, ère moderne seulement). État
      `_remoteStatus[name].updateDeclared`, effacé avec la carte.
    - **Lecture de l'état** : `miaou/update/status` (`readProxyUpdateStatus`),
      réponse ENVELOPPÉE `{ status: {…} }`, normalisée à la frontière par
      `normalizeProxyUpdateStatus` (snake_case → camelCase ; forme inattendue =
      `null`, rien à signaler ; état inconnu gardé tel quel, sans mise à jour ;
      mise à jour sans sha complet retirée). Rangée dans `_proxyUpdates[name]`,
      en mémoire seulement, avec un numéro de lecture : une réponse plus
      ancienne arrivée après une plus récente est jetée. **Chaque connexion
      réussie relit l'état** (`onProxyUpdateServerConnected`, sans attente) :
      c'est ce qui retire, dans un onglet voisin, la proposition d'une mise à
      jour déjà faite ailleurs — le proxy a redémarré, l'onglet s'est
      reconnecté. Aucun type de message multi-onglets.
    - **Purs** (testés, `tests/test-mcp-update.js`) : `proxyUpdateAvailable`
      (`behind` ou `dirty` avec une mise à jour) contre `proxyUpdateApplicable`
      (`behind`, supervisé, aucune application en cours) ;
      `proxyUpdateKindLabel` (le libellé suit le genre : « serveurs MCP » serait faux quand seul MIAOU change) ;
      `isServedByProxy` (LE prédicat « MIAOU est servi par ce proxy » : page
      servie ET `served_build` égal à `BUILD_ID`, jamais une comparaison
      d'origines) ; `proxyUpdateAfterApply` ; `proxyRestartLanded` (repli
      du retour, cf. point 24) ;
      `proxyUpdateFailureText` (code `UPDATE_*` testé par égalité, message du
      proxy gardé).
    - **Cadence** : le proxy sonde son dépôt toutes les 5 min et met le
      résultat en cache, donc lire `status` ne coûte qu'un aller-retour local.
      MIAOU lit à chaque connexion, sur un minuteur de la même période
      (`startProxyUpdatePolling`, une lecture sautée tant que la page est
      cachée) et au retour de focus ou de visibilité, au plus une fois par
      minute (`checkProxyUpdates`, `shouldReadProxyUpdates`). Les serveurs
      supprimés, désactivés ou reconnectés sans l'extension sont oubliés
      (`pruneProxyUpdates`) ; un serveur en erreur garde son entrée — un proxy
      qui redémarre n'a pas perdu sa mise à jour.
    - **Surfaces** (critère de `docs/toasts.md` : l'état sur la surface
      passive, le front en toast). La **carte du serveur** (Réglages › Serveurs
      MCP) porte l'état durable (`appendProxyUpdateSlot` à la construction de la
      carte, `syncProxyUpdateSurface` en place à chaque lecture) : texte de l'état
      (`proxyUpdateStateText`, la cause en clair puis `detail` et `remedy` du
      proxy), sujets des nouveaux commits, « Mettre à jour » si applicable,
      « Vérifier maintenant » (`refresh: true`, que le proxy borne à une sonde
      par 30 s ; relit aussi la config, point 24). Le **toast** persistant (thème `update`, clé
      `proxy-update:<nom>`) propose une mise à jour disponible, une fois par
      cible et par session (`proxyUpdateToastAction`) : fermé à la croix, il ne
      revient que si une AUTRE cible paraît. Action « Mettre à jour » si
      applicable, sinon la carte du serveur (arbre sale, proxy non
      supervisé). Seule une lecture LISIBLE qui ne propose plus rien le retire :
      un proxy injoignable ne dit pas que la mise à jour a disparu.
    - **Déclenchement** (`applyProxyUpdate`) : `apply` avec la cible AFFICHÉE,
      jamais relue juste avant (le proxy n'avance qu'à elle). Le prédicat
      « servi par ce proxy » est évalué AVANT, sur l'état affiché : l'empreinte
      publiée change dès que la mise à jour touche MIAOU. Garde locale
      (`proxyUpdateLocalBlock`) : une génération de cet onglet bloque une mise
      à jour qui redémarre le proxy — le proxy refuse lui-même tant que des
      appels d'outils sont en vol (`UPDATE_TOOLS_IN_FLIGHT`), mais une
      génération ENTRE deux appels n'en a pas, et trouverait au suivant un
      proxy en plein redémarrage. Délai propre à `apply`
      (`PROXY_UPDATE_APPLY_TIMEOUT_S`) : il enchaîne des appels git bornés côté
      proxy (réseau 30 s, merge 120 s), que le délai d'une carte couperait. Un
      refus est dit en toast d'erreur avec la cause du proxy
      (`proxyUpdateFailureText`), puis l'état est relu (`refresh`).
    - **Après `apply`** (`afterProxyUpdateApplied`, décision par
      `proxyUpdateAfterApply`). `restart: true` : la session meurt avec le
      proxy, relancé par son superviseur via `uv run`. Reconnexion bornée
      (`waitForProxyRestart` : `disconnectMcpServer` puis `connectMcpServer`
      toutes les `PROXY_RESTART_POLL_MS`, au plus `PROXY_RESTART_WAIT_MS`).
      Un proxy reconnecté n'est revenu que s'il est le NOUVEAU processus —
      l'ancien répond encore pendant ses 5 s d'arrêt en douceur. Reconnu à son
      `instance` (`miaou/lifecycle`, point 24), relue juste avant `apply`
      (`proxyInstanceBeforeRestart`) ; en repli, pour un proxy qui ne déclare
      pas cette extension, à `head` ≠ sha d'avant (`proxyRestartLanded`). Le
      plan est choisi par `proxyRestartWaitPlan`, le verdict rendu par
      `proxyRestartLandedFor`. Au-delà du délai : toast d'erreur
      persistant, avec les causes probables (dépendances encore en cours de
      téléchargement — la relance n'a aucune borne côté proxy quand uv doit
      télécharger, et MIAOU ne distingue pas « lent » d'« échoué » —, ou
      démarrage en échec après la mise à jour) et le renvoi au journal du
      superviseur, qui donne la commande de retour arrière. Puis, **si la page est servie par ce proxy ET que la mise
      à jour touche MIAOU** (genre `miaou` ou `both`) : relecture immédiate de
      `version.json`, hors throttle (`fetchNewerServedBuild`, pwa.js).
      Empreinte nouvelle et rien à perdre : rechargement automatique ; un
      brouillon, une file ou une génération (`reloadBlockReason`) : repli sur le
      toast « Recharger » de la détection de version (`announceNewVersion`),
      qui revérifie au clic (`proxyReloadDecision`, pur). Empreinte inchangée
      (seules des icônes de `miaou_dist` ont bougé) : rien à recharger. Dans
      tous les autres cas (`file://`, page servie par autre chose, genre
      `proxy`), un toast de confirmation, sans rechargement. La décision de
      recharger porte donc sur le changement de `version.json`, jamais sur le
      redémarrage : `proxy` redémarre sans recharger, `miaou` recharge sans
      redémarrer.
    - **Vérifié** : `verify-proxy-update.mjs`, contre un VRAI proxy lancé par
      `scripts/supervise.sh` depuis un clone jetable (dépôt nu comme remote,
      port 18793, `self_update` à `true`), jamais le clone de travail.
      Scénarios : page servie et genre `both` (redémarrage suivi, rechargement
      automatique), genre `miaou` avec un brouillon (ni redémarrage ni
      rechargement, repli « Recharger »), `file://` et genre `proxy`
      (confirmation sans rechargement), arbre sale (bloquée, à la main).
      Rejoué contre trois régressions injectées (prédicat « servi » toujours
      faux, repli « Recharger » ignoré, arbre sale tenu pour applicable) :
      rouge à chaque fois. Non couvert : l'ancien processus qui répondrait
      pendant son arrêt (`proxyRestartLanded`), course que le montage ne
      provoque pas ; seul le test QuickJS le garde. Le proxy reprend une
      sonde de moins de 30 s telle quelle : le script reclique « Vérifier
      maintenant » jusqu'à voir l'état publié.
23. **Secrets volatils (extension `miaou/volatile-secrets`, lot AU).** Un mot
    de passe que l'utilisateur saisit dans MIAOU et que le proxy substitue au
    marqueur `{"volatile": "<clef>"}` de la config d'un upstream `inprocess`
    avant de le construire ; le proxy ne le garde qu'en mémoire et l'oublie à
    chaque redémarrage. Contrat dans `docs/miaou-contract.md` de
    miaou-mcp-servers (« Secrets volatils »), qui fait foi. Le côté MIAOU vit
    dans `mcp-secrets.js`.
    - **Déclaration** : même lecture que la mise à jour
      (`mcpDeclaresSecretsExtension`, ère moderne seulement), état
      `_remoteStatus[name].secretsDeclared`. Le proxy ne la publie que s'il
      reste un upstream consommateur ; sans elle, les trois méthodes rendent
      `-32601`. Crochet `onProxySecretsServerConnected` appelé par
      `connectMcpServer`.
    - **Normalisation à la frontière** : `normalizeVolatileSecretsStatus`
      (`{ status: { instance, secrets } }`, sans `instance` = illisible),
      `normalizeVolatileSecretEntry` (clef illisible retirée seule ; verdict
      inconnu lu comme `indeterminate`, qui ne dit jamais « incorrect » ;
      `state` autre que `pending` lu `ready`), `normalizeVolatileSecretResult`
      pour `submit`/`forget` (`{ secret: entrée }`).
    - **Disponibilité** (`secretsAvailability`, pur) : le proxy n'accepte les
      trois méthodes, `status` compris, que d'une page qu'il sert ET dont
      l'origine est celle de la carte. MIAOU évalue le même prédicat avant
      d'appeler : `not-served` (`file://`), `other-origin` (autre page, ou
      même proxy sous un autre nom : 127.0.0.1 et localhost sont deux
      origines), `insecure` (`isSecureContext` faux : le mot de passe
      passerait en clair). Origine lue par MOTIF (`volatileSecretOrigin`,
      `new URL` étant absent du moteur des tests), ports par défaut et
      userinfo retirés. `appUrl` (origine de la carte + `/app/`) est l'adresse
      que dit la carte (`secretsUnavailableText`).
    - **État d'une clef** (`volatileSecretKeyState`) : en attente si un
      consommateur est `pending` ; phase lue sur les consommateurs en
      attente — `rejected` (seul cas « incorrect », ou « renvoyé… mais
      refusé » quand le refus vise un renvoi automatique : second argument,
      tenu par `_volatileSecretResendRefused`, effacé par une saisie, un oubli
      ou un signal d'un onglet voisin), puis `indeterminate` et
      `incomplete` (cause dite, rien à ressaisir), puis `untested` et
      `required`. Un consommateur PRÊT qui a refusé la dernière saisie est un
      remplacement refusé (l'ancienne instance sert toujours) : dit dans la
      carte (`volatileSecretConsumerText`), jamais en toast.
    - **Pilule** : troisième cause de `resolveAuthorizationPending`, second
      argument `{ <carte>: <clefs en attente> }`
      (`volatileSecretsWaitingCount`). Ordre : `error` > `secret` > `pending`
      (le mot de passe avant l'autorisation : geste le plus court, appels
      refusés tant qu'il manque). Le libellé compte des MOTS DE PASSE,
      `servers` les cartes qui les attendent ; `secret` est peint du même jaune
      que `pending`, et `resolveLogoExpression` n'en tient pas compte (une
      action à faire, pas une panne). `mcpStatusPill` (carte) annonce le même
      compte avant les services à autoriser.
    - **Garde en session et renvoi** (purs) : une entrée `sessionStorage` par
      (carte, URL normalisée de la carte, clef) — `volatileSecretSessionKey` ;
      l'URL y entre pour qu'une carte dont l'adresse change ne renvoie pas la
      valeur à un autre serveur. `volatileSecretShouldResend` : valeur gardée,
      un consommateur `pending` sans verdict, `instance` différente de celle
      qui l'a acceptée (même instance = « Oublier » fait ailleurs, respecté)
      et de celle à laquelle on l'a déjà renvoyée (un renvoi par redémarrage
      constaté). `volatileSecretAfterSubmit` : un refus oublie la valeur
      gardée si c'est elle qui a été soumise, laisse la gardée en place si
      c'en était une nouvelle (remplacement refusé) ; une acceptation sans
      aucun refus garde la valeur soumise (acceptée par un consommateur puis
      refusée par le suivant : pas gardée, un renvoi la ferait refuser de
      nouveau au prix d'un échec à l'annuaire) ; indéterminé seul : rien ne
      change. Refus de l'extension : `volatileSecretFailureText`
      (`SECRET_ORIGIN_REFUSED`, `SECRET_UNKNOWN_KEY`, `SECRET_INVALID_PARAMS`,
      par égalité).
    - **Lecture de l'état** (`readVolatileSecretsStatus`) : à chaque connexion
      d'un serveur qui déclare l'extension (`onProxySecretsServerConnected`,
      sans attente), au retour de focus ou de visibilité au plus une fois par
      minute (`checkVolatileSecrets`), et sur un minuteur de 5 min suspendu
      page cachée (`startVolatileSecretsPolling`) — c'est lui qui voit un
      redémarrage du proxy pendant que l'onglet reste au premier plan. Hors du
      cas servi, aucun appel : l'état est `unavailable` (la disponibilité),
      la pilule ne compte rien. État en mémoire par serveur, lectures
      numérotées comme celles de la mise à jour.
    - **Garde en session** : `sessionStorage`, donc PROPRE À L'ONGLET (un
      onglet voisin a sa propre copie, ou rien). Purgée des cartes supprimées
      ou dont l'URL a changé (`pruneVolatileSecrets`, à la suppression, à la
      connexion et à chaque relecture cadencée). Jamais localStorage ni
      IndexedDB.
    - **Dépôt** (`submitVolatileSecret`) : `status` relu juste avant, pour
      l'`instance` qui jugera la valeur (celle qu'on garde comme « acceptée
      par »), puis `submit`, puis `volatileSecretAfterSubmit`. **Renvoi**
      (`resendVolatileSecrets`, après chaque lecture) : `resentFor` posé AVANT
      l'envoi, une clef à la fois. **Oubli** (`forgetVolatileSecret`) : valeur
      retirée de la session d'abord (et `secrets-changed` émis aussitôt, pour
      que les voisins ne la renvoient pas), puis `forget`, puis un second
      `secrets-changed` pour que leur relecture voie l'état d'après l'oubli.
    - **Reconnexion après acceptation** : sans `notifications/tools/list_changed`,
      c'est `connectMcpServer` qui fait paraître les outils au tout premier
      démarrage (cache vide côté proxy) et les `instructions` de l'upstream.
      Différée tant qu'une génération tourne (`connectMcpServer` retire les
      outils du serveur pendant son aller-retour) et rejouée à la fin de la
      dernière (`flushVolatileSecretReconnects`, appelé par
      `unregisterGeneration`).
    - **Onglets voisins** : type `secrets-changed { server, forget?, key?,
      resendRefused? }` après chaque dépôt ou oubli — jamais la valeur ;
      `resendRefused` propage au pair le refus d'un renvoi automatique. Le récepteur retire la clef
      oubliée de SA session et relit l'état du serveur
      (`applyPeerSecretsChanged`) ; sans lui, un onglet voisin garderait
      « mot de passe requis » jusqu'à sa prochaine lecture.
    - **Surfaces** (`syncVolatileSecretSurfaces`, point de passage unique
      après tout changement) : la pilule, la carte et un toast par clef. Les
      cartes ne sont re-rendues que si l'état montré a changé (signature de
      l'état et des gestes en cours, sans l'heure de lecture) : une lecture
      cadencée qui ne change rien ne reconstruit rien. Une saisie acceptée
      (`submitVolatileSecret`) est confirmée par un toast éphémère
      `…:accepted` (`volatileSecretAcceptedNotice`, `warn` pour un succès
      partiel) ; un renvoi automatique, par son toast `…:resend` (annonce,
      puis confirmation « renvoyé et accepté » ou retrait). Une clef dont le
      renvoi est dû ou en vol (`volatileSecretResendAwaited`) n'est comptée
      ni par la pilule ni annoncée par un toast de saisie : l'attente ne
      paraît qu'après l'échec du renvoi. **Toast** : cf.
      `docs/toasts.md` (forme à contenu `body`, exception de focus après une
      soumission depuis le toast, pas d'annonce quand un renvoi est dû).
      **Carte** (`appendVolatileSecretRows`, section « Mots de passe » avant les
      skills) : une rangée par clef (état court `volatileSecretRowLabel`,
      services et leur verdict), le formulaire (« Envoyer », ou « Remplacer »
      quand la clef est en service : remplacement à chaud), « Oublier » dès
      qu'un service est en service ou qu'une valeur est gardée ; hors du cas
      servi, la phrase de `secretsUnavailableText`. **Formulaire**
      (`buildVolatileSecretForm`, partagé) : identifiant visuellement caché
      dont la valeur est la clef (`autocomplete="username"`, hors du parcours
      clavier), champ `current-password` — de quoi laisser le gestionnaire de
      mots de passe du navigateur associer et proposer d'enregistrer la
      valeur, au choix de l'utilisateur. **Frappe préservée** : la liste des
      cartes est reconstruite en entier à chaque rendu ; `renderMcpServers`
      relève la frappe des champs de mot de passe (valeur, focus, sélection)
      et la remet après (`captureVolatileSecretInputs` /
      `restoreVolatileSecretInputs`). Rien n'est gardé au-delà du rendu.
    - **Refus à l'appel d'outil** (`SECRET_REQUIRED`, `error.data = { code,
      upstream }`, sans la clef). Dans `callRemoteTool`, avant de marquer
      l'échec : `recoverVolatileSecretForCall` relit l'état (pilule, carte et
      toast suivent), renvoie la valeur gardée si un renvoi est dû, SANS
      reconnexion (l'outil existe, une génération tourne), et rend vrai si le
      consommateur nommé est désormais prêt. Alors l'appel est rejoué UNE fois
      avec les mêmes arguments du fil (inflation comprise) sur la même ligne
      d'ack (`reuseAckEntry`) : le modèle ne voit pas l'échec. Jamais depuis
      un rejeu, donc pas de boucle. Sinon : marqueurs d'ack
      (`applySecretRefusal`), bouton « Saisir le mot de passe » (cf.
      `docs/tools.md`), et un texte au modèle (`formatSecretRequiredForModel`)
      qui dit qui agit, que le moyen est déjà affiché, que le même appel
      marchera ensuite — et de ne JAMAIS demander le mot de passe dans la
      conversation, la réponse « serviable » qui l'écrirait dans l'historique,
      l'export et le contexte.
    - Tests : `tests/test-mcp-secrets.js` (purs, et câblage avec `mcpRpc` et
      `connectMcpServer` stubés, rejeu de `callRemoteTool` compris).
    - **Vérifié** : `verify-volatile-secrets.mjs`, contre un VRAI proxy de
      miaou-mcp-servers lancé sur 18765 avec une chaîne de config jetable
      (`--config config.defaults.json --config <tmp>`, serveur
      `secret_demo` activé avec une valeur propre au run, état du proxy sous
      le dossier temporaire, donc cache vide au premier démarrage), redémarré
      en visant le pid qui écoute sur le port. Scénarios : toast et pilule,
      refus (champ vidé et focalisé), panne simulée, acceptation (outils
      apparus par la reconnexion, toast retiré aussi dans un second onglet),
      frappe gardée à travers un re-rendu, redémarrage (renvoi unique, ni toast
      de saisie ni pilule à aucun moment, toast de renvoi puis « renvoyé et
      accepté »), renvoi refusé (pilule et toast « renvoyé… mais refusé » après le refus
      seulement, valeur oubliée), « Oublier », absence de la valeur (console,
      localStorage, IndexedDB, DOM, journal du proxy), `file://` et
      `localhost` contre `127.0.0.1`, et un appel d'outil par un modèle stubé
      (refus sans valeur, bouton qui ouvre la carte, texte au modèle ; puis,
      valeur acceptée et proxy redémarré, renvoi et rejeu sans trace). Rejoué
      contre neuf régressions injectées : rouge à chaque fois. Puis la
      confirmation d'une saisie acceptée : présente dans l'onglet qui a saisi,
      absente de l'onglet voisin, après un refus ou une panne, et pendant le
      renvoi qui suit un redémarrage ; rouge contre deux régressions (aucun
      toast, toast émis aussi au renvoi). Puis les toasts du renvoi et la
      pilule muette pendant celui-ci : rouge contre le code qui comptait la
      clef dès la lecture de l'état et n'annonçait rien (six contrôles). Le succès partiel (`warn`) n'est
      gardé que par les tests QuickJS : `secret_demo` n'a qu'un consommateur.
      Puis la skill que sert `secret_demo` (`secret-demo`), pendant l'attente
      : à cache plein, fiche dont le bouton ramène au champ de la carte, et
      lecture par le modèle refusée avec bouton et consigne ; valeur gardée et
      proxy redémarré, renvoi puis relecture (le premier `skills/get` refusé
      est relevé, sans quoi le renvoi aurait pu précéder la lecture) ; cache
      vidé, rangée approuvée « en attente d'un mot de passe », non estompée,
      bouton qui met le focus sur le champ, retour à l'état normal après la
      saisie. Rouge contre quatre régressions injectées (pas de relance,
      ack sans marqueurs, rangée sans rattachement, bouton de fiche qui ne
      ferme pas la fiche). Cf. `docs/skills.md`.

24. **Cycle de vie du proxy (extension `miaou/lifecycle`, lot AV).** Sa
    config a-t-elle changé depuis son démarrage, et redémarrage à la demande
    sous superviseur. Extension privée de miaou-mcp-servers, publiée par
    défaut par tout proxy qui la connaît (sa clef `lifecycle` à `false` la
    retire, méthodes et déclaration ensemble), en ère moderne seulement ; un
    proxy qui ne la déclare pas est traité comme antérieur à l'extension —
    rien d'affiché, retour attendu par `head` (point 22) ; contrat dans
    son `docs/miaou-contract.md` (« Cycle de vie du proxy »), qui fait foi.
    Côté MIAOU, elle vit dans `mcp-update.js`, avec la mise à jour (point 22) :
    même surface, même cadence, même attente de retour.
    - **Déclaration** : `mcpDeclaresLifecycleExtension` (même lecture que les
      deux autres extensions privées, `_mcpDeclaresExtension`), état
      `_remoteStatus[name].lifecycleDeclared`, crochet
      `onProxyLifecycleServerConnected` appelé par `connectMcpServer`.
    - **Lecture** (`readProxyLifecycleStatus`) : `miaou/lifecycle/status`
      sans paramètre, réponse enveloppée. Le proxy relit sa config à CHAQUE
      appel : « vérifier » = relire, il n'y a ni sonde ni `refresh`.
      Normalisée par `normalizeLifecycleStatus` : sans `instance`, illisible
      (c'est d'elle que dépend le retour) ; `config` absente tolérée (état
      nul) ; état inconnu gardé tel quel ; `changedTotal` jamais inférieur à
      la liste. Le SDK du proxy ajoute `_meta` et `resultType` à tout
      résultat : on lit des champs, jamais l'objet entier. Rangée dans
      `_proxyLifecycle[name]`, lectures numérotées comme celles de la mise à
      jour ; une lecture en échec garde sa cause (`error`, `status` nul).
    - **Cadence** : celle de la mise à jour, partagée (`checkProxyUpdates` lit
      les deux extensions) — connexion, minuteur de 5 min, retour de focus au
      plus une fois par minute. C'est ce dernier qui compte ici : la config
      s'édite ailleurs, puis on revient dans MIAOU. `pruneProxyUpdates` oublie
      aussi l'état d'un serveur reconnecté sans l'extension.
    - **Identité de processus et retour** : `instance` est la même que celle
      de `miaou/secrets/status` ; une valeur différente de celle d'avant le
      geste = un autre processus (`proxyInstanceChanged`, faux sans identité
      d'avant : mieux vaut attendre en vain qu'annoncer revenu l'ancien). Elle
      reconnaît le retour du proxy après TOUT geste qui le redémarre, mise à
      jour comprise (`waitForProxyRestart(name, plan)`, plan de
      `proxyRestartWaitPlan`). L'identité d'avant est relue à l'instant du
      geste (`proxyInstanceBeforeRestart`), jamais prise dans la dernière
      lecture cadencée : un redémarrage fait ailleurs depuis la rendrait
      périmée, et l'ancien processus passerait pour le nouveau. Repli sur
      `head` quand le proxy ne déclare pas l'extension (proxy antérieur) ; un
      proxy reconnecté SANS l'extension que lisait le plan est revenu
      (l'ancien la publiait) — c'est le cas d'une mise à jour vers une
      version qui ne l'a pas (`proxyRestartLandedFor`). À condition que la
      connexion soit MODERNE : une connexion legacy ne déclare aucune
      extension par construction, et la sonde d'ère s'y replie sur une erreur
      réseau ou un statut sans corps, ce que produit un proxy en pleine
      relance — on re-sonde au tour suivant. Un retour arrière vers un proxy
      antérieur à l'ère moderne finit donc en « pas revenu », coût assumé.
    - **Surfaces** (même critère que la mise à jour : l'état sur la surface
      passive, le front en toast). Sur la même **carte du serveur**, sous l'état
      de la mise à jour, la ligne de config
      (`proxyLifecycleStateText` : inchangée depuis le démarrage <heure>,
      modifiée : <chemins> et le reste compté, invalide : <cause>, état
      inconnu brut ; « redémarrage à faire à la main » sans superviseur ; et,
      quand une mise à jour qui redémarre est proposée, qu'elle prendra aussi
      la config). Bouton « Redémarrer » TOUJOURS présent sous superviseur,
      config modifiée ou non (le redémarrage volontaire est un geste en soi) ;
      « Vérifier maintenant » relit les deux extensions. Le bloc est remplacé
      en place (`fillProxyUpdateSlot`) : une lecture cadencée ne reconstruit
      pas les cartes.
      **Toast** persistant (clé `proxy-lifecycle:<nom>`, thème `update`) :
      `changed` → « Configuration du proxy MCP modifiée », action
      « Redémarrer » (ou vers la carte du serveur sans superviseur) ;
      `invalid` → erreur, sans action, cause gardée. Une fois par modification
      (`proxyLifecycleToastAction`). **Écart au plan, assumé** : le proxy ne
      publie pas l'empreinte de sa config, seulement les chemins ; la
      signature (`proxyLifecycleSignature`) reprend `instance`, état, chemins,
      compte et cause d'`invalid`. Une seconde édition des MÊMES chemins, après
      fermeture du toast, ne le fait donc pas revenir (la ligne de la carte,
      elle, reste juste). Une lecture en échec ne retire rien ; une config
      revenue à l'identique ou un redémarrage déjà en cours retirent le toast.
    - **Redémarrage** (`restartProxy`). Garde locale d'abord
      (`proxyRestartLocalBlock` : une génération de cet onglet bloque, sans
      forçage — l'arrêter suffit). Puis l'**avertissement de coupure** :
      `proxyLifecycleCutPaths` retient `port`, `host`, `auth`, et `miaou_dist`
      si la page est servie par ce proxy (`proxyMaybeServesPage` : le
      prédicat d'AT quand `miaou/update/status` donne l'empreinte servie,
      sinon « peut-être » dès que la page est servie — l'avertissement peut
      être de trop, jamais manquer, d'autant qu'un chemin surchargé par une
      option de ligne de commande reste listé). `proxyRestartWarningText` dit
      quoi faire (l'URL ou le jeton de la carte), en toast
      `proxy-restart:<nom>:confirm` dont l'action « Redémarrer quand même »
      relance le geste confirmé. Puis `restart`. Refus
      `RESTART_TOOLS_IN_FLIGHT` : confirmation dans le même toast avec le
      nombre LU DANS LE REFUS (`proxyRestartInFlight`, `data.count`, tous
      clients confondus — jamais un compte local), action « Couper et
      redémarrer » → `force: true`. Tout autre refus :
      `proxyRestartFailureText` (codes par égalité, message du proxy gardé),
      en toast `…:result`, puis l'état est relu. Accepté : attente par
      `instance` — celle que rend `restart`, du processus qui s'arrête
      (`proxyRestartAcceptedInstance`) — avec la boucle partagée
      (`waitForProxyRestart`) ; échec au bout du délai :
      `proxyRestartTimeoutText` (la carte d'abord si des chemins de coupure
      ont changé, sinon un démarrage en échec, que dit le journal du
      superviseur). Geste en cours : `_proxyUpdateBusy[name] = 'reboot'`,
      texte propre (« Redémarrage du proxy en cours… »), et il suspend les
      propositions des DEUX extensions comme `apply` (`proxyBusyHoldsOffers`).
      Après le retour : rien à recharger (la détection de version de
      `docs/pwa.md` couvre un `miaou_dist` changé), secrets volatils renvoyés
      par l'onglet qui les garde (point 23), état de la mise à jour relu.
      Aucun type de message multi-onglets : les autres onglets perdent leur
      session, se reconnectent par la reprise et relisent les deux états à la
      connexion. Une sortie déjà demandée ailleurs rend la même acceptation ;
      `apply` est alors refusé en `UPDATE_RESTARTING`, que
      `proxyUpdateFailureText` dit déjà (`UPDATE_*`).
    - **Santé pendant l'attente** : `waitForProxyRestart` reconnecte la carte
      en boucle, et chaque échec la passe en erreur — sans garde, un toast
      « ne répond plus » puis un « rétabli » doublaient le récit du workflow.
      Tant que `_proxyUpdateBusy[name]` attend un retour (`'restart'` d'une
      mise à jour, `'reboot'` d'un redémarrage : `proxyBusyAwaitsRestart`),
      `syncHealthToasts` tient le serveur hors des fronts (`hold` de
      `healthFronts`, cf. `docs/toasts.md`). La fin du geste passe par
      `releaseProxyBusy`, qui enregistre l'état atteint SANS front (`absorb`) :
      sans elle, la synchro suivante verrait `ok → error` sur un proxy pas
      revenu, et doublerait le toast « pas revenu » — qui porte pour cette
      raison l'action « Serveurs MCP » du toast de santé qu'il remplace. Un
      toast d'erreur antérieur au geste est retiré si le proxy est revenu.
      La pastille de topbar suit la même règle : `resolveAuthorizationPending`
      ne compte pas l'erreur d'un serveur de `proxyRestartAwaitedNames()`
      (troisième argument, passé par `currentAuthorizationPending`, lecture
      unique de la pastille, du chat soucieux et du clic), et
      `releaseProxyBusy` la resynchronise : rouge seulement si le proxy n'est
      pas revenu. La carte, elle, montre toujours l'état brut.
      Portée : CET onglet. Les autres, qui n'ont pas de toast de workflow,
      gardent leurs fronts génériques — seule information qu'ils aient ; pas
      de relais multi-onglets (décidé).
    - Tests : `tests/test-mcp-update.js` (purs, et lecture avec `mcpRpc`
      stubé). La boucle `waitForProxyRestart` n'y tourne pas (`setTimeout`
      inerte dans le harnais) : seul son verdict pur l'est.
    - **Vérifié** : `verify-proxy-update.mjs`, phases E à J, sur le même
      proxy de test que le point 22, en éditant le `config.json` de son clone
      jetable : commentaire seul modifié (inchangée), boutons de la carte,
      toast une fois par modification (fermé, il ne revient pas ;
      une autre modification le ramène), port changé (avertissement, rien
      demandé au proxy sans confirmation), JSON tronqué (toast d'erreur avec
      la cause, `RESTART_CONFIG_INVALID`, proxy en marche), appel `sleep` du
      bench en vol (compte du refus, « Couper et redémarrer », appel coupé,
      autre `instance`, config relue inchangée), redémarrage sans
      modification, puis (K) port changé et confirmé : attente au bout du
      délai réel, toast « pas revenu » avec « Serveurs MCP ». En C, I, J et K,
      aucun toast de santé `mcp:<nom>` ni pastille rouge pour ce serveur (relevée
      à chaque mutation ; en K, rouge une fois l'attente finie), sous une
      synchro de santé et de pastille forcée toutes les 300 ms (sans elle, une attente sans autre activité n'en fait aucune,
      code corrigé ou non). Prémisse — la carte est bien passée en erreur
      pendant l'attente — assertée en I et K seulement : en C et J le proxy
      relancé répond souvent dès la première reconnexion, rien à masquer. En
      K, aussi après une synchro postérieure au geste. Les phases A et C attendent aussi par `instance`. Rejoué
      contre trois régressions injectées (avertissement de port supprimé,
      toast par modification ignoré, prédicat d'`instance` toujours faux) :
      rouge à chaque fois (le dernier dès la phase A, l'attente de la mise à
      jour ne reconnaissant jamais le retour ; I et J passent par le même
      prédicat). Montage : `duckduckgo` est déjà désactivé dans
      `config.defaults.json`, le désactiver ne change rien ; les attentes sur
      un état relu se font par une boucle côté Node, un prédicat async de
      `waitForFunction` ayant passé au vert sans que sa condition soit vraie.

25. **Sélecteur de serveurs par conversation (`mcp-select.js`).** La pilule
    « n MCP » du composer coupe une carte, ou un enfant d'agrégateur, pour une
    conversation. Les décisions qui la gouvernent :

    - **L'état est une liste de clés DÉSACTIVÉES** (`<carte>` ou
      `<carte>__<enfant>`), jamais de clés actives : tout ce qui est absent est
      actif, y compris une carte jamais vue — elle arrive cochée sans geste.
      Couper une carte coupe ses enfants par DÉDUCTION (`mcpNodeActive`), sans
      écrire leurs clés : leur état survit à la réactivation, et un enfant
      d'une carte coupée n'est pas modifiable (`mcpNodeEditable`).
    - **Un enfant est un sous-namespace d'outil**, pas un nom de serveur :
      deuxième segment de `<carte>__<enfant>__<outil>`, plus les upstreams de
      `miaou/unauthorized_upstreams` qui n'exposent encore rien
      (`mcpServerChildren`). Même prédicat que le découpage des consignes
      (point 17) ; aucun nom de proxy n'est reconnu en dur. Une skill est d'un
      enfant quand son URI commence par `skill://<enfant>/`.
    - **Une seule lecture : `mcpDisabledFor(ctx)`** — génération en vol de
      `ctx.convId` (sélection figée à `createGeneration`), sinon variable
      d'écran `currentConvMcpDisabled` pour la conversation affichée, sinon
      `conv.mcpDisabled`, sinon les défauts `miaou-mcp-disabled`
      (localStorage). Tous les filtres la lisent : `exposedTools(ctx)`, le
      refus de `callTool` (texte du serveur inconnu, aucun appel réseau), la
      validation d'`agent__spawn`, `skills__list`, `readMcpSkillForModel`, et
      dans `systemMessageParts(ctx)` les consignes
      (`buildMcpInstructionsBlock(…, disabled)`), le contexte skills et la
      doctrine skills, à qui la MÊME liste filtrée est passée. Le filtre de
      consignes calcule les sections sur les `toolNames` COMPLETS puis les
      écarte : filtrer les outils avant ferait retomber l'agrégateur en serveur
      unitaire et renvoyer le texte entier.
    - **Où s'écrit le choix** : conversation vierge (fil vide) → défauts
      globaux ; sinon `conv.mcpDisabled` par `persistConversationField`.
      `persistGeneration`/`persistCurrent` ne posent le champ que s'il est
      ABSENT (copie au premier envoi) et ne l'écrasent jamais : une génération
      qui finit ne restaure pas la sélection d'avant un geste fait pendant
      qu'elle tournait.
    - **Agents** : `createAgentGeneration` passe la sélection du parent ; le
      message système d'un agent et d'un parent réveillé est construit sur le
      `ctx` de SA génération, plus sur l'écran.
    - **Interface** : la coche montre l'état PROPRE du nœud, le compte de la
      pilule l'activité déduite (`countActiveMcp`). Le menu préfère la variable
      d'écran à la génération en vol (`mcpDisabledOnScreen`) : il montre le
      prochain envoi, pas l'échange en cours. Rafraîchi à la fin de
      `connectMcpServer`/`disconnectMcpServer` (là où les outils changent) et,
      chez les pairs, par `apply-settings` (`mcp-disabled-defaults`, relu aussi
      sur l'événement `storage`). Réglage `showMcpSelector`, vrai par défaut :
      la pilule est de toute façon masquée sans carte activée.
    - **Sélecteur masqué = sélection en sommeil** : `mcpDisabledFor` rend `[]`
      tant que `showMcpSelector` est faux, AVANT ses trois branches (génération
      en vol comprise, donc agents et parents réveillés aussi). Rien n'est
      effacé : défauts et `conv.mcpDisabled` reprennent effet au réaffichage.
      Motif : sans cette garde, des serveurs décochés avant le masquage
      restaient coupés sans aucune surface pour le montrer. Une conversation
      commencée pendant le masquage fige `[]` à son premier enregistrement,
      comme toute conversation garde la sélection de son premier message. La
      bascule invalide `_lastContextManifest` (`afterComposerSelectorToggle`, et chez les
      pairs `apply-settings`).
    - **Cache KV** : la sélection change le message système et `tools` d'une
      conversation au geste seulement — invalidation ponctuelle (piège 16).
    - Les défauts ne sont pas dans `EXPORT_KEYS` : une sauvegarde `.zip` ne les
      emporte pas.
    - **Verify** : `.claude/skills/run-miaou/verify-mcp-selector.mjs` — menu
      cliqué (ordre, retrait, enfants figés, teinte à « 0 MCP »), enregistrement
      vierge contre non vierge, corps envoyé (outils, consignes), inspecteur, et
      refus d'un appel à un outil coupé sans appel réseau, avec un outil autorisé
      pour témoin, et sélection en sommeil sous sélecteur masqué (bloc 11).
      Rejoué contre huit régressions injectées, rouge à chaque fois.

26. **Questions d'un serveur en cours d'appel (élicitation, `mcp-elicit.js`,
    lot AY).** En révision 2026-07-28, un outil qui a besoin d'une réponse de
    l'utilisateur (une approbation d'écriture du serveur `local`, une
    précision) rend un `InputRequiredResult` — `resultType: "input_required"`,
    `inputRequests` par clé, `requestState` opaque — à la place de son
    résultat. Le client répond, puis REJOUE l'appel, mêmes arguments, avec
    `inputResponses` (mêmes clés) et le `requestState` tel quel. Rien n'est en
    vol côté serveur entre deux rounds.
    - **Déclaration** : `elicitation: { form: {} }` dans les capacités client
      du seul `tools/call` (`mcpToolCallCapabilities`, passé par
      `callRemoteTool` à `mcpRequestShape`). Pas sur `resources/read` ni
      `prompts/get`, dont personne ne lirait la question. Rien pour un
      **agent** (personne ne regarde son fil) ni hors conversation : le
      serveur répond `-32021`, rendu au modèle par
      `mcpQuestionUnavailableText` (à l'agent : rien n'a été fait, le dire
      dans son compte rendu). Legacy : rien déclaré, rien traité (la question
      y serait une requête du serveur dans le flux SSE du POST). Un
      `input_required` reçu malgré tout (serveur qui ignore `-32021`, ou
      ère legacy) n'est jamais présenté : même texte
      `mcpQuestionUnavailableText`, aucune carte (relecture M1-3). L'ère jugée
      est la dernière CONNUE de l'appel : `_remoteStatus[…].era` repasse à
      `null` pendant une reconnexion qui ne garde rien (glyphe), et lue nue elle
      faisait refuser une question légitime, accord consommé (seconde
      relecture, n° 15) ; `legacy` constaté refuse toujours.
    - **Boucle** : dans `callRemoteTool`, sous UNE ligne d'ack. Au plus
      `MCP_INPUT_ROUNDS_MAX` rounds. Un rejeu refusé en `-32602` (question
      expirée après 600 s derrière le proxy, ou proxy redémarré, sa clé de
      scellement avec lui) repart SANS réponse : le serveur repose sa
      question, la carte porte une mention d'expiration ; jamais de réponse
      réappliquée d'office, ce qui est approuvé a pu changer. Au plus
      `MCP_INPUT_EXPIRED_REPLAYS_MAX` fois par appel. L'attente de l'humain
      tient entre deux requêtes : le délai par requête (point 5) ne la borne
      pas.
    - **Carte** : au bas du fil de la conversation de la génération
      (piège 28), sous le voile des questions (`syncConfirmOverlay`), repeinte
      au rebranchement de l'écran
      (`renderMcpQuestionCard`). Conversation non affichée : toast qui y mène
      et pastille `asking` (`docs/badges.md`). Amenée à l'écran à la pose, et
      « Voir la question » si on la quitte (`docs/generations.md`, « Carte de
      question amenée à l'écran »). Aucun bouton focalisé ; un
      message tapé pendant la question est une interjection mise en file
      (`docs/interjections.md`), drainée après l'appel. Un seul champ énuméré
      requis = boutons (forme d'une approbation, libellés de MIAOU pour
      `once`/`conversation`/`refuse`) ; sinon formulaire tiré du schéma
      (`normalizeElicitationForm` : chaîne énumérée ou libre, nombre,
      booléen, tableau énuméré ; tout autre champ, ou le mode URL, fait
      échouer l'appel plutôt que poser une question incomplète).
      `conversation` n'est offert que si MIAOU sait garder l'accord
      (`mcpGrantSupported`, mcp-local.js : opération git locale d'un serveur
      `local`, point 27). Stop : `abortStream`
      abandonne la question (`cancelMcpQuestions`), rien n'est renvoyé.
      Supprimer la conversation (`deleteConv`, Espace compris) l'abandonne
      aussi, puis arrête sa génération ; supprimée dans un autre onglet
      (`conv-gone`), pareil pour une génération de cet onglet (relecture M1-2 :
      génération suspendue pour toujours, toast et pastilles allumés), y
      compris sur une conversation NON affichée ici : `render-list` porte alors
      `deleted: true` et multitab.js abandonne ses questions et arrête sa
      génération (seconde relecture, n° 14).
    - **Trace** : verdict sur l'ack, champ `approval` (persisté, hors
      émission) — `once`, `conversation`, `refuse`, `declined`, `sent`,
      `stopped` — lu en queue (`refreshAckTail`), le refus en rouge doux.
    - **Hors périmètre** : la carte riche du serveur `local` (point 28) ; les
      questions ne sont posées que dans l'onglet qui génère. Le mode de la
      conversation et ses accords : point 27.
    - **Questions de MIAOU** (lot AZ) : un outil interne pose sa question dans
      la même file (`askInternalQuestion`, `source: 'internal'`, `asker:
      'MIAOU'`), avec une vue toute faite (`view`, forme de
      `buildQuestionCardParts`, qui sert aussi la carte riche de `local`) et
      une réponse libre facultative (`freeText`, brouillon sur `q.draft`).
      Bandeau « MIAOU » au lieu de « serveur MCP · … », pas de « Refuser »
      ajouté. `canAskUser` (source unique, que `mcpToolCallCapabilities` lit
      aussi) refuse hors conversation et pour un agent. Premier client :
      `ask_confirmation` (`docs/tools.md`, « Question à l'utilisateur dans le
      tour »).
    - **Vérifié** : `verify-mcp-elicit.mjs`, contre un VRAI proxy lancé par le
      script avec le serveur `local` sur un dépôt jetable, MIAOU sous `/app/`,
      modèle stubé (garde de skill MCP levée en page). Chaque mécanisme rejoué
      sans lui : capacité, abandon au Stop, rejeu après expiration, toast,
      état `asking`, verdict transmis, voile — tous rouges.
27. **Mode de la conversation pour les serveurs `local` (`mcp-local.js`, lot
    AY).** Le serveur `local` d'un proxy de miaou-mcp-servers écrit fichiers
    et dépôts git sous le MODE que MIAOU pose sur chaque `tools/call`, dans
    `_meta["miaou/local"] = { mode, conversation, grants, network }` (point 30
    pour `network` et les accords de commande)
    (contrat : miaou-mcp-servers, `docs/miaou-contract.md`, « Serveurs
    `local` »). Le serveur applique le plus restrictif du mode, du plafond de
    chaque racine touchée et de sa config (`dangerous_modes`).
    - **Découverte** : extension `miaou/local` du `DiscoverResult` (moderne
      seulement), `localDeclared` sur `_remoteStatus`, puis
      `miaou/local/status` lu à la connexion et à chaque ouverture du menu
      (`readLocalStatus`, `_localStatus` par carte). Un outil reçoit le
      `_meta` si son préfixe d'upstream est une clef du dernier statut LISIBLE
      (`_localCardStatusForMeta`, champ `last` : gardé à travers un échec de
      lecture et sans exiger une carte `ok` — relecture A2 : le serveur refuse
      un appel `local` sans `_meta`, et un proxy qui redémarre faisait passer
      « Lecture seule » à « Demander ») ; une carte connectée qui ne déclare
      plus l'extension n'en a plus. La pilule et « défaire » gardent, eux, la
      carte `ok` et le statut frais (`localServesTool`, `_localCardStatus`).
    - **Appairage** (relecture A1) : le proxy ne sert ses outils `local`,
      `miaou/local/*` et son redémarrage qu'à un MIAOU appairé. Refus
      `LOCAL_PAIRING_REQUIRED` (lecture du statut, ou appel d'outil :
      `noteLocalPairingRequired` depuis `callRemoteTool`) → toast persistant à
      formulaire (`syncLocalPairingToasts`, `buildLocalPairForm`) : le code
      que le terminal du proxy affiche, échangé par `miaou/local/pair`
      (`pairLocalServer`) contre une clef gardée par URL de carte
      (`miaou-mcp-local-keys`, storage.js, HORS export ; purgée quand plus
      aucune carte ne désigne son URL, `pruneLocalPairingKeys` — seconde
      relecture, n° 24) et posée en
      `Miaou-Local-Key` sur chaque requête vers cette URL (`mcpRpcAttempt`).
      L'appel refusé n'est pas rejoué. `status` est sous garde d'origine : il n'est
      demandé que depuis MIAOU servi par le même proxy (`localStatusReachable`,
      prédicat des secrets volatils) ; en `file://` ou d'une autre origine,
      ni appel (le refus serait un 400 au journal), ni pilule, ni `_meta`.
    - **État** : champs de conversation `localMode`, `localGrants` et
      `localNetwork` (point 30), absents = « Demander », sans accord, réseau
      coupé (`localStateOfConv`, normalisés : un mode
      illisible ne libère jamais plus que `ask`). Variable d'écran
      `currentConvLocal` (main.js), posée à l'ouverture, seule à exister
      avant le premier envoi, recopiée par `ensureConversation`. Point
      d'écriture unique `setLocalState` (écran + `persistConversationField`).
      Aucune mémoire d'une conversation à l'autre, ni par Espace.
    - **Lecture** : `localStateFor(ctx)`, relue à CHAQUE round de
      `callRemoteTool` (`localCallMetaFor`) et jamais figée par la génération,
      à l'inverse de la sélection MCP (point 25) : « Revenir à Demander » doit
      freiner un modèle lancé dès l'appel suivant. Un agent suit le mode et
      les accords de sa racine (`localOwnerConvId`) ; `conversation` reste
      son propre id. Son élicitation n'étant pas déclarée (point 26), ce que
      son mode ne libère pas lui est refusé.
    - **Accords** : réponse `conversation` à une question (`noteLocalGrant`,
      avant le rejeu, qui le porte déjà) : opérations git locales
      (`LOCAL_GRANT_LABELS` ; jamais push ni clone) et commandes exactes
      (point 30), seul ce que `localGrantFor` sait tirer de l'opération et de la
      carte. Retirés depuis le menu, par leur clé (`localGrantKey`, en JSON :
      relecture M2-3, `cwd` et commande concaténés par `\n` faisaient se
      confondre deux accords, et le réseau ouvert de l'un passait à l'autre).
    - **Surfaces** : pilule `#composer-local` (présente si un serveur `local`
      est actif dans la sélection MCP de la conversation affichée ;
      `syncLocalModeUI`, appelée par `syncMcpSelectorUI` ; une carte `ok` qui
      se reconnecte — revérification au retour sur l'onglet — reste servie
      pendant le handshake, cf. point 18), neutre pour
      `ask`/`read-only`, accent sinon, rouge `--err` à gyrophare pour
      `unrestricted`. Libellé : mode, globe « réseau » si le réseau des
      commandes est ouvert, nombre d'accords, séparés par des puces
      `.local-sep` de même style ; quand le nom du modèle manque de place
      (palier 1 de `fitComposerRow`, ui.js), globe seul et double coche suivie
      du nombre, le `textContent` restant celui de la forme longue. Les deux
      paliers de la rangée (MCP en nombre seul, puis raisonnement et
      compteur abrégés) et la place du modèle :
      `.claude/skills/run-miaou/verify-composer-pill-row.mjs`, rouge sur le
      code d'avant et sans l'observation des pilules voisines. Menu : modes (grisés avec leur raison au-dessus de tous
      les plafonds ou interdits par la config, `localModeLock`), racines
      (plafond effectif `max_mode`, « ramenée à » quand le mode le dépasse,
      état git), accords. Panneau en deux colonnes de 340 px (lot AY, après
      E13) : à gauche les modes (bibliothèque puis ordinateur, AZ-2), à
      droite le réseau en tête et hors défilement (`.local-col-top`, à côté
      des commandes qu'il gouverne, la gauche étant devenue la plus haute),
      puis ce qu'on consulte ou retire (commandes, racines, accords) ; la
      colonne des modes fixe la hauteur, le reste de la droite défile
      (`.local-col-scroll` en absolu dans `.local-col-fill`) ; une
      colonne sous 760 px de large. Centré sur le cadre `.input-wrap` et borné
      à la fenêtre, hauteur bornée à l'espace au-dessus de la pilule
      (`placeComposerLocalMenu`, `localMenuLeft`, recalculé au
      redimensionnement). Racines et accords pliés au-delà de
      `LOCAL_FOLD_AT` (`localFoldList` : les deux premiers, « N autres · tout
      voir », « replier ») ; total dans le titre dès trois ; chaque ouverture
      repart pliée, un re-rendu garde l'état. Clavier (seul menu du
      compositeur à en avoir, avec celui des modèles) : ouvert par Entrée ou
      Espace (`detail` nul), le focus va au mode choisi ; modes en groupe radio
      (un arrêt, ↑/↓ entre les modes proposés, Entrée/Espace choisit) ; Tab
      parcourt réseau, « tout voir », « retirer » ; Échap ferme et rend le
      focus à la pilule ; un focus qui sort ferme le panneau. Actions à la
      souris sur `mousedown` (le champ garde le focus), au clavier par
      `_localAct` ; focus et défilement survivent au re-rendu (clé
      `data-kb`, sinon l'élément de même rang). La pilule, resynchronisée à
      chaque ouverture (statut relu) sous le pointeur, n'est réécrite (contenu,
      `setTip`) que si elle change : sinon son infobulle, masquée par le clic,
      revenait sans délai par-dessus le panneau (défaut antérieur au panneau,
      visible depuis qu'il est centré). Vérifié par
      `verify-mcp-local-panel.mjs` (statut stubé, sans proxy : géométrie à
      1400 et 740 px, pliage par vrais clics, clavier, infobulle), rejoué contre
      sept régressions injectées (pas de pliage, aligné sur la pilule, colonne
      droite qui pousse la hauteur, focus non rendu, `setTip` ou contenu
      réécrits à chaque synchronisation, clavier inopérant) : toutes rouges. « Tout accepter » passe par une modale native
      (`#local-danger-dialog`, focus sur « Annuler », Escape = « Annuler » ;
      ses touches ne remontent pas aux raccourcis globaux, comme pour la
      modale de silence) ; tant qu'il est actif,
      bandeau `#local-danger-bar` au-dessus du champ, avec retour à
      « Demander ». Il nomme les racines par leur nom court
      (`localShortRoots` : dernier dossier, remonté pour les homonymes,
      chemin entier s'il n'a qu'un ou deux dossiers, `/` et `\` séparateurs),
      chemin entier en infobulle ; au-delà de trois, les deux premières puis
      « et N autres », chemins cachés en infobulle. La modale garde les
      chemins entiers.
    - **Marque « tout accepté »** : champ d'ack `allAccepted` (persisté, hors
      émission, exports compris) posé quand le résultat d'écriture rend le
      mode EFFECTIF `unrestricted` (`_meta["miaou/local"].mode` du serveur)
      sans question posée (`localRanUnrestricted`), pour un outil servi par
      un serveur `local` seulement (`localServesTool`, relecture M2-4). Jamais
      d'après le mode envoyé : un plafond de racine a pu l'abaisser.
    - **Vérifié** : `verify-mcp-local-mode.mjs`, vrai proxy lancé par le script,
      deux racines jetables (dépôt plafonné à « Tout accepter », dossier à
      « Fichiers libres »), MIAOU sous `/app/`, modèle stubé. Rejoué contre
      six régressions injectées (aucun `_meta`, marque sur le mode envoyé,
      accord non gardé, mode d'une conversation vierge perdu, agent sans sa
      racine, pilule non resynchronisée) : toutes rouges.
28. **Carte d'approbation du serveur `local` (`mcp-local-card.js`, lot
    AY-2c).** Le proxy joint à l'`InputRequiredResult` les données de chaque
    question sous `_meta["miaou/local"].questions.<clé>` ; `answerMcpInputRequests`
    les lit (`localQuestionCardOf`, outil servi par un `local` seulement) avec le
    mode de la conversation de ce round, et `buildMcpQuestionCard` rend la carte
    riche à la place du `message` : titre par opération, mode EFFECTIF au chip,
    chemin absolu tel que le serveur l'envoie, diff replié à
    `LOCAL_CARD_DIFF_LINES` (14) lignes et sa coupe serveur en mention — lignes
    rendues par `buildDiffRowEls`, comme les blocs ```` ```diff ```` du fil :
    numéros, en-têtes fondus, ligne de fichier omise quand il est seul
    (`docs/rendering.md`, « Diff lisible ») ; après exécution, l'inspecteur
    d'appel montre le diff d'une écriture de fichier (champ d'ack `localDiff`,
    `localDiffOf`, persisté, hors émission) et le résultat d'un `git_diff`
    (`localGitDiff`) dans le même rendu —, fichiers,
    commits, avertissements au ton « warning » (dossiers créés, hooks, historique
    complet, modifications perdues, racine plafonnée quand le mode effectif est
    sous celui de la conversation), « Détail technique » replié (empreintes,
    « arbre indexé » d'un commit — `tree`, le `write-tree` de la question, que
    le serveur compare à l'exécution (seconde relecture, n° 7) —, commande,
    hooks ; chevron des acks), ligne « pourquoi » (jamais un conseil
    de mode qu'un plafond rendrait faux, « Toujours » expliqué seulement s'il est
    offert). Vue pure `localQuestionView`, testée en QuickJS. Sans carte (legacy,
    proxy plus ancien) : `message` tel quel et « Détail structuré non reçu ».
    Formulaire générique d'un autre serveur inchangé.
    - **Vérifié** : `verify-mcp-local-card.mjs` (vrai proxy sur 18825, deux
      racines jetables, repli par `_meta` retiré en route), rejoué contre cinq
      régressions injectées (carte non transmise, diff non replié, plafond non
      dit, repli sans mention, hooks de l'arbre non dits) : toutes rouges. Le
      scénario D0 (`git_add` : lettres A, M, D colorées comme au commit) est
      rouge contre un serveur qui envoie des chemins nus. La
      bascule de mode en pleine génération (point 27) est mesurée par le
      scénario H de `verify-mcp-local-mode.mjs`, rouge sous un mode figé par
      génération.
29. **Défaire / refaire une écriture `local` (`mcp-local-restore.js`, lot
    AY-2d).** Le `_meta["miaou/local"]` du résultat d'une écriture porte le
    jeton d'instantané (`checkpoint`) et la portée d'une restauration
    (`repositories` pour une écriture de fichier, `repository` pour une
    écriture git, `paths`) ; `callRemoteTool` en tire le champ d'ack
    `localWrite` (`localWriteOf`, persisté, hors émission). « défaire » est
    offert sur `write`, `edit`, `move`, `delete`, `git_restore` et `bash`
    seulement (`LOCAL_UNDOABLE_OPS`) : la restauration ne touche ni l'index ni
    HEAD, le libellé mentirait sur `git_add` et `git_commit`. Une commande
    hors dépôt (`repositories` vide) n'a rien d'instantané à remettre : pas de
    « défaire » ; sa ligne au modèle nomme la commande (`localWrite.command`).
    - **Geste** : confirmation EN LIGNE sous l'ack (`toggleLocalRestoreConfirm`,
      textes purs `localRestoreConfirmText`), avertissement quand un ack
      `git_commit` de même portée suit l'appel ; puis `miaou/local/restore`
      (`{server: <upstream>, checkpoint}`, garde d'origine du proxy) et champ
      d'ack `localRestore` : `{state: 'undone', at, restored, removed, undo}`,
      ou `{state: 'redone', at}` après « refaire » (jeton `undo`, sans
      confirmation). Échec (`LOCAL_RESTORE_FAILED`, injoignable) : dit dans la
      confirmation.
    - **Règle du dernier geste** (`localRestoreView`, `localStaleRestores`) :
      un bilan « défait » ne vaut que tant qu'aucun geste plus récent de portée
      recouvrante (`localScopesOverlap` : même dépôt, même chemin, ou chemin
      dans un dépôt de l'autre) n'a eu lieu — restauration, refaire, ou
      écriture du modèle (décision D4). Portée : les acks de la CONVERSATION
      seulement ; une restauration d'une autre conversation sur le même dépôt,
      ou une modification à la main, n'y sont pas vues. `settleLocalRestores`
      retire les bilans périmés aux points d'écriture du fil
      (`persistGeneration`, geste de restauration) : l'état persisté est celui
      que montrent l'écran et les exports (« Défait par l'utilisateur »).
    - **Indisponible** (`localRestoreBlockReason`, bouton grisé avec sa raison)
      pendant que la conversation génère — donc aussi pendant une question
      ouverte —, serveur non connecté ou MIAOU hors `/app/` ; absent dans le
      fil d'un agent. `syncLocalRestoreUI` repeint aux deux bouts d'une
      génération (les acks d'un tour, peints avant leur résultat, reçoivent
      alors leur « défaire ») et à la lecture de `status`.
    - **Au modèle** : une ligne par geste (`localRestoreNoteText`), en attente
      dans le champ de conversation `localRestoreNotes`, prise par la
      génération suivante (`takeLocalRestoreNotes`, `gen.localNotes`) et posée
      dans `<miaou_context>` pour toutes les requêtes de ce tour (part
      `localRestores` de `contextBlockParts`, entrée `local_restores` de
      l'inspecteur). Mode bare compris : c'est un état du disque. Une ligne
      nomme l'outil ET les chemins de l'appel : deux « défaire » du même
      outil dans le même dépôt ne se confondent pas.
    - **Vérifié** : `verify-mcp-local-restore.mjs` (vrai proxy sur 18826, un
      dépôt et un dossier jetables, une conversation en « Bac à sable »),
      rejoué contre cinq régressions injectées (bilans périmés gardés au
      record, `localWrite` non persisté, lignes non transmises, garde de
      génération retirée, avertissement de commit absent) : toutes rouges.

30. **Commandes confinées et accès réseau (`bash` du serveur `local`, lots
    AY-3b et AY-3c).** Côté serveur : outil `bash` confiné par Seatbelt (macOS)
    ou Landlock (Linux), famille `shell` coupée par défaut ; sous Windows, sans
    bac à sable depuis AY-4 (point 31). Forme validée par la maquette d'AY-3.
    - **Statut** : `normalizeLocalStatus` lit `families.shell` (`shell`) et
      `sandbox` (`available`, `kind`, `reportsDenials`, `reason`,
      `unrestrictedWide` ; absent = indisponible) et `shell_off` (`shellOff` :
      cause d'une famille DEMANDÉE puis désactivée — bac à sable absent ou
      bash introuvable —, absent sinon). `localShellEntries` : les serveurs
      actifs à commandes. La section « Commandes » du menu (`localSandboxOf`)
      parle du bac à sable d'un serveur à commandes, ou de l'indisponibilité
      d'un serveur qui publie `shellOff`, et se tait sinon : jamais sur le seul
      `sandbox`, publié que la famille soit demandée ou non (un Windows sans
      commandes demandées ne dit rien ; arbitrage du 2026-12-13, la maquette
      ne distinguait pas).
    - **Carte** : `operation: "bash"` dans `localQuestionView` — commande en
      entier (`cmd`, chasse fixe sans ligatures), dossier, bac à sable et réseau
      (« réseau ouvert » en ambre), écriture permise, `warnings` en liste
      neutre « À savoir (indicatif, ne décide rien) » (consultatifs : ni
      encadré « warning » ni rouge), portée de « défaire » tirée de
      `checkpoint_scope` (vide : « Défaire impossible »), « Détail technique
      (commande) ». La ligne sous « Toujours » dit la commande EXACTE dans ce
      dossier, et le réseau quand la carte le dit ouvert.
    - **Accord par préfixe (E13)** : forme « bloc + élargir… » de la maquette
      d'AY-3 (scénarios 20-22). Quand la carte porte `words` et `min_prefix`
      (publiés par le serveur, jamais recalculés : MIAOU ne découpe pas la
      commande) et qu'une coupe reste avant le dernier mot (`localCardPrefix`),
      un lien « élargir… » termine la ligne de « Toujours » (`wireLocalPrefix`).
      Il remplace le bloc par les mots en boutons : allumés = dans l'accord,
      grisés avant `min_prefix` (lanceur générique, option (a) d'E13, l'aide
      dit pourquoi), le dernier = l'accord exact, qui reste le défaut. La ligne
      dit la portée (`localPrefixWhy`), l'encadré ambre « Portée de l'accord »
      (mots en boutons, ligne « Toujours » et aide passés par `localVisible`,
      comme le bloc qu'ils remplacent : un U+202E y renversait la portée lue ;
      `words` part intact au serveur — seconde relecture, n° 2),
      s'ajoute pour un préfixe (`localPrefixHints` : arguments libres,
      développements `~`, `{a,b}`, globs). « revenir à la commande exacte »
      replie et remet l'exact. Pas de lien sur une commande composée (le
      serveur n'y publie pas de mots). La coupe vit dans `q.grant.cut`, objet
      partagé avec `answerMcpInputRequests`, remise à l'exact à chaque rendu
      de la carte (une carte redessinée ne garde pas un préfixe invisible).
    - **Accord de commande** : `{tool: 'bash', command, cwd}` recopiés de la
      carte (`localGrantFor`), plus `network: 'open'` quand la carte disait
      `sandbox.network: "open"` ; donné ainsi il vaut aussi réseau coupé, donné
      réseau coupé le serveur repose la question réseau ouvert. Deux accords
      de la même commande au même dossier n'en font qu'un, ouvert s'il l'était
      dans l'un (`normalizeLocalGrants`). Par préfixe (E13) : `{tool: 'bash',
      prefix: [mots], cwd}`, mots recopiés de `words` (`localGrantFor` avec la
      coupe, préfixe seulement entre `min_prefix` et l'avant-dernier mot) ;
      jamais `command` ET `prefix` ; clé distincte de celle d'une commande de
      même texte. Pilule : « Commande « … » dans <dossier> », ou marque
      « préfixe » et « Commandes commençant par « … » dans <dossier> » (mots
      cités par `localWordsText`, un mot à blanc ou guillemet entre
      apostrophes), coupés à `LOCAL_GRANT_COMMAND_MAX`, libellé entier au
      survol ; globe pour un accord réseau ouvert. `answerMcpInputRequests`
      rend la carte de la question répondue « Toujours » (`grantCard`) et la
      coupe (`grantCut`) à `noteLocalGrant`.
    - **Réseau** : champ de conversation `localNetwork` (vrai strict), écrit
      par `setLocalState` comme le mode, recopié par `ensureConversation` ;
      `network: "open"` posé dans le `_meta` quand il est vrai, tel quel (le
      serveur l'ignore en `read-only` et sous `dangerous_modes: false`). Réseau
      EFFECTIF pour l'affichage : `localNetworkEffective` (« Tout accepter »
      l'ouvre, « Lecture seule » le coupe, `dangerous_modes: false` sur chaque
      serveur à commandes l'interdit — `localNetworkLock`). Interrupteur
      `.toggle` dans le menu, sous les modes, ambre (`--callout-warning`)
      quand il est ouvert, figé avec sa raison (`LOCAL_NETWORK_LOCK_TEXTS`) ;
      l'ouverture passe par `#local-net-dialog` (même gabarit que celle de
      « Tout accepter », ambre, focus sur « Annuler », touches retenues), la
      fermeture non. Bandeau `#local-net-bar` avec « Couper » ; sous « Tout
      accepter », seul le bandeau rouge, complété (`local-danger-bar-verbs`,
      `local-danger-bar-net`). La valeur choisie survit au passage par « Tout
      accepter » ou « Lecture seule ».
    - **Modale de « Tout accepter »** : `localDangerDialogTexts` — hooks
      « confinés comme les commandes » là où un bac à sable tourne, ligne des
      commandes réseau ouvert, et ce qu'elles écrivent (hors des racines sous
      macOS, `unrestrictedWide`). Descriptions des modes : `shellDesc` quand un
      serveur actif lance des commandes, celles d'AY-2 sinon (écart à la
      maquette, qui les changeait toujours, retenu le 2026-12-13 : sans la
      famille, elles parleraient de commandes qui n'existent pas).
    - **Ack** : champ `localShell` (`localShellOf`, persisté, hors émission) :
      `exitCode` (négatif : signal ; null : tuée à l'échéance), `network`,
      `denied` et `undone` (`{count, samples}` chacun : refus observés ; dépôt
      créé puis défait, lien retiré). Le serveur range les deux dans `blocked`,
      refus d'abord : un geste défait parmi les exemples dit que tous les refus
      sont nommés et que le reste est défait ; sans geste défait parmi eux, le
      reste compte en refus. Marques posées par
      `appendLocalShellMarks` (depuis `refreshAckTail` et à la construction de
      l'ack), juste après le libellé : « code N » (rouge doux s'il n'est pas
      nul), « signal N » pour un code négatif (`localShellExitText`, valeur
      brute du serveur dans l'infobulle), « code 0x… » au-delà de -64
      (`LOCAL_SHELL_SIGNAL_MAX` : un NTSTATUS de serveur Windows, rendu signé
      par Python, jamais un signal), « délai dépassé », « bloqué · n » et « dépôt défait · n »
      en ton « warning », dépliables sous l'ack (opération en français,
      `LOCAL_SHELL_OP_LABELS`, cible en clair, « … et n autres », note non
      exhaustive). `blocked` absent : aucune marque, jamais « 0 ». Absentes des
      exports, comme « défaire ». Le libellé reste celui de tout appel MCP
      (`mcp_call` : intention du modèle, fil d'Ariane replié), pas
      « Commande › <commande> » de la maquette — écart retenu le 2026-12-13,
      comme pour AY-2 dont les libellés « Fichier modifié › … » n'ont pas été
      appliqués non plus : la commande est dans le détail et sur la carte.
    - **Commit à hooks confinés** : la carte lit `hooks_sandboxed` — « confinés
      dans le bac à sable » au lieu de « sans confinement », et « Toujours »
      sans la réserve « tant qu'aucun hook ne s'en mêle » (le serveur traite
      alors le commit comme les autres écritures git).
    - **Vérifié** : `verify-mcp-local-shell.mjs` (vrai proxy sur 18827, famille
      `shell`, un dépôt et un dossier sans git jetables, état du serveur hors du
      clone) : carte, accord exact puis réseau ouvert, interrupteur et modale,
      verrous, bandeaux, marques d'ack sur un vrai refus Seatbelt et un dépôt
      « bare » défait, rechargement. Rejoué contre six régressions injectées
      (`network` absent du `_meta`, accord sans le réseau de la carte, carte non
      transmise à l'accord, deux bandeaux sous « Tout accepter », marques non
      posées à la réponse, réseau effectif en « Lecture seule ») : toutes
      rouges. Une infobulle visible consomme Échap (tooltips.js) : le script
      écarte le pointeur avant de tester la modale. `verify-mcp-local-card.mjs`, scénario E :
      hooks confinés, trois choix.

31. **Commandes sans bac à sable : Windows (lot AY-4b).** Côté serveur (AY-4a) :
    `bash` sous Windows sans bac à sable, chaque commande approuvée sauf en
    `unrestricted` et sous un accord « toujours », lancée en intégrité basse
    (écriture limitée aux racines, aux dossiers de travail et aux dossiers que
    Windows laisse en intégrité basse — relecture S4-10 — ; lecture et réseau
    ouverts), refusée en `read-only`. Forme validée par la maquette d'AY-4b
    (`MAQUETTE-AY4.md`, scénarios 29, 30, 31, 33).
    - **Statut** : `_localSandbox` lit en plus `fallback` (`"integrity-levels"`
      sous Windows ; ignoré quand `available` est vrai) et `labeled` (racines
      étiquetées par le serveur). `localSandboxMissing(sb)` : pas de bac à
      sable mais un `fallback`, prédicat unique de la présentation sans bac à
      sable. Ses TEXTES viennent de `localNoSandboxTexts(fallback)`
      (`LOCAL_NO_SANDBOX_TEXTS`) : ceux de Windows pour `"integrity-levels"`
      seulement ; tout autre `fallback` (proxy plus récent que MIAOU, repli
      hors Windows du lot à part F7) reçoit des textes sans promesse — pas de
      « Windows », pas d'écriture bornée aux racines, la commande « a tes
      droits, en lecture comme en écriture », ligne « Écriture » de la carte
      « aucune limite connue de MIAOU ». Décision du 2026-12-14 (écart F7) :
      les deux dépôts se mettent à jour séparément, et les textes de Windows
      sous-estimeraient le risque d'un repli sans filet d'écriture.
    - **Menu** : section « Commandes » « Pas de bac à sable (Windows) » en
      ambre, ce qui en tient lieu, et les racines étiquetées (modification
      durable de l'arbre de l'utilisateur), omises tant que `labeled` est vide.
      Descriptions des modes (`localModeDesc`) : « Lecture seule » sans
      commande, « Bac à sable » à commandes approuvées, « Tout accepter » à
      écriture limitée aux racines. Accords de commande marqués « sans bac à
      sable », avertissement F3 au survol (`grantWarn`).
    - **Réseau** : `localNetworkLock` rend `'no-sandbox'` quand AUCUN serveur à
      commandes n'a de bac à sable (avant `config` : le serveur pose `network:
      "open"` partout sous Windows) ; réseau effectif ouvert, interrupteur
      VISIBLE, coché, figé, avec sa raison (décision du 2026-12-14 : explicite
      plutôt que masqué). Ni globe dans la pilule ni bandeau ambre
      (`localNetworkFlagged`) : ils signalent un choix qu'on peut couper, et la
      section « Commandes » dit déjà le réseau ouvert. Un poste mêlant un
      serveur Windows et un serveur à bac à sable n'est pas prévu (un serveur
      `local` tourne sur la machine de l'utilisateur, décision du 2026-12-14) :
      la présentation habituelle s'y applique alors.
    - **Carte** (`localQuestionView`, `sandbox.fallback` de la carte) : ligne
      « Bac à sable » « aucun (Windows) · réseau ouvert », encadré ambre de la
      phrase de F4 (section `unboxed`, `cardSentence`, la même
      que le message texte du serveur), avertissement F3 sous la ligne de
      « Toujours » (`whyWarn`, posé par `appendLocalWhyWarn` depuis
      `mcp-elicit.js` et `wireLocalPrefix`), seulement quand « Toujours » est
      offert. « élargir… » reste offert ; l'encadré « Portée de l'accord » dit
      qu'aucun bac à sable ne s'applique et répète F3 (`localPrefixHints`).
    - **Modale de « Tout accepter »** : hooks « qui s'exécutent sans
      confinement » (jusque-là, tout serveur à commandes les disait confinés),
      commandes « écriture limitée aux racines ; lecture et réseau ouverts,
      sans question ».
    - **Vérifié** : `verify-mcp-local-windows.mjs` (vrai proxy sur 18828, une
      racine jetable). Le proxy tournant sous macOS ou Linux, le script réécrit
      en route ce qu'un serveur Windows publierait (`sandbox` du statut et de la
      carte), rien d'autre. Couvert : carte avec et sans préfixe, accord, pilule,
      interrupteur, absence de globe et de bandeau, modale. `REG=1` (réécriture
      sans `fallback`) : 13 rouges ; code d'avant le lot : 15 rouges ; cinq
      régressions injectées (avertissement absent de `mcp-elicit.js` ou perdu au
      re-rendu du préfixe, accord non marqué, bandeau sur le réseau effectif,
      hooks dits confinés) : toutes rouges.

## `mcp_docs` : un fallback offline, pas un serveur de base (lot V-4)

Le lot V a rapatrié dans le navigateur ce que `mcp_docs` savait faire — le zip
(V-1), le PDF (V-4), l'Office (V-5 : Excel, Word, PowerPoint). **La parité est
atteinte depuis la clôture de V-5** : plus aucun format connu ne dépend du
serveur, et sur deux points le natif le dépasse (les headings multi-locale de
mammoth, le texte des shapes groupées d'un `.pptx`). La trajectoire **n'est pas**
pour autant la disparition du serveur : elle a été corrigée le 2026-08-28
(décision 6 de `V-4-PLAN.md`).

**Le serveur reste intact et devient un fallback offline désactivé par défaut.**
La raison est une limite que le rapatriement ne peut pas franchir : les
artefacts natifs (pdf.js, mammoth, SheetJS, fflate, QuickJS) sont des
**requêtes CDN**. Hors ligne, MIAOU n'ouvre aucun document — là où `mcp_docs`,
serveur local, le fait très bien. Le serveur n'est donc pas un héritage à
retirer une fois le travail fini : c'est **la réponse au cas sans réseau**, et
elle n'a pas d'équivalent client.

Ce que ça implique, et qui n'est **pas** de la cosmétique de documentation :

- **Le natif est le chemin nominal.** `DOCS_DOCTRINE` (v6 depuis V-5 étape 3, où
  sa puce « voir du côté serveur » a **entièrement disparu**, le PowerPoint en
  étant le dernier occupant) dit explicitement de **préférer le natif** quand un
  même outil existe des deux côtés. Sans cette phrase, un modèle qui voit `miaou__docs__read` **et**
  `miaou-proxy__docs__read` tire au sort — les deux répondent au même nom, seul
  le préfixe racine change (décision 1 du lot, délibérée).
- **Rien n'est supprimé côté serveur.** Aucune ligne retirée de
  `servers/mcp_docs/`, `pymupdf` reste déclarée. Un sous-lot qui rapatrie une
  capacité ne la retire jamais du serveur.
- **La dépendance réseau est une information utilisateur**, pas seulement
  développeur : `src/help.md` la porte (sections `pieces-jointes` et `mcp`),
  parce qu'un utilisateur hors connexion doit comprendre pourquoi son PDF ne
  s'ouvre plus et quoi faire. Depuis V-5 étape 3, la section `mcp` de `help.md`
  ne présente plus l'extraction documentaire comme une capacité qu'un serveur
  apporte, mais comme un **recours hors connexion** : c'est le seul usage qui lui
  reste, et le taire ferait de la rétrogradation un enterrement silencieux.
- **Le dépôt voisin le présente comme tel — fait à la clôture de V-5**
  (2026-08-29). Le défaut vivait dans **`config.sample.json`** (et nulle part
  ailleurs : ni script de lancement, ni valeur en dur) : son entrée `docs` porte
  désormais `_disabled: true`, avec le commentaire qui dit *pourquoi* et comment
  la réveiller. Le `README.md` du dépôt gagne une section
  « `mcp_docs` : obsolète, mais conservé pour le hors-connexion » (liée depuis le
  tableau des serveurs), et son `CLAUDE.md` un encadré au-dessus de la section du
  serveur — celui-là visant une session future, à qui il dit explicitement de
  **ne pas faire le ménage** dans un package qui ne sert plus par défaut. Rien
  n'a été supprimé côté serveur : code, tests et dépendances sont intacts
  (369 tests passent).

Le banc d'essai MCP (`mcp_bench.py`) a été extrait dans le projet
`miaou-mcp-servers`. Procédure de test manuel : `docs/manual-tests.md`.
