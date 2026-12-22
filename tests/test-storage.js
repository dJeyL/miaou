// tests/test-storage.js
// Adapter les noms de fonctions selon l'implémentation réelle.

describe('loadSettings (valeurs par défaut)', function() {
  it('retourne "propose" comme mode mémoire par défaut', function() {
    localStorage.clear();
    var s = loadSettings();
    expect(s.summaryInjectionMode).toBe('propose');
  });
  it('describeFiles par défaut à true (D7, lot Cbis)', function() {
    localStorage.clear();
    var s = loadSettings();
    expect(s.describeFiles).toBe(true);
  });
  it('describeFiles persiste à false quand explicitement désactivé', function() {
    localStorage.clear();
    saveSettings({ describeFiles: false });
    var s = loadSettings();
    expect(s.describeFiles).toBe(false);
  });
});

describe('saveSettings / loadSettings', function() {
  it('persiste et restitue le modèle', function() {
    localStorage.clear();
    saveSettings({ url: 'http://test/v1', key: '', model: 'gemma4:26b-nvfp4', summaryInjectionMode: 'auto' });
    var s = loadSettings();
    expect(s.model).toBe('gemma4:26b-nvfp4');
    expect(s.summaryInjectionMode).toBe('auto');
  });
});

describe('showModelSelector (sélecteur de modèle composer)', function() {
  it('est masqué par défaut', function() {
    localStorage.clear();
    expect(loadSettings().showModelSelector).toBe(false);
  });
  it('persiste l\'activation', function() {
    localStorage.clear();
    saveSettings({ showModelSelector: true });
    expect(loadSettings().showModelSelector).toBe(true);
  });
});

describe('sidebarWidth (largeur de la sidebar)', function() {
  it('vaut 264 par défaut', function() {
    localStorage.clear();
    expect(loadSettings().sidebarWidth).toBe(264);
  });
  it('persiste une largeur redimensionnée', function() {
    localStorage.clear();
    saveSettings({ sidebarWidth: 420 });
    expect(loadSettings().sidebarWidth).toBe(420);
  });
});

describe('activeModel (override conv vs modèle par défaut)', function() {
  it('retombe sur le modèle des réglages sans override de conversation', function() {
    localStorage.clear();
    saveSettings({ model: 'gemma4:26b-nvfp4' });
    // currentConvModel vaut '' à l'état initial → fallback sur le défaut.
    expect(activeModel()).toBe('gemma4:26b-nvfp4');
  });
});

describe('activeReasoningEffort (override conv vs niveau par défaut)', function() {
  it('retombe sur le niveau des réglages sans override de conversation', function() {
    localStorage.clear();
    saveSettings({ reasoningEffort: 'high' });
    // currentConvReasoningEffort vaut '' à l'état initial → fallback sur le défaut.
    expect(activeReasoningEffort()).toBe('high');
  });
  it('vaut \'\' (aucun paramètre) sans réglage ni override', function() {
    localStorage.clear();
    saveSettings({});
    expect(activeReasoningEffort()).toBe('');
  });
});

// Overrides de conversation en sommeil quand leur sélecteur est masqué : la
// variable d'écran garde la valeur (rien d'effacé), la lecture ne la sert plus.
describe('overrides de conversation : en sommeil sous sélecteur masqué', function() {
  it('modèle : masqué → défaut des réglages ; affiché → override', function() {
    var save = currentConvModel;
    localStorage.clear();
    try {
      currentConvModel = 'autre-modele';
      saveSettings({ model: 'defaut', showModelSelector: false });
      expect(activeModel()).toBe('defaut');
      expect(modelForConv('autre-modele')).toBe('defaut');
      expect(currentConvModel).toBe('autre-modele');
      saveSettings({ showModelSelector: true });
      expect(activeModel()).toBe('autre-modele');
      expect(modelForConv('autre-modele')).toBe('autre-modele');
      expect(modelForConv('')).toBe('defaut');
    } finally {
      currentConvModel = save;
      localStorage.clear();
    }
  });
  it('raisonnement : masqué → défaut des réglages ; affiché → override', function() {
    var save = currentConvReasoningEffort;
    localStorage.clear();
    try {
      currentConvReasoningEffort = 'high';
      saveSettings({ reasoningEffort: 'low', showReasoningSelector: false });
      expect(activeReasoningEffort()).toBe('low');
      expect(reasoningEffortForConv('high')).toBe('low');
      expect(currentConvReasoningEffort).toBe('high');
      saveSettings({ showReasoningSelector: true });
      expect(activeReasoningEffort()).toBe('high');
      expect(reasoningEffortForConv('')).toBe('low');
    } finally {
      currentConvReasoningEffort = save;
      localStorage.clear();
    }
  });
  it('les deux réglages sont indépendants', function() {
    localStorage.clear();
    try {
      saveSettings({ model: 'defaut', reasoningEffort: 'low', showModelSelector: true, showReasoningSelector: false });
      expect(modelForConv('autre')).toBe('autre');
      expect(reasoningEffortForConv('high')).toBe('low');
    } finally {
      localStorage.clear();
    }
  });
});

describe('flag vision manuel par (serveur, modèle) — D5 brief A2', function() {
  it('normalizeApiServer : map vision par défaut vide, ne garde que les false', function() {
    var s = normalizeApiServer({ name: 'S', url: 'u', model: 'm',
      vision: { a: false, b: true, c: false } });
    expect(s.vision.a).toBe(false);
    expect(s.vision.c).toBe(false);
    // 'b: true' n'est pas conservé (true = équivaut à absent = envoyer)
    expect('b' in s.vision).toBeFalsy();
  });
  it('normalizeApiServer : vision absent → map vide, pas de crash', function() {
    var s = normalizeApiServer({ name: 'S', url: 'u', model: 'm' });
    expect(s.vision).toEqual({});
  });
  it('serverModelVisionEnabled : true par défaut (modèle inconnu de la map)', function() {
    expect(serverModelVisionEnabled({ vision: {} }, 'gemma')).toBe(true);
    expect(serverModelVisionEnabled({ vision: { autre: false } }, 'gemma')).toBe(true);
  });
  it('serverModelVisionEnabled : false seulement si explicitement marqué', function() {
    expect(serverModelVisionEnabled({ vision: { gemma: false } }, 'gemma')).toBe(false);
  });
  it('serverModelVisionEnabled : serveur nul/sans map → true (envoyer)', function() {
    expect(serverModelVisionEnabled(null, 'm')).toBe(true);
    expect(serverModelVisionEnabled({}, 'm')).toBe(true);
  });

  // `promptOrder` : propriété MESURÉE du backend (où il place les définitions
  // d'outils dans le prompt assemblé), pas une préférence d'affichage. Le défaut
  // conserve le comportement d'avant le réglage — un serveur déjà enregistré ne
  // doit pas voir son inspecteur changer d'ordre au premier chargement.
  it('normalizePromptOrder : défaut tools-first pour absent/inconnu/vide', function() {
    expect(normalizePromptOrder(undefined)).toBe('tools-first');
    expect(normalizePromptOrder('')).toBe('tools-first');
    expect(normalizePromptOrder('vllm')).toBe('tools-first');
    expect(normalizePromptOrder(null)).toBe('tools-first');
  });

  it('normalizePromptOrder : conserve les deux valeurs mesurées', function() {
    expect(normalizePromptOrder('tools-first')).toBe('tools-first');
    expect(normalizePromptOrder('tools-last')).toBe('tools-last');
  });

  it('normalizeApiServer : promptOrder posé par défaut, valeur explicite conservée', function() {
    expect(normalizeApiServer({ name: 'S', url: 'u', model: 'm' }).promptOrder).toBe('tools-first');
    expect(normalizeApiServer({ name: 'S', url: 'u', model: 'm', promptOrder: 'tools-last' }).promptOrder).toBe('tools-last');
  });
});

describe('hasSubstance (piège 5 — seuil conversation avortée)', function() {
  it('1 user substantiel + 1 assistant substantiel → true', function() {
    expect(hasSubstance([
      { role: 'user', content: 'une question suffisamment longue' },
      { role: 'assistant', content: 'une réponse suffisamment longue' },
    ])).toBe(true);
  });
  it('assistant trivial (< 8 car.) ne compte pas → false', function() {
    expect(hasSubstance([
      { role: 'user', content: 'une question suffisamment longue' },
      { role: 'assistant', content: 'ok' },
    ])).toBe(false);
  });
  it('2 users substantiels, 0 assistant → false', function() {
    expect(hasSubstance([
      { role: 'user', content: 'première question assez longue' },
      { role: 'user', content: 'deuxième question assez longue' },
    ])).toBe(false);
  });
  it('tableau vide → false', function() {
    expect(hasSubstance([])).toBe(false);
  });
  it('non-array (null/undefined/string) → false (garde Array.isArray)', function() {
    expect(hasSubstance(null)).toBe(false);
    expect(hasSubstance(undefined)).toBe(false);
    expect(hasSubstance('x')).toBe(false);
  });
  it('content non-string (content parts/objet) ignoré (len=0)', function() {
    expect(hasSubstance([
      { role: 'user', content: [] },
      { role: 'assistant', content: 'une réponse suffisamment longue' },
    ])).toBe(false);
  });
  it('exactement 8 caractères compte (borne >=8, pas >8)', function() {
    expect(hasSubstance([
      { role: 'user', content: 'abcdefgh' },
      { role: 'assistant', content: 'abcdefgh' },
    ])).toBe(true);
  });
});

describe('migration localStorage -> IDB (U-2, helpers purs)', function() {
  it('parseLegacyConversations garde les conversations identifiables', function() {
    var out = parseLegacyConversations(JSON.stringify([
      { id: 'c1', title: 'A', messages: [] },
      { id: 'c2', title: 'B', messages: [] }
    ]));
    expect(out.length).toBe(2);
    expect(out[0].id).toBe('c1');
  });

  it('parseLegacyConversations ignore les entrees sans id exploitable', function() {
    var out = parseLegacyConversations(JSON.stringify([
      { id: 'c1' }, { title: 'sans id' }, null, { id: '' }, { id: 42 }
    ]));
    expect(out.length).toBe(1);
    expect(out[0].id).toBe('c1');
  });

  it('parseLegacyConversations : cle absente = rien a migrer (tableau vide)', function() {
    expect(parseLegacyConversations(null).length).toBe(0);
    expect(parseLegacyConversations(undefined).length).toBe(0);
  });

  it('parseLegacyConversations : contenu illisible = null (ne pas purger)', function() {
    expect(parseLegacyConversations('pas du json')).toBe(null);
    expect(parseLegacyConversations('{"pas":"un tableau"}')).toBe(null);
  });

  it('parseLegacySummaries convertit l objet indexe en tableau de records', function() {
    var out = parseLegacySummaries(JSON.stringify({
      c1: { summary: 'x' },
      c2: { summary: 'y', suppressed: true }
    }));
    expect(out.length).toBe(2);
    var byId = {};
    out.forEach(function(e) { byId[e.id] = e; });
    expect(byId.c1.summary).toBe('x');
    expect(byId.c2.suppressed).toBe(true);
  });

  it('parseLegacySummaries retablit id depuis la cle (keyPath du store)', function() {
    var out = parseLegacySummaries(JSON.stringify({ c1: { summary: 'sans id interne' } }));
    expect(out[0].id).toBe('c1');
  });

  it('parseLegacySummaries fait primer la cle sur un id interne divergent', function() {
    var out = parseLegacySummaries(JSON.stringify({ c1: { id: 'autre', summary: 'x' } }));
    expect(out[0].id).toBe('c1');
  });

  it('parseLegacySummaries : cle absente = rien a migrer (tableau vide)', function() {
    expect(parseLegacySummaries(null).length).toBe(0);
    expect(parseLegacySummaries(undefined).length).toBe(0);
  });

  it('parseLegacySummaries : contenu illisible ou de forme inattendue = null', function() {
    expect(parseLegacySummaries('nope')).toBe(null);
    expect(parseLegacySummaries('[]')).toBe(null);
  });

  it('selectRecordsToMigrate sur du null n ecrit rien', function() {
    expect(selectRecordsToMigrate(null, new Set()).length).toBe(0);
  });

  it('selectRecordsToMigrate ecarte ce qui est deja en base', function() {
    var todo = selectRecordsToMigrate(
      [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }],
      new Set(['c2'])
    );
    expect(todo.length).toBe(2);
    expect(todo[0].id).toBe('c1');
    expect(todo[1].id).toBe('c3');
  });

  it('selectRecordsToMigrate accepte un tableau d ids', function() {
    var todo = selectRecordsToMigrate([{ id: 'c1' }, { id: 'c2' }], ['c1']);
    expect(todo.length).toBe(1);
    expect(todo[0].id).toBe('c2');
  });

  it('selectRecordsToMigrate sans base existante garde tout', function() {
    expect(selectRecordsToMigrate([{ id: 'c1' }, { id: 'c2' }], null).length).toBe(2);
  });
});

describe('selectBackfillCandidates (index + substance)', function() {
  // Cœur pur du backfill (lot U-1) : la lecture des conversations est passée en
  // IDB (async), l'invariant testable est le prédicat de sélection.
  var SUBSTANTIAL = [
    { role: 'user', content: 'une question assez longue' },
    { role: 'assistant', content: 'une réponse assez longue' },
  ];
  it('retient une conversation sans entrée de résumé et avec substance', function() {
    var cands = selectBackfillCandidates([{ id: 'c1', messages: SUBSTANTIAL }], {});
    expect(cands.length).toBe(1);
    expect(cands[0].id).toBe('c1');
  });
  it('exclut une conversation déjà indexée (résumé)', function() {
    var cands = selectBackfillCandidates([{ id: 'c1', messages: SUBSTANTIAL }], { c1: { id: 'c1', summary: 'x' } });
    expect(cands.length).toBe(0);
  });
  it('exclut une conversation tombstonée (compte comme présente)', function() {
    var cands = selectBackfillCandidates([{ id: 'c1', messages: SUBSTANTIAL }], { c1: { id: 'c1', suppressed: true } });
    expect(cands.length).toBe(0);
  });
  it('exclut une conversation sans substance', function() {
    var cands = selectBackfillCandidates([{ id: 'c1', messages: [{ role: 'user', content: 'ok' }] }], {});
    expect(cands.length).toBe(0);
  });
  it('entrées nulles ignorées, pas d\'exception', function() {
    expect(selectBackfillCandidates([null, undefined], {}).length).toBe(0);
    expect(selectBackfillCandidates(null, null).length).toBe(0);
  });
});

describe('Serveurs API : migration one-shot (miaou-api-servers)', function() {
  it('clé absente + settings avec url/model → crée "Par défaut" et l\'active', function() {
    localStorage.clear();
    localStorage.setItem('miaou-settings', JSON.stringify({ url: 'http://a/v1', model: 'model-a' }));
    var arr = loadApiServers();
    expect(arr.length).toBe(1);
    expect(arr[0].name).toBe('Par défaut');
    expect(getActiveApiServerId()).toBe(arr[0].id);
  });
  it('clé absente + settings sans url → [] et pas de serveur actif', function() {
    localStorage.clear();
    localStorage.setItem('miaou-settings', JSON.stringify({ model: 'model-a' }));
    var arr = loadApiServers();
    expect(arr.length).toBe(0);
    expect(getActiveApiServerId()).toBe('');
  });
  it('clé déjà présente (même []) → migration ne fait rien (one-shot)', function() {
    localStorage.clear();
    localStorage.setItem('miaou-api-servers', JSON.stringify([]));
    localStorage.setItem('miaou-settings', JSON.stringify({ url: 'http://a/v1', model: 'model-a' }));
    var arr = loadApiServers();
    expect(arr.length).toBe(0);
  });
});

describe('Serveurs API : seed de build (seedBuildApiServersIfNeeded)', function() {
  var cfg = [
    { name: 'Interne', url: 'http://interne/v1', model: 'm1' },
    { name: 'Cloud', url: 'https://cloud/v1', model: 'm2', authorization_token: 'jeton' },
  ];
  it('install neuve : cartes créées dans l\'ordre, jeton repris en key, premier actif', function() {
    localStorage.clear();
    seedBuildApiServersIfNeeded(cfg, true);
    var arr = JSON.parse(localStorage.getItem('miaou-api-servers'));
    expect(arr.map(function (s) { return s.name; }).join(',')).toBe('Interne,Cloud');
    expect(arr[1].key).toBe('jeton');
    expect(arr[0].model).toBe('m1');
    expect(getActiveApiServerId()).toBe(arr[0].id);
  });
  it('utilisateur existant avec une carte à la même URL : rien de doublé, actif inchangé', function() {
    localStorage.clear();
    saveApiServersRaw([{ id: 's1', name: 'Mien', url: 'http://interne/v1/', key: 'k' }]);
    seedBuildApiServersIfNeeded(cfg, false);
    var arr = JSON.parse(localStorage.getItem('miaou-api-servers'));
    expect(arr.map(function (s) { return s.name; }).join(',')).toBe('Mien,Cloud');
    expect(arr[0].key).toBe('k');
    expect(getActiveApiServerId()).toBe('');
    expect(activeApiServer().id).toBe('s1');
  });
  it('une carte seedée puis supprimée ne revient pas', function() {
    localStorage.clear();
    seedBuildApiServersIfNeeded(cfg, true);
    saveApiServersRaw([]);
    seedBuildApiServersIfNeeded(cfg, false);
    expect(JSON.parse(localStorage.getItem('miaou-api-servers')).length).toBe(0);
  });
  it('config vide : rien n\'est écrit, pas même la sentinelle', function() {
    localStorage.clear();
    seedBuildApiServersIfNeeded([], true);
    expect(localStorage.getItem('miaou-api-seeded')).toBe(null);
  });
});

describe('Serveurs API : CRUD (upsert/delete/get/activeApiServer/activeApiConfig)', function() {
  it('upsertApiServer insère puis met à jour par id', function() {
    localStorage.clear();
    saveApiServersRaw([]);
    upsertApiServer({ id: 's1', name: 'A', url: 'http://a/v1' });
    expect(loadApiServers().length).toBe(1);
    upsertApiServer({ id: 's1', name: 'A renommé', url: 'http://a/v1' });
    var arr = loadApiServers();
    expect(arr.length).toBe(1);
    expect(arr[0].name).toBe('A renommé');
    upsertApiServer({ id: 's2', name: 'B', url: 'http://b/v1' });
    expect(loadApiServers().length).toBe(2);
  });
  it('deleteApiServer retire par id', function() {
    localStorage.clear();
    saveApiServersRaw([{ id: 's1', name: 'A' }, { id: 's2', name: 'B' }]);
    var arr = deleteApiServer('s1');
    expect(arr.length).toBe(1);
    expect(arr[0].id).toBe('s2');
  });
  it('getApiServer trouve ou null', function() {
    localStorage.clear();
    saveApiServersRaw([{ id: 's1', name: 'A' }]);
    expect(getApiServer('s1').name).toBe('A');
    expect(getApiServer('inconnu')).toBe(null);
  });
  it('activeApiServer : id actif périmé → retombe sur le premier du tableau', function() {
    localStorage.clear();
    saveApiServersRaw([{ id: 's1', name: 'A' }, { id: 's2', name: 'B' }]);
    setActiveApiServerId('id-inexistant');
    expect(activeApiServer().id).toBe('s1');
  });
  it('normalizeApiServer : disabled false par défaut, true seulement si strictement true', function() {
    expect(normalizeApiServer({ name: 'S', url: 'u' }).disabled).toBe(false);
    expect(normalizeApiServer({ name: 'S', url: 'u', disabled: false }).disabled).toBe(false);
    expect(normalizeApiServer({ name: 'S', url: 'u', disabled: 'oui' }).disabled).toBe(false);
    expect(normalizeApiServer({ name: 'S', url: 'u', disabled: true }).disabled).toBe(true);
  });
  it('listSelectableApiServers : exclut les désactivés et ceux sans URL', function() {
    localStorage.clear();
    saveApiServersRaw([
      normalizeApiServer({ id: 's1', name: 'A', url: 'http://a/v1' }),
      normalizeApiServer({ id: 's2', name: 'B', url: 'http://b/v1', disabled: true }),
      normalizeApiServer({ id: 's3', name: 'C', url: '' }),
    ]);
    var ids = listSelectableApiServers().map(function(s) { return s.id; });
    expect(ids.join(',')).toBe('s1');
  });
  it('activeApiServer : repli ignore les serveurs désactivés', function() {
    localStorage.clear();
    saveApiServersRaw([
      normalizeApiServer({ id: 's1', name: 'A', url: 'http://a/v1', disabled: true }),
      normalizeApiServer({ id: 's2', name: 'B', url: 'http://b/v1' }),
    ]);
    setActiveApiServerId('id-inexistant');
    expect(activeApiServer().id).toBe('s2');
  });
  it('activeApiServer : un serveur désactivé EXPLICITEMENT actif le reste', function() {
    localStorage.clear();
    saveApiServersRaw([
      normalizeApiServer({ id: 's1', name: 'A', url: 'http://a/v1', disabled: true }),
      normalizeApiServer({ id: 's2', name: 'B', url: 'http://b/v1' }),
    ]);
    setActiveApiServerId('s1');
    expect(activeApiServer().id).toBe('s1');
  });
  it('activeApiServer : tous désactivés → premier du tableau (jamais null si un serveur existe)', function() {
    localStorage.clear();
    saveApiServersRaw([
      normalizeApiServer({ id: 's1', name: 'A', url: 'http://a/v1', disabled: true }),
      normalizeApiServer({ id: 's2', name: 'B', url: 'http://b/v1', disabled: true }),
    ]);
    setActiveApiServerId('');
    expect(activeApiServer().id).toBe('s1');
  });
  it('activeApiServer : aucun serveur → null', function() {
    localStorage.clear();
    saveApiServersRaw([]);
    expect(activeApiServer()).toBe(null);
  });
  it('activeApiConfig : model du serveur actif si présent', function() {
    localStorage.clear();
    saveApiServersRaw([{ id: 's1', name: 'A', url: 'http://a/v1', key: 'k', model: 'model-a' }]);
    setActiveApiServerId('s1');
    expect(activeApiConfig()).toEqual({ url: 'http://a/v1', key: 'k', model: 'model-a' });
  });
  it('activeApiConfig : model vide sur le serveur actif → filet loadSettings().model', function() {
    localStorage.clear();
    saveSettings({ model: 'legacy-model' });
    saveApiServersRaw([{ id: 's1', name: 'A', url: 'http://a/v1', key: '', model: '' }]);
    setActiveApiServerId('s1');
    expect(activeApiConfig().model).toBe('legacy-model');
  });
  it('activeApiConfig : aucun serveur → url/key vides, model de loadSettings()', function() {
    localStorage.clear();
    saveSettings({ model: 'legacy-model' });
    saveApiServersRaw([]);
    expect(activeApiConfig()).toEqual({ url: '', key: '', model: 'legacy-model' });
  });
});

describe('normalizeMcpServer (defaults et coercition)', function() {
  it('objet vide → tous les defaults', function() {
    var s = normalizeMcpServer({});
    expect(s.name).toBe('');
    expect(s.url).toBe('');
    expect(s.enabled).toBe(true);
    expect(s.authorization_token).toBe('');
    expect(s.timeout_s).toBe(30);
    expect(s.toolAllowlist).toEqual([]);
    expect(s.toolDenylist).toEqual([]);
  });
  it('objet complet → valeurs conservées', function() {
    var s = normalizeMcpServer({
      name: 'jira', url: 'https://h/mcp', enabled: false,
      authorization_token: 'tok', timeout_s: 5,
      toolAllowlist: ['a'], toolDenylist: ['b'],
    });
    expect(s.name).toBe('jira');
    expect(s.enabled).toBe(false);
    expect(s.authorization_token).toBe('tok');
    expect(s.timeout_s).toBe(5);
    expect(s.toolAllowlist).toEqual(['a']);
    expect(s.toolDenylist).toEqual(['b']);
  });
  it('champs de type inattendu → coercition (timeout non-positif, listes non-array)', function() {
    var s = normalizeMcpServer({ timeout_s: -5, toolAllowlist: 'x', toolDenylist: null });
    expect(s.timeout_s).toBe(30);
    expect(s.toolAllowlist).toEqual([]);
    expect(s.toolDenylist).toEqual([]);
  });
  // Le transport HTTP+SSE historique n'a jamais été implémenté et son champ a
  // été retiré : une carte ancienne qui le porte encore le perd à la
  // normalisation, au lieu de le traîner à chaque réécriture.
  it('champ `transport` hérité d\'une carte ancienne → retiré', function() {
    var s = normalizeMcpServer({ name: 'old', url: 'https://h/sse', transport: 'sse' });
    expect('transport' in s).toBe(false);
    expect(s.url).toBe('https://h/sse');
  });
});

describe('getMcpServer / deleteMcpServer (clé d\'identité = name)', function() {
  it('getMcpServer trouve par name ou null', function() {
    localStorage.clear();
    upsertMcpServer({ name: 'jira', url: 'https://h/mcp' });
    expect(getMcpServer('jira').url).toBe('https://h/mcp');
    expect(getMcpServer('inconnu')).toBe(null);
  });
});

describe('toggleConversationPin (épinglage)', function() {
  it('bascule pinned à true puis false et persiste', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 't', timestamp: 1, messages: [] });
    expect(toggleConversationPin('c1')).toBe(true);
    expect(loadConversation('c1').pinned).toBe(true);
    expect(toggleConversationPin('c1')).toBe(false);
    expect(loadConversation('c1').pinned).toBe(false);
  });
  it('retourne null pour une conversation inexistante', function() {
    localStorage.clear();
    expect(toggleConversationPin('nope')).toBe(null);
  });
  it('expose pinned dans listAllConversations', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 't', timestamp: 1, messages: [] });
    toggleConversationPin('c1');
    var c = listAllConversations().find(function(x) { return x.id === 'c1'; });
    expect(c.pinned).toBe(true);
  });
});

describe('listAllConversations — tri par updatedAt', function() {
  it('expose updatedAt si présent', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 't', timestamp: 1, updatedAt: 99, messages: [] });
    var c = listAllConversations().find(function(x) { return x.id === 'c1'; });
    expect(c.updatedAt).toBe(99);
  });
  it('trie par updatedAt quand présent, indépendamment de timestamp', function() {
    localStorage.clear();
    saveConversation({ id: 'old', title: 'a', timestamp: 10, updatedAt: 200, messages: [] });
    saveConversation({ id: 'new', title: 'b', timestamp: 100, updatedAt: 50, messages: [] });
    var ids = listAllConversations().map(function(c) { return c.id; });
    expect(ids[0]).toBe('old');   // updatedAt 200 > 50
    expect(ids[1]).toBe('new');
  });
  it('tombe sur timestamp si updatedAt absent', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 'a', timestamp: 10, messages: [] });
    saveConversation({ id: 'c2', title: 'b', timestamp: 20, messages: [] });
    var ids = listAllConversations().map(function(c) { return c.id; });
    expect(ids[0]).toBe('c2');
    expect(ids[1]).toBe('c1');
  });
});

describe('miaou-memories — CRUD et tombstones', function() {
  it('saveMemory persiste une entrée et loadMemories la retourne', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'je suis allergique aux chats', created_at: 1000, updated_at: 1000, suppressed: false });
    var all = loadMemories();
    expect(all.length).toBe(1);
    expect(all[0].id).toBe('m1');
    expect(all[0].content).toBe('je suis allergique aux chats');
  });
  it('listMemoryEntries n\'expose pas les entrées supprimées', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'actif',   created_at: 1, updated_at: 1, suppressed: false });
    saveMemory({ id: 'm2', content: 'tombstoné', created_at: 2, updated_at: 2, suppressed: true });
    var active = listMemoryEntries();
    expect(active.length).toBe(1);
    expect(active[0].id).toBe('m1');
  });
  it('editMemory met à jour content et updated_at sans créer de nouvelle entrée', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'avant', created_at: 100, updated_at: 100, suppressed: false });
    editMemory('m1', 'après');
    var all = loadMemories();
    expect(all.length).toBe(1);
    expect(all[0].content).toBe('après');
    expect(all[0].updated_at > 100).toBeTruthy();
  });
  it('suppressMemory pose une tombstone (contenu préservé)', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'à supprimer', created_at: 1, updated_at: 1, suppressed: false });
    suppressMemory('m1');
    var all = loadMemories();
    expect(all[0].suppressed).toBe(true);
    expect(all[0].content).toBe('à supprimer');
    expect(listMemoryEntries().length).toBe(0);
  });
  it('restoreMemory lève la tombstone', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'x', created_at: 1, updated_at: 1, suppressed: true });
    restoreMemory('m1');
    expect(listMemoryEntries().length).toBe(1);
    expect(loadMemories()[0].suppressed).toBeFalsy();
  });
  it('forgetMemory supprime définitivement l\'entrée par id', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'original', created_at: 1, updated_at: 1, suppressed: false });
    saveMemory({ id: 'm2', content: 'autre',    created_at: 2, updated_at: 2, suppressed: false });
    forgetMemory('m1');
    var all = loadMemories();
    expect(all.length).toBe(1);
    expect(all[0].id).toBe('m2');
  });
});

describe('miaou-summaries — tombstone réversible', function() {
  it('une conversation sans entrée est candidate au backfill', function() {
    localStorage.clear();
    expect(isSummaryCandidate('c1')).toBeTruthy();
  });
  it('après suppression, la conversation n\'est plus candidate', function() {
    localStorage.clear();
    suppressSummary('c1');
    expect(isSummaryCandidate('c1')).toBeFalsy();
  });
  it('après ré-autorisation, elle redevient candidate', function() {
    localStorage.clear();
    suppressSummary('c1');
    restoreSummary('c1');
    expect(isSummaryCandidate('c1')).toBeTruthy();
  });
  it('une conversation avec résumé présent n\'est pas candidate', function() {
    localStorage.clear();
    saveSummary('c1', { title: 't', timestamp: 0, summary: 's', keywords: [] });
    expect(isSummaryCandidate('c1')).toBeFalsy();
  });
});

describe('Serveurs MCP : CRUD (miaou-mcp-servers)', function() {
  it('liste vide par défaut', function() {
    localStorage.clear();
    expect(loadMcpServers().length).toBe(0);
  });
  it('upsert insère puis met à jour par name', function() {
    localStorage.clear();
    upsertMcpServer({ name: 'jira', url: 'https://h/mcp' });
    expect(loadMcpServers().length).toBe(1);
    upsertMcpServer({ name: 'jira', url: 'https://h2/mcp' });
    var arr = loadMcpServers();
    expect(arr.length).toBe(1);
    expect(arr[0].url).toBe('https://h2/mcp');
  });
  it('normalise timeout/enabled par défaut', function() {
    localStorage.clear();
    upsertMcpServer({ name: 'x', url: 'https://h/mcp' });
    var s = getMcpServer('x');
    expect(s.timeout_s).toBe(30);
    expect(s.enabled).toBe(true);
  });
  it('delete retire par name', function() {
    localStorage.clear();
    upsertMcpServer({ name: 'a', url: 'https://h/mcp' });
    upsertMcpServer({ name: 'b', url: 'https://h/mcp' });
    deleteMcpServer('a');
    var arr = loadMcpServers();
    expect(arr.length).toBe(1);
    expect(arr[0].name).toBe('b');
  });
  it('listEnabledMcpServers ignore désactivés et sans url', function() {
    localStorage.clear();
    upsertMcpServer({ name: 'on', url: 'https://h/mcp', enabled: true });
    upsertMcpServer({ name: 'off', url: 'https://h/mcp', enabled: false });
    upsertMcpServer({ name: 'nourl', url: '', enabled: true });
    var en = listEnabledMcpServers();
    expect(en.length).toBe(1);
    expect(en[0].name).toBe('on');
  });
});

describe('applyMessageModelBackfill (cœur pur du backfill modèle)', function() {
  // La lecture/écriture est passée en IDB (async) au lot U-1 ; l'invariant
  // testable est la mutation : remplir les assistants sans modèle, ne jamais
  // écraser un modèle déjà posé, et signaler s'il faut réécrire.
  it('attribue le modèle aux réponses sans modèle, sans écraser', function() {
    var conv = { id: 'c1', messages: [
      { role: 'user', content: 'q' },
      { role: 'assistant', content: 'r' },
      { role: 'assistant', content: 'r2', model: 'kept' },
    ]};
    expect(applyMessageModelBackfill(conv, 'model-a')).toBe(true);
    expect(conv.messages[1].model).toBe('model-a');
    expect(conv.messages[2].model).toBe('kept');
  });
  it('ne touche pas les messages user', function() {
    var conv = { id: 'c1', messages: [{ role: 'user', content: 'q' }] };
    expect(applyMessageModelBackfill(conv, 'model-a')).toBe(false);
    expect(conv.messages[0].model === undefined).toBe(true);
  });
  it('inerte si aucun modèle résolu', function() {
    var conv = { id: 'c1', messages: [{ role: 'assistant', content: 'r' }] };
    expect(applyMessageModelBackfill(conv, '')).toBe(false);
    expect(conv.messages[0].model === undefined).toBe(true);
  });
  it('rend false si rien à faire (tout déjà attribué)', function() {
    var conv = { id: 'c1', messages: [{ role: 'assistant', content: 'r', model: 'x' }] };
    expect(applyMessageModelBackfill(conv, 'model-a')).toBe(false);
  });
  it('conversation aberrante : false, pas d\'exception', function() {
    expect(applyMessageModelBackfill(null, 'm')).toBe(false);
    expect(applyMessageModelBackfill({ id: 'c1' }, 'm')).toBe(false);
  });
});

// ── Espaces (miaou-spaces) — feature Spaces (lot C) ──────────────────────────

describe('Spaces : CRUD (miaou-spaces)', function() {
  it('registre vide par défaut (avant migration)', function() {
    localStorage.clear();
    expect(loadSpaces().length).toBe(0);
  });
  it('upsertSpace insère puis met à jour par id', function() {
    localStorage.clear();
    upsertSpace({ id: 'sp1', name: 'Perso' });
    expect(loadSpaces().length).toBe(1);
    upsertSpace({ id: 'sp1', name: 'Perso 2' });
    var arr = loadSpaces();
    expect(arr.length).toBe(1);
    expect(arr[0].name).toBe('Perso 2');
  });
  it('normalizeSpace pose id/name/description/createdAt par défaut', function() {
    localStorage.clear();
    upsertSpace({ name: 'x' });
    var s = loadSpaces()[0];
    expect(typeof s.id).toBe('string');
    expect(s.description).toBe('');
    expect(typeof s.createdAt).toBe('number');
  });
  it('includeUserPrompt : absent = inclus, false conservé, forcé à true sur le default Space', function() {
    localStorage.clear();
    upsertSpace({ id: 'sp1', name: 'a' });
    upsertSpace({ id: 'sp2', name: 'b', includeUserPrompt: false });
    upsertSpace({ id: DEFAULT_SPACE_ID, name: 'Général', includeUserPrompt: false });
    expect(getSpace('sp1').includeUserPrompt).toBe(true);
    expect(getSpace('sp2').includeUserPrompt).toBe(false);
    expect(getSpace(DEFAULT_SPACE_ID).includeUserPrompt).toBe(true);
  });
  it('spaceIncludesUserPrompt : défaut inclus, Général toujours, null inclus', function() {
    expect(spaceIncludesUserPrompt({ id: 'x' })).toBe(true);
    expect(spaceIncludesUserPrompt({ id: 'x', includeUserPrompt: false })).toBe(false);
    expect(spaceIncludesUserPrompt({ id: DEFAULT_SPACE_ID, includeUserPrompt: false })).toBe(true);
    expect(spaceIncludesUserPrompt(null)).toBe(true);
  });
  it('spacesExcludingUserPrompt liste les noms des seuls Espaces qui s\'en passent', function() {
    var names = spacesExcludingUserPrompt([
      { id: DEFAULT_SPACE_ID, name: 'Général', includeUserPrompt: false },
      { id: 'a', name: 'Pro' },
      { id: 'b', name: 'Perso', includeUserPrompt: false },
      { id: 'c', name: '  ', includeUserPrompt: false },
    ]);
    expect(names.join('|')).toBe('Perso|Sans nom');
    expect(spacesExcludingUserPrompt(null).length).toBe(0);
  });
  it('getSpace retrouve par id, null sinon', function() {
    localStorage.clear();
    upsertSpace({ id: 'sp1', name: 'a' });
    expect(getSpace('sp1').name).toBe('a');
    expect(getSpace('nope')).toBe(null);
  });
  it('deleteSpaceEntry retire par id', function() {
    localStorage.clear();
    upsertSpace({ id: 'a', name: 'A' });
    upsertSpace({ id: 'b', name: 'B' });
    deleteSpaceEntry('a');
    var arr = loadSpaces();
    expect(arr.length).toBe(1);
    expect(arr[0].id).toBe('b');
  });
  it('deleteSpaceEntry est un no-op sur le default Space', function() {
    localStorage.clear();
    upsertSpace({ id: DEFAULT_SPACE_ID, name: 'Général' });
    deleteSpaceEntry(DEFAULT_SPACE_ID);
    expect(loadSpaces().length).toBe(1);
  });
  it('getActiveSpaceId retombe sur DEFAULT_SPACE_ID si rien de persisté', function() {
    localStorage.clear();
    expect(getActiveSpaceId()).toBe(DEFAULT_SPACE_ID);
  });
  it('setActiveSpaceId / getActiveSpaceId round-trip', function() {
    localStorage.clear();
    setActiveSpaceId('sp1');
    expect(getActiveSpaceId()).toBe('sp1');
  });
});

describe('migrateSpacesIfNeeded — backfill idempotent', function() {
  it('crée le registre avec le default Space si absent', function() {
    localStorage.clear();
    migrateSpacesIfNeeded();
    var spaces = loadSpaces();
    expect(spaces.length).toBe(1);
    expect(spaces[0].id).toBe(DEFAULT_SPACE_ID);
    expect(spaces[0].name).toBe('Général');
  });
  it('stampe spaceId=default sur les conversations qui en manquent', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 't', timestamp: 1, messages: [] });
    migrateSpacesIfNeeded();
    expect(loadConversation('c1').spaceId).toBe(DEFAULT_SPACE_ID);
  });
  it('stampe scope=default sur les souvenirs qui en manquent (PAS profile)', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'x', created_at: 1, updated_at: 1, suppressed: false });
    migrateSpacesIfNeeded();
    expect(loadMemories()[0].scope).toBe(DEFAULT_SPACE_ID);
  });
  it('double passe = même état (idempotence)', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 't', timestamp: 1, spaceId: 'sp-custom', messages: [] });
    saveMemory({ id: 'm1', content: 'x', created_at: 1, updated_at: 1, suppressed: false, scope: 'profile' });
    migrateSpacesIfNeeded();
    migrateSpacesIfNeeded();
    expect(loadSpaces().length).toBe(1);
    expect(loadConversation('c1').spaceId).toBe('sp-custom');   // pas écrasé
    expect(loadMemories()[0].scope).toBe('profile');            // pas écrasé
  });
});

describe('spaceConvIds — prédicat d\'herméticité', function() {
  it('retourne les ids des conversations du Space donné', function() {
    var convs = [
      { id: 'c1', spaceId: 'a' },
      { id: 'c2', spaceId: 'b' },
      { id: 'c3', spaceId: 'a' },
    ];
    var ids = spaceConvIds('a', convs);
    expect(ids.has('c1')).toBeTruthy();
    expect(ids.has('c3')).toBeTruthy();
    expect(ids.has('c2')).toBeFalsy();
  });
  it('traite une conv sans spaceId comme appartenant au default Space', function() {
    var convs = [{ id: 'c1' }];
    expect(spaceConvIds(DEFAULT_SPACE_ID, convs).has('c1')).toBeTruthy();
    expect(spaceConvIds('other', convs).has('c1')).toBeFalsy();
  });
});

describe('memoryScopesForSpace / isMemoryInScope — portée mémoire du Space actif', function() {
  it('la portée est le scope transverse profile PLUS le Space actif', function() {
    expect(memoryScopesForSpace('sp1').join(',')).toBe('profile,sp1');
  });
  it('spaceId absent → default Space (jamais une portée vide)', function() {
    expect(memoryScopesForSpace(null).join(',')).toBe('profile,' + DEFAULT_SPACE_ID);
  });
  it('souvenir du Space actif → dans la portée', function() {
    expect(isMemoryInScope({ id: 'm', scope: 'sp1' }, 'sp1')).toBe(true);
  });
  it('souvenir de profil → dans la portée, depuis n\'importe quel Space', function() {
    expect(isMemoryInScope({ id: 'm', scope: 'profile' }, 'sp1')).toBe(true);
    expect(isMemoryInScope({ id: 'm', scope: 'profile' }, 'sp-autre')).toBe(true);
  });
  it('souvenir d\'un autre Space → hors portée (herméticité)', function() {
    expect(isMemoryInScope({ id: 'm', scope: 'sp-other' }, 'sp1')).toBe(false);
  });
  it('entrée sans scope (pré-migration) vaut default Space', function() {
    expect(isMemoryInScope({ id: 'm' }, DEFAULT_SPACE_ID)).toBe(true);
    expect(isMemoryInScope({ id: 'm' }, 'sp1')).toBe(false);
  });
  it('entrée absente → hors portée, jamais de throw', function() {
    expect(isMemoryInScope(null, 'sp1')).toBe(false);
    expect(isMemoryInScope(undefined, 'sp1')).toBe(false);
  });
});

describe('listMemoryEntries — filtrage par scope', function() {
  it('sans argument, retourne toutes les entrées actives (comportement historique)', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'a', created_at: 1, updated_at: 1, suppressed: false, scope: 'profile' });
    saveMemory({ id: 'm2', content: 'b', created_at: 2, updated_at: 2, suppressed: false, scope: 'sp1' });
    expect(listMemoryEntries().length).toBe(2);
  });
  it('avec scopes, ne retourne que les scopes autorisés', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'a', created_at: 1, updated_at: 1, suppressed: false, scope: 'profile' });
    saveMemory({ id: 'm2', content: 'b', created_at: 2, updated_at: 2, suppressed: false, scope: 'sp1' });
    saveMemory({ id: 'm3', content: 'c', created_at: 3, updated_at: 3, suppressed: false, scope: 'sp2' });
    var entries = listMemoryEntries(['profile', 'sp1']);
    expect(entries.length).toBe(2);
    expect(entries.some(function(e) { return e.id === 'm3'; })).toBeFalsy();
  });
  it('respecte toujours les tombstones sous filtrage par scope', function() {
    localStorage.clear();
    saveMemory({ id: 'm1', content: 'a', created_at: 1, updated_at: 1, suppressed: true, scope: 'profile' });
    expect(listMemoryEntries(['profile']).length).toBe(0);
  });
});

describe('listAllConversations — expose spaceId', function() {
  it('retombe sur DEFAULT_SPACE_ID si absent', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 't', timestamp: 1, messages: [] });
    expect(listAllConversations()[0].spaceId).toBe(DEFAULT_SPACE_ID);
  });
  it('reprend le spaceId posé sur la conv', function() {
    localStorage.clear();
    saveConversation({ id: 'c1', title: 't', timestamp: 1, spaceId: 'sp1', messages: [] });
    expect(listAllConversations()[0].spaceId).toBe('sp1');
  });
});

// La composition « prompt global + description d'Espace » a été SCINDÉE par la
// campagne cache : la description a rejoint le bloc Espace du message système
// (`buildSpaceBlock`), donc `resolveUserSystemPrompt` ne porte plus que le
// prompt global et `formatSpaceDescription` porte la mise en forme. La règle du
// lot C tient toujours — la description est AJOUTÉE au contexte, jamais
// substituée au prompt — mais les deux vivent désormais à deux endroits
// distincts du même message système, ce qu'assertent les tests de composition
// du bloc Espace (test-context.js).
describe('resolveUserSystemPrompt — prompt système global seul', function() {
  it('rend le prompt global tel quel', function() {
    expect(resolveUserSystemPrompt('Prompt global')).toBe('Prompt global');
  });
  it('chaîne vide si pas de prompt global', function() {
    expect(resolveUserSystemPrompt('')).toBe('');
    expect(resolveUserSystemPrompt(null)).toBe('');
  });
  it('trim', function() {
    expect(resolveUserSystemPrompt('  global  ')).toBe('global');
  });
});

describe('formatSpaceDescription — description du Space, mise en forme', function() {
  it('intro générique sans nom d\'espace', function() {
    var r = formatSpaceDescription({ description: 'Description du Space' });
    expect(r).toBe('Description de cet espace :\nDescription du Space');
  });
  it('nom d\'espace fourni → intro le nomme', function() {
    var r = formatSpaceDescription({ name: 'Projet X', description: 'Description du Space' });
    expect(r).toBe('Description de l\'espace Projet X :\nDescription du Space');
  });
  it('chaîne vide si pas de description, ou Space introuvable', function() {
    expect(formatSpaceDescription({ description: '' })).toBe('');
    expect(formatSpaceDescription(null)).toBe('');
  });
  it('trim de la description', function() {
    expect(formatSpaceDescription({ description: '  space  ' })).toBe('Description de cet espace :\nspace');
  });
});

// ── Export / import complet des données (feature E) ─────────────────────────

describe('EXPORT_KEYS', function() {
  // L'ensemble des NOMS, jamais un compte : un compte nu ne dit pas laquelle
  // manque, et repérime à chaque clé ajoutée.
  it('liste les clés localStorage exportées', function() {
    expect(EXPORT_KEYS.slice().sort()).toEqual([
      'miaou-active-api-server', 'miaou-active-space', 'miaou-api-servers', 'miaou-mcp-servers',
      'miaou-mcp-skill-approvals', 'miaou-memories', 'miaou-memory-journal', 'miaou-memory-proposals', 'miaou-settings', 'miaou-spaces',
    ]);
  });
  // U-4 : sorties d'EXPORT_KEYS, elles n'existent plus en localStorage depuis la
  // migration U-2. Les y laisser n'échouait sur rien — l'export produisait un
  // fichier valide et vide d'historique.
  it('ne contient PLUS miaou-conversations ni miaou-summaries (migrées en IDB, U-2)', function() {
    expect(EXPORT_KEYS.indexOf('miaou-conversations') === -1).toBe(true);
    expect(EXPORT_KEYS.indexOf('miaou-summaries') === -1).toBe(true);
  });
});

describe('buildExportPayload', function() {
  it('produit la structure attendue avec format/version/exportedAt', function() {
    var payload = buildExportPayload({}, [], []);
    expect(payload.format).toBe('miaou-export');
    expect(payload.version).toBe(3);
    expect(typeof payload.exportedAt).toBe('number');
  });
  it('reprend les clés localStorage désérialisées', function() {
    var ls = {
      'miaou-settings': { theme: 'dark' },
      'miaou-memories': [{ id: 'm1' }],
      'miaou-api-servers': [{ id: 's1' }],
      'miaou-active-api-server': 's1',
      'miaou-mcp-servers': [{ name: 'srv' }],
      'miaou-spaces': [{ id: 'sp1' }],
      'miaou-active-space': 'sp1',
    };
    var payload = buildExportPayload(ls, [], []);
    expect(payload.localStorage['miaou-settings']).toEqual({ theme: 'dark' });
    expect(payload.localStorage['miaou-memories']).toEqual([{ id: 'm1' }]);
    expect(payload.localStorage['miaou-api-servers']).toEqual([{ id: 's1' }]);
    expect(payload.localStorage['miaou-active-api-server']).toBe('s1');
    expect(payload.localStorage['miaou-mcp-servers']).toEqual([{ name: 'srv' }]);
    expect(payload.localStorage['miaou-spaces']).toEqual([{ id: 'sp1' }]);
    expect(payload.localStorage['miaou-active-space']).toBe('sp1');
  });
  it('miaou-active-api-server et miaou-active-space restent des strings brutes (pas désérialisées en objet)', function() {
    var payload = buildExportPayload({ 'miaou-active-api-server': 'srv_xyz', 'miaou-active-space': 'sp_xyz' }, [], []);
    expect(typeof payload.localStorage['miaou-active-api-server']).toBe('string');
    expect(typeof payload.localStorage['miaou-active-space']).toBe('string');
  });
  it('sections manquantes → défauts vides (tableaux/objets), pas de crash', function() {
    var payload = buildExportPayload({}, [], []);
    expect(payload.localStorage['miaou-settings']).toEqual({});
    expect(payload.localStorage['miaou-memories']).toEqual([]);
    expect(payload.localStorage['miaou-api-servers']).toEqual([]);
    expect(payload.localStorage['miaou-active-api-server']).toBe('');
    expect(payload.localStorage['miaou-mcp-servers']).toEqual([]);
    expect(payload.localStorage['miaou-mcp-skill-approvals']).toEqual({});
    expect(payload.localStorage['miaou-spaces']).toEqual([]);
    expect(payload.localStorage['miaou-active-space']).toBe('');
  });
  it('embarque skills et resources dans idb', function() {
    var payload = buildExportPayload({}, [{ slug: 's1' }], [{ id: 'res_1', data: 'QQ==' }]);
    expect(payload.idb.skills).toEqual([{ slug: 's1' }]);
    expect(payload.idb.resources).toEqual([{ id: 'res_1', data: 'QQ==' }]);
  });
  it('embarque conversations et résumés dans idb, PAS dans localStorage (v2)', function() {
    var convs = [{ id: 'c1', messages: [{ role: 'user', content: 'hop' }] }];
    var sums = [{ id: 'c1', summary: 'x' }];
    var payload = buildExportPayload({}, [], [], convs, sums);
    expect(payload.idb.conversations).toEqual(convs);
    expect(payload.idb.summaries).toEqual(sums);
    expect(payload.localStorage['miaou-conversations'] === undefined).toBe(true);
    expect(payload.localStorage['miaou-summaries'] === undefined).toBe(true);
  });
  it('conversations/résumés omis → tableaux vides dans idb, pas de crash', function() {
    var payload = buildExportPayload({}, [], []);
    expect(payload.idb.conversations).toEqual([]);
    expect(payload.idb.summaries).toEqual([]);
  });
  it('les messages sont conservés intégralement (l\'export est une assurance-vie)', function() {
    var msgs = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }];
    var payload = buildExportPayload({}, [], [], [{ id: 'c1', messages: msgs }], []);
    expect(payload.idb.conversations[0].messages.length).toBe(2);
  });
});

describe('snapshotLocalStorageForExport (lit les 7 clés, tolère le JSON corrompu)', function() {
  it('clés JSON valides → parsées', function() {
    localStorage.clear();
    localStorage.setItem('miaou-settings', JSON.stringify({ theme: 'dark' }));
    localStorage.setItem('miaou-memories', JSON.stringify([{ id: 'm1' }]));
    var snap = snapshotLocalStorageForExport();
    expect(snap['miaou-settings']).toEqual({ theme: 'dark' });
    expect(snap['miaou-memories']).toEqual([{ id: 'm1' }]);
  });
  it('ne lit plus miaou-conversations, même si la clé traîne encore', function() {
    localStorage.clear();
    localStorage.setItem('miaou-conversations', JSON.stringify([{ id: 'residu' }]));
    var snap = snapshotLocalStorageForExport();
    expect(snap['miaou-conversations'] === undefined).toBe(true);
  });
  it('miaou-active-api-server / miaou-active-space restent des strings brutes', function() {
    localStorage.clear();
    localStorage.setItem('miaou-active-api-server', 'srv_xyz');
    localStorage.setItem('miaou-active-space', 'sp_xyz');
    var snap = snapshotLocalStorageForExport();
    expect(snap['miaou-active-api-server']).toBe('srv_xyz');
    expect(snap['miaou-active-space']).toBe('sp_xyz');
  });
  it('clé au JSON corrompu → null sans crash', function() {
    localStorage.clear();
    localStorage.setItem('miaou-memories', '{not json');
    var snap = snapshotLocalStorageForExport();
    expect(snap['miaou-memories']).toBe(null);
  });
});

describe('validateImportPayload', function() {
  function validPayload() {
    return {
      format: 'miaou-export', version: 1, exportedAt: 123,
      localStorage: {
        'miaou-settings': {}, 'miaou-conversations': [{ id: 'c1' }, { id: 'c2' }],
        'miaou-summaries': {}, 'miaou-memories': [{ id: 'm1' }],
        'miaou-api-servers': [{ id: 's1' }], 'miaou-active-api-server': 's1',
        'miaou-mcp-servers': [{ name: 'srv1' }, { name: 'srv2' }],
        'miaou-spaces': [{ id: 'sp1' }], 'miaou-active-space': 'sp1',
      },
      idb: { skills: [{ slug: 'sk1' }], resources: [{ id: 'r1' }, { id: 'r2' }] },
    };
  }

  it('payload valide → ok:true avec les compteurs corrects', function() {
    var res = validateImportPayload(validPayload());
    expect(res.ok).toBeTruthy();
    expect(res.counts.conversations).toBe(2);
    expect(res.counts.memories).toBe(1);
    expect(res.counts.skills).toBe(1);
    expect(res.counts.resources).toBe(2);
    expect(res.counts.servers).toBe(3);   // 1 api-server + 2 mcp-servers
    expect(res.counts.spaces).toBe(1);
  });
  it('format inconnu → erreur', function() {
    var res = validateImportPayload(Object.assign(validPayload(), { format: 'autre-chose' }));
    expect(res.ok).toBeFalsy();
    expect(typeof res.error).toBe('string');
  });
  it('format absent (objet quelconque) → erreur', function() {
    var res = validateImportPayload({ foo: 'bar' });
    expect(res.ok).toBeFalsy();
  });
  it('version future (> 3) → erreur', function() {
    // Le chiffre suit EXPORT_FORMAT_VERSION : v3 est désormais acceptée (lot
    // V-3), c'est v4 qui doit être refusée. Sans cette mise à jour le test
    // accuserait l'application d'accepter une version future, alors que c'est
    // le test qui serait périmé.
    var res = validateImportPayload(Object.assign(validPayload(), { version: 4 }));
    expect(res.ok).toBeFalsy();
  });
  it('version 3 (sauvegarde compressée) → acceptée', function() {
    var res = validateImportPayload(Object.assign(validPayload(), { version: 3 }));
    expect(res.ok).toBeTruthy();
  });
  it('version absente/non numérique → erreur', function() {
    var res = validateImportPayload(Object.assign(validPayload(), { version: '1' }));
    expect(res.ok).toBeFalsy();
  });
  it('null/undefined → erreur, pas de crash', function() {
    expect(validateImportPayload(null).ok).toBeFalsy();
    expect(validateImportPayload(undefined).ok).toBeFalsy();
  });
  it('compte les résumés (v1 : objet indexé sous localStorage)', function() {
    var p = validPayload();
    p.localStorage['miaou-summaries'] = { c1: { summary: 'x' }, c2: { summary: 'y' } };
    var res = validateImportPayload(p);
    expect(res.counts.summaries).toBe(2);
  });
  it('sections localStorage/idb manquantes → défauts vides, pas une erreur', function() {
    var res = validateImportPayload({ format: 'miaou-export', version: 1, exportedAt: 1 });
    expect(res.ok).toBeTruthy();
    expect(res.counts.summaries).toBe(0);
    expect(res.counts.conversations).toBe(0);
    expect(res.counts.memories).toBe(0);
    expect(res.counts.skills).toBe(0);
    expect(res.counts.resources).toBe(0);
    expect(res.counts.servers).toBe(0);
    expect(res.counts.spaces).toBe(0);
  });
  it('types invalides dans localStorage (ex. conversations non-tableau) → compte à 0, pas de crash', function() {
    var p = validPayload();
    p.localStorage['miaou-conversations'] = 'pas un tableau';
    p.idb.skills = { slug: 'objet-au-lieu-de-tableau' };
    var res = validateImportPayload(p);
    expect(res.ok).toBeTruthy();
    expect(res.counts.conversations).toBe(0);
    expect(res.counts.skills).toBe(0);
  });
  it('version 1 exactement (limite) est acceptée', function() {
    var res = validateImportPayload(validPayload());
    expect(res.ok).toBeTruthy();
  });
});

describe('staleSummaryTitles', function() {
  it('signale une copie vide ou différente du titre de la conversation', function() {
    var summaries = { c1: { id: 'c1' }, c2: { id: 'c2', title: 'Ancien' }, c3: { id: 'c3', title: 'Pareil' } };
    var convs = [{ id: 'c1', title: 'Nouveau' }, { id: 'c2', title: 'Renommé' }, { id: 'c3', title: 'Pareil' }];
    expect(staleSummaryTitles(summaries, convs)).toEqual([{ id: 'c1', title: 'Nouveau' }, { id: 'c2', title: 'Renommé' }]);
  });
  it('un titre de conversation vide n\'efface jamais la copie', function() {
    expect(staleSummaryTitles({ c1: { id: 'c1', title: 'Gardé' } }, [{ id: 'c1', title: '' }, { id: 'c1' }])).toEqual([]);
  });
  it('conversation sans résumé → rien', function() {
    expect(staleSummaryTitles({}, [{ id: 'c1', title: 'T' }])).toEqual([]);
  });
  it('tombstone comprise : elle garde ses données pour une ré-autorisation', function() {
    expect(staleSummaryTitles({ c1: { id: 'c1', suppressed: true } }, [{ id: 'c1', title: 'T' }])).toEqual([{ id: 'c1', title: 'T' }]);
  });
});

describe('pruneOrphanSummaries', function() {
  it('retire les entrées dont la conversation n\'existe plus', function() {
    var summaries = { c1: { id: 'c1', summary: 'a' }, c2: { id: 'c2', summary: 'b' } };
    var convs = [{ id: 'c1' }];
    var out = pruneOrphanSummaries(summaries, convs);
    expect(Object.keys(out).length).toBe(1);
    expect(out.c1).toBeTruthy();
    expect(out.c2).toBe(undefined);
  });
  it('conserve les tombstones dont la conversation existe encore', function() {
    var summaries = { c1: { id: 'c1', suppressed: true } };
    var convs = [{ id: 'c1' }];
    var out = pruneOrphanSummaries(summaries, convs);
    expect(out.c1.suppressed).toBe(true);
  });
  it('objet vide → objet vide, pas de crash', function() {
    var out = pruneOrphanSummaries({}, []);
    expect(Object.keys(out).length).toBe(0);
  });
  it('aucune conversation supprimée → index inchangé', function() {
    var summaries = { c1: { id: 'c1', summary: 'a' } };
    var convs = [{ id: 'c1' }, { id: 'c2' }];
    var out = pruneOrphanSummaries(summaries, convs);
    expect(Object.keys(out).length).toBe(1);
  });
});

describe('mergeSummaryIndex', function() {
  it('le snapshot IDB fait autorite sur ce qu\'il contient', function() {
    var local = { c1: { id: 'c1', summary: 'vieux' } };
    var out = mergeSummaryIndex(local, [{ id: 'c1', summary: 'ecrit par un pair' }]);
    expect(out.c1.summary).toBe('ecrit par un pair');
  });
  it('conserve une entree locale absente du snapshot (ecriture en vol)', function() {
    // Le coeur du fix : le resume vient d'etre calcule, son put IDB n'a pas
    // encore commite, un pair declenche la relecture. L'ecraser rendrait la
    // conversation candidate au backfill au prochain reload.
    var local = { c1: { id: 'c1', summary: 'frais' } };
    var out = mergeSummaryIndex(local, []);
    expect(out.c1.summary).toBe('frais');
  });
  it('ajoute une entree presente seulement dans le snapshot', function() {
    var out = mergeSummaryIndex({}, [{ id: 'c2', summary: 'du pair' }]);
    expect(out.c2.summary).toBe('du pair');
  });
  it('ne mute pas l\'index local passe en argument', function() {
    var local = { c1: { id: 'c1', summary: 'a' } };
    mergeSummaryIndex(local, [{ id: 'c2', summary: 'b' }]);
    expect(Object.keys(local).length).toBe(1);
  });
  it('preserve une tombstone locale que le snapshot ignore', function() {
    var local = { c1: { id: 'c1', suppressed: true } };
    var out = mergeSummaryIndex(local, []);
    expect(out.c1.suppressed).toBe(true);
  });
  it('ignore une entree de snapshot sans id, sans exception', function() {
    var out = mergeSummaryIndex({ c1: { id: 'c1' } }, [null, {}, { id: 'c2' }]);
    expect(Object.keys(out).length).toBe(2);
  });
  it('arguments absents : rend un objet vide plutot que de lever', function() {
    expect(Object.keys(mergeSummaryIndex(null, null)).length).toBe(0);
  });
});

describe('genMemoryId', function() {
  it('préfixe m + base36', function() {
    var id = genMemoryId();
    expect(/^m[a-z0-9]+$/.test(id)).toBeTruthy();
  });
  it('deux appels immédiats ne collisionnent pas (suffixe aléatoire — deux memory__create du même tour)', function() {
    expect(genMemoryId() === genMemoryId()).toBeFalsy();
  });
});

// ── U-4 : format d'export v2 et rétrocompatibilité v1 ────────────────────────
// Importer un fichier `version: 1` EST une migration (les conversations y sont
// sous `localStorage`, purgé depuis U-2). C'est le seul chemin de migration qui
// reste après U-2, et il est déclenché par un fichier — donc jamais exercé par
// un scénario qui part d'une base neuve sans importer.

describe('normalizeLegacySummaryMap (forme héritée { id: entry } → records)', function() {
  it('objet indexé → tableau de records portant leur id', function() {
    var out = normalizeLegacySummaryMap({ c1: { summary: 'x' }, c2: { summary: 'y' } });
    expect(out.length).toBe(2);
    expect(out[0].id).toBe('c1');
    expect(out[0].summary).toBe('x');
    expect(out[1].id).toBe('c2');
  });
  it('id réaffirmé depuis la clé, même si l\'entrée en porte un autre (la clé fait foi)', function() {
    var out = normalizeLegacySummaryMap({ c1: { id: 'autre', summary: 'x' } });
    expect(out[0].id).toBe('c1');
  });
  it('entrées non-objet ignorées, le reste passe', function() {
    var out = normalizeLegacySummaryMap({ c1: { summary: 'x' }, c2: null, c3: 'nope' });
    expect(out.length).toBe(1);
    expect(out[0].id).toBe('c1');
  });
  it('objet vide → tableau vide', function() {
    expect(normalizeLegacySummaryMap({})).toEqual([]);
  });
  it('tableau ou non-objet → null (présent mais illisible, jamais confondu avec vide)', function() {
    expect(normalizeLegacySummaryMap([])).toBe(null);
    expect(normalizeLegacySummaryMap('nope')).toBe(null);
    expect(normalizeLegacySummaryMap(null)).toBe(null);
  });
  it('parseLegacySummaries délègue bien ici (une seule formule de conversion)', function() {
    var viaRaw = parseLegacySummaries(JSON.stringify({ c1: { summary: 'x' } }));
    var viaObj = normalizeLegacySummaryMap({ c1: { summary: 'x' } });
    expect(viaRaw).toEqual(viaObj);
  });
});

describe('extractImportedConvRecords (routage v1/v2 vers les records IDB)', function() {
  function v2(conversations, summaries) {
    return { format: 'miaou-export', version: 2, idb: { conversations: conversations, summaries: summaries } };
  }
  function v1(conversations, summariesMap) {
    return { format: 'miaou-export', version: 1, localStorage: { 'miaou-conversations': conversations, 'miaou-summaries': summariesMap } };
  }

  it('v2 : lit la section idb telle quelle', function() {
    var out = extractImportedConvRecords(v2([{ id: 'c1', messages: [] }], [{ id: 'c1', summary: 'x' }]));
    expect(out.conversations.length).toBe(1);
    expect(out.conversations[0].id).toBe('c1');
    expect(out.summaries.length).toBe(1);
    expect(out.summaries[0].id).toBe('c1');
  });
  it('v1 : lit la section localStorage et convertit les résumés en records', function() {
    var out = extractImportedConvRecords(v1([{ id: 'c1', messages: [] }], { c1: { summary: 'x' } }));
    expect(out.conversations.length).toBe(1);
    expect(out.conversations[0].id).toBe('c1');
    expect(out.summaries.length).toBe(1);
    expect(out.summaries[0].id).toBe('c1');
    expect(out.summaries[0].summary).toBe('x');
  });
  it('v1 : les messages traversent intacts (c\'est tout l\'enjeu de l\'import)', function() {
    var msgs = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }];
    var out = extractImportedConvRecords(v1([{ id: 'c1', messages: msgs }], {}));
    expect(out.conversations[0].messages.length).toBe(2);
    expect(out.conversations[0].messages[1].content).toBe('b');
  });
  it('un record sans id est écarté (id = keyPath, le put jetterait)', function() {
    var out = extractImportedConvRecords(v2([{ id: 'c1' }, { messages: [] }, null, { id: '' }], []));
    expect(out.conversations.length).toBe(1);
    expect(out.conversations[0].id).toBe('c1');
  });
  it('v2 : ne complète PAS depuis localStorage (la section a autorité pour sa version)', function() {
    var p = v2([], []);
    p.localStorage = { 'miaou-conversations': [{ id: 'vieux' }] };
    expect(extractImportedConvRecords(p).conversations).toEqual([]);
  });
  it('v1 : ignore une section idb.conversations qui traînerait', function() {
    var p = v1([{ id: 'c1' }], {});
    p.idb = { conversations: [{ id: 'intrus' }] };
    var out = extractImportedConvRecords(p);
    expect(out.conversations.length).toBe(1);
    expect(out.conversations[0].id).toBe('c1');
  });
  it('sections absentes → tableaux vides, pas de crash', function() {
    expect(extractImportedConvRecords({ version: 2 }).conversations).toEqual([]);
    expect(extractImportedConvRecords({ version: 1 }).summaries).toEqual([]);
    expect(extractImportedConvRecords({}).conversations).toEqual([]);
    expect(extractImportedConvRecords(null).conversations).toEqual([]);
  });
  it('v1 aux résumés illisibles (tableau au lieu d\'objet) → vide, pas de crash', function() {
    var out = extractImportedConvRecords(v1([{ id: 'c1' }], [{ id: 'c1' }]));
    expect(out.summaries).toEqual([]);
    expect(out.conversations.length).toBe(1);
  });
  it('aller-retour v2 : ce que buildExportPayload écrit, extract le relit à l\'identique', function() {
    var convs = [{ id: 'c1', title: 'T', messages: [{ role: 'user', content: 'a' }] }];
    var sums = [{ id: 'c1', summary: 'x' }];
    var payload = buildExportPayload({}, [], [], convs, sums);
    var out = extractImportedConvRecords(payload);
    expect(out.conversations).toEqual(convs);
    expect(out.summaries).toEqual(sums);
  });
  it('le compte de validateImportPayload correspond à ce qu\'extract rendra (v1 comme v2)', function() {
    var p1 = v1([{ id: 'c1' }, { id: 'c2' }], { c1: { summary: 'x' } });
    p1.exportedAt = 1;
    expect(validateImportPayload(p1).counts.conversations).toBe(extractImportedConvRecords(p1).conversations.length);
    expect(validateImportPayload(p1).counts.summaries).toBe(extractImportedConvRecords(p1).summaries.length);
    var p2 = v2([{ id: 'c1' }], [{ id: 'c1' }, { id: 'c2' }]);
    p2.exportedAt = 1;
    expect(validateImportPayload(p2).counts.conversations).toBe(extractImportedConvRecords(p2).conversations.length);
    expect(validateImportPayload(p2).counts.summaries).toBe(extractImportedConvRecords(p2).summaries.length);
  });
});

// splitConvRecord / joinConvRecord (lot U-1) : la frontière entre les deux
// étages du cache RAM. L'invariant tenu ici — « jamais de messages en étage 1,
// toujours un tableau en étage 2 » — n'est vérifiable que sur ces deux
// fonctions pures : le cache lui-même est du câblage IDB, hors QuickJS.
describe('splitConvRecord / joinConvRecord — frontière des deux étages du cache', function() {
  it('sépare les métadonnées des messages', function() {
    var out = splitConvRecord({ id: 'c1', title: 'T', timestamp: 5, messages: [{ role: 'user', content: 'a' }] });
    expect(out.meta.id).toBe('c1');
    expect(out.meta.title).toBe('T');
    expect(out.meta.timestamp).toBe(5);
    expect(out.messages.length).toBe(1);
  });
  it('l\'étage 1 ne porte JAMAIS de messages, même volumineux', function() {
    var out = splitConvRecord({ id: 'c1', messages: [{ role: 'user', content: 'x' }] });
    expect('messages' in out.meta).toBe(false);
  });
  it('conserve TOUS les champs de métadonnées, y compris ceux ajoutés plus tard', function() {
    // Une liste blanche figée périmerait en silence à l'ajout d'un champ (pin,
    // modèle, effort de raisonnement…) : le split copie tout sauf `messages`.
    var out = splitConvRecord({
      id: 'c1', title: 'T', timestamp: 1, updatedAt: 2, pinned: true,
      spaceId: 'sp', model: 'm', reasoningEffort: 'high', champInedit: 42, messages: [],
    });
    expect(out.meta.pinned).toBe(true);
    expect(out.meta.spaceId).toBe('sp');
    expect(out.meta.model).toBe('m');
    expect(out.meta.reasoningEffort).toBe('high');
    expect(out.meta.champInedit).toBe(42);
  });
  it('messages absent ou non-tableau → tableau vide (jamais undefined)', function() {
    expect(splitConvRecord({ id: 'c1' }).messages.length).toBe(0);
    expect(splitConvRecord({ id: 'c1', messages: null }).messages.length).toBe(0);
    expect(splitConvRecord({ id: 'c1', messages: 'oups' }).messages.length).toBe(0);
  });
  it('joinConvRecord recompose, et messages reste toujours un tableau', function() {
    var conv = joinConvRecord({ id: 'c1', title: 'T' }, [{ role: 'user', content: 'a' }]);
    expect(conv.id).toBe('c1');
    expect(conv.title).toBe('T');
    expect(conv.messages.length).toBe(1);
    expect(joinConvRecord({ id: 'c1' }, null).messages.length).toBe(0);
    expect(joinConvRecord({ id: 'c1' }, undefined).messages.length).toBe(0);
  });
  it('aller-retour split → join : conversation identique', function() {
    var conv = { id: 'c1', title: 'T', timestamp: 3, pinned: true, spaceId: 'sp',
      messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] };
    var out = splitConvRecord(conv);
    expect(joinConvRecord(out.meta, out.messages)).toEqual(conv);
  });
  it('joinConvRecord ne mute pas les métadonnées d\'étage 1', function() {
    // L'étage 1 est PARTAGÉ : une mutation depuis la recomposition
    // contaminerait la sidebar de toutes les conversations recomposées.
    var meta = { id: 'c1', title: 'T' };
    joinConvRecord(meta, [{ role: 'user', content: 'a' }]);
    expect('messages' in meta).toBe(false);
  });
});

describe('utf8ByteLength (mesure du stockage)', function() {
  it('compte 1 octet par caractère ASCII', function() {
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('')).toBe(0);
  });
  it('compte 2 octets pour un accent latin', function() {
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('résumé')).toBe(8);
  });
  it('compte 3 octets pour un caractère hors latin', function() {
    expect(utf8ByteLength('☺')).toBe(3);
  });
  it('compte 4 octets pour une paire de substitution (emoji)', function() {
    // Un emoji hors BMP est une paire surrogate en UTF-16 : 4 octets en UTF-8,
    // pas 6 — c'est le cas que rate un comptage naïf par charCodeAt.
    expect(utf8ByteLength('😺')).toBe(4);
  });
  it('tolère null et undefined', function() {
    expect(utf8ByteLength(null)).toBe(0);
    expect(utf8ByteLength(undefined)).toBe(0);
  });
});

describe('sumRecordBytes / recordByteLength', function() {
  it('somme le poids JSON des enregistrements', function() {
    var recs = [{ a: 1 }, { b: 2 }];
    expect(sumRecordBytes(recs)).toBe(recordByteLength(recs[0]) + recordByteLength(recs[1]));
  });
  it('rend 0 sur une liste vide ou absente', function() {
    expect(sumRecordBytes([])).toBe(0);
    expect(sumRecordBytes(null)).toBe(0);
  });
  it('rend 0 plutôt que de lever sur une structure circulaire', function() {
    var a = {}; a.self = a;
    expect(recordByteLength(a)).toBe(0);
  });
});

describe('buildStorageReport', function() {
  it('totalise le détail et calcule le pourcentage de quota', function() {
    var r = buildStorageReport(
      { settings: 100, conversations: 200, summaries: 50, resources: 400, skills: 250 },
      { usage: 2000, quota: 10000 });
    expect(r.measured).toBe(1000);
    expect(r.quota).toBe(10000);
    // 1000/10000 : le pourcentage est assis sur la MESURE, pas sur usage
    // (qui vaudrait 20 % ici) — cf. régression du 2026-08-26.
    expect(r.percent).toBe(10);
  });
  it('ignore estimate().usage, y compris quand il contredit la mesure', function() {
    // Cas réel observé : usage plafonné à 30,4 Mo pour 44,2 Mo réellement
    // stockés. Le rapport doit rendre la mesure, jamais l'estimation basse —
    // sinon le détail dépasse le total affiché.
    var r = buildStorageReport({ resources: 44200000 }, { usage: 30400000, quota: 100000000 });
    expect(r.measured).toBe(44200000);
    expect(r.percent).toBe(44);
    expect(r.usage === undefined).toBe(true);
  });
  it('rend quota/percent à null quand estimate() est indisponible', function() {
    // Navigateur sans navigator.storage.estimate : `measured` reste exploitable
    // seul, sans arithmétique sur du null.
    var r = buildStorageReport({ conversations: 42 }, null);
    expect(r.measured).toBe(42);
    expect(r.quota).toBe(null);
    expect(r.percent).toBe(null);
  });
  it('pas de division par zéro si le quota est nul', function() {
    var r = buildStorageReport({ conversations: 5 }, { usage: 5, quota: 0 });
    expect(r.percent).toBe(null);
  });
  it('normalise les catégories absentes à 0', function() {
    var r = buildStorageReport({ conversations: 10 }, null);
    expect(r.detail.resources).toBe(0);
    expect(r.detail.skills).toBe(0);
    expect(r.detail.settings).toBe(0);
  });
});

// ── Sauvegarde v3 : forme des octets et index de membres (lot V-3) ───────────

describe('resourceDataShape (jumeau d\'extractImportedConvRecords, côté octets)', function() {
  it('une string base64 (v1/v2) → base64', function() {
    expect(resourceDataShape('QUJD')).toBe('base64');
  });
  it('un ArrayBuffer (v3 réassemblé) → bytes', function() {
    expect(resourceDataShape(new ArrayBuffer(8))).toBe('bytes');
  });
  it('un Uint8Array (ce que rend fflate) → bytes', function() {
    expect(resourceDataShape(new Uint8Array([1, 2, 3]))).toBe('bytes');
  });
  it('null / absent → absent', function() {
    expect(resourceDataShape(null)).toBe('absent');
    expect(resourceDataShape(undefined)).toBe('absent');
  });
  it('string vide → base64 : un binaire de zéro octet est légitime', function() {
    // base64ToArrayBuffer('') rend un buffer vide ; le distinguer de l'absence
    // éviterait d'écrire un cas particulier chez l'appelant.
    expect(resourceDataShape('')).toBe('base64');
  });
});

describe('buildResourceMemberIndex (métadonnées vs octets)', function() {
  it('sépare les octets des métadonnées : plus de data dans les entries', function() {
    var out = buildResourceMemberIndex([
      { id: 'res_a1', name: 'capture.png', mime: 'image/png', data: new Uint8Array([1, 2]) },
    ]);
    expect(out.entries.length).toBe(1);
    expect(out.entries[0].data === undefined).toBe(true);
    expect(out.entries[0].name).toBe('capture.png');
    expect(out.members.length).toBe(1);
  });

  it('le nom de membre est dérivé de l\'id, JAMAIS du name', function() {
    // Le name peut être unicode arbitraire et collisionner ; l'id est unique
    // par construction et en ASCII imprimable. C'est un IDENTIFIANT : lui seul
    // rattache les octets à leur entrée de manifeste.
    var out = buildResourceMemberIndex([
      { id: 'res_a1', name: 'rapport é.md', data: new Uint8Array([1]) },
    ]);
    expect(out.entries[0].member).toBe('resources/res_a1');
    expect(out.members[0].member).toBe('resources/res_a1');
  });

  it('deux records de même name ne collisionnent pas (pas de déduplication à écrire)', function() {
    var out = buildResourceMemberIndex([
      { id: 'res_a1', name: 'rapport.md', data: new Uint8Array([1]) },
      { id: 'res_b2', name: 'rapport.md', data: new Uint8Array([2]) },
    ]);
    expect(out.members[0].member).toBe('resources/res_a1');
    expect(out.members[1].member).toBe('resources/res_b2');
  });

  it('une ressource de zéro octet a bien un membre (pas d\'entrée manquante)', function() {
    var out = buildResourceMemberIndex([{ id: 'res_z', data: new Uint8Array(0) }]);
    expect(out.members.length).toBe(1);
    expect(out.entries[0].member).toBe('resources/res_z');
  });

  it('un record sans octets n\'a pas de member : cas licite, sans exception', function() {
    var out = buildResourceMemberIndex([{ id: 'res_n', name: 'vide' }]);
    expect(out.entries.length).toBe(1);
    expect(out.entries[0].member === undefined).toBe(true);
    expect(out.members.length).toBe(0);
  });

  it('un record sans id est écarté et compté (id = keyPath, le put jetterait)', function() {
    var out = buildResourceMemberIndex([
      { id: 'res_ok', data: new Uint8Array([1]) },
      { name: 'orphelin', data: new Uint8Array([2]) },
      null,
      { id: '', data: new Uint8Array([3]) },
    ]);
    expect(out.entries.length).toBe(1);
    expect(out.skipped).toBe(3);
  });

  it('entrée non-tableau → index vide, pas de crash', function() {
    var out = buildResourceMemberIndex(null);
    expect(out.entries).toEqual([]);
    expect(out.members).toEqual([]);
  });

  it('ne mute pas les records d\'origine', function() {
    var rec = { id: 'res_a1', data: new Uint8Array([1]) };
    buildResourceMemberIndex([rec]);
    expect(!!rec.data).toBe(true);
    expect(rec.member === undefined).toBe(true);
  });
});

describe('extractImportedConvRecords : v3 prend la branche idb (le >= 2 tenait)', function() {
  it('v3 : lit la section idb, comme v2 — aucune modification n\'a été nécessaire', function() {
    var p = {
      format: 'miaou-export', version: 3,
      idb: { conversations: [{ id: 'c1', messages: [] }], summaries: [{ id: 'c1', summary: 'x' }] },
      localStorage: { 'miaou-conversations': [{ id: 'vieux' }] },
    };
    var out = extractImportedConvRecords(p);
    expect(out.conversations.length).toBe(1);
    expect(out.conversations[0].id).toBe('c1');
    expect(out.summaries.length).toBe(1);
  });
});

describe('validateImportPayload : ressources sans données (archive v3 abîmée)', function() {
  function v3(extra) {
    return Object.assign({
      format: 'miaou-export', version: 3, exportedAt: 1,
      localStorage: {}, idb: { skills: [], resources: [{ id: 'r1' }, { id: 'r2' }] },
    }, extra || {});
  }
  it('sans membre manquant → compteur à zéro', function() {
    expect(validateImportPayload(v3()).counts.missingResourceData).toBe(0);
  });
  it('remonte le compte posé par le réassemblage, pour le dire AVANT le clic', function() {
    var res = validateImportPayload(v3({ _missingResourceData: 2 }));
    expect(res.ok).toBeTruthy();
    expect(res.counts.missingResourceData).toBe(2);
    // Un binaire perdu ne coûte pas l'import : les ressources restent comptées.
    expect(res.counts.resources).toBe(2);
  });
  it('une valeur non numérique est normalisée à zéro, jamais propagée telle quelle', function() {
    expect(validateImportPayload(v3({ _missingResourceData: 'deux' })).counts.missingResourceData).toBe(0);
  });
});

describe('effectiveRetitleAfterReply (complément lot AA)', function() {
  it('sans titrage précoce, toujours armé : le niveau 3 est le SEUL titrage', function() {
    expect(effectiveRetitleAfterReply({ earlyTitle: false, retitleAfterReply: false })).toBe(true);
  });
  it('avec titrage précoce, la valeur du réglage fait foi', function() {
    expect(effectiveRetitleAfterReply({ earlyTitle: true, retitleAfterReply: false })).toBe(false);
    expect(effectiveRetitleAfterReply({ earlyTitle: true, retitleAfterReply: true })).toBe(true);
  });
  it('absent du storage → armé (défaut en dur, sans clef config.jsonc)', function() {
    expect(effectiveRetitleAfterReply({ earlyTitle: true })).toBe(true);
  });
  it('un false dormant ne transparaît jamais tant que le précoce est éteint', function() {
    // Le cas que E2 refuse de laisser ressurgir : la valeur reste en base, mais
    // aucune lecture ne la sert tant qu'elle n'a pas de sens.
    var dormant = { earlyTitle: false, retitleAfterReply: false };
    expect(effectiveRetitleAfterReply(dormant)).toBe(true);
    expect(effectiveRetitleAfterReply({ earlyTitle: true, retitleAfterReply: false })).toBe(false);
  });
  it('réglages absents ou nuls → armé, jamais d exception', function() {
    expect(effectiveRetitleAfterReply(null)).toBe(true);
    expect(effectiveRetitleAfterReply({})).toBe(true);
  });
});

describe('loadSettings : retitleAfterReply (complément lot AA)', function() {
  it('par défaut à true', function() {
    localStorage.clear();
    expect(loadSettings().retitleAfterReply).toBe(true);
  });
  it('persiste à false quand explicitement désactivé', function() {
    localStorage.clear();
    saveSettings({ retitleAfterReply: false });
    expect(loadSettings().retitleAfterReply).toBe(false);
  });
});

// ── Propriétés des modèles persistées (lot AF) ──────────────────────────────
describe('lectures natives d\'Ollama : mergeManyModelProps / repli :latest (étape 5)', function() {
  var U = 'https://h/v1';
  var show = modelPropsRecord(262144, 'show:qwen35.context_length', { vision: false, tools: true, thinking: true });
  it('un modèle saisi sans étiquette retrouve le record de son id listé', function() {
    var m = mergeListedModelProps({}, 's1', U, ['llama3:latest'], { 'llama3:latest': show });
    expect(modelPropsEntry(m, 's1', U, 'llama3')).toEqual(show);
  });
  it('le nom exact prime sur le repli', function() {
    var other = modelPropsRecord(8192, 'models:max_model_len');
    var m = mergeListedModelProps({}, 's1', U, ['llama3', 'llama3:latest'], { 'llama3': other, 'llama3:latest': show });
    expect(modelPropsEntry(m, 's1', U, 'llama3').contextMax).toBe(8192);
  });
  it('une étiquette explicite ne se replie pas', function() {
    var m = mergeListedModelProps({}, 's1', U, ['llama3:latest'], { 'llama3:latest': show });
    expect(modelPropsEntry(m, 's1', U, 'llama3:8b')).toBe(null);
  });
  it('/api/ps superposé : la mesure s\'ajoute sans effacer /api/show, les autres modèles intacts', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a:1b', 'b:1b'], { 'a:1b': show, 'b:1b': show });
    m = mergeManyModelProps(m, 's1', U, servedRecords({ 'a:1b': 32768 }, 5));
    expect(modelPropsEntry(m, 's1', U, 'a:1b').served).toEqual({ value: 32768, at: 5 });
    expect(modelPropsEntry(m, 's1', U, 'a:1b').caps.vision).toBe(false);
    expect(modelPropsEntry(m, 's1', U, 'a:1b').contextMax).toBe(262144);
    expect(modelPropsEntry(m, 's1', U, 'b:1b')).toEqual(show);
  });
  it('modèle froid (absent de /api/ps) : la dernière mesure survit à une relecture', function() {
    var m = mergeManyModelProps({}, 's1', U, servedRecords({ 'a:1b': 32768 }, 5));
    m = mergeManyModelProps(m, 's1', U, servedRecords({}, 9));
    m = mergeManyModelProps(m, 's1', U, { 'a:1b': modelPropsRecord() });
    expect(modelPropsEntry(m, 's1', U, 'a:1b').served).toEqual({ value: 32768, at: 5 });
  });
  it('une nouvelle mesure remplace l\'ancienne', function() {
    var m = mergeManyModelProps({}, 's1', U, servedRecords({ 'a:1b': 32768 }, 5));
    m = mergeManyModelProps(m, 's1', U, servedRecords({ 'a:1b': 65536 }, 9));
    expect(modelPropsEntry(m, 's1', U, 'a:1b').served).toEqual({ value: 65536, at: 9 });
  });
});

describe('mergeListedModelProps / modelPropsEntry (purs)', function() {
  var U = 'https://h/v1';
  var vis = modelPropsRecord(262144, 'models:max_context_length', { vision: true, tools: true, thinking: true });
  var unk = modelPropsRecord();

  it('première lecture : un record par modèle listé', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a'], { a: vis });
    expect(modelPropsEntry(m, 's1', U, 'a')).toEqual(vis);
  });
  it('une relecture entièrement inconnue (/v1/models d\'Ollama) n\'efface pas le connu', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a'], { a: vis });
    m = mergeListedModelProps(m, 's1', U, ['a'], { a: unk });
    expect(modelPropsEntry(m, 's1', U, 'a')).toEqual(vis);
  });
  it('un id listé sans record (chaîne nue) garde le persisté', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a'], { a: vis });
    m = mergeListedModelProps(m, 's1', U, ['a'], {});
    expect(modelPropsEntry(m, 's1', U, 'a')).toEqual(vis);
  });
  it('un false déclaré remplace un true persisté', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a'], { a: vis });
    var noVis = modelPropsRecord(null, null, { vision: false, tools: true, thinking: true });
    m = mergeListedModelProps(m, 's1', U, ['a'], { a: noVis });
    expect(modelPropsEntry(m, 's1', U, 'a').caps.vision).toBe(false);
    expect(modelPropsEntry(m, 's1', U, 'a').contextMax).toBe(262144);
  });
  it('un modèle retiré de la liste est oublié', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a', 'b'], { a: vis, b: vis });
    m = mergeListedModelProps(m, 's1', U, ['a'], { a: vis });
    expect(modelPropsEntry(m, 's1', U, 'b')).toBe(null);
  });
  it('un modèle ajouté à la main (sparedIds) garde son record hors de la liste', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a', 'b'], { a: vis, b: vis });
    m = mergeListedModelProps(m, 's1', U, ['a'], { a: vis }, null, ['b']);
    expect(modelPropsEntry(m, 's1', U, 'b')).toEqual(vis);
    // Contraste : sans l'épargne, le même geste l'oublie.
    var n = mergeListedModelProps({}, 's1', U, ['a', 'b'], { a: vis, b: vis });
    n = mergeListedModelProps(n, 's1', U, ['a'], { a: vis }, null, []);
    expect(modelPropsEntry(n, 's1', U, 'b')).toBe(null);
  });
  it('épargner un modèle inconnu ne crée aucun record ; un modèle épargné ET listé suit la lecture', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a'], { a: vis }, null, ['z']);
    expect(modelPropsEntry(m, 's1', U, 'z')).toBe(null);
    var noVis = modelPropsRecord(null, null, { vision: false, tools: true, thinking: true });
    m = mergeListedModelProps(m, 's1', U, ['a'], { a: noVis }, null, ['a']);
    expect(modelPropsEntry(m, 's1', U, 'a').caps.vision).toBe(false);
  });
  it('épargne sans effet quand l\'URL a changé', function() {
    var m = mergeListedModelProps({}, 's1', U, ['b'], { b: vis });
    m = mergeListedModelProps(m, 's1', 'https://autre/v1', ['a'], { a: unk }, null, ['b']);
    expect(modelPropsEntry(m, 's1', 'https://autre/v1', 'b')).toBe(null);
  });
  it('URL changée : l\'ancienne entrée ne vaut plus', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a'], { a: vis });
    expect(modelPropsEntry(m, 's1', 'https://autre/v1', 'a')).toBe(null);
    m = mergeListedModelProps(m, 's1', 'https://autre/v1', ['a'], { a: unk });
    expect(modelPropsEntry(m, 's1', 'https://autre/v1', 'a')).toEqual(unk);
  });
  it('les autres serveurs sont gardés, sauf ceux qui n\'existent plus', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a'], { a: vis });
    m = mergeListedModelProps(m, 's2', U, ['a'], { a: unk });
    expect(modelPropsEntry(m, 's1', U, 'a')).toEqual(vis);
    m = mergeListedModelProps(m, 's2', U, ['a'], { a: unk }, new Set(['s2']));
    expect(modelPropsEntry(m, 's1', U, 'a')).toBe(null);
  });
  it('mergeOneModelProps complète un seul modèle, sans élaguer', function() {
    var m = mergeListedModelProps({}, 's1', U, ['a', 'b'], { a: modelPropsRecord(null, null, { vision: true, tools: null, thinking: null }), b: vis });
    m = mergeOneModelProps(m, 's1', U, 'a', modelPropsRecord(262144, 'show:qwen35.context_length', { vision: true, tools: true, thinking: true }));
    expect(modelPropsEntry(m, 's1', U, 'a').caps).toEqual({ vision: true, tools: true, thinking: true });
    expect(modelPropsEntry(m, 's1', U, 'b')).toEqual(vis);
  });
});

describe('recordListedModelProps / modelPropsFor (localStorage)', function() {
  it('persiste, relit, et rend un record inconnu pour un modèle ignoré', function() {
    localStorage.removeItem('miaou-model-props');
    saveApiServersRaw([{ id: 'srvAF', name: 'x', url: 'https://h/v1', key: '' }]);
    var srv = getApiServer('srvAF');
    var rec = modelPropsRecord(262144, 'models:max_context_length', { vision: true, tools: true, thinking: false });
    recordListedModelProps(srv, ['m1'], { m1: rec });
    expect(modelPropsFor(srv, 'm1')).toEqual(rec);
    expect(modelPropsFor(srv, 'absent')).toEqual(modelPropsRecord());
    expect(modelPropsFor(null, 'm1')).toEqual(modelPropsRecord());
  });
  it('stockage corrompu : lu comme vide, sans exception', function() {
    localStorage.setItem('miaou-model-props', '{pas du json');
    expect(loadModelProps()).toEqual({});
  });
  it('hors export : la clé n\'est pas dans EXPORT_KEYS', function() {
    expect(EXPORT_KEYS.indexOf('miaou-model-props')).toBe(-1);
  });
});

describe('vision : déclaration du serveur, puis flag manuel (lot AF)', function() {
  it('resolveModelVision : la déclaration tranche dans les deux sens', function() {
    expect(resolveModelVision(true, true)).toEqual({ enabled: true, source: 'declared' });
    expect(resolveModelVision(false, false)).toEqual({ enabled: false, source: 'declared' });
  });
  it('resolveModelVision : inconnue → flag manuel, sinon envoyer', function() {
    expect(resolveModelVision(null, true)).toEqual({ enabled: false, source: 'manual' });
    expect(resolveModelVision(null, false)).toEqual({ enabled: true, source: 'unknown' });
  });
  it('serverModelVisionEnabled lit la déclaration persistée avant le flag manuel', function() {
    localStorage.removeItem('miaou-model-props');
    saveApiServersRaw([{ id: 'srvV', name: 'v', url: 'https://v/v1', key: '', vision: { mA: false } }]);
    var srv = getApiServer('srvV');
    // Prémisse : sans déclaration, le flag manuel s'applique.
    expect(serverModelVisionEnabled(srv, 'mA')).toBe(false);
    recordListedModelProps(srv, ['mA', 'mB'], {
      mA: modelPropsRecord(null, null, { vision: true, tools: true, thinking: true }),
      mB: modelPropsRecord(null, null, { vision: false, tools: true, thinking: false }),
    });
    expect(modelVisionState(srv, 'mA')).toEqual({ enabled: true, source: 'declared' });
    expect(serverModelVisionEnabled(srv, 'mB')).toBe(false);
    expect(modelThinkingDeclared(srv, 'mB')).toBe(false);
    expect(modelThinkingDeclared(srv, 'inconnu')).toBe(null);
  });
});

describe('état « stockage plein » (lot AG) — pose, levée, fronts, diffusion', function() {
  // syncPost réel est muet sans BroadcastChannel : on l'observe, puis on le rend.
  var realSyncPost = syncPost;
  var posted;
  function withPosts(fn) {
    posted = [];
    syncPost = function(type, payload) { posted.push([type, payload]); };
    try { fn(); } finally { syncPost = realSyncPost; setStorageFull(false, false); }
  }
  var realConsoleError = console.error;
  function quiet(fn) { console.error = function() {}; try { fn(); } finally { console.error = realConsoleError; } }

  it('un échec de quota pose l\'état et le diffuse une fois, au front', function() {
    withPosts(function() {
      quiet(function() {
        noteStorageWriteFailure('ressource', 'r1', { name: 'QuotaExceededError' });
        noteStorageWriteFailure('conversation', 'c1', { name: 'QuotaExceededError' });
      });
      expect(isStorageFull()).toBe(true);
      expect(posted).toEqual([['storage-state', { full: true }]]);
    });
  });
  it('les autres échecs ne posent rien et ne diffusent rien', function() {
    withPosts(function() {
      quiet(function() {
        noteStorageWriteFailure('conversation', 'c1', { name: 'InvalidStateError' });
        noteStorageWriteFailure('conversation', 'c1', { name: 'DataCloneError' });
        noteStorageWriteFailure('conversation', 'c1', null);
      });
      expect(isStorageFull()).toBe(false);
      expect(posted).toEqual([]);
    });
  });
  it('setStorageFull rend le front, null sans changement', function() {
    withPosts(function() {
      expect(setStorageFull(true, false)).toBe('set');
      expect(setStorageFull(true, false)).toBe(null);
      expect(setStorageFull(false, false)).toBe('cleared');
      expect(setStorageFull(false, false)).toBe(null);
      expect(posted).toEqual([]);   // broadcast faux : le pair qui applique ne rediffuse pas
    });
  });
  it('une suppression lève l\'état et diffuse la levée', function() {
    withPosts(function() {
      setStorageFull(true, false);
      expect(noteStorageSpaceFreed()).toBe('cleared');
      expect(isStorageFull()).toBe(false);
      expect(posted).toEqual([['storage-state', { full: false }]]);
    });
  });
  it('la levée est diffusée même si CET onglet n\'était pas plein (un pair peut l\'être)', function() {
    withPosts(function() {
      expect(noteStorageSpaceFreed()).toBe(null);
      expect(posted).toEqual([['storage-state', { full: false }]]);
    });
  });
});

describe('writeLocalStorage (lot AG, S2) — le quota ne remonte plus au handler', function() {
  var realSetItem = localStorage.setItem;
  var realConsoleError = console.error;
  it('écrit et rend true', function() {
    localStorage.clear();
    expect(writeLocalStorage('k-ag', 'v')).toBe(true);
    expect(localStorage.getItem('k-ag')).toBe('v');
  });
  it('un setItem qui lève rend false sans lever, et laisse le handler finir', function() {
    var logged = 0;
    localStorage.setItem = function() { var e = new Error('plein'); e.name = 'QuotaExceededError'; throw e; };
    console.error = function() { logged++; };
    try {
      localStorage.clear();
      expect(writeLocalStorage('k-ag', 'v')).toBe(false);
      // Un vrai appelant : saveSettings ne doit plus s'interrompre en route.
      saveSettings({ theme: 'light' });   // lèverait avant AG
    } finally {
      localStorage.setItem = realSetItem;
      console.error = realConsoleError;
    }
    expect(logged >= 2).toBe(true);
    expect(isStorageFull()).toBe(false);   // quota localStorage ≠ quota IDB (S2)
  });
});

describe('catalogue de modèles : champs serveur (normalizeApiServer)', function() {
  it('défauts : tout affiché, aucune exception, aucun modèle ajouté à la main', function() {
    var s = normalizeApiServer({ name: 'S', url: 'u' });
    expect(s.modelVisibility).toEqual({ newHidden: false, except: [] });
    expect(s.handcraftedModels).toEqual([]);
  });
  it('newHidden vrai seulement si strictement true ; noms trimés, non vides, dédoublonnés', function() {
    var s = normalizeApiServer({ name: 'S', url: 'u',
      modelVisibility: { newHidden: 'oui', except: [' a ', 'a', '', 3, null, 'b'] },
      handcraftedModels: ['x', ' x', 'y', {}, ''] });
    expect(s.modelVisibility).toEqual({ newHidden: false, except: ['a', 'b'] });
    expect(s.handcraftedModels).toEqual(['x', 'y']);
    expect(normalizeApiServer({ url: 'u', modelVisibility: { newHidden: true } }).modelVisibility)
      .toEqual({ newHidden: true, except: [] });
  });
  it('valeurs malformées : repli sur les défauts', function() {
    var s = normalizeApiServer({ url: 'u', modelVisibility: 'tout', handcraftedModels: 'x' });
    expect(s.modelVisibility).toEqual({ newHidden: false, except: [] });
    expect(s.handcraftedModels).toEqual([]);
  });
  it('les champs survivent à une renormalisation (upsert d\'un enregistrement lu)', function() {
    var once = normalizeApiServer({ id: 's1', url: 'u', modelVisibility: { newHidden: true, except: ['a'] }, handcraftedModels: ['h'] });
    var twice = normalizeApiServer(once);
    expect(twice.modelVisibility).toEqual({ newHidden: true, except: ['a'] });
    expect(twice.handcraftedModels).toEqual(['h']);
  });
});

describe('seedDefaultModel (serveur sans modèle par défaut)', function() {
  it('premier modèle montré au menu', function() {
    var s = { model: '', modelVisibility: { newHidden: false, except: ['a'] } };
    expect(seedDefaultModel(s, ['a', 'b', 'c'])).toBe('b');
  });
  it('tout masqué : premier listé', function() {
    var s = { model: '', modelVisibility: { newHidden: true, except: [] } };
    expect(seedDefaultModel(s, ['a', 'b'])).toBe('a');
  });
  it('défaut déjà posé, liste vide ou absente : rien', function() {
    expect(seedDefaultModel({ model: 'x' }, ['a'])).toBe('');
    expect(seedDefaultModel({ model: '' }, [])).toBe('');
    expect(seedDefaultModel({ model: '' }, null)).toBe('');
    expect(seedDefaultModel(null, ['a'])).toBe('');
  });
});

describe('catalogue de modèles : visibilité (modelHiddenByUser / isModelShown)', function() {
  var showAll = { model: 'def', modelVisibility: { newHidden: false, except: ['h1'] } };
  var hideAll = { model: 'def', modelVisibility: { newHidden: true, except: ['s1'] } };

  it('mode « tout afficher » : except liste les masqués, un nouveau modèle est affiché', function() {
    expect(isModelShown(showAll, 'h1', '')).toBe(false);
    expect(isModelShown(showAll, 'nouveau', '')).toBe(true);
  });
  it('mode « tout masquer » : except liste les affichés, un nouveau modèle est masqué', function() {
    expect(isModelShown(hideAll, 's1', '')).toBe(true);
    expect(isModelShown(hideAll, 'nouveau', '')).toBe(false);
  });
  it('le défaut est toujours visible, même listé en exception ou en mode tout masquer', function() {
    expect(isModelShown(hideAll, 'def', '')).toBe(true);
    var odd = { model: 'def', modelVisibility: { newHidden: false, except: ['def'] } };
    expect(modelHiddenByUser(odd, 'def')).toBe(false);
  });
  it('le modèle actif (pinnedModel) reste montré tout en restant masqué par l\'utilisateur', function() {
    expect(isModelShown(showAll, 'h1', 'h1')).toBe(true);
    expect(modelHiddenByUser(showAll, 'h1')).toBe(true);
    expect(isModelShown(showAll, 'h1', 'autre')).toBe(false);
  });
  it('serveur sans champ (enregistré avant) : tout visible', function() {
    expect(isModelShown({ model: 'def' }, 'x', '')).toBe(true);
  });
  it('correspondance exacte : l\'alias Ollama :latest n\'est pas une exception', function() {
    var s = { model: '', modelVisibility: { newHidden: false, except: ['llama3'] } };
    expect(isModelShown(s, 'llama3:latest', '')).toBe(true);
  });
});

describe('catalogue de modèles : liste effective (serverModelEntries)', function() {
  it('listés dans l\'ordre du serveur, puis ajoutés à la main non listés', function() {
    var out = serverModelEntries({ model: 'b', handcraftedModels: ['h', 'a'] }, ['b', 'a']);
    expect(out).toEqual([{ id: 'b', origin: 'listed' }, { id: 'a', origin: 'listed' }, { id: 'h', origin: 'handcrafted' }]);
  });
  it('un ajouté à la main apparu dans la liste y est rangé, sans marque (la liste l\'emporte)', function() {
    var out = serverModelEntries({ handcraftedModels: ['a'] }, ['a']);
    expect(out).toEqual([{ id: 'a', origin: 'listed' }]);
  });
  it('un ajouté à la main sorti de la liste reprend sa marque', function() {
    var out = serverModelEntries({ handcraftedModels: ['a'] }, ['b']);
    expect(out).toEqual([{ id: 'b', origin: 'listed' }, { id: 'a', origin: 'handcrafted' }]);
  });
  it('défaut ni listé ni ajouté à la main : « absent », en queue', function() {
    var out = serverModelEntries({ model: 'd' }, ['a']);
    expect(out).toEqual([{ id: 'a', origin: 'listed' }, { id: 'd', origin: 'absent' }]);
  });
  it('défaut ajouté à la main : « handcrafted », pas « absent »', function() {
    var out = serverModelEntries({ model: 'd', handcraftedModels: ['d'] }, ['a']);
    expect(out).toEqual([{ id: 'a', origin: 'listed' }, { id: 'd', origin: 'handcrafted' }]);
  });
  it('liste inconnue (null) : seuls les ajoutés à la main, jamais d\'« absent »', function() {
    var out = serverModelEntries({ model: 'd', handcraftedModels: ['h'] }, null);
    expect(out).toEqual([{ id: 'h', origin: 'handcrafted' }]);
  });
  it('liste connue mais vide : le défaut est « absent »', function() {
    expect(serverModelEntries({ model: 'd' }, [])).toEqual([{ id: 'd', origin: 'absent' }]);
  });
});

describe('catalogue de modèles : ordres (modelTableOrder / modelMenuOrder)', function() {
  var server = { model: 'd', modelVisibility: { newHidden: false, except: ['m1', 'h'] }, handcraftedModels: ['h', 'k'] };
  var entries = serverModelEntries(server, ['m1', 'a', 'd', 'b']);
  function ids(arr) { return arr.map(function(e) { return e.id; }); }

  it('tableau : défaut, puis affichés, puis masqués, ordre effectif dans chaque tranche', function() {
    expect(ids(modelTableOrder(server, entries))).toEqual(['d', 'a', 'b', 'k', 'm1', 'h']);
  });
  it('tableau : le modèle actif masqué reste dans la tranche des masqués', function() {
    expect(ids(modelTableOrder(server, entries)).indexOf('m1')).toBe(4);
  });
  it('tableau : un défaut « absent » vient en tête', function() {
    var s = { model: 'x' };
    expect(ids(modelTableOrder(s, serverModelEntries(s, ['a', 'b'])))).toEqual(['x', 'a', 'b']);
  });
  it('menu : défaut en tête, masqués exclus', function() {
    expect(ids(modelMenuOrder(server, entries, ''))).toEqual(['d', 'a', 'b', 'k']);
  });
  it('menu : le modèle actif masqué est montré, à sa place', function() {
    expect(ids(modelMenuOrder(server, entries, 'm1'))).toEqual(['d', 'm1', 'a', 'b', 'k']);
  });
  it('menu : un défaut « absent » est exclu', function() {
    var s = { model: 'x' };
    expect(ids(modelMenuOrder(s, serverModelEntries(s, ['a']), ''))).toEqual(['a']);
  });
  it('menu : mode tout masquer, seuls le défaut et les exceptions', function() {
    var s = { model: 'd', modelVisibility: { newHidden: true, except: ['b'] } };
    expect(ids(modelMenuOrder(s, serverModelEntries(s, ['a', 'b', 'd']), ''))).toEqual(['d', 'b']);
  });
});

describe('catalogue de modèles : filtre (modelFilterMatches)', function() {
  it('requête vide ou blanche : tout correspond', function() {
    expect(modelFilterMatches('', 'qwen', 'Ollama')).toBe(true);
    expect(modelFilterMatches('   ', 'qwen', 'Ollama')).toBe(true);
  });
  it('sous-chaîne insensible à la casse, sur le modèle OU le serveur', function() {
    expect(modelFilterMatches('QWE', 'qwen3:8b', 'Mac mini')).toBe(true);
    expect(modelFilterMatches('mini', 'qwen3:8b', 'Mac mini')).toBe(true);
    expect(modelFilterMatches('gpt', 'qwen3:8b', 'Mac mini')).toBe(false);
  });
  it('plusieurs mots : chacun doit être trouvé, dans l\'un ou l\'autre nom', function() {
    expect(modelFilterMatches('ollama qwen', 'qwen3:8b', 'Ollama local')).toBe(true);
    expect(modelFilterMatches('ollama mistral', 'qwen3:8b', 'Ollama local')).toBe(false);
  });
  it('nom de serveur absent : toléré', function() {
    expect(modelFilterMatches('qwen', 'qwen3', undefined)).toBe(true);
    expect(modelFilterMatches('ollama', 'qwen3', '')).toBe(false);
  });
});

describe('catalogue de modèles : bascule de visibilité (toggleModelVisibility)', function() {
  it('mode tout afficher : masquer puis réafficher', function() {
    var s = { model: 'd', modelVisibility: { newHidden: false, except: [] } };
    var p = toggleModelVisibility(s, 'a');
    expect(p.modelVisibility).toEqual({ newHidden: false, except: ['a'] });
    expect(isModelShown(Object.assign({}, s, p), 'a', '')).toBe(false);
    var q = toggleModelVisibility(Object.assign({}, s, p), 'a');
    expect(q.modelVisibility).toEqual({ newHidden: false, except: [] });
  });
  it('mode tout masquer : cocher affiche', function() {
    var s = { model: 'd', modelVisibility: { newHidden: true, except: [] } };
    var p = toggleModelVisibility(s, 'a');
    expect(isModelShown(Object.assign({}, s, p), 'a', '')).toBe(true);
  });
  it('le défaut ne se bascule pas', function() {
    expect(toggleModelVisibility({ model: 'd' }, 'd')).toBe(null);
  });
});

describe('catalogue de modèles : ajout à la main (addHandcraftedModel)', function() {
  it('nom vide : rien à faire', function() {
    expect(addHandcraftedModel({ model: 'd' }, '  ', ['a'])).toBe(null);
  });
  it('ajoute un nom trimé, à la suite', function() {
    var p = addHandcraftedModel({ model: 'd', handcraftedModels: ['x'] }, ' y ', ['a']);
    expect(p.handcraftedModels).toEqual(['x', 'y']);
    expect(p.refusal).toBe(undefined);
  });
  it('refuse un modèle listé, en le nommant', function() {
    var p = addHandcraftedModel({ model: 'd' }, 'a', ['a']);
    expect(p.refusal).toContain('a');
    expect(p.handcraftedModels).toBe(undefined);
  });
  it('refuse un modèle déjà ajouté à la main', function() {
    expect(addHandcraftedModel({ handcraftedModels: ['x'] }, 'x', null).refusal).toContain('x');
  });
  it('accepte le défaut absent de la liste', function() {
    var p = addHandcraftedModel({ model: 'd' }, 'd', ['a']);
    expect(p.handcraftedModels).toEqual(['d']);
  });
  it('mode tout masquer : inscrit aux exceptions, donc au menu', function() {
    var s = { model: 'd', modelVisibility: { newHidden: true, except: ['b'] } };
    var p = addHandcraftedModel(s, 'k', ['b', 'd']);
    expect(p.modelVisibility).toEqual({ newHidden: true, except: ['b', 'k'] });
    var next = Object.assign({}, s, p);
    expect(modelMenuOrder(next, serverModelEntries(next, ['b', 'd']), '').map(function(e) { return e.id; })).toContain('k');
  });
  it('mode tout afficher : une ancienne exception ne le masque pas', function() {
    var s = { model: 'd', modelVisibility: { newHidden: false, except: ['k', 'b'] } };
    var p = addHandcraftedModel(s, 'k', ['b']);
    expect(p.modelVisibility).toEqual({ newHidden: false, except: ['b'] });
  });
});

describe('catalogue de modèles : retrait (removeHandcraftedModel)', function() {
  it('retire le nom et le sort des exceptions', function() {
    var s = { model: 'd', handcraftedModels: ['k', 'j'], modelVisibility: { newHidden: true, except: ['k', 'b'] } };
    var p = removeHandcraftedModel(s, 'k');
    expect(p.handcraftedModels).toEqual(['j']);
    expect(p.modelVisibility).toEqual({ newHidden: true, except: ['b'] });
  });
  it('refuse le défaut, en disant quoi faire d\'abord', function() {
    var p = removeHandcraftedModel({ model: 'k', handcraftedModels: ['k'] }, 'k');
    expect(p.refusal).toContain('autre modèle');
    expect(p.handcraftedModels).toBe(undefined);
  });
  it('nom inconnu : rien à faire', function() {
    expect(removeHandcraftedModel({ handcraftedModels: ['k'] }, 'z')).toBe(null);
  });
});

describe('catalogue de modèles : réglages par ligne', function() {
  it('vision : off pose false, on retire l\'entrée, les autres modèles restent', function() {
    var s = { vision: { autre: false } };
    expect(setModelVisionOff(s, 'm', true).vision).toEqual({ autre: false, m: false });
    expect(setModelVisionOff({ vision: { m: false, autre: false } }, 'm', false).vision).toEqual({ autre: false });
  });
  it('fenêtre : entier positif posé, vide ou invalide retire', function() {
    var s = { contextWindows: { autre: 8192, m: 4096 } };
    expect(setModelContextWindow(s, 'm', ' 65536 ').contextWindows).toEqual({ autre: 8192, m: 65536 });
    expect(setModelContextWindow(s, 'm', '').contextWindows).toEqual({ autre: 8192 });
    expect(setModelContextWindow(s, 'm', '12abc').contextWindows).toEqual({ autre: 8192 });
    expect(setModelContextWindow(s, 'm', '0').contextWindows).toEqual({ autre: 8192 });
  });
  it('sans modèle : rien à faire', function() {
    expect(setModelContextWindow({}, '', '1')).toBe(null);
    expect(setModelVisionOff({}, ' ', true)).toBe(null);
  });
});

describe('catalogue de modèles : choix du composer et de la palette (modelMenuChoices)', function() {
  var a = { id: 'a', name: 'Mac mini', model: 'd', modelVisibility: { newHidden: false, except: ['h'] }, handcraftedModels: ['k'] };
  var b = { id: 'b', name: 'Bureau', model: 'x', handcraftedModels: ['kb'] };
  function ids(g) { return g.entries.map(function(e) { return e.id; }); }
  it('un groupe par serveur, défaut en tête, masqués exclus', function() {
    var r = modelMenuChoices([a, b], { a: ['h', 'z', 'd'], b: ['x', 'y'] }, 'a', 'd', '');
    expect(ids(r[0])).toEqual(['d', 'z', 'k']);
    expect(ids(r[1])).toEqual(['x', 'y', 'kb']);
  });
  it('le modèle actif masqué reste proposé, sur le serveur actif seulement', function() {
    var r = modelMenuChoices([a, b], { a: ['h', 'd'], b: ['h', 'x'] }, 'a', 'h', '');
    expect(ids(r[0])).toEqual(['d', 'h', 'k']);
    var r2 = modelMenuChoices([a], { a: ['h', 'd'] }, 'b', 'h', '');
    expect(ids(r2[0])).toEqual(['d', 'k']);
  });
  it('liste non lue : seuls les modèles ajoutés à la main', function() {
    var r = modelMenuChoices([b], {}, 'a', '', '');
    expect(ids(r[0])).toEqual(['kb']);
  });
  it('filtre sur le modèle OU le serveur', function() {
    var r = modelMenuChoices([a, b], { a: ['z', 'd'], b: ['x', 'y'] }, 'a', 'd', 'bureau y');
    expect(ids(r[0])).toEqual([]);
    expect(ids(r[1])).toEqual(['y']);
  });
});

describe('conversation rouverte au rechargement (restorableConvId)', function() {
  var convs = [
    { id: 'a', spaceId: 'sA' },
    { id: 'b', spaceId: 'sB' },
    { id: 'c' }
  ];
  it('rend l\'id noté s\'il appartient au Space actif', function() {
    expect(restorableConvId('a', 'sA', convs)).toBe('a');
  });
  it('null pour une conversation d\'un autre Space', function() {
    expect(restorableConvId('b', 'sA', convs)).toBe(null);
  });
  it('null pour une conversation supprimée', function() {
    expect(restorableConvId('z', 'sA', convs)).toBe(null);
  });
  it('null sans id noté', function() {
    expect(restorableConvId(null, 'sA', convs)).toBe(null);
  });
  it('conversation sans spaceId : rattachée au Space par défaut', function() {
    expect(restorableConvId('c', DEFAULT_SPACE_ID, convs)).toBe('c');
  });
});

describe('lastAnsweringModel / convDisplayModel (modèle de la ligne de sidebar)', function() {
  it('prend la DERNIÈRE réponse assistant qui porte un modèle, avec son serveur', function() {
    var msgs = [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b', model: 'ancien', server: 'S1' },
      { role: 'user', content: 'c' },
      { role: 'assistant', content: 'd', model: 'recent', server: 'S2' },
      { role: 'user', content: 'e' }
    ];
    expect(lastAnsweringModel(msgs)).toEqual({ model: 'recent', server: 'S2' });
  });
  it('saute une réponse sans modèle, serveur vide si absent', function() {
    var msgs = [
      { role: 'assistant', content: 'b', model: 'm1' },
      { role: 'assistant', content: 'd' }
    ];
    expect(lastAnsweringModel(msgs)).toEqual({ model: 'm1', server: '' });
  });
  it('null sans réponse portant un modèle', function() {
    expect(lastAnsweringModel([{ role: 'user', content: 'a' }])).toBe(null);
    expect(lastAnsweringModel(undefined)).toBe(null);
  });
  it('dernière réponse d\'abord, puis override de conversation sans serveur, puis rien', function() {
    expect(convDisplayModel({ lastModel: 'r', lastServer: 'S', model: 'o' })).toEqual({ model: 'r', server: 'S' });
    expect(convDisplayModel({ model: 'o' })).toEqual({ model: 'o', server: '' });
    expect(convDisplayModel({})).toBe(null);
  });
  it('splitConvRecord le dérive en étage 1, joinConvRecord ne le rend jamais', function() {
    var split = splitConvRecord({ id: 'x', messages: [{ role: 'assistant', content: 'b', model: 'm', server: 'S' }] });
    expect(split.meta._lastModel).toBe('m');
    expect(split.meta._lastServer).toBe('S');
    var joined = joinConvRecord(split.meta, split.messages);
    expect('_lastModel' in joined).toBe(false);
    expect('_lastServer' in joined).toBe(false);
  });
});


// Paire (serveur, modèle) d'une conversation (piège 15).
describe('paire (serveur, modèle) d\'une conversation', function() {
  function withServers(fn) {
    var m = currentConvModel, s = currentConvServerId, id = currentConvId;
    localStorage.clear();
    try {
      saveSettings({ showModelSelector: true });
      upsertApiServer({ id: 'sA', name: 'Alpha', url: 'http://a/v1', model: 'a-defaut' });
      upsertApiServer({ id: 'sB', name: 'Beta', url: 'http://b/v1', model: 'b-defaut' });
      setActiveApiServerId('sB');
      fn();
    } finally {
      currentConvModel = m; currentConvServerId = s; currentConvId = id;
      localStorage.clear();
    }
  }
  function pair(t) { return [t.server && t.server.id, t.model, t.lost]; }

  it('le serveur enregistré l\'emporte sur le serveur par défaut', function() {
    withServers(function() {
      expect(pair(targetForConv('a-1', 'sA'))).toEqual(['sA', 'a-1', false]);
      expect(pair(targetForConv('', 'sA'))).toEqual(['sA', 'a-defaut', false]);
      expect(pair(targetForConv('', ''))).toEqual(['sB', 'b-defaut', false]);
    });
  });
  it('sélecteur masqué : la paire dort ENTIÈRE, pas seulement le modèle', function() {
    withServers(function() {
      saveSettings({ showModelSelector: false });
      expect(pair(targetForConv('a-1', 'sA'))).toEqual(['sB', 'b-defaut', false]);
    });
  });
  it('serveur supprimé : défaut entier, jamais son modèle sur un autre serveur', function() {
    withServers(function() {
      expect(pair(targetForConv('x-1', 'parti'))).toEqual(['sB', 'b-defaut', true]);
    });
  });
  it('activeApiServer et activeModel sont les moitiés de la même paire', function() {
    withServers(function() {
      currentConvModel = 'a-1'; currentConvServerId = 'sA';
      expect([activeApiServer().id, activeModel(), activeApiConfig().url]).toEqual(['sA', 'a-1', 'http://a/v1']);
      expect(defaultApiServer().id).toBe('sB');
      setActiveApiServerId('sA'); setActiveApiServerId('sB');
      expect(activeApiServer().id).toBe('sA');
    });
  });
  it('conversation d\'avant : serveur déduit de la dernière réponse, ou rien', function() {
    var srv = [{ id: '1', name: 'Alpha' }, { id: '2', name: 'Beta' }, { id: '3', name: 'Beta' }];
    expect(inferServerId('m', { model: 'm', server: 'Alpha' }, srv)).toBe('1');
    expect(inferServerId('m', { model: 'autre', server: 'Alpha' }, srv)).toBe('');
    expect(inferServerId('m', { model: 'm', server: 'Beta' }, srv)).toBe('');
    expect(inferServerId('m', { model: 'm', server: 'Parti' }, srv)).toBe('');
    expect(inferServerId('m', null, srv)).toBe('');
    withServers(function() {
      var msgs = [{ role: 'assistant', content: 'x', model: 'a-1', server: 'Alpha' }];
      expect(pair(targetOfConv({ id: 'v', model: 'a-1', messages: msgs }))).toEqual(['sA', 'a-1', false]);
      expect(pair(targetOfConv({ id: 'v', messages: msgs }))).toEqual(['sB', 'b-defaut', false]);
      expect(pair(targetOfConv(null))).toEqual(['sB', 'b-defaut', false]);
    });
  });
  it('l\'envoi fige la paire sur le record, puis le défaut ne la déplace plus', function() {
    withServers(function() {
      saveConversation({ id: 'c-pin', title: 'P', timestamp: 1, messages: [] });
      currentConvId = 'c-pin'; currentConvModel = ''; currentConvServerId = '';
      pinScreenTarget(activeTarget());
      setActiveApiServerId('sA');
      var rec = loadConversation('c-pin');
      expect([rec.model, rec.serverId]).toEqual(['b-defaut', 'sB']);
      expect(pair(targetOfConv(rec))).toEqual(['sB', 'b-defaut', false]);
    });
  });
  it('sélecteur masqué : l\'envoi n\'écrase pas la paire endormie', function() {
    withServers(function() {
      saveSettings({ showModelSelector: false });
      saveConversation({ id: 'c-dort', title: 'D', timestamp: 1, messages: [], model: 'a-1', serverId: 'sA' });
      currentConvId = 'c-dort'; currentConvModel = 'a-1'; currentConvServerId = 'sA';
      pinScreenTarget(activeTarget());
      var rec = loadConversation('c-dort');
      expect([rec.model, rec.serverId]).toEqual(['a-1', 'sA']);
    });
  });
  it('un choix fait pendant la génération survit à son écriture', function() {
    withServers(function() {
      saveConversation({ id: 'c-choix', title: 'C', timestamp: 1, messages: [], model: 'a-1', serverId: 'sA' });
      persistGeneration({ convId: 'c-choix', thread: [{ role: 'user', content: 'x' }],
        convModel: 'b-1', convServerId: 'sB', convReasoningEffort: '' });
      var rec = loadConversation('c-choix');
      expect([rec.model, rec.serverId]).toEqual(['a-1', 'sA']);
    });
  });
  it('changer de serveur en cours de conversation : on revient sur le dernier couple choisi', function() {
    withServers(function() {
      var g = (0, eval)('this'), sync = g.syncModelUI;
      g.syncModelUI = function() {};
      try {
        saveConversation({ id: 'c-change', title: 'C', timestamp: 1, messages: [] });
        currentConvId = 'c-change'; currentConvModel = ''; currentConvServerId = '';
        pinScreenTarget(activeTarget());            // premier envoi : Beta
        setConvModel('a-1', 'sA');                  // puis choix d'Alpha
        expect(pair(targetOfConv(loadConversation('c-change')))).toEqual(['sA', 'a-1', false]);
        pinScreenTarget(activeTarget());            // envoi suivant : Alpha reste
        currentConvId = null; currentConvModel = ''; currentConvServerId = '';
        expect(pair(targetOfConv(loadConversation('c-change')))).toEqual(['sA', 'a-1', false]);
        expect(defaultApiServer().id).toBe('sB');   // le défaut n'a pas bougé
      } finally { g.syncModelUI = sync; }
    });
  });
  it('un appel garde son serveur : relu par id, gardé tel quel s\'il est supprimé', function() {
    withServers(function() {
      var a = getApiServer('sA');
      upsertApiServer(Object.assign({}, a, { key: 'neuve' }));
      expect(serverForCall(a).key).toBe('neuve');
      deleteApiServer('sA');
      expect(serverForCall(a).url).toBe('http://a/v1');
      expect(serverForCall(null).id).toBe('sB');
    });
  });
});

// Destination RÉELLE des appels : l'URL lue au fetch, l'écran étant sur Beta.
describe('appels réseau : le serveur de l\'objet, pas celui de l\'écran', function() {
  it('résumé, titrage et tour de génération partent vers Alpha', function() {
    var g = (0, eval)('this');
    var names = ['fetch', 'AbortController', 'setTimeout', 'clearTimeout', 'noteModelUsage', 'noteModelCalled', 'noteBackendProbe'];
    var saved = {}, sent = [];
    names.forEach(function(n) { saved[n] = g[n]; });
    var m = currentConvModel, s = currentConvServerId;
    localStorage.clear();
    try {
      saveSettings({ showModelSelector: true });
      upsertApiServer({ id: 'sA', name: 'Alpha', url: 'http://a/v1', model: 'a-defaut' });
      upsertApiServer({ id: 'sB', name: 'Beta', url: 'http://b/v1', model: 'b-defaut' });
      setActiveApiServerId('sB');
      currentConvModel = 'b-1'; currentConvServerId = 'sB';
      g.AbortController = function() { this.signal = { aborted: false }; this.abort = function() {}; };
      g.setTimeout = function() { return 1; };
      g.clearTimeout = function() {};
      g.noteModelUsage = g.noteModelCalled = g.noteBackendProbe = function() {};
      g.fetch = function(u, init) { sent.push(u + ' ' + JSON.parse(init.body).model); return new Promise(function() {}); };
      var conv = { id: 'x', model: 'a-1', serverId: 'sA', messages: [{ role: 'user', content: 'bonjour' }] };
      generateSummary(conv.messages, targetOfConv(conv));
      var gen = createGeneration('x', conv.messages, targetOfConv(conv));
      generateTitle(gen.thread, gen.model, gen.server);
      generateEarlyTitle('bonjour', gen.model, gen.server);
      streamCompletion([{ role: 'user', content: 'x' }], { gen: gen, model: gen.model });
      expect(sent).toEqual(['a', 'a', 'a', 'a'].map(function() { return 'http://a/v1/chat/completions a-1'; }));
    } finally {
      names.forEach(function(n) { g[n] = saved[n]; });
      currentConvModel = m; currentConvServerId = s;
      localStorage.clear();
    }
  });
});
