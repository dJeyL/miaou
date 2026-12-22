// tests/test-skills.js — fonctions pures des skills (stage 1).
// IDB n'est pas disponible sous QuickJS : seuls le cache mémoire, la validation,
// le parsing slash et les chemins d'erreur SYNCHRONES des outils sont couverts.
// Les chemins async (lecture du contenu en IDB) se vérifient à la main.

function ct(name, args) { return flattenToolResult(callTool(name, args)); }

describe('validateSkillSlug', function() {
  it('refuse un slug vide', function() {
    expect(validateSkillSlug('', [])).toContain('requis');
    expect(validateSkillSlug('   ', [])).toContain('requis');
  });
  it('refuse les espaces', function() {
    expect(validateSkillSlug('mon skill', [])).toContain('espace');
  });
  it('refuse la barre oblique', function() {
    expect(validateSkillSlug('a/b', [])).toContain('/');
  });
  it('refuse un charset hors [A-Za-z0-9_-]', function() {
    expect(validateSkillSlug('héhé', [])).toContain('autorisés');
    expect(validateSkillSlug('a.b', [])).toContain('autorisés');
  });
  it('refuse un slug trop long', function() {
    var long = '';
    for (var i = 0; i < 60; i++) long += 'x';
    expect(validateSkillSlug(long, [])).toContain('long');
  });
  it('refuse un doublon', function() {
    expect(validateSkillSlug('revue', ['revue', 'autre'])).toContain('utilisé');
  });
  it('accepte un slug valide unique', function() {
    expect(validateSkillSlug('revue-code_1', ['autre'])).toBe(null);
  });
  // AE-9 : le slug d'une commande MIAOU est réservé, et le refus dit POURQUOI.
  it('refuse un slug réservé à une commande MIAOU', function() {
    expect(validateSkillSlug('compact', [])).toContain('commande');
  });
  it('réserve TOUS les slugs du registre, jamais un littéral', function() {
    // Lit la source vivante : une commande ajoutée à MIAOU_COMMANDS est
    // réservée sans toucher à ce test (et sans qu'il périme en silence).
    commandSlugs().forEach(function(slug) {
      expect(validateSkillSlug(slug, [])).toContain('réservé');
    });
  });
  it('refuse le slug réservé AVANT le doublon (message spécifique)', function() {
    // Non-vacuité : si la garde passait après l'unicité, une skill `compact`
    // déjà en base rendrait « déjà utilisé », qui n'explique rien.
    expect(validateSkillSlug('compact', ['compact'])).toContain('commande');
  });
});

describe('matchMiaouCommand', function() {
  it('reconnaît le littéral seul', function() {
    expect(matchMiaouCommand('/compact')).toBe('compact');
  });
  it('trime avant de comparer', function() {
    expect(matchMiaouCommand('  /compact  ')).toBe('compact');
    expect(matchMiaouCommand('/compact\n')).toBe('compact');
  });
  // Condition 3 du § 4.7 : plus serrée que « commence par ».
  it('refuse un littéral qui porte autre chose', function() {
    expect(matchMiaouCommand('/compact et au fait, merci')).toBe(null);
    expect(matchMiaouCommand('/compact maintenant')).toBe(null);
  });
  it('refuse un slash ailleurs qu\'en tête', function() {
    expect(matchMiaouCommand('tiens /compact')).toBe(null);
  });
  it('refuse un slug inconnu et une entrée vide', function() {
    expect(matchMiaouCommand('/compacter')).toBe(null);
    expect(matchMiaouCommand('/')).toBe(null);
    expect(matchMiaouCommand('')).toBe(null);
    expect(matchMiaouCommand(null)).toBe(null);
  });
  it('reconnaît chaque slug du registre', function() {
    commandSlugs().forEach(function(slug) {
      expect(matchMiaouCommand('/' + slug)).toBe(slug);
    });
  });
});

describe('matchCommandCompletions', function() {
  it('matche sur un préfixe de slug', function() {
    expect(matchCommandCompletions('com').map(function(c) { return c.slug; })).toEqual(['compact']);
  });
  it('matche aussi sur le libellé', function() {
    expect(matchCommandCompletions('contexte').length > 0).toBe(true);
  });
  it('rend tout le registre sur une saisie vide', function() {
    expect(matchCommandCompletions('').length).toBe(commandSlugs().length);
  });
  it('rend une liste vide sur un non-match', function() {
    expect(matchCommandCompletions('zzz').length).toBe(0);
  });
  // Séparation délibérée des deux purs : verser les commandes dans
  // matchSkillCompletions les ferait apparaître dans le sous-mode `skill` de la
  // palette de commandes (ui.js), qui n'appelle que celle-là.
  it('reste distincte de matchSkillCompletions', function() {
    setSkillsCache([{ slug: 'revue', name: 'Revue', enabled: true }]);
    expect(matchSkillCompletions('com').length).toBe(0);
    setSkillsCache([]);
  });
});

describe('commandFormRefusal', function() {
  it('nomme la commande et sa contrainte de forme', function() {
    var msg = commandFormRefusal('compact');
    expect(msg).toContain('/compact');
    expect(msg).toContain('seule');
  });
});

describe('commandContextRefusal (revue 2026-09-22)', function() {
  // Servi a une commande BIEN FORMEE : il ne doit jamais accuser la forme,
  // ce que faisait commandFormRefusal sur ces deux chemins.
  it('pendant une generation : nomme la borne, jamais la forme', function() {
    var msg = commandContextRefusal('compact', 'generating');
    expect(msg).toContain('/compact');
    expect(msg).toContain('génération');
    expect(msg.indexOf('seule') >= 0).toBe(false);
  });
  it('en edition : nomme l edition, jamais la forme', function() {
    var msg = commandContextRefusal('compact', 'editing');
    expect(msg).toContain('/compact');
    expect(msg).toContain('message passé');
    expect(msg.indexOf('seule') >= 0).toBe(false);
  });
});

describe('findSlashTriggers', function() {
  it('détecte un trigger en position 0', function() {
    var t = findSlashTriggers('/revue ce fichier');
    expect(t.length).toBe(1);
    expect(t[0].slug).toBe('revue');
    expect(t[0].atStart).toBe(true);
    expect(t[0].start).toBe(0);
  });
  it('détecte un trigger mid-string précédé d\'un espace', function() {
    var t = findSlashTriggers('avant /audit après');
    expect(t.length).toBe(1);
    expect(t[0].slug).toBe('audit');
    expect(t[0].atStart).toBe(false);
    expect(t[0].start).toBe(6);
  });
  it('ne déclenche PAS sur un / non précédé d\'espace (URL, and/or)', function() {
    expect(findSlashTriggers('voir https://exemple.com').length).toBe(0);
    expect(findSlashTriggers('fromage and/or vin').length).toBe(0);
  });
  it('détecte plusieurs occurrences, dans l\'ordre', function() {
    var t = findSlashTriggers('/revue ce fichier puis /audit la sécu');
    expect(t.length).toBe(2);
    expect(t[0].slug).toBe('revue');
    expect(t[1].slug).toBe('audit');
  });
  it('trigger précédé d\'un saut de ligne', function() {
    var t = findSlashTriggers('texte\n/revue');
    expect(t.length).toBe(1);
    expect(t[0].slug).toBe('revue');
  });
  it('slug vide (juste un /) reste un trigger valide', function() {
    var t = findSlashTriggers('/');
    expect(t.length).toBe(1);
    expect(t[0].slug).toBe('');
    expect(t[0].atStart).toBe(true);
  });
});

describe('bakeSkillMessage', function() {
  it('concatène littéral et corps de la skill (un seul, étiqueté)', function() {
    expect(bakeSkillMessage('/revue go', [{ slug: 'revue', content: 'INSTRUCTIONS' }]))
      .toBe('/revue go\n\n--- skill: revue ---\nINSTRUCTIONS\n--- /skill: revue ---');
  });
  it('corps vide ou liste vide → littéral seul', function() {
    expect(bakeSkillMessage('/revue', [{ slug: 'revue', content: '   ' }])).toBe('/revue');
    expect(bakeSkillMessage('/revue', [])).toBe('/revue');
    expect(bakeSkillMessage('/revue', null)).toBe('/revue');
  });
  it('tolère un élément null/incomplet dans resolved (garde-fou, pas de TypeError)', function() {
    expect(bakeSkillMessage('txt', [null, { slug: 'a' }, { slug: 'b', content: 'C' }]))
      .toBe('txt\n\n--- skill: b ---\nC\n--- /skill: b ---');
  });
  it('plusieurs skills : blocs étiquetés en fin de message, dans l\'ordre', function() {
    var out = bakeSkillMessage('/revue ce fichier puis /audit la sécu', [
      { slug: 'revue', content: 'CONTENU_REVUE' },
      { slug: 'audit', content: 'CONTENU_AUDIT' },
    ]);
    expect(out).toBe(
      '/revue ce fichier puis /audit la sécu\n\n' +
      '--- skill: revue ---\nCONTENU_REVUE\n--- /skill: revue ---\n\n' +
      '--- skill: audit ---\nCONTENU_AUDIT\n--- /skill: audit ---'
    );
  });
});

describe('cache skills — synchronisation', function() {
  it('setSkillsCache ne garde que la méta (pas le content)', function() {
    setSkillsCache([{ slug: 'a', name: 'A', description: 'd', enabled: true, content: 'SECRET' }]);
    var meta = getSkillMeta('a');
    expect(meta.slug).toBe('a');
    expect(meta.name).toBe('A');
    expect(meta.content).toBe(undefined);
  });
  it('upsertSkillCache insère puis remplace en place', function() {
    setSkillsCache([]);
    upsertSkillCache({ slug: 'x', name: 'X1' });
    expect(getSkillMeta('x').name).toBe('X1');
    upsertSkillCache({ slug: 'x', name: 'X2' });
    expect(getSkillMeta('x').name).toBe('X2');
    expect(listAllSkillsCache().length).toBe(1);   // pas de doublon
  });
  it('removeSkillCache retire l\'entrée', function() {
    setSkillsCache([{ slug: 'a' }, { slug: 'b' }]);
    removeSkillCache('a');
    expect(getSkillMeta('a')).toBe(null);
    expect(getSkillMeta('b').slug).toBe('b');
  });
  it('enabled par défaut true ; false respecté', function() {
    setSkillsCache([{ slug: 'on' }, { slug: 'off', enabled: false }]);
    expect(getSkillMeta('on').enabled).toBe(true);
    expect(getSkillMeta('off').enabled).toBe(false);
  });
  it('listEnabledSkills exclut les désactivés', function() {
    setSkillsCache([{ slug: 'on' }, { slug: 'off', enabled: false }]);
    var slugs = listEnabledSkills().map(function(s) { return s.slug; });
    expect(slugs).toEqual(['on']);
  });
  it('matchSkillCompletions filtre activés sur slug ET name', function() {
    setSkillsCache([
      { slug: 'revue', name: 'Revue de code' },
      { slug: 'resume', name: 'Synthèse' },
      { slug: 'cache', name: 'revue archivée', enabled: false },
    ]);
    var bySlug = matchSkillCompletions('rev').map(function(s) { return s.slug; });
    expect(bySlug).toEqual(['revue']);
    // 'synth' matche le name de resume ; la skill désactivée 'cache' (name « revue ») exclue
    var byName = matchSkillCompletions('synth').map(function(s) { return s.slug; });
    expect(byName).toEqual(['resume']);
  });
  // Une skill système n'est proposée que si son cartouche le demande ; le
  // filtre vit dans matchSkillCompletions et PAS dans listEnabledSkills, qui
  // sert aussi skills__list, le bloc autotrigger et la reconnaissance à l'envoi.
  it('matchSkillCompletions masque les skills système sauf userInvocable', function() {
    setSkillsCache([
      { slug: 'mes-notes', name: 'Notes' },
      { slug: 'docs', name: 'Documents', system: true },
      { slug: 'mermaid', name: 'Diagrammes', system: true, userInvocable: true },
    ]);
    var offered = matchSkillCompletions('').map(function(s) { return s.slug; });
    expect(offered).toEqual(['mes-notes', 'mermaid']);
    var enabled = listEnabledSkills().map(function(s) { return s.slug; });
    expect(enabled).toEqual(['mes-notes', 'docs', 'mermaid']);
    expect(getSkillMeta('docs').enabled).toBe(true);
  });
  it('userInvocable par défaut false, projeté par le cache', function() {
    setSkillsCache([{ slug: 'a', system: true }, { slug: 'b', system: true, userInvocable: true }]);
    expect(getSkillMeta('a').userInvocable).toBe(false);
    expect(getSkillMeta('b').userInvocable).toBe(true);
  });
  it('autotrigger par défaut false (opposé de enabled) ; true respecté', function() {
    setSkillsCache([{ slug: 'a' }, { slug: 'b', autotrigger: true }]);
    expect(getSkillMeta('a').autotrigger).toBe(false);
    expect(getSkillMeta('b').autotrigger).toBe(true);
  });
});

describe('getAutotriggerSkillsMeta (stage 2)', function() {
  it('liste vide si aucune skill autotrigger', function() {
    setSkillsCache([{ slug: 'a' }, { slug: 'b', enabled: false, autotrigger: true }]);
    expect(getAutotriggerSkillsMeta()).toEqual([]);
  });
  it('exclut une skill autotrigger mais désactivée', function() {
    setSkillsCache([{ slug: 'a', enabled: false, autotrigger: true }]);
    expect(getAutotriggerSkillsMeta()).toEqual([]);
  });
  it('inclut seulement enabled ET autotrigger, forme {slug, name, description, system}', function() {
    setSkillsCache([
      { slug: 'a', name: 'A', description: 'desc-a', autotrigger: true },
      { slug: 'b', name: 'B', description: 'desc-b' },                       // pas autotrigger
      { slug: 'c', name: 'C', description: 'desc-c', autotrigger: true, enabled: false },
    ]);
    var out = getAutotriggerSkillsMeta();
    expect(out.length).toBe(1);
    expect(out[0]).toEqual({ slug: 'a', name: 'A', description: 'desc-a', system: false });
  });
  it('propage system: true (l\'énumération doit pouvoir le signaler au modèle)', function() {
    setSkillsCache([{ slug: 'mermaid', name: 'Mermaid', description: 'd', autotrigger: true, system: true }]);
    expect(getAutotriggerSkillsMeta()[0].system).toBe(true);
  });
});

describe('buildSkillsContextBlock — marquage des skills système', function() {
  it('marque [système] la ligne d\'une skill système et pas celle d\'une skill utilisateur', function() {
    setSkillsCache([
      { slug: 'mermaid', name: 'Mermaid', description: 'd1', autotrigger: true, system: true },
      { slug: 'revue', name: 'Revue', description: 'd2', autotrigger: true },
    ]);
    var block = buildSkillsContextBlock();
    expect(block.indexOf('- [slug: mermaid] [système] Mermaid') >= 0).toBe(true);
    expect(block.indexOf('- [slug: revue] Revue') >= 0).toBe(true);
  });
  it('ajoute la phrase d\'immuabilité quand au moins une skill système est listée', function() {
    setSkillsCache([{ slug: 'mermaid', name: 'Mermaid', description: 'd', autotrigger: true, system: true }]);
    expect(buildSkillsContextBlock().indexOf('ni les modifier ni les supprimer') >= 0).toBe(true);
  });
  it('omet la phrase quand aucune skill système n\'est listée', function() {
    setSkillsCache([{ slug: 'revue', name: 'Revue', description: 'd', autotrigger: true }]);
    var block = buildSkillsContextBlock();
    expect(block.indexOf('[système]') >= 0).toBe(false);
    expect(block.indexOf('ni les modifier ni les supprimer') >= 0).toBe(false);
  });
  it('bloc vide si aucune skill autotrigger', function() {
    setSkillsCache([{ slug: 'revue', name: 'Revue' }]);
    expect(buildSkillsContextBlock()).toBe('');
  });
});

describe('miaou__skills__list — outil', function() {
  it('renvoie uniquement les skills activés (slug, name, description, system)', function() {
    setSkillsCache([
      { slug: 'on', name: 'On', description: 'desc', content: 'X' },
      { slug: 'off', name: 'Off', enabled: false },
    ]);
    var out = ct('miaou__skills__list', {});
    var parsed = JSON.parse(out);
    expect(parsed.length).toBe(1);
    expect(parsed[0].slug).toBe('on');
    expect(parsed[0].description).toBe('desc');
    expect(parsed[0].system).toBe(false);
    expect(out.indexOf('off')).toBe(-1);   // désactivé jamais exposé
  });
  it('expose system: true pour une skill système (le modèle sait avant d\'écrire)', function() {
    setSkillsCache([{ slug: 'mermaid', name: 'Mermaid', description: 'd', system: true }]);
    expect(JSON.parse(ct('miaou__skills__list', {}))[0].system).toBe(true);
  });
  it('liste vide → tableau JSON vide', function() {
    setSkillsCache([]);
    expect(ct('miaou__skills__list', {})).toBe('[]');
  });
  it('pousse un ack skill_list avec le compte des skills activés', function() {
    setSkillsCache([{ slug: 'a' }, { slug: 'b' }, { slug: 'off', enabled: false }]);
    clearPendingToolAcks();
    ct('miaou__skills__list', {});
    var acks = getPendingToolAcks();
    expect(acks.length).toBe(1);
    expect(acks[0].kind).toBe('skill_list');
    expect(acks[0].count).toBe(2);   // 'off' désactivé exclu
  });
  it('ackLabel skill_list : branches 0 / 1 / n / null', function() {
    expect(ackLabel('skill_list', { count: 0 })).toContain('Aucune');
    expect(ackLabel('skill_list', { count: 1 })).toBe('1 skill listée');
    expect(ackLabel('skill_list', { count: 3 })).toBe('3 skills listées');
    expect(ackLabel('skill_list', {})).toContain('?');
  });
  it('ackLabel skill_list : intent préfixe le libellé', function() {
    expect(ackLabel('skill_list', { count: 3, intent: 'trouver un outil' })).toBe('trouver un outil\u00a0: 3 skills listées');
    expect(ackLabel('skill_list', { count: 0, intent: 'trouver un outil' })).toBe('trouver un outil\u00a0: Aucune skill disponible');
  });
});

describe('miaou__skills__read — chemins d\'erreur synchrones', function() {
  it('slug manquant', function() {
    setSkillsCache([]);
    expect(ct('miaou__skills__read', {})).toContain('manquant');
  });
  it('slug inconnu → introuvable', function() {
    setSkillsCache([{ slug: 'autre' }]);
    expect(ct('miaou__skills__read', { slug: 'absent' })).toContain('introuvable');
  });
  it('skill désactivée → erreur désactivée (jamais de contenu)', function() {
    setSkillsCache([{ slug: 'off', name: 'Off', enabled: false }]);
    var out = ct('miaou__skills__read', { slug: 'off' });
    expect(out).toContain('désactivé');
  });
});

describe('slugifySkillName', function() {
  it('minuscules, espaces → tirets', function() {
    expect(slugifySkillName('Revue de Code')).toBe('revue-de-code');
  });
  it('caractères hors charset retirés', function() {
    expect(slugifySkillName('Revue: Code!')).toBe('revue-code');
  });
  it('tirets multiples et bords nettoyés', function() {
    expect(slugifySkillName('  --revue--code--  ')).toBe('revue-code');
  });
  it('null/undefined → chaîne vide', function() {
    expect(slugifySkillName(null)).toBe('');
    expect(slugifySkillName(undefined)).toBe('');
  });
});

describe('parseSkillFrontmatter', function() {
  it('absence de cartouche → null', function() {
    expect(parseSkillFrontmatter('Corps sans cartouche.')).toBe(null);
    expect(parseSkillFrontmatter('')).toBe(null);
  });
  it('extrait name/description/disable-model-invocation', function() {
    var text = '---\nname: handoff\ndescription: Compact la conversation.\ndisable-model-invocation: true\n---\n\nCorps.';
    var fm = parseSkillFrontmatter(text);
    expect(fm.name).toBe('handoff');
    expect(fm.description).toBe('Compact la conversation.');
    expect(fm.disableModelInvocation).toBe(true);
  });
  it('clé absente du cartouche → champ null (ne pas toucher au formulaire)', function() {
    var text = '---\nname: solo\n---\nCorps.';
    var fm = parseSkillFrontmatter(text);
    expect(fm.name).toBe('solo');
    expect(fm.description).toBe(null);
    expect(fm.disableModelInvocation).toBe(null);
  });
  it('disable-model-invocation absent ou false → false/null distingués', function() {
    var text = '---\nname: x\ndisable-model-invocation: false\n---\n';
    expect(parseSkillFrontmatter(text).disableModelInvocation).toBe(false);
  });
  it('valeurs entre guillemets dépouillées', function() {
    var text = '---\nname: "avec guillemets"\ndescription: \'simples\'\n---\n';
    var fm = parseSkillFrontmatter(text);
    expect(fm.name).toBe('avec guillemets');
    expect(fm.description).toBe('simples');
  });
  it('cartouche non fermé (pas de second ---) → null', function() {
    expect(parseSkillFrontmatter('---\nname: x\nsans fermeture')).toBe(null);
  });
});

describe('parseSkillFrontmatter — metadata.title', function() {
  it('metadata: puis title indenté → title extrait', function() {
    var text = '---\nname: revue-de-code\nmetadata:\n  title: Revue de code approfondie\n---\nCorps.';
    var fm = parseSkillFrontmatter(text);
    expect(fm.name).toBe('revue-de-code');
    expect(fm.title).toBe('Revue de code approfondie');
  });
  it('title RACINE ignoré (extension posée sous metadata uniquement)', function() {
    var fm = parseSkillFrontmatter('---\nname: x\ntitle: Racine\n---\n');
    expect(fm.title).toBe(null);
  });
  it('clé indentée sous une autre clé que metadata → ignorée', function() {
    var fm = parseSkillFrontmatter('---\nname: x\nautre:\n  title: Piégé\n---\n');
    expect(fm.title).toBe(null);
  });
  it('metadata absent → title null', function() {
    expect(parseSkillFrontmatter('---\nname: x\n---\n').title).toBe(null);
  });
  it('clé racine après un bloc metadata reste lue', function() {
    var fm = parseSkillFrontmatter('---\nmetadata:\n  title: T\ndescription: Après le bloc.\n---\n');
    expect(fm.title).toBe('T');
    expect(fm.description).toBe('Après le bloc.');
  });
});

describe('skillDisplayNameFromSlug', function() {
  it('tirets et underscores → espaces, initiale capitalisée', function() {
    expect(skillDisplayNameFromSlug('revue-de-code')).toBe('Revue de code');
    expect(skillDisplayNameFromSlug('hand_off')).toBe('Hand off');
  });
  it('casse interne préservée (acronyme)', function() {
    expect(skillDisplayNameFromSlug('audit-SQL')).toBe('Audit SQL');
  });
  it('slug vide → chaîne vide', function() {
    expect(skillDisplayNameFromSlug('')).toBe('');
    expect(skillDisplayNameFromSlug(null)).toBe('');
  });
});

describe('skillSlugFromFilename', function() {
  it('extension retirée', function() {
    expect(skillSlugFromFilename('revue-de-code.md')).toBe('revue-de-code');
  });
  it('SKILL.md ne porte aucune information → chaîne vide', function() {
    expect(skillSlugFromFilename('SKILL.md')).toBe('');
    expect(skillSlugFromFilename('skill.md')).toBe('');
  });
  it('chemin : seul le nom de base compte', function() {
    expect(skillSlugFromFilename('/tmp/dossier/Revue de Code.md')).toBe('revue-de-code');
  });
  it('absent → chaîne vide', function() {
    expect(skillSlugFromFilename(null)).toBe('');
  });
});

describe('resolveSkillIdentity', function() {
  it('name du cartouche → slug, nom dérivé du slug', function() {
    var id = resolveSkillIdentity({ name: 'revue-de-code', title: null }, 'SKILL.md');
    expect(id.slug).toBe('revue-de-code');
    expect(id.name).toBe('Revue de code');
  });
  it('metadata.title prime sur la dérivation', function() {
    var id = resolveSkillIdentity({ name: 'revue-de-code', title: 'Ma revue maison' }, null);
    expect(id.slug).toBe('revue-de-code');
    expect(id.name).toBe('Ma revue maison');
  });
  it('name hors charset → slugifié', function() {
    expect(resolveSkillIdentity({ name: 'Revue: Code!', title: null }, null).slug).toBe('revue-code');
  });
  it('cartouche sans name → repli sur le nom de fichier', function() {
    var id = resolveSkillIdentity({ name: null, title: null }, 'handoff.md');
    expect(id.slug).toBe('handoff');
    expect(id.name).toBe('Handoff');
  });
  it('pas de cartouche du tout → repli sur le nom de fichier', function() {
    var id = resolveSkillIdentity(null, 'mon-outil.md');
    expect(id.slug).toBe('mon-outil');
    expect(id.name).toBe('Mon outil');
  });
  it('rien à dériver → slug et nom vides (saisie manuelle)', function() {
    var id = resolveSkillIdentity(null, 'SKILL.md');
    expect(id.slug).toBe('');
    expect(id.name).toBe('');
  });
  it('title seul sans slug résoluble → nom vide (pas de skill sans identité)', function() {
    var id = resolveSkillIdentity({ name: null, title: 'Titre orphelin' }, 'SKILL.md');
    expect(id.slug).toBe('');
    expect(id.name).toBe('Titre orphelin');
  });
});

describe('resolveSkillDropTarget', function() {
  it('pas de cartouche → création, slug vide', function() {
    var t = resolveSkillDropTarget(null, ['autre']);
    expect(t.mode).toBe('create');
    expect(t.slug).toBe('');
  });
  it('cartouche sans name → création, slug vide', function() {
    var t = resolveSkillDropTarget({ name: null, description: 'x', disableModelInvocation: null }, ['autre']);
    expect(t.mode).toBe('create');
    expect(t.slug).toBe('');
  });
  it('name dont le slug ne matche AUCUNE skill existante → création, slug dérivé', function() {
    var t = resolveSkillDropTarget({ name: 'Nouvelle Skill', description: null, disableModelInvocation: null }, ['autre']);
    expect(t.mode).toBe('create');
    expect(t.slug).toBe('nouvelle-skill');
  });
  it('name dont le slug matche une skill EXISTANTE → édition de ce slug', function() {
    var t = resolveSkillDropTarget({ name: 'Handoff', description: null, disableModelInvocation: null }, ['handoff', 'autre']);
    expect(t.mode).toBe('edit');
    expect(t.slug).toBe('handoff');
  });
  it('sans cartouche, nom de fichier matchant une skill EXISTANTE → édition', function() {
    var t = resolveSkillDropTarget(null, ['handoff', 'autre'], 'handoff.md');
    expect(t.mode).toBe('edit');
    expect(t.slug).toBe('handoff');
  });
  it('cartouche sans name + fichier nommé → création, slug du fichier', function() {
    var t = resolveSkillDropTarget({ name: null, description: 'x', disableModelInvocation: null }, ['autre'], 'mon-outil.md');
    expect(t.mode).toBe('create');
    expect(t.slug).toBe('mon-outil');
  });
  it('name du cartouche prime sur le nom de fichier', function() {
    var t = resolveSkillDropTarget({ name: 'depuis-cartouche', description: null, disableModelInvocation: null }, ['autre'], 'depuis-fichier.md');
    expect(t.slug).toBe('depuis-cartouche');
  });
});

describe('orphanSystemSkillSlugs', function() {
  var records = [
    { slug: 'mermaid', system: true },
    { slug: 'ancienne', system: true },
    { slug: 'perso', system: false },
    { slug: 'perso-legacy' },
  ];
  it('rend les skills système absentes du bundle, et elles seules', function() {
    expect(orphanSystemSkillSlugs(records, ['mermaid']).join(',')).toBe('ancienne');
  });
  it('bundle sans skill système : toutes les skills système sont orphelines', function() {
    expect(orphanSystemSkillSlugs(records, []).join(',')).toBe('mermaid,ancienne');
  });
  it('une skill utilisateur n\'est jamais orpheline, même absente du bundle', function() {
    var out = orphanSystemSkillSlugs(records, []);
    expect(out.indexOf('perso')).toBe(-1);
    expect(out.indexOf('perso-legacy')).toBe(-1);
  });
  it('base vide ou entrées nulles : rien à purger', function() {
    expect(orphanSystemSkillSlugs([], ['mermaid']).length).toBe(0);
    expect(orphanSystemSkillSlugs(null, null).length).toBe(0);
    expect(orphanSystemSkillSlugs([null], ['mermaid']).length).toBe(0);
  });
});

describe('page Skills : suit toute écriture, épargne une saisie', function() {
  function withSurface(o, fn) {
    const saved = { shown: settingsPageShown, busy: _settingsCardsBusy, render: renderSkills,
      hint: syncSkillHintUI, db: openResourceDB, cache: listAllSkillsCache() };
    const calls = { render: 0, hint: 0 };
    settingsPageShown = function(k) { return o.shown && k === 'skills'; };
    _settingsCardsBusy = function(id) { return o.busy && id === 'skill-list'; };
    renderSkills = function() { calls.render++; };
    syncSkillHintUI = function() { calls.hint++; };
    // Transaction factice : `oncomplete` tombe une fois les gestionnaires posés.
    openResourceDB = function() {
      return Promise.resolve({ transaction: function() {
        const tx = { objectStore: function() { return { put: function() {}, delete: function() {} }; } };
        Promise.resolve().then(function() { tx.oncomplete(); });
        return tx;
      } });
    };
    try { fn(calls); } finally {
      settingsPageShown = saved.shown; _settingsCardsBusy = saved.busy; renderSkills = saved.render;
      syncSkillHintUI = saved.hint; openResourceDB = saved.db; setSkillsCache(saved.cache);
    }
  }
  it('page affichée : une écriture puis une suppression la re-rendent', function() {
    withSurface({ shown: true, busy: false }, function(calls) {
      runAsync(putSkill({ slug: 's-refresh', name: 'S', content: 'x' }));
      expect(calls.render).toBe(1);
      runAsync(deleteSkillDb('s-refresh'));
      expect(calls.render).toBe(2);
    });
  });
  it('carte en édition : pas de re-rendu, la légende du composer suit', function() {
    withSurface({ shown: true, busy: true }, function(calls) {
      runAsync(putSkill({ slug: 's-refresh', name: 'S', content: 'x' }));
      expect(calls.render).toBe(0);
      expect(calls.hint).toBe(1);
    });
  });
  it('page fermée : la légende seule', function() {
    withSurface({ shown: false, busy: false }, function(calls) {
      runAsync(putSkill({ slug: 's-refresh', name: 'S', content: 'x' }));
      expect(calls.render).toBe(0);
      expect(calls.hint).toBe(1);
    });
  });
});
