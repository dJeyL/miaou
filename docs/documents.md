# Documents natifs (`docs__*`) — lot V

MIAOU ouvre seul cinq formats de document, sans serveur compagnon : archive zip,
PDF, classeur Excel, document Word, présentation PowerPoint. Ce fichier décrit
ce que chaque outil rend, comment chaque format est lu, et où vit quoi dans le
code. Le **registre** des quatre outils (`docs__list`, `docs__extract`,
`docs__read`, `docs__pack`) reste dans `docs/tools.md`, avec les autres.

## Où vit le code (lot V-7)

Le domaine a reçu son fichier au lot V-7 : `src/js/docs.js`, inséré dans
`JS_ORDER` juste après `utils.js` et avant tous ses consommateurs. Il porte le
sniff de type aux octets, les fonctions pures de chaque format, les lecteurs qui
pilotent les bibliothèques lazy-loadées, la table `DOC_READERS` et les
descripteurs de bibliothèque.

**La ligne de partage avec `utils.js`** — à tenir, c'est le seul vrai coût du
découpage :

| Fichier | Ce qu'il porte |
|---------|----------------|
| `docs.js` | le zip et les formats de bureautique **comme DOCUMENTS** — ce qu'on ouvre pour en lire le contenu |
| `utils.js` | le zip **comme MÉCANIQUE DE CONTENEUR** — `parseZipCentralDirectory`, `isZipSlipPath`, `decideZipMemberExtraction`, `zipMemberMime`, `zipMemberBaseName`, `buildZipMemberName`, `validateZipPlan`, `normalizeArchiveName`, `sniffBackupFormat` |

Ces primitives restent dans `utils.js` parce que **le lot V n'en est qu'un
consommateur parmi d'autres** : `docs__pack` (V-2) écrit des archives, l'export
de sauvegarde (V-3) en fait des sauvegardes, et ni l'un ni l'autre ne lit un
document. `decideZipMemberExtraction` en particulier a servi hors de son chemin
d'origine sans adaptation — la ranger sous « documents » démentirait ce que V-3
a établi.

**Test décisif pour toute fonction future** : *« si le lot V n'existait pas,
cette fonction aurait-elle encore une raison d'être ? »* Oui → `utils.js`.
Non → `docs.js`.

**L'invariant de dépendance, formulé exactement** (relecture 2026-08-29) :
**aucune fonction restée dans `utils.js` n'appelle une fonction de `docs.js`.**
C'est ce sens-là qui est gardé, et c'est lui qui empêche le découpage bâclé que
le PLAN V-5 redoutait — deux fichiers en amont l'un de l'autre, pire que l'état
d'avant. Il se vérifie par grep, et il est vérifié : zéro occurrence. **Refaire
ce contrôle à chaque ajout.**

Ce n'est **pas** « `docs.js` n'appelle que `utils.js` ». Le domaine s'appuie sur
des fonctions déclarées **plus bas** dans `JS_ORDER`, toutes depuis des corps de
fonction (runtime, après chargement complet) — c'est légal et voulu :
`toolFailIn`, `toolSink` et `docsUnsupportedFormatMessage` (`tools.js`),
`humanSize` (`resources.js`), les lazy-loads `ensure*` et — depuis le lot AD —
les entrées du worker de parsing `parseXlsxInWorker`/`parseDocxInWorker`
(`ui.js`). Un grep
« `docs.js` ne cite aucun symbole aval » sortirait donc **rouge sans qu'il y ait
la moindre régression** : ne pas le lire comme tel.

C'est aussi ce qui justifie que `docsUnsupportedFormatMessage` soit **restée
dans `tools.js`** : elle lit le registre MCP (`findDocsInflationTool`) et répond
à « quel outil serveur est branché ? », pas à « comment lire ce document ? ». La
raison est le **domaine**, pas un interdit d'appel — `docs.js` l'appelle bien.

Ce que `docs.js` **ne porte pas**, délibérément : les schémas d'outils `docs__*`
(le registre `TOOLS` est une liste unique, elle ne se fragmente pas par
domaine), `DOCS_DOCTRINE` (aux côtés des autres doctrines de
`ROOT_SYSTEM_PROMPT`), et les lazy-loads CDN (`ui.js`, où vivent **tous** les
lazy-loads du projet — Mermaid, Prism, QuickJS). Le **worker de parsing** du lot
AD y vit aussi, et pour la même raison : c'est un lazy-load de plus, qui charge
SheetJS et mammoth par `importScripts`.

## Le parsing lourd tourne dans un Web Worker (lot AD)

**Le problème était un GEL D'UI, pas une lenteur.** Un `.xlsx` de ~30 Mo déposé
dans une bibliothèque d'Espace figeait l'onglet assez longtemps pour que le
navigateur propose de tuer la page : rien ne se peignait, rien ne se cliquait.

| Format | Fixture | Gel avant | Gel après | Décision |
|---|---|---|---|---|
| xlsx | 37,9 Mo | **5 731 ms** | 18 ms | porté en worker |
| docx | 3,3 Mo | **493-725 ms** | 18 ms | porté en worker |
| pptx | 19,9 Mo | 59 ms | — | **laissé en main thread** |

Le worker ne fait **pas gagner de temps** (+2 à +6 % de coût total, dont ~50 ms
d'`importScripts` par worker créé). Ce qu'il achète, c'est que l'UI reste
vivante. Deux conséquences qui dépassent le confort : une **génération en vol**
(piège 28) se figeait avec l'UI — le lot T a dépensé beaucoup d'énergie à rendre
les générations non bloquantes, et un parsing main-thread de 5,7 s était une
régression architecturale par le côté ; et **le Stop ne pouvait rien**, `XLSX.read`
n'étant pas préemptible. Le worker rend l'interruption possible (`terminate()`),
capacité **non câblée** dans ce lot, délibérément.

**Le worker renvoie la matrice extraite et bornée, JAMAIS le workbook.** Mesuré :
`postMessage` d'un workbook SheetJS complet coûte 1 248-1 398 ms de gel. Le
renvoyer transformerait un gel de 5,7 s en un gel de 1,3 s — un worker à moitié
raté **dont personne ne verrait qu'il l'est**, puisque le symptôme passerait de
« le navigateur s'inquiète » à « ça rame ». D'où un message **par opération**
(`list` / `read` / `describe`) : les trois consommateurs xlsx tirent des choses
différentes du même classeur, et chacun dit ce qu'il veut extraire.

**Cinq points d'entrée, pas deux — c'est le piège du lot.**
`describeXlsxForLibrary` appelait `lib.read` **directement**, sans passer par
l'ouvreur, et tourne **au moment où l'utilisateur dépose le fichier**. Porter les
seuls ouvreurs aurait laissé le gel intact au geste même qui a produit le rapport
d'origine.

**Les purs sont injectés depuis leur SOURCE VIVE** (`DOC_WORKER_PURES`, ui.js),
par `Function.prototype.toString()` concaténé — jamais recopiés : deux copies
divergent et les tests QuickJS ne couvriraient que l'une. `strip_js_comments`
blanchit les commentaires en préservant lignes et structure, donc la source
injectée (celle du **bundle**, car `toString` rend le texte tel qu'il a été parsé)
reste du JS valide — vérifié à l'exécution, pas déduit.

> **PRÉCONDITION que ce mécanisme impose au domaine :** ces fonctions forment un
> **graphe clos** — chacune n'appelle que ses pairs, aucune constante de module,
> aucun global applicatif. Une seule référence extérieure ajoutée à l'une d'elles
> casserait le worker **silencieusement à l'exécution**, en `ReferenceError` loin
> de sa cause. `verify-docs-worker.mjs` garde cette propriété en comparant le
> résultat du worker à celui du main thread.

`parseSheetSelector` fait partie du graphe injecté : il a besoin de
`wb.SheetNames`, qui ne sort plus du worker. Le faire remonter pour décider côté
principal imposerait un **second parsing** du classeur, soit exactement le coût
que le lot supprime.

**Le buffer est COPIÉ, jamais transféré.** `postMessage(buf, [buf])` éviterait la
copie de 30 Mo mais **détache** `u8` côté appelant — or `readXlsxDocument` le
réutilise après le parsing, pour `xlsxImageAnchors`. Corollaire de vocabulaire :
le commentaire d'`ensureSheetJs` dit que **SheetJS** ne détache pas le buffer,
ce qui reste vrai ; *nous* le pourrions.

**Le docx renvoie le HTML, et c'est sûr grâce à `convertImage`** : il remplace
les octets des images par leur **chemin**, donc le HTML reste petit (facteur 11
mesuré sans lui). Sans cette substitution, mammoth encoderait chaque image en
base64 dans le HTML, et son `postMessage` coûterait le gel qu'on vient de
supprimer — le piège symétrique de celui du workbook. `docxMediaIndex` reste en
**main thread** : 8 ms mesurés, et le sortir imposerait de charger fflate une
seconde fois dans le worker.

**Le pptx reste en main thread, et ce n'est pas un oubli.** Son `unzipSync`
**filtré** fait que le coût suit le **texte**, jamais les octets : les médias —
l'essentiel du poids d'un deck — ne sont jamais décompressés. Le porter serait
une **perte** : `DOMParser` n'existe pas en worker, et le prototype du spike a dû
renvoyer les 452 pièces XML brutes pour les parser côté principal, ne déplaçant
que 39 ms d'`unzipSync`. Le commentaire d'`openPptxDocument` porte ce constat
avec ses chiffres, précisément pour qu'un prochain lot ne le porte pas « par
symétrie ».

**Ce qui n'a PAS changé** : les purs restent purs et testés en QuickJS.
`formatXlsxSheet`, `formatDocxListing`, `docxHtmlToBlocks`, `docxSections`,
`partitionXlsxAnchors` restent côté principal — ils travaillent sur la matrice ou
le HTML déjà extraits, jamais sur les octets. Il n'y a **pas** de cap de taille
sur les documents (arbitrage utilisateur) : le worker supprime le gel, il ne
supprime pas le risque d'OOM sur un fichier encore plus gros — il le transforme
en worker qui meurt proprement plutôt qu'en onglet figé.

**Conséquence sur les loaders** : `ensureMammoth` **n'existe plus** (le worker
charge mammoth par `importScripts`, plus rien ne le chargeait dans la page).
`ensureSheetJs` survit comme **instrument de mesure** pour
`verify-xlsx-structured.mjs`, qui charge SheetJS dans la page pour remesurer ses
trois prémisses — et jamais comme chemin de lecture.

**Vérification** : `verify-docs-worker.mjs` (versionné). Il valide **sa propre
sonde** sur un blocage synthétique de 3 000 ms avant de croire ce qu'elle dit —
la première sonde du spike annonçait 18 ms de gel pour 5 872 ms de parsing, parce
qu'elle était coupée avant que le tick en retard ne s'exécute ; un **compte de
ticks** est le contrôle qui démasque ce cas. Il porte aussi un **témoin inversé**
sur le pptx (son gel doit rester *mesurable*, sinon quelqu'un l'a porté) et une
assertion de **forme du payload** (le workbook ne traverse jamais), le temps seul
ne suffisant pas à distinguer un worker réussi d'un worker qui renvoie `wb`.

**Côté tests**, la même frontière : `tests/test-zip.js` couvre la mécanique zip,
`tests/test-docs.js` le domaine documents. Elle était déjà pratiquée depuis V-1,
et c'est elle qui a servi de patron au découpage du code.

## Contexte permanent vs skill système (lot V-7)

Le namespace `docs__` a grossi à chaque sous-lot : quatre outils, cinq formats,
et une doctrine devenue la plus grosse de `ROOT_SYSTEM_PROMPT`. Tout cela était
payé **à chaque tour**, y compris dans les conversations sans le moindre
document.

V-7 applique le split QUAND/COMMENT déjà pratiqué sur `js-eval` :

| | Où | Quoi |
|---|---|---|
| **QUAND** | `DOCS_DOCTRINE` (tools.js) | un fichier binaire joint n'est pas lisible directement ; MIAOU ouvre seul cinq formats (zip, PDF, Excel, Word, PowerPoint) ; le geste est `docs__list` d'abord ; le natif prime sur le serveur ; appeler sans attendre qu'on le demande |
| **COMMENT** | skill système `docs` (`src/system-skills/docs.md`) | la forme du selector format par format, quand passer `as_resource`, comment lire chaque refus, le cas Office-vu-comme-zip, `docs__pack` |

**La liste des cinq formats reste en doctrine délibérément.** C'est le
déclencheur : sans elle, un modèle ne sait pas qu'un `.pptx` s'ouvre, et une
skill qu'il n'a aucune raison de lire ne le lui apprendra pas. La doctrine ne
doit pas devenir un pointeur nu.

**Effet mesuré** — total `docs__*` en contexte permanent : **6 723 → 5 278
caractères**.

| Bloc | Avant | Après |
|------|-------|-------|
| `DOCS_DOCTRINE` | 2 769 | 1 869 |
| schéma `docs__read` | 1 966 | 1 421 |
| schéma `docs__list` | 721 | 721 (inchangé) |
| schéma `docs__pack` | 684 | 684 (inchangé) |
| schéma `docs__extract` | 583 | 583 (inchangé) |

`docs__list` et `docs__pack` n'ont pas été allégés **à dessein** : leurs
descriptions sont du QUAND, pas du mode d'emploi. L'énumération de ce que rend
un listing est ce qui fait qu'un modèle sait quoi en attendre ; la couper
coûterait du réflexe d'appel pour un gain marginal.

Sur `docs__read`, l'allègement a révélé une **duplication** : la description de
l'outil répétait les quatre formes de selector déjà données par le champ
`selector`. Sur les 545 caractères gagnés, la totalité vient de là.

**Le filet qui rend l'allègement sûr** : un selector mal formé est refusé par un
message qui **rappelle la forme attendue** (`parsePageSelector`,
`parseSheetSelector`, `resolveDocxSection` le font tous les trois — garde posée
délibérément en V-4). Un modèle qui appelle sans avoir lu la skill perd un tour ;
il ne se trompe pas silencieusement. C'est le contrat déjà accepté pour
`js-eval`.

**Depuis, la lecture est imposée** : les `docs__*` natifs portent
`requiresSkill: 'docs'` et refusent tant que la skill n'a pas été lue (dans le
fil après la dernière compaction, ou plus tôt dans le même lot d'appels). Le
filet ci-dessus reste utile pour un appel du même lot, écrit sans la skill. Cf.
`docs/tools.md`, « Lecture de skill imposée avant un outil ».

**Aucune constante chiffrée dans la skill** : une skill système n'est pas
rebuild depuis le JS, un cap recopié y dériverait en silence. Les caps se citent
par renvoi — « le message de refus te donne le chiffre », ce qui est vrai de
tous les refus.

**Ce que V-8 y a ajouté** (livré) : le §PDF de la skill a bien été **mis à jour**
plutôt que doublé d'une skill nouvelle — c'était le critère qui avait fait
choisir une skill unique plutôt qu'une par format. Il porte désormais le sommaire
numéroté, `docs__render_page` (une page à la fois, ses trois motifs), et la
consigne sur l'**OCR de mauvaise qualité**. La doctrine, elle, n'a gagné que le
QUAND (trois lignes) : le COMMENT reste dans la skill, le split V-7 tient.

## Ce que chaque outil rend

**Ouverture native d'archives (lot V-1, `docs__*`) :**
- `docs__list(ref)` — liste les membres d'une archive zip désignée par handle
  (`att-N` / `file-<id>` / `res_<id>`) **sans rien décompresser** : le *central
  directory* suffit, donc fflate n'est même pas chargé sur ce chemin. Handler
  **asynchrone depuis V-4** (il était le seul du couple à être synchrone : le
  lazy-load d'un lecteur PDF l'a fait basculer ; `callInternalTool` mappe déjà
  les handlers thenables, la branche zip reste synchrone dans les faits). Rendu
  par `formatZipListing`
  (utils.js, pur) : nom et taille décompressée par membre, nature de l'archive
  (zip brut ou document Office, via `sniffZipOfficeKind`), total décompressé, et
  **mention explicite des membres écartés avec leur motif** (chiffré, chemin non
  sûr) — un membre manquant sans explication fait halluciner le modèle. Un
  membre au-delà du cap est marqué, pas retiré : le listing **décrit**, il ne
  refuse rien.
- `docs__extract(ref, path)` — matérialise **UN** membre en ressource `res_…`
  adressable, consommable par `js__eval`. Handler **asynchrone** (lazy-load
  fflate via `ensureFflate`, ui.js — patron `ensureQuickJs`, échec **propagé**).
  Chaîne : `resolveHandleRecord(ref, ctx)` (**`ctx` explicite**, piège 28) →
  `parseZipCentralDirectory` → `decideZipMemberExtraction` (utils.js, pure) →
  `unzipSync` avec filtre ciblé → `_storeBlock` → **`formatInlineHandleForModel`**.
  Jamais `_makeResourceRef` : un `[resource_ref:…]` vers un record classe
  `'inline'` ré-inlinerait le membre entier au tour suivant (piège 26c).
- **Les cinq refus vivent dans `decideZipMemberExtraction`** (pure, testée),
  prononcés sur le SEUL central directory donc **avant toute allocation** :
  membre introuvable, répertoire, **chiffré**, zip-slip, au-delà de
  `MAX_INLINE_BYTES`. Le refus de cap est un `result` texte **non-`isError`**
  cadré pour que le modèle re-cible dans le tour (doctrine du cap `js__eval`,
  piège 25) — jamais une troncature.
- **La garde de chiffrement est la garde du lot.** fflate **ne détecte pas** les
  membres protégés par mot de passe : il rend des ordures binaires *sans lever
  d'erreur*, que le modèle lirait comme du contenu valide. D'où la lecture
  manuelle du **bit 0 du general purpose flag** dans le central directory
  (`parseZipCentralDirectory`). Ne jamais la retirer au motif que « fflate
  n'a pas planté ».
- **Encodage des noms de membres.** Le format zip en connaît deux, discriminés
  par le **bit 11** du general purpose flag (le même champ que le bit 0 de
  chiffrement, lu une fois) : posé → UTF-8, absent → jeu historique CP437.
  `_zipDecodeName` bifurque dessus. Le repli non-UTF-8 est un décodage
  **octet-à-octet** (« latin-ish »), pas une vraie table CP437 : il est retenu
  parce qu'il est **total et stable** — jamais de U+FFFD. C'est l'enjeu réel,
  et il n'est pas cosmétique : `docs__extract` compare `e.name === path` à
  l'identique, donc un nom décodé en caractère de remplacement serait affiché au
  modèle puis **rejeté au ciblage**, rendant le membre inatteignable. Un accent
  d'archive Windows ancienne s'affiche donc de travers, mais reste extractible.
- **Zip64 non géré, délibérément.** Le nombre d'entrées est lu sur 16 bits et
  l'offset du central directory sur 32 : une archive de plus de 65535 membres
  ou dépassant 4 Go sortirait un listing tronqué. Le cap d'entrée à
  `MAX_INLINE_BYTES` (64 Mo) rend le cas « trop gros » inatteignable ; seul
  « beaucoup de petits membres » le serait, jugé assez improbable pour ne pas
  payer l'EOCD64 (décision Julien, relecture V-1). À rouvrir si un cas réel
  apparaît.
- **Double garde de taille assumée** : `decideZipMemberExtraction` refuse sur le
  `size` du central directory (champ **déclaratif, donc falsifiable**), puis le
  `filter` fflate re-teste `originalSize` avant décompression. Jamais confiance à
  un seul des deux — ce n'est pas un oubli de dédoublonnage.
- **Deux acks par extraction réussie** : `_storeBlock` pousse déjà
  `resource_stored`, `docs__extract` ajoute le sien (précédent `fetch_url`, lot
  Gbis). Signalé, laissé tel quel — « on verra à l'usage ».
- **Le libellé « archive zip » des deux descriptions était daté V-1** (décision
  Julien, consignée dans `00-META.md`). **V-4 l'a élargi** : `docs__list` parle
  désormais de « document » et `docs__read` est né multi-format. `docs__extract`
  garde son libellé « archive », lui : il ne sert qu'aux conteneurs zip (un PDF
  n'a pas de membre à extraire — c'est `docs__read(as_resource)` qui joue ce
  rôle). Invalidation ponctuelle du préfixe KV assumée (piège 16).
- **Cohabitation natif / serveur.** `DOCS_DOCTRINE` est **statique et
  inconditionnelle** : elle ne connaît jamais l'état de branchement MCP (piège
  16 — sinon le prompt système bougerait à chaque connexion/déconnexion). Elle
  aiguille par type (archive et **PDF depuis V-4** → natif ; Office → outil
  serveur *s'il est fourni*), sur le motif à deux blocs de `WEB_DOCTRINE`, la
  conditionnalité
  étant **lue par le modèle**. Le cas dégradé est rattrapé par l'outil :
  `docsUnsupportedFormatMessage(record)` (tools.js, impure par nature) lit
  `findDocsInflationTool()` **au moment de l'appel** et nomme l'outil serveur
  réellement branché, ou dit qu'il n'y en a aucun.
- **Un `.docx` EST un zip** et le natif sait mécaniquement l'ouvrir : il l'ouvre
  donc si on le lui demande, et le sniff Office sert à l'**annoncer** dans le
  listing (« membres XML bruts »). La doctrine oriente malgré tout vers l'outil
  serveur tant qu'il existe, parce qu'il en extrait le texte utile là où le natif
  ne livre que du XML. Filet avant V-5, pas un remplacement.
- **Description automatique d'un fichier de bibliothèque** : pour une
  archive, `extractBinaryFileTextForDescription` (tools.js) bifurque **en amont**
  de `findDocsInflationTool()` et renvoie le listing natif comme texte de
  description — noms et tailles décompressées indicatives, jamais le contenu d'un
  membre. Le chemin garde sa posture : **aucun ack** (l'ingestion peut survenir
  hors conversation, d'où `mcpRpc` et non `callRemoteTool`), dégradé, jamais
  bloquant. Placée avant le chemin serveur pour que MIAOU seul décrive quand même
  ses archives : le `console.warn` du dégradé ne doit pas masquer un format que
  le natif sait traiter.

**Lecture native de PDF (lot V-4, `docs__read`) :**
- **Le type est reconnu AUX OCTETS**, jamais au mime ni à l'extension.
  `sniffDocumentKind(u8, name)` (docs.js, pur) rend `'pdf' | 'zip' | 'docx' |
  'xlsx' | 'pptx' | null` — `%PDF` en tête, sinon `PK\x03\x04` puis délégation à
  `sniffZipOfficeKind`. Le paramètre `name` est en signature mais **ne décide
  rien** : le mime d'un attachment vient du navigateur, celui d'un membre de zip
  d'une table d'extensions, tous deux déclaratifs. Précédent suivi :
  `sniffBackupFormat` (V-3).
- **`DOC_READERS` (docs.js) est la table de dispatch ET la source unique de
  « quels formats MIAOU ouvre-t-il seul ? »**. `docsUnsupportedFormatMessage`
  en dérive son libellé via `nativeDocKinds()` + `formatNativeDocKindsLabel`
  (utils.js, pur) au lieu de le recopier : la formule « ne gère à ce jour que le
  zip » était en dur depuis V-1 et aurait menti au premier format ajouté — or
  c'est le message sur lequel le modèle décide s'il doit chercher un serveur.
- **Le zip est une entrée de la table comme les autres** (`listZipDocument`),
  et les quatre types Office y sont inscrits **explicitement** plutôt que
  laissés en retombée : sans ça, `nativeDocKinds()` ne les annoncerait pas et le
  message de refus mentirait par omission. Le zip n'a l'air d'une exception que
  vu du listing (qui ne charge rien) ; son extraction lazy-load fflate exactement
  comme un PDF charge pdf.js. Ce sont `list` et `read` qui ont des besoins
  différents, pas le zip qui serait d'une autre nature.
- `docs__read(ref, selector, as_resource?)` — lecture **par unité** : `'N'` ou
  `'N-M'`, 1-indexé inclusif, clampé à `[1, total]` **avec notice** quand le
  clamp a lieu (portage du FMT4 serveur : un `'5-100'` sur 10 pages servait
  silencieusement 5-10, et le modèle concluait que le document s'arrêtait là).
  Parsing dans `parsePageSelector` (docs.js, **pur**), qui rend
  `{ok, start, end, notice}` ou `{ok:false, message}` — le serveur *lève*, ici
  on retourne : facture de `decideZipMemberExtraction`, et un pur qui ne jette
  pas reste testable en QuickJS. **Chaque message d'erreur rappelle la forme
  attendue** (le modèle écrit `'page 3'` et se fait refuser — un refus muet
  coûte un tour de plus).
- **Écart assumé au principe « aucune perte de capacité »** (décision 2, le seul
  du lot) : la fenêtre `char_start`/`line_start` du serveur n'est **pas** portée.
  Ce qui est perdu : « lis les lignes 500-800 de la page 3 » en un appel. La
  raison : MIAOU a déjà une pagination fine et plus puissante — `js__eval` — et
  en faire naître une seconde, concurrente, coûterait le portage de
  `_apply_range` (69 lignes denses, quatre notices, le cas « la ligne unique
  dépasse le cap » déjà payé côté serveur en F7). La contrepartie est
  `as_resource` + `js__eval`, en deux appels, sur n'importe quelle taille.
- **`as_resource: true`** range la lecture dans un `res_…` (`text/plain`,
  classe `'inline'`) au lieu de la renvoyer en contexte, nommé par
  `pdfReadResourceName` (docs.js, pur — `rapport.pdf` + pages 2-5 →
  `rapport-p2-5.txt`). Sans lui, la sortie est plafonnée à `JS_EVAL_OUTPUT_CAP`
  et un dépassement est un **REFUS explicite renvoyant vers `as_resource`**,
  jamais une troncature (doctrine du cap `js__eval`, piège 25). Comme
  `docs__extract`, le retour passe par `formatInlineHandleForModel` et
  **jamais** `_makeResourceRef` (piège 26c).
- **Le texte d'une page est reconstitué, pas concaténé.** `getTextContent()` de
  pdf.js ne met **aucun séparateur** entre ses items : un `items.map(it =>
  it.str).join('')` rend deux phrases collées, là où pymupdf rend des sauts de
  ligne — sans traitement, le natif serait **moins lisible** que le serveur.
  `joinPdfTextItems` (docs.js, pur) s'appuie sur `item.hasEOL` (présent en 3.x,
  confirmé sur un PDF réel de 8 pages), avec repli par comparaison d'ordonnée
  (`transform[5]`) dont le seuil se dérive de la hauteur de l'item — une police
  de 6 pt et une de 24 pt ne sautent pas de la même distance.
- **Les pages sans texte sont SIGNALÉES**, jamais rendues comme un blanc
  (`formatPdfRead`, docs.js, pur). Une page vide est presque toujours une page
  **scannée** ; sans notice, le modèle reçoit du vide et conclut que le document
  ne dit rien — le mode de défaillance du zip chiffré de V-1, du silence pris
  pour une réponse. La notice nomme la cause probable, dit que MIAOU ne fait pas
  d'OCR, et demande au modèle de le **dire**. **Depuis V-8 la notice porte une
  ISSUE** et pas seulement un constat : elle renvoie vers `docs__render_page`.
  **Formulée à l'indicatif, jamais « si tu as la vision »** (cf. la section sur
  le rendu image, plus bas) : un modèle n'a pas d'introspection fiable sur ses
  propres modalités, et une condition qu'il ne peut pas évaluer le pousse vers
  la branche prudente. Le repli reste offert, mais sur un fait constatable
  **après coup** (« si tu ne parviens pas à la lire »).
- **Le sommaire porte ses numéros de page (parité rétablie, lot V-8).**
  `getOutline()` de pdf.js rend un arbre dont chaque nœud porte une
  **destination** (`dest`), pas un numéro ; `resolveOutlinePage` (docs.js) la
  résout par `doc.getPageIndex()`, et le listing rend `- p.42 Titre` comme
  `get_toc()` de pymupdf (`mcp_docs/formats.py`). C'était le **seul écart de
  parité du lot V**, resté ouvert de V-4 à V-8 parce qu'un commentaire de
  `listPdfDocument` affirmait l'équivalence exacte avec `get_toc()` — le lecteur
  suivant faisait confiance et passait.
  - **Deux formes de `dest`**, et la seconde n'est pas théorique : un **tableau**
    déjà résolu (le cas courant — 372/372 entrées de `big-toc.pdf`), ou une
    **chaîne** (destination *nommée*) qu'il faut passer par `getDestination()`.
    La fixture `named-dest-toc.pdf` n'a que des nommées, dont deux pointant vers
    un nom absent de l'arbre `/Names`.
  - **Dégradation PAR ENTRÉE, jamais globale** : une destination non résoluble
    laisse `page: 0` sur SON entrée — le titre reste, le préfixe est omis — et
    n'affecte ni les autres ni le listing. `resolveOutlinePage` ne jette jamais.
  - **Aucune borne, et c'est mesuré** : les résolutions partent en un seul
    `Promise.all`, soit **1,4 ms pour 372 entrées** sur trois niveaux
    (spike de mesure du lot V-8, non versionné, 2026-08-29 ; le séquentiel mesuré à 6,5 ms serait lui
    aussi indolore). Une borne « les N premières entrées » avait été envisagée
    puis abandonnée : elle aurait coûté un message de troncature et un sommaire
    hétérogène pour économiser une milliseconde.
  - **Le piège de la coercition**, payé à l'écriture et gardé par un test :
    `Number(null)` vaut `0`, donc un `Math.floor(Number(idx))` naïf transforme une
    destination non résoluble en **page 1**. `outlinePageFromIndex` (pur, testé)
    teste le TYPE d'abord. C'est la raison d'être de son extraction : la fonction
    async n'est pas testable en QuickJS, l'arithmétique l'est.
- **PDF protégé : refus métier, pas erreur technique.** `getDocument` rejette
  avec `PasswordException` — contrairement à fflate sur un zip chiffré, qui rend
  des octets bruts sans rien dire (AUDIT §3, le piège majeur de V-1). C'est
  pdf.js qui nous l'épargne, pas notre vigilance. Posture : ack rouge
  (`ok:false`, lu par `ackIsError`) mais result texte **non-`isError`**, pour que
  le modèle puisse le dire sans que la boucle d'outils soit coupée (piège 25).
- **`ensurePdfJs` (ui.js) résout « pdf.js PRÊT, worker compris »**, jamais « le
  script est chargé » — aucun appelant ne pose `workerSrc` lui-même (même
  contrat qu'`ensureQuickJs`, qui résout le module WASM compilé). Le **worker
  réel en `blob:`** est une décision (1), pas un raffinement : le *fake worker*
  parse en **thread principal** (1 106 ms pour 3 pages au spike), donc des
  dizaines de secondes de gel sur un rapport de 200 pages — pendant lesquelles
  une génération en vol (piège 28) se figerait avec l'UI. Le détour par `blob:`
  est obligatoire (un worker ne se charge pas cross-origin depuis un CDN) et
  reste compatible d'une page `file://`. Coût : +1,09 Mo au premier PDF ouvert.
- **Dépendance GELÉE à `pdfjs-dist@3.11.174`** : pdf.js 4.x et 5.x n'existent
  plus qu'en modules ES (`legacy/` compris, vérifié au spike). La contrainte dure
  MIAOU « pas de modules ES » fige la version sur la dernière UMD publiée. Cette
  branche ne suivra pas l'amont.
- **`data` est passé en COPIE à pdf.js** (`u8.slice()`) : pdf.js **transfère** le
  buffer, et sans copie le record du cache session ressortirait détaché pour tout
  appel ultérieur.

### Le rendu image d'une page (`docs__render_page`, lot V-8)

Un modèle à vision peut lire une page que l'extraction de texte ne donne pas —
page scannée, schéma, graphique, tableau mis en forme, ou texte issu d'un OCR
trop abîmé pour être exploitable. `docs__render_page` rend **une** page en PNG et
la lui montre. Ce n'est **pas de l'OCR** : MIAOU rend, le modèle lit. C'est un
élargissement de périmètre, pas de la parité — `mcp_docs` ne le fait pas non plus.

- **Une page rendue EMPRUNTE LE CHEMIN DES PIÈCES JOINTES, et c'est ce qui fait
  tout tenir.** Le record est créé par `storeAttachment` (donc porteur d'un
  `attId`), l'ack porte `kind: 'attachment_recalled'`, et les pixels partent par
  la file d'injections d'image du tour (`sink.images`) — exactement comme `recall_attachment`. Il n'y a
  qu'**un seul** chemin d'entrée d'image dans le contexte (piège 19), et il est
  adressé par `attId` : `resolveRecallImages` cherche
  `getCachedRecordByAttId(m.attId, m.convId)`. Un `res_…` de classe `binary`
  (`_storeBlock`) n'a pas d'`attId` — ses pixels n'entreraient jamais dans le
  contexte, et l'y faire entrer aurait demandé un **second prédicat de
  ré-injection** à maintenir en parallèle du premier.
- **Ce que ça donne gratuitement** : la persistance byte-stable (piège 17 — le
  message user est réécrit une fois en descripteur figé), la ré-injection aux
  envois ultérieurs, le téléchargement depuis l'ack, la dégradation vision-less
  (`imageDescriptors`), et surtout la **purge de contexte** — au tour suivant il
  ne reste qu'un descripteur léger, pas 1,5 Mo de base64. Sans ce chemin, un
  examen de dix pages laisserait dix images pleine résolution jusqu'à la fin de
  la conversation. (La **vignette et le lightbox** faisaient partie de cet
  héritage jusqu'à la décision d'affichage ci-dessous : le bloc image n'est plus
  posé pour ce producteur, seul l'ack reste.)
- **Deuxième consommateur de `renderPdfPageImage` (lot V-9)** : la description
  d'un PDF **scanné déposé dans la bibliothèque d'un Espace** appelle la même
  fonction, hors de toute conversation et sans passer par le chemin des pièces
  jointes (il n'y a ni `attId`, ni thread, ni ack — l'image ne sert qu'à un
  `silentCompletion` applicatif, jamais au contexte d'une conversation). Ce qui
  reste partagé est le **rendu** : caps, échelles de dégradation, refus explicite
  au-delà de `PDF_RENDER_MAX_B64`. Un second chemin de rendu aurait divergé en
  silence sur ces trois points. Détail du chemin de description :
  `docs/spaces.md`, section « Descriptions de fichiers ».
- **`origin: 'docs_render'` distingue les deux producteurs du même kind**, et ne
  gouverne **que l'affichage** — libellé (`docsRenderAckHead`, docs.js, pur),
  icône (`ICON_IMAGE` vs `ICON_EYE`) et **présence à l'export** (ci-dessous),
  jamais le routage. Le kind reste commun parce que c'est lui que
  `resolveRecallImages` reconnaît. Champ ajouté à `ACK_COPY_FIELDS`.
- **L'image n'est affichée NI à l'écran NI dans l'export.** Une page rendue est
  une **donnée de travail du modèle** : l'utilisateur a déjà le document source,
  et l'image n'existait que pour donner à lire ce que l'extraction de texte ne
  rendait pas. Ce qui reste dans le fil, c'est l'**ack** — son libellé et son
  **bouton de téléchargement** (`ackDownloadTarget` couvrait déjà ce kind, rien à
  ajouter). Poids : une seule page pesait **plus que tout le reste d'un export**
  (1,6 Mo mesuré pour une conversation de quatre messages, ramené à 1 329
  caractères). Décision Julien, 2026-08-29.
- **Un seul prédicat pour les deux surfaces : `ackImageIsDisplayable(ack)`**
  (utils.js, pur), consulté par `placeToolAck` (écran) **et** par
  `exportableAckImageKey` (export). Deux filtres écrits séparément divergeraient
  en silence au premier changement — c'est exactement ce qui s'était produit au
  lot Gbis (une image visible en live, absente de l'export). Une seule exclusion
  aujourd'hui : `origin === 'docs_render'`.
- **Ce que le changement ne touche PAS** : une image que le modèle est allé
  **chercher** (`fetch_url` et son sous-produit `resource_stored`,
  `resource__present`) reste affichée et exportée — c'est un contenu demandé, pas
  un intermédiaire de lecture. Idem pour le **rappel d'une pièce jointe** fournie
  par l'utilisateur. Deux tests purs et deux contrôles du verify gardent cette
  voie.
- **L'échappatoire explicite, et c'est pourquoi l'exclusion porte sur l'ORIGINE
  et non sur le record** : l'utilisateur peut demander à voir la page, et
  `resource__present` sur l'id du record (`att_…`, présent au cache session comme
  n'importe quelle ressource) la **réaffiche** — l'ack est alors
  `resource_presented`, qu'aucune règle n'exclut. Ce n'est pas un trou : c'est la
  distinction entre un intermédiaire de lecture (masqué par défaut) et un
  affichage **explicitement demandé** — quand l'utilisateur demande la chose, sa
  demande fait foi. Vérifié par sonde puis figé en contrôle du verify.
- **Le tool result désigne le MODÈLE comme destinataire de l'image.** Il disait
  « rendue en image et **affichée à l'utilisateur** » ; c'est le dernier texte
  que le modèle lit avant de recevoir les pixels, et un modèle à vision en a
  conclu — raisonnement à l'appui — que c'était *l'utilisateur* qui avait la
  vision, et a failli s'abstenir. Il dit désormais « MIAOU **te** la montre ».
  L'image apparaît aussi dans le fil, mais ce n'est pas ce que ce message a à
  dire au modèle. Un contrôle du verify garde la formulation.
- **Le libellé dérive de `DOC_ACK_UNITS`, jamais d'un littéral** : « Page 3 rendue
  en image › rapport.pdf ». Le rendu est PDF-only aujourd'hui, donc `'Page '` en
  dur serait *juste* — et c'est exactement le piège que `docsReadAckHead` a payé
  **deux fois** (« Page » en dur révélé par la slide en V-5, `sourceName` révélé
  par le docx). Un test garde la dérivation.
- **`icon` d'`ACK_KINDS` accepte désormais une FONCTION** (comme `label` le
  faisait déjà), résolue au seul point de consommation (`buildToolAck`, acks.js).
  La garde de sécurité est intacte : la fonction **choisit parmi les constantes
  `ICON_*`**, elle n'en fabrique aucune — rien d'origine modèle n'entre là.
- **UNE PAGE PAR APPEL, structurellement** : le paramètre est un entier, pas une
  plage. Ce n'est pas une valeur à surveiller mais une **forme d'API** — c'est
  elle qui applique le « jamais de rendu en lot », chaque page coûtant du
  contexte.
- **Outil séparé plutôt qu'un booléen `as_image` sur `docs__read`** : `as_resource`
  existe déjà, deux booléens sur un même outil font trébucher les modèles faibles,
  les deux ne sont pas orthogonaux (`as_image + as_resource` n'a aucun sens), et
  surtout le **contrat de sortie change de nature** — un texte d'un côté, une
  annonce plus une injection d'image de l'autre. Coût assumé : un schéma de plus
  à chaque tour, borné par une description courte (le COMMENT est dans la skill).
- **Échelle et cap, MESURÉS** (spike de mesure du lot V-8, non versionné) : `scale: 2` (≈144 dpi, le
  viewport pdf.js étant à 72), cap de **4 Mo sur la dataUrl base64** — c'est elle
  qui part dans le contexte, pas les octets bruts. Dégradation à `1.5` puis `1`
  avant abandon, pour qu'une page hors norme (plan A0) reste lisible plutôt que
  de fermer la porte. Le pire cas mesuré (A4 scannée pleine page) pèse **1,50 Mo,
  soit 37 % du cap** : aucune fixture ne déclenche la dégradation. Débordement
  final = **refus explicite**, jamais une troncature (doctrine du cap js__eval,
  piège 25).
- **PNG et pas JPEG**, alors que le ratio mesuré est de ×3,6 à ×4,7 en faveur du
  JPEG : ses artefacts de compression dégradent exactement le matériau qu'on
  demande au modèle de déchiffrer (texte fin d'un scan). La condition qui aurait
  fait basculer — « PNG déborde régulièrement le cap » — ne se réalise pas.
- **`<canvas>` détaché, pas `OffscreenCanvas`.** Les deux fonctionnent avec
  pdf.js 3.11.174 (vérifié), mais `OffscreenCanvas` n'a pas `toDataURL` : il
  faudrait `convertToBlob()` + `FileReader`, soit un `await` de plus pour rien.
  Chaque tour de dégradation rend sur un canvas **neuf** — réutiliser le
  précédent laisserait les pixels de l'échelle supérieure sous une page
  transparente.
- **L'`attId` est RÉSERVÉ avant tout `await`** (`reserveAttIdFor`, resources.js) :
  lecture, incrément et persistance dans la même passe synchrone.
  `persistConversationField` mutant le cache mémoire de façon synchrone, un
  second appel relit un compteur déjà incrémenté même si l'écriture IDB est
  encore en vol. Conséquence assumée : un stockage qui échoue après l'allocation
  consomme son numéro — `allocateAttId` est documenté monotone, un trou dans la
  séquence n'a aucun sens fonctionnel.
- **`reserveAttIdFor` est le SEUL allocateur d'`attId`, et le composer y a été
  aligné.** Il faisait l'inverse — allouer, stocker, persister après l'`await` —
  et cet ordre tenait tant qu'il était seul : sa fenêtre était fermée par la
  **sérialisation** de l'ingestion d'une `FileList` (`attachIngestInFlight`).
  Deux générations parallèles (piège 28) ne sont sérialisées ni entre elles ni
  avec le composer : la même séparation leur donnerait le même `att-N`, et
  `getCachedRecordByAttId` rend le **premier** record trouvé — la ré-injection
  cross-turn et le bouton de téléchargement serviraient la mauvaise image. Un
  allocateur, un ordre, plutôt que deux qui se contredisent.
- **La conversation ciblée est celle de la GÉNÉRATION** (`ctx.convId`, piège 28),
  jamais celle affichée — d'où le `convId` **explicite** en argument plutôt
  qu'une lecture de `currentConvId` : une génération d'un autre Space ne doit pas
  poser son compteur sur l'écran.
- **`dataUrlBase64Payload` (docs.js, pur) découpe le préfixe** avant
  `base64ToArrayBuffer`. Passer la dataUrl entière « marcherait » en apparence —
  le filtre de caractères de `base64ToArrayBuffer` mange le préfixe — mais
  `data:image/png;base64` contient des lettres **valides en base64**
  (`dataimagepngbase`), qui décaleraient tout le flux d'octets. Un octet de
  décalage sur un PNG, et l'image est illisible.
- **Description automatique d'un fichier de bibliothèque : le PDF rejoint la
  bifurcation** (décision 3, `describePdfForLibrary`). Un fichier décrit par son
  **contenu** vaut mieux qu'un mime et une taille, et la version serveur savait
  déjà le faire — ne pas suivre ferait *régresser* la description en rapatriant.
  Ce chemin tourne **hors conversation**, au dépôt d'un fichier : il déclenche
  donc le lazy-load de pdf.js sans qu'aucune conversation ne l'ait demandé. La
  variante « seulement si pdf.js est déjà chargé » a été **écartée** — elle
  rendait la description non déterministe, pire qu'un téléchargement. Trois
  gardes : **bornée** (métadonnées + sommaire + première page, plafonné —
  jamais le document entier), **dégradée jamais bloquante** (échec → `null`,
  retombée sur le chemin serveur, et en dernier ressort description vide : un
  fichier doit toujours pouvoir être déposé), et **sans `console.warn`** (leçon
  U-1 : un warn sur un chemin d'infrastructure achète du silence, pas de la
  robustesse — l'échec se voit à la description absente).
- **Ack `docs_read` distinct de `docs_list`** : l'utilisateur doit lire « Pages
  2-5 lues », pas « Document listé ». Le `selector` de l'ack porte les bornes
  **effectivement servies**, pas la demande brute — ce qui s'affiche est ce qui a
  été lu, y compris après un clamp. `ACK_COPY_FIELDS` gagne `selector` (une
  ligne, jamais une copie manuelle dans `main.js`).
- **Le libellé de `docs_list` suit le format** : « Archive listée … 3 membres »
  pour un zip, « Document listé … 12 pages » pour un PDF. Un ack qui dirait
  « archive » sur un PDF apprendrait faux à l'utilisateur, et c'est la seule
  trace qu'il ait de ce que le modèle a ouvert. Les quatre helpers de libellé
  (`docsListAckHead`/`Count`, `docsReadAckHead`/`Label`) sont **purs et dans
  utils.js**, hors du registre d'acks : chaque `kind` y duplique sa logique entre
  `label` (chaîne) et `renderLabel` (DOM), et c'est structurellement là qu'un
  libellé dérive. L'unité est déduite du **nom** du record — heuristique
  d'affichage assumée, jamais de routage (le routage se fait aux octets) : s'y
  tromper coûte un mot inexact dans une trace, pas une mauvaise lecture.

**Lecture native de classeurs Excel (lot V-5 étape 1, `docs__list` / `docs__read`) :**
- **`DOC_READERS.xlsx` gagne `{ list, read }`** (`listXlsxDocument` /
  `readXlsxDocument`) à la place du lecteur zip. Le listing zip d'un `.xlsx`
  **ne disparaît pas** pour autant : il reste accessible par `docs__extract`
  (inspecter `xl/workbook.xml`, sortir une image embarquée), c'est
  l'**orientation** qui change, pas la capacité. `docx` et `pptx` restent sur
  `listZipDocument` jusqu'aux étapes 2 et 3.
- **LE PIÈGE DU FORMAT, mesuré : `sheet_to_csv` ignore SILENCIEUSEMENT son
  option `range`** en 0.18.5 — les trois formes (chaîne, objet, entier) rendent
  la feuille **entière** (figé par un contrôle du spike). Porté naïvement, un
  selector `'Feuille!A1:C10'` dumperait toute la feuille en prétendant avoir
  servi la plage : « plausible et faux », le mode de défaillance du zip chiffré
  de V-1. Le rendu passe donc par un **clone à `!ref` restreint**
  (`Object.assign({}, sheet, {'!ref': …})`), clone **superficiel** à dessein
  (les cellules sont partagées ; les copier pour lire dix lignes d'une feuille
  de 50 000 serait absurde). Ne pas « simplifier » vers l'option native sans
  rejouer le spike.
- **Le second piège, mesuré aussi : un `!ref` élargi DÉROULE du vide.** Sur une
  feuille réelle dont le `!ref` est `B2:E31`, poser `A1:Z999` fait rendre à
  SheetJS **999 lignes**, dont ~970 vides — il ne borne pas, il déroule ce qu'on
  lui dit. D'où `restrictSheetRange` (docs.js, **pur**), qui **intersecte** la
  plage demandée avec le `!ref` réel, **dit** le clamp par une notice (même
  raison que le FMT4 de `parsePageSelector`), et traite l'intersection **vide**
  comme un **échec** — rendre une chaîne vide ferait conclure « la feuille est
  vide » à tort.
- **Le `!ref` ne commence pas forcément en A1** (`B2:E31` sur le classeur réel) :
  toute arithmétique de plage qui suppose une origine A1 se décale. Couvert par
  `parseA1Range`/`formatA1Range` (docs.js, purs), en indices 0-based comme
  `decode_range` de SheetJS pour que les deux se composent sans conversion.
  `colLetterToIndex` est en **base 26 bijective** (pas de « colonne zéro ») :
  une base 26 ordinaire ferait de `AA` la 28e colonne au lieu de la 27e,
  décalage invisible en deçà de la colonne Z — donc sur toute fixture jouet.
- **`parseA1Range` borne les colonnes à trois lettres**, et ce n'est pas de la
  coquetterie : sans borne, `'FEUILLE1'` est une référence de cellule
  syntaxiquement valide (colonne « FEUILLE », ligne 1) et le parseur rendrait une
  plage à la colonne 1 922 664 644 au lieu de `null`. La borne est celle du
  format (Excel s'arrête à XFD, 16 384 colonnes), pas une valeur choisie.
- **Le selector est `'Feuille'` ou `'Feuille!A1:C10'`** — pas le `'N'`/`'N-M'`
  du PDF : une feuille se désigne par son nom, et forcer un index reviendrait à
  faire compter au modèle des feuilles qu'il a sous les yeux nommées.
  `parseSheetSelector` (docs.js, pur) porte le `split("!", 1)` du serveur, avec
  **un repli** que le serveur n'a pas : si le selector entier EST un nom de
  feuille, il est pris tel quel. Sans lui, une feuille nommée `« Alerte! »` ne
  serait adressable par **aucun** selector (le split chercherait `« Alerte »`).
  La plage reste inaccessible sur une telle feuille — le `!` y est ambigu par
  construction. Feuille inconnue → message **nommant les feuilles disponibles**,
  et rattrapage de casse quand une seule correspond.
- **`MAX_XLSX_ROWS_DEFAULT` (200) ne mord QUE sans plage explicite** (portage du
  cap serveur) : un modèle qui écrit `'Feuille!A1:C10000'` a exprimé une
  intention, un modèle qui écrit `'Feuille'` ne sait pas encore qu'elle fait
  50 000 lignes. La troncature **se dit** et propose les deux suites (une plage
  explicite, ou `as_resource`). C'est une borne de **lecture** ;
  `JS_EVAL_OUTPUT_CAP` reste la borne de **sortie**, appliquée après coup.
- **Le contrat de retour d'un lecteur `read` s'élargit** : `{ text, label,
  resourceName }` au lieu de `{ text, range }`. `label` est le selector
  **effectivement servi** (après clamp), `resourceName` le nom du record
  `as_resource` — les deux viennent du **lecteur**, seul à savoir ce qu'est une
  unité de son format : une page se dit `'2-5'`, une feuille se dit
  `'Synthèse!B2:E31'`, et une feuille ne se nomme pas `-p2-5`. Le handler ne
  devine plus. `pdfReadResourceName` est conservé mais dérive désormais de
  `docReadResourceName(source, suffixe)` + `slugifyResourceSuffix` (docs.js,
  purs) : seul le suffixe varie par format.
- **Classeur protégé : refus métier**, comme le PDF — mais SheetJS n'a pas
  l'équivalent de `PasswordException`, il lève une erreur ordinaire. On la
  reconnaît **sur son message** (`/password|encrypt/i`) avec repli sur l'erreur
  générique : reconnaître un message est fragile, d'où le repli, mais le silence
  serait pire.
- **Chargement BORNÉ des bibliothèques CDN** (`loadCdnScript`, ui.js, depuis le
  2026-09-25). Les loaders de page (`ensureFflate`, `ensurePdfJs`,
  `ensureSheetJs`, et hors de ce domaine `ensureMermaid`, `ensureQuickJs`)
  passent tous par ce point unique, qui rejette après `CDN_LOAD_TIMEOUT_MS`
  (120 s, l'ordre de grandeur de `DOC_WORKER_TIMEOUT_MS` qui bornait déjà le
  worker) ; le fetch du worker pdf.js est borné de même. Motif : un CDN qui
  accepte la connexion sans jamais répondre ne déclenche ni `onload` ni
  `onerror`, donc la promesse mémoïsée pendait pour toujours, et l'outil qui
  l'attendait avec elle — or Stop n'interrompt jamais un outil en vol
  (piège 10) : la génération restait bloquée sans issue. **Corollaire mesuré :**
  retirer le `<script>` n'annule pas la requête, et le navigateur rattache une
  nouvelle requête sur la même URL à celle qui pend encore (aucune requête
  réémise) ; une tentative qui suit une expiration porte donc un paramètre
  `miaou-retry=` qui rend son URL distincte. Non-régression :
  `.claude/skills/run-miaou/verify-cdn-load-timeout.mjs` (CDN muet simulé,
  borne raccourcie depuis la constante vivante ; rouge sur le code d'avant).
- **`ensureSheetJs` (ui.js)** suit `ensureFflate`/`ensurePdfJs` (échec propagé,
  promesse mémoïsée, reset-on-reject, garde post-`onload`), en plus simple :
  **pas de worker**, donc « script chargé » et « bibliothèque prête » coïncident
  ici — ce qui n'était pas le cas de pdf.js. La garde porte sur `read` **seul**
  depuis AC-3 : elle citait aussi `utils.sheet_to_csv`, qui n'est plus le chemin
  de rendu. Garder une fonction morte dans une garde de chargement fait échouer
  l'ouverture sur ce dont plus rien ne dépend, et laisse croire qu'elle sert.
- **Ni SheetJS ni mammoth ne DÉTACHENT le buffer qu'on leur passe** — vérifié par
  exécution (deux lectures enchaînées du même buffer, `byteLength` intact ;
  contrôles ajoutés au spike). Le `u8.slice()` défensif d'`openPdfDocument` est
  **spécifique à pdf.js** et n'a pas à être reproduit « par symétrie ».
- **Dépendance GELÉE à `xlsx@0.18.5`**, pour une raison différente de pdf.js :
  **SheetJS a quitté npm**. 0.18.5 est la dernière version publiée sur le
  registre ; le projet distribue depuis sur son propre CDN. Épingler via
  jsdelivr reste stable (npm ne réécrit pas une version publiée) et garde le
  patron des autres artefacts, mais **cette branche ne recevra aucun correctif**.
  Si un `.xlsx` réel refuse de s'ouvrir, la question se rouvre — et le fallback
  `mcp_docs` existe pour que ce ne soit pas bloquant.
- **Description de bibliothèque : l'Excel rejoint la bifurcation**
  (`describeXlsxForLibrary`), et plus nettement encore que le PDF — décrire un
  `.xlsx` par son listing de membres zip donnerait
  « `[Content_Types].xml`, `xl/workbook.xml`, `xl/worksheets/sheet1.xml`… »,
  soit une description qui ne dit rien du classeur. On rend les feuilles avec
  leurs dimensions plus un aperçu de **dix lignes** de la première feuille non
  vide. Mêmes trois gardes que le PDF : bornée, dégradée jamais bloquante
  (échec → `null` → chemin serveur), sans `console.warn`.
- **Les libellés d'ack passent par une TABLE** (`DOC_ACK_UNITS`, docs.js) au
  lieu d'une cascade de ternaires : chaque format ajouté est **une ligne**, et le
  **genre voyage avec l'unité** au lieu d'être recalculé à chaque usage — c'est
  ainsi qu'on a écrit « aucun page » en V-4. « feuille » est féminin. Pour
  `docs_read`, la **forme du selector** décide s'il s'agit d'une unité numérotée
  (pages) ou nommée ; le **mot** de l'unité nommée, lui, vient de la table
  (étape 2 — avec un seul format nommé, tout selector non numérique s'annonçait
  « Feuille … lue », y compris une section de document Word).

**Rendu structuré d'une feuille (lot AC-3) — formules et cellules fusionnées :**
- **Le rendu quitte le CSV pour un tableau pipe `a | b | c`.** C'est un vrai
  changement de ce que le modèle reçoit, assumé. Deux raisons : le CSV est
  **hostile à toute annotation** (une formule porte virgules et guillemets, donc
  l'annoter dans une cellule CSV imposerait un échappement qui la rend
  illisible), et le pipe est **déjà** le rendu tabulaire des deux autres formats
  du domaine — `htmlTableToText` (docx) et les `a:tbl` du pptx —, sur l'argument
  explicite qu'un tableau ne doit pas se lire autrement selon le format d'où il
  sort.
- **Deux pertes silencieuses corrigées**, toutes deux du type « le modèle conclut
  sans savoir qu'il lui manque quelque chose » : les **formules** (le modèle
  lisait `27` sans savoir que c'est un décompte dérivé d'une autre feuille) et
  les **cellules fusionnées** (elles sortaient vides, indistinguables d'une
  absence de donnée — les lignes `,,,` du CSV).
- **Formule : annotée en suffixe**, `27 [=COUNTIF('Autre feuille'!F:F,B7)]`, sur
  **toutes** les cellules qui en portent une. Pas de filtrage sur « l'intérêt »
  de la formule : juger qu'une somme locale mérite moins d'être dite qu'un renvoi
  inter-feuilles est une heuristique qui se tromperait en silence. Bornée par
  `MAX_XLSX_FORMULA_CHARS` (120), troncature **annoncée** (`…`).
- **Fusion : signalée, jamais propagée.** Propager la valeur dans toute la zone
  ferait croire à des données répétées — inventer. La maîtresse porte la valeur,
  les cases couvertes portent `↳`, et une note de fin **énumère les plages**
  (`B28:E31`), bornée par `MAX_XLSX_MERGE_NOTES` (12) au-delà de laquelle seul le
  **compte** est donné — mais jamais le silence. La note vient **après** la
  troncature de lignes : elle décrit la feuille, pas la portion servie.
- **`w` d'abord, `v` en repli — et c'est une RÉGRESSION ÉVITÉE, pas un bug
  corrigé.** `sheet_to_csv` utilisait déjà `w` (la valeur *formatée*), donc les
  dates sortaient correctement AVANT ce lot. Un rendu maison qui prendrait `v`
  afficherait `46174` là où le document dit « Jun-26 », et `0.7083333333357587`
  pour une durée de cinq heures. Quiconque « simplifie » vers `v` casse un
  comportement qui marche, et le bug ne se verra que sur un classeur à dates, à
  monnaies ou à pourcentages. **Ne pas activer `cellDates: true`** non plus :
  mesuré, l'option expose l'époque Excel telle quelle sur une durée.
- **La garde de V-5 change de forme, elle ne disparaît pas.** L'option `range` de
  `sheet_to_csv` était silencieusement ignorée, d'où le clone à `!ref` restreint.
  Le rendu ne passant plus par `sheet_to_csv`, ce clone n'a plus d'objet : la
  plage est désormais honorée par **restriction du balayage** dans
  `sheetToMatrix` (on ne lit que les cellules de la plage). Ne pas « restaurer »
  `sheet_to_csv` : ce serait reperdre formules et fusions.
- **La ligne de partage pur/impur est la contrainte structurante.** SheetJS ne
  tourne pas sous QuickJS : tout ce qui **décide** vit dans les purs
  (`formatSheetCell`, `formatMergeRanges`, `formatXlsxSheet`), l'impur
  (`sheetToMatrix`) se réduit à « lire la feuille et remplir la matrice ». Son
  entrée porte **la matrice ET les plages fusionnées** : la note énumère des
  *plages*, qu'un booléen par cellule ne permettrait pas de reconstituer.
- **Trois faits mesurés gouvernent `sheetToMatrix`**, indevinables en lisant
  SheetJS : le `!ref` **ne commence pas forcément en A1** (une feuille mesurée
  est `B2:E31`, et supposer A1 décalerait toutes les colonnes) ; dans une zone
  fusionnée **seule la cellule haut-gauche existe** (les autres sont `undefined`,
  pas vides — d'où un masque dérivé de `!merges`, jamais de l'absence d'une
  cellule) ; et `!merges` **peut être absent**, donc toujours lu défensivement.
- **`formatXlsxRead` est retiré** (il mettait en forme le CSV). Son unique appel
  restant était dégénéré — la feuille vide, à qui on passait `''`. Le garder
  aurait laissé vivre un formateur de CSV tenu en vie par ses seuls tests : vert
  sans rien prouver. Le cap de lignes, la notice de clamp et le « aucune cellule
  remplie » sont repris tels quels par `formatXlsxSheet`.
- **L'aperçu de bibliothèque partage le rendu** (arbitrage utilisateur) :
  `describeXlsxForLibrary` passe par `sheetToMatrix` + `formatXlsxSheet` comme la
  lecture. Décrire un classeur autrement qu'on le lit ferait diverger deux vues
  du même contenu, et c'est la description qui sert de première impression au
  modèle.
- **Hors périmètre assumé**, à ne pas lire comme des oublis : cellules d'erreur
  (`t:'e'`), commentaires, validations, formats conditionnels, colonnes masquées.
  Non mesurés non plus, donc non revendiqués : pourcentages, monnaies, arrondis
  d'affichage — même mécanisme `v`/`w`, donc couverts par construction, mais
  jamais vérifiés.
- **Vérification** : les purs sont couverts par le runner QuickJS, mais
  **SheetJS n'y tourne pas** — donc `sheetToMatrix` (lecture des cellules,
  dérivation du masque depuis `!merges`, restriction à la plage) et sa
  **composition** avec les purs ne sont exercées que par
  `verify-xlsx-structured.mjs`. **Depuis le lot AD cette phrase a un second
  sens**, à ne pas confondre avec le premier : `sheetToMatrix` ne tourne plus
  seulement hors QuickJS, elle tourne hors du **thread principal** — injectée
  dans le worker depuis sa source vive. Son absence de QuickJS reste la raison
  pour laquelle ce script existe ; son exécution en worker est ce que garde
  `verify-docs-worker.mjs`, qui compare son résultat à celui du main thread. Si le masque ou l'origine du `!ref` étaient
  faux, les purs resteraient verts et la sortie serait décalée. Le script
  **remesure les trois prémisses** avant toute assertion de rendu (origine
  non-A1, cellule voisine d'une fusion réellement absente, `!merges` absent
  d'une feuille sans fusion) : elles venaient du brief, pas d'une exécution
  rejouable en lisant le code, et un rendu vert sur une prémisse fausse serait
  le pire cas. Les **deux caps** y sont vérifiés sur **entrée construite** — la
  fixture porte 8 fusions et des formules de ~42 caractères, donc un contrôle
  sur document réel passerait par vacuité.

**Ancres d'images d'un classeur (lot AC-4) :**
- **L'ancre est le CHEMIN de la pièce, plus la plage qu'elle recouvre** —
  `[image: xl/media/image1.png] — ancrée sur E4:E15`. Même doctrine qu'AC-1 et
  AC-2 : on annonce où l'image sert, le modèle va chercher les octets lui-même en
  ouvrant le classeur comme une archive. Aucune matérialisation.
- **Une image ne s'insère PAS dans le tableau**, parce qu'elle ne vit pas dans une
  cellule : elle flotte au-dessus d'une plage. Elle sort donc en **note de fin de
  feuille**, après la note de fusion — la géométrie du tableau se lit avant ce qui
  flotte au-dessus. L'insérer à la ligne de sa cellule haut-gauche aurait cassé
  l'alignement du tableau et serait devenu faux dès que deux images partagent une
  ligne.
- **SheetJS n'expose ni drawings ni médias** (mesuré : les clés non-cellule d'une
  feuille sont `!ref`, `!margins`, `!merges`, et `wb.files` vaut `false`). Le
  chemin passe donc par **fflate**, comme le pptx — aucun artefact nouveau. Le
  filtre `unzipSync` **exclut `xl/media/`** : on ne veut que les chemins, jamais
  les octets (les deux médias de la fixture pèsent 166 ko pour un classeur dont
  tout le reste fait 60 ko).
- **LE PIÈGE DU FORMAT, et il est dans le dépôt : le rattachement feuille ↔
  drawing ne suit PAS la numérotation.** Sur une fixture, `drawing1.xml` est
  rattaché à la **deuxième** feuille (la première n'a aucun `.rels`). Un code qui
  apparierait `drawing1` ↔ `sheet1` attacherait les ancres à la mauvaise feuille.
  Le rattachement se lit dans les rels, exactement comme la liaison slide ↔ notes
  du pptx (`pptxNotesTarget`). La chaîne complète compte **deux indirections de
  plus que le pptx** : `xl/workbook.xml` → `xl/_rels/workbook.xml.rels` →
  `xl/worksheets/_rels/sheetN.xml.rels` → `xl/drawings/drawingN.xml` →
  `xl/drawings/_rels/drawingN.xml.rels` → `xl/media/…`.
- **Le filtrage par la plage servie**, et sa contrepartie obligatoire : une image
  hors de la plage lue n'est **pas annoncée** (annoncer ce qui n'a pas été lu
  serait incohérent avec le label, qui porte déjà la plage effectivement servie),
  mais elle est **comptée** — un silence vaudrait « il n'y a pas d'image ». Le
  prédicat d'intersection est le **chevauchement** de `sheetToMatrix`, pas
  l'inclusion : une image à cheval sur la bordure est visible dans ce qu'on sert.
  Deux prédicats d'intersection sur la même feuille divergeraient.
- **Une image peut flotter HORS de la zone de données**, et ce n'est pas un cas
  limite : sur la fixture illustrée, la seconde image est ancrée sur `C33:E42`
  alors que le `!ref` de la feuille s'arrête à `E31`. Lire « toute la feuille »
  n'annonce donc qu'une des deux ancres, l'autre étant comptée. Le brief du lot
  attendait deux ancres ici : une assertion qui l'exigerait serait une **vacuité
  inversée**, accusant le code d'un défaut que la fixture ne porte pas.
- **La description de bibliothèque en est EXCLUE** (arbitrage utilisateur), alors
  même qu'elle partage le rendu de la lecture depuis AC-3. Décrire un classeur
  n'est pas l'indexer, et son aperçu est borné à dix lignes — une image ancrée
  plus bas y serait citée sans que rien de ce qui l'entoure n'ait été montré.
  L'exclusion est **structurelle** : les ancres n'entrent dans `formatXlsxSheet`
  que par `opts.anchors`, que seul `readXlsxDocument` fournit. Conséquence
  pratique : un classeur déposé ne paie **aucun** décorticage de zip.
- **Formes d'ancre NON COUVERTES, à ne pas prétendre vérifiées** : `oneCellAnchor`
  et `absoluteAnchor` ont **zéro** occurrence dans les fixtures. Traitées
  défensivement — la première rend sa **cellule d'ancrage seule** (convertir sa
  taille EMU en cellules demanderait les largeurs de colonnes réelles : on ne
  l'invente pas), la seconde rend l'image **sans position**. Non couverts non
  plus : le doublon PNG/SVG (`asvg:svgBlip`), non observé ici.
- **Le libellé suit la règle partagée** (`ooxmlImageLabel`, depuis le
  `xdr:cNvPr/@descr`) : `name` n'est jamais un libellé, les descriptions
  auto-générées sont retirées. Les deux images mesurées ont un `descr` **vide**,
  donc leurs ancres sortent nues — comportement attendu, et **aucune fixture
  n'exerce le libellé côté Excel** : il est couvert sur entrée construite.
- **`XLSX_MAX_IMAGE_ANCHORS` (24)** borne l'énumération, dépassement **annoncé**
  avec son compte. Comme ses homologues pptx et docx, **aucune fixture ne
  l'exerce** (la seule illustrée porte deux images) : garde de principe, pas
  valeur calibrée sur un débordement observé.
- **Renommage préalable** : `pptxRelationshipMap`/`pptxResolveTarget` sont devenus
  `ooxmlRelationshipMap`/`ooxmlResolveTarget` dans un commit `refactor` distinct.
  Ils n'ont jamais rien eu de spécifique au pptx, et AC-4 en est le deuxième
  consommateur — même déclencheur que le renommage de `pptxImageLabel` en AC-2.
- **Vérification** : `xlsxImageAnchors` (décorticage + résolution des rels) n'est
  exercée que par `verify-xlsx-anchors.mjs`, ni fflate ni SheetJS ne tournant sous
  QuickJS. Le script **remesure ses deux prémisses** avant toute assertion de
  rendu (la chaîne aboutit ; le rattachement ne suit pas la numérotation) et
  **nomme ses quatre vacuités** — libellé, cap, `oneCellAnchor`, `absoluteAnchor`
  —, toutes couvertes sur entrée construite, pour qu'une session future ne les
  « rétablisse » pas sur fixture.

**Ancres d'images d'un PDF (lot AC-5) :**
- **L'ancre signale une PRÉSENCE, sans rien à viser** — `[image: page 3, image 2
  — 112×92, 2 % de la page, bas de page]`. C'est la différence de fond avec
  AC-1/2/4 : un `.docx`/`.xlsx`/`.pptx` est un zip, donc l'ancre y porte un
  **chemin de pièce** que le modèle recopie pour extraire les octets. Un PDF n'a
  **aucun membre adressable** — la seule suite offerte reste `docs__render_page`
  sur la page entière. « Signaler sans extraire » est un arbitrage explicite
  (Julien, 2026-09-11), pas une extraction restée en chemin : lui fabriquer un
  faux chemin (`page3-image2.png`) inventerait une cible inexistante. D'où une
  fonction de rendu **distincte** de `formatImageAnchor`, qui annonce un chemin.
- **La COUVERTURE est le champ qui justifie le lot.** Elle sépare le décor de
  l'information : sur la fixture, bandeaux et pastilles tombent entre 0 et 2 %
  quand le schéma de la première page occupe 32 %. C'est elle qui permet au
  modèle de trancher si un rendu de page vaut ses tokens — sans elle, il ne peut
  que tout rendre ou tout ignorer. **Plancher à 1 %** : une image mesurée sous le
  demi-point serait annoncée « 0 % de la page », donc dite inexistante alors
  qu'elle est là.
- **L'ADRESSAGE EST (page, rang), JAMAIS LE NOM D'OBJET pdf.js**, et c'est
  mesuré, pas supposé. Les noms rendus par `getOperatorList` (`img_p2_1`,
  `g_d0_img_p2_1`) sont instables sur les trois axes qui comptent : une seconde
  ouverture du même document incrémente le préfixe de cache global (`g_d0_` →
  `g_d1_`) ; visiter les pages en ordre inverse change le suffixe **et la page
  citée** (la page 3 rend un `img_p6_1`) ; visiter une page seule supprime le
  préfixe. Chacun suffirait — MIAOU ne contrôle pas l'ordre de lecture du modèle,
  et chaque appel d'outil rouvre le document. Un nom servi au tour N désignerait
  une autre image au tour N+1, et rendrait **une image plutôt qu'une erreur**,
  donc en silence. Le rang par page, lui, est mesuré stable sur les trois axes :
  il suit le flux de contenu, qui est une propriété du fichier.
- **Les ancres sont GROUPÉES EN FIN DE PAGE, comme le classeur et non comme le
  document Word — et c'est une RÉVISION mesurée.** L'entrelacement au fil du
  texte avait été retenu, puis abandonné : `getTextContent` émet ses items dans
  l'ordre du **flux de contenu**, pas dans l'ordre géométrique. Mesure sur la
  fixture : 7 pages sur 8 « remontent » au moins une fois, jusqu'à **+269 points
  sur une page de 540**. Une ancre insérée par comparaison d'ordonnée
  atterrirait donc à un endroit arbitraire du texte — en passant pour juste sur
  les documents à une seule colonne, ce qui est le pire cas. Ne pas « rétablir »
  l'entrelacement sans retrier le texte géométriquement, ce qui toucherait
  `joinPdfTextItems` et son calibrage `hasEOL`, hors de proportion avec l'étape.
- **La bande (`haut`/`milieu`/`bas de page`) traduit une ordonnée, parce que les
  ordonnées PDF partent du BAS.** Servir « y=464 » inviterait le modèle à le lire
  comme un écart depuis le haut, donc à l'envers. `pdfAnchorBand` rend `''` quand
  la hauteur de page est inconnue : une bande dérivée d'une division par zéro
  serait une affirmation fausse, pas une approximation.
- **La RÉPÉTITION d'une même image entre pages est ASSUMÉE, non dédupliquée**
  (arbitrage Julien). Le bandeau reparaît sur 7 des 8 pages de la fixture, et
  c'est du bruit — mais dédupliquer exigerait une identité d'image, que pdf.js ne
  fournit pas de façon stable (ci-dessus) ; le substitut position+taille échoue
  précisément sur ce cas, le bandeau se déplaçant de quelques points entre pages
  (`795,464` en p3 contre `802,464` en p4). Une déduplication à demi juste
  effacerait des images **réelles** : le bruit est préféré à l'omission.
- **La détection de page vide reste fondée sur le TEXTE SEUL.** Une page scannée
  porte désormais une ancre (image à 100 %) : si l'ancre comptait comme du
  contenu, la page cesserait d'être signalée « sans texte extractible » et
  perdrait son renvoi vers `docs__render_page` — la seule issue offerte au modèle
  sur un scan. Régression que le lot pouvait introduire silencieusement, figée en
  contrôle.
- **Un échec de collecte ne fait jamais échouer la LECTURE.** `collectPdfPageImages`
  est appelée sous `try/catch` dans `readPdfDocument` : le texte est la raison
  d'être de l'appel, l'ancre est un bonus. Coût assumé de l'étape : un
  `getOperatorList` **par page**, en plus du `getTextContent`.
- **`docs__render_page` ne porte pas d'ancres** (arbitrage utilisateur) : un
  modèle qui demande le rendu d'une page le fait pour la regarder, il verra
  qu'elle porte autre chose que du texte.
- **La description de bibliothèque en est exclue, structurellement** :
  `describePdfForLibrary` lit métadonnées et sommaire par son propre chemin, sans
  jamais passer par `readPdfDocument` ni `collectPdfPageImages`. L'exclusion est
  donc gratuite — même posture qu'AC-4, et figée en non-régression.
- **`PDF_MAX_IMAGE_ANCHORS` (24)** borne l'énumération, dépassement **annoncé**
  avec son compte, via le `capImageAnchors` partagé (unité « cette page »).
  Comme ses homologues, **aucune fixture ne l'exerce** (la page la plus chargée
  du dépôt porte 3 images) : garde de principe, pas valeur calibrée.
- **Vérification** : `collectPdfPageImages` (parcours des opérateurs et suivi de
  la CTM) n'est exercée que par `verify-pdf-anchors.mjs`, pdf.js ne tournant pas
  sous QuickJS — or c'est elle qui produit **tous les nombres** que les purs
  mettent en forme. Le script **remesure ses trois prémisses** (instabilité des
  noms, stabilité du rang, pouvoir discriminant de la couverture) et **nomme ses
  trois vacuités** — le cap, la bande « milieu de page », et les opérateurs
  `paintInlineImageXObject`/`paintImageMaskXObject`, à zéro occurrence mesurée.
  Deux pièges d'instrument y ont été payés en rouge et sont documentés dans le
  script : mesurer l'instabilité des noms sur une page **visitée seule** (le
  préfixe `g_d` n'y est jamais posé — faux négatif), et chercher le bandeau
  répété sur une plage incluant la **page de titre**, qui ne le porte pas
  (vacuité inversée).

**Lecture native de documents Word (lot V-5 étape 2, `docs__list` / `docs__read`) :**
- **`DOC_READERS.docx` gagne `{ list, read }`** (`listDocxDocument` /
  `readDocxDocument`) à la place du lecteur zip. Comme pour l'Excel, le listing
  zip d'un `.docx` reste atteignable par `docs__extract` (inspecter
  `word/document.xml`, sortir une image embarquée) : c'est l'**orientation** qui
  change, pas la capacité.
- **`mammoth@1.11.0`** via `ensureMammoth` (ui.js), même contrat que les trois
  autres lazy-loads. Deux différences avec pdf.js, **mesurées et non supposées**
  (spike V-5) : pas de worker (« script chargé » = « lib prête »), et **le buffer
  n'est pas détaché** — donc pas de `u8.slice()` défensif à recopier « par
  symétrie ». Contrairement à SheetJS, mammoth est toujours publié sur npm :
  l'épinglage est du conservatisme ordinaire, pas une branche gelée.
- **`convertToHtml`, et elle seule.** Les deux autres API ont été écartées au
  spike sur sortie observée : `extractRawText` **perd les tableaux** (la fixture
  réelle en porte 10, et ils sont la substance du fichier — le serveur a payé ce
  piège, cf. le commentaire de `docx_read`), et `convertToMarkdown` les aplatit
  cellule par cellule tout en sur-échappant (`Sous\-section`). La garde
  post-`onload` ne vérifie **que** `convertToHtml` : vérifier les deux autres
  laisserait croire qu'on peut s'en servir.
- **Ce HTML ne passe PAS par `sanitizeHtml`/DOMPurify**, et c'est délibéré : il
  ne va **jamais au DOM**, il va dans un tool result puis en texte. Le piège 21
  gouverne le chemin string→HTML **affiché** ; il n'y en a pas ici. Le jour où un
  docx converti s'afficherait dans le fil, `sanitizeHtml` redeviendrait
  obligatoire — c'est exactement le troisième chemin de `renderMarkdownDocBody`
  (lot R), qui, lui, affiche.
- **Le parsing du HTML est à la regex, pas au `DOMParser`** : le pur doit tourner
  sous QuickJS, qui n'a pas de DOM. Acceptable **ici et nulle part ailleurs**,
  parce que l'entrée n'est pas du HTML arbitraire mais la sortie d'un générateur
  connu, au vocabulaire fermé (mesuré sur la fixture réelle : `h1`-`h6`, `p`,
  `table`/`thead`/`tbody`/`tr`/`th`/`td`, `strong`, `em`, `ul`/`ol`/`li`).
- **Le décodage d'entités est une garde de round-trip, pas du cosmétique.**
  `decodeHtmlEntities` (docs.js) est appliqué au texte **comme aux labels de
  section**. La fixture réelle porte un heading « 3. Gateway `&amp;` styles
  d'API » : non décodé — ou décodé au listing mais pas à la comparaison —
  **aucun selector ne pourrait jamais viser cette section**, puisque le modèle
  recopie ce que le listing lui a montré.
- **Un `<table>` est DANS sa section**, et c'est le gain structurel sur le
  serveur. `python-docx` expose paragraphes et tables en deux collections
  séparées, d'où son label spécial `(tableaux)` qui rassemblait à la fin ce que
  le document avait dispersé. Le HTML de mammoth est **en séquence** : le label
  `(tableaux)` n'a plus d'objet et n'est **pas** porté. `(préambule)` et
  `(corps)`, eux, le sont — ce sont des selectors valides que le modèle recopie.
- **Le bornage d'une section est celui du serveur, porté tel quel** : un heading
  et tout ce qui suit jusqu'au prochain de niveau **inférieur ou égal**. Un `h2`
  ne ferme pas un `h1`, il s'y imbrique — lire « 1. Bloquants » rend donc aussi
  ses sous-parties. C'est ce qu'un humain attend d'un titre.
- **Le gain le plus concret du lot : la limite multi-locale disparaît.** Le
  serveur détecte les headings par **nom d'affichage** du style, avec une regex
  codant cinq locales en dur (`Heading|Titre|Überschrift|Título|Titolo`,
  formats.py) — un docx polonais, néerlandais ou aux styles renommés y est traité
  « sans structure ». mammoth lit le `styleId` OOXML, **invariant par locale**
  (vérifié au spike : un style « Heading 1 » renommé « Titre 1 » ressort bien en
  `<h1>`).
- **Trois tolérances de selector, chacune répondant à un échec observé** et non à
  une élégance (`resolveDocxSection`, pure) : exact ; insensible à la casse et
  aux espaces répétés (un titre recopié traverse une tokenisation) ; préfixe
  **non ambigu** (un titre long se recopie tronqué). Le repêchage par préfixe
  n'agit que s'il désigne **une seule** section — deux candidats, c'est une
  ambiguïté qu'on rend au modèle, jamais qu'on tranche à sa place. L'échec
  **nomme les sections disponibles**, même posture que `parseSheetSelector` et
  `decideZipMemberExtraction` : c'est ce qui permet de se re-cibler **dans** le
  tour.
- **Le cap de sortie est appliqué DANS le lecteur** (`MAX_DOCX_SECTION_CHARS =
  18000`), seul lecteur du lot dans ce cas. Le handler **refuse** au-delà de
  `JS_EVAL_OUTPUT_CAP`, ce qui est juste pour une plage de pages ou de cellules
  demandée explicitement — le modèle n'a qu'à en demander moins. Mais une section
  est la **plus petite** unité qu'un docx offre : un document dont une section
  dépasse à elle seule le cap n'aurait alors aucun selector lisible, et le refus
  serait un cul-de-sac. On tronque en le disant, et la notice propose
  `as_resource`. **La marge sous le cap du handler est fonctionnelle** : sans
  elle, le texte tronqué **plus sa notice** repasserait au-dessus et le handler
  refuserait quand même — la garde se serait annulée elle-même.
- **Les images sont ANCRÉES dans le texte extrait** (lot AC-2), même forme que
  le pptx : `[image: word/media/image5.png — « Vivats contour »]`. La règle de
  libellé est **partagée**, pas réécrite — `ooxmlImageLabel` (renommée depuis
  `pptxImageLabel` au deuxième occupant) : `docPr/@descr` côté Word et `descr`
  côté PowerPoint sont la **même donnée OOXML**, que mammoth remonte en
  `altText`. Deux règles de libellé auraient divergé en silence.
  - **mammoth est CONSERVÉ, et le chemin vient du hash des octets.** Le cadrage
    prévoyait de le doubler avec un second parseur OOXML, sur l'hypothèse qu'il
    ne donnait pas le chemin de la pièce. La mesure l'infirme : `convertImage`
    livre `altText`, `contentType` **et les octets**, et le hash les raccroche
    **exactement** à une pièce de `word/media/` — les quatre images d'une
    fixture mesurée correspondent octet pour octet. Pas de second parseur.
  - **Le hash n'est PAS cryptographique, et c'est une décision.** `fnv1aBytes`
    (pur) plutôt que `crypto.subtle`, pour trois raisons cumulées : `subtle`
    n'existe que dans un **secure context**, et `file://` n'en est pas un
    partout alors que MIAOU est souvent ouvert en local ; il est **asynchrone**,
    donc hors de portée du runner QuickJS où cette fonction est justement
    testée ; et le dépôt ne l'utilise **nulle part** aujourd'hui. Le besoin est
    de distinguer une douzaine de pièces d'un même document, pas de résister à
    un adversaire. Ne pas « corriger » vers SHA-256 : ce serait rendre
    intestable un pur pour une propriété sans usage. La clé d'appariement est
    **(taille, hash)**, jamais le hash seul.
  - **`word/media/` est décompressé en UNE passe, sans pré-filtre par taille.**
    C'est la dérogation du lot au « ne jamais décompresser les médias » du pptx,
    et elle est bornée à ce dossier. Le pré-filtrage par taille (pourtant
    possible : `originalSize` est lisible avant décompression) a été **écarté à
    la mesure** — les tailles émises ne sont connues que dans le callback de
    mammoth, donc pré-filtrer imposerait une **première conversion complète**
    pour les collecter, quand tout décompresser coûte **8 ms** sur la fixture la
    plus lourde. Le pré-filtre dépenserait du CPU pour économiser de la mémoire
    transitoire. Les octets sont relâchés dès l'annuaire construit : seules les
    clés et les chemins survivent.
  - **`convertImage` n'est pas qu'un moyen d'ancrer : il dégonfle le HTML
    intermédiaire d'un facteur 11** (51 487 → 4 643 caractères mesurés). Par
    défaut mammoth encode **chaque image en base64 dans le HTML**, qui est
    ensuite jeté par `htmlFragmentToInlineText` — de la mémoire et du CPU
    dépensés pour rien sur tout document illustré. **Ne pas « re-simplifier » en
    retirant `convertImage`** : le `src` vide est le symptôme visible, l'inflation
    était le coût.
  - **L'ancre sort en bloc typé `{type:'image'}`, dans le flux du document.**
    L'`<img>` vit **dans** un `<p>` (mesuré : `<p><strong><img/></strong></p>`)
    et non au premier niveau, d'où une extraction **dans** la branche `<p>`
    plutôt qu'une cinquième alternative à la regex de balayage — le « quatre
    conteneurs de premier niveau » reste donc exact. Sur la fixture, les quatre
    `<img>` sont **seules dans leur paragraphe** : le cas « image au fil d'une
    phrase » n'y est **jamais exercé**, le texte résiduel est conservé
    défensivement sans que ce chemin ait été vérifié.
  - **Le SVG jumeau est gratuit ici**, contrairement au pptx : mammoth rend le
    PNG et n'émet jamais le SVG. Corollaire à ne pas perdre — **ne jamais
    énumérer `word/media/` pour compter les images** : la fixture y porte 12
    pièces pour 4 images du corps. Les 8 autres sont 4 jumeaux SVG et **4 pièces
    d'en-tête/pied de page** (mesuré : `header1/2/3.xml.rels` et
    `footer3.xml.rels` les référencent), que `convertToHtml` ne traverse pas.
  - **Seul le CORPS est extrait** — `convertToHtml` ne rend ni en-têtes ni pieds
    de page, et c'est le comportement de mammoth, pas une décision du lot. Sur
    la fixture, ces parties portent pourtant **8 `w:drawing` et 6 `w:pict`**, à
    comparer aux 4 `w:drawing` du corps : l'essentiel des images du conteneur
    est donc **hors de portée de l'extraction elle-même**, bien avant la
    question de l'ancrage. Ne pas lire « 4 images » comme « ce document porte 4
    images » : c'est « 4 images dans ce que MIAOU lit ».
  - **Cap par DOCUMENT** (`DOCX_MAX_IMAGE_ANCHORS = 24`), là où celui du pptx
    est par slide : un docx n'a pas d'unité intermédiaire, et capper par section
    laisserait un document à cent images en émettre cent. Le dépassement est
    **annoncé avec son compte**. **Aucune fixture ne l'exerce** (la seule
    illustrée porte 4 images pour 18 000 caractères de section) : c'est une
    garde de principe, pas une valeur calibrée sur un débordement observé.
  - **Pièce non retrouvée : l'ancre le dit.** Un hash sans correspondance rend
    `[image : « libellé »]` ou `[image sans référence retrouvée]` plutôt que
    rien — « il y a une image ici » reste une information.
  - **Non couvert, et à ne pas prétendre vérifié** : le VML legacy
    (`w:pict`/`v:imagedata`) et les `wp:inline` **dans le corps**. La fixture
    porte bien 6 `w:pict`, mais **tous dans ses en-têtes et pieds de page**,
    donc dans la partie que mammoth n'extrait pas : ils ne sont pas une
    couverture du VML, ils sont hors d'atteinte. Le corps, lui, n'a que des
    `wp:anchor`. La forme reste donc traitée par ce que mammoth en fait, sans
    mesure propre — et l'affirmation « 0 `w:pict` » du cadrage, dérivée de
    `word/document.xml` seul, est fausse au niveau du conteneur.
  - **Vérification** : les pures sont couvertes par le runner QuickJS, mais **ni
    mammoth ni fflate n'y tournent** — donc `docxMediaIndex`, `convertImage` et
    surtout leur **composition** (le hash des octets émis retrouve-t-il la pièce
    du zip ?) ne sont exercés que par `verify-docx-image-anchors.mjs`. **Le lot
    AD scinde cette composition entre deux threads** : `docxMediaIndex` reste en
    main thread (fflate, 8 ms mesurés) et l'annuaire traverse vers le worker, où
    `convertImage` résout contre lui — le **hash** se calcule donc côté worker,
    sur les octets que mammoth y émet, d'où `fnv1aBytes`/`mediaMatchKey` dans le
    graphe injecté. L'appariement franchit une frontière de thread qu'il ne
    franchissait pas, sans que sa clé `(taille, hash)` change. Si
    l'appariement échoue, les ancres sortent sans chemin et **aucun test
    unitaire ne le voit**. Le cap y est vérifié sur **entrée construite** : la
    seule fixture illustrée porte 4 images, donc un contrôle sur document réel
    passerait par vacuité.
- **Description de bibliothèque : le Word rejoint la bifurcation**
  (`describeDocxForLibrary`) — liste des sections plus le début de la première
  qui porte du texte. La cascade `kind !== 'pdf' && kind !== 'xlsx'` est
  remplacée par une **table** (`DOC_DESCRIBERS`) : même motif que `DOC_READERS`,
  et pour la même raison — la cascade s'allongeait d'un terme par format, et
  chaque terme oublié faisait silencieusement retomber un format sur son listing
  zip. Cette table n'est **pas** `DOC_READERS` et ne s'y adosse pas : un format
  peut être lisible sans être descriptible (le zip l'est, sa description **est**
  son listing de membres).
- **L'ack d'une lecture porte `sourceName`**, nouveau champ d'`ACK_COPY_FIELDS`,
  distinct de `resourceName`. Le mot d'unité (« Section … lue ») se déduit du
  document **lu**, alors qu'en `as_resource` `resourceName` est l'extrait
  **produit** — un `.txt`, qui ne matche aucune ligne de `DOC_ACK_UNITS`. Le
  défaut préexistait à l'étape 2 (une lecture Excel `as_resource` retombait déjà
  sur le mot par défaut) ; il ne devenait visible qu'avec un deuxième format à
  unité nommée.

**Lecture native de présentations PowerPoint (lot V-5 étape 3, `docs__list` / `docs__read`) :**
- **`DOC_READERS.pptx` gagne `{ list, read }`** (`listPptxDocument` /
  `readPptxDocument`) à la place du lecteur zip. C'était le dernier des trois
  types Office à y retomber : `listZipDocument` ne sert plus qu'au zip. Le
  listing zip d'un `.pptx` reste atteignable par `docs__extract`, comme pour les
  deux autres — l'**orientation** change, pas la capacité.
- **Aucun artefact nouveau.** Seule étape du lot dans ce cas : il n'existe pas de
  bibliothèque JS satisfaisante pour lire un `.pptx` (décision de cadrage), donc
  on décortique le zip avec **fflate**, déjà chargé pour le chemin zip, et on
  parse le XML avec **`DOMParser`**, natif au navigateur. Pas de `ensureX` à
  écrire, et le poids cumulé du lot n'augmente pas d'un octet.
- **`unzipSync` est FILTRÉ** aux slides, à leurs rels, aux notes et à
  `presentation.xml` — jamais aux médias, qui sont l'essentiel du poids d'un deck
  (551 ko pour 71 slides dans la fixture réelle, presque tout en images et objets
  OLE). Même geste que `docs__extract` : on ne décompresse que ce qu'on lit.
- **L'ordre des slides n'est PAS l'ordre des fichiers — garde critique.**
  `slide1.xml`, `slide2.xml` sont des noms de **pièces** OOXML ; l'ordre de
  présentation vit dans `ppt/presentation.xml` (`<p:sldIdLst>`), résolu via
  `ppt/_rels/presentation.xml.rels`. Trier par numéro de fichier marche sur une
  présentation jamais réordonnée et **casse en silence** dès qu'une slide est
  déplacée dans PowerPoint : le modèle lirait « slide 3 » en croyant lire la
  troisième. **Silence + plausible** est le mode de défaillance que ce lot refuse
  depuis V-1 (le zip chiffré, AUDIT §3). `pptxSlideOrder` (docs.js) est **pure et
  testée**, et c'est l'**exception assumée** de la décision 3 : elle travaille au
  **regex** sur le XML brut, précisément pour être testable sous QuickJS, qui n'a
  pas de `DOMParser`. Une regex un peu fragile qui est testée vaut mieux qu'un
  parsing correct qui ne l'est pas.
- **L'ordre des attributs d'un `.rels` n'est pas garanti** (mesuré : le deck réel
  écrit `Id`, `Type`, `Target`, un autre outil peut écrire autrement).
  `ooxmlRelationshipMap` lit donc chaque `<Relationship>` **en bloc** puis y
  cherche chaque attribut séparément, au lieu de supposer une séquence. Une
  relation sans `Target` est ignorée, jamais rendue à moitié.
- **La liaison slide ↔ notes passe par les rels de la SLIDE**
  (`ppt/slides/_rels/slideN.xml.rels`, relation de type `notesSlide`), jamais par
  le numéro : `notesSlide3.xml` n'est pas nécessairement la note de la troisième
  slide affichée — **mesuré sur le deck réel, où `notesSlide2.xml` est la note de
  la slide 17**. Même piège que l'ordre, même garde (`pptxNotesTarget`, pure) : il
  serait absurde de résoudre soigneusement l'ordre pour apparier les notes au
  jugé.
- **La découpe est shape → paragraphe (`a:p`) → runs**, et c'est LA décision
  d'implémentation du format. Elle a été **mesurée** sur la slide 2 d'un deck
  réel, pas devinée : le balayage plat des `a:t` rend 160 fragments d'un ou deux
  mots — illisible, les runs étant coupés par les changements de mise en forme ;
  par shape avec runs concaténés, 30 blocs mais libellé et personne **collés**
  bout à bout ; shape → `a:p` → runs, 30 blocs au bon niveau (la forme
  `"Pilotage des Risques\nAlex Durand"`). Un balayage plat produirait la
  bouillie qu'on reproche au serveur, à l'envers. **Les exemples de cette doc
  et des tests sont NEUTRES** : les fixtures de `untracked/test-files/` sont des
  documents à ne pas divulguer, et rien de versionné n'en cite le contenu — ni
  assertion, ni donnée de test, ni commentaire. Un exemple n'a pas besoin d'être
  authentique pour porter une forme.
- **Le parcours descend DANS les `p:grpSp`, et c'est le gain net du format.**
  `slide.shapes` de `python-pptx` **n'itère pas dans les groupes** : sur la
  slide 2 du deck réel, **83 des 160 fragments** sont imbriqués dans des shapes
  groupées, et ce sont les noms et les rattachements de l'organigramme — soit
  exactement l'information pour laquelle on ouvre ce fichier. Le serveur en voit
  77, le natif les voit tous. Corollaire de méthode : le balayage `a:t`, qui
  pouvait passer pour une approximation grossière face à une API objet, est en
  réalité **plus fidèle** en volume — et la vérification a été faite avant de le
  dire.
- **Les tableaux (`a:tbl` d'un `p:graphicFrame`) sortent en lignes « a | b | c »**,
  même forme que `htmlTableToText` côté docx : deux documents de formats
  différents ne doivent pas se lire de deux façons.
- **Les images sont ANCRÉES dans le texte extrait** (lot AC-1), sous la forme
  `[image: ppt/media/image7.png — « Blockchain »]`. Le texte ne portait
  auparavant aucune trace du passage d'une image : un modèle qui sortait
  `ppt/media/image7.png` du conteneur n'avait aucun moyen de la raccrocher à la
  slide où elle sert. C'est un défaut d'**ancre**, pas d'extraction — la donnée
  de liaison est dans les `.rels`, que le code décompressait déjà.
  - **L'ancre est le CHEMIN de la pièce, et rien d'autre.** Pas de
    matérialisation façon `docs__render_page` : le modèle va chercher les octets
    lui-même en ouvrant le `.pptx` comme une archive. Le filtre `unzipSync`
    continue de **ne jamais décompresser `ppt/media/`** — c'est ce qui garde
    l'ouverture d'un deck de 5 Mo peu coûteuse, et on ne veut que le chemin.
    Si la matérialisation se fait un jour, elle empruntera le chemin `attId`
    **existant** (piège 19, corollaire V-8), jamais un second chemin.
  - **La branche vise « un nœud portant un `a:blip` », jamais `p:pic`
    littéralement.** Mesuré : les 5 images d'une fixture réelle vivent sous
    `p:oleObj < mc:Fallback` (graphiques think-cell embarqués en OLE, dont le
    `.emf` est le rendu de secours). Cibler `p:pic` les raterait toutes.
  - **`mc:AlternateContent` est traité explicitement**, sinon chaque image OLE
    sort **deux fois** — le `walk` descendait dans `mc:Choice` ET `mc:Fallback`
    par son `else`. On retient le `Fallback`, qui porte le raster réellement
    présent dans le zip.
  - **Le libellé est un BONUS, jamais l'ancre** : 95 % de `descr` sur une
    fixture mesurée, **0 %** sur l'autre. Le bloc reste utile sans lui. Les
    `descr` auto-générés par Office (suffixe `Description générée
    automatiquement`) sont **retirés** : « Une image contenant dessin » est du
    bruit, et un libellé faux coûte plus cher qu'un libellé absent. Le `name`
    (`Image 3`, `Object 63`) n'est **jamais** un libellé — c'est de la
    numérotation automatique. Le libellé se cherche en **remontant** du blip
    vers son nœud porteur : le chercher en descendant depuis un groupe
    collerait le premier `descr` du sous-arbre à toutes ses images.
  - **Le doublon PNG/SVG est déduplique.** Les icônes Office modernes sont
    stockées deux fois, liées par `asvg:svgBlip` **dans le même `a:blip`** (120
    SVG pour 121 PNG sur une slide mesurée). On annonce le raster, lisible par
    un modèle vision, et on tait le jumeau vectoriel. **Ne jamais parcourir
    `ppt/media/` pour énumérer** : on compterait double.
  - **Cap par slide obligatoire** (`PPTX_MAX_IMAGE_ANCHORS = 24`). La slide 4
    d'une fixture référence **241 médias** : sans cap, une seule slide noie le
    tool result. Le dépassement est **annoncé avec son compte**, jamais tronqué
    en silence.
  - **Les blocs sont TYPÉS `{type: 'text'|'table'|'image', text}`**, là où
    `pptxShapeBlocks` rendait des chaînes nues. C'est ce qui permet à
    `pptxSlideExcerpt` d'**écarter les ancres de l'extrait de listing** (241
    chemins de fichiers n'aident pas à *choisir* une slide) sans les reconnaître
    à un préfixe de chaîne, couplage qui dériverait. `docxHtmlToBlocks` rend
    déjà `{type, level, text}`. Corollaire : aucun consommateur ne fait
    `String(bloc)` — qui rendrait `[object Object]`, chaîne **non vide**, donc
    un extrait pollué qu'aucune assertion de non-vacuité ne distingue d'un vrai
    texte. `pptxBlockText` est le seul lecteur de la forme d'un bloc.
  - **Les notes ne reçoivent pas de rels**, donc pas d'ancre : une pièce de
    notes porte un `sldImg` (l'image de la diapositive), déjà écarté par
    `PPTX_NOTES_SKIP_PH` — ne pas passer les rels ferme la seconde voie.
  - **Testabilité** : `pptxShapeBlocks` prend un `Document` (`DOMParser`, absent
    de QuickJS) et reste **intestable** sous le runner. Tout ce qui décide en a
    donc été sorti en pures sur chaînes — `ooxmlImageLabel`, `formatImageAnchor`,
    `pptxDedupeImageRefs`, `capImageAnchors`, `pptxBlockText` — le DOM ne
    servant plus qu'à collecter `{embed, descr, name}`. Le parcours lui-même est
    couvert par `verify-pptx-native.mjs`.
- **Le listing retombe sur un EXTRAIT quand le titre manque** (décision 6, et
  **ajout de périmètre assumé** — `mcp_docs` ne le fait pas). Le titre est extrait
  par la règle exacte de `slide.shapes.title` (le `p:sp` dont le `p:ph` porte
  `type="title"` ou `"ctrTitle"`), donc parité stricte sur ce point — mais **6
  slides titrées sur 71** dans le deck réel : `pptx_list` du serveur produit
  soixante-cinq lignes « (sans titre) », ce qui ne permet pas au modèle de
  choisir une slide, seulement d'en lire au hasard. **Porter le format à
  l'identique aurait été porter un défaut** : c'est le seul endroit du lot où la
  parité stricte est le mauvais objectif. L'extrait vient des **blocs** (jamais du
  balayage plat, qui donnerait du bruit à la place d'un repère) et il est **borné**
  (`PPTX_EXCERPT_CHARS = 90`, coupe sur un mot entier) — 71 slides × un extrait,
  c'est un listing qui compte dans le contexte.
- **Les notes de présentateur sont dans le périmètre** (décision 5), et c'est un
  **dépassement volontaire de la parité** : `python-pptx` les expose, le serveur
  ne s'en sert pas. C'est le bon endroit pour dépasser — dans une présentation,
  les slides portent des mots-clés et les notes portent le propos ; servir les
  slides seules donnerait au modèle le squelette en lui cachant le contenu. Elles
  sont **séparées du corps par un intertitre explicite** (`--- Notes de
  présentateur (slide N) ---`), sans quoi le modèle attribuerait au public ce qui
  visait le présentateur.
- **Le filtre de placeholders des notes n'est pas cosmétique**
  (`PPTX_NOTES_SKIP_PH = ['sldNum', 'sldImg', 'ftr', 'dt']`). Les quatre
  `notesSlides` du deck réel sont **vides** de propos mais portent un champ de
  numérotation : un balayage naïf rendrait `"Notes view: 17"` comme note de
  présentateur — du chrome de gabarit présenté comme du contenu, exactement le
  plausible-et-faux que le lot refuse.
- **Le selector est un NUMÉRO** (`'3'` ou `'2-5'`), et `parsePageSelector` est
  réutilisée **telle quelle** : c'est le même `N`/`N-M` que le PDF. Une slide n'a
  pas de nom stable à viser (six sur soixante-onze portent un titre), contrairement
  à une feuille Excel ou à une section Word. Le numéro est celui de l'**ordre de
  présentation**, résolu à l'ouverture. La notice de clamp part **avec le texte**,
  comme pour le PDF : une plage ramenée en silence ferait conclure que le deck
  s'arrête là.
- **`docsReadAckHead` : le mot d'unité vient de la table dans les DEUX branches.**
  La branche numérique codait « Page » **en dur** depuis V-4, l'unique format à
  selector numérique d'alors — la ligne `pptx` de `DOC_ACK_UNITS` portait déjà
  `read: 'Slide'` sans que rien ne l'atteigne. Défaut **préexistant** révélé par le
  troisième format, exactement comme `sourceName` l'avait été par le deuxième :
  **un deuxième (puis un troisième) occupant d'une abstraction est ce qui révèle
  ce que le premier laissait passer.** L'accord de genre suit l'unité (« Slides
  2-5 lues », « Membre 3 lu »).
- **`pptxReadResourceName` suffixe en `-sN`**, pas `-pN` : dérivée de
  `docReadResourceName` comme `pdfReadResourceName`, dont elle ne diffère que par
  la lettre — deux extraits du même deck ne doivent pas se recouvrir dans la
  bibliothèque.
- **Description de bibliothèque** (`describePptxForLibrary`, quatrième entrée de
  `DOC_DESCRIBERS`) : le **listing seul**, sans aperçu supplémentaire. C'est le
  seul describer dans ce cas, et pour une raison : le listing d'une présentation
  **porte déjà le texte**, puisque le repli d'extrait le met dans chaque ligne. En
  rajouter ferait de la description une lecture.
- **`DOCS_DOCTRINE` passe en v6, et la puce serveur DISPARAÎT** : le PowerPoint en
  était le dernier occupant. Plus aucun format connu n'est renvoyé vers un outil
  serveur — les cinq (zip, PDF, Excel, Word, PowerPoint) ont leur lecteur natif, et
  le cas d'un format inconnu reste rattrapé par `docsUnsupportedFormatMessage`, qui
  nomme au moment de l'appel le serveur réellement branché. La doctrine décrit ce
  qui est vrai quand elle est lue, jamais ce qui est prévu.

**Création d'archives (lot V-2, `docs__pack`) :**
- `docs__pack(handles[], name?)` — agrège **N** ressources déjà stockées en
  **une** archive zip téléchargeable. Premier outil du namespace `docs__` à
  **écrire** un format plutôt qu'à le lire : le namespace suit le **format**, pas
  le sens de l'opération (décision 1 du lot — nom identique au serveur, pour que
  la disparition de `mcp_docs` reste invisible au modèle). Handler
  **asynchrone** (`ensureFflate` + `_storeBlock`). Ne crée **aucun** contenu :
  les ressources doivent déjà exister, et la description vue par le modèle porte
  cette borne négative explicitement.
- **Chaque entrée de `handles` est un objet `{ handle, path? }`**, et la chaîne
  nue n'est **pas** acceptée. Le refus est explicite plutôt que tolérant : une
  chaîne nue ne peut pas porter de `path`, donc l'accepter en silence laisserait
  le modèle croire que son chemin a été pris en compte. Changement **cassant**
  assumé et gratuit — `docs__pack` est adressé au modèle seul, et rien de
  persisté ne rejoue d'anciens appels.
- Chaîne : pour chaque entrée `classifyHandleRef` → `resolveHandleRecord(ref,
  ctx)` (**`ctx` explicite**, piège 28) → `resolveZipMemberPath` →
  `validateZipPlan` (utils.js, purs) → `zipSync` → `_storeBlock` en classe
  **`'binary'` explicite** → `formatResourceDescriptor`. Les records sont
  **gelés avant le premier `await`** : le handler est `async`, un état relu
  après un `await` pourrait appartenir à une autre génération (piège 26b).
- **`resolveZipMemberPath(record, path, taken)` est LE point de décision du nom
  de membre**, et la seule fonction que le handler appelle pour ça —
  `buildZipMemberName` reste dessous, appelée par elle, jamais depuis le
  handler. Quatre branches : `path` absent → dérivation historique depuis le
  record ; `path` terminé par `/` → dossier + nom dérivé du record ; `path`
  nommant un fichier → **littéral**, sans complétion d'extension ; `path` vide,
  `.`/`..` ou zip-slip → refus. Un `path` qui nomme un fichier est pris tel
  quel **extension comprise** : si le modèle nomme, c'est sa responsabilité de
  bien nommer, et compléter derrière lui produirait un `notes.md` qu'il n'a pas
  demandé.
- **Dedup sur le nom hérité, REFUS sur le chemin explicite.** La distinction
  porte sur l'**origine** du nom, jamais sur sa forme. Deux ressources d'une même
  conversation s'appellent très souvent `rapport.md` : la collision y est un
  accident, que MIAOU rattrape en silence (`rapport-2.md`). Un chemin écrit
  **deux fois** par le modèle est au contraire une erreur de sa part, et le
  renommer lui cacherait qu'il s'est trompé — donc refus, avec le chemin fautif
  nommé. Les deux régimes partagent **un seul** `taken`, ce qui les fait
  composer au lieu de diverger.
- **La dedup est clefée sur le chemin COMPLET**, jamais sur le basename :
  `a/x.md` et `b/x.md` sont deux membres parfaitement légitimes, et les traiter
  comme une collision serait faux. Corollaire pour la branche « dossier `/` » :
  l'incrément est calculé **dans** le dossier (un `Set` local dérivé du préfixe),
  pour qu'il porte sur le nom (`machins/rapport-2.md`) et jamais sur le dossier.
- **`isZipSlipPath` est réutilisée telle quelle, et c'est délibéré.** Le code ne
  change pas, mais la **posture de menace** si : la garde protégeait un chemin
  *lu* dans une archive tierce, elle protège désormais un chemin *rédigé* par le
  modèle. Même fonction, deux provenances — d'où des tests dédiés à la seconde
  plutôt qu'une confiance héritée de la première.
- **`formatResourceDescriptor`, surtout pas `formatInlineHandleForModel`.** Cette
  dernière ajoute « texte adressable par `js__eval` » — note qui serait **fausse**
  sur un `application/zip` : `js__eval` y décoderait les octets compressés en
  UTF-8 et rendrait du bruit. Et jamais `_makeResourceRef` (piège 26c) : le
  raisonnement « c'est sûr parce que la classe est `binary` » est exactement
  celui qui a coûté le bug du lot M sous une autre classe.
- **La déduplication des noms n'est pas cosmétique.** `zipSync` prend un objet
  `{ nom: octets }` : deux membres homonymes **s'écrasent silencieusement** —
  propriété de l'objet JS, pas de fflate. Or deux ressources d'une même
  conversation portent très souvent le même nom (`rapport.md`, `sortie.txt`).
  `buildZipMemberName` déduplique contre un `Set`, en insérant l'incrément
  **avant** l'extension (`rapport-2.md`, jamais `rapport.md-2`). La casse n'est
  **pas** normalisée : le zip y est sensible, et `Rapport.md` face à `rapport.md`
  sont deux membres distincts.
- **Le nom de membre est un IDENTIFIANT et doit faire l'aller-retour.** C'est par
  lui que `docs__list` puis `docs__extract` reciblent le membre (comparaison
  stricte `e.name === path`). Même exigence que les noms non-UTF-8 payés en
  clôture V-1 : un nom qui ne revient pas à l'identique par `_zipDecodeName`
  rend le membre **inatteignable**. `zipSync` encode en UTF-8 et pose le bit 11,
  donc la branche UTF-8 est prise — structurellement sûr, mais **figé par un test
  d'aller-retour complet** dans le verify plutôt que supposé.
- **Deux tables d'extensions, pas une inversion.** `ZIP_MEMBER_MIME_BY_EXT`
  (ext → mime, V-1) n'est **pas injective** — douze extensions rendent
  `text/plain`. L'inverser programmatiquement donnerait le dernier représentant
  itéré (`text/plain` → `rst`, absurde). `ZIP_EXT_BY_MIME` (mime → ext, V-2) est
  donc écrite **à la main**, avec le représentant canonique de chaque mime, et
  leur accord est gardé par un **test croisé** (`tests/test-zip.js`) qui vérifie
  les deux sens. Même forme que le contrat `zipMemberMime` × `_isTextualMime`
  livré en clôture V-1 : deux fonctions pures qui composent forment un contrat
  que rien ne garde autrement.
- **Les refus vivent dans `validateZipPlan`** (pure, testée) : plan vide, nom
  vide, zip-slip (`isZipSlipPath`, réutilisée, jamais réécrite), doublon
  résiduel, total au-delà de `MAX_INLINE_BYTES`. Comme en V-1, un refus métier
  est un `result` texte **non-`isError`** avec un ack `ok:false` (rouge par
  `ackIsError`) — le modèle re-cible dans le même tour.
- **Le doublon est refusé bien que `buildZipMemberName` l'ait déjà évité.** Ce
  n'est pas redondant : les deux fonctions **composent**, et l'écrasement
  silencieux est précisément le mode de défaillance visé. `validateZipPlan` est
  la garde de dernier ressort.
- **Le cap porte sur le total NON COMPRESSÉ, en amont.** C'est le pic RAM réel :
  les entrées sont déjà en mémoire, `zipSync` construit la sortie par-dessus.
  Aucun second cap sur la sortie compressée — un refus *après* compression aurait
  déjà payé le coût mémoire qu'il prétend éviter, l'inverse exact de la garde
  préventive de V-1 (« on ne décompresse jamais pour découvrir que c'était trop
  gros »).
- **Nom de l'archive** : `normalizeArchiveName` (utils.js, pure) garantit
  l'extension `.zip` sans jamais la doubler, retire le chemin (le nom finit dans
  un record et dans un téléchargement) et retombe sur `archive.zip` si le
  nettoyage ne laisse rien. La casse n'est pas normalisée — c'est un champ rédigé
  par le modèle.
- **Deux acks par appel réussi**, comme `docs__extract` : `_storeBlock` pousse
  `resource_stored`, `docs__pack` ajoute le sien.
- **Le bouton de téléchargement ne vient PAS d'un chemin propre à `docs__pack`.**
  Il vient de l'ack `resource_stored` via `ackDownloadTarget` → `.ack-dl` →
  `downloadAckResource`, déjà câblé (cf. « Téléchargement de la ressource
  désignée par un ack »). C'est ce qui a fait écarter `resource__present`, qui
  coûterait un tour de modèle **et** un `arrayBufferToBase64` sur toute l'archive
  (`makeResourcePresentBlock`) — contradictoire avec ce que V-3 attaque par
  ailleurs. Le modèle reste libre de l'appeler ; on ne l'y **oriente** pas.
- **Le retour au modèle mentionne le téléchargement** (« déjà proposée au
  téléchargement dans le fil »). Délibéré : sans marqueur, un modèle peut
  annoncer à l'utilisateur qu'il doit demander autre chose alors que le bouton
  est déjà là. Précédent exact et documenté : `NOT_PRESENTED_NOTE`
  (`resources.js`).
- **`ensureFflate` garde désormais `unzipSync` ET `zipSync`.** La garde ne
  testait que la première alors que son propre commentaire annonçait que
  l'artefact couvre la seconde « pour V-2 ». Un build CDN partiel aurait échoué
  **tardivement**, dans un handler `async`, au lieu d'échouer au chargement —
  exactement le mode de défaillance que cette garde existe pour empêcher.
- **Le libellé « zip » de la description est daté V-2**, au même titre que celui
  de `docs__list`/`docs__extract` (V-1) : à élargir si la création d'autres
  formats devient native.

**Modification d'archive (`docs__pack` avec `base`) :**
- **Même outil, pas un nouvel outil.** `base` (handle de l'archive à modifier),
  `remove` (chemins à retirer) et `rename` (`{from, to}`) sont trois propriétés de plus sur le schéma de
  `docs__pack`, `handles` devenant facultatif. Un outil dédié aurait coûté une
  définition entière à chaque tour (cf. CLAUDE.md, « Coût en contexte ») ; le
  schéma a pris ~550 caractères (plus ~260 pour `rename`), `DOCS_DOCTRINE` une phrase (~150) pour que la
  capacité soit annoncée hors de la seule description d'outil. Le résultat est TOUJOURS une nouvelle ressource
  `res_…` : les records restent immuables, l'original reste adressable.
- **Aucun membre gardé n'est décompressé.** fflate n'écrit que des archives
  neuves et n'a pas de copie brute d'un membre compressé. Or le central
  directory est en fin de fichier et chaque membre y est un segment d'octets
  autonome : `spliceZipArchive` (utils.js, pur) recopie les segments gardés,
  colle derrière ceux d'une mini-archive `zipSync` des seuls ajouts (d'où CRC et
  deflate gratuits), puis réécrit le central directory (offsets recalculés, champ
  +42) et l'EOCD, commentaire d'archive conservé. Conséquences : un membre
  **chiffré** traverse intact (là où tout décompresser l'aurait transformé en
  bruit sans erreur), un retrait seul ne charge même pas fflate, et l'ordre
  d'origine est préservé — les ajouts suivent, ce qui garde en tête un
  `mimetype` d'EPUB/OpenDocument tant qu'on ne le remplace pas.
- **Géométrie STRICTE, distincte de celle du listing.** `parseZipCentralDirectory`
  tolère une archive abîmée (elle rend ce qu'elle a pu lire) : c'est juste pour
  lister, fautif pour réécrire. `parseZipLayout` refuse donc tout écart, par un
  message nommé : pas de zip, octets après l'EOCD, multi-volumes, valeur Zip64
  saturée, central directory qui ne tombe pas pile avant l'EOCD (données en tête
  d'un auto-extractible), offset local sans en-tête, membre qui déborde de son
  segment. Le **segment** d'un membre court jusqu'à l'offset local suivant (ou le
  central directory) : ça dispense de mesurer un data descriptor (bit 3), dont la
  taille n'est pas fixe.
- **Zip64 redondant accepté** (`_zip64RecordIsRedundant`). Info-ZIP pose un
  record + locator Zip64 dès que l'entrée est un flux (`zip -`), sans qu'aucune
  valeur ne dépasse 32 bits — mesuré sur une archive réelle, qui était refusée
  par la première version. Si chaque valeur du record recoupe l'EOCD classique,
  il est omis à la réécriture ; un vrai Zip64 reste refusé.
- **Nommage : remplacement sur chemin explicite, dedup sur nom hérité**
  (`resolveZipEditMemberPath`, au-dessus de `resolveZipMemberPath`). Même
  principe que la création — la décision porte sur l'ORIGINE du nom : un `path`
  de fichier identique à un membre de la base est un remplacement (seul moyen de
  désigner un membre à remplacer, et sans ambiguïté), un nom hérité qui collide
  avec la base est un accident, rattrapé par `rapport-2.md`. Deux ajouts au même
  chemin explicite restent un refus. La base est déduite des retraits AVANT la
  résolution des ajouts, pour qu'un membre retiré ne provoque plus de dedup.
- **Retraits : comparaison stricte, refus sur chemin sans effet**
  (`resolveZipRemovals`). Même contrat que `docs__extract` (le nom rendu par
  `docs__list`) ; un chemin terminé par `/` vise le dossier et tout son contenu.
  Un chemin qui ne désigne rien est refusé plutôt qu'ignoré : sinon le modèle
  annoncerait avoir retiré un fichier resté dans l'archive.
- **Renommage (`rename: [{from, to}]`) : deux en-têtes recomposés, données
  intactes.** Le nom n'entre ni dans le CRC ni dans le chiffrement (ZipCrypto
  comme AES) : `spliceZipArchive` recompose l'en-tête local et l'entrée du
  central directory d'un membre renommé et recopie le reste du segment tel quel —
  un membre chiffré se renomme sans mot de passe. Deux détails qui font la
  différence entre « renommé » et « renommé chez certains lecteurs » : le nom est
  encodé en UTF-8 avec le **bit 11 posé dans les deux en-têtes** (un nom
  d'origine CP437 laisserait sinon le nouveau nom relu octet par octet), et le
  bloc extra **0x7075** (« Unicode Path », copie UTF-8 du nom écrite par
  Info-ZIP) est retiré (`_zipStripUnicodePathExtra`) — les lecteurs qui le
  connaissent le préfèrent au nom de l'en-tête et verraient l'ancien. Aucun des
  lecteurs disponibles ici (`unzip` de macOS, `zipfile`) n'honore ce bloc : ce
  retrait est couvert en QuickJS seulement.
- **Règles de renommage** (`resolveZipRenames`, pur) : `from` exact, ou dossier
  par préfixe (`to` alors dossier aussi) ; `from` sans effet, déjà retiré, ou
  visé par deux renommages → refus nommé ; `to` passe la garde zip-slip, sans
  segment vide ; collision du nom FINAL avec un membre gardé → refus, jamais un
  écrasement (remplacer reste le rôle de `handles`). L'unicité est jugée sur les
  noms finaux, d'où un échange `a ↔ b` accepté. Les ajouts voient les noms
  APRÈS renommage : un nom libéré peut être réoccupé, et un ajout dont le chemin
  explicite vise la cible d'un renommage est refusé (« renomme ou remplace »),
  plutôt que de perdre l'une des deux intentions.
- **Gardes de plan** (`validateZipEditPlan`) : opération sans ajout, retrait ni renommage
  (copie à l'identique sous un autre id), archive vidée de tout, cap
  `MAX_INLINE_BYTES` sur base + ajouts non compressés (la base n'est pas
  décompressée, mais elle est en mémoire avec la sortie), 65 534 membres.
- **Un Office modifié reste un Office.** La base est reconnue aux OCTETS, jamais
  au mime ; la sortie reprend le mime de la base (`application/zip` si absent ou
  `octet-stream`) et son extension (`normalizeEditedArchiveName` : `name` omis →
  nom de la base, extension de la base garantie sans doublon). Un `.docx` rendu
  en `.zip` ne s'ouvrirait plus d'un double-clic.
- **Ack** : même kind `docs_pack`, avec un champ `zipEdit` `{added, replaced,
  removed, renamed}` (ajouté à `ACK_COPY_FIELDS`) dont la présence fait dire « Archive
  modifiée » ; le bilan est formulé par `formatZipEditTally`, partagé avec le
  retour au modèle. Ce retour nomme le handle de base et précise que l'original
  est inchangé.
- **Vérifié hors navigateur** contre `unzip -t` et `zipfile` de Python :
  archive deflate avec commentaire, archive à data descriptors, membre chiffré
  `zip -P` conservé, flux Info-ZIP à Zip64 redondant, et un `.docx` dont
  `word/document.xml` est remplacé, relu par python-docx. Les fixtures QuickJS
  (`tests/test-zip.js`) sont des archives stockées construites en test, plus
  l'archive Info-ZIP réelle. Le parcours outil complet (refus sans matérialisation, remplacement,
  dedup contre la base, retrait seul, base intacte, base Office) est couvert
  par `verify-zip-pack.mjs`, relu par `docs__list`/`docs__extract`.
