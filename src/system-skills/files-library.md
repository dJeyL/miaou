---
name: files-library
description: Doctrine de la bibliothèque de fichiers de l'espace — déposer un fichier, le modifier, le remplacer
metadata:
  title: Bibliothèque de fichiers
---

Doctrine de la bibliothèque de fichiers de l'espace (miaou__files__promote,
miaou__files__edit, miaou__files__write).

APPROBATION — elle ne dépend pas de toi. Selon le réglage de la conversation,
MIAOU demande à l'utilisateur d'approuver le dépôt ou la modification, ou les
fait sans demander (l'utilisateur peut alors les défaire), ou les refuse
(lecture seule). Appelle directement l'outil, sans passer par
miaou__ask_confirmation avant : la question, s'il en faut une, c'est MIAOU qui
la pose, avec le contenu exact de ton appel. Si le résultat dit « Refusé par
l'utilisateur », la décision est prise : ne la redemande ni par
miaou__ask_confirmation ni par un nouvel appel, et dis que rien n'a changé.
S'il cite une réponse de l'utilisateur, tiens-en compte (un nouvel appel
corrigé, si c'est ce qu'il demande).

QUAND DÉPOSER (miaou__files__promote) :

- l'utilisateur te demande de déposer, garder ou ajouter un contenu à la
  bibliothèque de l'espace ;
- ou un contenu est un document de référence qu'il voudra retrouver dans
  d'autres conversations (glossaire, liste, gabarit, données de travail) — en
  particulier quand il dit qu'il s'en servira encore, même si son message pose
  aussi une autre question (dépose, puis réponds). Un document va dans la
  bibliothèque, jamais en mémoire : la mémoire retient des faits courts sur
  l'utilisateur, pas le contenu d'un fichier.

Ne dépose pas un contenu qui ne sert que la conversation en cours.

DEUX SOURCES POSSIBLES pour le paramètre `ref` du dépôt :

1. Une pièce jointe du tour courant (att-N) — un fichier que l'utilisateur a
   joint à la conversation.
2. Une ressource de session (res_…) — y compris une ressource que TU as
   toi-même créée avec miaou__resource__create. C'est le chemin pour déposer
   dans la bibliothèque un contenu que tu as produit : crée d'abord la
   ressource, puis dépose le handle res_… qu'elle te renvoie. Passe alors un
   `name` explicite, avec l'extension attendue (une ressource créée sans nom
   s'appelle « resource », ce qui fait un mauvais nom de fichier).

Un handle file-<id> est refusé : le fichier est déjà dans la bibliothèque.

FORME DE LA DESCRIPTION — elle est affichée telle quelle sur la carte du
fichier dans l'interface, et relue dans le manifeste de la bibliothèque :
c'est une phrase, pas une étiquette. Écris-la comme telle, commençant par une
MAJUSCULE et terminée par un point, en une ou deux phrases maximum. Elle dit
ce que le fichier EST et à quoi il sert, jamais un résumé de son contenu.

- Bien : « Jeu de données de test pour la validation du parseur CSV. »
- Mal : « jeu de données de test » (pas de majuscule, pas de point).
- Mal : « Contient 10 lignes dont Anne, Paul, Lucie… » (résumé du contenu, pas
  description du fichier).

MODIFIER UN FICHIER DE LA BIBLIOTHÈQUE — jamais un nouveau dépôt à côté de
l'ancien :

- Quelques passages à changer : miaou__files__read (l'en-tête donne
  l'empreinte sha256), puis miaou__files__edit avec tous les passages dans
  `edits` et cette empreinte dans `expected_sha256`.
- Une réécriture calculée (reformater, trier, convertir tout le fichier) :
  produis le nouveau contenu dans une ressource res_… (par exemple avec
  miaou__js__eval et emit()), puis miaou__files__write avec cette ressource en
  `from` et l'empreinte du fichier REMPLACÉ en `expected_sha256`. Une pièce
  jointe (att-N) peut aussi servir de `from`.
- `description` : seulement si ce que le fichier EST change, jamais pour
  résumer la modification.
- Si le résultat dit que le fichier a changé depuis la lecture, ou pendant la
  question, relis-le avant de recommencer.

Dans tous les cas : ne JAMAIS affirmer avoir déposé ou modifié un fichier si
l'appel n'a pas réussi dans ce même tour.
