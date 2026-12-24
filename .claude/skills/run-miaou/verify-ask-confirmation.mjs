#!/usr/bin/env node
// ask_confirmation posé dans le tour (lot AZ-0) — question à l'utilisateur dont
// la réponse revient au modèle comme résultat d'outil, dans le même échange.
//
// Scénarios (conversation neuve chacun : un fil qui porte déjà un role:'tool'
// ne relance pas d'appel, cf. la skill) :
//   1. Carte et Oui — bandeau MIAOU, question entière, Oui/Non, voile ; le
//      résultat « oui » part au modèle dans le même échange ; ack et voile.
//   2. Non.
//   3. Réponse libre — champ vide refusé sans envoi, puis texte cité.
//   4. Brouillon — texte gardé quand on quitte la conversation et y revient.
//   5. Composer pendant la question — interjection en file, partie après le
//      résultat.
//   6. Stop — carte retirée, ack « abandonnée », rejoué au tour suivant.
//   7. Deux conversations — B finit un tour pendant l'attente de A ; le fil de
//      A, persisté à la pose, porte ses acks, sans parasite.
//   8. Conversation non affichée — toast et pastille `asking`, « Ouvrir la
//      conversation » montre la carte.
//   9. Même tour — [question, memory__create] : Non, aucun souvenir, second
//      appel « Non exécuté ».
//  10. Rechargement — ack « restée sans réponse », groupe rejoué sans trou.
//  11. Agent — l'outil n'est pas dans sa trousse, et la nommer est refusé.
//  12. Carte sous le bord — la question suit un texte qui déborde l'écran, vue
//      retenue sur la bulle envoyée : la carte est amenée entière à l'écran.
//      Rejoué avec les animations réduites, et lecteur remonté en haut du fil.
//  13. Carte plus haute que l'écran — alignée sur son début.
//  14. Carte quittée — le bouton du composer dit « Voir la question », par-dessus
//      le voile, et y ramène. Molette et doigt SUR le voile défilent le fil ;
//      un clic n'y traverse pas.
//
// Montage : modèle stubé en SSE, branché sur le CONTENU (tag CONV-X dans le
// message user, message tool présent ou non), jamais sur un compteur. Aucun
// proxy MCP : l'outil est interne. Gate de skill levé par assumeSkillsRead.
//
// Usage : node verify-ask-confirmation.mjs [--headed]
//         VERIFY_DIST=<chemin de miaou.html> pour rejouer un autre bundle.
import { launchIsolated } from './stub-backend.js';
import { assumeSkillsRead } from './skill-reads.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distPath = process.env.VERIFY_DIST || path.join(repoRoot, 'dist/miaou.html');
const headed = process.argv.includes('--headed');

const failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + label + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
  if (!cond) failures.push(label);
};

const YES = "L'utilisateur a répondu : oui.";
const NO = "L'utilisateur a répondu : non. N'agis pas.";
const NBSP = '\u00a0';

const initScript = () => {
  try {
    localStorage.setItem('miaou-settings', JSON.stringify({
      url: 'http://stub.local/v1', key: 'stub-key', model: 'stub-model',
      summaryInjectionMode: 'never',
    }));
  } catch (e) {}
  window.__sent = [];          // par requête streamée : { tag, tool, after, unserved }
  window.__plans = {};         // tag → [{ name, args }]
  window.__pre = {};           // tag → texte streamé avant l'appel d'outil
  window.__hold = {};          // tag → true : l'appel d'outil attend sa levée
  const tagOf = (body) => {
    const msgs = (body && body.messages) || [];
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.role !== 'user') continue;
      const hit = (typeof m.content === 'string' ? m.content : '').match(/CONV-([A-Z0-9]+)/);
      if (hit) return hit[1];
    }
    return '?';
  };
  const realFetch = window.fetch.bind(window);
  window.fetch = async function (input, opts) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/chat/completions') < 0) {
      if (url.indexOf('/models') >= 0) {
        return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return realFetch(input, opts);
    }
    let body = {};
    try { body = JSON.parse(opts.body); } catch (e) {}
    if (body.stream !== true) {   // titrage / résumé
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Titre stub' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const tag = tagOf(body);
    const msgs = body.messages || [];
    // Messages qui suivent le dernier user AUTHENTIQUE (texte) : le tour en cours.
    let lu = -1;
    msgs.forEach((m, k) => { if (m.role === 'user' && typeof m.content === 'string' && !/^\[/.test(m.content)) lu = k; });
    const after = msgs.slice(lu + 1).map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : null,
      calls: (m.tool_calls || []).map(c => c.function.name) }));
    // Invariant du backend sur TOUT le payload : chaque tool_call a son message tool.
    const ids = [];
    const served = new Set();
    msgs.forEach(m => {
      (m.tool_calls || []).forEach(c => ids.push(c.id));
      if (m.role === 'tool') served.add(m.tool_call_id);
    });
    const unserved = ids.filter(id => !served.has(id));
    const plan = window.__plans[tag];
    // Tour d'outils servi s'il n'y a encore AUCUN message tool : une
    // interjection (scénario 5) arrive après le résultat, elle ne doit pas
    // relancer la question. Chaque scénario a sa conversation neuve.
    const wantTool = !!plan && !msgs.some(m => m.role === 'tool');
    // Le message user qui suit le premier (interjection) : texte et position.
    const allUsers = msgs.filter(m => m.role === 'user').map(m => typeof m.content === 'string' ? m.content : '');
    window.__sent.push({ tag, tool: wantTool, after, unserved, users: allUsers,
      roles: msgs.map(m => m.role), toolContents: msgs.filter(m => m.role === 'tool').map(m => String(m.content)), toolNames: (body.tools || []).map(t => t.function.name) });
    const enc = new TextEncoder();
    return new Response(new ReadableStream({
      async start(controller) {
        const send = (o) => controller.enqueue(enc.encode('data: ' + JSON.stringify(o) + '\n\n'));
        if (wantTool) {
          if (window.__pre[tag]) send({ choices: [{ delta: { content: window.__pre[tag] } }] });
          while (window.__hold[tag]) await new Promise(r => setTimeout(r, 20));
          send({ choices: [{ delta: { tool_calls: plan.map((c, i) => ({
            index: i, id: 'call_' + tag + i, type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        } else {
          // Sans plan : réponse simple, longue si __pre le dit (historique).
          if (!plan && window.__pre[tag]) send({ choices: [{ delta: { content: window.__pre[tag] } }] });
          send({ choices: [{ delta: { content: 'Fin-' + tag + '.' } }] });
          send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
        }
        controller.enqueue(enc.encode('data: [DONE]\n\n'));
        controller.close();
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
};

const browser = await launchIsolated({ headless: !headed }, { serve: false });
const context = await browser.newContext({ viewport: { width: 1100, height: 820 } });
await context.addInitScript(initScript);
const errors = [];
const page = await context.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

const boot = async () => {
  await page.waitForSelector('#composer-text', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('.boot-done') !== null, null, { timeout: 10000 });
  await assumeSkillsRead(page);
};
await page.goto('file://' + distPath);
await boot();

const send = async (text) => {
  await page.fill('#composer-text', text);
  await page.press('#composer-text', 'Enter');
};
const newConv = async () => {
  await page.evaluate(() => resetToEmpty());
  await page.waitForFunction(() => currentThread.length === 0);
};
const plan = (tag, p) => page.evaluate(({ t, v }) => { window.__plans[t] = v; }, { t: tag, v: p });
const ask = (q, extra) => [{ name: 'miaou__ask_confirmation', args: { question: q, miaou_intent: 'Confirmer' } }].concat(extra || []);
const sentFor = (tag) => page.evaluate((t) => window.__sent.filter(s => s.tag === t), tag);
const waitCard = () => page.waitForFunction(() => !!document.querySelector('#thread .mcp-question-wrap'), null, { timeout: 8000 });
const waitGenDone = (id) => page.waitForFunction((cid) => !_activeGenerations.has(cid), id, { timeout: 8000 });
const clickChoice = (label) => page.evaluate((l) => {
  const b = [...document.querySelectorAll('#thread .mcp-question-wrap .mcp-q-actions button')].find(x => x.textContent === l);
  b.click();
}, label);
const questionAck = () => page.evaluate(() => {
  const n = [...document.querySelectorAll('#thread .tool-ack.ack-user_question')].pop();
  if (!n) return null;
  const lbl = n.querySelector('.ack-label');
  const q = n.querySelector('.ack-question');
  const a = n.querySelector('.ack-question-answer');
  return { head: lbl ? lbl.firstChild.textContent : null, question: q ? q.textContent : null, answer: a ? a.textContent : null };
});
const overlayOn = () => page.evaluate(() => document.getElementById('confirm-backdrop').classList.contains('show'));
const toolMsgs = (s) => s.after.filter(m => m.role === 'tool').map(m => m.content);

// ── 1. Carte et Oui ─────────────────────────────────────────────────────────
console.log('\n— 1. Carte et Oui');
const Q1 = 'Tu veux que je retienne : « préfère les réponses courtes » ?\nDeuxième ligne.';
await plan('A', ask(Q1));
await newConv();
await send('CONV-A question.');
await waitCard();
const convA = await page.evaluate(() => currentConvId);
const card1 = await page.evaluate(() => {
  const c = document.querySelector('#thread .mcp-question-wrap');
  return {
    chip: c.querySelector('.mcp-q-chip').textContent,
    title: c.querySelector('.mcp-q-title').textContent,
    msg: (c.querySelector('.lq-msg') || {}).textContent,
    buttons: [...c.querySelectorAll('.mcp-q-actions button')].map(b => b.textContent),
    text: c.textContent,
    focused: c.contains(document.activeElement),
  };
});
check('1. bandeau « MIAOU »', card1.chip === 'MIAOU', card1.chip);
check('1. aucune mention « serveur MCP »', card1.text.indexOf('serveur MCP') < 0);
check('1. la question en entier, sauts de ligne compris', card1.msg === Q1, card1.msg);
check('1. boutons Oui et Non, rien d\'autre', JSON.stringify(card1.buttons) === '["Oui","Non"]', card1.buttons);
check('1. aucun élément de la carte n\'a le focus', card1.focused === false);
check('1. voile posé', await overlayOn());
const pend1 = await questionAck();
check('1. en attente, l\'ack dit « Question » seul', pend1 && pend1.head === 'Question', pend1);
check('1. une seule requête modèle avant la réponse', (await sentFor('A')).length === 1);
await clickChoice('Oui');
await waitGenDone(convA);
const s1 = await sentFor('A');
check('1. même échange : deux requêtes en tout (outil, puis réponse)', s1.length === 2, s1.length);
check('1. le message tool porte exactement le oui', s1[1] && toolMsgs(s1[1])[0] === YES, s1[1] && toolMsgs(s1[1]));
check('1. aucun second message user', s1[1] && s1[1].users.length === 1, s1[1] && s1[1].users);
const a1 = await questionAck();
check('1. ack « Question · réponse : oui »', a1 && a1.head === 'Question · réponse' + NBSP + ': oui', a1);
check('1. la question est sous l\'ack', a1 && a1.question === Q1);
check('1. la réponse finale suit', await page.evaluate(() => /Fin-A\./.test(document.querySelector('#thread').textContent)));
check('1. voile levé, carte retirée', !(await overlayOn())
  && await page.evaluate(() => !document.querySelector('#thread .mcp-question-wrap')));

// ── 2. Non ──────────────────────────────────────────────────────────────────
console.log('\n— 2. Non');
await plan('N', ask('Question N ?'));
await newConv();
await send('CONV-N question.');
await waitCard();
const convN = await page.evaluate(() => currentConvId);
await clickChoice('Non');
await waitGenDone(convN);
const s2 = await sentFor('N');
check('2. le message tool porte exactement le non', s2[1] && toolMsgs(s2[1])[0] === NO, s2[1] && toolMsgs(s2[1]));
const a2 = await questionAck();
check('2. ack « Question · réponse : non »', a2 && a2.head === 'Question · réponse' + NBSP + ': non', a2);

// ── 3. Réponse libre ────────────────────────────────────────────────────────
console.log('\n— 3. Réponse libre');
await plan('T', ask('Question T ?'));
await newConv();
await send('CONV-T question.');
await waitCard();
const convT = await page.evaluate(() => currentConvId);
const before3 = (await sentFor('T')).length;
await page.click('#thread .mcp-q-free-toggle');
await page.waitForFunction(() => document.activeElement && document.activeElement.classList.contains('mcp-q-free-input'));
await page.keyboard.press('Enter');
const err3 = await page.evaluate(() => {
  const e = document.querySelector('#thread .mcp-q-error');
  // Carte absente = la réponse vide est partie : rouge nommé, pas un plantage.
  return e ? { hidden: e.hidden, text: e.textContent } : { hidden: true, text: '(carte retirée)' };
});
check('3. champ vide : erreur affichée', err3.hidden === false && /vide/.test(err3.text), err3);
check('3. champ vide : rien d\'envoyé, la question attend', (await sentFor('T')).length === before3
  && await page.evaluate((id) => mcpQuestionPendingFor(id), convT));
const FREE = 'non, plutôt détaillées';
// fill (événement input, comme une frappe) puis Entrée sur le champ lui-même :
// keyboard.type sur activeElement s'est montré instable d'un passage à l'autre.
await page.fill('#thread .mcp-q-free-input', FREE);
await page.press('#thread .mcp-q-free-input', 'Enter');
await waitGenDone(convT);
const s3 = await sentFor('T');
check('3. réponse libre citée telle quelle', s3[1] && toolMsgs(s3[1])[0] === "L'utilisateur n'a répondu ni oui ni non ; sa réponse : « " + FREE + ' »',
  s3[1] && toolMsgs(s3[1]));
const a3 = await questionAck();
check('3. ack « réponse libre » avec le texte cité', a3 && a3.head === 'Question · réponse libre'
  && a3.answer === '«' + NBSP + FREE + NBSP + '»', a3);

// ── 4. Brouillon ────────────────────────────────────────────────────────────
console.log('\n— 4. Brouillon gardé au changement de conversation');
await plan('D', ask('Question D ?'));
await newConv();
await send('CONV-D question.');
await waitCard();
const convD = await page.evaluate(() => currentConvId);
await page.click('#thread .mcp-q-free-toggle');
await page.waitForFunction(() => document.activeElement && document.activeElement.classList.contains('mcp-q-free-input'));
await page.fill('#thread .mcp-q-free-input', 'brouillon en cours');
await page.evaluate((id) => openConversation(id, true), convA);
await page.waitForFunction(() => !document.querySelector('#thread .mcp-question-wrap'));
await page.evaluate((id) => openConversation(id, true), convD);
await waitCard();
const draft = await page.evaluate(() => {
  const t = document.querySelector('#thread .mcp-q-free-input');
  const box = document.querySelector('#thread .mcp-q-free');
  return { value: t.value, open: box.classList.contains('open') };
});
check('4. texte et pli retrouvés après le repeint de la carte', draft.value === 'brouillon en cours' && draft.open, draft);
await clickChoice('Oui');
await waitGenDone(convD);

// ── 5. Composer pendant la question ─────────────────────────────────────────
console.log('\n— 5. Message tapé pendant la question');
await plan('I', ask('Question I ?'));
await newConv();
await send('CONV-I question.');
await waitCard();
const convI = await page.evaluate(() => currentConvId);
await send('INTERJECTION pendant la question');
await page.waitForFunction((id) => interjectionsFor(id).length === 1, convI);
check('5. le message est en file, rien d\'envoyé', (await sentFor('I')).length === 1);
await clickChoice('Oui');
await waitGenDone(convI);
const s5 = await sentFor('I');
const order5 = s5[1] ? s5[1].roles.slice(-2).join(',') : '';
check('5. l\'interjection part après le résultat de la question', s5.length === 2 && order5 === 'tool,user'
  && /INTERJECTION/.test(s5[1].users[s5[1].users.length - 1]), { order5, users: s5[1] && s5[1].users });

// ── 6. Stop ─────────────────────────────────────────────────────────────────
console.log('\n— 6. Stop pendant la question');
await plan('S', ask('Question S ?'));
await newConv();
await send('CONV-S question.');
await waitCard();
const convS = await page.evaluate(() => currentConvId);
await page.evaluate(() => onSendBtn());
await waitGenDone(convS);
const a6 = await questionAck();
check('6. ack « abandonnée »', a6 && a6.head === 'Question · abandonnée', a6);
check('6. carte retirée, voile levé', await page.evaluate(() => !document.querySelector('#thread .mcp-question-wrap')) && !(await overlayOn()));
check('6. aucune requête de plus', (await sentFor('S')).length === 1);
await plan('S', null);
await send('Et maintenant ?');
await page.waitForFunction(() => window.__sent.filter(s => s.tag === 'S').length === 2);
await waitGenDone(convS);
const s6 = (await sentFor('S'))[1];
check('6. le tour suivant rejoue « Question abandonnée… », sans trou', s6.unserved.length === 0
  && s6.toolContents.some(c => /Question abandonnée : la génération a été arrêtée avant la réponse\./.test(c)), s6.toolContents);

// ── 7. Deux conversations ───────────────────────────────────────────────────
console.log('\n— 7. Deux conversations : B finit un tour pendant l\'attente de A');
await plan('PA', [{ name: 'miaou__conv__list', args: { miaou_intent: 'Liste PA' } }].concat(ask('Question PA ?')));
await plan('PB', [{ name: 'miaou__conv__list', args: { miaou_intent: 'Liste PB' } }]);
await newConv();
await send('CONV-PA question.');
await waitCard();
const convPA = await page.evaluate(() => currentConvId);
// Persistance à la pose : le RECORD de PA porte déjà ses acks (rechargement).
const posed = await page.evaluate((id) => (loadConversation(id).messages || [])
  .filter(m => m.role === 'tool-ack').map(m => ({ kind: m.kind, result: m.result || null, group: m.group || null, args: !!m.args })), convPA);
check('7. persisté à la pose : [conversation_list, user_question] dans le record', posed.map(a => a.kind).join(',') === 'conversation_list,user_question', posed);
check('7. persisté à la pose : l\'ack de question porte args, groupe et résultat provisoire',
  posed[1] && posed[1].args && posed[1].group && /restée sans réponse/.test(posed[1].result || ''), posed[1]);
await newConv();
await send('CONV-PB question.');
const convPB = await page.evaluate(() => currentConvId);
await waitGenDone(convPB);
const kindsOf = (id) => page.evaluate((cid) => {
  const g = typeof generationFor === 'function' ? generationFor(cid) : null;
  const th = g ? g.thread : (loadConversation(cid).messages || []);
  return th.filter(m => m.role === 'tool-ack').map(m => m.kind + ':' + (m.intent || ''));
}, id);
const kPB = await kindsOf(convPB);
check('7. B n\'a que son propre ack', kPB.join('|') === 'conversation_list:Liste PB', kPB);
const kPAwait = await kindsOf(convPA);
check('7. A, en attente : ses acks seulement, sans tool_called parasite',
  kPAwait.join('|') === 'conversation_list:Liste PA|user_question:Confirmer', kPAwait);

// ── 8. Conversation non affichée ────────────────────────────────────────────
console.log('\n— 8. Question de A pendant qu\'on regarde B');
const toast8 = await page.evaluate((id) => {
  const t = document.querySelector('.toast[data-key="mcp-question:' + id + '"]');
  return t ? t.querySelector('.toast-text').textContent : null;
}, convPA);
check('8. toast « MIAOU attend une réponse dans … »', /^MIAOU attend une réponse dans /.test(toast8 || ''), toast8);
check('8. pastille asking', await page.evaluate((id) => convBadgeState(id) === 'asking', convPA));
await page.evaluate((id) => document.querySelector('.toast[data-key="mcp-question:' + id + '"] .toast-action').click(), convPA);
await page.waitForFunction((id) => currentConvId === id, convPA);
await waitCard();
check('8. « Ouvrir la conversation » affiche la carte', true);
await clickChoice('Oui');
await waitGenDone(convPA);
const fin7 = await page.evaluate((cid) => (loadConversation(cid).messages || []).filter(m => m.role === 'tool-ack')
  .map(m => ({ kind: m.kind, answer: m.answer || null, result: (m.result || '').slice(0, 40) })), convPA);
check('7. A répond : son ack de question est enrichi (oui)', fin7[1] && fin7[1].answer === 'yes' && /oui/.test(fin7[1].result), fin7);
check('7. B inchangé', (await kindsOf(convPB)).join('|') === 'conversation_list:Liste PB');

// ── 9. Même tour ────────────────────────────────────────────────────────────
console.log('\n— 9. [question, memory__create] dans le même tour');
await plan('M', ask('Question M ?', [{ name: 'miaou__memory__create', args: { content: 'SOUVENIR-INTERDIT', scope: 'space' } }]));
await newConv();
await send('CONV-M question.');
await waitCard();
const convM = await page.evaluate(() => currentConvId);
await clickChoice('Non');
await waitGenDone(convM);
const s9 = (await sentFor('M'))[1];
check('9. aucun souvenir créé', await page.evaluate(() => !listMemoryEntries().some(m => /SOUVENIR-INTERDIT/.test(m.content))));
check('9. le second appel a son résultat « Non exécuté… »', s9 && toolMsgs(s9)[1] && /^Non exécuté : appelé dans le même tour qu'une question/.test(toolMsgs(s9)[1]),
  s9 && toolMsgs(s9));
check('9. tout tool_call a son résultat', s9 && s9.unserved.length === 0);

// ── 10. Rechargement pendant l'attente ──────────────────────────────────────
console.log('\n— 10. Rechargement pendant la question');
await plan('R', ask('Question R ?'));
await newConv();
await send('CONV-R question.');
await waitCard();
const convR = await page.evaluate(() => currentConvId);
await page.reload();
await boot();
await page.evaluate((id) => openConversation(id, true), convR);
await page.waitForFunction(() => !!document.querySelector('#thread .tool-ack.ack-user_question'));
const a10 = await questionAck();
check('10. ack « restée sans réponse »', a10 && a10.head === 'Question · restée sans réponse', a10);
check('10. aucune carte, aucun voile', await page.evaluate(() => !document.querySelector('#thread .mcp-question-wrap')) && !(await overlayOn()));
// __plans est réinitialisé par l'init script : R n'a plus de plan, le tour suivant répond.
await send('Et après ?');
await page.waitForFunction(() => window.__sent.some(s => s.tag === 'R'));
await waitGenDone(convR);
const s10 = (await sentFor('R'))[0];
check('10. l\'envoi suivant rejoue le groupe sans trou', s10 && s10.unserved.length === 0
  && s10.toolContents.some(c => /Question restée sans réponse : la page a été rechargée\./.test(c)), s10 && s10.toolContents);

// ── 11. Agent ───────────────────────────────────────────────────────────────
console.log('\n— 11. Agent');
const ag = await page.evaluate(() => {
  const names = toolDefinitions(agentDelegatableToolNames()).map(d => d.function.name);
  const r = callTool('miaou__agent__spawn', { prompt: 'x', intent: 'x', tools: ['miaou__ask_confirmation'] },
    { convId: currentConvId, spaceId: activeSpaceId });
  return { has: names.indexOf('miaou__ask_confirmation') >= 0, witness: names.indexOf('miaou__conv__get') >= 0,
    mem: names.filter(n => n.indexOf('miaou__memory__') === 0),
    refused: r && r.then ? 'async' : (r.content[0].text || '') };
});
check('11. trousse d\'un agent : pas d\'ask_confirmation (témoin : conv__get y est)', !ag.has && ag.witness, ag);
// Témoin jusqu'à la portée déclarée ; un agent n'a plus d'écriture en mémoire.
check('11. trousse d\'un agent : aucun outil memory__*', ag.witness && ag.mem.length === 0, ag.mem);
check('11. agent__spawn qui le nomme est refusé', /Outil inconnu/.test(ag.refused), ag.refused);

// ── 12 à 14. Carte à l'écran ────────────────────────────────────────────────
// Place de la carte dans la zone défilante, une fois la vue immobile.
const settled = () => page.evaluate(() => new Promise((resolve) => {
  const m = document.getElementById('messages');
  let last = -1, still = 0;
  const tick = () => {
    still = m.scrollTop === last ? still + 1 : 0;
    last = m.scrollTop;
    if (still >= 30) resolve(); else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}));
const cardPlace = () => page.evaluate(() => {
  const v = document.getElementById('messages').getBoundingClientRect();
  const c = document.querySelector('#thread .mcp-question-wrap').getBoundingClientRect();
  const b = document.getElementById('scroll-bottom-btn');
  return { top: Math.round(c.top - v.top), bottom: Math.round(c.bottom - v.top), view: Math.round(v.height),
    btnHidden: b.hidden, btnText: b.innerText.trim(), scrollTop: Math.round(document.getElementById('messages').scrollTop) };
});
const whole = (p) => p.top >= 0 && p.bottom <= p.view;
const LONG = Array.from({ length: 60 }, (_, i) => 'Paragraphe ' + (i + 1) + '.').join('\n\n');
const holdPre = (tag, on) => page.evaluate(({ t, l, h }) => { window.__pre[t] = l; window.__hold[t] = h; }, { t: tag, l: LONG, h: on });
const releaseHold = (tag) => page.evaluate((t) => { window.__hold[t] = false; }, tag);
const setMotion = (v) => page.evaluate((m) => { saveSettings({ motion: m }); _motionReducedCache = null; }, v);
const longShown = () => page.waitForFunction(() => /Paragraphe 60\./.test(document.getElementById('thread').textContent));

for (const [tag, label, motion, up] of [
  ['VA', '12. vue retenue sur la bulle envoyée', 'full', false],
  ['VB', '12. animations réduites', 'reduced', false],
  ['VC', '12. lecteur remonté en haut du fil', 'full', true],
]) {
  console.log('\n— ' + label);
  await setMotion(motion);
  await newConv();
  if (up) {   // un premier échange long, pour pouvoir remonter AU-DESSUS de la bulle envoyée
    await holdPre(tag, false);
    await send('CONV-' + tag + ' historique.');
    await longShown();
    await waitGenDone(await page.evaluate(() => currentConvId));
  }
  await plan(tag, ask('Question ' + tag + ' ?'));
  await holdPre(tag, true);
  await send(up ? 'Seconde demande.' : 'CONV-' + tag + ' question.');
  if (up) await page.waitForFunction(() => (document.getElementById('thread').textContent.match(/Paragraphe 60\./g) || []).length === 2);
  await longShown();
  await settled();
  if (up) {
    await page.mouse.move(600, 300);
    await page.mouse.wheel(0, -100000);
    await settled();
  }
  const before = await page.evaluate(() => {
    const m = document.getElementById('messages');
    return { under: Math.round(m.scrollHeight - m.scrollTop - m.clientHeight), top: Math.round(m.scrollTop) };
  });
  check(label + ' — prémisse : le fil déborde sous l\'écran', before.under > 300, before);
  await releaseHold(tag);
  await waitCard();
  await settled();
  const place = await cardPlace();
  check(label + ' — voile posé et carte entière à l\'écran', whole(place) && await overlayOn(), place);
  if (tag !== 'VC') {
    const id = await page.evaluate(() => currentConvId);
    await clickChoice('Oui');
    await waitGenDone(id);
  }
}

console.log('\n— 14. Carte quittée, bouton « Voir la question »');
const cardBox = await page.evaluate(() => {
  const r = document.querySelector('#thread .mcp-question-wrap').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
const wCard = (await cardPlace()).scrollTop;
await page.mouse.move(cardBox.x, cardBox.y);
await page.mouse.wheel(0, -900);
await settled();
const away = await cardPlace();
check('14. molette lancée sur la carte : comptée une seule fois', wCard - away.scrollTop === 900, { avant: wCard, après: away.scrollTop });
check('14. prémisse : la carte est sortie de l\'écran', away.top >= away.view, away);
check('14. le bouton est là et dit « Voir la question »', !away.btnHidden && away.btnText === 'Voir la question', away);
await page.waitForFunction(() => getComputedStyle(document.getElementById('scroll-bottom-btn')).opacity === '1', null, { timeout: 2000 }).catch(() => {});
const hit = await page.evaluate(() => {
  const b = document.getElementById('scroll-bottom-btn');
  const r = b.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const at = document.elementFromPoint(x, y);
  return { x, y, onBtn: !!at && b.contains(at), oneLine: r.height <= 36 && r.width > 100 };
});
check('14. au-dessus du voile, sur une ligne', hit.onBtn && hit.oneLine, hit);
await page.mouse.click(hit.x, hit.y);
await settled();
const back = await cardPlace();
check('14. le clic ramène la carte entière', whole(back), back);
check('14. le bouton s\'efface une fois la carte à l\'écran', back.btnHidden, back);
// Sur le voile, hors de la carte.
const onVeil = (x, y) => page.evaluate(([a, b]) => document.elementFromPoint(a, b).id === 'confirm-backdrop', [x, y]);
const scrollNow = async () => (await cardPlace()).scrollTop;
check('14. prémisse : le point visé est le voile', await onVeil(600, 200));
const w0 = await scrollNow();
await page.mouse.move(600, 200);
await page.mouse.wheel(0, -300);
await settled();
const w1 = await scrollNow();
check('14. molette sur le voile : le fil remonte d\'autant', w0 - w1 === 300, { w0, w1 });
await page.mouse.wheel(0, 120);
await settled();
const w2 = await scrollNow();
check('14. molette vers le bas : il redescend', w2 - w1 === 120, { w1, w2 });
const cdp = await context.newCDPSession(page);
const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y == null ? [] : [{ x: 600, y }] });
// Doigt lent, tenu immobile avant d'être levé : la distance seule, sans élan.
await touch('touchStart', 150);
for (let y = 170; y <= 350; y += 20) await touch('touchMove', y);
await page.waitForTimeout(150);
await touch('touchEnd');
await settled();
const w3 = await scrollNow();
check('14. doigt sur le voile : le fil suit', Math.abs((w2 - w3) - 200) <= 20, { w2, w3 });
// Lancé puis levé aussitôt : l'élan prolonge le geste.
await touch('touchStart', 150);
for (let y = 170; y <= 250; y += 20) { await touch('touchMove', y); await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r()))); }
await touch('touchEnd');
await settled();
const w4 = await scrollNow();
check('14. doigt lancé : élan au-delà du geste', w3 - w4 > 130, { w3, w4 });
const before14 = await page.evaluate(() => {
  window.__threadClicks = 0;
  document.getElementById('app').querySelector('.main').addEventListener('click', () => { window.__threadClicks++; }, true);
  return mcpQuestionPendingFor(currentConvId);
});
await page.mouse.click(600, 200);
check('14. un clic sur le voile n\'atteint pas le fil, la question attend', before14
  && await page.evaluate(() => window.__threadClicks === 0 && mcpQuestionPendingFor(currentConvId)));
const convVC = await page.evaluate(() => currentConvId);
await clickChoice('Oui');
await waitGenDone(convVC);
await page.mouse.move(600, 300);
await page.mouse.wheel(0, -900);
await settled();
const after14 = await page.evaluate(() => {
  const b = document.getElementById('scroll-bottom-btn');
  return { hidden: b.hidden, text: b.innerText.trim() };
});
check('14. question répondue : le bouton redevient la flèche seule', !after14.hidden && after14.text === '', after14);

console.log('\n— 13. Carte plus haute que l\'écran');
await plan('VT', ask(Array.from({ length: 80 }, (_, i) => 'Ligne ' + (i + 1)).join('\n')));
await holdPre('VT', false);
await newConv();
await send('CONV-VT question.');
await waitCard();
await settled();
const tall = await cardPlace();
check('13. prémisse : la carte dépasse la hauteur de l\'écran', tall.bottom - tall.top > tall.view, tall);
check('13. alignée sur son début', tall.top >= 0 && tall.top <= 60, tall);
check('13. le bouton mène au bas de la carte (flèche seule)', !tall.btnHidden && tall.btnText === '', tall);
const convVT = await page.evaluate(() => currentConvId);
await clickChoice('Oui');
await waitGenDone(convVT);

check('aucune erreur console', errors.length === 0, errors.slice(0, 5));
check('le stub a été sollicité', (await page.evaluate(() => window.__sent.length)) > 0);

await browser.close();
console.log('\n' + (failures.length ? 'ÉCHEC — ' + failures.length + ' : ' + failures.join(' ; ') : 'OK'));
process.exit(failures.length ? 1 : 0);
