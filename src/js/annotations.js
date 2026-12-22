/* ── annotations.js ──────────────────────────────────────────────────────────
   Annotations : sélectionner un passage d'une réponse, le commenter, tout envoyer
   avec le message suivant. En attente : en mémoire, par conversation. Envoyées :
   champ `quotes` du message utilisateur, `content` portant le bloc lu par le
   modèle et `displayText` le seul texte tapé. Spécification : docs/annotations.md.
   ────────────────────────────────────────────────────────────────────────── */

// Au-delà, le milieu du passage est retiré : le modèle a la réponse entière dans
// le fil, les deux bouts suffisent à la situer.
const ANNOTATION_MAX_CHARS = 1500;
const ANNOTATION_HEAD_CHARS = 1000;
const ANNOTATION_TAIL_CHARS = 400;
const ANNOTATION_CUT_MARK = ' […] ';
const ANNOTATION_SETTLE_MS = 180;      // la sélection a fini de bouger
const ANNOTATE_BTN_GAP = 8;

const _annotations = new Map();        // convId → [{ id, text, cut, comment }]
let _annotateTarget = null;            // { convId, passage, range } : ce que le bouton commenterait
let _annotateTimer = 0;
let _annotateMouseDown = false;        // sélection à la souris en cours
let _annotatePressing = false;         // doigt ou souris sur le bouton : la sélection peut tomber avant le clic

// ── Purs ────────────────────────────────────────────────────────────────────

// Texte sélectionné → { text, cut }, ou null s'il n'y a rien à citer.
function annotationPassage(raw) {
  const text = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return null;
  if (text.length <= ANNOTATION_MAX_CHARS) return { text: text, cut: false };
  // Jamais une moitié de caractère (paire de substitution) au bord de la coupe.
  const head = text.slice(0, ANNOTATION_HEAD_CHARS).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  const tail = text.slice(-ANNOTATION_TAIL_CHARS).replace(/^[\uDC00-\uDFFF]/, '').trimStart();
  return { text: head + ANNOTATION_CUT_MARK + tail, cut: true };
}

function quoteBlockLines(text) {
  return String(text == null ? '' : text).split('\n').map(function(l) { return l ? '> ' + l : '>'; }).join('\n');
}

// Ce que le modèle reçoit : le bloc, puis le texte (skill comprise). Stocké tel
// quel dans `content`, donc identique d'un tour à l'autre.
function annotatedContent(quotes, text) {
  if (!quotes || !quotes.length) return text;
  const parts = quotes.map(function(q, i) {
    const n = quotes.length > 1 ? ' ' + (i + 1) : '';
    return 'Passage' + n + ' :\n' + quoteBlockLines(q.text) + (q.comment ? '\nCommentaire' + n + ' : ' + q.comment : '');
  });
  const cut = quotes.some(function(q) { return q.cut; }) ? ' « […] » marque une coupe dans un passage long.' : '';
  return '<miaou_annotations>\nL\'utilisateur a sélectionné ' + (quotes.length > 1 ? 'des passages' : 'un passage') +
    ' de tes réponses. Le texte cité est celui affiché à l\'écran, sans sa mise en forme.' + cut + '\n\n' +
    parts.join('\n\n') + '\n</miaou_annotations>' + (text ? '\n\n' + text : '');
}

// Un message sans texte ne part que si au moins un passage est commenté : des
// citations seules ne demandent rien.
function quotesStandAlone(quotes) {
  return (quotes || []).some(function(q) { return !!(q && q.comment); });
}

// Forme lisible hors de MIAOU : export Markdown, copie, résumé.
function quotesMarkdown(quotes) {
  return (quotes || []).map(function(q) {
    return quoteBlockLines(q.text) + (q.comment ? '\n\n' + q.comment : '');
  }).join('\n\n');
}
function withQuotesMarkdown(m, text) {
  const md = quotesMarkdown(m && m.quotes);
  return md ? md + (text ? '\n\n' + text : '') : text;
}

// Ce que l'utilisateur a TAPÉ : ses commentaires, puis son message. Pour les
// recherches, où le passage cité répondrait à la place de la réponse d'origine.
function userTypedText(m) {
  const own = m.displayText != null ? m.displayText : m.content;
  if (!m.quotes || !m.quotes.length) return own;
  return m.quotes.map(function(q) { return q.comment; }).concat(own).filter(Boolean).join('\n\n');
}

// Bloc d'une bulle envoyée, à l'écran comme dans l'export HTML. `escHtml` est
// impératif : le passage vient du MODÈLE (piège 21).
function quotesHtml(quotes) {
  if (!quotes || !quotes.length) return '';
  return '<div class="msg-quotes">' + quotes.map(function(q) {
    return '<div class="msg-quote"><div class="msg-quote-text">' + escHtml(q.text) + '</div>' +
      (q.comment ? '<div class="msg-quote-comment">' + escHtml(q.comment) + '</div>' : '') + '</div>';
  }).join('') + '</div>';
}

// ── État ────────────────────────────────────────────────────────────────────

function annotationsFor(convId) { return (convId && _annotations.get(convId)) || []; }

function dropAnnotations(convId) { _annotations.delete(convId); }

// Conversations encore là seulement : supprimée depuis un autre onglet, la sienne
// ne doit pas bloquer un rechargement.
function annotationsPending() {
  let n = 0;
  _annotations.forEach(function(list, id) { if (loadConversation(id)) n += list.length; });
  return n;
}

// Forme portée par le message, sans l'id ni le blanc autour du commentaire.
function annotationQuotes(items) {
  return (items || []).map(function(it) {
    const q = { text: it.text, comment: String(it.comment || '').trim() };
    if (it.cut) q.cut = true;
    return q;
  });
}

// À l'envoi : rend les citations du message et vide l'attente, d'un trait.
function takeAnnotations(convId) {
  const quotes = annotationQuotes(annotationsFor(convId));
  dropAnnotations(convId);
  renderAnnotationRail();
  return quotes;
}

function addAnnotation(convId, passage) {
  const item = {
    id: 'an-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    text: passage.text, cut: passage.cut, comment: '',
  };
  _annotations.set(convId, annotationsFor(convId).concat(item));
  return item;
}

function removeAnnotation(id) {
  const rest = annotationsFor(currentConvId).filter(function(it) { return it.id !== id; });
  if (rest.length) _annotations.set(currentConvId, rest); else dropAnnotations(currentConvId);
  clearComposerError();
  const chip = annotationChip(id);
  if (!chip || motionReduced()) { renderAnnotationRail(); return; }
  chip.classList.add('ann-leaving');
  let done = false;
  const fin = function() { if (done) return; done = true; renderAnnotationRail(); };
  chip.addEventListener('transitionend', fin, { once: true });
  setTimeout(fin, 400);   // onglet masqué : `transitionend` ne vient pas
}

// ── Puces ───────────────────────────────────────────────────────────────────

function annotationChip(id) {
  const chips = $('ann-chips');
  return chips ? Array.from(chips.children).find(function(el) { return el.dataset.annId === id; }) || null : null;
}

// Montre l'attente de la conversation AFFICHÉE. N'ajoute que les puces absentes :
// recréer celle où l'on tape lui ferait perdre le curseur.
function renderAnnotationRail() {
  const rail = $('ann-rail');
  const chips = $('ann-chips');
  if (!rail || !chips) return;
  const items = annotationsFor(currentConvId);
  const ids = items.map(function(it) { return it.id; });
  Array.from(chips.children).forEach(function(el) { if (ids.indexOf(el.dataset.annId) < 0) el.remove(); });
  items.forEach(function(it) { if (!annotationChip(it.id)) chips.appendChild(buildAnnotationChip(it)); });
  rail.hidden = !items.length;
  $('ann-caption').textContent = items.length > 1
    ? items.length + ' passages cités, envoyés avec le prochain message'
    : 'Passage cité, envoyé avec le prochain message';
  // La hauteur se mesure une fois la puce affichée (retour sur la conversation).
  if (items.length) Array.from(chips.querySelectorAll('textarea')).forEach(function(ta) { autoGrow(ta); });
}

function buildAnnotationChip(item) {
  const el = document.createElement('div');
  el.className = 'ann-chip';
  el.dataset.annId = item.id;
  const main = document.createElement('div');
  main.className = 'ann-main';
  const text = document.createElement('div');
  text.className = 'ann-text';
  text.textContent = item.text;
  const ta = document.createElement('textarea');
  ta.className = 'ann-comment';
  ta.rows = 1;
  ta.placeholder = 'Commentaire (facultatif)';
  ta.setAttribute('aria-label', 'Commentaire sur ce passage');
  ta.value = item.comment;
  ta.addEventListener('input', function() { item.comment = ta.value; autoGrow(ta); clearComposerError(); });
  ta.addEventListener('keydown', function(e) {
    const enter = e.key === 'Enter' && !e.shiftKey && !e.isComposing;
    if (!enter && e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    $('composer-text').focus();
  });
  main.append(text, ta);
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'ann-x';
  x.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  setTip(x, 'Retirer ce passage');
  x.onclick = function() { removeAnnotation(item.id); };
  el.append(main, x);
  return el;
}

// ── Sélection dans une réponse ──────────────────────────────────────────────

// Corps de réponse du fil qui contient `node`, ou null. Un message d'erreur n'en
// est pas un ; les réponses de l'aparté sont hors de `#thread`.
function annotatableBodyOf(node) {
  const el = node && (node.nodeType === 1 ? node : node.parentElement);
  const body = el && el.closest('#thread > .msg.assistant > .body');
  return body && !body.classList.contains('msg-error') ? body : null;
}

// La sélection tient-elle dans UNE réponse ? Un triple clic finit au début de
// l'élément suivant, donc hors du corps : accepté tant que ce qui dépasse est
// vide de texte.
function annotationTargetFromSelection() {
  const sel = window.getSelection();
  if (!currentConvId || isComposerReadonly() || !sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const body = annotatableBodyOf(range.startContainer) || annotatableBodyOf(range.endContainer);
  if (!body) return null;
  const inside = document.createRange();
  inside.selectNodeContents(body);
  if (range.compareBoundaryPoints(Range.START_TO_START, inside) > 0) inside.setStart(range.startContainer, range.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, inside) < 0) inside.setEnd(range.endContainer, range.endOffset);
  if (inside.toString().trim() !== range.toString().trim()) return null;
  const passage = annotationPassage(sel.toString());
  return passage ? { convId: currentConvId, passage: passage, range: inside } : null;
}

function hideAnnotateButton() {
  _annotateTarget = null;
  const btn = $('annotate-btn');
  if (btn) btn.classList.remove('show');
}

function syncAnnotateButton() {
  if (_annotateMouseDown || _annotatePressing) return;
  _annotateTarget = annotationTargetFromSelection();
  if (!_annotateTarget) { hideAnnotateButton(); return; }
  placeAnnotateButton();
}

// Sous la fin du passage : sur un écran tactile, le menu du système occupe le
// dessus. Borné à la zone du fil ; masqué quand le passage en est sorti.
function placeAnnotateButton() {
  const btn = $('annotate-btn');
  if (!btn || !_annotateTarget) return;
  const rects = Array.from(_annotateTarget.range.getClientRects()).filter(function(r) { return r.width && r.height; });
  const view = $('messages').getBoundingClientRect();
  const last = rects[rects.length - 1];
  if (!last || last.bottom < view.top || rects[0].top > view.bottom) { btn.classList.remove('show'); return; }
  const w = btn.offsetWidth, h = btn.offsetHeight;
  const top = Math.max(view.top + ANNOTATE_BTN_GAP, Math.min(last.bottom + ANNOTATE_BTN_GAP, view.bottom - h - ANNOTATE_BTN_GAP));
  const left = Math.max(view.left + ANNOTATE_BTN_GAP, Math.min(last.right - w / 2, view.right - w - ANNOTATE_BTN_GAP));
  btn.style.top = Math.round(top) + 'px';
  btn.style.left = Math.round(left) + 'px';
  btn.classList.add('show');
}

function dismissAnnotateButtonViaEscape() {
  if (!_annotateTarget) return false;
  window.getSelection().removeAllRanges();
  hideAnnotateButton();
  return true;
}

function onAnnotateClick() {
  const target = _annotateTarget;
  _annotatePressing = false;
  hideAnnotateButton();
  if (!target || target.convId !== currentConvId) return;
  const item = addAnnotation(target.convId, target.passage);
  window.getSelection().removeAllRanges();
  const wasAtBottom = isAtBottom();   // la puce rogne le fil par le bas
  renderAnnotationRail();
  if (wasAtBottom) scrollBottom(true);
  const chip = annotationChip(item.id);
  chip.scrollIntoView({ block: 'nearest' });
  chip.querySelector('.ann-comment').focus({ preventScroll: true });
}

// Conversation affichée changée, ou verrou de lecture seule posé.
function onAnnotationsScreenChanged() {
  hideAnnotateButton();
  renderAnnotationRail();
}

(function wireAnnotations() {
  if (typeof __TEST_ENV__ !== 'undefined') return;
  const btn = $('annotate-btn');
  const later = function() { clearTimeout(_annotateTimer); _annotateTimer = setTimeout(syncAnnotateButton, ANNOTATION_SETTLE_MS); };
  document.addEventListener('selectionchange', later);
  document.addEventListener('pointerdown', function(e) {
    _annotatePressing = btn.contains(e.target);
    _annotateMouseDown = !_annotatePressing && e.pointerType === 'mouse' && e.button === 0;
  }, true);
  const up = function() { _annotateMouseDown = false; _annotatePressing = false; later(); };
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
  btn.addEventListener('mousedown', function(e) { e.preventDefault(); });   // garde la sélection
  btn.addEventListener('click', onAnnotateClick);
  let raf = 0;
  const move = function() {
    if (!_annotateTarget || raf) return;
    raf = requestAnimationFrame(function() { raf = 0; placeAnnotateButton(); });
  };
  $('messages').addEventListener('scroll', move, { passive: true });
  window.addEventListener('resize', move);
})();
