# Prochain message suggéré

Réglage `suggestNext`, **éteint par défaut** : un appel au modèle de plus par
réponse. Sur un serveur local à un seul emplacement, cet appel peut aussi évincer
le cache de la conversation.

## Présentation

La suggestion EST le texte grisé (`placeholder`) du composer, en italique. Le
navigateur l'efface à la frappe et la ramène quand le champ est vidé : aucun état
à tenir. Tabulation, dans le champ vide, la recopie (`acceptComposerSuggestion`) ;
l'envoi reste un geste à part. Sans suggestion affichée, ou champ rempli,
Tabulation garde son rôle de navigation, et Maj+Tabulation toujours.

`syncComposerSuggestion` (ui.js) est le point d'écriture unique du texte grisé
d'un composer au repos, page de l'Espace comprise (`composerIdlePlaceholder`).
Appelé par `setComposerStreaming`, `syncConfigured`, `syncHome` et
`syncLastAssistantActions`, donc partout où la dernière réponse du fil change.

Sans touche Tabulation (téléphone), la suggestion se lit sans pouvoir être
reprise.

## Calcul

`maybeSuggestNext(gen)` (main.js) part des deux fins de génération d'une
conversation racine (envoi, parent réveillé), sur une fin nominale seulement :
ni Stop, ni réponse coupée, ni file d'interjections ou résultat d'agent qui
relance aussitôt. Paire (modèle, serveur) de la GÉNÉRATION, comme le titrage.
Nature d'appel `suggestion` dans les statistiques.

Le modèle reçoit la fin de l'échange (`suggestionTranscript`), bornée et sans
outils : pas le contexte de la conversation.

**Le modèle étiquette, le code refuse.** Première ligne `QUESTION`, `FIN` ou
`SUITE`, et `parseSuggestion` ne garde que `SUITE`. Mesuré le 2026-12-23 sur cinq
modèles et huit fins d'échange : avec « réponds AUCUN si l'assistant pose une
question », le modèle répondait à la place de l'utilisateur, budget inventé
compris. Avec l'étiquette, les messages inventés arrivent encore, mais tous sous
`QUESTION`. Coût accepté : une offre étiquetée `QUESTION` à tort (Mistral Small)
ne donne pas de suggestion.

Sont aussi refusés un texte de plus de `SUGGEST_MAX_CHARS` et une commande (`/…`),
qui agirait à l'envoi.

## Persistance

Champ `suggestion: { ts, text }` de la conversation, écrit par
`persistConversationField` (jamais par une réécriture des messages : l'appel finit
après la persistance de l'échange). `ts` est celui de la réponse décrite :
`suggestionFor` n'affiche que si elle est encore la dernière entrée du fil. Un
message envoyé, une autre branche ou une compaction la périment sans l'effacer.

Vérification : `verify-next-message.mjs`, `tests/test-next-message.js`.
