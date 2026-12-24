# Export Markdown, export HTML, téléchargements et horodatages

Où vit le code : l'export HTML standalone (lot G) et la conversion d'un `.md`
externe (lot R) sont dans `src/js/export.js`, séparé d'`ui.js` le 2026-09-25 et
chargé juste après lui ; les purs partagés (`slugTitle`, `exportDateStamp`,
`formatToolAcksHtml`…) restent dans `utils.js`, et les boutons de
téléchargement du fil (`decoratePre`, `downloadMsgMd`) dans `ui.js`.

## Export Markdown et téléchargements

- `downloadFile(filename, content, mimeType)` dans `utils.js` : Blob +
  `createObjectURL` + `<a download>` éphémère + clic programmatique +
  `revokeObjectURL`. **N'est pas un outil LLM.** Point d'entrée unique pour
  tout téléchargement côté client (blocs de code, messages, export conversation,
  et futurs backup/import).
- `slugTitle(title)` dans `utils.js` (pure, testée QuickJS) : slug de nom de
  fichier depuis le titre de conversation. Les lettres accentuées sont
  **translittérées** en ASCII (`normalize('NFD')` + suppression des marques
  diacritiques U+0300–U+036F) **avant** le remplacement du reste par des
  tirets — « café » donne `cafe`, pas `caf` ni `caf-`. Fallback
  `miaou-conversation` si le titre est vide ou ne contient que des caractères
  non alphanumériques (après translittération). Utilisée par `downloadConvMd`
  (`.md`, sans date) et l'export HTML (`.html`, avec date — cf. section
  dédiée ci-dessous).
- `exportDateStamp(now)` dans `utils.js` (pure, testée QuickJS) : horodatage
  `YYYY-MM-DD` déterministe (heure locale, pas d'`Intl`/`toLocaleString`),
  utilisé dans le nom de fichier de l'export HTML.
- `LANG_TO_EXT` / `langExt(lang)` dans `utils.js` : table langage → extension.
  Fallback `.txt` si le langage est absent ou inconnu. `diff`/`patch` y sont
  (et dans la table `EXT`, minimale, d'`EXPORT_SCRIPT`).
- Diff lisible (`docs/rendering.md`) : `decorateExportPre` appelle
  `renderDiffView`, et `EXPORT_CSS` porte une COPIE des règles
  `.diff-rows`/`.diff-view` de `chat.css` — même dette que le reste de la
  feuille figée : à resynchroniser à la main si l'écran change.
- Bouton `.code-dl` dans `decoratePre` (ui.js) : posé aux côtés de `.code-copy`,
  télécharge le contenu brut du bloc.
- **`.msg-dl` (bouton download d'un message assistant) porte l'attribut `hidden`
  à la création** (`assistantHead`) et est révélé uniquement par `finalizeAssistant`
  (message live) **et** `buildMsg` (reload depuis storage). Ne jamais l'afficher
  avant finalisation — le contenu est incomplet pendant le streaming.
  Le contenu brut à télécharger est stocké dans `body.dataset.raw`, posé par
  `finalizeAssistant` et `buildMsg` (chemin reload). Si on retouche l'un ou
  l'autre, s'assurer que `dataset.raw` est bien mis à jour.
- **`.conv-dl-btn` (export de la conversation, les deux formats via
  `onExportConv`) est désactivé (`disabled`) pendant le streaming** via
  `setSending` (ui.js). CSS : `.conv-dl-btn:disabled` masque
  le bouton. `downloadConvMd()` (main.js) ne garde que les rôles `user`/`assistant`
  pour le texte, et inclut l'horodatage par message si `ts` est défini.
- **Marqueurs de référence neutralisés** dans l'export `.md` (`downloadConvMd`,
  `downloadMsgMd`) et la copie d'un message assistant (`copyMsg`) :
  `neutralizeRefMarkers` (utils.js), `conv_ref`/`file_ref` en libellé,
  `web_ref` en lien `[domaine](url)`. Le texte utilisateur n'est pas touché.
  Détail dans `docs/tools.md` (§ « Références dans le texte du modèle »).
- **Traces d'appels d'outils dans l'export.** `formatToolAcksMd(acks)` (utils.js,
  pure, testée QuickJS) rend un groupe d'acks **enrichis** (`args` non null —
  mêmes acks que `expandThread` réinjecte cross-turn, cf. `docs/tools.md`)
  en blockquote Markdown juste avant le texte de réponse du tour : nom de l'outil
  + `— intent` (si présent), arguments (JSON), résultat (ou « Résultat (erreur) »
  si `ackIsError(m)` — prédicat unique partagé avec le rendu live `buildToolAck`
  et l'export HTML, cf. `docs/tools.md` : couvre `m.error` (MCP distant) **et**
  `m.ok === false` (`js__eval`, refus de cap ou plantage guest)), et pour
  `resource_presented` une note `Ressource présentée
  automatiquement : nom (mime) — non incluse dans cet export` (**jamais de
  data-URI/base64 embarqué**, cohérent avec la cascade de blocs non-text (`docs/mcp.md`) — le binaire
  reste en IDB). Un seul appel → « Outil appelé : » ; plusieurs (même `group`) →
  « n outils appelés : » en liste numérotée (compteur **en toutes lettres, jamais
  entre parenthèses** — même formule que le summary de l'export HTML). Troncature pour la lisibilité du
  fichier (n'affecte ni le storage ni le payload modèle) : args/résultat à 300
  caractères, nom de ressource à 60, suffixe `...` simple (pas de mention
  « tronqué »). Acks **legacy** (sans `args`) restent **omis** de l'export, comme
  avant cette fonctionnalité — pas de fallback sur le label compact écran.
  Buts de la suite d'appels (lot AW, cf. `docs/tools.md`) : quand la bulle en
  porte, une ligne `> *But : …*` précède les appels de chaque but, et l'export
  HTML pose un `.tool-ack-goal` (échappé) avant ses intentions — mêmes segments
  que le fil (`ackGoalSegments`), donc ordre d'affichage. Sans but, rien ne
  change.
  `downloadConvMd()` tamponne les acks enrichis qui précèdent un message
  assistant (même motif que `renderThread`) ; `downloadMsgMd()` (ui.js) retrouve
  les acks de son propre tour en remontant `currentThread` depuis `msgIndex(wrap)`.
- **`.msg-ts` user est un sibling de `.bubble`**, pas un enfant — `align-items:
  flex-end` du `.msg.user` gère l'alignement à droite. Ne pas le mettre à
  l'intérieur du bubble (sinon il serait exclu/recréé lors des reconstructions
  de `bubble.innerHTML` comme dans `cancelEdit`).

## Export HTML standalone (lot G)

Export d'une conversation en un fichier `.html` autonome, zéro-JS, ouvrable
hors MIAOU (mail, partage). Étape G-1 : socle de fonctions pures (le
générateur de template complet et le bouton topbar sont des étapes
ultérieures du même lot).

- **Le repli à deux étages (ticker, brief N) est LIVE-ONLY** — `formatToolAcksHtml`/
  `EXPORT_CSS` en sont indépendants, aucun impact (cf. `docs/tools.md`).
- **`formatToolAcksHtml(acks)`** dans `utils.js` (pure, testée QuickJS) :
  sœur HTML de `formatToolAcksMd` — même seuils de troncature
  (`EXPORT_ARGS_MAX`/`EXPORT_RESULT_MAX`/`EXPORT_RESNAME_MAX`), même politique
  `resource_presented` (nom + mime, jamais de binaire/data-URI), mêmes acks
  legacy (sans `args`) omis. **Trois paliers** (allégé après le repli à deux
  étages du thread live, brief N — l'export suit désormais le même geste
  d'allègement en usage agentique) :
  1. replié : `<details class="tool-trace">` fermé par défaut, `<summary>`
     ne porte QUE le compteur (« 1 outil appelé » / « n outils appelés »,
     sans parenthèses ; couleur `--text-2`, volontairement discrète — pas
     `--accent`).
  2. 1er clic (ouvre le `<details>`) : liste d'intents visible
     (`.tool-ack-preview-list`, une `.tool-ack-preview` par ack — imite
     `.tool-ack` du thread live : bordure gauche + icône outil générique
     `EXPORT_ACK_ICON`, une seule icône pour tous les kinds, pas de
     dépendance à `ACK_KINDS`/acks.js hors de portée depuis `utils.js` — +
     `m.intent` si présent, sinon fallback `<code>name</code>`). Un ack en
     échec (`ackIsError`) porte la classe `ack-error` : icône `--err`, label
     `--err-soft` — mêmes couleurs que `.tool-ack.ack-error` du thread live.
  3. clic sur la liste d'intents : bascule vers le détail JSON (`<ul>`,
     séparateur `border-top` discret entre `<li>` consécutifs). La première
     ligne d'un ack en échec (nom + intent) est enveloppée dans
     `<span class="ack-head-error">` (couleur `--err-soft`).
  4. clic sur le détail JSON : **revient** à la liste d'intents (cycle, pas
     de cul-de-sac).
  Le cycle intents ↔ JSON (paliers 3/4) n'est **pas** un second `<details>`
  imbriqué : un `<details>` interne ne serait pas réinitialisé par le DOM à
  la fermeture du parent (testé — l'état `open` d'un `<details>` imbriqué
  survit à la fermeture de son parent), ce qui bloquerait en JSON après un
  collapse/reopen sans porte de sortie. À la place : une paire de
  `<input type="radio">` masqués (`.tt-radio`, `opacity:0`) + deux
  `<label for="…">` cliquables (`.tt-view-intents`/`.tt-view-json`,
  `EXPORT_CSS`) pilotées par le sélecteur `.tt-radio + .tt-radio:checked ~`
  — zéro JS, fonctionne même en export statique (`exportInteractive:
  false`). Ordre DOM figé (radio intents, radio json, label intents, label
  json) : le sélecteur CSS en dépend, ne pas réordonner sans l'ajuster.
  Fermer puis rouvrir le `<details>` externe **ne réinitialise pas** le
  choix radio (contrairement à un `<details>` imbriqué) — assumé : le
  besoin réel était une porte de sortie cliquable, pas une remise à zéro au
  collapse. **`escHtml` systématique** sur `name`, `intent`, les arguments
  JSON et le résultat (preview ET détail JSON) : ce sont des chaînes
  d'origine modèle/outil, et c'est l'unique chemin de concaténation
  string→HTML de tout l'export (cf. note de piège dans
  `CLAUDE.md`/`docs/pitfalls-detail.md`) — toute future extension qui
  ajoute un chemin similaire doit `escHtml` de la même façon.
- **`exportableAckImageKey(ack)`** dans `utils.js` (pure, testée QuickJS,
  lot Gbis) : miroir des règles image de `placeToolAck` (acks.js). Retourne
  `{ by: 'id' }` (`resource_presented`, `resource_stored`), `{ by: 'attId' }`
  (`attachment_recalled`) ou `null` (kind non porteur d'image, ou id/attId
  manquant). Ne fait **que** la sélection — le lookup cache et le filtre
  `image/`/`class !== 'inline'` restent dans `renderExportBody` (voir ci-dessous),
  seul à avoir accès au cache resources.
- **`ackImageIsDisplayable(ack)`** (utils.js, pur, lot V-8) — **prédicat UNIQUE
  d'affichage d'une image d'ack**, consulté par `placeToolAck` (écran) ET par
  `exportableAckImageKey` (export). L'export reste donc bien un **miroir** de
  l'écran : la règle n'est pas dupliquée de part et d'autre, elle est partagée.
  Deux filtres écrits séparément divergeraient en silence au premier changement —
  c'est le bug du lot Gbis lui-même (image visible en live, absente de l'export).
  Une seule exclusion aujourd'hui : la page de PDF rendue pour le modèle
  (`origin: 'docs_render'`), matière de travail dont seul l'ack — libellé et
  bouton de téléchargement — reste dans le fil. Les images **rapportées** par le
  modèle (`fetch_url`, `resource__present`) et les **rappels de pièce jointe**
  utilisateur sont inchangés (cf. `docs/documents.md`).
- **`resolveConvRefs(text, opts)`** (ui.js) gagne un paramètre optionnel
  `opts.asPlainText` (défaut `false`, comportement écran **inchangé**). En
  mode `asPlainText`, une référence de conversation vivante est rendue en
  **label nu échappé** (pas de `[label](#miaou-conv:…)`) car le lien
  `#miaou-conv:` ne résout jamais hors MIAOU (brief G, règles de contenu — « no dead
  links »). Le tombstone `~~label (supprimée)~~` reste inchangé dans les deux
  modes (c'est déjà du texte, pas un lien). `renderMd(text, opts)` transmet
  `opts` à `resolveConvRefs` en passe-plat.
- **`buildExportHtml({ title, dateDisplay, theme, styleCss, bodyHtml, scriptTag, kind, wideTables })`**
  (export.js, pure — mais **pas** couverte par le runner QuickJS, malgré une
  mention historique contraire : `tests/runner.py` ne l'appelle pas ; référencer
  `LOGO_SRC` — global de main.js — y est donc sans danger) : assemble le
  squelette `<!doctype html><html><head>…</head><body>` (pas de `data-theme` sur
  `<html>` : la case `#theme-switch` est seule source de vérité, cf. plus bas ;
  topbar logo+titre, `bodyHtml`, footer daté « Généré par MIAOU » — le nom pouvant porter un
  lien vers le dépôt, cf. plus bas —, `scriptTag` avant
  `</body>`). Un seul `<link>` (favicon, cf. ci-dessous) ; pas de CDN/CSS externe
  (Prism inliné). Le `<script>` n'est plus interdit (**décision zéro-JS révisée**, cf.
  ci-dessous) : il est composé par l'appelant dans `scriptTag` (vide → export
  strictement statique, ou `<script>…</script>` → progressive enhancement). Le
  `styleCss` (tokens + `EXPORT_CSS` + `PRISM_THEME_CSS`) est de même composé par
  l'appelant — `buildExportHtml` reste pur en ne faisant qu'insérer des strings
  déjà assemblées.
- **Favicon.** `<link rel="icon" href="LOGO_SRC">` — même logo data-URI que la
  sidebar (source unique, `main.js`). Statique, présent inconditionnellement
  (indépendant de `exportInteractive`/`scriptTag`).
- **Métadonnées de preview de lien (Open Graph).** Le `<head>` porte `og:title`
  (= titre de conv), `og:description`/`<meta name="description">` (= `« {titre}
  — exporté depuis MIAOU le {date} »`, `ogDesc`), `og:site_name=MIAOU`,
  `og:type=article`, `og:image` (= `LOGO_SRC`, data-URI). But : quand l'export
  est partagé dans Teams/Slack/Discord, ces balises pilotent la carte de
  preview — sinon le crawler pêche au hasard un texte de la page (typiquement
  le footer « Généré par MIAOU »). **Échappement `escHtml` systématique** sur
  chaque `content=` (un titre avec `"` casserait sinon l'attribut). **Limites connues
  et assumées** (ne pas re-investiguer sans URL réelle) : (1) `og:image` en
  **data-URI est ignoré** par la plupart des crawlers (Teams inclus) — ils
  exigent une URL http(s) fetchable ; sur une pièce jointe locale, pas de
  vignette. La balise reste (coût nul, honorée par quelques lecteurs). (2) Le
  **style de la carte** (fond/texte) est celui du client (Teams), pas pilotable
  par la page. (3) Certains clients ne génèrent une preview **que pour des URL**,
  pas pour un fichier `.html` joint — auquel cas même titre/description peuvent
  ne pas s'afficher. La seule voie vers une preview riche complète (image
  comprise) est d'héberger l'export derrière une URL publique, hors du modèle
  « fichier autonome ».
- **Zéro-JS révisé (progressive enhancement, réglage `exportInteractive`).** La décision d'origine
  d'origine posait l'export comme strictement zéro-JS, abandonnant les boutons
  copier/télécharger. Révisé : le réglage `exportInteractive` (défaut `true`,
  `storage.js`) gouverne l'ajout d'un `<script>` inline (`EXPORT_SCRIPT`) qui
  **révèle** au chargement les boutons copier (`navigator.clipboard`) et
  télécharger (`Blob`) sur chaque bloc de code. Décoché → `scriptTag` vide →
  export identique à l'ancien zéro-JS (barre de langage comprise, cf.
  `decorateExportPre`). Les bénéfices du zéro-JS d'origine (sûr à ouvrir, pas de CSP,
  pas de dérive de re-parsing) restent atteignables **sur option**. La barre
  de langage, elle, est **toujours statique** — indépendante du réglage.
  **Depuis le lot R**, `EXPORT_SCRIPT` porte un second rôle : la mémorisation du
  thème choisi. La **bascule** de thème, elle, est du markup statique et ne
  dépend PAS du réglage (cf. section dédiée plus bas).
- **`EXPORT_SCRIPT`** (export.js, constante template string, injectée seulement si
  `exportInteractive`) : script **autonome** (l'export n'a aucun global MIAOU —
  `downloadFile`/`sanitizeDownloadName`/`LANG_TO_EXT` réimplémentés inline en
  minimal). Parcourt les `<pre>`, ajoute dans le `.code-head` (déjà présent) un
  `.code-actions` avec deux boutons câblés à `code.textContent` /
  `code.getAttribute('data-filename')`. `exportConvHtml` échappe `</` du script
  (`.replace(/<\//g, '<\\/')`) avant de l'insérer dans le `<script>` porteur —
  même parade défensive que `build.py` sur `__MIAOU_CONFIG__` (EXPORT_SCRIPT
  n'en contient pas aujourd'hui, mais la garde évite qu'un futur ajout casse
  silencieusement le `</script>`).
  - **Commentaires : `//` en pleine ligne UNIQUEMENT (règle dure).** Le build
    retire les commentaires d'`EXPORT_SCRIPT` (`strip_export_script_comments`,
    build.py) pour qu'ils ne partent pas dans chaque export interactif — mais
    avec une passe volontairement bête (`strip_line_comments_only`) : elle
    supprime les lignes dont le premier caractère non-blanc est `//`, et ne
    regarde **jamais** l'intérieur d'une ligne de code. Raison : le corps
    d'`EXPORT_SCRIPT` est du JS vivant **dans un template literal**, où les
    échappements sont doublés (un `\\` en source produit un `\` à
    l'exécution) — un scanner JS complet (`strip_js_comments`) n'y lit donc pas
    la même chaîne que le moteur, et son arbitrage division/regex literal n'est
    plus fiable. Conséquence à respecter : **jamais de bloc `/* */`, jamais de
    `//` en fin de ligne de code** dans `EXPORT_SCRIPT` — ils survivraient au
    strip et partiraient en silence dans tous les exports. Deux tests de
    `run_build_unit_tests` gardent la règle sur la source réelle (« aucun bloc
    `/* */` », « aucun `//` en fin de ligne de code ») : elle échoue à
    l'écriture, pas à la relecture de cette doc. Même posture pour `EXPORT_CSS`,
    nettoyé lui par `strip_css_comments` (scanner CSS à deux contextes, sûr) via
    `strip_export_css_comments`.

    **Le backtick, lui, fait désormais échouer le build.** C'est l'autre moitié
    du piège 22 et la plus coûteuse : un backtick écrit dans le corps de l'une
    des deux constantes — en pratique dans un commentaire, seul endroit où l'on
    y rédige de la prose — **clôt le template literal** par avance. Le build
    réussissait, `dist/miaou.html` était produit, et c'est le **chargement** qui
    cassait, sur un `Uncaught SyntaxError: Invalid or unexpected token` pointant
    une ligne du bundle qui ne désigne pas la source fautive. Les passes de
    strip détectent bien la situation (leur corps candidat contient un
    backtick), mais réagissent en **no-op silencieux** : c'est la bonne posture
    pour un nettoyage cosmétique, et la mauvaise pour un défaut — le silence est
    précisément ce qui a laissé passer l'erreur deux fois (lot R, puis la
    correction du débordement des tableaux). `check_export_literal_integrity`
    (build.py), appelée **avant** tout strip, lève donc une `SystemExit` en
    nommant la constante et la ligne. Son critère est celui du moteur JS : le
    corps délimité par la **première** ligne `` `; `` ne doit contenir aucun
    backtick — ne pas chercher au-delà, le corps d'`EXPORT_CSS` engloberait
    `EXPORT_SCRIPT`, dont le backtick d'ouverture est légitime. Pour citer du
    code dans ces commentaires, écrire le terme nu (`100cqw`, `display:block`),
    sans délimiteur.
  - **Images cliquables → nouvel onglet (lot Gb2, décision A.4).** Le même
    script pose au chargement un handler de clic sur les images ouvrables :
    images modèle (`img.tool-block-img`, lot Gbis) et vignettes de chips user
    image (`.att-chip` contenant `img.att-thumb` — clic sur le **chip entier**,
    cible plus large). Le data URL est **lu depuis le DOM** (`img.src`, posé par
    `renderExportBody`), **jamais interpolé dans le script** (piège 21). La
    navigation top-level vers un `data:` étant bloquée par les navigateurs, le
    handler convertit le data URL en `Blob` (décodeur base64 minimal
    `dataUrlToBlob`, l'IIFE n'a aucun global MIAOU) → `URL.createObjectURL` →
    `window.open(url, '_blank')`. Curseur `zoom-in` posé sur les cibles.
    **Fallback / dégradation** : conversion en échec → aucune action (pas de
    fallback `location = data:`, interdit) ; **export statique**
    (`exportInteractive` décoché, script absent) → images **visibles mais non
    cliquables** — pas d'enveloppe `<a>` posée statiquement (décision A.4 :
    liens interactifs seuls, évite le doublement des octets base64 `src` +
    `href`). Les chips **non-image** restent inertes (pas de `.att-thumb`, donc
    ignorées par la boucle de découverte).
- **`decorateExportPre(scope)`** (export.js, DOM — pas QuickJS) : appelée par
  `renderExportBody` après le highlight Prism. Insère dans chaque `<pre>` un
  `.code-head` **statique** = un seul `<span class="code-lang">` (langage lu
  depuis `language-xxx`). **Zéro bouton, zéro onclick** (ils seraient perdus par
  la sérialisation `innerHTML`, et l'export n'a pas les globals) — les actions
  sont l'affaire d'`EXPORT_SCRIPT` au runtime. À ne pas confondre avec
  `decoratePre` (live), qui pose barre **et** boutons câblés en une passe.
- **`renderExportBody(thread, convId)`** (export.js, DOM/marked — pas QuickJS) :
  construit un **fragment détaché** (jamais de lecture/mutation de `#thread`
  live), itère `thread` en tamponnant les acks précédant un message
  `assistant`. **Le buffer empile TOUS les acks** (comme `renderThread` live,
  PAS comme `downloadConvMd` qui ne garde que les enrichis) : le filtre
  `args != null` ne s'applique **qu'à la trace textuelle** (`traceAcks` →
  `formatToolAcksHtml`), pas au rendu d'image (lot Gbis ci-dessous). Distinction
  **payée** : un ack image secondaire — ex. `resource_stored` créé par
  `internResourcesFromResult` en sous-produit d'un `fetch_url`, jamais enrichi
  par `onEnrichLastAck` (qui vise le `fetch_url`), donc sans `args` — voyait son
  image masquée dans l'export alors qu'elle est en cache et s'affiche en live
  (image « trouvée par le modèle » absente de l'export). Même cas pour les acks
  legacy antérieurs à l'enrichissement cross-turn. **Ordre dans le message
  assistant : `meta → reasoning → outils appelés → images → corps`** (le
  raisonnement précède l'appel d'outils qu'il motive) ; les acks précédant un
  `user` sont silencieusement droppés (même choix que `downloadConvMd`, pas une
  régression).
  Pastilles de source reprises après rendu par `exportWebRefPills` : leur
  infobulle à deux étages devient un `title` natif sur deux lignes
  (`exportNativeTip` ne garderait que le premier, or le second dit si la page
  a été consultée), et chaque favicon — une data-URL recopiée à CHAQUE
  citation, jusqu'à 32 Ko — n'est plus écrite qu'une fois par favicon
  distincte, en règle de fond `.wr-fav-N` dans un `<style>` en tête du corps
  (`exportFaviconCss`, pur, qui revalide chaque source par `isSafeIconSrc` :
  c'est la regex qui rend l'interpolation dans `url("…")` sûre). Les favicons
  sont déjà des data-URL matricielles : le fichier n'appelle aucun réseau.
  Corps assistant via `renderMd(content, { asPlainText: true, refCtx, webSources })`
  (conv_ref et file_ref déliés en libellé nu ; `refCtx` est la conversation
  exportée, pas forcément celle affichée, pour le nom de repli d'un fichier ;
  `web_ref` en pastilles, état et libellé lus dans `webSources`, le registre
  du thread EXPORTÉ — même HTML qu'à l'écran, mais aucune repliée derrière
  « +N », un document n'ayant rien à déplier ; pointillés pour une page non
  consultée et flèche au survol, CSS porté à la main dans `EXPORT_CSS`, piège
  22), reasoning en `<details class="reasoning">` **fermé** par défaut, avec
  le contenu (`.reasoning-content`) **imbriqué DANS le `<summary>`** — même
  motif que `formatToolAcksHtml` (le détail est dans le summary, pas en frère) :
  tout le bloc est une zone de clic pliable **sans JS** (cf. piège
  `<details>/<summary>`, CSS `.reasoning:not([open]) .reasoning-content {
  display:none }`). Corps user via
  `renderUserMd`, attachments réutilisant `attChipHtml(att, thumb, false,
  null)` — `removable=false` et `conversationId=null` suppriment
  respectivement `.att-remove` et `.att-promote` (aucune de ces affordances
  n'a de sens dans un fichier zéro-JS). Après peuplement du fragment, si
  `highlightEnabled` et `window.Prism`, `Prism.highlightAllUnder(fragment)`
  pré-tokenise le code (voie B) : les `<span>` de coloration Prism sont
  sérialisés dans le HTML exporté, donc **déjà coloriés à l'ouverture, sans
  JS**. Un langage jamais affiché à l'écran (grammaire non chargée par
  l'autoloader Prism) reste en texte brut — dégradation gracieuse, pas de
  crash (cas limite v1 acceptable). **Async depuis le lot E4** : après le
  highlight Prism et `decorateExportPre`, `await embedExportMermaid(fragment)`
  (ci-dessous) — le reste de la construction est synchrone.
  - **Images modèle embarquées (lot Gbis) : parité reload.** Dans la branche
    assistant, après `formatToolAcksHtml(pendingAcks)` et **avant** le
    `<div class="body">` (miroir du DOM live, `placeToolAck`), on ré-émet les
    images persistées en IDB portées par les acks du groupe. La **sélection**
    est pure et testée QuickJS (`exportableAckImageKey(ack)` dans `utils.js`,
    ci-dessous) ; le **lookup cache** reste dans `renderExportBody` (seul à
    avoir `getCachedRecord`/`getCachedRecordByAttId`). Pour chaque ack retenu :
    `resource_presented` → `getCachedRecord(ack.id)` ; `resource_stored` → idem
    mais **écarté si `record.class === 'inline'`** (stocké mais non affiché auto,
    comme en live) ; `attachment_recalled` → `getCachedRecordByAttId(ack.attId,
    ack.convId)`. Bloc émis **seulement si `record.mime` commence par `image/`**,
    en `<div class="tool-block"><img class="tool-block-img" src="<dataURL>"
    alt="<escHtml(name)>"></div>`, `dataURL = 'data:' + record.mime +
    ';base64,' + arrayBufferToBase64(record.data)`. **`escHtml` sur `src` et
    `alt`** (piège 21 : `record.mime`/`record.name` viennent du stockage MIAOU,
    pas du texte modèle, mais échappés quand même en position d'attribut ; le
    base64 est construit par nous). **Record absent → rien** (fenêtre de course
    théorique : export déclenché juste après ouverture, avant que
    `loadConversationResources` fire-and-forget ait peuplé le cache) — **pas
    d'`await` IDB dans ce chemin**, dégradation identique à aujourd'hui.
    **Non-parité assumée** : les blocs non-text éphémères en échec de stockage (jamais
    internés en IDB) ne sont pas exportés — hors périmètre (décision Gbis §0.3),
    comme ils sont absents au reload live. Le gate anti-doublon des blocs non-text du live
    (`getPendingToolBlocks().length === 0` sur `resource_stored`) n'est **pas**
    transposé : aucune file pendante à l'export. Affichage **pleine largeur**
    (décision A.2), curseur/lien de clic posés uniquement en interactif (Gb2).
- **`embedExportMermaid(container)`** (export.js, DOM/async — pas QuickJS, lot E4) :
  passe Mermaid de l'export. Chaque `code.language-mermaid` du fragment devient
  un **SVG embarqué statiquement** (`.mermaid-view` — visible à l'ouverture du
  fichier, **sans JS**), la source surlignée restant disponible repliée dans un
  `<details class="mermaid-src">` : le `<pre>` d'origine y **déménage intact**
  (code-head compris — `EXPORT_SCRIPT` y greffe copier/télécharger si l'export
  est interactif, `data-filename` inclus). Le SVG **conserve son id** : le
  `<style>` interne de Mermaid scope chaque règle par `#<id>` (même raison que
  la lightbox E3) ; ids uniques par rendu (`xmmd` + compteur + suffixe
  aléatoire), pas de collision entre diagrammes. **Thème : deux variantes par
  diagramme.** Le `<style>` interne d'un SVG Mermaid porte des couleurs
  résolues que les tokens ne recolorent pas ; chaque bloc est donc rendu DEUX
  fois (`.mermaid-view.mermaid-for-dark` / `.mermaid-for-light`) et
  `exportMermaidThemeCss()` masque l'inactive sur la case `#theme-switch`, par
  le même `exportLightSelector` que tokens et Prism — la bascule suit donc
  **sans JS**, dans les deux voies (conversation et conversion `.md`). Thème
  forcé par une directive `%%{init}%%` propre au rendu
  (`mermaidSourceWithTheme`, pure, insérée APRÈS un éventuel frontmatter), et
  **jamais par `mermaidInit`** : la config globale est partagée avec le rendu
  du fil à l'écran. Une source qui fixe elle-même son thème
  (`mermaidSourcePinsTheme` : clé `theme` en directive ou frontmatter,
  `themeVariables` seul exclu) n'est rendue qu'une fois, sans classe de
  variante, donc toujours visible. Un échec de parse fait tomber les deux
  rendus ensemble : jamais de variante seule, qui disparaîtrait à la bascule.
  Coût : chaque SVG est embarqué deux fois.
  `view.innerHTML = out.svg` : markup produit par **Mermaid strict**, pas
  de re-sanitisation — même posture que `renderMermaidUnder`
  (cf. `docs/rendering.md`), c'est la **deuxième exception sanctionnée** du
  chemin string→HTML de l'export après `formatToolAcksHtml` (piège 21).
  **Double fallback, zéro régression vs lot G** : Mermaid non chargeable
  (offline, `ensureMermaid` rejette) → passe entière ignorée, toutes les
  sources surlignées restent telles quelles ; erreur de parse d'un bloc → CE
  bloc reste source surlignée (nœud d'erreur orphelin de Mermaid v11 purgé,
  même hygiène que le live), les autres sont rendus. **Pas de barre d'actions,
  de toggle ni de lightbox dans l'export** (boutons perdus à la sérialisation
  `innerHTML`, aucun global MIAOU côté fichier) ; pas de préviz iframe non
  plus (audit §4b).
- **`THEME_TOKENS`** (export.js, liste de noms `--…`) + **`serializeThemeTokens()`**
  (via `readThemeTokens()`, qui lit `getComputedStyle(document.documentElement)`
  pour chaque nom) : voie **runtime** tranchée (pas de modif `build.py`, pas de
  placeholder). **`THEME_TOKENS` est la seule chose à tenir à jour** si un token
  `--…` est ajouté à `base.css`/`theme-light.css` ; `--col`/`--sidebar-w`
  volontairement exclus (mise en page écran, sans usage dans un document
  statique).

  **Depuis le lot R, les DEUX jeux de tokens sont émis** (avant : le seul thème
  effectif) — c'est ce qui permet de changer de thème à la lecture. **Puis un
  jeu par (palette, luminosité)**, pour changer aussi de palette (cf. « Palette
  dans l'export » plus bas).

  **La case à cocher `#theme-switch` est la SEULE source de vérité du thème**
  dans un export. Les tokens sortent sous la forme
  `body:has(#pal-P:checked){…sombre…}` + `body:has(#pal-P:checked):has(#theme-switch:checked){…clair…}`
  pour chaque palette P (`exportPaletteTokensCss`, pur). Les surcharges Prism,
  qui ne dépendent pas de la palette, passent par `exportLightSelector()` et
  `prismThemeCssForExport()`.

  **Aucun `data-theme` n'est posé sur le `<html>` exporté**, contrairement à
  l'app. Première version du lot : attribut figé par `buildExportHtml` + bouton
  construit en JS — l'attribut gagnait en permanence sur la case, donc sans
  JavaScript le clic changeait l'icône mais **pas** les couleurs (bug constaté).
  Les tokens sont portés par `body` et non `:root` parce que la case vit dans
  `body` : `:has()` remonte à un ancêtre, un sélecteur de frère non.

  **Pas de `@media (prefers-color-scheme)`** : `theme-light.css` proscrit
  explicitement ce doublon (« UNE seule variante ») et l'export s'aligne.

  **Lecture du thème et des palettes inactifs : bascule temporaire de
  `documentElement`** (`data-theme` ET `data-palette`, six lectures, la palette
  par défaut sans attribut comme dans `applyPalette`). Les tokens d'un état non
  appliqué ne sont lisibles QUE sur l'élément racine — les
  sélecteurs de l'app sont ancrés sur `html`, donc un élément détaché ou hors
  écran portant `data-theme` ne les résout pas (vérifié au spike : détaché →
  chaînes vides ; hors écran → valeurs du thème *actif*). `serializeThemeTokens()`
  bascule donc l'attribut de l'APP, mesure, restaure — **entièrement synchrone**
  (aucun `await` entre bascule et restauration, donc aucun repaint intercalé :
  invisible) et sous `try/finally`. L'attribut est touché **en direct**, jamais
  via `applyTheme`/`applyPalette` (hooks Mermaid/accueil) ni `selectTheme`/
  `selectPalette` (persistance + broadcast multi-onglets, piège 24).

- **`PRISM_THEME_CSS`** (export.js, constante) : copie **figée** de
  `prism-tomorrow.min.css` (CDN, cf. `index.html`) + les overrides Prism clair
  de `theme-light.css`. Inlinée dans l'export (pas de `<link>` CDN) puisque
  les `<span>` de tokens sont pré-générés par `renderExportBody`. **Dette
  assumée** : à resynchroniser manuellement si le thème Prism CDN change
  (rare).
- **`EXPORT_CSS`** (export.js, constante, template string) : feuille **dédiée et
  minimale**, écrite à la main — PAS une extraction programmatique de
  `chat.css`/`tools.css` (leur sectionnement mélange règles écran/export,
  dette `next.md`), PAS un miroir vivant de ces fichiers. Couvre uniquement
  ce qui a un sens dans un document statique : bulles, typo markdown, tables,
  blocs de code (dont la barre `.code-head`/`.code-lang`/`.code-actions`/
  `.code-copy`/`.code-dl` portée depuis `chat.css`), `.reasoning`/`.tool-trace`
  en `<details>`, attachments (`.att-chip`/`.att-thumb`/`.att-icon`),
  diagrammes Mermaid embarqués (`.mermaid-view`/`.mermaid-src`, lot E4 — nés
  synchronisés avec le `.mermaid-view` de `chat.css` : padding, fond
  `--code-bg`, centrage svg ; sans toggle diagramme/source, le SVG exporté est
  toujours visible — seule l'alternance des deux variantes de thème le masque,
  règles composées hors de la feuille par `exportMermaidThemeCss`). **Dette
  assumée et mémorisée** : si
  `chat.css`/`tools.css`/`composer.css` évoluent (nouvelle classe, structure
  changée), `EXPORT_CSS` ne suit PAS automatiquement — seuls les tokens de
  couleur (voie `getComputedStyle`) restent synchronisés. Revue manuelle à la
  charge de qui retouche ce CSS.
  - **Largeur de lecture : `--export-col`**, pas `var(--col)` (720px,
    gabarit du composer écran) : `--col` est volontairement absent de
    `THEME_TOKENS` (sans usage dans un document statique). Base
    `EXPORT_COL_BASE` (900px, choisi après retour manuel « 720px trop
    étroit »), réglable à la lecture par crans — cf. « Largeur de colonne dans
    l'export » plus bas. Tout ce qui dépend de la colonne la lit dans cette
    variable : cartouche, corps, footer, position de la bascule de thème et du
    contrôle de largeur, bornes des tableaux élargis. Aucun pixel de largeur
    n'est écrit dans `EXPORT_CSS`.
  - **`zoom: 0.9` sur `<html>`** : dézoom global de l'export (retour manuel —
    la mise en page par défaut était perçue comme trop grande). Choisi plutôt
    que `transform: scale(0.9)` (universellement supporté mais laisse un
    espace vide résiduel puisque la mise en page garde sa taille de layout
    avant réduction visuelle) — `zoom` respecte le flow naturel de la page.
    Support Firefox natif récent (~2024+) ; dégradation gracieuse en cas
    d'absence de support (page affichée à 100%, pas de crash). Toutes les
    tailles d'`EXPORT_CSS` sont en `px` absolus (pas d'`em`/`rem`), donc ce
    zoom global scale fidèlement l'ensemble sans recalcul de chaque valeur.
- **Bouton retitle-btn (fix collatéral, pas lié à G)** : `.topbar-mid:hover
  .conv-retitle-btn` révélait le bouton de retitrage au survol de **tout**
  `.topbar-mid` (titre ET boutons de download, alors jumeaux), contredisant le
  commentaire du CSS (« retitrage au survol du titre seulement ») — bug
  pré-existant, révélé par l'ajout du second bouton jumeau. Corrigé en
  `:has(#conv-title:hover, .conv-retitle-btn:hover)` (chat.css) : la
  condition inclut le bouton lui-même, sinon il disparaîtrait sous le
  curseur dès qu'on quitte `#conv-title` pour l'atteindre.
- **`exportConvHtml()`** (export.js, global — handler `onclick`) : point
  d'entrée. Résout titre/slug (`slugTitle`)/thème actif/`dateStamp`
  (`exportDateStamp`), assemble `styleCss` et `bodyHtml`, appelle
  `buildExportHtml`, calcule la taille du HTML final (`Blob.size`) et avertit
  via **`confirm()` natif** si elle dépasse `EXPORT_HTML_SIZE_WARN` (8 Mo —
  pas de dialogue dédié en v1, YAGNI), puis télécharge
  `miaou-<slug>-<dateStamp>.html` via `downloadFile`. **Async depuis le lot
  E4** (la passe Mermaid attend le CDN et les rendus) : verrou de réentrance
  `_exportingHtml` (l'await ouvre une fenêtre de double-clic → double
  téléchargement, cf. mémoire sur les gardes de réentrance), et `renderExportBody` est encadré par
  `runBackgroundTask('export HTML…')` (indicateur d'activité pendant le
  chargement CDN ; un échec — improbable, tous les await internes sont
  gardés — rend `null` → abandon silencieux).
- **Câblage topbar : un seul bouton pour les deux formats.** Le bouton jumeau
  `.conv-dl-html-btn` a été retiré : la topbar ne porte plus que `.conv-dl-btn`
  (icône de téléchargement), `onclick="onExportConv(event)"`. `onExportConv`
  (main.js) est un pur dispatcher — `exportConvHtml()` par défaut,
  `downloadConvMd()` si `ev.shiftKey`. HTML au défaut parce que c'est le format
  autonome (traces d'outils, images, diagrammes embarqués) ; le Markdown est le
  repli pour réintégrer le texte ailleurs. `syncConvDownloadBtn()` et
  `setSending` ne gèrent plus qu'un bouton (affichage conditionné au contenu,
  désactivation pendant l'envoi).
  **L'affordance Shift vit dans l'infobulle du bouton** (« Exporter la
  conversation en HTML — Shift : Markdown », `data-tip` statique). Jusqu'au lot
  AH elle restait figée : une infobulle native déjà affichée ne se rafraîchit
  pas sous le pointeur. L'infobulle MIAOU passe à « Exporter la conversation en
  Markdown » tant que Shift est enfoncé, seulement si elle est affichée
  (`wireExportShiftTip`, main.js ; cf. `docs/tooltips.md`). C'est le clic qui
  décide du format (`ev.shiftKey`). Pas de swap d'icône sous Shift : à 14px
  c'est plus perturbant qu'informatif, et « document `<>` » porte la métaphore
  HTML, pas Markdown (une métaphore = un usage).
  **Corollaire assumé** : sans clavier (tactile), la topbar n'atteint que
  l'export HTML. Le Markdown reste accessible par la palette de commandes, qui
  garde ses DEUX entrées distinctes (`export-md`, touche `d`, et l'entrée HTML,
  touche `w`) — la palette est le chemin explicite, elle n'a pas la contrainte
  de place qui motivait la fusion.

## Bascule de thème dans l'export (lot R)

**Markup STATIQUE, pas de JavaScript** : une case `#theme-switch` masquée en tête
de `<body>` + un `<label class="theme-switch-label">` cliquable, tous deux émis
par `buildExportHtml`. La bascule est donc **présente et opérante dans TOUS les
exports**, y compris `exportInteractive: false` — et surtout dans les
visionneuses de pièces jointes qui n'exécutent aucun script (Quick Look iOS,
aperçus de mail). Première version : bouton construit par `EXPORT_SCRIPT`, donc
absent de ces visionneuses (constaté par Julien sur iPhone) — c'est ce qui a
motivé le passage au markup statique.

- **Rôle résiduel d'`EXPORT_SCRIPT`** : la **persistance** du choix seulement,
  sous une clé `localStorage` **unique pour tous les exports**
  (`miaou-export-theme`, lecture/écriture sous `try/catch`). Le clair/sombre est
  une préférence de LECTURE, pas un attribut du document : le choix vaut pour
  tous les exports, y compris ceux produits plus tard. La première version
  suffixait la clé de `location.pathname` (une entrée par fichier) — refaire le
  réglage à chaque nouvel export, pour encrasser le `localStorage` en prime.
  Sans ce script, la bascule marche, le choix n'est simplement pas mémorisé d'une
  ouverture à l'autre. Il ne pose **aucun attribut de thème** (cf.
  `serializeThemeTokens()` : la case est seule source de vérité).
- **Placement** : la CASE reste en tête de `body` ; le LABEL vit dans
  `.export-tools`, avec le contrôle de largeur (cf. « Placement des commandes
  de lecture » plus bas). Rien ne les relie par un sélecteur de frère : icône et
  focus passent par `body:has(#theme-switch:…)`.
- **Icône** : soleil quand on est en sombre, lune quand on est en clair —
  l'icône montre **la destination**, pas l'état courant.
- **Diagrammes Mermaid : ils suivent, par double rendu.** Le `<style>` interne
  d'un SVG Mermaid porte des couleurs **résolues à l'export**, que la bascule ne
  recolore pas ; `embedExportMermaid` embarque donc une variante sombre et une
  claire, et `exportMermaidThemeCss()` masque l'inactive sur la case (cf.
  `embedExportMermaid` plus haut). Une source qui fixe son propre thème n'est
  rendue qu'une fois et ne suit pas.

## Palette dans l'export

Le lecteur n'est pas prisonnier de la palette de l'auteur : une pastille ronde
fait défiler les palettes, sans JavaScript, sur le modèle de la largeur.

- **Palettes** : celles de l'application, `PALETTES` (ui.js), libellés dans
  `PALETTE_LABELS` — lus, jamais recopiés. Le fichier s'ouvre sur la palette de
  l'auteur (`palette`, depuis `settings.palette` ; valeur inconnue → la
  première, comme `applyPalette`).
- **Mécanique** : un radio masqué `.pal-r` par palette en tête de `body`
  (`exportPaletteRadiosHtml`) ; les tokens de chaque combinaison sont émis par
  `exportPaletteTokensCss` (cf. plus haut).
- **Pastille** (`exportPaletteSwatchesHtml`) : une étiquette par palette, seule
  affichée quand sa palette est cochée (`exportPaletteCss`), visant le radio de
  la SUIVANTE — un clic fait défiler, en boucle. Son disque est
  `var(--accent)`, donc de la couleur ACTIVE sans règle par palette. Écart
  assumé avec la bascule de thème, dont l'icône montre la destination : une
  pastille de couleur se lit comme un état ; l'infobulle nomme la suivante
  (« Palette Ambre — cliquer pour Encre »). Même gabarit que la bascule (34px,
  40px en tactile), même resserrement au défilement. Visible sur mobile.
- **Ordre dans `.export-tools`** : largeur, palette, thème — les deux réglages
  d'apparence groupés à droite.
- **Persistance** par `EXPORT_SCRIPT` (`miaou-export-palette`, clef commune à
  tous les exports) : le choix du lecteur s'applique aux exports qu'il ouvre
  ensuite, d'où qu'ils viennent.
- **Limite** : les diagrammes Mermaid gardent la palette résolue à l'export.
  Seule la luminosité a ses deux variantes (cf. « Bascule de thème ») : une
  variante par palette multiplierait les rendus par le nombre de palettes.

## Largeur de colonne dans l'export

Même principe que la bascule de thème : **markup statique, sans JavaScript**,
émis par `buildExportHtml` pour les deux producteurs (export de conversation et
conversion Markdown).

- **Crans** : ceux de l'application, `COL_WIDTH_STEPS` (ui.js), lus et jamais
  recopiés, multipliés par `EXPORT_COL_BASE`. Le fichier s'ouvre au cran de
  l'auteur au moment de l'export (`colStep`, depuis `settings.colWidth`, borné
  par `clampColWidthStep`), comme le thème.
- **Mécanique** : un radio masqué `.col-w` par cran en tête de `body`
  (`exportColWidthRadiosHtml`), en `position: fixed` pour la même raison que
  `#theme-switch` (le focus donné par un clic sur un label ferait sinon remonter
  la page). `exportColWidthCss` émet
  `body:has(#col-w-N:checked) { --export-col: … }`, dans un `<style>` à part de
  `styleCss`. Les radios restent focalisables et portent le nom accessible : les
  flèches du clavier changent de cran.
- **Contrôle « – / + »** (`exportColWidthControlHtml`) : un label ne visant
  qu'UN radio, chaque cran a sa paire `.col-w-pair-N`, seule affichée quand il
  est coché ; « – » vise le cran du dessous, « + » celui du dessus, et la butée
  est un `span.is-off` éteint. Le conteneur est `aria-hidden` : purement visuel
  pour la souris, l'accès clavier passe par les radios.
- **Placement** : « – + » à gauche de la bascule, dans `.export-tools`
  (`exportToolsHtml`) — cf. « Placement des commandes de lecture » plus bas.
  Masqué sous 767px, où la colonne occupe déjà l'écran. Deux jets écartés : à
  gauche de la bascule SANS cartouche collé (le contrôle recouvrait le texte
  au défilement), puis sous la bascule (la ligne du cartouche le coupait en
  deux, et une paire empilée se lit comme un zoom).
- **Transition** de `max-width` (cartouche, corps, footer) et de `right` (groupe
  flottant) sous `prefers-reduced-motion: no-preference`. PAS sur les tableaux
  élargis : leur largeur suit aussi le viewport, une transition permanente les
  ferait traîner derrière un redimensionnement de fenêtre.
- **Persistance** par `EXPORT_SCRIPT`, sous une clé unique pour tous les exports
  (`miaou-export-col`), comme le thème ; un cran mémorisé qui n'existe plus est
  ignoré.

## Conversion Markdown → HTML (lot R)

Convertit un `.md` **de l'utilisateur** (pas du contenu modèle) en document
autonome au même format que l'export de conversation. Point d'entrée : réglages
» « Outils & extensions » » zone de dépôt (clic ou drag&drop). **Aucun passage
par le modèle**, aucune ressource stockée.

- **Fonctions pures** (`utils.js`, testées QuickJS) :
  - `extractMdTitle(md)` → `{ title, body }`. Le titre est le `# …` **en tête**
    de document (forme ATX seule ; Setext non reconnu, il reste rendu dans le
    corps) ; il est **retiré du corps** pour ne pas apparaître deux fois. Un
    front-matter YAML en ouverture est retiré au passage. `title: null` quand il
    n'y a pas de h1 en tête — c'est ce `null` qui supprime le cartouche.
  - `mdHtmlFileName(source)` → nom de sortie : seule l'extension finale
    `.md`/`.markdown` est remplacée par `.html` (« notes v2.md » → « notes
    v2.html »). Le titre h1 n'intervient **pas** (le nom suit le fichier
    source). Séparateurs de chemin et caractères de contrôle neutralisés, points
    de tête retirés — dans cet ordre (`../etc/passwd.md` → `_etc_passwd.html`).
- **`renderMarkdownDocBody(md)`** (export.js, async ; son HTML vient de
  `mdDocumentHtml`, partagée avec la lecture d'un fichier, `docs/dock.md`) : **troisième chemin
  string→HTML** au sens du piège 21, assumé et documenté. Ni `renderMd` (qui
  applique `resolveConvRefs` — des références de conversation n'ont aucun sens
  dans un `.md` externe), ni `renderUserMd` (qui échappe les `<`, alors qu'un
  `.md` peut légitimement porter du HTML inline) : `marked` est appelé
  directement, **mais la sortie traverse `sanitizeHtml`/DOMPurify** comme les
  deux autres — c'est ce qui rend ce chemin sûr, et toute évolution doit
  conserver cette passe.

  **`breaks: false`, contrairement aux renderers de l'écran.** `renderMd`/
  `renderUserMd` utilisent `breaks: true` parce qu'ils rendent des messages de
  **chat**, tapés au fil de l'eau, où « une ligne = une ligne » est le bon
  comportement. Un fichier `.md` est un **document** : il est presque toujours
  enroulé à ~80 colonnes, et ces retours ne sont pas sémantiques — les rendre en
  `<br>` reproduisait la largeur du fichier source au lieu de laisser le texte se
  réenrouler (retour Julien, corrigé après livraison). Convention CommonMark
  standard : retour simple = espace, ligne vide = nouveau paragraphe, deux espaces
  en fin de ligne = `<br>` explicite. Le repli sans `marked`
  (`plainTextToParagraphs`, utils.js, pure et testée) suit la **même** convention,
  pour que le rendu ne dépende pas de la disponibilité du CDN. Le conteneur **réutilise la classe `.body`** (toutes
  les règles typographiques d'`EXPORT_CSS` y sont attachées sans dépendre de
  `.msg.assistant`) + `.md-doc` pour le peu qui lui est propre ; inventer une
  seconde classe la ferait dériver (piège 22).
- **`highlightMarkdownDocCode(container)`** : les blocs d'un `.md` sont
  **neufs**, leur grammaire Prism n'a jamais été chargée. Piège vérifié :
  passer un callback à `Prism.highlightElement` **ne suffit pas** — l'autoloader
  demande bien la grammaire (requête observée, HTTP 200) mais le callback est
  rappelé **après** que le bloc a été rendu sans elle (résultat : zéro token).
  On **précharge** donc les grammaires manquantes (`loadPrismGrammar`, une
  promesse mémoïsée par langage, **réinitialisée en cas d'échec** — hygiène des
  caches async) **puis** on colorise. Ce cas ne se pose pas pour l'export de
  conversation, dont les blocs ont déjà été coloriés à l'écran.
- **`buildExportHtml`** est partagé avec l'export de conversation, avec deux
  paramètres qui les distinguent :
  - `title` **null/vide → aucun cartouche** (ni logo, ni titre). Le cartouche
    ne porte QUE logo + titre : **la date vit systématiquement dans le footer**
    (décision Julien), avec ou sans cartouche — un seul endroit, pas de branche
    conditionnelle. `.export-body:first-child` donne au corps sa respiration
    haute quand il n'y a pas de cartouche.
  - `kind` (`'export'` | `'convert'`) pilote le vocabulaire du footer via
    `EXPORT_VERBS` : « Généré par MIAOU le … » pour une conversation,
    « Converti par MIAOU le … » pour un `.md`. (`verbs.meta` ne sert plus qu'à
    la description Open Graph depuis que la date a quitté le cartouche.)
    Le libellé y est **scindé** (`footerPrefix` + le nom rendu à part) parce
    que seul le mot « MIAOU » porte le lien du dépôt : une chaîne d'un bloc
    obligerait à la redécouper au rendu.

- **Lien du dépôt sur le mot « MIAOU » (footer).** `brandHtmlFor(url)` (export.js,
  **pure et testée**) décide lien ou texte ; `exportBrandHtml()` n'est que son
  point de lecture de `BUILD_REPO_URL` (constante de build, `storage.js`, figée
  au chargement — d'où la scission : la partie décisionnelle reste testable).
  Trois états, gouvernés côté `config.jsonc` (`repo_url`, cf. README) : absent ou
  `null` → dépôt public par défaut ; chaîne vide → **pas de `<a>` du tout**, le
  mot reste du texte ; non vide → lien vers cette URL. Le lien est
  `target="_blank" rel="noopener"`, et l'URL passe par **`escHtml`** bien
  qu'elle soit d'origine build et jamais modèle : le chemin string→HTML de
  l'export ne souffre pas d'exception gratuite (piège 21). Style : `.export-brand`
  dans `EXPORT_CSS` — `color: inherit`, pour que le lien ne prenne pas le bleu
  des liens de contenu qui jurerait dans un footer gris de 11px, et
  **soulignement pointillé permanent** (plein au survol) : la couleur étant
  délibérément identique au texte voisin, elle ne peut pas porter seule
  l'affordance de lien — sans le pointillé, rien ne le distinguerait avant le
  survol (et rien du tout au doigt, sur mobile). **L'espacement des
  points n'est pas réglable** : `text-decoration` le dérive de l'épaisseur du
  trait et aucune propriété standard ne le contrôle. Un pointillé plus aéré via
  `background-image` (dégradé radial en `repeat-x`) a été **essayé puis
  abandonné** — invisible à l'usage. Ne pas y revenir sans contrôle visuel
  réel.
- **Câblage** (handlers globaux, attributs inline `index.html` — cf. CLAUDE.md) :
  `onMdConvertPick` / `onMdConvertInput` / `onMdConvertDragOver` /
  `onMdConvertDragLeave` / `onMdConvertDrop`. Le filtre de fichier réutilise
  `isMarkdownFile` (drawer skills), pas un second prédicat. Verrou de réentrance
  `_convertingMd` (la conversion est async : un second dépôt produirait deux
  téléchargements concurrents). `onMdConvertInput` **réinitialise `input.value`**
  — sans ça, re-choisir le même fichier ne déclenche aucun `change`.
  Contrairement au drawer skills, un fichier non-`.md` déposé donne un **retour
  visible** (`md-convert-status--error`) : l'utilisateur a visé une zone dédiée,
  le silence passerait pour un bug.

## Bouton « Convertir en page HTML » sur un bloc de code (lot R)

Quatrième point du lot : le même geste que le convertisseur des réglages,
appliqué au contenu d'un bloc markdown **affiché à l'écran** (sans passer par un
fichier). Ajouté par `decoratePre` comme les autres actions de bloc.

- **Gating** : `isMarkdownLang(lang)` (utils.js, pure, testée) — `markdown` et
  `md` seulement. Même motif que `isPreviewableLang`/`isMermaidLang`.
- **Un seul chemin de conversion** : le handler appelle
  `convertMarkdownToHtmlFile`, exactement comme la zone de dépôt — pas de second
  rendu à faire dériver.
- **Nom de sortie** : `data-filename` du bloc s'il existe, sinon le titre h1 du
  markdown (`extractMdTitle`), sinon repli neutre. `mdHtmlFileName` pose
  l'extension.
- Le bouton se **désactive** pendant la conversion (async) — `:disabled` stylé
  dans `chat.css`.

**Correctif de style au passage** : `.code-preview-btn` (lot E) n'était dans
aucune règle de `chat.css` et se rendait en **4×19 px** — bouton quasi
invisible, sans zone de clic. Il a été ajouté aux mêmes sélecteurs que
`.code-copy`/`.code-dl`/`.code-mmd-toggle` en même temps que `.code-md-html`
(tous en 26×26 désormais). Défaut préexistant, mesuré au box-model runtime.

## Rendu mobile des pages exportées (lot R)

Deux correctifs, indissociables :

- **`<meta name="viewport">`** dans `buildExportHtml` — **il n'y en avait
  aucun**. Sans lui un mobile rend la page à ~980px puis la réduit : le texte
  paraît minuscule ET aucune media query mobile ne se déclenche. C'était la
  cause principale du retour « texte trop petit sur mobile ».
- **`@media (max-width: 767px)`** dans `EXPORT_CSS` (même point de rupture que
  `responsive.css`) : `html { zoom: 1 }` — le `zoom: 0.9` global, confortable
  sur grand écran, est trop petit au téléphone — et paddings resserrés.
- **`@media (pointer: coarse)`** pour le bouton de thème : sans survol possible,
  son `opacity: 0.55` de repos le laissait indéfiniment à demi-effacé (il
  passait pour absent — retour Julien). Opacité pleine, couleur `--text-2`, et
  cible portée à 40px.

**Placement des commandes de lecture.** Bascule de thème et contrôle de largeur
forment un groupe, `.export-tools`, émis à l'un de deux endroits :

- **Avec cartouche** : élément EN FLUX de la barre, après le titre (`flex: 1`,
  `min-width: 0`). Alignement sur le bord droit du contenu et centrage vertical
  sont ceux de la mise en page, quelle que soit la hauteur de la barre — titre
  sur plusieurs lignes, resserrement au défilement, bascule tactile de 40px.
  Le cartouche est **collé en haut à toutes les largeurs** (`position: sticky`,
  fond `--topbar-bg` et flou de la topbar de l'application) : c'est ce qui
  garde les commandes à portée sans qu'elles couvrent le texte, mobile compris,
  où la bascule fixe passait sur le texte pendant tout le défilement.
  `scroll-padding-top` fait viser les ancres internes sous lui.
- **Sans cartouche** (Markdown sans titre) : groupe `.floating` en
  `position: fixed`, calé sur le bord droit de la COLONNE
  (`right: max(14px, 50% - min(--export-col, 100vw) / 2 - 36px)`) — une barre
  vide aurait l'air d'un oubli.

Historique, pour ne pas y revenir : la bascule a d'abord été seule en `fixed`
(contrainte d'un sélecteur de frère `#theme-switch:checked + label`, abandonné
pour `body:has`). Hors du flux, elle ne réservait aucune place et un titre long
passait **dessous** (mesuré à 38px sur iPhone), d'où un `padding-right` de
réserve ; calée sur `right: 16px`, elle flottait à ~270px du cartouche sur grand
écran ; ajouter le contrôle de largeur à côté d'elle imposait de recaler des
coordonnées fixes à chaque variante (bordures, hauteur de barre, tactile), et
deux décalages de 2px en sont sortis à la première mesure. Le passage en flux
supprime toutes ces constantes.

**Resserrement au défilement**, en CSS seul (`animation-timeline: scroll(root)`
sous `@supports`, sur les 80 premiers pixels) : logo 44 → 30px, titre 16 →
14px, marges 14 → 8px, bascule 34 → 28px (pas en tactile, qui garde sa cible
de 40px) ; les commandes, en flux, suivent d'elles-mêmes. Sans support, le
cartouche garde sa taille. La hauteur perdue (26px) est rendue en
`margin-bottom` sur le porteur sticky : son empreinte dans le flux ne bouge pas,
sinon le contenu remonterait pendant le geste et un document à peine plus haut
que l'écran oscillerait entre défilable et non défilable. Ce compte n'est
exact que si le logo donne sa hauteur à la barre ; un titre sur plusieurs
lignes ou la bascule tactile la déterminent alors en partie, et l'empreinte
glisse de quelques pixels pendant ces 80 pixels — écart assumé. La bascule est
resserrée pour cette raison : en flux et à 36px, elle bornait la barre
resserrée à 52px (glissement de 6px mesuré).

`verify-export-mobile` mesure, sur mobile (iPhone 13) puis sur grand écran à
chaque cran de largeur, avant et après défilement : cartouche collé, commandes
alignées sur le bord du contenu et centrées sur sa hauteur, titre non
chevauché, pas de défilement horizontal ; sur grand écran en plus, empreinte du
cartouche dans le flux constante, ratio des largeurs égal à `COL_WIDTH_STEPS`,
butées, clavier, persistance au rechargement, et le cas sans titre (commandes
flottantes hors colonne). L'empreinte n'est pas mesurée sur mobile, où le titre
du test passe sur plusieurs lignes (écart assumé ci-dessus).

## Horodatages des messages

- `formatMessageTime(ts, now)`, `formatFullDateFr(ts)` et `formatDateRelative(ts, now)`
  dans `utils.js` : fonctions pures, **sans `Intl` ni `toLocaleString`** (déterminisme
  + testabilité QuickJS). Abréviations et noms complets des jours/mois codés en dur
  en français.
- `SHOW_YEAR_AFTER_DAYS = 183` : constante nommée, exprimée en jours (pas en
  mois calendaires), testable par soustraction d'epoch.
- `_startOfDay(d)` : helper interne (minuit local, DST-safe) partagé par
  `formatMessageTime` et `formatDateRelative`. Le delta calendaire se calcule via
  `Math.round((_startOfDay(n) - _startOfDay(d)) / 86400000)` — **`Math.round`, pas
  `Math.floor`** : au passage heure d'été un jour calendaire adjacent dure 23h,
  `floor` le classerait à tort comme « aujourd'hui ».
- `formatMessageTime` distingue le découpage **calendaire** (minuit/minuit) de la
  fenêtre 24h glissante : un message d'hier à 23:50 est « hier » même si < 24h
  se sont écoulées ; un message à 00:10 aujourd'hui est l'heure courte même si
  > 9h se sont écoulées.
- `formatDateRelative` est **date-only** (pas de composante horaire) : tiers
  aujourd'hui / hier / avant-hier / `"3 mars"` / `"12 janvier 2024"`, réutilise
  `SHOW_YEAR_AFTER_DAYS` et `FR_MONTHS_FULL`. Employé par `showSummaryBanner` pour
  les dates des items de la liste.
- `formatFullDateFr` (ex. « jeudi 26 juin 2026 à 14:30 ») est réservé aux
  **tooltips de la sidebar** (`:hover` = contexte de détail, l'année toujours
  présente). Pour les horodatages inline des messages, utiliser `formatMessageTime`.
- `isoLocalStamp(ts)` / `isoOffset(d)` : horodatage **destiné au modèle**, pas à
  l'écran — ISO 8601 en heure locale avec offset explicite
  (`2026-06-26T14:30+02:00`). Seul consommateur : `stampTs`, le préfixe des tool
  results réinjectés (cf. `docs/tools.md`). La règle qui les sépare des fonctions
  ci-dessus est la **destination** : ce qu'un humain lit peut rester en français
  et sous-entendre sa zone, ce qu'un modèle lit à côté d'heures d'origine
  inconnue doit porter la sienne. `isoOffset` inverse le signe de
  `getTimezoneOffset()` et rend `'Z'` à offset nul.
- Le champ `ts` (epoch ms) est posé par `sendUserText` (user), `onFinal` et
  `onToolTour` (assistant). Absent sur les anciens messages → affichage sans
  horodatage, pas de crash.
