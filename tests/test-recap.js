// Récapitulatif au retour : purs (utils.js). L'affichage : verify-recap.mjs.

describe('recapFor', function () {
  const H = 3600 * 1000;
  const thread = [{ role: 'user', content: 'q', ts: 1000 }, { role: 'assistant', content: 'r', ts: 2000 }];
  const entry = (o) => Object.assign({ summary: 'S', state: 'E', messageCount: 2 }, o);

  it('24 h après le dernier message, pas avant', function () {
    expect(recapFor(thread, entry(), 2000 + 24 * H).state).toBe('E');
    expect(recapFor(thread, entry(), 2000 + 24 * H - 1)).toBe(null);
  });
  it('résumé absent, supprimé, sans phrase ou en retard : rien', function () {
    const now = 2000 + 48 * H;
    expect(recapFor(thread, null, now)).toBe(null);
    expect(recapFor(thread, entry({ suppressed: true }), now)).toBe(null);
    expect(recapFor(thread, entry({ state: undefined }), now)).toBe(null);
    expect(recapFor(thread, entry({ messageCount: 1 }), now)).toBe(null);
  });
  it('fil vide ou sans horodatage : rien', function () {
    expect(recapFor([], entry({ messageCount: 0 }), 1e15)).toBe(null);
    expect(recapFor([{ role: 'user', content: 'q' }], entry({ messageCount: 1 }), 1e15)).toBe(null);
  });
});

describe('normalizeSummaryState', function () {
  it('texte simple, sur une ligne', function () {
    expect(normalizeSummaryState(' `git reset` fait.\nReste **tout**. ')).toBe('git reset fait. Reste tout.');
  });
  it('absent, d\'un autre type ou trop long : vide', function () {
    expect(normalizeSummaryState(undefined)).toBe('');
    expect(normalizeSummaryState({ a: 1 })).toBe('');
    expect(normalizeSummaryState('a'.repeat(RECAP_STATE_MAX + 1))).toBe('');
  });
});
