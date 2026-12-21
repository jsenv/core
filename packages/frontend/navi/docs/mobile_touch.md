# What a mobile browser does with a touch

A finger on a touchscreen is read twice. The page reads it through pointer and
touch events. The browser reads it too, because it wants it for its own
answers: a pan (scrolling, the back swipe), a zoom, and a tap (the click). Any
gesture navi reads from a finger — a travel, a swipe, something carried, a
wheel spun — is a negotiation with those answers. The browser's terms are
fixed, they differ between engines, and **none of them shows with a mouse**. A
gesture can pass a whole session of desktop testing and still fail one swipe
in three on a phone.

What follows is measured, not remembered: Chromium 153 and Chrome 156 through the
mobile touch emulator, and Safari on the iOS 26.5 simulator driven with real touches (see
[Verifying without a device](#verifying-without-a-device)). When an engine
changes, measure again before trusting a number here.

- [The browser decides about 8px in, and does not wait](#the-browser-decides-about-8px-in-and-does-not-wait)
- [touch-action stops at the first scroller](#touch-action-stops-at-the-first-scroller)
- [Only the start is contested](#only-the-start-is-contested)
- [A rounded clip makes the scroll wait for the main thread](#a-rounded-clip-makes-the-scroll-wait-for-the-main-thread)
- [The click is the browser's call as much as ours](#the-click-is-the-browsers-call-as-much-as-ours)
- [A tap dropped after a touch drag](#a-tap-dropped-after-a-touch-drag)
- [A tap that stops a fling](#a-tap-that-stops-a-fling)
- [A finger is captured to what it touched, inside shadow trees too](#a-finger-is-captured-to-what-it-touched-inside-shadow-trees-too)
- [A finger never makes a wheel event](#a-finger-never-makes-a-wheel-event)
- [A snap keeps running after the finger](#a-snap-keeps-running-after-the-finger)
- [A snap stop is read late](#a-snap-stop-is-read-late)
- [Verifying without a device](#verifying-without-a-device)

## The browser decides about 8px in, and does not wait

Where the browser may pan — the direction is allowed by `touch-action` — it
**commits the touch to its own pan after about 8px of movement**. From then on,
refusing a `touchmove` changes nothing. The pointer stream gets a
`pointercancel`, and the gesture the page was reading is dead: the swipe does
nothing, or a travel that had already started goes back.

The two engines reach that moment differently:

- **Chrome** does not send a `touchmove` inside its slop: 8px with the mobile
  configuration, 15px on a desktop touchscreen. It still sends the
  `pointermove`s. The first `touchmove` it sends IS its decision. Refuse that
  one, and the page keeps the whole touch: no scroll for its whole length, and
  every later `touchmove` stays cancelable. Leave it alone, and Chrome pans if
  `touch-action` allows the direction. Chrome reads that direction evenly: a
  start with `|dy| ≥ |dx|` is vertical. From then on every `touchmove` arrives
  `cancelable: false`.
- **Safari** sends `touchmove`s from the first pixel, all cancelable. Refusing
  them from any point before about 9px keeps the whole touch for the page, and
  so does refusing the first one alone: native scrolling never starts, even
  when the later ones are left alone. If the one at about 9px goes unrefused,
  Safari pans. It does not wait for the page's answer to a report that jumps
  over that distance in one go: after a small unrefused report, a report that
  jumps past 9px is already too late.

So **a gesture that shares a surface with the page's pan has to read its
intent before about 8px**, and measure it as a distance (`Math.hypot`), not per
axis: the browser measures its slop as a distance, and a per-axis threshold is
up to 1.4 times later on a diagonal. Waiting for more evidence is not
available, because whatever is read after the browser's moment is read about
a pointer that has already been cancelled. It is why a box pushed aside reads a
finger at 6px, before the browser reads the same pixels evenly: leaning towards its own
axis where nothing scrolls on the other one, evenly where something does, and
waiting for the browser's own pixels when that reading says the pan is the
browser's (see [drag_to_travel.md](./drag_to_travel.md#a-box-pushed-aside-the-press)).

Whether a `touchmove` can be refused at all is settled even earlier, when the
finger lands: the non-passive listener that will refuse must already be on the
touch's path. Registered at the `pointerdown`, it is handed events that are
`cancelable: false`, and its `preventDefault` does nothing, silently. A refusal
that only comes after a wait — a long press turning into a carry — also needs
an explicit `touch-action` other than `auto` on the region (`pan-y` still lets
the page scroll): left at `auto`, Chrome has taken the touch by the time the
wait is over. Being refusable is decided at the touchstart; being refused,
before 8px.

The passive-by-default intervention covers `touchmove` listeners on `window`,
`document` and `document.body`: one added there says `{ passive: false }`, while
on any other element a plain listener — a framework's event prop included — is
non-passive already (navi's travelling boxes render
`onTouchMove={keepTouchRefusable}`, from @jsenv/dom). And a touch keeps being
dispatched at the node it started on, even once that node has left the
document, where nothing above it hears it, the window included: a gesture that
may replace the DOM under the finger (a page that travels navigates) listens on
that node too.

Missed, the listener costs the middle of a gesture, not its start: the gesture
takes the press, then the thumb's arc bends towards the axis `touch-action`
leaves to the page, the browser starts its own scroll and cancels the pointer,
and what the hand was carrying snaps back under a finger still down.

## touch-action stops at the first scroller

The `touch-action` in effect under a finger is the intersection of the values
from the touched element up to its **nearest scroll container** (an element
with `overflow: auto | scroll`). At that container it starts again from `auto`.
That is the Pointer Events spec, and Blink and WebKit both do it. So
`touch-action: pan-y` on a box that travels sideways says nothing about a slide
inside it with `overflow="auto"`, nor about a `List` or a scrolling body: under
the finger there, every direction is open again.

The engines do not use that opening the same way:

- **Chrome** pans in any direction there, **even one in which nothing can
  scroll**, and cancels the pointer. A sideways swipe over a slide that only
  scrolls vertically is taken by Chrome for a sideways pan of nothing.
- **Safari** does not pan a scroller sideways when it cannot scroll sideways:
  the same swipe stays the page's.

So `touch-action` on a box is not what protects a gesture over content that
scrolls; reading the intent before the browser does is. It covers this case
with no rule on the scrollers — which matters, because restating the box's
`touch-action` on them would take the finger scroll away from a row that
scrolls sideways inside a slide.

## Only the start is contested

Once the browser has let a touch go, a later change of direction does not bring
it back:

- On Chrome, a start that its even reading calls horizontal, over `pan-y`,
  drops Chrome's scroll for the whole touch. The thumb can bend vertical halfway
  through and nothing scrolls, whether or not the later `touchmove`s are
  refused.
- On Safari, once a `touchmove` has been refused, a later vertical bend starts
  no native scroll either.

A gesture that has won the start keeps the touch. What loses gestures is the
first ~8px.

## A rounded clip makes the scroll wait for the main thread

Before it scrolls under a finger, Chrome's compositor finds the scroller under
it. Where it cannot tell on its own, it asks the main thread, and the scroll
starts when the main thread answers — after whatever task is running there.
Meanwhile the finger keeps moving: the content holds still, then catches up in
one step. A small scroll is mostly its start, so that is where it is felt. The
wheel asks the same way on a desktop, where the main thread is rarely busy at
that moment.

Two things make Chrome ask (Chrome 155, mobile emulation; not measured in
Safari):

- **A rounded clip on the scroller or around it**: `overflow` other than
  `visible` with a `border-radius`, or a rounded `clip-path`. Every scroll
  start inside it is asked, wherever the finger lands. A popup that scrolls is
  one: a rounded `overflow: auto` box.
- **Anything painted over the scroller**, even with `pointer-events: none` and
  square corners (an overlay drawing an edge above the items, say), but only
  where it covers it: a 6px band along the top leaves the rest decided on the
  compositor.

The wait costs whatever runs at the touch: 0.1–2ms when nothing does; with a
render built on the touch at 6× CPU, 7.5ms median and up to 27ms, and a scroll
started a frame late one time in three. So navi keeps both away from what
scrolls. A framed `List` does not clip to its rounded corners: its edge stays
under the items, and one with a background covers the inside of the curve. A
picker popup whose list scrolls itself does not clip either. And a finger on
something that opens builds nothing before it has been held ~80ms. Wrapping a
`List` in a rounded box of your own with `overflow: hidden` brings the wait
back.

A box that stops clipping needs `min-height: 0` if it is a flex or grid item
holding the scroller: without a clip its minimum height is its content's, so a
box given a height grows to all its items and the page scrolls instead. Nothing
waits for the main thread then, because the wrong thing scrolls — check that
the scroller's own `scrollTop` moved.

Reference: `.navi_list_container` in `src/control/list/list.jsx`, the
`[data-picker-popup]` rules in `src/control/picker/picker_custom.jsx`,
`TOUCH_WARM_HOLD_MS` in `src/layout/popup_content_mount.js`.

## The click is the browser's call as much as ours

- **Chrome** clicks after a touch that moved up to 8px and never beyond, whether
  or not its `touchmove`s were refused.
- **Safari** does not click at all once a `touchmove` has been refused, even
  after 6px. A touch that was never refused still clicks: an unrefused sideways
  movement over `pan-y` clicks even after 20px.
- **Two taps** in the same place, 120ms apart, give two `pointerup`, ONE `click`
  and no `dblclick` at all (measured on a phone): the browser keeps the double
  tap for its own zoom. Whatever means "twice" under a finger counts presses —
  see [interactions.md](./interactions.md#twice-whichever-hand-it-is).

A gesture that reads its intent early therefore costs the click of a tap that
shook more than its threshold. Safari drops that click on its own, and on
Chrome the gesture's click suppression swallows it up to 8px. That is the price
of the deadline above, paid by the sloppiest taps only. Beyond the browser's
own slop there was never a click to lose.

## A tap dropped after a touch drag

On Chrome for Android, the tap that follows a finger-driven drag does not fire
its `click` when it comes quickly: `pointerdown` and `pointerup` arrive, the
synthesized `click` (and the `mousedown`/`mouseup` compat events) does not. Wait
about half a second and the same tap works. It is what makes a wheel feel
broken: a wheel spun, then a button tapped at once, and the command never runs.

It is the browser's, not ours: a bare `div` moved by hand under `pointermove`,
with no framework, reproduces it. An un-prevented touch drag feeds Chromium's
gesture recognizer, which then treats the next tap as not clean enough to be a
click. `touch-action` changes nothing (`none`, `manipulation`, `pan-y` all drop
it), `preventDefault()` on the pointer events changes nothing either — only
`preventDefault()` on the **touch** events, `touchstart` or `touchmove`, keeps
the following click alive. A native scroll owned by the browser leaves it alive
too, which is no help to a surface moved by JS.

So a surface that moves under a finger by JS refuses `touchmove` while a drag is
active, from a non-passive listener. `touchmove` rather than `touchstart`: the
move is the event whose default the drag actually owns, and preventing
`touchstart` also suppresses the surface's own focus and synthesized events.

Two theories were disproven on the device, not worth trying again: pointer
capture on touch, and a momentum re-render moving the element under the tap.

Reference: `onTouchMove` in `src/control/wheel/wheel.jsx`; the reductions, one
variable per row, in `src/control/demos/lab/` (`tap_after_drag_experiment.html`,
`surface_css_matrix_experiment.html`, `preventdefault_matrix_experiment.html`).

## A tap that stops a fling

A page thrown by a thumb keeps scrolling once the finger lifts, and a finger
landing meanwhile stops it. On Chrome for Android that touch gets no `click`:
`pointerdown` and `pointerup` arrive, the `click` does not. Over the content
that is right, what the finger landed on was moving and is not what it aimed
at. On a bar fixed over the page it is not: the entry touched is the entry
meant, and it shrinks under the finger and does nothing. The tab already shown
needs a second tap to bring its page back up, the tab of another page does not
go there.

So `FixedBar` gives that click itself. A touch or pen press on the bar that
lands on a fling and lifts as a tap (under 8px, under 500ms) is clicked at its
`pointerup`, on what the finger touched: it runs what the click runs, the ui
action, the command, the link followed. A `click` the browser still sends for
that press is swallowed, so the press runs once. A gesture that took the press,
a hold opening a menu, swallows it like the browser's.

The fling of a scroller around what was pressed is left to the browser: a row of
tabs scrolling inside the bar moves its tabs under the finger. A floating button
that is not in a `FixedBar` gets nothing.

The dropped click is measured on a phone (2v2's bottom bar), the click given
here is not: Chrome's touch emulator never drops the click, so a desktop only
shows the second click being swallowed.

Reference: `src/layout/fixed_bar/fling_press.js`, `findFlingsInFlight` in
`src/utils/scroll_in_flight.js`.

## A finger is captured to what it touched, inside shadow trees too

A touch pointer is captured the moment it lands, by the browser, to the element
it landed on (a mouse and a pen are not), and a finger resting still announces
it within about 100ms: nearly every touch press sees a `gotpointercapture` it
never asked for. Code reading it as "another gesture took this press" gives up
on almost every finger. Chrome gives that capture to **the deepest element under
the finger, shadow trees included** — the inner editor of an `<input>`, whatever
a web component's shadow root holds there: `hasPointerCapture` on the field or
the host answers `false` for the whole press, while the `gotpointercapture`
reaches the page retargeted to it. So the browser's capture is recognised by
where it lands, never asked for: on a touch press, a capture announced on the
press's own target (compared from the same tree) is the browser's, and a gesture
taking the press onto that same element has to say so another way.

The rest of the touch goes there too, **even once that element has left the document**:
a page re-rendering under the finger takes it out, and its `touchend` is dispatched on
the detached node and reaches no ancestor. Nothing on the page around it hears the
lift. What has to hear it listens on `event.target` from the `touchstart`.

Measured in Chromium 153 (`Input.dispatchTouchEvent`: the capture does not
depend on the slop) and on an Android phone (Chrome 153); not in Safari.
Reference: `implicitCaptureHolder` and `takePress` in `@jsenv/dom`'s
`press_held.js`.

## A finger never makes a wheel event

No mobile browser turns a touch into `wheel` events: those come from a mouse
wheel or a trackpad, including a trackpad on an iPad. When a gesture works with
the wheel and fails under a finger, the wheel path is not the suspect. The two
paths differ in timing: a wheel gesture is claimed and refused on its very first
event, so the browser never gets a moment to decide, while a finger has to
travel a few pixels before anything can be read.

## A snap keeps running after the finger

A row with `scroll-snap-type: mandatory` goes on moving once the finger has lifted:
about 600ms in Chrome, about 700ms in Safari, slowing all the way, so the last 300ms
cover barely 40px of a 390px box. A press on something outside the row arrives during
that time and gets its click, in Safari too. What it does to the row depends on the
engine, because neither plays that movement on the main thread:

| Asked of a row mid-snap           | Chrome                                                                | Safari on iOS               |
| --------------------------------- | --------------------------------------------------------------------- | --------------------------- |
| Instant `scrollTo`                | Ignored: the snap goes on and overwrites it                           | Stops it                    |
| Smooth `scrollTo`                 | Replaces it until it ends: a short trip gets the snap back, and loses | Not measured                |
| `scroll-snap-type: none`          | Ignored                                                               | Jumps to the target at once |
| `overflow: hidden`, held          | Moves nothing, but the snap resumes when it is taken back             | Stops it                    |
| `overflow: clip`, held two frames | Stops it: there is no scroller left to play it on                     | Stops it                    |
| `display` changed for one layout  | Stops it (see below)                                                  | Stops it (see below)        |

A change undone in the same task reaches nothing in Chrome, whatever the property,
since the compositor never hears of it: only a `display` change acts that fast. It
rebuilds the box, and it costs: `display: none` starts every CSS animation and
transition inside over, `display: block` brings a scroller inside back to its top
unless what the row holds keeps its size for that layout, and WebKit (desktop, under a
synthetic wheel) then ignores the next write to the position and loses a scroller's
own position inside.

On Safari the last three rows were measured with a write following them, and a write
alone is enough, so they say nothing of their own there.

`scrollend` says little here: in Chrome a write gets one at once, with the row still
moving. A row moved by other means with its snap left running ends worse than late:
with a track animated over it, tens of pixels off any slide in Chrome, half a box off
in Safari, and it stays there. Anything that moves a row on a press has to end the snap
first.

A box given `overflow: clip` is no scroller until it is given back, and that has its
own cost: **a touch landing meanwhile starts no scroll in Safari**, even when the page
gives the scroller back on `pointerdown`, since the scroll view does not exist yet when
the finger lands. Chrome takes that swipe. Given back, the row stands where it stood
with nothing written, but for the rest of that task WebKit still starts from 0: a smooth
scroll to 0 sees nothing to do, and the row stays where it is, off any page. Ask a frame
later.

Firefox is not in this table: Playwright's synthetic wheel never leaves its row
mid-snap, so it takes real input, events posted through the OS (`CGEvent` on macOS).

## A snap stop is read late

`scroll-snap-stop: always` says a fling may not pass a snap point. Chrome honours
it, counted from where the row stands some time after the lift: until then the
fling runs its natural course, and a snap point crossed in that time stops nothing.
About 50ms on a desktop, up to 95ms on an Android phone (Chrome 159), so nothing can
be timed on it. Measured on a desktop, on a bare row of `flex` boxes 374px wide, no
framework (Chrome 159 and 161, touches through CDP):

| Where the row stands 50ms after the lift | `always`               | `normal`                 |
| ---------------------------------------- | ---------------------- | ------------------------ |
| 0.48 of the way to the next snap point   | stops on it            | runs on to the one after |
| 0.35 past it                             | stops on the one after | runs up to 3 further     |

So the stop holds a slow stroke and lets a fast one through, and what it lets
through depends on the distance left at the lift as much as on the speed: a finger
that pulls a screen in, turns back and lifts 60px short of where it started crosses
that place at 0.8 px/ms, a gentle flick. What has to hold for every stroke cannot
rest on it: the row has to end there (`data-off-row`), or be taken from its fling.
Not measured in Safari.

Reference: `isOnItsWayBackTo` in `src/layout/native_row_scroll.js`.

## Verifying without a device

Both engines can show the browser's own answers — the pan, the
`pointercancel`, the click withheld — without a phone. Only through the paths
below, though: the obvious ones hide the race.

**Chrome**: drive DevTools' touch emulator, which goes through Chrome's
gesture detector with the **mobile** configuration (8px slop):

- any of Playwright's Chromiums: its default headless shell, Chrome
  (`chromium.launch({ channel: "chrome" })`) or a headed one. The shell
  delivers the touches and flings like Chrome: a throw of 288px under the
  finger travels about 800px more once lifted, in both;
- on a CDP session, `Emulation.setEmitTouchEventsForMouse({ enabled: true,
configuration: "mobile" })`, then `Input.dispatchMouseEvent` with
  `mousePressed` / `mouseMoved` / `mouseReleased` (`buttons: 1` while down). The
  page receives real touches and pointer events of type `touch`;
- those calls are **never acknowledged**: send them without awaiting, with a
  sleep between moves (~16ms is a frame).

A tap through this path waits about 300ms for a possible double tap, under
`isMobile` too, so a press meant for a moment in a movement lands 300ms after it, at
the end of a snap. `touch-action: manipulation` on what is pressed removes the wait.

`Input.dispatchTouchEvent` — what Playwright's `touchscreen` uses — goes
through the desktop configuration instead: a 15px slop. Anything deciding at
10px wins there, and the race that loses swipes on a phone is invisible.

Where a scroll's start is decided shows only in a trace, never in the page's
events: `Tracing.start` with `input`, `cc` and `disabled-by-default-cc.debug`.
After the last `InputHandlerProxy::HandleTouchStart`, a
`WidgetInputHandlerManager::FindScrollTargetOnMainThread` is the scroller looked
up on the main thread, the gap between the two
`InputHandlerProxy::HandleGestureScrollBegin` is how long that took, and a
`delta_y` larger than one move on the first
`InputHandler::ScrollLatchedScroller` says the first step merged two moves.
Not under Playwright: its injected script puts a non-passive `touchstart`
listener on `window`, which makes every touch blocking and changes the path
being measured. Start Chrome by hand (`--headless=new
--remote-debugging-port`) and drive the page's websocket directly.

**Safari**: the iOS simulator, driven by `safaridriver`, which turns W3C touch
actions into real UIKit touches — Safari's own pan recognizers compete for
them exactly as on a phone:

- boot a simulator (`xcrun simctl boot <udid>`), start `safaridriver -p 4444`,
  and create a session with
  `{ platformName: "iOS", "safari:useSimulator": true, "safari:deviceUDID": "<udid>" }`;
- a pointer action source with `parameters: { pointerType: "touch" }`: a
  `pointerMove` with `origin: "viewport"`, a `pointerDown`, one `pointerMove`
  per frame (`duration: 16`), a `pointerUp` — then `DELETE /session/<id>/actions`,
  without which the `pointerup`, `touchend` and click are never delivered;
- the Simulator's window must be on screen, in the current Space: otherwise
  the actions are accepted and no touch arrives;
- **a native scroll hangs the actions call**, and every call after it. Treat the
  hang as the observation — "Safari took the touch" — put a timeout on every
  call, then recover with `xcrun simctl terminate <udid> com.apple.mobilesafari`
  and a restarted `safaridriver`. The page's `localStorage` does not survive
  that, so whatever must be read is read before the swipe.

A fling — the momentum a lifted finger leaves — is out of `safaridriver`'s
reach for the same reason. The Simulator turns the Mac's mouse into a finger:
system mouse events (`CGEvent`, a press, moves a frame apart, a release while
still moving fast) on the Simulator window fling Safari exactly like a thumb,
its momentum included (over 3 s: flings closer than that add up). The window
has to be on screen in the current Space: when it is not, activating the
Simulator does not bring it, and the events land in whatever window is under
the pointer — check which window is topmost at the points of the drag before
sending any, and wait for the Space to switch after activating. On screen is not
on top: behind another app's window, activating does not raise it either, System
Events does (`set frontmost to true`, then `AXRaise`), and another app can come back
over it within seconds, so raise it and check right before each gesture, and again
after any pause inside one. A tap works the same way, and reaches other elements
during momentum. What the page records is read back through a request it sends itself
(the page runs on a local server), since nothing can query it.

What to synthesize is the hand's imperfection — a gesture simulated as clean,
evenly spaced points passes forever and proves nothing: a slow start landing a
report between 6 and 9px, steep first pixels, a report that jumps. What to read:
the `touchmove`s with `cancelable` and `defaultPrevented`, the `pointercancel`,
`scrollY`, and what the gesture itself says (for a travel,
`data-drag-travel-walking` on `:root` and the slide that ends up current).

What these paths do not show: the lift of a real finger (the last reports
before `pointerup`), a real device's event timing (the order in which the
browser's cancel and the next report reach the page), a momentum tail killed by
a landing finger. Those remain device questions.

Reference: `src/layout/demos/lab/slide_container_touch_race.html` — a row of
slides that do not scroll and a row that do, for the two cases above.
