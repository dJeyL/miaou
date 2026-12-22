# Annotations sur les réponses (lot BD)

`annotations.js`, `annotations.css`. Sélectionner un passage d'une réponse, le commenter, tout
envoyer avec le message suivant. Le commentaire est facultatif : citer puis écrire « reformule
ça » suffit. Un envoi sans texte demande au moins un commentaire (`quotesStandAlone`).

## Sélection

`annotationTargetFromSelection` retient une sélection contenue dans UN `.body` de réponse de
`#thread`. Hors champ : questions, traces d'outils, messages d'erreur, volet (aparté compris).

- Un triple clic finit au début de l'élément suivant, donc hors du corps : accepté tant que ce
  qui dépasse n'a pas de texte.
- Le texte cité est celui affiché, sans sa mise en forme. Au-delà de `ANNOTATION_MAX_CHARS`, le
  milieu est retiré, la coupe est marquée et dite au modèle.
- Le bouton « Commenter » suit `selectionchange`, et attend le relâchement de la souris. Il se
  place SOUS le passage : au-dessus, un écran tactile affiche le menu du système.
- Possible pendant que la réponse s'écrit : le rendu par blocs épargne déjà une sélection
  (`docs/rendering.md`).

Le commentaire se tape dans la puce, au-dessus de la saisie, pas dans une bulle flottante : rien à
placer, et le clavier d'un téléphone ne la recouvre pas.

## En attente

`_annotations` : en mémoire, par conversation, propre à l'onglet du navigateur. Rien ne survit au
rechargement, que `reloadBlockState` retient. `renderAnnotationRail` ne recrée jamais une puce
présente (le curseur y serait perdu).

Tout chemin qui change la conversation affichée appelle `onAnnotationsScreenChanged`.
`ensureConversation` n'en a pas besoin : sans conversation, il n'y a pas de réponse à citer.

Pendant une génération, la mise en file est **refusée et le dit**, comme avec une pièce jointe : la
file ne garde que du texte. Un message déjà en file part sans emporter les annotations.
`/btw` et `/compact` les laissent en attente.

## Message envoyé

- `quotes: [{ text, comment, cut? }]` : champ du message utilisateur, dans les DEUX listes
  blanches (`projectConvMessages`, `projectThreadToMessages`).
- `content` : bloc `<miaou_annotations>` puis le texte, skill comprise (`annotatedContent`). Figé à
  l'envoi, donc identique d'un tour à l'autre.
- `displayText` : le texte tapé seul, éventuellement vide.

Ce que chaque lecteur en montre :

| Lecteur | Contenu |
|---|---|
| bulle, export HTML | `quotesHtml` (échappé : le passage vient du modèle), puis le texte |
| export Markdown, copie, résumé | `withQuotesMarkdown` : passages en citation, commentaires, texte |
| recherche dans l'historique et de résumés liés | `userTypedText` : commentaires et texte, sans le passage, déjà trouvé dans sa réponse |
| rail de navigation | le texte, à défaut le premier commentaire |

L'édition d'un message garde ses passages, affichés au-dessus du champ, et recompose `content`.
Les commentaires déjà envoyés ne se modifient pas.

Le style de l'export est dans `EXPORT_CSS`, à part (piège 22). Les passages n'y sont pas bornés en
hauteur ; à l'écran, un long passage défile dans son cadre.

Vérification : `tests/test-annotations.js`, `.claude/skills/run-miaou/verify-annotations.mjs`.
