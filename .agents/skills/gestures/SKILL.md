---
name: gestures
description: The spec of a hand pushing a screen aside, shared by @jsenv/dom and navi. A row of screens is a scroller the browser moves; a box pushed aside reads the press itself: who owns it, when it becomes a gesture, how its axis is read, what letting go means. Read before changing anything under packages/frontend/dom/src/interaction/ or a component that travels or swipes (SlideContainer, RouteTravel, swipe_to_close, SidePanel, interactions swipes).
---

# What we want, before how

A travel is a hand pushing a whole screen aside to bring in the next one. What we
want is what the web already does: **a hand is the browser's whenever it can be.**
The browser reads what no page is told (a notch from a trackpad, the end of a stroke
from its momentum, which scroller a stream is latched on) and answers on the
compositor, whatever the main thread is doing. Anything we read ourselves is a guess
at those things, and a wrong guess leaves someone on another page.

So the first question is which family a gesture belongs to:

- **There is something to scroll to** (`SlideContainer`, `RouteTravel`): it IS a
  scroller. See [A row the browser scrolls](#a-row-the-browser-scrolls).
- **There is nothing to scroll to** (a docked `Dialog` or a `SidePanel` pushed back
  to close it, a row swiped aside): the press is read by one module, @jsenv/dom's
  `drag_to_travel.js`, so a hand never learns two sets of numbers. A consumer says
  geometry (how big a box is, what to paint), never policy: a number deciding when a
  press is a travel, or what letting go means, belongs in the module.

Do not bring a gesture back into JS to get a behaviour the browser does not have:
stepping one screen per push of a wheel, chaining into the next box mid-stroke,
catching a travel in flight. All of that was built, and each piece was a guess the
next report found wrong. Under-delivering what the web also under-delivers is the
side to be wrong on.

What an application sees of this is
[packages/frontend/navi/docs/drag_to_travel.md](../../../packages/frontend/navi/docs/drag_to_travel.md);
what the engines do with a finger, measured, is
[packages/frontend/navi/docs/mobile_touch.md](../../../packages/frontend/navi/docs/mobile_touch.md);
who owns state while something animates is in
[the animations skill](../animations/SKILL.md).

## A row the browser scrolls

One scroller, `scroll-snap-type: mandatory`, one snap area per screen with
`scroll-snap-stop: always`, scrollbars hidden, `overscroll-behavior` contained on the
axis it scrolls. It is read by `layout/native_row_scroll.js`.

### Rules both rows follow

**A row is read, never told, under a hand.** A scroll event paints what follows, a
landing changes what is current. A render during a hand must not write the scroll
position, or the row is taken away from under the finger.

**What is shown and offered follows the screen; the state waits for rest.** While a
hand holds the row, one is on the current slide, past half the box included. Once it
has let go, everything that says where one is or what a press would do (tabs, steps,
chevrons, `ways`) reads where the row is going, through `readSlideOnScreen`. The
state (`data-slide-current`, the signal, `onCurrentChange`) waits for rest. A
trackpad has no lift, so the nearest slide answers. For a reader a `SlideContainer`
and a `RouteTravel` are the same thing: only the mechanism may differ.

**A landing is not `scrollend`.** Firefox fires it about 220ms before its snap has
finished, Safari before 26.2 has none, and Chrome fires one on any write. A landing is
also heard on 150ms of silence, so it runs twice and must find nothing to do the
second time. It only counts when the row rests on a page; a hand done with the row
between two pages sends it to the nearest one, a travel like any other.

**One stroke, one screen, because the row ends there.** `scroll-snap-stop` lets a fast
fling through
([mobile_touch.md](../../../packages/frontend/navi/docs/mobile_touch.md#a-snap-stop-is-read-late)).
So the row holds the screen at rest and its neighbours, and the others are off it
(`data-off-row`, stacked under the screen at rest and hidden). A direction refused goes
off the row the same way: a scroll range cannot be refused otherwise. Two things look
like they would work and do not: taking only the far snap points away (the fling runs
past the neighbour, then comes back), and anything written at the touch (it arrives after
the fling has started).

A second stroke during a snap is one screen from where the first goes. That screen's
neighbour comes on the row when the finger TAKES it (`onFingerTakes`: the browser took
the touch for a pan along the axis), not at the touch: a neighbour coming before the
others shifts every screen, and Chrome overwrites the position written for that with
the snap still playing, which a touch does not stop and a pan does.

**A stroke that turns back ends on the screen it set off from.** That screen stands in
the middle of the row, so no end holds it, and with any momentum the fling is past it
before Chrome looks for a stop. This lift is ours: the row is taken from its fling
(`takeScrollerFromSnap`) and brought back at the hand's speed. Whether the stroke turned
back is read off the finger, since the row's position known to the page is a frame or
two late. It is decided for every such lift, slow ones included: which ones would cross
depends on Chrome's timing. A hand coming back overshoots: past the screen it set off
from by less than half a box, the row is brought back too, slowly since its speed was
the other way. The turn is 16px of finger, never where the row has been: a stroke taking
a row that still snaps finds it on one side without having turned.

**A row taken in full speed shows any frame it stands still.** So nothing waits: the
travel starts on the clock of the frame the row was read in, and nothing is rendered in
the task that takes the row, since the browser flings on until that task is over.

**A press over a row still moving wins, at once.** The position the row stands at
becomes the first keyframe, and the browser's snap is ended with `overflow: clip`
(`takeScrollerFromSnap` in `utils/snap_left_running.js`, shared with `RouteTravel` and
`List`), which leaves it no scroller to play on
([mobile_touch.md](../../../packages/frontend/navi/docs/mobile_touch.md#a-snap-keeps-running-after-the-finger)).
The price is on iOS, where a swipe during that travel is ignored. So only a row taken
from a hand clips. Do not bring back:

- **a `display` swap for one forced layout**: it needs an engine test, WebKit ignoring
  the next write to the position and losing inner scroll positions;
- **a clip released after two frames under a displaced track**: Chrome snaps the next
  write to places the slides no longer stand at. Snapping hides it often enough to look
  fine; only a row ending early and `duration={0}` show it.

**Never under `data-drag-travel`.** On Gecko and WebKit that sheet contains the
overscroll of everything inside, which cuts the chain from a page's vertical scroller to
the row: nothing moves sideways over it. Blink and synthetic wheels do not show it.

**What the native row costs, and it is the web's own**: a stroke opening on a sideways
crumb is latched on the row until the hand lifts; a sideways push within about 100ms of a
scroll is ignored by WebKit and Firefox; a mouse does not drag.

### `SlideContainer`: a track over a still scroller

A travel asked for plays over the track (`duration`, one box long), with the scroll
position still and snapping off (Firefox re-snaps under a moving track, and the two
cancel out), and writes the position in one go when it lands. Native smooth scroll has no
duration and flies past every slide in between. A finger landing finishes the travel
first.

Places are offsets, not transforms (`left`/`top` on slides in one grid cell): the scroll
range and the snap points are laid-out places in every engine, and the box still measures
itself on its largest slide.

### `RouteTravel`: the same, on pages the router mounts

**One page per route, kept.** The router mounts what matches, so a page cannot be built
ahead of its address. Each leaf `<Route>` gets a pane (`RouteRowContainer`), built on
first match and kept. A page not on screen is treated like one kept while leaving, except
that it can come back: `isShown()` false, `leavingSignal` true, no `hasLeft()`. It paints
at rest, and its pin is written at the touch: the compositor moves the row before any
scroll event reaches the page, and a pane that waited for one would come in empty. A
`<Route>` holding routes inside the row would be pages with no pane, and
`collectRoutePages` refuses it.

**`contain: paint` holds a page's `position: fixed` content in its pane**, so it rides in
with it. It reaches the viewport only for the page the row rested on as the movement
began, wherever the address goes meanwhile: the layout changes once, at rest.

**One route, several params: one component.** A `routes` window has one live page and a
picture (a clone) of what the hand leaves behind. 16px of pull moves the address, which
builds the neighbour under the finger; `routeTravelSettledPageSignal` tells where the
reader still is. A `routes` given anew is held while the row moves, then taken at rest with
the scroll position written in the same commit.

**What is current follows the hand, not the address, and letting go decides.** A link to a
page of the row answers for the page held, even when the address ran ahead. The first
scroll after a lift moves the address and the tabs, since a snap does not turn round. With
a trackpad, built pages wait for the landing.

**A travel plays by writing the scroll position at every frame**, snapping off
(`playTravel`), on `SlideContainer`'s curve and duration: never offsets or a transform, so
the row stays a scroller and what follows it reads it as it reads a hand. Its clock plays
at most a 30fps frame's worth per frame, so a busy thread slows it rather than making it
jump. It says itself when it has arrived: its last frames may move less than a pixel, which
no scroll event reports.

**Pages in between are skipped with columns, never by stacking**: the page asked for takes
the column next to what is in the frame (`grid-column`), on the side it already stands, and
everything goes back in one go at rest. Placed over an occupied column with `left`, every
other page had to be hidden, the readers taught to skip them and snapping turned off.

**Taking the row from a snap** is `overflow: clip` for two frames with the panes held by
`left` (a transform would capture their `position: fixed`), then one more frame before the
travel: WebKit still has the row at 0. An address that ran ahead of the hand comes back once
the row has landed.

**A press on the page the address is already on** says nothing to the router, and is still a
real press when a stroke no lift ended left the address behind: `RouteTravel` hears it itself,
by the link's address.

**The lift is heard on what the finger touched**: a page changing under the finger takes that
element out of the document, and the end of the touch goes nowhere else (`watchRowScroll`).

**The document keeps scrolling.** The row is a scroll container that never moves vertically and
grows with the page on screen, so the root scroller keeps its URL bar and pull to refresh, and
`position: sticky` inside the row is lost. A row with fewer than two pages is not a scroller. A
page brought in is pinned with `top` at the offset it lands on, so it stands on screen where it
will at rest. The document's offset is written on arrival (`arriveAtScrollPosition`), with
recording suspended for the movement: clamps are not the reader scrolling.

## A box pushed aside: when a press becomes a travel

**By distance, for every pointer: 10px with a mouse, 6px with a finger or a pen**,
measured with `Math.hypot`, as the browser measures its own slop. Not by a hold: a long
press means "pick this up".

**A finger's number is a deadline, not a feel.** About 8px in, the browser commits the touch
to its own pan and refusing after that changes nothing. One `touchmove` refused before it
keeps the whole touch from scrolling, and nothing can be un-refused. Safari does not wait for
the answer to a report that jumps over its decision, hence 6. Its price is the click of a tap
that shook more than 6px.

**The axis is decided by the first report after the threshold, never revisited, and read with a
bias.** A thumb swiping sideways moves along an ARC whose first pixels lean off-axis far more
than the swipe does. So on a box that travels one axis, the cross axis takes the press only when
it dominates twice over (`AXIS_CROSS_DOMINANCE`). A box travelling both axes reads even. A drag
source taken on contact along one axis uses the same number (`dragAfterDistance`).

**The bias is for where nothing else wants the cross axis.** Where something under a finger
scrolls on it, the page included, the report is read even, as the browser reads it; otherwise
2.7px of wobble out of 6 would take a scroll. Which way the finger goes and how much room is left
are not asked, or a thumb flicking towards the end of a list leaves the page. The price: a swipe
starting steeper than 45° over something that scrolls, scrolls. Nothing softer than even: past
45° over `pan-y` Chrome has dropped its pan for the whole touch, so a press given up there does
nothing at all.

**A press reading as the browser's pan is not given up at 6px**: it goes on being measured, with
nothing refused, until the browser's own 8px, since an arc can bend flat in between. A press
reading as a travel takes the touch at 6.

**Deferring the decision is not available.** Past 8px, a frame spent gathering evidence is a lost
gesture.

**Of the way covered when the gesture forms, only the threshold is withheld.** Reports are
coalesced to frames, so a fast flick may arrive in one: charged whole, it has nothing left to have
pulled.

## What letting go means

**One question, where the hand is about to put things**: where the picture stands plus 500ms at
the fingertip's speed (`DRAG_LANDING_MS`, iOS's projection), against `commitRatio` of the box
(0.5). That one number answers a hand thrown back, a short flick and a hand at rest. Around it:

- **Speed counts from 25px of finger** (`DRAG_FLICK_REACH`). Under it, a tap that slipped.
- **Past 0.4 px/ms speed answers alone, both ways** (`DRAG_FLICK_VELOCITY`): half a wide box is
  out of reach of any landing.

**The speed read is the fingertip's, not the mean's** (`liftVelocityX`/`Y`): the last 50ms of
moves that went somewhere, zero after 40ms without moving, and a thumb rolling back up to 8px as it
lifts is read up to where it got to. A 100ms mean reads a stopped hand as moving. Stamps are the
events' own, or a busy main thread reads the last roll as a throw back.

**The half is the platforms'.** A "short swipe goes back" report is almost never the ratio: look
first at how the speed was read.

**A direction that will be refused is a wall from the first pixel.** `onStart` answers
`travelBack`/`travelOn` with the question the release gate asks ("may I go there", not "is there
something that way"). Towards a wall the picture follows at 0.3 and comes back, and the extra pixels
are not owed back: the gesture is re-measured from where the finger IS.

**A box free to rest anywhere asks the same question for a place.** Its `onStart` answers
`travelBack`/`travelOn` in px, and `onEnd` hands it `rest` (`restAfter`): the same landing, clamped,
and put at an end within `DRAG_REST_END_REACH` (48px) of it. The consumer never projects a landing
of its own.

## Who owns a press: the mechanics

A promise about a gesture has to be readable before the gesture exists, from nothing but the DOM
under the finger. So every claimant is read there, at the press:

- **Exclusion** (`DRAG_EXCLUDED_SELECTOR`, each entry argued in place). The nearest word wins:
  excluded INSIDE the box takes the press from it, around the box does not. Buttons, links and the
  inputs that only read the press stay out on purpose: excluding every input is a list of selectable
  rows, each under an invisible radio, that no finger can push.
- **Nested boxes and carried things** (`axesLeftBy`): boxes say their axes (`data-travel-by-drag`),
  drag sources theirs (`data-drag-source`), and the innermost takes what it walks. From the first
  pixel the pointer belongs to whoever asked for it last, the outermost box, so the box that does not
  own the gesture must never ask, and nothing hands over mid-drag. A top-layer element on the way up
  takes everything.
- **A scroller with room left that way** (`scrollRoomTowards`): asked by the consumer's `onStart`.
- **A grip**: `createSwipeToClose(side, { grip })` reads the press only where `closest(grip)` finds one.

**A travel is not a carry**, though both read the pointer through `drag_gesture.js`: nothing is picked
up, so no backdrop, nothing `inert`, and the page keeps its focus, scrolling and keyboard
(`documentInteractions: "manual"`), and its selection until the press is a travel (`selection:
"manual"`).

## The browser answers too: containment

A gesture already answered must not be answered a second time:

- **the leftovers of a scroll**: `overscroll-behavior-<axis>: contain !important` on the travelling axis
  (`data-drag-travel`), **written once and for all, never while a finger is down**: a browser decides what
  a gesture may do when it BEGINS;
- **the bounce and the history swipe**: `overscroll-behavior: none` on `:root`
  (`data-drag-travel-gesture`) once the press has become a gesture, a last resort behind the rule above;
- **the selection**: `user-select: none` (`data-drag-travel-walking`, not for a finger, which
  selects by holding still) once the press is a travel, and what
  the press selected is dropped then, the bare caret included.

**Where containment is written is an engine question**, since it is only read on a scroll container:

- **Blink** asks every scroll container between the pointer and the page, _even one with nothing to
  scroll_. Containing the box is enough, and saying it to everything inside makes whatever clips (an
  ellipsis, a rounded card) **a dead zone under the wheel**.
- **Gecko and WebKit** ask only the containers that actually scroll, so the scroller itself has to be
  told, and telling everything is harmless.

So the box is contained everywhere, and everything inside only outside Blink (`@supports not
(-webkit-app-region: none)`). On Blink navi also contains what it KNOWS scrolls: `[data-scrollable]` in
`box.jsx`, never a `Box` that merely clips. An undeclared scroller under a box that is no scroll container
still leaks there; that fix is Blink's.

## What a box pushed aside owes the gesture

- **Its axes in the DOM, from its render**: `data-travel-by-drag`, `data-drag-travel`, and a
  `touch-action` leaving the page only the other axis, unless it travels the way its own content scrolls
  (a top or bottom `SidePanel`).
- **A touch kept refusable, from the same render**: `onTouchMove={keepTouchRefusable}` (engine rule in
  [mobile_touch.md](../../../packages/frontend/navi/docs/mobile_touch.md#the-browser-decides-about-8px-in-and-does-not-wait)).
  Without it the thumb's arc bends, the browser cancels the pointer, and the screen snaps back under a
  finger still down. A grip with `touch-action: none` needs none.
- **`scrollRoomTowards` in its `onStart`**, answering `false` when a scroller has room that way, and "may I
  go there" for each direction.
- **The BOX as `element`**, where the pointer is captured: what the finger landed on may leave the document,
  and its capture with it. The capture is deferred until the travel is ACCEPTED
  (`pointerCaptureDeferred`): a travel giving itself up one event later would have taken the pointer from a
  gesture already carrying something.

## The consumers

- `swipe_to_close.js` pushes a docked `Dialog` (from its grip) or a `SidePanel` (from its whole surface)
  back towards its edge: one box, one way.
- The `interactions` swipes (`startSwipe`) differ most: a `commitRatio` of 0.33, a side nothing is declared
  for resisting, and an element that comes back, once the answer settles, to wherever the answer's render
  laid it out.
- `BottomSheet` travels its own `height` on a course and rests at `rest`. A finger going up on a sheet below
  its full height grows it before anything scrolls (`scrollRoomTowards` stopped at the sheet, or at the body
  that scrolls in its place), decided for the whole stroke.

## Verifying a gesture

A gesture is verified the way movement is (the animations skill, "Verifying"): driven, and read as numbers
per frame, because an end-state check sees neither the frozen trait nor the jump of a whole screen. What has to
be synthesized is the HAND'S imperfection.

- **A row**: real input, or nothing that decides about latching. Playwright's wheel has no phases. Real events:
  `CGEvent(scrollWheelEvent2Source:)` posted at `.cghidEventTap` on macOS, with `IsContinuous`, `ScrollPhase` and
  `MomentumPhase` for a trackpad, `FixedPtDelta` for a notch; guard on the PID of the window under the point.
  Touch in Chrome: `Input.synthesizeScrollGesture` with `gestureSourceType: "touch"` under CPU throttling.
- **A press**: coalesced (a whole flick in one or two moves), arced (first points off-axis). The touch race shows
  only through the two paths in
  [mobile_touch.md](../../../packages/frontend/navi/docs/mobile_touch.md#verifying-without-a-device).
- **A stroke during a movement**: beside the clean throw, a tap, a thumb resting 80ms before it moves, a pan on
  the other axis, a chain of three.
- **Against HEAD**: a fix measured on its own never shows what it fixed.

A real finger's lift, a device's timing and iOS stay device questions.

## Reference

- navi: `src/layout/native_row_scroll.js`, `src/layout/slide_container.jsx`,
  `src/nav/route_travel.jsx`, `RouteRowContainer` in `src/nav/route.jsx`,
  `src/nav/route_row_follow.js`, `src/layout/swipe_to_close.js`,
  `src/layout/bottom_sheet.jsx`, `startSwipe` in
  `src/control/interaction/interaction_press.js`. Demos: `src/nav/demos/route_travel/`,
  `src/layout/demos/8_slide_container_demo.html`.
- @jsenv/dom: `src/interaction/drag/drag_to_travel.js`, `drag_gesture.js`,
  `drag_after_intent.js`.
