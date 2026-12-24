---
name: run-miaou
description: Build, run, and drive MIAOU (the single-file web chat client). Use when asked to build MIAOU, run its tests, start the app, take a screenshot of its UI, or interact with the running app (drawers, composer, settings). Load it BEFORE writing or editing any Playwright script (verify-*.mjs, shot-*, measure-*), including one copied from a sibling script — the rules that make a verify able to fail are at the bottom of this file.
---

MIAOU is a static single-file web app (`dist/miaou.html`, built from
`src/` by `build.py`) — there is no dev server and no backend to launch.
"Running" it means opening the built HTML file directly in a headless
browser via `file://` and driving it with the Playwright script in this
skill directory: `.claude/skills/run-miaou/driver.mjs`.

All paths below are relative to the repo root.

## Ask before running — and ask again before capturing

**Never launch anything from this skill on your own initiative.** Scripts,
screenshots, box-model measurements, ad-hoc checks: all of it costs generated
tokens — the script, its output, the captures read back. Julien has a browser
and eyes; a visual check costs him nothing and costs the session a lot.

**The decision point is before writing the script, not before running it.**
Producing eighty lines of `.mjs` and then asking "shall I run it?" has already
spent what the rule exists to save. Ask when the idea appears: "a Playwright
script would help here to measure X — shall I write it?" Say *Playwright
script*; "the verification script" means nothing to him.

- *Visual check* ("does it look right?", "is the toggle greyed out?") → do not
  offer a script at all. Build, run the tests, then say what to look at and
  where.
- *Fine measurement or awkward case* (pixel-level CSS, a JS behaviour in an
  extreme case, a value nobody can guess) → offer it; he will likely accept,
  but wants to say so first.

**An authorisation is never transitive.** It does not carry to the next script,
and — the variant paid on 2026-09-05 — it does not carry to *screenshots slipped
inside an authorised one*. Measuring computed opacity to assert a disabled
control is greyed out is a legitimate measurement; adding `page.screenshot` next
to that assertion is a separate decision, and one he had already answered by
looking at his own screen. The tell: the capture proves nothing the assertions
do not already prove, and exists only so *I* can look. If a capture is genuinely
the artefact being asked for, it was in the request; otherwise leave it out.

Once authorised, batch everything into **one checklist script** (PASS/FAIL
assertions plus targeted captures) rather than multiplying exploratory runs.

## Prerequisites

Node + npm (used only to install the Playwright driver, not the app
itself, which has zero JS runtime dependencies). Python via `uv` for the
build and test suite (see project `CLAUDE.md`).

## Setup

One-time install of the driver's dependency (Playwright + a bundled
Chromium, ~150MB), scoped inside the skill directory so it never touches
the app's own dependency-free build:

```bash
cd .claude/skills/run-miaou
npm install
npx playwright install chromium
cd -
```

## Build

```bash
python3 build.py            # src/ → dist/miaou.html, with local config.jsonc (or config.json) if present
python3 build.py --no-config   # neutral build, no embedded URL/key — used for the public github-main branch
```

## Run (agent path)

```bash
cd .claude/skills/run-miaou
node driver.mjs ./screenshot.png
cd -
```

This opens `dist/miaou.html` via `file://`, waits for the composer to be
ready, opens the Settings modal (`#settings.show`) on its « Outils » page,
waits out the fade, scrolls to a toggle, screenshots, and reports any browser console errors (non-zero
exit if any). It is a smoke test for the most fragile surface in this
app: the Settings modal's hand-written HTML (`check-row`/`label-col`
divs nest by hand — a single unclosed tag has previously broken the
entire page's flex layout silently, with no console error).

Pass `--headed` to watch it run instead of headless:

```bash
node driver.mjs ./screenshot.png --headed
```

There's no REPL — for a one-off different interaction, copy `driver.mjs`
and edit the Playwright calls between `page.goto` and `page.screenshot`
(open a different drawer, click a different button, fill the composer,
etc.) using the selectors in `src/html/index.html`.

## Run (human path)

Just open the file in a real browser:

```bash
open dist/miaou.html   # macOS
```

Nothing to stop — it's a static file, not a server.

## Test

```bash
uv run --with quickjs python tests/runner.py
```

Expected: `OK — 291 passé(s), 0 échoué(s)` (count grows over time — 0
échoué(s) is what matters). This only covers pure functions (see
`docs/tests.md`); UI/drawer rendering is what `driver.mjs` is for.

---

## Gotchas

- **Every `.mjs` that imports `playwright` MUST live in this directory
  (`.claude/skills/run-miaou/`).** Playwright + Chromium are installed in
  the `node_modules` *scoped to this folder* (see Setup) — nowhere else.
  A script run from the scratchpad or `/tmp` fails instantly at
  `import ... from 'playwright'` with `ERR_MODULE_NOT_FOUND`. This holds
  for **any** such script with no exception: the main verify/shot scripts,
  *and* a throwaway diagnostic probe written "just to isolate a bug". The
  words "temporary / disposable / just to check" are not an exemption —
  put it here, prefix a throwaway one with `_` (e.g. `_probe-foo.mjs`) to
  mark it, and `rm` it when done. The scratchpad is only for files that do
  **not** import from this `node_modules` (data, HTML, notes). This has
  been the single most-repeated mistake driving this skill.

  **Sub-directories allowed: `untracked/` (ignored) and `archives/`
  (versioned, obsolete verifies kept runnable — see the MCP proxy gotcha
  below).** `untracked/` holds the
  artefact scripts — the `shot-*` captures and the `measure-*` one-off
  arbitrations — as opposed to the non-regressions that live at this level, are
  versioned, and are cited from their domain doc. The sorting question is not
  the prefix but: *would this script go red if someone broke something?* If yes
  it belongs up here; if it only produces something to look at, it goes in
  `untracked/`. Two scripts show the prefix is not the criterion:
  `verify-move-bar-width.mjs` is down there (it measures a box model for a
  one-off diagnosis), and `shot-agent-busy-glyphs.mjs` too despite carrying
  assertions, because it only frames what `verify-agent-busy-rewrite.mjs`
  already measures. `import ... from 'playwright'` still resolves from there
  (Node walks up to this folder's `node_modules`), but **two paths shift by one
  level**: the repo root is `../../../..` and a local import is
  `../seed-fixtures.js`.
- **`npx playwright install chromium` prints nothing on success.** Don't
  mistake silence for failure — verify with
  `node -e "console.log(require('playwright').chromium.executablePath())"`
  or just run the driver.
- **The dock opens by animating its width (200ms), the Settings modal by
  fading in.** Screenshotting or measuring right after `openDock(…)` catches it
  mid-transition: wait for `dock.offsetWidth === _dockW` (docs/dock.md), and for
  `#settings` to have a computed `opacity` of 1.
- **A transition breaks assertions too, not only screenshots** — and there the
  fixed delay is a race rather than a blur. `animateGroupPanelSwap` only sets
  `hidden` on the outgoing ack panel when its transition ends (~220ms), so a
  `waitForTimeout(300)` followed by `check(list.hidden === false && slot.hidden
  === true)` passes or fails depending on the machine. Caught here with the slot
  at `opacity: 0.000121` — **neither visible nor `hidden`**, a state no
  assertion was written for, and one that instrumentation printed while a
  separate debug read of the same element (evaluated a few lines later in the
  same `page.evaluate`) already showed the settled values. Wait for the terminal
  state itself: `page.waitForFunction(() => document.querySelector('.ack-slot')
  .hidden === true)`. Then re-run the script two or three times — a race fixed
  by luck and a race fixed properly look identical on a single green run.
- **Launch through `stub-backend.js`, never `chromium.launch()` directly.**
  `launchIsolated(launchOpts, backendOpts)` returns a browser whose every
  context gets, before any page script: a fixture API server
  (`http://stub.local/v1`), no MCP server (build seed neutralised), the native
  Ollama probe answered 404, and — unless the script stubs them itself — model
  list and chat served. Without it, a verify runs against the machine's own
  backend and proxy, as embedded from `config.jsonc` (see the fifth cause under
  "Replaying the whole suite"). Pass `{ serve: false }` when the script stubs
  chat/models itself (`window.fetch` or `page.route`), `{ native: false }` too
  when it stubs `/api/*`, and `{ memory: false }` when its subject is the automatic
  memory, whose persistent notice is otherwise marked as seen (it sat over buttons
  and stopped real clicks); the header of the module explains why those are the
  only two combinations that compose regardless of init-script order.
  To PROVE the isolation rather than assume it, replay with
  `VERIFY_NET_AUDIT=/tmp/netaudit.txt`: every request to a host that is
  neither `stub.local` nor a library CDN is logged with its script. The
  2026-09-25 audit caught two scripts that purged `miaou-api-servers` without
  reloading — the app re-migrated from the build config and probed the real
  backend, while every check stayed green.
- **A new surface that stays on screen goes into `stub-backend.js` BEFORE the first
  replay.** A persistent toast, a banner or a modal shown at boot reaches every
  script, not only its own: it covers buttons (`subtree intercepts pointer
  events`, then a timeout) and adds itself to whatever is counted. Paid on
  2026-12-23 with the automatic memory notice: five scripts red with no defect in
  the app, and nearly the whole set replayed twice, since changing the shared rig
  invalidates the greens obtained before it. Seed its « already seen » state in
  `installStubBackend`, with an option for the script whose subject it is
  (`{ memory: false }`). First check by measurement that it covers nothing a
  user needs.
- **`config.jsonc` (if present) gets embedded in `dist/miaou.html`,**
  including local backend URL/model — visible in a screenshot's
  "URL DE L'API" field. Harmless for local dev screenshots, but never
  ship a build for `github-main`/public consumption without
  `build.py --no-config` first (see project `CLAUDE.md` →
  "Synchronisation main → github-main").
- **Some verifies talk to a REAL MCP proxy.** These spawn their own from the
  sibling miaou-mcp-servers checkout, on a throwaway config and a dedicated
  port: `verify-volatile-secrets.mjs` (18765), `verify-mcp-elicit.mjs`
  (18822), `verify-mcp-local-mode.mjs` (18823), `verify-mcp-skills.mjs`
  (18824, `bench` only), `verify-mcp-local-card.mjs` (18825),
  `verify-mcp-local-restore.mjs` (18826), `verify-mcp-local-shell.mjs`
  (18827, `local` with its `shell` family), `verify-mcp-local-windows.mjs`
  (18828, same, with the Windows `sandbox` rewritten in route) — `ls verify-mcp-*.mjs` for the
  current set, this list is not its source. All but skills
  serve MIAOU under the proxy's `/app/` (needed by anything it guards by
  origin). They test the working tree of miaou-mcp-servers, committed or not.
  `verify-mcp-skills.mjs` reused the proxy on 8765 until 2026-12-12 and went
  red whenever Julien's config served more skills; `MCP_PROXY_URL` still
  points it at a running proxy, deliberately. A spawned proxy without
  `miaou_dist` answers 404 to the `/app/version.json` probe a `file://` page
  makes (pwa.js, `probeServedApp`), which the browser logs as a console error:
  set `miaou_dist` in the throwaway config.
  Two older ones, `archives/verify-docs-extract.mjs` (reuses the proxy on 8765)
  and `archives/verify-res-docs-wiring.mjs` (spawns its own on 8799), exercise
  the server path of `mcp_docs`, disabled by default since lot V-5 — they exit
  with code 3 and say so unless run deliberately with `--obsolete-ok` (their
  header says how). They are kept as runnable archives, outside the replayed
  set (`ls verify-*.mjs` at this level does not see them). Like `untracked/`, the
  sub-directory shifts paths by one level (`../../../..` to the repo root).
  If you do run them and they fail with "Le proxy MCP ne répond pas", check
  which port the proxy is actually on (`lsof -nP -iTCP -sTCP:LISTEN | grep -i
  python`) before suspecting the app.
- **A verify that spawns its own proxy must be able to die cleanly, and so
  must every call in it that the server could answer with a question.** The
  proxy is spawned `detached` (its own process group) and stopped by a
  `process.on('exit')` handler. That handler does not run on a signal: a
  script killed by a timeout leaves the proxy listening on its port, its temp
  roots behind, and the next run fails to bind. Two rules, both in
  `verify-mcp-local-mode.mjs`: (1) route `SIGINT`/`SIGTERM` through
  `process.exit` so the `exit` handler runs; (2) a regression bench that
  replays the verify must `terminate()` it on timeout (SIGTERM), never
  `subprocess.run(timeout=…)`, which SIGKILLs. And any `callRemoteTool` driven
  from `page.evaluate` that a broken mode could turn into an elicitation must
  be raced against a timer (then `cancelMcpQuestions`): otherwise the
  question waits for a human forever, and the script hangs instead of
  reporting a red. Paid on 2026-12-12: an injected regression cascaded into
  the agent scenario, the bench hit its 400 s timeout, killed node, and left
  an orphan proxy on 18823 to find and stop by hand. The tell: a replay that
  runs far longer than the green run, then `lsof -iTCP:<port>` still
  answering.
- **A visible tooltip swallows Escape, and `page.click` leaves the pointer on
  what it clicked.** `onTipKeyDown` (tooltips.js) listens in CAPTURE on
  `document`: Escape over a visible bubble hides the bubble and stops there, by
  design (in front of a drawer, the first Escape only closes the bubble). A
  verify that clicks a button (`#send-btn`…) and later presses Escape to close
  something races that button's hover delay: when the bubble shows first, the
  Escape is consumed and the check accuses the dialog or drawer. Paid on
  2026-12-13 (`verify-mcp-local-shell.mjs`): red about one run in ten, ~40
  looped runs, two probes and two instrumentations before reading the capture
  handler. The tell: the keydown reaches the element (`e.target` correct), the
  handler never runs. Before an Escape, `await page.mouse.move(2, 2)`, then
  `hideTip()` and wait for `!tipIsVisible()`. (Since that day a bubble whose
  owner is behind an open modal is neither shown nor allowed to keep Escape;
  the drawer case stands.)
- **A `scrollTop` written by the script right after opening a conversation is
  taken back.** `renderThread` arms `stickToBottomWhileSettling` (ui.js), a
  ResizeObserver that re-glues the thread to the bottom on every height change
  for `THREAD_SETTLE_MS` after the last one — and only a USER gesture
  (`noteUserScrollIntent`: wheel, touch, keys, scrollbar drag) ends it. A
  `messages.scrollTop = 0` in `page.evaluate` therefore holds for a frame or
  two, then the view is back at the bottom: a check that reads state at once
  passes by luck, one that waits for a transition reads the bottom again. Scroll
  with a real gesture instead:
  `await page.mouse.move(500, 450); await page.mouse.wheel(0, -100000);`.
  Paid on 2026-11-02 (`verify-nav-rail.mjs`): three reds accusing the rail's
  lighting, the first of them reporting the last exchange lit "at the top of
  the thread".
- **Wait for `.boot-done` as a STATE, never with `waitForSelector`.** The boot
  overlay hides the app until it is ready, and the class marking the end of
  boot is put on that overlay *as it becomes invisible*. `waitForSelector`
  waits for **visibility**, so once the overlay is gone the call can only time
  out: it keeps resolving the element, reporting it hidden, and retrying until
  the timeout fires — the whole budget spent, and not one word of diagnostic
  (`locator resolved to hidden <div class="boot-overlay boot-ready boot-done">`
  repeated N times). Use
  `page.waitForFunction(() => document.querySelector('.boot-done') !== null)`.
  Waiting on `#composer-text` alone is not equivalent: it exists *under* the
  overlay, so a screenshot taken then is a full-page shot of the splash cat
  (the DOM measurements around it are still valid — only the pixels are
  wrong). Both waits together is the safe form: composer for the app, class
  for the overlay.
  **It is a race, which is why it looks like a working idiom.** The overlay is
  visible for a while *after* it gets the class, so an early
  `waitForSelector('.boot-done')` resolves (measured ~1.3s — it is waiting for
  the app, then catching the overlay still on screen). Called later — after
  `#composer-text` has already resolved, i.e. once the overlay is gone — the
  same line can only time out. That is why the scripts already in this
  folder get away with it: they all append `.catch(() => {})`, so whichever way
  the race falls, the failure is swallowed and something downstream does the
  real synchronising. `waitForFunction` is 4ms and deterministic in both
  positions. Don't copy those call sites as an idiom, and above all don't copy
  one *without* its `.catch`.
  **The overlay is never removed from the DOM** — `finishBoot` (main.js) only
  adds the class, and not before a floor of `BOOT_MIN_AFTER_READY_MS` (1.8s).
  So `waitForFunction(() => !document.getElementById('boot-overlay'))` waits
  forever. **After a `page.reload()` this matters most**: `waitForSelector('#composer-text')`
  releases well before boot ends, so every DOM assertion passes (they query the
  DOM, not pixels) while the screenshot shows the MIAOU splash. It reads exactly
  like an app bug ("the thread doesn't render after reload") and is expensive to
  diagnose precisely because everything else is green. Add ~400ms after the class
  for the fade before screenshotting. Model in place: `verify-ack-errors.mjs`.
- **After `page.setViewportSize`, the layout has not followed yet.** A
  `getBoundingClientRect` read right after it can return the OLD position: the
  `local` pill measured at y = 826 in a 700-px-high window. A `page.mouse.click`
  at those coordinates lands outside the page, nothing opens, and the next wait
  times out with no red check. It happens about one run in two, so a single green
  run proves nothing. Paid on 2026-12-13 (`verify-mcp-local-panel.mjs`, section C):
  four runs and a probe (`elementFromPoint` → `null`, rect below `innerHeight`).
  After resizing, wait for a terminal state of the new layout before measuring
  or clicking, e.g.
  `waitForFunction(() => el.getBoundingClientRect().bottom <= innerHeight)`.
- **`locator.click()` on a `position: sticky` element scrolls the page first.**
  Playwright scrolls the target into view before clicking, and for a stuck
  element that means towards its STATIC position: clicking the export's sticky
  header at the bottom of a page moved `scrollY` by 368px. A real click does
  not, nor does focusing what the label targets. So any check whose subject is
  "this click does not scroll" goes red on correct code. Click at coordinates
  instead (`getBoundingClientRect` centre, then `page.mouse.click(x, y)`), and
  keep `locator.click` where the scroll is irrelevant. Paid on 2026-10-02
  (`verify-export-theme-toggle.mjs`): three probes — focus, scroll anchoring —
  before suspecting the click itself.
- **A `.model-menu` refuses focus while it opens.** The base rule transitions
  `visibility` (drawers.css), so for the first frames after `.show` is added the
  menu is still `hidden`, and `focus()` on anything inside it silently does
  nothing — deferring by one `requestAnimationFrame` is NOT enough. The script
  then reads `document.activeElement` on the trigger button, and every keyboard
  check downstream (typing, arrows, Escape) goes red while accusing the handlers.
  Paid on 2026-09-29 with the composer model filter: two runs and a probe before
  a computed-style dump showed `visibility: hidden` on a menu that had `.show`.
  The app fix is per menu: `#composer-model-menu.show` switches `visibility`
  with no delay (composer.css). Any new menu that focuses a field on opening
  needs the same override; a script checking focus right after opening one
  should first read `getComputedStyle(menu).visibility`.
  **Real clicks fall through it too.** A `page.mouse.click` on a row right
  after opening hits whatever is UNDER the still-hidden menu — and the app's
  outside-click handler then closes it, so the gesture does nothing and the
  menu is gone. Wait for the terminal state (`visibility` visible, `opacity`
  1, `transform` none) before the first click. Paid on 2026-10-18
  (`verify-mcp-selector.mjs`), together with the overlay case below.
- **Waiting for a toast by its key can catch the PREVIOUS phase's toast.**
  Toast keys are stable per gesture (`proxy-restart:<name>:result` for every
  restart of that server), and a non-persistent toast outlives the phase that
  raised it by several seconds. A `waitForFunction` on "the result toast says
  `redémarré` or `pas revenu`" placed after the next gesture therefore resolves
  at once on the toast left by the last one, and every check that follows runs
  in the middle of the wait it believes is over. Paid on 2026-10-16
  (`verify-proxy-update.mjs`, phase K right after J): five reds accusing the
  proxy of having come back on a port it had left, one 10-minute run lost, and
  a detour through the proxy's port handling before the supervisor log showed
  nothing had restarted. Before the gesture, `dismissToast(key)`; then wait on
  a terminal state owned by the gesture itself (here `!_proxyUpdateBusy.<name>`,
  after first seeing it set) AND the text — never on the text alone.
  The tell: a long wait that "finishes" in a second, and reds whose values are
  those of the previous phase.
  **`dismissToast` itself is not immediate either**: the node stays in the DOM
  for its exit animation, so a `querySelector` or a MutationObserver armed
  right after it still sees the toast — and for a toast under the SAME key, it
  finds the leaving node first and misses the new one's texts. After
  `dismissToast(key)`, wait for `!document.querySelector(sel)` before
  observing; likewise wait for the node to leave before reading a log that
  should end on its removal. Paid the same day (`verify-volatile-secrets.mjs`,
  phases E and J): two reds, then a third, on correct code, two extra runs.
- **A `page.reload()` right after a stubbed turn cancels that turn's IndexedDB
  writes.** A stub-driven generation ends in a few milliseconds, and the writes
  it queued (the conversation record, a field cleared at the start of the turn)
  may not have committed when `waitGenDone` resolves. Reloading at once aborts
  them, and the page comes back on the state from BEFORE the turn. Paid on
  2026-12-20 (`verify-library-edit.mjs`, scenario 3): about one run in six, a
  "the user undid…" line already delivered to the model was delivered again,
  which read as a persistence bug in the app. Two probes went green because a
  read placed before the reload is itself the cure: an IndexedDB read queues
  behind the pending writes. Before reloading after a turn, read the record
  you depend on from IndexedDB (`openConvDB()` + `get`), and assert its state
  as a premise. A human does not reload within milliseconds of a turn, so this
  is a property of the rig, not a defect to fix in the app.
  **Copy `stored()` from `verify-aside.mjs` before every `page.reload()`** that
  follows a write: it waits until the record in IndexedDB holds the displayed
  thread. Steps in between are not a margin: that script played a whole aside
  between the turn and the reload, 30 to 40 ms in all, while a commit takes up to
  40 ms on a busy machine. Red about one run in ten, with six scripts in parallel
  (2026-12-23).
  To diagnose a suspected lost write, do not read the database before the reload,
  since the read is itself the cure (20 green runs out of 20 with the probe in
  place). Trace the writes instead: in `addInitScript`, wrap
  `IDBObjectStore.prototype.put`, log each `put` and its transaction's
  `complete`, and save the log to localStorage on `pagehide`. A `put` with no
  `complete` before `pagehide` is the proof.
- **A `page.reload()` wipes every patch the script made with `page.evaluate`.**
  Overrides such as `window.mcpRemoteSkillGateRefusal = () => null` (neutralising
  the skill gate) live in the page's globals; after a reload the app's own
  definitions are back. A scenario appended AFTER a block that reloads therefore
  runs unpatched: in `verify-mcp-local-shell.mjs` the first tool call of the new
  scenario was refused (« lis d'abord la skill MCP… ») and the expected card never
  came, a red that accused the card. Paid on 2026-12-13 (one run and a probe).
  Either put new scenarios before the reloading block, or re-apply every
  `page.evaluate` patch right after the post-reload boot wait — grep the script
  for `window.` assignments to list them.
- **A fixture that calls a trace-pushing helper while a generation runs trips
  the tool-sink guard.** Each tool loop has its own queue (`createToolSink`,
  docs/generations.md); a push with no designated queue while a loop is open
  logs `[miaou] trace d'outil poussée hors de la partie synchrone d'un appel`
  as a console error, and every "no console error" check goes red. When that
  line shows up in a verify, look first at the SCRIPT: a `page.evaluate` that
  calls `_storeBlock`, `_appendBlock`, `toolFail`… to build fixtures while an
  agent or another conversation is generating. Pass `{ noAck: true }` to
  `_storeBlock` (a fixture is not a tool call), or a throwaway
  `createToolSink()` where the helper takes a `sink`. Before the per-loop
  queues, those fixture acks landed silently in the running generation's
  thread. Paid on 2026-12-19 (`verify-agents.mjs`, three `_storeBlock`
  fixtures): one rerun with a stack trace patched into the bundle to find them.
- **There is no localStorage state across driver runs** — Playwright
  launches a fresh, empty profile each time (`chromium.launch()` with no
  persistent context), so the app always boots to "Nouvelle
  conversation" / default settings. That's a feature for a smoke test,
  not a bug: don't expect prior `node driver.mjs` runs to have left
  state behind.
- **`page.reload()` reopens the displayed conversation — but asynchronously,
  and only within the active Space.** Since 2026-10-16 the open conversation's
  id is written to `sessionStorage` on `pagehide` and reopened at boot
  (`takeOpenConvForReload`, filtered by `restorableConvId`). Two consequences
  for a verify. (1) `openConversation` is not awaited by `init`: reading
  `currentThread` right after the boot wait can still read an empty array, so
  wait on a terminal state of the thread, never on a delay. (2) Scripts written
  before that date reopen explicitly after a reload; that stays correct (a
  second `openConversation` of the same id is harmless) and is still needed
  when the conversation is outside the active Space or the key was consumed.

  ```js
  const convId = await page.evaluate(() => currentConvId);
  await page.reload();
  await page.waitForSelector('#composer-text');
  await page.waitForFunction(() => document.querySelector('.boot-done') !== null);
  await page.evaluate((id) => openConversation(id, true), convId);
  await page.waitForFunction(() => !!document.querySelector('#thread .tool-ack'));
  ```

  Paid on 2026-09-11, before the reopening existed: four assertions red on a
  correct feature, read as data loss. The one check that *passed* in that block
  ("nothing is pending after reload") passed **because** the thread was empty,
  i.e. it was vacuous. A green sitting next to reds on the same fixture deserves
  as much suspicion as the reds.

### Screenshots: wait for `.boot-done`, or capture the boot overlay instead

`#boot-overlay` covers the whole application while `init()` fades it out. The
trap is that **the DOM is already correct underneath**: `getBoundingClientRect`
returns the real coordinates, `el.hidden` is `false`, computed styles are right —
every DOM assertion passes. Only the pixels are wrong, and a clip computed from
those correct coordinates frames the overlay.

Cost here (AB-5): three empty topbar captures in a row, each blamed on the clip.
The clip was recomputed from `getBoundingClientRect` — the documented remedy for
a mis-framed capture — then zoomed, and stayed empty, because the cause was not
framing at all. What broke the loop was capturing the **full page** and looking
at it: the logo, unmistakably.

Wait on the application's own signal rather than a guessed delay, right after
the `waitForFunction` on app globals:

```js
await page.waitForFunction(() => {
  const o = document.getElementById('boot-overlay');
  return !o || o.classList.contains('boot-done') || getComputedStyle(o).opacity === '0';
}, { timeout: 10000 });
await page.waitForTimeout(900);   // couvre la transition d'opacité
```

**The overlay also swallows REAL clicks, not only pixels.** `.boot-done` is set
at the START of the fade, and while it fades the overlay still sits on top and
receives pointer events: a `page.mouse.click` at a control's coordinates lands
on `#boot-overlay`, nothing happens, and every check downstream goes red while
accusing the handler. DOM-driven calls (`el.click()`, calling the handler in a
`page.evaluate`) are immune, which is why most scripts never noticed. A script
that clicks by coordinates — the right choice when the row's own handler is the
subject — must wait for the overlay's computed `opacity === '0'` (snippet
above) first. The tell, measured with `document.elementFromPoint` at the click
point: `DIV#boot-overlay`. Paid on 2026-10-18 (`verify-mcp-selector.mjs`):
eight reds on correct code, one run and a probe.

Generalises to any full-surface overlay: **when a capture is empty but every DOM
measurement agrees, the question is not "where did I frame?" but "what is painted
on top?"** — and one `fullPage` screenshot answers it immediately, where another
round of clip arithmetic cannot.

The symmetric case: **hover-revealed controls photograph as nothing.** The
message action glyphs (`.msg-edit`, `.msg-regen`, `.msg-copy-user`) live at
`opacity: 0` and only rise when their own bubble is hovered. A screenshot taken
to show one of them — greyed out, say — shows an empty gutter, and this time
nothing is painted on top: the pixels are genuinely absent while every measure
is right. Hover the **bubble** first, then the button itself if its `:hover`
rules are part of what is being shown, with a short settle for the opacity
transition:

```js
await page.hover('#thread .msg.user');           // reveals the action row
await page.hover('#thread .msg.user .msg-edit'); // triggers the button's own :hover
await page.waitForTimeout(250);
```

Then clip around the element rather than shooting full-page — two 14px glyphs
are invisible in 820px of height. Worth stating because the reflex when a
capture looks empty is to widen the frame, which here makes it strictly worse.

## Writing assertions in a verify script

A verify is only worth its runtime if each assertion can *fail*. Ways a green
proves nothing — the list grows, so it is deliberately not counted here:

- **An assertion that accepts more than one outcome.** Real case (lot T-2bis):
  `check('le compteur suit le registre', pill === null || pill === '1 agent')`
  passed whichever way the counter behaved — the disjunction was written while
  unsure which state was correct, and that uncertainty got frozen into the
  test. Tightened to `pill === null` (the only correct outcome: the remaining
  generation is the displayed one), it immediately caught a regression it had
  been blind to. **Decide the expected value before writing the check**; if you
  genuinely don't know it, find out — never encode the doubt as an `||`.
- **A scenario where the two branches of a predicate can't diverge.** Also lot
  T-2 : removing the active-Space exclusion from the collapsed selector
  produced **0 FAILs**, because no fixture ever made "everything" and
  "elsewhere" differ. A predicate is only tested by a state where a wrong
  implementation would give a different answer.

  **The commonest instance, and the one that reads as fully covered: a check on
  code that CLEARS state, exercised on a fresh path.** Lot AB-3 : deleting
  `clearAuthorizationRefusal` (which wipes the authorization fields when a
  retried call succeeds) left every check green. The scenario sent a *new* call
  that succeeded — and a new call has nothing to clear, so present and absent
  cleanup produce the same state. The fix is not a better assertion but a
  different scenario: drive the failure first, then the success **on the same
  entry** (here `callRemoteTool(..., reuseAckEntry)` twice), so the stale state
  exists to survive. Nothing looks wrong in the meantime — the assertion is
  sound, the premise true, the code correct; only the setup is inert.

  Generalised: **any guard that removes, resets, expires or invalidates needs a
  scenario where the thing removed was there in the first place.** The nominal
  path almost never creates it, which is why these are systematically the
  checks that survive mutation. Ask of every such check: *what would this
  assert if the cleanup simply never ran?* — if the answer is "the same thing",
  the scenario, not the assertion, is what needs rewriting. Assert the premise
  too (the refusal DID mark the entry), or the absences that follow are vacuous.

- **A threshold that is open on the side where the defect lives.** Real case
  (2026-09-07, autoscroll cap): the criterion was "the user bubble is still on
  screen", asserted as `margin >= 0` — the distance from the top of the
  scrollport to the top of the bubble. That catches a bubble pushed off the
  *top*, and nothing else: a margin of 2961px in a 682px-high viewport is a
  bubble far below the fold, and it passed. Two consecutive runs reported the
  cap working while it was not; the user's own description ("my bubble is at
  the bottom and the answer never appears") is what broke the tie, not the
  measurements. The failing shape is a **one-sided comparison standing in for
  a containment**: `>= 0` where the property is "within `[0, clientHeight)`".
  Whenever an assertion bounds a position, an index or a size on one side only,
  ask what the *other* side would look like when broken — if that state is
  reachable, the check is blind to exactly half its subject. Prefer asserting
  the containment directly (`0 <= x && x < limit`) and printing the limit
  alongside the value, so a passing run still shows the margin against the
  viewport it must fit in.

- **A capture log read by its last element.** `sentMeta[sentMeta.length - 1]`
  (what the last `tools/call` carried) reads the PREVIOUS gesture's entry when
  the gesture under test sent nothing. Paid on 2026-12-13
  (`verify-mcp-local-shell.mjs`): after a reload had wiped the skill-gate
  patch, MIAOU refused the call client-side, and the "last" `_meta` was still
  the earlier call's — another conversation, a more permissive mode. Read as
  the new conversation inheriting a dangerous mode, it cost a whole session to
  clear. Record the length before the gesture, assert it grew (by exactly the
  expected count), then read the new entry; never `log[log.length - 1]` alone.

A third way a verify misleads, and the hardest to read: **a fixture that
manufactures the very defect the check is looking for.** Here the assertion is
sound and the code is correct — the setup collides with itself.

Real case (lot V-8 review): checks around `attId` allocation stored their source
PDFs under `att-1`, `att-7`, `att-9`, while every section shares one conversation
whose counter climbs past those numbers as renders accumulate. Two records ended
up under the same `attId`, and `getCachedRecordByAttId` — first match wins —
started depending on cache iteration order. One check in three failed, reporting
an "unknown format" that read as an accusation against the handler. The fixtures
now sit at `att-90`+, out of the counter's path.

Two things to take from it:

- **An intermittent failure in a verify is a fixture smell before it is a code
  smell.** The app is deterministic here; what varies between runs is iteration
  order over accumulated state. Diagnose by dumping the state the failing lookup
  reads (the whole cache, not the one key you expect), rather than re-reading
  the handler.
- **When a script allocates from a counter that its own fixtures also occupy,
  put the fixtures out of that counter's reach** — and say so in a comment, or
  the next person reads `att-90` as an arbitrary number and "tidies" it back to
  `att-1`. The same holds for any shared sequence: ids, ports, sequence numbers.

Note the sequence: the check added last was *stable*; it merely pushed the
counter two numbers higher, which surfaced a latent flaw that had been sitting
in the script since it was written. A new check that makes an old one flaky is
usually revealing it, not breaking it.

A fourth way, specific to asserting that a control is **absent, hidden or
disabled**: **counting nodes measures the markup, not what the user can act
on.** MIAOU hides rather than removes — `applyActivityBadge` sets `hidden` and
leaves the node in place, `activityBadgeEl` creates one per row even at state
`null`, the hamburger and space selector carry theirs permanently, and the edit
/ regenerate glyphs sit at `opacity: 0` until their bubble is hovered. So
`querySelectorAll('.activity-dot').length === 0` is green on a page covered in
badges. Paid on 2026-09-05: three assertions green by construction, including
the one meant to count the conversation list's badges.

Ask the DOM what is *visible*, and read greying off the **computed style**, not
off the class:

```js
const visible = [...document.querySelectorAll(sel)]
  .filter(el => !el.hidden && el.getClientRects().length > 0).length;
const cs = getComputedStyle(btn);   // opacity, cursor — not classList.contains
```

Not `el.offsetParent !== null`, the older form of this idiom: `offsetParent` is
**always null for an element in `position: fixed`**, visible or not, so the
filter declares every fixed control absent. Paid on 2026-10-02 on the export
reading controls (floating, fixed): the width control was "invisible" while on
screen, and the script crashed on a null rect. `getClientRects()` is empty for
`display: none` (self or ancestor) and non-empty for a rendered box, fixed
included.

**Inside a `<details>`, use `el.checkVisibility()` instead.** Chrome hides the
content of a closed one with `content-visibility`, which keeps its boxes:
`getClientRects()` is non-empty and the filter declares folded text visible. A
"the text shows" check then stays green on a block that never opened. Paid on
2026-12-23 (`verify-generated-by.mjs`, compaction summary): two reds on correct
code. MIAOU folds the compaction summary, the recap line and the memory history
this way.

**Read a message's text with `textContent`, not `innerText`.** `.msg` is in
`content-visibility: auto`: until the browser has painted it, right after a
conversation switch for instance, `innerText` is empty while the boxes and
`textContent` are right. Two reds on correct code, 2026-12-23
(`verify-throttle.mjs`).

**A tooltip without a detail has no `.tip-label`**: `renderTip` puts the text
directly in `.tip`. Read `.tip-label`/`.tip-detail` if present, the bubble's
`textContent` otherwise, or a tooltip on screen reads as empty.

Asserting `classList.contains('agent-busy')` only proves the JS ran; it says
nothing about whether the cascade followed, which is the half that actually
breaks (a more specific rule elsewhere silently wins). Assert both when the
class is itself the contract, but never the class alone.

A fifth way, and this one goes red on correct code rather than green on broken
code — which makes it worse, because a red is believed: **`getBoundingClientRect()`
returns the LAYOUT box, not what is painted.** An element clipped by an
ancestor's `overflow` still reports its full width. Measuring the clipped
element to prove containment therefore accuses a correct render.

Paid on 2026-09-09 verifying that a wide table stays inside a user bubble: the
`<table>` reported 600px inside a 548px carrier that clips and scrolls it, so
three assertions went red while a screenshot showed the table properly contained,
column H cut off at the bubble's edge. The reflex on a red is to go re-read the
CSS — the wrong half of the problem entirely.

**Measure the thing that establishes the containment**, i.e. the element
carrying `overflow`, never the one being clipped:

```js
const holder = table.parentElement;              // porte overflow-x: auto
const inside = holder.getBoundingClientRect();   // ce que la boîte contient vraiment
const scrolls = holder.scrollWidth > holder.clientWidth + 1;   // et le contenu déborde bien
```

Assert both halves: the carrier is contained, *and* it scrolls. Containment
alone passes on a table crushed to illegible columns, which is precisely the
outcome the bleed exists to avoid. And when several rules can produce the same
geometry (here a settings gate and two unconditional box exceptions all zeroing
`--table-bleed`), read the resolved custom property too — it says *which one*
acted, where geometry alone leaves the question open.

A sixth way, the generalisation of the fifth: **when the capture shows the
correct behaviour and the assertion says otherwise, the instrument is wrong
until proven otherwise — not the application.** A red is believed, so the reflex
is to go re-read the feature code; but a script holds far more untested
assumptions than the code it measures, and every one of them is a way to accuse
something correct.

Paid twice in one session on 2026-09-11, same script, two unrelated causes:
`window.currentThread` returning `undefined` (MIAOU's globals are not all
`window` properties — see the dedicated gotcha), then a reload that silently
dropped the displayed conversation. Twelve reds across two runs, zero
application defects. Both times the screenshots sitting right there in the
output directory showed the feature working exactly as intended.

The practical rule: **read the capture before re-reading the source.** It is
already on disk, it costs one look, and it answers "is the thing broken?"
directly — where another pass over the CSS or the handler answers only "can I
find something that would explain the number I got?", a question that always
has an answer. Two tells that the fault is in the script, both present that day:
the reds cluster around one mechanism the script uses (a way of reading state, a
navigation step) rather than around one feature, and a vacuous green sits among
them.

So: **challenge each green by injecting the regression it is supposed to
catch** (edit the source, rebuild, re-run, confirm it goes red, revert). This
is how both blind spots above were found. It complements — and does not replace
— running the verify against the pre-change code (a script green from the very
first run is a signal to re-play, not a licence to skip it).

**Rebuild on the way back too.** The revert is the half that gets skipped: the
app under test is `dist/miaou.html`, so restoring `src/` without re-running
`python3 build.py` leaves the *previous* regression live in the bundle. Every
subsequent run then measures code you believe you have restored. Paid on
2026-09-05 — a `cp` of a backup with no rebuild, then four diagnostic probes
spent accusing correct application code of not repainting, because the bundle
still held the mutilated version. The tell is specific and worth recognising:
**a probe calling the function directly succeeds while the same call through
its normal caller does nothing.** That shape means the two are not the same
code — i.e. a stale artefact — and no amount of reading the source will show
it. Script the cycle so the rebuild cannot be forgotten:

```bash
reg() { python3 build.py >/dev/null; node .claude/skills/run-miaou/<verify>.mjs …; \
        cp /tmp/<file>.bak src/js/<file>.js; }   # then one final build.py
```

A seventh way, and it is the **symmetric** of the sixth rather than another
instance of it: **an assertion can exercise a path where the defect it hunts
does not manifest, and go red while accusing a premise that is perfectly
true.** The sixth mode is a red on correct application code; this one is a red
on a correct *premise*, produced by a measurement aimed one notch off. It is
nastier, because the natural response to it is to "fix" something sound — and
because, unlike a vacuous green, it does not look like an absence of evidence.

Paid on 2026-09-11 writing `verify-pdf-anchors.mjs`. The premise: pdf.js object
names (`img_p2_1`, `g_d0_img_p2_1`) are unstable across document opens, which is
why anchors address images by `(page, rank)` instead. The premise is true and had
been measured three ways. The assertion opened the document twice and read
**page 3 alone** each time — but the unstable part is the `g_dN_` global-cache
prefix, which is only set on objects promoted to the shared cache, i.e. only if
earlier pages were visited. Reading page 3 in isolation yields bare `img_p2_*`
names, identical every time. Red, on a premise that holds. The fix was to walk
pages 1→3 before sampling.

The tell is specific: **the assertion fails on a claim you measured yourself,
by another route, and could reproduce on demand.** When that happens, do not
re-derive the claim and do not weaken it — ask instead *which conditions make
the phenomenon appear*, and whether the script reproduces them. A defect that
needs prior state (a cache filled, a prefix promoted, a second writer having
run) will not show up in a measurement that starts clean.

Generalised: a verify is not only a set of assertions, it is a set of
**conditions under which they are evaluated**, and those conditions are as
untested as the assertions themselves. The vacuous green and the inverted
vacuity are the cases where the condition is *too weak*; this is the case
where it is *too clean*. Naming the conditions a premise needs — in the header,
next to the measurement it cites — is what keeps a later session from
"simplifying" the setup and quietly turning the check into a tautology.

### Two ways a verify depends on something it never meant to test

Both were paid on 2026-09-20 (library file renaming), both went **red on
correct application code**, and both are properties of the *script's* coupling
to the page rather than of any assertion.

**A `page.click` couples the check to the card's GEOMETRY.** The rename checks
clicked `#file-name-<id>` to focus it. Adding a date to the card's meta line
pushed that line from one to two lines, which moved the field — and eight
assertions about renaming, Escape and persistence went red at once, accusing a
change that had nothing to do with them. Click when the *pointing* is the
subject (hit area, a control that only appears on hover); otherwise focus the
element directly, so a taller card cannot redden a check about persistence.
The tell is a block of reds whose labels have no common subject with the diff.

**A Range you set can be overwritten one frame later by the app's own focus
handler.** `wireLibraryNameEditing` answers `focus` with a
`requestAnimationFrame` that selects the filename stem; a script that focuses
and sets `selectNodeContents` in the same turn has its selection replaced
mid-typing. The symptom is not an exception but a **swallowed first character**
— `"référentiel.tsv"` typed, `"éférentiel.tsv"` in the DOM — intermittent
across runs (8 reds, then 7, then none). Two hours went into blaming typing
speed (`keyboard.type` has a `delay` option, which looks like the answer and is
not) before the handler was read.

Focus first, let the handler's frame run, then set your selection:

```js
await page.evaluate((s) => { document.querySelector(s).focus(); }, sel);
await page.waitForFunction((s) =>
  document.activeElement === document.querySelector(s), sel);
await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())));
// …now setStart/setEnd or selectNodeContents
```

And never validate on a keystroke you have not seen land — wait for the
terminal text, not a delay:

```js
await page.keyboard.type(text, { delay: 30 });
await page.waitForFunction(({ s, t }) =>
  document.querySelector(s).textContent === t, { s: sel, t: text });
```

Without that wait, a truncated name propagates: every later block inherits it
and reddens, so the reds cluster *downstream* of the real problem. Generalise
beyond `contenteditable` — any field whose app handler reacts to `focus` (an
input that selects-all, a picker that repositions a caret) is racing whatever
the script does in the same turn.

Assertions accumulate into a `failures` array via a `check(label, cond)` helper
so one run reports every problem, rather than aborting on the first.

## Driving a stubbed model: rig constraints that are not code constraints

Scenario-driven verifies (`verify-agents.mjs`, `verify-generations.mjs`,
`verify-interjections.mjs`) stub `/chat/completions` and gate scripted tool calls
on a per-conversation tag. Three properties of *that rig* have cost real
debugging time. They share a signature that makes them hard to read: **the run
hangs or times out instead of reporting a red assertion**, because the gate
never opens, so the code under test is never reached and has nothing to say.

When a scenario times out with no failed check, suspect the rig in this order
before touching the app:

- **The stub reads its state at request entry, so arming after `send()` is too
  late.** Materialise the conversation and its fixtures, arm the stub, *then*
  send. When the value to arm with is only known after a first turn (a minted
  `res_…`), exploit determinism instead of ordering: `agentDelegatedAlias` is a
  pure function of the record id, so the alias can be computed up front rather
  than captured at runtime.
- **A conversation that already carries a `role:'tool'` message will not fire a
  second tool call** — the stub's `hasToolResult` guard ends the turn instead.
  Consecutive tool-calling scenarios therefore need a **fresh parent
  conversation each**, not one reused across blocks. This is a limit of the
  montage, not of the app: MIAOU chains tool calls fine. Say so in a comment,
  or a later reader will "fix" the app for it.
  **The converse trap: judging "tool turn served" only AFTER the last user
  message.** An interjection typed while a tool waits (lot Q) is drained at the
  turn boundary as a user message placed after the tool result, so a guard on
  `messages.slice(lastUser + 1)` sees no `tool` and fires the tool call again —
  in `verify-ask-confirmation.mjs` the question was asked a second time and the
  run timed out with no red check (2026-12-20). Test for a `tool` message
  anywhere in the payload, with one fresh conversation per scenario.
- **The tag regex is `[A-Z0-9]+` — lowercase is silently truncated.** A tag
  `P10a` matches as `P10`, so the gate keys on the wrong scenario and never
  opens. Keep every tag uppercase (`P10A`, `A10A`). The failure mode is a
  timeout with no diagnostic whatsoever.
- **Patching a global function (not `window.fetch`) must happen AFTER the app
  script has loaded, never in `addInitScript`.** `addInitScript` runs before
  any page script, so `window.callTool = ...` there captures `undefined` as
  the "real" function, and — worse — is silently overwritten right back: the
  build concatenates every file into one script under `'use strict'`, so
  `function callTool(...) {...}` at top level is a function *declaration*,
  hoisted and (re)assigned to the global the moment that script runs — after
  your init script, wiping your patch with zero error. `window.fetch` survives
  in `addInitScript` because nothing in the app ever reassigns `window.fetch`
  itself. For anything else exported as a bare top-level `function`, arm the
  patch with a `page.evaluate` call placed after `page.goto`/boot-wait,
  keeping a reference to the original to delegate to (cf.
  `verify-stop-deferred.mjs`, gating `callTool` to reproduce the exact window
  where `gen.abort` is null between tool-call tours).

- **A gate re-armed after the fact is a race you have already lost — gate on
  CONTENT instead.** To observe an intermediate turn (the one right after a drain,
  a tool result, an injection), the reflex is to release the gate that blocks the
  current turn, then re-arm it for the next one. It does not work: `holdOn` only
  loops while `__gates[tag] && !__released[tag]`, and it evaluates that on entry —
  a request that arrives with `__released` still true sails straight through, and
  nothing re-checks it. Worse, the turn you want to catch usually carries the SAME
  tag: `tagOf` reads the FIRST user message of the payload, which a mid-generation
  insertion never changes. So the tag you must release to make the turn happen is
  the very tag you would need to hold it with.
  Gate on whatever actually distinguishes that turn — the text of the inserted
  message — with a content gate evaluated once at request entry:

  ```js
  window.__holdIfUser = {};    // regexp source → true
  const heldByContent = Object.keys(window.__holdIfUser).find((re) =>
    (body.messages || []).some(m => m.role === 'user'
      && new RegExp(re).test(typeof m.content === 'string' ? m.content : '')));
  // …then in holdOn: || (heldByContent && window.__holdIfUser[heldByContent])
  ```

  Paid on 2026-09-18 (`verify-agents.mjs` scenario 4), and it lied in both
  directions before being understood: first a timeout with no failing check, then
  — once the timing was "fixed" — a green run measuring the re-render instead of
  the live paint. Both are the signatures already listed at the top of this
  section; the cause here is specifically the entry-time read.

- **A stub that does not discriminate destroys its own control.** A verify that
  proves "the degraded card looks degraded" needs a healthy card beside it,
  otherwise the assertion passes on a page where every card looks the same. But
  a stub keyed only on the method — `mcpRpc = (server, method) => …` ignoring
  `server` — serves the same degraded payload to every configured server, so the
  control *becomes a second degraded server*. The failure mode is worse than a
  vacuous green: the run goes **red**, and the failing checks point at the
  application ("the count says 2, expected 1"), which is the correct answer to
  what the rig actually said. Cost here: a diagnostic session on healthy code
  before reading the stub. When a scenario has a control, the stub must branch on
  whatever distinguishes it — `if (server.name !== 'miaou-proxy') return …` —
  and the control assertion must be phrased as a control ("témoin : le serveur
  sain reste vert"), so a red on that line reads as "the fixture lost its
  control" rather than "the code regressed".

- **A stub keyed on a call counter serves the wrong turn.** `if (turn === 1)`
  and `if (phase === 0)` read as "the user's turn", but the application
  legitimately issues several requests of its own before it — titling,
  summarising — so by the time `send()` fires the counter has already passed the
  branch that mattered. Measured here: `__stubPhase` was at **4**. The gated
  tool-calling turn is then never served, the generation ends immediately, and
  everything downstream reports the truth about a scenario that never happened.
  Branch on the **content of the request** instead: the user's text for the
  first turn, `msgs.some(m => m.role === 'tool')` for the one after the tool
  ran. This is the same failure as the non-discriminating stub below, on a
  different axis — that one fails to discriminate *between servers*, this one
  discriminates on *ordering*, which is not a property the rig controls.

  Worth recognising because it lies in two opposite ways. In
  `verify-tool-inspector-live-ack.mjs` it hung: a timeout on `__mcpCalled` with
  no red assertion. In `verify-interjections.mjs` it went loudly red on three
  checks that accused the app of queueing nothing — a faithful description of
  what the rig had produced, since `sending` had already fallen back to false
  and the interjection went out as an ordinary message. Both were fixed by the
  same one-line change of branching key.

- **A protocol stub must serve the handshake, not only the call.** Replacing
  `mcpRpc` wholesale to suspend a tool call (to hold open the window where an
  ack is painted but not yet enriched) also suspends `initialize` and
  `tools/list`, which `connectMcpServer` issues first: the connection never
  completes, the tool is never registered, the model's `tool_call` has no
  target, and the scenario being measured cannot occur. Answer `initialize` /
  `notifications/initialized` / `tools/list` normally and gate **only**
  `tools/call`. Same signature as the entries above — it hangs rather than
  failing a check. Then assert the premise you now depend on (« the tool IS in
  the registry ») as the *first* check of the script: without it, every check
  after it would pass while measuring nothing (cf. the vacuous-stub section
  below).

General lesson for this rig: when a scenario hangs, **add a temporary DBG
`page.evaluate` dumping what the stub actually saw** (its tag, its armed state)
rather than re-reading the scenario. All three above were found that way, and
none of them were visible by inspection — the script looked right in each case.
Prefix the probe `_` and delete it when done (see the Gotchas rule on throwaway
scripts).

### A stub that is never solicited makes the whole check vacuous

The rig failures above hang. This class does the opposite and is nastier: the
run **passes**, quickly, having tested nothing — the stub was never reached, so
the app took some other path and every assertion held for the wrong reason.
Three ways it happened while reproducing the stalled-stream bug (2026-09-01):

- **The route pattern does not match the URL actually called.** Settings written
  to `miaou-settings` are NOT necessarily what the app uses: a registered API
  server card (`miaou-api-servers` / `miaou-active-api-server`) wins over them,
  so the app kept calling the real backend (`macmini:11434`) while the stub sat
  on `stub.local`. Clear both keys when stubbing, and prefer a regex
  (`/chat\/completions/`) over a glob tied to a host.
- **A `page.route` handler that neither fulfills nor continues aborts the
  request.** To simulate a connection that hangs, the handler must stay alive on
  a never-settling promise (`await new Promise(() => {})`); doing nothing makes
  Playwright cancel it, `fetch` rejects at once, and the app takes its error
  path — the opposite of what was being tested.
- **The discriminant matched the wrong requests.** Telling a summary call from a
  chat call by grepping the system prompt for « résumé » matched *everything*:
  MIAOU's own system message contains the word. Discriminate on a structural
  property instead — `body.stream` is true for chat, absent for summary and
  titling.

**Always make the stub prove it was solicited.** A counter incremented in the
handler and printed at the end (`hangs`, `calls`) is what exposed all three; each
time the checklist looked plausible and the counter read `0`. An assertion that
the stub was hit at least once belongs in the checklist itself, next to the
behavioural ones — a green run with a cold stub is indistinguishable from a real
pass (form 1 of the "green check proves nothing" taxonomy).

### A red check may be accusing the app of a rig defect

The two classes above hang or pass vacuously. This one **fails loudly, with a
plausible-looking message**, and the message names the app. Twice in a row while
verifying early titling (2026-09-02):

- **A chat stub served as JSON leaves the assistant message with empty
  `content`.** Everything downstream that reads it then abstains *correctly*:
  `maybeTitle` has an 8-character guard (pitfall 5, do not title an aborted
  exchange), so the checklist read "the end-of-exchange pass does not title" —
  a true observation about a message the rig had emptied. **Chat must be served
  as SSE**; only the titling/summary calls go through `silentCompletion` and are
  legitimately stubbed as plain JSON. Both live in the same handler, so
  discriminate before responding (`body.stream`, or the system prompt).
- **Counters reset before earlier generations have finished** attribute their
  late titling call to the block being measured. Reset *after* the reload and a
  settle delay, not before.

**What settles it is replaying on the revision from before the change**, not
re-reading the code: `git worktree add /tmp/<name> HEAD --detach`, point the
script at that `dist/miaou.html`, run it. If the same red appears there, the rig
is lying — the behaviour predates the work in progress. This costs a minute and
is the only thing that distinguishes "I broke it" from "the rig cannot see it",
which reading the source cannot do: the code looks correct in both cases.

**"Point the script at that dist" is the step that silently fails.** Only a
handful of verifies read `VERIFY_DIST`; most hard-code `distPath` to the repo's
`dist/miaou.html`, so setting the variable changes nothing and the "old" replay
runs the CURRENT bundle. It then reproduces the current reds — which is exactly
the outcome that reads as "pre-existing, not my change". Paid on 2026-10-06
(`verify-boot-worried.mjs`), caught only by re-reading the script. Before
trusting the replay, grep the script for `VERIFY_DIST`; if absent, patch a
throwaway `_` copy's `distPath` to the worktree's bundle.

Corollary for the checklist: a red assertion about an **absence** (does not
title, does not call, does not write) deserves this treatment before any other,
since a rig that silently disables the trigger produces exactly that shape.

### An intermittent red is read before it is replayed

When a script falls during a full replay, open its log and read the FAIL line, or
the exception and the element it names, BEFORE running it again. A defect present
one time in three passes three replays in a row in 30% of cases: three greens
prove nothing, and can overwrite the log that held the cause. Paid on 2026-12-23
(`verify-mcp-skills.mjs`): three green replays, « load effect » reported twice,
and the first log already said it — a toast covered the button, about one run in
three, even without load.

« Load » is a cause only when it is named (which wait expired, on what, and why
the load stretches it). Otherwise write « unexplained », and keep the log.

### A script that prints its results at the end goes mute when it crashes

Several scripts collect their checks and print them after `browser.close()`. An
exception on the way then loses ALL of them, those already evaluated included, and
the log shows only the exception. `verify-early-title.mjs` stopped on an off-screen
`screenshot` clip, not one of its 36 checks was reported, and the red read as a
cosmetic capture problem « after the checks » (2026-12-23). Before qualifying a
crash, count the PASS/FAIL lines actually printed: zero means nothing was verified.
In a new script, print each check as it is evaluated.

## Re-run the PREVIOUS lot's verify, not only the new one

When a lot touches code an earlier lot already covered, run that earlier lot's
verify script too, unchanged. It is the cheapest check available (no writing,
no maintenance) and it measures something the new script structurally cannot:
a fresh verify asserts what the current lot aims at, the previous lot's verify
asserts what the current lot broke.

Paid on 2026-08-30 (X-1e): the new verify was green on all 43 checks while the
cross-run of `verify-agents.mjs` failed on two scenarios. One was a real
pre-existing CSS defect; the other was a regression introduced in that very
session, in a code path the new verify had no reason to visit — it would have
shipped. Neither was reachable by inspection, and neither belonged in the new
script's scope, so no amount of care writing it would have caught them.

Practical form: at the end of a lot, before committing, run every verify whose
domain the diff touches. A failure there is not noise to be silenced — decide
case by case whether it is a genuine regression (fix the code) or a legitimately
changed premise (fix the script, and say so in the commit).

## Replaying many verifies: run them from a COPY of the tree

Most scripts hard-code `dist/miaou.html` of the tree they live in. A full replay
takes 10 to 25 minutes, and for all that time `python3 build.py` in the working
tree would swap the bundle under the scripts still running: the reds that follow
describe no version at all. Copy the tree first, build there, run there; the
working tree stays free to edit. Paid on 2026-12-22: the first replay of a
multi-step lot was launched in place, and no build was possible until it ended.

```bash
W=/tmp/miaou-replay; mkdir -p "$W/logs"
rsync -a --delete --exclude .git --exclude node_modules ./ "$W/miaou/"
ln -sfn "$PWD/.claude/skills/run-miaou/node_modules" "$W/miaou/.claude/skills/run-miaou/node_modules"
ln -sfn "$(cd .. && pwd)/miaou-mcp-servers" "$W/miaou-mcp-servers"   # verifies that spawn a real proxy
cd "$W/miaou" && python3 build.py && cd .claude/skills/run-miaou
ls verify-*.mjs | grep -v verify-proxy-update | xargs -P 6 -I{} sh -c \
  'node {} > '"$W"'/logs/{}.log 2>&1; echo $? > '"$W"'/logs/{}.rc'
grep -Lx 0 "$W"/logs/*.rc   # the reds
```

- Six at a time on 8 cores. `verify-proxy-update.mjs` takes about ten minutes
  against a real proxy: run it on its own.
- Clear `logs/` between replays, or a stale `.rc` reads as a result.
- To tell a pre-existing red from a new one, make a second copy from
  `git archive <commit before the change>` and replay only the reds there.
- Never run the SAME script from two copies at once: several listen on a
  hard-coded port (`grep -nE "PORT|listen\(" <script>`), so all but the first die
  on `EADDRINUSE` with exit code 1, which reads as "already red before". Replay
  the revisions one after the other, and read the FAIL lines, never the exit
  code alone. Paid on 2026-12-22 (`verify-boot-worried.mjs`, three copies).

### Committing the replayed state while the working tree moves on

The next step can be coded in the working tree while the copy replays the
previous one. Once the replay is read, stage the files from the COPY, so that the
commit holds exactly what was replayed, with no stash and no hand-splitting:

```bash
# from the root of the real repository, paths relative to that root
git --work-tree="$W/miaou" add <files of the replayed step>
git diff --cached --stat        # only that step
git commit -F <message file>    # never -a: it would take the working tree
```

- Name the files, new and deleted ones included; never `add -A`, the copy also
  holds what the replay wrote.
- The working tree is not touched: `git status` then shows the next step as
  unstaged changes on top of the commit.
- A fix made after the copy was taken is not in it: copy and replay again.

## Replaying the whole suite: scripts rot, and they rot in four ways

The rules above are about the script being written now. This one is about the
parc: 85 scripts replayed in one sitting (2026-09-05) produced **16 reds, and
not one application bug**. `src/` came out of that session untouched. A verify
that was correct when written decays as the code it watches moves on, and the
decay is not random — four causes account for the lot (the script counts below
overlap: two scripts carried two causes each):

- **Stale closed enumerations** (5 scripts). `=== 5` for "2 seeded + 3 system
  skills" when there are now five system skills; `count === 3` for the
  `resource__` namespace when `resource__append` made it four. This is the
  project's closed-enumeration rule (`CLAUDE.md`) striking inside the test
  scripts, where **no grep watches**: `run_help_enumerations_check` covers
  `help.md`, nothing covers `.mjs`. Do not re-bump the number — it will expire
  again at the next addition. Read it from the live source
  (`Object.keys(SYSTEM_SKILLS_CONTENT).length`), or drop the cardinal for the
  expected **set of names**, which also says *which* one is missing when it
  fails. A bare count cannot.
- **Stubs keyed on ordering rather than content** (2 scripts) — see the rig
  section above.
- **Contracts that moved** (4 scripts). A handler became `async`, so
  `flattenToolResult(r)` flattened a Promise into `''` while the
  synchronously-pushed acks kept passing — three red text assertions beside
  green ack assertions, which is the tell. A settings toggle the smoke test
  scrolled to no longer exists. A doctrine string stopped mentioning the token
  being searched for. One script resolved the bundle through `process.cwd()`,
  so it only ran from the repo root.
- **Timing races** (2 scripts) — see the transition gotcha above.

**How to read a red, in this order.** A verify's red is a claim about the app,
and it is wrong more often than it is right. Before touching `src/`: (1) is the
assertion's premise still true — grep the wording, the id, the field it names;
(2) does a green assertion right beside it contradict the red one (acks green /
text red = the rig, not the app); (3) does the app do the right thing when
called directly in a probe (if yes and it fails through its normal caller, cf.
the stale-artefact rule); (4) only then, the pre-change replay
(`git worktree add /tmp/<name> HEAD --detach`), which settles it definitively.

**Corollary on maintenance.** A repaired verify is worth more than a deleted
one, but a *silenced* one is worth less than nothing. When a premise has
genuinely changed, fix the assertion **and say what replaced it** in a comment —
`verify-brief-h-batch.mjs` now asserts "prefer native over server" where it used
to assert `content_b64`, and the comment records why the old token vanished.
Without that line the next reader restores the old assertion.

**A fifth cause, found on the 2026-09-25 replay (26 reds on 92, one of them a
real application regression): the script inherits the LOCAL BUILD.** The bundle
under test embeds `config.jsonc`, so a verify that does not neutralise it tests
the machine as much as the code. Three shapes, all of which flip with the state
of Julien's environment rather than with `src/`:

- **The build-seeded MCP server.** `seedBuildMcpServersIfNeeded` appends the
  config's `mcp_servers` (or `mcp_server`) to whatever list is found at boot —
  including an empty `[]` set by the fixture. With the proxy down,
  `ERR_CONNECTION_REFUSED` reddens every "no console error" check; with it up,
  "no MCP server connected" fails instead. Setting `miaou-mcp-servers` to `[]`
  is not enough: set `miaou-mcp-seeded` next to it, to `seededMcpSentinel()`
  (stub-backend.js) — the sentinel is the LIST of config servers already
  handled, and the legacy `'1'` now reads as an empty list, so it neutralises
  nothing. In an `addInitScript`, guard it to the first load (`if (localStorage.getItem('miaou-mcp-seeded') !== null) return;`),
  or a later `page.reload()` wipes the list the scenario built.
- **Endpoints added after the stub was written.** A `fetch` stub that answers
  `/models` and `/chat/completions` and passes everything else to the network
  now leaks the native Ollama probe (`/api/tags`, `/api/ps`, `/api/show`, root
  derived by stripping `/v1`) to `stub.local` — `ERR_NAME_NOT_RESOLVED`. Answer
  it with a 404 (« not an Ollama »). A stub that passes unknown URLs through is
  only complete for the endpoints that existed the day it was written.
- **Durations intercepted by literal value.** `ms === 180000` to shorten the
  stream watchdog stopped matching the day `config.jsonc` set
  `stream_idle_timeout_s`; the shortcut went silent and the script either timed
  out red or — worse — stayed green on a scenario that no longer exercised the
  watchdog. Read the live constant by its bare name inside `page.evaluate`
  (`STREAM_IDLE_TIMEOUT_MS`, `IDLE_SUMMARY_MS`: script-scope `const`s are
  readable there, they are just not on `window`).

The remedy is now shared: `stub-backend.js` (see Gotchas), applied to every
versioned verify. Do not re-add a local `/api/*` branch or a local seed
sentinel to a script — that is the duplication that let each copy rot on its
own.

The same replay found a verify **green for two independent reasons, neither of
them the feature**: `verify-stream-watchdog-nominal` used `route.fulfill`, which
delivers the whole SSE body in one block — no silence between chunks, so a
watchdog that never re-arms passes too (the script's own comment said so). It
now serves a `ReadableStream` with real 400ms gaps, and removing the re-arm
turns four checks red.

## Troubleshooting

- **`Error: browserType.launch: Executable doesn't exist`**: Chromium
  wasn't downloaded. Re-run `npx playwright install chromium` from
  `.claude/skills/run-miaou/`.
- **Screenshot shows only a thin sliver of the dock at the right edge**:
  its width transition hadn't finished — see Gotchas above.
