# Vérification manuelle (réseau)

Les tests automatiques (`tests/runner.py`) ne couvrent que les fonctions pures :
pas de `fetch` réel sous QuickJS. Les chemins réseau, DOM et la boucle
`tool_calls` se vérifient à la main. Avec une vraie configuration, ouvrir
`dist/miaou.html` et passer la liste ci-dessous.

1. **Backfill** : avec des conversations dans l'historique, l'indicateur
   d'activité affiche `résumés n/N` et le store IDB `summaries` se remplit
   (DevTools » Application » IndexedDB » `miaou` » `summaries`).
2. **Mode proposer** : poser une question liée à une conversation passée → la
   bannière mémoire apparaît avec la liste des titres pertinents et leurs dates
   relatives ; « Injecter » fait que la réponse en tient compte ; le fil défile
   vers le bas pour que le message déclencheur reste visible.
3. **Message système unique** : inspecter le payload réseau — un seul message
   `role: 'system'` contenant le prompt configuré et la doctrine mémoire (si des
   outils sont présents). Les résumés, mémoires, date/heure et modèle actif sont
   dans un bloc `<miaou_context>` préfixé au **dernier message `role: 'user'`** —
   pas dans le system.
4. **Outil conversation** : question dont le résumé ne suffit pas → le modèle
   appelle `conv__get` ou `conv__list`, et on va **jusqu'à la
   réponse finale**, pas seulement jusqu'au résultat de l'outil. Un ou plusieurs
   tool-ack (icône + label) apparaissent dans la bulle assistant, entre l'en-tête
   et la réponse. Les acks de lecture n'ont pas de bouton « annuler ». Rechargement
   → acks toujours présents. Avec `intentTracing` activé et le modèle fournissant
   `miaou_intent`, l'ack `conversation_list`/`conversation_read` (et `skill_list`/
   `skill_read`) passe en rendu à deux niveaux : intention en langage naturel sur
   la première ligne, icône alignée en haut (pas centrée), chevron cliquable qui
   déplie/replie une seconde ligne de détail technique (ex. « 3 conversations
   listées » pour `conversation_list`, ou « Conversation consultée › <titre> »
   pour `conversation_read`). Pour `conversation_read`, le titre dans cette
   ligne de détail est un lien cliquable (couleur héritée, teinte accent au
   survol, pas de soulignement) qui ouvre la conversation référencée — vérifier
   que le clic fonctionne aussi bien juste après l'appel outil (rendu live) qu'après
   rechargement (conversation rouverte depuis l'historique).
4b. **`conv__list` avec `query`** : demander « cherche dans mes anciennes
    conversations celles qui parlent de X » avec plusieurs conversations résumées
    en historique, dont une pertinente et une non pertinente sur X → le modèle
    appelle `conv__list` avec `query`, le résultat (visible en ajoutant
    temporairement un `console.log` ou en inspectant le `role:'tool'` dans
    DevTools Network) ne contient que les conversations dont le résumé/titre/
    mots-clés recoupent la requête. La conversation **courante** (celle où la
    question est posée) n'apparaît jamais dans le résultat, même si elle a déjà
    un résumé pertinent en historique — vérifier avec au moins deux tours dans la
    même conversation (pour qu'elle ait le temps d'être résumée par un backfill
    antérieur) avant de reposer la question.
4c. **Lien `conv_ref` cliquable** : à la suite du test 4/4b, si la réponse du
    modèle mentionne une conversation par son titre, vérifier dans le texte
    affiché qu'aucun `[conv_ref:...]` brut n'apparaît, qu'un lien souligné
    affichant le **titre** de la conversation est bien rendu à cet endroit, et
    que cliquer dessus bascule la sidebar/topbar sur cette conversation (comme un
    clic sidebar classique) — y compris déclenchement du résumé de la
    conversation quittée si elle a du contenu substantiel non encore résumé
    (`hasSubstance`, cf. piège #5 de CLAUDE.md). Cliquer pendant un streaming en
    cours (`sending`) → aucune navigation.
4d. **Lien `conv_ref` vers une conversation supprimée** : noter l'id d'une
    conversation résumée (visible dans le store IDB `summaries`),
    la supprimer via la sidebar (icône corbeille), puis dans une autre
    conversation demander au modèle de la citer — ou, plus simple, injecter
    directement une réponse assistant contenant `[conv_ref:ID_SUPPRIMÉ|Titre]`.
    Vérifier : le texte s'affiche **barré** (`Titre (supprimée)`, rendu via
    `<del>`, atténué visuellement), **pas de lien cliquable**, aucune navigation
    possible au clic dessus. Vérifier aussi qu'une conversation seulement
    **tombstonée** (souvenir supprimé via « Ré-autoriser » possible, pas
    `deleteConv`) reste, elle, un **lien cliquable normal** — le tombstone ne
    concerne que le résumé/mémoire, jamais la conversation elle-même.
4e. **Pastilles de source `web_ref`** (backend local, serveurs `ddg`/`brave` et
    `web` branchés) : demander une question d'actualité qui force une recherche
    puis la lecture de deux ou trois pages. Vérifier : la réponse porte des
    pastilles au nom du site en fin de paragraphe, avec la favicon quand
    `fetch_url` l'a fournie (globe sinon) ; le survol donne titre, site ·
    domaine, et l'icône à côté du titre ; une URL citée sans avoir été lue (à
    provoquer en demandant de citer un site non consulté) est en pointillé, et
    son survol dit « Page non consultée dans cette conversation ». Puis
    **évacuer les tool results** depuis l'inspecteur de contexte : aucune
    pastille ne change d'état. Puis **compacter** : même vérification. Copier
    la réponse et l'exporter en `.md` : liens `[domaine](url)`, aucun marqueur
    brut.
5. **Plusieurs tool_calls par tour** : tous exécutés dans le même tour.
6. **Répétition d'appel** : un appel rigoureusement identique répété dans le même
   échange est SERVI — le handler retourne, et un outil qui observe un état
   vivant (`agent__status`) rend bien la valeur du moment, pas celle du premier
   appel. Seule la répétition au-delà de `TOOL_REPEAT_MAX` est refusée, avec un
   ack rouge dont le message nomme la borne (jamais « tu l'as déjà »).
7. **Suppression réversible** : supprimer un souvenir → plus jamais re-résumé,
   même après redémarrage ; « Ré-autoriser » → régénéré au passage suivant.
8. **Souvenirs — sur demande** : « souviens-toi que ce projet est en X » → le modèle appelle
   `memory__create` sans rien demander. Un tool-ack « Ajouté à la mémoire de MIAOU (espace) » avec
   « annuler » s'insère dans la bulle ; annuler supprime définitivement l'entrée. Persiste au
   rechargement. Mentionner un fait sans demander de le retenir → le modèle n'écrit rien et ne
   propose pas de le retenir ; c'est la mémoire automatique qui s'en charge, plus tard.
   **Profil** : « retiens partout que je préfère des réponses courtes » → même ack, plus une ligne
   « Proposé aussi pour le profil » avec « accepter » et « refuser ». Le modèle dit que c'est en
   attente. Accepter → le souvenir passe dans Réglages › Mémoire, la ligne le dit, « annuler » disparaît.
   Refuser → il reste dans l'Espace. Demander de corriger ou d'oublier un souvenir de profil → le profil
   ne bouge pas avant l'accord. L'issue tient au rechargement.
   `memory__update` : ack « ancien » → « nouveau », annuler rétablit le contenu précédent
   (refusé, et dit sur la ligne, si le souvenir a changé depuis). `memory__delete` : annuler
   lève la tombstone.
   **Conversation en cours** : corriger un souvenir dans l'écran puis envoyer un message → le modèle en
   tient compte. Écriture automatique, à la console : `commitMemoryOps([{ op: 'edit', id: '…', content:
   '…' }], { by: 'auto' })` → la liste change, la conversation en cours garde l'ancien texte (l'inspecteur
   de contexte le dit au survol), une conversation neuve a le nouveau.
   **Écrans** : « Oublier » → le souvenir passe dans « Écartés » ; « Historique » → « Annuler » le ramène.
   Souvenir automatique (même commande, `{ op: 'add', entry: { id: 'x1', content: '…', scope: 'default' } }`, avec
   `quote` et `reason` dans le second argument) → carte avec citation et raison ; Juste s'allume et s'éteint,
   Faux et Inutile l'écartent avec leur motif. Proposition en attente → en tête de Réglages › Mémoire.
   **Mémoire automatique** : premier démarrage → annonce, qui reste jusqu'à être fermée. Dire « on a décidé de partir sur
   PostgreSQL pour ce projet » au milieu d'une question, attendre la réponse, puis « Nouvelle » → toast « Ajouté à la
   mémoire de MIAOU », point sur la barre latérale et l'onglet Souvenirs. « Voir » → la conversation, avec la ligne et
   « Annuler ». Un message de plus → la ligne part. Une conversation sans rien à retenir → aucun signal. Couper dans
   l'onglet Réglages de l'Espace, puis dans Réglages › Mémoire → plus rien, et la ligne de l'Espace est grisée.
   **Question du modèle** (`miaou__ask_confirmation`) : carte « MIAOU » au bas du fil, voile posé, composer
   actif (un message tapé attend la réponse). Oui, Non ou « Répondre autrement… » (champ libre) →
   la génération continue dans le MÊME échange. Même quand la réponse déborde de l'écran, la vue descend
   jusqu'à la carte ; défiler plus haut, au-dessus du voile, à la molette ou au doigt → bouton « Voir la question ». L'ack « Question · réponse : … » garde la question en
   entier.
9. **Pas de résumé sur conversation fraîche** : créer une conversation, envoyer un
   message, la quitter sans contenu substantiel → aucun résumé généré. La
   conversation courante est exclue des résultats de recherche pour la bannière
   mémoire.
10. **Arrêt du streaming** : lancer une génération longue, cliquer le bouton stop
    → le texte s'arrête et reste affiché, le composer redevient normal, aucune
    erreur loggée (l'`AbortError` est avalé). Stop pendant un appel d'outil
    interrompt sans relancer de tour.
11. **Timeout background** : figer l'endpoint pendant un titrage ou un backfill →
    l'indicateur d'activité s'éteint au bout de ~60 s (abort sur les appels
    silencieux), pas de blocage.
12. **Édition de message** : éditer un message en milieu de fil → tout ce qui
    suit disparaît, la réponse est régénérée (injection mémoire + tool_calls
    actifs). Échap annule. Recharger après édition → thread tronqué persisté.
13. **Sélecteur de modèle** : activer le réglage → le dropdown apparaît dans le
    composer (si `/models` répond). Changer de modèle en cours de conversation
    n'efface pas l'historique ; le choix persiste au rechargement ; une nouvelle
    conversation repart sur le modèle par défaut. Réglage masqué → les overrides
    existants restent actifs. Modèle non fonctionnel → erreur dans la bulle, pas
    de retry silencieux.
14. **Export et téléchargements** : le bouton d'export (topbar, à côté du titre)
    télécharge la conversation complète en Markdown ; il est désactivé pendant le
    streaming. Chaque message assistant finalisé a un bouton de téléchargement
    individuel (absent pendant le streaming, affiché après finalisation). Les blocs
    de code ont deux boutons : copie (feedback visuel ✓ pendant 1,4 s) et
    téléchargement (extension selon le langage déclaré, `.txt` en fallback).
15. **Raisonnement** : avec un modèle qui expose `reasoning`/`thinking`, l'icône
    raisonnement apparaît dans l'en-tête du message dès la première substance non
    vide ; cliquer déplie/referme le bloc monospace atténué. Le bloc persiste au
    rechargement. Déplier/replier le raisonnement d'un message **ancien** (fil
    scrollé vers le haut) ne doit **pas** ramener la vue en bas du fil. Les
    appels silencieux (titrage, résumé) désactivent le raisonnement
    (`reasoning_effort: none`) avec repli transparent si le backend rejette le
    paramètre.
15b. **Sélecteur de raisonnement — rejet et retry** : avec un backend qui rejette
    `reasoning_effort` (ex. devstral via vLLM), choisir un niveau dans la pilule
    du composer et envoyer → la réponse arrive **normalement** (pas de bulle
    d'erreur : `streamCompletion` rejoue la requête sans le paramètre, visible
    dans Network — deux POST, le second sans `reasoning_effort`), puis la pilule
    disparaît pour la suite de la session (endpoint+modèle marqués rejetés).
    Vérifier aussi l'état « défaut » : pilule **grisée** (composer et settings) ;
    tout autre niveau la repasse en accent orange.
16. **Titrage automatique et régénération manuelle** : nouvelle conversation, 1ʳᵉ
    Q/R → titre auto-généré (barre du haut + sidebar). Provoquer une conversation
    **sans titre** (stop du streaming en cours de réponse via le bouton composer,
    ou réponse assistant trop courte, sous le seuil de substance) → la conversation
    reste « Nouvelle conversation » dans la barre du haut et la sidebar (l'onglet
    du navigateur, lui, porte « MIAOU » nu). Sortir de la conversation puis y
    revenir (liste des conversations) : le titre reste absent (pas de retitrage à
    la simple réouverture). Éditer le premier message **ou** envoyer un tour
    supplémentaire dans cette même conversation rouverte → le titrage se déclenche
    normalement après la réponse suivante (régression sinon : titrage bloqué à vie
    pour toute conversation restée sans titre). Bouton de régénération (icône
    topbar à côté du titre, visible au survol de la zone titre) : cliquer sur une
    conversation déjà titrée (manuellement ou automatiquement) → le titre est
    remplacé par un nouveau titre généré ; le titre devient non éditable pendant
    l'appel puis se déverrouille.
17. **Drawer réglages — catégories repliables** : ouvrir les réglages → les
    catégories (Connexion, Modèle & raisonnement, Prompts système, Apparence,
    Mémoire, Outils & extensions, Données, Application), seule « Connexion » ouverte au départ.
    Ouvrir une catégorie replie la précédente (accordéon). Dans « Modèle &
    raisonnement », ouvrir le dropdown du champ Modèle et la pilule de
    raisonnement → les menus débordent de la catégorie **sans être coupés**
    (overflow rétabli après la transition d'ouverture).
18. **Application immédiate** : dans les Réglages, basculer un interrupteur,
    changer le raisonnement par défaut ou le mode « Conversations passées » →
    pris en compte aussitôt, gardé après rechargement. Page Instructions :
    taper dans le prompt utilisateur → une barre propose Annuler et Enregistrer ;
    fermer sans enregistrer, rouvrir → la saisie est toujours là, un point la
    signale dans la navigation.
19. **Bouton copier sur les messages** : sur une bulle **user**, survoler → un
    bouton copier apparaît à côté du bouton éditer ; cliquer copie le texte tel
    que tapé (identique au contenu affiché) dans le presse-papier, feedback
    check ~1,4 s. Sur une bulle **assistant**, le bouton copier (dans les
    actions méta, avant le bouton téléchargement) est masqué pendant le
    streaming, apparaît à la finalisation **et** reste opérationnel après
    rechargement ; cliquer copie le markdown source (`body.dataset.raw`), sans
    en-tête ni trace d'acks d'outils. **Message user avec slash-skill** :
    envoyer une commande `/skill ...`, puis copier ce message → le presse-
    papier contient le **littéral tapé** (`/skill ...`), jamais le corps baké
    injecté au modèle.
20. **Régénérer la dernière réponse** : sur la dernière bulle assistant du fil,
    un bouton « Régénérer la réponse » (flèches circulaires, actions méta,
    après copier/télécharger) déclenche sans confirmation une nouvelle
    génération qui **remplace** la réponse (les acks d'outils de l'ancienne
    réponse, s'il y en avait, disparaissent). **Changement de modèle** :
    changer le modèle du composer puis régénérer → la nouvelle réponse utilise
    le nouveau modèle (`activeModel()` au clic). **Réponse précédée d'appels
    d'outils** : régénérer une réponse dont la bulle contient des tool-acks →
    les acks disparaissent avec la réponse, le tour est rejoué proprement.
    **Visibilité** : le bouton n'apparaît que sur la **dernière** bulle
    assistant (absent des bulles antérieures, y compris après avoir régénéré
    une fois — c'est alors la nouvelle dernière bulle qui le porte) ; il est
    masqué sur **toutes** les bulles pendant un streaming en cours.
21. **« Continuer » une réponse incomplète** : côté serveur de test, poser un
    `max_tokens` (ou équivalent) très bas pour forcer une coupe réelle
    (`finish_reason: 'length'`) — envoyer une question qui appelle une réponse
    longue. Vérifier : la bulle assistant affiche le bandeau « Réponse
    incomplète » + bouton « Continuer » juste sous le texte, dès la
    finalisation. **Stop manuel** : sans `max_tokens` bas, interrompre une
    réponse en cours (bouton stop) après quelques tokens → même bandeau +
    « Continuer » sur la bulle figée ; stopper AVANT le premier token → pas de
    bandeau (bulle vide, « Régénérer » suffit). **Continuation** : cliquer « Continuer » → le bandeau
    disparaît, le patienteur reprend dans la **même** bulle (pas de nouvelle
    bulle, pas de nouveau message user), le texte se poursuit par
    concaténation brute (pas de séparateur ajouté) ; à la fin, si la réponse
    est complète, le bandeau ne revient pas. **Re-troncature en chaîne** :
    remettre un `max_tokens` bas, continuer une réponse déjà tronquée une
    première fois → le bandeau réapparaît sur la même bulle (contenu cumulé
    des deux morceaux), « Continuer » de nouveau disponible ; répéter 2-3 fois
    pour vérifier l'absence de dérive (pas de doublon de texte, pas de nouveau
    message dans le fil, ts inchangé après rechargement). **Bandeau sans
    bouton sur message ancien** : après une continuation réussie ou un nouvel
    échange, envoyer un second message — la bulle tronquée devient une bulle
    ancienne : le **texte** « Réponse incomplète » reste affiché dessus, mais le
    bouton « Continuer » est grisé/inactif (seule la **dernière** bulle
    assistant du fil a un bouton actif, même logique que le bouton régénérer).
    **Rendu au reload** : recharger la page sur une conversation contenant un
    message tronqué (dernier ou non) → le bandeau (texte, et bouton si c'est
    la dernière bulle assistant) se rend correctement sans action supplémentaire.

## Agrégation MCP distante (V2)

Banc d'essai : `mcp_bench.py` (extrait dans le projet `miaou-mcp-servers`).
Lancer depuis ce projet puis pointer MIAOU sur `http://127.0.0.1:8767/mcp`.

17. **Ajout & validation d'un serveur** : Réglages → Serveurs MCP → Ajouter.
    La carte n'a pas de champ transport (streamable-http seul). Tenter `name = miaou`, un nom
    avec espace, avec `__`, ou un doublon → message d'erreur, pas d'enregistrement.
    Enregistrer `bench` → la carte passe « ● connecté — N outils ».
18. **Préfixage & registre unique** : ouvrir « Voir les outils exposés » → deux
    namespaces, `miaou` (noms nus `memory__create`, …) et `bench` (`echo`,
    `get_image`, …). Dans le payload réseau, les outils internes sont envoyés
    préfixés `miaou__*`, `ask_confirmation` compris.
19. **Délégation effective** : « utilise echo pour répéter "salut" » → le modèle
    appelle `bench__echo`, on va jusqu'à la réponse finale. Seul le bloc **text**
    est réinjecté au modèle (`add`/`dns_lookup` renvoient du texte exploité dans
    la réponse).
20. **Cascade non-text** : demander `bench__get_image` → l'image PNG s'affiche
    inline dans la bulle (pas de markup injecté) et **réapparaît au rechargement**
    (persistée en IDB). Demander `bench__get_json_resource` → aucun bloc de code
    n'apparaît (les réponses JSON sont passées au modèle mais non affichées) ; seul
    le chip « Ressource enregistrée : … » est visible. Un binaire/inconnu → ligne
    « Pièce jointe » + bouton Télécharger (Blob éphémère). Le texte de la réponse
    reste dans tous les cas.
21. **Filtres allow/deny** : sur la carte, mettre `get_image` en « Outils masqués »
    → il disparaît du registre (drawer + sélection). Mettre `echo` seul en
    « Outils autorisés » → seul `echo` reste. Denylist gagne si un outil est dans
    les deux.
22. **Timeout & dégradation** : baisser le timeout à ~1 ms et appeler un outil →
    résultat d'erreur « Délai dépassé », pas de requête fantôme. Couper le serveur
    puis recharger MIAOU → la carte passe « ● injoignable », ses outils
    disparaissent, **le reste de MIAOU fonctionne** (outils internes + autres
    serveurs intacts). Aucun gel.
23. **Carte héritée d'un champ `transport`** : poser à la main
    `transport: 'sse'` sur une carte de `miaou-mcp-servers` (DevTools), recharger
    → la carte se connecte en streamable-http comme les autres ; l'enregistrer
    une fois → le champ a disparu du stockage.
24. **Ack `mcp_call` — affichage pendant le round-trip** : appeler un outil distant
    (ex. `bench__echo`) → la ligne « 🔧 Appel : `bench` › `echo` » apparaît dans la
    bulle **avant** la réponse, dès le démarrage de l'appel réseau (pas seulement
    après). Plusieurs `tool_calls` dans un même tour → plusieurs lignes distinctes,
    dans l'ordre d'exécution.
25. **Ack `mcp_call` — erreur** : baisser le timeout à ~1 ms et appeler un outil →
    la ligne d'appel vire au rouge (`var(--err)`) après l'échec. La réponse du
    modèle contient le message d'erreur. Recharger → la ligne reste rouge (persisté).
26. **Réinjection cross-turn des résultats d'outils** : avec `bench`, demander
    « utilise `dns_lookup` pour résoudre `example.com`, puis dans un message suivant
    demande-lui s'il se souvient du résultat ». Le modèle doit répondre correctement
    au second message sans rappeler l'outil. Vérifier dans le payload réseau
    (DevTools → Network) que le second appel contient, dans `messages`, la paire
    `role:'assistant'` (avec `tool_calls`) + `role:'tool'` (avec un préfixe
    `[Résultat du …]` et l'IP/domaine) — ces messages ne proviennent pas du fil
    affiché, ils sont reconstruits par `expandThread` à l'envoi. Recharger la page
    puis renvoyer un message dans la même conversation → la réinjection fonctionne
    aussi après rechargement (les champs `args`/`result`/`ts`/`group` sont persistés
    dans le store IDB `conversations`).

## Stockage de ressources (IndexedDB)

Prérequis : `mcp_bench.py` en cours d'exécution (projet `miaou-mcp-servers`).
Vérifier IndexedDB dans DevTools → Application → IndexedDB → `miaou` → `resources`.

27. **Ressource inline (JSON)** : demander « utilise `get_json_resource` ». Lors de
    l'appel, un chip « Ressource enregistrée : … » apparaît dans la bulle (ack
    `resource_stored`) — **sans bloc de code** (les ressources texte/JSON sont
    stockées mais non affichées automatiquement). Dans IndexedDB, une entrée
    `class: "inline"` est présente avec `mime: "application/json"`. Le champ `result`
    de l'ack (dans le store IDB `conversations`) contient le **texte brut
    JSON suivi de la note de non-présentation** (`[Ce contenu ne t'est communiqué
    qu'à toi : l'utilisateur ne le voit PAS dans l'interface. …]`) — pas de base64,
    pas de `[resource_ref:…]`. Dans le payload réseau du tour suivant, le
    `role:'tool'` contient ce contenu directement (pas de résolution de ref).
    **Vérifier ensuite le comportement du modèle** : il ne doit ni prétendre que la
    ressource est affichée, ni renvoyer l'utilisateur vers « le JSON ci-dessus » — s'il
    doit en parler, il en cite ou résume le contenu utile dans sa réponse (cf.
    `BINARY_DOCTRINE` v2 + `NOT_PRESENTED_NOTE`, `docs/mcp.md` §8).

28. **Ressource binaire (image)** : demander « utilise `get_image` ». Un chip
    « Ressource enregistrée : … » apparaît suivi de l'image inline dans la bulle.
    Dans IndexedDB : `class: "binary"`. Dans le payload réseau, le message `role:'tool'`
    contient le descripteur `[resource id=… mime=image/png name="…" size=…]` suivi
    de la note « La ressource a été présentée à l'utilisateur dans l'interface. » —
    **pas de base64**. Aucun base64 ne circule vers le modèle.

29. **Persistance au rechargement** : effectuer les tests 27 et 28, puis recharger
    la page et rouvrir la conversation. Les chips acks sont toujours là. L'image
    **réapparaît** dans la bulle (rendue par `placeToolAck` depuis IDB, `class:
    "binary"`). Aucun bloc JSON n'apparaît (inline : stocké en IDB mais non
    affiché). Envoyer un nouveau message → dans DevTools Network : le `role:'tool'`
    de la ressource **inline** contient le JSON complet suivi de la note de
    non-présentation (texte brut direct depuis `entry.result`, sans résolution de
    ref) ; le `role:'tool'` de la ressource
    **binary** contient le descripteur `[resource id=…]` + note « présentée » (ref
    résolue par `resolveResourceRefs` avant `expandThread`). Le préfixe
    `system + historique[0..N-2]` est byte-identique d'une requête à l'autre.

30. **`resource__present`** : après les tests 27/28 (session cache chaud, ou après
    rechargement qui recharge le cache), demander au modèle « utilise
    `miaou__resource__present` avec l'id `res_…` de la ressource JSON ». L'id de la
    ressource inline n'étant PAS communiqué au modèle (cf. test 27), le relever dans
    IndexedDB et le lui donner explicitement. Le résultat
    d'outil doit être `Ressource présentée à l'utilisateur.` ; un ack
    `resource_presented` (icône + label « Présentée : … ») s'insère dans la bulle ;
    le bloc JSON s'affiche inline dans la bulle. Même chose avec l'image binaire →
    image affichée. Si l'id est inconnu (session cache absent) → résultat
    `Ressource introuvable…`, pas de plantage.

31. **Cascade suppression de conversation** : la poubelle de la sidebar demande
    une **confirmation en deux temps** (premier clic → icône armée en rouge,
    ~2,6 s ; second clic → suppression ; sans second clic, désarmement
    automatique et rien n'est supprimé). Supprimer ainsi une conversation
    contenant des ressources. Dans IndexedDB, toutes les entrées liées à cet `id` de
    conversation ont disparu (vérifier dans DevTools). Le store IDB `summaries`
    continue de fonctionner normalement pour les autres conversations. Même
    mécanique d'armement sur les boutons « Supprimer » des cartes MCP/API/skills.

32. **Persistance du stockage** : au premier stockage de ressource de la session,
    vérifier dans la console (`console.log`) ou DevTools → Application → Storage que
    `navigator.storage.persist()` a été appelé. Le navigateur peut refuser — MIAOU
    continue de fonctionner sans erreur dans tous les cas.

33. **Byte-identique & KV cache** : dans une conversation avec un résultat inline
    déjà stocké, envoyer deux messages successifs. Dans DevTools Network, comparer
    les payloads des deux requêtes : le préfixe `system + historique[0..N-2]` (dont
    les messages `role:'tool'` re-hydratés des tours antérieurs) doit être identique
    byte-pour-byte entre les deux requêtes — seul le dernier message `role:'user'`
    diffère. Cela valide que le contenu re-hydraté ne change pas d'un tour à l'autre
    (le JSON est congelé au moment du stockage, pas recalculé).

## Skills (stage 1)

34. **CRUD + cache** : Réglages → Skills → Nouvelle skill. Saisir slug `revue`,
    nom, description, un corps Markdown ; Enregistrer. La carte apparaît en vue.
    Recharger la page → la skill est toujours là (IDB). Désactiver le toggle de la
    carte → état persisté au reload. « Modifier » → la textarea se repeuple avec le
    corps (lecture IDB `getSkillRecord`). « Supprimer » → le bouton s'arme
    (« Confirmer ? », rempli rouge, ~2,6 s) → second clic → disparu, hard delete
    (rien au reload) ; sans second clic, le bouton se désarme tout seul.

35. **Validation slug** : tenter d'enregistrer un slug avec espace, `/`, vide, ou
    doublon d'un slug existant → message d'erreur inline dans la carte, pas d'écriture.

36. **Autocomplétion** : taper `/` puis `rev` dans le composer → dropdown des skills
    activées filtrées (slug **ou** name). ↑↓ navigue, Tab/Entrée complète `/revue `
    **sans envoyer**, Échap ferme. Une skill désactivée n'apparaît jamais.

37. **Injection slash (figée)** : envoyer `/revue analyse ce code`. La bulle user
    n'affiche QUE `/revue analyse ce code` (pas le corps). Dans DevTools Network, le
    message `role:'user'` envoyé contient le corps de la skill concaténé. Recharger →
    la bulle affiche toujours le littéral seul (`displayText`), le payload réenvoyé
    garde le corps (`content` figé). Éditer ensuite cette skill ou la supprimer → le
    message déjà envoyé reste byte-identique (pas de re-résolution au reload/replay).

38. **Slash invalide** : envoyer `/inconnu` ou `/revue` désactivée → erreur locale
    sous le composer, **aucun message envoyé, aucun tour modèle**, saisie préservée.

39b. **Édition d'un message slash — fuite littéral/injecté** : après le test 37,
    cliquer « Éditer » sur la bulle `/revue …`. La **textarea d'édition affiche le
    littéral** (`/revue analyse ce code`), JAMAIS le corps injecté. « Annuler » → la
    bulle se restaure au littéral seul (pas de fuite du corps). Tout ça est vrai au
    premier rendu, après annulation, et après reload — même champ `displayText`.

39c. **Édition d'un message slash — réinjection à l'envoi** : éditer la bulle en
    gardant/modifiant un `/slug` valide et valider. Dans Network, le message renvoyé
    re-bake avec le contenu **courant** de la skill (modifier la skill entre-temps
    doit se refléter ici — re-résolution, pas le contenu figé d'origine). Éditer
    vers un `/slug` invalide/désactivé → erreur affichée **sous la zone d'édition**
    (PAS sous le composer), **thread inchangé**, la bulle reste en mode édition ;
    l'erreur disparaît dès qu'on retape, et la validation réussie la fait disparaître
    (la bulle d'édition est reconstruite). Éditer vers du texte normal → plus de
    `displayText`, la bulle affiche le texte tel quel. Vérifier que le modèle
    n'appelle PAS `miaou__skills__read` de lui-même pour résoudre un `/slug` édité
    (l'injection client le résout en amont).

39d. **Effacement de l'erreur composer à l'envoi** : taper `/inconnu`, envoyer →
    erreur sous le composer. Corriger en message valide et envoyer → l'erreur
    disparaît (tout envoi effectif lève l'erreur affichée sous le composer).

39e. **Pas de double-envoi pendant la résolution d'une slash-skill** : avec
    une skill activée dont le contenu est en IDB, taper `/slug ...` puis presser
    **Entrée deux fois très rapidement** (ou Entrée + clic bouton d'envoi dans la
    foulée). Un SEUL message user doit être poussé, un seul tour modèle lancé —
    l'`await resolveSend` (lecture IDB) ne doit plus laisser passer deux envois
    concurrents (verrou `_sendResolving`). Vérifier aussi le pendant côté édition :
    valider deux fois une bulle en mode édition ne doit produire qu'une
    régénération.

39. **Chemin langage naturel** : avec au moins une skill activée, demander en langage
    naturel une tâche couverte par une skill (sans `/`). Le modèle doit appeler
    `miaou__skills__list` puis `miaou__skills__read(slug)` → ack « Skill consultée :
    … » (informatif, sans bouton annuler) dans la bulle, et le contenu influence sa
    réponse. Vérifier qu'une skill **désactivée** n'apparaît jamais dans `skills__list`
    et que `skills__read` sur elle renvoie une erreur claire (pas un succès vide).

40. **Réinjection cross-turn d'une skill lue** : après le test 39, poursuivre la
    conversation sur un autre tour. Dans Network, le payload doit contenir le
    `role:'tool'` re-hydraté avec le contenu de la skill (via `expandThread`), prouvant
    que le modèle garde l'accès à la skill aux tours suivants.

41. **Export Markdown avec traces d'outils** : sur une conversation où le modèle a
    appelé au moins un outil (ex. test 4 ou 26), cliquer le téléchargement de
    conversation (icône topbar) puis le téléchargement d'un message assistant
    individuel (`.msg-dl`, au survol). Dans les deux `.md` générés, vérifier que
    juste avant le texte de réponse du tour figure un bloc `> **Outil appelé :**`
    (ou `n outils appelés :` si plusieurs dans le même tour) avec nom de l'outil,
    `— intent` si le modèle en a fourni un, arguments JSON, et résultat (ou
    `Résultat (erreur)` en cas d'échec — MCP distant **ou** `js__eval` en échec,
    cf. `ackIsError`). Avec une ressource présentée
    automatiquement (test 28), la note doit donner nom + type MIME **sans**
    embarquer l'image (pas de `data:` dans le fichier). Sur une conversation
    ancienne avec des acks **legacy** (sans `args`, pré-réinjection cross-turn),
    vérifier qu'aucune trace n'apparaît pour ce tour (silencieusement omis, pas
    d'erreur).

42. **Composer sans skill activée** : désactiver ou supprimer tous les skills →
    la légende du composer perd « `/` pour une skill » (elle revient dès qu'un
    skill est réactivé, sans recharger). Envoyer `/inconnu texte` → part comme du
    texte normal, **aucune** erreur « skill inconnue », aucun parsing de slug ;
    l'autocomplétion ne s'ouvre pas sur `/`.

43. **Autocomplete par-dessus les pilules** : avec les sélecteurs de modèle et/ou
    de raisonnement visibles dans le composer, taper `/` → la liste s'ouvre
    **par-dessus** les pilules (elles ne bougent pas, elles sont recouvertes) et
    les libère à la fermeture. Navigation clavier : liste ouverte sans sélection,
    appuyer sur ↑ → sélectionne la **dernière** option (la plus proche du champ),
    ↓ → la première ; les deux bouclent aux extrémités. Même comportement ↑ →
    dernière dans l'autocomplete de la bulle d'édition (liste sous le champ).

44. **« + » topbar sidebar fermée** : fermer la sidebar → logo + nom + bouton `+`
    apparaissent en fondu dans la topbar ; cliquer le `+` crée une nouvelle
    conversation (même effet que « Nouvelle » de la sidebar). Ouvrir la sidebar →
    le `+` disparaît avec le brand et n'est plus cliquable (pas de cible fantôme
    à son ancien emplacement). Au chargement avec un historique **non vide**
    (sidebar ouverte d'office) : aucun flash du brand/`+` avant l'ouverture —
    ils sont masqués en dur tant que `init()` n'a pas posé `.booted` sur `#app`.
    Cliquer le logo ou le mot MIAOU, sidebar ouverte puis fermée, depuis une
    conversation de Général, depuis la page de Général et depuis un autre Espace
    → accueil épuré de Général, champ de saisie prêt.

45. **Recherche plein texte dans les messages** : avec le seed chargé
    (`.claude/skills/run-miaou/seed-fixtures.js`, écrit dans la page par un
    script Playwright — l'ancien `tests/dev-seed.html`, qui s'ouvrait à la
    main, a disparu au lot U-5), taper « ornithorynque » dans la recherche de la
    sidebar (ce mot n'apparaît que dans le contenu d'un message assistant de la
    conversation « Cron — syntaxe et debugging », absent du titre et du résumé)
    → la conversation apparaît dans les résultats. Retirer un caractère pour
    passer à « ornithorynqu » puis tronquer à 2 caractères (ex. « or ») → la
    conversation disparaît (seuil de 3 caractères pour le scan de contenu).
    Effacer la recherche (croix) → la liste complète est restaurée.

## Export / import complet des données (feature E)

46. **Export puis import dans un profil vierge** : avec le seed chargé (ou une
    session comportant plusieurs conversations, souvenirs, skills, ressources et
    serveurs API/MCP), Réglages → catégorie « Données » → « Exporter les
    données » → un fichier `miaou-export-<date>.zip` est téléchargé (format v3,
    lot V-3 : une archive dont `manifest.json` porte l'état et `resources/<id>`
    les octets bruts). Ouvrir une
    fenêtre de navigation privée (ou vider localStorage + IndexedDB du profil),
    charger MIAOU à vide, ouvrir la même catégorie → « Importer les données » →
    sélectionner le fichier → le récapitulatif affiche les bons comptes
    (conversations, résumés, souvenirs, skills, ressources, serveurs, espaces).
    Cliquer
    « Appliquer » (armé, un premier clic arme, le second dans la fenêtre de
    2,6 s confirme) → rechargement de la page → conversations, souvenirs,
    skills, ressources et serveurs API/MCP sont tous restaurés à l'identique
    (y compris les données binaires d'une ressource image, cf. test 28).
47. **Fichier invalide** : sélectionner un fichier qui n'est pas un export MIAOU
    → message d'erreur affiché sous le bouton « Importer les données »
    (pas d'`alert`, pas de recharge de page), le récapitulatif ne s'affiche pas.
    Trois formes à distinguer, puisque le conteneur est reconnu aux **octets**
    (`sniffBackupFormat`) et non à l'extension : un JSON quelconque → « JSON
    invalide » ; un zip quelconque sans `manifest.json` → « Ce zip n'est pas une
    sauvegarde MIAOU » ; un zip protégé par mot de passe portant un
    `manifest.json` (fixture `untracked/muscle/fixtures/enc-backup.zip`) → « Archive
    protégée par mot de passe », **jamais** « JSON invalide » (fflate extrait un
    membre chiffré sans lever d'erreur, cf. lot V-1).
47bis. **Sauvegarde `.json` héritée (v1/v2)** : réimporter une sauvegarde
    antérieure à V-3 → elle passe telle quelle, récapitulatif et application
    identiques. C'est le seul chemin de migration restant dans l'application, et
    il n'est déclenché que par un fichier, jamais par un démarrage.
47ter. **Archive amputée d'un membre** : retirer un membre `resources/<id>`
    d'une sauvegarde v3 (sans toucher au manifeste) → l'import **n'échoue pas** ;
    le récapitulatif porte, **avant** le clic d'application, la ligne « N
    ressource(s) sans données dans l'archive : elles seront importées vides ».
47quater. **Export hors-ligne** : couper le réseau (ou bloquer
    `cdn.jsdelivr.net` dans les outils de développement) sur un onglet où
    fflate n'a **pas** encore été chargé, puis « Exporter les données » → un
    message s'affiche sous le bouton (« Moteur de compression indisponible…
    Réessaie une fois en ligne. »), **aucun fichier n'est téléchargé**. Le
    repli silencieux vers un `.json` non compressé est explicitement refusé :
    il livrerait un fichier différent de ce que l'utilisateur croit avoir.
    Seul chemin nouveau de V-3 qu'aucun verify ne couvre — il exige de couper
    le réseau.
48. **Arm-confirm** : sur un import valide, cliquer une seule fois sur
    « Appliquer » → le bouton passe en état armé (libellé « Confirmer le
    remplacement ») sans effet ; attendre l'expiration du délai (~2,6 s) → le
    bouton revient à son état initial, aucune donnée n'a été modifiée ; refaire
    la sélection du fichier et cliquer deux fois de suite → le remplacement
    s'applique et la page recharge.
49. (Retiré : les Réglages n'ont plus de bouton « Enregistrer » commun.)
49bis. **Import d'un fichier v1 sur une base peuplée** (lot U-4). Un export
    produit par une version de MIAOU antérieure au lot U porte `"version": 1` et
    ses conversations sous `localStorage`, ses résumés en objet indexé. Le
    réimporter **est une migration** : partir d'une session qui a déjà des
    conversations (pas d'un profil vierge — c'est ce qui rend le remplacement
    observable), importer le fichier v1 → le récapitulatif compte les
    conversations et les résumés, l'application recharge, la sidebar affiche
    **les conversations du fichier et elles seules** (aucun résidu de l'état
    précédent), et ouvrir l'une d'elles montre ses messages. Vérifier ensuite
    dans DevTools que `localStorage` ne contient **ni** `miaou-conversations`
    **ni** `miaou-summaries` : l'import route vers IndexedDB et ne réécrit
    jamais les clés héritées. Couvert automatiquement par
    `verify-conv-export-import.mjs`, gardé ici parce que c'est le seul chemin de
    migration que l'utilisateur peut déclencher lui-même.
49ter. **Export sur historique froid** (lot U-4). Après un redémarrage de MIAOU
    et **sans ouvrir aucune conversation**, exporter les données → ouvrir le
    JSON produit : les conversations sont sous `idb.conversations`, chacune avec
    ses `messages` non vides. Un `"messages": []` généralisé signalerait que
    l'export lit le cache RAM au lieu de la base (contrat de l'étage 2 : une
    conversation froide n'a pas ses messages en RAM).

## Pièces jointes — envoi au modèle et persistance (brief A lot 2)

Nécessite un modèle vision-capable (ex. via un backend qui expose des modèles
multimodaux) pour les tests 50-51 ; 52-53 ne nécessitent qu'un texte quelconque.

50. **Image jointe → le modèle décrit le contenu** : joindre une image (trombone
    ou drag&drop) à un message, envoyer. Dans DevTools → Network, le payload de
    CE tour contient `content` en **tableau** pour le message user
    (`[{type:'text',…},{type:'image_url',image_url:{url:'data:image/…;base64,…'}}]`).
    La réponse du modèle doit correctement décrire l'image (preuve que le
    base64 est bien arrivé).
51. **Tour suivant → payload = descripteur, pas de base64** : dans la même
    conversation, envoyer un second message (sans nouvelle pièce jointe).
    Dans Network, le message user du tour précédent apparaît maintenant en
    `content` **string**, contenant une ligne
    `[attachment att-N: image "nom.ext", LxH, TAILLE — content available via miaou__recall_attachment]`
    — **aucun** `data:image` ni base64 dans tout le payload pour ce message.
    Recharger la page et rouvrir la conversation : la forme persistée
    (store IDB `conversations`) est déjà la string avec descripteur
    (vérifiable directement dans DevTools → Application → IndexedDB → `miaou`).
52. **Fichier texte joint → injection directe** : joindre un `.txt`/`.md`/`.py`
    (liste `ATTACHMENT_TEXT_EXTENSIONS`), envoyer. Dans Network, le message user
    de ce tour contient le texte tapé **et** un bloc fencé avec en-tête
    `[attachment att-N: file "nom.ext" — full content inlined below]` suivi du
    contenu du fichier entre ` ``` `. La note finale est ce qui distingue ce
    descripteur de son homologue BINAIRE (« binary content, not inlined »), dont
    il partage la forme d'ouverture. Le modèle doit pouvoir répondre sur le
    contenu du fichier. Tour
    suivant : le même bloc fencé reste identique dans le payload (PAS de
    descripteur pour un attachment texte, contrairement à l'image) —
    comparer les deux payloads octet pour octet sur ce message.
52b. **Texte à extension inconnue → reconnu à son contenu** : joindre un `.tcl`
    (ou un `.drawio`, ou un fichier sans extension) dont le navigateur ne donne
    pas de type. Même injection que le cas 52 (bloc fencé « full content inlined
    below »), jamais « binary content ». Un tel fichier au-delà de 50 Ko :
    descripteur « text content, too large to inline », puis
    `recall_attachment` sur son `att-N` rend soit le texte, soit la note qui
    renvoie vers `js__eval` avec le handle — jamais « non lisible directement ».
    Contre-épreuve : un `.bin` réellement binaire garde « binary content ».
53. **Tour avorté avec image jointe (stop manuel)** : joindre une image,
    envoyer, cliquer stop AVANT ou PENDANT la réponse. Envoyer un message
    supplémentaire dans la même conversation → dans Network, le message user
    qui portait l'image doit apparaître en **string avec descripteur**, jamais
    encore en content parts (la réécriture a bien eu lieu malgré l'abort, pas
    seulement sur une fin normale).

    **54b — Édition d'un message porteur d'une image (c20)** (rattaché au 54,
    non numéroté pour ne pas décaler les références croisées des autres docs) :
    envoyer une image avec un texte, attendre la réponse, puis **éditer** le
    texte de ce message (crayon sur la bulle) et valider. Vérifier :
    - la **vignette** de l'image est toujours dans la bulle réécrite (pas de
      détachement silencieux) ;
    - dans Network, le payload du tour régénéré contient à nouveau le message
      user en **tableau de content parts** avec le `data:image/…;base64,…` —
      c'est un nouveau tour d'attache — et la réponse régénérée **décrit bien
      l'image** (preuve que le modèle la voit encore) ;
    - au tour **suivant** (message supplémentaire, sans nouvelle pièce jointe),
      ce message est re-collapsé en **string avec descripteur**, byte-identique
      au descripteur d'avant l'édition (le collapse recible le dernier user) ;
      contrôler aussi via l'inspecteur de contexte que le volume est retombé ;
    - **ré-éditer** ce même message : la textarea contient le **littéral tapé**,
      jamais le descripteur ni un bloc fencé (doctrine `displayText`) ;
    - variantes : même scénario avec un **fichier texte** joint (le bloc fencé
      reste, pas de descripteur — cf. 53) et avec une édition en `/slug …`
      (corps de skill baké **et** pièce jointe conservés).
54. **Dégradation vision-less** : avec un backend/modèle qui rejette les
    `image_url` (400), joindre une image et envoyer. Vérifier dans Network
    qu'un premier POST échoue (400) puis qu'un second POST part automatiquement
    SANS `image_url` (texte + descripteur à la place) et que la réponse arrive
    normalement (pas de bulle d'erreur visible). Le message user de CE tour
    doit contenir, dans le bloc `<miaou_context>` du payload, une phrase
    signalant que les images ont été remplacées par du texte. Envoyer un
    troisième message (sans nouvelle image) dans la même conversation → un
    seul POST cette fois (pas de nouveau 400/retry, le rejet est mémorisé pour
    ce couple endpoint+modèle). Changer de modèle vision-capable sur le même
    endpoint (si disponible) et joindre une image → doit repartir normalement
    en content parts (le flag de rejet ne doit pas avoir contaminé l'autre
    modèle).
55. **`recall_attachment` round-trip (brief A2, canal de retour)** : dans une conversation avec
    une image jointe déjà réécrite en descripteur (tour suivant, cf. test 51),
    demander explicitement au modèle de **décrire** l'image (par son `att-N` ou
    en langage naturel — p. ex. « quel texte est écrit sur att-1 ? »). Le modèle
    doit appeler `miaou__recall_attachment`, un ack « Pièce jointe rappelée : … »
    doit apparaître dans le fil avec le bloc image affiché (même rendu que
    `resource__present`). **Point clé du canal de retour** : la réponse du modèle doit décrire
    l'image **fidèlement** (pas de confabulation) — la ré-injection (message user
    synthétique porteur de la part image, généré par `expandThread`) fonctionne.
    Vérifier dans l'onglet Network que la requête `/completions` qui suit le
    recall contient bien, **après** le message `role:'tool'`, un message
    `role:'user'` avec une part `image_url` (data URL). Recharger la page et
    rouvrir la conversation : l'ack et son bloc image doivent persister à
    l'identique ; le storage ne doit contenir que `attId` sur l'ack (pas de
    dataUrl `recallImage` persistée — elle est recomputée à chaque envoi).
    Répéter avec un fichier texte joint (le contenu doit revenir en clair, sans
    bloc image ni message synthétique) et, si possible, un binaire non-image (le
    contenu retourné doit être le descripteur + la note « non lisible
    directement », jamais les octets).
56. **Hook d'inflation dispatcher (nécessite un serveur `mcp_docs` — lot D
    miaou-mcp-servers — configuré et activé)** : joindre un fichier binaire
    (ex. PDF), demander au modèle de l'explorer via un outil `docs__*`
    (ex. lister ses pages). Dans Network, le premier appel `tools/call` vers
    ce serveur pour ce `ref` doit porter `content_b64` (et `session_id`) dans
    ses arguments — vérifier qu'ils sont **absents** de l'ack `mcp_call`
    affiché dans le fil (les args visibles/persistés restent les args
    originaux du modèle, sans `content_b64` ni `session_id`). Un second appel
    du modèle sur le **même** `ref` dans le même échange ne doit **plus**
    porter `content_b64` (état « déjà poussé ») mais doit **toujours** porter
    `session_id` (injecté sur chaque appel capable — le serveur en a besoin
    pour localiser sa session). Recharger la page (réinitialise l'état en
    mémoire) et redemander un appel sur ce `ref` dans la même conversation →
    `content_b64` réapparaît dans les args du wire (l'état poussé ne survit
    pas au rechargement, par design). Si possible, simuler une expiration
    TTL côté serveur (ou redémarrer le serveur docs) puis redemander un appel
    sur un `ref` que MIAOU croit déjà poussé → un `REF_UNKNOWN` doit
    déclencher exactement UN rejeu automatique avec le contenu inliné,
    invisible dans le fil : UNE seule ligne d'ack `mcp_call` pour l'échange
    complet, sans classe d'erreur si le rejeu réussit (l'entrée d'ack du
    premier essai est réutilisée par le rejeu — même rendu qu'un rejeu
    `staleSession` ; deux POST visibles dans Network, un seul ack).
57. **Spaces — création et switch (lot C).** Depuis la sidebar, cliquer le
    sélecteur de Space (« Général » par défaut) → menu déroulant. Cliquer
    « + Nouvel espace » → sa page s'ouvre, nom sélectionné : taper « Perso »,
    Entrée. Revenir au sélecteur : le nouveau Space
    apparaît dans la liste. Cliquer dessus → bascule vers ce
    Space : la sidebar se vide (aucune conversation), le fil se réinitialise
    (page de l'Espace), le badge topbar (sidebar repliée) affiche le nom du
    nouveau Space. Revenir au default Space (« Général ») → le badge
    disparaît (exception assumée, brief C, UI).
58. **Spaces — herméticité bidirectionnelle.** Dans « Général », créer une
    conversation « Test A ». Basculer vers « Perso », créer « Test B ».
    Vérifier : la sidebar de « Perso » ne montre que « Test B » ; la
    recherche sidebar dans « Perso » ne retrouve jamais « Test A » (titre ou
    contenu) ; demander au modèle (outil `conv__list`) → ne doit
    lister que « Test B ». Demander explicitement `conv__get` sur
    l'id technique de « Test A » (si connu) depuis « Perso » → réponse
    « introuvable », identique à un id inventé (pas d'oracle). Rebasculer
    vers « Général » → symétrique (« Test A » visible, « Test B » invisible
    partout).
59. **Spaces — mémoire scopée et promotion.** Depuis « Perso », demander au
    modèle de mémoriser un fait (`memory__create`, portée espace). Basculer
    vers « Général » : le souvenir ne doit apparaître ni dans l'injection de
    contexte ni dans l'onglet « Souvenirs » de « Général ». Retourner dans
    « Perso », ouvrir la page de l'Espace, onglet « Souvenirs » → le souvenir est listé
    avec un bouton « Promouvoir en profil ». Cliquer dessus → le souvenir
    disparaît de la liste de « Perso »
    et apparaît dans Réglages → Mémoire (Profil).
    Vérifier qu'il est désormais injecté quel que soit le Space actif.
60. **Spaces — instructions ajoutées, pas substituées.** Dans
    Réglages › Instructions, renseigner un prompt utilisateur non vide. Ouvrir la
    page d'un Space, onglet Instructions, en écrire, Enregistrer. Envoyer un message
    dans ce Space et inspecter la requête réseau (payload du message
    `system`) : le prompt global ET les instructions du Space doivent tous les
    deux être présents (concaténés, séparateur `---`), jamais l'un à la place
    de l'autre. Basculer vers un Space sans instructions → seul le prompt
    global apparaît. Décocher ensuite « Inclure le prompt utilisateur »
    sur le même onglet : le payload ne porte plus que les instructions, l'inspecteur affiche « Prompt utilisateur (exclu par
    l'Espace) » à 0, et Réglages › Instructions nomme le Space sous le
    champ. Dans Général, l'interrupteur est coché, grisé, non cliquable.
61. **Spaces — suppression avec cascade.** Créer un Space de test avec
    au moins une conversation et un souvenir. Page de l'Espace, onglet
    Réglages : la ligne « Supprimer l'espace » dit ce qu'il emporte. Premier clic arme le bouton, second clic dans la fenêtre
    confirme : le Space, ses conversations (et leurs pièces jointes IDB) et
    ses souvenirs scopés disparaissent ; si c'était le Space actif, bascule
    automatique vers « Général ». Un souvenir profil créé en parallèle doit
    rester intact. Vérifier qu'aucun bouton de suppression n'existe sur
    la page du default Space.
62. **Spaces — export/import round-trip.** Créer un second Space avec du
    contenu, exporter (Réglages → Données). Importer ce fichier (remplace
    tout l'état local) : vérifier que le second Space, ses conversations et
    ses souvenirs scopés reviennent identiques, et que le Space actif
    persisté (`miaou-active-space`) est cohérent après le `location.reload()`
    de fin d'import.
63. **Flag vision MANUEL par (serveur, modèle) — brief A2** : ce test couvre
    le silent-failure Ollama, que le test 54 (réactif sur 400) ne peut PAS
    attraper. **Diagnostic préalable** — repérer un modèle sans vision : joindre
    une image à un modèle suspect et l'interroger ; si la réponse (ou le
    raisonnement streamé) mentionne un placeholder brut du type `[img-0]` lu
    comme du texte, le build du modèle n'a pas de projecteur vision. Confirmer
    par un curl direct :
    ```bash
    B64=$(base64 -i /chemin/image.jpg | tr -d '\n')
    curl -s http://HOST:11434/v1/chat/completions -H 'Content-Type: application/json' -d '{
      "model":"MODELE","messages":[{"role":"user","content":[
        {"type":"text","text":"Décris cette image."},
        {"type":"image_url","image_url":{"url":"data:image/jpeg;base64,'"$B64"'"}}]}]}' | python3 -m json.tool
    ```
    Une description hors-sujet / la mention d'un placeholder = pas de vision.
    **Réglage** : ouvrir le drawer des serveurs API, éditer la carte du serveur,
    passer le pill « Vision (images) » du modèle concerné sur « Sans vision ».
    Enregistrer. **Vérification** : joindre une image et envoyer. Dans Network,
    un **seul** POST doit partir (pas de 400/retry), **sans** `image_url` — le
    message user porte le texte + le descripteur, et le bloc `<miaou_context>`
    la phrase de remplacement. Recharger la page : le réglage doit persister (le
    storage `miaou-api-servers[].vision` porte `{ "MODELE": false }`). Repasser
    sur « Activée » : le prochain envoi repart en content parts. Vérifier
    l'isolation : marquer un modèle A « sans vision » ne doit pas dégrader un
    modèle B vision-capable du même serveur (clé par nom de modèle).
64. **Descripteur binaire générique + doctrine docs conditionnelle (brief H)** :
    ce test couvre le déclencheur en AMONT du hook d'inflation (test 56 couvre l'aval,
    une fois l'outil déjà appelé) — le modèle doit choisir d'appeler l'outil
    docs **spontanément**, sans qu'on le lui demande. Nécessite un serveur
    `mcp_docs` (miaou-mcp-servers) configuré et activé.
    - **Sans serveur docs actif** : joindre un fichier binaire quelconque
      (.docx, .zip, .pdf) à un message, envoyer. Dans Network, le message user
      de ce tour contient une ligne `[attachment att-N: file "nom.ext", <mime>,
      <taille> — binary content, not inlined]` dans sa partie texte (pas de
      content part, contrairement à l'image). Le message système ne doit PAS
      contenir la doctrine docs (chercher `content_b64` dans le payload
      `system` : absent).
    - **Avec serveur docs actif** : même envoi. Le payload `system` doit cette
      fois contenir la doctrine docs (mention de `ref`, `content_b64`, et de
      l'exemple `docs__read`). Sans qu'on demande explicitement d'ouvrir le
      fichier, le modèle doit appeler spontanément un outil `docs__*` (typ.
      `docs__list` puis `docs__read`) avec `ref="att-N"` et restituer le
      contenu extrait dans sa réponse.
    - **Généricité** : répéter avec un type de fichier que le serveur docs ne
      sait PAS ouvrir (ex. un `.bin` arbitraire) — le descripteur émis doit
      être structurellement identique (même format, juste le mime qui change),
      le modèle peut alors soit tenter l'outil (qui répondra une erreur propre
      « type non supporté »), soit s'abstenir : dans tous les cas, pas de
      confabulation de contenu.
    - **Cas réel piégeux (documents tabulaires)** : si le `.docx` joint est un
      formulaire dont tout le contenu est dans un tableau Word (aucun
      paragraphe non-vide) — cas réel rencontré en session — le serveur docs
      doit renvoyer un contenu non-vide (fix côté serveur, `docx_tables`,
      hors périmètre MIAOU mais bloquant pour ce test si le serveur n'est pas
      à jour). Un résultat vide de `docs__read` sur un fichier qui contient
      manifestement du texte signale un bug serveur, pas un problème de
      déclenchement côté MIAOU.

65. **Inspecteur de contexte (brief B)** : le compteur `≈ N tok` apparaît dans
    le composer. Activer plusieurs serveurs MCP + skills autotrigger + quelques
    souvenirs → le total augmente visiblement. Ouvrir le volet (clic sur le
    compteur) : les segments de la barre empilée et les lignes de la table
    doivent sommer au total affiché. Envoyer un message → le drawer rouvert
    affiche l'en-tête « dernier envoi réel » (pas simulation). Changer de
    conversation ou de Space → le compteur retombe sur une simulation (en-tête
    « simulation du prochain envoi »). Joindre une image → une ligne « Images
    jointes (très approximatif) » apparaît, comptée à une constante fixe (pas
    au poids du base64). Sur la fiche du serveur (Réglages → Modèles),
    renseigner une fenêtre de contexte pour le modèle courant d'un serveur qui
    ne la déclare pas → le compteur affiche un `%` et passe ambre au-delà de
    80 % d'occupation, et l'inspecteur nomme la source « saisie pour ce
    modèle ».

66. **Usage API réel (Bbis)** : avec un backend qui renvoie `usage` en fin de
    stream (la plupart des endpoints OpenAI-compatibles récents) — envoyer un
    message : la pilule passe de `≈ N tok` (estimé, avant la réponse) à `N tok`
    sans `≈` une fois la réponse reçue. Ouvrir le drawer : le total en pied de
    table n'a plus `≈`, les lignes individuelles le gardent (ventilation par
    bloc jamais mesurée, seulement proratisée) ; une ligne « Réponse (sortie) »
    apparaît avec `completion_tokens`, hors barres. Envoyer un nouveau message →
    la pilule revient à l'estimé `≈` pendant que la nouvelle réponse arrive.
    Boucle d'outils multi-tours : la pilule/le total évoluent au dernier usage
    reçu à chaque tour (pas de somme des tours). Sur un backend qui renvoie
    `prompt_tokens_details.cached_tokens` : une 2e barre fine apparaît collée
    sous la barre principale, proportionnelle à la part en cache. Sur un
    backend qui l'omet (ex. beaucoup de configs Ollama) : la 2e barre reste
    absente, tout le reste retombe sur l'estimé chars/4, sans erreur console.

67. **Nom de fichier proposé par le modèle pour un bloc de code (`filename=`,
    cf. `docs/tools.md`)** : coller/simuler un message assistant avec une fence
    ` ```python filename=fib.py ` → coloration Prism correcte (label `python`
    dans le header), bouton Télécharger propose `fib.py`. Fence sans `filename`
    → non-régression, download `miaou-snippet.py`, coloration inchangée.
    Ancienne forme cassée ` ```python, filename=x.py ` (virgule collée au lang,
    forme testée et rejetée par Julien) → ne doit plus casser Prism (lang
    nettoyé de la virgule terminale), download propose `x.py`. `filename=` sans
    extension (ex. `fibonacci`) → download suffixe l'extension dérivée du
    langage (`fibonacci.py`). Vérifier l'injection : le drawer d'inspection de
    contexte affiche une ligne « Doctrine codeblock » (toujours présente, même
    sans aucun outil actif), comptée dans le total de tokens.

68. **Export HTML standalone** (lot G, `docs/exports.md`) : sur une conversation
    contenant du code, une table Markdown, un raisonnement, au moins une trace
    d'appel d'outil et une image attachée, cliquer le bouton d'export HTML
    (icône jumelle du download Markdown dans la topbar, révélée au survol).
    Ouvrir le fichier téléchargé **hors MIAOU** (double-clic, ou `file://`) et
    vérifier :
    - Aucune requête réseau dans l'onglet Network au chargement, sauf les
      polices Google Fonts (et éventuellement leur échec si offline — dans ce
      cas vérifier que le texte reste lisible via les fallbacks système).
    - Code coloré (Prism) **sans JavaScript** — vérifier dans la source de la
      page qu'aucune balise `<script>` ni `<link>` n'est présente.
    - Un bloc de code dont le langage n'a jamais été affiché à l'écran avant
      l'export (grammaire Prism jamais chargée par l'autoloader) reste lisible
      en texte brut, sans erreur ni bloc vide.
    - Raisonnement et traces d'outils sont des `<details>` **fermés** par
      défaut (dépliables au clic, sans JS — natif au navigateur).
    - La trace d'outil affiche nom, intent (si fourni), arguments, résultat ;
      pour une ressource présentée automatiquement, seulement nom + type MIME
      (jamais de `data:` binaire).
    - L'image attachée est visible inline (data-URI), les caractères
      accentués du titre de conversation sont bien rendus dans `<title>` et
      la topbar de l'export.
    - Le thème (clair/sombre) correspond à celui actif dans MIAOU au moment
      de l'export, figé (pas de bascule au changement de préférence système).
    - Nom de fichier `miaou-<slug-titre>-<YYYY-MM-DD>.html`, avec un titre
      accentué : vérifier que les accents sont translittérés en ASCII dans le
      slug (`café` → `cafe`, pas de tiret à la place).
    - Sur une conversation volumineuse (beaucoup d'images attachées) dépassant
      ~8 Mo, une confirmation navigateur (`confirm()`) apparaît avant le
      téléchargement ; annuler n'écrit aucun fichier.
    - Bouton masqué tant qu'aucune réponse assistant n'existe encore, désactivé
      pendant un streaming en cours (même comportement que le download
      Markdown).
    - Topbar de l'export : logo MIAOU (glyphe animé) à côté du titre et de la
      date d'export, pas isolé au-dessus. Topbar/corps/footer contenus à la
      même largeur de lecture (900px, pas la largeur totale de l'écran sur un
      grand moniteur). Page affichée à échelle réduite (~90%, `zoom` CSS) —
      dégradation gracieuse sur un navigateur sans support `zoom` (page à
      100%, toujours lisible).

69. **Survol du bouton de retitrage (topbar)** : survoler le bouton d'export
    Markdown ou HTML dans la topbar → le bouton de retitrage (icône flèches
    circulaires, à gauche du titre) ne doit PAS apparaître. Survoler le titre
    de la conversation → il apparaît. Glisser la souris du titre vers le
    bouton de retitrage lui-même → il reste visible (ne doit pas disparaître
    sous le curseur).

## Rendu Mermaid (lot E1)

Fixture : `seed-fixtures.js` seed-23 (« Diagrammes Mermaid — rendu et
fallback ») — un bloc mermaid valide, un bloc mermaid invalide, un bloc bash
de contrôle.

70. **Happy path (live)** : demander au modèle un diagramme Mermaid (ou ouvrir
    seed-23). À la fin du message, le bloc ` ```mermaid ` valide s'affiche en
    diagramme rendu (SVG) sous l'en-tête du bloc (langage « mermaid » +
    boutons). L'onglet réseau montre que `mermaid.min.js` (cdnjs) n'est chargé
    qu'à ce moment-là — pas au chargement de la page ni sur une conversation
    sans diagramme.

71. **Pas de rendu pendant le streaming** : pendant qu'une réponse contenant
    un bloc mermaid streame, le bloc reste en source (surlignée ou non) sans
    flicker ni tentative de rendu intermédiaire ; le diagramme n'apparaît
    qu'à la finalisation du message.

72. **Erreur de parse → fallback** : le deuxième bloc de seed-23 (invalide)
    reste en source surlignée, avec la notice discrète « Diagramme invalide —
    source affichée (mermaid : …) » sous le bloc, qui cite le message de
    Mermaid. Aucun rendu cassé, aucun nœud d'erreur Mermaid résiduel en bas de
    page (inspecter `document.body`). Le bouton de bascule reste caché sur ce
    bloc. Le bloc bash de contrôle n'a ni bouton de bascule ni tentative de
    rendu.

73. **Toggle diagramme ↔ source** : sur le bloc valide, le bouton « diagramme »
    (3 nœuds reliés, dans les actions de l'en-tête) bascule entre vue rendue et
    source ; l'en-tête (langage + copier/télécharger/bascule) reste visible
    dans les deux états ; copier et télécharger renvoient toujours la SOURCE
    mermaid, pas le SVG. Le bouton est accentué quand la vue rendue est
    affichée.

74. **Thème** : basculer clair ↔ sombre (Réglages, et aussi via la préférence
    OS en mode « system ») → les diagrammes déjà rendus se re-rendent dans le
    thème Mermaid correspondant (clair = `default`, sombre = `dark`), sans
    flash de source ni doublon de vue. Un bloc en état d'erreur reste en
    erreur (pas de nouvelle tentative).

75. **Historique et re-render** : recharger la page puis rouvrir la
    conversation → les diagrammes se rendent au reload. Éditer le message
    user et régénérer, ou basculer la coloration syntaxique (Réglages) →
    re-render complet du fil sans doublon de `.mermaid-view`. Hors-ligne
    (couper le réseau, vider le cache) : les blocs mermaid restent en source
    surlignée, silencieusement — aucun message d'erreur bloquant.

## Préviz sandboxée HTML/SVG (lot E2)

Fixture : `seed-fixtures.js` seed-24 (« Préviz sandboxée — HTML et SVG »)
— page HTML dont le script sonde `localStorage`, SVG animé avec `<script>`
embarqué, bloc xml de contrôle.

76. **Sandbox effective (localStorage)** : sur le bloc html de seed-24,
    cliquer le bouton « œil » → l'aperçu s'ouvre à la place de la source
    (l'en-tête du bloc reste visible, l'œil passe en accent) et la page rendue
    affiche « localStorage inaccessible (SecurityError) — sandbox effective. »
    Si elle affichait « ACCESSIBLE », la sandbox est cassée — arrêter tout et
    vérifier l'attribut `sandbox` de l'iframe (`allow-scripts` seul, JAMAIS
    `allow-same-origin`).

77. **SVG à script embarqué, confiné** : sur le bloc svg, l'aperçu montre le
    cercle qui alterne tomato/steelblue (le `<script>` du SVG s'exécute) ;
    la page MIAOU autour reste intacte (aucun accès au DOM parent). Le bloc
    xml de contrôle n'a PAS de bouton « œil ».

78. **Fermer / rouvrir / re-render** : le bouton × restaure la vue source.
    Re-cliquer l'œil ré-ouvre. Éditer le message user amont pour changer le
    contenu du bloc, régénérer, puis cliquer l'œil → l'aperçu reflète la
    source COURANTE (re-render, pas de cache). Un seul aperçu par bloc
    (re-clics successifs ne dupliquent pas l'iframe).

79. **Hauteur et scroll** : sur un contenu HTML plus haut que 420px, l'iframe
    garde sa hauteur fixe et le contenu scrolle À L'INTÉRIEUR de l'iframe (le
    fil de conversation ne bouge pas). Fond de l'aperçu blanc dans les deux
    thèmes MIAOU.

## Lightbox & exports d'image Mermaid (lot E3)

Fixture : `seed-fixtures.js` seed-23 — le diagramme de séquence valide
porte `filename=flux-oauth.mmd` (exercice du nommage d'export).

80. **Exports SVG et PNG depuis la vue** : sur le diagramme rendu de seed-23,
    survoler la vue → la barre d'actions (agrandir, SVG, PNG) devient pleinement
    visible en haut à droite. « SVG » télécharge `flux-oauth.svg` (s'ouvre dans
    un navigateur, dimensions correctes — pas 300×150). « PNG » télécharge
    `flux-oauth.png` en 2x, **fond opaque** de la couleur `--code-bg` du thème
    actif : refaire l'export dans les DEUX thèmes, les deux PNG doivent rester
    lisibles collés sur un fond blanc (pas de texte clair sur transparent).
    Sur un bloc mermaid sans `filename=`, les noms retombent sur
    `miaou-diagram.svg` / `miaou-diagram.png`.

81. **Lightbox — ouverture et pan/zoom** : cliquer « agrandir » → overlay
    plein écran sombre, diagramme centré sur fond `--code-bg`, jamais agrandi
    au-delà de sa taille native à l'ouverture. Molette = zoom centré sur le
    curseur (le point sous le curseur ne bouge pas) ; drag = pan (curseur
    grab/grabbing), y compris en sortant de la fenêtre pendant le drag ;
    double-clic = retour à l'état initial (fit centré).

82. **Lightbox — fermetures** : Escape ferme la lightbox et NE ferme rien
    d'autre (rouvrir avec les Réglages ouverts derrière : premier Esc =
    lightbox, deuxième = Réglages). Clic sans mouvement sur le fond sombre hors
    diagramme ferme ; un drag qui se termine sur le fond ne ferme PAS. Le
    bouton × ferme. Les boutons SVG/PNG de la lightbox téléchargent les mêmes
    fichiers que ceux de la vue.

83. **Lightbox — cycle et thème** : fermer puis rouvrir la lightbox
    (transform réinitialisée, pas d'état résiduel). Changer de thème pendant
    que la lightbox est FERMÉE puis rouvrir depuis la vue re-rendue → le
    diagramme agrandi suit le nouveau thème.

## Export HTML avec SVG Mermaid embarqué (lot E4)

Fixture : `seed-fixtures.js` seed-23 (un diagramme valide + un bloc mermaid
invalide).

84. **Export en ligne** : sur seed-23 (diagramme rendu à l'écran), exporter la
    conversation en HTML. Ouvrir le fichier **avec JS désactivé** (ou
    `exportInteractive` décoché) : le diagramme est visible, stylé (couleurs du
    thème exporté, pas du noir sur noir), correctement dimensionné. Sous le
    diagramme, « Source mermaid » replié ; déplié → la source surlignée avec
    son en-tête de langage. Le bloc mermaid INVALIDE de seed-23 reste en source
    surlignée, sans vue vide ni message d'erreur parasite.

85. **Export interactif** : avec `exportInteractive` actif et JS activé, la
    source dépliée porte les boutons copier/télécharger ; « télécharger »
    propose `flux-oauth.mmd` (le `data-filename` du fence est sérialisé).

86. **Export hors-ligne** : couper le réseau, recharger MIAOU (Mermaid non
    chargé), ouvrir seed-23 (sources surlignées, pas de rendu) et exporter →
    l'export aboutit, les blocs mermaid restent en source surlignée avec
    en-tête de langage (comportement lot G, aucune régression, pas de blocage
    sur le CDN). L'indicateur d'activité « export HTML… » apparaît pendant la
    tentative puis disparaît.

87. **Thèmes** : exporter seed-23 dans les deux thèmes → à l'ouverture, le
    SVG embarqué suit le thème de l'export (fond `--code-bg`, couleurs Mermaid
    cohérentes avec l'écran au moment de l'export). Basculer le thème du
    fichier (bouton soleil/lune), **JS désactivé compris** : le diagramme
    change de variante avec le reste de la page, un seul diagramme visible à
    la fois. Idem pour un `.md` converti en HTML. Un diagramme qui fixe son
    thème (`%%{init: {'theme': 'forest'}}%%`) garde le sien dans les deux.

## Palette de commandes (lot F)

88. **Ouverture / fermeture** : Ctrl+K (Cmd+K sur Mac) ouvre l'overlay centré,
    input focalisé. Ré-appuyer sur Ctrl/Cmd+K ferme. Escape ferme aussi. La
    barre de recherche du navigateur ne se déclenche pas (preventDefault).
    À la fermeture, le focus revient au composer.

89. **Filtrage et navigation clavier** : taper filtre la liste en temps réel
    (ex. « régl » → « Ouvrir les réglages »). ↑/↓ déplacent la sélection (wrap
    aux bornes), Entrée lance la commande sélectionnée. Une liste vide affiche
    « Aucun résultat ».

90. **Round-trip clavier de chaque commande** : lancer au clavier seul
    (Ctrl/Cmd+K → filtrer → Entrée) : nouvelle conversation, réglages, souvenirs,
    résumés, gérer les skills, serveurs MCP, inspecteur de contexte. Chacune
    ouvre la cible attendue et la palette se ferme.

91. **Commandes contextuelles masquées** : sans conversation ouverte, « Exporter
    la conversation (Markdown/HTML) » n'apparaît pas. Sans skill activée,
    « Invoquer une skill » absente. Avec un seul espace, « Changer d'espace »
    absente. Sans modèles chargés, « Changer de modèle » absente.

92. **Bascule thème** : « Basculer clair / sombre » alterne le thème (et persiste,
    visible en rouvrant les Réglages). Depuis un thème `auto`, part sur `dark`
    puis alterne.

93. **Bascule coloration** : « Basculer la coloration syntaxique » inverse la
    coloration (vérifier un bloc de code dans le thread) et la checkbox des
    Réglages reflète le nouvel état.

94. **Sous-mode modèle** : « Changer de modèle » → l'input filtre la liste des
    modèles, `✓` sur le modèle actif. Choisir applique l'override de conversation
    (pastille composer à jour). Escape revient à la racine (pas fermeture directe).

95. **Sous-mode skill** : « Invoquer une skill » → liste des skills activées.
    Choisir insère `/slug ` dans le composer, focus au composer, prêt à compléter
    et envoyer (l'envoi n'est PAS automatique).

96. **Sous-mode espace** : « Changer d'espace » → liste des espaces, `✓` sur
    l'actif. Choisir bascule d'espace (sidebar/fil suivent).

97. **Sous-mode recherche conversation — cross-Space** : « Rechercher une
    conversation » → taper une requête matchant des conversations dans PLUSIEURS
    espaces. Les résultats du Space actif apparaissent en tête (même à pertinence
    moindre) ; les autres sont annotés du nom de leur espace. Choisir une conv
    d'un autre espace **bascule** vers cet espace puis l'ouvre (le fil affiché
    n'est jamais hors de l'espace actif).

98. **Profondeur Escape / sous-mode** : dans un sous-mode, Escape revient à la
    racine (liste des commandes) sans fermer ; un second Escape ferme la palette.

99. **Raccourci multi-OS** : vérifier Ctrl+K sous Linux/Windows et Cmd+K sous
     macOS (le handler teste `metaKey || ctrlKey`). Alt+K ou Ctrl+Shift+K
     n'ouvrent PAS la palette.

100. **Mode raccourci (touches orange)** : à l'ouverture (champ vide), chaque
     ligne racine porte un badge de touche à gauche (N, F, M…), teinté orange. Placeholder « Taper un raccourci, ou Espace
     pour filtrer… ». Appuyer une lettre (ex. `S`) lance la commande (Serveurs
     MCP) sans Entrée et ferme la palette.

101. **Bascule filtre par Espace** : palette ouverte (champ vide), appuyer
     **Espace** : rien ne s'insère dans le champ, le placeholder devient « Filtrer
     les commandes… », les badges passent au neutre (gris). Taper `s` filtre
     désormais la liste (ne lance PAS Serveurs MCP). Vider le champ → retour au
     mode raccourci (badges orange). Escape en mode filtre désarme d'abord
     (retour raccourci), un second Escape ferme.

102. **Raccourci contextuel** : sans conversation ouverte, `D`/`W` (exports)
     n'ont pas d'effet (commande masquée, `enabled()` réévalué à la frappe).
     Ouvrir une conversation puis `D` télécharge le .md.

## Synchro multi-onglets (lot J — BroadcastChannel)

Tests à faire dans **deux onglets du même navigateur** (A et B), même origine.
BroadcastChannel est same-origin/same-browser : un autre navigateur ou une
navigation privée séparée ne partagent rien (attendu).

103. **Rehydratation de la réponse — LE bug du piège 24(b)** : ouvrir la même
     conversation dans A et B. Envoyer un message depuis A, laisser la réponse
     se terminer. **La réponse assistant doit apparaître dans B sans action**
     (ni reload, ni navigation). Régression à surveiller en priorité : avant le
     fix, B restait « en retard d'un tour » (la dernière réponse n'apparaissait
     qu'après navigation d'historique ou reload). Enchaîner plusieurs tours :
     chaque réponse arrive dans B au fur et à mesure, y compris la dernière.

104. **Readonly pendant génération d'un pair** : pendant que A génère (tester
     avec un modèle assez lent pour voir l'état), B affiche le bandeau « réponse
     en cours dans un autre onglet », composer et boutons de mutation grisés,
     lecture + scroll intacts. À la fin, B se déverrouille ET affiche la réponse.

105. **Onglet ouvert PENDANT la génération** : lancer une génération dans A, puis
     ouvrir la même conv dans B pendant que ça tourne → B se verrouille au
     premier heartbeat (≤ 5 s), sans avoir vu le `-started` initial.

106. **Soft-lock (même conv, sans génération)** : ouvrir la même conv dans A et
     B → bandeau « aussi ouverte dans un autre onglet » des deux côtés. Fermer B
     (ou changer de conv) → le bandeau disparaît dans A.

107. **Modifications hors conv affichée** : dans A, épingler/rencommer/supprimer
     une conversation NON affichée dans B → la sidebar de B se rafraîchit sans
     toucher au fil affiché ni au draft du composer de B.

108. **Réglages** : changer thème / serveur API actif / serveurs MCP dans A →
     B applique le changement (thème, sélecteur, pilule) **sans** vider un draft
     en cours ni interrompre une génération locale de B.

109. **Suppression de la conv affichée** : afficher la même conv dans A et B,
     la supprimer depuis A → B revient à l'accueil (non destructif).

110. **Import / reset** : importer des données (feature E) dans A → B recharge
     franchement (`full-reload`), comme A.

111. **Dégradation** : dans un navigateur sans BroadcastChannel (ou `file://` à
     origine opaque selon le navigateur), l'app fonctionne normalement en mono-
     onglet, aucune erreur console — la synchro est simplement inerte.

Script de non-régression partiel : `.claude/skills/run-miaou/verify-multitab-sync.mjs`
(deux pages sur un contexte partagé, `fetch` stubé, stream lent pour déclencher
le heartbeat) — couvre 104/105 en synthétique ; le reste est manuel.

112. **Groupe d'acks (ticker, brief N)** : une conversation où le modèle
     enchaîne ≥3 outils dans un même tour. Vérifier : 1 ack = rendu identique
     à avant le lot N (pas de badge, pas de chrome) ; dès le 2e ack, mode
     compact avec ticker (le slot bascule verticalement vers le nouvel ack,
     `transform` seulement, sans à-coup de layout) et badge « N étapes » à
     jour en direct ; clic sur le badge → liste complète (agrandissement
     vertical fluide, chevrons individuels intacts) ; reclic → retour compact
     (le dernier ack) avec le même agrandissement vertical ; déplier le détail
     du slot compact puis laisser arriver un nouvel ack → il arrive déjà
     déplié (héritage) ; recharger la conversation → groupe reconstruit sans
     animation, compact par défaut. Réglage **Animations** (Réglages →
     Apparence) : `Réduites` coupe le ticker ET l'agrandissement vertical
     (bascule instantanée) ; `Système` suit `prefers-reduced-motion` du
     système (basculer la préférence OS pendant que MIAOU est ouvert doit
     re-appliquer le gate en direct, comme le thème). Export HTML de cette
     conversation : acks rendus en `<details>` repliés comme avant le lot N,
     aucune trace du ticker.
  6. **Kill-switch global reduced-motion** — le réglage `Réduites` ne coupe pas
     que les acks : `html[data-motion="reduced"]` (base.css) neutralise TOUTES
     les transitions/animations du projet. Vérifier à vue en `Réduites` : arrivée
     de messages sans le fade `rise`, ouverture des drawers/catégories de
     réglages instantanée, spinner de chargement figé, curseur de streaming sans
     `blink`, patienteur sans pulse ni points animés, scroll vers une proposition
     de confirmation instantané (pas de smooth). Repasser en `Normales` : tout
     revient. Le clin d'œil de boot garde son propre gate `@media` (il tourne
     avant que le réglage JS soit appliqué).

Script de non-régression : `.claude/skills/run-miaou/verify-ack-ticker.mjs`
(simule l'arrivée de 5 acks via `placeToolAck` dans une bulle assistant
fraîche — seuil, ticker, toggle liste/compact, héritage slot-expanded, gate
Animations) — couvre le comportement synthétique ; le rendu en conversation
réelle et l'export restent manuels.

## Interjections mid-génération (lot Q)

À valider dans une vraie conversation avec un modèle qui enchaîne des outils
(pour observer le drain B). Voir `docs/interjections.md` pour le modèle mental.

1. **Mise en file pendant une boucle d'outils** — lancer une requête qui
   déclenche plusieurs appels d'outils. Pendant que le modèle travaille, taper
   un message + Entrée : il ne s'envoie PAS directement, il apparaît en puce
   au-dessus du composer, le composer se vide, le placeholder indique le mode
   file. Le bouton reste un stop. À la frontière de tour suivante, la puce
   « embarque » (liséré balayant), décolle, et une bulle user apparaît dans le
   fil, SOUS les acks du tour interrompu ; le modèle en tient compte au tour
   suivant. La bulle user et la bulle assistant d'acks au-dessus ont toutes deux
   un horodatage.
2. **Réaiguillage effectif** — pendant une longue série d'outils, taper « arrête,
   fais plutôt X ». Vérifier que le modèle réoriente AVANT d'avoir fini la série
   (pas seulement après).
3. **Fusion** — mettre deux interjections en file rapidement (deux puces, la
   légende passe au pluriel). Au drain, elles arrivent en UNE seule bulle user
   (littéraux joints par ligne vide).
4. **Annulation** — cliquer la croix d'une puce : elle plonge et disparaît, la
   file se vide si c'était la dernière.
5. **Édition** — cliquer le corps d'une puce : elle disparaît, son texte remplit
   le composer (préfixé à un éventuel brouillon). Ré-appuyer Entrée pendant que
   le modèle travaille encore : ça RE-MET en file (pas d'envoi direct).
6. **Reflux sur stop** — mettre une interjection en file, puis cliquer le bouton
   stop : la génération s'arrête ET l'interjection reflue dans le composer
   (jamais d'envoi auto après un arrêt). Avec une question `ask_confirmation`
   en attente, le stop l'abandonne aussi (ack « abandonnée »).
7. **Envoi auto (drain A)** — taper une interjection juste au moment où le modèle
   finit sa réponse (trop tard pour un drain B). À la fin nominale, elle part
   automatiquement comme nouvel échange.
8. **Slug invalide bloqué à la file** — pendant une génération, taper `/inconnu …`
   + Entrée : refus immédiat avec l'erreur composer habituelle, saisie préservée,
   rien mis en file (validation à l'enqueue, pas au drain).
9. **Pièce jointe refusée** — joindre un fichier puis taper + Entrée pendant une
   génération : refus visible, la pièce n'est pas mise en file ni détachée.
10. **Reload après interjection** — recharger la page sur une conversation qui a
    connu une interjection mid-boucle : le fil doit se reconstruire À L'IDENTIQUE
    (acks du tour interrompu dans une bulle assistant avec en-tête + horodatage,
    puis la bulle user d'interjection, puis la suite), sans acks nus flottants ni
    bulle assistant vide parasite.

## Écriture incrémentale de ressources (lot Y)

Script de non-régression : `.claude/skills/run-miaou/verify-resource-append.mjs`
(couvre append nominal, gardes de famille, `emit` vers un `output_handle`, flush
sur échec guest, cas moteur multi-tours, append d'un agent sur une ressource
déléguée). Il appelle les handlers natifs directement — le lot ne touche ni au
streaming ni à la boucle d'outils.

Ce qui reste à l'œil, avec un vrai modèle :

1. **Le modèle trouve l'outil seul.** Sur une tâche « récupère ces N JSON et
   fais-m'en un CSV », vérifier qu'il enchaîne `resource__create` puis des
   `resource__append` (ou un `js__eval` + `output_handle`), plutôt que de
   déléguer à un agent ou de tout réécrire à chaque tour — c'est le cas réel qui
   a motivé le lot. Un modèle qui recrée une ressource par étape a mal lu la
   doctrine, pas mal utilisé l'outil.
2. **Rendu de l'ack.** « Ressource complétée : nom (+N car., X ko au total) »,
   icône colis, bouton de téléchargement présent et fonctionnel (c'est le seul
   ack de l'appel : sans lui, aucune affordance).
3. **Reload.** Après plusieurs appends puis rechargement, la ressource se
   retélécharge complète depuis l'ack du fil.
4. **Travail partiel.** Faire écrire au modèle une boucle `emit` volontairement
   trop longue (dépassement du timeout) : la ressource doit contenir ce qui a été
   émis avant l'interruption, le modèle doit dire qu'il a été coupé, et l'ack
   « Ressource complétée » doit apparaître **en rouge** avec la mention
   « interrompu » — tout en gardant le décompte de ce qui a été sauvé. Vérifier
   aussi qu'il reste rouge **après rechargement** (le champ `ok` est persisté).
5. **Faux positif à ne pas voir.** Faire renvoyer au modèle une valeur au-dessus
   du cap de sortie tout en émettant normalement : le retour est refusé, mais
   l'écriture est complète — l'ack `resource_appended` doit rester **neutre**
   (seul l'ack `js_eval` est rouge). C'est la distinction que le code fait entre
   « calcul interrompu » et « retour refusé ».

## Titre disponible tôt (lot AA)

La cascade des trois niveaux — extrait instantané, titrage précoce, titrage de
fin d'échange — n'est pas testable en pur : les deux premiers touchent la
projection de méta, la propagation multi-onglets et l'ordre d'émission de deux
requêtes. Un script de vérification runtime couvre les points 1 à 8 ci-dessous
(`verify-early-title.mjs`, modèle stubé, 23 contrôles) ; les points 9 et 10
demandent un vrai backend. Deux pièges de harnais y ont été payés, notés dans le
script : le **chat doit être servi en SSE** (un stub JSON laisse le message
assistant à `content` vide, `maybeTitle` s'abstient alors à raison et le script
lit « le niveau 3 ne titre pas » sur un défaut de son propre montage), et la
retenue des réponses doit passer par un **flag lu dans le handler unique**,
jamais par un second `page.route` posé par-dessus.

1. **Extrait à la seconde zéro.** Envoyer un premier message : la sidebar **et**
   la topbar affichent le début du message **en italique**, immédiatement. Le
   titre de l'onglet l'affiche **sans** italique (il n'en a pas, et distinguer
   les conversations entre onglets prime sur signaler le statut du titre).
2. **Le titre remplace l'extrait.** Quand le titrage précoce aboutit, l'italique
   disparaît des deux surfaces.
3. **Ligne froide** (le point dur du lot). Forcer l'éviction du cache de
   messages de la conversation, puis re-rendre la liste : la ligne affiche
   toujours son libellé. Sans la projection de `snippet` dans
   `listAllConversations`, elle retomberait sur « Nouvelle conversation » —
   correct sur la conversation chaude, muet ailleurs, et invisible en test pur.
4. **Agent.** Un agent affiche son `agentIntent`, **sans italique** (c'est un
   libellé définitif, pas une attente), et ne porte **aucun** `snippet` en base
   (à lire en IDB, pas à l'écran : l'absence est l'invariant, l'affichage
   correct ne la prouve pas).
5. **Bandeau de parent.** Pendant qu'un échange parent tourne, le bandeau d'un
   agent affiche le libellé du parent — c'est le cas qui a motivé le lot (un
   agent annonçait « lancé par Nouvelle conversation »).
6. **Titre manuel.** Nommer la conversation avant d'envoyer : ni le niveau 2 ni
   le niveau 3 ne l'écrasent, et aucun extrait n'est écrit.
7. **Réglage désactivé.** `Titre dès l'envoi` décoché : aucun appel de titrage à
   l'envoi, `onFinal` titre comme avant le lot.
8. **Second onglet.** Une conversation **listée sans être ouverte** dans un autre
   onglet reçoit le titre : le récepteur `render-list` relit la méta **après**
   son `await` (piège 24 b). Couvert par le script en injectant l'enveloppe dans
   `_onSyncRawMessage` — BroadcastChannel ne traverse pas deux pages `file://`,
   et le transport n'est de toute façon pas ce qu'on teste ici.
9. **Message sans texte.** Envoyer une image seule : aucun extrait (rien à
   afficher), aucun titrage précoce, le niveau 3 titre normalement.
10. **Latence du premier token.** Sur un backend qui sérialise par modèle
    (Ollama), constater le décalage assumé : le titrage part en premier et
    retarde le début de la réponse. C'est la contrepartie du lot, pas un bug —
    c'est ce que le réglage permet d'inverser.

## Autorisation OAuth d'un serveur MCP (campagne AB-3)

Le contrat côté serveur est livré par `mcp_proxy` (dépôt `miaou-mcp-servers`,
sous-lots AB-1 et AB-2). Rien de ce qui suit n'est couvert par QuickJS : les
prédicats le sont, le round-trip réseau et le rendu ne le sont pas.

**Montage.** Deux proxys, celui d'AB-1 servant de serveur tiers exigeant OAuth à
celui d'AB-2 (procédure détaillée dans le `HANDOVER-AB-2.md` de ce dépôt) :

```bash
# amont : sert mcp_bench derrière l'auth entrante + son AS de développement
uv run mcp_proxy.py --config /tmp/ab2-upstream.json --with-dev-auth 8797 --dev-auth-auto-approve
# aval : le consomme en HttpUpstream OAuth
uv run mcp_proxy.py --config /tmp/ab2-consumer.json
```

Le port **8765 est celui du proxy permanent de Julien** : utiliser 8797/8798/8799
et des configs hors dépôt (`/tmp`). Vérifier avec
`lsof -nP -iTCP:<port> -sTCP:LISTEN` avant ET après, tuer par PID.
Configurer le proxy aval comme serveur MCP dans MIAOU, puis :

1. **Refus nominal.** Demander au modèle d'appeler un outil de l'upstream non
   autorisé. La ligne d'appel devient rouge et porte un lien **Autoriser** suivi
   de l'origine en clair (`127.0.0.1:8799`). Le modèle **termine sa réponse** en
   signalant que l'action attend une autorisation — il ne réessaie pas, et ne
   prétend pas pouvoir autoriser lui-même.
2. **Survie au rechargement.** Recharger la page (F5), rouvrir la conversation :
   le lien est **toujours là**. C'est ce que la persistance via
   `ACK_COPY_FIELDS` achète — sans elle, le lien disparaîtrait et il faudrait
   relancer un appel pour le retrouver.
3. **Parcours complet.** Cliquer : la page d'autorisation s'ouvre dans un nouvel
   onglet, le proxy reçoit son callback. Redemander la même chose au modèle :
   l'appel passe.
4. **Absence des exports.** Exporter la conversation en HTML **et** en Markdown :
   ni le lien, ni l'URL, ni le mot « Autoriser » n'y figurent, mais l'appel
   échoué **est** présent, marqué en erreur.
5. **URL irrecevable.** Forcer le proxy à renvoyer une `authorization_url` en
   `http://` vers un hôte non-loopback (éditer sa config, ou intercepter) :
   **aucun lien** ne doit apparaître, la ligne reste rouge avec son message.
   C'est le cas de refus de la garde, celui qui compte le plus et le seul
   qu'aucune manipulation nominale ne produit.
6. **`upstream` sans URL.** Un refus dont `authorization_url` vaut `null` : ack
   rouge, message affiché, aucun lien — le proxy n'a rien à proposer.
7. **Génération détachée.** Lancer l'appel dans une conversation, basculer sur
   une autre pendant le round-trip, revenir : le lien est là. C'est le chemin
   « muter la donnée toujours, peindre si le nœud existe » (piège 28).
8. **Outil `status`.** Appeler `<carte>__status` : il rend l'état de tous les
   upstreams du proxy. Vérifier qu'un 403 par scope insuffisant y est rapporté
   **comme tel**, et non comme une autorisation manquante — relancer le parcours
   ne répare pas une config de scopes.

**Signalement avant l'échec (lot AB-5).** Les cas ci-dessus supposent tous qu'un
appel a déjà échoué. Ceux-ci se vérifient **sans jamais appeler d'outil**, sur le
même montage, en rechargeant simplement MIAOU :

9. **Pastille au démarrage.** Recharger la page. Une pastille « 1 serveur à
   autoriser » apparaît en topbar, à côté du compteur d'agents, sans qu'aucun
   message n'ait été envoyé. Cliquer : le drawer des serveurs MCP s'ouvre.
10. **Carte dégradée.** Sur la carte du proxy, la pill n'est ni verte ni rouge :
    « ● Connecté — N outils, 1 **service** à autoriser ». Le compte d'outils
    reste exact — les outils de l'upstream non autorisé **sont** listés. Une
    ligne apparaît sous la pill, portant le nom de l'upstream et un bouton
    **Autoriser**.
11. **Composition de l'origine.** Le bouton doit pointer sur l'origine de l'URL
    saisie dans la carte, pas sur celle que le proxy croit avoir. À vérifier en
    configurant le serveur MCP par un **nom d'hôte** plutôt que par
    `127.0.0.1` — le proxy ne connaît que son loopback d'écoute, et une
    composition fautive se verrait ici et nulle part ailleurs.
12. **Retour de focus.** Cliquer « Autoriser », mener le parcours dans l'autre
    onglet, puis **revenir sur l'onglet MIAOU sans rien faire d'autre** : la
    pastille disparaît et la carte repasse au vert d'elle-même. C'est le seul
    signal dont MIAOU dispose ; il n'y a pas de polling.
13. **Proxy sain.** Avec un proxy dont tous les upstreams sont autorisés (ou
    sans OAuth du tout) : aucune pastille, pill verte habituelle, aucune ligne
    d'upstream. Le cas courant ne doit rien voir changer.
14. **Plusieurs upstreams, et les deux mots.** Configurer deux upstreams OAuth
    non autorisés sur le même proxy : **deux** lignes sous la même pill, la pill
    dit « 2 **services** à autoriser », et la pastille de topbar continue de dire
    « 1 **serveur** ». Les deux comptes ne portent pas sur la même chose — la
    carte compte ce que ce proxy agrège, la pastille compte les cartes à
    ouvrir — et c'est précisément pourquoi ils n'emploient pas le même mot. Les
    voir dire tous deux « serveur » serait la régression à rattraper ici.

## Propriétés déclarées des modèles (lot AF)

Sur un serveur au schéma Mistral (`/v1/models` avec `max_context_length` et un
objet `capabilities`), sélecteur de modèle activé dans les réglages :

1. **Appareil photo.** Un modèle déclaré `vision: true` porte l'appareil photo
   sur le bouton de modèle du composer et dans sa ligne du menu. Un modèle
   déclaré sans vision, ou dont le serveur ne dit rien, n'en porte pas.
2. **Fiche serveur.** Pour un modèle dont la vision est déclarée, le champ
   « Vision (images) » affiche un libellé figé à la place de la pilule. Changer
   le modèle de la fiche vers un modèle non déclaré fait revenir la pilule.
3. **Déclaration contre flag manuel.** Poser « Sans vision » sur un modèle
   non déclaré, puis faire déclarer la vision par le serveur (ou changer de
   serveur) : les images partent, la déclaration l'emporte.
4. **Raisonnement.** Un modèle déclaré sans raisonnement masque le sélecteur
   de niveau de raisonnement, et `reasoning_effort` n'est pas envoyé
   (vérifiable dans l'onglet réseau). Choisir « high » sur un modèle qui
   raisonne, passer sur un modèle déclaré sans, puis revenir : le sélecteur
   réaffiche « high ». Même chose après rechargement de la conversation.
5. **Inspecteur.** La ligne des capacités nomme lecture d'images, outils et
   raisonnement, et « inconnu » pour ce que le serveur ne déclare pas.

Sur un **Ollama** (URL en `/v1`, derrière un proxy qui laisse passer CORS) :

6. **Modèle froid.** Décharger le modèle (`ollama stop <modèle>`), recharger
   MIAOU : l'inspecteur donne la dernière mesure (« dernière mesure ») ou, sur
   une installation neuve, le maximum déclaré par `/api/show`. Les capacités
   sont celles de `/api/show`, outils et raisonnement compris pour un GGUF.
7. **Mesure après un appel.** Envoyer un message : à la fin de la réponse,
   l'inspecteur passe à la fenêtre servie (« mesurée sur le serveur pendant
   cette session »), par exemple 32768 sous `OLLAMA_CONTEXT_LENGTH=32768`.
   Dans l'onglet réseau, un seul `/api/ps` après l'échange, aucun au suivant.
8. **Changement de modèle.** Choisir un autre modèle dans le sélecteur : un
   `/api/show` part pour lui, et l'appareil photo suit sa déclaration.
9. **Glyphe de la fiche.** Changer la config d'Ollama, puis cliquer le glyphe
   de rafraîchissement de la fiche serveur : liste, `/api/tags`, `/api/ps` et
   `/api/show` repartent, sans recharger la page.
10. **Passerelle non-Ollama.** Sur le backend au schéma Mistral, l'onglet
    réseau montre un `/api/tags` en 404 par chargement de liste, et aucun
    `/api/ps` ni `/api/show`.

## Bibliothèque d'Espace : écritures concurrentes et second onglet

Les purs (`normalizeLibraryName`, `libraryRevealTargets`, `sortLibraryEntries`) sont couverts
en QuickJS ; ce qui suit touche IndexedDB, le DOM et la synchro, et se vérifie à
la main. Onglet « Fichiers » de la page de l'Espace, ou du volet ; IndexedDB dans DevTools →
Application → `miaou` → `resources`.

1. **Renommage pendant une description.** Réglage de description automatique
   actif, déposer un fichier dont la description prend quelques secondes.
   Pendant « description en cours… », renommer la carte. À l'arrivée de la
   description, le record porte les DEUX : le nouveau nom et la description.
   Refaire avec « Régénérer la description » puis renommage pendant le calcul.
2. **Suppression pendant une description.** Même montage, mais supprimer le
   fichier pendant « description en cours… ». À l'arrivée de la description,
   rien ne réapparaît — ni dans la liste, ni dans IndexedDB, ni après un
   rechargement.
3. **Second onglet, arrivant.** Deux onglets sur la bibliothèque du même Space.
   Déposer un fichier dans le premier : le second l'affiche, défile jusqu'à
   lui et l'entoure brièvement d'un liseré.
4. **Second onglet, pas de saut.** Bibliothèque plus haute que le panneau ;
   dans le second onglet, s'arrêter au milieu de la liste. Dans le premier,
   renommer une AUTRE carte, puis en régénérer la description. Le second onglet
   reflète les deux changements et reste où il était.
5. **Brouillon pendant une écriture ailleurs.** Dans le second onglet, cliquer
   un nom et taper un brouillon sans valider ; dans le premier, renommer une
   AUTRE carte. Le brouillon reste en place, focus compris, et rien n'est écrit.
   Échap rend le nom d'origine, Entrée écrit le brouillon ; dans les deux cas
   la liste affiche ensuite le renommage fait dans le premier onglet.
6. **Nom proposé par le modèle.** Faire promouvoir un fichier par le modèle
   (`files__promote`) avec un nom sur plusieurs lignes ou très long : la carte
   porte un nom sur une ligne, borné, et la ligne correspondante du manifeste
   de bibliothèque reste une seule ligne.
7. **Arrivant sous un autre tri.** Trier par date décroissante, descendre en
   bas de la liste, déposer un fichier : la liste remonte jusqu'à lui (en
   tête) et le signale. Même chose par nom, avec un nom qui tombe au milieu.
8. **Renommage sous tri par nom.** Renommer « aaa.txt » en « zzz.txt » : la
   carte passe en fin de liste, la liste la suit et la signale. Sous tri par
   date, le même renommage ne fait rien bouger.
9. **Dépôt multiple.** Glisser trois fichiers d'un coup : les trois cartes sont
   signalées ensemble à la fin de l'ingestion, la première dans l'ordre affiché
   amenée en vue.
10. **Vue persistée, non diffusée.** Passer en vue concise et en tri par taille
    décroissante, recharger : les deux sont retenus. Un second onglet ouvert
    sur la bibliothèque ne change pas de vue avant d'être rechargé.

## Diff lisible

Le pur (`parseUnifiedDiff`, `isDiffLang`) est couvert en QuickJS ; ce qui suit
touche le DOM. Fixture : `seed-fixtures.js` seed-25.

1. **Diff de git** (premier bloc) : une ligne par fichier (`config/app.toml`,
   puis `docs/old-name.md → docs/new-name.md` marqué « renommé »), aucune ligne
   `diff --git`, `index`, `---`, `+++` ni `@@` visible ; le second hunk
   s'ouvre sur un séparateur `[logging]` ; gouttière à deux colonnes
   (1-4 / 1-5, puis 40-42 / 41-43) ; « Pas de saut de ligne en fin de
   fichier » en italique.
2. **Diff écrit à la main** (deuxième bloc) et **comptes faux** (troisième) :
   couleurs et signes, aucune gouttière.
3. **Bloc sans changement** (quatrième) : rendu Prism ordinaire.
4. **Copier / télécharger** sur le premier bloc : le presse-papiers et le
   fichier contiennent le diff BRUT, en-têtes compris. Une sélection à la
   souris sur la vue ne ramasse ni numéros ni signes.
5. **Défilement horizontal** sur une ligne longue (fenêtre étroite) : la
   gouttière reste collée à gauche et masque le texte qui passe dessous ; les
   fonds vert et rouge couvrent toute la largeur défilée.
6. **Bascule « coloration syntaxique » coupée** : les diffs gardent leur
   rendu ; le quatrième bloc perd sa coloration Prism.
7. **Thème clair** : teintes lisibles, gouttière opaque.
8. **Streaming** : demander un diff à un modèle ; la vue se construit au fil
   du texte, sans clignotement de la gouttière entre deux hunks.
9. **Carte d'approbation `local`** (`edit` en mode `ask`) : mêmes lignes que
   le fil, sans ligne de fichier (le chemin est en tête de carte), numéros
   présents, repli à 14 lignes et « Afficher les n lignes suivantes »
   inchangés.
10. **Téléchargement** d'un bloc `diff` : fichier en `.diff` (`.patch` pour un
    bloc `patch`), à l'écran comme dans l'export interactif.
11. **Export HTML** de seed-25, ouvert avec et sans JavaScript : même rendu
    qu'à l'écran dans les deux thèmes ; copier rend le diff brut.
12. **Inspecteur, `git_diff`** (loupe d'un appel `local__git_diff` sur un dépôt
    modifié) : en-tête « Dépôt : … » en ligne, diff lisible numéroté ; avec
    `line_start` qui coupe un hunk, la notice `[…]` sous le bloc et les numéros
    gardés.
13. **Inspecteur, écriture** (loupe d'un `local__edit`) : section « Diff » sous
    la réponse, même rendu ; un appel antérieur à ce champ n'en a pas.

## Rendu pendant le streaming (sélection et défilement)

Le pur (`streamBlockKeepCount`, `appendOnlySuffix`) est couvert en QuickJS ; ce
qui suit touche le DOM et la sélection. Demander une réponse longue qui mêle
paragraphes, un tableau large et un long bloc de code (au-delà de la hauteur
bornée), sur un modèle assez lent pour avoir le temps d'agir.

1. **Sélection dans un bloc terminé.** Pendant le streaming, sélectionner une
   phrase d'un paragraphe déjà complet : la sélection tient pendant que la
   suite arrive, et après la fin de la réponse.
2. **Sélection dans le bloc en cours.** Sélectionner du texte dans le dernier
   paragraphe, en cours d'écriture : l'affichage se fige tant que la sélection
   existe, puis rattrape tout le texte reçu entre-temps dès qu'on clique
   ailleurs.
3. **Défilement d'un bloc de code en cours d'écriture.** Remonter dans le bloc
   de code pendant qu'il s'allonge : la position reste où on l'a mise.
4. **Défilement horizontal d'un tableau.** Faire défiler un tableau large déjà
   complet pendant que la réponse continue : il ne revient pas à gauche.
5. **Rendu final identique.** À la fin de la réponse, recharger la page : le
   message rendu depuis l'historique est identique à celui de fin de streaming
   (titres, tableau, liste, bloc de code coloré, lien).
6. **Raisonnement.** Sur un modèle à raisonnement, déplier le panneau et
   sélectionner une ligne pendant qu'il s'écrit : la sélection tient.

## Une seule bulle par réponse (`mergeAssistantTurns`)

Sur un modèle à raisonnement, demander une tâche qui fait écrire du texte, appeler
un outil, puis répondre (au moins deux tours d'outils avec du texte entre eux).
Réglage coché (défaut) :

1. **En direct.** Chaque étape s'ajoute sous la précédente sans nouvel en-tête ;
   l'écart entre deux étapes est celui d'une même bulle. L'icône du raisonnement
   apparaît sur l'unique en-tête dès la première pensée, y compris quand elle
   arrive à la deuxième étape ; panneau déplié, il continue de s'écrire.
2. **Actions.** En fin de réponse, copier : le presse-papier contient tous les
   textes, dans l'ordre. Télécharger : un seul en-tête `### MIAOU`, puis la trace
   d'outils et le texte de chaque étape. « Régénérer » est sur l'en-tête unique et
   refait toute la réponse.
3. **Rechargement.** Recharger la page : même rendu, et le panneau de
   raisonnement de l'en-tête contient tout le raisonnement de la réponse.
4. **Coupures.** Glisser un message pendant la réponse : deux groupes, chacun
   avec son en-tête, « Régénérer » sur celui du dernier. Une frontière de
   compaction coupe aussi.
5. **Décocher** (Réglages) : le fil revient à une bulle par étape, en direct
   compris, et dans un second onglet ouvert sur la même conversation.

## Infobulles (lot AH)

Purs et couche DOM sont couverts (`tests/test-utils.js`, `verify-tooltips.mjs`) ;
ce qui suit demande un lecteur d'écran, des préférences système ou l'œil.

1. **VoiceOver.** Activer VoiceOver (⌘F5), tabuler sur quelques boutons-icônes
   (paramètres, nouvelle conversation, trombone, envoi, loupe d'un ack) : chacun
   est annoncé par son nom (« Réglages »…), pas par « bouton » seul. Sur la
   pilule du modèle, le nom lu est le modèle, suivi de l'infobulle en
   description ; sur la pilule d'agents, le compte (« 2 agents »).
2. **Bouton désactivé.** Lancer un agent, ouvrir le mode déplacement dans la
   sidebar : survoler la case grisée de la conversation mère affiche la raison.
3. **Mouvement réduit.** Activer « Réduire les animations » (réglages système) :
   la bulle apparaît et disparaît sans fondu, et ne reste jamais affichée.
4. **Bords.** Survoler le bouton de la sidebar (bord gauche) et les paramètres
   (bord droit) : la bulle reste dans la fenêtre, sa flèche vise le bouton.
5. **Topbar.** Toute bulle de la topbar s'ouvre sous son bouton, au-dessus du
   fil, sans être coupée.
6. **Drawer ouvert.** Réglages ouverts, survoler un bouton du drawer puis Échap :
   la bulle se ferme, le drawer reste ; un second Échap le ferme.
7. **Export sous Shift.** Survoler le bouton d'export jusqu'à la bulle, enfoncer
   Shift : le texte passe à « Markdown », relâcher : il revient. Arriver sur
   le bouton en tenant déjà Shift : la bulle s'ouvre directement en
   « Markdown », après le délai habituel. Taper une
   majuscule dans le composer, pointeur posé sur ce bouton sans bulle : rien
   n'apparaît.
8. **Armement.** Cliquer la poubelle d'une conversation sans bouger : la bulle
   réapparaît aussitôt avec « Cliquer à nouveau pour confirmer », puis revient
   à « Supprimer » au désarmement.

## MIAOU installable (PWA)

Prérequis : proxy MCP qui sert `dist/` (clé `miaou_dist`), MIAOU ouvert à
`http://127.0.0.1:8765/app/` (ou `localhost`, mais toujours la même adresse).

1. **Installation (Chrome/Edge)** : Réglages › Application → bouton « Installer
   MIAOU » ; l'accepter → fenêtre à part, icône du chat, entrée dans le menu du
   système. Rouvrir les réglages dans la fenêtre installée → « MIAOU tourne ici
   en application installée », plus de bouton.
2. **Barre de titre** : dans la fenêtre installée, basculer clair/sombre puis
   changer de palette → la barre de titre suit à chaque fois la couleur de la
   topbar.
3. **Proxy coupé** : arrêter le proxy, relancer l'application installée → elle
   démarre ; un diagramme Mermaid déjà affiché une fois se rend encore.
4. **Nouvelle version** : rebuild avec un changement de source, proxy relancé,
   revenir dans la fenêtre → notification « Nouvelle version de MIAOU
   disponible » ; avec un brouillon dans le composer, « Recharger » refuse et le
   dit ; composer vidé, « Recharger » recharge. Un rebuild SANS changement ne
   doit rien annoncer.
5. **file://** : ouvrir `dist/miaou.html` directement, proxy actif → une
   notification signale la version servie (une fois par session), Réglages ›
   Application propose « Ouvrir la version servie ». Proxy arrêté → aucune
   notification, la catégorie explique comment l'obtenir.
6. **Nouvelle fenêtre** : dans la fenêtre installée, Cmd+N (macOS) ou Ctrl+N
   (Windows, Linux) → une nouvelle fenêtre MIAOU, pas une fenêtre de
   navigateur. Dans un onglet du navigateur, Ctrl+N ouvre une fenêtre de
   navigateur comme d'habitude.
7. **Navigateur sans installation** (Firefox) : Réglages › Application → ligne
   qui dit comment faire, aucun bouton.
8. **Pastille de l'icône** : dans la fenêtre installée, lancer une question
   longue puis passer dans une autre application avant la fin → à la fin, un
   point sur l'icône du Dock (barre des tâches sous Windows). Revenir dans la
   fenêtre, vue au fond → le point s'éteint, la conversation n'est pas marquée
   non lue. Refaire avec une réponse qui dépasse l'écran (suivi arrêté par le
   plafond d'ancrage) → au retour, la pastille de sidebar et le point restent
   jusqu'à ce qu'on descende au fond. Une réponse finie dans une autre
   conversation allume le point jusqu'à son ouverture.
