# View transitions: what navi animates, and what stays the app's

navi components animate their own changes (`itemTransition` on `List`, a route
transition, the bar of a `Nav`) and never decide for the whole document. A control
asked with `viewTransition` starts one around a change made on it
([below](#a-change-made-on-a-control-viewtransition)). An app starting a transition
of its own meets a handful of browser facts, collected here.

Start yours with the function navi uses:

```js
const startViewTransition = ensureDocumentStartViewTransition();
startViewTransition(() => setItems(next)).finished.then(done, done);
```

It runs the update even where the browser has no view transitions, and swallows the
rejection a skipped transition leaves behind.

- [A name is unique per document](#a-name-is-unique-per-document)
- [Nested groups, and the fallback fade](#nested-groups-and-the-fallback-fade)
- [Rendering is suspended for the whole callback](#rendering-is-suspended-for-the-whole-callback)
- [`ready` rejects when the transition is skipped, `finished` when the update fails](#ready-rejects-when-the-transition-is-skipped-finished-when-the-update-fails)
- [An element captured in a view transition cannot be pointed at](#an-element-captured-in-a-view-transition-cannot-be-pointed-at)
- [The top layer is painted through the root's picture](#the-top-layer-is-painted-through-the-roots-picture)
- [Two frames show the live document](#two-frames-show-the-live-document)
- [On Android, a captured element can be blank at either end](#on-android-a-captured-element-can-be-blank-at-either-end)
- [On Android, a fixed element is missing from a page scrolled far](#on-android-a-fixed-element-is-missing-from-a-page-scrolled-far)
- [What makes a transition restyle the whole document](#what-makes-a-transition-restyle-the-whole-document)
- [A hidden element is not photographed, even in the top layer](#a-hidden-element-is-not-photographed-even-in-the-top-layer)
- [A change made on a control: `viewTransition`](#a-change-made-on-a-control-viewtransition)
- [A moving image is drawn over the whole page: `animateViewTransitionClip`](#a-moving-image-is-drawn-over-the-whole-page-animateviewtransitionclip)

## A name is unique per document

A duplicate `view-transition-name` aborts the transition, silently. Scope any name
the app adds, per item id or per screen.

A named element is photographed on its own, during any transition, whoever started
it. Hence the trap: **an element named inside a page that moves does not move with
it.** It stands where it was captured, fading, while the pages slide away. That is
right for a morph between the two pages, wrong for anything that belongs to its
page. Give a name only for the gesture it serves, or drop it while pages move:

```css
:root[data-navi-route-transition] .my_named_element {
  view-transition-name: none;
}
```

navi's own components do so, and navi warns about a name inside a transition area
that only one of the two pages has. A `RouteTravel` row is a scroll: it photographs
nothing.

## Nested groups, and the fallback fade

List and grid transitions rely on nested groups (`view-transition-group: contain`,
Chrome/Edge 140+). Elsewhere nothing is named, so an unconditional
`startViewTransition` is a full-page cross-fade. Turning it off is the application's
call:

```css
@supports not (view-transition-group: contain) {
  :root {
    view-transition-name: none;
  }
}
```

## Rendering is suspended for the whole callback

Nothing paints during the update callback, and `requestAnimationFrame` does not tick.
Awaiting a frame in there hangs until the browser gives up on the transition. Await a
microtask, a task or a render.

In an iframe the scrollbar goes and comes back with the callback, shifting the layout:
keep the callback short.

## `ready` rejects when the transition is skipped, `finished` when the update fails

There is one transition per document: starting another SKIPS this one, as does the
document going hidden or the viewport resizing (a phone's address bar folding, its
keyboard opening).

- On a skip, `ready` rejects and `finished` still **fulfills**: the end state is
  reached. So a `ready` waiter expects it: `ready.then(onPictures, () => {})`.
- `finished` rejects only when the update callback throws. End a transition with
  `.then(done, done)`: `.finally()` leaves the rejection unhandled.
- Tell a skip by `ready` rejecting while `updateCallbackDone` fulfills, never by the
  message, which each engine words its own way.

## An element captured in a view transition cannot be pointed at

A captured element is not painted where it stands, and nothing hit-tests to it,
whatever the pseudo-elements are told about `pointer-events`. With the root's default
name, that is the whole page for the length of the movement. A control that must
answer during a route transition takes `pressableDuringRouteTransition` (see
[route_transitions.md](./route_transitions.md#pages-between-fixed-bars-the-transition-area)).

## The top layer is painted through the root's picture

During a transition the browser paints the top layer (a modal `<dialog>`, its
`::backdrop`, a popover) only as part of the root's picture. With
`:root { view-transition-name: none }`, the wall and the dialog go unpainted, and a
named element inside the dialog is photographed empty.

So a transition that opens or closes a top-layer surface keeps the root's default
name. navi's own lift ([popup_lift.md](./popup_lift.md)) does. When the root cannot be
kept, the dialog's box can be named and photographed on its own, but not its wall: a
`::backdrop` wears no name, and something of yours has to paint what it paints.

## Two frames show the live document

The frame the first picture is taken on is shown, and so is the frame after the
pictures are dropped, before the `finished` callbacks run. Anything switched on for
the movement is on screen one frame before the pictures and one after. If it stands in
for something, **switch both in the same DOM write**, or that frame shows both (a wall
twice as dark: a flash).

`:active-view-transition` matches from the `startViewTransition` call and stops
matching before the last frame is painted. It is the only signal exact to the frame at
the end.

## On Android, a captured element can be blank at either end

On Chrome for Android, on heavy pages, part of a captured element can be missing: from
the picture of what is being left, for the whole movement, or from the page, for one
frame as the movement ends. It comes and goes with the phone's state, and desktop
Chrome never shows it.

**A `clip-path` inside a captured element is enough to cause it**, however small: what
paints over the clipped element decides how much goes missing. Every element of a page
in a route transition is inside a captured element. In there, draw a shape without
`clip-path`:

- a triangle: `linear-gradient(to bottom left, <color> 50%, transparent 50%)`;
- a bevel: `corner-shape: bevel`, under `@supports`;
- a rounded cut: `overflow: clip` with a `border-radius`;
- any other shape: a `mask-image`.

A `clip-path` that cuts its element down to nothing (the visually hidden label) is
fine. A clip that has to stay keeps a layer of its own at rest:

```css
.my_strip::before {
  clip-path: inset(0 0 -100vh 0);
  will-change: opacity;
}
```

It goes on the clipped descendant, not on the captured element. Not
`will-change: transform` on an element that holds others: `position: fixed` elements
inside would be placed against it.

**A popup, or the page under an open one, can go missing the same way** as a movement
ends. navi holds their layers for 300ms after a route transition. An app doing so for
a movement of its own must not let go in `finished`, nor a frame later (on the phone
measured, 16ms was too early).

## On Android, a fixed element is missing from a page scrolled far

On Chrome for Android, a `position: fixed` element inside a captured one is left out of
its picture once the page is scrolled far (seen from about 2000px). A page's floating
button vanishes as a route transition starts and is back as it ends. Desktop Chrome
does not show it, and `will-change` does not help. A `FixedBar` is not concerned: a route
transition photographs it on its own.

`sticky` and `absolute` elements are photographed. So hold what floats over one page
with `position: sticky`, in a rail as tall as that page:

```css
.page {
  position: relative;
}
.page_rail {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  pointer-events: none;
}
.page_rail > .floating_button {
  position: sticky;
  bottom: 16px;
  margin-top: auto;
  margin-right: 16px;
  pointer-events: auto;
}
```

It stands where the fixed one would, as long as nothing between it and what scrolls the
page has an `overflow` of its own. Not a `view-transition-name` on the button: it would
stay behind while its page slides away
([above](#a-name-is-unique-per-document)).

## What makes a transition restyle the whole document

Two things make the browser restyle every element in the frame the old state is
photographed, before anything moves:

- **An unscoped `::highlight()` rule.** Scope it to the elements that hold the ranges:
  `.results::highlight(x), .results ::highlight(x)`.
- **A custom property changed on `:root`**, which every element inherits. Put what the
  pictures read on `::view-transition`:

  ```css
  :root[data-my-movement] {
    &::view-transition {
      --my-distance: 120px;
    }
  }
  ```

  A value computed in JS goes in a rule of a sheet of its own,
  `:root::view-transition {}`, with `rule.style.setProperty()`. A value JS has to read
  back stays on `:root`, registered with `@property` and `inherits: false`, and is
  handed down with `--x: inherit` on `::view-transition`: what JS reads off
  `::view-transition` is not reliable.

Read what the transition needs (names, rectangles) before writing anything on the
root: a style read after such a write forces the restyle on the spot, in the click.

## A hidden element is not photographed, even in the top layer

A popover or a modal `<dialog>` whose ancestor is `display: none` still matches
`:popover-open` or `:modal`, but is not rendered, so a transition has it on the old
side only. `checkVisibility()` tells which state an element is part of; `isConnected`
does not. navi relies on it to keep a page mounted while it leaves (see
[route_transitions.md](./route_transitions.md#the-page-being-left-stays-until-its-movement-is-over)).

## A change made on a control: `viewTransition`

A transition started from a control's `uiAction`, or from a reader of its `signal`,
comes too late: the new value is drawn before the browser takes the old picture, and
nothing moves. So the control starts it, when asked to:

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

`RadioGroup`, `CheckboxGroup`, a selectable `List`, `Select`, and a checkbox or a radio
standing alone take it. The signal holds the new value from the press on; only the
drawing waits for the picture.

- **navi names nothing.** The root wears `data-navi-control-transition`, valued with the
  string given, until the movement is over: name what moves under it.
- **Draw a travelling mark from the value, in the render, not from `:checked`**: what
  the browser changes itself (`:checked`, the option a `<select>` shows) is already on
  both sides. So is a signal bound straight into the DOM.
- **Only a change somebody made** moves: a value handed down, a reset, a rollback or a
  signal written from elsewhere are drawn at once.
- **Given a function**, it is called with the transition as it starts, the state being
  left still on screen: measure there, follow `ready`, or `skipTransition()` a first
  value.
- **Not under reduced motion**, nor without view transitions: the change is drawn at
  once and the function is not called.
- **The page is frozen meanwhile.** With `view-transition-name: none` on the root it
  keeps answering, but a control in a popup must keep the root
  ([above](#the-top-layer-is-painted-through-the-roots-picture)).
- **Not a `Picker`**: its popup may play a movement of its own as it closes.

## A moving image is drawn over the whole page: `animateViewTransitionClip`

A named element's image is drawn above the page: it crosses a sticky head it passed
under and leaves the edge of its scroller, whatever the page's `z-index` and
`overflow`. To keep it inside the room it is seen through, clip its image all the way:

```js
import { animateViewTransitionClip } from "@jsenv/navi";

const transition = startViewTransition(update);
transition.ready.then(
  () => {
    animateViewTransitionClip({
      name: "booking-chosen",
      roomFrom, // what one sees of the room at each end, client rects
      roomTo,
      boxFrom, // the moving box at each end
      boxTo,
    });
  },
  () => {}, // skipped: nothing to clip
);
```

Call it once `ready` has resolved. It follows the group's own duration and easing. A
`List` with `itemTransition` needs none of it, as long as the transition was started
with `ensureDocumentStartViewTransition()`.

## See also

- [route_transitions.md](./route_transitions.md): pages moving against each other on
  navigation
- [drag_interactions.md](./drag_interactions.md#naming-what-travels): naming what moves
  when something is dropped on a place
