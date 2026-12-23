// Serveur factice commun des verify — module ES, consommé par les scripts de
// cette skill à la place de `chromium.launch()`.
//
// POURQUOI. `dist/miaou.html` embarque le `config.jsonc` LOCAL : serveur API de
// la machine (et avec lui le chemin natif d'Ollama, `/api/tags`, `/api/ps`,
// `/api/show`), serveur MCP ajouté au premier démarrage par le seed de build,
// délais réglés par la config. Un verify qui ne neutralise pas tout ça teste la
// machine autant que le code : rejeu du 2026-09-25, 18 rouges sur 26 venaient de
// là, et ils changeaient selon que le proxy MCP tournait ou non. Chaque script
// réparait sa propre copie du montage ; celle-ci est la seule à maintenir.
//
// CE QUE ÇA POSE, dans CHAQUE contexte du navigateur (donc chaque page, onglets
// de synchro compris), avant tout script de la page :
//   - server : un serveur API fixture `http://stub.local/v1` actif, si aucun
//     tableau de serveurs n'existe encore (même garde que la migration de
//     l'appli : un script qui pose le sien, ou un reload, n'est pas écrasé),
//     avec la sentinelle du seed des serveurs API de build
//     (`seededApiSentinel()`) — sans elle, les `api_servers` de config.jsonc
//     s'ajoutent à côté du stub et le sélecteur de modèle les sonde ;
//   - mcp    : aucun serveur MCP, sentinelle du seed de build posée — sans elle
//     le serveur de config.jsonc est ajouté au tableau vide au démarrage
//     (seedBuildMcpServersIfNeeded). Premier chargement seulement. La
//     sentinelle est la LISTE des serveurs de config déjà traités : `'1'` ne
//     neutralise plus rien (valeur héritée, lue comme liste vide), d'où
//     `seededMcpSentinel()`, qui la compose depuis le config.jsonc local ;
//   - memory : annonce de la mémoire automatique déjà vue, sans date d'activation :
//     ni notification persistante sur les boutons, ni appel de plus. La marque est
//     ajoutée aussi aux `miaou-settings` qu'un script écrit lui-même ;
//   - native : la sonde native d'Ollama sur stub.local répond 404 (« pas un
//     Ollama »), au lieu de partir sur le réseau (ERR_NAME_NOT_RESOLVED) ;
//   - serve  : liste de modèles et chat servis sur stub.local — le chat en SSE
//     (une réponse courte), titrage et résumé en JSON (piège de la skill : un
//     chat servi en JSON laisse l'assistant vide).
//
// COMPOSITION avec le stub propre d'un script. L'ordre entre un init script de
// contexte (ici) et un init script de page (le script) n'est PAS défini par
// Playwright. D'où la règle : un script qui stube lui-même le chat ou les
// modèles (`window.fetch` ou `page.route`) passe `serve: false`, et ce module
// ne touche alors à rien d'autre que la sonde native — ce qui compose dans les
// deux ordres. Un script qui stube la sonde native elle-même (verify-model-*)
// passe aussi `native: false`.
//
// `window.__stubBackend.hits` compte ce que ce module a servi : un stub jamais
// sollicité rend une checklist creuse (cf. SKILL.md).
//
// AUDIT RÉSEAU (opt-in) : `VERIFY_NET_AUDIT=<fichier>` ajoute à ce fichier une
// ligne par requête sortie vers un hôte http(s) qui n'est ni stub.local ni un
// CDN de bibliothèque (liste `AUDIT_ALLOWED`) — c'est-à-dire vers le backend ou
// le proxy MCP de la machine. Rejouer le parc avec, puis lire le fichier : vide,
// l'isolation tient ; sinon il nomme le script et l'URL qui fuient.
//
// Usage :
//   import { launchIsolated } from './stub-backend.js';
//   const browser = await launchIsolated({ headless: !headed });
//   const browser = await launchIsolated({ headless }, { serve: false });

import { chromium } from 'playwright';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const STUB_URL = 'http://stub.local/v1';
export const STUB_MODEL = 'stub-model';

// Hôtes légitimes hors stub : bibliothèques et fontes chargées depuis un CDN.
const AUDIT_ALLOWED = /^https?:\/\/(stub\.local|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|esm\.sh)(\/|:|$)/;

// Config locale du dépôt, choisie et lue comme build.py (`config_path`,
// `read_config_file`) : config.jsonc sinon config.json, commentaires et virgule
// finale dans le premier seulement. Illisible ou absente : objet vide.
export function localBuildConfig(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')) {
  const p = ['config.jsonc', 'config.json'].map((n) => path.join(root, n)).find((f) => existsSync(f));
  if (!p) return {};
  try {
    let text = readFileSync(p, 'utf-8').replace(/^\uFEFF/, '');
    if (p.endsWith('.jsonc')) {
      text = text
        .replace(/"[^"\\]*(?:\\.[^"\\]*)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (t) => (t[0] === '"' ? t : ' '))
        .replace(/"[^"\\]*(?:\\.[^"\\]*)*"|,(?=\s*[}\]])/g, (t) => (t === ',' ? ' ' : t));
    }
    return JSON.parse(text);
  } catch (e) { return {}; }
}

// Valeur de `miaou-mcp-seeded` qui marque comme déjà traités TOUS les serveurs
// MCP du config.jsonc local (`mcp_servers` ou `mcp_server`, objet ou tableau) :
// le seed de build n'ajoute alors rien. Lue sur le config.jsonc du dépôt, donc
// juste pour le bundle buildé ici ; un `VERIFY_DIST` d'une autre config
// réclamerait la sienne.
export function seededMcpSentinel() {
  const cfg = localBuildConfig();
  const raw = cfg.mcp_servers || cfg.mcp_server;
  const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
  return JSON.stringify(list.filter(Boolean).map((c) => ({ name: c.name, url: c.url })));
}

// Valeur de `miaou-api-seeded` qui marque comme déjà traités tous les serveurs
// API du config.jsonc local (`api_servers`, ou la paire historique `api_url`,
// lue comme le serveur « Par défaut ») : le seed de build n'ajoute alors rien à
// côté du serveur fixture. Même portée que `seededMcpSentinel()`.
export function seededApiSentinel() {
  const cfg = localBuildConfig();
  const raw = cfg.api_servers;
  const list = raw ? (Array.isArray(raw) ? raw : [raw])
    : (cfg.api_url ? [{ name: 'Par défaut', url: cfg.api_url }] : []);
  return JSON.stringify(list.filter(Boolean).map((c) => ({ name: c.name || '', url: c.url })));
}

const DEFAULTS = { server: true, mcp: true, memory: true, native: true, serve: true, models: [STUB_MODEL] };

// Exécutée DANS la page (sérialisée par addInitScript) : aucune fermeture sur
// le module, tout passe par `o`.
function installStubBackend(o) {
  window.__stubBackend = { hits: 0, paths: [] };
  try {
    if (o.server && localStorage.getItem('miaou-api-servers') === null) {
      localStorage.setItem('miaou-api-servers', JSON.stringify([
        { id: 'srv-stub', name: 'Stub', url: o.url, key: 'stub-key', model: o.models[0] },
      ]));
      localStorage.setItem('miaou-active-api-server', 'srv-stub');
      localStorage.setItem('miaou-api-seeded', o.apiSeeded);
    }
    if (o.mcp && localStorage.getItem('miaou-mcp-seeded') === null) {
      localStorage.setItem('miaou-mcp-servers', '[]');
      localStorage.setItem('miaou-mcp-seeded', o.mcpSeeded);
    }
    if (o.memory) {
      // Un script qui écrit lui-même `miaou-settings`, avant ou après ce module,
      // reçoit la marque aussi : sans elle, l'annonce recouvrait ses boutons.
      const noticed = (raw) => {
        try {
          const s = JSON.parse(raw);
          return s && typeof s === 'object' && !('autoMemoryNoticed' in s)
            ? JSON.stringify(Object.assign(s, { autoMemoryNoticed: true })) : raw;
        } catch (e) { return raw; }
      };
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        return setItem.call(this, k, k === 'miaou-settings' ? noticed(v) : v);
      };
      localStorage.setItem('miaou-settings', localStorage.getItem('miaou-settings') || '{}');
    }
  } catch (e) { /* storage indisponible : rien à isoler */ }

  const origin = o.url.replace(/\/v1$/, '') + '/';
  const realFetch = window.fetch.bind(window);
  const json = (body, status) => new Response(JSON.stringify(body),
    { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  const served = (url, res) => {
    window.__stubBackend.hits++;
    window.__stubBackend.paths.push(url.slice(origin.length - 1));
    return res;
  };
  window.fetch = async function (input, opts) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf(origin) !== 0) return realFetch(input, opts);
    if (o.native && /\/api\/(tags|ps|show)$/.test(url)) {
      return served(url, json({ error: 'not found' }, 404));
    }
    if (o.serve && /\/v1\/models$/.test(url)) {
      return served(url, json({ object: 'list', data: o.models.map(id => ({ id, object: 'model' })) }));
    }
    if (o.serve && /\/chat\/completions$/.test(url)) {
      let body = {};
      try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) { /* corps illisible */ }
      if (!body.stream) {
        return served(url, json({ choices: [{ message: { role: 'assistant', content: 'Titre' },
          finish_reason: 'stop' }] }));
      }
      const sse = ['Réponse du serveur factice.', null].map(c => 'data: ' + JSON.stringify({
        choices: [c ? { delta: { content: c } } : { delta: {}, finish_reason: 'stop' }],
      }) + '\n\n').join('') + 'data: [DONE]\n\n';
      return served(url, new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    }
    return realFetch(input, opts);
  };
}

// Lance Chromium et pose le montage dans chaque contexte créé ensuite.
// `browser.newPage()` crée un contexte implicite qu'on ne peut pas instrumenter
// avant sa première page : il est donc redirigé vers newContext() + newPage(),
// et le contexte est fermé avec sa page (même cycle de vie qu'avant).
export async function launchIsolated(launchOpts, backendOpts) {
  const o = Object.assign({}, DEFAULTS, { url: STUB_URL, mcpSeeded: seededMcpSentinel(), apiSeeded: seededApiSentinel() }, backendOpts || {});
  const browser = await chromium.launch(launchOpts);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (ctxOpts) => {
    const ctx = await newContext(ctxOpts);
    await ctx.addInitScript(installStubBackend, o);
    const audit = process.env.VERIFY_NET_AUDIT;
    if (audit) {
      const script = path.basename(process.argv[1] || '?');
      ctx.on('request', (r) => {
        const u = r.url();
        if (/^https?:/.test(u) && !AUDIT_ALLOWED.test(u)) appendFileSync(audit, script + ' ' + u + '\n');
      });
    }
    return ctx;
  };
  browser.newPage = async (pageOpts) => {
    const ctx = await browser.newContext(pageOpts);
    const page = await ctx.newPage();
    page.on('close', () => { ctx.close().catch(() => {}); });
    return page;
  };
  return browser;
}
