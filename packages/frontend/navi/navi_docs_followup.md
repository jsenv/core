# navi: what the docs review turned up (2026-12-23)

Seven steps, to take one at a time. Everything was read in the code of 0.32.91;
nothing was tried in a browser. "Ran" marks the few that were executed in node.

## Step 1. Table: three bugs, one pass

- [x] **A cell given a `backgroundColor` is painted as selected**, and
      `selfAlignX="end"` centres. Operator precedence:
      `backgroundColor || containSelectedCell ? … : …`
      (`src/control/table/table.jsx:614`, `:638`, `:639`).
- [x] **Selection misreads ids containing "-"** (a uuid): written
      `cell:col-row`, read back with `split("-")`
      (`src/control/table/selection/table_selection.js:56`). Ran.
- [x] `<Col selfAlignX>` and `<Tr backgroundColor>` are read by the cell but never
      registered, so they do nothing.
- [ ] Optional, same file: the cells' colors are literals (`#F8F8F8`, `white`), so
      a table stays light in dark mode. Move them to `--table-*` tokens.

## Step 2. Small fixes

- [x] `<Popup scrollCapture="dialog">` also captures in popover mode:
      `scrollCapture === "dialog" || scrollCapture` (`src/layout/popup.jsx:202`,
      `:218`).
- [x] `error={true}` on `List`, `List.Item` and `Picker` says "Something went
      wrong." in English whatever the language: no i18n key (`list.jsx:1774`,
      `:7490`, `picker.jsx:1792`).
- [x] `MessageBox`: its default `padding="sm"` is no size of the scale; its role is
      `alert` for a success, where a callout says `status`; its close button has no
      accessible name (`src/text/message_box.jsx`).
- [x] `aria-keyshortcuts`: Option is written `altgraph` (should be `Alt`), `ctrl`
      should be `Control` (`src/keyboard/aria_key_shortcuts.js:42`).
- [x] `useKeyboardShortcuts` reinstalls its listener on every render: its effect
      depends on an array built in the render (`keyboard_shortcuts.js:171`). That
      reinstall is also what keeps the handlers fresh, so read them through a ref.
- [x] `@jsenv/validity` README, line 194: "the front may be laxer than the back,
      never stricter" contradicts its own lines 36-39.

## Step 3. Props ignored in silence: say it in dev

- [x] `createAction(callback, options)` on a callback that already has an action warns,
      naming the options it drops.
- [x] `defineRouteDefaultTransition("zoom")` warns as `slide-*` and `cover-*` do.
- [x] `SplitButton` passes on every popup prop of the Picker, from one list
      (`isPickerPopupProp`, `src/layout/popup_shared.js`).
- [x] `Picker` takes `themeColor`, `closeByDrag`, `closeQuestion` and `ownSignals`.
- [x] `aboveModals` on a `Popup` in dialog mode warns.
- [x] `leave` beside `reorder` on a row or a grid warns: it can never answer.
- [x] A `reorder` whose items stand side by side while the copy only walks `y` warns.

## Step 4. Behaviours to decide

Done. The 2v2 and odmira edits need the first navi release after 0.32.93.

- [x] **`InputDuration` and `TimeSpin` run their `action` on a change**: a step (chevron,
      arrow, paste) at once, what is typed at Enter or once the keyboard leaves the
      whole group (`src/control/typed_group_action.js`).
- [x] **`autoFocus={false}`** on a `Dialog`: left as is. The browser moves the focus
      when it shows a `<dialog>`, and a modal leaves nothing outside to keep it on. Said in
      the JSDoc and `docs/autofocus.md`.
- [x] **Drag details**: distances are `dx`/`dy`, `pan` included; `x`/`y` are positions.
      2v2 and odmira updated, sncf uses none.
- [x] **An optimistic `reorder`** is answered inside a transition navi starts. The two
      copies in 2v2 are gone.
- [x] `stateSignal`'s `ignoreArrayOrder` and `localStorageRepresentation` are public
      and documented; dates kept as `"number"` are now read back.

## Step 5. Clean up

- [x] `src/transition/poc/` deleted.
- [x] The four old notes and the roadmap ending the top comment of `table.jsx`
      deleted.
- [x] The create-then-edit demo and `docs/create_and_edit.md` agree: `weak` drafts,
      `gameId` constrained in both.

## Step 6. Keep the docs from growing back

- [x] The rule is in the `knowledge-placement` skill.
- [x] JSDoc for the public exports that had none. Writing it found three dead things,
      fixed: the arrow keys and the `action` of `Details`, the `action` and the
      `onStart`/`onEnd`… of a `useKeyboardShortcuts` shortcut, the `duration` of
      `UITransition`.
- [x] A second pass on what this one skipped: internal comments of `list.jsx`,
      `slide_container.jsx`, the interactions, and the top-of-file comments of
      `@jsenv/dom`'s drag files.

## Step 7. Bugs the comment pass came across

All fixed. In `@jsenv/dom`:

- [x] **Resizing a set of `<details>` by its handle gets no distance**:
      `src/size/flex_details_set.js` reads `gesture.yMove`, which no longer exists
      (`gesture.layout.yDelta`).
- [x] **A carry whose element left the page during the hold throws and leaves the
      item hidden**: `startDragToCarryCopy` (`drag_to.js`) reads
      `dragGesture.gestureInfo` where `grabViaPointer` may answer `null`, after the
      copy is made and the item marked `navi-drag-clone-source`.
- [x] **A right click on a resize handle leaves `data-active` on it**
      (`drag_to_resize_gesture.js`), for the same `null`.
- [x] `validateConstraints` (`drag_constraint.js`) reads names it is not given: none
      of its warnings about bounds can fire.
- [x] `constraint_feedback_line.js` tests `!== null` on a scroll event's `clientX`,
      which is `undefined`: the line is placed at `NaN`.
- [x] `drop_target_detection.js` looks a `<tr>` up in `targetElements` where the
      `<col>` branch uses `intersectingTargets`: its index can be `-1`.
- [x] JSDoc that says something else than the code: `stickyFrontiers` and `"manual"`
      in `drag_to.js`, `targetColElements` in `drop_target_detection.js`.

In `SlideContainer`:

- [x] **On a map with a hole, a write of the signal can be refused though nothing is
      locked** (`reachableTowards`): the walk goes along x first and stops at the
      hole. On `["pick edit", "create"]`, `create` to `edit` is put back to `create`.
- [x] **Home/End, and arrows on a shared axis, can travel twice**: pressed in a
      container inside another, the key is answered by both.
- [x] `--navi-first`, `--navi-last`, `--navi-next` and `--navi-previous` are not in
      `WAY_OUT_SELECTOR` (coming back to a slide focuses the button that left it),
      and the `value` they carry never reaches `useSlideValue`.
- [x] An `onCurrentChange` whose promise rejects: the slide stays on the new area, the
      signal is never written.

In `interactions`:

- [x] An optimistic `reorder` whose request was prevented counts as a success: the
      item stays drawn at its new place. `land` handles that case.

In `List`:

- [x] **`List.Items` whose items have a number for id**: `captureScrollAnchor` and
      `roomById` compare that number with the text read from the DOM. Nothing is held
      still when items land above, `onScrolledChange` is never called, and measured
      sizes are never found again.
- [x] `lockSize` stayed locked on a fractional size, the
      browser rounding the `minWidth` it is compared with.

## Bigger ideas, not planned

- `Picker` repeats about 40 popup props under prefixes that follow no rule. One
  `popup={{ … }}` prop would halve its JSDoc. Breaking.
- `List`'s default `scroller="self"` is not what most call sites want, and the docs
  have to say so. It could be worked out from whether the list has a height.
- `Dialog` and `Popover` carry two copies of about 30 prop descriptions: one shared
  `@typedef`, if editors still show the text on hover.
