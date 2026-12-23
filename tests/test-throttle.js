// tests/test-throttle.js
// Limite de débit (throttle.js, lot BH) : purs, porte, et le vrai
// silentCompletion / streamCompletion devant un fetch qui refuse. La ligne à
// l'écran se vérifie en navigateur.

describe('parseRetryAfter / throttleWaitMs', function() {
  var now = Date.parse('Wed, 23 Dec 2026 12:14:49 GMT');
  it('secondes ou date HTTP', function() {
    expect(parseRetryAfter('60', now)).toBe(60000);
    expect(parseRetryAfter(' 1.5 ', now)).toBe(1500);
    expect(parseRetryAfter('Wed, 23 Dec 2026 12:15:50 GMT', now)).toBe(61000);
    expect(parseRetryAfter('Wed, 23 Dec 2026 12:00:00 GMT', now)).toBe(0);
  });
  it('illisible ou absent : null', function() {
    [null, undefined, '', '-5', 'bientôt', '12:15:50'].forEach(function(v) { expect(parseRetryAfter(v, now)).toBe(null); });
  });
  it('au-delà du plafond, pas de reprise seule', function() {
    expect(throttleWaitMs('120', now)).toBe(120000 + THROTTLE_MARGIN_MS);
    expect(throttleWaitMs('121', now)).toBe(null);
    expect(throttleWaitMs(null, now)).toBe(null);
  });
});

describe('throttleText', function() {
  it('le numéro de reprise n\'apparaît qu\'à la deuxième', function() {
    expect(throttleText(0, false)).toBe('Limite de débit atteinte, reprise');
    expect(throttleText(1, false)).toBe('Limite de débit atteinte, reprise');
    expect(throttleText(2, false)).toBe('Toujours limité, reprise 2\u00a0sur\u00a03');
    expect(throttleText(0, true)).toBe('Limite de débit atteinte, reprise imminente');
  });
});

// Horloge et minuteurs pilotés : `tick(ms)` avance et déclenche les échus.
function withThrottleClock(fn) {
  var realNow = Date.now, realSet = setTimeout, realClear = clearTimeout;
  var t = 1000000, seq = 0, timers = {};
  Date.now = function() { return t; };
  setTimeout = function(f, ms) { timers[++seq] = { f: f, at: t + (ms || 0) }; return seq; };
  clearTimeout = function(id) { delete timers[id]; };
  _throttleGates.clear();
  try {
    // `early` : avance accordée aux minuteurs (un navigateur en a parfois une).
    fn(function tick(ms, early) {
      t += ms;
      Object.keys(timers).forEach(function(id) { var x = timers[id]; if (x && x.at <= t + (early || 0)) { delete timers[id]; x.f(); } });
      __pump();
    });
  } finally {
    Date.now = realNow; setTimeout = realSet; clearTimeout = realClear;
    _throttleGates.clear();
  }
}
function enter(log, name, opts) {
  var w = { pass: null, info: null };
  throttleEnter('k', Object.assign({ onWait: function(i) { w.info = i; } }, opts)).then(
    function(p) { w.pass = p; log.push(name); }, function(e) { w.err = e; log.push(name + '!' + e.name); });
  __pump();
  return w;
}

describe('la porte', function() {
  it('un seul éclaireur à l\'échéance, tous les autres sur ses en-têtes', function() {
    withThrottleClock(function(tick) {
      var log = [];
      noteThrottled('k', 5000, new Error('r'), null);
      var a = enter(log, 'a'), b = enter(log, 'b'), c = enter(log, 'c');
      tick(4999); expect(log.join()).toBe('');
      tick(1); expect(log.join()).toBe('a');
      expect(b.info.imminent).toBe(true);
      a.pass.ok(); __pump();
      expect(log.join()).toBe('a,b,c');
      expect(throttleClosed('k')).toBe(false);
      a.pass.done(); c.pass.done();
      expect(throttleClosed('k')).toBe(false);
    });
  });
  it('conversation affichée d\'abord, appels silencieux en dernier', function() {
    var was = currentConvId;
    try {
      withThrottleClock(function(tick) {
        var log = [];
        currentConvId = 'autre';
        noteThrottled('k', 1000, new Error('r'), null);
        var s = enter(log, 'silencieux', { silent: true }), b = enter(log, 'fond', { convId: 'c1' }), e = enter(log, 'ecran', { convId: 'c2' });
        currentConvId = 'c2';   // changé pendant l'attente
        tick(1000); e.pass.done(); __pump(); b.pass.done(); __pump();
        expect(log.join()).toBe('ecran,fond,silencieux');
        s.pass.done();
        expect(throttleClosed('k')).toBe(false);
      });
    } finally { currentConvId = was; }
  });
  it('éclaireur refusé : la porte se referme pour tous', function() {
    withThrottleClock(function(tick) {
      var log = [];
      noteThrottled('k', 1000, new Error('r'), null);
      var a = enter(log, 'a'), b = enter(log, 'b');
      tick(1000);
      noteThrottled('k', 3000, new Error('r2'), a.pass); a.pass.done(); __pump();
      expect(log.join()).toBe('a');
      expect(b.info.imminent).toBe(false);
      tick(2999); expect(log.join()).toBe('a');
      tick(1); expect(log.join()).toBe('a,b');
    });
  });
  it('« Réessayer maintenant » passe avant l\'échéance ; rentré sans réponse utile, l\'échéance tient', function() {
    withThrottleClock(function(tick) {
      var log = [];
      noteThrottled('k', 5000, new Error('r'), null);
      var a = enter(log, 'a'), b = enter(log, 'b');
      b.info.retry(); __pump();
      expect(log.join()).toBe('b');
      b.pass.done(); __pump();   // panne réseau, par exemple
      expect(log.join()).toBe('b');
      expect(a.info.imminent).toBe(false);
      tick(5000); expect(log.join()).toBe('b,a');
    });
  });
  it('échéance pendant qu\'un éclaireur est en vol : personne d\'autre ne part', function() {
    withThrottleClock(function(tick) {
      var log = [];
      noteThrottled('k', 5000, new Error('r'), null);
      enter(log, 'a'); var b = enter(log, 'b');
      b.info.retry(); __pump();
      tick(6000); expect(log.join()).toBe('b');
      b.pass.done(); __pump(); expect(log.join()).toBe('b,a');
    });
  });
  it('minuteur en avance : réarmé, jamais perdu', function() {
    withThrottleClock(function(tick) {
      var log = [];
      noteThrottled('k', 5000, new Error('r'), null);
      enter(log, 'a');
      tick(4999, 1);
      expect(log.join()).toBe('');
      tick(1); expect(log.join()).toBe('a');
    });
  });
  it('interrompu : AbortError qui porte le refus, et la porte sert les autres', function() {
    withThrottleClock(function(tick) {
      var log = [], ls = [];
      var signal = { aborted: false, addEventListener: function(_, f) { ls.push(f); }, removeEventListener: function() {} };
      noteThrottled('k', 1000, new Error('HTTP 429'), null);
      var a = enter(log, 'a', { signal: signal }); enter(log, 'b');
      ls[0](); __pump();
      expect(a.err.refusal.message).toBe('HTTP 429');
      tick(1000);
      expect(log.join()).toBe('a!AbortError,b');
    });
  });
});

// Le vrai chemin réseau. `answers` : statuts servis dans l'ordre, le dernier répété.
// `hang` : les corps 2xx n'arrivent jamais, seuls les en-têtes.
function withThrottleFetch(answers, fn, hang) {
  var saved = { fetch: fetch, AC: globalThis.AbortController, TD: globalThis.TextDecoder };
  var calls = [];
  globalThis.AbortController = function() {
    var self = this, ls = [];
    this.signal = { aborted: false, addEventListener: function(_, f) { ls.push(f); }, removeEventListener: function(_, f) { ls = ls.filter(function(x) { return x !== f; }); } };
    this.abort = function() { self.signal.aborted = true; ls.slice().forEach(function(f) { f(); }); };
  };
  globalThis.TextDecoder = function() { this.decode = function(v) { return v || ''; }; };
  fetch = function(url, init) {
    calls.push(JSON.parse(init.body));
    var st = answers[Math.min(calls.length, answers.length) - 1];
    var chunks = ['data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'];
    return Promise.resolve({
      ok: st === 200, status: st, headers: { get: function(n) { return st === 429 && n === 'Retry-After' ? '10' : null; } },
      text: function() { return Promise.resolve('{"message":"trop vite"}'); },
      json: function() { if (hang) return new Promise(function() {}); return Promise.resolve({ choices: [{ message: { content: 'ok' } }] }); },
      body: { getReader: function() { return { read: function() { if (hang) return new Promise(function() {}); var c = chunks.shift(); return Promise.resolve(c ? { value: c, done: false } : { done: true }); }, releaseLock: function() {}, cancel: function() { return Promise.resolve(); } }; } },
    });
  };
  try { withThrottleClock(function(tick) { fn(tick, calls); }); }
  finally { fetch = saved.fetch; globalThis.AbortController = saved.AC; globalThis.TextDecoder = saved.TD; }
}
function track(p) { var r = {}; p.then(function(v) { r.value = v; }, function(e) { r.error = e; }); __pump(); return r; }
var MSGS = [{ role: 'user', content: 'x' }];

describe('streamCompletion devant un 429', function() {
  it('attend, montre, puis rejoue la même requête', function() {
    withThrottleFetch([429, 200], function(tick, calls) {
      var seen = [], waited = 0;
      var r = track(streamCompletion(MSGS, { model: 'm', onThrottle: function(i) { seen.push(i && i.tries); }, onThrottleWaited: function(ms) { waited += ms; } }));
      expect(calls.length).toBe(1);
      tick(10999); expect(calls.length).toBe(1);
      tick(1);
      expect(r.value.content).toBe('ok');
      expect(calls[0]).toEqual(calls[1]);
      expect(seen[0]).toBe(1);
      expect(seen[seen.length - 1]).toBe(null);
      expect(waited).toBe(11000);
      expect(r.value.timing.start).toBe(Date.now());
      expect(throttleClosed(temperatureRefusedKey(apiConfigOf(serverForCall()).url, 'm'))).toBe(false);
    });
  });
  it('s\'arrête après ses reprises, avec la cause probable', function() {
    withThrottleFetch([429], function(tick, calls) {
      var r = track(streamCompletion(MSGS, { model: 'm' }));
      for (var i = 0; i < 6; i++) tick(11000);
      expect(calls.length).toBe(1 + THROTTLE_MAX_TRIES);
      expect(r.error.status).toBe(429);
      expect(r.error.message).toContain('trop vite');
      expect(r.error.message).toContain('Compacter');
    });
  });
  it('Stop pendant l\'attente : refus affichable sans toast, ou arrêt ordinaire', function() {
    [true, false].forEach(function(asRefusal) {
      withThrottleFetch([429], function(tick, calls) {
        var gen = { convId: 'c' };
        var r = track(streamCompletion(MSGS, { model: 'm', gen: gen, dropAsRefusal: asRefusal }));
        gen.abort.abort(); __pump();
        if (asRefusal) {
          expect(r.error.dropped).toBe(true);
          expect(r.error.message).toContain('HTTP 429');
        } else expect(r.value.aborted).toBe(true);
        tick(20000);
        expect(calls.length).toBe(1);
        expect(gen.abort).toBe(null);
      });
    });
  });
});

describe('les autres suivent dès les en-têtes, sans attendre la fin de la réponse', function() {
  [['streamCompletion', function() { return streamCompletion(MSGS, { model: 'm' }); }],
   ['silentCompletion', function() { return silentCompletion(MSGS, { model: 'm', purpose: 'title' }); }]].forEach(function(c) {
    it(c[0], function() {
      withThrottleFetch([429, 200], function(tick, calls) {
        track(c[1]()); track(c[1]());
        expect(calls.length).toBe(1);   // le second attend sans rien envoyer
        tick(11000);
        expect(calls.length).toBe(3);
      }, true);
    });
  });
  it('échec sans rapport avec le débit : l\'éclaireur rend sa place', function() {
    withThrottleFetch([429, 500, 200], function(tick, calls) {
      var a = track(streamCompletion(MSGS, { model: 'm' })), b = track(streamCompletion(MSGS, { model: 'm' }));
      tick(11000);
      expect(a.error.status).toBe(500);
      expect(b.value.content).toBe('ok');
    });
  });
});

describe('silentCompletion devant un 429', function() {
  it('attend et rejoue', function() {
    withThrottleFetch([429, 200], function(tick, calls) {
      var r = track(silentCompletion(MSGS, { model: 'm', purpose: 'title' }));
      expect(r.value).toBe(undefined);
      tick(11000);
      expect(r.value).toBe('ok');
      expect(calls.length).toBe(2);
    });
  });
  it('éphémère : abandonné au refus, et sans rien envoyer tant que la porte est fermée', function() {
    withThrottleFetch([429, 200], function(tick, calls) {
      expect(track(silentCompletion(MSGS, { model: 'm', purpose: 'suggestion' })).error.status).toBe(429);
      expect(track(silentCompletion(MSGS, { model: 'm', purpose: 'step-label' })).error.status).toBe(429);
      expect(calls.length).toBe(1);
    });
  });
});
