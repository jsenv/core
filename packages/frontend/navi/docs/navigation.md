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
  - [A row of tabs, each tab where it was read](#a-row-of-tabs-each-tab-where-it-was-read)
- [Creating something, then editing it](#creating-something-then-editing-it)
- [Tabs that are not routes](#tabs-that-are-not-routes)
  - [A `SlideContainer` in the URL: a position that is not a place one came from](#a-slidecontainer-in-the-url-a-position-that-is-not-a-place-one-came-from)
  - [A state whose values ARE places: `history: "push"`](#a-state-whose-values-are-places-history-push)
- [A layer over the screen: what its address may say](#a-layer-over-the-screen-what-its-address-may-say)

## The rule that decides everything else: the position belongs in the URL

Where the user is (which section, which tab, which sub-page) is state. Put it in
the URL unless there is a reason not to. Back and forward then work, a reload
lands where the user was, the place can be shared, and anything in the app can
send the user there with a `<Link route={…}>`, knowing nothing of the component
that displays it. None of this can be added cheaply later.

So the default shape of a tab row is routes: `<Nav>` + `<Link route>` +
`<RouteTravel>`. `SlideContainer` is the exception (see
[Tabs that are not routes](#tabs-that-are-not-routes)). In between, a position
can be read from the URL without a history entry per step
([A `SlideContainer` in the URL](#a-slidecontainer-in-the-url-a-position-that-is-not-a-place-one-came-from)).

## Declaring routes

Create every route with `route()` and declare them all in one `setupRoutes()`
call: which route is more specific, and which one owns a signal, is decided
across the whole set.

```js
// routes.js
import { route, setupRoutes } from "@jsenv/navi";

export const HOME_ROUTE = route("/");
export const GAMES_ROUTE = route("/games");
export const GAME_ROUTE = route("/games/:gameId");

setupRoutes([HOME_ROUTE, GAMES_ROUTE, GAME_ROUTE]);
```

Keep them as named exports of one module: that file is the map of the
application. A route is a plain object, usable outside any component:
`buildUrl()`, `navTo()`, `redirectTo()`, `matching`.

### A page or a frame: the trailing slash

- `route("/map")` is a **page**: it matches `/map` and nothing below it.
- `route("/map/")` is a **frame**: it matches `/map` and every address below it.
  The root `/` is always a frame; `route("")` is the root as a page.

A frame is what stays on screen while one moves below it: the map under its
panels, an admin shell around its sections. A page is one screen among others,
even when its address starts theirs (the profile at `/me`, beside the address
book at `/me/players`). To choose, ask whether the route is still on screen at
the addresses below it. The answer decides more than what renders:

|                                                                    | page `route("/map")`                                           | frame `route("/map/")`                                              |
| ------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------- |
| matches `/map/flow`                                                | no                                                             | yes                                                                 |
| its search params, on `/map/flow`                                  | absent: they belong to `/map` alone                            | held: the url keeps them, the signal follows them                   |
| `/map/:panel` defaulting to `"isochrone"`, beside `/map/isochrone` | `/map` is this page alone, the panel lives at `/map/isochrone` | `/map` opens on the isochrone panel, and a link to it builds `/map` |

So a frame written without its slash shows in two ways: its search params
disappear from the addresses below it, and its address does not open on the
default section.

`/map` and `/map/` typed in the address bar match the same routes, and navi
builds `/map`.

### A document that is not at the root: `setBaseUrl`

A second document in the same site, such as an admin panel at
`/admin/admin.html`, writes its routes as if its directory were the root, after
`setBaseUrl("/admin/admin.html")` in its routes module, above `setupRoutes()`.
**The server has to answer that document for every address below it.** jsenv's
dev server does; any other host needs the rule.

An address outside the base is not this document's: no route matches it, and a
plain `<Link href>` to it is left to the browser.

### The History API, or the Navigation API: `enableNavigationApi`

navi uses the History API, which every browser has. `enableNavigationApi()`,
called at the top level of the app's entry before `setupRoutes()`, uses the
Navigation API where the browser has it. Both leave the same entries and answer
the same way; nothing else in the app changes.

### A section is allowed to be a route of its own

When a segment takes a **finite, known set of values**, declare one literal route
per value rather than one parameterized route:

```js
// ✅ each section is a route object of its own
export const MY_GAMES_ROUTE = route("/games/my_games");
export const CANDIDATE_GAMES_ROUTE = route("/games/candidates");
export const FINISHED_GAMES_ROUTE = route("/games/finished");
```

`routes.js` then lists the places the application has, a wrong section is a
missing import rather than a string nobody checks, and each section can carry
search params of its own. Params stay for what the code cannot enumerate (an id,
a date), and for a finite set handled uniformly by a `.map()`.

A literal and a param can sit on the same segment, and both then match:
`/games/my_games` is also a `/games/:section`. Write the literal branch first
(see [Rendering routes](#rendering-routes)) and constrain the param (see
[Which values a param accepts](#which-values-a-param-accepts)).

#### Declaring the sections is what makes them places

Both forms written together say different things:

```js
export const MY_GAMES_ROUTE = route(`/games/me/:section=${sectionSignal}`);
export const MY_GAMES_TO_COME_ROUTE = route("/games/me"); // the default: no segment
export const MY_GAMES_CANDIDATE_ROUTE = route("/games/me/candidate");
export const MY_GAMES_DONE_ROUTE = route("/games/me/done");
```

- `MY_GAMES_ROUTE.buildUrl()` reads its signal: a link to "my games" in the
  bottom bar **reopens the section you were looking at**.
- `MY_GAMES_TO_COME_ROUTE.buildUrl()` always gives `/games/me`: a tab must point
  at its own section, not at the one already open.

The default section can also have an address of its own, when the bare address is
another page:

```js
export const PROFILE_ROUTE = route("/me"); // a page, not a frame
export const ADDRESS_BOOK_ROUTE = route(`/me/:section=${bookSectionSignal}`); // default "players"
export const PLAYERS_ROUTE = route("/me/players");
export const GROUPS_ROUTE = route("/me/groups");
```

A page at the bare address plus a literal for the default make the param
required: `/me` is the profile alone, and `ADDRESS_BOOK_ROUTE.buildUrl()` gives
`/me/players` or `/me/groups`, never `/me`. Without one of the two, the bare
address is the default section.

When no literal is declared for a value, that value stays a qualifier, carried by
the url of a route above it:

```js
export const ADMIN_ROUTE = route(`/admin/:section=${sectionSignal}/`);
export const ADMIN_SETTINGS_ROUTE = route(`/admin/settings/:tab=${tabSignal}`);
// nobody declared /admin/settings/advanced, so on tab "advanced":
// ADMIN_ROUTE.buildUrl() → /admin/settings/advanced ("admin, where you left it")
```

#### What a path param holds once its page is left

While its route matches, a path param's signal is what the address says. Once
the route stops matching:

- on a page of the **same family** (one route below the other, or two sections
  under one frame other than the root), a param without a default goes back to
  `undefined`;
- on a page of **another family**, it keeps its value: `GAME_ROUTE.buildUrl()`
  from the settings reopens the same game;
- a param with a default keeps its value in both cases, and a `weak` one goes
  back to its default in both.

So a signal read away from its page may hold what an earlier page left in it:
code acting on it asks whether its route matches first.

### Which values a param accepts

A param says which segments it accepts, and a route whose param declines the
segment does not match at all:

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

This is what lets a param sit at the root without swallowing every
single-segment address: `/cgu` stays another route's url, and `<Route fallback>`
is reachable.

A param is **required**: `/users/:id` does not match `/users`, whatever its
signal holds. Two declarations let the address stop before it:

- `:name?`: ``route(`/users/:id?=${userIdSignal}`)`` matches `/users` too, with
  `id` absent;
- a default, which the bare address then stands for (see
  [Declaring the sections](#declaring-the-sections-is-what-makes-them-places)
  for the case that makes it required again).

#### Constrain the shape, never the existence

A constraint answers one question on the url alone: **is this segment addressed
to this route?** It can say that a segment looks like a game code, not that the
game exists. That is for the route action and the page, on a route that did
match, with a screen free to say "this game is gone" and offer a way out.

When several matching routes bind the **same signal**, the most specific one
reads it from the address. Constrain the others anyway, or give them another
signal: `/:gameId/:state` should not match `/games/W-ABC234PQ` at all.

### An address that only sends elsewhere

Some addresses are not pages: the root of an app whose home screen is "my
games", the old address of a section that moved. The route says so itself:

```js
export const HOME_ROUTE = route("/", { redirectRoute: MY_GAMES_ROUTE });
```

It is resolved before the url is written anywhere: no history entry, no route
action, nothing mounted, and going back lands on the page before it. So declare a
redirection on the route, **never as a page rendering `null`** that navigates in
an effect: that page's action runs, and a transition can even animate to it. It
fires on the route's own address only, not on what a frame matches below it.
Which params carry over: JSDoc of `redirectRoute` and `redirectRouteParams`.

#### A search param only the link carries: `dropSearchParams`

A share link can carry a param that is not for the app (`?v=k3f9x2`, because
WhatsApp caches one preview per address). Left in the bar, it gets copied and
shared again, stale. The route that owns the address drops it on arrival with
`dropSearchParams: ["v"]`. A redirecting route cannot do this: a search param
never makes a pattern fail to match, so it would redirect the address to itself.

#### When the destination depends on data

`/admin` sends the reader to the first section their permissions allow, which is
not known until `GET /me` has answered. That is not a redirection but a landing
that loads: a route action, which redirects once the answer is there.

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

The params function is not optional: without one, a route action is prerun when
the pointer reaches a link to it
([dynamic_import.md](./dynamic_import.md#ahead-of-the-render-intent)), and here
that would navigate on a hover. Something is on screen while the request is out,
so give this route a real waiting screen.

### Search params

A param that qualifies a page rather than naming it (a zoom level, a sort, a view
mode) is a search param, declared with the signal it syncs with both ways:

```js
const vueSignal = stateSignal("liste", {
  id: "vue",
  oneOf: ["liste", "carte"],
});
export const HOME_ROUTE = route("/", { searchParams: { vue: vueSignal } });
```

The signal and the URL are the same state: never keep a `useState` beside a route
param for the same fact.

**Where it exists.** On its page's address; for a frame, on every address below
too, so one declared on the root route holds everywhere. Two pages may each have
a `?q=` of their own. A param several pages need, and no frame holds, is declared
on each of them with the same signal.

**What a write does.** It changes that param and leaves the rest of the address
as it stands, params no route declares included. It replaces the history entry
rather than stacking one: a param that qualifies a screen is not a place. A state
whose values are places says so, see
[`history: "push"`](#a-state-whose-values-are-places-history-push).

**Links: `amend`.** A link is built for a page one goes to, as from anywhere: a
`weak` param it does not name is left at its default. That is what a bar entry
or a "start over" wants. A link inside a page that changes something about that
page (a step, a filter, a sheet opened over it) says `amend`: its address is the
one the reader is at, with its `routeParams` changed.

```jsx
<Link route={BOOKING_ROUTE} routeParams={{ step: "recap" }} amend>
  Continue
</Link>
```

In code, `route.buildUrl(params, { amend: true })` and
`route.navTo(params, { amend: true })`; a param named `undefined` is taken out.
Do not rebuild the address by spreading `route.paramsSignal` into `routeParams`:
it holds defaults too, and a link pins the value it is given when the state's
default is dynamic or the state `persists` (the first free day becomes a day the
link asks for). What the address itself names is `route.rawParamsSignal`.

**Several params, one value.** An answer kept as several params (a level and its
reach) and drawn by one control is
`stateSignalGroup({ levels: levelsSignal, level_exact: levelExactSignal })`: an
object read from the params and written back into them as one move.

#### A value written per frame

Browsers refuse an address written too often: Safari throws a `SecurityError`
past 100 writes per 10 seconds, Chromium and Firefox drop the writes silently
(navi warns in dev).

**An address records where a value was put down, not the path the finger took.**
Hold a dragged value in the component while the pointer is down and write it on
release; write a movement with no release (a wheel zooming, a fly-to) once it has
settled. When every intermediate value is a valid address, such as the centre of
a panned map, let navi debounce the browser's copy:

```js
const eastSignal = stateSignal(0, {
  id: "e",
  type: "number",
  debounceUrl: 200,
});
```

Routes and renders still follow every write; only `window.location` waits. A
`stateSignal` bound to a `Wheel` needs it: the wheel writes every row it passes
through.

## Rendering routes

`<Route>` is the only primitive. With `children` it is a container that renders
the branch matching the URL; with a `route` it is a branch; with `fallback` it is
the branch taken when no sibling matches.

Two patterns can match one url (`/games/my_games` is also a `/games/:gameId`),
and a container renders the **first** branch that matches, in the order written,
not the most specific. So write the branches from the most precise to the widest,
the pages of a `RouteTravel` row included:

```jsx
<Route>
  <Route route={MY_GAMES_ROUTE} element={MyGamesPage} />
  <Route route={CANDIDATE_GAMES_ROUTE} element={CandidateGamesPage} />
  <Route route={GAME_ROUTE} element={GamePage} />
  <Route fallback element={NotFoundPage} />
</Route>
```

- **The not-found page** can be named with `routeFallback()`
  (`<Route fallback={NOT_FOUND_PAGE} …/>`), so that a transition can be written
  about it (see
  [route_transitions.md](./route_transitions.md#a-page-opened-from-anywhere)).
- **Which page is on screen** is `renderedPageSignal`, the `{ route, params }` of
  the deepest page rendered, or the `routeFallback()`. Read it there: several
  routes can match one address, and only the order of the branches says which
  renders.
- **A section with a shared prefix** owns its sub-router: one leaf on
  `/dashboard/` whose element renders its own `<Route>` tree and chrome. Pages
  sharing a layout but no prefix use a container, `<Route element={AuthLayout}>`,
  which receives the active child as its children.
- **A page names itself** with its own `<Head><title>…</title></Head>`. The last
  `<Head>` shown holds the title and the theme colour, so a layout's `<Head>` is a
  default under every page.

### Loading data

A page reads its data from a route action through `useAsyncData` and says only
what it renders. Waiting is delegated to a `<Loading>`, failing to an
`<ErrorBoundary>`, both written **between** the container and its branches: the
container reads through them, so a set of pages shares one.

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

The boundary goes **outside** the `<Loading>`: a page suspends first and fails
second, and a boundary inside the suspended tree is held with it. What happens to
a failure no boundary takes: [error_handling.md](./error_handling.md).

The pages share how the wrapper is written, not one instance of it: it is mounted
with each page. What must stay from one page to the next (a sidebar and its
scroll, a field being typed in) goes in a layout, `<Route element={Layout}>`.

## Links and tab rows

`<Link route={…}>` builds its href from the route, knows whether it is the
current one, and fetches the code of where it leads when the pointer or the focus
reaches it. `<Nav currentIndicator>` draws the bar that marks the current tab,
for the whole row:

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

The bar follows a hand on a `RouteTravel` row, and glides when the change between
two tabs plays as a route transition (`currentIndicatorSlides`, on by default).
With no movement, it jumps.

**`replace` is what a row of tabs wants**: the neighbour is a lateral move, so
the whole row weighs one history entry, and the back button leaves by where the
reader came in. The same word exists on `navTo(url, { replace: true })` and
`<Button replace>`; `route.redirectTo()` replaces too.

**An entry often stands for a whole section.** "Lieux" stays lit on `/places/42`
with `currentAlso={[PLACE_ROUTE]}`; `currentExcept` names a place under the
section it does not stand for. A link with `routeParams` is current only while
every one of them is the address's, so a tab opening the first video of a list
and standing for all of them names its own route: `currentAlso={[VIDEO_ROUTE]}`.
Neither is a cure for a route that lies about where the reader is (see
[what its address may say](#a-layer-over-the-screen-what-its-address-may-say)). A
`<Button route>` takes the same props and is drawn as a link.

**Presses that leave this page alone.** navi routes a plain click that moves this
tab. A `target` other than `_self`, a `download` and a click with a modifier key
are the browser's, and nothing is prefetched for the first two. With a modifier
key the link's `command` and `action` do not run either, since the reader stays
on this page; on a link that opens elsewhere by what it is (`target`,
`download`), they do.

## The back arrow: `navBack`

An arrow drawn inside the app promises the screen the reader came from, never the
page before the app, which is what `history.back()` gives on a screen opened cold
from a shared link. navi counts the entries of this document; do not count them
in the app, and do not read `window.history.length`, which counts the whole tab.

```jsx
const canNavBack = useCanNavBack(); // reactive; canNavBackSignal outside components
```

```js
navBack({ fallback: USER_ME_ROUTE.buildUrl() });
```

```jsx
<Button command={`--navi-nav-back:${USER_ME_ROUTE.buildUrl()}`}>←</Button>
```

The `fallback` replaces the current entry, so that the phone's back button does
not walk back into the screen just left. Without one, a `navBack()` with nothing
of this document behind does nothing.

**A close is not a back arrow.** `navBack()` goes to whatever entry is behind,
with the values it held: a tab switched while a card was open over the map comes
back to its old value. A close promises the screen without the layer, so it says
which address that is:

```js
navBackTo(GALLERY_ROUTE.buildUrl({ photo: undefined }, { amend: true }));
```

```jsx
<Button command={`--navi-nav-back-to:${closedUrl}`}>×</Button>
```

When the entry behind is that place, it goes back and lands on the address given:
the entry the opening pushed is gone, and the tab stays switched. Otherwise the
address replaces the current entry. "That place" is the same page with the same
`history: "push"` states; the ones that only qualify the screen are not compared.
A popup bound to a `history: "push"` signal closes this way by itself
([popup_open.md](./popup_open.md#signal--the-app-holds-it-both-ways)).

## Tabs that travel: `RouteTravel`

`<RouteTravel>` wraps the `<Route>` tree of a row of tabs and makes it a row the
browser scrolls, one page per snap point, moved by a tab, the back button or a
hand:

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

- The order of the row is the order the children are written. The row stands on
  the **first** page that matches, and a page left out does not travel.
- That `<Route>` holds the pages themselves: a `<Route>` with routes of its own is
  refused there. `<Loading>` and the like may stand between them.
- A page is built when its route first matches, and stays built.
- A swipe **replaces** the current entry. Write the tabs with `<Link replace>`, so
  that a press and a swipe to the same neighbour write the same history.
- Between two pages of the row, the default route transition stands down: the
  travel is the movement (see
  [route_transitions.md](./route_transitions.md#route-transitions-and-routetravel--one-pair-one-system)).

**A window over something longer.** For pages that are one route with other
params, give the pages as `routes`. The children are then one page, rendered once,
whatever the address:

```jsx
<RouteTravel
  routes={players.map(({ id, name }) => ({
    route: PLAYER_ROUTE,
    params: { id },
    name,
  }))}
  renderNeighbour={(page) => <PlayerSkeleton name={page.name} />}
  prefetch
>
  <PlayerPage />
</RouteTravel>
```

Give a few pages on each side of the one on screen, not the whole list: a hand
reaches only the next page, while every render goes over every entry. `routes`
may be given again, recentred, as the reader moves.

**`renderNeighbour`** says what stands where a page is not built yet: its
background, its skeleton, the name the list already holds. Without it, a hand
uncovers the box's background. It renders with the page, so keep it light. It is
not the page: its route does not match, so it reads nothing. When the page's list
scrolls in its own box, open the stand-in's list where the page's will be, or the
reader sees it jump:

```jsx
renderNeighbour={(page) => (
  // no `id` here: it names the page's list
  <List defaultScrolled={scrolledAt(page, "clubs_list")} expandY>
    <List.Items items={clubs} renderItem={renderClub} />
  </List>
)}
```

**`prefetch`** asks for what the next and previous pages read, once the page on
screen is at rest, so that a swipe builds a page whose answers are there. Off by
default: every page one stops on costs the reads of two more. Do not prerun those
actions yourself; `route.preload(params)` is what it calls, and it asks for exactly
what the arrival will ask.

Pages that are not a row, like the destinations of a bottom bar, are asked for
ahead at the same moment. The order, and whether the connection is worth spending,
are the app's:

```js
// answers in, movements over, page painted; returns a cancel
whenPageAtRest(() => TOURNAMENTS_PAGE.preload({}));
```

**The box has a height, or the document scrolls.** Pages may scroll themselves in
a box given a height. If the document is what scrolls, it goes on doing so, at the
cost of `position: sticky` inside the row (see
[drag_to_travel.md](./drag_to_travel.md#the-browser-scrolls-the-row)).

**During a pull, the URL can say where the hand is heading, not where the reader
is.** For a page not built yet, the address changes as soon as the hand has really
pulled, and comes back if it lets go. `<Link>` accounts for it. A counter, a title
or a breadcrumb around the box reads `routeTravelSettledPageSignal` first, or it
moves for a pull that goes nowhere:

```jsx
// { route, params } of the page the hand set off from, null when no hand holds a row
const settledPage = routeTravelSettledPageSignal.value;
const shownId = settledPage ? settledPage.params.gameId : currentId;
```

The box must outlive the pages it travels between: never render it inside the
`element` of one of them.

The gesture itself: [drag_to_travel.md](./drag_to_travel.md). Demos, in
`src/nav/demos/`: `route_travel/route_travel.html`,
`route_travel/route_travel_window.html`, `tabs/tabs.html`.

## Where a navigation lands: the scroll

| the navigation                                     | where it lands                                                                   |
| -------------------------------------------------- | -------------------------------------------------------------------------------- |
| to another path, pushed or replaced                | at the top                                                                       |
| to another path with a `#id`                       | on the element ([below](#landing-on-an-element-the-fragment))                    |
| on the same path (a param written, a layer opened) | nothing moves, pushed or replaced                                                |
| back, forward                                      | where that page was left                                                         |
| a reload, a tab the system had discarded           | where one was                                                                    |
| along a `RouteTravel` row                          | where that tab was read ([below](#a-row-of-tabs-each-tab-where-it-was-read))     |
| a link to the address one is already at            | replaces, as the browser does: no entry that Back would return to without moving |

Two navigations have to say what they mean, because their path says otherwise:

- **A push that is a return**: a bar entry leading back to a thread whose address
  names the item one was reading. `<Link asReturn>` or
  `navTo(url, { asReturn: true })` stacks its entry and lands where that address
  was last left, the document and its lists alike. An address never left opens at
  its top, and so does one whose search differs: the address is matched as written.
  So does an address the page itself wrote over, as a state following the scroll
  does (`/manga/x/2` become `/manga/x/2?page=7.93`), unless another history entry
  holds it, or the browser has no Navigation API to tell.
- **A replace that follows what the reader looks at**: a row the application slides
  itself, its address written once the slide rests.
  `navTo(url, { replace: true, inPlace: true })` moves nothing.

**After a link, a back returns to the page it was pressed on**, also when the link
led to the page one had just come from. A press that is a way back says so with
`navBack()` or `navBackTo(url)`, and lands like a back.

A link to the page a back has just left is one step forward in the history, not a
new entry, so that page comes back where it was left.

### A page that is not whole yet

A position is put back into whatever the page shows at that moment. When that is a
skeleton, the document is too short and the reader would land at the top.

**After a reload or a back/forward, navi waits for the page's route actions**
(its code, its reads) and puts the position back once they have answered and
rendered. If one fails, nothing more is written: the error screen is not the page
the position was taken on. The cost: a slow read that every page asks for delays
the position everywhere.

Two things navi cannot guess:

- **A gate on app state goes in `when`, not in the params.** A `when` that says no
  (the user is not known yet) keeps the position pending until it holds; params
  that return nothing mean this page asks nothing, and are not waited for.

  ```js
  const BOOK_ACTION = routeAction(
    BOOK_ROUTE,
    BOOK.GET,
    () => ({ slug: bookSlugSignal.value }),
    { when: () => catalogOpenSignal.value },
  );
  ```

- **A read the page starts itself, or content whose height arrives late**, is said
  with `useHoldScrollRestoration(held)`: the position is put back after the render
  that turns it `false`.

  ```jsx
  const [games] = useAsyncData(GAMES, { loading: true, run: true });
  useHoldScrollRestoration(games === undefined);
  ```

**The reader taking over cancels it**: a finger, a click, a wheel or a key while
the position is pending, or going elsewhere.

A `<List>` that opens on an item needs none of this: it places the document itself
([scroll.md](./scroll.md#where-the-list-opens-and-where-it-is)).

### Landing on an element: the fragment

To bring one element under the reader's eyes (a section several screens down, a
shared comment, a row in a list), put an `id` on the element and a `#id` in the
link. Nothing else:

```jsx
<Box id="tournaments">…</Box>

// anywhere else: <Link route> builds no fragment, so the link spells its href
<Link href={`${PLACE_ROUTE.buildUrl({ slug })}#tournaments`}>…</Link>
```

The browser answers a fragment before the data has drawn the element, so navi
answers it: it waits for the element to be there and visible, and for the loading
above it to be over, then lands on it. Never write a search param plus a
`scrollIntoView` in an effect: it fires before what sits above has laid out.

- When the data is already in memory, the page arrives showing the element, inside
  a route transition too. Otherwise it arrives at its top and jumps to the element
  once it is there.
- An element inside a closed tab or a folded `<details>` has not arrived: navi opens
  nothing to reach it. After a while it gives up, with no mark.
- Back, forward and a reload land where the page was left, not on the element.
- Pressing the very link one is on answers again.

**What the reader gets**: the element against the top edge, the keyboard focus on
it when it is itself focusable (so put the `id` on the link or the button, not on a
box around it), and a fading ring while the element carries `data-url-target`. The
ring's colour is `--navi-url-target-color`; an unlayered `[data-url-target] { … }`
replaces it. Change its length with `setUrlTargetOptions({ markDuration })`, never
with the `--navi-url-target-duration` variable alone: the ring and the attribute
would disagree.

**Where it lands**: `setUrlTargetOptions({ block })` for the app, or
`data-url-target-block` on the element or a box around it. `"auto"` puts a target
that fits the screen in the middle and a taller one on its top: use it for rows. A
target that wants room above it says so with `scrollMarginBlock`.

**`:target` is the lasting "this one"**, set by navi until the URL stops naming the
element, which any search param written by a route does. Use it to outline the row a
notification points at. `useUrlTargetId()` is the same id, reactive.

A fragment says where to look; a [search param](#search-params) says what to show.
When the page draws something differently for the value (a filter, an open panel),
it is a search param.

### A row of tabs, each tab where it was read

The tabs of a `<RouteTravel>` share one scroll, the document's. The row gives each
tab back the offset it was read at, and opens a tab never read at its top.

- **Only when the document scrolls the row.** Nothing between the row and the
  viewport may scroll, and an `overflow: hidden` on any ancestor is enough to break
  it: use `overflow: clip`. It is the first thing to look for when a row does not
  give positions back.
- The row does not wait for a tab still loading: a tab too short when it is shown
  loses its position.

## Creating something, then editing it

The create screen, the page of what was created, the edit screen: three routes and
one form, assembled in [create_and_edit.md](./create_and_edit.md).

## Tabs that are not routes

`SlideContainer` holds slides that replace one another in one box, with the same
gestures and the same travelling bar, and nothing written to the URL. Use it when
the position is not a place one should be able to link to:

- the steps of a wizard, or the screens of a picker, inside a dialog or a popover;
- a carousel, or a window over something endless (days, months);
- a panel switch local to one widget.

If a link should be able to open the app on it, it is a route.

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

The row names its container by id, so it can sit anywhere on the page. A
`<Link slide>` has no href and behaves like a button.

### A `SlideContainer` in the URL: a position that is not a place one came from

A wizard is a third case: its step should survive a reload, but should **not** stack
an entry per step, because the back arrow of a form means "leave this form". A
search param is exactly that. Declare the step as one, and hand its signal to the
container:

```js
const stepSignal = stateSignal("when", {
  id: "step",
  oneOf: ["when", "where", "who", "recap", "done"],
  autoFix: true, // a value outside oneOf is repaired, and the address with it
  weak: true, // the step qualifies THIS visit: a link to the editor does not inherit it
});
export const ALERT_EDIT_ROUTE = route("/alerts/:alertId/edit", {
  searchParams: { step: stepSignal },
});
```

```jsx
<SlideContainer signal={stepSignal}>
```

- It opens on the state's default, and the param is absent from the address there.
- The container **walks** to the step the address asks for, and stops at the first
  slide that refuses to let go: `?step=done` cannot open a confirmation for
  something nobody sent.
- It remembers nothing across a reload, so a step the app knows is satisfied says so
  itself (`required={!alreadyFilled}`, `preventNavNext={!published}`).

**A start that depends on the page** (a wizard creating something opens on its first
question, the same one editing opens on its summary) is said by the route:

```js
const stepSignal = stateSignal("when", { id: "step", weak: true });
route("/alerts/create", { searchParams: { step: stepSignal } });
route("/alerts/:alertId/edit", {
  searchParams: { step: { signal: stepSignal, default: "recap" } },
});
```

This is not a route: nothing matches on a step, and no route transition is written
for one. A position several parts of the app must react to is a route. Demo:
`src/layout/demos/12_slide_container_url_demo.html`.

### A state whose values ARE places: `history: "push"`

Replacement is the default because most URL-held state qualifies the screen one is
on. A state whose values are places one came from, such as the photo looked at in a
gallery, says so where it is declared. One write can still say otherwise:

```js
const photoSignal = stateSignal(undefined, { id: "photo", history: "push" });
photoSignal.set(nextPhoto, { history: "replace" });
```

- A slide reached by **dragging** replaces anyway: swiping back and forth is
  browsing, not a trail one walks home along.
- A slide **pressed** for that the entry right behind shows goes back to it, so
  "Summary" pressed on the payment step does not stack a second summary.
- States written in the same batch leave in one navigation, and it is a push as soon
  as one of them asks for a push.

## A layer over the screen: what its address may say

Some things open from everywhere and are drawn OVER what the reader was looking at:
the settings behind a gear in the top bar, a photo, a help sheet. Closing one puts
the reader back exactly where they were. The address has to hold it, like any other
position, but not just any address:

> The URL may say what is drawn OVER the screen. It must never name a place the
> reader is not at.

### `/me/settings` names a place the reader is not at

Settings drawn over anything are not inside `/me`, even when they conceptually
belong to "me". Written `/me/settings`, everything that reads the router is wrong:
the "me" entry of the bar lights up over a game, the screen the reader was on is
replaced by a "me" page, a route transition plays between two pages that never
crossed, and closing has no way to know where to return. Patching each symptom
(`currentExcept`, a `"none"` relation) leaves the next one.

### What the search param buys: the way back is in the address

`/settings` at the top level is honest, but it is a page: the screen beneath is
gone. `/places?settings` says both which screen the reader is on and what is drawn
over it, so closing is exact after a reload, from a bookmark, or from a link someone
sent.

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

- **On the root route**: the layer opens over every screen.
- **`weak`**: a link built to a page never inherits a layer that happens to be open.
- **`history: "push"`**: the back button closes it. What a popup writes on open,
  close and cancel is in
  [popup_open.md](./popup_open.md#signal--the-app-holds-it-both-ways).
- **Rendered outside the page area**, next to the router: over the pages and the
  fixed bars, and mounted while closed.
- **`expandY`**: a sheet is content-tall by default. A tab row inside it must not get
  `expand`, which is both axes: it would eat the panel's height.
- **No `defineRouteTransition`**: the page beneath does not change.

### Places inside the layer

A layer with tabs holds them as a wizard holds its steps: a `SlideContainer` bound
to a search param of its own, which replaces, so the back button closes the layer
instead of stepping back one tab.

```js
const settingsTabSignal = stateSignal("account", {
  id: "settings_tab",
  oneOf: ["account", "alerts", "advanced"],
  weak: true,
});
// /me → /me?settings → /me?settings&settings_tab=alerts
```

**Ask for what a tab reads while the layer is open, not while the tab is shown.** A
hand brings a neighbour on screen before the signal is written, so a read whose
params follow the signal arrives too late, and `mount="near"` keeps the slide built,
not what it reads. Ask from the opening, and let the slide read its question, as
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
[nothing to ask](./actions.md#nothing-to-ask-and-coming-back), that is, while the
layer closes. The cost is one request per read at the first opening, for tabs that
may never be looked at.

### A link inside the layer leads to a page

The layer does not follow: its params are `weak`, the link drops them, and it closes
in the navigation that brings the page. The back button brings both back, the layer
on the tab it was on.

The layer plays no entrance or exit of its own there: the page changing is the
movement, and a route transition carries the layer with the page it covers
([route_transitions.md](./route_transitions.md#pages-between-fixed-bars-the-transition-area)).
Closed without a page change (`/me?settings` → `/me`), it plays its exit.

### What it costs

- **The page beneath stays alive under an opaque layer**: its actions keep running,
  for something nobody can see. Nothing tells a route "you are covered".
- **The router knows nothing about layers**: the app really is on the page
  underneath. That is right for `aria-current` and for links; anything wanting "the
  settings are current" reads the layer's own state.

Demo:
`src/nav/demos/route_transition_fixed_bars/route_transition_fixed_bars.html`.
