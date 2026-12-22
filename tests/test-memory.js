// memory.js : écrivain unique, journal, annulation, cascades.

function _memState(memories, entries, epochs, proposals) {
  return { memories: memories || [], journal: { entries: entries || [], epochs: epochs || {} }, proposals: proposals || [] };
}
function _mem(id, content, more) {
  return Object.assign({ id: id, content: content, created_at: 1, updated_at: 1, suppressed: false, scope: 'sp1' }, more || {});
}
// Refuse toute écriture que `refuse(clé, valeur)` désigne, comme un quota plein.
function _withRefusedWrites(refuse, fn) {
  var real = localStorage.setItem;
  localStorage.setItem = function(k, v) {
    if (refuse(k, String(v))) { var e = new Error('plein'); e.name = 'QuotaExceededError'; throw e; }
    real(k, v);
  };
  try { return fn(); } finally { localStorage.setItem = real; }
}

describe('memoryApply — opérations', function() {
  it('ajout : souvenir, entrée de journal, provenance, epoch', function() {
    var st = _memState();
    var r = memoryApply(st, [{ op: 'add', entry: _mem('m1', 'x'), journalId: 'j1' }], { by: 'model', convId: 'c1', quote: 'cit' }, 100);
    var m = r.state.memories[0], e = r.state.journal.entries[0];
    expect([m.origin, m.convId, m.quote].join()).toBe('asked,c1,cit');
    expect([e.id, e.at, e.scope, e.by, e.op, e.memId, e.convId].join()).toBe('j1,100,sp1,model,add,m1,c1');
    expect(e.before).toBe(null);
    expect(e.after).toEqual({ content: 'x', suppressed: false, scope: 'sp1' });
    expect(r.state.journal.epochs).toEqual({ sp1: 'j1' });
    expect(st.memories.length + st.journal.entries.length).toBe(0);   // entrée non mutée
  });
  it('correction, retrait, rétablissement : before et after disent l\'écart', function() {
    var r = memoryApply(_memState([_mem('m1', 'a')]), [
      { op: 'edit', id: 'm1', content: 'b', journalId: 'j1' },
      { op: 'remove', id: 'm1', journalId: 'j2' },
      { op: 'restore', id: 'm1', journalId: 'j3' },
    ], { by: 'user' }, 50);
    var seen = r.state.journal.entries.map(function(e) { return e.op + ':' + e.before.content + e.before.suppressed + '>' + e.after.content + e.after.suppressed; });
    expect(seen).toEqual(['edit:afalse>bfalse', 'remove:bfalse>btrue', 'restore:btrue>bfalse']);
    expect(r.state.memories[0].updated_at).toBe(50);
  });
  it('rétablir lève aussi l\'avis et la marque « faute de place », pas « juste »', function() {
    var r = memoryApply(_memState([_mem('m1', 'a', { suppressed: true, verdict: 'useless' }), _mem('m2', 'b', { suppressed: true, pruned: true, verdict: 'right' })]),
      [{ op: 'restore', id: 'm1', journalId: 'j1' }, { op: 'restore', id: 'm2', journalId: 'j2' }], {}, 1);
    expect(r.state.memories[0].verdict === undefined).toBe(true);
    expect(r.state.memories[1].pruned === undefined).toBe(true);
    expect(r.state.memories[1].verdict).toBe('right');
  });
  it('promotion : inscrite dans l\'Espace quitté, epoch des deux portées', function() {
    var r = memoryApply(_memState([_mem('m1', 'a')]), [{ op: 'promote', id: 'm1', journalId: 'j1' }], {}, 1);
    expect(r.state.memories[0].scope).toBe('profile');
    expect(r.state.journal.entries[0].scope).toBe('sp1');
    expect(r.state.journal.epochs).toEqual({ profile: 'j1', sp1: 'j1' });
  });
  it('écriture automatique : non vue, et n\'avance aucun epoch', function() {
    var r = memoryApply(_memState([], [], { sp1: 'j0' }), [{ op: 'add', entry: _mem('m1', 'x'), journalId: 'j1' }], { by: 'auto', pass: 'p1' }, 1);
    expect(r.state.journal.epochs).toEqual({ sp1: 'j0' });
    expect(r.state.journal.entries[0].seen).toBe(false);
    expect(r.state.journal.entries[0].pass).toBe('p1');
    expect(r.state.memories[0].origin).toBe('auto');
  });
  it('suppression définitive : purge journal et propositions de CE souvenir', function() {
    var r = memoryApply(_memState([_mem('m1', 'secret'), _mem('m2', 'voisin')],
      [{ id: 'j1', memId: 'm1', scope: 'sp1' }, { id: 'j2', memId: 'm2', scope: 'sp1' }], {},
      [{ id: 'p1', memId: 'm1' }, { id: 'p2', spaceMemId: 'm1' }, { id: 'p3', memId: 'm2' }]),
      [{ op: 'forget', id: 'm1', journalId: 'j3' }], {}, 1);
    expect(r.state.memories.map(function(m) { return m.id; })).toEqual(['m2']);
    expect(r.state.journal.entries.map(function(e) { return e.id; })).toEqual(['j2']);
    expect(r.state.proposals.map(function(p) { return p.id; })).toEqual(['p3']);
    expect(r.state.journal.epochs.sp1).toBe('j3');
  });
  it('id inconnu refusé, sans arrêter les autres ; sans effet : ni écriture ni refus', function() {
    var r = memoryApply(_memState([_mem('m1', 'a')]), [
      { op: 'edit', id: 'absent', content: 'z', journalId: 'j1' },
      { op: 'edit', id: 'm1', content: 'a', journalId: 'j2' },
      { op: 'remove', id: 'm1', journalId: 'j3' },
    ], {}, 1);
    expect(r.refused[0].reason).toBe('missing');
    expect(r.unchanged.length).toBe(1);
    expect(r.applied.map(function(a) { return a.journalId; })).toEqual(['j3']);
    expect(r.state.journal.entries.length).toBe(1);
  });
  it('journal borné : les plus anciennes sortent, les epochs restent', function() {
    var old = [];
    for (var i = 0; i < MEMORY_JOURNAL_MAX; i++) old.push({ id: 'o' + i, memId: 'x', scope: 'sp2' });
    var r = memoryApply(_memState([], old, { sp2: 'o0' }), [{ op: 'add', entry: _mem('m1', 'x'), journalId: 'neuf' }], {}, 1);
    var e = r.state.journal.entries;
    expect(e.length).toBe(MEMORY_JOURNAL_MAX);
    expect(e[0].id).toBe('o1');
    expect(e[e.length - 1].id).toBe('neuf');
    expect(r.state.journal.epochs.sp2).toBe('o0');
  });
});

describe('memoryUndo — gardée par l\'état', function() {
  function done(before, op, by) {
    return memoryApply(_memState(before), [Object.assign({ journalId: 'j1' }, op)], { by: by || 'model' }, 10).state;
  }
  it('correction : ancien contenu rendu, entrée marquée, epoch avancé', function() {
    var r = memoryUndo(done([_mem('m1', 'a')], { op: 'edit', id: 'm1', content: 'b' }), 'j1', 'e2', 20);
    expect(r.ok).toBe(true);
    expect(r.state.memories[0].content).toBe('a');
    expect(r.state.journal.entries[0].undone).toBe(20);
    expect(r.state.journal.epochs.sp1).toBe('e2');
  });
  it('refusée si le souvenir a changé, a été écarté, promu ou supprimé depuis', function() {
    var base = done([_mem('m1', 'a')], { op: 'edit', id: 'm1', content: 'b' });
    var reasons = [{ op: 'edit', id: 'm1', content: 'c' }, { op: 'remove', id: 'm1' }, { op: 'promote', id: 'm1' }].map(function(op) {
      return memoryUndo(memoryApply(base, [Object.assign({ journalId: 'j2' }, op)], {}, 11).state, 'j1', 'e', 20).reason;
    });
    expect(reasons).toEqual(['changed', 'changed', 'changed']);
    expect(memoryUndo(Object.assign({}, base, { memories: [] }), 'j1', 'e', 20).reason).toBe('gone');
  });
  it('possible de nouveau si le souvenir est revenu à l\'état laissé', function() {
    var st = done([_mem('m1', 'a')], { op: 'edit', id: 'm1', content: 'b' });
    st = memoryApply(st, [{ op: 'remove', id: 'm1', journalId: 'j2' }, { op: 'restore', id: 'm1', journalId: 'j3' }], {}, 11).state;
    expect(memoryUndo(st, 'j1', 'e', 20).ok).toBe(true);
  });
  it('ajout demandé : disparaît ; ajout automatique : contre-exemple rétablissable', function() {
    var add = { op: 'add', entry: _mem('m1', 'x') };
    expect(memoryUndo(done([], add), 'j1', 'e', 20).state.memories.length).toBe(0);
    var m = memoryUndo(done([], add, 'auto'), 'j1', 'e', 20).state.memories[0];
    expect(m.suppressed && m.verdict).toBe('useless');
  });
  it('promotion annulée : retour dans l\'Espace', function() {
    var r = memoryUndo(done([_mem('m1', 'a')], { op: 'promote', id: 'm1' }), 'j1', 'e', 20);
    expect(r.state.memories[0].scope).toBe('sp1');
  });
  it('déjà annulée : ni refus ni réécriture ; entrée sortie du journal : dit', function() {
    var st = memoryUndo(done([_mem('m1', 'a')], { op: 'edit', id: 'm1', content: 'b' }), 'j1', 'e', 20).state;
    expect(memoryUndo(st, 'j1', 'e', 21)).toEqual({ ok: true, state: null });
    expect(memoryUndo(st, 'absent', 'e', 21).reason).toBe('evicted');
  });
});

describe('undoMemoryAck — acks neufs et anciens', function() {
  function seed(m) { localStorage.clear(); persistMemories([m]); }
  it('ack d\'avant le journal : même garde sur le contenu', function() {
    var ack = { kind: 'memory_update', id: 'm1', content: 'b', prevContent: 'a' };
    seed(_mem('m1', 'b'));
    expect(undoMemoryAck(ack).ok).toBe(true);
    expect(loadMemories()[0].content).toBe('a');
    seed(_mem('m1', 'retouché'));
    expect(undoMemoryAck(ack).reason).toBe('changed');
    expect(loadMemories()[0].content).toBe('retouché');
  });
  it('ancien ajout, ancien retrait, souvenir disparu, contenu d\'avant inconnu', function() {
    seed(_mem('m1', 'x'));
    expect(undoMemoryAck({ ackType: 'create', id: 'm1', content: 'autre' }).reason).toBe('changed');
    expect(undoMemoryAck({ ackType: 'delete', id: 'm1', content: 'x' }).reason).toBe('changed');   // pas écarté
    expect(undoMemoryAck({ ackType: 'update', id: 'm1', content: 'x' }).reason).toBe('unknown');
    expect(undoMemoryAck({ ackType: 'create', id: 'm1', content: 'x' }).ok).toBe(true);
    expect(loadMemories().length).toBe(0);
    expect(undoMemoryAck({ ackType: 'delete', id: 'm1', content: 'x' }).reason).toBe('gone');
  });
  it('entrée sortie du journal : repli sur ce que porte l\'ack', function() {
    seed(_mem('m1', 'b'));
    expect(undoMemoryAck({ kind: 'memory_update', id: 'm1', content: 'b', prevContent: 'a', journalId: 'perdu' }).ok).toBe(true);
    expect(loadMemories()[0].content).toBe('a');
  });
  it('journalId survit à la copie d\'un ack ; un refus a chacun son texte', function() {
    expect(copyAckFields({ kind: 'memory_create', journalId: 'j1' }, {}).journalId).toBe('j1');
    var texts = ['changed', 'gone', 'unknown', 'write', 'autre'].map(memoryUndoRefusalText);
    expect(texts.filter(function(t, i) { return texts.indexOf(t) === i; }).length).toBe(texts.length);
  });
});

describe('commitMemoryOps — tout ou rien', function() {
  it('souvenirs refusés : échec rendu, journal remis comme avant', function() {
    localStorage.clear();
    saveMemory(_mem('m1', 'a'));
    var j = localStorage.getItem(MEMORY_JOURNAL_KEY), m = localStorage.getItem(MEMORIES_KEY);
    var r = _withRefusedWrites(function(k) { return k === MEMORIES_KEY; }, function() { return editMemory('m1', 'b'); });
    expect(r).toEqual({ ok: false, reason: 'write', journalId: null });
    expect(localStorage.getItem(MEMORY_JOURNAL_KEY)).toBe(j);
    expect(localStorage.getItem(MEMORIES_KEY)).toBe(m);
  });
  it('stockage plein : le journal cède la place, « Oublier » passe', function() {
    localStorage.clear();
    saveMemory(_mem('m1', 'a'));
    for (var i = 0; i < 10; i++) editMemory('m1', 'version ' + i);
    var room = localStorage.getItem(MEMORY_JOURNAL_KEY).length;
    var r = _withRefusedWrites(function(k, v) { return k === MEMORY_JOURNAL_KEY && v.length > room; }, function() { return suppressMemory('m1'); });
    expect(r.ok).toBe(true);
    expect(loadMemories()[0].suppressed).toBe(true);
    var left = loadMemoryJournal().entries;
    expect(left.length > 0 && left.length < 11).toBe(true);
    expect(left[left.length - 1].id).toBe(r.journalId);   // la plus récente reste
  });
  it('souvenir inconnu : refus, rien d\'écrit', function() {
    localStorage.clear();
    expect(editMemory('absent', 'x').reason).toBe('missing');
    expect(localStorage.getItem(MEMORY_JOURNAL_KEY)).toBe(null);
  });
  it('stockage illisible : lu comme vide, jamais une exception', function() {
    localStorage.clear();
    localStorage.setItem(MEMORY_JOURNAL_KEY, '{pas du json');
    localStorage.setItem(MEMORY_PROPOSALS_KEY, '{}');
    localStorage.setItem(MEMORY_MARKS_KEY, '[]');
    expect(loadMemoryJournal()).toEqual({ entries: [], epochs: {} });
    expect(loadMemoryProposals()).toEqual([]);
    expect(loadMemoryMarks()).toEqual({});
  });
});

describe('outils memory__* — échec d\'écriture', function() {
  it('create, update, delete : ack d\'échec, jamais un succès annoncé', function() {
    localStorage.clear();
    saveMemory(_mem('m1', 'a', { scope: 'default' }));
    var calls = [['memory__create', { content: 'neuf', scope: 'space' }], ['memory__create', { content: 'neuf', scope: 'profile' }], ['memory__update', { id: 'm1', content: 'b', scope: 'space' }], ['memory__delete', { id: 'm1', scope: 'space' }]];
    _withRefusedWrites(function(k) { return k === MEMORIES_KEY; }, function() {
      calls.forEach(function(c) {
        var sink = createToolSink();
        var out = callTool(c[0], c[1], { spaceId: 'default', convId: 'c1', sink: sink });
        expect(flattenToolResult(out)).toContain('refusé');
        expect(sink.acks.map(function(a) { return a.kind; })).toEqual(['tool_failed']);
      });
    });
    expect(loadMemories().map(function(m) { return m.content + m.suppressed; })).toEqual(['afalse']);
  });
  it('réussite : l\'ack porte l\'entrée de journal, qui connaît sa conversation', function() {
    localStorage.clear();
    var sink = createToolSink();
    callTool('memory__create', { content: 'neuf', scope: 'space' }, { spaceId: 'default', convId: 'c1', sink: sink });
    var e = loadMemoryJournal().entries[0];
    expect(sink.acks[0].journalId).toBe(e.id);
    expect(e.by + e.convId).toBe('modelc1');
  });
});

describe('cascades de la mémoire', function() {
  it('conversation supprimée : ses citations partent, les souvenirs restent', function() {
    localStorage.clear();
    localStorage.setItem(MEMORY_MARKS_KEY, JSON.stringify({ c1: 5, c2: 6 }));
    localStorage.setItem(MEMORY_PROPOSALS_KEY, JSON.stringify([{ id: 'p1', convId: 'c1', quote: 'q' }]));
    saveMemory(_mem('m1', 'a'), { by: 'auto', convId: 'c1', quote: 'q1' });
    saveMemory(_mem('m2', 'b'), { by: 'auto', convId: 'c2', quote: 'q2' });
    dropMemoryConversation('c1');
    expect(loadMemories().map(function(m) { return m.id + (m.quote || ''); })).toEqual(['m1', 'm2q2']);
    expect(loadMemoryJournal().entries.map(function(e) { return e.quote || '-'; })).toEqual(['-', 'q2']);
    expect(loadMemoryProposals()[0].quote === undefined).toBe(true);
    expect(loadMemoryMarks()).toEqual({ c2: 6 });
  });
  it('Espace supprimé : souvenirs oubliés, journal, propositions et epoch de sa portée', function() {
    localStorage.clear();
    saveSpaces([{ id: 'default', name: 'G' }, { id: 'sp1', name: 'A' }]);
    localStorage.setItem(MEMORY_PROPOSALS_KEY, JSON.stringify([{ id: 'p1', target: 'profile', spaceId: 'sp1' }, { id: 'p2', target: 'profile', spaceId: 'default' }]));
    saveMemory(_mem('m1', 'a')); suppressMemory('m1');
    saveMemory(_mem('m2', 'b', { scope: 'default' }));
    saveMemory(_mem('m3', 'c', { scope: 'profile' }));
    deleteSpaceEntry('sp1');
    expect(loadMemories().map(function(m) { return m.id; })).toEqual(['m2', 'm3']);
    expect(loadMemoryJournal().entries.map(function(e) { return e.scope; })).toEqual(['default', 'profile']);
    expect(Object.keys(loadMemoryJournal().epochs).sort()).toEqual(['default', 'profile']);
    expect(loadMemoryProposals().map(function(p) { return p.id; })).toEqual(['p2']);
  });
});

describe('sauvegarde — clés de mémoire', function() {
  it('journal et propositions exportés, repères non', function() {
    var p = buildExportPayload({ 'miaou-memory-journal': { entries: [{ id: 'j1' }], epochs: { sp1: 'j1' } }, 'miaou-memory-proposals': [{ id: 'p1' }] }, [], []);
    expect(p.localStorage['miaou-memory-journal']).toEqual({ entries: [{ id: 'j1' }], epochs: { sp1: 'j1' } });
    expect(p.localStorage['miaou-memory-proposals']).toEqual([{ id: 'p1' }]);
    expect(buildExportPayload({}, [], []).localStorage['miaou-memory-journal']).toEqual({ entries: [], epochs: {} });
    expect(EXPORT_KEYS.indexOf(MEMORY_MARKS_KEY)).toBe(-1);
    expect(EXPORT_KEYS.indexOf(MEMORY_JOURNAL_KEY) !== -1 && EXPORT_KEYS.indexOf(MEMORY_PROPOSALS_KEY) !== -1).toBe(true);
  });
});

// ── Propositions pour le profil ─────────────────────────────────────────────

function _toolIn(space, name, args) {
  var sink = createToolSink();
  var text = flattenToolResult(callTool('memory__' + name, args, { spaceId: space, convId: 'c1', sink: sink }));
  return { text: text, ack: sink.acks[0] };
}
function _view(ack) { return memoryProposalView(ack, loadMemoryProposals(), loadMemoryJournal().entries); }
function _contents() { return loadMemories().map(function(m) { return m.content + ':' + m.scope + (m.suppressed ? ':écarté' : ''); }); }

describe('propositions — créer, accepter, refuser', function() {
  function seedProfile() { localStorage.clear(); persistMemories([_mem('p1', 'thé', { scope: 'profile' })]); }

  it('create profil : écrit dans l\'Espace, attend ; accepté, le même souvenir passe au profil', function() {
    localStorage.clear();
    var r = _toolIn('sp1', 'create', { content: 'x', scope: 'profile' });
    expect(r.text).toContain('ATTEND');
    expect(_contents()).toEqual(['x:sp1']);
    expect(_view(r.ack).state).toBe('pending');
    expect(acceptMemoryProposal(r.ack.proposalId)).toEqual({ ok: true, reason: null });
    expect(_contents()).toEqual(['x:profile']);
    expect(loadMemories()[0].id).toBe(r.ack.id);
    expect(_view(r.ack).state).toBe('accepted');
    var e = loadMemoryJournal().entries;
    expect(e.map(function(x) { return x.by + ':' + x.op; })).toEqual(['model:add', 'user:promote']);
    expect(loadMemoryProposals().length).toBe(0);
    expect(acceptMemoryProposal(r.ack.proposalId).reason).toBe('closed');
  });
  it('update profil accepté : profil corrigé, copie effacée et non écartée', function() {
    seedProfile();
    var r = _toolIn('sp1', 'update', { id: 'p1', content: 'café', scope: 'profile' });
    expect([r.ack.prevContent, r.ack.content, r.ack.scope].join()).toBe('thé,café,profile');
    acceptMemoryProposal(r.ack.proposalId);
    expect(_contents()).toEqual(['café:profile']);
    expect(_view(r.ack).state).toBe('accepted');
  });
  it('update profil refusé : profil intact, la copie reste', function() {
    seedProfile();
    var r = _toolIn('sp1', 'update', { id: 'p1', content: 'café', scope: 'profile' });
    var epochs = JSON.stringify(loadMemoryJournal().epochs);
    expect(refuseMemoryProposal(r.ack.proposalId).ok).toBe(true);
    expect(_contents()).toEqual(['thé:profile', 'café:sp1']);
    expect(_view(r.ack).state).toBe('refused');
    expect(JSON.stringify(loadMemoryJournal().epochs)).toBe(epochs);   // rien d'écrit pour le modèle
    expect(refuseMemoryProposal(r.ack.proposalId).reason).toBe('closed');
  });
  it('delete profil : accepté, le souvenir est retiré ; refusé, gardé', function() {
    seedProfile();
    var r = _toolIn('sp1', 'delete', { id: 'p1', scope: 'profile' });
    expect(r.ack.journalId == null).toBe(true);   // rien n'est fait, rien à annuler
    refuseMemoryProposal(r.ack.proposalId);
    expect(_contents()).toEqual(['thé:profile']);
    r = _toolIn('sp1', 'delete', { id: 'p1', scope: 'profile' });
    acceptMemoryProposal(r.ack.proposalId);
    expect(_contents()).toEqual(['thé:profile:écarté']);
  });
  it('écriture refusée par le navigateur : la proposition reste en attente', function() {
    seedProfile();
    var r = _toolIn('sp1', 'delete', { id: 'p1', scope: 'profile' });
    var out = _withRefusedWrites(function(k) { return k === MEMORIES_KEY; }, function() { return acceptMemoryProposal(r.ack.proposalId); });
    expect(out.reason).toBe('write');
    expect(_view(r.ack).state).toBe('pending');
    expect(_contents()).toEqual(['thé:profile']);
  });
  it('annuler l\'ack d\'un create ou d\'un update de profil emporte la proposition', function() {
    seedProfile();
    [['create', { content: 'x', scope: 'profile' }], ['update', { id: 'p1', content: 'café', scope: 'profile' }]].forEach(function(c) {
      var r = _toolIn('sp1', c[0], c[1]);
      expect(loadMemoryProposals().length).toBe(1);
      expect(undoMemoryAck(r.ack).ok).toBe(true);
      expect(_contents()).toEqual(['thé:profile']);
      expect(loadMemoryProposals().length).toBe(0);
    });
    // Même geste quand l'entrée de journal est sortie : jamais l'ancien texte du profil dans la copie.
    var r = _toolIn('sp1', 'update', { id: 'p1', content: 'café', scope: 'profile' });
    localStorage.setItem(MEMORY_JOURNAL_KEY, '{}');
    expect(undoMemoryAck(r.ack).ok).toBe(true);
    expect(_contents()).toEqual(['thé:profile']);
  });
});

describe('propositions — doublons, plafonds, péremption', function() {
  function prop(id, more) { return Object.assign({ id: id, target: 'profile', op: 'remove', spaceId: 'sp1', memId: 'p1', before: 'thé', content: null }, more || {}); }
  function propose(st, p, by) { return memoryApply(st, [{ op: 'propose', proposal: p, journalId: 'j' }], { by: by }, 5); }

  it('identique en attente : pas de doublon, ni de seconde copie', function() {
    localStorage.clear();
    var a = _toolIn('sp1', 'create', { content: 'x', scope: 'profile' }), b = _toolIn('sp1', 'create', { content: 'x', scope: 'profile' });
    expect(b.text).toBe(a.text);
    expect([b.ack.id, b.ack.proposalId, b.ack.journalId]).toEqual([a.ack.id, a.ack.proposalId, null]);   // rien écrit, rien à annuler
    expect(loadMemories().length + loadMemoryProposals().length).toBe(2);
  });
  it('identique refusée : la passe s\'arrête, une demande explicite la remet en attente', function() {
    var st = _memState([_mem('p1', 'thé', { scope: 'profile' })], [], {}, [prop('a', { state: 'refused' })]);
    var auto = propose(st, prop('b'), 'auto');
    expect(auto.refused[0].reason).toBe('declined');
    expect(auto.state.proposals.map(function(p) { return p.id + p.state; })).toEqual(['arefused']);
    var asked = propose(st, prop('b'), 'model');
    expect(asked.state.proposals.map(function(p) { return p.id + p.state; })).toEqual(['bpending']);
  });
  it('refusée puis redemandée : de nouveau en attente, sur la même copie', function() {
    localStorage.clear();
    persistMemories([_mem('p1', 'thé', { scope: 'profile' })]);
    [['create', { content: 'x', scope: 'profile' }], ['update', { id: 'p1', content: 'café', scope: 'profile' }]].forEach(function(c) {
      var a = _toolIn('sp1', c[0], c[1]);
      refuseMemoryProposal(a.ack.proposalId);
      var n = loadMemories().length, b = _toolIn('sp1', c[0], c[1]);
      expect(b.text).toBe(a.text);
      expect(_view(b.ack).state).toBe('pending');
      expect(loadMemories().length).toBe(n);
    });
  });
  it('seconde correction du même souvenir : une seule copie, la proposition suit', function() {
    localStorage.clear();
    persistMemories([_mem('p1', 'thé', { scope: 'profile' })]);
    var a = _toolIn('sp1', 'update', { id: 'p1', content: 'café', scope: 'profile' });
    var b = _toolIn('sp1', 'update', { id: 'p1', content: 'eau', scope: 'profile' });
    expect(_contents()).toEqual(['thé:profile', 'eau:sp1']);
    expect(loadMemoryProposals().map(function(p) { return p.content; })).toEqual(['eau']);
    expect(b.ack.proposalId).toBe(a.ack.proposalId);
    expect(undoMemoryAck(b.ack).ok).toBe(true);
    expect(loadMemoryProposals()[0].content).toBe('café');
    acceptMemoryProposal(a.ack.proposalId);
    expect(_contents()).toEqual(['café:profile']);
  });
  it('21e en attente : refusée et dite, sans évincer personne ; la copie est écrite', function() {
    localStorage.clear();
    for (var i = 0; i < MEMORY_PROPOSALS_PENDING_MAX; i++) _toolIn('sp1', 'create', { content: 'n' + i, scope: 'profile' });
    var first = loadMemoryProposals()[0].id;
    var r = _toolIn('sp1', 'create', { content: 'de trop', scope: 'profile' });
    expect(r.text).toContain('PAS proposé');
    expect(r.text.indexOf('ATTEND')).toBe(-1);
    expect(_view(r.ack).state).toBe('full');
    expect(loadMemoryProposals().length).toBe(MEMORY_PROPOSALS_PENDING_MAX);
    expect(loadMemoryProposals()[0].id).toBe(first);
    expect(loadMemories().length).toBe(MEMORY_PROPOSALS_PENDING_MAX + 1);
  });
  it('file pleine, copie déjà là : rien d\'écrit, et le dit', function() {
    localStorage.clear();
    persistMemories([_mem('m1', 'x')]);
    for (var i = 0; i < MEMORY_PROPOSALS_PENDING_MAX; i++) _toolIn('sp2', 'create', { content: 'n' + i, scope: 'profile' });
    var r = _toolIn('sp1', 'create', { content: 'x', scope: 'profile' });
    expect(r.text).toContain('Identifiant : m1');
    expect(r.text).toContain('PAS proposé');
  });
  it('51e refusée : la plus ancienne sort, celles en attente restent', function() {
    var list = [prop('attente', { content: 'z', state: 'pending', memId: null }), prop('cible', { content: 'y', state: 'pending', memId: null })];
    for (var i = 0; i < MEMORY_PROPOSALS_REFUSED_MAX; i++) list.push(prop('r' + i, { content: 'n' + i, state: 'refused' }));
    var out = memoryApply(_memState([], [], {}, list), [{ op: 'refuse', id: 'cible' }], { by: 'user' }, 1).state.proposals;
    expect(out.filter(function(p) { return p.state === 'refused'; }).length).toBe(MEMORY_PROPOSALS_REFUSED_MAX);
    expect(out.some(function(p) { return p.id === 'r0'; })).toBe(false);
    expect(out.map(function(p) { return p.id; }).indexOf('attente')).toBe(0);
    expect(out[out.length - 1].id).toBe('cible');
  });
  it('souvenir visé modifié, écarté, ou copie écartée, promue : la proposition tombe', function() {
    [function() { editMemory('p1', 'retouché'); }, function() { suppressMemory('p1'); },
     function(c) { suppressMemory(c); }, function(c) { promoteMemory(c); }].forEach(function(change) {
      localStorage.clear();
      persistMemories([_mem('p1', 'thé', { scope: 'profile' })]);
      var r = _toolIn('sp1', 'update', { id: 'p1', content: 'café', scope: 'profile' });
      change(r.ack.id);
      expect(_view(r.ack).state).toBe('closed');
      var before = _contents();
      expect(acceptMemoryProposal(r.ack.proposalId).reason).toBe('closed');
      expect(_contents()).toEqual(before);
    });
  });
  it('l\'issue survit à la copie d\'un ack et au stockage vidé', function() {
    localStorage.clear();
    var ack = copyAckFields({ kind: 'memory_create', scope: 'profile', proposalId: 'x', proposalState: 'refused' }, {});
    expect(_view(ack).state).toBe('refused');
    expect(memoryProposalExportText(ack)).toContain('refusée');
    expect(_view({ kind: 'memory_create', scope: 'space' })).toBe(null);
  });
});

describe('outils memory__* — refus', function() {
  it('souvenir déjà retiré, contenu identique : dits, rien au journal', function() {
    localStorage.clear();
    persistMemories([_mem('m1', 'a'), _mem('m2', 'b', { suppressed: true }), _mem('p2', 'b', { suppressed: true, scope: 'profile' })]);
    [['update', { id: 'm2', content: 'z', scope: 'space' }], ['delete', { id: 'm2', scope: 'space' }], ['delete', { id: 'p2', scope: 'profile' }]].forEach(function(c) {
      var r = _toolIn('sp1', c[0], c[1]);
      expect(r.text).toContain('déjà retiré');
      expect(r.ack.kind).toBe('tool_failed');
    });
    expect(_toolIn('sp1', 'update', { id: 'm1', content: ' a ', scope: 'space' }).text).toContain('déjà ce contenu');
    expect(loadMemoryJournal().entries.length + loadMemoryProposals().length).toBe(0);
  });
  it('appelés par un agent : refusés, rien d\'écrit', function() {
    localStorage.clear();
    saveConversation({ id: 'r1', title: 'r', timestamp: 1, messages: [] });
    saveConversation({ id: 'ag1', title: '', timestamp: 2, messages: [], parentConvId: 'r1' });
    var sink = createToolSink();
    var text = flattenToolResult(callTool('memory__create', { content: 'x', scope: 'space' }, { spaceId: 'default', convId: 'ag1', sink: sink }));
    expect(text).toContain('Un agent');
    expect(loadMemories().length).toBe(0);
  });
});

// ── Souvenirs figés par conversation ────────────────────────────────────────

function _seeds(part, convId, spaceId) {
  return memoryEntriesFor(part, { convId: convId, spaceId: spaceId || 'sp1' }).map(function(e) { return e.id + '=' + e.content; }).join();
}
function _resetViews() {
  localStorage.clear();
  _convMemories.clear();
  saveMemory(_mem('m1', 'a'));
  saveMemory(_mem('p1', 'p', { scope: 'profile' }));
}
var _c1 = { convId: 'c1', spaceId: 'sp1' };

describe('memoryEntriesFor / pinConvMemories — une conversation garde ses souvenirs', function() {
  it('sans envoi : le stockage, et lire ne fige rien', function() {
    _resetViews();
    expect(_seeds('space', 'c1') + '|' + _seeds('profile', 'c1')).toBe('m1=a|p1=p');
    expect(_convMemories.size).toBe(0);
    editMemory('m1', 'b', { by: 'auto' });
    expect(_seeds('space', 'c1')).toBe('m1=b');
  });
  it('écriture automatique (ajout, correction, retrait) : rien ne bouge, dans les deux portées', function() {
    _resetViews();
    pinConvMemories(_c1);
    commitMemoryOps([{ op: 'edit', id: 'm1', content: 'b' }, { op: 'add', entry: _mem('m2', 'c') }, { op: 'remove', id: 'p1' }], { by: 'auto' });
    pinConvMemories(_c1);
    expect(_seeds('space', 'c1') + '|' + _seeds('profile', 'c1')).toBe('m1=a|p1=p');
    expect(_seeds('space', 'c2') + '|' + _seeds('profile', 'c2')).toBe('m1=b,m2=c|');
    expect([convMemoriesHeld('space', _c1), convMemoriesHeld('profile', _c1), convMemoriesHeld('space', { convId: 'c2', spaceId: 'sp1' })]).toEqual([true, true, false]);
  });
  it('écriture explicite, annulation : la vue tombe, les automatiques en attente entrent', function() {
    _resetViews();
    pinConvMemories(_c1);
    editMemory('m1', 'b', { by: 'auto' });
    var j = editMemory('p1', 'q', { by: 'model' }).journalId;
    expect(_seeds('space', 'c1') + '|' + _seeds('profile', 'c1')).toBe('m1=b|p1=q');
    pinConvMemories(_c1);
    undoMemoryJournal(j);
    expect(_seeds('profile', 'c1')).toBe('p1=p');
  });
  it('écriture explicite dans un autre Espace : la vue tient', function() {
    _resetViews();
    pinConvMemories(_c1);
    editMemory('m1', 'b', { by: 'auto' });
    saveMemory(_mem('x1', 'ailleurs', { scope: 'sp2' }));
    expect(_seeds('space', 'c1')).toBe('m1=a');
  });
  it('conversation déplacée : souvenirs de l\'Espace d\'arrivée', function() {
    _resetViews();
    saveMemory(_mem('x1', 'ailleurs', { scope: 'sp2' }));
    pinConvMemories(_c1);
    expect(_seeds('space', 'c1', 'sp2')).toBe('x1=ailleurs');
  });
  it('agent : la vue du parent si elle vaut encore, sinon le stockage', function() {
    _resetViews();
    pinConvMemories(_c1);
    editMemory('m1', 'b', { by: 'auto' });
    pinConvMemories({ convId: 'a1', spaceId: 'sp1' }, 'c1');
    expect(_seeds('space', 'a1')).toBe('m1=a');
    editMemory('m1', 'c');
    pinConvMemories({ convId: 'a2', spaceId: 'sp1' }, 'c1');
    expect(_seeds('space', 'a2')).toBe('m1=c');
  });
  it('lâchée à la suppression de la conversation ; sans conversation, rien à figer', function() {
    _resetViews();
    pinConvMemories(_c1);
    dropMemoryConversation('c1');
    pinConvMemories({ convId: null, spaceId: 'sp1' });
    expect(_convMemories.size).toBe(0);
  });
});

// ── Provenance, avis, ce que l'écran montre ─────────────────────────────────

describe('avis et provenance', function() {
  function one(m) { localStorage.clear(); persistMemories([m]); }
  var AUTO = { origin: 'auto', convId: 'c1', quote: 'cit', reason: 'r' };
  it('« juste » : posé, retiré, sans journal ni epoch ; pas sur un souvenir écarté', function() {
    one(_mem('m1', 'a', AUTO));
    expect(judgeMemory('m1', 'right').ok).toBe(true);
    expect(loadMemories()[0].verdict).toBe('right');
    judgeMemory('m1', null);
    expect(loadMemories()[0].verdict === undefined).toBe(true);
    expect(loadMemoryJournal()).toEqual({ entries: [], epochs: {} });
    suppressMemory('m1');
    expect(judgeMemory('m1', 'right').ok).toBe(false);
  });
  it('« faux », « inutile » : écarté avec l\'avis, epoch avancé ; annulé, « juste » revient', function() {
    ['wrong', 'useless'].forEach(function(v) {
      one(_mem('m1', 'a', Object.assign({ verdict: 'right' }, AUTO)));
      var j = judgeMemory('m1', v).journalId, m = loadMemories()[0];
      expect([m.suppressed, m.verdict, loadMemoryJournal().epochs.sp1 === j, loadMemoryJournal().entries[0].verdict]).toEqual([true, v, true, v]);
      undoMemoryJournal(j);
      expect(loadMemories()[0].suppressed === undefined && loadMemories()[0].verdict).toBe('right');
    });
  });
  it('modifié à l\'écran : écrit à la main, sans l\'ancienne preuve ; annulé, tout revient', function() {
    var before = _mem('m1', 'a', Object.assign({ verdict: 'right' }, AUTO));
    one(before);
    var j = editMemory('m1', 'b').journalId, m = loadMemories()[0];
    expect([m.origin, m.convId, m.quote, m.reason, m.verdict]).toEqual(['user', undefined, undefined, undefined, undefined]);
    undoMemoryJournal(j);
    m = loadMemories()[0];
    expect([m.content, m.origin, m.convId, m.quote, m.reason, m.verdict]).toEqual(['a', 'auto', 'c1', 'cit', 'r', 'right']);
  });
  it('corrigé par le modèle ou par une proposition : à la demande ; par la passe : origine gardée, preuve neuve', function() {
    [[{ by: 'model', convId: 'c2' }, 'asked,c2,'], [{ by: 'user', convId: 'c2', proposalId: 'p' }, 'asked,c2,'], [{ by: 'auto', convId: 'c2', quote: 'q2' }, 'user,c2,q2']].forEach(function(c) {
      one(_mem('m1', 'a', { origin: 'user' }));
      editMemory('m1', 'b', c[0]);
      var m = loadMemories()[0];
      expect([m.origin, m.convId, m.quote].join()).toBe(c[1]);
    });
  });
  it('conversation supprimée : sa citation part aussi de ce que le journal garde pour annuler', function() {
    one(_mem('m1', 'a', AUTO));
    editMemory('m1', 'b');
    dropMemoryConversation('c1');
    expect(localStorage.getItem(MEMORY_JOURNAL_KEY).indexOf('cit')).toBe(-1);
    expect(loadMemoryJournal().entries[0].prior.origin).toBe('auto');
  });
});

describe('ce que l\'écran montre des souvenirs', function() {
  it('occupation : actifs de la portée seulement', function() {
    expect(memoryUsage([_mem('a', 'abc'), _mem('b', 'de', { scope: 'profile' }), _mem('c', 'xyz', { suppressed: true })], 'sp1')).toBe(3);
  });
  it('un motif par façon d\'écarter, daté par le journal', function() {
    expect([{ verdict: 'wrong' }, { verdict: 'useless' }, { pruned: true }, {}].map(memoryDiscardText))
      .toEqual(['Jugé faux', 'Jugé inutile', 'Retiré faute de place', 'Oublié']);
    var e = [{ memId: 'm', at: 5, after: { suppressed: true } }, { memId: 'm', at: 9, undone: 10, after: { suppressed: true } }];
    expect([memoryDiscardedAt(e, 'm'), memoryDiscardedAt(e, 'x')]).toEqual([5, null]);
  });
  it('historique : récent d\'abord, le passage au profil des deux côtés, entrée sans contenu ignorée', function() {
    var st = memoryApply(_memState([_mem('m1', 'a'), _mem('m2', 'b')], [{ id: 'j0', scope: 'sp1' }]),
      [{ op: 'edit', id: 'm2', content: 'c', journalId: 'j1' }, { op: 'promote', id: 'm1', journalId: 'j2' }], {}, 1).state;
    var ids = function(sc) { return memoryJournalFor(st.journal.entries, sc).map(function(e) { return e.id; }).join(); };
    expect([ids('sp1'), ids('profile'), ids('sp2')]).toEqual(['j2,j1', 'j2', '']);
  });
  it('auteur : passe, modèle, main, proposition, et l\'avis', function() {
    expect([{ by: 'auto' }, { by: 'model' }, { by: 'user', verdict: 'wrong' }, { by: 'user', proposalId: 'p' }].map(memoryJournalAuthor))
      .toEqual(['MIAOU, automatiquement', 'Le modèle, à la demande', 'À la main, jugé faux', 'Proposition acceptée']);
  });
  it('conversation d\'origine : titre dans l\'Espace affiché seulement (piège 18)', function() {
    var convs = [{ id: 'c1', spaceId: 'sp1', title: 'Ici' }, { id: 'c2', spaceId: 'sp2', title: 'Secret' }], spaces = [{ id: 'sp2', name: 'Bêta' }];
    var ref = function(id, scope) { return memoryConvRef(id, scope, 'sp1', convs, spaces); };
    expect(ref('c1', 'sp1')).toEqual({ id: 'c1', title: 'Ici' });
    expect(ref('c2', 'sp1')).toEqual({ gone: true });
    expect(ref('c2', 'profile')).toEqual({ space: 'Bêta' });
    expect(ref('perdue', 'profile')).toEqual({ gone: true });
    expect(ref(undefined, 'sp1')).toBe(null);
  });
});
