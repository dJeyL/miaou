// Lot BD — aparté : reconnaissance de /btw, payload, sorties.

function asRoles(msgs) { return msgs.map(function(m) { return m.role[0]; }).join(''); }
function asDone(q, a) { return { q: q, a: a, status: 'done', ts: 1, answeredAt: 2, model: 'm', server: 's' }; }

describe('matchAsideCommand', function() {
  it('rend la question, ou une chaîne vide pour /btw seul', function() {
    expect(matchAsideCommand('/btw pourquoi ?')).toBe('pourquoi ?');
    expect(matchAsideCommand('  /btw\nsur\ndeux lignes ')).toBe('sur\ndeux lignes');
    expect(matchAsideCommand('/btw')).toBe('');
  });
  it('ne reconnaît ni un autre mot, ni une commande au milieu du texte', function() {
    ['/btwx', 'tiens /btw oui', 'btw', '', null].forEach(function(s) { expect(matchAsideCommand(s)).toBe(null); });
  });
});

describe('asideMessages — le fil finit toujours sur un assistant', function() {
  var u = { role: 'user', content: 'U' }, a = { role: 'assistant', content: 'A' }, t = { role: 'tool', content: 'T' };
  it('au repos : fil intact, question à la suite', function() {
    var out = asideMessages([u, a], '', [], 'Q', 'CTX ');
    expect(asRoles(out)).toBe('uau');
    expect(out[0]).toBe(u);
    expect(out[1]).toBe(a);
    expect(out[2].content).toBe('CTX ' + ASIDE_FRAME + 'Q');
  });
  it('en plein tour : texte partiel repris et marqué inachevé', function() {
    var out = asideMessages([u], 'début', [], 'Q', '');
    expect(asRoles(out)).toBe('uau');
    expect(out[1].content).toBe('début\n\n' + ASIDE_PARTIAL_MARK);
  });
  it('sans texte partiel, après un user ou un résultat d\'outil', function() {
    expect(asRoles(asideMessages([u], '', [], 'Q', ''))).toBe('uau');
    expect(asRoles(asideMessages([u, a, t], '', [], 'Q', ''))).toBe('uatau');
  });
  it('le contexte daté ne va que sur la première question, à l\'identique d\'une question à l\'autre', function() {
    var first = asideMessages([u, a], '', [], 'Q1', 'CTX ');
    var second = asideMessages([u, a], '', [asDone('Q1', 'R1')], 'Q2', 'CTX ');
    expect(asRoles(second)).toBe('uauau');
    expect(second[2].content).toBe(first[2].content);
    expect(second[4].content).toBe(ASIDE_FRAME + 'Q2');
  });
  it('une question restée sans réponse n\'est pas renvoyée', function() {
    var items = [{ q: 'X', a: '', status: 'error' }, asDone('Q1', 'R1'), { q: 'Y', a: ' ', status: 'stopped' }];
    expect(asRoles(asideMessages([u, a], '', items, 'Q2', ''))).toBe('uauau');
  });
  it('n\'altère pas le fil reçu', function() {
    var th = [u];
    asideMessages(th, 'p', [], 'Q', '');
    expect(th.length).toBe(1);
  });
});

describe('asideThreadEntries, asideSeededEntries', function() {
  it('échanges répondus seulement, provenance et troncature gardées', function() {
    var cut = asDone('Q2', 'R2'); cut.status = 'stopped'; cut.truncated = true;
    var out = asideThreadEntries([asDone('Q1', 'R1'), { q: 'X', a: '', status: 'error' }, cut]);
    expect(out.map(function(m) { return m.content; })).toEqual(['Q1', 'R1', 'Q2', 'R2']);
    expect(out[1].model).toBe('m');
    expect(out[1].server).toBe('s');
    expect(!!out[1].truncated).toBe(false);
    expect(out[3].truncated).toBe(true);
  });
  it('nouvelle conversation : renvoi pour le modèle, question seule dans la bulle', function() {
    var out = asideSeededEntries(asideThreadEntries([asDone('Q1', 'R1')]), 'c42');
    expect(out[0].displayText).toBe('Q1');
    expect(out[0].content.indexOf('[conv_ref:c42]') > 0).toBe(true);
    expect(out[0].content.slice(-2)).toBe('Q1');
    expect(out[1].content).toBe('R1');
  });
  it('le renvoi nomme un outil qui existe', function() {
    var c = asideSeededEntries(asideThreadEntries([asDone('Q1', 'R1')]), 'c42')[0].content;
    expect(c.indexOf('miaou__conv__get') > 0).toBe(true);
    expect(toolDefinitions().some(function(t) { return t.function.name === 'miaou__conv__get'; })).toBe(true);
  });
});
