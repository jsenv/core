---
name: testing
description: How to write and run tests in @jsenv/core. Use when adding, running, or understanding tests in any package of this monorepo.
---

## What we want

Tests here exist to **catch regressions** and **document expected behavior** —
never to reach a coverage number. A test captures what actually happens, so a
change that alters behavior is seen and judged, not discovered by a user.

## Running tests

```sh
node --conditions=dev:jsenv <test-file>
```

Run from the repo root (correct Node version, root `node_modules`). The flag is
the repo-wide rule — see
[.agents/instructions.md](../../instructions.md#running-jsenv-source--always-use---conditionsdevjsenv):
without it you test the stale `dist/` bundle instead of your source edits.

## Snapshot testing (primary method)

- Tests generate markdown files containing inputs, outputs, and debug logs.
- Snapshots live in `_test-name.test.js/` directories alongside test files.
- **Snapshot tests do not "fail" locally** — they pass and update their
  snapshots automatically. The verification IS reading the snapshot diff:
  expected changes are kept, an unexplained one is a regression to fix before
  moving on.
- **With `CI` set they throw on a diff** (`throwWhenDiff` in @jsenv/snapshot):
  `npm run test:ci` sets it, so a run fails on what differs from the snapshots on
  disk. The files are rewritten all the same.
- **No workflow runs the tests or eslint on GitHub**: a regression is seen only
  by running the tests a change concerns and reading their diff.

## Screenshots

A screenshot kept in a snapshot shows the page as its final DOM paints it, the
same on every run: a pixel that changes in the diff means the page changed.

Chromium's partial raster breaks that. A repaint redraws the tiles around what
changed and keeps the pixels of earlier frames, so anti-aliasing at the edge of
a repainted region depends on which transient states got painted, and that
depends on timing: the same DOM gives screenshots a few pixels apart from one
run to the next. Every Chromium launch that takes screenshots turns it off:

```js
const browser = await chromium.launch({
  headless: !debug,
  args: ["--disable-partial-raster"],
});
```

The flag is Chromium's alone: a launch shared by several engines passes it to
chromium only (`tests/dev_server/errors/dev_errors_snapshots.test.mjs`). It was
measured on `packages/frontend/service-worker/tests/update/`: forcing a repaint
of the same DOM changed pixels without the flag and never with it.

## Browser suites of navi

`packages/frontend/navi/tests/browser_harness.mjs` is what every browser suite
there starts from: the dev server without the dependency overlay
(`dependencyStatus: false` — it takes every press when a workspace package is
bumped before its dependents), each test once per engine, chromium and webkit,
its snapshot named after it (`NAVI_TEST_ENGINES=chromium` narrows a run), the
page's errors and unhandled rejections, and waits on what navi says
(`whenPageAtRest`, which the page exposes as `window.whenPageAtRest`) rather
than a sleep. That covers the lists on screen too: at rest, each has decided
what to ask for and been answered, so "it asked nothing" reads right there. What
navi does not watch still waits a time, and says so: a fling coasting, a
movement turned round inside it.

## Iterating on a measurement

A measurement driven by a script (a page, a browser over CDP, a sweep of timings)
is iterated in small batches: the cases that matter, one round each, two or three
settings, a run of a minute or two, read before the next change. A flaw shows in
the first batch that holds the case for it. Widen (more settings, more rounds) once
the small batches hold, and run a long sweep once, at the end, as the confirmation.
A sweep of a quarter hour is no debugging tool: it says late what a batch of two
cases says now.

## Debug logging in tests

- `DEBUG=true` output appears in the snapshot markdown files, not the terminal.
- Use targeted logging to trace complex behaviors; clean it up once resolved.

## Test organization

- Co-locate tests with source code or place them in dedicated `tests/` directories.
- Browser tests use Playwright for real browser behavior.
- Node.js tests cover server-side and CLI functionality.
- Integration tests cover cross-package interactions.

## Service worker lifecycle

A test or a measurement of when a worker stops, activates or fails to update
must see what a real browser does. Three things in the usual harness change it
without a warning:

- **Playwright attaches DevTools to every service worker**, and Chromium never
  stops an idle worker with DevTools attached. Anything that waits on a worker
  stopping (activation after `skipWaiting()`, the 30 s idle stop) then never
  happens. Launch Chromium by hand (`chromium.executablePath()` with
  `--headless=new --remote-debugging-port=<port> --user-data-dir=<tmp>`) and
  speak raw CDP to the page target listed by `/json/list`:
  `ServiceWorker.enable` reads worker states without attaching to them,
  `ServiceWorker.stopAllWorkers` puts every worker in a known state.
- **`context.setOffline()` and `page.route()` don't reach the worker script's
  update request.** A failing update is produced by the server: a 404 mode, a
  closed socket, a script that throws.
- **A simulated deploy changes `resources` or `version`.** The cache name of
  `@jsenv/service-worker` is hashed from them, not from `meta` nor the worker
  code: a deploy changing only those installs into the cache the active worker
  serves from.

Desktop Chromium runs the same lifecycle as Chrome Android; a phone (raw CDP
through `adb forward tcp:9222 localabstract:chrome_devtools_remote`, dropped
when the screen sleeps) is for what is Android-specific.
