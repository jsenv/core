---
name: dependency-updates
description: How npm dependencies are updated in this monorepo, and how a dependency bump affects our own packages' versions. Use when updating npm dependencies. The sync commands and publishing are in the publish skill.
---

## Updating dependencies — the steps, in order

1. Run `npm outdated` and update everything it lists — including major versions,
   that's expected and fine here — **except `eslint`/`babel` and their plugins**
   (see below).
2. While doing so, bump the patch version of any of our own packages whose real
   dependency (not devDependency) changed — see "Bumping a package's own
   version" below.
3. Sync the step 2 bumps and make `node_modules` follow them, as
   [the publish skill, step 2](../publish/SKILL.md#2-sync-versions) describes:
   `monorepo:sync_versions`, delete the stale `@jsenv/*` copies, `npm install`.
   The working tree must still build once the update is applied. A bump left
   unsynced leaves its dependents pinning the previous version, `npm install`
   downloads that published copy, and under `--conditions=dev:jsenv` it points
   at a `src/` it does not ship: `npm run build` fails with
   `ERR_MODULE_NOT_FOUND`. The sync cascades patch bumps to every package that
   pins a bumped one; that is expected, list them in the hand-off.
4. **Stop here and hand off to the human.** Don't run builds or the test suite
   yourself at this point — say the updates are applied and ask them to review
   the diff and verify things still work (builds, some or all tests) before
   going further. Also flag explicitly that `eslint`/`babel` were _not_
   auto-updated: bringing those forward is its own dedicated, longer task (their
   plugin ecosystems usually aren't ready yet, so it has a good chance of not
   working outright) — not something to fold into a routine dependency bump.

**`preact`: navi reads one of its internals.** A component's flags and the
one saying a render is owed (`COMPONENT_DIRTY` in
`packages/frontend/navi/src/nav/rendering_hold.js`). On a preact bump, check
what the comment above that constant lists still holds in the new version, and
mention the check in the hand-off.

**Exception: `eslint`/`babel` and their plugins.** These tend to ship large breaking changes, and their plugin ecosystems typically lag behind a new major by weeks or months. Wait until the plugins you actually use are compatible before upgrading these.

## Bumping a package's own version

If a package's dependency got bumped to a newer version, bump that package's own patch version too. Not needed if it was only a devDependency.

## Syncing and publishing

Syncing is part of a dependency update (step 3), since an unsynced bump breaks
the dev setup. Its commands and the cascade are written once, in
[the publish skill](../publish/SKILL.md). Publishing belongs to the release
flow, in the same skill.

## Why there's no package-lock.json

A committed lockfile breaks in some environments — notably GitHub Actions on Linux ending up with the wrong platform-specific deps. The usual culprits are `rollup` and `lightningcss`, which ship OS-specific compiled binaries; npm doesn't currently handle that well across platforms in a shared lockfile. Versions are pinned directly in each package's `package.json` instead.
