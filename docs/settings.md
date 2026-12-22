# Réglages : la modale

`settings.js` porte la coquille (ouverture, pages, focus, Échap) et le formulaire ;
le contenu d'une page reste chez son domaine (cartes MCP et API, skills, souvenirs,
outils : `ui.js` ; consommation : `usage-stats.js` ; installation : `pwa.js`).
Styles : `src/css/settings.css`.

## Une seule surface

Une navigation à gauche, une page par sujet à droite. Ce qui s'ouvrait autrefois
par-dessus les réglages (serveurs API et MCP, skills, outils exposés,
consommation, résumés et profil) est une page : jamais de second voile, et
« Fermer » ne ramène pas à un écran oublié.

- Une page est une `div.set-page` de `index.html`, id `set-page-<clé>`, titre dans
  `data-heading`, et une entrée `.set-nav-btn` de même `data-page`. Elle garde la
  classe `drawer-body`, corps commun au volet et à la modale : `revealAndFlashCards`
  et les conservations de défilement la cherchent par ce nom.
- **Ajouter une page** : le bloc, l'entrée de navigation, et, si elle relit un état
  à l'arrivée, sa ligne dans `_settingsPageEnter`. `verify-settings.mjs` exige un
  témoin pour chaque page.
- **Sous-page** (`SETTINGS_SUBPAGES`) : absente de la navigation, atteinte depuis sa
  parente. « Retour » et Échap y ramènent. Aujourd'hui : la lecture d'une skill MCP.
- **`settingsPageShown(clé)`** est LE prédicat des rendus « seulement si visible ».
  La modale ouverte ne suffit pas : une autre page peut être montrée.
- Une carte en cours d'édition (`.is-editing`) n'est pas reconstruite quand on
  revient sur sa page : passer voir un autre réglage ne perd pas une saisie.

Portes d'entrée : `openSettings(clé?)` (sans clé, la dernière page vue),
`openSettingsCategory(clé)` pour les toasts et les liens internes, et les noms
d'avant (`openMcpServers`, `openApiServers`, `openSkills`, `openTools`,
`openUsageStats`, `openMemoryDrawer`), qui visent leur page.

Ouvrir une conversation (`selectConv`), une nouvelle, ferme la modale : elle
couvrirait le fil demandé, y compris depuis un toast ou la palette.

## Modale maison, pas `<dialog>`

Toasts (z-index 55), infobulles (100) et visionneuse d'images (60) vivent sur
`body`. Le top layer d'un `showModal()` les recouvrirait tous : un « Stockage
plein » serait invisible pendant qu'on règle MIAOU. La modale vit donc à l'étage
50, sous les toasts, et porte elle-même ce que `<dialog>` donnait : `inert` sur la
barre latérale et la colonne principale, focus pris à l'ouverture et rendu à la
fermeture. `visibility` bascule SANS délai à l'ouverture (settings.css) : un
élément encore `hidden` refuse le focus en silence.

**Échap** : la modale est dans `_drawerStack` (`trackDrawer`, ui.js) avec un
`stepFn`, tenté avant la fermeture — sous-page vers sa parente, et sur mobile page
vers la liste si l'on en vient. Une infobulle visible consomme Échap avant
(`docs/tooltips.md`) ; `openSettings` masque celle du bouton qu'on vient de cliquer.

**Mobile** : la liste, puis la page (`.in-page`). Une page désignée par sa clé
s'ouvre directement, et Échap la ferme sans passer par la liste.

## Une ligne de réglage

`.set-row.check-row` : libellé, une phrase, la commande à droite. Ce qui n'est pas
nécessaire pour décider va sous « Précisions » (`details.set-more`). Le clic sur la
colonne de texte bascule l'interrupteur (`onCheckRowLabelClick`), sauf dans les
précisions. La date et l'heure du build sont sur la page Application.
Celle-ci renvoie aussi vers la mise à jour et le redémarrage du proxy MCP
(`syncProxyUpdatePointer`, mcp-update.js), sans répéter l'état ni les boutons, qui
vivent sur la carte du serveur (page Serveurs MCP).

## Application immédiate

Tout s'applique et se persiste au changement, avec un seul comportement par page :
plus de réglages en attente à côté d'autres déjà pris en compte.

- **`SETTING_TOGGLES`** : id de la case → clé du réglage, `patch` éventuel (une
  seconde clé à écrire dans le même geste) et `after` (ce qu'il faut rafraîchir).
  Un `change` délégué sur la modale appelle `onSettingChange`. Les cases à effet
  visible (`onToggleHighlight`, `onToggleWideTables`…) gardent leur `onchange`.
  `verify-settings.mjs` exige que chaque interrupteur soit dans l'un des deux cas.
- `showComposerHint` s'éteint aussi hors des Réglages, d'un clic sur la ligne
  (`onHideComposerHint`, ui.js) ; un toast la rend d'un geste.
- `earlyTitle` éteint REMET `retitleAfterReply` à vrai en base : un `false`
  dormant ressurgirait au ré-activage.
- **Coût accepté** : une bascule qui change le message système ou les outils
  invalide le cache KV à chaque geste, là où « Enregistrer » les groupait.
- **Le prompt utilisateur** est le seul champ à enregistrer. Le brouillon survit à
  la fermeture et se signale par un point dans la navigation ; sans brouillon, le
  champ suit l'état persisté (autre onglet, via `syncSettingsForm`).

## Recherche

`settingsSearch` (pur, `tests/test-settings.js`) sur un index lu dans le DOM à
chaque frappe : libellés, explications, « Précisions » et valeurs des segments. Une
ligne ajoutée au balisage est trouvée sans rien déclarer. `data-words` d'une page
porte les mots qu'elle n'affiche pas. Entrée ouvre le premier résultat, les flèches
parcourent la liste, Échap vide la recherche avant de fermer.

Les commentaires du code disent encore « drawer » pour la surface qui porte un
écran (page des Réglages, onglet du volet) et les classes `drawer-body`,
`drawer-btn` gardent leur nom : les tiroirs d'origine n'existent plus.

Vérification : `.claude/skills/run-miaou/verify-settings.mjs`.
