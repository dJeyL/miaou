# Aparté (`/btw`, lot BD)

`aside.js`, `aside.css`. Une question posée à côté de la conversation, avec tout son
contexte, répondue dans l'onglet « Aparté » du volet. Plusieurs échanges possibles, aucun
outil, rien dans le fil.

## Ce n'est pas une génération

Un aparté n'entre **jamais** dans `_activeGenerations`. Il n'occupe pas sa conversation, ne
bloque ni envoi ni compaction, et se pose pendant qu'elle répond. Il appelle
`streamCompletion` directement, avec un porteur `item.call` (`server`, `abort`) à la place de
la génération : pas de boucle d'outils, donc rien à exécuter.

État en mémoire seulement (`_asides`, par conversation), propre à l'onglet du navigateur. Il
meurt au rechargement, à la suppression de la conversation (`dropAside`), et quand on le
reprend. `purpose: 'aside'` dans les statistiques.

## Garder le préfixe en cache

La requête est composée comme celle de `dispatchSend` : message système, fil, définitions
d'outils et `tool_choice` identiques, souvenirs compris (`pinConvMemories`, `docs/memory.md`). Mesuré le 2026-12-22, contexte réel d'environ 20 000 tokens :

| Aparté | Ollama 9B local | À distance (5 modèles) |
|---|---|---|
| outils à l'identique | ~20 000 tokens servis, 6 à 9 s | préfixe servi (quand le routage le permet) |
| `tool_choice: 'none'` | paramètre ignoré | outils retirés du prompt par le backend |
| sans outils | 0 servi, 39 s | prompt réduit à ~5 600 tokens, servi ou non |

D'où : **outils envoyés, jamais servis**. La consigne `ASIDE_FRAME`, devant chaque question,
dit de ne pas en appeler. Deux modèles sur six l'ont fait quand même (gpt-oss-120b, le 9B
local). Un appel déclenche UN rejeu sans outils, et le texte qui l'accompagnait est jeté :
c'est une amorce (« Voici la météo… »), pas une réponse. Mesure unique par cas : elle donne
un ordre de grandeur.

## Ce que voit le modèle

- Le fil **au moment de la question**, relu à chaque fois. En plein tour : les résultats
  d'outils déjà reçus et le texte partiel, marqué inachevé.
- `asideMessages` termine toujours le fil par un message assistant : deux `user` de suite, ou
  un `user` après un `tool`, sont refusés par les backends stricts.
- Le bloc `<miaou_context>` (date, modèle) est figé à la première question et ne va que
  sur elle : les suivantes gardent leur préfixe.
- Les questions restées sans réponse ne repartent pas.

Un serveur qui traite une requête à la fois fait attendre l'aparté. MIAOU ne peut pas le
savoir : `asideWaitText` dit que c'est possible, seulement si une réponse y est en cours.

## Sorties

- **Insérer dans le fil** : en fin de fil, jamais ailleurs (une insertion au milieu décalerait
  les bifurcations, `docs/branches.md`). Refusé tant que la conversation est occupée
  (`asideInsertRefusal`, sur `reclaimOccupation`).
- **En faire une conversation** : les échanges seuls, sans copie du fil, dont les ressources et
  pièces jointes appartiennent à leur conversation. Le premier message porte un renvoi vers
  celle d'origine, que le modèle peut lire par `conv__get` ; la bulle ne montre que la
  question (`displayText`).

Les deux ne reprennent que les questions répondues, et vident l'aparté.

## Reconnaissance

`matchAsideCommand` : `/btw` seul (ouvre le volet) ou suivi de la question. Testé dans
`sendMessage` ET `enqueueInterjection`, avant `matchMiaouCommand` : c'est la seule commande qui
porte un texte et la seule qui s'exécute pendant une génération.

Tout chemin qui change `currentConvId` appelle `onAsideConversationShown`, `ensureConversation`
compris : sans lui, la question en cours de frappe suivrait dans la conversation suivante.

Vérification : `tests/test-aside.js`, `.claude/skills/run-miaou/verify-aside.mjs`.
