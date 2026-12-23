# Carrying something: the drag interactions

An element picked up and carried, and what letting go means. It is one gesture;
what differs between `move`, `reorder`, `land`, `toss` and `leave` is the
release. The prop these are declared in and the gate they go through are in
[interactions.md](./interactions.md). Who owns a press when the carried thing
stands in a box that travels is in [drag_to_travel.md](./drag_to_travel.md).

- [Carrying something: `move`, `reorder`, `land`, `toss`, `leave`](#carrying-something-move-reorder-land-toss-leave)
  - [While it is being moved: `moving`](#while-it-is-being-moved-moving)
  - [While a copy is carried: `carrying`](#while-a-copy-is-carried-carrying)
  - [Let go of away from every place: `leave`](#let-go-of-away-from-every-place-leave)
  - [A finger that does not have to wait: `data-drag-on-contact`](#a-finger-that-does-not-have-to-wait-data-drag-on-contact)
  - [Landing on a place: `land`](#landing-on-a-place-land)
  - [Saying the grab is acquired: `grab`](#saying-the-grab-is-acquired-grab)
  - [Saying the hold is let go: `release`](#saying-the-hold-is-let-go-release)
  - [The hand pulls and nothing follows: `refuse`](#the-hand-pulls-and-nothing-follows-refuse)
  - [Answered at once: `optimistic`](#answered-at-once-optimistic)
  - [A press made elsewhere: `--navi-grab`](#a-press-made-elsewhere---navi-grab)
  - [Dressing the clone](#dressing-the-clone)
  - [What says a thing can be picked up](#what-says-a-thing-can-be-picked-up)
  - [The text inside: `user-select: none`](#the-text-inside-user-select-none)
- [A gesture whose product is a value](#a-gesture-whose-product-is-a-value)
- [Reference](#reference)

## Carrying something: `move`, `reorder`, `land`, `toss`, `leave`

| interaction | what is carried                                  | the release means                                      |
| ----------- | ------------------------------------------------ | ------------------------------------------------------ |
| `move`      | the element itself                               | it stays where it was put                              |
| `reorder`   | a copy                                           | it goes between two items of a list                    |
| `land`      | a copy                                           | it comes down on a place                               |
| `toss`      | a copy                                           | thrown far and fast, it is gotten rid of               |
| `leave`     | the element beside `move` or `moving`, or a copy | let go of away from every place, it leaves the surface |

`toss` and `leave` combine with `reorder` and with `land`; `leave` combines with
`move` too. `move` does not combine with what carries a copy, nor `reorder` with
`land`: one release cannot mean both. Dev warns and says which one wins. A throw
is judged before a landing.

```jsx
<Box
  id={token.id}
  interactions={{
    move: (event) => remember(event.detail.dx, event.detail.dy),
  }}
/>
```

What each one is told, in `event.detail`, beside `event` (the `pointerdown` the
carry began with, for the release as well). `dx`/`dy` is how far from the grab,
`x`/`y` a position:

| interaction      | `event.detail`                                                             |
| ---------------- | -------------------------------------------------------------------------- |
| `move`, `moving` | `{ dx, dy, velocityX, velocityY }`, once, or on every frame                |
| `reorder`        | `{ fromId, toId, syncCloneWithDropTarget }`                                |
| `land`           | `{ fromId, toId, x, y, width, height, syncCloneWithDropTarget }`           |
| `toss`           | `{ id, velocity, dx, dy }`                                                 |
| `leave`          | `{ id, dx, dy }`                                                           |
| `carrying`       | `{ id, copy, x, y, rect, toId }`, the copy in the viewport, on every frame |
| `grab`           | `{ pointerType, gestureInfo, copy }`, `copy` when one is carried           |
| `release`        | `{ id, dx, dy, velocityX, velocityY, outcome }`                            |
| `settle`         | `{ id, outcome, refused }`                                                 |
| `refuse`         | `{ pointerType }`                                                          |

Velocities are the hand's, signed, in px/ms. To finish a pull at the speed it was
let go, read them rather than timing frames yourself: a busy main thread would
slow your own measure down.

**What an outcome returns is waited on.** The gesture holds what it carries until
the promise settles, and a rejection sends it home. The refusal is then said on
the element in an error callout: reject with an error, a string or an element to
show it, with `{ message, target }` to show it on another element, or with
nothing (`Promise.reject()`) to refuse without a word. `moving`, `carrying`,
`grab`, `release`, `settle` and `refuse` only report: what they return is not
waited on.

**Where a moved element's position is kept is up to you.** During the carry navi
moves it with the `translate` property, so any `transform` or `rotate` it has is
left alone.

- Drawn from state (`left`/`top`): the `move` handler updates the state, and navi
  drops its own translate. When the draw comes later than the handler, return the
  promise of that draw.
- Drawn by nothing (a token on a free canvas): the translate stays on the element.

Do not put a `transition` on `translate`: the element would trail behind the hand.

**Where it may go.** A `move` stays inside the visible part of its scroll
container (`overflow: auto | scroll`, or the viewport); a copy stays inside its
scroll area. `data-drag-free` on the element or a container lets it out. `toss`,
`leave` and a `data-drop-container` do it on their own.

Near an edge of its scroll container, what is carried scrolls it.
`data-drag-scroll="none"` prevents that, for a board whose way out (a bin, a tray)
lies past its edge.

```jsx
const startViewTransition = ensureDocumentStartViewTransition();

<List.Item
  id={task.id}
  data-view-transition-name={`task_${task.id}`}
  interactions={{
    reorder: (event) => {
      const { fromId, toId, syncCloneWithDropTarget } = event.detail;
      return startViewTransition(() => {
        syncCloneWithDropTarget();
        setOrder(moveBefore(order, fromId, toId));
      }).finished;
    },
    toss: (event) => remove(event.detail.id),
  }}
/>;
```

- The items of the list are the elements that declare `reorder`. One that must
  not move does not declare it.
- `toId` is the item it goes before, `null` at the end. Ids are DOM ids, except
  for a `List.Item`, named by the id its list knows it by.
- Call `syncCloneWithDropTarget` synchronously inside the transition callback,
  next to the state change, and return the transition: the copy is then captured
  where it lands, and the landing is continuous.
- Naming what moves is yours: a `view-transition-name` is unique per document (see
  [view_transitions.md](./view_transitions.md#a-name-is-unique-per-document)).
- Starting the transition is yours too, since only you know when you draw. A
  `reorder` declared [`optimistic`](#answered-at-once-optimistic) is drawn at once,
  and navi starts it.

Attributes, read off the element or any ancestor:

| Attribute                                   | Default                | Meaning                                              |
| ------------------------------------------- | ---------------------- | ---------------------------------------------------- |
| `data-drag-axis="x"\|"y"\|"xy"`             | see below              | which axes the drag walks                            |
| `data-drag-intent-axis="x"\|"y"`            | the axes it walks      | which axis a press takes it by                       |
| `data-reorder-flow="column"\|"row"\|"wrap"` | read from the layout   | how the items are laid out (`wrap`: a grid included) |
| `data-drag-threshold`                       | `5` px                 | how far a mouse travels before it is a grab          |
| `data-drag-delay`                           | `400` ms               | how long a finger holds still before it is a grab    |
| `data-drag-slop`                            | `8` px                 | how far that finger may drift meanwhile              |
| `data-drag-on-contact`                      |                        | a finger may drag by travelling too                  |
| `data-drag-free`                            |                        | it may leave its scroll area                         |
| `data-drag-scroll="none"`                   |                        | its scroll container never follows it                |
| `data-toss-distance`, `data-toss-speed`     | `110` px, `0.45` px/ms | what counts as a throw: both are needed              |
| `data-drop-container`                       | the element's parent   | where the places are looked for                      |

A `reorder` alone walks its list: `y` for a column, `x` for a row, `xy` for a row
that wraps. **For the last two, write `data-reorder-flow="row"` or `"wrap"`**:
unwritten, the layout is still read to find where the copy lands, but the copy
walks `y`. Everything else walks `xy`.

### While it is being moved: `moving`

`move` says where the element ended up, once. `moving` is for a position that is
**state**: a disc pushed along the course of the sun sets the hour, and never
leaves its course.

```jsx
<Box
  data-drag-free
  interactions={{
    moving: (event) => setHourFrom(event.detail), // { dx, dy } from the grab
  }}
/>
```

Declaring it means two things: the element is told where the hand is on every
frame, and **navi moves nothing**. You draw. The numbers are counted from the
grab, not from the previous frame (unlike `pan`), so do not add them up.

It is a complete declaration on its own. Write `move` beside it only when the
release settles something the frames did not. A refused `move` or `leave` beside
it sends nothing home: put back what the frames wrote yourself.

### While a copy is carried: `carrying`

The same thing told of the copy of a `reorder`, a `land` or a `toss`, for
something you draw that follows it: a ghost of the booking under the slot it
hovers.

```jsx
<Box
  id={booking.id}
  interactions={{
    land: (event) => book(event.detail.toId),
    carrying: (event) => drawGhost(event.detail), // { copy, x, y, rect, toId }
  }}
/>
```

`rect` is the copy's box and `x`/`y` its center, in the viewport. `toId` is what
the outcome would get if the hand let go: the place for a `land`, the item it
would go before for a `reorder` (`null` at the end), `undefined` over no place.
`copy` is the copy itself, for something written on it as it goes.

### Let go of away from every place: `leave`

A throw is a gesture, judged on its speed. A `leave` is a place: let go of with
nothing under the thing. A list usually declares `toss`, since a row pulled out
sideways is a row put back. A surface declares `leave`.

```jsx
<div data-drop-container>
  <Plan id="plan" data-droppable>
    {markers.map((marker) => (
      <Marker
        id={marker.id}
        interactions={{
          land: (event) => moveTo(marker.id, event.detail),
          leave: () => remove(marker.id),
        }}
      />
    ))}
  </Plan>
</div>
```

Beside `land` or `reorder`, "outside" is away from every place. (Along a
row or a grid every point is near a place, so a `reorder` there never leaves: only a
column can be left.) Otherwise it is
outside the nearest `data-droppable` ancestor, or, without one, outside the
visible part of the scroll container (dev warns). It is judged on the element's
box, not on the pointer. `dx`/`dy` are there to animate the exit.

A surface that clips its overflow clips the element on its way out. A copy lives
in the top layer and is not clipped.

### A finger that does not have to wait: `data-drag-on-contact`

A finger is asked to hold still because travelling is what a scroll looks like.
Where nothing scrolls, that wait is for nothing: a dialog, a board that fills the
screen.

```jsx
<Dialog data-drag-on-contact>
  {pieces.map((piece) => (
    <Piece id={piece.id} interactions={{ land: swapPlaces }} />
  ))}
</Dialog>
```

Put it on what holds the page still. Every source inside is then taken after a
few pixels, as with a mouse, and a tap stays a tap. It is opt-in because navi
cannot know whether the surroundings scroll, and a wrong guess makes the list run
away under the finger.

A source that walks one axis takes only that one. A handle with
`data-drag-axis="x"` can be taken on contact in a page that scrolls vertically. A
card pulled up out of a strip that scrolls sideways says
`data-drag-intent-axis="y"`: a sideways finger scrolls the strip, and once taken
the copy still walks both ways.

### Landing on a place: `land`

A row of a list goes BETWEEN two others. A place of a board is a place of its
own, possibly already taken, so the answer is only "this one came down on that
one". What it means is yours: take the place, swap the two, refuse. `toId` is
never null: over nothing, the interaction does not happen.

**Places are the elements marked `data-droppable`, and only those.** Declaring
`land` says an element can be carried, not that something can be put on it. A
piece that swaps with another says both.

**Places are looked for among the carried element's siblings.** When what is
carried stands elsewhere (a palette beside the surface, a marker drawn inside
it), put `data-drop-container` on an ancestor of both. Without it nothing lands,
and dev warns at the first release.

```jsx
<div data-drop-container>
  <aside class="palette">
    {shapes.map((shape) => (
      <Shape interactions={{ land: (event) => add(shape, event.detail) }} />
    ))}
  </aside>
  <Plan id="plan" data-droppable />
</div>
```

A place may exist only while something is carried: a bin drawn at `grab` and taken
away at `release`.

When the place is bigger than what stands on it, pass `syncCloneWithDropTarget`
the element the copy should come down on, or the copy takes the size of the
place: `syncCloneWithDropTarget(pieceAt(toId) || slotOf(toId))`.

#### A place that is a surface

On a plan, a map or a floor, every point is a place. The detail says where: `x`,
`y`, `width`, `height`, the box the copy came down in, measured inside the place
with its border and scroll taken out. `toId` names the surface.

```jsx
<Shape
  interactions={{
    land: (event) => {
      const { x, y, width, height } = event.detail;
      addCourt(kind, { x: x + width / 2, y: y + height / 2 });
    },
  }}
/>
```

Do not call `syncCloneWithDropTarget` here: with no argument it takes the box of
the whole surface.

#### Naming what travels

The copy is already named and does the visible travel. Style its landing with
`::view-transition-group(.navi-drag-clone)` (Chrome 125+).

What is left to name is the OTHER piece, the one that goes the other way in a
swap:

- Name the element that moves, never the source: it is hidden until the answer
  settles, so it would be captured as an empty image. With fixed places, key each
  piece by who it is, so the same node goes from one place to the other.
- Write the name twice: on the DOM before `startViewTransition`, which is when the
  old state is captured, and from state, or the render inside the callback puts
  the plain name back.
- Clear it once `finished` resolves: a name left behind is claimed twice by the
  next transition, which is then dropped.

The padel board in `38_interactions_demo.html` does all of it.

The drop hint is a line in the gap for `reorder`, and the place lit up for
`land`. Set these variables on the list, the board or the surface:

| Variable                                                                                   | Dresses                 |
| ------------------------------------------------------------------------------------------ | ----------------------- |
| `--drop-hint-size` `--drop-hint-background-color` `--drop-hint-border-radius`              | the line of a reorder   |
| `--drop-hint-margin-x` `--drop-hint-margin-y` `--drop-hint-arrow-size`                     | where it sits, its caps |
| `--drop-surface-border-width` `--drop-surface-border-color` `--drop-surface-border-radius` | the lit place of a land |
| `--drop-surface-background-color`                                                          | and its fill            |

### Saying the grab is acquired: `grab`

The instant a press becomes a hold. On a phone the object is under the thumb that
hides it, so a vibration is the only feedback the hand gets; without it people
let go too early.

```jsx
grab: () => navigator.vibrate?.(10);
```

For paint no listener is needed: `data-grabbed` is on the element for as long as
the hand holds it. `grab` needs an outcome, `moving`, or a `pan`/`zoom`
([pan_zoom.md](./pan_zoom.md)) beside it; dev warns otherwise.

### Saying the hold is let go: `release`

Always told, unlike the outcomes: a release over nothing, or a touch the system
took away, reaches no outcome. So this is where to take down what `grab` put up.

```jsx
<Chip
  interactions={{
    grab: () => setCarrying(kind),
    land: (event) => add(kind, event.detail),
    release: () => setCarrying(null),
  }}
/>
```

It is told before the answer runs. `outcome` is the one about to answer
(`"move"`, `"reorder"`, `"land"`, `"toss"`, `"leave"`) or `null`.

`settle` comes after the answer, once the copy is gone and the original shown
again, or the element is at rest. `refused` says the answer rejected.

### The hand pulls and nothing follows: `refuse`

For something that can be carried but is locked right now. `move: false` would
make it deaf: the press goes to whatever is under it, and the hand is told
nothing. `"refuse"` keeps the interaction and says no:

```jsx
<Court
  interactions={{
    move: locked ? "refuse" : (event) => remember(event.detail),
    refuse: (event) => {
      shake();
      if (event.detail.pointerType === "touch") {
        navigator.vibrate?.(20);
      }
    },
  }}
/>
```

`refuse` is told at the instant the grab would have been acquired. One outcome
refusing refuses the whole carry.

Two things refuse a carry at that same instant without being declared:

- **A control around the element that is disabled, read-only or busy.** It says
  why in its own words, and `refuse` is not told.
- **A [network policy](./network_policy.md) holding writes**, for an outcome that
  declares what it writes: `reorder: { answer: saveOrder, verb: "PUT" }`. The
  policy's words are said, and `refuse` is told. Without its `verb`, the carry
  plays to the end offline and is refused after.

A refusing element takes no axis from what is around it: a swipe that starts on a
locked row still moves the row of slides, and a drag that starts on a pinned
court still pans the plan. The click left behind is swallowed, except on a
surface that pans.

### Answered at once: `optimistic`

By default the copy hangs in the air for the whole answer, request included, and
a second drop among the same places waits for the first. Where the screen IS the
state, declare the answer optimistic. The carry is then over once the answer has
**drawn**, and the promise returned is the **write**.

For a `reorder`, write the new order at once and return the write:

```jsx
reorder: {
  optimistic: true,
  answer: (event) => SAVED_SEARCH.order({ ids: idsAfterDrop(event.detail) }),
},
```

navi runs the answer inside a view transition, the copy already where it lands:
start none yourself, and do not call `syncCloneWithDropTarget`. Naming what moves
stays yours (`<List itemTransition>`, or a `view-transition-name`). The order has to
change before the answer's first `await`, which a write declared `optimistic` on
its resource does
([resource.md](./resource.md#shown-before-the-answer-optimistic)). It also keeps an
older write from undoing a newer drop.

A `land` starts its own transition, since only you know what the copy comes down on
and what else moves:

```jsx
const startViewTransition = ensureDocumentStartViewTransition();

<Seat
  interactions={{
    land: {
      optimistic: true,
      answer: async (event) => {
        const move = moveOf(event.detail);
        await startViewTransition(() => {
          event.detail.syncCloneWithDropTarget();
          applyMove(move);
        }).finished;
        try {
          await GAME.PATCH(move);
        } catch (error) {
          undoMove(move);
          throw error;
        }
      },
    },
  }}
/>;
```

It has drawn when its transition has finished, or a couple of frames later without
one. navi sees the transition only if it is started before the answer's first
`await`, with the function `ensureDocumentStartViewTransition()` returns.

The element wears `data-optimistic` until the write settles, then `settle` is told,
and a rejection is said on the element. Put your own state back before rejecting.
With state written by hand, store what the write answers, or undo it, only when
no newer write left since.

`optimistic` may be a function of the detail, when one outcome answers two kinds
of drop (one of them asks a question first):

```jsx
land: {
  answer: (event) =>
    event.detail.toId === releaseZoneId ? askRelease(event) : land(event),
  verb: "PATCH",
  optimistic: (detail) => detail.toId !== releaseZoneId,
},
```

Only `reorder` and `land` can be optimistic.

### A press made elsewhere: `--navi-grab`

A hold opens a popup, and something in it is what the hand meant to take.
`triggerNaviCommand(element, "--navi-grab", openEvent)` hands it the press still
down, so the finger carries it without lifting.

It brings a copy only: `move` and `moving` carry nothing there (dev warns). Let go
of before travelling, the copy goes back and nothing is answered. `event.detail.event`
is then the request; reach the press with `findEvent(event, "pointerdown")`.

### Dressing the clone

The copy has left the list that gave it its background, so a transparent row is
carried transparent. Style it through the attributes the gesture writes:

| Attribute                 | On                                                   |
| ------------------------- | ---------------------------------------------------- |
| `navi-drag-clone`         | the copy being carried (already shadowed and scaled) |
| `navi-drag-clone-wrapper` | what positions it, in the top layer                  |
| `navi-drag-clone-source`  | the original, still in place (already hidden)        |

```css
.task[navi-drag-clone] {
  background: white;
  border-radius: 6px;
}
```

`--drag-clone-shadow` (`none` for no lift) and `--drag-clone-scale` (`1` to keep
its size) are read off the dragged element.

**The trap: a size written inline comes with the copy.** navi resets its position
but not its size, and `width: calc(50% - 2 * var(--gap))` then means half of the
wrapper. Keep only the place inline (custom properties will do), and size the
piece from the wrapper, not from `[navi-drag-clone]`, which the copy loses as it
lands:

```css
[navi-drag-clone-wrapper] .piece {
  width: 100%;
  height: 100%;
}
```

The original keeps its place, `visibility: hidden`, until the answer settles. A
mark left there (a dashed outline) is a pseudo-element of it with
`visibility: visible`:

```css
.paper[navi-drag-clone-source]::after {
  position: absolute;
  inset: 0;
  border: 1px dashed currentColor;
  visibility: visible;
  content: "";
}
```

### What says a thing can be picked up

Almost nothing, on purpose. A dedicated handle (`data-drag-handle`) shows the
hand cursor. A source does not: it is usually something else first, a link or a
card one opens. So say it in the piece itself: a grip mark, a shadow under the
pointer, a handle. A board one may drag on is worth nothing if nobody tries.

### The text inside: `user-select: none`

With a mouse, a drag never selects the text it crosses. A finger held still is
different: the browser selects the word under it and keeps the touch, and the
grab is lost. Only a stylesheet prevents it:

```css
.token {
  user-select: none;
  -webkit-user-select: none; /* Safari only took it unprefixed at 17 */
}
```

Where the text is the point (a note one copies from), keep it selectable and add
a `data-drag-handle`. Inside `[data-drag-on-contact]` navi writes the rule itself.

## A gesture whose product is a value

An angle, a scale, an hour: what comes out is a value, and the handle may not
move at all. A value computed from how far a handle was taken is `moving`. A
value read off a surface is `pan` and `zoom` ([pan_zoom.md](./pan_zoom.md)).

What is left is a gesture that begins on rules of your own. navi then hands over
the machinery and draws nothing; the options are in the JSDoc of
`dragAfterIntent`, `markDragSource` and `createDragGestureController`:

```js
import {
  createDragGestureController,
  dragAfterIntent,
  markDragSource,
} from "@jsenv/navi";

// At mount, not in the pointerdown.
const unmarkDragSource = markDragSource(element, "xy");

const onPointerDown = (pointerDownEvent) => {
  // `element`, not `pointerDownEvent.currentTarget`, which is null by the time
  // the callback runs.
  dragAfterIntent(pointerDownEvent, () => {
    const controller = createDragGestureController({
      onDrag: (gestureInfo) => {
        const { xDelta, yDelta } = gestureInfo.layout;
        valueSignal.value = valueFrom(xDelta, yDelta);
      },
      onRelease: (gestureInfo) => {
        if (gestureInfo.cancelled) {
          return;
        }
        commit(valueSignal.peek());
      },
    });
    return controller.grabViaPointer(pointerDownEvent, { element });
  });
};
```

- `markDragSource` goes down at mount, on the source: a touch must be refusable
  before the finger lands (see
  [mobile_touch.md](./mobile_touch.md#the-browser-decides-about-8px-in-and-does-not-wait)).
  A blanket `touch-action: none` on the container would take the page's scroll away.
- Commit nothing when `gestureInfo.cancelled`: the browser took the pointer, nobody
  let go.
- Put `data-no-drag-travel` on the element, so whatever travels above it leaves the
  press alone (see
  [drag_to_travel.md](./drag_to_travel.md#a-navi-component-that-reads-the-pointer-marks-itself)).

An element that ends up somewhere is not this case: use `move` or `land`, which
bring the constraint, the commit and the way back.

## Reference

- `src/control/interaction/interaction_drag.js` — the outcomes and the moments.
- `@jsenv/dom` — `src/interaction/drag/drag_to.js`, `drag_gesture.js`,
  `drag_after_intent.js`.
- `src/control/demos/38_interactions_demo.html` — a board whose places are zones,
  and the same board whose places are the pieces.
- `src/control/demos/integration/5_plan_editor_demo.html` — a place that is a
  surface.
