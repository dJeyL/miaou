// Reconnaissance des formules LaTeX (utils.js). Le rendu lui-même demande
// marked, Temml et un DOM : verify-math.mjs.

describe('matchMathInline — formules', function () {
  const tex = (s, prev) => { const m = matchMathInline(s, prev || ''); return m && m.tex; };

  it('$…$, \\(…\\), $$…$$ et \\[…\\] dans la ligne', function () {
    expect(tex('$x$ suite')).toBe('x');
    expect(tex('$E = mc^2$, donc')).toBe('E = mc^2');
    expect(tex('$ABC$.')).toBe('ABC');
    expect(tex('$a + b$')).toBe('a + b');
    expect(tex('\\(\\frac{1}{2}\\) et')).toBe('\\frac{1}{2}');
    expect(matchMathInline('$$x^2$$.', '').display).toBe(true);
    expect(matchMathInline('\\[x^2\\].', '').display).toBe(true);
    expect(matchMathInline('$x$', '').display).toBe(false);
  });
  it('un \\$ échappé dans la formule ne la ferme pas', function () {
    expect(tex('$x = 5\\$$ fin')).toBe('x = 5\\$');
  });
  it('raw couvre les délimiteurs, rien de plus', function () {
    expect(matchMathInline('$x$ suite', '').raw).toBe('$x$');
  });
});

describe('matchMathInline — ce qui n\'est pas une formule', function () {
  const none = (s, prev) => expect(matchMathInline(s, prev || '')).toBe(null);

  it('prix', function () {
    none('$ et 10 $', '5');
    none('$ et 10 $', ' ');
    none('$5 and $10 each');
    none('$20 (environ 18$)');
    none('$5 ou 6$');
    none('$-10$', '5');
    none('$20 ... A$', 'S');
    none('$20-$30');
  });
  it('variables shell', function () {
    none('$HOME et $PATH');
    none('$HOME/$PATH');
    none('$PATH$');
  });
  it('crochets et parenthèses échappés', function () {
    none('\\[note\\]');
    none('\\[1\\]');
    none('\\[1, 2\\]');
    none('\\(voir plus bas\\)');
  });
  it('formule non refermée (streaming), vide, coupée par une ligne vide', function () {
    none('$x + ');
    none('$$x + ');
    none('$$$$');
    none('\\(a\n\nb\\)');
  });
});

describe('matchMathBlock', function () {
  it('sur plusieurs lignes, avec le saut qui suit', function () {
    const m = matchMathBlock('$$\n\\int_0^1 x\\,dx\n$$\nSuite');
    expect(m.tex).toBe('\\int_0^1 x\\,dx');
    expect(m.raw).toBe('$$\n\\int_0^1 x\\,dx\n$$\n');
  });
  it('\\[…\\] indenté de trois espaces au plus', function () {
    expect(matchMathBlock('   \\[ x^2 \\]\n').tex).toBe('x^2');
    expect(matchMathBlock('    \\[ x^2 \\]\n')).toBe(null);
  });
  it('du texte sur la même ligne : pas un bloc', function () {
    expect(matchMathBlock('$$x^2$$ donc')).toBe(null);
  });
  it('une ligne vide coupe la formule', function () {
    expect(matchMathBlock('$$\na\n\nb\n$$\n')).toBe(null);
  });
});
