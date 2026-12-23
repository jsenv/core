# navi: what the docs review turned up (2026-12-23)

Six steps, to take one at a time. Everything was read in the code of 0.32.91;
nothing was tried in a browser. "Ran" marks the few that were executed in node.
Steps 1 to 3 need no decision.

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

- [ ] `createAction(callback, options)` on a callback that already has an action
      drops the options (`src/action/actions.js:1028`). Ran.
- [ ] `defineRouteDefaultTransition("zoom")`: missing from `DIRECTED_TYPES`, so it
      does not get the warning `slide-*` and `cover-*` get
      (`src/nav/route_transition.jsx:1232`).
- [ ] `SplitButton` does not pass on nine of the Picker's popup props
      (`dialogSizeFromAnchor`, `popupAriaLabel`, `lift`…): share one list with the
      Picker (`split_button.jsx:427`).
- [ ] `Picker` does not pass on `themeColor`, `closeByDrag`, `closeQuestion`,
      `ownSignals`: forward them or warn.
- [ ] `aboveModals` on a `Popup` in dialog mode is ignored.
- [ ] `leave` beside `reorder` never fires on a row or a grid: something is always
      the nearest place (`dom/src/interaction/drag/drag_to.js`, `findPlaceInList`).
- [ ] A row reordered without `data-reorder-flow` or `data-drag-axis` cannot follow
      the hand sideways.

## Step 4. Behaviours to decide

- [ ] **`InputDuration` and `TimeSpin` do not run their `action` on a change**,
      where `TimeWheel` does and the JSDoc promises it (`control_hooks.jsx:149`).
      Decide when a typed part counts as a change: at each key, or once left.
- [ ] **`autoFocus={false}`** moves nothing on a `Popover`, and still hands out the
      focus on a `Dialog`. So one `<Popup>` behaves two ways, phone and desktop.
- [ ] **Drag details**: `x`/`y` is a distance in `moving`, a position in the place in
      `land`, a point of the viewport in `carrying`. Rename the distances `dx`/`dy`?
      Breaking, touches 2v2.
- [ ] **An optimistic `reorder`** takes about 15 delicate lines, which 2v2 has twice,
      word for word. Should navi run that transition itself?
- [ ] `stateSignal` accepts `ignoreArrayOrder` and `localStorageRepresentation`,
      documented nowhere: public, or to be removed?

## Step 5. Clean up

- [ ] Delete `src/transition/poc/` (144 KB, imported by nothing).
- [ ] Old notes to delete or sort, yours to judge: `src/notes.md`,
      `src/box/notes.md`, `src/nav/demos/next_prompt.md`,
      `src/state/demos/resource/demo.md`, the roadmap ending the top comment of
      `table.jsx`.
- [ ] The create-then-edit demo contradicts `docs/create_and_edit.md`: drafts
      cleared by hand rather than `weak: true`, `gameId` not constrained in the
      route (the doc's own sample has that one too).

## Step 6. Keep the docs from growing back

`docs/` went from 589 KB (end of September) to 908 KB in three months, a paragraph
per fix. It is at 515 KB after this review.

- [ ] Add the rule to the `knowledge-placement` skill: a fix adds nothing to
      `docs/` unless an app must do something differently, and what it adds
      replaces a sentence rather than following one.
- [ ] JSDoc for the public exports that have none and need it: `setupRoutes`,
      `UITransition`, `Badge`, `MessageBox`, `Details`, `Head`,
      `useKeyboardShortcuts`, the table cells.
- [ ] A second, smaller pass on what this one skipped: internal comments of
      `list.jsx`, the drag detectors, `slide_container.jsx`, and the top-of-file
      comments of `@jsenv/dom`'s drag files.

## Bigger ideas, not planned

- `Picker` repeats about 40 popup props under prefixes that follow no rule. One
  `popup={{ … }}` prop would halve its JSDoc. Breaking.
- `List`'s default `scroller="self"` is not what most call sites want, and the docs
  have to say so. It could be worked out from whether the list has a height.
- `Dialog` and `Popover` carry two copies of about 30 prop descriptions: one shared
  `@typedef`, if editors still show the text on hover.
