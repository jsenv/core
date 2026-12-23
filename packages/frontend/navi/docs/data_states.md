# The states of a screen's data

A screen that collapses "loading", "empty" and "failed" into one state, _not
ready_, goes wrong in two ways: a skeleton that keeps shimmering after the load
failed, and good rows taken away because their refresh failed. They are three
separate questions, and a screen answers them separately:

- **is there something to show?** → `data`
- **is anything on its way?** → `loading`
- **did the last attempt fail?** → `error`

navi answers all three at every render. What is drawn for each is the
component's.

## Asking for a state means receiving it as a value

Without options, `useAsyncData` **delegates**: it suspends during a first load
(params that changed included) and throws when the action failed, so the
`<Loading>` and `<ErrorBoundary>` above draw those states. Each option turns one
of them into a value the component reads:

| passed          | the wait                  | the failure                  |
| --------------- | ------------------------- | ---------------------------- |
| nothing         | suspends into `<Loading>` | throws to `<ErrorBoundary>`  |
| `loading: true` | `loading`, a boolean      | throws                       |
| `error: true`   | suspends                  | `error`, plus `dismissError` |
| both            | `loading`                 | `error`                      |

**`loading: true` never suspends**, whatever the reason for the wait. That is what
keeps the component on screen: suspending does not draw a spinner over a subtree,
it takes it out of the document until the wait is over. Its state survives
(half-typed text is still there), its layout does not: focus is lost, an open
dialog leaves and is reopened. navi gives back the scroll of a `List`, of a `Box`
with an `id`, and of the page.

**A delegated failure is thrown even when there are rows on screen**: a refresh
that fails replaces them with the boundary's fallback. A reader with something to
keep showing asks for `error: true`.

A rerun of what the action already answered is not a wait to delegate: the answer
held stays drawn while the new one is on its way.

A component that delegates its wait needs a `<Loading>` above it, and navi throws
without one. Inside a popup that boundary is the popup's own, never the one above
the page ([popup_open.md](./popup_open.md#a-popup-that-loads-data)).

## `data` and `loading` are independent

All four combinations happen, and each means something different:

| `data`      | `loading` | what it is                    | what a screen draws      |
| ----------- | --------- | ----------------------------- | ------------------------ |
| `undefined` | `true`    | first load                    | a skeleton, animated     |
| set         | `true`    | a refresh over a known answer | the content, marked busy |
| set         | `false`   | settled                       | the content              |
| `undefined` | `false`   | nothing here, nothing coming  | an empty state           |

**A first load is only a first load when nothing is known.** A resource `GET` of a
row the store already holds starts on the second line: the row is drawn, the
request goes out behind it. So does what was kept from the previous page load, by
[`persist`](./resource.md#persist-the-last-answer-drawn-again-after-a-reload) or
[`keepPageOnScreen`](./resource.md#keeppageonscreen-the-page-on-screen-drawn-again-by-the-next-document).
A `GET` of a row the store lacks starts on the first line, never on another
row's data.

**Params that move start on the first line too**, unless the previous answer is
declared to stand in: a `GET_MANY`, or
`createAction(callback, { inheritData: true })`
([actions.md](./actions.md#while-the-next-answer-comes),
[resource.md](./resource.md#what-a-read-shows-while-its-params-move)).

**The emptiness test is `data === undefined`, never `loading`**, which would blank
the screen on every refresh. This holds for a list: a plural action has no data
until its first answer, `undefined`, not `[]`. An empty array is an answer ("the
collection is empty") and draws an empty state. So a component reading a plural
action accepts `undefined` before dereferencing (`items?.map`, or the branch
below).

**A skeleton is told whether it is loading; it does not deduce it.** The last row
of the table is the one that gets forgotten: a first load that failed, a route
action whose params getter returns false. A skeleton drawn on emptiness alone
shimmers there forever.

```jsx
const [items, loading] = useAsyncData(ACTION, { loading: true });
if (items === undefined) {
  return <ItemsSkeleton loading={loading} />;
}
return <ItemList items={items} busy={loading} />;
```

`loading` is not proof that a request is out: an action whose params nothing
started yet reads `true`, so its skeleton shimmers until something runs it. An
aborted one reads `false`.

navi's placeholders take that flag: `<Text loading>` shimmers, `<Text skeleton>` is
the same bar held still, `<Text skeleton loading={loading}>` shimmers only while
something is on its way. Each is the bar and nothing else, whatever its children:
the value goes in the other branch. A spinner beside a value is
`<LoadingIndicator>`, never `<Loading>`, which is the boundary.

**Knowing the count beforehand beats guessing it**: with a total returned by a
parent resource, `<List loading loadingSkeletonCount={0}>` draws the empty state
right away instead of three rows that will vanish.

## An error is a message on the screen, not the screen

`error: true` hands the failure over **beside** the data the action already had. A
screen that had something to show keeps it and says the failure over it:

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

`dismissError()` removes the message and nothing else: nothing is asked again.

`<ErrorBoundary>` takes the whole subtree away. Reach for it when the failure means
the screen genuinely cannot be drawn, not as a stronger version of the same
thing. Where an error goes when neither takes it is in
[error_handling.md](./error_handling.md).

## See also

- [error_handling.md](./error_handling.md): the two kinds of error, and what
  happens to one nobody displays
- [list_refresh.md](./list_refresh.md): the same states for a list, and what a
  write puts back on screen with no request
- [actions.md](./actions.md#reading-an-action): reading an action versus running
  one, `{ run: true }`, `{ onLoad }`
- `src/state/demos/use_async_data_demo.html`: one card per shape
