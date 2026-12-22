# Branches de conversation (lot BC)

`branches.js`. Éditer un message ou régénérer une réponse garde la suite écartée ; un
sélecteur « ‹ 2/3 › » sur le message y revient.

## Le fil reste linéaire

`conv.messages` est la suite **active**, seule. Envoi, recherche, résumé, exports HTML et
Markdown, outils `conv__*` : aucun ne connaît les branches, et c'est voulu. Seule la
sauvegarde complète les emporte.

Changer de version ne change **que le fil**. Fichiers écrits, souvenirs, commandes
exécutées restent en l'état.

## Stockage

Store IndexedDB `branches` (base v7), un record par conversation :

```
{ id: convId, forks: [ { at, active, alts: [ alt | null, … ] } ] }
alt = { ts, messages, forks }
```

- `at` : index du premier message qui diffère. Juste parce que le fil ne change qu'en fin,
  ou par ces deux gestes. **Tout code qui retirerait ou insérerait un message au milieu
  d'un fil décalerait les bifurcations.**
- `alts[active]` vaut `null` : cette suite est celle du fil.
- Une suite rangée emporte les bifurcations plus profondes qu'elle, qui reviennent avec elle.
- Une suite vide (réponse jamais arrivée) n'est pas une version : rien n'est rangé, et elle
  disparaît quand on la quitte.

**Un store à part, pas un champ de la conversation** : `splitConvRecord` range tout champ
autre que `messages` dans l'étage 1 du cache, permanent en mémoire. Seul le record de la
conversation affichée est chargé (`openConversation`).

**Une transaction pour deux stores** : `persistCurrent(mutate)` écrit le fil raccourci et la
suite rangée ensemble (`putBranchesInTx`), sinon une interruption entre les deux perdrait la
suite. `mutate` s'applique au record relu dans la transaction. La suppression d'une
conversation emporte son record de la même façon.

Sauvegarde : section facultative `idb.branches`, sans changement de version du format (même
règle que `usageStats`). À l'import, `extractImportedBranches` écarte une forme illisible.

## Gestes

- `stowThreadTail(at)` : coupe et range. Appelé par `editUserMessage` et `regenerateResponse`.
- `switchThreadBranch(at, to)` : relit le record, puis revérifie l'écran après l'`await`. Refusé
  pendant une occupation (`reclaimOccupation`, autre onglet compris) et quand un agent travaille.

Deux effets à connaître :

- **Résumé** : il se juge à jour au nombre de messages, que deux branches peuvent partager.
  `markSummaryOutdated` efface ce compte ; l'ancien résumé sert en attendant.
- **« Défait » d'une écriture `local`** : la règle du dernier geste ne voit que le fil. Quitter
  une branche qui a écrit des fichiers retire donc ces bilans, et leur « refaire »
  (`dropUndoneLocalRestores`). « Défaire » reste, avec sa confirmation.

Une compaction posée dans une branche part et revient avec elle.

## Sélecteur

`syncBranchSelectors`, appelé par `syncLastAssistantActions`. Porté par la première bulle de la
suite (tête de son groupe si c'est une réponse), ou par la question quand la réponse n'est jamais
arrivée. Pendant une génération il reste en place, inerte.

Au changement de version, le message comparé garde sa place à l'écran. La position est **tenue**
pendant la stabilisation (`stickToBottomWhileSettling(place)`) : hors écran, une bulle neuve n'a
qu'une hauteur estimée (`content-visibility`), et une correction unique visait 800 px à côté.

Vérification : `tests/test-branches.js` (dont une propriété : aucune suite de gestes ne perd une
version), `.claude/skills/run-miaou/verify-branches.mjs`.
