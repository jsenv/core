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
at those things, and a guess that is wrong leaves someone on another page.

So two families, and the first question is which one a gesture belongs to:

- **There is something to scroll to** (`SlideContainer`, `RouteTravel`): it IS a
  scroller. See [A row the browser scrolls](#a-row-the-browser-scrolls).
- **There is nothing to scroll to** (a docked `Dialog` or a `SidePanel` pushed back
  to close it, a row swiped aside): the press is read here, by one module,
  @jsenv/dom's `drag_to_travel.js`, and every consumer reads it, so a hand never
  learns two sets of numbers. A consumer says geometry (how big a box is, what to
  paint), never policy: a number deciding when a press is a travel, or what letting
  go means, belongs in the module.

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

**The structure.** One scroller, `scroll-snap-type: mandatory`, one snap area per
screen with `scroll-snap-stop: always`, scrollbars hidden, `overscroll-behavior`
contained on the axis it scrolls. Reading it is `layout/native_row_scroll.js`.

**A row is read, never told, under a hand.** A scroll event paints what follows
(the trait under a tab bar, `--slide-travel-progress`, `route_row_follow.js`), a
landing changes what is current (a row of routes moves it earlier, see below). A
render during a hand must not write the scroll position, or the row is taken away
from under the finger.

**What is shown and offered follows the screen.** While a hand holds the row, one is
on the current slide, past half the box included. Once it has let go, what says where
one is and what a press would do read where the row is going, before it gets there:
tabs, steps, chevrons, `ways` and the gate of a press, all through `readSlideOnScreen`
(`data-slide-heading`). What the state holds waits for rest: `data-slide-current`, the
signal, the address, `onCurrentChange`. A trackpad has no lift to wait for, so the
nearest slide answers. For a reader a `SlideContainer` and a `RouteTravel` are the same
thing, so what differs is the mechanism and never this: in a row of routes the same
answers come from the held page (see below).

**A landing is not `scrollend`.** Measured on real events (macOS, CGEvent): Firefox
fires `scrollend` once, when the wheel goes quiet, about 220ms before its snap has
finished, and never again; Safari before 26.2 has none. A landing is also heard on
150ms of silence, so it runs twice and must find nothing to do the second time. It
only counts when the row rests on a page: a hand pausing midway is no landing. A hand
done with the row between two pages (the browser says the scroll ended, or a finger
lifted and the row went still: an iOS snap can stop a few pixels short) sends it to
the nearest page, a travel like any other, so every movement ends on a page.

**One stroke, one screen.** `scroll-snap-stop` does not keep a stroke to one
screen. A finger carries the row past it, and so does a fast fling: Chrome counts it
from where the row stands some 50 to 95ms after the lift
([mobile_touch.md](../../../packages/frontend/navi/docs/mobile_touch.md#a-snap-stop-is-read-late)).
So the row is the screen at rest and its neighbours: a `SlideContainer`'s current
slide, a `RouteTravel`'s page of the address. The others are taken off it at rest
(`data-off-row`, stacked under the screen at rest and hidden), and a fling stops at
the end of the row whatever its speed. Two things that look like they would work do
not. Taking only the far snap points away lets the fling run past the neighbour and
then come back. Anything written at the touch arrives after the fling has started.
A second stroke made while the first is still snapping is one screen from where the
first goes: that screen's neighbour comes on the row beside it when the finger takes
the row (`onFingerTakes` in native_row_scroll.js: the browser took the touch for a
pan along the row's axis). Not at the touch: a neighbour coming before the others
moves every screen by one, and Chrome overwrites the scroll position written for it
with the snap still playing, which a touch does not stop and a pan does: the row
jumped a screen. Snapping is off from that write until the finger has scrolled the
row, or Chrome snaps it again to where it was snapping. A tap, or a pan on the other
axis, brings nothing, and the snap ends where it was going. A row of routes
starts at the first neighbour (a scroll range starts at 0), so a landing gives every
pane another column and writes the scroll position in the same go; a travel asked
for to a page off the row brings its pane back next to the frame for the trip.

**A stroke that turns back ends on the screen it set off from.** That screen stands in
the middle of what the row still has to cross, so no end of the row holds it there: with
any momentum the fling is past it before Chrome looks for a stop, and lands on the
opposite neighbour. This lift is therefore ours: the row is taken from its fling
(`takeScrollerFromSnap`) and brought back at the speed the hand left it, slowing all the
way. Whether the stroke turned back is read off the finger, its lift against its
landing: the position the page knows the row to have is a frame or two behind. The
screen it set off from is the one the row was heading for when the finger took it, so a
second stroke straight on, made during a snap, is no turning back. Decided for every
such lift, slow ones included, rather than for those that would cross: which ones do
depends on Chrome's timing. Taking the far neighbour off the row once the finger has
turned does not do it: the finger can still carry the row past the screen, and would
meet a wall there. A trackpad has no lift, and stays the browser's.

A row taken in full speed shows any frame it stands still. So nothing waits: the travel
runs on the clock of the frame the row was read in (`startTime` on the track's
animation, a first step already a frame in for a row of routes), and a row of routes
plays while it is held, by the offsets that hold it. Nor is anything rendered in the
task that takes the row: the browser flings on until that task is over, past the screen
and back in one frame on a phone. An address that ran ahead of the hand comes back once
the row has landed.

**What follows the hand, in a row of routes.** It is painted between the two pages
the row stands between, never clamped to one box off the current one (it froze,
then teleported): the address runs ahead of the hand, which can turn back past the
page it set off from.

**A travel asked for and a hand are two mechanisms.** In `SlideContainer`, one
asked for plays over the track (`duration`, one box long), with the scroll position
still and snapping off (Firefox re-snaps under a moving track, and the two cancel
out), and writes the position in one go when it lands. Native smooth scroll has no
duration and flies past every slide in between. A row's scroll position while a
travel plays belongs to the travel: a finger landing finishes it first.

**A row of routes travels one box too, at the same pace.** For a reader the two are the
same thing. Its travel plays in `duration` on `SlideContainer`'s curve, the scroll
position written at every frame with snapping off (`playTravel`): the browser's smooth
scroll has no duration and a curve of its own (Chrome's hesitates for three frames,
then peaks 1.65 times faster), and two rows of tabs in one app would move differently.
That is the main thread's work, on a clock of its own: a frame plays at most a 30fps
frame's worth, so a thread busy building the page arriving slows the travel rather than
making it jump. A 60Hz frame as the cap would play every travel in slow motion where a
browser saves power. Written to the scroll position, never offsets or a transform: the row stays a scroller
all the way, what follows it reads it as it reads a hand, and a finger landing finds it
where it is. A sideways wheel or a trackpad is told apart by where the travel last put
the row, and the travel lets go of it. A scroll would fly past every page in between, so
the page asked for takes the column next to what is in the frame (`grid-column`), on
the side it already stands, which moves nothing on screen, and the columns and the
scroll position go back in one go at rest. Columns, never stacking: placed over an
occupied column with `left`, every other page had to be hidden, the readers taught to
skip them and snapping turned off. Reordered, every page stays a place to snap to. A
finger landing finishes the travel first, as in a `SlideContainer`; a wheel does not,
since a page scrolled vertically over the row is no hand on it. A travel reads where its
page stands at every frame: the layout may move under it (a scrollbar coming in narrows
the row). It says itself when it has arrived: its last frames can move the row by less
than a pixel, and no scroll event then says the row stopped. A
pane pinned with `top` reads another `offsetTop` than the page on screen, so every
reading of a row of routes is one line (`sideways`), the landing's included.

**A press over a row still moving wins, at once.** A press is not a hand, and it is
answered at full strength (the animations skill), so this is a movement of the
browser's that navi takes over, as it does a stroke that turns back. The position the row stands at becomes the track's
first keyframe and what is in the frame stays on stage, so nothing moves on the press.
The box is `overflow: clip` for the length of that travel (`takeScrollerFromSnap` in
navi's `utils/snap_left_running.js`, shared with RouteTravel and List):
it has no scroller left to play the snap on, which is what ends it
([mobile_touch.md](../../../packages/frontend/navi/docs/mobile_touch.md#a-snap-keeps-running-after-the-finger)).
The price is on iOS: a swipe during that travel is ignored, because the box has no
scroll view when the finger lands. The row still ends on the slide pressed, and the
next swipe works. That is why only a row taken from a hand clips and an ordinary
travel keeps its scroller. Two things were built and must not come back:

- **A `display` swap for one forced layout.** It stops a Chrome snap, but needs an
  engine test: WebKit then ignores the next write to the position and loses what a
  scroller inside the row was scrolled to.
- **Clip released after two frames**, a scroller at 0 for the rest of the travel. It
  would keep the swipe above, but with the track still displaced Chrome snaps the next
  write to places the slides no longer stand at (`scrollTo` to 390 reads 226). Snapping
  corrects that often enough to look fine: only a row ending early (a slide that holds)
  and `duration={0}` show it.

**A row of routes takes it the same way, with no track.** A scroll position written
over a snap the browser is still playing does not end it (instant or smooth, Chrome
ignores both), and the landing then overrules the press. So the snap is ended first:
`overflow: clip` for two frames with the panes held in place by `left` (a transform
would capture what they hold in `position: fixed`), and there is no displaced track
here to go stale, so the row is a scroller again for the travel. That travel waits one
more frame: WebKit still has the row where a box that is no scroller stood, at 0.
Snapping stays off from the clip to the travel's arrival.

A press on the page the address is already on says nothing to the router (a state-only
navigation is announced to nobody, on purpose). A stroke no lift ends leaves the address
where it was, so that is a real press on the page being left: `RouteTravel` hears it
itself, by the link's address, the way a `<Nav>` reads which tab is which.

**Places are offsets, not transforms** (`left`/`top` on slides in one grid cell): the
scroll range and the snap points are laid-out places in every engine, and the box
still measures itself on its largest slide. What one stroke must not reach, past the
neighbours or past a direction refused, goes off the row (`data-off-row`, stacked
under the current slide): a scroll range cannot be refused otherwise. The range
starts at the first reachable slide, so a landing moves every slide by one box and
writes the scroll position in the same go.

**Never under `data-drag-travel`.** On Gecko and WebKit that sheet tells everything
inside a box to contain its overscroll, and that is exactly what cuts the chain from
a page's vertical scroller to the row: nothing moves sideways over it. Blink does
not show it, and neither does a synthetic wheel (Playwright's has no phases and
misleads on latching): measure a row with real input.

**What the native row costs, and it is the web's own.** A stroke opening on a
sideways crumb is latched on the row, and its vertical scroll is dead until the hand
lifts. A sideways push within about 100ms of a scroll is ignored by WebKit and
Firefox. A mouse does not drag.

### A row of routes

**One page per route, kept.** The router mounts what matches, and a route's actions
ask only while it does, so a page cannot be built ahead of its address. In a row of
`<Route>` children each leaf gets a pane (`RouteRowContainer`), built on first match
and kept: the hand brings back the page itself. The row's pages and its panes are
the same leaves, read through what is written between them; a `<Route>` holding
routes inside the row would be pages with no pane, and `collectRoutePages` refuses
it. A page not on screen is treated like one kept while leaving, except that it can
come back: `isShown()` false (it does not re-render), `leavingSignal` true (it steps
out of slots, its `<Head>` out of the title and theme-color stack, a `FixedBar` gives
back its room), no `hasLeft()`. Shown again, its `<Head>` is the last to arrive. It paints at
rest: the compositor moves the row before any scroll event reaches the page, and a pane
that waits for one to show comes in behind an empty strip, 2 to 5 frames of it on a busy
phone. Its pin (below) is written at the touch, for the same reason. `contain: paint` holds its `position: fixed` content in the pane, which rides
in with it rather than standing over the page shown; that content reaches the viewport
when its page is the one on screen. That is the address's page at rest. For the length of
a movement, a hand's or a travel asked for, it is the page the row rested on as it began,
wherever the address goes meanwhile: the page arriving rides in with its own, and the
layout changes once, at rest (measured in 2v2 for a travel: a `List` in the page arriving
still comes back to where it was). What readers are told is another matter: that follows
the hand, and moves at its lift (below).

**One route, several params: one component.** A `routes` window has one live page
and a picture (a clone) of what the hand leaves behind. The address leads there:
16px of pull moves it, which is what builds the neighbour under the finger, and
`routeTravelSettledPageSignal` tells where the reader still is. A `routes` given
anew around the page on screen is held while the row moves, then taken at rest
with the scroll position written in the same commit.

**What is current follows the hand, not the address, and letting go decides.** While
a hand holds the row nothing is decided, past half the box included: a link to a page
of the row answers for the page held, even when the address ran ahead to build its
neighbour. A row moving after a finger has lifted is going where it moves (snapping
does not turn round, observed in Chrome only), so that first scroll moves the address
and the tabs. Nothing says when a trackpad's fingers leave: the page nearest the row
answers through the same hold (`routeTravelSettledPageSignal`), and for tabs already
built the address waits for the landing, which stays the safety net. A page not built
yet (a window's, a tab never visited) is another matter: 16px pulled into it moves the
address, since that is what builds it, measured from the pane of the address, which
that move shifts. A trackpad stroke across several such pages writes one address
per page, and the landing corrects the last one.

**The lift is heard on what the finger touched.** A page changing under the finger takes
that element out of the document, and the end of the touch still goes there and comes up
to nothing. Heard on the row, it is lost, and everything waiting for the lift waits for
the landing instead (`watchRowScroll`).

**The document keeps scrolling.** `overflow-x: auto` forces `overflow-y` off
`visible`, so the row is a scroll container that never moves vertically and grows
with the page on screen: everything the root scroller gives (a collapsing URL bar,
pull to refresh, a tap to the top) stays, `position: sticky` inside the row does
not. A row with fewer than two pages is not a scroller. A page brought in is pinned
at the offset it lands on, with `top` (a transform would capture what it holds in
`position: fixed`): shifted by the document's offset less that one, it stands on
screen where it will at rest from the first frame, whatever stands above the row.
Only the panes the CSS pins are written (`isPinnedByCss`): in a window, the
neighbours that hold something, a few whatever its length, and one a movement gives
a neighbour to is pinned in the commit that does, at the movement's offset. The
frame is read among the columns around the scroll position (`panesNear`), not among
every pane of a long window.
The document's offset is written on arrival (`arriveAtScrollPosition`), with
recording suspended for the movement: clamps are not the reader scrolling.

## A box pushed aside: when a press becomes a travel

**By distance, for every pointer: 10px with a mouse, 6px with a finger or a pen** — a
distance (`Math.hypot`), the way the browser measures its own slop. Not by a hold: a
long press means "pick this up", and here it would mean holding still before being
allowed to swipe.

**A finger's number is a deadline, not a feel.** About 8px in, the browser commits
the touch to its own pan — on the axis `touch-action` leaves it, and on every axis
over a scroller inside the box — and refusing after that changes nothing: the pointer
is cancelled and the swipe dies. The other way round too: one `touchmove` refused
before it keeps the whole touch from scrolling, and nothing can be un-refused. Hence
6px, under 8 with a margin, because Safari does not wait for the answer to a report
that jumps over its decision. Its price is the click of a tap that shook more than
6px.

**The axis is decided by the first movement report after the threshold, never
revisited** — a diagonal would ask for two travels when one screen can arrive —
**and read with a bias.** A thumb swiping sideways moves along an ARC whose
first pixels lean off-axis far more than the swipe does; read even, the lean
hands the press to an axis nobody meant, and a press given up is given up WHOLE:
the hand's remaining hundred pixels are read by no one. So on a box that travels
one axis, the cross axis takes the press only when it dominates the first report
twice over (`AXIS_CROSS_DOMINANCE`). A box travelling both axes reads even. A
drag source taken on contact along one axis reads its press the same way, with
the same number (`dragAfterDistance`): the same two hands.

**The bias is for where nothing else wants the cross axis.** Where something
under a finger or a pen scrolls on it, the page included, somebody does mean that
axis, and the first report is read even, exactly as the browser reads it. Twice
over would hand a scroll to the travel for 2.7px of sideways wobble out of 6px,
while the pad of a thumb is still settling. Which way the finger goes and how
much room is left are not asked, or a thumb flicking towards the end of a list
leaves the page. The price is a swipe whose first pixels are steeper than 45°
over something that scrolls: it scrolls. **Nothing softer than even**: past 45°
over `pan-y` Chrome has dropped its pan for the whole touch, so a press given up
there scrolls nothing and travels nowhere.

**The browser's reading is taken on the browser's pixels.** A press reading as
that pan at 6px is not given up there: a thumb's arc can bend flat before 8px,
and given up early, it is then refused by the browser too. It goes on being
measured, with nothing refused, and both read the same report. A press reading
as a travel takes the touch at 6px: it needs the margin under the deadline.

**Deferring the decision is not available** — physics, not caution. Past the
browser's 8px a frame spent gathering evidence is a lost gesture: waiting for
the arc to prove itself makes every vertical swipe over the box a dead gesture,
the bug mirrored onto the page. The bias only works because it is read before
the browser reads the same pixels evenly; a first report steeper than it is
ambiguous with a scroll and goes to the page, which at least answers visibly.

**Of the way covered when the gesture forms, only the threshold is withheld.**
Reports are coalesced to frames, so a fast flick may arrive in one: charged whole, it
has nothing left to have pulled, moves nothing, and is refused at the release.

## What letting go means

**One question, where the hand is about to put things**: where the picture stands
plus 500ms at the speed the fingertip has at the lift (`DRAG_LANDING_MS`, iOS's
projection), against `commitRatio` of the box (0.5, a fraction, so a gesture
means the same on a phone and a wide screen). That one number answers all three
hands: thrown back lands short and everything goes back; a short flick lands far and goes; a hand at rest leaves
the picture alone to answer. Around it:

- **Speed counts from 25px of finger** (`DRAG_FLICK_REACH`, Android's
  `MIN_DISTANCE_FOR_FLING`). Under it, a tap that slipped: the picture answers.
- **Past 0.4 px/ms speed answers alone, both ways** (`DRAG_FLICK_VELOCITY`,
  Android's 400dp/s). A thumb flicks no faster on a tablet than on a phone, and
  half a wide box is out of reach of any landing. On a phone it changes nothing:
  that speed lands past half the box anyway.

**The speed read is the fingertip's, not the mean's.** The trailing 100ms mean
lags a hand slowing down by its whole window, so a hand that has stopped still
reads as moving: `liftVelocityX`/`Y` read the last 50ms of moves that went
somewhere, zero after 40ms without moving (Android's
`ASSUME_POINTER_STOPPED_TIME`), and a thumb rolling back up to 8px as it lifts is
read up to where it got to: a 34ms window weighs those pixels heavily, and read
whole they refuse a real swipe. Stamps are the events' own, not the handling's:
behind a busy main thread they would read a thumb's last roll as a throw back.

**The half is the platforms'** (iOS paging snaps to the nearest page, Compose's
`Pager` and Chrome's scroll snap stop at 50%). A "short swipe goes back" report is
almost never the ratio: a short swipe is a moving release, judged by speed, so look
first at how the speed was read.

**Towards nothing, the picture follows at 0.3 and comes back**: a wall one can
lean on, never walk through. A direction with nothing there resists; it is not
refused.

**A direction that will be refused is a wall from the first pixel.** `onStart`
answers `travelBack`/`travelOn` with the question the consumer's release gate asks —
"may I go there", not "is there something that way" — where the gesture is armed, so
the rubber band and a release with nothing to refuse follow for free.

**The extra pixels are not owed back**: at an end with nothing beyond, the gesture
is re-measured from where the finger IS, so turning around moves the picture at once
instead of first walking back over the overshoot.

**A box free to rest anywhere asks the same question for a place.** Its `onStart`
answers `travelBack`/`travelOn` in px, a course measured at the press, rather than
`true` (one box), and `onEnd` hands it `rest` (`restAfter`): the same landing,
clamped to the course, and put at an end it lands within `DRAG_REST_END_REACH` of
(48px, a fingertip: Material's 48dp, Apple's 44pt). The consumer turns `rest` into
its own unit; it never projects a landing of its own. A course is a wall at its
ends like a box, re-measured there the same way.

## Who owns a press: the mechanics

A promise about a gesture has to be readable before the gesture exists, from
nothing but the DOM under the finger — so every claimant is read there, at the
press:

- **Exclusion** (`DRAG_EXCLUDED_SELECTOR`, each entry argued in place): what the
  browser already answers the pointer on unless it says `data-press-only`;
  `data-drag-handle`; `data-no-drag-travel`; `data-self-interactions` naming
  `drag` or `*`; any `[popover]` or `dialog`. The nearest word wins: excluded
  INSIDE the box takes the press from it, around the box does not — a docked
  dialog IS the box. Buttons, links and the inputs that only read the press stay
  out on purpose: excluding every input is a list of selectable rows (each under
  an invisible radio) that no finger can push.
- **Nested boxes and carried things** (`axesLeftBy`): boxes say their axes
  (`data-travel-by-drag`, a row of screens included), drag sources theirs
  (`data-drag-source`), and the innermost takes what it walks. **Read at the
  press and nowhere else**: from the first pixel the pointer belongs to whoever
  asked for it last, the outermost box, and the inner one is told nothing more —
  so the box that does not own the gesture must never ask, and nothing hands
  over mid-drag. A source that stood down from this press walks no axis; a
  top-layer element on the way up (`:popover-open`, `dialog:modal`,
  `:fullscreen`) takes everything.
- **A scroller with room left that way** (`scrollRoomTowards`, which also stops
  at the top layer, and reads a scroller from its top or left whichever side its
  scroll origin is on: a `column-reverse` log starts at its bottom): the
  consumer's `onStart` asks it. A stroke started where the scroller has room
  scrolls it to the end and no further; one started at its end is the box's.
- **A grip**: `createSwipeToClose(side, { grip })` reads the press only where
  `closest(grip)` finds one inside the popup.

**A travel is not a carry**, though both read the pointer through one loop
(`drag_gesture.js`): nothing is picked up, so no backdrop, nothing `inert`, and
the page keeps its focus, scrolling and keyboard (`documentInteractions:
"manual"`) — and its selection until the press is a travel (`selection:
"manual"`).

## The browser answers too: containment

A gesture already answered must not be answered a second time:

- **the leftovers of a scroll**, handed up the chain until something moves:
  `overscroll-behavior-<axis>: contain !important` on the travelling axis (`data-drag-travel`),
  **written once and for all, never while a finger is down** — a browser decides what
  a gesture may do when it BEGINS, and a property written later is too late for it;
- **the bounce and the history swipe**: `overscroll-behavior: none` on `:root`
  (`data-drag-travel-gesture`) once the press has become a gesture. Same lateness: a
  last resort behind the rule above;
- **the selection**: `user-select: none` (`data-drag-travel-walking`) once the press
  has become a travel — a press on text IS how one selects it — and what the press
  selected is dropped then, the bare caret a mouse leaves included: the browser
  extends it while handling that very move, so emptying the selection is not enough.

The last two are taken back when the gesture ends, so a page that bounces the rest of
the time goes on bouncing; refusing each `touchmove` says the same for what the
properties do not cover.

**Where containment is written is an engine question.** It is only read on a
scroll container — `overflow` `hidden`, `auto` or `scroll`, with or without
anything to scroll (`clip` makes none):

- **Blink** asks every scroll container between the pointer and the page, _even
  one with nothing to scroll_. Containing the box is the whole answer, and saying
  it to everything inside (`*`) is harmful: whatever clips — an ellipsis, a
  rounded card, the invisible checkbox over a selectable row — becomes **a dead
  zone under the wheel**, a stop with nothing to move (a list inside a popup that
  answered only its scrollbar).
- **Gecko and WebKit** ask only the containers that actually scroll: the box,
  which travels and does not scroll, is walked past, so the scroller itself has
  to be told — and telling everything is harmless there.

So the box is contained everywhere, and everything inside only outside Blink
(`@supports not (-webkit-app-region: none)`, a property that names an engine).
The scrollers a browser makes on its own (`textarea`, `select[multiple]`,
`select[size]` — never `input`) are named wherever they are, since nothing else
can find them; the stylesheet's comments in `drag_to_travel.js` say why, and
what it costs.

On Blink that leaves the boxes that are not scroll containers, never asked: a swiped
row. So navi contains what it KNOWS scrolls: `[data-drag-travel*=<axis>]
[data-scrollable]` in `box.jsx`, worn only by a `Box` that asked for `overflow:
auto|scroll` — never one that merely clips, so no dead zone. An undeclared scroller
under such a box still leaks on Blink; that fix is Blink's.

**Firefox cannot be measured with a synthetic wheel from Playwright**: it is
dispatched outside APZ, which is where Gecko enforces `overscroll-behavior`. Real
events posted through the OS (CGEvent on macOS) do reach it.

## What a box pushed aside owes the gesture

- **Its axes in the DOM, from its render**: `data-travel-by-drag` (read by the
  boxes above),
  `data-drag-travel` (the containment stylesheet), and a `touch-action` leaving
  the page only the other axis (`pan-y` for `x`, `pan-x` for `y`, `none` for
  both) — unless it travels the way its own content scrolls (a top or bottom
  `SidePanel`), which cannot give that axis away. Written during the gesture,
  all of it is too late.
- **A touch kept refusable, from the same render**:
  `onTouchMove={keepTouchRefusable}` (its JSDoc in `drag_after_intent.js`; the
  engine rule in
  [mobile_touch.md](../../../packages/frontend/navi/docs/mobile_touch.md#the-browser-decides-about-8px-in-and-does-not-wait)).
  Without it the travel takes the press, the thumb's arc bends towards the axis
  `touch-action` leaves, the browser starts the page's scroll and cancels the
  pointer, and the screen snaps back under a finger still down. Except a grip
  carrying `touch-action: none` (a docked `Dialog`'s header, `data-swipe-grip`):
  nothing was offered there to take back.
- **`scrollRoomTowards` in its `onStart`**, answering `false` when a scroller
  between the finger and the box has room that way — and "may I go there" for
  each direction, its release gate asked early.
- **The BOX as `element`**, where the pointer is captured: the consumer's answer
  may take away what the finger landed on (a page that travels navigates), and a
  capture whose element leaves the document is dropped. The capture is deferred
  until the travel is ACCEPTED (`pointerCaptureDeferred`, argued where
  `startDragToTravel` grabs): there is one per pointer for the whole document,
  and a travel giving itself up one event later would have taken it from a
  gesture already carrying something. Nothing is missed meanwhile: moves and the
  release are always read at the window, filtered by pointer id, and the
  refusing `touchmove` listener sits on the element the touch landed on as well
  as on the window (`preventTouchScroll` in `drag_gesture.js`).

## The consumers

`SlideContainer` and `RouteTravel` are rows the browser scrolls. `swipe_to_close.js`
pushes a docked `Dialog` (from its grip) or a `SidePanel` (from its whole surface)
back towards its edge: one box, one way (a press pushing it further in gives the
gesture up). The `interactions` swipes (`startSwipe`) differ most: a `commitRatio`
of 0.33 tuned by `data-swipe-threshold`, a side nothing is declared for resisting,
`--swipe-pulled` / `--swipe-progress` painted for the caller to draw with, and an
element that comes back, once the answer settles, to wherever the answer's render
laid it out, from where it is drawn. `BottomSheet` (navi `layout/bottom_sheet.jsx`) travels its own
`height` both ways on a course and rests at `rest`. Its head is a grip; elsewhere
the scroller-room check runs, except for the sheet's own scroll when the finger
goes up on a sheet below its full height (`scrollRoomTowards` stopped at the
sheet, or at the body that scrolls in its place, `bottom_sheet_body.js`): the
rows grow it first, decided for the whole stroke, and a stroke that reaches the
top leans there.

## Verifying a gesture

A gesture is verified the way movement is (the animations skill, "Verifying"): driven,
and read as numbers per frame, because what no end-state check sees is the frozen
trait and the teleport. What has to be synthesized is the HAND'S imperfection, where
gesture bugs live.

**A row**: real input, or nothing that decides about latching. Playwright's wheel has
no phases, and reads wrong about what a scroll stays on in WebKit and Firefox. Real
events: `CGEvent(scrollWheelEvent2Source:)` posted at `.cghidEventTap` on macOS, with
`IsContinuous`, `ScrollPhase` and `MomentumPhase` for a trackpad, `FixedPtDelta` for a
notch (Chromium: 0.1 per slow tick, times 40); guard on the PID of the window under the
point. Touch in Chrome: `Input.synthesizeScrollGesture` with `gestureSourceType:
"touch"` under CPU throttling. A press during a movement goes through the two paths
in [mobile_touch.md](../../../packages/frontend/navi/docs/mobile_touch.md#verifying-without-a-device),
and is compared against HEAD: a fix measured on its own never shows what it fixed.
Sample per frame: the scroll position, what follows it,
what is current.

**A press**: coalesce (a whole flick in one or two moves), arc (first points leaning
off-axis, then the axis). Read the `navi_drag_*` events and the position across frames.
The touch race shows only through the two paths in
[mobile_touch.md](../../../packages/frontend/navi/docs/mobile_touch.md#verifying-without-a-device).

**A stroke during a movement**: beside the clean throw, the strokes a script leaves
out: a tap, a thumb resting before it moves (80 ms), a pan on the other axis, a chain
of three. A throw whose first move comes a frame after the touch hides whatever the
browser stops only at a pan. Read where what is on screen stands at each frame: an
end-state check passes a stroke that lands right after jumping a whole screen.

A real finger's lift, a device's timing and iOS stay device questions.

## Reference

- navi: `src/layout/native_row_scroll.js`, `src/layout/slide_container.jsx`,
  `src/nav/route_travel.jsx`, `RouteRowContainer` in `src/nav/route.jsx`,
  `src/nav/route_row_follow.js`, `src/layout/swipe_to_close.js`, `startSwipe` in
  `src/control/interaction/interaction_press.js`, `[data-scrollable]` in
  `src/box/box.jsx`. Demos: `src/nav/demos/route_travel/`,
  `src/layout/demos/8_slide_container_demo.html`.
- @jsenv/dom: `src/interaction/drag/drag_to_travel.js` (`startDragToTravel`,
  `travelsAfter`, `axesLeftBy`, `scrollRoomTowards`, `DRAG_EXCLUDED_SELECTOR`, the
  containment stylesheet), `src/interaction/drag/drag_gesture.js`,
  `src/interaction/drag/drag_after_intent.js` (`keepTouchRefusable`,
  `AXIS_CROSS_DOMINANCE`).
