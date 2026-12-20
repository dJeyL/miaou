// ── Défaire / refaire une écriture d'un serveur `local` (lot AY-2d) ──────────
// Le serveur `local` prend un instantané avant chaque écriture et rend son
// jeton dans le `_meta["miaou/local"]` du résultat (`checkpoint`), avec la
// portée qu'une restauration toucherait (`repositories` pour une écriture de
// fichier, `repository` pour une écriture git, `paths`). MIAOU garde ces champs
// sur l'ack (`localWrite`) et offre « défaire » : `miaou/local/restore` remet
// l'arbre de travail ENTIER du dépôt dans l'état d'avant l'appel (hors dépôt :
// les fichiers copiés) et rend un jeton `undo`, qui sert à « refaire ».
//
// Offert sur les écritures de fichier, `git_restore` et les commandes (`bash`,
// dans un dépôt seulement : hors dépôt, rien n'est récupérable) : la
// restauration ne touche ni l'index ni HEAD, donc « défaire » un add ou un
// commit promettrait ce qui n'arrive pas (maquette AY-2, décision 7).
//
// Une commande porte aussi, sur son ack, son code de sortie et ce que le bac à
// sable a refusé ou défait (`localShell`, marques en queue d'ack).
//
// Règle du dernier geste : le bilan « défait » et son « refaire » ne valent
// que tant qu'aucun geste plus récent n'a touché la même portée — une autre
// restauration (ou un refaire), ou une écriture du modèle (D4). L'ack retrouve
// alors son « défaire ». Portée de la règle : les acks de la CONVERSATION ;
// une restauration faite d'une autre conversation sur le même dépôt n'y est
// pas vue, ni une modification à la main (décision du 2026-12-12).
//
// Jamais pendant une génération de la conversation (ni donc pendant une
// question ouverte) : ce serait restaurer l'arbre sous un modèle qui écrit.
// Jamais dans le fil d'un agent (vue en lecture seule). Après un geste, une
// ligne éphémère dans `<miaou_context>` au tour suivant le dit au modèle.
// Contrat : miaou-mcp-servers, docs/miaou-contract.md, `miaou/local/restore`.

const MCP_LOCAL_RESTORE_METHOD = 'miaou/local/restore';

// Opérations dont l'ack offre « défaire ».
const LOCAL_UNDOABLE_OPS = ['write', 'edit', 'move', 'delete', 'git_restore', 'bash'];

// Gestes que le bac à sable a DÉFAITS après une commande (et non refusés) : un
// dépôt git créé, un lien vers les dossiers de travail. Marque à part.
const LOCAL_SHELL_UNDONE_OPS = ['git-dir-created', 'link-to-workdir'];

// Opérations refusées (journal de Seatbelt) en français ; une opération
// inconnue est montrée telle quelle.
const LOCAL_SHELL_OP_LABELS = {
  'file-read-data': 'lecture',
  'file-read-metadata': 'lecture (attributs)',
  'file-write-create': 'création de fichier',
  'file-write-data': 'écriture',
  'file-write-unlink': 'suppression',
  'file-write-mode': 'changement de droits',
  'file-write-flags': 'changement d’attributs',
  'file-write-xattr': 'écriture d’attributs',
  'file-link': 'lien',
  'file-ioctl': 'contrôle de fichier',
  'network-outbound': 'connexion sortante',
  'network-bind': 'écoute réseau',
  'mach-lookup': 'service du système',
  'process-exec': 'lancement de programme',
  'signal': 'signal',
  'sysctl-write': 'réglage du système',
  'git-dir-created': 'dépôt git créé, défait',
  'link-to-workdir': 'lien retiré',
};

// Exemples rendus par le serveur au plus (`DENIAL_SAMPLES`).
const LOCAL_SHELL_SAMPLES_MAX = 5;

// ── Purs ──────────────────────────────────────────────────────────────────────

function _lrStrings(list) {
  const out = [];
  for (const v of Array.isArray(list) ? list : []) if (typeof v === 'string' && v && out.indexOf(v) < 0) out.push(v);
  return out;
}

// Écritures de fichiers dont le résultat joint un diff (`_meta`, clé `diff`).
const LOCAL_DIFF_OPS = ['write', 'edit', 'move', 'delete'];
// Plafond de garde : le serveur borne ce diff à 64 000 caractères, notice de
// coupe comprise. Au-delà, le serveur ne tient pas le contrat : rien n'est
// gardé plutôt qu'un diff tronqué sans notice.
const LOCAL_DIFF_MAX = 80000;

// `_meta` du résultat d'une écriture de fichier → champ d'ack `localDiff` : le
// diff unifié que le serveur joint, ou null. Persisté sur l'ack pour
// l'inspecteur d'appel ; jamais émis au modèle, qui a le texte du résultat.
function localDiffOf(meta, toolName) {
  const block = meta && typeof meta === 'object' ? meta[MCP_LOCAL_META_KEY] : null;
  if (!block || typeof block !== 'object') return null;
  if (LOCAL_DIFF_OPS.indexOf(localOperationOf(toolName)) < 0) return null;
  const d = block.diff;
  return typeof d === 'string' && d && d.length <= LOCAL_DIFF_MAX ? d : null;
}

// Texte du résultat de `git_diff` → { header, diff, notes } : la ligne d'en-tête
// du serveur (dépôt, sens du diff, nombre de lignes), le diff lui-même, et les
// notices de pagination `[…]` qui le suivent. Séparés pour que l'inspecteur
// rende le diff seul en diff lisible : une notice collée après un hunk coupé
// par la pagination passerait pour une ligne hors compte et effacerait les
// numéros de ligne.
function localGitDiffParts(text) {
  const lines = String(text == null ? '' : text).replace(/\n$/, '').split('\n');
  const header = lines.length > 1 ? lines.shift() : '';
  const notes = [];
  while (lines.length && /^\[.*\]$/.test(lines[lines.length - 1])) notes.unshift(lines.pop());
  return { header: header, diff: lines.join('\n'), notes: notes };
}

// `_meta` du résultat d'un appel vers un serveur `local` → champ d'ack
// `localWrite`, ou null si ce n'est pas une écriture (pas de clé `checkpoint`).
// `toolName` : `<upstream>__<opération>` (nom côté carte MCP, sans la carte).
function localWriteOf(meta, toolName) {
  const block = meta && typeof meta === 'object' ? meta[MCP_LOCAL_META_KEY] : null;
  if (!block || typeof block !== 'object' || !Object.prototype.hasOwnProperty.call(block, 'checkpoint')) return null;
  const upstream = localUpstreamOf(toolName);
  if (!upstream) return null;
  const repos = Array.isArray(block.repositories) ? _lrStrings(block.repositories)
    : (typeof block.repository === 'string' && block.repository ? [block.repository] : []);
  const out = {
    upstream: upstream,
    op: localOperationOf(toolName),
    checkpoint: typeof block.checkpoint === 'string' && block.checkpoint ? block.checkpoint : null,
    repos: repos,
    paths: _lrStrings(block.paths),
  };
  // Commande : nommée dans la ligne au modèle après un « défaire ».
  if (out.op === 'bash' && typeof block.command === 'string' && block.command) out.command = block.command;
  return out;
}

// `_meta` du résultat d'une commande (`bash`) → champ d'ack `localShell` :
// `{ exitCode, network, denied, undone }`, ou null pour un autre outil.
// `exitCode` : entier (négatif : tuée par ce signal), null : tuée à
// l'échéance. `denied` : `{ count, samples }` des accès refusés observés, null
// si aucun (absent ne veut pas dire « rien de bloqué », jamais `count: 0`) ;
// `undone` : dépôts créés puis défaits, liens retirés (`count` : leur nombre,
// `samples` : ceux qui sont nommés). Le serveur range les deux dans `blocked`,
// refus D'ABORD : un geste défait parmi les exemples dit que tous les refus
// le précèdent, donc qu'ils sont tous nommés, et que le reste est défait.
// Sans geste défait parmi les exemples, le reste est compté en refus (un
// geste défait au-delà des exemples n'y est pas distinguable).
function localShellOf(meta, toolName) {
  if (localOperationOf(toolName) !== 'bash') return null;
  const block = meta && typeof meta === 'object' ? meta[MCP_LOCAL_META_KEY] : null;
  if (!block || typeof block !== 'object' || block.operation !== 'bash') return null;
  const ex = block.exit_code;
  const out = {
    exitCode: typeof ex === 'number' && Number.isInteger(ex) ? ex : null,
    network: block.network === 'open' ? 'open' : 'closed',
    denied: null,
    undone: null,
  };
  const b = block.blocked;
  if (b && typeof b === 'object' && typeof b.count === 'number' && b.count > 0) {
    const samples = (Array.isArray(b.samples) ? b.samples : [])
      .filter(x => x && typeof x.operation === 'string' && typeof x.target === 'string')
      .slice(0, LOCAL_SHELL_SAMPLES_MAX)
      .map(x => ({ operation: x.operation, target: x.target }));
    const denied = samples.filter(x => LOCAL_SHELL_UNDONE_OPS.indexOf(x.operation) < 0);
    const undone = samples.filter(x => LOCAL_SHELL_UNDONE_OPS.indexOf(x.operation) >= 0);
    const total = Math.max(Math.floor(b.count), samples.length);
    const deniedCount = undone.length ? denied.length : total;
    if (deniedCount > 0) out.denied = { count: deniedCount, samples: denied };
    if (undone.length) out.undone = { count: total - deniedCount, samples: undone };
  }
  return out;
}

// Queue d'ack d'une commande : `{ text, error }` du code de sortie, plus `tip`
// pour un signal : la valeur brute du serveur (négative) reste lisible au survol.
// Un code négatif au-delà des numéros de signal POSIX vient d'un serveur
// Windows : un NTSTATUS (0xC0000142…) que Python rend signé, jamais un signal.
const LOCAL_SHELL_SIGNAL_MAX = 64;
function localShellExitText(shell) {
  const c = shell && shell.exitCode;
  if (c === null || c === undefined) return { text: 'délai dépassé', error: true };
  if (c < -LOCAL_SHELL_SIGNAL_MAX) {
    const hex = '0x' + (c >>> 0).toString(16).toUpperCase().padStart(8, '0');
    return { text: 'code ' + hex, error: true, tip: 'Code de sortie ' + c + ' : statut Windows ' + hex + ' (le programme s’est arrêté sur une erreur du système)' };
  }
  if (c < 0) return { text: 'signal ' + (-c), error: true, tip: 'Code de sortie ' + c + ' : commande tuée par le signal ' + (-c) };
  return { text: 'code ' + c, error: c !== 0 };
}

function localShellOpLabel(op) {
  return Object.prototype.hasOwnProperty.call(LOCAL_SHELL_OP_LABELS, op) ? LOCAL_SHELL_OP_LABELS[op] : op;
}

function _lrUnder(path, dir) {
  return path === dir || path.indexOf(dir.charAt(dir.length - 1) === '/' ? dir : dir + '/') === 0;
}

// Deux portées se recouvrent-elles ? Même dépôt, même chemin, ou chemin de
// l'une dans un dépôt de l'autre. Même upstream exigé : deux serveurs `local`
// n'ont pas les mêmes instantanés (mais un même dépôt servi par deux serveurs
// se recouvre bien sur le disque — on reste prudent : les chemins suffisent).
function localScopesOverlap(a, b) {
  if (!a || !b) return false;
  for (const r of a.repos) if (b.repos.indexOf(r) >= 0) return true;
  for (const p of a.paths) {
    if (b.paths.indexOf(p) >= 0) return true;
    for (const r of b.repos) if (_lrUnder(p, r)) return true;
  }
  for (const p of b.paths) for (const r of a.repos) if (_lrUnder(p, r)) return true;
  return false;
}

// Gestes d'un fil sur des portées `local` : chaque écriture (à son `ts`) et
// chaque restauration ou refaire (à son `localRestore.at`).
function _lrGestures(thread) {
  const out = [];
  for (const m of Array.isArray(thread) ? thread : []) {
    if (!m || !isAckRole(m.role) || !m.localWrite) continue;
    if (typeof m.ts === 'number') out.push({ at: m.ts, entry: m });
    const r = m.localRestore;
    if (r && typeof r.at === 'number') out.push({ at: r.at, entry: m });
  }
  return out;
}

// Le bilan « défait » de cet ack est-il périmé par un geste plus récent sur
// une portée qui recouvre la sienne ?
function _lrUndoneIsStale(entry, gestures) {
  const r = entry.localRestore;
  for (const g of gestures) {
    if (g.entry === entry || g.at <= r.at) continue;
    if (localScopesOverlap(g.entry.localWrite, entry.localWrite)) return true;
  }
  return false;
}

// Acks dont le bilan « défait » est périmé (règle du dernier geste).
function localStaleRestores(thread) {
  const gestures = _lrGestures(thread);
  const out = [];
  for (const g of gestures) {
    const r = g.entry.localRestore;
    if (r && r.state === 'undone' && g.at === r.at && _lrUndoneIsStale(g.entry, gestures)) out.push(g.entry);
  }
  return out;
}

// Retire du fil les bilans « défait » périmés (un `redone` reste : il date le
// geste, qui périme les bilans plus anciens). En place ; rend le nombre d'acks
// touchés. Appelée aux points d'écriture du fil
// (persistGeneration, geste de restauration) : l'état PERSISTÉ est donc celui
// qu'affichent l'écran et les exports.
function settleLocalRestores(thread) {
  let n = 0;
  for (const m of localStaleRestores(thread)) { delete m.localRestore; n++; }
  return n;
}

// Vue de l'affordance d'un ack dans son fil, ou null (rien à offrir) :
// `{ state: 'ready' | 'undone', restored, removed, canRedo, commitFollows }`.
// `commitFollows` : un commit du même dépôt a suivi l'appel (avertissement de
// la confirmation, maquette AY-2 option (a)).
function localRestoreView(thread, entry) {
  const lw = entry && entry.localWrite;
  if (!lw || LOCAL_UNDOABLE_OPS.indexOf(lw.op) < 0 || !lw.checkpoint) return null;
  // Commande hors dépôt : rien n'a été instantané qu'on puisse remettre.
  if (lw.op === 'bash' && !lw.repos.length) return null;
  const list = Array.isArray(thread) ? thread : [];
  const gestures = _lrGestures(list);
  const r = entry.localRestore;
  const undone = !!(r && r.state === 'undone' && typeof r.at === 'number' && !_lrUndoneIsStale(entry, gestures));
  let commitFollows = false;
  const i = list.indexOf(entry);
  if (i >= 0) {
    for (let k = i + 1; k < list.length; k++) {
      const m = list[k];
      if (m && isAckRole(m.role) && m.localWrite && m.localWrite.op === 'git_commit'
        && localScopesOverlap(m.localWrite, lw)) { commitFollows = true; break; }
    }
  }
  const n = v => (typeof v === 'number' && v >= 0 ? v : 0);
  return {
    state: undone ? 'undone' : 'ready',
    restored: undone ? n(r.restored) : 0,
    removed: undone ? n(r.removed) : 0,
    canRedo: undone && typeof r.undo === 'string' && !!r.undo,
    commitFollows: commitFollows,
  };
}

function _lrPlural(n, one, many) { return n + ' ' + (n > 1 ? many : one); }

// « défait · 3 fichiers remis, 1 supprimé ». `counts` : une vue
// (localRestoreView) ou un `localRestore` d'ack (exports).
function localRestoreDoneText(counts) {
  const c = counts || {};
  const n = v => (typeof v === 'number' && v > 0 ? v : 0);
  const parts = [];
  if (n(c.restored)) parts.push(_lrPlural(c.restored, 'fichier remis', 'fichiers remis'));
  if (n(c.removed)) parts.push(_lrPlural(c.removed, 'supprimé', 'supprimés'));
  return 'défait · ' + (parts.length ? parts.join(', ') : 'rien à remettre');
}

// Texte de la confirmation en ligne : `{ parts, warning }`, `parts` en
// segments `{ text, style }` (style '', 'b' ou 'code') que le rendu pose en
// texte seul — les chemins viennent du serveur. Dans un dépôt, l'arbre ENTIER
// revient ; hors dépôt, les fichiers de l'appel seulement. `warning` :
// `{ head, text }` quand un commit du même dépôt a suivi, sinon null.
function localRestoreConfirmText(entry, view) {
  const lw = entry.localWrite;
  const parts = [];
  const codes = (list) => list.forEach((p, i) => {
    if (i) parts.push({ text: ', ', style: '' });
    parts.push({ text: p, style: 'code' });
  });
  if (lw.repos.length) {
    parts.push({ text: 'Remet ', style: '' }, { text: 'tout l’arbre de travail', style: 'b' },
      { text: lw.repos.length > 1 ? ' des dépôts ' : ' de ', style: '' });
    codes(lw.repos);
    parts.push({ text: ' dans son état d’avant cet appel. Ce qui a changé depuis, par le modèle ou à la main, '
      + 'est défait ; les fichiers apparus depuis sont supprimés (fichiers ignorés exceptés). '
      + 'L’index git n’est pas touché.', style: '' });
  } else {
    parts.push({ text: 'Remet ', style: '' });
    if (lw.paths.length) codes(lw.paths); else parts.push({ text: 'les fichiers de cet appel', style: '' });
    parts.push({ text: ' dans leur état d’avant cet appel (un fichier qu’il a créé est supprimé). '
      + 'Ce qui y a changé depuis, par le modèle ou à la main, est défait.', style: '' });
  }
  const warning = view && view.commitFollows
    ? { head: 'Un commit a suivi cet appel :', text: ' il reste dans l’historique. L’arbre restauré en diffère, et git le verra modifié.' }
    : null;
  return { parts: parts, warning: warning };
}

// Ligne éphémère au modèle après un geste (`<miaou_context>` du tour suivant).
// `kind` : 'undo' | 'redo'. `toolName` : nom complet de l'outil, tel que le
// modèle l'a appelé.
// L'appel est nommé par son outil ET ses chemins : deux écritures du même
// outil dans le même dépôt donneraient sinon deux lignes identiques.
function localRestoreNoteText(entry, kind, toolName) {
  const lw = entry.localWrite;
  const call = toolName + (lw.paths.length ? ' (' + lw.paths.join(', ') + ')'
    : lw.command ? ' (' + lw.command + ')' : '');
  const where = lw.repos.length ? 'l’arbre de travail de ' + lw.repos.join(', ')
    : (lw.paths.length ? 'ces fichiers' : 'les fichiers de cet appel');
  return kind === 'redo'
    ? 'L’utilisateur a refait l’appel ' + call + ' qu’il avait défait : ' + where + ' est revenu à son état d’avant ce « défaire ».'
    : 'L’utilisateur a défait l’appel ' + call + ' : ' + where + ' est revenu à son état d’avant cet appel.';
}

// Bloc de `<miaou_context>` pour des lignes en attente, '' sans ligne.
function _lrLines(list) {
  return (Array.isArray(list) ? list : []).filter(v => typeof v === 'string' && v);
}

// Lignes gardées telles quelles, doublons compris : chacune est un geste.
// Gestes sur la bibliothèque (`{ library: true, text }`) dans leur propre liste.
function localRestoreNotesBlock(notes) {
  const all = Array.isArray(notes) ? notes : [];
  const lines = _lrLines(all);
  const lib = _lrLines(all.filter(n => n && typeof n === 'object' && n.library).map(n => n.text));
  const parts = [];
  if (lines.length) parts.push('Fichiers locaux :\n' + lines.map(l => '- ' + l).join('\n'));
  if (lib.length) parts.push('Bibliothèque de l’Espace :\n' + lib.map(l => '- ' + l).join('\n'));
  return parts.join('\n\n');
}

// ── Lignes au modèle (conversation) ───────────────────────────────────────────

// Lignes en attente d'une conversation, retirées de son record : elles partent
// avec la génération qui les prend (gen.localNotes), pour tout son tour.
// Celles de la bibliothèque (library.js, `libraryRestoreNotes`) partent par le
// même canal, marquées `{ library: true, text }`.
function takeLocalRestoreNotes(convId) {
  const conv = convId && typeof loadConversation === 'function' ? loadConversation(convId) : null;
  const notes = conv ? _lrLines(conv.localRestoreNotes) : [];
  const lib = conv ? _lrLines(conv.libraryRestoreNotes).map(text => ({ library: true, text: text })) : [];
  if (notes.length || lib.length) persistConversationField(convId, { localRestoreNotes: undefined, libraryRestoreNotes: undefined });
  return notes.concat(lib);
}

function _addLocalRestoreNote(convId, text) {
  const conv = convId && typeof loadConversation === 'function' ? loadConversation(convId) : null;
  if (!conv) return;
  persistConversationField(convId, { localRestoreNotes: _lrLines(conv.localRestoreNotes).concat([text]) });
}

// ── Surfaces ──────────────────────────────────────────────────────────────────

// Raison pour laquelle le geste est indisponible, '' sinon.
function localRestoreBlockReason(entry) {
  if (typeof isGenerating === 'function' && isGenerating(currentConvId)) return 'Indisponible pendant que le modèle travaille.';
  const server = entry && entry.server ? getMcpServer(entry.server) : null;
  if (!server) return 'Serveur MCP introuvable.';
  const st = typeof getMcpStatus === 'function' ? getMcpStatus(server.name) : null;
  if (!st || st.state !== 'ok' || !st.localDeclared) return 'Serveur MCP « ' + server.name + ' » non connecté.';
  if (!localStatusReachable(server)) return 'Seulement depuis MIAOU servi par le proxy.';
  return '';
}

function _lrOnAgentThread() {
  const conv = typeof currentConvId !== 'undefined' && currentConvId && typeof loadConversation === 'function' ? loadConversation(currentConvId) : null;
  return !!(conv && typeof isAgentConversation === 'function' && isAgentConversation(conv));
}

// (Re)pose l'affordance d'un ack : « défaire », ou « défait · … » + « refaire ».
// Enfants DIRECTS de l'ack, classe `ack-local-restore` : les icônes posées
// après coup (loupe, lien) s'insèrent avant eux (cf. _appendAckInspectBtn).
function appendLocalRestoreAffordance(wrap, entry) {
  if (!wrap || !entry || !entry.localWrite) return;
  for (const old of wrap.querySelectorAll(':scope > .ack-local-restore')) old.remove();
  if (_lrOnAgentThread()) return;
  const view = localRestoreView(typeof currentThread !== 'undefined' ? currentThread : [], entry);
  if (!view) return;
  const blocked = localRestoreBlockReason(entry);
  const confirm = wrap.querySelector(':scope > .ack-local-confirm');
  if (view.state === 'undone') {
    const done = document.createElement('span');
    done.className = 'ack-local-restore ack-local-done';
    done.textContent = localRestoreDoneText(view);
    wrap.insertBefore(done, confirm);
    if (view.canRedo) wrap.insertBefore(_lrButton('refaire', blocked, () => runLocalRestore(entry, wrap, 'redo')), confirm);
  } else {
    wrap.insertBefore(_lrButton('défaire', blocked, () => toggleLocalRestoreConfirm(entry, wrap)), confirm);
  }
  if (view.state === 'undone' || blocked) closeLocalRestoreConfirm(wrap);
}

// Marques d'un ack de commande, enfants DIRECTS de l'ack juste après son
// libellé : code de sortie (rouge doux s'il n'est pas nul), « bloqué · n »
// (ton « warning » : ce n'est pas un échec) et « dépôt défait », chacune
// dépliable sur ses exemples sous l'ack. Absentes des exports, comme « défaire ».
function appendLocalShellMarks(wrap, entry) {
  if (!wrap || !entry) return;
  for (const old of wrap.querySelectorAll(':scope > .ack-local-shell, :scope > .ack-local-blocked')) old.remove();
  wrap.classList.remove('has-local-blocked');
  const sh = entry.localShell;
  if (!sh || typeof sh !== 'object') return;
  const label = wrap.querySelector(':scope > .ack-label');
  let at = label ? label.nextSibling : null;
  const put = el => { wrap.insertBefore(el, at); };
  const ex = localShellExitText(sh);
  const code = document.createElement('span');
  code.className = 'ack-local-shell ack-local-exit' + (ex.error ? ' is-error' : '');
  code.textContent = ex.text;
  if (ex.tip) setTip(code, ex.tip);
  put(code);
  const lists = [];
  if (sh.denied && sh.denied.count > 0) {
    lists.push({
      tag: 'bloqué · ' + sh.denied.count, tip: 'Accès refusés par le bac à sable',
      intro: 'Refusé par le bac à sable pendant la commande :', items: sh.denied.samples,
      more: sh.denied.count - sh.denied.samples.length,
      foot: 'Liste non exhaustive (journal du système). Le modèle a reçu les mêmes lignes.',
    });
  }
  const un = sh.undone && Array.isArray(sh.undone.samples) && sh.undone.samples.length ? sh.undone : null;
  if (un) {
    const links = un.samples.every(x => x.operation === 'link-to-workdir');
    const n = un.count > 1 ? ' · ' + un.count : '';
    lists.push({
      tag: (links ? 'lien retiré' : 'dépôt défait') + n, tip: 'Geste défait après la commande',
      intro: links ? 'Lien d’une racine vers les dossiers de travail, retiré après la commande (un dépôt peut s’y trouver) :'
        : 'Dépôt git créé par la commande, défait après elle (git_init le crée) :',
      items: un.samples, more: un.count - un.samples.length, foot: 'Le modèle a reçu la même note.',
    });
  }
  for (const l of lists) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ack-local-shell ack-local-blocked-tag';
    btn.textContent = l.tag;
    setTip(btn, l.tip);
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', ev => {
      ev.stopPropagation();
      const open = wrap.querySelector(':scope > .ack-local-blocked[data-tag="' + l.tag + '"]');
      for (const o of wrap.querySelectorAll(':scope > .ack-local-blocked')) o.remove();
      for (const b of wrap.querySelectorAll(':scope > .ack-local-blocked-tag')) b.setAttribute('aria-expanded', 'false');
      wrap.classList.remove('has-local-blocked');
      if (open) return;
      wrap.appendChild(_lrBlockedList(l));
      wrap.classList.add('has-local-blocked');
      btn.setAttribute('aria-expanded', 'true');
    });
    put(btn);
  }
}

// Liste dépliée d'une marque : opération en français, cible telle que le
// serveur l'a rendue (textContent : un chemin d'un serveur).
function _lrBlockedList(l) {
  const box = document.createElement('div');
  box.className = 'ack-local-blocked';
  box.dataset.tag = l.tag;
  box.addEventListener('click', ev => ev.stopPropagation());
  const intro = document.createElement('span');
  intro.textContent = l.intro;
  box.appendChild(intro);
  const ul = document.createElement('ul');
  for (const it of l.items) {
    const li = document.createElement('li');
    const op = document.createElement('span');
    op.className = 'ack-local-op';
    op.textContent = localShellOpLabel(it.operation);
    const target = document.createElement('code');
    target.textContent = it.target;
    li.appendChild(op);
    li.appendChild(target);
    ul.appendChild(li);
  }
  box.appendChild(ul);
  if (l.more > 0) {
    const more = document.createElement('span');
    more.className = 'ack-local-foot';
    more.textContent = '… et ' + l.more + ' autre' + (l.more > 1 ? 's' : '') + ', non détaillé' + (l.more > 1 ? 's' : '') + '.';
    box.appendChild(more);
  }
  const foot = document.createElement('span');
  foot.className = 'ack-local-foot';
  foot.textContent = l.foot;
  box.appendChild(foot);
  return box;
}

function _lrButton(text, blocked, onClick) {
  const btn = document.createElement('button');
  btn.className = 'ack-undo ack-local-restore';
  btn.textContent = text;
  if (blocked) {
    btn.disabled = true;
    setTip(btn, blocked);
  }
  btn.addEventListener('click', (ev) => { ev.stopPropagation(); if (!btn.disabled) onClick(); });
  return btn;
}

function closeLocalRestoreConfirm(wrap) {
  const box = wrap && wrap.querySelector(':scope > .ack-local-confirm');
  if (box) box.remove();
  if (wrap) wrap.classList.remove('has-local-confirm');
}

// Confirmation EN LIGNE sous l'ack : ce qui revient, l'avertissement de
// commit, « Défaire » (primaire, pas de rouge : réversible) et « Annuler ».
function toggleLocalRestoreConfirm(entry, wrap) {
  if (wrap.querySelector(':scope > .ack-local-confirm')) { closeLocalRestoreConfirm(wrap); return; }
  const view = localRestoreView(currentThread, entry);
  if (!view || view.state !== 'ready') return;
  const t = localRestoreConfirmText(entry, view);
  const box = document.createElement('div');
  box.className = 'ack-local-confirm';
  box.addEventListener('click', ev => ev.stopPropagation());
  const p = document.createElement('div');
  p.className = 'ack-local-confirm-text';
  for (const part of t.parts) {
    // Chemins venus du serveur : textContent, jamais de HTML.
    const el = part.style ? document.createElement(part.style) : document.createTextNode(part.text);
    if (part.style) el.textContent = part.text;
    p.appendChild(el);
  }
  box.appendChild(p);
  if (t.warning) {
    const w = document.createElement('div');
    w.className = 'ack-local-confirm-warn';
    const b = document.createElement('b');
    b.textContent = t.warning.head;
    w.appendChild(b);
    w.appendChild(document.createTextNode(t.warning.text));
    box.appendChild(w);
  }
  const err = document.createElement('div');
  err.className = 'ack-local-confirm-error';
  err.hidden = true;
  box.appendChild(err);
  const actions = document.createElement('div');
  actions.className = 'ack-local-confirm-actions';
  const go = document.createElement('button');
  go.className = 'mb-btn primary';
  go.textContent = 'Défaire';
  go.addEventListener('click', () => runLocalRestore(entry, wrap, 'undo'));
  const cancel = document.createElement('button');
  cancel.className = 'mb-btn';
  cancel.textContent = 'Annuler';
  cancel.addEventListener('click', () => closeLocalRestoreConfirm(wrap));
  actions.appendChild(go);
  actions.appendChild(cancel);
  box.appendChild(actions);
  wrap.classList.add('has-local-confirm');
  wrap.appendChild(box);
}

function _lrShowError(wrap, entry, kind, message) {
  let box = wrap.querySelector(':scope > .ack-local-confirm');
  if (!box && kind === 'redo') {
    // Refaire n'a pas de confirmation : l'échec s'affiche dans une boîte à part.
    box = document.createElement('div');
    box.className = 'ack-local-confirm';
    const err = document.createElement('div');
    err.className = 'ack-local-confirm-error';
    box.appendChild(err);
    const actions = document.createElement('div');
    actions.className = 'ack-local-confirm-actions';
    const ok = document.createElement('button');
    ok.className = 'mb-btn';
    ok.textContent = 'Fermer';
    ok.addEventListener('click', () => closeLocalRestoreConfirm(wrap));
    actions.appendChild(ok);
    box.appendChild(actions);
    wrap.classList.add('has-local-confirm');
    wrap.appendChild(box);
  }
  const err = box && box.querySelector('.ack-local-confirm-error');
  if (!err) return;
  err.hidden = false;
  err.textContent = 'Échec : ' + message;   // texte d'un serveur : textContent
}

// Le geste : `miaou/local/restore` avec le jeton de l'appel (défaire) ou celui
// de la restauration (refaire), puis état de l'ack, ligne au modèle, persistance.
async function runLocalRestore(entry, wrap, kind) {
  if (localRestoreBlockReason(entry)) return;
  const convId = currentConvId;
  const lw = entry.localWrite;
  const token = kind === 'redo' ? entry.localRestore && entry.localRestore.undo : lw.checkpoint;
  if (!token) return;
  const server = getMcpServer(entry.server);
  const busy = Array.from(wrap.querySelectorAll(':scope > .ack-local-restore, :scope > .ack-local-confirm button'));
  for (const b of busy) b.disabled = true;
  let res;
  try {
    res = await mcpRpc(server, MCP_LOCAL_RESTORE_METHOD, { server: lw.upstream, checkpoint: token });
  } catch (e) {
    for (const b of busy) b.disabled = false;
    _lrShowError(wrap, entry, kind, (e && e.message) || 'serveur injoignable');
    return;
  }
  const at = Date.now();
  if (kind === 'redo') {
    entry.localRestore = { state: 'redone', at: at };
  } else {
    entry.localRestore = {
      state: 'undone', at: at,
      restored: Array.isArray(res && res.restored) ? res.restored.length : 0,
      removed: Array.isArray(res && res.removed) ? res.removed.length : 0,
      undo: res && typeof res.undo === 'string' ? res.undo : null,
    };
  }
  _addLocalRestoreNote(convId, localRestoreNoteText(entry, kind, entry.name || lw.upstream + '__' + lw.op));
  closeLocalRestoreConfirm(wrap);
  // Écran resté sur la conversation : son fil est celui qui porte l'entrée.
  // Une génération lancée pendant l'aller-retour (même référence de fil) la
  // persistera elle-même.
  if (convId === currentConvId && !isGenerating(convId)) {
    settleLocalRestores(currentThread);
    persistCurrent();
  } else if (convId !== currentConvId) {
    await _lrPersistElsewhere(convId, entry);
  }
  syncLocalRestoreUI();
}

// L'utilisateur a quitté la conversation pendant l'aller-retour : l'entrée
// n'est plus dans le fil d'écran. Recopie de l'état sur l'ack du record, repéré
// par son jeton (piège 29 : réchauffée d'abord, relue après l'await).
async function _lrPersistElsewhere(convId, entry) {
  if (typeof warmConversation === 'function') await warmConversation(convId);
  if (isGenerating(convId)) return;
  const conv = loadConversation(convId);
  if (!conv || !Array.isArray(conv.messages) || !conv.messages.length) return;
  const m = conv.messages.find(x => x && x.localWrite && x.localWrite.checkpoint === entry.localWrite.checkpoint);
  if (!m) return;
  m.localRestore = entry.localRestore;
  settleLocalRestores(conv.messages);
  saveConversation(conv);
}

// Repeint l'affordance de chaque ack `local` du fil affiché (nœuds attachés
// ou détachés d'un groupe compact : `ackNodeOf`). Appelée après un geste, au
// début et à la fin d'une génération (grisé / dégrisé), à la connexion d'un
// serveur.
function syncLocalRestoreUI() {
  if (typeof currentThread === 'undefined' || !Array.isArray(currentThread) || typeof ackNodeOf === 'undefined') return;
  for (const m of currentThread) {
    if (!m || !m.localWrite || !isAckRole(m.role)) continue;
    const node = ackNodeOf.get(m);
    if (node) appendLocalRestoreAffordance(node, m);
  }
  // Mêmes moments pour le « défaire » de la bibliothèque (library.js).
  if (typeof syncLibraryRestoreUI === 'function') syncLibraryRestoreUI();
}
