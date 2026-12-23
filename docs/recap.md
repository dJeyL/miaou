# Récapitulatif au retour

En rouvrant une conversation dont le dernier message date de plus de
`RECAP_AFTER_MS` (24 h), une ligne au bas du fil rappelle où on en était. Le résumé
complet se déplie au clic. Elle disparaît au premier message envoyé.

**Aucun appel de plus.** La phrase est le champ `state` du résumé que MIAOU produit
déjà en quittant une conversation ou après une minute de repos (`SUMMARY_PROMPT`,
api.js). Mesuré le 2026-12-23 sur quatre modèles et trois conversations : 24 JSON
valides sur 24, phrases de 9 à 25 mots. Un `state` absent ou trop long laisse le
résumé valable (`normalizeSummaryState`).

**Conditions** (`recapFor`, utils.js, pur) : résumé présent et non supprimé, porteur
d'un `state`, et dont le `messageCount` est celui du fil. Un résumé en retard
annoncerait un état dépassé : dans le doute, rien. Jamais pour un agent, ni pendant
une génération (`renderRecapLine`, ui.js).

Les résumés d'avant ce champ n'en ont pas, et ne sont pas refaits pour ça : leur
conversation n'a de rappel qu'après un nouveau message, ou un résumé régénéré à la
main : page de l'Espace, onglet Résumés, résumé déplié, « Régénérer le résumé »
(`regenerateSummaryItem`, ui.js). L'ancien résumé reste en place si l'appel échoue.
L'appel part à la paire (serveur, modèle) de la conversation, comme un résumé
automatique ; s'il échoue, le toast nomme cette paire et propose de réessayer avec la
paire active. Un serveur supprimé des réglages retombe sur la paire par défaut
(`targetForConv`).
« Supprimer » puis « Rétablir » ne régénère rien : l'ancien revient tel quel.

`renderRecapLine` est appelée par `renderThread` et, au point d'écriture d'un
résumé, par `onSummaryChanged` : supprimer ou régénérer le résumé met la ligne à
jour. Le texte vient du modèle, posé en `textContent`.

Vérification : `verify-recap.mjs`, `tests/test-recap.js`.
