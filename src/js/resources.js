/* ── resources.js ────────────────────────────────────────────────────────────
   Stockage hybride de ressources (binaires et textuelles) : outils MCP, pièces
   jointes du composer (att_) et bibliothèque de fichiers par Space (kind:'library').
   Deux sections :
   1. Helpers purs (QuickJS-testables, dépendances injectées).
   2. Couche IDB (navigateur uniquement) + cache de session + opérations haut-niveau.
   ──────────────────────────────────────────────────────────────────────────── */

// ── Helpers purs (QuickJS-testables) ─────────────────────────────────────────

// Taille lisible pour un HUMAIN (l'interface), en français : « Ko/Mo/Go ».
// Aucune dépendance Intl (testable sous QuickJS). Le nom porte le destinataire :
// ce qui part au modèle passe par modelSize, jamais par ici.
//
// Deux publics, deux formateurs, et la séparation n'est pas cosmétique : un
// descripteur d'attachment est persisté EN STRING après le tour d'attache
// (collapseAttachedMessageContent est un no-op sur une string, piège 17). Un
// changement de format ne réécrit donc PAS l'historique — les anciens messages
// garderaient l'ancienne unité et les nouveaux la nouvelle, écart permanent au
// sein d'une même conversation, qu'aucune migration ne rattrape.
function humanSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' o';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' Ko';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' Mo';
  return (n / 1073741824).toFixed(1) + ' Go';
}

// Taille pour les descripteurs ADRESSÉS AU MODÈLE : format anglais figé,
// identique à ce que humanSize produisait avant de passer au français — les
// descripteurs déjà persistés restent donc byte-identiques, aucune invalidation
// de KV cache et aucun écart dans l'historique. Figé VOLONTAIREMENT, pas par
// inertie (cf. humanSize). Le reste du descripteur est déjà en anglais
// (« binary content, not inlined ») : l'unité anglaise y est cohérente.
function modelSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(1) + ' GB';
}

// Descripteur statique envoyé au modèle pour les ressources binaires.
// Déterministe, SANS composante temporelle (le modèle infère l'ancienneté via
// le prefixe stampTs, et on ne veut pas casser le KV cache).
function formatResourceDescriptor(rec) {
  return '[resource id=' + rec.id + ' mime=' + rec.mime +
    ' name="' + (rec.name || '') + '" size=' + modelSize(rec.size) + ']';
}

// Handle envoyé au modèle pour un blob inline `res_…` matérialisé depuis un
// membre de conteneur (docs__extract, lot M) : descripteur statique compact +
// note orientant vers js__eval. CRUCIAL — ce texte ne DOIT jamais contenir un
// `[resource_ref:…]` : un tel marqueur serait résolu par assembleToolResultForModel
// en utf8Decode(data) au tour SUIVANT (classe 'inline'), ré-inlinant tout le
// membre dans le contexte (bug lot M initial : ~5,6M tokens fantômes + 400).
// Le handle transporte l'id res_… (pour js__eval), jamais le texte. `id` fourni
// séparément car appelé après _storeBlock (le rec peut n'être pas encore en
// cache — fallback minimal sur l'id seul). Pur, testable QuickJS.
function formatInlineHandleForModel(id, mime, rec) {
  const desc = rec
    ? formatResourceDescriptor(rec)
    : ('[resource id=' + id + ' mime=' + (mime || 'text/plain') + ']');
  // ÉMETTEUR UNIQUE de cette phrase, qui a deux reconnaisseurs ailleurs :
  // `INLINE_HANDLE_NOTE_PATTERN` (utils.js, qui la détache à l'affichage, et
  // doit donc matcher exactement) et `isInlineHandleResult` (tools.js,
  // idempotence de resource__from_result, qui n'en teste qu'un fragment).
  // La reformuler ici sans repasser sur les deux les ferait cesser de
  // reconnaître, sans rien casser de visible.
  return desc + ' — texte adressable par js__eval (blob=' + id +
    '), non inliné dans le contexte.';
}

// Génère un identifiant de ressource depuis un `rand` injecté (testable).
function generateResourceId(rand) {
  return 'res_' + Math.floor((typeof rand === 'function' ? rand() : Math.random()) * 1e12).toString(36);
}

// ── Bibliothèque de fichiers d'espace (lot Cbis) — helpers purs ──────────────
// Réutilise le store `resources` (discriminant `kind:'library'` + `spaceId`),
// PAS de store dédié ni de clé localStorage (audit Cbis §1, tranché).

// Id de record library, préfixe distinct de `att_`/`res_` (frère de generateResourceId).
function generateFileId(rand) {
  return 'file_' + Math.floor((typeof rand === 'function' ? rand() : Math.random()) * 1e12).toString(36);
}

// Ref modèle exposée pour un fichier de bibliothèque : `file-<id>` (tiret,
// distinct du style interne `file_<hex>` du record). Id = celui du record —
// pas d'indirection table par conversation comme pour `att-N` (les fichiers
// sont Space-stables, pas conversation-scopés).
function libraryRefFromId(id) { return 'file-' + String(id || '').replace(/^file_/, ''); }

const LIBRARY_REF_RE = /^file-([a-z0-9]+)$/;
// Parse une ref modèle `file-<hex>` → id de record `file_<hex>`, ou null si la
// forme ne correspond pas (ref étrangère, malformée).
function parseLibraryRef(ref) {
  const m = LIBRARY_REF_RE.exec(String(ref || ''));
  return m ? 'file_' + m[1] : null;
}

// Cap la description de fichier : longueur max, pas de troncature en
// plein mot. Nommée « description », PAS « résumé » : le texte ne condense
// pas le contenu (ce n'est pas un résumé exploitable directement par le
// modèle) mais décrit ce que le fichier EST — nature, sujets couverts,
// structure — pour que le modèle juge s'il doit l'ouvrir (files__read) avant
// de s'en servir (cf. FILE_DESCRIPTION_PROMPT, api.js).
const FILE_DESCRIPTION_MAX_CHARS = 512;
function capFileDescription(str) {
  const s = String(str || '').trim();
  if (s.length <= FILE_DESCRIPTION_MAX_CHARS) return s;
  return s.slice(0, FILE_DESCRIPTION_MAX_CHARS).replace(/\s+\S*$/, '') + '…';
}

// Nom de fichier de bibliothèque, à l'INGESTION (via normalizeLibraryRecord,
// fallback 'file') comme au renommage utilisateur (fallback = l'ancien nom).
// L'ingestion en a autant besoin : le nom de `files__promote` est un texte
// libre du modèle que rien d'autre ne valide.
// Pur, testé QuickJS. Trois règles, et rien de plus :
//   - les blancs sont normalisés (un nom collé depuis un explorateur peut
//     porter un saut de ligne, qui casserait une ligne du manifeste) ;
//   - un nom vidé n'écrit rien : on rend `fallback` (l'ancien nom), comme le
//     titre de conversation restaure `titleBefore` sur saisie vide ;
//   - la longueur est CAPÉE. Le nom part dans le message système (manifeste de
//     bibliothèque ou note courte) et dans `files__list` : sans borne, un nom
//     collé de 40 000 caractères s'y paie à chaque tour. Le cap est dur et non
//     décoratif — pas d'ellipse ajoutée, on ne fabrique pas un nom de fichier
//     qui ment sur son extension.
// Aucune garde d'extension, délibérément (décision Julien 2026-09-20) : le nom
// est libre, comme un titre de conversation. `resourceDownloadName` gère déjà
// un nom sans extension.
const LIBRARY_NAME_MAX_CHARS = 120;
function normalizeLibraryName(raw, fallback) {
  const s = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  if (!s) return String(fallback == null ? '' : fallback);
  return s.length > LIBRARY_NAME_MAX_CHARS ? s.slice(0, LIBRARY_NAME_MAX_CHARS).trim() : s;
}

// Longueur du RADICAL d'un nom de fichier : ce que la préselection au focus
// couvre, l'extension restant hors sélection (on renomme « rapport », pas
// « .pdf »). Pur, testé QuickJS — la règle « où finit le radical » a plus de
// cas limites qu'il n'y paraît, et aucun ne se voit dans un handler d'UI.
//
// Le point est TOUJOURS cherché en dernier (`lastIndexOf`) : « archive.tar.gz »
// se renomme sur « archive.tar », l'usage étant de garder le suffixe qu'on
// voit. Trois cas rendent la longueur ENTIÈRE, c'est-à-dire « sélectionne
// tout » plutôt qu'une sélection vide ou absurde :
//   - pas de point du tout (« notes ») ;
//   - un point en tête et lui seul (« .gitignore ») : c'est un fichier caché
//     sans extension, son radical est le nom entier ;
//   - un point final (« rapport. ») : l'extension est vide, rien à préserver.
// Le nom est libre (aucune garde d'extension au renommage) : cette fonction
// SERT la saisie, elle ne la contraint pas.
function libraryNameStemLength(name) {
  const s = String(name == null ? '' : name);
  const dot = s.lastIndexOf('.');
  if (dot <= 0 || dot === s.length - 1) return s.length;
  return dot;
}

// Type LISIBLE d'un fichier de bibliothèque, pour la ligne méta d'une carte.
// Pur, testé QuickJS. Le mime brut y tenait la place de trois informations :
// `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` fait
// 68 caractères et poussait la ligne méta à QUATRE lignes dans une colonne de
// ~210 px utiles (mesuré) — deux lignes déjà avant qu'on y ajoute une date.
//
// Deux étages, et le second n'est pas une table :
//   1. les familles Office, seules à porter des mimes de cette longueur, sont
//      nommées par leur MARQUE seule (`MIME_LABELS`) — « Excel », « Word »,
//      « PowerPoint ». Pas « Classeur Excel » ni « Présentation PowerPoint » :
//      la marque dit déjà le genre du document, et la périphrase ne fait que
//      rallonger la ligne qu'on cherche à raccourcir (décision Julien
//      2026-09-20). Le registre est ainsi le même qu'à l'étage 2 — un nom de
//      format, jamais une phrase ;
//   2. tout le reste passe par `mimeExt` (utils.js) mis en capitales — CSV,
//      PDF, PNG, ZIP. C'est la SOURCE VIVANTE des correspondances mime→type du
//      projet : une seconde table recopiée ici dériverait de celle-là, et
//      dériverait en silence puisque rien ne les compare.
// Le mime exact n'est pas perdu, il passe en tooltip (cf. renderSpaceFilesList).
const MIME_LABELS = {
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel',
  'application/vnd.ms-excel': 'Excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word',
  'application/msword': 'Word',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint',
  'application/vnd.ms-powerpoint': 'PowerPoint',
};
function libraryFileTypeLabel(mime) {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  if (!m) return '';
  if (MIME_LABELS[m]) return MIME_LABELS[m];
  return String(mimeExt(m) || '').toUpperCase();
}

// Date à montrer pour un fichier de bibliothèque. Pur, testé QuickJS — rend le
// ts brut, jamais une chaîne formatée : le formatage relatif de la ligne méta
// et la date complète du tooltip sont deux rendus du MÊME ts, et les composer
// ici obligerait à rendre deux chaînes que l'appelant devrait raccorder.
//
// **Une seule date existe, celle du dépôt, et elle se montre NUE** — sans verbe
// l'introduisant (décision Julien 2026-09-20) : un verbe ne sert qu'à
// distinguer deux dates possibles, et il n'y en a qu'une.
//
// Il n'y a délibérément pas de « dernière modification » : la modification
// qu'une telle date annoncerait est celle du CONTENU, et aucun chemin ne
// réécrit les octets d'un fichier de bibliothèque — `storeLibraryFile` crée, et
// les deux seuls `putResource` sur un record `library` (renommage, description
// générée) ne touchent que des métadonnées. Renommer un fichier ou lui refaire
// sa description ne modifie pas le fichier. Si un jour un chemin remplace
// vraiment le contenu, c'est LUI qui justifiera un second champ — et alors un
// verbe redeviendra nécessaire, puisqu'il y aura deux dates à distinguer.
function libraryFileDate(rec) {
  return (rec && rec.createdAt) || null;   // sans date : rien à dire, on n'invente pas « maintenant »
}

// Cartes à amener en vue après un rafraîchissement de la bibliothèque affichée
// (cf. refreshVisibleSpaceLibrary) : les ARRIVANTS — ids présents après le
// re-rendu et absents avant —, plus les `followIds` que l'appelant désigne
// (carte renommée qu'un tri par nom a déplacée, lot de fichiers déposés d'un
// coup). Rendu dans l'ordre de la liste affichée, le premier étant celui qu'on
// fait défiler. Une carte seulement mise à jour (renommage vu d'un autre
// onglet, description aboutie) n'en fait pas partie : y défiler ferait sauter
// le panneau sous les yeux de qui lit plus haut.
//
// Décidé par diff des cartes affichées, chez qui affiche, et non par position :
// l'arrivant n'est en bas que sous le tri par date croissante, or le tri est
// au choix de l'utilisateur (`libraryView`).
function libraryRevealTargets(beforeIds, afterIds, followIds) {
  const before = new Set(beforeIds || []);
  const follow = new Set(followIds || []);
  return (afterIds || []).filter(function(id) { return !before.has(id) || follow.has(id); });
}

// ── Vue de la bibliothèque : tri et densité ─────────────────────────────────
// Préférence de LECTURE, globale (pas par Space) et propre à l'onglet : jamais
// diffusée aux autres onglets (cf. docs/spaces.md). Affichage seulement — le
// manifeste de contexte garde son ordre `createdAt`→`id`, byte-stable (piège 16).
const LIBRARY_SORT_KEYS = ['name', 'date', 'size'];

// Défaut = l'ordre historique du panneau (date croissante, aligné sur le
// manifeste) : rien ne bouge chez qui ne touche à rien.
function normalizeLibraryView(raw) {
  const v = raw && typeof raw === 'object' ? raw : {};
  return {
    sort: LIBRARY_SORT_KEYS.indexOf(v.sort) !== -1 ? v.sort : 'date',
    dir: v.dir === 'desc' ? 'desc' : 'asc',
    concise: v.concise === true,
  };
}

// Clic sur un critère : le critère actif inverse son sens, un autre critère
// s'active en sens croissant.
function toggleLibrarySort(view, key) {
  const v = normalizeLibraryView(view);
  if (LIBRARY_SORT_KEYS.indexOf(key) === -1) return v;
  if (v.sort === key) v.dir = v.dir === 'asc' ? 'desc' : 'asc';
  else { v.sort = key; v.dir = 'asc'; }
  return v;
}

// Comparaison de noms par défaut, sans Intl (absent du harnais QuickJS) :
// insensible à la casse seulement. L'UI injecte un Intl.Collator (accents,
// ordre numérique) — cf. libraryNameCollate, ui.js.
function _plainNameCompare(a, b) {
  const x = String(a || '').toLowerCase(), y = String(b || '').toLowerCase();
  return x < y ? -1 : (x > y ? 1 : 0);
}

// Trie une COPIE. Le sens ne porte que sur le critère choisi ; les égalités
// retombent sur `createdAt` puis `id`, croissants, pour un ordre déterministe
// d'un rendu à l'autre (deux fichiers de même taille ne permutent pas).
function sortLibraryEntries(entries, view, collate) {
  const v = normalizeLibraryView(view);
  const cmpName = collate || _plainNameCompare;
  const sign = v.dir === 'desc' ? -1 : 1;
  const primary = v.sort === 'name' ? function(a, b) { return cmpName(a.name || '', b.name || ''); }
    : v.sort === 'size' ? function(a, b) { return (Number(a.size) || 0) - (Number(b.size) || 0); }
    : function(a, b) { return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0); };
  return (entries || []).slice().sort(function(a, b) {
    const p = primary(a, b);
    if (p) return sign * p;
    const d = (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
    if (d) return d;
    return String(a.id).localeCompare(String(b.id));
  });
}

// Infobulle d'un bouton de tri : le sens courant et le geste pour l'actif,
// le seul critère pour les autres.
function librarySortTip(key, view) {
  const v = normalizeLibraryView(view);
  const LABELS = {
    name: { title: 'Trier par nom', asc: 'Nom, de A à Z', desc: 'Nom, de Z à A' },
    date: { title: 'Trier par date', asc: 'Date, les plus anciens en haut', desc: 'Date, les plus récents en haut' },
    size: { title: 'Trier par taille', asc: 'Taille, les plus petits en haut', desc: 'Taille, les plus gros en haut' },
  };
  const l = LABELS[key];
  if (!l) return '';
  return v.sort === key ? l[v.dir] + ' — cliquer pour inverser' : l.title;
}

// Normalise un record library aux champs figés du schéma : présent dès le
// jour un pour éviter une migration ultérieure de `source`/`description`.
// Le nom passe par la MÊME normalisation que le renommage : les trois voies
// d'ajout (upload, promotion utilisateur, `files__promote`) convergent ici.
function normalizeLibraryRecord(rec) {
  const out = {
    id: rec.id, spaceId: rec.spaceId, kind: 'library',
    name: normalizeLibraryName(rec.name, 'file'), mime: String(rec.mime || 'application/octet-stream'),
    size: Number(rec.size) || 0, createdAt: rec.createdAt,
  };
  if (rec.source) out.source = rec.source;
  if (rec.description) out.description = capFileDescription(rec.description);
  if (rec.description && rec.descriptionBy) out.descriptionBy = rec.descriptionBy;
  return out;
}

// Manifeste compact de la bibliothèque de fichiers du Space actif (manifeste, lot
// Cbis) : une ligne d'intro nommant le Space, puis une ligne par fichier,
// triée `createdAt` puis `id` (déterministe, byte-stable — même nature que le
// manifeste de résumés de conversation, piège 18/16). '' si la bibliothèque
// est vide (pas de bloc, pas d'en-tête creux). La description, si elle
// existe, est ajoutée sur la MÊME ligne (format confirmé) — jamais de
// contenu image, seulement métadonnées + description texte. `spaceName`
// optionnel (Space sans nom résolu, cas limite) : l'intro reste générique.
function buildLibraryManifestBlock(entries, spaceName) {
  if (!entries || !entries.length) return '';
  const sorted = entries.slice().sort(function(a, b) {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return String(a.id).localeCompare(String(b.id));
  });
  const intro = spaceName
    ? 'Fichiers disponibles dans l\'espace ' + spaceName + ' :'
    : 'Fichiers disponibles dans cet espace :';
  const lines = sorted.map(function(e) {
    let line = libraryRefFromId(e.id) + ' — ' + e.name + ' (' + e.mime + ', ' + modelSize(e.size) + ')';
    if (e.description) line += ' — ' + e.description;
    return line;
  });
  return intro + '\n' + lines.join('\n');
}

// Version COURTE du manifeste ci-dessus : annonce l'existence de la
// bibliothèque et son cardinal, puis renvoie à `files__list` pour le détail.
// Sert dans le message SYSTÈME (pas dans le préfixe éphémère) : contrairement
// au manifeste complet, sa longueur ne croît pas avec la bibliothèque et son
// texte ne change qu'au franchissement d'un compte — invalidation ponctuelle,
// pas récurrente (piège 16).
//
// Le compte est rendu EXPLICITEMENT parce que c'est la seule information que
// le modèle ne peut pas obtenir sans dépenser un tour : savoir qu'il y a zéro
// fichier lui évite d'appeler `files__list` pour rien, et savoir qu'il y en a
// le décide à appeler. La note dit donc l'existence et le geste, jamais le
// contenu — les noms et descriptions sont le travail de `files__list`.
//
// '' si la bibliothèque est vide : le silence dit déjà « rien ici », et une
// phrase « aucun fichier » coûterait des tokens à chaque tour pour ça. Attention,
// ce choix se paie d'une ambiguïté assumée — l'absence de note ne distingue pas
// « espace vide » de « bibliothèque pas encore chargée » (le cache est peuplé
// en fire-and-forget, cf. `loadSpaceLibrary`). Dans les deux cas, `files__list`
// reste appelable et tranche.
function buildLibraryNoteBlock(entries, spaceName) {
  const n = (entries && entries.length) || 0;
  if (!n) return '';
  const where = spaceName ? 'L\'espace ' + spaceName + ' dispose' : 'Cet espace dispose';
  return where + ' d\'une bibliothèque de fichiers contenant ' +
    (n === 1 ? '1 fichier' : n + ' fichiers') +
    '. Appelle files__list pour en obtenir la liste (identifiants, noms, types, descriptions) ' +
    'quand tu en as besoin ; elle n\'est pas reproduite ici.';
}

// ── Pièces jointes (composer) — helpers purs (QuickJS-testables) ────────────
// Brief A : classification kind + allocation d'id conversation-scopée.
// Constantes ajustables regroupées ici, en un seul endroit.

// Extensions → 'text' (contenu lisible, injectable tel quel). Liste fermée,
// ajustable : txt/md/csv/log + extensions de code source courantes.
const ATTACHMENT_TEXT_EXTENSIONS = [
  'txt', 'md', 'markdown', 'csv', 'log', 'json', 'yaml', 'yml', 'xml', 'ini', 'toml',
  'js', 'ts', 'jsx', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'c', 'h', 'cpp', 'hpp',
  'cs', 'php', 'sh', 'bash', 'sql', 'html', 'css', 'scss', 'vue', 'swift', 'kt',
];

// Classe une pièce jointe selon son mime et/ou son extension de fichier.
// Priorité : mime image/* → 'image' ; sinon extension dans la liste texte →
// 'text' ; sinon 'binary'. Pure, ne dépend pas du contenu du fichier (le cap
// texte→binary (ATTACHMENT_TEXT_MAX_BYTES, main.js) est appliqué séparément,
// après lecture).
function classifyAttachmentKind(name, mime) {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  if (m.startsWith('image/')) return 'image';
  const dot = String(name || '').lastIndexOf('.');
  const ext = dot >= 0 ? String(name).slice(dot + 1).toLowerCase() : '';
  if (ATTACHMENT_TEXT_EXTENSIONS.indexOf(ext) >= 0) return 'text';
  return 'binary';
}

// Alloue le prochain attId conversation-scopé, séquentiel (att-1, att-2, …).
// Reçoit le compteur courant (persisté sur la conversation, `conv.attSeq`,
// jamais réinitialisé/décrémenté même après troncature par édition — les
// enregistrements IDB orphelins restent, cf. piège 12 / non-goal du brief).
// Pure : ne touche à aucun stockage, l'appelant persiste `nextCounter`.
function allocateAttId(counter) {
  const n = (Number(counter) || 0) + 1;
  return { id: 'att-' + n, counter: n };
}

// Alloue un attId POUR UNE CONVERSATION DONNÉE et persiste le compteur dans le
// même tour synchrone (lot V-8). Rend l'id, ou null si la conversation n'existe
// plus. SEUL allocateur d'attId de l'application — composer (ingestAttachmentFile,
// main.js) comme outil (docs__render_page) passent par ici.
//
// 1. LE RÉFÉRENTIEL EST EXPLICITE. Le composer alloue pour la conversation
//    AFFICHÉE, un outil pour celle de SA génération (piège 28) — une génération
//    d'un autre Space ne doit pas poser son compteur sur l'écran. D'où le convId
//    en argument plutôt qu'une lecture de `currentConvId`.
//
// 2. LA RÉSERVATION EST SYNCHRONE, et c'est tout l'intérêt : lecture, incrément
//    et persistance dans la même passe, AVANT tout await de l'appelant.
//    persistConversationField mute le cache mémoire synchroniquement
//    (storage.js), donc un second appel relit un compteur déjà incrémenté même
//    si l'écriture IDB est encore en vol.
//
//    L'ordre INVERSE (allouer, stocker, persister après l'await) était celui du
//    composer, et il tenait tant qu'il était le seul allocateur : sa fenêtre
//    était fermée par la sérialisation de l'ingestion d'une FileList
//    (attachIngestInFlight). Deux générations parallèles ne sont sérialisées ni
//    entre elles ni avec le composer — la même séparation leur attribuerait le
//    même att-N, et getCachedRecordByAttId rend le PREMIER record trouvé : la
//    ré-injection cross-turn et le bouton de téléchargement serviraient la
//    mauvaise image. Le composer a donc été aligné sur cet ordre (V-8), ce qui
//    laisse UN allocateur et UN ordre plutôt que deux qui se contredisent.
//
// Conséquence assumée : un stockage qui échoue APRÈS l'allocation consomme son
// numéro. C'est sans effet — allocateAttId est documenté monotone et jamais
// décrémenté, et un trou dans la séquence n'a aucun sens fonctionnel.
function reserveAttIdFor(convId) {
  if (!convId) return null;
  const conv = loadConversation(convId);   // storage.js
  if (!conv) return null;
  const alloc = allocateAttId(conv.attSeq);   // pur, juste au-dessus
  persistConversationField(convId, { attSeq: alloc.counter });   // storage.js, cache muté sync
  return alloc.id;
}

// ── Pièces jointes (composer) — envoi au modèle et politique de persistance
// (LOT 2, brief A) ────────────────────────────────────────────────
// Descripteur BYTE-STABLE d'une image jointe, calculé UNE FOIS depuis les
// champs FIGÉS du schéma attachment (name, w, h, size) — jamais recalculé
// depuis les octets. Format exact acté (le brief écrit `resource__present`,
// collision de nom avec l'outil existant res_… — décision : nom distinct
// `miaou__recall_attachment`, cf. audit/brief lot 2) :
//   [attachment att-3: image "diagram.png", 1280x960, 214 kB — content available via miaou__recall_attachment]
// Réutilise modelSize (le formateur des descripteurs, cf. son commentaire)
// plutôt que d'en ajouter un troisième : son rendu ("1.5 KB", majuscules, un
// point) diverge du style de l'exemple du brief ("214 kB", k minuscule) — écart
// assumé et signalé (cf. rapport de lot), pas de reformattage ad hoc ici.
function formatAttachmentDescriptor(att) {
  return '[attachment ' + att.attId + ': image "' + (att.name || '') + '", ' +
    att.w + 'x' + att.h + ', ' + modelSize(att.size) +
    ' — content available via miaou__recall_attachment]';
}

// Bloc texte injecté pour un attachment kind:'text' : fence avec en-tête
// nom de fichier, PERSISTÉ TEL QUEL (pas de descripteur, pas de rewrite
// ultérieur — texte cheap, KV cache préservé). `text` = contenu déjà décodé
// (UTF-8) du fichier.
//
// La note « full content inlined below » n'est pas décorative : sans elle, ce
// descripteur était le SEUL des trois à ne rien dire de son propre statut, alors
// qu'il partage sa forme d'ouverture (`file "..."`) avec le descripteur BINAIRE,
// lequel annonce « binary content, not inlined ». Un modèle qui a lu la seconde
// forme applique sa conclusion à la première et affirme ne pas avoir le contenu
// — observé le 2026-09-09 sur un petit modèle local, qui a refusé de lire un .md
// pourtant fencé juste en dessous, puis a demandé à l'utilisateur de « l'envoyer »
// une seconde fois. Un silence n'est pas neutre face à un prior : le mot
// « attachment » signale à lui seul un contenu absent. ATTACHMENT_DOCTRINE dit
// déjà la même chose (tools.js), mais elle est loin du point de lecture et
// formulée comme une interdiction de rappel, pas comme une autorisation de lire.
//
// Format anglais, comme les deux autres descripteurs (cf. modelSize). Byte-stable
// (dérivé des seuls champs figés attId/name), donc KV-safe. Le changement de
// format ne réécrit PAS les messages déjà persistés (le bloc est stocké tel quel
// et collapseAttachedMessageContent ne le régénère pas) : les anciens gardent
// l'ancienne forme, écart permanent assumé — il ne porte aucun fait, seulement
// une redite.
//
// `sha` (lot AZ-1) : empreinte des octets stockés, celle qu'attend
// miaou__resource__edit pour copier et modifier la pièce jointe — sans elle le
// modèle devrait rappeler un texte qu'il a déjà sous les yeux. Posée sur les
// blocs NOUVEAUX seulement (même posture que ci-dessus : l'historique n'est pas
// réécrit) ; absente, le bloc garde sa forme d'avant, à l'octet près.
function formatTextAttachmentBlock(att, text, sha) {
  return '[attachment ' + att.attId + ': file "' + (att.name || '') +
    '" — full content inlined below' + (sha ? ', sha256 ' + sha : '') + ']\n' +
    '```\n' + String(text || '') + '\n```';
}

// Descripteur pour un attachment kind:'binary' (brief H) : GÉNÉRIQUE (émis pour
// tout binaire, pas seulement les types qu'un serveur MCP docs sait ouvrir),
// dérivé des champs FIGÉS du schéma (attId, name, mime, size) — jamais des
// octets, aucun timestamp (invariant #2, piège #17 CLAUDE.md) → byte-stable
// tour d'attache == tours suivants. Note NEUTRE (ne mentionne aucun outil) :
// c'est DOCS_DOCTRINE (tools.js), statique et inconditionnelle depuis V-1, qui
// porte le « comment » — un binaire non-docx et un serveur docs absent doivent
// produire un descripteur STRICTEMENT identique, aucune branche ici. Seule
// exception, sur un champ FIGÉ à l'ingestion : `textual` (texte rétrogradé en
// binary par sa taille), qui ne doit pas se lire « binaire » — le modèle
// conclurait qu'aucun outil ne le lit en clair.
function formatBinaryAttachmentDescriptor(att) {
  return '[attachment ' + att.attId + ': file "' + (att.name || '') + '", ' +
    (att.mime || 'application/octet-stream') + ', ' + modelSize(att.size) +
    (att.textual ? ' — text content, too large to inline]' : ' — binary content, not inlined]');
}

// Construit le CONTENU du message user au tour d'attache (briefs A et H) : texte
// tapé + blocs texte injectés (fence) + descripteurs binaires (brief H) forment
// la partie 'text' ; chaque attachment kind:'image' devient une part
// 'image_url' distincte (content parts OpenAI). `textAttachments` :
// [{att, text}] déjà lus (l'appelant fournit le texte décodé).
// `imageAttachments` : [{att, dataUrl}] — dataUrl déjà préparée par l'appelant
// (base64 + mime, cf. arrayBufferToBase64) : pure, ne touche à aucun
// stockage/cache ici. `binaryAttachments` (brief H) : [att] — pas de contenu à
// lire (aucun octet envoyé), un binaire n'a pas de phase content-parts : son
// descripteur est stable dès ce tour, comme le texte injecté (pas de rewrite
// ultérieur pour lui, cf. collapseAttachedMessageContent qui le régénère à
// l'identique par idempotence de format, pas par rewrite réel).
// Retourne soit une string (aucune image jointe : pas de content parts inutiles,
// un message texte simple reste un message texte simple) soit un tableau de
// content parts `[{type:'text',text},{type:'image_url',image_url:{url}}, …]`.
function buildAttachedMessageContent(literalText, textAttachments, imageAttachments, binaryAttachments) {
  const blocks = [String(literalText || '')];
  for (const ta of (textAttachments || [])) {
    blocks.push(formatTextAttachmentBlock(ta.att, ta.text, ta.sha));
  }
  for (const att of (binaryAttachments || [])) {
    blocks.push(formatBinaryAttachmentDescriptor(att));
  }
  const textPart = blocks.join('\n\n');
  if (!imageAttachments || !imageAttachments.length) return textPart;
  const parts = [{ type: 'text', text: textPart }];
  for (const ia of imageAttachments) {
    parts.push({ type: 'image_url', image_url: { url: ia.dataUrl } });
  }
  return parts;
}

// Préfixe du texte dynamique (skills context + <miaou_context>, main.js
// dispatchSend) DANS un tableau de content parts : insère dans la première
// part 'text' existante (préfixée), ou crée une part 'text' en tête si aucune
// n'existe (cas dégénéré : un message tout-images sans texte tapé). Les autres
// parts (image_url) sont conservées telles quelles, dans leur ordre. Pure,
// ne mute pas le tableau reçu.
function prefixTextInContentParts(parts, prefix) {
  const out = parts.map(p => Object.assign({}, p));
  const firstTextIdx = out.findIndex(p => p && p.type === 'text');
  if (firstTextIdx >= 0) {
    out[firstTextIdx].text = prefix + (out[firstTextIdx].text || '');
  } else {
    out.unshift({ type: 'text', text: prefix });
  }
  return out;
}

// Réécriture UNIQUE parts→descripteur (politique de persistance) : un
// message user dont `content` est un tableau de content parts (tour d'attache)
// est collapsé en une string finale = la ou les parts texte concaténées + une
// ligne de descripteur PAR image attachment (dans l'ordre des attachments
// kind:'image' du message, pas dans l'ordre des parts — le descripteur est
// dérivé du schéma `attachments`, jamais des octets image_url eux-mêmes).
// IDEMPOTENTE : si `content` est déjà une string, renvoyée telle quelle (garde
// contre un rejeu de la réécriture, cf. chemin abort). Pure : ne mute rien,
// l'appelant réassigne `msg.content`.
// Un binaire (brief H) n'a pas de phase content-parts (aucun octet en
// image_url) : son descripteur vit dans la part 'text' de `content` dès
// buildAttachedMessageContent et voyage donc DÉJÀ dans `textParts` ci-dessous
// — rien à ajouter ici pour lui (contrairement à l'image, qui doit regagner
// son descripteur puisque sa part image_url, elle, est droppée au collapse).
function collapseAttachedMessageContent(content, attachments) {
  if (typeof content === 'string') return content;   // déjà réécrit : no-op
  if (!Array.isArray(content)) return content;
  const textParts = content.filter(p => p && p.type === 'text').map(p => p.text || '');
  const text = textParts.join('\n\n');
  const imgAtts = (attachments || []).filter(a => a && a.kind === 'image');
  const descriptors = imgAtts.map(formatAttachmentDescriptor);
  return descriptors.length ? (text + '\n\n' + descriptors.join('\n')) : text;
}

// ── Codec base64 (hand-rolled, sans atob/btoa — QuickJS-testable) ──────────

const _B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf instanceof ArrayBuffer ? buf : buf.buffer);
  // Accumulation par morceaux + join : la concaténation de string caractère par
  // caractère est quadratique en pratique sur les gros buffers (images de
  // plusieurs Mo) ; ici chaque quantum de 3 octets produit UNE entrée de
  // tableau, aplatie en une seule passe.
  const out = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0,
          b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out.push(
      _B64[b0 >> 2] +
      _B64[((b0 & 3) << 4) | (b1 >> 4)] +
      ((i + 1 < bytes.length) ? _B64[((b1 & 0xf) << 2) | (b2 >> 6)] : '=') +
      ((i + 2 < bytes.length) ? _B64[b2 & 0x3f] : '=')
    );
  }
  return out.join('');
}

function base64ToArrayBuffer(b64) {
  const s = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const len = Math.floor(s.length * 3 / 4) - pad;
  const buf = new ArrayBuffer(len);
  const bytes = new Uint8Array(buf);
  // table de décodage
  const tbl = {};
  for (let i = 0; i < _B64.length; i++) tbl[_B64[i]] = i;
  let idx = 0;
  for (let i = 0; i < s.length; i += 4) {
    const n = ((tbl[s[i]] || 0) << 18) | ((tbl[s[i + 1]] || 0) << 12) |
              ((tbl[s[i + 2]] || 0) << 6) | (tbl[s[i + 3]] || 0);
    if (idx < len) bytes[idx++] = (n >> 16) & 0xff;
    if (idx < len) bytes[idx++] = (n >> 8) & 0xff;
    if (idx < len) bytes[idx++] = n & 0xff;
  }
  return buf;
}

// ── Codec UTF-8 (hand-rolled, sans TextEncoder/TextDecoder — QuickJS-testable)

function utf8Encode(str) {
  const s = String(str == null ? '' : str);
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    let cp = s.charCodeAt(i);
    if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1);
      if (lo >= 0xDC00 && lo <= 0xDFFF) { cp = 0x10000 + (cp - 0xD800) * 0x400 + (lo - 0xDC00); i++; }
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
      bytes.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
    } else {
      bytes.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F),
                 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
    }
  }
  const ab = new ArrayBuffer(bytes.length);
  const arr = new Uint8Array(ab);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes[i];
  return ab;
}

function utf8Decode(buf) {
  const bytes = new Uint8Array(buf instanceof ArrayBuffer ? buf : buf.buffer);
  let s = '';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    let cp;
    if (b < 0x80) { cp = b; i++; }
    else if ((b & 0xE0) === 0xC0) { cp = ((b & 0x1F) << 6) | (bytes[i + 1] & 0x3F); i += 2; }
    else if ((b & 0xF0) === 0xE0) {
      cp = ((b & 0x0F) << 12) | ((bytes[i + 1] & 0x3F) << 6) | (bytes[i + 2] & 0x3F); i += 3;
    } else {
      cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3F) << 12) |
           ((bytes[i + 2] & 0x3F) << 6) | (bytes[i + 3] & 0x3F); i += 4;
    }
    if (cp >= 0x10000) {
      cp -= 0x10000;
      s += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
    } else {
      s += String.fromCharCode(cp);
    }
  }
  return s;
}

// Détecte un mimeType textuel (text/* + allowlist JSON/XML/NDJSON/CSV), pour router
// un bloc resource.blob textuel (ex. docs__extract, lot M) vers un stockage 'inline'
// plutôt que 'binary' — insensible à la casse, tolérant d'un suffixe ";charset=...".
const _TEXTUAL_MIME_ALLOWLIST = [
  'application/json', 'application/xml', 'application/x-ndjson', 'application/csv',
];
function _isTextualMime(mime) {
  if (typeof mime !== 'string') return false;
  const base = mime.split(';')[0].trim().toLowerCase();
  if (base.indexOf('text/') === 0) return true;
  return _TEXTUAL_MIME_ALLOWLIST.indexOf(base) !== -1;
}

// Les octets sont-ils un texte ? Décision sur le CONTENU, là où le mime (fourni
// par le navigateur, souvent vide ou application/octet-stream) et l'extension
// (liste fermée ATTACHMENT_TEXT_EXTENSIONS) ne sont que des étiquettes : une
// iRule .tcl ou un .drawio (XML) partaient en binaire, et le modèle n'avait
// plus que js__eval pour les lire, après avoir essayé tous les autres outils.
// Critère : UTF-8 STRICT (ni surlongueur, ni surrogate, ni au-delà de U+10FFFF,
// ni séquence tronquée) et aucun caractère de contrôle C0 hors tabulation,
// sauts de ligne, FF et ESC (couleurs ANSI d'un log). Un Latin-1 accentué échoue
// et reste binaire : c'est le comportement d'avant, jamais une lecture fausse.
// `%PDF` est écarté nommément : un PDF tout ASCII passerait le critère, et il
// doit rester routé vers docs__read (sniffDocumentKind). Un zip ne passe jamais
// (octets nuls de ses en-têtes). Buffer vide → false : rien à lire.
function bytesLookLikeText(buf) {
  if (!buf) return false;
  const u8 = buf instanceof Uint8Array ? buf
    : (buf instanceof ArrayBuffer ? new Uint8Array(buf)
      : (buf.buffer instanceof ArrayBuffer ? new Uint8Array(buf.buffer, buf.byteOffset || 0, buf.byteLength) : null));
  if (!u8 || !u8.length) return false;
  if (u8.length >= 4 && u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46) return false;
  const n = u8.length;
  let i = 0;
  while (i < n) {
    const b = u8[i];
    if (b < 0x80) {
      if (b < 0x20 && b !== 0x09 && b !== 0x0A && b !== 0x0B && b !== 0x0C && b !== 0x0D && b !== 0x1B) return false;
      i++;
      continue;
    }
    let len, min;
    if (b >= 0xC2 && b <= 0xDF) { len = 2; min = 0x80; }
    else if (b >= 0xE0 && b <= 0xEF) { len = 3; min = 0x800; }
    else if (b >= 0xF0 && b <= 0xF4) { len = 4; min = 0x10000; }
    else return false;
    if (i + len > n) return false;
    let cp = b & (len === 2 ? 0x1F : len === 3 ? 0x0F : 0x07);
    for (let k = 1; k < len; k++) {
      const c = u8[i + k];
      if ((c & 0xC0) !== 0x80) return false;
      cp = (cp << 6) | (c & 0x3F);
    }
    if (cp < min || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return false;
    i += len;
  }
  return true;
}

// Contenu textuel d'un record à rendre EN CLAIR au modèle (recall_attachment,
// files__read). Un record 'inline' est du texte par construction et rendu
// entier, comme avant. Un record 'binary' est sondé : texte trop volumineux pour
// l'ingestion (ATTACHMENT_TEXT_MAX_BYTES), fichier stocké avant la détection par
// contenu, ressource MCP typée application/octet-stream. Au-delà de `maxBytes`,
// on ne le rend pas d'un bloc (le tool result repaierait chaque tour) : l'appelant
// annonce un texte à lire par morceaux. Rend { text } | { tooLarge: true } | null
// (pas un texte). Pure.
function recordTextPayload(record, maxBytes) {
  if (!record || !record.data) return null;
  if (record.class === 'inline') return { text: utf8Decode(record.data) };
  if (record.mime && String(record.mime).toLowerCase().indexOf('image/') === 0) return null;
  if (!bytesLookLikeText(record.data)) return null;
  const size = record.data.byteLength != null ? record.data.byteLength : 0;
  if (maxBytes > 0 && size > maxBytes) return { tooLarge: true };
  return { text: utf8Decode(record.data) };
}

// Mime à retenir pour un fichier reconnu TEXTE par son contenu : celui du
// navigateur s'il en dit plus que « octets » (application/vnd.jgraph.mxfile
// renseigne sur un .drawio), sinon text/plain — jamais application/octet-stream,
// qui ferait lire « binaire » au descripteur comme au modèle. Pure.
function textAttachmentMime(browserMime) {
  const m = String(browserMime || '').trim();
  if (!m || m.split(';')[0].trim().toLowerCase() === 'application/octet-stream') return 'text/plain';
  return m;
}

// ── Partitionnement d'un résultat MCP (helper pur, QuickJS-testable) ─────────
// Retourne un tableau de parts : { action, block, mime?, name?, text?, fromBase64? }
// action : 'store_binary' | 'store_inline' | 'store_inline_from_bytes' | 'passthrough'
//
// DÉCISION FLAGGÉE (cf. brief §5 decision note) :
// Les blocs {type:"text"} sont laissés en passthrough en V1 (seuil conservatif).
// Seuls les blocs resource (avec .text ou .blob) et image/audio sont stockés.
// Le seuil agressif (tout text→store) est déféré.
function extractResultParts(mcpResult) {
  const parts = [];
  const content = (mcpResult && Array.isArray(mcpResult.content)) ? mcpResult.content : [];
  for (const block of content) {
    if (!block) { parts.push({ action: 'passthrough', block }); continue; }

    if (block.type === 'image' && block.data) {
      parts.push({ action: 'store_binary', block,
        mime: block.mimeType || 'image/png', name: 'image', fromBase64: block.data });
    } else if (block.type === 'audio' && block.data) {
      parts.push({ action: 'store_binary', block,
        mime: block.mimeType || 'audio/mpeg', name: 'audio', fromBase64: block.data });
    } else if (block.type === 'resource') {
      const r = block.resource || {};
      // Nom = dernier segment de l'URI, DÉBARRASSÉ de sa query et de son
      // fragment : `…/photo-1537…?fm=jpg&q=60&…` doit donner
      // `photo-1537…`, pas l'URL entière. Sans ça, le nom à rallonge part dans
      // le fil, dans l'inspecteur et dans le nom du fichier téléchargé — et le
      // `.1.0` d'un `ixlib=rb-4.1.0` fait même passer la query pour une
      // extension (cf. `sanitizeFileStem`, qui coupe pareil au nommage du
      // téléchargement pour réparer les ressources DÉJÀ stockées).
      // L'URL complète n'est pas perdue : `originUrl` la conserve.
      const name = (r.uri && r.uri.split('/').pop().split(/[?#]/)[0]) || 'resource';
      if (r.blob != null && _isTextualMime(r.mimeType)) {
        // Bloc blob textuel (ex. docs__extract, lot M) : octets base64 mais mime
        // texte/JSON/XML/NDJSON/CSV → classe de stockage 'inline', tout en
        // transitant par le canal binaire (jamais de texte en contexte ici, le routage
        // ne fait que router — l'invariant context-safety est tenu par l'interning).
        parts.push({ action: 'store_inline_from_bytes', block,
          mime: r.mimeType || 'text/plain', name, fromBase64: r.blob });
      } else if (r.blob != null) {
        // originUrl : l'URI du blob porte l'URL d'origine pour une ressource web
        // (web__fetch_resource pose BlobResourceContents(uri=url), lot K §4.1).
        // Champ de traçabilité seulement — JAMAIS injecté au contexte modèle
        // (hors formatResourceDescriptor, KV-stabilité, cf. AUDIT-K checkpoint 5).
        parts.push({ action: 'store_binary', block,
          mime: r.mimeType || 'application/octet-stream', name, fromBase64: r.blob,
          originUrl: r.uri || null });
      } else if (r.text != null) {
        parts.push({ action: 'store_inline', block,
          mime: r.mimeType || 'text/plain', name, text: r.text });
      } else {
        parts.push({ action: 'passthrough', block });
      }
    } else {
      // {type:'text'}, {type:'resource_link'}, inconnu → passthrough
      parts.push({ action: 'passthrough', block });
    }
  }
  return parts;
}

// ── Session cache ─────────────────────────────────────────────────────────────
// Stocke les enregistrements IDB complets en mémoire pour accès synchrone.
// Peuplé au chargement d'une conversation (loadConversationResources) et à chaque
// putResource. L'ArrayBuffer data y est directement accessible pour utf8Decode et
// arrayBufferToBase64 (resource__present synchrone).

let _resourceCache = {};

function getCachedRecord(id) { return _resourceCache[id] || null; }
function _cacheRecord(rec) { _resourceCache[rec.id] = rec; }
function _uncacheRecord(id) { delete _resourceCache[id]; }

// ── Empreinte d'un record (lot AZ-1, AZ-g et F1/F2) ──────────────────────────
//
// `record.sha256` : 64 hex minuscules, empreinte de `record.data` tel que stocké
// (BOM compris, fins de ligne telles quelles). C'est une SORTIE de putResource,
// jamais une entrée : un écrivain qui recopie un record par Object.assign avec
// de nouveaux octets y laisse l'ancienne empreinte, et putResource ne la croit
// pas. Deux sources, dans l'ordre :
//   1. `_shaByData`, empreinte déjà calculée pour CE tampon (WeakMap, clé =
//      l'objet `data` lui-même) — posée par bytesSha256, donc par l'édition et
//      l'append, qui la calculent pour la rendre au modèle ;
//   2. F1 (c') : le record en cache sous le même id porte des octets ÉGAUX
//      (même tampon, ou tampon neuf aux mêmes octets : renommage et description
//      relisent le record dans IDB, dont le clone a un tampon neuf) → son
//      empreinte est reprise, sans recalcul ;
//   sinon calcul (≈ 0,6 s à 64 Mo).
// Angle mort assumé : un écrivain qui MUTERAIT `data` sur place (même tampon,
// octets changés) garderait l'empreinte de la WeakMap. Aucun ne le fait : append
// et édition rendent un tampon neuf.
const _shaByData = new WeakMap();

function _bytesView(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (data && data.buffer instanceof ArrayBuffer) return new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength);
  return new Uint8Array(0);
}

// Empreinte d'un tampon, mémorisée sur l'objet tampon.
function bytesSha256(data) {
  if (data && typeof data === 'object') {
    const known = _shaByData.get(data);
    if (known) return known;
  }
  const sha = sha256Hex(_bytesView(data));
  if (data && typeof data === 'object') _shaByData.set(data, sha);
  return sha;
}

// Deux tampons portent-ils les mêmes octets ? Mot de 32 bits quand les deux vues
// sont alignées, octet par octet sur le reste. Pure.
function sameBytes(a, b) {
  const x = _bytesView(a), y = _bytesView(b);
  if (x.length !== y.length) return false;
  if (x === y) return true;
  let i = 0;
  if (x.byteOffset % 4 === 0 && y.byteOffset % 4 === 0) {
    const words = x.length >> 2;
    const xw = new Uint32Array(x.buffer, x.byteOffset, words);
    const yw = new Uint32Array(y.buffer, y.byteOffset, words);
    for (let k = 0; k < words; k++) if (xw[k] !== yw[k]) return false;
    i = words << 2;
  }
  for (; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

// Empreinte à poser sur `record` à l'écriture (putResource). `cached` : le record
// en cache sous le même id, ou null. Pure au sens de ses entrées (la WeakMap est
// un cache de calcul, pas un état observable).
function resolveRecordSha256(record, cached) {
  const data = record && record.data;
  if (data && typeof data === 'object') {
    const known = _shaByData.get(data);
    if (known) return known;
  }
  if (cached && cached !== record && typeof cached.sha256 === 'string' && cached.sha256 &&
      cached.data && (cached.data === data || sameBytes(cached.data, data))) {
    if (data && typeof data === 'object') _shaByData.set(data, cached.sha256);
    return cached.sha256;
  }
  return bytesSha256(data);
}

// Empreinte d'un record à la LECTURE (en-tête, garde d'édition). Un record écrit
// avant AZ-1 n'en porte pas : elle est calculée et posée sur l'objet du cache,
// SANS écriture IDB (F2 : pas d'écriture silencieuse pendant une lecture ; le
// calcul est refait au plus une fois par session et par record).
function recordSha256(record) {
  if (!record || !record.data) return '';
  const known = _shaByData.get(record.data);
  if (known) return known;
  // Pas de mémo pour ce tampon : le champ n'est PAS cru (une copie d'écrivain
  // peut le porter périmé) ; les records lus dans IDB ont leur mémo posé par
  // _cacheStoredRecord, donc on n'arrive ici que pour un record écrit avant
  // AZ-1 ou un tampon jamais haché.
  const sha = bytesSha256(record.data);
  record.sha256 = sha;
  return sha;
}

// Met en cache un record LU dans IDB, et mémorise son empreinte persistée pour
// son tampon : putResource l'a calculée sur ces octets, et un renommage ou un
// rappel qui réécrit ce même objet n'a pas à la refaire. Réservé aux records
// qui sortent du store : un record recopié par un écrivain (Object.assign à
// octets neufs) porterait une empreinte périmée, que ceci rendrait croyable.
function _cacheStoredRecord(rec) {
  if (!rec) return;
  if (rec.data && typeof rec.data === 'object' && typeof rec.sha256 === 'string' &&
      /^[0-9a-f]{64}$/.test(rec.sha256) && !_shaByData.has(rec.data)) {
    _shaByData.set(rec.data, rec.sha256);
  }
  _cacheRecord(rec);
}

// Invalidation du cache session pour un lot d'ids (synchro multi-onglets, lot J,
// réception de `resources-updated`). Un autre onglet a écrit/supprimé ces
// records en IDB : évincer les copies RAM périmées ici, pour que le prochain
// `getResource`/`loadConversationResources` relise l'état frais. Ne recharge
// PAS (l'appelant décide s'il faut re-hydrater la conv affichée).
function invalidateResourceCache(ids) {
  for (const id of (ids || [])) _uncacheRecord(id);
}

// Lookup par attId (conversation-scoped), pour le rendu des vignettes de la
// bulle utilisateur (fallback gracieux si le blob n'est pas/plus en cache —
// conversation pas encore rechargée, ou entrée orpheline après édition).
// Scan linéaire du cache session : nombre d'attachments par conversation
// toujours petit (cap 4 images/message), pas besoin d'un second index.
function getCachedRecordByAttId(attId, conversationId) {
  for (const key in _resourceCache) {
    const rec = _resourceCache[key];
    if (rec && rec.attId === attId && (!conversationId || rec.conversationId === conversationId)) return rec;
  }
  return null;
}

// Entrées de bibliothèque du Space donné, depuis le cache session (même cache
// unifié que les attachments — pas de second cache, cf. lot Cbis). Scan
// linéaire : nombre de fichiers par Space attendu faible (même hypothèse que
// getCachedRecordByAttId pour les attachments).
function getCachedLibraryEntriesBySpace(spaceId) {
  const out = [];
  for (const key in _resourceCache) {
    const rec = _resourceCache[key];
    if (rec && rec.kind === 'library' && rec.spaceId === spaceId) out.push(rec);
  }
  return out;
}

// Peuple le session cache depuis IDB pour la bibliothèque d'un Space donné.
// Fire-and-forget (symétrique à loadConversationResources) : appelé à
// l'ouverture/switch de Space, sans await — contextBlockParts reste synchrone,
// lit le cache tel qu'il est au moment de l'appel (manifeste éventuellement en
// retard d'un tick au tout premier rendu après switch, comme les attachments).
async function loadSpaceLibrary(spaceId) {
  try {
    const records = await getResourcesBySpace(spaceId);
    for (const rec of records) _cacheStoredRecord(rec);
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] loadSpaceLibrary:', e && e.message);
  }
}

// ── Helpers de référence ──────────────────────────────────────────────────────
// Format : "[resource_ref:res_xyz]" — détectable par regex, ne contient pas de ]
// dans l'id car base36 n'utilise pas ce caractère.

function _makeResourceRef(id) { return '[resource_ref:' + id + ']'; }

// Substitue tous les [resource_ref:…] dans une chaîne par leur contenu réel.
// Inline → UTF-8 decode ; binary → descripteur statique. Synchrone (session cache).
// Byte-identique d'un tour à l'autre car le contenu est figé à la création.
function assembleToolResultForModel(resultStr) {
  if (!resultStr || typeof resultStr !== 'string') return resultStr || '';
  return resultStr.replace(/\[resource_ref:([^\]]+)\]/g, function(match, id) {
    const rec = getCachedRecord(id);
    if (!rec) return '[resource not available: ' + id + ']';
    if (rec.class === 'inline') return utf8Decode(rec.data);
    return formatResourceDescriptor({ id: rec.id, mime: rec.mime, name: rec.name, size: rec.size });
  });
}

// Pre-pass sur currentThread : résout les refs dans entry.result avant expandThread.
// Produit une copie shallow du thread avec les refs expansées — ne mute pas currentThread.
// Utilisé dans dispatchSend. isAckRole est défini dans utils.js (chargé avant).
function resolveResourceRefs(thread) {
  return thread.map(function(m) {
    if (!isAckRole(m.role) || m.result == null) return m;
    const s = String(m.result);
    if (s.indexOf('[resource_ref:') < 0) return m;
    const resolved = assembleToolResultForModel(s);
    if (resolved === s) return m;
    return Object.assign({}, m, { result: resolved });
  });
}

// Pre-pass (brief A2, voie (b)) : pour chaque ack attachment_recalled dont
// le record est une IMAGE, reconstruit la dataUrl base64 depuis le cache session
// et la pose sur une COPIE de l'ack (champ `recallImage`), à charge d'expandThread
// (utils.js, pur) d'émettre le message user synthétique porteur de la part image.
// Reconstruit à chaque envoi depuis le record FIGÉ (byte-stable, cf. piège 17) :
// `recallImage` n'est jamais persisté (absent d'ACK_COPY_FIELDS), seul `attId`
// l'est. Ne mute pas le thread reçu. Un ack dont l'attId n'est plus en cache
// (record purgé) est laissé tel quel : pas de part image → expandThread n'émet
// rien, seul le tool result textuel subsiste (dégradation propre).
function resolveRecallImages(thread) {
  return thread.map(function(m) {
    if (!isAckRole(m.role) || m.kind !== 'attachment_recalled' || !m.attId) return m;
    if (!m.mime || m.mime.indexOf('image/') !== 0) return m;
    // `recordId` d'abord (X-1d) : c'est une IDENTITÉ, quand (attId, convId) est
    // un couple qui MENT dès qu'un agent rappelle un fichier délégué — le record
    // appartient toujours au parent (son conversationId ne doit surtout pas être
    // réécrit, ce serait voler l'image au parent), tandis que l'ack est posé
    // dans le fil de l'agent. Le filtre par couple répondait donc `null`, et
    // l'image disparaissait du fil au rechargement sans que rien ne le signale.
    // Repli sur l'ancien lookup pour les acks ANTÉRIEURS à X-1d, qui n'ont pas
    // le champ (project_cache_key_must_be_identity_not_handy_attribute).
    const rec = (m.recordId && getCachedRecord(m.recordId)) ||
      getCachedRecordByAttId(m.attId, m.convId || null);
    if (!rec || !rec.data) return m;
    const dataUrl = 'data:' + rec.mime + ';base64,' + arrayBufferToBase64(rec.data);
    return Object.assign({}, m, { recallImage: dataUrl });
  });
}

// ── IDB layer (navigateur uniquement — non QuickJS-testable) ─────────────────
// Transaction discipline : un seul await par opération, uniquement sur des
// requêtes IDB (pas de fetch ni de Promise étrangère dans une transaction).

let _resourceDbPromise = null;
let _persistenceRequested = false;

function openResourceDB() {
  if (_resourceDbPromise) return _resourceDbPromise;
  _resourceDbPromise = new Promise(function(resolve, reject) {
    // v2 : ajout du store `skills` (cf. skills.js). v3 (lot Cbis) : ajout de
    // l'index `by_space` sur `resources` existant, pour les fichiers de
    // bibliothèque d'espace (`spaceId` sur le record, `kind:'library'`).
    // v4 (lot U-1) : stores `conversations` et `summaries`. v5 : store
    // `usage_stats` (statistiques de consommation, usage-stats.js). v6 : store
    // `versions` (états remplacés des fichiers de bibliothèque, library.js).
    // onupgradeneeded est idempotent (contains-check par store/index) → chaque
    // palier ne touche que ce qui manque.
    //
    // La version vient de `MIAOU_DB_VERSION` (storage.js) : les DEUX points
    // d'ouverture doivent demander la MÊME, l'un ou l'autre pouvant ouvrir la
    // base en premier. Un littéral figé ici a coûté un lot : resté à `3` après
    // le bump v4, il faisait rejeter toute ouverture par ce chemin sur une base
    // déjà migrée. Référence dans un corps de fonction (jamais au top-level) :
    // contrainte de portée du script concaténé, cf. CLAUDE.md.
    const req = indexedDB.open('miaou', MIAOU_DB_VERSION);
    req.onupgradeneeded = function(e) {
      const db = e.target.result;
      const tx = e.target.transaction;
      if (!db.objectStoreNames.contains('resources')) {
        const store = db.createObjectStore('resources', { keyPath: 'id' });
        store.createIndex('by_conversation', 'conversationId', { unique: false });
        store.createIndex('by_space', 'spaceId', { unique: false });
      } else if (e.oldVersion < 3) {
        const store = tx.objectStore('resources');
        if (!store.indexNames.contains('by_space')) {
          store.createIndex('by_space', 'spaceId', { unique: false });
        }
      }
      if (!db.objectStoreNames.contains('skills')) {
        db.createObjectStore('skills', { keyPath: 'slug' });
      }
      if (!db.objectStoreNames.contains('conversations')) {
        const store = db.createObjectStore('conversations', { keyPath: 'id' });
        store.createIndex('by_space', 'spaceId', { unique: false });
      }
      if (!db.objectStoreNames.contains('summaries')) {
        db.createObjectStore('summaries', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('usage_stats')) {
        db.createObjectStore('usage_stats', { keyPath: ['day', 'serverId', 'model', 'purpose'] });
      }
      if (!db.objectStoreNames.contains('versions')) {
        const store = db.createObjectStore('versions', { keyPath: 'id' });
        store.createIndex('by_target', 'targetId', { unique: false });
        store.createIndex('by_space', 'spaceId', { unique: false });
      }
      if (!db.objectStoreNames.contains('branches')) {
        db.createObjectStore('branches', { keyPath: 'id' });
      }
    };
    // Montée de version par un autre onglet : cf. releaseSupersededDb
    // (storage.js). Cette connexion est distincte de celle d'openConvDB et
    // bloquerait à elle seule l'ouverture du nouvel onglet.
    req.onsuccess = function(e) {
      const db = e.target.result;
      db.onversionchange = function() { _resourceDbPromise = null; releaseSupersededDb(db); };
      resolve(db);
    };
    req.onblocked = warnDbOpenBlocked;
    req.onerror = function(e) {
      // Ne pas figer la promesse mémoïsée sur un échec (transitoire) : la
      // remettre à null pour qu'un appel ultérieur retente l'ouverture, sinon
      // toute la session reste sur une base inaccessible après un premier raté.
      _resourceDbPromise = null;
      reject(e.target.error);
    };
  });
  return _resourceDbPromise;
}

function putResource(record) {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      // Empreinte posée ICI, point d'écriture unique du store (F1 d'AZ-1) :
      // aucun créateur ni écrivain n'a à y penser.
      if (record && record.data) record.sha256 = resolveRecordSha256(record, _resourceCache[record.id] || null);
      const tx = db.transaction('resources', 'readwrite');
      const req = tx.objectStore('resources').put(record);
      req.onsuccess = function() { resolve(record.id); };
      // Broadcast POST-COMMIT (tx.oncomplete, pas req.onsuccess — piège 24) :
      // un pair qui relit le store sur onsuccess verrait l'ancien état. Émission
      // indépendante du resolve() ci-dessus (qui reste sur onsuccess, sémantique
      // inchangée pour les appelants).
      tx.oncomplete = function() {
        // `spaceId` (additif au payload, absent des records d'attachment) dit au
        // pair QUELLE bibliothèque a gagné un fichier : sans lui il ne peut ni
        // savoir que c'est un record `kind:'library'`, ni le rattacher à son
        // Space actif — donc ni décider d'aller montrer l'arrivant. Champ
        // ignoré par un onglet resté sur une version antérieure (validateEnvelope
        // ne regarde pas le payload) : rétro-compatible.
        syncPost('resources-updated', {
          ids: [record.id],
          convId: record.conversationId || null,
          spaceId: record.spaceId || null,
        });
        if (typeof refreshFileView === 'function') refreshFileView([record.id]);
      };
      tx.onerror = function(e) { reject(e.target.error); };
      // Le point unique d'échec (storage.js) est appelé ICI, pas chez les
      // appelants : un échec au commit — le quota — survient après le
      // `resolve()` de `req.onsuccess`, et ce `reject` n'atteint alors plus
      // personne. Sans cet appel, le store le plus lourd était le seul dont le
      // quota restait muet, console comprise.
      tx.onabort = function() {
        noteStorageWriteFailure('ressource', record.id, tx.error);
        reject(tx.error || new Error('transaction avortée'));
      };
    });
  });
}

function getResource(id) {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('resources', 'readonly');
      const req = tx.objectStore('resources').get(id);
      req.onsuccess = function(e) { resolve(e.target.result || null); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    });
  });
}

function getResourcesByConversation(convId) {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('resources', 'readonly');
      const req = tx.objectStore('resources').index('by_conversation').getAll(convId);
      req.onsuccess = function(e) { resolve(e.target.result || []); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    });
  });
}

// Compte seul (index, sans lire les octets) : barre latérale, menu et page de
// l'Espace.
function countResourcesBySpace(spaceId) {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('resources', 'readonly');
      const req = tx.objectStore('resources').index('by_space').count(spaceId);
      req.onsuccess = function() { resolve(req.result || 0); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    });
  });
}

// Fichiers de bibliothèque d'un Space (records `kind:'library'`, cf. lot Cbis).
// Les attachments n'ont pas de `spaceId` → absents de cet index, jamais mélangés.
function getResourcesBySpace(spaceId) {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('resources', 'readonly');
      const req = tx.objectStore('resources').index('by_space').getAll(spaceId);
      req.onsuccess = function(e) { resolve(e.target.result || []); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    });
  });
}

function deleteResource(id) {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('resources', 'readwrite');
      tx.objectStore('resources').delete(id);
      // Évincer le cache seulement APRÈS le commit durable : sinon un delete
      // qui échoue après un onsuccess prématuré laisserait le record en base
      // mais absent du cache (incohérence).
      tx.oncomplete = function() { _uncacheRecord(id); syncPost('resources-updated', { ids: [id], convId: null }); noteStorageSpaceFreed(); if (typeof refreshFileView === 'function') refreshFileView([id]); resolve(); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() {
        noteStorageWriteFailure('ressource', id, tx.error);
        reject(tx.error || new Error('transaction avortée'));
      };
    });
  });
}

function deleteResourcesByConversation(convId) {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('resources', 'readwrite');
      const idx = tx.objectStore('resources').index('by_conversation');
      const req = idx.openCursor(IDBKeyRange.only(convId));
      const removed = [];
      req.onsuccess = function(e) {
        const cursor = e.target.result;
        if (cursor) { removed.push(cursor.value.id); _uncacheRecord(cursor.value.id); cursor.delete(); cursor.continue(); }
      };
      tx.oncomplete = function() {
        resolve();
        // Post-commit (piège 24) : n'émettre que si des records ont bougé.
        if (removed.length) {
          syncPost('resources-updated', { ids: removed, convId: convId });
          noteStorageSpaceFreed();
        }
      };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() {
        noteStorageWriteFailure('ressources de', convId, tx.error);
        reject(tx.error || new Error('transaction avortée'));
      };
    });
  });
}

function requestPersistence() {
  if (_persistenceRequested) return;
  _persistenceRequested = true;
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(function() {});
  }
}

// Lit tous les enregistrements du store `resources` (méta + data ArrayBuffer).
// Sur le modèle de getAllSkillRecords (skills.js). Utilisé par l'export complet
// (feature E) : l'appelant convertit ensuite `data` en base64.
function getAllResources() {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('resources', 'readonly');
      const req = tx.objectStore('resources').getAll();
      req.onsuccess = function(e) { resolve(e.target.result || []); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    });
  });
}

// Vide intégralement un store IDB (skills ou resources). Utilisé par l'import
// complet (feature E, remplacement destructif) avant réinsertion. Générique :
// ne connaît pas le schéma du store, juste son nom.
function clearIdbStore(storeName) {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).clear();
      req.onsuccess = function() { resolve(); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() {
        noteStorageWriteFailure('vidage', storeName, tx.error);
        reject(tx.error || new Error('transaction avortée'));
      };
    });
  });
}

// ── Opérations haut-niveau ────────────────────────────────────────────────────

// Stocke une pièce jointe utilisateur (composer) dans le store IDB `resources`
// existant, avec `conversationId` (GC gratuit via deleteResourcesByConversation)
// ET `attId` (id conversation-scopé, cf. allocateAttId). À la différence de
// _storeBlock : PAS d'ack `resource_stored` — un attachment n'est pas un
// résultat d'outil, rien à annoncer dans le fil. `class` (cls) est décidé par
// l'appelant (inline pour un texte, binary pour image/binaire) ; `dims` (optionnel,
// {w,h}) pour une image, figées à l'attache (byte-stable au lot 2).
// Retourne l'enregistrement stocké en cas de succès, null sinon.
async function storeAttachment(attId, mime, name, data, cls, conversationId, now, rand, dims) {
  const id = 'att_' + generateResourceId(rand).slice(4);
  const record = {
    id, attId, conversationId: conversationId || null,
    class: cls, mime: String(mime || 'application/octet-stream'),
    name: String(name || 'attachment'), size: data.byteLength,
    createdAt: now, data,
  };
  if (dims && dims.w && dims.h) { record.w = dims.w; record.h = dims.h; }
  try {
    await putResource(record);
    _cacheRecord(record);
    requestPersistence();
    return record;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] storeAttachment:', e && e.message);
    return null;
  }
}

// Stocke un fichier de bibliothèque d'espace (lot Cbis) dans le store IDB
// `resources` existant, avec `spaceId` (scoping, cf. getResourcesBySpace) et
// `kind:'library'` (discriminant vs attachment). `source` optionnel : id de la
// conversation d'origine si le fichier vient d'une promotion d'attachment
// (path 2/3), absent pour un upload direct (path 1). `description` optionnel
// (générée ou fournie par `files__promote`), toujours passé par `capFileDescription`.
// Retourne l'enregistrement stocké en cas de succès, null sinon.
async function storeLibraryFile(spaceId, mime, name, data, cls, source, description, now, rand, dims) {
  const id = generateFileId(rand);
  // normalizeLibraryRecord (helper pur, testé) porte les champs figés du schéma
  // + capFileDescription ; class/data (exclus du schéma normalisé) sont greffés ici.
  const record = Object.assign(
    normalizeLibraryRecord({ id, spaceId, name, mime, size: data.byteLength, createdAt: now, source, description }),
    { class: cls, data });
  if (dims && dims.w && dims.h) { record.w = dims.w; record.h = dims.h; }
  // Écrivain unique de la bibliothèque (writeLibraryRecord, library.js) : cache,
  // persistance demandée et rafraîchissement du panneau y vivent, pour les
  // trois voies d'ajout (upload direct, promotion utilisateur, `files__promote`)
  // comme pour les écritures du modèle.
  const out = await writeLibraryRecord(record);
  return out.ok ? out.record : null;
}

// Renommage d'un fichier de bibliothèque (geste utilisateur, une carte à la
// fois). Seul le champ `name` bouge : la description reste celle calculée sur
// le CONTENU, qui n'a pas changé (décision Julien 2026-09-20 — le bouton
// « Régénérer la description » reste la voie explicite pour la refaire).
//
// Relit le record le plus frais de l'onglet (freshLibraryRecord : le cache, que
// toute écriture de l'onglet pose avant d'attendre, sinon IDB) plutôt que
// d'écrire un record reconstruit depuis la liste affichée : une description ou
// une édition du modèle peut avoir abouti entre le rendu de la carte et la
// validation du nom. Écrire l'instantané l'écraserait — même discipline que la
// relecture post-await du piège 24.
//
// `putResource` porte déjà le cache session ET le broadcast post-commit avec
// `spaceId` : les autres onglets qui regardent la même bibliothèque se
// rafraîchissent par ce chemin, sans type de message supplémentaire.
// Rend le nom effectivement écrit (normalisé), ou null si rien n'a été fait.
async function renameLibraryFile(id, rawName) {
  let name = null;
  const out = await updateLibraryRecordFields(id, base => {
    name = normalizeLibraryName(rawName, base.name);
    return name === base.name ? null : { name };   // no-op : pas d'écriture, pas de broadcast
  });
  return out ? name : null;
}

// Stocke un bloc individuel dans IDB + session cache ; pousse l'ack resource_stored.
// Retourne l'id généré en cas de succès, null sinon.
//
// `opts.noAck` : ne PAS pousser l'ack. Pour un appelant hors tour d'outils
// (l'évacuation, geste utilisateur), où personne ne draine la file et où l'ack
// atterrirait dans la bulle du tour suivant. Remplace un relevé/troncature de
// `_pendingToolAcks` qui coupait une file GLOBALE partagée avec une génération
// en vol sur une autre conversation (revue du 2026-09-22) : ne pas écrire vaut
// mieux que défaire ce qu'on a écrit dans une structure commune.
async function _storeBlock(mime, name, data, cls, conversationId, now, rand, originUrl, opts) {
  const id = generateResourceId(rand);
  const record = {
    id, conversationId: conversationId || null,
    class: cls, mime: String(mime || 'application/octet-stream'),
    name: String(name || 'resource'), size: data.byteLength,
    createdAt: now, data,
    // originUrl : URL d'origine d'une ressource web (lot K), null sinon
    // (attachments, autres blobs). Traçabilité, jamais dans le contexte modèle.
    originUrl: originUrl || null,
  };
  try {
    await putResource(record);
    _cacheRecord(record);
    requestPersistence();
    // `opts.sink` : la file du tour, TENUE par l'appelant — l'ack part après un
    // await, quand aucune file n'est plus désignée (toolSink, tools.js, AZ-0a).
    if (!(opts && opts.noAck)) {
      ((opts && opts.sink) || toolSink()).acks.push({ kind: 'resource_stored', id, resourceName: record.name, mime: record.mime, size: record.size });
    }
    return id;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] _storeBlock:', e && e.message);
    return null;
  }
}

// ── Microcompaction des tool results (lot AE, étape 2) ───────────────────────
// Évacue les résultats d'outils volumineux d'un thread : chaque `result` au-delà
// de TOOL_RESULT_EVACUATION_MIN_CHARS est stocké en ressource `inline` et
// remplacé, DANS L'ACK PERSISTÉ, par son handle statique.
//
// C'est le même geste que `resource__from_result` (piège 26), à trois
// différences près : la décision vient de l'utilisateur et non du modèle, elle
// porte sur N acks et non un seul, et la cible n'est pas adressée par un
// `call:…` — donc pas de `findAckByCallId`, pas d'exposition de la dérive
// positionnelle des ids `solo:N` (cf. docs/compaction.md).
//
// Les trois gardes de son aîné sont reprises :
//   - JAMAIS `_makeResourceRef` — un `[resource_ref:…]` vers un record 'inline'
//     ré-inlinerait tout le contenu au tour suivant, soit exactement l'inverse
//     du but (piège 26c, souvenir `resource-ref-reinlines`). Toujours
//     `formatInlineHandleForModel`, descripteur STATIQUE jamais expansé ;
//   - réentrance — la cible est gelée AVANT l'await, puis re-cherchée par
//     IDENTITÉ D'OBJET après. Un index serait faux dès qu'une mutation
//     concurrente décale le tableau ; ici, N awaits se succèdent, donc la
//     fenêtre est N fois plus large que chez `resource__from_result` ;
//   - idempotence — `isInlineHandleResult` reconnaît un résultat déjà évacué,
//     par ce geste OU par `resource__from_result`. Recompacter est sans effet.
//
// Vivre ici plutôt que dans tools.js : c'est une écriture de ressource, et
// tools.js s'interdit de toucher à l'UI (contrainte QuickJS). Le pur qui décide
// (`ackNeedsEvacuation`) est dans utils.js, testé à part.
//
// Rend le compte de ce qui a été évacué. N'écrit RIEN en base : la persistance
// appartient à l'appelant, qui sait dans quelle conversation il écrit (piège 28)
// et doit émettre son `syncPost` post-commit (piège 24).
async function microcompactToolResults(thread, conversationId, now, rand) {
  const list = Array.isArray(thread) ? thread : [];
  const theNow = (typeof now === 'function') ? now : Date.now;
  const theRand = (typeof rand === 'function') ? rand : Math.random;
  // Gel de la population AVANT tout await : on capture les RÉFÉRENCES d'ack,
  // jamais leurs index. Population définie par `evacuationTargets` (utils.js),
  // la même que lit l'affordance du drawer — et bornée à ce qui suit la
  // dernière frontière de compaction, seule partie émise.
  const targets = evacuationTargets(list, TOOL_RESULT_EVACUATION_MIN_CHARS, isInlineHandleResult);
  let evacuated = 0;
  for (const ack of targets) {
    // Re-vérification APRÈS les awaits des tours précédents : la cible a pu
    // être évacuée entre-temps (geste concurrent), ou son résultat réécrit.
    if (!ackNeedsEvacuation(ack, TOOL_RESULT_EVACUATION_MIN_CHARS, isInlineHandleResult)) continue;
    // La note MIAOU de queue est détachée ici : le CORPS part dans la ressource
    // (ce que l'outil a répondu), la NOTE est recollée derrière le handle (elle
    // s'adresse au modèle et conditionne son comportement).
    const split = splitToolResultNoteRaw(ack.result);
    const name = evacuatedResourceName(ack);
    const id = await _storeBlock('text/plain', name, utf8Encode(split.text), 'inline',
                                 conversationId || null, theNow(), theRand,
                                 null, { noAck: true });
    // `noAck` : `_storeBlock` pousse sinon un ack `resource_stored`, juste
    // pendant un tour d'outils et faux ici — aucun tour ne tourne, personne ne
    // draine, et l'ack atterrirait dans la bulle du tour SUIVANT, comme un
    // appel d'outil que le modèle n'a pas fait. On ne l'écrit pas, plutôt que
    // de le retirer après coup d'une file globale (cf. `_storeBlock`).
    if (!id) continue;
    // La cible est toujours dans le thread ? Recherche par identité d'objet :
    // sa POSITION a pu bouger (insertion concurrente), son identité non.
    // Absente → la ressource reste valide, on ne réécrit rien (dégradation
    // propre, même posture que resource__from_result).
    if (list.indexOf(ack) < 0) continue;
    ack.result = formatEvacuatedToolResult(
      formatInlineHandleForModel(id, 'text/plain', getCachedRecord(id)), split.note);
    evacuated++;
  }
  return evacuated;
}

// Nom de la ressource créée en évacuant un résultat d'outil. Affiché à
// l'utilisateur dans l'inspecteur : il doit dire ce que le contenu EST, et le
// nom de l'outil est la seule chose qu'on sache à coup sûr (la description
// modèle de `resource__from_result` n'existe pas ici — personne ne l'a lue).
// Pure, testable.
function evacuatedResourceName(ack) {
  const raw = ack && ack.name != null ? String(ack.name) : '';
  const base = raw.replace(/^miaou__/, '').replace(/[^A-Za-z0-9_.-]+/g, '-') || 'resultat';
  return base + '.txt';
}

// ── Écriture incrémentale d'une ressource (lot Y) ────────────────────────────

// Seule une ressource de SESSION (record de _storeBlock : id res_…, hors
// kind:'library') se prolonge. Jugée sur l'ID du record, pas sur `attId` :
// recall_attachment en pose un sur un record res_… qu'il rappelle, sans en
// faire une pièce jointe. Une pièce jointe est figée à l'attache ; un
// fichier de bibliothèque est un dépôt de l'utilisateur, partagé par tout le
// Space. La garde porte sur le RECORD, pas sur le handle : un agent reçoit les
// fichiers que son parent lui délègue sous un alias res_… (agentDelegatedAlias,
// agents.js), quelle que soit leur nature — une garde de famille de handle
// (classifyHandleRef) laisse donc passer une pièce jointe ou un fichier de
// bibliothèque délégués. Le message nomme le fichier : l'agent n'en voit que
// l'alias, et le nom est ce qu'il sait relier à ce qu'on lui a confié.
// Rend '' si appendable, sinon le motif du refus. Pur.
// `verb` : 'append' (textes du lot Y, inchangés octet pour octet) ou 'edit'.
function writeRefusalFor(record, verb) {
  if (!record) return 'Ressource introuvable.';
  const edit = verb === 'edit';
  const name = '« ' + String(record.name || 'fichier') + ' »';
  const fix = edit ? '' : ' Pour écrire un résultat, crée une ressource avec miaou__resource__create et écris-y.';
  const id = String(record.id || '');
  if (/^att_/.test(id)) {
    return name + ' est une pièce jointe : elle est en lecture seule et ne peut pas être ' + (edit ? 'modifiée.' : 'prolongée.') + fix;
  }
  if (record.kind === 'library') {
    return name + ' est un fichier de la bibliothèque de l\'Espace : il est en lecture seule et ne peut pas être ' + (edit ? 'modifié.' : 'prolongé.') + fix;
  }
  if (!/^res_/.test(id)) {
    return name + ' n\'est pas une ressource de session : il ne peut pas être ' + (edit ? 'modifié.' : 'prolongé.') + fix;
  }
  return '';
}
function appendRefusalFor(record) { return writeRefusalFor(record, 'append'); }

// NOYAU PUR de l'append (lot Y), extrait exprès du wrapper IDB pour rester
// testable en QuickJS (mémoire project_extract_pure_helper_over_idb_stub) :
// c'est ici que vivent le décodage/concaténation/réencodage ET la garde de
// taille, pas dans la partie impure.
//
// Le store `resources` n'offre AUCUN append en place : putResource fait un `put`
// intégral et `record.data` est un ArrayBuffer entier (AUDIT-Y §1). La seule
// voie est read-concat-rewrite — O(taille totale) par appel, assumé : le gain
// visé est le contexte modèle (ne pas repayer le déjà-écrit en tokens), pas le
// coût de stockage local.
//
// Garde de taille : MAX_INLINE_BYTES (utils.js) est le plafond du blob
// adressable par js__eval. Sans elle, un append répété fabriquerait une
// ressource que l'outil aval refuserait de lire — exactement la contradiction
// « garde d'entrée vs capacité aval » déjà payée (mémoire éponyme). Le refus est
// EXPLICITE (message), jamais une troncature silencieuse.
//
// Garde de NATURE (appendRefusalFor, ci-dessus) : portée par le record, ici,
// au point d'écriture commun à resource__append et à js__eval/output_handle.
//
// Retourne { ok: true, record } (NOUVEL objet record, l'original n'est pas muté)
// ou { ok: false, message } — le site appelant traduit en toolFail.
// `cap` est injectable (défaut MAX_INLINE_BYTES) pour que le refus de plafond
// soit testable sans allouer 64 Mo dans QuickJS ; aucun appelant de production
// ne le passe.
function appendTextToRecord(record, extraText, cap) {
  if (!record || !record.data) return { ok: false, message: 'Ressource introuvable.' };
  const refusal = appendRefusalFor(record);
  if (refusal) return { ok: false, message: refusal };
  const extra = String(extraText == null ? '' : extraText);
  if (!extra) return { ok: false, message: 'Contenu vide, rien à ajouter.' };
  const limit = cap != null ? cap : MAX_INLINE_BYTES;
  // Le plafond est vérifié AVANT de matérialiser les octets : sur une ressource
  // déjà proche de la limite, encoder puis refuser ferait passer par un
  // ArrayBuffer inutile (le contrôle porte sur des tailles, pas sur le contenu).
  const currentBytes = record.data.byteLength != null ? record.data.byteLength : 0;
  if (currentBytes + utf8ByteLength(extra) > limit) {
    return { ok: false, message: 'Ressource trop volumineuse après ajout : ' +
      humanSize(currentBytes + utf8ByteLength(extra)) + ', au-delà de la limite de ' +
      humanSize(limit) + '. Range la suite dans une autre ressource.' };
  }
  const merged = utf8Decode(record.data) + extra;
  const data = utf8Encode(merged);
  // Empreinte calculée ici (et mémorisée sur le tampon) : le résultat la rend au
  // modèle (F3 d'AZ-1), et _appendBlock met le cache à jour AVANT l'écriture.
  const next = Object.assign({}, record, { data, size: data.byteLength, sha256: bytesSha256(data) });
  return { ok: true, record: next, appendedLen: extra.length };
}

// Wrapper IMPUR de appendTextToRecord : lit le cache session (même source de
// vérité que resolveHandleRecord — un record hors-scope y est absent, donc
// « introuvable », pas d'oracle, piège 18), délègue la transformation au noyau
// pur, réécrit, recache, pousse l'ack `resource_appended`.
//
// `partial` (lot Y) : l'écriture elle-même a RÉUSSI — _appendBlock est atomique,
// il écrit tout le buffer ou rien — mais le CALCUL qui l'a produite s'est
// interrompu (throw guest, timeout, OOM). La ressource est donc cohérente et
// incomplète au regard de l'intention. On le porte sur l'ack en `ok: false`,
// convention déjà en place pour les échecs métier non-`isError` (js_eval,
// docs_extract, docs_pack) : ackIsError le rend rouge, sans mécanisme neuf.
// SEUL l'appelant sait si le calcul a abouti — d'où le paramètre plutôt qu'une
// déduction locale ; et il ne vaut QUE pour `reason: 'error'` : un refus de cap
// (`reason: 'cap'`) laisse l'écriture complète, le calcul étant allé au bout.
// Retourne { ok: true, record } ou { ok: false, message }.
async function _appendBlock(id, extraText, partial, sink) {
  const current = getCachedRecord(id);
  if (!current) return { ok: false, message: 'Ressource introuvable : ' + id + '.' };
  const out = appendTextToRecord(current, extraText);
  if (!out.ok) return out;
  // Cache mis à jour AVANT l'await (F7 d'AZ-1, défaut reproduit le 2026-12-20) :
  // un second append du même onglet arrivé pendant l'écriture IDB lisait la même
  // version et écrasait le premier, sans erreur. Il lit désormais la version déjà
  // prolongée. Un échec d'écriture remet le cache à l'état d'avant.
  _cacheRecord(out.record);
  try {
    await putResource(out.record);
    requestPersistence();
    // `sink` : la file du tour, tenue par l'appelant (après un await, AZ-0a).
    const ack = { kind: 'resource_appended', id, resourceName: out.record.name,
      mime: out.record.mime, size: out.record.size, appendedLen: out.appendedLen };
    // `ok` posé UNIQUEMENT dans le cas partiel : copyAckFields ne recopie que les
    // champs non-null, et `ok: true` sur tous les autres acks n'apporterait rien
    // (ackIsError teste `ok === false`, jamais l'absence).
    if (partial) ack.ok = false;
    (sink || toolSink()).acks.push(ack);
    return { ok: true, record: out.record, appendedLen: out.appendedLen };
  } catch (e) {
    if (getCachedRecord(id) === out.record) _cacheRecord(current);
    if (typeof console !== 'undefined') console.warn('[miaou] _appendBlock:', e && e.message);
    return { ok: false, message: 'Échec d\'écriture de la ressource.' };
  }
}

// ── Édition par passages d'une ressource (lot AZ-1) ──────────────────────────

// Le record est-il un texte qu'on édite ? Même critère que la lecture
// (recordTextPayload), sans son plafond : `recallTextMaxBytes` borne ce qui est
// RENDU au modèle, pas ce qu'on peut éditer (un gros texte s'édite après
// lecture par js__eval). Pure.
function recordIsEditableText(record) {
  if (!record || !record.data) return false;
  if (record.class === 'inline') return true;
  if (record.mime && String(record.mime).toLowerCase().indexOf('image/') === 0) return false;
  return bytesLookLikeText(record.data);
}

// Empreinte attendue telle que le modèle la passe : préfixe `sha256:` et casse
// tolérés, espaces autour retirés. Pure.
const EXPECTED_SHA_MALFORMED = 'expected_sha256 incomplet ou mal formé : 64 caractères hexadécimaux attendus. ' +
  'Recopie l\'empreinte entière, telle que l\'en-tête de la lecture la donne.';
function normalizeExpectedSha(value) {
  let v = String(value == null ? '' : value).trim().toLowerCase();
  if (v.indexOf('sha256:') === 0) v = v.slice(7).trim();
  return v;
}

// NOYAU de l'édition d'un record (pur au sens du cache d'empreintes). Rend
// { ok: true, record: next, count, sha, spans } ou { ok: false, message } ; ne
// mute pas `record`. `opts.copy` : l'appelant copie le record (pièce jointe,
// skill) au lieu de l'écrire, la garde de nature ne s'applique pas. `cap`
// injectable comme pour l'append (aucun appelant de production ne le passe).
function editTextRecord(record, edits, expectedSha, cap, opts) {
  if (!record || !record.data) return { ok: false, message: 'Ressource introuvable.' };
  // `opts.library` : files__edit (AZ-2), qui juge le mode avant ; seule la
  // nature « fichier de bibliothèque » est alors levée.
  if (!(opts && opts.copy) && !(opts && opts.library && record.kind === 'library')) {
    const refusal = writeRefusalFor(record, 'edit');
    if (refusal) return { ok: false, message: refusal };
  }
  const name = '« ' + String(record.name || 'fichier') + ' »';
  const expected = normalizeExpectedSha(expectedSha);
  if (!expected) {
    return { ok: false, message: 'expected_sha256 requis : l\'empreinte que donne l\'en-tête de la lecture de ' + name + '.' };
  }
  // Forme fausse (mesuré le 2026-12-20 : glm en recopiait 29 caractères sur 64) :
  // la dire, plutôt que « a changé depuis la lecture », qui est faux et renvoie
  // relire un texte qui n'a pas bougé.
  if (!/^[0-9a-f]{64}$/.test(expected)) return { ok: false, message: EXPECTED_SHA_MALFORMED };
  // Mismatch : l'empreinte actuelle n'est PAS citée (relecture S2-10 de `local` :
  // le modèle la recopiait sans relire).
  if (expected !== recordSha256(record)) {
    return { ok: false, message: name + ' a changé depuis la lecture : relis-le avant de le modifier.' };
  }
  if (!recordIsEditableText(record)) {
    return { ok: false, message: name + ' n\'est pas un fichier texte : il ne se modifie pas par passages.' };
  }
  let text = utf8Decode(record.data);
  // BOM : utf8Decode le garde en tête du texte ; un `old` qui vise le début du
  // fichier ne le contient pas. Retiré pour l'édition, remis après.
  const bom = text.charCodeAt(0) === 0xFEFF;
  if (bom) text = text.slice(1);
  const applied = applyTextEdits(text, edits, record.name);
  if (!applied.ok) return applied;
  const data = utf8Encode((bom ? '\uFEFF' : '') + applied.text);
  const limit = cap != null ? cap : MAX_INLINE_BYTES;
  if (data.byteLength > limit) {
    return { ok: false, message: 'Ressource trop volumineuse après modification : ' + humanSize(data.byteLength) +
      ', au-delà de la limite de ' + humanSize(limit) + '.' };
  }
  const sha = bytesSha256(data);
  const next = Object.assign({}, record, { data, size: data.byteLength, sha256: sha });
  return { ok: true, record: next, count: applied.count, sha, spans: applied.spans };
}

// Wrapper IMPUR : lit le cache session, applique le noyau SANS await entre la
// lecture et la mise à jour du cache, puis écrit (F7 d'AZ-1). Une seconde
// édition du même onglet qui arrive pendant l'écriture IDB lit déjà la nouvelle
// empreinte et se fait refuser au lieu d'écraser. Un échec d'écriture remet le
// cache. L'ack `resource_edited` part dans `sink` (file du tour, AZ-0a).
// Adressé par l'id de RECORD, comme _appendBlock. Rend le résultat du noyau.
async function _editBlock(id, edits, expectedSha, sink) {
  const current = getCachedRecord(id);
  if (!current) return { ok: false, message: 'Ressource introuvable : ' + id + '.' };
  const out = editTextRecord(current, edits, expectedSha);
  if (!out.ok) return out;
  _cacheRecord(out.record);
  try {
    await putResource(out.record);
    requestPersistence();
  } catch (e) {
    if (getCachedRecord(id) === out.record) _cacheRecord(current);
    if (typeof console !== 'undefined') console.warn('[miaou] _editBlock:', e && e.message);
    return { ok: false, message: 'Échec d\'écriture de la ressource.' };
  }
  (sink || toolSink()).acks.push({ kind: 'resource_edited', id, resourceName: out.record.name,
    mime: out.record.mime, size: out.record.size, editsCount: out.count });
  return out;
}

// Nombre de lignes d'un texte, pour situer (en-tête des lectures) : nombre de
// `\n`, plus un si le texte ne finit pas par `\n` et n'est pas vide. Pure.
function textLineCount(text) {
  const t = String(text == null ? '' : text);
  if (!t) return 0;
  const n = (t.match(/\n/g) || []).length;
  return t[t.length - 1] === '\n' ? n : n + 1;
}

// En-tête d'une lecture texte (AZ-g) :
//   file-1a2b · notes.md · 2.4 Ko · 57 lignes · sha256 <64 hex>
// `ref` est le handle TEL QUE PASSÉ par le modèle (alias d'agent compris) : c'est
// celui qu'il repassera à l'outil d'édition. `size` : octets stockés. Pure.
function textReadHeader(ref, name, size, text, sha) {
  const lines = textLineCount(text);
  return String(ref) + ' · ' + String(name || 'fichier') + ' · ' + humanSize(size) + ' · ' +
    lines + (lines > 1 ? ' lignes' : ' ligne') + ' · sha256 ' + sha;
}

// En-tête d'une lecture d'image ou de binaire (lot AZ-2) : handle, nom, taille,
// empreinte — sans compte de lignes. Sans lui, miaou__files__write ne pouvait
// pas remplacer un binaire : son empreinte attendue n'était donnée nulle part.
function binaryReadHeader(ref, record) {
  const size = record.data && record.data.byteLength != null ? record.data.byteLength : (record.size || 0);
  return String(ref) + ' · ' + String(record.name || 'fichier') + ' · ' + humanSize(size) + ' · sha256 ' + recordSha256(record);
}

// En-tête d'un record lu (texte décodé déjà en main, ou null pour un texte trop
// volumineux : on décode quand même pour compter, le coût est celui du hash).
function recordReadHeader(ref, record, text) {
  const t = text != null ? text : utf8Decode(record.data);
  const size = record.data && record.data.byteLength != null ? record.data.byteLength : (record.size || 0);
  return textReadHeader(ref, record.name, size, t, recordSha256(record));
}

// PRESENTED_NOTE / NOT_PRESENTED_NOTE vivent dans utils.js (premier fichier du
// build, donc visibles ici) : l'inspecteur d'appel d'outil doit les RECONNAÎTRE
// pour les détacher du résultat affiché (splitToolResultNote, lot Z-2), et un
// littéral recopié des deux côtés dériverait au premier reformulage — le
// reconnaisseur cesserait alors de reconnaître en silence.

// Compose le texte modèle d'un part store_inline. Helper PUR (extrait exprès de
// internResourcesFromResult, async + IDB donc hors QuickJS) : l'invariant à tenir
// — le texte part TOUJOURS avec sa note de non-présentation — devient testable
// sans stub IDB.
function formatInlineTextForModel(text) {
  return String(text == null ? '' : text) + NOT_PRESENTED_NOTE;
}

// Intercepte un résultat d'outil MCP brut :
// - resource text/JSON → stocke en IDB (class 'inline', accès resource__present)
//   et passe le texte brut au modèle, SANS ref ni ID, suivi de NOT_PRESENTED_NOTE
//   (le contenu n'est affiché nulle part : le modèle est le seul à le voir).
// - binaires (image, audio, blob) → stocke en IDB, remplace par une ref + note
//   "présentée" pour que le modèle sache que la ressource est déjà affichée.
// Les blocs non-text des binaires restent dans _pendingToolBlocks pour le rendu visuel
// immédiat ; les blocs inline en sont retirés (retainPendingToolBlocks).
// `sink` : la file du tour de la boucle appelante (AZ-0a) — acks resource_stored
// et blocs filtrés y portent, jamais sur la file d'une autre génération.
// Appelé depuis api.js après await callTool, avant flattenToolResult.
async function internResourcesFromResult(result, conversationId, now, rand, sink) {
  if (!result || !Array.isArray(result.content)) return;
  const theNow = (typeof now === 'function') ? now() : (now || Date.now());
  const theRand = (typeof rand === 'function') ? rand : Math.random;

  const newContent = [];

  // Partitionnement (helper pur, testé) — même branchement image/audio/resource
  // qu'ici, mais sans effet de bord ; on ne fait qu'exécuter le stockage.
  for (const part of extractResultParts(result)) {
    if (part.action === 'store_binary') {
      const id = await _storeBlock(part.mime, part.name,
        base64ToArrayBuffer(part.fromBase64), 'binary', conversationId, theNow, theRand,
        part.originUrl, { sink });
      if (id) {
        newContent.push({ type: 'text', text: _makeResourceRef(id) + PRESENTED_NOTE });
      } else {
        newContent.push(part.block);
      }
    } else if (part.action === 'store_inline_from_bytes') {
      // Bloc blob à mime textuel (docs__extract, lot M) : stockage classe 'inline'
      // (adressable par js__eval), mais TAIL DE store_binary — handle seul,
      // JAMAIS le texte dans newContent. C'est tout l'enjeu : sûreté-contexte de
      // store_binary (rien du contenu au modèle) + classe de stockage 'inline'.
      // Les octets viennent de fromBase64 (canal binaire), pas de utf8Encode(text)
      // — aucun texte n'a transité par le part.
      // Retirer le bloc de la queue de rendu : un resource blob textuel non-image tomberait
      // sinon dans renderBinaryBlock (bouton de téléchargement), affichage non voulu
      // pour un handle js__eval — même posture que store_inline sur son bloc text.
      if (typeof retainPendingToolBlocks === 'function') {
        retainPendingToolBlocks(b =>
          !(b.type === 'resource' && b.resource != null &&
            b.resource.blob != null && _isTextualMime(b.resource.mimeType)), sink);
      }
      const id = await _storeBlock(part.mime, part.name,
        base64ToArrayBuffer(part.fromBase64), 'inline', conversationId, theNow, theRand,
        null, { sink });
      if (id) {
        // PAS de _makeResourceRef ici (contrairement à store_binary ; store_inline
        // n'en pose pas non plus — il pousse le texte en clair) :
        // ce handle inline est destiné à js__eval SEUL, jamais à une ré-injection
        // inline. formatInlineHandleForModel émet un descripteur statique compact
        // (byte-stable, KV-safe, jamais expansé) portant l'id res_… à passer à
        // js__eval, sans jamais transporter le texte — cf. le commentaire du helper
        // pour le détail du bug qu'il ferme (ré-inline via [resource_ref:], lot M).
        newContent.push({ type: 'text',
          text: formatInlineHandleForModel(id, part.mime, getCachedRecord(id)) });
      } else {
        newContent.push(part.block);
      }
    } else if (part.action === 'store_inline') {
      // Texte/JSON : retire le bloc de la queue de rendu — pas d'affichage automatique
      // côté UI (vrai quel que soit le réglage).
      if (typeof retainPendingToolBlocks === 'function') {
        retainPendingToolBlocks(b =>
          !(b.type === 'resource' && b.resource != null &&
            b.resource.text != null && b.resource.blob == null), sink);
      }
      // Le modèle reçoit le texte brut, sans ressource ni ID — suivi de la note
      // de non-présentation (le contenu n'est affiché nulle part côté UI).
      newContent.push({ type: 'text', text: formatInlineTextForModel(part.text) });
    } else {
      // passthrough : {type:'text'}, {type:'resource_link'}, bloc null, inconnu
      newContent.push(part.block);
    }
  }

  result.content = newContent;
}

// Peuple le session cache depuis IDB pour une conversation donnée.
// Fire-and-forget : appelé dans openConversation, sans await.
async function loadConversationResources(convId) {
  try {
    const records = await getResourcesByConversation(convId);
    for (const rec of records) _cacheStoredRecord(rec);
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] loadConversationResources:', e && e.message);
  }
}

// Construit un bloc non-text (format _pendingToolBlocks) depuis un enregistrement en
// session cache. Réutilise les chemins de rendu existants (renderToolBlock).
// Retourne null si le type n'est pas présentable.
function makeResourcePresentBlock(record) {
  if (!record || !record.data) return null;
  if (record.mime && record.mime.startsWith('image/')) {
    return { type: 'image', data: arrayBufferToBase64(record.data), mimeType: record.mime };
  }
  if (record.class === 'inline') {
    // `uri` porte le nom du record — même champ que la branche binaire ci-dessous,
    // pour que le rendu (renderResourceText) puisse nommer le téléchargement
    // d'après la ressource plutôt que de retomber sur « miaou-snippet.txt ».
    return { type: 'resource', resource: {
      text: utf8Decode(record.data), mimeType: record.mime, uri: record.name,
    }};
  }
  // binary non-image → téléchargement. `size` est la taille RÉELLE du record,
  // transportée jusqu'au rendu pour que l'encart « Pièce jointe » l'annonce sans
  // la redériver de la charge base64 : quand l'information existe, on la lit
  // plutôt que de la recalculer. Le champ reste FACULTATIF côté rendu — les
  // blocs d'un outil MCP distant arrivent par `_pendingToolBlocks`, sans record
  // IDB derrière eux, et n'ont donc que leur charge pour être mesurés.
  return { type: 'resource', resource: {
    blob: arrayBufferToBase64(record.data), mimeType: record.mime, uri: record.name,
    size: record.size,
  }};
}
