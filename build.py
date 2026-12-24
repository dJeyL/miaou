#!/usr/bin/env python3
"""
build.py — assemble dist/miaou.html depuis src/
Usage : python build.py
"""
import argparse
import base64
import difflib
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).parent
SRC  = ROOT / 'src'
DIST = ROOT / 'dist'

# Ordre de concaténation — les dépendances d'abord
JS_ORDER = [
    'utils.js',
    'docs.js',
    'sync.js',
    'storage.js',
    'memory.js',
    'memory-auto.js',
    'branches.js',
    'modes.js',
    'usage-stats.js',
    'agents.js',
    'resources.js',
    'library.js',
    'skills.js',
    'mcp-skills.js',
    'mcp-select.js',
    'context-filter.js',
    'mcp.js',
    'tools.js',
    'api.js',
    'ui.js',
    'settings.js',
    'dock.js',
    'file-view.js',
    'aside.js',
    'annotations.js',
    'space-page.js',
    'toasts.js',
    'tooltips.js',
    'nav-rail.js',
    'acks.js',
    'export.js',
    'multitab.js',
    'stall.js',
    'throttle.js',
    'pwa.js',
    'mcp-update.js',
    'mcp-secrets.js',
    'mcp-elicit.js',
    'mcp-local.js',
    'mcp-local-card.js',
    'mcp-local-restore.js',
    'main.js',
]

# Ordre de concaténation CSS — l'ordre EST la cascade (les surcharges de même
# spécificité comptent sur lui) : base d'abord (@import des fontes en tête de
# feuille, exigence CSS), thème clair en dernier.
CSS_ORDER = [
    'base.css',
    'sidebar.css',
    'chat.css',
    'composer.css',
    'drawers.css',
    'settings.css',
    'dock.css',
    'aside.css',
    'file-view.css',
    'annotations.css',
    'space-page.css',
    'tools.css',
    'palette.css',
    'toasts.css',
    'tooltips.css',
    'usage-stats.css',
    'responsive.css',
    'theme-light.css',
]

CSS_PLACEHOLDER = '/* __CSS__ */'
JS_PLACEHOLDER  = '/* __JS__ */'


def read(path: Path) -> str:
    return path.read_text(encoding='utf-8')


def strip_js_comments(src: str) -> str:
    """Retire les commentaires // et /* */ d'une source JS, en respectant les
    strings ('...', "...", `...` avec ${...} imbriqués à l'infini) et les
    regex literals. Le contenu des strings/template literals n'est jamais
    modifié (un '//' dans une URL, par ex., doit survivre).

    Implémentation à pile explicite : chaque niveau de ${...} imbriqué dans
    un template literal empile un contexte 'template' ; le PREMIER '}'
    rencontré dépile vers le contexte parent (pas de comptage d'accolades de
    code internes) — conservateur : un objet littéral nu dans un ${...} (ex.
    `${ {a:1}.a }`) dépile prématurément, mais le frame template dégénéré
    recopie tout verbatim, donc la sortie reste correcte (au pire un
    commentaire à l'intérieur du ${...} survivrait). Aucune occurrence réelle
    dans src/js à ce jour."""
    out = []
    i = 0
    n = len(src)
    # Pile de frames : ('code',) en haut niveau, ('template',) quand on est à
    # l'intérieur d'un ${...} — dépilé au premier '}' rencontré (voir docstring).
    stack = [('code',)]

    def prev_significant_char():
        for j in range(len(out) - 1, -1, -1):
            chunk = out[j]
            for k in range(len(chunk) - 1, -1, -1):
                c = chunk[k]
                if not c.isspace():
                    return c
        return ''

    def consume_string(quote):
        nonlocal i
        out.append(quote)
        i += 1
        while i < n:
            if src[i] == '\\' and i + 1 < n:
                out.append(src[i:i + 2])
                i += 2
                continue
            out.append(src[i])
            if src[i] == quote:
                i += 1
                return
            i += 1

    def consume_template_start():
        # Ouvre un template literal : empile juste le marqueur de backtick,
        # le contenu est traité par la boucle principale caractère par
        # caractère (pour détecter ${ et le backtick fermant).
        nonlocal i
        out.append('`')
        i += 1
        stack.append(('template',))

    while i < n:
        frame = stack[-1]
        c = src[i]

        if frame[0] == 'template':
            if c == '\\' and i + 1 < n:
                out.append(src[i:i + 2])
                i += 2
                continue
            if c == '`':
                out.append(c)
                i += 1
                stack.pop()
                continue
            if c == '$' and i + 1 < n and src[i + 1] == '{':
                out.append('${')
                i += 2
                stack.append(('code',))
                continue
            out.append(c)
            i += 1
            continue

        # frame == 'code' (top-level ou intérieur d'un ${...})
        if c == '}' and len(stack) > 1:
            out.append(c)
            i += 1
            stack.pop()
            continue

        if c == '/' and i + 1 < n and src[i + 1] == '/':
            j = src.find('\n', i)
            i = n if j == -1 else j
            continue

        if c == '/' and i + 1 < n and src[i + 1] == '*':
            j = src.find('*/', i + 2)
            i = n if j == -1 else j + 2
            continue

        if c == "'" or c == '"':
            consume_string(c)
            continue

        if c == '`':
            consume_template_start()
            continue

        if c == '/':
            # Distinction division / regex literal : heuristique standard
            # basée sur le dernier caractère significatif précédent.
            prev = prev_significant_char()
            regex_context = prev == '' or prev in '([{,;:!&|?=+-*%^~<>' or prev == '\n'
            if regex_context:
                j = i + 1
                in_class = False
                closed = False
                while j < n:
                    ch = src[j]
                    if ch == '\\':
                        j += 2
                        continue
                    if ch == '[':
                        in_class = True
                    elif ch == ']':
                        in_class = False
                    elif ch == '/' and not in_class:
                        closed = True
                        j += 1
                        break
                    elif ch == '\n':
                        break
                    j += 1
                if closed:
                    while j < n and src[j].isalpha():
                        j += 1
                    out.append(src[i:j])
                    i = j
                    continue

        out.append(c)
        i += 1

    return ''.join(out)


def strip_css_comments(src: str) -> str:
    """Retire les commentaires /* */ d'une source CSS en respectant les strings
    ('…' et "…", échappements \\ compris) : un content: '/*' doit survivre.
    Le CSS n'a ni //, ni regex literals, ni templates — un scanner à deux
    contextes (code / string) suffit, bien plus simple que strip_js_comments."""
    out = []
    i = 0
    n = len(src)
    while i < n:
        c = src[i]
        if c == '"' or c == "'":
            quote = c
            out.append(c)
            i += 1
            while i < n:
                if src[i] == '\\' and i + 1 < n:
                    out.append(src[i:i + 2])
                    i += 2
                    continue
                out.append(src[i])
                if src[i] == quote:
                    i += 1
                    break
                i += 1
            continue
        if c == '/' and i + 1 < n and src[i + 1] == '*':
            j = src.find('*/', i + 2)
            i = n if j == -1 else j + 2
            continue
        out.append(c)
        i += 1
    return ''.join(out)


EXPORT_CSS_ANCHOR = 'const EXPORT_CSS = `'
EXPORT_SCRIPT_ANCHOR = 'const EXPORT_SCRIPT = `'


def _rewrite_export_literal(src: str, anchor: str, transform) -> str:
    """Applique `transform` au CORPS d'un littéral d'export de export.js.

    Facteur commun de strip_export_css_comments / strip_export_script_comments :
    même repérage, même posture de prudence, seul le nettoyage diffère.

    Ciblage volontairement rigide : littéral ancré en colonne 0, terminé par une
    ligne '`;'. Toute forme hors gabarit (renommage, ré-indentation) rend la
    source INCHANGÉE plutôt que de risquer une découpe fausse dans un template
    literal. Le contrôle 'ni backtick ni ${ dans le corps candidat' est le
    garde-fou de dernier recours du piège 22 ; il porte sur l'ENTRÉE : un
    backtick y signale que la recherche du '\n`;' s'est arrêtée au mauvais
    endroit. Contrôler la SORTIE ne servirait à rien — le strip aurait
    justement effacé le commentaire fautif, donc le signal."""
    start = src.find(anchor)
    if start == -1:
        return src
    if start != 0 and src[start - 1] != '\n':
        return src
    i = start + len(anchor)
    end = src.find('\n`;', i)
    if end == -1:
        return src
    body = src[i:end]
    if '`' in body or '${' in body:
        return src
    return src[:i] + transform(body) + src[end:]


def check_export_literal_integrity(src: str, filename: str) -> None:
    """Échoue le BUILD si un littéral d'export contient un backtick (piège 22).

    Distincte des passes de strip, et pour une raison de fond : quand un
    backtick se glisse dans le corps (typiquement dans un commentaire, seul
    endroit du littéral où l'on écrit de la prose), il clôt le template literal
    plus tôt que prévu. _rewrite_export_literal le détecte — son corps candidat
    contient alors un backtick — mais réagit en NE FAISANT RIEN, ce qui est la
    bonne posture pour un nettoyage cosmétique et la mauvaise pour un défaut :
    le build réussit, et produit un dist/miaou.html qui ne charge pas, avec pour
    seul symptôme un « Uncaught SyntaxError: Invalid or unexpected token » à une
    ligne du bundle qui ne désigne pas la source. Erreur payée deux fois — au
    lot R (un `.body` dans un commentaire CSS), puis en corrigeant le
    débordement des tableaux.

    Le critère tient en une phrase : le corps délimité par la PREMIÈRE ligne
    '`;' ne doit contenir aucun backtick. C'est la découpe que fait le moteur JS
    lui-même, donc un backtick à l'intérieur signifie littéralement que le
    littéral se termine ailleurs que là où l'auteur le croit. Ne pas chercher
    plus loin que cette première fin : le corps d'EXPORT_CSS irait alors
    englober EXPORT_SCRIPT, dont le backtick d'ouverture est parfaitement
    légitime.
    """
    for anchor in (EXPORT_CSS_ANCHOR, EXPORT_SCRIPT_ANCHOR):
        start = src.find(anchor)
        if start == -1:
            continue
        i = start + len(anchor)
        end = src.find('\n`;', i)
        name = anchor.split()[1]
        if end == -1:
            raise SystemExit(
                f"[build] {filename} : littéral {name} non terminé (pas de ligne '`;')."
            )
        body = src[i:end]
        if '`' not in body:
            continue
        bad = [
            (n, line) for n, line in enumerate(body.split('\n'), 1) if '`' in line
        ]
        detail = ' | '.join(f'ligne +{n} : {line.strip()[:70]}' for n, line in bad[:3])
        raise SystemExit(
            f"[build] {filename} : backtick dans le corps de {name} (piège 22). "
            "Il clôt le template literal — sans cette garde le build passerait, "
            "et c'est le CHARGEMENT du fichier qui casserait "
            f"(Uncaught SyntaxError). {detail}"
        )


def strip_line_comments_only(src: str) -> str:
    """Retire les lignes ENTIÈREMENT commentées (premier caractère non-blanc
    '//'), et rien d'autre.

    Délibérément plus bête que strip_js_comments : on ne scanne JAMAIS
    l'intérieur d'une ligne de code, donc aucun arbitrage division / regex
    literal / string. C'est ce qui rend la passe sûre sur EXPORT_SCRIPT, dont
    le corps est du JS vivant à l'intérieur d'un template literal — les
    échappements y sont doublés (un '\\\\' en source produit un '\\' à
    l'exécution),
    si bien qu'un scanner JS complet ne lit PAS la même chaîne que le moteur.
    Corollaire : EXPORT_SCRIPT ne tolère que des commentaires '//' en pleine
    ligne (cf. docs/exports.md) — un bloc /* */ ou un '//' en fin de ligne de
    code survivrait ici, silencieusement."""
    return '\n'.join(l for l in src.split('\n') if not l.lstrip().startswith('//'))


def strip_export_script_comments(src: str) -> str:
    """Retire les commentaires de ligne du littéral EXPORT_SCRIPT (export.js).

    Même motivation que strip_export_css_comments : ce JS statique part dans
    chaque export INTERACTIF (~2 Ko de commentaires sur 7). Le nettoyage est
    volontairement limité aux lignes '//' — voir strip_line_comments_only pour
    la raison, et la garde run_build_unit_tests qui interdit les blocs."""
    return _rewrite_export_literal(src, EXPORT_SCRIPT_ANCHOR, strip_line_comments_only)


def strip_export_css_comments(src: str) -> str:
    """Retire les commentaires du littéral EXPORT_CSS (export.js).

    strip_js_comments laisse intact le CONTENU des template literals — c'est
    voulu (une chaîne JS n'est pas du code). Mais EXPORT_CSS est une feuille de
    style figée (piège 22) : ses commentaires partaient dans dist/miaou.html ET
    dans CHAQUE fichier exporté (~6,5 Ko sur 17 Ko de feuille). On les retire
    donc explicitement, en réutilisant strip_css_comments.

    Repérage et gardes : cf. _rewrite_export_literal."""
    return _rewrite_export_literal(src, EXPORT_CSS_ANCHOR, strip_css_comments)


def strip_html_comments(src: str) -> str:
    """Retire les commentaires <!-- … --> du TEMPLATE HTML. Appelé AVANT la
    substitution des placeholders : le JS/CSS injectés ne sont jamais
    re-scannés (un '<!--' dans une string JS survivrait donc). Un commentaire
    non terminé est laissé tel quel (préférable à avaler la fin du fichier)."""
    return re.sub(r'<!--.*?-->', '', src, flags=re.S)


def collapse_blank_code_lines(src: str) -> str:
    """Réduit les runs de lignes entièrement vides à une seule (le strip des
    commentaires en laisse souvent plusieurs à la suite) ET retire le blanc de
    fin de ligne. Opère au niveau ligne, après strip_js_comments : à ce stade
    il ne reste plus de commentaires, donc plus besoin de distinguer
    regex/division/template — seul un examen ligne par ligne est nécessaire.

    Le rstrip vit ICI et non dans les strippers, qui traversent strings et
    template literals : y toucher au blanc modifierait le CONTENU d'une chaîne.
    À ce stade la passe est sûre — mais elle traverse quand même les templates
    (EXPORT_CSS/EXPORT_SCRIPT), donc l'invariant à tenir est qu'aucune ligne de
    src/js ne porte d'espace final SIGNIFICATIF. Il est vérifié : aucune n'en
    porte du tout, et ni CSS ni JS n'y sont sensibles. Une template literal de
    données textuelles serait le seul cas contraire — il n'y en a pas.

    Sans le rstrip, un commentaire retiré laissait son indentation (ligne de
    blanc pur, que le test `line.strip() == ''` détectait déjà sans la nettoyer)
    ou ses espaces d'alignement (commentaire de fin de ligne). ~1100 lignes du
    dist en portaient, ce qui rendait `git diff --check` inutilisable comme
    garde-fou sur le dépôt."""
    lines = src.split('\n')
    out_lines = []
    blank_run = 0
    for line in lines:
        line = line.rstrip()
        if line == '':
            blank_run += 1
            if blank_run > 1:
                continue
        else:
            blank_run = 0
        out_lines.append(line)
    return '\n'.join(out_lines)


# Un titre de section porte le slug, et FACULTATIVEMENT un libellé lisible après
# un tiret cadratin : `## pieces-jointes — pièces jointes`. Le libellé sert la
# phrase d'orientation d'`apercu`, composée au runtime : sans lui, cette phrase
# devrait recopier la liste des sujets en prose, et une telle énumération devient
# fausse au premier découpage sans qu'aucun grep de compteur ne la voie (elle
# n'annonce pas son propre nombre). Le libellé vit sur le titre pour qu'ajouter
# une section suffise à l'annoncer.
_HELP_SECTION_RE = re.compile(r'^##\s+(\S.*?)\s*$')
_HELP_LABEL_SEP = '—'


def parse_help_sections(text: str) -> tuple[dict, dict]:
    """Parse `src/help.md` en ({slug: markdown}, {slug: libellé}), tous deux ordonnés.

    Une section démarre sur une ligne `## <slug>` en début de ligne, le slug
    pouvant être suivi d'un tiret cadratin et d'un libellé lisible
    (`## pieces-jointes — pièces jointes`) ; le libellé est facultatif et n'entre
    pas dans le slug. Le contenu d'une section court jusqu'au prochain `## ` ou
    la fin. Le texte avant la première section est ignoré (le fichier commence
    par `## apercu`). Un slug dupliqué est une erreur (l'enum de l'outil dérive
    de ces clefs : pas de collision silencieuse). Les `## ` à l'intérieur d'un
    fence ``` ... ``` ne démarrent PAS de section.
    """
    sections = {}
    labels = {}
    current = None
    buf = []
    in_fence = False

    def flush():
        if current is not None:
            sections[current] = '\n'.join(buf).strip('\n')

    for line in text.split('\n'):
        stripped = line.lstrip()
        if stripped.startswith('```') or stripped.startswith('~~~'):
            in_fence = not in_fence
            if current is not None:
                buf.append(line)
            continue
        m = None if in_fence else _HELP_SECTION_RE.match(line)
        if m:
            flush()
            title = m.group(1)
            slug, _, label = title.partition(_HELP_LABEL_SEP)
            slug = slug.strip()
            label = label.strip()
            if not slug:
                raise ValueError(f'help.md : titre « {title} » sans slug')
            if slug in sections:
                raise ValueError(f'help.md : section « {slug} » dupliquée')
            current = slug
            if label:
                labels[slug] = label
            buf = []
        elif current is not None:
            buf.append(line)
    flush()
    return sections, labels


def load_help() -> tuple[dict, dict]:
    """Lit et parse `src/help.md`. Absent → échec bruyant (fichier versionné,
    son absence est une erreur, contrairement à config.jsonc qui warn)."""
    p = SRC / 'help.md'
    if not p.exists():
        raise FileNotFoundError(
            f'{p} introuvable — contenu d\'aide requis (outil miaou__about). '
            'Ce fichier est versionné : son absence est une erreur de build.')
    sections, labels = parse_help_sections(p.read_text(encoding='utf-8'))
    if not sections:
        raise ValueError(f'{p} ne contient aucune section « ## <slug> ».')
    return sections, labels


_SKILL_FRONTMATTER_RE = re.compile(r'^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)')


def system_skill_display_name(slug: str) -> str:
    """Nom d'affichage dérivé d'un slug (`files-promote` → « Files promote »).
    Miroir Python de skillDisplayNameFromSlug (skills.js) : repli quand le
    cartouche ne porte pas de `metadata.title`."""
    s = re.sub(r'[-_]+', ' ', slug).strip()
    return s[:1].upper() + s[1:] if s else ''


def parse_system_skill_file(text: str, path: Path, slug: str) -> dict:
    """Parse un fichier `src/system-skills/<slug>.md` : cartouche frontmatter
    `---\\nclé: valeur\\n---` en tête suivi du corps Markdown.

    Le cartouche suit le format Agent Skills : `name` EST le slug (charset
    contraint), pas un libellé libre. Le slug effectif reste dérivé du nom de
    fichier — c'est la clé IDB, elle doit être lisible depuis le fichier source
    sans l'ouvrir — et `name` doit lui être ÉGAL : la garde ci-dessous attrape
    le renommage de fichier sans mise à jour du cartouche, qui passerait sinon
    en silence et livrerait un fichier non conforme au format à qui le partage.

    Le libellé humain vit sous `metadata.title` (espace laissé libre par le
    format, ignoré par les autres lecteurs), à défaut il est dérivé du slug.
    Il compte : `buildSkillsContextBlock` (main.js) l'envoie au modèle à chaque
    tour pour les skills autotrigger, ce que les skills système sont toutes.

    Pas de clé `autotrigger` ni `enabled` : une skill système est TOUJOURS
    activée et autotrigger (figé par ensureSystemSkills, skills.js — aucun
    réglage possible dessus, cf. docs/skills.md).

    `metadata.user-invocable: true` la propose dans l'autocomplétion du `/`
    (défaut : masquée — ces skills s'adressent au modèle, et un `/slug` sur une
    skill qui garde un outil ne vaut pas lecture). Valeur stricte `true`/`false` :
    une faute de frappe masquerait la skill sans rien dire."""
    m = _SKILL_FRONTMATTER_RE.match(text)
    if not m:
        raise ValueError(f'{path} : cartouche frontmatter --- manquant en tête de fichier.')
    meta = {}
    title = None
    user_invocable = False
    in_metadata = False
    for line in m.group(1).split('\n'):
        indented = re.match(r'^\s+\S', line) is not None
        kv = re.match(r'^\s*([A-Za-z_-]+)\s*:\s*(.*)$', line)
        if not kv:
            if not indented:
                in_metadata = False
            continue
        key = kv.group(1).strip().lower()
        val = kv.group(2).strip().strip('"\'')
        if indented:
            if in_metadata and key == 'title' and val:
                title = val
            elif in_metadata and key == 'user-invocable':
                if val not in ('true', 'false'):
                    raise ValueError(
                        f'{path} : « user-invocable: {val} » — valeur attendue : true ou false.')
                user_invocable = val == 'true'
            continue
        in_metadata = (key == 'metadata' and not val)
        meta[key] = val
    if 'name' not in meta:
        raise ValueError(f'{path} : cartouche sans clé « name ».')
    if meta['name'] != slug:
        raise ValueError(
            f'{path} : « name: {meta["name"]} » ne correspond pas au nom de fichier '
            f'(slug attendu : « {slug} »). Dans le format Agent Skills, `name` EST le '
            f'slug ; le libellé humain va sous `metadata:` / `title:`.')
    body = text[m.end():].strip('\n')
    if not body:
        raise ValueError(f'{path} : corps de skill vide.')
    return {
        'name': title or system_skill_display_name(slug),
        'description': meta.get('description', ''),
        'content': body,
        'userInvocable': user_invocable,
    }


def load_system_skills() -> dict:
    """Lit `src/system-skills/*.md` → dict ordonné {slug: {name, description,
    content, userInvocable}}. Dossier absent ou vide → {} (pas d'erreur : les skills système
    sont une fonctionnalité additive, pas un prérequis de build)."""
    d = SRC / 'system-skills'
    if not d.exists():
        return {}
    out = {}
    for path in sorted(d.glob('*.md')):
        slug = path.stem
        out[slug] = parse_system_skill_file(read(path), path, slug)
    return out


# Config locale : le premier de ces fichiers qui existe est lu, SEUL (aucune
# fusion). Le `.jsonc` accepte commentaires et virgule finale, le `.json` reste
# strict — même contrat que la config de miaou-mcp-servers.
CONFIG_FILES = ('config.jsonc', 'config.json')
SAMPLE_FILE = 'config.sample.jsonc'

# Une chaîne JSON (reconnue pour être sautée : `"https://…"` n'ouvre pas un
# commentaire) ou un commentaire. Un `/*` jamais refermé n'est pas reconnu : il
# reste dans le texte, et le parseur JSON le refuse à sa position.
_JSONC_TOKEN_RE = re.compile(
    r'"[^"\\]*(?:\\.[^"\\]*)*"|//[^\r\n]*|/\*.*?\*/', re.DOTALL)
_TRAILING_COMMA_RE = re.compile(
    r'"[^"\\]*(?:\\.[^"\\]*)*"|,(?=[ \t\r\n]*[}\]])', re.DOTALL)


def blank_jsonc_comments(text: str) -> str:
    """Blanchit les commentaires `//` et `/* */`. Blanchis et non retirés :
    lignes et colonnes des erreurs restent celles du fichier."""
    def blank(m):
        token = m.group(0)
        return token if token.startswith('"') else re.sub(r'[^\r\n]', ' ', token)
    return _JSONC_TOKEN_RE.sub(blank, text)


def blank_jsonc_trailing_commas(text: str) -> str:
    """Blanchit la virgule qui précède `}` ou `]`, sur un texte déjà sans
    commentaires. Il faut un élément avant elle : `[,]` et `{,}` restent tels
    quels, donc refusés ; `[1,,]` aussi, il lui reste une virgule."""
    def blank(m):
        if m.group(0) != ',':
            return m.group(0)
        return ',' if text[:m.start()].rstrip().endswith(('[', '{')) else ' '
    return _TRAILING_COMMA_RE.sub(blank, text)


def config_path(root: Path):
    """Le fichier de config à lire dans `root`, ou None."""
    return next((root / n for n in CONFIG_FILES if (root / n).exists()), None)


def read_config_file(path: Path) -> dict:
    """Lit un `.jsonc` ou un `.json`. ValueError au message nommant le fichier :
    la JSONDecodeError brute pointe sur json/decoder.py sans jamais le citer."""
    jsonc = path.suffix.lower() == '.jsonc'
    try:
        # `-sig` : tolère le BOM que posent certains éditeurs Windows.
        text = path.read_text(encoding='utf-8-sig')
    except UnicodeDecodeError as e:
        raise ValueError(f'{path.name} : fichier non encodé en UTF-8 ({e}).') from e
    bare = blank_jsonc_comments(text)
    try:
        data = json.loads(blank_jsonc_trailing_commas(bare) if jsonc else text)
    except json.JSONDecodeError as e:
        hint = ('' if jsonc or bare == text else
                ' Les commentaires ne sont acceptés que dans un fichier .jsonc.')
        raise ValueError(
            f'{path.name} : {"JSONC" if jsonc else "JSON"} invalide ligne {e.lineno}, '
            f'colonne {e.colno} — {e.msg}. Rappel : JSON exige des guillemets '
            f'DOUBLES ("..."), jamais simples.{hint}') from e
    if not isinstance(data, dict):
        raise ValueError(f'{path.name} : un objet est attendu à la racine, '
                         f'reçu {type(data).__name__}.')
    return data


def load_config(use_config: bool = True) -> dict:
    if not use_config:
        print('[info] build sans config (--no-config) — le JS produit embarque '
              'un objet vide, valeurs par défaut au runtime.')
        return {}
    p = config_path(ROOT)
    if p is None:
        print(f'[warn] {CONFIG_FILES[0]} introuvable — copier {SAMPLE_FILE} et le '
              'renseigner. Le marqueur __MIAOU_CONFIG__ restera tel quel dans le '
              'JS produit (sources non buildées : valeurs par défaut au runtime).')
        return {}
    ignored = [n for n in CONFIG_FILES if n != p.name and (ROOT / n).exists()]
    for n in ignored:
        print(f'[warn] {n} ignoré : {p.name} est présent et l\'emporte (aucune fusion).')
    # Un fichier présent mais malformé reste une ERREUR : un fallback silencieux
    # sur {} produirait un build aux valeurs par défaut sans le dire.
    try:
        cfg = read_config_file(p)
    except ValueError as e:
        sys.exit(f'[erreur] {e}')
    check_mcp_server_keys(cfg, p.name)
    check_api_server_keys(cfg, p.name)
    warn_unknown_config_keys(cfg, p.name)
    return resolve_server_token_env(cfg, os.environ, p.name)


# Les deux formes de la clef des serveurs MCP pré-configurés. Le singulier est
# historique (objet unique, tableau toléré) ; le pluriel nomme ce qu'il porte
# quand on en livre plusieurs. Le runtime lit l'une OU l'autre
# (`BUILD_MCP_SERVERS`, storage.js) — jamais leur union.
MCP_SERVER_KEYS = ('mcp_server', 'mcp_servers')


def check_mcp_server_keys(cfg: dict, name: str = CONFIG_FILES[0]) -> None:
    """Refuse une config qui pose À LA FOIS `mcp_server` et `mcp_servers`.

    Une erreur et non un WARN : il n'existe pas de lecture juste des deux. Les
    fusionner ferait d'une clef oubliée en migrant (singulier laissé à côté du
    pluriel) un serveur livré en double ou au mauvais nom ; en préférer une
    ferait ignorer l'autre en silence — exactement le défaut que
    `warn_unknown_config_keys` existe pour rendre visible. La présence de la
    clef suffit, valeur nulle comprise : c'est l'ambiguïté qu'on refuse, pas
    un contenu.
    """
    if all(k in cfg for k in MCP_SERVER_KEYS):
        sys.exit(f'[erreur] {name} : « mcp_server » et « mcp_servers » sont '
                 'tous deux présents. Garder une seule clef — « mcp_servers » '
                 '(tableau) pour plusieurs serveurs.')


# Les serveurs API pré-configurés. Le tableau `api_servers` remplace la paire
# plate historique `api_url`/`api_model`, qui reste lue (un seul serveur, nommé
# « Par défaut ») ; le runtime lit l'une OU l'autre forme (`BUILD_API_SERVERS`,
# storage.js).
API_SERVER_KEY = 'api_servers'
LEGACY_API_KEYS = ('api_url', 'api_model')

# Toutes les clefs dont les entrées peuvent nommer un jeton par
# `authorization_token_env`.
TOKEN_SERVER_KEYS = MCP_SERVER_KEYS + (API_SERVER_KEY,)


def check_api_server_keys(cfg: dict, name: str = CONFIG_FILES[0]) -> None:
    """Refuse une config qui pose `api_servers` à côté de `api_url`/`api_model`.

    Même raisonnement que `check_mcp_server_keys` : la paire plate oubliée en
    migrant vers le tableau livrerait un serveur de plus, ou serait ignorée en
    silence. La présence de la clef suffit, valeur nulle comprise.
    """
    if API_SERVER_KEY in cfg:
        legacy = [k for k in LEGACY_API_KEYS if k in cfg]
        if legacy:
            sys.exit(f'[erreur] {name} : « {API_SERVER_KEY} » et '
                     f'« {"», «".join(legacy)} » sont tous présents. Garder '
                     f'« {API_SERVER_KEY} » seul, en y reportant l\'URL et le '
                     f'modèle.')


def resolve_server_token_env(cfg: dict, environ, name: str = CONFIG_FILES[0]) -> dict:
    """Résout `authorization_token_env` des serveurs pré-configurés (MCP et API).

    Le jeton n'est jamais écrit dans `config.jsonc` : l'entrée nomme une
    variable d'environnement, lue ici, et c'est sa valeur qui part dans le
    bundle sous `authorization_token` (le champ de la carte). Motif : le
    `config.jsonc` d'un poste de dev peut être recopié ou commité sans y penser,
    et le `dist/miaou.html` qu'il produit est versionné puis publié — seul le
    build qui définit la variable (celui du déploiement) embarque le secret.

    ÉCHOUE plutôt que d'ignorer, dans trois cas :
    - la variable nommée est absente ou vide : un build sans jeton livrerait une
      carte qui échoue en 401 chez chaque utilisateur, loin de sa cause ;
    - le nom n'est pas une chaîne non vide : faute de config, même silence ;
    - un `authorization_token` littéral est posé : c'est précisément le chemin
      que cette indirection ferme, il ne doit pas rester ouvert à côté.

    Rend une copie ; `cfg` n'est pas muté. Les clefs `_env` sont retirées de la
    sortie (le nom de la variable n'a rien à faire au runtime).

    Pour un serveur API, `authorization_token` est ensuite repris dans le champ
    `key` de la carte au seed (storage.js) : un seul nom de clef côté config pour
    les deux familles de serveurs.
    """
    out = dict(cfg)
    for key in TOKEN_SERVER_KEYS:
        raw = cfg.get(key)
        if raw is None:
            continue
        is_list = isinstance(raw, list)
        entries = raw if is_list else [raw]
        resolved = []
        for entry in entries:
            if not isinstance(entry, dict):
                resolved.append(entry)
                continue
            label = f'{key}[{entry.get("name", "?")}]'
            if 'authorization_token' in entry:
                sys.exit(f'[erreur] {name} : {label} pose un '
                         f'« authorization_token » en clair. Nommer plutôt une '
                         f'variable d\'environnement dans « authorization_token_env ».')
            if 'authorization_token_env' not in entry:
                resolved.append(entry)
                continue
            var = entry['authorization_token_env']
            if not isinstance(var, str) or not var.strip():
                sys.exit(f'[erreur] {name} : {label}.authorization_token_env '
                         f'doit être un nom de variable d\'environnement non vide.')
            value = environ.get(var.strip(), '')
            if not value:
                sys.exit(f'[erreur] {label} : la variable d\'environnement '
                         f'« {var.strip()} » (authorization_token_env) est absente '
                         f'ou vide.')
            e = {k: v for k, v in entry.items() if k != 'authorization_token_env'}
            e['authorization_token'] = value
            resolved.append(e)
        out[key] = resolved if is_list else resolved[0]
    return out


def warn_unknown_config_keys(cfg: dict, name: str = CONFIG_FILES[0]) -> list:
    """Signale les clefs de config.jsonc que le code ne lit jamais.

    Une clef mal orthographiée est du JSON parfaitement valide : le build
    réussit, le marqueur est injecté, et le réglage est simplement ignoré au
    runtime. Rien ne le dit — on rebuild, on recharge, et on cherche le défaut
    dans le code applicatif. Payé le 2026-09-15 sur `prompt-order` écrit avec un
    tiret au lieu de `prompt_order` : deux symptômes distincts observés en
    déploiement (serveur existant ET carte neuve au mauvais défaut) pour une
    seule faute de frappe.

    La référence est `config.sample.jsonc`, lu à CHAQUE build et jamais recopié
    ici : une liste de clefs figée dans ce fichier dériverait au premier ajout,
    et ce serait alors le build qui mentirait. Le sample est versionné et fait
    déjà autorité (le README documente ses clefs une à une).

    `build_ts` est accepté en plus : `assemble_js` l'écrase, il n'a pas à
    figurer dans le sample (cf. docs/build.md).

    Un WARN, jamais une erreur : une clef inconnue peut être un réglage en cours
    d'ajout, ou une clef volontairement laissée là par l'utilisateur. Le but est
    qu'elle ne passe pas en SILENCE, pas d'interdire.
    """
    sample = ROOT / SAMPLE_FILE
    if not sample.exists():
        return []           # pas de référence disponible : ne rien affirmer
    try:
        sample_cfg = read_config_file(sample)
    except ValueError:
        print(f'  [warn] {SAMPLE_FILE} illisible — clefs de {name} '
              'non vérifiées.')
        return []
    known = set(sample_cfg)
    known.add('build_ts')
    known.update(MCP_SERVER_KEYS)    # le sample n'en montre qu'une des deux
    known.update(LEGACY_API_KEYS)    # forme plate historique, remplacée dans le sample
    unknown = sorted(k for k in cfg if k not in known)
    for k in unknown:
        near = difflib.get_close_matches(k, known, n=1, cutoff=0.7)
        hint = f' — vouliez-vous « {near[0]} » ?' if near else ''
        print(f'  [warn] {name} : clef inconnue « {k} », ignorée au '
              f'runtime{hint}')

    # Les clefs IMBRIQUÉES des serveurs pré-configurés (`mcp_server`/
    # `mcp_servers`, `api_servers`) échappent à la boucle ci-dessus, qui ne
    # parcourt que le premier niveau. Le cas n'est pas théorique : `timeout`
    # y a été renommé `timeout_s` (alignement sur la convention d'unité), et une
    # config restée à l'ancien nom serait silencieusement ignorée — précisément
    # le silence que cette fonction existe pour supprimer.
    #
    # Référence lue dans le sample, comme au premier niveau : la forme y est
    # l'exemple canonique. Les clefs facultatives absentes du sample sont
    # ajoutées ici parce que le sample montre le cas courant et n'a pas à
    # énumérer tout le contrat.
    def sample_entry(key):
        raw = sample_cfg.get(key)
        if isinstance(raw, list):
            raw = raw[0] if raw else None
        return raw if isinstance(raw, dict) else None

    mcp_known = set((sample_entry('mcp_server') or {}).keys())
    mcp_known |= {'enabled', 'toolAllowlist', 'toolDenylist', 'authorization_token_env'}
    api_known = set((sample_entry(API_SERVER_KEY) or {}).keys())
    api_known |= {'name', 'url', 'model', 'authorization_token_env'}
    nested = [(k, mcp_known) for k in MCP_SERVER_KEYS] + [(API_SERVER_KEY, api_known)]
    for key, sub_known in nested:
        raw = cfg.get(key)
        entries = raw if isinstance(raw, list) else ([raw] if isinstance(raw, dict) else [])
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            for k in sorted(k for k in entry if k not in sub_known):
                near = difflib.get_close_matches(k, sub_known, n=1, cutoff=0.7)
                hint = f' — vouliez-vous « {near[0]} » ?' if near else ''
                print(f'  [warn] {name} : clef inconnue « {key}.{k} », '
                      f'ignorée au runtime{hint}')
                unknown.append(f'{key}.{k}')

    return unknown


# ── Logo : une source SVG, trois sorties ────────────────────────────────────
# `src/svg/cat.svg` est LA forme du chat (versionnée, diffable, sourcils
# compris). Le build en dérive deux choses, et c'est la seule raison pour
# laquelle le doublon historique SVG inline / base64 disparaît sans rien
# casser :
#   — `__MIAOU_LOGO_SVG__`, injecté TROIS fois dans index.html (boot, sidebar,
#     topbar). Inline, donc le CSS de la page atteint `.eye` / `.brow` ; un
#     `<use>`/`<symbol>` ne conviendrait PAS, le clone vivant dans un shadow
#     DOM que les sélecteurs de la page ne traversent pas (l'animation de clin
#     du boot, calée à la main pour synchroniser Chrome et Safari, mourrait).
#   — `__MIAOU_LOGO_DATA__`, le data-URI base64 qui reste nécessaire là où un
#     nœud SVG n'est pas une option : `<link rel="icon">`, le glyphe du fil et
#     l'export standalone. Celui-là porte son animation DANS le fichier (un
#     data-URI est opaque au CSS de la page).
LOGO_PLACEHOLDER      = '__MIAOU_LOGO_SVG__'
LOGO_DATA_PLACEHOLDER = '__MIAOU_LOGO_DATA__'
LOGO_INSTANCES        = 3

# Animation embarquée du data-URI : reproduit le clignement historique (cycle
# 6s) puisque le CSS de la page n'entre pas dans un `<img src="data:">`. Ce
# même isolement fait que le data-URI est TOUJOURS le chat normal — sourcils
# et moue neutralisés ici : favicon, glyphe du fil et export ne prennent pas
# l'air soucieux, et l'export n'a de toute façon pas à figer un état de
# service transitoire.
LOGO_DATA_STYLE = (
    '<style>.eye{transform-box:fill-box;transform-origin:center;'
    'animation:miaou-blink 6s ease-in-out infinite}'
    '@keyframes miaou-blink{0%,86%,100%{transform:scaleY(1)}'
    '88%,89%{transform:scaleY(.08)}91%{transform:scaleY(1)}'
    '93%,94%{transform:scaleY(.08)}96%{transform:scaleY(1)}}'
    '@media(prefers-reduced-motion:reduce){.eye{animation:none}}'
    '.brow,.mouth-worried{opacity:0}</style>'
)


def read_logo_svg() -> str:
    """Charge src/svg/cat.svg, commentaires retirés et espaces resserrés."""
    path = SRC / 'svg' / 'cat.svg'
    if not path.exists():
        raise FileNotFoundError(f'Logo source introuvable : {path}')
    svg = re.sub(r'<!--.*?-->', '', read(path), flags=re.S)
    svg = re.sub(r'>\s+<', '><', svg.strip())
    return re.sub(r'\s*\n\s*', ' ', svg)


def logo_instance(svg: str, suffix: str) -> str:
    """Une instance inline du logo, ses ids internes suffixés.

    Sans ce suffixe les trois copies déclarent le MÊME `id="gB"` et chaque
    `url(#gB)` résout sur la première du document : déplacer ou masquer le boot
    viderait le dégradé de la sidebar et de la topbar. Le suffixe est appliqué
    à la déclaration ET à ses références, jamais à l'une seule.
    """
    ids = re.findall(r'\sid="([^"]+)"', svg)
    for raw in ids:
        svg = svg.replace(f'id="{raw}"', f'id="{raw}-{suffix}"')
        svg = svg.replace(f'url(#{raw})', f'url(#{raw}-{suffix})')
    return svg


def logo_data_uri(svg: str) -> str:
    """Le même logo en data-URI base64, animation embarquée."""
    inline = logo_instance(svg, 'data')
    marker = '<defs>'
    assert marker in inline, 'le logo source doit porter un <defs>'
    end = inline.index('</defs>') + len('</defs>')
    withstyle = inline[:end] + LOGO_DATA_STYLE + inline[end:]
    b64 = base64.b64encode(withstyle.encode('utf-8')).decode('ascii')
    return 'data:image/svg+xml;base64,' + b64


def inject_logo_html(template: str, svg: str) -> str:
    """Substitue les instances inline, et ÉCHOUE si le compte a bougé.

    Le compte n'est pas une précaution de style : une surface ajoutée sans son
    instance, ou retirée en laissant le marqueur, passe autrement inaperçue —
    le build sort vert et c'est l'écran qui manque un logo.
    """
    found = template.count(LOGO_PLACEHOLDER)
    if found != LOGO_INSTANCES:
        raise ValueError(
            f'{LOGO_PLACEHOLDER} attendu {LOGO_INSTANCES} fois dans le template, '
            f'trouvé {found} — ajouter/retirer une surface de logo se décide, '
            f'et se répercute sur LOGO_INSTANCES.')
    for i in range(LOGO_INSTANCES):
        template = template.replace(LOGO_PLACEHOLDER, logo_instance(svg, str(i + 1)), 1)
    return template


# ── PWA : les fichiers voisins de miaou.html dans dist/ ─────────────────────
# Servi par le proxy MCP (clé `miaou_dist`, sous `/app/`), MIAOU devient
# installable. Le contrat côté proxy ne fige qu'un nom : `manifest.webmanifest`
# à la racine de dist/. Les icônes sont libres, mais le proxy avertit si l'une
# de celles que cite `icons[].src` manque — d'où la vérification ci-dessous,
# qui fait échouer le build plutôt que le démarrage du proxy.
#
# Les PNG ne sont PAS rasterisés ici : build.py reste sans dépendance. Ils sont
# produits une fois par `scripts/make-icons.py` (uv, resvg-py) et versionnés
# dans src/pwa/. La garde d'empreinte rattrape l'oubli : si le logo change sans
# que les icônes soient régénérées, le build échoue en nommant le script.
PWA_SRC = SRC / 'pwa'
PWA_MANIFEST = 'manifest.webmanifest'
PWA_SW = 'sw.js'   # servi à la racine de la portée (/app/), cf. docs/pwa.md
PWA_ICON_FINGERPRINT = 'icons.sha256'
# Icône d'écran d'accueil iOS : Safari ne prend pas celles du manifeste et
# fabrique sinon une tuile à l'initiale du titre. Citée par un <link> statique
# de index.html, pas par le manifeste : copiée à part, même garde d'existence.
PWA_APPLE_TOUCH_ICON = 'apple-touch-icon.png'
VERSION_FILE = 'version.json'
BUILD_ID_PLACEHOLDER = '__MIAOU_BUILD_ID__'

# Classes retirées du logo avant rasterisation : ce sont celles que
# LOGO_DATA_STYLE neutralise dans le data-URI (sourcils et moue soucieuse). Une
# icône est le chat NORMAL, comme le favicon. Retirées comme éléments plutôt que
# masquées par une feuille : le rendu ne dépend alors d'aucun support CSS du
# rasteriseur.
ICON_HIDDEN_CLASSES = ('brow', 'mouth-worried')


def icon_svg(svg: str) -> str:
    """Le logo tel que rasterisé pour les icônes : chat normal, ids intacts."""
    def hidden(m):
        classes = m.group(1).split()
        return '' if any(c in classes for c in ICON_HIDDEN_CLASSES) else m.group(0)
    return re.sub(r'<[a-z]+\b[^>]*\sclass="([^"]*)"[^>]*/>', hidden, svg)


def icon_fingerprint(svg: str) -> str:
    """Empreinte du SVG d'icône (pas du fichier brut) : une retouche de la
    neutralisation compte autant qu'une retouche du dessin."""
    import hashlib
    return hashlib.sha256(icon_svg(svg).encode('utf-8')).hexdigest()


def check_icon_fingerprint(svg: str, recorded: str) -> None:
    if recorded.strip() != icon_fingerprint(svg):
        raise SystemExit(
            '[build] src/svg/cat.svg a changé depuis la génération des icônes PWA '
            f'(src/pwa/{PWA_ICON_FINGERPRINT}). Les régénérer : '
            'uv run --with resvg-py python scripts/make-icons.py')


def manifest_icon_files(manifest: dict) -> list:
    """Les fichiers cités par `icons[].src`, relatifs au manifeste."""
    out = []
    for icon in manifest.get('icons') or []:
        src = icon.get('src') if isinstance(icon, dict) else None
        if not isinstance(src, str) or not src or '/' in src or src.startswith('.'):
            raise SystemExit(
                f'[build] {PWA_MANIFEST} : icons[].src {src!r} invalide '
                '(nom de fichier nu attendu, voisin du manifeste).')
        out.append(src)
    return out


def build_pwa_files(svg: str) -> dict:
    """{nom dans dist/: octets} pour le manifeste et ses icônes, gardes passées."""
    manifest_path = PWA_SRC / PWA_MANIFEST
    if not manifest_path.exists():
        raise FileNotFoundError(f'Manifeste introuvable : {manifest_path}')
    raw = manifest_path.read_bytes()
    try:
        manifest = json.loads(raw.decode('utf-8'))
    except ValueError as e:
        raise SystemExit(f'[build] {PWA_MANIFEST} : JSON invalide ({e}).')
    fp_path = PWA_SRC / PWA_ICON_FINGERPRINT
    if not fp_path.exists():
        raise SystemExit(f'[build] src/pwa/{PWA_ICON_FINGERPRINT} absent : '
                         'uv run --with resvg-py python scripts/make-icons.py')
    check_icon_fingerprint(svg, fp_path.read_text(encoding='utf-8'))
    files = {PWA_MANIFEST: raw}
    for name in manifest_icon_files(manifest):
        p = PWA_SRC / name
        if not p.exists():
            raise SystemExit(f'[build] icône citée par {PWA_MANIFEST} introuvable : {p}')
        files[name] = p.read_bytes()
    apple = PWA_SRC / PWA_APPLE_TOUCH_ICON
    if not apple.exists():
        raise SystemExit(f'[build] icône iOS introuvable : {apple} — '
                         'uv run --with resvg-py python scripts/make-icons.py')
    files[PWA_APPLE_TOUCH_ICON] = apple.read_bytes()
    sw_path = PWA_SRC / PWA_SW
    if not sw_path.exists():
        raise FileNotFoundError(f'Service worker introuvable : {sw_path}')
    files[PWA_SW] = collapse_blank_code_lines(strip_js_comments(read(sw_path))).strip().encode('utf-8') + b'\n'
    return files


def compute_build_id(neutral_output: str) -> str:
    """Empreinte du CONTENU servi, horodatage neutralisé.

    `neutral_output` est miaou.html assemblé avec un horodatage fixe et le
    marqueur `__MIAOU_BUILD_ID__` encore en place : un rebuild sans changement
    de source (ou de config) rend donc le même identifiant, alors que le fichier
    réel, lui, change à chaque build (date en tête du JS, `build_ts`). Une date
    de fichier aurait signalé une « nouvelle version » à chaque rebuild.
    """
    import hashlib
    return hashlib.sha256(neutral_output.encode('utf-8')).hexdigest()[:16]


def assemble_css() -> str:
    parts = []
    for name in CSS_ORDER:
        path = SRC / 'css' / name
        if not path.exists():
            print(f'  [warn] fichier manquant : {path}')
            continue
        parts.append(read(path))
    return collapse_blank_code_lines(strip_css_comments('\n'.join(parts)))


def assemble_js(cfg_data: dict, help_data: dict, help_labels: dict,
                system_skills_data: dict, logo_data: str, now=None) -> str:
    """`now=None` : horodatage neutre (date vide, `build_ts` à 0), pour
    l'assemblage qui sert au calcul de l'empreinte (compute_build_id)."""
    cfg_data = dict(cfg_data)   # build_ts posé sur une copie : deux assemblages
    if now is None:
        build_date = '-'
        cfg_data['build_ts'] = 0
    else:
        build_date = now.strftime('%Y-%m-%d %H:%M UTC')
        cfg_data['build_ts'] = int(now.timestamp())
    parts = [f'/* miaou — built: {build_date} */\n']
    for name in JS_ORDER:
        path = SRC / 'js' / name
        if not path.exists():
            print(f'  [warn] fichier manquant : {path}')
            continue
        parts.append(f'\n/* ── {name} ── */\n')
        raw_js = read(path)
        # AVANT tout strip : un backtick dans EXPORT_CSS/EXPORT_SCRIPT casse le
        # chargement du bundle sans casser le build (cf. la fonction).
        check_export_literal_integrity(raw_js, name)
        src_js = strip_export_css_comments(raw_js)
        src_js = strip_export_script_comments(src_js)
        parts.append(strip_js_comments(src_js))
    js = collapse_blank_code_lines('\n'.join(parts))

    # Injection de config : un seul marqueur, l'objet entier sérialisé en JSON
    # (JSON ⊂ littéral objet JS). json.dumps gère quoting/nombres/booléens. On
    # échappe '</' pour ne pas casser le </script> du HTML porteur.
    cfg_literal = json.dumps(cfg_data, ensure_ascii=False).replace('</', '<\\/')
    js = js.replace('__MIAOU_CONFIG__', cfg_literal)

    # Injection du contenu d'aide : même mécanisme que __MIAOU_CONFIG__ — objet
    # {slug: markdown} sérialisé en JSON, marqueur unique en position de valeur,
    # échappement '</' pour le </script> porteur.
    help_literal = json.dumps(help_data, ensure_ascii=False).replace('</', '<\\/')
    js = js.replace('__MIAOU_HELP__', help_literal)

    # Libellés lisibles des sections ({slug: libellé}), marqueur distinct pour
    # ne pas changer la forme de HELP_CONTENT (consommée par about, l'enum de
    # topic et about_search). Ils composent au runtime la phrase d'orientation
    # d'`apercu` : ajouter une section suffit à l'y annoncer, là où une liste
    # rédigée en prose serait devenue fausse en silence.
    labels_literal = json.dumps(help_labels, ensure_ascii=False).replace('</', '<\\/')
    js = js.replace('__MIAOU_HELP_LABELS__', labels_literal)

    # Injection des skills système : même mécanisme, dict {slug: {name,
    # description, autotrigger, content}} sérialisé en JSON (skills.js les
    # upsert en IDB à l'init, cf. docs/skills.md).
    system_skills_literal = json.dumps(system_skills_data, ensure_ascii=False).replace('</', '<\\/')
    js = js.replace('__MIAOU_SYSTEM_SKILLS__', system_skills_literal)

    # Data-URI du logo, dérivé de la MÊME source que les instances inline du
    # template. Marqueur en position de valeur, avec sa garde try/catch côté
    # source pour que les tests QuickJS (sources non buildées) ne cassent pas.
    js = js.replace(LOGO_DATA_PLACEHOLDER, json.dumps(logo_data))
    return js


def build(use_config: bool = True):
    DIST.mkdir(exist_ok=True)

    template_path = SRC / 'html' / 'index.html'
    if not template_path.exists():
        raise FileNotFoundError(f'Template introuvable : {template_path}')

    template = collapse_blank_code_lines(strip_html_comments(read(template_path)))

    if CSS_PLACEHOLDER not in template:
        raise ValueError(f'Placeholder CSS absent du template : {CSS_PLACEHOLDER!r}')
    if JS_PLACEHOLDER not in template:
        raise ValueError(f'Placeholder JS absent du template : {JS_PLACEHOLDER!r}')

    cfg_data = load_config(use_config)
    help_data, help_labels = load_help()
    system_skills_data = load_system_skills()
    logo_svg = read_logo_svg()
    pwa_files = build_pwa_files(logo_svg)   # gardes AVANT toute écriture
    template = inject_logo_html(template, logo_svg)
    css = assemble_css()
    js_args = (cfg_data, help_data, help_labels, system_skills_data,
               logo_data_uri(logo_svg))
    neutral_js = assemble_js(*js_args, now=None)
    js = assemble_js(*js_args, now=datetime.now(timezone.utc))

    # Marqueur à occurrence unique, VÉRIFIÉE : absent, la détection de version
    # resterait muette sans que rien ne le signale.
    found = js.count(BUILD_ID_PLACEHOLDER)
    if found != 1:
        raise SystemExit(f'[build] {BUILD_ID_PLACEHOLDER} attendu 1 fois dans le JS, trouvé {found}.')
    build_id = compute_build_id(
        template.replace(CSS_PLACEHOLDER, css).replace(JS_PLACEHOLDER, neutral_js))
    js = js.replace(BUILD_ID_PLACEHOLDER, json.dumps(build_id))

    output = template.replace(CSS_PLACEHOLDER, css).replace(JS_PLACEHOLDER, js)

    out_path = DIST / 'miaou.html'
    out_path.write_text(output, encoding='utf-8')
    for name, data in pwa_files.items():
        (DIST / name).write_bytes(data)
    (DIST / VERSION_FILE).write_text(json.dumps({'build': build_id}) + '\n', encoding='utf-8')
    print(f'Build OK → {out_path} (build {build_id})')



if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Assemble dist/miaou.html depuis src/')
    parser.add_argument('--no-config', action='store_true',
                        help='ignorer la config locale : build neutre, valeurs par défaut au runtime')
    args = parser.parse_args()
    build(use_config=not args.no_config)
