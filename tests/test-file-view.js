// file-view.js : ce qui se consulte sans téléchargement, et le découpage d'un Markdown.
describe('fileViewMode', function() {
  function rec(name, mime, text, cls) {
    return { name: name, mime: mime, class: cls || 'binary', data: utf8Encode(text) };
  }
  it('texte reconnu au contenu, sans extension ni mime', function() {
    expect(fileViewMode(rec('LICENSE', '', 'MIT'))).toBe('text');
    expect(fileViewMode(rec('regle.tcl', 'application/octet-stream', 'when X {}'))).toBe('text');
  });
  it('Markdown par le nom ou par le mime', function() {
    expect(fileViewMode(rec('Notes.MD', 'text/plain', '# A'))).toBe('markdown');
    expect(fileViewMode(rec('notes', 'text/markdown', '# A', 'inline'))).toBe('markdown');
  });
  it('un nom en .md ne suffit pas : octets binaires, rien', function() {
    expect(fileViewMode({ name: 'a.md', mime: 'text/markdown', class: 'binary', data: new Uint8Array([0, 1]).buffer })).toBe(null);
  });
  it('images, SVG compris ; pas celles que peu de navigateurs décodent', function() {
    expect(fileViewMode(rec('a.png', 'image/png', 'x'))).toBe('image');
    expect(fileViewMode(rec('a.svg', 'image/svg+xml', '<svg/>'))).toBe('image');
    expect(fileViewMode(rec('a.heic', 'image/heic', 'x'))).toBe(null);
  });
  it('PDF, zip, octets absents : rien', function() {
    expect(fileViewMode(rec('a.pdf', 'application/pdf', '%PDF-1.4 ascii'))).toBe(null);
    expect(fileViewMode({ name: 'a.zip', mime: 'application/zip', class: 'binary', data: new Uint8Array([0x50, 0x4B, 3, 4, 0]).buffer })).toBe(null);
    expect(fileViewMode({ name: 'a.txt', mime: 'text/plain' })).toBe(null);
    expect(fileViewMode(null)).toBe(null);
  });
  it('plafond : à la limite oui, un octet au-delà non', function() {
    expect(fileViewMode({ name: 'a.log', mime: '', class: 'inline', data: { byteLength: FILE_VIEW_MAX_BYTES } })).toBe('text');
    expect(fileViewMode({ name: 'a.log', mime: '', class: 'inline', data: { byteLength: FILE_VIEW_MAX_BYTES + 1 } })).toBe(null);
  });
  it('fileOpensInReader : le texte oui, l\'image non', function() {
    expect(fileOpensInReader(rec('a.txt', '', 'x'))).toBe(true);
    expect(fileOpensInReader(rec('a.png', 'image/png', 'x'))).toBe(false);
    expect(fileOpensInReader(null)).toBe(false);
  });
});

describe('fileViewLang', function() {
  it('extension, sinon mime, sinon texte', function() {
    expect(fileViewLang('a.py', '')).toBe('python');
    expect(fileViewLang('Page.HTML', '')).toBe('html');
    expect(fileViewLang('donnees', 'application/json')).toBe('json');
    expect(fileViewLang('serveur.conf', 'text/plain')).toBe('text');
  });
});

describe('splitMdFrontMatter', function() {
  it('en-tête séparé du corps, CRLF et BOM compris', function() {
    var r = splitMdFrontMatter('\uFEFF---\r\ntitle: A\r\n---\r\n# Corps');
    expect(r.front).toBe('title: A');
    expect(r.body).toBe('# Corps');
  });
  it('un filet plus bas n\'est pas un en-tête', function() {
    var r = splitMdFrontMatter('Texte\n\n---\n\nSuite\n\n---\n');
    expect(r.front).toBe(null);
    expect(r.body).toBe('Texte\n\n---\n\nSuite\n\n---\n');
  });
});

describe('mdHeadingSlug et isRelativeDocUrl', function() {
  it('ancre d\'un titre, accents gardés', function() {
    expect(mdHeadingSlug('Mise en route')).toBe('mise-en-route');
    expect(mdHeadingSlug('L\'été : `bilan`')).toBe('lété--bilan');
  });
  it('relatif : oui ; ancre, schéma, hôte : non', function() {
    expect(isRelativeDocUrl('docs/a.md')).toBe(true);
    expect(isRelativeDocUrl('/a.md')).toBe(true);
    expect(isRelativeDocUrl('#titre')).toBe(false);
    expect(isRelativeDocUrl('https://example.org')).toBe(false);
    expect(isRelativeDocUrl('//example.org/a')).toBe(false);
    expect(isRelativeDocUrl('mailto:a@example.org')).toBe(false);
    expect(isRelativeDocUrl('')).toBe(false);
  });
});
