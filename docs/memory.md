# Souvenirs : données, écriture, annulation, mémoire automatique (lot BE)

`memory.js` pour les données et l'écrivain, `memory-auto.js` pour la passe automatique et ses signaux. L'écran est dans `ui.js` (`renderMemoryList`), les outils `memory__*` dans
`tools.js`, l'injection au modèle dans `main.js` (`buildMemoryEntriesBlock`, qui lit `memoryEntriesFor`). La portée (profil,
Espace) est décrite dans `docs/spaces.md`.

## Clés

Tout est en `localStorage`, donc synchrone : les lecteurs du message système le sont aussi, et
rien ne s'intercale entre l'écriture du journal et celle des souvenirs.

| Clé | Contenu | Sauvegarde |
|---|---|---|
| `miaou-memories` | tableau de souvenirs | oui |
| `miaou-memory-journal` | `{ entries, epochs }` | oui |
| `miaou-memory-proposals` | propositions en attente ou refusées | oui |
| `miaou-memory-marks` | `{ convId: ts }`, dernier message analysé | non, vidée à l'import |

Une sauvegarde sans journal ni propositions **vide** ceux de l'installation, comme le reste de
l'import. Les repères, eux, sont vidés, et la date d'activation reposée à maintenant : l'historique importé n'est pas
analysé.

**Souvenir** : `{ id, content, created_at, updated_at, suppressed, scope }`, et des champs
facultatifs :
- `generatedBy` : modèle qui a rédigé le texte, absent s'il a été tapé (`docs/generated-by.md`).
- `origin` : `'user'` (tapé dans l'écran), `'asked'` (demandé dans l'échange), `'auto'`. Absent :
  souvenir d'avant le journal, à traiter comme `'asked'`.
- `convId`, `quote`, `reason` : provenance.
- `verdict` : `'right'`, `'wrong'`, `'useless'` ; les deux derniers vont avec `suppressed`.
  `judgeMemory` : « juste » n'entre ni au journal ni dans les epochs (rien ne change pour le
  modèle), les deux autres sont un retrait ordinaire (`remove` avec `verdict`).
- `pruned` : écarté faute de place, avec `suppressed`. Pas un jugement.

**Entrée du journal** : `{ id, at, scope, by, op, memId, before, after }`, plus `pass`, `convId`,
`quote`, `reason`, `seen` (écritures automatiques), `proposalId` (proposition acceptée),
`verdict` (retrait jugé), `pruned` (retrait faute de place), `spaceId` (Espace d'où venait la proposition), `prior` et `undone` (date d'annulation).
- `prior` : provenance et avis d'avant l'écriture (`MEMORY_PROVENANCE`), présent si elle les a
  changés. L'annulation les rend ; ils ne comptent pas dans sa garde.
- **Un texte corrigé a la provenance de celui qui l'écrit** (`_reattributeMemory`) : `'user'` depuis
  l'écran, `'asked'` par le modèle ou une proposition acceptée, citation et avis d'avant effacés. La
  passe automatique garde l'origine : elle ne s'approprie pas un souvenir demandé.
- `by` : `auto`, `model`, `user`. `op` : `add`, `edit`, `remove`, `restore`, `promote`.
- `before` et `after` : `{ content, suppressed, scope }` ou `null`.
- `scope` est la portée où le souvenir se trouvait : une promotion s'inscrit dans l'Espace quitté.
- Au-delà de `MEMORY_JOURNAL_MAX`, les plus anciennes sortent.

`epochs[scope]` : id de la dernière écriture EXPLICITE de la portée (toute écriture dont `by` n'est
pas `auto`, annulation comprise). Hors de `entries`, pour que l'éviction n'y touche pas.

## Ce que voit une conversation

Les souvenirs sont dans le message système : en faire entrer un en cours de conversation
recalcule tout son préfixe (piège 16). Une conversation garde donc ceux de son premier envoi,
dans `_convMemories` (RAM) : `{ spaceId, epochs: { profile, space }, profile, space }`.

- **`memoryEntriesFor(part, ctx)`** est la seule lecture des souvenirs servis au modèle, `part` valant
  `'profile'` ou `'space'`. Elle rend la vue si elle vaut encore, le stockage sinon, et **ne crée
  jamais de vue** : l'inspecteur y passe aussi.
- **`pinConvMemories(ctx)`** crée la vue. Tout ENVOI qui compose un message système l'appelle juste avant :
  `dispatchSend`, `runAgentGeneration`, `runDetachedGeneration`, `asideRequest`. Un nouveau point
  d'envoi doit le faire aussi.
- **Un agent reprend la vue de son parent** si elle vaut encore : leur message système doit être
  le même, à l'octet (`docs/agents.md`).
- **La vue vaut** tant que l'Espace et les deux epochs n'ont pas bougé. Une écriture automatique n'y
  change donc rien. Une écriture explicite la périme, d'où qu'elle vienne (outil, écran, annulation,
  autre onglet), et **les écritures automatiques en attente entrent avec elle**. Celle d'un
  autre Espace n'y touche pas.
- **Lâchée** quand une compaction pose sa frontière (l'historique repart, autant être à jour) et à la
  suppression de la conversation. Une compaction refusée ne lâche rien.
- **Par onglet, perdue au rechargement.** Deux onglets ouverts sur la même conversation peuvent envoyer
  des souvenirs différents après une écriture automatique. Coût : un préfixe recalculé.

Le modèle peut donc viser un souvenir retiré ou corrigé depuis : les refus de `memoryToolRefusal`
lisent le stockage et le lui disent. `convMemoriesHeld` compare la vue au stockage, pour l'inspecteur.

## Écrivain unique

`memoryApply(state, ops, meta, now)` est pur ; `commitMemoryOps(ops, meta)` lit, applique et écrit.
`saveMemory`, `editMemory`, `suppressMemory`, `restoreMemory`, `promoteMemory` et `forgetMemory`
passent par lui, pour un souvenir. `meta` omis : geste de l'utilisateur dans l'écran. Seule
exception : `migrateSpacesIfNeeded`, qui pose un `scope` manquant sans l'inscrire au journal.

- **Tout ou rien** : si les souvenirs ne s'écrivent pas, journal et propositions reviennent à leur
  état précédent.
- **Un échec se dit.** L'appelant qui reçoit `ok: false` ne peut pas l'ignorer : `toolFail` pour un
  outil, message sur la carte ou sous le champ pour un geste (`concludeMemoryGesture`), qui ne
  re-rend alors pas la liste : la saisie serait perdue avec elle.
- **Stockage plein : le journal cède la place** (`writeMemoryState`). Ses entrées les plus anciennes
  sortent par moitiés jusqu'à ce que tout tienne. Sans cela, « Oublier », qui n'ajoute que quelques
  octets au souvenir, serait refusé à cause de l'historique. Ces essais sont silencieux ; seul
  l'échec final lève le toast de quota.
- **Sans effet** (même contenu, déjà écarté) : ni entrée de journal, ni refus.
- **« Supprimer » efface pour de bon** (`forget`) : les entrées de journal et les propositions du
  souvenir partent avec lui, sinon son contenu y survivrait et partirait dans la sauvegarde. Le
  geste lui-même n'est donc pas journalisé.
- **Rafraîchissement** : `persistMemories` → `refreshVisibleMemoryLists`, quel que soit
  l'écrivain. Une liste en cours de saisie est épargnée ; « Annuler » une édition la rattrape.

## Propositions : le profil

Le modèle écrit dans l'Espace de sa génération et **ne peut que proposer** pour le profil. Rien
n'est bloqué en attendant : l'utilisateur tranche quand il veut, depuis l'ack ou en tête de
Réglages › Mémoire.

`{ id, at, spaceId, target: 'profile', op, memId, spaceMemId, before, content, convId, quote,
reason, by, state }`, `op` valant `add`, `edit` ou `remove`, `state` valant `pending` ou `refused`.
`memId` est le souvenir visé, `spaceMemId` la copie écrite dans l'Espace, `before` le contenu visé.

| Outil, `scope: 'profile'` | Écrit aussitôt | Acceptée | Refusée |
|---|---|---|---|
| `memory__create` | un souvenir d'Espace | il passe au profil | il reste dans l'Espace |
| `memory__update` | une copie corrigée, dans l'Espace | profil corrigé, copie effacée | la copie reste |
| `memory__delete` | rien | souvenir du profil écarté | rien |

- **Création** : opération `propose` de `commitMemoryOps`, dans la même écriture que la copie
  (`proposeWithSpaceCopy`, tools.js). Un souvenir de l'Espace au même texte sert de copie : l'ack n'a
  alors pas de `journalId`, donc pas d'« annuler ».
- **Doublon** : une identique en attente tient lieu de la nouvelle. Une identique refusée arrête la
  passe automatique (`by: 'auto'`, motif `declined`) ; une demande explicite la remet en attente.
- **Plafonds** : au-delà de `MEMORY_PROPOSALS_PENDING_MAX`, la nouvelle n'est pas créée et le
  modèle le dit (aucune n'est évincée en silence). Au-delà de `MEMORY_PROPOSALS_REFUSED_MAX`, les plus
  anciennes refusées sortent.
- **`reconcileMemoryProposals`** passe après toute écriture et toute annulation : une proposition en
  attente suit le texte de sa copie, et tombe si la copie ou le souvenir visé a disparu, changé de
  portée ou, pour le souvenir visé, de contenu. Ce qu'on accepte est donc ce qui est affiché. Une
  seconde correction du même souvenir corrige la copie : une seule proposition par souvenir et par Espace.
- **Accepter** (`acceptMemoryProposal`) : écriture ordinaire de l'utilisateur, journalisée. La copie d'une
  correction est effacée (`forget`), pas écartée : elle passerait sinon pour un contre-exemple.
- **Refuser** (`refuseMemoryProposal`) : ni journal, ni epoch, rien n'a changé pour le modèle.
- **Dans l'ack** : `scope`, `proposalId`, `proposalState`. `memoryProposalView` lit d'abord le stockage,
  puis le journal, puis ce que l'ack a retenu du geste. `syncMemoryProposalUI` (acks.js), appelée par
  `refreshVisibleMemoryLists`, repeint la ligne quand c'est tranché ailleurs, autre onglet compris.
- Une fois acceptée, l'ack n'offre plus « annuler » : cela se fait depuis l'historique. Annuler une
  correction rend l'ancien texte du profil ; la copie d'Espace, effacée, ne revient pas.

## Ce que le modèle peut faire

- `scope` est **requis** sur les trois outils. Hors de `isMemoryInScope` : « Souvenir introuvable. ». Portée
  déclarée différente de la vraie : refus qui la donne. Déjà retiré, ou contenu identique : refus
  qui le dit (`memoryToolRefusal`).
- Il n'écrit que **sur demande explicite**. `MEMORY_DOCTRINE`, les descriptions, les deux titres de bloc
  (`buildProfileMemoriesBlock`, `buildSpaceMemoriesBlock`) et `MEMORY_TOOL_RESULTS` ont été mesurés
  ensemble sur six modèles : ne pas en retoucher un sans rejouer la mesure.
- La description de l'Espace fait foi : un sujet qu'elle dit tenu ailleurs n'entre pas dans la mémoire.
  Consigne seule, sans garde mécanique : Gemma, Mistral et gpt-oss écrivent quand même.
- Un agent n'a aucun de ces outils (`AGENT_EXCLUDED_TOOLS`), et les handlers le refusent.

## La passe automatique

`settleConversation(id)` (memory-auto.js) est appelé quand une conversation se pose : une minute au repos, onglet
masqué, départ vers une autre conversation, une neuve ou un autre Espace. Résumé puis mémoire, **une conversation à la fois**
(`_settleQueue`) : un serveur local n'a souvent qu'un emplacement. Au démarrage, `settleMemoryBacklog` rattrape après
`runBackfill` au plus `MEMORY_BACKLOG_MAX` conversations laissées sans analyse, cherchées parmi les
`MEMORY_BACKLOG_SCAN` plus récentes, mémoire seule.

**Conditions**, `memoryPassGate`, relues APRÈS l'appel : active ici, conversation racine et présente, pas en génération
(ni dans un autre onglet, `peerGenerating`), résumé non supprimé par l'utilisateur. S'y ajoutent, après l'appel, le même Espace,
la même date d'activation et le **même repère** : c'est la garde contre deux onglets. Une conversation qui a bougé fait tout
abandonner sans compter comme un échec, le repos suivant recommence. Rien en mode épuré.

**Échec** (réseau, réponse illisible, objet sans `changes`) : repère immobile, aucun signal, `MEMORY_PASS_TRIES_MAX`
essais par conversation et par session. **Réponse vide valide** : le repère avance.

**Ce qui part** (`memoryPassInput`) : la date, la description de l'Espace, les souvenirs de l'Espace et du profil, les
écartés, puis les messages que l'utilisateur a tapés depuis le repère, chacun avec le début de la réponse qu'il suit. Jamais
le corps d'une skill, une pièce jointe ni le compte rendu d'un agent. `MEMORY_PASS_PROMPT` et cette forme ont été
mesurés ensemble : ne pas toucher à l'un sans rejouer la mesure.

**Le modèle étiquette, le code tranche** : `validateMemoryChanges` (pur) garde, propose ou refuse chaque changement.
- La citation doit se trouver dans les messages analysés, hors de ce que l'utilisateur cite lui-même (`memoryOwnWords`).
- Un souvenir changé depuis l'envoi est intouchable. Un secret reconnaissable est refusé.
- Sujet tenu ailleurs selon la description de l'Espace : seuls les faits sur l'utilisateur passent.
- Le profil, et tout souvenir jugé juste, ne se touchent que par **proposition**. La passe n'écrit alors aucune copie dans
  l'Espace (`spaceMemId` nul) : accepter un ajout crée le souvenir. `target` vaut l'Espace pour un souvenir jugé juste.
- Place : au-delà de `MEMORY_BUDGET`, l'ajout est refusé. `room` n'élague que l'automatique sans avis, seulement ce
  qu'il faut, et jamais pour rien si l'ajout tombe.

Limites : un texte collé sans délimiteur passe pour la parole de l'utilisateur ; une citation vraie peut soutenir une
déduction fausse. D'où le signalement, l'annulation et les avis.

`meta` d'un `commitMemoryOps` vaut pour toutes ses opérations ; `quote` et `reason` posés sur une opération
passent devant, une passe en ayant par changement.

### Activation

`autoMemoryOn(settings, space)` : `autoMemory` non coupé, dans les réglages et dans l'Espace, et `autoMemorySince` posé. Cette date
l'est au premier affichage de l'annonce : **aucune passe avant elle**, et rien de ce qui a été écrit avant n'est analysé.
Réactiver, en général ou pour un Espace, la repose. L'annonce revient à chaque démarrage tant qu'elle n'a été ni fermée ni
suivie (`autoMemoryNoticed`).

### Ce qui est signalé

Aucun changement sans signal. Textes et tri sont purs, dans memory-auto.js.
- **Toast** par passe, `memoryNoticeText` : le contenu seulement si l'Espace est affiché, sinon le nom de l'Espace.
  Retenu tant que l'onglet est masqué et pendant le rattrapage ; plusieurs passes en font un seul.
- **Ligne au bas du fil** (`renderMemoryPassLine`, `#memory-pass`) : les changements de la dernière passe, avec leur raison et
  « Annuler ». Lue dans le journal, hors de `#thread` : ni message, ni trace, ni export. L'id d'une passe porte
  son heure (`memoryPassTime`) ; un message utilisateur plus récent la fait disparaître. Après un déplacement, elle ne
  montre pas ce qui est resté dans l'autre Espace (piège 18).
- **Marque « nouveau »** : `seen: false` au journal. Barre latérale et onglet Souvenirs de l'Espace affiché, « n nouveautés »
  par Espace dans les Réglages. Levée quand l'onglet est montré ; les cartes la gardent le temps de la visite (`visitMemories`).

## Écrans

`renderMemoryList(containerId, scope)` (ui.js) sert la page de l'Espace et Réglages › Mémoire. De haut en bas :
propositions en attente, occupation et place prise par le protégé, ajout, cartes actives, repli « Écartés », repli « Historique ».
Les textes et les choix sont des purs de `memory.js`, la composition est dans `ui.js`.

- **Un seul écouteur par liste** (`onMemoryListClick`) : `data-act` nomme le geste, le `data-id` le plus
  proche dit sur quoi (souvenir, proposition ou entrée du journal).
- **Carte automatique** : Juste, Faux, Inutile, et pas « Oublier », qu'« Inutile » remplace.
- **Origine** (`memoryConvRef`) : titre et lien seulement si la conversation est dans l'Espace affiché
  (piège 18). Sinon, le profil nomme l'Espace ; la page d'un Espace dit « déplacée ou supprimée ».
- **Historique** (`memoryJournalFor`) : le bouton « Annuler » n'est là que si l'annulation passerait
  (`memoryUndoBlock`), sinon la ligne dit pourquoi. Un passage au profil se voit aussi depuis le profil.
  L'avis y est affiché, il se donne sur la carte.
- **Occupation** (`memoryUsage`, `MEMORY_BUDGET`) : un repère. Une écriture demandée passe toujours.
- **État de vue** (`_memoryView`) : replis et longueur de l'historique, par liste et par portée.
- **Saisie** : une écriture venue d'ailleurs épargne une liste où l'on tape ; un geste sur une carte
  re-rend, et `_memoryListKeep` reprend les saisies des autres et le focus clavier. Rien ne passe d'une portée à
  l'autre. Un bouton ou un repli qui a le focus ne retient pas la liste.

## Annulation

`undoMemoryJournal(id)` (pur : `memoryUndo`) n'agit que si l'état actuel du souvenir égale `after`.
Sinon elle refuse, pour ne pas écraser une modification postérieure. Un souvenir revenu à cet
état redevient annulable. L'entrée est marquée `undone`, aucune nouvelle n'est ajoutée.

- Ajout demandé ou tapé : le souvenir disparaît. Ajout automatique : il est écarté avec le verdict
  `useless`, donc rétablissable.
- Depuis un ack (`undoMemoryAck`, champ `journalId`) : même chemin. Quand l'entrée n'existe pas
  (ack d'avant le journal, entrée évincée, sauvegarde importée), `legacyMemoryUndoOp` applique la
  même garde à ce que l'ack porte (`content`, `prevContent`).
- `undoToolAck` (main.js) ne marque « annulé » que sur un succès. Un refus s'affiche sur la ligne,
  avec sa cause (`memoryUndoRefusalText`), et le bouton reste.

## Cascades

- **Conversation supprimée** (`dropMemoryConversation`, depuis `deleteConv`) : ses citations
  s'effacent partout, son repère part, les souvenirs restent.
- **Espace supprimé** (`dropMemoryScope`, dans `deleteSpaceEntry`) : souvenirs oubliés compris,
  journal, propositions et epoch. Placé là parce qu'un Espace neuf abandonné (`discardFreshSpace`)
  passe aussi par cette fonction.
- **Conversation déplacée** : les souvenirs restent dans leur Espace. Si la mémoire automatique y est coupée,
  le repère passe à maintenant (`noteConversationsLeaving`, avant le déplacement).

## Autres onglets

La passe écrit dans l'onglet qui l'a lancée, et lui seul montre le toast. Pour le reste, aucun type de message : l'événement `storage` des clés de mémoire suffit
(`storageEventDecision` → `memory-list`), cf. `docs/multitab-sync.md`.

Vérification : `tests/test-memory.js`, `tests/test-memory-auto.js`, `verify-memory-update.mjs`, `verify-memory-snapshot.mjs`,
`verify-memory-screens.mjs` et `verify-memory-auto.mjs` (`.claude/skills/run-miaou/`).
