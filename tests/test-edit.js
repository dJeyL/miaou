// Lot AZ-1 — empreintes, en-tête des lectures, noyau d'édition par passages,
// resource__edit (copie sur écriture), skills__replace, append concurrent.

// Empreinte du fichier de vecteurs, la même constante que côté miaou-mcp-servers
// (tests/test_local_edit_vectors.py) : une copie modifiée d'un seul côté rougit.
// Modifier la table = la recopier dans l'autre dépôt ET changer les deux constantes.
var EDIT_VECTORS_SHA256 = 'b315b014d499510282ba7ab59a28a235c37da309c395fe58b57ed389ea89449d';

function editRec(id, text, extra) {
  var data = utf8Encode(text);
  return Object.assign({ id: id, conversationId: 'c1', class: 'inline', mime: 'text/plain',
    name: 'notes.md', size: data.byteLength, data: data }, extra || {});
}
function shaOf(text) { return sha256Hex(new Uint8Array(utf8Encode(text))); }

describe('vecteurs communs d\'édition (F8)', function() {
  it('le fichier de vecteurs a l\'empreinte attendue (même constante que miaou-mcp-servers)', function() {
    expect(typeof EDIT_VECTORS_JSON).toBe('string');
    expect(sha256Hex(new Uint8Array(utf8Encode(EDIT_VECTORS_JSON)))).toBe(EDIT_VECTORS_SHA256);
  });
  it('EDITS_MAX est celui de la table', function() {
    expect(JSON.parse(EDIT_VECTORS_JSON).edits_max).toBe(EDITS_MAX);
  });
  var table = typeof EDIT_VECTORS_JSON === 'string' ? JSON.parse(EDIT_VECTORS_JSON).vectors : [];
  it('la table couvre au moins vingt cas', function() { expect(table.length >= 20).toBe(true); });
  table.forEach(function(v) {
    it('vecteur : ' + v.name, function() {
      // Joué au niveau du FICHIER (editTextRecord) : le BOM y est retiré puis remis.
      var rec = editRec('res_v', v.text);
      var out = editTextRecord(rec, v.edits, shaOf(v.text));
      if (v.refusal != null) {
        expect(out.ok).toBe(false);
        expect(out.message).toContain(v.refusal);
      } else {
        if (!out.ok) throw new Error('refusé : ' + out.message);
        expect(utf8Decode(out.record.data)).toBe(v.result);
      }
    });
  });
});

describe('applyTextEdits : messages', function() {
  it('absence : nomme le fichier et dit de recopier', function() {
    expect(applyTextEdits('abc', [{ old: 'z', new: 'y' }], 'n.md').message)
      .toBe('edits[0] : old introuvable dans « n.md » : recopie le texte exact.');
  });
  it('absence avec plusieurs entrées : « tel que lu »', function() {
    expect(applyTextEdits('abc', [{ old: 'a', new: 'x' }, { old: 'z', new: 'y' }], 'n.md').message)
      .toBe('edits[1] : old introuvable dans « n.md » : recopie le texte exact tel que lu, pas après les remplacements précédents.');
  });
  it('en-tête de lecture recopié dans old : indice', function() {
    var m = applyTextEdits('abc', [{ old: 'res_x1 · n.md · 3 o', new: 'y' }], 'n.md').message;
    expect(m).toContain('(sans l\'en-tête que donne la lecture)');
  });
  it('doublon : compte et élargir', function() {
    expect(applyTextEdits('a a a', [{ old: 'a', new: 'b' }], 'n.md').message)
      .toBe('edits[0] : old apparaît 3 fois dans « n.md » : élargis-le pour qu\'il soit unique.');
  });
  it('chevauchement : nomme les deux entrées', function() {
    expect(applyTextEdits('abcdef', [{ old: 'abcd', new: 'x' }, { old: 'cdef', new: 'y' }], 'n.md').message)
      .toBe('edits[0] et edits[1] se chevauchent dans « n.md » : réunis-les en une seule entrée.');
  });
  it('old ou new non texte', function() {
    expect(applyTextEdits('abc', [{ old: 'a' }], 'n.md').message).toBe('edits[0] : old et new : texte attendu.');
  });
  it('rend les positions dans le texte lu, triées', function() {
    expect(applyTextEdits('un deux trois', [{ old: 'trois', new: '3' }, { old: 'un', new: '1' }], 'n').spans)
      .toEqual([[0, 2], [8, 13]]);
  });
});

describe('editTextRecord', function() {
  it('remplace et pose l\'empreinte des nouveaux octets ; l\'original intact', function() {
    var rec = editRec('res_e1', 'alpha beta');
    var out = editTextRecord(rec, [{ old: 'beta', new: 'gamma' }], shaOf('alpha beta'));
    expect(out.ok).toBe(true);
    expect(utf8Decode(out.record.data)).toBe('alpha gamma');
    expect(out.record.sha256).toBe(shaOf('alpha gamma'));
    expect(out.sha).toBe(out.record.sha256);
    expect(out.record.size).toBe(11);
    expect(utf8Decode(rec.data)).toBe('alpha beta');
    expect(out.record.name).toBe('notes.md');
  });
  it('empreinte absente → refus', function() {
    expect(editTextRecord(editRec('res_e2', 'a'), [{ old: 'a', new: 'b' }], '').message).toContain('expected_sha256 requis');
  });
  it('empreinte fausse → « a changé depuis la lecture », sans citer l\'actuelle', function() {
    var out = editTextRecord(editRec('res_e3', 'a'), [{ old: 'a', new: 'b' }], shaOf('autre'));
    expect(out.message).toBe('« notes.md » a changé depuis la lecture : relis-le avant de le modifier.');
    expect(out.message.indexOf(shaOf('a')) >= 0).toBe(false);
  });
  it('empreinte tronquée → refus de forme, pas « a changé »', function() {
    var out = editTextRecord(editRec('res_e3b', 'a'), [{ old: 'a', new: 'b' }], shaOf('a').slice(0, 29));
    expect(out.message).toBe(EXPECTED_SHA_MALFORMED);
  });
  it('majuscules et préfixe sha256: tolérés', function() {
    var rec = editRec('res_e4', 'a');
    expect(editTextRecord(rec, [{ old: 'a', new: 'b' }], 'SHA256:' + shaOf('a').toUpperCase()).ok).toBe(true);
  });
  it('pièce jointe, bibliothèque, non res_ → refus de nature (textes edit)', function() {
    expect(editTextRecord(editRec('att_e5', 'a'), [{ old: 'a', new: 'b' }], shaOf('a')).message)
      .toBe('« notes.md » est une pièce jointe : elle est en lecture seule et ne peut pas être modifiée.');
    expect(editTextRecord(editRec('file_e6', 'a', { kind: 'library' }), [{ old: 'a', new: 'b' }], shaOf('a')).message)
      .toBe('« notes.md » est un fichier de la bibliothèque de l\'Espace : il est en lecture seule et ne peut pas être modifié.');
    expect(editTextRecord(editRec('x_e7', 'a'), [{ old: 'a', new: 'b' }], shaOf('a')).message)
      .toBe('« notes.md » n\'est pas une ressource de session : il ne peut pas être modifié.');
  });
  it('copie : la garde de nature ne s\'applique pas', function() {
    expect(editTextRecord(editRec('att_e8', 'a'), [{ old: 'a', new: 'b' }], shaOf('a'), null, { copy: true }).ok).toBe(true);
  });
  it('binaire → refus', function() {
    var data = new Uint8Array([0, 1, 2, 3]).buffer;
    var rec = { id: 'res_e9', class: 'binary', mime: 'application/octet-stream', name: 'b.bin', size: 4, data: data };
    expect(editTextRecord(rec, [{ old: 'a', new: 'b' }], sha256Hex(new Uint8Array(data))).message)
      .toBe('« b.bin » n\'est pas un fichier texte : il ne se modifie pas par passages.');
  });
  it('BOM conservé octet pour octet', function() {
    var text = '\uFEFFabc';
    var out = editTextRecord(editRec('res_e10', text), [{ old: 'abc', new: 'xyz' }], shaOf(text));
    var b = new Uint8Array(out.record.data);
    expect([b[0], b[1], b[2], b[3]]).toEqual([0xEF, 0xBB, 0xBF, 0x78]);
  });
  it('plafond (cap injecté) → refus nommant la taille', function() {
    var out = editTextRecord(editRec('res_e11', 'a'), [{ old: 'a', new: 'abcdef' }], shaOf('a'), 4);
    expect(out.ok).toBe(false);
    expect(out.message).toContain('Ressource trop volumineuse après modification : 6 o');
  });
});

describe('writeRefusalFor : textes de l\'append inchangés', function() {
  it('pièce jointe', function() {
    expect(appendRefusalFor(editRec('att_w1', 'a'))).toBe('« notes.md » est une pièce jointe : elle est en lecture seule ' +
      'et ne peut pas être prolongée. Pour écrire un résultat, crée une ressource avec miaou__resource__create et écris-y.');
  });
  it('res_ → pas de refus', function() {
    expect(writeRefusalFor(editRec('res_w2', 'a'), 'edit')).toBe('');
  });
});

describe('empreinte posée à l\'écriture (F1 (c\'))', function() {
  it('nouveau record : calculée', function() {
    var r = editRec('res_s1', 'abc');
    expect(resolveRecordSha256(r, null)).toBe(shaOf('abc'));
  });
  it('copie d\'écrivain aux octets neufs et à l\'empreinte périmée : recalculée', function() {
    var old = editRec('res_s2', 'abc', { sha256: shaOf('abc') });
    var next = Object.assign({}, old, { data: utf8Encode('abcd') });   // sha256 recopié, périmé
    expect(resolveRecordSha256(next, old)).toBe(shaOf('abcd'));
  });
  it('relecture IDB (tampon neuf, mêmes octets) : empreinte du cache reprise sans recalcul', function() {
    // Une empreinte VOLONTAIREMENT fausse dans le cache prouve qu'elle est reprise
    // (un recalcul rendrait la vraie).
    var cached = editRec('res_s3', 'abc', { sha256: 'f'.repeat(64) });
    var reread = Object.assign({}, cached, { data: utf8Encode('abc'), name: 'renommé.md' });
    expect(resolveRecordSha256(reread, cached)).toBe('f'.repeat(64));
  });
  it('relecture IDB aux octets différents : recalculée', function() {
    var cached = editRec('res_s4', 'abc', { sha256: 'f'.repeat(64) });
    var reread = Object.assign({}, cached, { data: utf8Encode('abd') });
    expect(resolveRecordSha256(reread, cached)).toBe(shaOf('abd'));
  });
  it('recordSha256 : un champ sans mémo n\'est pas cru', function() {
    var r = editRec('res_s5', 'abc', { sha256: 'e'.repeat(64) });
    expect(recordSha256(r)).toBe(shaOf('abc'));
  });
  it('_cacheStoredRecord : l\'empreinte persistée est crue pour ce tampon', function() {
    var r = editRec('res_s6', 'abc', { sha256: 'd'.repeat(64) });
    _cacheStoredRecord(r);
    try { expect(recordSha256(r)).toBe('d'.repeat(64)); } finally { delete _resourceCache['res_s6']; }
  });
  it('sameBytes', function() {
    expect(sameBytes(utf8Encode('abcdefgh1'), utf8Encode('abcdefgh1'))).toBe(true);
    expect(sameBytes(utf8Encode('abcdefgh1'), utf8Encode('abcdefgh2'))).toBe(false);
    expect(sameBytes(utf8Encode('abc'), utf8Encode('abcd'))).toBe(false);
  });
});

describe('en-tête des lectures (AZ-g)', function() {
  it('forme exacte', function() {
    expect(textReadHeader('file-1a', 'notes.md', 2458, 'a\nb\n', 'ab')).toBe('file-1a · notes.md · 2.4 Ko · 2 lignes · sha256 ab');
  });
  it('lignes : vide, sans \\n final, avec', function() {
    expect(textLineCount('')).toBe(0);
    expect(textLineCount('a')).toBe(1);
    expect(textLineCount('a\nb')).toBe(2);
    expect(textLineCount('a\nb\n')).toBe(2);
  });
  it('recall_attachment d\'une res_ texte : en-tête au handle passé, puis le texte', function() {
    _resourceCache['res_h1'] = editRec('res_h1', 'bonjour\n', { attId: 'att-90' });   // attId posé : pas de réservation (conversation absente du test)
    try {
      var r = runAsync(callInternalTool('recall_attachment', { ref: 'res_h1' }, { convId: 'c1', spaceId: 'default' }));
      expect(r.content[0].text).toBe('res_h1 · notes.md · 8 o · 1 ligne · sha256 ' + shaOf('bonjour\n') + '\n\nbonjour\n');
    } finally { delete _resourceCache['res_h1']; _pendingToolAcks.length = 0; }
  });
});

describe('validateResourceEditArgs', function() {
  var e = [{ old: 'a', new: 'b' }];
  it('file-… refusé : le refus nomme les outils de la bibliothèque', function() {
    expect(validateResourceEditArgs({ id: 'file-ab', edits: e, expected_sha256: 'x' }))
      .toBe('file-ab est un fichier de la bibliothèque de l\'Espace : il se modifie avec miaou__files__edit (par passages) ou miaou__files__write (en entier).');
  });
  it('res_, att-N et skill:<slug> acceptés', function() {
    expect(validateResourceEditArgs({ id: 'res_ab', edits: e, expected_sha256: 'x' })).toBe('');
    expect(validateResourceEditArgs({ id: 'att-3', edits: e, expected_sha256: 'x' })).toBe('');
    expect(validateResourceEditArgs({ id: 'skill:mon-truc', edits: e, expected_sha256: 'x' })).toBe('');
  });
  it('edits absent, expected_sha256 absent', function() {
    expect(validateResourceEditArgs({ id: 'res_ab', expected_sha256: 'x' })).toContain('edits vide');
    expect(validateResourceEditArgs({ id: 'res_ab', edits: e })).toContain('expected_sha256 requis');
  });
  it('parseSkillRef', function() {
    expect(parseSkillRef('skill:a_b-1')).toBe('a_b-1');
    expect(parseSkillRef('skill:a b')).toBe('');
    expect(parseSkillRef('res_x')).toBe('');
  });
});

describe('resource__edit : définition', function() {
  var def = TOOLS.find(function(t) { return t.name === 'resource__edit'; });
  it('forme unique, tout requis', function() {
    expect(def.inputSchema.required).toEqual(['id', 'edits', 'expected_sha256']);
    expect(def.inputSchema.properties.edits.items.required).toEqual(['old', 'new']);
    expect(def.inputSchema.properties.edits.maxItems).toBe(EDITS_MAX);
  });
  it('destructif', function() { expect(def.annotations.destructiveHint).toBe(true); });
});

describe('resource__edit : handler', function() {
  var savedPut;
  function setup() {
    _pendingToolAcks.length = 0;
    savedPut = putResource;
    putResource = function(rec) { return Promise.resolve(rec.id); };
  }
  function teardown() {
    putResource = savedPut;
    _pendingToolAcks.length = 0;
    Object.keys(_resourceCache).forEach(function(k) { if (/^(res|att)_ed/.test(k) || _resourceCache[k].conversationId === 'ced') delete _resourceCache[k]; });
  }
  function edit(args) {
    return runAsync(callInternalTool('resource__edit', args, { convId: 'ced', spaceId: 'default' })).content[0].text;
  }
  it('res_ : record modifié, ack, empreinte nouvelle dans le résultat', function() {
    setup();
    try {
      _resourceCache['res_ed1'] = editRec('res_ed1', 'un deux', { conversationId: 'ced' });
      var t = edit({ id: 'res_ed1', edits: [{ old: 'deux', new: '2' }], expected_sha256: shaOf('un deux') });
      expect(utf8Decode(_resourceCache['res_ed1'].data)).toBe('un 2');
      expect(t).toContain('1 passage remplacé. Empreinte : sha256 ' + shaOf('un 2') + '.');
      var ack = _pendingToolAcks.find(function(a) { return a.kind === 'resource_edited'; });
      expect(!!ack && ack.editsCount === 1 && ack.id === 'res_ed1').toBe(true);
    } finally { teardown(); }
  });
  it('pièce jointe : copie dans une nouvelle res_, pièce jointe intacte', function() {
    setup();
    try {
      _resourceCache['att_ed2'] = editRec('att_ed2', 'joint', { attId: 'att-7', conversationId: 'ced', name: 'piece.txt' });
      var t = edit({ id: 'att-7', edits: [{ old: 'joint', new: 'modifié' }], expected_sha256: shaOf('joint') });
      expect(utf8Decode(_resourceCache['att_ed2'].data)).toBe('joint');
      var m = t.match(/nouvelle ressource (res_[a-z0-9]+)/);
      expect(!!m).toBe(true);
      var copy = _resourceCache[m[1]];
      expect(utf8Decode(copy.data)).toBe('modifié');
      expect(copy.conversationId).toBe('ced');
      expect(copy.name).toBe('piece.txt');
      expect(t).toContain('att-7 est une pièce jointe, en lecture seule');
      var ack = _pendingToolAcks.find(function(a) { return a.kind === 'resource_edited'; });
      expect(ack.copiedFrom).toBe('att-7');
      expect(_pendingToolAcks.some(function(a) { return a.kind === 'resource_stored'; })).toBe(false);
    } finally { teardown(); }
  });
  it('deux éditions concurrentes à la même empreinte : la seconde est refusée', function() {
    // Doit tomber si _editBlock pose le cache APRÈS l'await (F7).
    setup();
    var release;
    putResource = function(rec) { return new Promise(function(r) { release = function() { r(rec.id); }; }); };
    try {
      _resourceCache['res_ed3'] = editRec('res_ed3', 'a b', { conversationId: 'ced' });
      var sha = shaOf('a b');
      var p1 = callInternalTool('resource__edit', { id: 'res_ed3', edits: [{ old: 'a', new: 'A' }], expected_sha256: sha }, { convId: 'ced', spaceId: 'default' });
      var p2 = callInternalTool('resource__edit', { id: 'res_ed3', edits: [{ old: 'b', new: 'B' }], expected_sha256: sha }, { convId: 'ced', spaceId: 'default' });
      __pump();
      if (release) release();
      var t2 = runAsync(p2).content[0].text;
      runAsync(p1);
      expect(t2).toContain('a changé depuis la lecture');
      expect(utf8Decode(_resourceCache['res_ed3'].data)).toBe('A b');
    } finally { teardown(); }
  });
  it('échec d\'écriture : cache remis', function() {
    setup();
    putResource = function() { return Promise.reject(new Error('quota')); };
    try {
      _resourceCache['res_ed4'] = editRec('res_ed4', 'abc', { conversationId: 'ced' });
      var t = edit({ id: 'res_ed4', edits: [{ old: 'b', new: 'X' }], expected_sha256: shaOf('abc') });
      expect(t).toContain('Échec d\'écriture');
      expect(utf8Decode(_resourceCache['res_ed4'].data)).toBe('abc');
    } finally { teardown(); }
  });
});

describe('_appendBlock concurrent (F7, défaut reproduit le 2026-12-20)', function() {
  it('deux ajouts lancés ensemble : les deux sont gardés', function() {
    // Doit tomber si _appendBlock pose le cache APRÈS l'await.
    var savedPut = putResource;
    var pending = [];
    putResource = function(rec) { return new Promise(function(r) { pending.push(function() { r(rec.id); }); }); };
    _resourceCache['res_ap1'] = editRec('res_ap1', 'BASE\n');
    try {
      var sink = createToolSink();
      var p1 = _appendBlock('res_ap1', 'A\n', false, sink);
      var p2 = _appendBlock('res_ap1', 'B\n', false, sink);
      __pump();
      pending.forEach(function(f) { f(); });
      runAsync(p1); runAsync(p2);
      expect(utf8Decode(_resourceCache['res_ap1'].data)).toBe('BASE\nA\nB\n');
      expect(_resourceCache['res_ap1'].sha256).toBe(shaOf('BASE\nA\nB\n'));
    } finally { putResource = savedPut; delete _resourceCache['res_ap1']; }
  });
});

describe('skills : en-tête, copie, remplacement (F11)', function() {
  it('skillReadHeader', function() {
    expect(skillReadHeader('memo', 'Mémo', 'ligne\n')).toBe('skill:memo · Mémo · 6 o · 1 ligne · sha256 ' + shaOf('ligne\n'));
  });
  it('skillEditSource : corps encodé, empreinte identique à celle de l\'en-tête', function() {
    var src = skillEditSource('memo', 'é\n');
    expect(recordSha256(src)).toBe(skillContentSha('é\n'));
    expect(src.name).toBe('memo.md');
  });
  it('skills__write en modification sans aucun champ : rien ne change, donc refus', function() {
    expect(skillsWriteChangesNothing({ slug: 'x', overwrite: true })).toBe(true);
    expect(skillsWriteChangesNothing({ slug: 'x', overwrite: true, content: '' })).toBe(false);
    expect(skillsWriteChangesNothing({ slug: 'x', overwrite: true, enabled: false })).toBe(false);
  });
  it('skills__write overwrite:true seul sur une skill existante → refus qui nomme la chaîne d\'édition', function() {
    upsertSkillCache({ slug: 'skw-az1', name: 'S', description: 'd', enabled: true });
    try {
      var r = callInternalTool('skills__write', { slug: 'skw-az1', overwrite: true }, { convId: 'c1', spaceId: 'default' });
      var t = r.content[0].text;
      expect(t).toContain('Rien à modifier dans « skw-az1 »');
      expect(t).toContain('miaou__resource__edit sur skill:skw-az1, puis miaou__skills__replace');
    } finally { removeSkillCache('skw-az1'); _pendingToolAcks.length = 0; }
  });
  it('skills__replace : forme unique, tout requis', function() {
    var def = TOOLS.find(function(t) { return t.name === 'skills__replace'; });
    expect(def.inputSchema.required).toEqual(['slug', 'from', 'expected_sha256']);
  });
});

describe('ack resource_edited', function() {
  it('libellés', function() {
    expect(resourceEditedAckText({ resourceName: 'n.md', editsCount: 2 })).toBe('Ressource modifiée : n.md (2 passages)');
    expect(resourceEditedAckText({ resourceName: 'p.txt', editsCount: 1, copiedFrom: 'att-1', id: 'res_x' }))
      .toBe('Pièce jointe copiée et modifiée : p.txt (1 passage) → res_x');
    expect(resourceEditedAckText({ resourceName: 'm.md', editsCount: 1, copiedFrom: 'skill:m', id: 'res_y' }))
      .toBe('Skill copiée et modifiée : m.md (1 passage) → res_y');
  });
  it('champs persistés', function() {
    expect(ACK_COPY_FIELDS.indexOf('editsCount') >= 0).toBe(true);
    expect(ACK_COPY_FIELDS.indexOf('copiedFrom') >= 0).toBe(true);
  });
  it('téléchargeable (seul ack de son appel)', function() {
    expect(ackDownloadTarget({ kind: 'resource_edited', id: 'res_z', resourceName: 'n', mime: 'text/plain' }))
      .toEqual({ by: 'resource', id: 'res_z', name: 'n', mime: 'text/plain' });
  });
});
