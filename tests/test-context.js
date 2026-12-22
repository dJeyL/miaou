// tests/test-context.js — brief B (context inspector)

describe('estimateTokens', function() {
  it('arrondit au supérieur', function() {
    expect(estimateTokens('abcde')).toBe(2);   // 5/4 = 1.25 → 2
    expect(estimateTokens('abcd')).toBe(1);    // 4/4 = 1
  });
  it('chaîne vide ou null/undefined → 0', function() {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens(null)).toBe(0);
    expect(estimateTokens(undefined)).toBe(0);
  });
  it('compte les caractères unicode comme des chars JS (pas de normalisation)', function() {
    expect(estimateTokens('café')).toBe(1);   // 4 chars → 1
  });
});

describe('buildContextManifest', function() {
  function baseSysParts() {
    return { root: 'ROOT', intent: '', skills: '', user: 'USER PROMPT' };
  }
  function baseDynParts() {
    return { contextDateModel: 'Date: x', memories: '', summaries: '', skillsContext: '' };
  }

  it('les segments somment au total (chars et tokens)', function() {
    var thread = [
      { role: 'user', content: 'hello world' },
      { role: 'assistant', content: 'hi there!' },
    ];
    var m = buildContextManifest(baseSysParts(), baseDynParts(), thread, '', null);
    var sumChars = m.entries.reduce(function(a, e) { return a + e.chars; }, 0);
    var sumTokens = m.entries.reduce(function(a, e) { return a + e.tokens; }, 0);
    expect(sumChars).toBe(m.totalChars);
    expect(sumTokens).toBe(m.totalTokens);
  });

  it('compte nom et arguments des tool_calls d\'un assistant dans l\'historique', function() {
    var args = JSON.stringify({ path: 'note.md', content: '# Titre\n\nUn "document" écrit par le modèle.' });
    var thread = [
      { role: 'user', content: 'écris la note' },
      { role: 'assistant', content: null, tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'space__write', arguments: args } },
      ] },
      { role: 'tool', tool_call_id: 'c1', content: 'ok' },
    ];
    var m = buildContextManifest(baseSysParts(), baseDynParts(), thread, '', null);
    var hist = m.entries.filter(function(e) { return e.source === 'thread_history'; })[0];
    expect(hist.chars).toBe('space__write'.length + args.length + 'ok'.length);
    var last = m.entries.filter(function(e) { return e.source === 'thread_last_user'; })[0];
    expect(last.chars).toBe('écris la note'.length);
  });

  it('omet les sous-blocs vides (pas d\'entrée à 0 chars)', function() {
    var m = buildContextManifest(baseSysParts(), baseDynParts(), [], '', null);
    var sources = m.entries.map(function(e) { return e.source; });
    expect(sources.indexOf('intent_doctrine')).toBe(-1);
    expect(sources.indexOf('memories')).toBe(-1);
    expect(sources.indexOf('space')).toBe(-1);
  });

  it('complément d\'identité : même entrée, libellé et forme reportés', function() {
    var sp = baseSysParts();
    sp.identity = composeIdentity('BLURB', 'COMPLEMENT');
    sp.identityForm = 'addendum';
    var m = buildContextManifest(sp, baseDynParts(), [], '', null);
    var matches = m.entries.filter(function(e) { return e.source === 'identity_blurb'; });
    expect(matches.length).toBe(1);
    expect(matches[0].chars).toBe('BLURB\n\nCOMPLEMENT'.length);
    expect(matches[0].label).toBe('Identité MIAOU (+ complément)');
    expect(m.identityForm).toBe('addendum');
    sp.identity = 'BLURB';
    sp.identityForm = '';
    var plain = buildContextManifest(sp, baseDynParts(), [], '', null);
    expect(plain.entries.filter(function(e) { return e.source === 'identity_blurb'; })[0].label).toBe('Identité MIAOU');
  });

  it('composeIdentity / normalizeIdentityAddendum', function() {
    expect(composeIdentity('B', '')).toBe('B');
    expect(composeIdentity('B', 'X')).toBe('B\n\nX');
    expect(normalizeIdentityAddendum(undefined)).toBe('');
    expect(normalizeIdentityAddendum(null)).toBe('');
    expect(normalizeIdentityAddendum(42)).toBe('');
    expect(normalizeIdentityAddendum('   ')).toBe('');
    expect(normalizeIdentityAddendum('  texte \n')).toBe('texte');
    expect(normalizeIdentityAddendum(['l1', 'l2'])).toBe('l1\nl2');
    expect(normalizeIdentityAddendum(['l1', 3])).toBe('');
    expect(BUILD_IDENTITY_ADDENDUM).toBe('');
  });

  it('sp.identity non vide → entrée identity_blurb, comptée une seule fois (lot I, piège B)', function() {
    var sp = baseSysParts();
    sp.identity = 'IDENTITE MIAOU';
    var m = buildContextManifest(sp, baseDynParts(), [], '', null);
    var matches = m.entries.filter(function(e) { return e.source === 'identity_blurb'; });
    expect(matches.length).toBe(1);
    expect(matches[0].chars).toBe(sp.identity.length);
  });

  // La bibliothèque n'a plus d'entrée à elle : ses deux formes (cardinal et
  // liste complète) vivent dans le bloc Espace du message système, donc elles
  // sont mesurées AVEC lui. Le libellé de l'entrée dit laquelle, et `sp.space`
  // porte déjà les caractères — une entrée séparée les compterait deux fois.
  it('la bibliothèque est comptée dans l\'entrée space, sans entrée à part', function() {
    var sp = baseSysParts();
    sp.space = 'Espace X.\n\nfile-abc — doc.txt (text/plain, 1.0 KB)';
    sp.libraryForm = 'manifest';
    var m = buildContextManifest(sp, baseDynParts(), [], '', null);
    expect(m.entries.filter(function(e) { return e.source === 'space_library'; }).length).toBe(0);
    var entry = m.entries.filter(function(e) { return e.source === 'space'; })[0];
    expect(entry).toBeTruthy();
    expect(entry.chars).toBe(sp.space.length);
  });

  // Le libellé reste COURT et stable quelle que soit la forme portée : la
  // colonne est étroite, et énumérer le contenu du bloc y ferait un libellé à
  // rallonge qui passe à deux lignes selon l'état. C'est la tooltip qui varie.
  it('le libellé de l\'entrée space ne varie pas avec la forme de bibliothèque', function() {
    var mk = function(form) {
      var sp = baseSysParts();
      sp.space = 'Espace X.';
      sp.libraryForm = form;
      var m = buildContextManifest(sp, baseDynParts(), [], '', null);
      return m.entries.filter(function(e) { return e.source === 'space'; })[0].label;
    };
    expect(mk('manifest')).toBe(mk('note'));
    expect(mk('')).toBe(mk('note'));
    expect(mk('note')).toBe('Espace actif');
  });

  // Le manifeste est une photo : le rendu lit la forme QU'IL A MESURÉE, pas le
  // réglage courant. Sans ce report, la tooltip décrirait un bloc absent des
  // chiffres affichés dès qu'on bascule le réglage sans réenvoyer.
  it('la forme de bibliothèque est reportée sur le manifeste rendu', function() {
    var sp = baseSysParts();
    sp.space = 'Espace X.';
    sp.libraryForm = 'note';
    expect(buildContextManifest(sp, baseDynParts(), [], '', null).libraryForm).toBe('note');
  });

  // Les skills MCP approuvées ne sont nommées par le libellé que si le bloc en
  // porte : sans serveur de skills, « MCP approuvées » annonçait un contenu
  // absent.
  it('le libellé du contexte skills ne nomme les skills MCP que si le bloc en porte', function() {
    var label = function(form) {
      var sp = baseSysParts();
      sp.skillsContext = '<miaou_skills_context>x</miaou_skills_context>';
      sp.skillsContextForm = form;
      var m = buildContextManifest(sp, baseDynParts(), [], '', null);
      return m.entries.filter(function(e) { return e.source === 'skills_context'; })[0].label;
    };
    expect(label('local').indexOf('MCP')).toBe(-1);
    expect(label('local')).toContain('autotrigger');
    expect(label('mcp')).toContain('MCP approuvées');
    expect(label('mcp').indexOf('autotrigger')).toBe(-1);
    expect(label('both')).toContain('autotrigger');
    expect(label('both')).toContain('MCP approuvées');
    expect(label('').indexOf('MCP')).toBe(-1);
  });

  it('la forme du contexte skills est reportée sur le manifeste rendu', function() {
    var sp = baseSysParts();
    sp.skillsContext = '<miaou_skills_context>x</miaou_skills_context>';
    sp.skillsContextForm = 'both';
    expect(buildContextManifest(sp, baseDynParts(), [], '', null).skillsContextForm).toBe('both');
  });

  it('les définitions d\'outils sont mesurées depuis leur JSON, pas depuis les messages', function() {
    var toolDefsJson = JSON.stringify([{ type: 'function', function: { name: 'x' } }]);
    var m = buildContextManifest(baseSysParts(), baseDynParts(), [], toolDefsJson, null);
    var entry = m.entries.filter(function(e) { return e.source === 'tool_definitions'; })[0];
    expect(entry.chars).toBe(toolDefsJson.length);
  });

  // Le fil est scindé au dernier message user AUTHENTIQUE : c'est là que
  // dispatchSend colle le préfixe éphémère, donc là que le payload cesse d'être
  // servissable par un cache de préfixe. Les deux entrées somment au fil entier.
  it('le fil est scindé au dernier message user, et les deux moitiés somment au tout', function() {
    var thread = [
      { role: 'user', content: 'aaaa' },
      { role: 'assistant', content: 'cccc' },
      { role: 'user', content: 'bbbbbbbb' },
    ];
    var m = buildContextManifest(baseSysParts(), baseDynParts(), thread, '', null);
    var hist = m.entries.filter(function(e) { return e.source === 'thread_history'; })[0];
    var last = m.entries.filter(function(e) { return e.source === 'thread_last_user'; })[0];
    expect(hist.chars).toBe(8);    // 'aaaa' + 'cccc'
    expect(last.chars).toBe(8);    // dernier user seul
  });

  // Un user SYNTHÉTIQUE (recall d'image, expandThread) n'est pas un tour : le
  // préfixe éphémère ne s'y colle pas, donc la coupe ne s'y fait pas non plus.
  // Si les deux prédicats divergeaient, la barre décrirait un découpage que le
  // payload ne suit pas.
  it('un message user synthétique ne tient pas lieu de dernier message', function() {
    var thread = [
      { role: 'user', content: 'authentique' },
      { role: 'user', content: 'synthetique', _synthetic: true },
    ];
    var m = buildContextManifest(baseSysParts(), baseDynParts(), thread, '', null);
    var last = m.entries.filter(function(e) { return e.source === 'thread_last_user'; })[0];
    expect(last.chars).toBe('authentique'.length);
  });

  // Mi-échange (boucle d'outils), le fil se termine par des tool-acks : ce qui
  // SUIT le dernier user est compté avec l'historique. L'entrée mesure un
  // volume de fil, pas un segment contigu du payload.
  it('ce qui suit le dernier message user est compté avec l\'historique', function() {
    var thread = [
      { role: 'user', content: 'question' },
      { role: 'tool', content: 'resultat-outil' },
    ];
    var m = buildContextManifest(baseSysParts(), baseDynParts(), thread, '', null);
    var hist = m.entries.filter(function(e) { return e.source === 'thread_history'; })[0];
    var last = m.entries.filter(function(e) { return e.source === 'thread_last_user'; })[0];
    expect(hist.chars).toBe('resultat-outil'.length);
    expect(last.chars).toBe('question'.length);
  });

  // Aucun user authentique (fil purement assistant/outil) : pas d'entrée
  // thread_last_user creuse, tout va dans l'historique.
  it('fil sans message user authentique → pas d\'entrée thread_last_user', function() {
    var thread = [{ role: 'assistant', content: 'seul' }];
    var m = buildContextManifest(baseSysParts(), baseDynParts(), thread, '', null);
    var sources = m.entries.map(function(e) { return e.source; });
    expect(sources.indexOf('thread_last_user')).toBe(-1);
    expect(sources.indexOf('thread_history') >= 0).toBe(true);
  });

  // L'ORDRE des entrées est l'ordre réel du payload, donc la cachabilité
  // décroissante (campagne cache, axe 2) : c'est ce qui donne son sens à la
  // barre empilée et à la barre de cache dessinée sur la même échelle. Une
  // entrée réordonnée pour des raisons de présentation casserait la lecture
  // sans qu'aucun autre test ne bronche. Formulé en positions RELATIVES, pas en
  // liste recopiée : une part ajoutée plus tard ne doit pas rendre ce test faux.
  it('les entrées sortent dans l\'ordre du payload (cachabilité décroissante)', function() {
    var sp = baseSysParts();
    sp.identity = 'ID';
    sp.space = 'ESPACE';
    var dp = { contextDateModel: 'D', summaries: 'S' };
    var thread = [
      { role: 'user', content: 'ancien' },
      { role: 'assistant', content: 'reponse' },
      { role: 'user', content: [{ type: 'text', text: 'nouveau' },
                                { type: 'image_url', image_url: { url: 'data:x' } }] },
    ];
    var m = buildContextManifest(sp, dp, thread, '{"tools":[]}', null);
    var sources = m.entries.map(function(e) { return e.source; });
    var at = function(src) { return sources.indexOf(src); };
    // Les définitions d'outils sont EN TÊTE, avant le message système : mesuré
    // (Ollama 0.34, cf. l'en-tête de buildContextManifest), et non déduit de
    // l'ordre des clés du corps JSON — qui dit l'inverse et ne prouve rien sur
    // l'assemblage côté serveur.
    expect(at('tool_definitions') < at('identity_blurb')).toBe(true);
    expect(at('identity_blurb') < at('thread_history')).toBe(true);
    expect(at('thread_history') < at('context_date_model')).toBe(true);
    expect(at('context_date_model') < at('summaries')).toBe(true);
    // `space` ferme le message système, après `user_prompt` : la description
    // d'Espace complète le prompt général, et un geste sur l'Espace n'invalide
    // ainsi rien de ce qui le précède.
    expect(at('user_prompt') < at('space')).toBe(true);
    expect(at('space') < at('thread_history')).toBe(true);
    expect(at('summaries') < at('thread_last_user')).toBe(true);
    expect(at('thread_last_user') < at('attachment_images')).toBe(true);
  });

  // Même montage, backend 'tools-last' (vLLM, mesuré le 2026-09-15) : les
  // définitions d'outils SUIVENT le message système. Tout le reste de l'ordre
  // est inchangé — seule l'entrée `tool_definitions` se déplace.
  it('en \'tools-last\', les définitions d\'outils suivent le message système', function() {
    var sp = baseSysParts();
    sp.identity = 'ID';
    sp.space = 'ESPACE';
    // Fil NON VIDE : sans lui, `thread_history` n'existe pas et `indexOf` rend
    // -1, ce qui rendrait l'assertion de position fausse pour une raison qui
    // n'a rien à voir avec l'ordre.
    var thread = [
      { role: 'user', content: 'ancien' },
      { role: 'assistant', content: 'reponse' },
      { role: 'user', content: 'nouveau' },
    ];
    var m = buildContextManifest(sp, baseDynParts(), thread, '{"tools":[]}', null, 'tools-last');
    var sources = m.entries.map(function(e) { return e.source; });
    var at = function(src) { return sources.indexOf(src); };
    expect(at('identity_blurb') < at('tool_definitions')).toBe(true);
    // Après le système ENTIER, `space` compris : c'est ce qui rend visible
    // qu'un changement d'Espace y fait tomber les tool defs avec lui.
    expect(at('space') < at('tool_definitions')).toBe(true);
    expect(at('tool_definitions') < at('thread_history')).toBe(true);
  });

  // Garde anti-test-tautologique : si les deux branches produisaient le même
  // ordre, les deux tests ci-dessus passeraient tous les deux sans rien
  // distinguer. On vérifie donc que l'ordre CHANGE réellement — et que c'est la
  // seule entrée à bouger.
  it('les deux ordres diffèrent, et seule l\'entrée tool_definitions se déplace', function() {
    var sp = baseSysParts();
    sp.identity = 'ID';
    sp.space = 'ESPACE';
    var sourcesFor = function(order) {
      return buildContextManifest(sp, baseDynParts(), [], '{"tools":[]}', null, order)
        .entries.map(function(e) { return e.source; });
    };
    var first = sourcesFor('tools-first');
    var last = sourcesFor('tools-last');
    expect(first.join(',') === last.join(',')).toBe(false);
    var strip = function(a) { return a.filter(function(s) { return s !== 'tool_definitions'; }).join(','); };
    expect(strip(first)).toBe(strip(last));
  });

  // Une valeur inconnue (serveur enregistré avant le réglage, valeur corrompue)
  // retombe sur le défaut plutôt que de produire un troisième ordre.
  it('un ordre inconnu retombe sur le défaut tools-first', function() {
    var sp = baseSysParts();
    sp.identity = 'ID';
    var at = function(order) {
      var s = buildContextManifest(sp, baseDynParts(), [], '{"tools":[]}', null, order)
        .entries.map(function(e) { return e.source; });
      return s.indexOf('tool_definitions') < s.indexOf('identity_blurb');
    };
    expect(at(undefined)).toBe(true);
    expect(at('n-importe-quoi')).toBe(true);
  });

  it('une part image_url compte IMAGE_TOKENS_ESTIMATE, jamais le base64 en chars', function() {
    var thread = [
      { role: 'user', content: [
        { type: 'text', text: 'voici' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'A'.repeat(10000) } },
      ] },
    ];
    var m = buildContextManifest(baseSysParts(), baseDynParts(), thread, '', null);
    var imgEntry = m.entries.filter(function(e) { return e.source === 'attachment_images'; })[0];
    expect(imgEntry.tokens).toBe(IMAGE_TOKENS_ESTIMATE);
    expect(imgEntry.images).toBe(1);
    // le texte de l'entrée de fil ne doit PAS inclure les 10000 'A' du base64
    var lastUser = m.entries.filter(function(e) { return e.source === 'thread_last_user'; })[0];
    expect(lastUser.chars).toBe(5);   // seulement "voici"
  });

  it('apiUsage est repassé tel quel (crochet réservé, non calculé)', function() {
    var usage = { prompt_tokens: 42, completion_tokens: 8, total_tokens: 50 };
    var m = buildContextManifest(baseSysParts(), baseDynParts(), [], '', usage);
    expect(m.apiUsage).toEqual(usage);
  });

  it('apiUsage absent → null', function() {
    var m = buildContextManifest(baseSysParts(), baseDynParts(), [], '', undefined);
    expect(m.apiUsage).toBe(null);
  });
});

describe('scaleManifestToUsage (Bbis, prorata sur l\'estimé)', function() {
  function baseSysParts() {
    return { root: 'ROOT', intent: '', skills: '', user: 'USER PROMPT' };
  }
  function baseDynParts() {
    return { contextDateModel: 'Date: x', memories: '', summaries: '', skillsContext: '' };
  }

  it('usage null → manifeste inchangé', function() {
    var m = buildContextManifest(baseSysParts(), baseDynParts(), [{ role: 'user', content: 'hello' }], '', null);
    var out = scaleManifestToUsage(m, null);
    expect(out).toEqual(m);
  });

  it('usage.prompt_tokens absent → manifeste inchangé', function() {
    var m = buildContextManifest(baseSysParts(), baseDynParts(), [{ role: 'user', content: 'hello' }], '', null);
    var out = scaleManifestToUsage(m, { completion_tokens: 5 });
    expect(out).toEqual(m);
  });

  it('totalTokens estimé à 0 (hors images) → manifeste inchangé (pas de division par zéro)', function() {
    var m = buildContextManifest(baseSysParts(), baseDynParts(), [], '', null);
    m.totalTokens = 0;
    m.entries = [];
    var out = scaleManifestToUsage(m, { prompt_tokens: 100 });
    expect(out).toEqual(m);
  });

  it('la somme des lignes (hors images) égale exactement prompt_tokens (résidu d\'arrondi absorbé)', function() {
    var thread = [
      { role: 'user', content: 'a'.repeat(101) },
      { role: 'assistant', content: 'b'.repeat(53) },
    ];
    var m = buildContextManifest(baseSysParts(), baseDynParts(), thread, '', null);
    var out = scaleManifestToUsage(m, { prompt_tokens: 777 });
    var sum = out.entries.reduce(function(a, e) { return a + e.tokens; }, 0);
    expect(sum).toBe(777);
    expect(out.totalTokens).toBe(777);
    expect(out.real).toBe(true);
  });

  it('ligne attachment_images exclue du facteur et non proratisée', function() {
    var thread = [
      { role: 'user', content: [
        { type: 'text', text: 'texte'.repeat(20) },
        { type: 'image_url', image_url: { url: 'data:x' } },
      ] },
    ];
    var m = buildContextManifest(baseSysParts(), baseDynParts(), thread, '', null);
    var imgTokensBefore = m.entries.filter(function(e) { return e.source === 'attachment_images'; })[0].tokens;
    var out = scaleManifestToUsage(m, { prompt_tokens: 999 });
    var imgEntry = out.entries.filter(function(e) { return e.source === 'attachment_images'; })[0];
    expect(imgEntry.tokens).toBe(imgTokensBefore);   // inchangée
    // total = prompt_tokens (texte réel) + tokens image (constante, hors budget réel)
    expect(out.totalTokens).toBe(999 + imgTokensBefore);
  });

  // Le résidu d'arrondi va sur la plus grosse ligne, cherchée dynamiquement.
  // La scission du fil (axe 2) a retiré `thread`, qui était typiquement cette
  // ligne : le résidu se pose donc ailleurs. L'invariant tenu n'est PAS
  // « quelle ligne le porte » mais « la somme vaut exactement prompt_tokens »,
  // et aucune ligne ne devient négative en l'absorbant.
  it('le résidu se pose sur la plus grosse ligne quelle qu\'elle soit, sans la rendre négative', function() {
    var thread = [
      { role: 'user', content: 'a'.repeat(37) },
      { role: 'assistant', content: 'b'.repeat(1301) },
      { role: 'user', content: 'c'.repeat(59) },
    ];
    var m = buildContextManifest(baseSysParts(), baseDynParts(), thread, '', null);
    var out = scaleManifestToUsage(m, { prompt_tokens: 421 });
    var sum = out.entries.reduce(function(a, e) { return a + e.tokens; }, 0);
    expect(sum).toBe(421);
    out.entries.forEach(function(e) { expect(e.tokens >= 0).toBe(true); });
  });

  it('apiUsage posé sur le retour', function() {
    var m = buildContextManifest(baseSysParts(), baseDynParts(), [{ role: 'user', content: 'hello' }], '', null);
    var usage = { prompt_tokens: 50, completion_tokens: 3 };
    var out = scaleManifestToUsage(m, usage);
    expect(out.apiUsage).toEqual(usage);
  });
});

describe('usageDerived (Bbis)', function() {
  it('usage null → tout null', function() {
    expect(usageDerived(null)).toEqual({ inTokens: null, outTokens: null, cachedTokens: null, cachedRatio: null });
  });
  it('usage complet avec cached_tokens → ratio correct', function() {
    var d = usageDerived({ prompt_tokens: 1000, completion_tokens: 44, prompt_tokens_details: { cached_tokens: 250 } });
    expect(d.inTokens).toBe(1000);
    expect(d.outTokens).toBe(44);
    expect(d.cachedTokens).toBe(250);
    expect(d.cachedRatio).toBe(0.25);
  });
  it('cached_tokens absent (ex. Ollama) → cachedTokens et cachedRatio null', function() {
    var d = usageDerived({ prompt_tokens: 1000, completion_tokens: 44 });
    expect(d.cachedTokens).toBe(null);
    expect(d.cachedRatio).toBe(null);
    expect(d.inTokens).toBe(1000);
  });
});

describe('systemMessageParts / buildSystemMessage (brief B, refactor)', function() {
  // Toute part non vide de systemMessageParts() doit se retrouver dans le
  // message, et les parts être JOINTES par le séparateur. Formulé SANS recopier
  // l'ordre du join : une liste recopiée ici dériverait au premier ajout de
  // part, et un test qui recopie le code qu'il mesure ne mesure rien.
  //
  // Le séparateur ne se compte PAS par un split du contenu : ROOT_SYSTEM_PROMPT
  // porte déjà des '\n\n---\n\n' internes (il concatène ses propres doctrines),
  // donc le compte global mesurerait autre chose que les jointures. On vérifie
  // à la place que chaque part est suivie du séparateur, sauf la dernière.
  it('toute part non vide est présente dans le message, jointe par le séparateur', function() {
    var sp = systemMessageParts();
    var content = buildSystemMessage().content;
    // `withheld` (parts retirées) n'est pas une part du message.
    var present = Object.keys(sp).map(function(k) { return sp[k]; }).filter(function(v) { return v && typeof v === 'string'; });
    expect(present.length > 0).toBe(true);
    present.forEach(function(part, i) {
      var at = content.indexOf(part);
      expect(at >= 0).toBe(true);
      var after = content.slice(at + part.length);
      // Dernière part du message : rien après elle. Sinon, le séparateur.
      var isLast = (i === present.length - 1);
      expect(isLast ? after === '' : after.indexOf('\n\n---\n\n') === 0).toBe(true);
    });
  });
  // GARDE DE POSITION, pas de mise en page. `skillsContext` (« aucune skill
  // n'est obligatoire ») contredit DOCS_DOCTRINE, incluse dans `root`
  // (« lis la skill docs avant ton premier appel »). Tant que le contexte
  // skills vivait dans le préfixe éphémère, il l'emportait par proximité avec
  // le dernier message user ; remonté dans le système, seul l'ordre du join
  // rejoue cet arbitrage. L'inverser ressusciterait un défaut mesuré en test
  // réel (gemma-4-e4b, 2026-08-29).
  it('le contexte skills reste APRÈS le prompt racine dans le message système', function() {
    setSkillsCache([{ slug: 'docs', name: 'Docs', autotrigger: true }]);
    var content = buildSystemMessage().content;
    var iRoot = content.indexOf(ROOT_SYSTEM_PROMPT);
    var iSkillsCtx = content.indexOf('miaou_skills_context');
    expect(iRoot >= 0).toBe(true);
    expect(iSkillsCtx > iRoot).toBe(true);
  });
  // GARDE DE POSITION également, mais pour une autre raison : le prompt
  // utilisateur est général, la description d'Espace en est un complément
  // propre à l'Espace actif — elle se lit donc APRÈS lui, comme du temps où
  // elle lui était concaténée (`resolveUserSystemPrompt`, avant le
  // regroupement). Accessoirement c'est sa place par cachabilité : un switch
  // d'Espace ou un dépôt de fichier n'invalide alors rien de ce qui précède.
  // Le test lit le JOIN RÉEL, pas le manifeste : les deux ordres doivent
  // coïncider, et c'est celui-ci qui fait foi.
  it('le bloc Espace ferme le message système, après le prompt utilisateur', function() {
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    saveSettings({ systemPrompt: 'PROMPT-GLOBAL-UTILISATEUR' });
    saveMemory({ id: 'ms', content: 'Souvenir local', scope: DEFAULT_SPACE_ID });
    var content = buildSystemMessage().content;
    var iUser = content.indexOf('PROMPT-GLOBAL-UTILISATEUR');
    var iSpace = content.indexOf('Souvenir local');
    expect(iUser >= 0).toBe(true);
    expect(iSpace > iUser).toBe(true);
  });
  // Un Espace peut se passer du prompt utilisateur ; Général jamais. Lu sur le
  // join réel ET sur le manifeste : l'inspecteur doit dire « exclu », pas taire
  // la ligne comme pour un prompt vide.
  it('un Espace qui exclut le prompt utilisateur le retire du message, l\'inspecteur le dit', function() {
    localStorage.clear();
    saveSettings({ systemPrompt: 'PROMPT-GLOBAL-UTILISATEUR' });
    upsertSpace({ id: 'sp-sans', name: 'Sans', includeUserPrompt: false });
    activeSpaceId = 'sp-sans';
    var sp = systemMessageParts();
    expect(sp.user).toBe('');
    expect(sp.userPromptForm).toBe('excluded');
    expect(buildSystemMessage(sp).content.indexOf('PROMPT-GLOBAL-UTILISATEUR')).toBe(-1);
    var m = buildContextManifest(sp, {}, [], '', null);
    var rows = m.entries.filter(function(e) { return e.source === 'user_prompt'; });
    expect(rows.length).toBe(1);
    expect(rows[0].chars).toBe(0);
    expect(rows[0].label).toContain('exclu');
    expect(m.userPromptForm).toBe('excluded');
    expect(contextExplainFor('user_prompt', '', '', m.userPromptForm)).toBe(CTX_EXPLAIN_USER_PROMPT_EXCLUDED);
    activeSpaceId = DEFAULT_SPACE_ID;
  });
  it('prompt utilisateur vide dans un Espace qui l\'exclut : rien à dire, aucune ligne', function() {
    localStorage.clear();
    saveSettings({ systemPrompt: '' });
    upsertSpace({ id: 'sp-sans', name: 'Sans', includeUserPrompt: false });
    activeSpaceId = 'sp-sans';
    var sp = systemMessageParts();
    expect(sp.userPromptForm).toBe('');
    var m = buildContextManifest(sp, {}, [], '', null);
    expect(m.entries.filter(function(e) { return e.source === 'user_prompt'; }).length).toBe(0);
    activeSpaceId = DEFAULT_SPACE_ID;
  });
  // Piège 28 : le message système d'une génération décrit SON Espace, pas
  // celui de l'écran. Fixture où les deux divergent sur chaque élément du
  // bloc Espace ET sur l'inclusion du prompt — un `activeSpaceId` relu
  // quelque part donne une réponse différente.
  it('ctx.spaceId gouverne le bloc Espace et l\'inclusion du prompt, pas l\'écran', function() {
    localStorage.clear();
    saveSettings({ systemPrompt: 'PROMPT-GLOBAL-UTILISATEUR' });
    upsertSpace({ id: 'sp-gen', name: 'DeLaGeneration', description: 'DESC-GEN', includeUserPrompt: false });
    upsertSpace({ id: 'sp-ecran', name: 'DeLEcran', description: 'DESC-ECRAN' });
    saveMemory({ id: 'm-gen', content: 'SOUVENIR-GEN', scope: 'sp-gen' });
    saveMemory({ id: 'm-ecran', content: 'SOUVENIR-ECRAN', scope: 'sp-ecran' });
    activeSpaceId = 'sp-ecran';
    var sp = systemMessageParts({ convId: null, spaceId: 'sp-gen' });
    expect(sp.space).toContain('DeLaGeneration');
    expect(sp.space).toContain('DESC-GEN');
    expect(sp.space).toContain('SOUVENIR-GEN');
    expect(sp.space.indexOf('DESC-ECRAN')).toBe(-1);
    expect(sp.space.indexOf('SOUVENIR-ECRAN')).toBe(-1);
    expect(sp.user).toBe('');
    expect(sp.userPromptForm).toBe('excluded');
    // Et l'inverse : l'écran n'hérite pas de l'exclusion de la génération.
    var screen = systemMessageParts();
    expect(screen.space).toContain('DESC-ECRAN');
    expect(screen.user).toBe('PROMPT-GLOBAL-UTILISATEUR');
    activeSpaceId = DEFAULT_SPACE_ID;
  });
  it('Général inclut toujours le prompt utilisateur, même marqué exclu', function() {
    localStorage.clear();
    saveSettings({ systemPrompt: 'PROMPT-GLOBAL-UTILISATEUR' });
    saveSpaces([{ id: DEFAULT_SPACE_ID, name: 'Général', includeUserPrompt: false }]);
    activeSpaceId = DEFAULT_SPACE_ID;
    var sp = systemMessageParts();
    expect(sp.user).toBe('PROMPT-GLOBAL-UTILISATEUR');
    expect(sp.userPromptForm).toBe('');
  });
  it('la part identity est présente, inconditionnelle et EN TÊTE (lot I)', function() {
    var sp = systemMessageParts();
    // Sources non buildées : pas de complément de build, la part EST le blurb.
    expect(sp.identity).toBe(IDENTITY_BLURB);
    expect(sp.identityForm).toBe('');
    expect(sp.identity.length > 0).toBe(true);
    // En tête du join : le message système commence par le blurb.
    expect(buildSystemMessage().content.indexOf(IDENTITY_BLURB)).toBe(0);
  });
  it('root/codeblock inconditionnelles (retrait du gate mort TOOLS.length, lot I)', function() {
    var sp = systemMessageParts();
    expect(sp.root).toBe(ROOT_SYSTEM_PROMPT);
    expect(sp.codeblock).toBe(CODEBLOCK_DOCTRINE);
  });
  // La place et le nom de l'outil sont ce qui fait obéir le modèle (mesure citée
  // sur CALC_DOCTRINE) : lus dans le join RÉEL, pas dans le manifeste.
  it('consigne de calcul : inconditionnelle, nomme js__eval, juste après codeblock', function() {
    var sp = systemMessageParts();
    expect(sp.calc).toBe(CALC_DOCTRINE);
    expect(CALC_DOCTRINE.indexOf('miaou__js__eval') >= 0).toBe(true);
    sp.user = 'PROMPT-U'; sp.space = 'ESPACE-S';
    var tail = [CODEBLOCK_DOCTRINE, CALC_DOCTRINE, 'PROMPT-U', 'ESPACE-S'].join('\n\n---\n\n');
    var content = buildSystemMessage(sp).content;
    expect(content.slice(-tail.length)).toBe(tail);
    expect(rootSystemPromptDisplay().slice(-CALC_DOCTRINE.length)).toBe(CALC_DOCTRINE);
    var rows = buildContextManifest(sp, {}, [], '', null).entries.map(function(e) { return e.source; });
    expect(rows.indexOf('calc_doctrine')).toBe(rows.indexOf('codeblock_doctrine') + 1);
    expect(rows.indexOf('user_prompt')).toBe(rows.indexOf('calc_doctrine') + 1);
  });
  // Les fixtures de `buildContextManifest` plus haut passent `root: 'ROOT'` : elles
  // prouvent que la LIGNE root_prompt somme au total, jamais que les doctrines
  // réelles y sont. Assertion de bout en bout sur les vraies constantes — chaque
  // doctrine concaténée dans ROOT_SYSTEM_PROMPT est bien PAYÉE dans l'inspecteur.
  it('chaque doctrine de ROOT_SYSTEM_PROMPT est comptée dans le manifeste (root_prompt)', function() {
    var sp = systemMessageParts();
    var m = buildContextManifest(sp, {}, [], '', null);
    var root = m.entries.filter(function(e) { return e.source === 'root_prompt'; })[0];
    expect(root.chars).toBe(ROOT_SYSTEM_PROMPT.length);
    var doctrines = [
      BINARY_DOCTRINE, ATTACHMENT_DOCTRINE, DOCS_DOCTRINE, WEB_DOCTRINE,
      AUTHORIZATION_DOCTRINE, REFS_DOCTRINE, MEMORY_DOCTRINE, FILES_DOCTRINE,
      JS_EVAL_DOCTRINE, RESOURCE_DOCTRINE, AGENT_DOCTRINE,
    ];
    var summed = 0;
    doctrines.forEach(function(d) {
      expect(ROOT_SYSTEM_PROMPT.indexOf(d) >= 0).toBe(true);
      summed += d.length;
    });
    // Somme des doctrines <= la ligne comptée : ce qui est concaténé est facturé.
    expect(summed <= root.chars).toBe(true);
  });
});

describe('buildSummaryBlock (résumés matchés injectés dans le contexte)', function() {
  it('[] → chaîne vide (pas de bloc creux)', function() {
    expect(buildSummaryBlock([])).toBe('');
  });
  it('absent → chaîne vide', function() {
    expect(buildSummaryBlock(undefined || [])).toBe('');
  });
  it('1+ match → bloc contenant id, titre et résumé', function() {
    var b = buildSummaryBlock([{ id: 'c1', title: 'Titre X', summary: 'Un résumé concis' }]);
    expect(b).toContain('c1');
    expect(b).toContain('Titre X');
    expect(b).toContain('Un résumé concis');
    expect(b).toContain('conv__list');
  });
  it('titre absent → segment omis, jamais « undefined »', function() {
    var b = buildSummaryBlock([{ id: 'c1', summary: 'Un résumé concis' }]);
    expect(b).toContain('- [id: c1] — Un résumé concis');
    expect(b.indexOf('undefined') < 0).toBeTruthy();
  });
});

// Les souvenirs sont SCINDÉS par destination, tous deux dans le message système :
// le profil a sa part, le scope du Space actif vit dans le bloc Espace. Les deux
// fonctions ci-dessous portent la portée — `buildMemoryEntriesBlock` n'est qu'un
// formateur. C'est pourquoi les cas d'herméticité sont assertés
// sur les deux prédicats, jamais sur le formateur nu.
describe('buildProfileMemoriesBlock / buildSpaceMemoriesBlock (scission par destination)', function() {
  it('aucun souvenir → chaîne vide des deux côtés', function() {
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    expect(buildProfileMemoriesBlock()).toBe('');
    expect(buildSpaceMemoriesBlock()).toBe('');
  });
  it('un souvenir de scope profile → dans le bloc du profil, pas dans celui de l\'Espace', function() {
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    saveMemory({ id: 'm1', content: 'Aime le café noir', scope: 'profile' });
    var b = buildProfileMemoriesBlock();
    expect(b).toContain('m1');
    expect(b).toContain('Aime le café noir');
    expect(buildSpaceMemoriesBlock()).toBe('');
  });
  it('un souvenir du Space actif → dans le bloc de l\'Espace, pas dans celui du profil', function() {
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    saveMemory({ id: 'm2', content: 'Le projet livre un seul fichier', scope: DEFAULT_SPACE_ID });
    var b = buildSpaceMemoriesBlock();
    expect(b).toContain('m2');
    expect(b).toContain('Le projet livre un seul fichier');
    expect(buildProfileMemoriesBlock()).toBe('');
  });
  it('souvenir d\'un AUTRE Space → absent des deux blocs (herméticité, piège 18)', function() {
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    saveMemory({ id: 'm3', content: 'Souvenir isolé', scope: 'sp-autre' });
    expect(buildProfileMemoriesBlock()).toBe('');
    expect(buildSpaceMemoriesBlock()).toBe('');
  });
  it('chaque bloc a son titre, qui dit sa portée', function() {
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    saveMemory({ id: 'a1', content: 'A', scope: 'profile' });
    saveMemory({ id: 'b1', content: 'B', scope: DEFAULT_SPACE_ID });
    expect(buildProfileMemoriesBlock().split('\n')[0]).toBe('Souvenirs de profil (valables partout), à respecter et prendre en compte :');
    expect(buildSpaceMemoriesBlock().split('\n')[0]).toBe('Souvenirs de cet espace (en cas de contradiction, ils l\'emportent sur le profil), à respecter et prendre en compte :');
  });
  it('la réunion des deux couvre exactement memoryScopesForSpace', function() {
    // Garde d'exhaustivité : si la portée gagne un scope, il doit atterrir
    // dans l'un des deux blocs, jamais nulle part. Un souvenir par scope
    // atteignable, puis vérification que chacun est cité quelque part.
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    var scopes = memoryScopesForSpace(activeSpaceId);
    for (var i = 0; i < scopes.length; i++) {
      saveMemory({ id: 'mm' + i, content: 'Contenu ' + i, scope: scopes[i] });
    }
    var both = buildProfileMemoriesBlock() + '\n' + buildSpaceMemoriesBlock();
    for (var j = 0; j < scopes.length; j++) {
      expect(both).toContain('mm' + j);
    }
  });
});

// Campagne cache : trois blocs quittent le préfixe éphémère (role:user) pour le
// message système, parce qu'ils ne changent qu'à un geste explicite de
// l'utilisateur et jamais d'un tour à l'autre. Les laisser en éphémère les
// faisait glisser derrière chaque nouveau message user, donc ne jamais être
// servis du cache. Ces tests gardent la RÉPARTITION, pas le contenu (couvert
// ailleurs) — c'est elle qui se défait en silence.
describe('répartition système / éphémère (campagne cache)', function() {
  it('les consignes MCP et le contexte skills sont dans les parts SYSTÈME', function() {
    setSkillsCache([{ slug: 'docs', name: 'Docs', autotrigger: true }]);
    var sp = systemMessageParts();
    expect(sp.skillsContext).toContain('miaou_skills_context');
    // mcpInstructions vaut '' sans serveur branché : la clé doit exister quand même,
    // sinon buildContextManifest cesse silencieusement de la compter.
    expect(typeof sp.mcpInstructions).toBe('string');
  });
  // Les deux moitiés sont dans le message système, mais dans DEUX parts
  // distinctes : le profil à sa place propre (transverse), le scope de l'Espace
  // à l'intérieur du bloc Espace. C'est ce qui rend contigu tout ce qu'un switch
  // de Space invalide.
  it('les souvenirs de profil ont leur part, ceux du Space vivent dans le bloc Espace', function() {
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    saveMemory({ id: 'mp', content: 'Souvenir transverse', scope: 'profile' });
    saveMemory({ id: 'ms', content: 'Souvenir local', scope: DEFAULT_SPACE_ID });
    var sp = systemMessageParts();
    expect(sp.memoriesProfile).toContain('Souvenir transverse');
    expect(sp.memoriesProfile.indexOf('Souvenir local')).toBe(-1);
    expect(sp.space).toContain('Souvenir local');
    expect(sp.space.indexOf('Souvenir transverse')).toBe(-1);
  });
  // Exclusivité ET co-localisation : le bloc Espace porte le cardinal OU la
  // liste complète, jamais les deux (le modèle lirait deux fois la même
  // information), et toujours au MÊME endroit — le message système, où elles
  // sont cachables. La liste a vécu dans le préfixe éphémère, où elle se
  // repayait à chaque tour alors qu'elle ne change qu'à un dépôt de fichier.
  //
  // Bibliothèque RÉELLEMENT peuplée : sans fichier, les deux producteurs
  // rendent '' et le test passerait sur une prémisse fausse — vert sans rien
  // prouver de l'exclusivité.
  it('note de bibliothèque et manifeste complet sont exclusifs, et tous deux dans le système', function() {
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    _resourceCache['lib-1'] = {
      id: 'lib-1', kind: 'library', spaceId: DEFAULT_SPACE_ID,
      name: 'doc.txt', mime: 'text/plain', size: 1024, createdAt: 1,
    };
    // Défaut : la note courte, avec son renvoi à files__list.
    expect(loadSettings().libraryManifestInContext).toBe(false);
    var withNote = systemMessageParts();
    expect(withNote.space).toContain('files__list');
    expect(withNote.space.indexOf('doc.txt')).toBe(-1);
    expect(withNote.libraryForm).toBe('note');
    // Manifeste demandé : la liste REMPLACE la note, au même endroit. Le nom du
    // fichier y apparaît, le renvoi à files__list disparaît.
    saveSettings({ libraryManifestInContext: true });
    var withManifest = systemMessageParts();
    expect(withManifest.space).toContain('doc.txt');
    expect(withManifest.space.indexOf('files__list')).toBe(-1);
    expect(withManifest.libraryForm).toBe('manifest');
    delete _resourceCache['lib-1'];
  });

  // Le préfixe éphémère ne porte plus RIEN de la bibliothèque, quel que soit le
  // réglage : c'est tout l'objet du déplacement. Un retour en arrière silencieux
  // (une part `library` réintroduite dans contextBlockParts) rendrait ce test
  // rouge, là où le test d'exclusivité ci-dessus resterait vert.
  it('la bibliothèque ne passe jamais par le préfixe éphémère', function() {
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    _resourceCache['lib-1'] = {
      id: 'lib-1', kind: 'library', spaceId: DEFAULT_SPACE_ID,
      name: 'doc.txt', mime: 'text/plain', size: 1024, createdAt: 1,
    };
    saveSettings({ libraryManifestInContext: true });
    // `contextBlockParts` appelle Intl (absent sous QuickJS), donc on lit la
    // SOURCE plutôt que son exécution : aucune mention de bibliothèque dans le
    // producteur du préfixe éphémère. Grossier mais non tautologique — un
    // `library:` réintroduit là-bas rend ce test rouge.
    var src = String(contextBlockParts);
    expect(src.indexOf('buildLibraryManifestBlock')).toBe(-1);
    expect(src.indexOf('buildLibraryNoteBlock')).toBe(-1);
    delete _resourceCache['lib-1'];
  });
});

// Le bloc Espace rassemble TOUT ce qui décrit l'Espace actif en une part
// contiguë du message système : description, note de bibliothèque, souvenirs de
// l'Espace. Avant regroupement, ces éléments étaient à quatre endroits — dont
// deux en préfixe éphémère, où le nom de l'Espace était réécrit à chaque tour
// alors que le système le portait déjà.
// CTX_PALETTE et CTX_EXPLAIN (ui.js) sont indexées par `source` de
// buildContextManifest, qui reste LA source de la liste. Une part ajoutée au
// manifeste sans couleur s'affiche avec un segment invisible ; sans explication,
// sans tooltip — deux dégradations SILENCIEUSES, que rien ne signale. Le test
// dérive les sources d'un manifeste réel plutôt que d'une liste recopiée.
describe('alignement CTX_PALETTE / CTX_EXPLAIN sur les sources du manifeste', function() {
  it('chaque source produite porte une couleur et une explication', function() {
    localStorage.clear();
    activeSpaceId = DEFAULT_SPACE_ID;
    saveMemory({ id: 'mp', content: 'Profil', scope: 'profile' });
    setSkillsCache([{ slug: 'docs', name: 'Docs', autotrigger: true }]);
    var sp = systemMessageParts();
    // dynParts non atteignable ici (Intl absent sous QuickJS) : fourni à la main,
    // toutes clés non vides, pour que chaque source dynamique soit produite.
    var dp = { contextDateModel: 'D', summaries: 'S' };
    // Le fil doit produire les DEUX entrées de sa scission : un dernier message
    // user porteur de texte (sans quoi `thread_last_user` n'existe pas et le
    // test resterait vert sans jamais avoir vu cette source), plus un tour
    // antérieur pour `thread_history` et une image pour `attachment_images`.
    var thread = [{ role: 'user', content: 'bonjour' },
                  { role: 'assistant', content: 'salut' },
                  { role: 'user', content: [{ type: 'text', text: 'et voici' },
                                            { type: 'image_url' }] }];
    var m = buildContextManifest(sp, dp, thread, '{"tools":[]}', null);
    expect(m.entries.length > 0).toBe(true);
    // Garde de la fixture elle-même : la boucle ci-dessous ne prouve rien sur
    // une source que le manifeste n'a pas produite.
    var produced = m.entries.map(function(e) { return e.source; });
    expect(produced.indexOf('thread_history') >= 0).toBe(true);
    expect(produced.indexOf('thread_last_user') >= 0).toBe(true);
    m.entries.forEach(function(e) {
      expect(typeof CTX_PALETTE[e.source]).toBe('string');
      expect(typeof CTX_EXPLAIN[e.source]).toBe('string');
    });
    // Le rendu n'appelle plus la table directement mais `contextExplainFor`,
    // qui résout les sources à plusieurs états. Asserter la table seule
    // laisserait une variante vide passer inaperçue : c'est la fonction servie
    // au rendu qui doit rendre du texte, dans CHACUN de ses états.
    ['manifest', 'note', ''].forEach(function(libraryForm) {
      ['local', 'mcp', 'both', ''].forEach(function(skillsContextForm) {
        m.entries.concat([{ source: 'skills_context' }]).forEach(function(e) {
          expect(contextExplainFor(e.source, libraryForm, skillsContextForm).length > 0).toBe(true);
        });
      });
    });
  });
});

// Le bloc Espace dit deux choses différentes de la bibliothèque selon
// `libraryManifestInContext`, parce que le CONTENU lui-même diffère — les deux
// formes sont exclusives et co-localisées. Une tooltip unique décrivait donc un
// contenu absent dans l'un des deux états.
describe('contextExplainFor (tooltips à contenu variable)', function() {
  it('la tooltip du bloc Espace annonce la forme de bibliothèque réellement portée', function() {
    var note = contextExplainFor('space', 'note');
    var manifest = contextExplainFor('space', 'manifest');
    expect(note === manifest).toBe(false);
    expect(note.indexOf('nombre de fichiers') >= 0).toBe(true);
    // L'état « manifeste » ne promet pas un cardinal que le bloc ne porte pas.
    expect(manifest.indexOf('nombre de fichiers') >= 0).toBe(false);
    expect(manifest.indexOf('liste complète') >= 0).toBe(true);
  });

  it('bibliothèque vide : la tooltip n\'annonce aucune des deux formes', function() {
    var empty = contextExplainFor('space', '');
    expect(empty.indexOf('fichiers') >= 0).toBe(false);
    expect(empty).toBe(CTX_EXPLAIN.space);
  });

  it('la tooltip du contexte skills ne parle de skills MCP que si le bloc en porte', function() {
    expect(contextExplainFor('skills_context', '', 'local').indexOf('MCP')).toBe(-1);
    expect(contextExplainFor('skills_context', '', '').indexOf('MCP')).toBe(-1);
    var mcp = contextExplainFor('skills_context', '', 'mcp');
    var both = contextExplainFor('skills_context', '', 'both');
    expect(mcp).toContain('MCP');
    expect(mcp.indexOf('déclenchement automatique')).toBe(-1);
    expect(both).toContain('MCP');
    expect(both).toContain('déclenchement automatique');
  });

  it('skillsContextFormFor suit la même condition de vide que le bloc', function() {
    expect(skillsContextFormFor(0, 0)).toBe('');
    expect(skillsContextFormFor(3, 0)).toBe('local');
    expect(skillsContextFormFor(0, 1)).toBe('mcp');
    expect(skillsContextFormFor(3, 1)).toBe('both');
  });

  it('une source sans variante rend la valeur de table, quel que soit l\'état', function() {
    expect(contextExplainFor('thread_last_user', 'manifest')).toBe(CTX_EXPLAIN.thread_last_user);
    expect(contextExplainFor('thread_last_user', '')).toBe(CTX_EXPLAIN.thread_last_user);
  });
  it('identity_blurb : tooltip du complément seulement dans l\'état addendum', function() {
    expect(contextExplainFor('identity_blurb', '', '', '', '')).toBe(CTX_EXPLAIN.identity_blurb);
    expect(contextExplainFor('identity_blurb', '', '', '', 'addendum')).toBe(CTX_EXPLAIN_IDENTITY_ADDENDUM);
    expect(contextExplainFor('identity_blurb', '', '', '', 'addendum') === CTX_EXPLAIN.identity_blurb).toBe(false);
  });
});

describe('buildSpaceBlock (regroupement de ce qui décrit l\'Espace actif)', function() {
  var space = { name: 'Projet X', description: 'Un projet de test.' };
  it('rien à dire sur l\'Espace → chaîne vide, pas d\'en-tête creux', function() {
    expect(buildSpaceBlock({ name: 'Vide' }, '', '')).toBe('');
    expect(buildSpaceBlock(null, '', '')).toBe('');
  });
  // L'en-tête porte le RÉFÉRENTIEL : la ligne « Espace : <nom> » ayant quitté le
  // bloc éphémère, c'est le seul endroit qui dit encore que ce qui suit décrit
  // l'Espace COURANT et non un Espace quelconque. Sans lui, le bloc devient
  // ambigu pour le modèle (défaut « référentiel implicite »).
  it('nomme l\'Espace et le désigne comme l\'actif, une seule fois en tête', function() {
    var b = buildSpaceBlock(space, '', '');
    expect(b).toContain('Projet X');
    expect(b).toContain('actif');
    // L'en-tête vient EN TÊTE : le nom y apparaît avant tout sous-bloc.
    expect(b.indexOf('Projet X') < b.indexOf('Un projet de test.')).toBe(true);
  });
  it('sans nom d\'Espace → en-tête générique, jamais de nom vide', function() {
    var b = buildSpaceBlock({ description: 'Sans nom.' }, '', '');
    expect(b).toContain('actif');
    expect(b).toContain('Sans nom.');
  });
  it('agrège description, note de bibliothèque et souvenirs de l\'Espace', function() {
    var b = buildSpaceBlock(space, 'NOTE-BIBLIO', 'SOUVENIRS-ESPACE');
    expect(b).toContain('Un projet de test.');
    expect(b).toContain('NOTE-BIBLIO');
    expect(b).toContain('SOUVENIRS-ESPACE');
  });
  it('omet proprement un sous-bloc absent (pas de séparateur orphelin)', function() {
    var b = buildSpaceBlock(space, '', 'SOUVENIRS-ESPACE');
    expect(b).toContain('SOUVENIRS-ESPACE');
    expect(b.indexOf('\n\n\n')).toBe(-1);
  });
  it('un Espace sans description mais avec des fichiers produit quand même le bloc', function() {
    var b = buildSpaceBlock({ name: 'Y' }, 'NOTE-BIBLIO', '');
    expect(b).toContain('NOTE-BIBLIO');
    expect(b).toContain('Y');
  });
  it('byte-stable : deux appels identiques produisent le même bloc', function() {
    expect(buildSpaceBlock(space, 'N', 'M')).toBe(buildSpaceBlock(space, 'N', 'M'));
  });
});

describe('buildSkillsContextBlock (skills autotrigger, stage 2)', function() {
  it('aucune skill autotrigger → chaîne vide', function() {
    setSkillsCache([]);
    expect(buildSkillsContextBlock()).toBe('');
    setSkillsCache([{ slug: 'a' }]);   // enabled mais pas autotrigger
    expect(buildSkillsContextBlock()).toBe('');
  });
  it('≥1 skill enabled+autotrigger → bloc les listant', function() {
    setSkillsCache([{ slug: 'my-skill', name: 'Ma Skill', description: 'fait un truc', autotrigger: true }]);
    var b = buildSkillsContextBlock();
    expect(b).toContain('my-skill');
    expect(b).toContain('Ma Skill');
    expect(b).toContain('fait un truc');
    expect(b).toContain('miaou_skills_context');
  });
  // Le « tu PEUX / aucune n'est obligatoire » de ce bloc contredisait
  // frontalement les doctrines du prompt système qui EXIGENT la lecture d'une
  // skill avant un geste (DOCS_DOCTRINE, FILES_PROMOTE_DOCTRINE). Comme ce bloc
  // est recalculé à chaque tour, il est plus proche du dernier message user que
  // le prompt système — et c'est lui que le modèle suivait (gemma-4-e4b : skill
  // `docs` listée, jamais lue, selector inventé). L'exception nommée doit rester.
  it('réserve explicitement le cas des skills exigées par une doctrine', function() {
    setSkillsCache([{ slug: 'docs', name: 'Docs', autotrigger: true }]);
    var b = buildSkillsContextBlock();
    expect(b).toContain('EXCEPTION');
    expect(b).toContain('obligatoire');
  });
  // Le garde-fou anti-balayage reste : l'exception ne doit pas se généraliser en
  // « lis ce qui te semble utile » (mémoire weak_model_discovery_tool_oversweep).
  it('sans lever la dissuasion générale contre le balayage', function() {
    setSkillsCache([{ slug: 'docs', name: 'Docs', autotrigger: true }]);
    expect(buildSkillsContextBlock()).toContain('au cas où');
  });
});

// NOTE : contextBlockParts()/buildContextBlock() appellent Intl.DateTimeFormat
// (contextDateModel) — Intl n'est pas stubé sous QuickJS (tests/runner.py),
// donc non testables ici tels quels. Couverts indirectement via leurs
// sous-blocs purs ci-dessus (buildSummaryBlock/buildMemoryEntriesBlock/
// buildSkillsContextBlock).

// Piège 28 sur la ligne « Modèle : » du préfixe éphémère : celui de la
// génération, pas celui de l'écran. Intl est stubé LE TEMPS du test (absent
// sous QuickJS, cf. la note ci-dessus) pour exécuter le vrai producteur ; écran
// et génération portent des modèles contradictoires.
describe('contextBlockParts / buildAgentApiMessages : modèle de la génération', function() {
  function withIntl(fn) {
    var had = typeof Intl !== 'undefined';
    var prev = had ? Intl : undefined;
    globalThis.Intl = { DateTimeFormat: function() { return { resolvedOptions: function() { return { timeZone: 'UTC' }; } }; } };
    try { return fn(); } finally { if (had) globalThis.Intl = prev; else delete globalThis.Intl; }
  }
  it('le modèle passé l\'emporte sur l\'écran ; omis, repli sur l\'écran', function() {
    localStorage.clear();
    saveSettings({ model: 'MODELE-ECRAN' });
    currentConvModel = '';
    withIntl(function() {
      expect(contextBlockParts([], 'MODELE-GEN').contextDateModel).toContain('Modèle : MODELE-GEN');
      expect(contextBlockParts([], 'MODELE-GEN').contextDateModel.indexOf('MODELE-ECRAN')).toBe(-1);
      expect(contextBlockParts([]).contextDateModel).toContain('Modèle : MODELE-ECRAN');
    });
  });
  it('un agent annonce SON modèle, pas celui de la conversation affichée', function() {
    localStorage.clear();
    saveSettings({ model: 'MODELE-ECRAN' });
    currentConvModel = '';
    var gen = { thread: [{ role: 'user', content: 'bonjour' }], model: 'MODELE-AGENT' };
    var msgs = withIntl(function() { return buildAgentApiMessages({ role: 'system', content: 'S' }, gen); });
    var last = msgs.filter(function(m) { return m.role === 'user'; }).pop();
    expect(last.content).toContain('Modèle : MODELE-AGENT');
    expect(last.content.indexOf('MODELE-ECRAN')).toBe(-1);
  });
  // dispatchSend n'est pas exécutable ici (réseau, DOM) : garde sur la SOURCE,
  // même procédé que le test de bibliothèque plus haut. Ses deux producteurs du
  // préfixe (manifeste et payload) reçoivent le modèle de la génération.
  it('dispatchSend passe gen.model aux deux producteurs du préfixe', function() {
    var src = String(dispatchSend);
    expect(src).toContain('contextBlockParts(matches, gen.model, gen.localNotes, genCtx)');
    expect(src).toContain('buildContextBlock(matches, gen.model, gen.localNotes, genCtx)');
  });
  // Lignes « l'utilisateur a défait … » (mcp-local-restore.js) : dans le bloc,
  // après les résumés ; absentes, rien.
  it('lignes de restauration locales : dans le préfixe, mode bare compris', function() {
    var withNotes = buildContextBlock([], 'M', ['L’utilisateur a défait l’appel x.']);
    expect(withNotes).toContain('Fichiers locaux :\n- L’utilisateur a défait l’appel x.');
    expect(buildContextBlock([], 'M').indexOf('Fichiers locaux')).toBe(-1);
    expect(contextBlockParts([], 'M', ['y']).localRestores).toBe('Fichiers locaux :\n- y');
  });
});

// Mode bare (setBareMode, main.js) : instrument console qui retire tout ce que
// MIAOU injecte. Fixture qui peuple CHAQUE source d'injection, pour qu'une part
// oubliée par la garde se voie dans le message système.
describe('mode bare (setBareMode)', function() {
  function withIntl(fn) {
    var had = typeof Intl !== 'undefined';
    var prev = had ? Intl : undefined;
    globalThis.Intl = { DateTimeFormat: function() { return { resolvedOptions: function() { return { timeZone: 'UTC' }; } }; } };
    try { return fn(); } finally { if (had) globalThis.Intl = prev; else delete globalThis.Intl; }
  }
  function seed() {
    localStorage.clear();
    saveSettings({ systemPrompt: 'PROMPT-GLOBAL-UTILISATEUR', model: 'MODELE-X' });
    currentConvModel = '';
    upsertSpace({ id: 'sp-bare', name: 'Nu', description: 'DESC-BARE' });
    saveMemory({ id: 'm-bare', content: 'SOUVENIR-BARE', scope: 'sp-bare' });
    saveMemory({ id: 'm-prof', content: 'SOUVENIR-PROFIL', scope: 'profile' });
    setSkillsCache([{ slug: 'docs', name: 'Docs', autotrigger: true }]);
    activeSpaceId = 'sp-bare';
  }
  it('message système = description brute de l\'Espace, rien d\'autre', function() {
    seed();
    setBareMode(true);
    try {
      expect(buildSystemMessage().content).toBe('DESC-BARE');
    } finally { setBareMode(false); activeSpaceId = DEFAULT_SPACE_ID; }
  });
  it('sans description d\'Espace : message système vide, donc omis par dispatchSend', function() {
    seed();
    activeSpaceId = DEFAULT_SPACE_ID;
    setBareMode(true);
    try {
      expect(buildSystemMessage().content).toBe('');
      expect(String(dispatchSend)).toContain('sys.content ? [sys] : []');
    } finally { setBareMode(false); }
  });
  it('désactivé : le contexte complet revient', function() {
    seed();
    setBareMode(true);
    setBareMode(false);
    var c = buildSystemMessage().content;
    expect(c.indexOf(IDENTITY_BLURB)).toBe(0);
    expect(c).toContain('PROMPT-GLOBAL-UTILISATEUR');
    expect(c).toContain('SOUVENIR-BARE');
    activeSpaceId = DEFAULT_SPACE_ID;
  });
  it('préfixe éphémère : rien par défaut, date et modèle sur demande, jamais de résumés', function() {
    seed();
    var matches = [{ convId: 'c1', title: 'T', summary: 'RESUME-INJECTE' }];
    try {
      setBareMode(true);
      withIntl(function() {
        expect(buildContextBlock(matches, 'MODELE-X')).toBe('');
      });
      setBareMode({ dateModel: true });
      withIntl(function() {
        var b = buildContextBlock(matches, 'MODELE-X');
        expect(b).toContain('Modèle : MODELE-X');
        expect(b.indexOf('RESUME-INJECTE')).toBe(-1);
      });
    } finally { setBareMode(false); activeSpaceId = DEFAULT_SPACE_ID; }
  });
  it('aucune définition d\'outil : payload (runConversation) et manifeste', function() {
    setBareMode(true);
    try {
      expect(payloadToolDefsJson()).toBe('');
      // La boucle vit dans runConversationLoop (runConversation l'enveloppe, AZ-0a).
      expect(String(runConversationLoop)).toContain('toolDefsWithheld(toolExecContext)');
    } finally { setBareMode(false); }
    expect(payloadToolDefsJson().length > 0).toBe(true);
  });
});

// Filtre du contexte (context-filter.js) : sections retirées par conversation.
describe('filtre du contexte — fonctions pures', function() {
  it('seules les sections injectées par MIAOU sont filtrables', function() {
    ['thread_history', 'thread_last_user', 'attachment_images', 'toString', ''].forEach(function(s) {
      expect(contextSourceFilterable(s)).toBe(false);
    });
    ['tool_definitions', 'summaries', 'local_restores', 'space'].forEach(function(s) {
      expect(contextSourceFilterable(s)).toBe(true);
    });
  });
  it('normalise : inconnues écartées, doublons fondus, ordre stable', function() {
    expect(normalizeContextExcluded(['summaries', 'zzz', 'root_prompt', 'summaries', 3])).toEqual(['root_prompt', 'summaries']);
    expect(normalizeContextExcluded(undefined)).toEqual([]);
  });
  it('bascule sur plusieurs cycles, et refuse une section non filtrable', function() {
    var l = [];
    for (var i = 0; i < 3; i++) {
      l = toggleContextExcluded(l, 'space'); expect(l).toEqual(['space']);
      l = toggleContextExcluded(l, 'space'); expect(l).toEqual([]);
    }
    expect(toggleContextExcluded(['space'], 'thread_history')).toEqual(['space']);
  });
  it('withholdContextParts vide la part, garde son texte, ne mute pas l\'entrée', function() {
    var src = { root: 'R', calc: 'C', space: '' };
    var out = withholdContextParts(src, ['root_prompt', 'space', 'summaries']);
    expect(out.root).toBe('');
    expect(out.calc).toBe('C');
    expect(out.withheld).toEqual({ root_prompt: 'R', space: '' });
    expect(src.root).toBe('R');
  });
  it('contextFilterPending : écart entre la sélection et l\'envoi décrit', function() {
    var entries = [{ source: 'space', excluded: true }, { source: 'root_prompt' }, { source: 'thread_history' },
      { source: 'user_prompt', blocked: true }];
    expect(contextFilterPending(entries, ['space'])).toBe(false);
    expect(contextFilterPending(entries, ['space', 'user_prompt'])).toBe(false);
    expect(contextFilterPending(entries, [])).toBe(true);
    expect(contextFilterPending(entries, ['space', 'root_prompt'])).toBe(true);
  });
});

describe('filtre du contexte — envoi et manifeste', function() {
  function withFilter(excluded, fn) {
    localStorage.clear();
    saveSettings({ contextFilter: true, systemPrompt: 'PROMPT-FILTRE', model: 'M', summaryInjectionMode: 'propose' });
    currentConvContextExcluded = excluded;
    try { return fn(); } finally { currentConvContextExcluded = null; saveSettings({ contextFilter: false }); }
  }
  function manifest() {
    var dyn = withholdContextParts({ contextDateModel: 'D', summaries: '', localRestores: '' }, contextExcludedFor());
    return contextManifestFrom(systemMessageParts(), dyn, [{ role: 'user', content: 'salut' }]);
  }
  function entry(m, source) { return m.entries.filter(function(e) { return e.source === source; }); }

  it('CHAQUE part système exclue quitte le message envoyé', function() {
    var all = withFilter([], function() { return systemMessageParts(); });
    var seen = 0;
    Object.keys(CONTEXT_FILTER_PARTS).forEach(function(source) {
      var text = all[CONTEXT_FILTER_PARTS[source]];
      if (typeof text !== 'string' || !text) return;
      seen++;
      withFilter([source], function() {
        var parts = systemMessageParts();
        expect(parts[CONTEXT_FILTER_PARTS[source]]).toBe('');
        expect(buildSystemMessage(parts).content.indexOf(text)).toBe(-1);
      });
    });
    expect(seen >= 5).toBe(true);
  });
  it('mode éteint : la sélection dort, puis revient intacte', function() {
    withFilter(['user_prompt'], function() {
      for (var i = 0; i < 2; i++) {
        saveSettings({ contextFilter: false });
        expect(buildSystemMessage().content).toContain('PROMPT-FILTRE');
        expect(contextExcludedOnScreen()).toEqual([]);
        saveSettings({ contextFilter: true });
        expect(buildSystemMessage().content.indexOf('PROMPT-FILTRE')).toBe(-1);
      }
    });
  });
  it('la ligne retirée reste au manifeste, hors total, avec son poids évité', function() {
    var before = withFilter([], manifest);
    var after = withFilter(['root_prompt'], manifest);
    var e = entry(after, 'root_prompt');
    expect(e.length).toBe(1);
    expect(e[0].excluded).toBe(true);
    expect(e[0].tokens).toBe(0);
    expect(e[0].withheldTokens).toBe(entry(before, 'root_prompt')[0].tokens);
    expect(after.totalTokens).toBe(before.totalTokens - e[0].withheldTokens);
    expect(after.entries.map(function(x) { return x.source; })).toEqual(before.entries.map(function(x) { return x.source; }));
  });
  it('définitions d\'outils : retirées du payload, ligne gardée', function() {
    withFilter(['tool_definitions'], function() {
      expect(toolDefsWithheld()).toBe(true);
      expect(payloadToolDefsJson()).toBe('');
      expect(entry(manifest(), 'tool_definitions')[0].withheldChars > 0).toBe(true);
    });
    expect(toolDefsWithheld()).toBe(false);
  });
  it('résumés : ligne offerte d\'avance, sauf injection réglée sur jamais', function() {
    withFilter([], function() {
      expect(entry(manifest(), 'summaries').length).toBe(1);
      saveSettings({ summaryInjectionMode: 'never' });
      expect(entry(manifest(), 'summaries').length).toBe(0);
    });
    // Exclue et vide : la ligne reste, sans quoi plus rien ne la rétablirait.
    withFilter(['summaries'], function() { expect(entry(manifest(), 'summaries')[0].excluded).toBe(true); });
  });
  it('mode inactif : manifeste sans ligne de filtre', function() {
    localStorage.clear();
    var m = manifest();
    expect(m.entries.some(function(e) { return e.excluded; })).toBe(false);
    expect(entry(m, 'summaries').length).toBe(0);
  });
  it('la génération en vol garde sa liste, même mode éteint', function() {
    withFilter(['space'], function() {
      var gen = createGeneration('c-filtre', [], {});
      expect(gen.contextExcluded).toEqual([]);   // autre conversation : rien
      gen.contextExcluded = ['calc_doctrine'];
      _activeGenerations.set('c-filtre', gen);
      try {
        saveSettings({ contextFilter: false });
        expect(contextExcludedFor({ convId: 'c-filtre', spaceId: 'x' })).toEqual(['calc_doctrine']);
        expect(contextExcludedFor()).toEqual([]);
      } finally { _activeGenerations.delete('c-filtre'); }
    });
  });
  it('mode bare : cases vides et verrouillées, puis sélection rendue', function() {
    withFilter(['space'], function() {
      setBareMode(true);
      try {
        var lock = contextFilterLockReason();
        expect(lock).toContain('Mode bare');
        var e = entry(manifest(), 'root_prompt')[0];
        expect(e.excluded).toBe(true);
        var html = contextFilterCheckbox(e, contextExcludedOnScreen(), lock);
        expect(html).toContain(' disabled');
        expect(html.indexOf(' checked')).toBe(-1);
        onToggleContextSource('root_prompt');
      } finally { setBareMode(false); }
      expect(contextFilterLockReason()).toBe('');
      expect(contextExcludedOnScreen()).toEqual(['space']);
      expect(contextFilterCheckbox(entry(manifest(), 'root_prompt')[0], ['space'], '')).toContain(' checked');
    });
  });
  it('cases : historique coché et verrouillé, prompt exclu par l\'Espace vide et verrouillé', function() {
    var h = contextFilterCheckbox({ source: 'thread_history', label: 'H' }, [], '');
    expect(h).toContain(' checked disabled');
    var u = contextFilterCheckbox({ source: 'user_prompt', label: 'U', blocked: true }, [], '');
    expect(u.indexOf(' checked')).toBe(-1);
    expect(u).toContain(' disabled');
  });
  it('un geste enregistre la sélection à l\'écran', function() {
    withFilter(null, function() {
      onToggleContextSource('calc_doctrine');
      expect(currentConvContextExcluded).toEqual(['calc_doctrine']);
      onToggleContextSource('calc_doctrine');
      expect(currentConvContextExcluded).toEqual([]);
    });
  });
});

describe('contextWindowFor (lot AF : par serveur et modèle)', function() {
  it('rien de connu → null (inconnu)', function() {
    localStorage.clear();
    expect(contextWindowFor('any-model')).toBe(null);
  });
  it('saisie sur la carte du serveur actif, pour CE modèle seulement', function() {
    localStorage.clear();
    saveApiServersRaw([{ id: 'sCW', name: 'x', url: 'https://h/v1', key: '', model: 'm1', contextWindows: { m1: 128000 } }]);
    setActiveApiServerId('sCW');
    expect(contextWindowFor('m1')).toBe(128000);
    expect(contextWindowFor('m2')).toBe(null);
    expect(contextWindowInfo('m1').source).toBe('user');
  });
  it('le champ global des réglages n\'est plus lu', function() {
    localStorage.clear();
    saveSettings({ contextWindow: '128000' });
    expect(contextWindowFor('any-model')).toBe(null);
  });
  it('maximum déclaré persisté, lu pour le serveur actif', function() {
    localStorage.clear();
    saveApiServersRaw([{ id: 'sCW', name: 'x', url: 'https://h/v1', key: '', model: 'm1' }]);
    setActiveApiServerId('sCW');
    recordListedModelProps(getApiServer('sCW'), ['m1'],
      { m1: modelPropsRecord(262144, 'models:max_context_length', null) });
    expect(contextWindowInfo('m1')).toEqual({ value: 262144, source: 'declared', at: null });
  });
});

describe('resolveContextWindow (chaîne de précédence)', function() {
  var START = 1000000;
  function rec(o) {
    return modelPropsRecord(o.max || null, o.max ? 'x' : null, null, o.conf || null,
      o.served ? { value: o.served, at: o.at } : null);
  }
  it('servie mesurée pendant la session : prime sur tout', function() {
    expect(resolveContextWindow(rec({ max: 262144, conf: 65536, served: 32768, at: START + 1 }), 100000, 8192, START))
      .toEqual({ value: 32768, source: 'served-now', at: START + 1 });
  });
  it('num_ctx du Modelfile : prime sur une mesure d\'une session antérieure', function() {
    expect(resolveContextWindow(rec({ max: 262144, conf: 65536, served: 32768, at: START - 1 }), 100000, 8192, START))
      .toEqual({ value: 65536, source: 'configured', at: null });
  });
  it('dernière mesure : prime sur la saisie (une mesure n\'est jamais écrasée)', function() {
    expect(resolveContextWindow(rec({ max: 262144, served: 32768, at: START - 1 }), 100000, 8192, START))
      .toEqual({ value: 32768, source: 'served-last', at: START - 1 });
  });
  it('saisie : prime sur le maximum déclaré', function() {
    expect(resolveContextWindow(rec({ max: 262144 }), 100000, 8192, START))
      .toEqual({ value: 100000, source: 'user', at: null });
  });
  it('maximum déclaré, puis défaut de build, puis rien', function() {
    expect(resolveContextWindow(rec({ max: 262144 }), null, 8192, START).source).toBe('declared');
    expect(resolveContextWindow(rec({}), null, 8192, START)).toEqual({ value: 8192, source: 'build', at: null });
    expect(resolveContextWindow(null, null, 0, START)).toEqual({ value: null, source: null, at: null });
  });
});

describe('normalizeApiServer : contextWindows', function() {
  it('garde les entiers positifs, jette le reste', function() {
    var s = normalizeApiServer({ url: 'u', contextWindows: { a: 32768, b: 0, c: '1000', d: 1.5, e: -3 } });
    expect(s.contextWindows).toEqual({ a: 32768 });
  });
  it('absent → map vide', function() {
    expect(normalizeApiServer({ url: 'u' }).contextWindows).toEqual({});
  });
});

describe('libellés de fenêtre (inspecteur, carte serveur)', function() {
  var NOW = new Date(2026, 8, 23, 12, 0).getTime();
  it('formatTokenCount groupe par milliers (espace fine)', function() {
    expect(formatTokenCount(262144)).toBe('262\u202f144');
    expect(formatTokenCount(512)).toBe('512');
  });
  it('ligne d\'inspecteur : valeur ET source, chacune des six sources a son libellé', function() {
    ['served-now', 'configured', 'served-last', 'user', 'declared', 'build'].forEach(function(src) {
      var line = formatContextWindowLine({ value: 32768, source: src, at: NOW - 86400000 }, NOW);
      expect(line).toContain('32\u202f768 tokens — ');
      expect(contextWindowSourceLabel({ source: src, at: NOW }, NOW).length > 0).toBe(true);
    });
  });
  it('mesure et saisie se distinguent par « réelle » / « théorique »', function() {
    expect(contextWindowSourceLabel({ source: 'served-now' }, NOW)).toContain('réelle');
    expect(contextWindowSourceLabel({ source: 'served-last', at: NOW - 86400000 }, NOW)).toContain('hier');
    expect(contextWindowSourceLabel({ source: 'user' }, NOW)).toContain('théorique');
    expect(contextWindowSourceLabel({ source: 'build' }, NOW)).toContain('théorique');
  });
  it('fenêtre inconnue : dit pourquoi et où la saisir', function() {
    expect(formatContextWindowLine({ value: null, source: null }, NOW)).toContain('fiche du serveur');
  });
  it('hint de carte : une mesure prime sur la saisie, un maximum déclaré lui cède', function() {
    expect(contextWindowCardHint('m', { value: 32768, source: 'served-last', at: NOW }, 0, NOW)).toContain('prime sur une valeur saisie');
    expect(contextWindowCardHint('m', { value: 65536, source: 'configured', at: null }, 0, NOW)).toContain('prime sur une valeur saisie');
    expect(contextWindowCardHint('m', { value: 262144, source: 'declared', at: null }, 0, NOW)).toContain('la remplace');
  });
  it('hint de carte : rien de connu, avec ou sans défaut d\'installation', function() {
    expect(contextWindowCardHint('m', { value: null, source: null }, 0, NOW)).toContain('ne déclare pas');
    expect(contextWindowCardHint('m', { value: null, source: null }, 32768, NOW)).toContain('Vide\u00a0: 32\u202f768 tokens');
    expect(contextWindowCardHint('', null, 0, NOW)).toContain('Choisir d\'abord un modèle');
  });
});

describe('formatModelCapsLine (inspecteur, lot AF)', function() {
  it('capacités déclarées, inconnue nommée comme telle', function() {
    expect(formatModelCapsLine({ vision: true, tools: true, thinking: null }, { enabled: true, source: 'declared' }))
      .toBe('Capacités déclarées par le serveur\u00a0: lecture d\'images\u00a0✓, outils\u00a0✓, raisonnement inconnu.');
  });
  it('outils déclarés absents : dit qu\'ils partent quand même', function() {
    expect(formatModelCapsLine({ vision: false, tools: false, thinking: false }, { enabled: false, source: 'declared' }))
      .toContain('Les outils sont envoyés quand même.');
  });
  it('rien de déclaré, avec ou sans « Sans vision » manuel', function() {
    var unk = { vision: null, tools: null, thinking: null };
    expect(formatModelCapsLine(unk, { enabled: true, source: 'unknown' })).toBe('Capacités du modèle\u00a0: non déclarées par le serveur.');
    expect(formatModelCapsLine(unk, { enabled: false, source: 'manual' })).toContain('Marqué «\u00a0Sans vision\u00a0»');
  });
  it('niveaux de raisonnement déclarés, avec les libellés du menu', function() {
    expect(formatModelCapsLine({ vision: true, tools: true, thinking: true }, { enabled: true, source: 'declared' },
      { levels: ['none', true], default: null }))
      .toBe('Capacités déclarées par le serveur\u00a0: lecture d\'images\u00a0✓, outils\u00a0✓, raisonnement\u00a0✓ (niveaux\u00a0: none, activé).');
  });
  it('niveaux appris d\'un refus : dit comme tels', function() {
    expect(formatModelCapsLine({ vision: true, tools: true, thinking: true }, { enabled: true, source: 'declared' },
      { levels: ['none', 'high'], default: null }, true))
      .toContain('raisonnement\u00a0✓ (niveaux appris d\'un refus\u00a0: none, high).');
    expect(formatModelCapsLine({ vision: null, tools: null, thinking: null }, { enabled: true, source: 'unknown' },
      { levels: ['none', 'high'], default: null }, true))
      .toBe('Capacités du modèle\u00a0: non déclarées par le serveur. Niveaux de raisonnement appris d\'un refus\u00a0: none, high.');
  });
  it('raisonnement déclaré absent : niveaux tus', function() {
    expect(formatModelCapsLine({ vision: true, tools: true, thinking: false }, { enabled: true, source: 'declared' },
      { levels: ['low'], default: null })).toContain('raisonnement\u00a0✗.');
  });
});

describe('composerReasoningShortLabel (forme courte de la pilule)', function() {
  it('« défaut (niveau) » → le niveau seul', function() {
    expect(composerReasoningShortLabel('défaut (high)')).toBe('high');
  });
  it('tout autre libellé intact', function() {
    expect(composerReasoningShortLabel('défaut')).toBe('défaut');
    expect(composerReasoningShortLabel('low')).toBe('low');
    expect(composerReasoningShortLabel('')).toBe('');
    expect(composerReasoningShortLabel(null)).toBe('');
  });
});

describe('composerReasoningOptions (menu du composer)', function() {
  it('rien de déclaré → liste statique', function() {
    expect(composerReasoningOptions(null)).toBe(REASONING_EFFORT_OPTIONS);
  });
  it('déclaré : « défaut » nomme le défaut du modèle, puis les choix', function() {
    expect(composerReasoningOptions({ levels: ['high', 'medium', 'low'], default: 'medium' }))
      .toEqual([{ value: '', label: 'défaut (medium)' }, { value: 'low', label: 'low' },
        { value: 'medium', label: 'medium' }, { value: 'high', label: 'high' }]);
  });
  it('niveaux refusés retirés de la liste statique (cas mesuré : none et high seuls acceptés)', function() {
    expect(composerReasoningOptions(null, ['low', 'medium']).map(function(o) { return o.value; }))
      .toEqual(['', 'none', 'high']);
  });
  it('niveau refusé retiré des déclarés, et ne nomme plus le défaut', function() {
    expect(composerReasoningOptions({ levels: ['low', 'medium', 'high'], default: 'medium' }, ['medium']))
      .toEqual([{ value: '', label: 'défaut' }, { value: 'low', label: 'low' }, { value: 'high', label: 'high' }]);
  });
  it('sans défaut déclaré : « défaut » nu', function() {
    expect(composerReasoningOptions({ levels: ['none', true], default: null })[0]).toEqual({ value: '', label: 'défaut' });
  });
});

describe('fenêtre de contexte : forme compacte (formatContextWindowCompact)', function() {
  it('kilo en puissances de 1024', function() {
    expect(formatContextWindowCompact(32768)).toBe('32 k');
    expect(formatContextWindowCompact(131072)).toBe('128 k');
  });
  it('méga entier ou à une décimale, virgule française', function() {
    expect(formatContextWindowCompact(1048576)).toBe('1 M');
    expect(formatContextWindowCompact(1572864)).toBe('1,5 M');
  });
  it('rien de connu : chaîne vide', function() {
    expect(formatContextWindowCompact(0)).toBe('');
    expect(formatContextWindowCompact(null)).toBe('');
  });
});
