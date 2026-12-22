// tests/test-tools.js

// Helpers : flattenToolResult(callTool(...)) reproduit l'ancien runTool(name, args).
function ct(name, args) { return flattenToolResult(callTool(name, args)); }

// Appel d'un outil qui exige la lecture d'une skill (requiresSkill), pour les
// tests qui ne portent pas sur cette garde : l'ack de lecture est posé dans la
// file du lot juste avant l'appel, puis retiré par identité, pour ne rien laisser
// dans _pendingToolAcks que le test lirait ensuite. La garde elle-même est testée
// dans « Lecture de skill imposée avant un outil ».
function callAfterSkillRead(slug, name, args, ctx) {
  var read = { kind: 'skill_read', slug: slug };
  _pendingToolAcks.push(read);
  try { return callTool(name, args, ctx); }
  finally {
    var i = _pendingToolAcks.indexOf(read);
    if (i >= 0) _pendingToolAcks.splice(i, 1);
  }
}

describe('flattenToolResult', function() {
  it('renvoie une chaîne vide sur entrée nulle ou sans content', function() {
    expect(flattenToolResult(null)).toBe('');
    expect(flattenToolResult({})).toBe('');
    expect(flattenToolResult({ content: null })).toBe('');
  });
  it('extrait le texte d\'un seul bloc text', function() {
    expect(flattenToolResult({ content: [{ type: 'text', text: 'hello' }], isError: false })).toBe('hello');
  });
  it('joint plusieurs blocs text par un saut de ligne', function() {
    var r = flattenToolResult({ content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }], isError: false });
    expect(r).toBe('a\nb');
  });
  it('remplace les blocs non-text par un marqueur neutre, jamais le binaire (Correction A)', function() {
    var r = flattenToolResult({ content: [
      { type: 'image', data: 'AAAABBBBCCCC' },
      { type: 'text', text: 'visible' },
      { type: 'resource', resource: { blob: 'ZZZZ' } },
    ], isError: false });
    expect(r).toContain('visible');
    expect(r).toContain('[image rendue dans l\'interface]');
    expect(r).toContain('[ressource rendue dans l\'interface]');
    expect(r.indexOf('AAAABBBBCCCC')).toBe(-1);   // aucun base64 réinjecté
    expect(r.indexOf('ZZZZ')).toBe(-1);
  });
  it('resource avec text → passé au LLM (JSON structuré)', function() {
    var r = flattenToolResult({ content: [{ type: 'resource', resource: { text: '{"foo":1}', mimeType: 'application/json' } }], isError: false });
    expect(r).toBe('{"foo":1}');
  });
  it('résultat image-only → marqueur neutre, pas une chaîne vide', function() {
    var r = flattenToolResult({ content: [{ type: 'image', data: 'xxx', mimeType: 'image/png' }], isError: false });
    expect(r).toBe('[image rendue dans l\'interface]');
  });
  it('extrait le texte d\'un résultat isError: true (surfacé au modèle)', function() {
    var r = flattenToolResult({ content: [{ type: 'text', text: 'Erreur outil X : boom' }], isError: true });
    expect(r).toContain('Erreur');
    expect(r).toContain('boom');
  });
});

describe('callTool — dispatch registre', function() {
  it('renvoie { content, isError } pour un outil connu', function() {
    localStorage.clear();
    var res = callTool('conv__list', {});
    expect(typeof res).toBe('object');
    expect(Array.isArray(res.content)).toBeTruthy();
    expect(res.isError).toBe(false);
  });
  it('renvoie isError: true pour un outil inconnu', function() {
    var res = callTool('outil_qui_n_existe_pas', {});
    expect(res.isError).toBe(true);
    expect(res.content[0].type).toBe('text');
    expect(res.content[0].text).toContain('inconnu');
  });
  it('les blocs content sont de type text', function() {
    localStorage.clear();
    var res = callTool('conv__list', {});
    res.content.forEach(function(b) { expect(b.type).toBe('text'); });
  });
});

describe('callTool — outil inconnu (via flattenToolResult)', function() {
  it('retourne un message d\'erreur explicite', function() {
    var r = ct('outil_qui_n_existe_pas', {});
    expect(typeof r).toBe('string');
    expect(r).toContain('inconnu');
  });
});

describe('conv__get', function() {
  it('retourne résumé+keywords sans with_contents', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't', timestamp: 1000, summary: 's', keywords: ['k'] });
    var r = JSON.parse(ct('conv__get', { id: 'c1' }));
    expect(r.summary !== undefined).toBeTruthy();
    expect(r.messages).toBeFalsy();
  });
  it('inclut messages avec with_contents=true', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't', timestamp: 1000, summary: 's', keywords: ['k'] });
    saveConversation({ id: 'c1', title: 't', timestamp: 1000, messages: [{ role: 'user', content: 'salut' }] });
    var r = JSON.parse(ct('conv__get', { id: 'c1', with_contents: true }));
    expect(r.messages !== undefined).toBeTruthy();
  });
  it('introuvable si aucun souvenir', function() {
    localStorage.clear();
    var r = ct('conv__get', { id: 'inexistant' });
    expect(r).toContain('introuvable');
  });
  it('introuvable si le souvenir est une tombstone', function() {
    localStorage.clear();
    suppressSummary('c1');
    var r = ct('conv__get', { id: 'c1' });
    expect(r).toContain('introuvable');
  });
  it('pousse un ack conversation_read avec le titre quand trouvé', function() {
    localStorage.clear();
    clearPendingToolAcks();
    saveSummary('c1', { title: 'Mon titre', timestamp: 1000, summary: 's', keywords: [] });
    ct('conv__get', { id: 'c1' });
    var pending = getPendingToolAcks();
    expect(pending.length).toBe(1);
    expect(pending[0].kind).toBe('conversation_read');
    expect(pending[0].title).toBe('Mon titre');
  });
  it('pousse un ack d\'échec quand introuvable (jamais un conversation_read)', function() {
    localStorage.clear();
    clearPendingToolAcks();
    ct('conv__get', { id: 'inexistant' });
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(1);
    expect(acks[0].kind).toBe('tool_failed');
    expect(acks[0].name).toBe('miaou__conv__get');
    expect(acks[0].error).toBe(true);
  });
});

describe('conv__list', function() {
  it('sans since, liste toutes les conversations', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't1', timestamp: Date.parse('2026-03-01T00:00:00Z'), summary: 's', keywords: [] });
    saveSummary('c0', { title: 't0', timestamp: Date.parse('2025-01-01T00:00:00Z'), summary: 's', keywords: [] });
    var r = JSON.parse(ct('conv__list', {}));
    expect(Array.isArray(r)).toBeTruthy();
    expect(r.length).toBe(2);
  });
  it('rejette une date fournie mais invalide', function() {
    var r = ct('conv__list', { since: 'pas une date' });
    expect(r).toContain('invalide');
  });
  it('filtre par date', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't', timestamp: Date.parse('2026-03-01T00:00:00Z'), summary: 's', keywords: [] });
    saveSummary('c0', { title: 'vieux', timestamp: Date.parse('2025-01-01T00:00:00Z'), summary: 's', keywords: [] });
    var r = JSON.parse(ct('conv__list', { since: '2026-01-01T00:00:00Z' }));
    expect(Array.isArray(r)).toBeTruthy();
    expect(r.length).toBe(1);
    expect(r[0].id).toBe('c1');
  });
  it('exclut les tombstones', function() {
    localStorage.clear();
    suppressSummary('c1');
    var r = JSON.parse(ct('conv__list', { since: '2000-01-01T00:00:00Z' }));
    expect(r.length).toBe(0);
  });
  it('pousse un ack conversation_list avec le count post-filtre', function() {
    localStorage.clear();
    clearPendingToolAcks();
    saveSummary('c1', { title: 't', timestamp: Date.parse('2026-03-01T00:00:00Z'), summary: 's', keywords: [] });
    saveSummary('c0', { title: 'vieux', timestamp: Date.parse('2025-01-01T00:00:00Z'), summary: 's', keywords: [] });
    ct('conv__list', { since: '2026-01-01T00:00:00Z' });
    var pending = getPendingToolAcks();
    expect(pending.length).toBe(1);
    expect(pending[0].kind).toBe('conversation_list');
    expect(pending[0].count).toBe(1);
  });
  it('exclut la conversation courante (currentConvId)', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't1', timestamp: Date.parse('2026-03-01T00:00:00Z'), summary: 's', keywords: [] });
    saveSummary('c2', { title: 't2', timestamp: Date.parse('2026-03-02T00:00:00Z'), summary: 's', keywords: [] });
    currentConvId = 'c1';
    try {
      var r = JSON.parse(ct('conv__list', {}));
      expect(r.length).toBe(1);
      expect(r[0].id).toBe('c2');
    } finally {
      currentConvId = null;
    }
  });
  it('miaou_intent (outil interne) enrichit l\'ack et n\'atteint jamais le handler', function() {
    localStorage.clear();
    clearPendingToolAcks();
    saveSummary('c1', { title: 't', timestamp: Date.parse('2026-03-01T00:00:00Z'), summary: 's', keywords: [] });
    ct('conv__list', { since: '2000-01-01T00:00:00Z', miaou_intent: 'retrouver la conv sur X' });
    var pending = getPendingToolAcks();
    expect(pending.length).toBe(1);
    expect(pending[0].intent).toBe('retrouver la conv sur X');
  });
});

describe('acks d\'outils — helpers', function() {
  it('isAckRole reconnaît le rôle neuf et le legacy', function() {
    expect(isAckRole('tool-ack')).toBe(true);
    expect(isAckRole('memory-ack')).toBe(true);
    expect(isAckRole('assistant')).toBe(false);
    expect(isAckRole('user')).toBe(false);
  });
  it('ackKindOf : kind présent, legacy ackType, ou null', function() {
    expect(ackKindOf({ kind: 'conversation_read' })).toBe('conversation_read');
    expect(ackKindOf({ ackType: 'create' })).toBe('memory_create');
    expect(ackKindOf({ ackType: 'delete' })).toBe('memory_delete');
    expect(ackKindOf({})).toBe(null);
  });
  it('ackLabel mémoire reproduit les libellés existants', function() {
    expect(ackLabel('memory_create', { content: 'x' })).toContain('Mémorisé');
    expect(ackLabel('memory_update', { content: 'x' })).toContain('mis à jour');
    expect(ackLabel('memory_delete', { content: 'x' })).toContain('oublié');
    // delete sans content : pas de séparateur
    expect(ackLabel('memory_delete', {})).toBe('Souvenir oublié');
    // Avec une portée : la destination, et « ancien » → « nouveau ».
    var up = ackLabel('memory_update', { content: 'neuf', prevContent: 'vieux', scope: 'space' });
    expect(up).toContain('mémoire de MIAOU (espace)');
    expect(up.indexOf('vieux') < up.indexOf('→') && up.indexOf('→') < up.indexOf('neuf')).toBe(true);
    expect(ackLabel('memory_delete', { content: 'x', scope: 'profile' })).toContain('Retrait proposé');
  });
  it('ackLabel conversation_read : titre ou repli', function() {
    expect(ackLabel('conversation_read', { title: 'Titre' })).toContain('Titre');
    expect(ackLabel('conversation_read', {})).toContain('sans titre');
  });
  it('ackLabel conversation_list : branches 0 / 1 / n / null', function() {
    expect(ackLabel('conversation_list', { count: 0 })).toContain('Aucune');
    expect(ackLabel('conversation_list', { count: 1 })).toBe('1 conversation listée');
    expect(ackLabel('conversation_list', { count: 3 })).toBe('3 conversations listées');
    expect(ackLabel('conversation_list', {})).toContain('?');
  });
  it('ackLabel conversation_list : intent préfixe le libellé', function() {
    expect(ackLabel('conversation_list', { count: 3, intent: 'retrouver X' })).toBe('retrouver X\u00a0: 3 conversations listées');
    expect(ackLabel('conversation_list', { count: 0, intent: 'retrouver X' })).toBe('retrouver X\u00a0: Aucune conversation trouvée');
  });
  it('ackLabel mcp_call : breadcrumb avec les deux segments', function() {
    var lbl = ackLabel('mcp_call', { name: 'bench__echo' });
    expect(lbl).toContain('bench');
    expect(lbl).toContain('echo');
    expect(lbl).toContain('›');
  });
  it('ackLabel mcp_call : 3 segments (namespace gateway)', function() {
    var lbl = ackLabel('mcp_call', { name: 'gw__bench__echo' });
    expect(lbl).toContain('gw');
    expect(lbl).toContain('bench');
    expect(lbl).toContain('echo');
  });
  it('ackLabel mcp_call : segments vides filtrés (double/triple __)', function() {
    var lbl = ackLabel('mcp_call', { name: '__echo__' });
    expect(lbl).toContain('echo');
    // aucun segment vide ne produit de › orphelin
    expect(lbl.indexOf('››') >= 0).toBe(false);
  });
  it('ackLabel mcp_call : name absent → libellé neutre', function() {
    var lbl = ackLabel('mcp_call', {});
    expect(lbl).toContain('Appel');
  });
});

// ── B5 : l'intent n'enrichit que l'ack de SON propre outil ────────────────────
// Régression campagne 2026-07-09 : un handler qui sort en erreur précoce sans
// pousser d'ack ne doit pas voir son intent se coller à l'ack d'un outil
// antérieur du même tour multi-outils.
describe('callTool : intent ne déborde pas sur l\'ack d\'un outil précédent (B5)', function() {
  it('outil OK puis outil échouant : l\'intent du 2e va sur SON ack d\'échec, pas sur le 1er', function() {
    localStorage.clear();
    clearPendingToolAcks();
    // 1er appel : memory__create pousse un ack memory_create + son intent.
    callTool('memory__create', { content: 'un fait à retenir', scope: 'space', miaou_intent: 'intent-un' });
    // 2e appel : memory__update sur un id inexistant → 'Souvenir introuvable.'.
    // Depuis les acks d'échec, il pousse SON PROPRE ack tool_failed : l'intent du
    // 2e doit s'y poser, et surtout PAS réécrire celui du 1er (invariant B5).
    callTool('memory__update', { id: 'inexistant', content: 'x', scope: 'space', miaou_intent: 'intent-deux' });
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(2);
    expect(acks[0].kind).toBe('memory_create');
    expect(acks[0].intent).toBe('intent-un');
    expect(acks[1].kind).toBe('tool_failed');
    expect(acks[1].intent).toBe('intent-deux');
    expect(acks[1].name).toBe('miaou__memory__update');
    expect(acks[1].error).toBe(true);
  });
  it('deux outils poussant chacun un ack : chaque intent va sur le bon ack', function() {
    localStorage.clear();
    clearPendingToolAcks();
    callTool('memory__create', { content: 'premier fait', scope: 'space', miaou_intent: 'intent-A' });
    callTool('memory__create', { content: 'second fait', scope: 'space', miaou_intent: 'intent-B' });
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(2);
    expect(acks[0].intent).toBe('intent-A');
    expect(acks[1].intent).toBe('intent-B');
  });
});

// Tout appel interne laisse un ack. Un handler qui rendait sa chaîne sans en
// pousser laissait `onEnrichLastAck` (sans minLength) écraser le name/args/
// result de l'ack PRÉCÉDENT du tour : l'appel antérieur prenait l'identité du
// suivant, à l'écran comme dans le payload rejoué. La garde de callTool pose un
// ack neutre `tool_called` à sa place, quel que soit le handler.
describe('callTool : un handler interne sans ack reçoit un ack tool_called', function() {
  function withFakeTool(name, handler, fn) {
    TOOLS.push({ name: name, description: '', inputSchema: { type: 'object', properties: {} }, handler: handler });
    try { fn(); } finally {
      for (var i = TOOLS.length - 1; i >= 0; i--) if (TOOLS[i].name === name) TOOLS.splice(i, 1);
    }
  }
  it('l\'ack précédent du tour n\'est pas réécrit par l\'enrichissement du suivant', function() {
    localStorage.clear();
    clearPendingToolAcks();
    withFakeTool('test__noack', function() { return 'rien à signaler'; }, function() {
      callTool('memory__create', { content: 'un fait', scope: 'space', miaou_intent: 'intent-un' });
      updateLastPendingToolAck({ name: 'miaou__memory__create', args: { content: 'un fait' } });
      callTool('miaou__test__noack', { miaou_intent: 'intent-deux' });
      // Ce que fait onEnrichLastAck (main.js) pour un outil interne.
      updateLastPendingToolAck({ name: 'miaou__test__noack', args: { miaou_intent: 'intent-deux' }, result: 'rien à signaler' });
    });
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(2);
    expect(acks[0].kind).toBe('memory_create');
    expect(acks[0].name).toBe('miaou__memory__create');
    expect(acks[0].intent).toBe('intent-un');
    expect(acks[1].kind).toBe('tool_called');
    expect(acks[1].name).toBe('miaou__test__noack');
    expect(acks[1].intent).toBe('intent-deux');
    expect(acks[1].result).toBe('rien à signaler');
    expect(ackIsError(acks[1])).toBe(false);
  });
  it('un handler qui pousse son ack n\'en reçoit pas un second', function() {
    localStorage.clear();
    clearPendingToolAcks();
    callTool('memory__create', { content: 'un fait', scope: 'space' });
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(1);
    expect(acks[0].kind).toBe('memory_create');
  });
  it('le genre tool_called est connu du registre d\'acks', function() {
    expect(typeof ACK_KINDS.tool_called).toBe('object');
  });
});

// File du tour par boucle d'outils (AZ-0a). Avant, les acks d'un tour vivaient
// dans une file GLOBALE : pendant l'await d'un outil async de A, le tour d'une
// génération B la vidait dans son fil, et `settle` de A posait un tool_called
// parasite. Le runner n'attend pas les promesses : un thenable SYNCHRONE, résolu
// à la main, reproduit l'entrelacement (A attend, B passe, A reprend).
describe('callTool : la file du tour suit l\'appel, pas la page (AZ-0a)', function() {
  function syncDeferred() {
    var subs = [], settled = false, value;
    var promise = {
      then: function (onF) {
        var child = syncDeferred();
        var run = function (v) { child.resolve(onF ? onF(v) : v); };
        if (settled) run(value); else subs.push(run);
        return child.promise;
      },
    };
    return { promise: promise, resolve: function (v) {
      settled = true; value = v; subs.forEach(function (f) { f(v); });
    } };
  }
  function withFakeTool(name, handler, fn) {
    TOOLS.push({ name: name, description: '', inputSchema: { type: 'object', properties: {} }, handler: handler });
    try { fn(); } finally {
      for (var i = TOOLS.length - 1; i >= 0; i--) if (TOOLS[i].name === name) TOOLS.splice(i, 1);
    }
  }
  it('un appel porteur d\'une file y pousse son ack, rien dans la file globale', function() {
    localStorage.clear();
    clearPendingToolAcks();
    var sink = createToolSink();
    callTool('memory__create', { content: 'un fait', scope: 'space', miaou_intent: 'intent-un' }, { sink: sink });
    expect(getPendingToolAcks().length).toBe(0);
    expect(sink.acks.length).toBe(1);
    expect(sink.acks[0].kind).toBe('memory_create');
    expect(sink.acks[0].intent).toBe('intent-un');
  });
  it('le handler reçoit la file de l\'appel dans son ctx', function() {
    var seen = null;
    var sink = createToolSink();
    withFakeTool('test__ctxsink', function (args, ctx) { seen = ctx.sink; return 'ok'; }, function () {
      callTool('miaou__test__ctxsink', {}, { convId: 'c1', spaceId: 's1', sink: sink });
    });
    expect(seen === sink).toBe(true);
  });
  it('A attend, B passe un tour, A reprend : chaque trace reste dans sa file', function() {
    localStorage.clear();
    clearPendingToolAcks();
    var gate = syncDeferred();
    var sinkA = createToolSink(), sinkB = createToolSink();
    withFakeTool('test__slow', function (args, ctx) {
      var held = sinkOf(ctx);
      return gate.promise.then(function () { held.acks.push({ kind: 'test_slow' }); return 'fini'; });
    }, function () {
      // Tour de A : un outil synchrone, puis l'outil lent.
      callTool('memory__create', { content: 'fait de A', scope: 'space', miaou_intent: 'liste-A' }, { sink: sinkA });
      var pendingA = callTool('miaou__test__slow', { miaou_intent: 'lent-A' }, { sink: sinkA });
      // Tour complet de B pendant l'attente de A, puis vidage de SA file.
      callTool('memory__create', { content: 'fait de B', scope: 'space', miaou_intent: 'liste-B' }, { sink: sinkB });
      var drainedB = drainToolAcks(sinkB);
      expect(drainedB.length).toBe(1);
      expect(drainedB[0].intent).toBe('liste-B');
      // A reprend.
      gate.resolve();
      expect(typeof pendingA.then).toBe('function');
    });
    var kindsA = sinkA.acks.map(function (a) { return a.kind; }).join(',');
    expect(kindsA).toBe('memory_create,test_slow');
    expect(sinkA.acks[1].intent).toBe('lent-A');
    expect(getPendingToolAcks().length).toBe(0);
  });
  it('un handler synchrone qui marque son ack sans nommer de file vise celle de l\'appel', function() {
    clearPendingToolAcks();
    var sink = createToolSink();
    withFakeTool('test__mark', function () {
      toolAcks().push({ kind: 'files_read' });
      updateLastPendingToolAck({ error: true });   // geste de files__read (vision absente)
      return 'non présentable';
    }, function () {
      callTool('miaou__test__mark', {}, { sink: sink });
    });
    expect(sink.acks.length).toBe(1);
    expect(sink.acks[0].error).toBe(true);
    expect(getPendingToolAcks().length).toBe(0);
  });
  it('enrichissement borné sur la file de l\'appel (updateLastPendingToolAck)', function() {
    var sink = createToolSink();
    sink.acks.push({ kind: 'k1' });
    updateLastPendingToolAck({ intent: 'x' }, undefined, sink);
    expect(sink.acks[0].intent).toBe('x');
    updateLastPendingToolAck({ intent: 'y' }, 1, sink);
    expect(sink.acks[0].intent).toBe('x');
  });
  it('trace poussée hors section pendant une boucle ouverte : erreur console, file globale', function() {
    clearPendingToolAcks();
    var realError = console.error;
    var logged = 0;
    console.error = function () { logged++; };
    try {
      toolAcks().push({ kind: 'hors_boucle' });
      expect(logged).toBe(0);
      noteToolLoopOpen();
      try { toolAcks().push({ kind: 'oubli' }); } finally { noteToolLoopClosed(); }
      expect(logged).toBe(1);
      // Désignée, la file est servie sans bruit.
      noteToolLoopOpen();
      var sink = createToolSink();
      try { withToolSink(sink, function () { toolAcks().push({ kind: 'designee' }); }); } finally { noteToolLoopClosed(); }
      expect(logged).toBe(1);
      expect(sink.acks.length).toBe(1);
    } finally { console.error = realError; }
    var kinds = getPendingToolAcks().map(function (a) { return a.kind; }).join(',');
    expect(kinds).toBe('hors_boucle,oubli');
    clearPendingToolAcks();
  });
  it('vidages : la file de la boucle, sans toucher la globale', function() {
    clearPendingToolAcks();
    clearPendingToolBlocks();
    clearPendingImageInjections();
    var sink = createToolSink();
    sink.acks.push({ kind: 'a' });
    sink.blocks.push({ type: 'image' }, { type: 'image' });
    sink.images.push({ attId: 'att-1' });
    expect(pendingToolBlockCount(sink)).toBe(2);
    expect(drainToolAcks(sink).length).toBe(1);
    expect(drainToolBlocks(sink).length).toBe(2);
    expect(drainImageInjections(sink).length).toBe(1);
    expect(sink.acks.length + sink.blocks.length + sink.images.length).toBe(0);
    expect(pendingToolBlockCount()).toBe(0);
  });
});

// Champ de traçage (miaou_intent) : ajouté par MIAOU aux schémas, il ne doit
// pas distinguer deux appels par ailleurs identiques dans la borne de
// répétition.
describe('stripTraceArgs', function() {
  it('retire miaou_intent, garde le reste, ne mute pas l\'entrée', function() {
    var args = { q: 'x', miaou_intent: 'i' };
    var out = stripTraceArgs(args);
    expect(out).toEqual({ q: 'x' });
    expect(args.miaou_intent).toBe('i');
  });
  it('args absents ou non objet → objet vide', function() {
    expect(stripTraceArgs(null)).toEqual({});
    expect(stripTraceArgs(undefined)).toEqual({});
  });
});

describe('toolRepeatKey', function() {
  it('ignore miaou_intent', function() {
    var a = toolRepeatKey('t', JSON.stringify({ q: 'x', miaou_intent: 'premier' }));
    var b = toolRepeatKey('t', JSON.stringify({ q: 'x', miaou_intent: 'second' }));
    expect(a).toBe(b);
  });
  it('insensible à l\'ordre des clefs, y compris imbriquées', function() {
    expect(toolRepeatKey('t', '{"a":1,"b":{"x":1,"y":2}}')).toBe(toolRepeatKey('t', '{"b":{"y":2,"x":1},"a":1}'));
  });
  it('arguments distincts ou outils distincts → clefs distinctes', function() {
    expect(toolRepeatKey('t', '{"q":"x"}') === toolRepeatKey('t', '{"q":"y"}')).toBe(false);
    expect(toolRepeatKey('t', '{"q":"x"}') === toolRepeatKey('u', '{"q":"x"}')).toBe(false);
  });
  it('arguments illisibles → chaîne brute, deux malformés distincts restent distincts', function() {
    expect(toolRepeatKey('t', '{oops')).toBe('t:{oops');
    expect(toolRepeatKey('t', '{oops') === toolRepeatKey('t', '{nope')).toBe(false);
  });
  it('arguments vides → même clef que {}', function() {
    expect(toolRepeatKey('t', '')).toBe(toolRepeatKey('t', '{}'));
  });
});

// Les étapes sont nommées par MIAOU (étiqueteur, lot AW), jamais demandées au
// modèle qui travaille : rien n'en paraît dans les schémas ni la doctrine.
describe('toolDefinitions : aucun champ d\'étape demandé au modèle', function() {
  it('seul miaou_intent est ajouté, et la doctrine ne parle pas d\'étape', function() {
    localStorage.clear();
    saveSettings({ intentTracing: true, toolSteps: true });
    var d = toolDefinitions().find(function(x) { return x.function.name === 'miaou__conv__list'; });
    var extra = Object.keys(d.function.parameters.properties).filter(function(k) { return k.indexOf('miaou_') === 0; });
    expect(extra).toEqual(['miaou_intent']);
    expect(INTENT_DOCTRINE.indexOf('miaou_goal')).toBe(-1);
  });
});

// Position et `required` : ce sont eux qui font remplir miaou_intent aux
// modèles qui l'omettaient (sonde du 2026-12-19), pas la doctrine.
describe('toolDefinitions : miaou_intent en tête et requis', function() {
  it('première propriété, ajoutée à `required` sans toucher aux requis d\'origine', function() {
    localStorage.clear();
    saveSettings({ intentTracing: true });
    var defs = toolDefinitions();
    var d = defs.find(function(x) { return x.function.name === 'miaou__conv__get'; });
    expect(Object.keys(d.function.parameters.properties)[0]).toBe('miaou_intent');
    expect(d.function.parameters.required).toEqual(['id', 'miaou_intent']);
    var withIntent = defs.filter(function(x) { return x.function.parameters.properties && x.function.parameters.properties.miaou_intent; });
    expect(withIntent.length > 10).toBe(true);
    withIntent.forEach(function(x) {
      expect(Object.keys(x.function.parameters.properties)[0]).toBe('miaou_intent');
      expect(x.function.parameters.required.filter(function(k) { return k === 'miaou_intent'; }).length).toBe(1);
    });
  });
  it('le registre source n\'est pas muté', function() {
    localStorage.clear();
    saveSettings({ intentTracing: true });
    toolDefinitions();
    var src = exposedTools().find(function(t) { return t.name === 'miaou__conv__get'; });
    expect(src.inputSchema.required).toEqual(['id']);
    expect(Object.keys(src.inputSchema.properties).indexOf('miaou_intent')).toBe(-1);
  });
  it('traçage coupé : schéma intact, ni propriété ni requis', function() {
    localStorage.clear();
    saveSettings({ intentTracing: false });
    var d = toolDefinitions().find(function(x) { return x.function.name === 'miaou__conv__get'; });
    expect(Object.keys(d.function.parameters.properties).indexOf('miaou_intent')).toBe(-1);
    expect(d.function.parameters.required).toEqual(['id']);
  });
});

// updateLastPendingToolAck : garde minLength (support direct du correctif B5)
describe('updateLastPendingToolAck : garde minLength', function() {
  it('sans minLength : enrichit le dernier ack', function() {
    clearPendingToolAcks();
    _pendingToolAcks.push({ kind: 'memory_create', id: '1' });
    updateLastPendingToolAck({ intent: 'x' });
    expect(getPendingToolAcks()[0].intent).toBe('x');
  });
  it('minLength égal à la longueur courante : n\'enrichit pas (aucun ack neuf)', function() {
    clearPendingToolAcks();
    _pendingToolAcks.push({ kind: 'memory_create', id: '1' });
    updateLastPendingToolAck({ intent: 'y' }, 1);   // length (1) <= minLength (1)
    expect(getPendingToolAcks()[0].intent).toBe(undefined);
  });
  it('minLength inférieur à la longueur : enrichit (un ack a été poussé)', function() {
    clearPendingToolAcks();
    _pendingToolAcks.push({ kind: 'memory_create', id: '1' });
    updateLastPendingToolAck({ intent: 'z' }, 0);   // length (1) > minLength (0)
    expect(getPendingToolAcks()[0].intent).toBe('z');
  });
});

describe('toolDefinitions', function() {
  it('expose miaou__conv__get et miaou__conv__list (préfixés V2)', function() {
    var defs = toolDefinitions();
    var names = defs.map(function(d) { return d.function.name; });
    expect(names.indexOf('miaou__conv__get') >= 0).toBeTruthy();
    expect(names.indexOf('miaou__conv__list') >= 0).toBeTruthy();
  });
  it('conv__get et conv__list déclarent un booléen with_contents', function() {
    var defs = toolDefinitions();
    ['miaou__conv__get', 'miaou__conv__list'].forEach(function(name) {
      var d = defs.find(function(d) { return d.function.name === name; });
      expect(d.function.parameters.properties.with_contents.type).toBe('boolean');
    });
  });
  it('expose miaou__create/update/memory__delete et miaou__ask_confirmation', function() {
    var defs = toolDefinitions();
    var names = defs.map(function(d) { return d.function.name; });
    expect(names.indexOf('miaou__memory__create') >= 0).toBeTruthy();
    expect(names.indexOf('miaou__memory__update') >= 0).toBeTruthy();
    expect(names.indexOf('miaou__memory__delete') >= 0).toBeTruthy();
    expect(names.indexOf('miaou__ask_confirmation') >= 0).toBeTruthy();
    expect(names.indexOf('ask_confirmation') >= 0).toBeFalsy();   // plus de nom nu (AZ-0)
  });
  it('chaque définition est au format OpenAI (type function, parameters)', function() {
    toolDefinitions().forEach(function(d) {
      expect(d.type).toBe('function');
      expect(typeof d.function.name).toBe('string');
      expect(typeof d.function.parameters).toBe('object');
    });
  });
});

describe('about — aide utilisateur (lot I)', function() {
  function aboutTool() { return TOOLS.find(function(t) { return t.name === 'about'; }); }

  it('est enregistré et exposé préfixé miaou__about', function() {
    expect(aboutTool()).toBeTruthy();
    var names = toolDefinitions().map(function(d) { return d.function.name; });
    expect(names.indexOf('miaou__about') >= 0).toBeTruthy();
  });
  it('inputSchema : topic enum dérivé de Object.keys(HELP_CONTENT), required absent', function() {
    var schema = aboutTool().inputSchema;
    expect(schema.properties.topic.type).toBe('string');
    // Sous QuickJS HELP_CONTENT = {} → enum vide (assumé, audit §3) ; on vérifie
    // que c'est bien le tableau des clefs, pas une liste en dur.
    expect(Array.isArray(schema.properties.topic.enum)).toBe(true);
    expect(schema.properties.topic.enum.length).toBe(Object.keys(HELP_CONTENT).length);
    expect(schema.required === undefined || schema.required.length === 0).toBeTruthy();
  });
  it('handler : pousse un ack about_read avec le topic normalisé et retourne une string', function() {
    _pendingToolAcks.length = 0;
    // HELP_CONTENT vide sous QuickJS → topic inconnu retombe sur apercu (défaut),
    // lui-même absent → message d'indisponibilité (jamais un crash).
    var out = aboutTool().handler({ topic: 'espaces' });
    expect(typeof out).toBe('string');
    var ack = _pendingToolAcks[_pendingToolAcks.length - 1];
    expect(ack.kind).toBe('about_read');
    expect(ack.topic).toBe('apercu');   // 'espaces' absent de {} → défaut apercu
  });
  it('handler : topic absent → défaut apercu dans l\'ack', function() {
    _pendingToolAcks.length = 0;
    aboutTool().handler({});
    expect(_pendingToolAcks[_pendingToolAcks.length - 1].topic).toBe('apercu');
  });
  it('ackLabel about_read : topic ou repli apercu', function() {
    expect(ackLabel('about_read', { topic: 'espaces' })).toContain('espaces');
    expect(ackLabel('about_read', {})).toContain('apercu');
  });
});

describe('ask_confirmation — question posée dans le tour (AZ-0)', function() {
  function def() {
    return toolDefinitions().find(function(d) { return d.function.name === 'miaou__ask_confirmation'; });
  }
  function withConvs(fn) {
    localStorage.clear();
    saveConversation({ id: 'r1', title: 'r', timestamp: 1, messages: [] });
    saveConversation({ id: 'ag1', title: '', timestamp: 2, messages: [], parentConvId: 'r1' });
    try { return fn(); } finally {
      cancelMcpQuestions('r1');
      _mcpQuestions.delete('r1');
      localStorage.clear();
    }
  }

  it('exposé préfixé, question requise, miaou_intent en tête et requis quand le traçage est actif', function() {
    var saved = loadSettings().intentTracing;
    saveSettings(Object.assign({}, loadSettings(), { intentTracing: true }));
    try {
      var d = def();
      expect(d !== undefined).toBeTruthy();
      expect(d.function.parameters.properties.question.type).toBe('string');
      expect(Object.keys(d.function.parameters.properties)[0]).toBe('miaou_intent');
      expect(d.function.parameters.required).toEqual(['question', 'miaou_intent']);
    } finally {
      saveSettings(Object.assign({}, loadSettings(), { intentTracing: saved }));
    }
  });
  it('absent avec une liste blanche, et jamais délégable à un agent', function() {
    var names = toolDefinitions(['miaou__js__eval']).map(function(d) { return d.function.name; });
    expect(names).toEqual(['miaou__js__eval']);
    var names2 = toolDefinitions().map(function(d) { return d.function.name; });
    expect(agentDelegatableToolNames().indexOf('miaou__ask_confirmation') >= 0).toBe(false);
    // Personne ne dit « souviens-toi » à un agent : les écritures en mémoire non plus.
    ['create', 'update', 'delete'].forEach(function(n) {
      expect(names2.indexOf('miaou__memory__' + n) >= 0).toBe(true);
      expect(agentDelegatableToolNames().indexOf('miaou__memory__' + n) >= 0).toBe(false);
    });
  });
  it('la description dit la garantie du même tour (autre outil du même tour non exécuté)', function() {
    expect(def().function.description).toContain('dans le même tour, n\'est pas exécuté');
    expect(def().function.description.indexOf('tour suivant') >= 0).toBe(false);
  });
  it('toolAsksUser : marqué nu et préfixé ; ni un interne non marqué, ni un distant, ni un inconnu', function() {
    expect(toolAsksUser('ask_confirmation')).toBe(true);
    expect(toolAsksUser('miaou__ask_confirmation')).toBe(true);
    expect(toolAsksUser('miaou__memory__create')).toBe(false);
    expect(toolAsksUser('local__write')).toBe(false);
    expect(toolAsksUser('outil_inconnu')).toBe(false);
  });
  it('askConfirmationResultText : un texte par issue', function() {
    expect(askConfirmationResultText('yes')).toBe("L'utilisateur a répondu : oui.");
    expect(askConfirmationResultText('no')).toBe("L'utilisateur a répondu : non. N'agis pas.");
    expect(askConfirmationResultText('text', 'plutôt détaillées')).toBe("L'utilisateur n'a répondu ni oui ni non ; sa réponse : « plutôt détaillées »");
    expect(askConfirmationResultText('stopped')).toBe('Question abandonnée : la génération a été arrêtée avant la réponse.');
    expect(askConfirmationResultText('reloaded')).toBe('Question restée sans réponse : la page a été rechargée.');
    expect(questionPendingResult()).toBe(askConfirmationResultText('reloaded'));
  });
  it('askConfirmationOutcome : boutons, réponse libre, refus nu, abandon', function() {
    expect(askConfirmationOutcome({ action: 'accept', content: { decision: 'yes' } })).toBe('yes');
    expect(askConfirmationOutcome({ action: 'accept', content: { decision: 'no' } })).toBe('no');
    expect(askConfirmationOutcome({ action: 'accept', content: { text: 'autre' } })).toBe('text');
    expect(askConfirmationOutcome({ action: 'decline' })).toBe('no');
    expect(askConfirmationOutcome(null)).toBe('stopped');
  });
  it('agent : refus sans question, ack d\'échec seul', function() {
    withConvs(function() {
      var sink = createToolSink();
      var r = callTool('miaou__ask_confirmation', { question: 'Q ?' }, { convId: 'ag1', spaceId: DEFAULT_SPACE_ID, sink: sink });
      expect(typeof r.then).toBe('undefined');
      expect(r.content[0].text).toContain('un agent ne peut pas interroger');
      expect(sink.acks.map(function(a) { return a.kind; })).toEqual(['tool_failed']);
      expect(mcpQuestionPendingFor('ag1')).toBe(false);
    });
  });
  it('hors conversation : refus sans question', function() {
    var sink = createToolSink();
    var r = callTool('miaou__ask_confirmation', { question: 'Q ?' }, { convId: null, spaceId: DEFAULT_SPACE_ID, sink: sink });
    expect(r.content[0].text).toBe('Question impossible hors conversation.');
  });
  it('conversation racine : ack et intent au RETOUR SYNCHRONE, question en file, réponse au modèle', function() {
    withConvs(function() {
      var sink = createToolSink();
      var p = callTool('miaou__ask_confirmation', { question: 'Tu veux que je retienne : « réponses courtes » ?', miaou_intent: 'Confirmer' },
        { convId: 'r1', spaceId: DEFAULT_SPACE_ID, sink: sink });
      expect(typeof p.then).toBe('function');
      // Contrat d'un outil qui attend l'utilisateur : l'ack est dans la file avant toute attente, intent compris.
      expect(sink.acks.length).toBe(1);
      expect(sink.acks[0].kind).toBe('user_question');
      expect(sink.acks[0].question).toBe('Tu veux que je retienne : « réponses courtes » ?');
      expect(sink.acks[0].intent).toBe('Confirmer');
      expect(mcpQuestionPendingFor('r1')).toBe(true);
      var q = _mcpQuestions.get('r1')[0];
      expect(q.source).toBe('internal');
      expect(q.asker).toBe('MIAOU');
      // api.js vide la file pendant l'attente (onEarlyAcks).
      sink.acks.length = 0;
      _settleMcpQuestion('r1', q.id, { action: 'accept', content: { decision: 'yes' } });
      var r = runAsync(p);
      expect(r.content[0].text).toBe("L'utilisateur a répondu : oui.");
      expect(r.ackFields.answer).toBe('yes');
      // Réglé au retour synchrone : rien de parasite poussé à la résolution.
      expect(sink.acks.length).toBe(0);
    });
  });
  it('réponse libre : citée telle quelle, issue « text »', function() {
    withConvs(function() {
      var sink = createToolSink();
      var p = callTool('miaou__ask_confirmation', { question: 'Q ?' }, { convId: 'r1', spaceId: DEFAULT_SPACE_ID, sink: sink });
      var q = _mcpQuestions.get('r1')[0];
      _settleMcpQuestion('r1', q.id, { action: 'accept', content: { text: 'non, plutôt détaillées' } });
      var r = runAsync(p);
      expect(r.content[0].text).toBe("L'utilisateur n'a répondu ni oui ni non ; sa réponse : « non, plutôt détaillées »");
      expect(r.ackFields).toEqual({ answer: 'text', answerText: 'non, plutôt détaillées' });
    });
  });
  it('abandon (Stop) : résultat « abandonnée »', function() {
    withConvs(function() {
      var p = callTool('miaou__ask_confirmation', { question: 'Q ?' }, { convId: 'r1', spaceId: DEFAULT_SPACE_ID, sink: createToolSink() });
      cancelMcpQuestions('r1');
      var r = runAsync(p);
      expect(r.content[0].text).toBe('Question abandonnée : la génération a été arrêtée avant la réponse.');
      expect(r.ackFields.answer).toBe('stopped');
    });
  });
});

describe('registre MCP — annotations', function() {
  it('tous les outils TOOLS portent readOnlyHint et destructiveHint', function() {
    TOOLS.forEach(function(t) {
      expect(typeof t.annotations.readOnlyHint).toBe('boolean');
      expect(typeof t.annotations.destructiveHint).toBe('boolean');
    });
  });
  it('les outils de lecture sont readOnlyHint: true', function() {
    ['conv__get', 'conv__list'].forEach(function(name) {
      var t = TOOLS.find(function(t) { return t.name === name; });
      expect(t.annotations.readOnlyHint).toBe(true);
    });
  });
  it('les outils d\'écriture sont readOnlyHint: false', function() {
    ['memory__create', 'memory__update', 'memory__delete'].forEach(function(name) {
      var t = TOOLS.find(function(t) { return t.name === name; });
      expect(t.annotations.readOnlyHint).toBe(false);
    });
  });
  it('ask_confirmation est dans TOOLS, en lecture (répondre n\'écrit rien)', function() {
    var t = TOOLS.find(function(t) { return t.name === 'ask_confirmation'; });
    expect(t.annotations.readOnlyHint).toBe(true);
    expect(t.annotations.destructiveHint).toBe(false);
  });
});

describe('memory__create — écriture directe', function() {
  it('enregistre le souvenir, retourne un accusé avec identifiant et pousse un ack', function() {
    localStorage.clear();
    clearPendingToolAcks();
    var r = ct('memory__create', { content: 'préfère les réponses courtes', scope: 'space' });
    expect(r).toContain('enregistré');
    expect(r).toContain('Identifiant');
    var entries = listMemoryEntries();
    expect(entries.length).toBe(1);
    expect(entries[0].content).toBe('préfère les réponses courtes');
    var pending = getPendingToolAcks();
    expect(pending.length).toBe(1);
    expect(pending[0].kind).toBe('memory_create');
    expect(pending[0].id).toBe(entries[0].id);
    expect(pending[0].content).toBe('préfère les réponses courtes');
  });
  it('rejette un contenu vide : rien d\'écrit, ack d\'échec (pas de memory_create)', function() {
    localStorage.clear();
    clearPendingToolAcks();
    var r = ct('memory__create', { content: '   ', scope: 'space' });
    expect(r).toContain('ignoré');
    expect(listMemoryEntries().length).toBe(0);
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(1);
    expect(acks[0].kind).toBe('tool_failed');
    expect(acks[0].name).toBe('miaou__memory__create');
  });
  it('stampe le scope avec le Space actif (brief D3)', function() {
    localStorage.clear();
    activeSpaceId = 'sp1';
    try {
      ct('memory__create', { content: 'x', scope: 'space' });
      expect(listMemoryEntries()[0].scope).toBe('sp1');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
});

describe('Herméticité des Spaces — outils modèle (brief D2/D3)', function() {
  it('conv__get sur une conv d\'un autre Space répond "introuvable" (pas d\'oracle)', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't', timestamp: 1000, summary: 's', keywords: [] });
    saveConversation({ id: 'c1', title: 't', timestamp: 1000, spaceId: 'sp-other', messages: [] });
    activeSpaceId = 'sp1';
    try {
      var r = ct('conv__get', { id: 'c1' });
      expect(r).toContain('introuvable');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  it('conv__get sur une conv du Space actif fonctionne normalement', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't', timestamp: 1000, summary: 's', keywords: [] });
    saveConversation({ id: 'c1', title: 't', timestamp: 1000, spaceId: 'sp1', messages: [] });
    activeSpaceId = 'sp1';
    try {
      var r = JSON.parse(ct('conv__get', { id: 'c1' }));
      expect(r.summary).toBe('s');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  it('conv__list exclut les conversations d\'un autre Space', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't1', timestamp: Date.parse('2026-03-01T00:00:00Z'), summary: 's', keywords: [] });
    saveConversation({ id: 'c1', title: 't1', timestamp: 1000, spaceId: 'sp1', messages: [] });
    saveSummary('c2', { title: 't2', timestamp: Date.parse('2026-03-02T00:00:00Z'), summary: 's', keywords: [] });
    saveConversation({ id: 'c2', title: 't2', timestamp: 1000, spaceId: 'sp-other', messages: [] });
    activeSpaceId = 'sp1';
    try {
      var r = JSON.parse(ct('conv__list', {}));
      expect(r.length).toBe(1);
      expect(r[0].id).toBe('c1');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  it('memory__update refuse hors-Space ("Souvenir introuvable.")', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'x', created_at: 1, updated_at: 1, suppressed: false, scope: 'sp-other' });
    activeSpaceId = 'sp1';
    try {
      var r = ct('memory__update', { id: 'm1', content: 'y', scope: 'space' });
      expect(r).toContain('introuvable');
      expect(loadMemories()[0].content).toBe('x');   // pas modifié
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  // Le profil est visible du modèle, avec ses ids : il n'est ni « introuvable »,
  // ni modifiable par lui. Il propose, l'utilisateur accepte.
  it('memory__update d\'un souvenir de profil : profil intact, copie d\'Espace, proposition', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'x', created_at: 1, updated_at: 1, suppressed: false, scope: 'profile' });
    activeSpaceId = 'sp1';
    try {
      var r = ct('memory__update', { id: 'm1', content: 'y', scope: 'profile' });
      expect(r).toContain('ATTEND');
      expect(loadMemories().map(function(m) { return m.content + ':' + m.scope; })).toEqual(['x:profile', 'y:sp1']);
      var p = loadMemoryProposals()[0];
      expect([p.state, p.op, p.memId, p.before, p.content].join()).toBe('pending,edit,m1,x,y');
      expect(p.spaceMemId).toBe(loadMemories()[1].id);
      expect(r).toContain(p.spaceMemId);
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  it('memory__delete d\'un souvenir de profil : rien n\'est retiré, une proposition attend', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'x', created_at: 1, updated_at: 1, suppressed: false, scope: 'profile' });
    activeSpaceId = 'sp1';
    try {
      expect(ct('memory__delete', { id: 'm1', scope: 'profile' })).toContain('Rien n\'est encore retiré');
      expect(loadMemories().length).toBe(1);
      expect(loadMemories()[0].suppressed).toBe(false);
      expect(loadMemoryProposals()[0].op).toBe('remove');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  it('portée déclarée fausse, absente ou inconnue : refus qui dit la vraie, rien d\'écrit', function() {
    localStorage.clear();
    saveMemory({ id: 'mp', content: 'x', created_at: 1, updated_at: 1, suppressed: false, scope: 'profile' });
    saveMemory({ id: 'ms', content: 'x', created_at: 1, updated_at: 1, suppressed: false, scope: 'sp1' });
    activeSpaceId = 'sp1';
    var before = localStorage.getItem(MEMORIES_KEY);
    try {
      ['memory__update', 'memory__delete'].forEach(function(t) {
        expect(ct(t, { id: 'mp', content: 'y', scope: 'space' })).toContain('scope "profile"');
        expect(ct(t, { id: 'ms', content: 'y', scope: 'profile' })).toContain('scope "space"');
        expect(ct(t, { id: 'ms', content: 'y' })).toContain('Portée manquante');
      });
      expect(ct('memory__create', { content: 'y' })).toContain('Portée manquante');
      expect(ct('memory__create', { content: 'y', scope: 'global' })).toContain('Portée manquante');
      expect(localStorage.getItem(MEMORIES_KEY)).toBe(before);
      expect(loadMemoryProposals().length).toBe(0);
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  it('memory__delete refuse toujours un souvenir d\'un AUTRE Space (herméticité intacte)', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'x', created_at: 1, updated_at: 1, suppressed: false, scope: 'sp-other' });
    activeSpaceId = 'sp1';
    try {
      expect(ct('memory__delete', { id: 'm1', scope: 'space' })).toContain('introuvable');
      expect(loadMemories()[0].suppressed).toBeFalsy();
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  it('ce que le modèle VOIT est exactement ce qu\'il peut VISER (pas de divergence)', function() {
    localStorage.clear();
    saveMemory({ id: 'mp', content: 'profil', created_at: 1, updated_at: 1, suppressed: false, scope: 'profile' });
    saveMemory({ id: 'ms', content: 'space', created_at: 2, updated_at: 2, suppressed: false, scope: 'sp1' });
    saveMemory({ id: 'mo', content: 'autre', created_at: 3, updated_at: 3, suppressed: false, scope: 'sp-other' });
    activeSpaceId = 'sp1';
    try {
      var visibles = listMemoryEntries(memoryScopesForSpace(activeSpaceId)).map(function(e) { return e.id; });
      expect(visibles.join(',')).toBe('mp,ms');
      expect(ct('memory__update', { id: 'mp', content: 'z', scope: 'profile' })).toContain('Correction enregistrée');
      expect(ct('memory__update', { id: 'ms', content: 'z', scope: 'space' })).toBe('Souvenir corrigé.');
      // L'invisible répond comme un id inexistant, quelle que soit la portée déclarée.
      ['space', 'profile'].forEach(function(sc) {
        expect(ct('memory__update', { id: 'mo', content: 'z', scope: sc })).toBe(ct('memory__update', { id: 'nul', content: 'z', scope: sc }));
      });
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  it('memory__delete refuse hors-Space ("Souvenir introuvable.")', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'x', created_at: 1, updated_at: 1, suppressed: false, scope: 'sp-other' });
    activeSpaceId = 'sp1';
    try {
      var r = ct('memory__delete', { id: 'm1', scope: 'space' });
      expect(r).toContain('introuvable');
      expect(loadMemories()[0].suppressed).toBeFalsy();   // pas tombstoné
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  it('memory__update/memory__delete fonctionnent normalement dans le Space actif', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'x', created_at: 1, updated_at: 1, suppressed: false, scope: 'sp1' });
    activeSpaceId = 'sp1';
    try {
      var r = ct('memory__update', { id: 'm1', content: 'y', scope: 'space' });
      expect(r).toBe('Souvenir corrigé.');
      expect(loadMemories()[0].content).toBe('y');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
});

describe('memory__update — correction in-place', function() {
  it('met à jour le contenu sans créer de nouvelle entrée et pousse un ack', function() {
    localStorage.clear();
    clearPendingToolAcks();
    saveMemory({ id: 'm1', content: 'avant', created_at: 1, updated_at: 1, suppressed: false });
    var r = ct('memory__update', { id: 'm1', content: 'après', scope: 'space' });
    expect(r).toBe('Souvenir corrigé.');
    var all = loadMemories();
    expect(all.length).toBe(1);
    expect(all[0].content).toBe('après');
    var pending = getPendingToolAcks();
    expect(pending.length).toBe(1);
    expect(pending[0].kind).toBe('memory_update');
    expect(pending[0].id).toBe('m1');
    expect(pending[0].content).toBe('après');
    expect(pending[0].prevContent).toBe('avant');   // capturé avant écrasement pour l'undo
  });
  it('rejette les paramètres invalides : ack d\'échec, pas de memory_update', function() {
    clearPendingToolAcks();
    var r = ct('memory__update', { id: 'm1' });
    expect(r).toContain('invalide');
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(1);
    expect(acks[0].kind).toBe('tool_failed');
    expect(acks[0].name).toBe('miaou__memory__update');
  });
});

describe('memory__delete — tombstone', function() {
  it('pose une tombstone réversible et pousse un ack avec contenu', function() {
    localStorage.clear();
    clearPendingToolAcks();
    saveMemory({ id: 'm1', content: 'obsolète', created_at: 1, updated_at: 1, suppressed: false });
    var r = ct('memory__delete', { id: 'm1', scope: 'space' });
    expect(r).toContain('Souvenir retiré');
    expect(loadMemories()[0].suppressed).toBe(true);
    expect(listMemoryEntries().length).toBe(0);
    var pending = getPendingToolAcks();
    expect(pending.length).toBe(1);
    expect(pending[0].kind).toBe('memory_delete');
    expect(pending[0].id).toBe('m1');
    expect(pending[0].content).toBe('obsolète');
  });
  it('rejette un id manquant : ack d\'échec, pas de memory_delete', function() {
    clearPendingToolAcks();
    var r = ct('memory__delete', {});
    expect(r).toContain('manquant');
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(1);
    expect(acks[0].kind).toBe('tool_failed');
    expect(acks[0].name).toBe('miaou__memory__delete');
  });
});

describe('MEMORY_DOCTRINE (constante, partie inconditionnelle de ROOT_SYSTEM_PROMPT)', function() {
  it('retourne une chaîne non vide', function() {
    expect(MEMORY_DOCTRINE.length > 0).toBeTruthy();
  });
  it('nomme les trois outils, et ne fait plus demander à l\'utilisateur s\'il faut retenir', function() {
    ['create', 'update', 'delete'].forEach(function(n) { expect(MEMORY_DOCTRINE).toContain('miaou__memory__' + n); });
    expect(MEMORY_DOCTRINE.indexOf('ask_confirmation')).toBe(-1);
    var ask = TOOLS.find(function(t) { return t.name === 'ask_confirmation'; });
    expect(ask.description.indexOf('retenir')).toBe(-1);
  });
});

describe('intentDoctrinePrompt (conditionnel sur settings.intentTracing)', function() {
  it('intentTracing vrai → renvoie INTENT_DOCTRINE', function() {
    localStorage.clear();
    saveSettings({ intentTracing: true });
    expect(intentDoctrinePrompt()).toContain('intent');
    expect(intentDoctrinePrompt()).toBe(INTENT_DOCTRINE);
  });
  it('intentTracing explicitement désactivé → chaîne vide', function() {
    localStorage.clear();
    saveSettings({ intentTracing: false });
    expect(intentDoctrinePrompt()).toBe('');
  });
  it('intentTracing absent (storage vierge) → true par défaut, doctrine renvoyée', function() {
    localStorage.clear();
    expect(intentDoctrinePrompt()).toBe(INTENT_DOCTRINE);
  });
});

describe('skillDoctrinePrompt (stage 2, conditionnel sur skills autotrigger)', function() {
  it('chaîne vide si aucune skill autotrigger', function() {
    setSkillsCache([]);
    expect(skillDoctrinePrompt()).toBe('');
    setSkillsCache([{ slug: 'a' }]);   // enabled, mais pas autotrigger
    expect(skillDoctrinePrompt()).toBe('');
  });
  it('non vide dès qu\'une skill autotrigger existe', function() {
    setSkillsCache([{ slug: 'a', autotrigger: true }]);
    expect(skillDoctrinePrompt().length > 0).toBeTruthy();
  });
  it('jamais de confirmation : lire une skill n\'a pas d\'effet de bord', function() {
    setSkillsCache([{ slug: 'a', autotrigger: true }]);
    var s = skillDoctrinePrompt();
    expect(s.indexOf('sans confirmation préalable') >= 0).toBeTruthy();
    expect(s.indexOf('ask_confirmation') >= 0).toBeFalsy();
  });
  it('mentionne miaou__skills__read', function() {
    setSkillsCache([{ slug: 'a', autotrigger: true }]);
    var s = skillDoctrinePrompt();
    expect(s.indexOf('miaou__skills__read') >= 0).toBeTruthy();
  });
});

describe('exposedTools / préfixage miaou__ (V2)', function() {
  it('chaque outil interne exposé est préfixé miaou__', function() {
    var ex = exposedTools();
    expect(ex.length).toBe(TOOLS.length);   // aucun serveur distant en test
    ex.forEach(function(t) {
      expect(t.name.indexOf('miaou__')).toBe(0);
    });
  });
  it('toolDefinitions expose les noms préfixés, ask_confirmation compris', function() {
    var defs = toolDefinitions();
    var names = defs.map(function(d){ return d.function.name; });
    expect(names.indexOf('miaou__memory__create') >= 0).toBeTruthy();
    expect(names.indexOf('miaou__ask_confirmation') >= 0).toBeTruthy();
    expect(names.indexOf('memory__create') < 0).toBeTruthy();        // plus de nom nu exposé
  });
});

describe('callTool (routage par préfixe, D1)', function() {
  it('miaou__ route vers le dispatch interne', function() {
    var r = callTool('miaou__conv__get', { id: 'inexistant' });
    expect(r.isError).toBeFalsy();
    expect(flattenToolResult(r)).toContain('introuvable');
  });
  it('nom nu (sans préfixe) route aussi vers l\'interne', function() {
    var r = callTool('conv__get', { id: 'inexistant' });
    expect(r.isError).toBeFalsy();
  });
  it('outil interne inconnu → erreur propre', function() {
    var r = callTool('miaou__pas_un_outil', {});
    expect(r.isError).toBeTruthy();
    expect(flattenToolResult(r)).toContain('inconnu');
  });
  it('préfixe distant inconnu/désactivé → erreur propre (pas de throw)', function() {
    localStorage.removeItem('miaou-mcp-servers');
    var r = callTool('jira__search', { q: 'x' });
    expect(r.isError).toBeTruthy();
    expect(flattenToolResult(r)).toContain('désactivé');
  });
});

describe('BINARY_DOCTRINE (constante, partie inconditionnelle de ROOT_SYSTEM_PROMPT)', function() {
  it('énonce la règle non-text sans toggle ni énumération', function() {
    expect(BINARY_DOCTRINE.indexOf('image') >= 0).toBeTruthy();
    expect(BINARY_DOCTRINE.indexOf('ne simule pas') >= 0).toBeTruthy();
    expect(BINARY_DOCTRINE.indexOf('base64') >= 0).toBeTruthy();
  });
  it('la règle ne vit PAS dans MEMORY_DOCTRINE', function() {
    expect(MEMORY_DOCTRINE.indexOf('ne simule pas')).toBe(-1);
  });
});

describe('ATTACHMENT_DOCTRINE (constante, partie de ROOT_SYSTEM_PROMPT)', function() {
  it('mentionne recall_attachment et est incluse dans ROOT_SYSTEM_PROMPT', function() {
    expect(ATTACHMENT_DOCTRINE.indexOf('recall_attachment') >= 0).toBeTruthy();
    expect(ROOT_SYSTEM_PROMPT.indexOf(ATTACHMENT_DOCTRINE) >= 0).toBeTruthy();
  });
  // Brief H posait « sauf si un outil d'extraction est disponible » tant que la
  // doctrine docs était conditionnelle. Les lecteurs sont natifs depuis V-1 :
  // la condition était toujours vraie, donc la réserve décrivait un état
  // inatteignable (cf. CLAUDE.md, doctrine en double branche). La phrase renvoie
  // désormais sans condition vers les outils de DOCS_DOCTRINE, qui la suit.
  it('la phrase binaire renvoie aux outils docs, sans condition morte ni « pas lisible » sec', function() {
    expect(ATTACHMENT_DOCTRINE.indexOf('se lit par les outils décrits ci-dessous') >= 0).toBeTruthy();
    expect(ATTACHMENT_DOCTRINE.indexOf('sauf si un outil') >= 0).toBeFalsy();
    expect(ATTACHMENT_DOCTRINE.indexOf('le résultat renvoie le') >= 0).toBeFalsy();
    expect(ROOT_SYSTEM_PROMPT.indexOf(ATTACHMENT_DOCTRINE) < ROOT_SYSTEM_PROMPT.indexOf(DOCS_DOCTRINE)).toBeTruthy();
  });
});

describe('AUTHORIZATION_DOCTRINE (constante inconditionnelle de ROOT_SYSTEM_PROMPT)', function() {
  it('incluse dans ROOT_SYSTEM_PROMPT', function() {
    expect(ROOT_SYSTEM_PROMPT.indexOf(AUTHORIZATION_DOCTRINE) >= 0).toBeTruthy();
  });
  it('nomme les fausses pistes que le modele proposait a leur place', function() {
    // Confabulation observee en production : « verifie ta configuration MCP »,
    // « ton token/cle API est-il renseigne ? ». La doctrine doit ecarter
    // NOMMEMENT ces pistes — dire seulement « ce n'est pas une panne » laisse
    // le modele libre de proposer quand meme le mauvais remede.
    expect(AUTHORIZATION_DOCTRINE.indexOf('configuration') >= 0).toBeTruthy();
    expect(AUTHORIZATION_DOCTRINE.indexOf('clef d\'API') >= 0).toBeTruthy();
    expect(AUTHORIZATION_DOCTRINE.indexOf('reglages') >= 0 ||
           AUTHORIZATION_DOCTRINE.indexOf('r\u00e9glages') >= 0).toBeTruthy();
  });
  it('dit que le lien est deja affiche, sans le faire repeter', function() {
    // Le repeter remettrait une URL d'origine reseau dans le texte du modele,
    // donc sur un chemin de rendu sans la garde d'origine (piege 21 / AB-3).
    expect(AUTHORIZATION_DOCTRINE.indexOf('affiche') >= 0).toBeTruthy();
    expect(AUTHORIZATION_DOCTRINE.indexOf('r\u00e9p\u00e9ter') >= 0).toBeTruthy();
  });
});

describe('JS_EVAL_DOCTRINE (constante inconditionnelle de ROOT_SYSTEM_PROMPT, lot L)', function() {
  it('incluse dans ROOT_SYSTEM_PROMPT (inconditionnelle, AL4)', function() {
    expect(ROOT_SYSTEM_PROMPT.indexOf(JS_EVAL_DOCTRINE) >= 0).toBeTruthy();
  });
  it('renvoie vers la skill système js-eval pour le mode d\'emploi détaillé', function() {
    expect(JS_EVAL_DOCTRINE.indexOf('skills__read') >= 0).toBeTruthy();
    expect(JS_EVAL_DOCTRINE.indexOf('js-eval') >= 0).toBeTruthy();
  });
  it('énonce le refus sur dépassement (pas troncature) et le cap', function() {
    expect(JS_EVAL_DOCTRINE.indexOf('REFUS') >= 0).toBeTruthy();
    expect(JS_EVAL_DOCTRINE.indexOf(String(JS_EVAL_OUTPUT_CAP)) >= 0).toBeTruthy();
  });
  it('handle only : jamais le contenu ni un chemin', function() {
    expect(JS_EVAL_DOCTRINE.indexOf('handle') >= 0).toBeTruthy();
    expect(JS_EVAL_DOCTRINE.indexOf('att-N') >= 0).toBeTruthy();
  });
});

describe('js__eval exposé au modèle (registre TOOLS, lot L, multi-entrées L-2)', function() {
  it('miaou__js__eval est dans exposedTools : code SEUL requis, input_handles facultatif', function() {
    var def = exposedTools().find(function(t) { return t.name === 'miaou__js__eval'; });
    expect(!!def).toBe(true);
    var props = def.inputSchema.properties;
    expect(!!props.input_handles).toBe(true);
    expect(props.input_handles.type).toBe('object');
    expect(!!props.code).toBe(true);
    // input_handles est SORTI de required : un calcul pur (aucune ressource à
    // lire) est un appel légitime, et l'exiger forçait le modèle à fabriquer une
    // ressource factice pour avoir le droit d'exécuter du code.
    expect(def.inputSchema.required.indexOf('input_handles') >= 0).toBe(false);
    expect(def.inputSchema.required.indexOf('code') >= 0).toBeTruthy();
    // Le paramètre scalaire du lot L a DISPARU (décision 3 du brief L-2 : une
    // seule forme d'appel, pas de compat parallèle qui ferait deux syntaxes à
    // documenter au modèle).
    expect(!!props.handle).toBe(false);
    expect(def.inputSchema.required.indexOf('handle') >= 0).toBe(false);
  });
  it('input_handles ABSENT n\'est plus un refus : l\'appel part en exécution', function() {
    // DISCRIMINANT : un refus synchrone rend un objet { content } APLATISSABLE,
    // tandis que passer les gardes atteint runInQuickJs et rend une PROMISE.
    // C'est `.then` qui distingue les deux — pas le texte aplati, qui vaut ''
    // sur une Promise et ferait passer ce test sans qu'il atteigne son chemin.
    var r = callAfterSkillRead('js-eval', 'miaou__js__eval', { code: '1' });
    expect(typeof r.then === 'function').toBe(true);
    // Contrôle de prémisse : le MÊME helper rend bien un refus aplatissable quand
    // une garde mord vraiment (ici `code` manquant), sinon l'assertion ci-dessus
    // serait vraie pour toute entrée et ne prouverait rien.
    var refus = callAfterSkillRead('js-eval', 'miaou__js__eval', {});
    expect(typeof refus.then === 'function').toBe(false);
    expect(flattenToolResult(refus)).toBe('Code manquant.');
  });
  it('rejette un input_handles PRÉSENT mais pas un objet (string)', function() {
    // Distinction load-bearing : absent = légitime, présent-mais-malformé = refusé.
    var r = flattenToolResult(callAfterSkillRead('js-eval', 'miaou__js__eval', { input_handles: 'att-1', code: '1' }));
    expect(r.indexOf('input_handles invalide') >= 0).toBeTruthy();
  });
  it('rejette un TABLEAU : typeof object ne suffit pas, la garde Array.isArray est nécessaire', function() {
    // Contrôle de prémisse du test : un tableau EST bien un typeof 'object' en JS,
    // donc sans Array.isArray il passerait la première garde et Object.keys en
    // ferait des clés numériques — une forme positionnelle acceptée en douce.
    expect(typeof []).toBe('object');
    var r = flattenToolResult(callAfterSkillRead('js-eval', 'miaou__js__eval', { input_handles: ['att-1'], code: '1' }));
    expect(r.indexOf('input_handles invalide') >= 0).toBeTruthy();
  });
  it('un input_handles VIDE est accepté, comme un input_handles absent', function() {
    // {} n'est plus un refus : le modèle qui écrit la forme cérémonielle obtient
    // le même mode calcul pur que celui qui omet le paramètre. Même discriminant
    // que ci-dessus — une Promise prouve qu'on a atteint l'exécution.
    var r = callAfterSkillRead('js-eval', 'miaou__js__eval', { input_handles: {}, code: '1' });
    expect(typeof r.then === 'function').toBe(true);
  });
  it('rejette au-delà de JS_EVAL_MAX_INPUTS clés, en nommant le compte et la limite', function() {
    var many = {};
    for (var i = 0; i <= JS_EVAL_MAX_INPUTS; i++) many['k' + i] = 'att-1';
    var r = flattenToolResult(callAfterSkillRead('js-eval', 'miaou__js__eval', { input_handles: many, code: '1' }));
    expect(r.indexOf(String(JS_EVAL_MAX_INPUTS + 1) + ' clés') >= 0).toBeTruthy();
    expect(r.indexOf('maximum ' + JS_EVAL_MAX_INPUTS) >= 0).toBeTruthy();
    // Contrôle de prémisse : le MÊME appel à la limite exacte ne bute PAS sur ce
    // message (sinon le test passerait pour une raison sans rapport).
    var ok = {};
    for (var j = 0; j < JS_EVAL_MAX_INPUTS; j++) ok['k' + j] = 'att-1';
    var r2 = flattenToolResult(callAfterSkillRead('js-eval', 'miaou__js__eval', { input_handles: ok, code: '1' }));
    expect(r2.indexOf('maximum') >= 0).toBe(false);
  });
  it('doctrine ET description annoncent le calcul sans ressource', function() {
    // Le handler l'accepte, mais un modèle qui ne le lit nulle part ne l'utilisera
    // jamais (défaut « capacité inatteignable »). La doctrine porte le QUAND et vit
    // dans le prompt racine ; la description est lue au moment de composer l'appel.
    expect(JS_EVAL_DOCTRINE.indexOf('FACULTATIVES') >= 0).toBeTruthy();
    expect(JS_EVAL_DOCTRINE.indexOf('sans input_handles') >= 0).toBeTruthy();
    var def = exposedTools().find(function(t) { return t.name === 'miaou__js__eval'; });
    expect(def.description.indexOf('FACULTATIF') >= 0).toBeTruthy();
  });
  it('rejette un code manquant en erreur synchrone', function() {
    expect(flattenToolResult(callAfterSkillRead('js-eval', 'miaou__js__eval', { input_handles: { a: 'att-1' } })))
      .toBe('Code manquant.');
  });
  it('rejette un handle de forme invalide en NOMMANT la clé fautive', function() {
    var r = flattenToolResult(callAfterSkillRead('js-eval', 'miaou__js__eval', { input_handles: { src: 'res-x' }, code: '1' }));
    expect(r.indexOf('Handle invalide pour la clé "src"') >= 0).toBeTruthy();
  });
  it('REFUS TOTAL : c\'est la PREMIÈRE clé fautive qui arrête tout, pas la dernière lue', function() {
    // Deux clés fautives : le message doit nommer la PREMIÈRE (ordre d'insertion
    // de Object.keys), preuve que la boucle s'arrête net au lieu de poursuivre la
    // résolution et de rendre l'erreur de la dernière. Hors environnement de test
    // aucun handle n'est résoluble, donc on éprouve la garde de FORME, atteinte
    // avant toute résolution — d'où deux handles malformés plutôt qu'un valide.
    var r = flattenToolResult(callAfterSkillRead('js-eval', 'miaou__js__eval',
      { input_handles: { premiere: 'pas-un-handle', seconde: 'pas-non-plus' }, code: '1' }));
    expect(r.indexOf('Handle invalide pour la clé "premiere"') >= 0).toBeTruthy();
    expect(r.indexOf('"seconde"') >= 0).toBe(false);
  });
  it('un handle de forme VALIDE mais non résoluble est refusé en nommant sa clé', function() {
    // Cas distinct du précédent : la forme passe, c'est resolveHandleRecord qui
    // rend null (herméticité piège 18 — un handle hors-scope répond « introuvable »,
    // sans oracle). La clé doit être nommée là aussi.
    var r = flattenToolResult(callAfterSkillRead('js-eval', 'miaou__js__eval',
      { input_handles: { absente: 'att-1' }, code: '1' }));
    expect(r.indexOf('Handle introuvable pour la clé "absente"') >= 0).toBeTruthy();
  });
  it('rejette une clé dont le handle est une string vide, en la nommant', function() {
    var r = flattenToolResult(callAfterSkillRead('js-eval', 'miaou__js__eval', { input_handles: { vide: '   ' }, code: '1' }));
    expect(r.indexOf('Handle manquant pour la clé "vide"') >= 0).toBeTruthy();
  });
});

describe('_jsEvalStringify (sérialisation du retour guest, lot L)', function() {
  it('null → "null"', function() {
    expect(_jsEvalStringify(null)).toBe('null');
  });
  it('undefined → "undefined"', function() {
    expect(_jsEvalStringify(undefined)).toBe('undefined');
  });
  it('objet → JSON.stringify', function() {
    expect(_jsEvalStringify({ a: 1, b: 'x' })).toBe('{"a":1,"b":"x"}');
  });
  it('string déjà string → re-sérialisée avec guillemets (JSON.stringify, pas passthrough)', function() {
    expect(_jsEvalStringify('bonjour')).toBe('"bonjour"');
  });
  it('nombre → sérialisé nu', function() {
    expect(_jsEvalStringify(42)).toBe('42');
  });
  it('cycle → JSON.stringify échoue, fallback String(val) sans planter', function() {
    var cyc = {};
    cyc.self = cyc;
    var s = _jsEvalStringify(cyc);
    expect(s).toBe('[object Object]');
  });
});

describe('_jsEvalErrText (normalisation des erreurs guest, lot L)', function() {
  it('extrait « name: message » d\'un objet erreur dumpé (pas [object Object])', function() {
    var s = _jsEvalErrText({ name: 'TypeError', message: 'x is not a function' });
    expect(s.indexOf('TypeError: x is not a function') >= 0).toBeTruthy();
    expect(s.indexOf('[object Object]') >= 0).toBe(false);
  });
  it('accole un hint nommant les primitives réservées sur une collision de nom', function() {
    // « const lines = lines() » → invalid redefinition ; le message brut ne nomme
    // ni l'identifiant ni la cause — sans le hint les modèles tâtonnent (observé).
    var s = _jsEvalErrText({ name: 'SyntaxError', message: 'invalid redefinition of global identifier' });
    expect(s.indexOf('réservés') >= 0).toBeTruthy();
    expect(s.indexOf('lines') >= 0).toBeTruthy();
  });
  it('n\'accole PAS le hint sur une erreur sans rapport', function() {
    var s = _jsEvalErrText({ name: 'RangeError', message: 'invalid array length' });
    expect(s.indexOf('réservés') >= 0).toBe(false);
  });
  it('gère une string brute (filet host) sans planter', function() {
    expect(_jsEvalErrText('interrupted').indexOf('interrupted') >= 0).toBeTruthy();
  });
});

describe('DOCS_DOCTRINE v2 (lot V-1 — statique, inconditionnelle, motif WEB_DOCTRINE)', function() {
  it('est intégrée au prompt racine (plus de part conditionnelle)', function() {
    expect(ROOT_SYSTEM_PROMPT.indexOf(DOCS_DOCTRINE) >= 0).toBe(true);
  });
  it('v3 : plus de double branche — la branche « sans outil » décrivait un état inatteignable', function() {
    // Les cinq lecteurs sont NATIFS et vivent dans TOOLS (const build-time) :
    // ils sont exposés à tous les tours de toute conversation. Une branche
    // « si aucun outil ne sait ouvrir un document » ne peut donc jamais
    // s'appliquer, et faisait arbitrer au modèle une condition que
    // l'application tranche déjà. Le seul cas d'outils absents est un agent à
    // liste blanche restreinte, couvert par AGENT_SCOPE_NOTICE (agents.js).
    expect(DOCS_DOCTRINE.indexOf('SANS_OUVERTURE_DE_DOCUMENTS')).toBe(-1);
    expect(DOCS_DOCTRINE.indexOf('<OUVERTURE_DE_DOCUMENTS>')).toBe(-1);
  });
  it('garde la consigne de ne pas supposer le contenu d\'un fichier non ouvrable', function() {
    // Ce que la branche coupée disait d'utile survit, rattaché au cas qui peut
    // réellement se produire : un FORMAT non couvert (pas une absence d'outil).
    expect(DOCS_DOCTRINE.indexOf('Ne suppose JAMAIS le contenu') >= 0).toBe(true);
  });
  it('aiguille les CINQ formats vers les outils natifs (v6 : la puce serveur a disparu)', function() {
    expect(DOCS_DOCTRINE.indexOf('miaou__docs__list') >= 0).toBe(true);
    expect(DOCS_DOCTRINE.indexOf('miaou__docs__extract') >= 0).toBe(true);
    expect(DOCS_DOCTRINE.indexOf('miaou__docs__read') >= 0).toBe(true);
    // Les quatre formats à lecteur natif y sont nommés, avec le zip.
    expect(DOCS_DOCTRINE.indexOf('PDF') >= 0).toBe(true);
    expect(DOCS_DOCTRINE.indexOf('EXCEL') >= 0).toBe(true);
    expect(DOCS_DOCTRINE.indexOf('WORD') >= 0).toBe(true);
    expect(DOCS_DOCTRINE.indexOf('POWERPOINT') >= 0).toBe(true);
    expect(DOCS_DOCTRINE.indexOf('ARCHIVE ZIP') >= 0).toBe(true);
  });
  it('ne renvoie PLUS aucun format vers le contrat serveur ref+content_b64 (V-5 étape 3)', function() {
    // La puce serveur avait un occupant de moins à chaque étape de V-5 ; le
    // PowerPoint était le dernier. Une doctrine qui continuerait d'aiguiller un
    // format vers un outil serveur enverrait le modèle chercher un outil qui
    // peut ne pas être branché, alors que le natif sait le lire.
    expect(DOCS_DOCTRINE.indexOf('content_b64') >= 0).toBe(false);
  });
  it('dit de PRÉFÉRER le natif quand les deux existent — sans quoi le modèle tire au sort', function() {
    expect(DOCS_DOCTRINE.indexOf('PRÉFÈRE LE NATIF') >= 0).toBe(true);
  });
  it('ne dépend d\'aucun état de registre : identique avec ou sans serveur branché (piège 16)', function() {
    var before = ROOT_SYSTEM_PROMPT;
    _remoteTools['monserveurperso'] = [{
      name: 'monserveurperso__read',
      description: '',
      inputSchema: { type: 'object', properties: { ref: {}, content_b64: {}, char_start: {} } },
    }];
    expect(ROOT_SYSTEM_PROMPT === before).toBe(true);
    delete _remoteTools['monserveurperso'];
  });
  it('ne mentionne aucun nom de serveur en dur (renommable par l\'utilisateur)', function() {
    expect(DOCS_DOCTRINE.indexOf('mcp_docs') >= 0).toBe(false);
    expect(DOCS_DOCTRINE.indexOf('miaou-proxy') >= 0).toBe(false);
  });
});

// recall_attachment est ASYNC depuis X-1d (allocation d'attId → écriture IDB) :
// callTool renvoie donc TOUJOURS un thenable, y compris sur un retour anticipé,
// et le runner QuickJS n'a pas d'await. Les quatre tests synchrones d'origine
// mesuraient le message de refus et la branche de contenu ; la partie décidable
// est extraite en helper pur (recallableImageError), motif déjà appliqué à
// validateFilesPromoteArgs / validateResourceCreateArgs
// (project_extract_pure_helper_over_idb_stub). Le câblage complet — pixels
// réellement ré-injectés, agent compris — est couvert par verify-agents.mjs.
describe('recallableImageError (X-1d) — décision pure du rappel', function() {
  it('record absent → message « introuvable »', function() {
    expect(recallableImageError(null)).toContain('introuvable');
  });
  it('record sans octets en session → refus explicite, pas un crash', function() {
    expect(recallableImageError({ id: 'res_x', mime: 'image/png' })).toContain('indisponible');
  });
  it('record image complet → aucun refus', function() {
    var ab = new ArrayBuffer(3);
    expect(recallableImageError({ id: 'res_x', mime: 'image/png', data: ab })).toBe('');
  });
  it('un record NON-image complet passe aussi : l\'outil sert les deux', function() {
    // Le refus porte sur la disponibilité, JAMAIS sur le type : recall_attachment
    // rend le texte en clair pour un inline et un descripteur pour un binaire.
    expect(recallableImageError({ id: 'res_t', mime: 'text/plain', data: utf8Encode('x') })).toBe('');
  });
});

describe('tooLargeTextNotice — refus d\'un texte trop long', function() {
  it('dit que c\'est du texte et nomme la voie de lecture avec le handle', function() {
    var n = tooLargeTextNotice('att-4');
    expect(n).toContain('texte');
    expect(n).toContain('miaou__js__eval');
    expect(n).toContain('"att-4"');
  });
  it('le plafond suit celui de l\'injection d\'un fichier joint', function() {
    expect(recallTextMaxBytes() > 0).toBe(true);
  });
});

describe('recall_attachment (X-1d) — les deux familles de handle', function() {
  it('un handle de ressource est reconnu comme tel par le classifieur', function() {
    // PRÉMISSE de l'élargissement : c'est classifyHandleRef qui aiguille le
    // handler vers resolveHandleRecord (donc vers la délégation d'agent) plutôt
    // que vers le lookup conversation-scopé.
    expect(classifyHandleRef('att-3')).toBe('att');
    expect(classifyHandleRef('res_abc123')).toBe('resource');
    expect(classifyHandleRef('file-abc123')).toBe('file');
  });
  it('le schéma annonce les trois familles, pas seulement att-N', function() {
    // Une capacité qui n'est pas annoncée n'existe pas pour le modèle : c'est
    // exactement ce qui faisait patiner un agent tenant un handle d'image.
    var def = TOOLS.find(function(t) { return t.name === 'recall_attachment'; });
    var d = def.inputSchema.properties.ref.description;
    expect(d).toContain('att-N');
    expect(d).toContain('res_');
    expect(d).toContain('file-');
  });
  it('la description dit que c\'est le SEUL moyen de voir une image', function() {
    var def = TOOLS.find(function(t) { return t.name === 'recall_attachment'; });
    expect(def.description).toContain('SEUL moyen');
  });
});

describe('BINARY_DOCTRINE (X-1d) — l\'affichage n\'est pas la vision', function() {
  it('dit explicitement que la présentation vise l\'utilisateur, pas le modèle', function() {
    // Sans cette phrase, « les images sont affichées directement dans
    // l'interface » se lit comme « tu les vois » — et le modèle ne rappelle
    // jamais l'image dont il détient pourtant le handle.
    expect(BINARY_DOCTRINE).toContain("L'UTILISATEUR");
    expect(BINARY_DOCTRINE).toContain('jamais les pixels');
  });
  it('nomme l\'outil qui donne accès aux pixels', function() {
    expect(BINARY_DOCTRINE).toContain('miaou__recall_attachment');
  });
  it('interdit explicitement de lire une image comme du texte', function() {
    // Le comportement observé : l'agent tentait de lire un PNG avec js__eval.
    expect(BINARY_DOCTRINE).toContain('octets illisibles');
  });
});

describe('files__list / files__read (lot Cbis) — outils registre', function() {
  function libRecord(over) {
    return Object.assign({ id: 'file_a1', spaceId: 'sp1', kind: 'library',
      class: 'inline', mime: 'text/plain', name: 'doc.txt', size: 5, createdAt: 1 }, over);
  }

  it('files__list : vide → count 0, JSON []', function() {
    localStorage.clear();
    activeSpaceId = 'sp1';
    try {
      var r = JSON.parse(ct('miaou__files__list', {}));
      expect(r.length).toBe(0);
    } finally { activeSpaceId = DEFAULT_SPACE_ID; }
  });

  it('files__list : scope au Space actif seul, ignore un autre Space', function() {
    localStorage.clear();
    _resourceCache['file_a1'] = libRecord({ spaceId: 'sp1' });
    _resourceCache['file_b1'] = libRecord({ id: 'file_b1', spaceId: 'sp-other', name: 'other.txt' });
    activeSpaceId = 'sp1';
    try {
      var r = JSON.parse(ct('miaou__files__list', {}));
      expect(r.length).toBe(1);
      expect(r[0].id).toBe('file-a1');
      expect(r[0].name).toBe('doc.txt');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
      delete _resourceCache['file_a1'];
      delete _resourceCache['file_b1'];
    }
  });

  it('files__list : pousse un ack files_list avec le compte', function() {
    localStorage.clear();
    clearPendingToolAcks();
    _resourceCache['file_a1'] = libRecord();
    activeSpaceId = 'sp1';
    try {
      ct('miaou__files__list', {});
      var pending = getPendingToolAcks();
      expect(pending.length).toBe(1);
      expect(pending[0].kind).toBe('files_list');
      expect(pending[0].count).toBe(1);
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
      delete _resourceCache['file_a1'];
    }
  });

  it('files__read : id manquant/malformé → "Fichier introuvable."', function() {
    localStorage.clear();
    expect(ct('miaou__files__read', { id: 'att-1' })).toBe('Fichier introuvable.');
    expect(ct('miaou__files__read', { id: '' })).toBe('Fichier introuvable.');
  });

  it('files__read : fichier d\'un autre Space → introuvable (pas d\'oracle)', function() {
    localStorage.clear();
    _resourceCache['file_a1'] = libRecord({ spaceId: 'sp-other' });
    activeSpaceId = 'sp1';
    try {
      expect(ct('miaou__files__read', { id: 'file-a1' })).toBe('Fichier introuvable.');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
      delete _resourceCache['file_a1'];
    }
  });

  it('files__read : fichier inline du Space actif → en-tête puis contenu en clair', function() {
    localStorage.clear();
    var buf = utf8Encode('contenu texte');
    _resourceCache['file_a1'] = libRecord({ class: 'inline', data: buf });
    activeSpaceId = 'sp1';
    try {
      // En-tête (AZ-g) : handle TEL QUE PASSÉ, nom, taille, lignes, empreinte.
      expect(ct('miaou__files__read', { id: 'file-a1' })).toBe(
        'file-a1 · doc.txt · 13 o · 1 ligne · sha256 ' + sha256Hex(new Uint8Array(buf)) + '\n\ncontenu texte');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
      delete _resourceCache['file_a1'];
    }
  });

  it('files__read : fichier binaire → descripteur + renvoi vers mcp_docs, pas le contenu brut', function() {
    localStorage.clear();
    _resourceCache['file_a1'] = libRecord({ class: 'binary', mime: 'application/pdf', name: 'a.pdf' });
    activeSpaceId = 'sp1';
    try {
      var r = ct('miaou__files__read', { id: 'file-a1' });
      expect(r).toContain('mcp_docs');
      expect(r).toContain('a.pdf');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
      delete _resourceCache['file_a1'];
    }
  });

  it('files__read : image sur serveur/modèle sans vision → posture explicite, pas de placeholder muet', function() {
    localStorage.clear();
    saveApiServers([{ id: 's1', name: 'A', url: 'http://a/v1', key: '', model: 'no-vision-model', vision: { 'no-vision-model': false } }]);
    setActiveApiServerId('s1');
    saveSettings({ model: 'no-vision-model' });
    _resourceCache['file_a1'] = libRecord({ class: 'binary', mime: 'image/png', name: 'photo.png' });
    activeSpaceId = 'sp1';
    try {
      var r = ct('miaou__files__read', { id: 'file-a1' });
      expect(r).toContain('vision');
      expect(r.indexOf('data:image')).toBe(-1);
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
      delete _resourceCache['file_a1'];
    }
  });

  it('files__read : pousse un ack files_read avec le nom/mime', function() {
    localStorage.clear();
    clearPendingToolAcks();
    _resourceCache['file_a1'] = libRecord({ class: 'inline', data: utf8Encode('x') });
    activeSpaceId = 'sp1';
    try {
      ct('miaou__files__read', { id: 'file-a1' });
      var pending = getPendingToolAcks();
      expect(pending.length).toBe(1);
      expect(pending[0].kind).toBe('files_read');
      expect(pending[0].resourceName).toBe('doc.txt');
      expect(pending[0].mime).toBe('text/plain');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
      delete _resourceCache['file_a1'];
    }
  });
});

describe('validateFilesPromoteArgs (lot Cbis) — extrait du handler async pour rester testable', function() {
  it('ref manquant → message d\'erreur', function() {
    expect(validateFilesPromoteArgs({ description: 'x' })).toContain('invalides');
  });
  it('description manquante → message d\'erreur', function() {
    expect(validateFilesPromoteArgs({ ref: 'att-1' })).toContain('invalides');
  });
  it('description vide après trim → message d\'erreur', function() {
    expect(validateFilesPromoteArgs({ ref: 'att-1', description: '   ' })).toContain('invalides');
  });
  it('ref et description présents → chaîne vide (valide)', function() {
    expect(validateFilesPromoteArgs({ ref: 'att-1', description: 'Une description.' })).toBe('');
  });
  it('args absent → invalide, pas de crash', function() {
    expect(validateFilesPromoteArgs(undefined)).toContain('invalides');
  });
  // Lot V : la famille de handle est tranchée dans le validateur pur.
  it('ref res_… (ressource de session) → valide, deuxième source acceptée', function() {
    expect(validateFilesPromoteArgs({ ref: 'res_4ekl9b53', description: 'Un CSV de test.' })).toBe('');
  });
  it('ref file-<id> → refus explicite (déjà dans la bibliothèque)', function() {
    const msg = validateFilesPromoteArgs({ ref: 'file-a1', description: 'Une description.' });
    expect(msg).toContain('déjà dans la bibliothèque');
  });
  it('ref d\'une famille inconnue → handle invalide', function() {
    expect(validateFilesPromoteArgs({ ref: 'call:abc', description: 'x' })).toContain('Handle invalide');
  });
  it('un handle mal formé n\'est pas confondu avec une ressource', function() {
    expect(validateFilesPromoteArgs({ ref: 'res-4ekl', description: 'x' })).toContain('Handle invalide');
  });
});

describe('files__promote — définition d\'outil et doctrine (lot Cbis, voie B)', function() {
  it('files__promote est dans TOOLS avec ref/description requis', function() {
    const def = TOOLS.find(t => t.name === 'files__promote');
    expect(def).toBeTruthy();
    expect(def.inputSchema.required.indexOf('ref') >= 0).toBeTruthy();
    expect(def.inputSchema.required.indexOf('description') >= 0).toBeTruthy();
  });
  it('FILES_DOCTRINE fait partie de ROOT_SYSTEM_PROMPT (toujours injectée)', function() {
    expect(ROOT_SYSTEM_PROMPT.indexOf('miaou__files__promote') >= 0).toBeTruthy();
  });
  it('FILES_DOCTRINE renvoie vers la skill système files-library et nomme les trois outils', function() {
    expect(FILES_DOCTRINE.indexOf('skills__read') >= 0).toBeTruthy();
    expect(FILES_DOCTRINE.indexOf('files-library') >= 0).toBeTruthy();
    ['miaou__files__promote', 'miaou__files__edit', 'miaou__files__write'].forEach(function(n) {
      expect(FILES_DOCTRINE.indexOf(n) >= 0).toBeTruthy();
    });
  });
  it('files__promote n\'est pas marqué asksUser : la question dépend du mode (marque par appel)', function() {
    expect(toolAsksUser('files__promote')).toBe(false);
    expect(toolAsksUser('miaou__files__promote')).toBe(false);
    expect(toolAsksUser('miaou__ask_confirmation')).toBe(true);
  });
});

describe('validateResourceCreateArgs (lot O) — extrait du handler async pour rester testable', function() {
  it('content manquant → message d\'erreur', function() {
    expect(validateResourceCreateArgs({})).toContain('vide');
  });
  it('content vide → message d\'erreur', function() {
    expect(validateResourceCreateArgs({ content: '' })).toContain('vide');
  });
  it('content présent → chaîne vide (valide)', function() {
    expect(validateResourceCreateArgs({ content: 'du texte' })).toBe('');
  });
  it('args absent → invalide, pas de crash', function() {
    expect(validateResourceCreateArgs(undefined)).toContain('vide');
  });
});

describe('resource__create — définition d\'outil et doctrine (lot O)', function() {
  it('resource__create est dans TOOLS avec content requis, mode inline uniquement', function() {
    const def = TOOLS.find(t => t.name === 'resource__create');
    expect(def).toBeTruthy();
    expect(def.inputSchema.required.indexOf('content') >= 0).toBeTruthy();
    expect(def.inputSchema.properties.ref).toBe(undefined);
  });
  it('RESOURCE_DOCTRINE fait partie de ROOT_SYSTEM_PROMPT (toujours injectée)', function() {
    expect(ROOT_SYSTEM_PROMPT.indexOf('miaou__resource__create') >= 0).toBeTruthy();
    expect(ROOT_SYSTEM_PROMPT.indexOf('miaou__resource__from_result') >= 0).toBeTruthy();
  });
  it('la description de resource__create pointe vers js__eval et exclut la conversion de tool result', function() {
    const def = TOOLS.find(t => t.name === 'resource__create');
    expect(def.description.indexOf('js__eval') >= 0).toBeTruthy();
    expect(def.description.indexOf('resource__from_result') >= 0).toBeTruthy();
  });
  it('n\'attend pas l\'utilisateur', function() {
    expect(toolAsksUser('resource__create')).toBe(false);
    expect(toolAsksUser('miaou__resource__create')).toBe(false);
  });
});

describe('validateResourceFromResultArgs (lot O-2) — extrait du handler async', function() {
  it('ref + description présents → chaîne vide (valide)', function() {
    expect(validateResourceFromResultArgs({ ref: 'call:abc', description: 'un résumé' })).toBe('');
  });
  it('ref manquant → invalide', function() {
    expect(validateResourceFromResultArgs({ description: 'x' })).toContain('requis');
  });
  it('description manquante → invalide', function() {
    expect(validateResourceFromResultArgs({ ref: 'call:abc' })).toContain('requis');
  });
  it('description blanche (espaces) → invalide', function() {
    expect(validateResourceFromResultArgs({ ref: 'call:abc', description: '   ' })).toContain('requis');
  });
  it('args absent → invalide, pas de crash', function() {
    expect(validateResourceFromResultArgs(undefined)).toContain('requis');
  });
});

describe('isInlineHandleResult (idempotence resource__from_result, lot O-2)', function() {
  it('reconnaît une sortie de formatInlineHandleForModel comme déjà-handle', function() {
    const handle = formatInlineHandleForModel('res_x', 'text/plain', null);
    expect(isInlineHandleResult(handle)).toBe(true);
  });
  it('un résultat d\'outil ordinaire n\'est pas un handle', function() {
    expect(isInlineHandleResult('Voici le contenu de la page web récupérée.')).toBe(false);
  });
  it('null/undefined → false, pas de crash', function() {
    expect(isInlineHandleResult(null)).toBe(false);
    expect(isInlineHandleResult(undefined)).toBe(false);
  });
});

describe('inlineHandleResourceId (refus actionnable de resource__from_result)', function() {
  // Couplé à l'ÉMETTEUR (formatInlineHandleForModel) et jamais à une chaîne
  // recopiée : la phrase a un émetteur unique et trois lecteurs, donc un test
  // qui recopierait la note resterait vert après une reformulation qui casse
  // l'extraction (souvenir `green-check-proves-nothing`, « instrument
  // tautologique »).
  it('rend l\'id porté par une sortie de formatInlineHandleForModel', function() {
    const handle = formatInlineHandleForModel('res_9rui340q', 'text/plain', null);
    expect(inlineHandleResourceId(handle)).toBe('res_9rui340q');
  });
  it('rend l\'id même si la note est tronquée en queue', function() {
    const handle = formatInlineHandleForModel('res_abc123', 'text/plain', null);
    const coupe = handle.slice(0, handle.indexOf('blob=') + 'blob=res_abc123'.length);
    expect(inlineHandleResourceId(coupe)).toBe('res_abc123');
  });
  it('un résultat d\'outil ordinaire ne rend aucun id', function() {
    expect(inlineHandleResourceId('Voici le contenu de la page web récupérée.')).toBe('');
  });
  it('null/undefined → chaîne vide, pas de crash', function() {
    expect(inlineHandleResourceId(null)).toBe('');
    expect(inlineHandleResourceId(undefined)).toBe('');
  });
  it('accorde son verdict avec isInlineHandleResult sur le même texte', function() {
    // Les deux lecteurs partagent la phrase : un handle reconnu doit livrer un
    // id, et un non-handle n'en livrer aucun. Ils divergeraient en silence si
    // l'un des deux motifs était retouché seul.
    const handle = formatInlineHandleForModel('res_zz9', 'application/json', null);
    expect(isInlineHandleResult(handle) && inlineHandleResourceId(handle) !== '').toBe(true);
    const ordinaire = 'Résultat brut sans handle';
    expect(isInlineHandleResult(ordinaire) || inlineHandleResourceId(ordinaire) !== '').toBe(false);
  });
});

describe('resource__from_result — définition d\'outil (lot O-2)', function() {
  it('resource__from_result est dans TOOLS avec ref ET description requis (schéma pleinement contraint)', function() {
    const def = TOOLS.find(t => t.name === 'resource__from_result');
    expect(def).toBeTruthy();
    expect(def.inputSchema.required.indexOf('ref') >= 0).toBeTruthy();
    expect(def.inputSchema.required.indexOf('description') >= 0).toBeTruthy();
    expect(def.inputSchema.properties.content).toBe(undefined);   // pas de mode inline ici
  });
  it('la description pointe vers js__eval, l\'allègement de contexte, et renvoie vers resource__create', function() {
    const def = TOOLS.find(t => t.name === 'resource__from_result');
    expect(def.description.indexOf('js__eval') >= 0).toBeTruthy();
    expect(def.description.indexOf('resource__create') >= 0).toBeTruthy();
    expect(def.description.indexOf('call:') >= 0).toBeTruthy();
  });
  it('n\'attend pas l\'utilisateur', function() {
    expect(toolAsksUser('resource__from_result')).toBe(false);
    expect(toolAsksUser('miaou__resource__from_result')).toBe(false);
  });
});

describe('hook d\'inflation dispatcher (brief A, D6) — helpers purs', function() {
  it('toolDeclaresAttachmentInflation : capability détectée via ref+content_b64 déclarés, sans nom de serveur en dur', function() {
    _remoteTools['docstest'] = [{
      name: 'docstest__read',
      description: '',
      inputSchema: { type: 'object', properties: { ref: {}, content_b64: {}, session_id: {} } },
    }];
    expect(toolDeclaresAttachmentInflation({ name: 'docstest' }, 'read')).toBe(true);
    delete _remoteTools['docstest'];
  });
  it('toolDeclaresAttachmentInflation : absent si ref seul (pas de content_b64 déclaré)', function() {
    _remoteTools['other'] = [{
      name: 'other__search',
      description: '',
      inputSchema: { type: 'object', properties: { ref: {} } },
    }];
    expect(toolDeclaresAttachmentInflation({ name: 'other' }, 'search')).toBe(false);
    delete _remoteTools['other'];
  });
  it('toolDeclaresAttachmentInflation : outil inconnu du cache distant → false, pas de throw', function() {
    expect(toolDeclaresAttachmentInflation({ name: 'inconnu' }, 'x')).toBe(false);
  });
  it('ATTACHMENT_REF_RE : reconnaît att-N, rejette les autres formes', function() {
    expect(ATTACHMENT_REF_RE.test('att-1')).toBe(true);
    expect(ATTACHMENT_REF_RE.test('att-42')).toBe(true);
    expect(ATTACHMENT_REF_RE.test('res_abc')).toBe(false);
    expect(ATTACHMENT_REF_RE.test('att-')).toBe(false);
    expect(ATTACHMENT_REF_RE.test('att-1x')).toBe(false);
  });
  it('état poussé/non-poussé : scopé par (conversationId, attId), indépendant entre conversations', function() {
    expect(isAttachmentPushed('c1', 'att-1')).toBe(false);
    markAttachmentPushed('c1', 'att-1');
    expect(isAttachmentPushed('c1', 'att-1')).toBe(true);
    expect(isAttachmentPushed('c2', 'att-1')).toBe(false);   // autre conversation, même attId
    clearAttachmentPushState('c1');
    expect(isAttachmentPushed('c1', 'att-1')).toBe(false);
  });
  it('RESOURCE_REF_RE : reconnaît res_<base36>, rejette tiret/majuscule/vide (lot K)', function() {
    expect(RESOURCE_REF_RE.test('res_abc123')).toBe(true);
    expect(RESOURCE_REF_RE.test('res_2rhku6t4')).toBe(true);
    expect(RESOURCE_REF_RE.test('res-abc')).toBe(false);   // tiret, PAS underscore
    expect(RESOURCE_REF_RE.test('res_ABC')).toBe(false);   // base36 minuscule uniquement
    expect(RESOURCE_REF_RE.test('res_')).toBe(false);      // suffixe vide
    expect(RESOURCE_REF_RE.test('att-1')).toBe(false);     // autre famille
    expect(RESOURCE_REF_RE.test('file-abc')).toBe(false);  // autre famille
  });
  it('_resourcePushState : scopé (conversationId, resId), table distincte, purgée par conversation (lot K)', function() {
    expect(isResourcePushed('c1', 'res_x')).toBe(false);
    markResourcePushed('c1', 'res_x');
    expect(isResourcePushed('c1', 'res_x')).toBe(true);
    expect(isResourcePushed('c2', 'res_x')).toBe(false);   // autre conversation, même resId
    expect(isAttachmentPushed('c1', 'res_x')).toBe(false); // table distincte de _attachmentPushState
    clearResourcePushState('c1');
    expect(isResourcePushed('c1', 'res_x')).toBe(false);
  });
  it('_isRefUnknownError : détecte le code machine REF_UNKNOWN, jamais par sous-chaîne du texte libre', function() {
    expect(_isRefUnknownError({ isError: true, errorCode: 'REF_UNKNOWN' })).toBe(true);
    expect(_isRefUnknownError({ isError: true, errorCode: 'AUTRE_ERREUR' })).toBe(false);
    expect(_isRefUnknownError({ isError: true, content: [{ type: 'text', text: 'contient REF_UNKNOWN dans le texte' }] })).toBe(false);
    expect(_isRefUnknownError(null)).toBe(false);
  });
  it('FILE_REF_RE : reconnaît file-<id>, rejette les autres formes (lot Cbis, généralisation §4)', function() {
    expect(FILE_REF_RE.test('file-a1b2')).toBe(true);
    expect(FILE_REF_RE.test('att-1')).toBe(false);
    expect(FILE_REF_RE.test('file_a1b2')).toBe(false);   // underscore, pas tiret
    expect(FILE_REF_RE.test('file-')).toBe(false);
  });
  it('état poussé/non-poussé fichiers : scopé par (spaceId, fileId), table distincte de _attachmentPushState', function() {
    expect(isFilePushed('sp1', 'file_a1')).toBe(false);
    markFilePushed('sp1', 'file_a1');
    expect(isFilePushed('sp1', 'file_a1')).toBe(true);
    expect(isFilePushed('sp-other', 'file_a1')).toBe(false);   // autre Space, même fileId
    expect(isAttachmentPushed('sp1', 'file_a1')).toBe(false);  // tables indépendantes
  });
  it('_resolveInflationRef : att-N résout via getCachedRecordByAttId, scopé conversation courante', function() {
    var ab = new ArrayBuffer(1);
    _resourceCache['res_x'] = { id: 'res_x', attId: 'att-3', conversationId: 'c1', class: 'binary', mime: 'application/pdf', name: 'x.pdf', data: ab };
    currentConvId = 'c1';
    try {
      var resolved = _resolveInflationRef('att-3');
      expect(resolved).toBeTruthy();
      expect(resolved.record.id).toBe('res_x');
      expect(resolved.sessionId).toBe('c1');
    } finally {
      delete _resourceCache['res_x'];
      currentConvId = null;
    }
  });
  it('_resolveInflationRef : file-<id> résout depuis le cache library, herméticité Space (pas conversation)', function() {
    _resourceCache['file_z9'] = { id: 'file_z9', spaceId: 'sp1', kind: 'library', class: 'binary', mime: 'application/pdf', name: 'z.pdf', data: new ArrayBuffer(1) };
    activeSpaceId = 'sp1';
    currentConvId = 'c-any';
    try {
      var resolved = _resolveInflationRef('file-z9');
      expect(resolved).toBeTruthy();
      expect(resolved.record.id).toBe('file_z9');
      expect(resolved.sessionId).toBe('c-any');   // session_id = conversation courante même pour un fichier d'espace
    } finally {
      delete _resourceCache['file_z9'];
      activeSpaceId = DEFAULT_SPACE_ID;
      currentConvId = null;
    }
  });
  it('_resolveInflationRef : file-<id> d\'un autre Space → null (pas d\'oracle, même hors dispatcher)', function() {
    _resourceCache['file_z9'] = { id: 'file_z9', spaceId: 'sp-other', kind: 'library', class: 'binary', mime: 'application/pdf', name: 'z.pdf', data: new ArrayBuffer(1) };
    activeSpaceId = 'sp1';
    try {
      expect(_resolveInflationRef('file-z9')).toBe(null);
    } finally {
      delete _resourceCache['file_z9'];
      activeSpaceId = DEFAULT_SPACE_ID;
    }
  });
  it('_resolveInflationRef : ref ne correspondant à aucune forme reconnue → null', function() {
    expect(_resolveInflationRef('bogus-ref')).toBe(null);
  });
});

describe('_declaresContentReadSignature — signal de lecture de contenu (D7)', function() {
  it('char_start présent, pas de query → lecture', function() {
    expect(_declaresContentReadSignature({ ref: {}, content_b64: {}, char_start: {} })).toBe(true);
  });
  it('line_start présent, pas de query → lecture', function() {
    expect(_declaresContentReadSignature({ ref: {}, content_b64: {}, line_start: {} })).toBe(true);
  });
  it('ni char_start ni line_start → pas lecture (ex. list : structure seule)', function() {
    expect(_declaresContentReadSignature({ ref: {}, content_b64: {}, path: {}, filename: {} })).toBe(false);
  });
  it('char_start présent MAIS query aussi → pas lecture (ex. search)', function() {
    expect(_declaresContentReadSignature({ ref: {}, content_b64: {}, char_start: {}, query: {} })).toBe(false);
  });
  it('props absent/vide → pas lecture', function() {
    expect(_declaresContentReadSignature(null)).toBe(false);
    expect(_declaresContentReadSignature({})).toBe(false);
  });
});

describe('findDocsInflationTool (D7, lot Cbis) — résolution sans nom en dur', function() {
  it('aucun serveur/outil qualifiant → null', function() {
    localStorage.clear();
    _remoteTools = {};
    expect(findDocsInflationTool()).toBe(null);
  });
  it('un seul outil qualifiant (ref+content_b64+char_start) → résout nom nu et serveur complet', function() {
    localStorage.clear();
    saveMcpServers([{ id: 's1', name: 'docstest', url: 'http://x/mcp', enabled: true }]);
    _remoteTools['docstest'] = [{
      name: 'docstest__read',
      description: '',
      inputSchema: { type: 'object', properties: { ref: {}, content_b64: {}, session_id: {}, char_start: {} } },
    }];
    try {
      var found = findDocsInflationTool();
      expect(found).toBeTruthy();
      expect(found.toolName).toBe('read');
      expect(found.server.name).toBe('docstest');
    } finally {
      delete _remoteTools['docstest'];
    }
  });
  it('plusieurs outils qualifiant ref+content_b64 (list/read/search, contrat mcp_docs réel) → choisit CELUI qui lit du contenu, pas le premier du tableau', function() {
    // Reproduit le bug observé : list (structure) déclarée AVANT read (contenu)
    // dans le tableau _remoteTools — sans le signal char_start/line_start,
    // findDocsInflationTool choisissait list à tort (premier qualifiant trouvé).
    localStorage.clear();
    saveMcpServers([{ id: 's1', name: 'docs', url: 'http://x/mcp', enabled: true }]);
    _remoteTools['docs'] = [
      { name: 'docs__list', description: '', inputSchema: { type: 'object', properties: { ref: {}, content_b64: {}, session_id: {}, path: {}, filename: {} } } },
      { name: 'docs__read', description: '', inputSchema: { type: 'object', properties: { ref: {}, content_b64: {}, session_id: {}, path: {}, selector: {}, char_start: {}, char_end: {}, line_start: {}, line_end: {}, filename: {} } } },
      { name: 'docs__search', description: '', inputSchema: { type: 'object', properties: { ref: {}, query: {}, content_b64: {}, session_id: {}, path: {}, filename: {} } } },
    ];
    try {
      var found = findDocsInflationTool();
      expect(found).toBeTruthy();
      expect(found.toolName).toBe('read');
    } finally {
      delete _remoteTools['docs'];
    }
  });
  it('serveur disparu du registre localStorage entre connexion et appel → ignoré (pas de crash)', function() {
    localStorage.clear();   // aucun serveur sauvegardé
    _remoteTools['ghost'] = [{
      name: 'ghost__read',
      description: '',
      inputSchema: { type: 'object', properties: { ref: {}, content_b64: {}, char_start: {} } },
    }];
    try {
      expect(findDocsInflationTool()).toBe(null);
    } finally {
      delete _remoteTools['ghost'];
    }
  });
  it('outil sans content_b64 déclaré → non qualifiant', function() {
    localStorage.clear();
    saveMcpServers([{ id: 's1', name: 'partial', url: 'http://x/mcp', enabled: true }]);
    _remoteTools['partial'] = [{
      name: 'partial__search',
      description: '',
      inputSchema: { type: 'object', properties: { ref: {}, char_start: {} } },
    }];
    try {
      expect(findDocsInflationTool()).toBe(null);
    } finally {
      delete _remoteTools['partial'];
    }
  });
  it('seul outil qualifiant est une structure (list, sans char_start/line_start) → aucun outil de lecture trouvé, null', function() {
    localStorage.clear();
    saveMcpServers([{ id: 's1', name: 'liststuff', url: 'http://x/mcp', enabled: true }]);
    _remoteTools['liststuff'] = [{
      name: 'liststuff__list',
      description: '',
      inputSchema: { type: 'object', properties: { ref: {}, content_b64: {}, path: {} } },
    }];
    try {
      expect(findDocsInflationTool()).toBe(null);
    } finally {
      delete _remoteTools['liststuff'];
    }
  });
});

describe('classifyHandleRef (famille de handle, lot L)', function() {
  it('att-N → att', function() {
    expect(classifyHandleRef('att-1')).toBe('att');
    expect(classifyHandleRef('att-42')).toBe('att');
  });
  it('file-<id> → file', function() {
    expect(classifyHandleRef('file-abc')).toBe('file');
    expect(classifyHandleRef('file-a1b2c3')).toBe('file');
  });
  it('res_<id> → resource', function() {
    expect(classifyHandleRef('res_abc')).toBe('resource');
    expect(classifyHandleRef('res_x9y8')).toBe('resource');
  });
  it('chaîne vide → null', function() {
    expect(classifyHandleRef('')).toBe(null);
  });
  it('res-x (tiret au lieu du underscore) → null', function() {
    expect(classifyHandleRef('res-x')).toBe(null);
  });
  it('attN (sans tiret) → null', function() {
    expect(classifyHandleRef('attN')).toBe(null);
  });
  it('att- majuscule dans l\'id file → null (le motif exige [a-z0-9])', function() {
    expect(classifyHandleRef('file-ABC')).toBe(null);
  });
  it('non-string → null', function() {
    expect(classifyHandleRef(null)).toBe(null);
    expect(classifyHandleRef(undefined)).toBe(null);
    expect(classifyHandleRef(42)).toBe(null);
  });
});


// Acks d'échec des outils natifs : avant toolFail, un handler en échec retournait
// sa chaîne SANS pousser d'ack — le modèle voyait l'erreur, mais l'appel était
// invisible dans le fil. Les échecs TECHNIQUES (outil inconnu, throw = bug) étaient
// les plus anormaux et pourtant les plus muets.
describe('toolFail — ack d\'échec des outils natifs', function() {
  it('pousse un ack tool_failed en erreur et renvoie le message inchangé', function() {
    clearPendingToolAcks();
    var msg = toolFail('memory__update', 'Souvenir introuvable.');
    expect(msg).toBe('Souvenir introuvable.');   // tool result byte-identique
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(1);
    expect(acks[0].kind).toBe('tool_failed');
    expect(acks[0].error).toBe(true);
    expect(acks[0].message).toBe('Souvenir introuvable.');
  });
  it('préfixe le nom nu en nom canonique (miaou__), une seule fois', function() {
    clearPendingToolAcks();
    toolFail('files__read', 'Fichier introuvable.');
    expect(getPendingToolAcks()[0].name).toBe('miaou__files__read');
  });
  it('outil inconnu : isError ET ack d\'échec (avant : isError muet)', function() {
    clearPendingToolAcks();
    var r = callTool('outil_qui_nexiste_pas', {});
    expect(r.isError).toBe(true);
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(1);
    expect(acks[0].kind).toBe('tool_failed');
    expect(acks[0].error).toBe(true);
  });
  it('handler qui throw : isError ET ack d\'échec (un bug laisse une trace)', function() {
    clearPendingToolAcks();
    TOOLS.push({
      // Nom SANS `__` en tête : parseToolName splitte sur le PREMIER `__`, donc
      // `__test_boom` serait lu comme préfixe vide + outil `test_boom` (introuvable).
      name: 'testboom', description: 'x', inputSchema: { type: 'object', properties: {} },
      handler: () => { throw new Error('boum'); },
    });
    try {
      var r = callTool('testboom', {});
      expect(r.isError).toBe(true);
      var acks = getPendingToolAcks();
      expect(acks.length).toBe(1);
      expect(acks[0].kind).toBe('tool_failed');
      expect(acks[0].message).toContain('boum');
    } finally {
      TOOLS.pop();
    }
  });
  it('l\'ack d\'échec est rouge (ackIsError le reconnaît via error)', function() {
    clearPendingToolAcks();
    toolFail('memory__create', 'Contenu vide — souvenir ignoré.');
    expect(ackIsError(getPendingToolAcks()[0])).toBe(true);
  });
});

// Borne de répétition (callCounts/TOOL_REPEAT_MAX, api.js) : au-delà de la
// borne, un tool_call identique n'exécute AUCUN handler — sans ack dédié, le
// refus serait invisible dans le fil.
describe('pushRepeatLimitAck — ack de la borne de répétition', function() {
  it('pousse un ack tool_failed en erreur, reconnu par ackIsError', function() {
    clearPendingToolAcks();
    pushRepeatLimitAck('miaou__conv__get', 'Appel refusé : borne atteinte.');
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(1);
    expect(acks[0].kind).toBe('tool_failed');
    expect(acks[0].error).toBe(true);
    expect(acks[0].message).toBe('Appel refusé : borne atteinte.');
    expect(ackIsError(acks[0])).toBe(true);
  });
  it('name déjà canonique : AUCUN préfixe ajouté (contrairement à toolFail)', function() {
    clearPendingToolAcks();
    pushRepeatLimitAck('brave__web_search', 'x');
    expect(getPendingToolAcks()[0].name).toBe('brave__web_search');
  });
});

// La borne est un filet anti-boucle, PAS une interdiction de re-sonder : un
// outil qui observe un état vivant (agent__status) se rappelle légitimement
// avec les mêmes arguments, et c'est le seul geste qui l'exprime. Ce test garde
// l'ordre de grandeur — une borne rabaissée au voisinage d'un sondage plausible
// rétablirait le défaut d'origine (refus d'un appel légitime), et une borne
// au-delà de MAX_TURNS ne couperait jamais rien.
describe('TOOL_REPEAT_MAX — calibrage de la borne', function() {
  it('laisse passer tout sondage plausible (bien au-dessus de quelques appels)', function() {
    expect(TOOL_REPEAT_MAX >= 10).toBe(true);
  });
  it('coupe la boucle bien avant le plafond de tours', function() {
    expect(TOOL_REPEAT_MAX < MAX_TURNS).toBe(true);
  });
});

// ── Contexte d'exécution des outils (lot T-1c) ──────────────────────────────
// Un outil s'exécute POUR une conversation et DANS un Espace : ceux de la
// GÉNÉRATION qui l'a demandé, jamais ceux de l'écran. Avec N générations
// concurrentes (lot T), un outil scopé lancé par la génération de A pendant que
// l'écran affiche B répondrait sinon dans le référentiel de B — mauvaise
// réponse, silencieuse, herméticité des Spaces comprise (piège 18).
//
// Ces tests posent délibérément des globales d'écran CONTRADICTOIRES : ils
// échouent si un handler relit la globale au lieu d'honorer son ctx. C'est le
// filet du critère de complétude A1 (grep sans occurrence), côté comportement.

describe('T-1c — ctx d\'exécution : le ctx explicite prime sur l\'écran', function() {

  it('toolCtx : ctx complet honoré tel quel', function() {
    var c = toolCtx({ convId: 'cX', spaceId: 'spX' });
    expect(c.convId).toBe('cX');
    expect(c.spaceId).toBe('spX');
  });

  it('toolCtx : sans ctx, repli sur l\'écran (appel hors génération)', function() {
    activeSpaceId = 'sp-ecran';
    try {
      var c = toolCtx(undefined);
      expect(c.spaceId).toBe('sp-ecran');
    } finally { activeSpaceId = DEFAULT_SPACE_ID; }
  });

  it('toolCtx : convId null explicite est une VALEUR, pas une absence', function() {
    // Une génération sur une conversation non encore créée porte convId null ;
    // retomber sur l'écran ici ferait répondre dans une autre conversation.
    activeSpaceId = 'sp-ecran';
    try {
      var c = toolCtx({ convId: null, spaceId: 'spX' });
      expect(c.convId).toBe(null);
      expect(c.spaceId).toBe('spX');
    } finally { activeSpaceId = DEFAULT_SPACE_ID; }
  });

  it('conv__get : le ctx décide de l\'herméticité, pas l\'écran', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't', timestamp: 1000, summary: 's', keywords: [] });
    saveConversation({ id: 'c1', title: 't', timestamp: 1000, spaceId: 'sp-gen', messages: [] });
    // Écran sur un AUTRE Space que la génération : sans ctx honoré, la conv
    // serait déclarée introuvable alors qu'elle est dans le Space de la génération.
    activeSpaceId = 'sp-ecran';
    try {
      var r = JSON.parse(flattenToolResult(
        callTool('conv__get', { id: 'c1' }, { convId: 'c9', spaceId: 'sp-gen' })));
      expect(r.summary).toBe('s');
    } finally { activeSpaceId = DEFAULT_SPACE_ID; }
  });

  it('conv__get : une conv hors du Space de la GÉNÉRATION reste introuvable', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't', timestamp: 1000, summary: 's', keywords: [] });
    saveConversation({ id: 'c1', title: 't', timestamp: 1000, spaceId: 'sp-autre', messages: [] });
    // L'écran, lui, EST dans le bon Space : un handler qui relirait la globale
    // laisserait fuiter la conversation. Pas d'oracle : « introuvable ».
    activeSpaceId = 'sp-autre';
    try {
      var r = flattenToolResult(
        callTool('conv__get', { id: 'c1' }, { convId: 'c9', spaceId: 'sp-gen' }));
      expect(r).toContain('introuvable');
    } finally { activeSpaceId = DEFAULT_SPACE_ID; }
  });

  it('conv__list : scope sur le Space de la génération', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't1', timestamp: Date.parse('2026-03-01T00:00:00Z'), summary: 's', keywords: [] });
    saveConversation({ id: 'c1', title: 't1', timestamp: 1000, spaceId: 'sp-gen', messages: [] });
    saveSummary('c2', { title: 't2', timestamp: Date.parse('2026-03-02T00:00:00Z'), summary: 's', keywords: [] });
    saveConversation({ id: 'c2', title: 't2', timestamp: 1000, spaceId: 'sp-ecran', messages: [] });
    activeSpaceId = 'sp-ecran';
    try {
      var r = JSON.parse(flattenToolResult(
        callTool('conv__list', {}, { convId: 'c9', spaceId: 'sp-gen' })));
      expect(r.length).toBe(1);
      expect(r[0].id).toBe('c1');
    } finally { activeSpaceId = DEFAULT_SPACE_ID; }
  });

  it('conv__list : exclut la conv de la GÉNÉRATION, pas celle affichée', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't1', timestamp: Date.parse('2026-03-01T00:00:00Z'), summary: 's', keywords: [] });
    saveConversation({ id: 'c1', title: 't1', timestamp: 1000, spaceId: 'sp-gen', messages: [] });
    saveSummary('c2', { title: 't2', timestamp: Date.parse('2026-03-02T00:00:00Z'), summary: 's', keywords: [] });
    saveConversation({ id: 'c2', title: 't2', timestamp: 1000, spaceId: 'sp-gen', messages: [] });
    // « La conversation en cours » = celle de la génération (c1), pas l'affichée (c2).
    currentConvId = 'c2';
    activeSpaceId = 'sp-gen';
    try {
      var r = JSON.parse(flattenToolResult(
        callTool('conv__list', {}, { convId: 'c1', spaceId: 'sp-gen' })));
      expect(r.length).toBe(1);
      expect(r[0].id).toBe('c2');
    } finally { currentConvId = null; activeSpaceId = DEFAULT_SPACE_ID; }
  });

  it('files__list : bibliothèque du Space de la génération', function() {
    localStorage.clear();
    _resourceCache['file_g1'] = { id: 'file_g1', spaceId: 'sp-gen', kind: 'library',
      class: 'inline', mime: 'text/plain', name: 'gen.txt', size: 5, createdAt: 1 };
    _resourceCache['file_e1'] = { id: 'file_e1', spaceId: 'sp-ecran', kind: 'library',
      class: 'inline', mime: 'text/plain', name: 'ecran.txt', size: 5, createdAt: 2 };
    activeSpaceId = 'sp-ecran';
    try {
      var r = JSON.parse(flattenToolResult(
        callTool('miaou__files__list', {}, { convId: 'c9', spaceId: 'sp-gen' })));
      expect(r.length).toBe(1);
      expect(r[0].name).toBe('gen.txt');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
      delete _resourceCache['file_g1'];
      delete _resourceCache['file_e1'];
    }
  });

  it('files__read : un fichier du Space AFFICHÉ est inconnu de la génération', function() {
    localStorage.clear();
    _resourceCache['file_e1'] = { id: 'file_e1', spaceId: 'sp-ecran', kind: 'library',
      class: 'inline', mime: 'text/plain', name: 'ecran.txt', size: 5, createdAt: 2,
      data: new ArrayBuffer(1) };
    activeSpaceId = 'sp-ecran';
    try {
      var r = flattenToolResult(
        callTool('miaou__files__read', { id: 'file-e1' }, { convId: 'c9', spaceId: 'sp-gen' }));
      expect(r).toContain('introuvable');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
      delete _resourceCache['file_e1'];
    }
  });

  it('memory__create : le souvenir est scopé au Space de la génération', function() {
    localStorage.clear();
    activeSpaceId = 'sp-ecran';
    try {
      callTool('memory__create', { content: 'fait de la génération', scope: 'space' },
        { convId: 'c9', spaceId: 'sp-gen' });
      var mems = loadMemories();
      expect(mems.length).toBe(1);
      expect(mems[0].scope).toBe('sp-gen');
    } finally { activeSpaceId = DEFAULT_SPACE_ID; }
  });

  it('resolveHandleRecord : un file-<id> d\'un autre Space reste null', function() {
    _resourceCache['file_e1'] = { id: 'file_e1', spaceId: 'sp-ecran', kind: 'library',
      class: 'inline', mime: 'text/plain', name: 'ecran.txt', size: 5, createdAt: 2 };
    activeSpaceId = 'sp-ecran';
    try {
      expect(resolveHandleRecord('file-e1', { convId: 'c9', spaceId: 'sp-gen' })).toBe(null);
      // Contrôle positif : avec le bon Space, le record est bien résolu.
      var ok = resolveHandleRecord('file-e1', { convId: 'c9', spaceId: 'sp-ecran' });
      expect(!!ok).toBe(true);
      expect(ok.name).toBe('ecran.txt');
    } finally {
      activeSpaceId = DEFAULT_SPACE_ID;
      delete _resourceCache['file_e1'];
    }
  });
});

// ── Lot Y — resource__append + output_handle/emit ────────────────────────────

describe('validateResourceAppendArgs (lot Y) — extrait du handler async', function() {
  it('id res_… + content présents → chaîne vide (valide)', function() {
    expect(validateResourceAppendArgs({ id: 'res_abc', content: 'du texte' })).toBe('');
  });
  it('id manquant → invalide', function() {
    expect(validateResourceAppendArgs({ content: 'x' })).toContain('Handle manquant');
  });
  it('content vide → refus explicite, pas un no-op', function() {
    expect(validateResourceAppendArgs({ id: 'res_abc', content: '' })).toContain('vide');
  });
  it('args absent → invalide, pas de crash', function() {
    expect(validateResourceAppendArgs(undefined)).toContain('Handle manquant');
  });
  it('GARDE DE FAMILLE : att-N refusé au niveau du schéma', function() {
    const msg = validateResourceAppendArgs({ id: 'att-1', content: 'x' });
    expect(msg.indexOf('res_<id>') >= 0).toBe(true);
  });
  it('GARDE DE FAMILLE : file-<id> refusé au niveau du schéma', function() {
    const msg = validateResourceAppendArgs({ id: 'file-deadbeef', content: 'x' });
    expect(msg.indexOf('res_<id>') >= 0).toBe(true);
  });
  it('handle d\'aucune famille connue → refus', function() {
    expect(validateResourceAppendArgs({ id: 'bogus', content: 'x' }).length > 0).toBe(true);
  });
  it('content à espaces seuls reste VALIDE (un saut de ligne est du contenu)', function() {
    // Contrôle de prémisse du refus « vide » : c'est la chaîne VIDE qui est
    // refusée, pas le blanc — un '\n' entre deux blocs est un ajout légitime.
    expect(validateResourceAppendArgs({ id: 'res_abc', content: '\n' })).toBe('');
  });
});

describe('resource__append — définition d\'outil et doctrine (lot Y)', function() {
  it('est dans TOOLS avec id et content requis', function() {
    const def = TOOLS.find(t => t.name === 'resource__append');
    expect(def).toBeTruthy();
    expect(def.inputSchema.required.indexOf('id') >= 0).toBe(true);
    expect(def.inputSchema.required.indexOf('content') >= 0).toBe(true);
  });
  it('n\'expose ni mime ni name (contrairement à resource__create)', function() {
    const def = TOOLS.find(t => t.name === 'resource__append');
    expect(def.inputSchema.properties.mime).toBe(undefined);
    expect(def.inputSchema.properties.name).toBe(undefined);
  });
  it('annotations : écriture d\'état (readOnlyHint false)', function() {
    const def = TOOLS.find(t => t.name === 'resource__append');
    expect(def.annotations.readOnlyHint).toBe(false);
  });
  it('RESOURCE_DOCTRINE nomme les TROIS outils, dans ROOT_SYSTEM_PROMPT', function() {
    expect(ROOT_SYSTEM_PROMPT.indexOf('miaou__resource__create') >= 0).toBe(true);
    expect(ROOT_SYSTEM_PROMPT.indexOf('miaou__resource__from_result') >= 0).toBe(true);
    expect(ROOT_SYSTEM_PROMPT.indexOf('miaou__resource__append') >= 0).toBe(true);
  });
  it('RESOURCE_DOCTRINE ne dit plus « Deux outils » (énumération fermée)', function() {
    expect(RESOURCE_DOCTRINE.indexOf('Deux outils') >= 0).toBe(false);
    expect(RESOURCE_DOCTRINE.indexOf('Trois outils') >= 0).toBe(true);
  });
  it('n\'attend pas l\'utilisateur', function() {
    expect(toolAsksUser('resource__append')).toBe(false);
    expect(toolAsksUser('miaou__resource__append')).toBe(false);
  });
});

describe('js__eval + output_handle / emit (lot Y)', function() {
  it('output_handle est un paramètre OPTIONNEL (absent de required)', function() {
    const def = TOOLS.find(t => t.name === 'js__eval');
    expect(def.inputSchema.properties.output_handle).toBeTruthy();
    expect(def.inputSchema.required.indexOf('output_handle') >= 0).toBe(false);
    // Contrôle de prémisse : `code`, lui, EST requis — sans quoi ce test passerait
    // sur un schéma qui n'exige plus rien du tout. input_handles est facultatif
    // depuis l'ouverture du calcul sans ressource.
    expect(def.inputSchema.required.indexOf('code') >= 0).toBe(true);
    expect(def.inputSchema.required.indexOf('input_handles') >= 0).toBe(false);
  });
  it('readOnlyHint est false : l\'outil écrit dès qu\'un output_handle est fourni', function() {
    const def = TOOLS.find(t => t.name === 'js__eval');
    expect(def.annotations.readOnlyHint).toBe(false);
  });
  it('la description mentionne output_handle et emit', function() {
    const def = TOOLS.find(t => t.name === 'js__eval');
    expect(def.description.indexOf('output_handle') >= 0).toBe(true);
    expect(def.description.indexOf('emit()') >= 0).toBe(true);
  });
  it('les quatre primitives de lecture prennent une clé (lot L-2), pas zéro argument', function() {
    // La clé est OBLIGATOIRE (décision 3 du brief L-2) : plus aucune forme sans
    // argument, y compris à une seule ressource — une seule syntaxe à documenter.
    expect(JS_EVAL_GUEST_PRELUDE.indexOf('function text(key)') >= 0).toBe(true);
    expect(JS_EVAL_GUEST_PRELUDE.indexOf('function lines(key)') >= 0).toBe(true);
    expect(JS_EVAL_GUEST_PRELUDE.indexOf('function jsonLines(key)') >= 0).toBe(true);
    expect(JS_EVAL_GUEST_PRELUDE.indexOf('function parse(key)') >= 0).toBe(true);
    // Le pont host est appelé AVEC la clé (une signature élargie, pas un second pont).
    expect(JS_EVAL_GUEST_PRELUDE.indexOf('__miaou_text(key)') >= 0).toBe(true);
  });
  it('SURFACE GUEST FERMÉE : le prélude de base ne définit QUE les quatre lectures', function() {
    // Piège 25 — emit ne doit PAS être dans le prélude de base : sans
    // output_handle, la primitive n'existe pas (ReferenceError au lieu d'un
    // no-op silencieux).
    expect(JS_EVAL_GUEST_PRELUDE.indexOf('function text(') >= 0).toBe(true);
    expect(JS_EVAL_GUEST_PRELUDE.indexOf('function lines(') >= 0).toBe(true);
    expect(JS_EVAL_GUEST_PRELUDE.indexOf('function jsonLines(') >= 0).toBe(true);
    expect(JS_EVAL_GUEST_PRELUDE.indexOf('function parse(') >= 0).toBe(true);
    expect(JS_EVAL_GUEST_PRELUDE.indexOf('emit') >= 0).toBe(false);
  });
  it('le prélude emit est SÉPARÉ et pose la cinquième primitive', function() {
    expect(JS_EVAL_EMIT_PRELUDE.indexOf('function emit(') >= 0).toBe(true);
  });
  it('PONT DÉDIÉ : emit passe par __miaou_emit, jamais par __miaou_text', function() {
    // Le pont d'entrée reste ce qu'il était ; la sortie en ouvre un second,
    // explicitement (brief §3, piège 25).
    expect(JS_EVAL_EMIT_PRELUDE.indexOf('__miaou_emit') >= 0).toBe(true);
    expect(JS_EVAL_EMIT_PRELUDE.indexOf('__miaou_text') >= 0).toBe(false);
  });
  it('AUCUN autre pont host→guest que les deux énumérés', function() {
    // Toute host function est posée par ctx.newFunction dans runInQuickJs : le
    // compte des occurrences borne la surface. Deux, pas trois.
    const src = String(runInQuickJs);
    const bridges = src.match(/ctx\.newFunction\(/g) || [];
    expect(bridges.length).toBe(2);
  });
});

describe('marqueurs de refus d\'autorisation sur un ack (campagne AB)', function() {
  var CODE = 'AUTHORIZATION_REQUIRED';
  function refusal() {
    return { code: CODE, upstream: 'notion', authorization_url: 'http://127.0.0.1:8765/authorize/notion' };
  }

  it('pose les trois champs, en camelCase (le snake_case est la convention du fil)', function() {
    var ack = { kind: 'mcp_call', name: 'proxy__notion__search', error: true };
    applyAuthorizationRefusal(ack, CODE, refusal());
    expect(ack.errorCode).toBe(CODE);
    expect(ack.authorizationUrl).toBe('http://127.0.0.1:8765/authorize/notion');
    expect(ack.upstream).toBe('notion');
  });
  it('ne pose RIEN sur un autre code machine (REF_UNKNOWN reste ephemere)', function() {
    var ack = { kind: 'mcp_call', error: true };
    applyAuthorizationRefusal(ack, 'REF_UNKNOWN', { code: 'REF_UNKNOWN' });
    expect(ack.errorCode).toBe(undefined);
    expect(ack.authorizationUrl).toBe(undefined);
  });
  it('ne pose rien quand il n\'y a aucun code', function() {
    var ack = { kind: 'mcp_call', error: true };
    applyAuthorizationRefusal(ack, undefined, undefined);
    expect(ack.errorCode).toBe(undefined);
  });
  it('pose le code meme sans url : le proxy peut n\'avoir aucun parcours a proposer', function() {
    // ackAuthorizationTarget refusera d'afficher un lien, et c'est le
    // comportement voulu — mais le code, lui, est l'information vraie.
    var ack = { kind: 'mcp_call', error: true };
    applyAuthorizationRefusal(ack, CODE, { code: CODE, authorization_url: null });
    expect(ack.errorCode).toBe(CODE);
    expect(ack.authorizationUrl).toBe(undefined);
  });
  it('retire les TROIS champs ensemble au rejeu reussi', function() {
    // L'invariant : poses ensemble, retires ensemble. En laisser un derriere
    // afficherait un lien perime sous un appel qui a fini par reussir.
    var ack = { kind: 'mcp_call', error: true };
    applyAuthorizationRefusal(ack, CODE, refusal());
    clearAuthorizationRefusal(ack);
    expect(ack.errorCode).toBe(undefined);
    expect(ack.authorizationUrl).toBe(undefined);
    expect(ack.upstream).toBe(undefined);
  });
  it('le nettoyage ne touche pas au reste de l\'ack', function() {
    var ack = { kind: 'mcp_call', name: 'proxy__x', intent: 'chercher', error: true };
    applyAuthorizationRefusal(ack, CODE, refusal());
    clearAuthorizationRefusal(ack);
    expect(ack.name).toBe('proxy__x');
    expect(ack.intent).toBe('chercher');
    expect(ack.error).toBe(true);
  });
  it('un ack nettoye n\'est plus une cible presentable', function() {
    // Le joint entre les deux fonctions pures et le predicat de rendu.
    var ack = { kind: 'mcp_call', error: true };
    applyAuthorizationRefusal(ack, CODE, refusal());
    expect(ackAuthorizationTarget(ack).origin).toBe('127.0.0.1:8765');
    clearAuthorizationRefusal(ack);
    expect(ackAuthorizationTarget(ack)).toBe(null);
  });
  it('tolere un ack absent', function() {
    expect(applyAuthorizationRefusal(null, CODE, refusal())).toBe(null);
    expect(clearAuthorizationRefusal(null)).toBe(null);
  });
});

describe('refus d\'autorisation : la whitelist d\'ack laisse passer les trois champs', function() {
  it('copyAckFields propage errorCode, authorizationUrl et upstream', function() {
    // Sans ces trois lignes dans ACK_COPY_FIELDS, les champs seraient poses par
    // callRemoteTool puis perdus au premier passage par la whitelist : ni
    // persistes, ni rendus au reload.
    var src = {
      kind: 'mcp_call', name: 'proxy__notion__search', error: true,
      errorCode: 'AUTHORIZATION_REQUIRED',
      authorizationUrl: 'http://127.0.0.1:8765/authorize/notion',
      upstream: 'notion',
    };
    var out = copyAckFields(src, { role: 'tool-ack' });
    expect(out.errorCode).toBe('AUTHORIZATION_REQUIRED');
    expect(out.authorizationUrl).toBe('http://127.0.0.1:8765/authorize/notion');
    expect(out.upstream).toBe('notion');
    expect(ackAuthorizationTarget(out).origin).toBe('127.0.0.1:8765');
  });
});

describe('texte du refus d\'autorisation adresse au MODELE (campagne AB)', function() {
  var SRV = "Le serveur 'notion' exige une autorisation OAuth qui n'a pas encore ete accordee. Ouvrir ce lien pour l'accorder : http://127.0.0.1:8765/authorize/notion";
  var out = formatAuthorizationRefusalForModel('proxy__notion__search', SRV);

  it('conserve le message serveur (prose humaine, affichable, jamais parsee)', function() {
    expect(out).toContain("exige une autorisation OAuth");
  });
  it('nomme QUI agit : l\'utilisateur, pas le modele', function() {
    expect(out).toContain('seul l\'utilisateur peut accorder');
  });
  it('dit explicitement que le modele n\'a pas d\'outil pour ca', function() {
    // Sans cette phrase, un modele lit l'imperatif du message serveur comme une
    // consigne pour lui, cherche l'outil, et conclut de travers.
    expect(out).toContain("tu n'as pas d'outil");
  });
  it('dit que le lien est DEJA affiche — rien a transmettre', function() {
    expect(out).toContain('lui est déjà affiché dans la conversation');
  });
  it('dit que l\'echec est temporaire, pour que la capacite ne soit pas rayee', function() {
    expect(out).toContain('le même appel fonctionnera');
  });
  it('ne REPETE pas l\'url : elle est deja dans le message serveur', function() {
    // La repeter la mettrait deux fois dans le contexte, dont une dans une
    // phrase que le modele pourrait recopier en reponse — remettant un lien
    // d'origine reseau sur un chemin de rendu sans la garde du predicat.
    var n = out.split('http://127.0.0.1:8765/authorize/notion').length - 1;
    expect(n).toBe(1);
  });
  it('tolere un message serveur absent', function() {
    var o = formatAuthorizationRefusalForModel('proxy__x', null);
    expect(o).toContain('proxy__x');
    expect(o).toContain('seul l\'utilisateur peut accorder');
  });
});

// ── Aide : jetons {{…}} et liste des sujets ──────────────────────────────────
// Deux fonctions pures, testées ici sur des entrées injectées : sous QuickJS
// HELP_CONTENT vaut {} (sources non buildées), donc on ne dépend pas du contenu
// réel de help.md — ce que garde le contrôle Python run_help_placeholders_check.

describe('resolveHelpPlaceholders — substitution des valeurs configurables', function() {
  it('remplace un jeton connu par sa valeur', function() {
    expect(resolveHelpPlaceholders('au plus {{N}} images', { N: '4' }))
      .toBe('au plus 4 images');
  });
  it('remplace toutes les occurrences d\'un même jeton', function() {
    expect(resolveHelpPlaceholders('{{A}} puis {{A}}', { A: 'x' })).toBe('x puis x');
  });
  it('laisse un jeton INCONNU tel quel : un trou silencieux se remarque moins', function() {
    expect(resolveHelpPlaceholders('{{ABSENT}} ici', { N: '4' })).toBe('{{ABSENT}} ici');
  });
  it('tolère un markdown vide ou nul sans exception', function() {
    expect(resolveHelpPlaceholders(null, {})).toBe('');
    expect(resolveHelpPlaceholders('', {})).toBe('');
  });
  it('tolère une table de valeurs absente', function() {
    expect(resolveHelpPlaceholders('{{N}}', null)).toBe('{{N}}');
  });
  it('ne touche pas à un texte sans jeton', function() {
    expect(resolveHelpPlaceholders('rien à faire ici', { N: '4' })).toBe('rien à faire ici');
  });
});

describe('formatHelpTopicList — liste des sujets composée, jamais rédigée', function() {
  var content = { apercu: 'a', espaces: 'b', mcp: 'c' };
  var labels = { apercu: 'vue d\'ensemble', espaces: 'Espaces', mcp: 'serveurs compagnons MCP' };

  it('une puce par sujet, slug entre backticks puis libellé', function() {
    expect(formatHelpTopicList(content, labels, 'apercu'))
      .toBe('- `espaces` — Espaces\n- `mcp` — serveurs compagnons MCP');
  });
  it('exclut le sujet demandé (apercu ne s\'annonce pas lui-même)', function() {
    expect(formatHelpTopicList(content, labels, 'apercu').indexOf('`apercu`') < 0).toBeTruthy();
  });
  it('un slug SANS libellé se rabat sur le slug, plutôt que de disparaître', function() {
    expect(formatHelpTopicList({ x: 'c' }, {}, 'apercu')).toBe('- `x` — x');
  });
  it('suit le contenu réel : une section ajoutée est annoncée sans rien rédiger', function() {
    var grown = { apercu: 'a', espaces: 'b', mcp: 'c', nouvelle: 'd' };
    expect(formatHelpTopicList(grown, labels, 'apercu').indexOf('`nouvelle`') >= 0).toBeTruthy();
  });
  it('tolère un contenu ou des libellés absents', function() {
    expect(formatHelpTopicList(null, null, 'apercu')).toBe('');
  });
});

describe('splitHelpBlocks — un bloc = un paragraphe OU un item de liste', function() {
  it('sépare les paragraphes sur ligne vide', function() {
    expect(splitHelpBlocks('un\n\ndeux').length).toBe(2);
  });
  it('sépare les items d\'une liste sans ligne vide entre eux', function() {
    // Le cas payé : help.md énumère ses capacités en listes serrées. Un split
    // sur ligne vide seule rendait la liste entière comme UN bloc.
    var md = 'Intro :\n\n- **A** : un\n- **B** : deux\n- **C** : trois';
    expect(splitHelpBlocks(md).length).toBe(4);
  });
  it('garde les lignes de continuation avec leur item', function() {
    var blocks = splitHelpBlocks('- **A** : début\n  suite de A\n- **B** : autre');
    expect(blocks.length).toBe(2);
    expect(blocks[0].indexOf('suite de A') > 0).toBeTruthy();
  });
  it('reconnaît aussi les listes numérotées', function() {
    expect(splitHelpBlocks('1. un\n2. deux').length).toBe(2);
  });
  it('tolère un markdown vide ou nul', function() {
    expect(splitHelpBlocks('').length).toBe(0);
    expect(splitHelpBlocks(null).length).toBe(0);
  });
});

describe('pickHelpExcerpt — fenêtre contiguë plafonnée', function() {
  var md = 'A'.repeat(300) + '\n\n' + 'B'.repeat(300) + '\n\n' + 'C'.repeat(300) + '\n\n' + 'D'.repeat(300);

  it('agrège des blocs contigus tant que le plafond le permet', function() {
    var e = pickHelpExcerpt(md, 700, function() { return 0; });
    expect(e.from).toBe(0);
    expect(e.count).toBe(2);   // 300 + 2 + 300 = 602 ; un 3e dépasserait
  });
  it('étend vers l\'arrière quand le tirage tombe en fin de section', function() {
    // Sans extension arrière, un tirage sur le DERNIER bloc rendait 300 car.
    // seuls — le cas qui a produit une astuce au référent manquant.
    var e = pickHelpExcerpt(md, 1200, function() { return 0.99; });
    expect(e.from < 3).toBeTruthy();
    expect(e.text.length > 600).toBeTruthy();
  });
  it('garde le premier bloc même s\'il dépasse à lui seul le plafond', function() {
    var e = pickHelpExcerpt('X'.repeat(500), 100, function() { return 0; });
    expect(e.count).toBe(1);
  });
  it('rend une fenêtre vide sur un markdown vide, sans exception', function() {
    expect(pickHelpExcerpt('', 100, function() { return 0; }).text).toBe('');
  });
});

describe('pickDidYouKnowSource — tirage d\'une source non déjà essayée', function() {
  var content = { interface: 'A'.repeat(300) + '\n\n' + 'B'.repeat(300), agents: 'C'.repeat(300) };

  it('rend un couple sujet/extrait et sa clef', function() {
    var s = pickDidYouKnowSource(content, new Set(), function() { return 0; });
    expect(s.topic).toBe('interface');   // ordre d'insertion : rnd 0 → premier slug
    expect(s.key).toBe('interface#0');
    expect(s.text.length > 0).toBeTruthy();
  });
  it('rend null quand le tirage retombe sur une source déjà essayée', function() {
    var seen = new Set(['interface#0']);
    expect(pickDidYouKnowSource(content, seen, function() { return 0; })).toBe(null);
  });
  it('distingue deux fenêtres d\'un même sujet par leur clef', function() {
    var a = pickDidYouKnowSource({ interface: content.interface }, new Set(), function() { return 0; });
    var b = pickDidYouKnowSource({ interface: content.interface }, new Set(), function() { return 0.99; });
    expect(a.key).toBe('interface#0');
    expect(b.topic).toBe('interface');
  });
  it('rend null sur une aide vide, sans exception', function() {
    expect(pickDidYouKnowSource({}, new Set(), function() { return 0; })).toBe(null);
  });
});

describe('cleanDidYouKnowTip — jette le bavardage du modèle', function() {
  it('laisse une astuce propre intacte', function() {
    var t = 'Tu peux exporter une conversation en HTML autonome.';
    expect(cleanDidYouKnowTip(t)).toBe(t);
  });
  it('coupe le raisonnement rendu en bloc détaché après l\'astuce', function() {
    // Cas réel : astuce correcte, puis « Note : … », un décompte de caractères
    // et une variante, le tout dans content (modèle sans canal reasoning).
    var raw = 'Tu peux filtrer ton historique.\n\nNote : je dois respecter la contrainte.\n\n= 130 caractères.';
    expect(cleanDidYouKnowTip(raw)).toBe('Tu peux filtrer ton historique.');
  });
  it('retire les guillemets englobants', function() {
    expect(cleanDidYouKnowTip('« Tu peux relancer une recherche. »')).toBe('Tu peux relancer une recherche.');
  });
  it('retire les marqueurs Markdown sans toucher au contenu', function() {
    expect(cleanDidYouKnowTip('Tu peux **épingler** un résumé.')).toBe('Tu peux épingler un résumé.');
  });
  it('recolle une astuce écrite sur deux lignes', function() {
    expect(cleanDidYouKnowTip('Tu peux exporter.\nLe fichier s\'ouvre seul.'))
      .toBe('Tu peux exporter. Le fichier s\'ouvre seul.');
  });
  it('rend une chaîne vide quand la réponse n\'est que méta', function() {
    expect(cleanDidYouKnowTip('Voici : une astuce')).toBe('');
  });
  it('laisse passer PASS, que l\'appelant traite comme un refus', function() {
    expect(cleanDidYouKnowTip('PASS')).toBe('PASS');
  });
  it('tolère null et vide', function() {
    expect(cleanDidYouKnowTip(null)).toBe('');
    expect(cleanDidYouKnowTip('')).toBe('');
  });
});

describe('pickHelpTopic — écarte les sections sans capacité à annoncer', function() {
  it('ne tire jamais apercu (sommaire) ni genese (récit)', function() {
    var content = { apercu: 'a', genese: 'b', espaces: 'c' };
    expect(pickHelpTopic(content, function() { return 0; })).toBe('espaces');
    expect(pickHelpTopic(content, function() { return 0.99; })).toBe('espaces');
  });
  it('rend null quand il ne reste rien d\'éligible', function() {
    expect(pickHelpTopic({ apercu: 'a', genese: 'b' }, function() { return 0; })).toBe(null);
    expect(pickHelpTopic({}, function() { return 0; })).toBe(null);
  });
});

describe('formatDidYouKnowInput — le sujet accompagne l\'extrait', function() {
  it('préfixe l\'extrait du libellé lisible de la section', function() {
    var out = formatDidYouKnowInput('agents', 'Ton fil passe en lecture seule.',
      { agents: 'agents : sous-conversations lancées par le modèle' });
    expect(out.indexOf('Sujet : agents : sous-conversations lancées par le modèle') === 0).toBeTruthy();
    expect(out.indexOf('Ton fil passe en lecture seule.') > 0).toBeTruthy();
  });
  it('se rabat sur le slug quand le libellé manque', function() {
    expect(formatDidYouKnowInput('mcp', 'texte', {}).indexOf('Sujet : mcp') === 0).toBeTruthy();
  });
  it('tolère une table de libellés absente', function() {
    expect(formatDidYouKnowInput('mcp', 'texte', null).indexOf('Sujet : mcp') === 0).toBeTruthy();
  });
});

describe('formatTipFollowUpPrompt — demande de développement pré-remplie au composer', function() {
  it('cite l\'astuce intégrale et nomme le slug, pas le libellé', function() {
    var out = formatTipFollowUpPrompt('Un agent travaille en parallèle.', 'agents');
    expect(out.indexOf('Un agent travaille en parallèle.') > 0).toBeTruthy();
    expect(out.indexOf('`agents`') > 0).toBeTruthy();
  });
  it('borne le périmètre : le voisinage de l\'astuce, pas la section entière', function() {
    // Le slug dit OÙ lire, il ne définit pas ce qu'il faut exposer. Sans cette
    // borne le modèle récite une section de plusieurs milliers de caractères.
    var out = formatTipFollowUpPrompt('Astuce.', 'interface');
    expect(out.indexOf('pas la section entière') > 0).toBeTruthy();
    expect(out.indexOf('lis ce qui l\'entoure') > 0).toBeTruthy();
  });
  it('fixe le référent de « tu » : l\'utilisateur, jamais le modèle', function() {
    // Les doctrines système tutoient le modèle, l'aide tutoie l'utilisateur :
    // sans cette consigne l'explication mêle les deux voix et impute à
    // l'utilisateur des gestes du modèle (observé 2026-09-23).
    var out = formatTipFollowUpPrompt('Astuce.', 'ressources');
    expect(out.indexOf('« tu » me désigne, moi l\'utilisateur') > 0).toBeTruthy();
    expect(out.indexOf('jamais « tu »') > 0).toBeTruthy();
    expect(out.indexOf('même si l\'astuce me prête une capacité') > 0).toBeTruthy();
  });
  it('reste utilisable sans slug (aucun sujet mémorisé)', function() {
    var out = formatTipFollowUpPrompt('Astuce.', '');
    expect(out.indexOf('le sujet de l\'aide concerné') > 0).toBeTruthy();
    expect(out.indexOf('Astuce.') > 0).toBeTruthy();
  });
  it('rend une chaîne vide sur une astuce vide — rien à développer', function() {
    // L'appelant s'en sert comme garde : un composer pré-rempli d'une consigne
    // sans astuce citée serait une demande sans objet.
    expect(formatTipFollowUpPrompt('', 'agents')).toBe('');
    expect(formatTipFollowUpPrompt('   ', 'agents')).toBe('');
    expect(formatTipFollowUpPrompt(null, 'agents')).toBe('');
  });
});

describe('hardenFrenchSpacing — ponctuation haute jamais seule en début de ligne', function() {
  it('rend insécable l\'espace avant un deux-points', function() {
    expect(hardenFrenchSpacing('Dans la boîte à outils :')).toBe('Dans la bo\u00eete \u00e0 outils\u00a0:');
  });
  it('utilise une fine avant ; ! ?', function() {
    expect(hardenFrenchSpacing('Vraiment ?')).toBe('Vraiment\u202f?');
    expect(hardenFrenchSpacing('Ah !')).toBe('Ah\u202f!');
    expect(hardenFrenchSpacing('a ; b')).toBe('a\u202f; b');
  });
  it('colle les chevrons à leur contenu', function() {
    expect(hardenFrenchSpacing('dit « oui » ici')).toBe('dit \u00ab\u202foui\u202f\u00bb ici');
  });
  it('est idempotente', function() {
    var once = hardenFrenchSpacing('Au passage : vraiment ?');
    expect(hardenFrenchSpacing(once)).toBe(once);
  });
  it('ne touche pas un deux-points sans espace devant', function() {
    expect(hardenFrenchSpacing('https://exemple.net')).toBe('https://exemple.net');
  });
  it('tolère null et vide', function() {
    expect(hardenFrenchSpacing(null)).toBe('');
    expect(hardenFrenchSpacing('')).toBe('');
  });
  it('appliquée APRÈS le découpage en phrases, elle ne bloque pas la coupe', function() {
    // L'ordre compte : une fine posée avant le split empêcherait
    // splitTipSentences de couper sur \s+ après le « ? ».
    var parts = splitTipSentences('Vraiment ? Tu peux le faire.').map(hardenFrenchSpacing);
    expect(parts.length).toBe(2);
    expect(parts[0]).toBe('Vraiment\u202f?');
  });
});

describe('splitTipSentences — une phrase par ligne', function() {
  it('coupe entre deux phrases', function() {
    var out = splitTipSentences('Tu peux exporter en zip. Le fichier s\'ouvre seul.');
    expect(out.length).toBe(2);
    expect(out[0]).toBe('Tu peux exporter en zip.');
    expect(out[1]).toBe('Le fichier s\'ouvre seul.');
  });
  it('ne coupe pas un nombre décimal ni une abréviation', function() {
    // La coupe exige une majuscule après la ponctuation : sans elle, « 1.5 Mo »
    // et « cf. plus bas » seraient tronçonnés.
    expect(splitTipSentences('Tu peux joindre un fichier de 1.5 Mo au message.').length).toBe(1);
    expect(splitTipSentences('Tu peux exporter, cf. les réglages dédiés.').length).toBe(1);
  });
  it('coupe aussi après ! et ?', function() {
    expect(splitTipSentences('Vraiment ? Tu peux le faire.').length).toBe(2);
  });
  it('rend le texte entier quand il n\'y a pas de ponctuation finale', function() {
    expect(splitTipSentences('Tu peux exporter en zip').length).toBe(1);
  });
  it('tolère null et vide', function() {
    expect(splitTipSentences(null).length).toBe(0);
    expect(splitTipSentences('').length).toBe(0);
  });
});

describe('REFS_DOCTRINE (constante de ROOT_SYSTEM_PROMPT, remplace la doctrine conv_ref)', function() {
  it('porte les deux marqueurs et reste dans ROOT_SYSTEM_PROMPT, à la place de conv_ref', function() {
    expect(REFS_DOCTRINE).toContain('[conv_ref:ID]');
    expect(REFS_DOCTRINE).toContain('[file_ref:HANDLE]');
    expect(ROOT_SYSTEM_PROMPT.indexOf(REFS_DOCTRINE) > ROOT_SYSTEM_PROMPT.indexOf(AUTHORIZATION_DOCTRINE)).toBe(true);
    expect(ROOT_SYSTEM_PROMPT.indexOf(REFS_DOCTRINE) < ROOT_SYSTEM_PROMPT.indexOf(MEMORY_DOCTRINE)).toBe(true);
  });
  it('nomme la voie pour un résultat d\'outil sans res_', function() {
    expect(REFS_DOCTRINE).toContain('miaou__resource__from_result');
  });
});

describe('Lecture de skill imposée avant un outil (requiresSkill)', function() {
  function readAck(slug) { return { role: 'tool-ack', kind: 'skill_read', slug: slug }; }
  function callIn(messages, name, args) {
    localStorage.clear();
    _activeGenerations.clear();
    clearPendingToolAcks();
    saveConversation({ id: 'g1', title: 'g', timestamp: 1, messages: messages });
    var r = callInternalTool(name, args, { convId: 'g1', spaceId: 'default' });
    return r;
  }
  it('les outils gardés sont exactement ceux attendus, avec leur skill', function() {
    var gated = {};
    TOOLS.forEach(function(t) { if (t.requiresSkill) gated[t.name] = t.requiresSkill; });
    expect(gated).toEqual({
      'js__eval': 'js-eval',
      'docs__list': 'docs', 'docs__extract': 'docs', 'docs__read': 'docs',
      'docs__render_page': 'docs', 'docs__pack': 'docs',
      'agent__spawn': 'agents',
    });
  });
  it('chaque skill gardée a son motif de refus', function() {
    TOOLS.forEach(function(t) {
      if (t.requiresSkill) expect(typeof SKILL_GATE_REASONS[t.requiresSkill]).toBe('string');
    });
  });
  it('js__eval sans lecture : refus qui nomme la skill, dit que rien n\'est fait, AVANT la validation', function() {
    // `code` manquant : sans la garde, le refus serait « Code manquant. ».
    var r = callIn([], 'js__eval', {});
    var txt = flattenToolResult(r);
    expect(txt).toContain('lis d\'abord la skill « js-eval »');
    expect(txt).toContain('Rien n\'a été fait');
    expect(txt).toContain(SKILL_GATE_REASONS['js-eval']);
    expect(r.isError).toBe(false);
  });
  it('le refus laisse une trace tool_failed au nom canonique', function() {
    callIn([], 'docs__list', { ref: 'att-1' });
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(1);
    expect(acks[0].kind).toBe('tool_failed');
    expect(acks[0].name).toBe('miaou__docs__list');
    clearPendingToolAcks();
  });
  it('TOUT outil qui déclare requiresSkill refuse sans lecture : aucun handler n\'a oublié la garde', function() {
    // Les handlers docs__* sont async : leur résultat est une Promise que le
    // runner n'attend pas. La garde, elle, tourne avant le premier await, donc
    // son ack tool_failed est déjà dans la file au retour de l'appel.
    var names = TOOLS.filter(function(t) { return t.requiresSkill; }).map(function(t) { return t.name; });
    expect(names.length > 0).toBe(true);
    names.forEach(function(n) {
      callIn([], n, { prompt: 'x', intent: 'y' });
      var acks = getPendingToolAcks();
      var slug = TOOLS.find(function(t) { return t.name === n; }).requiresSkill;
      expect(n + ' → ' + (acks[0] && acks[0].message || 'aucun refus'))
        .toContain(n + ' → Refusé : lis d\'abord la skill « ' + slug + ' »');
      _activeGenerations.clear();
    });
    clearPendingToolAcks();
  });
  it('lue dans le fil : la garde laisse passer (le handler répond)', function() {
    var txt = flattenToolResult(callIn([readAck('js-eval')], 'js__eval', {}));
    expect(txt).toBe('Code manquant.');
    clearPendingToolAcks();
  });
  it('lue dans le même lot : la garde laisse passer', function() {
    localStorage.clear();
    clearPendingToolAcks();
    saveConversation({ id: 'g1', title: 'g', timestamp: 1, messages: [] });
    _pendingToolAcks.push({ kind: 'skill_read', slug: 'js-eval' });
    var txt = flattenToolResult(callInternalTool('js__eval', {}, { convId: 'g1', spaceId: 'default' }));
    clearPendingToolAcks();
    expect(txt).toBe('Code manquant.');
  });
  it('la lecture d\'une AUTRE skill gardée ne compte pas', function() {
    expect(flattenToolResult(callIn([readAck('docs')], 'js__eval', {}))).toContain('« js-eval »');
    clearPendingToolAcks();
  });
  it('un outil non gardé n\'est jamais refusé', function() {
    expect(flattenToolResult(callIn([], 'resource__create', {}))).toBe(
      flattenToolResult(callIn([readAck('js-eval'), readAck('docs')], 'resource__create', {})));
    clearPendingToolAcks();
  });
});

describe('skillReadSince (pur)', function() {
  function readAck(slug, extra) { return Object.assign({ role: 'tool-ack', kind: 'skill_read', slug: slug }, extra || {}); }
  it('lue dans le fil, après la dernière frontière', function() {
    expect(skillReadSince('docs', [readAck('docs')], [])).toBe(true);
    expect(skillReadSince('docs', [{ role: 'compaction', content: 'r' }, readAck('docs')], [])).toBe(true);
  });
  it('lue AVANT la dernière compaction : ne compte plus', function() {
    expect(skillReadSince('docs', [readAck('docs'), { role: 'compaction', content: 'r' }], [])).toBe(false);
  });
  it('lecture en échec : ne compte pas, ni dans le fil ni dans le lot', function() {
    expect(skillReadSince('docs', [readAck('docs', { error: true })], [])).toBe(false);
    expect(skillReadSince('docs', [], [{ kind: 'skill_read', slug: 'docs', error: true }])).toBe(false);
  });
  it('lue dans le lot en cours', function() {
    expect(skillReadSince('js-eval', [], [{ kind: 'skill_read', slug: 'js-eval' }])).toBe(true);
  });
  it('un message qui n\'est pas un ack ne compte pas, même s\'il en a la forme', function() {
    expect(skillReadSince('docs', [{ role: 'assistant', kind: 'skill_read', slug: 'docs' }], [])).toBe(false);
  });
  it('fil et lot absents : non lue', function() {
    expect(skillReadSince('docs', null, null)).toBe(false);
  });
});

describe('withSkillReaderIfGated (trousse d\'agent)', function() {
  it('un outil gardé délégué seul : skills__read ajouté en fin', function() {
    expect(withSkillReaderIfGated(['miaou__docs__read'], TOOLS))
      .toEqual(['miaou__docs__read', 'miaou__skills__read']);
  });
  it('skills__read déjà délégué : pas de doublon', function() {
    expect(withSkillReaderIfGated(['miaou__skills__read', 'miaou__js__eval'], TOOLS))
      .toEqual(['miaou__skills__read', 'miaou__js__eval']);
  });
  it('aucun outil gardé : liste inchangée', function() {
    expect(withSkillReaderIfGated(['miaou__conv__get', 'srv__fetch_url'], TOOLS))
      .toEqual(['miaou__conv__get', 'srv__fetch_url']);
    expect(withSkillReaderIfGated([], TOOLS)).toEqual([]);
  });
});

describe('Révision MCP 2026-07-28 — encodeMcpHeaderValue', function() {
  function decode(v) {
    var m = /^=\?base64\?(.*)\?=$/.exec(v);
    return m ? utf8Decode(base64ToArrayBuffer(m[1])) : null;
  }
  it('ASCII imprimable : verbatim', function() {
    expect(encodeMcpHeaderValue('bench_ping')).toBe('bench_ping');
    expect(encodeMcpHeaderValue('a b-c.d/e')).toBe('a b-c.d/e');
  });
  it('hors ASCII : enveloppé, et la charge redonne la valeur exacte', function() {
    var v = encodeMcpHeaderValue('outil_é');
    expect(v.indexOf('=?base64?')).toBe(0);
    expect(decode(v)).toBe('outil_é');
  });
  it('espace en bordure ou caractère de contrôle : enveloppé', function() {
    expect(decode(encodeMcpHeaderValue(' x'))).toBe(' x');
    expect(decode(encodeMcpHeaderValue('x\n'))).toBe('x\n');
  });
  it('une valeur qui ressemble déjà à l\'enveloppe est enveloppée à son tour', function() {
    var v = encodeMcpHeaderValue('=?base64?YQ==?=');
    expect(decode(v)).toBe('=?base64?YQ==?=');
  });
});

describe('Révision MCP 2026-07-28 — mcpRequestShape', function() {
  it('legacy : aucun en-tête, params rendus tels quels (pas d\'en-tête de version)', function() {
    var params = { name: 'x', arguments: {} };
    var shape = mcpRequestShape('legacy', 'tools/call', params);
    expect(Object.keys(shape.headers).length).toBe(0);
    expect(shape.params).toBe(params);
  });
  it('ère inconnue : traitée en legacy', function() {
    expect(Object.keys(mcpRequestShape(null, 'tools/list', {}).headers).length).toBe(0);
  });
  it('moderne, tools/call : version, méthode et cible en en-têtes', function() {
    var h = mcpRequestShape('modern', 'tools/call', { name: 'bench_ping', arguments: {} }).headers;
    expect(h['MCP-Protocol-Version']).toBe('2026-07-28');
    expect(h['Mcp-Method']).toBe('tools/call');
    expect(h['Mcp-Name']).toBe('bench_ping');
  });
  it('moderne, Mcp-Name passe par l\'encodage d\'en-tête', function() {
    var h = mcpRequestShape('modern', 'tools/call', { name: 'outil_é' }).headers;
    expect(h['Mcp-Name']).toBe(encodeMcpHeaderValue('outil_é'));
  });
  it('moderne, méthode sans cible : pas de Mcp-Name', function() {
    var h = mcpRequestShape('modern', 'tools/list', {}).headers;
    expect(h['Mcp-Method']).toBe('tools/list');
    expect('Mcp-Name' in h).toBe(false);
  });
  it('moderne, server/discover sans params : l\'enveloppe seule', function() {
    var p = mcpRequestShape('modern', 'server/discover', undefined).params;
    expect(Object.keys(p)).toEqual(['_meta']);
    expect(p._meta['io.modelcontextprotocol/protocolVersion']).toBe('2026-07-28');
    expect(p._meta['io.modelcontextprotocol/clientCapabilities']).toEqual({});
    expect(p._meta['io.modelcontextprotocol/clientInfo']).toEqual({ name: 'miaou', version: '2' });
  });
  it('moderne : capacités client posées par l\'appelant, copiées', function() {
    var caps = { elicitation: { form: {} } };
    var p = mcpRequestShape('modern', 'tools/call', { name: 'x' }, caps).params;
    expect(p._meta['io.modelcontextprotocol/clientCapabilities']).toEqual({ elicitation: { form: {} } });
    expect(p._meta['io.modelcontextprotocol/clientCapabilities'] === caps).toBe(false);
  });
  it('legacy : capacités ignorées, params intacts', function() {
    var params = { name: 'x' };
    expect(mcpRequestShape('legacy', 'tools/call', params, { elicitation: {} }).params).toBe(params);
  });
  it('moderne : params copiés, jamais mutés, et un _meta existant conservé', function() {
    var params = { name: 'x', arguments: { a: 1 }, _meta: { 'vendor/k': 'v' } };
    var p = mcpRequestShape('modern', 'tools/call', params).params;
    expect(p === params).toBe(false);
    expect(params._meta['io.modelcontextprotocol/protocolVersion']).toBe(undefined);
    expect(p._meta['vendor/k']).toBe('v');
    expect(p._meta['io.modelcontextprotocol/protocolVersion']).toBe('2026-07-28');
    expect(p.arguments).toBe(params.arguments);
  });
});

describe('Révision MCP 2026-07-28 — mcpProbeVerdict (une ligne par cas du brief)', function() {
  function rpc(code, data, status) {
    var e = new Error('x'); e.applicative = true; e.rpcCode = code;
    if (data) e.data = data;
    if (status) e.status = status;
    return e;
  }
  it('200 dont supportedVersions contient 2026-07-28 : moderne', function() {
    expect(mcpProbeVerdict({ supportedVersions: ['2026-07-28'] }, null)).toBe('modern');
  });
  it('200 sans version moderne (go-sdk) : repli', function() {
    expect(mcpProbeVerdict({ supportedVersions: ['2025-06-18'] }, null)).toBe('legacy');
  });
  it('200 illisible ou {} (stub des verify) : repli', function() {
    expect(mcpProbeVerdict({}, null)).toBe('legacy');
    expect(mcpProbeVerdict(null, null)).toBe('legacy');
    expect(mcpProbeVerdict({ supportedVersions: '2026-07-28' }, null)).toBe('legacy');
    expect(mcpProbeVerdict(undefined, new SyntaxError('JSON'))).toBe('legacy');
  });
  it('erreur JSON-RPC quel que soit le statut : repli (1.x : 400 « Missing session ID »)', function() {
    expect(mcpProbeVerdict(null, rpc(-32600, null, 400))).toBe('legacy');
    expect(mcpProbeVerdict(null, rpc(-32601, null, 404))).toBe('legacy');
    expect(mcpProbeVerdict(null, rpc(-32601))).toBe('legacy');
  });
  it('non 2xx sans corps JSON-RPC (405, 406, 415) : repli', function() {
    [405, 406, 415].forEach(function(s) {
      var e = new Error('HTTP ' + s); e.status = s;
      expect(mcpProbeVerdict(null, e)).toBe('legacy');
    });
  });
  it('-32022 dont supported contient une version de handshake : repli', function() {
    expect(mcpProbeVerdict(null, rpc(-32022, { supported: ['2025-06-18'] }, 400))).toBe('legacy');
  });
  it('-32022 sans supported exploitable : repli', function() {
    expect(mcpProbeVerdict(null, rpc(-32022, null, 400))).toBe('legacy');
  });
  it('-32022 dont supported est DISJOINT de l\'ère handshake : échec franc', function() {
    expect(mcpProbeVerdict(null, rpc(-32022, { supported: ['2027-01-01'] }, 400))).toBe('fail');
    expect(mcpProbeVerdict(null, rpc(-32022, { supported: [] }, 400))).toBe('fail');
  });
  it('TypeError de fetch (CORS refusé ou serveur éteint) : repli, écart délibéré avec le SDK', function() {
    var e = new TypeError('Failed to fetch'); e.network = true;
    expect(mcpProbeVerdict(null, e)).toBe('legacy');
  });
  it('401 / 403 : échec, avec ou sans corps', function() {
    var e401 = new Error('HTTP 401'); e401.status = 401;
    expect(mcpProbeVerdict(null, e401)).toBe('fail');
    expect(mcpProbeVerdict(null, rpc(-32001, null, 403))).toBe('fail');
  });
  it('délai dépassé : échec, pas de repli', function() {
    var e = new Error('Délai dépassé'); e.timeout = true;
    expect(mcpProbeVerdict(null, e)).toBe('fail');
  });
});

describe('Révision MCP 2026-07-28 — lecture d\'une réponse en erreur (deux ères)', function() {
  function body(code, message, data) {
    var err = { code: code, message: message };
    if (data) err.data = data;
    return { jsonrpc: '2.0', id: 1, error: err };
  }
  it('400 avec corps JSON-RPC : même erreur qu\'un 200 (message, applicative, rpcCode, status)', function() {
    var e = mcpHttpFailure(400, body(-32602, 'Invalid params'), false);
    expect(e.message).toBe('Invalid params');
    expect(e.applicative).toBe(true);
    expect(e.rpcCode).toBe(-32602);
    expect(e.status).toBe(400);
    expect(e.staleSession).toBe(undefined);
  });
  it('404 avec corps et SANS session (méthode inconnue en moderne) : applicative, pas de session morte', function() {
    var e = mcpHttpFailure(404, body(-32601, 'Method not found'), false);
    expect(e.applicative).toBe(true);
    expect(e.rpcCode).toBe(-32601);
    expect(e.staleSession).toBe(undefined);
  });
  it('data applicatif conservé (REF_UNKNOWN, AUTHORIZATION_REQUIRED)', function() {
    var e = mcpHttpFailure(400, body(-31999, 'x', { code: 'REF_UNKNOWN' }), false);
    expect(e.data.code).toBe('REF_UNKNOWN');
  });
  it('sans corps : « HTTP <statut> » nu, non applicatif, statut porté', function() {
    var e = mcpHttpFailure(405, null, false);
    expect(e.message).toBe('HTTP 405');
    expect(e.applicative).toBe(undefined);
    expect(e.status).toBe(405);
  });
  it('401 au format OAuth du SDK MCP (error en chaîne) : nommé, détail repris, non applicatif', function() {
    var e = mcpHttpFailure(401, { error: 'invalid_token', error_description: 'Authentication required' }, false);
    expect(e.message).toBe('Authentification refusée (HTTP 401) : Authentication required');
    expect(e.applicative).toBe(undefined);
    expect(e.rpcCode).toBe(undefined);
    expect(e.status).toBe(401);
    expect(mcpProbeVerdict(null, e)).toBe('fail');
  });
  it('401/403 sans description : code OAuth, puis libellé seul', function() {
    expect(mcpHttpFailure(401, { error: 'invalid_token' }, false).message).toBe('Authentification refusée (HTTP 401) : invalid_token');
    expect(mcpHttpFailure(401, null, false).message).toBe('Authentification refusée (HTTP 401)');
    expect(mcpHttpFailure(403, { error: 'insufficient_scope', error_description: 'Required scopes: mcp' }, false).message).toBe('Accès refusé (HTTP 403) : Required scopes: mcp');
  });
  it('corps JSON sans error : traité comme sans corps', function() {
    expect(mcpHttpFailure(500, { jsonrpc: '2.0', result: {} }, false).message).toBe('HTTP 500');
  });
  it('404 AVEC session détenue : session morte, AVANT le corps, quel qu\'il soit', function() {
    var e = mcpHttpFailure(404, body(-32600, 'Some other message'), true);
    expect(e.staleSession).toBe(true);
    expect(e.applicative).toBe(undefined);
    expect(isMcpStaleSessionResponse(404, true)).toBe(true);
    expect(isMcpStaleSessionResponse(404, false)).toBe(false);
    expect(isMcpStaleSessionResponse(400, true)).toBe(false);
  });
  it('erreur JSON-RPC sur 200 : pas de statut, staleSession sur « session » si session détenue', function() {
    var e = mcpJsonRpcError({ code: -32600, message: 'Session expired' }, null, true);
    expect(e.status).toBe(undefined);
    expect(e.staleSession).toBe(true);
    expect(mcpJsonRpcError({ code: -32600, message: 'Session expired' }, null, false).staleSession).toBe(undefined);
  });
});

describe('Révision MCP 2026-07-28 — mcpInstructionsFrom (InitializeResult ou DiscoverResult)', function() {
  it('lit le même champ dans les deux résultats', function() {
    expect(mcpInstructionsFrom({ protocolVersion: '2025-06-18', instructions: 'consigne' })).toBe('consigne');
    expect(mcpInstructionsFrom({ supportedVersions: ['2026-07-28'], instructions: 'consigne' })).toBe('consigne');
  });
  it('absent, vide ou non textuel : null', function() {
    expect(mcpInstructionsFrom({})).toBe(null);
    expect(mcpInstructionsFrom({ instructions: '   ' })).toBe(null);
    expect(mcpInstructionsFrom({ instructions: 3 })).toBe(null);
    expect(mcpInstructionsFrom(null)).toBe(null);
  });
});

describe('`intent` au lieu de `miaou_intent` : note ajoutée au refus d\'un outil distant', function() {
  var schema = { type: 'object', properties: { text: { type: 'string' } } };
  it('misnamedIntentNote : texte seulement si `intent` passé, non déclaré, traçage actif', function() {
    expect(misnamedIntentNote({ text: 'a', intent: 'x' }, schema, true).indexOf('`miaou_intent`') >= 0).toBe(true);
    expect(misnamedIntentNote({ text: 'a', intent: 'x' }, schema, false)).toBe(null);
    expect(misnamedIntentNote({ text: 'a', miaou_intent: 'x' }, schema, true)).toBe(null);
    expect(misnamedIntentNote({ intent: 'x' }, { type: 'object', properties: { intent: {} } }, true)).toBe(null);
    expect(misnamedIntentNote({ intent: 'x' }, null, true) === null).toBe(false);
    expect(misnamedIntentNote(null, schema, true)).toBe(null);
  });
  function mount(reply) {
    var saved = { call: callDocsInflatedRemoteTool };
    var seen = {};
    localStorage.clear();
    saveMcpServers([{ id: 's1', name: 'bench', url: 'http://x/mcp', enabled: true }]);
    _remoteTools['bench'] = [{ name: 'bench__echo', description: '', inputSchema: schema }];
    callDocsInflatedRemoteTool = function(server, toolName, args) {
      seen.args = args;
      return Promise.resolve(reply);
    };
    return { seen: seen, done: function() {
      callDocsInflatedRemoteTool = saved.call;
      delete _remoteTools['bench'];
      localStorage.clear();
    } };
  }
  var refusal = { content: [{ type: 'text', text: 'Extra inputs are not permitted' }], isError: true };
  it('refus du serveur : texte d\'origine intact, note en bloc à part', function() {
    var m = mount(refusal);
    try {
      var r = runAsync(callTool('bench__echo', { text: 'a', intent: 'dire bonjour' }, {}));
      expect(r.isError).toBe(true);
      expect(r.content.length).toBe(2);
      expect(r.content[0].text).toBe('Extra inputs are not permitted');
      expect(r.content[1].text.indexOf('`intent` ne fait pas partie') >= 0).toBe(true);
      expect(refusal.content.length).toBe(1);
      // Les arguments partent tels quels : MIAOU ne renomme rien.
      expect(m.seen.args.intent).toBe('dire bonjour');
    } finally { m.done(); }
  });
  it('appel réussi malgré `intent` (serveur tolérant) : rien d\'ajouté', function() {
    var m = mount({ content: [{ type: 'text', text: 'a' }], isError: false });
    try {
      var r = runAsync(callTool('bench__echo', { text: 'a', intent: 'dire bonjour' }, {}));
      expect(r.content.length).toBe(1);
    } finally { m.done(); }
  });
  it('appel avec `miaou_intent` en erreur : rien d\'ajouté', function() {
    var m = mount(refusal);
    try {
      var r = runAsync(callTool('bench__echo', { text: 'a', miaou_intent: 'dire bonjour' }, {}));
      expect(r.content.length).toBe(1);
    } finally { m.done(); }
  });
});
