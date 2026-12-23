// Mesures par réponse et décompte réel conservé (utils.js, main.js).

describe('foldCallTiming / responseMetrics', function () {
  const call = (o) => Object.assign({ start: 1000, first: 1400, last: 3400, end: 3500, sawReasoning: false }, o);

  it('un appel : durée, premier token, débit sur la seule génération', function () {
    const m = responseMetrics(foldCallTiming(null, call(), { completion_tokens: 100, cost: 0.002 }), 2500);
    expect(m.ms).toBe(2500);
    expect(m.ttft).toBe(400);
    expect(m.genMs).toBe(2000);
    expect(m.genTok).toBe(100);
    expect(m.out).toBe(100);
    expect(m.cost).toBe(0.002);
    expect(formatMetricRate(m)).toBe('50\u00a0tok/s');
  });

  it('plusieurs appels : cumul, premier token du premier appel', function () {
    let a = foldCallTiming(null, call(), { completion_tokens: 100, cost: 0.001 });
    a = foldCallTiming(a, call({ start: 9000, first: 9900, last: 10900, end: 11000 }), { completion_tokens: 50, cost: 0.002 });
    const m = responseMetrics(a, 10000);
    expect(m.calls).toBe(2);
    expect(m.modelMs).toBe(4500);
    expect(m.ttft).toBe(400);
    expect(m.genMs).toBe(3000);
    expect(m.out).toBe(150);
    expect(Math.round(m.cost * 1000)).toBe(3);
  });

  it('sans usage : durée seule, ni débit ni total ni coût', function () {
    const m = responseMetrics(foldCallTiming(null, call(), null), 2500);
    expect(formatMetricsLine(m)).toBe('2,5\u00a0s');
    expect('out' in m).toBe(false);
    expect('cost' in m).toBe(false);
  });

  it('un appel sans usage parmi d\'autres : aucun total partiel', function () {
    let a = foldCallTiming(null, call(), { completion_tokens: 100, cost: 0.001 });
    a = foldCallTiming(a, call(), null);
    const m = responseMetrics(a, 5000);
    expect('out' in m).toBe(false);
    expect('cost' in m).toBe(false);
    expect(m.genTok).toBe(100);
  });

  it('réponse rendue d\'un bloc : pas de débit', function () {
    const m = responseMetrics(foldCallTiming(null, call({ last: 1401 }), { completion_tokens: 100 }), 500);
    expect(formatMetricRate(m)).toBe('');
    expect(m.out).toBe(100);
  });

  it('raisonnement compté mais non streamé : hors du débit', function () {
    const u = { completion_tokens: 100, completion_tokens_details: { reasoning_tokens: 60 } };
    expect(responseMetrics(foldCallTiming(null, call(), u), 1).genTok).toBe(40);
    expect(responseMetrics(foldCallTiming(null, call({ sawReasoning: true }), u), 1).genTok).toBe(100);
  });

  it('coût nul conservé, distinct d\'absent', function () {
    const m = responseMetrics(foldCallTiming(null, call(), { completion_tokens: 1, cost: 0 }), 1);
    expect(m.cost).toBe(0);
    expect(formatMetricsDetail(m)).toContain('0\u00a0$');
  });

  it('aucun appel : rien', function () {
    expect(responseMetrics(null, 10)).toBe(null);
    expect(formatMetricsLine(null)).toBe('');
  });
});

describe('mergeResponseMetrics — réponse continuée', function () {
  it('additionne et garde le premier token d\'origine', function () {
    const m = mergeResponseMetrics({ ms: 1000, modelMs: 900, calls: 1, ttft: 100, genMs: 500, genTok: 20, out: 20 },
      { ms: 2000, modelMs: 1900, calls: 1, ttft: 300, genMs: 500, genTok: 30, out: 30, cost: 1 });
    expect(m.ms).toBe(3000);
    expect(m.ttft).toBe(100);
    expect(m.out).toBe(50);
    expect('cost' in m).toBe(false);
  });
  it('réponse d\'avant les mesures : celles de la suite seule', function () {
    expect(mergeResponseMetrics(undefined, { ms: 5 }).ms).toBe(5);
    expect(mergeResponseMetrics(undefined, undefined)).toBe(null);
  });
});

describe('formats', function () {
  it('durées, sans « 60 s »', function () {
    expect(formatMetricDuration(840)).toBe('0,8\u00a0s');
    expect(formatMetricDuration(9960)).toBe('10\u00a0s');
    expect(formatMetricDuration(59700)).toBe('1\u00a0min\u00a000\u00a0s');
    expect(formatMetricDuration(3661000)).toBe('1\u00a0h\u00a001');
  });
  it('coûts', function () {
    expect(formatMetricCost(0.000003)).toBe('<\u00a00,0001\u00a0$');
    expect(formatMetricCost(0.0034)).toBe('0,0034\u00a0$');
    expect(formatMetricCost(1.5)).toBe('1,50\u00a0$');
  });
});

describe('keptUsageFor — décompte réel au retour', function () {
  const man = (n) => ({ entries: [
    { source: 'root_prompt', chars: n }, { source: 'context_date_model', chars: 40 }, { source: 'summaries', chars: 99 }] });
  const thread = (o) => [{ role: 'user', content: 'x' },
    Object.assign({ role: 'assistant', content: 'y', model: 'm', ctx: { in: 1234, base: 500 } }, o)];

  it('contexte inchangé : le compte du serveur, sans part de cache', function () {
    const u = keptUsageFor(thread(), man(500), 'm');
    expect(u.prompt_tokens).toBe(1234);
    expect(Object.keys(u).length).toBe(1);
  });
  it('la date et les résumés ne comptent pas', function () {
    expect(contextBaseChars(man(500))).toBe(500);
  });
  it('contexte ou modèle changés : null', function () {
    expect(keptUsageFor(thread(), man(501), 'm')).toBe(null);
    expect(keptUsageFor(thread(), man(500), 'autre')).toBe(null);
  });
  it('une entrée après la réponse : null', function () {
    expect(keptUsageFor(thread().concat([{ role: 'user', content: 'z' }]), man(500), 'm')).toBe(null);
  });
  it('réponse sans décompte, fil vide : null', function () {
    expect(keptUsageFor(thread({ ctx: undefined }), man(500), 'm')).toBe(null);
    expect(keptUsageFor([], man(500), 'm')).toBe(null);
  });
});

describe('persistance : metrics et ctx dans les deux sens', function () {
  it('aller-retour', function () {
    const msg = { role: 'assistant', content: 'r', metrics: { ms: 5 }, ctx: { in: 9, base: 3 } };
    const back = projectConvMessages({ messages: projectThreadToMessages([msg]) })[0];
    expect(back.metrics.ms).toBe(5);
    expect(back.ctx.in).toBe(9);
  });
  it('jamais émis vers le modèle', function () {
    const out = JSON.stringify(expandThread([{ role: 'user', content: 'q' },
      { role: 'assistant', content: 'r', metrics: { ms: 5 }, ctx: { in: 9, base: 3 } }]));
    expect(out.indexOf('metrics')).toBe(-1);
    expect(out.indexOf('ctx')).toBe(-1);
  });
});
