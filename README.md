# MIAOU

*Mostly Independent Animal, Occasionally Useful*

Client de chat web minimaliste pour dialoguer avec un LLM via une API
compatible OpenAI (URL et clef configurables). La sortie est un **fichier HTML
unique** (`dist/miaou.html`) : pas de serveur applicatif, pas de bundler,
aucune dépendance hors CDN (marked.js, Prism, Google Fonts, et — chargés à la
demande seulement — Mermaid pour les diagrammes, Temml pour les formules, QuickJS-WASM pour le calcul
sandboxé, fflate pour les archives zip et les documents Office, pdf.js
pour les PDF, SheetJS pour les classeurs Excel et mammoth pour les documents
Word). On l'ouvre dans
un navigateur, ou on le sert via n'importe quel serveur web statique. Servi par
le proxy MCP (miaou-mcp-servers, sous `/app/`), il **s'installe comme une
application**, démarre proxy coupé, signale une nouvelle version et pose un
point sur son icône quand une réponse attend d'être lue — cf.
[docs/pwa.md](docs/pwa.md).

L'apparence se règle sur trois axes indépendants : luminosité (sombre, clair ou
selon le système), palette de couleurs (ambre, encre ou forêt) et lot de fontes
appairées (Hanken Grotesk/JetBrains Mono, Source Sans 3/Source Code Pro, ou
Figtree/Fira Code).

## Fonctionnalités

**Chat**

- Streaming SSE contre un endpoint OpenAI-compatible ; le bouton d'envoi devient
  un **stop** pendant la génération (le texte déjà reçu est conservé).
- **Limite de débit** : sur un refus 429 qui dit quand revenir, MIAOU affiche un compte à
  rebours et reprend seul — cf. [docs/throttling.md](docs/throttling.md).
- **Interjections en cours de génération** : taper un message pendant que le
  modèle travaille ne l'interrompt pas — il se met en file et lui est transmis à
  la prochaine étape d'outils, pour le réorienter avant qu'il ait fini. Message
  en attente modifiable ou annulable, et rattaché à sa conversation (chacune a
  sa file, y compris le fil d'un agent au travail) — cf.
  [docs/interjections.md](docs/interjections.md).
- **Générations en parallèle** : une réponse en cours appartient à sa
  conversation, pas à l'écran. Naviguer ailleurs (ou changer d'Espace) ne
  l'interrompt pas, et plusieurs peuvent tourner de front ; des pastilles
  signalent l'activité et les réponses non lues — cf.
  [docs/generations.md](docs/generations.md) et [docs/badges.md](docs/badges.md).
- **Agents** : le modèle confie une tâche délimitée à une sous-conversation
  autonome, qui travaille en parallèle avec les seuls outils et fichiers qu'il
  lui délègue, et dont le résultat lui revient dans le fil — replié, non
  modifiable, et bordé d'un bouton qui ouvre le fil de l'agent pour en lire le
  détail. Le fil d'un agent passe en lecture seule une fois son travail
  rendu, et l'historique de la conversation qui l'a lancé ne peut pas être
  réécrit tant qu'il travaille — cf. [docs/agents.md](docs/agents.md).
- **Inventaire de ce qui travaille** : la pastille de la barre du haut s'ouvre
  sur les conversations en cours, agents indentés sous celle qui les a lancés,
  tous Espaces confondus ; un clic y emmène. Même liste à la palette de
  commandes (`Cmd+K`, `A`) — cf. [docs/agents.md](docs/agents.md).
- **Santé des services en un coup d'œil** : une pastille dit si le backend
  répond et distingue « pas configuré » de « injoignable » ; le logo du chat
  fronce les sourcils dès qu'un service est en panne, et se déride tout seul
  quand il revient ; des sourcils horizontaux signalent un stockage plein, et
  des notifications en annoncent les changements (panne, retour, échec d'une
  action) — cf. [docs/backend-health.md](docs/backend-health.md),
  [docs/toasts.md](docs/toasts.md).
- Affichage du raisonnement des modèles thinking-capable, dans un bloc dépliable
  alimenté en direct ; le niveau de raisonnement se choisit parmi ceux que le
  modèle accepte.
- Rendu Markdown, coloration syntaxique, tables, blocs de code avec « copier » et
  « télécharger ». Un grand tableau déborde de la colonne de lecture, centré,
  plutôt que de comprimer ses colonnes — réglable, et respecté à l'export HTML.
- Encadrés à la GitHub (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`,
  `[!CAUTION]`), dans le fil comme à l'export.
- **Formules LaTeX** (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`), dans le fil comme dans les exports
  HTML — cf. [docs/rendering.md](docs/rendering.md).
- **Diagrammes Mermaid** rendus en place, avec bascule diagramme ↔ source,
  lightbox pan/zoom et export SVG/PNG — cf. [docs/rendering.md](docs/rendering.md).
- **Aperçu des blocs HTML et SVG** dans une iframe isolée, sur clic explicite —
  cf. [docs/rendering.md](docs/rendering.md).
- **Diffs lisibles** : lignes colorées, numéros de ligne, en-têtes techniques
  fondus en un nom de fichier — cf. [docs/rendering.md](docs/rendering.md).
- Export d'une réponse ou d'une conversation entière en **Markdown**, ou en
  **fichier HTML autonome** lisible sans JavaScript et partageable hors MIAOU.
  Les traces d'appels d'outils sont incluses — cf. [docs/exports.md](docs/exports.md).
- **Conversion Markdown → HTML** de n'importe quel fichier `.md` au même format,
  purement locale, sans passer par le modèle.
- Horodatage de chaque message, relatif puis absolu selon l'ancienneté.
- **Branches** : éditer un message ou régénérer une réponse garde la suite
  écartée ; un sélecteur « ‹ 2/3 › » passe d'une version à l'autre — cf.
  [docs/branches.md](docs/branches.md).
- **Calcul sandboxé sur des fichiers** : le modèle exécute du JavaScript sur le
  contenu de pièces jointes, de fichiers de bibliothèque ou de ressources pour
  compter, filtrer, agréger — ou croiser plusieurs d'entre eux dans un même
  calcul — sans les charger dans le contexte, et en ne ramenant que le résultat —
  cf. [docs/tools.md](docs/tools.md).
- **Écriture incrémentale d'une ressource** : le modèle complète une ressource
  existante au fil de plusieurs tours, ou la fait écrire ligne à ligne par le
  code du bac à sable, pour produire un gros contenu sans le réécrire à chaque
  étape ni buter sur la taille d'une réponse — cf.
  [docs/tools.md](docs/tools.md).
- **Archives zip** : le modèle ouvre un zip pour en lister les membres et en
  extraire un, regroupe plusieurs fichiers produits au fil de l'échange en une
  archive téléchargeable depuis le fil, ou produit une copie modifiée d'une
  archive existante (membres ajoutés, remplacés, renommés, retirés) — cf.
  [docs/tools.md](docs/tools.md).
- **PDF** : le modèle en lit la structure (sommaire avec ses numéros de page) et
  les pages, ou s'en fait rendre une en image pour la lire avec sa vision — page
  scannée, schéma, graphique —, sans serveur ; les images d'une page y sont
  signalées avec la part de page qu'elles occupent — cf.
  [docs/documents.md](docs/documents.md).
- **Classeurs Excel** : le modèle en liste les feuilles et en lit une plage de
  cellules, sans serveur ; les formules, les cellules fusionnées et les images
  avec la plage qu'elles recouvrent y sont signalées, là où un rendu tabulaire
  ordinaire les perd — cf. [docs/documents.md](docs/documents.md).
- **Documents Word** : le modèle en liste les sections et en lit une, tableaux
  compris, sans serveur ; les images y sont signalées à leur place, par leur
  chemin dans le fichier — cf. [docs/tools.md](docs/tools.md).
- **Présentations PowerPoint** : le modèle en liste les slides dans l'ordre de la
  présentation et en lit une, notes de présentateur comprises, sans serveur ; les
  images y sont signalées à leur place, par leur chemin dans le fichier —
  cf. [docs/tools.md](docs/tools.md).
- **Ressources adressables** : le modèle range un texte de côté — qu'il l'ait
  produit ou qu'il convertisse un gros résultat d'outil pour alléger la
  conversation — et le réinterroge ensuite sans repayer son contenu en tokens à
  chaque tour.
- **Aide intégrée** : le modèle sait ce qu'est MIAOU et ce qu'il sait faire, et
  consulte une aide utilisateur rédigée à la main plutôt que de confabuler sur
  « comment je joins un fichier ? » ou « c'est quoi les Espaces ? ».
- **Aparté** : `/btw` pose une question à côté de la conversation, même pendant
  une réponse, sans rien ajouter au fil — cf. [docs/aside.md](docs/aside.md).
- **« Où on en était »** : une phrase au bas du fil en rouvrant une conversation laissée
  depuis plus d'un jour — cf. [docs/recap.md](docs/recap.md).
- **Prochain message suggéré** en gris dans la zone de saisie, repris par Tabulation —
  éteint par défaut, cf. [docs/next-message.md](docs/next-message.md).
- **Annotations** : sélectionner des passages d'une réponse, les commenter, et tout envoyer avec
  le message suivant — cf. [docs/annotations.md](docs/annotations.md).
- **Volet à côté du fil** : contexte envoyé au modèle, fichiers de l'Espace, aparté ou
  détail d'un appel d'outil, sans quitter la conversation — cf.
  [docs/dock.md](docs/dock.md).
- Écran d'accueil aléatoire à chaque nouvelle conversation, avec une astuce
  tirée de l'aide (réglable, `did_you_know`) — cliquable pour la faire
  développer.
- **Inspecteur de contexte** : compteur de tokens dans le composer, cliquable,
  détaillant la composition du payload envoyé au modèle avec une jauge
  d'occupation, rapportée à la fenêtre du modèle lue sur le serveur quand il
  la déclare, ou réellement servie quand c'est un Ollama — cf. [docs/context-inspector.md](docs/context-inspector.md) et
  [docs/model-props.md](docs/model-props.md).
- **Durée et débit de chaque réponse**, au survol, avec le détail en infobulle (premier
  token, tokens, coût si le serveur le donne) — cf.
  [docs/response-metrics.md](docs/response-metrics.md).
- **Statistiques d'usage** : tokens consommés (entrée, cache, sortie) et
  nombre de requêtes, par serveur, modèle et période, en tableau et en graphe
  dans le temps, tous appels au modèle confondus — cf. [docs/usage-stats.md](docs/usage-stats.md).
- **Allègement du contexte** : deux gestes indépendants, proposés par
  l'inspecteur. Évacuer les gros résultats d'outils les remplace par des
  références que le modèle peut rouvrir ; compacter (bouton ou commande
  `/compact`) remplace le début d'une conversation longue par un résumé que le
  modèle rédige. Rien n'est supprimé, seul ce qui part au modèle change — cf.
  [docs/compaction.md](docs/compaction.md).
- **Contexte organisé pour le cache** : ce qui ne change qu'à un geste explicite
  (instructions, outils, consignes des serveurs MCP, souvenirs de profil) est
  regroupé en tête du payload, à l'écart de ce qui varie à chaque envoi, pour
  qu'un backend à cache KV par préfixe en réutilise le calcul. La liste des
  fichiers d'un Espace n'est plus envoyée à chaque tour par défaut : le modèle
  en connaît le nombre et la demande au besoin (réglable) — cf.
  [docs/context-inspector.md](docs/context-inspector.md).
- **Synchronisation multi-onglets** (locale au navigateur) : messages, titres,
  réglages, fichiers et Espaces se répercutent partout sans rechargement. Une
  conversation ouverte à deux endroits passe en lecture seule le temps d'une
  réponse ou d'un allègement du contexte, pour éviter deux écritures
  concurrentes — cf.
  [docs/multitab-sync.md](docs/multitab-sync.md).

**Historique & mémoire**

- Conversations persistantes (IndexedDB), sidebar à sections temporelles et
  redimensionnable, titres auto-générés et éditables.
- **Rail de navigation** le long du fil : une marque par message envoyé, allumée
  quand l'échange est à l'écran, avec un aperçu au survol et un saut au clic.
- **Libellé disponible dès l'envoi** : un extrait du premier message tient lieu
  de titre (en italique) le temps que le titrage aboutisse, et le titre est
  généré dès l'envoi plutôt qu'en fin d'échange — désactivable
  (`early_title`) ; cf. `docs/storage.md`.
- Le titre écrit à l'envoi est **repris en fin d'échange**, quand la réponse est
  connue : réglage utilisateur, sans effet sur un titre saisi à la main.
- Recherche dans l'historique en temps réel, par titre, résumé/mots-clés ou
  contenu des messages. Chaque résultat porte un extrait surligné du passage
  trouvé, dans la sidebar comme à la palette de commandes. Les mots sont exigés
  tous présents, et une suite entre guillemets doit se retrouver telle quelle —
  cf. [docs/storage.md](docs/storage.md).
- Mémoire conversationnelle : résumés générés en arrière-plan, injection
  contextuelle, et deux outils pour que le modèle aille chercher lui-même dans
  les conversations passées.
- Quand le modèle cite une conversation passée, elle apparaît comme un **lien
  cliquable affichant son titre** (jamais l'ID technique) ; cliquer dessus
  l'ouvre directement.
- **Sources web vérifiables** : une affirmation tirée du Web porte une pastille
  au nom du site, qui dit si la page a réellement été lue dans la conversation
  — cf. [docs/tools.md](docs/tools.md).
- Souvenirs persistants, écrits sur demande par le modèle ou **retenus automatiquement**
  par MIAOU, qui le signale à chaque fois ; tout s'annule, et l'automatique se coupe, en général ou par Espace.
  Pour le profil, valable partout, il propose et l'utilisateur accepte — cf. [docs/memory.md](docs/memory.md). Gestion directe possible sur la page de
  l'Espace et dans les Réglages ; les souvenirs actifs sont réinjectés dans le contexte à chaque envoi.
- Chaque appel d'outil produit une ligne d'ack visible dans le thread :
  annulable pour les écritures mémoire, informative pour les lectures.
- **But des appels** : une suite d'appels est titrée par étapes (« Recherche
  des offres », « Lecture des conditions »), nommées par MIAOU hors du contexte
  de la conversation — cf. [docs/tools.md](docs/tools.md).
- Inspecteur d'appel : une loupe sur chaque ack ouvre le détail complet et non
  tronqué de l'appel — paramètres, résultat, méta, et la ressource produite
  (aperçu selon son type, téléchargement) — cf. [docs/tools.md](docs/tools.md).

**Espaces**

- Espaces de travail mutuellement hermétiques : chaque Space a ses propres
  conversations, pièces jointes et souvenirs. Le modèle ne voit et ne peut agir
  que sur le contenu du Space actif. Un scope **profil** existe au-dessus, pour
  les souvenirs qui doivent rester valables partout.
- Chaque Space a sa **page** : conversation à démarrer, fichiers, souvenirs,
  résumés, instructions et réglages, avec une couleur pour le repérer — cf.
  [docs/space-page.md](docs/space-page.md).
- Chaque Space peut porter ses **instructions**, qui viennent compléter le
  prompt système sans le remplacer.
- Chaque Space inclut par défaut le prompt système utilisateur des réglages, et
  peut s'en passer (sauf « Général »).
- Suppression d'un Space : cascade explicite à double confirmation.
- **Bibliothèque de fichiers par Space** : fichiers persistants et hermétiques.
  On l'alimente par upload direct, promotion d'une pièce jointe déjà envoyée, ou
  dépôt par le modèle (pièce jointe ou fichier qu'il vient de produire).
- Le modèle peut aussi **modifier** un fichier de la bibliothèque, par passages ou
  en entier, sous un **mode** (lecture seule, demander, fichiers libres) réglé par
  Space et par conversation ; chaque écriture se défait depuis le fil (cf.
  `docs/spaces.md`).
- Un fichier texte, Markdown mis en forme compris, ou une image se **consulte sans
  téléchargement**, depuis la bibliothèque, une pièce jointe ou un lien du fil —
  cf. [docs/dock.md](docs/dock.md).
- Un fichier de bibliothèque se **renomme en place**, au clic sur son nom — même
  geste que le titre d'une conversation.
- La liste se **filtre**, se **trie** par nom, date ou taille, dans les deux sens, et passe en
  **vue concise** sans les descriptions.
- Un fichier déposé est **décrit automatiquement** pour que le modèle sache s'il
  vaut la peine d'être ouvert. Quand il n'y a pas de texte à extraire — PDF
  scanné, image —, l'image est donnée à voir au modèle, avec repli sur une
  description sans image si le modèle s'avère sans vision.

Détail : [docs/spaces.md](docs/spaces.md).

**Skills**

- Fragments d'instructions Markdown réutilisables, gérés dans les Réglages :
  slug, nom, description et corps Markdown, avec un toggle d'activation.
- **Invocation par slash** : taper `/slug` dans le composer injecte le corps de
  la skill dans le message envoyé, avec autocomplétion au fil de la frappe. Le
  `/` sert aussi aux **commandes** de MIAOU (`/compact`, `/btw`), distinctes des skills
  et signalées comme telles dans l'autocomplétion — cf.
  [docs/skills.md](docs/skills.md).
- **Découverte et écriture par le modèle** : il liste et lit seul les skills
  activées quand la demande y correspond, et peut en créer ou en modifier à ta
  demande (une modification passe par une confirmation explicite).
- **Import d'une skill Claude Code** : coller ou déposer un `.md` au format
  Agent Skills pré-remplit l'édition (slug, nom, description), à défaut de
  cartouche depuis le nom du fichier.
- **Skills système** fournies par l'application : toujours actives, non
  éditables, consultables en lecture seule ; adressées au modèle, elles ne sont
  proposées à l'autocomplétion du `/` que sur décision explicite.

Détail : [docs/skills.md](docs/skills.md).

**Outils distants (MCP)**

- MIAOU est un **client/agrégateur MCP** : en plus de ses outils internes, il
  délègue les appels qu'il ne sait pas servir à un ou plusieurs serveurs MCP
  distants. Pour le modèle il n'y a qu'un seul registre.
- Configuration dans les Réglages : nom (= préfixe), URL (transport streamable-http), jeton
  bearer optionnel, timeout (en secondes), listes blanche/noire d'outils. Un serveur
  injoignable n'expose aucun outil, le reste continue de fonctionner.
- Un serveur tombé, en attente d'un mot de passe ou d'une autorisation est
  signalé en topbar ; un serveur tombé est retenté au retour dans MIAOU ;
  chaque carte porte un bouton de reconnexion, qui sert aussi à relire la
  liste d'outils d'un serveur sain (cf. `docs/mcp.md`).
- Les résultats non-textuels (image, ressource, binaire) sont stockés localement
  et rendus dans la réponse ; les octets récupérés du web ou extraits d'une
  archive deviennent des ressources de première classe, analysables par le calcul
  sandboxé.
- Un serveur peut exiger une autorisation (OAuth) pour l'un de ses outils. Elle
  est signalée **dès la connexion** — pastille en topbar, bouton **Autoriser**
  sur la carte du serveur concerné — sans attendre qu'un appel échoue ; si
  l'appel a lieu avant, la ligne d'appel porte elle aussi le lien. Seul
  l'utilisateur peut l'accorder ; le modèle n'a aucun outil pour le faire.
- Une pilule du composer coupe ou rétablit chaque serveur, et chacun de ceux
  qu'agrège un proxy, pour la conversation en cours ou comme défaut des
  nouvelles : un serveur coupé n'envoie plus ni outils, ni consignes, ni skills
  — cf. `docs/mcp.md`.
- Un serveur peut publier une consigne valant pour l'ensemble de ses outils
  (champ `instructions` du protocole) : MIAOU la transmet au modèle rattachée au
  préfixe des outils qu'elle couvre, jamais aux autres.
- Un serveur peut servir des **skills** (extension MCP standard) et en exiger la
  lecture avant ses outils : le modèle les lit après approbation de chacune sur
  la carte du serveur, contenu vérifié contre ses empreintes, et les voit
  listées comme les skills à déclenchement automatique une fois approuvées — cf.
  [docs/skills.md](docs/skills.md).
- Un serveur peut attendre un **mot de passe saisi dans MIAOU** (servi par le
  proxy sous `/app/`) et tenu en mémoire seulement par le proxy : MIAOU le
  demande, le garde pour la session de l'onglet et le renvoie quand le proxy
  redémarre — cf. `docs/mcp.md`.
- Un outil peut **poser une question** en cours d'appel (une approbation, une
  précision) : MIAOU l'affiche en carte dans le fil, l'appel reprend avec la
  réponse — cf. `docs/mcp.md`.
- Avec le serveur `local` du proxy (fichiers, dépôts git et commandes
  confinées de l'ordinateur), chaque conversation choisit son **mode** dans une
  pilule du composer, de « Lecture seule » à « Tout accepter », ouvre ou non le
  **réseau** à ses commandes, et garde ses accords « toujours » ; une écriture
  de fichier ou une commande se **défait** (et se refait) depuis sa trace —
  cf. `docs/mcp.md`.
- Le proxy de miaou-mcp-servers, lancé par son superviseur avec `self_update`,
  propose ses mises à jour : MIAOU les annonce, les déclenche, attend le retour
  du proxy et se recharge s'il est servi par lui — cf. `docs/mcp.md`.
- MIAOU signale une configuration du proxy modifiée depuis son démarrage et le
  redémarre à la demande, sous superviseur, sauf si le proxy y renonce
  (`lifecycle: false`) — cf. `docs/mcp.md`.
- Posture de sécurité assumée non-prod : le jeton est stocké en clair dans le
  navigateur (`localStorage`). Pour un usage exposé, passer par un proxy qui
  détient le secret côté serveur — c'est ce que fait le proxy du projet
  compagnon, qui garde les jetons OAuth des services tiers sur disque et
  n'expose au navigateur qu'un bearer local.

Détail : [docs/mcp.md](docs/mcp.md).

**Réglages**

- Une seule fenêtre, une page par sujet, une **recherche**, et des réglages qui
  s'appliquent aussitôt — cf. [docs/settings.md](docs/settings.md).
- URL, clef, modèle (liste via l'API), prompt système, thème, coloration, mode
  d'injection des résumés, liste descriptive des outils exposés au modèle.
- Apparence à trois axes indépendants : luminosité, palette de couleurs et lot de
  fontes — cf. [docs/palettes.md](docs/palettes.md) et [docs/fonts.md](docs/fonts.md).
- Sélecteur de modèle par conversation (optionnel, masqué par défaut) : change le
  modèle de la conversation courante sans toucher au défaut.
- **Catalogue de modèles** par serveur : défaut, capacités, fenêtre, modèles
  masqués du sélecteur ou ajoutés à la main — cf. [docs/model-props.md](docs/model-props.md).
- État configuré / non configuré explicite : le composer se verrouille tant que
  l'API n'est pas renseignée (voir `require_api_key` pour les endpoints sans
  authentification).
- Date/heure et nom du modèle injectés automatiquement dans le contexte.
- **Sauvegarde complète** de tout l'état (conversations, souvenirs, skills,
  fichiers, Espaces, réglages, statistiques d'usage) en une archive `.zip`,
  réimportable — cf.
  [docs/storage.md](docs/storage.md).
- **Palette de commandes** (Ctrl/Cmd+K) : filtrage à la frappe et navigation
  clavier sur toutes les actions, avec des sous-modes pour choisir un modèle,
  invoquer une skill, changer d'Espace ou rechercher une conversation — cf.
  [docs/command-palette.md](docs/command-palette.md).

## Build

`build.py` (stdlib pure, aucune dépendance) assemble `src/` en un seul HTML.

```bash
cp config.sample.jsonc config.jsonc   # première fois, puis éditer
python3 build.py                    # → dist/miaou.html
```

`config.jsonc` est local et **non versionné** — chacun renseigne sa propre
URL/clef/modèle. Il accepte les commentaires et une virgule finale. Un
`config.json`, sans commentaires, convient aussi, mais il est ignoré dès qu'un
`config.jsonc` existe. `dist/miaou.html` est en revanche **versionné intentionnellement**
pour pouvoir le récupérer directement depuis l'UI web du dépôt sans relancer le
build.

Le build dépose aussi dans `dist/`, versionnés de même, ce que la version servie
utilise : manifeste, icônes, service worker et `version.json`. Les icônes PNG
viennent de `scripts/make-icons.py` (`uv run --with resvg-py python
scripts/make-icons.py`), à relancer si le logo change : le build échoue sinon —
cf. [docs/build.md](docs/build.md).

### Configuration (`config.jsonc`)

```json
{
  "api_servers":             [ { "name": "Interne", "url": "http://host-interne/v1", "model": "gemma4:26b-nvfp4" } ],
  "max_summaries":           3,
  "require_api_key":         true,
  "prompt_order":            "tools-first",
  "early_title":             true,
  "did_you_know":            true,
  "did_you_know_delay_s":    0,
  "chat_temperature":        0.7,
  "default_context_window":  32768,
  "max_agents_per_conv":     3,
  "max_agents_total":        5,
  "max_agent_turns":         20,
  "js_eval_max_inputs":      10,
  "js_eval_timeout_s":       10,
  "stream_idle_timeout_s":   90,
  "mcp_default_timeout_s":   30,
  "attachment_image_max_bytes": 10485760,
  "attachment_max_images":   4,
  "max_turns":               100,
  "tool_repeat_max":         20,
  "repo_url":                "https://github.com/dJeyL/miaou",
  "identity_addendum":       ""
}
```

Toute durée s'exprime en **secondes** (suffixe `_s`) ; la conversion interne
est faite au seul point de lecture.

- `api_servers` : serveurs API (backends LLM) pré-configurés, ajoutés
  automatiquement au démarrage. Tableau d'objets `{ name, url, model }` ; le
  premier devient le serveur par défaut d'une installation neuve. Chaque serveur
  n'est ajouté **qu'une fois**, et jamais si une carte pointe déjà sur la même
  URL (quel que soit son nom) : un utilisateur existant ne reçoit que les
  serveurs qu'il n'a pas, son serveur par défaut est inchangé, et une carte
  supprimée ensuite ne revient pas. La clef se saisit dans les
  Réglages, ou se livre comme pour MCP : `authorization_token_env` nomme la
  variable d'environnement qui la porte au moment du build (jamais de clef en
  clair ici, le build le refuse ; cf. `docs/build.md`). L'ancienne forme
  `api_url` / `api_model` (un seul serveur, « Par défaut ») reste acceptée,
  mais pas à côté d'`api_servers` : le build échoue si les deux sont posées.
- `max_summaries` : nombre maximum de résumés injectés simultanément dans le
  contexte (défaut 3).
- `require_api_key` : gouverne l'état « configuré ». Par défaut (`true`), le
  composer exige URL **et** clef. À `false`, l'URL seule suffit — pour un
  endpoint sans authentification.
- `prompt_order` : où le backend visé place les définitions d'outils dans le
  prompt qu'il assemble — `tools-first` (défaut) ou `tools-last`. Valeur **par
  défaut** du réglage porté par chaque serveur API, qui prime une fois modifié.
  N'affecte que l'ordre d'affichage de l'inspecteur de contexte, jamais ce qui
  est envoyé à l'API ; utile pour qu'un déploiement interne arrive préréglé sur
  son backend (cf. `docs/context-inspector.md`).
- `early_title` : titrage dès l'envoi (défaut `true`). Valeur **par défaut** du
  réglage utilisateur, qui prime une fois modifié. À `false`, le titre n'est
  généré qu'une fois l'échange terminé — ce qui évite de retarder le premier
  token sur un serveur qui traite une requête à la fois.
- `did_you_know` : astuce sous l'écran d'accueil (défaut
  `true`). Valeur **par défaut** du réglage utilisateur, qui prime une fois
  modifié. Chaque astuce coûte un appel au modèle, jusqu'à trois quand les
  premiers passages tirés ne s'y prêtent pas : à `false` pour un déploiement
  sur API facturée.
- `did_you_know_delay_s` : délai avant de demander l'astuce, en secondes
  (défaut `0`, l'astuce part dès l'affichage). Compté depuis l'affichage de
  l'écran d'accueil ; si la conversation vierge est quittée avant, aucun appel
  n'est émis — utile pour épargner l'appel sur un passage éclair.
- `chat_temperature` : température des envois de chat (défaut `0.7`). Ne
  concerne que la conversation : les appels internes (titrage, résumé,
  description de fichier) gardent leur propre valeur, plus basse. Un modèle qui
  refuse la température envoyée n'en reçoit plus, jusqu'au rechargement. Une valeur
  non numérique est ignorée (retour à `0.7`).
- `default_context_window` : taille de fenêtre de contexte (en tokens), en
  dernier recours : quand le serveur ne la déclare pas pour le modèle et que
  l'utilisateur n'en a saisi aucune sur la carte du serveur. `0` ou absent =
  inconnue (cf. `docs/model-props.md`).
- `max_agents_per_conv` / `max_agents_total` : bornes d'agents simultanés —
  par conversation (défaut 3) et toutes conversations confondues (défaut 5).
  Un refus nomme celle qui est atteinte.
- `max_agent_turns` : nombre d'échanges qu'un agent peut enchaîner avant d'être
  arrêté d'office (défaut 20). Son travail partiel est quand même transmis.
- `js_eval_max_inputs` : nombre de ressources qu'un même appel `js__eval` peut
  croiser (défaut 10). Cap sur le nombre de handles, pas sur leur volume.
- `js_eval_timeout_s` : temps d'exécution maximum d'un `js__eval` (défaut 10 s).
  La garde n'est pas désactivable : une valeur nulle ou négative retombe sur le
  défaut.
- `stream_idle_timeout_s` : silence toléré **entre deux fragments** d'un flux
  avant de demander s'il faut attendre ou abandonner (défaut 90 s). Ce n'est pas
  une durée totale — un échange légitime peut streamer bien plus longtemps. Sans
  réponse à la question, ou pour un agent, la coupure intervient après trois
  fois ce délai. À relever derrière un backend lent à produire son premier
  token.
- `mcp_default_timeout_s` : délai d'attente **par défaut** d'un appel à un
  serveur MCP (défaut 30 s). Reste modifiable serveur par serveur dans l'UI.
- `mcp_servers` / `mcp_server` : serveurs MCP pré-configurés, ajoutés
  automatiquement au démarrage — de quoi livrer un build déjà branché sur les
  proxys MCP d'une équipe. `mcp_servers` est un tableau d'objets
  `{ name, url }` (`timeout_s`, `enabled`, `toolAllowlist`, `toolDenylist`
  optionnels) ; `mcp_server` accepte un seul de ces objets. Une clef ou
  l'autre : le build échoue si les deux sont présentes. Chaque serveur n'est
  ajouté **qu'une fois** : seulement si aucun serveur existant ne porte déjà
  ce nom ou cette URL, et une carte supprimée ensuite ne revient pas. Un
  serveur ajouté à la config d'un build ultérieur arrive bien chez les
  installations existantes.
  Jamais de jeton en clair ici (le build le refuse) : `authorization_token_env`
  nomme la variable d'environnement qui le porte au moment du build, et le
  build échoue si elle est absente ou vide. Le jeton finit quand même dans le
  bundle produit (cf. `docs/mcp.md`).
- `attachment_image_max_bytes` / `attachment_max_images` : plafond de taille
  d'une image jointe, appliqué avant redimensionnement (défaut 10 Mo), et
  nombre d'images par message (défaut 4). Les fichiers non-image relèvent d'un
  autre plafond, non configurable. Le message de refus reprend la valeur
  effective.
- `max_turns` : nombre de tours d'appels d'outils qu'un échange peut enchaîner
  avant d'être arrêté (défaut 100). Pendant non-agent de `max_agent_turns`.
- `tool_repeat_max` : nombre d'appels d'un même outil avec exactement les mêmes
  arguments qu'un échange tolère avant de refuser les suivants (défaut 20).
  Filet anti-boucle : re-sonder un état qui change (l'avancement d'un agent)
  reste légitime et n'a pas d'autre forme que l'appel identique.
- `repo_url` : URL liée sur le mot « MIAOU » dans le footer des exports HTML
  (conversations et Markdown convertis). **Trois états distincts** : clef
  **absente ou `null`** → lien vers le dépôt public
  (`https://github.com/dJeyL/miaou`) ; chaîne **vide** → « MIAOU » reste du
  simple texte, sans lien (cas d'un fork interne qu'on ne veut pas exposer) ;
  chaîne **non vide** → lien vers cette URL. Figée au build : rien ne permet de
  la changer depuis l'UI.
- `identity_addendum` : texte ajouté au prompt système juste après le bloc
  d'identité de MIAOU, pour situer le modèle dans le contexte d'un déploiement
  (organisation, usage attendu, conventions). Chaîne, ou tableau de lignes
  jointes par un saut de ligne ; vide ou absente → pas de complément. Compté
  avec l'identité dans l'inspecteur de contexte. Figé au build, et envoyé à
  chaque tour : il pèse sur le contexte fixe de toute conversation.

## Tests

Fonctions pures testées via QuickJS ; la seule dépendance de développement est
`quickjs`.

```bash
uv run --with quickjs python tests/runner.py     # avec uv (recommandé)
pip install -r requirements-dev.txt && python tests/runner.py
```

Le réseau (envois réels, délégation MCP distante) n'est pas couvert par QuickJS
et se vérifie à la main : procédures dans
[docs/manual-tests.md](docs/manual-tests.md).

## Architecture

Pas de modules ES : `build.py` concatène `src/css/*.css` et `src/js/*.js` dans
un ordre fixe, en un seul `<script>` où toutes les fonctions sont globales.

Conception, découpage des fichiers, pièges connus et vocabulaire :
[CLAUDE.md](CLAUDE.md), qui indexe les documents de domaine de
[docs/](docs/).

## Genèse

Né d'une contrainte au travail (Docker au catalogue mais inutilisable) : un
simple fichier HTML local s'est avéré plus léger, plus sûr et plus maintenable
qu'un conteneur pour ce besoin. Cette itération rapatrie le projet à la maison,
réécrit en entier à partir de la conception validée — aucun code de l'instance
« travail » ici, seulement les spécifications.
