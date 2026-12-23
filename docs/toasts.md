# Toasts

Annonce ponctuelle d'un événement survenu là où l'utilisateur ne regarde pas
(lot AG). Code : `src/js/toasts.js` (DOM, minuteurs, observation de la mise en
page), purs dans `src/js/utils.js`, styles dans `src/css/toasts.css`, jetons
dans `base.css` / `theme-light.css`.

## Le critère : l'état sur la surface passive, le front en toast

MIAOU a longtemps refusé le toast (lots T, J, V-3, AB-5, U-1) : un état durable
doit rester lisible sans avoir à surprendre une notification. La règle qui
réconcilie ce refus et le besoin est la suivante : **un état reste porté par sa
surface passive** (le chat, les pastilles, les badges), **le toast n'en annonce
que les fronts** — la pose d'un état, la panne ou le retour d'un service, l'échec
d'une action lancée plus tôt. Un toast « collant tant que l'état dure » serait un
bandeau déguisé : tout branchement qui en ferait le porteur d'un état durable
est hors critère.

Pas de toast de succès pur (génération ou agent terminé hors écran,
conversation déplacée : les badges le disent). Deux exceptions. Le « service
rétabli » referme un incident annoncé. La mémoire automatique annonce ce qu'elle
a écrit : l'utilisateur ne l'a pas demandé, il doit le savoir et pouvoir le défaire.

La ligne des raccourcis masquée d'un clic (`composer-hint`) n'en est pas une non
plus : le toast y porte l'annulation, seul endroit où la retrouver est dit.

## API

```js
showToast({ key, level, theme, text, action, body, persistent, onClose })
dismissToast(key)
```

- `key` — clé de cause. Un toast de même clé **remplace** l'ancien au lieu de
  s'empiler (`backend:<serverId>`, `mcp:<name>`, `summary:<convId>`…).
- `level` — `'info'`, `'warn'` ou `'error'`. La couleur (filet gauche, glyphe)
  dit le niveau.
- `theme` — clé de la table fermée `TOAST_GLYPHS` (toasts.js) ; le glyphe dit le
  thème. Un site d'appel choisit un thème, jamais un dessin.
- `text` — posé en `textContent`, jamais en HTML : il cite des noms de
  conversation ou des messages d'erreur venus d'ailleurs. Espaces insécables
  après « et avant ».
- `action` — optionnelle, `{ label, run }`. Le clic sur le corps appelle `run()`
  puis ferme — **sauf si `run()` rend exactement `false`** : l'action a refusé
  (elle a dit pourquoi, typiquement par un second toast), et le toast reste
  pour qu'on puisse la retenter. Seul usage à ce jour : « Recharger » du toast
  de nouvelle version, qui refuse pendant une génération (`docs/pwa.md`).
  `run()` est donc appelé AVANT la fermeture. La ligne de `label` suivie d'un chevron est le signal AU REPOS
  qu'un toast est cliquable ; sans action, ni ligne, ni survol, ni curseur.
  Un toast qui NOMME un serveur mène à SA carte, pas au seul drawer :
  `openApiServerCard(serverId)` / `openMcpServerCard(name)` (ui.js) ouvrent le
  drawer puis `revealServerCard` fait défiler la carte si elle n'est pas
  visible EN ENTIER (haut aligné si elle dépasse la zone visible) et la signale
  brièvement (`.cfg-card.is-target`, posée puis retirée par minuterie, donc
  lisible sous reduced-motion). Côté API la cible est l'id, jamais le nom : deux
  serveurs peuvent être homonymes — d'où `gen.serverId`, capturé avec
  `serverName` au début de la génération. Carte introuvable (serveur supprimé ou
  renommé depuis) : le drawer s'ouvre simplement. `revealServerCard` accepte
  aussi une liste de cartes (ordre du drawer) : toutes signalées, la première
  amenée en vue — c'est le cas de la pastille de topbar des serveurs MCP
  injoignables ou à autoriser (`docs/mcp.md`). Défilement et liseré vivent dans
  `revealAndFlashCards`, partagé avec la bibliothèque de fichiers d'Espace
  (arrivant, carte déplacée par le tri, cf. `docs/spaces.md`) : un seul signal
  à la fois, toutes surfaces confondues.
- `body` — optionnel, un nœud DOM fourni par l'appelant, posé sous le texte
  (classe `toast-content`, toast `.has-content`). **Exclusif d'`action`** : un
  champ ne peut pas vivre dans le `<button>` d'un corps cliquable, le corps
  reste donc un `<div>` et `action` est ignorée. Seul usage : la saisie d'un
  mot de passe volatil (`volatile-secret:<carte>:<clef>`, mcp-secrets.js, cf.
  `docs/mcp.md`, point 23). Remplacer un tel toast par sa clé remplace aussi
  son champ : l'appelant ne ré-émet donc jamais par-dessus une frappe en cours
  (focus ou contenu dans le champ).
- `persistent` — erreur de perte de données (P1) : pas d'auto-fermeture. Aussi
  posé sur l'annonce de nouvelle version, qui n'est pas une erreur mais attend
  un geste.

- `onClose` — appelé quand l'utilisateur ferme à la croix, et seulement alors : ni
  éviction, ni remplacement, ni action. Seul usage : l'annonce de la mémoire
  automatique, remontrée au démarrage tant qu'elle n'a pas été vue.

## Thèmes et glyphes

Aucun glyphe n'est dessiné pour les toasts : chacun reprend celui qui dit déjà
la même chose ailleurs (une métaphore = un usage). Les tracés sont recopiés, et
leur source citée dans le commentaire de `TOAST_GLYPHS` — les retoucher ensemble.

| Thème | Glyphe repris de |
|---|---|
| `storage` | le cylindre de la catégorie « Données » des réglages |
| `services` | la prise de la catégorie « Connexion » des réglages |
| `agents` | `ICON_AGENT` (acks.js), le robot du bandeau d'agent |
| `clipboard` | le glyphe des boutons « Copier » |
| `export` | le bouton d'export de conversation |
| `files` | le bouton « Fichiers de l'espace » de la topbar |
| `settings` | la roue dentée du bouton des Réglages |
| `summary` | la bulle du bandeau de résumés liés |
| `memory` | `ICON_MEMORY` (acks.js), le signet des souvenirs |
| `update` | les flèches du bouton « Reconnecter » d'une carte MCP |

Le cylindre et la prise sont des glyphes pleins, les autres au trait : écart
assumé, la reprise à l'identique primant sur l'homogénéité de graisse.

## File, plafond, remplacement (purs, testés)

`toastQueueUpsert(list, item, max)` tient la file du plus ancien (haut de la
pile) au plus récent (bas, contre l'ancre). **Le plus récent est toujours en
bas** : un toast remplacé par sa clé y revient, comme un toast neuf (option B de
la maquette, Julien — l'option A, garder sa place, obligeait l'éviction à porter
une date en plus de la position). Au-delà de `TOAST_MAX_VISIBLE` (4, constante
et non clef de config), **le plus ancien non-erreur sort d'abord** ; si tous
sont des erreurs, la plus ancienne. Cas limite assumé : quatre erreurs affichées
et un arrivant qui n'en est pas une — c'est lui qui ne trouve pas place.

`toastDurationMs(level, persistent)` : info 5 s, avertissement 8 s, erreur de
service 8 s (l'état reste porté par le chat), erreur P1 jamais. La croix est
toujours présente.

## Placement (pur `toastPlacement`, mesuré par `layoutToasts`)

En bas à droite, empilé vers le haut, **toujours collé au bord droit de ce qui
reste du fil** : le bord de l'écran, ou celui du volet ancré ouvert
(`docs/dock.md`). « À droite du composer » désigne la zone, pas un accolement au
champ. La hauteur dépend de la place :

- **`composer`** — la place libre à droite du champ de saisie atteint
  `--toast-w + 2 × --toast-inset` (332 px) : bas de la pile aligné sur celui du
  champ ;
- **`edge`** — sinon au-dessus du composer, qu'elle ne recouvre jamais, en bas
  du fil ;
- **`over-dock`** — moins de 332 px à gauche du volet : par-dessus lui, au bord
  droit de l'écran.

Sur l'accueil (`homeMode()`), la zone de saisie n'est pas au bas de la colonne et
ne dit rien de la place : la pile va dans le coin.

La place se **mesure** (`getBoundingClientRect` du champ), elle ne se déduit pas
d'un breakpoint : elle dépend de la sidebar et de `--col`. La largeur du volet est
celle qu'il VISE (`dockInsetPx`), son ouverture étant animée. Recalcul sur
`resize`, sur un `ResizeObserver` de `.composer` (sidebar, cran de colonne) et à
chaque `syncDock`.

Le conteneur `#toasts` vit hors de la topbar (qui isole les z-index), à
`z-index: 55` : au-dessus du volet (34, 38 sur mobile), des voiles (40) et des Réglages (50), sous la lightbox
(60) et la palette (70). Il ne capte aucun clic, seuls les toasts le font.

## Accessibilité et mouvement

- Conteneur `aria-live="polite"` ; chaque toast porte `role="alert"` (erreur,
  interrompt) ou `role="status"`.
- **Jamais de vol de focus** : la frappe dans le composer continue. Le corps
  cliquable est un `<button>`, la croix aussi : atteignables au clavier.
  **Une exception** : le toast de saisie d'un mot de passe volatil, ré-émis
  après une soumission faite DEPUIS son propre champ (mot de passe refusé,
  vérification impossible), focalise son nouveau champ vidé. Ce n'est pas un
  vol : la frappe était déjà là, et le remplacement par clé a détruit le
  champ qui avait le focus. Aucune autre émission de ce toast ne focalise.
- Minuteur **en pause au survol et au focus** ; au départ du pointeur, il reprend
  avec au moins 1,5 s.
- Hors de la pile d'Échap : Échap garde son sens (volet, Réglages).
- Entrée et sortie en transition, sous le kill-switch global (0.01ms). La sortie
  retire le nœud sur un minuteur (`TOAST_LEAVE_MS`), jamais sur `transitionend`.

## Jetons

Deux étages dans `:root` (base.css). `--float-*` est la matière d'un élément
flottant — surface, bordure, rayon, ombre (celle du `.model-menu`), typo — que
partagent toasts et infobulles (lot AH, `docs/tooltips.md`) : c'est le point
d'harmonie. `--toast-*` porte ce qui n'appartient qu'au toast (largeur, marges,
filet, glyphe, couleurs de niveau) : c'est le point de dissemblance,
l'infobulle n'en reprend rien et porte son propre étage `--tip-*`.
Niveaux : `--toast-info` vaut `--ok` (les seuls toasts info sont des
« rétabli »), `--toast-warn` a sa propre valeur par luminosité (plus saturée en
clair que `--pending`, jugé terne), `--toast-err` vaut `--err`.

## Branchements

Tous les textes vivent dans toasts.js, un émetteur par événement (`toast*`) :
un site d'appel dit ce qui s'est passé, jamais comment l'annoncer.

**P1 — erreur, sans auto-fermeture**

| Événement | Émetteur, appelé par | Clé | Clic |
|---|---|---|---|
| Quota IndexedDB (front de `setStorageFull`) | `toastStorageFront`, storage.js — dans chaque onglet, le pair qui reçoit `storage-state` compris (S3) ; la levée retire le toast | `storage-quota` | Réglages › Données (`openSettingsCategory('donnees')`) |
| Quota localStorage (S2) | `toastLocalQuota`, `writeLocalStorage` — à chaque écriture refusée, pas d'état | `local-quota` | Réglages › Données |
| Écriture refusée par la garde anti-troncature | `toastTruncateRefused`, `persistGeneration` | `truncate:<convId>` | aucun |
| Réveil du parent échoué | `toastWakeFailed`, les deux `.catch` de `wakeParentWithPendingAgentResults` | `wake:<parentId>` | `gotoAgentInventoryRow(parent)`, cross-Space (S5) |

**P2 — avertissement, 8 s** : export HTML raté (`toastExportFailed`, rendu nul
ou exception dans `exportConvHtml` — le clic ne restait plus muet), renommage de
fichier de bibliothèque refusé (`toastRenameFailed`, le nom revenu à l'ancien
dit enfin pourquoi), copie refusée par le navigateur (`toastCopyFailed`, les
trois boutons « Copier »), résumé automatique raté (`toastSummaryFailed`, à
**chaque** échec — décision S4, à réévaluer si c'est bruyant : il est retenté
chaque minute), régénération demandée d'un résumé ratée (`toastSummaryRegenFailed`,
même clé ; l'ancien résumé est conservé, rien ne la retente ; avec un recours « Réessayer
avec » la paire active si elle diffère, le toast reste jusqu'à un geste), description de
fichier demandée et ratée (`toastFileDescriptionFailed`, `file-description:<id>`).

**Refus d'un serveur API — erreur, 8 s** : `toastApiRequestRefused`, appelé par
les trois `catch` de génération (`dispatchSend`, et les deux chemins d'agents,
où c'est le seul signal quand la génération tourne hors de l'écran), sur un
échec que `isApiRefusal` reconnaît comme un 4xx, sauf `err.dropped` (attente d'une limite de
débit abandonnée par l'utilisateur, `docs/throttling.md` ; un 429 daté n'arrive ici qu'après
ses reprises). Clé `api-refused:<serverName>`
(une rafale de 429 se regroupe), texte `apiRefusalToastText` qui garde le
message du serveur tel quel — souvent le seul endroit où il dit pourquoi, et
dans sa langue —, clic vers la carte du serveur. Ce n'est PAS un front de
santé : le serveur répond, la pastille reste verte (`failureMeansBackendDown`,
cf. `docs/backend-health.md`), donc aucun « rétabli » ne suit. Montré même quand
la bulle en erreur est à l'écran : le doublon est rare, et le toast se voit
d'où qu'on regarde.

**Fronts de services** — `syncHealthToasts`, appelé aux deux synchros de santé
(`syncConnDot`, `syncAuthorizationPending`) et nulle part ailleurs. Le pur
`healthFronts(prev, next)` décide par diff d'instantanés ; clés
`backend:<serverId>` et `mcp:<name>`, clic vers la carte du serveur (l'`id`
voyage sur l'événement backend). Règles, toutes testées : `ok → down` erreur, `down → ok` « rétabli »
(affiché même si l'erreur a été fermée, D5) ; `unconfigured` ne produit rien
dans aucun sens (`down → unconfigured` retire le toast sans rétablir) ; une
bascule de serveur actif est un changement de clé, pas un front ; au démarrage
l'état antérieur vaut `ok`, donc un backend déjà mort s'annonce ; côté MCP, un
serveur en reconnexion garde son dernier état ÉTABLI dans l'instantané (sans
quoi `error → connecting → ok` n'aurait jamais de « rétabli »), une attente
d'autorisation n'annonce rien, et un serveur supprimé ou désactivé en erreur
voit son toast retiré sans « rétabli ». Un troisième argument facultatif sert
les redémarrages de proxy que CET onglet attend (`docs/mcp.md`, point 24) :
`hold` (noms dont l'état brut compte comme `connecting` : les échecs de
reconnexion de l'attente ne sont pas des fronts) et `absorb` (noms dont
l'attente vient de finir : état enregistré sans annonce, toast d'erreur
antérieur retiré si le serveur est revenu). `syncHealthToasts(absorbNames)`
lit `hold` dans `proxyRestartAwaitedNames()` ; `absorbNames` ne vient que de
`releaseProxyBusy`.

**Mises à jour — émises hors de toasts.js.** Deux familles, chacune près de la
décision qu'elle annonce : la nouvelle version de MIAOU servie (`app-update`,
`app-update-wait`, pwa.js, cf. `docs/pwa.md`) et la mise à jour d'un proxy MCP
(`proxy-update:<nom>` persistant, plus `…:result` pour l'issue d'un `apply` et
`…:wait` pour la garde locale, mcp-update.js, cf. `docs/mcp.md`, point 22).
Le même fichier émet ceux du cycle de vie d'un proxy (point 24) :
`proxy-lifecycle:<nom>` persistant, une fois par modification de sa config
(erreur sans action si elle est invalide), et `proxy-restart:<nom>` suivi de
`…:confirm` (avertissement de coupure, appels en vol à couper : l'action
relance le geste confirmé), `…:result` et `…:wait`. Thème `update` partout.
Les refus de garde locale (`app-update-wait` et les `…:wait`) sont en `warn` :
le geste proposé par le toast n'a pas eu lieu, et le vert de l'`info` le
faisait lire comme un succès.

**Mémoire automatique** (`docs/memory.md`) : `toastAutoMemoryNotice`, clé `memory-notice`, persistant, clic vers
Réglages › Mémoire ; `toastMemoryPasses`, clé `memory:<convId>`, ou `memory` pour un toast groupé. Le clic mène à la
ligne au bas de la conversation, où l'on peut annuler, sinon à l'onglet Souvenirs. Niveau `info`.

**Mots de passe volatils — émis hors de toasts.js** (mcp-secrets.js, cf.
`docs/mcp.md`, point 23). Un toast persistant par clef en attente, clé
`volatile-secret:<carte>:<clef>`, thème `services`, niveau `info` tant que
rien n'a été essayé, `warn` après un refus ou une vérification impossible.
Il porte la saisie (`body`) : la clef peut être demandée par un appel venu
de n'importe où, alors que la carte est dans un drawer fermé. Ré-émis
seulement si son texte change (fermé à la croix, il ne revient qu'avec un
fait nouveau), jamais pendant une frappe, ni quand un renvoi automatique est
dû ; retiré dès que la clef n'attend plus, et pas émis après « Oublier »
dans l'onglet qui a oublié. Un échec de l'extension elle-même (refus
d'origine, proxy muet) part dans un second toast d'erreur,
`…:error`. Une saisie acceptée par tous les services qui ont rendu un verdict
est confirmée par un toast éphémère `…:accepted` (`volatileSecretAcceptedNotice`,
services nommés ; `warn` pour un succès partiel, quand un autre service n'a
pas rendu « accepté », nommé avec son état), dans l'onglet qui a saisi seulement :
la disparition du toast de saisie et de la pilule ne se remarquait guère. Le
renvoi automatique après un redémarrage du proxy a son propre toast,
`…:resend` : persistant pendant le dépôt (`volatileSecretResendingText`), il
devient sous la même clef la confirmation éphémère (« renvoyé et accepté »,
même fonction avec `resent`) ou se retire sur un échec — le toast de saisie
et la pilule paraissent alors, jamais avant (`volatileSecretResendAwaited`).
Sur un refus, le toast de saisie ne dit pas « incorrect » (rien n'a été
tapé) mais « renvoyé après le redémarrage du proxy, mais refusé », jusqu'à
la prochaine saisie ou au prochain oubli — dans les onglets voisins aussi,
prévenus par `secrets-changed`.

## Vérification

Purs : `tests/test-utils.js` (file, durées, placement, fronts de santé).
Rendu, rôles, focus, placement réel dans chaque mode, minuteurs, kill-switch,
et les branchements — quota provoqué sur le vrai chemin d'écriture (une
transaction avortée avec un `tx.error` nommé `QuotaExceededError`, ce que fait
un échec au commit), diffusion au second onglet, levée par suppression, fronts
de service, quota localStorage, export : `.claude/skills/run-miaou/verify-toasts.mjs`.
