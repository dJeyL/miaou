# Palettes de couleurs (lot S-a, « Garde-robe »)

Deux axes de présentation **orthogonaux** :

- **luminosité** — clair | sombre | système, portée par `html[data-theme]`
  (inchangée par ce lot) ;
- **palette** — `ambre` | `encre` | `foret`, portée par `html[data-palette]`.

Changer l'un ne touche jamais l'autre. « Système » continue de fonctionner
comme avant.

## Le modèle : dériver, pas énumérer

Les fonds, bordures et textes ne sont plus écrits en dur : ils sont dérivés
d'une **teinte** (`--hue`) et de deux échelles (`--sat-*`, `--l-*`) définies
dans `base.css`. Une palette ne redéfinit donc que sa teinte et ses accents —
environ six lignes — au lieu des ~24 tokens de couleur.

**Une palette est un COUPLE de teintes, une par luminosité**, pas une teinte
unique : le sombre et le clair d'une même palette n'ont pas la même teinte
(Forêt est en 185 sombre / 160 clair). Ambre a depuis le lot BB la même teinte,
219, des deux côtés : son clair « Brume » est le jumeau de jour de son sombre.
Le pendant clair de chaque palette vit dans `theme-light.css`.

| Palette | h sombre | h clair | accent sombre | accent clair |
|---------|----------|---------|---------------|--------------|
| Ambre (défaut) | 219 | 219 | `#ff7a45` | `#b64008` |
| Encre | 225 | 222 | `#4f92f8` | `#1f61c5` |
| Forêt | 185 | 160 | `#3fbf8f` | `#16764f` |

`ambre` étant le défaut, elle **ne pose aucun attribut** (le bloc `:root` la
porte) ; `applyPalette` retire `data-palette` pour elle, et une valeur inconnue
retombe dessus plutôt que de laisser un attribut orphelin qui ne matcherait
aucune règle.

## Deux points contre-intuitifs à ne pas « corriger »

**1. Une saturation par palier, pas une saturation unique** (`--sat-bg`,
`--sat-s1`…). En clair elle décroît quand le palier fonce : une bordure à
saturation de fond vire au boueux. L'effet était très marqué sur l'ancien clair
sable (40 % sur `--bg`, ~17 % sur les bordures) ; Brume est presque neutre, mais
Encre, plus teintée, s'appuie toujours dessus.

**2. L'écart de teinte accent↔fond est un mauvais critère de lisibilité.**
Sur Encre, l'accent est à seulement 3–9° de la teinte du fond, et c'est
volontaire : ce qui sépare l'accent du décor est la **saturation** (~90 %
contre 12 %), pas la teinte. Éloigner l'accent « pour qu'il ressorte » le rend
en fait moins lisible — mesuré : le contraste WCAG en clair monte de 3,1 à 4,8
en allant vers la teinte du fond. Valeurs retenues à 216°.

À 4,9 % de luminosité, deux teintes distantes de 6° donnent le **même** rgb
8 bits : `--bg` est identique entre Ambre et Encre en sombre. Ce n'est pas un
défaut, c'est la profondeur de bits — comparer les palettes sur `--surface-2`
ou plus clair.

## Contraste du thème clair

Tout texte clair vise 4,5:1, **mesuré par `verify-palettes.mjs`** sur les trois
palettes. Trois cas sont moins évidents qu'ils n'en ont l'air :

- **L'accent sur une pilule** est le plus serré : `--accent-dim` assombrit la
  surface sous un texte de même teinte. C'est lui qui fixe l'accent clair, et qui
  fait descendre le voile à 8 % (12 % en sombre).
- **`--accent-ink` se redit dans chaque bloc clair de palette.** Le bloc sombre
  `:root[data-palette]` a une spécificité supérieure à `html[data-theme]` : sans
  cette ligne, Encre et Forêt gardent en clair l'encre foncée du sombre.
- **`--code-inline-color` vaut `--accent-2` en clair.** Une luminosité commune à
  toutes les teintes donnait 2,0:1 au vert de Forêt.

Les cinq paliers de fond sont distincts en clair : `--surface-4` y est un vrai
palier de survol, ce qu'il n'était pas (il valait `--surface-3`).

En sombre, `--text-3` reste sous 4,5:1 (3,1) : il est réservé aux métadonnées
(dates, compteurs, glyphes). **Une phrase à lire prend `--text-2`.**

## Déplacer un fond, c'est déplacer son échelle

Les paliers sont posés sur `html`, mais un sous-arbre peut les redéfinir. L'ancien
clair le faisait pour `.sidebar` ; Brume, aux paliers mieux espacés, n'en a plus
besoin. Si le cas revient : assombrir le seul fond d'une colonne écrase ce qui se
pose dessus (boutons et survols lisent `--surface-2`), sans qu'aucune règle ne le
montre. C'est toute l'échelle du conteneur qu'il faut déplacer. `--sidebar-bg`
reste un token à part, égal à `--surface`.

## Échelle de texte

`--fs-2xs` à `--fs-xl` (base.css), six tailles pour l'habillage. Le fil (`chat.css`,
`tools.css`) garde ses tailles propres, recopiées dans `EXPORT_CSS` : les changer
d'un seul côté ferait diverger l'export.

## Exceptions hors palette

- **Le logotype MIAOU** (`--brand`) garde sa couleur d'origine quelle que soit
  la palette : c'est une identité, pas un accent. Il suit en revanche le thème
  clair/sombre, sinon l'orange sombre deviendrait illisible sur fond clair.
  **Deux emplacements** selon que la sidebar est déployée ou repliée :
  `.sidebar-brand` (sidebar.css) et `.topbar-brand-name` (chat.css) — modifier
  l'un sans l'autre laisse une incohérence visible.
- **`--code-inline-color` a sa propre teinte** (`--code-hue`) : elle avait été
  accordée séparément de l'accent (20 contre 17 dans Ambre). La brancher sur
  `--accent-hue` la décalerait de 6/255. Vrai en sombre ; en clair, cf. Contraste.
- **Tokens sémantiques** (`--ok`, `--err`, `--err-soft`, `--ctx-*`) : hors
  palette par nature — un état d'erreur ne change pas de sens avec l'habillage.
- **Tokens Prism** (coloration syntaxique) : inchangés, ils ne suivent pas la
  palette. Défendable (la coloration a sa logique propre) mais assumé : en
  thème clair, texte, ponctuation et commentaires sont des gris froids accordés à
  Brume, repris à l'identique dans `EXPORT_CSS`.

## Export : gratuit, sous condition

`readThemeTokens` (export.js) lit les valeurs **résolues** via `getComputedStyle`,
avec bascule temporaire de `data-theme` ET de `data-palette` pour capturer les
six combinaisons (`serializeThemeTokens`) : le lecteur d'un export peut changer
de palette (pastille, cf. `docs/exports.md`). Une palette qui redéfinit des
tokens **existants**, ou une palette ajoutée à `PALETTES` (avec son libellé dans
`PALETTE_LABELS`), est donc capturée sans toucher à l'export.

Attention : `getPropertyValue('--x')` rend la **déclaration**
(`hsl(219 12% 4.9%)`), pas la couleur calculée. C'est sans conséquence pour
l'export — le CSS sérialisé contient des `hsl()` littéraux, parfaitement
valides dans la page exportée, et les `var()` y sont bien substitués. Mais un
**test** qui compare des couleurs doit les faire résoudre par le moteur (poser
la valeur sur la `color` d'une sonde et lire son computed style), sinon il
compare des chaînes et prend « hsl(219 12% 4.9%) » pour du rgb(219,12,4.9).

**Condition dure** : n'introduire aucun nouveau nom de token **consommé par
l'export** sans l'ajouter à `THEME_TOKENS` (export.js, liste figée ; piège 22 —
`EXPORT_CSS` ne suit pas les feuilles de l'app). `--hue`/`--sat-*`/`--l-*` sont
des variables intermédiaires, jamais lues telles quelles par l'export : elles
n'y figurent pas. `--brand` non plus, l'export n'affichant pas le nom de
l'appli — l'y ajouter serait du poids mort dans chaque page exportée.

## Câblage

- `settings.palette` (défaut `'ambre'`), persistée immédiatement par
  `selectPalette` — modèle `selectTheme`.
- Script de boot (`index.html`, `<head>`) : pose `data-palette` avant le
  premier paint, sinon flash de palette au chargement. **Étendre ce script,
  ne jamais en ajouter un second.**
- Multi-onglets : `saveSettings` diffuse déjà les clés modifiées
  (`settings-updated`, piège 24) ; `main.js` ré-applique via `applyPalette`
  à côté de `applyTheme`. **Le récepteur doit appeler la paire
  `applyXxx` + `setXxxUI`** : le premier repeint, le second remet les segments
  du drawer d'accord avec l'état réel. N'appeler que le rendu laisse un onglet
  dont l'écran a changé mais dont les boutons affichent l'ancien choix — et un
  clic sur le segment déjà « actif » paraît alors sans effet. Défaut corrigé
  après coup, il touchait aussi `theme` et `motion` (antérieurs au lot).

## Vérification

`.claude/skills/run-miaou/verify-palettes.mjs` — checklist Playwright :
parité d'Ambre avec ses hex de référence (≤1/255), contraste du thème clair,
distinction des trois palettes, constance du logotype sur les deux
emplacements, orthogonalité des deux axes, persistance et boot sans flash,
couverture de `THEME_TOKENS` et byte-neutralité de l'export **prouvée au
runtime**.
