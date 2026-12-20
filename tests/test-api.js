// tests/test-api.js
// On teste uniquement les fonctions pures extraites du flux SSE.
// Le fetch réel n'est pas testable ici.

describe('parseSSELine', function() {
  it('retourne null sur une ligne vide', function() {
    expect(parseSSELine('')).toBeFalsy();
  });
  it('retourne null sur [DONE]', function() {
    expect(parseSSELine('data: [DONE]')).toBeFalsy();
  });
  it('extrait le delta content', function() {
    var line = 'data: {"choices":[{"delta":{"content":"hello"}}]}';
    expect(parseSSELine(line)).toBe('hello');
  });
  it('ne plante pas sur du JSON malformé', function() {
    expect(parseSSELine('data: {invalide')).toBeFalsy();
  });
});

describe('sseDataObject sur un chunk terminal stream_options.include_usage (Bbis)', function() {
  it('choices vide + usage présent → objet exploitable indépendamment de choices', function() {
    var line = 'data: {"usage":{"prompt_tokens":10351,"total_tokens":10395,"completion_tokens":44,"prompt_tokens_details":{"cached_tokens":9824}},"choices":[]}';
    var chunk = sseDataObject(line);
    expect(chunk).toBeTruthy();
    expect(Array.isArray(chunk.choices)).toBeTruthy();
    expect(chunk.choices.length).toBe(0);
    expect(chunk.usage.prompt_tokens).toBe(10351);
    expect(chunk.usage.prompt_tokens_details.cached_tokens).toBe(9824);
  });
  it('chunk normal sans usage → champ usage absent', function() {
    var chunk = sseDataObject('data: {"choices":[{"delta":{"content":"hi"}}]}');
    expect(chunk.usage).toBeFalsy();
  });
});

describe('serverVerdictOnFailure (un échec accuse-t-il le payload ou le réseau ?)', function() {
  // Le défaut payé le 2026-09-22 : un timeout sur backend lent marquait
  // l'endpoint comme rejetant reasoning_effort, ce qui rallumait le
  // raisonnement pour TOUTE la session (appels plus lents, donc d'autres
  // timeouts, et un modèle qui part en prose au lieu de rendre son JSON).
  it('AbortError (timeout du garde-fou) → aucun verdict serveur', function() {
    var e = new Error('aborted');
    e.name = 'AbortError';
    expect(serverVerdictOnFailure(e)).toBe(false);
  });
  it('TypeError (fetch échoué avant toute réponse) → aucun verdict serveur', function() {
    var e = new TypeError('Failed to fetch');
    expect(serverVerdictOnFailure(e)).toBe(false);
  });
  it('SyntaxError (corps 200 non JSON, page de proxy) → aucun verdict serveur', function() {
    expect(serverVerdictOnFailure(new SyntaxError('Unexpected token <'))).toBe(false);
  });
  it('refus HTTP du serveur → verdict, le paramètre est bien accusé', function() {
    expect(serverVerdictOnFailure(new Error('silentCompletion 400'))).toBe(true);
  });
  // Revue 2026-09-22 : un 5xx (502/504 d un proxy devant un backend lent) est un
  // incident serveur, pas un refus du payload.
  it('status porte par l erreur : 4xx verdict, 5xx non', function() {
    var e400 = new Error('silentCompletion 400'); e400.status = 400;
    var e422 = new Error('x'); e422.status = 422;
    var e502 = new Error('silentCompletion 502'); e502.status = 502;
    var e504 = new Error('x'); e504.status = 504;
    expect(serverVerdictOnFailure(e400)).toBe(true);
    expect(serverVerdictOnFailure(e422)).toBe(true);
    expect(serverVerdictOnFailure(e502)).toBe(false);
    expect(serverVerdictOnFailure(e504)).toBe(false);
  });
  it('408 et 429 decrivent l etat du serveur, pas le payload', function() {
    expect(httpStatusIsVerdict(408)).toBe(false);
    expect(httpStatusIsVerdict(429)).toBe(false);
    expect(httpStatusIsVerdict(400)).toBe(true);
    expect(httpStatusIsVerdict(500)).toBe(false);
    expect(httpStatusIsVerdict(200)).toBe(false);
  });
  // Conservateur par défaut : on ne retire que les cas dont on est SÛR qu'ils
  // ne disent rien du payload. Une forme inconnue reste traitée comme un rejet,
  // exactement comme avant le correctif.
  it('erreur de forme inconnue → traitée comme un rejet (conservateur)', function() {
    expect(serverVerdictOnFailure(new Error('boom'))).toBe(true);
    expect(serverVerdictOnFailure(null)).toBe(true);
  });
});

describe('formatErrorDetail (détail lisible d\'une réponse HTTP en échec)', function() {
  it('body vide → chaîne vide (« HTTP <code> » reste seul)', function() {
    expect(formatErrorDetail('')).toBe('');
    expect(formatErrorDetail(null)).toBe('');
    expect(formatErrorDetail('   ')).toBe('');
  });
  it('forme { message } (ex. vLLM) → préfixe « : » + message', function() {
    var body = '{"object":"error","message":"Assistant message must have either content or tool_calls, but not none.","type":"invalid_request_assistant_message","code":"3240"}';
    expect(formatErrorDetail(body)).toBe('\u00a0: Assistant message must have either content or tool_calls, but not none.');
  });
  it('forme OpenAI { error: { message } }', function() {
    var body = '{"error":{"message":"Invalid API key","type":"auth_error"}}';
    expect(formatErrorDetail(body)).toBe('\u00a0: Invalid API key');
  });
  it('forme { error: "…" } (error string)', function() {
    expect(formatErrorDetail('{"error":"model not found"}')).toBe('\u00a0: model not found');
  });
  it('forme tableau Gemini/Google [{ error: { message } }] → message déballé', function() {
    var body = '[{"error":{"code":429,"message":"You exceeded your current quota.","status":"RESOURCE_EXHAUSTED"}}]';
    expect(formatErrorDetail(body)).toBe('\u00a0: You exceeded your current quota.');
  });
  it('tableau vide → texte brut du body (pas de throw)', function() {
    expect(formatErrorDetail('[]')).toBe('\u00a0: []');
  });
  it('JSON illisible → texte brut conservé, préfixé', function() {
    expect(formatErrorDetail('{oops not json')).toBe('\u00a0: {oops not json');
  });
  it('texte brut non-JSON (ex. proxy HTML) → tel quel, préfixé', function() {
    expect(formatErrorDetail('Bad Gateway')).toBe('\u00a0: Bad Gateway');
  });
  it('JSON sans champ de message reconnu → texte brut du body', function() {
    expect(formatErrorDetail('{"foo":1}')).toBe('\u00a0: {"foo":1}');
  });
});

describe('reasoningDelta (détection du raisonnement streamé)', function() {
  it('extrait le champ reasoning', function() {
    expect(reasoningDelta({ reasoning: 'hmm' })).toBe('hmm');
  });
  it('extrait reasoning_content (style DeepSeek/vLLM)', function() {
    expect(reasoningDelta({ reasoning_content: 'abc' })).toBe('abc');
  });
  it('extrait thinking (relais Ollama natif)', function() {
    expect(reasoningDelta({ thinking: 'xyz' })).toBe('xyz');
  });
  it('renvoie null quand aucun champ de raisonnement n\'est présent', function() {
    expect(reasoningDelta({ content: 'salut' })).toBe(null);
  });
  it('renvoie null sur un delta vide ou nul', function() {
    expect(reasoningDelta({})).toBe(null);
    expect(reasoningDelta(null)).toBe(null);
  });
  it('traite la chaîne vide comme une présence (capacité), pas une absence', function() {
    expect(reasoningDelta({ reasoning: '' })).toBe('');
  });
  it('extrait une part thinking du tableau content (vLLM/Mistral)', function() {
    expect(reasoningDelta({ content: [
      { type: 'thinking', thinking: [{ type: 'text', text: 'hmm' }] },
    ] })).toBe('hmm');
  });
  it('concatène plusieurs segments de texte d\'une même part thinking', function() {
    expect(reasoningDelta({ content: [
      { type: 'thinking', thinking: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] },
    ] })).toBe('ab');
  });
  it('ignore les parts de texte quand il cherche le raisonnement', function() {
    expect(reasoningDelta({ content: [
      { type: 'thinking', thinking: [{ type: 'text', text: 'r' }] },
      { type: 'text', text: 'réponse' },
    ] })).toBe('r');
  });
  it('renvoie null sur un tableau content sans aucune part thinking', function() {
    expect(reasoningDelta({ content: [{ type: 'text', text: 'salut' }] })).toBe(null);
  });
  it('part thinking sans texte exploitable → présence (chaîne vide), pas null', function() {
    expect(reasoningDelta({ content: [{ type: 'thinking', thinking: [] }] })).toBe('');
  });
  it('champ thinking string (Ollama) et part thinking (vLLM) ne se confondent pas', function() {
    // delta.thinking = string → branche champ dédié ; part.thinking = tableau
    // imbriqué → branche parts. Le champ dédié prime quand les deux existent.
    expect(reasoningDelta({ thinking: 'ollama', content: [
      { type: 'thinking', thinking: [{ type: 'text', text: 'vllm' }] },
    ] })).toBe('ollama');
  });
});

describe('contentDelta (normalisation du texte de réponse)', function() {
  it('renvoie la chaîne telle quelle (OpenAI/Ollama)', function() {
    expect(contentDelta({ content: 'salut' })).toBe('salut');
  });
  it('concatène les parts de texte d\'un tableau (vLLM/Mistral)', function() {
    expect(contentDelta({ content: [
      { type: 'text', text: 'Voici ' },
      { type: 'text', text: 'la réponse.' },
    ] })).toBe('Voici la réponse.');
  });
  it('exclut les parts thinking du texte de réponse', function() {
    expect(contentDelta({ content: [
      { type: 'thinking', thinking: [{ type: 'text', text: 'raisonnement' }] },
      { type: 'text', text: 'réponse' },
    ] })).toBe('réponse');
  });
  it('lit aussi le message d\'une réponse NON streamée (silentCompletion) : forme Mistral avec thinking', function() {
    // Forme relevée sur GLM via l'API de Mistral (choices[0].message) : un
    // `.trim()` direct sur ce tableau levait et perdait titre et résumé.
    var message = { role: 'assistant', index: 0, content: [
      { type: 'thinking', thinking: [{ type: 'text', text: 'Le titre doit faire 3 à 6 mots.' }], closed: true },
      { type: 'text', text: 'Titre de la conversation' },
    ] };
    expect(contentDelta(message).trim()).toBe('Titre de la conversation');
  });
  it('accepte une part sans type explicite comme du texte', function() {
    expect(contentDelta({ content: [{ text: 'nu' }] })).toBe('nu');
  });
  it('renvoie une chaîne vide quand il n\'y a pas de contenu', function() {
    expect(contentDelta({})).toBe('');
    expect(contentDelta(null)).toBe('');
    expect(contentDelta({ content: [] })).toBe('');
  });
  it('ne renvoie jamais [object Object] sur un tableau de parts', function() {
    // Symptôme d'origine : concaténation directe de delta.content en tableau.
    const out = contentDelta({ content: [
      { type: 'thinking', thinking: [{ type: 'text', text: 'r' }] },
    ] });
    expect(out.indexOf('[object Object]')).toBe(-1);
  });
});

describe('normalizeTitle (nettoyage du titre généré)', function() {
  it('laisse intact un titre déjà propre', function() {
    expect(normalizeTitle('Migration vers PostgreSQL')).toBe('Migration vers PostgreSQL');
  });
  it('retire le gras Markdown (symptôme devstral)', function() {
    expect(normalizeTitle('**Sujet principal**')).toBe('Sujet principal');
  });
  it('retire italique, code et barré', function() {
    expect(normalizeTitle('_Sujet_')).toBe('Sujet');
    expect(normalizeTitle('`Sujet`')).toBe('Sujet');
    expect(normalizeTitle('~~Sujet~~')).toBe('Sujet');
  });
  it('retire les guillemets même sous du gras', function() {
    // Ordre des passes : le formatage part avant le rognage des guillemets.
    expect(normalizeTitle('**"Sujet"**')).toBe('Sujet');
  });
  it('escamote un bloc <think> en tête, vide ou non (symptôme DeepSeek)', function() {
    expect(normalizeTitle('<think> </think> Migration vers PostgreSQL')).toBe('Migration vers PostgreSQL');
    expect(normalizeTitle('<think>\nL\'utilisateur parle de BDD.\n</think>\n\nMigration vers PostgreSQL')).toBe('Migration vers PostgreSQL');
    expect(normalizeTitle('<THINK></THINK>Sujet')).toBe('Sujet');
  });
  it('escamote un raisonnement dont seule la balise fermante est rendue', function() {
    expect(normalizeTitle('Il faut un titre court.</think>Sujet du jour')).toBe('Sujet du jour');
  });
  it('rejette un raisonnement jamais fermé : rien n\'y est un titre', function() {
    expect(normalizeTitle('<think> Il faut un titre')).toBe('');
  });
  it('applique les autres nettoyages à ce qui suit le bloc <think>', function() {
    expect(normalizeTitle('<think></think> **"Sujet"**')).toBe('Sujet');
    expect(normalizeTitle('<think></think> {"name": "x"}')).toBe('');
  });
  it('retire un préfixe de titre Markdown', function() {
    expect(normalizeTitle('## Sujet du jour')).toBe('Sujet du jour');
  });
  it('retire une puce de liste, y compris en astérisque', function() {
    expect(normalizeTitle('- Sujet')).toBe('Sujet');
    expect(normalizeTitle('* Sujet')).toBe('Sujet');
  });
  it('ne touche JAMAIS à la casse : la majuscule relève du prompt seul', function() {
    // Une graphie intentionnelle en minuscules (npm, nginx) n'est pas
    // distinguable d'un mot ordinaire par la forme du mot : on ne capitalise
    // rien plutôt que d'écrire "Npm".
    expect(normalizeTitle('npm et Node')).toBe('npm et Node');
    expect(normalizeTitle('nginx en production')).toBe('nginx en production');
    expect(normalizeTitle('vLLM et le streaming')).toBe('vLLM et le streaming');
    expect(normalizeTitle('iPhone en entreprise')).toBe('iPhone en entreprise');
    expect(normalizeTitle('migration vers postgres')).toBe('migration vers postgres');
  });
  it('retire le formatage sans capitaliser pour autant', function() {
    expect(normalizeTitle('**npm et Node**')).toBe('npm et Node');
  });
  it('conserve les accents intacts', function() {
    expect(normalizeTitle('Études de cas')).toBe('Études de cas');
  });
  it('retire la ponctuation finale et les guillemets', function() {
    expect(normalizeTitle('"Sujet du jour."')).toBe('Sujet du jour');
  });
  it('borne la longueur à 60 caractères', function() {
    expect(normalizeTitle('a'.repeat(80)).length).toBe(60);
  });
  it('tolère une entrée vide ou nulle', function() {
    expect(normalizeTitle('')).toBe('');
    expect(normalizeTitle(null)).toBe('');
  });
});

describe('normalizeTitle — rejette ce qui n\'est pas un titre', function() {
  it('une phrase de refus (trop de mots) : rejetée, jamais tronquée en titre', function() {
    // Mesuré : « Lance 4 agents… » a produit ce « titre ».
    expect(normalizeTitle('Je suis désolé mais je ne peux pas lancer un agent pour toi')).toBe('');
  });
  it('une sortie JSON (objet ou tableau) : rejetée', function() {
    expect(normalizeTitle('{"tools": [{"name": "agent__spawn"}]}')).toBe('');
    expect(normalizeTitle('  [1, 2]')).toBe('');
    expect(normalizeTitle('{\n  "title": "x"')).toBe('');
    expect(normalizeTitle('[{"name": "x"}]')).toBe('');
  });
  it('un crochet ou une accolade de titre : conservé', function() {
    expect(normalizeTitle('[WIP] refonte du build')).toBe('[WIP] refonte du build');
    expect(normalizeTitle('{{jeton}} dans help.md')).toBe('{{jeton}} dans help.md');
  });
  it('un titre de 3 à 6 mots, même avec du formatage : conservé', function() {
    expect(normalizeTitle('**Météo à venir en France**')).toBe('Météo à venir en France');
  });
  it('la borne : TITLE_MAX_WORDS mots passent, un de plus non', function() {
    var ok = []; for (var i = 0; i < TITLE_MAX_WORDS; i++) ok.push('mot');
    expect(normalizeTitle(ok.join(' ')).length > 0).toBe(true);
    expect(normalizeTitle(ok.concat(['mot']).join(' '))).toBe('');
  });
});

describe('titleSubjectMessage — la matière à titrer est une donnée', function() {
  it('balise le texte et dit de ne pas l\'exécuter', function() {
    var m = titleSubjectMessage('demande', 'Lance 4 agents');
    expect(m).toContain('<demande>\nLance 4 agents\n</demande>');
    expect(m).toContain('ne l\'exécute pas');
    expect(m).toContain('Donne seulement son titre');
  });
  it('tolère un texte nul', function() {
    expect(titleSubjectMessage('conversation', null)).toContain('<conversation>\n\n</conversation>');
  });
});

describe('isApiRefusal / apiRefusalToastText — un refus se signale, sans passer au rouge', function() {
  function httpErr(st, msg) { var e = new Error(msg || ('HTTP ' + st)); e.status = st; return e; }
  it('4xx : refus (429 de Z.ai pour un modèle inaccessible, 401/403 de clef)', function() {
    [400, 401, 403, 404, 429].forEach(function(st) { expect(isApiRefusal(httpErr(st))).toBe(true); });
  });
  it('5xx, panne réseau, exception du code : pas un refus', function() {
    expect(isApiRefusal(httpErr(503))).toBe(false);
    var n = new TypeError('Failed to fetch'); n.network = true;
    expect(isApiRefusal(n)).toBe(false);
    expect(isApiRefusal(new Error('boom'))).toBe(false);
    expect(isApiRefusal(null)).toBe(false);
  });
  it('refus et panne sont exclusifs sur toute réponse HTTP', function() {
    for (var st = 400; st < 600; st += 1) {
      var e = httpErr(st);
      expect(isApiRefusal(e) && failureMeansBackendDown(e)).toBe(false);
    }
  });
  it('le texte garde le message du serveur, sur une ligne, avec le nom du serveur', function() {
    var t = apiRefusalToastText('Z.ai', 'HTTP 429 : 该模型\n暂不可用');
    expect(t).toBe('Le serveur API «\u00a0Z.ai\u00a0» a refusé la requête\u00a0: HTTP 429 : 该模型 暂不可用');
  });
  it('message trop long : borné avec une ellipse', function() {
    var t = apiRefusalToastText('X', 'a'.repeat(500));
    expect(t.length < 260).toBe(true);
    expect(t.slice(-1)).toBe('…');
  });
  it('sans nom de serveur ni message : phrase complète quand même', function() {
    expect(apiRefusalToastText('', '')).toBe('Le serveur API a refusé la requête.');
  });
});

describe('failureMeansBackendDown — seul un échec du serveur passe au rouge', function() {
  it('4xx (dont 429 d\'une rafale) : le serveur a répondu', function() {
    [400, 401, 404, 408, 429].forEach(function(st) {
      var e = new Error('HTTP ' + st); e.status = st;
      expect(failureMeansBackendDown(e)).toBe(false);
    });
  });
  it('5xx : le serveur, ou son proxy, ne sert pas', function() {
    [500, 502, 503, 504].forEach(function(st) {
      var e = new Error('HTTP ' + st); e.status = st;
      expect(failureMeansBackendDown(e)).toBe(true);
    });
  });
  it('panne de transport marquée network : oui', function() {
    var e = new TypeError('Failed to fetch'); e.network = true;
    expect(failureMeansBackendDown(e)).toBe(true);
  });
  it('exception du code (hook qui lève, TypeError compris) : non', function() {
    expect(failureMeansBackendDown(new TypeError('x is undefined'))).toBe(false);
    expect(failureMeansBackendDown(new Error('boom'))).toBe(false);
    expect(failureMeansBackendDown(null)).toBe(false);
  });
});

describe('exportConvFilename (nom de fichier d\'export, MD et HTML)', function() {
  const now = new Date(2026, 7, 21).getTime();
  it('produit miaou-<slug>-<date>.<ext>', function() {
    expect(exportConvFilename('Migration PostgreSQL', now, 'md'))
      .toBe('miaou-migration-postgresql-2026-08-21.md');
  });
  it('donne le MÊME gabarit pour les deux extensions', function() {
    const md = exportConvFilename('Sujet', now, 'md');
    const html = exportConvFilename('Sujet', now, 'html');
    expect(md.slice(0, -2)).toBe(html.slice(0, -4));
  });
  it('translittère les accents via slugTitle', function() {
    expect(exportConvFilename('Café et thé', now, 'md'))
      .toBe('miaou-cafe-et-the-2026-08-21.md');
  });
  it('retombe sur le slug par défaut si le titre est vide', function() {
    expect(exportConvFilename('', now, 'html'))
      .toBe('miaou-miaou-conversation-2026-08-21.html');
  });
});

describe('joinReasoning (accumulation entre tours)', function() {
  it('renvoie le second segment si le premier est vide', function() {
    expect(joinReasoning('', 'b')).toBe('b');
  });
  it('renvoie le premier segment si le second est vide', function() {
    expect(joinReasoning('a', '')).toBe('a');
  });
  it('concatène les deux avec une séparation', function() {
    expect(joinReasoning('a', 'b')).toBe('a\n\nb');
  });
  it('renvoie une chaîne vide si les deux sont vides', function() {
    expect(joinReasoning('', '')).toBe('');
  });
});

describe('searchSummaries (exclusion de la conversation courante)', function() {
  it('exclut la conversation dont l\'id est passé en second argument', function() {
    localStorage.clear();
    saveSummary('conv-current', { title: 'actuelle', timestamp: 1000, summary: 'docker compose réseau', keywords: ['docker'] });
    saveSummary('conv-other',   { title: 'autre',    timestamp: 1000, summary: 'docker compose réseau', keywords: ['docker'] });
    var results = searchSummaries('docker', 'conv-current');
    var ids = results.map(function(r) { return r.id; });
    expect(ids.indexOf('conv-current') >= 0).toBe(false);
    expect(ids.indexOf('conv-other') >= 0).toBe(true);
    localStorage.clear();
  });
  it('inclut toutes les conversations si excludeId est absent', function() {
    localStorage.clear();
    saveSummary('conv-a', { title: 'a', timestamp: 1000, summary: 'docker compose réseau', keywords: ['docker'] });
    saveSummary('conv-b', { title: 'b', timestamp: 1000, summary: 'docker compose réseau', keywords: ['docker'] });
    var results = searchSummaries('docker');
    expect(results.length).toBe(2);
    localStorage.clear();
  });
});

describe('parseSummaryJSON (parsing défensif des résumés)', function() {
  it('parse un JSON propre', function() {
    var r = parseSummaryJSON('{"summary":"x","keywords":["a","b"]}');
    expect(r.summary).toBe('x');
  });
  it('retire les fences markdown avant de parser', function() {
    var r = parseSummaryJSON('```json\n{"summary":"x","keywords":[]}\n```');
    expect(r.summary).toBe('x');
  });
  it('retourne null si le JSON est invalide', function() {
    var r = parseSummaryJSON('ceci n\'est pas du JSON');
    expect(r).toBeFalsy();
  });
});

// Corps de refus : l'API de Mistral en direct (relevé du 2026-10-07), et la
// même erreur emballée par une passerelle devant un vLLM (reconstituée d'après
// sa forme : JSON stringifié dans le message d'un autre JSON).
var RE_MISTRAL_REFUSAL = JSON.stringify({ object: 'error',
  message: "reasoning_effort low is not supported for this model, supported values: [<ReasoningEffort.high: 'high'>, <ReasoningEffort.none: 'none'>]",
  type: 'invalid_request_invalid_args', param: null, code: '3051', raw_status_code: 400 });
var RE_NONE_REFUSAL = JSON.stringify({ object: 'error',
  message: "reasoning_effort 'none' is not supported for this model; supported values: ['low', 'high', 'max']",
  type: 'invalid_request_invalid_args', param: null, code: '3051', raw_status_code: 400 });
var RE_GATEWAY_REFUSAL = JSON.stringify({ error: { type: 'http_error',
  message: '400: ' + JSON.stringify({ object: 'Error',
    message: "reasoning_effort medium is not supported for this model, supported values: [<ReasoningEffort.high: 'high'>, <ReasoningEffort.none: 'none'>]",
    type: 'BadRequestError', code: 400 }) } });

describe('niveaux appris du corps d\'un refus (reasoningEffortsFromRefusal)', function() {
  it('API de Mistral : none et high, le niveau envoyé retiré', function() {
    expect(reasoningEffortsFromRefusal(RE_MISTRAL_REFUSAL, 'low')).toEqual({ levels: ['none', 'high'], default: null });
  });
  it('passerelle qui emballe l\'erreur en JSON stringifié : même lecture', function() {
    expect(reasoningEffortsFromRefusal(RE_GATEWAY_REFUSAL, 'medium')).toEqual({ levels: ['none', 'high'], default: null });
  });
  it('400 sans rapport avec le raisonnement → rien appris', function() {
    expect(reasoningEffortsFromRefusal('{"error":{"message":"max_tokens is too high"}}', 'low')).toBe(null);
  });
  it('corps qui parle de raisonnement sans citer le niveau envoyé → rien appris', function() {
    expect(reasoningEffortsFromRefusal('{"message":"reasoning is not available: high only"}', 'low')).toBe(null);
  });
  it('mots entiers : xhigh ne vaut pas high, max_tokens ne vaut pas max, None n\'est pas none', function() {
    expect(reasoningEffortsFromRefusal("reasoning_effort low refused; accepted: xhigh; max_tokens=None", 'low'))
      .toEqual({ levels: ['xhigh'], default: null });
  });
  it('refus de `none` qui liste ses niveaux entre apostrophes (GLM via Mistral) → niveaux appris', function() {
    expect(reasoningEffortsFromRefusal(RE_NONE_REFUSAL, 'none')).toEqual({ levels: ['low', 'high', 'max'], default: null });
  });
  it('corps illisible ou vide → rien appris', function() {
    expect(reasoningEffortsFromRefusal('', 'low')).toBe(null);
    expect(reasoningEffortsFromRefusal(null, 'low')).toBe(null);
  });
  it('un refus appris restreint les niveaux connus, sans serveur actif', function() {
    noteReasoningEffortRefused('http://r3/v1', 'm', 'low', RE_MISTRAL_REFUSAL);
    expect(knownReasoningEfforts('http://r3/v1', 'm')).toEqual({ efforts: { levels: ['none', 'high'], default: null }, learned: true });
    expect(knownReasoningEfforts('http://r3/v1', 'autre')).toBe(null);
  });
});

describe('refus de NIVEAU de reasoning_effort (cache session)', function() {
  it('un niveau refusé est noté sans bloquer le paramètre', function() {
    noteReasoningEffortRefused('http://r1/v1', 'm', 'low');
    expect(refusedReasoningEfforts('http://r1/v1', 'm')).toEqual(['low']);
    expect(isReasoningEffortRejected('http://r1/v1', 'm')).toBeFalsy();
    expect(refusedReasoningEfforts('http://r1/v1', 'autre')).toEqual([]);
  });
  it('tous les niveaux statiques refusés → paramètre bloqué', function() {
    REASONING_EFFORT_STATIC_LEVELS.forEach(function(l) { noteReasoningEffortRefused('http://r2/v1', 'm', l); });
    expect(isReasoningEffortRejected('http://r2/v1', 'm')).toBeTruthy();
  });
  it('épuisement : un hors-liste refusé ne compte pas', function() {
    expect(reasoningEffortRefusalsExhaust(['low', 'medium', 'xhigh'])).toBe(false);
    expect(reasoningEffortRefusalsExhaust(['high', 'medium', 'low', 'none'])).toBe(true);
  });
});

describe('rejet de reasoning_effort (cache session par endpoint+modèle)', function() {
  it('non marqué → pas rejeté', function() {
    expect(isReasoningEffortRejected('http://u1/v1', 'm1')).toBeFalsy();
  });
  it('marqué → rejeté pour ce couple exact', function() {
    markReasoningEffortRejected('http://u2/v1', 'm1');
    expect(isReasoningEffortRejected('http://u2/v1', 'm1')).toBeTruthy();
  });
  it('clé composite : même endpoint, autre modèle → indépendant', function() {
    markReasoningEffortRejected('http://u3/v1', 'm1');
    expect(isReasoningEffortRejected('http://u3/v1', 'm2')).toBeFalsy();
  });
  it('clé composite : même modèle, autre endpoint → indépendant', function() {
    markReasoningEffortRejected('http://u4/v1', 'm1');
    expect(isReasoningEffortRejected('http://u5/v1', 'm1')).toBeFalsy();
  });
});

// ── Dégradation vision-less (D5, brief A lot 2) ──────────────────────────────

describe('rejet vision (cache session par endpoint+modèle)', function() {
  it('non marqué → pas rejeté', function() {
    expect(isVisionRejected('http://v1/v1', 'm1')).toBeFalsy();
  });
  it('marqué → rejeté pour ce couple exact', function() {
    markVisionRejected('http://v2/v1', 'm1');
    expect(isVisionRejected('http://v2/v1', 'm1')).toBeTruthy();
  });
  it('clé composite : même endpoint, autre modèle → indépendant (ne dégrade pas un autre modèle vision-capable)', function() {
    markVisionRejected('http://v3/v1', 'm1');
    expect(isVisionRejected('http://v3/v1', 'm2')).toBeFalsy();
  });
  it('clé composite : même modèle, autre endpoint → indépendant', function() {
    markVisionRejected('http://v4/v1', 'm1');
    expect(isVisionRejected('http://v5/v1', 'm1')).toBeFalsy();
  });
});

describe('messagesHaveImageParts', function() {
  it('aucun message en content parts → false', function() {
    expect(messagesHaveImageParts([{ role: 'user', content: 'texte' }])).toBeFalsy();
  });
  it('content parts sans image_url → false', function() {
    expect(messagesHaveImageParts([{ role: 'user', content: [{ type: 'text', text: 'x' }] }])).toBeFalsy();
  });
  it('au moins une part image_url → true', function() {
    var msgs = [{ role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: 'data:x' } }] }];
    expect(messagesHaveImageParts(msgs)).toBeTruthy();
  });
});

describe('degradeVisionMessages', function() {
  it('remplace les parts image par texte + descripteurs (brief D5, jamais un strip nu)', function() {
    var msgs = [{ role: 'user', content: [{ type: 'text', text: 'analyse' }, { type: 'image_url', image_url: { url: 'data:x' } }] }];
    var desc = formatAttachmentDescriptor({ attId: 'att-1', name: 'diagram.png', w: 1280, h: 960, size: 219136 });
    var out = degradeVisionMessages(msgs, [desc]);
    expect(typeof out[0].content).toBe('string');
    expect(out[0].content).toBe('analyse\n\n' + desc);
    expect(out[0].content.indexOf('data:x') < 0).toBeTruthy();   // plus de base64
  });
  it('plusieurs descripteurs → une ligne chacun, dans l\'ordre fourni', function() {
    var msgs = [{ role: 'user', content: [{ type: 'text', text: 'deux' },
      { type: 'image_url', image_url: { url: 'data:a' } },
      { type: 'image_url', image_url: { url: 'data:b' } }] }];
    var out = degradeVisionMessages(msgs, ['[attachment att-1: X]', '[attachment att-2: Y]']);
    expect(out[0].content).toBe('deux\n\n[attachment att-1: X]\n[attachment att-2: Y]');
  });
  it('sans descripteurs fournis → collapse en texte seul (filet, pas de crash)', function() {
    var msgs = [{ role: 'user', content: [{ type: 'text', text: 'analyse' }, { type: 'image_url', image_url: { url: 'data:x' } }] }];
    var out = degradeVisionMessages(msgs);
    expect(out[0].content).toBe('analyse');
  });
  it('messages sans content-parts inchangés (descripteurs jamais collés sur un message string)', function() {
    var msgs = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'q' }];
    var out = degradeVisionMessages(msgs, ['[attachment att-1: X]']);
    expect(out[0].content).toBe('sys');
    expect(out[1].content).toBe('q');
  });
  it('ne mute pas le tableau reçu', function() {
    var original = [{ role: 'user', content: [{ type: 'text', text: 'a' }] }];
    degradeVisionMessages(original, ['d']);
    expect(Array.isArray(original[0].content)).toBeTruthy();
  });
});

describe('injectVisionDegradedNote', function() {
  it('insère la note DANS le bloc <miaou_context> existant du dernier message user', function() {
    var msgs = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '<miaou_context>\nDate : x\n</miaou_context>\n\n---\n\ntexte user' },
    ];
    var out = injectVisionDegradedNote(msgs);
    var c = out[1].content;
    expect(c.indexOf('</miaou_context>') > c.indexOf(VISION_DEGRADED_NOTE)).toBeTruthy();
    expect(c.indexOf('texte user') >= 0).toBeTruthy();
  });
  it('pas de <miaou_context> → préfixe simple, ne touche pas le system message', function() {
    var msgs = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'texte user' }];
    var out = injectVisionDegradedNote(msgs);
    expect(out[0].content).toBe('sys');   // system message intact (piège 16)
    expect(out[1].content.indexOf(VISION_DEGRADED_NOTE)).toBe(0);
    expect(out[1].content.indexOf('texte user') >= 0).toBeTruthy();
  });
  it('cible le DERNIER message user (pas le premier)', function() {
    var msgs = [
      { role: 'user', content: 'premier' },
      { role: 'assistant', content: 'réponse' },
      { role: 'user', content: 'second' },
    ];
    var out = injectVisionDegradedNote(msgs);
    expect(out[0].content).toBe('premier');   // inchangé
    expect(out[2].content.indexOf('second') >= 0).toBeTruthy();
    expect(out[2].content.indexOf(VISION_DEGRADED_NOTE) >= 0).toBeTruthy();
  });
  it('aucun message user → renvoie le tableau inchangé', function() {
    var msgs = [{ role: 'system', content: 'sys' }];
    expect(injectVisionDegradedNote(msgs)).toEqual(msgs);
  });
});

describe('silentReasoningEffort : niveau des appels silencieux (titre, résumé, description)', function() {
  it('rien de refusé → no-think, même si la déclaration ne cite pas `none`', function() {
    expect(silentReasoningEffort(null, [])).toBe('none');
    expect(silentReasoningEffort({ levels: ['low', 'high'], default: null }, [])).toBe('none');
  });
  it('`none` refusé → le plus bas des niveaux nommés connus, pas l\'ordre de la liste', function() {
    expect(silentReasoningEffort({ levels: ['max', 'high', 'low'], default: null }, ['none'])).toBe('low');
  });
  it('les niveaux déjà refusés sont sautés', function() {
    expect(silentReasoningEffort({ levels: ['low', 'high', 'max'], default: null }, ['none', 'low'])).toBe('high');
  });
  it('`none` refusé sans niveau connu → aucun paramètre', function() {
    expect(silentReasoningEffort(null, ['none'])).toBe(null);
    expect(silentReasoningEffort({ levels: ['low'], default: null }, ['none', 'low'])).toBe(null);
  });
  it('le `true` d\'un modèle booléen n\'est jamais retenu : il allumerait la réflexion', function() {
    expect(silentReasoningEffort({ levels: [true], default: null }, ['none'])).toBe(null);
  });
  it('enchaînement réel : un refus de `none` appris fait choisir `low` pour CE modèle seulement', function() {
    noteReasoningEffortRefused('http://sre1/v1', 'glm', 'none', RE_NONE_REFUSAL);
    var pick = function(m) {
      return silentReasoningEffort((knownReasoningEfforts('http://sre1/v1', m) || {}).efforts,
        refusedReasoningEfforts('http://sre1/v1', m));
    };
    expect(pick('glm')).toBe('low');
    expect(pick('autre-modele')).toBe('none');
  });
});

describe('silentCompletion : choix du modèle (lot V-9, retour utilisateur)', function() {
  // La fonction est async et fait du réseau : on ne teste ici que la RÉSOLUTION
  // du modèle, extraite telle quelle de son corps (`(o.model && o.model.trim()) || cfg.model`).
  // Le câblage réel (describeFileIfNeeded passe activeModel()) relève du runtime.
  var resolve = function(oModel, cfgModel) { return (oModel && oModel.trim()) || cfgModel; };

  it('o.model fourni → il prime sur le modèle du serveur (la pilule fait foi)', function() {
    expect(resolve('qwen-vl', 'mistral-small')).toBe('qwen-vl');
  });
  it('o.model absent → modèle du serveur (titrage, résumé : comportement inchangé)', function() {
    expect(resolve(undefined, 'mistral-small')).toBe('mistral-small');
  });
  it('o.model vide ou blanc → modèle du serveur, jamais une chaîne vide envoyée au backend', function() {
    expect(resolve('', 'mistral-small')).toBe('mistral-small');
    expect(resolve('   ', 'mistral-small')).toBe('mistral-small');
  });
});

describe('shouldDegradeVision / applyVisionDegradation / claimVisionRetry (lot V-9) — prédicat et geste uniques', function() {
  var withImage = function() {
    return [{ role: 'system', content: 'sys' },
      { role: 'user', content: [{ type: 'text', text: 'décris' }, { type: 'image_url', image_url: { url: 'data:x' } }] }];
  };

  it('pas de part image → jamais de dégradation, même sur un modèle marqué sans vision', function() {
    var msgs = [{ role: 'user', content: 'texte seul' }];
    expect(shouldDegradeVision(msgs, 'http://w1/v1', 'm', true)).toBeFalsy();
  });
  it('parts image + modèle non marqué et vision activée → pas de dégradation (on tente)', function() {
    expect(shouldDegradeVision(withImage(), 'http://w2/v1', 'm', false)).toBeFalsy();
  });
  it('parts image + visionDisabled manuel → dégradation proactive', function() {
    expect(shouldDegradeVision(withImage(), 'http://w3/v1', 'm', true)).toBeTruthy();
  });
  it('parts image + rejet déjà essuyé cette session → dégradation proactive', function() {
    markVisionRejected('http://w4/v1', 'm');
    expect(shouldDegradeVision(withImage(), 'http://w4/v1', 'm', false)).toBeTruthy();
  });

  it('applyVisionDegradation : remplace les parts image ET pose la note (le geste complet, pas la moitié)', function() {
    var out = applyVisionDegradation(withImage(), ['[image : rendu de page]']);
    expect(typeof out[1].content).toBe('string');
    expect(out[1].content.indexOf('data:x') < 0).toBeTruthy();
    expect(out[1].content.indexOf('[image : rendu de page]') >= 0).toBeTruthy();
    expect(out[1].content.indexOf(VISION_DEGRADED_NOTE) >= 0).toBeTruthy();
    expect(out[0].content).toBe('sys');   // system message intact (piège 16)
  });

  it('claimVisionRetry : premier échec avec images → réclame le rejeu et marque le couple', function() {
    expect(isVisionRejected('http://w5/v1', 'm')).toBeFalsy();
    expect(claimVisionRetry(withImage(), 'http://w5/v1', 'm')).toBeTruthy();
    expect(isVisionRejected('http://w5/v1', 'm')).toBeTruthy();
  });
  it('claimVisionRetry : deuxième échec sur le même couple → refuse (pas de boucle infinie)', function() {
    claimVisionRetry(withImage(), 'http://w6/v1', 'm');
    expect(claimVisionRetry(withImage(), 'http://w6/v1', 'm')).toBeFalsy();
  });
  it('claimVisionRetry : échec sans images → ne réclame rien et ne marque RIEN (un 400 non-vision ne doit pas rendre un modèle aveugle)', function() {
    var msgs = [{ role: 'user', content: 'texte seul' }];
    expect(claimVisionRetry(msgs, 'http://w7/v1', 'm')).toBeFalsy();
    expect(isVisionRejected('http://w7/v1', 'm')).toBeFalsy();
  });
});

describe('FILE_DESCRIPTION_PROMPT (D7, lot Cbis) — distinct de SUMMARY_PROMPT, no-volatile', function() {
  it('distinct de SUMMARY_PROMPT (pas le même prompt réutilisé)', function() {
    expect(FILE_DESCRIPTION_PROMPT === SUMMARY_PROMPT).toBeFalsy();
  });
  it('prescrit un cap de deux phrases', function() {
    expect(FILE_DESCRIPTION_PROMPT.indexOf('DEUX phrases') >= 0).toBeTruthy();
  });
  it('interdit les expressions temporelles relatives (no-volatile, KV cache manifeste)', function() {
    expect(FILE_DESCRIPTION_PROMPT.indexOf('temps relatif') >= 0).toBeTruthy();
  });
  it('décrit ce que le fichier EST, pas un résumé de son contenu', function() {
    expect(FILE_DESCRIPTION_PROMPT.indexOf('PAS un résumé') >= 0).toBeTruthy();
  });
});

describe('activeChatTemperature / setChatTemperature (override console, lot température)', function() {
  it('sans override → défaut du build (0.7 hors config.jsonc)', function() {
    setChatTemperature(null);
    expect(activeChatTemperature()).toBe(0.7);
  });
  it('override numérique → valeur posée', function() {
    setChatTemperature(0.2);
    expect(activeChatTemperature()).toBe(0.2);
    setChatTemperature(null);
  });
  it('0 est une valeur valide (greedy), pas un reset', function() {
    setChatTemperature(0);
    expect(activeChatTemperature()).toBe(0);
    setChatTemperature(null);
  });
  it('null remet le défaut du build', function() {
    setChatTemperature(0.2);
    setChatTemperature(null);
    expect(activeChatTemperature()).toBe(0.7);
  });
  it('hors bornes → ignoré, valeur précédente conservée', function() {
    setChatTemperature(0.2);
    setChatTemperature(5);
    expect(activeChatTemperature()).toBe(0.2);
    setChatTemperature(-1);
    expect(activeChatTemperature()).toBe(0.2);
    setChatTemperature(null);
  });
  it('NaN → ignoré (le !(t >= 0 && t <= 2) le rejette)', function() {
    setChatTemperature(0.2);
    setChatTemperature(NaN);
    expect(activeChatTemperature()).toBe(0.2);
    setChatTemperature(null);
  });
  it('chaîne numérique → ignorée (typeof strict)', function() {
    setChatTemperature(0.2);
    setChatTemperature('0.9');
    expect(activeChatTemperature()).toBe(0.2);
    setChatTemperature(null);
  });
});

describe('TITLE_PROMPT à texte CONSTANT après extraction de TITLE_RULES (lot AA)', function() {
  it('reste byte-identique au littéral historique', function() {
    // Le SEUL cas du dépôt où recopier un littéral dans un test est correct :
    // ce test EST l'oracle qui atteste que le rangement (extraction de la
    // racine commune TITLE_RULES, partagée avec EARLY_TITLE_PROMPT) n'a rien
    // changé au prompt affûté. Sans lui, on aurait modifié le comportement du
    // titrage en croyant seulement réorganiser du code — l'espace en tête de
    // TITLE_RULES suffirait à faire diverger la chaîne sans que rien n'échoue.
    var HISTORIQUE =
      "Génère un titre court (3 à 6 mots) résumant le sujet principal de la " +
      "conversation. Pas de ponctuation finale, pas de guillemets, pas de préfixe. " +
      "Commence par une majuscule, SAUF si le premier mot est un nom propre dont la " +
      "graphie officielle commence par une minuscule (npm, nginx, vLLM, iPhone, " +
      "macOS) : dans ce cas respecte scrupuleusement sa casse d'origine. " +
      "Aucun formatage : pas d'astérisques, pas de gras, pas d'italique, pas de " +
      "Markdown, pas de balises. Du texte brut uniquement. " +
      "Réponds uniquement par le titre.";
    expect(TITLE_PROMPT).toBe(HISTORIQUE);
  });
  it('EARLY_TITLE_PROMPT partage la MÊME racine de règles, sans la recopier', function() {
    // Ce qui garantit que les deux prompts ne divergeront pas au premier
    // ajustement de forme : une liste de contraintes en prose n'annonce pas son
    // propre compte, aucun grep de compteur ne verrait la dérive.
    expect(EARLY_TITLE_PROMPT).toContain(TITLE_RULES);
    expect(TITLE_PROMPT).toContain(TITLE_RULES);
  });
  it('EARLY_TITLE_PROMPT dit explicitement que l\'assistant n\'a pas répondu', function() {
    // La raison d'être du prompt dédié : donné TITLE_PROMPT, le modèle
    // chercherait à résumer « la conversation » dont il ne voit qu'une moitié.
    expect(EARLY_TITLE_PROMPT).toContain('pas encore répondu');
  });
  it('EARLY_TITLE_PROMPT demande de RETENIR le spécifique, jamais de résumer (AA-2)', function() {
    // Retour d'usage : « résumant le sujet » faisait monter en généralité — un
    // seul message porte moins de matière qu'un échange, et résumer produit la
    // catégorie de la demande au lieu de son objet. Le verbe est l'invariant :
    // le remettre à « résume » rouvrirait exactement le défaut corrigé.
    expect(EARLY_TITLE_PROMPT).toContain('les termes les plus spécifiques');
    expect(EARLY_TITLE_PROMPT).toContain('monter en généralité');
  });
});

// ── Boucle d'outils : invariant de payload (runConversation) ─────────────────
// PORTÉE DE CES TESTS, à lire avant d'en ajouter. `streamCompletion` et
// `callTool` sont STUBÉS : ce qui est couvert ici, c'est la boucle et ce
// qu'elle laisse dans `messages` — rien du streaming SSE, du routage d'outil
// ni du transport. Un `describe` qui laisserait croire à une couverture d'api.js
// entière serait une fixture partielle, pas une garantie.
//
// Ce qui rend le montage possible : `messages` est muté EN PLACE, donc
// l'appelant garde la référence et peut l'inspecter après coup — exactement ce
// que font les trois appelants de production. Et les deux frontières sont des
// déclarations `function`, donc des globals réassignables dans le realm partagé
// (la contrainte « tout est global » du projet joue ici en faveur du test).
//
// `runAsync` est OBLIGATOIRE sur tout appel : sans lui, la promesse reste
// pending et le test passerait au vert sans rien exécuter (cf. son commentaire
// dans runner.py).
describe('runConversation — invariant « tout tool_call a son résultat »', function() {
  var _savedStream, _savedCallTool;

  // Pas de `gen` : l'appel hors génération est un cas NOMINAL (drawer d'outils,
  // tests), et `toolExecContext` y vaut `undefined` par construction — le repli
  // sur l'écran est fait par `toolCtx`. Ce montage a révélé qu'un site le
  // déréférençait à la main ; le garder sans `gen` pin la correction.

  function stubTurns(toolCalls, toolImpl) {
    _savedStream = streamCompletion;
    _savedCallTool = callTool;
    var turn = 0;
    streamCompletion = function() {
      turn++;
      if (turn === 1) {
        return Promise.resolve({ content: '', toolCalls: toolCalls,
          finishReason: 'tool_calls', usage: null, reasoning: '' });
      }
      return Promise.resolve({ content: 'fini', toolCalls: [],
        finishReason: 'stop', usage: null, reasoning: '' });
    };
    callTool = toolImpl;
  }

  function restore() {
    streamCompletion = _savedStream;
    callTool = _savedCallTool;
  }

  function tc(id, name) {
    return { id: id, type: 'function', function: { name: name, arguments: '{}' } };
  }

  function rolesOf(msgs) {
    return msgs.map(function(m) { return m.role; }).join(',');
  }

  it('un handler qui lève ne laisse aucun tool_call sans résultat', function() {
    stubTurns([tc('call_ok', 'miaou__a'), tc('call_bad', 'miaou__b')],
      function(name) {
        if (name === 'miaou__b') return Promise.reject(new Error('boom'));
        return Promise.resolve('res-a');
      });
    try {
      var msgs = [{ role: 'user', content: 'go' }];
      // L'exception du handler remonte et sort de runConversation, comme en
      // production : c'est CE chemin qui laissait un assistant bancal derrière
      // lui. On vérifie l'état du tableau APRÈS la sortie en erreur.
      var err = runAsyncReject(runConversation(msgs, {}));
      expect(err.message).toContain('boom');
      expect(unservedToolCallIds(msgs).length).toBe(0);
      // Aucun appel n'a été servi : ni assistant, ni tool. Un assistant à
      // `tool_calls: []` serait rejeté à son tour (piège 27).
      expect(rolesOf(msgs)).toBe('user');
    } finally {
      restore();
    }
  });

  it('un tour nominal à deux outils émet l\'assistant puis les deux résultats', function() {
    stubTurns([tc('c1', 'miaou__a'), tc('c2', 'miaou__b')],
      function() { return Promise.resolve('ok'); });
    try {
      var msgs = [{ role: 'user', content: 'go' }];
      runAsync(runConversation(msgs, {}));
      expect(unservedToolCallIds(msgs).length).toBe(0);
      // L'ORDRE est le contrat : assistant porteur des appels, puis leurs
      // résultats. Différer le push de l'assistant ne doit pas le déplacer.
      expect(rolesOf(msgs)).toBe('user,assistant,tool,tool');
      expect(msgs[1].tool_calls.length).toBe(2);
      expect(msgs[2].tool_call_id).toBe('c1');
      expect(msgs[3].tool_call_id).toBe('c2');
    } finally {
      restore();
    }
  });

  it('un échec sur le PREMIER de deux outils n\'émet rien du tour', function() {
    // Variante de position : le défaut d'origine se voyait sur le second appel,
    // mais rien ne garantit que l'échec arrive en fin de liste. Sans ce cas, un
    // correctif qui ne traiterait que « le dernier » passerait pour bon.
    stubTurns([tc('c1', 'miaou__a'), tc('c2', 'miaou__b')],
      function(name) {
        if (name === 'miaou__a') return Promise.reject(new Error('boom-first'));
        return Promise.resolve('ok');
      });
    try {
      var msgs = [{ role: 'user', content: 'go' }];
      var err = runAsyncReject(runConversation(msgs, {}));
      expect(err.message).toContain('boom-first');
      expect(unservedToolCallIds(msgs).length).toBe(0);
      expect(rolesOf(msgs)).toBe('user');
    } finally {
      restore();
    }
  });

  it('tout tool_call émis porte un id apparié à un message tool', function() {
    // Assertion sur la SORTIE composée plutôt que sur un compte : elle dit
    // LEQUEL manque quand elle tombe, là où un cardinal nu reste muet.
    stubTurns([tc('x1', 'miaou__a'), tc('x2', 'miaou__b'), tc('x3', 'miaou__c')],
      function() { return Promise.resolve('ok'); });
    try {
      var msgs = [{ role: 'user', content: 'go' }];
      runAsync(runConversation(msgs, {}));
      var announced = [];
      var served = [];
      msgs.forEach(function(m) {
        (m.tool_calls || []).forEach(function(t) { announced.push(t.id); });
        if (m.role === 'tool') served.push(m.tool_call_id);
      });
      expect(announced).toEqual(['x1', 'x2', 'x3']);
      expect(served).toEqual(['x1', 'x2', 'x3']);
    } finally {
      restore();
    }
  });
});

// ── Garde du harnais lui-même ───────────────────────────────────────────────
// Sans pompage, une promesse reste pending pour toujours et un test asynchrone
// passerait au vert sans rien exécuter. Ces deux tests vérifient que le helper
// fait bien la différence, donc qu'un faux vert reste impossible.
describe('runAsync (helper de pompage)', function() {
  it('déroule une chaîne d\'await et rend la valeur finale', function() {
    var f = async function() {
      var a = await Promise.resolve(1);
      var b = await Promise.resolve(2);
      return a + b;
    };
    expect(runAsync(f())).toBe(3);
  });

  it('relance le rejet pour qu\'un it le voie comme une exception', function() {
    var f = async function() { await null; throw new Error('nope'); };
    var err = runAsyncReject(f());
    expect(err.message).toBe('nope');
  });

  it('échoue franchement sur une promesse qui ne retombe jamais', function() {
    // Le faux vert que le helper existe pour empêcher.
    var jamais = new Promise(function() {});
    var caught = null;
    try { runAsync(jamais); } catch (e) { caught = e.message; }
    expect(String(caught)).toContain('jamais retombée');
  });

  it('refuse une valeur qui n\'est pas une promesse', function() {
    var caught = null;
    try { runAsync(42); } catch (e) { caught = e.message; }
    expect(String(caught)).toContain('attend une promesse');
  });
});

describe('COMPACTION_PROMPT (recompaction, revue 2026-09-22)', function() {
  it('demande d integrer un resume anterieur, qui cessera d etre transmis', function() {
    // La consigne ne repose pas sur le seul libelle de la projection.
    expect(/r[ée]sum[ée] ant[ée]rieur/.test(COMPACTION_PROMPT)).toBe(true);
  });
});

// ── Propriétés déclarées des modèles (lot AF) ───────────────────────────────
// Fixtures RÉELLES, élaguées aux clés utiles plus un peu de bruit :
// - schéma Mistral servi par vLLM : réponse `/v1/models` relevée par la sonde
//   `backend-capabilities.py` le 2026-09-23 (objet `capabilities` brut recopié) ;
// - Ollama 0.34.2 : `/api/tags` et `/api/show` relevés le 2026-09-23.
// `/api/ps` est reconstruit sur la forme documentée, avec la valeur mesurée le
// 2026-09-22 (32768 servis pour 262144 déclarés) : aucun modèle n'était chargé
// au relevé, et en charger un pour la fixture aurait occupé la VRAM.

var AF_MISTRAL_MODELS = {
  object: 'list',
  data: [
    { id: 'mistral-medium-3-5-0', object: 'model', owned_by: 'mistral', max_context_length: 262144,
      default_model_temperature: 0.7,
      capabilities: { completion_chat: true, stop_tokens: true, function_calling: true, grammar: true,
        fine_tuning: true, vision: true, priority: true, tier: true, multiple_sequences: true,
        custom_grammar: true, reasoning: true } },
    { id: 'mistral-small-2603', object: 'model', owned_by: 'mistral', max_context_length: 262144,
      capabilities: { completion_chat: true, stop_tokens: true, function_calling: true, grammar: true,
        vision: true, priority: true, tier: true, multiple_sequences: true, custom_grammar: true,
        reasoning: true } },
  ],
};

var AF_OLLAMA_TAGS = {
  models: [
    { name: 'ornith-1.5:9b', model: 'ornith-1.5:9b',
      details: { parent_model: '', format: 'gguf', family: 'qwen35', families: ['qwen35'], parameter_size: '9.0B',
        quantization_level: 'Q4_K_M', context_length: 262144, embedding_length: 4096 },
      capabilities: ['completion', 'vision'] },
    { name: 'gemma4:26b-nvfp4', model: 'gemma4:26b-nvfp4',
      details: { parent_model: '', format: 'safetensors', family: '', families: null, parameter_size: '',
        quantization_level: 'nvfp4' },
      capabilities: ['completion', 'vision', 'tools', 'thinking'] },
    { name: 'ornith-1.5-txt:9b-nvfp4', model: 'ornith-1.5-txt:9b-nvfp4',
      details: { parent_model: '', format: 'safetensors', family: '', families: null, parameter_size: '',
        quantization_level: '' },
      capabilities: ['completion', 'tools', 'thinking'] },
  ],
};

var AF_OLLAMA_SHOW_GGUF = {
  capabilities: ['tools', 'thinking', 'completion', 'vision'],
  model_info: { 'general.architecture': 'qwen35', 'qwen35.block_count': 32,
    'qwen35.context_length': 262144, 'qwen35.embedding_length': 4096 },
  details: { format: 'gguf', family: 'qwen35' },
};

var AF_OLLAMA_SHOW_SAFETENSORS = {
  capabilities: ['completion', 'vision', 'tools', 'thinking'],
  model_info: { 'gemma4.block_count': 30, 'gemma4.context_length': 262144,
    'gemma4.embedding_length': 2816, 'general.architecture': 'gemma4' },
  parameters: 'temperature                    1\ntop_k                          64\ntop_p                          0.95',
};

var AF_OLLAMA_PS = {
  models: [
    { name: 'ornith-1.5-txt:9b', model: 'ornith-1.5-txt:9b', size: 7000000000, size_vram: 7000000000,
      expires_at: '2026-09-22T21:00:00Z', context_length: 32768 },
  ],
};

// `/api/v1/models` d'OpenRouter, entrées réelles élaguées (relevé du
// 2026-10-03) : pas de `capabilities`, capacités lues dans ce que le modèle
// accepte. Le troisième porte un objet `reasoning` sans que la requête accepte
// `reasoning` ; le quatrième, un routeur, une liste de paramètres vide.
var AF_OPENROUTER_MODELS = {
  data: [
    { id: 'openai/gpt-6.1-sol-pro', context_length: 1050000,
      architecture: { modality: 'text+image+file->text', input_modalities: ['file', 'image', 'text'],
        output_modalities: ['text'], tokenizer: 'GPT', instruct_type: null },
      top_provider: { context_length: 1050000, max_completion_tokens: 128000, is_moderated: true },
      supported_parameters: ['include_reasoning', 'max_completion_tokens', 'max_tokens', 'reasoning',
        'reasoning_effort', 'response_format', 'seed', 'structured_outputs', 'tool_choice', 'tools', 'verbosity'],
      reasoning: { mandatory: true } },
    { id: 'inference-net/schematron-v2-turbo', context_length: 128000,
      architecture: { modality: 'text->text', input_modalities: ['text'], output_modalities: ['text'] },
      supported_parameters: ['frequency_penalty', 'logit_bias', 'max_tokens', 'min_p', 'presence_penalty',
        'repetition_penalty', 'response_format', 'seed', 'stop', 'structured_outputs', 'temperature', 'top_k', 'top_p'],
      reasoning: null },
    { id: 'qwen/qwen3-max', context_length: 262144,
      architecture: { modality: 'text->text', input_modalities: ['text'], output_modalities: ['text'] },
      supported_parameters: ['frequency_penalty', 'logprobs', 'max_tokens', 'presence_penalty', 'response_format',
        'seed', 'stop', 'structured_outputs', 'temperature', 'tool_choice', 'tools', 'top_k', 'top_logprobs', 'top_p'],
      reasoning: { mandatory: false } },
    { id: 'nvidia/switchyard', context_length: 1000000,
      architecture: { modality: 'text->text', input_modalities: ['text'], output_modalities: ['text'] },
      top_provider: { context_length: null, max_completion_tokens: null, is_moderated: false },
      supported_parameters: [], reasoning: null },
  ],
};

describe('modelCapsFromAcceptedInputs (schéma OpenRouter réel)', function() {
  it('modalité image + tools + reasoning acceptés → tout vrai', function() {
    expect(modelCapsFromAcceptedInputs(AF_OPENROUTER_MODELS.data[0]))
      .toEqual({ vision: true, tools: true, thinking: true });
  });
  it('listes reconnues sans le nom → false', function() {
    expect(modelCapsFromAcceptedInputs(AF_OPENROUTER_MODELS.data[1]))
      .toEqual({ vision: false, tools: false, thinking: false });
  });
  it('objet reasoning sans paramètre reasoning accepté → thinking false', function() {
    expect(modelCapsFromAcceptedInputs(AF_OPENROUTER_MODELS.data[2]))
      .toEqual({ vision: false, tools: true, thinking: false });
  });
  it('liste de paramètres vide : outils et raisonnement inconnus, vision lue', function() {
    expect(modelCapsFromAcceptedInputs(AF_OPENROUTER_MODELS.data[3]))
      .toEqual({ vision: false, tools: null, thinking: null });
  });
  it('include_reasoning seul suffit au raisonnement', function() {
    expect(modelCapsFromAcceptedInputs({ supported_parameters: ['max_tokens', 'include_reasoning'] }).thinking)
      .toBe(true);
  });
  it('listes aux noms étrangers ou absentes → inconnu', function() {
    expect(modelCapsFromAcceptedInputs({ architecture: { input_modalities: ['pixels'] },
      supported_parameters: ['frobnicate'] })).toEqual({ vision: null, tools: null, thinking: null });
    expect(modelCapsFromAcceptedInputs({ id: 'x' })).toEqual({ vision: null, tools: null, thinking: null });
    expect(modelCapsFromAcceptedInputs(null)).toEqual({ vision: null, tools: null, thinking: null });
  });
});

describe('modelPropsFromOpenAIModels (schéma OpenRouter réel)', function() {
  it('fenêtre context_length et capacités lues sans champ capabilities', function() {
    var p = modelPropsFromOpenAIModels(AF_OPENROUTER_MODELS);
    expect(p['openai/gpt-6.1-sol-pro']).toEqual({
      contextMax: 1050000, contextSource: 'models:context_length', contextConfigured: null, served: null,
      caps: { vision: true, tools: true, thinking: true }, efforts: null,
    });
    expect(p['qwen/qwen3-max'].caps).toEqual({ vision: false, tools: true, thinking: false });
  });
  it('un champ capabilities présent fait foi, même à côté des listes', function() {
    var p = modelPropsFromOpenAIModels({ data: [{ id: 'm', capabilities: { completion_chat: true, vision: true },
      supported_parameters: ['max_tokens', 'tools'] }] });
    expect(p.m.caps).toEqual({ vision: true, tools: false, thinking: false });
  });
});

describe('normalizeModelCaps (tri-état, forme reconnue seulement)', function() {
  it('objet Mistral : alias function_calling → tools, reasoning → thinking', function() {
    expect(normalizeModelCaps(AF_MISTRAL_MODELS.data[0].capabilities, false))
      .toEqual({ vision: true, tools: true, thinking: true });
  });
  it('objet reconnu : une clé à false, ou absente, vaut false', function() {
    expect(normalizeModelCaps({ completion_chat: true, vision: false }, false))
      .toEqual({ vision: false, tools: false, thinking: false });
  });
  it('liste Ollama autoritative : absence = false', function() {
    expect(normalizeModelCaps(['completion', 'tools', 'thinking'], false))
      .toEqual({ vision: false, tools: true, thinking: true });
  });
  it('positiveOnly (/api/tags) : absence = inconnu, présence = true', function() {
    expect(normalizeModelCaps(['completion', 'vision'], true))
      .toEqual({ vision: true, tools: null, thinking: null });
  });
  it('un modèle d\'embedding reconnu est bien sans vision', function() {
    expect(normalizeModelCaps(['embedding'], false))
      .toEqual({ vision: false, tools: false, thinking: false });
  });
  it('aucun nom connu → inconnu partout, jamais false', function() {
    expect(normalizeModelCaps({ image_input: true, tool_use: true }, false))
      .toEqual({ vision: null, tools: null, thinking: null });
    expect(normalizeModelCaps([], false))
      .toEqual({ vision: null, tools: null, thinking: null });
  });
  it('forme absente ou exotique → inconnu', function() {
    expect(normalizeModelCaps(undefined, false)).toEqual({ vision: null, tools: null, thinking: null });
    expect(normalizeModelCaps('vision', false)).toEqual({ vision: null, tools: null, thinking: null });
  });
  it('insensible à la casse', function() {
    expect(normalizeModelCaps(['Completion', 'VISION'], false).vision).toBe(true);
  });
});

describe('extractModelContextMax', function() {
  it('clé à plat du schéma Mistral', function() {
    expect(extractModelContextMax(AF_MISTRAL_MODELS.data[0])).toEqual({ value: 262144, key: 'max_context_length' });
  });
  it('vLLM nu : max_model_len', function() {
    expect(extractModelContextMax({ id: 'x', max_model_len: 32768 })).toEqual({ value: 32768, key: 'max_model_len' });
  });
  it('model_info d\'Ollama : clé préfixée par l\'architecture', function() {
    expect(extractModelContextMax(AF_OLLAMA_SHOW_GGUF.model_info)).toEqual({ value: 262144, key: 'qwen35.context_length' });
  });
  it('l\'architecture déclarée l\'emporte sur une autre clé suffixée (synthétique)', function() {
    var mi = { 'clip.vision.context_length': 1024, 'general.architecture': 'qwen35', 'qwen35.context_length': 262144 };
    expect(extractModelContextMax(mi)).toEqual({ value: 262144, key: 'qwen35.context_length' });
  });
  it('sans general.architecture : repli sur le suffixe', function() {
    expect(extractModelContextMax({ 'gemma4.context_length': 131072 })).toEqual({ value: 131072, key: 'gemma4.context_length' });
  });
  it('details safetensors sans fenêtre → null', function() {
    expect(extractModelContextMax(AF_OLLAMA_TAGS.models[1].details)).toBe(null);
  });
  it('valeurs non entières ou nulles ignorées', function() {
    expect(extractModelContextMax({ max_context_length: '262144' })).toBe(null);
    expect(extractModelContextMax({ context_length: 0 })).toBe(null);
    expect(extractModelContextMax(null)).toBe(null);
  });
});

describe('modelPropsFromOpenAIModels (schéma Mistral réel)', function() {
  it('fenêtre, source et capacités pour chaque modèle listé', function() {
    var p = modelPropsFromOpenAIModels(AF_MISTRAL_MODELS);
    expect(Object.keys(p).sort()).toEqual(['mistral-medium-3-5-0', 'mistral-small-2603']);
    expect(p['mistral-medium-3-5-0']).toEqual({
      contextMax: 262144, contextSource: 'models:max_context_length', contextConfigured: null, served: null,
      caps: { vision: true, tools: true, thinking: true }, efforts: null,
    });
  });
  it('vLLM nu : fenêtre connue, capacités inconnues', function() {
    var p = modelPropsFromOpenAIModels({ data: [{ id: 'm', object: 'model', max_model_len: 32768 }] });
    expect(p.m.contextMax).toBe(32768);
    expect(p.m.caps).toEqual({ vision: null, tools: null, thinking: null });
  });
  it('/v1/models d\'Ollama (id seul) : tout inconnu', function() {
    var p = modelPropsFromOpenAIModels({ object: 'list', data: [{ id: 'gemma4:26b-nvfp4', object: 'model', owned_by: 'library' }] });
    expect(p['gemma4:26b-nvfp4']).toEqual({ contextMax: null, contextSource: null, contextConfigured: null, served: null,
      caps: { vision: null, tools: null, thinking: null }, efforts: null });
  });
  it('réponse illisible → objet vide', function() {
    expect(modelPropsFromOpenAIModels(null)).toEqual({});
    expect(modelPropsFromOpenAIModels({ data: 'x' })).toEqual({});
  });
});

describe('modelPropsFromOllamaTags / Show (Ollama réel)', function() {
  it('/api/tags : GGUF sous-déclaré → tools/thinking inconnus, fenêtre lue dans details', function() {
    var p = modelPropsFromOllamaTags(AF_OLLAMA_TAGS)['ornith-1.5:9b'];
    expect(p.caps).toEqual({ vision: true, tools: null, thinking: null });
    expect(p.contextMax).toBe(262144);
    expect(p.contextSource).toBe('tags:context_length');
  });
  it('/api/tags : safetensors sans fenêtre, sans vision → vision inconnue et non false', function() {
    var p = modelPropsFromOllamaTags(AF_OLLAMA_TAGS)['ornith-1.5-txt:9b-nvfp4'];
    expect(p.contextMax).toBe(null);
    expect(p.caps).toEqual({ vision: null, tools: true, thinking: true });
  });
  it('/api/show GGUF : capacités complètes et fenêtre préfixée', function() {
    expect(modelPropsFromOllamaShow(AF_OLLAMA_SHOW_GGUF)).toEqual({
      contextMax: 262144, contextSource: 'show:qwen35.context_length', contextConfigured: null, served: null,
      caps: { vision: true, tools: true, thinking: true }, efforts: null,
    });
  });
  it('/api/show safetensors : parameters sans num_ctx → pas de fenêtre configurée', function() {
    var p = modelPropsFromOllamaShow(AF_OLLAMA_SHOW_SAFETENSORS);
    expect(p.contextMax).toBe(262144);
    expect(p.contextConfigured).toBe(null);
  });
  it('/api/show : num_ctx du Modelfile → contextConfigured', function() {
    var show = { capabilities: ['completion'], model_info: { 'general.architecture': 'llama', 'llama.context_length': 131072 },
      parameters: 'num_ctx                        16384\ntemperature                    0.7' };
    expect(modelPropsFromOllamaShow(show).contextConfigured).toBe(16384);
  });
  it('/api/show illisible → record inconnu, jamais une exception', function() {
    expect(modelPropsFromOllamaShow(null)).toEqual({ contextMax: null, contextSource: null, contextConfigured: null, served: null,
      caps: { vision: null, tools: null, thinking: null }, efforts: null });
  });
});

// Niveaux de raisonnement déclarés, formes relevées le 2026-10-07 : objet
// `reasoning` de `/models` chez OpenRouter (niveaux rangés par intensité
// DÉCROISSANTE), `thinking` de `/api/show` chez Ollama (chaînes, booléens, ou
// les deux mêlés).
describe('niveaux de raisonnement déclarés', function() {
  it('OpenRouter : supported_efforts et default_effort', function() {
    var p = modelPropsFromOpenAIModels({ data: [{ id: 'm', supported_parameters: ['reasoning', 'tools'],
      reasoning: { mandatory: false, default_enabled: true,
        supported_efforts: ['max', 'xhigh', 'high', 'medium', 'low', 'none'], default_effort: 'medium' } }] });
    expect(p.m.efforts).toEqual({ levels: ['max', 'xhigh', 'high', 'medium', 'low', 'none'], default: 'medium' });
  });
  it('OpenRouter : objet reasoning sans supported_efforts → inconnu', function() {
    var p = modelPropsFromOpenAIModels(AF_OPENROUTER_MODELS);
    expect(p['qwen/qwen3-max'].efforts).toBe(null);
    expect(p['nvidia/switchyard'].efforts).toBe(null);
  });
  it('Ollama : niveaux en chaînes', function() {
    var p = modelPropsFromOllamaShow({ capabilities: ['completion', 'tools', 'thinking'],
      thinking: { values: ['low', 'medium', 'high'], default: 'medium' } });
    expect(p.efforts).toEqual({ levels: ['low', 'medium', 'high'], default: 'medium' });
  });
  it('Ollama : booléens — false vaut none, défaut booléen jamais annoncé', function() {
    var p = modelPropsFromOllamaShow({ capabilities: ['completion', 'thinking'],
      thinking: { values: [false, true], default: true } });
    expect(p.efforts).toEqual({ levels: ['none', true], default: null });
  });
  it('Ollama : forme mêlée', function() {
    var p = modelPropsFromOllamaShow({ capabilities: ['thinking'],
      thinking: { values: [false, 'low', 'medium', 'xhigh'], default: 'medium' } });
    expect(p.efforts).toEqual({ levels: ['none', 'low', 'medium', 'xhigh'], default: 'medium' });
  });
  it('Ollama : thinking null ou illisible → inconnu', function() {
    expect(modelPropsFromOllamaShow({ capabilities: ['thinking'], thinking: null }).efforts).toBe(null);
    expect(modelPropsFromOllamaShow({ thinking: { values: [] } }).efforts).toBe(null);
    expect(modelPropsFromOllamaShow({ thinking: { values: [1, null, ''] } }).efforts).toBe(null);
  });
  it('défaut hors des niveaux déclarés → non retenu', function() {
    expect(normalizeReasoningEfforts(['low', 'high'], 'medium')).toEqual({ levels: ['low', 'high'], default: null });
  });
  it('choix rangés par intensité croissante, hors-échelle à la fin', function() {
    expect(reasoningEffortChoices({ levels: ['max', 'high', 'turbo', 'low', 'none'] }).map(function(c) { return c.value; }))
      .toEqual(['none', 'low', 'high', 'max', 'turbo']);
  });
  it('true d\'un modèle booléen → « activé », qui envoie high', function() {
    expect(reasoningEffortChoices({ levels: ['none', true] }))
      .toEqual([{ value: 'none', label: 'none' }, { value: 'high', label: 'activé' }]);
  });
  it('true à côté d\'un high déclaré : le niveau nommé gagne', function() {
    expect(reasoningEffortChoices({ levels: [true, 'high'] })).toEqual([{ value: 'high', label: 'high' }]);
  });
  it('rien de déclaré → pas de choix, tout niveau peut partir', function() {
    expect(reasoningEffortChoices(null)).toBe(null);
    expect(reasoningEffortDeclaredOk(null, 'low')).toBe(true);
  });
  it('déclaré : seul un niveau listé peut partir', function() {
    var e = { levels: ['low', 'medium', 'high'], default: 'medium' };
    expect(reasoningEffortDeclaredOk(e, 'high')).toBe(true);
    expect(reasoningEffortDeclaredOk(e, 'none')).toBe(false);
    expect(reasoningEffortDeclaredOk({ levels: ['none', true] }, 'high')).toBe(true);
    expect(reasoningEffortDeclaredOk({ levels: ['none', true] }, 'low')).toBe(false);
  });
  it('fusion : une liste connue remplace, un inconnu n\'efface rien', function() {
    var base = modelPropsRecord(null, null, null, null, null, { levels: ['low'], default: null });
    expect(mergeModelProps(base, modelPropsRecord()).efforts).toEqual({ levels: ['low'], default: null });
    var over = modelPropsRecord(null, null, null, null, null, { levels: ['high'], default: 'high' });
    expect(mergeModelProps(base, over).efforts).toEqual({ levels: ['high'], default: 'high' });
  });
});

describe('chemin natif Ollama : racine et appariement des noms (AF-1)', function() {
  it('racine dérivée en retirant /v1, slash final toléré', function() {
    expect(ollamaNativeRoot('https://trinity.home.djeyl.net:11435/v1')).toBe('https://trinity.home.djeyl.net:11435');
    expect(ollamaNativeRoot('http://h:11434/v1/')).toBe('http://h:11434');
  });
  it('URL sans /v1 final → pas de racine devinée', function() {
    expect(ollamaNativeRoot('https://h/api')).toBe(null);
    expect(ollamaNativeRoot('https://h/v1beta')).toBe(null);
    expect(ollamaNativeRoot('')).toBe(null);
  });
  it('forme complète : :latest ajouté seulement sans étiquette, cherchée après le dernier /', function() {
    expect(ollamaFullModelName('llama3')).toBe('llama3:latest');
    expect(ollamaFullModelName('ornith-1.5:9b')).toBe('ornith-1.5:9b');
    expect(ollamaFullModelName('hf.co/org/repo:Q4_K_M')).toBe('hf.co/org/repo:Q4_K_M');
    expect(ollamaFullModelName('registry:5000/org/model')).toBe('registry:5000/org/model:latest');
    expect(ollamaFullModelName('')).toBe('');
  });
  it('réponse /api/tags reconnue, liste vide comprise ; le reste ne l\'est pas', function() {
    expect(isOllamaTagsResponse(AF_OLLAMA_TAGS)).toBe(true);
    expect(isOllamaTagsResponse({ models: [] })).toBe(true);
    expect(isOllamaTagsResponse({ data: [] })).toBe(false);
    expect(isOllamaTagsResponse({ error: { message: '404' } })).toBe(false);
    expect(isOllamaTagsResponse(null)).toBe(false);
  });
  it('noms natifs rattachés aux ids listés sur la forme complète, dans les deux sens', function() {
    var out = alignOllamaNames(['llama3:latest', 'qwen:7b', 'mistral'],
      { 'llama3': 1, 'qwen:7b': 2, 'mistral:latest': 3, 'absent:1b': 4 });
    expect(out).toEqual({ 'llama3:latest': 1, 'qwen:7b': 2, 'mistral': 3 });
  });
  it('/api/ps aligné → records servis datés, rien d\'autre de connu', function() {
    var served = alignOllamaNames(['ornith-1.5-txt:9b'], servedContextsFromOllamaPs(AF_OLLAMA_PS));
    var r = servedRecords(served, 1000)['ornith-1.5-txt:9b'];
    expect(r.served).toEqual({ value: 32768, at: 1000 });
    expect(r.contextMax).toBe(null);
    expect(r.caps).toEqual({ vision: null, tools: null, thinking: null });
  });
});

describe('servedContextsFromOllamaPs', function() {
  it('fenêtre servie par modèle chargé', function() {
    expect(servedContextsFromOllamaPs(AF_OLLAMA_PS)).toEqual({ 'ornith-1.5-txt:9b': 32768 });
  });
  it('aucun modèle chaud → objet vide', function() {
    expect(servedContextsFromOllamaPs({ models: [] })).toEqual({});
    expect(servedContextsFromOllamaPs(null)).toEqual({});
  });
});

describe('mergeModelProps', function() {
  it('/api/show complète /api/tags : l\'inconnu est comblé, le connu confirmé', function() {
    var tags = modelPropsFromOllamaTags(AF_OLLAMA_TAGS)['ornith-1.5:9b'];
    var show = modelPropsFromOllamaShow(AF_OLLAMA_SHOW_GGUF);
    var m = mergeModelProps(tags, show);
    expect(m.caps).toEqual({ vision: true, tools: true, thinking: true });
    expect(m.contextSource).toBe('show:qwen35.context_length');
  });
  it('une inconnue de la surcouche n\'efface jamais un connu', function() {
    var base = modelPropsRecord(262144, 'show:qwen35.context_length', { vision: false, tools: true, thinking: true }, 8192);
    var m = mergeModelProps(base, modelPropsRecord());
    expect(m).toEqual(base);
  });
  it('un false déclaré par la surcouche remplace un true de la base', function() {
    var base = modelPropsRecord(null, null, { vision: true, tools: null, thinking: null });
    var over = modelPropsRecord(null, null, { vision: false, tools: true, thinking: false });
    expect(mergeModelProps(base, over).caps).toEqual({ vision: false, tools: true, thinking: false });
  });
});

describe('modelListFromResponse (ids ET props du même appel)', function() {
  it('schéma Mistral : ids triés, props par id', function() {
    var r = modelListFromResponse(AF_MISTRAL_MODELS);
    expect(r.ids).toEqual(['mistral-medium-3-5-0', 'mistral-small-2603']);
    expect(r.props['mistral-small-2603'].caps.vision).toBe(true);
  });
  it('liste de chaînes nues : ids lus comme avant, aucune prop', function() {
    var r = modelListFromResponse({ models: ['b', 'a'] });
    expect(r.ids).toEqual(['a', 'b']);
    expect(r.props).toEqual({});
  });
  it('réponse vide ou illisible : rien, sans exception', function() {
    expect(modelListFromResponse({})).toEqual({ ids: [], props: {} });
    expect(modelListFromResponse(null)).toEqual({ ids: [], props: {} });
  });
});

describe('reasoningEffortBlocked (rejet de session OU déclaré sans raisonnement)', function() {
  it('bloqué pour un modèle du serveur actif déclaré sans raisonnement, pas pour les autres', function() {
    localStorage.removeItem('miaou-model-props');
    saveApiServersRaw([{ id: 'srvR', name: 'r', url: 'https://r/v1', key: '' }]);
    setActiveApiServerId('srvR');
    recordListedModelProps(getApiServer('srvR'), ['noThink', 'think'], {
      noThink: modelPropsRecord(null, null, { vision: null, tools: null, thinking: false }),
      think: modelPropsRecord(null, null, { vision: null, tools: null, thinking: true }),
    });
    expect(reasoningEffortBlocked('https://r/v1', 'noThink')).toBe(true);
    expect(reasoningEffortBlocked('https://r/v1', 'think')).toBe(false);
    expect(reasoningEffortBlocked('https://r/v1', 'inconnu')).toBe(false);
    // Une URL qui n'est pas celle du serveur actif n'emprunte pas sa déclaration.
    expect(reasoningEffortBlocked('https://autre/v1', 'noThink')).toBe(false);
  });
});


describe('runConversation — Stop pendant un tour d\'outils (relecture A6)', function() {
  it('les appels suivants du tour ne partent pas, chacun garde un résultat', function() {
    var savedStream = streamCompletion, savedCall = callTool;
    var gen = { stopRequested: false };
    var called = [];
    var turns = 0;
    streamCompletion = function() {
      turns++;
      if (turns === 1) {
        return Promise.resolve({ content: '', finishReason: 'tool_calls', usage: null, reasoning: '',
          toolCalls: [{ id: 'c1', type: 'function', function: { name: 'miaou__a', arguments: '{}' } },
                      { id: 'c2', type: 'function', function: { name: 'local__write', arguments: '{}' } }] });
      }
      return Promise.resolve({ content: 'jamais', toolCalls: [], finishReason: 'stop', usage: null, reasoning: '' });
    };
    callTool = function(name) {
      called.push(name);
      gen.stopRequested = true;   // Stop cliqué pendant le premier appel
      return Promise.resolve('ok');
    };
    try {
      var msgs = [{ role: 'user', content: 'go' }];
      var finals = [];
      runAsync(runConversation(msgs, { gen: gen, onFinal: function(c, r, reason) { finals.push(reason); } }));
      expect(called).toEqual(['miaou__a']);
      expect(msgs.map(function(m) { return m.role; }).join(',')).toBe('user,assistant,tool,tool');
      expect(msgs[3].content).toBe(TOOL_NOT_RUN_AFTER_STOP);
      expect(finals).toEqual(['aborted']);
      expect(turns).toBe(1);
    } finally {
      streamCompletion = savedStream; callTool = savedCall;
    }
  });
});

describe('runConversation — question à l\'utilisateur dans le tour (AZ-0)', function() {
  function tc(id, name) {
    return { id: id, type: 'function', function: { name: name, arguments: '{"question":"Q ?"}' } };
  }
  function run(toolCalls, hooks) {
    var savedStream = streamCompletion, savedCall = callTool;
    var called = [];
    var turns = 0;
    streamCompletion = function() {
      turns++;
      if (turns === 1) return Promise.resolve({ content: '', finishReason: 'tool_calls', usage: null, reasoning: '', toolCalls: toolCalls });
      return Promise.resolve({ content: 'fini', toolCalls: [], finishReason: 'stop', usage: null, reasoning: '' });
    };
    callTool = function(name) {
      called.push(name);
      if (hooks && hooks.events) hooks.events.push('call:' + name);
      return Promise.resolve({ content: [{ type: 'text', text: 'ok-' + name }], isError: false,
        ackFields: name === 'miaou__ask_confirmation' ? { answer: 'yes' } : undefined });
    };
    try {
      var msgs = [{ role: 'user', content: 'go' }];
      runAsync(runConversation(msgs, hooks || {}));
      return { msgs: msgs, called: called };
    } finally {
      streamCompletion = savedStream; callTool = savedCall;
    }
  }
  function toolMsg(msgs, id) {
    return msgs.find(function(m) { return m.role === 'tool' && m.tool_call_id === id; });
  }

  it('vidage précoce, pose, puis enrichissement après l\'attente, dans cet ordre', function() {
    var events = [];
    var posed = [];
    var enriched = [];
    run([tc('q1', 'miaou__ask_confirmation')], {
      events: events,
      onEarlyAcks: function() { events.push('early'); },
      onQuestionPosed: function(p) { events.push('posed'); posed.push(p); },
      onEnrichLastAck: function(p) { events.push('enrich'); enriched.push(p); },
    });
    expect(events).toEqual(['call:miaou__ask_confirmation', 'early', 'posed', 'enrich']);
    expect(typeof posed[0].group).toBe('string');
    expect(typeof posed[0].ts).toBe('number');
    expect(posed[0].result).toBe(questionPendingResult());
    expect(posed[0].answer).toBe('reloaded');
    expect(enriched[0].early).toBe(true);
    expect(enriched[0].answer).toBe('yes');
    expect(enriched[0].group).toBe(posed[0].group);
  });
  it('même tour : [question, memory__create] — le second ne part pas, il garde un résultat', function() {
    var r = run([tc('q1', 'miaou__ask_confirmation'), tc('m1', 'miaou__memory__create')]);
    expect(r.called).toEqual(['miaou__ask_confirmation']);
    expect(toolMsg(r.msgs, 'm1').content).toBe(TOOL_NOT_RUN_AFTER_QUESTION);
    expect(unservedToolCallIds(r.msgs).length).toBe(0);
  });
  it('même tour : [memory__create, question] — les deux partent', function() {
    var r = run([tc('m1', 'miaou__memory__create'), tc('q1', 'miaou__ask_confirmation')]);
    expect(r.called).toEqual(['miaou__memory__create', 'miaou__ask_confirmation']);
    expect(unservedToolCallIds(r.msgs).length).toBe(0);
  });
  it('même tour : deux questions — la seconde ne part pas', function() {
    var r = run([tc('q1', 'miaou__ask_confirmation'), tc('q2', 'miaou__ask_confirmation')]);
    expect(r.called).toEqual(['miaou__ask_confirmation']);
    expect(toolMsg(r.msgs, 'q2').content).toBe(TOOL_NOT_RUN_AFTER_QUESTION);
    expect(unservedToolCallIds(r.msgs).length).toBe(0);
  });
  it('témoin : un outil interne ordinaire n\'est ni vidé en avance ni « posé »', function() {
    var events = [];
    run([tc('m1', 'miaou__memory__create')], {
      events: events,
      onEarlyAcks: function() { events.push('early'); },
      onQuestionPosed: function() { events.push('posed'); },
      onEnrichLastAck: function(p) { events.push('enrich:' + p.early); },
    });
    expect(events).toEqual(['call:miaou__memory__create', 'enrich:false']);
  });
});

// ── Température refusée par un modèle ───────────────────────────────────────
var TEMP_REFUSAL = JSON.stringify({ object: 'error', code: 400,
  message: 'temperature is controlled by reasoning_effort for this model; omit it or use 1.0.' });

describe('temperatureBlamedByRefusal (le refus vise-t-il la température ?)', function() {
  it('message de Mistral, brut ou emballé par une passerelle', function() {
    expect(temperatureBlamedByRefusal(TEMP_REFUSAL)).toBe(true);
    expect(temperatureBlamedByRefusal(JSON.stringify({ error: { message: '400: ' + TEMP_REFUSAL } }))).toBe(true);
  });
  it('nom de paramètre cité ou localisé', function() {
    expect(temperatureBlamedByRefusal("Unsupported parameter: 'temperature' is not supported")).toBe(true);
    expect(temperatureBlamedByRefusal('{"detail":[{"loc":["body","temperature"],"msg":"too low"}]}')).toBe(true);
  });
  it('écho de la requête → non, guillemets échappés et repr Python compris', function() {
    var echo = JSON.stringify({ model: 'm', temperature: 0.7 });
    expect(temperatureBlamedByRefusal('bad request: ' + echo)).toBe(false);
    expect(temperatureBlamedByRefusal(JSON.stringify({ message: echo }))).toBe(false);
    expect(temperatureBlamedByRefusal("input: {'temperature': 0.7}")).toBe(false);
  });
  it('autre cause, autre mot, corps absent → non', function() {
    expect(temperatureBlamedByRefusal('max_tokens is too high')).toBe(false);
    expect(temperatureBlamedByRefusal('default_model_temperature')).toBe(false);
    expect(temperatureBlamedByRefusal(null)).toBe(false);
  });
});

describe('température refusée : rejeu sans elle, pour ce modèle seul', function() {
  // `respond(body)` rend null (servi) ou le texte d'un 400.
  function withBackend(url, respond, fn) {
    var g = globalThis;
    var names = ['fetch', 'activeApiConfig', 'activeApiServer', 'loadSettings', 'AbortController',
      'TextDecoder', 'setTimeout', 'clearTimeout', 'noteModelUsage', 'noteModelCalled', 'noteBackendProbe'];
    var saved = {};
    names.forEach(function(n) { saved[n] = g[n]; });
    var sent = [];
    g.loadSettings = function() { return {}; };
    g.activeApiConfig = function() { return { url: url, key: 'k', model: 'm' }; };
    g.activeApiServer = function() { return null; };
    g.AbortController = function() { this.signal = { aborted: false }; this.abort = function() {}; };
    g.TextDecoder = function() { this.decode = function(v) { return v; }; };
    g.setTimeout = function() { return 1; };
    g.clearTimeout = function() {};
    g.noteModelUsage = g.noteModelCalled = g.noteBackendProbe = function() {};
    g.fetch = function(u, init) {
      var body = JSON.parse(init.body);
      sent.push(body);
      var refusal = respond(body);
      if (refusal) {
        return Promise.resolve({ ok: false, status: 400, body: {}, text: function() { return Promise.resolve(refusal); } });
      }
      var chunks = ['data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n'];
      return Promise.resolve({ ok: true, status: 200,
        json: function() { return Promise.resolve({ choices: [{ message: { content: 'ok' } }] }); },
        body: { getReader: function() { return { read: function() {
          return Promise.resolve(chunks.length ? { value: chunks.shift(), done: false } : { done: true });
        } }; } } });
    };
    try { fn(sent); } finally { names.forEach(function(n) { g[n] = saved[n]; }); }
  }
  function picky(body) { return body.model === 'm' && 'temperature' in body ? TEMP_REFUSAL : null; }
  var msgs = [{ role: 'user', content: 'x' }];
  var imgs = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:,' } }] }];

  it('appel silencieux : rejoué sans température, no-think gardé, appris pour la suite', function() {
    withBackend('http://t1/v1', picky, function(sent) {
      expect(runAsync(silentCompletion(msgs, { temperature: 0.2 }))).toBe('ok');
      expect(sent.length).toBe(2);
      expect(sent[0].temperature).toBe(0.2);
      expect('temperature' in sent[1]).toBe(false);
      expect(sent[1].reasoning_effort).toBe('none');
      runAsync(silentCompletion(msgs, { temperature: 0.2 }));
      expect(sent.length).toBe(3);
      expect('temperature' in sent[2]).toBe(false);
    });
  });
  it('un autre modèle du même endpoint garde température ET no-think', function() {
    withBackend('http://t2/v1', picky, function(sent) {
      runAsync(silentCompletion(msgs, { temperature: 0.2 }));
      sent.length = 0;
      runAsync(silentCompletion(msgs, { temperature: 0.2, model: 'autre' }));
      expect(sent.length).toBe(1);
      expect(sent[0].temperature).toBe(0.2);
      expect(sent[0].reasoning_effort).toBe('none');
    });
  });
  it('chat : rejoué sans température, le niveau choisi n\'est pas accusé', function() {
    withBackend('http://t3/v1', picky, function(sent) {
      expect(runAsync(streamCompletion(msgs, { reasoningEffort: 'high' })).content).toBe('ok');
      expect(sent.length).toBe(2);
      expect(sent[0].temperature).toBe(0.7);
      expect('temperature' in sent[1]).toBe(false);
      expect(sent[1].reasoning_effort).toBe('high');
      expect(refusedReasoningEfforts('http://t3/v1', 'm')).toEqual([]);
    });
  });
  it('images : la vision n\'est pas accusée, dans les deux chemins', function() {
    withBackend('http://t4/v1', picky, function() {
      runAsync(silentCompletion(imgs, {}));
      expect(isVisionRejected('http://t4/v1', 'm')).toBe(false);
    });
    withBackend('http://t5/v1', picky, function() {
      runAsync(streamCompletion(imgs, {}));
      expect(isVisionRejected('http://t5/v1', 'm')).toBe(false);
    });
  });
  it('température PUIS niveau refusés : les deux s\'apprennent', function() {
    withBackend('http://t6/v1', function(b) {
      return picky(b) || (b.reasoning_effort === 'none' ? RE_NONE_REFUSAL : null);
    }, function(sent) {
      expect(runAsync(silentCompletion(msgs, {}))).toBe('ok');
      expect(sent[sent.length - 1].reasoning_effort).toBe('low');
      expect('temperature' in sent[sent.length - 1]).toBe(false);
    });
  });
  it('refusé aussi sans température → hypothèse oubliée, erreur d\'origine rendue', function() {
    var always = function() { return 'context too long: tool get_weather returns the temperature'; };
    withBackend('http://t7/v1', always, function() {
      expect(runAsyncReject(streamCompletion(msgs, {})).message).toBe('HTTP 400' + formatErrorDetail(always()));
      expect(isTemperatureRefused('http://t7/v1', 'm')).toBe(false);
      expect(runAsyncReject(silentCompletion(msgs, {})).status).toBe(400);
      expect(isTemperatureRefused('http://t7/v1', 'm')).toBe(false);
    });
  });
  it('refus sans rapport : température gardée', function() {
    withBackend('http://t8/v1', function(b) { return b.reasoning_effort ? 'Unrecognized argument' : null; }, function(sent) {
      runAsync(silentCompletion(msgs, { temperature: 0.2 }));
      expect(sent.length).toBe(2);
      expect(sent[1].temperature).toBe(0.2);
    });
  });
});
