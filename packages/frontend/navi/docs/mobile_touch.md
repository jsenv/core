# What a mobile browser does with a touch

A finger is read twice: by the page, through pointer and touch events, and by the
browser, for its own answers: a pan (scrolling, the back swipe), a zoom, a tap
(the click). The browser's terms are fixed, differ between engines, and **none of
them shows with a mouse**. A gesture can pass a whole session of desktop testing
and fail one swipe in three on a phone.

Declared through `interactions`, a gesture already respects all of this. Read on
before reading a finger yourself, or when something works on desktop and not on
mobile.

The numbers are measured: Chromium 153 to 161 through the mobile touch emulator,
Safari on the iOS 26.5 simulator, Chrome on an Android phone where said. Measure
again before trusting one on a newer engine.

- [The browser decides about 8px in, and does not wait](#the-browser-decides-about-8px-in-and-does-not-wait)
- [touch-action stops at the first scroller](#touch-action-stops-at-the-first-scroller)
- [Only the start is contested](#only-the-start-is-contested)
- [A rounded clip makes the scroll wait for the main thread](#a-rounded-clip-makes-the-scroll-wait-for-the-main-thread)
- [The click is the browser's call as much as ours](#the-click-is-the-browsers-call-as-much-as-ours)
- [A tap dropped after a touch drag](#a-tap-dropped-after-a-touch-drag)
- [A tap that stops a fling](#a-tap-that-stops-a-fling)
- [A button smaller than a thumb](#a-button-smaller-than-a-thumb)
- [A finger is captured to what it touched, inside shadow trees too](#a-finger-is-captured-to-what-it-touched-inside-shadow-trees-too)
- [A finger never makes a wheel event](#a-finger-never-makes-a-wheel-event)
- [A snap keeps running after the finger](#a-snap-keeps-running-after-the-finger)
- [A snap stop is read late](#a-snap-stop-is-read-late)
- [Verifying without a device](#verifying-without-a-device)

## The browser decides about 8px in, and does not wait

Where `touch-action` allows a direction, the browser **commits the touch to its own
pan after about 8px**. From then on, refusing a `touchmove` changes nothing: the page
gets a `pointercancel` and its gesture is dead.

- **Chrome** sends no `touchmove` inside its slop (8px on mobile, 15px on a desktop
  touchscreen), only `pointermove`s. The first `touchmove` it sends IS its decision:
  refuse that one and the page keeps the whole touch. A start with `|dy| ≥ |dx|` is
  vertical.
- **Safari** sends `touchmove`s from the first pixel. Refuse any of them before about
  9px and the page keeps the touch. It does not wait for the answer to a report that
  jumps over that distance.

So **a gesture that shares a surface with the page's pan reads its intent before
8px**, measured as a distance (`Math.hypot`): per axis, a diagonal is read up to 1.4
times too late. That is why navi reads a finger at 6px.

And the touch must be refusable, which is settled when the finger lands:

- The non-passive `touchmove` listener must be there **before** the touch. Added at
  the `pointerdown`, its `preventDefault` does nothing, silently.
- On `window`, `document` and `document.body`, pass `{ passive: false }`: listeners
  there are passive by default.
- A refusal that comes after a wait (a long press turning into a carry) also needs an
  explicit `touch-action` on the element. `pan-y` works; `auto` does not.
- A touch is dispatched at the node it started on, even once that node has left the
  document. If the gesture may replace the DOM under the finger, listen on that node.

Without the listener the gesture starts, then the thumb's arc bends towards the axis
left to the page, the browser cancels the pointer, and everything snaps back under a
finger still down.

## touch-action stops at the first scroller

The `touch-action` under a finger is the intersection of the values from the touched
element up to its **nearest scroll container**, where it starts again from `auto`. So
`touch-action: pan-y` on a box that travels sideways says nothing about a scroller
inside it.

- **Chrome** pans in any direction there, even one in which nothing can scroll, and
  cancels the pointer.
- **Safari** does not pan a scroller sideways when it cannot scroll sideways.

What protects a gesture over content that scrolls is reading the intent early, not
`touch-action`. Do not repeat the box's value on the scrollers: a row scrolling
sideways inside would lose its finger scroll.

## Only the start is contested

Once a gesture has won the start, a later change of direction does not give the touch
back to the browser. What loses gestures is the first 8px.

## A rounded clip makes the scroll wait for the main thread

Chrome finds the scroller under a finger on its compositor. Where it cannot tell, it
asks the main thread, and the scroll starts only once that thread answers: the content
holds still, then catches up in one step. Two things make it ask (Chrome 155; not
measured in Safari):

- **a rounded clip on the scroller or around it**: `overflow` other than `visible`
  with a `border-radius`, or a rounded `clip-path`;
- **anything painted over the scroller**, even with `pointer-events: none`, where it
  covers it.

The wait costs what runs at the touch: under 2ms when nothing does, up to 27ms with a
render at 6× CPU. navi keeps both away from its lists and picker popups. **Wrapping a
`List` in a rounded box of your own with `overflow: hidden` brings the wait back.**

A box that stops clipping needs `min-height: 0` when it is a flex or grid item holding
the scroller, or it grows to all its items and the page scrolls instead.

## The click is the browser's call as much as ours

- **Chrome** clicks after a touch that moved up to 8px, never beyond.
- **Safari** does not click once a `touchmove` has been refused, even after 6px.
- **Two taps** in the same place give two `pointerup`, ONE `click` and no `dblclick`:
  the browser keeps the double tap for its zoom. What means "twice" counts presses
  (see [interactions.md](./interactions.md#twice-whichever-hand-it-is)).

So a gesture that reads its intent early costs the click of the taps that shake the
most.

## A tap dropped after a touch drag

On Chrome for Android, a tap that comes quickly (under about half a second) after a
drag moved by JS gets its `pointerdown` and `pointerup`, and no `click`. A wheel is
spun, a button tapped at once, and nothing happens.

Only `preventDefault()` on a **touch** event of the drag keeps the next click alive.
`touch-action` and refused pointer events change nothing. So a surface that moves under
a finger refuses `touchmove` while it is dragged, from a non-passive listener (not
`touchstart`: that would also suppress its focus).

Two theories disproven on the device: the pointer capture, and a re-render moving the
element under the tap.

Reference: `onTouchMove` in `src/control/wheel/wheel.jsx`; reductions in
`src/control/demos/lab/` (`tap_after_drag_experiment.html` and its neighbours).

## A tap that stops a fling

On Chrome for Android, a finger that lands while the page is still scrolling stops it
and gets no `click`. Over the content that is right. On a bar fixed over the page it is
not: a tab pressed there does nothing.

`FixedBar` gives that click itself. **A floating button that is not in a `FixedBar`
gets nothing.** A row scrolling inside the bar is left to the browser.

The dropped click was measured on a phone. Chrome's emulator never drops it, so a
desktop shows none of this.

## A button smaller than a thumb

A glyph of 14px sitting in a text or on a card is a target a thumb misses, and a
padding would move what is around it. `hitArea` on a `Button` extends where the
press counts and nothing else: `hitArea="8px"`, or a length per side in the order
of `margin`, to cover the count drawn beside it or to stop short of a neighbour.
Two areas that overlap go to the last one drawn.

## A finger is captured to what it touched, inside shadow trees too

A touch pointer is captured by the browser the moment it lands, and nearly every touch
sees a `gotpointercapture` nobody asked for. Reading it as "another gesture took this
press" gives up on almost every finger. In Chrome the capture goes to the deepest element,
inside shadow trees: `hasPointerCapture` on an `<input>` answers `false`.

The rest of the touch goes to that element too, **even once it has left the document**: a
page re-rendering under the finger never hears the `touchend`. What must hear the lift
listens on `event.target` from the `touchstart`.

Measured in Chromium and on an Android phone; not in Safari.

## A finger never makes a wheel event

`wheel` events come from a mouse wheel or a trackpad, never from a touch. When a gesture
works with the wheel and fails under a finger, the wheel path is not the suspect: it is
claimed on its first event, while a finger has to travel first.

## A snap keeps running after the finger

A row with `scroll-snap-type: mandatory` goes on moving for 600 to 700ms after the
finger lifts. A press outside the row gets its click meanwhile, and stopping the row from
JS depends on the engine:

| Asked of a row mid-snap           | Chrome                                   | Safari on iOS               |
| --------------------------------- | ---------------------------------------- | --------------------------- |
| Instant `scrollTo`                | Ignored: the snap overwrites it          | Stops it                    |
| Smooth `scrollTo`                 | Replaces it, but a short trip then loses | Not measured                |
| `scroll-snap-type: none`          | Ignored                                  | Jumps to the target at once |
| `overflow: hidden`, held          | Moves nothing, the snap resumes after    | Stops it                    |
| `overflow: clip`, held two frames | Stops it                                 | Stops it                    |
| `display` changed for one layout  | Stops it, at a cost (below)              | Stops it, at a cost (below) |

- A change undone in the same task reaches nothing in Chrome, except a `display` change.
  That one restarts the CSS animations inside, or sends inner scrollers back to their top,
  and WebKit then ignores the next write to the position.
- With `overflow: clip`, a touch landing meanwhile starts no scroll in Safari, and WebKit
  still reads the row at 0 until the end of the task that gives it back: write the position
  a frame later.
- `scrollend` says little: in Chrome a write gets one at once, with the row still moving.
- A row moved by other means with its snap still running ends off any slide. End the snap
  first.

Firefox cannot be measured with Playwright's synthetic wheel; it takes real OS input.

## A snap stop is read late

`scroll-snap-stop: always` says a fling may not pass a snap point. Chrome counts it from
where the row stands some time after the lift: about 50ms on a desktop, up to 95ms on an
Android phone. A snap point crossed before that stops nothing, so a fast fling gets
through. What has to hold for every stroke cannot rest on it: the row has to end there, or
be taken from its fling. Not measured in Safari.

## Verifying without a device

Both engines can show the browser's own answers without a phone, but only through the
paths below: the obvious ones hide the race.

**Chrome**: DevTools' touch emulator with the **mobile** configuration, in any of
Playwright's Chromiums:

- on a CDP session, `Emulation.setEmitTouchEventsForMouse({ enabled: true,
configuration: "mobile" })`, then `Input.dispatchMouseEvent` with `mousePressed` /
  `mouseMoved` / `mouseReleased` (`buttons: 1` while down);
- these calls are **never acknowledged**: do not await them, sleep ~16ms between moves;
- a tap waits about 300ms for a possible double tap, unless what is pressed has
  `touch-action: manipulation`.

Not `Input.dispatchTouchEvent`, which Playwright's `touchscreen` uses: its slop is 15px,
and the race that loses swipes on a phone is invisible there.

To see whether the start of a scroll waited for the main thread, trace `input`, `cc` and
`disabled-by-default-cc.debug`: a
`WidgetInputHandlerManager::FindScrollTargetOnMainThread` after the last
`InputHandlerProxy::HandleTouchStart` says it did. Drive Chrome by hand
(`--headless=new --remote-debugging-port`): Playwright's injected `touchstart` listener
changes the path being measured.

**Safari**: the iOS simulator driven by `safaridriver`, whose W3C touch actions become real
UIKit touches:

- boot a simulator (`xcrun simctl boot <udid>`), start `safaridriver -p 4444`, create a
  session with
  `{ platformName: "iOS", "safari:useSimulator": true, "safari:deviceUDID": "<udid>" }`;
- a pointer source with `parameters: { pointerType: "touch" }`: one `pointerMove` per frame
  (`duration: 16`), then `DELETE /session/<id>/actions`, without which the lift is never
  delivered;
- the Simulator's window must be on screen, in the current Space, or no touch arrives;
- **a native scroll hangs the actions call.** Read the hang as "Safari took the touch": put
  a timeout on every call, then `xcrun simctl terminate <udid> com.apple.mobilesafari` and
  restart `safaridriver`. The page's `localStorage` does not survive.

A fling is out of `safaridriver`'s reach. System mouse events (`CGEvent` on macOS) on the
Simulator window fling like a thumb. The window must be the topmost one under the pointer:
raise it (System Events: `set frontmost to true`, then `AXRaise`) and check it right before
each gesture, or the events land in another app. Leave 3s between two flings, or they add up.
The page sends what it recorded to its own local server, since nothing can query it.

**Synthesize the hand's imperfection.** Clean, evenly spaced points always pass. Send a slow
start with a report between 6 and 9px, steep first pixels, a report that jumps. Read the
`touchmove`s with `cancelable` and `defaultPrevented`, the `pointercancel`, `scrollY`, and
what the gesture itself says.

What none of this shows: the lift of a real finger, a real device's event timing, a momentum
stopped by a landing finger.

Reference: `src/layout/demos/lab/slide_container_touch_race.html`.
