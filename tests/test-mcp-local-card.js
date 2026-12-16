// tests/test-mcp-local-card.js
// Carte d'approbation d'un serveur `local` (mcp-local-card.js). Purs seulement :
// le rendu, le repli et la transmission depuis le résultat se vérifient contre
// un vrai proxy (verify-mcp-local-card.mjs).

function kinds(view) { return view.sections.map(function(s) { return s.kind; }); }
function sec(view, kind) { return view.sections.filter(function(s) { return s.kind === kind; }); }

describe('localQuestionCardOf', function() {
  var result = { resultType: 'input_required', _meta: { 'miaou/local': { questions: {
    q1: { operation: 'edit', mode: 'ask' }, q2: { mode: 'ask' }, q3: 'texte' } } } };
  it('carte rangée sous la clé de la question', function() {
    expect(localQuestionCardOf(result, 'q1').operation).toBe('edit');
  });
  it('clé absente, carte sans opération ou d\'une autre forme : null', function() {
    expect(localQuestionCardOf(result, 'qx')).toBe(null);
    expect(localQuestionCardOf(result, 'q2')).toBe(null);
    expect(localQuestionCardOf(result, 'q3')).toBe(null);
    expect(localQuestionCardOf({ resultType: 'input_required' }, 'q1')).toBe(null);
    expect(localQuestionCardOf({ _meta: { 'miaou/local': { questions: [] } } }, '0')).toBe(null);
  });
});

describe('localCardDiff', function() {
  it('notice de coupe du serveur → mention, retirée des lignes', function() {
    var d = localCardDiff('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n[diff coupé à 64000 caractères]');
    expect(d.cut).toBe(64000);
    expect(d.lines.length).toBe(5);
  });
  it('diff entier : pas de coupe ; diff vide : null', function() {
    expect(localCardDiff('-a\n+b\n').cut).toBe(null);
    expect(localCardDiff('-a\n+b\n').lines).toEqual(['-a', '+b']);
    expect(localCardDiff('')).toBe(null);
    expect(localCardDiff(null)).toBe(null);
  });
});

describe('localQuestionView : fichiers', function() {
  var edit = { operation: 'edit', mode: 'ask', choices: ['once', 'refuse'], paths: ['/r/a.py'],
    diff: '--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-x\n+y\n', before_sha256: 'aa', after_sha256: 'bb', size: 3587, created_dirs: [] };
  it('modification : titre, mode effectif, chemin, diff, taille, empreintes', function() {
    var v = localQuestionView(edit, 'ask');
    expect(v.title).toBe('Modifier un fichier');
    expect(v.icon).toBe('folder');
    expect(v.mode).toBe('Demander');
    expect(kinds(v)).toEqual(['path', 'diff', 'note']);
    expect(sec(v, 'path')[0].text).toBe('/r/a.py');
    expect(sec(v, 'note')[0].text).toBe('3 587 octets après modification');
    expect(v.tech).toEqual([['SHA-256 avant', 'aa'], ['SHA-256 après', 'bb']]);
    expect(localTechHint(v.tech)).toBe('empreintes');
    expect(v.why.indexOf('Fichiers libres') >= 0).toBe(true);
  });
  it('write : créer (absent avant) ou remplacer', function() {
    var c = { operation: 'write', mode: 'ask', paths: ['/r/n.md'], diff: '', before_sha256: null, after_sha256: 'cc', size: 112, created_dirs: ['/r/docs'] };
    var v = localQuestionView(c, 'ask');
    expect(v.title).toBe('Créer un fichier');
    expect(sec(v, 'warn')[0].lead).toBe('Dossiers créés :');
    expect(sec(v, 'warn')[0].codes).toEqual(['/r/docs']);
    expect(sec(v, 'note')[0].text).toBe('nouveau fichier · 112 octets');
    expect(v.tech[0]).toEqual(['SHA-256 avant', '(absent)']);
    c.before_sha256 = 'dd';
    expect(localQuestionView(c, 'ask').title).toBe('Remplacer un fichier');
  });
  it('déplacement : « de → vers », pas d\'empreinte après', function() {
    var v = localQuestionView({ operation: 'move', mode: 'ask', paths: ['/r/a', '/r/b'], diff: '', before_sha256: 'aa', after_sha256: null, size: null }, 'ask');
    expect(sec(v, 'path')[0].text).toBe('/r/a → /r/b');
    expect(v.tech).toEqual([['SHA-256 avant', 'aa']]);
  });
  it('racine plafonnée : avertissement en tête, sans conseil de mode', function() {
    var v = localQuestionView(edit, 'sandboxed');
    expect(kinds(v)[0]).toBe('warn');
    expect(sec(v, 'warn')[0].text.indexOf('« Bac à sable »') >= 0).toBe(true);
    expect(sec(v, 'warn')[0].text.indexOf('« Demander »') >= 0).toBe(true);
    expect(v.why).toBe('');
  });
  it('même mode que la conversation : aucun avertissement de plafond', function() {
    expect(sec(localQuestionView(edit, 'ask'), 'warn').length).toBe(0);
  });
});

describe('localQuestionView : git', function() {
  var commit = { operation: 'git_commit', mode: 'accept-edits', choices: ['once', 'conversation', 'refuse'],
    command: ['git', 'commit', '-m', '<message ci-dessous>'], repository: '/r/atelier', branch: 'main',
    message: 'Allonger le délai', files: [{ status: 'M', path: 'a.py' }, { status: 'A', path: 'b.md' }], hooks: [], hooks_in_worktree: false };
  it('commit sans hook : dépôt, branche, message, fichiers, commande ; « Toujours » expliqué', function() {
    var v = localQuestionView(commit, 'accept-edits', ['once', 'conversation', 'refuse']);
    expect(v.title).toBe('Commit');
    expect(v.icon).toBe('branch');
    expect(kinds(v)).toEqual(['kv', 'msg', 'files', 'note']);
    expect(sec(v, 'kv')[0].rows).toEqual([['Dépôt', '/r/atelier'], ['Branche', 'main']]);
    expect(sec(v, 'note')[0].text).toBe('Aucun hook ne s’exécutera.');
    expect(v.tech).toEqual([['commande', 'git commit -m <message ci-dessous>']]);
    expect(v.why.indexOf('les commits suivants') >= 0).toBe(true);
  });
  it('« Toujours » masqué par MIAOU : pas d\'explication qui le promet', function() {
    expect(localQuestionView(commit, 'accept-edits', ['once', 'refuse']).why).toBe('');
  });
  it('commit avec hooks de l\'arbre : avertissement nommé, pas de « Toujours »', function() {
    var c = Object.assign({}, commit, { choices: ['once', 'refuse'], hooks: ['/r/atelier/.husky/commit-msg', '/r/atelier/.husky/pre-commit'], hooks_in_worktree: true });
    var v = localQuestionView(c, 'sandboxed', ['once', 'refuse']);
    var w = sec(v, 'warn').filter(function(s) { return s.lead.indexOf('hook') >= 0; })[0];
    expect(w.lead).toBe('2 hooks s’exécuteront, sans confinement :');
    expect(w.codes).toEqual(['commit-msg', 'pre-commit']);
    expect(w.text.indexOf('/r/atelier/.husky/') >= 0).toBe(true);
    expect(v.tech[0][0]).toBe('hooks');
    expect(localTechHint(v.tech)).toBe('hooks, commande');
    expect(v.why.indexOf('se demande toujours') >= 0).toBe(true);
  });
  it('hooks confinés (bac à sable) : dits confinés, « Toujours » offert sans réserve de hook', function() {
    var c = Object.assign({}, commit, { hooks: ['/r/atelier/.husky/pre-commit'], hooks_in_worktree: true, hooks_sandboxed: true });
    var v = localQuestionView(c, 'ask', ['once', 'conversation', 'refuse']);
    var w = sec(v, 'warn')[0];
    expect(w.lead).toBe('Un hook s’exécutera, confiné dans le bac à sable :');
    expect(v.why.indexOf('les commits suivants') >= 0).toBe(true);
    expect(v.why.indexOf('aucun hook') < 0).toBe(true);
  });
  it('hook hors de l\'arbre : pas de « le modèle a pu les écrire »', function() {
    var c = Object.assign({}, commit, { hooks: ['/r/atelier/.git/hooks/pre-commit'], hooks_in_worktree: false });
    var w = sec(localQuestionView(c, 'ask'), 'warn')[0];
    expect(w.lead).toBe('Un hook s’exécutera, sans confinement :');
    expect(w.text).toBe('');
  });
  it('push : remote, URL, commits ; branche nouvelle = historique complet, tronqué', function() {
    var c = { operation: 'git_push', mode: 'unrestricted', choices: ['once', 'refuse'], repository: '/r/atelier',
      remote: 'origin', url: 'https://git.example.org/a.git', branch: 'essai', full_history: true,
      commits: [{ sha: 'abc1234', subject: 'Un' }], commits_truncated: true, command: ['git', 'push', 'origin', 'essai'] };
    var v = localQuestionView(c, 'unrestricted');
    expect(v.title).toBe('Push');
    expect(sec(v, 'kv')[0].rows[1]).toEqual(['Vers', 'origin · https://git.example.org/a.git']);
    expect(sec(v, 'kv')[0].rows[2][1]).toBe('essai (pas encore suivie sur ce remote)');
    expect(sec(v, 'warn')[0].lead).toBe('Historique complet :');
    expect(sec(v, 'commits')[0].truncated).toBe(true);
    expect(sec(v, 'note')[0].text).toBe('Commits qui partiront :');
    expect(v.why.indexOf('Sortie du poste') >= 0).toBe(true);
  });
  it('push au mode effectif inférieur au mode envoyé : avertissement de plafond', function() {
    var v = localQuestionView({ operation: 'git_push', mode: 'ask', repository: '/r', remote: 'o', url: '', branch: 'm', commits: [] }, 'unrestricted');
    expect(sec(v, 'warn')[0].lead).toBe('Racine plafonnée :');
    expect(sec(v, 'note')[0].text).toBe('Aucun commit à envoyer.');
  });
  it('git restore : fichiers perdus en avertissement suivi du diff ; --staged sans perte', function() {
    var c = { operation: 'git_restore', mode: 'ask', repository: '/r', paths: ['a.py'], staged: false, lost_diff: '-x\n+y\n' };
    expect(kinds(localQuestionView(c, 'ask'))).toEqual(['kv', 'warn', 'diff']);
    c.staged = true;
    expect(kinds(localQuestionView(c, 'ask'))).toEqual(['kv', 'note']);
  });
  it('clone, switch, init, add', function() {
    expect(sec(localQuestionView({ operation: 'git_clone', mode: 'ask', url: 'https://x/y.git', path: '/r/y' }, 'ask'), 'kv')[0].rows)
      .toEqual([['Depuis', 'https://x/y.git'], ['Dans', '/r/y']]);
    expect(sec(localQuestionView({ operation: 'git_switch', mode: 'ask', repository: '/r', from: 'main', to: 'b', create: true }, 'ask'), 'kv')[0].rows[2])
      .toEqual(['Vers', 'b (nouvelle branche)']);
    expect(sec(localQuestionView({ operation: 'git_init', mode: 'ask', path: '/r/n', nested_in: '/r' }, 'ask'), 'warn')[0].lead).toBe('Dépôt imbriqué :');
    var add = localQuestionView({ operation: 'git_add', mode: 'ask', repository: '/r', requested: ['.'], files: ['a', 'b'] }, 'ask', ['once', 'conversation', 'refuse']);
    expect(add.title).toBe('Indexer des fichiers');
    expect(sec(add, 'files')[0].items.length).toBe(2);
    expect(add.why.indexOf('les indexations') >= 0).toBe(true);
  });
  it('git_add : lettre d\'état par fichier comme un commit ; chemins nus d\'un proxy d\'avant sans lettre', function() {
    var add = localQuestionView({ operation: 'git_add', mode: 'ask', repository: '/r', requested: ['.'],
      files: [{ status: 'M', path: 'a' }, { status: 'D', path: 'b' }, { status: 'A', path: 'c' }, { path: 3 }, null] }, 'ask');
    expect(sec(add, 'files')[0].items).toEqual([{ status: 'M', path: 'a' }, { status: 'D', path: 'b' }, { status: 'A', path: 'c' }]);
    var old = localQuestionView({ operation: 'git_add', mode: 'ask', repository: '/r', requested: ['.'], files: ['a'] }, 'ask');
    expect(sec(old, 'files')[0].items).toEqual([{ status: '', path: 'a' }]);
  });
  it('mode illisible : pas de mode affiché, pas d\'avertissement inventé', function() {
    var v = localQuestionView({ operation: 'git_clone', mode: 'yolo', url: 'u', path: 'p' }, 'unrestricted');
    expect(v.mode).toBe(null);
    expect(sec(v, 'warn').length).toBe(0);
  });
});

describe('localQuestionView : commande', function() {
  var NB = ' ';
  var bash = { operation: 'bash', mode: 'ask', choices: ['once', 'conversation', 'refuse'],
    command: 'npm test -- --runInBand', cwd: '/u/dev/atelier', sandbox: { kind: 'seatbelt', network: 'closed' },
    warnings: [], checkpoint_scope: ['/u/dev/atelier'] };
  function facts(v) { return sec(v, 'facts')[0].rows; }
  function text(row) { return row.parts.map(function(p) { return p.text; }).join(''); }
  it('commande, dossier, bac à sable et réseau, écriture, portée de défaire', function() {
    var v = localQuestionView(bash, 'ask', ['once', 'conversation', 'refuse']);
    expect(v.title).toBe('Lancer une commande');
    expect(v.icon).toBe('terminal');
    expect(kinds(v)).toEqual(['cmd', 'facts', 'scope']);
    expect(sec(v, 'cmd')[0].text).toBe('npm test -- --runInBand');
    expect(facts(v).map(function(r) { return r.key; })).toEqual(['Dossier', 'Bac à sable', 'Écriture']);
    expect(text(facts(v)[1])).toBe('macOS (Seatbelt) · réseau coupé');
    expect(facts(v)[1].parts.some(function(p) { return p.cls === 'net'; })).toBe(false);
    expect(sec(v, 'scope')[0].repos).toEqual(['/u/dev/atelier']);
    expect(v.tech).toEqual([['commande', 'npm test -- --runInBand']]);
    expect(localTechHint(v.tech)).toBe('commande');
  });
  it('« Toujours » : la commande exacte dans ce dossier ; réseau ouvert dit dans la ligne', function() {
    var closed = localQuestionView(bash, 'ask', ['once', 'conversation', 'refuse']).why;
    expect(closed.indexOf('cette commande exacte, dans ce dossier' + NB + ';') > 0).toBe(true);
    expect(closed.indexOf('réseau') < 0).toBe(true);
    var open = Object.assign({}, bash, { sandbox: { kind: 'landlock', network: 'open' } });
    var v = localQuestionView(open, 'ask', ['once', 'conversation', 'refuse']);
    expect(v.why.indexOf('réseau ouvert (l’accord vaut aussi réseau coupé)') > 0).toBe(true);
    var sb = facts(v)[1];
    expect(text(sb)).toBe('Linux (Landlock) · réseau ouvert');
    expect(sb.parts[1].cls).toBe('net');
    expect(localQuestionView(bash, 'ask', ['once', 'refuse']).why).toBe('');
  });
  it('avertissements consultatifs en liste ; hors dépôt, défaire impossible', function() {
    var c = Object.assign({}, bash, { mode: 'accept-edits', checkpoint_scope: [], warnings: ['élévation de privilèges (sudo)', 'commande réseau'] });
    var v = localQuestionView(c, 'accept-edits');
    expect(kinds(v)).toEqual(['cmd', 'facts', 'hints', 'scope']);
    expect(sec(v, 'hints')[0].items).toEqual(['élévation de privilèges (sudo)', 'commande réseau']);
    expect(sec(v, 'scope')[0].repos).toEqual([]);
    expect(sec(v, 'warn').length).toBe(0);
  });
  it('préfixe (E13) : offert avec « Toujours » et des mots publiés, jamais sans', function() {
    var w = Object.assign({}, bash, { words: ['npm', 'test', '--', '--runInBand'], min_prefix: 1 });
    var v = localQuestionView(w, 'ask', ['once', 'conversation', 'refuse']);
    expect(v.prefix.words).toEqual(['npm', 'test', '--', '--runInBand']);
    expect(v.prefix.min).toBe(1);
    expect(v.prefix.command).toBe('npm test -- --runInBand');
    expect(localQuestionView(w, 'ask', ['once', 'refuse']).prefix).toBe(null);
    expect(localQuestionView(bash, 'ask', ['once', 'conversation', 'refuse']).prefix).toBe(null);
  });
  it('préfixe : ligne de portée, encadré, aide', function() {
    var words = ['uv', 'run', 'pytest', '-x'];
    expect(localPrefixWhy(null, words, false)).toBe(localQuestionView(bash, 'ask', ['once', 'conversation', 'refuse']).why);
    expect(localPrefixWhy(4, words, false)).toBe(localPrefixWhy(null, words, false));
    var why = localPrefixWhy(3, words, true);
    expect(why.indexOf('toute commande commençant par uv run pytest, dans ce dossier') > 0).toBe(true);
    expect(why.indexOf('réseau ouvert') > 0).toBe(true);
    expect(localPrefixHints('uv run pytest -x', null, words)).toEqual([]);
    expect(localPrefixHints('uv run pytest -x', 3, words).length).toBe(1);
    expect(localPrefixHints('ls ~/x {a,b}', 1, ['ls', '~/x', '{a,b}']).length).toBe(2);
    expect(localPrefixHelp(words, 1).indexOf('grisés') < 0).toBe(true);
    expect(localPrefixHelp(words, 3).indexOf('Mots grisés : uv run lance') > 0).toBe(true);
  });
  it('sans bac à sable (AY-4) : ligne « aucun (Windows) », encadré, avertissement de « Toujours »', function() {
    var w = Object.assign({}, bash, { sandbox: { kind: null, network: 'open', fallback: 'integrity-levels' },
      words: ['uv', 'run', 'pytest', '-x'], min_prefix: 3 });
    var v = localQuestionView(w, 'ask', ['once', 'conversation', 'refuse']);
    expect(kinds(v)).toEqual(['cmd', 'facts', 'unboxed', 'scope']);
    var sb = sec(v, 'facts')[0].rows.filter(function(r) { return r.key === 'Bac à sable'; })[0];
    expect(sb.parts[0].text).toBe('aucun (Windows) · ');
    expect(sb.parts[1]).toEqual({ text: 'réseau ouvert', cls: 'net' });
    expect(sec(v, 'unboxed')[0].text).toBe(localNoSandboxTexts('integrity-levels').cardSentence);
    expect(v.whyWarn).toBe(localNoSandboxTexts('integrity-levels').grantWarn);
    expect(v.prefix.unboxed).toBe(true);
    expect(v.prefix.fallback).toBe('integrity-levels');
    var wr = sec(v, 'facts')[0].rows.filter(function(r) { return r.key === 'Écriture'; })[0];
    expect(wr.parts[0].text).toBe('racines et dossier de travail de la conversation');
    // « Toujours » non offert : rien à avertir.
    expect(localQuestionView(w, 'ask', ['once', 'refuse']).whyWarn).toBe('');
    // Avec bac à sable : ni encadré ni avertissement.
    var mac = localQuestionView(Object.assign({}, bash, { words: w.words, min_prefix: 3 }), 'ask', ['once', 'conversation', 'refuse']);
    expect(sec(mac, 'unboxed').length).toBe(0);
    expect(mac.whyWarn).toBe('');
    expect(mac.prefix.unboxed).toBe(false);
  });
  it('repli inconnu (F7) : ni « Windows » ni écriture bornée sur la carte', function() {
    var o = Object.assign({}, bash, { sandbox: { kind: null, network: 'open', fallback: 'none' } });
    var t = localNoSandboxTexts('none');
    var v = localQuestionView(o, 'ask', ['once', 'conversation', 'refuse']);
    var rows = sec(v, 'facts')[0].rows;
    var sb = rows.filter(function(r) { return r.key === 'Bac à sable'; })[0];
    expect(sb.parts[0].text).toBe('aucun · ');
    var wr = rows.filter(function(r) { return r.key === 'Écriture'; })[0];
    expect(wr.parts[0].text).toBe(t.cardWrite);
    expect(sec(v, 'unboxed')[0].text).toBe(t.cardSentence);
    expect(v.whyWarn).toBe(t.grantWarn);
    var ro = localQuestionView(Object.assign({}, o, { mode: 'read-only' }), 'read-only', ['once', 'refuse']);
    expect(sec(ro, 'facts')[0].rows.filter(function(r) { return r.key === 'Écriture'; })[0].parts[0].text).toBe('aucune (lecture seule)');
  });
  it('sans bac à sable : portée d\'un préfixe, le bac à sable ne s\'applique pas, avertissement répété', function() {
    var words = ['uv', 'run', 'pytest', '-x'];
    var h = localPrefixHints('uv run pytest -x', 3, words, 'integrity-levels');
    expect(h.length).toBe(2);
    expect(h[0].indexOf('aucun bac à sable ne s’applique ici') > 0).toBe(true);
    expect(h[1]).toBe(localNoSandboxTexts('integrity-levels').grantWarn);
    expect(localPrefixHints('uv run pytest -x', 3, words, 'none')[1]).toBe(localNoSandboxTexts('none').grantWarn);
    expect(localPrefixHints('uv run pytest -x', 3, words, false)[0].indexOf('s’applique toujours') > 0).toBe(true);
    expect(localPrefixHints('uv run pytest -x', null, words, 'integrity-levels')).toEqual([]);
  });
  it('mode ramené par un plafond : avertissement de plafond en tête', function() {
    var v = localQuestionView(Object.assign({}, bash, { mode: 'accept-edits' }), 'unrestricted');
    expect(kinds(v)[0]).toBe('warn');
    expect(sec(v, 'warn')[0].lead).toBe('Racine plafonnée :');
  });
});


// ── Relecture A5 : rien d'invisible, coupure dite en tête ────────────────────

describe('localVisible / localVisibleView (A5)', function() {
  it('contrôle, direction, largeur nulle marqués ; tabulation et saut de ligne gardés', function() {
    expect(localVisible('a‮b​c\rd\u001be\tf\ng')).toBe('a⟨U+202E⟩b⟨U+200B⟩c⟨CR⟩d⟨ESC⟩e\tf\ng');
    expect(localVisible('x\ny\tz', true)).toBe('x⟨LF⟩y⟨TAB⟩z');
    expect(localVisible('déjà « lisible » ’  ')).toBe('déjà « lisible » ’  ');
  });
  it('commande RLO : la carte montre la marque, jamais le caractère', function() {
    var v = localQuestionView({ operation: 'bash', mode: 'ask', choices: ['once', 'refuse'],
      command: 'echo ok ‮# txt.exe', cwd: '/u/p\nMode : read-only', sandbox: { kind: 'seatbelt', network: 'closed' },
      warnings: [], checkpoint_scope: [] }, 'ask', ['once', 'refuse']);
    expect(sec(v, 'cmd')[0].text).toBe('echo ok ⟨U+202E⟩# txt.exe');
    expect(sec(v, 'facts')[0].rows[0].parts[0].text).toBe('/u/p⟨LF⟩Mode : read-only');
    expect(v.tech[0][1]).toBe('echo ok ⟨U+202E⟩# txt.exe');
  });
  it('fichiers, message de commit, diff : marqués', function() {
    var v = localQuestionView({ operation: 'git_commit', mode: 'ask', choices: ['once', 'refuse'], repository: '/r',
      branch: 'main', message: 'm‮', files: [{ status: 'A', path: 'x\nAucun hook.' }], hooks: [] }, 'ask');
    expect(sec(v, 'msg')[0].text).toBe('m⟨U+202E⟩');
    expect(sec(v, 'files')[0].items[0].path).toBe('x⟨LF⟩Aucun hook.');
    var e = localQuestionView({ operation: 'edit', mode: 'ask', paths: ['/r/a'], diff: '-x\n+y​\n', size: 1 }, 'ask');
    expect(sec(e, 'diff')[0].lines[1]).toBe('+y⟨U+200B⟩');
  });
  it('diff coupé par le serveur : avertissement en tête de la carte', function() {
    var v = localQuestionView({ operation: 'edit', mode: 'ask', paths: ['/r/a'], size: 1,
      diff: '-x\n+y\n[diff coupé à 64000 caractères]\n' }, 'ask');
    expect(v.sections[0].kind).toBe('warn');
    expect(v.sections[0].lead).toBe('Diff incomplet :');
  });
  it('accord : commande et dossier rendus visibles dans le libellé', function() {
    expect(localGrantLabel({ tool: 'bash', command: 'rm ‮x', cwd: '/r' }, true)).toBe('Commande ' + _localQuoted('rm ⟨U+202E⟩x') + ' dans /r');
  });
});

describe('préfixe élargi : mots rendus visibles (seconde relecture, n° 2)', function() {
  it('ligne « Toujours », aide et mots cliquables marquent un U+202E ; l’accord garde les mots bruts', function() {
    var words = ['pytest', 'a\u202ebc'];
    expect(localPrefixWhy(2 - 1, words, false).indexOf('\u202e') < 0).toBe(true);
    expect(localPrefixWhy(1, ['a\u202ebc', 'x'], false).indexOf('a⟨U+202E⟩bc') > 0).toBe(true);
    var help = localPrefixHelp(['env\u202e', 'npm', 'x'], 2);
    expect(help.indexOf('\u202e') < 0).toBe(true);
    expect(help.indexOf('env⟨U+202E⟩') > 0).toBe(true);
    expect(localPrefixHelp(['env', 'n\u202epm', 'x'], 2).indexOf('n⟨U+202E⟩pm') > 0).toBe(true);
    // Carte élargie : les boutons de mots (DOM factice qui garde les textes).
    var made = [];
    var saved = document.createElement;
    document.createElement = function() {
      var el = _fakeEl();
      el.listeners = {};
      el.children = [];
      el.addEventListener = function(t, f) { el.listeners[t] = f; };
      el.appendChild = function(c) { el.children.push(c); };
      el.after = function() {};
      made.push(el);
      return el;
    };
    try {
      var pre = _fakeEl();
      pre.after = function() {};
      var card = _fakeEl();
      card.querySelector = function(sel) { return sel === '.lq-cmd' ? pre : null; };
      var why = document.createElement('div');
      var q = { grant: {} };
      var view = { prefix: { words: ['pytest', 'a\u202ebc'], min: 1, command: 'pytest a\u202ebc', netOpen: false }, whyWarn: '' };
      wireLocalPrefix(q, view, card, why);
      var link = made.filter(function(el) { return el.className === 'lq-widen'; })[0];
      link.listeners.click();
      var texts = made.map(function(el) { return el.textContent; });
      expect(texts.indexOf('a⟨U+202E⟩bc') >= 0).toBe(true);
      expect(texts.some(function(t) { return String(t).indexOf('\u202e') >= 0; })).toBe(false);
      expect(view.prefix.words[1]).toBe('a\u202ebc');
    } finally {
      document.createElement = saved;
    }
  });
});

describe('commit : arbre indexé dans le détail technique (seconde relecture, n° 7)', function() {
  it('ligne « arbre indexé », comptée dans les empreintes ; absente sans arbre', function() {
    var c = { operation: 'git_commit', mode: 'ask', choices: ['once', 'refuse'], repository: '/r', branch: 'main',
      message: 'm', files: [{ status: 'A', path: 'b.txt' }], hooks: [], tree: 'c9781c0e013f657c562d71dc1528b6f4d55bb4f3' };
    var v = localQuestionView(c, 'ask');
    expect(v.tech.filter(function(r) { return r[0] === 'arbre indexé'; })).toEqual([['arbre indexé', c.tree]]);
    expect(localTechHint(v.tech).indexOf('empreintes') >= 0).toBe(true);
    var bare = localQuestionView(Object.assign({}, c, { tree: undefined }), 'ask');
    expect(bare.tech.filter(function(r) { return r[0] === 'arbre indexé'; }).length).toBe(0);
  });
});

describe('caractères qui s’affichent vides : marqués (seconde relecture, n° 6)', function() {
  it('trait d’union conditionnel, remplissages, braille vide, sélecteurs, étiquettes', function() {
    var chars = ['\u00ad', '\u034f', '\u115f', '\u1160', '\u17b4', '\u180e', '\u2800', '\u3164', '\ufe0f', '\uffa0', '\u{E0041}', '\u{E0100}'];
    var names = ['00AD', '034F', '115F', '1160', '17B4', '180E', '2800', '3164', 'FE0F', 'FFA0', 'E0041', 'E0100'];
    chars.forEach(function(ch, i) {
      expect(localVisible('rm a' + ch + 'b')).toBe('rm a⟨U+' + names[i] + '⟩b');
    });
    expect(localVisible('é ü 日本 😀')).toBe('é ü 日本 😀');
  });
});

describe('question `local` sans carte : « Refuser » seul (A5)', function() {
  it('sans carte : seul le refus est offert ; avec carte : inchangé', function() {
    var bare = { local: true, card: null, serverName: 'p', toolName: 'local__write' };
    expect(mcpChoiceSupported(bare, 'once')).toBe(false);
    expect(mcpChoiceSupported(bare, 'refuse')).toBe(true);
    var other = { local: false, card: null };
    expect(mcpChoiceSupported(other, 'once')).toBe(true);
  });
});
