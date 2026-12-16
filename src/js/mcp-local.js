// ── Fichiers de l'ordinateur : mode de la conversation (serveur `local`) ─────
// Un proxy de miaou-mcp-servers qui fait tourner un serveur `local` publie
// l'extension `miaou/local` (ère 2026-07-28 seulement). Ce serveur lit et écrit
// des fichiers et des dépôts git dans des dossiers choisis (« racines »), sous
// le MODE de la conversation, que MIAOU lui envoie dans le `_meta` de chaque
// `tools/call` (`_meta["miaou/local"] = { mode, conversation, grants }`) :
//
//   read-only     Lecture seule      rien n'est écrit
//   ask           Demander (défaut)  chaque écriture passe par une question
//   accept-edits  Fichiers libres    fichiers sans question, git sur question
//   sandboxed     Bac à sable        fichiers et git local sans question
//   unrestricted  Tout accepter      tout sans question, hooks compris
//
// Le serveur applique le plus restrictif du mode, du plafond de chaque racine
// touchée et de sa config (`dangerous_modes`). Push et clone restent une
// question dans tout mode. Les ACCORDS « toujours dans cette conversation »
// (une opération git locale, ou une commande EXACTE dans un dossier) sont
// gardés ici et renvoyés à chaque appel.
//
// Commandes (outil `bash`) : confinées par le système (Seatbelt, Landlock),
// réseau coupé sauf si la conversation l'ouvre (interrupteur « Internet et
// réseau local », `network: "open"` dans le `_meta`) ; « Tout accepter »
// l'ouvre de lui-même. Le serveur l'ignore en « Lecture seule » et sous
// `dangerous_modes: false`.
//
// Le mode est lu À CHAQUE APPEL, jamais figé au départ d'une génération : «
// Revenir à Demander » doit freiner tout de suite un modèle lancé. Un agent
// suit le mode et les accords de sa conversation racine (il ne peut pas être
// interrogé, cf. mcp-elicit.js). Contrat : miaou-mcp-servers,
// docs/miaou-contract.md, « Serveurs `local` ».

const MCP_LOCAL_EXTENSION_ID = 'miaou/local';
const MCP_LOCAL_STATUS_METHOD = 'miaou/local/status';
const MCP_LOCAL_PAIR_METHOD = 'miaou/local/pair';
const MCP_LOCAL_PAIRING_REQUIRED = 'LOCAL_PAIRING_REQUIRED';
const MCP_LOCAL_PAIRING_CODE_REFUSED = 'LOCAL_PAIRING_CODE_REFUSED';
const MCP_LOCAL_META_KEY = 'miaou/local';

// Modes, du plus restrictif au plus permissif : l'ordre EST le rang.
// `shellDesc` : la description quand un serveur actif lance des commandes.
const LOCAL_MODES = [
  { id: 'read-only', name: 'Lecture seule', desc: 'Le modèle lit, n’écrit rien.',
    shellDesc: 'Le modèle lit, n’écrit rien ; ses commandes n’écrivent nulle part.' },
  { id: 'ask', name: 'Demander', desc: 'Chaque écriture, fichier ou git, passe par une question.',
    shellDesc: 'Chaque écriture et chaque commande passent par une question.' },
  { id: 'accept-edits', name: 'Fichiers libres', desc: 'Fichiers écrits sans demander ; git sur question.',
    shellDesc: 'Fichiers écrits sans demander ; git et commandes sur question.' },
  { id: 'sandboxed', name: 'Bac à sable', desc: 'Fichiers et git local sans demander, un instantané avant chaque geste git.',
    shellDesc: 'Fichiers, git local et commandes sans demander ; commandes confinées aux racines, un instantané avant chaque geste.' },
  { id: 'unrestricted', name: 'Tout accepter', desc: 'Tout sans demander, hooks de commit compris.',
    shellDesc: 'Tout sans demander, hooks et commandes compris, réseau ouvert.', danger: true },
];
const LOCAL_DEFAULT_MODE = 'ask';

// Opérations git locales qu'un accord « toujours » peut libérer. Jamais push
// ni clone : le serveur les ignorerait, et l'interface ne doit pas les promettre.
const LOCAL_GRANT_LABELS = {
  git_init: 'Créer un dépôt (git init)',
  git_add: 'Indexer (git add)',
  git_commit: 'Commit (git commit)',
  git_switch: 'Changer de branche (git switch)',
  git_restore: 'Rétablir des fichiers (git restore)',
};

// ── Purs ──────────────────────────────────────────────────────────────────────

function localModeRank(id) {
  for (let i = 0; i < LOCAL_MODES.length; i++) if (LOCAL_MODES[i].id === id) return i;
  return -1;
}

function localModeSpec(id) {
  const i = localModeRank(id);
  return i >= 0 ? LOCAL_MODES[i] : null;
}

// Valeur enregistrée → mode connu. Une valeur illisible (version future, record
// abîmé) retombe sur le défaut : ce que la conversation n'a pas clairement
// choisi ne doit jamais libérer plus que « Demander ».
function normalizeLocalMode(v) {
  return localModeRank(v) >= 0 ? v : LOCAL_DEFAULT_MODE;
}

// Accord d'une commande : `{ tool: 'bash', command, cwd }`, plus `network:
// 'open'` s'il a été donné réseau ouvert (il vaut alors aussi réseau coupé ;
// donné réseau coupé, il ne libère pas un appel réseau ouvert : le serveur
// repose la question). Commande et dossier tels que la carte les a montrés :
// le serveur les compare au caractère près. Ou par préfixe (E13) : `{ tool:
// 'bash', prefix: [mots], cwd }`, les mots recopiés de `words` de la carte ;
// le serveur les compare mot à mot à une commande SIMPLE, et ignore un
// préfixe trop court (lanceur générique). Jamais `command` ET `prefix`.
function _localCommandGrant(g) {
  if (!g || typeof g !== 'object' || g.tool !== 'bash') return null;
  if (typeof g.cwd !== 'string' || !g.cwd) return null;
  if (g.command !== undefined && g.prefix !== undefined) return null;
  let out;
  if (typeof g.command === 'string' && g.command) out = { tool: 'bash', command: g.command, cwd: g.cwd };
  else if (_localWords(g.prefix)) out = { tool: 'bash', prefix: g.prefix.slice(), cwd: g.cwd };
  else return null;
  if (g.network === 'open') out.network = 'open';
  return out;
}

function _localWords(v) {
  return Array.isArray(v) && v.length > 0 && v.every(w => typeof w === 'string' && w) ? v : null;
}

// Mots affichés : un mot qui porte un blanc ou un guillemet est remis entre
// apostrophes, pour que le préfixe se lise comme la commande qu'il couvre.
// Chaque mot rendu visible (A5) : la ligne « Toujours » et l'aide de la carte
// élargie passent par ici, et un U+202E y renversait la portée lue (seconde
// relecture, n° 2).
function localWordsText(words) {
  const one = w => (typeof localVisible === 'function' ? localVisible(w, true) : w);
  return (words || []).map(w => (/[\s'"\\]/.test(w) ? "'" + w.replace(/'/g, "'\\''") + "'" : w)).map(one).join(' ');
}

// Coupe offerte par une carte de commande (E13) : `{ words, min }`, ou null
// quand le serveur n'en publie pas (commande composée, analyse qui échoue,
// programme à accord exact seulement) ou qu'aucune coupe ne reste avant le
// dernier mot (le dernier mot = la commande exacte). MIAOU ne découpe jamais
// la commande lui-même : les mots sont ceux que le serveur comparera.
function localCardPrefix(card) {
  const c = card && typeof card === 'object' ? card : {};
  const words = _localWords(c.words);
  const min = c.min_prefix;
  if (!words || typeof min !== 'number' || !Number.isInteger(min) || min < 1 || min >= words.length) return null;
  return { words: words.slice(), min: min };
}

// Identité d'un accord (doublons, retrait) : l'opération git, ou la commande
// (ou le préfixe) et son dossier. Un préfixe égal à une commande n'est pas
// le même accord : il couvre d'autres arguments.
function localGrantKey(g) {
  if (typeof g === 'string') return g;
  const c = _localCommandGrant(g);
  if (!c) return '';
  // JSON, pas une concaténation (relecture M2-3) : `cwd="/p\nX"` + `y` et
  // `cwd="/p"` + `X\ny` avaient la même clé, et la fusion qui suit portait le
  // réseau ouvert de l'un sur l'autre.
  return c.prefix ? JSON.stringify(['bash-prefix', c.cwd, c.prefix]) : JSON.stringify(['bash', c.cwd, c.command]);
}

// Liste d'accords → accords connus, sans doublon, dans l'ordre reçu : noms
// d'opérations git, et accords de commande (copiés). Deux accords de la même
// commande au même dossier n'en font qu'un, réseau ouvert s'il l'était dans
// l'un des deux.
function normalizeLocalGrants(list) {
  const out = [];
  const at = {};
  for (const g of Array.isArray(list) ? list : []) {
    const v = typeof g === 'string'
      ? (Object.prototype.hasOwnProperty.call(LOCAL_GRANT_LABELS, g) ? g : null)
      : _localCommandGrant(g);
    if (!v) continue;
    const k = localGrantKey(v);
    if (Object.prototype.hasOwnProperty.call(at, k)) {
      if (typeof v === 'object' && v.network === 'open') out[at[k]].network = 'open';
      continue;
    }
    at[k] = out.length;
    out.push(v);
  }
  return out;
}

// État d'une conversation enregistrée : `localMode` / `localGrants` /
// `localNetwork`, absents tant qu'aucun geste n'y a écrit.
function localStateOfConv(conv) {
  const c = conv && typeof conv === 'object' ? conv : {};
  return { mode: normalizeLocalMode(c.localMode), grants: normalizeLocalGrants(c.localGrants), network: c.localNetwork === true };
}

function localStateIsDefault(state) {
  return !state || (normalizeLocalMode(state.mode) === LOCAL_DEFAULT_MODE
    && !normalizeLocalGrants(state.grants).length && state.network !== true);
}

// Longueur au-delà de laquelle la commande d'un accord est coupée dans la
// pilule (entière au survol).
const LOCAL_GRANT_COMMAND_MAX = 60;

// Libellé d'un accord dans la pilule ; `full` : commande entière (infobulle).
function localGrantLabel(g, full) {
  if (typeof g === 'string') return Object.prototype.hasOwnProperty.call(LOCAL_GRANT_LABELS, g) ? LOCAL_GRANT_LABELS[g] : g;
  const c = _localCommandGrant(g);
  if (!c) return '';
  // Rendu visible (A5) : un accord ne cache rien de ce qu'il libère.
  const text = typeof localVisible === 'function' ? localVisible(c.prefix ? localWordsText(c.prefix) : c.command, true)
    : (c.prefix ? localWordsText(c.prefix) : c.command);
  const cmd = !full && text.length > LOCAL_GRANT_COMMAND_MAX ? text.slice(0, LOCAL_GRANT_COMMAND_MAX - 1) + '…' : text;
  return (c.prefix ? 'Commandes commençant par ' : 'Commande ') + _localQuoted(cmd) + ' dans '
    + (typeof localVisible === 'function' ? localVisible(c.cwd, true) : c.cwd);
}

// Panneau de la pilule : racines et accords pliés au-delà de LOCAL_FOLD_AT
// (les LOCAL_FOLD_AT - 1 premiers montrés, puis « N autres · tout voir »).
// Rend `{ shown, hidden, foldable }` : `foldable` dit s'il y a un lien (« tout
// voir » plié, « replier » déplié). Les montrés sont les premiers de la liste.
const LOCAL_FOLD_AT = 3;

function localFoldList(list, unfolded) {
  const l = Array.isArray(list) ? list : [];
  if (l.length <= LOCAL_FOLD_AT) return { shown: l, hidden: 0, foldable: false };
  if (unfolded) return { shown: l, hidden: 0, foldable: true };
  return { shown: l.slice(0, LOCAL_FOLD_AT - 1), hidden: l.length - (LOCAL_FOLD_AT - 1), foldable: true };
}

// Texte du lien de pliage ; `noun` au singulier (« racine », « accord »).
function localFoldText(fold, noun) {
  if (!fold.hidden) return 'replier';
  return fold.hidden + ' autre' + (fold.hidden > 1 ? 's ' + noun + 's' : ' ' + noun) + ' · tout voir';
}

// Marge entre le panneau et les bords de la fenêtre.
const LOCAL_MENU_MARGIN = 12;

// Position gauche du panneau, relative à l'ancre de la pilule (son parent
// positionné) : centré sur le cadre du compositeur, ramené dans la fenêtre.
function localMenuLeft(wrapLeft, wrapWidth, anchorLeft, width, viewport) {
  let x = wrapLeft + (wrapWidth - width) / 2;
  x = Math.min(x, viewport - LOCAL_MENU_MARGIN - width);
  x = Math.max(x, LOCAL_MENU_MARGIN);
  return Math.round(x - anchorLeft);
}

// Préfixe d'upstream d'un outil d'un agrégateur (`local__write` → `local`), ''
// sans préfixe.
function localUpstreamOf(toolName) {
  const t = String(toolName || '');
  const i = t.indexOf('__');
  return i > 0 ? t.slice(0, i) : '';
}

// Nom d'opération d'un outil d'un agrégateur (`local__git_commit` → `git_commit`).
function localOperationOf(toolName) {
  const t = String(toolName || '');
  const i = t.indexOf('__');
  return i > 0 ? t.slice(i + 2) : t;
}

// `_meta` à poser sur un `tools/call` vers un serveur `local`. `conversation`
// nomme les instantanés côté serveur ; l'id d'une conversation MIAOU est déjà
// de la forme simple que le contrat garde telle quelle.
function localCallMeta(state, convId) {
  const s = state || {};
  const block = {
    mode: normalizeLocalMode(s.mode),
    grants: normalizeLocalGrants(s.grants).map(g => (typeof g === 'string' ? { tool: g } : Object.assign({}, g))),
  };
  if (typeof convId === 'string' && convId) block.conversation = convId;
  // Interrupteur réseau : envoyé tel quel, le serveur l'ignore là où il n'agit
  // pas (« Lecture seule », `dangerous_modes: false`).
  if (s.network === true) block.network = 'open';
  const meta = {};
  meta[MCP_LOCAL_META_KEY] = block;
  return meta;
}

function _localStr(v) { return typeof v === 'string' && v ? v : null; }

function _localGit(g) {
  if (!g || typeof g !== 'object') return null;
  const n = v => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : null);
  return { branch: _localStr(g.branch), dirty: g.dirty === true, ahead: n(g.ahead), behind: n(g.behind) };
}

// `status.sandbox` → `{ available, kind, reportsDenials, reason,
// unrestrictedWide, fallback, labeled }`. Absent ou illisible (proxy d'avant
// les commandes) : indisponible, sans raison. `fallback` (AY-4, F4) : pas de
// bac à sable, mais les commandes tournent quand même, sous approbation et un
// filet (`"integrity-levels"` sous Windows) ; `labeled` : racines que le
// serveur a étiquetées pour ce filet (modification durable de l'arbre).
function _localSandbox(s) {
  const o = s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  return {
    available: o.available === true,
    kind: _localStr(o.kind),
    reportsDenials: o.reports_denials === true,
    reason: _localStr(o.reason),
    unrestrictedWide: o.unrestricted_wide === true,
    fallback: o.available === true ? null : _localStr(o.fallback),
    labeled: (Array.isArray(o.labeled) ? o.labeled : []).filter(p => _localStr(p)),
  };
}

// Commandes SANS bac à sable (AY-4) : le serveur les lance quand même, sous
// son filet (`fallback`). MIAOU applique alors la présentation Windows : pas
// d'interrupteur réseau qui agisse, avertissements sur la carte et les accords.
function localSandboxMissing(sb) {
  return !!(sb && !sb.available && sb.fallback);
}

// Réponse de `miaou/local/status` → `{ servers: { <upstream>: { roots, modes,
// dangerousModes, shell, sandbox } } }`, ou null si sa forme est inattendue.
// Une racine ou un serveur illisible est retiré, pas la réponse entière.
// `maxMode` (plafond effectif, config comprise) est ce qui borne un mode ; un
// plafond inconnu est lu « Lecture seule », le plus prudent. `shell` : la
// famille des commandes est active (`families.shell`). `shellOff` : la famille
// a été demandée puis désactivée, avec sa cause (`shell_off`, absent sinon).
function normalizeLocalStatus(result) {
  const raw = result && result.servers;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const servers = {};
  for (const name of Object.keys(raw)) {
    const s = raw[name];
    if (!name || name.indexOf('__') >= 0 || !s || typeof s !== 'object') continue;
    const roots = (Array.isArray(s.roots) ? s.roots : []).filter(r => r && _localStr(r.path)).map(r => ({
      path: r.path,
      ceiling: localModeRank(r.ceiling) >= 0 ? r.ceiling : 'read-only',
      maxMode: localModeRank(r.max_mode) >= 0 ? r.max_mode : 'read-only',
      git: _localGit(r.git),
    }));
    const modes = (Array.isArray(s.modes) ? s.modes : []).filter(m => localModeRank(m) >= 0);
    const fam = s.families && typeof s.families === 'object' ? s.families : {};
    servers[name] = {
      roots: roots, modes: modes, dangerousModes: s.dangerous_modes === true,
      shell: fam.shell === true, shellOff: _localStr(s.shell_off), sandbox: _localSandbox(s.sandbox),
    };
  }
  return { servers: servers };
}

// Racines de plusieurs serveurs, à plat : `[{ server, upstream, path, ceiling,
// maxMode, git }]`. `entries` : `[{ server, upstream, status }]`, l'ordre reçu.
function localRootsOf(entries) {
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    for (const r of (e && e.status && e.status.roots) || []) {
      out.push(Object.assign({ server: e.server, upstream: e.upstream }, r));
    }
  }
  return out;
}

// Pourquoi un mode n'est pas proposé : 'config' (« Tout accepter » interdit par
// la configuration de chaque serveur), 'ceiling' (au-dessus du plafond de
// toutes les racines), ou null. Sans racine, rien n'est bloqué : il n'y a rien
// à protéger, et rien non plus à afficher (pas de pilule).
function localModeLock(modeId, entries) {
  const roots = localRootsOf(entries);
  if (!roots.length) return null;
  const rank = localModeRank(modeId);
  let best = -1;
  for (const r of roots) best = Math.max(best, localModeRank(r.maxMode));
  if (rank <= best) return null;
  const list = Array.isArray(entries) ? entries : [];
  if (modeId === 'unrestricted' && list.length && list.every(e => e && e.status && !e.status.dangerousModes)) return 'config';
  return 'ceiling';
}

// Mode qu'une racine applique vraiment sous le mode de la conversation : le
// plus restrictif des deux. `bounded` dit que le plafond l'a ramené.
function localRootEffective(modeId, root) {
  const m = normalizeLocalMode(modeId);
  const c = root && localModeRank(root.maxMode) >= 0 ? root.maxMode : 'read-only';
  return localModeRank(c) < localModeRank(m) ? { mode: c, bounded: true } : { mode: m, bounded: false };
}

// État git d'une racine, en une ligne.
function localGitText(git) {
  if (!git) return 'pas un dépôt git';
  const parts = ['git ' + (git.branch || 'HEAD détachée')];
  if (git.dirty) parts.push('modifié');
  if (git.ahead) parts.push(git.ahead + ' à pousser');
  if (git.behind) parts.push(git.behind + ' à tirer');
  return parts.join(' · ');
}

// Libellé de la pilule : nom du mode, puis le nombre d'accords s'il y en a
// (`count` pour la forme courte, où le mot cède à un glyphe).
function localPillText(state) {
  const spec = localModeSpec(normalizeLocalMode(state && state.mode));
  const n = normalizeLocalGrants(state && state.grants).length;
  return { mode: spec.name, grants: n ? n + ' accord' + (n > 1 ? 's' : '') : '', count: n };
}

// Serveurs actifs qui lancent des commandes (famille `shell` active).
function localShellEntries(entries) {
  return (Array.isArray(entries) ? entries : []).filter(e => e && e.status && e.status.shell === true);
}

// Pourquoi l'interrupteur réseau n'agit pas sous ce mode : 'no-sandbox'
// (aucun serveur à commandes n'a de bac à sable : le réseau des commandes y
// est toujours ouvert, AY-4), 'config' (`dangerous_modes: false` sur chaque
// serveur à commandes), 'read-only', 'unrestricted' (il l'ouvre de lui-même),
// ou null.
function localNetworkLock(modeId, entries) {
  const shell = localShellEntries(entries);
  if (shell.length && shell.every(e => localSandboxMissing(e.status.sandbox))) return 'no-sandbox';
  if (shell.length && shell.every(e => !e.status.dangerousModes)) return 'config';
  const m = normalizeLocalMode(modeId);
  if (m === 'read-only') return 'read-only';
  if (m === 'unrestricted') return 'unrestricted';
  return null;
}

// Le réseau des commandes est-il ouvert, tel que le serveur l'appliquera
// (`modes.network_open`) ? Jamais sans serveur à commandes.
function localNetworkEffective(state, entries) {
  if (!localShellEntries(entries).length) return false;
  const lock = localNetworkLock(state && state.mode, entries);
  if (lock === 'unrestricted' || lock === 'no-sandbox') return true;
  if (lock) return false;
  return !!(state && state.network === true);
}

// Réseau ouvert À SIGNALER (globe de la pilule, bandeau) : un choix de la
// conversation qu'on peut défaire. Sans bac à sable, il est ouvert en
// permanence et la section « Commandes » le dit : ni globe ni bandeau, qui
// resteraient affichés sans rien à couper.
function localNetworkFlagged(state, entries) {
  return localNetworkEffective(state, entries) && localNetworkLock(state && state.mode, entries) !== 'no-sandbox';
}

// Description d'un mode dans le menu : `shell` (un serveur actif lance des
// commandes), `fallback` (filet d'un serveur sans bac à sable, null sinon : en « Lecture seule » le serveur
// refuse les commandes, en « Bac à sable » il les fait approuver, AY-4 F2).
function localModeDesc(mode, shell, fallback) {
  const m = localModeSpec(mode);
  if (!m) return '';
  if (!shell) return m.desc;
  const t = fallback ? localNoSandboxTexts(fallback).modeDesc[mode] : '';
  if (t) return t;
  return m.shellDesc;
}

// Textes d'un serveur à commandes SANS bac à sable (`sandbox.fallback`, AY-4 ;
// écart F7). MIAOU ne décrit que le filet qu'il connaît : `integrity-levels`
// (Windows), écriture bornée aux racines, aux dossiers de travail et aux
// dossiers que Windows laisse en intégrité basse, lecture et réseau ouverts. Tout
// autre `fallback`, publié par un proxy plus récent que ce MIAOU (les deux se
// mettent à jour séparément), reçoit des textes qui ne promettent rien — la
// commande a les droits de l'utilisateur, écriture comprise — plutôt que ceux
// de Windows, qui sous-estimeraient le risque. `cardWrite` : ligne
// « Écriture » de la carte hors « Lecture seule » (null = celle d'un bac à
// sable, vraie sous Windows) ; `modeDesc` : descriptions de modes du menu.
// `cardSentence` de Windows : la même que le message texte du serveur.
const LOCAL_NO_SANDBOX_TEXTS = {
  'integrity-levels': {
    cardKind: 'aucun (Windows)',
    cardWrite: null,
    cardSentence: 'Aucun bac à sable : la commande a tes droits en lecture, réseau compris ; elle n’écrit que dans les racines, les dossiers de travail et les dossiers que Windows laisse en intégrité basse.',
    grantWarn: 'Sous Windows, une commande accordée exécute sans question ce que le modèle écrit dans le projet, réseau et identifiants compris.',
    networkLock: 'Toujours ouvert sous Windows : sans bac à sable, le réseau des commandes ne se coupe pas.',
    shellKind: 'Pas de bac à sable (Windows)',
    shellSub: 'Chaque commande est approuvée, sauf en « Tout accepter » et pour un accord « toujours ». Écriture limitée aux racines, aux dossiers de travail et aux dossiers que Windows laisse en intégrité basse ; lecture et réseau ouverts.',
    modeDesc: {
      'read-only': 'Le modèle lit, n’écrit rien ; aucune commande sur ce serveur.',
      sandboxed: 'Fichiers et git local sans demander ; commandes approuvées (pas de bac à sable sur ce serveur).',
      unrestricted: 'Tout sans demander, hooks et commandes compris ; commandes en écriture limitée aux racines, aux dossiers de travail et aux dossiers que Windows laisse en intégrité basse, lecture et réseau ouverts.',
    },
    dangerWide: ' : écriture limitée aux racines, aux dossiers de travail et aux dossiers que Windows laisse en intégrité basse ; lecture et réseau ouverts, sans question',
  },
  unknown: {
    cardKind: 'aucun',
    cardWrite: 'aucune limite connue de MIAOU',
    cardSentence: 'Aucun bac à sable : la commande a tes droits, en lecture comme en écriture, réseau compris.',
    grantWarn: 'Sans bac à sable, une commande accordée exécute sans question ce que le modèle écrit dans le projet, avec tous tes droits, réseau compris.',
    networkLock: 'Toujours ouvert : sans bac à sable, le réseau des commandes ne se coupe pas.',
    shellKind: 'Pas de bac à sable',
    shellSub: 'Filet inconnu de cette version de MIAOU : compter que chaque commande a tes droits, en lecture comme en écriture, réseau compris.',
    modeDesc: {
      'read-only': 'Le modèle lit, n’écrit rien ; commandes sans bac à sable, selon le serveur.',
      sandboxed: 'Fichiers et git local sans demander ; commandes sans bac à sable, selon le serveur.',
      unrestricted: 'Tout sans demander, hooks et commandes compris ; commandes sans bac à sable, avec tous tes droits.',
    },
    dangerWide: ' : sans bac à sable, avec tous tes droits, réseau compris, sans question',
  },
};

function localNoSandboxTexts(fallback) {
  return fallback === 'integrity-levels' ? LOCAL_NO_SANDBOX_TEXTS['integrity-levels'] : LOCAL_NO_SANDBOX_TEXTS.unknown;
}

// Bac à sable des commandes, pour la pilule : celui du premier serveur à
// commandes ; sans aucun, l'indisponibilité d'un serveur dont la famille a été
// DEMANDÉE puis désactivée, avec la cause du serveur (`shellOff` : bac à sable
// absent, ou bash introuvable) ; sinon null, rien à dire. Jamais sur le seul
// `sandbox` : il est publié que la famille soit demandée ou non (un Windows
// sans commandes demandées ne dit rien).
function localSandboxOf(entries) {
  const shell = localShellEntries(entries);
  if (shell.length) return shell[0].status.sandbox || null;
  for (const e of Array.isArray(entries) ? entries : []) {
    const off = e && e.status && e.status.shellOff;
    if (off) return { available: false, kind: null, reportsDenials: false, reason: off, unrestrictedWide: false };
  }
  return null;
}

const LOCAL_SANDBOX_KINDS = { seatbelt: 'macOS (Seatbelt)', landlock: 'Linux (Landlock)' };

function localSandboxKindLabel(kind) {
  return Object.prototype.hasOwnProperty.call(LOCAL_SANDBOX_KINDS, kind) ? LOCAL_SANDBOX_KINDS[kind] : (kind || 'système');
}

// L'appel s'est-il exécuté SANS question sous « Tout accepter » ? Lu dans le
// mode effectif que le serveur rend dans le `_meta` du résultat, jamais dans
// celui que MIAOU a envoyé : un plafond de racine a pu l'abaisser. Une
// question posée (verdict) n'est pas « tout accepté » : l'humain a décidé.
function localRanUnrestricted(meta, approval) {
  if (approval) return false;
  const block = meta && typeof meta === 'object' ? meta[MCP_LOCAL_META_KEY] : null;
  return !!(block && typeof block === 'object' && block.mode === 'unrestricted');
}

// Le serveur déclare-t-il l'extension dans son DiscoverResult ? Seule la
// présence de la clé compte, comme pour les autres extensions du proxy.
function mcpDeclaresLocalExtension(result) {
  const caps = result && result.capabilities;
  const ext = caps && caps.extensions;
  return !!(ext && typeof ext === 'object' && Object.prototype.hasOwnProperty.call(ext, MCP_LOCAL_EXTENSION_ID));
}

// ── État des serveurs (session) ──────────────────────────────────────────────

// carte MCP → { status, last, error, pairing, readAt }. `status` : la DERNIÈRE
// lecture (null si elle a échoué) ; `last` : le dernier statut LISIBLE, gardé
// à travers un échec (A2 : le `_meta` du mode en dépend, un proxy qui
// redémarre ne doit pas faire passer « Lecture seule » à « Demander ») ;
// `pairing` : le proxy exige l'appairage (A1).
let _localStatus = {};
const _localStatusReadSeq = {};

// `status` (et les outils `local`) ne répondent qu'à MIAOU servi par le même
// proxy (garde d'origine : `Origin` de même origine, loopback) : même prédicat que
// les secrets volatils. Ailleurs (`file://`, autre origine), rien n'est
// demandé — un refus serait un 400 au journal du navigateur à chaque
// connexion —, donc ni pilule ni `_meta`.
function localStatusReachable(server) {
  return typeof volatileSecretsAvailabilityFor === 'function' && volatileSecretsAvailabilityFor(server).ok;
}

async function readLocalStatus(server) {
  if (!server) return null;
  if (!localStatusReachable(server)) return null;
  const name = server.name;
  const seq = (_localStatusReadSeq[name] || 0) + 1;
  _localStatusReadSeq[name] = seq;
  let status = null, error = null, pairing = false;
  try {
    status = normalizeLocalStatus(await mcpRpc(server, MCP_LOCAL_STATUS_METHOD, {}));
    if (!status) error = 'réponse illisible';
  } catch (e) {
    error = (e && e.message) || 'injoignable';
    pairing = !!(e && e.data && e.data.code === MCP_LOCAL_PAIRING_REQUIRED);
  }
  if (_localStatusReadSeq[name] !== seq) return status;   // une lecture plus récente a eu lieu
  const prev = _localStatus[name];
  _localStatus[name] = { status: status, last: status || (prev && prev.last) || null, error: error, pairing: pairing, readAt: Date.now() };
  syncLocalPairingToasts();
  syncLocalModeUI();
  // « défaire » attend que le serveur soit lu (localRestoreBlockReason).
  if (typeof syncLocalRestoreUI === 'function') syncLocalRestoreUI();
  return status;
}

// Appelé par `connectMcpServer` pour un serveur qui déclare l'extension. Sans
// attente : la connexion n'en dépend pas.
function onProxyLocalServerConnected(server) {
  readLocalStatus(server);
}

// ── Appairage (relecture croisée d'AY, A1) ───────────────────────────────────
// Le proxy ne sert ses outils `local` qu'à un MIAOU appairé : au démarrage, il
// affiche un code dans son terminal ; MIAOU l'échange une fois contre une clef
// (`miaou/local/pair`), gardée par URL de carte (`saveLocalPairingKey`) et
// posée sur chaque requête. Un refus `LOCAL_PAIRING_REQUIRED` (statut ou appel
// d'outil) ouvre un toast persistant à formulaire, retiré dès que le statut se
// relit.

function localPairToastKey(name) { return 'local-pairing:' + name; }

const _localPairAnnounced = {};   // nom de carte → toast affiché

function _localCardByName(name) {
  return (typeof loadMcpServers === 'function' ? loadMcpServers() : []).find(s => s && s.name === name) || null;
}

// Un appel d'outil refusé faute d'appairage (mcp.js) : même formulaire.
function noteLocalPairingRequired(server) {
  if (!server || !server.name) return;
  const prev = _localStatus[server.name] || {};
  _localStatus[server.name] = Object.assign({}, prev, { status: null, last: prev.last || null, pairing: true, readAt: Date.now() });
  syncLocalPairingToasts();
}

function localPairFailureText(err) {
  const code = err && err.data && err.data.code;
  if (code === MCP_LOCAL_PAIRING_CODE_REFUSED) return 'Code refusé : saisir celui que le terminal du proxy affiche.';
  return 'Appairage impossible : ' + ((err && err.message) || 'proxy injoignable') + '.';
}

async function pairLocalServer(name, code) {
  const server = _localCardByName(name);
  if (!server) return { error: 'Serveur « ' + name + ' » introuvable.' };
  let result;
  try {
    result = await mcpRpc(server, MCP_LOCAL_PAIR_METHOD, { code: code });
  } catch (e) {
    return { error: localPairFailureText(e) };
  }
  if (!result || typeof result.key !== 'string' || !result.key) return { error: 'Appairage impossible : réponse illisible du proxy.' };
  saveLocalPairingKey(server.url, result.key);
  await readLocalStatus(server);
  return { ok: true };
}

function buildLocalPairForm(name) {
  const form = document.createElement('form');
  form.className = 'local-pair-form';
  form.dataset.server = name;
  form.setAttribute('autocomplete', 'off');
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'local-pair-code';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = 'ABCDE-FGHJK';
  input.setAttribute('aria-label', 'Code d\'appairage du proxy');
  form.appendChild(input);
  const btn = document.createElement('button');
  btn.type = 'submit';
  btn.className = 'drawer-btn primary local-pair-send';
  btn.textContent = 'Appairer';
  form.appendChild(btn);
  form.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    const code = input.value.trim();
    if (!code || btn.disabled) return;
    input.disabled = true;
    btn.disabled = true;
    btn.textContent = 'Vérification…';
    const r = await pairLocalServer(name, code);
    input.disabled = false;
    btn.disabled = false;
    btn.textContent = 'Appairer';
    if (r.error) {
      input.select();
      showToast({ key: localPairToastKey(name) + ':error', level: 'error', theme: 'services', text: r.error });
    }
  });
  return form;
}

// Un toast par carte qui attend l'appairage ; jamais ré-émis par-dessus une
// frappe, retiré quand le statut se relit sans refus.
function syncLocalPairingToasts() {
  if (typeof showToast !== 'function' || typeof requestAnimationFrame !== 'function') return;
  Object.keys(_localStatus).forEach(name => {
    const toastKey = localPairToastKey(name);
    const e = _localStatus[name];
    if (!e || !e.pairing) {
      if (_localPairAnnounced[name]) {
        delete _localPairAnnounced[name];
        dismissToast(toastKey);
      }
      return;
    }
    if (_localPairAnnounced[name]) return;
    _localPairAnnounced[name] = true;
    showToast({
      key: toastKey, level: 'info', theme: 'services', persistent: true,
      text: 'Serveur « ' + name + ' » : appairer MIAOU avec le proxy pour ses fichiers locaux. '
        + 'Saisir le code que le terminal du proxy affiche.',
      body: buildLocalPairForm(name),
    });
  });
}

// Carte connectée, extension déclarée, statut lu : ses serveurs `local`. Une
// carte `ok` qui se reconnecte reste servie pendant le handshake
// (`connectMcpServer` lui garde `localDeclared`) : pilule et bandeaux ne
// clignotent pas à chaque revérification.
function _localCardStatus(cardName) {
  const st = typeof getMcpStatus === 'function' ? getMcpStatus(cardName) : null;
  if (!st || (st.state !== 'ok' && st.state !== 'connecting') || !st.localDeclared) return null;
  const e = _localStatus[cardName];
  return e && e.status ? e.status : null;
}

// Statut qui décide du `_meta` d'un appel (A2) : le dernier LISIBLE, sans
// exiger que la carte soit `ok` — un appel parti pendant ou juste après un
// redémarrage du proxy porte toujours le mode de la conversation (le serveur
// refuse un appel `local` sans `_meta`). Une carte connectée qui ne déclare plus
// l'extension n'en a plus.
function _localCardStatusForMeta(cardName) {
  const st = typeof getMcpStatus === 'function' ? getMcpStatus(cardName) : null;
  if (st && st.state === 'ok' && !st.localDeclared) return null;
  const e = _localStatus[cardName];
  return e && e.last ? e.last : null;
}

// Serveurs `local` d'une carte : l'outil `<upstream>__…` vers lequel part
// l'appel est-il servi par l'un d'eux ?
function localServesTool(cardName, toolName) {
  const st = _localCardStatus(cardName);
  const up = localUpstreamOf(toolName);
  return !!(st && up && Object.prototype.hasOwnProperty.call(st.servers, up));
}

// Serveurs `local` ACTIFS pour une sélection MCP : `[{ server, upstream,
// status }]`, dans l'ordre des cartes. Un serveur décoché dans le sélecteur
// MCP n'en fait pas partie : ses outils n'atteignent pas le modèle.
function localActiveEntries(disabled) {
  const out = [];
  const cards = typeof loadMcpServers === 'function' ? loadMcpServers().filter(s => s && s.enabled !== false) : [];
  for (const card of cards) {
    const st = _localCardStatus(card.name);
    if (!st) continue;
    for (const up of Object.keys(st.servers)) {
      if (typeof mcpToolAllowed === 'function' && !mcpToolAllowed(card.name + '__' + up + '__x', disabled)) continue;
      out.push({ server: card.name, upstream: up, status: st.servers[up] });
    }
  }
  return out;
}

// ── Mode et accords d'une conversation ───────────────────────────────────────

// Conversation qui porte le mode : un agent suit sa racine (profondeur 1).
function localOwnerConvId(convId) {
  if (convId == null) return null;
  const conv = typeof loadConversation === 'function' ? loadConversation(convId) : null;
  if (conv && typeof isAgentConversation === 'function' && isAgentConversation(conv)) return conv.parentConvId;
  return convId;
}

// LA lecture du mode, des accords et du réseau pour un contexte d'outil. La conversation
// affichée lit la variable d'écran (`currentConvLocal`, posée à l'ouverture et
// à chaque geste, et seule à exister avant le premier envoi) ; les autres, leur
// record. Jamais une génération figée : le mode est relu à chaque appel.
function localStateFor(ctx) {
  const c = (typeof toolCtx === 'function') ? toolCtx(ctx) : (ctx || {});
  const owner = localOwnerConvId(c && c.convId !== undefined ? c.convId : null);
  if (typeof currentConvId !== 'undefined' && owner === currentConvId && typeof currentConvLocal !== 'undefined' && currentConvLocal) {
    return { mode: normalizeLocalMode(currentConvLocal.mode), grants: normalizeLocalGrants(currentConvLocal.grants), network: currentConvLocal.network === true };
  }
  const conv = owner && typeof loadConversation === 'function' ? loadConversation(owner) : null;
  return localStateOfConv(conv);
}

// LE point d'écriture du mode et des accords d'une conversation : variable
// d'écran si elle est affichée, record s'il existe (une conversation vierge
// n'en a pas encore : `ensureConversation` recopiera l'écran au premier envoi).
function setLocalState(convId, next) {
  const state = {
    mode: normalizeLocalMode(next && next.mode),
    grants: normalizeLocalGrants(next && next.grants),
    network: !!(next && next.network === true),
  };
  if (typeof currentConvId !== 'undefined' && convId === currentConvId) currentConvLocal = state;
  const conv = convId && typeof loadConversation === 'function' ? loadConversation(convId) : null;
  if (conv) persistConversationField(convId, { localMode: state.mode, localGrants: state.grants, localNetwork: state.network || undefined });
  syncLocalModeUI();
}

// `_meta` d'un `tools/call`, ou null : seulement vers un serveur `local`, et
// recalculé à chaque round (le contrat le relit, et un accord donné à la
// question précédente doit déjà y être).
function localCallMetaFor(server, toolName, ctx) {
  if (!server) return null;
  const st = _localCardStatusForMeta(server.name);
  const up = localUpstreamOf(toolName);
  if (!st || !up || !Object.prototype.hasOwnProperty.call(st.servers, up)) return null;
  const c = (typeof toolCtx === 'function') ? toolCtx(ctx) : (ctx || {});
  return localCallMeta(localStateFor(ctx), c && typeof c.convId === 'string' ? c.convId : null);
}

// Accord qu'une réponse « Toujours » donne : l'opération git, ou pour une
// commande la commande et le dossier EXACTS de la carte de la question, avec
// son réseau. `cut` (E13) : nombre de mots choisi sur la carte élargie ; un
// préfixe seulement s'il est entre `min_prefix` et l'avant-dernier mot, sinon
// l'accord exact (le dernier mot = la commande exacte). null : rien que MIAOU
// sache garder.
function localGrantFor(toolName, card, cut) {
  const op = localOperationOf(toolName);
  if (Object.prototype.hasOwnProperty.call(LOCAL_GRANT_LABELS, op)) return op;
  if (op !== 'bash' || !card || typeof card !== 'object') return null;
  const sb = card.sandbox && typeof card.sandbox === 'object' ? card.sandbox : {};
  const network = sb.network === 'open' ? 'open' : undefined;
  const p = localCardPrefix(card);
  if (p && Number.isInteger(cut) && cut >= p.min && cut < p.words.length && _localStr(card.cwd)) {
    return _localCommandGrant({ tool: 'bash', prefix: p.words.slice(0, cut), cwd: card.cwd, network: network });
  }
  return _localCommandGrant({ tool: 'bash', command: card.command, cwd: card.cwd, network: network });
}

// Crochet de mcp-elicit.js : le choix « Toujours dans cette conversation »
// n'est offert que pour ce que MIAOU sait garder en accord (une commande dont
// la carte n'est pas arrivée n'a ni commande ni dossier lisibles).
function mcpGrantSupported(q) {
  if (!q || !localServesTool(q.serverName, q.toolName)) return false;
  return localGrantFor(q.toolName, q.card) !== null;
}

// Réponse « Toujours dans cette conversation » : l'accord rejoint la
// conversation qui porte le mode, avant le rejeu de l'appel. `card` : carte de
// la question à laquelle l'utilisateur a répondu ainsi ; `cut` : coupe choisie
// sur la carte élargie (E13), absente = accord exact.
function noteLocalGrant(server, toolName, ctx, card, cut) {
  if (!server || !localServesTool(server.name, toolName)) return;
  const grant = localGrantFor(toolName, card, cut);
  if (!grant) return;
  const c = (typeof toolCtx === 'function') ? toolCtx(ctx) : (ctx || {});
  const owner = localOwnerConvId(c && c.convId !== undefined ? c.convId : null);
  if (owner == null) return;
  const state = localStateFor(ctx);
  setLocalState(owner, { mode: state.mode, grants: state.grants.concat([grant]), network: state.network });
}

// ── Surfaces : pilule, menu, modale, bandeau ─────────────────────────────────

const LOCAL_FOLDER_ICON = '<svg class="local-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
// Globe : réseau ouvert (pilule, bandeau, modale, accords).
const LOCAL_GLOBE_ICON = '<svg class="local-globe" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';
// Double coche : accords, dans la forme courte de la pilule (palier 1 de
// fitComposerRow, ui.js), où le mot « accords » ne tient plus.
const LOCAL_GRANTS_ICON = '<svg class="local-grants-icon pill-short-1" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/></svg>';
const LOCAL_CHEV_ICON = '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';

function _localQuoted(s) { return '« ' + s + ' »'; }

// Serveurs `local` actifs dans la conversation affichée.
function localEntriesOnScreen() {
  return localActiveEntries(typeof mcpDisabledOnScreen === 'function' ? mcpDisabledOnScreen() : []);
}

function localStateOnScreen() {
  return localStateFor({ convId: typeof currentConvId !== 'undefined' ? currentConvId : null });
}

// Pilule + bandeau. Absente sans serveur `local` actif dans la conversation.
// Appelée par `syncMcpSelectorUI` (connexion, ouverture d'une conversation,
// réglages, sélecteur MCP) et après chaque écriture du mode.
function syncLocalModeUI() {
  if (typeof document === 'undefined') return;
  const box = $('composer-local');
  if (!box) return;
  const entries = localEntriesOnScreen();
  const state = localStateOnScreen();
  const show = entries.length > 0;
  box.hidden = !show;
  const btn = $('composer-local-btn');
  if (btn && show) {
    const spec = localModeSpec(state.mode);
    const t = localPillText(state);
    btn.className = 'pill-select-btn'
      + (state.mode === 'ask' || state.mode === 'read-only' ? ' is-default' : '')
      + (spec.danger ? ' local-danger' : '');
    // Réseau EFFECTIF des commandes (« Tout accepter » compris) : marqué
    // d'un globe, comme le bandeau et les accords.
    const net = localNetworkFlagged(state, entries);
    // Séparateurs en éléments propres (`.local-sep`, espaces gardées) : logés
    // dans la marque réseau, conteneur flex, leur espace de tête sautait
    // (« libres· »), et les deux puces ne portaient pas le même style. Au
    // palier 1, « réseau » et « accords » cèdent : globe seul, double coche et
    // nombre. Le textContent reste celui de la forme longue.
    const sep = '<span class="local-sep"> · </span>';
    const html = (spec.danger ? '<span class="local-beacon"></span>' : LOCAL_FOLDER_ICON)
      + '<span class="local-txt">' + escHtml(t.mode)
      + (net ? sep + '<span class="local-net-mark">' + LOCAL_GLOBE_ICON + '<span class="pill-wide-1">réseau</span></span>' : '')
      + (t.grants ? sep + '<span class="local-grants">' + LOCAL_GRANTS_ICON + t.count
        + '<span class="pill-wide-1">' + escHtml(t.grants.slice(String(t.count).length)) + '</span></span>' : '')
      + '</span>'
      + LOCAL_CHEV_ICON;
    // La pilule est resynchronisée à chaque ouverture du panneau (statut relu),
    // pointeur encore dessus : rien n'y est réécrit qui n'a pas changé. Sinon la
    // bulle, masquée par le clic, revenait par-dessus le panneau, de deux
    // façons : un contenu remplacé fait « entrer » le pointeur dans ses nouveaux
    // nœuds au moindre mouvement (`pointerover`), et setTip réaffiche la bulle
    // d'un porteur survolé. La règle ARIA suit quand même le libellé visible.
    if (btn.dataset.html !== html) {
      btn.innerHTML = html;
      btn.dataset.html = html;
    }
    const tip = 'Fichiers de l’ordinateur : mode de cette conversation';
    if (getTip(btn) !== tip) setTip(btn, tip);
    else refreshTipAria(btn);
  }
  const menu = $('composer-local-menu');
  if (menu && menu.classList.contains('show')) {
    if (show) renderComposerLocalOptions(); else menu.classList.remove('show');
  }
  syncLocalDangerBar(show ? entries : [], state);
  syncLocalNetBar(show ? entries : [], state);
}

// Racines et accords dépliés (« tout voir »), le temps d'une ouverture du
// panneau : chaque ouverture repart pliée, un re-rendu (retrait, statut relu)
// garde l'état.
let _localUnfold = {};
// Clé `data-kb` à focaliser au prochain rendu, posée par un geste clavier.
let _localFocusNext = null;

// `ev` : clic sur la pilule. Ouvert au clavier (Entrée ou Espace : `detail`
// nul), le focus entre dans le panneau, sur le mode choisi ; à la souris, il
// reste où il était (le champ).
function toggleComposerLocalMenu(ev) {
  const menu = $('composer-local-menu');
  if (!menu) return;
  if (menu.classList.contains('show')) { closeComposerLocalMenu(); return; }
  if (typeof isComposerReadonly === 'function' && isComposerReadonly()) return;
  _wireComposerLocalMenu(menu);
  _localUnfold = {};
  renderComposerLocalOptions();
  placeComposerLocalMenu();
  menu.classList.add('show');
  if (ev && ev.detail === 0) {
    const first = menu.querySelector('.local-mode[tabindex="0"]');
    if (first) first.focus();
  }
  // Plafonds et état git bougent (commit, autre onglet, config du proxy) :
  // relus à chaque ouverture, le menu se re-rend à l'arrivée.
  const seen = {};
  for (const e of localEntriesOnScreen()) {
    if (seen[e.server]) continue;
    seen[e.server] = true;
    const card = (typeof loadMcpServers === 'function' ? loadMcpServers() : []).find(s => s && s.name === e.server);
    if (card) readLocalStatus(card);
  }
}

// Fermeture. Un focus resté dans le panneau (geste clavier) revient à la
// pilule : un panneau masqué ne peut pas le garder, et une modale ouverte
// ensuite le rendra là à sa fermeture.
function closeComposerLocalMenu() {
  const menu = $('composer-local-menu');
  if (!menu) return;
  if (menu.contains(document.activeElement)) {
    const btn = $('composer-local-btn');
    if (btn) btn.focus({ preventScroll: true });
  }
  menu.classList.remove('show');
}

// Géométrie : centré sur le cadre du compositeur (plus aligné sur la pilule),
// dans la fenêtre ; hauteur bornée à l'espace au-dessus de la pilule, le panneau
// entier défile au-delà. En deux colonnes, celle du mode fixe la hauteur et
// celle de droite défile (CSS).
function placeComposerLocalMenu() {
  const menu = $('composer-local-menu');
  const anchor = $('composer-local');
  if (!menu || !anchor || anchor.hidden) return;
  const wrap = anchor.closest('.input-wrap') || anchor;
  const a = anchor.getBoundingClientRect();
  const w = wrap.getBoundingClientRect();
  menu.style.left = localMenuLeft(w.left, w.width, a.left, menu.offsetWidth, window.innerWidth) + 'px';
  menu.style.right = 'auto';
  menu.style.maxHeight = Math.max(160, Math.floor(a.top - 4 - LOCAL_MENU_MARGIN)) + 'px';
}

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('resize', () => {
    const menu = $('composer-local-menu');
    if (menu && menu.classList.contains('show')) placeComposerLocalMenu();
  });
}

// Clavier du panneau, posé une fois. Les modes forment un groupe radio (un seul
// arrêt de tabulation, ↑/↓ entre les modes proposés, Entrée ou Espace choisit) ;
// tout élément qui porte `_localAct` (réseau, « tout voir », « retirer ») agit
// sur Entrée ou Espace. Échap ferme et rend le focus à la pilule ; le focus qui
// sort du panneau (Tab au-delà du dernier, Maj+Tab avant le premier) le ferme.
// Pas de piège à focus : c'est un menu, pas une modale.
function _wireComposerLocalMenu(menu) {
  if (menu.dataset.wired) return;
  menu.dataset.wired = '1';
  menu.addEventListener('keydown', ev => {
    const t = ev.target;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      closeComposerLocalMenu();
      return;
    }
    if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && t.classList && t.classList.contains('local-mode')) {
      ev.preventDefault();
      const rows = [...menu.querySelectorAll('.local-mode:not(.local-locked)')];
      const i = rows.indexOf(t);
      if (i < 0 || !rows.length) return;
      const next = rows[(i + (ev.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length];
      rows.forEach(r => { r.tabIndex = r === next ? 0 : -1; });
      next.focus();
      return;
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && typeof t._localAct === 'function') {
      ev.preventDefault();
      ev.stopPropagation();
      t._localAct(true);
    }
  });
  menu.addEventListener('focusout', ev => {
    const to = ev.relatedTarget;
    // `to` nul : élément retiré par un re-rendu, ou fenêtre quittée.
    if (to && !menu.contains(to) && menu.classList.contains('show')) menu.classList.remove('show');
  });
}

// Action d'un élément du panneau : à la souris sur `mousedown` (le champ garde
// le focus, comme les autres menus du compositeur), au clavier par
// `_wireComposerLocalMenu`. `fn(byKey)`.
function _localPress(el, fn) {
  el._localAct = fn;
  el.onmousedown = ev => { ev.preventDefault(); fn(false); };
}

function _localFocusables(menu) {
  return [...menu.querySelectorAll('[data-kb]')];
}

function renderComposerLocalOptions() {
  const menu = $('composer-local-menu');
  if (!menu) return;
  const entries = localEntriesOnScreen();
  const state = localStateOnScreen();
  // Focus et défilement survivent au re-rendu : même élément (clé `data-kb`),
  // sinon celui qui a pris sa place (un accord retiré : le suivant).
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const hadFocus = !!(active && menu.contains(active));
  const want = _localFocusNext || (hadFocus && active.dataset ? active.dataset.kb : null);
  const at = hadFocus ? _localFocusables(menu).indexOf(active) : -1;
  _localFocusNext = null;
  const oldScroll = menu.querySelector('.local-col-scroll');
  const scrollRight = oldScroll ? oldScroll.scrollTop : 0;
  const scrollMenu = menu.scrollTop;

  menu.innerHTML = '';
  const cols = document.createElement('div');
  cols.className = 'local-cols';
  const left = document.createElement('div');
  left.className = 'local-col';
  const right = document.createElement('div');
  right.className = 'local-col local-col-right';
  const scroll = document.createElement('div');
  scroll.className = 'local-col-scroll';
  right.appendChild(scroll);
  cols.appendChild(left);
  cols.appendChild(right);
  menu.appendChild(cols);
  const sec = (parent, text, count) => {
    const el = document.createElement('div');
    el.className = 'local-sec';
    el.textContent = text;
    // Total dans le titre dès trois éléments : c'est là qu'une section se plie.
    if (count >= LOCAL_FOLD_AT) {
      const n = document.createElement('span');
      n.className = 'local-count';
      n.textContent = ' · ' + count;
      el.appendChild(n);
    }
    parent.appendChild(el);
  };
  const more = (parent, key, fold, noun, revealKb) => {
    if (!fold.foldable) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'local-more';
    b.dataset.kb = 'more:' + key;
    b.textContent = localFoldText(fold, noun);
    // Au clavier, déplier va au premier élément révélé qui prend le focus
    // (`revealKb`, un « retirer ») ; sinon, et pour replier, le lien garde le
    // focus.
    _localPress(b, byKey => {
      const unfolding = !_localUnfold[key];
      _localUnfold[key] = unfolding;
      if (byKey) _localFocusNext = unfolding && revealKb ? revealKb : 'more:' + key;
      renderComposerLocalOptions();
    });
    parent.appendChild(b);
  };

  // ── Colonne de gauche : ce qu'on règle ──
  sec(left, 'Mode de cette conversation');
  const shell = localShellEntries(entries).length > 0;
  const sbOf = localSandboxOf(entries);
  const noSandbox = localSandboxMissing(sbOf) ? sbOf.fallback : null;   // filet, ou null
  const group = document.createElement('div');
  group.className = 'local-modes';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', 'Mode de cette conversation');
  const open = LOCAL_MODES.filter(m => !localModeLock(m.id, entries)).map(m => m.id);
  // Arrêt de tabulation du groupe : le mode choisi, ou le premier proposé.
  const stop = open.indexOf(state.mode) >= 0 ? state.mode : open[0];
  for (const m of LOCAL_MODES) {
    const lock = localModeLock(m.id, entries);
    const row = document.createElement('div');
    row.className = 'model-opt local-mode' + (m.id === state.mode ? ' selected' : '')
      + (m.danger ? ' local-is-danger' : '') + (lock ? ' local-locked' : '');
    row.dataset.mode = m.id;
    row.setAttribute('role', 'radio');
    row.setAttribute('aria-checked', m.id === state.mode ? 'true' : 'false');
    const txt = document.createElement('span');
    txt.className = 'local-mode-txt';
    const name = document.createElement('span');
    name.className = 'local-mode-name';
    name.textContent = m.name;
    if (m.id === LOCAL_DEFAULT_MODE) {
      const d = document.createElement('span');
      d.className = 'local-mode-default';
      d.textContent = ' · défaut';
      name.appendChild(d);
    }
    txt.appendChild(name);
    if (lock !== 'config') {
      const desc = document.createElement('span');
      desc.className = 'local-mode-desc';
      desc.textContent = localModeDesc(m.id, shell, noSandbox);
      txt.appendChild(desc);
    }
    if (lock) {
      const why = document.createElement('span');
      why.className = 'local-why';
      why.textContent = lock === 'config' ? 'Interdit par la configuration du proxy.' : 'Au-dessus du plafond de toutes les racines.';
      txt.appendChild(why);
    }
    row.appendChild(txt);
    const check = document.createElement('span');
    check.className = 'check';
    check.textContent = '✓';
    row.appendChild(check);
    if (lock) {
      row.setAttribute('aria-disabled', 'true');
    } else {
      row.dataset.kb = 'mode:' + m.id;
      row.tabIndex = m.id === stop ? 0 : -1;
      _localPress(row, () => pickLocalMode(m.id));
    }
    group.appendChild(row);
  }
  left.appendChild(group);

  if (shell) {
    sec(left, 'Accès réseau des commandes');
    left.appendChild(_localNetRow(state, entries));
  }

  // ── Colonne de droite : ce qu'on consulte ou retire ──
  const sb = localSandboxOf(entries);
  if (sb) {
    sec(scroll, 'Commandes');
    scroll.appendChild(_localShellInfo(sb));
  }

  const roots = localRootsOf(entries);
  sec(scroll, 'Racines', roots.length);
  const rootFold = localFoldList(roots, _localUnfold.roots);
  for (const r of rootFold.shown) {
    const row = document.createElement('div');
    row.className = 'local-root';
    const p = document.createElement('code');
    p.textContent = r.path;   // chemin d'un serveur
    row.appendChild(p);
    const sub = document.createElement('span');
    sub.className = 'local-root-sub';
    const eff = localRootEffective(state.mode, r);
    const ceil = localModeSpec(r.maxMode).name;
    if (eff.bounded) {
      const b = document.createElement('span');
      b.className = 'local-bounded';
      b.textContent = 'ramenée à ' + _localQuoted(ceil) + ' (plafond)';
      sub.appendChild(b);
    } else {
      sub.appendChild(document.createTextNode('plafond : ' + ceil));
    }
    sub.appendChild(document.createTextNode(' · ' + localGitText(r.git)));
    row.appendChild(sub);
    scroll.appendChild(row);
  }
  more(scroll, 'roots', rootFold, 'racine', null);

  sec(scroll, 'Accords ' + _localQuoted('toujours'), state.grants.length);
  if (!state.grants.length) {
    const empty = document.createElement('div');
    empty.className = 'local-empty';
    empty.textContent = 'Aucun. Le choix ' + _localQuoted('Toujours dans cette conversation') + ' d’une question git'
      + (shell ? ' ou d’une commande' : '') + ' en ajoute un.';
    scroll.appendChild(empty);
  } else {
    const grantFold = localFoldList(state.grants, _localUnfold.grants);
    for (const g of grantFold.shown) {
      const row = document.createElement('div');
      row.className = 'local-grant';
      // Accord donné réseau ouvert : globe (il vaut aussi réseau coupé).
      if (typeof g === 'object' && g.network === 'open') {
        const globe = document.createElement('span');
        globe.className = 'local-grant-net';
        globe.innerHTML = LOCAL_GLOBE_ICON;   // SVG statique author-controlled
        setTip(globe, 'Donné réseau ouvert');
        row.appendChild(globe);
      }
      const label = document.createElement('span');
      label.className = 'local-grant-label';
      // Accord par préfixe (E13) : marqué, il couvre d'autres arguments.
      if (typeof g === 'object' && g.prefix) {
        const kind = document.createElement('span');
        kind.className = 'local-grant-kind';
        kind.textContent = 'préfixe';
        label.appendChild(kind);
      }
      // Commande accordée sans bac à sable (AY-4, F3) : marquée, le détail au survol.
      if (typeof g === 'object' && noSandbox) {
        const kind = document.createElement('span');
        kind.className = 'local-grant-kind local-grant-unboxed';
        kind.textContent = 'sans bac à sable';
        setTip(kind, localNoSandboxTexts(noSandbox).grantWarn);
        label.appendChild(kind);
      }
      label.appendChild(document.createTextNode(localGrantLabel(g)));   // commande et dossier d'un serveur
      // Commande coupée dans le libellé : libellé entier au survol.
      if (typeof g === 'object') setTip(label, localGrantLabel(g, true));
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = 'retirer';
      rm.dataset.kb = 'rm:' + localGrantKey(g);
      _localPress(rm, () => revokeLocalGrant(localGrantKey(g)));
      row.appendChild(label);
      row.appendChild(rm);
      scroll.appendChild(row);
    }
    const firstHidden = state.grants[LOCAL_FOLD_AT - 1];
    more(scroll, 'grants', grantFold, 'accord', firstHidden !== undefined ? 'rm:' + localGrantKey(firstHidden) : null);
  }
  const foot = document.createElement('div');
  foot.className = 'local-foot';
  foot.textContent = 'Push et clone : toujours une question, quel que soit le mode.';
  menu.appendChild(foot);

  scroll.scrollTop = scrollRight;
  menu.scrollTop = scrollMenu;
  if (want || hadFocus) {
    const all = _localFocusables(menu);
    let el = want ? all.find(e => e.dataset.kb === want) : null;
    if (!el && hadFocus && all.length) el = all[Math.max(0, Math.min(at, all.length - 1))];
    if (el) {
      // Un mode focalisé devient l'arrêt de tabulation du groupe.
      if (el.classList.contains('local-mode')) {
        menu.querySelectorAll('.local-mode[data-kb]').forEach(r => { r.tabIndex = r === el ? 0 : -1; });
      }
      el.focus();
    }
  }
}

// Choix d'un mode dans le menu. « Tout accepter » passe par la modale.
function pickLocalMode(id) {
  const spec = localModeSpec(id);
  if (!spec) return;
  const state = localStateOnScreen();
  closeComposerLocalMenu();
  if (spec.danger && state.mode !== id) {
    openLocalDangerDialog();
    return;
  }
  setLocalState(typeof currentConvId !== 'undefined' ? currentConvId : null, { mode: id, grants: state.grants, network: state.network });
}

// Retrait d'un accord, désigné par sa clé (localGrantKey).
function revokeLocalGrant(key) {
  const state = localStateOnScreen();
  setLocalState(typeof currentConvId !== 'undefined' ? currentConvId : null,
    { mode: state.mode, grants: state.grants.filter(g => localGrantKey(g) !== key), network: state.network });
}

// ── Accès réseau des commandes ──────────────────────────────────────────────

const LOCAL_NETWORK_LOCK_TEXTS = {
  config: 'Interdit par la configuration du proxy.',
  'read-only': 'Jamais en « Lecture seule ».',
  unrestricted: 'Compris dans « Tout accepter ».',
};

// Ligne de l'interrupteur dans le menu : nom, état en clair, raison s'il est
// figé. Il montre le réseau EFFECTIF : coché et figé sous « Tout accepter »,
// décoché et figé en « Lecture seule » (la valeur choisie revient au mode
// suivant).
function _localNetRow(state, entries) {
  const lock = localNetworkLock(state.mode, entries);
  const on = localNetworkEffective(state, entries);
  const row = document.createElement('div');
  row.className = 'local-net-row' + (lock ? ' local-locked' : '') + (on ? ' local-net-on' : '');
  const txt = document.createElement('span');
  txt.className = 'local-mode-txt';
  const name = document.createElement('span');
  name.className = 'local-mode-name';
  name.textContent = 'Internet et réseau local';
  txt.appendChild(name);
  const desc = document.createElement('span');
  desc.className = 'local-mode-desc';
  desc.textContent = on ? 'Ouvert : téléchargements et envois possibles.' : 'Coupé : les commandes ne joignent aucun serveur.';
  txt.appendChild(desc);
  if (lock) {
    const why = document.createElement('span');
    why.className = 'local-why';
    why.textContent = lock === 'no-sandbox'
      ? localNoSandboxTexts((localSandboxOf(entries) || {}).fallback).networkLock
      : LOCAL_NETWORK_LOCK_TEXTS[lock];
    txt.appendChild(why);
  }
  row.appendChild(txt);
  const sw = document.createElement('label');
  sw.className = 'toggle';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = on;
  input.disabled = !!lock;
  input.tabIndex = -1;
  sw.setAttribute('aria-hidden', 'true');   // la ligne porte le rôle d'interrupteur
  sw.appendChild(input);
  const track = document.createElement('span');
  track.className = 'track';
  const thumb = document.createElement('span');
  thumb.className = 'thumb';
  sw.appendChild(track);
  sw.appendChild(thumb);
  // Le clic natif d'un <label> basculerait la case sans passer par l'état :
  // seule la ligne (mousedown) décide.
  sw.onclick = ev => ev.preventDefault();
  row.appendChild(sw);
  // Toute la ligne bascule ; mousedown + preventDefault comme les modes : le
  // champ garde le focus, le menu se ferme à l'ouverture de la modale. Au
  // clavier, la ligne est l'interrupteur (Entrée ou Espace).
  row.setAttribute('role', 'switch');
  row.setAttribute('aria-checked', on ? 'true' : 'false');
  row.setAttribute('aria-label', 'Internet et réseau local pour les commandes');
  if (!lock) {
    row.dataset.kb = 'net';
    row.tabIndex = 0;
    _localPress(row, () => toggleLocalNetwork());
  } else {
    row.setAttribute('aria-disabled', 'true');
    row.onmousedown = ev => ev.preventDefault();
  }
  return row;
}

// État du bac à sable des commandes (`status.sandbox`) dans le menu.
function _localShellInfo(sb) {
  const box = document.createElement('div');
  box.className = 'local-shell' + (sb.available ? '' : localSandboxMissing(sb) ? ' local-unboxed' : ' local-off');
  const line = (cls, text) => {
    const el = document.createElement('span');
    el.className = cls;
    el.textContent = text;
    box.appendChild(el);
  };
  if (sb.available) {
    line('local-shell-kind', 'Bac à sable ' + localSandboxKindLabel(sb.kind));
    line('local-shell-sub', sb.reportsDenials
      ? 'Accès refusés signalés sur les commandes (liste non exhaustive).'
      : 'Accès refusés non signalés par ce système : une commande sans marque a pu être bloquée.');
    line('local-shell-sub', _localQuoted('Tout accepter') + (sb.unrestrictedWide
      ? ' : écriture partout sauf identifiants et proxy.'
      : ' : écriture dans les racines seulement, réseau ouvert.'));
  } else if (localSandboxMissing(sb)) {
    // AY-4 (F4) : pas de bac à sable ; ce qui en tient lieu, et les racines
    // que le serveur a modifiées pour ça.
    const t = localNoSandboxTexts(sb.fallback);
    line('local-shell-kind', t.shellKind);
    line('local-shell-sub', t.shellSub);
    if (sb.labeled.length) {
      const el = document.createElement('span');
      el.className = 'local-shell-sub';
      el.appendChild(document.createTextNode('Racines marquées en intégrité basse (modification durable du dossier, retirée quand la racine sort de la configuration) : '));
      sb.labeled.forEach((p, i) => {
        if (i) el.appendChild(document.createTextNode(', '));
        const c = document.createElement('code');
        c.textContent = p;   // chemin d'un serveur
        el.appendChild(c);
      });
      el.appendChild(document.createTextNode('.'));
      box.appendChild(el);
    }
  } else {
    line('local-shell-kind', 'Indisponibles sur ce poste');
    line('local-shell-sub', (sb.reason || 'bac à sable absent') + '. Les autres outils du serveur restent utilisables.');
  }
  return box;
}

// Interrupteur : l'ouverture passe par la modale, la fermeture est directe.
function toggleLocalNetwork() {
  const state = localStateOnScreen();
  if (!state.network) {
    closeComposerLocalMenu();
    openLocalNetDialog();
    return;
  }
  setLocalNetwork(false);
}

function setLocalNetwork(on) {
  const state = localStateOnScreen();
  setLocalState(typeof currentConvId !== 'undefined' ? currentConvId : null,
    { mode: state.mode, grants: state.grants, network: on === true });
}

function _wireLocalNetDialog(dlg) {
  if (dlg.dataset.wired) return;
  dlg.dataset.wired = '1';
  dlg.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closeLocalNetDialog(); }
  });
}

function openLocalNetDialog() {
  const dlg = $('local-net-dialog');
  if (!dlg) return;
  _wireLocalNetDialog(dlg);
  if (!dlg.open) dlg.showModal();
  const cancel = $('local-net-cancel');
  if (cancel) cancel.focus();
}

function closeLocalNetDialog() {
  const dlg = $('local-net-dialog');
  if (dlg && dlg.open) dlg.close();
}

function confirmLocalNetwork() {
  closeLocalNetDialog();
  setLocalNetwork(true);
}

// Bandeau ambre au-dessus du champ quand l'interrupteur ouvre le réseau. Sous
// « Tout accepter », le bandeau rouge le dit déjà : un seul bandeau.
function syncLocalNetBar(entries, state) {
  const bar = $('local-net-bar');
  if (!bar) return;
  bar.hidden = !(state.mode !== 'unrestricted' && localNetworkFlagged(state, entries));
}

function onLocalNetBarCut() {
  setLocalNetwork(false);
}

// Racines où « Tout accepter » s'appliquerait vraiment (plafond qui le permet).
function localUnrestrictedRoots(entries) {
  return localRootsOf(entries).filter(r => r.maxMode === 'unrestricted').map(r => r.path);
}

function _localPathList(el, paths) {
  el.textContent = '';
  paths.forEach((p, i) => {
    if (i) el.appendChild(document.createTextNode(i === paths.length - 1 ? ' et ' : ', '));
    const c = document.createElement('code');
    c.textContent = p;
    el.appendChild(c);
  });
}

// Noms courts des racines pour le bandeau : le dernier dossier suffit à
// reconnaître le projet. Deux racines au même nom remontent chacune d'un dossier
// jusqu'à se distinguer (`perso/api`, `client/api`). Un chemin d'un ou deux
// dossiers reste entier : `/Users/alice` réduit à `alice`, ou `C:\` à rien,
// minimiserait la racine la plus large. `/` et `\` séparent tous deux (le proxy
// tourne aussi sous Windows). Rend [{ label, path }] dans l'ordre reçu.
function localShortRoots(paths) {
  const segs = paths.map(p => String(p).split(/[\\/]+/).filter(Boolean));
  // Texte d'origine (séparateurs compris) à partir des n derniers dossiers.
  const suffix = (i, n) => {
    const p = String(paths[i]);
    if (n >= segs[i].length) return p;
    const starts = [];
    const re = /[^\\/]+/g;
    let m;
    while ((m = re.exec(p))) starts.push(m.index);
    return p.slice(starts[starts.length - n]).replace(/[\\/]+$/, '');
  };
  const depth = segs.map(s => s.length <= 2 ? s.length : 1);
  for (;;) {
    const labels = depth.map((n, i) => suffix(i, n));
    let grew = false;
    labels.forEach((l, i) => {
      if (depth[i] >= segs[i].length) return;
      if (labels.some((o, j) => j !== i && o === l)) { depth[i]++; grew = true; }
    });
    if (!grew) return labels.map((l, i) => ({ label: l, path: String(paths[i]) }));
  }
}

const LOCAL_BAR_MAX_ROOTS = 3;

// Liste du bandeau : noms courts, chemin entier au survol ; au-delà de
// LOCAL_BAR_MAX_ROOTS, les deux premiers puis « et N autres », qui donne les
// chemins cachés au survol. La modale d'activation garde la liste complète.
function _localShortPathList(el, paths) {
  const items = localShortRoots(paths);
  const shown = items.length > LOCAL_BAR_MAX_ROOTS ? items.slice(0, LOCAL_BAR_MAX_ROOTS - 1) : items;
  const rest = items.slice(shown.length);
  el.textContent = '';
  shown.forEach((it, i) => {
    if (i) el.appendChild(document.createTextNode(i === shown.length - 1 && !rest.length ? ' et ' : ', '));
    const c = document.createElement('code');
    c.textContent = it.label;
    setTip(c, it.path);
    el.appendChild(c);
  });
  if (rest.length) {
    el.appendChild(document.createTextNode(' et '));
    const more = document.createElement('span');
    more.className = 'local-bar-more';
    more.textContent = rest.length + ' autres';
    setTip(more, rest.map(it => it.path).join('\n'));
    el.appendChild(more);
  }
}

// Les touches ne sortent pas de la modale, comme pour celle de silence
// (stall.js) : sans ce barrage, l'Escape qui la ferme remontait au gestionnaire
// global (ui.js) et basculait aussi la barre latérale. Escape = « Annuler ».
function _wireLocalDangerDialog(dlg) {
  if (dlg.dataset.wired) return;
  dlg.dataset.wired = '1';
  dlg.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closeLocalDangerDialog(); }
  });
}

// Textes de la modale de « Tout accepter » qui dépendent des commandes :
// `hooks` (confinés là où un bac à sable existe), `shell` (ligne des
// commandes, null sans commandes), `wide` (ce que les commandes écrivent).
// Sans bac à sable (AY-4), commandes à commandes mais hooks NON confinés.
function localDangerDialogTexts(entries) {
  const shell = localShellEntries(entries);
  const sb = shell.length ? shell[0].status.sandbox : null;
  const anySandbox = (Array.isArray(entries) ? entries : []).some(e => e && e.status && e.status.sandbox && e.status.sandbox.available);
  return {
    hooks: sb && sb.available ? 'confinés comme les commandes'
      : anySandbox ? 'confinés par le bac à sable du système' : 'qui s’exécutent sans confinement',
    shell: shell.length > 0,
    wide: !sb ? '' : localSandboxMissing(sb) ? localNoSandboxTexts(sb.fallback).dangerWide
      : sb.unrestrictedWide
      ? ' ; sous macOS, elles écrivent aussi hors des racines (sauf identifiants et dossier du proxy)'
      : ' ; elles n’écrivent que dans les racines',
  };
}

function openLocalDangerDialog() {
  const dlg = $('local-danger-dialog');
  if (!dlg) return;
  _wireLocalDangerDialog(dlg);
  const entries = localEntriesOnScreen();
  _localPathList($('local-danger-roots'), localUnrestrictedRoots(entries));
  const t = localDangerDialogTexts(entries);
  const hooks = $('local-danger-hooks');
  if (hooks) hooks.textContent = t.hooks;
  const sh = $('local-danger-shell');
  if (sh) sh.hidden = !t.shell;
  const wide = $('local-danger-wide');
  if (wide) wide.textContent = t.wide;
  if (!dlg.open) dlg.showModal();
  const cancel = $('local-danger-cancel');
  if (cancel) cancel.focus();
}

function closeLocalDangerDialog() {
  const dlg = $('local-danger-dialog');
  if (dlg && dlg.open) dlg.close();
}

function confirmLocalDangerMode() {
  closeLocalDangerDialog();
  const state = localStateOnScreen();
  setLocalState(typeof currentConvId !== 'undefined' ? currentConvId : null, { mode: 'unrestricted', grants: state.grants, network: state.network });
}

// Bandeau au-dessus du champ tant que la conversation affichée est en « Tout
// accepter » : c'est là qu'on tape la consigne qui sera exécutée sans question.
function syncLocalDangerBar(entries, state) {
  const bar = $('local-danger-bar');
  if (!bar) return;
  const on = entries.length > 0 && state.mode === 'unrestricted';
  bar.hidden = !on;
  if (!on) return;
  _localShortPathList($('local-danger-bar-roots'), localUnrestrictedRoots(entries));
  // Avec des commandes : « Tout accepter » les lance sans question, réseau
  // ouvert ; un seul bandeau le dit (pas celui du réseau en plus).
  const shell = localShellEntries(entries).length > 0;
  const verbs = $('local-danger-bar-verbs');
  if (verbs) verbs.textContent = shell ? 'écrit, committe, supprime et lance des commandes' : 'écrit, committe et supprime';
  const net = $('local-danger-bar-net');
  if (net) net.textContent = shell ? ', réseau ouvert' : '';
}

function onLocalDangerBarBack() {
  pickLocalMode(LOCAL_DEFAULT_MODE);
}
