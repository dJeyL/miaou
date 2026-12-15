// Appairage de MIAOU avec un proxy de test qui sert un serveur `local`
// (relecture croisée d'AY, A1). Le proxy ne sert ses outils `local` et
// `miaou/local/*` qu'à une requête portant la clef `Miaou-Local-Key`, obtenue
// en échangeant le code qu'il journalise au démarrage (`miaou/local/pair`).
//
// Les verify qui ne testent PAS l'appairage s'en servent pour démarrer
// appairés : `pairedKeys(BASE, () => proxyLog)` rend `{ <url de la carte>: clef }`,
// à poser sous `miaou-mcp-local-keys` avec la carte. Le parcours par le toast
// est couvert par verify-mcp-local-pairing.mjs.
//
// Pas d'import de playwright : module de données et de réseau seulement.

const CODE_RE = /code ([A-Z0-9]{5}-[A-Z0-9]{5})/g;

// Dernier code journalisé (un appairage réussi en journalise un nouveau).
export async function pairingCode(readLog, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const all = [...String(readLog()).matchAll(CODE_RE)];
    if (all.length) return all[all.length - 1][1];
    if (Date.now() > deadline) throw new Error('aucun code d\'appairage au journal du proxy');
    await new Promise((r) => setTimeout(r, 100));
  }
}

// Requête JSON-RPC 2026-07-28, comme MIAOU (sans Origin : programme local,
// admis par la garde B3 ; la clef reste exigée par la suite).
export async function pairKey(base, code) {
  const res = await fetch(base + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2026-07-28', 'mcp-method': 'miaou/local/pair' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'miaou/local/pair', params: { code,
      _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientCapabilities': {},
        'io.modelcontextprotocol/clientInfo': { name: 'verify', version: '1' } } } }),
  });
  const text = await res.text();
  const json = JSON.parse(text.trim().startsWith('{') ? text
    : text.split('\n').find((l) => l.startsWith('data: ')).slice(6));
  if (!json.result || typeof json.result.key !== 'string') throw new Error('appairage refusé : ' + text.slice(0, 300));
  return json.result.key;
}

export async function pairedKeys(base, readLog) {
  return { [base + '/mcp']: await pairKey(base, await pairingCode(readLog)) };
}
