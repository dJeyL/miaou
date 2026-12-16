// tests/test-mcp-local-restore.js
// Défaire / refaire une écriture d'un serveur `local` (mcp-local-restore.js).
// Purs seulement : l'appel `miaou/local/restore`, la confirmation et la
// persistance se vérifient contre un vrai proxy (verify-mcp-local-restore.mjs).

function lmeta(block) { return { 'miaou/local': block }; }
function ack(lw, ts, restore) {
  var a = { role: 'tool-ack', kind: 'mcp_call', name: 'p__local__' + lw.op, ts: ts, localWrite: lw };
  if (restore) a.localRestore = restore;
  return a;
}
function lw(op, repos, paths) {
  return { upstream: 'local', op: op, checkpoint: 'v1.x' + op, repos: repos || [], paths: paths || [] };
}

describe('localWriteOf', function() {
  it('écriture de fichier : jeton, dépôts, chemins, opération et upstream', function() {
    var w = localWriteOf(lmeta({ checkpoint: 'v1.a', operation: 'edit', paths: ['/r/a.txt'], repositories: ['/r'], mode: 'ask' }), 'local__edit');
    expect(w).toEqual({ upstream: 'local', op: 'edit', checkpoint: 'v1.a', repos: ['/r'], paths: ['/r/a.txt'] });
  });
  it('écriture git : `repository` sert de portée', function() {
    var w = localWriteOf(lmeta({ checkpoint: null, operation: 'git_commit', repository: '/r' }), 'local__git_commit');
    expect(w.repos).toEqual(['/r']);
    expect(w.checkpoint).toBe(null);
  });
  it('pas une écriture (pas de clé checkpoint), pas de bloc, pas d\'upstream : null', function() {
    expect(localWriteOf(lmeta({ mode: 'ask' }), 'local__read')).toBe(null);
    expect(localWriteOf({}, 'local__write')).toBe(null);
    expect(localWriteOf(null, 'local__write')).toBe(null);
    expect(localWriteOf(lmeta({ checkpoint: 'v1.a' }), 'write')).toBe(null);
  });
  it('champs d\'une autre forme : écartés, pas la réponse', function() {
    var w = localWriteOf(lmeta({ checkpoint: 3, paths: ['/a', 4, '/a'], repositories: 'x' }), 'local__write');
    expect(w.checkpoint).toBe(null);
    expect(w.paths).toEqual(['/a']);
    expect(w.repos).toEqual([]);
  });
});

describe('localScopesOverlap', function() {
  it('même dépôt, même chemin, chemin dans un dépôt de l\'autre', function() {
    expect(localScopesOverlap(lw('write', ['/r']), lw('git_commit', ['/r']))).toBe(true);
    expect(localScopesOverlap(lw('write', [], ['/x/a']), lw('edit', [], ['/x/a']))).toBe(true);
    expect(localScopesOverlap(lw('write', [], ['/r/sub/a']), lw('git_commit', ['/r']))).toBe(true);
    expect(localScopesOverlap(lw('git_commit', ['/r']), lw('write', [], ['/r/sub/a']))).toBe(true);
  });
  it('dépôts voisins au nom préfixe : disjoints', function() {
    expect(localScopesOverlap(lw('write', ['/r']), lw('write', ['/r2']))).toBe(false);
    expect(localScopesOverlap(lw('write', [], ['/r2/a']), lw('write', ['/r']))).toBe(false);
  });
});

describe('localRestoreView', function() {
  it('écritures de fichier et git_restore seulement, jeton exigé', function() {
    ['write', 'edit', 'move', 'delete', 'git_restore'].forEach(function(op) {
      var a = ack(lw(op, ['/r']), 1);
      expect(localRestoreView([a], a).state).toBe('ready');
    });
    ['git_add', 'git_commit', 'git_init', 'git_switch', 'git_push', 'git_clone'].forEach(function(op) {
      var a = ack(lw(op, ['/r']), 1);
      expect(localRestoreView([a], a)).toBe(null);
    });
    var nul = ack(lw('write', ['/r']), 1);
    nul.localWrite.checkpoint = null;
    expect(localRestoreView([nul], nul)).toBe(null);
  });
  it('défait : bilan et refaire', function() {
    var a = ack(lw('write', ['/r']), 1, { state: 'undone', at: 5, restored: 3, removed: 1, undo: 'v1.u' });
    var v = localRestoreView([a], a);
    expect(v.state).toBe('undone');
    expect(v.canRedo).toBe(true);
    expect(localRestoreDoneText(v)).toBe('défait · 3 fichiers remis, 1 supprimé');
  });
  it('règle du dernier geste : une restauration plus récente du même dépôt périme le bilan', function() {
    var a = ack(lw('edit', ['/r']), 1, { state: 'undone', at: 10, restored: 1, removed: 0, undo: 'v1.u' });
    var b = ack(lw('write', ['/r']), 2, { state: 'undone', at: 20, restored: 0, removed: 1, undo: 'v1.v' });
    var t = [a, b];
    expect(localRestoreView(t, a).state).toBe('ready');
    expect(localRestoreView(t, b).state).toBe('undone');
    expect(localStaleRestores(t)).toEqual([a]);
  });
  it('… mais pas celle d\'un autre dépôt', function() {
    var a = ack(lw('edit', ['/r']), 1, { state: 'undone', at: 10, undo: 'v1.u' });
    var b = ack(lw('write', ['/s']), 2, { state: 'undone', at: 20, undo: 'v1.v' });
    expect(localRestoreView([a, b], a).state).toBe('undone');
  });
  it('un refaire plus récent périme aussi', function() {
    var a = ack(lw('edit', ['/r']), 1, { state: 'undone', at: 10, undo: 'v1.u' });
    var b = ack(lw('write', ['/r']), 2, { state: 'redone', at: 20 });
    expect(localRestoreView([a, b], a).state).toBe('ready');
  });
  it('D4 : une écriture du modèle après la restauration périme le bilan', function() {
    var a = ack(lw('edit', ['/r']), 1, { state: 'undone', at: 10, undo: 'v1.u' });
    var w = ack(lw('write', [], ['/r/n.txt']), 30);
    expect(localRestoreView([a, w], a).state).toBe('ready');
    var avant = ack(lw('write', ['/r']), 5);
    expect(localRestoreView([avant, a], a).state).toBe('undone');
  });
  it('commit du même dépôt APRÈS l\'appel : avertissement ; avant, ou autre dépôt : non', function() {
    var a = ack(lw('edit', ['/r']), 2);
    var after = ack(lw('git_commit', ['/r']), 3);
    var before = ack(lw('git_commit', ['/r']), 1);
    var other = ack(lw('git_commit', ['/s']), 4);
    expect(localRestoreView([a, after], a).commitFollows).toBe(true);
    expect(localRestoreView([before, a, other], a).commitFollows).toBe(false);
  });
});

describe('settleLocalRestores', function() {
  it('retire les bilans périmés, garde le reste (redone compris)', function() {
    var a = ack(lw('edit', ['/r']), 1, { state: 'undone', at: 10, undo: 'v1.u' });
    var b = ack(lw('write', ['/r']), 2, { state: 'redone', at: 20 });
    var c = ack(lw('write', ['/s']), 3, { state: 'undone', at: 15, undo: 'v1.w' });
    expect(settleLocalRestores([a, b, c])).toBe(1);
    expect(a.localRestore).toBe(undefined);
    expect(b.localRestore.state).toBe('redone');
    expect(c.localRestore.state).toBe('undone');
  });
});

describe('textes', function() {
  function flat(parts) { return parts.map(function(p) { return p.text; }).join(''); }
  it('confirmation dans un dépôt : arbre entier, index non touché, dépôt en code', function() {
    var a = ack(lw('edit', ['/r'], ['/r/a']), 1);
    var t = localRestoreConfirmText(a, localRestoreView([a], a));
    expect(flat(t.parts).indexOf('tout l’arbre de travail de /r') >= 0).toBe(true);
    expect(flat(t.parts).indexOf('L’index git n’est pas touché') >= 0).toBe(true);
    expect(t.parts.filter(function(p) { return p.style === 'code'; }).map(function(p) { return p.text; })).toEqual(['/r']);
    expect(t.warning).toBe(null);
  });
  it('confirmation hors dépôt : les fichiers de l\'appel', function() {
    var a = ack(lw('write', [], ['/x/a', '/x/b']), 1);
    var t = localRestoreConfirmText(a, localRestoreView([a], a));
    expect(flat(t.parts).indexOf('Remet /x/a, /x/b dans leur état') === 0).toBe(true);
  });
  it('avertissement de commit', function() {
    var a = ack(lw('edit', ['/r']), 1);
    var c = ack(lw('git_commit', ['/r']), 2);
    expect(localRestoreConfirmText(a, localRestoreView([a, c], a)).warning.head).toBe('Un commit a suivi cet appel :');
  });
  it('bilan sans rien à remettre', function() {
    expect(localRestoreDoneText({ restored: 0, removed: 0 })).toBe('défait · rien à remettre');
    expect(localRestoreDoneText({ restored: 1, removed: 2 })).toBe('défait · 1 fichier remis, 2 supprimés');
  });
  it('ligne au modèle : défait / refait, portée nommée', function() {
    var a = ack(lw('edit', ['/r'], ['/r/a']), 1);
    expect(localRestoreNoteText(a, 'undo', 'p__local__edit'))
      .toBe('L’utilisateur a défait l’appel p__local__edit (/r/a) : l’arbre de travail de /r est revenu à son état d’avant cet appel.');
    var b = ack(lw('edit', ['/r'], ['/r/b']), 2);
    expect(localRestoreNoteText(b, 'undo', 'p__local__edit') !== localRestoreNoteText(a, 'undo', 'p__local__edit')).toBe(true);
    expect(localRestoreNotesBlock(['x', 'x'])).toBe('Fichiers locaux :\n- x\n- x');
    expect(localRestoreNoteText(a, 'redo', 'p__local__edit').indexOf('a refait') > 0).toBe(true);
    expect(localRestoreNotesBlock([])).toBe('');
    expect(localRestoreNotesBlock(['x', 'y'])).toBe('Fichiers locaux :\n- x\n- y');
  });
});

describe('commande (bash)', function() {
  function bashMeta(extra) {
    return lmeta(Object.assign({ operation: 'bash', command: 'make', cwd: '/r', mode: 'sandboxed', network: 'closed',
      exit_code: 0, checkpoint: 'v1.b', repositories: ['/r'] }, extra || {}));
  }
  it('écriture : défaire dans un dépôt seulement, commande gardée pour la ligne au modèle', function() {
    var w = localWriteOf(bashMeta(), 'local__bash');
    expect(w).toEqual({ upstream: 'local', op: 'bash', checkpoint: 'v1.b', repos: ['/r'], paths: [], command: 'make' });
    var a = ack(w, 1);
    expect(localRestoreView([a], a).state).toBe('ready');
    var out = ack(localWriteOf(bashMeta({ checkpoint: null, repositories: [] }), 'local__bash'), 1);
    expect(localRestoreView([out], out)).toBe(null);
    var noRepo = ack({ upstream: 'local', op: 'bash', checkpoint: 'v1.c', repos: [], paths: [] }, 1);
    expect(localRestoreView([noRepo], noRepo)).toBe(null);
    expect(localRestoreNoteText(a, 'undo', 'p__local__bash').indexOf('p__local__bash (make)') > 0).toBe(true);
    expect(localWriteOf(lmeta({ checkpoint: 'v1.a', command: 'x' }), 'local__edit').command).toBe(undefined);
  });
  it('code de sortie : nul, non nul, signal, délai dépassé', function() {
    expect(localShellExitText(localShellOf(bashMeta(), 'local__bash'))).toEqual({ text: 'code 0', error: false });
    expect(localShellExitText(localShellOf(bashMeta({ exit_code: 2 }), 'local__bash'))).toEqual({ text: 'code 2', error: true });
    expect(localShellExitText(localShellOf(bashMeta({ exit_code: -9 }), 'local__bash'))).toEqual({ text: 'signal 9', error: true, tip: 'Code de sortie -9 : commande tuée par le signal 9' });
    expect(localShellExitText(localShellOf(bashMeta({ exit_code: null }), 'local__bash'))).toEqual({ text: 'délai dépassé', error: true });
  });

  it('code de sortie Windows : NTSTATUS en hexadécimal, jamais un signal', function() {
    expect(localShellExitText(localShellOf(bashMeta({ exit_code: -1073741502 }), 'local__bash'))).toEqual({ text: 'code 0xC0000142', error: true,
      tip: 'Code de sortie -1073741502 : statut Windows 0xC0000142 (le programme s’est arrêté sur une erreur du système)' });
    expect(localShellExitText(localShellOf(bashMeta({ exit_code: -64 }), 'local__bash')).text).toBe('signal 64');
    expect(localShellExitText(localShellOf(bashMeta({ exit_code: -65 }), 'local__bash')).text).toBe('code 0xFFFFFFBF');
  });
  it('blocked absent : ni refus ni geste défait ; jamais count 0', function() {
    var s = localShellOf(bashMeta(), 'local__bash');
    expect(s.denied).toBe(null);
    expect(s.undone).toBe(null);
    expect(localShellOf(bashMeta({ blocked: { count: 0, samples: [] } }), 'local__bash').denied).toBe(null);
  });
  it('refus d\'abord : un geste défait parmi les exemples dit que tous les refus sont nommés', function() {
    var gd = function(t) { return { operation: 'git-dir-created', target: t }; };
    var s = localShellOf(bashMeta({ blocked: { count: 9, samples: [
      { operation: 'file-write-create', target: '/u/.npm/x' }, { operation: 'network-outbound', target: '1.2.3.4:443' },
      gd('/r/a'), gd('/r/b'), gd('/r/c')] } }), 'local__bash');
    expect(s.denied.count).toBe(2);
    expect(s.denied.samples.map(function(x) { return x.operation; })).toEqual(['file-write-create', 'network-outbound']);
    expect(s.undone.count).toBe(7);
    expect(s.undone.samples.length).toBe(3);
    // Cinq dépôts défaits nommés sur trente : aucun refus (cas mesuré, ack « bloqué · 25 » vide).
    var all = localShellOf(bashMeta({ blocked: { count: 30, samples: [gd('/a'), gd('/b'), gd('/c'), gd('/d'), gd('/e')] } }), 'local__bash');
    expect(all.denied).toBe(null);
    expect(all.undone.count).toBe(30);
  });
  it('refus seuls au-delà des exemples : le reste compte en refus', function() {
    var f = function(t) { return { operation: 'file-read-data', target: t }; };
    var s = localShellOf(bashMeta({ blocked: { count: 12, samples: [f('/a'), f('/b'), f('/c'), f('/d'), f('/e')] } }), 'local__bash');
    expect(s.denied.count).toBe(12);
    expect(s.undone).toBe(null);
  });
  it('autre outil, autre forme : null ; libellé d\'opération inconnue gardé tel quel', function() {
    expect(localShellOf(bashMeta(), 'local__edit')).toBe(null);
    expect(localShellOf(lmeta({ operation: 'edit' }), 'local__bash')).toBe(null);
    expect(localShellOpLabel('network-outbound')).toBe('connexion sortante');
    expect(localShellOpLabel('iokit-open')).toBe('iokit-open');
  });
  it('persisté sur l\'ack et porté par l\'enrichissement', function() {
    expect(ACK_COPY_FIELDS.indexOf('localShell') >= 0).toBe(true);
    expect(ackEnrichmentFields({ localShell: { exitCode: 0 } }).localShell).toEqual({ exitCode: 0 });
  });
});

describe('localDiffOf / localGitDiffParts', function() {
  var diff = '--- a.txt\n+++ a.txt\n@@ -1 +1 @@\n-x\n+y\n';
  it('écriture de fichier : diff du _meta gardé', function() {
    ['write', 'edit', 'move', 'delete'].forEach(function(op) {
      expect(localDiffOf(lmeta({ diff: diff, checkpoint: 't' }), 'local__' + op)).toBe(diff);
    });
  });
  it('autre outil, diff absent, vide, d\'un autre type ou hors plafond : null', function() {
    expect(localDiffOf(lmeta({ diff: diff }), 'local__git_commit')).toBe(null);
    expect(localDiffOf(lmeta({ checkpoint: 't' }), 'local__edit')).toBe(null);
    expect(localDiffOf(lmeta({ diff: '' }), 'local__edit')).toBe(null);
    expect(localDiffOf(lmeta({ diff: 3 }), 'local__edit')).toBe(null);
    expect(localDiffOf(lmeta({ diff: new Array(LOCAL_DIFF_MAX + 2).join('x') }), 'local__edit')).toBe(null);
    expect(localDiffOf(null, 'local__edit')).toBe(null);
  });
  it('git_diff : en-tête, diff, notices de pagination finales séparés', function() {
    var p = localGitDiffParts('Dépôt : /r ; diff index → arbre de travail — 40 lignes\n' + diff +
      '[lignes 1 à 5 sur 40 ; suite : line_start=6]\n');
    expect(p.header).toBe('Dépôt : /r ; diff index → arbre de travail — 40 lignes');
    expect(p.diff).toBe(diff.replace(/\n$/, ''));
    expect(p.notes).toEqual(['[lignes 1 à 5 sur 40 ; suite : line_start=6]']);
    expect(parseUnifiedDiff(p.diff).numbered).toBe(true);
  });
  it('git_diff : sortie vide sans changement, ligne seule sans en-tête', function() {
    var p = localGitDiffParts('Dépôt : /r ; diff\n(sortie vide)');
    expect(parseUnifiedDiff(p.diff).changes).toBe(false);
    expect(localGitDiffParts('une ligne').header).toBe('');
  });
  it('persistés sur l\'ack et portés par l\'enrichissement', function() {
    expect(ACK_COPY_FIELDS.indexOf('localDiff') >= 0 && ACK_COPY_FIELDS.indexOf('localGitDiff') >= 0).toBe(true);
    expect(ackEnrichmentFields({ localDiff: diff, localGitDiff: true })).toEqual({ localDiff: diff, localGitDiff: true });
  });
});
