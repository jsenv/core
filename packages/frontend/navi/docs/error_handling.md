# Error handling

There are two kinds of error in an app, and everything here keeps them apart:

- **what the person can see and act on** — offline, a 404, the server refusing a
  value. That is data, displayed where it makes sense for what just happened;
- **a bug** — a `TypeError`, a contract broken. That must be as loud as possible.

The rule it rests on: **displaying an error is claiming it.** Whatever puts an
error on screen says so, and an error nobody claimed is reported as a bug.

## Where an error appears depends on where it came from

### Someone just acted — a control's action

The person is waiting for the answer, so it belongs where they acted. navi shows
it as a validation message on the **requester** (the submit button, not the
form):

```jsx
<Button action={GAME.POST.bindParams(values)}>Créer</Button>
```

`errorMapping(error)` decides what is shown:

| It returns                       | What is shown                                                                                                     |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| a string, an `Error`, an element | that                                                                                                              |
| `{ message, target, status }`    | that message, on another element (`target`), as a `"warning"` (it did not work, nothing is broken) or an `"info"` |
| the error untouched              | the error, as if there were no mapping: how a mapping says **"not mine"**                                         |
| nothing                          | **nothing**, on purpose                                                                                           |

Beware of the last one: a mapping whose last branch falls off the end swallows
every error it did not recognize. End it with `return error`.

- The message clears on the next action, so submitting again is never blocked by
  the previous refusal.
- `actionErrorEffect="throw"` hands the error to the nearest `<ErrorBoundary>`.
  `"none"` displays nothing, because something else does.
- `onActionError(error, event)` fires alongside whichever display was chosen: it
  is for reacting, not for showing.

#### A refusal that carries a link

When the refusal has somewhere to go, the mapping returns an element, link
included:

```jsx
<Form
  action={GAME.POST.bindParams(values)}
  errorMapping={(error) => {
    const conflict = error.conflict;
    if (!conflict) return error; // not mine: shown as-is
    return (
      <>
        Ce créneau est déjà pris par{" "}
        <Link route={GAME_ROUTE} routeParams={{ id: conflict.game_id }}>
          cette partie
        </Link>
      </>
    );
  }}
>
```

The element is rendered as a **preact tree of its own**: anything reading global
signals (a `<Link route>`, a store) works, but it receives no context from the
app. Give it what it needs through props.

Reference: `src/control/demos/form_error_mapping_jsx/demo.html`.

### Someone acted, and no control asked — a gesture, an autosave

- **A drag outcome** (`land`, `reorder`, `toss`, `leave`, `move`) is said on the
  element once it is home, in an error callout, read like an `errorMapping`
  answer; rejecting with nothing refuses without a word
  ([drag_interactions.md](./drag_interactions.md#carrying-something-move-reorder-land-toss-leave)).
- **Any other interaction's callback** that rejects is reported like every error
  nothing displays ([below](#taken-by-nobody-the-report)). Reject with nothing
  when there is nothing to say.
- **A write no gesture is waiting on** (an autosave in an effect) has no place to
  answer at: the screen reads the action that ran it
  (`useAsyncData(action, { error: true })`) and says it where the draft is.

### A screen's data failed — a route action

Nobody clicked; the page cannot be drawn. By default `useAsyncData` delegates:
the wait to `<Loading>`, the failure to `<ErrorBoundary>`, the boundary OUTSIDE
the `<Loading>` since a page suspends first and fails second
([navigation.md](./navigation.md#loading-data)).

When the failure only means that one thing on the screen is out of date,
`useAsyncData(action, { loading: true, error: true })` hands it over **beside**
the answer the action already had, and `dismissError()` takes the message away
without asking again
([data_states.md](./data_states.md#an-error-is-a-message-on-the-screen-not-the-screen)).
For one row of a list, `<List.Item error>` replaces the row's content with the
message.

### A value is refused — validation

Not an error, and not to be modelled as one: never throw to reject a value. It is
a **status on the control**, carried by constraint validation. Where a rule of
yours belongs is in [field_validation.md](./field_validation.md).

## What a failing action does

It writes the error into `errorSignal`, moves to `FAILED`, and hands the failure
back to whoever asked for the run.

**A failing run fails the way it ran**: `run()`, `rerun()`, `prerun()` and
`ACTION(params)` reject when the callback was asynchronous, and throw when it was
synchronous. An action awaiting another one fails with it:

```js
// GROUP.LEAVE fails → this rejects → the button's action fails → the button
// shows the error, and a command following it does not run
<Button action={() => GROUP.LEAVE({ id: group.id })} />
```

Code that lets such a rejection float gets the runtime's own
`unhandledrejection`.

**Runs navi starts itself have nobody to reject at**: one started because params
changed, by the render that reads it, by a navigation. The error stays in
`errorSignal`, and navi asks whether anything displayed it
([below](#taken-by-nobody-the-report)). A failed prefetch is dropped without a
word: the arrival asks again.

A failing route action never aborts the navigation: the page that explains what
failed is part of it.

## Claiming an error: `__handled_by__`

Whatever displays the error calls `markErrorAsDisplayedBy(error, by)`, which sets
`error.__handled_by__`: **this error is on screen somewhere.** The jsenv overlay
reads the same mark, so an app calmly displaying "you are offline" gets no crash
overlay thrown over it.

Everything navi ships marks what it displays: `<ErrorBoundary>`,
`<ActionRenderer>`, `useAsyncData({ error: true })`, a control with an `action`,
`<List.Items>`.

### Hearing what navi claims: `navi_error_displayed`

A claimed error never becomes a window `error` or `unhandledrejection` event.
That is wrong for an app that sends its bugs somewhere: a `TypeError` drawn in a
list's failure row is still a bug. So every claim is announced on window, once
per error:

```js
window.addEventListener("navi_error_displayed", (event) => {
  const { error, by } = event.detail; // by: "<List.Items>", "<button action>", "<ErrorBoundary>"…
  // the app decides what is data (an HTTP status, offline) and what is a bug
  errorReporter.report(error, { by });
});
```

## Taken by nobody: the report

An action's error that no render ever read is re-thrown, which makes it an
ordinary unhandled error: window `error` event, overlay in dev. It waits until
the routing has painted what it brought, since a route action fails before its
page exists.

**Being read is enough to call the report off.** Once a render has the error, it
is either displayed, or thrown to a boundary or to window. What gets reported is
an error nothing looked at: an action nobody reads.

A **`NetworkPolicyError`** is never reported: the app declared the state that
produced it ([network_policy.md](./network_policy.md)).

## Writing your own boundary

The one reason to write your own is **filtering what you take**: navi's takes
everything its subtree throws, and an app may want its own bugs to stay loud. Two
rules are easy to miss:

- **Mark only what you actually render.** Marked on catch and then re-thrown, a
  `TypeError` becomes a blank page and a silent one.
- **Reset on the document URL**, not only on the rerun. Otherwise the boundary
  stays in place of every page after the failure.

```jsx
const PageErrorBoundary = ({ children, fallback }) => {
  const [error, resetError] = useErrorBoundary(); // preact/hooks
  // + the second rule: resetError() once the document URL (useDocumentUrl())
  //   is no longer the one the error was caught on
  if (!error) {
    return children;
  }
  if (!isDisplayableError(error)) {
    throw error; // our bug: unmarked, so it stays as loud as it is
  }
  markErrorAsDisplayedBy(error, "<PageErrorBoundary>");
  return h(fallback, { error, resetError });
};
```
