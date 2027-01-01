# Actions

An action is an async callback plus the state of its last run, held in signals:
running or not, the error it failed with, the data it produced. Components read
that state instead of keeping their own.

```js
import { createAction } from "@jsenv/navi";

const getUser = createAction(async ({ id }, { signal }) => {
  const response = await fetch(`/users/${id}`, { signal });
  return response.json();
});
```

The callback receives `(params, { reason, event, signal, isPrerun, action })`.
`signal` is aborted when the run is called off: pass it to `fetch`.

`resource()` creates one action per REST callback, so most apps rarely write
`createAction` — see [resource.md](./resource.md).

- [Params: `bindParams`, and calling the action](#params-bindparams-and-calling-the-action)
  - [The answer is kept on the instance that ran](#the-answer-is-kept-on-the-instance-that-ran)
  - [While the next answer comes](#while-the-next-answer-comes)
  - [Nothing to ask, and coming back](#nothing-to-ask-and-coming-back)
  - [The in-between states of a gesture are real params](#the-in-between-states-of-a-gesture-are-real-params)
- [Running: `run`, `rerun`, `prerun`, `reset`](#running-run-rerun-prerun-reset)
  - [Aborting saves resources, it does not undo](#aborting-saves-resources-it-does-not-undo)
- [Reading an action](#reading-an-action)
- [The instance a control runs](#the-instance-a-control-runs)
- [`action` or `uiAction`](#action-or-uiaction)
- [A press that opens something and waits for the answer](#a-press-that-opens-something-and-waits-for-the-answer)
  - [Until the answer, the person stays where they acted](#until-the-answer-the-person-stays-where-they-acted)
  - [Deleting something, then leaving the page it was on](#deleting-something-then-leaving-the-page-it-was-on)
- [`uiAction` mirrors the state, it does not report a gesture](#uiaction-mirrors-the-state-it-does-not-report-a-gesture)
- [Reruns](#reruns)
- [See also](#see-also)

## Params: `bindParams`, and calling the action

`createAction` gives one action for the callback; the params make instances of
it, each with its own state:

```js
const getUser123 = getUser.bindParams({ id: 123 });
await getUser123.run();
```

**Equal params give the same instance** (deep equality). That is what shares
state between two components asking for the same thing and deduplicates their
requests; no `useMemo` is needed around the params. It holds for plain data
only: a `Set`, a `Map`, a function, or a signal nested below a param
(`{ filter: { id: idSignal } }`) is compared by reference, and each caller then
makes its own request.

Calling the action binds and runs in one go. It is the form for a **gesture**,
where the params are known at that moment and the run is the point:

```js
getUser({ id: 123 }); // getUser.bindParams({ id: 123 }).rerun()
getUser(); // getUser.rerun()
const deleteGame = (game) => GAME.DELETE({ id: game.id });
```

It is a `rerun()`: it goes out even if that instance already holds data. A run
that fails rejects (or throws, when the callback is synchronous), so an action
awaiting it fails with it, which puts the error on the control that asked
([error_handling.md](./error_handling.md#what-a-failing-action-does)).

Use `bindParams` when you need the **instance**: to hold it, or so that a run
started in one place is visible from another
([resource.md](./resource.md#a-function-calling-the-verb-or-the-instance)).

Params may be a signal, or an object whose values are signals. The binding then
follows them from instance to instance:

```js
const userAction = getUser.bindParams({ id: userIdSignal });
```

`{ debounce }` delays that, for params that move faster than a request should —
a search box, a wheel, a slider:

```js
const searchAction = USER.GET_MANY.bindParams(questionSignal, {
  debounce: 300,
});
const [found, searching] = useAsyncData(searchAction, {
  run: true,
  loading: true,
});
```

During the delay the binding holds the previous answer, and `loading` already
says a newer one is coming. It follows where the signal settles: `A → B → A`
sends nothing for `B`.

A request that follows typing (suggestions under an address field) is this
binding, **never the field's `action`**: a field whose action runs is busy, a
busy field is read-only, and the person could not go on typing.
(`actionDebounce` delays an action that _saves_ what was typed.) See
`src/control/demos/integration/0_address_autocomplete_demo.html`.

### The answer is kept on the instance that ran

`dataSignal`, `errorSignal` and `runningStateSignal` belong to the instance the
params made, never to the action they were bound from. Read whatever
`bindParams` (or anything built on it) gave back:

```js
const COUNTS = routeAction(ANY_PAGE, ADMIN_COUNTS.GET, () => true);

COUNTS.dataSignal.value; // the answer
ADMIN_COUNTS.GET.dataSignal.value; // undefined, for ever
```

`() => true` is params too, so the answer lands on the child and the verb stays
idle. Nothing fails and nothing warns: the screen has no numbers in it. The same
holds for a module-level `computed` (derive it from `COUNTS`) and for the
instance a control runs ([below](#the-instance-a-control-runs)).

### While the next answer comes

A binding moving to new params lands on an instance with no answer yet: `data`
is `undefined` and the screen draws its wait. Keeping the previous answer would
draw one person's partners on another's profile, a mistake that only shows on a
slow network.

When the next answer is another answer to **the same question** — results
refined by a keystroke — the blank is what is wrong, and the action says so:

```js
const searchAddresses = createAction(search, { inheritData: true });
```

The instance moved to then holds what the previous one held, its failure
included, with `loading` true, until it answers: also when it was asked ahead
(a prefetch) and is still running. A resource declares this for its reads: one item
starts on nothing, a list hands over
([resource.md](./resource.md#what-a-read-shows-while-its-params-move)). A
binding overrides it, in either direction:

```js
routeAction(AUTHOR_PAGE, VIDEOS, () => ({ author: authorSignal.value }), {
  inheritData: false,
});
```

### Nothing to ask, and coming back

A binding has nothing to ask while its params as a whole are `undefined` or
`null`, such as a question computed from a form still missing a field. It then
reads an idle instance: no data, no wait. `{ id: undefined }` is a question, and
it is asked.

Leaving some params resets nothing. Their answer stays on the instance that ran,
**kept warm until the garbage collector takes it**: coming back soon finds it
and asks nothing, coming back later asks again. Neither is promised.

`keep` decides instead:

| `keep`                   | The answer                                                                 |
| ------------------------ | -------------------------------------------------------------------------- |
| `{ ms }`                 | is good for `ms` after it landed; the next screen asking then asks again   |
| `{ max }`                | is held while among the `max` used last, whatever the collector does       |
| `{ ms, max }`            | both                                                                       |
| `{ ms, standIn: false }` | is dropped once past `ms`: for what is worth nothing once old (signed URL) |

It is an option of `createAction`; a resource declares it per read,
`resource(name, { keep: { GET: { ms } } })`. Past `ms`, the old answer stays
drawn while the new one comes (`data` set, `loading` true), as with a `rerun()`.

### The in-between states of a gesture are real params

A delay decides _when_ a question goes out, not whether it is coherent. Moving an
item by filling the new slot and then emptying the old one is two writes, and
between them the item is in both: a question nobody meant to ask.

- **`batch()` the writes of one gesture**, so the intermediate state never
  exists, for the request, the render or a validation rule.
- **Shape the question so equivalent states compare equal.** A list whose order
  carries nothing asks a new question each time it is rearranged; send it
  deduplicated and sorted.

## Running: `run`, `rerun`, `prerun`, `reset`

| Method     | Does                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------- |
| `run()`    | Asks for the data; running or completed, it joins what is there, unless `keep` says it is too old.                  |
| `rerun()`  | Runs again whatever state it is in: a refresh, an explicit "check now". Wired to `run()`, that button does nothing. |
| `prerun()` | Same as `run()`, ahead of what will ask for it.                                                                     |
| `reset()`  | Aborts what is running and puts the action back to idle, data and all.                                              |
| `abort()`  | Calls off the run in flight, keeping the data it had.                                                               |

`run()`, `rerun()` and `prerun()` answer the way the callback does: a promise
when it is asynchronous, the data itself when it is synchronous.

### Aborting saves resources, it does not undo

`abort()` cancels what can still be cancelled — a `fetch` wired to the
callback's `signal` — and nothing more. The server may have done the work
already. A run's promise therefore settles only when its callback settles, even
after an abort, and whatever is sequenced behind the run waits for that.

## Reading an action

```jsx
const [user] = useAsyncData(userAction);
```

`useAsyncData` suspends until the data is there and throws on failure, leaving
both to the nearest `<Loading>` and `<ErrorBoundary>`. `{ loading: true }` or
`{ error: true }` hands either over as a value instead
([data_states.md](./data_states.md), [error_handling.md](./error_handling.md)).

`useActionStatus(action)` gives the whole state of that instance, and neither
waits nor runs: `{ idle, loading, completed, aborted, answered, error, data, params }`.
Use it to look at a run, or to use data someone else may have read while drawing
nothing when nobody has. `answered` tells the instance's own answer from what
stands in for one (a
[`persist`](./resource.md#persist-the-last-answer-drawn-again-after-a-reload)
copy, an inherited answer).

**Reading does not run.** `useAsyncData` waits for data someone else asked for.
A component reading an action nobody ran stays blank for good, and a `useEffect`
that would `run()` it never fires, since a suspended component has no effects.
So who asks?

1. **The address asks: `routeAction`.** If the parameter is in the address — a
   path param, a search param bound to a `stateSignal` — the data belongs to the
   screen, even when a popup is the only thing drawing it. It leaves with the
   navigation, with everything else that address needs.
2. **A state asks: `actionRunEffect(action, () => params)`**, outside any
   component. It runs on the first truthy params, reruns when they change, and
   aborts when they go false. It is what `routeAction` is built on.
3. **Only this component asks: `{ run: true }`**, the fallback. It is for a
   parameter chosen inside the component and dying with it; the request starts a
   render late at best, a gesture late in a popup
   ([popup_open.md](./popup_open.md#a-popup-that-loads-data)):

   ```jsx
   const [members] = useAsyncData(membersAction, { run: true });
   ```

Getting this wrong is invisible at the call site and costs a waterfall on
screen.

**A route action is a read.** An address asks again on every new document and on
most arrivals. `POST /users/:id/invitations` hung on `/users/:id` mints a token
per reload. A run that writes belongs to the component that decided to write,
with `{ run: true }`.

**A head start is `{ prerun: true }`.** When the params are known before the
component owning the read exists, a component drawing nothing can send the read
ahead:

```jsx
// the pages leave with the book instead of after it
useAsyncData(chapterPagesAction, { prerun: true });
```

It needs no `<Loading>` and its failure reaches no boundary: the owner's
`{ run: true }` asks again. A failure of the owner's own run is shown, and asked
again by a `rerun()`, never by a render.

**`{ onLoad }` is what the screen does with the data once**: seed the fields
someone is about to edit, focus something.

```jsx
const [game] = useAsyncData(gameAction, {
  loading: true,
  onLoad: (game) => {
    nameSignal.value = game.name;
  },
});
```

It fires once per set of params, never for a rerun: a save or a poll would
otherwise overwrite what the person is writing
([create_and_edit.md](./create_and_edit.md#the-edit-screen-opens-before-its-values)).

## The instance a control runs

A control takes an action, or a plain function it wraps into one, and wires the
rest: `<Button action>` runs it on click, draws its wait, puts its error where
the user can see it. It binds its own value to what it is given, so which
instance runs depends on what the control carries:

- **A button outside any form or group** carries nothing: it runs the very
  instance it was handed, and `useActionStatus` on it sees the run. A button in a
  picker's popup, beside the list, is the same case.
- **A button inside a `<Form>` or a group**, with no `value` of its own, carries
  the value around it.
- **An input, a form** carries its own value.

In the last two cases the value is merged over the params you bound, and **a
value that is not an object replaces them**. A checkbox handed
`ACTION.bindParams({ id })` runs `ACTION(true)`, and `id` is gone (dev warns).
Keep the params in a closure there:

```jsx
<Input type="checkbox" boolean action={(on) => ACTION({ id, on })} />
```

The instance you hold also stays idle while the control's run moves. Read the
effect where it lands (the store, for a resource verb), or listen to the run:

```jsx
<Button
  action={shareAction}
  onActionStart={(e) => {}}
  onActionEnd={(data, e) => {}}
  onActionError={(error, e) => {}}
  onActionAborted={(e) => {}}
/>
```

`onActionEnd` hears a run that **completed**, never a failure. `onActionError`
fires alongside wherever the error is displayed.

## `action` or `uiAction`

Both fire when a control's value changes, and on each press of a control that
holds none (`<Button>`, `<Link>`). They do not mean the same thing:

|                   | `uiAction(value, event)`                   | `action`                                             |
| ----------------- | ------------------------------------------ | ---------------------------------------------------- |
| what it is        | a plain callback                           | an action bound to the control's value               |
| while it runs     | nothing                                    | the control is busy (`aria-busy`, its loading state) |
| if it fails       | an unhandled rejection — nothing on screen | an error callout on the control                      |
| a popup around it | closes                                     | refuses to close until it is done                    |

A failed `action` also puts back what the control held where `resetOnError` is
on: by default a checkbox, a radio, their groups, a picker, a selectable list
and `<Details>`. A text input and a form keep the value that was refused.

Anything that can fail or take time is an `action`. `uiAction` is a notification,
for what cannot fail and is not the value itself: logging, moving something else
on screen.

```jsx
// ✓ the box shows it is saving, says so if the save fails, and goes back to
//   where it was
<Input type="checkbox" boolean action={(visibility) => saveMe({ visibility })} />

// ✗ no pending state, and a failure leaves the box showing something the
//   server never accepted
<Input type="checkbox" boolean uiAction={(visibility) => saveMe({ visibility })} />
```

An `async` `uiAction`, or one calling something that writes, is the give-away.
To merely remember the value, neither is the answer: bind a `signal`
([control_value.md](./control_value.md)).

## A press that opens something and waits for the answer

A press that runs work is an `action`; one that reports a value is a `uiAction`;
one that asks something of a control near it is a `command`. Reaching for a plain
`onClick` usually means one of those was missed. What is left for it is
imperative work with nothing to open and nothing to send.

An `action` and a `command` on the same press are one gesture in two halves:
**the command waits for the action and runs only if it succeeded.** "Leave the
group, then go back to the list" never lands anyone on a list they are still in:
a failure drops the command and the error stays on the control. The same rule
holds for a `<Picker>`
([popup_open.md](./popup_open.md#a-pickers-command-waits-for-its-action)), a
selectable `<List>`, a `<RadioGroup>`, a `<CheckboxGroup>`, `<Form command>`, and
a field or a `<Wheel>`, whose action may come well after the change: as the field
is left, once the wheel settles.

### Until the answer, the person stays where they acted

**The place the person acted in stays as they left it until the answer comes.**
The control is busy, a popup around it refuses to close, the command waits, and a
failure is drawn on the control with what was typed still there.

Letting go sooner is something the app says, in one of two ways:

- **Put the action on what should wait.** The control holding the `action` is the
  one that waits. A `Picker`'s `action` runs on its trigger once its popup has
  closed ([popup_open.md](./popup_open.md#the-trigger-wears-the-wait)).
- **Let nobody wait: `optimistic`.** The command runs as soon as the action has
  started. Keep it for a write not worth waiting for
  ([popup_open.md](./popup_open.md#closing-when-a-button-also-runs-an-action)).

What that place carried then needs another home:

- **The failure.** `errorMapping` returning `{ target }` points the message at
  another element; `actionErrorEffect="none"` leaves it to what `onActionError`
  draws, a toast for instance
  ([error_handling.md](./error_handling.md#someone-just-acted--a-controls-action)).
- **The wait.** Another control wears the run through its `loading`, following
  `onActionStart` and how the run ends.

An action that navigates, or opens a sheet pushing a history entry, runs with
the popup around it still open. If the history holds that popup's open state,
Back finds the popup open
([popup_open.md](./popup_open.md#closing-when-a-button-also-runs-an-action)).

### Deleting something, then leaving the page it was on

A short question is asked on the button itself: `<Button confirm>` replaces it
with the question and a Confirmer/Annuler pair, and the second press does what
the button was for. A longer question, or a row with no room for it, is a
`<Picker type="confirm">`, whose work runs back on the trigger:

```jsx
<Picker
  type="confirm"
  ui="Leave this group"
  message="Leave this group? An invitation will be needed to come back."
  action={() => PLAYER_GROUP.LEAVE({ id: group.id })}
  command="--navi-nav-to:/me/groups"
/>
```

The list is reached only once the group is really gone, and a failure leaves the
reader on the page with the reason in front of them. Do not write `navTo(...)`
then `await leave(...)`: on a failure, the reader is in a list that still holds
the group, told nothing.

**On a link** (`Link`, `<Button href>`, `<Button route>`) the `action`,
`uiAction` and `command` fire on the press, and the navigation waits for none of
them. Work that decides the destination is not a link's: it navigates itself,
from a `<Button action>`.

A press that opens something and then acts on what came of it is a `Picker`
([popup_open.md](./popup_open.md#a-press-that-opens-a-popup-and-acts-on-it)).

## `uiAction` mirrors the state, it does not report a gesture

`uiAction` fires whenever the control's state changes, whoever changed it:
typing, but also a `value` prop coming back down, a picker's popup propagating
its choice, a group filling its children, a new `defaultValue` taken by a field
nobody edited. Only the value a control starts on is not reported. Reading it as
"the user did something" is the natural mistake.

The event says which one it was. Every event navi dispatches carries the event
that caused it, and `findEvent(event, type)` walks that chain:

```jsx
<Picker
  clearable
  uiAction={(value, event) => {
    if (findEvent(event, "navi_clear_ui_state")) {
      // the cross was pressed: emptied on purpose
      askAgainLater();
      return;
    }
    draft.players = value;
  }}
/>
```

Useful types: `navi_clear_ui_state` (the cross, `--navi-clear`),
`navi_reset_ui_state` (back to the default), `navi_rollback_ui_state` (back to
the last accepted value: a refused run, a cancelled edit), and the browser events
at the root (`click`, `keydown`, `input`), absent when no gesture caused the
change.

## Reruns

A resource's writes rerun its own reads, and `dependencies`/`rerunOn` declare the
rest: see [list_refresh.md](./list_refresh.md). A read that is no row of a
resource — a count, a summary — follows writes with `dependencies` on the
action:

```js
const SUMMARY = createAction(fetchSummary, {
  dependencies: [ORDER, { resource: CART, on: ["POST"] }],
});
```

`on` is read as a resource's is
([resource.md](./resource.md#dependencies-rerun-after-another-resource-writes)).

What the server moves on its own (an email that may bounce, an account linked in
another app) no write announces. Its reader polls:

```js
const [delivery] = useAsyncData(DELIVERY.GET.bindParams({ id }), {
  run: true,
  poll: {
    every: 3000,
    until: (delivery) => delivery.status !== "pending",
    for: 60_000,
  },
});
```

It ticks only while that reader is mounted and the document visible, and not
while a network policy answers reads from the store. The answer stays drawn and
`loading` stays false at each tick. `until`, `for` or a failure ends it.

Code that awaits the answer, with no reader mounted, polls the instance under
the same rules:

```js
const link = await TELEGRAM_LINK.bindParams({ token }).poll({
  every: 2000,
  until: (link) => link.linked,
  for: 180_000,
  signal,
});
```

It resolves with the data `until` accepted, or the data held when `for` ran out.
A failure rejects it, and so do `signal` aborting and a newer `poll()` of the
same instance.

`rerunActions(actionSet)` reruns several actions at once.

## See also

- [state_binding.md](./state_binding.md) — `signal`, `action` or
  `command` + `commandFor`: the three shapes
- [resource.md](./resource.md) — actions created from REST callbacks, and the
  store behind them
- [list_refresh.md](./list_refresh.md) — what a write refreshes
- [popup_open.md](./popup_open.md#closing-when-a-button-also-runs-an-action) —
  closing a popup from a button that also runs an action
