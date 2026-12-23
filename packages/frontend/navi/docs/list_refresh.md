# A list while it refreshes

When a write touches one item of a list, two questions decide what the user
sees: **what goes back to the network**, and **what stays on screen meanwhile**.
Getting either wrong turns "pause one row" into a full page reload. The same two
questions decide what a list does when the user leaves it and comes back.

The short answer:

- A write that returns the modified item updates every list that contains it,
  with no request and no loading state.
- `useAsyncData(action, { loading: true })` keeps returning the previous data
  while the action re-runs. The list leaves the screen only if the component
  throws it away.
- On the way back, the **source** decides whether anything is asked again, not
  the navigation.

## `loading: true` returns the previous value

Read `loading` as "what you are displaying is from before", never as "there is
nothing to display": the emptiness test is `data === undefined`
([data_states.md](./data_states.md#data-and-loading-are-independent)), and a
refresh that failed comes back beside the rows
([data_states.md](./data_states.md#an-error-is-a-message-on-the-screen-not-the-screen)).

`<List loading>` is the first-load answer: it replaces the rows with skeletons.
Pass it while rows exist and they disappear.

## What updates without a request

An action's `data` is computed from the resource store, not a snapshot of its
last response. Any write that puts an item into the store updates every list
holding it, on one condition:

> **the write's callback must return the item, with its key**: `{ id, … }`.

Partial props are fine (`{ id, paused: true }` merges into the stored item). A
callback that returns nothing is refused with a `TypeError` naming the verb. For
a `204`, return what was written: `{ id, ...props }`.

`DELETE` is symmetric: returning the id drops the item from the store and from
every list.

One exception: a `<List.Items>` over `GET_RANGE` keeps the objects it was handed,
so its rows follow a write only where they read their item with `useById`
([resource.md](./resource.md#get_range-feeding-a-list-that-loads-as-it-scrolls)).

## A paginated list stays on screen too

A `<List.Items>` reading through `GET_RANGE` draws places in a collection. A row
deleted moves every row after it one rank up, and only the server knows who fills
the last place. So the run re-reads the window it is drawing after the verbs
`rerunOn.GET_RANGE` lists, and keeps drawing it meanwhile:

```jsx
<List.Items
  itemsAction={NOTIFICATION.GET_RANGE.bindParams({ scope })}
  renderItem={(item, index, { refreshing, refreshError }) => …}
/>
```

| Moment                          | what the run draws   | state          |
| ------------------------------- | -------------------- | -------------- |
| nothing received yet            | skeletons            | loading        |
| re-reading after a first answer | the rows from before | `refreshing`   |
| the re-read failed              | the rows from before | `refreshError` |
| answer received                 | the new rows         | —              |

The scroll position and the item being read stay. The list carries
`navi-refreshing` meanwhile.

An app that knows a row is on its way out (it is deleting it) draws it loading or
muted itself: the run knows about the collection, not about rows.

```jsx
// ✗ remounting the run to refresh it loses the place being read
<List.Items key={`${scope}:${moved}`} … />
```

## Leaving the screen and coming back

Opening a row unmounts the list that led to it. Coming back draws the rows from
before, with no first load: the reader keeps the collection's **composition**
(which rank holds which id, and how many there are) for each set of bound
params. The rows themselves are in the store, so a composition is never a stale
copy of them.

- A verb in `rerunOn.GET_RANGE`, or `reader.invalidate()`, drops the
  compositions: they stand for an order that is gone.
- `reader.revalidate()` keeps them and has the lists on screen ask again for
  their window: the app back from the background.
- **Back keeps a composition; a reload keeps it only under
  [`keepPageOnScreen`](./resource.md#keeppageonscreen-the-page-on-screen-drawn-again-by-the-next-document).**
  Otherwise a reload gives the list its position back (under its `id`), with
  skeletons and a first load.

### Who decides the re-read — and who does not

Neither the back button nor a transition between the two pages decides anything.
The **source** does, however the user arrived:

| The list reads through          | Coming back to it                                                                                                                                               |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routeAction` over `GET_MANY`   | **nothing goes out while the answer is held**: for sure under `keep`, otherwise until the garbage collector takes the instance, and one ask goes out after that |
| `<List.Items>` over `GET_RANGE` | **one ask goes out**, for the window it draws                                                                                                                   |

What a `GET_MANY` list wants on the way back it has to say itself: `keep` for the
answer to be there for sure, `.rerun()` when the route becomes current again, or
a verb in `rerunOn` if a write is what makes it stale.

### Watching what the run asks for

A run that decides not to ask sends nothing and changes no state. In navi's
development build, `debugScroll` says why. Record into an array: the sink is
called during rendering, and a `console.log` there can move a timing-sensitive
symptom.

```jsx
window.askLog = [];
<NaviDebug debugScroll={(...args) => window.askLog.push(args.join(" "))}>
  <MyList />
</NaviDebug>;
```

```
ask 0-49: sent (revalidating=true holdPending=false count=412)
ask -1--1: nothing missing (revalidating=false holdPending=false count=412)
ask 0-49: held on an item not reached yet (revalidating=true holdPending=true count=412)
```

Each line says the range, the outcome in words, and the state that decided. No
line at all for a revisit means the run never rendered. `revalidating=false` on a
revisit means no composition was found.

## `rerunOn`, verb by verb

`rerunOn` says which verbs make this resource's `GET` / `GET_MANY` / `GET_RANGE`
run again:

```js
const GAME_RADAR = resource("game_radar", {
  rerunOn: { GET_MANY: ["POST", "DELETE"] },
  …
});
```

| Default                         | Why                                                                                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET: false`                    | `PUT`/`PATCH` already update the UI through the store. `DELETE` resets the `GET`, so a deleted item shows nothing instead of a 404: give that case its own UI (an "item not found" panel, a redirect). |
| `GET_MANY: ["POST"]`            | Whether a new item belongs in this list depends on filters and sort only the backend knows. `DELETE` is out because the store already removes the item.                                                |
| `GET_RANGE: ["POST", "DELETE"]` | A row leaving shifts every place after it, which the store cannot do. Add the verb that moves an item in or out of the collection: a `PATCH` that archives.                                            |

A key left out keeps its default, and `false` turns it off. A `withParams()`
scope or a relation reads its own `rerunOn` against the resource it is declared
on.

A write also asks again the reads that failed: nothing else would bring them
back. A read that keeps failing costs one request per write, never a retry loop.

Adding `PUT`/`PATCH` to `GET_MANY` is the usual over-correction: a request to
obtain what the response already contained. When a `PATCH` "doesn't show", return
the updated item from the server.

## Decision table

| What changed                | Re-read the list?                                  |
| --------------------------- | -------------------------------------------------- |
| a field of one item         | no: the write's response is enough                 |
| membership of the list      | yes (`POST`): the backend decides who belongs      |
| the ORDER of the list       | yes, unless the rows carry their rank (see below)  |
| nothing came back (`204`)   | no: the callback returns `{ id, ...props }` itself |
| a place in a paginated list | yes: a `GET_RANGE` reads places, and places shift  |

## The store stores, it does not sort

Each list action holds its own array of ids. A `PUT_MANY` returning the
collection in a new order updates every item, and the `GET_MANY` list keeps the
order it had. So a drag-and-drop that "works" on screen, because local state holds
the order, comes back in the old order on the next visit. Two ways out:

**Each row carries its rank** (`position`): the screen sorts what it reads, and
nothing is read again.

```js
const SAVED_SEARCH = resource("saved_search", {
  rerunOn: { GET_MANY: ["POST", "PUT"] },
  GET_MANY,
  PUT,
  writes: {
    order: {
      verb: "PUT_MANY",
      callback: ({ ids }) => post("/me/searches/order", { ids }),
      optimistic: ({ ids }) => ids.map((id, position) => ({ id, position })),
      rerunOn: { GET_MANY: false },
    },
  },
});

const ordered = searches.toSorted((a, b) => a.position - b.position);
```

`rerunOn: { GET_MANY: false }` is needed here because a plural write counts as
its singular: a list reread after a `PUT` is reread after a `PUT_MANY` too.

**Only the server knows the order**: the write says
`rerunOn: { GET_MANY: true }`, and the list is read again.

`optimistic` puts the new ranks on screen before the answer, and the old ones back
if it is refused
([resource.md](./resource.md#shown-before-the-answer-optimistic)). A list
[dragged into order](./drag_interactions.md#answered-at-once-optimistic) declares
the gesture that way too.

## See also

- [route_transitions.md](./route_transitions.md#waiting-for-a-navigation-the-address-is-not-the-page):
  why a walk away and back has to wait for the page arriving
- [resource.md](./resource.md#dependencies-rerun-after-another-resource-writes):
  invalidating a resource from another one
