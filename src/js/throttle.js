/* ── throttle.js ───────────────────────────────────────────────────────────
   Limite de débit d'un serveur API (lot BH) : sur un 429 qui dit quand revenir
   (`Retry-After`), MIAOU attend, le montre, puis rejoue la requête seul. Le
   refus arrive avant le premier token : rien n'est perdu ni dupliqué.

   1. Purs (QuickJS-testables) : lecture de Retry-After, texte de l'attente.
   2. La porte : une par (serveur, modèle), fermée par un 429. Tout appel qui
      vise cette paire attend devant. À l'échéance, UN éclaireur passe ; les
      autres suivent dès que ses en-têtes 2xx arrivent. Tous ensemble, ils
      referaient tomber la limite.
   3. L'affichage : une ligne dans la bulle vive, à la place du patienteur.

   Appelée par `streamCompletion` et `silentCompletion` (api.js), seuls à parler
   à /chat/completions. Cf. docs/throttling.md.
   ────────────────────────────────────────────────────────────────────────── */

// Au-delà, l'attente n'est plus un ralentissement mais un quota épuisé (heure,
// journée) : le refus s'affiche, comme sans Retry-After.
const THROTTLE_MAX_WAIT_MS = 120000;
// Reprises d'affilée d'un même appel. Une requête plus grosse que la limite à
// elle seule ne passera jamais : il faut une fin.
const THROTTLE_MAX_TRIES = 3;
// Retry-After est arrondi à la seconde : une de plus, pour ne pas revenir juste
// avant l'ouverture.
const THROTTLE_MARGIN_MS = 1000;
// Appels dont le résultat ne vaut que tout de suite : jamais mis en attente.
const THROTTLE_EPHEMERAL = ['step-label', 'suggestion'];

// ── Purs ────────────────────────────────────────────────────────────────────

// Valeur de Retry-After → millisecondes, ou null si illisible. Secondes ou date
// HTTP (RFC 9110). Une date passée vaut 0.
function parseRetryAfter(value, now) {
  const s = String(value == null ? '' : value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.ceil(Number(s) * 1000);
  // Une date HTTP commence par le jour : Date.parse accepterait sinon « -5 ».
  if (!/^[A-Za-z]{3}/.test(s)) return null;
  const at = Date.parse(s);
  return isNaN(at) ? null : Math.max(0, at - now);
}

// Attente avant de rejouer, marge comprise, ou null : pas de reprise seule.
function throttleWaitMs(retryAfter, now) {
  const ms = parseRetryAfter(retryAfter, now);
  return ms == null || ms > THROTTLE_MAX_WAIT_MS ? null : ms + THROTTLE_MARGIN_MS;
}

// Début de la ligne, avant « dans m:ss ». `tries` : refus déjà essuyés par CET
// appel (0 s'il attend derrière celui d'un autre).
function throttleText(tries, imminent) {
  const head = tries >= 2
    ? 'Toujours limité, reprise ' + tries + '\u00a0sur\u00a0' + THROTTLE_MAX_TRIES
    : 'Limite de débit atteinte, reprise';
  return imminent ? head + ' imminente' : head;
}

// Suite du message d'un appel refusé après toutes ses reprises.
function throttleExhaustedText() {
  return ' ' + THROTTLE_MAX_TRIES + '\u00a0reprises ont échoué\u00a0: cette requête dépasse peut-être ' +
    'à elle seule la limite. Compacter la conversation peut aider.';
}

// Rang d'un appel devant la porte : la conversation affichée, puis les autres
// réponses, puis les appels silencieux. Lu à l'ouverture, pas à l'arrivée :
// l'utilisateur a pu changer de conversation entre-temps.
function throttleRank(waiter) {
  if (waiter.silent) return 0;
  return waiter.convId && waiter.convId === currentConvId ? 2 : 1;
}

// Prochain éclaireur : meilleur rang, puis le premier arrivé.
function pickThrottleScout(waiters) {
  let best = null;
  for (const w of waiters) if (!best || throttleRank(w) > throttleRank(best)) best = w;
  return best;
}

// ── La porte ────────────────────────────────────────────────────────────────

// clé (`temperatureRefusedKey`) → { until, timer, scout, waiters, refusal }.
// `scout` : le laissez-passer de l'appel parti en éclaireur, ou null.
const _throttleGates = new Map();

function throttleClosed(key) { return _throttleGates.has(key); }

// Un 429 daté : ferme la porte, ou la maintient fermée. `pass` : laissez-passer
// de l'appel refusé, s'il en avait un.
function noteThrottled(key, waitMs, refusal, pass) {
  let gate = _throttleGates.get(key);
  if (!gate) {
    gate = { until: 0, timer: null, scout: null, waiters: [], refusal: null };
    _throttleGates.set(key, gate);
  }
  gate.refusal = refusal;
  if (gate.scout === pass) gate.scout = null;
  gate.until = Math.max(gate.until, Date.now() + waitMs);
  armThrottleGate(key, gate);
  notifyThrottleWaiters(gate);
}

function armThrottleGate(key, gate) {
  clearTimeout(gate.timer);
  gate.timer = setTimeout(function () { sendThrottleScout(key); }, Math.max(0, gate.until - Date.now()));
}

// Échéance passée, ou éclaireur revenu sans réponse utile : au suivant. Plus
// personne n'attend : la porte disparaît, le prochain appel part normalement.
function sendThrottleScout(key) {
  const gate = _throttleGates.get(key);
  if (!gate || gate.scout) return;
  // Trop tôt : éclaireur rentré avant l'échéance, ou minuteur en avance d'une
  // milliseconde. Réarmer, sinon plus rien n'ouvrirait la porte.
  if (Date.now() < gate.until) { armThrottleGate(key, gate); return; }
  const next = pickThrottleScout(gate.waiters);
  if (!next) { clearTimeout(gate.timer); _throttleGates.delete(key); return; }
  gate.scout = next.pass;
  releaseThrottleWaiter(gate, next);
  notifyThrottleWaiters(gate);
}

function releaseThrottleWaiter(gate, waiter) {
  const i = gate.waiters.indexOf(waiter);
  if (i < 0) return;
  gate.waiters.splice(i, 1);
  waiter.unlisten();
  waiter.resolve(waiter.pass);
}

function notifyThrottleWaiters(gate) {
  gate.waiters.forEach(function (w) { if (w.onWait) w.onWait(throttleInfo(gate, w)); });
}

// Ce que l'affichage reçoit. `retry` part sans attendre l'échéance : celle-ci
// est souvent un majorant (durée de la fenêtre, pas ce qu'il en reste).
function throttleInfo(gate, waiter) {
  return {
    until: gate.until, tries: waiter.tries, imminent: !!gate.scout,
    retry: function () {
      if (!gate.scout) gate.scout = waiter.pass;
      releaseThrottleWaiter(gate, waiter);
      notifyThrottleWaiters(gate);
    },
  };
}

// Attend devant la porte et rend un laissez-passer. Rejette en AbortError si
// `signal` s'interrompt ; `err.refusal` porte alors le dernier refus du serveur.
//   ok()   : en-têtes 2xx reçus, la porte s'ouvre pour tous ;
//   done() : appel fini, quelle qu'en soit l'issue. À TOUJOURS appeler
//            (finally) : un éclaireur qui ne revient pas laisserait la porte
//            fermée. Sans effet après ok() ou après un nouveau 429.
function throttleEnter(key, opts) {
  const o = opts || {};
  const gate = _throttleGates.get(key);
  const pass = {
    ok: function () {
      const g = _throttleGates.get(key);
      if (!g) return;
      _throttleGates.delete(key);
      clearTimeout(g.timer);
      g.waiters.slice().forEach(function (w) { releaseThrottleWaiter(g, w); });
    },
    done: function () {
      const g = _throttleGates.get(key);
      if (!g || g.scout !== pass) return;
      g.scout = null;
      notifyThrottleWaiters(g);
      sendThrottleScout(key);
    },
  };
  if (!gate) return Promise.resolve(pass);
  return new Promise(function (resolve, reject) {
    const waiter = {
      pass: pass, resolve: resolve, tries: o.tries || 0, silent: !!o.silent,
      convId: o.convId || '', onWait: o.onWait, unlisten: function () {},
    };
    const abort = function () {
      const i = gate.waiters.indexOf(waiter);
      if (i < 0) return;
      gate.waiters.splice(i, 1);
      waiter.unlisten();
      const err = new Error('aborted');
      err.name = 'AbortError';
      err.refusal = gate.refusal;
      reject(err);
    };
    if (o.signal) {
      o.signal.addEventListener('abort', abort);
      waiter.unlisten = function () { o.signal.removeEventListener('abort', abort); };
    }
    gate.waiters.push(waiter);
    if (o.signal && o.signal.aborted) { abort(); return; }
    if (waiter.onWait) waiter.onWait(throttleInfo(gate, waiter));
  });
}

// ── Affichage ───────────────────────────────────────────────────────────────

// Hook `onThrottle` d'une génération : info pendant l'attente, null à la fin.
// `gen.throttle` est la donnée, relue par `attachGenerationToScreen` quand on
// revient sur la conversation ; la peinture suit `genOwnsScreen` (piège 28).
function throttleHookFor(gen) {
  let before = null;
  return function (info) {
    if (info) {
      if (!gen.throttle) before = gen.phase;
      gen.throttle = info;
      setGenPhase(gen, 'throttled');
    } else {
      if (!gen.throttle) return;
      gen.throttle = null;
      // Stop pendant l'attente : la fin de génération solde l'écran.
      setGenPhase(gen, before || 'waiting');
    }
    paintGenThrottle(gen);
  };
}

function paintGenThrottle(gen) {
  if (!genOwnsScreen(gen) || !gen.wrap) return;
  const body = gen.wrap.querySelector('.body');
  if (!body) return;
  if (gen.throttle) {
    const follow = shouldFollowStream(gen.convId);
    if (!body.querySelector('.throttle')) clearWaiterFor(body);
    renderThrottleRow(body, gen.throttle, function () { abortStream(gen.convId); });
    if (follow) scrollBottomCapped(gen.convId);
  } else if (body.querySelector('.throttle')) startWaiter(body);
}

// La ligne, créée ou mise à jour EN PLACE dans `host` : la reconstruire à
// chaque changement ferait perdre le focus d'un de ses boutons.
function renderThrottleRow(host, info, onDrop) {
  let row = host.querySelector('.throttle');
  if (!row) {
    row = document.createElement('div');
    row.className = 'throttle';
    row.innerHTML = '<span class="throttle-state"><span class="throttle-dot"></span>' +
      '<span><span class="throttle-text" role="status"></span><span class="throttle-in" aria-hidden="true"> dans ' +
      '<span class="throttle-count"></span></span></span></span>' +
      '<span class="throttle-btns"><button type="button" class="drawer-btn" data-act="retry">Réessayer maintenant</button>' +
      '<button type="button" class="drawer-btn" data-act="drop">Abandonner</button></span>';
    host.appendChild(row);
  }
  const text = row.querySelector('.throttle-text');
  const label = throttleText(info.tries, info.imminent);
  if (text.textContent !== label) text.textContent = label;   // réécrit, il serait relu par les lecteurs d'écran
  row.querySelector('.throttle-in').hidden = info.imminent;
  row.querySelector('.throttle-count').dataset.until = String(info.until);
  row.querySelector('[data-act="retry"]').onclick = info.retry;
  row.querySelector('[data-act="drop"]').onclick = onDrop;
  tickThrottleRows();
}

// Un seul minuteur pour toutes les lignes à l'écran ; il s'arrête avec la
// dernière. Affichage seulement : l'échéance est le minuteur de la porte.
let _throttleTicker = null;
function tickThrottleRows() {
  const counts = document.querySelectorAll('.throttle-count');
  counts.forEach(function (el) { el.textContent = formatStallCountdown(Number(el.dataset.until) - Date.now()); });
  if (counts.length && !_throttleTicker) _throttleTicker = setInterval(tickThrottleRows, 1000);
  if (!counts.length && _throttleTicker) { clearInterval(_throttleTicker); _throttleTicker = null; }
}
