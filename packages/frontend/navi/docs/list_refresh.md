# A list while it refreshes

When a write touches one item of a list, two questions decide what the user
sees: **what goes back to the network**, and **what stays on screen meanwhile**.
Getting either wrong turns "pause one row" into a full page reload. The same two
questions decide what a list does when the user leaves it and comes back, which
is the second half of this file.

The short answer:

- A write that returns the modified item fixes every list read through an action
  that contains it, with no request and no loading state at all — and, in a
  `<List.Items>` over `GET_RANGE`, every row reading its item with `useById`.
- `useAsyncData(action, { loading: true })` keeps returning the previous data
  while the action re-runs — the list is never taken away unless the component
  throws it away.
- On the way back, the **source** decides whether anything is asked again — not
  the navigation, and not a transition playing between the two pages.

## `loading: true` returns the previous value

During a re-run, `useAsyncData(action, { loading: true })` hands back the
**previous** data with `loading` up. Read `loading` as "what you are displaying
is from before", never as "there is nothing to display": the emptiness test is
`data === undefined`
([data_states.md](./data_states.md#data-and-loading-are-independent)), and a
refresh that failed comes back beside the rows, not in place of them
([data_states.md](./data_states.md#an-error-is-a-message-on-the-screen-not-the-screen)).

`<List loading>` is the first-load answer, not the refresh one: it replaces the
rows with skeletons. Pass it while stale rows exist and they disappear — same
mistake as `loading ? null :`, one level down.

## What updates without a request

An action's `data` is a computation over the resource store, not a snapshot of
its own last response. Any write that puts an item into the store recomputes
every list holding it, while the `GET_MANY` action stays `COMPLETED` — no
request, no loading state, no flicker.

The condition is the whole hinge of the system:

> **the write's callback must return the item, with its key** — `{ id, … }`.

Partial props are fine (`{ id, paused: true }` merges into the stored item); the
key is what cannot be missing. A callback that returns nothing — a `204`, or a
`fetch` whose result is dropped — is refused with a `TypeError` naming the verb
(`game.PATCH must return an object…`), and nothing reaches the store. For a
`204`, return what was written yourself: `{ id, ...props }`.

`DELETE` is symmetric: returning the id drops the item from the store, and every
list containing it drops it too — a `<List.Items>` over `GET_RANGE` included:
the place the row held is asked for again, and the rows after it move up when
the answer lands. So does a row dropped with the one it belonged to
(`onDelete: "cascade"`).

A `<List.Items>` over `GET_RANGE` keeps the objects it was handed, so its rows
follow a write only where they read their item from the store with `useById`
([resource.md](./resource.md#get_range-feeding-a-list-that-loads-as-it-scrolls)).

## A paginated list stays on screen too

A `<List.Items>` reading through `GET_RANGE` draws places in a collection, not a
list of ids, so nothing the store does can fix them: a row that changed tab, or
one that was deleted, moves every row after it one rank up, and only the
collection knows who fills the last place. It is told, and it re-reads by
itself:

```jsx
<List.Items
  count={count}
  itemsAction={NOTIFICATION.GET_RANGE.bindParams({ scope })}
  renderItem={(item, index, { refreshing }) => …}
/>
```

The reader keeps no response, so there is nothing to rerun; what it has is a
signal, bumped by the verbs `rerunOn.GET_RANGE` lists (`["POST", "DELETE"]` by
default — `DELETE` is in there precisely because the store cannot fix places).
A run hearing it asks again **for the window it is drawing**, and keeps drawing
it meanwhile:

| Moment                          | what the run draws   | state        |
| ------------------------------- | -------------------- | ------------ |
| nothing received yet            | skeletons            | loading      |
| re-reading after a first answer | the rows from before | `refreshing` |
| answer received                 | the new rows         | —            |

The items, the scroll position and the item being read all stay. An answer
confirms or replaces the ranks it covers, and nothing else: an item it did not
cover stays drawn as it was, and is asked for again when the window reaches it —
the window keeps moving while the ask is out. A re-read that fails leaves the
items from before on screen, and says so: `renderItem` gets `{ refreshError }`,
and `onRequestStateChange` too, until a re-read answers. While it is in flight, the list carries `navi-refreshing` and
`renderItem` gets `{ refreshing }` — "what you see is from before", never "there
is nothing to see".

An answer is held against what it claims. A write landing while a re-read is
out calls that re-read off and asks again: read before the write, its answer
would put the collection back as it was, in the store as on screen. And an item
an answer holds that the run already holds at another rank says the collection
moved between two reads with nothing saying so — a source paginating by offset,
another user adding a row: the copy held goes, and whatever else the run holds
is read again as the window reaches it.

An app that knows a row is on its way out (it is the one deleting it) says so
itself: it is the one rendering the row, so it draws it loading, muted, or not
at all. The run is not told about rows, only about the collection.

```jsx
// ✗ remounting the run to refresh it: the list reopens where it opens, not
//   where it was being read, and the reader is asked again for that window
<List.Items key={`${scope}:${moved}`} … />
```

## Leaving the screen and coming back

A router renders one branch: opening a row unmounts the list that led to it.
Coming back draws the rows from before, with no first load, because the reader
keeps the collection's **composition** — which rank holds which id, and how many
ranks there are — for each set of resolved bound params:

```
GAME.GET_RANGE { scope: "thread" }  →  { count: 412, byIndex: 0 → "W-ABC", 1 → … }
GAME.GET_RANGE { radar: "R-42" }    →  { count: 18,  byIndex: … }
```

Ids, never rows: the rows are in the store already, shared and live, and a row
dropped from the store simply stops resolving — a composition cannot hold a
stale copy of anything. A run that finds a composition takes the `refreshing`
line of the table above: the rows are on screen while it asks again for the
window it draws. So the two lists an app cannot tell apart from the outside —
one reading `GET_MANY`, one reading `GET_RANGE` — look the same on the way back:
neither blanks, neither shows a first load. What they do behind that is not the
same (next section).

A composition is about the **values** its params hold, not the reader instance:
`GET_RANGE.bindParams({ scope: "thread" })` called from two places reads and
writes the same one. A verb in `rerunOn.GET_RANGE`, or `reader.invalidate()`,
drops the compositions — they stand for an order that is gone;
`reader.revalidate()` keeps them and has the lists on screen ask again for
their window, for a collection that may have moved (the app back from the
background) — and
`memoryBudget` (1000 ranks by default) trims the ranks far from any window,
which are asked for again if the user goes back to them.

A composition lives as long as the document. **Back keeps it; a reload keeps it
only under `keepPageOnScreen`.** Coming back within the same document finds it
on its own. A reload, or a tab the system discarded in the background and the
reader came back to, opens a new document, where the list gets back its
position (kept under its `id`) and nothing to draw there: skeletons, and a first
load. A link opened in another tab is an arrival: the list opens at its start
([scroll.md](./scroll.md#where-the-list-opens-and-where-it-is)). A page kept with
[`keepPageOnScreen`](./resource.md#keeppageonscreen-the-page-on-screen-drawn-again-by-the-next-document)
writes the ranks around the window each list on screen draws, with their rows,
and a reload is then the same return after a longer absence.

### Who decides the re-read — and who does not

The navigation decides nothing. Neither the back button, nor the movement
playing between the two pages: the **source** the list reads through is what
answers, and it answers the same way whether the user arrived by a link, by
`history.back()`, or under a route transition.

| The list reads through          | Coming back to it                                                                                                                                                                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `routeAction` over `GET_MANY`   | **nothing goes out while the answer is held** — `.run()` on a `COMPLETED` instance joins it, only `.rerun()` goes back to the network; held for sure under `keep`, otherwise until the garbage collector takes the instance, and one ask goes out after that |
| `<List.Items>` over `GET_RANGE` | **one ask goes out** — the reader kept ranks, not rows, and revalidates the window it draws                                                                                                                                                                  |

Both are deliberate: an action holding its answer has the answer, while a
composition is a claim about an order that any write elsewhere may have made
false. What a `GET_MANY` list wants on the way back it has to say itself —
`keep` for the answer to be there for sure, `.rerun()` when the route becomes
current again, or a verb in `rerunOn` if a write is what makes it stale.

A `defineRouteTransition` written for the pair changes none of this: a
transition states a relation between two pages (see
[route_transitions.md](./route_transitions.md)) and takes the document's
rendering hold for the one frame the browser needs to photograph it; it never
decides what the page arriving may ask for. A list that stops refreshing after a
transition was added most often saw no revisit at all — a back taken before the
page being opened was ever on screen returns to a list that never left
([route_transitions.md](./route_transitions.md#waiting-for-a-navigation-the-address-is-not-the-page));
otherwise it is a `GET_MANY` list, which was never sure to refresh on its own.

### Watching what the run asks for

A run that decides **not** to ask is invisible from the application's side: it
sends nothing and changes no state, so the network is silent and
`onRequestStateChange` has no request to report — a run that declined and a run
that was never mounted look identical. `debugScroll` is where that difference is
visible, in navi's development build only. Record into an array rather than
printing: the sink is called during rendering, and a `console.log` in the way
can move a timing-sensitive symptom.

```jsx
window.askLog = [];
<NaviDebug debugScroll={(...args) => window.askLog.push(args.join(" "))}>
  <MyList />
</NaviDebug>;
```

One line per pass of the run, whatever the outcome — a pass replaced before its
turn logs nothing, and the ask a window sends once it stands still logs a line
of its own — so no line at all for a revisit means the run never rendered:

```
ask 0-49: sent (revalidating=true holdPending=false count=412)
ask -1--1: nothing missing (revalidating=false holdPending=false count=412)
ask 0-49: held on an item not reached yet (revalidating=true holdPending=true count=412)
```

| outcome                                                    | what it means                                                                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `sent`                                                     | the range on the line went out                                                                                                       |
| `nothing missing`                                          | the run holds every item it draws and has nothing to revalidate                                                                      |
| `held on an item not reached yet`                          | the list is on its way somewhere the window does not frame; only the item it is held on can be asked for                             |
| `the list is moving its window`                            | the list moved its window after this render: the run asks in the list's next pass                                                    |
| `the window outruns the pages: asked once it stands still` | the window left the last page less than 300ms after it was sent: the ask goes out 150ms after the window stops, on a line of its own |
| `already revalidating`                                     | a revalidation sent since the collection last moved is in flight                                                                     |
| `a request still covers this window`                       | what is in flight is still what the list would draw                                                                                  |
| `this range was asked for already`                         | asking again could only produce the same answer                                                                                      |

The state that decides is on the line: `revalidating` — the run knows what it
holds is from before, so a revisit showing `revalidating=false` never restored a
composition, a different problem from `revalidating=true` and no `sent`;
`holdPending` — the list is held somewhere it has not reached; `count` — how
many items the run stands for, `undefined` before its first answer.

## `rerunOn`, verb by verb

`rerunOn` says which verbs invalidate this resource's `GET` / `GET_MANY` /
`GET_RANGE`:

```js
const GAME_RADAR = resource("game_radar", {
  rerunOn: { GET_MANY: ["POST", "DELETE"] },
  …
});
```

Defaults are `{ GET: false, GET_MANY: ["POST"], GET_RANGE: ["POST", "DELETE"] }`:

| Default                         | Why                                                                                                                                                                                                                                                                                 |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET: false`                    | `PUT`/`PATCH` already update the UI through the store; `DELETE` resets the `GET` rather than re-running it, so a deleted item shows nothing instead of a spinner then a 404. Give the deleted case its own UI (an "item not found" panel, a redirect) instead of `GET: ["DELETE"]`. |
| `GET_MANY: ["POST"]`            | Whether a new item belongs in this list depends on filters, pagination, sort — the backend knows, the client does not. `DELETE` is excluded because the store already removes the item from every list.                                                                             |
| `GET_RANGE: ["POST", "DELETE"]` | A slice is a range of places: a row leaving the collection shifts every place after it, which the store cannot do. Add the verb that moves an item in or out of the collection — a `PATCH` that archives, one that changes an item's tab.                                           |

`rerunOn` is read key by key: a key it names replaces that default, a key it
leaves out keeps it. `rerunOn: { GET_RANGE: ["POST", "DELETE", "PATCH"] }`
changes what re-reads the slices and nothing else — `GET_MANY` still reruns after
`POST`. `false` turns a key off. A `withParams()` scope or a relation reads its
own `rerunOn` the same way, against the resource it is declared on.

A write asks again every read that answered, is still out, or failed. A failed
read has nothing else to bring it back: left out, one bad answer during a deploy
would keep a count on its old value until the page reloads. The status does not
matter, since a write can change what a `403` or a `404` answers, so a read that
keeps failing costs one request and one error per write, and never a retry loop.
Two reads stay out: an aborted or never-run one, which nobody is waiting for,
and a head start that failed, which the screen arriving asks for itself.

Adding `PUT`/`PATCH` to `GET_MANY` is the usual over-correction: it costs a
request and a `loading` pass to obtain something the response already contained.
When a `PATCH` "doesn't show", the fix is almost always server-side — return the
updated item — not client-side refreshing.

## Decision table

| What changed                | Re-read the list?                                   |
| --------------------------- | --------------------------------------------------- |
| a field of one item         | no — the write's response is enough                 |
| membership of the list      | yes (`POST`) — the backend decides who belongs      |
| the ORDER of the list       | yes, unless the rows carry their rank (see below)   |
| nothing came back (`204`)   | no — the callback returns `{ id, ...props }` itself |
| a place in a paginated list | yes — a `GET_RANGE` reads places, and places shift  |

## The store stores, it does not sort

Each `*_MANY` action holds its own array of ids; its data is those ids resolved
against the store, in that order. A `PUT_MANY` returning the collection in a new
order updates every item, and sets the order **of the `PUT_MANY` action** — the
`GET_MANY` list keeps the order it already had.

That is the design (a store is not an index), but it has a sharp edge: a
drag-and-drop that "works" on screen — because local state holds the order —
comes back in the old order on the next visit. Which way out depends on what the
rows know:

**Each row carries its rank** (`position`): the screen sorts what it reads, and
the answer of the reorder, every row with its new rank, is all there is to know.
Nothing is read again:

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

`rerunOn: { GET_MANY: false }` is needed here: a plural write counts as its
singular, so a list reread after a `PUT` is reread after a `PUT_MANY` too, unless
the write says otherwise.

**Only the server knows the order**: the list is read again, and the write says
it with `rerunOn: { GET_MANY: true }`.

`optimistic` puts the new ranks on screen before the answer, and the old ones back
if it is refused
([resource.md](./resource.md#shown-before-the-answer-optimistic)). Dragged into
order, the list declares the gesture that way too
([drag_interactions.md](./drag_interactions.md#answered-at-once-optimistic)).

## See also

- [route_transitions.md](./route_transitions.md#waiting-for-a-navigation-the-address-is-not-the-page)
  — why a walk away and back has to wait for the page arriving, and what a list
  does when it did not
- [resource.md](./resource.md) — `resource()`, relations, callback return
  contracts
- [resource.md](./resource.md#dependencies-rerun-after-another-resource-writes)
  — invalidating a resource from another one
