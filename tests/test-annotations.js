// Lot BD — annotations : passage retenu, contenu envoyé, voyage du champ `quotes`.

describe('annotationPassage', function() {
  it('rend le texte nettoyé, ou null s\'il n\'y a rien', function() {
    expect(annotationPassage('  a\r\n\n\n\nb \n').text).toBe('a\n\nb');
    expect(annotationPassage('a').cut).toBe(false);
    [' \n ', '', null].forEach(function(s) { expect(annotationPassage(s)).toBe(null); });
  });
  it('passage long : les deux bouts, coupe marquée, jamais une moitié de caractère', function() {
    expect(annotationPassage(new Array(ANNOTATION_MAX_CHARS + 1).join('x')).cut).toBe(false);
    var emoji = '\uD83D\uDE00';
    [0, 1].forEach(function(shift) {
      var p = annotationPassage(new Array(shift + 1).join('d') + new Array(1200).join(emoji) + 'fin');
      expect(p.cut).toBe(true);
      expect(p.text.length <= ANNOTATION_MAX_CHARS).toBe(true);
      expect(p.text.indexOf(ANNOTATION_CUT_MARK) > 0).toBe(true);
      expect(p.text.slice(-3)).toBe('fin');
      expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(p.text)).toBe(false);
      expect(/(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(p.text)).toBe(false);
    });
  });
});

describe('annotatedContent', function() {
  it('sans citation, le texte tel quel', function() {
    expect(annotatedContent([], 'T')).toBe('T');
    expect(annotatedContent(undefined, 'T')).toBe('T');
  });
  it('une citation : bloc puis texte, chaque ligne citée', function() {
    var c = annotatedContent([{ text: 'l1\n\nl2', comment: 'faux' }], 'Corrige');
    expect(c).toContain('Passage :\n> l1\n>\n> l2\nCommentaire : faux\n</miaou_annotations>\n\nCorrige');
    expect(c).toContain('un passage de tes réponses');
    expect(c.indexOf('[…]')).toBe(-1);
  });
  it('plusieurs : numérotées, sans commentaire inventé, coupe expliquée', function() {
    var c = annotatedContent([{ text: 'a', comment: '' }, { text: 'b', comment: 'ok', cut: true }], '');
    expect(c).toContain('Passage 1 :\n> a\n\nPassage 2 :\n> b\nCommentaire 2 : ok\n</miaou_annotations>');
    expect(c.indexOf('Commentaire 1')).toBe(-1);
    expect(c).toContain('marque une coupe');
    expect(c.slice(-20)).toBe('</miaou_annotations>');
  });
});

describe('message porteur de citations', function() {
  var quotes = [{ text: 'passage <b>', comment: 'pas clair' }, { text: 'autre', comment: '' }];
  var msg = { role: 'user', content: annotatedContent(quotes, 'Reformule'), displayText: 'Reformule', quotes: quotes, ts: 1 };
  it('`quotes` survit à l\'aller-retour en base', function() {
    var back = projectConvMessages({ messages: projectThreadToMessages([msg]) })[0];
    expect(JSON.stringify(back.quotes)).toBe(JSON.stringify(quotes));
    expect(back.content).toBe(msg.content);
  });
  it('un message sans citation n\'en gagne pas', function() {
    expect('quotes' in projectThreadToMessages([{ role: 'user', content: 'x' }])[0]).toBe(false);
  });
  it('résumé et copie : passages et texte, sans le bloc destiné au modèle', function() {
    expect(messageTextForSummary(msg)).toBe('> passage <b>\n\npas clair\n\n> autre\n\nReformule');
    expect(withQuotesMarkdown({ content: 'x' }, 'x')).toBe('x');
  });
  it('recherche : ce qui a été tapé, pas le passage cité', function() {
    expect(userTypedText(msg)).toBe('pas clair\n\nReformule');
    expect(convContentMatches({ messages: [msg] }, 'pas clair')).toBe(true);
    expect(convContentMatches({ messages: [msg] }, 'passage')).toBe(false);
  });
  it('HTML échappé, commentaire absent non rendu', function() {
    var h = quotesHtml(quotes);
    expect(h).toContain('passage &lt;b&gt;');
    expect(h.split('msg-quote-comment').length).toBe(2);
    expect(quotesHtml(undefined)).toBe('');
  });
  it('sans texte, il faut au moins un commentaire', function() {
    expect(quotesStandAlone(quotes)).toBe(true);
    expect(quotesStandAlone([{ text: 'a', comment: '' }])).toBe(false);
    expect(quotesStandAlone(undefined)).toBe(false);
  });
});

describe('annotations en attente', function() {
  it('une liste par conversation ; commentaire blanc envoyé vide', function() {
    addAnnotation('ann-a', { text: 'A', cut: false }).comment = '  \n';
    addAnnotation('ann-a', { text: 'B', cut: true }).comment = ' b ';
    addAnnotation('ann-b', { text: 'C', cut: false });
    expect(JSON.stringify(annotationQuotes(annotationsFor('ann-a')))).toBe('[{"text":"A","comment":""},{"text":"B","comment":"b","cut":true}]');
    dropAnnotations('ann-a');
    expect(annotationsFor('ann-a').length).toBe(0);
    expect(annotationsFor('ann-b').length).toBe(1);
    expect(annotationsPending()).toBe(0);   // conversation inconnue : ne bloque pas un rechargement
    dropAnnotations('ann-b');
  });
});
