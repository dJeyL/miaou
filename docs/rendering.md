# Rendu enrichi des blocs de code — Mermaid, préviz sandboxée (lot E), diff lisible

Ce document couvre le rendu des diagrammes Mermaid dans le fil de conversation
(lot E1), la préviz sandboxée des blocs HTML/SVG (lot E2), la lightbox
pan/zoom avec exports d'image SVG/PNG (lot E3) et le diff lisible des blocs
```` ```diff ```` (section dédiée). L'export HTML standalone avec
SVG Mermaid embarqué (lot E4, `embedExportMermaid`) est documenté dans
`docs/exports.md` — même posture de sécurité (Mermaid strict, pas de
re-sanitisation), même conservation de l'id du SVG. À lire avant de toucher
`renderMermaidUnder`, `ensureMermaid`, `decoratePre` (parties mermaid/aperçu/diff),
`renderDiffView`, `buildDiffRowEls`, `parseUnifiedDiff`,
la lightbox (`openMermaidLightbox` et voisines) ou le hook thème de
`applyTheme`.

## Lazy-load (ensureMermaid, ui.js)

Mermaid (~2,5 Mo minifié) n'est **pas** chargé comme Prism : le cœur de Prism
est un `<script src>` statique dans `index.html`, payé à chaque ouverture de
page. Pour Mermaid, injection dynamique d'un `<script>` au premier bloc
` ```mermaid ` rencontré, derrière une **promesse mémoïsée avec reset sur
rejet** : un échec CDN n'empoisonne pas la session, la passe suivante retente.
Le chargement lui-même passe par `loadCdnScript`, borné (un CDN muet rejette au
lieu de pendre) — cf. `docs/documents.md`, qui porte le détail commun aux
loaders.

Pin : `https://cdnjs.cloudflare.com/ajax/libs/mermaid/11.13.0/mermaid.min.js`
— même host que marked/DOMPurify/Prism, build **IIFE** exposant
`window.mermaid` (pas l'ESM `.mjs` : le projet n'a pas de modules). Confirmé
par Julien le 2026-07-10.

Configuration (`mermaidInit`) :

- `startOnLoad: false` — le rendu est piloté par la passe, jamais spontané.
- `securityLevel: 'strict'` — c'est le défaut Mermaid, mais posé
  **explicitement** pour qu'un upgrade ne l'assouplisse pas en silence
  (cf. Sécurité ci-dessous).
- `htmlLabels: false` (global + `flowchart`) — labels en `<text>` SVG pur,
  aucun `<foreignObject>` dans le SVG produit. Prérequis de l'export PNG
  canvas (lot E3 : un `<foreignObject>` rend le canvas tainted/blanc sur
  Safari). Rendu des labels légèrement différent du défaut Mermaid : assumé.
  **Corollaire** : les balises HTML de mise en forme (`<b>`, `<i>`, `<em>`…)
  ne sont PAS interprétées, elles s'affichent littéralement dans les `<text>`.
  Le modèle en glisse parfois malgré la doctrine → strippées avant render,
  cf. `sanitizeMermaidSource` ci-dessous.
- `theme` — dérivé du `data-theme` résolu via `mermaidThemeFor` (utils.js,
  pure) : `dark` → `'dark'`, tout le reste → `'default'` (clair).

## Nettoyage de la source avant render (sanitizeMermaidSource, utils.js)

Les règles de syntaxe mermaid (ne **jamais** poser de séquence backslash-n
littérale dans un label — Mermaid ne l'interprète pas comme saut de ligne,
seul `<br/>` l'est ; **quoter** tout label contenant un caractère spécial —
une parenthèse nue dans un `[label]` casse le parse, Mermaid l'interprète
comme un délimiteur de forme ; **ne pas** poser de balises HTML de mise en
forme dans les labels) vivent désormais dans la **skill système `mermaid`**
(`src/system-skills/mermaid.md`, cf. `docs/skills.md` §7), pas dans
`CODEBLOCK_DOCTRINE` (`tools.js`, `v4` depuis ce déplacement — ex-v2/v3 pour
la partie mermaid). Le modèle l'appelle via `miaou__skills__read('mermaid')`
avant de générer un diagramme (autotrigger listant sa disponibilité dans
`<miaou_skills_context>` si activée) ; `CODEBLOCK_DOCTRINE` ne garde que la
convention `filename=nom.ext`, générique à tout langage, et une phrase de
renvoi vers cette skill. Le modèle obéit de façon inégale (le backslash-n
littéral et la contrainte négative sur `<b>` en particulier — récidive
observée sur plusieurs modèles malgré la doctrine, cf. lot E retouche
post-livraison) : raison pour laquelle la défense en profondeur ci-dessous
reste nécessaire indépendamment de la doctrine/skill.

Défense en profondeur côté application, **indépendante de l'obéissance du
modèle** : `sanitizeMermaidSource(src)` (pure, testée QuickJS) strippe les
balises `b/i/em/strong/u/mark/small` de la chaîne **passée à `mermaid.render`**,
en préservant `<br/>` (seule balise reconnue par Mermaid, saut de ligne), et
convertit toute séquence backslash-n **littérale** (deux caractères `\`+`n`
dans le texte, pas un vrai saut de ligne) en `<br/>`. Elle n'altère **jamais**
`code.textContent` (source de vérité pour toggle, thème, exports, lightbox).
Appliquée aux **deux** points de rendu — `renderMermaidUnder` (écran) et
`embedExportMermaid` (export standalone) — pour que l'export corresponde à
l'écran. Comme `src` sert aussi de clef d'idempotence (`_mermaidSrc`/
`_mermaidErrSrc`) et de garde anti-obsolescence, ces comparaisons portent sur
la version **strippée** (re-strip de `code.textContent` au retour d'`await`),
pas sur le brut.

Le quoting des parenthèses, lui, n'est **pas** rattrapé côté app (il faudrait
un parseur mermaid pour distinguer une parenthèse de label d'un délimiteur de
forme) : seul le prompt le couvre, et un diagramme non quoté qui casse tombe
proprement sur la notice `.mermaid-error`.

## Cycle de rendu (renderMermaidUnder, ui.js)

La passe transforme chaque `code.language-mermaid` d'un scope en diagramme.
Points d'accroche — **finalisation uniquement, jamais pendant le streaming**
(source partielle = flicker + erreurs de parse en cascade) :

- `finalizeAssistant` (fin de message live, après `highlightUnder`) ;
- `buildMsg` (messages historiques : reload, `renderThread`, édition).
  Fire-and-forget : la continuation async s'exécute en microtâche, après que
  l'appelant a appendé le wrap au DOM (garde `isConnected` dans la passe).
- `streamInto` appelle `decoratePre` (le bouton toggle existe donc pendant le
  stream, **caché**) mais ne déclenche JAMAIS la passe.

Architecture DOM : le `<pre>` n'est **jamais détruit**. La vue rendue
(`.mermaid-view`, porteuse du SVG) vit **dans** le `<pre>` — même précédent
que `.code-head`, div insérée là par `decoratePre` — pour que l'en-tête, donc
le bouton toggle, reste visible dans les deux états. La classe
`.mermaid-rendered` sur le `<pre>` inverse code ↔ vue (pur CSS, chat.css).
`code.textContent` reste l'**unique source de vérité** : re-render thème,
toggle, futurs exports et lightbox relisent là.

Détails de la passe :

- Idempotence : une vue existante dont `_mermaidSrc` égale la source courante
  est conservée telle quelle ; une source déjà en échec (`pre._mermaidErrSrc`)
  n'est pas retentée (l'édition du message change la source → retente).
- `mermaid.render(uid, src)` exige un id unique : compteur + suffixe aléatoire
  (jamais un timestamp seul).
- Garde anti-obsolescence après chaque `await` : `pre.isConnected` et source
  inchangée, sinon abandon silencieux du résultat.
- **Échec de parse ou de rendu** → `<pre>` intact + notice `.mermaid-error`
  (« Diagramme invalide — source affichée (mermaid : …) »), jamais de rendu
  cassé. Le message de l'exception est rendu par `mermaidErrorNotice` (utils.js,
  pure) : ligne de caret retirée, aplati, borné à `MERMAID_ERROR_DETAIL_MAX`, et
  écrit en `textContent`. La notice existante est réécrite à chaque échec, pour
  qu'une source éditée affiche la raison de SON échec. Ce message est ce qui
  distingue une faute de syntaxe du modèle d'un bug de Mermaid. Précédent :
  en 11.12.0, avec `htmlLabels: false`, un label de plusieurs lignes à puces
  (`<br/>- a<br/>- b`) assez long pour être coupé levait `splitLineToFitWidth
  does not support newlines in the line`. Les `<br/>` y deviennent des sauts de
  ligne, les puces forment alors une liste markdown non gérée, et le texte brut
  arrive avec ses sauts de ligne dans la coupure. La syntaxe était valide, mais
  la notice sans message a laissé croire des mois durant à une désobéissance du
  modèle. Corrigé par la montée en 11.13.0. Garde de non-régression :
  `.claude/skills/run-miaou/verify-mermaid-bullets.mjs`, qui passe par la vraie
  passe de rendu. Son option `--mermaid-file` sert un autre build de Mermaid, et
  la 11.12.0 doit l'y faire échouer. Mermaid
  v11 peut laisser un nœud d'erreur orphelin dans `document.body` : nettoyé
  (ids `uid` et `d<uid>`).
- **CDN indisponible** → passe silencieuse, la source surlignée reste (même
  dégradation que marked/DOMPurify offline).

## Toggle rendu ↔ source

Bouton `.code-mmd-toggle` (pictogramme « diagramme », 3 nœuds reliés) dans
`.code-actions`, posé par `decoratePre` **uniquement** sur les blocs
`language-mermaid` (`isMermaidLang`, utils.js). Câblé en **closure** `onclick`
comme copier/télécharger — pas de handler global, la liste CLAUDE.md est
inchangée. Caché tant qu'aucun rendu n'a réussi ; révélé par la passe.
Accentué (`--accent`) quand la vue rendue est affichée.

## Thème

Hook **unique** dans `applyTheme` → `refreshMermaidTheme(resolved)` : couvre
`selectTheme` ET le suivi matchMedia OS. `mermaid.initialize` ne ré-applique
pas le thème aux SVG déjà rendus → si le thème mermaid résolu change et que
Mermaid est chargé : re-`initialize`, purge des `.mermaid-view` du fil,
re-passe. La classe `.mermaid-rendered` est conservée pendant le re-render
(pas de flash de source). Si Mermaid n'a jamais été chargé : no-op.

## Sécurité (surface DOM live)

Le SVG produit par `mermaid.render` est inséré via `innerHTML` dans
`.mermaid-view` — du markup dérivé de texte d'origine modèle atteint donc le
DOM live. Posture :

- `securityLevel: 'strict'` : Mermaid sanitise lui-même labels et liens
  (DOMPurify interne, interactions `click` désactivées).
- On ne re-passe **pas** cette sortie dans `sanitizeHtml` : DOMPurify
  généraliste ampute les `<style>` internes des SVG Mermaid (rendu cassé), et
  la sanitisation amont couvre déjà le vecteur.
- `htmlLabels: false` réduit la surface à du SVG « dessin » pur (pas de
  `<foreignObject>`, donc pas de HTML arbitraire dans le SVG).

La préviz HTML/SVG relève d'une posture différente : voir ci-dessous.

## Préviz sandboxée HTML/SVG (lot E2)

Bouton « œil » (`.code-preview-btn`) dans `.code-actions`, posé par
`decoratePre` sur les blocs dont la langue est éligible (`isPreviewableLang`,
utils.js : `html` et `svg` seulement — `xml`/`xhtml` exclus, pas de runner JS,
non-goals du brief). **Clic explicite uniquement, jamais automatique** —
posture de sécurité et de coût.

Fonctionnement (closure dans `decoratePre`, pas de handler global) :

- Le clic crée (ou réutilise) un conteneur `.code-preview` DANS le `<pre>`
  (même motif que `.mermaid-view`), portant un bouton fermer (×) et l'iframe.
  La classe `.preview-open` sur le `<pre>` masque la source ; fermer retire le
  conteneur et restaure la source. Un seul aperçu par bloc.
- **Re-clic = re-render** depuis `code.textContent` courant (source de vérité
  unique).
- Le srcdoc est construit par `buildPreviewSrcdoc(lang, code)` (utils.js,
  pure) : `html` → passthrough byte-identique ; `svg` → enveloppé dans un
  document HTML minimal (un SVG nu n'est pas un document srcdoc valide, et il
  peut porter `<script>` : il s'exécute, confiné — contrat de la préviz sandboxée).
- CSS (`chat.css`) : iframe `width: 100%`, hauteur fixe 420px (décision
  Julien 2026-07-10 : pas de resize, pas d'auto-height postMessage), fond
  blanc forcé quel que soit le thème (le contenu prévisualisé suppose un fond
  clair par défaut).

### Sécurité — la frontière est l'iframe (piège 23)

- `<iframe sandbox="allow-scripts">` **sans `allow-same-origin`** : origine
  opaque → aucun accès à localStorage (clefs API), IndexedDB ni au DOM parent.
  Un `<script>` embarqué s'exécute mais reste confiné. Ne JAMAIS ajouter
  `allow-same-origin` (combiné à `allow-scripts`, il annule la sandbox).
- `srcdoc` posé par **propriété JS** sur un élément `createElement`, jamais
  interpolé dans un template string HTML → pas d'échappement d'attribut à
  gérer, ne pas en créer un.
- C'est l'exception sanctionnée à la doctrine `textContent` — et la SEULE :
  aucune autre voie d'injection de markup modèle (piège 23, CLAUDE.md et
  `docs/pitfalls-detail.md`).
- L'export HTML standalone n'embarque aucune iframe de préviz.

## Lightbox & exports d'image (lot E3)

Barre d'actions `.mermaid-actions` posée par `renderMermaidUnder` (via
`attachDiagramActions`) sur chaque `.mermaid-view` : agrandir (flèches
diagonales), « SVG », « PNG ». Câblage en **closures**, comme les boutons de
`decoratePre` — pas de nouveaux handlers globaux. La source des exports est
toujours le SVG **courant** de la vue, relu au clic.

### Exports SVG et PNG

- `serializeDiagramSvg(svgEl)` (ui.js, DOM) : sérialise un **clone** du SVG
  avec des dimensions explicites tirées du viewBox — Mermaid pose
  `width="100%"` + `max-width`, dont la taille intrinsèque retombe à 300×150
  quand le XML est rasterisé via `<img>`. Le SVG affiché n'est jamais modifié.
- SVG : `XMLSerializer` → `downloadFile(name, xml, 'image/svg+xml')` —
  `downloadFile` reste le point d'entrée download unique du projet.
- PNG (`downloadDiagramPng`) : XML → Blob → `<img>` → canvas **2x**
  (dimensions viewBox) → `toBlob('image/png')` → `downloadFile`. **Fond
  opaque** rempli avec le `--code-bg` résolu du thème actif avant `drawImage`
  (un PNG transparent issu du thème sombre est illisible collé dans un
  document clair). `htmlLabels: false` (cf. Lazy-load) garantit l'absence de
  `<foreignObject>` → canvas jamais tainted, y compris Safari.
- Nom de fichier : `diagramImageName(rawName, ext)` (utils.js, **pure**) —
  `data-filename` du fence assaini par `sanitizeDownloadName`, extension
  remplacée par `svg`/`png` (un fence mermaid porte typiquement `.mmd`) ;
  `miaou-diagram.<ext>` par défaut. La `CODEBLOCK_DOCTRINE` (tools.js, `v2`)
  demande explicitement au modèle un `filename=` sur les blocs mermaid pour
  alimenter ce nommage — cf. `docs/tools.md`.

### Lightbox pan/zoom

Singleton DOM (`.mermaid-lightbox`, créé au premier usage, `ensureLightbox`),
affiche le contenu courant (clone SVG ou `<img>`, cf. généralisation A3-2
ci-dessous) sur fond `--code-bg`, overlay `rgba(0,0,0,.75)` en `z-index: 60`
(au-dessus des drawers, 50). Transform CSS `translate+scale` sur un wrapper
interne (`transform-origin: 0 0`) :

- **molette** = zoom centré curseur (facteur 1.2, borné [0.1, 24]) ;
- **drag** = pan (pointer capture — le drag survit à la sortie de la scène) ;
- **double-clic** = reset (re-fit : jamais agrandi au-delà de l'échelle 1,
  centré avec marge) ;
- **fermeture** : bouton ×, clic (sans drag) sur le fond de la scène hors
  diagramme, ou **Escape — niveau 0 de la cascade D-Esc** (`ui.js`,
  `closeMermaidLightboxViaEscape`, prioritaire sur dropdowns/drawers/sidebar).

Les boutons SVG/PNG sont repris dans la lightbox (mêmes fonctions d'export,
sur le clone). À la fermeture, le clone est purgé (pas de gros SVG résident).

**Généralisation image (lot A3-2)** : le cœur pan/zoom/fermeture (agnostique
du contenu depuis l'origine — il transforme `_lbCanvas`, peu importe ce qu'il
contient) est resté inchangé. Extraction mécanique :
`openLightboxWith(contentEl, w, h, rawName, mode)` factorise le
dimensionnement/affichage/fit communs ; `openMermaidLightbox` (diagrammes,
`mode:'mermaid'`) et deux nouveaux appelants portent chacun leur construction
de contenu :

- `openAttachmentLightbox(record)` — pièce jointe de bulle envoyée (clic
  vignette, cf. `docs/storage.md` §A3-1) : `<img>` sur le record du cache
  session (mêmes bytes que `resolveAttachmentThumb`, déjà downscalés
  ≤1536px — pas de résolution « pleine taille » distincte), dimensions
  `record.w`/`record.h` (champs figés du schéma attachment).
- `openToolImageLightbox(imgEl)` — image modèle inline (`.tool-block-img`,
  résultat d'outil éphémère, `renderToolBlock`) : clic direct sur l'`<img>`
  déjà rendu (closure posée à la création, pas de handler global — élément
  créé par `createElement`) ; dimensions lues sur l'élément
  (`naturalWidth`/`naturalHeight`, pas de schéma figé ici, contenu jamais
  persisté).

La barre d'actions (`.mermaid-lightbox-actions`) est construite **une seule
fois** (pas de refonte du singleton) : boutons SVG/PNG et bouton unique
« Télécharger » (icône `ICON_DOWNLOAD`, même tracé que `.code-dl`) coexistent
dans le DOM, togglés via `hidden` selon le mode — `openLightboxWith` masque
SVG/PNG et révèle Télécharger en mode `'image'` (et inversement). Les
closures SVG/PNG restent posées mais inertes (cachées) en mode image ; la
closure du bouton Télécharger est reciblée (`onclick` réassigné) à chaque
ouverture vers le download du contenu courant (`downloadFile`, direct depuis
le record ou reconstruit depuis le `src` data-URI pour le mode outil).
Téléchargement d'une image = **exclusivement** ce bouton (le clic simple sur
la vignette/l'image ouvre la lightbox, ne télécharge jamais).

## Diff lisible (blocs ```diff et carte d'approbation `local`)

Un bloc ```` ```diff ```` (ou `patch`, `isDiffLang`) qui contient au moins une
ligne ajoutée ou supprimée est rendu en diff lisible par `renderDiffView`
(ui.js), appelé par `decoratePre` : la vue `.diff-view` vit DANS le `<pre>`,
comme `.mermaid-view`, et `.diff-rendered` masque le `<code>`. Le `<code>`
reste l'unique source : copier, télécharger, export et conversion `.md` rendent
le diff BRUT, en-têtes compris (il doit rester applicable par `git apply`).
L'export HTML et la conversion `.md` → HTML rendent la même vue, en HTML pur
lisible sans JS : `decorateExportPre` (export.js) appelle `renderDiffView`, et
`EXPORT_CSS` porte une copie des règles `.diff-rows`/`.diff-view` (feuille
figée, cf. `docs/exports.md`), sans la hauteur bornée du fil. Un bloc `diff` sans
changement reste tel quel, sous Prism. Téléchargé, un bloc `diff` ou `patch`
garde son extension (`LANG_TO_EXT`, et la table `EXT` d'`EXPORT_SCRIPT`).

**Inspecteur d'appel** (`docs/tools.md`) : le résultat d'un `git_diff` d'un
serveur `local` (ack marqué `localGitDiff` à l'appel) est rendu en diff lisible,
l'en-tête du serveur au-dessus et ses notices de pagination `[…]` dessous
(`localGitDiffParts`) : collée au diff, une notice après un hunk coupé par la
pagination passerait pour une ligne hors compte et effacerait les numéros. Une
écriture de fichier (`write`, `edit`, `move`, `delete`) gagne une section
« Diff » : le diff du `_meta` du résultat, gardé sur l'ack (`localDiff`,
`localDiffOf`), sa notice de coupe en mention (`localCardDiff`).

**Indépendant de la bascule « coloration syntaxique ».** Décision du
2026-12-16 : la couleur porte le sens d'un diff, elle n'est pas une
coloration de syntaxe. `renderDiffView` ne lit donc jamais `highlightEnabled`.

**Analyse : `parseUnifiedDiff` (utils.js, pur).** Les en-têtes techniques
(`diff --git`, `index`, modes, `similarity`, `rename from/to`, `---`/`+++`)
sont fondus en UNE ligne de fichier par fichier : nom sans les préfixes `a/`
`b/` (retirés seulement s'ils vont par paire), statut nouveau, supprimé ou
renommé. Les `@@` deviennent des séparateurs qui ne gardent que le contexte de
fonction de git ; celui qui ouvre un fichier sans contexte est omis. `\ No
newline at end of file` et `Binary files … differ` deviennent des notes
traduites (`buildDiffRowEls`).

**Numéros de ligne seulement si les comptes des `@@` tiennent.** Un modèle
qui recopie ou écrit un diff se trompe souvent sur ces comptes, et des numéros
déduits seraient faux sans que rien ne le montre. Au premier hunk qui contient
plus ou moins de lignes que son en-tête n'en annonce, plus aucun numéro dans
tout le bloc : les couleurs restent. Exception voulue : un DERNIER hunk
inachevé en fin de texte garde ses numéros, ceux des lignes affichées étant
justes ; sans elle, la gouttière clignoterait pendant le streaming à chaque
hunk en cours d'écriture. Sans aucun `@@` (lignes `+`/`-` écrites à la main),
classement au premier caractère, jamais de numéros.

**Rendu : `buildDiffRowEls` (ui.js), partagé avec la carte d'approbation
d'un serveur `local`** (`buildLocalDiffEl`, mcp-local-card.js, `docs/mcp.md`
point 28), qui omet la ligne de fichier quand il est seul (`hideLoneFile`) :
le chemin est déjà en tête de carte. Lignes `ln ln-<kind>` dans un
`.diff-rows` (chat.css) qui prend la largeur de sa plus longue ligne ; teintes
mélangées sur `--diff-base` (fond du code dans le fil, `--surface` dans la
carte) pour rester opaques, la gouttière étant collante au défilement
horizontal ; gouttière et signes non sélectionnables (une sélection à la souris
ne ramasse que le texte) ; pas de ligatures. `--diff-w` = chiffres du plus
grand numéro.

**Streaming.** `decoratePre` reconstruit la vue du bloc en cours à chaque
frame, comme son `<pre>` ; `.diff-view` est dans `INNER_SCROLL_SELECTOR`, son
défilement interne est donc reporté d'une frame à l'autre.

## Hauteur bornée des blocs de code

Un bloc de code du fil ne dépasse jamais **80% de la hauteur de lecture** : au
delà, il défile en interne. Sans cette borne, un dump de plusieurs milliers de
lignes repousse la suite de la conversation si loin qu'il faut traverser tout le
bloc au scroll pour la rejoindre. C'est le même parti que l'inspecteur d'appel
d'outil, qui bornait déjà les siens (`.inspect-body pre code`, 300px, cf.
`docs/tools.md`) — le fil s'aligne dessus.

Trois points à connaître avant d'y toucher (règle dans `chat.css`, avec le même
raisonnement en commentaire) :

- **La borne est sur le `<code>`, pas sur le `<pre>`.** `.code-head` (langue,
  copier, télécharger, toggle mermaid, aperçu) vit *à l'intérieur* du `<pre>` —
  un `<pre>` scrollable emporterait l'en-tête hors de vue dès la première ligne
  défilée, c'est-à-dire précisément quand le contenu est assez long pour qu'on
  ait besoin de ses boutons. Sur le `<code>`, l'en-tête reste épinglée et seul
  le contenu défile. Même contrainte, mêmes conséquences que pour la vue
  mermaid, logée dans le `<pre>` pour la même raison (cf. « Cycle de rendu »).
- **`overflow: auto`, pas `overflow-x`.** La règle partagée n'ouvrait que l'axe
  horizontal ; une hauteur bornée sans scroll vertical couperait le contenu.
- **La hauteur de lecture n'est pas une fraction de `vh`.** `.messages` est un
  flex-1 entre la topbar (52px, fixe) et le composer, donc sa part du viewport
  mesure de 64% à 84% selon la taille de fenêtre — d'où
  `calc(0.8 * (100vh - 218px))`, qui retranche le chrome, plutôt qu'un `80vh`
  qui déborderait sur les petites fenêtres. Le composer étant *variable* (53 à
  227px selon la saisie), on se cale sur sa hauteur **au repos**, délibérément :
  son agrandissement est éphémère, il dure le temps d'une frappe — le moment
  précis où l'utilisateur ne lit pas le bloc de code. Le suivre demanderait un
  ResizeObserver réévalué à chaque caractère pour ajuster une hauteur que
  personne ne regarde alors. Quand il grandit, le bloc occupe un peu plus de 80%
  de la zone rétrécie, jamais la totalité.
- **Rien n'est ajouté pour signaler la coupure** (pas de dégradé de bas) : la
  barre de défilement verticale du bloc est déjà ce signal, et c'est
  l'affordance que le navigateur fournit pour exactement ça.

**L'export HTML standalone ne borne pas**, et c'est délibéré : un fichier
exporté est un document qu'on lit en défilant la page entière et qu'on imprime,
sans composer à préserver — une boîte à scroll interne y couperait le code au
lieu de le rendre atteignable. `EXPORT_CSS` porte donc sa propre copie de la
règle partagée, sans `max-height` (feuille figée, cf. `docs/exports.md`).

## Débordement des grands tableaux (« planche »)

Un tableau de synthèse a souvent plus de colonnes que la largeur de lecture n'en
accepte, et le comprimer jusqu'à l'illisible sert moins que de le laisser sortir
de la colonne. Il prend donc la largeur dont il a besoin et se recentre par
**débordement symétrique**, jusqu'à une gouttière de chaque côté ; au-delà il se
fige et défile sur place.

**Deux étages, et la scission est le cœur du mécanisme.** Le PORTEUR
(`.table-bleed`, posé par `wrapWideTables`/`ui.js`) élargit la boîte par des
marges négatives égales et porte l'`overflow-x` ; le TABLEAU se centre dedans et
reste en `display: table`. Le scroll ne peut PAS être porté par le `<table>` :
il exigerait `display: block`, qui détruit le contexte de formatage tabulaire
(colonnes dimensionnées sans tenir compte de leur contenu, texte coupé sans
rien à défiler pour le rattraper). Le raisonnement fin, les valeurs et les
symptômes payés sont dans les commentaires de `chat.css` — ils sont la
référence, cette section en donne la carte.

**Aucune mesure au rendu, aucun seuil JS.** `wrapWideTables` enveloppe toujours,
et c'est le CSS seul qui décide si le débordement offert est consommé
(`width: fit-content` sur le tableau). Rien n'est donc à ré-exécuter au
redimensionnement de la fenêtre, au changement de cran de colonne, ni au
basculement du réglage ci-dessous.

**Le levier unique est `--table-bleed`**, la custom property que le porteur
déclare sur lui-même. Tout ce qui veut annuler le débordement le remet à `0px`
sur le porteur — et sur le porteur, jamais sur un ancêtre : une valeur héritée
ne bat pas une déclaration portée par l'élément. Trois consommateurs :

- **Le réglage « Élargir les grands tableaux »** (Réglages › Conversation, défaut activé) :
  `applyWideTables` (ui.js) pose `data-wide-tables="off"` sur `<html>` — même
  forme qu'`applyPalette`/`applyMotion` — et `html[data-wide-tables="off"]
  .table-bleed` neutralise. Auto-persisté par `onToggleWideTables`
  (modèle `selectTheme`). Ré-appliqué par le récepteur de synchro
  multi-onglets, qui reflète aussi la case (la modale peut être ouverte chez le
  pair).
- **Les bulles utilisateur** (`.msg.user .bubble .table-bleed`) et **les comptes
  rendus d'agent** (`.agent-result-box .table-bleed`) : **inconditionnels**, sans
  rapport avec le réglage. Une bulle et une boîte de rapport sont des cadres
  DESSINÉS (fond, bordure) ; un tableau qui en sort passe par-dessus, ce qui n'a
  pas de sens. Le réglage arbitre si un tableau peut sortir de la *colonne de
  lecture*, pas s'il a le droit de sortir d'un cadre. Les deux exigent
  `min-width: 0` sur toute la chaîne flex, faute de quoi chaque maillon
  s'élargit pour accueillir le tableau au lieu de le laisser défiler.

**L'export HTML porte les mêmes règles, par PORTAGE et non par propagation** :
`EXPORT_CSS` est une feuille figée (piège 22), les deux jeux évoluent séparément
et une correction ici se reporte là-bas à la main. Deux différences assumées :
les bornes se calculent sur le viewport et `.export-body` (pas de sidebar, pas
de `--col`, pas de container query), et le réglage y est **figé au moment de
l'export** — `buildExportHtml` reçoit `wideTables` et pose l'attribut sur
`<body>`, faute de pouvoir toucher `<html>` (l'absence de `data-theme` y est un
contrat, cf. `docs/exports.md`). Un fichier exporté n'a pas de réglages : il
garde l'état du moment.

## Rendu pendant le streaming (par blocs)

`streamInto` rend la réponse en cours par fenêtres de ~90 ms. Il réécrivait tout
le `.body` à chaque fenêtre : chaque nœud était recréé, donc une sélection de
texte sautait, et le défilement interne des blocs de code bornés et des porteurs
de tableau (`.table-bleed`) revenait à zéro. Remarqué en usage réel.

**Principe.** `renderStreamBlocks` (ui.js) passe par `marked.lexer`, puis rend
chaque token de premier niveau séparément (`marked.parser` sur une liste d'un
seul token, qui porte les `links` de la liste complète). L'état de vue
(`_streamBlocks`, WeakMap clefée par le `.body`) retient pour chaque bloc son
`raw` et les nœuds qu'il a produits. Les blocs dont la source n'a pas bougé sont
GARDÉS, nœuds compris ; seuls les autres sont remplacés — en pratique le dernier.
Le décompte vient du pur `streamBlockKeepCount` (utils.js).

- **Comparer la source, jamais supposer figé ce qui précède le dernier bloc.**
  Un bloc peut être requalifié après coup (paragraphe devenu titre setext,
  en-tête devenu tableau, liste qui s'allonge) : son `raw` change, il est re-rendu.
  Seule dépendance non locale : une définition de lien en référence arrivée plus
  bas. D'où la signature `links`, dont tout changement invalide l'ensemble.
- **Pas de conteneur par bloc.** Les nœuds sont enfants directs du `.body`, comme
  dans un rendu d'un seul tenant : le CSS n'a pas à connaître le découpage.
- **Nœuds relevés APRÈS `decoratePre`.** `wrapWideTables` y déplace chaque
  `<table>` dans un porteur `.table-bleed`, qui devient l'enfant direct du `.body`
  (`bodyChildOf`). Retenir le `<table>` brut invalidait l'état à la frame suivante,
  si bien que tout était re-rendu à chaque frame dès qu'un tableau existait. Ce
  défaut, invisible aux tests purs, a été attrapé par le Playwright ci-dessous.
- **État jeté dès que ses nœuds ne sont plus dans le `.body`** (finalize,
  rebranchement sur une autre bulle) : on repart de zéro. Ce contrôle est vrai à
  vide sur un état sans nœud : un tour qui n'a streamé que des blancs (« \n\n »
  avant des tool_calls, un seul token `space`, rendu vide) le passait, et le
  patienteur restait figé au-dessus du texte du tour suivant. `startWaiter`, qui
  réécrit le `.body`, jette donc l'état lui-même. Playwright :
  `.claude/skills/run-miaou/verify-waiter-after-blank-tour.mjs`.
- **Options de marked fusionnées explicitement** (`{...marked.defaults, breaks}`) :
  contrairement à `marked.parse`, `marked.lexer`/`marked.parser` (12.0.0) prennent
  les options telles quelles, et `{ breaks: true }` seul perd GFM (plus de tableaux)
  et le renderer de code posé par `marked.use`. Vérifié sur la source de marked.
- **Coloration des seuls nœuds neufs.** Prism réécrit le contenu du `<code>` qu'il
  colore, donc recolorer un bloc gardé y détruirait la sélection. `decoratePre`
  est déjà idempotent (il ne touche que les `<pre>` sans `.code-head`).
- **Défilement interne reporté.** Sur les nœuds remplacés, `scrollTop`/`scrollLeft`
  des boîtes `pre > code` et `.table-bleed` sont relevés dans l'ordre du document,
  puis réappliqués aux boîtes neuves : le bloc en cours d'écriture est justement
  celui qu'on fait défiler pour le lire.
- **Sélection sur un bloc à remplacer → rendu DIFFÉRÉ.** Le timer se réarme sans
  peindre ; rien n'est perdu, le texte continue de s'accumuler dans
  `gen.partialContent`, et le rendu rattrape au relâchement de la sélection. Une
  sélection limitée aux blocs gardés ne diffère rien.

**Finalisation par le même chemin.** Un rendu d'un seul tenant dans
`finalizeAssistant` ferait perdre, à la toute fin, la sélection que le streaming
vient de préserver. Elle appelle donc `renderStreamBlocks` en mode `force` (jamais
différé) et sans caret. Le résultat est identique à `renderMd` : le parser de marked
rend chaque token de premier niveau indépendamment, ce qui a été vérifié sur marked
12.0.0 (titres, tableaux, listes, liens en référence, fence non fermée). Une seule
exception : un bloc HTML brut peut ouvrir une balise qu'un bloc suivant referme, et
assaini seul par DOMPurify, il ne se recolle pas. `noHtml` fait alors retomber la
finalisation sur le rendu d'un seul tenant. Pendant le streaming, ce décalage est
toléré parce que transitoire. `highlightUncolored` recolore les blocs gardés restés
sans token Prism (grammaire chargée trop tard par l'autoloader), et eux seuls.
Mermaid reste réservé à la finalisation (cf. « Cycle de rendu »).

**Raisonnement.** Même symptôme, plus simple : `renderReasoningNow` ajoute un nœud
texte quand le raisonnement ne fait que se prolonger (`appendOnlySuffix`, utils.js)
et ne réécrit `textContent` que sinon.

## Encadrés `> [!NOTE]` (alertes à la GitHub)

Une citation dont la première ligne est `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`,
`[!WARNING]` ou `[!CAUTION]`, **seule sur sa ligne** et sans égard pour la casse,
se rend en encadré : bordure, glyphe et titre français dans la teinte du type,
texte à la couleur du corps. Une citation où du texte suit le marqueur sur la
même ligne reste une citation ordinaire, comme sur GitHub.

**Un seul point de branchement** : un override `renderer.blockquote` dans le
`marked.use` de `ui.js`, à côté de celui des fences. Tous les chemins
string→HTML utilisent la même instance `marked` : `renderMd`, `renderUserMd`, le
rendu par blocs du streaming (qui fusionne `marked.defaults`), l'export HTML et
la conversion `.md`. La reconnaissance est le pur `splitCalloutQuote` (utils.js),
qui travaille sur le HTML **intérieur** que marked 12 passe au renderer, sous
les trois formes relevées sur la bibliothèque : marqueur suivi de `<br>`
(`breaks: true`, écran), de `\n` (`breaks: false`, conversion `.md`), ou fermant
son `<p>` (ligne `>` vide, liste juste dessous). Les libellés sont dans
`CALLOUT_TITLES`, repris de la doc GitHub francophone. La sortie passe toujours
par `sanitizeHtml` (piège 21) : le renderer n'ajoute que des classes, jamais de
SVG.

**Couleurs** : tokens `--callout-<type>`, teintes fixes de GitHub en couple
sombre (base.css) / clair (theme-light.css), **hors palette** : le bleu de
« Remarque » se confondrait sinon avec l'accent de la palette bleue. Ils sont
dans `THEME_TOKENS` (export.js), donc la bascule de thème de l'export les suit.

**Glyphes** : Octicons 16 px (MIT) en data-URI, posés en masque `currentColor`
sur le `::before` du titre. Un caractère Unicode prendrait sa taille dans la
police de repli.

**Export** : les règles sont recopiées dans `EXPORT_CSS` (piège 22). Toute
retouche de `chat.css` sur `.callout` est à reporter à la main.

**Doctrine** : quelques phrases en fin de `CODEBLOCK_DOCTRINE` (v7). La liste des
types y est rédigée en prose ; elle doit suivre `CALLOUT_TITLES`.

## Formules LaTeX

`$…$`, `\(…\)` (dans la ligne), `$$…$$`, `\[…\]` (à part). Reconnues par deux
extensions `marked` (`MATH_MARKED_EXTENSIONS`, ui.js) posées sur l'instance
commune : fil, bulle utilisateur, streaming, export HTML et conversion `.md` en
héritent. Une passe sur le texte avant `marked` devrait refaire l'analyse des
blocs et des extraits de code ; une extension ne voit jamais l'intérieur d'un
code.

**Dans le doute, ce n'est pas une formule.** Les purs `matchMathBlock` et
`matchMathInline` (utils.js) refusent :

- un `$` ouvrant suivi d'une espace, ou collé à ce qui le précède (« 5$ »,
  « US$ ») ; un `$` fermant précédé d'une espace ou suivi d'un caractère de mot ;
- un contenu qui se lit comme de la prose (`looksLikeProse`) : un mot, sans
  commande ni indice ni signe égal. « $20 (environ 18$ », `\[note\]` ;
- `\[1\]` : des crochets échappés, pas une équation ;
- une formule que coupe une ligne vide.

Prix de la règle : `$2 sin x$` sans antislash n'est pas rendu.

**Temml, en MathML**, chargé du CDN à la première formule (`ensureTemml`). Pas
KaTeX : son rendu HTML exige ses fontes et sa feuille, qu'un export autonome
devrait embarquer. Le MathML est dessiné par le navigateur avec la fonte
mathématique du système (Cambria Math, STIX Two Math). `trust: false` : ni lien
ni image depuis une formule, et la sortie repasse par `sanitizeHtml`.

**Le porteur ne change pas.** `<span class="math" data-tex>` montre la source,
puis reçoit le MathML et perd `data-tex` (`renderMathUnder`) : le rendu par blocs
du streaming suit ses nœuds par identité. Temml chargé, le MathML sort
directement du renderer. Formule invalide : sa source, dans un `<code>`. CDN
injoignable : la source reste en texte, et le rendu suivant retente.

**Bulle utilisateur** : `renderUserMd` échappe `&` et `<` avant `marked` ; la
formule est rendue depuis sa source d'origine (`mathDecode`).

**Feuille de style** : celle de Temml est lue avec la bibliothèque, pas recopiée
dans le dépôt. L'export la reprend (`mathCssForExport`) sans sa fonte distante, et
seulement s'il contient une formule. `MATH_BASE_CSS` porte le peu qui est à nous,
pour l'écran et l'export à la fois : rien à recopier dans `EXPORT_CSS`.

**Doctrine** : un paragraphe en fin de `CODEBLOCK_DOCTRINE` (v8) dit au modèle
qu'une formule s'affiche et avec quels délimiteurs. Il n'en cite que deux des
quatre reconnus, et reprend les refus de `matchMathInline` (pas d'espace contre
les `$`, un prix reste du texte) : les garder alignés.

**Limite** : dans un tableau, un `|` dans une formule coupe la cellule (écrire
`\vert`).

## Tests

- QuickJS (`tests/test-math.js`) et `verify-math.mjs` : formules.
- QuickJS (`tests/test-utils.js`) : `isMermaidLang`, `mermaidThemeFor`,
  `sanitizeMermaidSource`, `isPreviewableLang`, `buildPreviewSrcdoc`,
  `diagramImageName`, `streamBlockKeepCount`, `appendOnlySuffix`,
  `splitCalloutQuote`, `isDiffLang`, `parseUnifiedDiff` — les seuls
  helpers purs. Le diff lisible à l'écran (couleurs, gouttière collante,
  copie brute) se vérifie à la main : `docs/manual-tests.md`, section « Diff
  lisible ». Le rendu par blocs lui-même (DOM, sélection, défilement) se
  vérifie à la main : `docs/manual-tests.md`, section « Rendu pendant le
  streaming ». Le rendu, le toggle, le thème, l'iframe, la lightbox et le
  canvas PNG sont du **territoire manuel** : `docs/manual-tests.md` tests 71
  à 84.
- Playwright : `.claude/skills/run-miaou/verify-thread-code-maxh.mjs` mesure la
  borne au **runtime**, à plusieurs viewports — c'est la seule façon de la
  vérifier, puisqu'elle est un `calc()` dépendant de la hauteur de fenêtre et
  non une valeur qu'on puisse lire dans la feuille. Il asserte les deux moitiés
  de la règle ensemble : le contenu long défile **dans** sa boîte, et
  `.code-head` reste visible — c'est le point que porterait à faux une borne
  posée sur le `<pre>`, et qu'une assertion sur la seule hauteur ne verrait pas.
  L'inspecteur garde sa propre borne (300px), vérifiée du même coup.
- Playwright : `.claude/skills/run-miaou/verify-wide-tables.mjs` couvre le
  débordement des tableaux — gate du réglage à l'écran, borne inconditionnelle
  des bulles utilisateur, et les deux dans l'export HTML **réellement ouvert**
  (seule façon de vérifier que la feuille figée porte bien le portage). Il
  mesure la géométrie du **PORTEUR**, jamais celle de la `<table>` : une table
  qui défile dans son porteur rend une boîte de mise en page plus large que ce
  qui est peint, si bien qu'une assertion sur la table rougit alors que le rendu
  est correct (payé en écrivant le script). Il lit aussi la valeur résolue de
  `--table-bleed`, qui dit *lequel* des consommateurs a agi là où une géométrie
  seule laisse la question ouverte.
- Playwright : `.claude/skills/run-miaou/verify-stream-blocks.mjs` couvre le
  rendu par blocs pendant le streaming. Il vérifie les points suivants :
  - un bloc terminé garde le même nœud et sa sélection ;
  - une sélection sur le bloc en cours diffère le rendu, qui rattrape au
    relâchement ;
  - le défilement d'un bloc de code remplacé est reporté ;
  - le `scrollLeft` d'un tableau terminé est conservé ;
  - la finalisation garde la sélection et rend la même chose que `renderMd`, après
    normalisation de la coloration Prism (asynchrone, et elle pose un `tabindex`
    sur le `<pre>`) ;
  - le raisonnement garde sa sélection pendant qu'il s'allonge.
- Fixtures : `.claude/skills/run-miaou/seed-fixtures.js` seed-23 (bloc mermaid valide avec
  `filename=flux-oauth.mmd` — exercice du nommage d'export E3 — + bloc
  invalide + bloc bash de contrôle) et seed-24 (page HTML avec script sondant
  `localStorage`, SVG avec `<script>` embarqué, bloc xml de contrôle).
