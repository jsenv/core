# Route transitions

How pages of an app move against each other when the user navigates:
`defineRouteTransition`, `defineRouteDefaultTransition`, what one link may ask for
on top of them, and how to decide which movement, if any, a navigation deserves.
The accepted forms and the shipped types are in the JSDoc of
`defineRouteTransition`.

Demos, in `src/nav/demos/`: `route_transition/route_transition.html` (the
movements), `route_transition/route_transition_default.html` (a default
transition), `route_transition_fixed_bars/route_transition_fixed_bars.html`
(pages between fixed bars), `route_transition/route_transition_with_travel.html`
(with a `RouteTravel` inside).

- [What a transition is for](#what-a-transition-is-for)
- [A page opened from anywhere](#a-page-opened-from-anywhere)
- [Choosing a movement](#choosing-a-movement)
- [A default transition — when](#a-default-transition--when)
- [When one navigation knows better](#when-one-navigation-knows-better)
- [A traversal retraces its crossing](#a-traversal-retraces-its-crossing)
- [Pages between fixed bars: the transition area](#pages-between-fixed-bars-the-transition-area)
- [Custom movements](#custom-movements)
- [A movement that opens from the element pressed](#a-movement-that-opens-from-the-element-pressed)
- [A movement a hand holds](#a-movement-a-hand-holds)
- [Two routes matching one url](#two-routes-matching-one-url)
- [Route transitions and `RouteTravel` — one pair, one system](#route-transitions-and-routetravel--one-pair-one-system)
- [A transition says nothing about data](#a-transition-says-nothing-about-data)
- [The page being left stays until its movement is over](#the-page-being-left-stays-until-its-movement-is-over)
- [A signal bound into the DOM changes the picture](#a-signal-bound-into-the-dom-changes-the-picture)
- [Waiting for a navigation: the address is not the page](#waiting-for-a-navigation-the-address-is-not-the-page)
- [What a transition costs](#what-a-transition-costs)
- [When nothing plays](#when-nothing-plays)

## What a transition is for

A transition states a **relation** between two pages, and the user reads it as a
map: a page sliding in from the right says "this place is deeper, the way back is to
the left". A movement stating a relation the app does not have, such as a slide
between two sibling tabs, teaches a false map, which is worse than no animation. So
the unit of declaration is the pair, not the app:

```js
defineRouteTransition(MY_GAMES_PAGE, GAME_PAGE, "slide-x");
defineRouteTransition(RADAR_PAGE, GAME_PAGE, "slide-x");
```

Two pages never written in the same relation play **nothing** between each other.
"Mes parties" and "Radars" are two tabs side by side: a cut is the honest rendering
of that. Declare the relations that exist and let the rest cut.

A page is a route, or `{ route, params }` when a param is what makes the page. A
param named `undefined` means the address leaves it out.

## A page opened from anywhere

A page whose door is in the fixed furniture (a gear in the top bar) is opened from
every screen and closed back onto it. Leave the `from` out:

```js
defineRouteTransition(null, SETTINGS_PAGE, "cover-top");
```

Arriving there plays forward from wherever, and **any** navigation out of it that no
pair names plays back, a link to a page below it included. That is right for a door
in the furniture, wrong for a page in a stack (see
[a default that reads the history](#a-default-transition--when)). A pair naming the
same destination wins. A page reached from one particular screen is paired with that
screen: the pair says more.

A page with no door at all is from anywhere too, as the not-found page is:

```js
const NOT_FOUND_PAGE = routeFallback();
// <Route fallback={NOT_FOUND_PAGE} element={NotFoundPage} />
defineRouteTransition(null, NOT_FOUND_PAGE, "slide-x");
```

**Such a page is still a PAGE**: it takes the screen's place. Something drawn OVER
the screen, which gives it back on closing, is a layer: no relation is written for
it (see
[navigation.md](./navigation.md#a-layer-over-the-screen-what-its-address-may-say)).

## Choosing a movement

- **`slide-x`**: going INTO something (a list item, a card, a notification). The most
  common relation in an app.
- **`slide-y`**: the same relation, when the layout reads as a column.
- **`cover-right` / `cover-left` / `cover-bottom` / `cover-top`**: a page that
  INTERRUPTS (settings, a composer), returned from to find the page beneath
  unchanged. Name the edge its door is on.
- **`zoom`**: a detail brought closer, such as a photo.
- **`cross-fade`**: a soft change with no spatial claim.
- **`none`**: a cut, written down. Needed only to override one way of a pair, or the
  default.

Two rules matter more than the individual choices:

- **One movement per KIND of relation, app-wide.** If opening a game slides from the
  right, opening a profile should too.
- **Keep reciprocity.** The way back is the same movement reversed, by default. Write
  the way back only to give it a DIFFERENT movement, or `"none"`. Written with the
  same one, both crossings play forward and the pair can never say "back" (navi
  warns).

## A default transition — when

`defineRouteDefaultTransition("cross-fade")` plays on every navigation that puts
another page on screen and that no relation covers. It does not play when the page
stays (a search param written, a layer opening), nor between two pages of a
`RouteTravel` row.

- **App-shaped UI** (bars, tabs, pages one goes into): no directionless default. The
  silence between sibling tabs is part of the grammar.
- **Content-shaped site** (documents, articles): a global cross-fade can be right.

A default has no direction, so `slide-*` and `cover-*` play nothing of their own there
(navi warns). One thing does order two arbitrary pages: the history. An app built as
a **navigation stack**, where every link goes one level deeper and every back one
level up, says so:

```js
defineRouteDefaultTransition({ type: "slide-x", direction: "history" });
```

A push plays forward, a back plays back, a replace plays nothing. Relations still
answer first, so they only say what is NOT one level deeper: a composer covering
from the bottom, a link going up on purpose. Destinations that replace each other
without movement, like the tabs of a bottom bar, are each written `"none"` from
anywhere:

```js
for (const destination of [MY_GAMES_PAGE, ALERTS_PAGE, PLAYERS_PAGE]) {
  defineRouteTransition(null, destination, "none");
}
```

## When one navigation knows better

A relation holds for every way of reaching a page, and some ways are walked against
the map: a badge on a profile leading back to the game it was won in. The navigation
itself may ask for something, for **that navigation and no other**:

```jsx
// The rare way round: the pair's movement, turned round.
<Link
  route={GAME_ROUTE}
  routeParams={{ id }}
  routeTransition={{ direction: "back" }}
>
  {badge.gameName}
</Link>
```

```js
GAME_ROUTE.navTo({ id }, { routeTransition: { direction: "back" } });
```

The request overrides **field by field** what the relation, or the default, says:

- `{ direction: "back" }` keeps the pair's movement and turns it round;
- `"zoom"` swaps the movement;
- `{ duration: 500 }` changes the pace;
- `"none"` cuts, and lands a `RouteTravel` row without its travel.

A pair no relation was written for takes the request too. A plain `<a>` says it with
`data-navi-route-transition-request`, a type name or the object as JSON.

## A traversal retraces its crossing

The back button and `navBack()` undo a crossing: they play what was played on the way
in, reversed, a link's `routeTransition` included. A forward plays it again.

This wins over everything the relations **deduce**, not over what you **wrote** for
that exact way:

| back from B to A                                | plays                         |
| ----------------------------------------------- | ----------------------------- |
| nothing written for `B → A`                     | the way in, reversed          |
| `B → A` written from anywhere (`null → …`)      | the way in, reversed          |
| `B → A` covered by a default transition         | the way in, reversed          |
| the way in asked for by a link (`direction: …`) | what the link asked, reversed |
| `defineRouteTransition(B, A, "none")`           | nothing                       |
| `defineRouteTransition(B, A, "flip")`           | flip, forward                 |

So a link walking the map the other way only says `routeTransition`; there is no
reverse pair to write. With no crossing remembered (several entries at once, an entry
written by another document), the relations answer.

## Pages between fixed bars: the transition area

By default the movement plays on the document itself, which is right when pages are
the whole viewport. With fixed bars, it drags a blank band across the screen where
they stand. Wrap the pages:

```jsx
<RouteTransitionArea className="app">
  <Route>…</Route>
</RouteTransitionArea>
```

The movement then plays inside that region and the bars hold still. For an app with
fixed bars this is not optional. It is a `Box`, so the layout the pages need goes on
it. An element that already holds the pages can wear
`data-navi-route-transition-area` instead. Either way it has to be a real box: with
`display: contents` nothing is photographed.

**What each thing around the pages does**

| what                                                                   | during the movement                               | to write                                                                                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| a `FixedBar` both pages have (the same element)                        | holds still                                       | nothing                                                                                                                    |
| a `FixedBar` only one page has                                         | travels with its page                             | nothing                                                                                                                    |
| a modal `Dialog` open on a page, a popup in the top layer              | same two cases, its wall included                 | nothing                                                                                                                    |
| a sticky strip above the area, not a `FixedBar`                        | the pages would slide over it                     | `useTransitionCover(ref, edge)`                                                                                            |
| an element of yours outside the area, over the pages (a mini-player)   | hidden under the pictures                         | `data-navi-furniture`, or the top layer                                                                                    |
| an element inside the area                                             | part of its page                                  | nothing                                                                                                                    |
| a `position: fixed` element inside the area (a page's floating button) | missing on Android, once the page is scrolled far | `position: sticky` in a rail ([how](./view_transitions.md#on-android-a-fixed-element-is-missing-from-a-page-scrolled-far)) |

A bar each page renders for itself is two bars: each travels with its page. A bar
the app gives its own `view-transition-name` keeps its name and its keyframes; the
name must be worn before the movement starts, not only under
`:root[data-navi-route-transition]`.

**A door in a bar stays pressable if it says so.** Everything photographed is deaf to
the pointer for the length of the movement
([view_transitions.md](./view_transitions.md#an-element-captured-in-a-view-transition-cannot-be-pointed-at)).
That is right for the pages, wrong for the gear one presses again to close what it is
still opening. Put `pressableDuringRouteTransition` on that `<Link>` or `<Button>`
(`data-navi-route-transition-pressable` on anything else): the way back then turns the
movement round. It works for a bar that holds still, not for one travelling with its
page. The click, and the gestures declared with `interactions`, reach the control;
its own `onPointerDown` does not.

**A navigation landing while another plays** does not cut it: the movement is hurried
to its end and the next one starts from there.

Take navi's warnings here as bugs to fix: an area that was not captured, several
areas at once (the browser then refuses every route transition), pages travelling on
the document beside something captured on its own, a `view-transition-name` inside
the area that only one of the two pages has. On Android, a `clip-path` in a page can
blank part of the picture (see
[view_transitions.md](./view_transitions.md#on-android-a-captured-element-can-be-blank-at-either-end)).

## Custom movements

A type navi does not ship is a name of your own. The root wears
`data-navi-route-transition-type="<type>"` and
`data-navi-route-transition="forward"|"back"` for the length of the transition, and
your CSS says the `animation-name`s. Write them for both groups, `root` (the document
travels) and `navi-route-transition` (an area does):

```css
:root[data-navi-route-transition-type="spin"][data-navi-route-transition="forward"] {
  /* what a bar belonging to one page is given to travel with it */
  --navi-route-transition-leave: spin-out;
  --navi-route-transition-enter: spin-in;

  &::view-transition-old(root),
  &::view-transition-old(navi-route-transition) {
    animation-name: spin-out;
  }
  &::view-transition-new(root),
  &::view-transition-new(navi-route-transition) {
    animation-name: spin-in;
  }
}
```

navi gives any named type the rest: each picture at the size it was taken at, two
opaque pages, the animation held where it ends.

- **One page over the other**: say which one is covered,
  `--navi-route-transition-covered: old` when the page arriving comes over, `new` on
  the way back. The covered page then goes under with its bars, as in `cover-*`.
- **These three values go on the root. Any other value goes on `::view-transition`**:
  a custom property changed on the root restyles the whole document
  ([view_transitions.md](./view_transitions.md#what-makes-a-transition-restyle-the-whole-document)).
  The values navi publishes are there too, and only there:
  `--navi-transition-window-width` / `-height` (the window the pages move in) and
  `--navi-route-transition-travel-x` / `-y` (the distance a page travels).
- **Animating one side only** leaves the other on the browser's fade, which needs
  `mix-blend-mode: plus-lighter`. navi sets `normal`, so your rule must weigh more:
  `html:root[data-navi-route-transition][data-navi-route-transition-type="spin"]`.

## A movement that opens from the element pressed

A page can grow out of the button that opened it, and close back into it (Material's
container transform). navi hands the rectangle of the press to a type of your own, on
`::view-transition`:

```
--navi-route-transition-door-top / -left / -width / -height / -radius
```

- They are in the coordinates of the picture that moves (the page arriving on the way
  in, the page leaving on the way back), so `inset()` and `transform-origin` take them
  as they are.
- The door is the `<Link>` or the `<Button>` pressed. When the shape seen is another
  element, inside it or around it, mark that one with
  `data-navi-route-transition-door`. A `navTo()` answering a press names it with
  `element`.
- The way back closes into the door it opened from, after a reload too.
- **They are absent when no press started the movement** (an address typed): every
  `var()` needs a fallback.

```css
:root[data-navi-route-transition-type="door"] {
  &::view-transition {
    /* No door: grow from the middle. */
    --door-shape: inset(
      var(--navi-route-transition-door-top, 50%)
        calc(
          100% - var(--navi-route-transition-door-left, 50%) -
            var(--navi-route-transition-door-width, 0px)
        )
        calc(
          100% - var(--navi-route-transition-door-top, 50%) -
            var(--navi-route-transition-door-height, 0px)
        )
        var(--navi-route-transition-door-left, 50%) round
        var(--navi-route-transition-door-radius, 0px)
    );
  }
  &[data-navi-route-transition="forward"] {
    --navi-route-transition-covered: old;
    &::view-transition-old(root),
    &::view-transition-old(navi-route-transition) {
      animation-name: door-still;
    }
    &::view-transition-new(root),
    &::view-transition-new(navi-route-transition) {
      animation-name: door-open;
    }
  }
  /* "back": covered: new, door-close on the old picture, door-still on the new. */
}
@keyframes door-open {
  from {
    opacity: 0;
    clip-path: var(--door-shape);
  }
  33% {
    opacity: 1;
  }
  to {
    opacity: 1;
    clip-path: inset(0 round 0);
  }
}
/* The covered page stands still: left to the browser, it would fade. */
@keyframes door-still {
  to {
    translate: 0 0;
  }
}
```

Fade the page in over the first third: the first frame shows the page at the door's
place, not the button's label. Write both ends of the clip: `inset()` does not
interpolate with `none`.

## A movement a hand holds

A swipe on a bar towards the neighbouring destination wants that page beside the
finger while the hand decides. Pages that form a row take `RouteTravel`. Pages that
cannot be one navigate with the movement held:

```js
import { navToHeld } from "@jsenv/navi";

const hand = navToHeld(url, {
  replace: true,
  routeTransition: { type: "slide-x", direction: "forward" },
});
if (hand) {
  hand.progress(0.42); // at each move of the finger, from 0 to 1
  hand.commit({ duration: 180 }); // let go past half, or flicked
  // or hand.cancel(): let go short
} else {
  // nothing may move here: navigate at the release, as a tap would
}
```

- **The navigation is real, at once**: the address changes and the page arriving
  renders and loads. Only its pictures wait for the hand.
- **`cancel()` undoes the navigation.** A push undone leaves its entry ahead, so
  Forward returns to it; `replace: true` leaves nothing, and is usually what a swipe
  between destinations means.
- **`null`** means nothing moved and nothing navigated: no view transitions, reduced
  motion, or the url already current.

## Two routes matching one url

A relation is resolved through **which page is current**, not through the branch the
router renders. A url matched by two of the routes named in relations gets the
movement of whichever was mentioned first:

```js
const ALERTS_ROUTE = route("/me/alerts");
const ALERT_CREATE_ROUTE = route("/me/alerts/create");
const ALERT_DETAIL_ROUTE = route("/me/alerts/:alertId"); // "create" is an alertId

defineRouteTransition(ALERTS_ROUTE, ALERT_DETAIL_ROUTE, "slide-x");
defineRouteTransition(ALERTS_ROUTE, ALERT_CREATE_ROUTE, "cover-bottom"); // slides instead
```

Fix the route, not the relation: make one of them decline the url (see
[navigation.md](./navigation.md#which-values-a-param-accepts)). Two routes matching
one url also run two route actions. navi names both routes once in the console.

```js
const ALERT_DETAIL_ROUTE = route("/me/alerts/:alertId", {
  params: { alertId: (alertId) => alertId !== "create" },
});
```

## Route transitions and `RouteTravel` — one pair, one system

- **`RouteTravel`** is a ROW: a total order of pages, which a finger pushes.
- **`defineRouteTransition`** declares individual relations, with no gesture.

A given PAIR of routes takes one of the two, or the page moves twice. Between two
pages of a row, the default transition stands down by itself. A relation you write
for that pair, or for the page arriving from anywhere, does not, and neither does a
link's `routeTransition`: do not write them on routes the row owns.

`routeTransition: "none"` lands a row at once, for a navigation that must not travel:

```js
GAME_ROUTE.navTo({ id: sisterId }, { replace: true, routeTransition: "none" });
```

The two live together in one app, on different pairs: a row of sections the thumb
pushes, inside a `<RouteTransitionArea>` whose pages one goes into. A relation written
on a bare route covers all its params, so "from any section" is one line. Demo:
`src/nav/demos/route_transition/route_transition_with_travel.html`.

## A transition says nothing about data

A relation does not change what the page arriving loads, reloads or keeps. A
completed action still holds its answer, and a `<List.Items>` still revalidates what
it draws (see
[list_refresh.md](./list_refresh.md#who-decides-the-re-read--and-who-does-not)). A
page wanting fresh data asks for it, with or without a movement.

## The page being left stays until its movement is over

The page being left stays mounted, hidden (`display: none`), until the movement is
over: taking it down would delay the first frame. For the page and the application
around it:

- **What the navigation changed does not re-render it.** A component reading the URL
  or a signal bound to it keeps its last render: the page is taken down as it was.
- **Its effects keep running meanwhile**, and a signal changing during the movement
  re-renders what reads it. What it reads through `useAsyncData` holds still.
- **Its cleanups run after the page arriving is up.** One that puts back what it found
  (a class on `<body>`, a value in a shared store) overwrites the new page's. Write
  such a registration as "the last to arrive wins", as navi's `<Head>`, `SlotFill`
  and `FixedBar` do.
- **A page come back to is mounted anew**, even during the movement. What it held only
  in its own state starts over; a list or a box with an `id` reopens where it was
  ([scroll.md](./scroll.md#a-box-that-comes-back-an-id-too)).
- **Its lists are mounted beside the page arriving's**: two lists with the same `id`
  overwrite each other's position
  ([scroll.md](./scroll.md#a-list-that-comes-back-one-id-one-list)).
- **Its popups and its focus leave with it.** The page arriving takes the focus inside
  the movement ([autofocus.md](./autofocus.md#a-page-arriving-and-a-return)).

It is taken down at once when a modal dialog is open, since a modal keeps everything
else out of reach, and when both pages sit under a `<Loading>` that the page arriving
suspends.

## A signal bound into the DOM changes the picture

The picture of the page being left is taken a frame after the navigation, and navi
holds every render until then. A signal given straight to the DOM is not rendered:
as a child (`{countSignal}`) or an element's prop (`title={titleSignal}`), it writes
itself into the node, and both sides of the movement show the new value. Where a
movement photographs it, read it in the render: `{countSignal.value}`. The same goes
for a popup lifted out of its anchor ([popup_lift.md](./popup_lift.md)).

`flushSync` between the navigation and the picture has the same effect. Flush before
navigating (dev warns).

## Waiting for a navigation: the address is not the page

The URL changes first and the screen after, by one frame under a transition. No
thumb moves that fast, but a test does:

```js
// ✗ resolves while the page being left is still on screen: goBack() returns from nowhere
await page.getByTestId("game_card").click();
await page.waitForURL(/\/games\//);
await page.goBack();

// ✓ wait for something only the page arriving can show
await page.getByTestId("game_card").click();
await expect(page.getByTestId("game_edit_link")).toBeVisible();
await page.goBack();
```

## What a transition costs

One frame per navigation: the browser photographs the page being left at its next
rendering opportunity, and the page arriving is built only then. The rest is
avoidable:

- **Restyling the whole page being left** as the movement starts: an unscoped
  `::highlight()` rule, a custom property changed on the root (see
  [view_transitions.md](./view_transitions.md#what-makes-a-transition-restyle-the-whole-document)).
- **Restyling the page arriving more than once**: writing, once it is up, something
  all its elements inherit, or an app's `:has()` rule on a list container over its
  rows. An attribute set on the container says the same for nothing.
- **Re-rendering the page being left** on what arrives during the movement. A
  `<Link>`, `RESOURCE.useById` and `useAsyncData` avoid it; a component reading
  `action.dataSignal.value` itself does not.
- **Nothing is gained by starting at the pointer-down**: the picture can only be taken
  on the frame after the click.

The pace is `--navi-route-transition-duration` (300ms by default) for everyone, or
`{ type, duration }` on one relation.

## When nothing plays

The navigation cuts, a `RouteTravel` row or a `SlideContainer` lands at once, for:

- someone whose system asks for less motion (`prefers-reduced-motion: reduce`);
- a back the browser has already animated, such as a swipe in Safari;
- a load or a reload;
- a browser without view transitions.

The app must remain fully usable that way, which it is if its transitions state
relations rather than carry information.
