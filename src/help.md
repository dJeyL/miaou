## apercu — vue d'ensemble

MIAOU est un client de chat web pour dialoguer avec un modèle de langage. Tu
discutes avec le modèle en langage naturel ; il peut répondre, raisonner à voix
haute quand il en est capable, afficher du code coloré, dessiner des diagrammes,
et se servir d'outils pour retrouver des informations dans tes conversations
passées, tes souvenirs ou tes fichiers.

Ce que tu peux faire ici :

- **Discuter** avec streaming en direct, arrêter une réponse en cours, éditer un
  de tes messages pour repartir de ce point.
- **Joindre des fichiers** à un message : images, fichiers texte, archives zip,
  PDF, classeurs Excel, documents Word et présentations PowerPoint.
- **Organiser** ton travail en Espaces étanches, chacun avec ses conversations,
  ses fichiers et ses souvenirs.
- **Garder de la mémoire** : MIAOU résume tes échanges et retient des souvenirs
  durables, à ta demande ou de lui-même, en te le signalant à chaque fois.
- **Étendre** le modèle avec des skills (instructions réutilisables) et des
  outils distants (serveurs compagnons, si configurés).
- **Analyser** un ou plusieurs fichiers volumineux (log, JSON, CSV, texte) : le
  modèle peut exécuter du code sur leur contenu pour compter, filtrer, extraire
  ou les croiser entre eux, sans les charger dans le contexte.
- **Compacter** une conversation devenue longue : son début est remplacé par un
  résumé pour que le modèle garde le fil, sans que rien soit supprimé.
- **Exporter** une conversation en Markdown ou en page HTML autonome.
- **Suivre ta consommation** de tokens, par serveur, modèle et période, en tableau et en graphe.
- **Déléguer** : le modèle peut confier une tâche à un agent — une
  sous-conversation autonome qui travaille en parallèle pendant qu'il continue —
  et récupérer son résultat.
- **Installer** MIAOU comme une application (fenêtre à part, icône), quand il
  est servi par le proxy MCP plutôt qu'ouvert depuis un fichier.

Pour en savoir plus sur un sujet précis, demande-moi. Les sujets disponibles :

{{TOPIC_LIST}}


## pieces-jointes — pièces jointes

Tu peux joindre des fichiers à un message avant de l'envoyer : clique sur le
trombone du composer, glisse-dépose un ou plusieurs fichiers n'importe où sur
la zone de conversation (pas seulement sur la barre de saisie), ou colle
directement depuis le presse-papier — une image copiée, ou un fichier copié
depuis l'explorateur de fichiers. Sont exploitables : **images** (le modèle les
voit réellement, s'il gère la vision ; quand le serveur déclare qu'un modèle ne
lit pas les images, MIAOU le sait d'avance et lui envoie une description
textuelle à la place), **fichiers texte** (leur contenu est
transmis au modèle ; un fichier est reconnu comme texte à son contenu, quelle
que soit son extension — script, configuration, XML d'un schéma drawio… — et
un texte trop long pour être transmis d'office reste lisible par le modèle à la
demande), **archives zip** (le modèle en liste le contenu et en sort
le fichier qui l'intéresse) et **documents** — PDF, classeurs Excel, documents
Word et présentations PowerPoint — que MIAOU ouvre lui-même, structure d'abord
puis lecture ciblée (voir le sujet `documents`). Les autres fichiers binaires
sont acceptés et conservés, mais le modèle n'en voit que le nom, le type et la
taille tant qu'aucun outil ne sait les ouvrir (voir le sujet `mcp`).

Quelques plafonds, fixés à l'installation : une image ne doit pas dépasser
{{ATTACHMENT_IMAGE_MAX}}, et tu peux en joindre au plus
{{ATTACHMENT_MAX_IMAGES}} par message ; les autres fichiers sont acceptés
jusqu'à {{INLINE_MAX}}. Un fichier au-delà est refusé avec un message qui le
dit, il n'est jamais tronqué en silence.

Une fois envoyées, les pièces jointes apparaissent comme des vignettes sous ton
message. Tu peux les rouvrir : cliquer sur une image l'affiche en plein écran,
et un bouton permet de la retélécharger ; cliquer sur un fichier texte (ou sur
son **œil**) l'ouvre en lecture à côté du fil, et sa flèche le télécharge. Les
autres fichiers se téléchargent au clic. Le modèle peut aussi redemander une
pièce jointe d'un message précédent quand il en a besoin pour répondre — et,
plus généralement, se faire remontrer n'importe quelle image dont il dispose,
y compris une qu'il vient de télécharger ou de produire lui-même : afficher une
image dans la conversation ne la lui met pas sous les yeux, il doit la
redemander explicitement.

Les images ne sont envoyées en pleine résolution qu'au moment où tu les joins ;
ensuite le modèle en garde une trace légère plutôt que de recharger les pixels à
chaque tour, pour rester économe. Si tu veux qu'un fichier reste disponible
durablement (pas seulement le temps d'un message), promeus-le dans la
bibliothèque de fichiers de ton Espace — voir le sujet `espaces`.

## documents — documents : PDF, Excel, Word, PowerPoint, zip

Les **archives zip** sont ouvertes par MIAOU lui-même, sans aucun serveur
compagnon : le modèle peut lister les fichiers contenus dans une archive que tu
as jointe ou déposée dans la bibliothèque d'un Espace, puis en sortir celui qui
l'intéresse pour l'analyser — typiquement une archive de logs. Les membres
protégés par mot de passe sont refusés explicitement plutôt que lus de travers.
Un document Office (`.docx`, `.xlsx`, `.pptx`) étant lui aussi une archive,
MIAOU sait l'ouvrir de cette façon — il n'y voit alors que sa mécanique interne,
ce qui sert à qui veut justement la voir, ou la modifier (voir plus bas). Pour en tirer le texte, c'est
l'ouverture par format décrite ci-dessous qui s'applique, et elle est automatique.

Les **PDF** sont lus nativement eux aussi. Le modèle peut en donner la structure
— nombre de pages, sommaire, titre et logiciel d'origine quand le document les
porte — puis en lire une page précise ou une plage, sans jamais avaler le
document entier. Chaque titre du sommaire vient **avec son numéro de page**, ce
qui permet au modèle d'aller droit à la bonne section au lieu de balayer. Sur un
document long, il peut ranger sa lecture dans une ressource et l'interroger par
code plutôt que de la faire défiler.

Les **images d'une page sont signalées en fin de page**, avec leur taille et la
part de la page qu'elles occupent. C'est ce dernier chiffre qui compte : il
distingue le bandeau décoratif du schéma qui porte l'information, et permet au
modèle de décider s'il vaut la peine de se faire rendre la page. Sans ça, une
image au milieu d'un texte par ailleurs lisible ne laissait aucune trace — le
modèle concluait sur ce qu'il lisait, sans savoir qu'il manquait quelque chose.
À la différence des documents Office, il n'y a **pas de chemin de fichier à
recopier** : un PDF n'a pas de pièces séparées à l'intérieur, donc l'image se
signale mais ne s'extrait pas. La suite reste le rendu de la page.

Une page de PDF peut aussi être **rendue en image** pour que le modèle la regarde
avec sa vision, page par page à sa demande. C'est la réponse aux pages scannées,
mais pas seulement : un schéma, un graphique ou un tableau mis en forme se lisent
souvent mieux à l'œil que dans le texte qu'on en extrait. Ce n'est pas de la
reconnaissance de caractères : MIAOU rend la page, c'est le modèle qui la lit —
un modèle sans vision n'en tire donc rien.

Le même principe joue à l'entrée de la bibliothèque d'un Espace. Quand tu y
déposes un PDF scanné, dont il n'y a par nature aucun texte à extraire, MIAOU
en rend la première page et la donne au modèle pour qu'il en écrive la
description — au lieu de laisser la carte du fichier sans rien. Les **images**
déposées dans une bibliothèque sont décrites de la même façon, en les donnant à
voir. Si le modèle actif s'avère ne pas avoir la vision, la description est
quand même rédigée à partir de ce qui reste (nom, type, structure du document),
et son modèle est noté comme sans vision pour le reste de la session.

L'image n'est **pas affichée dans le fil** : c'est une matière de travail du
modèle, et tu as déjà le document d'origine. Seule la trace de l'appel apparaît,
avec un bouton pour télécharger la page si tu veux la voir. Et si tu veux
vraiment l'avoir sous les yeux dans la conversation, demande-le au modèle : il
sait la ré-afficher.

Les **classeurs Excel** (`.xlsx`) s'ouvrent nativement également. Le modèle
commence par en lister les feuilles avec leurs dimensions, puis lit celle qui
l'intéresse — entièrement, ou sur une plage de cellules précise comme
`Synthèse!A1:C10`. Sur une feuille volumineuse, il ne reçoit d'office que les
premières lignes et sait qu'il doit demander une plage ou ranger la lecture dans
une ressource. Un classeur déposé dans la bibliothèque d'un Espace est décrit par
ses feuilles et un aperçu, plutôt que par son nom seul.

Une feuille lui arrive sous forme de tableau, une ligne par ligne du classeur,
et plusieurs choses y sont dites que le rendu d'un tableur laisse d'ordinaire de
côté. Une cellule **calculée** montre sa valeur **et sa formule** : le modèle
voit que le `27` qu'il lit est un décompte tiré d'une autre feuille, au lieu de
le prendre pour une saisie. Les **cellules fusionnées** sont signalées comme
telles — celles que la fusion recouvre portent une marque, et les plages
concernées sont listées en fin de lecture. Sans ça elles arrivaient vides,
impossibles à distinguer d'une donnée manquante, et un tableau à en-têtes
fusionnés se lisait de travers sans que rien ne le signale.

Enfin, les **images du classeur sont signalées avec la plage de cellules
qu'elles recouvrent**, listées après le tableau : une image ne vit pas dans une
case, elle flotte au-dessus d'une zone, et c'est cette zone qui dit à quoi elle
se rapporte. Comme pour les autres formats, le modèle reçoit le chemin du
fichier à l'intérieur du `.xlsx` et peut aller le lire en ouvrant le classeur
comme une archive. Seules les images qui recouvrent la partie réellement lue
sont détaillées ; les autres sont comptées, pour que leur existence ne soit
jamais passée sous silence.

Les **documents Word** (`.docx`) s'ouvrent nativement aussi. Le modèle en liste
d'abord les sections — les titres du document — puis lit celle que tu lui
désignes, ou celle qui lui paraît utile ; lire une section lui donne aussi ses
sous-parties. Les **tableaux sont préservés** et rendus à leur place dans la
section qui les porte, ce qui compte pour un document dont la substance est
souvent tabulaire. Les **images sont signalées à leur place dans le texte**,
comme pour une présentation : avec le chemin du fichier à l'intérieur du
`.docx` et, quand l'auteur en a mis un, le libellé de l'image. Le modèle sait
alors qu'une image sert là, laquelle, et il peut aller la lire en ouvrant le
document comme une archive. Au-delà d'un certain nombre, les suivantes sont
comptées plutôt qu'énumérées. Un document déposé dans la bibliothèque d'un
Espace est décrit par ses sections et un aperçu.

Les **présentations PowerPoint** (`.pptx`) s'ouvrent nativement elles aussi, et
c'est le format où MIAOU en voit le plus. Le modèle en liste les slides **dans
l'ordre de la présentation** — pas dans l'ordre des fichiers internes, qui
diffère dès qu'une slide a été déplacée — puis lit celle que tu lui désignes par
son numéro, ou une plage. Chaque slide du listing porte son titre, ou à défaut un
extrait de son texte : sur un deck où presque aucune slide n'est titrée, une
liste de « (sans titre) » ne t'aiderait pas plus qu'elle n'aide le modèle.

Plusieurs choses valent d'être sues sur ce format. Le texte des **formes
groupées** est lu — c'est le cas des organigrammes, où les noms et les
rattachements vivent justement dans des groupes, et où un outil qui ne descend
pas dedans perd la moitié du contenu. Les **notes de présentateur** sont lues
avec leur slide, clairement séparées d'elle : dans une présentation, les slides
portent souvent des mots-clés et les notes portent le propos. Et les **images
sont signalées à leur place dans la slide**, avec le chemin du fichier à
l'intérieur du `.pptx` et, quand l'auteur en a mis un, le libellé de l'image :
le modèle sait alors qu'une image sert là, laquelle, et il peut aller la lire en
ouvrant la présentation comme une archive. Sur une slide qui en porte beaucoup,
il n'en est annoncé qu'un nombre limité, et le reste est compté.

Une limite à connaître : un PDF, un classeur, un document Word ou une
présentation **protégé par mot de passe** est refusé franchement, MIAOU ne
cherche pas à le déchiffrer.

Le cas de la page **scannée** (une image de page, sans texte dessous), lui, n'est
plus une impasse. MIAOU ne fait toujours pas de reconnaissance de caractères,
mais il signale au modèle que la page est probablement scannée **et** lui propose
de la lui montrer en image — à charge pour lui de la lire, s'il a la vision. Un
modèle qui n'en a pas te dira que la page n'est pas lisible par cette voie,
plutôt que de conclure que le document est vide. Même chose quand un document a
déjà été océrisé avant de t'arriver et que le résultat est mauvais : le modèle
est invité à regarder la page plutôt qu'à raisonner sur un texte truffé
d'erreurs.

Ces ouvertures natives — zip, PDF, Excel, Word, PowerPoint — chargent au premier
usage un composant depuis Internet. **Sans connexion, MIAOU ne peut ouvrir aucun document** ; c'est
le cas où un serveur compagnon reste utile (voir le sujet `mcp`).

Dans l'autre sens, le modèle peut **fabriquer une archive** : quand plusieurs
fichiers se sont accumulés au fil de l'échange — des scripts, des rapports, des
extraits qu'il a produits ou sortis d'une autre archive — il peut les regrouper
en un seul zip que tu récupères d'un clic, plutôt que de te les faire
télécharger un par un. Le bouton de téléchargement apparaît directement dans le
fil, sous la trace de l'outil.

Il peut aussi **modifier une archive existante** — un zip, mais aussi un
document Office, qui en est un sous un autre nom : y ajouter des fichiers, en
remplacer, en renommer ou en déplacer, en retirer. Il produit alors une **copie** modifiée, téléchargeable
de la même façon ; le fichier d'origine n'est jamais touché, et un document
Office modifié reste un document Office. Les archives auto-extractibles ou en
plusieurs volumes ne peuvent pas être modifiées.

## ressources — analyse par le calcul et ressources

Pour un fichier texte volumineux (un log, un gros JSON, un CSV), le modèle
n'est pas obligé d'en charger tout le contenu : il peut l'**analyser par le
calcul** — compter des lignes, filtrer, agréger, extraire un extrait — en
exécutant du code dans un bac à sable isolé, et ne ramener que le résultat. Utile
pour interroger un fichier trop gros pour tenir dans le contexte. Il peut même
croiser jusqu'à {{JS_EVAL_MAX_INPUTS}} fichiers dans un même calcul — pour
rapprocher deux résultats obtenus séparément sans avoir à les faire repasser par
la conversation. Ce bac à sable lui sert aussi **sans aucun fichier**, pour
calculer juste : une opération sur de grands nombres, une vérification de date ou
de formule, là où un calcul mental dériverait. Le calcul est borné dans le temps ({{JS_EVAL_TIMEOUT_S}}
secondes) : une analyse qui n'aboutit pas dans ce délai est interrompue. Si la réponse
ramenée est elle-même trop volumineuse, le modèle est invité à la resserrer
plutôt qu'à déverser le fichier brut — ou, quand il s'agit justement de
**produire** un gros contenu, à l'écrire au fil du calcul dans une ressource,
qui n'a pas cette limite (voir plus bas dans ce sujet).

Le modèle peut aussi ranger lui-même un texte qu'il vient de produire ou de
recomposer (une compilation, un résultat intermédiaire volumineux) sous forme
de ressource, plutôt que de l'écrire en clair dans sa réponse — cette ressource
apparaît alors comme une pièce jointe et peut à son tour être interrogée par le
calcul, comme un fichier que tu aurais joint toi-même.

De la même façon, quand un résultat d'outil volumineux (une longue page web
récupérée, un fichier lu) encombre la conversation, le modèle peut le ranger en
ressource : le contenu lourd disparaît alors de l'historique, remplacé par une
pièce jointe accompagnée d'un court résumé, tout en restant interrogeable par le
calcul. La conversation s'allège sans rien perdre d'exploitable.

Une ressource n'est pas figée une fois créée : le modèle peut la **compléter au
fil de l'eau**, en plusieurs fois. C'est ce qui lui permet de construire un gros
résultat — un CSV assemblé depuis plusieurs sources, un rapport écrit section
par section — sans jamais devoir tout réécrire à chaque étape, et sans buter sur
la taille d'une seule réponse. Il peut y ajouter du texte qu'il rédige, ou faire
écrire directement le code qu'il exécute dans le bac à sable, ligne après ligne.
Ce qui a déjà été écrit reste acquis, y compris si le calcul s'interrompt en
cours de route : tu récupères le travail partiel plutôt que rien. Dans ce cas la
trace de l'outil le dit — elle apparaît en rouge et porte la mention
« interrompu », pour que tu ne prennes pas un fichier arrêté au milieu pour un
fichier fini.

Le modèle peut aussi **corriger un passage** d'une ressource sans la réécrire :
il désigne le texte à remplacer, tel qu'il l'a lu, et ce qui le remplace. Si la
ressource a changé depuis qu'il l'a lue, la correction est refusée et il doit la
relire. Une pièce jointe, elle, n'est jamais modifiée : la version corrigée
devient une nouvelle ressource, à côté de l'original. Il en va de même pour une
skill, dont la copie corrigée remplace ensuite le contenu.

## espaces — Espaces

Les **Espaces** sont des espaces de travail étanches les uns aux autres. Chacun
a ses propres conversations, ses propres pièces jointes et ses propres
souvenirs. Le modèle ne voit et ne peut agir que sur le contenu de l'Espace
actif : aucun outil ne peut lire ou modifier un autre Espace. C'est utile pour
séparer des sujets qui ne doivent pas déborder l'un sur l'autre (travail,
perso, un projet précis…).

Seule exception : la recherche de conversation dans la palette de commandes
(Ctrl/Cmd+K) porte sur tous tes Espaces, pas seulement l'actif — ouvrir un
résultat d'un autre Espace bascule automatiquement dessus (détails : sujet
`interface`).

Le sélecteur d'Espace est en haut de la barre latérale. Chaque Espace a sa
**page** : son nom, une zone de saisie pour y démarrer une conversation, et
dessous cinq onglets, **Fichiers**, **Souvenirs**, **Résumés**,
**Instructions** et **Réglages**. Choisir un Espace dans le sélecteur y mène,
de même que la ligne « n fichiers, n souvenirs » sous son nom ou la palette de
commandes (`Ctrl/Cmd+K`, puis `O`).

L'historique « hors Espace » est lui-même un Espace, appelé « Général » : il
fonctionne comme les autres, sauf qu'il ne peut être ni supprimé ni renommé, et
qu'il inclut toujours ton prompt utilisateur. Il s'ouvre sur un accueil épuré,
la zone de saisie au centre ; sa page s'ouvre par la même ligne, sous son nom.
Un clic sur le logo ou sur le mot MIAOU, en haut à gauche, ramène à cet accueil
depuis n'importe quel Espace, sur une nouvelle conversation.

Pour **créer un Espace**, choisis « Nouvel espace » dans le sélecteur : il s'ouvre
aussitôt, prêt à recevoir son nom. Quitté sans que tu y aies rien mis ni changé, il
disparaît de lui-même. Pour le renommer ensuite, clique sur son nom en tête de sa
page (Entrée valide, Échap annule). Chaque Espace a aussi une **couleur**, celle de
sa vignette et de son nom en haut de l'écran quand la barre latérale est fermée, à
changer dans l'onglet Réglages de sa page.

Chaque Espace peut porter ses **instructions** (onglet du même nom) : un
contexte propre à l'Espace, ajouté à tes instructions habituelles quand tu y
travailles (il ne les remplace pas). Pratique pour cadrer un projet sans
redéfinir tes réglages à chaque fois. C'est le seul texte de la page à
**enregistrer** ; un brouillon laissé de côté est signalé par un point sur
l'onglet, jusqu'au rechargement de la page. Tout le reste s'applique aussitôt.

Le **prompt utilisateur** (Réglages › Instructions) s'applique par défaut dans
chaque Espace. L'interrupteur « Inclure le prompt utilisateur », dans l'onglet
Instructions de l'Espace, permet de s'en passer : le modèle n'y reçoit alors
plus ce prompt, seulement les instructions de l'Espace. Utile quand ta persona
habituelle ne convient pas à un usage particulier. Cet interrupteur est grisé
pour Général, qui l'inclut toujours — pour s'en passer là, vide le prompt dans
les Réglages. Les Réglages rappellent, sous le prompt, quels Espaces s'en
passent, et l'inspecteur de contexte affiche le prompt comme exclu (à zéro)
dans un tel Espace.

Chaque Espace dispose aussi d'une **bibliothèque de fichiers** (onglet
« Fichiers » de sa page, ou, pendant une conversation, le bouton au glyphe de
fichier en haut à droite, qui l'ouvre dans le volet à côté du fil) : des
fichiers persistants que le modèle peut consulter à la demande, étanches comme
le reste de l'Espace. Tu l'alimentes de trois façons : envoi direct — au bouton
« Ajouter » ou en glissant des fichiers sur la liste —, promotion en un clic
d'une pièce jointe déjà envoyée, dépôt par le modèle d'une pièce jointe ou d'un
fichier qu'il vient de produire — demande-lui d'enregistrer dans la
bibliothèque un CSV, un script ou un document qu'il a généré, et il le fera
sans que tu aies à le récupérer puis le rejoindre à la main. Le modèle peut
aussi **modifier** un fichier de la bibliothèque : en corriger quelques
passages, ou le remplacer entièrement par un contenu qu'il a calculé (un
tableau trié, un texte reformaté). Le nom du fichier reste le même.

Ce que le modèle a le droit d'y écrire dépend du **mode de la bibliothèque**,
le même vocabulaire que pour les fichiers de l'ordinateur (sujet `mcp`) :
**Lecture seule** (il lit, n'écrit rien), **Demander** (chaque dépôt ou
modification passe par une carte au bas du fil, qui montre le fichier, les
différences ligne à ligne ou ce qui sera déposé ; tu choisis « Modifier »,
« Remplacer » ou « Ajouter », « Refuser », ou tu réponds autrement en disant ce
qu'il faut changer), **Fichiers libres** (il écrit sans demander). Chaque
Espace a son mode par défaut et un **plafond**, réglés dans l'onglet Réglages
de sa page (par défaut : Demander, plafond Fichiers libres). Une conversation
peut choisir un autre mode, sous le plafond, dans le menu de la pilule de mode
du compositeur. Cette pilule est toujours là : réduite à une icône tant que le
mode est « Demander », elle affiche sinon le nom du mode ; quand un serveur
`local` est actif, elle donne aussi le mode des fichiers de l'ordinateur, et la
partie bibliothèque n'y figure que hors de « Demander » (le menu garde les
deux). « Revenir au réglage de l'Espace » annule ce choix. Toute écriture du
modèle laisse une trace dans le fil avec **défaire** : le fichier revient à son
état d'avant (un dépôt est retiré), et **refaire** le remet. Si le fichier a
changé depuis, MIAOU le dit avant de défaire quand même. Le modèle est prévenu
au tour suivant de ce que tu as défait. Les versions remplacées sont gardées
trente jours au plus (vingt par fichier), hors des exports. Le modèle ne
supprime jamais un fichier de la bibliothèque, et un agent n'y modifie rien (il
n'y dépose qu'en Fichiers libres).

Dans la bibliothèque, chaque fichier annonce son type, sa taille et sa date de
dépôt (la date complète apparaît en survolant), et porte une **icône de
téléchargement** en haut à droite, pour le récupérer sur ta machine. Un fichier
que MIAOU sait montrer porte aussi un **œil**, qui l'ouvre **sans le
télécharger** : un texte dans le volet, onglet « Lecture » — un Markdown (`.md`)
y est mis en forme, avec un bouton « Source » pour le voir brut, un fichier de
code y est coloré —, une image en plein écran. C'est une lecture seule : rien ne
s'y modifie, et si le modèle change le fichier pendant que tu le lis, l'affichage
suit. Au-delà de 512 Ko, un texte est montré brut, sans mise en forme ; au-delà
de 5 Mo, ou pour un PDF, un document Office, un zip, un son ou une vidéo, il n'y
a pas d'œil, seulement le téléchargement. Tu peux
aussi **renommer** un fichier : clique sur son nom dans la carte et écris le
nouveau, Entrée pour valider, Échap pour annuler. Au clic, tout est
présélectionné sauf l'extension — tape directement, le `.csv` ou le `.pdf`
reste en place sans que tu aies à le retaper. Le nom est libre — rien ne
t'oblige à garder l'extension d'origine — et c'est celui que le modèle voit. Sa
description, elle, ne bouge pas : elle décrit le contenu, que le renommage ne
touche pas (le bouton « Régénérer la description » reste là si tu veux la
refaire).

Au-dessus des fichiers, une barre règle l'affichage. Le champ **Filtrer** ne
garde que ceux dont le nom ou la description contient les mots tapés. **Nom**,
**Date** et **Taille** trient la liste ; un second clic sur le critère actif
inverse le sens, indiqué par une petite flèche (le survol dit l'ordre en
clair). Par défaut, les fichiers apparaissent par date de dépôt, les plus
anciens en haut. Le bouton voisin passe en **vue concise** : chaque carte ne
garde que le nom, la ligne type · taille · date, l'œil et l'icône de téléchargement —
description et boutons « Régénérer la description » / « Supprimer » sont
repliés. Pour les retrouver sur un seul fichier, clique sur le **chevron** de
sa carte (ou sur la carte, en dehors du nom) ; un second clic la replie. Le tri
et la vue valent pour toutes les bibliothèques et sont retenus d'une session à
l'autre ; ils ne changent rien à ce que le modèle sait des fichiers. Quand un
fichier arrive, ou qu'un renommage le déplace dans un tri par nom, la liste
défile jusqu'à lui et l'entoure brièvement d'un liseré.

Supprimer un Espace (onglet Réglages de sa page) supprime en cascade ses
conversations, ses fichiers et ses souvenirs propres (second clic pour
confirmer) ; les souvenirs de profil, valables partout, restent intacts
(détails : sujet `memoire`).

Le même onglet permet de couper la **mémoire automatique** pour cet Espace
seulement (sujet `memoire`). Une conversation déplacée laisse dans son ancien
Espace les souvenirs qu'elle a donnés.

Tu peux **déplacer des conversations** d'un Espace à l'autre : sélecteur
d'Espace en haut de la barre latérale → « Déplacer des conversations… »
(visible dès qu'il existe au moins deux Espaces et que l'Espace actif contient
des conversations). Choisis les conversations puis l'Espace de destination.
C'est le seul moyen de faire passer une conversation d'un Espace à l'autre —
les exports (sujet `exports`) ne se réimportent pas. Une conversation dont un
agent travaille en ce moment ne peut pas être déplacée : sa case est grisée le
temps qu'il finisse (sujet `agents`). Les agents inertes, eux, suivent leur
conversation.

## memoire — mémoire et souvenirs

Le modèle peut garder des **souvenirs** durables : des faits sur toi ou sur ton
travail qu'il réutilise d'une conversation à l'autre. Ils s'écrivent de deux façons :
- **à ta demande** (« retiens que… », « corrige… », « oublie… ») : le modèle
  l'écrit aussitôt, sans te redemander ;
- **automatiquement** : MIAOU relève de lui-même, dans tes messages, ce qui
  servira encore dans des semaines (ton rôle, tes préférences durables, les choix
  arrêtés d'un projet). Le modèle, lui, ne retient rien en cours de réponse sans
  que tu le demandes.

**La mémoire automatique.** Quand une conversation reste une minute au repos, que
tu la quittes ou que tu changes d'onglet, MIAOU envoie tes nouveaux messages au
modèle de cette conversation, dans un appel à part. Le plus souvent, il n'y a
rien à retenir et rien ne s'affiche. Sinon :
- une notification le dit, et « Voir » mène à la conversation ;
- une ligne au bas de la conversation montre ce qui a été ajouté, corrigé ou
  retiré, avec la raison et « Annuler ». Elle disparaît à ton message suivant ;
- un point marque la barre latérale et l'onglet Souvenirs jusqu'à ce que tu
  l'ouvres. Pour les autres Espaces, Réglages › Mémoire donne le nombre de
  nouveautés.

Elle n'apprend que ce que tu as écrit toi-même, preuve à l'appui : la phrase dont
un souvenir est tiré est gardée avec lui. Elle ne lit ni tes fichiers joints, ni
les réponses des agents. Consigne lui est donnée de laisser de côté mots de passe,
santé, religion, opinions, vie intime et faits privés sur d'autres personnes ; un
modèle peut se tromper, d'où l'annulation. Elle peut aussi corriger ou
retirer un souvenir que tes messages contredisent, ou dont la date est passée. Un
souvenir que tu as jugé juste, ou de profil, ne change jamais sans ton accord :
elle le propose.

Elle est active par défaut et s'annonce une fois. Pour la couper : partout dans
**Réglages › Mémoire**, « Mémoire automatique », ou pour un seul Espace dans
l'onglet Réglages de sa page. Les souvenirs déjà retenus restent. Ce que tu as
écrit avant son activation, ou pendant une coupure, n'est jamais analysé.
Supprimer le résumé d'une conversation l'exclut aussi de cette mémoire.

**Espace ou profil.** Un souvenir vaut pour l'Espace courant, ou partout : c'est
le **profil**. Pour le profil, le modèle ne peut que proposer, et toi seul acceptes :
- « retiens partout que… » : le souvenir est écrit dans l'Espace, et proposé
  pour le profil ;
- corriger un souvenir de profil : la correction est écrite dans l'Espace, et
  proposée pour le profil ;
- oublier un souvenir de profil : rien n'est retiré tant que tu n'as pas accepté.

La proposition s'affiche sous la trace de l'appel, avec « accepter » et
« refuser », et en tête de Réglages › Mémoire, « En attente d'accord ». Celle de la
mémoire automatique est dans la ligne au bas de la conversation, et rien n'est
écrit avant ta réponse ; si elle vise un souvenir d'Espace que tu as jugé juste,
elle attend dans l'onglet Souvenirs de cet Espace. Elle attend sans limite de temps et ne bloque rien. Refusée, elle
laisse le profil intact et le souvenir de l'Espace en place ; tu peux la
redemander. Elle tombe si le souvenir visé change entre-temps. Quand trop de
propositions attendent, le modèle te dit qu'il ne peut pas en ajouter.

**Quand l'Espace dit que c'est tenu ailleurs.** Si les instructions de l'Espace
disent que les connaissances sur un sujet sont tenues dans une base ou une
documentation, le modèle est invité à te renvoyer vers elle au lieu d'en faire un
souvenir. Certains modèles l'écrivent quand même : la trace le montre, et
s'annule. Dire « dans la mémoire de MIAOU » lève le doute.

**Répondre à une question du modèle.** La question s'affiche en carte au bas
de la conversation, avec « Oui » et « Non ». « Répondre autrement… » ouvre un
champ pour répondre en toutes lettres, par exemple pour corriger ce qu'il
propose ; ce que tu y as tapé reste là si tu changes de conversation avant
d'envoyer. Le modèle reçoit ta réponse et continue dans la foulée, sans
nouveau message de ta part. Un message tapé en bas pendant ce temps part après
ta réponse. Le bouton d'arrêt abandonne la question. Si la conversation n'est
pas affichée, une notification et une pastille sur la conversation te le
signalent. La conversation défile d'elle-même jusqu'à la carte ; si tu t'en
éloignes, un bouton « Voir la question » au-dessus du compositeur y ramène. La
trace de l'outil garde la question et ta réponse. Un agent ne
pose jamais de question.

Tu gardes la main : les souvenirs d'un Espace se consultent, se modifient et se
suppriment dans l'onglet Souvenirs de sa page, ceux du profil dans
Réglages › Mémoire, qui liste aussi tes Espaces avec leur nombre de souvenirs.
**Oublier** un souvenir l'écarte du contexte sans l'effacer : il passe dans le
repli **Écartés**, sous la liste, où tu peux le **Rétablir**, ou le **Supprimer**
définitivement (second clic pour confirmer).

Chaque carte dit d'où vient le souvenir : écrit à la main, à la demande, ou
retenu automatiquement, avec sa date et la conversation d'origine quand elle est
dans l'Espace affiché. Un souvenir retenu automatiquement montre aussi la phrase
dont il est tiré, et trois avis remplacent « Oublier » : **Juste** le garde et le
verrouille (un second clic retire l'avis), **Faux** et **Inutile** l'écartent. Le
modifier en fait un souvenir écrit à la main.

Le repli **Historique** liste les ajouts, corrections et retraits, avec leur
auteur et l'ancien texte. **Annuler** défait une ligne tant que le souvenir n'a
pas changé depuis ; sinon la ligne le dit. Supprimer définitivement un souvenir
efface aussi son historique. En haut de la liste, un compte donne la place
occupée, sur 4 000 caractères visés : au-delà, tu peux toujours en ajouter. La
mémoire automatique, elle, s'y tient : pour faire de la place, elle retire ses
propres souvenirs les moins utiles, jamais ceux que tu as écrits, demandés ou jugés
justes. Si ceux-là prennent tout, elle n'ajoute plus rien et l'écran le dit.

Les souvenirs actifs sont réinjectés dans le contexte à chaque message, pour
que le modèle en tienne compte. Ce que tu demandes, ou changes toi-même dans
l'écran, vaut dès ton message suivant, y compris dans une conversation en cours.
Un souvenir écrit sans demande de ta part n'entre, lui, que dans les nouvelles
conversations : il peut donc être visible dans l'écran sans que la conversation
en cours en tienne compte (motif au sujet `contexte`).

Les souvenirs appartiennent à l'Espace où ils sont créés (sujet `espaces`) ;
ils suivent donc son étanchéité et sa suppression en cascade. Un souvenir qui
doit rester valable partout peut être promu au **profil** (portée globale,
présente dans tous les Espaces) depuis l'onglet Souvenirs de l'Espace.

Le modèle voit les souvenirs de l'Espace courant **et** ceux du profil. Il écrit
dans l'Espace, il propose pour le profil. Les souvenirs des autres Espaces lui
sont, eux, entièrement invisibles. Un agent n'écrit aucun souvenir, et ses
conversations ne sont pas analysées.

Chaque écriture de souvenir par le modèle laisse une trace visible dans la
conversation : où il est écrit, et l'ancien texte à côté du nouveau pour une
correction. Elle s'annule d'un clic tant que le souvenir n'a pas changé depuis :
sinon MIAOU refuse et dit pourquoi, pour ne pas écraser ta modification. Il n'existe pas d'outil de lecture : un
souvenir actif est simplement réinjecté dans le contexte à chaque message,
sans trace dans la conversation (mécanisme détaillé au sujet `contexte`).

La mémoire des souvenirs est distincte de la continuité entre conversations
(résumés automatiques) — voir le sujet `historique`.

## historique — historique et recherche

Tes conversations sont **conservées** et rangées dans la barre latérale par
période (aujourd'hui, hier, plus ancien…). Chaque conversation reçoit un titre
généré automatiquement, que tu peux modifier, et tu peux la rouvrir à tout
moment pour reprendre où tu en étais. Recharger la page (Ctrl/Cmd+R, ou le
bouton d'un message qui propose de recharger) **rouvre la conversation que tu
avais à l'écran** dans cet onglet ; une nouvelle fenêtre ou un nouvel onglet
démarre sur une conversation vierge.

Un **libellé apparaît dès ton premier message**, sans attendre : le début de ce
que tu viens d'écrire s'affiche en italique, le temps que le vrai titre arrive.
L'italique signale que ce n'est pas encore un titre. Le titre, lui, est généré
dès l'envoi plutôt qu'à la fin de l'échange — utile quand la réponse prend du
temps (appels d'outils, agents lancés en parallèle), puisque tu retrouves la
conversation par son titre sans attendre. En contrepartie, sur un serveur qui
traite une requête à la fois, ce titrage peut retarder de quelques instants
l'apparition du début de la réponse : le réglage **Titre dès l'envoi**
(Réglages › Conversation) permet de le désactiver, auquel cas le titre arrive à
la fin de l'échange comme avant.

Un titre écrit dès l'envoi ne connaît que ta demande, pas la réponse. Il est
donc **repris une fois l'échange terminé**, quand le contenu traité est connu :
le titre définitif est souvent plus précis. Le réglage **Titre régénéré après
la première réponse** (Réglages › Conversation) gouverne cette reprise ;
désactive-le si tu préfères garder le premier titre. Quand le titrage dès
l'envoi est éteint, il n'y a rien à reprendre — le titre est alors simplement
écrit en fin d'échange.

Si tu as toi-même nommé la conversation, rien ne vient l'écraser, à aucun
moment.

Un champ de **recherche** filtre l'historique en temps réel, par titre ou par
mots-clés du contenu. Chaque résultat montre un court extrait du passage où tes
mots ont été trouvés, surlignés — y compris dans le titre quand c'est là qu'ils
apparaissent. Plusieurs mots sont cherchés séparément et doivent tous être
présents, où qu'ils soient ; pour exiger une suite exacte, mets-la entre
guillemets — `"nid de poule"` ne remontera pas une conversation qui parle de
poule ailleurs que dans cette expression. La palette de commandes (Ctrl/Cmd+K)
propose la même recherche, avec les mêmes extraits et les mêmes guillemets, elle
étendue à tous tes espaces.

Pour la **continuité entre conversations**, MIAOU résume tes échanges en
arrière-plan et réinjecte ces résumés dans le contexte : le modèle garde ainsi
un fil de ce que vous vous êtes déjà dit, sans que tu aies à tout recopier. Le
modèle peut aussi aller chercher lui-même dans ton historique — lister ou
retrouver une conversation passée par mots-clés — quand ta demande le justifie.
La conversation en cours est toujours exclue de ces recherches.

Quand le modèle cite une conversation passée, elle apparaît comme un lien
cliquable affichant son titre ; cliquer dessus l'ouvre directement. De la même
façon, il peut citer un fichier que tu dois pouvoir récupérer : le lien l'ouvre
en lecture ou le télécharge, selon son type ; et une page web lue, sous forme de pastille de source (sujet
`interface`).

Tu gardes la main sur ces résumés : l'onglet Résumés de la page de l'Espace te
laisse les consulter, ouvrir la conversation dont chacun provient, les refaire
(clique sur un résumé pour le déplier, puis **Régénérer le résumé**), ou les
supprimer — supprimer un résumé ne touche jamais à la conversation elle-même,
et reste réversible. Chaque Espace ne montre que les siens.

Note : cette continuité vaut à l'intérieur d'un Espace ; un Espace ne voit pas
l'historique d'un autre.

## skills — skills

Les **skills** sont des fragments d'instructions réutilisables que tu écris une
fois et rappelles à volonté. Chacune a un mot-clé d'invocation (son « slug »),
un nom, une description et un corps en Markdown. Tu les gères dans
Réglages › Skills : création, édition, suppression, et un interrupteur pour
activer ou désactiver chacune.

Plusieurs façons de s'en servir :

- **Invocation directe** : tape `/` suivi du slug dans le composer. Le corps de
  la skill est injecté dans le message envoyé (une autocomplétion t'aide au fil de
  la frappe). Ta bulle n'affiche que ce que tu as tapé ; le contenu injecté
  reste en coulisse mais fait bien partie du message. La palette de commandes
  (Ctrl/Cmd+K → « Invoquer une skill ») fait la même chose : elle insère `/slug `
  dans le composer, prêt à envoyer.
- **Découverte par le modèle** : si ta demande en langage naturel correspond à
  une skill activée, le modèle peut décider seul de la consulter. Une trace
  visible signale alors qu'il l'a lue.
- **Création/modification par le modèle** : à ta demande, le modèle peut aussi
  créer une nouvelle skill ou modifier le contenu d'une existante — une trace
  visible signale la création ou la modification. Modifier une skill déjà
  existante lui demande une confirmation explicite avant d'écraser son contenu.
  Les skills système (voir plus bas) échappent à cela : il les voit signalées
  comme telles et ne peut pas les modifier.

Une skill est utile pour un cadrage récurrent : un style de réponse, une
procédure, un gabarit — tout ce que tu répéterais sinon à la main.

**Le `/` ne sert pas qu'aux skills.** Il ouvre aussi les **commandes** de
MIAOU, qui ne sont pas des skills : elles ne s'écrivent pas, ne se modifient
pas, et n'apparaissent pas dans la page Skills — elles déclenchent un geste de
l'application. L'autocomplétion les distingue par une étiquette « commande ».
Une commande n'est pas proposée quand tu modifies un message déjà envoyé.
`/compact`, envoyée **seule**, sans autre texte autour, compacte le contexte de la
conversation (cf. `compaction`). `/btw` suivie d'une question la pose en aparté (cf.
`multitache`). Le slug d'une
commande est réservé : une skill ne peut pas porter le même.

**Importer une skill existante** (par exemple une skill écrite pour Claude Code,
avec un cartouche `--- name: … description: … ---` en tête de fichier) :

- **Coller** le texte dans le champ Contenu d'une skill en édition : slug, nom,
  description sont extraits automatiquement du cartouche et pré-remplissent les
  champs (ceux absents du cartouche restent inchangés) ; le cartouche lui-même
  reste dans le contenu.
- **Glisser-déposer** un fichier `.md` sur la page Skills, ou **coller un
  fichier `.md` copié** depuis ton explorateur de fichiers : si le slug obtenu
  correspond à une skill déjà existante, tu bascules directement en édition de
  cette skill ; sinon une nouvelle skill est créée, prête à enregistrer.

Le slug vient de la clé `name` du cartouche — dans ce format, `name` est un
identifiant (minuscules, tirets), pas un titre. Si le cartouche n'en a pas, le
nom du fichier déposé sert de slug (sauf `SKILL.md`, qui n'apprend rien). Le nom
affiché dans MIAOU est déduit du slug ; pour en choisir un toi-même, ajoute-le
au cartouche sous `metadata:` puis `title:` — une clé que les autres outils
ignorent, donc la skill reste utilisable ailleurs :

    ---
    name: revue-de-code
    description: Grille de relecture d'une merge request
    metadata:
      title: Revue de code approfondie
    ---

**Skills système** : quelques skills sont fournies par l'application (par
exemple les règles de syntaxe pour générer un diagramme mermaid valide, ou le
mode d'emploi de certains outils avancés). Elles apparaissent en tête de la
page Skills, dans une liste distincte, repérables à leur badge « Système ».
Toujours actives, non modifiables ni supprimables : un bouton « Consulter »
affiche leur contenu en lecture seule. Elles s'adressent au modèle, qui les
consulte seul quand il en a besoin : la plupart ne sont donc pas proposées par
l'autocomplétion du `/` ni par la palette. Celles qui le sont (comme les règles
mermaid) y portent une étiquette « système ». Une skill système non proposée
reste invocable en tapant son slug en entier.

**Skills fournies par un serveur compagnon** : un serveur MCP peut servir ses
propres skills, que le modèle lit après ton approbation dans la liste des
serveurs compagnons — une fois approuvées, il peut les consulter de lui-même,
comme une skill activée, quand ta demande touche leur sujet. Elles
n'apparaissent pas dans la page Skills ni dans l'autocomplétion du `/` — une
mention en tête de la page le rappelle quand il y en a, avec un lien vers les
serveurs compagnons —, et ne masquent jamais une de tes skills du même nom (cf.
`mcp`).

## agents — agents

Le modèle peut lancer un **agent** : une sous-conversation autonome à qui il
confie une tâche précise, et qui travaille en parallèle pendant qu'il continue
de te répondre. Quand l'agent a fini, son résultat revient dans votre
conversation et le modèle enchaîne dessus.

Tu n'as rien à configurer : c'est le modèle qui décide, et tu peux aussi le lui
demander (« lance un agent pour analyser ce log pendant qu'on continue »).

**Ce qu'un agent est, concrètement.** Une conversation comme les autres, mais
qui démarre à froid : elle ne connaît rien de votre échange, seulement la tâche
que le modèle lui a écrite. C'est voulu — c'est ce qui lui permet de travailler
sur un gros sujet sans encombrer votre conversation. En contrepartie, le modèle
doit lui rédiger une consigne qui tient toute seule, et il ne délègue donc pas
n'importe quoi : refaire à froid ce qu'il a déjà sous la main lui coûterait plus
cher que de le faire lui-même.

**Les outils.** Le modèle choisit ce qu'il confie à son agent : par défaut, un
agent n'a aucun outil (il peut quand même rédiger, résumer, reformuler,
analyser un texte qu'on lui donne). S'il a besoin de lire un fichier ou de
calculer, le modèle doit le lui accorder explicitement. Un agent ne peut jamais
en lancer un autre, ni écrire dans ta mémoire ; la mémoire automatique ne lit pas
non plus sa conversation (sujet `memoire`).

**Les fichiers.** Un agent ne voit aucun de tes fichiers par défaut — ni ce que
tu as joint à un message, ni la bibliothèque de l'espace. C'est la même logique
que les outils : le modèle nomme ce qu'il confie, fichier par fichier. Donc si
tu joins un document et que tu demandes de le faire analyser par un agent, le
modèle a bien de quoi le lui transmettre — il te le dira s'il ne le fait pas.
L'agent le lit sans le modifier.

**Ce que tu vois.** Une ligne apparaît dans le fil au lancement, avec en clair
ce qui a été demandé à l'agent. Pendant qu'il travaille, la conversation porte
une pastille qui clignote, comme si elle rédigeait elle-même — parce que c'est
bien elle qui travaille, à travers lui. Le compteur d'agents en haut à droite
le compte aussi (voir le sujet `multitache`). Quand il a fini, son résultat
apparaît dans le fil comme un message, et le modèle repart de là.

**Pendant qu'un agent travaille, tu ne peux pas réécrire l'historique de la
conversation** : le crayon d'édition de tes messages et le bouton qui régénère
la dernière réponse sont grisés, et le curseur te le dit au survol. La raison
est que l'agent va revenir déposer son compte rendu dans ce fil, en réponse à
ce qu'il contenait quand il est parti — le tronquer entre-temps ferait atterrir
sa réponse derrière une question qui n'existe plus. Tu gardes la lecture, le
défilement, la copie, et tu peux continuer à écrire normalement : c'est
seulement la réécriture du passé qui attend. Dès que le dernier agent a fini,
ces boutons redeviennent actifs.

Ce message-là arrive **replié** : tu vois la tâche qui avait été confiée et
l'état dans lequel l'agent s'est arrêté, et tu déplies d'un clic si tu veux lire
le compte rendu entier. Un rapport d'agent est souvent long, et il tombe au
milieu de votre échange — le laisser déplié noierait la conversation. Il n'est
pas modifiable **du tout** — et cette fois définitivement, là où le blocage
décrit plus haut se lève tout seul : c'est le compte rendu d'un travail qui a
réellement eu lieu, le réécrire le ferait diverger de ce que l'agent a produit.
Sous le compte rendu, un bouton le copie ; à côté, l'œil ouvre le fil de
l'agent pour en voir le détail.

**Ouvrir un agent.** La ligne d'activité qui annonce l'agent porte un œil qui
ouvre son fil, et son libellé reste cliquable pour la même destination — l'un
est en surface, l'autre au fil du texte. Tu y vois tout son travail : ce qu'il
a cherché, les outils qu'il a appelés, ce qu'il a répondu. C'est un geste de
curiosité ou de débogage, pas quelque chose que tu as besoin de faire au
quotidien. Les agents n'apparaissent volontairement **pas** dans ta barre
latérale ni dans tes recherches : ils encombreraient ton historique alors
qu'ils appartiennent à la conversation qui les a lancés.

Une fois dans le fil d'un agent, un bandeau en tête te rappelle de quelle
conversation il vient, et te ramène à elle d'un clic — c'est le chemin du
retour, puisque l'agent n'est nulle part dans ta barre latérale. Tant qu'il
travaille, il est aussi listé dans la pastille du compteur d'agents, en haut à
droite, sous la conversation qui l'a lancé : c'est de là que tu peux ouvrir son
fil sans passer par elle (voir le sujet `interface`). En haut, à la
place du titre, tu lis ce qui a été demandé à l'agent : un agent n'a pas de
titre à lui, et ne se renomme pas.

Dans ce fil, tu peux **arrêter** un agent avec le bouton stop, comme n'importe
quelle réponse. Le modèle en est prévenu et sait que c'est toi qui l'as arrêté.

Tant qu'il travaille, tu peux lui écrire comme dans n'importe quelle
conversation : ton message se met en file et lui est transmis à sa prochaine
étape, ce qui te permet de le réorienter sans attendre — utile quand tu vois
qu'il part de travers, alors que la conversation qui l'a lancé, elle, ne verra
que son compte rendu final. S'il finit avant d'avoir atteint cette étape, ton
message reste visible au-dessus du composer sans avoir été envoyé.
**Une fois son travail fini, son fil passe en lecture seule** :
son résultat est déjà remonté à la conversation qui l'a lancé, et celle-ci a
repris sa route — un message envoyé là n'arriverait à personne. Le bandeau du
haut te dit dans quel état il s'est arrêté (terminé, interrompu, en erreur…).
Tu peux toujours le lire, le parcourir et revenir à sa conversation d'origine.
Si tu veux poursuivre le travail, c'est à cette conversation-là qu'il faut le
demander : elle relancera un agent.

**Ce qui les borne.** Trois garde-fous, pour éviter qu'un agent parte
indéfiniment ou qu'ils s'accumulent : au plus {{MAX_AGENTS_PER_CONV}} agents
simultanés par conversation, {{MAX_AGENTS_TOTAL}} toutes conversations
confondues, et un nombre maximum d'étapes qu'un agent peut enchaîner avant
d'être arrêté d'office. Dans ce dernier cas son travail partiel est quand même
transmis, en étant signalé comme incomplet — le modèle sait qu'il ne doit pas le
prendre pour un résultat fini. Ces valeurs sont fixées à l'installation et
peuvent donc différer d'un déploiement à l'autre.

**Suppression.** Un agent vit avec la conversation qui l'a lancé : supprimer
celle-ci supprime ses agents, et arrête ceux qui tournaient encore. Déplacer une
conversation vers un autre Espace emmène ses agents avec elle ; tant que l'un
d'eux travaille, le déplacement est refusé (sa case est grisée), le temps qu'il
finisse.

Comme les réponses en cours, un agent ne survit pas au rechargement de la page.

## mcp — serveurs compagnons MCP

Au-delà de ses fonctions intégrées, MIAOU peut se connecter à des **serveurs
compagnons** (serveurs MCP distants) qui ajoutent des outils au modèle. Pour toi
comme pour le modèle, tout apparaît dans un seul ensemble d'outils : l'usage est
transparent, l'origine ne l'est pas. Les outils venus d'un serveur compagnon
portent un **nom préfixé** par le serveur (par exemple `miaou-proxy__web__…`) ;
le modèle peut donc constater, à la seule lecture de sa propre liste d'outils,
quels serveurs sont branchés et ce qu'ils apportent — il n'a pas besoin d'un
outil dédié pour « lister les serveurs », l'information est déjà sous ses yeux.

Ces serveurs sont **optionnels** : ils n'existent que si tu les as configurés
(Réglages › Serveurs MCP). Selon ceux que tu ajoutes, le modèle peut par
exemple :

- **Lire une page web** à partir de son adresse, ou **rechercher sur le web**.
- **Extraire le contenu de documents** — mais ce n'est plus nécessaire : les
  archives zip, les PDF, les classeurs Excel, les documents Word et les
  présentations PowerPoint sont désormais tous ouverts par MIAOU lui-même (voir
  le sujet `documents`). Un serveur d'extraction documentaire garde un seul
  usage, qui reste réel : le travail **hors connexion**. L'ouverture native
  télécharge son moteur depuis internet au premier document d'un format donné ;
  sans réseau, elle ne peut pas s'amorcer, là où un serveur local tourne chez
  toi. Si tu travailles souvent déconnecté, c'est la raison de garder ce serveur
  configuré.
- Répondre à des besoins ponctuels (météo, calculs, etc.) selon les serveurs
  disponibles.

Si aucun serveur n'est configuré, ces capacités ne sont simplement pas là ; le
reste de MIAOU fonctionne normalement. Un serveur injoignable est ignoré sans
bloquer les autres : ses outils disparaissent, les autres serveurs continuent.

**Choisir les serveurs d'une conversation.** La pilule « n MCP » au-dessus du
champ de saisie liste les serveurs compagnons, et ceux qu'un proxy regroupe
sous lui. Un serveur décoché est retiré du contexte du modèle : ni ses outils,
ni ses consignes, ni ses skills ne lui sont plus envoyés, et le modèle ne peut
plus l'appeler ; l'inspecteur de contexte en tient compte. Un choix fait sur
une conversation vierge devient le réglage par défaut des nouvelles
conversations ; fait dans une conversation déjà commencée, il ne vaut que pour
elle, à partir du message suivant. Chaque conversation garde le choix qu'elle
avait à son premier message. Un serveur nouvellement ajouté est coché d'office.
Un agent lancé par le modèle reçoit les mêmes serveurs que sa conversation.
Masquer la pilule (Réglages › Conversation) met ces choix en sommeil : tant
qu'elle est masquée, tous les serveurs activés restent à la disposition du
modèle, et les cases décochées reprennent effet quand on la réaffiche.

**Quand un serveur ne répond pas.** Une pastille rouge apparaît en haut à droite
(« 1 serveur injoignable ») et t'emmène sur la liste des serveurs compagnons.
C'est le cas courant quand un serveur tourne sur ta machine et n'est pas encore
démarré. Tu n'as rien à faire de particulier : MIAOU retente tout seul quand tu
reviens sur la fenêtre, donc lancer le serveur puis revenir suffit. Le glyphe de
rafraîchissement de la carte permet aussi de retenter à la demande.

Ce même retour dans MIAOU rafraîchit au passage les serveurs qui vont bien, de
temps en temps — de quoi voir apparaître un outil ajouté de leur côté sans rien
faire. Là encore, le glyphe de la carte donne le même résultat immédiatement.

**Quand un serveur pose une question.** Un outil peut avoir besoin de ta
réponse en cours d'appel : ton accord avant d'écrire un fichier, ou une
précision. MIAOU l'affiche en carte au bas de la conversation, avec les choix
du serveur (« Autoriser cette fois », « Refuser »…) ou un petit formulaire ;
rien n'est envoyé sans ton clic. L'appel reprend avec ta réponse, et la trace
de l'outil la garde (« autorisé une fois », « refusé »). Tu peux continuer à
écrire pendant ce temps : ton message attend la fin de l'appel. Le bouton
d'arrêt abandonne la question, l'appel n'aboutit pas. Si la conversation n'est
pas affichée, une notification et une pastille sur la conversation te le
signalent ; affichée, elle défile jusqu'à la carte, et le bouton « Voir la
question » y ramène si tu t'en éloignes. Une question restée trop longtemps sans réponse (une dizaine de
minutes) est reposée par le serveur, à relire avant de répondre. Un agent ne
peut pas te poser de question : une action qui demande ton accord lui est
refusée, et il le signale dans son compte rendu.

**Fichiers de l'ordinateur : le mode de la conversation.** Le serveur `local`
du proxy de miaou-mcp-servers donne au modèle tes fichiers et tes dépôts git,
dans les dossiers choisis dans sa configuration (les « racines »). Il ne marche
qu'avec MIAOU ouvert depuis le proxy (son adresse `/app/`), pas en fichier
ouvert directement, et une fois MIAOU **appairé** avec le proxy : la première
fois, un message te demande le code que le terminal du proxy affiche à son
démarrage ; saisi une fois, il n'est plus redemandé dans ce navigateur. Un
programme de la machine qui n'a pas cette clef ne peut pas s'en servir à ta
place (une commande lancée par le modèle, notamment) ; la clef est gardée en
clair dans les données de ce navigateur, comme tes clefs d'API. Quand il est actif, une pilule à glyphe de dossier apparaît
dans la rangée du composer : elle règle ce que le modèle peut écrire sans te
demander, pour cette conversation seulement. C'est la même pilule que celle du
mode de la bibliothèque de l'Espace (sujet `espaces`) : son menu a une section
pour chacun.
- **Lecture seule** : il lit, n'écrit rien.
- **Demander** (le défaut de toute nouvelle conversation) : chaque écriture,
  fichier ou git, passe par une question.
- **Fichiers libres** : il écrit les fichiers sans demander ; git reste sur
  question.
- **Bac à sable** : fichiers et git local sans demander.
- **Tout accepter** : tout sans demander, hooks de commit et commandes
  compris, réseau ouvert. Une fenêtre
  te le fait confirmer, un bandeau rouge reste au-dessus du champ tant qu'il
  est actif (avec « Revenir à Demander »), et chaque action faite ainsi est
  marquée « tout accepté » dans sa trace, exports compris.
Envoyer sur un dépôt distant (push) et cloner restent toujours une question.
Chaque racine a un plafond fixé par la configuration du proxy : un dossier
plafonné reste à son plafond quel que soit le mode, et le menu de la pilule
le dit (« ramenée à … »), avec l'état git de chaque racine. Un mode au-dessus
de tous les plafonds est grisé. Sur une question git, « Toujours dans cette
conversation » autorise cette opération (indexer, commit…) pour la suite de la
conversation : l'accord s'affiche dans la pilule et se retire depuis son menu.
Le mode et les accords sont gardés avec la conversation ; un agent suit ceux
de la conversation qui l'a lancé. Changer de mode vaut dès l'action suivante,
même pendant une réponse en cours.

**Commandes.** Si la configuration du proxy l'active, le modèle lance aussi
des commandes bash dans les racines (sous Windows, voir plus bas). Elles
tournent dans un bac à sable du système, quel que soit le mode : elles
n'écrivent que dans les racines et dans un dossier de travail propre à la
conversation (sous macOS, « Tout accepter » les laisse écrire ailleurs aussi,
sauf identifiants et dossier du proxy), ne lisent aucun identifiant, et n'ont
pas de réseau tant qu'il n'est pas ouvert (ci-dessous). Le mode les gouverne
comme les écritures : une question chacune en « Demander » et en « Fichiers
libres », sans question en « Bac à sable » et « Tout accepter » ; en « Lecture
seule », elles tournent sans question mais n'écrivent nulle part. La question montre
la commande en entier, son dossier, le bac à sable, des avertissements
indicatifs, et ce que « défaire » pourra remettre ensuite (le dépôt git du
dossier seulement). « Toujours dans cette conversation » y vaut pour cette
commande exacte dans ce dossier ; une autre commande redemande. Le lien
« élargir… » au bout de cette ligne montre la commande en mots : cliquer sur un
mot accorde toutes les commandes simples qui commencent ainsi, quels qu'en soient
les arguments (marquées « préfixe » dans la pilule) ; les premiers mots d'un
lanceur comme `uv run` ou `npx` sont grisés, puisqu'ils laisseraient passer
n'importe quel programme. Une commande composée (`;`, `|`, `&&`, `$`…) ne s'accorde
qu'exacte. La trace d'une
commande affiche son code de sortie (« signal N » si elle a été tuée, un code
hexadécimal « 0x… » pour une erreur du système sous Windows, « délai
dépassé » si elle a dépassé le temps permis), « bloqué » quand le bac à sable a
refusé quelque chose (sous macOS seulement, liste non exhaustive : un clic
montre des exemples), « dépôt défait » quand un dépôt git créé par la commande
a été retiré (seul l'outil git_init en crée un), et « lien retiré » quand un
lien posé dans une racine vers les dossiers de travail a été supprimé. Le menu
de la pilule dit quel bac à sable tourne et ce qu'il signale ; si la
configuration demande les commandes sans qu'elles puissent tourner (faute de
bac à sable ou de bash), il dit pourquoi.

**Commandes sous Windows.** Il n'y a pas de bac à sable : une commande lit
tout ce que tu peux lire, identifiants compris, et le réseau reste ouvert ;
seule l'écriture hors des racines (et du dossier de travail de la
conversation) est refusée. Chaque commande passe donc par une question, en
« Bac à sable » aussi ; « Lecture seule » n'en lance aucune, et « Tout
accepter » les lance sans question. La question le dit dans un encadré ambre.
Un accord « toujours » y est permis, mais il exécute ensuite sans question ce
que le modèle écrit dans le projet (un fichier de tests, un script) : la
question et la pilule le rappellent (« sans bac à sable »). L'interrupteur
réseau reste visible, ouvert et figé. Pour que l'écriture soit bornée, le
serveur marque les racines en intégrité basse : une modification durable des
dossiers, que le menu liste, retirée quand la racine sort de la configuration.

**Accès réseau des commandes.** Le menu de la pilule porte un interrupteur
« Internet et réseau local », coupé par défaut, pour cette conversation
seulement. L'ouvrir passe par une fenêtre de confirmation : les commandes
pourront alors télécharger, mais aussi envoyer ce qu'elles lisent à n'importe
quel serveur, sur la consigne d'une page ou d'un fichier lu par le modèle. Un
bandeau ambre reste au-dessus du champ tant qu'il est ouvert, avec « Couper »,
et la pilule porte un globe. « Tout accepter » ouvre le réseau de lui-même ;
« Lecture seule » le coupe ; une configuration du proxy qui interdit « Tout
accepter » l'interdit aussi. Sous Windows, il est toujours ouvert. Un accord « toujours » donné réseau ouvert porte
un globe dans la pilule et vaut aussi réseau coupé ; donné réseau coupé, la
même commande redemande quand le réseau est ouvert.

**Défaire une écriture de fichier.** La trace d'une écriture de fichier
(créer, modifier, déplacer, supprimer), d'un « git restore » ou d'une commande
lancée dans un dépôt git (hors « Lecture seule ») porte un lien « défaire ». Il demande confirmation sous la trace, puis remet l'état d'avant
cet appel : dans un dépôt git, tout l'arbre de travail du dépôt revient —
changements faits depuis par le modèle ou à la main compris, fichiers apparus
depuis supprimés (fichiers ignorés exceptés), index git inchangé ; hors dépôt,
les seuls fichiers de l'appel. Si un commit a suivi, la confirmation le dit :
il reste dans l'historique. Après coup, la trace affiche « défait » avec le
nombre de fichiers remis et supprimés, et « refaire » remet l'état d'avant ce
« défaire ». Ce bilan s'efface dès qu'un geste plus récent touche le même dépôt
dans la conversation (une autre restauration, ou une écriture du modèle) : le
lien redevient « défaire ». Le modèle est prévenu au message suivant. Pas de
« défaire » sur indexer ni sur commit (la restauration ne touche ni l'index ni
l'historique), ni pendant que le modèle répond, ni dans le fil d'un agent.

**Quand un serveur demande une autorisation.** Certains serveurs compagnons
donnent accès à des services qui exigent que tu t'identifies — un espace de
notes, un agenda, une messagerie. Tu n'as pas besoin d'attendre un échec pour
l'apprendre : dès la connexion au démarrage, une pastille apparaît en haut à
droite (« 1 serveur à autoriser ») et t'emmène, d'un clic, sur la liste des
serveurs compagnons.

Là, le serveur concerné reste marqué comme connecté — ses outils sont bien
disponibles — mais son état signale ce qui attend, et une ligne apparaît pour
chaque service à autoriser, avec son bouton **Autoriser**. Le bouton ouvre la
page d'autorisation dans un nouvel onglet ; en revenant sur MIAOU, l'état se
remet à jour tout seul.

Si l'appel a lieu avant que tu aies autorisé, il échoue proprement : la ligne
d'appel devient rouge dans la conversation et porte elle aussi un lien
**Autoriser**. Il en va de même quand le modèle tente de lire une skill servie
par ce serveur, et la fiche de la skill, si tu l'ouvres, propose le même bouton. Une fois l'accès accordé, il suffit de redemander la même chose
au modèle. Ce lien-là reste attaché à la conversation : tu peux fermer MIAOU, y
revenir plus tard et cliquer à ce moment-là.

Le modèle, lui, ne peut rien faire de cette étape : il n'a aucun moyen
d'autoriser un accès à ta place, et c'est délibéré. Il se contente de te
signaler que l'action attend ton feu vert, puis continue avec ce qu'il peut
faire sans.

Un détail de sûreté qui vaut d'être connu : quand c'est le serveur lui-même qui
fournit l'adresse complète, MIAOU ne l'affiche que si elle est sécurisée
(`https`) ou qu'elle pointe vers ta propre machine ; dans tout autre cas aucun
lien n'apparaît, la ligne reste rouge avec son message. Le bouton de la liste
des serveurs, lui, ne prend au serveur que la fin de l'adresse : le début est
celui que tu as toi-même saisi en configurant ce serveur.

**Quand un serveur attend un mot de passe.** Un serveur compagnon peut être
configuré pour ne garder aucun mot de passe sur disque : c'est toi qui le
saisis dans MIAOU, le proxy le garde en mémoire seulement, le temps de sa
session. Tant qu'il manque, la pastille en haut à droite l'annonce
(« 1 mot de passe requis ») et une notification te propose directement le
champ de saisie ; la carte du serveur porte le même champ, la liste des
services qui attendent ce mot de passe et l'état de chacun.

La saisie n'est possible que dans MIAOU ouvert depuis le proxy lui-même,
sous `/app/`, avec une carte qui vise la même adresse que la barre
d'adresse (`127.0.0.1` et `localhost` comptent comme deux adresses
distinctes). Ouvert autrement, la carte du serveur indique l'adresse à
ouvrir.

Après l'envoi : un mot de passe accepté fait disparaître la notification de
saisie, une courte notification confirme qu'il est accepté et quels services
sont prêts (en avertissement si un autre service n'a pas pu le vérifier, avec
son état), et les outils des services prêts deviennent utilisables ; un mot de passe refusé est dit
« incorrect », le champ est vidé pour une nouvelle saisie, et cette même
valeur ne sera plus jamais essayée (de quoi éviter de verrouiller ton
compte) ; si la vérification n'a pas pu avoir lieu (service injoignable,
par exemple), la cause est affichée et il n'y a rien à ressaisir.

MIAOU garde le mot de passe accepté pour la durée de l'onglet seulement, et
le renvoie tout seul quand le proxy redémarre (mise à jour, relance) :
d'ordinaire on ne le tape qu'une fois par session. Une notification annonce
ce renvoi, puis confirme qu'il a été accepté ; l'indicateur « mot de passe
requis » n'apparaît que si le renvoi échoue — s'il est refusé, la
notification le dit (mot de passe renvoyé, mais refusé) et invite à le
saisir de nouveau. Il n'est jamais écrit
dans tes données, jamais transmis au modèle, jamais montré dans une
conversation ni un export. Si ton navigateur propose de l'enregistrer, c'est
ton choix. Le bouton **Oublier** de la carte le fait oublier au proxy et à
tous les onglets de MIAOU ; il faudra alors le saisir de nouveau.

Si le modèle appelle un outil de ce service avant que le mot de passe soit
saisi, l'appel échoue proprement : la ligne d'appel devient rouge et porte un
bouton **Saisir le mot de passe**, qui ouvre la carte du serveur. Une fois le
mot de passe accepté, il suffit de redemander la même chose. Le modèle sait
qu'il ne peut pas le saisir à ta place et qu'il ne doit pas te le demander
dans la conversation : ne le tape jamais dans un message. Si MIAOU a déjà le
mot de passe en main (le proxy a seulement redémarré), il le renvoie et
relance l'appel de lui-même : seules les notifications du renvoi le signalent.
Il en va de même quand le modèle tente de lire une skill servie par ce service.

Tant qu'un service attend son mot de passe, le serveur ne présente pas ses
skills. Une skill que tu avais approuvée reste dans la liste de la carte et y
indique qu'elle attend le mot de passe de son service, avec un
bouton **Saisir le mot de passe** qui mène au champ juste au-dessus. Une fois
le mot de passe accepté, elle redevient disponible avec son approbation.

**Quand un serveur donne des consignes d'usage.** Un serveur compagnon peut
publier, en se connectant, une consigne qui vaut pour l'ensemble de ses outils —
par exemple « lis telle documentation avant d'utiliser ces outils », ou « signale
que ce résultat n'est pas contractuel ». MIAOU la transmet au modèle en la
rattachant au serveur d'origine, de sorte qu'elle s'applique aux outils de ce
serveur-là et à aucun autre. Tu n'as rien à configurer : c'est le serveur qui la
fournit, et la plupart n'en publient aucune. Si le comportement du modèle change
après avoir branché un serveur, c'est peut-être de là que cela vient. Tu peux
lire la consigne elle-même dans « Voir les outils exposés » : elle s'affiche en
tête de la section du serveur qui la publie, avant ses outils. Ce qu'elle coûte
en contexte se lit, lui, dans le compteur de contexte (sujet `contexte`).

**Quand un serveur fournit des skills.** Un serveur compagnon peut aussi servir
ses propres **skills** — des modes d'emploi pour ses outils — et en exiger la
lecture avant qu'on appelle ses outils. Le modèle les lit lui-même, en
indiquant le serveur et l'adresse complète de la skill (`skill://…`), que les
consignes du serveur lui donnent ; leur seul nom ne suffit pas, et un nom
identique à celui d'une de tes skills désigne toujours la tienne. Une fois
approuvées, elles lui sont présentées à chaque échange avec leur nom et leur
description, comme tes skills à déclenchement automatique : il peut ainsi en
lire une de lui-même quand ta demande touche son sujet.

Aucune de ces skills n'est lue sans ton accord. Dans la liste des serveurs
compagnons, la carte du serveur affiche une ligne par skill qu'il fournit, avec
son état (approuvée, à approuver, modifiée depuis ton approbation…) et trois
boutons : **Lire** pour en consulter le contenu avant de décider, **Approuver**
et **Désapprouver**. Une notification te le signale au démarrage quand une skill
attend ton approbation. Tant qu'elle n'est pas approuvée, le modèle ne peut ni
la lire ni appeler les outils qui l'exigent : il te dit quelle skill approuver
et où, et une notification t'emmène sur la bonne carte. Une fois
approuvée, redemande simplement la même chose.

Ton approbation porte sur le contenu exact que tu as approuvé : si le serveur
modifie la skill, elle repasse « modifiée depuis ton approbation » et il faut
l'approuver à nouveau. Elle survit en revanche à une absence passagère du
serveur, et suit la carte si tu la renommes ; elle disparaît si tu supprimes la
carte. Certaines skills ont un contenu variable, qui ne peut pas être figé :
leur approbation ne vaut que jusqu'au rechargement de la page. Ce que le modèle
lit d'une skill de serveur est toujours présenté comme venant de ce serveur,
jamais comme une de tes skills, et la trace de lecture dans la conversation
porte le nom du serveur.

**Quand un serveur peut se mettre à jour.** Le proxy de **miaou-mcp-servers**
peut, si sa configuration le permet, vérifier lui-même s'il existe une version
plus récente de son dépôt et l'installer à la demande. MIAOU le vérifie au
démarrage, toutes les cinq minutes tant que la fenêtre est visible, et quand tu
y reviens. Une mise à jour disponible s'annonce par une notification qui dit ce
qu'elle apporte : une nouvelle version de MIAOU, une mise à jour des serveurs
MCP, ou les deux. Fermée, elle ne revient que pour une version plus récente
encore.

L'état détaillé est sur la carte du proxy, dans Réglages › Serveurs MCP (la page
Application y renvoie) : ce que la mise à jour apporte, les titres des modifications, un bouton
**Mettre à jour** et un bouton **Vérifier maintenant**. Quand la mise à jour ne
peut pas se faire d'ici, la raison y est écrite en clair : fichiers modifiés à
la main dans le dossier du proxy, proxy démarré sans son script de relance
(`scripts/supervise.sh`), dépôt injoignable, authentification à refaire… Elle
se fait alors à la main, dans le dossier du proxy.

Une mise à jour des serveurs redémarre le proxy : ses outils disparaissent
quelques secondes, puis reviennent seuls. MIAOU attend son retour et le
confirme, sans afficher entre-temps la pastille « serveur injoignable » ;
s'il ne revient pas, une notification le dit, avec la cause probable, et la
pastille apparaît alors. Le proxy refuse de redémarrer tant qu'un de ses outils est en train
de travailler, et MIAOU attend qu'une réponse en cours soit terminée. Si la
mise à jour apporte une nouvelle version de MIAOU et que c'est ce proxy qui le
sert, MIAOU se recharge ensuite tout seul, sauf si un rechargement perdrait
quelque chose (sujet `installation`). Ouvert depuis un fichier ou servi par
autre chose, MIAOU ne se recharge pas : seule la mise à jour des serveurs
compte.

**Quand la configuration du proxy change.** Le proxy de **miaou-mcp-servers**
lit sa configuration (`config.jsonc` et les fichiers qui l'accompagnent) une
seule fois, à son démarrage. Si tu la modifies ensuite, MIAOU le remarque :
au démarrage, toutes les cinq minutes, et surtout quand tu reviens dans la
fenêtre après l'avoir éditée. Une notification annonce « Configuration du
proxy MCP modifiée », avec un bouton **Redémarrer** ; fermée, elle ne revient
que pour une autre modification. Une configuration qui ne permettrait pas au
proxy de redémarrer (fichier mal formé, valeur refusée) s'annonce en erreur,
avec la cause : le proxy refuse alors de redémarrer, de quoi ne pas le perdre
sur une faute de frappe. Changer un simple commentaire ne compte pas.
Un proxy peut aussi renoncer à ce suivi (option `lifecycle` à `false` dans sa
configuration, typiquement quand il tourne en conteneur) : MIAOU n'en dit
alors rien, ni notification, ni ligne dans les réglages, ni bouton
**Redémarrer**.

La carte du proxy (Réglages › Serveurs MCP) dit aussi si sa configuration est
inchangée depuis son démarrage, ce qui a changé (les serveurs ou réglages
concernés, jamais leurs valeurs) ou pourquoi elle est invalide, avec un bouton
**Redémarrer** et un bouton **Vérifier maintenant**. Le glyphe de
rafraîchissement de la carte est un autre geste : il relit la liste des outils,
redémarrer relit aussi la configuration du proxy. Le redémarrage reste possible
sans aucune modification, par exemple pour débloquer un service qui ne répond
plus. Il n'est proposé que si le proxy a été lancé par son script de relance
(`scripts/supervise.sh`) ; sinon, c'est à faire à la main, et la ligne le dit.

Avant de redémarrer, MIAOU prévient quand la modification touche l'adresse du
proxy (`port`, `host`), son authentification (`auth`), ou le dossier de MIAOU
qu'il sert alors que c'est lui qui sert cette page : après le redémarrage, la
carte du serveur pourrait viser une adresse ou un jeton qui ne marchent plus,
et il faudrait la modifier. L'avertissement peut être de trop (une option du
lancement peut rendre le changement sans effet) ; un second clic confirme. Si
des outils du proxy sont en train de travailler, chez toi ou chez un autre
client, MIAOU indique combien d'appels seraient coupés et demande
confirmation ; une réponse en cours dans MIAOU doit, elle, être terminée ou
arrêtée d'abord. Comme pour une mise à jour, les outils disparaissent quelques
secondes, MIAOU attend le retour du proxy et le confirme, et les mots de passe
déjà saisis sont renvoyés tout seuls.

Pour l'accès au web, le projet compagnon **miaou-mcp-servers** fournit des
serveurs prêts à l'emploi (téléchargement et recherche de pages web) : c'est la
façon recommandée d'ajouter cette capacité à MIAOU. Il fournit aussi un serveur
d'extraction documentaire, qui n'est plus la voie normale d'ouverture d'un
document mais reste le recours hors connexion. Il est open source :
https://github.com/dJeyL/miaou-mcp-servers

## exports — exports et sauvegardes

Tu peux sortir tes conversations de MIAOU de plusieurs manières :

- **Une réponse seule** en Markdown : au survol d'un message du modèle, un
  bouton la télécharge en `.md`.
- **La conversation entière en page HTML autonome** : l'icône de téléchargement
  à droite du titre, en haut. Le fichier obtenu est un instantané complet —
  coloration figée, diagrammes inclus en image — lisible dans n'importe quel
  navigateur sans MIAOU ni connexion. Idéal pour archiver ou partager par mail.
  Les images y sont embarquées et restent cliquables — celles qui apparaissent
  dans le fil, donc pas les pages de PDF rendues pour le modèle
  (cf. `documents`).
- **La conversation entière en Markdown** : la même icône, cliquée en gardant
  **Shift** enfoncé. L'export inclut la trace des outils utilisés à chaque tour.
  Dans un export, les paramètres et résultats de ces appels sont **abrégés** :
  ils sont là pour situer ce qui s'est passé, pas pour rejouer l'appel. Pour le
  détail complet, la loupe de chaque trace ouvre l'inspecteur d'appel dans
  l'application (sujet `traces-outils`).
  Sans clavier, l'entrée `Exporter la conversation (Markdown)` de la palette de
  commandes fait la même chose.

Les pages HTML produites embarquent **les deux thèmes** (clair et sombre) et
toutes les palettes de couleurs. Un en-tête en haut de la page porte trois
commandes de lecture : des boutons **– / +** qui élargissent ou resserrent la
colonne, sur les mêmes crans que dans l'application ; une pastille ronde de la
couleur active, qui fait passer à la palette suivante ; et un bouton qui bascule
entre clair et sombre. La page s'ouvre sur la largeur, la palette et le thème
actifs au moment de l'export, mais le lecteur n'y est pas tenu. Ces trois
commandes fonctionnent **sans JavaScript**, dans **tout** export : elles
marchent donc partout, y compris dans les visionneuses de pièces jointes qui
n'exécutent aucun script (l'aperçu de fichier d'iOS, par exemple). Les boutons
– / + disparaissent sur un petit écran, où la colonne occupe déjà toute la
largeur. L'en-tête reste en haut de la page pendant la lecture, et se fait plus
discret dès qu'on fait défiler. Les diagrammes suivent la bascule clair/sombre,
mais gardent la palette qu'ils avaient à l'export.

Le réglage **« Export HTML interactif »** (Réglages › Données),
activé par défaut, ajoute à la page un petit script qui apporte deux choses, et
seulement celles-là : des boutons copier/télécharger sur les blocs de code, et
la **mémorisation** du thème, de la palette et de la largeur choisis à la
lecture, retenus d'une ouverture à l'autre et pour tous tes exports, y compris
ceux que tu produiras plus tard. Il ne conditionne pas les commandes de lecture
elles-mêmes : décoché, elles restent présentes et fonctionnelles, seul le choix
n'est plus retenu.

Ces exports sont à sens unique : ce sont des fichiers de lecture, il n'existe
aucune fonction pour réimporter un `.md` ou un `.html` exporté dans MIAOU (ni
pour le remettre dans un Espace — voir le sujet `espaces` pour déplacer une
conversation existante entre Espaces).

**Convertir un fichier Markdown quelconque.** Indépendamment des conversations,
MIAOU sait transformer n'importe quel fichier `.md` en page HTML au même format.
C'est dans Réglages › Données : tu choisis un fichier
ou tu le déposes sur la zone prévue, et le `.html` correspondant se télécharge
(même nom, extension changée). Si le document commence par un titre de niveau 1,
celui-ci sert d'en-tête à la page ; sinon la page n'a pas d'en-tête. La date de
production, elle, figure toujours en pied de page, comme dans les exports de
conversation. Cette conversion est purement locale : le modèle n'est pas
sollicité et rien n'est envoyé nulle part.

Côté blocs de code, chaque bloc a ses propres boutons pour **copier** ou
**télécharger** son contenu (avec la bonne extension selon le langage), et les
diagrammes peuvent être exportés en image SVG ou PNG. Sur un bloc **Markdown**,
un bouton supplémentaire le convertit directement en page HTML — même résultat
que la conversion de fichier ci-dessus, sans passer par un `.md` intermédiaire.

Un bloc de **diff** (langage `diff` ou `patch`) s'affiche comme une revue de
code : lignes ajoutées en vert, supprimées en rouge, un en-tête par fichier à la
place des lignes techniques (`diff --git`, `index`, `---`/`+++`), et les numéros
de ligne de l'ancienne et de la nouvelle version quand les repères `@@` du diff
sont cohérents. S'ils ne le sont pas (diff écrit à la main ou recopié avec des
erreurs), les numéros sont omis plutôt qu'affichés faux. Copier ou télécharger
le bloc donne le diff brut, en-têtes compris, applicable tel quel ; le fichier
téléchargé porte l'extension `.diff` (ou `.patch`). Ce rendu ne dépend pas du
réglage de coloration syntaxique, et il est repris dans l'export HTML. Dans le
détail d'un appel d'outil (la loupe), le résultat d'un `git_diff` du serveur de
fichiers locaux et le diff d'une écriture de fichier s'affichent de la même
façon.

## contexte — contexte envoyé au modèle

À chaque message que tu envoies, MIAOU ne transmet pas que ton texte : il y
ajoute automatiquement un **contexte** pour que le modèle réponde en
connaissance de cause. Ce contexte comprend, selon le cas, tes instructions
système, la définition des outils disponibles (y compris ceux des serveurs
compagnons), les consignes d'usage publiées par ces serveurs (sujet `mcp`), tes
souvenirs actifs (sujet `memoire`), les résumés des conversations passées jugés
pertinents, la date du jour et une présentation de l'Espace actif — ses
instructions, et ce que le modèle sait de sa bibliothèque de fichiers (sujet
`espaces`). Tout cela part vers l'API **à chaque tour**, en plus de ton message
— donc oui, cela consomme des tokens en entrée, au-delà de ce que tu as tapé
toi-même.

Deux idées à ne pas confondre :

- **Le compteur « N tok »** (dans le composer) mesure ce qui part réellement.
  Clique-le pour voir la ventilation part par part. Le signe « ≈ » marque une
  estimation de MIAOU ; sans lui, le total est celui que le serveur a compté au
  dernier envoi. Ce total est gardé quand tu quittes la conversation et y
  reviens, tant que rien de ce qui part n'a changé entre-temps (outils,
  souvenirs, modèle…) ; sinon le compteur repasse à une estimation jusqu'au
  prochain message.
- **La taille de fenêtre de contexte** n'est **pas** un levier de réduction.
  MIAOU la connaît modèle par modèle. Il la lit sur le serveur quand celui-ci
  l'expose, et sinon il prend celle que tu as saisie pour ce modèle dans le
  tableau des modèles de la fiche du serveur (Réglages › Modèles, chevron de sa
  ligne). Une fenêtre mesurée sur le serveur passe avant une valeur saisie, et
  une valeur saisie passe avant un maximum que le serveur se contente de
  déclarer. Avec Ollama, la fenêtre réellement servie ne se mesure qu'une fois
  le modèle chargé : MIAOU la relit après le premier appel au modèle, et
  affiche d'ici là la dernière mesure connue ou le maximum du modèle.
  L'inspecteur de contexte affiche la valeur retenue et d'où elle vient. C'est
  le dénominateur qui sert à calculer un taux de remplissage (« combien sur le
  maximum du modèle »). Changer la valeur saisie ne change rien à ce qui est
  envoyé : c'est une jauge, pas un robinet. Elle décide en revanche de deux
  repères calculés sur ce taux : le moment où le compteur signale qu'on
  approche de la limite, et celui où la compaction est conseillée.

Les **vrais leviers** pour alléger ce qui part à chaque tour :

- **Évacuer les résultats d'outils** : remplace les résultats volumineux déjà
  obtenus par des références que le modèle peut rouvrir. Le geste le plus léger
  — aucun appel au modèle, et rien ne cesse d'être transmis (sujet `compaction`).
- **Compacter le contexte** : remplace le début de la conversation par un résumé
  que le modèle rédige lui-même. C'est le levier le plus direct sur une
  conversation devenue longue (sujet `compaction`).
- **Résumés** : leur injection a un mode réglable (automatique, sur proposition,
  ou jamais). En mode « jamais », aucun résumé n'est ajouté au contexte.
- **Souvenirs** : les souvenirs actifs sont réinjectés à chaque message ; en
  supprimer ou en mettre en veille réduit d'autant le contexte. La mémoire
  automatique (sujet `memoire`) travaille dans un appel à part, qui n'alourdit
  pas la conversation.
- **Liste des fichiers de l'Espace** : par défaut, le modèle apprend seulement
  combien de fichiers contient la bibliothèque, et en demande la liste quand il
  en a besoin. Le réglage « Envoyer la liste des fichiers » (Réglages › Outils)
  renvoie au comportement inverse : la liste complète, avec les descriptions,
  est envoyée d'emblée. Utile si tu veux que le modèle ait toujours tes
  fichiers en tête ; coûteux dès que la bibliothèque grossit. Les deux formes
  occupent la même place dans le contexte — la partie stable décrite plus bas
  —, donc l'une remplace l'autre et le surcoût est celui d'un bloc plus gros,
  pas d'un envoi répété.
- **Pièces jointes** : une image ne part en pleine résolution qu'au tour où tu la
  joins, puis MIAOU la réduit à une trace légère (voir pièces jointes) — c'est
  déjà une optimisation intégrée.
- **Serveurs compagnons** : chaque serveur branché ajoute la définition de ses
  outils au contexte, et éventuellement ses consignes d'usage (sujet `mcp`). En
  débrancher un, ou le décocher pour la seule conversation en cours avec la
  pilule « n MCP » du composer, allège la liste d'outils envoyée.
- **Filtre du contexte (mode avancé)** : la commande « Filtrer les sections du
  contexte (avancé) » de la palette de commandes, seul endroit où l'activer,
  ajoute des cases à cocher dans l'inspecteur de contexte. Décocher une ligne
  retire cette section de ce qui part au modèle : consignes de MIAOU,
  définitions d'outils, souvenirs, résumés, bloc de l'Espace… L'historique de la
  conversation, ton dernier message et ses images ne se retirent pas. Le choix
  ne vaut que pour la conversation en cours, et un entonnoir sur le compteur le
  rappelle. C'est à tes risques et périls : sans ces textes, le modèle peut mal
  se servir de ses outils ou ignorer des consignes. Relancer la commande éteint
  le mode : tout repart, et la sélection revient si tu le rallumes.

Note sur le **cache KV** : MIAOU est conçu pour que la partie stable du contexte
reste **identique octet pour octet** d'un tour à l'autre, et place en préfixe
éphémère du dernier message le seul contenu qui change vraiment à chaque envoi.
Côté stable : tes instructions système, les définitions d'outils, les consignes
des serveurs compagnons, les souvenirs de portée générale, la liste des skills à
déclenchement automatique et des skills de serveur approuvées, et un bloc unique décrivant l'Espace actif (sa
description, ce qu'il dit de sa bibliothèque — le nombre de fichiers, ou leur
liste si tu as activé le réglage ci-dessus —, les souvenirs qui lui sont
rattachés). Côté éphémère : la date et l'heure, et les résumés injectés.
Les souvenirs y sont ceux du début de la conversation. Une écriture que tu as
demandée ou faite dans l'écran les met à jour ; une écriture sans demande de ta
part attend une nouvelle conversation, une compaction ou un rechargement de la
page, pour ne pas faire recalculer toute la partie stable. L'inspecteur de
contexte le dit au survol des lignes concernées quand il y a un écart.
Un backend qui gère un cache KV par préfixe (Ollama, par exemple) peut ainsi
réutiliser le calcul de la partie stable au lieu de tout recalculer à chaque
tour.

Les serveurs ne rangent pas tous ce contexte dans le même ordre : certains
placent la définition des outils **avant** tes instructions, d'autres **après**.
Ça ne change rien à ce qui est envoyé, mais ça change ce qu'un geste invalide —
quand les outils viennent après, modifier tes instructions ou changer d'Espace
fait aussi recalculer leur définition, qui est souvent la part la plus lourde.
Le réglage « Ordre affiché dans l'inspecteur », sur la carte de chaque serveur
API, dit lequel des deux cas s'applique : il n'agit que sur l'affichage de
l'inspecteur de contexte, pour que la ventilation reflète la réalité de ton
serveur.

Certains gestes cassent volontairement ce préfixe stable, parce que le contexte
change réellement : changer d'Espace actif, modifier tes instructions système,
demander ou modifier un souvenir,
brancher, débrancher, cocher ou décocher un serveur compagnon, retirer ou
rétablir une section avec le filtre du contexte, activer une skill ou approuver
celle d'un serveur, déposer un
fichier dans la bibliothèque. C'est attendu, et sans conséquence durable — le
préfixe se re-stabilise dès le tour suivant.

## compaction — compacter et alléger une conversation longue

Quand une conversation s'allonge, le modèle commence à perdre le fil bien avant
que la fenêtre de contexte ne soit pleine : les informations du milieu de la
conversation sont les moins bien exploitées, et la qualité décline à mesure que
l'ensemble grossit. **Compacter** répond à ça.

Deux façons de le déclencher, pour le même geste : le bouton de l'inspecteur de
contexte (clique le compteur « ≈ N tok », puis « Compacter le contexte »), ou la
commande **`/compact`** envoyée seule dans le composer (cf. `skills`). MIAOU
demande alors au modèle de la conversation de
rédiger un résumé structuré de ce qui s'est passé — l'intention, les décisions
prises et leurs motifs, les fichiers et ressources en jeu, ce qui a échoué, ce
qui reste à faire. Ce résumé remplace le début de la conversation dans ce qui
part au modèle.

**Rien n'est supprimé.** Les messages restent affichés dans le fil et tu peux
continuer à les relire : ce qui change est seulement ce que le modèle reçoit.
Une ligne dans la conversation marque l'endroit de la coupure, indique ce que
l'opération a fait gagner, et le résumé s'y consulte en le dépliant.

**Revenir en arrière annule la compaction.** Relancer la dernière réponse, ou
modifier un message situé avant la coupure, retire cette coupure et son résumé :
le modèle reçoit de nouveau l'historique qu'elle écartait (toute la
conversation, ou depuis la compaction précédente s'il y en a une). Dans ce cas,
le bouton concerné demande un second clic pour confirmer (il se colore le temps
de la confirmation), puis un bandeau « Compaction annulée » le rappelle. Tu peux
recompacter ensuite si besoin, ou revenir à la version d'avant (sujet
`interface`, « Versions d'un message ») : la coupure revient avec elle. En revanche, une réponse restée incomplète avant
la coupure ne peut plus être continuée : elle n'est plus transmise au modèle,
demande-lui la suite par un nouveau message.

**Alléger sans rien couper : évacuer les résultats d'outils.** Le même onglet
propose, au-dessus de la compaction, un second geste plus léger. Quand un outil
a renvoyé un résultat volumineux (le contenu d'un gros fichier, une longue
réponse d'API), ce résultat pèse dans le contexte à chaque tour alors qu'il a
souvent déjà servi. L'évacuer le remplace par une référence que le modèle peut
rouvrir à la demande — aucun appel au modèle, aucun résumé, rien qui cesse
d'être transmis. Le bouton est grisé s'il n'y a rien d'assez volumineux, et il
annonce ensuite combien de résultats ont été évacués et ce que ça a libéré. Les
deux gestes sont indépendants : tu peux évacuer sans compacter, et l'inverse.

MIAOU **propose** la compaction quand le contexte atteint la moitié de la fenêtre
(un petit symbole apparaît alors sur le compteur), mais ne la déclenche jamais
tout seul : c'est toujours ta décision. Tu peux compacter plus tôt si tu vois le
modèle dériver, et recommencer plus tard : la nouvelle compaction reprend le
résumé précédent dans le sien, donc rien de ce qu'il consignait n'est perdu.

Sur une conversation encore trop courte, le bouton est grisé et l'onglet
explique pourquoi : il n'y a pas encore assez d'historique pour qu'un résumé
apporte quoi que ce soit.

Ces gestes sont refusés, avec le motif affiché, tant que la conversation est
occupée : une réponse en cours de génération, une compaction déjà en cours, un
autre onglet qui la modifie, ou un agent lancé depuis elle qui travaille encore
(son compte rendu doit revenir dans le fil tel qu'il l'a quitté). Attends la
fin, puis recommence. Le bouton reste alors cliquable — c'est une attente qui va
se lever, pas une impossibilité. Seule exception : la conversation d'un agent
qui a terminé son travail est définitivement en lecture seule, et les boutons y
sont grisés.

**Pendant une compaction ou une évacuation, la conversation est en lecture
seule** — dans cet onglet comme dans les autres où elle serait ouverte. Le temps
que le geste se fasse (quelques secondes pour écrire un résumé, moins pour
évacuer), tu ne peux ni envoyer, ni modifier un
message, ni relancer une réponse : l'historique est en train d'être réécrit, et
deux écritures en même temps se marcheraient dessus. Tout redevient normal dès
que c'est fini.

Tu n'as pas à rester sur la conversation pour autant : **le geste va au bout
même si tu pars ailleurs**, et tu en retrouveras le résultat à ton retour.
Pendant ce temps, une pastille en haut de la fenêtre indique ce qui est en cours
et sur quelle conversation — clique-la pour y revenir.

## consommation — statistiques de consommation de tokens

MIAOU tient le compte de ce que tu consommes auprès de tes serveurs de modèles :
à chaque appel, il additionne les **tokens** que le serveur déclare avoir lus
(l'**entrée**, dont la part servie depuis son **cache**) et produits (la
**sortie**), ainsi que le nombre de **requêtes**. Pratique pour se faire une
idée de son usage, ou pour surveiller un quota chez un fournisseur externe.

Tout appel au modèle compte, pas seulement tes messages : les réponses, bien
sûr, mais aussi chaque tour d'outils (chaque fois que le modèle appelle des
outils puis reprend la main, c'est une requête de plus), le travail des agents, et les appels que MIAOU fait de
lui-même — titrage, résumés, mémoire automatique, descriptions de fichiers, étapes
d'outils, astuces de l'accueil.

Pour les consulter : **Réglages › Consommation**, la
palette de commandes (touche `U`), ou le petit graphique en barres sur la fiche
d'un serveur (Réglages › Modèles), qui les ouvre
directement sur ce serveur — et le même, sur chaque ligne du tableau des
modèles de la fiche, directement sur ce modèle de ce serveur. Tu peux y choisir un serveur ou tous, un modèle ou
tous, et une période. Les périodes sont glissantes (la dernière semaine, le
dernier mois, etc., jusqu'à aujourd'hui), et seules celles qui montrent
quelque chose de plus que la précédente sont proposées. Le tableau donne une
ligne par modèle et le total. Un modèle de même nom servi par plusieurs
serveurs a une ligne par serveur, avec le nom du serveur à côté de celui du
modèle : choisir ce modèle dans le filtre, tous serveurs confondus, compare
donc sa consommation d'un serveur à l'autre. Les grands nombres sont abrégés
(« 12,3 k », « 1,23 M ») ; le survol d'une cellule donne la valeur exacte.

Au-dessus du tableau, un **graphe** montre la même période dans le temps : une
barre par jour (semaine, mois), par semaine (3 mois) ou par mois (6 mois, un
an), comptées à rebours depuis aujourd'hui. Il superpose, sur le même axe du
temps, l'**entrée** — découpée en part hors cache, part servie par le cache,
et part dont le serveur n'a pas dit ce qui venait du cache —, la **sortie** et
les **requêtes**, non mesurées comprises. Des filets verticaux marquent les
lundis et les débuts de mois (seulement les mois sur les longues périodes).
Survoler une barre donne ses chiffres ; les valeurs de la période restent
dans le tableau.

Quelques lectures utiles :

- **« n/d » dans la colonne du cache** : aucun appel de la sélection n'a
  renvoyé ce détail — tous les serveurs ne le déclarent pas. Une **astérisque**
  signale qu'une partie seulement des appels l'a renvoyé : le chiffre est alors
  un minimum (le survol le précise).
- **Appels non mesurés** : des requêtes comptées sans chiffres de tokens, parce
  qu'elles ont été interrompues avant la fin (bouton Stop, coupure) ou que le
  serveur ne les renvoie pas. Leurs tokens manquent aux totaux, d'où cette
  colonne à part plutôt qu'un sous-comptage silencieux.
- Un serveur **supprimé** reste consultable sous son dernier nom, avec la
  mention « supprimé ».

Les chiffres viennent des serveurs, pas d'une estimation de MIAOU : ce sont
ceux qui comptent pour un quota. Ils sont gardés dans ce navigateur, font
partie de la sauvegarde complète (sujet `donnees`), et se mettent à jour
d'eux-mêmes tant que l'écran est ouvert, à chaque nouvel appel, y compris
depuis un autre onglet. Pour savoir ce qu'un message envoie au modèle et
comment l'alléger, voir plutôt le sujet `contexte`.

## interface — repères à l'écran

Quelques repères pour te déplacer dans MIAOU :

- **Barre latérale** : l'Espace actif en haut (le changer, ou ouvrir sa page :
  sujet `espaces`), puis tes conversations rangées par période, avec la
  recherche. Elle est redimensionnable.
- **Réglages** (roue dentée en haut à droite) : une seule fenêtre, une page par
  sujet dans la colonne de gauche, et un champ de **recherche** qui retrouve un
  réglage par ses mots. Tout s'applique aussitôt ; seuls le prompt utilisateur et
  les fiches (serveurs, skills, souvenirs) ont un bouton « Enregistrer ».
- **Volet** (à droite du fil) : des onglets pour regarder quelque chose sans
  quitter la conversation, le **contexte** (compteur sous la zone de saisie), les
  **fichiers** de l'Espace (glyphe de fichier en haut à droite), l'**aparté**
  (commande `/btw`, sujet `multitache`) et le détail d'un
  **appel** d'outil (loupe de sa trace). Il se place à côté du fil, que tu
  continues de lire et d'alimenter ; son bord gauche se tire pour l'élargir. Le
  même bouton le referme, ou Échap. Dans une fenêtre étroite il passe par-dessus
  le fil, et sur un téléphone il prend tout l'écran.
- **Composer** : ta zone de saisie, en bas du fil. Dans une conversation vierge,
  elle est au milieu de l'accueil, ou sous le nom de l'Espace sur sa page ; elle
  descend dès ton premier message. Le bouton d'envoi devient un
  **stop** pendant que le modèle répond — le texte déjà reçu est conservé. Ce
  stop ne concerne que la conversation **affichée** : si d'autres conversations
  travaillent en arrière-plan, elles continuent. Si le modèle est en plein
  appel d'outil au moment du clic, l'arrêt est pris en compte tout de suite
  mais se concrétise à la fin de cet appel (pas de coupure en plein milieu) —
  le bouton se fige le temps d'y arriver, pour t'éviter de recliquer pour rien.
  À côté, le trombone pour joindre des fichiers. Pendant qu'il travaille, la
  zone de saisie te dit **où il en est** : qu'il travaille, qu'il réfléchit
  intensément, qu'il répond, ou qu'il utilise des outils — et rappelle à chaque
  fois qu'Entrée ajoute à la file (sujet `multitache`) plutôt que
  d'interrompre. Taper `/` y ouvre une liste : tes skills (sujet `skills`) et
  les commandes de MIAOU, ces dernières repérables à leur étiquette
  « commande ».
- **Durée et débit d'une réponse** : survole une réponse, et le temps qu'elle a
  pris et la vitesse de génération (« 12 s · 48 tok/s ») s'affichent en
  petit dessous. Survole cette ligne pour le détail : part du modèle et part des
  outils, délai avant le premier token, tokens générés, nombre d'appels au
  modèle, et coût si le serveur
  le fournit (OpenRouter le fait). Ces mesures restent avec la conversation. Un
  serveur qui ne rapporte pas sa consommation ne laisse que la durée ; les
  réponses d'avant cette fonction n'ont rien.
- **Qui a écrit quoi** : à côté d'un résumé, de la description d'un fichier, d'un souvenir
  ou d'un résumé de compaction, MIAOU indique le modèle qui l'a rédigé ; le survol
  ajoute le serveur. Pour le titre d'une conversation, c'est dans l'infobulle du bouton
  « Régénérer le titre ». Rien ne s'affiche pour un texte que tu as écrit ou modifié
  toi-même, ni pour ceux d'avant cette fonction.
- **Où on en était** : quand tu rouvres une conversation dont le dernier message a
  plus d'un jour, une ligne sous ce message rappelle ce qui est acquis et ce qui
  reste à faire ou à décider. Clique dessus pour lire le résumé complet. Elle disparaît
  dès que tu envoies un message. La phrase vient du résumé automatique de la conversation
  (sujet `historique`) : pas de rappel si ce résumé est supprimé, s'il date
  d'avant cette fonction, ou s'il n'est pas encore à jour. Régénérer le résumé, dans
  l'onglet Résumés de la page de l'Espace, le fait apparaître sur une ancienne conversation.
- **Prochain message suggéré** : éteint au départ, à activer dans Réglages ›
  Conversation (« Suggérer le prochain message »). Après chaque réponse, MIAOU
  demande au modèle de la conversation ce que tu pourrais écrire ensuite, et
  l'affiche en italique grisé dans la zone de saisie vide. **Tabulation** le
  reprend, à corriger ou à envoyer ; taper autre chose le fait disparaître, vider
  la zone le ramène. Rien ne part sans Entrée. La suggestion reste avec la
  conversation : y revenir ne la redemande pas. Il n'y en a pas quand le modèle
  attend de toi une information que toi seul connais, ni quand l'échange est
  fini. C'est une requête de plus par réponse. Sans clavier, la suggestion
  se lit mais ne se reprend pas.
- **Commenter une réponse** : sélectionne un passage d'une réponse, puis clique sur
  « Commenter ». Le passage se place au-dessus de la zone de saisie, avec un champ pour ton
  commentaire (facultatif). Recommence pour d'autres passages, dans la même
  réponse ou une autre de la conversation : tout part avec ton prochain message,
  que tu peux laisser vide si un passage est commenté. La croix retire un passage.
  Tu peux préparer tes commentaires pendant que le modèle répond, mais ils
  partent une fois la réponse terminée. Un passage très long
  est raccourci en son milieu. Les passages en attente disparaissent au
  rechargement de la page ; une fois envoyés, ils restent dans la conversation et dans
  ses exports. Seul le texte d'une réponse se commente : ni tes messages, ni les
  traces d'outils, ni le volet.
- **Largeur de lecture** : sous le composer, à droite, deux petits boutons
  « – » et « + » élargissent ou resserrent la zone centrale (le fil et le
  composer ensemble). La largeur d'origine est la plus étroite : le « – » est
  éteint tant que tu n'as pas élargi. Ton choix est conservé d'une session à
  l'autre et s'applique à tes autres onglets ouverts. Les pages HTML exportées
  s'ouvrent à cette largeur et ont leurs propres boutons (sujet `exports`).
- **Rappel des raccourcis** : la ligne sous la zone de saisie (Entrée, Maj+Entrée,
  `/`, palette) se masque d'un clic. Pour la retrouver : Réglages › Conversation,
  « Rappel des raccourcis ».
- **Blocs de code très longs** : un bloc plus haut que l'écran ne pousse plus
  la suite de la conversation hors de portée — il s'arrête à environ 80% de la
  hauteur de lecture et défile à l'intérieur de son propre cadre, son en-tête
  (langage, copier, télécharger) restant visible pendant que tu le parcours.
  Le fichier obtenu par le bouton « télécharger », lui, contient toujours le
  bloc entier, et les pages HTML exportées ne coupent rien.
- **Versions d'un message** : modifier un de tes messages (le crayon, au survol)
  ou régénérer la dernière réponse n'efface pas la suite de la conversation, qui
  est gardée à côté. Un petit sélecteur « ‹ 2/3 › » apparaît sur le message
  concerné : ses flèches passent d'une version à l'autre, chacune avec tout ce qui
  la suivait. Le modèle, la recherche, les résumés et les exports ne voient que la
  version affichée ; la sauvegarde complète les garde toutes. Seul le fil change :
  un fichier écrit ou une commande lancée dans une version reste fait quand tu en
  affiches une autre. Le sélecteur est inerte pendant une réponse et tant qu'un
  agent de la conversation travaille.
- **Messages longs que tu as envoyés** : au-delà de cinq lignes, ta bulle est
  repliée — le bas s'estompe, et un lien « Afficher plus » la déplie en
  entier ; « Afficher moins » la replie. Rien n'est retiré du message : le
  modèle le reçoit en entier, et la copie, l'édition et les exports aussi.
- **Suivi d'une réponse longue** : par défaut, le message que tu envoies se
  glisse aussitôt **en haut de l'écran**, et la réponse s'écrit dessous sans
  que la vue bouge — un espace vide sous le fil lui laisse la place, et se
  résorbe à mesure qu'elle grandit. Le réglage « Garder le message envoyé en
  haut » (Réglages › Conversation), une fois décoché, revient à l'autre
  comportement : ton message arrive en bas de l'écran, et le fil descend tout
  seul pour suivre la réponse jusqu'à ce que ta question atteigne le haut. Dans
  les deux cas, ton énoncé reste sous tes yeux pendant que la réponse continue
  de s'écrire plus bas. Dès que tu n'es plus tout en bas du fil, un bouton rond
  fléché vers le bas apparaît au-dessus de la zone de saisie : il ramène au
  dernier message. Il **pulse** quand quelque chose est arrivé en bas pendant
  que tu lisais plus haut — du texte, un appel d'outil. Y descendre l'éteint ;
  il se rallume au prochain contenu. Tant qu'il ne pulse pas, tu n'as rien
  manqué. L'utiliser (ou redescendre toi-même jusqu'en bas) relance le suivi
  jusqu'au bout pour cette réponse-là ; le tour suivant repart du comportement
  normal.
- **Une seule bulle par réponse** (activé par défaut) : quand le modèle écrit
  un peu de texte, appelle des outils puis continue, toutes ces étapes
  s'affichent dans une seule bulle, sous un seul en-tête (icône, modèle, heure
  de la première étape). Les boutons de cet en-tête portent sur la réponse
  entière, jusqu'à ton message suivant : copier et télécharger prennent tous
  ses textes, régénérer la refait depuis le début, et l'icône du raisonnement
  montre le raisonnement de toutes les étapes, dans un même bloc. Un message
  que tu glisses pendant la réponse la coupe en deux bulles, chacune avec son
  en-tête. Décoché (Réglages › Conversation), chaque étape qui a produit du
  texte garde sa propre bulle et son propre en-tête, et seule la dernière bulle
  propose de régénérer — la régénération refait quand même toute la réponse
  depuis ton dernier message.
- **Rail de navigation** : contre le bord droit du fil, centrées en hauteur,
  de petites marques horizontales représentent chacun de tes messages, dans
  l'ordre de la conversation. Celles des échanges que tu as à l'écran (ton
  message et la réponse qui le suit) sont plus longues et plus claires, et
  suivent le défilement. Au survol du rail, un panneau liste le début de chacun
  de tes messages, ceux à l'écran mis en avant ; un clic sur une entrée ou sur
  une marque amène ce message en haut de l'écran. Le rail n'apparaît qu'à
  partir de deux messages, et seulement s'il reste assez de place à droite du
  fil pour ne pas empiéter sur les messages. Sur
  une conversation très longue, les marques se resserrent pour tenir.
- **Encadrés** : une citation Markdown dont la première ligne est `[!NOTE]`,
  `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` ou `[!CAUTION]`, seule sur sa ligne
  (majuscules ou minuscules), s'affiche comme sur GitHub : une bordure, un
  glyphe et un titre colorés (Remarque, Conseil, Important, Avertissement,
  Attention), le texte suivant dessous. Ça marche dans tes messages comme dans
  ceux du modèle, et les pages HTML exportées les gardent. Le modèle en pose de
  lui-même quand un point doit ressortir. Sans ce marqueur, ou avec du texte
  après lui sur la même ligne, la citation reste une citation ordinaire.
- **Formules** : une formule LaTeX s'affiche mise en forme, dans la ligne entre
  `$…$` ou `\(…\)`, ou à part entre `$$…$$` ou `\[…\]`. Ça marche dans tes
  messages comme dans ceux du modèle, et les pages HTML exportées les gardent
  sans rien charger. Un prix (« 5 $ ») ou une variable (`$HOME`) reste du texte.
  Une formule que MIAOU ne sait pas lire montre sa source. Copier la réponse ou
  l'exporter en Markdown donne le LaTeX d'origine. La première formule demande une
  connexion, le temps de charger la bibliothèque.
- **Sélectionner pendant que la réponse s'écrit** : tu peux sélectionner et
  copier du texte d'une réponse en cours, et faire défiler un bloc de code ou
  un tableau large : ce qui est déjà écrit ne bouge plus. Si ta sélection
  touche le passage en train de s'écrire, l'affichage de la suite **se met en
  pause** tant que la sélection existe — rien n'est perdu, tout ce qui est
  arrivé entre-temps apparaît dès que tu cliques ailleurs.
- **Liens** : un lien web cité dans un message — par toi ou par le modèle —
  s'ouvre dans un **nouvel onglet**, pour que la conversation reste en place
  derrière. Les liens que le modèle pose vers ce qui vit dans MIAOU restent dans
  l'onglet courant : un lien vers une de tes conversations (sujet `historique`)
  l'ouvre, et un **lien vers un fichier** — un fichier qu'un outil a produit,
  un fichier de la bibliothèque de l'Espace, un fichier joint — se reconnaît au
  petit glyphe qui suit son nom : un œil l'ouvre en lecture dans le volet (une
  flèche à côté le télécharge), une flèche seule le télécharge, un cadre d'image
  ouvre l'image en grand (d'où tu peux aussi la télécharger). Le survol dit ce
  que fera le clic. Un tel lien ne vaut que dans sa conversation : si le
  fichier n'y est pas (supprimé, ou venu d'ailleurs), une notification le dit.
  Copier la réponse ou l'exporter en Markdown remplace ces liens par leur nom.
- **Sources web** : quand le modèle a lu des pages sur le Web, il peut indiquer
  en fin de paragraphe d'où vient une affirmation, sous forme de **pastilles**
  discrètes au nom du site (avec son icône quand elle est connue). Un clic
  ouvre la page dans un nouvel onglet ; le survol donne son titre et son
  adresse. La pastille dit si la page a vraiment été lue dans la conversation :
  pleine, elle l'a été (par le modèle, ou par un agent qu'il a lancé, ce que le
  survol précise) ; en **pointillé**, la page n'a pas été consultée dans la
  conversation — elle a pu être citée de mémoire, d'après le simple extrait
  d'un résultat de recherche, ou venir de toi, et c'est à vérifier. Quand un paragraphe cite beaucoup de sources, seules les
  premières sont affichées, et « +N » déplie les autres. Copier la réponse ou l'exporter en Markdown donne des liens
  ordinaires au nom du site ; l'export HTML garde les pastilles, toutes
  affichées.
- **Raisonnement** : pour les modèles qui réfléchissent à voix haute, une icône
  dans l'en-tête du message ouvre un bloc dépliable montrant leur cheminement,
  gardé à part de la réponse.
- **Pastille de connexion** : la petite pastille à gauche du nom du modèle, en
  haut, dit si le serveur qui répond est joignable. Verte, tout va bien. Rouge,
  survole-la : elle distingue deux situations différentes. « API non
  configurée » veut dire qu'il manque une adresse ou une clef, et c'est dans
  Réglages › Modèles que ça se règle. « Backend injoignable » veut dire que le
  serveur est configuré mais ne répond pas — il est arrêté, ou le réseau ne
  passe pas. Dans ce dernier cas, MIAOU revérifie tout seul quand tu reviens
  sur l'onglet ou sur la fenêtre : relance ton serveur, reviens, la pastille
  reverdit sans que tu aies besoin d'envoyer quoi que ce soit.
- **Le chat fronce les sourcils** quand quelque chose ne va pas : le logo, en
  haut à gauche comme dans la barre latérale, prend un air soucieux dès que le
  serveur de la conversation affichée ne répond plus ou qu'un serveur MCP est injoignable. C'est le
  même diagnostic que les pastilles, en plus visible du coin de l'œil ; les
  pastilles disent où regarder, le chat dit qu'il y a quelque chose à regarder.
  Il redevient normal tout seul dès que le service répond de nouveau. Une
  installation neuve, pas encore configurée, ne le fait pas froncer : il n'y a
  rien de cassé, juste rien de réglé.
- **Le serveur ne répond plus** : si une réponse ne reçoit plus rien pendant
  {{STREAM_IDLE_S}} secondes, une fenêtre s'ouvre par-dessus
  tout et demande quoi faire. **Attendre** relance l'écoute — un modèle qui se
  charge ou qui lit un long contexte peut mettre du temps à commencer — et la
  question revient si le silence dure encore ; tu peux attendre autant de fois
  que tu veux. **Abandonner** arrête la réponse en gardant ce qui était déjà
  arrivé (le bouton « Continuer » reste proposé). Échap vaut « Attendre ». La
  fenêtre se ferme toute seule dès que la réponse repart. Tant qu'elle est
  ouverte, rien d'autre n'est possible dans MIAOU ; si plusieurs conversations
  sont bloquées en même temps, chacune a sa ligne, avec le nom de son Espace
  quand ce n'est pas celui que tu regardes. Sans réponse de ta part, la réponse
  est abandonnée d'elle-même au bout du compte à rebours affiché. Un **agent**
  ne pose pas la question : il attend en silence, puis s'arrête après
  {{STALL_CEILING_S}} secondes sans rien recevoir.
- **Limite de débit atteinte** : quand le serveur refuse une requête parce qu'il
  en a trop reçu, et qu'il dit quand revenir, MIAOU attend et reprend tout seul.
  La réponse en cours affiche « Limite de débit atteinte, reprise dans… » avec un
  compte à rebours. **Réessayer maintenant** tente sa chance plus tôt ;
  **Abandonner** (ou le bouton d'arrêt) renonce et montre le refus du serveur.
  Rien de ce qui est déjà affiché n'est perdu, et tu peux continuer à écrire : le
  message part à la file. Les autres conversations et les agents qui utilisent le
  même modèle attendent aussi, celle que tu regardes passe en premier. Après
  trois reprises refusées, ou si le serveur demande d'attendre plus de deux
  minutes ou ne dit pas quand revenir, l'erreur s'affiche. Une conversation trop
  longue peut dépasser la limite à elle seule : la compacter aide alors.
- **Notifications** (en bas à droite, contre le bord de la fenêtre — au niveau
  de la zone de saisie quand la place le permet, juste au-dessus sinon ; à
  gauche du volet s'il est ouvert) : elles annoncent ce qui arrive pendant que
  tu regardes ailleurs — un serveur qui ne répond plus puis qui revient, un
  serveur qui refuse une requête (modèle inaccessible avec ton offre, clef
  refusée, trop de requêtes d'un coup : son message est repris tel quel), un
  stockage plein, un export, une copie ou un résumé automatique qui a échoué,
  le résultat d'un agent qui n'a pas pu être remis, un souvenir que MIAOU vient
  de retenir de lui-même (sujet `memoire`). Rouge pour une erreur, ambre pour un
  avertissement, vert pour un service rétabli ou une simple nouvelle. Une notification
  cliquable mène où agir ; la croix la ferme. Les erreurs qui touchent tes
  données restent jusqu'à ce que tu les fermes, les autres partent seules après
  quelques secondes (le survol les retient). Elles ne prennent jamais le
  focus : tu peux continuer à écrire. L'état durable reste affiché ailleurs (le
  chat, les pastilles) : fermer une notification ne cache pas le problème.
- **Le chat prend des sourcils horizontaux** quand le stockage du navigateur
  est plein : les dernières modifications (messages, fichiers joints…) ne sont
  plus enregistrées. Cette expression passe avant le froncement si les deux
  surviennent ensemble, et elle apparaît dans tous les onglets de MIAOU
  ouverts. Pour faire de la place, supprime des conversations ou des fichiers
  dont tu n'as plus besoin (une sauvegarde depuis Réglages › Données avant, si
  besoin) : la première suppression rend au chat son air normal, dans tous les
  onglets. S'il reste à court de place, l'expression reviendra à la prochaine
  écriture qui échoue.
- **Sélecteur serveur/modèle** (optionnel, à activer dans
  Réglages › Conversation) : change le modèle de la conversation courante sans
  toucher à ton défaut. Si plusieurs serveurs API sont configurés, il liste les
  modèles de chacun, regroupés par serveur ; choisir un modèle d'un autre
  serveur fait passer cette conversation, et elle seule, sur ce serveur. Dès le
  premier message, une conversation garde son serveur et son modèle : tu la
  retrouves sur le dernier modèle que tu y as choisi, et ses titres et résumés sont faits par ce
  même serveur. « Utiliser ce serveur » (Réglages › Modèles) choisit le serveur
  par défaut, donc celui des nouvelles conversations, sans déplacer celles déjà
  commencées. Si le serveur d'une conversation a été supprimé, elle passe au
  serveur par défaut et MIAOU le signale. Le modèle par défaut de chaque
  serveur vient en tête de son groupe, marqué « défaut », et un modèle que tu
  as ajouté à la main est marqué « à la main ». Pour masquer un modèle de cette
  liste, décoche sa case **Menu** dans le tableau des modèles de son serveur
  (Réglages › Modèles, puis « Modèles » sur la fiche) : un modèle masqué n'y
  figure plus, sauf celui de la conversation ouverte, marqué « masqué ». Un
  champ de filtre en haut de la liste reçoit le curseur à l'ouverture : tape un
  ou plusieurs mots, cherchés dans le nom du modèle comme dans celui du serveur
  (« bureau qwen »), puis ↑/↓ et Entrée ; Échap vide le filtre, puis ferme la
  liste. Un serveur dont la liste de modèles n'a pas pu être récupérée apparaît
  quand même, avec une ligne « Liste indisponible » à cliquer pour réessayer,
  et ses modèles ajoutés à la main restent proposés dessous. Un serveur peut
  être « mis de côté » depuis sa fiche (Réglages › Modèles) pour ne plus être
  interrogé ni proposé. Le glyphe de rafraîchissement de cette fiche relit la
  liste de ses modèles et ce que le serveur en déclare, sans recharger la page
  — utile après avoir changé sa configuration côté serveur. Un petit **appareil
  photo** accompagne le nom d'un modèle, sur le bouton comme dans la liste,
  quand son serveur déclare que ce modèle lit les images. Et le sélecteur de
  niveau de raisonnement s'efface pour un modèle que son serveur déclare sans
  raisonnement. Quand le serveur déclare les niveaux que le modèle accepte
  (OpenRouter, Ollama pour le modèle en cours), ce sélecteur ne propose que
  ceux-là, et « défaut » indique entre parenthèses le niveau que le modèle
  applique de lui-même s'il est connu ; un modèle qui ne sait que réfléchir ou
  non propose « none » et « activé ». Si la conversation était réglée sur un
  niveau que le modèle choisi n'accepte pas, elle repasse à « défaut », et y
  reste même si tu reviens ensuite à un modèle qui l'accepte. Le niveau par
  défaut des Réglages, lui, n'est pas modifié : il n'est simplement pas envoyé
  à un modèle qui ne l'accepte pas. Quand le serveur ne déclare rien mais
  refuse un niveau à l'envoi, MIAOU renvoie la demande sans niveau (tu ne vois
  pas d'erreur), retire ce niveau du sélecteur jusqu'au rechargement de la page
  et remet la conversation sur « défaut » ; le sélecteur ne disparaît que si
  tous les niveaux ont été refusés. Si le message de refus énumère les niveaux
  acceptés, le sélecteur ne propose plus qu'eux, et l'inspecteur les montre
  comme « appris d'un refus ». Les niveaux déclarés apparaissent aussi dans
  l'inspecteur de contexte, sur la ligne des capacités. Masquer l'un de ces
  deux sélecteurs met en sommeil le choix fait pour chaque conversation : tant
  qu'il est masqué, toutes suivent le serveur par défaut et son modèle, ou le
  niveau par défaut des Réglages ; les choix reprennent effet quand on le
  réaffiche.
- **Sélecteur de serveurs MCP** (affiché dès qu'un serveur compagnon est
  configuré ; se masque dans Réglages › Conversation) : la pilule à la clé à
  molette, à gauche du niveau de raisonnement, indique combien de serveurs sont
  actifs (« 3 MCP ») et permet de cocher ou décocher chacun. Les serveurs
  regroupés derrière un proxy sont listés en retrait sous lui, et se cochent un
  par un ; décocher le proxy les coupe tous, en gardant leurs cases telles
  quelles pour quand tu le recocheras. Masquer le sélecteur suspend tous ces
  choix : tant qu'il est masqué, aucun serveur n'est coupé, dans aucune
  conversation ; les cases reprennent effet quand on le réaffiche. Voir le
  sujet `mcp` pour ce que change un serveur décoché.
- **Mode des fichiers de l'ordinateur** (affiché seulement quand le serveur
  `local` du proxy est actif dans la conversation) : la pilule au glyphe de
  dossier, juste après celle des serveurs MCP, donne le mode de la
  conversation (« Demander », « Fichiers libres »…), un globe « réseau » quand
  les commandes joignent le réseau, et le nombre d'accords « toujours » ; en
  rouge avec un voyant clignotant sous « Tout accepter ». Son menu porte aussi
  l'interrupteur d'accès réseau des commandes.
  Voir le sujet `mcp`.
- **Modèles d'un serveur** (Réglages › Modèles, sur chaque fiche) : un tableau
  repliable « Modèles » liste tous les modèles du serveur, avec ce que le
  serveur en déclare (appareil photo : lit les images ; clé : appelle des
  outils ; bulle : raisonne ; « ? » quand il ne dit rien) et la taille de
  fenêtre de contexte connue. Chaque geste s'applique aussitôt, sans passer par
  « Modifier » : le bouton rond en tête de ligne choisit le **modèle par
  défaut** du serveur ; la case **Menu** propose le modèle au sélecteur du
  composer et à la palette, et la décocher le **masque** (le défaut est
  toujours proposé) ; le graphique en barres ouvre les statistiques de ce
  modèle. « Tout afficher » et « Tout masquer » (à confirmer d'un second clic)
  décident aussi du sort des modèles qui apparaîtront plus tard sur ce serveur
  — « Tout masquer » convient à un serveur qui en expose des dizaines. Un
  modèle que le serveur ne liste pas s'ajoute à la main en bas du tableau (il
  arrive proposé au menu) et se retire depuis sa ligne, sauf s'il est le modèle
  par défaut : il faut d'abord en choisir un autre. Un serveur ajouté sans
  modèle par défaut prend le premier modèle de sa liste dès qu'elle est lue, à
  changer ensuite dans ce tableau. Un modèle par défaut que le serveur ne liste
  plus est marqué « absent de la liste ». Sur la fiche du serveur de la
  conversation affichée, le
  modèle de la conversation affichée est marqué « actif » — le défaut, ou celui
  choisi dans le composer pour cette conversation. Le chevron d'une ligne ouvre
  ses réglages : lecture des images (« Sans vision » quand le serveur ne dit
  pas si le modèle les lit et qu'il ne les lit pas : MIAOU envoie alors un
  descripteur textuel), taille de fenêtre de contexte à saisir (appliquée par
  « Appliquer » ou Entrée), et, sur un serveur Ollama, « Lire les propriétés »
  pour interroger le serveur sur ce seul modèle.
- **Palette de commandes** : appuie sur **Ctrl+K** (ou **Cmd+K** sur Mac) pour
  ouvrir une palette : tape pour filtrer, ↑/↓ pour naviguer, Entrée pour
  lancer, Échap pour fermer. Elle donne accès aux actions courantes sans la
  souris — nouvelle conversation, réglages, page et fichiers de l'Espace,
  souvenirs, résumés, skills, serveurs MCP, inspecteur de contexte et filtre de
  ses sections (sujet `contexte`), statistiques d'usage, bascule de thème et de
  coloration, export de la conversation. Certaines entrées ouvrent un
  **sous-mode** où la palette filtre une liste dédiée : choisir un modèle
  (seulement quand le sélecteur de modèle du composer est affiché), invoquer
  une skill, changer d'espace, ou rechercher une conversation — seule exception
  à l'étanchéité des Espaces (sujet `espaces`), cette recherche porte sur tous
  tes espaces (Échap revient en arrière).
  - **Raccourcis directs** : la palette une fois ouverte (champ vide), une
    seule touche lance la commande — la lettre est
    affichée à gauche de la ligne. En résumé, `Ctrl/Cmd+K` puis : `N` nouvelle
    conversation, `F` rechercher une conversation, `M` changer de modèle, `K`
    invoquer une skill, `E` changer d'espace, `O` page de l'Espace, `L`
    fichiers de l'Espace, `,` réglages, `P` souvenirs (profil), `R` résumés,
    `G` gérer les skills, `S` serveurs MCP, `C` inspecteur de contexte, `B`
    question en aparté, `U` statistiques d'usage, `T` thème clair/sombre, `H` coloration syntaxique,
    `D` export Markdown, `W` export HTML, `X` filtre des sections du contexte.

## apparence — apparence : thème, fontes, couleurs

Ces réglages sont indépendants les uns des autres : ils se combinent librement,
et ton choix est conservé d'une session à l'autre.

- **Thème clair / sombre** : Réglages › Apparence, ou la palette de commandes.
  La coloration syntaxique des blocs de code est dans Réglages › Conversation.
- **Fontes** : trois lots de polices au choix dans Réglages › Apparence —
  **Graphite** (l'aspect d'origine), **Atelier** et **Chaleur**. Chaque lot
  associe une police de texte et une police à chasse fixe (blocs de code)
  choisies pour aller ensemble. Réglage indépendant du thème et de la palette.
- **Palette de couleurs** : trois jeux de couleurs au choix dans
  Réglages › Apparence — **Ambre** (orange sur gris froids, l'aspect
  d'origine), **Encre** (bleu sur bleu-nuit) et **Forêt** (vert jade sur
  gris-vert). C'est un réglage indépendant du thème clair/sombre : chaque
  palette a sa version claire et sa version sombre, et changer l'un ne change
  pas l'autre.
- **Animations** : un réglage dans Réglages › Apparence (Normales / Réduites /
  Suivre le système) coupe toutes les transitions et animations visuelles de
  l'interface — utile en cas de gêne au mouvement ou de préférence pour un
  affichage instantané. « Suivre le système » s'aligne sur la préférence de
  réduction d'animations de ton OS.
- **Élargir les grands tableaux** : un tableau qui a plus de colonnes que la
  largeur de lecture n'en accepte déborde de la colonne, centré, plutôt que de
  comprimer ses colonnes jusqu'à l'illisible ; s'il dépasse même ainsi, il
  défile sur place. Le réglage se décoche dans Réglages › Conversation pour le
  garder strictement dans la colonne. Il vaut aussi pour les pages HTML
  exportées, où l'état choisi au moment de l'export est conservé dans le
  fichier. Un tableau placé dans un de tes propres messages, lui, reste
  toujours dans sa bulle.
- **Modèle dans la liste des conversations** (désactivé par défaut) : dans la
  barre latérale, chaque conversation affiche à droite de sa date le modèle qui
  a produit sa dernière réponse — à défaut, le modèle choisi pour la
  conversation ; rien si aucun n'est connu. Un nom trop long perd d'abord son
  préfixe d'auteur, puis sa fin. Au survol, une infobulle donne le nom complet,
  et le serveur qui l'a servi quand plusieurs serveurs sont configurés.
- **Astuce à l'accueil** : sur l'accueil épuré de Général, sous la zone de
  saisie, un encart présente une capacité de MIAOU, tirée au hasard de cette
  aide, sous une introduction accordée à l'accueil affiché. La page d'un Espace
  n'en montre pas. Il s'adapte à la hauteur disponible : dans une fenêtre
  courte il se réduit à sa première phrase, et s'efface entièrement s'il n'a
  plus la place de rester lisible — agrandir la fenêtre le fait revenir. Chaque
  astuce demande un court appel au modèle — parfois deux ou trois, quand le
  passage tiré ne se prête pas à une astuce et qu'un autre est tenté ; le
  réglage se décoche dans Réglages › Apparence si tu préfères t'en passer. Une
  astuce qui t'intrigue se clique : le champ de saisie se pré-remplit d'une
  demande de développement, que tu peux modifier ou abandonner avant d'envoyer
  — rien n'est envoyé par le seul clic.

## multitache — travailler en parallèle

MIAOU ne t'oblige pas à attendre : tu peux écrire pendant que le modèle
travaille, lancer plusieurs réponses de front, et suivre ce qui bouge ailleurs
sans perdre ta place.

- **Poser une question en aparté** : tape `/btw` suivi de ta question, même pendant
  une réponse. Le modèle répond dans le volet, onglet « Aparté », en connaissant
  toute la conversation, y compris ce qu'il est en train d'écrire. Rien n'est ajouté
  au fil et sa réponse en cours n'est pas interrompue. Tu peux poursuivre l'échange
  dans le volet. Un aparté n'utilise **aucun outil** et ne prend pas de pièce jointe.
  Il disparaît au rechargement de la page, sauf si tu choisis « Insérer dans le
  fil » (à la fin de la conversation, une fois la réponse en cours terminée) ou « En
  faire une conversation ». La nouvelle conversation reprend les échanges de
  l'aparté, avec un lien que le modèle peut suivre vers la conversation d'origine.
  Si le serveur ne traite qu'une requête à la fois, la réponse de l'aparté attend la
  fin de l'autre.
- **Ajouter en cours de route** : si le modèle travaille (surtout quand il
  enchaîne plusieurs outils), tu peux **taper un message et appuyer sur Entrée
  sans l'interrompre** — il se met en file au-dessus du composer et lui est
  transmis dès la prochaine étape, ce qui te permet de le **réorienter avant
  qu'il ait fini**. Le message en attente reste modifiable (clique dessus pour
  le récupérer dans le composer) ou annulable (la croix). Si tu en mets
  plusieurs, ils partent fusionnés. Le bouton reste un stop pendant ce temps,
  et la zone de saisie annonce l'étape en cours (il travaille, il réfléchit
  intensément, il répond, il utilise des outils) : tu vois s'il est encore en
  train de chercher ou déjà en train d'écrire avant de décider de le réorienter.
  Ce message appartient à **la conversation où tu l'as tapé** : si tu pars
  ailleurs, il ne te suit pas — tu le retrouves en revenant, et il part bien
  dans cette conversation-là, même si tu regardes autre chose au moment où elle
  le reçoit. Chaque conversation a donc sa propre file. Cela vaut aussi dans le
  fil d'un **agent** au travail : tu peux le réorienter pendant qu'il enchaîne
  ses outils, sans passer par la conversation qui l'a lancé (sujet `agents`).
  S'il termine avant d'avoir atteint son prochain point d'étape, ton message
  reste affiché au-dessus du composer, sans être parti : tu peux le copier ou
  l'écarter.
- **Plusieurs réponses à la fois** : quitter une conversation ne l'interrompt
  plus. Tu peux poser une question, partir vers une autre conversation — ou même
  changer d'Espace — pendant que le modèle rédige : il continue, va au bout de
  ses outils, et range sa réponse dans **sa** conversation. Tu la retrouves
  complète en y revenant. Plusieurs conversations peuvent ainsi travailler en
  même temps. Ça ne survit pas au rechargement de la page : recharger pendant
  qu'une réponse arrive la perd (la question, elle, reste).
- **Pastilles d'activité** : un petit point signale ce qui bouge sans que tu
  aies à surveiller.
  - **Point qui clignote** : cette conversation est en train de travailler — soit
    qu'elle rédige une réponse, soit qu'un agent qu'elle a lancé travaille pour
    elle (voir le sujet `agents`).
  - **Point fixe, un peu plus gros** : la réponse est terminée et tu ne l'as pas
    encore vue. Ouvrir la conversation suffit à l'éteindre. Une réponse qui
    finit pendant que tu es dans une autre fenêtre ou application compte aussi
    comme non vue, même dans la conversation affichée : revenir l'éteint si la
    fin de la réponse est à l'écran, sinon il faut descendre jusqu'au bout.
    Dans l'application installée, l'icône du Dock porte alors aussi un point
    (voir le sujet `installation`).
  - Le point apparaît sur la conversation dans la barre latérale, et aussi sur
    le **sélecteur d'Espace** quand l'activité se passe dans un autre Espace
    (déplie-le : chaque Espace concerné porte alors son propre point). Barre
    latérale masquée, il se replie sur l'**icône du menu** en haut à gauche.
  - S'il y a à la fois du terminé-non-vu et du en-cours, le point fixe l'emporte
    sur ces indicateurs de groupe — le détail se lit en dépliant.
  - Le point fixe est mémorisé : il survit au rechargement de la page, et il
    apparaît (puis s'éteint) dans tous tes onglets de MIAOU à la fois. Le point
    qui clignote, lui, suit la réponse en cours, qui ne survit pas au
    rechargement.
- **Compteur d'agents** : en haut à droite, une pastille « 1 agent » / « 3
  agents » indique combien de choses travaillent en ce moment, tous Espaces
  confondus. Un **agent**, ici, c'est toute conversation en train de produire une
  réponse : selon les outils dont il dispose, il peut enchaîner plusieurs étapes
  de lui-même (chercher, lire un fichier, calculer) avant de répondre. Cela
  inclut les **sous-conversations que le modèle lance lui-même** pour une tâche
  précise (voir le sujet `agents`) : si le modèle en lance une pendant qu'il te
  répond, le compteur en indique deux, parce que deux choses travaillent. Une
  conversation qui a lancé des sous-conversations et attend leurs résultats est
  comptée elle aussi : elle a du travail en cours, même si elle n'écrit rien
  pour l'instant. Le compteur n'apparaît que s'il t'apprend quelque chose : une
  seule réponse en cours, que tu es en train de regarder arriver, ne l'affiche
  pas — le bouton stop du composer le dit déjà.
- **Voir ce qui travaille, et y aller** : la pastille du compteur s'ouvre d'un
  clic sur la liste de ce qui est en cours. Les conversations que tu as lancées
  y figurent, et sous chacune, **décalées vers la droite**, les
  sous-conversations qu'elle a elle-même lancées. Chaque ligne dit où elle en
  est, et porte le nom de son Espace quand ce n'est pas celui où tu te trouves.
  Cliquer sur une ligne t'y emmène — en changeant d'Espace au passage si besoin
  — et referme la liste. La même liste s'obtient au clavier par la palette de
  commandes (`Cmd+K`, puis `A`), où tu peux la filtrer en tapant. Elle disparaît
  quand plus rien ne travaille. Les sous-conversations terminées n'y restent
  pas : leur résultat revient à la conversation qui les a lancées, c'est là
  qu'il se lit.
- **Serveurs compagnons** : en haut à droite également, une pastille signale ce
  qui demande ton attention côté serveurs. Rouge (« 1 serveur injoignable »)
  quand un serveur ne répond pas ; jaune (« 1 mot de passe requis ») quand un
  serveur attend un mot de passe à saisir dans MIAOU, ou (« 1 serveur à
  autoriser ») quand un serveur donne accès à un service qui attend que tu
  t'identifies. Un clic ouvre la liste des serveurs, où chaque carte porte son
  état et ses actions. Quand un serveur est tombé, c'est ce qu'elle affiche en
  priorité, puis les mots de passe, puis les autorisations : chaque attente
  réapparaît une fois la précédente réglée. Quand tout va bien, elle ne
  s'affiche pas. Voir le sujet `mcp`.
- **Plusieurs onglets** : tu peux ouvrir MIAOU dans plusieurs onglets du même
  navigateur ; ils restent synchronisés. Une modification faite dans un onglet
  (nouveau message, titre, réglage, fichier, souvenir, réponse non lue, ou la liste des
  Espaces quand tu en crées, renommes ou supprimes un…) se reflète dans les autres sans rechargement.
  L'Espace **actif**, en revanche, reste propre à chaque onglet : c'est ce que
  tu regardes, pas une donnée partagée — tu peux donc travailler dans deux
  Espaces différents dans deux onglets. Si la même conversation est ouverte à
  deux endroits, un
  bandeau discret le signale. Et si une réponse est en cours de génération dans
  un onglet — ou si une compaction du contexte s'y fait —, la même conversation
  passe en **lecture seule** dans les autres le temps de l'opération, pour
  éviter deux écritures concurrentes qui s'écraseraient ; tu peux toujours lire
  et faire défiler. La synchro est locale
  à ton navigateur (elle ne relie pas deux machines ni deux navigateurs
  différents). Après une mise à jour de MIAOU, un onglet resté ouvert sur
  l'ancienne version peut afficher « Une version plus récente de MIAOU est
  ouverte dans un autre onglet » : il cède alors ses données à la nouvelle
  version et doit simplement être rechargé.

## traces-outils — traces d'outils et inspection

Quand le modèle se sert d'outils, chaque action laisse une trace dans le fil.
Voici ce que tu peux en faire, et comment voir ce qui est réellement envoyé au
modèle.

- **Étapes d'outils** : quand le modèle enchaîne plusieurs actions (mémoire,
  recherche, outils distants…) pour une même réponse, elles s'affichent en
  mode compact — un badge « N étapes » à cliquer pour tout déplier en liste, et
  se replier à nouveau.
- **But des appels** : quand une réponse enchaîne plusieurs appels, MIAOU nomme
  ce qu'ils font ensemble (« Recherche des offres », puis « Lecture des
  conditions »). Le but en cours s'affiche au-dessus de la trace visible et
  dans la zone de saisie pendant que le modèle travaille ; en liste, chaque but
  devient un intertitre, et le badge compte les buts (« 2 buts · 7 étapes »).
  Ces intitulés sont rédigés par MIAOU d'après les appels, au moyen d'une
  courte requête au modèle par série d'appels, et non par le modèle qui
  travaille : ils n'entrent pas dans la conversation. Les conversations plus
  anciennes sont complétées en arrière-plan à leur ouverture. Une réponse dont
  aucun but ne couvre au moins deux appels n'en affiche pas. Réglages › Outils,
  « Nommer le but des appels », désactive la fonction.
- **Récupérer un fichier produit par un outil** : chaque trace d'outil qui porte
  sur un fichier — « Ressource enregistrée », « Ressource présentée », « Pièce
  jointe rappelée » — a une icône de téléchargement à son extrémité. Ça vaut
  aussi pour les fichiers qui ne s'affichent pas dans la conversation (un CSV,
  un JSON produit pour un calcul) : la trace est parfois le seul endroit d'où
  les récupérer. Si le fichier n'est plus disponible, l'icône devient inerte.
- **Voir le détail d'un appel d'outil** : chaque trace d'outil porte une petite
  **loupe** qui ouvre son détail dans le volet, à côté du fil — ce que le
  modèle a réellement envoyé (les paramètres de l'appel), ce que l'outil a
  réellement répondu, et de quel outil et de quel serveur il s'agit, avec
  l'heure et l'issue (succès ou échec). Rien n'est tronqué, contrairement aux
  exports. Le contenu est présenté selon sa nature plutôt que brut : un code
  exécuté s'affiche comme du code coloré, un JSON est remis en forme et
  indenté, un paramètre long tenant sur plusieurs lignes garde ses retours à la
  ligne. Si l'appel a produit un fichier, le volet le décrit (nom, identifiant,
  type, taille), propose de le télécharger, et selon ce qu'il est : affiche une
  image en vignette (clique pour l'agrandir), montre le contenu d'un fichier
  texte, et pour un SVG te laisse voir **soit sa source, soit le dessin**
  (l'icône en forme d'œil). Un fichier trop volumineux n'est pas prévisualisé —
  il reste téléchargeable. La loupe n'apparaît que sur les traces dont le
  détail a été conservé : les conversations les plus anciennes peuvent en être
  dépourvues.
- **Ouvrir la page consultée** : quand un outil porte sur une adresse web
  (lecture d'une page, par exemple), sa trace se termine par « · » suivi du nom
  du site, précédé de son icône quand l'outil l'a fournie. Un clic ouvre la page dans un nouvel onglet ; survole-le pour lire
  l'adresse complète. Si la trace affiche une intention, ce lien est dans son
  détail, sous le petit chevron.
- **Savoir quel moteur a répondu à une recherche** : certains outils de
  recherche web interrogent plusieurs moteurs à tour de rôle et signalent celui
  qui a répondu. Leur trace se termine alors par « · moteur : » suivi de
  son nom (au même endroit que le lien de page : dans le détail, sous le
  chevron, si la trace affiche une intention). Aucun moteur n'est indiqué
  quand la recherche a échoué partout.
- **Inspecter un appel pendant qu'il tourne** : la loupe apparaît dès que
  l'appel part, sans attendre sa réponse. Le volet montre alors déjà **ce qui a
  été demandé** — les paramètres de l'appel, l'outil, le serveur — et indique
  « Réponse en attente » à la place du résultat. Il se complète tout seul dès
  que l'outil répond, sans avoir à le refermer. Utile quand un outil distant
  est lent : tu vois ce qu'il est en train de faire pendant qu'il le fait.
- **Compteur de contexte** : un « ≈ N tok » dans le composer, cliquable, ouvre
  dans le volet, à côté du fil, le détail de ce qui est envoyé au modèle (tes
  instructions, les outils, la mémoire, les résumés, l'historique, les pièces
  jointes…) avec une estimation du poids de chaque part. Survole le nom d'une
  part pour lire ce qu'elle contient. Utile pour comprendre ce que « voit » le
  modèle et surveiller le remplissage de la fenêtre de contexte. La taille de
  fenêtre est le **dénominateur** de ce calcul (le « N tok sur combien ») :
  c'est un indicateur d'occupation, pas un filtre — la changer ne réduit ni
  n'augmente ce qui part réellement à l'API, mais elle déplace les repères qui
  en découlent, dont celui à partir duquel la compaction est conseillée. Le
  volet affiche cette taille et sa source : mesurée sur le serveur, fixée dans
  la configuration du modèle (Ollama), déclarée par lui, saisie sur la fiche du
  serveur pour ce modèle, ou valeur par défaut de l'installation. C'est aussi
  de là qu'on **allège le contexte** — en évacuant les gros résultats d'outils,
  ou en compactant (sujet `compaction`). Pour ce qui pèse et comment l'alléger,
  voir le sujet `contexte`.

## donnees — tes données et leur stockage

MIAOU s'exécute **entièrement dans ton navigateur**. Il n'y a pas de serveur
applicatif MIAOU : tes conversations, tes souvenirs, tes skills, tes Espaces et
tes fichiers sont stockés **localement**, sur ta machine, dans le stockage du
navigateur. Rien n'est envoyé ailleurs que vers l'API du modèle que tu as
configurée (et vers les serveurs compagnons que tu aurais ajoutés).

Le navigateur offre deux emplacements de stockage durables, et MIAOU se sert
des deux selon la taille de ce qu'il range :

- **Le stockage local** (`localStorage`), petit mais simple, garde ce qui est de
  taille stable : tes réglages, ta clef d'API, tes serveurs API et compagnons,
  la liste de tes Espaces et tes souvenirs.
- **La base de données du navigateur** (`IndexedDB`, base `miaou`), bien plus
  vaste — sa limite est la place que le navigateur accorde sur le disque —,
  garde ce qui grossit avec l'usage : **tes conversations** et leurs
  résumés, tes skills, les fichiers de tes bibliothèques d'Espaces ainsi que
  les pièces jointes de tes messages, et les statistiques de ta consommation
  de tokens.

À côté, un stockage **de session**, propre à l'onglet et effacé à sa
fermeture, ne garde que l'éphémère : la conversation à rouvrir après un
rechargement, et les mots de passe de serveurs compagnons que tu as saisis.
Il n'entre pas dans la sauvegarde.

Les conversations ont vécu dans le stockage local jusqu'à ce qu'elles en
saturent la capacité (quelques mégaoctets) ; elles sont désormais dans la base,
et le déménagement se fait tout seul au premier démarrage — il n'y a rien à
faire, et rien ne se perd.

Pour savoir ce que tout cela pèse : **Réglages › Données** affiche l'espace
occupé, la part du quota qu'il représente, et une ventilation par catégorie
(conversations, résumés, fichiers, skills, statistiques d'usage, réglages). Le chiffre est mesuré par
MIAOU en pesant ses propres données ; l'occupation réelle de l'origine est
légèrement supérieure, le navigateur ajoutant ses index et sa propre surcharge.
Pour aller voir dans le menu du navigateur : outils de développement, onglet
« Application » (Chrome) ou « Stockage » (Firefox).

**Quand le stockage est plein.** Si le navigateur refuse une écriture faute de
place, MIAOU le dit de deux façons : une notification rouge qui reste affichée
jusqu'à ce que tu la fermes (un clic mène à Réglages › Données), et le chat du
logo qui prend des sourcils horizontaux tant que la situation dure — dans tous
les onglets de MIAOU ouverts. Les dernières modifications ne sont alors pas
enregistrées. Supprimer des conversations ou des fichiers dont tu n'as plus
besoin libère de la place, et la première suppression rend au chat son air
normal ; si ce n'était pas assez, il reprendra ses sourcils à la prochaine
écriture refusée. Le stockage local des réglages a sa propre capacité, plus
petite et distincte : s'il sature, une notification le dit, sans changer le
chat — supprimer une conversation ne le soulage pas.

**Sauvegarder et restaurer tout MIAOU.** Réglages › Données propose « Exporter
les données » : un fichier `.zip` qui contient absolument tout — conversations,
résumés, souvenirs, skills, fichiers, Espaces, serveurs (approbations de leurs
skills comprises), réglages et statistiques d'usage. C'est la
seule vraie sauvegarde, et c'est aussi le seul moyen d'emporter ton MIAOU vers
un autre navigateur ou une autre machine. « Importer les données » le relit et
**remplace l'intégralité** de ce qui est en place (un récapitulatif s'affiche,
avec une confirmation à donner deux fois), statistiques d'usage comprises :
une sauvegarde faite avant leur apparition les remet à zéro. Les anciennes
sauvegardes `.json` restent acceptées telles quelles.

Attention à un malentendu que l'archive invite : **compresser n'est pas
chiffrer**. Un `.zip` s'ouvre avec n'importe quel outil, et il contient tes
clefs d'API et tes tokens en clair, exactement comme le `.json` d'avant.
Range-le comme un fichier sensible.

Ne pas confondre avec l'export d'une **conversation** en Markdown ou en HTML
(sujet `exports`) : celui-là produit un document de lecture, qui ne se
réimporte pas.

Il existe une seconde façon de perdre ces données, plus rare que l'effacement
manuel. Par défaut le navigateur range le stockage d'un site en mode
« best-effort » : il le conserve normalement, mais s'autorise à le supprimer
sous forte pression disque, sans prévenir. Le mode « persistant », lui, met le
site à l'abri de ce ménage automatique. MIAOU demande ce mode dès qu'il écrit un
fichier, et c'est le navigateur qui tranche selon ses propres critères —
généralement favorables à un site visité régulièrement, installé comme
application ou mis en favori. Le risque reste faible, et sans commune mesure
avec celui d'un effacement des données de site ; la sauvegarde complète
ci-dessus reste la seule vraie parade.

Conséquences pratiques :

- Tes données restent sur cet appareil et ce navigateur. Changer de navigateur
  ou de machine ne les emporte pas automatiquement. La sauvegarde complète
  (Réglages › Données) est le seul moyen de les emporter.
- Vider les données de site du navigateur efface aussi MIAOU. Pense à
  sauvegarder ce qui compte.
- MIAOU ouvert depuis un fichier et MIAOU servi par le proxy MCP (ou installé)
  ne partagent pas leurs données : pour le navigateur ce sont deux sites
  distincts. Passer de l'un à l'autre se fait par la sauvegarde complète,
  exportée d'un côté et importée de l'autre (sujet `installation`).
- La clef d'API que tu saisis est conservée localement, en clair. C'est adapté à
  un usage personnel ; pour un contexte exposé, mieux vaut passer par un accès
  protégé côté serveur.

Ce que tu envoies au modèle (tes messages, le contexte injecté) part bien sûr
vers l'API configurée pour être traité — c'est le principe même d'un client de
chat. Ce contexte injecté n'est pas gratuit en tokens ; pour savoir ce qu'il
contient et comment l'alléger, voir le sujet `contexte`. Le reste ne quitte pas
ton navigateur.

## installation — installer MIAOU comme une application

MIAOU s'ouvre de deux façons : comme un **fichier** (`miaou.html` ouvert
directement dans le navigateur), ou **servi** par le proxy MCP, qui le publie à
une adresse du type `http://127.0.0.1:8765/app/` quand sa configuration le
prévoit (clé `miaou_dist`). Servi, il offre en plus ce qui suit.

**S'installer comme une application** : une fenêtre à part, sans barre
d'adresse ni onglets, une icône, une entrée dans le menu des applications du
système. Réglages › Application porte un bouton « Installer MIAOU » quand le
navigateur le permet (Chrome, Edge). Ailleurs, une ligne dit comment faire :
dans Chrome et Edge, l'icône d'installation de la barre d'adresse ou le menu ;
dans Safari sur macOS, Fichier › Ajouter au Dock. Firefox n'installe pas
d'application web. Une fois installé, MIAOU s'ouvre depuis le menu du système,
et sa barre de titre prend les couleurs du thème et de la palette choisis.
Une nouvelle fenêtre MIAOU s'ouvre par Cmd+N sur macOS, par Ctrl+N ailleurs
(dans un onglet du navigateur, Ctrl+N reste au navigateur).
L'installation exige une connexion sécurisée : `https`, ou une adresse locale
(`localhost`, `127.0.0.1`) ; une adresse du réseau local en `http` ne suffit
pas.

**Un point sur l'icône quand une réponse t'attend** : dans l'application
installée, l'icône du Dock (ou de la barre des tâches) porte un point tant
qu'une réponse terminée n'a pas été lue, quel que soit l'Espace — ou tant que
MIAOU te demande, dans une fenêtre que tu ne regardes pas, s'il faut attendre
un serveur qui ne répond plus (sujet `interface`). Une réponse
qui finit pendant que tu es dans une autre application compte comme non lue,
même dans la conversation affichée ; en revenant dans la fenêtre, elle passe
en lue si la fin de la réponse est déjà à l'écran — sinon en descendant
jusqu'au bout. L'icône ne clignote pas : le navigateur ne le permet pas.

**Démarrer même quand le proxy est arrêté** : la page et les bibliothèques
qu'elle a déjà chargées une fois sont gardées par le navigateur. Le modèle et
les serveurs MCP restent bien sûr nécessaires pour travailler.

**Être prévenu d'une nouvelle version** : quand le proxy sert une version plus
récente que celle affichée, une notification « Nouvelle version de MIAOU
disponible » reste à l'écran, avec « Recharger ». MIAOU refuse de recharger
tant qu'un rechargement perdrait quelque chose — une réponse ou un agent en
cours, des messages en file d'attente, un message en cours de rédaction ou des
pièces jointes en attente — et dit ce qu'il faut attendre. La vérification se
fait à l'ouverture et quand tu reviens dans la fenêtre. Quand c'est une mise à jour du proxy, déclenchée depuis MIAOU (sujet `mcp`),
qui apporte la nouvelle version, MIAOU se recharge tout seul si rien n'est à
perdre ; sinon, la même notification « Recharger » prend le relais.

Ouvert depuis un fichier, MIAOU ne s'installe pas. S'il trouve un proxy MCP
configuré qui le sert, il le signale une fois par session et Réglages ›
Application propose d'ouvrir la version servie.

**Les données ne suivent pas.** Pour le navigateur, le fichier et la version
servie sont deux sites distincts, chacun avec son propre stockage — tout comme
`localhost` et `127.0.0.1`, qui désignent pourtant la même machine. Passer de
l'un à l'autre se fait par la sauvegarde complète (Réglages › Données,
« Exporter les données »), importée de l'autre côté. Mieux vaut choisir une
adresse et s'y tenir.

## genese — genèse du projet

MIAOU est né d'un besoin concret. Julien L. (alias **dJeyL**) avait au travail,
faute d'accès à mieux, un endpoint « dev only » exposant un modèle — brut, sans
interface digne de ce nom. Plutôt que de s'en contenter, il a décidé d'en faire
un vrai chatbot : intelligent, agréable à utiliser, joli, et bardé de fonctions
qui en jettent — mémoire, Espaces, skills, exports, diagrammes — épaulé par des
serveurs MCP maison pour le web et les documents.

Il ne l'a pas écrit seul : il l'a construit **en binôme avec Claude**
(Anthropic), au fil des versions de modèles, de Sonnet à Fable en passant par
Opus. Lui aux commandes — architecture, décisions, exigences, relectures —
Claude au clavier sur sa dictée. Un projet de bout en bout mené à quatre mains,
dont deux virtuelles.

Côté technique, MIAOU est volontairement minimaliste : **un seul fichier HTML
autonome**, sans framework, sans bundler, sans serveur applicatif — tout tourne
dans le navigateur, en JavaScript pur, contre n'importe quelle API compatible
OpenAI. Les capacités web et documents viennent de serveurs MCP distants
optionnels (le projet compagnon miaou-mcp-servers).

Les deux dépôts sont open source :

- MIAOU (ce client) : https://github.com/dJeyL/miaou
- Serveurs compagnons : https://github.com/dJeyL/miaou-mcp-servers
