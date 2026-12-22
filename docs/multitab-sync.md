# Synchronisation multi-onglets (lot J)

Couche de signalisation inter-onglets via `BroadcastChannel` (API native, même
origine + même navigateur, zéro dépendance). Objectif : plusieurs onglets MIAOU
ouverts sur la même origine ne divergent plus silencieusement (écriture d'un
onglet invisible ailleurs jusqu'au reload ; deux générations concurrentes sur la
même conversation qui s'écrasent).

**État d'avancement** : noyau pur, émission, réception, soft-lock et relais
readonly sont livrés. Restent les scénarios de vérification deux-onglets.

## Portée (V1)

- **Invalidation de cache** : un onglet qui écrit (localStorage ou IndexedDB)
  notifie les autres ; ils rafraîchissent l'UI affectée. Nuance issue de l'audit
  (`AUDIT-J.md §0`) : à l'époque du lot J, **aucune lecture de localStorage
  n'était mémoïsée** dans MIAOU — pour ces stores il n'y avait rien à
  « invalider », c'était un signal de **re-render**. **Révisé au lot U-1** : les
  conversations et les résumés vivent en IDB derrière un cache RAM à deux étages
  (`_convMetaCache`/`_convMessagesCache`/`_summariesCache`, cf.
  `docs/storage.md`), donc pour eux le broadcast redevient une vraie
  invalidation — un récepteur qui rehydrate doit relire le store, pas se fier à
  son cache. Les autres caches RAM périmables sont `_resourceCache`
  (resources IndexedDB) et `_skillsCache` (skills IndexedDB).
- **Soft-lock (awareness, pas enforcement)** : ouvrir une conversation déjà
  ouverte ailleurs informe l'utilisateur, sans bloquer.
- **Propagation des réglages** : un changement de réglage global se reflète dans
  les autres onglets.
- **Readonly relay** : une génération en cours sur la conversation affichée
  ailleurs verrouille l'édition localement (bandeau + inputs désactivés), avec
  heartbeat + TTL contre le crash de l'émetteur.

Hors périmètre : pas de Web Locks / élection de leader, pas de résolution de
conflit, pas de sync cross-device (BroadcastChannel est same-browser), pas de
miroir de streaming token-à-token.

**Statistiques d'usage : aucun type de message, par choix.** Le store IDB
`usage_stats` est incrémenté à chaque appel de complétion, dans n'importe quel
onglet, sans broadcast. Aucun onglet n'affiche ces chiffres en continu : la vue
relit le store à chaque ouverture. La concurrence des ÉCRITURES est tenue par
IndexedDB (lecture et écriture dans une même transaction `readwrite`), pas par
le canal. Cf. `docs/usage-stats.md`.

## Architecture (`src/js/sync.js`, `src/js/multitab.js`)

Deux fichiers. `sync.js` porte le noyau pur et l'adaptateur `BroadcastChannel`,
décrits ci-dessous ; il est chargé tôt dans `JS_ORDER` (build.py **et**
tests/runner.py — la liste est dupliquée, un test vérifie leur égalité).
`multitab.js`, chargé juste avant `main.js`, porte la couche qui APPLIQUE :
réception (`handleSyncMessage`/`applySyncDecision`/`applySyncedSettings`), file
différée pendant une génération locale, soft-lock, relais readonly et heartbeat.
Elle vivait dans `main.js` jusqu'au 2026-09-25 ; le branchement du canal, lui,
y reste (`init()`, cf. « Init du canal »).

`sync.js` a deux sections nettes :

### Noyau pur (QuickJS-testable)

Aucun effet de bord, aucune référence à `BroadcastChannel`/`window`. Testé dans
`tests/test-sync.js`.

- `SYNC_PROTOCOL_VERSION` (= 1) — un pair recevant un `v` différent ignore.
- `SYNC_CHANNEL_NAME` (= `'miaou-sync'`) — canal unique.
- `SYNC_MESSAGE_TYPES` — **liste fermée** des types (doctrine « closed lists »).
- `makeEnvelope(type, tabId, payload)` — assemble `{ v, type, tabId, payload }`,
  payload manquant → objet vide (schéma stable).
- `validateEnvelope(obj)` — renvoie l'enveloppe normalisée ou `null` (v/type/tabId
  invalides → ignore silencieux).
- `routeMessage(env, ctx)` — décision **déclarative** `{ action, … }` sans effet
  de bord, à partir de `ctx = { tabId, currentConvId, activeSpaceId }`.
  L'exécution (re-render, bandeau, readonly…) est faite par le câblage impur
  (à la réception). `routeMessage` présélectionne « conv affichée ? » ; l'herméticité de
  Space (piège 18, via `spaceConvIds`) reste à la charge du câblage impur.
- `generateTabId(rand)` — id d'onglet, `rand` injecté, préfixe `tab_`, jamais
  `Date.now()` seul (collision d'id sur deux onglets ouverts dans la même ms).

### Adaptateur impur (navigateur uniquement)

No-op silencieux si `BroadcastChannel` est absent (contexte `file://` de l'export
G, navigateur ancien) — MIAOU se comporte comme aujourd'hui.

- `syncTabId()` — id stable de cet onglet (résolu une fois).
- `initSyncChannel()` — construit le canal, idempotent, `try/catch` (origine
  opaque). Renvoie `true` si actif.
- `syncPost(type, payload)` — émet ; no-op si canal inactif. L'appelant garantit
  la **durabilité** avant d'appeler (voir doctrine ci-dessous).
- `syncOnMessage(handler)` — branche le handler applicatif (validé), construit le
  canal. Pas de self-loopback (BroadcastChannel ne renvoie pas ses propres
  messages ; on n'en rajoute aucun).

## Enveloppe

```js
{
  v: 1,                    // version de protocole
  type: string,            // dans SYNC_MESSAGE_TYPES (liste fermée)
  tabId: string,           // id aléatoire par onglet (rand injecté)
  payload: object          // schéma par type (voir ci-dessous)
}
```

Type ou `v` inconnu → ignoré silencieusement (compatibilité ascendante).

## Types de message (liste fermée)

| type | payload | comportement récepteur (décision `routeMessage`) |
|------|---------|--------------------------------------------------|
| `conv-updated` | `{ convId, spaceId, reason? }` | affichée → `rehydrate` ; sinon → `render-list` |
| `conv-deleted` | `{ convId, spaceId }` | affichée → `conv-gone` ; sinon → `render-list` avec `deleted: true` (questions MCP abandonnées et génération de cet onglet arrêtée, comme `conv-gone`) |
| `space-changed` | `{ spaceId }` | `space-list` |
| `settings-updated` | `{ keys }` | `apply-settings` |
| `resources-updated` | `{ ids, convId?, spaceId? }` | `invalidate-resources` (`spaceId` : records de bibliothèque d'espace seulement) |
| `skills-updated` | `{}` | `reload-skills` |
| `full-reload` | `{}` | `full-reload` (import/reset) |
| `conv-opened` | `{ convId, tabId }` | affichée → `soft-lock` ; sinon `ignore` |
| `conv-closed` | `{ convId, tabId }` | `soft-unlock` (du tabId émetteur) |
| `conv-generation-started` | `{ convId, tabId }` | affichée → `readonly-on` ; sinon `ignore` |
| `conv-generation-ended` | `{ convId, tabId }` | affichée → `readonly-off` ; sinon `ignore` |
| `storage-state` | `{ full }` | `storage-state` — indépendant de la conv et du Space ; tout `full` autre que `true` vaut levée |
| `unread-updated` | `{}` | `unread-list` — relire `miaou-unread` en entier, indépendant de la conv et du Space |
| `usage-updated` | `{}` | `usage-refresh` — relire le store `usage_stats` si le drawer des statistiques est affiché, indépendant de la conv et du Space |
| `stall-attention` | `{ on }` | `stall-attention` — un pair a (ou n'a plus) une modale de silence que personne ne regarde ; seule la pastille d'icône en dépend. Tout `on` autre que `true` vaut levée |
| `secrets-changed` | `{ server, forget?, key?, resendRefused? }` | `secrets-changed` — un pair a déposé ou oublié un mot de passe volatil : retirer `forget` de la garde de session de cet onglet, noter pour `key` si le dépôt était un renvoi automatique refusé (`resendRefused`, exactement `true`, sinon faux), relire l'état du serveur. Sans `server` : `ignore`. Seuls ces champs sont relayés, **jamais la valeur** |

### Émetteurs (livrés)

Émission au plus près de l'écriture, **post-commit** (voir doctrine plus bas).

| Site (fonction) | Store | Type émis | Payload |
|-----------------|-------|-----------|---------|
| `saveSettings` (storage.js) | localStorage | `settings-updated` | `{ keys: Object.keys(obj) }` |
| `saveApiServersRaw` (storage.js) | localStorage | `settings-updated` | `{ keys: ['api-servers'] }` |
| `setActiveApiServerId` (storage.js) | localStorage | `settings-updated` | `{ keys: ['active-api-server'] }` |
| `saveMcpServers` (storage.js) | localStorage | `settings-updated` | `{ keys: ['mcp-servers'] }` |
| `saveMcpSkillApprovals` (storage.js) | localStorage | `settings-updated` | `{ keys: ['mcp-skill-approvals'] }` |
| `persistConversation` (storage.js) | IDB `tx.oncomplete` | `conv-updated` | `{ convId, spaceId }` |
| `removeConversationRecord` (storage.js) | IDB `tx.oncomplete` | `conv-deleted` | `{ convId, spaceId }` (si existait) |
| `persistConversationField` (storage.js) | IDB `tx.oncomplete` | `conv-updated` | `{ convId, spaceId }` — écriture de métadonnée (pin, titre, modèle, spaceId…) |
| `moveSelectedConversations` (main.js) | IDB `tx.oncomplete` | `conv-updated` × N | un par id déplacé, `{ convId, spaceId: cible }` |
| `saveSpaces` (storage.js) | localStorage | `space-changed` | `{}` (liste rechargée en entier) |
| `putResource` (resources.js) | IndexedDB | `resources-updated` | `{ ids: [id], convId, spaceId }` (sur `tx.oncomplete`) — `spaceId` non nul pour un record `kind:'library'`, seul cas où le pair a de quoi repeindre la bibliothèque |
| `deleteResource` (resources.js) | IndexedDB | `resources-updated` | `{ ids: [id], convId: null }` (sur `tx.oncomplete`) |
| `deleteResourcesByConversation` (resources.js) | IndexedDB | `resources-updated` | `{ ids: [...], convId }` (sur `tx.oncomplete`, si non vide) |
| `putSkill` (skills.js) | IndexedDB | `skills-updated` | `{}` (sur `tx.oncomplete`) |
| `deleteSkillDb` (skills.js) | IndexedDB | `skills-updated` | `{}` (sur `tx.oncomplete`) |
| `applyImportedData` (main.js) | les deux | `full-reload` | `{}` (une fois, avant `location.reload()`) |
| `setStorageFull` (storage.js), via `noteStorageWriteFailure` | IDB `tx.onabort` | `storage-state` | `{ full: true }` — au FRONT seulement : un onglet déjà plein ne rediffuse pas à chaque échec |
| `setStorageFull` (storage.js), via `noteStorageSpaceFreed` | IDB `tx.oncomplete` d'une suppression (`removeConversationRecord`, `deleteResource`, `deleteResourcesByConversation` si non vide, `deleteSkillDb`) | `storage-state` | `{ full: false }` — à CHAQUE suppression, même si cet onglet n'était pas plein : un pair peut l'être sans que cet onglet, ouvert après la pose, le sache |

L'édition par passages (`resource__edit`, lot AZ-1) et le remplacement d'une skill
(`skills__replace`) n'ajoutent aucun message : ils écrivent par `putResource` et
`putSkill`, qui postent déjà `resources-updated` et `skills-updated`. L'empreinte
(`record.sha256`) voyage avec le record ; l'autre onglet, qui évince sa copie,
la relit avec lui.

| `saveUnreadConvIds` (storage.js), via `markConvUnread`/`markConvRead` (main.js) | localStorage | `unread-updated` | `{}` — seulement si l'état a changé ; l'élagage de démarrage écrit avant le branchement du canal, donc sans diffuser |
| `recordModelUsage` (storage.js), via `noteModelUsage` | IDB `tx.oncomplete` | `usage-updated` | `{}` — un message par appel au modèle, le récepteur regroupe ses relectures |
| `syncStallAttention` (stall.js) | aucun stockage : état d'écran | `stall-attention` | `{ on }` — au changement (ligne de modale ajoutée/retirée, focus de fenêtre), heartbeat toutes les `SYNC_HEARTBEAT_MS` tant qu'il est vrai, `{ on: false }` sur `pagehide` ; le récepteur oublie un pair muet depuis `SYNC_HEARTBEAT_TTL_MS` (onglet mort sans adieu). Diffusé parce que la pastille est unique pour l'appli mais recalculée par chaque fenêtre : sans lui, une fenêtre sans modale l'éteindrait à sa prochaine repeinture |
| `_depositVolatileSecret`, `forgetVolatileSecret` (mcp-secrets.js) | `sessionStorage` (propre à l'onglet) et mémoire du proxy | `secrets-changed` | `{ server, key, resendRefused }` après un dépôt (saisie ou renvoi ; `resendRefused` vrai pour un renvoi refusé, que le toast de saisie du pair dise « renvoyé… mais refusé » et non « incorrect »), `{ server, forget }` après un oubli. La garde de session n'est pas partagée entre onglets : le message ne synchronise pas un stockage, il fait relire l'état du proxy, et retire la valeur oubliée de chaque onglet. Jamais la valeur |

**Ne diffusent PAS** (décidés, pas des oublis) :
- `miaou-active-space` (`setActiveSpaceId`) — état **par onglet** ; deux onglets
  peuvent légitimement être sur des Espaces différents.
- Résumés (`saveSummary`, tombstones, `deleteSummaryEntry`) — toujours aucun
  broadcast propre : aucune surface UI cross-onglet à rafraîchir en direct.
  **Mais depuis le lot U, le RÉCEPTEUR relit l'index** (`refreshSummariesFromDB`,
  déclenché par `conv-updated` dans `applySyncDecision`). L'arbitrage d'origine
  supposait que `loadSummaries` relisait localStorage, donc forcément frais ;
  l'index vit désormais dans un cache RAM par onglet. Sans relecture, un onglet
  injecte au modèle un jeu de résumés périmé — manquant celui qu'un pair vient
  d'écrire, ou ressuscitant une tombstone posée ailleurs. Ce n'est plus « de
  l'invisible », c'est du **contexte modèle**. Aucun type de message n'a été
  ajouté pour autant : un résumé suit toujours une conversation qui vient d'être
  persistée, donc `conv-updated` est un porteur suffisant. La relecture est faite
  en **arrière-plan**, jamais dans le chemin d'envoi — `searchSummaries` est
  synchrone et appelé depuis `runGenerationFromCurrentThread`, que la décision
  structurante du lot U interdit de rendre async ; un résumé d'un pair arrive donc
  avec un léger différé, sans bloquer aucun envoi. Vérifié par
  `.claude/skills/run-miaou/verify-summary-sync.mjs`.
- **File d'interjections** (`_pendingInterjections`, lot Q) — messages tapés
  pendant une génération, en attente de drain. État **par onglet** et éphémère :
  il ne vit que dans l'onglet qui génère (les pairs sont déjà en readonly sur
  cette conv, cf. le relais readonly), et meurt avec l'onglet. Rien à broadcaster ; cf.
  `docs/interjections.md`.
- `migrateSpacesIfNeeded` / `migrateApiServersIfNeeded` / `backfillMessageModels`
  au boot — le canal est construit (`initSyncChannel`) **après** ces migrations
  dans `init()`, donc `syncPost` y est un no-op (aucun broadcast de démarrage
  parasite).
- Souvenirs (`commitMemoryOps`, memory.js) — aucun type de message, mais les autres onglets
  suivent : l'événement `storage` de leurs clés rend `memory-list` (`storageEventDecision`) et
  re-rend les listes ouvertes, sauf saisie en cours. Tout est en localStorage : l'événement
  arrive quand la valeur est lisible, un message du canal n'apporterait rien. Les repères
  d'analyse (`miaou-memory-marks`) ne se voient nulle part et sont ignorés. Les souvenirs figés
  d'une conversation (`_convMemories`) sont propres à l'onglet : rien à diffuser, une écriture explicite
  faite ailleurs les périme par les epochs, relus dans le stockage à chaque envoi. Deux onglets peuvent analyser la même
  conversation : le repère, relu après l'appel, fait perdre le second.
- **`peerGenerating(convId)`** (multitab.js) : génération d'un autre onglet sur une conversation QUELCONQUE, d'après les
  battements `conv-generation-started`. Le readonly (`_peersGenerating`) ne suit, lui, que la conversation affichée.

**Init du canal** : `syncOnMessage(handleSyncMessage)` est appelé dans `init()`
(main.js) juste après `loadApiServers()` et `backfillMessageModels()`, après
toutes les migrations de boot. Il branche le récepteur ET construit le canal
(via `initSyncChannel`). Avant ce point le canal est null → `syncPost` no-op →
aucun broadcast de démarrage parasite.

**Bruit d'import assumé** : pendant `applyImportedData`, la réinsertion émet des
`resources-updated`/`skills-updated` en rafale avant le `full-reload` final —
inoffensif, les pairs rechargent de toute façon.

### Récepteurs (livrés)

`handleSyncMessage(env)` (multitab.js) reçoit l'enveloppe **déjà validée**, appelle
`routeMessage` (pur) avec `{ tabId, currentConvId, activeSpaceId }`, puis
`applySyncDecision(d)` exécute l'effet impur :

| `action` (routeMessage) | Effet (applySyncDecision) |
|-------------------------|---------------------------|
| `rehydrate` | conv affichée modifiée ailleurs → `openConversation(currentConvId)` (byte-stable, piège 17). `openConversation` **relit `conv.messages` APRÈS son `await`** (`projectConvMessages`) et abandonne si un appel plus récent l'a supplanté (jeton `_openConvSeq`) — piège 24(b). **Différé** si `sending` (queue). |
| `render-list` | `renderConvList()` (scopé Space actif, piège 18). |
| `conv-gone` | conv affichée supprimée ailleurs → `resetToEmpty()` (émetteur a déjà persisté ; pas de re-suppression). Différé si `sending`. |
| `space-list` | `syncSpaceUI()` + `renderConvList()`. Le Space actif local ne change pas. |
| `apply-settings` | `applySyncedSettings(keys)` : re-render serveurs/sélecteur/thème/surlignage selon les clés (`mcp-skill-approvals` : re-render des fiches MCP seulement — la lecture d'une skill relit la table à chaque appel ; les approbations de session des skills `dynamic` ne sont jamais diffusées), **sans toucher au draft ni au thread**. Sur `active-api-server` (serveur par défaut changé) : la conversation affichée garde sa paire (serveur, modèle) ; `syncModelUI` relit ce qui suit le défaut (piège 15). Sur `showModelSelector`/`showReasoningSelector` (ou `showMcpSelector`) : l'override ou la sélection de la conv affichée s'endort ou se réveille, d'où `syncModelUI`/`syncReasoningUI` et l'invalidation de `_lastContextManifest`. |
| `invalidate-resources` | `invalidateResourceCache(ids)` ; si conv affichée concernée et `!sending` → `loadConversationResources` + `renderThread`. Si `spaceId` non nul → `refreshVisibleSpaceLibrary(spaceId, ids)` : re-render de la bibliothèque, scroll à l'arrivant seulement si un des `ids` n'a pas encore de carte (sinon position de lecture restaurée — renommage, description aboutie ; cf. `docs/spaces.md`), sous les gardes du helper (Space actif, onglet « Fichiers » visible). Une **suppression** diffusée ne porte pas de `spaceId` (`deleteResource` n'a que l'id) : elle ne repeint donc rien chez le pair, limite assumée — l'onglet qui supprime re-rend le sien. Toujours si `spaceId` non nul, les records de bibliothèque évincés sont **relus** dans IDB et remis en cache (`reloadLibraryRecords`, library.js, lot AZ-2) : avant, ils restaient évincés, et les outils de bibliothèque de l'onglet les disaient « introuvables » jusqu'au prochain chargement de la bibliothèque. Un fichier supprimé n'est pas relu. Rien n'est diffusé pour le store `versions` (aucun autre onglet ne l'affiche). |
| `reload-skills` | `loadSkillsCache()` puis `refreshVisibleSkills()` (ui.js) : page Skills re-rendue si elle est affichée et sans carte en édition, sinon `syncSkillHintUI` seul. |
| `full-reload` | `location.reload()`. |
| `storage-state` | `setStorageFull(full, false)` : applique l'état « stockage plein » (lot AG) sans rediffuser ; au front local, le chat change d'expression et le toast de quota s'affiche ou se retire, comme dans l'onglet émetteur (décision S3 — le quota concerne tous les onglets). L'état est de session, jamais persisté : un onglet ouvert après la pose ne le connaît qu'à sa première écriture en échec, ou au prochain message. Cf. `docs/storage.md`. |
| `memory-list` | `refreshVisibleMemoryLists()` : listes de souvenirs déjà rendues (propositions et historique compris), comptes et marques de nouveauté de l'Espace et de « Par espace », ligne de mémoire au bas du fil, saisie en cours épargnée. Seulement par l'événement `storage`, jamais par le canal. |
| `unread-list` | `refreshUnreadConvs()` (relecture du stockage, jamais un delta) puis `renderConvList()` + `syncSpaceUI()` : toutes les surfaces de badges, icône d'application comprise (cf. `docs/badges.md`). Pas de file pendant une génération : le fil n'est pas touché. Aussi déclenché par l'événement `storage` de la clé (`storageEventDecision`). |
| `usage-refresh` | `scheduleUsageStatsRefresh()` (usage-stats.js) : relecture regroupée du store, seulement si le drawer des statistiques est affiché — rien sinon, la prochaine ouverture relit tout. Même chemin qu'un appel local. Pas de file pendant une génération : le fil n'est pas touché. |
| `soft-lock` | pair affiche la même conv → l'ajouter à `_peersOnConv`, afficher le bandeau, **re-signaler** si pair nouveau (handshake borné). Soft-lock. |
| `soft-unlock` | pair a fermé/quitté → retirer de `_peersOnConv`/`_peersGenerating` ; bandeau masqué si plus aucun pair. Soft-lock. |
| `readonly-on` / `readonly-off` | Relais readonly (no-op tant que seul le soft-lock est branché). |
| `ignore` / `ignore-self` | rien. |

**Queue pendant génération locale** (brief §4.3) : `rehydrate`/`conv-gone` sur la
conv affichée pendant qu'une génération locale est en vol ne s'appliquent pas
immédiatement (écraseraient un thread en mutation). Ils sont mis dans
`_pendingSyncActions` (coalescés : la dernière re-hydratation gagne, l'état
persisté est relu au drain), puis rejoués par `drainPendingSync()`.

**Depuis le lot T-1a**, le prédicat de garde ET le point de drain ont changé —
`sending` ne dit plus « une génération tourne » mais seulement « la conversation
AFFICHÉE génère » (il bascule aussi sur un simple changement de conversation) :
- **Garde** : `_activeGenerations.size` (« une génération quelconque est en vol »),
  jamais `sending`. Une génération détachée mute son propre thread, qui peut être
  celui de la conv affichée.
- **Drain** : `unregisterGeneration()` quand la **dernière** génération se
  termine, plus `setSending(false)`. Point de fin unique par génération, couvrant
  toujours succès/erreur/abort via le `finally` de `dispatchSend`.

**Pas de boucle de broadcast** : `apply-settings` relit `loadSettings()` sans
réécrire ; aucun récepteur ne persiste en réaction (donc aucune ré-émission).
BroadcastChannel ne renvoie pas ses propres messages, et `routeMessage` filtre en
plus `ignore-self` (défense en profondeur, jamais atteint en pratique).

**Cas limites assumés V1** :
- Space actif de CET onglet supprimé dans un autre → reste sélectionné localement
  jusqu'à une action locale (pas de réconciliation forcée — `miaou-active-space`
  n'est pas diffusé).
- Notice riche sur `conv-gone` (« supprimée ailleurs ») : reléguée à l'infra
  bandeau du soft-lock ; la réception fait un retour à l'accueil non destructif.

## Soft-lock (livré)

Awareness non-bloquante : quand la même conversation est ouverte dans ≥2 onglets,
chacun affiche un bandeau informatif (« aussi ouverte dans un autre onglet »).

**Émission** (multitab.js, appelée depuis `openConversation`/`resetToEmpty` de main.js) :
- `announceConvOpened(convId)` → `conv-opened { convId, tabId }` en fin
  d'`openConversation`, **uniquement sur un vrai switch** (`id !== currentConvId`
  à l'entrée) — une re-hydratation (récepteur `rehydrate` rappelle
  `openConversation` sur la même conv) n'émet pas.
- `announceConvClosed(convId)` → `conv-closed { convId, tabId }` à l'entrée
  d'`openConversation` (switch), dans `resetToEmpty`, et sur `pagehide`/
  `beforeunload` (best-effort ; le vrai filet anti-crash est le TTL du relais readonly).

**État récepteur** : `_peersOnConv` (Set de tabIds tenant la conv **affichée**),
vidé à chaque changement de conv (`resetPeerState`). Le bandeau (`refreshTabBanner`)
est visible tant que le set est non vide ; le readonly prime via
`_peersGenerating`.

**Handshake borné** : sur `conv-opened` d'un pair **inconnu** pour la conv
affichée, on l'ajoute ET on **ré-émet** notre propre `conv-opened` (pour que le
pair récemment ouvert nous connaisse). Le garde « pair nouveau » (`!_peersOnConv.has`)
borne l'échange : une fois chacun dans le set de l'autre, plus de re-signalement.
Convergent aussi à 3+ onglets, jamais de boucle infinie.

**Anatomie CSS factorisée** : le bandeau `#tab-banner` réutilise la base
`.banner` (composer.css), extraite lot J des trois usages qui la partageaient
(`.summary-banner`, `.move-bar`, `.tab-banner`). La base porte les 7 propriétés
communes + `.banner.show` ; chaque variante ne porte que sa marge/son layout
interne. **`EXPORT_CSS` (export.js) ne contient aucun bandeau** → rien à propager
(piège 22 respecté nativement), mais si un bandeau y était ajouté un jour, la
factorisation `.banner` ne s'y refléterait pas automatiquement.

## Readonly relay + heartbeat (livré)

Empêche deux générations concurrentes silencieuses sur la même conversation : un
onglet qui génère verrouille en lecture seule la même conv dans les autres onglets.

**Le relais couvre DEUX natures d'occupation depuis le lot AE** (étape 8), sans
qu'une ligne de ce protocole ait changé : une génération de stream, et une
**compaction** — un geste de réécriture d'historique de plusieurs secondes,
pendant lequel un onglet voisin pourrait éditer un message, régénérer ou lancer
sa propre compaction. C'est précisément pour hériter de ce relais que la
compaction entre au registre des générations plutôt que d'inventer un second
verrou (cf. `docs/compaction.md`). Les pairs n'ont rien à distinguer : ils
reçoivent la même enveloppe et posent le même readonly.

L'onglet LOCAL, lui, n'est pas couvert par ce mécanisme — `applyReadonlyState`
ne lit que `_peersGenerating`. Pour un stream c'est sans conséquence
(`setSending(true)` le borde) ; pour une compaction il a fallu l'ajouter
explicitement, cf. `docs/compaction.md`.

**Émission** (multitab.js, couplée au **cycle de vie de la génération** depuis T-1a —
plus à `setSending`, qui n'est qu'un reflet d'écran) :
- `startGenerationRelay(convId)` depuis `registerGeneration()` : émet
  `conv-generation-started` + arme un **heartbeat** (`setInterval`,
  `SYNC_HEARTBEAT_MS = 5000`) qui ré-émet `-started`.
- `stopGenerationRelay(convId)` depuis `unregisterGeneration()` (couvre
  succès/erreur/abort via le `finally` du flux) : coupe le heartbeat de CETTE
  conversation + émet `conv-generation-ended`. Idempotent (la clé a disparu du
  registre : aucun `-ended` n'est ré-émis).
- `stopAllGenerationRelays()` sur `pagehide`/`beforeunload` (best-effort) :
  libère **tous** les pairs, les générations mourant avec l'onglet. Idempotence
  **écrite, pas supposée** — le handler est branché sur les deux événements et
  peut tirer deux fois.
- **Un heartbeat par conversation** (`_genRelayTimers`, `Map<convId, timerId>` —
  arbitrage du lot T-1a). Un onglet peut générer sur **N conversations** à la
  fois : le scalaire `_genRelayConvId` d'avant T-1 ferait émettre le `-ended` de
  la première sur la conv de la seconde, déverrouillant chez les pairs une conv
  encore en génération. Le **format d'enveloppe est inchangé** (liste fermée de
  types intacte) — c'est l'avantage décisif sur un heartbeat unique portant la
  liste des convs, qui aurait imposé un nouveau format.
- Discipline **deux timers** (piège 13) : les timers de relais sont distincts des
  timers du patienteur (`startWaiter`/`stopWaiter`) ; ne jamais les confondre.

**Réception** (multitab.js) :
- `readonly-on` (message initial OU heartbeat) : ajoute le `tabId` à
  `_peersGenerating`, horodate (`_peerHeartbeatAt[tabId]`), arme le balayage TTL
  (`armTtlSweeper`), active le readonly. **Idempotent** : un heartbeat répété
  rafraîchit juste l'horodatage. Un onglet ouvert **pendant** une génération se
  verrouille ici, au premier heartbeat (pas besoin d'avoir vu le `-started` initial).
- `readonly-off` : retire le `tabId` ; le readonly se lève quand plus aucun pair
  ne génère. **Relance en outre une rehydratation** du fil affiché
  (`openConversation`, si la conv correspond et `!sending`, sinon différée via la
  queue) : on **ne se repose pas** sur le seul `conv-updated` émis à la
  persistance, car son arrivée peut précéder l'écriture effective de la réponse
  côté pair (piège 24(b) — voir plus bas). Idempotent, byte-stable (piège 17).

**TTL anti-crash** (`SYNC_HEARTBEAT_TTL_MS = 10000`, soit 2× l'intervalle de heartbeat) : le balayage
(`armTtlSweeper`, `setInterval`) retire tout pair dont le dernier heartbeat date
de plus de 10 s (émetteur crashé sans `-ended`), lève le readonly, s'auto-arrête
quand `_peersGenerating` est vide.

**Readonly UI** (`setConvReadonly`, ui.js) : classe `body.conv-readonly` +
désactivation composer. Le CSS (composer.css) grise le composer et neutralise
(`pointer-events:none`) les boutons de mutation (`.msg-edit`, `.msg-regen`,
`.msg-continue`, `.conv-retitle-btn`). **Lecture + scroll intacts**. Le
readonly est **indépendant de `sending`** (état de génération LOCALE) : à la
levée, le composer est restauré selon `configured`, jamais sur `sending` seul.

**Priorité bandeau** : `refreshTabBanner` fait primer le readonly (« réponse en
cours dans un autre onglet — lecture seule ») sur le soft-lock (« aussi ouverte
dans un autre onglet »). Au-dessus des deux depuis le 2026-09-25 : la base
mise à niveau par un autre onglet (`_dbSuperseded`, cf. `docs/storage.md`,
« Montée de version par un autre onglet »), seul état qu'aucun geste de peering
ne lève. `refreshTabBanner` est le seul écrivain de `#tab-banner`, ce qui fait
tenir cette priorité contre tous les recalculs.

**`help.md`** : passe unique en fin de lot (décision Julien 2026-07-11) — topic `interface`,
entrée « Plusieurs onglets » décrivant toute la synchro d'un bloc.

## Doctrine du piège 24 : broadcast post-commit **et** relecture post-await

Deux invariants jumeaux (érigés en **piège 24** de `CLAUDE.md`, détail complet
dans `docs/pitfalls-detail.md`).

### (a) Émission POST-commit

Un émetteur ne diffuse **jamais** avant que l'écriture soit durable :

- **localStorage** : après `setItem` (synchrone, immédiatement durable) — pour
  les clés qui y restent (réglages, serveurs, Espaces, souvenirs).
- **IndexedDB** : sur `tx.oncomplete`, **pas** `req.onsuccess` — `onsuccess`
  signale que la requête a réussi dans la transaction, pas que la transaction
  est validée sur disque. Un pair qui relirait le store sur un broadcast
  prématuré verrait l'ancien état (audit du lot). À l'émission : ajouter un `tx.oncomplete`
  dédié **sans toucher** au `resolve(req.onsuccess)` existant.

Le payload ne porte que des **identifiants** ; le récepteur relit le store. D'où
l'importance que l'émission ne devance pas l'écriture.

### (b) Relecture POST-await côté récepteur

Le pendant côté réception, payé par un bug « le dernier tour n'apparaît dans
l'autre onglet qu'après navigation ». `openConversation` (chemin de
rehydratation) contient un `await` (`loadConversationResources`). Construire
`currentThread` **avant** cet await le fige : un `saveConversation` d'un pair
survenu **pendant** l'await — typiquement la réponse assistant persistée juste
après `conv-generation-ended` — est alors perdu, et le fil reste en retard d'un
tour (visible seulement à la navigation/reload suivante, qui relit le store).

Trois mesures concordantes (les deux premières dans `openConversation`, main.js ;
la troisième dans `applySyncDecision`, multitab.js) :

1. **Relecture post-await** : `openConversation` ne projette `conv.messages`
   (`projectConvMessages`, pur, testé) qu'**après** l'await ; avant, simple
   contrôle d'existence. Capte tout `saveConversation` concurrent.
2. **Jeton de séquence** `_openConvSeq` : un appel supplanté pendant son await
   abandonne avant d'écrire `currentThread`/DOM (le plus récent, qui relit le
   store le plus frais, gagne). Réentrance bornée. `resetToEmpty` l'incrémente
   aussi : un départ vers l'accueil supplante l'ouverture en vol.
3. **Filet `readonly-off`** : à la fin de génération d'un pair, relance une
   rehydratation plutôt que de se reposer sur le seul `conv-updated` final.

Règle générale : **tout `await` entre la réception d'un signal de synchro et le
commit du rendu est une fenêtre où le store peut avancer — relire après l'await,
jamais figer avant.**

### (c) Relire le STORE, pas un cache local (lot U)

Troisième condition, révélée par le lot U : « relire après l'await » ne suffit
plus si la relecture passe par un **cache RAM propre à l'onglet**.

Avant U-1, `loadConversation` lisait `localStorage` — un support **partagé**
entre onglets. Un pair qui recevait `conv-updated` et rappelait
`openConversation` relisait donc forcément l'état neuf : l'invariant (b) suffisait.
Depuis U-1, la même lecture est servie par le cache à deux étages, **par
onglet**, que rien n'invalide à la réception d'un broadcast. La relecture avait
toujours lieu au bon moment, mais sur la mauvaise couche.

Symptôme observé : deux onglets sur la même conversation, on poursuit dans le
premier ; le second affiche bien les bannières (le signal passe, le routage est
correct), mais **le contenu n'arrive jamais** — ni au broadcast, ni en sortant et
revenant sur la conversation. Seul un reload le rétablissait.

Cause précise : `warmConversation(id)` — l'unique chemin de chargement des
messages dans `openConversation` — sortait immédiatement quand la conversation
était déjà en étage 2, traitant « en RAM » comme « à jour ». C'est vrai dans un
onglet seul, faux dès qu'il y en a deux. La conversation affichée étant par
définition chaude, la relecture ne se faisait **jamais**.

Correctif : `warmConversation` **relit IDB à chaque ouverture**, avec une
exception impérative — une conversation portant une génération en vol n'est
jamais relue (piège 28 : son thread est en avance sur le storage, l'écriture
n'ayant lieu qu'en fin d'échange ; la relire lui retirerait le tour en cours).
Les conversations NON affichées passent, elles, par `refreshConversationFromDB`
dans la branche `render-list` : leurs métadonnées alimentent la sidebar.

Règle générale, à ajouter aux deux précédentes : **un récepteur qui rehydrate
doit relire la source durable, pas une couche mémoire que le broadcast
n'invalide pas.** Toute mise en cache introduite entre le store et un lecteur de
synchro doit s'accompagner de son point d'invalidation.

## Dégradation

`typeof BroadcastChannel === 'undefined'` (ou construction qui lève sur origine
opaque) → adaptateur no-op, aucun changement de comportement. L'export HTML
standalone (lot G/Gbis) ouvert via `file://` doit rester pleinement fonctionnel
hors-ligne : il emprunte le même chemin no-op.

## Réglages d'apparence : repeindre ET rafraîchir les boutons

Les quatre réglages auto-persistés (`theme`, `palette`, `fonts`, `motion` —
ceux qui s'appliquent sans clic sur « Enregistrer ») voyagent par
`settings-updated`. À la réception, `applySyncedSettings` (multitab.js) doit appeler **la paire**
`applyXxx` + `setXxxUI` pour chacun :

- `applyXxx` repeint (attribut sur `<html>`, hooks Mermaid…) ;
- `setXxxUI` remet les segments du drawer et leur hint d'accord avec l'état.

N'appeler que le premier produit un onglet dont l'écran a changé mais dont les
réglages affichent encore l'ancien choix ; cliquer sur le segment déjà marqué
« actif » semble alors sans effet. Les `setXxxUI` sont sans risque drawer
fermé : ils togglent des classes sur des nœuds statiques et écrivent un hint
(no-op si absent).

Défaut relevé par Julien après le lot S ; il préexistait pour `theme` et
`motion`. Couvert par une assertion à deux onglets dans `verify-palettes.mjs`
et `verify-fonts.mjs`.

### Propagation intermittente des réglages — cause trouvée et corrigée (2026-09-25)

**Symptôme** (Julien, 2026-08-22) : un pair reçoit parfois le changement de
thème sans l'appliquer. Longtemps non reproduit : un changement isolé passe
presque toujours.

**Cause, mesurée** : l'ordre d'arrivée entre le message du canal et la
VISIBILITÉ de l'écriture localStorage dans le pair n'est pas garanti. Le
récepteur de `settings-updated` (et de `space-changed`) relit localStorage ; en
rafale (thème, palette et fontes changés dans le même tour, trois messages), le
pair lisait à la réception des trois messages le nouveau thème et l'ancienne
palette, appliquait cet état, et plus aucun message ne venait le corriger —
relu une seconde plus tard, localStorage était juste. 11 à 30 rafales sur 40 en
échec. La piste `serializeThemeTokens` notée ici auparavant était fausse.

**Correctif** : l'événement `storage`, émis dans les autres onglets quand la
valeur y est visible, est traduit par le pur `storageEventDecision` (sync.js)
en la même décision que le message du canal (`apply-settings` avec les SEULES
clés qui ont changé — dont `mcp-skill-approvals` pour la clé du même nom —,
`space-list`, ou `unread-list` pour `miaou-unread`) et
passé au même `applySyncDecision`. Le
message du canal reste : il suffit presque toujours et porte des types
qu'aucun événement `storage` ne voit ; la relecture tardive ne fait que
corriger ce qu'il a pu appliquer trop tôt. L'application côté pair n'écrit
rien, donc pas d'écho. Les types adossés à IDB ne sont pas concernés : leur
émission suit le commit (piège 24 (a)).

Non-régression : `.claude/skills/run-miaou/verify-settings-sync-race.mjs`
(40 rafales ; imprime, en cas d'échec, ce que le pair lisait dans localStorage
à chaque réception). Corollaire de montage appliqué à `verify-fonts` et
`verify-palettes` : attendre `.boot-done` sur les DEUX onglets — le canal se
branche en fin d'`init()`, un pair encore en démarrage manque le message (vrai
aussi en usage réel, fenêtre de quelques centaines de ms, non traitée).

## Tests

- **QuickJS** (`tests/test-sync.js`) : noyau pur — enveloppe, validation
  (v/type/tabId, payload manquant), routage par type, self-loopback, génération
  d'id, traduction d'un événement `storage` (`storageEventDecision`). L'adaptateur impur (BroadcastChannel absent sous QuickJS) n'est pas
  couvert ici.
- **Manuel / Playwright** (à venir) : scénarios deux-onglets de la checklist
  §7 du brief — voir `docs/manual-tests.md`.
