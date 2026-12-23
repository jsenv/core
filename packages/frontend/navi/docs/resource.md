# resource()

`resource()` models REST state: a reactive store of items, one action per REST
callback, and — the part most often missed — parent/child relations.

```js
import { resource } from "@jsenv/navi";

const GAME = resource("game", {
  GET: ({ id }) => fetchJson(`/games/${id}`),
  GET_MANY: () => fetchJson(`/games`),
  POST: (game) => fetchJson(`/games`, { method: "POST", body: game }),
  PUT: ({ id, ...game }) =>
    fetchJson(`/games/${id}`, { method: "PUT", body: game }),
  PATCH: ({ id, ...props }) =>
    fetchJson(`/games/${id}`, { method: "PATCH", body: props }),
  DELETE: ({ id }) => fetchJson(`/games/${id}`, { method: "DELETE" }),
});
```

Each callback returns the data to upsert into the store:

| Callback                 | Returns                           |
| ------------------------ | --------------------------------- |
| GET / POST / PUT / PATCH | the full item object, `{ id, … }` |
| DELETE                   | the id, or `{ id }`               |
| GET_MANY / POST_MANY / … | an array of item objects          |
| GET_RANGE                | `{ items, start, count }` (below) |

Components read these actions like any other ([actions.md](./actions.md)). An
action's `data` is `undefined` until its callback has answered once, plural
verbs included ([data_states.md](./data_states.md#data-and-loading-are-independent)).

- [`store.upsert()` is not how data enters the store](#storeupsert-is-not-how-data-enters-the-store)
  - [An answer carrying rows of a resource](#an-answer-carrying-rows-of-a-resource)
- [`persist`: the last answer, drawn again after a reload](#persist-the-last-answer-drawn-again-after-a-reload)
- [`keepPageOnScreen`: the page on screen, drawn again by the next document](#keeppageonscreen-the-page-on-screen-drawn-again-by-the-next-document)
- [`GET_RANGE`: feeding a list that loads as it scrolls](#get_range-feeding-a-list-that-loads-as-it-scrolls)
- [Searching the same collection](#searching-the-same-collection)
- [Relations: pick one of the four methods](#relations-pick-one-of-the-four-methods)
  - [Several writes on one item: `writes`](#several-writes-on-one-item-writes)
    - [Shown before the answer: `optimistic`](#shown-before-the-answer-optimistic)
- [Callback return contracts](#callback-return-contracts)
- [When the backend answers a sub-route with the whole parent](#when-the-backend-answers-a-sub-route-with-the-whole-parent)
- [Relations and autorerun](#relations-and-autorerun)
- [Reading a relation](#reading-a-relation)
- [When the child is deleted](#when-the-child-is-deleted)
- [What a read shows while its params move](#what-a-read-shows-while-its-params-move)
- [`withParams()`: a scope with reruns of its own](#withparams-a-scope-with-reruns-of-its-own)
  - [`dependencies`: rerun after another resource writes](#dependencies-rerun-after-another-resource-writes)
- [A function calling the verb, or the instance](#a-function-calling-the-verb-or-the-instance)
- [See also](#see-also)

## `store.upsert()` is not how data enters the store

navi writes the store. Declare the resource and its relations, return the shape
each callback owes, and the write happens. A hand-written `store.upsert()` in
the path of a normal request is the sign of a relation not declared, or a
callback not returning what it should.

`store` is exposed for what is **not** a request of the resource:

- data that came from elsewhere: state rendered by the server, a websocket
  message;
- the parent's fields a **scoped** relation's route answered with
  ([below](#when-the-backend-answers-a-sub-route-with-the-whole-parent)).

A pushed message enters through `store.upsertAnswer(row)`, which compares it in
depth to the row held, so the readers of a row that did not move stay still.
(`store.upsert()` compares each field by reference.) A row the store did not hold
joins no list by itself; read the lists again:

```js
socket.addEventListener("message", (message) => {
  const run = JSON.parse(message.data);
  const known = RUN.store.select(run.id);
  RUN.store.upsertAnswer(run);
  if (!known) {
    RUN.GET_RANGE.invalidate(); // or RUN.GET_MANY.rerun()
  }
});
```

### An answer carrying rows of a resource

Some answers are no resource's rows but carry some: the sections of a profile, a
dashboard, a search answering people and places at once. A club page opened from
one of those cards should still draw the club at once. `carries` says which
objects of the answer are rows of which resource:

```js
const PROFILE_SECTIONS = createAction(
  ({ user }) => fetchJson(`/users/${user}/profile/sections`),
  {
    // { partners, tournaments, clubs: [{ place: { id, … }, games_count }] }
    carries: { "clubs[].place": PLACE },
  },
);
```

A path is properties joined by `.`, with `[]` after an array. Each answer writes
what it finds there into that resource's store. The answer itself stays as it
came: `club.place` is a plain object, and `PLACE.useById(club.place.id)` is the
row followed as it changes. Writing those rows later reruns nothing; say what
makes the answer out of date with `dependencies`.

A resource declares it for the objects inside its rows, by path from the row:

```js
const ME = resource("me", {
  GET: async () => ({ id: "me", ...(await fetchJson("/me")) }),
  carries: { "my_profile.clubs[].place": PLACE },
});
```

A property of the row that is itself a row is a relation (`ME.one("user", USER)`),
not a path here.

## `persist`: the last answer, drawn again after a reload

Some `GET`s are the app: `GET /me` answers who is signed in, what the header and
the tab bar draw. On a reload the previous answer is almost always still true.
`persist` draws it while the request goes out, and names the signal that keeps
the copy:

```js
const mePersistedSignal = stateSignal(undefined, {
  id: "me",
  version: APP_VERSION,
  persists: true,
  type: "object",
});
const ME = resource("me", {
  persist: {
    signal: mePersistedSignal,
    when: () => !viewAsSignal.value,
  },
  GET: () => fetchJson(`/me`),
});
ME.one("user", USER);
ME.many("my_games", GAME);
```

After a reload, the first run of the `GET` holds the kept row: `data` set while
`loading` is `true`, the answer replacing it. The copy follows the store (a
`PUT`, a game joining `my_games`), relations included. Under a
[network policy](./network_policy.md) answering reads from the store, the kept
row answers the `GET`, so a reload with no network reopens on it.

It is meant for a singleton or a handful of rows: one row is kept per params the
`GET` is asked with. For what a page reads, lists included, use
[`keepPageOnScreen`](#keeppageonscreen-the-page-on-screen-drawn-again-by-the-next-document).

What stays the app's:

- **The version.** A deploy that changes the shape of the answer must not draw
  the old one: give the signal's `version` the deployed version. Copies of other
  versions are removed.
- **`when`: is the copy about this session?** A tab viewing as someone else must
  not keep that person's row for the next one. `false` reads nothing, writes
  nothing, and empties the signal. It must read signals: a plain variable is only
  looked at again when the store changes.
- **Sign-out.** Write `undefined` into the signal: the copy is forgotten at once,
  and nothing is written until a `GET` lands again.
- **What the `GET` feeds beside its return value.** The callback does not run on
  a kept row, so counts or flags it sets are not restored.
- **A loading veil** waits on `data` being set, not on the `GET` running, or it
  covers the kept row for the whole request.
- **What is read once and then held.** A form seeded from the kept row freezes
  the previous session's answer. Wait for `answered`
  (`useActionStatus(ME.GET).answered`, `ME.GET.answeredSignal`).

**An identity change is a fresh document.** On sign-out, or switching to another
account: write `undefined` into the kept signals (`persist`,
`keepPageOnScreen`), then `window.location.replace(…)`. navi's `reload()` only
reruns the route actions; the stores and the lists stay, and they are the
previous person's.

## `keepPageOnScreen`: the page on screen, drawn again by the next document

A reload, a pull-to-refresh, a tab the system discarded: a new document opens on
the page that was left, and almost everything that page reads answers the same.
`keepPageOnScreen` keeps what the page on screen reads, one slot, replaced at
each navigation:

```js
const pageKeptSignal = stateSignal(undefined, {
  id: "page",
  version: APP_VERSION,
  persists: true,
  type: "object",
});
// Before the routes start: the first runs are the ones that look.
keepPageOnScreen({
  signal: pageKeptSignal,
  when: () => !viewAsSignal.value,
  always: [MY_GAMES_PAGE],
});
```

| read                                    | kept                                                         |
| --------------------------------------- | ------------------------------------------------------------ |
| a route action on a resource `GET`      | the row, its relations inline                                |
| a route action on a resource `GET_MANY` | the rows in order, written the same way                      |
| any other route action                  | its value                                                    |
| a `<List.Items>` reading a `GET_RANGE`  | the count and the ranks around the window drawn, rows inline |

The next document draws what was kept while the refresh is out: `data` set,
`loading` true. A list comes back as one left and returned to
([list_refresh.md](./list_refresh.md#leaving-the-screen-and-coming-back)).

Not kept:

- **a relationship read** (`.one()`, `.many()`, `.scopedOne()`,
  `.scopedMany()`), unless its owner's row brings it;
- **a value JSON would not bring back as it was**: a function, a `Date` the
  callback built, a `Map`, a class instance;
- **a read that is not a route action**: a search typed on the page, a popup's
  own load.

**Declare the route actions where the app starts.** One made from a plain
callback is recognized by its place among the route actions declared; a module
loaded on demand that declares one moves every one declared after it.

**`always`** names the page an installed app opens on when launched after being
killed: its reads stay kept once the page is left.

`version`, `when`, sign-out and what the reads feed beside their data are the
app's, as for [`persist`](#persist-the-last-answer-drawn-again-after-a-reload).
It costs a JSON write about a second after the page settles, and when the
document may end: tens of kilobytes for a list's window.

To read the same set again when the app comes back to the foreground:
`rerunActions(activeRouteReadsSignal.peek())`. Lists ask again for the window
they draw, their rows kept.

## `GET_RANGE`: feeding a list that loads as it scrolls

A `<List.Items>` asks for the rows it is about to draw and keeps what it gets.
`GET_RANGE` answers one slice at a time:

```js
const GAME = resource("game", {
  GET: ({ id }) => fetchJson(`/games/${id}`),
  GET_RANGE: ({ radar, start, limit }, { signal }) =>
    fetchJson(`/radars/${radar.id}/games?start=${start}&limit=${limit}`, {
      signal,
    }),
  // { items: [{ id, … }, …], start: 20, count: 137 }
});
```

```jsx
<List.Items
  count={radar.match_count}
  itemsAction={GAME.GET_RANGE.bindParams({ radar })}
  renderItem={(game) => <GameCard game={game} />}
/>
```

The callback receives the bound params merged with the range asked for:
`start`, `end`, `limit`, `before`, `after`, `around`, `count`. A bound param of
one of these names is replaced.

- **`end` is included**, as in `Range: items=0-99`. An API whose end is excluded
  is called with `start + limit`.
- It returns **`{ items, start, count }`**: these rows, at this place, out of
  that many. `start` may be omitted unless the list asked with a negative one
  (counting back from the end); `count` defaults to `start + items.length`.

"5 of 83 books", around the list, comes from the run's `onCountChange`, called
with each count a slice brings and `undefined` until one has answered.

The list keeps the object it was handed, and an update replaces the item. A row
that must follow its **own fields** through a write reads them from the store:

```jsx
const GameCard = ({ id }) => {
  const game = GAME.useById(id); // the item as it is now
  …
};
```

`GET_RANGE` is a **reader, not an action**: it has no `data`, and no rerun. A
write listed in `rerunOn.GET_RANGE` makes the lists ask again for the window they
draw, rows staying on screen
([list_refresh.md](./list_refresh.md#a-paginated-list-stays-on-screen-too)). It
lives on the resource or on a `withParams()` of it, not on a relation.

### A question that follows a search field

A reader bound to other params is another collection, and the run draws it from
its first item: no `key` needed. A param following what is typed would make one
request per keystroke; `debounce` on the run waits, and keeps the previous
collection drawn meanwhile:

```jsx
<List.Items
  itemsAction={BOOK.GET_RANGE.bindParams({ q: searchSignal.value })}
  debounce={300}
  onCountChange={(count) => {
    bookCountSignal.value = count;
  }}
  renderItem={renderBook}
/>
```

A `key` following the field defeats it: the run remounts at each keystroke.
Demo: `src/control/demos/integration/1_list_loaded_by_scroll_demo.html`
("Une recherche qui suit la frappe").

## Searching the same collection

A list draws a page, and a search box looks in the whole base for what the page
does not hold. Same entity, same ids: it is the same `GET_MANY`, with one more
param.

```js
const USER = resource("user", {
  GET_MANY: ({ scope, search }, { signal }) =>
    fetchJson(`/users?${new URLSearchParams({ scope, search })}`, { signal }),
});

const pageAction = USER.GET_MANY.bindParams({ scope: "seatable" });
const searchAction = USER.GET_MANY.bindParams(
  computed(() => ({ scope: "seatable", search: searchSignal.value })),
  { debounce: 300 },
);
```

Not a resource of its own, and not a `createAction` beside the resource: those
answer with **detached copies**, which follow no update.

**Two `GET_MANY` on one resource do not compete.** Each bound instance keeps its
own list of ids: clear the search box and every row the page had is still there.
Use `bindParams`, not `withParams`: a word someone typed is not a scope.

What the app keeps of a search once the word changes — the rows picked out of it
— it keeps as **ids**, not objects: an object is a snapshot. Then it reads the
rows as they are now:

- `RESOURCE.useAllByIds(ids)`: those rows, the ones the store no longer holds
  dropped;
- `RESOURCE.useById(id)`: one row;
- `RESOURCE.useArray()`: the whole store, in order of arrival.

None is a hook, so a `.map()` over them is fine, and each re-renders its caller
only when what it returns changes.

**The store keeps what something holds, not everything ever read.** A row a
`GET_RANGE` brought leaves it shortly after no list, render or effect holds it
anymore, so `useArray()` shrinks as lists let go of their rows.

**A row counts as written only when something in it changed.** An answer is
compared in depth: a revalidation returning the same rows re-renders nobody. A
relation changes its row only when the row points at other children.

## Relations: pick one of the four methods

A backend sub-route (`/games/:id/candidates`, `/games/:id/candidates/:userId/seen`)
is a relation. Model it with a relationship method, **not** as an `op`/`type`
discriminator inside a single verb's callback:

```js
// ✗ the anti-pattern this page exists to prevent
PATCH: ({ id, op, ...rest }) => {
  if (op === "candidate") return fetchJson(`/games/${id}/candidates`, …);
  if (op === "score") return fetchJson(`/games/${id}/score`, …);
  …
};
```

One verb dispatching on a string gives up what the store does for you: a loading
and an error per button, per-relation autorerun, a child collection other
components can read. A verb on one relation carrying an id from a **different**
relation (a `group_id` sent to the game × user shares) is the same smell: two
relations spelled as one.

| Situation                                                                                                  | Use                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| The child is an entity with its own store, shared across parents (a user referenced by many games)         | `.one()` / `.many()`                                                                                                     |
| The child only exists inside its owner (a game's candidates, a table's columns)                            | `.scopedOne()` / `.scopedMany()`                                                                                         |
| The relation itself carries fields (`candidate_since`, `seen_at`, `slot`)                                  | `.scopedMany()`: those fields belong to the pair, and would corrupt a shared child for every other reader                |
| A list whose items pair another resource's entity with fields of their own (my contacts, a club's members) | the pair is the row, under a key of its own, and the entity goes under `.one()` on it (below)                            |
| The backend answers every sub-route with the whole refreshed parent                                        | still model the relation, and absorb the response ([below](#when-the-backend-answers-a-sub-route-with-the-whole-parent)) |
| A partial update of the parent itself                                                                      | plain `PATCH` on the parent                                                                                              |
| Several writes on the item itself, none of them a sub-object (cancel, archive, mark as seen)               | one named in [`writes`](#several-writes-on-one-item-writes) each                                                         |

**A row pairing an entity with fields of its own holds the entity as a
relation.** One of my contacts is what links me to someone, and that someone, the
same user their profile shows:

```js
// GET /me/contacts → [{ key: "user:12", contact: { … }, user: { id: 12, … } }, …]
const CONTACT = resource("contact", { idKey: "key", GET_MANY });
CONTACT.one("user", USER, { onDelete: "cascade" });
```

Spread into the row (`{ ...user, key, contact }`), the person is a second copy in
another store, and no write on them reaches the row. A backend answering the row
flat is reshaped in the callback
(`({ key, contact, ...user }) => ({ key, contact, user })`).

**A write whose effect the response does not carry is a modelling bug, not a case
for the client to remember.** A flag kept next to the button dies with the
session: reload, and the row claims the write never happened. Give that relation
its own method and a callback returning what was written, even if the backend
must grow a field for it.

### Several writes on one item: `writes`

An item takes writes that are no sub-object of it: cancel, archive, mark as seen.
Each is named, and is an action of its own beside the verbs:

```js
const ORDER = resource("order", {
  GET,
  PATCH,
  writes: {
    cancel: {
      verb: "PATCH",
      callback: ({ id }) => post(`/orders/${id}/cancel`),
    },
    archive: {
      verb: "PATCH",
      callback: archiveOrder,
      rerunOn: { GET_RANGE: true },
    },
  },
});
<Button action={ORDER.cancel.bindParams({ id })}>Cancel</Button>;
```

It answers as its `verb` does (a `PATCH` returns the item, a `PUT_MANY` an array
of items, a `DELETE_MANY` ids) and is held by the network policy as that verb.
Its `rerunOn` says which reads of this resource it reruns; a read left out
follows the resource's `rerunOn` for its verb. A plural verb is for a route
answering several rows:

```js
const SAVED_SEARCH = resource("saved_search", {
  GET_MANY,
  writes: {
    order: {
      verb: "PUT_MANY",
      callback: ({ ids }) => post("/me/searches/order", { ids }),
      // the items are updated, the list keeps the order it was read in
      rerunOn: { GET_MANY: true },
    },
  },
});
```

A scoped relation takes `writes` as well: seat a player, move one, take one out.
There a plural verb is for a route answering the whole owner:

```js
const GAME_SEATS = GAME.scopedMany("participants", {
  idKey: "slot",
  writes: {
    add: {
      verb: "POST_MANY",
      callback: async ({ id, ...body }) => {
        const game = await post(`/games/${id}/participants`, body);
        return [game.id, game.participants];
      },
    },
    remove: { verb: "DELETE", callback: removeParticipant },
  },
});
```

#### Shown before the answer: `optimistic`

A star pressed, a list reordered: the app knows what the write will answer. The
write says it, from its params, and the items show it as soon as it is called:

```js
const SAVED_SEARCH = resource("saved_search", {
  GET_MANY,
  writes: {
    star: {
      verb: "PATCH",
      callback: starSearch,
      optimistic: ({ id, starred }) => ({ id, starred }),
    },
    order: {
      verb: "PUT_MANY",
      callback: ({ ids }) => post("/me/searches/order", { ids }),
      optimistic: ({ ids }) => ids.map((id, position) => ({ id, position })),
      rerunOn: { GET_MANY: false },
    },
  },
});
const PLACE_PHOTOS = PLACE.scopedMany("photos", {
  writes: {
    // the collection of the owner, where an id stands for the child held
    order: {
      verb: "PUT_MANY",
      callback: orderPhotos,
      optimistic: ({ id, ids }) => [id, ids],
    },
  },
});
```

`optimistic` returns what the callback will answer, in the shape of its verb, or
only the fields the write changes. The answer replaces it; a refusal gives the
fields back, and the error goes where the write's errors go. Writes out at once
may answer in any order: each field shows the newest write that touched it.

It takes the verbs `PUT`, `PATCH`, `PUT_MANY` and `PATCH_MANY`, and throws on
another. An item the store does not hold, an id, and a property holding rows of
another resource wait for the answer. Held by a
[network policy](./network_policy.md), the write shows nothing.

On a list dragged into order, declare the gesture `optimistic` too, or the next
drop waits for this one to be written
([drag_interactions.md](./drag_interactions.md#answered-at-once-optimistic)).

## Callback return contracts

These are not guessable. Each method's JSDoc has them with examples.

**`.one(propertyName, CHILD, …)`**

| Callback      | Returns                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `GET` / `PUT` | the **parent** with the child nested inside: `{ id, session: { id: 10 } }`, `session: null` for none |
| `DELETE`      | the parent id, or `{ id }`                                                                           |

**`.many(propertyName, CHILD, …)`**

| Callback                                | Returns                                                                                             |
| --------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `GET_MANY`                              | the **parent** with the array nested inside                                                         |
| `GET` / `POST` / `PUT` / `PATCH`        | the **child**: upserted, but not joining the parent's array                                         |
| `POST`                                  | also `[parentId, child]`, which appends it to the parent's array                                    |
| `POST_MANY` / `PUT_MANY` / `PATCH_MANY` | an array of children, upserted only, or `[parentId, [child, …]]`, which replaces the parent's array |
| `DELETE` / `DELETE_MANY`                | `[parentId, childId]` / `[parentId, [childId, …]]`                                                  |

**`.scopedOne(propertyName, …)`**: every callback returns
`[ownerId, props | null]`.

**`.scopedMany(propertyName, { idKey, … })`**

| Callback                 | Returns                                                |
| ------------------------ | ------------------------------------------------------ |
| `GET` / `POST` / `PATCH` | `[ownerId, props]`                                     |
| `PUT` (an id rename)     | `[ownerId, oldId, props]`                              |
| `DELETE` / `DELETE_MANY` | `[ownerId, childId]` / `[ownerId, [childId, …]]`       |
| any other `*_MANY`       | `[ownerId, itemArray]`, replacing the whole collection |

For the scoped relations:

- **`undefined` is "not read yet"**: the property holds it until the owner's row
  or a callback speaks for it. `null` (`scopedOne`) or `[]` (`scopedMany`) is an
  answer saying there is none.
- **An owner's answer, or a `*_MANY`, is the whole child**: a field it lacks
  becomes `undefined`. A singular callback's answer merges into the child.
- `ownerId` may be `{ [uniqueKey]: value }` when the owner is known by an
  alternate key.
- An owner the store does not hold is left alone: its next read brings its
  children.
- A scoped child takes relations of its own
  (`TABLE_COLUMNS.one("dataType", DATA_TYPE)`), fed by what the columns'
  callbacks embed. The chained relation declares no callback whose result names
  the child by itself (it throws): two tables can each have an `email`.

## When the backend answers a sub-route with the whole parent

This common REST shape is what makes `op` dispatch attractive: a full-parent
response absorbs into a parent `PATCH` with no thinking. Model the relation
anyway and absorb the response in the callback, since **any `*_MANY` callback but
`DELETE_MANY` replaces the collection**:

```js
const GAME_CANDIDATES = GAME.scopedMany("candidates", {
  idKey: "user_id",
  GET_MANY: async ({ id }) => {
    const game = await fetchJson(`/games/${id}/candidates`);
    return [game.id, game.candidates];
  },
  // the backend returns the refreshed game, not the created candidate
  POST_MANY: async ({ id, ...body }) => {
    const game = await fetchJson(`/games/${id}/candidates`, {
      method: "POST",
      body,
    });
    return [game.id, game.candidates];
  },
});
```

For `.many()`: `GET_MANY` returns the response untouched, and a write is a plural
callback returning `[parentId, children]`. A deletion returns
`[ownerId, deletedId]` from the id already in the params.

The parent's own fields in such a response (a `status`, a `score`) are applied
only where the callback returns the parent (`.one()`'s `GET`/`PUT`, `.many()`'s
`GET_MANY`). A scoped callback writes the relation alone: if the parent's fields
change too, rerun the parent's `GET` or `store.upsert()` the parent.

## Relations and autorerun

Relationship writes do **not** rerun their parent, with one exception:

- a `.scopedMany()` child **`POST`** reruns the owner's `GET`, when its last
  answer embedded that property. Never the owner's `GET_MANY`.

Everything else already carries its result: the updated child, or the whole
collection. Within the relation the usual defaults apply (its `GET_MANY` reruns
after its `POST`), and every relationship method accepts `rerunOn` and
`dependencies`; what it leaves out is its parent resource's.

Splitting a sub-resource out of a parent `PATCH` therefore changes what is
refreshed: when a parent field depends on a child write, say so with
[`dependencies`](#dependencies-rerun-after-another-resource-writes).

## Reading a relation

`contact.user` read in a render is the child as the store holds it, and that
render is drawn again when the child is written. The row and the list holding it
stay the same objects. So anything taken out of a row is a snapshot:

- `{ ...contact }`, which holds the child the spread found;
- a child kept in a variable;
- a value derived in `useMemo(…, [contacts])`: the list does not change when a
  child does, so the derivation never runs again.

Read the relation where it is drawn, or key the derivation on the children.

## When the child is deleted

A deleted child leaves every `.many()` array by itself. For every `.one()`,
decide what the parent is without its child:

| The parent without its child                                                                       | Declare               | Once the child is deleted                                                               |
| -------------------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------- |
| Still something: a game whose organizer deleted their account                                      | nothing               | the parent stays, and its property reads an empty object until the parent is read again |
| Nothing: a row of my contacts (the person), a favourite (the place), a notification about one game | `onDelete: "cascade"` | the parent leaves its store in the same write, and every list and range holding it      |

It is the question `ON DELETE CASCADE` or `SET NULL` answers on the server.

**With the cascade**, nothing listening to the parent's own writes hears it: the
parent wrote nothing. When the child's delete also changes other parents (a merge
moves links onto another account), keep a
[`dependencies`](#dependencies-rerun-after-another-resource-writes) entry on it.
The relation's own `DELETE` only unlinks: the property becomes `null` and the
parent stays. `onDelete` throws on a relation declared on a scoped child.

**Without it, the empty object.** A property whose child is gone, or `null`,
reads as an object with no fields: `game.organizer.name` is `undefined` rather
than throwing. But it is **truthy**, and that is where screens draw dead things:
`game.organizer ? <Avatar … /> : null` draws an avatar of nobody. Test the child
by its id: `game.organizer.id ? … : …`. A list that must never draw a parent
without its child needs the cascade, not a filter in each screen.

## What a read shows while its params move

A binding following a signal moves to another instance when its params change.
What it holds until that instance answers depends on the action
([actions.md](./actions.md#while-the-next-answer-comes)):

| Action                       | Until its answer lands                               |
| ---------------------------- | ---------------------------------------------------- |
| `GET`                        | the row the store holds for these params, or nothing |
| the `GET` of a relation      | nothing                                              |
| `GET_MANY`, a relation's too | the previous list                                    |

The previous list is right for a search. It is false where the list says
something about who it belongs to: one person's partners, on another's profile.
Only the screen knows, so it says it on its binding:

```js
const PARTNERS_ACTION = routeAction(
  PROFILE_ROUTE,
  USER_PARTNERS.GET_MANY,
  () => ({ id: profileIdSignal.value }),
  { inheritData: false },
);
```

## `withParams()`: a scope with reruns of its own

A `POST` reruns every `GET_MANY` of its resource, whatever params each was bound
to. That is wrong for a resource read under several fixed questions at once: a
guest created should not send the admin list back to the network. `withParams()`
binds params into every action and gives the result a rerun scope of its own:

```js
const ADMIN = USER.withParams({ role: "admin" });
const GUEST = USER.withParams({ role: "guest" });

await ADMIN.GET_MANY.run(); // GET_MANY({ role: "admin" })
await GUEST.GET_MANY.run();
await ADMIN.POST({ name: "Bob" }); // reruns ADMIN.GET_MANY, and nothing else
```

The isolation holds in both directions, `USER` itself included. The **store**
stays shared: an item updated through one scope changes everywhere.

**A scope is the object returned, not its params.** Two
`USER.withParams({ role: "admin" })` in two files do not reach each other.
Declare each scope once, and import it.

It scopes a relation as well. Its second argument takes `rerunOn` and
`dependencies` for that scope; what is left out is the resource's. It is for a
scope the code fixes once (a role, a status, a tenant), never for a param the
user types: those results would not refresh after a write on the resource.

### `dependencies`: rerun after another resource writes

A resource whose reads depend on what another resource holds says so, on the
resource or on a scope of it:

```js
const ROLE_WITH_OWNERS = ROLE.withParams(
  { owners: true },
  { dependencies: [DATABASE, TABLE] },
);
```

Any write on a listed resource reruns this one's `GET` and `GET_MANY` already
asked, and invalidates its `GET_RANGE` readers. `DATABASE` and
`DATABASE.withParams(…)` are two dependencies: only the one listed counts. A
sub-route of the parent is a relation, not a dependency.

`on` names the writes that count, when only some change what the reads show, and
`reads` the reads they reach:

```js
const SUMMARY = resource("summary", {
  dependencies: [
    BOOK, // every write
    { resource: VIDEO, on: ["PATCH_MANY", "DELETE"] },
    { resource: PLAYER_GROUP, on: ["addMember"], reads: ["GET_RANGE"] },
  ],
  GET: …,
  GET_RANGE: …,
});
```

- `on` names callbacks, not verbs: `PATCH` covers neither `PATCH_MANY` nor a
  write [named in `writes`](#several-writes-on-one-item-writes) whose verb is
  `PATCH`. An unknown name throws.
- Without `reads`, one write reruns every profile and every list read in the
  session. Name the reads it really changes. (`createAction`'s `dependencies`
  refuse `reads`.)

A resource can only list one declared before it. When two resources each change
what the other shows, give a function:

```js
const USER = resource("user", {
  dependencies: () => [
    { resource: PLAYER_GROUP, on: ["addMember", "removeMember"] },
  ],
  GET,
});
const PLAYER_GROUP = resource("player_group", {
  dependencies: [USER],
  GET,
  writes: { addMember, removeMember },
});
```

A cycle is fine: a rerun is one hop, and it reruns reads only.

## A function calling the verb, or the instance

```jsx
// a function that calls the verb — the nominal form
<Button action={() => GAME_CANDIDATES.POST({ id: game.id, user_id })}>
  Accept
</Button>

// the instance, bound to its params
<Button action={GAME_CANDIDATES.POST.bindParams({ id: game.id, user_id })}>
  Accept
</Button>
```

Either way the button is busy while the write runs, shows the error if it fails,
and the store and the reruns are the same. The instance adds two things:

- **identity.** A run started in one place is visible from another: a user row in
  a side explorer going loading while the main page renames that user.
- **the verb.** Under a [network policy](./network_policy.md), a control holding a
  write verb's instance is read-only before the press and says why. The function
  form is accepted and fails after it, unless the control says its `actionVerb`.

Where neither pays, the plain function is more direct. Either way, read
afterwards the store or the instance that ran, never the verb
([actions.md](./actions.md#the-answer-is-kept-on-the-instance-that-ran)).

What loses everything is a callback going around the verb:

```jsx
// ✗ no resource run at all: nothing updates the store, nothing is invalidated
<Button
  action={() => fetch(`/games/${game.id}/candidates`, { method: "POST" })}
>
  Accept
</Button>
```

## See also

- [list_refresh.md](./list_refresh.md) — what re-runs after a write, and what
  stays on screen while it does
- [actions.md](./actions.md) — action lifecycle, `bindParams`, `useAsyncData`
- [network_policy.md](./network_policy.md) — the policy that keeps requests from
  going out
