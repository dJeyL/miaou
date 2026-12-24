/* ── file-view.js ────────────────────────────────────────────────────────────
   Lecture d'un fichier sans le télécharger : onglet « Lecture » du volet
   (dock.js), ouvert depuis une carte de la bibliothèque, une pièce jointe ou un
   lien [file_ref:…]. Lecture seule. Markdown mis en forme, autre texte en bloc
   de code ; une image va à la visionneuse plein écran, jamais ici.
   `fileViewMode` est LE prédicat de ce qui se consulte : tout œil affiché, et
   toute ouverture, passe par lui.
   ────────────────────────────────────────────────────────────────────────── */

// Au-delà, rien n'est consultable : le navigateur peinerait à mettre en page.
const FILE_VIEW_MAX_BYTES = 5 * 1024 * 1024;
// Au-delà, texte brut : ni mise en forme ni coloration, qui figent l'onglet.
const FILE_VIEW_RICH_MAX_BYTES = 512 * 1024;

// Images que tous les navigateurs ne décodent pas : téléchargement seul.
const FILE_VIEW_IMAGE_EXCLUDED = ['image/tiff', 'image/heic', 'image/heif'];

// Extension → grammaire Prism. Liste fermée : une extension inconnue passe en
// texte, sans requête au CDN pour une grammaire qui n'existe pas.
const FILE_VIEW_LANGS = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', jsx: 'jsx', tsx: 'tsx',
  json: 'json', jsonc: 'json', py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java',
  c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', php: 'php', swift: 'swift', kt: 'kotlin',
  sh: 'bash', bash: 'bash', zsh: 'bash', sql: 'sql', css: 'css', scss: 'scss', html: 'html', htm: 'html',
  vue: 'html', xml: 'xml', drawio: 'xml', yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini',
  tcl: 'tcl', diff: 'diff', patch: 'diff', md: 'markdown', markdown: 'markdown',
};

function _fileExt(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}

// 'image' | 'markdown' | 'text', ou null : rien à montrer, on télécharge. Le
// texte se reconnaît au contenu (bytesLookLikeText), pas à l'extension. Pure.
function fileViewMode(record) {
  if (!record || !record.data) return null;
  const mime = String(record.mime || '').toLowerCase().split(';')[0].trim();
  if (mime.indexOf('image/') === 0) return FILE_VIEW_IMAGE_EXCLUDED.indexOf(mime) >= 0 ? null : 'image';
  if (record.data.byteLength > FILE_VIEW_MAX_BYTES) return null;
  if (record.class !== 'inline' && !bytesLookLikeText(record.data)) return null;
  const ext = _fileExt(record.name);
  return ext === 'md' || ext === 'markdown' || mime === 'text/markdown' ? 'markdown' : 'text';
}

// Se lit dans l'onglet (par opposition à la visionneuse d'images). Pure.
function fileOpensInReader(record) {
  const mode = fileViewMode(record);
  return mode === 'markdown' || mode === 'text';
}

// Grammaire du bloc de code. Repli sur le mime pour un nom sans extension. Pure.
function fileViewLang(name, mime) {
  return FILE_VIEW_LANGS[_fileExt(name)] || FILE_VIEW_LANGS[mimeExt(mime)] || 'text';
}

// Sépare l'en-tête YAML d'un Markdown : rendu tel quel, il deviendrait un filet
// suivi d'un titre. Rend { front, body }, front null s'il n'y en a pas. Pure.
function splitMdFrontMatter(md) {
  const src = String(md == null ? '' : md).replace(/^\uFEFF/, '');
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  return m ? { front: m[1], body: src.slice(m[0].length) } : { front: null, body: src };
}

// Ancre d'un titre, à la manière des forges : « ## Mise en route » → mise-en-route. Pure.
function mdHeadingSlug(text) {
  return String(text || '').trim().toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
}

// Adresse qui ne mène nulle part depuis MIAOU : un fichier ne dit pas d'où il
// vient, ses chemins relatifs ne désignent rien. Pure.
function isRelativeDocUrl(url) {
  const u = String(url || '').trim();
  return !!u && u.charAt(0) !== '#' && u.indexOf('//') !== 0 && !/^[a-z][a-z0-9+.-]*:/i.test(u);
}

// ── État ────────────────────────────────────────────────────────────────────
// Fichier ouvert, ou null. `spaceId` OU `convId` : la portée hors de laquelle il
// se ferme. `source` : Markdown montré en source.
let _fileView = null;

// Ouvre un record : onglet, visionneuse d'images, ou téléchargement.
function openFileView(record) {
  const mode = fileViewMode(record);
  if (mode === 'image') { openImageRecordLightbox(record); return; }
  if (!mode) {
    downloadFile(resourceDownloadName(record.name, record.mime), record.data, record.mime || 'application/octet-stream');
    return;
  }
  const library = record.kind === 'library';
  _fileView = {
    id: record.id,
    spaceId: library ? record.spaceId : null,
    convId: library ? null : currentConvId,
    source: false,
  };
  renderFileView(record);
  openDock('file');
}

function fileViewOpen() { return !!_fileView; }
function forgetFileView() { _fileView = null; }

// Ferme la lecture seule, sans toucher à un autre onglet ouvert.
function closeFileView() {
  if (!_fileView) return;
  _fileView = null;
  if (_dockTab === 'file') closeDock(); else syncDock();
}

// Changement d'Espace : un fichier de bibliothèque ne suit pas (piège 18).
function syncFileViewSpace() {
  if (_fileView && _fileView.spaceId && _fileView.spaceId !== activeSpaceId) closeFileView();
}

// Des records ont été écrits ou supprimés, ici ou dans un autre onglet : relit
// celui qu'on affiche. Supprimé ou devenu illisible, il se ferme.
async function refreshFileView(ids) {
  const view = _fileView;
  if (!view || (ids || []).indexOf(view.id) < 0) return;
  let record;
  try { record = await getResource(view.id); } catch (e) { return; }
  if (_fileView !== view) return;   // autre fichier ouvert pendant la lecture
  if (!fileOpensInReader(record)) { closeFileView(); return; }
  // Une description refaite n'est pas un changement de ce qu'on lit.
  if (record.sha256 === view.sha && record.name === view.name) return;
  renderFileView(record, true);
}

// ── Rendu ───────────────────────────────────────────────────────────────────

function _fileViewScroller() {
  return document.querySelector('#file-view .file-view-scroll.is-source pre > code') ||
    document.querySelector('#file-view .file-view-scroll');
}

function renderFileView(record, keepScroll) {
  const root = $('file-view');
  const view = _fileView;
  if (!root || !view) return;
  const old = keepScroll ? _fileViewScroller() : null;
  const top = old ? old.scrollTop : 0;
  view.sha = record.sha256;
  view.name = record.name;
  const mode = fileViewMode(record);
  const text = utf8Decode(record.data);
  const rich = record.data.byteLength <= FILE_VIEW_RICH_MAX_BYTES;
  const formatted = mode === 'markdown' && rich && !view.source;

  root.replaceChildren(_fileViewHead(record, mode === 'markdown' && rich));
  const box = document.createElement('div');
  box.className = 'file-view-scroll';
  root.appendChild(box);
  if (!text) {
    const n = document.createElement('div');
    n.className = 'inspect-note';
    n.textContent = 'Fichier vide.';
    box.appendChild(n);
  } else if (formatted) {
    _renderMdDocument(box, text);
  } else {
    const lang = rich ? fileViewLang(record.name, record.mime) : 'text';
    box.classList.add('is-source');
    // Texte sans grammaire (notes, journal) : les longues lignes reviennent.
    box.classList.toggle('is-plain', lang === 'text' || lang === 'markdown');
    _inspectCodeBlock(box, text, lang, record.name);
  }
  const scroller = _fileViewScroller();
  if (scroller) scroller.scrollTop = top;
}

// En-tête : nom, faits, bascule d'un Markdown, téléchargement.
function _fileViewHead(record, toggle) {
  const head = document.createElement('div');
  head.className = 'file-view-head';
  const main = document.createElement('div');
  main.className = 'file-view-id';
  const name = document.createElement('div');
  name.className = 'file-view-name';
  name.textContent = record.name || 'Fichier';
  setTip(name, record.name || '');
  const meta = document.createElement('div');
  meta.className = 'mem-sub';
  meta.textContent = [libraryFileTypeLabel(record.mime), humanSize(record.data.byteLength)].filter(Boolean).join(' · ');
  main.append(name, meta);
  head.appendChild(main);
  if (toggle) {
    const group = document.createElement('div');
    group.className = 'seg-group';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Affichage du fichier');
    [['Mis en forme', false], ['Source', true]].forEach(([label, source]) => {
      const b = document.createElement('button');
      const on = _fileView.source === source;
      b.type = 'button';
      b.className = 'seg' + (on ? ' active' : '');
      b.textContent = label;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', () => {
        if (_fileView.source === source) return;
        _fileView.source = source;
        renderFileView(record);
        $('file-view').querySelector('.seg.active').focus();
      });
      group.appendChild(b);
    });
    head.appendChild(group);
  }
  const dl = document.createElement('button');
  dl.type = 'button';
  dl.className = 'mem-dl';
  dl.innerHTML = ICON_DOWNLOAD;   // SVG statique author-controlled uniquement
  setTip(dl, 'Télécharger');
  dl.addEventListener('click', () => downloadFile(
    resourceDownloadName(record.name, record.mime), record.data, record.mime || 'application/octet-stream'));
  head.appendChild(dl);
  return head;
}

// Un Markdown lu comme un DOCUMENT (mdDocumentHtml, export.js : retours simples
// réenroulés, sortie sanitisée), avec les blocs de code et diagrammes du fil.
function _renderMdDocument(box, text) {
  const parts = splitMdFrontMatter(text);
  if (parts.front) _inspectCodeBlock(box, parts.front, 'yaml');
  const body = document.createElement('div');
  body.className = 'body';
  // Préparé dans un <template>, inerte : posé directement, le navigateur
  // demanderait les images relatives avant qu'on les retire.
  const tpl = document.createElement('template');
  tpl.innerHTML = mdDocumentHtml(parts.body);
  const doc = tpl.content;
  doc.querySelectorAll('a[href]').forEach(a => {
    if (isRelativeDocUrl(a.getAttribute('href'))) { a.removeAttribute('href'); a.removeAttribute('target'); }
  });
  doc.querySelectorAll('img').forEach(img => {
    if (isRelativeDocUrl(img.getAttribute('src'))) img.replaceWith('[image\u00a0: ' + (img.alt || img.getAttribute('src')) + ']');
  });
  body.appendChild(doc);
  box.appendChild(body);
  // Sommaire du document : défile dans l'onglet, sans toucher à l'adresse de la page.
  body.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    let slug = a.getAttribute('href').slice(1);
    try { slug = decodeURIComponent(slug); } catch (err) { /* ancre mal encodée : telle quelle */ }
    const target = Array.from(body.querySelectorAll('h1, h2, h3, h4, h5, h6'))
      .find(h => mdHeadingSlug(h.textContent) === slug.toLowerCase());
    if (target) target.scrollIntoView({ block: 'start', behavior: motionReduced() ? 'auto' : 'smooth' });
  });
  decoratePre(box);
  highlightUnder(body);
  renderMermaidUnder(body);   // fire-and-forget
}
