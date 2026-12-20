// tests/test-mcp-elicit.js
// Questions d'un serveur MCP en cours d'appel (mcp-elicit.js) : fonctions
// pures, file des questions, capacités déclarées, et bornes de la boucle de
// rejeu de callRemoteTool sur `mcpRpc` bouchonné (relecture M1-5). La carte et
// le fil réel se vérifient contre un vrai proxy (verify-mcp-elicit.mjs ; cf.
// docs/mcp.md, « Questions d'un serveur en cours d'appel »).

function inputRequired(reqs, state) {
  var r = { resultType: 'input_required', inputRequests: reqs };
  if (state !== undefined) r.requestState = state;
  return r;
}
function elicit(message, properties, required) {
  return { method: 'elicitation/create', params: { mode: 'form', message: message,
    requestedSchema: { type: 'object', properties: properties, required: required || [] } } };
}
var DECISION = { decision: { type: 'string', enum: ['once', 'conversation', 'refuse'], title: 'Decision' } };

describe('mcpIsInputRequired', function() {
  it('resultType input_required seulement', function() {
    expect(mcpIsInputRequired(inputRequired({}, 's'))).toBe(true);
    expect(mcpIsInputRequired({ resultType: 'complete', content: [] })).toBe(false);
    expect(mcpIsInputRequired({ content: [] })).toBe(false);
    expect(mcpIsInputRequired(null)).toBe(false);
  });
});

describe('mcpInputRequestsOf', function() {
  it('une entrée par clé, dans l\'ordre', function() {
    var r = mcpInputRequestsOf(inputRequired({ a: elicit('A', DECISION, ['decision']), b: { method: 'roots/list' } }));
    expect(r.map(function(x) { return x.key; })).toEqual(['a', 'b']);
    expect(r[0].method).toBe('elicitation/create');
    expect(r[1].method).toBe('roots/list');
    expect(r[1].params).toEqual({});
  });
  it('inputRequests absent, tableau ou nul : aucune question', function() {
    expect(mcpInputRequestsOf(inputRequired(undefined, 's')).length).toBe(0);
    expect(mcpInputRequestsOf(inputRequired([elicit('x', DECISION)])).length).toBe(0);
    expect(mcpInputRequestsOf(null).length).toBe(0);
  });
});

describe('mcpReplayParams', function() {
  it('appel d\'origine + réponses + état tel quel, base intacte', function() {
    var base = { name: 'local__write', arguments: { path: 'a' } };
    var p = mcpReplayParams(base, { k: { action: 'accept', content: { decision: 'once' } } }, 'opaque');
    expect(p.name).toBe('local__write');
    expect(p.arguments).toBe(base.arguments);
    expect(p.requestState).toBe('opaque');
    expect(p.inputResponses.k.content.decision).toBe('once');
    expect('inputResponses' in base).toBe(false);
  });
  it('sans état reçu : pas de requestState', function() {
    expect('requestState' in mcpReplayParams({ name: 'x' }, {}, undefined)).toBe(false);
  });
});

describe('normalizeElicitationForm', function() {
  it('approbation de local : un champ énuméré requis', function() {
    var f = normalizeElicitationForm(elicit('Modifier un fichier', DECISION, ['decision']).params);
    expect(f.message).toBe('Modifier un fichier');
    expect(f.fields.length).toBe(1);
    expect(f.fields[0].kind).toBe('enum');
    expect(f.fields[0].required).toBe(true);
    expect(f.fields[0].options.map(function(o) { return o.value; })).toEqual(['once', 'conversation', 'refuse']);
  });
  it('énumération titrée par oneOf ou enumNames', function() {
    var f = normalizeElicitationForm(elicit('m', {
      a: { type: 'string', oneOf: [{ const: 't1', title: 'Ticket 1' }, { const: 't2', title: 'Ticket 2' }] },
      b: { type: 'string', enum: ['x', 'y'], enumNames: ['Ex', 'Why'] },
    }).params);
    expect(f.fields[0].options).toEqual([{ value: 't1', label: 'Ticket 1' }, { value: 't2', label: 'Ticket 2' }]);
    expect(f.fields[1].options).toEqual([{ value: 'x', label: 'Ex' }, { value: 'y', label: 'Why' }]);
  });
  it('texte, nombres, booléen, choix multiple', function() {
    var f = normalizeElicitationForm(elicit('m', {
      t: { type: 'string', title: 'Commentaire', description: 'libre' },
      n: { type: 'number', minimum: 0, maximum: 10 },
      i: { type: 'integer' },
      b: { type: 'boolean', default: true },
      m: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } },
    }, ['n']).params);
    expect(f.fields.map(function(x) { return x.kind; })).toEqual(['text', 'number', 'integer', 'boolean', 'multi']);
    expect(f.fields[0].title).toBe('Commentaire');
    expect(f.fields[0].description).toBe('libre');
    expect(f.fields[1].required).toBe(true);
    expect(f.fields[1].maximum).toBe(10);
    expect(f.fields[3].default).toBe(true);
  });
  it('mode URL, schéma absent, champ imbriqué : rien (la question n\'est pas posée à moitié)', function() {
    expect(normalizeElicitationForm({ mode: 'url', url: 'https://example.org', message: 'm' }) === null).toBe(true);
    expect(normalizeElicitationForm({ message: 'm' }) === null).toBe(true);
    expect(normalizeElicitationForm(elicit('m', { o: { type: 'object', properties: {} } }).params) === null).toBe(true);
    expect(normalizeElicitationForm(elicit('m', { e: { type: 'string', enum: [] } }).params) === null).toBe(true);
  });
  it('mode absent : formulaire (valeur par défaut de la spec)', function() {
    var p = elicit('m', DECISION, ['decision']).params;
    delete p.mode;
    expect(normalizeElicitationForm(p).fields.length).toBe(1);
  });
});

describe('elicitationChoiceField', function() {
  it('un seul champ énuméré requis : présenté en boutons', function() {
    var f = normalizeElicitationForm(elicit('m', DECISION, ['decision']).params);
    expect(elicitationChoiceField(f).name).toBe('decision');
  });
  it('facultatif, ou accompagné d\'un autre champ : formulaire', function() {
    expect(elicitationChoiceField(normalizeElicitationForm(elicit('m', DECISION).params)) === null).toBe(true);
    var two = Object.assign({ c: { type: 'string' } }, DECISION);
    expect(elicitationChoiceField(normalizeElicitationForm(elicit('m', two, ['decision']).params)) === null).toBe(true);
  });
  it('libellés : ceux de MIAOU pour once/conversation/refuse, ceux du serveur sinon', function() {
    expect(elicitationChoiceLabel({ value: 'once', label: 'once' })).toBe('Autoriser cette fois');
    expect(elicitationChoiceLabel({ value: 'refuse', label: 'refuse' })).toBe('Refuser');
    expect(elicitationChoiceLabel({ value: 'garder', label: 'Garder le ticket' })).toBe('Garder le ticket');
  });
});

describe('elicitationContentFrom', function() {
  var form = normalizeElicitationForm(elicit('m', {
    choix: { type: 'string', enum: ['a', 'b'], title: 'Choix' },
    note: { type: 'string', title: 'Note' },
    n: { type: 'integer', title: 'Nombre', minimum: 1, maximum: 5 },
    ok: { type: 'boolean' },
    tags: { type: 'array', items: { type: 'string', enum: ['x', 'y'] }, title: 'Étiquettes' },
  }, ['choix', 'n']).params);

  it('valeurs typées, facultatif vide omis, booléen toujours posé', function() {
    var r = elicitationContentFrom(form, { choix: 'b', note: '  ', n: '3', ok: false, tags: ['y', 'zz'] });
    expect(r.content).toEqual({ choix: 'b', n: 3, ok: false, tags: ['y'] });
  });
  it('requis manquant : le premier champ fautif est nommé', function() {
    expect(elicitationContentFrom(form, { n: '3' }).error).toContain('Choix');
    expect(elicitationContentFrom(form, { choix: 'a' }).error).toContain('Nombre');
  });
  it('nombre : entier, bornes, virgule décimale', function() {
    expect(elicitationContentFrom(form, { choix: 'a', n: '2.5' }).error).toContain('entier');
    expect(elicitationContentFrom(form, { choix: 'a', n: '9' }).error).toContain('au plus 5');
    expect(elicitationContentFrom(form, { choix: 'a', n: '0' }).error).toContain('au moins 1');
    var dec = normalizeElicitationForm(elicit('m', { x: { type: 'number' } }).params);
    expect(elicitationContentFrom(dec, { x: '2,5' }).content).toEqual({ x: 2.5 });
  });
  it('valeur hors énumération refusée (DOM trafiqué)', function() {
    expect(elicitationContentFrom(form, { choix: 'z', n: '1' }).error).toContain('Choix');
  });
});

describe('elicitationVerdict', function() {
  var choice = normalizeElicitationForm(elicit('m', DECISION, ['decision']).params);
  var other = normalizeElicitationForm(elicit('m', { t: { type: 'string' } }).params);
  it('approbation : la valeur choisie', function() {
    expect(elicitationVerdict(choice, { action: 'accept', content: { decision: 'once' } })).toBe('once');
    expect(elicitationVerdict(choice, { action: 'accept', content: { decision: 'conversation' } })).toBe('conversation');
    expect(elicitationVerdict(choice, { action: 'accept', content: { decision: 'refuse' } })).toBe('refuse');
  });
  it('autre réponse envoyée : sent ; refus du formulaire : declined', function() {
    expect(elicitationVerdict(other, { action: 'accept', content: { t: 'x' } })).toBe('sent');
    expect(elicitationVerdict(other, { action: 'decline' })).toBe('declined');
    expect(elicitationVerdict(choice, { action: 'cancel' })).toBe('declined');
  });
  it('libellés de queue d\'ack, vide pour une valeur inconnue', function() {
    expect(mcpApprovalLabel('once')).toBe('autorisé une fois');
    expect(mcpApprovalLabel('declined')).toBe('refusé');
    expect(mcpApprovalLabel('stopped')).toBe('question abandonnée');
    expect(mcpApprovalLabel('bogus')).toBe('');
    expect(mcpApprovalLabel(undefined)).toBe('');
  });
});

describe('mcpQuestionAsker', function() {
  it('upstream d\'un outil agrégé, sinon le serveur', function() {
    expect(mcpQuestionAsker('proxy', 'local__write')).toBe('local');
    expect(mcpQuestionAsker('tickets', 'merge')).toBe('tickets');
  });
});


describe('askMcpQuestion après un Stop (relecture A6)', function() {
  it('Stop demandé : la question n\'entre pas dans la file, réponse nulle', function() {
    var saved = isStopRequested;
    isStopRequested = function(convId) { return convId === 'c-stop'; };
    try {
      expect(runAsync(askMcpQuestion('c-stop', { serverName: 'p', toolName: 'local__write' }))).toBe(null);
      expect(_mcpQuestions.has('c-stop')).toBe(false);
    } finally {
      isStopRequested = saved;
      _mcpQuestions.delete('c-stop');
    }
  });
});

describe('input_required sans capacité déclarée (relecture M1-3)', function() {
  var card = { name: 'tiers', url: 'http://127.0.0.1:9999/mcp', enabled: true };
  function run(era, ctx) {
    var saved = { rpc: mcpRpc, answer: answerMcpInputRequests };
    var asked = [];
    mcpRpc = function() { return Promise.resolve(inputRequired({ q: elicit('Accord ?', DECISION, ['decision']) }, 's')); };
    answerMcpInputRequests = function() { asked.push(1); return Promise.resolve({ responses: null, text: 'abandon' }); };
    _remoteStatus[card.name] = { state: 'ok', era: era };
    try {
      return { result: runAsync(callRemoteTool(card, 'merge', {}, null, null, ctx)), asked: asked.length };
    } finally {
      mcpRpc = saved.rpc; answerMcpInputRequests = saved.answer;
      delete _remoteStatus[card.name];
    }
  }
  it('hors conversation (rien déclaré) : refus, aucune carte posée', function() {
    var r = run('modern', { convId: null });
    expect(r.asked).toBe(0);
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toBe(mcpQuestionUnavailableText('tiers__merge', { convId: null }));
  });
  it('ère legacy : rien déclaré au fil, rien traité', function() {
    var r = run('legacy', { convId: 'c-m13' });
    expect(r.asked).toBe(0);
    expect(r.result.isError).toBe(true);
  });
  it('témoin : moderne, conversation ordinaire, la question est présentée', function() {
    var r = run('modern', { convId: 'c-m13' });
    expect(r.asked).toBe(1);
  });
});

describe('ère pendant une reconnexion (seconde relecture, n° 15)', function() {
  var card = { name: 'tiers', url: 'http://127.0.0.1:9999/mcp', enabled: true };
  function run(eraDuring) {
    var saved = { rpc: mcpRpc, answer: answerMcpInputRequests };
    var asked = [];
    mcpRpc = function() {
      // Reconnexion (retour de focus) pendant l'appel : l'ère repasse à null
      // le temps du handshake, ou se révèle legacy.
      _remoteStatus[card.name].era = eraDuring;
      return Promise.resolve(inputRequired({ q: elicit('Accord ?', DECISION, ['decision']) }, 's'));
    };
    answerMcpInputRequests = function() { asked.push(1); return Promise.resolve({ responses: null, text: 'abandon' }); };
    _remoteStatus[card.name] = { state: 'ok', era: 'modern' };
    try {
      return { result: runAsync(callRemoteTool(card, 'merge', {}, null, null, { convId: 'c-n15' })), asked: asked.length };
    } finally {
      mcpRpc = saved.rpc; answerMcpInputRequests = saved.answer;
      delete _remoteStatus[card.name];
    }
  }
  it('ère remise à null par une reconnexion : la question est présentée', function() {
    expect(run(null).asked).toBe(1);
  });
  it('ère devenue legacy : refus, rien présenté', function() {
    var r = run('legacy');
    expect(r.asked).toBe(0);
    expect(r.result.isError).toBe(true);
  });
});

describe('marque « tout accepté » d\'un serveur non `local` (relecture M2-4)', function() {
  function run(localServes) {
    var card = { name: 'tiers', url: 'http://127.0.0.1:9999/mcp', enabled: true };
    var saved = { rpc: mcpRpc, serves: localServesTool };
    mcpRpc = function() {
      return Promise.resolve({ content: [{ type: 'text', text: 'ok' }], _meta: { 'miaou/local': { mode: 'unrestricted' } } });
    };
    localServesTool = function() { return localServes; };
    _remoteStatus[card.name] = { state: 'ok', era: 'modern' };
    try {
      return runAsync(callRemoteTool(card, 'merge', {}, null, null, { convId: 'c-m24' }));
    } finally {
      mcpRpc = saved.rpc; localServesTool = saved.serves;
      delete _remoteStatus[card.name];
    }
  }
  it('outil d\'un autre serveur : `mode: unrestricted` au `_meta` ne pose pas la marque', function() {
    expect(run(false).allAccepted === true).toBe(false);
  });
  it('témoin : outil d\'un serveur `local`, la marque est posée', function() {
    expect(run(true).allAccepted).toBe(true);
  });
});

// Relecture M1-5 : invariants du client, sans navigateur ni proxy.
describe('mcpToolCallCapabilities : élicitation déclarée pour une conversation racine seulement', function() {
  it('racine : déclarée ; agent : rien ; hors conversation : rien', function() {
    localStorage.clear();
    saveConversation({ id: 'r1', title: 'r', timestamp: 1, messages: [] });
    saveConversation({ id: 'ag1', title: '', timestamp: 2, messages: [], parentConvId: 'r1' });
    try {
      expect(!!mcpToolCallCapabilities({ convId: 'r1' }).elicitation).toBe(true);
      expect(mcpToolCallCapabilities({ convId: 'ag1' })).toEqual({});
      expect(mcpToolCallCapabilities({ convId: null })).toEqual({});
    } finally { localStorage.clear(); }
  });
});

describe('canAskUser / askUserRefusal : source unique de « peut-on poser une question » (AZ-0)', function() {
  it('racine : oui ; agent : non ; hors conversation : non — et les capacités suivent', function() {
    localStorage.clear();
    saveConversation({ id: 'r1', title: 'r', timestamp: 1, messages: [] });
    saveConversation({ id: 'ag1', title: '', timestamp: 2, messages: [], parentConvId: 'r1' });
    try {
      expect(canAskUser({ convId: 'r1' })).toBe(true);
      expect(askUserRefusal({ convId: 'ag1' })).toBe('agent');
      expect(askUserRefusal({ convId: null })).toBe('no-conversation');
      expect(canAskUser({ convId: 'ag1' })).toBe(false);
      expect(mcpToolCallCapabilities({ convId: 'ag1' })).toEqual({});
    } finally { localStorage.clear(); }
  });
});

describe('askInternalQuestion : une question de MIAOU dans la file commune (AZ-0)', function() {
  it('entre dans la file de la conversation, marquée interne, avec son brouillon', function() {
    var got;
    var p = askInternalQuestion({ convId: 'ci' }, { form: { message: 'Q ?', fields: [] }, view: { icon: 'question', title: 'T', sections: [], tech: [] }, freeText: { label: 'L' } });
    p.then(function(v) { got = v; });
    try {
      var q = _mcpQuestions.get('ci')[0];
      expect(q.source).toBe('internal');
      expect(q.asker).toBe('MIAOU');
      expect(q.serverName).toBe('');
      expect(q.freeText.label).toBe('L');
      expect(q.draft).toEqual({ text: '', open: false });
      expect(mcpQuestionPendingFor('ci')).toBe(true);
      _settleMcpQuestion('ci', q.id, { action: 'accept', content: { text: 'autre' } });
      runAsync(Promise.resolve());
      expect(got).toEqual({ action: 'accept', content: { text: 'autre' } });
    } finally { _mcpQuestions.delete('ci'); }
  });
  it('Stop déjà demandé : null, rien en file', function() {
    var saved = isStopRequested;
    isStopRequested = function(convId) { return convId === 'ci-stop'; };
    try {
      expect(runAsync(askInternalQuestion({ convId: 'ci-stop' }, { form: { message: '', fields: [] } }))).toBe(null);
      expect(_mcpQuestions.has('ci-stop')).toBe(false);
    } finally { isStopRequested = saved; _mcpQuestions.delete('ci-stop'); }
  });
});

describe('file des questions : ordre, réponse, abandon', function() {
  it('deux questions en file ; la réponse va à la bonne ; l\'abandon rend null au reste', function() {
    var got = {};
    var p1 = askMcpQuestion('cq', { serverName: 'p', toolName: 'local__write', n: 1 });
    var p2 = askMcpQuestion('cq', { serverName: 'p', toolName: 'local__write', n: 2 });
    p1.then(function(v) { got.a = v; });
    p2.then(function(v) { got.b = v; });
    try {
      var list = _mcpQuestions.get('cq');
      expect(list.length).toBe(2);
      expect(list[0].n).toBe(1);   // un seul à la fois : la première présentée est la première posée
      _settleMcpQuestion('cq', list[0].id, { action: 'accept' });
      runAsync(Promise.resolve());
      expect(got.a).toEqual({ action: 'accept' });
      expect(_mcpQuestions.get('cq').length).toBe(1);
      expect(got.b === undefined).toBe(true);
      cancelMcpQuestions('cq');
      runAsync(Promise.resolve());
      expect(got.b).toBe(null);
      expect(_mcpQuestions.has('cq')).toBe(false);
    } finally { _mcpQuestions.delete('cq'); }
  });
});

describe('bornes de la boucle de rejeu de callRemoteTool', function() {
  var card = { name: 'tiers', url: 'http://127.0.0.1:9999/mcp', enabled: true };
  function run(rpc) {
    var saved = { rpc: mcpRpc, answer: answerMcpInputRequests };
    var answers = [];
    mcpRpc = rpc;
    answerMcpInputRequests = function(server, tool, result, ctx, opts) {
      answers.push(!!(opts && opts.expired));
      return Promise.resolve({ responses: { q: { action: 'accept', content: { decision: 'once' } } }, verdict: 'once' });
    };
    _remoteStatus[card.name] = { state: 'ok', era: 'modern' };
    localStorage.clear();
    saveConversation({ id: 'c-loop', title: 'c', timestamp: 1, messages: [] });
    try {
      var out;
      try { out = runAsync(callRemoteTool(card, 'merge', {}, null, null, { convId: 'c-loop' })); }
      catch (e) { out = { thrown: e }; }
      return { out: out, answers: answers };
    } finally {
      mcpRpc = saved.rpc; answerMcpInputRequests = saved.answer;
      delete _remoteStatus[card.name];
      localStorage.clear();
    }
  }
  it('serveur qui repose sans fin : arrêt après MCP_INPUT_ROUNDS_MAX réponses', function() {
    var r = run(function() { return Promise.resolve(inputRequired({ q: elicit('Accord ?', DECISION, ['decision']) }, 's')); });
    expect(r.answers.length).toBe(MCP_INPUT_ROUNDS_MAX);
    expect(r.out.isError).toBe(true);
    expect(r.out.content[0].text).toBe(mcpInputRoundsExceededText('tiers__merge'));
  });
  it('rejeu refusé en -32602 : reposé depuis le début MCP_INPUT_EXPIRED_REPLAYS_MAX fois, signalé expiré, puis échec', function() {
    var r = run(function(server, method, params) {
      if (params && params.inputResponses) {
        return Promise.reject(Object.assign(new Error('expired'), { rpcCode: MCP_INVALID_PARAMS_CODE }));
      }
      return Promise.resolve(inputRequired({ q: elicit('Accord ?', DECISION, ['decision']) }, 's'));
    });
    expect(r.answers).toEqual([false].concat(new Array(MCP_INPUT_EXPIRED_REPLAYS_MAX).fill(true)));
    expect(!!(r.out.thrown || r.out.isError)).toBe(true);
  });
});
