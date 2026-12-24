# Générations (multitâche) — lot T

Une **génération** est un échange en vol (stream SSE + boucle d'outils) qui
appartient à **une conversation**, pas à l'écran. Elle continue de recevoir, de
muter son thread et de persister dans sa conversation même si l'utilisateur
navigue ailleurs — voire change d'Espace.

État d'avancement : **T-1 livré** (T-1a état & persistance, T-1b présentation &
rebranchement, T-1c contexte d'exécution des outils). Reste la **vérification
e2e** — voir « Ce qui n'est pas encore fait » en fin de document.

## Portée de survie

**L'onglet ouvert seulement.** La génération vit en mémoire JS tant que la page
n'est pas rechargée/fermée. **Aucune reprise après reload**, aucun état de stream
partiel persisté : un reload pendant une génération la perd, comme avant le lot.
C'est une décision de lot, pas une limite d'implémentation.

## L'objet génération

`createGeneration(convId, thread, opts)` (main.js) :

```
{ id, kind, convId, spaceId, thread, model, serverName, reasoningEffort,
  convModel, convReasoningEffort, needTitle, abort, phase, phaseVariant,
  startedAt }
```

Quatre champs méritent une justification :

- **`kind`** — NATURE de l'entrée, pas un statut. `'stream'` par défaut (un
  modèle répond : stream, bulle, tours d'outils) ; `'compaction'` pour un geste
  de réécriture d'historique qui occupe la conversation **sans rien peindre**
  (lot AE, étape 8 — cf. `docs/compaction.md`). Une compaction est construite
  par cette même fonction, **complète** : ce qu'elle ne remplit pas, elle le
  remplit VIDE (`abort: null`, `wrap: null`), jamais en l'omettant, de sorte
  qu'un consommateur qui déréférence un champ ne plante pas au premier chemin
  oublié. **À ne pas confondre** avec le paramètre `kind` de `pushGenMessage`
  (`'assistant'` / `'user'` / `'final'`, plus bas), qui qualifie un MESSAGE
  poussé et non l'entrée du registre — homonymie regrettable, mais les deux
  mots sont justes dans leur contexte et aucun n'est lu par l'autre.
- **`thread`** — SON tableau de travail. Les hooks de `dispatchSend` le mutent au
  lieu de `currentThread`. Tant que la conversation reste affichée, c'est la
  **même référence** que `currentThread` (pas une copie) : les mutations restent
  donc directement visibles par `renderThread`, exactement comme avant le lot.
- **`spaceId`** — figé au démarrage. Une génération lancée dans l'Espace X reste
  dans le référentiel de X même si l'utilisateur bascule sur Y (herméticité,
  piège 18). Posé par T-1a, **exploité par T-1c**.
- **`needTitle`**, **`convModel`**, **`convReasoningEffort`** — figés au
  démarrage, pour que la fin d'échange ne relise aucune globale d'écran.

## Le registre

`_activeGenerations`, `Map<convId, gen>`. Clé par **`convId`**, pas par `gen.id` :
tous les consommateurs posent la même question — « cette conversation
génère-t-elle ? ». Corollaire **voulu** : deux générations concurrentes sur la
même conversation sont impossibles par construction (un second envoi reste
refusé/mis en file par les interjections, lot Q — arbitrage du brief).

Accesseurs : `generationFor(convId)` et `isGenerating(convId)`. **Un seul
prédicat, jamais réécrit localement** — même discipline que `spaceConvIds`
(piège 18).

Deux accesseurs de plus depuis le lot AE (étape 8), qui **ne remplacent pas**
les précédents mais répondent à d'autres questions :

| Accesseur | Question | Qui l'appelle |
|---|---|---|
| `isGenerating(convId)` | « cette conv est-elle OCCUPÉE ? » | gardes AE-7, badges, bornes d'agents — doivent répondre vrai pour une compaction, c'est la raison de son entrée au registre |
| `streamGenerationFor(convId)` | « y a-t-il un thread de travail en avance sur le storage, à rebrancher ? » | les points de **rebranchement d'écran** : `rerenderCurrentThread`, `openConversation`, les deux `detachGenerationFromScreen` |
| `historyRewriteKind(convId)` | « est-ce une réécriture d'historique, et laquelle ? » (`'compaction'`, `'evacuation'` — l'évacuation y entre depuis la revue du 2026-09-22 —, ou null) | verrou local (`applyReadonlyState`), statut de la ligne d'inventaire, motif de refus (`reclaimOccupation`) ; `isHistoryRewriteKind(kind)` sert les sites qui traitent les deux gestes pareil (verrou, surfaces d'annonce, exemption d'`abortStream`) |

`streamGenerationFor` n'est **pas** un second prédicat d'écran — `genOwnsScreen`
reste seul sur cette question. Il pose une question de DONNÉES : un stream a un
thread de travail (son tour courant n'est persisté qu'à `onFinal`), une
compaction n'en a pas (elle mute son tableau en place).

Cycle de vie : `registerGeneration(gen)` / `unregisterGeneration(gen)`. Ils
portent aussi le relais multi-onglets et le drain des actions de synchro
différées (voir `docs/multitab-sync.md`). `unregisterGeneration` ne retire du
registre que **si c'est bien cette génération** : une conversation supprimée puis
recréée, ou un enchaînement rapide, ne doit pas faire sauter celle d'une autre.

## Les deux chemins de persistance

| Fonction | Lit | Écrit dans | Pour |
|---|---|---|---|
| `persistCurrent()` | `currentThread` | `currentConvId` | mutations d'**écran** (édition, suppression, troncature) |
| `persistGeneration(gen)` | `gen.thread` | `gen.convId` | mutations de **génération** (tous les hooks) |

**C'est cette séparation qui rend une génération détachée inoffensive.** Sans
elle, une génération sur A appelant `persistCurrent()` après une navigation
écrirait le thread de A dans la conversation affichée B — corruption franche.

Les deux partagent la projection **pure** `projectThreadToMessages(thread)`
(réciproque de `projectConvMessages`), testée en QuickJS. Une seule formule :
deux formules divergentes feraient qu'une conversation persistée en arrière-plan
ne serait pas identique à la même persistée depuis l'écran.

`persistGeneration` **ne ressuscite pas** une conversation supprimée pendant la
génération (`if (!conv) return`) — même posture que `summarizeIfNeeded` (piège 20).

### La garde anti-troncature

`persistGeneration` **refuse** d'écrire un thread plus court que ce que la
conversation porte déjà en base (`generationWouldTruncate`, pur et testé).

Le raisonnement : une génération ne raccourcit jamais son thread, elle y pousse
(acks, tours, réponse finale). Les seules troncatures légitimes de l'application
— édition d'un message user, régénération — passent par `persistCurrent`, jamais
par `persistGeneration`. Un thread plus court signale donc qu'on s'apprête à
écraser un historique avec un thread construit sur une **lecture vide**, et le
seul producteur connu d'une telle lecture est l'étage 2 borné du cache.

Ce n'est **pas le correctif** du bug du 2026-09-07 (le correctif est de réchauffer
avant de lire, cf. `docs/agents.md`), mais une garde de fond : le défaut est
silencieux et destructif — l'historique parti n'est récupérable nulle part — et
douze call-sites peuvent l'atteindre. Elle refuse l'écriture au lieu de la faire
à moitié, et **trace en console** : le refus est un symptôme, pas un
fonctionnement normal. Sans ce log, elle transformerait une corruption bruyante
en perte silencieuse du tour — le même défaut de nature, plus difficile à voir.

Le premier argument vient de `conversationMessageCount(id)` (étage 1,
**permanent**), jamais de `conv.messages` : sur une conversation froide ce dernier
vaut `[]`, si bien que la garde aurait été aveugle exactement dans le cas qu'elle
vise — le thread vide et la base vue vide se seraient dit d'accord. Écrite ainsi
au premier jet, elle a été attrapée par le test de régression, pas par la
relecture.

La **doctrine d'écriture unique par échange est inchangée** : `onFinal` reste le
point d'écriture de l'échange (plus `onToolTour`, et `onQuestionPosed` quand un
outil pose une question à l'utilisateur, lot AZ : rechargée pendant l'attente,
la conversation garde un groupe rejouable). T-1 change seulement *où* ils
écrivent.

## Rebranchement des données (`openConversation`)

Le point de synchronisation dangereux : revenir sur une conversation qui génère.
Son `gen.thread` est **en avance sur le storage** (l'unique écriture a lieu en fin
d'échange), donc relire le storage effacerait visuellement le tour en cours.

`openConversation` consulte donc `generationFor(id)` **après son await** (invariant
read-after-await, piège 24 — une génération peut démarrer ou finir pendant
`loadConversationResources`) et adopte la **même référence de tableau** :

```js
const gen = generationFor(id);
currentThread = gen ? gen.thread : projectConvMessages(conv);
```

Puis `setSending(!!gen)` : composer, bouton stop et mode file des interjections
suivent la conversation **affichée**. Sans cet appel, le composer resterait en
mode « stop » sur une conversation inerte.

## `sending` est un reflet d'écran, pas un compteur global

Depuis T-1a, `sending` répond à « la conversation **affichée** génère-t-elle ? »
— et bascule donc aussi sur un simple changement de conversation. C'est la bonne
question pour ses call-sites (composer, bouton stop, gardes d'édition), qui
concernent tous la conv affichée.

**Bonne question ne veut pas dire question suffisante.** Les gardes d'édition en
sont l'exemple : `sending` y empêche bien de réécrire le fil pendant qu'il
streame **sous les yeux**, mais un parent inerte dont des agents travaillent a
`sending === false` — et réécrire son historique fait atterrir le compte rendu
de l'agent derrière un fil qui ne pose plus la question à laquelle il répond.
`editUserMessage` et `regenerateResponse` cumulent donc `sending` **et**
`hasWorkingAgent` : deux questions distinctes, deux prédicats, aucun des deux ne
subsumant l'autre (cf. `docs/agents.md`, « Réécriture d'historique »). Le
réflexe à garder quand on lit un `if (sending)` : demander si le geste gardé est
sensible à une génération que l'écran ne montre PAS.

**Ne pas en faire un compteur global** (« une génération tourne quelque part ») :
l'affordance globale est portée depuis T-2 par les pastilles d'activité, qui
dérivent du **registre** (`convBadgeState` / `aggregateBadgeState`, cf.
`docs/badges.md`), jamais de `sending`. Deux conséquences déjà tirées :

- Le **relais multi-onglets** ne peut plus s'y accrocher (il suit le cycle de vie
  de la génération) — il lui faut un appariement `-started`/`-ended` stable.
- Le **drain des actions de synchro différées** non plus, et leur **garde** doit
  tester `_activeGenerations.size`, pas `sending`.

## Abort ciblé

L'`AbortController` appartient à la génération (`gen.abort`, posé par
`streamCompletion` via `o.gen`), plus au module (`_currentAbort` supprimé) : un
singleton ferait écraser le controller de la première génération par la seconde —
stopper l'une stopperait l'autre, ou rien.

`abortStream(convId)` (main.js, plus api.js — c'est le registre qui détient les
controllers) cible **une** conversation. Le bouton stop du composer passe
`currentConvId` : il n'interrompt que la génération affichée, les détachées
continuent. Le contenu déjà reçu est conservé, aucun tour n'est relancé (piège 10).

`gen.abort` ne vit que le temps du `fetch` de `streamCompletion` : pendant un
tour d'outils (MCP distant, `js__eval`…), il vaut `null` — rien à annuler dans
l'instant. `abortStream` pose alors `gen.stopRequested = true` ; `runConversation`
(api.js) le consulte à la frontière de tour suivante et sort par le même chemin
que `result.aborted` (l'outil déjà en vol n'est jamais coupé, seul le tour
suivant ne part pas). Les appels RESTANTS du tour en cours ne partent pas non plus
(relecture A6) : la boucle consulte `gen.stopRequested` avant chaque appel et rend
`TOOL_NOT_RUN_AFTER_STOP` (un résultat par appel, ack `tool_failed`) ; et
`askMcpQuestion` ne pose plus de question après un Stop (réponse nulle, comme une
question abandonnée). Avant, une écriture libre ou une question approuvée après le Stop
s'exécutait encore. `setStopping(true)` (ui.js) désactive le bouton composer
et pulse son icône pendant cette attente, pour qu'un reclic soit impossible
plutôt que silencieusement sans effet.

**Une compaction n'est pas interruptible ici** (lot AE, étape 8) : `abortStream`
sort immédiatement sur `gen.kind === 'compaction'`. Sans cette exemption on
tomberait sur la branche du stop différé, qui poserait `stopRequested` que
**personne n'honore** (il n'y a pas de boucle de tours pour le consulter) et
figerait le bouton composer jusqu'à la fin du geste — une promesse d'arrêt qui
ne serait pas tenue.

Le test est écrit `=== 'compaction'` et **non** `!== 'stream'`, alors que
`genOwnsScreen` fait l'inverse. Ce n'est pas une inconséquence : on regarde de
quel côté tombe le défaut si le champ manque (fixture, chemin futur construisant
l'objet à la main). Ne pas interrompre un stream est **silencieux** — il
continue de consommer sans que personne le voie ; peindre sur une entrée qui
n'a pas de quoi l'être **casse**. Le doute va donc vers « interrompre » ici, et
vers « ne possède pas l'écran » là-bas. Un test QuickJS garde chaque sens, dont
un explicitement sur l'entrée sans `kind`.

## Présentation : un prédicat, deux temps (T-1b)

Le couplage à l'écran est direct : les hooks appellent `streamInto`,
`placeToolAck`, `finalizeAssistant`… sur une bulle DOM. Après une navigation,
ces appels **ne crashent pas** — ils écrivent dans un sous-arbre détaché. Le
travail est perdu **silencieusement** côté écran.

**`genOwnsScreen(gen)`** (`gen.kind === 'stream' && gen.convId === currentConvId`)
est LE prédicat. Un seul, jamais réécrit localement. Tous les hooks se scindent
en deux temps, dans cet ordre :

1. **muter `gen.thread`** — TOUJOURS ;
2. **refléter dans le DOM** — seulement si `genOwnsScreen(gen)`.

**(1) ne doit jamais dépendre de (2)** : aucune entrée de thread n'est construite
à partir d'une valeur lue dans le DOM.

`gen.wrap` remplace la variable `wrap` en closure — c'est ce qui permet au
détachement de la mettre à `null`.

**Le test de `kind` est une exemption nommée** (lot AE, étape 8) : une
compaction ne possède JAMAIS l'écran, même sur la conversation affichée. Elle
n'a ni bulle, ni stream, ni ack à peindre — les deux temps ci-dessus n'en ont
qu'un pour elle, et il ne passe pas par le DOM. C'est ici qu'on répond, jamais
par un test `kind` réécrit chez un consommateur : le prédicat reste unique.

### Le partiel du tour vit sur la génération

`gen.partialContent` / `gen.partialReasoning`, alimentés par `onDelta`/`onReasoning`.
Avant T-1b, le texte partiel ne vivait **que dans le DOM** (`body.dataset.raw`) :
c'était la seule donnée réellement perdue par un détachement, et donc la seule
que le rebranchement n'aurait pas pu restituer. Remis à zéro à chaque **frontière
de tour** (`onToolTour`), sinon un rebranchement ultérieur ré-afficherait le
texte du tour précédent.

### L'étape annoncée vit aussi sur la génération

`gen.phase` — `waiting` | `reasoning` | `answering` | `tools`, plus `analyzing`
et `pondering` pour l'après-outils — est ce que le
composer **annonce** à l'utilisateur pendant qu'il ne peut qu'ajouter à la file,
pas un statut de cycle de vie : à « ça tourne encore », c'est le registre qui
répond (`generationFor`). Elle remplace un champ `status` que le lot T avait
déclaré et que personne n'a jamais ni écrit ni lu — deux porteurs d'état
concurrents pour la même question auraient divergé dès le premier ajout.

Écrite **uniquement** par `setGenPhase`, qui applique la scission du piège 28 :
muter toujours, peindre (`setComposerPhase`, ui.js) si l'écran est possédé.
Muter hors écran n'est pas décoratif — c'est ce qui permet à `openConversation`
et aux deux `finally` d'agents.js de passer la phase à `setSending`, donc de
reprendre le placeholder à la bonne étape en rebranchant une génération déjà
en cours d'écriture.

Les règles de transition vivent à l'intérieur de `setGenPhase` et nulle part ailleurs
(recopiées aux points d'appel — `dispatchSend` et les deux helpers partagés —
elles divergeraient) :

- un raisonnement ne s'obtient que **depuis une étape d'attente** (`waiting` ou
  `analyzing`). Un backend qui entrelace raisonnement et contenu ferait sinon
  clignoter le placeholder ; le premier token de réponse clôt le raisonnement
  du point de vue de l'annonce. La règle nomme les **deux** attentes : n'y
  lister que `waiting` rendrait le raisonnement d'après-outils indicible.
- un `reasoning` demandé depuis `analyzing` devient `pondering`. Les appelants
  ne connaissent que le cycle nominal — les deux helpers partagés, et donc les
  agents, demandent `reasoning` sans rien savoir du tour d'outils qui précède.
- une phase identique ne repeint rien (sortie anticipée) : `onDelta` est appelé
  à chaque chunk.

Le cycle se **rejoue** à chaque tour d'outils : `onToolTour` passe en `tools`,
`onToolAcks` enchaîne sur `analyzing`, et le tour suivant reparcourt
raisonnement (`pondering`) puis réponse. `analyzing`/`pondering` ne sont pas des
étapes de plus dans le cycle : ce sont `waiting`/`reasoning` **vus depuis
l'autre côté d'une frontière de tour**, ce qui est exactement le fait que
l'utilisateur veut voir nommé — sans elles, un modèle qui digère des résultats
d'outils réannonce « le modèle travaille ».

### Une formulation tirée par entrée dans la phase

Chaque phase porte **plusieurs** formulations dans `COMPOSER_PHASE_LABELS`, et
`gen.phaseVariant` dit laquelle est affichée. Le tirage se fait dans
`setGenPhase`, **après** la garde de transition — donc une fois par entrée
réelle dans la phase, jamais sur une transition refusée ni sur une phase
identique (sans quoi un `onDelta` par chunk changerait la formulation en pleine
phrase).

Le variant vit sur la **génération** et pas dans ui.js, pour la même raison que
la phase elle-même : tirer à l'affichage ferait changer le texte à chaque
repeinture — rebrancher l'écran sur une génération en cours le ferait clignoter
sans qu'aucun état n'ait bougé. C'est aussi pourquoi les cinq points qui
rebranchent l'écran passent `gen.phaseVariant` à `setSending` en même temps que
`gen.phase` : oublier le second ferait sauter la formulation au simple retour
sur la conversation.

Deux conventions portent le reste :

- le modulo est appliqué à la **lecture** (`composerBusyPlaceholder`), pas au
  tirage. `setGenPhase` n'a donc pas à connaître le nombre de formulations
  d'une phase, et en ajouter une ne périme aucun tirage en vol. La fonction
  reste **totale** : variant absent, négatif ou non fini → index 0.
- la **première** de chaque liste est le libellé historique de la phase. Tout
  chemin sans variant y retombe, et une génération neuve ouvre dessus
  (`phaseVariant: 0`).

Les libellés eux-mêmes sont dans `COMPOSER_PHASE_LABELS` (ui.js),
seule source des textes ; `run_build_unit_tests` compare les phases émises par
`main.js`/`agents.js` à cette table, dans les deux sens. « Émise » y couvre
**trois** voies, pas seulement l'appel littéral : la valeur initiale du champ
`phase:` (seul lieu où `waiting` naît désormais) et la réécriture interne de
`setGenPhase` (seul lieu où `pondering` naît) comptent autant — ne grepper que
les appels déclarerait ces deux libellés morts alors qu'ils sont les plus
visibles à l'écran.

### La pulsation du bouton « aller tout en bas »

`.scroll-bottom-btn.has-unseen` pulse (`@keyframes scroll-bottom-glow`,
chat.css). Ce que la classe signifie n'est **pas** « une génération tourne »
mais « du contenu est arrivé en bas pendant que tu regardais ailleurs ». La
distinction est le cœur du mécanisme : une attente sans rien d'écrit n'a rien
à montrer, et y faire briller le bouton promettrait du vide.

Les transitions, et elles seules :

| Événement | Effet | Point de code |
|---|---|---|
| contenu arrivé hors de vue | non vu | `markThreadContentUnseen` |
| la fin du fil revient à l'écran | vu | `ackThreadContentSeen`, depuis `syncScrollBottomBtn` |
| une génération FINIT sur un fil à non-vu | reporté sur le badge de sidebar | `unregisterGeneration` |
| on QUITTE la conversation | reporté sur le badge de sidebar | `carryThreadUnseenToBadge` |

Le Set reste clefé par conversation : ni quitter ni reporter n'efface quoi que
ce soit, le non-vu attend le retour au fond. Un report lui donne une surface de
plus, il ne le consomme pas.

L'état vit dans `_threadUnseen`, `Set<convId>` volatile — même clef et même
volatilité que `_scrollCapReleased` juste à côté, pour la raison du piège 28 :
une génération écrit dans SA conversation, et on peut ouvrir un fil d'agent ou
revenir sur un parent réveillé pendant son travail. Jamais persisté : « je n'ai
pas encore vu ça » ne survit pas à un rechargement, qui repart du fond.

**Le prédicat de marquage est `isAtBottom`, surtout pas `shouldFollowStream`.**
Les deux répondent à des questions différentes : « faut-il continuer à dérouler
le fil ? » regarde ce que l'utilisateur veut, « ce qui vient d'arriver est-il
visible ? » regarde où est la vue. Seule la seconde décide d'une pulsation.

**Et ce n'est pas non plus `isAtBottom`, mais `threadContentEndInView`** : la
fin du CONTENU du fil est-elle à l'écran ? Sans espace de bulle envoyée, les
deux coïncident. Avec lui, le fond est du vide fabriqué : un lecteur un peu
remonté (fin de la réponse précédente en vue) devant une réponse courte
entièrement affichée n'était pas au fond, et le bouton pulsait pour faire
défiler vers rien. Le même prédicat acquitte, sinon voir la fin d'une réponse
marquée non vue ne suffirait pas tant qu'on ne descend pas dans le vide. Et
la visibilité du bouton le suit aussi : montré, il disait « fais défiler pour
voir du rien » ; un bouton masqué ne garde par construction aucun non-vu.

Marquer sur `shouldFollowStream` ne marquait **jamais** tant que le plafond
d'ancrage était armé, puisque ce prédicat rend `true` quand la vue est posée au
plafond (ou en dessous) — et il le rendait alors sans condition, y compris pour
un lecteur remonté au-dessus de l'ancre, qu'il ramenait sur son énoncé à chaque
delta (corrigé le 2026-09-25 : remonté au-dessus du plafond, on ne suit plus,
cf. `viewAtOrBelowScrollCap`). Or le plafond mord exactement quand la réponse dépasse l'écran : le suivi
s'arrête au ras de la bulle utilisateur, la suite s'écrit sous le fold, donc
hors de vue — le cas même que le bouton doit signaler, et le plus fréquent.
Le bouton y est d'ailleurs déjà **visible** (`syncScrollBottomBtn`, appelée par
`scrollBottomCapped` à chaque écriture) : ce qui est montré doit pouvoir
briller, sinon le glow rate sa seule occasion utile.

Pas de pulsation permanente pendant une génération réellement suivie pour
autant : en ancrage doux (plafond levé par une redescente volontaire), la vue
reste au fond, donc `isAtBottom()` reste vrai. Et là où un point d'insertion
marque avant son `scrollBottomCapped` (les deux `onEarlyAcks`/`onToolAcks` de
main.js, où `placeToolAck` marque depuis l'intérieur), le faux positif est
acquitté dans la même frame synchrone par le `syncScrollBottomBtn` que
`scrollBottomCapped` appelle — avant peinture, donc invisible.

L'acquittement est posé dans `syncScrollBottomBtn` et non dans le handler de
clic, parce que descendre au fond **à la main** est le même geste du point de
vue de l'utilisateur et n'a pas de handler propre à décorer.

#### Le non-vu déborde sur la sidebar

Deux chemins de report, pour deux moments distincts.

**À la fin d'une génération** (`unregisterGeneration`), **même si la
conversation est affichée** : si son fil porte du non-vu, le badge se pose.
Décision du 2026-09-13, qui **renverse** celle du lot précédent — laquelle
réservait la pastille au départ, au motif que le bouton « aller tout en bas »
suffisait tant qu'on restait dans la conversation. L'usage a tranché autrement :
ce bouton ne dit plus rien dès qu'on regarde une autre fenêtre, alors que la
réponse, elle, est bel et bien terminée sans avoir été lue. La pastille de
sidebar est le seul porteur qui tienne au-delà du fil.

**Au départ** (`carryThreadUnseenToBadge`, ui.js), pour le non-vu qu'aucune fin
de génération ne couvre — on remonte dans un fil déjà terminé, on s'en va sans
être redescendu. Appelé depuis les deux seuls chemins de départ : la branche
`switching` d'`openConversation` et `resetToEmpty` (retour à l'accueil, qui ne
passe pas par la première).

Le hamburger, lui, continue d'exclure le sous-arbre affiché : il annonce ce
qu'on ne voit pas, et ce non-lu-là est sous les yeux (cf. `docs/badges.md`).

Le marquage passe par `markConvUnread`, jamais un `_unreadConvs.add` réécrit —
un seul écrivain, comme pour le reste des badges (cf. `docs/badges.md`).

**Ouvrir suffit à acquitter, et ce n'est pas une décision mais une
conséquence** : toute réouverture atterrit au fond (`scrollBottom(true)` clôt
`renderThread`, et `attachGenerationToScreen` pour une conversation qui génère
encore). « Acquitter au fond » et « acquitter à l'ouverture » ne peuvent donc
pas diverger. Une exception « ne pas marquer lu si non-vu » a été écrite dans
`openConversation` puis retirée : elle décrivait un acquittement différé qui
n'a jamais lieu, et aurait fait croire à une divergence inexistante.
`ackThreadContentSeen` acquitte quand même les **deux** porteurs, pour le cas
qui reste : descendre sans avoir quitté la conversation.

Visibilité et pulsation restent deux questions séparées, avec deux écrivains :
`syncScrollBottomBtn` pour l'attribut `hidden` (fin du fil hors de l'écran),
`syncScrollBottomGlow` pour la classe (non-vu). Indépendants, donc la classe
survit aux passages masqué/visible.

**En animations réduites, le halo devient un état statique — il ne disparaît
pas.** Le kill-switch global (`html[data-motion="reduced"]`, base.css) ramène
toute animation à 0.01ms et une itération ; les keyframes de la pulsation ont
donc leurs extrémités éteintes, pour ne pas se figer sur un halo arbitraire à
mi-course. Cela rend l'animation inoffensive sous ce mode, mais ne suffit pas à
y porter le signal : sans plus, le bouton ne distingue plus « du contenu est
arrivé hors de vue » du repos, et le kill-switch supprime l'**information** en
même temps que le mouvement — là où sa doctrine ne vise que le mouvement.
Un bloc dédié (`chat.css`, en fin de section) repeint donc la crête du keyframe
en statique, halo adouci (10px sans spread) parce qu'un état permanent n'a pas
besoin de l'intensité d'une crête qui ne fait que passer. Il n'a pas besoin
d'`!important` : le kill-switch n'en pose que sur les propriétés d'animation et
de transition, jamais sur `box-shadow`/`border-color`/`color`. Les deux moitiés
se tiennent — toucher les keyframes sans ce bloc rend le bouton muet sous ce
mode, et l'inverse rend un halo figé.

#### L'apparition est en fondu, et `[hidden]` ne masque plus rien tout seul

Le bouton entre et sort en fondu (opacité + 4px de translation verticale, dans
le sens du geste qu'il propose). Cela a demandé de **neutraliser** le
`display: none` que la feuille du navigateur applique à tout `[hidden]` :
mesuré, il gagne contre la règle de classe, et une propriété discrète comme
`display` ne s'interpole pas — aucune transition ne pouvait jouer. D'où
`display: grid !important` sur `.scroll-bottom-btn`, l'état masqué porté par
`opacity: 0` et révélé par `:not([hidden])`, même motif que
`.topbar-space-badge`.

L'attribut reste la **source de vérité** (`syncScrollBottomBtn` en est le seul
écrivain) ; il ne pilote simplement plus le `display`. Trois conséquences, dont
deux sont des régressions que ce changement **introduit** et qu'il doit donc
réparer lui-même :

- `visibility: hidden` en plus de l'opacité. Sans elle, un bouton invisible
  reste focusable au Tab et annoncé aux lecteurs d'écran — ce dont le
  `display: none` d'avant protégeait gratuitement. Elle s'interpole (par pas
  discret en fin de transition), donc elle doit figurer dans la liste des
  transitions : sinon elle bascule aussitôt et coupe le fondu.
- `:not([hidden])` sur les règles d'animation du glow. Le bouton n'étant plus
  retiré du flux, les deux boucles infinies tourneraient en permanence sur un
  élément invisible. La classe, elle, reste posée — elle décrit le non-vu, pas
  la visibilité, et le bouton doit reparaître **en brillant** s'il l'était.
- `:not([hidden])` aussi sur la règle de survol qui coupe l'animation, sans
  quoi elle pèse 0-3-0 contre 0-3-1 et **perd** malgré sa position plus bas
  dans le fichier : l'ordre source ne départage qu'à spécificité égale.

Le `transform` compose les deux translations (`translateX(-50%)` du centrage et
`translateY` du mouvement) dans une seule déclaration — une règle qui n'en
poserait qu'une décentrerait le bouton.

Les points de marquage sont les écritures **visuelles** du fil : `streamInto`,
`finalizeAssistant` (seul rendu quand la réponse est plus courte que le
throttle de 90 ms), `placeToolAck`, `placeToolBlocks`. `placeToolAck` distingue
l'arrivée du re-rendu par son `animate !== false` — `renderThread` et le
rebranchement d'écran passent `false`, les trois chemins live laissent
l'argument indéfini. S'appuyer sur ce drapeau plutôt que d'en ajouter un
second : deux drapeaux pour la même distinction divergeraient.

La flèche scintille avec lui (`@keyframes scroll-bottom-arrow`, sur le `svg`).
Deux animations séparées parce qu'elles portent sur deux **éléments**, pas par
choix esthétique : même durée et même timing, les désaccorder ferait lire deux
signaux au lieu d'un. Elle anime `color`, pas `opacity` — le `svg` est en
`currentColor`, et baisser l'opacité le ferait disparaître dans le fond au lieu
de virer vers l'accent. Le survol coupe **les deux** (`animation: none`), sinon
la flèche continuerait de scintiller sous le curseur alors que le halo s'est tu.

Piège à ne pas rouvrir : `box-shadow` est une propriété **unique**. Le keyframe
doit reconduire l'ombre portante du bouton en même temps que le halo, sinon la
pulsation efface sa profondeur. Cette ombre est le token `--jump-shadow`
(base.css, allégé par `theme-light.css` — l'ombre du sombre tache sur fond
clair), **jamais** une valeur recopiée dans le keyframe : une copie ferait
clignoter l'ombre sombre à chaque pulsation en thème clair.

Le halo dérive de `--accent-hue`/`--accent-sat`, donc suit la palette active
sans exception à déclarer. Son intensité crête, en revanche, est un token par
**luminosité** (`--jump-glow-a` : `.25` en sombre, `.375` en clair) et non une
valeur de keyframe — pour la même raison que l'ombre, un halo coloré ne se lit
pas pareil sur les deux fonds, et il tient une opacité plus haute sur fond clair
à intensité perçue comparable. Deux axes distincts, donc : la teinte suit la
palette, l'intensité suit la luminosité.

Corollaire non évident : une génération détachée ne doit surtout pas appeler
`streamInto`/`setReasoning`, qui rangent `wrap` dans un **slot de throttle
partagé au module**. Le timer repeindrait alors un nœud orphelin — ou pire,
écraserait le rendu de la génération qui, elle, possède l'écran.

### La bulle envoyée gardée en haut (`pinSentMessage`)

Réglage actif par défaut. Sans lui, l'envoi pose la bulle user en bas de
l'écran et le suivi monte la vue d'environ un écran jusqu'au plafond
d'ancrage. Avec lui, la bulle est AU plafond dès l'envoi et la vue ne bouge
plus jusqu'à ce que la réponse dépasse l'écran.

Le moyen est un espace vide après `#thread` (`#thread-tail-space`) dont la
hauteur fait **coïncider le fond du défilement avec le plafond**
(`threadTailSpaceHeight`, pur). Tout le reste en découle sans exception :
`scrollBottom(true)` et la stabilisation atterrissent sur la bulle,
`scrollBottomCapped` n'a rien à faire, `isAtBottom()` reste vrai, donc ni
bouton ni non-vu tant que la réponse tient à l'écran. Un ResizeObserver sur le
fil et sur `#messages` résorbe l'espace à mesure que la réponse grandit.
Points à ne pas défaire :

- **Posé dans `runGenerationFromCurrentThread`**, à côté d'`armScrollCap` et
  pour la même raison : édition et régénération n'appellent pas
  `appendUserMessage`.
- **La bulle est menée au plafond par une descente animée**
  (`scrollToPinnedSentMessage`), la même que celle du bouton
  (`scrollToBottomAnimated`, qui accepte une cible relue à chaque frame :
  `pinnedScrollTarget`, plafond borné par le fond). Pendant la descente,
  `scrollBottomCapped` s'abstient : la naissance de la bulle assistant
  l'appelle sans condition et coupait la descente d'un saut (mesuré : zéro
  frame intermédiaire).
- **Ancre = rang de la bulle user désignée à l'envoi**, pas la dernière : une
  interjection en ajoute une plus bas, et l'espace recalculé sur elle ferait
  sauter la vue au `scrollBottom(true)` d'`appendUserMessage`. Le rang, et non
  le nœud, survit à un re-rendu du fil.
- **Une bulle user qui arrive pendant le tour ne fait pas sauter la vue** :
  `appendUserMessage` se contente de resynchroniser l'espace quand il est posé
  (`threadTailSpacePinned`), au lieu de son `scrollBottom(true)` — qui, dès
  que l'espace ne suffisait plus à absorber l'interjection, emmenait la vue
  au-delà du plafond.
- **L'espace est à jour au moment où le fond se mesure** : `isAtBottom` et
  `scrollBottom` le resynchronisent avant de lire. Le ResizeObserver ne passe
  qu'après la mise en page ; entre une écriture du fil et lui, le contenu a
  grandi sans que l'espace ait fondu, et le bouton « aller tout en bas »
  clignotait à chaque chunk (observé en usage, puis mesuré).
- **L'ancre se mesure sans sa translation** (`elementTranslateY`) : une bulle
  qui naît joue `rise`, que `getBoundingClientRect` compte — l'espace sortait
  trop haut de 6px.
- **Le contenu se mesure sur le haut de l'espace, pas sur `scrollHeight`**,
  qui vaut au moins `clientHeight` et masque le manque d'un fil court (le bas
  du fil, lui, ignorait 5px de marges). Pour la même
  raison, `.thread` perd son `flex: 1` pendant que l'espace est posé (classe
  `tail-space`) : étiré, il ne changerait pas de taille et l'observer ne
  verrait rien grandir.
- **Un fond fabriqué ne lève pas l'ancrage doux.** Tant que l'espace a une
  hauteur, arriver au fond c'est revenir sur la bulle, pas demander à suivre :
  les deux levées par geste (`onMessagesScroll`,
  `releaseScrollCapOnPushAtBottom`) s'abstiennent sur `threadTailSpaceShown()`.
  Sans ça, remonter puis redescendre avant la réponse levait le plafond, et la
  réponse arrivée en bas d'écran poussait la bulle dehors. Une fois l'espace
  résorbé, le fond redevient réel et la levée reprend son sens. Le clic du
  bouton reste une levée explicite (il est d'ailleurs masqué tant que
  l'espace existe).
- **L'espace survit à la fin de la génération** (le retirer ferait redescendre
  la vue d'une réponse courte). Il part au prochain envoi, au changement de
  conversation (`openConversation`, retour à l'accueil) et quand on décoche le
  réglage, y compris dans un autre onglet. Un rechargement repart sans lui.
- **Replier une bulle user longue sous l'espace pose un plancher**
  (`min-height` de `#thread-tail-space`, `animateUserClamp`, ui.js). La vue y
  est au fond pile : à chaque frame du repli animé, le contenu raccourcit avant
  que l'observer ne regonfle l'espace, et le navigateur rabote `scrollTop`
  dans l'intervalle — la bulle glissait de 38px. Le plancher absorbe tout le
  repli et se lève à l'arrivée. Le dépli n'en a pas besoin : l'espace y fond,
  il ne manque jamais.

Vérification : section 8 de `.claude/skills/run-miaou/verify-autoscroll.mjs`,
sur le vrai chemin d'envoi et un flux SSE tenu chunk par chunk.

### Carte de question amenée à l'écran (`revealQuestionCard`, ui.js)

Une carte de la file de questions (`docs/mcp.md`, point 26) naît au bas du fil,
sous un voile qui assombrit le reste : hors de l'écran, il n'y aurait rien à
quoi répondre. À la pose, la vue y va donc **toujours**, plafond d'ancrage ou
lecteur remonté compris : carte entière si elle tient dans l'écran, calée sur son
début sinon (`questionScrollTop`, pure).

- **Par la descente maison** (`scrollToBottomAnimated`), jamais par
  `scrollIntoView({ behavior: 'smooth' })` : la ligne d'outil est peinte juste
  après la carte (`onEarlyAcks`) et passe par `scrollBottomCapped`, dont
  l'écriture de `scrollTop` coupait le défilement natif dès son départ (mesuré :
  carte à 2 458 px, écran de 610 px, vue immobile). Pendant la descente maison,
  `scrollBottomCapped` s'abstient.
- **À la frame suivante** : cette même ligne d'outil pousse la carte vers le bas
  après sa pose ; un saut immédiat (animations réduites) arriverait court.
- **Au rebranchement de l'écran**, rien : `attachGenerationToScreen` va au fond.
- **« Voir la question »** : tant que la carte n'est pas à l'écran
  (`questionCardOutOfView`), le bouton du composer prend cette forme
  (`.to-question`, posée par `syncScrollBottomBtn`) et y mène sans lever le
  plafond. Il passe au-dessus du voile avec le composer.
- **Le voile bloque les clics, pas la relecture** : molette et doigt posés dessus
  sont relayés au fil (`wireQuestionVeilScroll`), avec les suites d'un geste
  direct (descente abandonnée, plafond). Relais en JS et non `pointer-events:
  none`, qui rouvrirait les clics sur tout ce que le voile couvre ; l'élan du
  doigt y est donc refait à la main. Seule une molette encore annulable est
  relayée : lancée sur la carte, elle a déjà défilé le fil quand le voile la
  reçoit, et le geste compterait double.

Vérification : sections 12 à 14 de
`.claude/skills/run-miaou/verify-ask-confirmation.mjs`.

### Une seule bulle par réponse (`mergeAssistantTurns`)

Réglage actif par défaut. Un tour d'outils qui produit du texte est finalisé en
message assistant à part (`onToolTour`, main.js) et une bulle neuve s'ouvre
pour la suite ; s'y ajoutent les hôtes d'acks `_acksOnly` (piège 27). Le
réglage ne change RIEN au stockage ni à `expandThread` : il regroupe à
l'affichage les bulles assistant **contiguës dans le DOM**, et la première
(`assistantGroupLeader`, ui.js) porte l'en-tête et les actions du groupe
(`assistantGroup`). Points à ne pas défaire :

- **Une seule règle d'adjacence, lue des deux côtés.** Le CSS
  (`.msg.assistant + .msg.assistant`, chat.css) masque l'en-tête et le panneau
  de raisonnement des suites ; le JS remonte les `previousElementSibling`
  assistant. Tout ce qui s'intercale coupe le groupe pour les deux à la fois :
  bulle user (envoi, interjection, compte rendu d'agent), frontière de
  compaction, acks orphelins, carte de question MCP. Une bulle vive ouverte
  par `startAssistantMessage` rejoint donc la précédente dès sa naissance,
  sans code au point d'ouverture.
- **État lu sur la racine, pas dans les réglages** : `data-merge-turns="off"`
  quand décoché (`applyMergeTurns`, modèle `data-wide-tables`),
  `mergeTurnsEnabled()` côté JS. Basculer re-rend le fil
  (`rerenderCurrentThread`, ici comme dans le récepteur multi-onglets) : le
  raisonnement joint et la place de « Régénérer » en dépendent.
- **Raisonnement : la tête affiche celui du groupe.** Au rendu, `renderThread`
  joint (`joinReasoning`) les `reasoning` des messages du groupe dans le
  panneau de la tête, depuis la DONNÉE — un re-rendu ne joint jamais deux fois.
  En direct, le texte reçu par `onReasoning` est déjà le cumul de l'échange
  (`reasoningAcc`, api.js) : `renderReasoningNow` l'écrit tel quel dans la
  bulle vive ET dans la tête (`writeReasoningPanel`), sans jointure. Les deux
  formes coïncident parce que seul le message final persiste le raisonnement,
  cumulé : les messages de tour (`tourMsg`) n'en portent pas. Conséquence
  héritée : après une interjection, le cumul repart avec le raisonnement
  d'AVANT elle, donc le groupe qui la suit l'affiche aussi.
- **Copier / télécharger** concatènent les `dataset.raw` du groupe ; le
  téléchargement garde la trace d'outils de chaque tour, un seul en-tête.
- **« Régénérer » sur la tête du dernier groupe** (`syncLastAssistantActions`).
  La coupe ne change pas : `regenerateKeptLength` garde tout jusqu'au dernier
  message user, donc le groupe entier repart. « Continuer » reste dans le corps
  du dernier message, qui est seul à porter `truncated`.
- **Exports inchangés** : ils re-rendent depuis la donnée avec `EXPORT_CSS`
  (piège 22), une bulle par message comme avant.

### Rebranchement : le même chemin que le reload

`attachGenerationToScreen(gen)` rend l'historique via **`renderThread`** — le
chemin du reload, jamais une reconstruction dédiée. C'est l'invariant live=reload
du lot Q qui paie ici : la piste « chemin de rendu spécial » avait produit le
`.ack-shell` et une divergence à rustiner.

Une difficulté propre au vol : le fil d'une génération en cours se termine par
les acks du tour **sans l'assistant qui les clôt** (il n'existe qu'à `onFinal`).
`renderThread` rend les acks dans la bulle qui les **suit** ; sans suivant, il
retombe sur sa branche « acks orphelins » et les rend **nus, hors bulle**. D'où
la fonction pure **`splitTrailingAcks(thread)`** (testée QuickJS) : le corps part
au rendu normal, la queue est replacée dans la bulle vive.

`attachGenerationToScreen` restitue ensuite l'état du tour : le patienteur (posé
par `startAssistantMessage`) tient WAITING/TOOLS, et `streamInto(gen.partialContent)`
prend le relais s'il y a déjà du texte (il coupe le patienteur lui-même).

`detachGenerationFromScreen(gen)` met `gen.wrap = null`, arrête le patienteur et
annule les rendus throttlés en vol. **Rien d'autre — surtout pas d'abort.**

### Tout re-rendu du fil passe par `rerenderCurrentThread()`

Un `renderThread(currentThread)` nu détruirait la bulle vive et laisserait
`gen.wrap` sur un nœud orphelin — le stream écrirait dans le vide jusqu'à la fin
du tour, sans erreur visible. Les appelants qui reconstruisent `#thread` de fond
en comble (bascule de coloration, réglages, rehydratation) passent donc par
`rerenderCurrentThread()`, qui reprend le chemin d'attache s'il y a une
génération.

Exception légitime : `editUserMessage` et `regenerateResponse` gardent
`renderThread` nu — ils sont gardés par `if (sending) return`, qui signifie
précisément « la conversation affichée génère », donc le cas ne peut pas se
produire.

### Le patienteur reste mono-écran (piège 13)

`startWaiter`/`stopWaiter` pilotent deux timers de module : ce n'est pas un état
de génération, c'est un état d'**écran**. Règle : **seule la génération qui
possède l'écran pilote le patienteur.** On ne les multiplie pas, on ne les scope
pas par génération.

### La file d'interjections appartient à sa conversation (révisé X-1e)

`_pendingInterjections` est une **`Map<convId, items[]>`**, et `onInterjections`
comme `settleInterjectionQueue` la ciblent par **`gen.convId`** — jamais par
l'écran. Une génération détachée draine donc SA file, et laisse intacte celle de
la conversation affichée.

Ce fut d'abord un **état d'écran** (lot Q) : un tableau unique, gardé par
`genOwnsScreen`. Cohérent tant qu'une génération appartenait à l'affichage, ce
qui a cessé au lot T — et la question « qui va recevoir ce message ? » n'avait
plus de réponse stable, le destinataire changeant avec l'écran. Cf.
`docs/interjections.md` pour le constat de test et la table des quatre cas du
drain A.

Ce qui reste gardé par `genOwnsScreen` dans `onInterjections`, ligne par ligne :
les effets **DOM** (la bulle close, la bulle user peinte, le `wrap` neuf). Muter
le thread a lieu toujours — c'est la scission habituelle.

### Ce qu'une génération détachée perd, délibérément

- Les **blocs d'outils non-textuels** (`placeToolBlocks` : image/ressource
  renvoyée par un MCP). Ils sont éphémères par conception — jamais poussés
  dans le thread ni persistés — donc ni reconstructibles ni rendus au reload.
  Cohérent avec leur nature ; ce n'est pas une régression de T-1b.

## Générations qui DÉMARRENT sans écran : agents et réveil de parent (lot X-1)

Le lot X-1 ajoute deux générations qui démarrent sur une conversation non
affichée : celle d'un **agent** (`runAgentGeneration`, agents.js) et celle d'un
**parent réveillé en arrière-plan** (`runDetachedGeneration`). Elles réutilisent
tout ce qui précède — registre, abort ciblé, `persistGeneration`,
`projectThreadToMessages`.

**Elles démarrent sans écran ; elles ne restent pas sans écran.** X-1 les avait
écrites avec la seule moitié « données » des hooks (aucun `startAssistantMessage`,
aucun `streamInto`, aucun `placeToolAck`), sous la prémisse « un agent ne possède
jamais l'écran par construction ». Cette prémisse était fausse dans le lot même
qui l'écrivait : X-1 rend le fil d'un agent ouvrable (libellé cliquable, popover
d'inventaire, palette), et rien n'empêche de revenir sur un parent pendant que
son réveil tourne — c'est même le geste naturel quand l'agent vient de finir.

Le symptôme était un fil **muet** : `attachGenerationToScreen` rebranchait bien
`gen.wrap`, mais plus aucun hook ne peignait dedans. On voyait le partiel figé à
l'instant du rebranchement, puis un curseur qui clignotait jusqu'au bout. Aucune
donnée perdue (tout était persisté), donc un aller-retour montrait la réponse
complète — ce qui rendait le défaut facile à prendre pour un caprice d'affichage.
Second symptôme, même racine : leur `onEarlyAcks` drainait l'ack MCP de
`_pendingToolAcks` pour le copier dans le fil, si bien que le
`updateLastPendingToolAck` de leur `onEnrichLastAck` enrichissait une file vide.
`args`/`result` n'atteignaient jamais l'entrée persistée, donc
`ackHasInspectableDetail` répondait faux : **pas de loupe d'inspecteur dans un
fil d'agent, ni pendant ni après reload**.

### Les points d'écriture partagés (main.js)

Le correctif ne duplique pas les hooks de `dispatchSend` — ce serait le motif
« deux jeux de hooks corrects séparément qui divergent en silence ». Il factorise
les écritures qu'une génération sans moitié écran effectue, chacune appliquant la
scission du piège 28 (muter toujours, peindre si `genOwnsScreen`) :

| Fonction | Écrit | Peint si l'écran est possédé |
|---|---|---|
| `setGenPartialContent` / `setGenPartialReasoning` | `gen.partialContent` / `…Reasoning`, plus `gen.phase` via `setGenPhase` | `streamInto` / `setReasoning` |
| `setGenPhase` | `gen.phase`, `gen.phaseVariant` | `setComposerPhase` (placeholder du composer) |
| `pushGenToolAck` | entrée `tool-ack` dans `gen.thread` | `placeToolAck`, rend `{entry, node}` |
| `pushGenMessage` | message dans `gen.thread` | bulle, selon `kind` |
| `clearGenLiveBubble` | — | referme la bulle vive d'une sortie non nominale |

`pushGenMessage` a trois `kind`, qui se distinguent par ce qu'ils laissent dans
`gen.wrap` : `'assistant'` finalise et **rouvre** une bulle (le travail
continue), `'user'` insère une bulle utilisateur puis rouvre (interjection,
résultat d'agent réinjecté), `'final'` finalise **sans rouvrir** — la génération
se termine, et une bulle vive de plus resterait en attente de rien. Les deux
premiers laissent donc toujours `gen.wrap` sur une bulle vive, ce que le
rebranchement et les hooks suivants supposent.

`clearGenLiveBubble` couvre les sorties **sans `onFinal`** (stop utilisateur,
borne de tours épuisée, parent supprimé) : sans lui, la bulle vive resterait à
l'écran avec son patienteur en train de tourner pour un travail terminé. Il
retire la bulle si elle n'a jamais rien reçu, et la conserve si elle porte les
acks du tour interrompu — ceux-là sont dans le fil et doivent rester visibles.

Le registre des acks MCP peints avant leur round-trip est lui aussi factorisé
(`createEarlyAckRegistry` / `applyEarlyAckError` / `enrichLastEarlyAck`) :
`dispatchSend` en tenait un en closure, les chemins agents n'en avaient aucun.
La reprise vaut **même sans écran** — elle porte alors sur la seule donnée, qui
est ce qui est persisté et relu.

`dispatchSend` **garde ses propres hooks** : il en fait davantage à chaque point
(manifeste de contexte, affordances différées, carte de confirmation), et les
réécrire par-dessus ces helpers ferait perdre ce surplus.

**Ce qui reste délibérément non peint** : les blocs non-texte d'un outil distant
(image, ressource binaire). Ils ne sont ni poussés dans le fil ni persistés, donc
pas reconstructibles au reload — les peindre dans un fil d'agent affiché ferait
diverger live et reload sur un contenu que le second ne peut pas montrer. Cf.
« Ce qu'une génération détachée perd, délibérément » plus haut.

**Le point neuf, et il viole une prémisse de ce document** : `dispatchSend` part
toujours de l'écran (« un envoi part toujours de la conversation affichée, donc
on possède l'écran ici »). Le réveil d'un parent non affiché ne le peut pas.
D'où deux branches explicites dans `startParentWakeGeneration`, et un prédicat
nommé `parentThreadFor` pour la question dangereuse — `currentThread` (même
référence) si le parent est affiché, `projectConvMessages` sinon. Détail complet
dans `docs/agents.md`.

Un troisième hook rejoint `onInterjections` à la frontière de tour :
`onAgentResults`, sans garde `genOwnsScreen` — un résultat d'agent appartient à
la conversation, pas à l'écran.

### Deux boucles d'outils sur le même record (AZ-1)

Les appels d'un même lot s'exécutent l'un après l'autre (`await toolPromise`
dans la boucle d'api.js), mais deux boucles peuvent écrire le même record : un
agent et son parent sur une `res_` déléguée, deux générations d'une même
conversation. Un écrivain qui lit le cache session, attend `putResource`, puis
met le cache à jour laisse la seconde boucle lire la version d'avant et écraser
la première, sans erreur — reproduit le 2026-12-20 sur `_appendBlock`. Les deux
écrivains de contenu (`_editBlock`, `_appendBlock`) posent donc le cache AVANT
l'await, sans await entre la lecture et la mise à jour, et le remettent si
l'écriture échoue : l'append suivant prolonge la version déjà prolongée,
l'édition suivante se fait refuser sur une empreinte périmée. Détail :
`docs/tools.md`, « Édition par passages et empreintes ».

## Contexte d'exécution des outils (T-1c)

Un outil s'exécute **pour** une conversation et **dans** un Espace : ceux de la
génération qui l'a demandé, jamais ceux de l'écran. C'est le foyer le plus
insidieux du lot — il ne casse pas visiblement, il donne de **mauvaises
réponses**. Un `conv__get`, `files__list` ou `recall_attachment` lancé par la
génération de A pendant que l'écran affiche B répondait dans le référentiel de
B, herméticité des Spaces comprise : **violation silencieuse du piège 18**.

### Argument explicite, jamais une variable de module

Le contexte transite en **argument** (`ctx`) le long de la chaîne :

```
runConversation (toolExecContext, dérivé de h.gen)
  → callTool(name, args, ctx)
    → callInternalTool(toolName, args, ctx)
      → tool.handler(args, ctx)            ← ctx déjà normalisé
    → callDocsInflatedRemoteTool(…, ctx)
      → _resolveInflationRef(ref, ctx) → resolveHandleRecord(ref, ctx)
```

**Pourquoi pas une variable de module** posée autour de l'appel : trois handlers
sont `async` (`files__promote`, `resource__create`, `resource__from_result`).
Tout état de module relu **après leur premier `await`** verrait le contexte
d'une autre génération — le bug d'origine sous une forme plus difficile à
détecter. Avec un argument, le contexte est capté à l'entrée du handler et ne
peut plus bouger.

### `toolCtx(ctx)` : un seul point de lecture

Normalise et applique le repli sur l'état d'écran pour les appels **hors
génération** (drawer d'outils, tests). Subtilité : `convId: null` explicite est
une **valeur**, pas une absence — une génération sur une conversation pas encore
créée porte `null`, et retomber sur l'écran la ferait répondre ailleurs. D'où le
test sur `!== undefined`, jamais sur la véracité.

### Critère de complétude : une commande, pas une revue

`TOOLS` est un tableau littéral de fonctions flèches : un handler oublié
retomberait **silencieusement** sur la globale. Le critère est donc vérifiable :

```bash
grep -n "currentConvId\|activeSpaceId" src/js/tools.js   # → seulement toolCtx
grep -n "currentConvId\|activeSpaceId" src/js/api.js     # → rien
```

Les 19 gardes défensives `typeof X !== 'undefined' ? X : <défaut>` ont disparu
avec la conversion. Effet de bord favorable **et vérifié** : les handlers scopés
sont désormais couvrables par les tests purs — ce qu'ils n'étaient pas. Les
tests T-1c posent délibérément une globale d'écran **contradictoire** ; ils
échouent si un handler relit la globale (vérifié en injectant la régression).

### Le message système suit la même règle

`systemMessageParts(ctx)` (main.js) lit l'Espace par `toolCtx(ctx).spaceId`,
pas `activeSpaceId` : bloc Espace (description, bibliothèque, souvenirs de
l'Espace) et inclusion du prompt utilisateur (`spaceIncludesUserPrompt`). Il
lisait l'écran jusqu'au 2026-10-30, alors que la sélection MCP passait déjà par
`ctx` : un agent, un parent réveillé ou une conversation détachée de l'Espace A,
tournant pendant que l'écran affiche B, recevaient la description et les
souvenirs de B pendant que leurs outils agissaient sur A. Les appelants qui
servent l'écran (simulation et rejeu du manifeste) appellent sans argument et
retombent sur l'écran, ce qui est leur sujet. La bibliothèque est lue dans le
cache session, jamais purgé au switch : une génération ne naît que dans un
Espace activé pendant la session, donc le sien y est. Test QuickJS à écran
contradictoire dans `test-context.js`.

Même règle pour la ligne « Modèle : » du préfixe éphémère : `contextBlockParts`
/ `buildContextBlock` reçoivent `gen.model` de `dispatchSend` et de
`buildAgentApiMessages` (agents, parents réveillés), et ne retombent sur
`activeModel()` (le modèle de l'écran) que sans argument — simulation et rejeu
du manifeste. Corrigé le même jour : un agent ou une conversation détachée
s'annonçait sinon le modèle de la conversation affichée. Testé sous QuickJS en
stubant `Intl` le temps du test, `dispatchSend` par lecture de sa source.

## Titrage et résumé

- **`maybeTitle(gen)`** prend la génération : le besoin de titrage et le thread
  lui appartiennent, une génération détachée doit pouvoir titrer SA conversation.
  `gen.needTitle` figé au démarrage préserve le piège 9 — la globale d'écran ne
  gouverne plus rien ici.
- **`summarizeIfNeeded(id)`** refuse une conversation qui génère (`isGenerating`).
  Résumer un thread non stabilisé produirait un résumé d'état intermédiaire, et
  le `messageCount` enregistré empêcherait le vrai résumé plus tard. Vaut aussi
  pour la conversation qu'on **quitte** (`selectConv` → `settleConversation(leaving)`),
  et la passe de mémoire qui suit a la même garde
  — précisément le cas que ce lot rend possible.

## Vérification

`.claude/skills/run-miaou/verify-generations.mjs` — stub SSE **gaté par
conversation** (chaque requête est étiquetée par le `CONV-X` de son dernier
message user), ce qui rend N générations concurrentes pilotables : on tient A
ouverte, on navigue, on en lance une sur B, on libère dans l'ordre voulu.

Couvre les scénarios 1, 2, 3, 3bis, 4, 5 et 6 du brief.

Le **scénario 7** (relais lot J) vit dans `verify-multitab-sync.mjs`, qui a déjà
le montage à deux onglets : deux générations en vol sur deux conversations,
chacune verrouille SA conv chez le pair, et la fin de l'une ne libère pas
l'autre. Vérifié non vacuant en réinjectant le relais **scalaire** d'avant T-1 —
le test tombe alors sur la Map et sur le readonly du pair.

Deux pièges d'écriture, payés et consignés dans le script :

- **Les appels silencieux** (titrage, résumé) portent une TRANSCRIPTION en
  payload, donc le `CONV-X` de la conversation : sans les filtrer (`stream !==
  true`), ils sont étiquetés comme des générations et faussent tous les
  comptages.
- **Le tour d'outils doit être gaté AVANT `finish_reason`.** Sans ce gate, il
  partait immédiatement — donc avant le changement d'Espace — et l'outil
  s'exécutait alors que l'écran était encore dans le bon Espace : le scénario 4
  passait **même avec la régression réinjectée**. Vacuité constatée, puis
  corrigée ; le test échoue désormais bien sur les deux assertions quand
  `conv__list` relit la globale.

## Dette : `src/help.md`

T-1 change du **comportement visible par l'utilisateur** — quitter une
conversation ne l'interrompt plus, le bouton stop ne stoppe que ce qui est
affiché — donc la question du réflexe `help.md` se pose (cf. CLAUDE.md).

**Reportée à T-2 délibérément, et SOLDÉE là** : c'est le badge qui rend la
capacité *perceptible*. Documenter « ça continue en arrière-plan » alors
qu'aucun indicateur ne le montre aurait décrit une fonctionnalité invisible, et
un trou de doc se lit comme « impossible ». La section `interface` de
`src/help.md` couvre désormais les trois points (nuance sur le bouton stop,
« Plusieurs réponses à la fois », « Pastilles d'activité ») — cf.
`docs/badges.md`.

## Vérification

- **Vérification e2e — livrée** (`.claude/skills/run-miaou/verify-generations.mjs`).
  T-1 n'a pas de pixel à montrer : son critère est un invariant. Le scénario 4
  (deux générations concurrentes dans deux Espaces appelant chacune un outil
  scopé) est celui qui attrape le foyer 3 — **sans lui, T-1 serait vert et
  faux** ; les tests QuickJS de T-1c couvrent le contrat de `ctx` au niveau
  unitaire, mais **pas** le câblage bout-en-bout. Le relay multi-onglets est
  couvert à part (scénario 7 de `verify-multitab-sync.mjs`). Les files du tour
  sous deux générations concurrentes, outil async compris :
  `verify-tool-sink-cross-gen.mjs` (paragraphe suivant).

**Les registres pendants ont une file par boucle d'outils** (lot AZ-0a, 2026-12-19).
Ils étaient des singletons de module (`_pendingToolAcks`, `_pendingToolBlocks`,
`_pendingImageInjections`). Le scénario 3bis (deux générations libérées ensemble,
outils SYNCHRONES) ne les voyait pas diverger. Mais un outil interne ASYNC
(`js__eval`, `skills__read`, `docs__*`, `recall_attachment`…) laisse les traces
antérieures du tour dans la file pendant son await, et une autre génération qui
finissait son tour les vidait dans SON fil. Mesuré par une sonde à deux
conversations : acks de A persistés dans B, `tool_called` parasite et ack nu
dans A, blocs image d'un MCP de A peints dans B, injection d'image de A purgée
au démarrage de la boucle de B (perdue pour les deux modèles).

Mécanisme (tools.js) :
- `runConversation` crée une file par échange (`createToolSink()` :
  `{ acks, blocks, images }`), la passe dans le contexte d'exécution
  (`toolExecContext.sink`), et la remet à ses hooks (`onEarlyAcks`,
  `onToolAcks`, `onEnrichLastAck` reçoivent `sink`). Les hooks la vident par
  `drainToolAcks`/`drainToolBlocks`, et la boucle par `drainImageInjections`. Elle
  est fraîche à chaque échange : l'ancienne purge des injections au démarrage
  a disparu, puisque c'était elle qui détruisait l'image d'une autre génération.
- `callTool` et `callInternalTool` DÉSIGNENT cette file (`withToolSink`) pendant la
  partie synchrone de l'appel. `toolFail` et `toolAcks().push` y tombent donc
  sans paramètre, avant le premier await.
- Après un await, la désignation n'existe plus. Le code async pousse dans la
  file qu'il TIENT : `sinkOf(ctx)` à l'entrée du handler, `toolFailIn(sink, …)`,
  le `sink` passé aux lecteurs de docs.js, `opts.sink` de `_storeBlock`, le
  `sink` de `_appendBlock`, de `internResourcesFromResult` et de
  `callRemoteTool`. **Un oubli fait du bruit** : une poussée sans file
  désignée PENDANT qu'une boucle est ouverte (`_openToolLoops`) part dans la
  file globale avec une erreur console. Les verify qui exigent « aucune erreur
  console » l'attrapent.
- Hors boucle (drawer d'outils, tests, appels directs des verify), la file est la
  file globale historique (`GLOBAL_TOOL_SINK`). `getPendingToolAcks` &
  co. la lisent toujours. Les appels hors tour qui poussaient par accident dans
  cette file (aperçu de bibliothèque docx/pptx, image de description d'un PDF)
  passent désormais une file jetable.
- `placeToolAck` reçoit le nombre de blocs du tour (`liveBlocks`) au lieu de lire
  la file globale.

Vérification : `.claude/skills/run-miaou/verify-tool-sink-cross-gen.mjs` (acks, blocs
MCP, injection d'image, deux générations dont l'une attend un outil async ;
`--bare` pour les noms d'outils nus). Contre la file globale : 8 FAIL, témoin vert.
C'est ce script qu'il faut étendre si un nouveau canal de tour apparaît.

Un outil qui attend l'utilisateur (`asksUser`, `ask_confirmation`, lot AZ) vide
quand même son ack de SA file dès le retour synchrone de l'appel (`onEarlyAcks`),
comme un MCP. Ce n'est plus pour l'isoler d'une autre génération, la file y
suffit : c'est pour que l'ack soit dans `gen.thread`, peint et persisté
(`onQuestionPosed`), pendant une attente sans plafond. Corollaire dans `callTool` :
son règlement (ack neutre, intent) se fait au retour synchrone, sinon il
comparerait sa borne à une file que ce vidage a déjà remise à zéro.
