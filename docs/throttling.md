# Limite de débit d'un serveur API (lot BH)

Sur un 429 qui dit quand revenir, MIAOU attend, le montre dans la bulle, puis rejoue la
même requête seul. Le refus arrive avant le premier token : rien n'est perdu ni dupliqué.
Code : `throttle.js`, appelé par `streamCompletion` et `silentCompletion` (api.js).

## Quand MIAOU attend

`throttleWaitMs` : un `Retry-After` lisible (secondes ou date HTTP), de
`THROTTLE_MAX_WAIT_MS` au plus, plus une seconde de marge. Sinon (en-tête absent, ou quota
épuisé pour une heure), le refus s'affiche tout de suite, bulle et toast.

`Retry-After` n'est pas lisible partout : en appel direct vers une autre origine, le
navigateur le cache tant que le serveur ne l'expose pas (`Access-Control-Expose-Headers`).
Par le relais LLM du proxy (`/llm/<slug>`, même origine), il arrive toujours.

Un même appel est rejoué `THROTTLE_MAX_TRIES` fois, puis le refus s'affiche avec la cause
probable : une requête plus grosse que la limite à elle seule ne passera jamais.

## La porte

Une par (URL du serveur, modèle), clé `temperatureRefusedKey`. Le 429 la ferme
(`noteThrottled`) ; tout appel qui vise la paire attend devant (`throttleEnter`) au lieu de
partir se faire refuser.

- **Un éclaireur.** À l'échéance, un seul appel passe. Ses en-têtes 2xx ouvrent la porte
  aux autres (`pass.ok()`), un nouveau 429 la referme. Tous ensemble, ils referaient tomber
  la limite.
- **Ordre** (`throttleRank`) : conversation affichée, autres réponses, appels silencieux. Lu
  à l'ouverture : l'utilisateur a pu changer de conversation.
- **`pass.done()` dans un `finally`, toujours.** Un éclaireur qui sort sur une panne ou un
  Stop doit rendre sa place, sinon la porte reste fermée pour tous.
- **« Réessayer maintenant »** part avant l'échéance. `Retry-After` est souvent la durée de
  la fenêtre, pas ce qu'il en reste (mesuré le 2026-12-23 sur une passerelle LiteLLM : 60 à
  chaque refus) : c'est un majorant.

Chaque fenêtre a ses portes et découvre la limite par son propre 429.

## Ce qui attend, ce qui n'attend pas

- **Réponses** (conversation, agent, parent réveillé, aparté) : attendent. Le chien de garde
  n'est armé qu'après l'attente, sinon la modale de silence s'ouvrirait (piège 10).
- **Appels silencieux** (titres, résumés, mémoire, descriptions, compaction) : attendent, HORS
  de leur délai propre, qui ne compte que la requête.
- **Éphémères** (`THROTTLE_EPHEMERAL` : étapes, message suggéré) : abandonnés, leur
  résultat serait périmé.

L'attente est déduite de la durée affichée de la réponse (`onThrottleWaited`), et un Stop
pendant l'attente ne compte pas comme un appel dans les statistiques : rien n'est parti.

## Affichage

`gen.throttle` est la donnée, `throttleHookFor` son seul écrivain, `paintGenThrottle` la
peinture (piège 28) ; `attachGenerationToScreen` la relit quand on revient sur la
conversation. La ligne prend la place du patienteur (`clearWaiterFor`) et se met à jour en
place, pour ne pas voler le focus d'un bouton. La phase `throttled` du composer rend ensuite
la phase d'avant. L'aparté peint la même ligne dans sa note.

**« Abandonner » et Stop font la même chose**, `abortStream` : `gen.abort` porte le
contrôleur pendant l'attente. Dans une conversation (`dropAsRefusal`), la bulle montre alors
le refus du serveur, sans toast (`err.dropped`) : une bulle vide n'expliquerait rien. Une
continuation, un agent ou un parent réveillé s'arrêtent comme sur un Stop ordinaire.

## Vérification

`tests/test-throttle.js` : purs, porte, et les vrais `streamCompletion`/`silentCompletion`
devant un `fetch` qui refuse, horloge pilotée. L'écran (ligne dans la bulle et l'aparté,
aller-retour entre conversations, boutons, focus, largeur téléphone) :
`verify-throttle.mjs`.
