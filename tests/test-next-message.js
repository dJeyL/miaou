// Prochain message suggéré : purs (utils.js). Le composer : verify-next-message.mjs.

describe('parseSuggestion — le code décide sur l\'étiquette', function () {
  it('SUITE : le message', function () {
    expect(parseSuggestion('SUITE\nOui, montre-moi la version avec EXISTS.')).toBe('Oui, montre-moi la version avec EXISTS.');
    expect(parseSuggestion('SUITE\n\n« Ajoute des tests »')).toBe('Ajoute des tests');
    expect(parseSuggestion('**SUITE**\nAjoute des tests')).toBe('Ajoute des tests');
    expect(parseSuggestion('SUITE : ajoute des tests')).toBe('ajoute des tests');
  });
  it('QUESTION ou FIN : rien, même suivi d\'un message', function () {
    expect(parseSuggestion('QUESTION\nÀ Jean Dupont, le 15 mai.')).toBe('');
    expect(parseSuggestion('FIN')).toBe('');
  });
  it('sans étiquette, vide, SUITE seul : rien', function () {
    expect(parseSuggestion('Ajoute des tests')).toBe('');
    expect(parseSuggestion('Suite à ta réponse, ajoute des tests')).toBe('');
    expect(parseSuggestion('SUITE')).toBe('');
    expect(parseSuggestion('')).toBe('');
    expect(parseSuggestion(null)).toBe('');
  });
  it('raisonnement laissé devant', function () {
    expect(parseSuggestion('<think>QUESTION ?</think>\nSUITE\nContinue')).toBe('Continue');
  });
  it('commande ou texte trop long : rien', function () {
    expect(parseSuggestion('SUITE\n/compact')).toBe('');
    expect(parseSuggestion('SUITE\n' + 'a'.repeat(SUGGEST_MAX_CHARS + 1))).toBe('');
    expect(parseSuggestion('SUITE\n' + 'a'.repeat(SUGGEST_MAX_CHARS)).length).toBe(SUGGEST_MAX_CHARS);
  });
});

describe('suggestionTranscript', function () {
  it('la bulle telle qu\'affichée, sans les traces d\'outils', function () {
    const t = suggestionTranscript([
      { role: 'user', content: 'CORPS DE SKILL', displayText: '/resume' },
      { role: 'tool-ack', name: 'x', result: 'SECRET' },
      { role: 'assistant', content: 'Voilà.' }]);
    expect(t).toBe('Utilisateur : /resume\n\nAssistant : Voilà.');
  });
  it('rien d\'avant une compaction', function () {
    const t = suggestionTranscript([{ role: 'user', content: 'vieux' }, { role: 'compaction', content: 'résumé' },
      { role: 'user', content: 'neuf' }]);
    expect(t).toBe('Utilisateur : neuf');
  });
  it('un message long garde son début et surtout sa fin', function () {
    const t = suggestionTranscript([{ role: 'assistant', content: 'D' + 'x'.repeat(9000) + 'F' }]);
    expect(t.length < SUGGEST_MSG_HEAD + SUGGEST_MSG_TAIL + 50).toBe(true);
    expect(t.slice(-1)).toBe('F');
    expect(t).toContain('[…]');
  });
  it('les derniers messages seulement', function () {
    const many = [];
    for (let i = 0; i < 20; i++) many.push({ role: i % 2 ? 'assistant' : 'user', content: 'm' + i });
    expect(suggestionTranscript(many).split('\n\n').length).toBe(SUGGEST_MESSAGES);
  });
});

describe('suggestionFor — rattachée à la dernière réponse', function () {
  const s = { ts: 5, text: 'Continue' };
  it('dernière entrée : affichée', function () {
    expect(suggestionFor([{ role: 'user', content: 'q', ts: 4 }, { role: 'assistant', content: 'r', ts: 5 }], s)).toBe('Continue');
  });
  it('autre réponse, message après, fil vide, pas de suggestion : rien', function () {
    expect(suggestionFor([{ role: 'assistant', content: 'r', ts: 6 }], s)).toBe('');
    expect(suggestionFor([{ role: 'assistant', content: 'r', ts: 5 }, { role: 'user', content: 'x', ts: 7 }], s)).toBe('');
    expect(suggestionFor([], s)).toBe('');
    expect(suggestionFor([{ role: 'assistant', content: 'r', ts: 5 }], undefined)).toBe('');
    expect(suggestionFor([{ role: 'assistant', content: 'r' }], { text: 'x' })).toBe('');
  });
});
