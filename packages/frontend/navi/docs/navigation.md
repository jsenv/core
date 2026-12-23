# Navigation

How to build navigation with `@jsenv/navi`: declaring routes, rendering them,
linking to them, and turning them into tabs.

- [The rule that decides everything else: the position belongs in the URL](#the-rule-that-decides-everything-else-the-position-belongs-in-the-url)
- [Declaring routes](#declaring-routes)
  - [A page or a frame: the trailing slash](#a-page-or-a-frame-the-trailing-slash)
  - [A document that is not at the root: `setBaseUrl`](#a-document-that-is-not-at-the-root-setbaseurl)
  - [The History API, or the Navigation API: `enableNavigationApi`](#the-history-api-or-the-navigation-api-enablenavigationapi)
  - [A section is allowed to be a route of its own](#a-section-is-allowed-to-be-a-route-of-its-own)
  - [Which values a param accepts](#which-values-a-param-accepts)
  - [An address that only sends elsewhere](#an-address-that-only-sends-elsewhere)
  - [Search params](#search-params)
- [Rendering routes](#rendering-routes)
  - [Loading data](#loading-data)
- [Links and tab rows](#links-and-tab-rows)
- [The back arrow: `navBack`](#the-back-arrow-navback)
- [Tabs that travel: `RouteTravel`](#tabs-that-travel-routetravel)
- [Where a navigation lands: the scroll](#where-a-navigation-lands-the-scroll)
  - [A page that is not whole yet](#a-page-that-is-not-whole-yet)
  - [Landing on an element: the fragment](#landing-on-an-element-the-fragment)
- [Creating something, then editing it](#creating-something-then-editing-it)
- [Tabs that are not routes](#tabs-that-are-not-routes)
  - [A `SlideContainer` in the URL: a position that is not a place one came from](#a-slidecontainer-in-the-url-a-position-that-is-not-a-place-one-came-from)
  - [A state whose values ARE places: `history: "push"`](#a-state-whose-values-are-places-history-push)
- [A layer over the screen: what its address may say](#a-layer-over-the-screen-what-its-address-may-say)
  - [`/me/settings` names a place the reader is not at](#mesettings-names-a-place-the-reader-is-not-at)
  - [What the search param buys: the way back is in the address](#what-the-search-param-buys-the-way-back-is-in-the-address)
  - [The wiring](#the-wiring)
  - [Places inside the layer](#places-inside-the-layer)
  - [A link inside the layer leads to a page](#a-link-inside-the-layer-leads-to-a-page)
  - [What it costs](#what-it-costs)

## The rule that decides everything else: the position belongs in the URL

Where the user is — which section, which tab, which sub-page — is state. Put it
in the URL unless there is a reason not to. What that buys, none of which can be
retrofitted later: back and forward work, each place being a history entry; the
place is shareable and bookmarkable; it is **targetable** — anything in the app
can send the user there with a `<Link route={…}>`, knowing nothing of the
component that displays it; and a reload lands where the user was.

So the default shape of a tab row is routes: `<Nav>` + `<Link route>` +
`<RouteTravel>`. `SlideContainer` is the exception, not the starting point (see
[Tabs that are not routes](#tabs-that-are-not-routes)), with a middle answer: a
position READ from the URL and restored on reload, without a history entry per
step
([A `SlideContainer` in the URL](#a-slidecontainer-in-the-url-a-position-that-is-not-a-place-one-came-from)).

## Declaring routes

Every route is created with `route()` and all are declared to `setupRoutes()` in
one call: the routing system resolves specificity and signal ownership across the
whole set, so it has to see the whole set.

```js
// routes.js
import { route, setupRoutes } from "@jsenv/navi";

export const HOME_ROUTE = route("/");
export const GAMES_ROUTE = route("/games");
export const GAME_ROUTE = route("/games/:gameId");

setupRoutes([HOME_ROUTE, GAMES_ROUTE, GAME_ROUTE]);
```

Named exports from one module, on purpose: the file is the map of the
application, and an import line says which places a component deals with. Routes
are plain objects usable outside any component (`buildUrl()`, `navTo()`,
`redirectTo()`, `matching`), which is why they are declared apart from the JSX.

### A page or a frame: the trailing slash

The last character of a pattern is part of what the route stands for:

- `route("/map")` is a **page**: it matches `/map` and nothing below it.
- `route("/map/")` is a **frame**: it matches `/map` and every address below it,
  `/map/flow` and `/map/isochrone/compare` included. The root `/` is always one.
  `route("")` is the root as a page: it matches `/` alone.

A frame is what stays on screen while one moves below it: the map under its
panels, an admin shell around its sections. A page is one screen among others,
even when its address starts theirs: the profile at `/me`, beside the address
book at `/me/players`. To choose, ask whether the route is still on screen at
the addresses below it. The answer decides more than what renders:

|                                                                    | page `route("/map")`                                           | frame `route("/map/")`                                              |
| ------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------- |
| matches `/map/flow`                                                | no                                                             | yes                                                                 |
| its search params, on `/map/flow`                                  | absent: they belong to `/map` alone                            | held: the url keeps them, the signal follows them                   |
| `/map/:panel` defaulting to `"isochrone"`, beside `/map/isochrone` | `/map` is this page alone, the panel lives at `/map/isochrone` | `/map` opens on the isochrone panel, and a link to it builds `/map` |

So a frame written without its slash shows itself in two ways: its search params
are left out of the addresses below it (not written there, not read from there),
and its address does not open on the default section. Details in
[Search params](#search-params) and in
[Declaring the sections](#declaring-the-sections-is-what-makes-them-places).

A frame's own address is one address however it is typed: `/map` and `/map/`
match the same routes, and a url built for it is written `/map`. A frame whose
pattern goes on with a param, `/map/:panel/`, has that bare address only if the
param may be absent (see [Which values a param accepts](#which-values-a-param-accepts)).
Below the frame, at an address no deeper route declares (`/profile/404` under
`/profile/`), writing one of its search params keeps that address: only the
search changes.

### A document that is not at the root: `setBaseUrl`

A second document in the same site — an admin panel at `/admin/admin.html`
beside the app at `/` — writes its routes as if its directory were the root,
after `setBaseUrl("/admin/admin.html")` in its routes module, above
`setupRoutes()` (see its JSDoc). **The server has to answer the document for
every address below it.** jsenv's dev server already does — an address it finds
no file for is answered with the closest html file above it, `<dirname>.html`
included, so `/admin/places/42` is served `/admin/admin.html` — and any other
host needs the same rule.

An address outside the base — `/` or `/places/42` for that admin — is not this
document's: no route matches it, not even the one at `/`, and a link to it is
left to the browser, which loads the document answering there. Such a link needs
nothing more than its `href`.

### The History API, or the Navigation API: `enableNavigationApi`

navi takes the history in hand through the History API, which every browser
has. `enableNavigationApi()`, called at the top level of the app's entry before
`setupRoutes()`, has it go through the Navigation API instead where the browser
has it — Firefox keeps the History API. Both answer the same contract: the same
presses leave the same entries, the same depth (`canNavBackSignal`) and the
same announcements to route transitions.

### A section is allowed to be a route of its own

When a segment can take a **finite, known set of values**, declare one literal
route per value rather than one parameterized route you pass params to:

```js
// ✅ each section is a route object of its own
export const MY_GAMES_ROUTE = route("/games/my_games");
export const CANDIDATE_GAMES_ROUTE = route("/games/candidates");
export const FINISHED_GAMES_ROUTE = route("/games/finished");
```

The routes are then listable — `routes.js` shows the places the application has,
where `/games/:section` shows one and hides three; call sites need no
`routeParams`, so a wrong section is a missing import rather than a string nobody
checks; and each section can carry search params of its own. Params stay for what
the code cannot enumerate (an id, a date), and for a finite set handled
**uniformly** — a row built by `.map()` over the sections — bound to a signal for
validation and a default.

A literal and a parameterized route can sit on the same segment, and both then
match: `/games/my_games` is also a `/games/:section`, whose signal is written
`"my_games"`. Where both exist,
the literal branch goes first (see [Rendering routes](#rendering-routes)) and the
param is constrained to the values it really takes (see
[Which values a param accepts](#which-values-a-param-accepts)).

#### Declaring the sections is what makes them places

Both forms written together say different things:

```js
export const MY_GAMES_ROUTE = route(`/games/me/:section=${sectionSignal}`);
export const MY_GAMES_TO_COME_ROUTE = route("/games/me"); // the default: no segment
export const MY_GAMES_CANDIDATE_ROUTE = route("/games/me/candidate");
export const MY_GAMES_DONE_ROUTE = route("/games/me/done");
```

On `/games/me/done`, `MY_GAMES_ROUTE.buildUrl()` gives `/games/me/done`: the
parameterized route reads its signal, so a link to "my games" from the bottom bar
**reopens the section you were looking at**. `MY_GAMES_TO_COME_ROUTE.buildUrl()`
gives `/games/me`, always: a tab must point at its own section, never at the one
already open — a tab pointing at the current page cannot be clicked. The default
section has no segment, so its literal route is the **parent** of the
parameterized one, and still does not inherit the param.

The default section can also have an address of its own, when the bare address
is another page:

```js
export const PROFILE_ROUTE = route("/me"); // a page, not a frame
export const ADDRESS_BOOK_ROUTE = route(`/me/:section=${bookSectionSignal}`); // default "players"
export const PLAYERS_ROUTE = route("/me/players");
export const GROUPS_ROUTE = route("/me/groups");
```

A page at the bare address (see
[A page or a frame](#a-page-or-a-frame-the-trailing-slash)) and a literal for the
default are what say so: the param is then required, `/me` is the profile alone,
and `ADDRESS_BOOK_ROUTE.buildUrl()` gives `/me/players` or `/me/groups`, never
`/me`. A visit to the profile leaves the section where it was. The bare address
is the default section in the two other cases: when nothing is declared there
but a frame (`/map/` around its panels opens on the default one), and when no
literal is declared for the default (`/games/me` above).

That the literals exist is what tells navi these values name pages. Where none is
declared, the value stays a qualifier, carried by an ancestor url:

```js
export const ADMIN_ROUTE = route(`/admin/:section=${sectionSignal}/`);
export const ADMIN_SETTINGS_ROUTE = route(`/admin/settings/:tab=${tabSignal}`);
// nobody declared /admin/settings/advanced, so on tab "advanced":
// ADMIN_ROUTE.buildUrl() → /admin/settings/advanced — "admin, where you left it"
```

#### What a path param holds once its page is left

While its route matches, a path param's signal is what the address says. Once
the route stops matching, it depends on where the reader went:

- to a page of the **same family** — routes standing one below the other, like
  `/games/:gameId` and `/games/:gameId/chat`, or two sections under one frame,
  `/admin/users/:id` and `/admin/groups/:gid` under `/admin/` — a param without
  a default goes back to `undefined`: the family's address no longer names it;
- to a page of **another family**, it keeps its value: a link built from the
  signal (`GAME_ROUTE.buildUrl()` from the settings) reopens the same game.

A route at the root (`/`, `""`) stands above every other one but says nothing
about which belong together: declaring one changes none of this. A param with a
default keeps its value in both cases, and a `weak` one goes back to its default
in both. So a signal read away from its page holds what another family's page
left in it: code that acts on it (a route action, a highlight) asks whether its
route matches first.

### Which values a param accepts

A param says which segments it accepts, and a segment it declines is not a
half-match to be sorted out later — the route simply does not match:

```js
const SECTIONS = ["candidate", "to_come", "done"];
const sectionSignal = stateSignal("to_come", {
  id: "section",
  oneOf: SECTIONS,
});
export const GAMES_SECTION_ROUTE = route(`/games/:section=${sectionSignal}`, {
  params: { section: SECTIONS },
});
export const GAME_ROUTE = route(`/:gameId=${gameIdSignal}`, {
  params: { gameId: /^W-[A-Z0-9]{8}$/i },
});
```

This is what lets a param sit at the root without swallowing every single-segment
address: `/cgu` stays another route's url, `<Route fallback>` is reachable, and
no signal is written for a url this route has nothing to do with. The accepted
forms are in `route()`'s JSDoc.

A param is **required** unless the route says otherwise: `/:gameId` does not
match `/`, `/users/:id` does not match `/users`, whatever the signal bound to it
holds. Two declarations let the address stop before it:

- `:name?` — ``route(`/users/:id?=${userIdSignal}`)`` matches `/users` too, with
  `id` absent;
- a default, which the bare address then stands for, as `/games/me` does for
  `/games/me/:section` (see
  [Declaring the sections](#declaring-the-sections-is-what-makes-them-places),
  where a page at the bare address and a literal for the default make it
  required again).

An address that ends where a required param starts is no address of that route:
it goes to another route, or to `<Route fallback>`.

A segment that names no text — a `%` not followed by two hex digits, a link cut
inside `%C3%A9`, a Latin-1 `%E9` — is a value no param accepts: the route does
not match, and the fallback answers that address.

#### Constrain the shape, never the existence

A constraint answers one question: **is this segment addressed to this route?**
It is decided on the url alone, before anything is written, so it can only be
about shape — that a segment looks like a game code, not that the game exists.
Whether the value is any good is asked later, by the signal's validation and the
route action's data, on a route that **did** match, with a page free to show a
not-found screen and offer a way out:

```js
// ✅ /W-ZZZZZZZZ matches, the action 404s, the page says so
// ❌ constraining gameId to the codes that exist — matching cannot ask a server,
//    and "no route matched" is a worse answer than "this game is gone"
```

When several routes match one url and bind the **same signal**, the most
specific one — the deepest, the one a write of it lands on — reads it from the
address: `/games/:gameId` over `/:gameId/:state` on `/games/W-ABC234PQ`, whatever
the order given to `setupRoutes`; of two equally deep, the first declared.
Constraining is still the fix for the one that would read a wrong value:
`/:gameId/:state` should not match `/games/W-ABC234PQ` at all. Where a param
genuinely cannot be constrained, the routes must not share a signal.

### An address that only sends elsewhere

Some addresses are not pages — the root of an app whose home screen is « my
games », the old address of a section that moved, a share link carrying a
segment only WhatsApp cares about — and the route says so itself:

```js
export const HOME_ROUTE = route("/", { redirectRoute: MY_GAMES_ROUTE });
```

The redirection is resolved at the door of the navigation, before the url is
written anywhere: no history entry, no route action, nothing mounted, and going
back lands on the page before it. A page redirecting in an effect gets none of
that — the address exists, its action runs, and a screen nobody should see is
painted, one a route transition can even animate _to_ — so a redirection is
declared on the route, **never as a page rendering `null`**. It fires on the
route's own address only (`/` matches everything below it for rendering, and
would carry `/cgu` away); of several redirecting routes the more specific wins,
chains collapse into one navigation, and a cycle throws. Which params carry over:
the JSDoc of `redirectRoute` and `redirectRouteParams`.

#### A search param only the link carries: `dropSearchParams`

A share link can carry a param that is not for the app at all — `?v=k3f9x2`,
there because WhatsApp caches one link preview per address — and left in the bar
it gets copied and shared again, stale. The route that owns the address drops it
at the door, like a redirection, with `dropSearchParams: ["v"]`. A redirecting
route cannot do this: a search param never makes a pattern fail to match, so it
would match the address without `v` too, redirect it to itself, and report
`matching` next to the real route on every page.

#### When the destination depends on data

`/admin` sends the reader to the first section their permissions allow: a target
not known until `GET /me` has answered. That is not a redirection — the door
resolves an address from the url alone — it is a **landing that loads**: a route
action, and the redirection once the answer is there.

```js
export const ADMIN_ROUTE = route("/admin"); // no trailing slash: the landing alone

routeAction(
  ADMIN_ROUTE,
  async () => {
    const me = await ME.GET.run();
    firstSectionAllowed(me).redirectTo();
  },
  // params, even constant ones: an action without them is prerun on a hover
  () => true,
);
```

`redirectTo()` replaces the entry, so the back button still leaves by where the
reader came in. The params function is not optional: a route action declared
without one is prerun when the pointer reaches a link to it (see
[dynamic_import.md](./dynamic_import.md#ahead-of-the-render-intent)) — for a read
a head start, for a navigation the navigation happening on a hover. The cost: the
address exists, and something is on screen while the request is out — give it
the screen a wait deserves (the section frame, a `<Loading>`), not a page
rendering `null`.

### Search params

A param that qualifies a page rather than naming it — a zoom level, a sort, a
view mode — is a search param, declared with the signal it two-way syncs with:

```js
const vueSignal = stateSignal("liste", {
  id: "vue",
  oneOf: ["liste", "carte"],
});
export const HOME_ROUTE = route("/", { searchParams: { vue: vueSignal } });
```

The signal and the URL are the same state: never keep a `useState` beside a route
param for the same fact. Declared on the **root route**, a search param holds
wherever one is in the application; declared on one route, it exists only there:
on its own address for a page, on its own address and every address below it for
a frame (see [A page or a frame](#a-page-or-a-frame-the-trailing-slash)). Two
pages may each have a `?q=` of their own: the list at `/places` and the clubs at
`/places/clubs` keep two searches, even with a `/places/:section` matching both.
A param several pages need, and no frame holds, is declared on each of them,
with the same signal.

A search key or value that names no text (`?q=-50%`, a link cut inside an
escape) is kept as written: the signal bound to it receives that text, for its
validation to judge, and the routes match as they would without it.

Writing it TAKES THE PLACE of the history entry one is on rather than stacking a
new one: a param that qualifies a screen is not a place, and one entry per write
turns a single back-press into as many as the user moved. A state whose values
ARE places says so — see
[`history: "push"`](#a-state-whose-values-are-places-history-push).

A write changes the params it is about and nothing else: on
`/places/clubs?view=map&utm_source=newsletter`, writing the clubs' `q` keeps the
`view` of `/places/:section` and the `utm_source` no route declares, each as it
was written, in its place. A write that moves the address to another path — a
path param changed, an optional segment filled — rebuilds what the routes
declare, since the routes matching after the move are not those matching
before; the pairs no route declares still go along, where they stood.

A link does what a write does when it says `amend`: its address is the one the
reader is at, with its `routeParams` changed — the visit's `weak` params and the
pairs no route declares kept, a param named `undefined` taken out. For a link
inside a page that changes something about it: a step, a filter, a sheet opened
over it.

```jsx
<Link route={BOOKING_ROUTE} routeParams={{ step: "recap" }} amend>
  Continue
</Link>
```

Without it, a link is built for a page one goes to, as from anywhere else: a
`weak` param it does not name is left at its default, which is what a bar entry
and a "start over" want. Where the link points cannot tell the two apart — the
bar's "Book" and the page's "Continue" both lead to the booking page one is on —
so the link says which one it is. In code, `route.buildUrl(params, { amend: true })`
and `route.navTo(params, { amend: true })`. An amending link's address follows the
reader's, so it is drawn again whenever a param it does not name changes.

Rebuilding the address by hand instead, the page's params spread into
`routeParams`, breaks on the first `weak` param the spread forgets, and on what
`route.paramsSignal` holds: what the params HOLD, a param the address leaves out
at its default. A value given to a link is written in its address whenever the
state's default is dynamic, since navi cannot tell what that default will be at
the destination: spread from there, the first free day becomes a day the link
pins. What the address NAMES is `route.rawParamsSignal`. A value given for a
state that `persists` is written too, its default included: an address silent
about such a param leaves the state on the value it keeps.

One answer may be kept as several params — a level and its reach,
`?levels=…&level_exact=…` — and drawn by one control whose value is the object.
`stateSignalGroup({ levels: levelsSignal, level_exact: levelExactSignal })` is
that object: read from the params, following each of them, and written back
into them as one move — one history entry.

#### A value written per frame

Every write reaches the address, synchronously, and browsers refuse an address
written too often: Safari throws a `SecurityError` past 100 writes per 10
seconds, and the state then runs ahead of an address that stopped following
(Chromium and Firefox drop the writes silently; navi warns in dev).

**An address is not a recording of a gesture.** It records where the value was
PUT DOWN, not the path the finger took: a value one drags is held in the
component while the pointer is down and written on release — re-reading the
signal meanwhile would pull the control back mid-gesture — and a movement with no
release (a wheel zooming, a fly-to) is written once it has settled. When every
intermediate value IS a valid address — the centre of a panned map — the state
can ask navi to debounce the browser's copy of the address instead:

```js
const eastSignal = stateSignal(0, {
  id: "e",
  type: "number",
  debounceUrl: 200,
});
```

The routes, the document url and the renders still follow every write; only
`window.location` waits for the state to stay still that long, and a back pressed
before the write keeps the last address written. A push is never debounced.

A `stateSignal` bound to a `Wheel` is such a value: the wheel writes every row a
drag, a fling or a mouse wheel passes through, not only the one it settles on, so
the state declares `debounceUrl`.

## Rendering routes

`<Route>` is the only primitive. With `children` it is a container that renders
the branch matching the URL; with a `route` it is a branch; with `fallback` it is
the branch taken when no sibling matches.

A route matches its own address and nothing below it — `/games/:gameId` does not
match `/games/2/edit` — except `/` and a pattern ending in `/`, which match
everything below them too (`route("/games/")` matches `/games/2/edit`): that is
what keeps a section's container on screen while one is inside it (see
[A page or a frame](#a-page-or-a-frame-the-trailing-slash)). Two patterns
can still match one url — `/games/my_games` is also a `/games/:gameId` — and a
container renders the **first** branch that matches, in the order written, not
the most specific. So the branches go from the most precise to the widest, and
the pages of a `RouteTravel` row alike:

```jsx
<Route>
  <Route route={MY_GAMES_ROUTE} element={MyGamesPage} />
  <Route route={CANDIDATE_GAMES_ROUTE} element={CandidateGamesPage} />
  <Route route={GAME_ROUTE} element={GamePage} />
  <Route fallback element={NotFoundPage} />
</Route>
```

`fallback` also takes a `routeFallback()`, which names the page it shows
(`<Route fallback={NOT_FOUND_PAGE} element={NotFoundPage} />`): a movement can then
be written about it (see
[route_transitions.md](./route_transitions.md#a-page-opened-from-anywhere)), and
its `matchingSignal` read outside the tree.

Which page is on screen is the containers' answer, not the routes': several can
match one address, and only the order of the branches says which renders.
`renderedPageSignal` holds it — `{ route, params }` of the deepest page the
routers render, a section's own sub-router included, the fallback's
`routeFallback()` when nothing matches. Naming the screen being left, counting
where people go: read it there rather than walking a copy of the route table.

A section with a shared prefix owns its own sub-router: one leaf on
`/dashboard/` whose element renders its own `<Route>` tree and chrome, handing its
local state down through `elementProps`. Pages sharing a layout but no prefix
(`/profile`, `/settings`) use a container `<Route element={AuthLayout}>`, which
injects the active child as its children.

A page names itself with its own `<Head><title>…</title></Head>`, rendered with
the page: the last `<Head>` shown holds the document title and the theme colour,
and one that renders again keeps its place, so a layout's `<Head>` is a default
under every page. A page mounted but not on screen — a tab of a `RouteTravel`
row while another is shown, a page kept while a route transition leaves it —
says nothing: its `<Head>` steps out, and is the last to arrive again when the
page is shown.

### Loading data

A page reads its data from a route action through `useAsyncData` and says only
what it renders; what it cannot render is delegated to an ancestor — waiting to
`<Loading>`, failing to `<ErrorBoundary>`. Both are written **between** the
container and its branches, and the container reads through them, so a whole
section of pages shares one:

```jsx
<Route>
  <ErrorBoundary
    fallback={({ error, resetError }) => (
      <ErrorScreen
        error={error}
        // the rerun lifts the boundary; resetError only dismisses, and a
        // page that never loaded has nothing to show once dismissed
        onRetry={error.action ? () => error.action.rerun() : resetError}
      />
    )}
  >
    <Loading fallback={<GameSkeleton />}>
      <Route route={GAME_ROUTE} element={GamePage} />
      <Route route={GAMES_ROUTE} element={GamesPage} />
    </Loading>
  </ErrorBoundary>
  <Route fallback element={NotFoundPage} />
</Route>
```

The order matters: the boundary goes **outside** the `<Loading>`. A page suspends
first and fails second, and a boundary placed under the `Suspense` it suspended
in is part of the tree being held.

A branch selected inside a wrapper keeps it — the container renders the active
branch alone, wrapper included — so `<Loading>`/`<ErrorBoundary>` can bracket a
subset of the branches rather than the whole router. What happens to a failure no
boundary takes: [error_handling.md](./error_handling.md).

The pages share how the wrapper is written, not one instance of it: it is mounted
with each page, so a wait or a failure stays with the page it happened in. What
must stay from one page to the next — a sidebar and its scroll, a field being
typed in — goes in a layout, `<Route element={Layout}>`.

## Links and tab rows

`<Link route={…}>` builds its href from the route, knows on its own whether it is
the current one — that is what draws the current-tab state — and fetches the code
of where it leads when the pointer or the focus reaches it (see
[dynamic_import.md](./dynamic_import.md#ahead-of-the-render-intent)). `<Nav>`
says once, for the whole row, where the bar that marks the current tab goes:

```jsx
<Nav currentIndicator>
  <Link route={MY_GAMES_ROUTE} variant="tab" replace>
    Mes parties
  </Link>
  <Link route={CANDIDATE_GAMES_ROUTE} variant="tab" replace>
    Candidatures
  </Link>
</Nav>
```

A hand on a `RouteTravel` row carries the bar with it, for any row the `<Nav>` holds
tabs for. It also glides from one tab to the next when the change between them plays
as a route transition, because `<Nav>` names it for that movement
(`currentIndicatorSlides`, on by default), and only for a movement between two tabs
of its own row: during any other route movement
the bar leaves or arrives with its row, a named element inside a page that moves
standing still (see
[view_transitions.md](./view_transitions.md#a-name-is-unique-per-document)).
With no transition at all, it jumps.

`replace` is what a row of tabs wants: the neighbour is a lateral move, not a step
deeper, so the destination takes the place of the current history entry — the
whole row weighs one entry, and the back button (the arrow at the top, the
phone's own) leaves by where the reader came in. The link stays a link (an
address, a middle click, `aria-current`); the same word is
`navTo(url, { replace: true })`, `route.redirectTo()`, `<Button replace>`. A
replaced entry inherits the state of the one it takes the place of: **an entry's
state does not say how it arrived** — only the navigation being applied does, and
navi is the one applying it.

An entry usually stands for a whole section: "Lieux" stays lit on `/places/42`
with `currentAlso={[PLACE_ROUTE]}`, and `currentExcept` names a place under the
section it does NOT stand for. A link with `routeParams` is current only while
every one of them is the address's; a tab that opens the first video of a list
and stands for all of them names its own route: `currentAlso={[VIDEO_ROUTE]}`. Both amend what a link claims about itself and
nothing else — neither is an answer to a route that lies about where the reader
is (see [what its address may say](#a-layer-over-the-screen-what-its-address-may-say)).
A bar entry drawn as a button for its press feedback says the same with
`<Button route currentAlso currentExcept>`: it is drawn as a link and wears
`aria-current="page"` from the same reading.

The routing takes a plain click that moves this tab, and nothing else. A link
with `target="_blank"` (or any `target` other than `_self`) opens the app in that
tab or window, which loads it and routes there; a link with `download` saves its
address; a click with a modifier key (a new tab, a new window, a download) is the
browser's. None of them moves the page the reader is on — a half-filled form
beside a link to the terms stays filled. Nothing is fetched ahead for such a
link either: the other tab loads its own code.

A click with a modifier key is the browser's alone: the link's `command`,
`action` and `uiAction` do not run either, since the reader stays on this page —
a player opened in a new tab from a sheet leaves the sheet open, where
`command="--navi-close"` closes it on a plain click. The same holds for a
`<Button route>`, which is a link. A link that opens elsewhere by what it is
(`target`, `download`) runs them: that press is the way out, and the sheet
closing behind a call handed to the phone is what it asks for.

## The back arrow: `navBack`

An arrow drawn inside the app promises the screen the reader came from — never
the page before the app, which is what `history.back()` gives on a screen opened
cold from a shared link, a bookmark, a notification. `window.history.length`
counts the whole tab and cannot tell the two cases apart, and neither can an
entry's state (above). navi counts the entries of THIS document underneath,
through every push and replace it applies — an app keeping its own count forgets
one, and it shows only on a cold-opened screen after a precise gesture.

```jsx
const canNavBack = useCanNavBack(); // reactive; canNavBackSignal outside components
```

```js
navBack({ fallback: USER_ME_ROUTE.buildUrl() });
```

The `fallback` takes the place of the current entry rather than stacking on it:
pushed, it would put the screen just left one press ahead, and the phone's own
back button would walk straight back into it — a loop with no way out of the app.
Without a `fallback`, a `navBack()` with nothing of ours behind does nothing. Said
by a button, it is a command carrying the fallback:

```jsx
<Button command={`--navi-nav-back:${USER_ME_ROUTE.buildUrl()}`}>←</Button>
```

**A close is not a back arrow.** `navBack()` goes to whatever entry is behind,
with the values it held: a tab switched while a card pushed over the map was
open comes back to its old value when the card is closed that way. A close
promises the screen without the layer, so it says which address that is:

```js
navBackTo(GALLERY_ROUTE.buildUrl({ photo: undefined }, { amend: true }));
```

```jsx
<Button command={`--navi-nav-back-to:${closedUrl}`}>×</Button>
```

When the entry behind is that place — the same page, every `history: "push"`
state holding the same value there — it goes back and lands on the address
given: the history loses the entry the opening pushed, and the tab stays
switched. The states that only qualify the screen (a tab, a day, a map's view)
are not compared, so a view panned as the card opened does not stop it.
Anything else behind (another page, another layer), nothing of ours, or an
entry from before a reload, which navi has not seen, and the address takes the
place of the current entry rather than taking over an entry unread. Where the
browser hides its stack, navi knows the entries the document wrote or landed
on all the same. The phone's back button still lands on the entry behind as it
was: that is the history. A popup bound to a `history: "push"`
signal closes this way by itself
([popup_open.md](./popup_open.md#signal--the-app-holds-it-both-ways)).

What `navBackTo` lands with is `navBack`'s `landOn`: the url (and state) the
entry reached reads once landed, written over it within the back's own
navigation, so the routes never read that entry as it was.
`navBack({ fallback: url, landOn: { url } })` goes back whatever is behind and
lands on `url` — the address as it stands, with what was written on the entry
left; `navBackTo(url)` goes back only when the entry behind is that place.

## Tabs that travel: `RouteTravel`

`<RouteTravel>` wraps the `<Route>` tree of a row of tabs and makes it a row the
browser scrolls, with one snap point per page: a tab pressed, the back button, and
a hand pushing the pages. The row's `<Route>` holds the pages themselves, one pane
each (what is written between them, `<Loading>` and the like, is read through): a
`<Route>` holding routes of its own has no pane there, and is refused.

```jsx
<SectionNav />
<RouteTravel>
  <Route>
    <Route route={MY_GAMES_ROUTE} element={MyGamesPage} />
    <Route route={CANDIDATE_GAMES_ROUTE} element={CandidateGamesPage} />
    <Route route={FINISHED_GAMES_ROUTE} element={FinishedGamesPage} />
  </Route>
</RouteTravel>
```

A page is built when its route first matches, since a route's actions only ask
while it does, and stays once built: a hand brings back the page itself, with what
it read and where it was scrolled to. The order of the tabs — "one step that way", which no URL says —
is the order the children are written; the row is on the **first** of its pages
that matches, like a `<Route>`; a page left out of the row does not travel. A swipe
**replaces** the current entry, as `<Link replace>` does for a tab pressed: two
gestures towards the same neighbour must not write two different histories — and a
replace along the row gives each tab back where it was read
([below](#a-row-of-tabs-each-tab-where-it-was-read)).

Pushed or replaced, a navigation from the page the row rests on to another of its
pages plays the row's travel alone: a default route transition stands down for it,
and a link pushed from inside one of the pages writes its entry without moving the
page twice. One asking `routeTransition: "none"` lands the row on its page at once,
and a swipe asks it too: a row around the page the hand changed does not travel
for it (see
[route_transitions.md](./route_transitions.md#route-transitions-and-routetravel--one-pair-one-system)).

**A window over something longer** says its pages with `routes`, and its children
are then one page, rendered once, whatever the address:

```jsx
<RouteTravel routes={ids.map((id) => ({ route: GAME_ROUTE, params: { id } }))}>
  <GamePage />
</RouteTravel>
```

That is the form for pages that are one route with other params, the same component
and so only one of it, and for pages that are not children of the box. What a hand
leaves behind is a picture of it, a clone, in the pane it stood in. `routes` may be
given again around the page on screen as the reader moves through the list: it is
taken once the row has come to rest, and nothing is seen moving for it. It is a
window, not the list: a hand reaches the pages beside the one on screen and no
further, while a render of the box and a travel asked for go over every entry —
a few pages on each side of the one on screen is the size (2v2 gives seven). With
fewer than two pages, the box is not a scroller at all, whatever it is made of.

**A neighbour not there yet is empty until the hand has pulled**, a page of a window
or a tab never visited, and it is the box's background one sees there.
`renderNeighbour` says what stands in its place: the page's background, its
skeleton, the name the list already holds.

```jsx
<RouteTravel
  routes={players.map(({ id, name }) => ({
    route: PLAYER_ROUTE,
    params: { id },
    name,
  }))}
  renderNeighbour={(page) => <PlayerSkeleton name={page.name} />}
>
  <PlayerPage />
</RouteTravel>
```

It stands on each side of the page on screen, already painted when a finger lands,
since the browser moves the row whatever the main thread is doing. So it renders
with the page, and is worth keeping light. It is not the page: its route does not
match yet, so it asks for nothing.

A page whose list scrolls in its own box arrives where that list was left under
its address, while a neighbour is drawn from its start: the reader sees the list
slide in, then jump. `scrolledAt(page, listId)` is where that list will open — the
place kept for it under the address the hand writes, `undefined` when there is
none — and handed to the neighbour's list as its `defaultScrolled`, the page
replaces it without moving. The neighbour's list keeps no `id` of its own: the id
names the page's list, and a stand-in records nothing.

```jsx
renderNeighbour={(page) => (
  <List defaultScrolled={scrolledAt(page, "clubs_list")} expandY>
    <List.Items items={clubs} renderItem={renderClub} />
  </List>
)}
```

**What a neighbour reads can be asked for ahead**, with `prefetch`. At rest, once
the page on screen has its answers and has painted them, the box asks what the
route actions of the next page will ask, then those of the previous one. The page
is still built under the finger, but from answers already there: no wait shows.
Off by default, since every page one stops on then costs the reads of two more.

```jsx
<RouteTravel routes={pages} renderNeighbour={renderNeighbour} prefetch>
  <PlayerPage />
</RouteTravel>
```

It is `route.preload(params)` for each of them: every route action of the route
reads its params as if the address were `route.buildUrl(params)` — the route's own
`paramsSignal` and `matchingSignal` read as they will there, and so do its states
(a weak state not given reads its default, any other one not given keeps what it
holds) — and the instance prerun is the one the arrival runs. Only that route
answers this way: another route's params, or a `computed` of them, read what they
hold now. A row driven by hand calls it the same
way. Don't prerun the actions yourself: their params getters would then be written
twice, and once one of them changes, the prefetch asks for an instance the arrival
does not run.

Pages that are not a row, like the destinations of a bottom bar, are asked for ahead
at the same moment with `whenPageAtRest(callback)`. It calls back once, after the
page's route actions have answered, every `<List.Items itemsAction>` on screen has
decided what to ask for and been answered, every `<Box mount="after-paint">` has
built what it holds (a list below the first screen included), no route transition
is playing, no travel asked of a `SlideContainer` or a `RouteTravel` (a tab pressed)
is playing, and the page is painted. A list scrolled is waited for as long as the
scroll makes it ask; what a `<Box mount="near">` builds once within reach, and a
row moving under a hand, are not waited for. It returns a cancel.

```js
whenPageAtRest(() => TOURNAMENTS_PAGE.preload({}));
```

What comes next is the app's: the order, one destination per idle period, whether
the connection is worth spending.

**The box has a height, or the document scrolls.** Pages may scroll themselves in a
box the page gives a height to. If the document is what scrolls, it goes on doing
so, and a page brought in stands where it lands once the row rests (where it was
left when one comes back to it, at its top otherwise); what is lost is
`position: sticky` inside the row (see
[drag_to_travel.md](./drag_to_travel.md#the-browser-scrolls-the-row)).

**The URL can say where the hand is heading, not where the reader is.** For a page
that is not there yet, a page of a window or a tab never visited, it changes once
the hand has really pulled, and comes back if the page is let go of. A tab already
built waits for the finger to lift. A link to a page of the row answers for the page
held while the hand holds it, whatever the URL says. A counter, a title or a
breadcrumb around the box reads `routeTravelSettledPageSignal` first, or it moves
for a pull that goes nowhere:

```jsx
const settledPage = routeTravelSettledPageSignal.value;
const shownId = settledPage ? settledPage.params.gameId : currentId;
```

It holds the `{ route, params }` the hand set off from, and is `null` from the moment
a lifted finger leaves the row moving, the URL being the truth again: the row is only
playing out what the browser decided. A trackpad has no lift, so there it holds the
page nearest the row until the row has come to rest, and the URL of a tab already built
waits for that too. A tab pressed holds nothing, and `null` is all it ever reads, even
over a row a hand has left moving: the press wins at once. One signal for the document,
for the row held last: on a page with several boxes, `route` says which row it is.
Each row holds and lets go of its own page — a row of tabs coming to rest inside a
page of another row leaves that row's hold alone, and the links of both answer for
the row they lead into.

`RouteTravel` is for pages that form a ROW the finger can push; pages related
pair by pair are animated with `defineRouteTransition`, and a given pair by one
of the two, never both (see
[route_transitions.md](./route_transitions.md#route-transitions-and-routetravel--one-pair-one-system)).
The gesture itself: [drag_to_travel.md](./drag_to_travel.md). Demos:
`src/nav/demos/route_travel/route_travel.html`,
`src/nav/demos/route_travel/route_travel_window.html`,
`src/nav/demos/tabs/tabs.html`.

## Where a navigation lands: the scroll

Five cases, and they are not a policy to configure but five different facts:

- **Going somewhere new** (a push or a replace to another path) lands at the
  top. It is an arrival: left alone, the new entry would be born holding the
  previous page's offset, which the browser would then hand back as this page's
  own. A replace changes what the back button finds, not where the reader goes:
  `<Link replace>` or `route.redirectTo()` to another page arrive like a push,
  unless the replace says the reader stays (`inPlace`, below). A push that
  keeps the path — a [layer](#a-layer-over-the-screen-what-its-address-may-say)
  opening, a [state whose values are places](#a-state-whose-values-are-places-history-push)
  — stacks an entry over the page the reader is scrolled in, and moves nothing.
- **Going somewhere new, to an element** (`/places/le-set#tournaments`) lands on
  the element: the page arrives showing it when it can draw it at once, and
  otherwise arrives at its top and lands on it once it is rendered (see
  [Landing on an element](#landing-on-an-element-the-fragment)).
- **Going back or forward** lands where that page was left, put back once the
  page is really rendered. The browser restores at the instant the entry changes,
  while the document still holds the page being left, and clamps away anything
  further down than that page is tall.
- **Replacing the entry on the same path** (a param settling, a state
  written) moves nothing: the same place said differently. A row of tabs,
  below, gives each of its tabs back where it was read. Neither does a replace
  to another path that only follows what the reader looks at — a row the
  application slides itself, its address written once the slide rests: it
  says so, `navTo(url, { replace: true, inPlace: true })`, and the document
  and its lists stay where they are, kept under the new address. A link or a `navTo()`
  to the place the document is at replaces too, as the browser answers a link
  to the address it shows: stacked, it would leave an entry that Back returns
  to without moving. The place, however
  the address spells it: a param at its default is the same named or left out.
- **A reload** lands where one was, as it would have without navi, once the
  page is there ([below](#a-page-that-is-not-whole-yet)) — and so does a tab the
  system discarded in the background, when the reader comes back to it: the
  positions are written whenever the document may end (hidden, frozen or left),
  not only when it is left.

**After a `<Link>` or a `navTo()`, a back returns to the page it was pressed
on**, the phone's button and the app's arrow alike — also when it leads to the
page one just came from. A discussion, the game it is about, then a link to the
discussion: the back arrow gives the game. Such a link stacks like any other,
and lands like any other, at the top. A press that IS a way back says so:
`navBack()` gives back the screen the reader came from, `navBackTo(url)` leads
to one address, by going back when the entry behind is that place and by taking
the place of the current entry otherwise
([above](#the-back-arrow-navback)). Either way it lands like a back, as an
`asReturn` does (below), and so does `navBack()`'s `fallback`.

**One whose destination is the entry right ahead becomes a real traversal**,
one step forward: the page a back has just left, pressed for again. That entry
stands over the page on screen already, so the next back is the one a push would
have given, and the page comes back where it was left. The destination is that
entry when every state holds there what it holds in the entry, however the two
addresses spell it: a param at its default is the same named or left out. Only
towards entries of this document that it has seen — where the browser hides its
stack, navi knows the entries the document wrote or landed on; one from before a
reload it has not, and the link stacks — and never when the push carries
explicit state. A traversal lands when the browser answers, after the call has
returned; so a state written with `history: "push"` stacks its entry, since what
is written right after it (a layer, then what is open inside it) belongs on that
entry.

A push is an arrival even when it means a return: a bar entry leading back to a
thread whose address names the item one was reading
(`/games?at=<id>`) is, by its path, a new arrival at the top — the same push from
a notification would be one. Only the link knows, and it says so:
`<Link asReturn>`, `navTo(url, { asReturn: true })`. The push still stacks its
entry (with `replace`, it takes the place of the current one), and lands like a
back: the document where that address was last left, its lists on the
positions they kept there
([scroll.md](./scroll.md#where-the-list-opens-and-where-it-is)). An address never
left opens at its top as usual, and so does one whose search has changed since:
the address is matched as written, and another param shows something else. Positions are kept for the addresses the
history holds, and for the last fifty others (the tab of a row left, the page
an `asReturn` goes back to); an address left further back than that opens at
its top too.

### A page that is not whole yet

A position is put back into whatever the page shows at that moment. When that is
a stand-in — a pending screen, a `<Loading>` fallback, a list of three skeletons
— the document is shorter than the page the position was taken on, the offset is
clamped to it, and the reader lands at the top of a page that arrives a moment
later.

**After a reload or a back/forward, navi waits for the route actions** that the
page has nothing to draw for: its code arriving on its own
([dynamic_import.md](./dynamic_import.md)), a read the previous document did not
keep ([`keepPageOnScreen`](./resource.md#keeppageonscreen-the-page-on-screen-drawn-again-by-the-next-document) draws a kept one at once, and that one
is not waited for), a read reset since the page was left. The position is
written at once into what the page shows meanwhile, as far as that goes — left
at the top until then, the page would be seen jumping, and a route transition
photographs it as soon as it renders — and put back again once they have
answered and the page has rendered. Until then the address's position is the
one being put back: what scrolls the document meanwhile — a stand-in clamping
the offset — is not recorded under it. When one of them fails, nothing more is
written: the screen saying so is not the page the position was taken
on, and the position stays for the visit that brings it back. What it costs: a
slow read that every page asks for delays the position of every page, since
nothing tells navi which reads set the height.

A route action that starts asking later is waited for when it says what it
waits for: its `when`, a condition on app state the page did not have yet (the
signed-in user, an age gate). The position is written into what the page shows
and stays pending while a `when` of the page says no; the action that starts
once it holds is waited for the same way, and the position is put back again
once it is drawn. Params that say no are not waited for: they read the address,
and this one asks nothing of the action — when it asks later (a search typed),
the page has changed under the reader, and writing the old position would undo
whatever they or the app did meanwhile. So a gate on app state goes in `when`,
and the params keep what depends on the page:

```js
const BOOK_ACTION = routeAction(
  BOOK_ROUTE,
  BOOK.GET,
  () => ({ slug: bookSlugSignal.value }),
  { when: () => catalogOpenSignal.value },
);
```

A `when` that never holds on this page (a reader who is not an admin) keeps the
position pending until the reader takes over. An action whose params are
another's answer needs nothing: the position is read again once that answer is
drawn, and the action asking by then is waited for.

**What navi cannot see, the page says**: a read it starts itself
(`useAsyncData(…, { run: true })`), content whose height arrives late. While
`useHoldScrollRestoration(held)` is given `true`, the position of a reload or of
a back/forward is written only as far as the page goes; it is put back again
after the render that turns it `false`:

```jsx
const [games] = useAsyncData(GAMES, { loading: true, run: true });
useHoldScrollRestoration(games === undefined);
```

A read that fails leaves it `true`, and nothing is written, for the same reason
as above. A row of tabs is not held: it gives a tab its position as it travels,
and measures right after (see [below](#a-row-of-tabs-each-tab-where-it-was-read)).

**The reader taking over cancels it.** A finger, a click, a wheel or a key
while the position is pending, and it is not written again: moved afterwards,
they would lose whatever they had started on. Going elsewhere cancels it too.

A `<List>` that opens on an item is the opposite case, and needs nothing: it
places the document itself, by measuring the item, and the url's offset is not
put back over it ([scroll.md](./scroll.md#where-the-list-opens-and-where-it-is)).

### Landing on an element: the fragment

A link meant to bring one element under the reader's eyes — a notification
pointing at a section several screens down, a shared link to a comment, a row in
a list — is an `id` on the element and a `#id` in the link. Nothing else:

```jsx
<Box id="tournaments">…</Box>

// anywhere else — <Link route> builds no fragment, so the link spells its href
<Link href={`${PLACE_ROUTE.buildUrl({ slug })}#tournaments`}>…</Link>
```

The browser answers a fragment when the document finishes loading and on a
fragment navigation within the page — both before the data has drawn the element
— and a navigation navi routes is not a fragment navigation at all. So navi
answers every navigation it routes to a URL carrying a hash. A `#id` link to the
page one is already on is the browser's to follow — it jumps, and stacks an
entry, into which navi writes what is open on the page, so that a back finds the
page as it was and the back arrow counts it — and navi then answers it like
any other arrival:

- **a page arrived at from another one arrives on the element**, when it can
  draw it as soon as it renders — its data is in memory. navi builds the
  `<Box mount="after-paint">` it is in and places it before the page is shown:
  before a route transition photographs it, so the page slides in with the
  element in view. With its data still on its way, the page arrives at its top
  and the element is landed on once it is there, a jump. A tab a `RouteTravel`
  row slides in, the document scrolling, slides in already on the element and
  rests there; with its data on its way, it slides in at its top;
- **it waits for the element, and for the page.** The element must exist and
  show something (`checkVisibility`): one inside a closed tab or a folded
  `<details>` has not arrived, and navi opens nothing to reach it. And no route
  or action may be loading: what sits above it may still push it down, and a
  node reused from the page being left is there before its own data;
- **it gives up** once the document has stopped working for a moment (or after a
  maximum wait, for one that never does): a link to an element that is gone lands
  where a link without a fragment would, with no mark;
- **a return is not an arrival**: back, forward and a reload land where the page
  was left, and only put `:target` on the element — no scroll, no ring, no focus;
- **it answers once per arrival**: a search param written while the reader is
  there does not throw them back to the element; pressing the very link one is on
  answers again.

What the reader gets: the element against the top edge, instantly; the keyboard
focus on it when it is itself focusable — an `id` on the link or the button, not
on a box around one; and a fading ring, the element carrying `data-url-target`.
The ring is coloured by `--navi-url-target-color` and lives in `@layer navi`: an
unlayered `[data-url-target] { … }` replaces it, `animation: none` removes it.
Its length is `markDuration`, set with `setUrlTargetOptions()` along with the
alignment and the waits; it also publishes `--navi-url-target-duration`, and
setting only the variable makes the ring and the attribute disagree. The same
call takes `behavior`: `"smooth"` is for a `#id` link to the page already shown,
the one case where the scroll goes from here to there — a page arrived at from
another one is placed instantly whatever it says.

**`:target` is the lasting "this one"**, `data-url-target` the moment it arrived.
navi sets `:target` as it lands on the element — the browser never would after a
navigation navi routes, nor for an element arriving after the load — and takes
it off once the URL stops naming it: a search param a route writes rebuilds the
address without its fragment, a back returns to the page without one. A node
rendered in its place later is another element. `useUrlTargetId()` is the id the
hash designates, reactive.

A fragment says where to look; a search param says what to show. When the page
draws something differently for the value — a filter, a selected row, an open
panel — it is a [search param](#search-params); when only the reader's eyes
should go somewhere, a fragment, down to a single row (`#tournament_42`) — never
a search param plus a `scrollIntoView` in an effect, which fires before what sits
above the element has laid out, with nothing to tell it how long to wait.

A mark that only designates — the row a notification points at, outlined until
the reader moves on — is `:target` too, even though it restyles the element: it
lasts until the page next writes its URL, which is the length of "this one". A
search param would outlive it, as state the page does not act on.

Where the target lands is said for the app with `setUrlTargetOptions({ block })`,
and by a target for itself with `data-url-target-block` — on the element, or on a
box around it, a list saying it once for its items — read first. `"auto"` is the
word for a target the app cannot size ahead: one that fits the screen (less the
scroll-padding its bars reserve) lands in the middle, read with what is around
it — the row a notification points at —, one taller lands on its top, where
reading starts — an article of the terms. It is not the default: an `id` on a
heading is short, and a heading is read from where it starts. A target that
wants more room before it says so with a scroll-margin (`scrollMarginBlock` on a
`Box`), which every alignment honours — never a margin computed to push it
towards the middle, right for one height of row only.

### A row of tabs, each tab where it was read

The tabs of a `<RouteTravel>` navigate by replacing, each one another route the
reader browses rather than arrives at, sharing one scrollport — the document —
that the tab on screen makes tall: the moment the arriving tab is shorter, the
browser clamps, and the reader's place is gone. The row is the only thing that
knows this, so on every movement — a tab pressed, a hand, a page let go of and
coming back — it gives the arriving tab the offset it was read at, once it is really rendered; opens a tab
never read at its **top**, not wherever its neighbour happened to be; and never
records the clamp, which, recorded against the arriving tab's url, would destroy
that tab's own position.

**Only where the row owns the document**: nothing between the travelling box and
the viewport may scroll, and a row inside a scroller of its own leaves that
offset alone. An `overflow: hidden` on any ancestor is enough to take the row out
of the document's scrollport — it holds an offset even without a scrollbar, where
`overflow: clip` holds none — so it is the first thing to look for when a row
does not give positions back. And a tab whose height depends on something still
loading is not tall enough when its position is put back: the row does not wait
for it ([A page that is not whole yet](#a-page-that-is-not-whole-yet) is for a
reload and a back). What navi itself builds after the first frame
(`<Box mount="after-paint">`, see
[scroll.md](./scroll.md#many-sections-box-mountafter-paint)) is not such a
page: the part the position shows is built before it is written.

## Creating something, then editing it

The create screen, the page of what was created, the edit screen — three routes,
one form, and a movement between them — are assembled in
[create_and_edit.md](./create_and_edit.md).

## Tabs that are not routes

`SlideContainer` holds slides that replace one another in one box, with the same
gestures and the same travelling bar, and — unless its signal is one the URL
holds, see below — nothing written to the URL. Use it when the position genuinely
is not a place one should be able to link to:

- the steps of a wizard, or the screens of a picker, inside a dialog or a popover
  — a popup is promoted to the browser's top layer, so no container can hold two
  of them side by side and `RouteTravel` has nothing to work with there;
- a carousel, or any window over something endless (days, months);
- a panel switch local to one widget, which nobody would ever send a link to.

If the answer to "should a link be able to open the app on this?" is yes, it is a
route.

```jsx
<Nav slideContainer="messagerie" currentIndicator>
  <Link slide="unread" variant="tab">Non lus</Link>
  <Link slide="read" variant="tab">Lus</Link>
</Nav>
<SlideContainer id="messagerie">
  <Slide area="unread">…</Slide>
  <Slide area="read">…</Slide>
</SlideContainer>
```

The row names its container by id, so it can sit anywhere on the page, and its
bar follows the slides, a finger dragging them included. `<Link slide>` has no
href and behaves like a button: this is not a link to anywhere.

### A `SlideContainer` in the URL: a position that is not a place one came from

"Should a link be able to open the app on this?" has a third answer, and a wizard
is exactly it: **yes for reading and for reloading, no for history.** The step
should be legible in the address bar and survive a reload, and should NOT stack
an entry per step: the back arrow of a form means "leave this form", not "one
question back", and four steps that each push walk the reader backwards through a
form they thought they had left. A search param already IS a position in the URL
that replaces rather than pushes; declare the step as one, and hand its signal to
the container:

```js
const stepSignal = stateSignal("when", {
  id: "step",
  oneOf: ["when", "where", "who", "recap", "done"],
  autoFix: true, // a value outside oneOf is repaired, and the address with it
  // the step qualifies THIS visit, not the screen: a link built to the editor
  // does not inherit it, and it goes back to the default when the route stops
  // matching
  weak: true,
});
export const ALERT_EDIT_ROUTE = route("/alerts/:alertId/edit", {
  searchParams: { step: stepSignal },
});
```

```jsx
<SlideContainer signal={stepSignal}>
```

Where it opens is the state's own default — a bound container does not own its
position, so one place says where the step starts, the same place a reset goes
back to — and the param is absent from the address while the step IS that
default. The container **walks** to the step the address asks for rather than
jumping to it: the address comes from outside the box (typed, shared, kept from a
session that has moved on), so every slide on the way is asked to let go the way
a key would ask it, and the first one that holds is where one stops —
`?step=done` cannot open a confirmation for something nobody sent. The signal is
then written with the area actually shown, and only the travels that HAPPENED are
written (one a lock or `onCurrentChange` refused never reaches it, or is written
back). A value no slide carries is left as asked: refusing it is the state's job,
`oneOf` + `autoFix`. A container remembers nothing across a reload, so a step the
app knows is already satisfied says so itself (`required={!alreadyFilled}`,
`preventNavNext={!published}`).

**A start that depends on the page one is on** — a wizard creating something
opens on its first question, the same wizard editing something opens on its
summary — is said by the ROUTE, not by the state and not by the container:

```js
const stepSignal = stateSignal("when", { id: "step", weak: true });
route("/alerts/create", { searchParams: { step: stepSignal } });
route("/alerts/:alertId/edit", {
  searchParams: { step: { signal: stepSignal, default: "recap" } },
});
```

Everything that asks "is this the default" then asks the route one is on: both
addresses stay clean on the step they open on, and going from one to the other
moves the step with it. Where two matching routes declare the state — a frame
and a page below it, `/games/` defaulting to `"list"` and `/games/:gameId` to
`"infos"` — the route one is on is the most specific of them: `/games/W-ABC`
opens on `"infos"`, whatever the order given to `setupRoutes`. Two containers on one screen are two signals — the one
holding the route's signal owns the param; a gallery of wizards side by side
hands each a `useSignal` of its own, and nothing goes into the address.

### A state whose values ARE places: `history: "push"`

Replacement is the default because most URL-held state qualifies the screen one
is on. A state whose values are places one came from — the photo being looked at
in a gallery — says so where it is declared, and one write can still say
otherwise:

```js
const photoSignal = stateSignal(undefined, { id: "photo", history: "push" });
photoSignal.set(nextPhoto, { history: "replace" });
```

A slide reached by DRAGGING is such a write — swiping back and forth with a thumb
is browsing, not a trail one wants to walk home along — and `SlideContainer`
replaces for its own drags even when its state pushes.

A slide PRESSED for (a step, a tab, a key, a command) that the entry right behind
shows is a back to it, the way the back button would go: in a trail of steps,
"Summary" pressed on the payment step gives `[agenda, summary]` with the payment
ahead, never `[agenda, summary, payment, summary]`, whose back button walks
forward. Only when every other state of that entry holds what it holds here
(a param at its default is the same named in the address or left out of it),
and when that entry is one the document has seen: one from before a reload is
not, and the press then stacks.
Whatever answers the travel (`onCurrentChange`) is asked before anything is
written, so a refused one leaves the history as it was.

States written in the same batch — an effect putting the page back to 1 as the
tab changes — leave in one navigation, and a push asked by any of them makes it
a push: the replace beside it is part of the same move, not a reason to drop
the entry the move asked for.

### What this is not

It is not a route. A search param bound to a `SlideContainer` moves the box, not
a page: nothing is declared for the steps, nothing matches on them, and no route
transition is written for them. A position several parts of the app must react
to is still a route. Demo: `src/layout/demos/8_slide_container_demo.html`.

## A layer over the screen: what its address may say

Some things are opened from everywhere and drawn OVER whatever the reader was
looking at: the settings behind a gear in the top bar, a photo, a help sheet.
Closing one puts the reader back exactly where they were — on the page they had,
not one the app picked — and the address has to hold it, for the same reasons
every other position does: a reload lands on it, a link opens on it, the back
button closes it. Routing decides a great deal of what is on screen — which page
is mounted, whose data loads, which bar entry lights up, which movement plays —
so a layer, a pure fact of layout, cannot be given just any address:

> The URL may say what is drawn OVER the screen. It must never name a place the
> reader is not at.

### `/me/settings` names a place the reader is not at

Settings opened from anywhere and drawn over anything are not inside `/me`, even
when they conceptually belong to "me". Written `/me/settings`, the router
believes otherwise, and everything that reads the router inherits the belief:

- the bar entry for the "me" section lights up while the settings cover a game;
- the screen the reader was on is REPLACED by a page of the "me" section: the
  covering is a fiction that lasts as long as the animation;
- a route transition plays a crossing between two pages that never crossed, and
  its back half plays on every way out — the sheet lifts to reveal a page that
  was never underneath;
- closing does not return to `/me`, it returns to wherever the reader was, which
  the address never said.

These do not get fixed one at a time: `currentExcept`, a `"none"` relation, a
hand-rolled `active` each patch one reader of the lie, and the next reader
arrives quietly wrong.

### What the search param buys: the way back is in the address

`/settings` at the top level is honest about not being inside `/me`, but it is
still a PAGE: the screen beneath is gone, and closing has nowhere written to
return to — so the rule is about not claiming a position, not about search
params. `/places?settings` says both which screen the reader is on and what is
drawn over it, so closing needs no memory at all: exact after a reload, from a
link someone sent, in a new tab. `/settings` has to remember instead — the
browser's history of the tab often covers for it after a reload, but a link
someone else opens has none of it, and neither does a bookmark. Only the address
travels.

### The wiring

```js
const settingsSignal = stateSignal(false, {
  id: "settings",
  type: "boolean",
  weak: true,
  history: "push",
});
export const ROOT_ROUTE = route("/", {
  searchParams: { settings: settingsSignal },
});
```

```jsx
<Button command="--navi-toggle" commandFor="settings_panel">⚙</Button>
…
<SidePanel
  id="settings_panel"
  signal={settingsSignal}
  side="top"
  expandY
  animation
/>
```

Every piece of it answers something:

- **declared on the ROOT route**, so the layer opens over every screen, where its
  door in the furniture is;
- **`weak`**: a link built to a page never inherits a layer that happens to be
  open — a layer qualifies one visit, it is not part of anyone's address;
- **`history: "push"`**: the layer is a place one came from, and the back button
  closes it. The closing is never an entry of its own —
  [popup_open.md](./popup_open.md#signal--the-app-holds-it-both-ways) owns what a
  `signal` bound to a URL writes on open, on close, and on cancel;
- **the panel is rendered outside the page area**, next to the router: over the
  pages and the fixed bars alike, mounted while closed, `animation` giving it an
  entrance of its own (a `SidePanel` has none by default);
- **`expandY`**, because a sheet is content-tall by default and a layer covers
  the screen. A tab row inside it must NOT get `expand`: that is both axes, and
  in the panel's column the row eats the height and pushes everything below it
  off screen;
- **no `defineRouteTransition` for it.** The page beneath does not change, so
  there is no pair of pages to move between — route transitions are for pages
  replacing pages ([route_transitions.md](./route_transitions.md)). Nor does
  what is open on it: a popup or a section kept with `navState` stays open under
  the layer ([popup_open.md](./popup_open.md#navstate--the-history-entry-holds-it)).
  When a link inside the layer does change the page, see
  [below](#a-link-inside-the-layer-leads-to-a-page).

### Places inside the layer

A layer big enough to have tabs holds them the way a wizard does — a search param
of its own, `oneOf` its pages, replacing rather than pushing, so the back button
closes the layer instead of stepping back one tab. Everything in
[A `SlideContainer` in the URL](#a-slidecontainer-in-the-url-a-position-that-is-not-a-place-one-came-from)
applies unchanged, and a layer is exactly the case
[Tabs that are not routes](#tabs-that-are-not-routes) names for `SlideContainer`
over `RouteTravel`.

```js
const settingsTabSignal = stateSignal("account", {
  id: "settings_tab",
  oneOf: ["account", "alerts", "advanced"],
  weak: true,
});
```

The address then grows and shrinks with what the reader does: `/me` closed,
`/me?settings` open on the tab it opens on, `/me?settings&settings_tab=alerts`
one tab further, and back to `/me?settings` returning to the first. Two params,
because they answer two questions — is the layer there, and which of its pages
is shown. A popup's `value` answers another one, WHICH of several popups is open
(one sheet per card under a single `?seat=<gameId>`), not what varies inside one
(see [popup_open.md](./popup_open.md#signal--the-app-holds-it-both-ways)).

**What a tab reads is asked for while the layer is open, not while the tab is
shown.** Under a hand the signal is only written once the row has landed, and a
neighbour is on screen from the first pixel. So a read whose params depend on the
signal asks after the travel, and its slide travels without it. `mount="near"` keeps
the slide built, not what it reads. Ask from the opening, and let the slide read its
question, as
[a popup that loads data](./popup_open.md#a-popup-that-loads-data) does:

```js
// asked while the layer is open, whichever tab is on screen
export const LINKED_ACCOUNTS = routeAction(ANY_PAGE, ACCOUNT.GET_MANY, () => {
  return settingsSignal.value;
});
// read by the slide, on screen, sliding away, or with the layer closing
export const LINKED_ACCOUNTS_SHOWN = ACCOUNT.GET_MANY.bindParams(true);
```

Read through the route action, a slide loses its data as soon as there is
[nothing to ask](./actions.md#nothing-to-ask-and-coming-back): while the layer
closes, or as soon as the tab is left if the params follow it. The question standing,
reopening finds the answer and sends nothing, unless the action's `keep` says that
answer is too old.

The cost is one request per read at each first opening, for tabs that may never be
looked at. navi does not tell an application which slides a hand can bring in, so a
row too heavy to ask for everything has no finer answer than this.

### A link inside the layer leads to a page

The terms of use behind an About dialog, a profile behind a name in the
notifications: a link inside the layer leads to another page, and the layer does
not follow — its params are `weak`, the link drops them, and the layer closes in
the navigation that brings the page. The back button brings both back: the page,
and the layer over it as it was, on the tab it was on.

Neither is a movement of the layer's. **The page changing is its movement**: a
layer opened or closed by the navigation that puts another page on screen plays
no entrance and no exit, and its slides land where the address puts them rather
than travelling there — a tab row's indicator with them. A route transition
towards that page already carries the layer: photographed with the page it
covers, it leaves with that page and comes back with it
([route_transitions.md](./route_transitions.md#pages-between-fixed-bars-the-transition-area)).
Without one, the page cuts, and the layer cuts with it. Played on its own as
well, the layer would move twice — dropping in over a page that is sliding.

The line is the page, not how the navigation was made: the back button closing
the layer itself (`/me?settings` → `/me`) is the layer's own movement, and plays
its exit. A page is what navi moves between — a new path, or a param that a
relation or a `RouteTravel` row names as a page. A search param the page merely
reads keeps the page, and a layer that changes with it moves on its own.

### What it costs

This is a compromise, and it is worth stating rather than discovering:

- **the page beneath stays mounted and alive under an opaque layer.** Its actions
  keep running, refreshing, retrying, for something nobody can see. Nothing tells
  a route "you are covered", and nothing should be inferred from a layer being
  open — the reader is still on that page, and will be back on it in a moment;
- **the router knows nothing about layers.** `<Route>` renders pages; the layer is
  drawn beside them by the application, and "over" is not a routing concept;
- **the app really is on the page underneath**, which is right for
  `aria-current`, for the bar, for a link built while the layer is open — and
  wrong for anything wanting "the settings are what is current": that reads the
  layer's own state, not the router.

Demo: `src/nav/demos/route_transition_fixed_bars/route_transition_fixed_bars.html`
— a bar holding both doors side by side: notifications, a page that replaces the
screen with a route transition, and settings, a layer that covers it.
