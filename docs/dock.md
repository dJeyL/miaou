# Le volet ancré

`dock.js` : ce qu'on regarde À CÔTÉ d'une conversation. Ses onglets : `ctx`
(contexte), `files` (fichiers de l'Espace), `file` (« Lecture », un fichier ouvert),
`aside` (aparté, `docs/aside.md`) et `call` (détail d'un appel d'outil).
Le volet pousse le fil au lieu de le voiler : on lit le contexte en écrivant.
Styles : `src/css/dock.css`. Sous 1 100 px il passe par-dessus la colonne, sur
mobile il prend l'écran.

Le contenu reste chez son domaine : `renderContextInspector` et la bibliothèque
(`ui.js`), `renderFileView` (`file-view.js`), `renderToolInspector` (`acks.js`).

## État

- `_dockTab` : onglet ouvert, ou `null`. `syncDock` en dérive tout le reste
  (visibilité, onglets, boutons, `inert`, toasts).
- **`dockShown(tab)`** est LE prédicat des rendus « seulement si visible ». `_dockTab`
  ne suffit pas : sur la page de l'Espace, les fichiers sont déjà sous les yeux,
  l'onglet s'efface (`dockVisible`) et revient avec la conversation suivante.
- `openDock(tab)`, `closeDock()`, `toggleDock(tab)` pour un bouton hors du volet
  (compteur de contexte, fichiers en topbar), `selectDockTab(tab)` pour ses onglets.
- Changer de conversation ferme le détail d'un appel, qui appartient à celle qu'on
  quitte ; contexte et fichiers restent et suivent la nouvelle
  (`onDockConversationChange`).

## Un seul panneau de bibliothèque

`#space-files-panel` existe en un exemplaire, que `syncDock` loge dans la page de
l'Espace ou dans le volet : jamais deux jeux d'ids. Qui le rend ou le fait défiler
passe par `libraryShown()` et `libraryScroller()` (space-page.js).

Un fichier déposé sur le volet ou sur la bibliothèque la rejoint ; ailleurs dans la
colonne, il est joint au message (`e.target.closest('.space-files-panel, .dock')`).

## Lecture d'un fichier

`file-view.js`, styles `file-view.css`. Lecture seule, ouverte par `openFileView(record)`
depuis trois endroits : l'œil d'une carte de bibliothèque (`onReadSpaceFile`), le chip
d'une pièce jointe envoyée, un lien `[file_ref:…]` (`docs/tools.md`).

- **`fileViewMode(record)`** (pur) est LE prédicat : `image` (visionneuse plein écran,
  jamais l'onglet), `markdown`, `text`, ou `null` (pas d'œil, téléchargement). Le texte se
  reconnaît au contenu (`bytesLookLikeText`), pas à l'extension. `fileOpensInReader` :
  se lit dans l'onglet.
- **Un Markdown est un document**, pas un message : `mdDocumentHtml` (export.js, partagé
  avec la conversion en HTML), `breaks: false`, sortie sanitisée. En-tête YAML en bloc de
  code ; liens et images relatifs neutralisés, le fichier ne disant pas d'où il vient ;
  ancres résolues sur le texte des titres. Préparé dans un
  `<template>` : posé directement, ses images relatives seraient demandées avant d'être
  retirées. Aucun marqueur `[file_ref:…]` n'y est résolu.
- **Deux plafonds** : `FILE_VIEW_RICH_MAX_BYTES` (au-delà, texte brut sans coloration) et
  `FILE_VIEW_MAX_BYTES` (au-delà, pas de lecture).
- **Portée** : un fichier de bibliothèque se ferme quand on change d'Espace
  (`syncFileViewSpace`, piège 18), un fichier de conversation quand on la quitte.
- **Fraîcheur** : `refreshFileView(ids)`, appelée au commit de `putResource` et de
  `deleteResource`, et à la réception d'un autre onglet. Relit, garde le défilement, ferme
  si le fichier a disparu ; une description refaite ne repeint rien.
- Fermer le volet oublie le fichier ; l'onglet n'existe que s'il y en a un.

## Échap

Le volet est dans la pile des surfaces (`trackDrawer`, ui.js), avec un quatrième
argument, `shownFn` : une surface ouverte mais effacée est sautée, l'Échap va à
celle du dessous. `closeDock` ne rend le focus à la zone de saisie que s'il était
dans le volet.

## Largeur et défilement

Réglable à la poignée, gardée dans les réglages (`dockWidth`), bornée par
`clampDockWidth` (pur) : un plancher, et une part de la fenêtre pour que le fil
reste lisible. Ouvrir le volet rétrécit le fil, donc l'allonge : qui suivait la fin
continue de la suivre (`stickToBottomWhileSettling`). La largeur est animée ;
`dockInsetPx` rend la largeur VISÉE, seule juste pendant l'ouverture. Un script qui
mesure attend `offsetWidth === _dockW`.

Vérification : `.claude/skills/run-miaou/verify-dock.mjs`, `verify-context-*.mjs`,
`verify-tool-inspector.mjs`, `verify-file-view.mjs` (lecture d'un fichier).
