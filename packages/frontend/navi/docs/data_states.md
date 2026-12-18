# The states of a screen's data

A screen reading async data draws one of a handful of states, and there are two
ways to get it wrong. Both are common, and both come from the same shortcut.

- **A wait announced over something that is not coming.** A skeleton drawn on
  "there is no data" alone keeps shimmering after the load failed, and after the
  params turned out to be false. It says "hold on", and there is nothing to hold
  on for.
- **Content taken away because something behind it went wrong.** A list that
  disappears because its refresh failed; a page replaced by a message while the
  rows it had are still perfectly good, and still true a second ago.

The shortcut behind both: collapsing "loading", "empty" and "failed" into one
state — _not ready_ — and drawing one thing for it. They are three separate
questions, and a screen that draws honestly answers them separately:

- **is there something to show?** → `data`
- **is anything on its way?** → `loading`
- **did the last attempt fail?** → `error`

navi's part is to answer all three, at every render, and to keep answering them.
What is drawn for each is the component's, always: navi has no opinion on
whether a missing list is a skeleton, a sentence or an illustration.

## Asking for a state means receiving it as a value

Without options, `useAsyncData` **delegates**: it suspends while the action
runs with no answer of its own for these params — a first load, params that
changed — and throws when the action failed, so the states are drawn by the
`<Loading>` and `<ErrorBoundary>` above rather than by the component. Each
option turns one of those from something done _to_ the component into a value
the component reads:

| passed          | the wait                  | the failure                  |
| --------------- | ------------------------- | ---------------------------- |
| nothing         | suspends into `<Loading>` | throws to `<ErrorBoundary>`  |
| `loading: true` | `loading`, a boolean      | throws                       |
| `error: true`   | suspends                  | `error`, plus `dismissError` |
| both            | `loading`                 | `error`                      |

A delegated failure is thrown whatever the action still holds: a refresh that
fails — the rerun when the app comes back to the foreground, a dependency's —
takes rows that were on screen to the boundary, whose fallback replaces them. A
reader with something to keep showing asks for `error: true`, and each reader of
a shared action decides this on its own.

The invariant that makes this worth relying on: **`loading: true` never
suspends.** Not while the action runs, not while a debounced binding is
settling, not while it holds params nobody has started yet, not after a failure
whose message was dismissed. Every one of those comes back as a value.

That is what keeps the component on screen. Suspending does not draw a spinner
over a subtree: it parks it — takes it out of the document, with the boundary's
fallback in its place until the wait is over. What is parked keeps its state
(half-typed text is still there when it comes back) and runs its effects again
when it comes back; what lives in the layout does not make the trip — a scroll
box comes back at its start, the document is clamped to the fallback, focus is
lost, a dialog open inside it leaves and is reopened. navi gives back what it
owns: a `List` comes back where it was, a scrolling `Box` with an `id` too, and the position the document keeps for
the address is not overwritten meanwhile, so a return lands where the page was
read. Until then the retry button the component was offering is gone with it.
`error: true` says the same thing about failure: the component stays, so it is
still there to offer the way out.

A rerun of what the action already answered — the app coming back to the
foreground, a dependency asking again, `.rerun()` — is not a wait to delegate:
the answer held stays drawn while the new one is on its way, the way a poll's
rerun does. What only stands in for an answer — a value inherited from other
params, a provisional one, one kept from the previous document — is not one,
and still waits.

A component that delegates nothing needs no `<Loading>` above it. One that
delegates its wait does, since that is where the suspension lands, and navi says
so rather than leaving the subtree blank. Inside a popup that boundary is the
popup's own, never the one above the page
([popup_open.md](./popup_open.md#a-popup-that-loads-data)).

## `data` and `loading` are independent

They answer different questions, so all four combinations happen and each one
means something different:

| `data`      | `loading` | what it is                    | what a screen draws      |
| ----------- | --------- | ----------------------------- | ------------------------ |
| `undefined` | `true`    | first load                    | a skeleton, animated     |
| set         | `true`    | a refresh over a known answer | the content, marked busy |
| set         | `false`   | settled                       | the content              |
| `undefined` | `false`   | nothing here, nothing coming  | an empty state           |

**A first load is only a first load when nothing is known.** A resource `GET`
whose params name a row the store already holds — read earlier by a `GET_MANY`,
a relation, a list — starts on the second line, not the first: the row is
drawn, the request goes out behind it, and a failure lands beside it like any
refresh failure. A `GET` of a row the store lacks starts on the first line, so
what is drawn is never a different row — a `GET` bound through a signal (a route
action, a `bindParams` holding one) included, when the signal moves to other
params. A row known from the previous page load counts too, when the resource
asks for it:
[`persist`](./resource.md#persist-the-last-answer-drawn-again-after-a-reload)
puts a reload on the second line as well, and so does
[`keepPageOnScreen`](./resource.md#keeppageonscreen-the-page-on-screen-drawn-again-by-the-next-document) for
what the page on screen reads — a `GET_MANY` and a `GET_RANGE` included.

**Params moving ask another question, and its first answer is a first load.** A
binding following a signal lands on an instance with no answer, on the first
line: an action made with `createAction`, or the `GET` of a relation, which does
not look in the store. What declares that the previous answer stands in starts on
the second line: a `GET_MANY`, or `createAction(callback, { inheritData: true })`
([actions.md](./actions.md#while-the-next-answer-comes),
[resource.md](./resource.md#what-a-read-shows-while-its-params-move)).

**The emptiness test is `data === undefined`, never `loading`.** Reading
`loading` as "there is nothing to display" blanks the screen on every refresh —
for a checkbox ticked on one row of a list, the whole list goes. A list is no
exception: a plural action — `GET_MANY`, a `.many()` or `.scopedMany()` read —
has no data until its first answer, `undefined`, not `[]`. An empty array is an
answer ("the collection is empty"), and the two are drawn differently: a
skeleton for the first, an empty state for the second. So a component reading a
plural action accepts `undefined` before dereferencing (`items?.map`,
`items ?? []`, or the branch below).

**A skeleton is told whether it is loading; it does not deduce it.** The last
row of the table is the one that gets forgotten, and it is reachable: a first
load that failed — its message on screen or dismissed — and a route action whose
params getter returns false. A skeleton drawn on emptiness alone shimmers there
forever, claiming a load nobody started.

```jsx
const [items, loading] = useAsyncData(ACTION, { loading: true });
if (items === undefined) {
  return <ItemsSkeleton loading={loading} />;
}
return <ItemList items={items} busy={loading} />;
```

`loading` is not proof that a request is out, either: an action holding params
that nothing started yet (idle) reads `loading: true`, so a skeleton told it
shimmers until something runs that action. An aborted one reads `false`: it was
called off, nothing is on its way until something runs it again, and what it
held stays drawn.

navi's own placeholders take that flag rather than inventing it: `<Text loading>`
shimmers, `<Text skeleton>` is the same bar held still, and
`<Text skeleton loading={loading}>` is a bar that shimmers only while something
is on its way. Each of them is the bar and nothing else, whatever its children,
and none turns into the value: the value replaces it in the branch, as
`ItemList` replaces `ItemsSkeleton` above, and a `skeleton` left on the Text
holding the value keeps the bar over it once it arrived. A spinner beside a
value is `<LoadingIndicator>` — never `<Loading>`, which is the boundary a
delegated wait suspends into and draws nothing of its own.

**Knowing the count beforehand beats guessing it.** A screen that already knows
how many rows are coming — a count carried by the parent resource, a total
returned alongside a previous page — says so, and
`<List loading loadingSkeletonCount={0}>` draws the empty state right away
instead of three rows that will vanish.

## An error is a message on the screen, not the screen

`error: true` hands the failure over **beside** the data the action already had,
not in place of it. A refresh that failed does not unmake the previous answer,
so a screen that had something to show keeps it and says the failure over it:

```jsx
const [items, loading, error, dismissError] = useAsyncData(ACTION, {
  loading: true,
  error: true,
});
if (error && !items) {
  return <ErrorScreen error={error} />; // nothing behind it: the message is the screen
}
return (
  <>
    {error && <ErrorStrip error={error} onClose={dismissError} />}
    <ItemList items={items} busy={loading} />
  </>
);
```

`dismissError()` removes the message and nothing else — nothing is asked again,
because nothing had to be: what closing it reveals was already there. What comes
back is the same state minus the error, which is why the two branches above stay
honest afterwards.

Taking the whole subtree away is `<ErrorBoundary>`'s job and it is a different
decision: reach for it when the failure means the screen genuinely cannot be
drawn, not as a stronger version of the same thing. Which of the two, and where
an error goes when neither takes it, is
[error_handling.md](./error_handling.md).

## See also

- [error_handling.md](./error_handling.md) — the two kinds of error, where each
  is shown, and what happens to one nobody displays.
- [list_refresh.md](./list_refresh.md) — the same states for a list, plus what a
  write puts back on screen with no request at all.
- [actions.md](./actions.md#reading-an-action) — reading an action versus
  running one, `{ run: true }`, `{ onLoad }`.
- `src/state/demos/use_async_data_demo.html` — one card per shape: delegated,
  loading inline, both inline, owning its request.
