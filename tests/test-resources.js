// tests/test-resources.js — helpers purs de resources.js (QuickJS-testables)
// IDB, fetch, navigator.storage : non testés ici (navigateur uniquement).

// ── generateResourceId ────────────────────────────────────────────────────────

describe('generateResourceId', function() {
  it('commence par res_', function() {
    expect(generateResourceId(Math.random).startsWith('res_')).toBeTruthy();
  });
  it('est déterministe avec rand injecté', function() {
    var rand = function() { return 0.5; };
    var a = generateResourceId(rand);
    var b = generateResourceId(rand);
    expect(a).toBe(b);
  });
  it('varie avec des rand différents', function() {
    var a = generateResourceId(function() { return 0.1; });
    var b = generateResourceId(function() { return 0.9; });
    expect(a === b).toBeFalsy();
  });
});

// ── generateFileId (lot Cbis — bibliothèque de fichiers d'espace) ────────────

describe('generateFileId', function() {
  it('commence par file_', function() {
    expect(generateFileId(Math.random).startsWith('file_')).toBeTruthy();
  });
  it('préfixe distinct de generateResourceId et de storeAttachment (att_)', function() {
    var rand = function() { return 0.5; };
    expect(generateFileId(rand).startsWith('res_')).toBeFalsy();
    expect(generateFileId(rand).startsWith('att_')).toBeFalsy();
  });
  it('déterministe avec rand injecté', function() {
    var rand = function() { return 0.5; };
    expect(generateFileId(rand)).toBe(generateFileId(rand));
  });
});

// ── libraryRefFromId / parseLibraryRef (ref modèle file-<id>) ────────────────

describe('libraryRefFromId / parseLibraryRef', function() {
  it('libraryRefFromId : file_<hex> → file-<hex>', function() {
    expect(libraryRefFromId('file_1a2b3c')).toBe('file-1a2b3c');
  });
  it('round-trip : parseLibraryRef(libraryRefFromId(id)) === id', function() {
    var id = 'file_' + 'deadbeef';
    expect(parseLibraryRef(libraryRefFromId(id))).toBe(id);
  });
  it('parseLibraryRef : ref malformée → null', function() {
    expect(parseLibraryRef('att-1')).toBe(null);
    expect(parseLibraryRef('file_abc')).toBe(null);   // underscore, pas tiret
    expect(parseLibraryRef('')).toBe(null);
    expect(parseLibraryRef('bogus')).toBe(null);
  });
});

// ── capFileDescription (D7 — cap longueur description) ───────────────────────

describe('capFileDescription', function() {
  it('description courte → inchangée', function() {
    expect(capFileDescription('Une description courte.')).toBe('Une description courte.');
  });
  it('trim des espaces superflus', function() {
    expect(capFileDescription('  texte  ')).toBe('texte');
  });
  it('description absente/vide → chaîne vide', function() {
    expect(capFileDescription(undefined)).toBe('');
    expect(capFileDescription('')).toBe('');
  });
  it('description trop longue → tronquée avec ellipsis, pas de coupure en plein mot', function() {
    var long = new Array(Math.ceil(FILE_DESCRIPTION_MAX_CHARS / 9) + 20).join('mot long ');
    var capped = capFileDescription(long);
    expect(capped.length <= FILE_DESCRIPTION_MAX_CHARS + 1).toBeTruthy();
    expect(capped.endsWith('…')).toBeTruthy();
    expect(capped.indexOf(' …') === -1).toBeTruthy(); // pas d'espace juste avant l'ellipsis
  });
});

// ── normalizeLibraryRecord (D1 — champs figés du schéma) ─────────────────────

describe('normalizeLibraryRecord', function() {
  it('champs minimaux, sans source/description', function() {
    var r = normalizeLibraryRecord({ id: 'file_a', spaceId: 'space-1', name: 'doc.txt', mime: 'text/plain', size: 100, createdAt: 1000 });
    expect(r.id).toBe('file_a');
    expect(r.spaceId).toBe('space-1');
    expect(r.kind).toBe('library');
    expect(r.name).toBe('doc.txt');
    expect(r.mime).toBe('text/plain');
    expect(r.size).toBe(100);
    expect(r.createdAt).toBe(1000);
    expect('source' in r).toBeFalsy();
    expect('description' in r).toBeFalsy();
  });
  it('source et description présents si fournis', function() {
    var r = normalizeLibraryRecord({ id: 'file_b', spaceId: 's1', name: 'a', mime: 'text/plain', size: 1, createdAt: 1, source: 'conv-1', description: 'Description.' });
    expect(r.source).toBe('conv-1');
    expect(r.description).toBe('Description.');
  });
  it('description passée par capFileDescription', function() {
    var long = new Array(50).join('mot long ');
    var r = normalizeLibraryRecord({ id: 'file_c', spaceId: 's1', name: 'a', mime: 'text/plain', size: 1, createdAt: 1, description: long });
    expect(r.description).toBe(capFileDescription(long));
  });
  it('name/mime par défaut si absents', function() {
    var r = normalizeLibraryRecord({ id: 'file_d', spaceId: 's1', size: 0, createdAt: 1 });
    expect(r.name).toBe('file');
    expect(r.mime).toBe('application/octet-stream');
  });
  it('normalise le nom à l\'ingestion comme au renommage (nom libre du modèle)', function() {
    var r = normalizeLibraryRecord({ id: 'file_e', spaceId: 's1', name: 'synthèse\n  Q3.md', size: 0, createdAt: 1 });
    expect(r.name).toBe('synthèse Q3.md');
  });
  it('nom fait de blancs → file, jamais une carte sans libellé', function() {
    var r = normalizeLibraryRecord({ id: 'file_f', spaceId: 's1', name: ' \n\t ', size: 0, createdAt: 1 });
    expect(r.name).toBe('file');
  });
  it('nom capé à LIBRARY_NAME_MAX_CHARS', function() {
    var r = normalizeLibraryRecord({ id: 'file_g', spaceId: 's1', name: new Array(500).join('x'), size: 0, createdAt: 1 });
    expect(r.name.length).toBe(LIBRARY_NAME_MAX_CHARS);
  });
});

// ── libraryRevealTargets (cartes amenées en vue après rafraîchissement) ─────

describe('libraryRevealTargets', function() {
  it('arrivant = id affiché après et absent avant, dans l\'ordre de la liste', function() {
    expect(libraryRevealTargets(['file_a', 'file_b'], ['file_z', 'file_a', 'file_b'], null)).toEqual(['file_z']);
  });
  it('mise à jour d\'une carte déjà affichée (renommage, description) → rien', function() {
    expect(libraryRevealTargets(['file_a', 'file_b'], ['file_b', 'file_a'], null)).toEqual([]);
  });
  it('suppression → rien', function() {
    expect(libraryRevealTargets(['file_a', 'file_b'], ['file_a'], undefined)).toEqual([]);
  });
  it('carte suivie (renommée, déplacée par le tri) → ciblée bien que déjà affichée', function() {
    expect(libraryRevealTargets(['file_a', 'file_b'], ['file_b', 'file_a'], ['file_a'])).toEqual(['file_a']);
  });
  it('arrivants et suivis réunis, ordre de la liste et non de l\'appel', function() {
    expect(libraryRevealTargets(['file_a', 'file_b'], ['file_b', 'file_c', 'file_a'], ['file_a'])).toEqual(['file_c', 'file_a']);
  });
  it('suivi absent de la liste (supprimé entre-temps) → ignoré', function() {
    expect(libraryRevealTargets(['file_a'], ['file_a'], ['file_x'])).toEqual([]);
  });
  it('liste vide avant (premier dépôt) → tout est arrivant', function() {
    expect(libraryRevealTargets([], ['file_a'], null)).toEqual(['file_a']);
  });
});

// ── Vue de la bibliothèque (tri, densité) ─────────────────────────────────────

describe('normalizeLibraryView', function() {
  it('défaut = ordre historique du panneau (date croissante), vue détaillée', function() {
    expect(normalizeLibraryView(null)).toEqual({ sort: 'date', dir: 'asc', concise: false });
  });
  it('valeurs inconnues ramenées au défaut, valeurs valides conservées', function() {
    expect(normalizeLibraryView({ sort: 'color', dir: 'up', concise: 'yes' })).toEqual({ sort: 'date', dir: 'asc', concise: false });
    expect(normalizeLibraryView({ sort: 'size', dir: 'desc', concise: true })).toEqual({ sort: 'size', dir: 'desc', concise: true });
  });
});

describe('toggleLibrarySort', function() {
  it('critère actif → inverse le sens', function() {
    expect(toggleLibrarySort({ sort: 'date', dir: 'asc' }, 'date').dir).toBe('desc');
    expect(toggleLibrarySort({ sort: 'date', dir: 'desc' }, 'date').dir).toBe('asc');
  });
  it('autre critère → l\'active en croissant, quel que soit le sens d\'avant', function() {
    var v = toggleLibrarySort({ sort: 'date', dir: 'desc', concise: true }, 'name');
    expect(v).toEqual({ sort: 'name', dir: 'asc', concise: true });
  });
  it('critère inconnu → vue inchangée', function() {
    expect(toggleLibrarySort({ sort: 'size', dir: 'desc' }, 'color')).toEqual({ sort: 'size', dir: 'desc', concise: false });
  });
});

describe('sortLibraryEntries', function() {
  var E = [
    { id: 'file_1', name: 'beta.txt', size: 300, createdAt: 10 },
    { id: 'file_2', name: 'Alpha.md', size: 100, createdAt: 30 },
    { id: 'file_3', name: 'gamma.csv', size: 200, createdAt: 20 },
  ];
  var ids = function(arr) { return arr.map(function(e) { return e.id; }); };
  it('date croissante par défaut', function() {
    expect(ids(sortLibraryEntries(E, null))).toEqual(['file_1', 'file_3', 'file_2']);
  });
  it('date décroissante', function() {
    expect(ids(sortLibraryEntries(E, { sort: 'date', dir: 'desc' }))).toEqual(['file_2', 'file_3', 'file_1']);
  });
  it('nom, insensible à la casse sans collateur injecté', function() {
    expect(ids(sortLibraryEntries(E, { sort: 'name', dir: 'asc' }))).toEqual(['file_2', 'file_1', 'file_3']);
    expect(ids(sortLibraryEntries(E, { sort: 'name', dir: 'desc' }))).toEqual(['file_3', 'file_1', 'file_2']);
  });
  it('taille dans les deux sens', function() {
    expect(ids(sortLibraryEntries(E, { sort: 'size', dir: 'asc' }))).toEqual(['file_2', 'file_3', 'file_1']);
    expect(ids(sortLibraryEntries(E, { sort: 'size', dir: 'desc' }))).toEqual(['file_1', 'file_3', 'file_2']);
  });
  it('égalité → createdAt puis id croissants, quel que soit le sens', function() {
    var T = [
      { id: 'file_b', name: 'x', size: 5, createdAt: 2 },
      { id: 'file_c', name: 'x', size: 5, createdAt: 1 },
      { id: 'file_a', name: 'x', size: 5, createdAt: 2 },
    ];
    expect(ids(sortLibraryEntries(T, { sort: 'size', dir: 'desc' }))).toEqual(['file_c', 'file_a', 'file_b']);
    expect(ids(sortLibraryEntries(T, { sort: 'name', dir: 'asc' }))).toEqual(['file_c', 'file_a', 'file_b']);
  });
  it('collateur injecté utilisé pour le nom', function() {
    var reverse = function(a, b) { return a < b ? 1 : (a > b ? -1 : 0); };
    expect(ids(sortLibraryEntries(E, { sort: 'name', dir: 'asc' }, reverse))).toEqual(['file_3', 'file_1', 'file_2']);
  });
  it('trie une copie, l\'entrée reste intacte', function() {
    sortLibraryEntries(E, { sort: 'size', dir: 'asc' });
    expect(ids(E)).toEqual(['file_1', 'file_2', 'file_3']);
  });
});

describe('librarySortTip', function() {
  it('critère actif : sens courant et geste d\'inversion', function() {
    expect(librarySortTip('date', { sort: 'date', dir: 'desc' })).toBe('Date, les plus récents en haut — cliquer pour inverser');
  });
  it('critère inactif : intitulé seul', function() {
    expect(librarySortTip('size', { sort: 'date', dir: 'asc' })).toBe('Trier par taille');
  });
});

// ── normalizeLibraryName (renommage utilisateur d'un fichier de bibliothèque) ─

describe('normalizeLibraryName', function() {
  it('rend le nom saisi, débarrassé de ses blancs de bord', function() {
    expect(normalizeLibraryName('  rapport final.pdf  ', 'vieux.pdf')).toBe('rapport final.pdf');
  });
  it('aplatit les blancs internes : un nom collé peut porter un saut de ligne', function() {
    expect(normalizeLibraryName('rapport\n  final.pdf', 'vieux.pdf')).toBe('rapport final.pdf');
  });
  it('saisie vide ou blanche → fallback, jamais un nom vide écrit en base', function() {
    expect(normalizeLibraryName('', 'vieux.pdf')).toBe('vieux.pdf');
    expect(normalizeLibraryName('   ', 'vieux.pdf')).toBe('vieux.pdf');
    expect(normalizeLibraryName(null, 'vieux.pdf')).toBe('vieux.pdf');
    expect(normalizeLibraryName(undefined, 'vieux.pdf')).toBe('vieux.pdf');
  });
  it('cape la longueur : le nom part dans le message système à chaque tour', function() {
    var out = normalizeLibraryName(new Array(400).join('a'), 'vieux.pdf');
    expect(out.length).toBe(LIBRARY_NAME_MAX_CHARS);
  });
  it('cape SANS ellipse : un nom de fichier ne doit pas mentir sur son extension', function() {
    var out = normalizeLibraryName(new Array(400).join('a'), 'vieux.pdf');
    expect(out.indexOf('…')).toBe(-1);
  });
  it('aucune garde d\'extension : le nom est libre (décision 2026-09-20)', function() {
    expect(normalizeLibraryName('notes', 'vieux.pdf')).toBe('notes');
  });
  it('fallback absent → chaîne vide plutôt qu\'une exception', function() {
    expect(normalizeLibraryName('', undefined)).toBe('');
  });
});

// ── libraryNameStemLength (présélection au focus : tout sauf l'extension) ────

describe('libraryNameStemLength', function() {
  it('borne le radical avant le point d\'extension', function() {
    expect(libraryNameStemLength('rapport.pdf')).toBe(7);
  });
  it('point cherché en DERNIER : archive.tar.gz garde .gz seul hors sélection', function() {
    expect(libraryNameStemLength('archive.tar.gz')).toBe(11);   // « archive.tar »
  });
  it('sans extension → tout le nom (sélectionner tout, pas rien)', function() {
    expect(libraryNameStemLength('notes')).toBe(5);
  });
  it('fichier caché sans extension → tout le nom, jamais une sélection vide', function() {
    expect(libraryNameStemLength('.gitignore')).toBe(10);
  });
  it('point final, extension vide → tout le nom (rien à préserver)', function() {
    expect(libraryNameStemLength('rapport.')).toBe(8);
  });
  it('nom caché AVEC extension : le dernier point tranche', function() {
    expect(libraryNameStemLength('.env.local')).toBe(4);   // « .env »
  });
  it('nom vide ou absent → 0, jamais d\'exception', function() {
    expect(libraryNameStemLength('')).toBe(0);
    expect(libraryNameStemLength(null)).toBe(0);
    expect(libraryNameStemLength(undefined)).toBe(0);
  });
  it('un nom d\'espaces reste sélectionné en entier', function() {
    expect(libraryNameStemLength('mon rapport final')).toBe(17);
  });
});

// ── libraryFileDate / libraryFileTypeLabel (ligne méta d'une carte) ──────────

describe('libraryFileDate', function() {
  it('rend le ts de dépôt, brut (le formatage appartient à l\'appelant)', function() {
    expect(libraryFileDate({ createdAt: 1700000000000 })).toBe(1700000000000);
  });
  it('IGNORE un updatedAt : renommer ou re-décrire ne modifie pas le CONTENU', function() {
    // Décision Julien 2026-09-20. Un record qui porterait le champ (import,
    // version future) ne doit pas déplacer la date pour autant : aucun chemin
    // ne réécrit les octets d'un fichier de bibliothèque.
    expect(libraryFileDate({ createdAt: 1000, updatedAt: 9999 })).toBe(1000);
  });
  it('record sans date → null : on n\'invente pas « maintenant »', function() {
    expect(libraryFileDate({})).toBe(null);
    expect(libraryFileDate(null)).toBe(null);
  });
});

describe('libraryFileTypeLabel', function() {
  it('les mimes Office sont nommés par leur MARQUE seule, sans périphrase', function() {
    // « Excel », pas « Classeur Excel » : la marque dit déjà le genre, et la
    // périphrase rallonge la ligne qu'on cherche à raccourcir (Julien,
    // 2026-09-20). Même registre qu'à l'étage mimeExt — un nom de format.
    expect(libraryFileTypeLabel('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))
      .toBe('Excel');
    expect(libraryFileTypeLabel('application/vnd.openxmlformats-officedocument.wordprocessingml.document'))
      .toBe('Word');
    expect(libraryFileTypeLabel('application/vnd.openxmlformats-officedocument.presentationml.presentation'))
      .toBe('PowerPoint');
  });
  it('les formats legacy tombent sur le même libellé que leur version OOXML', function() {
    expect(libraryFileTypeLabel('application/vnd.ms-excel')).toBe('Excel');
    expect(libraryFileTypeLabel('application/vnd.ms-powerpoint')).toBe('PowerPoint');
  });
  it('tout le reste passe par mimeExt, source vivante, mis en capitales', function() {
    expect(libraryFileTypeLabel('text/csv')).toBe('CSV');
    expect(libraryFileTypeLabel('application/pdf')).toBe('PDF');
    expect(libraryFileTypeLabel('image/png')).toBe('PNG');
    expect(libraryFileTypeLabel('text/plain')).toBe('TXT');
  });
  it('paramètre de charset ignoré (text/csv; charset=utf-8)', function() {
    expect(libraryFileTypeLabel('text/csv; charset=utf-8')).toBe('CSV');
  });
  it('mime vide ou absent → chaîne vide, jamais « BIN » posé au hasard', function() {
    expect(libraryFileTypeLabel('')).toBe('');
    expect(libraryFileTypeLabel(null)).toBe('');
  });
});

// ── buildLibraryManifestBlock (D4 — manifeste contexte, byte-stable) ─────────

describe('buildLibraryManifestBlock', function() {
  it('bibliothèque vide/absente → chaîne vide, pas de bloc', function() {
    expect(buildLibraryManifestBlock([])).toBe('');
    expect(buildLibraryManifestBlock(null)).toBe('');
    expect(buildLibraryManifestBlock(undefined)).toBe('');
  });
  it('une entrée sans description → intro générique + une ligne file-<id> — name (mime, size)', function() {
    var out = buildLibraryManifestBlock([{ id: 'file_a1', name: 'doc.txt', mime: 'text/plain', size: 1024, createdAt: 1 }]);
    expect(out).toBe('Fichiers disponibles dans cet espace :\nfile-a1 — doc.txt (text/plain, ' + modelSize(1024) + ')');
  });
  it('nom d\'espace fourni → intro le nomme', function() {
    var out = buildLibraryManifestBlock([{ id: 'file_a1', name: 'doc.txt', mime: 'text/plain', size: 1024, createdAt: 1 }], 'Projet X');
    expect(out.split('\n')[0]).toBe('Fichiers disponibles dans l\'espace Projet X :');
  });
  it('une entrée avec description → même ligne (format A4)', function() {
    var out = buildLibraryManifestBlock([{ id: 'file_b2', name: 'rapport.pdf', mime: 'application/pdf', size: 5000, createdAt: 1, description: 'Description du rapport.' }]);
    expect(out.split('\n')[1]).toBe('file-b2 — rapport.pdf (application/pdf, ' + modelSize(5000) + ') — Description du rapport.');
  });
  it('tri déterministe par createdAt puis id', function() {
    var entries = [
      { id: 'file_z', name: 'z.txt', mime: 'text/plain', size: 1, createdAt: 100 },
      { id: 'file_a', name: 'a.txt', mime: 'text/plain', size: 1, createdAt: 50 },
      { id: 'file_m', name: 'm.txt', mime: 'text/plain', size: 1, createdAt: 50 },
    ];
    var out = buildLibraryManifestBlock(entries);
    var lines = out.split('\n');
    expect(lines[1].indexOf('a.txt') >= 0).toBeTruthy();
    expect(lines[2].indexOf('m.txt') >= 0).toBeTruthy();
    expect(lines[3].indexOf('z.txt') >= 0).toBeTruthy();
  });
  it('byte-stabilité : deux appels avec les mêmes entrées produisent le même bloc', function() {
    var entries = [{ id: 'file_x', name: 'x.txt', mime: 'text/plain', size: 10, createdAt: 1, description: 'S.' }];
    expect(buildLibraryManifestBlock(entries)).toBe(buildLibraryManifestBlock(entries));
  });
  it('ne mute pas le tableau reçu (tri sur une copie)', function() {
    var entries = [
      { id: 'file_b', name: 'b', mime: 'text/plain', size: 1, createdAt: 2 },
      { id: 'file_a', name: 'a', mime: 'text/plain', size: 1, createdAt: 1 },
    ];
    buildLibraryManifestBlock(entries);
    expect(entries[0].id).toBe('file_b');
  });
});

// ── buildLibraryNoteBlock (note courte servie au message SYSTÈME) ────────────
// Remplace le manifeste complet par défaut : le compte + le renvoi à
// files__list, dont la longueur ne croît pas avec la bibliothèque.

describe('buildLibraryNoteBlock', function() {
  var one = [{ id: 'file_a1', name: 'doc.txt', mime: 'text/plain', size: 1024, createdAt: 1 }];
  it('bibliothèque vide/absente → chaîne vide (le silence dit déjà « rien ici »)', function() {
    expect(buildLibraryNoteBlock([])).toBe('');
    expect(buildLibraryNoteBlock(null)).toBe('');
    expect(buildLibraryNoteBlock(undefined)).toBe('');
  });
  it('annonce le cardinal et nomme le geste qui donne la liste', function() {
    var out = buildLibraryNoteBlock(one);
    expect(out).toContain('1 fichier');
    expect(out).toContain('files__list');
  });
  it('accorde le pluriel au-delà d\'un fichier', function() {
    var two = one.concat([{ id: 'file_b2', name: 'b.txt', mime: 'text/plain', size: 1, createdAt: 2 }]);
    expect(buildLibraryNoteBlock(two)).toContain('2 fichiers');
  });
  it('nom d\'espace fourni → la note le nomme', function() {
    expect(buildLibraryNoteBlock(one, 'Projet X')).toContain('Projet X');
  });
  // C'est tout l'intérêt du remplacement : la note ne porte ni les noms de
  // fichiers ni leurs descriptions, donc sa taille ne suit pas la bibliothèque.
  it('ne cite ni nom de fichier ni description, et ne croît pas avec la bibliothèque', function() {
    var many = [];
    for (var i = 0; i < 40; i++) {
      many.push({ id: 'file_' + i, name: 'secret-' + i + '.txt', mime: 'text/plain',
                  size: 10, createdAt: i, description: 'Description détaillée ' + i });
    }
    var out = buildLibraryNoteBlock(many);
    expect(out.indexOf('secret-0.txt')).toBe(-1);
    expect(out.indexOf('Description détaillée')).toBe(-1);
    // Bornée : plus courte que le manifeste complet des mêmes entrées.
    expect(out.length < buildLibraryManifestBlock(many).length).toBe(true);
  });
  it('byte-stable : deux appels identiques produisent le même texte', function() {
    expect(buildLibraryNoteBlock(one, 'X')).toBe(buildLibraryNoteBlock(one, 'X'));
  });
});

// ── humanSize ─────────────────────────────────────────────────────────────────

describe('humanSize (interface, français)', function() {
  it('0 → "0 o"', function() { expect(humanSize(0)).toBe('0 o'); });
  it('512 → "512 o"', function() { expect(humanSize(512)).toBe('512 o'); });
  it('1023 → "1023 o"', function() { expect(humanSize(1023)).toBe('1023 o'); });
  it('1024 → "1.0 Ko"', function() { expect(humanSize(1024)).toBe('1.0 Ko'); });
  it('1536 → "1.5 Ko"', function() { expect(humanSize(1536)).toBe('1.5 Ko'); });
  it('1048576 → "1.0 Mo"', function() { expect(humanSize(1048576)).toBe('1.0 Mo'); });
  it('2415919104 → "2.3 Go"', function() {
    expect(humanSize(2415919104)).toBe('2.3 Go');
  });
});

// modelSize : format ANGLAIS figé des descripteurs adressés au modèle. Ces
// chaînes sont persistées telles quelles dans les messages (piège 17), donc
// figer les valeurs attendues ici est le but, pas une redite de l'implémentation.
describe('modelSize (descripteurs modèle, anglais figé)', function() {
  it('0 → "0 B"', function() { expect(modelSize(0)).toBe('0 B'); });
  it('1023 → "1023 B"', function() { expect(modelSize(1023)).toBe('1023 B'); });
  it('1024 → "1.0 KB"', function() { expect(modelSize(1024)).toBe('1.0 KB'); });
  it('1048576 → "1.0 MB"', function() { expect(modelSize(1048576)).toBe('1.0 MB'); });
  it('2415919104 → "2.3 GB"', function() { expect(modelSize(2415919104)).toBe('2.3 GB'); });
});

// Assertion CONJOINTE : deux tests séparés ci-dessus passeraient encore si les
// deux formateurs refusionnaient en un seul. Ce qu'on garde ici, c'est qu'ils
// restent DISTINCTS — l'interface a basculé au français sans emporter les
// descripteurs persistés avec elle.
describe('humanSize / modelSize : deux publics, deux rendus', function() {
  it('la même taille rend une unité française à l\'écran et anglaise au modèle', function() {
    expect(humanSize(1048576)).toBe('1.0 Mo');
    expect(modelSize(1048576)).toBe('1.0 MB');
    expect(humanSize(1048576) === modelSize(1048576)).toBe(false);
  });
});

// ── formatResourceDescriptor ──────────────────────────────────────────────────

describe('formatResourceDescriptor', function() {
  it('produit le bon format', function() {
    var d = formatResourceDescriptor({ id: 'res_abc', mime: 'image/png', name: 'diagram.png', size: 2411724 });
    expect(d).toContain('id=res_abc');
    expect(d).toContain('mime=image/png');
    expect(d).toContain('name="diagram.png"');
    expect(d).toContain('MB');
  });
  it('ne contient aucun contenu temporel relatif', function() {
    var d = formatResourceDescriptor({ id: 'res_x', mime: 'image/png', name: 'x.png', size: 100 });
    expect(d.indexOf('ago')).toBe(-1);
    expect(d.indexOf('hier')).toBe(-1);
    expect(d.indexOf('aujourd')).toBe(-1);
    // ne doit pas contenir d'horodatage absolu non plus (pas de timestamp dans le descripteur)
    expect(d.indexOf('2025')).toBe(-1);
    expect(d.indexOf('2026')).toBe(-1);
  });
});

// ── base64 round-trip ─────────────────────────────────────────────────────────

describe('base64 round-trip', function() {
  function roundTrip(bytes) {
    var ab = new ArrayBuffer(bytes.length);
    var arr = new Uint8Array(ab);
    for (var i = 0; i < bytes.length; i++) arr[i] = bytes[i];
    var b64 = arrayBufferToBase64(ab);
    var back = new Uint8Array(base64ToArrayBuffer(b64));
    if (back.length !== bytes.length) throw new Error('longueur différente : ' + back.length + ' vs ' + bytes.length);
    for (var j = 0; j < bytes.length; j++) {
      if (back[j] !== bytes[j]) throw new Error('octet ' + j + ' différent : ' + back[j] + ' vs ' + bytes[j]);
    }
  }

  it('tableau vide', function() { roundTrip([]); });
  it('1 octet (0x00)', function() { roundTrip([0x00]); });
  it('2 octets (0x00 0xFF)', function() { roundTrip([0x00, 0xFF]); });
  it('3 octets (0x00 0x01 0xFF)', function() { roundTrip([0x00, 0x01, 0xFF]); });
  it('4 octets (frontière padding)', function() { roundTrip([0x01, 0x02, 0x03, 0x04]); });
  it('padding 1 (2 octets)', function() { roundTrip([0xAB, 0xCD]); });
  it('padding 2 (1 octet)', function() { roundTrip([0xFF]); });
  it('séquence 0x00/0xFF alternée (8 octets)', function() {
    roundTrip([0x00, 0xFF, 0x00, 0xFF, 0x00, 0xFF, 0x00, 0xFF]);
  });
  it('séquence 0x00 à 0x0F', function() {
    roundTrip([0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15]);
  });
});

// ── utf8 encode/decode round-trip ─────────────────────────────────────────────

describe('utf8 round-trip', function() {
  function trip(s) {
    var encoded = utf8Encode(s);
    var decoded = utf8Decode(encoded);
    if (decoded !== s) throw new Error('attendu ' + JSON.stringify(s) + ', reçu ' + JSON.stringify(decoded));
  }

  it('ASCII simple', function() { trip('hello world'); });
  it('chaîne vide', function() { trip(''); });
  it('accents (é à ü)', function() { trip('café naïf über'); });
  it('JSON', function() { trip('{"clé": "valeur", "n": 42}'); });
  it('emoji', function() { trip('🎉 😀 🌍'); });
  it('mixte ASCII + accents + emoji', function() { trip('Bonjour 🌟 vous avez été choisi'); });
  it('caractères CJK', function() { trip('你好世界'); });
  it('null byte (U+0000)', function() { trip(String.fromCharCode(0)); });
});

// ── bytesLookLikeText / recordTextPayload / textAttachmentMime ──────────────
// Détection du texte par le CONTENU : une iRule .tcl ou un .drawio arrivaient en
// application/octet-stream, classés binaires sur leur seule extension, et le
// modèle ne pouvait plus les lire qu'avec js__eval.

function _u8(arr) { return new Uint8Array(arr).buffer; }

describe('bytesLookLikeText', function() {
  it('une iRule (Tcl ASCII, tabulations, CRLF) → texte', function() {
    expect(bytesLookLikeText(utf8Encode('when HTTP_REQUEST {\r\n\tif { [HTTP::host] eq "x" } { pool p1 }\r\n}\n'))).toBe(true);
  });
  it('du XML drawio avec accents et emoji → texte', function() {
    expect(bytesLookLikeText(utf8Encode('<mxfile><diagram name="Réseau 🌍"/></mxfile>'))).toBe(true);
  });
  it('un log avec séquences ANSI (ESC) → texte', function() {
    expect(bytesLookLikeText(utf8Encode('\u001b[31mERROR\u001b[0m boom\n'))).toBe(true);
  });
  it('accepte Uint8Array comme ArrayBuffer', function() {
    expect(bytesLookLikeText(new Uint8Array([0x61, 0x62]))).toBe(true);
  });
  it('octet nul → binaire', function() {
    expect(bytesLookLikeText(_u8([0x61, 0x00, 0x62]))).toBe(false);
  });
  it('contrôle C0 hors blancs (0x01) → binaire', function() {
    expect(bytesLookLikeText(_u8([0x61, 0x01]))).toBe(false);
  });
  it('Latin-1 accentué (é = 0xE9 isolé) → binaire, pas de lecture fausse', function() {
    expect(bytesLookLikeText(_u8([0x63, 0x61, 0x66, 0xE9]))).toBe(false);
  });
  it('séquence UTF-8 tronquée en fin de buffer → binaire', function() {
    expect(bytesLookLikeText(_u8([0x61, 0xC3]))).toBe(false);
  });
  it('surlongueur (C0 80) → binaire', function() {
    expect(bytesLookLikeText(_u8([0xC0, 0x80]))).toBe(false);
  });
  it('surrogate encodé (ED A0 80) → binaire', function() {
    expect(bytesLookLikeText(_u8([0xED, 0xA0, 0x80]))).toBe(false);
  });
  it('en-tête zip (PK\\x03\\x04) → binaire', function() {
    expect(bytesLookLikeText(_u8([0x50, 0x4B, 0x03, 0x04, 0x14, 0x00]))).toBe(false);
  });
  it('un PDF tout ASCII reste binaire (routé vers docs__read)', function() {
    expect(bytesLookLikeText(utf8Encode('%PDF-1.4\n1 0 obj\n'))).toBe(false);
  });
  it('vide ou absent → false', function() {
    expect(bytesLookLikeText(new ArrayBuffer(0))).toBe(false);
    expect(bytesLookLikeText(null)).toBe(false);
  });
});

describe('recordTextPayload', function() {
  it('inline → texte entier, sans plafond', function() {
    var r = recordTextPayload({ class: 'inline', mime: 'text/plain', data: utf8Encode('abcdef') }, 2);
    expect(r.text).toBe('abcdef');
  });
  it('binary dont les octets sont du texte → texte en clair (le cas de l\'iRule)', function() {
    var r = recordTextPayload({ class: 'binary', mime: 'application/octet-stream', data: utf8Encode('when HTTP_REQUEST {}') }, 1000);
    expect(r.text).toBe('when HTTP_REQUEST {}');
  });
  it('binary texte au-delà du plafond → tooLarge, jamais le contenu', function() {
    var r = recordTextPayload({ class: 'binary', mime: 'text/plain', data: utf8Encode('0123456789') }, 5);
    expect(r.tooLarge).toBe(true);
    expect(r.text).toBe(undefined);
  });
  it('binary réellement binaire → null', function() {
    expect(recordTextPayload({ class: 'binary', mime: 'application/zip', data: _u8([0x50, 0x4B, 0x03, 0x04, 0]) }, 1000)).toBe(null);
  });
  it('image → null, même si ses octets passaient le critère (SVG)', function() {
    expect(recordTextPayload({ class: 'binary', mime: 'image/svg+xml', data: utf8Encode('<svg/>') }, 1000)).toBe(null);
  });
  it('sans octets → null', function() {
    expect(recordTextPayload({ class: 'binary', mime: 'text/plain' }, 1000)).toBe(null);
  });
});

describe('textAttachmentMime', function() {
  it('vide ou octet-stream → text/plain', function() {
    expect(textAttachmentMime('')).toBe('text/plain');
    expect(textAttachmentMime(undefined)).toBe('text/plain');
    expect(textAttachmentMime('application/octet-stream')).toBe('text/plain');
  });
  it('un mime plus parlant est conservé', function() {
    expect(textAttachmentMime('application/vnd.jgraph.mxfile')).toBe('application/vnd.jgraph.mxfile');
    expect(textAttachmentMime('text/x-tcl')).toBe('text/x-tcl');
  });
});

describe('formatBinaryAttachmentDescriptor — texte rétrogradé par sa taille', function() {
  it('textual → dit « text content », jamais « binary »', function() {
    var d = formatBinaryAttachmentDescriptor({ attId: 'att-1', name: 'big.tcl', mime: 'text/plain', size: 90000, textual: true });
    expect(d).toContain('text content, too large to inline');
    expect(d.indexOf('binary') >= 0).toBe(false);
  });
  it('sans le drapeau → descripteur binaire inchangé', function() {
    var d = formatBinaryAttachmentDescriptor({ attId: 'att-2', name: 'a.bin', mime: 'application/octet-stream', size: 10 });
    expect(d).toContain('binary content, not inlined');
  });
});

// ── _isTextualMime ───────────────────────────────────────────────────────────

describe('_isTextualMime', function() {
  it('text/plain → true', function() {
    expect(_isTextualMime('text/plain')).toBe(true);
  });

  it('text/csv → true', function() {
    expect(_isTextualMime('text/csv')).toBe(true);
  });

  it('application/json → true (allowlist)', function() {
    expect(_isTextualMime('application/json')).toBe(true);
  });

  it('application/xml → true (allowlist)', function() {
    expect(_isTextualMime('application/xml')).toBe(true);
  });

  it('application/x-ndjson → true (allowlist)', function() {
    expect(_isTextualMime('application/x-ndjson')).toBe(true);
  });

  it('application/csv → true (allowlist)', function() {
    expect(_isTextualMime('application/csv')).toBe(true);
  });

  it('APPLICATION/JSON (casse) → true', function() {
    expect(_isTextualMime('APPLICATION/JSON')).toBe(true);
  });

  it('text/plain; charset=utf-8 → true (suffixe toléré)', function() {
    expect(_isTextualMime('text/plain; charset=utf-8')).toBe(true);
  });

  it('application/pdf → false', function() {
    expect(_isTextualMime('application/pdf')).toBe(false);
  });

  it('image/png → false', function() {
    expect(_isTextualMime('image/png')).toBe(false);
  });

  it('application/octet-stream → false', function() {
    expect(_isTextualMime('application/octet-stream')).toBe(false);
  });

  it('null → false', function() {
    expect(_isTextualMime(null)).toBe(false);
  });

  it('undefined → false', function() {
    expect(_isTextualMime(undefined)).toBe(false);
  });

  it('chaîne vide → false', function() {
    expect(_isTextualMime('')).toBe(false);
  });

  it('garbage non-string → false', function() {
    expect(_isTextualMime(42)).toBe(false);
  });
});

// ── formatInlineTextForModel ──────────────────────────────────────────────────
// Invariant : un résultat d'outil textuel rangé en ressource N'EST PAS affiché à
// l'utilisateur (branche store_inline : bloc retiré de _pendingToolBlocks). Sans
// note explicite, le modèle applique BINARY_DOCTRINE et croit que l'application a
// présenté le contenu — il répond « comme tu peux le voir » sur un contenu que
// l'utilisateur n'a jamais eu sous les yeux (bug prod, serveur MCP → JSON).
describe('formatInlineTextForModel', function() {
  it('accole la note de non-présentation au texte, sans l\'altérer', function() {
    var out = formatInlineTextForModel('{"ok":true}');
    expect(out.indexOf('{"ok":true}') === 0).toBe(true);
    expect(out.length > '{"ok":true}'.length).toBe(true);
  });

  it('la note dit explicitement que l\'utilisateur ne voit pas le contenu', function() {
    var out = formatInlineTextForModel('x');
    expect(out.indexOf('ne le voit PAS') > 0).toBe(true);
  });

  it('texte vide → note quand même présente (jamais de résultat nu)', function() {
    expect(formatInlineTextForModel('').indexOf('ne le voit PAS') > 0).toBe(true);
  });

  it('null/undefined → pas de throw, pas de "null" injecté', function() {
    expect(formatInlineTextForModel(null).indexOf('null') === -1).toBe(true);
    expect(formatInlineTextForModel(undefined).indexOf('undefined') === -1).toBe(true);
  });
});

// ── extractResultParts ────────────────────────────────────────────────────────

describe('extractResultParts : nom derive d une URI (lot Z-2)', function() {
  function blobPart(uri) {
    return extractResultParts({ content: [{ type: 'resource',
      resource: { uri: uri, mimeType: 'image/jpeg', blob: 'AAAA' } }] })[0];
  }
  it('query string coupee du nom', function() {
    var p = blobPart('https://images.unsplash.com/photo-1537204696486-967f1b7198c8?fm=jpg&q=60&ixlib=rb-4.1.0');
    expect(p.name).toBe('photo-1537204696486-967f1b7198c8');
  });
  it('fragment coupe du nom', function() {
    expect(blobPart('https://x/y/rapport.pdf#page=3').name).toBe('rapport.pdf');
  });
  it('URL sans query : inchangee', function() {
    expect(blobPart('https://x/y/photo.png').name).toBe('photo.png');
  });
  it('URL finissant par / avec query → repli, jamais un nom vide', function() {
    expect(blobPart('https://x/dossier/?a=1').name).toBe('resource');
  });
  it('l URL complete reste dans originUrl (tracabilite)', function() {
    var u = 'https://x/y/photo.png?w=3000';
    expect(blobPart(u).originUrl).toBe(u);
  });
});

describe('extractResultParts', function() {
  it('résultat vide → liste vide', function() {
    var p = extractResultParts({});
    expect(p.length).toBe(0);
  });

  it('text-only → passthrough', function() {
    var p = extractResultParts({ content: [{ type: 'text', text: 'bonjour' }] });
    expect(p.length).toBe(1);
    expect(p[0].action).toBe('passthrough');
  });

  it('image base64 → store_binary', function() {
    var p = extractResultParts({
      content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }]
    });
    expect(p.length).toBe(1);
    expect(p[0].action).toBe('store_binary');
    expect(p[0].mime).toBe('image/png');
    expect(p[0].fromBase64).toBe('AAAA');
  });

  it('audio → store_binary', function() {
    var p = extractResultParts({
      content: [{ type: 'audio', data: 'BBBB', mimeType: 'audio/mp3' }]
    });
    expect(p[0].action).toBe('store_binary');
    expect(p[0].mime).toBe('audio/mp3');
  });

  it('resource avec blob → store_binary', function() {
    var p = extractResultParts({
      content: [{ type: 'resource', resource: { blob: 'CCCC', mimeType: 'application/pdf', uri: '/a/doc.pdf' } }]
    });
    expect(p[0].action).toBe('store_binary');
    expect(p[0].mime).toBe('application/pdf');
    expect(p[0].name).toBe('doc.pdf');
    expect(p[0].fromBase64).toBe('CCCC');
    expect(p[0].originUrl).toBe('/a/doc.pdf');   // uri du blob → originUrl (lot K §4.1)
  });

  it('web__fetch_resource (2 blocs) → descripteur passthrough + blob store_binary avec originUrl', function() {
    // Contrat de transfert K-server : [TextContent(descripteur), EmbeddedResource(blob)].
    var p = extractResultParts({
      content: [
        { type: 'text', text: 'Resource transférée au client : application/pdf, 1234 octets, depuis https://ex.com/f.pdf.' },
        { type: 'resource', resource: { blob: 'RAW==', mimeType: 'application/pdf', uri: 'https://ex.com/f.pdf' } },
      ]
    });
    expect(p[0].action).toBe('passthrough');   // le descripteur va au modèle intact
    expect(p[1].action).toBe('store_binary');
    expect(p[1].fromBase64).toBe('RAW==');
    expect(p[1].originUrl).toBe('https://ex.com/f.pdf');
    expect(p[1].name).toBe('f.pdf');
  });

  it('image base64 sans uri → store_binary, originUrl null', function() {
    var p = extractResultParts({
      content: [{ type: 'image', data: 'IMG', mimeType: 'image/png' }]
    });
    expect(p[0].action).toBe('store_binary');
    expect(p[0].originUrl == null).toBe(true);   // pas d'origine web pour une image d'outil
  });

  it('resource avec text JSON → store_inline (IDB) + texte brut au modèle', function() {
    var p = extractResultParts({
      content: [{ type: 'resource', resource: { text: '{"a":1}', mimeType: 'application/json', uri: '/data.json' } }]
    });
    expect(p[0].action).toBe('store_inline');
    expect(p[0].mime).toBe('application/json');
    expect(p[0].text).toBe('{"a":1}');
    expect(p[0].name).toBe('data.json');
  });

  it('resource avec text sans uri → store_inline', function() {
    var p = extractResultParts({
      content: [{ type: 'resource', resource: { text: 'hello', mimeType: 'text/plain' } }]
    });
    expect(p[0].action).toBe('store_inline');
  });

  it('resource avec text JSON → texte modèle porteur de la note de non-présentation', function() {
    var p = extractResultParts({
      content: [{ type: 'resource', resource: { text: '{"a":1}', mimeType: 'application/json' } }]
    });
    // Ce que internResourcesFromResult pousse réellement au modèle sur cette branche.
    var sent = formatInlineTextForModel(p[0].text);
    expect(sent.indexOf('{"a":1}') === 0).toBe(true);            // le texte d'abord, intact
    expect(sent.indexOf('ne le voit PAS') > 0).toBe(true);       // suivi de la note
  });

  it('resource_link → passthrough', function() {
    var p = extractResultParts({
      content: [{ type: 'resource_link', uri: 'https://example.com/file' }]
    });
    expect(p[0].action).toBe('passthrough');
  });

  it('mixte : text + image + resource_text', function() {
    var p = extractResultParts({
      content: [
        { type: 'text', text: 'intro' },
        { type: 'image', data: 'IDAT', mimeType: 'image/png' },
        { type: 'resource', resource: { text: '{"result":true}', mimeType: 'application/json' } },
      ]
    });
    expect(p.length).toBe(3);
    expect(p[0].action).toBe('passthrough');
    expect(p[1].action).toBe('store_binary');
    expect(p[2].action).toBe('store_inline');
  });

  it('mime absent sur image → image/png par défaut', function() {
    var p = extractResultParts({ content: [{ type: 'image', data: 'AAAA' }] });
    expect(p[0].mime).toBe('image/png');
  });

  it('resource blob avec mimeType textuel (docs__extract, lot M) → store_inline_from_bytes', function() {
    var p = extractResultParts({
      content: [{ type: 'resource', resource: { blob: 'RVhU', mimeType: 'text/plain', uri: 'data.json' } }]
    });
    expect(p[0].action).toBe('store_inline_from_bytes');
    expect(p[0].mime).toBe('text/plain');
    expect(p[0].name).toBe('data.json');
    expect(p[0].fromBase64).toBe('RVhU');
  });

  it('resource blob avec mimeType application/json → store_inline_from_bytes', function() {
    var p = extractResultParts({
      content: [{ type: 'resource', resource: { blob: 'eyJhIjoxfQ==', mimeType: 'application/json', uri: 'zip-member:att-1/data.json' } }]
    });
    expect(p[0].action).toBe('store_inline_from_bytes');
    expect(p[0].mime).toBe('application/json');
  });

  it('resource blob avec mimeType binaire (application/pdf) → reste store_binary', function() {
    var p = extractResultParts({
      content: [{ type: 'resource', resource: { blob: 'CCCC', mimeType: 'application/pdf', uri: '/a/doc.pdf' } }]
    });
    expect(p[0].action).toBe('store_binary');
  });

  it('resource blob sans mimeType (défaut octet-stream) → reste store_binary', function() {
    var p = extractResultParts({
      content: [{ type: 'resource', resource: { blob: 'CCCC', uri: '/a/doc.bin' } }]
    });
    expect(p[0].action).toBe('store_binary');
    expect(p[0].mime).toBe('application/octet-stream');
  });

  it('resource.text (store_inline) reste inchangé même si mimeType textuel', function() {
    var p = extractResultParts({
      content: [{ type: 'resource', resource: { text: 'hello', mimeType: 'text/plain', uri: '/a.txt' } }]
    });
    expect(p[0].action).toBe('store_inline');
  });
});

// ── formatInlineHandleForModel (handle js__eval, lot M) ──────────────────────
// Contrat de non-régression du bug lot M initial : le handle émis au tour
// d'extraction pour un blob inline res_… ne doit JAMAIS porter de marqueur
// [resource_ref:…] (qui serait ré-inliné en texte complet au tour suivant par
// assembleToolResultForModel → explosion de contexte), et doit porter l'id res_…
// pour js__eval.

describe('formatInlineHandleForModel', function() {
  it('ne contient JAMAIS de marqueur [resource_ref: (non ré-inlinable — cœur du fix lot M)', function() {
    var rec = { id: 'res_abc', class: 'inline', mime: 'application/json', name: 'data.json', size: 4200 };
    var h = formatInlineHandleForModel('res_abc', 'application/json', rec);
    expect(h.indexOf('[resource_ref:') >= 0).toBeFalsy();
  });

  it('porte l\'id res_… pour js__eval', function() {
    var rec = { id: 'res_abc', class: 'inline', mime: 'application/json', name: 'data.json', size: 4200 };
    var h = formatInlineHandleForModel('res_abc', 'application/json', rec);
    expect(h.indexOf('res_abc') >= 0).toBeTruthy();
    expect(h.indexOf('js__eval') >= 0).toBeTruthy();
  });

  it('mentionne blob=<id> et reste compact (taille lisible, pas le contenu)', function() {
    var rec = { id: 'res_x', class: 'inline', mime: 'text/csv', name: 'rows.csv', size: 1048576 };
    var h = formatInlineHandleForModel('res_x', 'text/csv', rec);
    expect(h.indexOf('blob=res_x') >= 0).toBeTruthy();
    expect(h.indexOf('1.0 MB') >= 0).toBeTruthy();   // modelSize, pas les octets
  });

  it('fallback sans rec en cache : descripteur minimal sur id + mime, toujours sans ref', function() {
    var h = formatInlineHandleForModel('res_late', 'text/plain', null);
    expect(h.indexOf('res_late') >= 0).toBeTruthy();
    expect(h.indexOf('text/plain') >= 0).toBeTruthy();
    expect(h.indexOf('[resource_ref:') >= 0).toBeFalsy();
  });

  it('un ref inline reste, LUI, ré-inliné par assembleToolResultForModel (contraste : le handle M n\'en produit pas)', function() {
    // Preuve que la résolution générique EST bien le vecteur qu'on évite :
    // un [resource_ref:] vers un record inline décode tout le contenu.
    var buf = utf8Encode('MEMBRE_ENTIER_DU_ZIP');
    _resourceCache['res_m1'] = { id: 'res_m1', class: 'inline', mime: 'text/plain',
      name: 'm.txt', size: buf.byteLength, data: buf };
    expect(assembleToolResultForModel('[resource_ref:res_m1]')).toBe('MEMBRE_ENTIER_DU_ZIP');
    // …tandis que le handle réellement émis par la branche M ne s'expanse pas :
    var handle = formatInlineHandleForModel('res_m1', 'text/plain', _resourceCache['res_m1']);
    expect(assembleToolResultForModel(handle)).toBe(handle);   // aucun marqueur → inchangé
    delete _resourceCache['res_m1'];
  });
});

// ── assembleToolResultForModel ────────────────────────────────────────────────

describe('assembleToolResultForModel', function() {
  it('chaîne sans ref → passthrough', function() {
    expect(assembleToolResultForModel('bonjour')).toBe('bonjour');
  });

  it('chaîne vide → chaîne vide', function() {
    expect(assembleToolResultForModel('')).toBe('');
  });

  it('ref inconnue → message d\'indisponibilité', function() {
    var r = assembleToolResultForModel('[resource_ref:res_unknown]');
    expect(r.indexOf('not available') >= 0 || r.indexOf('unavailable') >= 0 || r.indexOf('resource') >= 0).toBeTruthy();
  });

  it('ref inline connue → contenu UTF-8 décodé', function() {
    // Simuler un enregistrement dans le cache
    var content = '{"key":"value"}';
    var buf = utf8Encode(content);
    _resourceCache['res_test1'] = { id: 'res_test1', class: 'inline', mime: 'application/json',
      name: 'test.json', size: buf.byteLength, data: buf };
    var result = assembleToolResultForModel('[resource_ref:res_test1]');
    expect(result).toBe(content);
    delete _resourceCache['res_test1'];
  });

  it('ref binary connue → descripteur statique', function() {
    var ab = new ArrayBuffer(100);
    _resourceCache['res_img1'] = { id: 'res_img1', class: 'binary', mime: 'image/png',
      name: 'photo.png', size: 100, data: ab };
    var result = assembleToolResultForModel('[resource_ref:res_img1]');
    expect(result.indexOf('res_img1') >= 0).toBeTruthy();
    expect(result.indexOf('image/png') >= 0).toBeTruthy();
    expect(result.indexOf('photo.png') >= 0).toBeTruthy();
    delete _resourceCache['res_img1'];
  });

  it('multiples refs dans une chaîne', function() {
    var buf = utf8Encode('texte_a');
    _resourceCache['res_a'] = { id: 'res_a', class: 'inline', mime: 'text/plain', name: 'a.txt', size: 7, data: buf };
    var buf2 = utf8Encode('texte_b');
    _resourceCache['res_b'] = { id: 'res_b', class: 'inline', mime: 'text/plain', name: 'b.txt', size: 7, data: buf2 };
    var s = 'intro [resource_ref:res_a] milieu [resource_ref:res_b] fin';
    var result = assembleToolResultForModel(s);
    expect(result).toBe('intro texte_a milieu texte_b fin');
    delete _resourceCache['res_a'];
    delete _resourceCache['res_b'];
  });

  it('chaîne sans marqueur de ref ne déclenche pas de substitution', function() {
    var result = assembleToolResultForModel('[resource autre format]');
    expect(result).toBe('[resource autre format]');
  });
});

// ── resolveResourceRefs (pre-pass thread, maillon anti-ré-inline) ─────────────
describe('resolveResourceRefs', function() {
  it('ne mute pas le message d\'origine (nouvel objet si résolu)', function() {
    var buf = utf8Encode('contenu_res');
    _resourceCache['res_t1'] = { id: 'res_t1', class: 'inline', mime: 'text/plain', name: 't1.txt', size: 11, data: buf };
    var msg = { role: 'tool-ack', result: '[resource_ref:res_t1]' };
    var out = resolveResourceRefs([msg]);
    expect(out[0] === msg).toBe(false);
    expect(msg.result).toBe('[resource_ref:res_t1]');
    expect(out[0].result).toBe('contenu_res');
    delete _resourceCache['res_t1'];
  });

  it('messages non-ack (user/assistant) passent inchangés, même objet', function() {
    var msg = { role: 'user', result: '[resource_ref:res_t2]' };
    var out = resolveResourceRefs([msg]);
    expect(out[0]).toBe(msg);
  });

  it('ack sans marqueur de ref passe inchangé, même objet', function() {
    var msg = { role: 'tool-ack', result: 'rien à résoudre ici' };
    var out = resolveResourceRefs([msg]);
    expect(out[0]).toBe(msg);
  });

  it('ack avec result null/absent passe inchangé', function() {
    var msg = { role: 'tool-ack' };
    var out = resolveResourceRefs([msg]);
    expect(out[0]).toBe(msg);
  });

  it('résout memory-ack aussi bien que tool-ack (isAckRole couvre les deux)', function() {
    var buf = utf8Encode('mem_contenu');
    _resourceCache['res_t3'] = { id: 'res_t3', class: 'inline', mime: 'text/plain', name: 't3.txt', size: 11, data: buf };
    var msg = { role: 'memory-ack', result: '[resource_ref:res_t3]' };
    var out = resolveResourceRefs([msg]);
    expect(out[0].result).toBe('mem_contenu');
    delete _resourceCache['res_t3'];
  });

  it('thread mixte : seuls les acks avec ref sont réécrits, ordre préservé', function() {
    var buf = utf8Encode('X');
    _resourceCache['res_t4'] = { id: 'res_t4', class: 'inline', mime: 'text/plain', name: 't4.txt', size: 1, data: buf };
    var m1 = { role: 'user', content: 'bonjour' };
    var m2 = { role: 'tool-ack', result: '[resource_ref:res_t4]' };
    var m3 = { role: 'assistant', content: 'réponse' };
    var out = resolveResourceRefs([m1, m2, m3]);
    expect(out.length).toBe(3);
    expect(out[0]).toBe(m1);
    expect(out[1].result).toBe('X');
    expect(out[2]).toBe(m3);
    delete _resourceCache['res_t4'];
  });
});

// ── resolveRecallImages (brief A2 / D3 voie b) ────────────────────────────────
describe('resolveRecallImages', function() {
  function ackRecall(over) {
    return Object.assign({ role: 'tool-ack', kind: 'attachment_recalled',
      attId: 'att-1', mime: 'image/jpeg', convId: 'c1' }, over);
  }

  it('ack image avec record en cache → recallImage = dataUrl reconstruite', function() {
    var ab = new ArrayBuffer(3);
    new Uint8Array(ab).set([1, 2, 3]);
    _resourceCache['res_att1'] = { id: 'res_att1', attId: 'att-1', conversationId: 'c1',
      class: 'binary', mime: 'image/jpeg', name: 'p.jpg', data: ab };
    var out = resolveRecallImages([{ role: 'user', content: 'q' }, ackRecall()]);
    var expected = 'data:image/jpeg;base64,' + arrayBufferToBase64(ab);
    expect(out[1].recallImage).toBe(expected);
    // ne mute pas l'entrée d'origine (copie)
    delete _resourceCache['res_att1'];
  });

  it('record absent du cache → ack inchangé, pas de recallImage', function() {
    var out = resolveRecallImages([ackRecall({ attId: 'att-99' })]);
    expect(out[0].recallImage).toBeFalsy();
  });

  it('ack attachment_recalled non-image → ignoré', function() {
    var out = resolveRecallImages([ackRecall({ mime: 'text/plain' })]);
    expect(out[0].recallImage).toBeFalsy();
  });

  it('messages ordinaires et autres acks → passthrough', function() {
    var t = [{ role: 'user', content: 'q' },
             { role: 'tool-ack', kind: 'mcp_call', name: 'srv__x' }];
    var out = resolveRecallImages(t);
    expect(out[0]).toBe(t[0]);
    expect(out[1]).toBe(t[1]);
  });
});

// ── classifyAttachmentKind (pièces jointes, brief A / D1) ─────────────────────

describe('classifyAttachmentKind', function() {
  it('mime image/* → image, quelle que soit l\'extension', function() {
    expect(classifyAttachmentKind('photo.png', 'image/png')).toBe('image');
    expect(classifyAttachmentKind('photo.weird', 'image/jpeg')).toBe('image');
  });
  it('extensions texte connues → text', function() {
    expect(classifyAttachmentKind('notes.txt', 'text/plain')).toBe('text');
    expect(classifyAttachmentKind('readme.md', '')).toBe('text');
    expect(classifyAttachmentKind('data.csv', '')).toBe('text');
    expect(classifyAttachmentKind('app.log', '')).toBe('text');
    expect(classifyAttachmentKind('script.py', '')).toBe('text');
    expect(classifyAttachmentKind('main.js', '')).toBe('text');
    expect(classifyAttachmentKind('style.css', '')).toBe('text');
  });
  it('extension inconnue, mime non-image → binary', function() {
    expect(classifyAttachmentKind('archive.zip', 'application/zip')).toBe('binary');
    expect(classifyAttachmentKind('doc.pdf', 'application/pdf')).toBe('binary');
  });
  it('sans extension, sans mime → binary', function() {
    expect(classifyAttachmentKind('Makefile', '')).toBe('binary');
  });
  it('extension en majuscules reconnue (insensible à la casse)', function() {
    expect(classifyAttachmentKind('NOTES.TXT', '')).toBe('text');
  });
  it('mime image/* prioritaire sur une extension texte homonyme improbable', function() {
    expect(classifyAttachmentKind('scan.txt', 'image/png')).toBe('image');
  });
});

// ── allocateAttId (pièces jointes, brief A / D1) ──────────────────────────────

describe('allocateAttId', function() {
  it('premier appel (compteur 0/undefined) → att-1', function() {
    expect(allocateAttId(0).id).toBe('att-1');
    expect(allocateAttId(undefined).id).toBe('att-1');
  });
  it('incrémente le compteur retourné', function() {
    var a = allocateAttId(0);
    expect(a.counter).toBe(1);
    var b = allocateAttId(a.counter);
    expect(b.id).toBe('att-2');
    expect(b.counter).toBe(2);
  });
  it('séquence monotone sur plusieurs appels', function() {
    var counter = 0;
    var ids = [];
    for (var i = 0; i < 5; i++) {
      var alloc = allocateAttId(counter);
      counter = alloc.counter;
      ids.push(alloc.id);
    }
    expect(ids.join(',')).toBe('att-1,att-2,att-3,att-4,att-5');
  });
  it('ne réutilise jamais un id déjà alloué même en repartant d\'un compteur élevé (troncature)', function() {
    // Simule : 3 attachments alloués (compteur=3), message tronqué par édition,
    // mais le compteur PERSISTE (jamais réinitialisé) — le prochain attachment
    // doit être att-4, pas att-1 (pas de collision avec les entrées IDB orphelines).
    var afterTruncation = allocateAttId(3);
    expect(afterTruncation.id).toBe('att-4');
  });
});

// ── formatAttachmentDescriptor (brief A lot 2, D2 — byte-stable) ──────────────

describe('formatAttachmentDescriptor', function() {
  it('format exact, avec miaou__recall_attachment', function() {
    var d = formatAttachmentDescriptor({ attId: 'att-3', name: 'diagram.png', w: 1280, h: 960, size: 219136 });
    expect(d).toBe('[attachment att-3: image "diagram.png", 1280x960, ' + modelSize(219136) +
      ' — content available via miaou__recall_attachment]');
  });
  it('dérivé uniquement des champs figés (name/w/h/size) — jamais des octets', function() {
    // Deux appels avec les mêmes champs figés produisent EXACTEMENT le même
    // descripteur (byte-stable), peu importe tout autre état.
    var att = { attId: 'att-1', name: 'photo.jpg', w: 800, h: 600, size: 45000 };
    expect(formatAttachmentDescriptor(att)).toBe(formatAttachmentDescriptor(att));
  });
});

// ── formatTextAttachmentBlock (D3) ────────────────────────────────────────────

describe('formatTextAttachmentBlock', function() {
  it('en-tête avec attId et nom, contenu fencé', function() {
    var block = formatTextAttachmentBlock({ attId: 'att-2', name: 'notes.txt' }, 'ligne1\nligne2');
    expect(block).toBe('[attachment att-2: file "notes.txt" — full content inlined below]\n```\nligne1\nligne2\n```');
  });
  it('empreinte (AZ-1) : dans l\'en-tête quand elle est fournie, forme d\'avant sinon', function() {
    var block = formatTextAttachmentBlock({ attId: 'att-2', name: 'notes.txt' }, 'l', 'ab12');
    expect(block).toBe('[attachment att-2: file "notes.txt" — full content inlined below, sha256 ab12]\n```\nl\n```');
  });
  it('texte vide/absent → fence vide, pas de crash', function() {
    var block = formatTextAttachmentBlock({ attId: 'att-1', name: 'x.txt' }, undefined);
    expect(block).toBe('[attachment att-1: file "x.txt" — full content inlined below]\n```\n\n```');
  });
  // Le descripteur TEXTE et le descripteur BINAIRE partagent leur forme
  // d'ouverture (`file "..."`) : c'est la note finale, et elle seule, qui les
  // distingue. Assertion CONJOINTE parce que deux tests séparés passeraient
  // encore si les deux notes refusionnaient en une même formule.
  it('annonce un statut inline OPPOSÉ à celui du descripteur binaire', function() {
    var textBlock = formatTextAttachmentBlock({ attId: 'att-1', name: 'doc.md' }, 'x');
    var binDesc = formatBinaryAttachmentDescriptor({
      attId: 'att-2', name: 'doc.pdf', mime: 'application/pdf', size: 2048,
    });
    expect(textBlock.indexOf('full content inlined below') > -1).toBe(true);
    expect(binDesc.indexOf('binary content, not inlined') > -1).toBe(true);
    expect(binDesc.indexOf('full content inlined below')).toBe(-1);
  });
});

// ── formatBinaryAttachmentDescriptor (brief H — générique, byte-stable) ──────

describe('formatBinaryAttachmentDescriptor', function() {
  it('format exact, note neutre (aucun outil mentionné)', function() {
    var d = formatBinaryAttachmentDescriptor({ attId: 'att-4', name: 'rapport.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 219136 });
    expect(d).toBe('[attachment att-4: file "rapport.docx", application/vnd.openxmlformats-officedocument.wordprocessingml.document, ' +
      modelSize(219136) + ' — binary content, not inlined]');
  });
  it('mime absent → fallback application/octet-stream', function() {
    var d = formatBinaryAttachmentDescriptor({ attId: 'att-1', name: 'x.bin', size: 10 });
    expect(d.indexOf('application/octet-stream') >= 0).toBeTruthy();
  });
  it('dérivé uniquement des champs figés — byte-stable entre deux appels identiques', function() {
    var att = { attId: 'att-2', name: 'archive.zip', mime: 'application/zip', size: 4096 };
    expect(formatBinaryAttachmentDescriptor(att)).toBe(formatBinaryAttachmentDescriptor(att));
  });
  it('générique : même format quel que soit le type de fichier (pas de cas particulier docx)', function() {
    var docx = formatBinaryAttachmentDescriptor({ attId: 'att-1', name: 'a.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 100 });
    var bin = formatBinaryAttachmentDescriptor({ attId: 'att-1', name: 'a.bin', mime: 'application/octet-stream', size: 100 });
    expect(docx.indexOf(' — binary content, not inlined]') >= 0).toBeTruthy();
    expect(bin.indexOf(' — binary content, not inlined]') >= 0).toBeTruthy();
  });
});

// ── buildAttachedMessageContent (D2/D3/H — construction au tour d'attache) ───

describe('buildAttachedMessageContent', function() {
  it('texte seul, aucun attachment → string (pas de content parts inutiles)', function() {
    var c = buildAttachedMessageContent('bonjour', [], []);
    expect(c).toBe('bonjour');
  });
  it('attachment texte seul → string = texte + bloc fencé, pas de tableau', function() {
    var c = buildAttachedMessageContent('regarde ce fichier', [{ att: { attId: 'att-1', name: 'a.txt' }, text: 'contenu' }], []);
    expect(typeof c).toBe('string');
    expect(c.indexOf('regarde ce fichier') === 0).toBeTruthy();
    // Composé DEPUIS le formateur : la forme exacte du bloc est assertée une
    // seule fois (describe formatTextAttachmentBlock), jamais recopiée ici.
    expect(c.indexOf(formatTextAttachmentBlock({ attId: 'att-1', name: 'a.txt' }, 'contenu')) >= 0).toBeTruthy();
  });
  it('attachment image → tableau de content parts OpenAI, une part par image', function() {
    var c = buildAttachedMessageContent('vois cette image', [], [{ att: { attId: 'att-1' }, dataUrl: 'data:image/png;base64,AAA' }]);
    expect(Array.isArray(c)).toBeTruthy();
    expect(c.length).toBe(2);
    expect(c[0].type).toBe('text');
    expect(c[0].text).toBe('vois cette image');
    expect(c[1].type).toBe('image_url');
    expect(c[1].image_url.url).toBe('data:image/png;base64,AAA');
  });
  it('plusieurs images → une part image_url par image, ordre préservé', function() {
    var c = buildAttachedMessageContent('', [], [
      { att: { attId: 'att-1' }, dataUrl: 'data:image/png;base64,AAA' },
      { att: { attId: 'att-2' }, dataUrl: 'data:image/jpeg;base64,BBB' },
    ]);
    expect(c.length).toBe(3);
    expect(c[1].image_url.url).toBe('data:image/png;base64,AAA');
    expect(c[2].image_url.url).toBe('data:image/jpeg;base64,BBB');
  });
  it('texte + attachment texte + image → text part inclut le texte tapé et le bloc fencé', function() {
    var c = buildAttachedMessageContent('titre', [{ att: { attId: 'att-1', name: 'a.txt' }, text: 'X' }],
      [{ att: { attId: 'att-2' }, dataUrl: 'data:image/png;base64,ZZZ' }]);
    expect(Array.isArray(c)).toBeTruthy();
    expect(c[0].text.indexOf('titre') === 0).toBeTruthy();
    expect(c[0].text.indexOf(formatTextAttachmentBlock({ attId: 'att-1', name: 'a.txt' }, 'X')) >= 0).toBeTruthy();
  });
  it('attachment binaire seul → string = texte + descripteur, pas de tableau (brief H)', function() {
    var c = buildAttachedMessageContent('voici un fichier', [], [], [{ attId: 'att-1', name: 'rapport.docx', mime: 'application/msword', size: 5000 }]);
    expect(typeof c).toBe('string');
    expect(c.indexOf('voici un fichier') === 0).toBeTruthy();
    expect(c.indexOf('[attachment att-1: file "rapport.docx"') >= 0).toBeTruthy();
    expect(c.indexOf('binary content, not inlined') >= 0).toBeTruthy();
  });
  it('binaire + image → text part inclut le descripteur binaire, image reste une part séparée', function() {
    var c = buildAttachedMessageContent('titre', [], [{ att: { attId: 'att-2' }, dataUrl: 'data:image/png;base64,ZZZ' }],
      [{ attId: 'att-1', name: 'a.zip', mime: 'application/zip', size: 100 }]);
    expect(Array.isArray(c)).toBeTruthy();
    expect(c[0].text.indexOf('[attachment att-1: file "a.zip"') >= 0).toBeTruthy();
    expect(c[1].type).toBe('image_url');
  });
  it('byte-stabilité tour d\'attache : descripteur binaire identique via buildAttachedMessageContent et formatBinaryAttachmentDescriptor direct', function() {
    var att = { attId: 'att-3', name: 'x.pdf', mime: 'application/pdf', size: 777 };
    var c = buildAttachedMessageContent('', [], [], [att]);
    expect(c.indexOf(formatBinaryAttachmentDescriptor(att)) >= 0).toBeTruthy();
  });
});

// ── prefixTextInContentParts (dispatchSend — injection <miaou_context>) ──────

describe('prefixTextInContentParts', function() {
  it('préfixe la première part texte existante', function() {
    var parts = [{ type: 'text', text: 'bonjour' }, { type: 'image_url', image_url: { url: 'data:x' } }];
    var out = prefixTextInContentParts(parts, 'CTX\n\n');
    expect(out[0].text).toBe('CTX\n\nbonjour');
    expect(out[1].image_url.url).toBe('data:x');
  });
  it('aucune part texte → en crée une en tête', function() {
    var parts = [{ type: 'image_url', image_url: { url: 'data:x' } }];
    var out = prefixTextInContentParts(parts, 'CTX\n\n');
    expect(out.length).toBe(2);
    expect(out[0].type).toBe('text');
    expect(out[0].text).toBe('CTX\n\n');
    expect(out[1].type).toBe('image_url');
  });
  it('ne mute pas le tableau reçu', function() {
    var parts = [{ type: 'text', text: 'a' }];
    prefixTextInContentParts(parts, 'X');
    expect(parts[0].text).toBe('a');
  });
});

// ── collapseAttachedMessageContent (D2 — réécriture UNIQUE parts→descripteur) ─

describe('collapseAttachedMessageContent', function() {
  it('content déjà string → renvoyée telle quelle (idempotence / garde rejeu)', function() {
    expect(collapseAttachedMessageContent('déjà réécrit', [{ kind: 'image', attId: 'att-1' }])).toBe('déjà réécrit');
  });
  it('parts texte + une image → texte + une ligne de descripteur', function() {
    var parts = [{ type: 'text', text: 'voici' }, { type: 'image_url', image_url: { url: 'data:...' } }];
    var atts = [{ attId: 'att-1', name: 'diagram.png', mime: 'image/png', size: 219136, kind: 'image', w: 1280, h: 960 }];
    var out = collapseAttachedMessageContent(parts, atts);
    expect(typeof out).toBe('string');
    expect(out.indexOf('voici') === 0).toBeTruthy();
    expect(out.indexOf('[attachment att-1: image "diagram.png", 1280x960') >= 0).toBeTruthy();
    expect(out.indexOf('base64') >= 0).toBeFalsy();   // zéro base64 résiduel
  });
  it('plusieurs images → une ligne de descripteur par image, dans l\'ordre des attachments', function() {
    var parts = [
      { type: 'text', text: 'deux images' },
      { type: 'image_url', image_url: { url: 'data:AAA' } },
      { type: 'image_url', image_url: { url: 'data:BBB' } },
    ];
    var atts = [
      { attId: 'att-1', name: 'a.png', mime: 'image/png', size: 1000, kind: 'image', w: 10, h: 10 },
      { attId: 'att-2', name: 'b.png', mime: 'image/png', size: 2000, kind: 'image', w: 20, h: 20 },
    ];
    var out = collapseAttachedMessageContent(parts, atts);
    var idxA = out.indexOf('[attachment att-1:');
    var idxB = out.indexOf('[attachment att-2:');
    expect(idxA >= 0 && idxB > idxA).toBeTruthy();
  });
  it('attachments non-image (text/binary) ignorés dans les descripteurs (pas de ligne)', function() {
    var parts = [{ type: 'text', text: 'x' }];
    var atts = [{ attId: 'att-1', name: 'notes.txt', kind: 'text' }];
    var out = collapseAttachedMessageContent(parts, atts);
    expect(out).toBe('x');
  });
  it('parts multiples de type text sont concaténées avant les descripteurs', function() {
    var parts = [{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }];
    var out = collapseAttachedMessageContent(parts, []);
    expect(out).toBe('A\n\nB');
  });
  it('brief H : attachment binaire seul (déjà string dès buildAttachedMessageContent) → no-op, descripteur préservé', function() {
    var att = { attId: 'att-1', name: 'rapport.docx', mime: 'application/msword', size: 5000 };
    var content = buildAttachedMessageContent('salut', [], [], [att]);
    var out = collapseAttachedMessageContent(content, [Object.assign({ kind: 'binary' }, att)]);
    expect(out).toBe(content);
    expect(out.indexOf('binary content, not inlined') >= 0).toBeTruthy();
  });
  it('brief H : binaire + image → descripteur binaire déjà dans la part texte, pas dupliqué par collapse', function() {
    var parts = [
      { type: 'text', text: 'voici\n\n[attachment att-1: file "a.zip", application/zip, 100 B — binary content, not inlined]' },
      { type: 'image_url', image_url: { url: 'data:AAA' } },
    ];
    var atts = [
      { attId: 'att-1', name: 'a.zip', kind: 'binary' },
      { attId: 'att-2', name: 'b.png', mime: 'image/png', size: 10, kind: 'image', w: 1, h: 1 },
    ];
    var out = collapseAttachedMessageContent(parts, atts);
    var firstIdx = out.indexOf('[attachment att-1:');
    var lastIdx = out.lastIndexOf('[attachment att-1:');
    expect(firstIdx >= 0 && firstIdx === lastIdx).toBeTruthy();   // une seule occurrence, pas de doublon
    expect(out.indexOf('[attachment att-2:') >= 0).toBeTruthy();  // le descripteur image, lui, est bien ajouté par collapse
  });
});

// ── Cache session (_resourceCache) — getCachedRecordByAttId / getCachedLibraryEntriesBySpace ──
// Pas de reset public (clearResourceSessionCache supprimée au lot 2) : ids distincts par test.

describe('getCachedRecordByAttId (scan linéaire, double filtre attId + conversationId)', function() {
  it('match exact (attId + conversationId)', function() {
    _cacheRecord({ id: 'r1', attId: 'att-e1', conversationId: 'conv-e1' });
    var rec = getCachedRecordByAttId('att-e1', 'conv-e1');
    expect(rec.id).toBe('r1');
  });
  it('match attId avec conversationId omis → renvoie le premier attId qui matche', function() {
    _cacheRecord({ id: 'r2', attId: 'att-e2', conversationId: 'conv-e2' });
    var rec = getCachedRecordByAttId('att-e2');
    expect(rec.id).toBe('r2');
  });
  it('attId présent mais conversationId différent → null', function() {
    _cacheRecord({ id: 'r3', attId: 'att-e3', conversationId: 'conv-e3' });
    expect(getCachedRecordByAttId('att-e3', 'conv-autre')).toBe(null);
  });
  it('attId absent → null', function() {
    expect(getCachedRecordByAttId('att-inconnu-e4')).toBe(null);
  });
});

describe('getCachedLibraryEntriesBySpace (filtre kind===library ET spaceId)', function() {
  it('cache mêlant attachments et library d\'espaces différents → ne renvoie que ceux du spaceId demandé', function() {
    _cacheRecord({ id: 'att-x1', attId: 'att-x1' });   // attachment, kind absent
    _cacheRecord({ id: 'lib-x1', kind: 'library', spaceId: 'sp-e1' });
    _cacheRecord({ id: 'lib-x2', kind: 'library', spaceId: 'sp-e2' });
    var entries = getCachedLibraryEntriesBySpace('sp-e1');
    expect(entries.length).toBe(1);
    expect(entries[0].id).toBe('lib-x1');
  });
  it('spaceId sans fichier → []', function() {
    expect(getCachedLibraryEntriesBySpace('sp-e-vide')).toEqual([]);
  });
});

// ── makeResourcePresentBlock (routage D8 : image/inline/binary) ───────────────
describe('makeResourcePresentBlock', function() {
  it('record absent ou sans data → null', function() {
    expect(makeResourcePresentBlock(null)).toBe(null);
    expect(makeResourcePresentBlock({ mime: 'image/png' })).toBe(null);
  });

  it('mime image/* → bloc type "image", base64 + mimeType', function() {
    var ab = new ArrayBuffer(4);
    var block = makeResourcePresentBlock({ mime: 'image/png', data: ab });
    expect(block.type).toBe('image');
    expect(block.mimeType).toBe('image/png');
    expect(typeof block.data).toBe('string');
  });

  it('class inline (non-image) → bloc "resource" avec text décodé', function() {
    var buf = utf8Encode('contenu');
    var block = makeResourcePresentBlock({ class: 'inline', mime: 'text/plain', data: buf });
    expect(block.type).toBe('resource');
    expect(block.resource.text).toBe('contenu');
    expect(block.resource.mimeType).toBe('text/plain');
  });

  it('class inline → uri = name, dont renderResourceText tire le nom de téléchargement', function() {
    var buf = utf8Encode('a,b\n1,2');
    var block = makeResourcePresentBlock({ class: 'inline', mime: 'text/csv', name: 'ventes-2026', data: buf });
    expect(block.resource.uri).toBe('ventes-2026');
    // Le nommeur partagé pose l'extension depuis le mime : c'est ce nom-là qui
    // atterrit en data-filename, et non le générique « miaou-snippet.txt ».
    expect(resourceDownloadName(block.resource.uri, block.resource.mimeType)).toBe('ventes-2026.csv');
  });

  it('binary non-image → bloc "resource" avec blob base64 + uri = name', function() {
    var ab = new ArrayBuffer(8);
    var block = makeResourcePresentBlock({ class: 'binary', mime: 'application/pdf', name: 'doc.pdf', data: ab });
    expect(block.type).toBe('resource');
    expect(typeof block.resource.blob).toBe('string');
    expect(block.resource.uri).toBe('doc.pdf');
    expect(block.resource.mimeType).toBe('application/pdf');
  });

  it('mime image prime sur class (image classée inline reste routée image)', function() {
    var ab = new ArrayBuffer(4);
    var block = makeResourcePresentBlock({ class: 'inline', mime: 'image/jpeg', data: ab });
    expect(block.type).toBe('image');
  });
});

// ── appendTextToRecord (lot Y — noyau pur de l'écriture incrémentale) ─────────

describe('appendTextToRecord (lot Y)', function() {
  it('concatène le texte à la fin et met la taille à jour', function() {
    var rec = { id: 'res_a', name: 'r', mime: 'text/plain', data: utf8Encode('abc') };
    var out = appendTextToRecord(rec, 'def');
    expect(out.ok).toBe(true);
    expect(utf8Decode(out.record.data)).toBe('abcdef');
    expect(out.record.size).toBe(6);
    expect(out.appendedLen).toBe(3);
  });

  it('ne mute PAS le record d\'origine (nouvel objet retourné)', function() {
    var rec = { id: 'res_a', name: 'r', mime: 'text/plain', data: utf8Encode('abc'), size: 3 };
    var out = appendTextToRecord(rec, 'def');
    expect(utf8Decode(rec.data)).toBe('abc');
    expect(rec.size).toBe(3);
    expect(out.record === rec).toBe(false);
  });

  it('préserve les autres champs du record (id, name, mime, class)', function() {
    var rec = { id: 'res_a', name: 'sortie.csv', mime: 'text/csv', class: 'inline',
                conversationId: 'c1', data: utf8Encode('x') };
    var out = appendTextToRecord(rec, 'y');
    expect(out.record.id).toBe('res_a');
    expect(out.record.name).toBe('sortie.csv');
    expect(out.record.mime).toBe('text/csv');
    expect(out.record.class).toBe('inline');
    expect(out.record.conversationId).toBe('c1');
  });

  it('append successifs : la taille suit le cumul (pas de perte du déjà-écrit)', function() {
    var rec = { id: 'res_a', mime: 'text/plain', data: utf8Encode('') };
    var a = appendTextToRecord(rec, 'ligne1\n');
    var b = appendTextToRecord(a.record, 'ligne2\n');
    var c = appendTextToRecord(b.record, 'ligne3\n');
    expect(utf8Decode(c.record.data)).toBe('ligne1\nligne2\nligne3\n');
    expect(c.record.size).toBe(21);
  });

  it('UTF-8 multi-octets : la taille est en OCTETS, appendedLen en caractères', function() {
    var rec = { id: 'res_a', mime: 'text/plain', data: utf8Encode('') };
    var out = appendTextToRecord(rec, 'éé');
    expect(out.appendedLen).toBe(2);
    expect(out.record.size).toBe(4);
    expect(utf8Decode(out.record.data)).toBe('éé');
  });

  it('contenu vide → refus explicite, jamais un no-op silencieux', function() {
    var rec = { id: 'res_a', mime: 'text/plain', data: utf8Encode('abc') };
    var out = appendTextToRecord(rec, '');
    expect(out.ok).toBe(false);
    expect(out.message.indexOf('vide') >= 0).toBe(true);
  });

  it('record absent ou sans data → refus, pas de throw', function() {
    expect(appendTextToRecord(null, 'x').ok).toBe(false);
    expect(appendTextToRecord({ id: 'res_a' }, 'x').ok).toBe(false);
  });

  it('dépassement du plafond → REFUS explicite, jamais une troncature', function() {
    // Garde d'entrée vs capacité aval : une ressource au-delà du plafond de blob
    // adressable (MAX_INLINE_BYTES en production) serait illisible par js__eval —
    // l'append doit refuser AVANT. Le cap est injecté ici pour ne pas allouer
    // 64 Mo dans QuickJS ; le défaut de production est vérifié juste après.
    var rec = { id: 'res_a', mime: 'text/plain', data: utf8Encode('abcde') };
    var out = appendTextToRecord(rec, 'xyz', 6);
    expect(out.ok).toBe(false);
    expect(out.message.indexOf('volumineuse') >= 0).toBe(true);
    // Contrôle de prémisse : sans la garde, ce MÊME append aboutirait.
    expect(appendTextToRecord(rec, 'xyz', 100).ok).toBe(true);
  });

  it('cap compté en OCTETS, pas en caractères (UTF-8 multi-octets)', function() {
    var rec = { id: 'res_a', mime: 'text/plain', data: utf8Encode('') };
    // 'ééé' = 3 caractères mais 6 octets : un cap de 5 doit refuser.
    expect(appendTextToRecord(rec, 'ééé', 5).ok).toBe(false);
    expect(appendTextToRecord(rec, 'ééé', 6).ok).toBe(true);
  });

  it('le plafond par défaut est MAX_INLINE_BYTES (garde d\'entrée js__eval)', function() {
    var rec = { id: 'res_a', mime: 'text/plain', data: { byteLength: MAX_INLINE_BYTES } };
    // data factice (byteLength seul) : le contrôle de taille est fait AVANT tout
    // décodage, donc il tombe sans qu'on ait à allouer le buffer.
    var out = appendTextToRecord(rec, 'x');
    expect(out.ok).toBe(false);
    expect(out.message.indexOf('volumineuse') >= 0).toBe(true);
  });
});
