# @jsenv/navi — context for AI assistants

This file gives context for using `@jsenv/navi` as intended, whether you read
the source or the built `dist/jsenv_navi.js` (e.g. inside
`node_modules/@jsenv/navi/`).

`dist/jsenv_navi.js` is navi's actual source, bundled — not an opaque blob. The
JSDoc on functions and exports is kept and carries real information; what
bundling loses is only file-level comments and comments attached to an
import/re-export statement.

## Where the answer to "how do I use X" is

There is deliberately **no per-export reference page**, and there never will
be: a page per component drifts from the code the day after it is written. Each
source of knowledge has one job:

- **These `docs/*.md` files** — decisions, concepts and invariants: what a
  mechanism is for, what it costs, what not to hand-write beside it — what a
  signature cannot say. Read the relevant one BEFORE writing code in its area;
  they are listed below.
- **JSDoc on an export** (`@type`, `@param`) — what a prop means and accepts. A
  hint at the call site, not exhaustive: the props that flow through to `Box`,
  the interplay between two props, what a component composes are not repeated
  there.
- **The built code, `dist/jsenv_navi.js`** — the exhaustive truth about the API,
  JSDoc included, always under `node_modules/@jsenv/navi/`. When a signature, a
  default or an accepted value is what you need, read it there rather than
  guessing. The formatters navi re-exports from `@jsenv/humanize` (`format*`,
  `createI18n`, `interpolateText`) are a re-export there: their JSDoc is in
  `node_modules/@jsenv/humanize/dist/browser/jsenv_humanize_browser.js`.
- **Sources, demos and tests** — how an export is really used:
  `src/**/demos/*_demo.html` exercise one component per page, prop by prop. They
  are not published to npm, so they live only in the repo
  (https://github.com/jsenv/core/tree/main/packages/frontend/navi); a project
  that wants an AI to work with navi seriously keeps a local clone beside it.

So when the JSDoc did not answer: read the built export, then find a demo using
it. Write what you learned into a `docs/*.md` only if it is a decision or an
invariant — never as a reference page for one component.

## Library, but also a framework

Every export is usable on its own — just `stateSignal`, just `Table`. But navi
also provides the primitives most apps otherwise reinvent inconsistently:
routing, the async data lifecycle, CSS layering and tokens, focus and keyboard
handling, and more. When navi has a primitive for what you are building, prefer
it over a custom one, even when the custom one would be quicker to write for this
one case: the value of navi as a framework is the consistency across the app,
not any single call site.

## The docs, and when to read each

One entry per file: what it decides, and the moment to open it. `README.md`
(package root) names what navi provides, area by area: start there when unsure
which export solves a problem.

### Routing and movement

- `navigation.md`: the position of the user belongs in the URL; routes, pages
  and frames, search params, `navBack`/`navBackTo`, where a navigation lands, a
  layer over the screen in the address. Before any routing code.
- `route_transitions.md`: a transition states a relation between two pages;
  `RouteTravel` or a transition on a pair, fixed bars, the cost. Before animating
  a navigation, and before believing a symptom that only appears once a pair is
  animated.
- `view_transitions.md`: what the browser does to any view transition. Before
  `document.startViewTransition`, a value on `:root` for a movement, or a
  `clip-path` in a page that transitions.
- `drag_to_travel.md`: a hand pushing a screen aside, and who owns a press
  several boxes want. Before putting anything that reads the pointer inside a
  box that travels.

### Data

- `actions.md`: calling versus binding, reading is not running, what stays on
  screen until the answer. Before running an action from a component, or putting
  a `Button` with an `action` inside a popup.
- `resource.md`: `resource()` and its relations, `GET_RANGE`, `withParams()`,
  `persist`, `keepPageOnScreen`, `carries`. Before writing a resource or caching
  a response yourself.
- `data_states.md`: `data`, `loading` and `error` are three questions. Before
  drawing a skeleton on `!data` or hiding content because `error` is set.
- `list_refresh.md`: what a write sends back, `rerunOn`, coming back to a list.
  Before adding verbs to `rerunOn` or remounting a list to refresh it.
- `list_action.md`: where the `action` lives decides who waits. Before
  `<List readOnly={pending}>` or a second spinner beside a control's own.
- `error_handling.md`: a refusal versus a bug, and where each is shown. Before
  displaying an error by hand or writing a boundary.
- `network_policy.md`: `setNetworkPolicy`, writes held and reads answered from
  the store. Before guarding requests in the app's own request layer.
- `dynamic_import.md`: code arrives like data; no `lazy()`. Before an `import()`
  in a component or a page.

### Controls and forms

- `state_binding.md`: state navi shows is bound with `signal`, not copied back.
  Before any handler whose body only assigns state.
- `control_value.md`: who holds a control's value, `defaultValue`,
  `--navi-update`, what a checkbox is worth. Before wiring a value with `value` +
  `uiAction`.
- `control_object.md`: one value made of several controls (`ControlGroup`,
  `Form`, `<Picker type="object">`). Before putting anything in a picker popup or
  lazy-mounting anything that holds named controls.
- `group.md`: `<Group>`, several controls or rows reading as one framed object. Before
  negative margins, `border-radius: 0` or a line between two rows by hand.
- `form_changed.md`: a form sends nothing when nothing changed. Before
  `canSendWhileUnchanged`, and before a control inside a group whose value it has
  no business joining.
- `field_validation.md`: constraints as props, guards, what belongs to
  @jsenv/validity. Before writing a constraint.
- `create_and_edit.md`: the create/edit loop assembled. Before writing a create
  or edit screen.

### Tables

- `table.md`: the table holds no state, ids are the identity, what a selection
  contains, editing, `<Tbody rows>` drawing only the rows on screen. Before a
  `Table`, and before reading or writing a selection value.

### Popups

- `popup_open.md`: a popup owns its open state; opening, closing, its name, a
  popup that loads data. Before passing `open`, calling `triggerNaviCommand`, or
  writing a close button or a sheet's grip bar.
- `popup_backdrop.md`: a wall or not, what an outside press does, `PopupGroup`,
  the browser's `theme-color`. Before CSS for a backdrop or making a popup's
  neighbours pressable.
- `popup_lift.md`: `animation="lifting"`, the pressed card brought to the front.
  Before using it on a `Dialog` or a `Picker`.
- `dialog_shape.md`: bounds rather than a width, the docked sheet, and
  `BottomSheet` for a sheet that stays in the page. Before writing CSS to make a
  dialog fit, or a list that collapses under a map.
- `autofocus.md`: who receives the keyboard, when a ring shows, `moveFocusTo`.
  Before calling `element.focus()` or cancelling a `mousedown` around a popup.

### Gestures

- `interactions.md`: the `interactions` prop (swipes, holds, taps, keys) and
  `selfInteractions`. Before a `pointerdown` listener of your own or stopping
  propagation to keep a popup shut.
- `drag_interactions.md`: an element carried (`move`, `reorder`, `land`, `toss`,
  `leave`). Before moving anything with the pointer.
- `pan_zoom.md`: a surface under the hand, `pan` and `zoom`.
- `mobile_touch.md`: what Chrome and Safari do with a finger, measured. Before
  concluding a gesture works because it works with a mouse.

### Layout, CSS and text

- `css_architecture.md`: navi wins by default, props first, tokens, what a popup
  inherits from its opener, `import.meta.css` and the cost of a `${}`. Before
  overriding a component style or writing `import.meta.css`.
- `safe_area.md`: the app's rectangle, fixed bars, the notch, the virtual
  keyboard, a document wider than the screen. Before hand-writing an offset to
  clear a `FixedBar`.
- `scroll.md`: where scrolling happens, a `List`'s `scroller`, a list or a box
  that comes back, many items (`<List.Items>`), many sections (`<Box mount>`),
  an edge that fades where there is more (`edgeFade`).
  Before writing CSS to make something scroll, and before rendering a collection
  as `<List.Item>` children.
- `z_index.md`: DOM order first, navi's bands, `aboveModals`. Before writing a
  `z-index` or showing anything over a dialog.
- `typography.md`: text is a component, `maxLines` is the one truncation, one
  line height, `BadgeList`. Before an overflowing label or touching a
  `line-height`.
- `i18n.md`: one sentence, the app's texts, navi's own, and which helper writes a
  number, a day or a time. Before writing any of them on screen.
- `testid.md`: role and accessible name first, where `data-testid` lands. Before
  a selector in a test.

## Key concepts to know before guessing an API

- **Routing is signal-based**: URL state, search params included, two-way syncs
  with signals. Don't build parallel state for what a route or query signal
  already tracks.
- **A link lands on an element by its fragment**: give the element an `id` and
  link to `#id` — never a search param plus `scrollIntoView` in an effect.
- **Actions** model async operations with a lifecycle (idle, running, completed,
  failed, aborted). Components read an action's state with `useAsyncData`, not
  hand-tracked loading/error booleans. Reading does not run it: a `routeAction`,
  a control's `action`, or `useAsyncData(action, { run: true })` starts it.
- **REST state is modelled with `resource()`**, and parent/child relations with
  `.one` / `.many` / `.scopedOne` / `.scopedMany` — never a backend sub-resource
  (`/games/:id/candidates`) encoded as an `op`/`type` discriminator inside one
  verb's callback. Searching a collection is that collection's `GET_MANY` with
  one more param.
- **`Box`** is the element every component is drawn with: `flex` (side by side),
  `flex="y"` (stacked), `grid`, `inline`, `alignX`/`alignY`, `spacing` for the gap
  (there is no `gap` prop), sizes from the `"xxs"`…`"xxl"` scale. Prefer it over
  raw CSS for layout.
- **A control holds its own value.** `Input` (checkbox and radio are
  `<Input type="checkbox">`/`<Input type="radio">`; there is no `Checkbox`),
  `Select`, `Picker` and the others work with nothing wired: inside a `Form`, the
  form reads them when it sends. When the app needs the value, bind it with
  `signal`. A checkbox is HTML's (`"on"` or its `value`, `undefined` unchecked);
  a yes/no is `<Input type="checkbox" boolean>`, `true` or `false`. `action`
  reacts to a change that can fail or take time; it is not how a control is
  wired. Never `onChange` + manual state.
- **A gesture is named, not read by hand**: `interactions={{ swipe_right: … }}`
  on any `Box`, so on any component — never a `pointerdown` listener of your own.
- **Texts**: a user-visible sentence containing a value is one template with
  `[placeholder]`s (`interpolateText` / `<Interpolate>`), not JSX fragments or
  concatenations. Beyond a handful of texts, the app declares them in its own
  `createI18n()` instance, the English text as the key; navi's `naviI18n` uses
  opaque keys, and application texts never go into it.
- **View transitions**: navi components animate their own changes and never
  decide for the whole document. What an app starting its own transition has to
  know is `view_transitions.md`.
