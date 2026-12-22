/* Réglages : purs de la recherche (settings.js). Le reste (modale, bascules,
   clavier) est dans .claude/skills/run-miaou/verify-settings.mjs. */

describe('settingsSearchFold', function() {
  it('sans accents, sans casse, apostrophes et espaces unifiés', function() {
    expect(settingsSearchFold('  Élargir  l\u2019écran\u00a0: ')).toBe("elargir l'ecran :");
  });
  it('valeur absente : chaîne vide', function() {
    expect(settingsSearchFold(null)).toBe('');
  });
});

describe('settingsSearch', function() {
  var E = [
    { page: 'conversation', pageTitle: 'Conversation', label: '', text: 'composer' },
    { page: 'conversation', pageTitle: 'Conversation', label: 'Titre dès l\'envoi', text: 'Sans attendre.' },
    { page: 'modeles', pageTitle: 'Modèles', label: '', text: 'serveur API clef' },
    { page: 'mcp', pageTitle: 'Serveurs MCP', label: '', text: '' },
    { page: 'x', pageTitle: 'X', label: 'Choix des serveurs MCP', text: 'Couper un serveur.' },
  ];
  function labels(q) { return settingsSearch(E, q).map(function(e) { return e.label || e.pageTitle; }); }
  it('requête vide : aucun résultat (la liste des pages reste)', function() {
    expect(settingsSearch(E, '  ').length).toBe(0);
  });
  it('un titre qui commence par la requête passe devant', function() {
    expect(labels('serveur').join('|')).toBe('Serveurs MCP|Choix des serveurs MCP|Modèles');
  });
  it('tous les mots sont exigés, dans n\'importe quel ordre', function() {
    expect(labels('mcp choix').join('|')).toBe('Choix des serveurs MCP');
    expect(labels('mcp clef').length).toBe(0);
  });
  it('un mot non affiché mène à sa page', function() {
    expect(labels('clef api').join('|')).toBe('Modèles');
  });
  it('sans accent', function() {
    expect(labels('des l\'envoi')[0]).toBe('Titre dès l\'envoi');
  });
});
