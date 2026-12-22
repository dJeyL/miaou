/* Accueil, page de l'Espace et volet : purs (space-page.js, dock.js, storage.js).
   Le rendu est dans .claude/skills/run-miaou/verify-space-page.mjs et
   verify-dock.mjs. */

describe('teinte des Espaces', function() {
  it('Général : la première teinte ; une teinte lisible est gardée', function() {
    expect(spaceHue({ id: DEFAULT_SPACE_ID })).toBe(SPACE_HUES[0]);
    expect(normalizeSpace({ id: 'a', name: 'A', hue: 265 }).hue).toBe(265);
    expect(normalizeSpace({ id: 'a', name: 'A', hue: 0 }).hue).toBe(0);
  });
  it('absente ou illisible : tirée de l\'id, stable et dans la liste', function() {
    var h = normalizeSpace({ id: 'sp_x1', name: 'A' }).hue;
    expect(SPACE_HUES.indexOf(h) > 0).toBe(true);
    expect(normalizeSpace({ id: 'sp_x1', name: 'B', hue: 'rouge' }).hue).toBe(h);
    expect(normalizeSpace({ id: 'sp_x1', name: 'B', hue: 400 }).hue).toBe(h);
  });
  it('nouvel Espace : la teinte la moins employée', function() {
    expect(nextSpaceHue([{ id: DEFAULT_SPACE_ID, hue: 30 }])).toBe(SPACE_HUES[1]);
    expect(nextSpaceHue([{ id: DEFAULT_SPACE_ID, hue: 30 }, { id: 'b', hue: 330 }])).toBe(200);
    var all = SPACE_HUES.map(function(h, i) { return { id: 's' + i, hue: h }; });
    expect(nextSpaceHue(all)).toBe(SPACE_HUES[0]);
  });
  it('chaque teinte proposée a un nom', function() {
    expect(SPACE_HUES.filter(function(h) { return !SPACE_HUE_NAMES[h]; }).length).toBe(0);
  });
});

describe('Espace jamais touché', function() {
  it('`fresh` n\'est gardé que vrai : toute écriture qui l\'omet ou l\'éteint l\'efface', function() {
    expect(normalizeSpace({ id: 'a', fresh: true }).fresh).toBe(true);
    expect('fresh' in normalizeSpace({ id: 'a' })).toBe(false);
    expect('fresh' in normalizeSpace({ id: 'a', fresh: false })).toBe(false);
  });
});

describe('composerMenuSide', function() {
  it('vers le haut tant que le menu y tient, ou qu\'il n\'y a pas mieux dessous', function() {
    expect(composerMenuSide(300, 500, 220)).toBe('up');
    expect(composerMenuSide(220, 500, 220)).toBe('up');
    expect(composerMenuSide(180, 100, 220)).toBe('up');
  });
  it('vers le bas quand il n\'y tient pas et que la place y est plus grande', function() {
    expect(composerMenuSide(120, 500, 220)).toBe('down');
  });
});

describe('spaceContentLabel', function() {
  it('accords, et une formule pour un Espace vide', function() {
    expect(spaceContentLabel({ files: 0, memories: 0 })).toBe('aucun fichier ni souvenir');
    expect(spaceContentLabel({ files: 1, memories: 2 })).toBe('1 fichier, 2 souvenirs');
    expect(spaceContentLabel({ files: 4, memories: 0 })).toBe('4 fichiers, aucun souvenir');
  });
});

describe('fileExtLabel', function() {
  it('extension, sinon type, sinon repli', function() {
    expect(fileExtLabel('tarifs.xlsx', '')).toBe('XLSX');
    expect(fileExtLabel('page.markdown', '')).toBe('MARK');
    expect(fileExtLabel('photo', 'image/png')).toBe('PNG');
    expect(fileExtLabel('LICENSE', '')).toBe('FIC');
  });
});

describe('clampDockWidth', function() {
  it('bornée par un plancher et par la fenêtre', function() {
    expect(clampDockWidth(100, 1440)).toBe(DOCK_MIN_W);
    expect(clampDockWidth(2000, 1440)).toBe(864);
    expect(clampDockWidth(500, 1440)).toBe(500);
  });
  it('absente ou illisible : le défaut', function() {
    expect(clampDockWidth(undefined, 1440)).toBe(DOCK_DEFAULT_W);
    expect(clampDockWidth(NaN, 1440)).toBe(DOCK_DEFAULT_W);
  });
});
