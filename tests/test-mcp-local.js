// tests/test-mcp-local.js
// Mode de la conversation pour les serveurs `local` (mcp-local.js) : fonctions
// pures, et résolution de l'état qui part au serveur (`localStateFor`,
// `localCallMetaFor`, `localServesTool`, relecture M2-5). La pilule, le menu,
// la modale et le `_meta` reçu par un vrai serveur se vérifient contre un vrai
// proxy (verify-mcp-local-mode.mjs).

function statusOf(servers) { return normalizeLocalStatus({ servers: servers }); }
function root(path, maxMode, git) { return { path: path, ceiling: maxMode, max_mode: maxMode, git: git === undefined ? null : git }; }
function entry(upstream, srv) { return { server: 'proxy', upstream: upstream, status: srv }; }

describe('normalizeLocalMode / localModeRank', function() {
  it('les cinq modes, du plus restrictif au plus permissif', function() {
    expect(LOCAL_MODES.map(function(m) { return m.id; })).toEqual(['read-only', 'ask', 'accept-edits', 'sandboxed', 'unrestricted']);
    expect(localModeRank('read-only') < localModeRank('unrestricted')).toBe(true);
  });
  it('valeur inconnue ou absente : « Demander », jamais plus permissif', function() {
    expect(normalizeLocalMode(undefined)).toBe('ask');
    expect(normalizeLocalMode('yolo')).toBe('ask');
    expect(normalizeLocalMode(3)).toBe('ask');
    expect(normalizeLocalMode('sandboxed')).toBe('sandboxed');
  });
});

describe('normalizeLocalGrants', function() {
  it('opérations git locales seulement, sans doublon, ordre gardé', function() {
    expect(normalizeLocalGrants(['git_commit', 'git_push', 'git_add', 'git_commit', 'git_clone', 7, null]))
      .toEqual(['git_commit', 'git_add']);
  });
  it('autre chose qu\'un tableau : aucun accord', function() {
    expect(normalizeLocalGrants('git_add')).toEqual([]);
    expect(normalizeLocalGrants(undefined)).toEqual([]);
  });
});

describe('localStateOfConv / localStateIsDefault', function() {
  it('conversation qui n\'a rien enregistré : Demander, sans accord', function() {
    expect(localStateOfConv({ id: 'c1' })).toEqual({ mode: 'ask', grants: [], network: false });
    expect(localStateOfConv(null)).toEqual({ mode: 'ask', grants: [], network: false });
    expect(localStateIsDefault(localStateOfConv({}))).toBe(true);
  });
  it('champs enregistrés relus et normalisés', function() {
    var s = localStateOfConv({ localMode: 'accept-edits', localGrants: ['git_add', 'git_push'] });
    expect(s).toEqual({ mode: 'accept-edits', grants: ['git_add'], network: false });
    expect(localStateIsDefault(s)).toBe(false);
    expect(localStateIsDefault({ mode: 'ask', grants: ['git_add'] })).toBe(false);
  });
  it('réseau ouvert : relu (vrai strict), et l\'état n\'est plus celui par défaut', function() {
    expect(localStateOfConv({ localNetwork: true }).network).toBe(true);
    expect(localStateOfConv({ localNetwork: 'yes' }).network).toBe(false);
    expect(localStateIsDefault({ mode: 'ask', grants: [], network: true })).toBe(false);
  });
});

describe('accords de commande', function() {
  var g = function(command, cwd, network) {
    var o = { tool: 'bash', command: command, cwd: cwd };
    if (network) o.network = network;
    return o;
  };
  it('commande et dossier exigés ; réseau gardé seulement s\'il vaut open', function() {
    expect(normalizeLocalGrants([g('make test', '/p'), g('', '/p'), g('ls', ''), { tool: 'bash' },
      g('npm i', '/p', 'closed'), { tool: 'git_push' }]))
      .toEqual([g('make test', '/p'), g('npm i', '/p')]);
  });
  it('même commande au même dossier : un seul accord, réseau ouvert s\'il l\'était dans l\'un', function() {
    expect(normalizeLocalGrants([g('make', '/p'), 'git_add', g('make', '/p', 'open'), g('make', '/q')]))
      .toEqual([g('make', '/p', 'open'), 'git_add', g('make', '/q')]);
  });
  it('mêmes caractères, ordre différent du dossier et de la commande : deux accords', function() {
    expect(normalizeLocalGrants([g('a', 'b'), g('b', 'a')]).length).toBe(2);
  });
  it('accord tiré de la carte : commande, dossier, réseau de la carte', function() {
    expect(localGrantFor('local__bash', { operation: 'bash', command: 'npm test', cwd: '/p', sandbox: { kind: 'seatbelt', network: 'open' } }))
      .toEqual(g('npm test', '/p', 'open'));
    expect(localGrantFor('local__bash', { operation: 'bash', command: 'npm test', cwd: '/p', sandbox: { network: 'closed' } }))
      .toEqual(g('npm test', '/p'));
    expect(localGrantFor('local__bash', null)).toBe(null);
    expect(localGrantFor('local__git_commit', null)).toBe('git_commit');
    expect(localGrantFor('local__git_push', null)).toBe(null);
  });
  it('libellé : commande coupée au-delà de LOCAL_GRANT_COMMAND_MAX, dossier entier', function() {
    var long = 'x'.repeat(LOCAL_GRANT_COMMAND_MAX + 10);
    var label = localGrantLabel(g(long, '/p'));
    expect(label.indexOf('Commande ') === 0).toBe(true);
    expect(label.indexOf('…') > 0).toBe(true);
    expect(label.indexOf(long) < 0).toBe(true);
    expect(label.slice(-7)).toBe('dans /p');
    expect(localGrantLabel(g('ls', '/p')).indexOf('ls') > 0).toBe(true);
  });
  it('clé de retrait distincte de celle d\'un accord git', function() {
    expect(localGrantKey('git_add')).toBe('git_add');
    expect(localGrantKey(g('ls', '/p')) === localGrantKey(g('ls', '/p', 'open'))).toBe(true);
    expect(localGrantKey(g('ls', '/p')) === localGrantKey(g('ls', '/q'))).toBe(false);
  });
  it('relecture M2-3 : un saut de ligne ne fait pas se confondre deux accords', function() {
    var a = g('y', '/p\nX'), b = g('X\ny', '/p', 'open');
    expect(localGrantKey(a) === localGrantKey(b)).toBe(false);
    var out = normalizeLocalGrants([a, b]);
    expect(out.length).toBe(2);
    expect(out[0].network === 'open').toBe(false);
  });
});

describe('accords par préfixe (E13)', function() {
  var card = { operation: 'bash', command: 'uv run pytest -x', cwd: '/p', sandbox: { network: 'closed' },
    words: ['uv', 'run', 'pytest', '-x'], min_prefix: 3 };
  it('forme : mots non vides et dossier ; jamais commande ET préfixe', function() {
    expect(normalizeLocalGrants([
      { tool: 'bash', prefix: ['uv', 'run', 'pytest'], cwd: '/p' },
      { tool: 'bash', prefix: [], cwd: '/p' },
      { tool: 'bash', prefix: ['uv', ''], cwd: '/p' },
      { tool: 'bash', prefix: 'uv run', cwd: '/p' },
      { tool: 'bash', prefix: ['ls'], command: 'ls', cwd: '/p' },
      { tool: 'bash', prefix: ['make', 'test'], cwd: '/p', network: 'open' },
    ])).toEqual([{ tool: 'bash', prefix: ['uv', 'run', 'pytest'], cwd: '/p' },
      { tool: 'bash', prefix: ['make', 'test'], cwd: '/p', network: 'open' }]);
  });
  it('clé : un préfixe n\'est pas la commande de mêmes mots ; mots, pas caractères', function() {
    var p = { tool: 'bash', prefix: ['make', 'test'], cwd: '/p' };
    expect(localGrantKey(p) === localGrantKey({ tool: 'bash', command: 'make test', cwd: '/p' })).toBe(false);
    expect(localGrantKey(p) === localGrantKey({ tool: 'bash', prefix: ['make test'], cwd: '/p' })).toBe(false);
    expect(localGrantKey(p) === localGrantKey(Object.assign({ network: 'open' }, p))).toBe(true);
    // Préfixe d'un seul mot qui contient un blanc : ni la commande de même texte.
    expect(localGrantKey({ tool: 'bash', prefix: ['make test'], cwd: '/p' }) === localGrantKey({ tool: 'bash', command: 'make test', cwd: '/p' })).toBe(false);
  });
  it('coupe offerte : publiée par le serveur, au moins un mot avant le dernier', function() {
    expect(localCardPrefix(card)).toEqual({ words: ['uv', 'run', 'pytest', '-x'], min: 3 });
    expect(localCardPrefix(Object.assign({}, card, { min_prefix: 4 }))).toBe(null);
    expect(localCardPrefix(Object.assign({}, card, { min_prefix: 0 }))).toBe(null);
    expect(localCardPrefix(Object.assign({}, card, { min_prefix: '2' }))).toBe(null);
    expect(localCardPrefix({ command: 'npm test; curl x', cwd: '/p' })).toBe(null);
  });
  it('accord tiré de la carte : préfixe dans la plage, exact sinon, réseau de la carte', function() {
    expect(localGrantFor('local__bash', card, 3)).toEqual({ tool: 'bash', prefix: ['uv', 'run', 'pytest'], cwd: '/p' });
    var exact = { tool: 'bash', command: 'uv run pytest -x', cwd: '/p' };
    expect(localGrantFor('local__bash', card, 2)).toEqual(exact);   // lanceur seul : jamais
    expect(localGrantFor('local__bash', card, 4)).toEqual(exact);   // le dernier mot = l'exact
    expect(localGrantFor('local__bash', card, null)).toEqual(exact);
    expect(localGrantFor('local__bash', card)).toEqual(exact);
    var open = Object.assign({}, card, { sandbox: { network: 'open' } });
    expect(localGrantFor('local__bash', open, 3).network).toBe('open');
  });
  it('libellé : marqué « commençant par », mots cités tels que comparés, coupé à 60', function() {
    expect(localGrantLabel({ tool: 'bash', prefix: ['uv', 'run', 'pytest'], cwd: '/p' }))
      .toBe('Commandes commençant par ' + _localQuoted('uv run pytest') + ' dans /p');
    expect(localWordsText(['echo', 'a b', "l'x"])).toBe("echo 'a b' 'l'\\''x'");
    var long = { tool: 'bash', prefix: ['x'.repeat(LOCAL_GRANT_COMMAND_MAX + 5)], cwd: '/p' };
    expect(localGrantLabel(long).indexOf('…') > 0).toBe(true);
    expect(localGrantLabel(long, true).indexOf('x'.repeat(LOCAL_GRANT_COMMAND_MAX + 5)) > 0).toBe(true);
  });
});

describe('localUpstreamOf / localOperationOf', function() {
  it('préfixe d\'upstream et opération', function() {
    expect(localUpstreamOf('local__git_commit')).toBe('local');
    expect(localOperationOf('local__git_commit')).toBe('git_commit');
    expect(localUpstreamOf('write')).toBe('');
    expect(localOperationOf('write')).toBe('write');
  });
});

describe('localCallMeta', function() {
  it('forme du contrat : mode, conversation, accords en objets', function() {
    var m = localCallMeta({ mode: 'sandboxed', grants: ['git_commit'] }, 'cabc123');
    expect(m).toEqual({ 'miaou/local': { mode: 'sandboxed', grants: [{ tool: 'git_commit' }], conversation: 'cabc123' } });
  });
  it('état illisible : Demander, sans accord ; sans conversation, la clé manque', function() {
    var m = localCallMeta({ mode: 'nope', grants: ['git_push'] }, null);
    expect(m['miaou/local']).toEqual({ mode: 'ask', grants: [] });
  });
  it('accord de commande recopié tel quel ; réseau ouvert posé par l\'interrupteur', function() {
    var m = localCallMeta({ mode: 'ask', grants: ['git_add', { tool: 'bash', command: 'make', cwd: '/p', network: 'open' }], network: true }, 'c1');
    expect(m['miaou/local']).toEqual({ mode: 'ask',
      grants: [{ tool: 'git_add' }, { tool: 'bash', command: 'make', cwd: '/p', network: 'open' }], conversation: 'c1', network: 'open' });
    expect(localCallMeta({ mode: 'ask', grants: [], network: false }, 'c1')['miaou/local'].network).toBe(undefined);
  });
});

describe('normalizeLocalStatus', function() {
  it('racines, modes appliqués, dangerous_modes', function() {
    var st = statusOf({ local: { roots: [root('/a', 'unrestricted', { branch: 'main', dirty: true, ahead: 2, behind: null })],
      families: { fs: true, git: true, shell: false }, dangerous_modes: true,
      modes: ['read-only', 'ask', 'accept-edits', 'sandboxed', 'unrestricted'] } });
    var s = st.servers.local;
    expect(s.dangerousModes).toBe(true);
    expect(s.modes.length).toBe(5);
    expect(s.roots[0]).toEqual({ path: '/a', ceiling: 'unrestricted', maxMode: 'unrestricted',
      git: { branch: 'main', dirty: true, ahead: 2, behind: null } });
  });
  it('plafond inconnu lu en lecture seule ; racine sans chemin retirée', function() {
    var st = statusOf({ local: { roots: [{ path: '/a', ceiling: 'x', max_mode: 'x' }, { ceiling: 'ask' }] } });
    expect(st.servers.local.roots.length).toBe(1);
    expect(st.servers.local.roots[0].maxMode).toBe('read-only');
    expect(st.servers.local.dangerousModes).toBe(false);
  });
  it('forme inattendue : null ; nom d\'upstream à double tiret bas écarté', function() {
    expect(normalizeLocalStatus(null)).toBe(null);
    expect(normalizeLocalStatus({ servers: [] })).toBe(null);
    expect(Object.keys(statusOf({ 'a__b': { roots: [] }, ok: { roots: [] } }).servers)).toEqual(['ok']);
  });
  it('famille shell et bac à sable ; absents (proxy d\'avant les commandes) : indisponible', function() {
    var st = statusOf({ local: { roots: [], families: { shell: true },
      sandbox: { available: true, kind: 'seatbelt', reports_denials: true, reason: null, unrestricted_wide: true } } });
    expect(st.servers.local.shell).toBe(true);
    expect(st.servers.local.sandbox).toEqual({ available: true, kind: 'seatbelt', reportsDenials: true, reason: null, unrestrictedWide: true,
      fallback: null, labeled: [] });
    var old = statusOf({ local: { roots: [] } }).servers.local;
    expect(old.shell).toBe(false);
    expect(old.sandbox.available).toBe(false);
  });
});

describe('commandes sans bac à sable (AY-4, Windows)', function() {
  var winSrv = function(dangerous) {
    return statusOf({ w: { roots: [root('C:/p', 'unrestricted')], dangerous_modes: dangerous, families: { shell: true },
      sandbox: { available: false, kind: null, reports_denials: false, fallback: 'integrity-levels',
        reason: 'Windows', labeled: ['C:/p', '', 3], unrestricted_wide: false } } }).servers.w;
  };
  var macSrv = statusOf({ local: { roots: [root('/a', 'unrestricted')], dangerous_modes: true, families: { shell: true },
    sandbox: { available: true, kind: 'seatbelt', reports_denials: true, unrestricted_wide: true } } }).servers.local;
  it('statut : fallback et racines étiquetées lus ; fallback ignoré quand le bac à sable est là', function() {
    var sb = winSrv(true).sandbox;
    expect(sb.fallback).toBe('integrity-levels');
    expect(sb.labeled).toEqual(['C:/p']);
    expect(localSandboxMissing(sb)).toBe(true);
    var odd = statusOf({ l: { roots: [], sandbox: { available: true, kind: 'landlock', fallback: 'x' } } }).servers.l.sandbox;
    expect(odd.fallback).toBe(null);
    expect(localSandboxMissing(odd)).toBe(false);
    expect(localSandboxMissing(macSrv.sandbox)).toBe(false);
    expect(localSandboxMissing(null)).toBe(false);
  });
  it('réseau : toujours ouvert, interrupteur figé dans tout mode, même sous dangerous_modes à faux', function() {
    ['read-only', 'ask', 'accept-edits', 'sandboxed', 'unrestricted'].forEach(function(m) {
      var e = [entry('w', winSrv(true))];
      expect(localNetworkLock(m, e)).toBe('no-sandbox');
      expect(localNetworkEffective({ mode: m, network: false }, e)).toBe(true);
    });
    expect(localNetworkLock('ask', [entry('w', winSrv(false))])).toBe('no-sandbox');
  });
  it('réseau : ni globe ni bandeau sans bac à sable (rien à couper) ; signalé ailleurs comme avant', function() {
    var e = [entry('w', winSrv(true))];
    expect(localNetworkFlagged({ mode: 'ask', network: false }, e)).toBe(false);
    expect(localNetworkFlagged({ mode: 'ask', network: true }, e)).toBe(false);
    var m = [entry('local', macSrv)];
    expect(localNetworkFlagged({ mode: 'ask', network: true }, m)).toBe(true);
    expect(localNetworkFlagged({ mode: 'ask', network: false }, m)).toBe(false);
    expect(localNetworkFlagged({ mode: 'unrestricted', network: false }, m)).toBe(true);
  });
  it('descriptions des modes : lecture seule sans commande, bac à sable approuvé', function() {
    var w = 'integrity-levels';
    expect(localModeDesc('read-only', true, w).indexOf('aucune commande sur ce serveur') > 0).toBe(true);
    expect(localModeDesc('sandboxed', true, w).indexOf('commandes approuvées (pas de bac à sable sur ce serveur)') > 0).toBe(true);
    expect(localModeDesc('unrestricted', true, w).indexOf('lecture et réseau ouverts') > 0).toBe(true);
    expect(localModeDesc('ask', true, w)).toBe(localModeSpec('ask').shellDesc);
    expect(localModeDesc('sandboxed', true, null)).toBe(localModeSpec('sandboxed').shellDesc);
    expect(localModeDesc('sandboxed', false, w)).toBe(localModeSpec('sandboxed').desc);
  });
  it('modale de Tout accepter : hooks non confinés, commandes à écriture limitée, lecture et réseau ouverts', function() {
    var t = localDangerDialogTexts([entry('w', winSrv(true))]);
    expect(t.shell).toBe(true);
    expect(t.hooks).toBe('qui s’exécutent sans confinement');
    expect(t.wide).toBe(' : écriture limitée aux racines, aux dossiers de travail et aux dossiers que Windows laisse en intégrité basse ; lecture et réseau ouverts, sans question');
  });
  // F7 : un repli que ce MIAOU ne connaît pas (proxy plus récent) ne reçoit
  // aucun texte de Windows, qui promettrait l'écriture bornée aux racines.
  var otherSrv = statusOf({ o: { roots: [root('/o', 'unrestricted')], dangerous_modes: true, families: { shell: true },
    sandbox: { available: false, kind: null, reports_denials: false, fallback: 'none', reason: 'x', labeled: [] } } }).servers.o;
  it('repli inconnu (F7) : textes sans promesse, aucun nommant Windows ni les racines', function() {
    var win = localNoSandboxTexts('integrity-levels');
    var t = localNoSandboxTexts('none');
    expect(localNoSandboxTexts(undefined)).toBe(t);
    expect(t === win).toBe(false);
    var all = [t.cardKind, t.cardWrite, t.cardSentence, t.grantWarn, t.networkLock, t.shellKind, t.shellSub, t.dangerWide,
      t.modeDesc['read-only'], t.modeDesc.sandboxed, t.modeDesc.unrestricted].join(' | ');
    expect(/Windows|racine|approuvée|aucune commande/.test(all)).toBe(false);
    expect(/écriture/.test(t.cardSentence) && /écriture/.test(t.shellSub)).toBe(true);
    expect(localSandboxMissing(otherSrv.sandbox)).toBe(true);
    expect(localNetworkLock('ask', [entry('o', otherSrv)])).toBe('no-sandbox');
    expect(localModeDesc('unrestricted', true, 'none')).toBe(t.modeDesc.unrestricted);
    expect(localModeDesc('ask', true, 'none')).toBe(localModeSpec('ask').shellDesc);
    expect(localDangerDialogTexts([entry('o', otherSrv)]).wide).toBe(t.dangerWide);
    expect(localDangerDialogTexts([entry('w', winSrv(true))]).wide).toBe(win.dangerWide);
  });
  it('pilule : le bac à sable du serveur Windows est celui de la section Commandes', function() {
    expect(localSandboxMissing(localSandboxOf([entry('w', winSrv(true))]))).toBe(true);
  });
});

describe('réseau des commandes', function() {
  var shellSrv = function(dangerous) {
    return statusOf({ local: { roots: [root('/a', 'unrestricted')], dangerous_modes: dangerous, families: { shell: true },
      sandbox: { available: true, kind: 'landlock', reports_denials: false, unrestricted_wide: false } } }).servers.local;
  };
  var noShell = statusOf({ local: { roots: [root('/a', 'unrestricted')], dangerous_modes: true, families: { shell: false },
    sandbox: { available: true, kind: 'seatbelt' } } }).servers.local;
  it('ouvert par l\'interrupteur hors Lecture seule ; Tout accepter l\'ouvre de lui-même', function() {
    var e = [entry('local', shellSrv(true))];
    expect(localNetworkEffective({ mode: 'ask', network: true }, e)).toBe(true);
    expect(localNetworkEffective({ mode: 'ask', network: false }, e)).toBe(false);
    expect(localNetworkEffective({ mode: 'read-only', network: true }, e)).toBe(false);
    expect(localNetworkEffective({ mode: 'unrestricted', network: false }, e)).toBe(true);
    expect(localNetworkLock('read-only', e)).toBe('read-only');
    expect(localNetworkLock('unrestricted', e)).toBe('unrestricted');
    expect(localNetworkLock('sandboxed', e)).toBe(null);
  });
  it('dangerous_modes à faux : jamais, interrupteur figé par la configuration', function() {
    var e = [entry('local', shellSrv(false))];
    expect(localNetworkLock('ask', e)).toBe('config');
    expect(localNetworkEffective({ mode: 'sandboxed', network: true }, e)).toBe(false);
  });
  it('sans serveur à commandes : jamais ouvert, et rien à dire du bac à sable disponible', function() {
    var e = [entry('local', noShell)];
    expect(localNetworkEffective({ mode: 'unrestricted', network: true }, e)).toBe(false);
    expect(localSandboxOf(e)).toBe(null);
  });
  it('famille demandée puis tombée : dite dans la pilule avec la cause du serveur', function() {
    var win = statusOf({ w: { roots: [root('C:/p', 'ask')], families: { shell: false },
      shell_off: 'bac à sable indisponible : Windows',
      sandbox: { available: false, kind: null, reason: 'Windows' } } }).servers.w;
    var sb = localSandboxOf([entry('w', win)]);
    expect(sb.available).toBe(false);
    expect(sb.reason).toBe('bac à sable indisponible : Windows');
    // Bash introuvable : bac à sable présent, seul `shell_off` le dit.
    var nobash = statusOf({ l: { roots: [root('/p', 'ask')], families: { shell: false },
      shell_off: 'bash introuvable (emplacements usuels)',
      sandbox: { available: true, kind: 'landlock', reason: null } } }).servers.l;
    expect(localSandboxOf([entry('l', nobash)])).toEqual(
      { available: false, kind: null, reportsDenials: false, reason: 'bash introuvable (emplacements usuels)', unrestrictedWide: false });
    expect(localSandboxOf([entry('local', shellSrv(true))]).kind).toBe('landlock');
  });
  it('famille non demandée : rien, même sans bac à sable (Windows)', function() {
    var win = statusOf({ w: { roots: [root('C:/p', 'ask')], families: { shell: false },
      sandbox: { available: false, kind: null, reason: 'Windows' } } }).servers.w;
    expect(win.shellOff).toBe(null);
    expect(localSandboxOf([entry('w', win)])).toBe(null);
  });
  it('modale de Tout accepter : hooks et commandes selon le bac à sable', function() {
    var mac = statusOf({ local: { roots: [], families: { shell: true }, sandbox: { available: true, kind: 'seatbelt', unrestricted_wide: true } } }).servers.local;
    var t = localDangerDialogTexts([entry('local', mac)]);
    expect(t.shell).toBe(true);
    expect(t.hooks).toBe('confinés comme les commandes');
    expect(t.wide.indexOf('hors des racines') > 0).toBe(true);
    expect(localDangerDialogTexts([entry('local', shellSrv(true))]).wide.indexOf('que dans les racines') > 0).toBe(true);
    var bare = statusOf({ local: { roots: [], families: { shell: false }, sandbox: { available: false } } }).servers.local;
    var t2 = localDangerDialogTexts([entry('local', bare)]);
    expect(t2.shell).toBe(false);
    expect(t2.hooks).toBe('qui s’exécutent sans confinement');
    expect(t2.wide).toBe('');
    expect(localDangerDialogTexts([entry('local', noShell)]).hooks).toBe('confinés par le bac à sable du système');
  });
});

describe('localModeLock', function() {
  var free = statusOf({ local: { roots: [root('/a', 'unrestricted'), root('/b', 'accept-edits')], dangerous_modes: true } }).servers.local;
  var capped = statusOf({ local: { roots: [root('/a', 'accept-edits')], dangerous_modes: true } }).servers.local;
  var noDanger = statusOf({ local: { roots: [root('/a', 'sandboxed')], dangerous_modes: false } }).servers.local;
  it('un mode permis par au moins une racine n\'est pas bloqué', function() {
    expect(localModeLock('unrestricted', [entry('local', free)])).toBe(null);
    expect(localModeLock('accept-edits', [entry('local', capped)])).toBe(null);
  });
  it('au-dessus du plafond de toutes les racines : ceiling', function() {
    expect(localModeLock('sandboxed', [entry('local', capped)])).toBe('ceiling');
    expect(localModeLock('unrestricted', [entry('local', capped)])).toBe('ceiling');
  });
  it('Tout accepter interdit par la config de chaque serveur : config', function() {
    expect(localModeLock('unrestricted', [entry('local', noDanger)])).toBe('config');
    expect(localModeLock('sandboxed', [entry('local', noDanger)])).toBe(null);
    // Un seul serveur qui l'autorise suffit à ce que la raison soit le plafond.
    expect(localModeLock('unrestricted', [entry('local', noDanger), entry('l2', capped)])).toBe('ceiling');
  });
  it('sans racine, rien de bloqué', function() {
    expect(localModeLock('unrestricted', [])).toBe(null);
  });
});

describe('localRootEffective', function() {
  it('le plus restrictif du mode et du plafond', function() {
    expect(localRootEffective('unrestricted', { maxMode: 'accept-edits' })).toEqual({ mode: 'accept-edits', bounded: true });
    expect(localRootEffective('ask', { maxMode: 'unrestricted' })).toEqual({ mode: 'ask', bounded: false });
    expect(localRootEffective('ask', { maxMode: 'ask' })).toEqual({ mode: 'ask', bounded: false });
  });
});

describe('localGitText', function() {
  it('branche, modifié, à pousser, à tirer', function() {
    expect(localGitText({ branch: 'main', dirty: true, ahead: 2, behind: 1 })).toBe('git main · modifié · 2 à pousser · 1 à tirer');
    expect(localGitText({ branch: null, dirty: false, ahead: null, behind: null })).toBe('git HEAD détachée');
    expect(localGitText(null)).toBe('pas un dépôt git');
  });
});

describe('localPillText', function() {
  it('nom du mode et nombre d\'accords', function() {
    expect(localPillText({ mode: 'ask', grants: ['git_add', 'git_commit'] })).toEqual({ mode: 'Demander', grants: '2 accords', count: 2 });
    expect(localPillText({ mode: 'unrestricted', grants: ['git_add'] })).toEqual({ mode: 'Tout accepter', grants: '1 accord', count: 1 });
    expect(localPillText({ mode: 'read-only', grants: [] })).toEqual({ mode: 'Lecture seule', grants: '', count: 0 });
  });
});

describe('localRanUnrestricted', function() {
  it('mode effectif rendu par le serveur, sans question', function() {
    expect(localRanUnrestricted({ 'miaou/local': { mode: 'unrestricted' } }, null)).toBe(true);
  });
  it('plafond qui a abaissé le mode : pas de marque', function() {
    expect(localRanUnrestricted({ 'miaou/local': { mode: 'accept-edits' } }, null)).toBe(false);
  });
  it('question posée : l\'humain a décidé, pas de marque', function() {
    expect(localRanUnrestricted({ 'miaou/local': { mode: 'unrestricted' } }, 'once')).toBe(false);
  });
  it('résultat sans mode (serveur d\'avant, autre serveur) : pas de marque', function() {
    expect(localRanUnrestricted({ 'miaou/local': { checkpoint: 'x' } }, null)).toBe(false);
    expect(localRanUnrestricted(undefined, null)).toBe(false);
  });
});

describe('mcpDeclaresLocalExtension', function() {
  it('présence de la clé dans les extensions du DiscoverResult', function() {
    expect(mcpDeclaresLocalExtension({ capabilities: { extensions: { 'miaou/local': {} } } })).toBe(true);
    expect(mcpDeclaresLocalExtension({ capabilities: { extensions: {} } })).toBe(false);
    expect(mcpDeclaresLocalExtension(null)).toBe(false);
  });
});

describe('ackEnrichmentFields / ACK_COPY_FIELDS : marque « tout accepté »', function() {
  it('portée par l\'enrichissement et persistée', function() {
    expect(ackEnrichmentFields({ allAccepted: true }).allAccepted).toBe(true);
    expect(ACK_COPY_FIELDS.indexOf('allAccepted') >= 0).toBe(true);
  });
  var marked = { name: 'local__local__write', result: 'ok', allAccepted: true };
  it('export HTML : marque dans le détail, absente sans le champ', function() {
    expect(_formatToolCallHtml(marked).indexOf('ack-all-accepted') >= 0).toBe(true);
    expect(_formatToolCallHtml({ name: 'x', result: 'ok' }).indexOf('ack-all-accepted')).toBe(-1);
  });
  it('export HTML : aperçu bordé et marqué', function() {
    expect(_formatToolCallPreviewHtml(marked).indexOf('ack-danger') >= 0).toBe(true);
  });
  it('export Markdown : ligne qui le dit', function() {
    expect(formatToolAcksMd([marked]).indexOf('Tout accepter') >= 0).toBe(true);
  });
});

describe('localShortRoots : noms courts du bandeau « Tout accepter »', function() {
  function labels(paths) { return localShortRoots(paths).map(function(r) { return r.label; }); }
  it('dernier dossier, chemin entier gardé à côté', function() {
    expect(localShortRoots(['/Users/u/dev/carnet-web', '/Users/u/dev/galerie/']))
      .toEqual([{ label: 'carnet-web', path: '/Users/u/dev/carnet-web' },
                { label: 'galerie', path: '/Users/u/dev/galerie/' }]);
  });
  it('homonymes : chacun remonte jusqu\'à se distinguer, les autres restent courts', function() {
    expect(labels(['/h/perso/api', '/h/client/api', '/h/x/notes'])).toEqual(['perso/api', 'client/api', 'notes']);
    expect(labels(['/a/x/src/api', '/b/x/src/api'])).toEqual(['/a/x/src/api', '/b/x/src/api']);
  });
  it('un ou deux dossiers : chemin entier, la racine large n\'est pas minimisée', function() {
    expect(labels(['/Users/alice', '/srv', '/', 'C:\\', 'C:\\Users'])).toEqual(['/Users/alice', '/srv', '/', 'C:\\', 'C:\\Users']);
  });
  it('chemins Windows : l\'antislash sépare aussi, séparateurs d\'origine gardés', function() {
    expect(labels(['C:\\Users\\j\\dev\\api', 'D:\\work\\x\\api'])).toEqual(['dev\\api', 'x\\api']);
  });
  it('même chemin deux fois (deux serveurs) : termine, chemin entier', function() {
    expect(labels(['/h/a/api', '/h/a/api'])).toEqual(['/h/a/api', '/h/a/api']);
  });
});

describe('localFoldList / localFoldText : sections pliées du panneau', function() {
  it('jusqu\'à trois : tout montré, pas de lien', function() {
    expect(localFoldList([1, 2, 3], false)).toEqual({ shown: [1, 2, 3], hidden: 0, foldable: false });
    expect(localFoldList([], false)).toEqual({ shown: [], hidden: 0, foldable: false });
    expect(localFoldList(undefined, false)).toEqual({ shown: [], hidden: 0, foldable: false });
  });
  it('au-delà : les deux premiers, puis le nombre caché', function() {
    expect(localFoldList([1, 2, 3, 4], false)).toEqual({ shown: [1, 2], hidden: 2, foldable: true });
    expect(localFoldList([1, 2, 3, 4, 5, 6], false).hidden).toBe(4);
  });
  it('déplié : tout, avec le lien « replier »', function() {
    const f = localFoldList([1, 2, 3, 4], true);
    expect(f).toEqual({ shown: [1, 2, 3, 4], hidden: 0, foldable: true });
    expect(localFoldText(f, 'racine')).toBe('replier');
  });
  it('libellé du lien : total caché, nom accordé', function() {
    expect(localFoldText(localFoldList([1, 2, 3, 4, 5, 6], false), 'racine')).toBe('4 autres racines · tout voir');
    expect(localFoldText(localFoldList([1, 2, 3, 4], false), 'accord')).toBe('2 autres accords · tout voir');
  });
});

describe('localMenuLeft : panneau centré sur le compositeur', function() {
  it('centré sur le cadre, relatif à l\'ancre de la pilule', function() {
    // cadre 100..820 (centre 460), panneau 680 → 120 ; ancre à 400 → -280.
    expect(localMenuLeft(100, 720, 400, 680, 1400)).toBe(-280);
  });
  it('ramené dans la fenêtre, marge gardée des deux côtés', function() {
    expect(localMenuLeft(0, 400, 300, 680, 1000)).toBe(LOCAL_MENU_MARGIN - 300);
    expect(localMenuLeft(600, 400, 700, 680, 1000)).toBe(1000 - LOCAL_MENU_MARGIN - 680 - 700);
  });
  it('fenêtre plus étroite que le panneau : bord gauche à la marge', function() {
    expect(localMenuLeft(0, 300, 50, 680, 500)).toBe(LOCAL_MENU_MARGIN - 50);
  });
});

// ── A1 / A2 (relecture croisée d'AY) : appairage et dernier statut lisible ──

function mountLocalStatus(card) {
  var saved = { rpc: mcpRpc, reach: localStatusReachable, ui: syncLocalModeUI, restore: syncLocalRestoreUI };
  var state = { fail: null, calls: [] };
  syncLocalModeUI = function() {};
  syncLocalRestoreUI = function() {};
  var srv = { roots: [root('/r', 'unrestricted')], families: { fs: true, git: true, shell: false }, dangerous_modes: true,
    modes: ['read-only', 'ask', 'accept-edits', 'sandboxed', 'unrestricted'] };
  localStatusReachable = function() { return true; };
  mcpRpc = function(server, method, params) {
    state.calls.push({ method: method, params: params, url: server.url });
    if (state.fail) return Promise.reject(state.fail);
    if (method === MCP_LOCAL_STATUS_METHOD) return Promise.resolve({ servers: { local: srv } });
    if (method === MCP_LOCAL_PAIR_METHOD) {
      if (params.code !== 'ABCDE-FGHJK') {
        var e = new Error('refusé'); e.data = { code: MCP_LOCAL_PAIRING_CODE_REFUSED }; return Promise.reject(e);
      }
      return Promise.resolve({ key: 'clef-1' });
    }
    return Promise.resolve({});
  };
  localStorage.setItem('miaou-mcp-servers', JSON.stringify([card]));
  _remoteStatus[card.name] = { state: 'ok', localDeclared: true };
  return { state: state, done: function() {
    mcpRpc = saved.rpc; localStatusReachable = saved.reach;
    syncLocalModeUI = saved.ui; syncLocalRestoreUI = saved.restore;
    delete _remoteStatus[card.name];
    _localStatus = {};
    localStorage.removeItem('miaou-mcp-servers');
    localStorage.removeItem('miaou-mcp-local-keys');
  } };
}

describe('A2 : le `_meta` du mode survit à un statut illisible', function() {
  var card = { name: 'proxy', url: 'http://127.0.0.1:8765/mcp', enabled: true };
  it('proxy qui redémarre : carte en erreur, statut en échec, le mode part quand même', function() {
    var m = mountLocalStatus(card);
    try {
      runAsync(readLocalStatus(card));
      expect(localCallMetaFor(card, 'local__write', {}) === null).toBe(false);
      m.state.fail = Object.assign(new Error('HTTP 502'), { status: 502 });
      _remoteStatus.proxy.state = 'error';
      runAsync(readLocalStatus(card));
      var meta = localCallMetaFor(card, 'local__write', {});
      expect(meta === null).toBe(false);
      expect(meta[MCP_LOCAL_META_KEY].mode).toBe('ask');
      // La pilule, elle, exige une carte connectée et un statut frais.
      expect(localServesTool('proxy', 'local__write')).toBe(false);
      // Outil d'un autre upstream : rien.
      expect(localCallMetaFor(card, 'bench__echo', {})).toBe(null);
    } finally { m.done(); }
  });
  it('carte connectée qui ne déclare plus l\'extension : plus de `_meta`', function() {
    var m = mountLocalStatus(card);
    try {
      runAsync(readLocalStatus(card));
      _remoteStatus.proxy.localDeclared = false;
      expect(localCallMetaFor(card, 'local__write', {})).toBe(null);
    } finally { m.done(); }
  });
});

describe('reconnexion d\'une carte : pilule et bandeaux tiennent pendant le handshake', function() {
  var card = { name: 'proxy', url: 'http://127.0.0.1:8765/mcp', enabled: true };
  // Handshake suspendu (sonde d'ère qui ne répond pas encore) ou en échec.
  function withProbe(fn, body) {
    var saved = { probe: probeMcpEra, sel: syncMcpSelectorUI, ctx: syncContextAfterMcpChange };
    probeMcpEra = fn;
    syncMcpSelectorUI = function() {};
    syncContextAfterMcpChange = function() {};
    try { body(); } finally {
      probeMcpEra = saved.probe; syncMcpSelectorUI = saved.sel; syncContextAfterMcpChange = saved.ctx;
    }
  }
  it('carte `ok` revérifiée : ses serveurs `local` restent servis', function() {
    var m = mountLocalStatus(card);
    try {
      runAsync(readLocalStatus(card));
      withProbe(function() { return new Promise(function() {}); }, function() {
        connectMcpServer(card);
        expect(getMcpStatus('proxy').state).toBe('connecting');
        expect(localServesTool('proxy', 'local__write')).toBe(true);
        expect(localActiveEntries([]).length).toBe(1);
      });
    } finally { m.done(); }
  });
  // Compte « N MCP » : une autre carte qui se connecte d'abord resynchronise le
  // sélecteur pendant ce handshake-ci.
  function mcpCount() { return countActiveMcp(buildMcpSelectionTree(mcpSelectorServers()), []); }
  function mountTools(m, body) {
    _remoteStatus.proxy.unauthorizedUpstreams = [{ name: 'tiers' }];
    _remoteTools.proxy = [{ name: 'proxy__bench__echo' }, { name: 'proxy__web__search' }];
    try { body(); } finally { delete _remoteTools.proxy; m.done(); }
  }
  it('carte `ok` revérifiée : compte MCP, outils, consignes et skills tiennent, même sur deux handshakes', function() {
    var m = mountLocalStatus(card);
    mountTools(m, function() {
      Object.assign(_remoteStatus.proxy, { instructions: 'consigne', skillsDeclared: true, skillCatalogue: [], era: 'modern' });
      expect(mcpCount()).toBe(4);
      withProbe(function() { return new Promise(function() {}); }, function() {
        connectMcpServer(card);
        expect(getMcpStatus('proxy').state).toBe('connecting');
        expect(mcpCount()).toBe(4);
        connectMcpServer(card);
        expect(mcpCount()).toBe(4);
        expect(remoteToolDefs().length).toBe(2);
        expect(mcpInstructionSources().length).toBe(1);
        expect(mcpInstructionSources()[0].toolNames.length).toBe(2);
        expect(Array.isArray(mcpSkillCatalogues().proxy)).toBe(true);
        expect(getMcpStatus('proxy').era).toBe('modern');
      });
    });
  });
  it('handshake en échec : le compte MCP oublie les enfants', function() {
    var m = mountLocalStatus(card);
    mountTools(m, function() {
      withProbe(function() { return Promise.reject(new Error('HTTP 502')); }, function() {
        _remoteStatus.proxy.instructions = 'consigne';
        runAsync(connectMcpServer(card));
        expect(mcpCount()).toBe(1);
        expect(remoteToolDefs().length).toBe(0);
        expect(mcpInstructionSources().length).toBe(0);
      });
    });
  });
  // Issue du handshake : outils, consignes et skills changent d'un bloc.
  it('pendant `skills/list`, rien des outils neufs ; à la fin, tout', function() {
    var m = mountLocalStatus(card);
    var savedRpc = mcpRpc, savedDecl = mcpDeclaresSkillsExtension, during = null;
    mountTools(m, function() {
      _remoteStatus.proxy.instructions = 'avant';
      mcpDeclaresSkillsExtension = function() { return true; };
      mcpRpc = function(server, method) {
        if (method === 'tools/list') return Promise.resolve({ tools: [{ name: 'neuf__x' }] });
        if (method === 'skills/list') {
          during = { tools: remoteToolDefs().map(t => t.name), instr: mcpInstructionSources()[0].instructions };
          return Promise.resolve({ skills: [] });
        }
        return Promise.resolve({});
      };
      try {
        withProbe(function() { return Promise.resolve({ era: 'modern', discover: { instructions: 'après' } }); }, function() {
          runAsync(connectMcpServer(card));
        });
      } finally { mcpRpc = savedRpc; mcpDeclaresSkillsExtension = savedDecl; }
      expect(during.tools.length).toBe(2);
      expect(during.instr).toBe('avant');
      expect(getMcpStatus('proxy').state).toBe('ok');
      expect(remoteToolDefs().map(t => t.name).join()).toBe('proxy__neuf__x');
      expect(mcpInstructionSources()[0].instructions).toBe('après');
    });
  });
  // Legacy : `initialize` n'envoie pas l'ancienne session, les autres si.
  it('session legacy : gardée pour les appels, jamais envoyée à `initialize`', function() {
    var m = mountLocalStatus(card);
    var savedFetch = globalThis.fetch, savedAbort = globalThis.AbortController, seen = {};
    var savedSet = globalThis.setTimeout, savedClear = globalThis.clearTimeout;
    _remoteStatus.proxy = { state: 'connecting', established: true, era: 'legacy', sessionId: 'vieux' };
    globalThis.AbortController = function() { this.signal = null; this.abort = function() {}; };
    globalThis.setTimeout = function() { return 0; };
    globalThis.clearTimeout = function() {};
    var sid = null;
    globalThis.fetch = function(url, o) {
      var b = JSON.parse(o.body);
      seen[b.method] = o.headers['Mcp-Session-Id'] || null;
      return Promise.resolve({ ok: true, status: 200, json: function() { return Promise.resolve({ id: b.id, result: {} }); },
        headers: { get: function(h) { return h === 'Mcp-Session-Id' ? sid : 'application/json'; } } });
    };
    try {
      runAsync(mcpRpcAttempt(card, 'tools/call', {}, {}));
      expect(seen['tools/call']).toBe('vieux');
      sid = 'neuf';
      runAsync(mcpRpcAttempt(card, 'initialize', {}, {}));
      expect(seen.initialize).toBe(null);
      expect(getMcpStatus('proxy').sessionId).toBe('neuf');
      sid = null;
      runAsync(mcpRpcAttempt(card, 'initialize', {}, {}));
      expect(getMcpStatus('proxy').sessionId).toBe(null);
    } finally {
      globalThis.fetch = savedFetch; globalThis.AbortController = savedAbort;
      globalThis.setTimeout = savedSet; globalThis.clearTimeout = savedClear;
      m.done();
    }
  });
  it('handshake en échec : plus rien', function() {
    var m = mountLocalStatus(card);
    try {
      runAsync(readLocalStatus(card));
      withProbe(function() { return Promise.reject(new Error('HTTP 502')); }, function() {
        runAsync(connectMcpServer(card));
        expect(getMcpStatus('proxy').state).toBe('error');
        expect(localServesTool('proxy', 'local__write')).toBe(false);
      });
    } finally { m.done(); }
  });
  it('carte en erreur qui se reconnecte : rien avant d\'être établie', function() {
    var m = mountLocalStatus(card);
    try {
      runAsync(readLocalStatus(card));
      _remoteStatus.proxy = { state: 'error', count: 0, error: 'HTTP 502' };
      withProbe(function() { return new Promise(function() {}); }, function() {
        connectMcpServer(card);
        expect(localServesTool('proxy', 'local__write')).toBe(false);
        expect(localActiveEntries([]).length).toBe(0);
      });
    } finally { m.done(); }
  });
});

describe('localStateFor / localCallMetaFor : quelle conversation porte le mode (relecture M2-5)', function() {
  var card = { name: 'proxy', url: 'http://127.0.0.1:8765/mcp', enabled: true };
  function setup() {
    localStorage.clear();
    saveConversation({ id: 'shown', title: 's', timestamp: 1, messages: [], localMode: 'ask' });
    saveConversation({ id: 'other', title: 'o', timestamp: 1, messages: [], localMode: 'unrestricted',
      localGrants: ['git_add'] });
    saveConversation({ id: 'agent', title: '', timestamp: 2, messages: [], parentConvId: 'other', localMode: 'read-only' });
    saveConversation({ id: 'agent2', title: '', timestamp: 2, messages: [], parentConvId: 'shown' });
    return { id: currentConvId, local: currentConvLocal };
  }
  function restore(saved) { currentConvId = saved.id; currentConvLocal = saved.local; localStorage.clear(); }
  it('conversation affichée : la variable d\'écran, pas le record', function() {
    var saved = setup();
    try {
      currentConvId = 'shown';
      currentConvLocal = { mode: 'sandboxed', grants: [], network: true };
      var st = localStateFor({ convId: 'shown' });
      expect(st.mode).toBe('sandboxed');
      expect(st.network).toBe(true);
    } finally { restore(saved); }
  });
  it('conversation NON affichée : son record, jamais l\'écran', function() {
    var saved = setup();
    try {
      currentConvId = 'shown';
      currentConvLocal = { mode: 'sandboxed', grants: [], network: true };
      var st = localStateFor({ convId: 'other' });
      expect(st.mode).toBe('unrestricted');
      expect(st.grants).toEqual(['git_add']);
      expect(st.network).toBe(false);
    } finally { restore(saved); }
  });
  it('agent : le mode de sa racine (record, ou écran si elle est affichée), jamais le sien', function() {
    var saved = setup();
    try {
      currentConvId = 'shown';
      currentConvLocal = { mode: 'sandboxed', grants: [], network: false };
      expect(localStateFor({ convId: 'agent' }).mode).toBe('unrestricted');
      expect(localStateFor({ convId: 'agent2' }).mode).toBe('sandboxed');
    } finally { restore(saved); }
  });
  it('localCallMetaFor : le mode du record pour une conversation non affichée, sa propre conversation', function() {
    var saved = setup();
    var m = mountLocalStatus(card);
    try {
      runAsync(readLocalStatus(card));
      currentConvId = 'shown';
      currentConvLocal = { mode: 'read-only', grants: [], network: false };
      var meta = localCallMetaFor(card, 'local__write', { convId: 'other' })[MCP_LOCAL_META_KEY];
      expect(meta.mode).toBe('unrestricted');
      expect(meta.conversation).toBe('other');
      expect(localServesTool('proxy', 'local__write')).toBe(true);
      expect(localServesTool('proxy', 'bench__echo')).toBe(false);
      expect(localServesTool('autre', 'local__write')).toBe(false);
    } finally { m.done(); restore(saved); }
  });
});

describe('A1 : appairage', function() {
  var card = { name: 'proxy', url: 'http://127.0.0.1:8765/mcp', enabled: true };
  it('refus LOCAL_PAIRING_REQUIRED noté, code échangé, clef gardée par URL, statut relu', function() {
    var m = mountLocalStatus(card);
    try {
      var refusal = new Error('appairer'); refusal.data = { code: MCP_LOCAL_PAIRING_REQUIRED };
      m.state.fail = refusal;
      runAsync(readLocalStatus(card));
      expect(_localStatus.proxy.pairing).toBe(true);
      m.state.fail = null;
      var bad = runAsync(pairLocalServer('proxy', 'XXXXX-XXXXX'));
      expect(bad.error).toBe('Code refusé : saisir celui que le terminal du proxy affiche.');
      expect(localPairingKeyFor(card.url)).toBe(null);
      var ok = runAsync(pairLocalServer('proxy', 'ABCDE-FGHJK'));
      expect(ok).toEqual({ ok: true });
      expect(localPairingKeyFor(card.url)).toBe('clef-1');
      expect(localPairingKeyFor('http://autre:8765/mcp')).toBe(null);
      expect(_localStatus.proxy.pairing).toBe(false);
      expect(m.state.calls[m.state.calls.length - 1].method).toBe(MCP_LOCAL_STATUS_METHOD);
    } finally { m.done(); }
  });
  it('clef purgée quand plus aucune carte ne pointe vers son URL (seconde relecture, n° 24)', function() {
    var other = { name: 'autre', url: 'http://127.0.0.1:9999/mcp', enabled: true };
    try {
      localStorage.setItem('miaou-mcp-servers', JSON.stringify([card, other, { name: 'jumelle', url: card.url }]));
      saveLocalPairingKey(card.url, 'clef-1');
      saveLocalPairingKey(other.url, 'clef-2');
      saveLocalPairingKey('http://127.0.0.1:1/mcp', 'orpheline');
      pruneLocalPairingKeys();
      expect(localPairingKeyFor('http://127.0.0.1:1/mcp')).toBe(null);
      expect(localPairingKeyFor(card.url)).toBe('clef-1');
      deleteMcpServer('proxy');
      pruneLocalPairingKeys();
      expect(localPairingKeyFor(card.url)).toBe('clef-1');   // « jumelle » y pointe encore
      deleteMcpServer('jumelle');
      pruneLocalPairingKeys();
      expect(localPairingKeyFor(card.url)).toBe(null);
      expect(localPairingKeyFor(other.url)).toBe('clef-2');
    } finally {
      localStorage.removeItem('miaou-mcp-servers');
      localStorage.removeItem('miaou-mcp-local-keys');
    }
  });
  it('clef d\'appairage hors export', function() {
    expect(EXPORT_KEYS.indexOf(MCP_LOCAL_KEYS_KEY)).toBe(-1);
  });
});
