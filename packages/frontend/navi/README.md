# @jsenv/navi

A Preact framework for building web applications: layout and text, state, async data, routing, controls and forms, popups and gestures. Every export can be used on its own, but they are designed to work together, and an app gets the most out of navi by reaching for its primitive whenever one exists.

> navi is not at 1.0: breaking changes are made freely, without a migration guide. Pin the version you install.

- [Installation](#installation)
- [A first app](#a-first-app)
- [What navi provides](#what-navi-provides)
- [Documentation](#documentation)

## Installation

```console
npm install @jsenv/navi preact @preact/signals
```

- `preact` 11 and `@preact/signals` 2 are peer dependencies: the app and navi must share one copy of each.
- Examples are written in JSX, which your tooling has to compile. With jsenv, that is [@jsenv/plugin-preact](https://github.com/jsenv/core/blob/main/docs/users/plugins/plugins.md#preact).
- navi's CSS is written for current browsers (Chrome 123 and its contemporaries). What happens below that is in [docs/css_architecture.md](./docs/css_architecture.md#browser-support-navis-css-and-your-target).

## A first app

Two pages: a list of games, and a form adding one.

```jsx
import {
  Box,
  Button,
  ErrorBoundary,
  Field,
  Form,
  Input,
  Label,
  Link,
  List,
  Loading,
  resource,
  Route,
  route,
  routeAction,
  setupRoutes,
  Text,
  Title,
  useAsyncData,
} from "@jsenv/navi";
import { render } from "preact";

// The addresses of the app
const GAMES_ROUTE = route("/");
const NEW_GAME_ROUTE = route("/games/new");
setupRoutes([GAMES_ROUTE, NEW_GAME_ROUTE]);

// The data: one callback per REST verb
const fetchJson = async (url, options) => {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`${response.status} on ${url}`);
  }
  return response.json();
};
const GAME = resource("game", {
  GET_MANY: () => fetchJson("/api/games"),
  POST: (game) =>
    fetchJson("/api/games", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(game),
    }),
});
// Being on the page is what loads the games
const GAMES = routeAction(GAMES_ROUTE, GAME.GET_MANY, () => true);

const GamesPage = () => {
  const [games] = useAsyncData(GAMES);
  return (
    <Box flex="y" spacing="m">
      <Title>Games</Title>
      <List>
        <List.Items
          items={games}
          renderItem={(game) => <List.Item id={game.id}>{game.name}</List.Item>}
        />
      </List>
      <Link route={NEW_GAME_ROUTE}>New game</Link>
    </Box>
  );
};

const NewGamePage = () => (
  <Form
    action={async (values) => {
      await GAME.POST(values);
      GAMES_ROUTE.navTo();
    }}
  >
    <Box flex="y" spacing="m">
      <Title>New game</Title>
      <Field vertical>
        <Label>Name</Label>
        <Input name="name" required />
      </Field>
      <Button type="submit" cta>
        Create
      </Button>
    </Box>
  </Form>
);

// The first branch that matches is rendered: the most precise goes first
const App = () => (
  <Route>
    <ErrorBoundary fallback={({ error }) => <Text>{error.message}</Text>}>
      <Loading fallback={<Text>Loading…</Text>}>
        <Route route={NEW_GAME_ROUTE} element={NewGamePage} />
        <Route route={GAMES_ROUTE} element={GamesPage} />
      </Loading>
    </ErrorBoundary>
  </Route>
);

render(<App />, document.querySelector("#root"));
```

What is not in this code is the point:

- The form holds no state and has no `onChange`: it reads its fields when it sends, and an empty name is refused next to the field.
- While the request is out the button is busy; if it fails, the error is shown on it and what was typed is still there.
- Nothing refetches the list after the creation: the `POST` reruns the `GET_MANY`.

## What navi provides

### Layout

**`Box`** is the main layout primitive. It wraps CSS Flexbox with a friendlier API: `flex` for horizontal layout, `flex="y"` for vertical (the axis things line up on, rather than guessing what `flex-direction: column` does visually). Supports `grid`, `inline`, alignment via `alignX`/`alignY`, and spacing props.

`FixedBar` pins a strip to an edge of the window and gives the space back to the content, clearing the notch and the virtual keyboard (see [docs/safe_area.md](./docs/safe_area.md)). `SlideContainer` holds slides that replace one another in one box, dragged or bound to the URL. `CardLayout`, `StepList` and `Separator` cover the rest of a screen's usual shapes.

Components are styled from `@layer navi` and `--navi-*` tokens, so an app theme and a plain CSS rule win without a fight. See [docs/css_architecture.md](./docs/css_architecture.md).

### Text & i18n

**`Text`** and related components (`Title`, `Paragraph`, `Code`, `Caption`) handle typography consistently across the app — including the parts of a line that are not text: icons, counts, truncation (`maxLines`), skeletons, and where a line may break. Values have components of their own: `Time`, `TimeRange`, `Quantity`, `Unit`, `Meter`, `Badge`, `BadgeList`, and `BadgeCount` for a count beside a word. `VisuallyHidden` holds words a screen reader reads and the page does not show. See [docs/typography.md](./docs/typography.md).

Icons are a piece that is often missing or painful in web projects. The `Icon` component makes icons behave like text — they scale with font size, inherit color, and align naturally in any layout. No sizing hacks, no SVG wrangling.

`interpolateText`/`Interpolate` keep a sentence containing values readable as one string, and `createI18n` gives the app a single place holding its wording — worth it even with one language. `naviI18n` is where navi's own texts (validation messages, button labels, relative time) can be overridden or translated. The `format*` helpers write dates, times, durations and numbers for the user's language. See [docs/i18n.md](./docs/i18n.md).

### State

`stateSignal` is a signal that knows more about its value: a type, a default (possibly another signal), constraints such as `oneOf` or `min`/`max`, and where it lives — memory, `localStorage` (`persists`), or the URL when a route binds it.

State navi shows is bound, not copied back by a callback: a control, a popup, a tab row take a `signal` and read and write it themselves. See [docs/state_binding.md](./docs/state_binding.md).

### Actions

Actions are async operations with a lifecycle — idle, running, completed, failed, aborted. You can declare actions that run when navigating to a route, and any component can subscribe to them via `useAsyncData` to reflect what is happening: loading states, results, errors. No manual wiring. See [docs/actions.md](./docs/actions.md), and [docs/data_states.md](./docs/data_states.md) for drawing a skeleton, a result and an error from the same action.

Code loaded on demand is the same thing: a page's `import()` is a route action, started with the page's data on the url change and prefetched when a link to it is hovered or focused; a component inside a page that stays reads its own with `useAsyncData(() => import(…))`. One wait, one failure, no lazy-shaped API. See [docs/dynamic_import.md](./docs/dynamic_import.md).

Errors are kept in two kinds — a request refused versus a bug — each shown in its own place; `ErrorBoundary` and `Loading` are the boundaries. See [docs/error_handling.md](./docs/error_handling.md).

### REST state

`resource()` turns a REST endpoint into a reactive store: one action per verb, a
shared signal store every component reads from, and automatic invalidation
between related actions. Parent/child relations are first-class — `.one`,
`.many`, `.scopedOne`, `.scopedMany` model a backend sub-resource such as
`/games/:id/candidates` rather than leaving you to hand-roll it. With `persist`,
the last answer is drawn again right after a reload, before the network
answers. See [docs/resource.md](./docs/resource.md).

`setNetworkPolicy` decides whether a request may go out at all — offline, or
any reason the app has: writes are held, reads answered from the store or let
through, and the controls bound to them say why. See
[docs/network_policy.md](./docs/network_policy.md).

### Routing

`route()` declares an address, `setupRoutes()` gathers them, and `<Route>` renders the page that matches. Routing is signal-based: URL state — including search params — can be bound to signals with two-way synchronization. Change a signal, the URL updates. Navigate to a URL, the signals update. Search params can also be validated and typed, so you always work with the right shape of data.

Routes are flexible: you can create route groups to share logic, state, or UI across multiple routes. Nested routing is supported, and the structure naturally maps to how your application is organized. `routeFallback()` names the not-found page.

`Link` knows whether it points where the user is, and `Nav` turns links into a tab row whose indicator travels from tab to tab. A link lands on an element by its fragment (`#id`): navi waits for the element to render, scrolls to it and marks it (`:target`, `data-url-target`). `Binder` draws tabs and their page as one shape. `RouteTravel` lets a thumb drag from one URL to the next without ever mounting a route that does not match. See [docs/navigation.md](./docs/navigation.md).

### Fields & Forms

Field components (`Input` of every type, checkbox and radio included, `Select`, `Textarea`, `Picker`, …) hold their own value. Inside a `Form` they need nothing wired: the form reads them when it sends, through the same action system, and sends nothing when nothing changed. When the app needs a value, a `signal` binds it both ways. An `action` runs what a change must cause when that can fail or take time; it is one option, not the way a field is wired. See [docs/control_value.md](./docs/control_value.md) and [docs/form_changed.md](./docs/form_changed.md).

`Picker` is a control whose value is chosen in a popup: a list of options, a confirmation, or several controls composing one object value. Its trigger wears the wait and the error of what the choice runs. See [docs/control_object.md](./docs/control_object.md).

Validation goes beyond native browser constraints: custom rules, a message placed next to what it is about, and a validity known at every keystroke while the message waits for a send — nobody is told off before they finished typing. See [docs/field_validation.md](./docs/field_validation.md).

Some values are moved rather than typed: `Spin` goes one step at a time, `Wheel` is the scroll picker of a phone, and both have ready-made versions for times (`TimeSpin`, `TimeWheel`, …).

`Button` runs an `action` or a `command`, and shows the wait and the failure of what it ran.

`Group` makes several controls read as one framed object (see [docs/group.md](./docs/group.md)), `Editable` edits a value in place, exactly where it is written.

Creating something, then editing it, puts all of this together: see [docs/create_and_edit.md](./docs/create_and_edit.md).

### List

`List` shows a collection: items that can be selected, searched (`createSearch`), grouped and separated, with a skeleton while the first answer is out and the error in its place when it fails. Thousands of items render through `<List.Items>` and a render window, and a list remembers where it was scrolled when the user comes back. See [docs/scroll.md](./docs/scroll.md), [docs/list_refresh.md](./docs/list_refresh.md) and [docs/list_action.md](./docs/list_action.md).

### Table

A `Table` for spreadsheet-like screens: columns reordered by drag, columns and rows resized, sticky leading rows and columns, and cell, row and column selection with keyboard shortcuts. See [docs/table.md](./docs/table.md).

### Popups

`Dialog`, `Popover` and `SidePanel` own whether they are open; what varies is the trigger: a button (`command` + `commandFor`), a gesture, a piece of application state. See [docs/popup_open.md](./docs/popup_open.md).

- `Dialog` docks to an edge on a small touch screen, where it is pushed back out by hand. See [docs/dialog_shape.md](./docs/dialog_shape.md).
- `animation="lifting"` brings the card that was pressed to the front. See [docs/popup_lift.md](./docs/popup_lift.md).
- `PopupGroup` holds popups that hand over to each other in one press, such as a menu bar. See [docs/popup_backdrop.md](./docs/popup_backdrop.md).
- `BottomSheet` stays in the page: a strip under a map when collapsed, resting wherever a finger lets it go when open.
- `Expandable` opens in place, pushing the content below; several sharing one `signal` are an accordion.
- `createSlot` renders content declared in one place at another: one `SidePanel` for a whole board.

What is drawn over what follows the DOM order first: see [docs/z_index.md](./docs/z_index.md).

A callout (`openCallout`) points at an element to say something about it — a validation message, a refused press.

### Transitions

A navigation can be animated as a relation the user reads as a map: `defineRouteTransition` declares how one page gives way to another (a slide, a cover), and the browser's back button plays it the other way. See [docs/route_transitions.md](./docs/route_transitions.md), and [docs/view_transitions.md](./docs/view_transitions.md) before starting a view transition of your own.

`UITransition` animates a change inside a box — one content replacing another, or a loading state giving way to the result — while the box resizes from one to the other.

### Gestures

A gesture is named, not read by hand: the `interactions` prop, available on every component, answers swipes, holds, double clicks and keyboard shortcuts with an action. Elements are carried with `move`, `reorder`, `land`, `toss` and `leave`, and a surface is panned and zoomed with `pan`/`zoom`. Touch, mouse and pen share one model of who owns a press. See [docs/interactions.md](./docs/interactions.md), [docs/drag_interactions.md](./docs/drag_interactions.md), [docs/pan_zoom.md](./docs/pan_zoom.md) and [docs/drag_to_travel.md](./docs/drag_to_travel.md). What a mobile browser does with a finger, none of which shows with a mouse, is in [docs/mobile_touch.md](./docs/mobile_touch.md).

Who holds the keyboard, and whether a focus ring shows, is decided in one place for every component. See [docs/autofocus.md](./docs/autofocus.md).

## Documentation

- [docs/](./docs/) holds the reasoning behind each area: what a mechanism is for, what it costs, what not to write by hand beside it. [docs/AI_INSTRUCTIONS.md](./docs/AI_INSTRUCTIONS.md) lists every doc with the moment to read it.
- Props are described by the JSDoc of each export: hover it in your editor.
- Each component has a demo page in the [repository](https://github.com/jsenv/core/tree/main/packages/frontend/navi/src), as `*_demo.html` files.
- To select elements in a test, see [docs/testid.md](./docs/testid.md).

---

Named after Navi, the fairy guide from Zelda.
