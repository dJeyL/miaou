/* ── skills.js ─────────────────────────────────────────────────────────────
   Skills MIAOU (stage 1) : fragments Markdown réutilisables, injectables soit
   par slash-commande (`/slug`, injection déterministe figée côté client), soit
   via les outils `miaou__skills__list` / `miaou__skills__read` (chemin modèle).

   Deux couches :
   1. Helpers purs + cache mémoire (QuickJS-testables) : validation de slug,
      parsing slash, synchronisation du cache avec les CRUD.
   2. Couche IDB (navigateur uniquement) : store `skills` (clé `slug`), partage
      la base `miaou` v2 via openResourceDB() (resources.js).

   Schéma d'enregistrement IDB : { slug, name, description, enabled, content,
   autotrigger, system, userInvocable }. Le cache mémoire NE contient PAS `content` (chargé depuis IDB
   à l'invocation seulement) : il alimente l'autocomplétion du composer, qui
   filtre à chaque frappe et ne peut pas attendre IDB. cf. brief stage 1.

   Stage 2 ajoute `autotrigger` (bool, défaut false — OPPOSÉ à `enabled`) : une
   skill enabled+autotrigger est listée chaque tour dans le contexte dynamique
   (cf. main.js, getAutotriggerSkillsMeta), pour découverte proactive par le
   modèle sans appel préalable à miaou__skills__list. Pas de bump de version
   IDB : schemaless, les enregistrements existants en sont simplement dépourvus
   (absence == false).

   Skills SYSTÈME (`system: true`) : non éditables/supprimables par
   l'utilisateur (drawer en lecture seule, cf. ui.js buildSkillCard), et
   miaou__skills__write refuse toute écriture sur leur slug (tools.js). Leur
   contenu vit dans `src/system-skills/*.md` (frontmatter + corps), upserté en
   IDB de façon INCONDITIONNELLE à chaque démarrage (ensureSystemSkills,
   appelé depuis init() avant loadSkillsCache) : le fichier source est la
   seule source de vérité, une édition IDB locale ne survivrait pas au
   prochain chargement de page. `enabled`/`autotrigger` sont FIGÉS à `true` à
   chaque upsert : aucun réglage utilisateur sur une skill système (cf.
   ensureSystemSkills plus bas). Symétriquement, une skill système que le
   bundle ne connaît plus est SUPPRIMÉE au même démarrage
   (orphanSystemSkillSlugs) : retirer le fichier source la retire de la base.
   `userInvocable` (cartouche `metadata.user-invocable`) décide seul si une
   skill système est proposée par l'autocomplétion du `/` (cf.
   skillOfferedForCompletion) ; masquée, elle reste invocable tapée en entier.
   ──────────────────────────────────────────────────────────────────────────── */

// Contenu des skills système, injecté au build depuis src/system-skills/*.md
// (parse_system_skill_file, build.py) : { slug: { name, description,
// content, userInvocable } }. Même mécanisme que HELP_CONTENT (tools.js) :
// marqueur unique en position de valeur, garde try/catch pour les sources non
// buildées (tests QuickJS) où __MIAOU_SYSTEM_SKILLS__ est un identifiant nu →
// ReferenceError → {}.
const SYSTEM_SKILLS_CONTENT = (function () { try { return __MIAOU_SYSTEM_SKILLS__; } catch (e) { return {}; } })();

// ── Helpers purs (QuickJS-testables) ─────────────────────────────────────────

const SKILL_SLUG_MAX = 48;

// ── Commandes MIAOU : la SECONDE famille derrière le `/` du composer ──────────
// Le `/` était réservé aux skills jusqu'au lot AE. `/compact` y introduit une
// autre famille : une commande n'est pas une skill (pas de contenu injecté, pas
// de record IDB, pas de card dans le drawer), elle déclenche un geste de
// l'application.
//
// Registre EN LISTE dès la première entrée, jamais un littéral 'compact'
// comparé sur place (souvenir `hardcoded-until-2nd`) : AE-1 renvoie déjà le
// seuil automatique à un lot ultérieur, une seconde commande finira par venir.
// Cette liste est la source unique : réservation du slug, autocomplétion et
// reconnaissance à l'envoi la lisent toutes les trois — aucun des trois ne
// réécrit le prédicat localement.
const MIAOU_COMMANDS = [
  { slug: 'compact', label: 'Compacter le contexte' },
  // Seule commande suivie d'un texte : reconnue par `matchAsideCommand` (aside.js),
  // AVANT `matchMiaouCommand`, qui n'en voit que la forme nue.
  { slug: 'btw', label: 'Poser une question en aparté' },
];

function commandSlugs() {
  return MIAOU_COMMANDS.map(c => c.slug);
}

// Valide un slug de skill (clé d'invocation `/slug` ET clé d'objet IDB).
// Contraintes : non vide, pas d'espace, pas de `/`, charset contraint, longueur
// raisonnable, slug non réservé à une commande MIAOU (AE-9), unicité.
// Retourne une chaîne d'erreur (français) ou null si valide.
function validateSkillSlug(slug, existingSlugs) {
  const s = String(slug == null ? '' : slug).trim();
  if (!s) return 'Slug requis.';
  if (s.length > SKILL_SLUG_MAX) return 'Slug trop long (max ' + SKILL_SLUG_MAX + ' caractères).';
  if (/\s/.test(s)) return 'Le slug ne peut pas contenir d\'espace.';
  if (s.indexOf('/') >= 0) return 'Le slug ne peut pas contenir « / ».';
  if (!/^[a-zA-Z0-9_-]+$/.test(s)) return 'Caractères autorisés : lettres, chiffres, tiret, underscore.';
  // AE-9 : le message dit POURQUOI, pas seulement qu'on refuse — sinon
  // l'utilisateur cherche une skill homonyme qui n'existe pas.
  if (commandSlugs().indexOf(s) >= 0) {
    return 'Slug réservé : « /' + s + ' » est une commande de MIAOU, pas une skill.';
  }
  if (Array.isArray(existingSlugs) && existingSlugs.indexOf(s) >= 0) return 'Ce slug est déjà utilisé.';
  return null;
}

// Reconnaissance d'une commande à l'envoi. Le prédicat est « le littéral trimé
// vaut EXACTEMENT le slug de la commande », et c'est plus serré que le
// `atStart` de findSlashTriggers : `/compact et au fait, …` n'est PAS une
// commande (condition 3 du § 4.7 du brief AE). Rend le slug reconnu, ou null.
// Pur — aucune lecture de cache, aucun effet.
function matchMiaouCommand(literal) {
  const s = String(literal == null ? '' : literal).trim();
  if (!s || s[0] !== '/') return null;
  const slug = s.slice(1);
  return commandSlugs().indexOf(slug) >= 0 ? slug : null;
}

// Refus de FORME d'une commande : le slug est connu, mais le littéral portait
// autre chose (`/compact et au fait, …`). Distinct de « skill inconnue », qui
// serait faux et désorientant. Source unique — resolveSend le dérive à deux
// endroits (avec et sans skill activée), et deux formulations divergeraient.
function commandFormRefusal(slug) {
  return '« /' + slug + ' » est une commande : elle s\'envoie seule, sans autre texte.';
}

// Refus d'une commande BIEN FORMÉE, arrivée par un chemin qui ne l'exécute pas.
// Distinct de `commandFormRefusal`, qui accuse la forme : servi à ces chemins,
// il affirmait « elle s'envoie seule » à qui venait justement de l'envoyer seule
// (relevé en revue le 2026-09-22). Deux chemins, chacun nommant SA borne :
//   'generating' — la saisie part en file d'interjection (`enqueueInterjection`),
//                  pendant une génération, qu'AE-7 exclut ;
//   'editing'    — l'édition d'un message passé (`editUserMessage`), où une
//                  commande n'a pas de sens (condition 2 du § 4.7).
// Pur, source unique.
function commandContextRefusal(slug, context) {
  const c = '« /' + slug + ' »';
  if (context === 'editing') {
    return c + ' est une commande : elle ne s\'exécute pas en modifiant un ' +
      'message passé. Envoie-la depuis le champ de saisie.';
  }
  return c + ' est une commande : elle ne s\'exécute pas pendant une ' +
    'génération. Attends la fin de la réponse, ou interromps-la, puis envoie-la.';
}

// Filtre les commandes dont le slug (ou le libellé) matche la saisie après `/`.
// Jumelle de `matchSkillCompletions`, délibérément DISTINCTE d'elle : y verser
// les commandes les ferait apparaître partout où cette fonction-là est appelée,
// alors que l'autocomplétion des commandes est réservée au composer (jamais en
// édition de message passé). L'appelant concatène. Pur, synchrone.
function matchCommandCompletions(query) {
  const q = String(query == null ? '' : query).toLowerCase();
  return MIAOU_COMMANDS.filter(c =>
    c.slug.toLowerCase().indexOf(q) >= 0 ||
    c.label.toLowerCase().indexOf(q) >= 0);
}

// Dérive un slug valide (charset validateSkillSlug) à partir d'un nom libre :
// minuscules, espaces/séparateurs → tiret, caractères hors charset retirés.
function slugifySkillName(name) {
  return String(name == null ? '' : name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Parse un cartouche frontmatter (```---\nclé: valeur\n---```) en tête d'un
// contenu de skill collé (format Agent Skills, celui de Claude Code).
// Clés reconnues : `name`, `description`, `disable-model-invocation`, plus
// `metadata:` et sa sous-clé `title`.
// Retourne null si aucun cartouche détecté en tête (pas de bloc `---`/`---`) ;
// sinon { name, description, disableModelInvocation, title } où chaque champ est
// `null` si la clé est absente du cartouche (l'appelant ne touche pas au champ
// formulaire correspondant). Pur, ne modifie jamais le texte source : le
// cartouche reste dans le contenu collé (décision explicite Julien).
//
// `name` est le SLUG dans le format amont (charset contraint, égal au nom du
// dossier porteur du SKILL.md), pas un libellé libre : c'est resolveSkillIdentity
// qui en tire slug ET nom d'affichage. `metadata.title` est une extension MIAOU
// posée là où le format prévoit explicitement l'espace libre (`metadata:` est
// ignoré par Claude Code), et non en clé racine, pour rester importable ailleurs.
// Le parseur reste ligne à ligne : `metadata:` est le seul niveau d'imbrication
// admis, reconnu par une valeur vide suivie de lignes indentées.
function parseSkillFrontmatter(text) {
  const s = String(text == null ? '' : text);
  const m = /^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(s);
  if (!m) return null;
  const out = { name: null, description: null, disableModelInvocation: null, title: null };
  let inMetadata = false;
  for (const line of m[1].split(/\r?\n/)) {
    const indented = /^\s+\S/.test(line);
    const kv = /^\s*([A-Za-z_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) { if (!indented) inMetadata = false; continue; }
    const key = kv[1].trim().toLowerCase();
    const val = kv[2].trim().replace(/^["']|["']$/g, '');
    if (indented) {
      if (inMetadata && key === 'title' && val) out.title = val;
      continue;
    }
    inMetadata = (key === 'metadata' && !val);
    if (key === 'name') out.name = val;
    else if (key === 'description') out.description = val;
    else if (key === 'disable-model-invocation') out.disableModelInvocation = /^true$/i.test(val);
  }
  return out;
}

// Dérive un nom d'affichage lisible depuis un slug (`revue-de-code` → « Revue de
// code ») : séparateurs en espaces, première lettre capitalisée, le reste laissé
// tel quel (un acronyme saisi en majuscules le reste). Sert de repli quand le
// cartouche ne porte pas de `metadata.title` — le format amont n'ayant AUCUN
// champ de libellé humain, un import de skill trouvée sur Internet n'aurait
// sinon jamais de nom côté MIAOU.
function skillDisplayNameFromSlug(slug) {
  const s = String(slug == null ? '' : slug).replace(/[-_]+/g, ' ').trim();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Dérive le slug d'un nom de fichier importé : `revue-de-code.md` → `revue-de-code`.
// Rend '' pour `SKILL.md` (nom conventionnel du format amont, qui ne porte aucune
// information — l'identité vit alors dans le dossier, que le navigateur ne nous
// donne pas) comme pour tout nom dont il ne reste rien après slugification.
function skillSlugFromFilename(filename) {
  const base = String(filename == null ? '' : filename).split(/[\\/]/).pop().replace(/\.[^.]*$/, '');
  if (/^skill$/i.test(base)) return '';
  return slugifySkillName(base);
}

// Résout l'identité d'une skill importée — { slug, name } — depuis le cartouche
// (`fm`, résultat de parseSkillFrontmatter, ou null) et le nom du fichier source
// (`filename`, optionnel : absent sur un paste de texte brut).
//  - slug : `name` du cartouche (slugifié s'il sort du charset), sinon repli sur
//    le nom de fichier, sinon '' (saisie manuelle).
//  - name : `metadata.title` du cartouche s'il est présent, sinon dérivé du slug.
// Rend `name: ''` quand il n'y a pas de slug : rien à dériver, et on ne veut pas
// inventer un libellé que l'utilisateur n'a pas fourni.
// Pur. Source unique de l'identité pour les trois chemins d'import (drop, paste
// fichier, paste texte en card) — ne pas re-slugifier `fm.name` ailleurs.
function resolveSkillIdentity(fm, filename) {
  const raw = fm && fm.name != null ? String(fm.name).trim() : '';
  let slug = raw ? slugifySkillName(raw) : '';
  if (!slug) slug = skillSlugFromFilename(filename);
  const title = fm && fm.title != null ? String(fm.title).trim() : '';
  const name = title || (slug ? skillDisplayNameFromSlug(slug) : '');
  return { slug, name };
}

// Décide du routage d'un import de fichier .md dans le drawer skills (drag&drop
// ou copier-coller Finder/Explorateur, cf. docs/skills.md) : `fm` est le résultat
// de parseSkillFrontmatter (ou null si aucun cartouche), `filename` le nom du
// fichier source quand il y en a un. L'identité vient de resolveSkillIdentity :
//  - slug résolu (cartouche puis nom de fichier) qui matche un slug EXISTANT →
//    édition de CE slug (bascule sur la card déjà en base).
//  - sinon → création, slug pré-rempli par le slug résolu (vide si rien à en
//    tirer : saisie manuelle).
// Pur, ne lit ni n'écrit aucun store — l'appelant (main.js) route ensuite vers
// la card DOM correspondante.
function resolveSkillDropTarget(fm, existingSlugs, filename) {
  const slugs = Array.isArray(existingSlugs) ? existingSlugs : [];
  const slug = resolveSkillIdentity(fm, filename).slug;
  if (slug && slugs.indexOf(slug) >= 0) return { mode: 'edit', slug };
  return { mode: 'create', slug };
}

// Trouve TOUTES les occurrences de trigger `/slug` dans un texte : en position 0,
// ou immédiatement précédées d'un espace/saut de ligne (frontière de mot — exclut
// `https://`, `and/or`, etc.). Retourne un tableau ordonné par position croissante :
// [{ start, end, slug, atStart }] (start/end = bornes du `/slug` dans le texte,
// end exclusif ; atStart = vrai si start === 0). Pur — aucune résolution cache/IDB.
// Partagé par l'autocomplétion (composer + édition) ET resolveSend (multi-skill).
function findSlashTriggers(text) {
  const s = String(text == null ? '' : text);
  const re = /\/([a-zA-Z0-9_-]*)/g;
  const out = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    const start = m.index;
    const prev = start > 0 ? s[start - 1] : null;
    if (start === 0 || (prev != null && /\s/.test(prev))) {
      out.push({ start, end: start + 1 + m[1].length, slug: m[1], atStart: start === 0 });
    }
  }
  return out;
}

// Assemble le contenu d'un message user à partir du littéral tapé et des skills
// résolus (un ou plusieurs, dans l'ordre d'apparition). `resolved` est un tableau
// [{ slug, content }]. Chaque corps non vide est appendé en fin de message, encadré
// par des marqueurs `--- skill: slug ---` pour que le modèle distingue sans
// ambiguïté quel contenu appartient à quel `/slug`. Frozen au moment de l'envoi :
// le résultat est stocké tel quel dans l'historique (jamais re-résolu au reload).
// DISTINCT de buildContextBlock (miaou_context, recalculé à chaque tour).
function bakeSkillMessage(literalText, resolved) {
  const lit = String(literalText == null ? '' : literalText);
  const list = Array.isArray(resolved) ? resolved : [];
  const blocks = [];
  for (const r of list) {
    const body = String(!r || r.content == null ? '' : r.content).trim();
    if (!body) continue;
    blocks.push('--- skill: ' + r.slug + ' ---\n' + body + '\n--- /skill: ' + r.slug + ' ---');
  }
  if (!blocks.length) return lit;
  return lit + '\n\n' + blocks.join('\n\n');
}

// Slugs des skills système ORPHELINES : records `system: true` en base dont le
// slug n'est plus dans `knownSlugs` (les clés de SYSTEM_SKILLS_CONTENT). Une
// skill système retirée de src/system-skills/ restait sinon en base pour
// toujours — active, autotrigger, listée au modèle à chaque tour, et
// insupprimable par l'utilisateur (drawer en lecture seule, skills__write
// refuse le slug). Une skill utilisateur n'est jamais orpheline. Pure.
function orphanSystemSkillSlugs(records, knownSlugs) {
  const known = new Set(knownSlugs || []);
  return (records || [])
    .filter(r => r && r.system === true && !known.has(r.slug))
    .map(r => r.slug);
}

// ── Cache mémoire (méta seulement : slug, name, description, enabled) ─────────
// Tableau d'ordre d'insertion stable. Muté par les CRUD IDB ET directement par
// les tests (synchronisation cache/IDB vérifiée sans IDB réel).

let _skillsCache = [];

function _skillMeta(rec) {
  return { slug: rec.slug, name: rec.name || '', description: rec.description || '', enabled: rec.enabled !== false, autotrigger: rec.autotrigger === true, system: rec.system === true, userInvocable: rec.userInvocable === true };
}

// Remplace tout le cache (chargement initial depuis IDB).
function setSkillsCache(list) {
  _skillsCache = (Array.isArray(list) ? list : []).map(_skillMeta);
  return _skillsCache;
}

// Insère ou remplace une entrée par slug (préserve la position si déjà présente).
function upsertSkillCache(meta) {
  const m = _skillMeta(meta || {});
  const i = _skillsCache.findIndex(x => x.slug === m.slug);
  if (i >= 0) _skillsCache[i] = m; else _skillsCache.push(m);
  return m;
}

function removeSkillCache(slug) {
  _skillsCache = _skillsCache.filter(x => x.slug !== slug);
}

// Méta d'une skill par slug (depuis le cache mémoire, synchrone). null si absent.
function getSkillMeta(slug) {
  return _skillsCache.find(x => x.slug === slug) || null;
}

// Toutes les skills (méta), dans l'ordre d'insertion — pour le drawer de gestion.
function listAllSkillsCache() {
  return _skillsCache.slice();
}

// Skills ACTIVÉS uniquement (méta) — pour l'autocomplétion et miaou__skills__list.
function listEnabledSkills() {
  return _skillsCache.filter(x => x.enabled !== false);
}

// Skills enabled ET autotrigger (méta {slug, name, description, system}, même
// forme que miaou__skills__list, mais fonction DISTINCTE — ne touche pas à ce tool
// ni à son filtre). Pour l'injection dynamique <miaou_skills_context> (main.js),
// recalculée à chaque tour depuis le cache courant. [] si aucun match (l'appelant
// omet le bloc). `system` est propagé pour que l'énumération dise au modèle
// lesquelles il ne peut pas modifier (sinon il croit pouvoir écrire dessus et
// découvre le refus de skills__write après coup).
function getAutotriggerSkillsMeta() {
  return listEnabledSkills()
    .filter(s => s.autotrigger === true)
    .map(s => ({ slug: s.slug, name: s.name, description: s.description, system: s.system === true }));
}

// Une skill système s'adresse au modèle (« Tu as décidé de… ») : l'invoquer
// par `/` est rarement utile, et contre-productif sur celles qui gardent un
// outil (`skillReadSince`, tools.js, attend un `skills__read`, pas un corps
// injecté — le contenu serait payé deux fois). Seules celles dont le cartouche
// porte `metadata.user-invocable: true` sont proposées. Le filtre vit ICI et
// pas dans listEnabledSkills, qui sert aussi `skills__list`, le bloc
// autotrigger et la reconnaissance à l'envoi : masquée, une skill reste
// invocable tapée en entier. Pur.
function skillOfferedForCompletion(meta) {
  return !!meta && (meta.system !== true || meta.userInvocable === true);
}

// Filtre les skills activées dont le slug (ou le name) matche un préfixe de saisie.
// Pour l'autocomplétion du composer (après `/`). Pur, synchrone.
function matchSkillCompletions(query) {
  const q = String(query == null ? '' : query).toLowerCase();
  return listEnabledSkills().filter(s => skillOfferedForCompletion(s)).filter(s =>
    s.slug.toLowerCase().indexOf(q) >= 0 ||
    (s.name && s.name.toLowerCase().indexOf(q) >= 0));
}

// ── Couche IDB (navigateur uniquement — non QuickJS-testable) ─────────────────
// Partage la base `miaou` (v2) via openResourceDB() de resources.js. Discipline :
// un seul await par opération, uniquement sur des requêtes IDB.

// Lit tous les enregistrements (méta + content) du store.
function getAllSkillRecords() {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('skills', 'readonly');
      const req = tx.objectStore('skills').getAll();
      req.onsuccess = function(e) { resolve(e.target.result || []); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    });
  });
}

// Lit un enregistrement complet par slug. null si absent.
function getSkillRecord(slug) {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('skills', 'readonly');
      const req = tx.objectStore('skills').get(slug);
      req.onsuccess = function(e) { resolve(e.target.result || null); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() { reject(tx.error || new Error('transaction avortée')); };
    });
  });
}

// Point d'écriture unique : la page Skills de CET onglet suit toute écriture,
// celles du modèle comprises (les handlers de tools.js n'ont pas de DOM) ; les
// autres onglets suivent par `skills-updated`. Garde `typeof` pour QuickJS.
function refreshSkillsSurface() {
  if (typeof refreshVisibleSkills === 'function') refreshVisibleSkills();
}

// Écrit (insert/replace) un enregistrement skill complet en IDB PUIS synchronise
// le cache mémoire (méta). Retourne le slug.
function putSkill(record) {
  const rec = {
    slug: String(record.slug || '').trim(),
    name: String(record.name || ''),
    description: String(record.description || ''),
    enabled: record.enabled !== false,
    content: String(record.content || ''),
    autotrigger: record.autotrigger === true,
    system: record.system === true,
    userInvocable: record.userInvocable === true,
  };
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('skills', 'readwrite');
      tx.objectStore('skills').put(rec);
      tx.oncomplete = function() { upsertSkillCache(rec); syncPost('skills-updated', {}); resolve(rec.slug); refreshSkillsSurface(); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() {
        noteStorageWriteFailure('skill', rec.slug, tx.error);
        reject(tx.error || new Error('transaction avortée'));
      };
    });
  });
}

// Supprime une skill (hard delete, pas de tombstone — action administrative
// explicite, cf. brief) PUIS retire du cache mémoire.
function deleteSkillDb(slug) {
  return openResourceDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction('skills', 'readwrite');
      tx.objectStore('skills').delete(slug);
      tx.oncomplete = function() { removeSkillCache(slug); syncPost('skills-updated', {}); noteStorageSpaceFreed(); resolve(); refreshSkillsSurface(); };
      tx.onerror = function(e) { reject(e.target.error); };
      tx.onabort = function() {
        noteStorageWriteFailure('skill', slug, tx.error);
        reject(tx.error || new Error('transaction avortée'));
      };
    });
  });
}

// Bascule l'état `enabled` d'une skill en IDB + cache. Retourne le nouvel état
// (bool) ou null si la skill est absente.
function toggleSkillEnabled(slug) {
  return getSkillRecord(slug).then(function(rec) {
    if (!rec) return null;
    rec.enabled = rec.enabled === false;   // inverse (absent === true → false)
    return putSkill(rec).then(function() { return rec.enabled; });
  });
}

// Récupère le contenu Markdown d'une skill ACTIVÉE depuis IDB. Renvoie null si
// absent ou désactivé (l'appelant traite le cas erreur). Async — appelé à
// l'invocation seulement (slash ou miaou__skills__read).
function getSkillContent(slug) {
  return getSkillRecord(slug).then(function(rec) {
    if (!rec || rec.enabled === false) return null;
    return String(rec.content || '');
  });
}

// Peuple le cache mémoire depuis IDB au démarrage (fire-and-forget dans init).
// Échec silencieux (IDB indisponible) → cache vide, autocomplétion/outils inertes.
async function loadSkillsCache() {
  try {
    const records = await getAllSkillRecords();
    setSkillsCache(records);
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] loadSkillsCache:', e && e.message);
  }
}

// Upsert INCONDITIONNEL des skills système depuis SYSTEM_SKILLS_CONTENT (build-
// time) en IDB, à chaque démarrage — cf. note d'en-tête. `enabled` ET
// `autotrigger` sont FIGÉS à `true` (une skill système ne se désactive pas et
// reste toujours proposée proactivement — pas de toggle dans le drawer, cf.
// buildSystemSkillCard : AUCUN réglage utilisateur sur une skill système, tout
// vient de la source à chaque démarrage). Appelé depuis init() (main.js)
// AVANT loadSkillsCache, pour que le premier chargement du cache voie déjà les
// skills système à jour. Échec silencieux (IDB indisponible).
async function ensureSystemSkills() {
  const slugs = Object.keys(SYSTEM_SKILLS_CONTENT);
  // Purge AVANT le retour sur liste vide : un bundle sans aucune skill système
  // doit justement retirer toutes celles d'avant. Couvre aussi l'import, qui
  // réécrit les records tels quels (`system` compris) puis recharge la page.
  try {
    for (const slug of orphanSystemSkillSlugs(await getAllSkillRecords(), slugs)) {
      await deleteSkillDb(slug);
    }
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('[miaou] ensureSystemSkills (purge):', e && e.message);
  }
  if (!slugs.length) return;
  for (const slug of slugs) {
    const src = SYSTEM_SKILLS_CONTENT[slug];
    try {
      await putSkill({
        slug,
        name: src.name,
        description: src.description,
        content: src.content,
        system: true,
        enabled: true,
        autotrigger: true,
        userInvocable: src.userInvocable === true,
      });
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('[miaou] ensureSystemSkills:', slug, e && e.message);
    }
  }
}
