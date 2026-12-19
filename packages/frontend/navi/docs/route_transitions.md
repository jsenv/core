# Route transitions

How pages of an app move against each other when the user navigates —
`defineRouteTransition`, `defineRouteDefaultTransition`, what one link or one
`navTo` may ask for on top of them, and the thinking that decides which movement
(if any) a navigation deserves. The API grammar itself (accepted forms, shipped
type names) lives in the JSDoc of `defineRouteTransition`; this file holds what a
signature cannot say.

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
- [The rest, briefly](#the-rest-briefly)
- [When nothing plays](#when-nothing-plays)

## What a transition is for

A transition is not decoration: it states a **relation** between two pages, and
the user reads it as a map — a page sliding in from the right says "this place is
deeper, the way back is to the left", which is why the back arrow then feels
inevitable rather than learned. A movement stating a relation the app does not
have (a slide between two sibling tabs) teaches a false map, and a false map is
worse than no animation at all. So the unit of declaration is the pair, not the
app:

```js
defineRouteTransition(MY_GAMES_PAGE, GAME_PAGE, "slide-x");
defineRouteTransition(RADAR_PAGE, GAME_PAGE, "slide-x");
```

and two pages never written in the same relation play **nothing** between each
other. That silence is a statement too: "Mes parties" and "Radars" are two tabs of
a bottom bar, side by side, neither before the other — a cut is the honest
rendering of that fact. Declare the relations that exist and let the rest cut.

## A page opened from anywhere

One shape of page has no pair to write: its door is in the fixed furniture — a
gear in the top bar, a "+" in the tab bar — so it is opened from every screen and
closed back onto whichever one the reader was on. Leave the `from` out:

```js
defineRouteTransition(null, SETTINGS_PAGE, "cover-top");
```

Arriving there plays forward from wherever, leaving plays back to wherever. It is
tried last — a pair naming the same destination still owns its crossing — and it
is not `defineRouteDefaultTransition`, which is about every navigation nothing
was said about.

Leaving means ANY navigation out of it towards a page no relation names, not
only the way back: leaving is taken to be closing it. A link from it to a page
below it (a profile's list of games, from the profile) then plays back, as if
the reader were going up. That is right for a door in the furniture, and wrong
for a page in a stack — a default that reads the history knows the difference
(see [below](#a-default-transition--when)). Write it only for a door that really is furniture: a page reached from a
screen has that screen to be paired with, and the pair says more.

A page with no door at all is from anywhere too: reached by its address from
whatever screen one was on, as the not-found page is.

```js
const NOT_FOUND_PAGE = routeFallback();
// <Route fallback={NOT_FOUND_PAGE} element={NotFoundPage} />
defineRouteTransition(null, NOT_FOUND_PAGE, "slide-x");
```

So is an item's own page reached from every card it appears on: pair it only
where one screen means something different, and let the traversal retrace the way
back (see [below](#a-traversal-retraces-its-crossing)).

**Such a page is still a PAGE**: it takes the screen's place, and the reader comes
back to whatever the router puts there. A destination that must be drawn OVER the
screen and give it back exactly on closing is a layer, not a page — its address
says so differently, and no relation is written for it (see
[navigation.md](./navigation.md#a-layer-over-the-screen-what-its-address-may-say)).

## Choosing a movement

- **`slide-x`** — going INTO something: a list item opened, a card followed, a
  notification tapped. The page is deeper on the same plane; leaving it slides
  back out. The most common relation in an app.
- **`slide-y`** — the same relation on a vertical arrangement, when the layout
  genuinely reads as a column.
- **`cover-right` / `cover-left` / `cover-bottom` / `cover-top`** — a page that
  INTERRUPTS rather than continues: settings, a composer, anything modal-like that
  one returns from to find the page beneath unchanged — the covered page holding
  still says "you are not leaving, this is on top". The edge named is the one the
  page comes IN from, and the one to name is where its door is: a composer opened
  from a bottom bar covers from the bottom.
- **`zoom`** — a detail brought closer: a photo, a card expanded into a page.
- **`cross-fade`** — a soft change with no spatial claim, where a cut feels harsh
  but no direction would be true.
- **`none`** — silence, written down. Needed only to override: one way of a pair,
  or the default.

Two recommendations that matter more than the individual choices:

- **One movement per KIND of relation, app-wide.** If opening a game slides from
  the right, opening a profile should too — the user learns one grammar, not one
  rule per page.
- **Keep reciprocity.** The way back being the same movement reversed is what
  makes the map hold together. It is the default, and breaking it (a relation
  written for the exact way travelled wins over being the reverse of another)
  should answer a real asymmetry, not a styling whim: write the way back only to
  say something DIFFERENT — another movement, or `"none"`. Written with the same
  one, both crossings play forward and the pair can never say "back" again, the
  back button included; navi warns when it sees that pair.

## A default transition — when

`defineRouteDefaultTransition("cross-fade")` plays on every navigation that puts
another page on screen and no relation was written for — not on one that keeps
the page (a search param written at each keystroke or each frame of a drag, a
layer opening over the page), nor on one between two pages of a `RouteTravel`
row, whose travel is that movement (see
[below](#route-transitions-and-routetravel--one-pair-one-system)), nor at a load
or a reload. Two situations, two answers:

- **App-shaped UI** (bars, tabs, pages one goes into): not a directionless one.
  The silence between sibling tabs is part of the grammar, and such a default
  erases it. An app that is a navigation stack has one of its own (below).
- **Content-shaped site** (documents, articles, browsing): a global cross-fade can
  be right — every navigation is a soft change of subject.

A default has no direction (nothing says which of two arbitrary pages is
"before" the other), so navi's `slide-*` and `cover-*`, written on the direction,
play nothing there — the page only stands under the browser's cross-fade, deaf
to the pointer meanwhile, and navi warns in development. Written relations, and
`"none"`, always win over it.

One thing does order two arbitrary pages: the history. An app built as a
**navigation stack** — every link goes one level deeper, every back one level
up, and the level is the depth in the history rather than a rank per page —
says so on its default:

```js
defineRouteDefaultTransition({ type: "slide-x", direction: "history" });
```

- a push plays forward;
- a traversal retraces its crossing (see
  [below](#a-traversal-retraces-its-crossing)), or with none remembered plays
  back when it lands lower in the history and forward when it lands higher;
- a replace stays on its level and plays nothing;
- a navigation that keeps the page plays nothing either: a push opening a
  [layer](./navigation.md#a-layer-over-the-screen-what-its-address-may-say) moves
  the layer.

The relations still answer first, so they only say what is NOT one level deeper:
a sheet that flips to be edited, a composer covering from the bottom, a link
going up on purpose (a pair read in reverse). A page written from anywhere then
answers for its way out only on a back — a link out of it is a push like any
other. Destinations that replace each other without movement (the tabs of a
bottom bar) are each written from anywhere with `"none"`: arriving there plays
nothing, by the bar or by any link.

```js
for (const destination of [MY_GAMES_PAGE, ALERTS_PAGE, PLAYERS_PAGE]) {
  defineRouteTransition(null, destination, "none");
}
```

## When one navigation knows better

A relation is written on a PAIR, so it holds for every way of reaching the page —
and some ways are walked against the map: a player's name tapped from a game is
the common way into a profile, a badge on that profile leading back to the game
it was won in is the rare one, and plays backwards. `"none"` cannot fix it: a
relation written for a way holds for every crossing of it, the back button's
included. So the navigation itself may ask, and what it asks holds for **that
navigation and no other**:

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
navTo(GAME_ROUTE.buildUrl({ id }), { routeTransition: { direction: "back" } });
GAME_ROUTE.navTo({ id }, { routeTransition: { direction: "back" } });
```

The request takes the forms `defineRouteTransition` takes, plus `direction`, and
overrides **field by field** — what it does not name, the relation (or the
default) still answers for:

- `{ direction: "back" }` keeps the pair's movement and only turns it round;
- `"zoom"` swaps the movement; the way round and the pace are still the pair's;
- `"none"` cuts, where the pair — or the default — would have played, and lands
  a `RouteTravel` row the navigation moves without its travel (see
  [below](#route-transitions-and-routetravel--one-pair-one-system));
- `{ duration: 500 }` re-times what was already going to play.

A pair no relation was written for answers the same way: a link asking for a
movement gets it, forward unless it says otherwise; a request naming only a
`duration` or a `direction` amends the default there, and with no default plays
nothing. Navigate again by any other
means and the relations are back in charge — except the history traversal undoing
that navigation, which plays what it asked for, reversed (next section). The link
wears its request as an attribute, so a plain `<a>` says it too:
`data-navi-route-transition-request` holds a type name, or the object as JSON
(`'{"direction":"back"}'`).

## A traversal retraces its crossing

The back button, `navBack()`, `history.back()`, the browser's "next": a traversal
is not a walk on the map, it undoes one (or redoes one). The entry a push creates
remembers the crossing that created it — what played, which way, from which
entry — so a back onto the entry that crossing came from plays it reversed, and a
forward plays it again as it was. An entry keeps its crossing when a replace
rewrites its address (a param settling, a list writing where it stands).

It remembers only what the relations could not find again on their own: what a
link asked for, and what they deduced (a reverse, a page from anywhere).
Remembering is one more history write for the push, and browsers count them —
Safari refuses past 100 in ten seconds. A crossing played by the default, or by
a relation written for that very way, is not written down: the back finds the
same movement there, reversed, and the push costs one write — unless it opened
from the element pressed, which nothing finds again (see
[below](#a-movement-that-opens-from-the-element-pressed)).

That replay outranks everything the relations **deduce**, and nothing the author
**wrote** for that exact way:

| back from B to A                                | plays                         |
| ----------------------------------------------- | ----------------------------- |
| nothing written for `B → A`                     | the way in, reversed          |
| `B → A` written from anywhere (`null → …`)      | the way in, reversed          |
| `B → A` covered by a default transition         | the way in, reversed          |
| the way in asked for by a link (`direction: …`) | what the link asked, reversed |
| `defineRouteTransition(B, A, "none")`           | nothing                       |
| `defineRouteTransition(B, A, "flip")`           | flip, forward                 |

The line is drawn there because writing the way back by hand is the one tool for
breaking reciprocity, so it must reach the back button: a `"none"` written for
`B → A` silences every return from B to A, whatever pressed it. Everything else
is a deduction from a sentence about something else, and a traversal that knows
the crossing it undoes knows better. So a link walking the map the other way from
a page reached from anywhere (the author of a place's sheet, from the place) says
`routeTransition={{ direction: "forward" }}`, and the back undoes exactly that —
no reverse pair to write, none to collide with the other pages reaching the
place.

A back the browser has shown moving itself plays nothing more: a swipe in
Safari, where its own picture of the page slid in under the finger (see
[When nothing plays](#when-nothing-plays)).

The relations alone answer a traversal that retraces no remembered crossing:
several entries at once, or an entry another document wrote. A link to the page
one just came from is no traversal: it goes one level deeper, as any link does.
One to the page a back has just left is, one step forward (see
[navigation.md](./navigation.md#where-a-navigation-lands-the-scroll)), and what
that link asks for still holds, field by field, over the crossing it retraces.

## Pages between fixed bars: the transition area

By default the movement plays on the document itself — right when pages are the
whole viewport. With fixed bars it is not: the root picture spans the viewport and
the bars' regions are blank in it, so the moving picture drags a blank band across
the screen where they stand. Wrap the pages instead:

```jsx
<RouteTransitionArea className="app">
  <Route>…</Route>
</RouteTransitionArea>
```

The movement then plays on that region's own pictures, and the bars never move —
without being named one by one. For an app with fixed bars this is part of
declaring transitions at all, not an option. It is a `Box`, so the layout the
pages need is written on it directly; an app that already has an element holding
its pages marks that one with `data-navi-route-transition-area` instead.

The pictures are drawn in the top layer, above everything the document can clip,
so they are cut: at the area's own bounds, at the app's rectangle (the glass
beside an app narrowed with `--navi-app-max-width`), and at the bands the
furniture keeps free — the area runs under the fixed bars by design, and uncut, a
page taller than the screen would be watched sliding over them. The bands are
read, never declared, so furniture that shrinks or unmounts mid-movement is
followed, and furniture that grows is followed up to the band the state being
left kept free: the app's **safe area** ([safe_area.md](./safe_area.md)) for
everything pinned to the window's edges, and **`useTransitionCover(ref, edge)`**
for what covers the pages from inside the document but outside the area, which
the safe area does not count — a status strip sticking under the top bar, a header
above the area (`edge` is `"top"` by default). The pictures are then cut at that
element instead of sliding over it. An element inside the area is part of the
pages and moves with its page: it covers nothing, and is left out (navi warns in
development) — counted, it would cut its own pixels out of both pictures.

A page travels the **window** it is seen through, not its own height, and a page
that was **scrolled** is photographed, and travels, from where the reader was.

Each **fixed bar around the area is photographed on its own**, and whether it is
the frame or part of what changes is derived from the pair of states: a bar
**both states have** — the same element, carried from one side to the other; a
bar each page renders for itself is another bar on each side — holds where it
stands while the pages move behind it (a bar
whose content changes with the route cross-fades, unnamed); a bar **one state
has** travels with the page that has it, by the keyframes that page leaves or
arrives by, instead of appearing or vanishing in a frame — a full-screen wizard
whose banner is its own header. Every bar stands over the pages, as at rest, so
what it paints outside its box (a button standing up out of a tab bar, a shadow)
is seen for the length of the movement — except over a page **covered** by the
other one (`cover-*`): the sheet comes over that page's furniture too, so its bars
go under the pages, and what they paint outside their box is cut by their page for
those few hundred milliseconds. A name worn inside a bar — the indicator a `<Nav>`
in it names for a movement between two of its tabs — is nested in the bar's group
where the browser can (`view-transition-group: contain`), drawn over the bar and
travelling with it; without nested groups it is ranked under the pages and its bar,
and is not seen for the movement.

**Anything else live outside the area is covered.** An element of the
application's own standing over the pages from outside the area — a toast box, a
floating button, a mini-player — that is neither a `FixedBar` nor in the top layer
is painted under the pages' pictures, and hidden by them for the length of the
movement. `data-navi-furniture` on it makes it furniture: photographed on its own,
held when both states have it, travelling with its page otherwise, over the pages
as a bar is. A popup is better in the top layer, where it is furniture already: a
toast is `layer="top"` with `container="safe-area"` (see
[safe_area.md](./safe_area.md)). On Android, a `clip-path` in a page or in the
furniture can blank what is painted over it: in the picture of the page being
left for the whole movement, and for a frame as the movement ends (see
[view_transitions.md](./view_transitions.md#on-android-a-captured-element-can-be-blank-at-either-end)).

A bar the application names itself keeps its name and its own keyframes — navi
names only what is unnamed — but plays on the movement's clock, under the pages.
Its name must be worn before the movement starts: navi reads it before its
attributes go on the root, so a name written only under
`:root[data-navi-route-transition]` is not seen, and one of navi's takes its
place.

Everything photographed goes deaf to the pointer for the length of the movement
(see
[view_transitions.md](./view_transitions.md#an-element-captured-in-a-view-transition-cannot-be-pointed-at)),
which is what the pages want: a press on a picture would be an accident. The
**door** in a bar the two states share is the exception — it stands where its
picture is drawn, and the press that closes the page it is still opening is aimed
at what the reader sees. `pressableDuringRouteTransition` on its `<Link>` or
`<Button>` (`data-navi-route-transition-pressable` on anything else) keeps it
answering: the click is caught at the document and handed to it when it fell
inside its rectangle, and a navigation that is the exact way back of the movement
playing turns that movement round. So are the gestures navi declared on it or
around it — a swipe along the bar, a hold on one of its entries: they are handed
the press itself, from its pointerdown, and the moves of that touch are refused to
the browser, which takes a touch landing on the root for a pan of the page a few
pixels in. Nothing else hears that press: the control's own listeners, its pressed
look, an `onPointerDown` of the application's get no press it never had. A
permission, not a promise: whether the
control stands where it is drawn is a fact about the movement, and navi hands the
press over only when it does — in a bar both states share, or on the page being
left before the page arriving has rendered. Not in a bar travelling with a page
(the same bar does either, depending on the two pages), whose rectangle is where it
will be rather than where it is seen; not under a popup's picture; not out of reach
of an open modal. The press is lost then, rather than handed to whatever ends up
under the finger. A control inside the area never stands still (navi warns).

Any other navigation landing while a movement plays — two quick backs, a third
page — does not cut it short: the movement is hurried to where it was going, and
the next one starts from the page it lands on. While a movement turned round is
still walking back, there is no page to start from — neither the one it walks
back to nor the one it walks away from is where the address now is — so it is
hurried home, and the page asked for then appears without a movement of its own.

A way back asked before the movement has shown anything — in the same task as
the press, or while the browser still waits for the page arriving to render, the
page being left frozen on screen — finds nothing to turn round and nothing to
play: the reader never left the page it returns to. The movement is dropped, and
the way back lands with none of its own.

A **modal `Dialog` open on a page** is furniture of the same kind: it travels with
its page, or holds if both states have it. One the navigation itself opens or
closes — a layer whose `weak` param the link drops, or the back brings back —
moves that way only, with no entrance or exit of its own on top
([navigation.md](./navigation.md#a-link-inside-the-layer-leads-to-a-page)). The
dialog's wall cannot be photographed (see
[view_transitions.md](./view_transitions.md#the-top-layer-is-painted-through-the-roots-picture)),
and dropping it for the movement makes the window blink under the press, so navi
paints it into the pictures: a page leaving from under a wall leaves dimmed, one
arriving under a wall arrives dimmed, a wall both states have holds — and no frame
shows two walls. Demo:
`src/nav/demos/route_transition_dialog/route_transition_dialog.html`.

**The area is a real box, and it has to be**: what gets photographed and clipped
IS its rectangle. An element with `display: contents` is never captured, and the
movement then plays on nothing.

Four misconfigurations are silent enough to be worth a console warning, each said
once: an area that was not captured (the case above); several elements marked at
once — they share one `view-transition-name`, and the browser refuses every route
transition while they do; pages travelling on the document while something else
is captured on its own — the blank band; and a `view-transition-name` written
inside the area that only one of the two pages has: with nothing to morph into,
its element stands still and fades while the pages move, in every browser, and
without nested groups it is ranked under the pages, hidden wherever they paint (see
[view_transitions.md](./view_transitions.md#a-name-is-unique-per-document)). A
warning here is a bug to fix, not a mechanism to lean on.

## Custom movements

A type navi does not ship belongs to the application: the name is written on the
root for the length of the transition (`data-navi-route-transition-type="<type>"`,
next to `data-navi-route-transition="forward"|"back"`), and the app's CSS defines
the movement against the view transition pseudo-elements. Write it for both
groups, as navi does for its own: `root` when the document travels,
`navi-route-transition` when an area is marked — the root is then unnamed, and a
rule written for `(root)` alone never applies. The demo's `spin` type is one.

```css
:root[data-navi-route-transition-type="spin"][data-navi-route-transition="forward"] {
  &::view-transition-new(root),
  &::view-transition-new(navi-route-transition) {
    animation-name: spin-in;
  }
}
```

What is left to write is the `animation-name`s: navi gives ANY named type what
makes a movement look like one — each picture at the size it was taken at, two
solid pages rather than two panes of glass, the animation held where it ends. The
untyped cross-fade keeps the browser's defaults.

The one knob a custom movement may want back: a movement that animates ONE of its
two sides leaves the other on the browser's fade, and a fade needs its two
half-transparent pictures to add up rather than cover each other
(`mix-blend-mode: plus-lighter`, as the shipped `zoom` does). navi poses
`normal` from `:root[data-navi-route-transition][data-navi-route-transition-type]`,
in a sheet adopted after the document's own, so the rule taking it back must weigh
more than that selector
(`html:root[data-navi-route-transition][data-navi-route-transition-type="spin"]`
does); written on the type attribute alone, it is silently overruled.

A custom type can also say its two keyframes **as values** — what a fixed bar
belonging to one of the two states is given to travel with its page (a type that
publishes nothing leaves such a bar to the browser's fade) — and, when it plays
one page **over** the other, which one is covered: `old` when the page arriving
comes over the page being left, `new` when the page being left slides off the page
arriving. navi then draws the covered page under the other one, cut at its own
band, with its furniture under the pages, as the shipped `cover-*` types do:

```css
:root[data-navi-route-transition-type="spin"][data-navi-route-transition="forward"] {
  --navi-route-transition-leave: spin-out;
  --navi-route-transition-enter: spin-in;
}
:root[data-navi-route-transition-type="sheet"][data-navi-route-transition="forward"] {
  --navi-route-transition-covered: old; /* and "new" on the way back */
}
```

Those three values are read by navi from the root, so they are written there, and
navi registers them as not inherited: writing them costs nothing. Any other value
a custom movement's pictures read goes on `::view-transition`, never on the root
(see
[view_transitions.md](./view_transitions.md#what-makes-a-transition-restyle-the-whole-document)):

```css
:root[data-navi-route-transition-type="spin"] {
  &::view-transition {
    --spin-turns: 0.5;
  }
}
```

The values navi hands a movement's pictures live there too, which is the only
place they can be read from: `--navi-transition-window-width` and `-height`, the
window the pages move in, and `--navi-route-transition-travel-x` and `-y`, the
distance a page travels — the window less what the bars cut off it. A depth or a
distance a movement derives from them is derived on `::view-transition`, as above;
written on `:root`, the `var()` finds nothing and takes its fallback.

## A movement that opens from the element pressed

A page can grow out of the button that opened it, and close back into it on the
way back — what Material calls a container transform. `cover-bottom` says "from
the bottom edge" and `zoom` "from the centre"; this says "from here". The
rectangle is the press's, and navi hands it to a type of the application's own,
on `::view-transition`:

```
--navi-route-transition-door-top / -left / -width / -height / -radius
```

- **In the coordinates of the picture that moves**: the page arriving on the way
  in (`forward`), the page leaving on the way back. `inset()` and
  `transform-origin` take them as they are, and `100%` there is the picture's own
  size. Where each picture is drawn — a page scrolled, an area under a bar, a page
  arriving that moves under the movement — is navi's business, and the door
  follows it.
- **The door is the element pressed**: a `<Link>`, a `<Button>` with a `route`,
  an `href` or `--navi-nav-to`, pressed by pointer or by keyboard. When the shape
  seen is not that element, `data-navi-route-transition-door` marks it: inside it
  (a pill drawn by a `Box` within the `<a>`), or around it (a card a stretched
  link covers).
- **The radius is the one drawn.** A pill written `999px` is published as half
  its height: interpolated from what is written, a clip would stay round for half
  the movement. Corners that differ come as `a b c d / e f g h`, which
  `inset(… round …)` takes.
- **The way back closes into the door it opened from**, not into what is pressed
  to close the page. The rectangle is kept with the crossing in the history entry
  (see [above](#a-traversal-retraces-its-crossing)), so the back button, an arrow
  on the page, the browser's forward replaying the way in and a back after a
  reload all find it. It is kept as a place in its page: a page coming back where
  it was left has its door where it was pressed, and one coming back scrolled
  elsewhere has it where it now stands — off screen, possibly. A door in the
  furniture is kept on the screen.
- **Absent when no press started the movement**: an address typed, a `navTo()`
  from code that names no `element`, a back that retraces no remembered
  crossing. Every `var()` reading
  it needs a fallback. navi's own types read no door, and get none: only a type
  of the application's own pays for the measure and for the history write.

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
    --door-origin: calc(
        var(--navi-route-transition-door-left, 50%) +
          var(--navi-route-transition-door-width, 0px) / 2
      )
      calc(
        var(--navi-route-transition-door-top, 50%) +
          var(--navi-route-transition-door-height, 0px) / 2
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
      transform-origin: var(--door-origin);
      animation-name: door-open;
    }
  }
  &[data-navi-route-transition="back"] {
    --navi-route-transition-covered: new;
    &::view-transition-old(root),
    &::view-transition-old(navi-route-transition) {
      transform-origin: var(--door-origin);
      animation-name: door-close;
    }
    &::view-transition-new(root),
    &::view-transition-new(navi-route-transition) {
      animation-name: door-still;
    }
  }
}
@keyframes door-open {
  from {
    clip-path: var(--door-shape);
    scale: 0.85;
    opacity: 0;
  }
  33% {
    opacity: 1;
  }
  to {
    clip-path: inset(0 round 0);
    scale: 1;
    opacity: 1;
  }
}
/* door-open the other way round: from inset(0 round 0) to the door. */
@keyframes door-close { … }
/* The covered page stands still: left to the browser, it would fade. */
@keyframes door-still {
  to {
    translate: 0 0;
  }
}
```

What the rectangle leaves to the type:

- **The first frame shows the page arriving at the door's place**, not the
  button's label: fading it in over the first third hides that.
- **Both ends of the clip are written.** `inset()` interpolates with `inset()`,
  `none` with nothing, so a keyframe leaving `clip-path` to the resting style
  jumps.
- **`clip-path` is painted by the main thread**, `scale` and `opacity` by the
  compositor. The first frame of the movement is the one that builds the page
  arriving, and when it is long the scale plays while the clip waits. A small
  scale keeps that gap small.

## A movement a hand holds

A swipe on a bar towards the neighbouring destination wants that destination
beside the finger while the hand decides: the page left following it, the page
arriving coming in, live, loading and rendering as it comes. `RouteTravel` is
exactly that for pages that are a row (see below). Pages that cannot be one — a
row breaks `position: sticky` inside them, and destinations reached by links as
much as by the swipe are not a row — navigate with the movement held instead:

```js
import { navToHeld } from "@jsenv/navi";

const hand = navToHeld(url, {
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

- **The navigation is a real one, at once.** The address changes, the page
  arriving renders as in any route transition, and only its pictures wait, still
  at 0, for the hand. A `progress()` said before they exist is where they
  appear.
- **The hand says a distance, so any movement can be held.** 0.5 is half the way
  on screen, read through the movement's own curve: a shipped `slide-x` follows
  the finger as closely as a linear type of the application's. `commit()` plays
  the rest of that same curve, at the movement's pace, or arriving in `duration`
  ms, which is what a flick asks for.
- **`cancel()` undoes the navigation under the pictures.** They walk home the way
  a movement turned round does, and the page left is put back before they are
  dropped. The way back is told by the history entry, not the address: a param
  the page arriving wrote meanwhile does not hide it.
- **The history keeps what was asked.** A push is undone by a back, which leaves
  its entry ahead as any back does: Forward returns to it. `replace: true` is
  replaced back and leaves nothing — and destinations a bar swaps between are no
  stack, so a replace is usually what the swipe means anyway.
- **`null` is nothing moved and nothing navigated**: a browser without view
  transitions, someone asking for less motion, the url already current. The
  gesture navigates at the release then, as a tap would.
- **What lands meanwhile.** A navigation from elsewhere lets the held pictures
  go on to the page arriving, hurried, and plays after them. A second hold while
  a movement finishes waits for it, and starts held — the swipe that asks for it
  is read through the bar's picture (see the furniture above). A hold that is the
  exact way back of a movement still playing turns it round, without following
  the finger.

A bar both states share is held with the pages: its two pictures cross-fade with
the hand. The wall of a modal the navigation opens or closes is not held: it is
live DOM rather than a picture, and fades on its own clock wherever no picture
covers it. A view transition started while a hand holds one ends the held
movement, as a second view transition ends any first: the page arriving shows at
once, and a `cancel()` after that goes back as any back does.

## Two routes matching one url

A relation is resolved through **which page is current** — not through the url,
and not through the branch the router renders. So a url claimed by two of the
routes named in relations makes the movement depend on the order the relations
were declared in:

```js
const ALERTS_ROUTE = route("/me/alerts");
const ALERT_CREATE_ROUTE = route("/me/alerts/create");
const ALERT_DETAIL_ROUTE = route("/me/alerts/:alertId"); // "create" is an alertId

defineRouteTransition(ALERTS_ROUTE, ALERT_DETAIL_ROUTE, "slide-x");
defineRouteTransition(ALERTS_ROUTE, ALERT_CREATE_ROUTE, "cover-bottom");
```

On `/me/alerts/create` both detail and create are current; the page mentioned
first wins, and the composer slides in from the right instead of covering.
Nothing on screen says so — a wrong movement is still a movement, and reads as a
deliberate choice. The fix is on the route, not on the relation: make one of them
decline the url (see
[navigation.md](./navigation.md#which-values-a-param-accepts)).

```js
const ALERT_DETAIL_ROUTE = route("/me/alerts/:alertId", {
  params: { alertId: (alertId) => alertId !== "create" },
});
```

Worth doing whether or not a transition is involved: two routes matching one url
also run two route actions, and compete for the branch the router renders (see
[navigation.md](./navigation.md#rendering-routes)). Left in place, navi says it
once in the console, naming both routes.

## Route transitions and `RouteTravel` — one pair, one system

- **`RouteTravel`** is a ROW: a total order of pages the browser scrolls. Use it
  when the pages are genuinely a row the finger should push.
- **`defineRouteTransition`** declares individual relations, with no gesture and
  no order beyond each pair.

A given PAIR of routes takes one of the two: a page one can push sideways has
promised a translation, which a cross-fade would break. So a navigation from the
page a mounted row rests on to another of its pages is the row's, however it was
asked — a tab, a card pressed inside one of the pages, the back button — and
pushed as well as replaced: the default transition stands down, and the row
travels alone. A push still writes its entry, so `replace` decides the history
only (a row of tabs weighs one entry). Played as well, the page would move twice:
the whole area one way, the row inside the picture of the page arriving, often
the other way. Only the default stands down: a relation (the pair either way, or
the page arriving written from anywhere) and one navigation's `routeTransition`
still play, over the travel — that pair has then taken both systems.

**Landing a row without its travel.** `routeTransition: "none"` — on a `<Link>`,
a `<Button route>`, or `navTo(url, { routeTransition: "none" })` — asks the
navigation for no movement between pages: its transition cuts, and every
`RouteTravel` row it moves lands on its page at once. What a hand does on a row
asks for it, so a row around the page the hand changed does not travel a box for
it. A row inside a page of another row writes it too when the address it moves to
is also a page of the outer row (the games of one evening, inside a row of games):
the outer row's page changes in place.

```js
GAME_ROUTE.navTo({ id: sisterId }, { replace: true, routeTransition: "none" });
```

What moves inside the page keeps its own movement: a `SlideContainer` bound to
the address, a popup it opens. `"none"` is about the page change. It is about
that one navigation too: a back retracing it is a navigation of its own, and a
row travels for it.

The two DO live together in one app, on different pairs, including a
`<RouteTravel>` nested inside a `<RouteTransitionArea>` — a row of sections the
thumb pushes, inside pages one goes into. Write the relations on the routes the
row does not own: the tabs travel, and opening something from any of them plays
its own movement. A relation written on a bare route covers every one of its
params at once, so "from any section" is one line rather than one per tab. Demo:
`src/nav/demos/route_transition/route_transition_with_travel.html`.

A page written `{ route, params }` is that route at the params it names, whatever
the others hold, and a param named `undefined` is the address leaving it out:
`{ route: BOOKING_ROUTE, params: { step: undefined } }` is the booking page with
no `?step`, which is the step's default when it has one.

One trap that belongs to `RouteTravel` but bites here first: the travelling box
must stay MOUNTED across the changes it animates. A `<RouteTravel>` rendered
inside the `element` of each of the routes it travels between is destroyed
mid-travel by the router. Give the row a single branch — its tabs as params of one
route is the usual shape.

## A transition says nothing about data

A relation is about the map of the app and nothing else: it does not change what
the page arriving loads, reloads or keeps. An action that `COMPLETED` still holds
its response, on the way back as on the way in — a page wanting fresh data says
`.rerun()`, with or without a movement — and a `<List.Items>` reading through
`GET_RANGE` still revalidates the window it draws when mounted again (see
[list_refresh.md](./list_refresh.md#who-decides-the-re-read--and-who-does-not)).
What a transition holds is the document's **rendering**, while the page being
left is photographed, and it gives it back in the same callback (a movement
turned round holds it until its pictures are back home): nothing waits on
it, nothing is skipped because of it. The one thing that makes a revisit differ
under a movement is a back taken before the page being opened has rendered — see
[below](#waiting-for-a-navigation-the-address-is-not-the-page).

## The page being left stays until its movement is over

The picture of the page being left is taken before the change; the page arriving
is built inside the transition's update callback, and everything done there delays
the first frame of the movement. Taking a page down — every hook of every
component cleaned up — is a large part of it, and the page's picture already
exists, so it only has to stay out of the second one: a container that changes
page during the callback keeps the page it was showing, hidden (`display: none`),
and takes it down once the movement is over — or, when another movement takes
over from that one, once the last of them is over.

What that means for a page and for the application around it:

- **It is still mounted for the length of the movement.** Its effects keep
  running, and a component reading the URL, a route or a signal directly
  re-renders in it too, and what it renders stays hidden, a top node it swaps
  for another included. What it reads through `useAsyncData` does not:
  navi leaves a page alone as soon as its container would no longer show it.
  Re-rendered by something else, it reads there what it read last, and a
  reader that was waiting goes on waiting, though its route actions ask
  nothing once their route stops matching: a page drawing the code it loaded
  (see [dynamic_import.md](./dynamic_import.md)) still has it.
  Its `navState` keeps the entry it was shown on: a section or a popup open
  there stays open until the page is taken down, rather than being closed by
  the entry that replaced it.
- **It is taken down after the page arriving is up.** A cleanup that puts back
  what it found — a document title, a class on `<body>`, a value in a shared store
  — puts a stale value back over the new page's. Such a registration is written as
  "the last to arrive wins": navi's `<Head>` keeps its titles and its
  `theme-color` metas as a stack, and a slot shows the last `SlotFill` to
  arrive.
- **A page come back to is mounted anew.** The address can come back to a page
  while it is still kept: a movement turned round, or a later movement landing
  on a page an earlier one keeps. The page is built again rather than shown
  again, and its kept copy is taken down first, so the two are never mounted
  together. What it held only in its own state starts over; a box or a list
  with an `id` reopens where it was (see
  [scroll.md](./scroll.md#a-box-that-comes-back-an-id-too)). Drawing it at
  once is the page's own business, from the answers its actions still hold
  (see [actions.md](./actions.md#nothing-to-ask-and-coming-back)).
- **What it fills outside its own nodes leaves at once.** A `SlotFill` in a page
  kept while leaving steps out of its slot, so a bar each page fills shows the
  page arriving — or nothing, when that page fills none. Its `<Head>` steps out
  of the stack (title, `theme-color`, the elements it added) and a `FixedBar` in
  it gives back its room, the same way. A page of a `RouteTravel` row not on
  screen does as well, and comes back as the last to arrive when it is shown
  again.
- **Its popups leave with it.** A popup it holds open is no longer rendered: it is
  photographed on the old side only, leaves with its page, and is closed when the
  page is taken down (see
  [view_transitions.md](./view_transitions.md#a-hidden-element-is-not-photographed-even-in-the-top-layer)).
- **The focus it holds goes where its removal would have sent it** — to no element
  — when it is hidden: a hidden element keeps the focus otherwise, and would
  receive the keys pressed during the movement. From there the page arriving
  takes it once it has rendered, inside the movement, as without one (see
  [autofocus.md](./autofocus.md#a-page-arriving-and-a-return)).
- **Its lists are mounted beside the page arriving's.** A list remembering where
  it was (`<List id>`) under the same `id` as a list of the page arriving is the
  same list to navi, and the two overwrite each other's position (see
  [scroll.md](./scroll.md#a-list-that-comes-back-one-id-one-list)).
  They let go of the document once hidden: a list scrolling the page stops
  placing it on the item it opened on, and stops answering its scrolls and
  resizes, so the page arriving lands where it was left, or at its top.
- **Never while a modal dialog is open.** An open modal keeps everything but
  itself out of reach — the page arriving could not even take the focus — and one
  in a page kept while leaving would stay open for the whole movement. The page is
  then taken down at once, as without a movement.
- **Not past a `<Loading>` around both pages.** When the page arriving suspends
  to a boundary that holds the page being left too, the boundary parks both and
  runs every cleanup in them: the page being left is then taken down when the
  boundary resumes, instead of having all its effects run again while hidden.
- **Only where the page would have been taken down anyway.** A page rendered by
  the same element on both sides — two routes, one component — is the same
  instance carried over.

## A signal bound into the DOM changes the picture

The picture of the page being left is taken a frame after the navigation, and
navi holds every render until it is taken — those asked for just before the
navigation in the same task too (a switch writing its signal, then navigating):
the page being left is photographed as it stood.

A signal given straight to the DOM is not rendered. As a child
(`{countSignal}`) or as an element's prop (`title={titleSignal}`),
@preact/signals writes its value into the node itself, and nothing holds that
write. Where a movement photographs it — the pages, the bars around them — a
value changing with the navigation changes in the picture of the page being
left, and both sides of the movement show the new one. Read it in the render
(`{countSignal.value}`), which navi holds. A popup lifted out of its anchor is
photographed the same way, the page around it included (see
[popup_lift.md](./popup_lift.md)).

preact/compat's `flushSync` lets go of that hold for the length of its
callback: called after a navigation, before the picture is taken, it draws
everything owed, the page arriving included, and the movement shows it on both
sides. Flush before navigating, not after; dev warns when it happens.

## Waiting for a navigation: the address is not the page

A navigation changes the URL first and the screen after — always. Under a
transition the gap is wider on purpose: the rendering hold spans the frame the
picture is taken in, so for that frame the address says one page and the screen
still shows the other. That is what makes the picture honest, and it is long
enough to be walked through by mistake. A test that waits on the URL has not
waited for anything to happen:

```js
// ✗ resolves while the page being left is still the page on screen
await page.getByTestId("game_card").click();
await page.waitForURL(/\/games\//);
await page.goBack();
```

That back does not come back from anywhere. Nothing was unmounted, so nothing
remounts — the list the user "returns to" is the element that never left, with no
first load, no revisit, and no re-read (see
[list_refresh.md](./list_refresh.md#who-decides-the-re-read--and-who-does-not)).
Wait for the page instead — anything only it can show:

```js
await page.getByTestId("game_card").click();
await expect(page.getByTestId("game_edit_link")).toBeVisible();
await page.goBack();
```

The window is **one frame**: no thumb moves in one frame, but an automated click
continues in the same millisecond. A testing trap, not a user-facing behaviour.

## What a transition costs

A transition adds one frame to a navigation: the browser photographs the page
being left at its next rendering opportunity, and the page arriving is built only
then, inside the update callback. Anything beyond that is avoidable:

- **Restyling the whole page being left in the frame it is photographed** — a
  `::highlight()` rule every element matches, or a custom property changed on the
  root as the movement starts (see
  [view_transitions.md](./view_transitions.md#what-makes-a-transition-restyle-the-whole-document)).
  navi's movements declare nothing inheritable on the root; a custom type writes
  its values on `::view-transition`.
- **The page being left reacting to what the navigation changed.** Every
  component in it that re-renders on the change does so inside the update
  callback, next to the page arriving being built. A `<Link route>` or
  `<Button route>` reads one flag — whether it is current — and stays still unless
  that flips; a row read with `RESOURCE.useById` follows that row only; and
  `useAsyncData` gives no render to a page its container no longer shows. A
  component reading an action's signals itself (`action.dataSignal.value`) gets
  none of that, and re-renders in the hidden page.
- **Restyling the page arriving more than once.** Built inside the update
  callback, it is styled as it lands; anything written afterwards that its
  elements inherit, or that re-selects them, restyles all of them again — the room
  a fixed bar takes (`--navi-fixed-bar-space-*`, feeding the inherited
  `--navi-safe-area-inset-*`) changing on the root as a bar arrives or leaves with
  the page, an app's `:has()` rule on the list container over its rows (an
  attribute the app sets on the container says the same thing for nothing).
- **Building rows the first picture does not show.** A list coming back where it
  was draws, in the update callback, only the rows that were on screen then (the
  `visibleCount` of the position it is handed back, see
  [scroll.md](./scroll.md#where-the-list-opens-and-where-it-is)), and the rest of
  its window once the movement has started — which plays on the compositor, and
  does not wait for them.
- **Re-rendering what did not change, on the press itself.** A component that only
  wants a yes or a no reads a computed flag, not the signal it is derived from.
- **Nothing is gained by starting at the press.** The picture can only be taken on
  the frame after the click; work moved to the pointer-down is paid again, for
  nothing, by every press that turns into a scroll.

## The rest, briefly

- Pace: `--navi-route-transition-duration` (CSS, default 300ms) for everyone; a
  per-relation `{ type, duration }` for one relation, worn by that movement's
  pictures only.
- The URL leads: transitions play on navigations somebody else started (a
  `<Link>`, the back button, `history.back()`). Nothing here navigates, but
  `navToHeld`, which is `navTo` with the movement in a hand.
- A browser without view transitions navigates with a cut (see below). The app
  must remain fully usable that way — which it is, if the transitions state
  relations rather than carry information.

## When nothing plays

navi plays no movement — a navigation cuts, a RouteTravel row or a
SlideContainer lands where it goes at once — for:

- **someone whose system asks for less motion** (`prefers-reduced-motion:
reduce`), as every other movement of navi;
- **a back the browser has shown moving already**: a swipe in Safari, where its
  own picture of the page arriving slid in (`hasUAVisualTransition`) — played
  again, the page left would come back to slide off a second time. A popup the
  back closes closes without its exit, as it does when the page changes;
- **a load or a reload**: there is no page being left to photograph;
- **a browser without view transitions**.

The navigation is still decided: the entry a push creates remembers what would
have played, and a back retraces it wherever a movement may play. Nothing is held,
measured or photographed for a navigation that cuts.

One navigation can also ask for nothing between pages, `routeTransition: "none"`:
its transition cuts and every `RouteTravel` row it moves lands at once, while a
`SlideContainer` or a popup keeps its movement (see
[above](#route-transitions-and-routetravel--one-pair-one-system)).
