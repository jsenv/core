# Creating a resource, then editing it

The loop almost every application has: a screen that creates something, the page of
the thing just created, and a screen that edits it. The trap is that **the two
screens look like the same form and are not the same thing**: one holds a draft the
person is writing, the other a resource the server owns.

Working example:
`src/control/demos/integration/create_then_edit/create_then_edit.html`.

- [What the loop owes the person](#what-the-loop-owes-the-person)
- [The routes](#the-routes)
- [The resource](#the-resource)
- [Two screens, two states](#two-screens-two-states)
- [The edit screen opens before its values](#the-edit-screen-opens-before-its-values)
- [A field that picks from a list too big to load](#a-field-that-picks-from-a-list-too-big-to-load)
- [Where each screen goes next](#where-each-screen-goes-next)
- [After a write: what goes back to the network](#after-a-write-what-goes-back-to-the-network)
- [Movement between them](#movement-between-them)
- [The same loop in a dialog](#the-same-loop-in-a-dialog)

## What the loop owes the person

- **Creating lands on what was created**, not on the list where they would have to
  find it.
- **A draft is theirs until it is sent, and not a minute longer.** It survives a
  reload, and is gone the next time "create" is opened.
- **Saving goes back to the thing, and so does a press that had nothing to send.**
- **Cancelling puts back what the server says.** The shape below does it for free: the
  screen is thrown away. Half an hour of work deserves a confirmation.
- **What was written shows up everywhere at once** (see
  [after a write](#after-a-write-what-goes-back-to-the-network)).
- **A failure is shown where the thing was asked for**, with what was typed still
  there.
- **Every screen is a url.**

## The routes

```js
const HOME_ROUTE = route("/");
const NEW_GAME_ROUTE = route("/games/new", {
  searchParams: {
    name: draftNameSignal,
    level: draftLevelSignal,
    players: draftPlayersSignal,
    place: draftPlaceSignal,
  },
});
const gameIdParams = { gameId: /^\d+$/ }; // "new" is not an id
const GAME_ROUTE = route("/games/:gameId", { params: gameIdParams });
const EDIT_GAME_ROUTE = route("/games/:gameId/edit", { params: gameIdParams });
setupRoutes([HOME_ROUTE, NEW_GAME_ROUTE, GAME_ROUTE, EDIT_GAME_ROUTE]);
```

The create screen declares its fields as **search params**: a draft that survives a
reload and travels in a link. The edit screen declares none: its values belong to the
resource.

The constrained param keeps `/games/new` from being a `/games/:gameId`
([navigation.md](./navigation.md#which-values-a-param-accepts)). Among the branches,
the first that matches wins, so write them from the most precise to the widest:

```jsx
<Route>
  <Route route={EDIT_GAME_ROUTE} element={EditGamePage} />
  <Route route={NEW_GAME_ROUTE} element={NewGamePage} />
  <Route route={GAME_ROUTE} element={GamePage} />
  <Route route={HOME_ROUTE} element={HomePage} />
</Route>
```

The game is loaded for both of its pages:

```js
const GAME_OF_ROUTE = routeAction(
  [GAME_ROUTE, EDIT_GAME_ROUTE],
  GAME.GET,
  () => {
    const gameId =
      GAME_ROUTE.paramsSignal.value.gameId ||
      EDIT_GAME_ROUTE.paramsSignal.value.gameId;
    return gameId ? { id: gameId } : null;
  },
);
```

## The resource

Declare the REST callbacks once ([resource.md](./resource.md)). The detail page then
shows the new name as soon as the PUT answers, with nobody reloading anything:

```js
const GAME = resource("game", {
  GET: ({ id }) => api.readGame(id),
  GET_MANY: () => api.readGames(),
  POST: (values) => api.createGame(values),
  PUT: ({ id, ...values }) => api.updateGame(id, values),
});
```

Reading an action does not start it: the route does, through `routeAction`
([actions.md](./actions.md#reading-an-action)). Handle the error on the page
(`{ loading: true, error: true }` returns `[data, loading, error]`) or hand it to an
`<ErrorBoundary>` ([error_handling.md](./error_handling.md)).

## Two screens, two states

- The **create** screen holds a **draft**, not saved anywhere. It belongs in the url
  (`searchParams`).
- The **edit** screen holds **what the server has**, and proposes changes to it: state
  of its own, alive as long as the screen is.

So the fields are written once, and each screen hands them its own signals:

```jsx
const GameFormFields = ({ nameSignal, levelSignal, loading }) => (
  <>
    <Input name="name" signal={nameSignal} loading={loading} required />
    <Select name="level" signal={levelSignal} loading={loading}>
      …
    </Select>
  </>
);

// create: the draft, which lives in the url
<GameFormFields nameSignal={draftNameSignal} levelSignal={draftLevelSignal} />;

// edit: this screen's own, filled when the game arrives
const nameSignal = useSignal(undefined);
```

**Do not let the two share one set of signals.** Edit a game, then press "create":
the game you just edited sits in the create form, and in the url.

The end of the draft's life is `weak`:

```js
const draftNameSignal = stateSignal(undefined, { id: "name", weak: true });
```

A weak param goes back to its default when its route stops matching, and a link to the
create screen never inherits it. Every way out of the screen ends the draft that way,
so the action clears nothing.

One signal for the whole form works too, when the values arrive as one object (see
[control_value.md](./control_value.md#what-a-signal-holds-control-by-control)).

## The edit screen opens before its values

The resource arrives a request after the screen. Two shapes, both right.

**The screen waits, showing the form.** The fields are there, empty and busy, and fill
in when the resource lands. What it costs is saying **when the filling is done**:

```jsx
const [game, loading, error] = useAsyncData(GAME_OF_ROUTE, {
  loading: true,
  error: true,
  onLoad: (game) => {
    nameSignal.value = game.name;
    levelSignal.value = game.level;
  },
});

<Form pristineKey={game?.id}>;
```

`onLoad` fires once per set of params: a list reloading or a poll hands the same game
back, and copying it again would overwrite what the person is writing. `pristineKey`
makes the filled form the reference, so an untouched Save sends nothing (see
[form_changed.md](./form_changed.md#a-screen-filled-after-it-opened-pristinekey)). Do
not copy in a `useEffect`: it runs too late, and the screen opens already changed.

`defaultValue={game?.name}` alone is not enough here: a default is a suggestion the
form does not hold, so the untouched game goes out on the first Save
([form_changed.md](./form_changed.md#what-counts-as-already-held)).

**Or the screen waits, showing nothing of the form**: a skeleton, then the form holding
its values from its first render.

### A screen that stays open after Save

A settings panel is saved, then edited again. Its form holds the record (an untouched
Save sends nothing), follows it when it moves elsewhere, and never overwrites what is
being typed. That is `<Form record>`:

```jsx
<Form action={saveSetting} record={setting}>
  <Input name="interval_minutes" />
  <CheckboxGroup name="sexes" required>
    …
  </CheckboxGroup>
  <Button type="submit" readOnlyWhileFormUnchanged>
    Enregistrer
  </Button>
</Form>
```

A new record is taken key by key: a field nobody touched shows it, a field being typed
in keeps what is typed. Save sends the edit with the other keys as the record has them
at that moment. The record may be `undefined` while it loads, with no `pristineKey` and
no `onLoad`. Nothing tells the person typing that the record moved under their field:
their Save is the answer.

A single control that saves itself has the same with `defaultValue={record.x}`. A signal
of the screen's own takes `useSignalSync(record.x)`
([state_binding.md](./state_binding.md)), but a record that moves then overwrites what is
being typed, and so does a `key={record.updated_at}` on the block.

## A field that picks from a list too big to load

The field is a picker whose popup holds **one page** of what the backend has, and the
screen is pre-filled from the url (`/games/new?place=halle-des-sports`). The url carries
an identifier and nothing else, and nothing guarantees that this place is in the page
loaded: the screen then shows `halle-des-sports` where it promised "Halle des sports".

**Ask for the list SAYING what you already hold**, and have the backend include that
item, whatever its rank:

```js
const PLACES_OF_SCREEN = routeAction(
  [NEW_GAME_ROUTE, EDIT_GAME_ROUTE],
  PLACE.GET_MANY,
  // not `() => true`: what the screen already holds must travel with the request
  () => {
    // creating: the url, known at once
    if (NEW_GAME_ROUTE.matchingSignal.value) {
      return { include: draftPlaceSignal.value };
    }
    // editing: it arrives with the resource
    const game = GAME_OF_ROUTE.dataSignal.value;
    return game ? { include: game.placeId } : null;
  },
);
```

The edit screen returns `null` until the resource is there: asked before knowing what it
must contain, the list would be asked for twice. On the backend side, `include` is:

- **an addition, not a filter**: the page stays the page, with that item in it once;
- **what a url can hold**, a slug as much as an id, and several of them when several
  fields are pre-filled (`GET /users?include=42,57`);
- **never an error when it designates nothing**: the "not found" case then says something
  true.

A resource, on its side, carries its own labels: the GET of a game answers the place's
name next to its id, so the game's page needs no list.

## Where each screen goes next

The two screens say it in two different places
([form_changed.md](./form_changed.md#what-follows-a-send)):

- **Create**: the page to land on is the one the server just made, and its id
  comes back with the response, so the action navigates:

  ```jsx
  <Form
    canSendWhileUnchanged
    action={async (values) => {
      const game = await GAME.POST.bindParams(values).rerun();
      GAME_ROUTE.navTo({ gameId: game.id });
    }}
  >
  ```

  `canSendWhileUnchanged`, because the draft lives in the url: after a reload the form
  already holds it, and an untouched press would send nothing.

- **Edit**: the destination is known before the send, and a press with **nothing to
  send** must leave too. That is `command`:

  ```jsx
  <Form
    command={`--navi-nav-to:${GAME_ROUTE.buildUrl({ gameId: game.id })}`}
    action={(values) => GAME.PUT.bindParams({ id: game.id, ...values }).rerun()}
  >
  ```

  Do not hold that submit back with `readOnlyWhileFormUnchanged`: the press still does
  something.

## After a write: what goes back to the network

Creating one game:

```
POST /games     the creation
GET  /games     the list re-reads itself
GET  /games/2   the page of what was just created
```

The list re-reads itself after a `POST`, since whether a new item belongs to it is the
backend's to say, and not after a `PUT`, whose values the store carries into every list
(see [list_refresh.md](./list_refresh.md#rerunon-verb-by-verb)). The detail GET is still
sent, a detail being richer than what a write answers; meanwhile the page draws the row
the POST put in the store. Coming back to that page later costs nothing: a completed
action is not run again for the same params.

## Movement between them

The screens are places, so they move with `RouteTravel`. Its `<Route>` children are
ordered by matching precision; `routes` gives the order of the **journey**
([navigation.md](./navigation.md#tabs-that-travel-routetravel)):

```jsx
<RouteTravel routes={[NEW_GAME_ROUTE, GAME_ROUTE]}>
```

Arriving on what was just created goes right. **A page left out of `routes` does not
travel**: the list is absent, so opening the create screen from it plays nothing.

A pair with a movement of its own takes a route transition instead. The game and its edit
screen turn over inside the place the row holds for them (`"flip"` is a type of the
application's own, see
[route_transitions.md](./route_transitions.md#custom-movements)):

```jsx
defineRouteTransition(GAME_ROUTE, EDIT_GAME_ROUTE, "flip");

// in the row: the same element on both branches
<Route route={EDIT_GAME_ROUTE} element={GameArea} />
<Route route={GAME_ROUTE} element={GameArea} />
```

The row does not move for it: the edit url is not one of its pages.

## The same loop in a dialog

A **secondary resource** (a radar, a note, a member) is edited without leaving the page
one is reading, so its loop happens in a dialog. The reasoning holds, the mechanisms
change:

| the page says                                         | the dialog says                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| two routes, `/new` and `/:id/edit`                    | one dialog, two modes — hence the value it is opened ON ([popup_open.md](./popup_open.md#opening-it-on-something)) |
| the draft lives in the `searchParams`                 | it lives in the dialog, and dies with it                                                                           |
| cancelling = leaving the screen, which is thrown away | `mount="while-opened"` (+ a `key` on the form), same effect                                                        |
| `RouteTravel` between the two screens                 | nothing: a dialog has no neighbour                                                                                 |
| `onLoad` + `pristineKey`: the resource arrives after  | it is in hand — the dialog is opened FROM the list, or re-reads it as it opens (below)                             |

A list's copy of a record can be minutes old, so a sheet that saves the whole record reads
it again as it opens. A `Picker` given the record as its `value` or its signal takes a
record arriving before the person touches anything as what was there at open: a look and a
close send nothing. One arriving after that is an edit, and a keeping close sends it.

What does not change: two states and not one (reset with a `key` on the form naming WHICH
record is opened), fields written once, `include` for a pre-filled picker, and a failure
shown where it was asked for, so the close waits for the action
([popup_open.md](./popup_open.md#closing-when-a-button-also-runs-an-action)).

## See also

- [form_changed.md](./form_changed.md) — what a form sends, what follows a send
- [navigation.md](./navigation.md) — routes, links, travelling
- [resource.md](./resource.md) — the store behind GET/POST/PUT
- [control_value.md](./control_value.md) — binding fields to signals
- [popup_open.md](./popup_open.md) — what opens a dialog, and what it opens on
