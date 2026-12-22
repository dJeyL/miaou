// Lot BC — branches de conversation : ranger la suite d'un fil, y revenir.
// Un fil est représenté ici par une chaîne de lettres, un message par lettre.

function brTail(s) { return s.split('').map(function(c) { return { role: 'user', content: c }; }); }
function brText(msgs) { return msgs.map(function(m) { return m.content; }).join(''); }

// Joue une suite de gestes sur { rec, thread } comme le font stowThreadTail et
// switchThreadBranch : `cut` coupe à `at` puis ajoute `add`, `go` change de version.
function brCut(st, at, add) {
  return { rec: branchStow(st.rec, 'c', at, st.thread.slice(at), 1), thread: st.thread.slice(0, at).concat(brTail(add)) };
}
function brGo(st, at, to) {
  var r = branchSwitch(st.rec, at, to, st.thread.slice(at), 2);
  return r && { rec: r.rec, thread: st.thread.slice(0, at).concat(r.messages) };
}
// Toutes les suites atteignables, triées : l'invariant est qu'aucun geste n'en perd.
function brAll(st) {
  var out = [brText(st.thread)];
  (function walk(prefix, forks) {
    forks.forEach(function(f) {
      f.alts.forEach(function(a) {
        if (!a) return;
        var full = prefix.slice(0, f.at) + brText(a.messages);
        out.push(full);
        walk(full, a.forks);
      });
    });
  })(brText(st.thread), branchForks(st.rec));
  return out.sort();
}

describe('branchStow — ranger la suite d\'un fil', function() {
  it('première coupe : deux versions, la nouvelle active', function() {
    var st = brCut({ rec: null, thread: brTail('abcd') }, 2, 'XY');
    expect(st.rec.forks.length).toBe(1);
    expect(branchPosition(st.rec.forks[0])).toEqual({ n: 2, count: 2, prev: 0, next: -1 });
    expect(brAll(st)).toEqual(['abXY', 'abcd']);
  });
  it('troisième version au même endroit', function() {
    var st = brCut(brCut({ rec: null, thread: brTail('abcd') }, 2, 'X'), 2, 'Y');
    expect(st.rec.forks[0].alts.length).toBe(3);
    expect(brAll(st)).toEqual(['abX', 'abY', 'abcd']);
  });
  it('une suite vide n\'est pas une version', function() {
    expect(branchStow(null, 'c', 2, [], 1).forks.length).toBe(0);
    var st = brCut({ rec: null, thread: brTail('ab') }, 1, '');
    st = brCut(st, 1, 'Z');
    expect(st.rec.forks[0].alts.length).toBe(2);
    expect(brAll(st)).toEqual(['aZ', 'ab']);
  });
  it('n\'altère pas le record reçu', function() {
    var st = brCut({ rec: null, thread: brTail('abcd') }, 2, 'X');
    var before = JSON.stringify(st.rec);
    branchStow(st.rec, 'c', 2, brTail('X'), 9);
    branchSwitch(st.rec, 2, 0, brTail('X'), 9);
    expect(JSON.stringify(st.rec)).toBe(before);
  });
});

describe('branchSwitch — revenir à une version', function() {
  it('aller-retour, plusieurs cycles : même fil, même record', function() {
    var st = brCut({ rec: null, thread: brTail('abcd') }, 2, 'XY');
    for (var i = 0; i < 3; i++) {
      st = brGo(st, 2, 0);
      expect(brText(st.thread)).toBe('abcd');
      expect(branchPosition(st.rec.forks[0]).n).toBe(1);
      st = brGo(st, 2, 1);
      expect(brText(st.thread)).toBe('abXY');
      expect(branchPosition(st.rec.forks[0]).n).toBe(2);
    }
  });
  it('une bifurcation profonde part et revient avec sa branche', function() {
    var st = brCut({ rec: null, thread: brTail('abcd') }, 3, 'E');   // abcE | abcd
    st = brCut(st, 1, 'Z');                                         // aZ
    expect(st.rec.forks.map(function(f) { return f.at; })).toEqual([1]);
    st = brGo(st, 1, 0);
    expect(brText(st.thread)).toBe('abcE');
    expect(st.rec.forks.map(function(f) { return f.at; })).toEqual([1, 3]);
    expect(brText(brGo(st, 3, 0).thread)).toBe('abcd');
  });
  it('version active vide : elle disparaît quand on la quitte', function() {
    var st = brGo(brCut({ rec: null, thread: brTail('abcd') }, 2, ''), 2, 0);
    expect(brText(st.thread)).toBe('abcd');
    expect(st.rec.forks.length).toBe(0);
  });
  it('version active vide au milieu : les indices suivent', function() {
    var st = brCut(brCut({ rec: null, thread: brTail('abc') }, 2, 'X'), 2, '');   // c, X, (vide)
    st = brGo(st, 2, 1);
    expect(brText(st.thread)).toBe('abX');
    expect(branchPosition(st.rec.forks[0])).toEqual({ n: 2, count: 2, prev: 0, next: -1 });
  });
  it('version absente ou déjà active : null', function() {
    var st = brCut({ rec: null, thread: brTail('abcd') }, 2, 'X');
    expect(branchSwitch(st.rec, 2, 1, [], 1)).toBe(null);
    expect(branchSwitch(st.rec, 2, 5, [], 1)).toBe(null);
    expect(branchSwitch(st.rec, 1, 0, [], 1)).toBe(null);
    expect(branchSwitch(null, 1, 0, [], 1)).toBe(null);
  });
  it('propriété : 400 gestes tirés au sort, aucune suite perdue', function() {
    var seed = 7, next = function(n) { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    var letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    var st = { rec: null, thread: brTail('abcdef') };
    for (var i = 0; i < 400; i++) {
      var had = brAll(st);
      var forks = branchForks(st.rec);
      if (forks.length && next(3)) {
        var f = forks[next(forks.length)], to = next(f.alts.length);
        if (to === f.active) continue;
        st = brGo(st, f.at, to);
        expect(brAll(st)).toEqual(had);
      } else {
        var at = 1 + next(st.thread.length - 1);
        st = brCut(st, at, letters[next(26)] + letters[next(26)] + letters[next(26)]);
        var now = brAll(st);
        had.forEach(function(s) { if (now.indexOf(s) < 0) throw new Error('suite perdue : ' + s); });
      }
      branchForks(st.rec).forEach(function(f) { if (f.alts[f.active] !== null) throw new Error('version active non nulle'); });
    }
  });
});

describe('extractImportedBranches — section facultative d\'une sauvegarde', function() {
  var st = brCut(brCut({ rec: null, thread: brTail('abcd') }, 3, 'E'), 1, 'Z');
  it('aller-retour JSON à l\'identique, bifurcations profondes comprises', function() {
    var p = JSON.parse(JSON.stringify(buildExportPayload({}, [], [], [], [], [], [st.rec])));
    expect(extractImportedBranches(p, ['c'])).toEqual([st.rec]);
  });
  it('sauvegarde antérieure, conversation absente ou forme illisible : écartées', function() {
    expect(extractImportedBranches({ idb: {} }, ['c'])).toEqual([]);
    expect(extractImportedBranches({ idb: { branches: [st.rec] } }, ['autre'])).toEqual([]);
    expect(extractImportedBranches({ idb: { branches: [{ id: 'c', forks: [{ at: 1, active: 4, alts: [null] }] }] } }, ['c'])).toEqual([]);
  });
});

describe('dropUndoneLocalRestores', function() {
  it('retire « défait », garde « refait » et le reste de l\'ack', function() {
    var t = [{ role: 'tool-ack', localWrite: { op: 'write' }, localRestore: { state: 'undone', at: 1 } },
      { role: 'tool-ack', localRestore: { state: 'redone', at: 2 } }, null];
    expect(dropUndoneLocalRestores(t)).toBe(1);
    expect(t[0].localRestore).toBe(undefined);
    expect(t[0].localWrite.op).toBe('write');
    expect(t[1].localRestore.state).toBe('redone');
  });
});
