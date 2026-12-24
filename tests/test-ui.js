// tests/test-ui.js
// Seules les fonctions pures de ui.js sont couvertes ici (le DOM, les timers et
// le rendu se vérifient à la main). WAITER_WORDS est un const de ui.js, hors de
// portée du test (frontière de fichier dans le runner) : on teste donc des
// propriétés observables sans le référencer.

describe('parseCssRgb / compositeHexColor (theme-color)', function() {
  it('lit rgb() et rgba() sérialisés, alpha 1 par défaut', function() {
    var o = parseCssRgb('rgb(11, 12, 14)');
    expect(o.r === 11 && o.g === 12 && o.b === 14 && o.a === 1).toBeTruthy();
    expect(parseCssRgb('rgba(20, 21, 25, 0.6)').a).toBe(0.6);
  });
  it('lit la forme à barre oblique et un alpha en pourcentage', function() {
    expect(parseCssRgb('rgb(1 2 3 / 50%)').a).toBe(0.5);
  });
  it('rend null hors forme rgb (une propriété personnalisée non convertie)', function() {
    expect(parseCssRgb('hsl(219 12% 4.9%)')).toBe(null);
    expect(parseCssRgb('')).toBe(null);
  });
  it('compose une couleur translucide sur un fond opaque', function() {
    // Topbar sombre d'Ambre : surface à 60 % sur le fond.
    expect(compositeHexColor({ r: 17, g: 19, b: 22, a: 0.6 }, { r: 11, g: 12, b: 14, a: 1 })).toBe('#0f1013');
  });
  it('alpha 1 : la couleur du dessus telle quelle', function() {
    expect(compositeHexColor({ r: 255, g: 0, b: 16, a: 1 }, { r: 0, g: 0, b: 0, a: 1 })).toBe('#ff0010');
  });
});

describe('pickWaiterWord', function() {
  it('retourne une chaîne non vide', function() {
    var w = pickWaiterWord();
    expect(typeof w).toBe('string');
    expect(w.length > 0).toBeTruthy();
  });
  it('ne répète jamais le mot précédent', function() {
    var prev = pickWaiterWord();
    var repeated = false;
    for (var i = 0; i < 100; i++) {
      var w = pickWaiterWord(prev);
      if (w === prev) { repeated = true; break; }
      prev = w;
    }
    expect(repeated).toBe(false);
  });
});

describe('resolveConvRefs', function() {
  it('sans marqueur, texte inchangé', function() {
    expect(resolveConvRefs('bonjour')).toBe('bonjour');
  });
  it('marqueur avec titre fourni par le modèle, conversation existante → lien Markdown avec ce titre', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 'x', timestamp: Date.now(), messages: [] });
    var r = resolveConvRefs('[conv_ref:c1|Migration Postgres]');
    expect(r).toContain('<a class="conv-ref" href="#miaou-conv:c1"');
    expect(r).toContain('data-tip="Ouvrir la conversation"');
    expect(r).toContain('>Migration Postgres</a>');
  });
  it('marqueur sans titre → lookup dans l\'index des résumés', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 'x', timestamp: Date.now(), messages: [] });
    saveSummary('c1', { title: 'Titre retrouvé', timestamp: Date.now(), summary: 's', keywords: [] });
    var r = resolveConvRefs('[conv_ref:c1]');
    expect(r).toContain('href="#miaou-conv:c1"');
    expect(r).toContain('>Titre retrouvé</a>');
  });
  it('marqueur sans titre, entrée tombstone → lien conservé avec le titre (suppressed ne concerne que le résumé, pas la conversation)', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 'x', timestamp: Date.now(), messages: [] });
    saveSummary('c1', { title: 'Titre', timestamp: Date.now(), summary: 's', keywords: [] });
    suppressSummary('c1');
    var r = resolveConvRefs('[conv_ref:c1]');
    expect(r).toContain('href="#miaou-conv:c1"');
    expect(r).toContain('>Titre</a>');
  });
  it('conversation réellement supprimée (deleteConv) → texte barré, pas de lien', function() {
    localStorage.clear();
    var r = resolveConvRefs('[conv_ref:c1|Ancien titre]');
    expect(r).toBe('~~Ancien titre (supprimée)~~');
    expect(r.indexOf('#miaou-conv:')).toBe(-1);
  });
  it('conversation supprimée, titre connu seulement via un résumé orphelin', function() {
    localStorage.clear();
    saveSummary('c1', { title: 'Titre orphelin', timestamp: Date.now(), summary: 's', keywords: [] });
    var r = resolveConvRefs('[conv_ref:c1]');
    expect(r).toBe('~~Titre orphelin (supprimée)~~');
  });
  it('conversation supprimée, aucun titre connu → repli sur l\'ID', function() {
    localStorage.clear();
    var r = resolveConvRefs('[conv_ref:inconnu]');
    expect(r).toBe('~~inconnu (supprimée)~~');
  });
  it('id encodé pour l\'URL (caractères spéciaux)', function() {
    localStorage.clear();
    saveConversation({ id: 'a b', title: 'x', timestamp: Date.now(), messages: [] });
    var r = resolveConvRefs('[conv_ref:a b|T]');
    expect(r).toContain('href="#miaou-conv:a%20b"');
  });
  it('opts.asPlainText: sans marqueur, texte inchangé', function() {
    expect(resolveConvRefs('bonjour', { asPlainText: true })).toBe('bonjour');
  });
  it('opts.asPlainText: ref vivante → label nu, pas de lien', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 'x', timestamp: Date.now(), messages: [] });
    var r = resolveConvRefs('[conv_ref:c1|Migration Postgres]', { asPlainText: true });
    expect(r).toBe('Migration Postgres');
    expect(r.indexOf('#miaou-conv:')).toBe(-1);
    expect(r.indexOf('[')).toBe(-1);
  });
  it('opts.asPlainText: ref supprimée → tombstone conservé (texte, pas un lien)', function() {
    localStorage.clear();
    var r = resolveConvRefs('[conv_ref:c1|Ancien titre]', { asPlainText: true });
    expect(r).toBe('~~Ancien titre (supprimée)~~');
  });
  it('sans opts (défaut), comportement écran inchangé (lien Markdown)', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 'x', timestamp: Date.now(), messages: [] });
    var r = resolveConvRefs('[conv_ref:c1|Migration Postgres]');
    expect(r).toContain('<a class="conv-ref" href="#miaou-conv:c1"');
    expect(r).toContain('data-tip="Ouvrir la conversation"');
    expect(r).toContain('>Migration Postgres</a>');
  });
});

describe('buildExportHtml', function() {
  var base = { title: 'Ma conversation', dateDisplay: '09/07/2026', theme: 'dark', styleCss: 'body{color:red}', bodyHtml: '<div class="msg">hello</div>' };
  it('produit un doctype et un <html> SANS data-theme', function() {
    var r = buildExportHtml(base);
    expect(r.indexOf('<!doctype html>') >= 0).toBeTruthy();
    // Lot R : la case #theme-switch est la seule source de vérité du thème.
    // Un data-theme figé sur <html> gagnerait sur elle en permanence — sans JS
    // pour le mettre à jour, le clic changeait l'icône mais pas les couleurs.
    expect(r.indexOf('<html>') >= 0).toBeTruthy();
    expect(r.indexOf('data-theme') >= 0).toBeFalsy();
  });
  it('ne porte ni manifeste, ni theme-color, ni service worker (fichier autonome)', function() {
    var r = buildExportHtml(base);
    expect(r.indexOf('manifest') >= 0).toBeFalsy();
    expect(r.indexOf('theme-color') >= 0).toBeFalsy();
    expect(r.indexOf('serviceWorker') >= 0).toBeFalsy();
  });
  it('thème sombre : case décochée', function() {
    var r = buildExportHtml(base);
    expect(r.indexOf('<input type="checkbox" id="theme-switch">') >= 0).toBeTruthy();
  });
  it('échappe le titre dans <title> et la topbar', function() {
    var r = buildExportHtml(Object.assign({}, base, { title: '<b>Titre</b> & Cie' }));
    expect(r.indexOf('<b>Titre</b>') >= 0).toBeFalsy();
    expect(r.indexOf('&lt;b&gt;Titre&lt;/b&gt; &amp; Cie') >= 0).toBeTruthy();
  });
  it('insère le styleCss fourni dans <style>', function() {
    var r = buildExportHtml(base);
    expect(r.indexOf('<style>body{color:red}</style>') >= 0).toBeTruthy();
  });
  it('insère le bodyHtml fourni', function() {
    var r = buildExportHtml(base);
    expect(r.indexOf('<div class="msg">hello</div>') >= 0).toBeTruthy();
  });
  it('contient la topbar (titre + date) et le footer "Généré par ... MIAOU"', function() {
    var r = buildExportHtml(base);
    expect(r.indexOf('Ma conversation') >= 0).toBeTruthy();
    expect(r.indexOf('09/07/2026') >= 0).toBeTruthy();
    // Le mot MIAOU peut être enveloppé d'un <a> (cf. brandHtmlFor) : on vérifie
    // le préfixe et le nom séparément, jamais la chaîne d'un bloc.
    expect(r.indexOf('Généré par ') >= 0).toBeTruthy();
    expect(r.indexOf('MIAOU') >= 0).toBeTruthy();
  });
  it('le footer porte le nom MIAOU une seule fois', function() {
    var r = buildExportHtml(base);
    var body = r.slice(r.indexOf('export-footer\">'));
    expect(body.split('MIAOU').length - 1).toBe(1);
  });

  it('zéro <script> sans scriptTag ; un seul <link> (favicon)', function() {
    var r = buildExportHtml(base);
    expect(r.indexOf('<script') >= 0).toBeFalsy();
    expect(r.indexOf('<link rel="icon"') >= 0).toBeTruthy();
  });
  it('theme "light" reflété par la case cochée', function() {
    var r = buildExportHtml(Object.assign({}, base, { theme: 'light' }));
    expect(r.indexOf('<input type="checkbox" id="theme-switch" checked>') >= 0).toBeTruthy();
  });
  // Le réglage « Élargir les grands tableaux » est figé dans le fichier exporté :
  // le body porte l'attribut que lit `body[data-wide-tables="off"] .table-bleed`
  // (EXPORT_CSS). Défaut (absent/true) → aucun attribut, cas le plus courant.
  it('wideTables false : le body porte data-wide-tables="off"', function() {
    var r = buildExportHtml(Object.assign({}, base, { wideTables: false }));
    expect(r.indexOf('<body data-wide-tables="off">') >= 0).toBeTruthy();
  });
  it('wideTables true : body nu', function() {
    var r = buildExportHtml(Object.assign({}, base, { wideTables: true }));
    expect(r.indexOf('<body>') >= 0).toBeTruthy();
  });
  it('wideTables absent : body nu (défaut = élargi)', function() {
    var r = buildExportHtml(base);
    expect(r.indexOf('<body>') >= 0).toBeTruthy();
  });
  it('largeur de colonne : un radio par cran de l\'application, le cran demandé coché', function() {
    var r = buildExportHtml(Object.assign({}, base, { colStep: 1 }));
    expect(r.split('class="col-w"').length - 1).toBe(COL_WIDTH_STEPS.length);
    expect(r).toContain('id="col-w-1" value="1" checked');
    expect(r.split(' checked aria-label="Largeur').length - 1).toBe(1);
  });
  it('largeur de colonne : cran absent ou hors bornes → borné, jamais aucun coché', function() {
    expect(buildExportHtml(base)).toContain('id="col-w-0" value="0" checked');
    var last = COL_WIDTH_STEPS.length - 1;
    expect(buildExportHtml(Object.assign({}, base, { colStep: 99 }))).toContain('id="col-w-' + last + '" value="' + last + '" checked');
  });
  it('largeur de colonne : contrôle statique, présent sans scriptTag', function() {
    var r = buildExportHtml(base);
    expect(r.indexOf('<script') >= 0).toBeFalsy();
    expect(r).toContain('class="col-width-ctl"');
  });
  it('commandes de lecture DANS la barre du cartouche quand il y a un titre', function() {
    var r = buildExportHtml(base);
    var bar = r.slice(r.indexOf('<div class="export-topbar">'), r.indexOf('<div class="export-body">'));
    expect(bar).toContain('<div class="export-tools"><div class="col-width-ctl"');
    expect(bar).toContain('class="theme-switch-label"');
    expect(r.indexOf('export-tools floating')).toBe(-1);
  });
  it('sans titre : commandes flottantes, aucun cartouche', function() {
    var r = buildExportHtml(Object.assign({}, base, { title: null }));
    expect(r.indexOf('export-topbar')).toBe(-1);
    expect(r).toContain('<div class="export-tools floating"><div class="col-width-ctl"');
  });
  it('entrées (case et radios) en tête de body, avant toute commande visible', function() {
    var r = buildExportHtml(base);
    var b = r.indexOf('<body');
    expect(b < r.indexOf('id="theme-switch"')).toBeTruthy();
    expect(r.lastIndexOf('class="col-w"') < r.indexOf('class="export-tools')).toBeTruthy();
  });
  it('la bascule de thème est du markup STATIQUE (présente sans scriptTag)', function() {
    var r = buildExportHtml(base);
    expect(r.indexOf('<script') >= 0).toBeFalsy();
    expect(r.indexOf('class="theme-switch-label"') >= 0).toBeTruthy();
  });
});

describe('exportMermaidThemeCss', function() {
  it('variante sombre par défaut, claire sous la case du thème clair', function() {
    var css = exportMermaidThemeCss();
    expect(css).toContain('.mermaid-for-light{display:none}');
    expect(css).toContain(exportLightSelector('.mermaid-for-dark') + '{display:none}');
    expect(css).toContain(exportLightSelector('.mermaid-for-light') + '{display:block}');
    expect(exportLightSelector('.mermaid-for-dark')).toContain('#theme-switch:checked');
  });
});

describe('exportColWidthCss / exportColWidthControlHtml', function() {
  it('largeurs = base x cran, la première en défaut sur body', function() {
    var css = exportColWidthCss([1, 1.25, 1.5], 900);
    expect(css).toContain('body { --export-col: 900px; }');
    expect(css).toContain('body:has(#col-w-1:checked) { --export-col: 1125px; }');
    expect(css).toContain('body:has(#col-w-2:checked) { --export-col: 1350px; }');
  });
  it('une paire affichée par cran coché', function() {
    var css = exportColWidthCss([1, 1.25, 1.5], 900);
    expect(css).toContain('body:has(#col-w-0:checked) .col-w-pair-0 { display: flex; }');
    expect(css).toContain('body:has(#col-w-2:checked) .col-w-pair-2 { display: flex; }');
  });
  it('chaque paire vise ses voisins, butées éteintes', function() {
    var h = exportColWidthControlHtml(3, 0);
    var p0 = h.slice(h.indexOf('col-w-pair-0'), h.indexOf('col-w-pair-1'));
    var p1 = h.slice(h.indexOf('col-w-pair-1'), h.indexOf('col-w-pair-2'));
    var p2 = h.slice(h.indexOf('col-w-pair-2'));
    expect(p0).toContain('<span class="col-width-btn is-off">');
    expect(p0).toContain('for="col-w-1" title="Élargir la colonne"');
    expect(p1).toContain('for="col-w-0" title="Resserrer la colonne"');
    expect(p1).toContain('for="col-w-2" title="Élargir la colonne"');
    expect(p2).toContain('for="col-w-1" title="Resserrer la colonne"');
    expect(p2.split('is-off').length - 1).toBe(1);
  });
});

describe('palette des exports', function() {
  var P = ['ambre', 'encre', 'foret'];
  var L = { ambre: 'Ambre', encre: 'Encre', foret: 'Forêt' };
  it('tokens : un jeu sombre et un jeu clair par palette, clair = palette + case cochée', function() {
    var by = { ambre: { dark: '--accent:A;', light: '--accent:a;' }, encre: { dark: '--accent:E;', light: '--accent:e;' }, foret: { dark: '--accent:F;', light: '--accent:f;' } };
    var css = exportPaletteTokensCss(P, by);
    expect(css.indexOf('body{--accent:A;}')).toBe(0);
    expect(css).toContain('body:has(#pal-encre:checked){--accent:E;}');
    expect(css).toContain('body:has(#pal-encre:checked):has(#theme-switch:checked){--accent:e;}');
    expect(css).toContain('body:has(#pal-foret:checked):has(#theme-switch:checked){--accent:f;}');
  });
  it('pastilles : chacune vise la suivante, la dernière revient à la première', function() {
    var h = exportPaletteSwatchesHtml(P, L);
    expect(h).toContain('class="pal-swatch pal-swatch-ambre" for="pal-encre" title="Palette Ambre — cliquer pour Encre"');
    expect(h).toContain('class="pal-swatch pal-swatch-encre" for="pal-foret"');
    expect(h).toContain('class="pal-swatch pal-swatch-foret" for="pal-ambre" title="Palette Forêt — cliquer pour Ambre"');
  });
  it('une règle d\'affichage par palette cochée', function() {
    var css = exportPaletteCss(P);
    expect(css).toContain('body:has(#pal-encre:checked) .pal-swatch-encre { display: grid; }');
    expect(css.split('display: grid').length - 1).toBe(P.length);
  });
  it('buildExportHtml : palette de l\'application cochée à l\'ouverture', function() {
    var r = buildExportHtml({ title: 'T', dateDisplay: 'd', theme: 'dark', styleCss: '', bodyHtml: '', palette: 'foret' });
    expect(r).toContain('id="pal-foret" value="foret" checked');
    expect(r.split(' checked aria-label="Palette').length - 1).toBe(1);
  });
  it('buildExportHtml : palette inconnue ou absente → la première de PALETTES', function() {
    var r = buildExportHtml({ title: 'T', dateDisplay: 'd', theme: 'dark', styleCss: '', bodyHtml: '', palette: 'zzz' });
    expect(r).toContain('id="pal-' + PALETTES[0] + '" value="' + PALETTES[0] + '" checked');
    var r2 = buildExportHtml({ title: 'T', dateDisplay: 'd', theme: 'dark', styleCss: '', bodyHtml: '' });
    expect(r2).toContain('id="pal-' + PALETTES[0] + '" value="' + PALETTES[0] + '" checked');
  });
  it('buildExportHtml : une pastille par palette de l\'application, dans les commandes', function() {
    var r = buildExportHtml({ title: 'T', dateDisplay: 'd', theme: 'dark', styleCss: '', bodyHtml: '' });
    PALETTES.forEach(function(p) { expect(r).toContain('pal-swatch-' + p + '"'); });
    expect(r.indexOf('class="pal-swatch') > r.indexOf('class="export-tools')).toBeTruthy();
  });
});

describe('exportFaviconCss (une règle par favicon distincte)', function() {
  var ICON = 'data:image/png;base64,iVBORw0KGgo=';
  it('une règle par source, indice = classe', function() {
    var css = exportFaviconCss([ICON, 'data:image/gif;base64,R0lG']);
    expect(css).toContain('.body a.web-ref .wr-icon.wr-fav-0 { background-image: url("' + ICON + '"); }');
    expect(css).toContain('.wr-fav-1 { background-image: url("data:image/gif;base64,R0lG"); }');
  });
  it('source non sûre : aucune règle, rien d\'interpolé', function() {
    var css = exportFaviconCss(['data:image/png;base64,AA"); } body { x: url("y', 'data:image/svg+xml;base64,PHN2Zz4=']);
    expect(css).toBe('');
  });
});

describe('relativeWhen (libellé de date par conversation)', function() {
  // On teste le comportement (jour même → heure, plus « aujourd'hui »), pas le
  // format exact : QuickJS n'honore pas la locale fr-FR de toLocaleTimeString.
  it('affiche une heure (non « aujourd\'hui ») pour le jour même', function() {
    var label = relativeWhen(Date.now());
    expect(label === "aujourd'hui").toBe(false);
    expect(label).toContain(':');
  });
  it('affiche « hier à HH:MM » pour la veille', function() {
    var n = new Date();
    var yesterdayNoon = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1, 12, 0).getTime();
    var label = relativeWhen(yesterdayNoon);
    expect(label).toContain('hier');
    expect(label).toContain(':');
  });
  it('retourne une chaîne vide sans timestamp', function() {
    expect(relativeWhen(0)).toBe('');
  });
});

describe('moveSkillAcSelection (navigation clavier de l\'autocomplete)', function() {
  // Faux état { box, index } : seul l'arithmétique d'index est testée — le DOM
  // (classe .active, scrollIntoView) est hors de portée de QuickJS.
  function fakeState(n) {
    var opts = [];
    for (var i = 0; i < n; i++) opts.push({ classList: { toggle: function() {} } });
    return { box: { querySelectorAll: function() { return opts; } }, index: -1, trigger: null };
  }
  it('entrée par ↑ sans sélection → DERNIÈRE option (pas l\'avant-dernière)', function() {
    var s = fakeState(4);
    moveSkillAcSelection(s, -1);
    expect(s.index).toBe(3);
  });
  it('entrée par ↓ sans sélection → première option', function() {
    var s = fakeState(4);
    moveSkillAcSelection(s, 1);
    expect(s.index).toBe(0);
  });
  it('↑ depuis la première → wrap vers la dernière', function() {
    var s = fakeState(4);
    s.index = 0;
    moveSkillAcSelection(s, -1);
    expect(s.index).toBe(3);
  });
  it('↓ depuis la dernière → wrap vers la première', function() {
    var s = fakeState(4);
    s.index = 3;
    moveSkillAcSelection(s, 1);
    expect(s.index).toBe(0);
  });
  it('liste vide → index inchangé (garde)', function() {
    var s = fakeState(0);
    moveSkillAcSelection(s, -1);
    expect(s.index).toBe(-1);
  });
});

describe('searchConversations (recherche sidebar : titre, résumé, contenu)', function() {
  // Conversation candidate minimale, comme fournie par listAllConversations()
  // (pas de champ messages — c'est justement pourquoi le scan de contenu doit
  // repasser par un instantané loadConversations() distinct).
  function candidate(id, title) { return { id: id, title: title }; }

  it('match titre en substring : comportement existant inchangé', function() {
    localStorage.clear();
    var f = searchConversations('Postgres');
    expect(f(candidate('c1', 'Optimisation Postgres lente'))).toBe(true);
    expect(f(candidate('c2', 'Autre sujet'))).toBe(false);
  });

  it('match résumé via tokenize/scoreSummary : comportement existant inchangé', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 'Titre neutre', timestamp: Date.now(), messages: [] });
    saveSummary('c1', { title: 'Titre neutre', timestamp: Date.now(), summary: 'discussion sur le portail captif', keywords: ['portail'] });
    var f = searchConversations('portail');
    expect(f(candidate('c1', 'Titre neutre'))).toBe(true);
  });

  it('résumé tombstone ignoré (non-régression)', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 'Titre neutre', timestamp: Date.now(), messages: [] });
    saveSummary('c1', { title: 'Titre neutre', timestamp: Date.now(), summary: 'discussion sur le portail captif', keywords: ['portail'] });
    suppressSummary('c1');
    var f = searchConversations('portail');
    expect(f(candidate('c1', 'Titre neutre'))).toBe(false);
  });

  // Depuis U-3, le scan de CONTENU ne se fait plus dans le prédicat (une
  // conversation froide n'a pas ses messages en RAM) : il est précalculé en
  // async et remis sous forme d'un Set d'ids. Le prédicat n'en fait plus qu'une
  // consultation ; ce que le scan retient est testé sur convContentMatches.
  it('appartenance à contentHits : la conversation matche', function() {
    localStorage.clear();
    var f = searchConversations('ornithorynque', new Set(['c1']));
    expect(f(candidate('c1', 'Titre neutre'))).toBe(true);
    expect(f(candidate('c2', 'Titre neutre'))).toBe(false);
  });

  it('contentHits omis : titre et résumé seulement, jamais le contenu', function() {
    localStorage.clear();
    saveConversation({
      id: 'c1', title: 'Titre neutre', timestamp: Date.now(),
      messages: [{ role: 'user', content: 'Un mot rarissime : ornithorynque' }],
    });
    var f = searchConversations('ornithorynque');
    expect(f(candidate('c1', 'Titre neutre'))).toBe(false);
  });
});

describe('convContentMatches (scan de contenu, U-3)', function() {
  it('match sur un message user (displayText absent → content)', function() {
    var c = { id: 'c1', messages: [{ role: 'user', content: 'Un mot rarissime : ornithorynque' }] };
    expect(convContentMatches(c, 'ornithorynque')).toBe(true);
  });

  it('match sur un message assistant', function() {
    var c = { id: 'c1', messages: [{ role: 'assistant', content: 'Réponse avec ornithorynque' }] };
    expect(convContentMatches(c, 'ornithorynque')).toBe(true);
  });

  it('displayText prioritaire sur le content baké (slash-skill)', function() {
    // Le mot n'existe que dans le corps baké de la skill : ne doit PAS matcher,
    // seul le littéral tapé (displayText) est scanné côté user.
    var c = { id: 'c1', messages: [{
      role: 'user',
      displayText: 'Regarde ce texte',
      content: 'Regarde ce texte\n\n--- skill: x ---\nCorpsSkillRarissime\n--- /skill: x ---',
    }] };
    expect(convContentMatches(c, 'corpsskillrarissime')).toBe(false);
  });

  it('entrées ack ignorées (result potentiellement énorme et hors-sujet)', function() {
    var c = { id: 'c1', messages: [
      { role: 'tool-ack', kind: 'mcp_call', result: 'ornithorynque dans le result' },
      { role: 'assistant', content: 'Réponse neutre' },
    ] };
    expect(convContentMatches(c, 'ornithorynque')).toBe(false);
  });

  it('conversation sans messages ou requête vide : pas de match, pas d\'exception', function() {
    expect(convContentMatches({ id: 'c1' }, 'x')).toBe(false);
    expect(convContentMatches({ id: 'c1', messages: [] }, 'x')).toBe(false);
    expect(convContentMatches(null, 'x')).toBe(false);
    expect(convContentMatches({ id: 'c1', messages: [{ role: 'user', content: 'abc' }] }, '')).toBe(false);
  });

  it('seuil de scan : CONTENT_SCAN_MIN_CHARS vaut 3 (le prédicat ne scanne pas sous ce seuil)', function() {
    // Le seuil est appliqué par collectContentSearchHits (storage.js, async) :
    // sous 3 caractères, aucune lecture IDB n'est faite et la table reste vide.
    // Seule la valeur est testable ici ; le câblage l'est en Playwright.
    expect(CONTENT_SCAN_MIN_CHARS).toBe(3);
  });

  it('requête multi-mots : ET sur les termes, jamais un OU', function() {
    var c = { id: 'c1', messages: [{ role: 'user', content: 'des petits chiens et des gros chats' }] };
    // Les deux mots sont là, même éloignés : la conversation remonte.
    expect(convContentMatches(c, 'petits chats')).toBe(true);
    // Un seul des deux ne suffit pas.
    expect(convContentMatches(c, 'petits girafes')).toBe(false);
  });

  it('guillemets : la suite exacte est exigée, la requête nue ne l\'exige pas', function() {
    var c = { id: 'c1', messages: [{ role: 'user', content: 'des petits chiens et des gros chats' }] };
    expect(convContentMatches(c, '"petits chats"')).toBe(false);
    expect(convContentMatches(c, '"gros chats"')).toBe(true);
    expect(convContentMatches(c, 'petits chats')).toBe(true);
  });
});

describe('convContentMatch (extrait du passage matché)', function() {
  it('rend l\'extrait du message matché, surlignage compris', function() {
    var c = { id: 'c1', messages: [{ role: 'user', content: 'Un mot rarissime : ornithorynque, voilà' }] };
    var ex = convContentMatch(c, 'ornithorynque');
    expect(ex.text.indexOf('ornithorynque') >= 0).toBe(true);
    expect(ex.text.slice(ex.ranges[0].start, ex.ranges[0].end)).toBe('ornithorynque');
  });

  it('mots contigus dans le texte : UNE marque continue, pas un zébrage', function() {
    var c = { id: 'c1', messages: [{ role: 'assistant', content: 'voici des gros chats gris' }] };
    var ex = convContentMatch(c, 'gros chats');
    expect(ex.ranges.length).toBe(1);
    expect(ex.text.slice(ex.ranges[0].start, ex.ranges[0].end)).toBe('gros chats');
  });

  it('terme EXACT : la suite est marquée d\'un bloc, ses mots isolés ne le sont pas', function() {
    // Le défaut que les guillemets corrigent : sans eux, le « de » de tête est
    // surligné alors qu'il n'appartient pas au passage cherché.
    var c = { id: 'c1', messages: [{ role: 'user', content: 'parle de chien de race stp' }] };
    var ex = convContentMatch(c, '"chien de race"');
    expect(ex.ranges.length).toBe(1);
    expect(ex.text.slice(ex.ranges[0].start, ex.ranges[0].end)).toBe('chien de race');
  });

  it('terme exact : la suite doit se retrouver TELLE QUELLE', function() {
    var c = { id: 'c1', messages: [{ role: 'user', content: 'un chien puis une race' }] };
    expect(convContentMatch(c, '"chien de race"')).toBe(null);
    // Sans guillemets, les mêmes mots dispersés matchent (ET, ordre libre).
    expect(convContentMatch(c, 'chien race') === null).toBe(false);
  });

  it('ET sur les termes : tous présents, ordre libre', function() {
    var c = { id: 'c1', messages: [{ role: 'user', content: 'la race avant le chien' }] };
    expect(convContentMatch(c, 'chien race') === null).toBe(false);
    expect(convContentMatch(c, 'chien girafe')).toBe(null);
  });

  it('PREMIER message matché, pas un autre plus loin', function() {
    var c = { id: 'c1', messages: [
      { role: 'user', content: 'premier ornithorynque ici' },
      { role: 'assistant', content: 'second ornithorynque là' },
    ] };
    expect(convContentMatch(c, 'ornithorynque').text.indexOf('premier') >= 0).toBe(true);
  });

  it('mêmes exclusions que le booléen : acks ignorés, displayText côté user', function() {
    var acks = { id: 'c1', messages: [
      { role: 'tool-ack', kind: 'mcp_call', result: 'ornithorynque dans le result' },
    ] };
    expect(convContentMatch(acks, 'ornithorynque')).toBe(null);
    var baked = { id: 'c2', messages: [{
      role: 'user', displayText: 'Regarde ce texte', content: 'Regarde\n\nCorpsSkillRarissime',
    }] };
    expect(convContentMatch(baked, 'corpsskillrarissime')).toBe(null);
  });

  it('aucun match → null (c\'est ce dont le booléen est le !!)', function() {
    expect(convContentMatch({ id: 'c1', messages: [] }, 'x')).toBe(null);
    expect(convContentMatch(null, 'x')).toBe(null);
    expect(convContentMatch({ id: 'c1', messages: [{ role: 'user', content: 'abc' }] }, '')).toBe(null);
  });
});

describe('modelName (fallback d\'affichage — serveur API actif)', function() {
  it('résout le modèle du serveur actif, pas settings.model legacy', function() {
    localStorage.clear();
    saveSettings({ model: 'legacy-model' });
    saveApiServers([{ id: 's1', name: 'A', url: 'http://a/v1', key: '', model: 'model-a' }]);
    setActiveApiServerId('s1');
    expect(modelName()).toBe('model-a');
  });
  it('retombe sur settings.model si le serveur actif n\'a pas de modèle', function() {
    localStorage.clear();
    saveSettings({ model: 'legacy-model' });
    saveApiServers([{ id: 's1', name: 'A', url: 'http://a/v1', key: '', model: '' }]);
    setActiveApiServerId('s1');
    expect(modelName()).toBe('legacy-model');
  });
  it('« modèle » si rien n\'est résolu', function() {
    localStorage.clear();
    saveApiServersRaw([]);   // court-circuite la migration
    expect(modelName()).toBe('modèle');
  });
});

describe('attachmentClickAction (A3-1 — clic sur un chip de bulle envoyée)', function() {
  it('record absent (plus en cache) → null, dégradation silencieuse', function() {
    expect(attachmentClickAction(null, false)).toBe(null);
  });
  it('record non-image (pas de w/h) → download, modificateur ignoré', function() {
    var rec = { name: 'a.pdf', mime: 'application/pdf', size: 10 };
    expect(attachmentClickAction(rec, false)).toBe('download');
    expect(attachmentClickAction(rec, true)).toBe('download');
  });
  it('record image (w/h posés) sans modificateur → lightbox', function() {
    var rec = { name: 'a.png', mime: 'image/png', w: 100, h: 80 };
    expect(attachmentClickAction(rec, false)).toBe('lightbox');
  });
  it('record image avec modificateur (Cmd/Ctrl) → nouvel onglet', function() {
    var rec = { name: 'a.png', mime: 'image/png', w: 100, h: 80 };
    expect(attachmentClickAction(rec, true)).toBe('tab');
  });
  it('record.class === "binary" seul (fichier binaire non-image) n\'est pas traité comme image', function() {
    var rec = { name: 'a.bin', mime: 'application/octet-stream', class: 'binary' };
    expect(attachmentClickAction(rec, false)).toBe('download');
  });
});

describe('attachmentClickAction — fichier texte', function() {
  it('contenu texte → lecture ; octets binaires → téléchargement', function() {
    expect(attachmentClickAction({ name: 'a.log', mime: '', class: 'binary', data: utf8Encode('ligne') }, false)).toBe('read');
    expect(attachmentClickAction({ name: 'a.txt', mime: 'text/plain', class: 'binary', data: new Uint8Array([0, 1, 2]).buffer }, false)).toBe('download');
  });
});

describe('ackGroupReduce (brief N — réducteur pur du groupe d\'acks / ticker)', function() {
  it('arrive incrémente acks.length sans muter l\'état précédent', function() {
    var s0 = ackGroupInitState();
    var s1 = ackGroupReduce(s0, { type: 'arrive', ack: { id: 'a1' } });
    expect(s0.acks.length).toBe(0);
    expect(s1.acks.length).toBe(1);
  });
  it('1 ack → ackGroupIsCompact false (transparence sous le seuil)', function() {
    var s = ackGroupReduce(ackGroupInitState(), { type: 'arrive', ack: { id: 'a1' } });
    expect(ackGroupIsCompact(s)).toBe(false);
  });
  it('2e ack → ackGroupIsCompact true, mode compact conservé', function() {
    var s = ackGroupInitState();
    s = ackGroupReduce(s, { type: 'arrive', ack: { id: 'a1' } });
    s = ackGroupReduce(s, { type: 'arrive', ack: { id: 'a2' } });
    expect(ackGroupIsCompact(s)).toBe(true);
    expect(s.mode).toBe('compact');
  });
  it('arrive conserve slotExpanded (héritage §3)', function() {
    var s = ackGroupReduce(ackGroupInitState(), { type: 'toggleSlot' });
    expect(s.slotExpanded).toBe(true);
    s = ackGroupReduce(s, { type: 'arrive', ack: { id: 'a1' } });
    expect(s.slotExpanded).toBe(true);
  });
  it('toggleMode bascule compact vers list', function() {
    var s = ackGroupReduce(ackGroupInitState(), { type: 'toggleMode' });
    expect(s.mode).toBe('list');
  });
  it('toggleMode bascule list vers compact (aller-retour)', function() {
    var s = ackGroupReduce(ackGroupInitState(), { type: 'toggleMode' });
    s = ackGroupReduce(s, { type: 'toggleMode' });
    expect(s.mode).toBe('compact');
  });
  it('arrive après toggle en mode list garde le mode list (bascule mid-stream)', function() {
    var s = ackGroupReduce(ackGroupInitState(), { type: 'toggleMode' });
    s = ackGroupReduce(s, { type: 'arrive', ack: { id: 'a1' } });
    expect(s.mode).toBe('list');
  });
  it('toggleSlot bascule le booléen dans les deux sens', function() {
    var s = ackGroupReduce(ackGroupInitState(), { type: 'toggleSlot' });
    expect(s.slotExpanded).toBe(true);
    s = ackGroupReduce(s, { type: 'toggleSlot' });
    expect(s.slotExpanded).toBe(false);
  });
});

describe('ackGroupVisibleAck / ackGroupCount (dérivées pures)', function() {
  it('ackGroupVisibleAck renvoie le dernier ack arrivé', function() {
    var s = ackGroupInitState();
    s = ackGroupReduce(s, { type: 'arrive', ack: { id: 'a1' } });
    s = ackGroupReduce(s, { type: 'arrive', ack: { id: 'a2' } });
    expect(ackGroupVisibleAck(s).id).toBe('a2');
  });
  it('ackGroupVisibleAck sur groupe vide → null', function() {
    expect(ackGroupVisibleAck(ackGroupInitState())).toBe(null);
  });
  it('ackGroupCount reflète le nombre réel d\'acks (source unique du badge)', function() {
    var s = ackGroupInitState();
    s = ackGroupReduce(s, { type: 'arrive', ack: { id: 'a1' } });
    s = ackGroupReduce(s, { type: 'arrive', ack: { id: 'a2' } });
    s = ackGroupReduce(s, { type: 'arrive', ack: { id: 'a3' } });
    expect(ackGroupCount(s)).toBe(3);
  });
});

describe('resolveMotionReduced (réglage Animations — brief N §8)', function() {
  it('"normal" → false, quelle que soit la préférence système', function() {
    expect(resolveMotionReduced('normal', true)).toBe(false);
    expect(resolveMotionReduced('normal', false)).toBe(false);
  });
  it('"reduced" → true, quelle que soit la préférence système', function() {
    expect(resolveMotionReduced('reduced', true)).toBe(true);
    expect(resolveMotionReduced('reduced', false)).toBe(true);
  });
  it('"system" → reflète la préférence système injectée (true)', function() {
    expect(resolveMotionReduced('system', true)).toBe(true);
  });
  it('"system" → reflète la préférence système injectée (false)', function() {
    expect(resolveMotionReduced('system', false)).toBe(false);
  });
});


describe('brandHtmlFor — lien du dépôt sur le mot MIAOU (footer d\'export)', function() {
  it('URL non vide : lien vers cette URL, cible et rel posés', function() {
    var h = brandHtmlFor('https://example.org/repo');
    expect(h.indexOf('href=\"https://example.org/repo\"') >= 0).toBeTruthy();
    expect(h.indexOf('target=\"_blank\"') >= 0).toBeTruthy();
    expect(h.indexOf('rel=\"noopener\"') >= 0).toBeTruthy();
    expect(h.indexOf('>MIAOU</a>') >= 0).toBeTruthy();
  });
  it('chaîne vide : simple texte, aucun <a>', function() {
    expect(brandHtmlFor('')).toBe('MIAOU');
  });
  it('valeur non-chaîne (null/undefined) : simple texte, pas d\'exception', function() {
    expect(brandHtmlFor(null)).toBe('MIAOU');
    expect(brandHtmlFor(undefined)).toBe('MIAOU');
  });
  it('URL échappée (chemin string→HTML de l\'export, piège 21)', function() {
    var h = brandHtmlFor('https://x/\"><script>alert(1)</script>');
    expect(h.indexOf('<script') >= 0).toBeFalsy();
    expect(h.indexOf('&quot;') >= 0).toBeTruthy();
  });
});

describe('threadTailSpaceHeight', function() {
  // Propriété visée : avec l'espace, le fond du défilement
  // (contentBottom + h - clientHeight) atteint le plafond (anchorTop - padTop).
  it('rien sous la bulle envoyée : l\'espace complète un écran depuis son plafond', function() {
    // ancre 1500, plafond 1472 ; contenu jusqu'à 1600 → fond sans espace 800.
    var h = threadTailSpaceHeight(1500, 28, 800, 1600);
    expect(h).toBe(672);
    expect(1600 + h - 800).toBe(1472);
  });
  it('la réponse grandit : l\'espace fond d\'autant, le fond ne bouge pas', function() {
    expect(threadTailSpaceHeight(1500, 28, 800, 1900)).toBe(372);
  });
  it('réponse plus haute que l\'écran : plus d\'espace', function() {
    expect(threadTailSpaceHeight(1500, 28, 800, 2272)).toBe(0);
    expect(threadTailSpaceHeight(1500, 28, 800, 5000)).toBe(0);
  });
  it('fil plus court que l\'écran : mesuré sur le contenu, pas sur un scrollHeight plancher', function() {
    // Deuxième message d'une conversation courte : ancre à 300, contenu à 400.
    // Un calcul sur scrollHeight (= clientHeight ici) aurait rendu 272 et
    // laissé la bulle à mi-écran.
    var h = threadTailSpaceHeight(300, 28, 800, 400);
    expect(h).toBe(672);
    expect(400 + h - 800).toBe(272);
  });
  it('premier message (ancre au-dessus du padding) : plafond borné à 0', function() {
    expect(threadTailSpaceHeight(10, 28, 800, 100)).toBe(700);
  });
  it('position fractionnaire : arrondi AU-DESSUS, jamais un fond trop haut', function() {
    expect(threadTailSpaceHeight(1500.4, 28, 800, 1600)).toBe(673);
  });
});

describe('cappedScrollTop', function() {
  it('ne REMONTE jamais la vue : une position déjà plus basse est conservée', function() {
    // Après une édition/régénération le fil est court et la vue vient d'être
    // amenée au fond ; sans cette borne, la naissance de la bulle assistant
    // faisait sauter la vue en arrière pour coller l'ancre en haut.
    expect(cappedScrollTop(1500, 5000, 800, 28, 3000)).toBe(3000);
  });
  it('la position courante ne dépasse jamais le fond', function() {
    // currentTop aberrant (mesure prise avant un raccourcissement du fil) :
    // borné par le fond, jamais rendu tel quel.
    expect(cappedScrollTop(1500, 2000, 800, 28, 9999)).toBe(1200);
  });
  it('sans position courante, le plafond s\'applique tel quel', function() {
    expect(cappedScrollTop(1500, 5000, 800, 28)).toBe(1472);
  });
  it('contenu plus court que le viewport : plafond sans effet, on va au fond (0)', function() {
    // scrollHeight <= clientHeight → il n'y a nulle part où défiler.
    expect(cappedScrollTop(40, 500, 800, 28)).toBe(0);
  });
  it('ancre dans le premier écran : le plafond ne mord pas encore, on suit le fond', function() {
    // fond = 2000-800 = 1200 ; plafond = 300-28 = 272 → c'est le plafond qui
    // gagne dès que l'ancre a dépassé un écran de contenu au-dessus d'elle.
    expect(cappedScrollTop(300, 2000, 800, 28)).toBe(272);
  });
  it('réponse plus haute que l\'écran : on s\'arrête au plafond, pas au fond', function() {
    // fond = 5000-800 = 4200, très en dessous du plafond 1500-28 = 1472.
    expect(cappedScrollTop(1500, 5000, 800, 28)).toBe(1472);
  });
  it('réponse encore courte : le fond est au-dessus du plafond, c\'est lui qui borne', function() {
    // fond = 1000-800 = 200 < plafond 900-28 = 872 → jamais au-delà du fond.
    expect(cappedScrollTop(900, 1000, 800, 28)).toBe(200);
  });
  it('ancre en tête de fil (offsetTop inférieur au padding) : jamais de scrollTop négatif', function() {
    expect(cappedScrollTop(10, 3000, 800, 28)).toBe(0);
  });
  it('padding absent (0 ou omis) : le plafond vaut l\'offsetTop de l\'ancre', function() {
    expect(cappedScrollTop(600, 4000, 800, 0)).toBe(600);
    expect(cappedScrollTop(600, 4000, 800)).toBe(600);
  });
});

describe('viewAtOrBelowScrollCap', function() {
  it('vue posée au plafond par le suivi : on continue à suivre', function() {
    // plafond = 1500-28 = 1472 ; scrollTop arrondi d'une position fractionnaire.
    expect(viewAtOrBelowScrollCap(1500.4, 28, 1472)).toBeTruthy();
  });
  it('vue sous le plafond (le lecteur lit la réponse) : suivi, sans effet de remontée', function() {
    expect(viewAtOrBelowScrollCap(1500, 28, 2600)).toBeTruthy();
  });
  it('vue remontée AU-DESSUS de l\'ancre : on ne ramène pas le lecteur sur son énoncé', function() {
    expect(viewAtOrBelowScrollCap(2611, 28, 0)).toBeFalsy();
    expect(viewAtOrBelowScrollCap(2611, 28, 2000)).toBeFalsy();
  });
  it('tolérance de isAtBottom : quelques pixels au-dessus du plafond comptent encore comme dessus', function() {
    expect(viewAtOrBelowScrollCap(1500, 28, 1472 - AUTOSCROLL_TOLERANCE_PX)).toBeTruthy();
    expect(viewAtOrBelowScrollCap(1500, 28, 1472 - AUTOSCROLL_TOLERANCE_PX - 1)).toBeFalsy();
  });
  it('ancre en tête de fil : plafond à 0, jamais négatif', function() {
    expect(viewAtOrBelowScrollCap(10, 28, 0)).toBeTruthy();
  });
});

describe('questionScrollTop', function() {
  // from, cardTop, cardHeight, clientHeight, padTop, padBottom, scrollHeight
  it('carte sous le bord : descend juste assez pour la montrer entière', function() {
    expect(questionScrollTop(14, 2472, 180, 610, 28, 16, 2668)).toBe(2058);
  });
  it('carte déjà entière à l\'écran : la vue ne bouge pas', function() {
    expect(questionScrollTop(2100, 2472, 180, 610, 28, 16, 3000)).toBe(2100);
  });
  it('carte au-dessus de la vue : remonte jusqu\'à son début', function() {
    expect(questionScrollTop(2600, 2472, 180, 610, 28, 16, 4000)).toBe(2444);
  });
  it('carte plus haute que l\'écran : calée sur son début, d\'où qu\'on vienne', function() {
    expect(questionScrollTop(0, 1000, 1500, 610, 28, 16, 2516)).toBe(972);
    expect(questionScrollTop(1906, 1000, 1500, 610, 28, 16, 2516)).toBe(972);
  });
  it('fil plus court que l\'écran : 0', function() {
    expect(questionScrollTop(0, 100, 180, 610, 28, 16, 610)).toBe(0);
  });
});

describe('wheelDeltaPx', function() {
  it('pixels tels quels, lignes et pages converties, sens gardé', function() {
    expect(wheelDeltaPx(-120, 0, 600)).toBe(-120);
    expect(wheelDeltaPx(3, 1, 600)).toBe(3 * WHEEL_LINE_PX);
    expect(wheelDeltaPx(-1, 2, 600)).toBe(-600);
  });
});

describe('questionCardShown', function() {
  it('entière, ou coupée de moins que la tolérance', function() {
    expect(questionCardShown(300, 200, 0, 600)).toBeTruthy();
    expect(questionCardShown(300, 200, 0, 480)).toBeTruthy();
  });
  it('boutons coupés : pas vue', function() {
    expect(questionCardShown(300, 200, 0, 440)).toBeFalsy();
  });
  it('hors de l\'écran, dessous ou dessus', function() {
    expect(questionCardShown(2472, 180, 14, 610)).toBeFalsy();
    expect(questionCardShown(100, 180, 900, 610)).toBeFalsy();
  });
  it('plus haute que l\'écran : vue dès qu\'elle en occupe la moitié', function() {
    expect(questionCardShown(1000, 1500, 972, 610)).toBeTruthy();
    expect(questionCardShown(1000, 1500, 600, 610)).toBeFalsy();
  });
});

describe('composerBusyPlaceholder', function() {
  // Les phases sont nommées, jamais comptées : quand une nouvelle arrive, ce
  // test dit LAQUELLE manque au lieu d'afficher « 4 !== 5 ». `analyzing` et
  // `pondering` sont les étapes d'APRÈS un tour d'outils (cf. setGenPhase).
  var PHASES = ['waiting', 'reasoning', 'answering', 'tools',
                'analyzing', 'pondering', 'throttled'];

  it('chaque phase émise par main.js a ses libellés', function() {
    for (var i = 0; i < PHASES.length; i++) {
      var list = COMPOSER_PHASE_LABELS[PHASES[i]];
      expect(Array.isArray(list)).toBeTruthy();
      expect(list.length > 0).toBeTruthy();
      for (var j = 0; j < list.length; j++) {
        expect(typeof list[j]).toBe('string');
        expect(list[j].length > 0).toBeTruthy();
      }
    }
  });

  it('la table ne porte QUE des phases que main.js sait produire', function() {
    // Symétrique du test précédent : un libellé orphelin est du texte mort
    // adressé à l'utilisateur, que rien n'affichera jamais.
    var keys = Object.keys(COMPOSER_PHASE_LABELS).sort();
    expect(keys.join(',')).toBe(PHASES.slice().sort().join(','));
  });

  it('les libellés sont deux à deux distincts, TOUTES phases confondues', function() {
    // Un doublon rendrait une étape muette — et, depuis qu'une phase porte
    // plusieurs formulations, il peut naître AU SEIN d'une liste comme ENTRE
    // deux phases : un même texte tiré pour `waiting` et pour `analyzing`
    // effacerait précisément la distinction que ces phases existent pour dire.
    // D'où le balayage à plat plutôt qu'un test par liste.
    var seen = {};
    var dup = '';
    for (var i = 0; i < PHASES.length; i++) {
      var list = COMPOSER_PHASE_LABELS[PHASES[i]];
      for (var j = 0; j < list.length; j++) {
        if (seen[list[j]]) dup = list[j];
        seen[list[j]] = true;
      }
    }
    expect(dup).toBe('');
  });

  it('porte l\'affordance de mise en file quelle que soit la phase ET la formulation', function() {
    // Le suffixe ne dépend pas de l'étape : pendant toute la génération,
    // Entrée ajoute à la file (lot Q). L'oublier sur une seule phase ferait
    // disparaître l'affordance par intermittence — et depuis les variantes,
    // sur une seule FORMULATION, ce qui serait encore plus intermittent :
    // d'où le balayage de chaque variant de chaque phase.
    for (var i = 0; i < PHASES.length; i++) {
      var list = COMPOSER_PHASE_LABELS[PHASES[i]];
      for (var j = 0; j < list.length; j++) {
        var txt = composerBusyPlaceholder(PHASES[i], j);
        expect(txt.indexOf(COMPOSER_QUEUE_HINT) > 0).toBeTruthy();
        expect(txt.indexOf(list[j])).toBe(0);
      }
    }
  });

  it('le variant est ramené modulo la liste : aucun entier ne sort du pool', function() {
    // La fonction est TOTALE par contrat : l'appelant (setGenPhase) tire un
    // entier sans connaître le nombre de formulations, et en ajouter une ne
    // doit périmer aucun tirage en vol.
    var list = COMPOSER_PHASE_LABELS.waiting;
    expect(composerBusyPlaceholder('waiting', list.length)).toBe(composerBusyPlaceholder('waiting', 0));
    expect(composerBusyPlaceholder('waiting', list.length * 7 + 2)).toBe(composerBusyPlaceholder('waiting', 2));
    // Négatif et non entier : produits par aucun chemin connu, mais un
    // placeholder `undefined` serait visible à l'écran, donc on les borne.
    expect(composerBusyPlaceholder('waiting', -1)).toBe(composerBusyPlaceholder('waiting', 1));
    expect(composerBusyPlaceholder('waiting', 1.7)).toBe(composerBusyPlaceholder('waiting', 1));
  });

  it('variant absent ou non fini → la formulation historique', function() {
    // Tout chemin qui ne porte pas de tirage (setSending sans variant, code
    // d'avant les variantes) retombe sur le texte d'origine de la phase.
    var first = COMPOSER_PHASE_LABELS.tools[0];
    expect(composerBusyPlaceholder('tools').indexOf(first)).toBe(0);
    expect(composerBusyPlaceholder('tools', null).indexOf(first)).toBe(0);
    expect(composerBusyPlaceholder('tools', NaN).indexOf(first)).toBe(0);
    expect(composerBusyPlaceholder('tools', Infinity).indexOf(first)).toBe(0);
  });

  it('chaque phase propose plusieurs formulations : sans quoi le tirage est décoratif', function() {
    // Le fait demandé est la VARIATION. Une liste retombée à un seul élément
    // rendrait le tirage silencieusement inopérant pour cette phase — vert
    // partout ailleurs, et pourtant la feature morte sur cette étape.
    for (var i = 0; i < PHASES.length; i++) {
      expect(COMPOSER_PHASE_LABELS[PHASES[i]].length > 1).toBeTruthy();
    }
  });

  it('phase absente ou inconnue → l\'attente, jamais un placeholder vide', function() {
    // On n'appelle cette fonction QUE pendant une génération : rendre '' y
    // laisserait le composer muet alors que le modèle travaille.
    expect(composerBusyPlaceholder()).toBe(composerBusyPlaceholder('waiting'));
    expect(composerBusyPlaceholder('zzz')).toBe(composerBusyPlaceholder('waiting'));
    expect(composerBusyPlaceholder(null)).toBe(composerBusyPlaceholder('waiting'));
  });

  it('le texte d\'attente est bien celui d\'avant les phases', function() {
    // Non-régression sur le libellé historique du mode file (lot Q).
    expect(composerBusyPlaceholder('waiting', 0)).toBe('Le modèle travaille — Entrée ajoute à la file…');
  });
});

// Le but de la suite d'appels (lot AW) se suffixe aux SEULES étapes d'outils,
// réflexion d'après-outils comprise : après, il décrirait un travail fini.
describe('composerBusyPlaceholder : but de la suite d\'appels', function() {
  it('étapes tools et analyzing → suffixé avant l\'indication de file', function() {
    expect(composerBusyPlaceholder('tools', 0, 'Comparer')).toBe(COMPOSER_PHASE_LABELS.tools[0] + ' · Comparer' + COMPOSER_QUEUE_HINT);
    expect(composerBusyPlaceholder('analyzing', 0, 'Comparer')).toContain(' · Comparer');
    expect(composerBusyPlaceholder('pondering', 0, 'Comparer')).toContain(' · Comparer');
  });
  it('autres étapes, ou pas de but → inchangé', function() {
    expect(composerBusyPlaceholder('answering', 0, 'Comparer')).toBe(composerBusyPlaceholder('answering', 0));
    expect(composerBusyPlaceholder('reasoning', 0, 'Comparer')).toBe(composerBusyPlaceholder('reasoning', 0));
    expect(composerBusyPlaceholder('tools', 0, null)).toBe(COMPOSER_PHASE_LABELS.tools[0] + COMPOSER_QUEUE_HINT);
  });
});

describe('isServedProtocol (pwa)', function() {
  it('http et https : page servie', function() {
    expect(isServedProtocol('http:')).toBe(true);
    expect(isServedProtocol('https:')).toBe(true);
  });
  it('file:// et le reste : non', function() {
    expect(isServedProtocol('file:')).toBe(false);
    expect(isServedProtocol('')).toBe(false);
    expect(isServedProtocol(undefined)).toBe(false);
  });
});

describe('isNewAppWindowShortcut (pwa)', function() {
  const ctrlN = { key: 'n', ctrlKey: true };
  it('Ctrl+N dans la fenêtre installée, hors macOS : oui', function() {
    expect(isNewAppWindowShortcut(ctrlN, true, false)).toBe(true);
    expect(isNewAppWindowShortcut({ key: 'N', ctrlKey: true }, true, false)).toBe(true);
  });
  it('onglet, file:// ou macOS : la touche reste au navigateur ou au système', function() {
    expect(isNewAppWindowShortcut(ctrlN, false, false)).toBe(false);
    expect(isNewAppWindowShortcut(ctrlN, true, true)).toBe(false);
  });
  it('autre modificateur, répétition ou autre touche : non', function() {
    expect(isNewAppWindowShortcut({ key: 'n', ctrlKey: true, shiftKey: true }, true, false)).toBe(false);
    expect(isNewAppWindowShortcut({ key: 'n', ctrlKey: true, altKey: true }, true, false)).toBe(false);
    expect(isNewAppWindowShortcut({ key: 'n', ctrlKey: true, metaKey: true }, true, false)).toBe(false);
    expect(isNewAppWindowShortcut({ key: 'n', ctrlKey: true, repeat: true }, true, false)).toBe(false);
    expect(isNewAppWindowShortcut({ key: 'n' }, true, false)).toBe(false);
    expect(isNewAppWindowShortcut({ key: 'k', ctrlKey: true }, true, false)).toBe(false);
  });
});

describe('shouldCheckVersion (pwa)', function() {
  it('jamais en file:// ni hors build', function() {
    expect(shouldCheckVersion(false, 'abc', 0, 1000, 120000)).toBe(false);
    expect(shouldCheckVersion(true, '', 0, 1000, 120000)).toBe(false);
  });
  it('première lecture immédiate, puis au plus une par intervalle', function() {
    expect(shouldCheckVersion(true, 'abc', 0, 1000, 120000)).toBe(true);
    expect(shouldCheckVersion(true, 'abc', 1000, 1000 + 119999, 120000)).toBe(false);
    expect(shouldCheckVersion(true, 'abc', 1000, 1000 + 120000, 120000)).toBe(true);
  });
});

describe('servedNewerBuild (pwa)', function() {
  it('empreinte servie différente : nouvelle version', function() {
    expect(servedNewerBuild('aaa', { build: 'bbb' })).toBe('bbb');
  });
  it('même empreinte : rien', function() {
    expect(servedNewerBuild('aaa', { build: 'aaa' })).toBe('');
  });
  it('forme inattendue ou build local inconnu : rien', function() {
    expect(servedNewerBuild('aaa', null)).toBe('');
    expect(servedNewerBuild('aaa', { build: 3 })).toBe('');
    expect(servedNewerBuild('aaa', { build: '  ' })).toBe('');
    expect(servedNewerBuild('', { build: 'bbb' })).toBe('');
  });
});

describe('reloadBlockReason (pwa)', function() {
  it('rien en cours : rechargement permis', function() {
    expect(reloadBlockReason({ generating: 0, queued: 0, draft: false, attachments: 0 })).toBe('');
  });
  it('génération (réponse, agent ou compaction) : refus qui le dit', function() {
    expect(reloadBlockReason({ generating: 1, queued: 0, draft: false, attachments: 0 })).toContain('Génération en cours');
  });
  it('file d\'interjections : refus qui le dit', function() {
    expect(reloadBlockReason({ generating: 0, queued: 2, draft: false, attachments: 0 })).toContain('file');
  });
  it('brouillon ou pièce jointe en attente : refus qui le dit', function() {
    expect(reloadBlockReason({ generating: 0, queued: 0, draft: true, attachments: 0 })).toContain('rédaction');
    expect(reloadBlockReason({ generating: 0, queued: 0, draft: false, attachments: 1 })).toContain('rédaction');
    expect(reloadBlockReason({ draft: false, attachments: 0, annotations: 1 })).toContain('rédaction');
  });
});

describe('servedAppCandidates (pwa)', function() {
  it('origines http(s) des serveurs MCP, suffixées de /app/, dédoublonnées', function() {
    var c = servedAppCandidates([
      { url: 'http://127.0.0.1:8765/mcp' }, { url: 'http://127.0.0.1:8765/mcp/' },
      { url: 'https://mcp.example.net/mcp' }]);
    expect(c.length).toBe(2);
    expect(c[0]).toBe('http://127.0.0.1:8765/app/');
    expect(c[1]).toBe('https://mcp.example.net/app/');
  });
  it('URL invalide, absente ou non http(s) : ignorée', function() {
    expect(servedAppCandidates([{ url: 'pas une url' }, {}, { url: 'file:///x' }, null]).length).toBe(0);
    expect(servedAppCandidates(undefined).length).toBe(0);
  });
});

describe('installSurfaceState (pwa)', function() {
  var base = { served: true, secure: true, standalone: false, installed: false, canPrompt: false, servedUrl: '' };
  function st(o) { return installSurfaceState(Object.assign({}, base, o)); }
  it('servi, invite d\'installation disponible : bouton', function() {
    var s = st({ canPrompt: true });
    expect(s.install).toBe(true);
    expect(s.openServed).toBe(false);
  });
  it('servi sans invite : ligne qui dit comment faire, pas de bouton', function() {
    var s = st({});
    expect(s.install).toBe(false);
    expect(s.hint).toContain('Ajouter au Dock');
  });
  it('fenêtre installée ou installation faite : bouton masqué', function() {
    expect(st({ standalone: true, canPrompt: true }).install).toBe(false);
    expect(st({ installed: true, canPrompt: true }).install).toBe(false);
  });
  it('contexte non sécurisé : le dit, pas de bouton', function() {
    var s = st({ secure: false, canPrompt: true });
    expect(s.install).toBe(false);
    expect(s.hint).toContain('connexion sécurisée');
  });
  it('file:// avec version servie trouvée : la nomme et propose de l\'ouvrir', function() {
    var s = st({ served: false, servedUrl: 'http://127.0.0.1:8765/app/' });
    expect(s.openServed).toBe(true);
    expect(s.install).toBe(false);
    expect(s.hint).toContain('http://127.0.0.1:8765/app/');
  });
  it('file:// sans version servie : explique, aucun bouton', function() {
    var s = st({ served: false, canPrompt: true });
    expect(s.openServed).toBe(false);
    expect(s.install).toBe(false);
    expect(s.hint).toContain('miaou_dist');
  });
});

describe('documentTitleFor', function() {
  it('onglet : titre suffixé du nom de l\'appli', function() {
    expect(documentTitleFor('Migration Postgres', false)).toBe('Migration Postgres — MIAOU');
  });
  it('fenêtre installée : titre nu (le navigateur préfixe déjà le nom)', function() {
    expect(documentTitleFor('Migration Postgres', true)).toBe('Migration Postgres');
  });
  it('sans titre : « MIAOU » nu dans les deux cas', function() {
    expect(documentTitleFor('  ', false)).toBe('MIAOU');
    expect(documentTitleFor('', true)).toBe('MIAOU');
  });
});

describe('userBodyOverflows (repli des bulles utilisateur)', function() {
  it('cinq lignes pleines tiennent, sans bascule', function() {
    expect(userBodyOverflows(5 * 21.6, 5, 21.6)).toBe(false);
  });
  it('une demi-ligne de dépassement (marges, jambages) ne replie pas', function() {
    expect(userBodyOverflows(5 * 21.6 + 10, 5, 21.6)).toBe(false);
  });
  it('une sixième ligne replie', function() {
    expect(userBodyOverflows(6 * 21.6, 5, 21.6)).toBe(true);
  });
  it('borne illisible : jamais replié (un contenu coupé sans bascule serait illisible)', function() {
    expect(userBodyOverflows(1000, NaN, 21.6)).toBe(false);
    expect(userBodyOverflows(1000, 5, 0)).toBe(false);
  });
});

describe('userPromptSpacesHint (mention sous le prompt système utilisateur)', function() {
  it('aucun Espace exclu : inclus partout, possibilité annoncée', function() {
    var h = userPromptSpacesHint([]);
    expect(h).toContain('tous les espaces');
    expect(h).toContain('sauf Général');
  });
  it('un Espace exclu : nommé, accord au singulier', function() {
    var h = userPromptSpacesHint(['Perso']);
    expect(h).toContain('« Perso »');
    expect(h).toContain('qui s\'en passe (');
    expect(h).toContain('sa page');
  });
  it('plusieurs Espaces exclus : liste en « et », accord au pluriel', function() {
    var h = userPromptSpacesHint(['A', 'B', 'C']);
    expect(h).toContain('« A », « B » et « C »');
    expect(h).toContain('qui s\'en passent');
    expect(h).toContain('leur page');
  });
});
