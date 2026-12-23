# Mesures par réponse et décompte réel conservé

Deux champs facultatifs sur un message assistant, posés par le même point
d'écriture : `noteResponseMeasures(gen, msg, meta)` (main.js), appelé par toutes
les fins de génération (envoi, réponse continuée, agent, parent réveillé) après
l'ajout du message au fil et avant sa persistance.

Tous deux passent par les DEUX projections (`projectThreadToMessages`,
`projectConvMessages`) et ne sont jamais émis vers le modèle (`expandThread`).

## `metrics` — durée, débit, coût

`{ ms, modelMs, calls, ttft?, genMs?, genTok?, out?, cost? }`

Une réponse à outils enchaîne plusieurs appels au modèle. `streamCompletion`
chronomètre chacun (`timing`), `foldCallTiming` les replie, `responseMetrics`
rend la forme persistée (purs, utils.js).

- `ms` : durée totale vue par l'utilisateur, outils et attentes compris (une
  question à laquelle il a mis une minute à répondre compte pour une minute).
  L'infobulle en détache la part du modèle (`modelMs`).
- `ttft` : premier delta UTILE (raisonnement, contenu, appel d'outil) du premier
  appel. Un chunk qui ne porte que `role` ne compte pas.
- Débit = `genTok / genMs`, sur les phases de génération seules. En sont
  exclus : un appel rendu d'un bloc (moins de `METRICS_MIN_GEN_MS` entre premier
  et dernier delta), et les tokens de raisonnement que le serveur compte sans les
  streamer (`completion_tokens_details.reasoning_tokens`).
- `out`, `cost` : absents dès qu'UN appel de l'échange ne les a pas fournis. Un
  total partiel se lirait comme un compte exact. Aucune estimation à la place :
  sans `usage`, la ligne ne porte que la durée.
- `cost` : `usage.cost`, en dollars. Mesuré sur OpenRouter le 2026-12-23, présent
  sans paramètre particulier.

Affichage : `metricsLineHtml` (ui.js), sous le texte, au survol de la réponse
(opacité : la place reste réservée), détail en infobulle. Les
tours intermédiaires qui ont leur propre bulle n'en portent pas : seule la
réponse finale. Les exports ne les reprennent pas.

« Continuer » additionne (`mergeResponseMetrics`) : c'est le même message.

## `ctx` — le décompte réel, au retour sur la conversation

`{ in, base }` : `usage.prompt_tokens` du dernier appel, et le poids en
caractères du contexte ESTIMÉ au même moment (`contextBaseChars`), sans ce qui
change à chaque tour (`CTX_VOLATILE_SOURCES` : date, résumés, restaurations).

Quand il n'y a pas de manifeste d'un envoi de la session,
`effectiveContextManifest` simule le contexte puis demande `keptUsageFor`. Le
décompte sert si, et seulement si :

- la réponse qui le porte est la DERNIÈRE entrée du fil. C'est ce qui rend
  inutile toute invalidation : édition, compaction, aparté versé changent la
  dernière entrée, et un changement de branche amène une réponse avec son propre
  décompte ;
- le modèle est le même (un autre découpe autrement les tokens) ;
- le poids estimé est EXACTEMENT le même. Outils, souvenirs, skills ou prompt
  modifiés : estimation, avec son « ≈ ». Revenus à l'identique : décompte réel.

Au démarrage, les outils MCP arrivent après l'ouverture de la conversation : la
pilule montre une estimation, puis `syncContextAfterMcpChange` la resynchronise
et le poids redevient le bon.

La part servie par le cache n'est pas gardée : elle décrit l'envoi passé, pas le
prochain.

Le poids est calculé avec le contexte de la GÉNÉRATION (`convId`, `spaceId` de
`gen`), qui peut finir hors écran.

Vérification : `verify-response-metrics.mjs`, `tests/test-response-metrics.js`.
