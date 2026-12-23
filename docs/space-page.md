# Accueil et page de l'Espace

`space-page.js` porte ce qui occupe la colonne quand aucun fil n'est affiché ;
styles dans `src/css/space-page.css`. Le contenu des onglets reste chez son
domaine : bibliothèque, souvenirs et résumés dans `ui.js`, écrivain de la
bibliothèque dans `library.js`. Modèle de données et herméticité : `docs/spaces.md`.

## Trois états, une source

`homeMode()` rend :

- `null` : un fil est affiché ;
- `'calm'` : l'accueil épuré de Général, zone de saisie au centre, astuce dessous ;
- `'page'` : la page de l'Espace, qui défile en entier — nom, accueil, zone de
  saisie, puis les onglets (`SPACE_TABS`).

La source de vérité est la PRÉSENCE de `.welcome-screen` dans `#thread`
(`showWelcome`), jamais un drapeau parallèle. `_spacePageWanted` ne départage que
les deux formes de Général : la ligne « n fichiers, n souvenirs » de la barre
latérale demande la page (`openSpacePage`), « Nouvelle » (`newConversation()`) et un
changement d'Espace ramènent à l'accueil épuré. Le logo et le mot MIAOU (barre
latérale, ou topbar quand elle est fermée) y mènent depuis tout Espace : `goHome()`
(main.js) passe par `newConversation()` dans Général, par `pickSpace` ailleurs.

`syncHome(force)` traduit cet état en `data-home` sur `#chat-col`. **La zone de
saisie ne bouge pas dans le DOM** : seule la mise en page autour d'elle change.
Donc tout code qui ajoute ou retire l'écran d'accueil appelle `syncHome` AVANT de
mesurer un défilement. Au premier message, `animateComposerFrom` fait descendre la
zone de saisie depuis la position mesurée avant le changement.

L'astuce (`#home-tip`) n'existe que sur l'accueil épuré : `welcomeTipRoomPx` y
mesure la place restante, et rend 0 ailleurs. Elle a la largeur de la colonne (`--col`),
réglage compris, et se remet en page quand son logement ou le cran change
(`revisitWelcomeTipRoom`).

**Menus de la zone de saisie** : `placeComposerMenu` les ouvre du côté où ils
tiennent, bornés à la colonne, sur l'accueil seulement (dans un fil, la zone est en
bas et ils s'ouvrent vers le haut). Un menu ajouté au composer l'appelle avant de
poser `.show`, et prend sa ligne `.opens-down` dans space-page.css.

## Tout s'applique au changement

`patchSpace(patch)` est le point d'écriture de la page. Deux textes ont leur geste :

- **le nom**, édité en place : Entrée ou perte de focus l'enregistre, Échap annule,
  vide = nom d'avant. Général n'est pas renommable ici ;
- **les instructions** (champ `description`), seul texte à enregistrer. Un brouillon
  par Espace (`_spaceInstructionDrafts`), gardé en mémoire tant que la page vit et
  signalé par un point sur l'onglet.

## Un Espace neuf

Créé tout de suite, nom sélectionné, avec `fresh: true`. Quitté sans avoir été
touché et vide, il disparaît (`discardFreshSpace`) ; toute écriture retire le
drapeau. `spaceCounts` étant asynchrone, l'enregistrement est relu après l'await.
Une fermeture d'onglet peut en laisser un : `discardStaleFreshSpaces` le retire au
démarrage, passé `FRESH_SPACE_KEEP_MS` — un autre onglet est peut-être en train de
nommer les plus récents.

## Couleur

`hue` colore la vignette (`spaceTileHtml`) et le badge de la topbar (`syncSpaceUI`,
mêmes clartés que `.space-tile`, à retoucher ensemble), jamais l'accent de l'interface.
`spaceHue` est la lecture unique ; un nouvel Espace prend la teinte la moins
employée (`nextSpaceHue`), et `migrateSpacesIfNeeded` en donne une à ceux d'avant.

## Comptes

`syncSpaceCounts` est regroupé et appelé aux points de RENDU des listes
(conversations, souvenirs, bibliothèque, résumés), donc aussi quand c'est le modèle
qui écrit. Il alimente la barre latérale, l'en-tête, les onglets et la phrase
« Emporte … » de la suppression.

## Suppression

Deux clics (`armThenRun`). Le bouton est unique et suit l'Espace affiché :
`renderSpacePage` le désarme (`disarmBtn`) quand l'Espace change, sinon un bouton
armé pour l'un supprimerait l'autre.

Vérification : `.claude/skills/run-miaou/verify-space-page.mjs`,
`verify-spaces-batch.mjs`, `tests/test-space-page.js`.
