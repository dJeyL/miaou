'use strict';

/* ── utils.js ──────────────────────────────────────────────────────────────
   Fonctions pures (ou quasi pures) : échappement, helpers DOM élémentaires,
   tokenisation, scoring, parsing défensif. Aucune logique réseau/persistance.
   Tout est en déclarations `function` ou `const` de portée script : le build
   concatène ces fichiers dans un seul <script>, l'ordre des dépendances est
   garanti par build.py.
   ────────────────────────────────────────────────────────────────────────── */

function escHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ── Acks d'outils (journal client persistant des appels d'outils) ────────────
// Reconnaît le rôle d'ack neuf ('tool-ack') et l'ancien ('memory-ack', jamais
// réécrit — pas de migration silencieuse).
function isAckRole(role) { return role === 'tool-ack' || role === 'memory-ack'; }

// Dérive le kind canonique : entrée neuve (kind) ou legacy (ackType → memory_*).
function ackKindOf(m) {
  if (m.kind) return m.kind;
  if (m.ackType) return 'memory_' + m.ackType; // legacy : 'create'|'update'|'delete'
  return null;
}

// Whitelist UNIQUE des champs d'une entrée tool-ack, partagée par les quatre
// sites de copie (onEarlyAcks/onToolAcks pour le rendu live, openConversation/
// persistCurrent pour la persistance — main.js). Historique : trois copies
// manuelles divergentes, un champ oublié cassait silencieusement le rendu ou
// la persistance (payé avec convId/slug). Ajouter un champ = UNE ligne ici.
// `error`/`resolved` sont copiés en sémantique truthy (jamais `false` explicite
// en storage) ; tous les autres en présence (`!= null`).
const ACK_COPY_FIELDS = [
  'kind', 'ackType',                     // kind canonique / legacy (jamais réécrit)
  'id', 'content', 'prevContent',        // souvenirs (create/update/delete)
  'journalId',                           // souvenirs — entrée du journal à annuler (undoMemoryAck, memory.js)
  'scope', 'proposalId', 'proposalState', // souvenirs — portée demandée ('space' | 'profile') ; proposition pour le profil et
                                          // geste de l'utilisateur ('accepted', 'refused') ou 'full' (cf. memoryProposalView)
  'title', 'count', 'convId',            // lectures d'historique
  'server', 'name', 'intent',            // MCP / traçage d'intention
  'goal',                                 // lot AW — étape de la suite d'appels, nommée par MIAOU (étiqueteur, jamais le modèle) ; posée
                                          // sur l'ENTRÉE du fil après coup (applyStepLabels, main.js), listée ici pour qu'une copie la garde
  'resourceName', 'mime', 'size',        // ressources IDB
  'appendedLen',                          // lot Y — caractères AJOUTÉS, distincts de `size` (total après ajout) ;
                                          // porté par resource_appended ET par l'ack js_eval d'un run avec output_handle
  'outputHandle',                         // js__eval + output_handle (lot Y) — ressource res_… qu'un emit() a alimentée
  'editsCount',                           // lot AZ-1 — passages remplacés par resource__edit
  'copiedFrom',                           // lot AZ-1 — source copiée (att-N, alias, skill:<slug>) quand resource__edit crée une copie
  'attId',                                // pièces jointes (recall_attachment)
  'recordId',                             // X-1d — id de record d'un rappel : IDENTITÉ, là où (attId, convId)
                                          // est un couple ambigu dès qu'un agent rappelle un fichier de son
                                          // parent (le record garde le convId du parent, l'ack porte celui
                                          // de l'agent) ; cf. resolveRecallImages
  'slug', 'created',                      // skills (created : write = création vs modification)
  'uri', 'skillUri',                      // skill MCP lue (skill_read, skill_file_read) : URI du fichier lu, et
                                          // celle du SKILL.md de sa skill pour une annexe ; avec `server`, l'identité
                                          // que skillReadSince compare (jamais l'URI seule)
  'topic', 'query',                      // aide (about_read, about_search)
  'handle',                               // handle SCALAIRE — docs__list / docs__read (le document décrit/lu).
                                          // N'est PLUS porté par js_eval depuis le lot L-2 (multi-entrées), mais
                                          // reste requis par ces deux kinds : ne pas le retirer avec l'autre.
  'inputHandles',                         // js__eval (lot L-2) — objet {clé: handle} des ressources en ENTRÉE,
                                          // remplace le `handle` scalaire du lot L. Objet et non string déjà
                                          // formatée : la mise en forme est un problème d'affichage (ui.js,
                                          // formatToolAcks*), pas de collecte — on garde l'ack riche.
  'outLen', 'code',                      // js__eval (lot L) — taille sortie, code exécuté
  'ok',                                   // issue d'un échec MÉTIER non-isError, PLUSIEURS producteurs : js_eval (lot L),
                                          // docs_extract/docs_pack, et resource_appended (lot Y, où ok:false = calcul
                                          // interrompu, pas écriture ratée). Lu par ackIsError, jamais par kind.
  'path',                                 // docs__extract (lot V-1) — chemin du membre extrait dans l'archive
  'zipEdit',                              // docs__pack avec base — bilan {added, replaced, removed, renamed} ; sa présence fait dire « Archive modifiée »
  'selector',                             // docs__read (V-4) — unité lue : « 2-5 » (pages) ou « Synthèse!B2:E31 » (feuille, V-5)
  'sourceName',                           // docs__read (V-5) — nom du document LU, dont se déduit le mot d'unité ; distinct de resourceName, qui est l'extrait PRODUIT en as_resource (un .txt)
  'message',                             // tool_failed — message d'échec d'un outil natif (toolFail)
  'origin',                               // docs__render_page (V-8) — 'docs_render' : distingue une image PRODUITE d'une pièce jointe RAPPELÉE, sur le même kind (libellé + icône, jamais le routage)
  'webMeta',                              // lot AI — métadonnées de page d'un appel MCP (`_meta["miaou/web"]` de fetch_url :
                                          // titre, nom de site, URL finale, favicon), assainies par webMetaFromResult.
                                          // Hors émission par construction (expandThread n'envoie que result et args) :
                                          // elles n'alimentent que le libellé et l'infobulle des pastilles de source.
  'approval',                             // lot AY — réponse de l'utilisateur à une question posée par le serveur pendant
                                          // l'appel (once, conversation, refuse, declined, sent, stopped), cf. mcp-elicit.js.
                                          // Affichage seul (queue d'ack), hors émission comme webMeta.
  'allAccepted',                          // lot AY — écriture d'un serveur `local` exécutée SANS question sous « Tout accepter »
                                          // (mode effectif rendu par le serveur, cf. localRanUnrestricted, mcp-local.js).
                                          // Affichage (marque d'ack) et exports, hors émission comme approval.
  'localWrite',                           // lot AY-2d — écriture d'un serveur `local` : {upstream, op, checkpoint, repos, paths},
                                          // tirée du `_meta["miaou/local"]` du résultat (localWriteOf). Sert « défaire » et la
                                          // règle du dernier geste (mcp-local-restore.js). Hors émission comme approval.
  'localShell',                           // lot AY-3b — commande d'un serveur `local` : {exitCode, network, denied, undone},
                                          // tirée du `_meta["miaou/local"]` du résultat de `bash` (localShellOf). Marques en
                                          // queue d'ack (code, « bloqué · n », « dépôt défait »). Hors émission comme approval.
  'localDiff',                            // diff unifié d'une écriture de fichier d'un serveur `local` (write, edit, move,
                                          // delete), tiré du `_meta["miaou/local"]` du résultat (localDiffOf), borné par le
                                          // serveur à 64 000 caractères. Inspecteur d'appel seulement, hors émission.
  'localGitDiff',                         // `true` sur un `git_diff` d'un serveur `local` : l'inspecteur rend son résultat
                                          // en diff lisible (localGitDiffParts). Hors émission.
  'localRestore',                         // lot AY-2d — geste de l'utilisateur sur cette écriture : {state: 'undone', at, restored,
                                          // removed, undo} ou {state: 'redone', at}. Un bilan « défait » périmé par un geste plus
                                          // récent est retiré à l'écriture du fil (settleLocalRestores). Hors émission.
  'searchEngine',                         // moteur qui a répondu à une recherche MCP (`_meta["miaou/search"].engine` de
                                          // search/image_search), assaini par searchEngineFromResult. Affichage seul,
                                          // hors émission comme webMeta.
  'libraryWrite',                         // lot AZ-2 — écriture du modèle dans la bibliothèque : {op, fileId, versionId,
                                          // shaAfter}. Sert « défaire » (library.js). Hors émission comme localWrite.
  'libraryRestore',                       // lot AZ-2 — geste de l'utilisateur sur cette écriture : {state: 'undone', at,
                                          // versionId, shaAfter} ou {state: 'redone', at}. Hors émission.
  'libraryDiff',                          // lot AZ-2 — diff unifié de l'écriture (lineDiffUnified, plafonné à 64 000
                                          // caractères), rendu par l'inspecteur comme localDiff. Hors émission.
  'question', 'answer', 'answerText',    // AZ-0 — question posée à l'utilisateur (ask_confirmation, user_question) : texte
                                          // de la question, issue (yes, no, text, stopped, reloaded) et réponse libre. Affichage
                                          // et exports, hors émission (le modèle relit args et result).
  'args', 'result', 'ts', 'group', 'assistantText',   // réinjection cross-turn
  'errorCode', 'authorizationUrl', 'upstream', 'mcpServer',
                                          // campagne AB — refus d'autorisation d'un serveur MCP. Persistés
                                          // (contrairement au `result.errorCode` éphémère de callRemoteTool) :
                                          // ils appellent une action de l'UTILISATEUR, qui peut quitter la
                                          // conversation et y revenir. `errorCode` + `authorizationUrl` sont
                                          // requis TOUS DEUX pour un lien (cf. ackAuthorizationTarget) ;
                                          // `upstream` NOMME ce qui a refusé. `mcpServer` (lot AB-5) porte le
                                          // nom du serveur MCP configuré : depuis que le proxy publie un
                                          // CHEMIN relatif, l'origine doit être retrouvée dans la config à
                                          // l'affichage, et sans ce champ l'ack ne sait pas d'où il vient.
];

// Champs d'enrichissement d'un ack après exécution de son outil, depuis le
// payload du hook `onEnrichLastAck` (api.js). Trois hooks le portent (écran,
// main.js ; agent et parent réveillé, agents.js) : ils recopiaient chacun la
// même liste à la main, et un champ ajouté à l'un manquait aux deux autres —
// la fonction non appliquée à toutes ses sources. Une seule liste ici. Pure.
function ackEnrichmentFields(p) {
  const src = p || {};
  const fields = {};
  const names = ['name', 'args', 'result', 'ts', 'group', 'assistantText', 'webMeta', 'searchEngine', 'approval', 'allAccepted', 'localWrite', 'localShell', 'localDiff', 'localGitDiff', 'answer', 'answerText', 'libraryWrite', 'libraryDiff', 'editsCount'];
  for (const n of names) if (src[n] != null) fields[n] = src[n];
  return fields;
}

function copyAckFields(src, dst) {
  for (const f of ACK_COPY_FIELDS) {
    if (src[f] != null) dst[f] = src[f];
  }
  if (src.error) dst.error = true;
  if (src.resolved) dst.resolved = true;
  return dst;
}

// Prédicat UNIQUE « cet ack rend compte d'un échec ? » — source de vérité du
// rendu en erreur, partagée par le thread live (buildToolAck, acks.js) et les DEUX
// exports (_formatToolCallMd / _formatToolCallHtml). Deux signaux, jamais
// fusionnés dans l'objet persisté :
//   - `error: true` : posé par callRemoteTool (mcp.js) sur les acks MCP
//     distants (isError du serveur, ou throw/timeout du transport).
//   - `ok === false` : posé par le handler js__eval (lot L) — refus de cap ET
//     plantage guest. Côté MODÈLE ces deux cas ne sont volontairement PAS des
//     isError (result texte cadré, pour laisser le modèle se re-cibler sans
//     couper la boucle d'outils) : l'échec n'existe donc QUE dans l'ack, d'où
//     ce second signal. Tester `m.error` seul laissait ces acks en blanc.
// `ok` est explicitement `false` (pas absent) : `!m.ok` serait faux positif sur
// tous les acks qui ne portent pas le champ.
function ackIsError(m) {
  if (!m) return false;
  if (m.error) return true;
  if (m.ok === false) return true;
  return false;
}

// Prédicat UNIQUE « cet ack désigne-t-il une ressource téléchargeable ? »
// (lot V). Source de vérité du bouton de téléchargement des acks
// (`buildToolAck`, acks.js) — ne jamais réécrire une liste de kinds ailleurs.
// Renvoie une CIBLE typée, pas un id nu : les deux familles ne se résolvent pas
// par la même clé (`resource_*` par id de ressource IDB, `attachment_recalled`
// par attId scopé à une conversation — cf. getCachedRecordByAttId), et
// aplatir les deux dans un seul champ ferait résoudre le mauvais store.
// `null` quand l'ack ne désigne rien de téléchargeable, ou qu'il lui manque sa
// clé (ack legacy, champ absent de ACK_COPY_FIELDS à l'époque de l'écriture).
// Pure, testable en QuickJS.
// Ordre D'AFFICHAGE des acks d'un groupe : remet l'ack d'action devant le
// `resource_stored` que son stockage a poussé avant lui. Pure, testable en
// QuickJS ; rend un NOUVEAU tableau, l'entrée n'est jamais mutée.
//
// LE DÉFAUT : pour un outil INTERNE qui matérialise une ressource (`docs__pack`,
// `docs__extract`, `docs__read as_resource`), `_storeBlock` (resources.js)
// pousse son ack au moment où il écrit en IDB — donc AVANT que le handler qui
// l'appelle pousse le sien. Le fil montrait « Ressource enregistrée ›
// archive.zip » puis « Archive créée › archive.zip — 4 membres » : le
// sous-produit devant l'action, dans l'ordre de l'exécution et non dans celui
// de la lecture.
//
// Les outils MCP DISTANTS n'ont jamais eu ce défaut, et c'est ce qui rendait le
// symptôme intermittent : leur ack d'action est drainé par `onEarlyAcks` AVANT
// l'appel réseau, et leur `resource_stored` n'est créé qu'après la réponse par
// `internResourcesFromResult` (api.js, après `await toolPromise`). L'ordre y est
// donc déjà action-puis-sous-produit, et ce tri les laisse inchangés.
//
// AFFICHAGE SEULEMENT, jamais l'état. L'ordre des acks dans le thread porte la
// structure de groupe lue par `enrichedAckGroups`, qui ne relit `assistantText`
// que sur le PREMIER ack du groupe : réordonner la donnée fait reconstruire le
// message assistant à `content: null` et la réponse du modèle DISPARAÎT au
// reload (mesuré). Ce tri s'applique à la seule boucle de peinture du mode
// liste, `state.acks` reste en ordre d'arrivée — ce dont dépend aussi
// `ackGroupVisibleAck`, qui doit continuer à désigner l'action (dernière
// arrivée) comme ack visible du slot compact.
//
// CRITÈRE : identité de la ressource. Un `resource_stored` ne recule que si un
// ack POSTÉRIEUR du même groupe porte le MÊME `id`, c'est-à-dire parle de la
// ressource qu'il vient d'écrire. Un `resource_stored` seul ack de son appel
// (`resource__create`, `resource__from_result`) n'a aucun successeur qui le
// désigne et ne bouge pas — il porte alors lui-même l'intent du modèle (cf. les
// deux postures documentées sur le spec `resource_stored`, ui.js). Un critère
// positionnel (« tout resource_stored suivi d'une action ») attraperait ces
// appels-là dès qu'un AUTRE outil du même tour pousse une action après eux.
function ackDisplayOrder(acks) {
  const list = Array.isArray(acks) ? acks : [];
  if (list.length < 2) return list.slice();
  const out = list.slice();
  for (let i = 0; i < out.length; i++) {
    const m = out[i];
    if (!m || ackKindOf(m) !== 'resource_stored' || !m.id) continue;
    // Cherche l'action qui parle de CETTE ressource, après lui.
    let target = -1;
    for (let j = i + 1; j < out.length; j++) {
      const other = out[j];
      if (other && ackKindOf(other) !== 'resource_stored' && other.id === m.id) { target = j; break; }
    }
    if (target < 0) continue;
    // Glisse le sous-produit JUSTE APRÈS son action, sans déplacer le reste :
    // un groupe peut enchaîner plusieurs couples (action, ressource), qui
    // doivent rester appariés plutôt que tous repoussés en fin de liste.
    out.splice(i, 1);
    out.splice(target, 0, m);
    i--;   // l'index courant porte désormais l'élément suivant
  }
  return out;
}

// Retire des arguments d'un tool_call le champ de traçage que MIAOU ajoute aux
// schémas (`miaou_intent`) : ni un handler interne ni un serveur MCP ne doivent
// le recevoir. Rend une COPIE ; les arguments d'origine restent intacts, c'est
// eux qui sont persistés et rejoués. Pure.
function stripTraceArgs(args) {
  const out = args && typeof args === 'object' ? Object.assign({}, args) : {};
  delete out.miaou_intent;
  return out;
}

// Note ajoutée au résultat EN ERREUR d'un outil distant appelé avec `intent`
// au lieu de `miaou_intent` : certains modèles abrègent le nom, et le serveur
// refuse alors l'argument inconnu dans un texte de validation brut qui ne dit
// pas quoi faire. Rien si l'outil déclare lui-même `intent` (argument
// légitime) ou si le traçage est coupé (`miaou_intent` n'existe alors pas
// dans les schémas). Le texte ne prétend pas que `intent` est LA cause du
// refus : un serveur tolérant peut avoir échoué pour autre chose, et la note
// reste vraie. Rend le texte, ou null. Pure.
function misnamedIntentNote(args, inputSchema, intentEnabled) {
  if (!intentEnabled || !args || typeof args !== 'object') return null;
  if (!Object.prototype.hasOwnProperty.call(args, 'intent')) return null;
  const props = inputSchema && typeof inputSchema === 'object' && inputSchema.properties;
  if (props && typeof props === 'object' && Object.prototype.hasOwnProperty.call(props, 'intent')) return null;
  return 'Note de MIAOU : `intent` ne fait pas partie des arguments de cet outil. '
    + 'L’intention de l’appel se passe dans `miaou_intent` : relance l’appel avec '
    + '`miaou_intent` à la place d’`intent`.';
}

// Clef de répétition d'un tool_call (`TOOL_REPEAT_MAX`, api.js) : le nom et les
// arguments SANS le champ de traçage, clefs triées. Sur la chaîne brute, un
// appel identique qui ne différait que par sa phrase d'intention échappait à la
// borne.
function toolRepeatKey(name, rawArgs) {
  const raw = rawArgs || '';
  let parsed;
  try { parsed = JSON.parse(raw || '{}'); } catch (e) { return name + ':' + raw; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return name + ':' + raw;
  const sorted = function(v) {
    if (Array.isArray(v)) return v.map(sorted);
    if (!v || typeof v !== 'object') return v;
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = sorted(v[k]);
    return o;
  };
  return name + ':' + JSON.stringify(sorted(stripTraceArgs(parsed)));
}

// Découpe les acks d'UNE bulle assistant en segments d'étape (lot AW). Pure,
// testable en QuickJS ; source unique du live, du reload et des deux exports,
// qui groupent tous par bulle. Rend `[{ goal, acks, calls }]` : segments
// contigus qui couvrent tous les acks, dans l'ORDRE D'AFFICHAGE
// (`ackDisplayOrder` est appliqué ici, pour que chaque consommateur peigne les
// acks d'un segment dans le même ordre).
//
// L'étape est le champ `goal` de l'ack, posé par MIAOU (étiqueteur d'étapes,
// `stepLabelRequest`), jamais par le modèle qui travaille : les sondes du lot
// ont montré qu'aucun modèle ne tient un intitulé d'étape d'un argument à
// l'autre. L'étiqueteur nomme un tour entier, donc tous les appels d'un tour
// portent le même `goal` ; les règles ci-dessous tolèrent quand même un tour
// partiellement étiqueté (étiquette arrivée entre deux appels).
//
// UN APPEL = un ack `ackIsExpandable` (args + name), le même critère que le
// payload. Un ack sans `args` est un sous-produit (`resource_stored`) : il suit
// l'appel qui le précède dans l'ordre d'affichage, ou le premier appel s'il
// n'en a aucun devant lui.
//
// RÈGLES, dans cet ordre :
//   1. dans un tour (`group`), les appels qui précèdent la PREMIÈRE étape
//      posée du tour la prennent ; après elle, chaque appel garde la dernière
//      vue ;
//   2. un tour sans étape (étiquetage absent, en cours ou échoué) hérite de
//      l'étape courante de la bulle ;
//   3. un segment qui couvre moins de deux appels n'affiche son étape que si
//      la bulle compte AUSSI une étape d'au moins deux appels : seul dans sa
//      bulle, il doublerait l'intention (son `goal` vaut alors null) ; à côté
//      d'une vraie étape, il en est une de plus — et l'en-tête ne s'éteint pas
//      au premier appel de chaque nouvelle étape, avant que le suivant ne la
//      confirme (constaté sur un modèle qui fait un appel par tour). Les
//      segments sans étape voisins sont fusionnés.
//   Le seuil de deux appels ne compte que les appels qui PORTENT l'étape :
//   un appel qui en hérite (tour dont l'étiquette n'est pas encore arrivée,
//   ou n'arrivera pas) est rangé sous elle sans la confirmer. Sinon l'appel
//   en vol faisait passer l'étape précédente à deux appels, tout s'affichait,
//   puis s'éteignait à l'arrivée de sa propre étiquette (constaté en réel).
// Pas de remise à zéro à coder : une bulle se termine à chaque message
// utilisateur, interjection comprise.
function ackGoalOf(m) {
  const g = m ? m.goal : null;
  if (typeof g !== 'string') return null;
  const t = g.replace(/\s+/g, ' ').trim();
  return t || null;
}
function ackGoalSegments(acks) {
  const list = ackDisplayOrder(acks);
  // Appels, et rattachement de chaque ack à l'index de son appel.
  const calls = [];
  const owner = [];
  for (let i = 0; i < list.length; i++) {
    if (ackIsExpandable(list[i])) calls.push(i);
    owner.push(calls.length - 1);
  }
  if (!calls.length) return list.length ? [{ goal: null, acks: list, calls: 0 }] : [];
  for (let i = 0; i < owner.length; i++) if (owner[i] < 0) owner[i] = 0;
  // But effectif de chaque appel (règles 1 et 2).
  const eff = new Array(calls.length).fill(null);
  let current = null;
  let k = 0;
  while (k < calls.length) {
    const grp = list[calls[k]].group;
    let end = k + 1;
    if (grp != null) while (end < calls.length && list[calls[end]].group === grp) end++;
    let first = null;
    for (let c = k; c < end && first == null; c++) first = ackGoalOf(list[calls[c]]);
    if (first != null) current = first;
    for (let c = k; c < end; c++) {
      const g = ackGoalOf(list[calls[c]]);
      if (g != null) current = g;
      eff[c] = current;
    }
    k = end;
  }
  // Segments bruts par but effectif, puis seuil de deux appels (règle 3).
  const raw = [];
  for (let i = 0; i < list.length; i++) {
    const goal = eff[owner[i]];
    const last = raw[raw.length - 1];
    const isCall = calls[owner[i]] === i ? 1 : 0;
    const own = isCall && ackGoalOf(list[i]) != null ? 1 : 0;
    if (last && last.goal === goal) {
      last.acks.push(list[i]);
      last.calls += isCall;
      last.own += own;
    } else {
      raw.push({ goal, acks: [list[i]], calls: isCall, own });
    }
  }
  const out = [];
  const anyStep = raw.some(s => s.goal != null && s.own >= 2);
  for (const s of raw) {
    const goal = (s.own >= 2 || anyStep) ? s.goal : null;
    const last = out[out.length - 1];
    if (last && last.goal === null && goal === null) {
      last.acks = last.acks.concat(s.acks);
      last.calls += s.calls;
    } else {
      out.push({ goal, acks: s.acks, calls: s.calls });
    }
  }
  return out;
}

// Acks de la bulle en cours d'un fil : la suite d'acks qui le termine (une
// bulle se ferme à tout message qui n'est pas un ack). Pure.
function bubbleTailAcks(thread) {
  const list = Array.isArray(thread) ? thread : [];
  let start = list.length;
  while (start > 0 && list[start - 1] && isAckRole(list[start - 1].role)) start--;
  return list.slice(start);
}

// Acks fictifs d'un tour qui va s'exécuter, depuis ses tool_calls (arguments en
// chaîne brute) : ce que le fil contiendra une fois le tour servi. Pure.
function upcomingCallAcks(upcoming, group, goal) {
  const out = [];
  for (const tc of (Array.isArray(upcoming) ? upcoming : [])) {
    const fn = tc && tc.function;
    if (!fn || !fn.name) continue;
    let args = {};
    try { args = JSON.parse(fn.arguments || '{}') || {}; } catch (e) { args = {}; }
    const a = { role: 'tool-ack', name: fn.name, args, group: group == null ? '\x00upcoming' : group };
    if (goal) a.goal = goal;
    out.push(a);
  }
  return out;
}

// Étape à annoncer dans le composer pendant une phase d'outils : celle du
// dernier segment de la bulle en cours, appels à venir compris. `upcoming` :
// les tool_calls du tour qui s'exécute, absents à la phase d'analyse ;
// `upcomingGoal` : l'étape que l'étiqueteur leur a déjà donnée, s'il a
// répondu. Mêmes règles que le fil (ackGoalSegments), donc une étape portée
// par un seul appel ne s'annonce pas plus ici que là. Pure.
function composerToolGoal(thread, upcoming, upcomingGoal) {
  const acks = bubbleTailAcks(thread).concat(upcomingCallAcks(upcoming, null, upcomingGoal));
  const segs = ackGoalSegments(acks);
  return segs.length ? segs[segs.length - 1].goal : null;
}

// ── Étiqueteur d'étapes (lot AW) ────────────────────────────────────────────
// MIAOU nomme lui-même les étapes d'une suite d'appels : à chaque tour
// d'outils, une requête courte au modèle de la génération, HORS de son
// contexte (rien n'est ajouté au message système ni aux schémas), dit si le
// tour poursuit l'étape en cours ou en ouvre une, et laquelle. Ces purs
// préparent la requête et lisent la réponse ; l'orchestration est dans main.js
// (`noteToolTourForSteps`), l'appel réseau dans api.js (`generateStepLabels`).

// Ligne d'appel lue par l'étiqueteur : le nom de l'outil sans son préfixe de
// serveur (« conv__list », « web__search » : le namespace dit la famille) et ce que
// l'appel fait — l'intention si le modèle l'a donnée, sinon les valeurs
// scalaires des arguments, tronquées. Pure.
function stepLabelCallLine(m) {
  const parts = String((m && m.name) || '').split('__');
  const name = parts.length > 1 ? parts.slice(1).join('__') : parts[0];
  const args = m && m.args && typeof m.args === 'object' ? m.args : {};
  const intent = typeof args.miaou_intent === 'string' && args.miaou_intent.trim()
    ? args.miaou_intent : (typeof m.intent === 'string' ? m.intent : '');
  let desc = intent.replace(/\s+/g, ' ').trim();
  if (!desc) {
    desc = Object.keys(args).filter(k => k !== 'miaou_intent')
      .map(k => args[k]).filter(v => typeof v === 'string' || typeof v === 'number')
      .map(v => String(v).replace(/\s+/g, ' ').trim()).join(' ; ');
  }
  if (desc.length > STEP_LABEL_LINE_MAX) desc = desc.slice(0, STEP_LABEL_LINE_MAX - 1) + '…';
  return name + (desc ? ' — ' + desc : '');
}
const STEP_LABEL_LINE_MAX = 120;
// Appels montrés par étape déjà nommée : les derniers suffisent à dire où en
// est l'étape, et bornent la requête quelle que soit la longueur de la bulle.
const STEP_LABEL_STEP_CALLS = 4;

// Ce qu'il faut demander à l'étiqueteur pour la bulle en cours, ou null s'il
// n'y a rien à demander. `acks` : les acks de la bulle (bubbleTailAcks) ;
// `upcoming` / `upcomingGroup` : le tour qui commence. Rend
// `{ steps: [{ label, lines }], tours: [{ group, lines }] }` :
//   - `steps`, les étapes déjà nommées, dans l'ordre, avec leurs derniers
//     appels (tours voisins de même étiquette fusionnés) ;
//   - `tours`, les tours à nommer : ceux qui suivent la dernière étape nommée
//     sans étiquette (un premier tour d'un seul appel n'est pas soumis seul :
//     une étape d'un appel ne s'affiche pas), puis le tour qui commence. Un
//     tour sans étiquette PRÉCÉDÉ d'un tour nommé n'est pas resoumis : il
//     hérite (règle 2 d'ackGoalSegments).
// null quand la bulle, tour qui commence compris, compte moins de deux appels :
// aucune étape ne s'afficherait. Pure.
function stepLabelPlan(acks, upcoming, upcomingGroup) {
  // Les acks du tour qui commence peuvent déjà être dans la bulle (requête
  // chaînée derrière une précédente, partie après leur arrivée) : ils sont
  // comptés une fois, par ses tool_calls.
  const calls = ackDisplayOrder(Array.isArray(acks) ? acks : [])
    .filter(a => ackIsExpandable(a) && (upcomingGroup == null || a.group !== upcomingGroup));
  const next = upcomingCallAcks(upcoming, upcomingGroup);
  if (!next.length || calls.length + next.length < 2) return null;
  const tours = [];
  for (const c of calls) {
    const last = tours[tours.length - 1];
    if (last && c.group != null && last.group === c.group) last.calls.push(c);
    else tours.push({ group: c.group, calls: [c] });
  }
  for (const t of tours) {
    t.label = null;
    for (const c of t.calls) { const g = ackGoalOf(c); if (g) { t.label = g; break; } }
  }
  let lastLabeled = -1;
  for (let i = 0; i < tours.length; i++) if (tours[i].label) lastLabeled = i;
  const steps = [];
  for (let i = 0; i <= lastLabeled; i++) {
    const t = tours[i];
    const label = t.label || (steps.length ? steps[steps.length - 1].label : null);
    if (!label) continue;
    const prev = steps[steps.length - 1];
    if (prev && prev.label === label) prev.calls = prev.calls.concat(t.calls);
    else steps.push({ label, calls: t.calls.slice() });
  }
  const pending = tours.slice(lastLabeled + 1).map(t => ({ group: t.group, lines: t.calls.map(stepLabelCallLine) }));
  pending.push({ group: upcomingGroup, lines: next.map(stepLabelCallLine) });
  return {
    steps: steps.map(st => ({ label: st.label, lines: st.calls.slice(-STEP_LABEL_STEP_CALLS).map(stepLabelCallLine) })),
    tours: pending,
  };
}

// Texte d'un contenu utilisateur, chaîne ou parts (image jointe au tour
// d'attache, où seul le texte compte). Pure.
function userContentText(content) {
  return Array.isArray(content)
    ? content.filter(p => p && p.type === 'text').map(p => p.text).join(' ')
    : String(content == null ? '' : content);
}

// Rattrapage des conversations antérieures à l'étiqueteur : les bulles du fil
// à nommer d'un coup, chacune avec la demande qui la précède. Une bulle est
// retenue si elle compte au moins deux appels, qu'AUCUN ne porte d'étape (une
// bulle déjà nommée, même en partie, n'est pas reprise) et que ses appels
// portent un `group` (les acks d'avant les groupes de tour ne se nomment pas :
// l'étiquette s'adresse par groupe). Rend `[{ request, plan }]`, `plan` au
// format de stepLabelPlan sans étape déjà nommée : tous les tours de la bulle
// sont soumis dans une seule requête. Pure.
function stepBackfillBubbles(thread) {
  const list = Array.isArray(thread) ? thread : [];
  const out = [];
  let request = '';
  let i = 0;
  while (i < list.length) {
    const m = list[i];
    if (!m || !isAckRole(m.role)) {
      if (m && m.role === 'user' && !m._synthetic) request = userContentText(m.content);
      i++;
      continue;
    }
    let j = i;
    while (j < list.length && list[j] && isAckRole(list[j].role)) j++;
    const calls = ackDisplayOrder(list.slice(i, j)).filter(ackIsExpandable);
    i = j;
    if (calls.length < 2 || calls.some(c => ackGoalOf(c))) continue;
    const tours = [];
    for (const c of calls) {
      if (c.group == null) continue;
      const last = tours[tours.length - 1];
      if (last && last.group === c.group) last.lines.push(stepLabelCallLine(c));
      else tours.push({ group: c.group, lines: [stepLabelCallLine(c)] });
    }
    if (tours.length) out.push({ request, plan: { steps: [], tours } });
  }
  return out;
}

// Pose des étiquettes `{ group: étiquette }` sur les acks d'une liste de
// messages (fil ou record persisté), en place. Rend les acks modifiés. Pure
// au sens du runner : aucune I/O.
function applyStepLabelsToMessages(messages, labels) {
  const touched = [];
  for (const m of (Array.isArray(messages) ? messages : [])) {
    if (!m || !isAckRole(m.role) || m.group == null) continue;
    const label = labels[m.group];
    if (label && m.goal !== label) { m.goal = label; touched.push(m); }
  }
  return touched;
}

// Message utilisateur de la requête d'étiquetage. `request` : le dernier
// message de l'utilisateur (tronqué), qui situe le travail. Pure.
function stepLabelUserMessage(request, plan) {
  const req = String(request || '').replace(/\s+/g, ' ').trim();
  const out = ['Demande : ' + (req.length > 400 ? req.slice(0, 399) + '…' : req), ''];
  if (plan.steps.length) {
    out.push('Étapes déjà nommées :');
    plan.steps.forEach((st, i) => {
      out.push((i + 1) + '. ' + st.label);
      for (const l of st.lines) out.push('   - ' + l);
    });
  } else {
    out.push('Étapes déjà nommées : aucune.');
  }
  out.push('', 'Nouveaux tours :');
  plan.tours.forEach((t, i) => {
    out.push('Tour ' + (i + 1) + ' :');
    for (const l of t.lines) out.push('   - ' + l);
  });
  return out.join('\n');
}

// Lit la réponse de l'étiqueteur : une ligne par tour soumis, « = » (poursuit
// l'étape précédente) ou un intitulé. Rend `{ group: étiquette }` pour les
// tours résolus ; une ligne illisible, manquante ou trop longue laisse son
// tour sans étiquette (il héritera au rendu). « = » se résout sur l'étape
// précédente, nommée avant ou dans cette même réponse ; sans elle, il est
// ignoré. Raisonnement laissé dans `content` (`</think>`) retiré comme au
// titrage. Pure.
function parseStepLabels(out, plan) {
  let t = String(out || '');
  const thinkEnd = t.toLowerCase().lastIndexOf('</think>');
  if (thinkEnd !== -1) t = t.slice(thinkEnd + '</think>'.length);
  const lines = t.split('\n')
    .map(l => l.replace(/^\s*(?:[-*•]\s*|\d+[.)]\s*|tour\s*\d+\s*:\s*)/i, '')
      .replace(/[*_`]+/g, '').replace(/^["'«»\s]+|["'«».\s]+$/g, '').trim())
    .filter(Boolean);
  let prev = plan.steps.length ? plan.steps[plan.steps.length - 1].label : null;
  const res = {};
  plan.tours.forEach((tour, i) => {
    const l = lines[i];
    let label = null;
    if (l === '=' || /^(suite|idem)$/i.test(l || '')) label = prev;
    else if (l && l.length <= STEP_LABEL_MAX_CHARS && l.split(/\s+/).length <= STEP_LABEL_MAX_WORDS) label = l;
    if (label && tour.group != null) { res[tour.group] = label; prev = label; }
  });
  return res;
}
// Au-delà, la ligne est une phrase ou un commentaire, pas un intitulé : le
// prompt demande 2 à 6 mots, la marge absorbe une préposition de trop.
const STEP_LABEL_MAX_WORDS = 9;
const STEP_LABEL_MAX_CHARS = 70;

function ackDownloadTarget(m) {
  if (!m) return null;
  const kind = ackKindOf(m);
  const name = m.resourceName || '';
  const mime = m.mime || '';
  // resource_appended (lot Y) rejoint les deux autres : c'est le SEUL ack de
  // l'appel (contrairement à docs__pack/docs__extract, qui laissent _storeBlock
  // pousser un resource_stored porteur du bouton), donc sans lui la ressource
  // complétée n'aurait aucune affordance de téléchargement.
  // resource_edited (lot AZ-1) : même raison, seul ack de son appel ; sur une
  // copie, `id` est la NOUVELLE res_ (c'est elle qu'on télécharge).
  if (kind === 'resource_stored' || kind === 'resource_presented' || kind === 'resource_appended' ||
      kind === 'resource_edited') {
    return m.id ? { by: 'resource', id: m.id, name, mime } : null;
  }
  if (kind === 'attachment_recalled') {
    return m.attId ? { by: 'attachment', attId: m.attId, convId: m.convId || null, name, mime } : null;
  }
  return null;
}

// Prédicat UNIQUE « cet ack désigne-t-il le fil d'un agent qu'on peut aller
// ouvrir ? » Source de vérité du bouton œil des acks agent (`buildToolAck`,
// acks.js) — ne jamais réécrire une liste de kinds ailleurs, même doctrine que
// `ackDownloadTarget` et `ackHasInspectableDetail`.
//
// Les QUATRE kinds agent, pas le seul `agent_spawn` : ils partagent déjà le
// même rendu de libellé cliquable (`renderAgentAckLabel`) et le même `convId`.
// N'en équiper qu'un produirait l'asymétrie « ici le fil s'ouvre d'un clic,
// là il faut déplier le détail pour retrouver le même lien », alors que rien
// dans la donnée ne distingue ces cas.
//
// `conversation_read` est DEHORS bien qu'il porte aussi un `convId` cliquable :
// son icône de kind EST déjà ICON_EYE, un bouton œil y mettrait deux yeux sur
// la même ligne. Ce n'est donc pas « tout ack désignant une conversation »,
// c'est « les acks agent », et le nom le dit.
//
// Ne vérifie PAS que la conversation existe : cette fonction est pure et
// testable en QuickJS, là où `loadConversation` touche le stockage. Même
// partage que `ackDownloadTarget`, qui désigne une ressource sans préjuger de
// sa disponibilité — le rendu tranche, le prédicat désigne.
//
// `null` quand l'ack n'est pas un ack agent, ou qu'il lui manque son `convId`
// (ack écrit avant que le champ n'entre dans ACK_COPY_FIELDS) : sans cible, un
// bouton n'aurait nulle part où mener.
function ackAgentConvTarget(m) {
  if (!m) return null;
  const kind = ackKindOf(m);
  if (kind !== 'agent_spawn' && kind !== 'agent_status' &&
      kind !== 'agent_result' && kind !== 'agent_abort') return null;
  return m.convId ? { convId: m.convId } : null;
}

// Code d'erreur machine partagé avec `mcp_proxy` (campagne AB) : l'appel visait
// un serveur amont dont le proxy ne détient pas (ou plus) d'autorisation OAuth.
// Porté dans `error.data.code`, même slot applicatif que REF_UNKNOWN_ERROR_CODE
// (tools.js) — UNE seule constante, jamais dupliquée en dur.
//
// Ici et non dans tools.js parce que le PRÉDICAT vit ici (il est pur, il est lu
// par le rendu) : garder la constante à côté de son unique consommateur direct
// évite la paire « constante d'un côté, test de l'autre » qui dérive.
const AUTHORIZATION_REQUIRED_ERROR_CODE = 'AUTHORIZATION_REQUIRED';

// Code d'erreur machine du proxy de miaou-mcp-servers pour un appel d'outil
// dont l'upstream attend un mot de passe volatil (mcp-secrets.js). `error.data`
// porte `{ code, upstream }`, sans la clef : un appel d'outil n'est pas gardé
// par l'origine. Même slot applicatif que les deux codes voisins.
const SECRET_REQUIRED_ERROR_CODE = 'SECRET_REQUIRED';

// Origine d'une URL d'autorisation, SI elle est recevable — `null` sinon.
// Renvoie l'origine plutôt qu'un booléen : l'appelant doit l'AFFICHER en clair
// (l'utilisateur voit vers où il part avant de cliquer), et un prédicat booléen
// l'aurait obligé à re-parser l'URL pour l'obtenir, donc à écrire une seconde
// formule d'analyse à côté de celle qui décide. Un seul parsing, un seul verdict.
//
// Cette URL vient du RÉSEAU : c'est la seule de MIAOU dans ce cas (le lien du
// footer d'export vient du build). Un serveur MCP compromis peut renvoyer
// `AUTHORIZATION_REQUIRED` avec une URL vers un faux formulaire de login — au
// pire moment, puisque l'utilisateur S'ATTEND alors à devoir s'authentifier.
// D'où une liste FERMÉE de ce qui est accepté, et un refus explicite pour tout
// le reste : jamais de dégradation silencieuse vers un lien nu.
//
// Accepté : `https:` vers n'importe quel hôte (l'AS tiers légitime), et `http:`
// vers le loopback LITTÉRAL seul (le cas nominal — le proxy tourne en local et
// l'URL pointe vers son propre `/authorize/{name}`). `localhost` est inclus :
// il ne se résout pas ailleurs qu'en loopback dans un navigateur.
// Refusé, entre autres : `javascript:`, `data:`, `file:`, `http:` vers un hôte
// quelconque (interceptable en clair), et toute chaîne non parsable.
//
// Le verdict est rendu à l'AFFICHAGE, jamais seulement à l'écriture : un ack
// relu depuis le stockage (ou écrit par une version antérieure de MIAOU)
// repasse par ce même prédicat, sans quoi la garde ne couvrirait que les acks
// de la session courante.
//
// Pure — pas d'`URL` global en QuickJS, donc parsing à la main plutôt que
// `new URL()`. Le format visé est étroit et connu ; ce qui n'y entre pas est
// refusé, ce qui est le comportement voulu.
const _LOOPBACK_HOSTS = ['127.0.0.1', '[::1]', 'localhost'];

function authorizationUrlOrigin(url) {
  if (typeof url !== 'string') return null;
  const raw = url.trim();
  if (!raw) return null;
  // Un caractère de contrôle (dont \n, \t) permettrait de masquer le vrai
  // schéma à l'oeil sans changer ce que le navigateur exécute.
  for (let i = 0; i < raw.length; i++) {
    if (raw.charCodeAt(i) <= 0x20) return null;
  }
  const sep = raw.indexOf('://');
  if (sep < 0) return null;
  const scheme = raw.slice(0, sep).toLowerCase();
  if (scheme !== 'https' && scheme !== 'http') return null;
  // L'autorité s'arrête au premier `/`, `?` ou `#`. La chercher explicitement
  // évite qu'un `@` plus loin dans le chemin (`https://vrai.site/x@faux.site`)
  // ne soit pris pour un userinfo.
  const rest = raw.slice(sep + 3);
  let end = rest.length;
  for (let i = 0; i < rest.length; i++) {
    const c = rest.charAt(i);
    if (c === '/' || c === '?' || c === '#') { end = i; break; }
  }
  const authority = rest.slice(0, end);
  if (!authority) return null;
  // `user@host` : refusé sans exception. Un userinfo n'a aucun usage légitime
  // dans une URL d'autorisation, et c'est le vecteur classique pour faire lire
  // `https://accounts.google.com` là où l'hôte réel est ce qui suit le `@`.
  if (authority.indexOf('@') >= 0) return null;
  // Hôte et port : le `:` du port est le DERNIER, pour ne pas couper une
  // adresse IPv6 littérale (`[::1]:8765`).
  const colon = authority.lastIndexOf(':');
  const bracket = authority.lastIndexOf(']');
  const hasPort = colon > bracket;
  const host = (hasPort ? authority.slice(0, colon) : authority).toLowerCase();
  const port = hasPort ? authority.slice(colon + 1) : '';
  if (!host) return null;
  if (hasPort && !/^[0-9]+$/.test(port)) return null;
  if (scheme === 'http' && _LOOPBACK_HOSTS.indexOf(host) < 0) return null;
  return host + (port ? ':' + port : '');
}

// ── Upstreams en attente d'autorisation (campagne AB-5) ─────────────────────
//
// MIAOU MODÉLISE désormais la notion d'upstream. C'est un renversement assumé
// de ce que disait la campagne AB-3 (« MIAOU n'apprend pas la notion
// d'upstream, il ne la modélise nulle part »), et la raison du changement est
// la granularité : MIAOU raisonne en SERVEUR CONFIGURÉ (une carte, une URL, une
// entrée de `_remoteStatus`), le proxy raisonne en UPSTREAMS AGRÉGÉS (N derrière
// une seule URL). Tant que l'upstream ne servait qu'à nommer un refus dans un
// libellé, l'ignorer était gratuit. Dès qu'il faut dire « ce serveur marche,
// mais deux des choses qu'il agrège attendent une autorisation », il faut le
// nommer, le compter et l'adresser — donc le modéliser.

// Clé du `_meta` de `tools/list` par laquelle un proxy énumère ses upstreams
// non autorisés (contrat publié par miaou-mcp-servers, lot AB-4). Préfixée :
// `_meta` est un espace partagé, une clé nue collisionnerait.
const UNAUTHORIZED_UPSTREAMS_META_KEY = 'miaou/unauthorized_upstreams';

// Extrait les upstreams à autoriser d'un résultat `tools/list` quelconque.
//
// DÉFENSIF sans exception : cette surface est FACULTATIVE, et `connectMcpServer`
// dégrade gracieusement par contrat — tout échec y marque le serveur en erreur
// et n'expose aucun de ses outils. Une clé absente, un type inattendu, une
// entrée incomplète ne doivent donc jamais rien faire échouer : ce qui n'est pas
// exploitable est ignoré, et le reste passe.
//
// Rend toujours un tableau (vide si rien), jamais `null` : l'appelant compte et
// itère, et un `null` l'obligerait à garder les deux cas.
// Pure, testable en QuickJS.
function unauthorizedUpstreamsFromList(listed) {
  if (!listed || typeof listed !== 'object') return [];
  const meta = listed._meta;
  if (!meta || typeof meta !== 'object') return [];
  const raw = meta[UNAUTHORIZED_UPSTREAMS_META_KEY];
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!name) continue;   // sans nom, rien à afficher ni à adresser
    const path = typeof entry.authorize_path === 'string' ? entry.authorize_path.trim() : '';
    out.push({ name: name, authorizePath: path || null });
  }
  return out;
}

// Compose l'URL d'autorisation depuis l'URL du serveur MCP et le chemin relatif
// publié par le proxy. Rend `null` si la composition n'est pas sûre.
//
// L'ORIGINE VIENT DE `server.url`, jamais du proxy. C'est la seule valeur qui
// décrive comment MIAOU joint RÉELLEMENT le proxy : celui-ci ne connaît que son
// adresse d'écoute (il replie même `0.0.0.0` sur `127.0.0.1`), donc derrière un
// reverse proxy il publierait une origine injoignable. D'où le chemin relatif
// dans le contrat, et cette composition ici.
//
// Ce n'est PAS `authorizationUrlOrigin` et il ne faut pas l'y renvoyer. Cette
// garde-là protège contre une URL DICTÉE PAR UN TIERS dans un message d'erreur
// (modèle de menace d'AB-3 : un serveur compromis pointant un faux formulaire
// de login). Ici l'origine est celle que l'UTILISATEUR a saisie dans le drawer :
// lui appliquer la garde de l'ack sous-entendrait qu'elle vient d'ailleurs.
//
// Ce qui reste à garder, et qui est plus étroit : le CHEMIN vient du réseau. Il
// doit commencer par `/` et ne peut pas être protocol-relative (`//autre.hote/x`
// changerait d'hôte en gardant l'air d'un chemin) ni porter un schéma.
// Pure, testable en QuickJS.
function composeAuthorizationUrl(serverUrl, authorizePath) {
  if (typeof serverUrl !== 'string' || typeof authorizePath !== 'string') return null;
  const path = authorizePath.trim();
  if (path.charAt(0) !== '/') return null;      // relatif au serveur, jamais au document
  if (path.charAt(1) === '/') return null;      // protocol-relative : change d'hôte
  if (path.indexOf(':') >= 0) return null;      // aucun schéma n'a sa place dans un chemin
  for (let i = 0; i < path.length; i++) {
    if (path.charCodeAt(i) <= 0x20) return null;
  }
  // L'origine se lit sur l'URL saisie par l'utilisateur. `authorizationUrlOrigin`
  // rend host[:port] et rien d'autre : on récupère le schéma séparément, puisque
  // c'est la même valeur qui a été validée.
  const raw = serverUrl.trim();
  const sep = raw.indexOf('://');
  if (sep < 0) return null;
  const scheme = raw.slice(0, sep).toLowerCase();
  if (scheme !== 'https' && scheme !== 'http') return null;
  const origin = authorizationUrlOrigin(raw);
  if (!origin) return null;
  return scheme + '://' + origin + path;
}

// Délai d'attente d'une carte MCP, en SECONDES, depuis un objet de carte brut.
// Rend 0 quand rien d'exploitable n'est présent — l'appelant substitue alors son
// défaut, qu'il est seul à connaître (`MCP_DEFAULT_TIMEOUT_S`, storage.js).
//
// Lit `timeout_s` en priorité, et retombe sur l'ancien `timeout` **en
// millisecondes** : les cartes persistées avant ce changement le portent, et un
// `30000` relu comme des secondes donnerait huit heures d'attente. La bascule se
// fait sur le NOM du champ, jamais sur un seuil de valeur — un « au-dessus de
// 1000, ce sont sûrement des ms » se déclencherait un jour sur une valeur
// légitime, et se tairait sur `timeout: 500`.
//
// Pure, testable en QuickJS.
function mcpTimeoutSeconds(o) {
  const src = o || {};
  if (typeof src.timeout_s === 'number' && src.timeout_s > 0) return src.timeout_s;
  if (typeof src.timeout === 'number' && src.timeout > 0) return Math.round(src.timeout / 1000);
  return 0;
}

// Faut-il retenter ce serveur au retour de l'utilisateur ? Pure, testable, et
// SÉPARÉE de la pastille : celle-ci répond à « qu'affiche-t-on ? », celle-là à
// « que retente-t-on ? » — deux questions dont les réponses divergent déjà (une
// erreur masque une attente à l'affichage, mais les deux se retentent).
//
// Un serveur EN DÉFAUT (erreur, ou upstream à autoriser) est retenté
// immédiatement, sans throttle : c'est le cas d'usage — on lance le proxy en
// console, on revient, ça repart. Lui appliquer le délai le rendrait muet
// pendant deux minutes juste après l'échec qu'on cherche à réparer.
//
// Un serveur SAIN est retenté au plus une fois par `minIntervalMs`, pour relire
// sa liste d'outils sans transformer chaque retour de fenêtre en handshake. Le
// throttle est PAR SERVEUR : un horodatage global ferait qu'un serveur ajouté à
// l'instant bloquerait la vérification de tous les autres.
//
// `lastAttempt` à 0 (jamais tenté) passe toujours — `now - 0` dépasse tout
// intervalle raisonnable, mais on ne s'en remet pas à cette arithmétique : le
// cas est explicite, parce qu'une horloge remise à zéro ou un `now` de test à
// petite valeur le rendrait faux en silence.
function shouldRecheckMcpServer(status, lastAttempt, now, minIntervalMs) {
  if (!status) return false;
  if (status.state === 'error') return true;
  // 'connecting' : une tentative est en vol. AVANT les upstreams à autoriser,
  // qu'une carte établie garde pendant sa reconnexion.
  if (status.state !== 'ok') return false;
  const up = Array.isArray(status.unauthorizedUpstreams) ? status.unauthorizedUpstreams : [];
  if (up.length) return true;
  if (!lastAttempt) return true;
  return (now - lastAttempt) >= minIntervalMs;
}

// ── Santé du backend API ────────────────────────────────────────────────────
// TROIS états, pas deux, et la distinction est le cœur du prédicat : « pas
// configuré » n'est PAS « ne répond pas ».
//
//   'unconfigured' — URL absente, ou clef absente alors que le build l'exige.
//                    Rien à sonder, et sonder serait FAUX : une requête sans
//                    clef sur un endpoint qui en réclame une rend 401, qu'on
//                    lirait comme une panne alors que c'est un réglage manquant.
//   'down'         — configuré, mais le dernier signal dit qu'il ne répond pas.
//   'ok'           — configuré et joignable.
//
// Les deux états dégradés appellent des gestes DIFFÉRENTS (ouvrir les réglages
// vs attendre/relancer le serveur) : les confondre sous une seule pastille
// rouge, c'est envoyer l'utilisateur au mauvais endroit. Le composer fait déjà
// cette distinction dans son placeholder ; la pastille doit dire la même chose
// que lui.
//
// `probe` est le dernier verdict de sonde ou d'échange : `null` = jamais rien
// observé (on présume joignable plutôt que d'accuser un backend qu'on n'a pas
// encore essayé — un rouge au démarrage, avant tout appel, serait un mensonge),
// `{ ok: false }` = observé en défaut, `{ ok: true }` = observé joignable.
// Pure, testable en QuickJS.
function resolveBackendHealth(cfg, requireKey, probe) {
  const url = ((cfg && cfg.url) || '').trim();
  const key = ((cfg && cfg.key) || '').trim();
  if (!url) return 'unconfigured';
  if (requireKey && !key) return 'unconfigured';
  if (probe && probe.ok === false) return 'down';
  return 'ok';
}

// Libellé de l'indicateur d'activité de fond : celui de la tâche la plus
// récemment démarrée ENCORE EN COURS, `null` si rien ne tourne. `tasks` est la
// liste des jetons dans l'ordre de démarrage (cf. bgActivityStart, ui.js).
// Quand une tâche courte lancée pendant une longue finit, le libellé revient à
// la longue au lieu de rester sur la courte. Pure, testable en QuickJS.
function bgActivityCurrentLabel(tasks) {
  if (!tasks || !tasks.length) return null;
  return tasks[tasks.length - 1].label;
}

// Un verdict observé s'applique-t-il encore au serveur ACTIF ? Le verdict est
// global (`_backendProbe` ne dit rien du serveur qu'il juge) : il qualifie le
// serveur actif au moment où il est posé, pas celui qu'on a interrogé. Tout
// appel qui traverse un `await` — un stream, un résumé, une sonde /models —
// peut donc revenir après un changement de serveur actif et accuser (ou
// absoudre) un serveur qu'il n'a jamais touché. L'appelant passe l'id du
// serveur capturé AVANT l'appel ; un id absent (`null`/`undefined`) garde
// l'ancien comportement, pour un appelant qui n'a rien à capturer.
// Pure, testable en QuickJS.
function backendVerdictApplies(verdictServerId, activeServerId) {
  if (verdictServerId == null) return true;
  return verdictServerId === activeServerId;
}

// Faut-il sonder le backend au retour de l'utilisateur ? Même séparation que
// pour le MCP — `resolveBackendHealth` répond à « qu'affiche-t-on ? », celle-ci
// à « que retente-t-on ? ».
//
// Trois règles, et la première est la raison d'être de la fonction :
//   - 'unconfigured' ne sonde JAMAIS. Il n'y a rien à joindre, et taper un
//     endpoint avec une clef vide à chaque retour de fenêtre produirait une
//     rafale de 401 sans rien apprendre.
//   - 'down' sonde sans délai : c'est le cas d'usage — on relance Ollama, on
//     revient, ça repart. Le throttle l'y rendrait muet deux minutes juste
//     après la panne qu'on cherche à voir réparée.
//   - 'ok' est throttlé : re-sonder un backend sain à chaque retour de focus
//     n'apprend presque rien et coûte une requête.
//
// `lastProbe` à 0 (jamais sondé) passe toujours, explicitement plutôt que par
// l'arithmétique de `now - 0` (cf. shouldRecheckMcpServer, même motif).
// Pure, testable en QuickJS.
function shouldProbeBackend(health, lastProbe, now, minIntervalMs) {
  if (health === 'unconfigured') return false;
  if (health === 'down') return true;
  if (!lastProbe) return true;
  return (now - lastProbe) >= minIntervalMs;
}

// Expression du chat : prédicat unique des trois surfaces de logo (boot,
// sidebar, topbar). Rend `'ok'`, `'worried'` (froncement : un service ne répond
// pas) ou `'storage'` (sourcils horizontaux : le stockage est plein, lot AG).
// Il COMPOSE les versants sans en rouvrir un : `backendHealth` vient de
// `resolveBackendHealth`, `mcpSeverity` de `resolveAuthorizationPending().severity`,
// `storageFull` de `isStorageFull()`.
//
// Décisions portées ici, et pas ailleurs :
//   - Le stockage PRIME sur le froncement quand les deux coexistent : une perte
//     de données est irréversible, un service revient.
//   - `unconfigured` ne rend PAS le chat soucieux. Le soucieux dit « quelque
//     chose est cassé » ; une install neuve n'est pas cassée, elle est vide.
//     Accueillir le premier lancement par une grimace ferait lire un état
//     normal comme une panne — et le composer dit déjà quoi faire.
//   - Côté MCP, seul 'error' (au moins un serveur injoignable) compte. Une
//     attente d'autorisation ('pending') est une action à faire, pas une
//     panne : sa pastille jaune la porte déjà, et le chat doublerait un signal
//     qui n'a pas la même urgence.
// Pure, testable en QuickJS.
function resolveLogoExpression(backendHealth, mcpSeverity, storageFull) {
  if (storageFull === true) return 'storage';
  if (backendHealth === 'down' || mcpSeverity === 'error') return 'worried';
  return 'ok';
}

// Nature d'un échec d'écriture (IndexedDB ou localStorage), lue sur `err.name`
// et JAMAIS sur le message, localisé selon le navigateur. Seul `'quota'` pose
// un état (le stockage est plein, commun à tous les onglets de l'origine) ; les
// autres ne sont pas le même fait :
//   - `'closed'` (`InvalidStateError`) : connexion fermée après `versionchange`,
//     locale à l'onglet et déjà dite par le bandeau « version plus récente » ;
//   - `'clone'` (`DataCloneError`) : un enregistrement non sérialisable, bug de
//     programmation qui ne concerne que lui ;
//   - `'other'` : tout le reste (`UnknownError` d'I/O, base corrompue…).
// `NS_ERROR_DOM_QUOTA_REACHED` est le NOM que donnaient les Firefox anciens au
// dépassement du quota localStorage : même fait, même classe.
// `err` nul est toléré : `tx.error` l'est sur un abort sans cause.
// Pure, testable en QuickJS.
function classifyStorageError(err) {
  const name = err && typeof err.name === 'string' ? err.name : '';
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') return 'quota';
  if (name === 'InvalidStateError') return 'closed';
  if (name === 'DataCloneError') return 'clone';
  return 'other';
}

// État de la pastille MCP de topbar : prédicat d'APPARITION, sévérité et
// libellé au même endroit, purs et testés — même séparation que
// `resolveAgentCount` : la synchro DOM ne fait qu'appliquer, elle ne décide de
// rien.
//
// `statuses` est la table `_remoteStatus` telle quelle. On compte des SERVEURS,
// pas des upstreams : la pastille dit combien de cartes ouvrir, et le détail par
// upstream vit dans la carte. Un serveur à trois upstreams en attente compte
// pour un.
//
// **Une seule pastille, l'erreur prioritaire.** Un serveur injoignable et un
// autre en attente d'autorisation peuvent coexister ; plutôt que deux pilules
// voisines, la pastille prend la sévérité la plus haute et n'affiche que
// celle-là. L'attente d'autorisation redevient visible dès que l'erreur est
// traitée — rien n'est mémorisé ici, tout est recalculé depuis `statuses` à
// chaque rendu, donc il n'y a aucun état à réconcilier. Décision assumée : la
// jaune est masquée tant qu'un serveur est KO, et l'utilisateur mené au drawer
// par la rouge y voit de toute façon la cause de la jaune sur la carte voisine.
//
// Trois causes, dans cet ordre de priorité : 'error' (serveur injoignable),
// 'secret' (mot de passe volatil à saisir, lot AU), 'pending' (upstream à
// autoriser). Le mot de passe passe avant l'autorisation : c'est le geste le
// plus court, et ses appels sont refusés tant qu'il manque. `secretWaiting`
// (facultatif) = `{ <carte>: <nombre de clefs en attente> }`, calculé par
// mcp-secrets.js ; le libellé compte alors des MOTS DE PASSE (l'unité du
// geste), et `servers` les cartes qui les attendent. Un serveur en erreur n'y
// compte pas : l'erreur le classe déjà.
//
// `severity` ('error' | 'secret' | 'pending') porte la classe CSS ; `servers`
// ne liste que les serveurs du niveau retenu (c'est ce que le compte désigne,
// et ce que `recheckMcpServers` doit reconnecter).
//
// `restartAwaited` (facultatif) : noms des serveurs dont l'onglet attend le
// retour après un redémarrage qu'il a demandé (`proxyRestartAwaitedNames`,
// mcp-update.js). Leur erreur est attendue — la boucle d'attente les
// reconnecte en échouant jusqu'au retour — et le workflow la dit déjà : elle
// n'allume pas la pastille, comme elle ne fait pas de front de santé. Un
// retour manqué la rallume, l'attente finie.
// Pure, testable en QuickJS.
function resolveAuthorizationPending(statuses, secretWaiting, restartAwaited) {
  const errored = [];
  const pendingAuth = [];
  const pendingSecret = [];
  let secretCount = 0;
  const waiting = secretWaiting && typeof secretWaiting === 'object' ? secretWaiting : {};
  const awaited = Array.isArray(restartAwaited) ? restartAwaited : [];
  if (statuses && typeof statuses === 'object') {
    for (const name of Object.keys(statuses)) {
      const st = statuses[name];
      if (!st) continue;
      // L'erreur d'abord : un serveur en erreur n'expose aucun outil, et sa
      // table de statut a été réécrite en entier (donc sans upstreams) — mais
      // on ne dépend pas de ça pour trancher, l'ordre du test suffit.
      if (st.state === 'error') { if (awaited.indexOf(name) < 0) errored.push(name); continue; }
      const n = Object.prototype.hasOwnProperty.call(waiting, name) && waiting[name] > 0 ? Math.floor(waiting[name]) : 0;
      if (n) { pendingSecret.push(name); secretCount += n; }
      const up = Array.isArray(st.unauthorizedUpstreams) ? st.unauthorizedUpstreams : [];
      if (up.length) pendingAuth.push(name);
    }
  }
  errored.sort();
  pendingAuth.sort();
  pendingSecret.sort();
  if (errored.length) {
    const n = errored.length;
    return {
      visible: true,
      severity: 'error',
      count: n,
      servers: errored,
      label: n + ' serveur' + (n > 1 ? 's' : '') + ' injoignable' + (n > 1 ? 's' : ''),
    };
  }
  if (pendingSecret.length) {
    return {
      visible: true,
      severity: 'secret',
      count: secretCount,
      servers: pendingSecret,
      label: secretCount + (secretCount > 1 ? ' mots' : ' mot') + ' de passe requis',
    };
  }
  if (pendingAuth.length) {
    const n = pendingAuth.length;
    return {
      visible: true,
      severity: 'pending',
      count: n,
      servers: pendingAuth,
      label: n + ' serveur' + (n > 1 ? 's' : '') + ' à autoriser',
    };
  }
  return { visible: false, severity: '', count: 0, servers: [], label: '' };
}

// Pill de statut d'une carte de serveur MCP : état visuel et libellé.
//
// Pur et testé, là où ce libellé était composé inline dans `renderMcpCard` : le
// quatrième état introduit ici (« connecté, mais des upstreams attendent ») est
// précisément celui qu'on se trompe à rendre, parce qu'il n'est ni un succès ni
// une panne. Un serveur dont un upstream n'est pas autorisé est CONNECTÉ : ses
// outils sont bien listés (le proxy les expose délibérément plutôt que de les
// masquer), et seuls certains refuseront. Le dire « injoignable » serait faux ;
// le dire « connecté » tout court cache le seul fait actionnable.
//
// Rend `null` quand il n'y a rien à afficher (carte neuve, serveur désactivé) —
// l'appelant n'a alors pas de pill à peindre.
//
// `tip`, présent sur un serveur connecté seulement : la révision de protocole
// parlée (lot AM). Diagnostic, d'où l'infobulle plutôt que le
// libellé : savoir qu'un serveur est resté sur le handshake explique qu'il
// n'offre pas ce que seule la révision 2026-07-28 porte.
//
// `secretWaiting` (facultatif) : nombre de mots de passe volatils que le
// serveur attend (mcp-secrets.js) ; annoncé avant les services à autoriser,
// dans le même ton (une action à faire, pas une panne).
// Pure, testable en QuickJS.
function mcpStatusPill(status, secretWaiting) {
  if (!status) return null;
  if (status.state === 'connecting') return { tone: 'connecting', text: '● connexion…' };
  if (status.state !== 'ok') {
    return {
      tone: 'err',
      text: '● injoignable' + (status.error ? ' : ' + status.error : ''),
    };
  }
  const count = status.count || 0;
  let text = '● Connecté — ' + count + ' outil' + (count > 1 ? 's' : '');
  const tip = status.protocolVersion ? 'Protocole MCP ' + status.protocolVersion : '';
  const pending = Array.isArray(status.unauthorizedUpstreams) ? status.unauthorizedUpstreams : [];
  const secrets = secretWaiting > 0 ? Math.floor(secretWaiting) : 0;
  if (secrets) text += ', ' + secrets + (secrets > 1 ? ' mots' : ' mot') + ' de passe requis';
  if (!pending.length && !secrets) return tip ? { tone: 'ok', text: text, tip: tip } : { tone: 'ok', text: text };
  if (!pending.length) return tip ? { tone: 'pending', text: text, tip: tip } : { tone: 'pending', text: text };
  // « service » et non « serveur » : ce compte-ci porte sur les UPSTREAMS d'une
  // carte, quand celui de la pastille de topbar porte sur les SERVEURS
  // configurés. Le même mot aux deux endroits désignerait deux niveaux
  // différents à quelques pixels l'un de l'autre. « service » est le mot que
  // `help.md` emploie déjà pour ce qu'un serveur compagnon donne accès à — pas
  // un terme inventé pour l'occasion.
  const out = {
    tone: 'pending',
    text: text + ', ' + pending.length + ' service' + (pending.length > 1 ? 's' : '') + ' à autoriser',
  };
  if (tip) out.tip = tip;
  return out;
}

// ── Consignes de portée serveur publiées par un serveur MCP ─────────────────
//
// Le champ `instructions` de l'InitializeResult est le SEUL emplacement du
// protocole pour une consigne qui vaut pour un serveur ENTIER (« lis telle
// documentation avant d'utiliser ces outils »). Sans lui, une telle consigne
// n'a d'autre issue que d'être recopiée à l'identique dans chaque description
// d'outil : N copies d'un texte qui ne discrimine aucun outil, et qui n'aide le
// modèle ni à choisir ni à appeler. Champ standard MCP, optionnel : absent ou
// null est le cas MAJORITAIRE et parfaitement normal — jamais un warning.
//
// Un proxy d'agrégation publie un texte STRUCTURÉ : un préambule, puis une
// section `## <serveur>` par upstream, titrée du préfixe d'outil. Un serveur
// unitaire publie son texte comme il l'entend — y compris en Markdown titré
// `## ` : la présence d'une entête ne dit donc RIEN de la nature du serveur
// (cf. `mcpInstructionSectionsForServer` pour ce qui en décide).
//
// LE PRÉAMBULE DU PROXY EST FAUX D'UN CRAN UNE FOIS PASSÉ PAR MIAOU, et c'est
// la raison d'être de ce parsing. Le proxy écrit « les outils sont préfixés
// `<serveur>__<outil>` » — littéralement vrai pour un client qui lui parle en
// direct, faux pour MIAOU qui re-préfixe du slug de la carte et expose
// `<slug>__<serveur>__<outil>`. MIAOU est le SEUL à connaître ce slug (choisi
// par l'utilisateur, renommable) : c'est précisément pourquoi le proxy ne le
// porte pas en configuration, et pourquoi c'est ici qu'on réécrit. On ignore
// donc le préambule reçu — il ne porte que cette convention de nommage — et on
// ne garde que les sections, verbatim.
const MCP_INSTRUCTIONS_SECTION_RE = /^##[ \t]+(.+?)[ \t]*$/;

// Découpe un texte d'instructions en sections `## <nom>`.
//
// Rend `{ preamble, sections: [{ name, body }] }`. Un texte SANS aucune entête
// `## ` rend `sections: []` et tout le texte en préambule. Découpage purement
// syntaxique : il ne décide pas si le serveur agrège — l'appelant le fait.
//
// Les corps de section passent VERBATIM (seuls les blancs de bord sont
// rognés) : c'est du texte d'auteur, adressé au modèle, dont MIAOU n'a aucune
// raison de réécrire le contenu. Il n'en réécrit que le CADRE.
// Pure, testable en QuickJS.
function splitMcpInstructionSections(text) {
  const raw = typeof text === 'string' ? text : '';
  const lines = raw.split('\n');
  const preambleLines = [];
  const sections = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(MCP_INSTRUCTIONS_SECTION_RE);
    if (m) {
      cur = { name: m[1].trim(), bodyLines: [] };
      sections.push(cur);
    } else if (cur) {
      cur.bodyLines.push(line);
    } else {
      preambleLines.push(line);
    }
  }
  return {
    preamble: preambleLines.join('\n').trim(),
    sections: sections
      .map(s => ({ name: s.name, body: s.bodyLines.join('\n').trim() }))
      .filter(s => s.name && s.body),
  };
}

// Projette les instructions d'UN serveur configuré en sections rattachées au
// préfixe d'outil RÉEL, tel que le modèle le voit.
//
// LE RATTACHEMENT COMPTE AUTANT QUE L'INJECTION : plusieurs serveurs peuvent
// publier des consignes, et un bloc dont on ne sait plus à quels outils il
// s'applique est pire qu'absent — le modèle appliquerait à tous les outils une
// règle qui n'en couvre qu'une partie. Le titre rendu ici est donc le préfixe
// que porte réellement le nom d'outil exposé :
//   - serveur agrégateur → `<slug>__<serveur>` (les outils sont
//     `<slug>__<serveur>__<outil>`) ;
//   - serveur unitaire → `<slug>` (les outils sont `<slug>__<outil>`).
// C'est un PRÉFIXE, jamais un nom d'outil complet : la consigne porte sur tout
// ce qui commence par là.
//
// Le CORPS d'une section d'agrégateur reçoit une seule retouche : les noms
// d'outils `<serveur>__…` cités entre accents graves gagnent le préfixe de
// carte (`rewriteMcpUpstreamToolPrefixes`, mcp-skills.js). Sans elle, le modèle
// lit à chaque tour « avant tout appel d'un outil `bench__…` » sous un titre qui
// lui dit `<carte>__bench` — et c'est précisément le bloc des skills du proxy
// qui porte ces noms. Le reste du texte passe verbatim.
//
// CE QUI FAIT UN AGRÉGATEUR, CE SONT SES OUTILS, PAS SON TEXTE. Une entête
// `## ` n'est pas un signal : un serveur unitaire qui structure ses consignes
// en Markdown en porte aussi, et les traiter en sections d'agrégateur jetait
// tout son préambule — à l'écran comme pour le modèle — et rattachait le reste
// à un préfixe `<slug>__<titre>` qui ne couvre aucun outil. Le texte n'est donc
// découpé que si au moins une section a pour préfixe un namespace RÉEL des
// outils exposés par la carte (`toolNames`, noms complets `<slug>__…`), calculé
// par `groupByNamespace` — le prédicat même du drawer, où la consigne doit
// tomber. Sinon c'est une consigne unitaire : le texte ENTIER, verbatim, sous
// le slug. Sans outils connus (`toolNames` absent ou vide), rien ne prouve
// l'agrégation : unitaire.
// Pure, testable en QuickJS.
function mcpInstructionSectionsForServer(slug, instructions, toolNames) {
  const name = typeof slug === 'string' ? slug.trim() : '';
  const text = typeof instructions === 'string' ? instructions.trim() : '';
  if (!name || !text) return [];
  const split = splitMcpInstructionSections(text);
  const namespaces = {};
  const defs = (Array.isArray(toolNames) ? toolNames : [])
    .filter(n => typeof n === 'string')
    .map(n => ({ name: n }));
  for (const g of groupByNamespace(defs)) namespaces[g.namespace] = true;
  const aggregated = split.sections.some(s =>
    Object.prototype.hasOwnProperty.call(namespaces, name + '__' + s.name));
  if (aggregated) {
    return split.sections.map(s => ({
      prefix: name + '__' + s.name,
      body: rewriteMcpUpstreamToolPrefixes(s.body, name, s.name),
    }));
  }
  // Serveur unitaire : le texte entier est la consigne, le préfixe est le slug.
  return [{ prefix: name, body: text }];
}

// Bloc `<miaou_mcp_instructions>` injecté dans le MESSAGE SYSTÈME
// (`out.mcpInstructions`, main.js), avec les autres blocs qui ne changent qu'à
// un geste explicite.
//
// Ces consignes ne bougent qu'au branchement ou au débranchement d'un serveur,
// à une reconnexion, au renommage d'une carte : jamais d'un tour à l'autre.
// Laissées dans le préfixe éphémère, elles glissaient derrière chaque nouveau
// message et n'étaient jamais servies par le cache ; dans le système, elles
// coûtent une invalidation ponctuelle au geste, que le piège 16 accepte (il vise
// les invalidations RÉCURRENTES).
//
// `servers` : `[{ slug, instructions, toolNames }]`, dans l'ordre de
// configuration (cf. `mcpInstructionSources`, mcp.js).
// Rend '' quand aucun serveur ne publie rien — le cas majoritaire, et pas un
// token dépensé pour une liste vide.
//
// `disabled` (facultatif, liste de clés DÉSACTIVÉES du sélecteur de serveurs,
// mcp-select.js) : quand elle est fournie, tout serveur dont le slug y figure et
// toute section dont le préfixe est INACTIF au sens de `mcpNodeActive` en sont
// omis. Couper une carte cachait sinon au modèle des consignes dont il n'a plus
// les outils ; à l'inverse, injecter l'usage d'un outil absent est pire que le
// silence. Absente ou non tableau, la sortie est strictement celle d'avant.
//
// PIÈGE : ne JAMAIS filtrer `toolNames` avant l'appel ci-dessous. C'est la
// présence d'outils `<carte>__<enfant>__…` qui fait reconnaître un agrégateur à
// `mcpInstructionSectionsForServer` ; retirer les outils d'un enfant coupé la
// fait basculer en mode « serveur unitaire » et rend le texte ENTIER, section
// coupée comprise. On calcule donc TOUTES les sections, puis on les filtre.
// Pure, testable en QuickJS.
function buildMcpInstructionsBlock(servers, disabled) {
  const list = Array.isArray(servers) ? servers : [];
  const off = Array.isArray(disabled) ? disabled : null;
  const blocks = [];
  for (const s of list) {
    if (!s) continue;
    if (off && !mcpNodeActive(s.slug, off)) continue;
    for (const sec of mcpInstructionSectionsForServer(s.slug, s.instructions, s.toolNames)) {
      if (off && !mcpNodeActive(sec.prefix, off)) continue;
      blocks.push('## ' + sec.prefix + '\n\n' + sec.body);
    }
  }
  if (!blocks.length) return '';
  return '<miaou_mcp_instructions>\n' +
    'Consignes publiées par les serveurs d\'outils MCP branchés, qui portent sur ' +
    'l\'usage de leurs outils. Chaque titre ci-dessous est le PRÉFIXE des noms ' +
    'd\'outils que sa consigne couvre : elle s\'applique à tout outil dont le nom ' +
    'commence par ce préfixe, et à aucun autre. Applique-les quand tu utilises ces ' +
    'outils-là ; ne les mentionne pas spontanément.\n\n' +
    blocks.join('\n\n') + '\n</miaou_mcp_instructions>\n\n';
}

// Index « préfixe d'outil → consigne » des serveurs MCP branchés, pour
// l'AFFICHAGE (drawer des outils). Même source et même découpage que le bloc
// injecté au modèle juste au-dessus : les deux passent par
// `mcpInstructionSectionsForServer`, jamais par un re-split local. C'est ce qui
// garantit que la consigne lue à l'écran est mot pour mot celle que le modèle
// reçoit — deux découpages parallèles divergeraient en silence, et l'écran
// deviendrait un témoin trompeur de ce qui est réellement injecté.
//
// La clef est le PRÉFIXE (`<slug>` ou `<slug>__<serveur>`), c'est-à-dire
// exactement le `namespace` que `groupByNamespace` (tools.js) rend au drawer :
// l'appelant fait un lookup direct, sans reconstruire le nom.
//
// `servers` : `[{ slug, instructions, toolNames }]` (cf. `mcpInstructionSources`, mcp.js).
// Rend un objet nu, vide quand personne ne publie rien.
// Pure, testable en QuickJS.
function mcpInstructionsByPrefix(servers) {
  const list = Array.isArray(servers) ? servers : [];
  const out = {};
  for (const s of list) {
    if (!s) continue;
    for (const sec of mcpInstructionSectionsForServer(s.slug, s.instructions, s.toolNames)) {
      // Premier gagnant : deux cartes ne peuvent pas porter le même slug (le
      // préfixe est unique par construction), donc la collision n'existe pas —
      // mais si elle survenait, écraser silencieusement serait pire qu'ignorer.
      if (!Object.prototype.hasOwnProperty.call(out, sec.prefix)) out[sec.prefix] = sec.body;
    }
  }
  return out;
}

// Prédicat UNIQUE « cet ack porte-t-il un refus faute de mot de passe
// volatil ? » (lot AU). Cible `{ server, upstream }` ou `null`, comme
// `ackAuthorizationTarget` : l'appelant ouvre la carte du serveur. Pas d'URL
// ici, rien qui vienne du réseau : la cible est le nom de la carte, figé à
// l'appel. `cardExists` (résolu par l'appelant, impur) : une carte supprimée
// ou renommée depuis ne mène nulle part, pas de lien.
// Pure, testable en QuickJS.
function ackSecretTarget(m, cardExists) {
  if (!m || m.errorCode !== SECRET_REQUIRED_ERROR_CODE) return null;
  if (typeof m.mcpServer !== 'string' || !m.mcpServer || !cardExists) return null;
  return { server: m.mcpServer, upstream: typeof m.upstream === 'string' && m.upstream ? m.upstream : null };
}

// Prédicat UNIQUE « cet ack porte-t-il un refus d'autorisation présentable ? »
// (campagne AB). Même patron que `ackDownloadTarget` juste au-dessus : renvoie
// une CIBLE typée ou `null`, jamais un booléen — l'appelant a besoin de l'URL
// ET de l'origine à afficher, et un booléen l'aurait forcé à re-dériver les deux.
//
// Les DEUX champs sont requis pour rendre un lien. Le code seul dit qu'il faut
// autoriser mais pas où aller (le proxy n'émet jamais le code sans URL, mais un
// serveur tiers ou un ack persisté le peut) ; l'URL seule ne distingue pas un refus
// d'autorisation d'une erreur ordinaire. `upstream` NOMME l'upstream qui a
// refusé — et depuis le lot AB-5, MIAOU le modélise pour de bon (cf. le bloc
// « Upstreams en attente d'autorisation » plus haut) ; ce commentaire a
// longtemps affirmé le contraire, ne pas le restaurer.
//
// DEUX FORMES de `authorizationUrl` coexistent, et il faut les deux :
//   - un CHEMIN relatif (`/authorize/jira`), ce que publie le proxy depuis le
//     lot AB-4 — composé ici avec l'origine du serveur MCP d'où vient l'ack ;
//   - une URL ABSOLUE, ce que publiaient les versions antérieures. Les acks
//     déjà persistés en portent, et un serveur tiers non-proxy pourrait en
//     renvoyer : le verdict est rendu à l'AFFICHAGE, donc un ack relu doit
//     rester lisible.
// La forme absolue passe par `authorizationUrlOrigin` (elle vient telle quelle
// du réseau : modèle de menace d'AB-3). La forme relative passe par
// `composeAuthorizationUrl`, dont l'origine vient de la config utilisateur.
//
// `mcpServerUrl` est l'URL configurée du serveur d'où vient l'ack, résolue par
// l'appelant depuis `m.mcpServer`. Absente (ack d'avant AB-5, serveur supprimé
// depuis, config renommée), un chemin relatif n'est PAS composable : pas de
// lien, l'ack reste rouge avec son message. Une affordance ne se devine pas.
//
// Un code présent sans cible recevable renvoie `null` : pas de lien. C'est voulu
// et c'est le cas de refus des gardes — l'ack reste rouge et son message
// d'erreur, lui, s'affiche toujours.
// Pure, testable en QuickJS.
function ackAuthorizationTarget(m, mcpServerUrl) {
  if (!m) return null;
  if (m.errorCode !== AUTHORIZATION_REQUIRED_ERROR_CODE) return null;
  const raw = typeof m.authorizationUrl === 'string' ? m.authorizationUrl.trim() : '';
  if (!raw) return null;
  if (raw.charAt(0) === '/') {
    const url = composeAuthorizationUrl(mcpServerUrl, raw);
    if (!url) return null;
    return { url: url, origin: authorizationUrlOrigin(url), upstream: m.upstream || null };
  }
  const origin = authorizationUrlOrigin(raw);
  if (!origin) return null;
  return { url: raw, origin: origin, upstream: m.upstream || null };
}

// Lien vers la page qu'un appel d'outil a visée, ou `null`. La FORME et jamais
// une liste de noms d'outils, même critère que la provenance de
// `webSourceRegistry` : tout appel dont l'argument `url` est une URL http(s).
// `args` vient du modèle : on refuse tout caractère de contrôle ou espace (qui
// masquerait à l'oeil ce que le navigateur ouvre) et toute autorité vide. Le
// libellé est le domaine de `webRefDomain` — l'hôte RÉEL, userinfo retiré,
// donc un `https://banque.fr@ailleurs.test` s'affiche `ailleurs.test` — le même
// que portent les pastilles de source. Rendu à l'affichage, donc valable aussi
// pour les acks relus du stockage. Un ack en erreur garde son lien : la page
// n'a pas été lue, mais c'est bien celle-là qui a été demandée.
// FAVICON — celle de l'ack (`webMeta`, posée par fetch_url), sinon celle que le
// registre des sources (`webSourceRegistry`, facultatif) connaît pour la MÊME
// page : un fetch_read qui poursuit la lecture ne publie pas de `webMeta`, mais
// l'appel qui a ouvert la page l'a fait. Par page et non par domaine : une
// icône n'est jamais devinée depuis une page voisine. Revalidée par
// `isSafeIconSrc` dans les deux cas ; absente, `favicon` vaut ''. PUR.
function ackPageLink(m, registry) {
  const args = m && m.args && typeof m.args === 'object' ? m.args : null;
  const url = args && typeof args.url === 'string' ? args.url.trim() : '';
  if (!/^https?:\/\/[^\/?#]/i.test(url)) return null;
  for (let i = 0; i < url.length; i++) {
    if (url.charCodeAt(i) <= 0x20) return null;
  }
  const domain = webRefDomain(url);
  if (!domain) return null;
  let favicon = m.webMeta && isSafeIconSrc(m.webMeta.favicon) ? m.webMeta.favicon : '';
  if (!favicon && registry instanceof Map) {
    const e = registry.get(normalizeWebUrl(url));
    if (e && isSafeIconSrc(e.favicon)) favicon = e.favicon;
  }
  return { url: url, domain: domain, favicon: favicon };
}

// Les DEUX motifs de marqueur de ressource, en un seul endroit —
// `ackInspectResourceTargets` (qui en dérive les cibles) et
// `splitResultResourceMarkers` (qui les détache du corps) les lisent tous les
// deux. Les réécrire à chaque point d'usage les ferait dériver l'un de l'autre
// en silence, sans aucun symptôme visible tant qu'un seul chemin est regardé.
//   - `[resource_ref:res_…]` : marqueur à EXPANSION (`_makeResourceRef`),
//     résolu au tour suivant par assembleToolResultForModel.
//   - `[resource id=… mime=… name="…" size=…]` : descripteur STATIQUE
//     (`formatResourceDescriptor`/`formatInlineHandleForModel`), jamais expansé.
// Le corps du descripteur est pris large (tout sauf `]`) plutôt qu'attribut par
// attribut : `size=251.2 KB` n'est pas entre guillemets et porte un espace
// (modelSize), donc une alternance stricte s'arrêterait avant le `]`.
// Motifs SOURCES (chaînes), jamais des RegExp `g` partagées : un RegExp global
// porte un `lastIndex` mutable, et le réutiliser entre deux boucles ferait
// sauter des occurrences. Chacun capture ce que ses lecteurs doivent extraire
// (l'id, et pour le descripteur son corps d'attributs) ; qui n'en a pas besoin
// ignore simplement les groupes.
const RESOURCE_REF_PATTERN = '\\[resource_ref:([^\\]]+)\\]';
const RESOURCE_DESC_PATTERN = '\\[resource id=([A-Za-z0-9_]+)([^\\]]*)\\]';

// Ressources désignées par un ack POUR L'INSPECTEUR (lot Z-2). Étend
// `ackDownloadTarget` sans le modifier : celui-ci est partagé avec le bouton de
// téléchargement du fil, où l'élargir ferait DOUBLON — un appel MCP qui produit
// une ressource pousse déjà, une ligne plus bas dans le même groupe, un ack
// `resource_stored` porteur de son propre bouton (constaté en capture). Deux
// prédicats donc, mais pas deux formules : celui-ci APPELLE l'autre pour le cas
// qu'il couvre déjà, et n'y ajoute que ce que l'autre ignore.
//
// Ce qu'il ajoute : les DEUX marqueurs de ressource que le RÉSULTAT peut
// porter. Un ack `mcp_call` n'a ni kind `resource_*` ni champ `id` — la
// ressource n'y est désignée que par un marqueur laissé dans le texte aplati
// par `internResourcesFromResult` (resources.js), et il y en a deux formes
// selon la branche de stockage : `[resource_ref:res_…]` (`_makeResourceRef`,
// binaires présentés) et le descripteur statique `[resource id=… mime=…]`
// (`formatResourceDescriptor`/`formatInlineHandleForModel`, blob à mime
// textuel — là où un ref ré-inlinerait tout au tour suivant, lot M). Les lire
// toutes les deux, sans quoi l'inspecteur d'un appel ayant produit une image ou
// un JSON n'affiche que le marqueur, jamais le contenu.
//
// TOUTES les références, dans l'ordre du texte, dédoublonnées : un appel peut
// en produire plusieurs, et n'en montrer qu'une masquerait les suivantes en
// silence — la troncature muette est exactement ce que cet inspecteur existe
// pour supprimer. Le `name`/`mime` sont laissés vides : contrairement aux acks
// `resource_*`, un `mcp_call` n'en porte pas de copie, et le record résolu les
// donnera (il prime de toute façon, cf. `_inspectResourcePanel`).
//
// Motifs lus depuis `RESOURCE_REF_PATTERN`/`RESOURCE_DESC_PATTERN` ci-dessus,
// jamais réécrits ici. Pure, testable en QuickJS.
function ackInspectResourceTargets(m) {
  if (!m) return [];
  const direct = ackDownloadTarget(m);
  if (direct) return [direct];
  if (m.result == null) return [];
  const out = [];
  const seen = {};
  const text = String(m.result);
  const push = (id, name, mime) => {
    if (!id || seen[id]) return;
    seen[id] = true;
    out.push({ by: 'resource', id: id, name: name || '', mime: mime || '' });
  };
  const reRef = new RegExp(RESOURCE_REF_PATTERN, 'g');
  let match;
  while ((match = reRef.exec(text)) !== null) push(match[1], '', '');
  // Deuxième forme : le descripteur statique, seul marqueur d'une ressource
  // arrivée en blob à mime textuel (`store_inline_from_bytes`) — la branche qui
  // ne peut PAS poser de ref sans ré-inliner tout le contenu au tour suivant
  // (lot M). Sans cette lecture, l'inspecteur d'un tel appel n'affichait que le
  // descripteur brut, sans téléchargement ni aperçu, alors que la ressource est
  // bien en IDB. `mime`/`name` sont pris au passage quand ils y sont (le
  // descripteur court n'a que l'id et le mime) ; le record les écrase de toute
  // façon dès qu'il est résolu.
  const reDesc = new RegExp(RESOURCE_DESC_PATTERN, 'g');
  while ((match = reDesc.exec(text)) !== null) {
    const attrs = match[2] || '';
    const mimeM = /\bmime=(?:"([^"]*)"|([^\s\]]+))/.exec(attrs);
    const nameM = /\bname=(?:"([^"]*)"|([^\s\]]+))/.exec(attrs);
    push(match[1],
      nameM ? (nameM[1] != null ? nameM[1] : nameM[2]) : '',
      mimeM ? (mimeM[1] != null ? mimeM[1] : mimeM[2]) : '');
  }
  return out;
}

// Sépare un résultat d'outil en `{ body, markers }` : ce que l'outil a
// vraiment répondu d'un côté, les marqueurs de ressource de l'autre.
//
// Pourquoi séparer plutôt que décider en bloc : un marqueur n'est pas un
// contenu, c'est un identifiant qui DÉSIGNE le contenu peint juste en dessous
// par le volet Ressource. Lui donner un <pre> à en-tête de langue et boutons
// copier/télécharger lui donne le poids visuel de ce qu'il ne fait que
// nommer. Mais il arrive dans le MÊME champ qu'une prose authentique — un
// serveur MCP qui écrit « Météo transférée au client comme ressource … » avant
// son descripteur — et cette prose, elle, est bien la réponse de l'outil. Un
// prédicat booléen « n'y a-t-il QUE des marqueurs ? » forçait alors le tout
// dans un bloc de code, marqueur compris, dès qu'une seule phrase
// l'accompagnait : le format du reste était dicté par la présence du marqueur.
//
// Aucun texte n'est jeté : ce qui n'est pas marqueur reste dans `body`, ce qui
// l'est part dans `markers` (dans l'ordre, dédoublonné — la même ressource
// désignée deux fois n'est pas deux ressources). Les deux sont rendus, à leur
// registre. `body` est trimé aux extrémités seulement : retirer un marqueur en
// milieu de phrase laisserait sinon un double espace au point de coupe, d'où
// le collapse des blancs devenus contigus.
// Pure, testable en QuickJS.
function splitResultResourceMarkers(text) {
  const s = String(text == null ? '' : text);
  const markers = [];
  const seen = {};
  const re = new RegExp(RESOURCE_REF_PATTERN + '|' + RESOURCE_DESC_PATTERN, 'g');
  // Ligne par ligne : une ligne réduite à ses marqueurs disparaît (sinon elle
  // laisserait un trou dans le corps), une ligne qui en portait au milieu garde
  // sa prose. Le nettoyage ne touche QUE les lignes modifiées — un corps JSON
  // ou du code indenté qui ne contient aucun marqueur ressort byte-identique,
  // là où un collapse global des blancs lui écraserait son indentation.
  const reNote = new RegExp(INLINE_HANDLE_NOTE_PATTERN, 'g');
  const kept = [];
  s.split('\n').forEach(line => {
    if (line.indexOf('[resource') < 0) { kept.push(line); return; }
    re.lastIndex = 0;
    const stripped = line.replace(re, (found) => {
      if (!seen[found]) { seen[found] = true; markers.push(found); }
      return ' ';
    });
    // La note js__eval accompagne le descripteur sur la MÊME ligne : elle part
    // avec lui. Retirée après le marqueur et non avant, pour que son tiret
    // cadratin d'attache ne se retrouve jamais en tête de ce qui reste.
    reNote.lastIndex = 0;
    const cleaned = stripped.replace(reNote, '').replace(/[ \t]+/g, ' ').trim();
    if (cleaned) kept.push(cleaned);
  });
  return { body: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(), markers: markers };
}

// Prédicat UNIQUE « cet ack a-t-il un détail d'appel à inspecter ? » (lot Z).
// Source de vérité du bouton d'inspection des acks (`buildToolAck`, acks.js) —
// ne jamais réécrire une liste de kinds ailleurs, exactement comme
// `ackDownloadTarget` juste au-dessus.
//
// Le prédicat porte sur la PRÉSENCE DES CHAMPS, jamais sur le `kind` : ce qui
// rend un ack inspectable n'est pas la famille d'outil, c'est le fait qu'on ait
// gardé de quoi montrer l'appel. `args`, `result` et `code` sont persistés
// (ACK_COPY_FIELDS) — les deux premiers par l'enrichissement cross-turn
// (onEnrichLastAck), le troisième par le handler js__eval.
//
// `pending` est le QUATRIÈME cas, et le seul qui ne soit pas un contenu : il dit
// « cet appel est parti, sa réponse n'est pas encore là ». Un ack MCP est peint
// par onEarlyAcks AVANT le round-trip réseau, donc sans aucun des trois autres
// champs — sans ce cas, la loupe n'apparaît qu'à la réponse, c'est-à-dire
// précisément pas pendant l'attente, qui est le moment où l'on veut voir ce qui
// a été envoyé. Il est VOLATIL (hors ACK_COPY_FIELDS) : un ack relu depuis le
// stockage n'est jamais en vol, et le persister ferait rouvrir au reload un
// drawer en attente d'une réponse qui n'arrivera plus.
//
// Un ack LEGACY (antérieur à l'enrichissement, ou poussé hors d'un tool_call —
// resource_presented émis par un handler, par exemple) répond `false` et
// n'affiche aucun bouton : dégradation propre, jamais un drawer vide qui
// prétendrait avoir quelque chose à montrer. C'est ce que `pending` distingue
// d'un vide définitif — sans lui, les deux sont le même objet sans champs.
// Pure, testable en QuickJS.
function ackHasInspectableDetail(m) {
  if (!m) return false;
  return m.args != null || m.result != null || m.code != null || m.pending === true;
}

// ── Inspecteur d'appel d'outil : helpers purs (lot Z) ────────────────────────

// Cap de prévisualisation d'une ressource dans l'inspecteur. Au-delà, on REFUSE
// explicitement (message + téléchargement), on ne tronque pas : un extrait qui
// se fait passer pour le tout est exactement ce que l'inspecteur existe pour
// éviter (cf. l'export tronqué à 300 caractères, qui a motivé le lot). Un
// retour Splunk de plusieurs Mo figerait l'onglet à l'ouverture du drawer.
const INSPECT_PREVIEW_MAX_BYTES = 512 * 1024;

// Rendu d'une valeur d'argument : « inline » (une ligne, à côté de sa clé) ou
// « block » (un <pre> pleine largeur). Une string MULTILIGNE va toujours en
// bloc — c'est ce qui rend lisible une requête SPL ou un JSON collé en
// argument, illisible replié sur une ligne. Les objets/tableaux y vont aussi :
// ils seront sérialisés indentés, donc multilignes par construction.
// Renvoie une DESCRIPTION (mode + texte), pas du HTML : la mise en forme est
// un problème de ui.js, l'échappement se fait là-bas.
// Pure, testable en QuickJS.
function inspectValueShape(v) {
  if (v == null) return { mode: 'inline', text: String(v) };
  if (typeof v === 'string') {
    return { mode: v.indexOf('\n') >= 0 ? 'block' : 'inline', text: v, lang: 'text' };
  }
  if (typeof v === 'object') {
    let text;
    try { text = JSON.stringify(v, null, 2); }
    catch (e) { text = String(v); }        // cycle / getter qui jette
    if (text == null) text = String(v);    // JSON.stringify(undefined) → undefined
    return { mode: text.indexOf('\n') >= 0 ? 'block' : 'inline', text, lang: 'json' };
  }
  return { mode: 'inline', text: String(v) };
}

// ── Notes de présentation ajoutées au texte modèle ──────────────────────────
// Ces deux notes sont concaténées au résultat d'un outil AVANT de le donner au
// modèle (internResourcesFromResult, resources.js) : elles lui disent si le
// contenu a été affiché à l'utilisateur ou non. Elles vivent ICI, et pas dans
// resources.js qui les émet, parce qu'un SECOND consommateur doit les
// reconnaître : l'inspecteur les détache du résultat avant de l'afficher
// (splitToolResultNote). Deux littéraux, un par côté, dériveraient au premier
// reformulage — et le reconnaisseur cesserait de reconnaître sans rien casser
// de visible (project_duplicated_doc_content_drifts_both_ways).

const PRESENTED_NOTE = '\nLa ressource a été présentée à l\'utilisateur dans l\'interface.';

// Symétrique de PRESENTED_NOTE, pour la branche store_inline (resource texte/JSON).
// Fait STABLE, pas une heuristique : cette branche retire inconditionnellement le
// bloc de _pendingToolBlocks (aucun rendu, quel que soit le réglage) et le seul
// signal visible reste l'ack « Ressource enregistrée » — qui trace l'appel, pas le
// contenu. Sans cette note le modèle ne reçoit AUCUN marqueur (contrairement au
// '[ressource rendue dans l'interface]' de flattenToolResult, réservé aux blocs
// SANS texte) et conclut, en suivant BINARY_DOCTRINE, que l'application a déjà
// présenté le contenu — il répond alors comme si l'utilisateur l'avait sous les
// yeux. Observé en prod (serveur MCP maison renvoyant du JSON en resource).
const NOT_PRESENTED_NOTE = '\n[Ce contenu ne t\'est communiqué qu\'à toi : ' +
  'l\'utilisateur ne le voit PAS dans l\'interface. Ne suppose jamais qu\'il l\'a ' +
  'sous les yeux — s\'il en a besoin, cite ou résume toi-même ce qui est utile.]';

// Troisième note MIAOU, celle de `formatInlineHandleForModel` (resources.js) :
// « — texte adressable par js__eval (blob=res_…), non inliné dans le contexte. »
// Même nature que les deux ci-dessus — un texte que MIAOU adresse au MODÈLE,
// jamais une réponse du serveur — mais elle porte l'id, donc un motif et non un
// littéral, et elle est concaténée en QUEUE DE LIGNE derrière le descripteur
// plutôt qu'en fin de résultat : `splitToolResultNote` (suffixe strict) ne peut
// pas la voir. D'où sa lecture ici, par `splitResultResourceMarkers`, qui passe
// déjà ligne à ligne à l'endroit exact où le descripteur qu'elle suit est
// retiré — sans quoi elle restait dans le corps, avec son tiret cadratin
// orphelin, et suffisait à le faire tenir sur deux lignes donc à le renvoyer en
// bloc de code.
//
// `isInlineHandleResult` (tools.js) reconnaît la MÊME note pour une autre raison
// (idempotence de resource__from_result), mais sur un FRAGMENT volontairement
// plus court (« texte adressable par js__eval (blob= » seul) : il doit répondre
// vrai même sur une note tronquée ou reformulée en queue, là où ce motif-ci
// doit matcher exactement ce qu'il retire — retirer approximativement
// amputerait le corps. Deux portées différentes, donc deux expressions ; ce qui
// ne doit jamais diverger est la PHRASE, dont `formatInlineHandleForModel`
// (resources.js) reste l'unique émetteur. La reformuler oblige à repasser ici
// ET là-bas — le commentaire de l'émetteur le dit aussi.
const INLINE_HANDLE_NOTE_PATTERN =
  ' ?— texte adressable par js__eval \\(blob=[A-Za-z0-9_]+\\), non inliné dans le contexte\\.';

// Quatrième note MIAOU : le marqueur de citation tout prêt, en queue du
// résultat d'une page web lue (post-lot AI). La consigne de WEB_DOCTRINE est
// lue au début du contexte, loin du moment où le modèle écrit sa réponse ; un
// modèle qui la connaît (il se corrige quand on le lui signale) retombait
// quand même sur une URL nue collée à un deux-points (observé sur Mistral
// Medium 3.5). Le marqueur exact, posé à côté du contenu qu'il vient de lire,
// n'a plus qu'à être recopié.
//
// Posée APRÈS les deux notes de présentation, donc toujours DERNIÈRE : les
// séparateurs (splitToolResultNote/Raw) la détachent d'abord, puis cherchent
// l'autre note sur le reste. Elle porte une URL, donc un motif et non un
// littéral (comme INLINE_HANDLE_NOTE_PATTERN) ; l'émetteur unique est
// webCiteNoteFor, qui compose la phrase depuis WEB_CITE_NOTE_PREFIX.
//
// La note dit aussi OÙ poser le marqueur : le même modèle, format acquis,
// regroupait ensuite toutes ses sources en fin de réponse (trois fois sur
// quatre). Le motif reconnaît encore la forme courte des premiers résultats
// persistés, sans la clause de placement.
const WEB_CITE_NOTE_PREFIX = '\nPour citer cette page, à la fin de chaque paragraphe qui s\'en sert : ';
const WEB_CITE_NOTE_RE = /\nPour citer cette page(?:, à la fin de chaque paragraphe qui s'en sert)? : \[web_ref:https?:\/\/[^\s\]]+\]$/;

// Note de citation d'un résultat d'outil, ou ''. Seulement pour un appel qui
// a publié des métadonnées de page (`webMeta`, donc fetch_url de mcp_web) et
// n'a pas échoué, et jamais pour un binaire présenté (image) : ce n'est pas
// une page qu'on cite. URL : la finale après redirections (`canonical_url`),
// sinon celle de l'appel — les deux comptent comme consultées pour le
// registre. Byte-stable : ne dérive que de champs figés à l'appel. PUR.
function webCiteNoteFor(result, webMeta, args, isError) {
  if (isError || !webMeta) return '';
  const s = result == null ? '' : String(result);
  if (s.length >= PRESENTED_NOTE.length && s.slice(-PRESENTED_NOTE.length) === PRESENTED_NOTE) return '';
  const url = webMeta.canonical_url || (args && typeof args.url === 'string' ? args.url.trim() : '');
  if (!new RegExp('^' + WEB_REF_MARKER_RE.source + '$').test('[web_ref:' + url + ']')) return '';
  return WEB_CITE_NOTE_PREFIX + '[web_ref:' + url + ']';
}

// Cinquième note MIAOU, symétrique de la précédente, en queue d'un résultat
// de RECHERCHE : les extraits contiennent souvent déjà la réponse (une
// population, un prix), et un modèle modeste s'en contente, sans lire ni
// citer — observé sur gemma4:26b, qui attribuait ses chiffres par un nom de
// domaine entre parenthèses. La consigne « lis avant d'utiliser » de
// WEB_DOCTRINE est loin ; celle-ci est posée là où la tentation se présente,
// et renvoie à la note de citation que la lecture fera apparaître.
// Littéral fixe, émis par webSearchNoteFor seul.
const WEB_SEARCH_NOTE = '\nCes extraits ne sont pas des sources : ils servent à choisir quoi ' +
  'lire. Avant d\'utiliser une information, lis sa page avec fetch_url ; son résultat ' +
  'te donnera le marqueur [web_ref:…] à recopier pour la citer.';

// Note de recherche d'un résultat d'outil, ou ''. Un résultat de recherche se
// reconnaît à sa FORME (searchResultItems : tableau d'objets portant une URL
// http(s)), jamais au nom de l'outil — tout moteur est couvert. PUR.
function webSearchNoteFor(result, isError) {
  if (isError) return '';
  const hasUrl = searchResultItems(result).some(function(o) {
    const u = typeof o.url === 'string' ? o.url : (typeof o.page_url === 'string' ? o.page_url : '');
    return /^https?:\/\/\S/i.test(u);
  });
  return hasUrl ? WEB_SEARCH_NOTE : '';
}

// Détache la note web de queue (citation ou recherche, exclusives), s'il y en
// a une. `cite` est brute (saut de ligne de tête compris). Le reste n'est
// jamais vide : un résultat réduit à la note seule est laissé tel quel, comme
// pour les autres notes. PUR.
function splitWebCiteNote(s) {
  const n = WEB_SEARCH_NOTE;
  if (s.length > n.length && s.slice(-n.length) === n) {
    return { rest: s.slice(0, s.length - n.length), cite: n };
  }
  const m = WEB_CITE_NOTE_RE.exec(s);
  if (!m || m.index === 0) return { rest: s, cite: '' };
  return { rest: s.slice(0, m.index), cite: m[0] };
}

// Sépare un résultat d'outil de la note de présentation que MIAOU y a
// concaténée pour le modèle. L'ack persiste UN champ `result` servant deux
// destinataires — le modèle (qui a besoin de la note) et l'inspecteur (qui
// montre ce que l'OUTIL a répondu) : sans cette séparation la note s'affiche
// comme si le serveur l'avait renvoyée, et surtout elle empêche
// inspectResultShape de reconnaître le JSON (plus de ré-indentation ni de
// coloration — le résultat s'affiche en une longue ligne `text`).
//
// Strip à l'AFFICHAGE, pas à l'écriture : les acks déjà persistés portent la
// note fusionnée, et un champ séparé posé désormais ne les réparerait pas.
// Suffixe seulement (`endsWith`), jamais une recherche au milieu : les notes
// sont ajoutées en queue par construction, et un texte d'outil qui les
// CITERAIT ne doit pas être amputé.
// Pure, testable en QuickJS.
function splitToolResultNote(result) {
  // Note de citation d'abord : toujours dernière (webCiteNoteFor).
  const c = splitWebCiteNote(result == null ? '' : String(result));
  const s = c.rest;
  const cite = c.cite.replace(/^\n/, '');
  const notes = [NOT_PRESENTED_NOTE, PRESENTED_NOTE];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (s.length > n.length && s.slice(-n.length) === n) {
      // La note commence par le \n de séparation : le retirer aussi du texte
      // rendu, sinon le bloc de code garde une ligne vide finale. Les crochets
      // encadrants sont un marqueur destiné au MODÈLE (comme le
      // '[ressource rendue dans l'interface]' de flattenToolResult) : dans le
      // drawer c'est une phrase d'interface, on les retire.
      const note = n.replace(/^\n/, '').replace(/^\[/, '').replace(/\]$/, '');
      return {
        text: s.slice(0, s.length - n.length),
        note: cite ? note + '\n' + cite : note,
      };
    }
  }
  return { text: s, note: cite };
}

// Sortie d'outil : JSON ré-indenté s'il parse, texte brut sinon. Le `result`
// est une chaîne aplatie (flattenToolResult) dont RIEN ne garantit la forme —
// un échec de parse est le cas nominal, jamais une erreur à signaler.
// Pure, testable en QuickJS.
function inspectResultShape(result) {
  const s = result == null ? '' : String(result);
  const t = s.trim();
  // Court-circuit avant JSON.parse : un scalaire JSON valide ('42', '"x"',
  // 'null') n'a aucun intérêt à être re-sérialisé, et parser toute la chaîne
  // pour la rejeter ensuite serait du travail jeté sur un gros résultat.
  if (t.charAt(0) === '{' || t.charAt(0) === '[') {
    try {
      return { text: JSON.stringify(JSON.parse(t), null, 2), lang: 'json' };
    } catch (e) { /* pas du JSON : texte brut, cas nominal */ }
  }
  return { text: s, lang: 'text' };
}

// Langage Prism d'une ressource, déduit de son mime. Passe par `mimeExt`
// (source unique mime→extension, qui gère déjà `application/foo+json` et
// `image/webp`) plutôt que par une seconde table qui divergerait. Repli
// 'text' : une grammaire inconnue ne doit jamais faire échouer l'affichage.
// Pure, testable en QuickJS.
function inspectLangForMime(mime) {
  const ext = mimeExt(mime);
  if (ext === 'bin') return 'text';
  return INSPECT_EXT_TO_LANG[ext] || ext;
}

// Extensions dont le nom diffère de la langue Prism attendue. Les autres
// (json, css, xml, js, html, svg, md…) coïncident déjà.
const INSPECT_EXT_TO_LANG = { txt: 'text', htm: 'html' };

// Décide comment présenter la ressource désignée par un ack : vignette (image
// bitmap), source + aperçu sandboxé (SVG), bloc colorisé (autre textuel), ou
// descripteur seul (binaire opaque). UN seul endroit décide — sinon le volet
// et le cap de prévisualisation divergeraient sur ce qu'est « textuel ».
//
// Le SVG est traité AVANT la famille image : c'est un `image/*`, mais on veut
// pouvoir en lire la source autant que le voir, d'où les deux façons.
// `size` absent/inconnu ne bloque pas : on tente, la troncature n'existe pas
// (c'est tout ou rien) et un décodage raté dégrade en descripteur.
//
// `isTextual` est INJECTABLE (3e paramètre, défaut = le prédicat du projet)
// uniquement pour que les tests couvrent réellement la branche textuelle : le
// runner évalue utils.js seul, donc sans injection cette branche serait
// morte sous QuickJS et un test « vert » ne prouverait rien d'elle. Aucun
// appelant applicatif ne passe ce paramètre.
// Pure, testable en QuickJS.
function inspectResourcePresentation(mime, size, isTextual) {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  const tooBig = Number(size) > INSPECT_PREVIEW_MAX_BYTES;
  if (m === 'image/svg+xml') {
    return tooBig ? { mode: 'descriptor', reason: 'too-big' }
                  : { mode: 'markup', lang: 'svg' };
  }
  if (m.indexOf('image/') === 0) return { mode: 'thumbnail' };
  // `_isTextualMime` vit dans resources.js (chargé APRÈS utils.js) : c'est LE
  // prédicat « ce mime est-il textuel ? » du projet, celui qui décide déjà du
  // stockage inline vs binary. En écrire un second ici les ferait diverger —
  // une ressource stockée inline mais jugée binaire par l'inspecteur. La garde
  // `typeof` couvre le test runner, qui évalue utils.js SEUL : sans elle, un
  // ReferenceError au lieu d'un repli. Hors runtime navigateur on retombe donc
  // sur 'descriptor' (téléchargement offert), jamais sur une exception.
  const textual = isTextual || (typeof _isTextualMime === 'function' ? _isTextualMime : null);
  if (textual && textual(m)) {
    return tooBig ? { mode: 'descriptor', reason: 'too-big' }
                  : { mode: 'text', lang: inspectLangForMime(m) };
  }
  return { mode: 'descriptor', reason: 'binary' };
}

// Place le caret en fin de contenu d'un élément contenteditable.
function placeCaretEnd(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

// Auto-grandissement d'un <textarea> entre deux bornes. Les bornes viennent du
// CSS (--composer-min-h / --composer-max-h sur l'élément, cf. composer.css) :
// elles y sont déclarées une seule fois, au lieu des deux constantes en dur
// qui se faisaient face ici et là-bas. Repli sur les valeurs par défaut si les
// variables sont absentes (élément hors composer, ou test sans CSS chargé).
function autoGrow(el, fallbackMin = 53, fallbackMax = 227) {
  const cs = getComputedStyle(el);
  // Number.isFinite et non `||` : une borne à 0px est légitime (zone d'édition
  // de message, qui ne veut pas de plancher) et `||` la prendrait pour absente.
  const readBound = (name, fallback) => {
    const v = parseFloat(cs.getPropertyValue(name));
    return Number.isFinite(v) ? v : fallback;
  };
  const min = readBound('--composer-min-h', fallbackMin);
  const max = readBound('--composer-max-h', fallbackMax);
  el.style.height = 'auto';
  el.style.overflowY = 'hidden';
  // min-height tient le plancher visuellement, mais scrollHeight le franchit
  // vers le bas : sans ce clamp, height repasserait sous les deux lignes.
  const h = Math.min(Math.max(el.scrollHeight, min), max);
  el.style.height = h + 'px';
  el.style.overflowY = h >= max ? 'auto' : 'hidden';
}

// ── Tokenisation / scoring (recherche mémoire) ──────────────────────────────

const STOPWORDS = new Set([
  // français
  'le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'et', 'ou', 'à', 'en',
  'dans', 'pour', 'sur', 'avec', 'que', 'qui', 'quoi', 'dont', 'où', 'ce',
  'cet', 'cette', 'ces', 'je', 'tu', 'il', 'elle', 'on', 'nous', 'vous',
  'ils', 'elles', 'se', 'sa', 'son', 'ses', 'mon', 'ma', 'mes', 'ton', 'ta',
  'tes', 'au', 'aux', 'par', 'pas', 'ne', 'plus', 'est', 'sont', 'être',
  'avoir', 'fait', 'comme', 'mais', 'donc', 'car', 'si', 'leur', 'leurs',
  'tout', 'tous', 'toute', 'toutes', 'cela', 'ceci',
  // anglais courant (les modèles répondent parfois en anglais)
  'the', 'and', 'or', 'for', 'with', 'that', 'this', 'are', 'was', 'you',
  'your', 'from', 'have', 'has', 'not', 'but', 'can', 'will', 'into',
]);

function tokenize(text) {
  return (String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter(t => t.length > 2 && !STOPWORDS.has(t));
}

// Recouvrement pondéré : un keyword vaut 2, un mot du texte/titre vaut 1.
function scoreSummary(queryTokens, summary) {
  const kw  = new Set((summary.keywords || []).map(k => String(k).toLowerCase()));
  const txt = new Set(tokenize((summary.summary || '') + ' ' + (summary.title || '')));
  let score = 0;
  for (const t of queryTokens) {
    if (kw.has(t)) score += 2;
    else if (txt.has(t)) score += 1;
  }
  return score;
}

// Seuil de longueur de requête sous lequel on NE scanne PAS le contenu des
// messages : le bruit d'un substring de 1-2 caractères domine le signal (« ab »
// matcherait la moitié de l'historique). Titre et résumé, eux, restent scannés
// dès le premier caractère. Vit ici (pur) parce que le seuil gouverne à la fois
// le prédicat de rendu et la passe de scan asynchrone (U-3) : une seule valeur.
const CONTENT_SCAN_MIN_CHARS = 3;

// Le contenu d'UNE conversation contient-il `q` (déjà en minuscules) ?
// Pur et sans IDB : la passe async (`collectContentSearchHits`, storage.js) lit
// les records, ce prédicat décide. C'est lui qui porte l'invariant de ce qui est
// scanné — sorti en pur exprès plutôt que noyé dans du code IDB non testable
// (cf. `project_extract_pure_helper_over_idb_stub`).
//
// Deux exclusions, héritées du prédicat synchrone d'avant U-3 :
//   - les acks (tool-ack/memory-ack) portent des `result` potentiellement
//     énormes et hors-sujet, ainsi que le champ `reasoning` (pas du contenu
//     adressé à l'utilisateur) ;
//   - côté user, on scanne le littéral tapé (`displayText`), jamais le corps
//     baké d'une slash-skill (que `content` porte aussi).
function convContentMatches(conv, q) {
  return !!convContentMatch(conv, q);
}

// Rayon d'extrait des surfaces UI : une carte de sidebar fait 264px de large par
// défaut, une ligne de palette 600px — le rayon de l'outil (100 de chaque côté)
// y donnerait cinq lignes de texte pour un mot surligné.
const UI_EXCERPT_RADIUS = 42;

// Même parcours que `convContentMatches`, mais rend l'EXTRAIT du premier message
// matché ({text, ranges, leading, trailing}, cf. buildExcerpt) au lieu d'un
// booléen — ou `null` si rien ne matche.
//
// C'est LE prédicat : le booléen ci-dessus n'est que son `!!`, pour qu'il n'y ait
// jamais deux parcours à maintenir en parallèle (et donc jamais un extrait qui
// désigne un message que le booléen n'aurait pas retenu, ou l'inverse).
//
// Le critère de MATCH reste la requête entière en sous-chaîne, inchangé depuis
// U-3 : « trois petits chats » ne doit pas remonter toute conversation contenant
// « chats ». Les mots-clefs ne servent qu'au SURLIGNAGE à l'intérieur de
// l'extrait, où l'on veut au contraire marquer chaque mot séparément — la
// sous-chaîne entière étant elle-même une de ces occurrences, elle est couverte.
// Deux rôles distincts pour la même requête, à ne pas fusionner : les confondre
// élargirait le périmètre de la recherche sans que personne l'ait décidé.
//
// PREMIER message matché, pas le plus pertinent : la carte n'en montre qu'un, et
// « le premier » est la seule règle que l'utilisateur peut prédire en lisant le
// fil. Un scoring y mettrait un passage arbitraire du milieu de conversation.
function convContentMatch(conv, q) {
  if (!conv || !Array.isArray(conv.messages) || !q) return null;
  const terms = parseSearchTerms(q);
  if (!terms.length) return null;
  const needles = terms.map(t => t.text);
  for (const m of conv.messages) {
    if (isAckRole(m.role)) continue;
    const text = m.role === 'user' ? userTypedText(m) : m.content;   // annotations.js : commentaires compris
    if (typeof text !== 'string') continue;
    const lower = text.toLowerCase();
    // ET sur les termes : TOUS présents dans le même message, ordre libre. Un
    // terme cité compte pour un, sa suite de mots devant se retrouver telle
    // quelle — c'est là toute la différence entre « chien de race » et
    // "chien de race".
    if (!needles.every(n => lower.indexOf(n) !== -1)) continue;
    // Extrait centré sur le PREMIER terme trouvé dans le message (celui dont
    // l'occurrence arrive le plus tôt), pas sur le premier terme de la requête :
    // deux termes peuvent être loin l'un de l'autre, et cadrer sur le mauvais
    // donnerait un extrait qui ne montre pas ce qu'on a trouvé.
    const anchor = needles.slice().sort((a, b) => lower.indexOf(a) - lower.indexOf(b))[0];
    const ex = buildExcerpt(text, [anchor], { radius: UI_EXCERPT_RADIUS });
    if (!ex) continue;
    // Surlignage par TERMES, jamais par mots : un terme cité se marque d'un seul
    // tenant. Découper « chien de race » en trois mots ferait surligner le « de »
    // d'un « de chien de race », qui n'appartient pas au passage trouvé — et
    // zébrerait la marque de blancs nus.
    return Object.assign({}, ex, { ranges: findMatchRanges(ex.text, needles) });
  }
  return null;
}

// ── Command palette : scoring / filtrage / tri (fonctions pures, lot F) ─────
// La palette (Ctrl/Cmd+K) filtre une liste de commandes déclaratives
// `{id, label, keywords[]}` à la frappe. Scoring distinct de scoreSummary
// (résumés) : ici substring + word-boundary sur label + keywords (brief F —
// pas de lib fuzzy). Tout ce bloc est pur → testé QuickJS ; le registre lui-même
// (run()/enabled(), effets de bord DOM) vit dans ui.js.

// Score d'une commande pour une requête déjà tokenisée. Pour chaque token :
// - match en début de mot (word-boundary) du label → +3
// - substring interne du label → +2
// - match d'un keyword (exact ou préfixe) → +2
// - substring interne d'un keyword → +1
// Un token sans aucun match n'annule PAS le score (recouvrement, pas conjonction
// stricte) mais un score global de 0 signifie « aucun match » côté filterCommands.
// Requête vide (aucun token) → score 0 (l'appelant conserve alors l'ordre du registre).
function scoreCommand(queryTokens, cmd) {
  const label = String(cmd.label || '').toLowerCase();
  const kws = (cmd.keywords || []).map(k => String(k).toLowerCase());
  // Mots du label pour la détection de frontière (préfixe de mot).
  const labelWords = label.match(/[\p{L}\p{N}]+/gu) || [];
  let score = 0;
  for (const t of queryTokens) {
    if (labelWords.some(w => w.startsWith(t))) score += 3;
    else if (label.indexOf(t) >= 0) score += 2;
    else if (kws.some(k => k === t || k.startsWith(t))) score += 2;
    else if (kws.some(k => k.indexOf(t) >= 0)) score += 1;
  }
  return score;
}

// Filtre + trie une liste de commandes pour une requête brute. Requête vide →
// liste inchangée (ordre du registre préservé). Sinon : score chaque commande,
// garde score > 0, tri score décroissant STABLE (départage par index d'origine).
// N'évalue PAS enabled() — le filtrage de disponibilité se fait en amont
// (impur, côté ui.js) : cette fonction reste pure.
function filterCommands(commands, query) {
  const list = commands || [];
  const qTokens = tokenize(query || '');
  if (!qTokens.length) return list.slice();
  return list
    .map((cmd, i) => ({ cmd, i, score: scoreCommand(qTokens, cmd) }))
    .filter(x => x.score > 0)
    .sort((a, b) => (b.score - a.score) || (a.i - b.i))
    .map(x => x.cmd);
}

// Tri des résultats du submode « recherche de conversation » (brief F —
// décision Julien 2026-07-11 : recherche CROSS-Space, mais les conversations du
// Space actif passent EN TÊTE même si elles scorent moins). Clef à deux niveaux :
// (1) Space actif d'abord, (2) score décroissant, (3) ordre d'origine stable.
// Entrées déjà scorées `{spaceId, score, ...}` — pur, aucun accès storage.
function rankConvResults(results, activeSpaceId) {
  return (results || [])
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const aActive = a.r.spaceId === activeSpaceId ? 0 : 1;
      const bActive = b.r.spaceId === activeSpaceId ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      const ds = (b.r.score || 0) - (a.r.score || 0);
      if (ds) return ds;
      return a.i - b.i;
    })
    .map(x => x.r);
}

// ── Références de conversation dans le texte du modèle ──────────────────────
// Le modèle cite une conversation passée via [conv_ref:ID] ou [conv_ref:ID|Titre]
// (doctrine REFS_DOCTRINE, tools.js) plutôt que d'exposer l'ID brut. Extrait
// tous les marqueurs présents dans une chaîne — fonction pure, le titre est
// optionnel (résolu côté appelant si absent, via l'index des résumés).
// N'utilise pas de lookahead/lookbehind variable : split sur le SEUL séparateur
// `|`, le titre peut donc contenir `:` sans ambiguïté mais jamais `|` ni `]`.
const CONV_REF_RE = /\[conv_ref:([^\|\]]+)(?:\|([^\]]*))?\]/g;

function parseConvRefs(text) {
  const out = [];
  const re = new RegExp(CONV_REF_RE.source, 'g');
  let m;
  while ((m = re.exec(String(text))) !== null) {
    out.push({ match: m[0], id: m[1], title: m[2] || null });
  }
  return out;
}

// ── Références de fichier et de source web (lot AI) ─────────────────────────
// Même famille que conv_ref : un marqueur écrit par le modèle (REFS_DOCTRINE,
// tools.js), résolu par l'application AVANT marked, jamais un lien construit
// par le modèle.
//   [file_ref:HANDLE] / [file_ref:HANDLE|Libellé] — HANDLE est un att-N, un
//   file-<id> ou un res_<id> (la famille se lit par classifyHandleRef au clic).
//   Ni espace, ni `|`, ni `]` dans le handle.
//   [web_ref:URL] — une source par marqueur. La restriction à `https?://` est
//   AUSSI la garde contre `javascript:`, `data:` et consorts : ne pas
//   l'assouplir. Ni espace ni `]` dans l'URL.
const FILE_REF_MARKER_RE = /\[file_ref:([^\s|\]]+)(?:\|([^\]]*))?\]/g;
const WEB_REF_MARKER_RE = /\[web_ref:(https?:\/\/[^\s\]]+)\]/g;

// Texte d'un libellé de référence émis en HTML inline AVANT marked : échappé
// comme du HTML, puis les caractères que marked interpréterait dans le texte
// d'un paragraphe (emphase, code, lien, barré, cellule de tableau) passés en
// entités numériques — un nom de fichier `rapport_final_v2.txt` ou `a|b` doit
// s'afficher tel quel. Les blancs (saut de ligne compris) sont aplatis.
function refLabelHtml(s) {
  return escHtml(String(s == null ? '' : s).replace(/\s+/g, ' ').trim())
    .replace(/[\\`*_[\]~|]/g, function(c) { return '&#' + c.charCodeAt(0) + ';'; });
}

// HTML d'un lien de fichier. `record` est celui du cache au moment du rendu,
// ou null : il ne sert qu'à choisir le glyphe (image → lightbox, œil → lecture
// dans le volet, sinon téléchargement) et l'infobulle. Un fichier qui se lit
// porte un second lien, la flèche, pour le télécharger. Rien n'est vérifié ici — la résolution qui
// fait foi a lieu au clic (openFileRef, ui.js). Le glyphe est posé en CSS
// (`a.file-ref::after`, selon `data-file-kind`) : le texte du lien reste le
// seul libellé, ce que lit la règle ARIA de l'infobulle.
function fileRefHtml(handle, label, record) {
  const isImage = !!(record && typeof record.mime === 'string' && record.mime.indexOf('image/') === 0);
  const name = record && record.name ? String(record.name) : '';
  // `typeof` : utils.js peut être évalué seul (tests).
  const reads = !isImage && typeof fileOpensInReader === 'function' && fileOpensInReader(record);
  const tip = { label: isImage ? 'Ouvrir l’image' : (reads ? 'Lire' : 'Télécharger'), detail: name };
  const flat = String(label).replace(/\s+/g, ' ').trim();
  const target = escHtml(encodeURIComponent(handle)) + '"';
  const link = '<a class="file-ref" data-file-kind="' + (isImage ? 'image' : (reads ? 'read' : 'file')) + '"' +
    ' href="#miaou-file:' + target +
    tipAttrs(tip, { text: flat }) + '>' + refLabelHtml(flat) + '</a>';
  if (!reads) return link;
  return link + '<a class="file-ref file-ref-dl" data-file-kind="file" href="#miaou-file-dl:' + target +
    tipAttrs({ label: 'Télécharger', detail: name }) + '></a>';
}

// Résout les [file_ref:…] d'un texte assistant. PUR : `lookup(handle)` rend le
// record en cache (ou null), fourni par l'appelant qui connaît la
// conversation. Libellé : celui du marqueur, sinon le nom du record, sinon le
// handle. `opts.asPlainText` (export HTML standalone, où aucun clic ne résout
// rien) : le libellé nu, échappé comme le lien.
function resolveFileRefMarkers(text, lookup, opts) {
  const asPlainText = !!(opts && opts.asPlainText);
  return String(text).replace(FILE_REF_MARKER_RE, function(match, handle, title) {
    const record = typeof lookup === 'function' ? (lookup(handle) || null) : null;
    const label = (title && title.trim()) || (record && record.name) || handle;
    if (asPlainText) return refLabelHtml(label);
    return fileRefHtml(handle, label, record);
  });
}

// Forme déviante d'un marqueur : le modèle l'emballe dans un lien Markdown,
// `[test.txt](file_ref:file-8o8a)` au lieu de `[file_ref:file-8o8a|test.txt]`
// (observé sur un modèle de 9B, pour une liste de fichiers à télécharger — le
// réflexe « lien avec le nom devant »). Sans réécriture, marked en fait un lien
// vers un schéma qui n'existe pas : ni glyphe, ni infobulle, ni clic. Réécrite
// en marqueur AVANT toute résolution ou neutralisation. Tolérance sans risque
// d'ambiguïté : `file_ref:` et `conv_ref:` ne sont un schéma d'URL nulle part,
// une seule intention est possible. PUR.
const REF_LINK_FORM_RE = /\[([^\]\n]*)\]\((conv_ref|file_ref):([^)\s|\]]+)\)/g;
function normalizeRefLinkForms(text) {
  // Hors code (mapOutsideCode) : un exemple de syntaxe reste tel qu'écrit.
  const out = mapOutsideCode(text, function(seg) {
    return seg.replace(REF_LINK_FORM_RE, function(match, label, kind, ref) {
      const l = label.trim();
      return '[' + kind + ':' + ref + (l ? '|' + l : '') + ']';
    });
  });
  return reduceSourceLines(mapOutsideCode(convertSourceFootnotes(out), moveWebRefsAfterPunctuation));
}

// Troisième forme déviante, la plus tenace : les notes numérotées. Le modèle
// renvoie par `[1]` à une liste de sources écrite en fin de réponse — habitude
// d'entraînement (réponses de moteurs de recherche, textes académiques)
// qu'une consigne ne déloge pas, même sur un 26B. Chaque `[n]` du texte devient
// `[web_ref:URL]` et la liste disparaît. La provenance reste celle du registre :
// une note vers une page non lue donne une pastille en pointillé, la
// conversion ne légitime rien.
//
// Gardes, toutes nécessaires à la conversion (sinon le texte est rendu tel
// quel) : une liste de définitions EN FIN de réponse, hors bloc de code ;
// chaque définition porte une URL http(s) acceptable pour un web_ref ; chaque
// définition est citée au moins une fois dans le texte (sinon retirer la liste
// perdrait un lien). Un `[1]` d'indice de tableau ou de renvoi juridique,
// sans liste qui lui corresponde, n'est jamais touché. Formes de définition :
// `[1] [Titre](url)`, `[1]: url`, `[1] url`, `[1] Titre — url`, `1. [Titre](url)`,
// et la note Markdown `[^1]: url`, précédées ou non d'une puce. Un intitulé (« Sources : », en gras ou en titre)
// et un filet (`***`, `---`) juste au-dessus partent avec la liste. PUR.
const FOOTNOTE_DEF_RE = /^\s*(?:[-*+]\s+)?(?:\[\^?(\d{1,3})\]:?|(\d{1,3})[.)])\s+(.*\S)\s*$/;
const FOOTNOTE_HEADING_RE = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?\s*(?:sources?|références?|references?|liens?)\s*(?:\*\*|__)?\s*:?\s*(?:\*\*|__)?\s*$/i;
const FOOTNOTE_RULE_RE = /^\s*(?:\*\s*){3,}$|^\s*(?:-\s*){3,}$|^\s*(?:_\s*){3,}$/;
function footnoteDefUrl(rest) {
  const md = /\]\((https?:\/\/\S+)\)/.exec(rest);
  let url = md ? md[1] : '';
  if (!url) {
    const bare = /<?(https?:\/\/[^\s<>]+)>?/.exec(rest);
    url = bare ? bare[1].replace(/[.,;:]+$/, '') : '';
  }
  return new RegExp('^' + WEB_REF_MARKER_RE.source + '$').test('[web_ref:' + url + ']') ? url : '';
}
function convertSourceFootnotes(text) {
  const src = String(text == null ? '' : text);
  if (src.indexOf('[') < 0) return src;
  const lines = src.split('\n');
  // Lignes dans un bloc de code clôturé : jamais lues ni réécrites.
  const inCode = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const f = /^\s*(`{3,}|~{3,})/.exec(lines[i]);
    if (fence) { inCode.push(true); if (f && f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length) fence = null; continue; }
    if (f) { fence = f[1]; inCode.push(true); continue; }
    inCode.push(false);
  }
  // Liste de définitions en fin de texte, blancs tolérés entre elles.
  const defs = {};
  let count = 0;
  let start = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (inCode[i]) break;
    if (!lines[i].trim()) { if (count) start = i; continue; }
    const m = FOOTNOTE_DEF_RE.exec(lines[i]);
    if (!m) break;
    const url = footnoteDefUrl(m[3]);
    if (!url) return src;
    defs[m[1] || m[2]] = url;
    count++;
    start = i;
  }
  if (!count) return src;
  // Intitulé puis filet au-dessus de la liste, facultatifs.
  let cut = start;
  let j = cut - 1;
  while (j >= 0 && !lines[j].trim()) j--;
  if (j >= 0 && !inCode[j] && FOOTNOTE_HEADING_RE.test(lines[j])) { cut = j; j--; while (j >= 0 && !lines[j].trim()) j--; }
  if (j >= 0 && !inCode[j] && FOOTNOTE_RULE_RE.test(lines[j])) cut = j;
  // Renvois `[1]`, `[1, 2]`, `[1][2]` du texte, hors code ; jamais `[1](…)`
  // ni `[1]:` (lien Markdown, définition de référence).
  const cited = {};
  const refRe = /\[\^?(\d{1,3}(?:\s*,\s*\d{1,3})*)\](?![(:])/g;
  const body = lines.slice(0, cut).map(function(line, i) {
    if (inCode[i]) return line;
    return line.replace(refRe, function(match, list) {
      const nums = list.split(/\s*,\s*/);
      if (!nums.every(function(n) { return defs[n]; })) return match;
      nums.forEach(function(n) { cited[n] = true; });
      return nums.map(function(n) { return '[web_ref:' + defs[n] + ']'; }).join(' ');
    });
  });
  if (!Object.keys(defs).every(function(n) { return cited[n]; })) return src;
  // `[1][2]` : deux marqueurs accolés, séparés d'une espace comme `[1, 2]`.
  for (let i = 0; i < body.length; i++) {
    if (!inCode[i]) body[i] = body[i].replace(/(\[web_ref:[^\]\s]+\])(?=\[web_ref:)/g, '$1 ');
  }
  while (body.length && !body[body.length - 1].trim()) body.pop();
  return body.join('\n');
}

// Seconde forme déviante, typographique celle-là : la source posée AVANT la
// ponctuation qui clôt la phrase (`… 2026 [web_ref:…].`), ce que font la
// plupart des petits modèles malgré la doctrine (mesuré : 24 pastilles sur 27
// dans une réponse). La ponctuation qui suit immédiatement un groupe de
// marqueurs est remontée devant lui, blanc insécable ou espace compris
// (`vrai [web_ref:…] !` → `vrai ! [web_ref:…]`). La citation reste accrochée à
// la même phrase : c'est de la typographie, pas un déplacement de la source.
// Les parenthèses et guillemets fermants ne bougent pas : le marqueur peut
// légitimement être à l'intérieur. PUR ; appelé par normalizeRefLinkForms, donc
// au rendu comme à la neutralisation (copie, `.md`).
//
// Une virgule ou un point-virgule ENTRE deux marqueurs (`[web_ref:a], [web_ref:b]`)
// sépare une liste, il ne clôt rien : il est retiré d'abord, et la liste
// devient un seul groupe. Sans ce premier temps, chaque virgule était remontée
// devant le marqueur qui la précède — `Sources : [a], [b]` rendait
// `Sources :, [a], [b]` (observé en post-lot AI).
function moveWebRefsAfterPunctuation(text) {
  const M = WEB_REF_MARKER_RE.source;
  const listed = String(text).replace(new RegExp('(' + M + ')[ \\t]*[,;][ \\t]*(?=\\[web_ref:https?:)', 'g'), '$1 ');
  const group = M + '(?:[ \\t]*' + M + ')*';
  const re = new RegExp('([ \\t]*)(' + group + ')([ \\u00a0\\u202f]?[.,;:!?…]+)', 'g');
  // Le motif d'un marqueur porte son propre groupe capturant : la ponctuation
  // est donc lue en DERNIÈRE capture (avant offset et chaîne), pas par rang.
  return listed.replace(re, function() {
    const a = arguments;
    const lead = a[1], refs = a[2], punct = a[a.length - 3];
    return punct + (lead || ' ') + refs;
  });
}

// Cinquième forme déviante (post-lot AI) : toutes les sources regroupées en
// fin de réponse, sur une ligne à intitulé souvent mise en italique —
// `*Sources : [web_ref:a], [web_ref:b]*` —, ou en liste à puces sous un
// intitulé seul. L'application ne sait pas à quel paragraphe rattacher chaque
// source et ne les déplace pas ; elle rend seulement la fin lisible : une ligne
// qui ne contient QUE des marqueurs, un intitulé facultatif (`Sources`,
// `Références`, `Liens`), de l'emphase, une puce et de la ponctuation, est
// réduite à ses marqueurs. Un intitulé seul sur sa ligne part avec la liste
// qui le suit, et les lignes de marqueurs consécutives fusionnent en un seul
// groupe. Une ligne qui porte le moindre autre mot n'est jamais touchée ; code
// clôturé exclu. PUR ; appelé par normalizeRefLinkForms, après les virgules.
const SOURCE_LINE_LABEL_RE = /^(?:sources?|références?|references?|liens?)?$/i;
function sourceLineKind(line) {
  const refs = line.match(new RegExp(WEB_REF_MARKER_RE.source, 'g')) || [];
  const rest = line.replace(new RegExp(WEB_REF_MARKER_RE.source, 'g'), '')
    .replace(/^\s*[-+*]\s+/, '').replace(/[*_#:,;.\s]/g, '');
  if (!SOURCE_LINE_LABEL_RE.test(rest)) return { kind: 'text' };
  if (refs.length) return { kind: 'refs', refs: refs };
  return rest ? { kind: 'label' } : { kind: 'text' };
}
function reduceSourceLines(text) {
  const src = String(text == null ? '' : text);
  if (src.indexOf('[web_ref:') < 0) return src;
  const lines = src.split('\n');
  let fence = null;
  const kinds = lines.map(function(line) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length) fence = null;
      return { kind: 'code' };
    }
    if (f) { fence = f[1]; return { kind: 'code' }; }
    return sourceLineKind(line);
  });
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const k = kinds[i];
    if (k.kind === 'label') {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      if (j < lines.length && kinds[j].kind === 'refs') { i = j - 1; continue; }
      out.push(lines[i]);
    } else if (k.kind === 'refs') {
      let refs = k.refs.slice();
      while (i + 1 < lines.length && kinds[i + 1].kind === 'refs') { i++; refs = refs.concat(kinds[i].refs); }
      out.push(refs.join(' '));
    } else {
      out.push(lines[i]);
    }
  }
  return out.join('\n');
}

// Quatrième forme déviante (post-lot AI) : la source écrite en URL nue COLLÉE
// à un deux-points, en fin de phrase — `blabla:https://site/page/.` —, soit le
// marqueur privé de `[web_ref` et de `]`. Observé sur Mistral Medium 3.5, qui
// sait réécrire en marqueurs quand on le lui signale mais n'y pense pas seul.
// Réécrite en `blabla. [web_ref:URL]`.
//
// Contrairement aux trois autres formes, une URL nue a des usages légitimes
// (une adresse qu'on DONNE) : la conversion exige donc, en plus de la forme,
// que la page ait été lue dans la conversation (registre : consultée ou
// relayée). Une URL jamais lue reste telle quelle, lien ordinaire. Gardes de
// forme : deux-points collé au mot qui précède (`Adresse : https://…`, avec
// son espace, n'est pas touché), URL suivie d'une ponctuation de fin de phrase
// ou de la fin de ligne, hors bloc de code clôturé et hors code inline. Ne sert
// qu'au RENDU (resolveRefMarkers) : à la copie et au `.md`, une URL nue est
// déjà un lien. PUR.
const WEB_COLON_URL_RE = /([^\s:\/]):(https?:\/\/[^\s<>()\[\]`]+?)([.!?…]*)(?=[ \t]*$|[ \t])/gm;

// Applique `fn` aux seuls segments de PROSE d'un Markdown : les lignes d'un
// bloc clôturé (``` ou ~~~, clôture de même caractère et au moins aussi
// longue) et le code inline (`…`, segments impairs du découpage d'une ligne)
// sont rendus intacts. `fn` reçoit un segment d'une seule ligne, jamais de
// saut de ligne. Sert à la résolution des marqueurs de référence : un modèle
// qui explique la syntaxe (« cite avec `[web_ref:…]` ») doit voir son exemple
// tel quel, pas du HTML de pastille échappé dans le code. PUR.
function mapOutsideCode(text, fn) {
  const src = String(text == null ? '' : text);
  if (src.indexOf('`') < 0 && src.indexOf('~~~') < 0) return src.split('\n').map(fn).join('\n');
  let fence = null;
  return src.split('\n').map(function(line) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1].charAt(0) === fence.charAt(0) && f[1].length >= fence.length) fence = null;
      return line;
    }
    if (f) { fence = f[1]; return line; }
    return line.split(/(`[^`]*`)/).map(function(seg, i) { return i % 2 ? seg : fn(seg); }).join('');
  }).join('\n');
}

function convertColonUrlCitations(text, registry) {
  const src = String(text == null ? '' : text);
  if (src.indexOf(':http') < 0) return src;
  const reg = registry instanceof Map ? registry : new Map();
  const read = function(u) {
    const e = reg.get(normalizeWebUrl(u));
    return !!(e && (e.consulted || e.relayed));
  };
  const convert = function(seg) {
    return seg.replace(WEB_COLON_URL_RE, function(match, before, url, punct, offset, whole) {
      // Fin de phrase : une ponctuation, ou rien d'autre sur la ligne.
      const endOfLine = /^[ \t]*$/.test(whole.slice(offset + match.length));
      if ((!punct && !endOfLine) || !read(url)) return match;
      return before + punct + ' [web_ref:' + url + ']';
    });
  };
  return mapOutsideCode(src, convert);
}

// Domaine affichable d'une URL de source : hôte en minuscules, sans `www.`,
// sans identifiants ni port. Pur, sans `URL` (absent du harnais QuickJS).
function webRefDomain(url) {
  // `\` clôt l'autorité comme `/` : le navigateur le lit ainsi pour http(s),
  // et `https://a.test\@b.org` ouvre a.test — l'afficher « b.org » ferait
  // d'un lien un leurre.
  const m = /^https?:\/\/([^\/\\?#]*)/i.exec(String(url || ''));
  if (!m) return '';
  const host = m[1].replace(/^.*@/, '').replace(/:\d*$/, '').toLowerCase();
  return host.replace(/^www\./, '');
}

// Retire les marqueurs de référence d'un texte qui quitte l'écran, où rien ne
// les résoudrait plus. PUR. Trois modes :
//   'copy'    — copie d'un message : conv_ref et file_ref → libellé,
//               web_ref → [domaine](url) ;
//   'md'      — export .md : idem, lien Markdown inline ;
//   'summary' — projection de résumé et de titrage : libellés, web_ref retiré
//               (une URL n'aide ni à titrer ni à retrouver).
// `lookups` (facultatif) : { convTitle(id), fileName(handle) } pour retrouver
// un libellé que le marqueur ne porte pas ; à défaut, l'id ou le handle.
function neutralizeRefMarkers(text, mode, lookups) {
  const lk = lookups || {};
  const convTitle = function(id) { return typeof lk.convTitle === 'function' ? (lk.convTitle(id) || '') : ''; };
  const fileName = function(h) { return typeof lk.fileName === 'function' ? (lk.fileName(h) || '') : ''; };
  let out = normalizeRefLinkForms(text);
  out = out.replace(new RegExp(CONV_REF_RE.source, 'g'), function(match, id, title) {
    return (title && title.trim()) || convTitle(id) || id;
  });
  out = out.replace(new RegExp(FILE_REF_MARKER_RE.source, 'g'), function(match, handle, title) {
    return (title && title.trim()) || fileName(handle) || handle;
  });
  if (mode === 'summary') {
    return out.replace(new RegExp('[ \\t]*' + WEB_REF_MARKER_RE.source, 'g'), '');
  }
  return out.replace(new RegExp(WEB_REF_MARKER_RE.source, 'g'), function(match, url) {
    // Parenthèses et chevrons encodés : ils fermeraient la destination du lien.
    const safe = url.replace(/[()<>]/g, function(c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); });
    return '[' + (webRefDomain(url) || url) + '](' + safe + ')';
  });
}

// Masque, PENDANT le streaming seulement, un marqueur de référence commencé
// mais pas encore refermé en queue de texte : sinon `[file_ref:res_4f…` s'affiche
// brut le temps de quelques deltas, puis se change en lien. Couvre aussi le nom
// du marqueur en cours d'écriture (`[file_r`). Le rendu final ne masque rien :
// un marqueur resté ouvert à la fin est une faute du modèle, et elle doit se
// voir. Un `[` seul n'est pas masqué (trop ambigu). PUR.
const REF_MARKER_NAMES = ['conv_ref:', 'file_ref:', 'web_ref:'];
function maskOpenRefMarker(text) {
  const s = String(text == null ? '' : text);
  const open = /\[(?:conv|file|web)_ref:[^\]]*$/.exec(s);
  if (open) return s.slice(0, open.index);
  // Forme lien Markdown en cours d'écriture (normalizeRefLinkForms).
  const openLink = /\[[^\]\n]*\]\((?:conv|file)_ref:[^)\s]*$/.exec(s);
  if (openLink) return s.slice(0, openLink.index);
  const i = s.lastIndexOf('[');
  if (i < 0) return s;
  const tail = s.slice(i + 1);
  if (!tail) return s;
  for (let k = 0; k < REF_MARKER_NAMES.length; k++) {
    if (REF_MARKER_NAMES[k].indexOf(tail) === 0) return s.slice(0, i);
  }
  return s;
}

// Un record résolu au clic sur un [file_ref:…] appartient-il à la conversation
// affichée ? PUR. Le cache session n'est PAS scopé : il accumule les records de
// toutes les conversations ouvertes depuis le chargement de la page, et
// `resolveHandleRecord` ne filtre que les familles att- (par convId) et file-
// (par Space). Un res_… d'une autre conversation y résoudrait donc — et sa
// présence dépendrait de ce qu'on a ouvert avant, un oracle (piège 18). Seule
// exception : l'alias d'un fichier délégué à un agent, dont le record réel a un
// autre id que le handle (resolveDelegatedRecordId, agents.js).
function fileRefRecordInScope(handle, record, convId) {
  if (!record) return false;
  if (!/^res_/.test(String(handle)) || record.id !== handle) return true;
  return !!convId && record.conversationId === convId;
}

// ── Sources web : registre et pastilles (lot AI) ────────────────────────────
// Un [web_ref:URL] devient une pastille au nom du site, qui dit si la page a
// réellement été consultée dans la conversation. Tout ici est PUR : le registre
// se dérive d'un thread passé en argument, la pastille d'une entrée du registre.

// `src` d'une favicon affichable : data-URL base64 d'un format matriciel, et
// rien d'autre. SVG exclu (un document, pas une image : scripts, références
// externes), comme tout schéma qui chargerait quelque chose d'un tiers à
// l'affichage. La borne de longueur est une garde de sûreté, pas le contrat :
// le serveur plafonne déjà à 16 Ko encodés.
const WEB_ICON_SRC_RE = /^data:image\/(?:png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp);base64,[A-Za-z0-9+\/]+={0,2}$/;
const WEB_ICON_SRC_MAX = 32768;
function isSafeIconSrc(s) {
  return typeof s === 'string' && s.length <= WEB_ICON_SRC_MAX && WEB_ICON_SRC_RE.test(s);
}

// Métadonnées de page qu'un outil a posées dans le `_meta` de son résultat,
// sous la clé `miaou/web` (contrat de `fetch_url`, miaou-mcp-servers) :
// { title, site_name, canonical_url, favicon }, tous facultatifs. Relues ici
// champ par champ — le canal vient d'un serveur, rien n'y est de confiance :
// textes aplatis et bornés, URL restreinte à http(s), favicon validée par
// isSafeIconSrc. `null` si rien d'utilisable.
function webMetaFromResult(result) {
  const meta = result && result._meta;
  const w = meta && typeof meta === 'object' ? meta['miaou/web'] : null;
  if (!w || typeof w !== 'object') return null;
  const text = function(v, max) {
    return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
  };
  const out = {};
  const title = text(w.title, 300);
  if (title) out.title = title;
  const site = text(w.site_name, 120);
  if (site) out.site_name = site;
  if (typeof w.canonical_url === 'string' && w.canonical_url.length <= 2048 &&
      /^https?:\/\/[^\s]+$/i.test(w.canonical_url)) out.canonical_url = w.canonical_url;
  if (isSafeIconSrc(w.favicon)) out.favicon = w.favicon;
  return Object.keys(out).length ? out : null;
}

// Moteur qui a répondu à une recherche, posé par `search`/`image_search` de
// mcp_web dans `_meta["miaou/search"] = { engine }` (le dernier essayé de sa
// chaîne de repli). Clé distincte de `miaou/web`, et absente quand aucun moteur
// n'a répondu. Le même nom figure dans le JSON servi au modèle, mais c'est
// `_meta` qui fait foi pour l'affichage. Le canal vient d'un serveur : un
// identifiant court et sans espace, ou `null`. Pur.
function searchEngineFromResult(result) {
  const meta = result && result._meta;
  const s = meta && typeof meta === 'object' ? meta['miaou/search'] : null;
  const e = s && typeof s === 'object' && typeof s.engine === 'string' ? s.engine.trim() : '';
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(e) ? e : null;
}

// Clé de comparaison d'une URL de source : fragment retiré, slash final du
// chemin ignoré, schéma et hôte en minuscules. RIEN d'autre (ni tri des
// paramètres, ni `www.` retiré) : deux URL qui diffèrent autrement peuvent
// désigner deux pages. '' si ce n'est pas une URL http(s).
function normalizeWebUrl(url) {
  const m = /^(https?):\/\/([^\/?#\s]*)([^?#\s]*)(\?[^#\s]*)?/i.exec(String(url == null ? '' : url).trim());
  if (!m || !m[2]) return '';
  return m[1].toLowerCase() + '://' + m[2].toLowerCase() + m[3].replace(/\/+$/, '') + (m[4] || '');
}

// Éléments d'un résultat de recherche resté inline : tableau JSON d'objets
// (`[{title, url, …}]` de ddg/brave, `page_url` d'une recherche d'image), ou
// objet porteur d'un tel tableau en `results`. La note MIAOU de queue est
// retirée avant l'analyse. Tout autre résultat rend [] — y compris un résultat
// évacué, réduit à son handle : c'est pourquoi le titre n'en est QUE
// opportuniste, et la provenance n'en dépend jamais.
function searchResultItems(result) {
  const raw = splitToolResultNoteRaw(result).text.trim();
  if (!raw || (raw.charAt(0) !== '[' && raw.charAt(0) !== '{')) return [];
  let v;
  try { v = JSON.parse(raw); } catch (e) { return []; }
  const arr = Array.isArray(v) ? v : (v && Array.isArray(v.results) ? v.results : []);
  return arr.filter(function(o) { return o && typeof o === 'object'; });
}

// Outil d'agent (`agent__result`, préfixé ou non) : son résultat est un compte
// rendu d'agent, dont les [web_ref:…] valent provenance RELAYÉE.
const AGENT_TOOL_NAME_RE = /(?:^|__)agent__/;

// Registre des sources web d'une conversation : Map(urlNormalisée → { consulted,
// relayed, title, site, favicon }). PUR, jamais persisté, dérivé du thread
// ENTIER et non de la projection émise : il survit donc à une compaction, qui
// ne détruit rien en amont de sa frontière.
//
// PROVENANCE — une URL est CONSULTÉE quand elle est l'`args.url` d'un ack qui
// n'est pas en erreur (ackIsError), quel que soit l'outil : la forme, pas une
// liste de noms. L'URL finale d'un `webMeta` (après redirections) l'est au même
// titre, puisqu'elle vient du même appel. Jamais depuis `result` : il est
// réécrit en place par l'évacuation et resource__from_result, alors que `args`
// ne l'est jamais — une pastille passerait sinon de « consultée » à « non
// consultée » après une évacuation. Une URL seulement vue dans un résultat de
// recherche n'est PAS consultée.
// RELAYÉE — un [web_ref:…] écrit par un agent : dans le compte rendu que reçoit
// le parent (message user à `agentResult`, jamais évacué), ou dans le `result`
// d'un `agent__result` qui le relit (lui évacuable, d'où la première source).
// Une consultation directe l'emporte.
// TITRE — `webMeta` fait foi quand il est là ; sinon le titre d'un résultat de
// recherche encore inline. N'alimente que le libellé et l'infobulle.
function webSourceRegistry(thread) {
  const reg = new Map();
  const entry = function(url) {
    const k = normalizeWebUrl(url);
    if (!k) return null;
    let e = reg.get(k);
    if (!e) {
      e = { consulted: false, relayed: false, title: '', site: '', favicon: '', _searchTitle: '' };
      reg.set(k, e);
    }
    return e;
  };
  const consult = function(url, meta) {
    const e = entry(url);
    if (!e) return;
    e.consulted = true;
    e.relayed = false;
    if (meta) {
      if (meta.title) e.title = meta.title;
      if (meta.site_name) e.site = meta.site_name;
      if (meta.favicon) e.favicon = meta.favicon;
    }
  };
  const relay = function(text) {
    const re = new RegExp(WEB_REF_MARKER_RE.source, 'g');
    let m;
    while ((m = re.exec(String(text))) !== null) {
      const e = entry(m[1]);
      if (e && !e.consulted) e.relayed = true;
    }
  };
  for (const m of thread || []) {
    if (!m) continue;
    if (m.role === 'user' && m.agentResult && typeof m.content === 'string') { relay(m.content); continue; }
    if (m.role !== 'tool-ack' || ackIsError(m)) continue;
    const argUrl = m.args && typeof m.args === 'object' && typeof m.args.url === 'string' ? m.args.url : '';
    const meta = m.webMeta && typeof m.webMeta === 'object' ? m.webMeta : null;
    if (argUrl && normalizeWebUrl(argUrl)) {
      consult(argUrl, meta);
      if (meta && meta.canonical_url) consult(meta.canonical_url, meta);
    }
    if (typeof m.result !== 'string') continue;
    if (m.name && AGENT_TOOL_NAME_RE.test(m.name)) relay(m.result);
    for (const it of searchResultItems(m.result)) {
      const u = typeof it.url === 'string' ? it.url : (typeof it.page_url === 'string' ? it.page_url : '');
      const e = u ? entry(u) : null;
      if (e && !e._searchTitle && typeof it.title === 'string') e._searchTitle = it.title.replace(/\s+/g, ' ').trim().slice(0, 300);
    }
  }
  reg.forEach(function(e) {
    if (!e.title) e.title = e._searchTitle;
    delete e._searchTitle;
  });
  return reg;
}

// Signature bon marché d'un thread pour ce qu'en lit webSourceRegistry : le
// registre ne change qu'à l'arrivée ou l'enrichissement d'un ack (ou d'un
// compte rendu d'agent), jamais pendant qu'un texte assistant se streame. Sert
// à ne pas le recalculer à chaque delta. Pure.
function webSourceRegistrySignature(thread) {
  const t = thread || [];
  let sig = String(t.length);
  for (const m of t) {
    if (!m) continue;
    if (m.role === 'tool-ack') {
      sig += '|' + (m.args ? 'a' : '') + (typeof m.result === 'string' ? m.result.length : '') +
        (m.webMeta ? 'w' : '') + (ackIsError(m) ? 'e' : '');
    } else if (m.agentResult) {
      sig += '|r' + (typeof m.content === 'string' ? m.content.length : 0);
    }
  }
  return sig;
}

// Libellé d'une pastille : nom de site > titre > domaine sans `www.`.
function webSourceLabel(source, url) {
  const s = source || {};
  return s.site || s.title || webRefDomain(url) || String(url);
}

// Glyphe générique d'une infobulle de source sans favicon (tooltips.js le
// dessine) : jamais une bulle de source sans icône, pour qu'une favicon absente
// ne se lise pas comme une autre sorte de lien.
const TIP_GENERIC_ICON = 'globe';

// Infobulle d'une pastille (deux étages, module AH) : le titre, puis le site et
// le domaine, puis la provenance quand la page n'a pas été consultée ici. Le
// constat n'accuse pas : l'URL a pu venir de l'utilisateur.
function webSourceTip(source, url) {
  const s = source || {};
  const domain = webRefDomain(url) || String(url);
  const lines = [s.site ? s.site + ' · ' + domain : domain];
  if (s.relayed) lines.push('Consultée par un agent');
  else if (!s.consulted) lines.push('Page non consultée dans cette conversation');
  return {
    label: s.title || s.site || domain,
    detail: lines.join('\n'),
    icon: isSafeIconSrc(s.favicon) ? s.favicon : TIP_GENERIC_ICON,
  };
}

// Attributs d'infobulle d'un porteur émis en HTML inline AVANT marked : un
// saut de ligne brut dans un attribut passerait, mais on ne donne pas à marked
// une ligne qui commence au milieu d'une balise.
function inlineTipAttrs(tip, opts) {
  return tipAttrs(tip, opts).replace(/\n/g, '&#10;');
}

// HTML d'une pastille. État lu dans le registre : consultée (rien), relayée
// par un agent, ou non consultée. `overflow` : au-delà des pastilles visibles
// d'un groupe, masquée jusqu'au dépli. L'URL est déjà restreinte à http(s) par
// WEB_REF_MARKER_RE ; `target`/`rel` sont posés par le hook DOMPurify (ui.js).
// La flèche ↗ du survol est en CSS : un nœud texte entrerait dans le nom
// accessible du lien.
// Favicon recopiée à chaque citation : la déduplication est l'affaire de
// l'export (exportWebRefPills, export.js), pas de la pastille.
function webRefPillHtml(url, source, overflow) {
  const s = source || {};
  const state = s.consulted ? '' : (s.relayed ? ' relayed' : ' unverified');
  const label = webSourceLabel(s, url);
  const icon = isSafeIconSrc(s.favicon)
    ? '<img class="wr-icon" alt="" src="' + escHtml(s.favicon) + '">'
    : '<span class="wr-icon wr-globe"></span>';
  return '<a class="web-ref' + state + (overflow ? ' wr-overflow' : '') + '" href="' + escHtml(url) + '"' +
    inlineTipAttrs(webSourceTip(s, url), { text: label }) + '>' +
    icon + '<span class="wr-label">' + refLabelHtml(label) + '</span></a>';
}

// Pastilles visibles d'un groupe. Au-delà, « +N » replie le reste — seulement
// s'il en masque au moins deux : un « +1 » prend la place de la pastille qu'il
// cache (maquette AI-0).
const WEB_REF_GROUP_VISIBLE = 3;
// Marqueurs contigus, séparés seulement par des espaces ou tabulations : un
// groupe. Les blancs qui le précèdent sont absorbés (le groupe porte sa marge).
const WEB_REF_GROUP_RE = new RegExp('[ \\t]*' + WEB_REF_MARKER_RE.source + '(?:[ \\t]*' + WEB_REF_MARKER_RE.source + ')*', 'g');

// Découpe les groupes d'un texte, pour les tests et pour resolveWebRefMarkers.
// Rend [{ match, urls }]. Pur.
function webRefGroups(text) {
  const out = [];
  const re = new RegExp(WEB_REF_GROUP_RE.source, 'g');
  let m;
  while ((m = re.exec(String(text))) !== null) {
    const urls = [];
    const one = new RegExp(WEB_REF_MARKER_RE.source, 'g');
    let u;
    while ((u = one.exec(m[0])) !== null) urls.push(u[1]);
    out.push({ match: m[0], urls: urls });
  }
  return out;
}

// Résout les [web_ref:…] d'un texte assistant. PUR : `registry` est celui de
// la conversation dont le texte est rendu (webSourceRegistry), fourni par
// l'appelant. `opts.asPlainText` (export HTML) : les mêmes pastilles, mais
// toutes visibles — un document n'a pas de « +N » à déplier. L'export en
// convertit l'infobulle et la favicon (exportWebRefPills) ; leur CSS est porté
// à la main dans EXPORT_CSS (piège 22).
function resolveWebRefMarkers(text, registry, opts) {
  const asPlainText = !!(opts && opts.asPlainText);
  const reg = registry instanceof Map ? registry : new Map();
  const src = function(u) { return reg.get(normalizeWebUrl(u)) || null; };
  return String(text).replace(new RegExp(WEB_REF_GROUP_RE.source, 'g'), function(group) {
    const urls = webRefGroups(group)[0].urls;
    if (asPlainText) {
      return '<span class="web-refs">' + urls.map(function(u) {
        return webRefPillHtml(u, src(u), false);
      }).join('') + '</span>';
    }
    const fold = urls.length - WEB_REF_GROUP_VISIBLE >= 2;
    let html = '<span class="web-refs">';
    urls.forEach(function(u, i) { html += webRefPillHtml(u, src(u), fold && i >= WEB_REF_GROUP_VISIBLE); });
    if (fold) {
      const rest = urls.slice(WEB_REF_GROUP_VISIBLE);
      const more = '+' + rest.length;
      html += '<button type="button" class="web-ref-more"' +
        inlineTipAttrs({
          label: rest.length + ' autres sources',
          detail: rest.map(function(u) { return webSourceLabel(src(u), u); }).join('\n'),
        }, { text: more }) + '>' + more + '</button>';
    }
    return html + '</span>';
  });
}

// ── Téléchargement côté client ───────────────────────────────────────────────
// Slug de nom de fichier depuis un titre de conversation. Les lettres
// accentuées sont translittérées vers leur équivalent ASCII (NFD + suppression
// des diacritiques) avant le remplacement en tirets, pour que "café" donne
// "cafe" et non "caf". Fallback si le titre est vide ou ne contient que des
// caractères non alphanumériques.
function slugTitle(title) {
  return String(title || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'miaou-conversation';
}

// Nom de fichier d'export d'une conversation : miaou-<slug>-<AAAA-MM-JJ>.<ext>.
// UNE seule formule pour les deux exports (Markdown et HTML standalone) — ils
// ont divergé une fois (le MD sortait un `<slug>.md` nu, sans préfixe ni date),
// écart né de la formule recopiée à un seul des deux endroits. Toute évolution
// du gabarit se fait ici, jamais dans l'appelant.
function exportConvFilename(title, now, ext) {
  return 'miaou-' + slugTitle(title) + '-' + exportDateStamp(now) + '.' + ext;
}

// Crée un Blob, génère une URL objet éphémère, déclenche le téléchargement via
// un <a download> invisible, puis révoque l'URL. Fonctionne sous file:// et derrière
// un reverse-proxy (Caddy). N'est pas un outil LLM — appelé uniquement par des
// handlers de boutons.
function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType || 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ── Conversion Markdown → HTML (lot R) ───────────────────────────────────────
// Extrait le titre de niveau 1 EN TÊTE de document, s'il existe : il alimente
// le cartouche d'en-tête de l'export et est RETIRÉ du corps (sinon il
// apparaîtrait deux fois). Sans h1 en tête, pas de cartouche du tout (spec
// Julien) — d'où le `title: null` retourné, distinct d'une chaîne vide.
//
// « En tête » = premier contenu non blanc, en tolérant un front-matter YAML
// (délimité par ---) qu'on retire au passage : un .md exporté depuis un autre
// outil en porte souvent un, et le laisser produirait un tableau parasite en
// tête de rendu.
//
// Seule la forme ATX (`# Titre`) est reconnue, pas Setext (`Titre\n=====`) :
// forme marginale, et la reconnaître obligerait à distinguer un souligné d'une
// ligne horizontale. Un Setext reste rendu normalement dans le corps, il ne
// devient juste pas le titre du cartouche.
function extractMdTitle(md) {
  let body = String(md == null ? '' : md);
  // Front-matter YAML : uniquement s'il ouvre le document.
  body = body.replace(/^﻿/, '');
  const fm = /^[ \t]*---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(body);
  if (fm) body = body.slice(fm[0].length);
  // Premier contenu non blanc : doit être un h1 ATX pour donner un titre.
  const m = /^(?:[ \t]*\r?\n)*[ \t]{0,3}#[ \t]+(.+?)[ \t]*#*[ \t]*(?:\r?\n|$)/.exec(body);
  if (!m) return { title: null, body: body.replace(/^(?:[ \t]*\r?\n)+/, '') };
  const title = m[1].trim();
  if (!title) return { title: null, body: body.replace(/^(?:[ \t]*\r?\n)+/, '') };
  return { title, body: body.slice(m[0].length).replace(/^(?:[ \t]*\r?\n)+/, '') };
}

// Repli de rendu quand marked n'est pas chargé (CDN injoignable) : découpe en
// paragraphes sur les lignes VIDES et réenroule les retours simples en espaces —
// même convention CommonMark que le chemin nominal (`breaks: false`), pour que le
// rendu ne dépende pas de la disponibilité du CDN. Échappe tout : l'entrée est un
// fichier utilisateur, jamais interprétée comme du HTML sur ce chemin.
function plainTextToParagraphs(text) {
  const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const blocks = src.split(/\n[ \t]*\n+/);
  const html = blocks
    .map(b => b.replace(/\n/g, ' ').trim())
    .filter(b => b.length)
    .map(b => '<p>' + escHtml(b) + '</p>')
    .join('');
  return html;
}

// Nom du fichier HTML produit à partir du nom du .md source : on remplace la
// seule extension .md/.markdown finale, sans toucher au reste du nom (« notes
// v2.md » → « notes v2.html »). Le titre h1 éventuel n'intervient PAS (spec
// Julien : le nom suit le fichier source). Nom vide/absent → repli neutre.
function mdHtmlFileName(sourceName) {
  const raw = String(sourceName == null ? '' : sourceName).trim()
    .replace(/[\\/]/g, '_')            // jamais de séparateur de chemin
    .replace(/[\x00-\x1f\x7f]/g, '')   // caractères de contrôle
    .replace(/^\.+/, '');              // pas de fichier caché ni de ../
  if (!raw) return 'document.html';
  return raw.replace(/\.(?:md|markdown)$/i, '') + '.html';
}

// Correspondance langage de bloc de code → extension de fichier.
const LANG_TO_EXT = {
  python: 'py', py: 'py',
  javascript: 'js', js: 'js',
  typescript: 'ts', ts: 'ts',
  jsx: 'jsx', tsx: 'tsx',
  bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh',
  json: 'json',
  yaml: 'yaml', yml: 'yml',
  html: 'html', xml: 'xml',
  css: 'css', scss: 'scss',
  sql: 'sql',
  markdown: 'md', md: 'md',
  rust: 'rs', rs: 'rs',
  go: 'go',
  c: 'c', cpp: 'cpp', 'c++': 'cpp', h: 'h',
  java: 'java',
  kotlin: 'kt', kt: 'kt',
  ruby: 'rb', rb: 'rb',
  php: 'php',
  toml: 'toml', ini: 'ini',
  dockerfile: 'dockerfile',
  diff: 'diff', patch: 'patch',
};

function langExt(lang) {
  return LANG_TO_EXT[(lang || '').toLowerCase()] || 'txt';
}

// Parse l'info string d'une fence markdown enrichie (ex. "python filename=foo.py")
// en { lang, filename }. Le premier segment non-espace est le langage (comme le
// renderer par défaut de marked, ^\S*), débarrassé d'une éventuelle virgule
// terminale (tolérance à l'ancienne forme cassée "python, filename=…", testée et
// rejetée par Julien). Le filename est cherché dans le reste via filename=valeur
// ou filename="valeur entre guillemets" (guillemets retirés). '' si absent.
// Pure, sans effet de bord — appelée par le renderer custom marked (ui.js) et
// testable seule en QuickJS.
function parseCodeFenceInfo(info) {
  const raw = (info || '').match(/^\S*/)[0];
  const lang = raw.replace(/,$/, '');
  const rest = (info || '').slice(raw.length);
  const m = rest.match(/\bfilename=("([^"]*)"|(\S+))/);
  const filename = m ? (m[2] !== undefined ? m[2] : m[3]) : '';
  return { lang, filename };
}

// Encadrés « alertes » à la GitHub : une citation dont la première ligne est
// `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` ou `[!CAUTION]`, SEULE sur
// sa ligne (un texte qui suit le marqueur sur la même ligne laisse une citation
// ordinaire, comme GitHub), casse tolérée. Libellés français : ceux de la doc
// GitHub francophone. L'ordre de la table est celui de GitHub, sans autre rôle.
const CALLOUT_TITLES = {
  note: 'Remarque',
  tip: 'Conseil',
  important: 'Important',
  warning: 'Avertissement',
  caution: 'Attention',
};
// Reconnaît le marqueur sur le HTML INTÉRIEUR que marked 12 passe au renderer
// `blockquote` (vérifié sur marked 12.0.0) : le marqueur ouvre le premier <p>,
// suivi d'un <br> (breaks: true, écran), d'un \n (breaks: false, conversion
// .md) ou de la fin du paragraphe (ligne `>` vide, liste juste dessous).
// Rend { type, body } — body = le HTML de la citation sans le marqueur — ou
// null pour une citation ordinaire. Pure, testée en QuickJS.
function splitCalloutQuote(html) {
  const m = String(html || '').match(/^<p>\[!([a-z]+)\][ \t]*(<br>\s*|\n|<\/p>\s*)/i);
  if (!m) return null;
  const type = m[1].toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(CALLOUT_TITLES, type)) return null;
  const rest = String(html).slice(m[0].length);
  // Marqueur fermant son paragraphe : la suite est déjà du bloc complet. Sinon
  // le paragraphe continue, on lui rend son ouverture.
  const body = /^<\/p>/i.test(m[2]) ? rest : '<p>' + rest;
  return { type, body };
}

// Rendu par blocs pendant le streaming (streamInto, ui.js) : combien de blocs
// déjà peints peut-on GARDER tels quels ? `prev`/`next` = { keys, links } —
// keys : le `raw` de chaque token de premier niveau du lexer marked, links : la
// signature des définitions de liens en référence. Un bloc est gardé tant que
// sa source est identique ET que tous ceux qui le précèdent le sont (préfixe
// commun) : le comparer à la source, plutôt que de supposer figé tout ce qui
// précède le dernier bloc, couvre les requalifications rétroactives (paragraphe
// devenu titre setext, en-tête devenu tableau, liste qui s'allonge) — le bloc
// concerné change de `raw`, donc se re-rend. Seule dépendance NON locale d'un
// bloc : une définition `[x]: url` arrivée plus bas change le rendu d'un lien
// plus haut sans toucher à son `raw` — d'où la signature, dont tout changement
// invalide l'ensemble. Pure, testée en QuickJS.
function streamBlockKeepCount(prev, next) {
  if (!prev || !next || prev.links !== next.links) return 0;
  const a = prev.keys || [], b = next.keys || [];
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

// Suffixe à ajouter quand `next` prolonge `prev` à l'identique, `null` sinon
// (réécriture, texte raccourci). Sert au raisonnement en streaming
// (renderReasoningNow, ui.js) : ajouter au nœud texte au lieu de réécrire tout le
// textContent préserve une sélection en cours. Pure, testée en QuickJS.
function appendOnlySuffix(prev, next) {
  const p = String(prev == null ? '' : prev), n = String(next == null ? '' : next);
  if (n.length < p.length || n.slice(0, p.length) !== p) return null;
  return n.slice(p.length);
}

// Assainit un nom de fichier proposé par le modèle pour le téléchargement d'un
// codeblock : retire tout séparateur de chemin et les caractères de contrôle —
// on écrit un nom de fichier, jamais un chemin (defense-in-depth, pas de directory
// traversal possible côté downloadFile qui n'écrit que via <a download>, mais un
// nom "../../etc/passwd" resterait un nom absurde à proposer). Suffixe l'extension
// dérivée de `lang` (langExt) si le nom n'en a aucune — la doctrine (CODEBLOCK_DOCTRINE)
// demande au modèle de la fournir, ce suffixe est un filet de sécurité. '' si le
// nom assaini est vide (fallback à l'appelant : nom générique miaou-snippet.<ext>).
function sanitizeDownloadName(name, lang) {
  const n = sanitizeFileStem(name);
  if (!n) return '';
  if (hasFileExt(n)) return n;
  return n + '.' + langExt(lang);
}

// Coeur d'assainissement, SANS suffixage d'extension — extrait de
// sanitizeDownloadName (lot V) pour être partagé avec resourceDownloadName, qui
// dérive son extension d'un mime et non d'un langage. Sépare les deux
// responsabilités : nettoyer un nom hostile / choisir une extension. Le strip
// des points de tête vient APRÈS celui des séparateurs, pour que '../x' ne
// laisse pas de fichier caché. Pure, testable en QuickJS.
function sanitizeFileStem(name) {
  return String(name || '')
    // Query string et fragment coupés EN PREMIER : le nom d'une ressource web
    // est le dernier segment de son URL (`r.uri.split('/').pop()`,
    // extractResultParts), donc `photo-1537…?fm=jpg&…&ixlib=rb-4.1.0&ixid=…`
    // pour une image Unsplash. Sans cette coupe, tout ce qui suit est traité
    // comme faisant partie du nom, avec deux conséquences : la query part dans
    // le fichier téléchargé, et surtout `hasFileExt` répond VRAI sur le `.1.0&…`
    // de la query — donc `resourceDownloadName` n'ajoute pas l'extension du
    // mime et le fichier sort sans `.jpg`. Coupé ici plutôt qu'à la dérivation
    // du nom (resources.js) pour que les ressources DÉJÀ stockées se
    // téléchargent correctement, sans migration.
    .replace(/[?#].*$/, '')
    .replace(/[\/\\]/g, '_')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/^\.+/, '')
    .trim();
}

// « Ce nom porte-t-il déjà une extension ? » — prédicat unique, partagé par les
// deux nommeurs de téléchargement pour qu'ils ne divergent jamais.
function hasFileExt(n) {
  return /\.[^.\/\\]+$/.test(String(n || ''));
}

// Correspondance type MIME → extension de fichier (lot V, téléchargement de
// ressources). Complément de LANG_TO_EXT, qui part d'un langage de fence : ici
// la source est le `mime` figé sur le record IDB. Table volontairement courte
// (les cas courants), avec deux replis génériques avant le défaut :
// `image/<x>` → `<x>` (couvre png/gif/webp/avif… sans les énumérer) et un
// suffixe `+xml`/`+json` réduit à sa base. Pure, testable en QuickJS.
const MIME_TO_EXT = {
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/html': 'html',
  'text/css': 'css',
  'text/csv': 'csv',
  'application/json': 'json',
  'application/javascript': 'js',
  'text/javascript': 'js',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
  'audio/mpeg': 'mp3',
  'video/mp4': 'mp4',
};

function mimeExt(mime) {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  if (!m) return 'bin';
  if (MIME_TO_EXT[m]) return MIME_TO_EXT[m];
  const slash = m.indexOf('/');
  if (slash < 0) return 'bin';
  let sub = m.slice(slash + 1);
  const plus = sub.lastIndexOf('+');
  if (plus > 0) sub = sub.slice(plus + 1);          // application/foo+json → json
  if (m.slice(0, slash) === 'image') return sub;    // image/webp → webp
  return MIME_TO_EXT[m.slice(0, slash) + '/' + sub] || sub || 'bin';
}

// Nom de fichier proposé au téléchargement d'une ressource IDB (lot V). Le nom
// stocké est d'origine MODÈLE ou OUTIL : il peut être vide, absurde, ou sans
// extension (contrairement à un attachment utilisateur, qui vient d'un vrai
// fichier). D'où l'assainissement `sanitizeDownloadName` — mais son extension
// de repli dérive d'un LANGAGE, hors sujet ici : on la court-circuite en
// suffixant nous-mêmes depuis le mime AVANT de l'appeler. Repli générique
// `ressource.<ext>` si le nom est vide ou ne survit pas à l'assainissement.
// Pure, testable en QuickJS.
function resourceDownloadName(name, mime) {
  const ext = mimeExt(mime);
  // Assainir AVANT de suffixer, jamais l'inverse : sur un nom réduit à des
  // points ('...'), suffixer d'abord produirait '....csv', que le strip de
  // points de tête ramène à '.csv' — un fichier CACHÉ, sans nom. Et on passe
  // par sanitizeFileStem plutôt que sanitizeDownloadName : cette dernière
  // suffixerait '.txt' (langExt) avant qu'on ait pu placer l'extension du mime.
  const n = sanitizeFileStem(name);
  if (!n) return 'ressource.' + ext;
  return hasFileExt(n) ? n : n + '.' + ext;
}

// ── Rendu Mermaid (lot E) : helpers purs ─────────────────────────────────────
// Détection du langage mermaid sur la classe language-* posée par le renderer
// marked custom (via parseCodeFenceInfo) — seule source de vérité de langue,
// comme decoratePre (ui.js). Pure, testable en QuickJS.
function isMermaidLang(lang) {
  return String(lang || '').toLowerCase() === 'mermaid';
}

// Thème Mermaid dérivé du data-theme RÉSOLU (light|dark) posé par applyTheme
// (ui.js) — 'default' est le thème clair de Mermaid. Pure, testable ; toute
// valeur non-'dark' (y compris absente) retombe sur le thème clair, cohérent
// avec le fallback de applyTheme.
function mermaidThemeFor(resolved) {
  return resolved === 'dark' ? 'dark' : 'default';
}

// Frontmatter Mermaid en tête de source (même forme que celle que Mermaid
// reconnaît : trois tirets, bloc, trois tirets). Partagé par les deux purs
// ci-dessous, qui doivent voir le MÊME frontmatter.
const MERMAID_FRONTMATTER_RE = /^-{3}[ \t]*\r?\n[\s\S]*?\r?\n-{3}[ \t]*(?:\r?\n|$)/;

// La source impose-t-elle elle-même son thème Mermaid (clé `theme` dans une
// directive %%{…}%% ou dans le frontmatter) ? Dans ce cas l'export ne rend
// qu'une variante : forcer clair/sombre écraserait un choix explicite de
// l'auteur du diagramme, et les deux rendus seraient de toute façon identiques.
// `themeVariables` seul ne compte pas (\b exclut le préfixe) : il ajuste un
// thème sans le choisir. Pure, testable en QuickJS.
function mermaidSourcePinsTheme(src) {
  const s = String(src == null ? '' : src);
  if (/%%\{[\s\S]*?\btheme\b[\s\S]*?\}%%/.test(s)) return true;
  const fm = s.match(MERMAID_FRONTMATTER_RE);
  return !!fm && /^\s*theme\s*:/m.test(fm[0]);
}

// Source Mermaid dont le rendu est forcé dans `theme`, par une directive
// d'init propre à CE rendu — jamais par mermaidInit, qui changerait la config
// globale partagée avec le rendu du fil à l'écran. La directive se place APRÈS
// un éventuel frontmatter, que Mermaid n'accepte qu'en toute première ligne.
// Pure, testable en QuickJS.
function mermaidSourceWithTheme(src, theme) {
  const s = String(src == null ? '' : src);
  const directive = '%%{init: {"theme": "' + theme + '"}}%%\n';
  const fm = s.match(MERMAID_FRONTMATTER_RE);
  if (!fm) return directive + s;
  const head = /\n$/.test(fm[0]) ? fm[0] : fm[0] + '\n';
  return head + directive + s.slice(fm[0].length);
}

// Nettoie la source mermaid AVANT parse/render : retire les balises HTML de mise
// en forme inline (b/i/em/strong/u/mark/small) que le modèle glisse parfois dans
// les labels malgré la doctrine (CODEBLOCK_DOCTRINE). En htmlLabels:false, ces
// balises ne sont PAS interprétées : elles s'affichent littéralement (« <b>x</b> »)
// dans les <text> SVG. On les strippe pour ne garder que le texte ; <br/> est
// PRÉSERVÉ (seule balise reconnue par Mermaid comme saut de ligne). Convertit
// aussi les séquences backslash-n LITTÉRALES (deux caractères \ et n dans le
// texte, pas un vrai saut de ligne) en <br/> : malgré la doctrine, les modèles
// en glissent régulièrement dans les labels — mermaid ne les interprète pas et
// ça casse le parse ou s'affiche tel quel. Ne touche PAS aux vrais retours à la
// ligne (\r\n/\n réels), qui délimitent les instructions mermaid. Défense en
// profondeur côté application, indépendante de l'obéissance du modèle.
// N'altère JAMAIS code.textContent (source de vérité) : appliquée uniquement à la
// chaîne passée à mermaid.render. Pure, testable en QuickJS.
function sanitizeMermaidSource(src) {
  return String(src == null ? '' : src)
    .replace(/<\/?(?:b|i|em|strong|u|mark|small)\s*>/gi, '')
    .replace(/\\n/g, '<br/>');
}

// Texte de la notice .mermaid-error : le libellé fixe SUIVI du message de
// l'exception Mermaid. Sans ce message, un échec interne de Mermaid (bug de
// rendu 11.12.0 sur les puces après <br/>, payé des mois durant) est
// indistinguable d'une faute de syntaxe du modèle — c'est ce qu'on accusait.
// Les messages de parse sont multi-lignes (extrait, ligne de caret « ---^ »,
// « Expecting … ») : la ligne de caret, qui n'a de sens qu'en chasse fixe, est
// retirée ; le reste est aplati sur une ligne et borné. Pure, testable en
// QuickJS ; la sortie part en textContent, jamais en innerHTML.
const MERMAID_ERROR_DETAIL_MAX = 240;
function mermaidErrorNotice(err) {
  const base = 'Diagramme invalide — source affichée';
  const raw = err && typeof err === 'object' ? err.message : err;
  const detail = String(raw == null ? '' : raw)
    .split(/\r?\n/)
    .filter(line => !/^\s*-*\^\s*$/.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!detail) return base;
  const cut = detail.length > MERMAID_ERROR_DETAIL_MAX
    ? detail.slice(0, MERMAID_ERROR_DETAIL_MAX - 1) + '…'
    : detail;
  return base + ' (mermaid : ' + cut + ')';
}

// Nom de fichier pour l'export image d'un diagramme Mermaid (lot E3) : le
// data-filename du fence, assaini par sanitizeDownloadName, extension
// REMPLACÉE par celle de l'image demandée (un data-filename de bloc mermaid
// porte typiquement .mmd — on télécharge une image, pas la source) ; nom
// générique miaou-diagram.<ext> si absent ou vide après assainissement.
// Pure, testable en QuickJS.
function diagramImageName(rawName, ext) {
  const n = sanitizeDownloadName(rawName, '');
  if (!n) return 'miaou-diagram.' + ext;
  return n.replace(/\.[^.]+$/, '') + '.' + ext;
}

// ── Préviz sandboxée HTML/SVG (lot E) : helpers purs ─────────────────────
// Langues éligibles au bouton « Aperçu » : html et svg SEULEMENT (pas de
// runner JS, pas de transpile — non-goals du brief). xml/xhtml exclus
// volontairement : trop ambigus pour promettre un rendu.
function isPreviewableLang(lang) {
  const l = String(lang || '').toLowerCase();
  return l === 'html' || l === 'svg';
}

// Langues éligibles au bouton « Convertir en HTML » d'un bloc de code (lot R,
// point 4) : markdown seulement. Même geste que le convertisseur des réglages,
// appliqué au contenu d'un bloc affiché à l'écran — sans passer par un fichier.
// Pure, testable en QuickJS.
function isMarkdownLang(lang) {
  const l = String(lang || '').toLowerCase();
  return l === 'markdown' || l === 'md';
}

// ── Diff unifié lisible ──────────────────────────────────────────────────────
// Langues d'un bloc de code rendu en diff lisible (renderDiffView, ui.js).
function isDiffLang(lang) {
  const l = String(lang || '').toLowerCase();
  return l === 'diff' || l === 'patch';
}

const DIFF_HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;
const DIFF_META_RE = /^(?:index |new file mode |deleted file mode |old mode |new mode |similarity index |dissimilarity index |rename from |rename to |copy from |copy to )/;

// Diff unifié → { rows, numbered, changes } pour l'affichage, ou null sur un
// texte vide. Partagé par les blocs ```diff du fil et la carte d'approbation
// d'un serveur `local` (buildDiffRowEls, ui.js). Lignes typées :
//   file  { oldPath, newPath, name, status } — en-têtes `diff --git`, méta, `---`/`+++`
//                                       fondus en une ligne ; status added|deleted|renamed|null
//   hunk  { text }                    — contexte de fonction après `@@` ; omis
//                                       quand il est vide et ouvre le fichier
//   add/del/ctx { text, old?, new? }  — signe retiré du texte
//   note  { text, binary? }           — `\ No newline…`, `Binary files … differ`
//   text  { text }                    — tout le reste (en-tête de `git show`…)
// Numérotation (`numbered`) : seulement si chaque hunk contient exactement les
// lignes que son `@@` annonce. Un modèle qui recopie ou écrit un diff se trompe
// souvent sur ces comptes, et des numéros déduits seraient alors faux sans que
// rien ne le montre : au premier écart, plus aucun numéro. Un dernier hunk
// inachevé à la fin du texte reste numéroté (bloc en cours de streaming) : ses
// lignes affichées gardent les bons numéros. Sans aucun `@@`, les lignes sont
// classées par leur premier caractère et jamais numérotées.
// `changes` : au moins une ligne ajoutée, supprimée, ou un fichier binaire.
function parseUnifiedDiff(text) {
  const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (!src) return null;
  const lines = src.split('\n');
  const hasHunks = lines.some(l => DIFF_HUNK_RE.test(l));
  const rows = [];
  let numbered = hasHunks;
  let remOld = 0, remNew = 0, oldNo = 0, newNo = 0;
  let seenHunk = false;
  let file = null;            // ligne « file » encore ouverte aux méta et à `---`/`+++`
  let fileHasHunk = false;
  const openFile = (o, n) => {
    file = { kind: 'file', oldPath: o, newPath: n, name: '', status: null };
    rows.push(file);
    fileHasHunk = false;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const c = l.charAt(0);
    if (remOld > 0 || remNew > 0) {
      // Ligne de contexte vide : un modèle (ou un copier-coller) retire souvent
      // l'espace de tête.
      if (c === ' ' || l === '') {
        rows.push({ kind: 'ctx', text: l.slice(1), old: oldNo++, new: newNo++ });
        remOld--;
        remNew--;
        if (remOld < 0 || remNew < 0) numbered = false;
        continue;
      }
      if (c === '-') {
        rows.push({ kind: 'del', text: l.slice(1), old: oldNo++ });
        if (--remOld < 0) numbered = false;
        continue;
      }
      if (c === '+') {
        rows.push({ kind: 'add', text: l.slice(1), new: newNo++ });
        if (--remNew < 0) numbered = false;
        continue;
      }
      if (c === '\\') { rows.push({ kind: 'note', text: l }); continue; }
      numbered = false;       // hunk interrompu avant son compte
      remOld = remNew = 0;
    }
    if (c === '\\') { rows.push({ kind: 'note', text: l }); continue; }
    const h = DIFF_HUNK_RE.exec(l);
    if (h) {
      oldNo = +h[1];
      newNo = +h[3];
      remOld = h[2] == null ? 1 : +h[2];
      remNew = h[4] == null ? 1 : +h[4];
      const last = rows[rows.length - 1];
      if (h[5] || (last && last.kind !== 'file')) rows.push({ kind: 'hunk', text: h[5] || '' });
      seenHunk = true;
      fileHasHunk = true;
      continue;
    }
    if (l.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.*) b\/(.*)$/.exec(l);
      openFile(m ? m[1] : '', m ? m[2] : '');
      continue;
    }
    if (file && !fileHasHunk && DIFF_META_RE.test(l)) {
      if (l.startsWith('new file mode ')) file.status = 'added';
      else if (l.startsWith('deleted file mode ')) file.status = 'deleted';
      else if (/^(?:rename|copy) from /.test(l)) file.oldPath = l.replace(/^(?:rename|copy) from /, '');
      else if (/^(?:rename|copy) to /.test(l)) file.newPath = l.replace(/^(?:rename|copy) to /, '');
      continue;
    }
    if (l.startsWith('--- ') && i + 1 < lines.length && lines[i + 1].startsWith('+++ ')) {
      // Horodatage de `diff -u` (après une tabulation) retiré ; préfixes a/ et
      // b/ retirés seulement s'ils vont par paire, comme git les écrit.
      let o = l.slice(4).replace(/\t.*$/, '');
      let n = lines[i + 1].slice(4).replace(/\t.*$/, '');
      if ((o.startsWith('a/') || o === '/dev/null') && (n.startsWith('b/') || n === '/dev/null')) {
        if (o !== '/dev/null') o = o.slice(2);
        if (n !== '/dev/null') n = n.slice(2);
      }
      if (file && !fileHasHunk) { file.oldPath = o; file.newPath = n; }
      else openFile(o, n);
      i++;
      continue;
    }
    if (/^Binary files .+ differ$/.test(l)) { rows.push({ kind: 'note', text: l, binary: true }); continue; }
    if (seenHunk && (c === '+' || c === '-' || c === ' ')) {
      // Ligne de diff au-delà du compte de son hunk : les numéros ne tiennent plus.
      numbered = false;
      rows.push({ kind: c === '+' ? 'add' : c === '-' ? 'del' : 'ctx', text: l.slice(1) });
      continue;
    }
    if (!hasHunks) {
      if (c === '+') rows.push({ kind: 'add', text: l.slice(1) });
      else if (c === '-') rows.push({ kind: 'del', text: l.slice(1) });
      else rows.push({ kind: 'ctx', text: c === ' ' ? l.slice(1) : l });
      continue;
    }
    rows.push({ kind: 'text', text: l });
  }
  for (const r of rows) {
    if (r.kind !== 'file') continue;
    if (r.oldPath === '/dev/null') { r.status = 'added'; r.name = r.newPath; }
    else if (r.newPath === '/dev/null') { r.status = 'deleted'; r.name = r.oldPath; }
    else if (r.oldPath && r.newPath && r.oldPath !== r.newPath) { r.status = r.status || 'renamed'; r.name = r.oldPath + ' → ' + r.newPath; }
    else r.name = r.newPath || r.oldPath;
  }
  const changes = rows.some(r => r.kind === 'add' || r.kind === 'del' || r.binary);
  return { rows, numbered, changes };
}

// Document srcdoc de l'iframe de préviz. html → passthrough BYTE-IDENTIQUE
// (le contenu est déjà un document ou fragment HTML, le navigateur complète) ;
// svg → enveloppé dans un document HTML minimal (un SVG nu n'est pas un
// document HTML valide pour srcdoc, et il peut porter <script> : il s'exécute,
// mais confiné dans la sandbox — c'est le contrat de la sandbox). Pure, déterministe.
function buildPreviewSrcdoc(lang, code) {
  const src = String(code == null ? '' : code);
  if (String(lang || '').toLowerCase() === 'svg') {
    return '<!DOCTYPE html><html><head><meta charset="utf-8"></head>' +
           '<body style="margin:0">' + src + '</body></html>';
  }
  return src;
}

// Décode une chaîne base64 en Uint8Array (octets bruts) pour matérialiser un
// Blob binaire côté client (cf. cascade de rendu des blocs non-text : téléchargement éphémère
// d'un bloc binaire renvoyé par un outil distant). atob existe en navigateur ;
// fonction pure, pas de dépendance DOM.
function b64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// Taille en OCTETS d'une charge base64, calculée depuis la seule longueur de la
// chaîne — sans décoder. Un zip de 100 Ko n'a pas à être matérialisé en
// Uint8Array (b64ToBytes) juste pour être compté : l'encodage base64 fait
// 4 caractères pour 3 octets, et le padding final (`=` ou `==`) dit combien
// d'octets du dernier groupe sont du remplissage.
//
// Les caractères hors alphabet (sauts de ligne d'un base64 encodé en MIME,
// espaces) sont retirés avant le calcul : les compter gonflerait la taille
// annoncée sans rien changer au fichier. Pure, QuickJS-testable.
function base64ByteLength(b64) {
  const s = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!s) return 0;
  let pad = 0;
  if (s.charAt(s.length - 1) === '=') pad++;
  if (s.charAt(s.length - 2) === '=') pad++;
  return Math.max(0, Math.floor(s.length / 4) * 3 - pad);
}

// ── js__eval : briques pures du sandbox de compute (lot L) ────────────────────
// Substrat de la primitive guest lines() : découpe un texte en lignes sur \n,
// après normalisation des fins de ligne CRLF/CR → LF. Le dernier fragment sans
// \n final est conservé (une ligne non terminée compte). Un texte vide donne
// [''] (une ligne vide), cohérent avec String.split. Pure, QuickJS-testable ;
// référence qui PIN le comportement du prélude guest lines() (réécrit en
// string pure dans tools.js, cf. piège 25 — surface guest fermée à la seule
// __miaou_text()).
function splitLines(text) {
  const s = String(text == null ? '' : text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return s.split('\n');
}

// Garde de cap d'output (lot L, §3 du brief — REFUS explicite, pas troncature).
// Mesure la longueur de la sortie marshalée depuis le guest et décide si elle
// tient sous le cap. Retourne {ok:true, len, cap} si len <= cap, sinon
// {ok:false, len, cap} : l'appelant transforme le cas ok:false en message de
// refus (« ta sortie fait N chars > cap M, réduis-la »), JAMAIS en troncature
// silencieuse. Pure, QuickJS-testable, isolée du marshaling VM.
function checkOutputCap(str, cap) {
  const len = String(str == null ? '' : str).length;
  return { ok: len <= cap, len: len, cap: cap };
}

// ── Agrégation MCP : nommage, namespaces, filtres (fonctions pures) ───────────
// Le préfixe est une VUE sur le nom canonique, jamais un stockage : tout outil
// exposé au modèle est `prefix__name`. parseToolName splitte sur le PREMIER `__`
// seulement — un toolName distant peut lui-même contenir `__`, un split naïf le
// corromprait. Pas de séparateur → préfixe vide et le nom entier en toolName.
function parseToolName(name) {
  const s = String(name || '');
  const i = s.indexOf('__');
  if (i < 0) return { serverPrefix: '', toolName: s };
  return { serverPrefix: s.slice(0, i), toolName: s.slice(i + 2) };
}

// Résout un nom d'appel vers son nom canonique d'outil INTERNE, ou null si l'outil
// n'est pas interne (→ serveur MCP distant). Le REGISTRE tranche, pas la forme du
// nom : depuis que des outils internes portent un sous-namespace (`memory__create`,
// `conv__get`, `resource__present`, lot P), parseToolName ne peut plus distinguer
// `memory__update` (interne) de `server__tool` (distant) — les deux ont un `__`.
// On accepte le nom NU (`memory__create`) comme le nom préfixé (`miaou__memory__create`) :
// dans les deux cas, on cherche le nom nu dans `tools` (registre TOOLS, entrées `{name}`).
// Pur : aucune dépendance à l'état, testable sans stub.
function resolveInternalToolName(name, tools) {
  const s = String(name || '');
  const bare = s.indexOf('miaou__') === 0 ? s.slice('miaou__'.length) : s;
  const hit = (tools || []).some(t => t && t.name === bare);
  return hit ? bare : null;
}

// Un appel part-il vers un serveur MCP DISTANT ? Même aiguillage que callTool
// (tools.js), dans le même ordre : le registre d'abord (nom nu ou préfixé
// `miaou__`), puis le préfixe `miaou`/vide d'un interne inconnu, enfin un vrai
// serveur. Le préfixe seul ne suffit pas : `js__eval` nu (que callTool exécute en
// interne) donnait le préfixe `js`, et api.js traitait l'outil en MCP — vidage
// anticipé de la file d'acks avant que l'ack du handler y soit, puis
// enrichissement posé sur l'ack de l'outil PRÉCÉDENT du tour.
function isRemoteToolCall(name, tools) {
  if (resolveInternalToolName(name, tools) != null) return false;
  const p = parseToolName(name).serverPrefix;
  return p !== '' && p !== 'miaou';
}

// Regroupe une liste d'outils canoniques par namespace. Le namespace est formé de
// TOUS les segments sauf le dernier ; le bareName est uniquement le dernier segment.
// Ex : `bench__djeyl__echo` → namespace=`bench__djeyl`, bareName=`echo`.
// Projection pure : rien n'est stocké, le sous-drawer dérive l'affichage.
// Retourne [{ namespace, tools: [{ bareName, def }] }] dans l'ordre d'apparition.
function groupByNamespace(tools) {
  const order = [];
  const map = {};
  for (const def of (tools || [])) {
    const segs = String(def.name || '').split('__').filter(Boolean);
    const bareName = segs.length > 1 ? segs[segs.length - 1] : (segs[0] || '');
    const nsKey = segs.length > 1 ? segs.slice(0, -1).join('__') : '';
    const ns = nsKey || 'miaou';
    if (!map[ns]) { map[ns] = []; order.push(ns); }
    map[ns].push({ bareName, def });
  }
  return order.map(ns => ({ namespace: ns, tools: map[ns] }));
}

// Valide le `name` local d'un serveur MCP (devient le préfixe d'outil envoyé au
// modèle). Charset contraint, pas d'espace, pas de `__` (réservé au séparateur),
// `miaou` interdit (anti-usurpation des outils internes), unicité. Retourne une
// chaîne d'erreur (français) ou null si valide.
function validateMcpServerName(name, existingNames) {
  const n = String(name || '').trim();
  if (!n) return 'Nom requis.';
  if (n === 'miaou') return 'Le nom « miaou » est réservé aux outils internes.';
  if (n.indexOf('__') >= 0) return 'Le nom ne peut pas contenir « __ » (séparateur réservé).';
  if (!/^[a-zA-Z0-9_-]+$/.test(n)) return 'Caractères autorisés : lettres, chiffres, tiret, underscore.';
  if (Array.isArray(existingNames) && existingNames.indexOf(n) >= 0) return 'Ce nom est déjà utilisé.';
  return null;
}

// Normalise une URL de serveur MCP pour la COMPARAISON d'identité (jamais pour
// l'appel réseau, qui garde l'URL saisie telle quelle) : trim, casse ignorée,
// slash final retiré. Volontairement doux — on ne cherche pas l'équivalence
// d'hôtes (127.0.0.1 vs localhost) ni la normalisation de port par défaut, qui
// seraient de la devinette sur des déploiements qu'on ne connaît pas.
function mcpUrlIdentity(url) {
  return String(url || '').trim().toLowerCase().replace(/\/+$/, '');
}

// Décide quels serveurs MCP CONFIGURÉS AU BUILD méritent d'être seedés dans un
// parc existant. Pure : les deux arguments sont des tableaux déjà normalisés,
// le retour est le sous-ensemble à insérer, dans l'ordre reçu.
//
// Un candidat est écarté s'il a un équivalent existant PAR NOM (le nom est le
// préfixe d'outil, donc la clé d'identité du parc) ou PAR URL (au sens doux
// ci-dessus) : on ne veut ni doublonner un serveur que l'utilisateur a déjà
// ajouté à la main sous un autre nom, ni réserver deux fois le même préfixe.
// Les candidats sont aussi dédupliqués ENTRE EUX : deux entrées de config qui
// collident ne doivent pas produire deux cartes (la seconde échouerait de toute
// façon à l'upsert, silencieusement).
//
// Un nom invalide (charset, `__`, `miaou` réservé) est écarté : une carte au
// préfixe cassé vaut moins que pas de carte. Une URL vide aussi.
function mcpSeedCandidates(configured, existing) {
  const names = [];
  const urls = [];
  (Array.isArray(existing) ? existing : []).forEach(function (s) {
    if (s && s.name) names.push(String(s.name).trim());
    if (s && s.url) urls.push(mcpUrlIdentity(s.url));
  });
  const out = [];
  (Array.isArray(configured) ? configured : []).forEach(function (c) {
    if (!c || !c.url) return;
    if (validateMcpServerName(c.name, names)) return;
    const u = mcpUrlIdentity(c.url);
    if (urls.indexOf(u) >= 0) return;
    names.push(String(c.name).trim());
    urls.push(u);
    out.push(c);
  });
  return out;
}

// Lit la sentinelle du seed de build (`miaou-mcp-seeded`) : la liste des
// serveurs de config déjà traités, `[{ name, url }]`. Absente, illisible, ou
// valant le drapeau `'1'` d'avant les serveurs multiples → liste vide : le
// drapeau ne disait pas QUELS serveurs il couvrait (cf. storage.js).
function parseMcpSeededSentinel(raw) {
  if (raw == null || raw === '1') return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter(function (r) { return r && typeof r === 'object'; })
      .map(function (r) { return { name: String(r.name || '').trim(), url: mcpUrlIdentity(r.url) }; });
  } catch (e) { return []; }
}

// Plan du seed de build. Pure : `configured` (entrées de config.jsonc),
// `existing` (cartes en place), `seeded` (sentinelle déjà parsée). Rend
// `{ insert, seeded }` — les cartes à ajouter, et la sentinelle à écrire.
//
// Une entrée de config déjà traitée (même nom OU même URL qu'une entrée de la
// sentinelle) est ignorée, qu'elle ait une carte ou non : c'est ce qui empêche
// une carte supprimée de revenir. Le nom suffit à la reconnaître même si son
// URL a changé d'un build à l'autre (pas de propagation, cf. storage.js).
// Toute entrée non traitée entre dans la sentinelle, insérée ou non : écartée
// par `mcpSeedCandidates` parce qu'un équivalent existe déjà, elle n'a pas à
// être retentée. Sauf une entrée INVALIDE (sans URL, nom refusé) : faute de
// config, pas décision — la consigner brûlerait par son URL le seed de la
// version corrigée au build suivant.
function mcpSeedPlan(configured, existing, seeded) {
  const done = Array.isArray(seeded) ? seeded.slice() : [];
  const pending = (Array.isArray(configured) ? configured : []).filter(function (c) {
    if (!c || !c.url || validateMcpServerName(c.name, null)) return false;
    const n = String(c.name || '').trim();
    const u = mcpUrlIdentity(c.url);
    return !done.some(function (r) { return (n && r.name === n) || (u && r.url === u); });
  });
  pending.forEach(function (c) {
    done.push({ name: String(c.name || '').trim(), url: mcpUrlIdentity(c.url) });
  });
  return { insert: mcpSeedCandidates(pending, existing), seeded: done };
}

// Lit la sentinelle du seed des serveurs API (`miaou-api-seeded`). À la
// différence de son homologue MCP, l'ABSENCE rend `null` et non une liste vide :
// `apiSeedPlan` en tire « première rencontre du seed », qui ne se traite pas
// comme une liste vide chez une installation existante. Illisible → liste vide.
function parseApiSeededSentinel(raw) {
  if (raw == null) return null;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter(function (r) { return r && typeof r === 'object'; })
      .map(function (r) { return { name: String(r.name || '').trim(), url: mcpUrlIdentity(r.url) }; });
  } catch (e) { return []; }
}

// Plan du seed des serveurs API de build. Pure : `configured` (entrées de
// config.jsonc, `legacy` sur la paire historique `api_url`/`api_model`),
// `existing` (cartes en place), `seeded` (sentinelle parsée, `null` si
// absente), `fresh` (aucun tableau de serveurs n'existait). Rend
// `{ insert, seeded }`, comme `mcpSeedPlan`, dont il reprend la mécanique :
// une entrée déjà traitée (même nom OU même URL qu'une entrée de la
// sentinelle) est ignorée, toute entrée valide rencontrée entre dans la
// sentinelle, insérée ou non ; une entrée sans URL n'y entre pas (faute de
// config, pas décision).
//
// Deux différences, qui tiennent au parc API :
// - l'équivalence avec une carte existante se juge à l'URL SEULE (identité de
//   `mcpUrlIdentity`). Le nom d'une carte API n'est qu'un libellé, ni unique
//   ni clef de quoi que ce soit : un utilisateur qui a déjà une carte vers
//   cette URL, sous n'importe quel nom, n'en reçoit pas une seconde ;
// - sans sentinelle sur une installation EXISTANTE, l'entrée `legacy` est
//   consignée sans être insérée : la migration des champs plats l'a déjà
//   consommée (elle créait « Par défaut » depuis `api_url`), et la réinsérer
//   ferait revenir une carte supprimée ou dont l'URL a été corrigée. Les
//   entrées du tableau `api_servers`, elles, n'ont jamais été vues : traitées
//   normalement.
function apiSeedPlan(configured, existing, seeded, fresh) {
  const inheritLegacy = seeded == null && !fresh;
  const done = Array.isArray(seeded) ? seeded.slice() : [];
  const urls = [];
  (Array.isArray(existing) ? existing : []).forEach(function (s) {
    if (s && s.url) urls.push(mcpUrlIdentity(s.url));
  });
  const insert = [];
  (Array.isArray(configured) ? configured : []).forEach(function (c) {
    if (!c || !String(c.url || '').trim()) return;
    const n = String(c.name || '').trim();
    const u = mcpUrlIdentity(c.url);
    if (done.some(function (r) { return (n && r.name === n) || r.url === u; })) return;
    done.push({ name: n, url: u });
    if (inheritLegacy && c.legacy) return;
    if (urls.indexOf(u) >= 0) return;
    urls.push(u);
    insert.push(c);
  });
  return { insert: insert, seeded: done };
}

// Filtre les outils d'un serveur au moment du merge. allowlist/denylist
// portent sur le nom NU de l'outil (tel que renvoyé par tools/list, avant préfixe).
// denylist gagne en cas de conflit ; allowlist vide → tout passe ; denylist retire.
// Fonction pure : reçoit les listes déjà normalisées en tableaux de noms nus.
function filterMcpTools(tools, allowlist, denylist) {
  const allow = Array.isArray(allowlist) ? allowlist.filter(Boolean) : [];
  const deny  = Array.isArray(denylist)  ? denylist.filter(Boolean)  : [];
  function matchesValue(bare, v) {
    if (v.indexOf('*') >= 0) {
      const re = new RegExp('^' + v.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
      const parts = bare.split('__');
      return parts.some((_, i) => re.test(parts.slice(i).join('__')));
    }
    return bare === v || bare.endsWith('__' + v);
  }
  function matches(bare, list) {
    return list.some(v => matchesValue(bare, v));
  }
  return (tools || []).filter(t => {
    const bare = t && t.name;
    if (matches(bare, deny)) return false;            // denylist gagne
    if (allow.length && !matches(bare, allow)) return false;
    return true;
  });
}

// Normalise un champ texte de filtre (saisi en CSV/lignes) en tableau de noms nus.
function parseToolFilterList(raw) {
  return String(raw || '')
    .split(/[\n,]+/)
    .map(s => s.trim())
    .filter(Boolean);
}

// ── Horodatages des messages ─────────────────────────────────────────────────

const SHOW_YEAR_AFTER_DAYS = 183; // ≈ 6 mois ; augmenter à 365 pour 12 mois

const FR_DAYS_ABBR = ['dim','lun','mar','mer','jeu','ven','sam'];
const FR_DAYS_FULL = ['dimanche','lundi','mardi','mercredi','jeudi','vendredi','samedi'];
const FR_MONTHS_FULL = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];

// Formate HH:MM à partir d'un objet Date, sans Intl (deterministe, testable sous QuickJS).
function _tsHHMM(d) {
  const h = d.getHours(), m = d.getMinutes();
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}

// Minuit local (DST-safe) : new Date(y,m,d) évite les soustractions brutes d'epoch.
function _startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// Horodatage court par tiers calendaires (brief C). `now` est injecté (epoch ms)
// pour être testable de façon déterministe sous QuickJS. Renvoie '' si ts est absent.
// - même jour calendaire → "08:54"
// - veille               → "hier à 17:28"
// - récent (< SHOW_YEAR_AFTER_DAYS) → "mar 25/09 à 14:30"
// - ancien               → "mar 25/09/2023 à 14:30"
// "Hier" est un écart calendaire (minuit/minuit), pas une fenêtre glissante de 24h.
function formatMessageTime(ts, now) {
  if (!ts || !now) return '';
  const d = new Date(ts);
  const n = new Date(now);
  const startOfToday = _startOfDay(n);
  const startOfYesterday = startOfToday - 86400000;
  const hhmm = _tsHHMM(d);
  if (ts >= startOfToday) return hhmm;
  if (ts >= startOfYesterday) return 'hier à ' + hhmm;
  const startOfMsgDay = _startOfDay(d);
  const daysDiff = Math.floor((startOfToday - startOfMsgDay) / 86400000);
  const dayName = FR_DAYS_ABBR[d.getDay()];
  const dd = (d.getDate() < 10 ? '0' : '') + d.getDate();
  const mm = (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
  if (daysDiff >= SHOW_YEAR_AFTER_DAYS) {
    return dayName + ' ' + dd + '/' + mm + '/' + d.getFullYear() + ' à ' + hhmm;
  }
  return dayName + ' ' + dd + '/' + mm + ' à ' + hhmm;
}

// Date relative, sans composante horaire. `now` injecté (epoch ms) pour QuickJS.
// Tiers : aujourd'hui / hier / avant-hier / "3 mars" / "12 janvier 2024".
// Math.round (pas floor) : traversée DST spring/autumn → écart réel 23h ou 25h,
// round absorbe le ±1h et donne l'écart calendaire exact.
function formatDateRelative(ts, now) {
  if (!ts || !now) return '';
  const d = new Date(ts);
  const n = new Date(now);
  const daysDiff = Math.round((_startOfDay(n) - _startOfDay(d)) / 86400000);
  if (daysDiff <= 0) return "aujourd'hui";
  if (daysDiff === 1) return 'hier';
  if (daysDiff === 2) return 'avant-hier';
  const day = d.getDate();
  const month = FR_MONTHS_FULL[d.getMonth()];
  if (daysDiff >= SHOW_YEAR_AFTER_DAYS) return day + ' ' + month + ' ' + d.getFullYear();
  return day + ' ' + month;
}

// Palier calendaire d'un ts par rapport à `now` (both epoch ms), partagé par
// sectionFor (en-tête de section sidebar) et relativeWhen (libellé de date) —
// un seul calcul des bornes today/hier/7j/30j, formatages distincts au-dessus.
// `now` injecté pour QuickJS. Découpage CALENDAIRE (via _startOfDay), pas une
// fenêtre glissante de 24 h. Retourne { bucket, startOfToday, day, daysAgo } où
// bucket ∈ 'today'|'yesterday'|'week'|'month'|'older' et daysAgo = nombre de
// jours calendaires écoulés (0 = aujourd'hui), utile aux libellés « il y a N j ».
function calendarBucket(ts, now) {
  const day = 86400000;
  const startOfToday = _startOfDay(new Date(now));
  if (!ts) return { bucket: 'older', startOfToday, day, daysAgo: Infinity };
  let bucket;
  if (ts >= startOfToday) bucket = 'today';
  else if (ts >= startOfToday - day) bucket = 'yesterday';
  else if (ts >= startOfToday - 7 * day) bucket = 'week';
  else if (ts >= startOfToday - 30 * day) bucket = 'month';
  else bucket = 'older';
  const daysAgo = Math.floor((startOfToday - ts) / day) + 1;
  return { bucket, startOfToday, day, daysAgo };
}

// Horodatage complet en français pour les tooltips de la sidebar (brief Cter).
// Ex : "jeudi 26 juin 2026 à 14:30". Toujours avec l'année.
function formatFullDateFr(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return FR_DAYS_FULL[d.getDay()] + ' ' + d.getDate() + ' ' +
    FR_MONTHS_FULL[d.getMonth()] + ' ' + d.getFullYear() + ' à ' + _tsHHMM(d);
}

// Horodatage déterministe YYYY-MM-DD (heure locale), sans Intl/toLocale, pour
// les noms de fichiers d'export (brief G).
function exportDateStamp(now) {
  const d = new Date(now);
  const mm = (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
  const dd = (d.getDate() < 10 ? '0' : '') + d.getDate();
  return d.getFullYear() + '-' + mm + '-' + dd;
}

// Variante avec heure : YYYY-MM-DD-HHMM (heure locale), pour le nom de fichier
// de l'export global (exportAllData) — même logique de pad qu'exportDateStamp,
// pas de dé-duplication d'un pad inline dans main.js.
function exportDateTimeStamp(now) {
  const d = new Date(now);
  const p = n => (n < 10 ? '0' : '') + n;
  return exportDateStamp(now) + '-' + p(d.getHours()) + p(d.getMinutes());
}

// Horodatage déterministe dd/mm/yyyy (heure locale) pour l'affichage dans
// l'export HTML standalone (.export-meta) — distinct de exportDateStamp
// (YYYY-MM-DD, réservé au nom de fichier).
function exportDateDisplay(now) {
  const d = new Date(now);
  const mm = (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
  const dd = (d.getDate() < 10 ? '0' : '') + d.getDate();
  return dd + '/' + mm + '/' + d.getFullYear();
}

// ── Reconstruction du payload API depuis currentThread ───────────────────────

// Offset de zone locale au format ISO 8601 (+HH:MM / -HH:MM / Z), sans Intl :
// `getTimezoneOffset()` rend des MINUTES À SOUSTRAIRE de l'heure locale pour
// obtenir UTC — le signe est donc INVERSÉ par rapport à la notation ISO
// (Europe/Paris en été : offset -120, notation +02:00).
function isoOffset(d) {
  const off = -d.getTimezoneOffset();
  if (off === 0) return 'Z';
  const sign = off < 0 ? '-' : '+';
  const abs = Math.abs(off);
  const h = Math.floor(abs / 60), m = abs % 60;
  return sign + (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}

// Horodatage ISO 8601 en heure LOCALE avec offset explicite (2026-06-26T14:30+02:00).
// Distinct de `Date#toISOString` (qui normalise en UTC) : on garde l'heure du
// mur, celle que l'utilisateur a vécue, et l'offset dit dans quel référentiel
// elle se lit.
function isoLocalStamp(ts) {
  const d = new Date(ts);
  const p = n => (n < 10 ? '0' : '') + n;
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
    'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + isoOffset(d);
}

// Préfixe d'horodatage absolu pour les résultats d'outils réinjectés cross-turn.
// La valeur est figée à l'instant de l'appel ; le modèle en infère l'ancienneté
// via le "now" déjà présent dans <miaou_context>. NE PAS recalculer à chaque
// envoi (mutation → busterait le KV cache de tout le préfixe history).
//
// Format ISO 8601 avec offset, PAS la date française de `formatFullDateFr` : ce
// préfixe est un canal machine→machine (jamais affiché à l'utilisateur), et un
// horodatage sans zone y est un piège actif. Le corps du résultat vient d'un
// outil quelconque et peut porter ses propres heures dans un TOUT AUTRE
// référentiel (cas payé : un MCP météo renvoyant de l'UTC, préfixé d'une heure
// locale muette → le modèle mélangeait les deux). L'offset rend le préfixe
// auto-descriptif, sans dépendre du `now` de <miaou_context> ni d'une doctrine
// qui demanderait au modèle de deviner.
function stampTs(ts, result) {
  var s = result != null ? String(result) : '';
  if (!ts) return s;
  return '[Résultat du ' + isoLocalStamp(ts) + ']\n' + s;
}

// ── Export Markdown : traces d'appels d'outils ───────────────────────────────
// Seuils de troncature pour l'export (lisibilité du .md, pas de limite côté
// modèle/stockage — ceux-ci restent intacts en mémoire et en storage).
const EXPORT_ARGS_MAX = 300;
const EXPORT_RESULT_MAX = 300;
const EXPORT_RESNAME_MAX = 60;

// Résumé lisible des ressources d'entrée d'un ack js_eval (lot L-2). PUR (testé
// QuickJS), partagé par le libellé live du thread (ACK_KINDS.js_eval, acks.js) et
// par les deux formats d'export — une seule formule, jamais réécrite localement.
//
// À UNE clé, on rend le handle NU : c'est le cas majoritaire (interroger un seul
// gros fichier reste l'usage dominant), et l'y noyer sous une énumération
// « 1 ressource (a) » alourdirait la ligne sans rien apprendre. Au-delà, c'est le
// NOMBRE et les CLÉS qui informent — les handles bruts (res_a1b2c3…) n'ont aucune
// valeur de lecture pour un humain, alors que les clés portent l'intention du
// modèle. Le détail clé=handle reste disponible dans les exports, qui l'énumèrent.
// « Cet appel js__eval n'avait AUCUNE ressource en entrée » — distinct de « ses
// entrées sont inconnues » (ack ancien/tronqué, non-objet), que
// jsEvalHandlesSummary continue de rendre par `?`. Les deux se ressemblent en
// structure mais disent le contraire au lecteur : le calcul pur est un mode
// d'usage normal depuis l'ouverture de js__eval sans entrée, pas une dégradation.
// Prédicat UNIQUE, partagé par le libellé de thread (ui.js) et les deux exports —
// jamais un `!Object.keys(...).length` réécrit sur place.
function jsEvalHasNoInputs(inputHandles) {
  if (inputHandles == null) return true;
  if (typeof inputHandles !== 'object') return false;   // forme inattendue = inconnue, pas « aucune »
  return Object.keys(inputHandles).length === 0;
}

function jsEvalHandlesSummary(inputHandles) {
  if (!inputHandles || typeof inputHandles !== 'object') return '?';
  const keys = Object.keys(inputHandles);
  if (keys.length === 0) return '?';
  if (keys.length === 1) return String(inputHandles[keys[0]] || '?');
  return keys.length + ' ressources (' + keys.join(', ') + ')';
}

function _truncMd(s, max) {
  s = s == null ? '' : String(s);
  // Un contenu multiligne dans un code span `...` inline casse le rendu
  // Markdown (les backticks ne s'étendent pas sur plusieurs lignes) : on
  // rend les sauts de ligne visibles au lieu de les laisser tels quels.
  s = s.replace(/\r\n/g, '\\n').replace(/\n/g, '\\n').replace(/\r/g, '\\n');
  // Un backtick dans le contenu fermerait prématurément le code span inline
  // (tous les call-sites enveloppent le retour dans `...`) : neutralisé par
  // une apostrophe courbe, visuellement proche, sans risque de collision.
  s = s.replace(/`/g, '´');
  return s.length > max ? s.slice(0, max) + '...' : s;
}

// Libellé d'un ack `user_question` (ask_confirmation, AZ-0), partagé par le
// fil (ACK_KINDS, acks.js) et les deux exports. En attente (`pending`, drapeau
// volatil de l'appel en vol), « Question » seul : la réponse provisoire posée
// pour un rechargement (`reloaded`) n'est pas encore vraie. Texte affiché :
// insécable devant les deux-points. Pur.
const USER_QUESTION_ANSWER_LABELS = {
  yes: 'réponse\u00a0: oui',
  no: 'réponse\u00a0: non',
  text: 'réponse libre',
  stopped: 'abandonnée',
  reloaded: 'restée sans réponse',
};
function userQuestionAckLabel(m) {
  const a = m && !m.pending && Object.prototype.hasOwnProperty.call(USER_QUESTION_ANSWER_LABELS, m.answer)
    ? USER_QUESTION_ANSWER_LABELS[m.answer] : '';
  return 'Question' + (a ? ' · ' + a : '');
}

// Issue d'une proposition de souvenir, pour les exports : le résultat de l'outil
// y dit encore qu'elle attend. Texte fixe. Pure.
function memoryProposalExportText(m) {
  return { accepted: 'Proposition acceptée par l\'utilisateur', refused: 'Proposition refusée par l\'utilisateur' }[m && m.proposalState] || '';
}

// Représentation textuelle d'un appel d'outil pour l'export (un seul ack,
// déjà enrichi : args/result présents). `m.name` peut être préfixé
// (`miaou__memory__create`) ou breadcrumb distant (`server__tool`) — affiché tel quel.
function _formatToolCallMd(m) {
  const lines = [];
  const head = m.intent ? '`' + m.name + '` — ' + m.intent : '`' + m.name + '`';
  lines.push(head);
  if (m.allAccepted === true) lines.push('   Exécuté sans question (mode « Tout accepter »)');
  if (m.localRestore && m.localRestore.state === 'undone' && typeof localRestoreDoneText === 'function') {
    lines.push('   Défait par l\'utilisateur (' + localRestoreDoneText(m.localRestore).replace(/^défait · /, '') + ')');
  }
  if (m.libraryRestore && m.libraryRestore.state === 'undone') lines.push('   Défait par l\'utilisateur');
  if (memoryProposalExportText(m)) lines.push('   ' + memoryProposalExportText(m));
  if (m.args != null) lines.push('   Arguments : `' + _truncMd(JSON.stringify(m.args), EXPORT_ARGS_MAX) + '`');
  if (ackIsError(m)) {
    lines.push('   Résultat (erreur) : `' + _truncMd(m.result, EXPORT_RESULT_MAX) + '`');
  } else if (m.result != null) {
    lines.push('   Résultat : `' + _truncMd(m.result, EXPORT_RESULT_MAX) + '`');
  }
  // Question à l'utilisateur (AZ-0) : la question et la réponse libre EN
  // ENTIER — les Arguments et le Résultat ci-dessus sont tronqués, une question
  // longue y serait coupée.
  if (m.kind === 'user_question') {
    lines.push('   ' + userQuestionAckLabel(m));
    if (m.question) lines.push('   Question\u00a0: ' + String(m.question).replace(/\r?\n/g, ' '));
    if (m.answer === 'text' && m.answerText) lines.push('   Réponse libre\u00a0: «\u00a0' + String(m.answerText).replace(/\r?\n/g, ' ') + '\u00a0»');
  }
  if (m.kind === 'resource_presented') {
    const name = _truncMd(m.resourceName || m.id || '?', EXPORT_RESNAME_MAX);
    lines.push('   Ressource présentée automatiquement : `' + name + '`' +
      (m.mime ? ' (' + m.mime + ')' : '') + ' — non incluse dans cet export');
  }
  // js__eval (lot L) : le code exécuté est capté dans l'ack (champ `code`),
  // rendu ici COMPLET (non tronqué comme les args) dans un fence — c'est la
  // seule trace du code, invisible dans le thread live (brief §3). `inputHandles`
  // et `outLen` donnent le contexte (sur quoi, taille du résultat).
  //
  // Lot L-2 : les entrées sont ÉNUMÉRÉES clé par clé (et non résumées comme dans
  // le thread live) — un export est une archive, le lecteur doit pouvoir savoir
  // quel handle portait quelle clé du code qui suit. Clé et handle sont tronqués
  // SÉPARÉMENT : le modèle contrôle les deux textes, une clé absurdement longue
  // ne doit pas manger la ligne.
  if (m.kind === 'js_eval' && m.code != null) {
    const inH = m.inputHandles;
    const entries = inH && typeof inH === 'object' ? Object.keys(inH) : [];
    const handlesTxt = entries.length
      ? entries.map(k => _truncMd(k, EXPORT_RESNAME_MAX) + '=' +
          _truncMd(String(inH[k] || '?'), EXPORT_RESNAME_MAX)).join(', ')
      : '?';
    // Calcul pur : pas de ligne « Entrées », qui n'aurait rien à énumérer. Le
    // lecteur d'archive doit lire « aucune ressource », pas un `?` qui laisse
    // croire à une information perdue (prédicat partagé, jamais réécrit ici).
    lines.push(jsEvalHasNoInputs(inH)
      ? '   Entrées : aucune (calcul pur)' + (m.outLen != null ? ' — sortie ' + m.outLen + ' car.' : '')
      : '   Entrées : `' + handlesTxt + '`' +
        (m.outLen != null ? ' — sortie ' + m.outLen + ' car.' : ''));
    lines.push('   Code exécuté :');
    lines.push('   ```js');
    String(m.code).split('\n').forEach(cl => lines.push('   ' + cl));
    lines.push('   ```');
  }
  return lines;
}

// Bloc Markdown (blockquote) pour un groupe d'acks enrichis d'un même tour.
// Un seul appel → "Outil appelé :" ; plusieurs → "n outils appelés :" en liste
// numérotée — compteur en toutes lettres, JAMAIS entre parenthèses (même formule
// que le summary de l'export HTML, cf. formatToolAcksHtml).
const EXPORT_GOAL_MAX = 120;
function formatToolAcksMd(acks) {
  if (!acks || !acks.length) return '';
  const lines = [];
  if (acks.length === 1) {
    const inner = _formatToolCallMd(acks[0]);
    lines.push('> **Outil appelé :** ' + inner[0]);
    for (let i = 1; i < inner.length; i++) lines.push('>    ' + inner[i]);
  } else {
    lines.push('> **' + acks.length + ' outils appelés :**');
    // Buts de la suite d'appels (lot AW) : une ligne en italique avant les
    // appels de chaque but, mêmes segments que le fil (ackGoalSegments, qui
    // impose l'ordre d'affichage). Sans but, l'ordre reçu, comme avant.
    const segs = ackGoalSegments(acks);
    const groups = segs.some(sg => sg.goal) ? segs : [{ goal: null, acks }];
    let idx = 0;
    for (const sg of groups) {
      if (sg.goal) lines.push('> *But : ' + _truncMd(sg.goal, EXPORT_GOAL_MAX).replace(/[*_]/g, '') + '*');
      for (const m of sg.acks) {
        const inner = _formatToolCallMd(m);
        lines.push('> ' + (++idx) + '. ' + inner[0]);
        for (let i = 1; i < inner.length; i++) lines.push('>    ' + inner[i]);
      }
    }
  }
  // Saut de ligne forcé (2 espaces de fin) sur chaque ligne sauf la dernière :
  // sans ça, des lignes "> " consécutives sans paragraphe vide entre elles
  // sont fusionnées par le parser Markdown (intent et "Arguments" collés sur
  // la même ligne rendue).
  return lines.map((l, i) => i < lines.length - 1 ? l + '  ' : l).join('\n');
}

// Représentation HTML d'un appel d'outil pour l'export standalone (brief G,
// Même politique que _formatToolCallMd (troncature, resource_presented
// nom+mime sans binaire) mais en <li> HTML. escHtml systématique : m.name,
// m.intent, args JSON et result sont des chaînes d'origine modèle/outil —
// seul chemin string→HTML de l'export (cf. CLAUDE.md, piège dédié).
function _formatToolCallHtml(m) {
  const lines = [];
  const head = m.intent
    ? '<code>' + escHtml(m.name) + '</code> — ' + escHtml(m.intent)
    : '<code>' + escHtml(m.name) + '</code>';
  lines.push(ackIsError(m) ? '<span class="ack-head-error">' + head + '</span>' : head);
  // Texte fixe, rien d'origine modèle ou outil (piège 21).
  if (m.allAccepted === true) lines.push('<br><span class="ack-all-accepted">tout accepté</span> exécuté sans question (mode « Tout accepter »)');
  // Bilan fixe (des nombres), rien d'origine modèle ou outil (piège 21).
  if (m.localRestore && m.localRestore.state === 'undone' && typeof localRestoreDoneText === 'function') {
    lines.push('<br>Défait par l\'utilisateur (' + escHtml(localRestoreDoneText(m.localRestore).replace(/^défait · /, '')) + ')');
  }
  if (m.libraryRestore && m.libraryRestore.state === 'undone') lines.push('<br>Défait par l\'utilisateur');
  if (memoryProposalExportText(m)) lines.push('<br>' + memoryProposalExportText(m));   // texte fixe (piège 21)
  if (m.args != null) {
    lines.push('<br>Arguments : <code>' + escHtml(_truncMd(JSON.stringify(m.args), EXPORT_ARGS_MAX)) + '</code>');
  }
  if (ackIsError(m)) {
    lines.push('<br>Résultat (erreur) : <code>' + escHtml(_truncMd(m.result, EXPORT_RESULT_MAX)) + '</code>');
  } else if (m.result != null) {
    lines.push('<br>Résultat : <code>' + escHtml(_truncMd(m.result, EXPORT_RESULT_MAX)) + '</code>');
  }
  // Question à l'utilisateur (AZ-0) : en entier, comme en Markdown. Question
  // d'origine modèle, réponse d'origine utilisateur : escHtml (piège 21).
  if (m.kind === 'user_question') {
    lines.push('<br>' + escHtml(userQuestionAckLabel(m)));
    if (m.question) lines.push('<br>Question\u00a0:<blockquote class="ack-question">' + escHtml(String(m.question)) + '</blockquote>');
    if (m.answer === 'text' && m.answerText) {
      lines.push('Réponse libre\u00a0:<blockquote class="ack-question">' + escHtml(String(m.answerText)) + '</blockquote>');
    }
  }
  if (m.kind === 'resource_presented') {
    const name = escHtml(_truncMd(m.resourceName || m.id || '?', EXPORT_RESNAME_MAX));
    lines.push('<br>Ressource présentée automatiquement : <code>' + name + '</code>' +
      (m.mime ? ' (' + escHtml(m.mime) + ')' : '') + ' — non incluse dans cet export');
  }
  // js__eval (lot L) : `code` et les entrées sont d'origine MODÈLE → escHtml
  // impératif (piège 21, cette fonction est l'unique chemin string→HTML à
  // risque de l'export). Code rendu COMPLET dans un <pre> (seule trace du code,
  // absent du thread live, brief §3), pas tronqué contrairement aux args.
  //
  // Lot L-2 : l'énumération des entrées ouvre un chemin d'échappement de PLUS —
  // les CLÉS aussi sont écrites par le modèle, pas seulement les handles. Chaque
  // fragment passe par escHtml INDIVIDUELLEMENT (jamais une concaténation
  // échappée après coup, qui laisserait passer un séparateur injecté).
  if (m.kind === 'js_eval' && m.code != null) {
    const inH = m.inputHandles;
    const entries = inH && typeof inH === 'object' ? Object.keys(inH) : [];
    const handlesTxt = entries.length
      ? entries.map(k => escHtml(_truncMd(k, EXPORT_RESNAME_MAX)) + '=' +
          escHtml(_truncMd(String(inH[k] || '?'), EXPORT_RESNAME_MAX))).join(', ')
      : '?';
    // Calcul pur : même traitement qu'en Markdown. Texte FIXE (aucun fragment
    // d'origine modèle), donc rien à échapper ici — l'exigence escHtml du piège 21
    // porte sur les clés/handles énumérés, qui sont justement absents dans ce cas.
    lines.push(jsEvalHasNoInputs(inH)
      ? '<br>Entrées : aucune (calcul pur)' +
        (m.outLen != null ? ' — sortie ' + escHtml(String(m.outLen)) + ' car.' : '')
      : '<br>Entrées : <code>' + handlesTxt + '</code>' +
        (m.outLen != null ? ' — sortie ' + escHtml(String(m.outLen)) + ' car.' : ''));
    lines.push('<br>Code exécuté :<pre class="tool-ack-code"><code>' + escHtml(String(m.code)) + '</code></pre>');
  }
  return lines.join('');
}

// Icône générique (clé plate) pour la preview repliée d'un ack dans l'export —
// une seule icône pour tous les kinds (pas de dépendance à ACK_KINDS, défini
// dans acks.js, hors de portée depuis utils.js — cf. CLAUDE.md, frontière de
// fichiers du test runner).
const EXPORT_ACK_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';

// Ligne de preview d'un ack, visible tant que le <details> est replié — imite
// .tool-ack du thread live (bordure + icône + intent), sans la richesse
// interactive (undo/expand) hors de propos pour un export figé. Fallback sur
// le nom d'outil si m.intent est absent.
function _formatToolCallPreviewHtml(m) {
  const text = m.intent ? escHtml(m.intent) : '<code>' + escHtml(m.name) + '</code>';
  const cls = (ackIsError(m) ? 'tool-ack-preview ack-error' : 'tool-ack-preview') + (m.allAccepted === true ? ' ack-danger' : '');
  return '<div class="' + cls + '"><span class="ack-icon">' + EXPORT_ACK_ICON + '</span>' +
    '<span class="ack-label">' + text + '</span>' +
    (m.allAccepted === true ? '<span class="ack-all-accepted">tout accepté</span>' : '') + '</div>';
}

// Compteur local (sœur de _mermaidUid, ui.js) — ids de groupe de radios uniques
// par appel, jamais référencé hors de cette fonction. Pas de dépendance
// cross-fichier (frontière du test runner, cf. CLAUDE.md).
let _toolTraceUid = 0;

// Bloc HTML pour un groupe d'acks enrichis d'un même tour — sœur HTML de
// formatToolAcksMd, même seuils/politique. Fermé par défaut (cohérent avec le
// reasoning, cf. brief G §10). Trois paliers (lot N, écran dégonflé en
// usage agentique → export allégé à son tour) :
//   1. replié : SEUL le compteur est visible ("n outil(s) appelé(s)").
//   2. 1er clic (<details class="tool-trace">) : liste des intents (previews).
//   3. clic sur la liste d'intents : bascule vers le détail JSON (<ul>).
//   4. clic sur le détail JSON : REVIENT à la liste d'intents (cycle, pas de
//      cul-de-sac) — <details> natif ne permettant qu'un <summary> par palier,
//      le cycle intents↔JSON est porté par une paire de radios masqués +
//      labels cliquables (:checked ~), zéro JS, fonctionne même en export
//      statique (exportInteractive: false). Fermer/rouvrir le <details>
//      externe NE réinitialise PAS ce choix (les radios, contrairement à un
//      <details> imbriqué, ne sont pas remis à zéro par le DOM) — assumé :
//      le vrai besoin était une porte de sortie cliquable, pas la remise à
//      zéro au collapse (tranché avec Julien).
function formatToolAcksHtml(acks) {
  if (!acks || !acks.length) return '';
  const n = acks.length;
  const summary = n === 1 ? '1 outil appelé' : n + ' outils appelés';
  // Buts (lot AW) : un intertitre avant les intentions de chaque but, mêmes
  // segments que le fil. Le but vient de l'étiqueteur, donc d'un modèle :
  // escHtml, comme tout ce que concatène cette fonction (piège 21).
  const segs = ackGoalSegments(acks);
  const previews = segs.some(sg => sg.goal)
    ? segs.map(sg => (sg.goal ? '<div class="tool-ack-goal">' + escHtml(sg.goal) + '</div>' : '')
        + sg.acks.map(_formatToolCallPreviewHtml).join('')).join('')
    : acks.map(_formatToolCallPreviewHtml).join('');
  let inner;
  if (n === 1) {
    inner = '<li>' + _formatToolCallHtml(acks[0]) + '</li>';
  } else {
    inner = acks.map(m => '<li>' + _formatToolCallHtml(m) + '</li>').join('');
  }
  const uid = 'tt' + (++_toolTraceUid) + Math.random().toString(36).slice(2, 8);
  const radioName = 'ttr' + uid;
  const idIntents = 'tti' + uid;
  const idJson = 'ttj' + uid;
  return '<details class="tool-trace">' +
    '<summary><span class="tool-trace-summary-text">' + summary + '</span></summary>' +
    '<div class="tool-trace-toggle">' +
    '<input type="radio" class="tt-radio" name="' + radioName + '" id="' + idIntents + '" checked>' +
    '<input type="radio" class="tt-radio" name="' + radioName + '" id="' + idJson + '">' +
    '<label class="tt-view tt-view-intents" for="' + idJson + '">' +
    '<div class="tool-ack-preview-list">' + previews + '</div>' +
    '</label>' +
    '<label class="tt-view tt-view-json" for="' + idIntents + '">' +
    '<ul>' + inner + '</ul>' +
    '</label>' +
    '</div>' +
    '</details>';
}

// Sélection PURE (testée QuickJS) des acks porteurs d'une image à ré-émettre
// dans l'export HTML (lot Gbis), miroir des règles de placeToolAck (acks.js) :
//   resource_presented → lookup par record id ;
//   resource_stored    → idem (le filtre class !== 'inline' se fait APRÈS le
//                        lookup dans renderExportBody, on ne connaît pas la
//                        classe ici — comme en live) ;
//   attachment_recalled → lookup par attId (conversation-scoped), sous réserve
//                        d'`ackImageIsDisplayable` (prédicat partagé avec
//                        l'écran, cf. sa doc juste dessous).
// Le gate anti-doublon des blocs non-text du live (getPendingToolBlocks().length === 0) n'a pas
// de sens à l'export (aucune file pendante) : non transposé (cf. AUDIT-Gbis §3).
// Retourne { by: 'id' } | { by: 'attId' } | null ; le lookup cache + filtre
// image/classe reste dans renderExportBody (seul à avoir getCachedRecord*).
function exportableAckImageKey(ack) {
  const kind = ackKindOf(ack);
  if (kind === 'resource_presented' || kind === 'resource_stored') {
    return ack.id ? { by: 'id' } : null;
  }
  if (kind === 'attachment_recalled') {
    if (!ackImageIsDisplayable(ack)) return null;
    return ack.attId ? { by: 'attId' } : null;
  }
  return null;
}

// « Cette image d'ack a-t-elle sa place DANS LE FIL ? » — prédicat UNIQUE,
// partagé par les deux surfaces qui affichent une image portée par un ack :
// placeToolAck (écran, acks.js) et exportableAckImageKey (export, ci-dessus).
// Un seul prédicat exprès : deux filtres écrits séparément — l'un pour l'écran,
// l'autre pour l'export — divergeraient en silence au premier changement, et
// c'est précisément le motif des acks image du lot Gbis (une image visible en
// live, absente de l'export).
//
// Une SEULE exclusion aujourd'hui : la page de PDF rendue par docs__render_page
// (origin 'docs_render', lot V-8). C'est une DONNÉE DE TRAVAIL du modèle, pas un
// contenu de la conversation — l'utilisateur a déjà le document source, et
// l'image n'existait que pour donner à lire au modèle ce que l'extraction de
// texte ne rendait pas. L'ack reste dans le fil, avec son libellé et son bouton
// de téléchargement (ackDownloadTarget couvre déjà ce kind) : qui veut la voir
// la récupère de là. Décision Julien, 2026-08-29.
//
// DEUXIÈME ÉCHAPPATOIRE, et c'est pour ça que l'exclusion porte sur l'ORIGINE et
// pas sur le record : l'utilisateur peut demander au modèle de montrer la page,
// et `resource__present` sur l'id du record (`att_…`) la RÉAFFICHE — l'ack est
// alors `resource_presented`, qu'aucune règle n'exclut. Ce n'est pas un trou :
// c'est la distinction entre un intermédiaire de lecture (masqué par défaut) et
// un affichage explicitement demandé (mémoire
// `project_consent_gate_only_for_model_initiative` — quand l'utilisateur demande
// la chose, sa demande fait foi). Vérifié par sonde, et gardé par le verify.
//
// Ce qui reste affiché, et doit le rester : une image que le modèle est allé
// CHERCHER (fetch_url et son sous-produit resource_stored, resource__present) —
// c'est un contenu qu'on a demandé, pas un intermédiaire de lecture — et le
// rappel d'une pièce jointe que l'utilisateur avait lui-même fournie.
function ackImageIsDisplayable(ack) {
  return !(ack && ack.origin === 'docs_render');
}

// « Le rappel `ack` montre-t-il une image que la MÊME bulle affiche déjà ? » —
// prédicat UNIQUE de l'écran (placeToolAck) et de l'export (renderExportBody),
// pour la même raison qu'ackImageIsDisplayable. `earlier` : les acks de la
// bulle arrivés AVANT lui, dans l'ordre d'arrivée (state.acks du groupe à
// l'écran, pendingAcks à l'export).
//
// Le cas qui l'impose : un outil rend une image (local__read, fetch_url…),
// elle est stockée ET affichée (resource_stored), mais le modèle n'en détient
// que le handle (BINARY_DOCTRINE) ; pour la regarder il la rappelle, et le
// rappel l'affichait une seconde fois quelques lignes plus bas. Le rappel garde
// son ack, son bouton de téléchargement et sa ré-injection au modèle : seul le
// doublon VISUEL disparaît.
//
// Identité par id de record (`recordId` du rappel, `id` d'un resource_*), jamais
// par attId : un record d'outil n'en reçoit un qu'au premier rappel. Un ack
// sans `recordId` (rappel d'avant X-1d) n'est jamais jugé doublon : affiché,
// comme avant. Un ack antérieur qui n'affiche pas son image (docs_render,
// resource_stored d'un inline — jamais une image) ne compte pas. Pure.
function recallImageShownEarlier(ack, earlier) {
  if (!ack || ackKindOf(ack) !== 'attachment_recalled' || !ack.recordId) return false;
  return (earlier || []).some((a) => {
    if (!a || a === ack) return false;
    const kind = ackKindOf(a);
    if (kind === 'resource_stored' || kind === 'resource_presented') return a.id === ack.recordId;
    if (kind === 'attachment_recalled') return a.recordId === ack.recordId && ackImageIsDisplayable(a);
    return false;
  });
}

// DJB2 → base36, tronqué/paddé à exactement 9 chars [0-9a-z].
// Utilisé pour générer des tool_call_id déterministes et compatibles avec les
// backends qui imposent [a-zA-Z0-9] longueur 9 (ex. Mistral).
function _hashId9(s) {
  var h = 5381;
  for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) & 0x7fffffff;
  return h.toString(36).padStart(9, '0').substring(0, 9);
}

// Texte exploitable d'un message pour titrage/résumé (generateTitle/
// generateSummary, api.js) : `displayText` (littéral tapé, slash-skill) en
// priorité, sinon `content` — mais `content` peut être un tableau de content
// parts (tour d'attache avec image, brief A lot 2) : une concaténation
// implicite `role + ': ' + content` stringifierait maladroitement un tel
// tableau (« [object Object] »). N'extrait QUE la/les part(s) texte ; les
// images n'ont pas de représentation textuelle ici (titrage/résumé n'ont pas
// besoin de voir l'image, seulement le texte qui l'accompagne). Pure.
function messageTextForSummary(m) {
  if (m.displayText != null) return withQuotesMarkdown(m, m.displayText);   // passages cités compris (annotations.js)
  const c = m.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.filter(p => p && p.type === 'text').map(p => p.text || '').join('\n\n');
  return c || '';
}

// Extrait de secours affiché à la place d'un titre, le temps que le titrage
// aboutisse (lot AA, niveau 1). PUR. Prend le texte DÉJÀ extrait par
// messageTextForSummary : ne jamais reparser un message ici, ce serait la
// deuxième formule que le point d'écriture unique cherche à éviter.
//
// N'emprunte PAS normalizeTitle : celui-ci nettoie une sortie de MODÈLE
// (Markdown inline, guillemets de politesse) et n'a rien à retirer d'une saisie
// utilisateur, dont il abîmerait au contraire le texte (un `*` tapé exprès, un
// « … » cité). L'extrait doit RESSEMBLER à ce qui a été tapé : c'est ce qui le
// fait lire comme un tenant-lieu et non comme un titre. Même plafond (60),
// rien d'autre en commun.
function conversationSnippet(text) {
  const flat = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  if (flat.length <= 60) return flat;
  const head = flat.slice(0, 60);
  const sp = head.lastIndexOf(' ');
  // Aucun espace dans les 60 premiers caractères (URL, jeton long) : coupe sec.
  return (sp > 0 ? head.slice(0, sp) : head) + '…';
}

// Marqueur d'id public d'un tool result, exposé au modèle en tête du content
// réinjecté par expandThread (lot O). Dérivé UNIQUEMENT de l'id de
// tool_call (`_hashId9(prefix + '\x00' + k)`) → byte-stable d'un tour à l'autre :
// il agrandit le préfixe KV d'un montant constant sans l'invalider. Source
// unique côté émission (expandThread) ET côté résolution (findAckByCallId) —
// jamais réécrire ce format d'un seul côté (dérive de ciblage muette).
function formatCallMarker(id) { return '[call:' + id + ']\n'; }

// Prédicat UNIQUE « cet ack est-il RÉINJECTABLE en tool_call ? » — source de
// vérité de l'expansion, partagée par les trois sites qui décidaient jusqu'ici
// sur `args != null` nu (ouverture de groupe et agrégation dans
// enrichedAckGroups, branchement dans expandThread). Ces trois-là doivent
// répondre la MÊME chose : un groupe ouvert sur un critère et refermé sur un
// autre laisse `byStart[i]` undefined, ce qui casse plus fort que le défaut
// qu'on corrige.
//
// `name` est exigé EN PLUS de `args` parce que c'est lui, et lui seul, que
// l'expansion pose en `function.name`. Un ack qui en manque produit un
// tool_call `{id, type, function:{arguments}}` sans `name` — payload REJETÉ en
// 422 par les backends stricts, et le message `tool` correspondant réduit à son
// seul marqueur `[call:…]` (stampTs d'un result absent rend ''). Le couple
// `args`+`name` était garanti tant qu'`onEnrichLastAck` était la seule source
// des deux (il pose name/args/result/ts ENSEMBLE, à la réponse de l'outil) ;
// il ne l'est plus depuis que `markEarlyAckPending` (main.js, lot Z-2) pose
// `args` SEUL avant le round-trip, pour montrer les arguments d'un appel en
// vol. Un ack dont la réponse n'arrive jamais — abort, transport en échec —
// reste donc avec `args` orphelin et franchissait ce prédicat.
//
// Distinct d'`ackHasInspectableDetail` À DESSEIN, et les deux ne se
// contredisent pas : un appel en vol N'EST PAS réinjectable (rien à réinjecter)
// mais reste parfaitement inspectable (c'est même tout l'intérêt de la loupe
// pendant qu'un outil lent travaille). Ne pas fusionner les deux.
//
// Un ack refusé ici est élagué exactement comme un ack legacy non enrichi :
// il reste dans le thread (rendu, loupe, export) et ne part jamais sur le fil.
// Pur, testable en QuickJS.
function ackIsExpandable(m) {
  if (!m) return false;
  return m.args != null && m.name != null;
}

// Invariant de payload « tout tool_call a son résultat » : rend la liste des
// `tool_call_id` annoncés par un message assistant sans message `tool`
// correspondant. Tableau VIDE = payload sain.
//
// C'est la condition que les backends stricts vérifient, et dont la violation
// se paye en 422 sans rien dire d'utile. Deux sources l'ont violée, chacune
// bouchée à sa source — celle-ci reste le filet qui les couvre toutes :
//   - un tool_call jamais exécuté jusqu'au bout (handler en exception, abort
//     mid-tour) dont l'assistant portait quand même l'annonce (api.js, corrigé
//     en n'émettant l'assistant qu'avec les appels SERVIS) ;
//   - un ack réinjecté sans `name` (cf. ackIsExpandable), qui produisait un
//     tool_call innommable.
//
// Pure, testable en QuickJS. Utilisée comme garde de diagnostic plutôt que
// comme filtre : réparer un payload après coup masquerait la cause, alors que
// la nommer permet de la corriger là où elle naît.
function unservedToolCallIds(messages) {
  var served = {};
  var list = messages || [];
  for (var i = 0; i < list.length; i++) {
    var m = list[i];
    if (m && m.role === 'tool' && m.tool_call_id != null) served[m.tool_call_id] = true;
  }
  var missing = [];
  for (var j = 0; j < list.length; j++) {
    var a = list[j];
    if (!a || !a.tool_calls) continue;
    for (var k = 0; k < a.tool_calls.length; k++) {
      var tc = a.tool_calls[k];
      if (tc && !served[tc.id]) missing.push(tc.id);
    }
  }
  return missing;
}

// Regroupe les acks ENRICHIS de `thread` en tours [assistant+tool_calls, tool…],
// avec l'id de tool_call dérivé pour chaque ack. SOURCE UNIQUE de la logique de
// groupement/dérivation d'id, partagée par expandThread (émission) et
// findAckByCallId (résolution O-2). Pur, testable QuickJS. Chaque élément :
// { acks: [ack…], ids: [callId…], start, end, assistantText }.
// `end` est l'index (exclusif) du dernier ack du groupe dans `thread`.
function enrichedAckGroups(thread) {
  var groups = [];
  var i = 0;
  while (i < thread.length) {
    var m = thread[i];
    if (isAckRole(m.role) && ackIsExpandable(m)) {
      var grp = m.group;
      var groupAcks = [m];
      var j = i + 1;
      if (grp != null) {
        while (j < thread.length && isAckRole(thread[j].role) &&
               ackIsExpandable(thread[j]) && thread[j].group === grp) {
          groupAcks.push(thread[j]);
          j++;
        }
      }
      // Acks groupés → préfixe = valeur de `group` (source api.js, commence par
      // 'g', unique par tour). Acks « solo » legacy (sans `group`, d'avant le
      // groupement) → préfixe positionnel `solo:<start>` : `start` (index du
      // groupe dans le thread) est unique par thread, donc pas de collision
      // d'ids entre plusieurs solos d'un même fil (un préfixe 'solo' constant
      // faisait dériver LE MÊME id pour tous — tool_call_id dupliqués côté
      // payload, ciblage `findAckByCallId` sur le mauvais ack, piège 26). Ne
      // collisionne pas avec l'espace 'g…' des groupes réels. Change les ids
      // émis pour ces vieux threads legacy : marqueurs `[call:]` non persistés
      // (pas de casse de données), seul le KV cache de ces fils est invalidé une
      // fois. Source unique émission/résolution (enrichedAckGroups), piège 26a.
      var prefix = grp != null ? grp : 'solo:' + i;
      groups.push({
        acks: groupAcks,
        ids: groupAcks.map(function(_, k) { return _hashId9(prefix + '\x00' + k); }),
        start: i,
        end: j,
        assistantText: groupAcks[0].assistantText != null ? groupAcks[0].assistantText : null,
      });
      i = j;
    } else {
      i++;
    }
  }
  return groups;
}

// Retrouve l'ack de `thread` dont l'expansion produit le tool_call_id `callId`
// (avec ou sans préfixe `call:`). Rejoue enrichedAckGroups — MÊME dérivation que
// l'émission, jamais dupliquée. Renvoie { ack, group, k, callId } ou null.
// Pur, testable QuickJS (lot O-2).
function findAckByCallId(thread, callId) {
  var target = String(callId || '').replace(/^\[?call:/, '').replace(/\]$/, '').trim();
  if (!target) return null;
  var groups = enrichedAckGroups(thread || []);
  for (var g = 0; g < groups.length; g++) {
    for (var k = 0; k < groups[g].ids.length; k++) {
      if (groups[g].ids[k] === target) {
        return { ack: groups[g].acks[k], group: groups[g], k: k, callId: target };
      }
    }
  }
  return null;
}

// ── Compaction de contexte (lot AE) ─────────────────────────────────────────
// Une compaction pose dans le thread UNE entrée `role: 'compaction'`, portant
// le résumé rédigé par le modèle (champ `content`). Elle n'est pas un message :
// c'est une FRONTIÈRE. À l'émission, `expandThread` élague tout ce qui la
// précède et la traduit en un message user synthétique portant le résumé.
//
// Pourquoi une entrée dans le thread plutôt qu'un champ de méta : le thread est
// la seule structure que `expandThread`, le rendu et la persistance lisent déjà
// ensemble. Un champ de méta imposerait de passer la frontière en argument à un
// pur qui n'en prend aucun, et de la tenir d'accord avec le thread à chaque
// mutation.
//
// AE-2 : l'historique compacté reste EN BASE, il n'est jamais détruit — même
// doctrine que les deux élagages qui précèdent dans cette fonction (ack non
// réinjectable, assistant blanc) et que les tombstones (piège 6). Ce qui
// disparaît est ce qui part sur le fil, pas ce qui est stocké.
function isCompactionEntry(m) {
  return !!m && m.role === 'compaction';
}

// « Cette entrée de thread produit-elle une bulle `.msg` ? » — prédicat UNIQUE
// de l'appariement DOM ↔ thread (`reindexThreadDom`, ui.js). Deux familles
// d'entrées n'en produisent pas : les acks (rendus dans la bulle assistant
// qu'ils nourrissent, ou en blocs autonomes) et la frontière de compaction
// (rendue en séparateur `.compaction-mark`). Il a d'abord été écrit inline en
// `!isAckRole(...)`, ce qui a décalé de un TOUT l'appariement dès la première
// compaction : l'édition d'un message user chargeait l'entrée suivante et
// devenait insoumettable. Toute nouvelle entrée de thread sans bulle propre
// doit s'ajouter ICI, pas au call-site.
function entryHasMsgBubble(m) {
  return !!m && !isAckRole(m.role) && !isCompactionEntry(m);
}

// Index de la DERNIÈRE entrée de compaction d'un thread, -1 s'il n'y en a
// aucune. La dernière et non la première : compacter deux fois doit repartir de
// la frontière la plus récente, sinon la seconde compaction réémettrait
// l'historique que la première avait déjà écarté.
function lastCompactionIndex(thread) {
  var idx = -1;
  for (var i = 0; i < (thread || []).length; i++) {
    if (isCompactionEntry(thread[i])) idx = i;
  }
  return idx;
}

// Texte du message user synthétique qui porte un résumé de compaction sur le
// fil. ÉMETTEUR UNIQUE de cette enveloppe — byte-stable par construction (elle
// ne dérive que du résumé persisté, jamais de l'heure ni d'un compte recalculé),
// ce qui est la condition pour que le rejeu ne réinvalide pas le KV cache à
// chaque tour (invariant 2, piège 16).
function formatCompactionMessage(summary) {
  return '[Résumé du début de cette conversation, dont les messages ne sont ' +
    'plus transmis :]\n\n' + String(summary == null ? '' : summary);
}

// ── Microcompaction des tool results (lot AE, étape 2) ───────────────────────
// Seuil d'évacuation d'un résultat d'outil, en CARACTÈRES du champ `result`
// persisté. Sous ce seuil, le descripteur qui remplacerait le contenu (~120
// caractères, plus la note) coûte davantage que ce qu'il évacue : le geste
// serait une perte nette.
//
// Appliqué UNIFORMÉMENT à tous les kinds, jamais via une liste d'outils
// éligibles — une telle liste périmerait au prochain outil ajouté, en silence
// (souvenir `hardcoded-until-2nd`). La grandeur qui décide est la taille, et
// elle est la même pour tout le monde.
const TOOL_RESULT_EVACUATION_MIN_CHARS = 2000;

// Un ack est-il candidat à l'évacuation de son résultat ? Pur, testable.
//
// Trois conditions, et la première n'est PAS une question de taille :
//   - `ackIsExpandable` — un ack sans `args`/`name` est déjà élagué à
//     l'émission (cf. expandThread). Évacuer son résultat créerait une
//     ressource que rien ne transmet : du stockage pour personne.
//   - taille du `result` au-dessus du seuil. Mesurée sur le champ PERSISTÉ,
//     pas sur ce qui part au modèle (`formatCallMarker` + `stampTs` ajoutent
//     une soixantaine de caractères à l'émission, mais ils ne sont pas dans
//     l'ack et ne seraient donc pas évacués).
//   - pas déjà évacué. Le prédicat vit dans tools.js (`isInlineHandleResult`,
//     qui reconnaît la phrase de `formatInlineHandleForModel`) et lui est
//     passé en argument plutôt que recopié ici : une seconde formule
//     divergerait du jour où la phrase changerait.
function ackNeedsEvacuation(ack, minChars, alreadyEvacuated) {
  if (!ack || !ackIsExpandable(ack)) return false;
  var result = ack.result;
  if (result == null) return false;
  var text = String(result);
  var limit = typeof minChars === 'number' ? minChars : TOOL_RESULT_EVACUATION_MIN_CHARS;
  if (text.length <= limit) return false;
  if (typeof alreadyEvacuated === 'function' && alreadyEvacuated(text)) return false;
  return true;
}

// Ce qu'une évacuation aurait à se mettre sous la dent : combien d'acks, et
// combien de caractères ils pèsent. Pur, testable.
//
// Sert l'affordance du drawer (« y a-t-il quelque chose à faire ? ») et elle
// SEULE : le geste lui-même ne s'appuie pas dessus, il refait le tri au moment
// d'agir, après ses awaits. Deux lectures d'une même population à deux instants
// différents, donc — pas un prédicat dupliqué : c'est `ackNeedsEvacuation` qui
// tranche dans les deux cas, ici comme là-bas.
//
// `chars` est la taille BRUTE des résultats. Le gain réel est plus faible (le
// handle qui les remplace coûte lui aussi), et c'est voulu : cette fonction
// répond « y a-t-il de la matière ? », pas « combien vas-tu gagner ? ». La
// seconde question n'est honnêtement calculable qu'APRÈS coup, une fois les
// descripteurs réellement écrits — c'est ce que rend le geste.
function evacuableToolResults(thread, minChars, alreadyEvacuated) {
  var targets = evacuationTargets(thread, minChars, alreadyEvacuated);
  var chars = 0;
  for (var i = 0; i < targets.length; i++) chars += String(targets[i].result).length;
  return { count: targets.length, chars: chars };
}

// Les acks qu'une évacuation viserait, dans l'ordre du thread. Pur, testable,
// et SEULE définition de la population — l'affordance (`evacuableToolResults`)
// et le geste (`microcompactToolResults`) la lisent tous deux ici.
//
// Le balayage part APRÈS la dernière frontière de compaction. Ce qui la précède
// n'est jamais émis (`expandThread` l'élague) : évacuer ces résultats créerait
// des ressources pour personne, et le bilan annoncerait un gain que la pilule
// ne montrerait jamais. C'est le défaut d'AE-5 retourné — là l'évacuation
// précédait une frontière qui l'annulait, ici elle suivait une frontière qui
// l'avait déjà rendue inutile — et, comme lui, il vivait dans le JOINT entre
// deux purs justes chacun de leur côté (relevé en revue le 2026-09-22).
function evacuationTargets(thread, minChars, alreadyEvacuated) {
  var list = Array.isArray(thread) ? thread : [];
  var out = [];
  for (var i = lastCompactionIndex(list) + 1; i < list.length; i++) {
    if (ackNeedsEvacuation(list[i], minChars, alreadyEvacuated)) out.push(list[i]);
  }
  return out;
}

// Bilan d'un geste d'allègement, rédigé APRÈS coup. Pur, testable.
//
// Le chiffre est un gain NET et MESURÉ : l'appelant compare le poids réel du
// thread avant et après, il ne rejoue pas une prévision. C'est la raison pour
// laquelle rien n'est annoncé avant le clic — un gain promis puis démenti par
// la pilule serait pire que pas de chiffre du tout, et le descripteur qui
// remplace un résultat évacué coûte lui-même assez pour creuser l'écart.
//
// Le « ≈ » n'est pas décoratif : l'estimation est en chars/4 comme partout
// ailleurs (`estimateTokens`), et la pilule porte déjà la même réserve. Le
// taire ici ferait lire une mesure là où il y a une approximation (souvenir
// `model-facing-text`, défaut « silence » — vrai aussi pour l'utilisateur).
//
// Un gain nul ou négatif se DIT. Le cas est réel : évacuer des résultats à
// peine au-dessus du seuil peut coûter plus que ça ne rapporte, et afficher
// « ~0 tok récupérés » après un geste explicite vaut mieux qu'un silence qui
// laisserait chercher ce qui s'est passé.
function formatReclaimSummary(head, charsBefore, charsAfter) {
  var saved = estimateTokensFromChars(charsBefore) - estimateTokensFromChars(charsAfter);
  if (saved <= 0) return head + ', contexte inchangé';
  return head + ', ≈ ' + saved + ' tok récupérés';
}

// Même arrondi qu'estimateTokens, mais depuis un COMPTE de caractères plutôt
// qu'une chaîne (on n'a pas les chaînes ici, et les concaténer pour les
// mesurer serait absurde). Même formule, une seule convention.
function estimateTokensFromChars(chars) {
  return Math.ceil((chars || 0) / 4);
}

// Suffixe « (≈ N tok récupérés) » du séparateur de compaction, ou chaîne vide.
// Pur, testable.
//
// SÛRETÉ (piège 21) : la sortie est interpolée dans un template string envoyé à
// `innerHTML` par `buildCompactionMarker`. Elle ne doit donc JAMAIS pouvoir
// porter autre chose qu'un nombre — d'où la coercition par `Number` et le rejet
// de tout ce qui n'est pas un entier fini positif, plutôt qu'un `String(...)`
// qui laisserait passer ce qu'on aurait mis dans le champ. Le champ vient de
// nos propres écritures aujourd'hui, mais il est PERSISTÉ : un import, une
// donnée de test ou un futur producteur peuvent y mettre n'importe quoi, et le
// point d'injection ne le saurait pas.
//
// Un gain nul ne s'affiche pas : « (≈ 0 tok récupérés) » sur une règle de
// séparation ajouterait du bruit permanent à une information sans valeur, là où
// le bilan d'après-coup du drawer, lui, le dit — c'est le moment du geste qui
// justifie de rendre compte, pas le fil relu trois jours plus tard.
function formatCompactionReclaimSuffix(reclaimed) {
  var n = Number(reclaimed);
  if (!isFinite(n) || n <= 0) return '';
  return ' (≈ ' + Math.round(n) + ' tok récupérés)';
}

// Poids de l'historique que le thread ÉMET, en caractères : le dernier résumé
// de compaction (s'il y en a un) plus tout ce qui suit sa frontière. Pur,
// testable.
//
// C'est la grandeur que les DEUX gestes d'allègement font baisser, donc celle
// sur laquelle se mesurent leurs bilans avant/après. Ce qui précède la
// dernière frontière n'y entre pas : `expandThread` ne l'émet jamais, et le
// compter ferait annoncer un gain que la pilule ne montrerait pas. Une première
// version (`threadCharCount`) comptait le thread ENTIER, au motif que
// l'évacuation le balayait entier — prémisse corrigée le 2026-09-22, le
// balayage s'arrête désormais à la frontière (`evacuationTargets`).
//
// Le résumé en fait partie parce qu'une nouvelle compaction le remplace lui
// aussi : le nouveau résumé l'intègre (`projectThreadForCompaction`) et
// l'ancien cesse d'être émis. L'oublier sous-estimerait le gain d'une
// recompaction.
function emittedHistoryCharCount(thread) {
  var list = thread || [];
  var at = lastCompactionIndex(list);
  var prev = at >= 0 && typeof list[at].content === 'string' ? list[at].content.length : 0;
  return prev + compactableCharCount(list);
}

// Sépare un résultat d'outil de sa note MIAOU de queue, en rendant la note
// SOUS SA FORME BRUTE (`\n` de tête et crochets compris), contrairement à
// `splitToolResultNote` qui la démaquille pour l'affichage.
//
// Deux portées, donc deux fonctions, exactement comme le couple
// `INLINE_HANDLE_NOTE_PATTERN` / `isInlineHandleResult` déjà en place : celle-ci
// sert à RECOMPOSER un résultat destiné au modèle, donc elle doit rendre les
// octets d'origine. Réutiliser la version d'affichage ajouterait des crochets à
// `PRESENTED_NOTE`, qui n'en porte pas.
// La liste des notes reste celle de `splitToolResultNote` — une seule source.
// Pure, testable en QuickJS.
function splitToolResultNoteRaw(result) {
  // Note de citation d'abord (toujours dernière), recollée derrière l'autre :
  // une évacuation garde ainsi le marqueur tout prêt dans le contexte.
  var c = splitWebCiteNote(result == null ? '' : String(result));
  var s = c.rest;
  var notes = [NOT_PRESENTED_NOTE, PRESENTED_NOTE];
  for (var i = 0; i < notes.length; i++) {
    var n = notes[i];
    if (s.length > n.length && s.slice(-n.length) === n) {
      return { text: s.slice(0, s.length - n.length), note: n + c.cite };
    }
  }
  return { text: s, note: c.cite };
}

// Recompose le `result` d'un ack évacué : le handle statique, puis la note
// MIAOU que le résultat portait éventuellement en queue.
//
// La note (`NOT_PRESENTED_NOTE` / `PRESENTED_NOTE`) est du texte ADRESSÉ AU
// MODÈLE qui conditionne son comportement — « l'utilisateur ne voit PAS ce
// contenu » n'est pas de l'habillage. L'évacuer avec le corps la ferait
// disparaître du contexte en silence, et le modèle supposerait de nouveau que
// l'utilisateur a le résultat sous les yeux (souvenir `model-facing-text`,
// défaut « silence »). Elle est donc recollée derrière le handle, telle quelle.
//
// Le corps évacué, lui, part dans la ressource SANS sa note : ce qui est stocké
// est ce que l'outil a répondu, pas l'annotation de MIAOU.
// Pure et byte-stable : ne dérive que du handle et de la note, jamais de
// l'heure ni d'un compte recalculé (invariant 2).
function formatEvacuatedToolResult(handle, note) {
  return String(handle == null ? '' : handle) + String(note == null ? '' : note);
}

// ── Geste de compaction (lot AE, étape 3) ────────────────────────────────────
// Occupation du contexte à partir de laquelle MIAOU PROPOSE de compacter.
//
// DISTINCTE de CONTEXT_WINDOW_WARN_RATIO (0.8), et les deux ne doivent jamais
// être refondues : elles répondent à deux questions différentes. 80 % dit « tu
// approches du mur technique » ; 50 % dit « le modèle décroche probablement
// déjà ». C'est le seuil où la courbe « lost in the middle » s'effondre du U
// (début et fin privilégiés) en simple récence — le début de la conversation
// cesse d'être lu (cf. docs/compaction.md). Les confondre ferait apparaître la
// proposition quand il est déjà trop tard.
//
// AE-1 : ce seuil rend l'affordance SAILLANTE, il ne déclenche jamais rien. Le
// geste reste disponible en dessous — un modèle peut déraper plus tôt.
const CONTEXT_COMPACTION_HINT_RATIO = 0.5;

// Plancher de matière compactable, en caractères de ce qui serait ÉLAGUÉ.
//
// Même raisonnement que TOOL_RESULT_EVACUATION_MIN_CHARS et même nature de
// décision : sous ce volume, le résumé qui remplace l'historique coûte au moins
// aussi cher que l'historique lui-même, et la compaction est une perte nette.
// La grandeur qui décide est le POIDS de ce qu'on retire, jamais un nombre de
// messages — deux messages portant chacun un gros tool result méritent la
// compaction, dix messages d'une ligne non.
const COMPACTION_MIN_CHARS = 2000;

// Poids en caractères de ce qu'une compaction retirerait du fil : tout ce qui
// précède le point de coupe, c'est-à-dire la dernière frontière existante (on
// ne recompacte pas du déjà-compacté, cf. `lastCompactionIndex`).
//
// Compte le `content` des messages ET le `result` des acks : un tour d'outils
// pèse dans le contexte autant qu'une réponse, et l'ignorer sous-estimerait
// gravement la matière des conversations les plus lourdes — précisément celles
// qu'on veut compacter. Pure, testable.
function compactableCharCount(thread) {
  var list = thread || [];
  var from = lastCompactionIndex(list) + 1;
  var total = 0;
  for (var i = from; i < list.length; i++) {
    var m = list[i];
    if (!m) continue;
    if (typeof m.content === 'string') total += m.content.length;
    if (typeof m.result === 'string') total += m.result.length;
  }
  return total;
}

// Y a-t-il matière à compacter ? Pur, et seule source de la question.
//
// Le cas « rien à élaguer » (conversation vide, ou déjà compactée à l'instant)
// est couvert par le même calcul : un total de 0 est sous n'importe quel
// plancher. Pas de second prédicat pour lui.
function hasCompactableSubstance(thread, minChars) {
  var limit = typeof minChars === 'number' ? minChars : COMPACTION_MIN_CHARS;
  return compactableCharCount(thread) >= limit;
}

// Projette en texte plat la matière que le modèle doit lire pour rédiger un
// résumé de compaction : tout ce qui précède le point de coupe.
//
// Diffère de la projection de `generateSummary`, qui ne garde que user et
// assistant, et c'est délibéré : un APPEL D'OUTIL porte ici des décisions et
// des handles de ressource dont la suite du travail dépend (« le CSV est en
// res_abc », « la requête a échoué avec telle erreur »). Les jeter rendrait le
// résumé aveugle à la moitié du travail sur les conversations les plus
// outillées — exactement celles qu'on compacte.
//
// Les résultats d'outils sont BORNÉS ici, pas dans le prompt : un seul tool
// result peut peser plus que toute la conversation, et le modèle qui compacte
// travaille déjà sur un contexte chargé. La borne est généreuse (on veut la
// substance, pas l'exhaustivité) et le marqueur de troncature le DIT, pour que
// le modèle sache qu'il lit un extrait et ne présente pas une donnée coupée
// comme complète (souvenir `model-facing-text`, défaut « silence »).
//
// RECOMPACTION : le résumé de la frontière précédente ouvre la projection, en
// entier (jamais borné — il est déjà une condensation). Le nouveau résumé
// REMPLACE l'ancien à l'émission (seule la dernière frontière est émise), donc
// il doit en reprendre la substance : sans ça, compacter une seconde fois
// effaçait du contexte tout ce que la première avait consigné — intention,
// décisions, handles. La version d'origine partait APRÈS la frontière en
// supposant que le rédacteur « avait déjà le résumé sous les yeux » ; il ne
// l'a pas, `generateCompactionSummary` ne lui envoie que cette projection
// (défaut relevé en revue le 2026-09-22). Son libellé dit ce qu'il couvre et
// ce qu'il faut en faire ; `COMPACTION_PROMPT` le redit, pour que la consigne
// ne dépende pas d'un seul des deux textes.
// Pure, testable.
function projectThreadForCompaction(thread, maxResultChars) {
  var list = thread || [];
  var at = lastCompactionIndex(list);
  var from = at + 1;
  var cap = typeof maxResultChars === 'number' ? maxResultChars : 600;
  var parts = [];
  if (at >= 0) {
    parts.push('[Résumé antérieur, qui couvre le début de la conversation — à ' +
      'intégrer à ton résumé, qui le remplacera :]\n\n' +
      String(list[at].content == null ? '' : list[at].content));
  }
  for (var i = from; i < list.length; i++) {
    var m = list[i];
    if (!m) continue;
    if (isAckRole(m.role)) {
      var name = m.name != null ? String(m.name) : 'outil';
      var res = m.result == null ? '' : String(m.result);
      if (res.length > cap) res = res.slice(0, cap) + '\n[…extrait tronqué…]';
      parts.push('[appel d\'outil ' + name + ']' + (res ? '\n' + res : ''));
      continue;
    }
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    parts.push(m.role + ': ' + messageTextForSummary(m));
  }
  return parts.join('\n\n');
}

// Projette un thread en « role: texte » pour les appels applicatifs qui lisent
// une conversation ENTIÈRE — le résumé de recherche (`generateSummary`) et le
// titrage (`generateTitle`). Pure, testable.
//
// HONORE LA FRONTIÈRE DE COMPACTION, et c'est la raison d'être de cette
// fonction. Les deux appelants projetaient le thread brut avec un `filter`/`map`
// inline identique, qui ignorait l'entrée `role: 'compaction'` comme un rôle
// inconnu : après une compaction, ils renvoyaient au modèle l'intégralité des
// messages que l'utilisateur venait justement de faire évacuer. Le résumé
// produit restait juste, mais au prix fort — on repayait à chaque titrage et à
// chaque résumé le contexte qu'on avait compacté (signalé en usage réel le
// 2026-09-22).
//
// Le résumé de compaction REMPLACE les messages qu'il couvre, il ne s'ajoute
// pas à eux et on ne les saute pas non plus : ces deux appels-ci doivent
// couvrir la conversation DEPUIS SON DÉBUT (retrouver une conversation, la
// titrer — pas continuer à travailler, ce que fait `projectThreadForCompaction`
// en partant de la frontière). Garder le résumé préserve donc la couverture
// complète pour une fraction du coût, là où sauter la frontière produirait un
// titre et un résumé amnésiques.
//
// Sans préfixe de rôle sur le résumé : il n'est d'aucun interlocuteur, et
// `TITLE_PROMPT`/`SUMMARY_PROMPT` ne décrivent que « user: » / « assistant: ».
//
// Libellé PROPRE à ce contexte, et surtout PAS `formatCompactionMessage` : ce
// dernier est adressé au modèle en cours de chat et lui annonce que les
// messages « ne sont plus transmis » — une notion de transmission qui n'a aucun
// sens pour qui doit seulement titrer ou résumer un historique, et qui
// l'inviterait à commenter une lacune plutôt qu'à faire son travail (souvenir
// `model-facing-text`, défaut « référentiel implicite »).
//
// Les marqueurs de référence du texte du MODÈLE (réponses, résumé de
// compaction) y sont neutralisés (`neutralizeRefMarkers`, mode 'summary') : le
// rédacteur n'a que faire d'un `[file_ref:res_…]`, et il le recopierait dans
// un titre. Pas le texte de l'utilisateur, qui ne porte pas de marqueur — et
// dont `messageTextForSummary` alimente aussi l'extrait de secours, laissé
// intact. `lookups` (facultatif) : cf. neutralizeRefMarkers.
function projectThreadForRecap(thread, lookups) {
  var list = thread || [];
  var from = lastCompactionIndex(list);
  var parts = [];
  var i = 0;
  if (from >= 0) {
    parts.push('[Résumé du début de la conversation :]\n\n' +
      neutralizeRefMarkers(list[from].content == null ? '' : list[from].content, 'summary', lookups));
    i = from + 1;
  }
  for (; i < list.length; i++) {
    var m = list[i];
    if (!m) continue;
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    var text = messageTextForSummary(m);
    if (m.role === 'assistant') text = neutralizeRefMarkers(text, 'summary', lookups);
    parts.push(m.role + ': ' + text);
  }
  return parts.join('\n\n');
}

// Nombre d'entrées que « régénérer » CONSERVE : tout jusqu'au dernier message
// user inclus, 0 s'il n'y en a pas. Pur, testable, source unique de la coupe
// — `regenerateResponse` tronque avec, `onRegenBtn` (ui.js) décide avec s'il
// faut une confirmation. Deux calculs de la coupe divergeraient au premier
// ajustement de l'un.
function regenerateKeptLength(thread) {
  var list = thread || [];
  for (var i = list.length - 1; i >= 0; i--) {
    if (list[i] && list[i].role === 'user') return i + 1;
  }
  return 0;
}

// Une frontière de compaction SUIT-elle l'entrée `idx` ? Pur, testable.
//
// Sert « continuer une réponse tronquée » : la continuation rejoue le thread et
// compte que le modèle y voie sa réponse coupée en DERNIER tour, pour la
// prolonger. Si une compaction a été posée après elle, `expandThread` l'élague
// — le modèle ne reçoit que le résumé, et ce qu'il écrirait serait recollé
// derrière un texte qu'il n'a pas lu (relevé en revue le 2026-09-22). Le bouton
// est posé sur la dernière bulle assistant, qui PRÉCÈDE justement une
// frontière posée en fin de thread : le cas est le premier atteint.
function compactionFollows(thread, idx) {
  return lastCompactionIndex(thread) > idx;
}

// Avis « compaction annulée » d'une troncature du thread, ou null. Pur, testable.
//
// Régénérer la dernière réponse ou éditer un message tronque le thread après un
// point donné (`keptLength` = nombre d'entrées conservées). La frontière de
// compaction étant posée en FIN de thread, un tel retour en arrière l'emporte
// dès qu'il la précède — et avec elle le résumé : le modèle reçoit de nouveau
// l'historique qu'elle écartait. Comportement ACCEPTÉ (c'est un vrai retour en
// arrière, décision Julien du 2026-09-22), mais il doit se DIRE au moment du
// geste : il était silencieux, alors qu'il peut faire repasser la conversation
// au-dessus de la fenêtre de contexte.
//
// Deux cas, parce qu'ils ne disent pas la même chose de ce qui repart : une
// frontière antérieure survit à la troncature (le modèle repart d'elle), ou
// aucune (il reçoit de nouveau toute la conversation).
function compactionUndoneNotice(thread, keptLength) {
  var list = thread || [];
  if (lastCompactionIndex(list) < keptLength) return null;
  var survivor = lastCompactionIndex(list.slice(0, keptLength));
  return 'Compaction annulée : ce retour en arrière passe avant la dernière ' +
    'coupure, dont le résumé est retiré. ' + (survivor >= 0
      ? 'Le modèle reçoit de nouveau les messages depuis la compaction précédente.'
      : 'Le modèle reçoit de nouveau toute la conversation.');
}

// Refus de compaction, ou null si le geste est permis. PUR : les trois états
// arrivent en arguments, la lecture des registres reste à l'appelant.
//
// Les deux premières bornes sont AE-7, et ce sont DEUX gardes, pas une : elles
// nomment chacune la borne atteinte, parce que « attends la fin de la
// génération » et « attends tes agents » appellent des gestes différents
// (précédent `agentSpawnLimitError`). L'ordre compte peu, les cas étant
// disjoints en pratique, mais la génération passe d'abord : c'est la borne que
// l'utilisateur vient de provoquer lui-même, donc la plus compréhensible.
//
// `generating` vient de `isGenerating(convId)`, JAMAIS de `sending` — celui-ci
// est un reflet d'ÉCRAN (piège 28) : une conversation qui génère sans être
// affichée a `sending === false`, et la garde serait muette exactement là où
// elle compte.
// `gesture` nomme le geste refusé dans le message d'attente (« avant de
// compacter le contexte », « avant d'évacuer les résultats d'outils »). Les
// DEUX gestes d'allègement tombent sous les mêmes bornes AE-7 et relaient donc
// ce même pur — mais un refus qui nomme le mauvais geste ferait chercher une
// affordance qu'on n'a pas touchée. Défaut par défaut : la compaction, seul
// appelant jusqu'au 2026-09-22.
//
// Premier argument : l'OCCUPATION de la conversation, pas un booléen « génère »
// (revue du 2026-09-22). Le booléen faisait dire « en train de générer une
// réponse… ou interromps-la » pendant une COMPACTION — faux deux fois : rien ne
// génère, et une compaction ne s'interrompt pas (`abortStream` l'exempte). Et
// il ne voyait ni l'onglet voisin qui écrit, ni l'agent terminé, que la lecture
// seule protège pourtant (« readonly c'est readonly »). Valeurs :
//   'finished-agent' — agent terminé : lecture seule DÉFINITIVE ;
//   'compacting'     — une compaction de cette conversation est en vol ;
//   'evacuating'     — une évacuation de ses résultats d'outils est en vol ;
//   'generating'     — une génération est en vol (`true` vaut 'generating') ;
//   'peer'           — un AUTRE onglet génère ou compacte cette conversation ;
//   falsy            — libre.
// La lecture des registres reste à l'appelant (`reclaimOccupation`, main.js).
function compactionRefusal(occupied, agentBusyMessage, hasSubstanceToCompact, gesture) {
  var g = gesture || 'compacter le contexte';
  if (occupied === 'finished-agent') {
    return 'Cet agent a terminé son travail : sa conversation est en lecture ' +
      'seule, on ne peut plus y ' + g + '.';
  }
  if (occupied === 'compacting') {
    return 'Une compaction du contexte de cette conversation est déjà en cours. ' +
      'Attends qu\'elle se termine avant de ' + g + '.';
  }
  if (occupied === 'evacuating') {
    return 'Une évacuation des résultats d\'outils de cette conversation est en ' +
      'cours. Attends qu\'elle se termine avant de ' + g + '.';
  }
  if (occupied === 'peer') {
    return 'Cette conversation est en cours de modification dans un autre ' +
      'onglet. Attends que ce soit fini avant de ' + g + '.';
  }
  if (occupied) {
    return 'Cette conversation est en train de générer une réponse. Attends ' +
      'la fin de la génération, ou interromps-la, avant de ' + g + '.';
  }
  if (agentBusyMessage) return agentBusyMessage;
  if (!hasSubstanceToCompact) {
    return 'Il n\'y a pas assez d\'historique à compacter : le résumé qui le ' +
      'remplacerait coûterait autant que ce qu\'il retire.';
  }
  return null;
}

// Reconstruit un tableau de messages OpenAI depuis currentThread.
// Acks ENRICHIS (args + result présents) → paire [assistant+tool_calls, tool…].
// Acks legacy (sans args) → élagués comme avant (compat ascendante).
// Si le premier ack d'un groupe porte assistantText, le message assistant
// standalone qui le précède immédiatement est absorbé dans le content de
// l'assistant expansé pour éviter la duplication.
//
// Compaction (lot AE) : la boucle DÉMARRE après la dernière entrée de
// compaction, qui est émise en tête sous forme de message user synthétique.
// L'indexation des groupes reste ABSOLUE (`enrichedAckGroups` est calculé sur le
// thread entier, `byStart` est indexé par l'index réel) : c'est ce qui rend
// l'élagage sûr. Un `slice` du tableau en amont ferait dériver les ids `solo:N`
// des acks legacy, qui sont POSITIONNELS — les tool_call_id changeraient à
// chaque compaction, invalidant le cache et cassant le ciblage
// `findAckByCallId` (piège 26a).
function expandThread(thread) {
  var out = [];
  // Groupes pré-calculés par enrichedAckGroups (source unique de la dérivation
  // d'id, partagée avec findAckByCallId) : on les indexe par leur `start`.
  var byStart = {};
  var allGroups = enrichedAckGroups(thread);
  for (var gi = 0; gi < allGroups.length; gi++) byStart[allGroups[gi].start] = allGroups[gi];
  var i = 0;
  // Frontière de compaction : tout ce qui précède est élagué à l'ÉMISSION, le
  // résumé le remplace en tête. `_synthetic` est OBLIGATOIRE — sans lui,
  // `lastAuthenticUserIndex` viserait ce message dès qu'une compaction termine
  // le fil, et le préfixe éphémère <miaou_context> se collerait au résumé au
  // lieu du vrai dernier tour utilisateur (même motif que le recall d'image,
  // brief A2).
  var compactAt = lastCompactionIndex(thread);
  if (compactAt >= 0) {
    out.push({ role: 'user', _synthetic: true,
               content: formatCompactionMessage(thread[compactAt].content) });
    i = compactAt + 1;
  }
  while (i < thread.length) {
    var m = thread[i];
    if (isCompactionEntry(m)) {
      // Compaction ANTÉRIEURE à la frontière courante : jamais réémise. On ne
      // re-résume pas du résumé (hors périmètre AE, cf. § 5 du brief) et on ne
      // l'empile pas non plus — seule la dernière frontière vaut, les
      // précédentes sont derrière elle par construction. Cette branche n'est
      // donc atteinte que si une entrée de compaction suit la dernière, ce que
      // `lastCompactionIndex` exclut : elle est défensive.
      i++;
    } else if (isAckRole(m.role)) {
      // Branchement sur la PRÉSENCE du groupe, jamais sur une copie locale du
      // prédicat : `byStart[i]` EST la réponse d'enrichedAckGroups, donc les
      // deux ne peuvent pas diverger. Sous la forme précédente (`m.args != null`
      // recopié ici), resserrer le prédicat d'un seul côté faisait lire
      // `group.acks` sur un `undefined` — un plantage franc à la place du
      // payload malformé qu'on corrige.
      var group = byStart[i];
      if (group) {
        var groupAcks = group.acks;
        var ids = group.ids;
        var j = group.end;
        var assistantText = group.assistantText;
        // Absorber le standalone assistant précédent si son content correspond
        if (assistantText && out.length &&
            out[out.length - 1].role === 'assistant' &&
            out[out.length - 1].content === assistantText &&
            !out[out.length - 1].tool_calls) {
          out.pop();
        }
        out.push({
          role: 'assistant',
          content: assistantText || null,
          tool_calls: groupAcks.map(function(a, k) {
            return { id: ids[k], type: 'function',
                     function: { name: a.name, arguments: JSON.stringify(a.args) } };
          }),
        });
        for (var k = 0; k < groupAcks.length; k++) {
          // Préfixe [call:<id>] (byte-stable, dérivé du seul id) devant le
          // content réinjecté : expose l'id de ce tool result au modèle pour
          // qu'il puisse le cibler via resource__from_result (lot O-2). Ajouté à
          // l'ÉMISSION uniquement, jamais stocké dans l'ack.
          out.push({ role: 'tool', tool_call_id: ids[k],
                     content: formatCallMarker(ids[k]) + stampTs(groupAcks[k].ts, groupAcks[k].result) });
        }
        // Brief A2, voie (b) : un recall d'IMAGE ré-injecte les pixels via
        // un message user SYNTHÉTIQUE inséré APRÈS tous les tool results du
        // groupe (séquence assistant→tools→user bien formée). La dataUrl est
        // posée par le pré-pass resolveRecallImages (resources.js) — absente si
        // le record n'est plus en cache, auquel cas rien n'est émis. Content
        // parts OpenAI, même forme que le tour d'attache (voie prouvée par probe).
        for (var r = 0; r < groupAcks.length; r++) {
          if (groupAcks[r].recallImage) {
            // `_synthetic` : marque ce message user comme NON authentique (ni
            // saisi ni édité par l'utilisateur). Marqueur interne (brief A2) : le
            // calcul de lastUserIdx (dispatchSend, main.js) doit l'exclure, sinon
            // l'injection <miaou_context> se poserait dessus au lieu du vrai
            // dernier message user (cas d'un thread finissant sur un recall).
            out.push({ role: 'user', _synthetic: true, content: [
              { type: 'text', text: '[Contenu de la pièce jointe ' + (groupAcks[r].attId || '') + ' ré-injecté :]' },
              { type: 'image_url', image_url: { url: groupAcks[r].recallImage } },
            ] });
          }
        }
        i = j;
      } else {
        // Ack NON réinjectable (cf. ackIsExpandable) : élagué. Deux familles —
        // l'ack legacy non enrichi (sans `args`, compat ascendante) et l'ack
        // incomplet dont l'enrichissement n'est jamais arrivé (`args` posé en
        // vol par markEarlyAckPending, puis abort/échec de transport : pas de
        // `name`, donc pas de tool_call émettable). Élaguer est le seul choix
        // sûr pour le second : l'expanser produisait un `function.name` absent,
        // que les backends stricts rejettent en 422 — et un tool_call qu'on ne
        // peut pas nommer n'apprend rien au modèle, il ne fait que casser
        // l'échange. L'entrée reste dans le thread (rendu, loupe, export).
        i++;
      }
    } else if (m.role === 'assistant' && (m.content == null || String(m.content).trim() === '')) {
      // Assistant à content BLANC : jamais émis. Un assistant sans content ni
      // tool_calls est REJETÉ par les backends stricts (400 « Assistant message
      // must have either content or tool_calls ») — et les tool_calls sont
      // reconstruits depuis les groupes d'acks, jamais portés par ces entrées.
      // Deux sources connues : la bulle `_acksOnly` matérialisée au drain d'une
      // interjection (lot Q — hôte DOM des acks du tour interrompu, le groupe
      // qui précède a déjà produit son assistant+tool_calls) et la bulle vide
      // d'un stop avant le premier token (onFinal 'aborted' sans contenu,
      // main.js — affordance « Régénérer » côté UI, aucune valeur payload).
      // L'élagage se fait à l'ÉMISSION : l'entrée reste dans le thread (rendu,
      // affordances, fidélité live/reload), elle ne part juste jamais sur le fil.
      i++;
    } else {
      out.push({ role: m.role, content: m.content });
      i++;
    }
  }
  return out;
}

// ── Interjections mid-génération (lot Q) — helpers purs ─────────────────────
// Fusion des littéraux d'un même drain en UN message user (arbitrage lot Q :
// jamais N messages user consécutifs). Jointure par ligne vide : un `/slug` en
// tête d'un littéral non-premier reste détecté par findSlashTriggers (frontière
// \s, dont \n) et bake donc normalement au drain.
function joinInterjectionLiterals(literals) {
  return (literals || [])
    .map(function (s) { return String(s == null ? '' : s).trim(); })
    .filter(Boolean)
    .join('\n\n');
}

// Entrée currentThread d'une interjection drainée : message user AUTHENTIQUE
// (jamais _synthetic — l'injection <miaou_context> doit pouvoir le viser au
// tour suivant), content = ce qui part réellement sur le fil (baké si skill),
// displayText = littéral tapé dès qu'ils divergent (doctrine invariant n°1).
// Byte-stabilité : content stocké tel qu'envoyé → expandThread rejoue à
// l'identique aux envois suivants.
function buildInterjectionEntry(literal, content, ts) {
  const entry = { role: 'user', content: content, ts: ts };
  if (content !== literal) entry.displayText = literal;
  return entry;
}

// ── Parsing défensif du JSON de résumé ──────────────────────────────────────
// Le modèle enrobe parfois sa réponse de fences ```json … ```. On nettoie,
// puis on tente JSON.parse ; en cas d'échec on renvoie null sans planter.
function parseSummaryJSON(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fence) s = fence[1].trim();

  const tryParse = (str) => {
    try { const o = JSON.parse(str); return (o && typeof o === 'object') ? o : null; }
    catch (e) { return null; }
  };

  let obj = tryParse(s);
  if (obj) return obj;

  // Repli : extraire le premier objet {…} noyé dans de la prose ou suivi de texte.
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) obj = tryParse(s.slice(first, last + 1));
  return obj;
}

// ── Context inspector (brief B) ─────────────────────────────────────────────
// Heuristique unique, source unique : un vrai tokenizer ou un total
// rapporté par l'API pourra remplacer ce calcul sans toucher les call-sites.
function estimateTokens(str) {
  return Math.ceil((str || '').length / 4);
}

// Estimation conventionnelle, volontairement grossière : la vision est
// dépendante du modèle et inconnaissable côté client ; on affiche une ligne
// séparée labellisée "très approximatif" plutôt que de compter le base64 en
// chars/4 (qui exploserait le total sans rapport avec le coût réel).
const IMAGE_TOKENS_ESTIMATE = 768;

// Seuil d'alerte : au-delà de ce ratio d'occupation de la fenêtre de
// contexte connue, la jauge passe ambre.
const CONTEXT_WINDOW_WARN_RATIO = 0.8;

// Index du dernier message user AUTHENTIQUE d'un thread étendu — celui auquel
// `dispatchSend` colle le préfixe éphémère, et donc celui qui sépare
// l'historique du dernier tour dans le payload. Exclut les user SYNTHÉTIQUES
// (recall d'image, `_synthetic`, cf. brief A2) : ce ne sont pas des tours.
//
// Fonction partagée exprès : `dispatchSend` (où le préfixe s'injecte) et
// `buildContextManifest` (où la scission thread_history / thread_last_user se
// dessine) doivent répondre à la question par le MÊME prédicat, sinon la barre
// de l'inspecteur décrit un découpage que le payload ne suit pas.
// Rend -1 si le thread ne porte aucun user authentique.
function lastAuthenticUserIndex(msgs) {
  return (msgs || []).reduce((acc, m, i) => (m && m.role === 'user' && !m._synthetic) ? i : acc, -1);
}

// Construit le manifeste de contexte : une entrée par bloc logique, plus
// les totaux. Pure, testable QuickJS — ne lit AUCUN global (settings, TOOLS,
// currentThread…), tout arrive en arguments. Les deux call-sites (assemblage
// réel dans dispatchSend, simulation à froid via computeContextManifestNow)
// doivent lui passer des pièces déjà calculées par les mêmes fonctions pures
// (systemMessageParts, buildContextBlock, expandThread, toolDefinitions) pour
// ne jamais dupliquer la logique d'assemblage (audit §0/§6).
//
// `sysParts` : { identity, root, intent, mcpInstructions, memoriesProfile,
//   space, skillsContext, skills, codeblock, calc, user } (systemMessageParts()),
//   plus `libraryForm` et `skillsContextForm` — métadonnées, pas des
//   sous-blocs : jamais mesurées, juste reportées sur le manifeste pour que le
//   rendu sache quelle tooltip servir (et, pour la seconde, quel libellé).
// `dynParts` : { contextDateModel, summaries } — chaque sous-bloc DÉJÀ formaté
//   en string (ou '' si absent).
// Les deux listes dérivent de leurs sources (systemMessageParts/contextBlockParts) :
// une part ajoutée là-bas et pas ici disparaît simplement du manifeste, sans
// erreur — donc sans rien pour le signaler. Les compter ici est le seul filet.
// `threadMsgs` : array {role, content} (content string ou array de content-parts),
//   SANS le préfixe éphémère (déjà ventilé par `dynParts`).
// `toolDefsJson` : string = JSON.stringify(toolDefinitions()), ou '' si aucun outil.
// `apiUsage` : {prompt_tokens, completion_tokens, total_tokens} ou null.
// `filter` : null hors du mode « filtre du contexte », sinon { withheld,
//   offerSummaries } (contextManifestFilter, main.js). Une section retirée garde
//   sa ligne, à sa place : chars/tokens à 0 — donc hors total, hors calibrage —
//   et son poids évité dans `withheldChars`/`withheldTokens`.
//
// ORDRE DES ENTRÉES = ordre réel du PROMPT ASSEMBLÉ PAR LE BACKEND, donc
// cachabilité décroissante (campagne cache, axe 2). C'est ce qui donne son sens
// à la barre empilée du drawer : les blocs qu'un cache par préfixe peut servir
// sont à gauche, ce qui rouvre le préfixe à chaque tour est à droite. Ne pas
// réordonner pour des raisons de présentation — la lecture de la barre 2
// (segment de cache sur la même échelle) en dépend entièrement.
//
// La position de `tool_definitions` N'EST PAS UNE CONSTANTE : elle dépend du
// backend, et arrive par le paramètre `promptOrder`. **Ce n'est en revanche
// jamais l'ordre des clés du corps JSON** (`messages` y précède `tools`,
// api.js) : l'ordre des clés d'un objet n'a aucun rapport avec l'ordre
// d'assemblage du prompt côté serveur, et s'y fier a valu une entrée mal placée
// pendant toute la campagne cache.
//
// Deux ordres mesurés, par le MÊME protocole (invalider la SEULE fin du message
// système, tools inchangés, lire `usage.prompt_tokens_details.cached_tokens` ;
// se rejoue en trois requêtes) :
//
//   - 'tools-first' — Ollama 0.34 (`ornith-1.5-txt:9b`), 2026-09-14. Modifier
//     la seule fin du système laisse cachés PLUS de tokens que le système
//     entier n'en pèse → les tool defs sont en amont. Conséquence : toucher au
//     message système n'invalide PAS les définitions d'outils.
//   - 'tools-last' — vLLM (`mistral-medium-3-5-0`), 2026-09-15. Même montage :
//     système ~1253 tokens, cache servi après modification de sa fin = 1200,
//     soit au plus le système lui-même → les tool defs sont tombées avec, donc
//     elles suivent. Ici les tools pesaient 3665 tokens (75 % du prompt) :
//     tout geste sur le système les fait recalculer.
//
// L'observation d'invalidation suffit et ne dépend d'aucun état antérieur du
// serveur. Un « contrôle » tentant mais FAUX a été écarté après re-mesure :
// retirer les tools semble mettre `cached_tokens` à 0, mais une requête sans
// tools est un préfixe DIFFÉRENT, donc une autre entrée de cache — froide au
// premier envoi, chaude ensuite (1246/1250 au second). Ce chiffre ne parle que
// de l'historique des requêtes, jamais de l'ordre d'assemblage. La sonde le
// signale explicitement dans son rapport (« ne prouve rien sur l'ordre »).
//
// Ces deux mesures valent chacune pour UN backend, UNE version, UN endpoint.
// Un troisième backend se mesure, il ne se devine pas — et surtout il ne se
// renifle pas : la détection automatique a été tentée puis écartée le
// 2026-09-15 (cf. `normalizePromptOrder`, storage.js, qui porte le motif).
// D'où un réglage déclaré par serveur, et ce paramètre.
//
// La mesure du 2026-09-12 (« la barre 2 s'arrête où finissent les tool defs »)
// n'était pas fausse, elle était INDISCERNABLE : tant que rien ne change dans le
// système, système et tools sont servis ensemble et les deux ordres donnent la
// même barre. Seule l'invalidation d'un bloc TARDIF du système les sépare.
//
// Corollaire : si l'ordre AFFICHÉ déplaît, c'est l'ordre d'INJECTION qu'il faut
// changer (`buildSystemMessage`/`buildContextBlock`, main.js), jamais ce
// fichier. Une entrée dont la place surprend est un diagnostic sur le payload,
// et cet écran ne sert à rien s'il le maquille. Ne pas fusionner non plus deux
// entrées voisines pour « faire propre » : leur séparation est ce qui rend un
// écart visible. Cf. `docs/context-inspector.md`.
const SKILLS_CONTEXT_LABELS = {
  local: 'Contexte skills (autotrigger)',
  mcp: 'Contexte skills (MCP approuvées)',
  both: 'Contexte skills (autotrigger, MCP approuvées)',
};

function buildContextManifest(sysParts, dynParts, threadMsgs, toolDefsJson, apiUsage, promptOrder, filter) {
  const sp = sysParts || {};
  const dp = dynParts || {};
  const entries = [];
  // Défaut assumé ICI AUSSI, et pas seulement chez l'appelant : cette fonction
  // est pure et testable isolément, donc appelée sans ce paramètre dans les
  // tests antérieurs au réglage. Une valeur inconnue vaut 'tools-first'.
  const toolsLast = promptOrder === 'tools-last';

  const withheld = (filter && filter.withheld) || {};
  const pushWithheld = (source, label) => {
    if (typeof withheld[source] !== 'string') return false;
    entries.push({
      source, label, chars: 0, tokens: 0, excluded: true,
      withheldChars: withheld[source].length, withheldTokens: estimateTokens(withheld[source]),
    });
    return true;
  };

  const pushEntry = (source, label, str) => {
    const s = str || '';
    if (!s) { pushWithheld(source, label); return; }
    entries.push({ source, label, chars: s.length, tokens: estimateTokens(s) });
  };

  // Les définitions d'outils, mesurées depuis leur JSON et jamais depuis les
  // messages. Leur POSITION dépend du backend (cf. l'en-tête) : en tête du
  // prompt assemblé, ou après le message système. Une seule fonction d'émission
  // pour les deux cas — deux `entries.push` recopiés divergeraient dès qu'on
  // touche au libellé ou au calcul.
  const pushToolDefs = () => {
    const label = 'Définitions d\'outils (JSON)';
    if (!toolDefsJson) { pushWithheld('tool_definitions', label); return; }
    entries.push({
      source: 'tool_definitions', label,
      chars: toolDefsJson.length, tokens: estimateTokens(toolDefsJson),
    });
  };

  // 1. Backend 'tools-first' (Ollama, llama.cpp) : les tool defs ouvrent le
  // prompt, donc toucher au message système ne les invalide pas.
  if (!toolsLast) pushToolDefs();

  // 2. Parts du message SYSTÈME, dans l'ordre exact du join de buildSystemMessage().
  // Le complément de build (`identityForm`) vit DANS cette part : même entrée,
  // libellé qui l'annonce seulement s'il est là.
  pushEntry('identity_blurb', sp.identityForm === 'addendum' ? 'Identité MIAOU (+ complément)' : 'Identité MIAOU', sp.identity);
  pushEntry('root_prompt', 'Prompt racine (outils)', sp.root);   // DOCS_DOCTRINE y est comptée depuis V-1 (plus de part `docs` séparée)
  pushEntry('intent_doctrine', 'Doctrine intent', sp.intent);
  pushEntry('mcp_instructions', 'Consignes des serveurs MCP', sp.mcpInstructions);
  pushEntry('memories_profile', 'Souvenirs de profil', sp.memoriesProfile);
  // Libellé selon ce que le bloc porte (`skillsContextForm`) : les skills MCP
  // n'y sont nommées que s'il en liste. Repli neutre pour un appelant qui ne
  // passe pas la forme (tests antérieurs).
  pushEntry('skills_context', SKILLS_CONTEXT_LABELS[sp.skillsContextForm] || 'Contexte skills', sp.skillsContext);
  pushEntry('skills_doctrine', 'Doctrine skills', sp.skills);
  pushEntry('codeblock_doctrine', 'Doctrine codeblock', sp.codeblock);
  pushEntry('calc_doctrine', 'Doctrine calcul', sp.calc);
  // Le « (+ Espace) » du libellé d'origine est tombé avec la campagne cache :
  // la description de l'Espace a migré dans `sp.space` (bloc unifié), elle
  // n'est plus concaténée ici. Le libellé la promettait encore.
  // Exclu par l'Espace : la ligne dédiée juste en dessous, jamais celle du filtre.
  if (sp.userPromptForm !== 'excluded') pushEntry('user_prompt', 'Prompt utilisateur', sp.user);
  // Prompt utilisateur non vide mais exclu par l'Espace actif : ligne à ZÉRO,
  // à sa place dans l'ordre, plutôt qu'une absence. Une entrée qui disparaît
  // se lit comme un prompt vide ; celle-ci dit que le texte existe et n'est
  // pas envoyé ici. Seule entrée poussée à vide, d'où le contournement de
  // `pushEntry` (qui tait les parts vides).
  if (sp.userPromptForm === 'excluded') {
    entries.push({ source: 'user_prompt', label: 'Prompt utilisateur (exclu par l\'Espace)', chars: 0, tokens: 0, blocked: true });
  }
  // `space` EN DERNIER, après `user` : le prompt utilisateur est général, la
  // description d'Espace en est un complément — même ordre de lecture que quand
  // elle lui était concaténée. C'est aussi sa place par cachabilité (un geste
  // sur l'Espace ne doit pas invalider ce qui le suit). Libellé COURT et fixe :
  // le bloc porte aussi la bibliothèque sous l'une de ses deux formes, mais
  // l'énumérer ici ferait un libellé à rallonge dans une colonne étroite —
  // c'est la tooltip qui détaille et qui varie (`contextExplainFor`, ui.js),
  // le manifeste reportant `libraryForm` pour qu'elle le puisse.
  pushEntry('space', 'Espace actif', sp.space);

  // 2bis. Backend 'tools-last' (vLLM) : les tool defs suivent le message
  // système. Conséquence lisible directement sur la barre — tout geste sur le
  // système (changer d'Espace, éditer les instructions, brancher un serveur
  // compagnon) invalide AUSSI les définitions d'outils, qui sont souvent la
  // part la plus lourde du prompt. C'est le diagnostic que cet écran doit
  // rendre visible, pas le maquiller derrière un ordre uniforme.
  if (toolsLast) pushToolDefs();

  // 3 et 5. Le fil, SCINDÉ au dernier message user authentique : l'historique
  // d'un côté, le dernier tour utilisateur de l'autre. La scission n'est pas
  // cosmétique — le préfixe éphémère (entrées 4) s'injecte DANS ce dernier
  // message, donc tout ce qui le suit dans le payload est hors de portée d'un
  // cache par préfixe. Le prédicat de coupe est partagé avec dispatchSend
  // (`lastAuthenticUserIndex`) : deux formules divergeraient en silence.
  //
  // Ce qui suit le dernier user dans le fil (tool-acks d'un tour en cours,
  // réponse assistant, recall d'image synthétique) est compté avec
  // `thread_history` : l'entrée mesure un VOLUME de fil, pas un segment
  // contigu du payload. Il compte le `content` de chaque message ET, pour un
  // assistant, le nom et les arguments de ses `tool_calls`.
  //
  // Les parts image ne sont JAMAIS comptées en chars (le base64 exploserait le
  // total) : une seule ligne agrégée `attachment_images` = imageCount ×
  // IMAGE_TOKENS_ESTIMATE, posée en dernier.
  const msgs = threadMsgs || [];
  const cutIdx = lastAuthenticUserIndex(msgs);
  let historyChars = 0, lastUserChars = 0, imageCount = 0;
  msgs.forEach((m, i) => {
    if (!m) return;
    let chars = 0;
    if (Array.isArray(m.content)) {
      m.content.forEach(part => {
        if (!part) return;
        if (part.type === 'image_url') imageCount++;
        else if (typeof part.text === 'string') chars += part.text.length;
      });
    } else if (typeof m.content === 'string') {
      chars = m.content.length;
    }
    // Les ARGUMENTS des appels d'outils d'un assistant partent dans le payload
    // (`tool_calls[].function`, émis par expandThread) et sont facturés à
    // chaque tour suivant, comme le reste du fil. Ne lire que `content` les
    // laissait hors du compte : un document que le modèle écrit via un outil
    // y passe en entier, échappé par JSON.stringify — écart de ~40k tokens
    // observé, que le calibrage sur l'usage réel répartissait ensuite sur
    // toutes les lignes sans le montrer.
    if (Array.isArray(m.tool_calls)) {
      m.tool_calls.forEach(tc => {
        const fn = tc && tc.function;
        if (!fn) return;
        if (typeof fn.name === 'string') chars += fn.name.length;
        if (typeof fn.arguments === 'string') chars += fn.arguments.length;
      });
    }
    if (i === cutIdx) lastUserChars += chars;
    else historyChars += chars;
  });

  const pushThreadEntry = (source, label, chars) => {
    if (chars <= 0) return;
    entries.push({ source, label, chars, tokens: estimateTokensFromChars(chars) });
  };

  pushThreadEntry('thread_history', 'Historique de la conversation', historyChars);

  // 4. Parts du préfixe ÉPHÉMÈRE, dans l'ordre de buildContextBlock() — elles
  // vivent EN TÊTE du dernier message user, donc après l'historique.
  pushEntry('context_date_model', 'Date et modèle', dp.contextDateModel);
  if (filter && filter.offerSummaries && !dp.summaries && typeof withheld.summaries !== 'string') {
    entries.push({ source: 'summaries', label: 'Résumés injectés', chars: 0, tokens: 0 });
  } else pushEntry('summaries', 'Résumés injectés', dp.summaries);
  pushEntry('local_restores', 'Restaurations de fichiers', dp.localRestores);

  // 5. Le dernier message user lui-même, après son préfixe.
  pushThreadEntry('thread_last_user', 'Dernier message utilisateur', lastUserChars);

  // 6. Images, en queue : jamais servies d'un cache de préfixe textuel.
  if (imageCount > 0) {
    const imgTokens = imageCount * IMAGE_TOKENS_ESTIMATE;
    entries.push({
      source: 'attachment_images', label: 'Images jointes',
      chars: 0, tokens: imgTokens, images: imageCount,
    });
  }

  const totalChars = entries.reduce((a, e) => a + (e.chars || 0), 0);
  const totalTokens = entries.reduce((a, e) => a + (e.tokens || 0), 0);

  // `libraryForm` et `skillsContextForm` reportés tels quels : le manifeste est une PHOTO du dernier
  // envoi, donc le rendu doit lire la forme qui valait À CE MOMENT-LÀ, pas
  // relire le réglage courant (qui a pu changer depuis, et décrirait alors un
  // bloc que la mesure ne contient pas).
  return {
    entries, totalChars, totalTokens, imageCount,
    libraryForm: sp.libraryForm || '',
    skillsContextForm: sp.skillsContextForm || '',
    userPromptForm: sp.userPromptForm || '',
    identityForm: sp.identityForm || '',
    apiUsage: apiUsage || null,
  };
}

// Calibre un manifeste ESTIMÉ (chars/4) sur l'usage réel rapporté par l'API
// (Bbis). Pure, QuickJS-testable. Fallback = manifeste inchangé si `usage` est
// absent/incomplet ou si le manifeste n'a rien à mettre à l'échelle — jamais
// d'erreur, même posture que reasoning_effort/vision (tolérance null).
//
// La ligne `attachment_images` est EXCLUE du facteur ET du scaling (décision
// PLAN-Bbis §Bbis-2) : c'est une constante conventionnelle « très
// approximatif », pas une estimation chars/4 — la mélanger au calibrage la
// ferait paraître doublement fausse. Le `prompt_tokens` réel inclut déjà le
// coût vision réel (non ventilable côté client) ; la ligne reste affichée à
// part, en estimé, hors budget texte réel.
function scaleManifestToUsage(manifest, usage) {
  const m = manifest || { entries: [], totalChars: 0, totalTokens: 0, imageCount: 0, apiUsage: null };
  if (!usage || usage.prompt_tokens == null) return m;

  const imagesEntry = (m.entries || []).find(e => e.source === 'attachment_images');
  const imageTokens = imagesEntry ? (imagesEntry.tokens || 0) : 0;
  const scalableTokens = (m.totalTokens || 0) - imageTokens;
  if (scalableTokens <= 0) return m;

  const factor = usage.prompt_tokens / scalableTokens;
  let scaledSum = 0;
  let biggestIdx = -1, biggestTokens = -1;
  const entries = (m.entries || []).map((e, i) => {
    if (e.source === 'attachment_images') return e;   // exclue, cf. commentaire ci-dessus
    const tokens = Math.round((e.tokens || 0) * factor);
    if (e.tokens > biggestTokens) { biggestTokens = e.tokens; biggestIdx = i; }
    scaledSum += tokens;
    return Object.assign({}, e, { tokens });
  });

  // Résidu d'arrondi reporté sur la plus grosse ligne (source, pas la copie
  // déjà poussée dans `entries`) pour que Σ(entries.tokens hors images) ===
  // usage.prompt_tokens exactement.
  const residual = usage.prompt_tokens - scaledSum;
  if (residual !== 0 && biggestIdx >= 0) {
    entries[biggestIdx] = Object.assign({}, entries[biggestIdx], {
      tokens: entries[biggestIdx].tokens + residual,
    });
  }

  return Object.assign({}, m, {
    entries,
    totalTokens: usage.prompt_tokens + imageTokens,
    apiUsage: usage,
    real: true,
  });
}

// Extrait les compteurs dérivés de l'usage API en un objet simple, nulls
// tolérés partout (Bbis) — évite au code de rendu de re-décoder
// `prompt_tokens_details.cached_tokens` inline.
function usageDerived(usage) {
  if (!usage) return { inTokens: null, outTokens: null, cachedTokens: null, cachedRatio: null };
  const inTokens = usage.prompt_tokens != null ? usage.prompt_tokens : null;
  const outTokens = usage.completion_tokens != null ? usage.completion_tokens : null;
  const cachedTokens = usage.prompt_tokens_details && usage.prompt_tokens_details.cached_tokens != null
    ? usage.prompt_tokens_details.cached_tokens : null;
  const cachedRatio = (cachedTokens != null && inTokens) ? cachedTokens / inTokens : null;
  return { inTokens, outTokens, cachedTokens, cachedRatio };
}

// ── Formules LaTeX : reconnaissance (pur) ───────────────────────────────────
// Quatre écritures : `$…$` et `\(…\)` dans la ligne, `$$…$$` et `\[…\]` à
// part. Le `$` est aussi une monnaie, un préfixe de variable shell et un
// caractère ordinaire : dans le doute, ce n'est PAS une formule — une formule
// restée en source se lit encore, un prix avalé non. Cf. docs/rendering.md.

// Contenu qui se lit comme de la prose : ni commande, ni indice, ni signe égal,
// mais un mot. « $20 (environ 18$ », « \[note\] ».
function looksLikeProse(tex) {
  if (/\\[a-zA-Z]|[\\^_={}]/.test(tex)) return false;
  return /[a-zà-ÿ]{4,}/i.test(tex) || /\s[a-zà-ÿ]{2,}/.test(tex);
}

const MATH_BLOCK_RE = /^ {0,3}(?:\$\$((?:(?!\n[ \t]*\n|\$\$)[\s\S])+)\$\$|\\\[((?:(?!\n[ \t]*\n|\\\])[\s\S])+)\\\])[ \t]*(?:\n+|$)/;
const MATH_DISPLAY_INLINE_RE = /^(?:\$\$((?:(?!\n[ \t]*\n|\$\$)[\s\S])+)\$\$|\\\[((?:(?!\n[ \t]*\n|\\\])[\s\S])+)\\\])/;
const MATH_PAREN_RE = /^\\\(((?:(?!\n[ \t]*\n|\\\))[\s\S])+)\\\)/;
const MATH_DOLLAR_RE = /^\$(?![\s$])((?:\\[^\n]|[^\\$\n])*?(?:\\[^\n]|[^\\$\s]))\$(?![\w$])/;

function _mathToken(m, display) {
  const tex = String(m[1] != null ? m[1] : m[2]).trim();
  // `\[1\]` : crochets échappés d'un renvoi, pas une équation.
  if (!tex || looksLikeProse(tex) || (display && /^[\d\s,;–-]+$/.test(tex))) return null;
  return { raw: m[0], tex: tex, display: display };
}

function matchMathBlock(src) {
  const m = MATH_BLOCK_RE.exec(src);
  return m ? _mathToken(m, true) : null;
}

// `prev` : caractère qui précède dans la ligne ('' au début). Un `$` collé à un
// mot ou à un nombre le suit (« 5$ », « US$ ») : il n'ouvre rien.
function matchMathInline(src, prev) {
  let m = MATH_DISPLAY_INLINE_RE.exec(src);
  if (m) return _mathToken(m, true);
  m = MATH_PAREN_RE.exec(src);
  if (m) return _mathToken(m, false);
  if (/[\w$\u00c0-\u024f]/.test(prev || '')) return null;
  m = MATH_DOLLAR_RE.exec(src);
  return m ? _mathToken(m, false) : null;
}

// ── Qui a généré un texte (pur) ─────────────────────────────────────────────
// Marque posée à côté d'un texte rédigé par un modèle (résumé, description, souvenir,
// titre) : { model, server }, `server` étant le NOM du serveur au moment de l'appel,
// lisible même s'il a disparu depuis. `target` : tout porteur de { model, server },
// paire ou génération. undefined sans modèle : aucune marque, jamais une marque vide.
// Cf. docs/generated-by.md.
function authorOf(target) {
  const model = String((target && target.model) || '').trim();
  if (!model) return undefined;
  const server = String((target.server && target.server.name) || '').trim();
  return server ? { model: model, server: server } : { model: model };
}

function authorPath(by) {
  return by && by.model ? (by.server ? by.server + ' › ' : '') + by.model : '';
}

// Le modèle seul, serveur et modèle au survol. '' sans marque.
function generatedByHtml(by) {
  if (!by || !by.model) return '';
  return '<span class="gen-by"' + tipAttrs({ label: 'Généré par', detail: authorPath(by) }, { text: by.model }) + '>' + escHtml(by.model) + '</span>';
}

// Infobulle du bouton de retitrage : elle dit aussi d'où vient le titre actuel.
function retitleTip(by) {
  const path = authorPath(by);
  return path ? { label: 'Régénérer le titre', detail: 'Titre actuel\u00a0: ' + path } : 'Régénérer le titre';
}

// ── Récapitulatif au retour (pur) ───────────────────────────────────────────
// Absence à partir de laquelle rouvrir une conversation rappelle où on en était.
const RECAP_AFTER_MS = 24 * 3600 * 1000;
const RECAP_STATE_MAX = 260;

// Phrase rendue par le modèle, en texte simple. Trop longue pour une phrase :
// rien, plutôt qu'une coupe au milieu.
function normalizeSummaryState(raw) {
  const t = typeof raw === 'string' ? raw.replace(/[`*]+/g, '').replace(/\s+/g, ' ').trim() : '';
  return t.length > RECAP_STATE_MAX ? '' : t;
}

// Récapitulatif à montrer pour ce fil, ou null. `entry` : résumé de la
// conversation. Il doit décrire le fil ENTIER (`messageCount`) : un résumé en
// retard annoncerait un état dépassé.
function recapFor(thread, entry, now) {
  const list = thread || [];
  if (!entry || entry.suppressed || !entry.state || !entry.summary || entry.messageCount !== list.length) return null;
  const last = list.reduce((acc, m) => Math.max(acc, (m && m.ts) || 0), 0);
  if (!last || now - last < RECAP_AFTER_MS) return null;
  return { state: entry.state, summary: entry.summary };
}

// ── Prochain message suggéré (pur) ──────────────────────────────────────────
// Bornes de ce qui part au modèle : la fin de l'échange suffit à deviner la
// suite, et l'appel se répète à chaque réponse.
const SUGGEST_MESSAGES = 6;
const SUGGEST_MSG_HEAD = 500;
const SUGGEST_MSG_TAIL = 1500;    // la fin compte plus : c'est là que l'assistant propose
const SUGGEST_MAX_CHARS = 160;

// Fin de conversation, en texte. Le littéral d'une bulle user prime sur son
// `content`, qui embarque le corps d'une skill. Rien d'avant une compaction.
function suggestionTranscript(thread) {
  const list = thread || [];
  const cut = list.reduce((acc, m, i) => (isCompactionEntry(m) ? i : acc), -1);
  return list.slice(cut + 1)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && !m.agentResult)
    .map(m => ({ role: m.role, text: String((m.displayText != null ? m.displayText : m.content) || '').trim() }))
    .filter(m => m.text)
    .slice(-SUGGEST_MESSAGES)
    .map(m => {
      const t = m.text.length <= SUGGEST_MSG_HEAD + SUGGEST_MSG_TAIL ? m.text
        : m.text.slice(0, SUGGEST_MSG_HEAD) + '\n[…]\n' + m.text.slice(-SUGGEST_MSG_TAIL);
      return (m.role === 'user' ? 'Utilisateur : ' : 'Assistant : ') + t;
    }).join('\n\n');
}

// Sortie du modèle → message proposable, ou ''. Le modèle ÉTIQUETTE la
// situation, le code décide : sans l'étiquette, il répondait à la place de
// l'utilisateur aux questions de l'assistant, en inventant son budget ou son
// interlocuteur (mesuré sur cinq modèles). Une sortie sans « SUITE » est
// refusée, y compris quand un message la suit.
function parseSuggestion(raw) {
  let t = String(raw || '');
  const thinkEnd = t.toLowerCase().lastIndexOf('</think>');
  if (thinkEnd !== -1) t = t.slice(thinkEnd + '</think>'.length);
  const lines = t.split('\n').map(l => l.trim()).filter(Boolean);
  const tag = /^[*_`#\s]*SUITE\b[*_`]*\s*[:\-–—]?\s*(.*)$/.exec(lines[0] || '');
  if (!tag) return '';
  const text = (tag[1] || lines[1] || '').replace(/^["'«“\s]+|["'»”\s]+$/g, '').replace(/\s+/g, ' ');
  // Trop long pour tenir dans le champ : ce n'est plus une suggestion.
  // Une commande (`/compact`) ne se propose pas : elle agirait à l'envoi.
  return text.length < 2 || text.length > SUGGEST_MAX_CHARS || text[0] === '/' ? '' : text;
}

// Suggestion à montrer pour ce fil, ou ''. Rattachée à la réponse par son
// horodatage : un message envoyé, une branche ou une compaction la périment
// sans qu'il faille l'effacer.
function suggestionFor(thread, suggestion) {
  const last = (thread || [])[(thread || []).length - 1];
  if (!last || last.role !== 'assistant' || !last.ts || !suggestion || suggestion.ts !== last.ts) return '';
  return typeof suggestion.text === 'string' ? suggestion.text : '';
}

// ── Mesures par réponse (pur) ───────────────────────────────────────────────
// Un échange enchaîne un appel au modèle par tour d'outils. Durée et coût se
// cumulent ; le débit ne porte que sur les phases de GÉNÉRATION (du premier au
// dernier delta utile), sinon l'attente et les outils l'écraseraient. Cf.
// docs/response-metrics.md.

// Phase de génération plus courte que ça : le serveur a rendu sa réponse d'un
// bloc (petit texte, appel d'outil livré entier). Le rapport n'y mesure rien.
const METRICS_MIN_GEN_MS = 250;

// Replie un appel (`timing` de streamCompletion, `usage` du serveur ou null)
// dans le cumul de l'échange. `acc` null : premier appel.
function foldCallTiming(acc, timing, usage) {
  const a = acc ? Object.assign({}, acc)
    : { calls: 0, modelMs: 0, ttft: null, genMs: 0, genTok: 0, out: 0, outKnown: true, cost: 0, costKnown: true };
  const t = timing || {};
  const u = usageDerived(usage);
  a.calls++;
  a.modelMs += Math.max(0, (t.end || 0) - (t.start || 0));
  if (a.calls === 1 && t.first) a.ttft = Math.max(0, t.first - t.start);
  if (u.outTokens == null) a.outKnown = false;
  else {
    a.out += u.outTokens;
    // Raisonnement compté par le serveur mais jamais streamé : ses tokens ont
    // été générés AVANT le premier delta, hors de la phase mesurée.
    const details = usage.completion_tokens_details || {};
    const hidden = t.sawReasoning ? 0 : (Number(details.reasoning_tokens) || 0);
    const genMs = (t.last || 0) - (t.first || 0);
    const tok = u.outTokens - hidden;
    if (t.first && genMs >= METRICS_MIN_GEN_MS && tok > 0) { a.genMs += genMs; a.genTok += tok; }
  }
  if (usage && typeof usage.cost === 'number' && isFinite(usage.cost)) a.cost += usage.cost;
  else a.costKnown = false;
  return a;
}

// Mesures telles que le message les PERSISTE : champs absents plutôt que nuls
// ou estimés. Un total de tokens ou un coût auquel il manque un appel n'est pas
// rendu — il se lirait comme un compte exact.
function responseMetrics(acc, totalMs) {
  if (!acc) return null;
  const out = { ms: Math.max(0, Math.round(totalMs || 0)), modelMs: Math.round(acc.modelMs), calls: acc.calls };
  if (acc.ttft != null) out.ttft = Math.round(acc.ttft);
  if (acc.genMs) { out.genMs = Math.round(acc.genMs); out.genTok = acc.genTok; }
  if (acc.outKnown) out.out = acc.out;
  if (acc.costKnown) out.cost = acc.cost;
  return out;
}

// Réponse reprise par « Continuer » : le message garde son identité, ses mesures
// s'additionnent. Le premier token reste celui de l'appel d'origine.
function mergeResponseMetrics(prev, next) {
  if (!prev || !next) return next || null;
  const out = {
    ms: prev.ms + next.ms, modelMs: prev.modelMs + next.modelMs, calls: prev.calls + next.calls,
  };
  if (prev.ttft != null) out.ttft = prev.ttft;
  const genMs = (prev.genMs || 0) + (next.genMs || 0);
  if (genMs) { out.genMs = genMs; out.genTok = (prev.genTok || 0) + (next.genTok || 0); }
  if (prev.out != null && next.out != null) out.out = prev.out + next.out;
  if (prev.cost != null && next.cost != null) out.cost = prev.cost + next.cost;
  return out;
}

function _frDecimal(n, digits) { return n.toFixed(digits).replace('.', ','); }

function formatMetricDuration(ms) {
  const s = Math.max(0, ms || 0) / 1000;
  if (s < 9.95) return _frDecimal(s, 1) + '\u00a0s';
  const r = Math.round(s);
  if (r < 60) return r + '\u00a0s';
  const min = Math.floor(r / 60), h = Math.floor(min / 60);
  const two = (n) => (n < 10 ? '0' : '') + n;
  if (!h) return min + '\u00a0min\u00a0' + two(r % 60) + '\u00a0s';
  return h + '\u00a0h\u00a0' + two(min % 60);
}

function formatMetricRate(m) {
  if (!m || !m.genMs || !m.genTok) return '';
  const r = m.genTok / (m.genMs / 1000);
  return (r < 9.95 ? _frDecimal(r, 1) : String(Math.round(r))) + '\u00a0tok/s';
}

// `usage.cost` : en dollars (OpenRouter, mesuré le 2026-12-23).
function formatMetricCost(cost) {
  if (!cost) return '0\u00a0$';
  if (cost < 0.0001) return '<\u00a00,0001\u00a0$';
  return _frDecimal(cost, cost < 0.01 ? 4 : cost < 1 ? 3 : 2) + '\u00a0$';
}

// Ligne visible sous la réponse.
function formatMetricsLine(m) {
  if (!m || m.ms == null) return '';
  return [formatMetricDuration(m.ms), formatMetricRate(m)].filter(Boolean).join(' · ');
}

// Détail, une mesure par ligne (l'infobulle garde les sauts de ligne).
function formatMetricsDetail(m) {
  if (!m || m.ms == null) return '';
  const sp = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  const lines = ['Durée\u00a0: ' + formatMetricDuration(m.ms)];
  const rest = m.ms - (m.modelMs || 0);
  if (m.calls > 1 && rest >= 100) {
    lines.push('dont modèle ' + formatMetricDuration(m.modelMs) + ', outils et attentes ' + formatMetricDuration(rest));
  }
  if (m.ttft != null) lines.push('Premier token\u00a0: ' + formatMetricDuration(m.ttft));
  if (formatMetricRate(m)) lines.push('Débit pendant la génération\u00a0: ' + formatMetricRate(m));
  if (m.out != null) lines.push('Tokens générés\u00a0: ' + sp(m.out));
  if (m.calls > 1) lines.push('Appels au modèle\u00a0: ' + m.calls);
  if (m.cost != null) lines.push('Coût\u00a0: ' + formatMetricCost(m.cost));
  return lines.join('\n');
}

// ── Décompte réel conservé (pur) ────────────────────────────────────────────
// Le décompte rapporté par le serveur est gardé sur la réponse qu'il décrit :
// `ctx: { in, base }`. `base` = poids ESTIMÉ du même contexte au même moment,
// sans ce qui change à chaque tour (date, résumés, restaurations). Au retour,
// le compte ne vaut que si ce poids est resté le même : outils, souvenirs ou
// fil modifiés entre-temps → estimation, comme avant.
const CTX_VOLATILE_SOURCES = ['context_date_model', 'summaries', 'local_restores'];

function contextBaseChars(manifest) {
  return ((manifest && manifest.entries) || []).reduce(
    (a, e) => (CTX_VOLATILE_SOURCES.includes(e.source) ? a : a + (e.chars || 0)), 0);
}

// Usage réel applicable au manifeste simulé, ou null. Seule la DERNIÈRE entrée
// du fil fait foi : un message envoyé, une compaction ou un aparté versé après
// la réponse rendent son décompte caduc. Rien sur le cache : sa part ne décrit
// que l'envoi passé.
function keptUsageFor(thread, manifest, model) {
  const last = (thread || [])[(thread || []).length - 1];
  if (!last || last.role !== 'assistant' || !last.ctx || last.model !== model) return null;
  if (!(last.ctx.in > 0) || last.ctx.base !== contextBaseChars(manifest)) return null;
  return { prompt_tokens: last.ctx.in };
}

// ── Moteur d'extraits de recherche (pur) ────────────────────────────────────
// Socle commun à TOUT ce qui doit montrer « où ça matche » : extraits d'aide
// (about_search), cartes de la sidebar, lignes de la palette, résultats de
// conv__list. Une seule mécanique de fenêtrage, pas une par surface — la
// première version de ce code vivait inline dans searchHelpContent, et le
// dupliquer pour l'UI aurait donné deux moteurs dérivant chacun de son côté.
//
// La sortie porte des OFFSETS, jamais du markup : c'est ce qui permet à l'UI de
// surligner sans re-chercher les mots dans un texte déjà ellipsé (impossible à
// faire juste — l'ellipse peut avaler une partie d'une occurrence), et à
// conv__list de servir le même extrait en texte nu au modèle.

// Découpe une requête en mots-clefs normalisés (minuscules, vides écartés).
// Point d'entrée unique : les appelants passent la requête brute.
function excerptKeywords(query) {
  return parseSearchTerms(query).map(t => t.text);
}

// Découpe une requête en TERMES de recherche : les groupes entre guillemets
// restent d'un bloc, le reste se coupe aux espaces.
//   nid de poule          → 3 termes libres
//   "nid de poule"        → 1 terme exact
//   "nid de poule" mairie → 2 termes, dont un exact
//
// Rend `[{text, exact}]`, minuscules, vides écartés. `exact` n'a d'effet que sur
// l'INTENTION affichée : un terme cité et un terme libre se cherchent de la même
// façon (sous-chaîne) — ce qui les distingue est qu'un terme cité contenant des
// espaces n'a pas été découpé, donc sa suite de mots doit se retrouver telle
// quelle. Le drapeau est conservé pour que l'appelant puisse le dire à l'usager
// si besoin, et pour que le parsing reste lisible.
//
// Guillemets droits ET typographiques : l'utilisateur qui tape sur un clavier
// français avec correction automatique obtient « " » ou « " », et une requête
// citée qui ne marche que dans un cas serait un piège silencieux.
// Un guillemet ouvrant jamais refermé ferme implicitement en fin de requête —
// c'est ce qui se passe pendant la frappe, et refuser la requête à ce moment-là
// ferait clignoter la liste entre deux caractères.
function parseSearchTerms(query) {
  const s = String(query == null ? '' : query).toLowerCase();
  const terms = [];
  const OPEN = '"\u201c\u201d\u00ab\u00bb';
  let i = 0;
  while (i < s.length) {
    const ch = s.charAt(i);
    if (/\s/.test(ch)) { i++; continue; }
    if (OPEN.indexOf(ch) >= 0) {
      // Fin = prochain guillemet quel qu'il soit, ou fin de requête (frappe en
      // cours). Le contenu est pris tel quel, espaces internes compris.
      let end = i + 1;
      while (end < s.length && OPEN.indexOf(s.charAt(end)) < 0) end++;
      const body = s.slice(i + 1, end).trim();
      if (body) terms.push({ text: body, exact: true });
      i = end + 1;
      continue;
    }
    let end = i;
    while (end < s.length && !/\s/.test(s.charAt(end)) && OPEN.indexOf(s.charAt(end)) < 0) end++;
    const word = s.slice(i, end);
    if (word) terms.push({ text: word, exact: false });
    i = end;
  }
  return terms;
}

// Toutes les occurrences de tous les mots-clefs dans `text`, en intervalles
// [start, end) triés et FUSIONNÉS quand ils se chevauchent ou se touchent.
// Deux mots-clefs qui se recouvrent (« conv » et « conversation ») donnent donc
// un seul intervalle, jamais deux <mark> imbriqués.
// Pure : ni DOM ni global.
function findMatchRanges(text, keywords) {
  const s = String(text == null ? '' : text);
  const lower = s.toLowerCase();
  const kws = (keywords || []).filter(Boolean);
  if (!s || !kws.length) return [];

  const raw = [];
  kws.forEach((kw) => {
    let from = 0;
    let idx;
    while ((idx = lower.indexOf(kw, from)) !== -1) {
      raw.push([idx, idx + kw.length]);
      from = idx + kw.length;
    }
  });
  raw.sort((a, b) => a[0] - b[0]);

  // Fusion des intervalles qui se chevauchent, se touchent, ou ne sont séparés
  // que par des BLANCS. Ce dernier cas est une règle d'aspect, pas de logique :
  // « chien de race » cherché mot à mot produit sinon trois marques séparées par
  // deux espaces nus, qui se lisent comme un zébrage plutôt que comme un passage
  // trouvé. Absorber le blanc rend une marque continue, sans rien changer à ce
  // qui a matché.
  // Bornée aux blancs exprès : absorber n'importe quoi souderait deux
  // occurrences réellement distinctes (« chien ET race » à dix mots d'écart)
  // en une marque qui recouvrirait le texte intercalaire.
  const merged = [];
  raw.forEach((r) => {
    const last = merged[merged.length - 1];
    const gapIsBlank = last && r[0] > last[1] && !s.slice(last[1], r[0]).trim();
    if (last && (r[0] <= last[1] || gapIsBlank)) last[1] = Math.max(last[1], r[1]);
    else merged.push(r.slice());
  });
  return merged.map(([start, end]) => ({ start, end }));
}

// Fenêtres d'extrait : chaque occurrence élargie de `radius` de part et d'autre,
// bornée au texte, puis fusion des fenêtres qui se chevauchent ou se touchent.
// Rendue séparément de `findMatchRanges` parce que les deux fusions n'ont pas le
// même grain : les occurrences fusionnent pour le surlignage, les fenêtres pour
// le découpage — un texte peut avoir deux occurrences distinctes (deux <mark>)
// dans une seule fenêtre (un seul extrait).
function matchWindows(text, keywords, radius) {
  const s = String(text == null ? '' : text);
  const r = Number(radius);
  const pad = isFinite(r) && r >= 0 ? Math.floor(r) : 0;
  const windows = [];
  findMatchRanges(s, keywords).forEach((m) => {
    const start = Math.max(0, m.start - pad);
    const end = Math.min(s.length, m.end + pad);
    const last = windows[windows.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else windows.push([start, end]);
  });
  return windows;
}

// UN extrait autour de la fenêtre demandée (la première par défaut), avec les
// offsets de surlignage RECALÉS sur le texte découpé.
//
// Rend `null` quand rien ne matche — un extrait vide et un extrait absent ne se
// distinguent pas à l'usage, et l'appelant doit pouvoir tester une seule chose.
// Sinon : { text, ranges, leading, trailing }, où `leading`/`trailing` disent si
// le texte est coupé de ce côté (l'ellipse est posée par le rendu, pas ici :
// l'inclure dans `text` décalerait les offsets d'un caractère, exactement le
// piège que cette fonction existe pour éviter).
//
// Le rognage des blancs de bord est fait AVANT le calcul des offsets, et les
// ranges sont décalés d'autant : c'est la seule façon de garder un extrait
// propre sans désaligner le surlignage.
function buildExcerpt(text, keywords, opts) {
  const s = String(text == null ? '' : text);
  const o = opts || {};
  const radius = o.radius != null ? o.radius : EXCERPT_RADIUS_DEFAULT;
  const windows = matchWindows(s, keywords, radius);
  const win = windows[o.windowIndex || 0];
  if (!win) return null;

  let [start, end] = win;
  const slice = s.slice(start, end);
  // Blancs de bord rognés, offsets décalés d'autant.
  const lead = slice.length - slice.replace(/^\s+/, '').length;
  const trail = slice.length - slice.replace(/\s+$/, '').length;
  start += lead;
  end -= trail;
  const out = s.slice(start, end);

  // Ranges relatifs au texte découpé, bornés à lui : une occurrence à cheval sur
  // le bord (possible quand `radius` est plus petit que le mot-clef) est tronquée
  // plutôt qu'écartée — le fragment visible reste surligné.
  const ranges = findMatchRanges(s, keywords)
    .filter((m) => m.end > start && m.start < end)
    .map((m) => ({ start: Math.max(0, m.start - start), end: Math.min(out.length, m.end - start) }));

  return { text: out, ranges, leading: start > 0, trailing: end < s.length };
}

// Rayon d'extrait par défaut, en caractères de part et d'autre de l'occurrence.
// Valeur historique de searchHelpContent, conservée pour l'outil ; les surfaces
// UI en passent un plus court (une carte de sidebar fait 264px de large).
const EXCERPT_RADIUS_DEFAULT = 100;

// Nombre max d'extraits renvoyés par topic par searchHelpContent — un
// mot-clef générique (« fichier », « conversation ») peut avoir 10+
// occurrences dans une section ; sans plafond la réponse de l'outil about_search
// explose. Au-delà, `truncated: true` signale au modèle qu'il reste des
// occurrences non montrées (il doit alors lire la section entière via `about`).
const HELP_SEARCH_MAX_EXCERPTS = 5;

// Cherche des mots-clefs dans les sections d'aide (help.md → HELP_CONTENT).
// Pure, testable QuickJS — ne lit aucun global, `helpContent` arrive en
// argument. Matching en ET : un topic n'est retourné que si TOUS les mots-clefs
// y apparaissent (insensible à la casse) — un OU noierait le résultat dès 2-3
// mots courants. Un extrait par OCCURRENCE de mot-clef (pas juste la première
// du premier mot-clef) : un extrait centré sur le 1er hit peut rater le
// passage pertinent si un autre mot-clef de la requête apparaît plus loin dans
// la section (payé en usage réel — Mistral concluant à tort à l'absence d'une
// fonctionnalité documentée plus bas). Fenêtres qui se chevauchent fusionnées
// en un seul extrait ; plafond HELP_SEARCH_MAX_EXCERPTS, au-delà `truncated: true`.
function searchHelpContent(helpContent, query) {
  const keywords = excerptKeywords(query);
  if (!helpContent || keywords.length === 0) return [];

  const results = [];
  Object.keys(helpContent).forEach((topic) => {
    const text = String(helpContent[topic] || '');
    const lower = text.toLowerCase();
    if (!keywords.every((kw) => lower.indexOf(kw) !== -1)) return;

    // Fenêtrage et fusion délégués au moteur commun ; ne reste ici que la mise
    // en forme propre à l'outil : ellipses matérialisées dans la chaîne (le
    // modèle reçoit du texte, pas des offsets) et plafond d'extraits.
    const windows = matchWindows(text, keywords, EXCERPT_RADIUS_DEFAULT);
    const truncated = windows.length > HELP_SEARCH_MAX_EXCERPTS;
    const excerpts = [];
    for (let i = 0; i < windows.length && i < HELP_SEARCH_MAX_EXCERPTS; i++) {
      const ex = buildExcerpt(text, keywords, { radius: EXCERPT_RADIUS_DEFAULT, windowIndex: i });
      if (ex) excerpts.push((ex.leading ? '…' : '') + ex.text + (ex.trailing ? '…' : ''));
    }

    results.push({ topic, excerpts, truncated });
  });
  return results;
}

// Abrège un nom de modèle pour l'affichage du bouton sélecteur du composer,
// où un nom long ("<auteur>/<modèle>:<variante>") pousse les pilules effort et
// tokens hors de la ligne. Deux paliers, dans cet ordre :
//   1. retrait du segment d'auteur (tout ce qui précède le DERNIER '/') ;
//   2. si ça ne suffit toujours pas, troncature de la FIN, remplacée par '…'.
// `maxChars` est un budget en caractères (dérivé d'une mesure de largeur côté
// appelant, cf. fitComposerRow dans ui.js). Le nom complet reste
// affiché tel quel dans la liste déroulée : cette fonction ne sert QUE au
// libellé du bouton.
// Pure : pas de DOM, testable sous QuickJS.
function shortenModelLabel(name, maxChars) {
  const full = String(name == null ? '' : name);
  const max = Math.floor(Number(maxChars));
  // Budget absent/absurde (mesure impossible, appel avant layout) → nom intact :
  // mieux vaut une pilule large qu'un libellé mutilé au hasard.
  if (!isFinite(max) || max <= 0) return full;
  if (full.length <= max) return full;

  // Palier 1 : l'auteur saute en entier. On coupe au DERNIER '/' pour absorber
  // les chemins à plusieurs segments (hf.co/<auteur>/<modèle>).
  const slash = full.lastIndexOf('/');
  const stripped = slash >= 0 ? full.slice(slash + 1) : full;
  if (stripped.length <= max) return stripped;

  // Palier 2 : troncature de fin. Le '…' occupe une place dans le budget ; en
  // dessous de 2 caractères il ne reste rien de signifiant, on renvoie le seul
  // '…' plutôt qu'une chaîne vide.
  if (max < 2) return '…';
  return stripped.slice(0, max - 1) + '…';
}

// Nombre de tokens arrondi du compteur de contexte : « 845 », « 13,9k »,
// « 145k », « 1,2M ». Une décimale sous 100k : une évacuation d'une centaine
// de tokens doit encore faire BAISSER la pilule (cf. docs/compaction.md, le
// compte figé d'avant correction) ; au-delà, le millier entier. « ,0 » tombe
// (« 13k »). Ce qui s'arrondirait à 100,0k ou 1000k passe au cran suivant.
// Entrée non numérique ou négative → « 0 ». Pure.
function compactTokenCount(n) {
  const v = Number(n);
  if (!isFinite(v) || v <= 0) return '0';
  if (v < 1000) return String(Math.round(v));
  const dec = (x) => String(x).replace('.', ',');
  const k1 = Math.round(v / 100) / 10;
  if (k1 < 100) return dec(k1) + 'k';
  const k = Math.round(v / 1000);
  if (k < 1000) return k + 'k';
  return dec(Math.round(v / 1e5) / 10) + 'M';
}

// Plafond de hauteur du menu déroulant d'Espaces, en pixels. La base
// `.model-menu` borne à 220px — justifié pour une liste de MODÈLES (un serveur
// Ollama en expose des centaines), inutilement serré pour des Espaces, dont le
// nombre reste humain : au-delà de ~7, un scroll apparaissait alors que la
// sidebar avait de la place à revendre.
// On rend ici la place réellement disponible sous le bouton : du bas de
// l'ancre jusqu'au bas du viewport, moins une marge de respiration.
// `SPACE_MENU_MIN_H` évite l'aberration d'un menu écrasé à quelques pixels
// quand le bouton est bas dans un viewport très court (le scroll interne
// reprend alors la main, ce qui est le comportement correct).
// Pure : arithmétique seule, le DOM est lu par l'appelant.
const SPACE_MENU_GAP_PX = 16;
const SPACE_MENU_MIN_H = 160;

function spaceMenuMaxHeight(anchorBottom, viewportHeight) {
  const bottom = Number(anchorBottom);
  const vh = Number(viewportHeight);
  // Mesure inexploitable (menu jamais ouvert, appel avant layout) → 0, que
  // l'appelant traduit en « ne pose rien », laissant le plafond CSS de base.
  if (!isFinite(bottom) || !isFinite(vh) || vh <= 0) return 0;
  return Math.max(SPACE_MENU_MIN_H, Math.floor(vh - bottom - SPACE_MENU_GAP_PX));
}

function sortedSpacesByName(spaces) {
  const arr = Array.isArray(spaces) ? spaces : [];
  const def = arr.filter(s => s.id === DEFAULT_SPACE_ID);
  const rest = arr.filter(s => s.id !== DEFAULT_SPACE_ID)
    .slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  return def.concat(rest);
}

// ── Badges d'activité (lot T-2) — résolution pure ───────────────────────────
// Deux états mutuellement exclusifs dans le temps sur une même conversation :
// 'working' (une génération est en vol) puis 'unread' (elle a fini pendant que
// l'utilisateur regardait ailleurs). Sur les surfaces d'AGRÉGATION (sélecteur
// d'espaces replié, hamburger), on n'affiche qu'UNE pastille, dans l'état
// gagnant — jamais un troisième état visuel « unread + working » : ce serait un
// vocabulaire supplémentaire, qui n'existerait qu'en agrégation. Le détail se
// lit au dépliage, où chaque ligne porte son propre état.
//
// Pure exprès (spec T-2) : la règle de résolution est la seule chose qu'on
// puisse se tromper à réécrire localement, elle est donc testable seule.
// Tolère n'importe quel itérable de chaînes, y compris des valeurs nulles
// (une surface sans état) — elles ne pèsent pas.
// `asking` (lot AY) : une question d'un serveur MCP attend l'utilisateur. Elle
// passe avant tout — c'est le seul état qui demande un geste, et l'appel reste
// suspendu tant qu'il n'est pas fait.
function resolveActivityBadge(states) {
  let working = false, unread = false;
  for (const s of (states || [])) {
    if (s === 'asking') return 'asking';   // gagne toujours, inutile de continuer
    if (s === 'unread') unread = true;
    if (s === 'working') working = true;
  }
  return unread ? 'unread' : (working ? 'working' : null);
}

// Compteur d'agents en cours (lot T-2bis) — règle d'apparition pure.
// Le compteur ne parle que quand il APPREND quelque chose : une génération
// unique qu'on regarde arriver est déjà signalée par le composer en mode stop,
// l'annoncer une seconde fois en haut à droite serait du bruit.
//
// `total` = nombre de LIGNES de l'inventaire (agentInventoryCount), PAS la
//   taille du registre `_activeGenerations`. La distinction n'est pas cosmétique :
//   un parent inerte qui attend ses agents n'a aucune entrée au registre, donc
//   avec cette source un agent seul donnait `total === 1` et la règle ci-dessous
//   masquait la pilule dès qu'on ouvrait le fil de cet agent — alors que le
//   parent en attente restait, lui, parfaitement tu par l'écran. La garde
//   `n === 1` n'est légitime que si la génération regardée est la SEULE chose
//   à annoncer, ce que seul l'inventaire sait dire.
// `screenOwned` = la conversation AFFICHÉE génère-t-elle ?
//
// Le nombre rendu est TOUJOURS le total, jamais « total - 1 » : afficher
// « 2 agents » alors que trois tournent serait un piège à confusion. La règle
// porte sur le seuil d'APPARITION, pas sur le comptage.
function resolveAgentCount(total, screenOwned) {
  const n = Number(total);
  if (!isFinite(n) || n <= 0) return 0;
  if (n === 1 && screenOwned) return 0;
  return Math.floor(n);
}

// Libellé de la pilule. Séparé du calcul pour rester testable sans DOM, et
// parce que le mot est un choix produit (Julien : « je tiens à Agent »).
function formatAgentCountLabel(n) {
  const c = Math.floor(Number(n) || 0);
  return c <= 0 ? '' : c + (c > 1 ? ' agents' : ' agent');
}

// ── Cap d'octets tenus en RAM (lot V-1) ──────────────────────────────────────
// Famille « octets tenus en RAM et adressables par un handle » : blob
// texte/binary d'un attachment, fichier de bibliothèque d'espace, et membre
// d'archive décompressé par docs__extract. Nom générique VOULU — la constante a
// remplacé l'ancien cap propre aux attachments quand le zip natif est devenu un
// troisième producteur d'octets soumis au même plafond.
//
// Déclarée ici (premier fichier du build) et non dans main.js : elle est lue
// depuis tools.js, qui est chargé AVANT main.js. Référencée UNIQUEMENT dans des
// corps de fonction (contrainte de portée inter-fichiers du test runner, cf.
// CLAUDE.md).
//
// Sa contrepartie aval est JS_EVAL_MEM_BYTES (tools.js), qui doit rester
// largement supérieure : un text() sur un blob de cette taille, plus une copie
// dans le code du modèle, vit dans la VM. Les désynchroniser recréerait la
// contradiction garde d'entrée / capacité aval déjà payée — un test d'ancrage
// sur la source réelle garde le rapport (run_build_unit_tests).
const MAX_INLINE_BYTES = 64 * 1024 * 1024;   // 64 Mo

// Libellé en mégaoctets d'une borne, pour un message d'interface (« 10 Mo »).
// DÉRIVÉ de la valeur, jamais écrit en dur : plusieurs de ces bornes sont
// configurables au build (storage.js), et un libellé littéral mentirait dès
// qu'un déploiement change la clé — le piège de la valeur en dur qui survit à
// côté de sa constante. Entier si la division tombe juste, une décimale sinon.
// Vit ici (et non près de ses appelants) parce que utils.js est le premier
// fichier chargé : main.js et tools.js l'appellent tous deux.
function capLabel(bytes) {
  const mo = (Number(bytes) || 0) / 1048576;
  return (Number.isInteger(mo) ? String(mo) : mo.toFixed(1)) + ' Mo';
}

// ── Archives zip : helpers purs (lot V-1) ────────────────────────────────────
// Le chemin d'extraction natif (fflate, ui.js/tools.js) n'est pas testable en
// QuickJS : il charge une lib CDN et lit IndexedDB. Ces quatre fonctions sont
// la part PURE de ce chemin — et c'est là que vivent les gardes, précisément
// pour qu'elles soient testables (mémoire project_extract_pure_helper_over_idb_stub).

// Signatures little-endian du format zip.
const ZIP_EOCD_SIG = 0x06054b50;   // End Of Central Directory
const ZIP_CDFH_SIG = 0x02014b50;   // Central Directory File Header

// Lectures little-endian sur un Uint8Array (pas de DataView : évite de dépendre
// du byteOffset d'une vue sur un buffer partagé).
function _zipU16(u8, p) { return u8[p] | (u8[p + 1] << 8); }
function _zipU32(u8, p) {
  return (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16)) + u8[p + 3] * 16777216;
}

// Décodage d'un nom de membre, sans TextDecoder (absent de QuickJS).
//
// Le format zip connaît DEUX encodages de nom, discriminés par le bit 11 du
// general purpose flag (« language encoding flag », APPNOTE 6.3.2) :
//   - bit 11 posé → UTF-8 (tout zip moderne : Info-ZIP, macOS, 7-Zip récents) ;
//   - bit 11 absent → jeu historique CP437 (archives Windows anciennes).
// Décoder un nom CP437 comme de l'UTF-8 rend du mojibake ou des U+FFFD, et le
// chemin devient INEXPLOITABLE : docs__extract compare `e.name === path` à
// l'identique, un nom mal décodé ne peut plus être ciblé. D'où la bifurcation.
//
// Le repli « latin-ish » (octet → même point de code) n'est pas CP437 exact —
// la vraie table diverge au-dessus de 0x7F (0x82 y vaut « é », pas « ‚ »). Il
// est retenu quand même parce qu'il est TOTAL et STABLE : chaque octet donne un
// caractère, distinct, et le nom reste un identifiant fidèle à comparer à
// lui-même. C'est ce qui compte ici — le nom sert à cibler un membre, pas à
// être joli. Une vraie table CP437 n'améliorerait que l'affichage.
function _zipDecodeName(u8, start, len, utf8) {
  let s = '';
  let i = start;
  const end = start + len;
  if (!utf8) {
    // Repli octet-à-octet : total, jamais de perte, jamais de U+FFFD.
    for (; i < end; i++) s += String.fromCharCode(u8[i]);
    return s;
  }
  while (i < end) {
    const c = u8[i];
    if (c < 0x80) { s += String.fromCharCode(c); i += 1; }
    else if (c < 0xe0 && i + 1 < end) {
      s += String.fromCharCode(((c & 0x1f) << 6) | (u8[i + 1] & 0x3f)); i += 2;
    } else if (c < 0xf0 && i + 2 < end) {
      s += String.fromCharCode(((c & 0x0f) << 12) | ((u8[i + 1] & 0x3f) << 6) | (u8[i + 2] & 0x3f));
      i += 3;
    } else if (i + 3 < end) {
      const cp = ((c & 0x07) << 18) | ((u8[i + 1] & 0x3f) << 12) |
                 ((u8[i + 2] & 0x3f) << 6) | (u8[i + 3] & 0x3f);
      const v = cp - 0x10000;
      s += String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
      i += 4;
    } else { s += '�'; i += 1; }
  }
  return s;
}

// Parse le CENTRAL DIRECTORY d'une archive zip → [{name, encrypted, size,
// compressedSize, directory}, …], ou `null` si l'EOCD est introuvable (pas un
// zip, ou tronqué).
//
// RAISON D'ÊTRE — la garde de chiffrement. fflate ne détecte PAS les membres
// protégés par mot de passe : vérifié par exécution sur un `zip -P`, il rend des
// octets chiffrés en prétendant avoir extrait du texte, SANS lever d'exception
// (AUDIT lot V §3). Le modèle recevrait du bruit binaire présenté comme du
// contenu de log. `filter` (le seul hook fflate avant décompression) n'expose
// que name/size/originalSize/compression — jamais le general purpose flag.
// Le lire nous-mêmes dans le central directory est le seul chemin.
//
// `size` (taille décompressée) est un champ DÉCLARATIF, donc falsifiable :
// il sert de garde PRÉVENTIVE (refuser avant d'allouer), jamais de vérité
// unique — le serveur mcp_docs avait la même prudence.
function parseZipCentralDirectory(u8) {
  if (!u8 || typeof u8.length !== 'number' || u8.length < 22) return null;

  // L'EOCD fait 22 octets + un commentaire de 0 à 65535 : balayer depuis la fin.
  let eocd = -1;
  const floor = Math.max(0, u8.length - 22 - 65535);
  for (let p = u8.length - 22; p >= floor; p--) {
    if (_zipU32(u8, p) === ZIP_EOCD_SIG) { eocd = p; break; }
  }
  if (eocd < 0) return null;

  const count = _zipU16(u8, eocd + 10);
  const cdOff = _zipU32(u8, eocd + 16);
  if (cdOff >= u8.length) return null;

  const entries = [];
  let p = cdOff;
  for (let k = 0; k < count; k++) {
    if (p + 46 > u8.length || _zipU32(u8, p) !== ZIP_CDFH_SIG) break;
    const gp = _zipU16(u8, p + 8);
    const csize = _zipU32(u8, p + 20);
    const size = _zipU32(u8, p + 24);
    const nlen = _zipU16(u8, p + 28);
    const elen = _zipU16(u8, p + 30);
    const clen = _zipU16(u8, p + 32);
    if (p + 46 + nlen > u8.length) break;
    const name = _zipDecodeName(u8, p + 46, nlen, (gp & 0x800) !== 0);   // bit 11 = nom UTF-8
    entries.push({
      name: name,
      encrypted: (gp & 1) === 1,   // bit 0 du general purpose flag
      size: size,
      compressedSize: csize,
      directory: name.charAt(name.length - 1) === '/',
    });
    p += 46 + nlen + elen + clen;
  }
  return entries;
}

// Garde zip-slip. Côté client il n'y a AUCUNE écriture disque (tout reste en
// mémoire, adressé par handle) : le risque n'est donc pas l'écrasement de
// fichier mais le ciblage ambigu d'un membre et la confusion d'affichage.
// La garde reste, et un membre rejeté est SIGNALÉ dans le listing, jamais
// silencieusement omis (un trou sans explication fait halluciner le modèle).
function isZipSlipPath(name) {
  const s = String(name == null ? '' : name).replace(/\\/g, '/');
  if (!s) return true;
  if (s.charAt(0) === '/') return true;              // absolu POSIX
  if (/^[a-zA-Z]:/.test(s)) return true;             // absolu Windows (C:…)
  const parts = s.split('/');
  for (const seg of parts) {
    if (seg === '..') return true;
  }
  return false;
}

// Type MIME d'un membre d'archive, déduit de son extension. Aucun mapping de ce
// genre n'existait dans le dépôt (vérifié) : les autres producteurs d'octets
// reçoivent leur mime du serveur MCP ou du File API du navigateur, un membre de
// zip n'a que son nom. Le mime décide ensuite de la CLASSE de stockage via
// _isTextualMime (resources.js) — d'où l'allowlist volontairement resserrée :
// dans le doute, application/octet-stream, donc classe 'binary', donc descripteur
// au lieu d'un inline. Se tromper vers le binaire est réversible (le modèle
// re-cible) ; se tromper vers l'inline injecterait des octets bruts.
//
// L'accord de cette table avec _isTextualMime (resources.js) — le consommateur
// qui traduit le mime en CLASSE de stockage — est gardé par un test croisé
// (tests/test-zip.js) : les deux vivent dans des fichiers différents, et
// élargir l'une sans regarder l'autre changerait en silence ce que le modèle
// reçoit. Un cas contre-intuitif y est figé : le .svg est du XML mais son mime
// image/svg+xml le range du côté BINAIRE, donc descripteur et non texte inline.
const ZIP_MEMBER_MIME_BY_EXT = {
  txt: 'text/plain', log: 'text/plain', md: 'text/markdown', csv: 'text/csv',
  tsv: 'text/tab-separated-values', json: 'application/json', ndjson: 'application/x-ndjson',
  jsonl: 'application/x-ndjson', xml: 'text/xml', html: 'text/html', htm: 'text/html',
  css: 'text/css', js: 'text/javascript', ts: 'text/plain', py: 'text/plain',
  sh: 'text/plain', yml: 'text/plain', yaml: 'text/plain', ini: 'text/plain',
  conf: 'text/plain', cfg: 'text/plain', sql: 'text/plain', rst: 'text/plain',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf', zip: 'application/zip',
};
function zipMemberMime(name) {
  const s = String(name == null ? '' : name);
  const dot = s.lastIndexOf('.');
  const slash = s.lastIndexOf('/');
  if (dot <= slash || dot === s.length - 1) return 'application/octet-stream';
  const ext = s.slice(dot + 1).toLowerCase();
  return ZIP_MEMBER_MIME_BY_EXT[ext] || 'application/octet-stream';
}

// Nom court d'un membre pour le record stocké : `logs/2026/pihole.log` →
// `pihole.log`. Le chemin complet reste dans l'ack (champ `path`) ; le record,
// lui, porte un nom lisible côté interface (bibliothèque, téléchargement).
function zipMemberBaseName(name) {
  const s = String(name == null ? '' : name).replace(/\\/g, '/');
  const parts = s.split('/');
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i]) return parts[i];
  }
  return 'membre';
}

// Décide du sort d'un membre visé par docs__extract, à partir des SEULES données
// du central directory. Pure et testable : c'est ici que vivent les quatre refus
// du chemin d'extraction, avant toute allocation (garde préventive, AUDIT §2 —
// on ne décompresse jamais pour découvrir après coup que c'était trop gros).
// Retourne { ok:true, entry } ou { ok:false, reason, message } — `message` est le
// texte rendu au modèle, cadré pour qu'il se re-cible dans le même tour.
function decideZipMemberExtraction(entries, path, maxBytes) {
  const list = entries || [];
  const want = String(path == null ? '' : path);
  if (!want) return { ok: false, reason: 'path', message: 'Chemin de membre manquant.' };

  let entry = null;
  for (const e of list) {
    if (e && e.name === want) { entry = e; break; }
  }
  if (!entry) {
    // Membre introuvable : lister les noms si peu nombreux (le modèle se
    // re-cible dans le tour), sinon renvoyer vers docs__list — recopier 400
    // noms dans un tool result coûterait plus que l'appel qu'on veut éviter.
    const names = [];
    for (const e of list) { if (e && !e.directory) names.push(e.name); }
    const tail = names.length && names.length <= 20
      ? ' Membres disponibles : ' + names.join(', ') + '.'
      : ' Appelle miaou__docs__list sur cette archive pour obtenir les chemins exacts.';
    return { ok: false, reason: 'missing', message: 'Membre introuvable : ' + want + '.' + tail };
  }
  if (entry.directory) {
    return { ok: false, reason: 'directory',
      message: 'Ce chemin désigne un répertoire, pas un fichier : ' + want + '.' };
  }
  // Garde du lot (AUDIT §3) : fflate extrait un membre chiffré SANS lever
  // d'erreur, en rendant des octets bruts que le modèle lirait comme du texte.
  if (entry.encrypted) {
    return { ok: false, reason: 'encrypted',
      message: 'Membre chiffré (archive protégée par mot de passe) : ' + want +
        '. MIAOU ne peut pas le déchiffrer — son contenu extrait serait du bruit binaire.' };
  }
  if (isZipSlipPath(entry.name)) {
    return { ok: false, reason: 'unsafe',
      message: 'Chemin de membre non sûr (absolu ou remontant), refusé : ' + want + '.' };
  }
  const cap = Number(maxBytes) || 0;
  if (cap && Number(entry.size) > cap) {
    // REFUS explicite, jamais troncature (doctrine du cap js__eval, piège 25).
    return { ok: false, reason: 'cap',
      message: 'Membre trop volumineux : ' + humanSize(entry.size) + ' décompressés, ' +
        'au-delà de la limite de ' + humanSize(cap) + '. Cible un membre plus petit.' };
  }
  return { ok: true, entry: entry };
}

// ── Archives zip : création (lot V-2) ────────────────────────────────────────
// Part PURE du chemin de création (docs__pack, tools.js) : le nom de membre et
// la validation du plan. Même discipline qu'en V-1 — les gardes vivent dans le
// pur pour être testables sans stub IDB ni lib CDN.

// Extension canonique par mime. Table SÉPARÉE de ZIP_MEMBER_MIME_BY_EXT, pas
// une inversion : celle-ci n'est PAS injective (douze extensions rendent
// text/plain), donc l'inverser programmatiquement donnerait le dernier
// représentant itéré — text/plain → rst, absurde. Deux tables écrites à la main
// sont plus honnêtes qu'une dérivation qui n'en est pas une ; leur accord est
// gardé par un test croisé (tests/test-zip.js), sur le modèle exact du contrat
// zipMemberMime × _isTextualMime livré en clôture V-1. Ajouter une extension
// d'un côté sans l'autre casse ce test — c'est son seul rôle.
const ZIP_EXT_BY_MIME = {
  'text/plain': 'txt', 'text/markdown': 'md', 'text/csv': 'csv',
  'text/tab-separated-values': 'tsv', 'application/json': 'json',
  'application/x-ndjson': 'jsonl', 'text/xml': 'xml', 'text/html': 'html',
  'text/css': 'css', 'text/javascript': 'js', 'image/png': 'png',
  'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/svg+xml': 'svg', 'application/pdf': 'pdf', 'application/zip': 'zip',
};

// Nom de membre d'archive dérivé d'un record, dédupliqué contre `taken` (Set).
//
// La déduplication N'EST PAS cosmétique : zipSync prend un objet { nom: octets },
// donc deux membres homonymes s'écrasent SILENCIEUSEMENT — propriété de l'objet
// JS, pas de fflate. Or deux ressources produites dans la même conversation
// portent très souvent le même nom (rapport.md, sortie.txt).
//
// Le nom produit est un IDENTIFIANT : c'est par lui que docs__list puis
// docs__extract reciblent le membre (comparaison stricte e.name === path). Il
// doit donc faire l'ALLER-RETOUR par _zipDecodeName — leçon payée en clôture V-1
// sur les noms non-UTF-8, où un nom qui ne revient pas à l'identique rend le
// membre inatteignable. zipSync encode en UTF-8 et pose le bit 11, donc la
// branche UTF-8 est prise et l'aller-retour est structurellement sûr ; on s'en
// tient malgré tout à ce que le nom d'origine porte, sans jamais le ré-encoder.
function buildZipMemberName(record, taken) {
  const rec = record || {};
  const set = taken && typeof taken.has === 'function' ? taken : null;

  // Base : le nom du record, sinon son id. Le chemin est retiré par la fonction
  // qui le fait déjà (V-1), jamais une seconde découpe écrite ici.
  let base = String(rec.name == null ? '' : rec.name).trim();
  if (!base) base = String(rec.id == null ? '' : rec.id).trim();
  base = base ? zipMemberBaseName(base) : '';
  if (!base || base === '.' || base === '..') base = 'membre';

  // Extension : déduite du mime seulement si la base n'en porte pas déjà.
  const dot = base.lastIndexOf('.');
  const hasExt = dot > 0 && dot < base.length - 1;
  let stem = base, ext = '';
  if (hasExt) {
    stem = base.slice(0, dot);
    ext = base.slice(dot + 1);
  } else {
    const mime = String(rec.mime == null ? '' : rec.mime).toLowerCase().split(';')[0].trim();
    ext = ZIP_EXT_BY_MIME[mime] || 'bin';
  }

  // Déduplication : l'incrément s'insère AVANT l'extension (rapport-2.md), jamais
  // après — rapport.md-2 perdrait l'association d'extension et serait illisible.
  // La casse n'est PAS normalisée : le zip est sensible à la casse, et Rapport.md
  // face à rapport.md sont deux membres distincts.
  const join = function(s) { return ext ? s + '.' + ext : s; };
  let candidate = join(stem);
  if (!set) return candidate;
  let n = 2;
  while (set.has(candidate)) {
    candidate = join(stem + '-' + n);
    n++;
  }
  return candidate;
}

// Chemin de membre EFFECTIF, à partir du record et du `path` DEMANDÉ par le
// modèle. C'est la seule fonction qui décide d'un nom de membre à la création :
// buildZipMemberName reste la dérivation « depuis le record », appelée ici.
//
// Quatre branches, et leur point commun est la DEDUP, clefée sur le chemin
// COMPLET dans `taken` (jamais sur le basename : `a/x.md` et `b/x.md` sont deux
// membres légitimes, les refuser serait faux) :
//   - pas de `path` → dérivation historique, dedup incluse ;
//   - `path` finissant par `/` → dossier + nom dérivé du record, dedup DANS ce
//     dossier (« range ça là » sans avoir à renommer) ;
//   - `path` nommant un fichier → pris LITTÉRALEMENT, sans complétion
//     d'extension, et SANS dedup : une collision est un REFUS ;
//   - `path` vide, `.`/`..`, ou zip-slip → refus.
//
// Pourquoi dedup d'un côté et refus de l'autre : un nom HÉRITÉ qui collide est
// un accident que MIAOU rattrape (deux ressources d'une même conversation
// s'appellent très souvent rapport.md) ; un chemin ÉCRIT DEUX FOIS par le modèle
// est une erreur de sa part, et le renommer en silence la lui cacherait. La
// distinction porte sur l'origine du nom, pas sur sa forme.
//
// Retourne { ok:true, name } ou { ok:false, message } — même forme que
// validateZipPlan et decideZipMemberExtraction : le message est rendu au modèle
// en result TEXTE non-isError, pour qu'il se re-cible dans le même tour.
function resolveZipMemberPath(record, path, taken) {
  const set = taken && typeof taken.has === 'function' ? taken : null;
  const raw = String(path == null ? '' : path).replace(/\\/g, '/').trim();

  // Pas de path : comportement historique, inchangé.
  if (!raw) return { ok: true, name: buildZipMemberName(record, set) };

  // Zip-slip (absolu, remontant) : garde RÉUTILISÉE, jamais réécrite. Elle
  // protège désormais un chemin RÉDIGÉ par le modèle et non plus seulement un
  // chemin lu dans une archive — même code, posture de menace différente.
  if (isZipSlipPath(raw)) {
    return { ok: false,
      message: 'Chemin de membre non sûr (absolu ou remontant), refusé : ' + path +
        '. Donne un chemin relatif, par exemple « machins/machin.json ».' };
  }

  const endsWithSlash = raw.charAt(raw.length - 1) === '/';
  // Segments significatifs. Un segment vide (« a//b ») ou « . » est écarté :
  // zipSync les écrirait tels quels et le membre deviendrait inciblable.
  const segs = [];
  for (const seg of raw.split('/')) {
    const s = seg.trim();
    if (!s || s === '.') continue;
    segs.push(s);
  }
  if (!segs.length) {
    return { ok: false,
      message: 'Chemin de membre vide, refusé. Donne un nom de fichier, ' +
        'ou un dossier terminé par « / » pour garder le nom d\'origine.' };
  }

  // Dossier seul : le nom vient du record, dedup APPLIQUÉE dans ce dossier.
  // Le préfixe passe à buildZipMemberName par un Set dérivé, pour que
  // l'incrément (rapport-2.md) porte sur le nom et jamais sur le dossier.
  if (endsWithSlash) {
    const dir = segs.join('/') + '/';
    const local = new Set();
    if (set) {
      for (const t of set) {
        if (typeof t === 'string' && t.indexOf(dir) === 0) local.add(t.slice(dir.length));
      }
    }
    return { ok: true, name: dir + buildZipMemberName(record, local) };
  }

  // Fichier nommé : littéral. Pas de complétion d'extension — s'il nomme, c'est
  // sa responsabilité de bien le faire.
  const name = segs.join('/');
  if (set && set.has(name)) {
    return { ok: false,
      message: 'Deux membres porteraient le chemin « ' + name + ' » dans l\'archive. ' +
        'Ce chemin est demandé explicitement : donne-lui un nom distinct, ' +
        'l\'un écraserait l\'autre.' };
  }
  return { ok: true, name: name };
}

// Nom du FICHIER d'archive produit (pas d'un membre), rédigé par le modèle donc
// jamais pris tel quel. Trois garanties, dans cet ordre :
//   - le chemin est retiré (zipMemberBaseName) : le nom finit dans un record et
//     dans un téléchargement, un `../` ou un `/etc/` n'y a aucun sens ;
//   - l'extension .zip est garantie, sans jamais la doubler (« a.zip » reste
//     « a.zip », jamais « a.zip.zip ») : le record porte le mime application/zip,
//     un nom qui le contredirait tromperait l'utilisateur au téléchargement ;
//   - un nom vide ou réduit à néant par le nettoyage retombe sur archive.zip.
// La casse n'est pas normalisée (« Rapport.ZIP » garde la sienne) — jamais
// normaliser la casse d'un champ rédigé par le modèle.
function normalizeArchiveName(name) {
  let s = String(name == null ? '' : name).trim();
  s = s ? zipMemberBaseName(s) : '';
  if (!s || s === '.' || s === '..') return 'archive.zip';
  if (/\.zip$/i.test(s)) {
    // « .zip » nu : le stem est vide, le nom serait invisible dans une liste.
    return s.length > 4 ? s : 'archive.zip';
  }
  return s + '.zip';
}

// Garde de dernier ressort sur le plan d'archive — [{ name, size }], pas les
// octets. Retourne { ok:true } ou { ok:false, reason, message }, même forme que
// decideZipMemberExtraction : `message` est le texte rendu au modèle, cadré pour
// qu'il se re-cible dans le même tour.
//
// Le doublon est refusé ICI bien que buildZipMemberName soit censé l'avoir
// évité : les deux fonctions composent, et une composition non gardée est
// exactement ce qui a coûté le contrat zipMemberMime × _isTextualMime en V-1.
// L'écrasement silencieux étant le mode de défaillance visé, la garde reste.
//
// Le cap porte sur le total NON COMPRESSÉ, en AMONT : c'est le pic RAM (les
// entrées sont déjà en mémoire, zipSync construit la sortie par-dessus). Refuser
// APRÈS compression aurait déjà payé le coût mémoire qu'on prétend éviter —
// inverse exact de la garde préventive de V-1.
function validateZipPlan(entries) {
  const list = Array.isArray(entries) ? entries : null;
  if (!list || !list.length) {
    return { ok: false, reason: 'empty',
      message: 'Aucune ressource à archiver : passe au moins un handle.' };
  }

  const seen = {};
  let total = 0;
  for (const e of list) {
    const name = String(e && e.name != null ? e.name : '');
    if (!name) {
      return { ok: false, reason: 'unsafe', message: 'Nom de membre vide, refusé.' };
    }
    if (isZipSlipPath(name)) {
      return { ok: false, reason: 'unsafe',
        message: 'Nom de membre non sûr (absolu ou remontant), refusé : ' + name + '.' };
    }
    if (Object.prototype.hasOwnProperty.call(seen, name)) {
      return { ok: false, reason: 'duplicate',
        message: 'Deux membres porteraient le même nom dans l\'archive : ' + name +
          '. Un nom en écraserait l\'autre silencieusement.' };
    }
    seen[name] = true;
    total += Number(e && e.size) || 0;
  }

  const cap = MAX_INLINE_BYTES;
  if (total > cap) {
    return { ok: false, reason: 'cap',
      message: 'Archive trop volumineuse : ' + humanSize(total) + ' à compresser, ' +
        'au-delà de la limite de ' + humanSize(cap) + '. Archive moins de ressources à la fois.' };
  }
  return { ok: true };
}

// ── Modification d'une archive existante (docs__pack avec `base`) ────────────
// fflate n'écrit que des archives NEUVES : aucune API ne recopie un membre déjà
// compressé. Tout décompresser puis tout recompresser coûterait le temps et la
// RAM de l'archive entière, et échouerait en silence sur un membre chiffré
// (fflate le « décompresse » en bruit sans lever d'erreur, cf. plus haut).
//
// Le format permet mieux : le central directory est EN FIN de fichier, et chaque
// membre y est un segment d'octets autonome (en-tête local + données compressées
// + data descriptor éventuel). Modifier = recopier tels quels les segments
// gardés, coller derrière ceux des nouveaux membres, puis réécrire le central
// directory (offsets recalculés) et l'EOCD. Les nouveaux membres sont compressés
// par fflate dans une mini-archive dont on reprend les segments : on n'a ni CRC
// ni deflate à écrire soi-même, seulement des octets à déplacer.
//
// Tout ce qui suit est PUR et opère sur des Uint8Array — le handler ne fait que
// résoudre des handles, appeler zipSync sur les ajouts et stocker le résultat.

const ZIP_LFH_SIG = 0x04034b50;   // Local File Header

function _zipPut16(u8, p, v) { u8[p] = v & 0xff; u8[p + 1] = (v >>> 8) & 0xff; }
function _zipPut32(u8, p, v) {
  u8[p] = v & 0xff; u8[p + 1] = (v >>> 8) & 0xff;
  u8[p + 2] = (v >>> 16) & 0xff; u8[p + 3] = (v >>> 24) & 0xff;
}

// Un enregistrement Zip64 (record + locator, entre le central directory et
// l'EOCD) peut être posé SANS nécessité : Info-ZIP le fait dès que l'entrée est
// un flux (`zip -`), la taille n'étant pas connue d'avance. Si chacune de ses
// valeurs recoupe celle de l'EOCD classique, rien n'y est saturé et il est
// REDONDANT : la réécriture peut l'omettre sans rien perdre. Tout écart — une
// valeur qui ne tient réellement qu'en 64 bits — laisse l'archive refusée.
function _zip64RecordIsRedundant(u8, eocd, count, cdSize, cdOffset) {
  const loc = eocd - 20;
  if (loc < 0 || _zipU32(u8, loc) !== 0x07064b50) return false;
  if (_zipU32(u8, loc + 12) !== 0) return false;              // offset 64 bits > 4 Go
  const rec = _zipU32(u8, loc + 8);
  if (rec !== cdOffset + cdSize || rec + 56 > loc || _zipU32(u8, rec) !== 0x06064b50) return false;
  if (_zipU32(u8, rec + 8) !== 0 || rec + 12 + _zipU32(u8, rec + 4) !== loc) return false;
  const hi = function(p) { return _zipU32(u8, p + 4) !== 0; };
  if (hi(rec + 24) || hi(rec + 32) || hi(rec + 40) || hi(rec + 48)) return false;
  return _zipU32(u8, rec + 32) === count && _zipU32(u8, rec + 40) === cdSize &&
         _zipU32(u8, rec + 48) === cdOffset;
}

// Géométrie COMPLÈTE d'une archive, pour la réécrire — là où
// parseZipCentralDirectory ne sert qu'à la lister et tolère une archive abîmée
// (elle s'arrête au premier en-tête illisible et rend ce qu'elle a lu). Ici la
// tolérance serait fautive : réécrire une archive mal comprise produirait un
// fichier corrompu présenté comme réussi. Tout écart est donc un REFUS nommé :
//   - EOCD introuvable, ou suivi d'octets hors commentaire ;
//   - archive multi-volumes ;
//   - Zip64 (compte, taille ou offset saturé à 0xFFFF / 0xFFFFFFFF) — hors de
//     portée sous MAX_INLINE_BYTES, mais le seul signe d'un Zip64 est cette
//     saturation, et la prendre pour une vraie valeur corromprait tout ;
//   - central directory qui ne tombe pas pile entre son offset et l'EOCD
//     (données en tête d'un auto-extractible, Zip64 réel) — sauf un
//     enregistrement Zip64 redondant, omis à la réécriture ;
//   - en-tête local absent à l'offset annoncé, ou segment trop court pour ses
//     données.
// Le SEGMENT d'un membre court de son offset local jusqu'à l'offset local
// suivant (ou le central directory) : c'est ce qui dispense de calculer la
// longueur d'un data descriptor (bit 3), qui n'a pas de taille fixe.
// Rend { ok:true, entries:[{name, cdStart, cdLen, localOffset, segEnd}],
// cdOffset, cdSize, eocdOffset, comment } ou { ok:false, message }.
function parseZipLayout(u8) {
  const bad = function(why) {
    return { ok: false, message: 'Archive non modifiable : ' + why + '.' };
  };
  if (!u8 || typeof u8.length !== 'number' || u8.length < 22) return bad('ce n\'est pas une archive zip');

  let eocd = -1;
  const floor = Math.max(0, u8.length - 22 - 65535);
  for (let p = u8.length - 22; p >= floor; p--) {
    if (_zipU32(u8, p) === ZIP_EOCD_SIG) { eocd = p; break; }
  }
  if (eocd < 0) return bad('ce n\'est pas une archive zip');

  const commentLen = _zipU16(u8, eocd + 20);
  if (eocd + 22 + commentLen !== u8.length) return bad('octets inattendus en fin d\'archive');
  if (_zipU16(u8, eocd + 4) !== 0 || _zipU16(u8, eocd + 6) !== 0) return bad('archive en plusieurs volumes');
  const count = _zipU16(u8, eocd + 10);
  const cdSize = _zipU32(u8, eocd + 12);
  const cdOffset = _zipU32(u8, eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return bad('format Zip64');
  if (_zipU16(u8, eocd + 8) !== count) return bad('archive en plusieurs volumes');
  if (cdOffset + cdSize !== eocd && !_zip64RecordIsRedundant(u8, eocd, count, cdSize, cdOffset)) {
    return bad('répertoire central mal placé (archive auto-extractible, ou Zip64 réel)');
  }

  const cdEnd = cdOffset + cdSize;
  const entries = [];
  let p = cdOffset;
  for (let k = 0; k < count; k++) {
    if (p + 46 > cdEnd || _zipU32(u8, p) !== ZIP_CDFH_SIG) return bad('répertoire central illisible');
    const csize = _zipU32(u8, p + 20);
    const size = _zipU32(u8, p + 24);
    const nlen = _zipU16(u8, p + 28);
    const len = 46 + nlen + _zipU16(u8, p + 30) + _zipU16(u8, p + 32);
    const localOffset = _zipU32(u8, p + 42);
    if (p + len > cdEnd) return bad('répertoire central illisible');
    if (csize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) return bad('format Zip64');
    if (_zipU16(u8, p + 34) !== 0) return bad('archive en plusieurs volumes');
    const gp = _zipU16(u8, p + 8);
    entries.push({
      name: _zipDecodeName(u8, p + 46, nlen, (gp & 0x800) !== 0),
      cdStart: p, cdLen: len, localOffset: localOffset, csize: csize,
    });
    p += len;
  }
  if (p !== cdEnd) return bad('répertoire central illisible');

  // Segments : triés par offset local, chacun court jusqu'au suivant.
  const byOffset = entries.slice().sort(function(a, b) { return a.localOffset - b.localOffset; });
  if (byOffset.length && byOffset[0].localOffset !== 0) return bad('données en tête d\'archive (auto-extractible ?)');
  for (let i = 0; i < byOffset.length; i++) {
    const e = byOffset[i];
    const end = i + 1 < byOffset.length ? byOffset[i + 1].localOffset : cdOffset;
    if (end === e.localOffset) return bad('deux membres partagent le même emplacement');
    if (e.localOffset + 30 > end || _zipU32(u8, e.localOffset) !== ZIP_LFH_SIG) return bad('en-tête local introuvable');
    const head = 30 + _zipU16(u8, e.localOffset + 26) + _zipU16(u8, e.localOffset + 28);
    if (e.localOffset + head + e.csize > end) return bad('membre tronqué');
    e.segEnd = end;
  }

  return {
    ok: true, entries: entries, cdOffset: cdOffset, cdSize: cdSize, eocdOffset: eocd,
    comment: u8.subarray(eocd + 22, eocd + 22 + commentLen),
  };
}

// Membres RETIRÉS d'une archive, depuis les chemins demandés par le modèle.
// Un chemin est comparé à l'IDENTIQUE au nom du membre (même contrat que
// docs__extract : c'est le nom rendu par docs__list) ; terminé par « / », il
// vise le dossier ET tout ce qu'il contient. Un chemin qui ne désigne rien est
// un REFUS nommé, jamais ignoré : sinon le modèle annoncerait avoir retiré un
// fichier resté dans l'archive.
// Rend { ok:true, drop:Set<nom> } ou { ok:false, message }.
function resolveZipRemovals(names, removes) {
  const list = Array.isArray(names) ? names : [];
  const drop = new Set();
  const asked = Array.isArray(removes) ? removes : [];
  for (const r of asked) {
    const path = String(r == null ? '' : r);
    if (!path) return { ok: false, message: 'Chemin à retirer vide, refusé.' };
    const isDir = path.charAt(path.length - 1) === '/';
    let hit = 0;
    for (const n of list) {
      if (n === path || (isDir && n.indexOf(path) === 0)) { drop.add(n); hit++; }
    }
    if (!hit) {
      return { ok: false,
        message: 'Aucun membre « ' + path + ' » dans l\'archive de base : rien n\'a été retiré. ' +
          'Le chemin doit être exactement celui rendu par docs__list (un dossier se termine par « / »).' };
    }
  }
  return { ok: true, drop: drop };
}

// Chemin d'un membre AJOUTÉ à une archive existante. Même régime que
// resolveZipMemberPath (qu'elle appelle), avec une distinction de plus : la
// collision avec un membre de la BASE.
//   - chemin de fichier explicite qui existe dans la base → REMPLACEMENT
//     (`replaces: true`). C'est le seul moyen de nommer un membre à remplacer, et
//     écrire le chemin exact d'un membre existant est un geste sans ambiguïté ;
//   - nom hérité (pas de path, ou dossier « / ») → dedup CONTRE la base aussi :
//     une collision y est un accident, comme entre deux ajouts.
// Deux AJOUTS au même chemin explicite restent un refus (resolveZipMemberPath).
// `added` : chemins déjà pris par les ajouts ; `base` : membres gardés de la base
// (retraits déjà déduits — un membre retiré ne provoque plus de dedup).
function resolveZipEditMemberPath(record, path, added, base) {
  const raw = String(path == null ? '' : path).replace(/\\/g, '/').trim();
  const explicitFile = !!raw && raw.charAt(raw.length - 1) !== '/';
  if (explicitFile) {
    const r = resolveZipMemberPath(record, path, added);
    if (!r.ok) return r;
    return { ok: true, name: r.name, replaces: !!(base && base.has(r.name)) };
  }
  const union = new Set(added ? Array.from(added) : []);
  if (base) for (const n of base) union.add(n);
  const r = resolveZipMemberPath(record, path, union);
  if (!r.ok) return r;
  return { ok: true, name: r.name, replaces: false };
}

// Garde de dernier ressort sur une MODIFICATION : une opération vide (ni ajout,
// ni retrait, ni renommage) produirait une copie à l'identique sous un autre id ; une archive
// vidée de tout est presque sûrement une erreur de ciblage ; et le cap porte sur
// base + ajouts non compressés, pic RAM réel (la base est recopiée, pas
// décompressée, mais elle est en mémoire avec la sortie). Les ajouts eux-mêmes
// sont validés par validateZipPlan, appelée à côté.
function validateZipEditPlan(baseBytes, addEntries, dropCount, keptCount, renameCount) {
  const adds = Array.isArray(addEntries) ? addEntries : [];
  if (!adds.length && !dropCount && !renameCount) {
    return { ok: false, reason: 'noop',
      message: 'Rien à modifier : donne des ressources à ajouter (handles), des chemins à retirer (remove) ' +
        'ou des membres à renommer (rename).' };
  }
  if (!adds.length && !keptCount) {
    return { ok: false, reason: 'empty',
      message: 'L\'archive résultante serait vide : tous ses membres seraient retirés.' };
  }
  let total = Number(baseBytes) || 0;
  for (const e of adds) total += Number(e && e.size) || 0;
  if (total > MAX_INLINE_BYTES) {
    return { ok: false, reason: 'cap',
      message: 'Archive trop volumineuse : ' + humanSize(total) + ' (base comprise), ' +
        'au-delà de la limite de ' + humanSize(MAX_INLINE_BYTES) + '.' };
  }
  if (keptCount + adds.length > 0xfffe) {
    return { ok: false, reason: 'cap', message: 'Trop de membres pour une archive zip classique.' };
  }
  return { ok: true };
}

// Encodage UTF-8 d'un nom de membre, sans TextEncoder (absent de QuickJS).
// Réciproque de la branche UTF-8 de _zipDecodeName : un nom renommé doit faire
// l'aller-retour à l'identique, sinon le membre devient inciblable.
function _zipEncodeUtf8(str) {
  const out = [];
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return new Uint8Array(out);
}

// Champ extra d'un membre RENOMMÉ, privé de son « Unicode Path Extra Field »
// (0x7075, Info-ZIP). Ce bloc porte une seconde copie du nom, en UTF-8, que les
// lecteurs qui le connaissent PRÉFÈRENT au nom de l'en-tête : le garder ferait
// réapparaître l'ancien nom chez eux, renommage silencieusement annulé. Tout
// autre bloc (Zip64, horodatages, AES…) est gardé tel quel. Un extra mal formé
// est rendu intact plutôt que tronqué au hasard.
function _zipStripUnicodePathExtra(extra) {
  const keep = [];
  let p = 0;
  while (p + 4 <= extra.length) {
    const id = extra[p] | (extra[p + 1] << 8);
    const len = extra[p + 2] | (extra[p + 3] << 8);
    if (p + 4 + len > extra.length) return extra;
    if (id !== 0x7075) keep.push(extra.subarray(p, p + 4 + len));
    p += 4 + len;
  }
  if (p !== extra.length) return extra;
  let n = 0;
  for (const k of keep) n += k.length;
  const out = new Uint8Array(n);
  let w = 0;
  for (const k of keep) { out.set(k, w); w += k.length; }
  return out;
}

// Renommages demandés par le modèle → Map(nom d'origine → nouveau nom). Règles :
//   - `from` comparé à l'IDENTIQUE (nom rendu par docs__list) ; terminé par
//     « / », il renomme le dossier ET tout son contenu, par préfixe — `to` doit
//     alors être un dossier (« / » final) lui aussi ;
//   - un `from` sans effet, déjà retiré, ou visé par deux renommages est un
//     REFUS nommé : jamais un renommage annoncé qui n'a pas eu lieu ;
//   - `to` passe la garde zip-slip et ses segments vides ou « . » sont refusés
//     (même exigence d'identifiant que resolveZipMemberPath) ;
//   - collision du nom final avec un membre gardé ou un autre renommage →
//     REFUS. Jamais un écrasement : remplacer reste le rôle de `handles`.
// `names` : membres de la base ; `drop` : retraits déjà résolus.
// Rend { ok:true, map } ou { ok:false, message }.
function resolveZipRenames(names, renames, drop) {
  const list = Array.isArray(names) ? names : [];
  const asked = Array.isArray(renames) ? renames : [];
  const dropped = drop && typeof drop.has === 'function' ? drop : new Set();
  const map = new Map();
  const fail = function(m) { return { ok: false, message: m }; };
  for (const r of asked) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) {
      return fail('Chaque entrée de rename doit être un objet { from, to } — reçu : ' + JSON.stringify(r) + '.');
    }
    const from = String(r.from == null ? '' : r.from);
    const to = String(r.to == null ? '' : r.to).replace(/\\/g, '/').trim();
    if (!from) return fail('Renommage sans « from », refusé.');
    if (!to) return fail('Renommage de « ' + from + ' » sans « to », refusé.');
    const isDir = from.charAt(from.length - 1) === '/';
    if (isDir !== (to.charAt(to.length - 1) === '/')) {
      return fail('Renommage de « ' + from + ' » vers « ' + to + ' » : un dossier (terminé par « / ») ' +
        'se renomme en dossier, un fichier en fichier.');
    }
    if (isZipSlipPath(to)) return fail('Nouveau nom non sûr (absolu ou remontant), refusé : ' + to + '.');
    const segs = to.split('/');
    if (isDir) segs.pop();
    for (const seg of segs) {
      if (!seg || seg === '.') return fail('Nouveau nom mal formé (segment vide ou « . »), refusé : ' + to + '.');
    }
    let hit = 0;
    for (const n of list) {
      if (!(n === from || (isDir && n.indexOf(from) === 0))) continue;
      if (dropped.has(n)) return fail('« ' + n + ' » est à la fois retiré et renommé : choisis l\'un ou l\'autre.');
      if (map.has(n)) return fail('« ' + n + ' » est visé par deux renommages.');
      map.set(n, isDir ? to + n.slice(from.length) : to);
      hit++;
    }
    if (!hit) {
      return fail('Aucun membre « ' + from + ' » dans l\'archive de base : rien n\'a été renommé. ' +
        'Le chemin doit être exactement celui rendu par docs__list (un dossier se termine par « / »).');
    }
  }
  // Unicité des noms FINAUX parmi les membres gardés.
  const finals = new Set();
  for (const n of list) {
    if (dropped.has(n)) continue;
    const f = map.has(n) ? map.get(n) : n;
    if (finals.has(f)) {
      return fail('Après renommage, deux membres porteraient le nom « ' + f + ' » : l\'un écraserait l\'autre.');
    }
    finals.add(f);
  }
  return { ok: true, map: map };
}

// Assemble l'archive modifiée. `base` et `baseLayout` (parseZipLayout) décrivent
// l'archive d'origine, `drop` les noms à ne pas garder (retraits ET membres
// remplacés), `addU8` une archive produite par zipSync pour les seuls ajouts
// (ou null), `renames` une Map(nom d'origine → nouveau nom) (ou null). Ordre de
// sortie : membres gardés dans leur ordre d'origine, puis ajouts — ce qui
// préserve un premier membre imposé par un format (le `mimetype` d'un EPUB ou
// d'un OpenDocument) tant qu'on ne le remplace pas. Le commentaire d'archive de
// la base est conservé.
//
// Un membre RENOMMÉ garde ses données compressées intactes (le nom n'entre pas
// dans le CRC, ni dans ZipCrypto ni dans AES : un membre chiffré se renomme
// sans mot de passe). Seuls ses deux en-têtes sont recomposés : nom encodé en
// UTF-8 avec le bit 11 posé (un nom d'origine CP437 serait sinon relu de
// travers), et extra privé de sa copie Unicode du nom (_zipStripUnicodePathExtra).
// Rend { ok:true, data, count } ou { ok:false, message }.
function spliceZipArchive(base, baseLayout, drop, addU8, renames) {
  const kept = baseLayout.entries.filter(function(e) { return !drop || !drop.has(e.name); });
  let add = null;
  if (addU8) {
    add = parseZipLayout(addU8);
    if (!add.ok) return { ok: false, message: 'Échec d\'assemblage des nouveaux membres.' };
  }
  const addEntries = add ? add.entries : [];
  const count = kept.length + addEntries.length;
  if (count > 0xfffe) return { ok: false, message: 'Trop de membres pour une archive zip classique.' };

  // Pièces de chaque membre gardé : en-tête local + reste du segment, et entrée
  // du central directory. Un membre non renommé est une recopie pure.
  const pieces = new Map();
  for (const e of kept) {
    const to = renames && renames.has(e.name) ? renames.get(e.name) : null;
    if (to == null) {
      pieces.set(e, {
        local: [base.subarray(e.localOffset, e.segEnd)],
        cd: [base.subarray(e.cdStart, e.cdStart + e.cdLen)],
      });
      continue;
    }
    const nameU8 = _zipEncodeUtf8(to);
    if (nameU8.length > 0xffff) return { ok: false, message: 'Nouveau nom trop long : ' + to + '.' };
    const lo = e.localOffset;
    const lNlen = _zipU16(base, lo + 26), lElen = _zipU16(base, lo + 28);
    const lHead = base.slice(lo, lo + 30);
    const lExtra = _zipStripUnicodePathExtra(base.subarray(lo + 30 + lNlen, lo + 30 + lNlen + lElen));
    _zipPut16(lHead, 6, _zipU16(lHead, 6) | 0x800);
    _zipPut16(lHead, 26, nameU8.length);
    _zipPut16(lHead, 28, lExtra.length);
    const c = e.cdStart;
    const cNlen = _zipU16(base, c + 28), cElen = _zipU16(base, c + 30);
    const cHead = base.slice(c, c + 46);
    const cExtra = _zipStripUnicodePathExtra(base.subarray(c + 46 + cNlen, c + 46 + cNlen + cElen));
    _zipPut16(cHead, 8, _zipU16(cHead, 8) | 0x800);
    _zipPut16(cHead, 28, nameU8.length);
    _zipPut16(cHead, 30, cExtra.length);
    pieces.set(e, {
      local: [lHead, nameU8, lExtra, base.subarray(lo + 30 + lNlen + lElen, e.segEnd)],
      cd: [cHead, nameU8, cExtra, base.subarray(c + 46 + cNlen + cElen, c + e.cdLen)],
    });
  }
  const sum = function(arr) { let n = 0; for (const a of arr) n += a.length; return n; };

  const byOffset = kept.slice().sort(function(a, b) { return a.localOffset - b.localOffset; });
  let localLen = 0, cdLen = 0;
  for (const e of kept) { localLen += sum(pieces.get(e).local); cdLen += sum(pieces.get(e).cd); }
  const addLocalLen = add ? add.cdOffset : 0;
  for (const e of addEntries) cdLen += e.cdLen;
  const comment = baseLayout.comment || new Uint8Array(0);
  const total = localLen + addLocalLen + cdLen + 22 + comment.length;
  if (total > 0xffffffff) return { ok: false, message: 'Archive trop volumineuse pour le format zip classique.' };

  const out = new Uint8Array(total);
  const newOffset = new Map();
  let w = 0;
  for (const e of byOffset) {
    newOffset.set(e, w);
    for (const part of pieces.get(e).local) { out.set(part, w); w += part.length; }
  }
  const shift = w;
  if (add) { out.set(addU8.subarray(0, add.cdOffset), w); w += add.cdOffset; }

  const cdOffset = w;
  for (const e of kept) {
    const at = w;
    for (const part of pieces.get(e).cd) { out.set(part, w); w += part.length; }
    _zipPut32(out, at + 42, newOffset.get(e));
  }
  for (const e of addEntries) {
    out.set(addU8.subarray(e.cdStart, e.cdStart + e.cdLen), w);
    _zipPut32(out, w + 42, e.localOffset + shift);
    w += e.cdLen;
  }

  _zipPut32(out, w, ZIP_EOCD_SIG);
  _zipPut16(out, w + 4, 0);
  _zipPut16(out, w + 6, 0);
  _zipPut16(out, w + 8, count);
  _zipPut16(out, w + 10, count);
  _zipPut32(out, w + 12, w - cdOffset);
  _zipPut32(out, w + 16, cdOffset);
  _zipPut16(out, w + 20, comment.length);
  out.set(comment, w + 22);
  return { ok: true, data: out, count: count };
}

// Nom du fichier produit par une MODIFICATION. L'extension est celle de la
// BASE, pas .zip : un .docx modifié reste un .docx (sinon l'utilisateur
// télécharge un « rapport.zip » que Word n'ouvre plus d'un double-clic). Nom
// omis → celui de la base. Même nettoyage que normalizeArchiveName : chemin
// retiré, extension garantie sans doublon, casse intacte.
function normalizeEditedArchiveName(name, baseName) {
  const fallback = String(baseName == null ? '' : baseName).trim();
  const baseClean = fallback ? zipMemberBaseName(fallback) : '';
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(baseClean);
  const ext = m ? m[1] : 'zip';
  let s = String(name == null ? '' : name).trim();
  s = s ? zipMemberBaseName(s) : '';
  if (!s || s === '.' || s === '..') s = baseClean;
  if (!s || s === '.' || s === '..') return 'archive.' + ext;
  const low = s.toLowerCase(), dotExt = '.' + ext.toLowerCase();
  if (low.length > dotExt.length && low.slice(-dotExt.length) === dotExt) return s;
  if (low === dotExt) return 'archive.' + ext;
  return s + '.' + ext;
}

// Bilan d'une modification — « 2 ajoutés, 1 remplacé, 1 retiré » —, partagé
// par le retour au modèle et le libellé d'ack (ui.js) : une seule formulation.
// Les postes nuls sont omis ; rien du tout → « aucun changement ».
function formatZipEditTally(t) {
  const parts = [];
  const put = function(n, one, many) {
    const k = Number(n) || 0;
    if (k > 0) parts.push(k + ' ' + (k === 1 ? one : many));
  };
  put(t && t.added, 'ajouté', 'ajoutés');
  put(t && t.replaced, 'remplacé', 'remplacés');
  put(t && t.removed, 'retiré', 'retirés');
  put(t && t.renamed, 'renommé', 'renommés');
  return parts.length ? parts.join(', ') : 'aucun changement';
}

// ── Sauvegarde compressée : sniff de conteneur (lot V-3) ─────────────────────
// Un fichier de sauvegarde arrive désormais sous DEUX conteneurs : le `.zip`
// v3 (manifeste + un membre d'octets bruts par ressource) et le `.json` nu des
// versions v1/v2, toujours acceptées — un utilisateur a des sauvegardes
// anciennes, et importer un fichier d'une version antérieure EST le seul chemin
// de migration qui reste dans l'application.
//
// Le conteneur se reconnaît aux OCTETS (signature d'en-tête local `PK\x03\x04`),
// jamais à l'extension ni au type MIME annoncé par le navigateur : les deux sont
// fournis par l'environnement et un fichier renommé passerait à côté.
//
// Dégradation systématique vers 'json' — jamais d'exception, y compris sur
// `null`, un buffer vide ou une signature partielle. Le chemin JSON est le
// chemin HISTORIQUE : y retomber rend la même erreur qu'avant V-3 (« JSON
// invalide »), alors qu'une exception ici laisserait l'interface muette.
//
// Le sniff dit « ça ressemble à un zip » ; c'est `parseZipCentralDirectory` qui
// dit « c'en est un ». Un fichier tronqué passe le sniff et doit échouer plus
// loin, avec un message actionnable — pas ici.
//
// Cas frontière figé par test : `PK\x05\x06` (EOCD nu, archive vide) n'est PAS
// un en-tête local, donc pas notre format.
function sniffBackupFormat(u8) {
  if (!u8 || typeof u8.length !== 'number' || u8.length < 4) return 'json';
  if (u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 0x03 && u8[3] === 0x04) return 'zip';
  return 'json';
}

// ── Toasts : file, durées, placement (lot AG) ────────────────────────────────
// Le composant (toasts.js) ne décide de rien : il applique ce que rendent ces
// trois purs. Un toast annonce un FRONT (pose d'un état, retour d'un service),
// jamais un état durable — l'état reste sur sa surface passive (décision D1).

// Plafond de toasts visibles. Constante et non clef de config (décision S6).
const TOAST_MAX_VISIBLE = 4;

// File de toasts, du plus ancien (en haut de la pile) au plus récent (en bas,
// contre l'ancre). Un toast de même clé REMPLACE l'ancien et revient en bas,
// comme un toast neuf : le plus récent est toujours contre l'ancre (option B
// d'AG-0, Julien). La position vaut donc fraîcheur, et l'éviction n'a pas
// besoin d'autre champ : au-delà du plafond, le plus ancien NON-erreur sort
// d'abord (S6) ; si tous sont des erreurs, le plus ancien sort. Cas limite
// assumé : quatre erreurs affichées et un arrivant qui n'en est pas une — c'est
// lui, seul non-erreur, qui sort. Les erreurs sont protégées, et une erreur de
// perte de données ne s'efface pas devant une info.
// Rend { list, removed } — `removed` liste les clés sorties par éviction, y
// compris celle de l'arrivant s'il n'a pas trouvé place (le remplacé n'y figure
// pas : il est toujours là, sous sa forme nouvelle).
// Pure : ne mute pas `list`.
function toastQueueUpsert(list, item, max) {
  const cap = max == null ? TOAST_MAX_VISIBLE : max;
  const next = (list || []).filter(function(t) { return t.key !== item.key; });
  next.push(item);
  const removed = [];
  while (next.length > cap) {
    let i = next.findIndex(function(t) { return t.level !== 'error'; });
    if (i === -1) i = 0;
    removed.push(next[i].key);
    next.splice(i, 1);
  }
  return { list: next, removed: removed };
}

function toastQueueRemove(list, key) {
  return (list || []).filter(function(t) { return t.key !== key; });
}

// Durée d'affichage en ms, `null` = pas d'auto-fermeture (décision D9) :
// info 5 s, avertissement 8 s, erreur de service 8 s, erreur P1 (perte de
// données, `persistent`) jamais. La croix reste toujours présente.
function toastDurationMs(level, persistent) {
  if (persistent === true) return null;
  if (level === 'info') return 5000;
  return 8000;
}

// Placement de la pile (D7, S7). Toutes les grandeurs sont MESURÉES par
// l'appelant, en px du viewport — jamais déduites d'un breakpoint : la place à
// droite du composer dépend de la sidebar et de --col.
//   m = { vw, vh, inputRight, inputBottom, composerTop, dockW, toastW, inset }
//   - `inputRight`/`inputBottom` : bord droit et bas du champ de saisie ;
//     `composerTop` : haut de la zone composer. Absents (null) si pas de composer.
//   - `dockW` : largeur du volet ancré ouvert, 0 sinon.
// Rend { mode, right, bottom }. La pile est TOUJOURS collée au bord droit de ce
// qui reste du fil (précision de Julien : « à droite du composer » ne voulait pas
// dire collée à lui), donc au bord gauche du volet ouvert ; sa hauteur dépend de
// la place :
//   'composer' — la place à droite du champ suffit : bas aligné sur le sien ;
//   'edge'     — elle ne suffit pas : au-dessus du composer, en bas du fil ;
//   'over-dock'— la place manque à gauche du volet : par-dessus, au bord droit.
// Pure, testable en QuickJS.
function toastPlacement(m) {
  const need = m.toastW + 2 * m.inset;
  const over = m.dockW > 0 && m.vw - m.dockW < need;
  const dock = over ? 0 : m.dockW;
  let mode, bottom;
  if (m.inputRight == null) { mode = 'edge'; bottom = m.inset; }
  else if (m.vw - dock - m.inputRight >= need) { mode = 'composer'; bottom = Math.max(m.inset, m.vh - m.inputBottom); }
  else { mode = 'edge'; bottom = Math.max(m.inset, m.vh - m.composerTop + 4); }
  return { mode: over ? 'over-dock' : mode, right: dock + m.inset, bottom: bottom };
}

// Fronts de santé des services (lot AG), par diff de deux instantanés pris aux
// deux synchros de santé (syncConnDot, syncAuthorizationPending) — jamais chez
// les écrivains, trop nombreux.
//   snapshot = { backend: { id, name, health } | null,
//                mcp: { [name]: 'ok' | 'pending' | 'error' } }
// `health` vient de `resolveBackendHealth` ; l'état MCP d'un serveur est tiré
// de `_remoteStatus` par l'appelant ('pending' = connecté mais un upstream
// attend une autorisation ; 'connecting' est rendu tel quel et traité ici).
//
// Rend { events, snapshot } — `snapshot` est celui à garder pour le prochain
// appel : un serveur MCP en cours de (re)connexion y garde son dernier état
// ÉTABLI, sans quoi `error → connecting → ok` ne verrait jamais de front et le
// « rétabli » ne viendrait pas.
// Événements : { op: 'show', key, kind: 'backend'|'mcp', name, level:
// 'error'|'info' } ou { op: 'dismiss', key } ; un `show` backend porte aussi
// l'`id` du serveur (cible du clic : deux serveurs API peuvent être homonymes).
//
// Règles (brief AG §3.5) :
//   - backend : ok → down = erreur ; down → ok = « rétabli » (D5, même si le
//     toast d'erreur a été fermé) ; `unconfigured` ne produit rien, dans aucun
//     sens (down → unconfigured retire le toast, sans « rétabli ») ;
//   - bascule de serveur actif = changement de CLÉ, pas un front : l'ancien toast
//     est retiré, rien n'est annoncé pour le nouveau à l'instant de la bascule ;
//   - démarrage (prev nul) : l'état antérieur vaut `ok`, un premier échec est un
//     front (voulu) ;
//   - MCP : tout état établi autre que 'error' (absent compris) → 'error' =
//     erreur ; 'error' → 'ok' = « rétabli » ; 'error' → 'pending' ou retiré
//     (supprimé, désactivé) = toast retiré, sans « rétabli » — une attente
//     d'autorisation n'annonce jamais rien (AB-5).
//
// `opts` (facultatif) dit ce qu'un redémarrage DEMANDÉ PAR CET ONGLET fait de
// ces fronts. Le workflow qui attend le retour du proxy le reconnecte en
// boucle : chaque échec passerait la carte en erreur, puis le retour en
// « rétabli », en doublon des toasts qui racontent déjà ce redémarrage.
//   - `hold` : noms MCP dont le retour est attendu — leur état brut compte
//     comme 'connecting', donc le dernier état établi est gardé, sans front ;
//   - `absorb` : noms dont l'attente vient de finir — le nouvel état est
//     enregistré sans rien annoncer, l'issue étant dite par le toast du
//     workflow ; seul un toast d'erreur antérieur au geste est retiré si le
//     serveur est revenu (sans quoi il resterait, démenti).
// Pure, testable en QuickJS.
function healthFronts(prev, next, opts) {
  const hold = (opts && opts.hold) || [];
  const absorb = (opts && opts.absorb) || [];
  const events = [];
  const nb = next && next.backend;
  let pb = prev && prev.backend;
  if (!prev && nb) pb = { id: nb.id, name: nb.name, health: 'ok' };
  if (pb && (!nb || pb.id !== nb.id)) {
    if (pb.health === 'down') events.push({ op: 'dismiss', key: 'backend:' + pb.id });
  } else if (pb && nb) {
    if (pb.health === 'ok' && nb.health === 'down') {
      events.push({ op: 'show', key: 'backend:' + nb.id, kind: 'backend', id: nb.id, name: nb.name, level: 'error' });
    } else if (pb.health === 'down' && nb.health === 'ok') {
      events.push({ op: 'show', key: 'backend:' + nb.id, kind: 'backend', id: nb.id, name: nb.name, level: 'info' });
    } else if (pb.health === 'down' && nb.health === 'unconfigured') {
      events.push({ op: 'dismiss', key: 'backend:' + nb.id });
    }
  }
  const pm = (prev && prev.mcp) || {};
  const nmRaw = (next && next.mcp) || {};
  const nm = {};
  Object.keys(nmRaw).forEach(function(name) {
    const raw = hold.indexOf(name) >= 0 ? 'connecting' : nmRaw[name];
    nm[name] = raw === 'connecting' ? (pm[name] || 'connecting') : raw;
  });
  Object.keys(nm).forEach(function(name) {
    const was = pm[name], now = nm[name];
    if (absorb.indexOf(name) >= 0) {
      if (was === 'error' && now !== 'error') events.push({ op: 'dismiss', key: 'mcp:' + name });
    } else if (now === 'error' && was !== 'error') {
      events.push({ op: 'show', key: 'mcp:' + name, kind: 'mcp', name: name, level: 'error' });
    } else if (was === 'error' && now === 'ok') {
      events.push({ op: 'show', key: 'mcp:' + name, kind: 'mcp', name: name, level: 'info' });
    } else if (was === 'error' && now === 'pending') {
      events.push({ op: 'dismiss', key: 'mcp:' + name });
    }
  });
  Object.keys(pm).forEach(function(name) {
    if (!(name in nm) && pm[name] === 'error') events.push({ op: 'dismiss', key: 'mcp:' + name });
  });
  return { events: events, snapshot: { backend: nb ? { id: nb.id, name: nb.name, health: nb.health } : null, mcp: nm } };
}

// ── Tooltips : texte, attributs, placement, délais (lot AH) ──────────────────
// Le composant (tooltips.js) ne décide de rien : il applique ce que rendent ces
// purs. Une infobulle se pose par `setTip`/`data-tip`, jamais par `title` : le
// natif ne se montre pas au clavier et ne se rafraîchit pas quand on le réécrit
// sous le pointeur.

// Délai à froid avant la première bulle, puis fenêtre pendant laquelle les
// voisines s'affichent sans attendre. Constantes, pas de clef de config.
const TIP_COLD_MS = 500;
const TIP_WARM_WINDOW_MS = 300;
// Marge minimale entre la bulle et le bord du viewport.
const TIP_VIEWPORT_MARGIN = 8;
// La flèche reste à cette distance des bords de la bulle : au-delà, elle
// sortirait des coins arrondis.
const TIP_ARROW_INSET = 10;

// Forme canonique d'une infobulle : { label, detail } ou null (pas de bulle).
// Accepte une chaîne (un étage) ou { label, detail } (deux étages). Un
// détail sans libellé devient le libellé : un étage seul est toujours un
// libellé.
// `icon` (lot AI, seule extension du module) : image posée à côté du libellé,
// comme la favicon d'un onglet. Deux valeurs admises : une data-URL validée par
// isSafeIconSrc, ou TIP_GENERIC_ICON (glyphe dessiné par tooltips.js). Toute
// autre valeur est ABANDONNÉE ici, avant d'atteindre un attribut ou un `src`.
function normalizeTip(tip) {
  let label = '', detail = '', icon = '';
  if (tip && typeof tip === 'object') {
    label = tip.label == null ? '' : String(tip.label).trim();
    detail = tip.detail == null ? '' : String(tip.detail).trim();
    if (tip.icon === TIP_GENERIC_ICON || isSafeIconSrc(tip.icon)) icon = tip.icon;
  } else if (tip != null) {
    label = String(tip).trim();
  }
  if (!label && detail) { label = detail; detail = ''; }
  if (!label) return null;
  const t = { label: label, detail: detail };
  if (icon) t.icon = icon;
  return t;
}

// Texte plat d'une infobulle (attributs ARIA) : « libellé. détail », sans
// doubler la ponctuation quand le libellé en porte déjà une.
function tipFlatText(tip) {
  const t = normalizeTip(tip);
  if (!t) return '';
  if (!t.detail) return t.label;
  return t.label + (/[.!?…:]$/.test(t.label) ? ' ' : '. ') + t.detail;
}

function tipNameKey(s) {
  return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

// Règle ARIA, seule source de décision pour les trois voies d'entrée (setTip,
// gabarit, HTML statique). `title` donnait jusqu'ici leur nom aux boutons
// réduits à une icône : la bulle doit le leur rendre.
//   opts = { text, ariaLabel } — `text` : texte VISIBLE du porteur ('' pour un
//   bouton-icône) ; `ariaLabel` : aria-label écrit par l'auteur, jamais écrasé.
// Rend { kind, text } : kind 'label' (poser aria-label), 'description' (poser
// aria-description) ou null (rien à poser). Pas de description quand le nom
// dit déjà l'infobulle (même texte, ou texte contenu dans le nom : « Copier »
// sous le nom « Copier cette interjection » n'apporterait que du bruit).
function tipAriaRule(tip, opts) {
  const flat = tipFlatText(tip);
  if (!flat) return { kind: null, text: '' };
  const o = opts || {};
  const author = o.ariaLabel == null ? '' : String(o.ariaLabel).trim();
  const visible = o.text == null ? '' : String(o.text).trim();
  const name = author || visible;
  if (!name) return { kind: 'label', text: flat };
  const n = tipNameKey(name), f = tipNameKey(flat);
  if (n === f || n.indexOf(f) >= 0) return { kind: null, text: '' };
  return { kind: 'description', text: flat };
}

// Attributs d'infobulle pour un gabarit (template string d'ui.js), échappés en
// position d'attribut, précédés d'une espace : `<button${tipAttrs(t)}>`. Même
// règle que setTip ; l'attribut `data-tip-aria` marque ce que la règle a posé,
// pour qu'un setTip ultérieur le mette à jour sans toucher à un aria-label
// d'auteur. Celui-ci se passe en `opts.ariaLabel` et est émis ici, non marqué :
// une seule source dans le gabarit.
function tipAttrs(tip, opts) {
  const o = opts || {};
  let out = '';
  if (o.ariaLabel) out += ' aria-label="' + escHtml(o.ariaLabel) + '"';
  const t = normalizeTip(tip);
  if (!t) return out;
  out += ' data-tip="' + escHtml(t.label) + '"';
  if (t.detail) out += ' data-tip-detail="' + escHtml(t.detail) + '"';
  if (t.icon) out += ' data-tip-icon="' + escHtml(t.icon) + '"';
  const aria = tipAriaRule(t, o);
  if (aria.kind === 'label') out += ' aria-label="' + escHtml(aria.text) + '" data-tip-aria="label"';
  else if (aria.kind === 'description') out += ' aria-description="' + escHtml(aria.text) + '" data-tip-aria="description"';
  return out;
}

// Placement de la bulle. Toutes les grandeurs sont MESURÉES par l'appelant, en
// px du viewport, à chaque affichage — jamais déduites d'un breakpoint.
//   m = { anchor: { top, bottom, left, width }, tipW, tipH, vw, margin, offset,
//         arrowInset }
// Au-dessus du porteur par défaut ; retournée au-dessous quand la place manque
// (cas nominal de toute la topbar, collée en haut du viewport). Décalée
// horizontalement pour rester dans la fenêtre ; la flèche vise toujours le
// centre du porteur, bornée à `arrowInset` des bords de la bulle.
// Rend { side: 'top'|'bottom', top, left, arrowX } (`arrowX` relatif à la bulle).
function tipPlacement(m) {
  const a = m.anchor;
  let side = 'top';
  let top = a.top - m.offset - m.tipH;
  if (top < m.margin) { side = 'bottom'; top = a.bottom + m.offset; }
  const cx = a.left + a.width / 2;
  const maxLeft = m.vw - m.margin - m.tipW;
  const left = Math.max(m.margin, Math.min(cx - m.tipW / 2, maxLeft));
  const inset = m.arrowInset == null ? 0 : m.arrowInset;
  const arrowX = Math.max(inset, Math.min(cx - left, m.tipW - inset));
  return { side: side, top: top, left: left, arrowX: arrowX };
}

// Boîte d'ancrage d'un porteur, parmi ses boîtes de ligne (`getClientRects`).
// Un porteur EN LIGNE coupé sur deux lignes (lien dans un paragraphe) a une
// boîte englobante qui couvre les deux lignes : la bulle viserait le milieu du
// paragraphe. On ancre donc sur la ligne sous le pointeur ; entre deux lignes
// (interligne), sur la plus proche verticalement ; sans pointeur (focus
// clavier), sur la première. Un porteur boîte n'a qu'une boîte : inchangé.
// Les boîtes vides (fragments de largeur ou hauteur nulle) sont ignorées tant
// qu'il en reste une pleine. `null` si aucune boîte : l'appelant retombe sur
// `getBoundingClientRect`.
//   rects = [{ top, bottom, left, right }], point = { x, y } | null
function tipAnchorRect(rects, point) {
  const all = Array.prototype.slice.call(rects || []);
  if (!all.length) return null;
  const full = all.filter(function(r) { return r.right - r.left > 0 && r.bottom - r.top > 0; });
  const list = full.length ? full : all;
  if (!point) return list[0];
  let best = null, bestDy = Infinity, bestDx = Infinity;
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    const dy = point.y < r.top ? r.top - point.y : (point.y > r.bottom ? point.y - r.bottom : 0);
    const dx = point.x < r.left ? r.left - point.x : (point.x > r.right ? point.x - r.right : 0);
    if (dy < bestDy || (dy === bestDy && dx < bestDx)) { best = r; bestDy = dy; bestDx = dx; }
  }
  return best;
}

// Délai avant d'afficher une bulle : immédiat si une bulle est déjà
// visible ou vient d'être masquée (fenêtre de réchauffe), sinon délai à froid.
//   state = { visible, lastHideAt } (lastHideAt : horodatage ms, ou null)
function tipShowDelay(state, now) {
  if (state && state.visible) return 0;
  const last = state ? state.lastHideAt : null;
  if (last != null && now - last < TIP_WARM_WINDOW_MS) return 0;
  return TIP_COLD_MS;
}

// Touches qui masquent une bulle affichée. Toute frappe, SAUF une touche
// de modification seule : Shift, Ctrl, Alt ou Meta enfoncés ne tapent rien (la
// lettre d'une majuscule arrive dans son propre keydown, qui masque), et le
// bouton d'export ajuste sa bulle affichée quand on enfonce Shift — un masquage
// à ce moment rendrait l'ajustement invisible.
const TIP_MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'Meta'];
function tipKeyHides(key) {
  return TIP_MODIFIER_KEYS.indexOf(key) < 0;
}

// ── SHA-256 ──────────────────────────────────────────────────────────────────
//
// En JS pur et SYNCHRONE, pour les mêmes raisons qui écartent `crypto.subtle`
// de `fnv1aBytes` (docs.js) : pas de secure context en `file://` partout, API
// asynchrone injoignable depuis le runner QuickJS. Ici la propriété
// cryptographique est exigée par la spec (empreinte publiée par le serveur),
// donc pas de raccourci vers un hash maison. Une skill pèse au plus 16 Mio
// (borne de la spec) : un passage linéaire suffit. Déplacée de mcp-skills.js
// (lot AZ-1) : les empreintes de ressources (en-tête des lectures, garde de
// `resource__edit`) en ont besoin, et ce fichier est chargé le premier. Mesuré
// sous V8 : ≈ 110 Mo/s ; la fonction copie le message dans un tampon complété,
// la mémoire double donc le temps du calcul.

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

// Empreinte SHA-256 d'une suite d'octets (Uint8Array, ou tableau d'entiers),
// en 64 caractères hexadécimaux minuscules.
function sha256Hex(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const len = src.length;
  // Message complété : 0x80, des zéros, puis la longueur en BITS sur 64 bits
  // gros-boutiste. Une longueur en octets tient sous 2^53 : la moitié haute
  // se calcule par division, jamais par un décalage qui tronquerait à 32 bits.
  const total = Math.ceil((len + 9) / 64) * 64;
  const m = new Uint8Array(total);
  m.set(src);
  m[len] = 0x80;
  const hi = Math.floor(len / 0x20000000);
  const lo = (len * 8) >>> 0;
  m[total - 8] = hi >>> 24; m[total - 7] = (hi >>> 16) & 0xff; m[total - 6] = (hi >>> 8) & 0xff; m[total - 5] = hi & 0xff;
  m[total - 4] = lo >>> 24; m[total - 3] = (lo >>> 16) & 0xff; m[total - 2] = (lo >>> 8) & 0xff; m[total - 1] = lo & 0xff;

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((m[j] << 24) | (m[j + 1] << 16) | (m[j + 2] << 8) | m[j + 3]) | 0;
    }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  let out = '';
  for (const v of [h0, h1, h2, h3, h4, h5, h6, h7]) out += ('00000000' + (v >>> 0).toString(16)).slice(-8);
  return out;
}

// ── Édition par passages (lot AZ-1) ──────────────────────────────────────────
//
// Réimplémentation du contrat d'`edit` du serveur `local` (miaou-mcp-servers,
// servers/mcp_local/fswrite.py : `_edit_entries` puis `plan_edit`), sur un texte
// DÉJÀ décodé : chaque `old` est jugé contre le texte LU, jamais contre le
// résultat d'une entrée précédente (c'est ce qui garde l'ancre : le modèle a lu
// ce qu'il remplace), d'où le refus des chevauchements, qui n'ont pas d'ordre.
// Les deux implémentations jouent la même table de vecteurs
// (tests/vectors/edit-vectors.json, copiée dans miaou-mcp-servers, F8 d'AZ-1) :
// un écart de contrat rougit d'un côté au moins.
//
// Écarts assumés : pas de repli latin-1 (MIAOU ne lit pas le latin-1 comme du
// texte), et l'indice « sans les numéros de ligne que read ajoute » devient
// « sans l'en-tête de la lecture » (files__read ne numérote pas, il précède le
// texte d'une ligne d'en-tête que le modèle pourrait recopier).
const EDITS_MAX = 50;   // même valeur que `local`
const EDIT_NUL_REFUSED = 'caractère nul (U+0000) refusé : seul du texte s\'écrit';
// En-tête de lecture recopié dans un `old` (textReadHeader : « <handle> · … »).
const EDIT_HEADER_HINT_RE = /^(?:file-|att-|res_|skill:)\S* · /;

// Occurrences NON chevauchantes de `needle` dans `hay` (comme str.count de Python).
function countOccurrences(hay, needle) {
  let n = 0;
  let at = hay.indexOf(needle);
  while (at !== -1) { n++; at = hay.indexOf(needle, at + needle.length); }
  return n;
}

// Rend { ok: true, text, count, spans } ou { ok: false, message }. `name` est le
// nom affiché du fichier (« notes.md »), cité dans les refus. `spans` : positions
// [début, fin) des passages remplacés dans le texte LU, triées — le générateur
// de hunks d'AZ-2 en a besoin et seul le noyau les connaît. Pure.
function applyTextEdits(text, edits, name) {
  const where = '« ' + String(name || 'fichier') + ' »';
  if (!Array.isArray(edits) || !edits.length) {
    return { ok: false, message: 'edits vide : au moins un remplacement {old, new}.' };
  }
  if (edits.length > EDITS_MAX) {
    return { ok: false, message: 'edits : ' + edits.length + ' remplacements, ' + EDITS_MAX + ' au plus par appel.' };
  }
  let entries = edits.map((e, i) => ({
    label: 'edits[' + i + '] : ',
    old: e && typeof e === 'object' ? e.old : undefined,
    neu: e && typeof e === 'object' ? e.new : undefined,
  }));
  for (const en of entries) {
    if (typeof en.old !== 'string' || typeof en.neu !== 'string') {
      return { ok: false, message: en.label + 'old et new : texte attendu.' };
    }
    if (en.old === '') {
      return { ok: false, message: en.label + 'old vide : un passage à remplacer est requis (pour réécrire tout le texte, crée une nouvelle ressource).' };
    }
    if (en.old === en.neu) return { ok: false, message: en.label + 'old et new identiques : aucun changement.' };
    if (en.neu.indexOf('\u0000') !== -1) return { ok: false, message: en.label + EDIT_NUL_REFUSED + '.' };
  }
  let src = String(text == null ? '' : text);
  const lf = (src.match(/\n/g) || []).length;
  const crlf = (src.match(/\r\n/g) || []).length;
  const crlfOnly = crlf > 0 && lf === crlf;
  if (crlfOnly) {
    src = src.split('\r\n').join('\n');
    entries = entries.map(en => ({ label: en.label, old: en.old.split('\r\n').join('\n'), neu: en.neu.split('\r\n').join('\n') }));
  }
  const spans = [];
  for (const en of entries) {
    const count = countOccurrences(src, en.old);
    if (count === 0) {
      const hint = EDIT_HEADER_HINT_RE.test(en.old) ? ' (sans l\'en-tête que donne la lecture)' : '';
      return { ok: false, message: en.label + 'old introuvable dans ' + where + hint +
        ' : recopie le texte exact' + (entries.length > 1 ? ' tel que lu, pas après les remplacements précédents' : '') + '.' };
    }
    if (count > 1) {
      return { ok: false, message: en.label + 'old apparaît ' + count + ' fois dans ' + where + ' : élargis-le pour qu\'il soit unique.' };
    }
    const start = src.indexOf(en.old);
    spans.push({ start, end: start + en.old.length, neu: en.neu, label: en.label });
  }
  spans.sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i++) {
    if (spans[i].start < spans[i - 1].end) {
      return { ok: false, message: spans[i - 1].label.replace(/ : $/, '') + ' et ' + spans[i].label.replace(/ : $/, '') +
        ' se chevauchent dans ' + where + ' : réunis-les en une seule entrée.' };
    }
  }
  let out = '';
  let at = 0;
  for (const sp of spans) { out += src.slice(at, sp.start) + sp.neu; at = sp.end; }
  out += src.slice(at);
  if (crlfOnly) out = out.split('\n').join('\r\n');
  return { ok: true, text: out, count: spans.length, spans: spans.map(sp => [sp.start, sp.end]) };
}

// ── Diff de lignes (lot AZ-2) ─────────────────────────────────────────────────
// Cartes et acks d'une écriture dans la bibliothèque : édition par passages et
// remplacement complet produisent le même diff unifié, lu ensuite par
// parseUnifiedDiff et rendu par le chemin des cartes de `local`. Myers
// (O((N+M)·D)) après retrait du préfixe et du suffixe communs ; au-delà de
// `LINE_DIFF_MAX_D` lignes de différence, ou de `LINE_DIFF_MAX_LINES` lignes
// d'un côté, pas de diff (null) : la carte retombe sur un résumé. Le texte est
// coupé à `LINE_DIFF_CAP` caractères avec la notice que reconnaît
// LOCAL_CARD_DIFF_CUT_RE (même plafond que le serveur `local`).
const LINE_DIFF_MAX_D = 2000;
const LINE_DIFF_MAX_LINES = 50000;
const LINE_DIFF_CAP = 64000;
const LINE_DIFF_CONTEXT = 3;

// Lignes d'un texte, la dernière marquée si elle n'a pas de fin de ligne
// (comparée avec sa marque : « \ No newline at end of file »). Pure.
function _diffLines(text) {
  const t = String(text == null ? '' : text);
  if (!t) return [];
  const out = t.split('\n');
  if (out[out.length - 1] === '') out.pop();
  else out[out.length - 1] += '\u0000';
  return out;
}

// Script d'édition de Myers entre deux tableaux de lignes : liste de
// { op: ' '|'-'|'+', a, b } (indices dans chaque côté), ou null si D dépasse
// `maxD`. Pure.
function _myersScript(A, B, maxD) {
  const N = A.length, M = B.length, max = N + M;
  const off = max + 1;
  let v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= Math.min(max, maxD); d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && A[x] === B[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= N && y >= M) { found = d; break; }
    }
    if (found >= 0) break;
  }
  if (found < 0) return null;
  const ops = [];
  let x = N, y = M;
  for (let d = found; d > 0; d--) {
    const pv = trace[d];
    const k = x - y;
    const prevK = (k === -d || (k !== d && pv[off + k - 1] < pv[off + k + 1])) ? k + 1 : k - 1;
    const px = pv[off + prevK], py = px - prevK;
    while (x > px && y > py) { x--; y--; ops.push({ op: ' ', a: x, b: y }); }
    if (x === px) { y--; ops.push({ op: '+', a: x, b: y }); }
    else { x--; ops.push({ op: '-', a: x, b: y }); }
  }
  while (x > 0 && y > 0) { x--; y--; ops.push({ op: ' ', a: x, b: y }); }
  return ops.reverse();
}

// Diff unifié de deux textes : { diff, cut } (`cut` : texte coupé au plafond),
// ou null quand il n'y a rien à montrer (identiques) ou que le calcul passerait
// les bornes (`tooBig: true` alors). `name` : nom du fichier, en en-tête. Pure.
function lineDiffUnified(name, before, after, opts) {
  const o = opts || {};
  const ctx = o.context != null ? o.context : LINE_DIFF_CONTEXT;
  const cap = o.cap != null ? o.cap : LINE_DIFF_CAP;
  const A = _diffLines(before), B = _diffLines(after);
  if (A.length > LINE_DIFF_MAX_LINES || B.length > LINE_DIFF_MAX_LINES) return { tooBig: true };
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const midA = A.slice(pre, A.length - suf), midB = B.slice(pre, B.length - suf);
  if (!midA.length && !midB.length) return null;
  const mid = _myersScript(midA, midB, o.maxD != null ? o.maxD : LINE_DIFF_MAX_D);
  if (!mid) return { tooBig: true };
  const ops = [];
  for (let i = 0; i < pre; i++) ops.push({ op: ' ', a: i, b: i });
  for (const m of mid) ops.push({ op: m.op, a: m.a + pre, b: m.b + pre });
  for (let i = 0; i < suf; i++) ops.push({ op: ' ', a: A.length - suf + i, b: B.length - suf + i });
  // Hunks : changements regroupés avec `ctx` lignes autour, fusionnés quand
  // leurs contextes se touchent.
  const changed = [];
  ops.forEach((m, i) => { if (m.op !== ' ') changed.push(i); });
  const groups = [];
  for (const i of changed) {
    const lo = Math.max(0, i - ctx), hi = Math.min(ops.length - 1, i + ctx);
    const g = groups[groups.length - 1];
    if (g && lo <= g.hi + 1) g.hi = Math.max(g.hi, hi);
    else groups.push({ lo, hi });
  }
  const safe = String(name == null ? 'fichier' : name).replace(/[\r\n]+/g, ' ');
  const out = ['--- a/' + safe, '+++ b/' + safe];
  const text = l => {
    const noEol = l.charAt(l.length - 1) === '\u0000';
    const s = (noEol ? l.slice(0, -1) : l).replace(/\r$/, '');
    return { s, noEol };
  };
  for (const g of groups) {
    const slice = ops.slice(g.lo, g.hi + 1);
    const aLines = slice.filter(m => m.op !== '+'), bLines = slice.filter(m => m.op !== '-');
    const aStart = aLines.length ? aLines[0].a + 1 : (slice[0].a);
    const bStart = bLines.length ? bLines[0].b + 1 : (slice[0].b);
    out.push('@@ -' + aStart + ',' + aLines.length + ' +' + bStart + ',' + bLines.length + ' @@');
    for (const m of slice) {
      const t = text(m.op === '+' ? B[m.b] : A[m.a]);
      out.push(m.op + t.s);
      if (t.noEol) out.push('\\ No newline at end of file');
    }
  }
  let diff = out.join('\n') + '\n';
  let cut = false;
  if (diff.length > cap) {
    diff = diff.slice(0, cap).replace(/\n[^\n]*$/, '\n') + '[diff coupé à ' + cap + ' caractères]\n';
    cut = true;
  }
  return { diff, cut };
}
