# Qui a généré un texte

Un texte rédigé par un modèle hors du fil garde le modèle et le serveur qui l'ont
produit : `{ model, server }`, `server` étant le NOM du serveur au moment de l'appel,
comme sur une réponse. Lisible même si le serveur a été supprimé ou renommé.

`authorOf(target)` (utils.js) fait la marque depuis la paire ou la génération qui a servi
à l'APPEL, jamais depuis l'écran relu après.

| Texte | Champ | Posé par |
|---|---|---|
| Résumé | `generatedBy` de l'entrée | `generateSummary` la rend, les quatre écrivains la recopient |
| Description de fichier | `descriptionBy` du record et de ses versions | `describeFileIfNeeded` ; outils `files__*` quand le modèle passe une description |
| Souvenir, proposition, journal | `generatedBy` | `runMemoryPass`, outils `memory__*` (`toolAuthor`) |
| Titre | `titleBy` de la conversation | `applyGeneratedTitle` |
| Résumé de compaction | `model` et `server` à plat, comme une réponse | `runCompaction` |

**La marque suit le texte.** Un texte retapé par l'utilisateur la perd
(`persistConvTitle`, `_reattributeMemory`), une annulation la rend (`MEMORY_PROVENANCE`,
`_recordFromVersion`), une proposition acceptée la transmet. Sortir du champ de titre
sans rien changer la garde.

**Absente, elle ne s'affiche pas et ne se devine pas** : textes d'avant ce champ
(2026-12-23), ou tapés.

**Jamais envoyée au modèle.** Les textes servis passent par des projections à champs
choisis (`_liveMemoryEntries`, `summaryLight`, `buildLibraryManifestBlock`,
`files__list`). Les exports ne la montrent pas.

## Affichage

`generatedByHtml(by)` : le modèle seul, « Généré par » puis « serveur › modèle » au
survol, même classe `.gen-by` partout. Le titre n'a pas de texte permanent : l'infobulle
de son bouton (`retitleTip`, posée par `syncRetitleTip`). Sur un fichier, la marque est à
la fin de la description et non sur la ligne de faits, qui parle du fichier.

Non marqués : intitulés d'étape et message suggéré, éphémères.

Vérification : `verify-generated-by.mjs`, `tests/test-generated-by.js`.
