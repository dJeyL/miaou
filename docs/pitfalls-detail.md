# Pièges déjà payés — détail

Développement complet des pièges 1 à 24 résumés dans `CLAUDE.md`, invariants
transverses 16/18/21/24 compris. Les pièges **25 à 28** n'ont pas d'entrée ici :
ils vivent dans leur doc de domaine (`docs/tools.md` pour `js__eval` et la
matérialisation de ressource, `docs/interjections.md`, `docs/generations.md`).

À consulter avant de toucher au flux de conversation, au streaming, aux
résumés/titrage, à l'édition de message, au patienteur, au raisonnement, au
sélecteur de modèle, au KV cache, à l'herméticité des Spaces, à l'export
HTML, ou à la synchro multi-onglets.

## Sommaire

1. [Un seul message `role: 'system'`](#p1)
2. [Injection ≠ appel d'outil](#p2)
3. [Le résultat d'un outil n'est jamais affiché](#p3)
4. [Agrégation SSE par `index`](#p4)
5. [Pas de résumé sur conversation fraîche/avortée](#p5)
6. [Tombstones](#p6)
7. [Parsing défensif des résumés](#p7)
8. [Indicateur d'activité](#p8)
9. [Titrage robuste à la navigation](#p9)
10. [Arrêt du streaming, immédiat ou différé](#p10)
11. [Recherche historique](#p11)
12. [Édition d'un message utilisateur](#p12)
13. [Patienteur animé](#p13)
14. [Affichage du raisonnement (thinking)](#p14)
15. [Sélecteur de modèle (composer)](#p15)
16. [**Préservation du KV cache (Ollama)** — invariant transverse](#p16)
17. [Persistance des images jointes (content parts → descripteur)](#p17)
18. [**Herméticité des Spaces : un seul prédicat, partout** — invariant transverse](#p18)
19. [Recall d'image : ré-injection via message user synthétique](#p19)
20. [Résumé orphelin après suppression concurrente](#p20)
21. [**Export HTML standalone : un seul chemin string→HTML à risque** — invariant transverse](#p21)
22. [`EXPORT_CSS` ne suit PAS les évolutions de `chat.css`/`tools.css`/`composer.css`](#p22)
23. [Préviz HTML/SVG : la frontière est l'iframe sandbox](#p23)
24. [**Synchro multi-onglets : broadcast POST-commit, relecture APRÈS l'await** — invariant transverse](#p24)

<a id="p1"></a>

1. **Un seul message `role: 'system'`.** Jamais en empiler plusieurs : certains
   backends ne gardent que le premier. `buildSystemMessage()` concatène, dans
   l'ordre : `ROOT_SYSTEM_PROMPT` (constante build-time enchaînant les
   doctrines racine — la liste fait foi dans sa définition, tools.js, et n'est
   pas recopiée ici : la copie qu'on en tenait comptait « huit » doctrines et en
   avait perdu trois — injectée inconditionnellement) ; puis le prompt
   système utilisateur (persona/préférences, éditable en paramètres).
<a id="p2"></a>

2. **Injection ≠ appel d'outil.** L'injection de résumés est du *texte* mis dans
   le message système par MIAOU (recherche locale). Les `tool_calls` sont
   déclenchés par le **modèle**. MIAOU n'appelle jamais d'outil de lui-même.
<a id="p3"></a>

3. **Le résultat d'un outil n'est jamais affiché.** C'est une donnée
   intermédiaire (`role: 'tool'`, `tool_call_id` exact) renvoyée au modèle. La
   boucle `runConversation` (`api.js`) va **toujours jusqu'au `finish_reason:
   'stop'`** avant d'afficher quoi que ce soit. Borne : `MAX_TURNS` tours (pas
   une borne sur le nombre d'outils — tous les `tool_calls` d'un tour sont
   exécutés dans ce tour). **Borne de répétition par échange** : `callCounts`
   (clé `toolRepeatKey` : le nom et les arguments, clefs triées, sans les
   champ de traçage `miaou_intent`, → compte) refuse un appel
   identique au-delà de `TOOL_REPEAT_MAX` (storage.js, 20) — deux appels du même
   outil avec des arguments distincts (ex. deux `memory__create`) sont comptés
   séparément. Le refus laisse une trace dans le fil : ack `tool_failed` rouge
   poussé par `pushRepeatLimitAck` (tools.js) + enrichissement standard — sans
   lui, aucun handler ne tournant, l'appel serait totalement invisible.

   **C'était un court-circuit SEC jusqu'au 2026-09-22** : le premier appel
   identique répété était refusé. La clé traitait ainsi tout outil comme une
   fonction PURE du temps de l'échange — faux de tout ce qui observe un état
   vivant (`agent__status` d'abord, mais aussi la relecture d'une conversation
   qu'un agent écrit, ou une re-vérification MCP). Pour ces outils, réappeler à
   l'identique EST le geste correct et **aucun autre geste ne l'exprime** : les
   arguments sont les mêmes par définition. Le refus était donc inatteignable
   par la voie légitime, et son message (« déjà fourni plus haut… ne redemande
   pas ce contenu ») **mentait au modèle sur l'état du monde**, le poussant à
   rapporter un statut périmé plutôt qu'à re-sonder. Aucun blocage utile n'avait
   été observé en usage réel. Ce qui reste est le seul filet qui était vraiment
   payant : contre le modèle qui BOUCLE. La borne est donc calibrée très
   au-dessus de tout sondage plausible et très en dessous de `MAX_TURNS` (100) ;
   un test garde cet ordre de grandeur, une borne rabaissée au voisinage d'un
   sondage rétablissant le défaut d'origine.

   **Le compteur se vide quand un message UTILISATEUR entre en cours d'échange**
   (drain d'interjections, api.js) : la borne compte une boucle du modèle laissé
   à lui-même, et une interjection est l'utilisateur qui reprend la main — ce
   qu'il demande peut légitimement passer par un outil déjà sollicité. Les
   **résultats d'agent** drainés juste après ne vident RIEN, délibérément : c'est
   une injection machine, pas un geste utilisateur, et un parent qui réveille des
   agents en série se redonnerait sinon un budget à chaque livraison — soit
   exactement la boucle visée.
<a id="p4"></a>

4. **Agrégation SSE par `index`.** Les `tool_calls` arrivent fragmentés :
   agréger strictement par `tcDelta.index`, ne jamais parser
   `function.arguments` avant la fin du stream, reprendre le `tool_call_id` exact.
   `onToolTour(content)` reçoit le contenu textuel du tour. S'il est non vide,
   l'UI le finalise dans sa propre bulle (persistée dans `currentThread`) et
   ouvre une nouvelle bulle pour le tour suivant ; s'il est vide, elle efface
   le live et repose le patienteur (`resetAssistant`). `wrap` est déclaré
   `let` dans `dispatchSend` pour permettre cette réaffectation.
<a id="p5"></a>

5. **Pas de résumé sur conversation fraîche/avortée.** Ne résumer (en sortie ou
   au backfill) que si `hasSubstance()` : **≥1 message user ET ≥1 assistant** au
   contenu non trivial (≥8 car.). Le but est d'écarter une conversation à peine
   née ou sans vraie réponse, **pas** d'exiger plusieurs allers-retours — le
   seuil initial ≥2/≥2 (conception d'origine) excluait à tort les
   conversations courantes en 1 Q/R (symptôme : « une seule entrée dans
   miaou-summaries »). Pas de `beforeunload` (non fiable). Le backfill
   (`runBackfill`) s'auto-garde sur la **présence d'URL** seulement (pas sur
   `configured`, qui exige une clef), pour couvrir les endpoints sans auth.

   **Quand le résumé part : le timer d'inactivité.** Le piège ci-dessus dit
   *quoi* résumer ; le déclenchement est une question distincte, et il a coûté
   deux bugs. `armIdleSummaryTimer` (main.js, `IDLE_SUMMARY_MS` = 60 s) résume
   `currentConvId` après une minute sans activité. La règle qui gouverne son
   câblage : **la portée du réarmement est la portée de ce qui est résumé.**
   Le réarmement a été document-wide un temps — trois listeners sur `document` —
   et le timer devenait alors inatteignable : n'importe quel clic ailleurs dans
   l'application (réglages, recherche d'historique, carte MCP, onglet de Space,
   repli d'un ack) le repoussait de 60 s, si bien qu'une session passée dans
   l'UI périphérique avec une conversation ouverte derrière ne produisait jamais
   son résumé. `wireIdleSummaryActivity` n'écoute donc que trois surfaces — le
   composer, le fil de messages (en délégation : les zones éditables d'un
   message en cours d'édition naissent sans listener propre) et le titre.
   Les changements de conversation ne passent pas par ce câblage :
   `selectConv`, `newConversation` et `pickSpace` appellent le réarmement
   directement, après avoir résumé celle qu'ils quittent — d'où l'importance
   que `selectConv` reste le **point d'entrée unique**, y compris pour les liens
   d'ack `conv_ref`. S'ajoute `visibilitychange → hidden`, seul moment où l'on
   sait que l'utilisateur cesse de regarder, et seul qui échappe au throttling
   des timers d'arrière-plan.

   Vérifié par `.claude/skills/run-miaou/verify-idle-summary.mjs` (backend
   stubé, résumé/titrage distingués par le prompt système) : le timer
   tire seul sans aucune interaction, un clic en drawer ne le repousse plus,
   taper dans le composer le repousse toujours, et les trois autres chemins de
   déclenchement partent. Le cas où **rien** ne part malgré l'inactivité a son
   propre script, `verify-idle-summary-stalled.mjs` : une génération bloquée sur
   un stream qui ne se termine jamais laisse `isGenerating()` vrai, et
   `summarizeIfNeeded` sort à sa première garde à chaque cycle — c'est le
   symptôme aval du piège 10 (chien de garde d'inactivité), reproduit ici bout
   en bout.
<a id="p6"></a>

6. **Tombstones.** Supprimer un souvenir pose `suppressed: true` **en conservant
   les données du résumé** (titre, texte, mots-clés, messageCount) — ça ne
   supprime pas la conversation. Une tombstone **compte comme une entrée
   présente** : elle empêche le re-résumé, et recherche/outils ignorent les
   entrées `suppressed`. « Ré-autoriser » retire le flag → **retour instantané à
   l'état d'avant** si les données sont conservées ; sinon (tombstone legacy sans
   données, ou résumé jamais généré) l'UI régénère avec un loader inline sur
   l'item (`restoreSummaryItem`, ui.js) et ne retombe sur la suppression de l'entrée
   (→ candidate au backfill) qu'en cas d'échec.
<a id="p7"></a>

7. **Parsing défensif des résumés.** Le modèle enrobe parfois son JSON de fences
   ```` ```json ````. `parseSummaryJSON` nettoie puis `JSON.parse` ; en cas
   d'échec → `null`, abandon silencieux, aucune erreur affichée.
<a id="p8"></a>

8. **Indicateur d'activité** via `bgActivityStart/End`. Chaque tâche est un
   JETON rendu par `bgActivityStart(label)` et repassé à `bgActivityEnd(task)` ;
   le libellé affiché est celui de la plus récente ENCORE EN COURS
   (`bgActivityCurrentLabel`, utils.js). Un compteur avec un libellé unique ne
   gérait pas les chevauchements : une vérification MCP éclair lancée pendant
   un long résumé laissait son libellé affiché jusqu'à la fin du résumé.
   **Toujours encadrer par `try/finally`** pour que `bgActivityEnd(task)` passe
   même en cas d'erreur. En pratique, passer par la mécanique réutilisable
   `runBackgroundTask(label, fn)` (main.js) : elle encadre une tâche LLM
   silencieuse par l'indicateur + try/finally + échec silencieux (retourne
   `null`). Titrage (`maybeTitle`) et résumé (`summarizeIfNeeded`) en sont deux
   clients. Le backfill l'enveloppe une fois et met à jour SON libellé
   (`résumés n/N`) par le `setLabel` que `runBackgroundTask` passe à `fn` —
   jamais le libellé de la dernière tâche démarrée.
<a id="p9"></a>

9. **Titrage robuste à la navigation.** `maybeTitle` fige `convId`/`thread`
   avant l'appel asynchrone ; au retour, `applyGeneratedTitle` écrit toujours en
   storage + liste, mais ne touche la barre du haut / le `<title>` que si on est
   **encore** sur cette conversation. Le titrage et le résumé tournent en
   arrière-plan (fire-and-forget) : envoi (1ʳᵉ Q/R) → titrage ; sortie de
   conversation → résumé+mots-clés ; démarrage → backfill des non-résumées.
   **Pas de titre provisoire** : tant que le titrage n'a pas abouti, la
   conversation s'affiche « Nouvelle conversation » **partout** — sidebar
   (fallback `c.title || 'Nouvelle conversation'`) et barre du haut (placeholder
   CSS `.conv-title-edit:empty::before`). Ne pas réintroduire de titre tronqué
   du 1ᵉʳ message (hétérogène : il n'apparaissait que dans la barre du haut).
   **`needTitle` : gating à un coup, par conversation.** `maybeTitle` retourne
   immédiatement si `!needTitle`, et le remet à `false` dès qu'il se déclenche
   — un seul essai de titrage automatique par conversation. Trois points
   posent `needTitle` : `ensureConversation` (nouvelle conversation, `!manualTitle`
   si un titre a été saisi à la main avant le premier envoi), `resetToEmpty`
   (toujours `false`), et `openConversation` (réouverture — doit valoir
   `!conv.title`, **pas** `false` inconditionnel : sinon toute conversation
   restée sans titre — stream avorté, réponse sous le seuil `hasSubstance`
   de 8 caractères — reste bloquée sans titre pour toujours, même après
   édition du premier message ou envoi d'un tour supplémentaire, puisque
   `maybeTitle` ne se redéclenchera jamais). Bug payé une fois (fix :
   `needTitle = !conv.title` dans `openConversation`).
   **Régénération manuelle (`regenerateTitle`, bouton topbar).** Chemin
   distinct de `maybeTitle` : ignore `needTitle` (peut retitrer une
   conversation déjà titrée, manuellement ou automatiquement), verrouille le
   titre en lecture seule pendant l'appel (`setTitleEditable(convId, false)`),
   et réutilise `applyGeneratedTitle`/`runBackgroundTask` comme `maybeTitle`.
   Ne touche pas à `needTitle` — un titrage auto ultérieur reste possible
   seulement si la conversation était encore sans titre (cas très rare une
   fois la régénération manuelle appliquée, puisqu'elle pose toujours un titre
   si l'appel réussit).
   **La matière à titrer est une donnée, et la sortie est contrôlée.** Passée
   nue en message user, la demande « Lance 4 agents… » se lisait comme adressée
   au modèle de titrage, qui a répondu « Je suis désolé mais je ne peux pas
   lancer un agent » — tronqué à 60 caractères, c'est devenu le titre — et une
   autre fois un morceau de JSON d'appel d'outil (mesuré le 2026-09-30).
   `titleSubjectMessage` la balise (`<demande>`, `<conversation>`) avec la
   consigne de ne pas y répondre ; c'est dans le message user et non dans
   `TITLE_PROMPT`/`EARLY_TITLE_PROMPT`, dont le texte est gelé par test.
   `normalizeTitle` rejette (rend `''`) une sortie qui commence en JSON ou
   dépasse `TITLE_MAX_WORDS` mots : les appelants traitent déjà `''` comme un
   échec — le titre provisoire reste, et le titrage de fin d'échange sert de
   filet au titrage précoce.
<a id="p10"></a>

10. **Arrêt du streaming, immédiat ou différé.** `streamCompletion` ouvre un
    `AbortController` posé sur `gen.abort` (T-1a, un seul à la fois — écrasé
    sans risque d'un tour au suivant) **seulement pendant la durée de son
    `fetch`** : remis à `null` dans son `finally`. `abortStream(convId)`
    (main.js) distingue donc deux cas : `gen.abort` présent → `.abort()`
    immédiat, `AbortError` **avalé** côté `streamCompletion`, contenu déjà reçu
    retourné avec `aborted: true` (pas de rollback) ; `gen.abort` absent (tour
    d'outils en vol — MCP distant, `js__eval`…, cf. piège 25) → rien à annuler
    dans l'instant, on pose `gen.stopRequested = true`. `runConversation`
    court-circuite sur `result.aborted` **avant** de traiter/relancer un tour ;
    il consulte aussi `gen.stopRequested` à la **frontière de tour** (après les
    tool results du tour courant, avant la relance) et sort par le même chemin
    — l'outil déjà en vol va jusqu'au bout (jamais interrompu en plein appel),
    seul le tour suivant ne part pas, ni les appels restants du tour (relecture
    A6 : garde avant chaque appel, `TOOL_NOT_RUN_AFTER_STOP`). Côté UI, le bouton du composer fait
    office de stop pendant le stream (`onSendBtn()` → `abortStream()`,
    `setComposerStreaming(on)` bascule `.streaming`/icônes `.ic-send`/
    `.ic-stop`) ; pendant l'attente d'un stop différé, `setStopping(true)`
    **désactive** le bouton et pulse `.ic-stop` (infobulle : « Arrêt en cours… »)
    — un reclic ne doit pas sembler sans effet, il doit être impossible.

    **Chien de garde d'inactivité (2026-09-01).** Le même `AbortController`
    porte une seconde cause d'arrêt : `STREAM_IDLE_TIMEOUT_MS` (storage.js, défaut 90 s, configurable par
    `stream_idle_timeout_s`)
    borne un flux qui se tait trop longtemps. C'est un timeout d'**inactivité**,
    pas de durée totale — armé avant le `fetch`, réarmé à **chaque chunk reçu** :
    une génération légitime peut streamer indéfiniment tant qu'elle produit
    quelque chose. Il couvre les DEUX phases (connexion et flux) ; l'armer
    seulement après `res.body` laissait ouvert le cas d'un endpoint qui accepte
    la connexion puis ne répond jamais.

    Sans lui, une connexion perdue **sans FIN TCP propre** (bascule Wi-Fi, VPN,
    backend tué) laisse `reader.read()` en attente pour toujours : le `finally`
    de `runGenerationFromCurrentThread` n'est jamais atteint, donc
    `unregisterGeneration` non plus — la génération reste dans
    `_activeGenerations` indéfiniment et `isGenerating()` reste vrai. Tout ce
    qui en dépend se bloque en silence ; le symptôme payé en prod était une
    conversation **jamais résumée pendant des heures** (`summarizeIfNeeded`
    sortait à sa garde `isGenerating` à chaque cycle), sur un onglet au premier
    plan et une machine qui ne dort pas. `streamCompletion` était le seul appel
    réseau non borné de la base — `silentCompletion`, `fetchModels` et l'appel
    MCP bornaient déjà le leur.

    **Expiration = question, plafond = coupure (modale de silence, 2026-10-13).**
    L'expiration d'une période ne coupe plus d'office : `watchdogExpiryAction`
    (api.js, pur) décide. Une conversation **racine** reçoit des hooks
    `onStall`/`onStallEnd` (`stallHooksFor`, stall.js — dérivés de la génération
    dans `runConversation`, jamais passés par l'appelant : l'envoi ET le parent
    réveillé les obtiennent sans liste de call-sites, un agent jamais) ; la
    modale demande « Attendre » ou « Abandonner » SANS toucher au `fetch` en vol
    — c'est ce qui rend l'attente possible. « Attendre » (ou Escape) réarme une
    période, sans limite de nombre : un utilisateur présent attend autant qu'il
    veut. Du trafic (en-têtes, chunk) remet le compte à zéro et retire la ligne
    sans réponse ; une réponse arrivée après est ignorée.

    La borne DURE est le **plafond**, `STALL_CEILING_PERIODS` périodes
    (storage.js) : une ligne de modale restée sans réponse abandonne d'elle-même
    au bout de ce délai après son apparition, et un agent (pas de modale) attend
    en silence puis est coupé au même compte de périodes d'affilée. Sans
    plafond, une modale laissée devant une fenêtre désertée recréerait
    exactement le bug ci-dessus — génération jamais désenregistrée, conversation
    jamais résumée. « Tout appel réseau reste borné » tient donc toujours, par
    une seule définition. Une question qui lève ou rejette vaut abandon : la
    borne ne dépend pas de l'interface qui la pose.

    La modale est un `<dialog>` natif (`showModal()` : page inerte, focus piégé,
    top layer), une ligne par conversation bloquée avec son compte à rebours ;
    les touches n'en sortent pas (`stopPropagation`), sans quoi les raccourcis
    globaux agiraient dessous. Une ligne d'un autre Espace porte son nom :
    exception sanctionnée au piège 18, comme les toasts. Dans une fenêtre sans
    focus, elle allume la pastille d'icône (cf. `docs/pwa.md`), état diffusé aux
    autres fenêtres (`stall-attention`, `docs/multitab-sync.md`).

    La coupure emprunte le chemin d'un Stop (`aborted: true`, contenu partiel
    conservé, pas de rollback) et se distingue par `stalled`, propagé dans le
    **meta** de `onFinal` — jamais dans le sentinel, qui reste `'aborted'` pour
    tous les consommateurs existants. Seul l'affichage s'en sert
    (`showComposerError`) : sans ce signal, un flux mort serait indiscernable
    d'un arrêt volontaire, et l'utilisateur croirait le modèle fautif.

    **Vérification.** Le risque de ce garde-fou n'est pas qu'il manque son
    coup, c'est qu'il coupe une génération saine : la borne existe pour la
    connexion morte, pas pour la lenteur.
    `.claude/skills/run-miaou/verify-stream-watchdog-nominal.mjs` tient donc le
    contre-exemple — flux volontairement lent (chunks toutes les 400 ms sur
    ~4 s) avec le watchdog raccourci à 1 s : chaque chunk le réarme, rien ne
    doit être interrompu. Le symptôme aval, lui, est couvert par
    `verify-idle-summary-stalled.mjs` (cf. piège 5), qui reproduit la
    conversation jamais résumée derrière une génération bloquée — sans répondre
    à la modale, donc libérée par le plafond. `verify-stall-dialog.mjs` tient la
    modale : page inerte et raccourcis bloqués, reprise du flux qui la ferme
    stream encore en vol, Escape et « Attendre » répétés, abandon (partiel
    gardé), plafond, deux lignes dont une d'un autre Espace, agent sans modale
    coupé au plafond, et pastille d'icône entre deux fenêtres.
<a id="p11"></a>

11. **Recherche historique.** Filtre persistant module-level `convSearchFilter`
    (ui.js), appliqué par `renderConvList()` — dont la **signature reste sans
    argument** exprès, pour que tous les appelants existants (sélection, maj
    arrière-plan) le respectent sans le savoir. `searchConversations(q)` renvoie
    un prédicat (sous-chaîne sur le titre **ou** `scoreSummary >= 1` sur le
    résumé non-tombstone) ou `null`. Les en-têtes de section vides disparaissent
    car émis à la volée sur la liste déjà filtrée. Après `clearConvSearch`, on
    `scrollIntoView` la `.conv.active` (elle peut être très ancienne et hors
    écran une fois la liste complète restaurée).
<a id="p12"></a>

12. **Édition d'un message utilisateur.** `sendMessage` et `editUserMessage`
    partagent **un seul cœur** : `runGenerationFromCurrentThread()` (recherche
    mémoire sur le dernier message user + bannière + dispatch). Ne pas dupliquer
    la logique mémoire/outils. `editUserMessage(index, text)` **tronque**
    `currentThread` après l'index, remplace le contenu, **persiste avant** de
    relancer (sinon un reload à mauvais moment laisse un thread incohérent), puis
    relance par ce cœur. L'index est **recalculé au clic** (`msgIndex` = position
    du `.msg` dans le thread, 1:1 avec `currentThread`), jamais figé au rendu.
    Édition bloquée tant que `sending` (garde dans `onEditMsg`/`enterEditMode`).
    `sendMessage` ET `editUserMessage` passent par `resolveSend(literal)` (async) :
    **chemin UNIQUE** de détection/injection de slash-commande skill (cf.
    `docs/skills.md`), invoqué des deux entrées, pas de double implémentation. Un
    slug invalide à l'édition **n'altère pas le thread** (résolution AVANT
    troncature) : la bulle reste en mode édition. `editUserMessage` **retourne**
    le message d'erreur (au lieu de l'afficher) → `commitEdit` l'affiche **sous la
    zone d'édition** (`.msg-edit-error`), pas sous le composer ; l'erreur s'efface
    à la frappe et la validation réussie reconstruit la bulle. Côté composer,
    l'erreur du composer est levée par tout envoi effectif (`clearComposerError`
    dans `sendUserText`). La textarea d'édition et la bulle restaurée par
    `cancelEdit` sourcent **`displayText`** (littéral), jamais le `content` baké —
    sinon fuite du corps de skill (issue corrigée).
<a id="p13"></a>

13. **Patienteur animé.** Remplace le caret pendant l'attente : un point qui
    pulse (`.waiter-dot`, demeure) + un mot court tiré au hasard sans répéter le
    précédent (`pickWaiterWord`, fondu via `.waiter-word.fade`). `startWaiter`
    pose le markup et lance la rotation ; `stopWaiter` nettoie **les deux
    timers** (`_waiterRotate` l'interval, `_waiterFade` le timeout de mi-fondu)
    — sinon fuite ou changement de mot après coup. Posé en WAITING
    (`startAssistantMessage`) et à la reprise après un tour `tool_calls`
    (`resetAssistant`). Coupé net dès le premier delta `content` (`stopWaiter` en
    tête de `streamInto`) : **jamais patienteur + contenu en streaming
    simultanés**. Le `cursor-blink` reste, lui, le caret de frappe **pendant** le
    streaming — ne pas confondre les deux. La transition CSS `.waiter-word`
    (.28s) doit matcher le délai du `_waiterFade` (280 ms).
<a id="p14"></a>

14. **Affichage du raisonnement (thinking).** Détection **par observation
    directe** du delta, jamais via `reasoning_effort` : `reasoningDelta(delta)`
    (api.js) lit `reasoning` / `reasoning_content` / `thinking` et renvoie la
    string (**`''` = présence**, capacité détectée) ou `null` (champ absent).
    Agrégé à part dans `streamCompletion` (jamais traité comme du content),
    relayé en live par `onReasoning(full)`, accumulé entre tours via
    `joinReasoning` (un tour `tool_calls` raisonne avant l'appel : **flush dans
    `reasoningAcc` avant d'exécuter l'outil**, pas de parallèle), puis passé à
    `onFinal(content, reasoning)`. Persisté dans un **champ séparé** du message
    (`reasoning`, à côté de `content`) ; `buildMsg`/`assistantHead` le
    re-rendent au reload sans recalcul. UI : icône dans la barre `.meta`
    (révélée par `setReasoning` à la **première substance non vide** — un
    raisonnement `''` ne révèle rien), `toggleReasoning` déplie le bloc
    `.reasoning` (mono, atténué, replié par défaut). Le bloc survit à
    `resetAssistant`/`finalizeAssistant` (ils ne touchent que `.body`).
    **Écart assumé au brief §3** : l'icône est dans l'en-tête du message (au-
    dessus du patienteur), pas littéralement « à côté », pour un seul mécanisme
    de pliage valable en live comme au reload.

    **`delta.content` n'est pas toujours une string.** vLLM et Mistral servent
    un **tableau de parts**, dont `{type:'thinking', thinking:[{text}]}` porte le
    raisonnement et `{type:'text', text}` la réponse. Concaténer ce tableau
    produit « [object Object] » répété avant la vraie réponse, et un curseur
    clignotant au lieu des mots qui défilent pendant le raisonnement — observé
    sur `mistral-medium-3.5`. `.claude/skills/run-miaou/verify-vllm-reasoning.mjs`
    sert la **même** conversation dans les deux formes, vLLM puis Ollama : le
    chemin historique est le contre-exemple, sans lequel le test passerait sur
    un parseur qui aurait cassé l'ancienne forme en réparant la nouvelle. Il
    vérifie en outre ce que les tests QuickJS ne peuvent pas voir — que le
    raisonnement **défile en direct** (plusieurs états croissants observés
    pendant le stream, pas seulement l'état final).

    Le **repli** du bloc à l'export a son propre script,
    `verify-reasoning-collapse.mjs` : cliquer le corps du raisonnement (pas
    seulement l'en-tête) doit le replier, via l'imbrication
    `<details><summary>…contenu…</summary></details>` — le même motif que les
    outils, et la seule façon d'obtenir un repli dans un export **strictement
    zéro-JS**.
<a id="p15"></a>

15. **Sélecteur de modèle (composer).** Deux notions **strictement séparées** :
    le *modèle par défaut* (`settings.model`, global) et l'*override de
    conversation* (`conv.model`, par conversation, en mémoire via
    `currentConvModel`). `activeModel()` (main.js) résout l'un **ou** l'autre,
    jamais les deux mélangés ; c'est lui qui alimente `dispatchSend` (modèle
    propagé par `runConversation({ model })` → `streamCompletion` `o.model ||
    cfg.model`) et le champ `model` du message assistant produit. Le modèle ne voyage
    jamais sans son **serveur** : `conv.serverId` / `currentConvServerId`,
    résolus avec lui par `targetForConv(convModel, convServerId)`, qui rend
    `{server, model, lost}`. `activeTarget()` en est la version d'écran
    (`activeApiServer()` et `activeModel()` en sont les moitiés),
    `targetOfConv(conv)` la version d'un record, et `gen.server` celle d'une
    génération. Le serveur PAR DÉFAUT est `defaultApiServer()` : point de départ
    des nouvelles conversations, et rien d'autre.
    **Une tâche de fond suit son objet**, serveur compris : titrage automatique
    et étiquetage d'étapes, la génération ; résumé, rattrapage des étapes,
    agent, réveil, le record de la conversation ; retitrage manuel, compaction,
    description de fichier, « le saviez-vous », l'écran, capturé au lancement.
    Avant le 2026-12-22, `conv.model` n'était qu'un nom et le serveur un réglage
    global : rouvrir une conversation envoyait son modèle au serveur d'une
    autre, un changement de serveur détournait les tours suivants d'une
    génération en cours, et le résumé d'une conversation quittée partait vers le
    serveur du moment (donc, d'un serveur local, vers un hébergeur).
    **La paire se fige à l'envoi** (`pinScreenTarget`), même sans choix
    explicite. Figée contre le DÉFAUT, pas contre l'utilisateur : un choix dans
    le composer la remplace aussitôt sur le record (`setConvModel`), et `persistGeneration` ne la recopie que si le record n'en porte
    pas, pour ne pas écraser un choix fait pendant la génération. Une
    conversation d'avant, à `model` sans `serverId`, retrouve son serveur par sa
    dernière réponse (`inferServerId` : même modèle, nom porté par un seul
    serveur), sinon le défaut ; sans `model`, elle suit le défaut jusqu'au
    prochain envoi. Serveur supprimé (`lost`) : paire par défaut ENTIÈRE, et
    `toastConvServerMissing` à l'ouverture. Non-régression :
    `verify-conv-server.mjs` (deux serveurs factices, destination de chaque
    appel lue au réseau ; 14 rouges sur le code d'avant).
    `currentConvModel` est remis à `''` par `resetToEmpty` (nouvelle conv →
    défaut), restauré par `openConversation`, persisté par `setConvModel` et
    `persistCurrent`. Liste des modèles **mise en cache pour la session**
    (`_modelsById`, ui.js — une entrée `{ id, stamp, models, error, pending }`
    par **id de serveur**, jamais par URL : deux serveurs peuvent partager une
    URL et ne différer que par la clef d'API, avec des listes de modèles
    distinctes ; `stamp` est l'empreinte `url + '\n' + key` au moment du fetch,
    et une entrée dont le `stamp` a changé est invalidée — l'id survit à
    l'édition d'une carte, la liste de l'ancien endpoint ne doit pas). **Un seul
    `/models` par session et par serveur**, pas de re-fetch à chaque ouverture du
    dropdown. Lecture de rendu via `_modelsEntryOf(server)` (ne crée pas
    d'entrée, ne ressuscite pas une liste obsolète), création/actualisation via
    `_modelsEntry(server)`. Vérifié par
    `.claude/skills/run-miaou/verify-models-cache-key.mjs` : `/models` y est
    stubé pour répondre **selon la clef d'API**, donc deux serveurs partageant
    une URL et ne différant que par elle doivent voir chacun leur liste — la
    clef de cache est l'identité, pas un attribut commode. Le script couvre aussi
    l'invalidation par `stamp` (éditer une carte : même id, autre clef) et
    l'absence de refetch en boucle. Le sélecteur est **multi-serveurs**
    (2026-08-21) : il liste les modèles de TOUS les serveurs non désactivés
    (`listSelectableApiServers`, storage.js — prédicat unique `!disabled && url`),
    regroupés par serveur (`.model-group`, en-tête affiché seulement s'il y a
    plus d'un serveur — à un seul serveur, apparence historique inchangée). Le
    serveur actif est prefetché au démarrage (`prefetchModels`) ; les AUTRES sont
    interrogés **à l'ouverture du menu** (`loadAllServerModels`, en parallèle,
    re-rendu à l'arrivée) — pas N requêtes au boot si le menu n'est jamais ouvert.
    Choisir un modèle d'un autre serveur ne change que **cette conversation**
    (`pickComposerModel(m, serverId)` → `setConvModel(m, serverId)`) — décision du
    2026-12-22, qui remplace celle du 2026-08-21 (bascule du serveur global). Le `✓` porte sur le
    **couple** (serveur actif, modèle courant) : un même nom de modèle exposé par
    deux serveurs ne coche que celui en usage. Un serveur dont `/models` échoue
    reste visible avec une ligne d'état `.model-group-note.is-error` cliquable
    (`retryServerModels`, force le re-fetch) ; les modèles ajoutés à la main de ce
    serveur restent proposés sous cette ligne. **La liste du menu est réécrite
    en entier à chaque arrivée de liste** (et à chaque retry), jamais le champ de
    filtre posé au-dessus d'elle hors de la zone qui défile
    (`composerModelMenuSkeleton`) : `renderComposerModelOptions`
    est donc un **shell d'ancrage** autour de `renderComposerModelOptionsInner`
    — il mémorise le décalage VISUEL de la ligne active (`offsetTop - scrollTop`
    de la liste)
    avant réécriture et le restaure après, sinon `scrollTop` retombe à 0 et la
    ligne active disparaît sous le pli pendant les chargements. Préserver le
    décalage, pas seulement la visibilité : des groupes s'insèrent AVANT la ligne
    active, un simple `scrollIntoView` ferait glisser la liste sous le curseur.
    Repli sur le `scrollTop` brut sans ligne sélectionnée, `scrollIntoView({
    block: 'nearest' })` au premier rendu. Mesurable dès avant `.show` :
    `.model-menu` se cache en `visibility`/`opacity`, **jamais** `display: none`
    — la boîte existe, donc `offsetTop`/`scrollTop` sont lisibles. Fallback silencieux : le sélecteur
    n'apparaît que si `showModelSelector` **ET** (le serveur actif a des modèles
    à proposer — `modelMenuOrder`, modèles ajoutés à la main compris, masqués
    exclus — **OU** un autre serveur est sélectionnable — sinon un serveur actif
    injoignable masquerait un sélecteur qui a pourtant des modèles ailleurs).
    Aucun filtrage automatique des modèles listés (un modèle listé peut être non
    fonctionnel : pas de moyen de le savoir à l'avance) : seul le masquage choisi
    sur la fiche du serveur en retire (`isModelShown`, cf. `docs/model-props.md`) ; **pas de retry/fallback** à l'envoi en cas d'erreur — l'erreur
    s'affiche dans la bulle (catch existant de `dispatchSend`). Changer de modèle
    **ne touche jamais** l'historique ; passer le réglage à masqué **ne réinit-
    ialise pas** les overrides déjà posés, mais les **met en sommeil** :
    `convModelInEffect` (main.js) rend `''` tant que `showModelSelector` est
    faux, l'override reste persisté et reprend effet au réaffichage (renverse
    l'ancien « persiste et reste actif », qui laissait une conversation sur un
    modèle qu'on ne pouvait plus changer ; même règle que le raisonnement et la
    sélection MCP). Tout lecteur d'un override passe par `targetOfConv`, jamais
    `conv.model || activeModel()`. La pastille topbar reflète aussi
    `activeModel()` (identique au défaut quand pas d'override en vigueur).
<a id="p16"></a>

16. **Préservation du KV cache (Ollama).** `buildSystemMessage()` ne contient
    que du contenu **statique** : `ROOT_SYSTEM_PROMPT` (toujours, si outils
    présents) + prompt système utilisateur. Aucune dépendance à `Date.now()`
    ni aux résumés mémoire. Le contenu dynamique (date/heure, nom
    du modèle, bloc mémoire) est regroupé dans `buildContextBlock(matches)` et
    injecté **éphémèrement en préfixe du dernier message `role: 'user'`** dans
    `dispatchSend`, au moment de la construction du payload API — sans modifier
    `currentThread` ni localStorage. Le bloc est enveloppé dans
    `<miaou_context>…</miaou_context>` avec une instruction explicite demandant
    au modèle de ne pas acquitter ni mentionner spontanément ces informations.
    Cela préserve le préfixe `system message + historique[0..N-1]` byte-identique
    d'un tour à l'autre, ce qui permet au KV cache d'Ollama de réutiliser tout ce
    préfixe au lieu de le recalculer. Le dernier message user change de toute
    façon à chaque tour (nouvelle saisie), donc y attacher le contexte dynamique
    n'ajoute aucun coût de cache supplémentaire. Ne pas réintroduire
    `buildContextBlock()` dans `buildSystemMessage()` : le point de divergence
    serait avant tout l'historique, le cache ne profiterait plus à partir du 2ᵉ
    tour.

    **Ce qui compte est la stabilité d'un tour à l'autre, pas l'immuabilité
    absolue.** Modifier un contenu statique (prompt système, doctrine, blurb
    d'identité) invalide le préfixe **une fois**, puis il se re-stabilise dès le
    tour suivant : indolore en usage réel, aucun budget de tokens à surveiller.
    Le piège vise les invalidations **récurrentes** (à chaque tour), pas une
    modification actée une fois. Ne pas transformer cette préservation en veto
    contre tout changement de contenu statique — c'est le contresens à éviter.
    Relèvent de la même invalidation ponctuelle assumée : le changement de Space
    actif et le manifeste de bibliothèque (piège 18), la ré-injection d'image
    (piège 19), la matérialisation d'un tool result passé (piège 26) et
    l'insertion mid-séquence d'une interjection (piège 27).
<a id="p17"></a>

17. **Persistance des images jointes (content parts → descripteur, brief A
    lot 2).** Un message user portant un attachment `kind:'image'` (composer,
    trombone/drag&drop) est envoyé au modèle en **content parts OpenAI**
    (`[{type:'text',text},{type:'image_url',image_url:{url:'data:<mime>;base64,…'}}]`,
    une part par image, `buildAttachedMessageContent` — resources.js, pure)
    **seulement le tour où il est attaché**. Une fois ce tour terminé — fin
    normale (`onFinal`) ou tour avorté (`AbortController`, `aborted: true`) —,
    `rewriteAttachedUserMessage` (main.js)
    mute en place ce message : son `content` (tableau de parts) devient une
    **string** = les parts texte concaténées + **une ligne de descripteur par
    attachment `kind:'image'`** du message (`collapseAttachedMessageContent`,
    resources.js). C'est une invalidation **délibérée et ponctuelle** du KV
    cache (piège 16 vise les invalidations *récurrentes*, pas une
    réécriture actée une fois par message — celle-ci se re-stabilise ensuite) : à partir de ce moment, plus aucun
    base64 ne repart jamais pour cet attachment.

    Format du descripteur, EXACT et BYTE-STABLE (`formatAttachmentDescriptor`) :
    ```
    [attachment att-3: image "diagram.png", 1280x960, 214 kB — content available via miaou__recall_attachment]
    ```
    Dérivé UNIQUEMENT des champs FIGÉS du schéma attachment (`name`, `w`, `h`,
    `size`, posés au lot 1 lors du downscale/stockage) — **jamais recalculé**
    depuis les octets à un tour ultérieur, exactement comme `stampTs` n'est
    jamais recalculé pour un résultat d'outil réinjecté. Le nom `miaou__recall_attachment`
    est un choix acté : le brief d'origine écrivait `miaou__resource__present`,
    mais un outil de ce nom existe déjà dans le registre (`res_…`, id-space
    distinct) — collision signalée à l'audit, résolue par un nom d'outil
    différent (cet outil de rappel lui-même est un lot ultérieur, non
    couvert ici : seul son NOM figure dans le descripteur).

    **Réécriture idempotente** (`collapseAttachedMessageContent` : si `content`
    est déjà une string, no-op) : `rewriteAttachedUserMessage` peut être rejouée
    sans effet, ce qui couvre le cas où plusieurs points d'appel (onFinal,
    filet de sécurité en tête de `dispatchSend`) s'exécuteraient sur le
    même message. **Chemin d'abort** : `onFinal` est appelé par `runConversation`
    aussi bien en fin normale qu'après un abort volontaire (`result.aborted`,
    piège 10) — un seul point d'implémentation dans `onFinal` couvre les deux.
    En complément, un filet balaie en tête de `dispatchSend` tout message user
    **antérieur** au dernier (donc pas le message du tour en cours) encore en
    content parts — cas plus rare d'une exception réseau qui aurait
    court-circuité `onFinal` sans passer par le catch de plus haut niveau.

    **Injection texte (attachments `kind:'text'`)** : traitement volontairement
    différent — le texte est injecté au tour d'attache dans un bloc fencé avec
    en-tête nom de fichier (`formatTextAttachmentBlock`) et **persisté tel
    quel, sans réécriture ultérieure** (contrairement aux images) : le texte
    est cheap et sa stabilité dès le premier tour profite déjà au KV cache — un
    aller-retour parts→descripteur n'apporterait rien pour ce cas.

    **Composition avec les slash-skills** : `sendUserText` construit le
    `content` final à partir du texte déjà baké par `resolveSend` (corps de
    skill inclus) — les blocs texte-attachment et les parts image s'ajoutent
    PAR-DESSUS ce texte baké, sans interférence entre les deux mécanismes
    (`displayText` reste le littéral tapé dans les deux cas, piège 12).

    **Édition d'un message porteur d'attachments (c20)** : `editUserMessage`
    re-déclenche un **tour d'attache** — les `attachments` du message d'origine
    sont reportés tels quels sur le message réécrit (l'édition du texte ne touche
    jamais la liste) et le `content` repart en parts/blocs fencés/descripteurs
    via `buildOutgoingContentForAttachments`, le même chemin que l'envoi initial.
    Le collapse existant n'a rien de spécifique à faire : `onFinal`
    recible **le dernier index user**, qui est le message édité après
    troncature, et le filet de `dispatchSend` l'épargne délibérément. Byte-stable
    (descripteurs re-générés depuis les champs FIGÉS de `att`, jamais depuis les
    octets) ; pas de coût KV nouveau (la troncature invalide déjà à partir de ce
    point). Le `await` de la reconstruction vit dans le **même bloc
    `_sendResolving`/`finally`** que `resolveSend` (garde de réentrance : sans ça, ce second
    await rouvre une fenêtre de double-tir avant la mutation du thread). Sans ce
    report, l'édition détachait silencieusement l'image et le modèle régénérait
    sa réponse sans la voir.
<a id="p18"></a>

18. **Herméticité des Spaces : un seul prédicat, partout (lot C).**
    `spaceConvIds(spaceId, convs)` (storage.js, pure — `convs` déjà chargé par
    l'appelant, pas de rechargement caché) est LA seule source de vérité pour
    « cette conversation appartient-elle au Space donné ? ». Tous les sites qui
    doivent respecter l'herméticité passent par elle (ou par une variante
    directe équivalente) — jamais par un filtre `c.spaceId === x` réécrit
    localement, qui finirait par diverger d'un site à l'autre :
    - `renderConvList()` (ui.js) filtre `listAllConversations()` sur
      `c.spaceId === activeSpaceId` avant tout regroupement par section/épinglage.
    - `searchConversations()` (ui.js) n'a pas besoin de connaître le Space : son
      closure filtre un tableau déjà scopé par l'appelant (`renderConvList`).
    - `conv__list`/`conv__get` (tools.js) : le modèle ne doit
      **jamais** voir ni référencer une conversation d'un autre Space —
      `conv__get` sur un id hors-Space répond exactement le même message
      que pour un id inexistant (« Conversation introuvable ou souvenir
      supprimé. ») : **pas d'oracle** qui permettrait de déduire l'existence
      d'une conversation dans un autre Space par la différence de message.
    - Sélection d'injection de résumés : `searchSummaries(queryText, excludeId,
      spaceId)` (api.js) accepte un 3ᵉ paramètre optionnel qui exclut aussi les
      résumés hors-Space — les résumés (`miaou-summaries`) ne portent PAS de
      `spaceId` dupliqué, la jointure se fait via la conversation.
    - Mémoire : le modèle reçoit les souvenirs de `memoryScopesForSpace(spaceId)` (profil et
      Espace de la génération), jamais ceux d'un autre Space, et ses outils visent exactement cet
      ensemble (`isMemoryInScope`) : hors de lui, « Souvenir introuvable. », même posture sans-oracle
      que `conv__get`. Il n'écrit que dans l'Espace ; pour le profil il propose, l'utilisateur
      accepte (cf. `docs/memory.md`). La passe automatique écrit dans l'Espace où la conversation se trouve APRÈS
      l'appel, et abandonne s'il a changé. Son toast ne cite un souvenir que si son Espace est affiché, et la
      ligne au bas du fil ne montre pas ceux restés dans un Espace quitté.
    - **Bibliothèque de fichiers d'espace (lot Cbis)** : `getResourcesBySpace(spaceId)`
      (resources.js, IDB, index `by_space`) et son miroir synchrone
      `getCachedLibraryEntriesBySpace(spaceId)` (scan du cache session
      `_resourceCache`, filtre `rec.kind === 'library' && rec.spaceId === spaceId`)
      sont les points de scoping. `files__list`/`files__read` (tools.js) filtrent
      par `spaceId === activeSpaceId` ; un `file-<id>` étranger ou inconnu répond
      « Fichier introuvable. » — même posture sans-oracle que `conv__get`/
      les mémoires (pas de distinction de message entre « existe dans un autre
      Space » et « n'existe pas »). Suppression d'un Space (`onDeleteSpaceScreen`,
      ui.js) purge aussi ses fichiers via `getResourcesBySpace` + `deleteResource`
      par entrée ; suppression d'une conversation ne touche JAMAIS les fichiers
      d'espace, y compris ceux promus depuis un attachment de cette conversation
      (ils ont été copiés à la promotion — `deleteResourcesByConversation` filtre
      par `conversationId`, absent sur un record `kind:'library'`, donc déjà
      épargné sans logique dédiée).

    **Résumé ou souvenir orphelin (conversation/entrée sans Space propre
    retrouvable)** : traité comme appartenant au **default Space** — jamais
    visible depuis un autre Space, jamais invisible partout. Concrètement :
    une entrée `miaou-memories` sans `scope` (pré-migration, ou en pratique
    impossible après `migrateSpacesIfNeeded()` mais traité par précaution)
    vaut `DEFAULT_SPACE_ID`, pas `undefined` — comparer `existing.scope !==
    spaceId` directement serait FAUX pour une entrée non encore migrée dans un
    contexte de test qui ne rejoue pas la migration ; il faut normaliser via
    `existing.scope || DEFAULT_SPACE_ID` avant de comparer. Même chose pour un
    résumé `miaou-summaries` dont la conversation associée (`loadConversation`)
    a été supprimée : `conv.spaceId || DEFAULT_SPACE_ID` si `conv` existe,
    sinon `DEFAULT_SPACE_ID` directement — jamais absent de tout Space.

    **Description de Space, pas un system prompt (brief C, CORRIGÉ).** Le
    champ s'appelle `description` (pas `systemPrompt`) et n'est **JAMAIS un
    remplacement** : la description du Space actif est **ajoutée** au message
    système en plus du prompt système utilisateur global, jamais à sa place.
    Depuis la campagne cache elle vit dans le bloc Espace
    (`buildSpaceBlock`/`formatSpaceDescription`, main.js) et non plus concaténée
    au prompt global par `resolveUserSystemPrompt` — un déplacement de
    PLACEMENT, qui ne touche pas la règle : les deux textes coexistent toujours,
    à deux endroits distincts du même message système.
    (Le brief C d'origine proposait un remplacement — décision inversée
    explicitement par l'utilisateur après implémentation initiale : un Space
    porte une description contextuelle, pas un system prompt de substitution.)
    Le bloc Espace est la SEULE part de `buildSystemMessage()` qui varie d'un
    Space à l'autre — `ROOT_SYSTEM_PROMPT`, les doctrines intent/skills et le
    prompt système utilisateur global restent identiques quel que soit le Space.
    C'est précisément pourquoi il est contigu : tout ce qu'un switch de Space
    invalide (description, bibliothèque, souvenirs de l'Espace) y est rassemblé,
    pour coûter une seule césure de préfixe au lieu de plusieurs.
    Changer de Space actif change donc le system
    message complet (la part ajoutée en fin) : **assumé et documenté**, ça
    invalide le préfixe KV cache (piège 16) au moment du switch — mais le
    message redevient statique tant qu'on reste dans le Space nouvellement
    actif, donc le cache se reconstruit normalement dès le tour suivant.

    **`<miaou_context>` (brief C, ambiguïté confirmée OUI)** : une ligne
    statique-par-Space « Espace : &lt;nom&gt; » est ajoutée par
    `buildContextBlock()` à côté de Date/Modèle, dès que `getSpace(activeSpaceId)`
    résout un nom — y compris pour le default Space (« Espace : Général »),
    pas de cas spécial masquant la ligne côté modèle (à la différence du badge
    UI topbar, qui lui masque le default Space — deux décisions indépendantes,
    ne pas les confondre).

    **Manifeste de bibliothèque de fichiers (lot Cbis)** : produit par
    `systemMessageParts()` (main.js), qui choisit entre le manifeste complet et
    la note courte selon `libraryManifestInContext` et verse le résultat dans
    `out.space` — les deux formes sont exclusives et **co-localisées** dans le
    bloc Espace du message système. `buildContextManifest()` (utils.js) les
    mesure donc avec lui, sous l'entrée `space`, dont la tooltip varie selon
    `out.libraryForm` (cf. `docs/spaces.md` et `docs/context-inspector.md`).
    Le manifeste a d'abord vécu dans `contextBlockParts()` (préfixe éphémère),
    sur un motif erroné — cf. plus bas. `buildLibraryManifestBlock`
    (resources.js, pure) trie par `createdAt` puis `id` (déterministe, byte-stable),
    une ligne d'intro nommant le Space (« Fichiers disponibles dans l'espace
    X : », ou une forme générique si le nom est absent — cf. retour
    utilisateur : sans elle, le modèle recevait la liste sans savoir qu'elle
    concernait spécifiquement le Space actif), puis une ligne par fichier
    `file-<id> — name (mime, size)` + description sur la MÊME ligne si elle
    existe (format confirmé — **PAS un résumé du contenu**, une description de
    ce que le fichier EST, cf. `docs/spaces.md`) ; bibliothèque vide → `''`,
    aucun bloc (pas d'en-tête creux, même logique que les autres sous-blocs, y
    compris l'intro qui n'apparaît jamais seule). Comme la description de
    Space (ci-dessus, sens différent du même mot — ne pas confondre : ici
    « description » qualifie le contenu d'un fichier, plus haut le contexte
    d'un Space — qui gagne elle aussi une intro nommant le Space, même
    retour), ce bloc casse le préfixe KV cache à chaque changement (ajout, suppression, ou atterrissage
    d'une description de fichier) — assumé, de même nature qu'un switch de
    Space : statique tant que la bibliothèque du Space actif est inchangée.

    **Pourquoi il est remonté au système.** Le manifeste a d'abord été injecté
    dans `<miaou_context>` (préfixe éphémère), au motif que « sa taille suit la
    bibliothèque, donc chaque dépôt de fichier invaliderait un préfixe d'autant
    plus cher ». C'est la **faute symétrique** de ce piège, celle que le §
    ci-dessus décrit comme coûtant autant sans se voir : la taille d'un bloc ne
    le rend pas invalidant, seule sa fréquence de changement le fait — et cette
    liste ne change qu'à un geste explicite, exactement comme la note courte qui
    partageait déjà le bloc Espace. En éphémère elle glissait derrière chaque
    nouveau message user, donc se repayait à chaque tour sans jamais être servie
    par un cache par préfixe ; en système elle est cachée une fois. Le critère
    reste « change-t-il d'un TOUR à l'autre ? », jamais « est-il gros ? ».

    **Synchronicité (lecture IDB en amont)** : `systemMessageParts()` reste
    synchrone — elle lit `getCachedLibraryEntriesBySpace` sur le cache
    session déjà peuplé, jamais un appel IDB direct. Le peuplement se fait via
    `loadSpaceLibrary(spaceId)` (resources.js, fire-and-forget, symétrique à
    `loadConversationResources`), appelé à `init()` (activeSpaceId initial) et
    dans `pickSpace()` (ui.js, switch de Space). Cache **unifié** avec les
    attachments (`_resourceCache`, pas de second cache dédié) : un record
    library s'y distingue par `kind === 'library'` + `spaceId`, un attachment
    par `attId` + `conversationId` — jamais les deux à la fois sur un même
    record. Conséquence assumée : au tout premier rendu juste après un switch
    de Space, le manifeste peut refléter un cache pas encore peuplé (retard
    d'un tick), identique au comportement déjà existant pour les attachments
    d'une conversation qui vient d'être ouverte.

    **Injection de `<miaou_context>` sur un message en content parts** :
    `dispatchSend` ne peut plus concaténer une string sur `threadMsgs[lastUserIdx].content`
    si celui-ci est un tableau (produirait `[object Object]`) — `prefixTextInContentParts`
    (resources.js) insère le préfixe dynamique DANS la première part `text`
    existante (ou en crée une en tête si le message n'a que des images).

    **Durcissement `generateTitle`/`generateSummary`** (api.js) : ces fonctions
    concaténaient `m.content` en supposant une string — un message en content
    parts aurait produit `"user: [object Object],[object Object]"`.
    `messageTextForSummary` (utils.js) normalise : `displayText` en priorité,
    sinon extraction des SEULES parts `text` d'un tableau de content parts,
    sinon `content` tel quel.

    **Dégradation vision-less** : si l'endpoint/modèle rejette les content
    parts image (HTTP 400) ou est déjà connu non-vision cette session, MIAOU
    envoie texte + descripteurs à la place et ajoute une ligne dans
    `<miaou_context>` (jamais le system message, piège 16) signalant la
    dégradation — pas de strip silencieux. Cache session scopé **(endpoint,
    modèle)** — pas juste l'URL — sur le modèle de `_reasoningEffortRejected`
    (`_visionRejected`/`isVisionRejected`/`markVisionRejected`, api.js) : un même
    endpoint peut exposer un modèle vision-capable et un autre qui ne l'est
    pas, on ne veut pas dégrader le second sur le rejet du premier. Un SEUL
    rejeu par tour : `streamCompletion` détecte un 400 avec des `image_url`
    dans le payload, marque le flag AVANT l'appel récursif (`degradeVisionMessages`
    + `injectVisionDegradedNote`), puis rejoue — le flag posé empêche une
    boucle si le rejet a une autre cause. Sur les tours suivants (flag déjà
    posé), la dégradation est faite PROACTIVEMENT avant même le premier appel
    réseau, pour ne pas reproduire le même rejet à chaque tour.

    **Exceptions sanctionnées à l'herméticité** (palette de commandes, badges
    d'activité, toasts menant à une conversation), toutes décidées
    explicitement — aucune autre ne doit s'ajouter sans décision équivalente.
    Les deux premières sont développées ci-dessous, la troisième (lot AG) dans
    `docs/spaces.md` :

    - **Lot F, palette de commandes.** Le submode « recherche de conversation »
      (`cmdkConvItems`, ui.js) est **volontairement cross-Space** : il itère
      `listAllConversations()` (TOUS les Spaces), pas `spaceConvIds`, et annote
      chaque résultat de son Space. Les conversations du Space actif restent
      priorisées en tête (`rankConvResults`, utils.js, pure). Ouvrir un résultat
      d'un autre Space **suit** ce Space (`followSpace` avant `selectConv`) pour
      ne jamais afficher un fil hors du Space actif. La recherche sidebar
      (`renderConvList`) reste, elle, scopée. Décision Julien 2026-07-11, cf.
      `docs/command-palette.md`.
    - **Lot T-2, badges d'activité.** Les pastilles d'agrégation du sélecteur
      d'Espaces et du hamburger (`spaceBadgeState` / `aggregateBadgeState`,
      main.js) lisent l'activité de **tous** les Spaces — c'est le sens même de
      l'affordance : sans elle, une génération d'un autre Space serait totalement
      silencieuse. Portée strictement bornée : on expose l'**existence** d'une
      activité et le **nom de l'Espace**, jamais un titre de conversation ni un
      contenu. La source du working est `gen.spaceId` (figé au démarrage, T-1) ;
      jamais un filtre `c.spaceId === x` réécrit hors de ces deux fonctions. Cf.
      `docs/badges.md`.

<a id="p19"></a>

19. **Recall d'image : ré-injection via message user synthétique, jamais dans
    `role:'tool'` (brief A2, canal de retour).** Un `recall_attachment` portant sur une image
    ne remet PAS les pixels dans le résultat de l'outil : un tool result est
    `role:'tool'` textuel, et une part image n'y a pas sa place fiable. Le
    handler renvoie donc un tool result *annonciateur* (texte), et l'image
    revient au modèle via un **message user synthétique** porteur de la content
    part image, émis par `expandThread` **après** les tool results du groupe. Ce
    message n'existe pas dans `currentThread` : la dataUrl est reconstruite depuis
    le record en cache par le pré-pass `resolveRecallImages` (resources.js) à
    **chaque** envoi (champ `recallImage` posé sur une *copie* de l'ack), et
    n'est **jamais persistée** — absente d'`ACK_COPY_FIELDS`, seul `attId` l'est
    → byte-stable, KV-safe (piège 16/17).

    Raison du choix (probe 2026-07-05, `mistral-small3.2` sur Ollama) : une part
    image glissée dans un message `role:'tool'` transmet bien les pixels sur
    Ollama MAIS **confabule silencieusement** quand la part est ensuite strippée
    (contexte tronqué, `num_ctx`) — le modèle décrit une image qu'il ne voit
    plus. Le message user, lui, échoue *honnêtement* (« AUCUNE IMAGE ») : on
    préfère un échec visible à une hallucination crédible.

    Corollaire du collapse-timing (piège 17) : la transformation
    image→descripteur ne se fait **jamais entre deux appels d'une même boucle
    d'outils**. Le payload `apiMessages` est construit UNE fois avant la boucle
    `runConversation`, puis seulement complété par push ; le collapse
    (`rewriteAttachedUserMessage`) n'a lieu qu'en `onFinal`, donc après
    la fin de l'échange — jamais au milieu d'un groupe de tool calls.

    **Corollaire de généralité (lot V-8) : une image PRODUITE par un outil entre
    par ce même chemin, en portant un `attId` — il n'y a jamais un second
    chemin.** `docs__render_page` rend une page de PDF en PNG : le record est
    créé par `storeAttachment` (pas `_storeBlock`), l'ack porte
    `kind: 'attachment_recalled'`, les pixels partent par
    la file d'injections d'image du tour (`sink.images`). Le chemin est adressé **par `attId`**
    (`resolveRecallImages` cherche `getCachedRecordByAttId`), donc un record de
    ressource `res_…` — qui n'en a pas — verrait ses pixels rester hors du
    contexte. Faire autrement aurait demandé un **second prédicat de
    ré-injection** à maintenir en parallèle du premier : deux filtres corrects
    séparément qui divergent en silence, et qu'aucun test unitaire ne voit.
    Un champ `origin` distingue les deux producteurs **pour l'affichage
    seulement** (libellé et icône de l'ack), jamais pour le routage. Toute
    future source d'image côté outil doit suivre le même geste.

<a id="p20"></a>

20. **Résumé orphelin après suppression concurrente.** `summarizeIfNeeded`
    (main.js), `restoreSummaryItem` et `regenerateSummaryItem` (ui.js) et la boucle de `runBackfill`
    (main.js) appellent tous `generateSummary` (LLM, async) puis `saveSummary(id,
    …)`. Si la conversation `id` est supprimée (`deleteConv`) **pendant**
    l'`await`, `deleteSummaryEntry(id)` a déjà tourné et nettoyé (rien à
    nettoyer, le résumé n'existait pas encore) — mais le `saveSummary` qui suit
    la résolution de l'`await` **réécrit** une entrée dans l'index des résumés
    pour un `id` absent des conversations : résumé orphelin ressuscité
    après coup. Fix, même pattern que le titrage (piège 9, `setTitleEditable`
    re-checke `convId === currentConvId`) mais orienté existence plutôt que
    navigation : chaque site re-vérifie `loadConversation(id)` juste avant
    `saveSummary`, et n'écrit que si elle existe encore. En complément défensif
    (résidus d'une race déjà survenue avant ce fix, ou d'une interruption avant
    `deleteSummaryEntry` dans `deleteConv`), `pruneOrphanSummariesOnInit()`
    (main.js, appelle la fonction pure `pruneOrphanSummaries(summaries, convs)`
    de storage.js) tourne à chaque `init()`, juste avant `runBackfill()` (sinon
    `backfillCandidates()` verrait une liste faussée par des entrées
    orphelines).

<a id="p21"></a>

21. **Export HTML standalone : un seul chemin string→HTML à risque.** L'export
    (`renderExportBody`, export.js) hérite de la sûreté de l'écran UNIQUEMENT parce
    qu'il re-rend le contenu via `renderMd`/`renderUserMd` — les mêmes renderers
    que le DOM live, dont la sortie passe par `sanitizeHtml` (DOMPurify). marked
    laisse traverser le HTML inline produit par le modèle ; c'est la
    sanitisation, pas le rendu, qui empêche un payload reproduit depuis une
    source hostile de s'exécuter. L'export ne doit **jamais** cloner ou stripper
    le `#thread` live à la place : il reconstruit depuis les données.

    `formatToolAcksHtml` (utils.js) est l'EXCEPTION : c'est la seule fonction qui
    concatène directement des chaînes d'origine modèle/outil (`name`, `intent`,
    args JSON, `result`) en HTML, sans passer par marked. `escHtml` y est donc
    **systématique** sur chacune de ces valeurs. Toute future extension de
    l'export qui ajoute un chemin de concaténation string→HTML similaire doit
    `escHtml` de la même façon — c'est la contrepartie de ne pas re-rendre via
    marked (cf. `docs/exports.md`).

    **Trois élargissements sanctionnés depuis**, chacun avec sa contrepartie :

    - **Zéro-JS révisé** (export interactif optionnel, réglage `exportInteractive`) :
      l'export peut porter un `<script>` inline (`EXPORT_SCRIPT`). C'est du JS
      **statique build-time**, aucune donnée modèle/outil dedans, mais
      `exportConvHtml` échappe quand même `</` avant insertion. Ne jamais y
      interpoler de contenu modèle sans repenser cette sûreté.
    - **E4** : `embedExportMermaid` injecte `out.svg` via `innerHTML` (Mermaid en
      mode `strict`, cf. piège 23) — couvert par la sanitisation interne de
      Mermaid.
    - **Lot R** : `renderMarkdownDocBody` (conversion d'un `.md` **utilisateur**,
      pas du contenu modèle) appelle `marked` directement — ni `renderMd`
      (`resolveConvRefs` n'a pas de sens sur un fichier externe), ni
      `renderUserMd` (qui échapperait le HTML inline légitime d'un `.md`) —
      **mais passe sa sortie dans `sanitizeHtml`/DOMPurify** comme les deux
      autres. C'est cette passe qui rend le chemin sûr : ne jamais la retirer.

    Quatrième cas, à l'inverse : le `code` d'origine **modèle** de `js__eval`
    (piège 25) rend `escHtml` impératif à l'export.

<a id="p22"></a>

22. **`EXPORT_CSS` ne suit PAS les évolutions de `chat.css`/`tools.css`/
    `composer.css`.** C'est une feuille dédiée écrite à la main (audit lot G),
    pas un miroir vivant de l'écran — assumé : un export est un instantané figé.
    **Conséquence** : retoucher une classe réutilisée par l'export (`.msg`,
    `.bubble`, `.reasoning`, `.tool-ack`, `.att-*`, tables, blocs de code) ne
    casse rien silencieusement, mais l'export continue de produire l'**ancien**
    style, et aucun test ne détecte la dérive. Seuls les tokens de couleur
    (`THEME_TOKENS`/`serializeThemeTokens`, voie `getComputedStyle`) restent
    synchronisés automatiquement. Revue manuelle à la charge de qui touche ce CSS :
    vérifier si `EXPORT_CSS` doit suivre (cf. `docs/exports.md`).

<a id="p23"></a>

23. **Préviz HTML/SVG : la frontière est l'iframe sandbox, aucune autre voie.**
    Le bouton « œil » (`decoratePre`, ui.js) sur les blocs `html`/`svg`
    (`isPreviewableLang`, utils.js) ouvre un aperçu dans un
    `<iframe sandbox="allow-scripts">` **sans `allow-same-origin`** : origine
    opaque, donc aucun accès à localStorage (clefs API !), IndexedDB ou au DOM
    parent — un `<script>` embarqué dans le contenu prévisualisé s'exécute,
    mais confiné. C'est l'exception SANCTIONNÉE à la doctrine `textContent`
    (le seul endroit où du markup d'origine modèle atteint une surface de
    rendu sans sanitisation) ; le brief E (préviz sandboxée) l'a actée. Trois règles en
    découlent :

    - cette iframe ne doit **jamais** gagner `allow-same-origin` (la
      combinaison avec `allow-scripts` annule la sandbox : le contenu
      récupérerait l'origine de la page, donc le localStorage) ;
    - **aucune autre voie** d'injection de markup modèle ne doit être ajoutée
      (le SVG des diagrammes Mermaid est un cas distinct, couvert par la
      sanitisation interne de Mermaid en `securityLevel: 'strict'` — cf.
      `docs/rendering.md`) ;
    - `srcdoc` est posé par **propriété JS** (`frame.srcdoc = …`) sur un
      élément créé par `createElement`, jamais interpolé dans un template
      string HTML — il n'existe donc pas de problème d'échappement d'attribut,
      et il ne faut pas en créer un en « simplifiant » vers du innerHTML.

    L'aperçu est déclenché par un clic explicite uniquement (jamais
    automatique — posture de sécurité ET de coût du brief), et l'export HTML
    standalone n'embarque aucune iframe de préviz.

<a id="p24"></a>

24. **Synchro multi-onglets : broadcast POST-commit, et relecture APRÈS l'await.**

    **Troisième volet (2026-09-25), localStorage seulement** : émettre après le
    `setItem` ne garantit pas que le pair voie l'écriture quand le message
    arrive — mesuré en rafale de réglages, le pair relisait l'ancienne valeur
    et l'appliquait sans que rien ne la corrige ensuite (la « propagation du
    thème intermittente »). Les types adossés à localStorage sont donc aussi
    relus sur l'événement `storage`, émis quand la valeur est visible
    (`storageEventDecision`, cf. `docs/multitab-sync.md`). IDB n'est pas
    concerné : `tx.oncomplete` précède l'émission.

    Deux invariants jumeaux de la synchro BroadcastChannel (lot J), tous deux
    payés. Le premier était anticipé dès la conception ; le second a coûté une
    longue session de diagnostic (bug « le dernier tour n'apparaît jamais dans
    l'autre onglet, seulement après navigation »).

    **(a) Émettre APRÈS la persistance durable, jamais avant.** Un pair qui
    reçoit `conv-updated`/`settings-updated`/`resources-updated`/`skills-updated`
    réagit en **relisant le store** (localStorage ou IDB), pas en recevant les
    données dans le message (le payload ne porte que des identifiants). Donc
    l'émission ne doit jamais devancer l'écriture :

    - localStorage (synchrone) : `syncPost(...)` est placé **après** le
      `setItem` correspondant, dans le même corps de fonction
      (`saveConversation`, `saveSettings`, `saveSpaces`, `saveApiServersRaw`…).
    - IDB (asynchrone) : l'émission se fait sur `tx.oncomplete`, **jamais** sur
      `req.onsuccess` — la requête peut réussir avant que la transaction soit
      durable, et un pair relisant trop tôt verrait l'ancien état
      (`putResource`, `deleteResource`, `putSkill`, `deleteSkillDb`…).

    **(b) Un récepteur qui rehydrate relit l'état APRÈS son `await`, jamais un
    instantané figé avant.** C'est la face qui a mordu. `openConversation` (le
    chemin de rehydratation, piège 17) contient un `await`
    (`loadConversationResources`). L'ancien code construisait `currentThread`
    depuis `conv.messages` **avant** cet await, puis rendait après. Séquence du
    bug, deux onglets A (émetteur) et B (récepteur) sur la même conversation :

    1. Tu envoies depuis A. A persiste le message **user** (`conv-updated`),
       lance la génération (`conv-generation-started` → B passe readonly).
    2. B reçoit le `conv-updated` du user → `openConversation` démarre, fige
       `currentThread` = `[…, user]`, entre dans son `await`.
    3. A termine : `onFinal` persiste la **réponse assistant** (`conv-updated`),
       puis le `finally`/`setSending(false)` émet `conv-generation-ended`. Selon
       l'entrelacement réel observé, la réponse est parfois persistée **après**
       que B a déjà traité `conv-generation-ended` (readonly-off).
    4. Le `openConversation` de B sort de son await et rend son
       `currentThread` **figé à l'étape 2** — sans la réponse. Le `conv-updated`
       de la réponse, arrivé pendant l'await, a déclenché un second
       `openConversation` qui, lui aussi lisant trop tôt (ou abandonné par la
       garde), ne rattrape pas. Résultat : B reste « en retard d'un tour ». Un
       reload ou une simple navigation d'historique relit le store à jour et
       fait apparaître la réponse — d'où le symptôme trompeur.

    Corrections (main.js) :

    - **Relecture post-await.** `openConversation` ne lit `conv.messages`
      qu'**après** l'await, via `projectConvMessages(conv)` (pur, extrait, testé
      dans `tests/test-main.js`). Un `saveConversation` d'un pair survenu pendant
      l'await est ainsi capté. Avant l'await on ne fait qu'une vérification
      d'existence (`loadConversation(id)`), pas de projection.
    - **Jeton de séquence** `_openConvSeq` : chaque appel s'incrémente ; après
      l'await, un appel dont le jeton n'est plus le dernier **abandonne** avant
      de toucher `currentThread`/DOM. Le plus récent (qui relira le store le plus
      frais) gagne. Réentrance bornée, pas de rendu périmé qui écrase un rendu
      frais (cf. mémoire `await_reentrancy_guard`). Le départ vers l'accueil
      (`resetToEmpty` : « + », Espace changé, conversation affichée supprimée)
      incrémente aussi le jeton : sans lui, une ouverture en vol (celle
      qu'`init` lance sans `await` au rechargement) finissait par-dessus
      l'accueil — thread, titre et mode `local` de la conversation quittée,
      recopié ensuite dans la nouvelle par `ensureConversation` (lot AY,
      `verify-mcp-local-mode.mjs` scénario I).
    - **Filet `readonly-off`** : à la fin de génération d'un pair, le récepteur
      relance une rehydratation (`openConversation` du fil affiché) plutôt que de
      se reposer sur le seul `conv-updated` final, dont l'arrivée peut précéder
      la persistance effective de la réponse. Idempotent (byte-stable, piège 17),
      différé si une génération LOCALE est en vol (drainé par `setSending(false)`).

    Règle générale à retenir : **tout `await` entre la réception d'un signal de
    synchro et le commit du rendu est une fenêtre où le store peut avancer ;
    relire après l'await, jamais figer avant.**
