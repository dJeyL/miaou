# Le volet ancré

`dock.js` : ce qu'on regarde À CÔTÉ d'une conversation. Quatre onglets, `ctx`
(contexte), `files` (fichiers de l'Espace), `aside` (aparté, `docs/aside.md`) et `call`
(détail d'un appel d'outil).
Le volet pousse le fil au lieu de le voiler : on lit le contexte en écrivant.
Styles : `src/css/dock.css`. Sous 1 100 px il passe par-dessus la colonne, sur
mobile il prend l'écran.

Le contenu reste chez son domaine : `renderContextInspector` et la bibliothèque
(`ui.js`), `renderToolInspector` (`acks.js`).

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
`verify-tool-inspector.mjs`.
