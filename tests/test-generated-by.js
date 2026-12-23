// Qui a généré un texte : marque { model, server }, où elle est posée, quand elle tombe.

const GB = { model: 'm-un', server: 'Alpha' };
const GB2 = { model: 'm-deux', server: 'Beta' };

describe('authorOf / generatedByHtml / retitleTip', function () {
  it('une paire ou une génération : modèle et NOM du serveur, rien d\'autre', function () {
    expect(authorOf({ model: ' m-un ', server: { id: 's1', name: 'Alpha', key: 'secret' }, lost: false })).toEqual(GB);
    expect(authorOf({ model: 'm-un', server: null })).toEqual({ model: 'm-un' });
  });
  it('sans modèle : aucune marque', function () {
    expect(authorOf(null) === undefined).toBe(true);
    expect(authorOf({ model: '', server: { name: 'Alpha' } }) === undefined).toBe(true);
    expect(generatedByHtml(undefined)).toBe('');
    expect(generatedByHtml({ server: 'Alpha' })).toBe('');
  });
  it('le modèle visible, serveur et modèle dans l\'infobulle, tout échappé', function () {
    const h = generatedByHtml({ model: '<b>m', server: 'A"b' });
    expect(h.indexOf('>&lt;b&gt;m</span>') > 0).toBe(true);
    expect(h.indexOf('<b>') < 0).toBe(true);
    expect(h.indexOf('A"b') < 0).toBe(true);
    expect(generatedByHtml(GB).indexOf('data-tip-detail="Alpha › m-un"') > 0).toBe(true);
  });
  it('bouton de retitrage : le détail seulement si l\'auteur est connu', function () {
    expect(retitleTip(undefined)).toBe('Régénérer le titre');
    expect(retitleTip(GB).detail).toBe('Titre actuel\u00a0: Alpha › m-un');
  });
});

describe('titre : la marque suit celui qui l\'écrit', function () {
  it('généré, il la porte ; retapé, il la perd', function () {
    localStorage.clear();
    saveConversation({ id: 'gb1', title: '', timestamp: 1, messages: [] });
    applyGeneratedTitle('gb1', 'Généré', false, GB);
    expect(loadConversation('gb1').titleBy).toEqual(GB);
    persistConvTitle('gb1', 'Tapé', false);
    expect(loadConversation('gb1').titleBy === undefined).toBe(true);
  });
});

describe('compaction : modèle et serveur survivent à la persistance', function () {
  it('aller et retour', function () {
    const m = Object.assign({ role: 'compaction', content: 'r', ts: 1, reclaimed: 3 }, GB);
    const back = projectConvMessages({ messages: projectThreadToMessages([m]) })[0];
    expect(back.model + '/' + back.server).toBe('m-un/Alpha');
  });
});

describe('fichier : la marque accompagne la description', function () {
  const rec = function (more) {
    return Object.assign({ id: 'file_1', spaceId: 'sp1', kind: 'library', name: 'a.txt', mime: 'text/plain', class: 'inline',
      data: new Uint8Array([97]), size: 1, createdAt: 1 }, more || {});
  };
  it('jamais de marque sans description', function () {
    expect(normalizeLibraryRecord(rec({ description: 'd', descriptionBy: GB })).descriptionBy).toEqual(GB);
    expect('descriptionBy' in normalizeLibraryRecord(rec({ descriptionBy: GB }))).toBe(false);
  });
  it('défaire rend l\'ancienne description ET son auteur, ou son absence', function () {
    const v = makeLibraryVersion(rec({ description: 'avant', descriptionBy: GB }), 'edit', 1);
    const back = _recordFromVersion(rec({ description: 'après', descriptionBy: GB2 }), v);
    expect(back.description).toBe('avant');
    expect(back.descriptionBy).toEqual(GB);
    const old = _recordFromVersion(rec({ description: 'après', descriptionBy: GB2 }), makeLibraryVersion(rec({ description: 'avant' }), 'edit', 1));
    expect('descriptionBy' in old).toBe(false);
  });
});

describe('souvenirs : la marque suit le texte', function () {
  const state = function (memories, proposals) { return { memories: memories, journal: { entries: [], epochs: {} }, proposals: proposals || [] }; };
  const mem = function (id, more) { return Object.assign({ id: id, content: 'a', created_at: 1, updated_at: 1, suppressed: false, scope: 'sp1' }, more || {}); };

  it('ajout automatique : sur le souvenir et au journal', function () {
    const r = memoryApply(state([]), [{ op: 'add', entry: mem('m1'), journalId: 'j1' }], { by: 'auto', generatedBy: GB }, 5);
    expect(r.state.memories[0].generatedBy).toEqual(GB);
    expect(r.state.journal.entries[0].generatedBy).toEqual(GB);
  });
  it('corrigé à la main, il la perd ; l\'annulation la rend', function () {
    const r = memoryApply(state([mem('m1', { origin: 'auto', generatedBy: GB })]), [{ op: 'edit', id: 'm1', content: 'b', journalId: 'j1' }], { by: 'user' }, 5);
    expect('generatedBy' in r.state.memories[0]).toBe(false);
    expect('generatedBy' in r.state.journal.entries[0]).toBe(false);
    expect(memoryUndo(r.state, 'j1', 'e1', 6).state.memories[0].generatedBy).toEqual(GB);
  });
  it('corrigé par un autre modèle, il prend le sien', function () {
    const r = memoryApply(state([mem('m1', { generatedBy: GB })]), [{ op: 'edit', id: 'm1', content: 'b', journalId: 'j1' }], { by: 'model', generatedBy: GB2 }, 5);
    expect(r.state.memories[0].generatedBy).toEqual(GB2);
  });
  it('promu, il la garde', function () {
    const r = memoryApply(state([mem('m1', { generatedBy: GB })]), [{ op: 'promote', id: 'm1', journalId: 'j1' }], { by: 'user' }, 5);
    expect(r.state.memories[0].generatedBy).toEqual(GB);
  });
  it('proposition acceptée : la marque passe au souvenir', function () {
    localStorage.clear();
    commitMemoryOps([{ op: 'propose', proposal: { id: 'p1', spaceId: 'sp1', target: 'profile', op: 'add', memId: null, spaceMemId: null, before: null, content: 'x' } }],
      { by: 'auto', generatedBy: GB });
    expect(loadMemoryProposals()[0].generatedBy).toEqual(GB);
    expect(acceptMemoryProposal('p1').ok).toBe(true);
    expect(loadMemories()[0].generatedBy).toEqual(GB);
  });
  it('proposition dont la copie est retapée : plus de marque', function () {
    const p = { id: 'p1', spaceId: 'sp1', target: 'profile', op: 'add', memId: null, spaceMemId: 'm1', before: null, content: 'a', state: 'pending', generatedBy: GB };
    const r = memoryApply(state([mem('m1', { generatedBy: GB })], [p]), [{ op: 'edit', id: 'm1', content: 'b', journalId: 'j1' }], { by: 'user' }, 5);
    expect(r.state.proposals[0].content).toBe('b');
    expect('generatedBy' in r.state.proposals[0]).toBe(false);
  });
});

describe('le modèle ne reçoit jamais la marque', function () {
  it('souvenirs, résumé léger et manifeste de bibliothèque', function () {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'a', scope: 'sp1' }, { by: 'auto', generatedBy: GB });
    const seen = JSON.stringify([
      _liveMemoryEntries('space', 'sp1'),
      summaryLight({ id: 'c', title: 't', timestamp: 1, summary: 's', keywords: [], generatedBy: GB }),
      buildLibraryManifestBlock([{ id: 'file_1', name: 'a', mime: 'text/plain', size: 1, createdAt: 1, description: 'd', descriptionBy: GB }], 'E'),
    ]);
    expect(seen.indexOf('m-un')).toBe(-1);
    expect(seen.indexOf('"a"') > 0).toBe(true);
  });
});
