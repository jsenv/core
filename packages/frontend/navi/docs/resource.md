# resource()

`resource()` models REST state: a reactive store of items, one action per REST
callback, and — this is the part most often missed — parent/child relations.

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

Actions are read in components through the action system (`useAsyncData`,
`<Button action>`, …) — see [actions.md](./actions.md). An action's `data` is
`undefined` until its callback has answered once, plural verbs included
([data_states.md](./data_states.md#data-and-loading-are-independent)).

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
the path of a normal request of the resource is the sign that something is
missing: a relation that is not declared, or a callback that does not return
what it should.

`store` is exposed for what is **not** a request of the resource, where writing
it yourself is the point:

- seeding it with data that came from elsewhere — state rendered by the server,
  a websocket message (the resource's own last answer is not "elsewhere": that
  is [`persist`](#persist-the-last-answer-drawn-again-after-a-reload), below);
- absorbing the parent fields a **scoped** relation's route answered with: a
  `.scopedOne()`/`.scopedMany()` callback writes the relation and nothing else
  (see [When the backend answers a sub-route with the whole
  parent](#when-the-backend-answers-a-sub-route-with-the-whole-parent)).

A pushed message is an answer — JSON, every object in it new — and enters
through `store.upsertAnswer(row)`, which compares it in depth to the row held:
the readers of a row that did not move stay still. `store.upsert()` compares
each field by reference, so a pushed row equal to the one held re-renders its
readers as soon as it carries a nested object. The store is not a list: a row
it did not hold joins no `GET_MANY` and no `GET_RANGE` composition. Read again
what it belongs to, as a `POST` of the resource would:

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

A list that loads its rows a slice at a time is **not** one of those cases —
that is `GET_RANGE`, below. Nor is an answer that carries rows of a resource
inside something else: that is `carries`, next.

### An answer carrying rows of a resource

Some answers are no resource's rows but carry some: the sections of a profile
(partners, tournaments, the clubs played at, together), a dashboard, a search
answering people and places at once. Nobody writes to them, so modelling them
as resources buys nothing. But the places inside are places: a club page opened
from one of those cards should draw the club at once, the way it does from a
list of places ([data_states.md](./data_states.md#data-and-loading-are-independent)).
`carries` says which objects of the answer are rows of which resource:

```js
const PROFILE_SECTIONS = createAction(
  ({ user }) => fetchJson(`/users/${user}/profile/sections`),
  {
    // { partners, tournaments, clubs: [{ place: { id, … }, games_count }] }
    carries: { "clubs[].place": PLACE },
  },
);
```

A path is properties joined by `.`, with `[]` after an array: each of its
entries is followed. Each answer writes what it finds there into the resource's
store, compared in depth as an answer is, and the row stays there as a `.one()`
child of the answer would. The answer itself is left as it came:
`club.place` is the plain object the card draws, `null` where the server said
`null`. The row the store holds, followed as it changes, is
`PLACE.useById(club.place.id)`. Writing those rows later reruns nothing; what
makes the answer out of date is still said with `dependencies`.

A resource declares it for the objects inside its rows, by path from the row:

```js
const ME = resource("me", {
  GET: async () => ({ id: "me", ...(await fetchJson("/me")) }),
  carries: { "my_profile.clubs[].place": PLACE },
});
```

Every write of a row (any verb, a list, a range, a relation bringing it)
writes them, and the row holds them in their store while it carries them, as
`.one()` holds its child. A property of the row that is itself a row stays a
relation (`ME.one("user", USER)`): the row then reads the child as the store
holds it. `carries` is for the objects a relation cannot name, deeper in the
row.

A hand-written `PLACE.store.upsertAnswer(club.place)` in the callback is the
missing `carries`: the app deciding, read by read, what navi decides for a
relation.

## `persist`: the last answer, drawn again after a reload

Some `GET`s are the app — `GET /me` answers who is signed in, what the header
and the tab bar draw — and on a reload, or an app reopened from the home screen,
waiting for them is pure loss: the previous answer was on screen a moment ago
and is almost always still true. `persist` puts that reload on the second line
of the table in [data_states.md](./data_states.md#data-and-loading-are-independent)
— the last known row drawn, the request out behind it — and names the signal
that keeps the copy, a `stateSignal` that persists:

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

The copy follows the store — a `PUT` on the item, a game joining `my_games`
rewrite it, a second after the item last moved and whenever the document may
end (hidden, frozen or left); what the item reaches through its relations is
read then — and the first run of the `GET` draws it as its provisional value:
`data` set while `loading` is `true`, the answer replacing it. Under a network
policy answering reads from the store, the kept row answers the `GET`
([network_policy.md](./network_policy.md)): a reload with no network reopens on
it. A plain `signal()` keeps the copy for the page's lifetime, which is what a
test wants.

What stays the app's, because only the app knows:

- **the key.** A deploy that changes the shape of the answer must not draw the
  old one: the signal's `version` says what makes a copy unusable — the
  deployed version. It is stored under `me@<version>`, and creating the signal
  removes the copies every other version left (and one stored under the bare
  id), so a device does not keep one per deploy it ever opened.
- **`when`: is the copy about this session?** A tab viewing as someone else, an
  account being switched — the row is somebody's, and must not be kept for the
  next person. `when` is read whenever the copy is about to be read or written:
  `false` reads nothing, writes nothing, and empties the signal. It is a
  function so it can read a signal, and it has to: a plain variable is only
  looked at again when the store changes.
- **the moment, not the state.** Sign-out is something that happens, not a
  condition that holds: writing `undefined` into the signal forgets the copy at
  once, and nothing is written until a `GET` lands again. The store rows stay —
  the screen keeps what it shows until the app resets the action.
- **what the `GET` feeds beside its return value.** Counts, badges, a feature
  flag set from the response are the app's signals, not the row: they are not
  kept, and the callback does not run on a kept row.
- **the veil.** A loading screen waiting on the `GET` being `running` stays over
  the drawn row for the whole request. It waits on `data` being set — the
  emptiness test of data_states.md — and the refresh is shown as usual.
- **what is read once.** The kept row is drawn as data, so a value taken from
  it once and then held — a form seeded with the phone number, a choice made
  from the row as it opened — freezes the previous session's answer. Such a
  reader waits for `answered` (`useActionStatus(ME.GET).answered`, or
  `ME.GET.answeredSignal`): false while the kept copy stands in, true once
  this document's `GET` has landed.

**An identity change is a fresh document.** Sign-out, switching to another
account, taking an invited account, leaving a "view as": write `undefined` into
the kept signals (`persist`, `keepPageOnScreen`), then
`window.location.replace(…)`. navi's `reload()` reruns the route actions only;
the stores, the component reads and the lists' compositions stay, and they are
the previous person's. A list of things to reset one by one is a list nobody
can tell is complete.

What the copy is not:

- **an answer.** The `GET` goes out every time; a screen must not read `data` as
  "the server confirmed" — that is `loading`, and the two are independent.
- **a store on disk.** One row per params key, `GET` only: meant for a singleton
  or a handful of rows, not a resource whose `GET` is asked for every id. What
  the page on screen reads, lists included, is
  [`keepPageOnScreen`](#keeppageonscreen-the-page-on-screen-drawn-again-by-the-next-document),
  below.
- **seeded at declaration.** The row enters the store at the first run of the
  `GET`, once the relations are declared, so its relation values are normalized
  as a real answer's are. `ME.store` read before that first run is empty.

## `keepPageOnScreen`: the page on screen, drawn again by the next document

A reload, a pull-to-refresh, a tab the system discarded in the background: a
new document opens at the same address, on the page that was left, and what
that page reads almost always answers what it answered a moment ago. `persist`
keeps one row of one resource. A page reads several things, lists included,
and which ones depends on the page. `keepPageOnScreen` keeps that set, one
slot, replaced when the user moves:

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

**The unit is the page, not the resource.** One resource is read by several
screens: `GAME.GET` for any game opened, `USER.GET_MANY` for a tab and for
every search. Kept per resource, that is every game ever opened. The page's
reads are what navi already runs for it: the route actions asking something for
the page (`activeRouteActionsSignal`), and the compositions the `<List.Items>`
on screen read. A navigation replaces the slot with the next page's reads.

The same reads are what the app reads again when it comes back to the
foreground: `rerunActions(activeRouteReadsSignal.peek())`. That set is the
route actions without the page's code, plus the `GET_RANGE` readers of the
lists on screen; a reader handed to `rerunActions` revalidates — its lists ask
again for the window they draw, their rows kept, and every composition stays
(`reader.revalidate()`, where `invalidate()` would send the lists off screen
back to skeletons).

What is kept, for the next document's first run of the same read with the same
params:

| read                                    | kept                                                         |
| --------------------------------------- | ------------------------------------------------------------ |
| a route action on a resource `GET`      | the row, its relations inline                                |
| a route action on a resource `GET_MANY` | the rows in order, written the same way                      |
| any other route action                  | its value                                                    |
| a `<List.Items>` reading a `GET_RANGE`  | the count and the ranks around the window drawn, rows inline |

A resource read is kept as rows because its value is ids, and ids name rows the
next document's store does not hold. The rows re-enter the store. Any other
route action (a summary, a preview the server composes) holds its answer as its
value, and that value is what is kept. A route action draws what was kept as its
provisional value: `data` set while `loading` is `true`, the answer replacing
it. Some of it will be out of date by then, which is the point: it is on screen
while the refresh is out. The list finds it as a composition it left
([list_refresh.md](./list_refresh.md#leaving-the-screen-and-coming-back)): every
rank stale, one request for the window. Under a network policy answering reads
from the store, a resource read completes with what was kept
([network_policy.md](./network_policy.md)).

What is not kept, and why:

- **a relationship read** (`.one()`, `.many()`, `.scopedOne()`,
  `.scopedMany()`). Its answer enters the store through its owner: the parent
  row it is nested in, or the store of the owner it is scoped to. It is not rows
  of its own that could be written back alone.
- **a value JSON would not bring back as it was.** The slot is written as JSON:
  a function (a page's code is a route action too), a `Date` the callback built,
  a `Map`, a class instance would come back as something else, and a screen
  calling `.getTime()` on a string breaks. Such a value is left out, and its
  route action draws its first load as before. An answer read from JSON is
  plain data already.
- **a read that is not a route action**: a search typed on the page, a popup's
  own load. Declaring which route reads it is what makes a read part of the
  page.

A read writes what it shows once it has answered in this document. Until then
the slot keeps what the previous document kept for it, never what the read
shows meanwhile: an answer handed over from other params (a list standing in
for the next search) is not about these. The write waits for the page to settle
and is flushed whenever the document may end — hidden, frozen or left, the
moments the system may discard it. Between those moments a navigation goes
through half-built pages: the route matched but its list not mounted, or the
page left still drawn under a transition.

**Declare the route actions where the app starts.** A route action that is not
a resource read is most often an action made from a callback, named
`"anonymous"`, and a page has several. The next document recognizes it by its
place among the route actions declared, which the same build declares in the
same order. A route action declared by a module loaded on demand moves every one
declared after it. The params are part of the key, so a mix-up needs the same
place and the same params, and a deploy starts clean anyway (the version in the
signal's `id`).

**The start page.** An installed app launched after being killed opens at its
start address, not on the page that was left. The reads made while a route of
`always` matches stay kept once that page is left, until the next visit
replaces them.

What stays the app's, as for `persist`: **the key** (the deployed version in the
signal's `id`), **`when`** (`false` reads nothing, writes nothing, and empties
the signal), and **the moment**: sign-out writes `undefined` into the signal,
whatever page it holds, and nothing is written again until a read lands. Also
**what the reads feed beside their data**: a count the app sets from an answer
is its own signal to keep. When a list's opening position comes from such a
count, `defaultScrolled` follows the fresh value as long as nobody has moved the
list ([scroll.md](./scroll.md#where-the-list-opens-and-where-it-is)).

What it costs: the page's reads are written out — rows and relations inline —
when the slot is written, not as the page moves: a second after the page last
changed (a read landing, a navigation, a list's window moving past a step), and
whenever the document may end. A row changing in between is written with the
next write. A list's window with its rows inline is tens of kilobytes.

## `GET_RANGE`: feeding a list that loads as it scrolls

A `<List.Items>` asks for the rows it is about to draw and keeps what it gets.
`GET_RANGE` is the resource's answer to that question, one slice at a time:

```js
const GAME = resource("game", {
  GET: ({ id }) => fetchJson(`/games/${id}`),
  GET_RANGE: ({ radar, start, limit }) =>
    fetchJson(`/radars/${radar.id}/games?start=${start}&limit=${limit}`),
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

The callback receives the bound params merged with the range the list asks for
(`start`, `end`, `limit`, `before`, `after`, `around`, `count`) — a bound param
of one of these names is replaced by the range's — and `{ signal }`, aborted
when the window moves on before the slice arrives, and when a write moves the
collection (the slice is then asked again). A list that leaves — unmounted, or
drawing another collection — lets it finish, and the answer is kept for the
next list of that collection. `end` is the last place asked
for, included, as in `Range: items=0-99`: `limit` is `end - start + 1`, and an
API whose end is excluded is called with `start + limit`. It returns a range the
way a `Content-Range` does: **`{ items, start, count }`** — these rows, at this
place, out of that many. `start` may be omitted when the list asked for one at
or after `0` (a negative `start` counts back from the end, and the source must
then say where the slice landed); `count` defaults to `start + items.length`.
The items are upserted on their way in, so the list draws store items, never
copies of the JSON.

The count is also what the screen around the list says — "5 of 83 books". The
run hands it out with `onCountChange`: `undefined` until a slice has answered,
then each count a slice brings, and again for each collection the run draws, so
the number always belongs to the rows on screen.

But the list keeps the object it was handed, and an update replaces the item
object (the store holds values, which is what makes a change detectable). So a
row that must follow its **own fields** through a write reads them from the
store:

```jsx
const GameCard = ({ id }) => {
  const game = GAME.useById(id); // the item as it is now
  …
};
```

Relations are not concerned: they are keyed by owner, and a row reading
`game.candidates` reads the shared collection whatever object carries it.

`GET_RANGE` is a **reader, not an action**: it keeps no response and takes no
place in the rerun graph — the list already holds the slices it received, and a
`POST` invalidating "the collection" would otherwise send every slice ever
loaded back to the network at once. What it keeps is the collection's
composition, so a list coming back finds it drawn
([list_refresh.md](./list_refresh.md#leaving-the-screen-and-coming-back)), and a
verb listed in `rerunOn.GET_RANGE` makes it ask again for the window it draws,
rows staying on screen
([list_refresh.md](./list_refresh.md#a-paginated-list-stays-on-screen-too)). A
slice still out when that happens is called off and asked again, whoever
awaits it: read before the write, it would put the rows back in the store as
they were. It
reads a collection, so it lives on the resource (or on a `withParams()` of it),
not on a relation.

### A question that follows a search field

A reader bound to other params is another collection, and the run draws it
from its first item — it needs no `key` for that. A param following what is
typed then makes one collection per key, and one request each, each one sent
and answered. `debounce` on the run
waits for the reader to hold still, and keeps the collection from before drawn
meanwhile, `refreshing`:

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

A `key` that follows the field defeats it: the run remounts at each key, and
its wait with it. Demo: `src/control/demos/integration/1_list_loaded_by_scroll_demo.html`
("Une recherche qui suit la frappe").

## Searching the same collection

A screen showing a collection soon asks a second question about it: the list
draws a page, a search box goes looking in the whole base for what the page does
not hold. Same entity, same ids — so it is the same `GET_MANY`, with one more
param:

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

Not a resource of its own, and not a `createAction` sitting beside the resource:
those answer with **detached copies** — the user a search found is a different
object from the same user everywhere else on screen, it does not follow an
update, and a mutation writes to the one it is not. The resource's own
`GET_MANY` upserts what comes back like any other read, so one object per user
answers both questions.

**Two `GET_MANY` on one resource do not compete.** Each bound instance keeps its
own array of ids (none until it has answered) and resolves it against the shared
store, so answering the search leaves the page's list as it was — clear the
search box and every row it had is still there. It is `bindParams`, not
`withParams`: a word someone typed is not a scope
([`withParams()`](#withparams-a-scope-with-reruns-of-its-own)).

The lifecycle a search wants comes with being an action, read with
`useAsyncData(searchAction, { run: true, loading: true })`
([actions.md](./actions.md#params-bindparams-and-calling-the-action)): the typing
is debounced by the binding, `loading` is up while a word is in flight, and a
word already asked is answered by the instance that asked it, with no second
request.

What stays the app's is what to KEEP of a search once the word changes — the
rows someone picked out of it and expects to still see under the next word.
Keep their **ids**, not the objects: an object is a snapshot, and it stops
following its row the moment anything writes to it. `RESOURCE.useAllByIds(ids)`
reads those rows as they are now — the ids the store no longer holds drop out —
`RESOURCE.useById(id)` one row, `RESOURCE.useArray()` the whole store. None is a
hook (a `.map()` over them is fine), and each subscribes the render that calls
it to what it returns: a card reading its own row stays still while other rows
of the store are written. An entry of `useAllByIds` given by a unique key rather
than by id is found by reading the whole store, and that read follows it too.

The store keeps what something holds, not everything ever read: a row a
`GET_RANGE` brought leaves it a second or two after nothing holds it anymore —
the list that drew it, the composition naming it, a render or an effect reading
it, a write of its own — without a removal anyone hears. `useArray()` shrinks
as lists let go of their rows, and lists the rows in the order they arrived.

A row counts as written only when something in it changed:

- **An answer** is compared in depth to the row held: a revalidation returning
  the same rows keeps every one of them — though parsed JSON makes every nested
  object a new one — and their readers stay still.
- **A relation** changes its row when the row points at other children; the
  children themselves are followed through the relation — `game.place.label`
  read in a render re-renders it when the place is written, and the game row
  stays the one it was ([what a copy of it keeps](#reading-a-relation)).
- **A value written with `store.upsert()`** is compared by reference: a new
  object is a change, whatever it holds.

## Relations: pick one of the four methods

A backend sub-route (`/games/:id/candidates`, `/games/:id/candidates/:userId/seen`)
is a relation. Model it with a relationship method. Do **not** encode it as an
`op`/`type` discriminator inside a single verb's callback:

```js
// ✗ the anti-pattern this page exists to prevent
PATCH: ({ id, op, ...rest }) => {
  if (op === "candidate") return fetchJson(`/games/${id}/candidates`, …);
  if (op === "score") return fetchJson(`/games/${id}/score`, …);
  …
};
```

One verb dispatching on a string gives up everything the store does for you:
per-operation action state (loading/error per button), per-relation autorerun,
and a child collection that other components can read. The same smell wears a
second coat: a verb on one relation carrying an id from a **different** relation
— a `group_id` sent to the game × user shares, which the server expands into
people — is two relations spelled as one, and the one the gesture is about
(game × group) ends up with no rows and nothing for its row on screen to read.

| Situation                                                                                                                                | Use                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| The child is a first-class entity with its own store, shared across parents (a user referenced by many games)                            | `.one()` / `.many()`                                                                                                                |
| The child only exists inside its owner, with no identity outside it (a game's candidates, a table's columns)                             | `.scopedOne()` / `.scopedMany()`                                                                                                    |
| The relation itself carries fields (`candidate_since`, `seen_at`, `slot`)                                                                | `.scopedMany()` — those fields belong to the pair; putting them in a shared child store corrupts that entity for every other reader |
| A list whose items pair another resource's entity with fields of their own (my contacts, a club's members, a tournament's registrations) | the pair is the row, under a key of its own, and the entity goes under `.one()` on it; never spread into the row (see below)        |
| The backend answers every sub-route with the whole refreshed parent                                                                      | still model the relation; absorb the response with a plural callback (see below)                                                    |
| A genuine partial update of the parent itself (cancel a game)                                                                            | plain `PATCH` on the parent                                                                                                         |
| Several writes on the item itself, none of them a sub-object (cancel, archive, mark as seen)                                             | one named in [`writes`](#several-writes-on-one-item-writes) each                                                                    |

Singular vs plural is about the relation, not the verb: `.one`/`.scopedOne` for a
single sub-object, `.many`/`.scopedMany` for a collection.

**A row pairing an entity with fields of its own holds the entity as a
relation.** One of my contacts is what links me to someone (games together,
favourite) and that someone, the same user their profile shows. The row is the
pair, keyed by it: a resource of its own, or a `.scopedMany()` of an owner the
store holds (a club's members). The person goes under `.one()`:

```js
// GET /me/contacts → [{ key: "user:12", contact: { … }, user: { id: 12, … } }, …]
const CONTACT = resource("contact", { idKey: "key", GET_MANY });
CONTACT.one("user", USER, { onDelete: "cascade" });
```

The row is nothing without the person, so it leaves when they are deleted
(`onDelete: "cascade"`, see [When the child is deleted](#when-the-child-is-deleted)).

Spread into the row (`{ ...user, key, contact }`), the person is a second copy
in another store. Their profile read again, a write on them, a search that finds
them: none of these reach the row, and the list shows the old person until it is
read again. A [`dependency`](#dependencies-rerun-after-another-resource-writes)
rereading the list after every write that might change the person is the same
copy, refreshed by hand, and it misses the writes nobody listed. A backend
answering the row flat is reshaped in the callback
(`({ key, contact, ...user }) => ({ key, contact, user })`). It is the mirror of
the row above it: the pair's fields written into the entity's store corrupt it
for every reader, the entity's fields written into the pair's row go stale.

**A write whose effect the response does not carry is a modelling bug, not a
case for the client to remember.** The row on screen claiming "this happened"
reads the store, which holds only what responses carried; whatever the screen
memorizes instead lives on the client and dies with the session — reload, and
the row confidently claims the write never happened. The fix is on the shape —
give that relation its own relationship method and a callback returning what was
written, even when the backend must grow a field for it — never a flag next to
the button.

### Several writes on one item: `writes`

An item takes writes that are no sub-object of it: cancel, archive, mark as
seen, star. The first can be its `PATCH`; the others are named, each one a
write of its own:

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

A write's name is its own: never a verb's, in any case (`post`, `Patch`,
`get_many`…), nor a member the resource already exposes (`store`, `one`,
`scopedMany`, `withParams`…). Declaring the resource throws otherwise.

`ORDER.cancel` is an action beside the verbs: its own loading and error on the
button that runs it, held by the network policy as its `verb`, and answered as
that verb is (a `PATCH` returns the item, which is upserted). Its `rerunOn` says
which reads of this resource it reruns; a read it leaves out follows `rerunOn`
for its verb. A dependent names it like a callback —
`{ resource: ORDER, on: ["cancel"] }` reruns after a cancel, not after an
archive — and a resource listed bare counts it with every other write.

A route answering several rows (a reorder, a bulk archive, "mark all as seen")
is named with a plural verb, and answers as that verb does: an array of items
for `POST_MANY`, `PUT_MANY` and `PATCH_MANY`, of ids for `DELETE_MANY`. In
`rerunOn` a plural verb counts as its singular: a `PUT_MANY` reruns what `PUT`
does.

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

Items carrying their rank need no reread, and then the write has to say so
([list_refresh.md](./list_refresh.md#the-store-stores-it-does-not-sort)).

A scoped relation takes `writes` as well. A sub-collection with several
writes — seat a player, move one, take one out — is a `.scopedMany()` naming
each of them, never `op`s dispatched inside the owner's `PATCH`. There a plural
verb is for a route answering the whole owner (a `.scopedOne()` takes the
singular verbs only):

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
    move: { verb: "PATCH_MANY", callback: moveParticipant },
    remove: { verb: "DELETE", callback: removeParticipant },
  },
});
const ALERT = resource("alert", {
  dependencies: [{ resource: GAME_SEATS, on: ["add", "remove"] }],
  GET,
});
```

Each answers in the relation's shape for its verb — `[ownerId, items]` for a
plural one, which replaces the collection and reruns nothing on the owner
([Relations and autorerun](#relations-and-autorerun)).

#### Shown before the answer: `optimistic`

A star pressed, a list reordered: the app knows what the write will answer, and
waiting for it is a wait for nothing. The write says it, from its params, and the
items held show it as soon as the write is called:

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
only the fields the write changes; nothing (`undefined`) when there is nothing to
show for these params. The store is written before the call returns, so inside a
view transition the new picture has it. Then:

- **the answer** replaces what was shown, and confirms the fields it does not
  carry;
- **a refusal** — the callback rejecting, its answer invalid, the run aborted —
  gives the fields back, and the error goes where the write's errors go;
- **two writes out at once** may answer in any order. Each field shows the
  newest write that touched it: an older answer does not bring back the order of
  before, and an older refusal takes nothing from a newer write;
- **a read answering meanwhile**, which may have left before the write, is kept
  behind what is shown, for a refusal to give back;
- **the app writing the field itself** meanwhile (`store.upsert`) is shown over
  it, until the answer: a refusal gives back nothing there.

Held by a [network policy](./network_policy.md), the write shows nothing.

It shows a change on what is held, so it takes the verbs `PUT`, `PATCH`,
`PUT_MANY` and `PATCH_MANY`; declared on another, it throws. An item the store
does not hold is not created from the fields of a write. Its id, and the
properties holding rows of another resource (a relation, `carries`), wait for the
answer.

On a list dragged into order, the gesture is declared `optimistic` too, or the
next drop waits for this one to be written
([drag_interactions.md](./drag_interactions.md#answered-at-once-optimistic)).

## Callback return contracts

These are not guessable — each relationship method has its own shape, written
out with an example in its JSDoc:

- **`.one(propertyName, CHILD, { GET, PUT, DELETE })`** — `GET`/`PUT` return
  the **parent** with the child nested inside (`{ id, session: { id: 10 } }`,
  `session: null` for none); `DELETE` the parent id, or `{ id }`. A parent
  `GET`/`POST` that embeds the child inline works too.
- **`.many(propertyName, CHILD, callbacks)`** — `GET_MANY` returns the
  **parent** with the array nested inside; `GET`/`POST`/`PUT`/`PATCH` the
  **child**, upserted into the child store but not joining the parent's array;
  `POST` `[parentId, child]` upserts the child **and** appends it to the
  parent's array (putting someone in a group); `POST_MANY`/`PUT_MANY`/`PATCH_MANY`
  an array of children, upserted only, or `[parentId, [child, …]]`, which also
  replaces the parent's array; `DELETE` `[parentId, childId]`, `DELETE_MANY`
  `[parentId, [childId, …]]`. A `POST` never renames, so its array is always the
  join; a child is never an array, so a plural answer is never ambiguous. A
  parent the store does not hold yet is left alone: its array comes with its
  next read.
- **`.scopedOne(propertyName, callbacks)`** — every callback returns
  `[ownerId, props | null]`; the property is `undefined` until the owner's row
  or a callback speaks for it, `null` when that answer holds none. An owner
  the store does not hold yet is left alone: the answer is the action's value,
  and the owner's next read brings its child. An owner answer embedding the
  property is the whole child: a field the held child has and the answer
  lacks becomes `undefined`, since nothing else holds a part of it. A
  callback's answer merges into the child, as a write may answer only the
  part it wrote, and so does an app write through the owner
  (`store.upsert({ id, profile: { bio } })`). After `null`, the next child
  starts from what it receives alone. A changed child is a new object, as a
  changed row is: a component handed it as a prop renders again.
- **`.scopedMany(propertyName, { idKey, … })`** — `[ownerId, props]`; `PUT` (an
  id rename) `[ownerId, oldId, props]`; `DELETE` `[ownerId, childId]`; any
  `*_MANY` `[ownerId, itemArray]`, which replaces the whole collection;
  `DELETE_MANY` `[ownerId, [childId, …]]`. `idKey` names the child's own key
  inside its owner (`"id"` by default). The property is `undefined` until the
  owner's row carries it or a `*_MANY` answers for that owner, `[]` when that
  answer holds none: an owner row from a list that does not embed it reads
  `undefined`, as a scopedOne does. Where the collection arrives — a
  `*_MANY` answer, an owner answer embedding the property — each child is set
  to what it received: a field the held child has and the answer lacks becomes
  `undefined`, since nothing else holds a part of a scoped child (a seat
  changing hands keeps nothing of whoever sat there). A singular answer merges
  into the child, as it may carry a part of it.

`ownerId` may be `{ [uniqueKey]: value }` when the owner is known by an
alternate key: children read that way before their owner arrives are its own
once it does. The children belong to that owner row, not to the key — a table
dropped and created again under the same name starts on none of the old one's
columns — and they leave with it, letting go of what their own relations hold:
at once when it is deleted, and when the lists that brought it let it go, once
no read of the children names it. A scoped child takes relations of its own —
`TABLE_COLUMNS.one("dataType", DATA_TYPE)`, fed by what the columns' callbacks
embed — but none of the callbacks whose result names the child by itself
(`.one()`'s `GET`/`PUT`/`DELETE`, `.many()`'s `GET_MANY`/`DELETE`/`DELETE_MANY`,
every scoped callback): a column exists only inside its table, and two tables
can each have an `email`. Declaring one throws.

## When the backend answers a sub-route with the whole parent

This is the common REST shape, and it is the reason `op` dispatch feels
attractive: a full-parent response absorbs into a parent `PATCH` with no
thinking. Model the relation anyway and absorb the response in the callback —
**any `*_MANY` callback replaces the collection wholesale**: the rows the store
keeps for that owner, not what some other action reading the same resource is
showing (see [Searching the same collection](#searching-the-same-collection)).

```js
const GAME_CANDIDATES = GAME.scopedMany("candidates", {
  idKey: "user_id",
  GET_MANY: async ({ id }) => {
    const game = await fetchJson(`/games/${id}/candidates`);
    return [game.id, game.candidates];
  },
  // the backend returns the refreshed game, not the created candidate:
  // POST_MANY resyncs the collection from it in one shot
  POST_MANY: async ({ id, ...body }) => {
    const game = await fetchJson(`/games/${id}/candidates`, {
      method: "POST",
      body,
    });
    return [game.id, game.candidates];
  },
});
```

For `.many()`, the equivalent is its `GET_MANY` callback, which already takes
the parent object with the array nested inside — return the response untouched
— and, for a write, a plural callback returning `[parentId, children]` (a
favourite toggled, answered with the whole list of favourites). Deletion is the
exception: `DELETE`/`DELETE_MANY` drop by id rather than replace, so return
`[ownerId, deletedId]` from the id you already have in the params, and ignore
the full parent the backend sent back.

The parent's own fields in such a response (a `status`, a `score`) are applied
only where the callback returns the parent: `.one()`'s `GET`/`PUT` and
`.many()`'s `GET_MANY` upsert it whole, fields included. A scoped relation's
callback writes the relation alone — if the parent's own fields change too,
either let the parent `GET` rerun (below) or `store.upsert()` the parent
explicitly.

## Relations and autorerun

Relationship mutations do **not** invalidate their parent by default. The rules:

- `.scopedMany` child **POST** reruns the owner's singular `GET`, whether it
  goes through the child, a `withParams()` scope of it or a write named with
  that verb — but only when the last GET response actually embedded that
  property. GET_MANY on the parent is never rerun by a child POST (a list of
  parents is not stale because one of them gained a child).
- `.scopedMany` child **PUT / PATCH / DELETE**, and every **`*_MANY`** write
  (`POST_MANY` included), rerun nothing on the owner: the callback result
  already carries the updated child, or the whole collection. Its own reads
  still follow its `rerunOn` (`POST` covers `POST_MANY` there).
- `.scopedOne` mutations rerun nothing, ever — the result is the new value,
  and whoever reads the property is drawn again with it.
- `.one` / `.many` children live in an independent store; mutating them never
  reruns the parent. Deleting a `.one()` child removes its parents only when
  the relation says so ([When the child is deleted](#when-the-child-is-deleted)).
  A `.many()` write changes the parent's array only through
  the answers naming it (`[parentId, …]`, see
  [Callback return contracts](#callback-return-contracts)); otherwise declare
  it with [`dependencies`](#dependencies-rerun-after-another-resource-writes)
  if you need it.
- Within a relationship resource, the usual defaults still apply: its own
  `GET_MANY` reruns after its own `POST`. A `.one`/`.many` `GET` is reset (not
  rerun) by its own `DELETE`, as a root `GET` is; a scoped `GET` is not reset —
  its data resolves to nothing once the child is dropped. Every relationship
  method accepts `rerunOn`/`dependencies`; what a relation leaves out is its
  parent resource's (`rerunOn` key by key).

Splitting a sub-resource out of a parent `PATCH` therefore changes the refresh
graph: a parent field the parent's own response kept fresh is, once the relation
is a resource of its own, refreshed only by these rules. When a parent field
depends on a child mutation, say so with `dependencies` rather than relying on a
rerun that will not happen.

## Reading a relation

`contact.user` is read through the relation each time: in a render, it is the
child as the store holds it, and the render that read it is drawn again when the
child is written. The row, and the list holding it, stay the objects they were
when only a child changes
([a row counts as written only when something in it changed](#searching-the-same-collection)).
So anything taken out of a row is a snapshot of that moment, and stays as it
was:

- `{ ...contact }`, which holds the child the spread found;
- a child kept in a variable;
- a value derived in `useMemo(…, [contacts])`: the list does not move when a
  child does, so the derivation never runs again.

Read the relation where it is drawn. A derivation that has to flatten the rows
(`{ ...contact.user, contact: contact.contact }`) reads the children at render
and is keyed on them: a `.one()` child is the same object until it is written,
and a new one after.

## When the child is deleted

A `.one()` child leaves its store when it is deleted: its `DELETE`, its
`DELETE_MANY`, or a write named in `writes` with verb `DELETE` (a profile merged
into another account). Whether its parents leave with it is declared on the
relation. Declared wrong, the screen draws dead rows: a parent with nothing in
it, until the parent is read again. A `.many()` needs nothing: a deleted child
leaves every array holding it. Decide it for every `.one()` by asking what the
parent is without its child:

| The parent without its child                                                                       | Declare               | Once the child is deleted                                                                  |
| -------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------ |
| Still something: a game whose organizer deleted their account, a message whose author left         | nothing               | the parent stays, and its property reads an empty object until the parent is read again    |
| Nothing: a row of my contacts (the person), a favourite (the place), a notification about one game | `onDelete: "cascade"` | the parent leaves its store in the same write, and with it every list and range holding it |

The server answers the same question with its foreign key: `ON DELETE CASCADE`
on the parent's table is `onDelete: "cascade"` here, and `SET NULL` (or a row
kept pointing at nothing) is the default.

**`onDelete: "cascade"`.** The parent leaves as on a `DELETE` of its own,
without the action:

- a `GET_MANY` or a `GET_RANGE` holding it stops drawing it, and a `GET` of that
  row has nothing left to show;
- nothing listening to the parent's own writes hears it (its `rerunOn`, a
  `dependencies` naming it): the parent wrote nothing;
- the parent leaving is a deletion too: a resource pointing at it through a
  cascading `.one()` of its own loses its rows in turn;
- a read of the parent that answers the row again brings it back: the server
  has the last word.

Keep a [`dependencies`](#dependencies-rerun-after-another-resource-writes)
entry on the child's delete when that delete changes other parents too (a
merge moves my links onto the account it merged into): the cascade takes away
at once what is gone, the reread brings what moved. The relation's own `DELETE`
is not a deletion of the child. It unlinks: the property becomes `null` and the
parent stays. On a `.one()` declared on a scoped child, `onDelete` throws: a
scoped item leaves through its owner's callbacks, so the owner is read again
after the child's delete (`dependencies`), and the item reads an empty object
until that read answers.

**Left out: the empty object.** A parent outliving its child reads its property
as an object with no fields, whose `valueOf()` is `null`. A relation that is
`null` reads the same. It is an object on purpose: `game.organizer.name` reads
`undefined` rather than throwing, and a binding handed `game.organizer` follows
the relation, a child arriving later included. But it is **truthy**, and that is
where screens draw dead things:

- `game.organizer ? <Avatar user={game.organizer} /> : null` draws an avatar of
  nobody;
- `{ ...contact.user, key }` spreads into a row holding a key and nothing else,
  which a name component fills with its fallback ("Anonymous").

Test the child by a field it always has, its id:
`game.organizer.id ? … : …`. A list that must never draw a parent without its
child needs the cascade, not a filter in the screen: the filter guesses what the
store knows, and every other list reading the relation needs the same filter.

## What a read shows while its params move

A binding following a signal — a route action, `bindParams(signal)` — moves to
another instance when its params change, and that instance has no answer yet.
What it holds until its answer lands depends on the action
([actions.md](./actions.md#while-the-next-answer-comes)):

| Action                                                                                       | Until its answer lands                               |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `GET`                                                                                        | the row the store holds for these params, or nothing |
| the `GET` of a relation (`.one()`, `.scopedOne()`, one item of `.many()` or `.scopedMany()`) | nothing, whatever the store holds                    |
| `GET_MANY`, and the `GET_MANY` of `.many()` or `.scopedMany()`                               | the previous list                                    |
| a write (`POST`, `PUT`, `PATCH`, `DELETE`, plural or not)                                    | what the previous instance held                      |

A read of one item never starts on the previous answer: it would be another row,
or another owner's, drawn under the new params, and nothing would give it away.

A list hands over because one standing in for the next beats a skeleton. That is
right for a search, the same collection asked again, and for a list nobody reads
as a claim about its owner: a sheet of courts that catches up with the club a
round trip later. It is false where the list says something about who it belongs
to: one person's partners, on another's profile. The read cannot tell the two
apart and the screen can, so the screen says it on its binding:

```js
const PARTNERS_ACTION = routeAction(
  PROFILE_ROUTE,
  USER_PARTNERS.GET_MANY,
  () => ({ id: profileIdSignal.value }),
  { inheritData: false },
);
```

A `GET_RANGE` reader has no such choice to make: bound to other params it is
another collection, drawn from its first item
([above](#a-question-that-follows-a-search-field)).

## `withParams()`: a scope with reruns of its own

A resource reruns its own reads after its own writes (`rerunOn`, see
[list_refresh.md](./list_refresh.md#rerunon-verb-by-verb)), and it does so for
every read of the resource: a `POST` reruns every `GET_MANY` already asked,
whatever params each one was bound to. Right for one collection, wrong for a
resource read under several fixed questions at once — the admins and the guests
of one `USER`, each list on its own screen. A guest created should not send the
admin list back to the network.

`withParams()` binds params into every action of the resource and gives the
result a rerun scope of its own:

```js
const ADMIN = USER.withParams({ role: "admin" });
const GUEST = USER.withParams({ role: "guest" });

await ADMIN.GET_MANY.run(); // GET_MANY({ role: "admin" })
await GUEST.GET_MANY.run();
await ADMIN.POST({ name: "Bob" }); // reruns ADMIN.GET_MANY, and nothing else
```

The isolation is complete, in both directions: a write on `ADMIN` reaches no
read of `GUEST` and no read of `USER` itself, and a write on `USER` reaches no
read of either scope. What the scopes still share is the **store**: an item
updated through one is the same object in the others, so the fields of a row
change everywhere without a request — only the membership of each list is a
question its own scope answers.

**A scope is the object `withParams()` returned, not its params.** Each call
builds one of its own: two `USER.withParams({ role: "admin" })` written in two
files do not reach each other, and neither do
`USER.withParams({ role: "admin" }).withParams({ gender: "male" })` and
`USER.withParams({ role: "admin", gender: "male" })`, though they bind the same
params. Declare each scope once, and import it.

It scopes a relation as well, keeping the relation's return contract
(`TABLE_COLUMNS.withParams({ withTypes: true }).GET_MANY` replaces that table's
columns). Its second argument takes `rerunOn` and `dependencies` for that scope;
what it leaves out is the resource's — a `rerunOn` key by key, so
`{ rerunOn: { GET: ["PATCH"] } }` keeps the resource's `GET_MANY` and
`GET_RANGE`. Empty params throw: a scope has to be about something.

It is not the tool for a param the user types: a search word bound with
`withParams()` would keep its results from refreshing after a write on the
resource, where a `bindParams` on the resource's own `GET_MANY` stays in the
rerun graph ([Searching the same collection](#searching-the-same-collection)).
`withParams()` is for a scope the code fixes once — a role, a status, a tenant.

### `dependencies`: rerun after another resource writes

A resource whose reads depend on what another resource holds — roles answered
with their owners, where an owner is a database or a table — says so with
`dependencies`, on the resource or on a scope of it:

```js
const ROLE_WITH_OWNERS = ROLE.withParams(
  { owners: true },
  { dependencies: [DATABASE, TABLE] },
);
```

Any write on a listed resource (`POST`, `PUT`, `PATCH`, `DELETE`) reruns the
`GET` and `GET_MANY` of the resource that declared it, those that failed included
([which ones](./list_refresh.md#rerunon-verb-by-verb)), and invalidates its
`GET_RANGE` readers: its own `rerunOn` is about its own writes. A
dependency is a facade: `DATABASE` and `DATABASE.withParams(…)` are two of them,
and only writes on the one listed count. Nothing goes the other way, and nothing
is inferred — a relation that really is a sub-route of the parent is modelled
with the relationship methods ([above](#relations-and-autorerun)), never
declared as a dependency.

When only some writes change what the reads show — a count of videos moves
when one is created or deleted, not when a chapter is rated — name them with
`on`:

```js
const SUMMARY = resource("summary", {
  dependencies: [
    BOOK, // every write
    { resource: VIDEO, on: ["PATCH_MANY", "DELETE"] },
    { resource: VIDEO_FILE, on: ["POST", "DELETE"] },
  ],
  GET: …,
});
```

`on` names callbacks, not verbs: `PATCH` does not cover `PATCH_MANY` the way it
does in `rerunOn`, nor a write [named in `writes`](#several-writes-on-one-item-writes)
whose verb is `PATCH`, so each write keeps its own answer. A name that is not a
write, or that the resource does not define, throws at declaration — a
dependency that never fires leaves a count on its old value with nothing to say
so.

A resource can only list one declared before it: a `const` further down the
file is not there yet. When two resources each change what the other shows —
the members of a group are users, and starring a user writes into a group — or
when a file's order would decide it, give `dependencies` as a function:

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

It is called before the first request of any resource leaves, and what it
returns is checked as a list written in place is; what fails throws into that
first run. A request can leave while the modules are still evaluated — a
`run()` at the top level of the file, above the declaration of a resource the
function names — and that resource is not initialized yet: the function is read
again before the next request or the next answer, until it can be. A cycle is
fine: a rerun is one hop, and it reruns reads only. `createAction`'s
`dependencies` take the same function form.

As written, that `USER` entry reruns every profile and every list of people
read in the session at each member added or removed — five more requests for
three profiles and two lists, growing with the session. A member written moves
the ranks of the group's list, read by slices, and changes no profile: name
the reads a heard write reaches with `reads`:

```js
const USER = resource("user", {
  dependencies: () => [
    {
      resource: PLAYER_GROUP,
      on: ["addMember", "removeMember"],
      reads: ["GET_RANGE"],
    },
  ],
  GET,
  GET_MANY,
  GET_RANGE,
});
```

`reads` takes `GET`, `GET_MANY` and `GET_RANGE`; left out, all three. Without
`on`, it applies to every write of the resource. `createAction`'s
`dependencies` refuse it: an action is one question, asked again whole.

## A function calling the verb, or the instance

Both forms are real, and what separates them is narrower than it looks:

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

Either way the button is busy while the write runs and shows the error if it
fails; either way what runs inside is the same resource run, so the store is
updated, the actions this mutation invalidates rerun the same, and a failure
fails the action around it
([error_handling.md](./error_handling.md#what-a-failing-action-does)). But a
function is wrapped into an action of its own, one with no verb, and the
instance carries two things that wrapper does not:

- **identity.** Everyone binding the same params holds one instance, so a run
  started in one place is visible from another. Reach for it when something else
  on screen has to see this very run — a user row in a side explorer going
  loading while the main page renames that user, two affordances for the same
  delete that must both go busy at once. Nothing else in the stack answers that
  question: the store holds the data, not who is currently writing it.
- **the verb** (`meta.verb`). Under a [network policy](./network_policy.md), a
  control holding a write verb's instance — or sitting in a `<Form>` holding one
  — is read-only before the press and says why. The function form is not seen:
  the press is accepted, and the write fails after it with a
  `NetworkPolicyError`.

Where neither pays — one affordance, in one place, that nobody else watches, and
no network policy to hold the write — a `bindParams({ id })` written per row
builds an identity nothing reads, and a plain function says the gesture more
directly. Either way, what to READ afterwards is the store, or the instance that
ran — never the verb, whose signals hold only a run made on the verb itself, with
no params ([actions.md](./actions.md#the-answer-is-kept-on-the-instance-that-ran)).

What genuinely loses what a resource gives is neither of those two, but a
callback that goes around the verb:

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
- [network_policy.md](./network_policy.md) — what the store already keeps when
  the network is gone, and the policy that keeps requests from going out
