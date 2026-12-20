# View transitions: what navi animates, and what stays the app's

navi components animate their own changes — `itemTransition` on `List`, a route
transition, the bar of a `Nav` — and never decide for the whole
document on their own. A control asked with `viewTransition` starts one around
a change made on it, and names nothing
([below](#a-change-made-on-a-control-viewtransition)). An app that starts a
transition of its own runs into a handful of browser facts no component can
absorb for it; they are collected here so that they are met once.

Two of them are absorbed by the function navi starts its own with, and an app
starts its own with it too. `ensureDocumentStartViewTransition()` installs
`document.startViewTransition` where the browser has none and returns the
function to call: it runs the update whatever happens, and swallows the
rejection a skipped transition leaves behind (see
[below](#ready-rejects-when-the-transition-is-skipped-finished-when-the-update-fails)).
Ending it still takes both ways of `finished`:

```js
const startViewTransition = ensureDocumentStartViewTransition();
startViewTransition(() => setItems(next)).finished.then(done, done);
```

- [A name is unique per document](#a-name-is-unique-per-document)
- [Nested groups, and the fallback fade](#nested-groups-and-the-fallback-fade)
- [Rendering is suspended for the whole callback](#rendering-is-suspended-for-the-whole-callback)
- [`ready` rejects when the transition is skipped, `finished` when the update fails](#ready-rejects-when-the-transition-is-skipped-finished-when-the-update-fails)
- [An element captured in a view transition cannot be pointed at](#an-element-captured-in-a-view-transition-cannot-be-pointed-at)
- [The top layer is painted through the root's picture](#the-top-layer-is-painted-through-the-roots-picture)
- [Two frames show the live document](#two-frames-show-the-live-document)
- [On Android, a captured element can be blank at either end](#on-android-a-captured-element-can-be-blank-at-either-end)
- [What makes a transition restyle the whole document](#what-makes-a-transition-restyle-the-whole-document)
- [A hidden element is not photographed, even in the top layer](#a-hidden-element-is-not-photographed-even-in-the-top-layer)
- [A change made on a control: `viewTransition`](#a-change-made-on-a-control-viewtransition)
- [A moving image is drawn over the whole page: `animateViewTransitionClip`](#a-moving-image-is-drawn-over-the-whole-page-animateviewtransitionclip)

## A name is unique per document

A `view-transition-name` must be unique per document: a duplicate aborts the
transition, silently. Scope any name the app adds — per item id, per screen.

A named element is photographed on its own and animated by the browser from where
it was to where it is, during any transition, whoever started it. Hence the trap:
**an element named inside a page that moves does not move with it.** The name
lifts it out of its page's picture into a picture of its own, which stands where
it was captured, fading, while the pages slide away under it — right for a morph
between the two pages, wrong for anything that belongs to its page. navi's own
components drop their names for such movements: `Nav` names its current-tab bar
only for a movement between two tabs of its own row (`currentIndicatorSlides`),
and `List` unnames its items for the length of any route transition. A name the
app puts inside the pages is given only for the gesture it serves, or dropped
while they move: `view-transition-name: none` under
`:root[data-navi-route-transition]`. A `RouteTravel` row is a scroll the browser
plays, and photographs nothing: a name under it is left alone. Without nested
groups it also escapes the pages' clip. navi warns about a name inside a
transition area that only one of the two pages has: with nothing to morph into,
it can only be this trap.

## Nested groups, and the fallback fade

List and grid transitions rely on nested groups (`view-transition-group:
contain`, Chrome/Edge 140+). On a browser without them nothing is named, so an
unconditional `startViewTransition` falls back to a full-page cross-fade. Whether
that fade is a decent default or a glitch is the application's call, never a
component's, and turning it off is one rule (see `itemTransition` on `List`):

```css
@supports not (view-transition-group: contain) {
  :root {
    view-transition-name: none;
  }
}
```

## Rendering is suspended for the whole callback

The document's rendering is suspended for the whole update callback, from the
capture of the old state to the capture of the new one. Nothing paints, and
`requestAnimationFrame` does not tick in there: awaiting a frame inside the
callback awaits something that cannot happen, until the browser gives up on the
transition entirely (a `TimeoutError`, which navi's function says in
development). Await a microtask, a task or a render — never a frame.

**In a sub-document the suspension takes the scrollbar with it**: an iframe's
scrollbar is painted by the framed document, so it goes and comes back for the
length of the callback, shifting the layout by its width — a top-level page is
spared, its root scrollbar being the compositor's. Keep the callback short, and
suspect the frame before the code when a scrollbar blinks.

## `ready` rejects when the transition is skipped, `finished` when the update fails

There is only ever one transition per document, so another one starting SKIPS
this one — as does the document going hidden or its snapshot containing block
changing size mid-movement (a phone's address bar folding, its keyboard opening).
A skip rejects `viewTransition.ready`, with a stackless DOMException —
`AbortError` for another transition starting or `skipTransition()`,
`InvalidStateError` for the document hidden or the viewport resized — whose
message each engine words its own way. `viewTransition.finished` still FULFILLS on
a skip: the end state is reached, only the animation is not. `finished` (and
`updateCallbackDone`) reject for one reason only, the update callback throwing.
And `finished` settles only once the promise the update callback returns has
settled: a callback that never settles leaves `finished` waiting, even after
`ready` rejected with its timeout.
So a skip is told by that outcome, never by its text: `ready` rejecting while
`updateCallbackDone` fulfills — which is how navi's function tells it.

So ending a transition means handling both ways of `finished` — `.finally()` does
not handle a rejection, an unhandled one is what it leaves behind, and
`.then(done, done)` is the shape that ends it whichever way it went — while a
`ready` waiter must expect the skip: `ready.then(onPictures, () => {})`.

## An element captured in a view transition cannot be pointed at

A captured element is not painted where it stands, and nothing hit-tests to it: a
press over it falls through to the nearest ancestor still being painted, whatever
the pseudo-elements are told about `pointer-events`. Under the root's default
name, that is the whole page for the length of the movement. It is why a door in a
bar a route transition photographs needs
`pressableDuringRouteTransition` to stay pressable (see
[route_transitions.md](./route_transitions.md#pages-between-fixed-bars-the-transition-area)).

## The top layer is painted through the root's picture

A modal `<dialog>`, its `::backdrop`, a popover: the browser paints the top layer
during a transition only as part of the root's picture. With
`:root { view-transition-name: none }`, the wall and the dialog go unpainted for
the length of the movement, and a named element inside the dialog is photographed
empty. A transition that opens or closes a top-layer surface keeps the root's
default name and pays the frozen page — under a modal wall that costs nothing.
navi's own lift ([popup_lift.md](./popup_lift.md)) does exactly that.

When the root cannot be kept — a route transition splits the bars from the pages,
which only works with the root opted out — the top layer has to be **stood in
for**. A dialog's box is an element, so it can be named and photographed on its
own; its wall cannot, `::backdrop` wears no name. What works is painting what the
wall paints into the pictures themselves, plus a live element in the document for
what no picture covers — not a picture, so animated on the movement's own clock,
and switched on by the same DOM write that switches the real wall off (see
[Two frames show the live document](#two-frames-show-the-live-document)).

## Two frames show the live document

A view transition is not pictures from the call to `finished`. **The frame the
first picture is taken on is rendered and shown**, with the top layer painted as
usual, and `:active-view-transition` already matches on it (it matches from the
`startViewTransition` call). **The frame after the pictures are dropped is shown
too**, before the `finished` callbacks run — they are a frame late. Whatever is
switched on for the movement is therefore on screen one frame before the pictures
and one frame after; anything it stands in for must be switched off for exactly
the same span, or that frame shows both (a wall twice as dark: a flash).

Two consequences for the switch itself:

- **Switch both on the same DOM write**, at the same moment: an attribute set
  before the call and removed in `finished`. The late frame then shows the
  stand-in alone, which is what the real thing looked like — one frame nobody can
  see.
- **`:active-view-transition` is the only same-frame signal at the end**: it stops
  matching in the rendering step that drops the pictures, before that frame is
  painted. It is what to use when the last frame must differ from the movement. It
  is NOT what to gate a stand-in's `display` on: hidden before the call, a
  stand-in measures as a zero rect and lands in the wrong place; and on the
  capture frame it is displayed while the real thing is still there.

## On Android, a captured element can be blank at either end

While it is captured, an element is drawn in a layer of its own. When the
pictures are dropped, Chrome groups it again with what it is drawn with at rest.
If that takes a layer it did not have, Chrome for Android shows the layer before
drawing it: the movement is over, the page is in place, and the element is
missing for one frame. Seen on a phone only, and only on pages heavy enough.

**The start loses layers the same way, for the whole movement.** The layers a
movement needs are made in the frame the old state is photographed, and Chrome
for Android can take the picture before drawing them. Their area is then missing
from the picture of what is being left, with whatever lies under them showing
through, until the picture is dropped. The live page behind the picture is whole.
It comes and goes with the phone's state: a page that showed it on nine returns in
a row came out clean on the next four.

**A `clip-path` inside a captured element is enough to cause both.** Chrome draws a
clipped descendant of a captured element in a layer of its own for the length of
the movement, its whole subtree with it, and what paints after it and over it
moves to new layers too. A clipped shadow or overlay the size of the element then
stands between its background and its content, and all three are put back
together at the end. The clipped element's size does not limit the harm. What
paints over it decides: a 32px triangle in a card's corner, under the card's
content, put a 611 × 269px layer over itself as the movement started, and that
rectangle was missing from the picture. Desktop Chrome makes none of these
layers, so only a phone shows any of it.

Every element of a page in a route transition is a descendant of a captured
element, since navi names the area the pages live in. So is an element the app
marks with `data-navi-furniture`, or names itself. In there, draw a shape without
a `clip-path`. None of these takes a layer when the movement starts:

- a triangle: a hard-stop gradient,
  `linear-gradient(to bottom left, <color> 50%, transparent 50%)`. The corner
  keywords put the line on the box's diagonal;
- a bevel: `corner-shape: bevel`, under `@supports`;
- a rounded cut: `overflow: clip` with a `border-radius`;
- any other shape, a fill cut at a value included: a `mask-image`.

A `clip-path` that cuts its element down to nothing, the usual way to hide a
label from the eye and not from a screen reader (`inset(50%)`), takes no layer
either.

A clip that has to stay can keep its layer at rest, so that no frame of the
movement makes or drops it:

```css
.my_strip::before {
  clip-path: inset(0 0 -100vh 0);
  will-change: opacity;
}
```

The rule goes on the clipped descendant: on the captured element it changes
nothing. What paints over it then gets a layer at rest too, so on a row of cards
that is two layers a card. On an element that holds others, `opacity` rather than
`transform`: `transform` would also become what the `position: fixed` elements
inside are placed against. `FixedBar` keeps its shadow's layer this way, with
`transform`, since the shadow holds nothing.

**A popup needs no `clip-path` for it.** The browser gives everything in the top
layer a `::backdrop`, and while that one paints nothing, the popup's box shares its
layer at rest: the box goes missing at the end, with what it holds or leaving its
text alone on the page. That is every popover, whose own `::backdrop` is
transparent even when the app draws a wall beside it, and a modal `<dialog>` whose
wall is invisible. A modal whose wall is painted is spared.

**A page goes the same way while a popup is open over it.** What it paints beside
its own composited elements is missing for a frame or two: the cards at its top go
while the rows under them, which have layers of their own, stay. The same page
with no popup open is spared, and so is one a row of cards longer.

navi keeps its popups, and the area its pages live in, in their layer until a
little after a route transition. An app doing the same for a movement of its own
must not let go in `finished`, nor a frame later: the screen has to have shown a
frame without the pictures, which nothing tells the page. On the phone measured,
16ms after `finished` was too early and 32ms was enough. navi waits 300ms.

## What makes a transition restyle the whole document

Starting a transition restyles what changed and nothing more: in a bare page, the
capture of the old state restyles a handful of elements, however long the page
is. Two things make it restyle every element of the page, in the frame the old
state is photographed — added to every transition before anything moves:

- **A `::highlight()` rule every element matches.** Written for the whole
  document, `::highlight(x) { … }` makes Chrome restyle every element when a view
  transition starts. Scope it to the elements that hold the ranges —
  `.results::highlight(x), .results ::highlight(x)` (both: a browser without
  highlight inheritance only paints what the rule matches). navi's own search
  highlight is scoped to list rows.
- **A custom property changed on `:root`.** Every element inherits it, so changing
  one restyles the document — and a movement changes its values as it starts.
  What the pictures read belongs on `::view-transition` instead: the
  pseudo-element tree inherits from it, and no element of the document does.

  ```css
  :root[data-my-movement] {
    &::view-transition {
      --my-distance: 120px;
    }
  }
  ```

  A value computed in JS cannot get there through an inline style, which cannot
  target a pseudo-element: it goes in a rule of a sheet of its own,
  `:root::view-transition {}`, set with `rule.style.setProperty()`.

  A value JS has to read back is the exception: what JS reads off
  `::view-transition` is not reliable outside a live transition —
  `getComputedStyle(root, "::view-transition")` answers while none runs, but in
  Chrome and WebKit alike it went on answering empty for rules added after its
  first read. Such a value stays on `:root`, registered with `@property` and
  `inherits: false` so that the document does not inherit it, and is handed to the
  pictures explicitly: `--x: inherit` on `::view-transition` and on the
  pseudo-elements below it.

Whatever does depend on the root is paid once, by the frame of the capture —
unless a style read follows a write on the root, which forces the restyle on the
spot, in the click. Read what the transition needs (names, rectangles) before
writing anything on the root.

## A hidden element is not photographed, even in the top layer

A popover or a modal `<dialog>` whose ancestor is `display: none` still matches
`:popover-open` or `:modal`, but it is not rendered: `checkVisibility()` is false,
its rectangle is empty, and a transition taking its pictures then has it on the
old side only — it leaves, as if it were gone. `isConnected` says nothing about
it; `checkVisibility()` is what tells which of the two states an element is part
of. navi relies on it to keep the page left by a route transition mounted but out
of the second picture (see
[route_transitions.md](./route_transitions.md#the-page-being-left-stays-until-its-movement-is-over)).

## A change made on a control: `viewTransition`

A control writes what a press changes itself — its bound `signal` among it — so
by the time anything of the application's hears of it, `uiAction` or a reader
of the signal, the new value has already been asked to render. Preact draws it
in a microtask, and the browser takes the picture of the state being left at the
next frame: a transition started from there has the new state in both pictures,
and nothing moves. So the control starts it, when asked to:

```jsx
<RadioGroup signal={slotSignal} viewTransition="slot">
  …
</RadioGroup>
```

```css
:root[data-navi-control-transition="slot"] .chosen_slot {
  view-transition-name: chosen-slot;
}
```

The document's rendering is held from the press until the picture of the state
being left is taken — the hold a route transition takes (see
[route_transitions.md](./route_transitions.md#a-signal-bound-into-the-dom-changes-the-picture))
— and the transition's update draws everything the press asked for: what reads
the signal, what `uiAction` wrote, what the control draws of its own state (the
items of a selectable `List`). Only the drawing waits: the signal holds the new
value from the press on, as the control does. `RadioGroup`, `CheckboxGroup`, a
selectable `List`, `Select`, and a checkbox or a radio standing alone take it.

- **navi names nothing.** The root wears `data-navi-control-transition` from the
  press until the movement is over, valued with the string given (empty for
  `true`), and the application names what moves under it: a name given for
  this movement alone stays unique, and is never inside a page a route
  transition moves ([above](#a-name-is-unique-per-document)).
- **What the browser changes itself is on both sides**, changed before any
  script hears the press: the checked state of a radio or a checkbox
  (`:checked`, and `[data-checked]`, which navi writes from it), the option a
  `<select>` shows. So is a signal bound straight into the DOM, which nothing
  holds. A mark meant to travel from one option to the next is drawn from the
  value, in the render, not from `:checked`.
- **Given a function**, the control calls it with the transition as it starts,
  still in the press, the state being left still on screen: the moment to
  measure what leaves, to follow `ready` and `finished` (both ways, see
  [above](#ready-rejects-when-the-transition-is-skipped-finished-when-the-update-fails)),
  or to call `skipTransition()` on a change that should not move — a first
  value, with nothing to move from.
- **Only a change somebody made.** A value handed down, a reset, a rollback
  after a refused action, the signal written from elsewhere are drawn at once.
  A press that changes nothing (a checked radio pressed again) starts nothing.
- **Under reduced motion**, or in a browser without view transitions, nothing
  is held and the function is not called: the change is drawn at once.
- **The root keeps its picture** unless the application takes it out: the page
  then stands frozen under a picture for the length of the movement, and a
  press lands nowhere
  ([above](#an-element-captured-in-a-view-transition-cannot-be-pointed-at)).
  Taken out (`view-transition-name: none` on the root wearing the attribute),
  the page keeps answering, but the top layer goes unpainted
  ([above](#the-top-layer-is-painted-through-the-roots-picture)): a control in
  a popup keeps the root.
- **A second change while the first moves** starts a transition of its own,
  which skips the one playing: its pictures jump to their end, and the new
  movement leaves from there.
- **Not a `Picker`**: a choice made in its popup is relayed to it, not made on
  it, and the popup closing around it may play a movement of its own
  ([popup_lift.md](./popup_lift.md)) — there is one transition per document.

## A moving image is drawn over the whole page: `animateViewTransitionClip`

A named element's image is drawn in the transition's own layer, above the page:
it crosses a sticky head it passed under and leaves the edge of the scroller it
was in. No `z-index` or `overflow` of the page reaches it, because the page is
only a picture under it. To keep it inside what one sees of a room, clip its
image all the way along, from the box it leaves to the box it arrives on:

```js
import { animateViewTransitionClip } from "@jsenv/navi";

const transition = document.startViewTransition(update);
transition.ready.then(() => {
  animateViewTransitionClip({
    name: "booking-chosen",
    roomFrom, // what one sees of the room at each end, client rects
    roomTo,
    boxFrom, // the moving box at each end
    boxTo,
  });
});
```

The clip animates `clip-path` on `::view-transition-image-pair(name)` with the
group's own duration and easing, so it moves with the browser's morph.
`cornersFrom` and `cornersTo`, two `border-radius`, round it from one box's
corners to the other's. Call it once `ready` has resolved: before, there is no
group to read. It returns the `Animation`, or `null` when the group has none
(the transition was skipped, or nothing wears that name). A popup lifting from
its anchor clips its picture this way.

A `List` with `itemTransition` needs none of it: started with the function
`ensureDocumentStartViewTransition()` returns, a transition keeps the list's
pictures inside what the page shows of the list — the boxes clipping it, the
fixed bars. Nesting alone does not: a nested group is cut at the box it is
nested in, whatever hides part of that box.

## See also

- [route_transitions.md](./route_transitions.md) — pages moving against each
  other on navigation
- [drag_interactions.md](./drag_interactions.md#naming-what-travels) — naming what
  moves when something is dropped on a place
