// ── Carte d'approbation d'un serveur `local` (lot AY-2c) ─────────────────────
// Une question d'approbation du serveur `local` arrive comme toute élicitation
// (mcp-elicit.js) : un `message` autoportant et un choix `decision`. Le proxy
// joint au RÉSULTAT (`InputRequiredResult`) les données structurées de chaque
// question, sous `_meta["miaou/local"].questions.<clé>` (le schéma 2026-07-28
// d'une question embarquée n'a pas de `_meta`). Cette carte les met en forme :
// titre de l'opération, mode EFFECTIF, chemin, diff replié, fichiers, commits,
// avertissements, et un « Détail technique » replié (empreintes, commande,
// hooks), qui sert au texte de repli, pas à décider.
//
// Sans ces données (client legacy, proxy plus ancien, question d'une autre
// forme), la carte générique rend le `message` du serveur tel quel, avec une
// mention qui le dit. Contrat des champs : miaou-mcp-servers,
// docs/miaou-contract.md, « Carte d'approbation » ; forme figée par la
// maquette d'AY-2 (R8).

// Lignes de diff montrées avant « Afficher les n lignes suivantes ».
const LOCAL_CARD_DIFF_LINES = 14;

// Dernière ligne d'un diff que le serveur a coupé (`_cap_text`, `unified`).
const LOCAL_CARD_DIFF_CUT_RE = /^\[diff coupé à (\d+) caractères\]$/;

const LOCAL_CARD_TITLES = {
  edit: 'Modifier un fichier',
  move: 'Déplacer un fichier',
  delete: 'Supprimer un fichier',
  git_init: 'Créer un dépôt',
  git_add: 'Indexer des fichiers',
  git_commit: 'Commit',
  git_switch: 'Changer de branche',
  git_restore: 'Rétablir des fichiers (git restore)',
  git_push: 'Push',
  git_clone: 'Cloner un dépôt',
  bash: 'Lancer une commande',
};

// Ce qu'un accord « toujours » libère, au pluriel, pour la ligne qui l'explique.
const LOCAL_CARD_GRANT_NOUNS = {
  git_init: 'les créations de dépôt',
  git_add: 'les indexations',
  git_commit: 'les commits',
  git_switch: 'les changements de branche',
  git_restore: 'les git restore',
};

const LOCAL_CARD_FS_OPS = ['write', 'edit', 'move', 'delete'];

// ── Purs ──────────────────────────────────────────────────────────────────────

// Données de la carte d'une question, ou null. Seulement pour un outil servi
// par un serveur `local` : un autre upstream n'a aucun contrat sur cette clé.
function localQuestionCardOf(result, key) {
  const meta = result && result._meta;
  const block = meta && typeof meta === 'object' ? meta[MCP_LOCAL_META_KEY] : null;
  const qs = block && typeof block === 'object' ? block.questions : null;
  const card = qs && typeof qs === 'object' && !Array.isArray(qs) ? qs[key] : null;
  if (!card || typeof card !== 'object' || Array.isArray(card)) return null;
  return typeof card.operation === 'string' && card.operation ? card : null;
}

function _lcStr(v) { return typeof v === 'string' ? v : ''; }

// Rien d'invisible dans ce que l'humain approuve (relecture A5, même règle que
// `visible.py` du serveur) : caractère de contrôle, de direction (bidi), de
// largeur nulle → marque lisible `⟨U+202E⟩`. `oneLine` : un saut de ligne et une
// tabulation sont marqués aussi (nom de fichier, chemin, sujet de commit).
// Seconde relecture, n° 6 : aussi ce qui s'affiche vide ou se fond dans le mot
// voisin (U+00AD, CGJ, remplissages hangûl, braille vide, sélecteurs de variante,
// étiquettes) ; même liste que `visible.py` du serveur.
const LOCAL_HIDDEN_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
const LOCAL_HIDDEN_NAMES = { '\r': 'CR', '\u001b': 'ESC', '\u0000': 'NUL', '\u007f': 'DEL' };

function localVisible(s, oneLine) {
  let t = typeof s === 'string' ? s : '';
  if (oneLine) t = t.replace(/\n/g, '⟨LF⟩').replace(/\t/g, '⟨TAB⟩');
  return t.replace(LOCAL_HIDDEN_RE, ch => '⟨' + (LOCAL_HIDDEN_NAMES[ch]
    || 'U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')) + '⟩');
}

// Passe finale sur la vue : chaque texte venu du serveur (donc du modèle) rendu
// visible ; les textes de MIAOU n'ont rien à marquer, la passe les laisse tels
// quels.
function localVisibleView(view) {
  const one = s => localVisible(s, true);
  for (const s of view.sections) {
    if (s.kind === 'path') s.text = one(s.text);
    else if (s.kind === 'kv') s.rows = s.rows.map(r => [r[0], one(r[1])]);
    else if (s.kind === 'diff') s.lines = s.lines.map(l => localVisible(l));
    else if (s.kind === 'msg' || s.kind === 'cmd') s.text = localVisible(s.text);
    else if (s.kind === 'files') s.items = s.items.map(f => ({ status: one(f.status), path: one(f.path) }));
    else if (s.kind === 'commits') s.items = s.items.map(c => ({ sha: one(c.sha), subject: one(c.subject) }));
    else if (s.kind === 'warn') { s.codes = s.codes.map(one); s.text = one(s.text); }
    else if (s.kind === 'facts') s.rows.forEach(r => { r.parts = r.parts.map(p => Object.assign({}, p, { text: one(p.text) })); });
    else if (s.kind === 'hints') s.items = s.items.map(one);
    else if (s.kind === 'scope') s.repos = s.repos.map(one);
  }
  view.tech = view.tech.map(r => [r[0], localVisible(r[1])]);
  return view;
}
function _lcList(v) { return Array.isArray(v) ? v : []; }
function _lcStrList(v) { return _lcList(v).filter(x => typeof x === 'string' && x); }
function _lcQ(s) { return '« ' + s + ' »'; }

function _lcOctets(n) {
  const s = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return s + (n > 1 ? ' octets' : ' octet');
}

// Diff unifié → { lines, cut } : la notice de coupe du serveur devient une
// mention, pas une ligne de diff.
function localCardDiff(text) {
  const t = _lcStr(text).replace(/\n$/, '');
  if (!t) return null;
  const lines = t.split('\n');
  let cut = null;
  const m = lines[lines.length - 1].match(LOCAL_CARD_DIFF_CUT_RE);
  if (m) { lines.pop(); cut = Number(m[1]); }
  return { lines: lines, cut: cut };
}

// Nom du dernier composant d'un chemin (`/` ou `\`).
function _lcBase(p) {
  const s = String(p).replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) : s;
}
function _lcDir(p) {
  const s = String(p);
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i > 0 ? s.slice(0, i + 1) : s;
}

// Carte → vue : { title, icon, mode, sections, tech, why }. `convMode` : mode
// de la conversation (pour dire qu'un plafond de racine l'a ramené) ;
// `choices` : valeurs de choix réellement offertes (« Toujours » masqué quand
// MIAOU ne sait pas garder l'accord). Sections : { kind, … } —
//   path  { text }                  chemin en monospace
//   kv    { rows: [[clé, valeur]] }
//   diff  { lines, cut }
//   msg   { text }                  message de commit
//   files { items: [{ status, path }] }
//   commits { items: [{ sha, subject }], truncated }
//   warn  { lead, text, codes }     avertissement (ton « warning »)
//   note  { text }                  ligne discrète
//   cmd   { text }                  commande, en entier
//   facts { rows: [{ key, parts: [{ text, cls }] }] }   clé / valeur en texte
//   hints { items }                 avertissements consultatifs d'une commande
//   scope { repos }                 portée de « défaire » (vide : impossible)
//   unboxed { text }                commande sans bac à sable (AY-4), encadré ambre
// `whyWarn` : avertissement accolé à la ligne de « Toujours » (AY-4, F3).
function localQuestionView(card, convMode, choices) {
  const c = card || {};
  const op = _lcStr(c.operation);
  const mode = localModeRank(c.mode) >= 0 ? c.mode : null;
  const offered = Array.isArray(choices) ? choices : _lcStrList(c.choices);
  const sections = [];
  const tech = [];
  let prefix = null;
  let whyWarn = '';
  const kv = rows => sections.push({ kind: 'kv', rows: rows.filter(r => r[1]) });
  const warn = (lead, text, codes) => sections.push({ kind: 'warn', lead: lead, text: text || '', codes: codes || [] });
  const note = text => sections.push({ kind: 'note', text: text });
  // Diff coupé par le serveur : dit EN TÊTE de la carte (A5), pas seulement
  // sous le diff, que l'humain peut ne pas dérouler.
  const diff = text => {
    const d = localCardDiff(text);
    if (!d) return;
    if (d.cut) sections.unshift({ kind: 'warn', lead: 'Diff incomplet :', codes: [],
      text: 'le serveur n’en envoie que les ' + d.cut.toLocaleString('fr-FR') + ' premiers caractères ; la suite n’est pas montrée.' });
    sections.push(Object.assign({ kind: 'diff' }, d));
  };
  const command = _lcStrList(c.command);
  const repo = _lcStr(c.repository);

  // Un plafond de racine a ramené le mode de la conversation : c'est lui qui
  // pose la question, à dire avant tout le reste.
  const conv = normalizeLocalMode(convMode);
  const bounded = mode && localModeRank(mode) < localModeRank(conv);
  if (bounded) {
    warn('Racine plafonnée :', 'la conversation est en ' + _lcQ(localModeSpec(conv).name)
      + ', la racine touchée s’arrête à ' + _lcQ(localModeSpec(mode).name) + ' : d’où la question.');
  }

  let title = LOCAL_CARD_TITLES[op] || op;
  let why = '';
  const isFs = LOCAL_CARD_FS_OPS.indexOf(op) >= 0;
  if (isFs) {
    const paths = _lcStrList(c.paths);
    const before = typeof c.before_sha256 === 'string' && c.before_sha256 ? c.before_sha256 : null;
    const after = typeof c.after_sha256 === 'string' && c.after_sha256 ? c.after_sha256 : null;
    if (op === 'write') title = before ? 'Remplacer un fichier' : 'Créer un fichier';
    sections.push({ kind: 'path', text: op === 'move' && paths.length > 1 ? paths[0] + ' → ' + paths[1] : (paths[0] || '') });
    const dirs = _lcStrList(c.created_dirs);
    if (dirs.length) warn('Dossiers créés :', '', dirs);
    diff(c.diff);
    if (typeof c.size === 'number' && c.size >= 0) {
      note(op === 'write' && !before ? 'nouveau fichier · ' + _lcOctets(c.size)
        : _lcOctets(c.size) + (op === 'edit' ? ' après modification' : ' après écriture'));
    }
    tech.push(['SHA-256 avant', before || '(absent)']);
    if (op === 'write' || op === 'edit') tech.push(['SHA-256 après', after || '(absent)']);
    // Le mode en tient lieu, sauf quand un plafond l'interdit : le conseil
    // serait faux.
    if (!bounded) why = 'Pour ne plus être interrogé sur les fichiers : mode ' + _lcQ('Fichiers libres') + ' dans la pilule.';
  } else if (op === 'git_init') {
    kv([['Dossier', _lcStr(c.path)]]);
    if (_lcStr(c.nested_in)) warn('Dépôt imbriqué :', 'il sera créé à l’intérieur d’un dépôt existant.', [c.nested_in]);
  } else if (op === 'git_add') {
    kv([['Dépôt', repo], ['Demandé', _lcStrList(c.requested).join(', ')]]);
    // `{status, path}` comme un commit (lettre A, M ou D) ; un proxy d'avant
    // envoyait des chemins nus, gardés sans lettre.
    const files = _lcList(c.files).map(f => typeof f === 'string' ? { status: '', path: f }
      : f && typeof f.path === 'string' ? { status: typeof f.status === 'string' ? f.status : '', path: f.path } : null)
      .filter(f => f && f.path);
    if (files.length) sections.push({ kind: 'files', items: files });
    else note('Rien à indexer : déjà à jour.');
  } else if (op === 'git_commit') {
    kv([['Dépôt', repo], ['Branche', _lcStr(c.branch) || 'HEAD détachée']]);
    if (_lcStr(c.message)) sections.push({ kind: 'msg', text: c.message });
    const files = _lcList(c.files).filter(f => f && typeof f.path === 'string')
      .map(f => ({ status: typeof f.status === 'string' ? f.status : '', path: f.path }));
    if (files.length) sections.push({ kind: 'files', items: files });
    // Arbre de l'index au moment de la question (seconde relecture, n° 7) : le
    // serveur refuse un commit dont le contenu indexé a changé depuis.
    if (_lcStr(c.tree)) tech.push(['arbre indexé', c.tree]);
    const hooks = _lcStrList(c.hooks);
    // Confinés là où le bac à sable existe (`hooks_sandboxed`) : le commit se
    // traite alors comme les autres écritures git ; sinon, sans confinement.
    const confined = c.hooks_sandboxed === true;
    if (hooks.length) {
      warn((hooks.length > 1 ? hooks.length + ' hooks s’exécuteront' : 'Un hook s’exécutera')
        + (confined ? (hooks.length > 1 ? ', confinés' : ', confiné') + ' dans le bac à sable :' : ', sans confinement :'),
        c.hooks_in_worktree === true
          ? 'ils sont lus dans l’arbre de travail (' + _lcDir(hooks[0]) + ') : le modèle a pu les écrire.'
          : '', hooks.map(_lcBase));
      tech.push(['hooks', hooks.join(', ')]);
    } else {
      note('Aucun hook ne s’exécutera.');
    }
  } else if (op === 'git_switch') {
    kv([['Dépôt', repo], ['De', _lcStr(c.from) || 'HEAD détachée'], ['Vers', _lcStr(c.to) + (c.create === true ? ' (nouvelle branche)' : '')]]);
  } else if (op === 'git_restore') {
    kv([['Dépôt', repo], ['Fichiers', _lcStrList(c.paths).join(', ')]]);
    if (c.staged === true) note('Retirés de l’index seulement : l’arbre de travail est gardé.');
    else if (_lcStr(c.lost_diff)) { warn('Modifications non commitées perdues :', ''); diff(c.lost_diff); }
  } else if (op === 'git_push') {
    const url = _lcStr(c.url);
    kv([['Dépôt', repo], ['Vers', _lcStr(c.remote) + (url ? ' · ' + url : '')],
      ['Branche', _lcStr(c.branch) + (c.full_history === true ? ' (pas encore suivie sur ce remote)' : '')]]);
    if (c.full_history === true) warn('Historique complet :', 'la branche n’a pas de suivi sur ce remote, tout son historique est listé et peut partir.');
    const commits = _lcList(c.commits).filter(x => x && typeof x.sha === 'string')
      .map(x => ({ sha: x.sha, subject: typeof x.subject === 'string' ? x.subject : '' }));
    if (commits.length) {
      note(c.commits_truncated === true ? 'Commits qui partiront :'
        : (commits.length > 1 ? commits.length + ' commits partiront :' : 'Un commit partira :'));
      sections.push({ kind: 'commits', items: commits, truncated: c.commits_truncated === true });
    } else {
      note('Aucun commit à envoyer.');
    }
    why = 'Sortie du poste, irréversible : toujours une question, même en ' + _lcQ('Tout accepter') + '. Pas d’instantané à restaurer.';
  } else if (op === 'git_clone') {
    kv([['Depuis', _lcStr(c.url)], ['Dans', _lcStr(c.path)]]);
    why = 'Entrée depuis l’extérieur : toujours une question.';
  } else if (op === 'bash') {
    // Commande : commande en entier, dossier, bac à sable et réseau,
    // écriture permise, avertissements CONSULTATIFS du serveur (ils ne
    // décident rien), portée de « défaire ».
    const cmd = _lcStr(c.command);
    const sb = c.sandbox && typeof c.sandbox === 'object' ? c.sandbox : {};
    const netOpen = sb.network === 'open';
    // Sans bac à sable (AY-4, F4) : `fallback` sur la carte, réseau ouvert.
    const fallback = _lcStr(sb.fallback);
    const unboxed = !!fallback;
    const nst = unboxed ? localNoSandboxTexts(fallback) : null;
    sections.push({ kind: 'cmd', text: cmd });
    const rows = [{ key: 'Dossier', parts: [{ text: _lcStr(c.cwd), cls: 'code' }] }];
    const sbParts = [{ text: (unboxed ? nst.cardKind : localSandboxKindLabel(_lcStr(sb.kind) || null)) + ' · ', cls: '' }];
    sbParts.push(netOpen ? { text: 'réseau ouvert', cls: 'net' } : { text: 'réseau coupé', cls: '' });
    rows.push({ key: 'Bac à sable', parts: sbParts });
    rows.push({ key: 'Écriture', parts: [{ text: mode === 'read-only' ? 'aucune (lecture seule)'
      : (nst && nst.cardWrite) || 'racines et dossier de travail de la conversation', cls: '' }] });
    sections.push({ kind: 'facts', rows: rows });
    if (unboxed) sections.push({ kind: 'unboxed', text: nst.cardSentence });
    const hints = _lcStrList(c.warnings);
    if (hints.length) sections.push({ kind: 'hints', items: hints });
    sections.push({ kind: 'scope', repos: _lcStrList(c.checkpoint_scope) });
    tech.push(['commande', cmd]);
    if (offered.indexOf('conversation') >= 0) {
      why = localPrefixWhy(null, null, netOpen);
      // Sans bac à sable, l'accord vaut « Tout accepter » pour ce que le
      // modèle écrit dans le projet (F3 (e)) : dit à côté de « Toujours ».
      if (unboxed) whyWarn = nst.grantWarn;
      // Accord par préfixe (E13) : offert derrière « élargir… » quand le
      // serveur publie les mots de la commande et une coupe possible.
      prefix = localCardPrefix(c);
      if (prefix) {
        prefix.netOpen = netOpen;
        prefix.command = cmd;
        prefix.unboxed = unboxed;
        prefix.fallback = fallback;
      }
    }
  }
  if (command.length) tech.push(['commande', command.join(' ')]);

  if (op.indexOf('git_') === 0 && op !== 'git_push' && op !== 'git_clone') {
    if (offered.indexOf('conversation') >= 0) {
      why = _lcQ('Toujours') + ' : ' + (LOCAL_CARD_GRANT_NOUNS[op] || 'les gestes du même type')
        + ' suivants de cette conversation ne demanderont plus'
        + (op === 'git_commit' && c.hooks_sandboxed !== true ? ', tant qu’aucun hook ne s’en mêle' : '') + '. Retirable dans la pilule.';
    } else if (op === 'git_commit' && _lcStrList(c.hooks).length && _lcStrList(c.choices).indexOf('conversation') < 0) {
      why = 'Un commit qui lance un hook se demande toujours (hors ' + _lcQ('Tout accepter') + ') : pas de ' + _lcQ('Toujours') + ' ici.';
    }
  }
  return localVisibleView({
    prefix: prefix,
    title: title,
    icon: isFs ? 'folder' : op === 'bash' ? 'terminal' : 'branch',
    mode: mode ? localModeSpec(mode).name : null,
    sections: sections,
    tech: tech,
    why: why,
    whyWarn: whyWarn,
  });
}

// Avertissement accolé à la ligne de « Toujours » (`whyEl`), après le lien.
function appendLocalWhyWarn(whyEl, text) {
  if (!whyEl || !text) return;
  whyEl.appendChild(_lcEl('span', 'lq-why-warn', text));
}

// ── Accord par préfixe (E13) ──────────────────────────────────────────────────

// Ligne sous les boutons : portée de « Toujours » pour la coupe `cut` (null =
// accord exact, le défaut).
function localPrefixWhy(cut, words, netOpen) {
  const net = netOpen ? ', réseau ouvert (l’accord vaut aussi réseau coupé)' : '';
  if (!cut || !words || cut >= words.length) {
    return '« Toujours » : cette commande exacte, dans ce dossier' + net
      + ' ; toute autre commande redemandera. Retirable dans la pilule.';
  }
  return '« Toujours » : toute commande commençant par ' + localWordsText(words.slice(0, cut))
    + ', dans ce dossier, quels qu’en soient les arguments' + net + '. Retirable dans la pilule.';
}

// Encadré « Portée de l'accord », seulement pour un préfixe : arguments libres,
// et développements de bash quand la commande en porte. Les coupes sur un
// lanceur générique ne sont pas offertes (grisées) : rien à en dire ici.
// `fallback` : filet d'une commande sans bac à sable (AY-4), qui ne s'applique donc pas, et
// l'avertissement de F3 répété.
function localPrefixHints(command, cut, words, fallback) {
  if (!cut || !words || cut >= words.length) return [];
  const out = ['Les arguments restent libres, options qui chargent du code comprises (pytest -p, -c) ; '
    + (fallback ? 'aucun bac à sable ne s’applique ici.' : 'le bac à sable, lui, s’applique toujours.')];
  if (fallback) out.push(localNoSandboxTexts(fallback).grantWarn);
  if (/[~{*?[]/.test(String(command || ''))) {
    out.push('bash développe ~, {a,b} et les motifs * ? [ ] : les arguments lancés peuvent différer du texte affiché.');
  }
  return out;
}

// Aide sous les mots : le geste, et pourquoi les premiers sont grisés.
function localPrefixHelp(words, min) {
  let t = 'Portée de « Toujours » : cliquer sur un mot pour accorder toutes les commandes qui commencent ainsi ; le dernier mot = la commande exacte.';
  if (min > 1) {
    t += ' Mots grisés : ' + localWordsText(words.slice(0, min - 1))
      + ' lance n’importe quel programme, la coupe va au moins jusqu’à « ' + localVisible(words[min - 1], true) + ' ».';
  }
  return t;
}

// Carte élargie : le bloc de commande devient des mots cliquables, la ligne
// « Toujours » dit la portée, l'encadré ambre s'ajoute pour un préfixe. La
// coupe choisie vit dans `q.grant.cut` (null = exact), que mcp-elicit.js relit
// à la réponse « Toujours ». `cardEl` : la carte ; `whyEl` : la ligne sous les
// boutons. Repli : bloc remis et accord exact.
function wireLocalPrefix(q, view, cardEl, whyEl) {
  const p = view && view.prefix;
  if (!p || !q || !q.grant || !cardEl || !whyEl) return;
  const pre = cardEl.querySelector('.lq-cmd');
  if (!pre) return;
  const state = { open: false, cut: p.words.length };
  let box = null;
  let hints = null;
  const render = () => {
    const cut = state.open && state.cut < p.words.length ? state.cut : null;
    q.grant.cut = cut;
    whyEl.textContent = localPrefixWhy(cut, p.words, p.netOpen) + ' ';
    const link = _lcEl('button', 'lq-widen', state.open ? 'revenir à la commande exacte' : 'élargir…');
    link.type = 'button';
    link.addEventListener('click', () => {
      state.open = !state.open;
      state.cut = p.words.length;
      render();
      const first = state.open && box ? box.querySelector('button:not(:disabled)') : null;
      (first || link).focus();
    });
    whyEl.appendChild(link);
    appendLocalWhyWarn(whyEl, view.whyWarn);
    pre.hidden = state.open;
    if (box) { box.remove(); box = null; }
    if (hints) { hints.remove(); hints = null; }
    if (!state.open) return;
    box = _lcEl('div', 'lq-words-box');
    const row = _lcEl('div', 'lq-words');
    p.words.forEach((w, i) => {
      // Mot d'une commande du modèle : rendu visible (A5), comme le bloc qu'il
      // remplace ; `p.words` reste intact pour l'accord (seconde relecture, n° 2).
      const b = _lcEl('button', i < state.cut ? 'on' : null, localVisible(w, true));
      b.type = 'button';
      b.disabled = i + 1 < p.min;
      b.addEventListener('click', () => {
        state.cut = i + 1;
        render();
        const again = box && box.querySelectorAll('.lq-words button')[i];
        if (again) again.focus();
      });
      row.appendChild(b);
    });
    box.appendChild(row);
    box.appendChild(_lcEl('div', 'lq-words-help', localPrefixHelp(p.words, p.min)));
    pre.after(box);
    const items = localPrefixHints(p.command, cut, p.words, p.fallback);
    if (items.length) {
      hints = _lcEl('div', 'lq-hints lq-amber');
      hints.appendChild(_lcEl('span', 'lq-hints-title', 'Portée de l’accord'));
      const ul = _lcEl('ul');
      for (const h of items) ul.appendChild(_lcEl('li', null, h));
      hints.appendChild(ul);
      const scope = cardEl.querySelector('.lq-scope');
      if (scope) scope.after(hints); else box.after(hints);
    }
  };
  render();
}

// Ce que contient le « Détail technique », nommé dans son libellé.
function localTechHint(tech) {
  const kinds = [];
  for (const row of tech || []) {
    const k = row[0];
    const w = k.indexOf('SHA-256') === 0 || k === 'arbre indexé' ? 'empreintes' : k === 'commande' ? 'commande' : k === 'hooks' ? 'hooks' : null;
    if (w && kinds.indexOf(w) < 0) kinds.push(w);
  }
  return kinds.join(', ');
}

// ── Surface ───────────────────────────────────────────────────────────────────

// Terminal : une commande (glyphe de la maquette d'AY-3b).
const LOCAL_TERMINAL_ICON = '<svg class="local-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>';
const LOCAL_BRANCH_ICON = '<svg class="local-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7"/><path d="M18 10.5c0 4-6 3-11 6"/></svg>';

function _lcEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

function _lcCodes(parent, codes) {
  codes.forEach((s, i) => {
    if (i) parent.appendChild(document.createTextNode(', '));
    parent.appendChild(_lcEl('code', null, s));
  });
}

// Lignes rendues par buildDiffRowEls (ui.js), le rendu des blocs ```diff du
// fil : numéros, signes, en-têtes fondus ; la ligne du fichier est omise quand
// il est seul, son chemin étant déjà en tête de carte.
function buildLocalDiffEl(d) {
  const box = _lcEl('div', 'lq-diff');
  const body = _lcEl('div', 'lq-diff-body');
  const rows = _lcEl('div', 'diff-rows');
  body.appendChild(rows);
  box.appendChild(body);
  const parsed = parseUnifiedDiff(d.lines.join('\n'));   // texte d'un fichier
  const built = parsed ? buildDiffRowEls(parsed, { hideLoneFile: true }) : { els: [], width: 0 };
  if (built.width) rows.style.setProperty('--diff-w', built.width);
  const hidden = [];
  built.els.forEach((ln, i) => {
    if (i >= LOCAL_CARD_DIFF_LINES) { ln.hidden = true; hidden.push(ln); }
    rows.appendChild(ln);
  });
  if (hidden.length) {
    const more = _lcEl('button', 'lq-diff-more', 'Afficher les ' + hidden.length + ' ligne' + (hidden.length > 1 ? 's' : '') + ' suivante' + (hidden.length > 1 ? 's' : ''));
    more.type = 'button';
    more.addEventListener('click', () => { for (const n of hidden) n.hidden = false; more.remove(); });
    box.appendChild(more);
  }
  if (d.cut) box.appendChild(_lcEl('div', 'lq-diff-cut', 'Diff coupé à ' + d.cut.toLocaleString('fr-FR') + ' caractères par le serveur : le reste n’est pas montré.'));
  return box;
}

// En-tête et corps de la carte (les boutons restent à mcp-elicit.js).
function buildLocalCardParts(q, view) {
  const head = _lcEl('div', 'mcp-q-head');
  const icon = _lcEl('span', 'mcp-q-icon');
  icon.innerHTML = view.icon === 'folder' ? LOCAL_FOLDER_ICON
    : view.icon === 'terminal' ? LOCAL_TERMINAL_ICON : LOCAL_BRANCH_ICON;   // SVG statique author-controlled
  head.appendChild(icon);
  head.appendChild(_lcEl('span', 'mcp-q-title', view.title));
  const chip = _lcEl('span', 'mcp-q-chip', q.asker + (view.mode ? ' · mode ' : ''));
  if (view.mode) chip.appendChild(_lcEl('b', null, view.mode));
  head.appendChild(chip);

  const body = document.createDocumentFragment();
  for (const s of view.sections) {
    if (s.kind === 'path') body.appendChild(_lcEl('div', 'lq-path', s.text));
    else if (s.kind === 'kv') {
      if (!s.rows.length) continue;
      const dl = _lcEl('dl', 'lq-kv');
      for (const r of s.rows) {
        dl.appendChild(_lcEl('dt', null, r[0]));
        const dd = _lcEl('dd');
        dd.appendChild(_lcEl('code', null, r[1]));
        dl.appendChild(dd);
      }
      body.appendChild(dl);
    } else if (s.kind === 'diff') body.appendChild(buildLocalDiffEl(s));
    else if (s.kind === 'msg') body.appendChild(_lcEl('pre', 'lq-msg', s.text));
    else if (s.kind === 'files') {
      const ul = _lcEl('ul', 'lq-files');
      for (const f of s.items) {
        const li = _lcEl('li');
        const st = f.status.trim().charAt(0);
        li.appendChild(_lcEl('span', 'st' + (st ? ' st-' + st : ''), st || '·'));
        li.appendChild(document.createTextNode(f.path));
        ul.appendChild(li);
      }
      body.appendChild(ul);
    } else if (s.kind === 'commits') {
      const ul = _lcEl('ul', 'lq-commits');
      for (const c of s.items) {
        const li = _lcEl('li');
        li.appendChild(_lcEl('code', null, c.sha));
        li.appendChild(document.createTextNode(c.subject));
        ul.appendChild(li);
      }
      body.appendChild(ul);
      if (s.truncated) body.appendChild(_lcEl('div', 'lq-note', '… et d’autres encore : 40 commits montrés au plus.'));
    } else if (s.kind === 'warn') {
      const w = _lcEl('div', 'lq-warn');
      w.appendChild(_lcEl('b', null, s.lead));
      if (s.codes.length) { w.appendChild(document.createTextNode(' ')); _lcCodes(w, s.codes); }
      if (s.text) {
        if (s.codes.length) w.appendChild(document.createElement('br'));
        else w.appendChild(document.createTextNode(' '));
        w.appendChild(document.createTextNode(s.text));
      }
      body.appendChild(w);
    } else if (s.kind === 'note') body.appendChild(_lcEl('div', 'lq-note', s.text));
    else if (s.kind === 'unboxed') {
      const box = _lcEl('div', 'lq-hints lq-amber lq-unboxed');
      const ul = _lcEl('ul');
      ul.appendChild(_lcEl('li', null, s.text));
      box.appendChild(ul);
      body.appendChild(box);
    } else if (s.kind === 'cmd') body.appendChild(_lcEl('pre', 'lq-msg lq-cmd', s.text));   // commande du modèle
    else if (s.kind === 'facts') {
      const dl = _lcEl('dl', 'lq-kv');
      for (const r of s.rows) {
        dl.appendChild(_lcEl('dt', null, r.key));
        const dd = _lcEl('dd');
        for (const part of r.parts) {
          dd.appendChild(_lcEl(part.cls === 'code' ? 'code' : 'span', part.cls === 'net' ? 'lq-net-on' : null, part.text));
        }
        dl.appendChild(dd);
      }
      body.appendChild(dl);
    } else if (s.kind === 'hints') {
      const box = _lcEl('div', 'lq-hints');
      box.appendChild(_lcEl('span', 'lq-hints-title', 'À savoir (indicatif, ne décide rien)'));
      const ul = _lcEl('ul');
      for (const h of s.items) ul.appendChild(_lcEl('li', null, h));   // texte du serveur
      box.appendChild(ul);
      body.appendChild(box);
    } else if (s.kind === 'scope') {
      const box = _lcEl('div', 'lq-scope' + (s.repos.length ? '' : ' lq-scope-none'));
      if (s.repos.length) {
        box.appendChild(document.createTextNode('Défaire possible ensuite : ' + (s.repos.length > 1 ? 'dépôts ' : 'dépôt ')));
        _lcCodes(box, s.repos);
        box.appendChild(document.createTextNode(' seulement ; ailleurs, rien de récupérable.'));
      } else {
        box.textContent = 'Défaire impossible : le dossier n’est dans aucun dépôt git.';
      }
      body.appendChild(box);
    }
  }
  if (view.tech.length) {
    const det = _lcEl('details', 'lq-tech');
    const sum = _lcEl('summary', null, 'Détail technique (' + localTechHint(view.tech) + ')');
    const chev = _lcEl('span', 'mcp-chevron');
    chev.innerHTML = ICON_CHEVRON_DOWN;   // SVG statique author-controlled
    sum.appendChild(chev);
    det.appendChild(sum);
    det.addEventListener('toggle', () => chev.classList.toggle('open', det.open));
    const dl = _lcEl('dl', 'lq-kv');
    for (const r of view.tech) {
      dl.appendChild(_lcEl('dt', null, r[0]));
      const dd = _lcEl('dd');
      dd.appendChild(_lcEl('code', null, r[1]));
      dl.appendChild(dd);
    }
    det.appendChild(dl);
    body.appendChild(det);
  }
  return { head: head, body: body };
}
