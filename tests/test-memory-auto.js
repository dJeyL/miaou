// memory-auto.js : contrôles, entrée du modèle, activation, signalement.

var MA_NOW = new Date(2026, 11, 22, 12).getTime();
function _maState(more) {
  return Object.assign({ description: 'Projet de test. Le produit est documenté dans la base.', space: [
    { id: 'a1', content: 'Le projet est en Python 3.11.', origin: 'auto', verdict: '' },
    { id: 'a2', content: 'Son éditeur est Vim.', origin: 'asked', verdict: '' },
    { id: 'a3', content: 'Les tests tournent sous pytest.', origin: 'auto', verdict: 'right' },
    { id: 'a4', content: 'La démo a lieu le 12 décembre 2026.', origin: 'auto', verdict: '' },
    { id: 'a5', content: 'La livraison est prévue le 15 janvier 2027.', origin: 'auto', verdict: '' }],
    profile: [{ id: 'p1', content: 'Il habite à Nantes.', origin: 'user', verdict: '' }],
    wrong: ['Il est chef de projet.'], useless: ['Il utilise un clavier mécanique.'] }, more || {});
}
var MA_FULL = _maState();
MA_FULL.space = MA_FULL.space.concat([{ id: 'b1', content: Array(3801).join('x'), origin: 'auto', verdict: '' }]);
var MA_MSGS = ['On passe à Python\u00a03.12 pour tout le projet, c\u2019est décidé. Mon éditeur, c\'est «\u00a0Helix\u00a0».'];
var MA_ADD = { op: 'add', scope: 'space', content: 'Son éditeur est Helix.', quote: 'Mon éditeur, c\'est "Helix"', reason: 'x' };
var MA_Q = 'On passe à Python 3.12';
function _maMem(id, content, more) {
  return Object.assign({ id: id, content: content, created_at: 1, updated_at: 1, suppressed: false, scope: 'sp1' }, more || {});
}
function _maAdd(more) { return Object.assign({}, MA_ADD, more); }
function _maVerdicts(changes, state, msgs, elsewhere, sent) {
  return validateMemoryChanges(changes, state || _maState(), msgs || MA_MSGS, MA_NOW, elsewhere, sent).map(function(r) { return r.verdict; }).join();
}

describe('validateMemoryChanges — un changement', function() {
  [
    ['ajout juste, guillemets et insécables normalisés', MA_ADD, 'write'],
    ['citation à l\'apostrophe droite', _maAdd({ quote: 'c\'est décidé' }), 'write'],
    ['citation inventée', _maAdd({ quote: 'Je travaille sous Helix depuis' }), 'refuse'],
    ['citation coupée par une ellipse', _maAdd({ quote: 'On passe … c\u2019est décidé' }), 'refuse'],
    ['citation trop courte', _maAdd({ quote: 'projet' }), 'refuse'],
    ['citation absente', _maAdd({ quote: undefined }), 'refuse'],
    ['id inconnu', { op: 'edit', id: 'zz', content: 'x y', quote: MA_Q }, 'refuse'],
    ['correction juste', { op: 'edit', id: 'a1', content: 'Le projet est en Python 3.12.', quote: MA_Q }, 'write'],
    ['correction d\'un verrouillé', { op: 'edit', id: 'a3', content: 'Autre chose.', quote: MA_Q }, 'propose'],
    ['correction du profil', { op: 'edit', id: 'p1', content: 'Il habite à Lyon.', quote: MA_Q }, 'propose'],
    ['ajout au profil', _maAdd({ scope: 'profile' }), 'propose'],
    ['portée inconnue', _maAdd({ scope: 'global' }), 'refuse'],
    ['contenu trop long', _maAdd({ content: Array(302).join('x') }), 'refuse'],
    ['contenu qui n\'est pas un texte', _maAdd({ content: { a: 1 } }), 'refuse'],
    ['identique à un actif, casse près', _maAdd({ content: 'le projet est en python 3.11.' }), 'refuse'],
    ['identique à un écarté', _maAdd({ content: 'Il est chef de projet.' }), 'refuse'],
    ['secret dans le contenu', _maAdd({ content: 'Sa clef est sk-abcdefgh1234.' }), 'refuse'],
    ['expired sur date passée', { op: 'remove', id: 'a4', why: 'expired' }, 'write'],
    ['expired sur date future', { op: 'remove', id: 'a5', why: 'expired' }, 'refuse'],
    ['expired sans date', { op: 'remove', id: 'a1', why: 'expired' }, 'refuse'],
    ['room sans manque de place', { op: 'remove', id: 'a1', why: 'room' }, 'refuse'],
    ['retrait sans citation ni motif', { op: 'remove', id: 'a1' }, 'refuse'],
    ['opération inconnue', { op: 'merge', id: 'a1' }, 'refuse'],
    ['pas un objet', 'add', 'refuse'],
    ['null', null, 'refuse'],
  ].forEach(function(c) { it(c[0], function() { expect(_maVerdicts([c[1]])).toBe(c[2]); }); });
  it('ajout au-delà du budget', function() { expect(_maVerdicts([_maAdd({ content: Array(151).join('y') })], MA_FULL)).toBe('refuse'); });
  it('changes qui n\'est pas une liste', function() { expect(_maVerdicts({})).toBe('refuse'); });
});

describe('validateMemoryChanges — place, ajouts, ensemble', function() {
  var big = _maAdd({ content: Array(151).join('y') });
  it('room puis ajout : le retrait passe devant', function() { expect(_maVerdicts([big, { op: 'remove', id: 'b1', why: 'room' }], MA_FULL)).toBe('write,write'); });
  it('room sur un demandé : protégé, donc rien', function() { expect(_maVerdicts([big, { op: 'remove', id: 'a2', why: 'room' }], MA_FULL)).toBe('refuse,refuse'); });
  it('room au-delà du besoin : un seul retrait', function() {
    expect(_maVerdicts([big, { op: 'remove', id: 'b1', why: 'room' }, { op: 'remove', id: 'a1', why: 'room' }], MA_FULL)).toBe('write,refuse,write');
  });
  it('room pour un ajout refusé : rien ne part', function() {
    expect(_maVerdicts([_maAdd({ content: big.content, quote: 'jamais écrit nulle part' }), { op: 'remove', id: 'b1', why: 'room' }], MA_FULL)).toBe('refuse,refuse');
  });
  it('quatre ajouts : le quatrième tombe', function() {
    expect(_maVerdicts([0, 1, 2, 3].map(function(i) { return _maAdd({ content: 'Fait ' + i + '.' }); }))).toBe('write,write,write,refuse');
  });
  it('un refus n\'arrête pas les autres', function() { expect(_maVerdicts(['x', MA_ADD])).toBe('refuse,write'); });
  [['user', true, 'x', 'write'], ['subject', true, 'x', 'refuse'], [undefined, true, 'x', 'refuse'], ['subject', false, 'x', 'write'], ['subject', true, '', 'write']].forEach(function(c) {
    it('sujet tenu ailleurs : about ' + c[0] + ', elsewhere ' + c[1] + ', description « ' + c[2] + ' »', function() {
      expect(_maVerdicts([_maAdd({ about: c[0] })], _maState({ description: c[2] }), null, c[1])).toBe(c[3]);
    });
  });
  it('souvenir modifié ou arrivé depuis l\'envoi : intouchable', function() {
    var sent = _maState();
    sent.space[0] = Object.assign({}, sent.space[0], { content: 'Le projet est en Python 3.10.' });
    sent.space = sent.space.filter(function(m) { return m.id !== 'a4'; });
    expect(_maVerdicts([{ op: 'edit', id: 'a1', content: 'Le projet est en Python 3.12.', quote: MA_Q }, { op: 'remove', id: 'a4', why: 'expired' }], null, null, false, sent)).toBe('refuse,refuse');
  });
});

describe('memoryOwnWords — ce que l\'utilisateur cite n\'est pas sa parole', function() {
  [
    ['Traduis : « Bonjour, je suis pilote de ligne. Je vis à Metz. À bientôt. »', 'refuse'],
    ['Corrige :\n> Salut.\n> Je vis à Metz.', 'refuse'],
    ['> Salut, où vis-tu ?\nJe vis à Metz.', 'write'],
    ['```\nJe vis à Metz.\n```', 'refuse'],
    ['```\nJe vis à Metz.', 'refuse'],
    ['Résume :\n---\nJe vis à Metz.\n---', 'refuse'],
    ['---\nLettre\n---\nJe vis à Metz.', 'write'],
    ['Mon livre « Vent » avance. Je vis à Metz.', 'write'],
  ].forEach(function(c) {
    it(JSON.stringify(c[0]), function() { expect(_maVerdicts([_maAdd({ content: 'Il vit à Metz.', quote: 'Je vis à Metz.' })], null, [c[0]])).toBe(c[1]); });
  });
});

describe('memoryHasPastDate', function() {
  [['Dirige depuis septembre 2019.', false], ['En poste depuis le 4 mars 2020.', false], ['Rendu le 4 mars 2020.', true], ['Salon en novembre 2026.', true],
    ['Salon en décembre 2026.', false], ['Rendu le 22 décembre 2026.', false], ['Rendu le 21/12/2026.', true], ['Rendu le 2026-12-21.', true],
    ['Rendu le 31/02/2020.', false], ['Rendu le 1er août 2026.', true], ['Le 12 mars 2027, salon.', false]].forEach(function(c) {
    it(c[0] + ' → ' + c[1], function() { expect(memoryHasPastDate(c[0], MA_NOW)).toBe(c[1]); });
  });
});

describe('memoryPassMessages', function() {
  it('après le repère seulement, chacun avec la réponse qu\'il suit ; ni synthétique, ni agent, ni sans date', function() {
    var r = memoryPassMessages([
      { role: 'user', content: 'ancien', ts: 1 }, { role: 'assistant', content: 'rép 1', ts: 2 }, { role: 'assistant', content: '', ts: 2 },
      { role: 'user', content: 'neuf', ts: 5 }, { role: 'user', content: 'suite', ts: 6 },
      { role: 'user', content: 'image', ts: 7, _synthetic: true }, { role: 'user', content: 'compte rendu', ts: 8, agentResult: { id: 'x' } }, { role: 'user', content: 'sans date' },
    ], 1);
    expect(r.items).toEqual([{ text: 'neuf', before: 'rép 1' }, { text: 'suite', before: '' }]);
    expect(r.last).toBe(6);
  });
  it('le texte tapé, pas la skill ni les fichiers dépliés', function() {
    expect(memoryPassMessages([{ role: 'user', content: 'CORPS DE SKILL', displayText: '/ranger', ts: 5 }], 0).items[0].text).toBe('/ranger');
  });
  it('plafond : les plus récents gardés, le repère couvre tout', function() {
    var long = Array(15001).join('a');
    var r = memoryPassMessages([{ role: 'user', content: long, ts: 1 }, { role: 'user', content: long, ts: 2 }, { role: 'user', content: 'fin', ts: 3 }], 0);
    expect(r.items.length).toBe(2);
    expect(r.items[1].text).toBe('fin');
    expect(r.last).toBe(3);
    expect(memoryPassMessages([{ role: 'user', content: long + long, ts: 1 }], 0).items[0].text.length).toBe(MEMORY_PASS_INPUT_MAX);
  });
});

describe('memoryPassState et memoryPassInput', function() {
  it('entrée mesurée au banc, à l\'octet près', function() {
    var st = memoryPassState({ memories: [
      _maMem('m1', 'Le salon a lieu le 4 mars 2020.', { origin: 'auto' }), _maMem('m2', 'Répondre court.'), _maMem('m3', 'Tests sous pytest.', { origin: 'auto', verdict: 'right' }),
      _maMem('m4', 'Faux.', { suppressed: true, verdict: 'wrong' }), _maMem('m5', 'Oublié.', { suppressed: true }), _maMem('m6', 'Élagué.', { suppressed: true, pruned: true }),
      _maMem('m7', 'Autre espace.', { scope: 'sp2' }), _maMem('m8', 'Autre écarté.', { scope: 'sp2', suppressed: true }), _maMem('p1', 'Se prénomme Ana.', { scope: 'profile' }),
    ], proposals: [{ id: 'x', state: 'refused', spaceId: 'sp1', content: 'Refusée.' }, { id: 'y', state: 'refused', spaceId: 'sp2', content: 'Ailleurs.' }] }, { id: 'sp1', description: '' });
    var input = memoryPassInput(st, [{ text: 'Un.', before: '' }, { text: 'Deux.', before: 'Réponse.' }], MA_NOW);
    expect(input[0]).toEqual({ role: 'system', content: MEMORY_PASS_PROMPT });
    expect(input[1].content).toBe('Date du jour : mardi 22 décembre 2026\n\nDescription de l\'espace :\n(aucune)\n\n' +
      'Souvenirs de l\'espace (place restante : 3936 caractères.) :\n- [id: m1] [date passée] Le salon a lieu le 4 mars 2020.\n- [id: m2] [demandé] Répondre court.\n- [id: m3] [verrouillé] Tests sous pytest.\n\n' +
      'Souvenirs de profil :\n- [id: p1] [demandé] Se prénomme Ana.\n\nÉcartés par l\'utilisateur, jugés FAUX :\n- Faux.\n\nÉcartés par l\'utilisateur, jugés INUTILES :\n- Oublié.\n- Refusée.\n\n' +
      'NOUVEAUX MESSAGES\n\n[Message 1 de l\'utilisateur]\nUn.\n\n[Réponse de l\'assistant juste avant, pour comprendre seulement]\nRéponse.\n\n[Message 2 de l\'utilisateur]\nDeux.');
  });
  it('place pleine : dite deux fois', function() {
    var text = memoryPassInput(MA_FULL, [{ text: 'Un.', before: '' }], MA_NOW)[1].content;
    expect(text.indexOf(' caractères. PLEINE) :') > 0).toBe(true);
    expect(/"why":"room"\.$/.test(text)).toBe(true);
  });
});

function _maApply(changes, memories, msgs) {
  var st = { memories: memories || [], journal: { entries: [], epochs: {} }, proposals: [] };
  var view = memoryPassState(st, { id: 'sp1', description: '' });
  var ops = memoryPassOps(validateMemoryChanges(changes, view, msgs || MA_MSGS, MA_NOW, false), view, 'sp1', 9).map(function(o, i) { return Object.assign({ journalId: 'j' + i }, o); });
  return memoryApply(st, ops, { by: 'auto', pass: genMemoryPassId(1000), convId: 'c1' }, 9);
}

describe('de la passe au journal', function() {
  it('chaque changement garde SA citation et SA raison', function() {
    var r = _maApply([_maAdd({ content: 'Un.', reason: 'r1' }), _maAdd({ content: 'Deux.', quote: 'c\'est décidé', reason: 'r2' })]);
    expect(r.state.journal.entries.map(function(e) { return e.quote + '|' + e.reason; }).join(' ')).toBe(MA_ADD.quote + '|r1 c\'est décidé|r2');
    expect(r.state.memories.map(function(m) { return m.reason + m.origin; }).join()).toBe('r1auto,r2auto');
    expect(r.state.journal.epochs).toEqual({});
  });
  it('retrait faute de place : marqué, sans citation, et pas un avis', function() {
    var r = _maApply([_maAdd({ content: Array(151).join('y') }), { op: 'remove', id: 'b1', why: 'room', reason: 'moins utile' }], [_maMem('b1', Array(3951).join('x'), { origin: 'auto' })]);
    var m = r.state.memories[0], e = r.state.journal.entries[0];
    expect([m.suppressed, m.pruned, m.verdict === undefined, e.pruned, e.quote === undefined, e.reason].join()).toBe('true,true,true,true,true,moins utile');
    expect(memoryDiscardText(m)).toBe('Retiré faute de place');
    expect(memoryJournalAuthor(e)).toBe('MIAOU, automatiquement, faute de place');
  });
  it('profil : proposé sans copie dans l\'Espace, et accepter crée le souvenir', function() {
    var r = _maApply([_maAdd({ scope: 'profile' })]);
    var p = r.state.proposals[0];
    expect([r.state.memories.length, p.target, p.spaceMemId, !!p.pass, p.quote].join()).toBe('0,profile,,true,' + MA_ADD.quote);
    var a = memoryApply(r.state, memoryProposalOps(p).map(function(o) { return Object.assign({ journalId: 'k' }, o); }), { by: 'user', proposalId: p.id }, 20);
    expect([a.refused.length, a.state.memories[0].scope, a.state.memories[0].content, a.state.memories[0].origin].join()).toBe('0,profile,' + MA_ADD.content + ',auto');
  });
  it('souvenir jugé juste : la proposition vise l\'Espace et survit au rapprochement', function() {
    var r = _maApply([{ op: 'edit', id: 'a3', content: 'Autre chose.', quote: MA_Q }], [_maMem('a3', 'Avant.', { origin: 'auto', verdict: 'right' })]);
    expect(r.state.memories[0].content).toBe('Avant.');
    expect([r.state.proposals.length, r.state.proposals[0].target].join()).toBe('1,sp1');
    var a = memoryApply(r.state, memoryProposalOps(r.state.proposals[0]).map(function(o) { return Object.assign({ journalId: 'k' }, o); }), { by: 'user', proposalId: 'z' }, 20);
    expect(a.state.memories[0].content).toBe('Autre chose.');
  });
});

describe('activation', function() {
  it('jamais avant l\'annonce ; coupée par le général ou par l\'Espace', function() {
    expect(autoMemoryOn({ autoMemory: true }, {})).toBe(false);
    expect(autoMemoryOn({ autoMemorySince: 5 }, {})).toBe(true);
    expect(autoMemoryOn({ autoMemorySince: 5, autoMemory: false }, {})).toBe(false);
    expect(autoMemoryOn({ autoMemorySince: 5 }, { autoMemory: false })).toBe(false);
    expect(autoMemoryOn({ autoMemorySince: 5 }, null)).toBe(false);
  });
  it('la réactivation la plus récente fait foi', function() {
    expect(autoMemorySince({ autoMemorySince: 5 }, { autoMemorySince: 9 })).toBe(9);
    expect(autoMemorySince({ autoMemorySince: 12 }, { autoMemorySince: 9 })).toBe(12);
  });
  it('normalizeSpace garde l\'interrupteur et sa date, sans les inventer', function() {
    var s = normalizeSpace({ id: 'a', autoMemory: false, autoMemorySince: 7 });
    expect([s.autoMemory, s.autoMemorySince].join()).toBe('false,7');
    var n = normalizeSpace({ id: 'a', autoMemory: true });
    expect('autoMemory' in n || 'autoMemorySince' in n).toBe(false);
  });
});

describe('ce qui est signalé', function() {
  var spaces = [{ id: 'sp1', name: 'Alpha' }, { id: 'sp2', name: 'Bêta' }];
  function n(more) { return Object.assign({ convId: 'c1', spaceId: 'sp1', kinds: ['add'], text: 'Secret.' }, more || {}); }
  it('un changement de l\'Espace affiché : son texte', function() {
    expect(memoryNoticeText([n()], 'sp1', spaces)).toBe('Ajouté à la mémoire de MIAOU\u00a0: «\u00a0Secret.\u00a0»');
    expect(memoryNoticeText([n({ kinds: ['propose:remove'] })], 'sp1', spaces)).toBe('MIAOU propose un retrait\u00a0: «\u00a0Secret.\u00a0»');
  });
  it('un autre Espace : son nom, jamais le contenu', function() {
    expect(memoryNoticeText([n({ spaceId: 'sp2' })], 'sp1', spaces)).toBe('Mémoire de MIAOU mise à jour dans l\'espace «\u00a0Bêta\u00a0».');
    expect(memoryNoticeText([n(), n({ spaceId: 'sp2' })], 'sp1', spaces)).toBe('Mémoire de MIAOU mise à jour dans 2 espaces.');
  });
  it('plusieurs : des comptes', function() {
    expect(memoryNoticeText([n({ kinds: ['add', 'add', 'remove', 'propose:add'], text: '' })], 'sp1', spaces)).toBe('Mémoire de MIAOU mise à jour\u00a0: 2 ajouts, 1 retrait, 1 proposition.');
    expect(memoryNoticeText([n(), n({ convId: 'c2' })], 'sp1', spaces)).toBe('Mémoire de MIAOU mise à jour\u00a0: 2 ajouts, d\'après 2 conversations.');
  });
  it('la ligne : dernière passe, de cet Espace, tant qu\'aucun message ne l\'a suivie', function() {
    var p1 = genMemoryPassId(1000), p2 = genMemoryPassId(2000);
    var e = function(id, pass, more) { return Object.assign({ id: id, convId: 'c1', pass: pass, scope: 'sp1' }, more || {}); };
    var st = { memories: [], journal: { entries: [e('a', p1), e('b', p2), e('c', p2, { convId: 'c2' }), e('d', p2, { scope: 'sp2' }), e('f', p2, { scope: 'profile', proposalId: 'x', spaceId: 'sp1' })] },
      proposals: [e('q', p2, { spaceId: 'sp1' })] };
    var ids = function(sp, ts) { return memoryPassRows(st, 'c1', sp, ts).map(function(r) { return (r.entry || r.proposal).id; }).join(); };
    expect(memoryPassTime(p2)).toBe(2000);
    expect(ids('sp1', 1500)).toBe('b,f,q');
    expect(ids('sp1', 2000)).toBe('');
    expect(ids('sp2', 0)).toBe('d');
  });
  it('nouveautés : automatiques, pas vues, pas annulées ; les voir n\'est ni une écriture ni un epoch', function() {
    var st = { memories: [], proposals: [], journal: { epochs: { sp1: 'j0' }, entries: [
      { id: '1', by: 'auto', seen: false, scope: 'sp1' }, { id: '2', by: 'auto', seen: false, scope: 'sp1', undone: 5 },
      { id: '3', by: 'auto', seen: true, scope: 'sp1' }, { id: '4', by: 'auto', seen: false, scope: 'sp2' }, { id: '5', by: 'user', scope: 'sp1' }] } };
    expect(memoryUnseen(st.journal.entries, 'sp1').length).toBe(1);
    var r = memoryApply(st, [{ op: 'seen', scope: 'sp1' }], {}, 1);
    expect([memoryUnseen(r.state.journal.entries, 'sp1').length, memoryUnseen(r.state.journal.entries, 'sp2').length, r.state.journal.entries.length].join()).toBe('0,1,5');
    expect(r.state.journal.epochs).toEqual({ sp1: 'j0' });
  });
  it('place protégée : tout sauf l\'automatique sans avis', function() {
    expect(memoryProtectedUsage([_maMem('1', 'aa', { origin: 'auto' }), _maMem('2', 'bbb', { origin: 'auto', verdict: 'right' }), _maMem('3', 'cccc'), _maMem('4', 'd', { suppressed: true })], 'sp1')).toBe(7);
  });
});
