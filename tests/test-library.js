// Lot AZ-2 — bibliothèque sous mode : modes d'Espace et de conversation, diff de
// lignes, versions, défaire, files__edit / files__write / files__promote.

function libRec(id, text, extra) {
  var data = utf8Encode(text);
  return Object.assign({ id: id, spaceId: 'slib', kind: 'library', class: 'inline', mime: 'text/markdown',
    name: 'notes.md', size: data.byteLength, createdAt: 1, data: data, description: 'Notes de travail.' }, extra || {});
}
function libSha(text) { return sha256Hex(new Uint8Array(utf8Encode(text))); }

describe('effectiveLibraryMode', function() {
  it('Espace sans réglage : Demander, plafond Fichiers libres', function() {
    var e = effectiveLibraryMode(null, { id: 's' });
    expect(e.mode).toBe('ask');
    expect(e.max).toBe('accept-edits');
    expect(e.source).toBe('space');
    expect(e.bounded).toBe(false);
  });
  it('surcharge de la conversation sous le plafond', function() {
    var e = effectiveLibraryMode('accept-edits', { libraryMode: 'read-only' });
    expect(e.mode).toBe('accept-edits');
    expect(e.source).toBe('conversation');
  });
  it('surcharge au-dessus du plafond : bornée', function() {
    var e = effectiveLibraryMode('accept-edits', { libraryMode: 'ask', libraryMaxMode: 'ask' });
    expect(e.mode).toBe('ask');
    expect(e.bounded).toBe(true);
    expect(e.want).toBe('accept-edits');
  });
  it('valeur illisible de la conversation : hérite ; de l\'Espace : Demander', function() {
    expect(effectiveLibraryMode('sandboxed', { libraryMode: 'read-only' }).mode).toBe('read-only');
    expect(effectiveLibraryMode('nimporte', { libraryMode: 'xx' }).mode).toBe('ask');
  });
  it('les trois modes de la bibliothèque sont les trois premiers de local, mêmes noms', function() {
    expect(LIBRARY_MODE_IDS).toEqual(LOCAL_MODES.slice(0, 3).map(function(m) { return m.id; }));
    expect(libraryModeSpec('accept-edits').name).toBe(LOCAL_MODES[2].name);
  });
});

describe('normalizeSpace : modes de la bibliothèque', function() {
  it('gardés s\'ils sont lisibles, défaut ramené au plafond', function() {
    var s = normalizeSpace({ id: 'sx', name: 'X', libraryMode: 'accept-edits', libraryMaxMode: 'ask' });
    expect(s.libraryMode).toBe('ask');
    expect(s.libraryMaxMode).toBe('ask');
  });
  it('illisibles : retirés', function() {
    var s = normalizeSpace({ id: 'sx', name: 'X', libraryMode: 'bac', libraryMaxMode: 3 });
    expect(s.libraryMode === undefined && s.libraryMaxMode === undefined).toBe(true);
  });
  it('absents : absents', function() {
    var s = normalizeSpace({ id: 'sx', name: 'X' });
    expect(Object.prototype.hasOwnProperty.call(s, 'libraryMode')).toBe(false);
  });
});

describe('lineDiffUnified', function() {
  it('identiques : null', function() { expect(lineDiffUnified('a', 'x\n', 'x\n')).toBe(null); });
  it('une ligne changée, contexte et en-têtes', function() {
    var d = lineDiffUnified('notes.md', 'un\ndeux\ntrois\n', 'un\n2\ntrois\n');
    expect(d.diff).toBe('--- a/notes.md\n+++ b/notes.md\n@@ -1,3 +1,3 @@\n un\n-deux\n+2\n trois\n');
    expect(d.cut).toBe(false);
  });
  it('fin de fichier sans saut de ligne : notée', function() {
    var d = lineDiffUnified('n', 'a\n', 'a\nb');
    expect(d.diff).toContain('+b\n\\ No newline at end of file');
  });
  it('relu par parseUnifiedDiff, numéroté', function() {
    var d = lineDiffUnified('n', 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n', 'a\nB\nc\nd\ne\nf\ng\nh\nI\nj\n');
    var p = parseUnifiedDiff(d.diff);
    expect(p.numbered).toBe(true);
    expect(p.changes).toBe(true);
  });
  it('deux hunks éloignés, deux en-têtes @@', function() {
    var lines = []; for (var i = 0; i < 30; i++) lines.push('l' + i);
    var after = lines.slice(); after[2] = 'X'; after[25] = 'Y';
    var d = lineDiffUnified('n', lines.join('\n') + '\n', after.join('\n') + '\n');
    expect((d.diff.match(/^@@ /gm) || []).length).toBe(2);
  });
  it('au-delà de la borne de différences : tooBig', function() {
    expect(lineDiffUnified('n', 'a\nb\nc\n', 'x\ny\nz\n', { maxD: 2 }).tooBig).toBe(true);
  });
  it('coupé au plafond avec la notice que reconnaît localCardDiff', function() {
    var a = [], b = [];
    for (var i = 0; i < 200; i++) { a.push('ligne ' + i); b.push('LIGNE ' + i); }
    var d = lineDiffUnified('n', a.join('\n'), b.join('\n'), { cap: 500 });
    expect(d.cut).toBe(true);
    expect(localCardDiff(d.diff).cut).toBe(500);
  });
});

describe('pruneVersions', function() {
  var now = 100 * 24 * 3600 * 1000;
  it('au plus N, la plus récente gardée', function() {
    var list = [];
    for (var i = 0; i < 5; i++) list.push({ id: 'v' + i, createdAt: now - i, size: 1 });
    expect(pruneVersions(list, now, { max: 3 })).toEqual(['v3', 'v4']);
  });
  it('octets cumulés', function() {
    var list = [{ id: 'a', createdAt: now, size: 60 }, { id: 'b', createdAt: now - 1, size: 60 }];
    expect(pruneVersions(list, now, { maxBytes: 100 })).toEqual(['b']);
  });
  it('âge, mais jamais la plus récente', function() {
    var old = now - 40 * 24 * 3600 * 1000;
    var list = [{ id: 'a', createdAt: old, size: 1 }, { id: 'b', createdAt: old - 1, size: 1 }];
    expect(pruneVersions(list, now)).toEqual(['b']);
  });
});

describe('libraryRestoreView', function() {
  var rec = libRec('file_v1', 'après');
  var entry = function(extra) {
    return Object.assign({ libraryWrite: { op: 'edit', fileId: 'file_v1', versionId: 'ver_1', shaAfter: libSha('après') } }, extra || {});
  };
  it('prêt, inchangé', function() {
    var v = libraryRestoreView(entry(), rec);
    expect(v.state).toBe('ready');
    expect(v.changed).toBe(false);
  });
  it('changé depuis l\'appel', function() {
    expect(libraryRestoreView(entry(), libRec('file_v1', 'autre')).changed).toBe(true);
  });
  it('défait : refaire seulement si le fichier est dans l\'état du défaire', function() {
    var e = entry({ libraryRestore: { state: 'undone', at: 1, versionId: 'ver_2', shaAfter: libSha('après') } });
    expect(libraryRestoreView(e, rec).canRedo).toBe(true);
    expect(libraryRestoreView(e, libRec('file_v1', 'x')).canRedo).toBe(false);
  });
  it('dépôt défait : refaire si le fichier est absent', function() {
    var e = { libraryWrite: { op: 'promote', fileId: 'file_v1', versionId: null, shaAfter: 'x' },
      libraryRestore: { state: 'undone', at: 1, versionId: 'ver_3', shaAfter: null } };
    expect(libraryRestoreView(e, null).canRedo).toBe(true);
    expect(libraryRestoreView(e, rec).canRedo).toBe(false);
  });
  it('édition sans version : rien à offrir', function() {
    expect(libraryRestoreView({ libraryWrite: { op: 'edit', fileId: 'file_v1', versionId: null } }, rec)).toBe(null);
  });
});

describe('libellés et lignes au modèle', function() {
  it('ack : selon la réponse', function() {
    expect(libraryWriteAckText({ kind: 'file_edited', resourceName: 'n.md', editsCount: 2 })).toBe('Fichier modifié : n.md (2 passages)');
    expect(libraryWriteAckText({ kind: 'file_edited', resourceName: 'n.md', pending: true })).toBe('Modification demandée : n.md');
    expect(libraryWriteAckText({ kind: 'file_written', resourceName: 'n.md', answer: 'refuse' })).toBe('Remplacement refusé : n.md');
    expect(libraryWriteAckText({ kind: 'file_promote', resourceName: 'n.md', answer: 'reloaded' })).toBe('Dépôt sans réponse : n.md');
    expect(libraryWriteAckText({ kind: 'file_promote', resourceName: 'n.md' })).toBe('Fichier ajouté à la bibliothèque : n.md');
  });
  it('ligne au modèle d\'un défaire, dans son propre bloc', function() {
    var e = { resourceName: 'n.md', libraryWrite: { op: 'edit', fileId: 'file_ab' } };
    var line = libraryRestoreNoteText(e, 'undo');
    expect(line).toContain('miaou__files__edit');
    expect(line).toContain('file-ab');
    var block = localRestoreNotesBlock(['local x', { library: true, text: line }]);
    expect(block).toContain('Fichiers locaux :\n- local x');
    expect(block).toContain('Bibliothèque de l’Espace :\n- ' + line);
  });
  it('résultat provisoire à la pose, par outil', function() {
    expect(questionPendingResult('miaou__files__edit')).toContain('Rien n\'a été modifié.');
    expect(questionPendingResult('miaou__files__promote')).toContain('Rien n\'a été ajouté.');
    expect(questionPendingResult()).toBe(askConfirmationResultText('reloaded'));
  });
  it('agent : les écritures de bibliothèque et de skill hors de sa trousse', function() {
    expect(AGENT_EXCLUDED_TOOLS.indexOf('miaou__files__edit') >= 0).toBe(true);
    expect(AGENT_EXCLUDED_TOOLS.indexOf('miaou__files__write') >= 0).toBe(true);
    expect(AGENT_EXCLUDED_TOOLS.indexOf('miaou__skills__replace') >= 0).toBe(true);
    expect(AGENT_EXCLUDED_TOOLS.indexOf('miaou__files__promote') >= 0).toBe(false);
  });
});

describe('outils de la bibliothèque sous mode', function() {
  var saved = {};
  var space = {};
  var asked = [];
  var answer = null;
  var versions = [];
  var CTX = { convId: 'clib', spaceId: 'slib' };
  function setup(mode, extra) {
    _pendingToolAcks.length = 0;
    asked = []; versions = []; answer = null;
    space = Object.assign({ id: 'slib', name: 'Lib', libraryMode: mode }, extra || {});
    saved.getSpace = getSpace; saved.put = putResource; saved.ver = storeLibraryVersion;
    saved.ask = askInternalQuestion; saved.refusal = askUserRefusal;
    getSpace = function(id) { return id === 'slib' ? space : saved.getSpace(id); };
    putResource = function(rec) { return Promise.resolve(rec.id); };
    storeLibraryVersion = function(rec, reason) { versions.push({ rec: rec, reason: reason }); return Promise.resolve('ver_' + versions.length); };
    askInternalQuestion = function(ctx, spec) {
      asked.push(spec);
      return { then: function(f) { return Promise.resolve(typeof answer === 'function' ? answer() : answer).then(f); } };
    };
  }
  function teardown() {
    getSpace = saved.getSpace; putResource = saved.put; storeLibraryVersion = saved.ver;
    askInternalQuestion = saved.ask; askUserRefusal = saved.refusal;
    _pendingToolAcks.length = 0;
    Object.keys(_resourceCache).forEach(function(k) { if (/^(file_lb|res_lb|file_)/.test(k) && (_resourceCache[k].spaceId === 'slib' || /^res_lb/.test(k))) delete _resourceCache[k]; });
  }
  function call(name, args) { return callTool('miaou__' + name, args, CTX); }
  function text(r) { return r && typeof r.then === 'function' ? runAsync(r).content[0].text : (r.content ? r.content[0].text : r); }
  function editArgs(id, old, neu, base) { return { id: id, edits: [{ old: old, new: neu }], expected_sha256: libSha(base) }; }

  it('Lecture seule : refusé, le refus nomme mode et source, rien écrit', function() {
    setup('read-only');
    try {
      _resourceCache['file_lb1'] = libRec('file_lb1', 'un deux');
      var t = text(call('files__edit', editArgs('file-lb1', 'deux', '2', 'un deux')));
      expect(t).toContain('lecture seule pour cette conversation (réglage de l\'Espace)');
      expect(utf8Decode(_resourceCache['file_lb1'].data)).toBe('un deux');
      expect(asked.length).toBe(0);
    } finally { teardown(); }
  });
  it('Fichiers libres : écrit sans question, version d\'avant rangée, ack avec défaire', function() {
    setup('accept-edits');
    try {
      _resourceCache['file_lb2'] = libRec('file_lb2', 'un deux');
      var r = call('files__edit', editArgs('file-lb2', 'deux', '2', 'un deux'));
      expect(r.asksUser === true).toBe(false);
      var t = text(r);
      expect(t).toContain('1 passage remplacé. Empreinte : sha256 ' + libSha('un 2') + '.');
      expect(utf8Decode(_resourceCache['file_lb2'].data)).toBe('un 2');
      expect(_resourceCache['file_lb2'].description).toBe('Notes de travail.');
      expect(asked.length).toBe(0);
      expect(versions.length === 1 && versions[0].reason === 'edit' && utf8Decode(versions[0].rec.data) === 'un deux').toBe(true);
      var ack = _pendingToolAcks.find(function(a) { return a.kind === 'file_edited'; });
      expect(ack.libraryWrite.versionId).toBe('ver_1');
      expect(ack.libraryWrite.shaAfter).toBe(libSha('un 2'));
      expect(ack.libraryDiff).toContain('\n-un deux\n');
      expect(ack.libraryDiff).toContain('\n+un 2\n');
    } finally { teardown(); }
  });
  it('Demander : promesse marquée asksUser, ack posé avant l\'attente, carte avec diff', function() {
    setup('ask');
    try {
      _resourceCache['file_lb3'] = libRec('file_lb3', 'un deux');
      answer = { action: 'accept', content: { decision: 'refuse' } };
      var r = call('files__edit', editArgs('file-lb3', 'deux', '2', 'un deux'));
      expect(r.asksUser).toBe(true);
      expect(_pendingToolAcks.some(function(a) { return a.kind === 'file_edited'; })).toBe(true);
      expect(asked.length).toBe(1);
      expect(asked[0].view.sections.some(function(s) { return s.kind === 'diff'; })).toBe(true);
      expect(asked[0].form.fields[0].options.map(function(o) { return o.label; })).toEqual(['Modifier', 'Refuser']);
      expect(text(r)).toBe('Refusé par l\'utilisateur sur la carte de MIAOU : rien n\'a été modifié.'
        + ' C\'est sa décision : ne lui repose pas la question et ne refais pas l\'appel de toi-même ; dis-lui que rien n\'a changé.');
      expect(utf8Decode(_resourceCache['file_lb3'].data)).toBe('un deux');
    } finally { teardown(); }
  });
  it('Demander, Modifier : écrit à la réponse', function() {
    setup('ask');
    try {
      _resourceCache['file_lb4'] = libRec('file_lb4', 'un deux');
      answer = { action: 'accept', content: { decision: 'apply' } };
      var r = runAsync(call('files__edit', editArgs('file-lb4', 'deux', '2', 'un deux')));
      expect(r.content[0].text).toContain('1 passage remplacé.');
      expect(r.ackFields.libraryWrite.fileId).toBe('file_lb4');
      expect(utf8Decode(_resourceCache['file_lb4'].data)).toBe('un 2');
    } finally { teardown(); }
  });
  it('Demander : fichier changé pendant la question → refusé, rien écrit (doit tomber sans la revérification)', function() {
    setup('ask');
    try {
      _resourceCache['file_lb5'] = libRec('file_lb5', 'un deux trois');
      answer = function() {
        // Un autre geste a modifié le fichier pendant que l'utilisateur lisait.
        _resourceCache['file_lb5'] = libRec('file_lb5', 'un deux TROIS');
        return { action: 'accept', content: { decision: 'apply' } };
      };
      var t = text(call('files__edit', editArgs('file-lb5', 'deux', '2', 'un deux trois')));
      expect(t).toContain('a changé pendant la question');
      expect(utf8Decode(_resourceCache['file_lb5'].data)).toBe('un deux TROIS');
      expect(versions.length).toBe(0);
    } finally { teardown(); }
  });
  it('Demander : réponse libre citée, rien écrit', function() {
    setup('ask');
    try {
      _resourceCache['file_lb6'] = libRec('file_lb6', 'a');
      answer = { action: 'accept', content: { text: 'plutôt b' } };
      var t = text(call('files__edit', editArgs('file-lb6', 'a', 'c', 'a')));
      expect(t).toBe('Refusé : rien n\'a été modifié. L\'utilisateur a répondu : « plutôt b »');
    } finally { teardown(); }
  });
  it('agent : édition refusée quel que soit le mode', function() {
    setup('accept-edits');
    askUserRefusal = function() { return 'agent'; };
    try {
      _resourceCache['file_lb7'] = libRec('file_lb7', 'a');
      expect(text(call('files__edit', editArgs('file-lb7', 'a', 'b', 'a')))).toBe(LIBRARY_NO_AGENT_EDIT);
      expect(utf8Decode(_resourceCache['file_lb7'].data)).toBe('a');
    } finally { teardown(); }
  });
  it('files__write : empreinte de la source passée → refus dédié', function() {
    setup('accept-edits');
    try {
      _resourceCache['file_lb8'] = libRec('file_lb8', 'ancien');
      _resourceCache['res_lb8'] = Object.assign(libRec('res_lb8', 'nouveau'), { kind: undefined, spaceId: undefined, conversationId: 'clib' });
      var t = text(call('files__write', { id: 'file-lb8', from: 'res_lb8', expected_sha256: libSha('nouveau') }));
      expect(t).toContain('est l\'empreinte de res_lb8, la source');
    } finally { teardown(); }
  });
  it('files__write : source identique → « contient déjà », rien écrit', function() {
    setup('accept-edits');
    try {
      _resourceCache['file_lb9'] = libRec('file_lb9', 'même');
      _resourceCache['res_lb9'] = Object.assign(libRec('res_lb9', 'même'), { kind: undefined, spaceId: undefined, conversationId: 'clib' });
      var t = text(call('files__write', { id: 'file-lb9', from: 'res_lb9', expected_sha256: libSha('même') }));
      expect(t).toContain('contient déjà exactement le contenu de res_lb9');
      expect(versions.length).toBe(0);
    } finally { teardown(); }
  });
  it('files__write : remplacé, nom gardé, type de la source, description rappelée', function() {
    setup('accept-edits');
    try {
      _resourceCache['file_lb10'] = libRec('file_lb10', 'ancien');
      _resourceCache['res_lb10'] = Object.assign(libRec('res_lb10', '{"a":1}'), { kind: undefined, spaceId: undefined, conversationId: 'clib', mime: 'application/json', name: 'x.json' });
      var t = text(call('files__write', { id: 'file-lb10', from: 'res_lb10', expected_sha256: libSha('ancien') }));
      expect(t).toContain('contenu remplacé par celui de res_lb10.');
      expect(t).toContain('Description actuelle : « Notes de travail. »');
      expect(_resourceCache['file_lb10'].name).toBe('notes.md');
      expect(_resourceCache['file_lb10'].mime).toBe('application/json');
      expect(versions[0].reason).toBe('write');
    } finally { teardown(); }
  });
  it('files__promote en Demander : carte de dépôt, pas d\'ask_confirmation', function() {
    setup('ask');
    try {
      _resourceCache['res_lb11'] = Object.assign(libRec('res_lb11', 'glossaire'), { kind: undefined, spaceId: undefined, conversationId: 'clib', name: 'glossaire.md' });
      answer = { action: 'accept', content: { decision: 'apply' } };
      var r = call('files__promote', { ref: 'res_lb11', description: 'Glossaire du projet.' });
      expect(r.asksUser).toBe(true);
      var out = runAsync(r);
      expect(asked[0].form.fields[0].options[0].label).toBe('Ajouter');
      expect(out.content[0].text).toContain('Fichier ajouté à la bibliothèque de l\'espace. Identifiant : file-');
      expect(out.content[0].text).toContain('Empreinte : sha256 ' + libSha('glossaire') + '.');
      var stored = _resourceCache[out.ackFields.libraryWrite.fileId];
      expect(stored.kind).toBe('library');
      expect(stored.description).toBe('Glossaire du projet.');
    } finally { teardown(); }
  });
  it('files__promote : un agent seulement en Fichiers libres', function() {
    setup('ask');
    askUserRefusal = function() { return 'agent'; };
    try {
      _resourceCache['res_lb12'] = Object.assign(libRec('res_lb12', 'x'), { kind: undefined, spaceId: undefined, conversationId: 'clib' });
      expect(text(call('files__promote', { ref: 'res_lb12', description: 'Un fichier.' }))).toBe(LIBRARY_NO_AGENT_PROMOTE);
      space.libraryMode = 'accept-edits';
      expect(text(call('files__promote', { ref: 'res_lb12', description: 'Un fichier.' }))).toContain('Fichier ajouté');
    } finally { teardown(); }
  });
  it('files__read d\'un binaire : en-tête avec empreinte', function() {
    setup('ask');
    try {
      var bin = new Uint8Array([0, 1, 2, 3]).buffer;
      _resourceCache['file_lb13'] = Object.assign(libRec('file_lb13', ''), { data: bin, size: 4, class: 'binary', mime: 'application/zip', name: 'a.zip' });
      var t = text(call('files__read', { id: 'file-lb13' }));
      expect(t.indexOf('file-lb13 · a.zip · ') === 0).toBe(true);
      expect(t).toContain('sha256 ' + sha256Hex(new Uint8Array(bin)));
    } finally { teardown(); }
  });
});
