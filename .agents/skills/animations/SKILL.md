---
name: animations
description: What movement is for in @jsenv/navi and how to get it right — the feelings the user must have (immediate reaction, continuity, constant pace), who owns the state while something animates, and where view transitions may and may not live. Use when adding or changing any animated behaviour (slides, wheel, list add/remove/reorder, drag).
---

# What we want, before how

Movement in a UI is not decoration: it exists to give the user three feelings.
Every technique below serves one of them — when a technique and a feeling
conflict, the feeling wins.

1. **My input was taken, right now.** Every press shows on screen while the
   finger is still down, with the same strength as the first press.
2. **Nothing teleports.** What moves continues from where it is, at a speed
   that makes sense for the distance.
3. **The interface never lies about its state.** What the code answers and
   what the animation is heading to are the same thing at every instant.

## The state is the truth, the animation catches up

A control answers about the value it is **heading to**, never about the pixels on
screen. A wheel mid-glide answers the row it is gliding to; a slide container
mid-travel answers the slide arriving. So:

- a second press is measured against the target: N quick presses land N steps away;
- code reading the state during a move never sees a half-value;
- an animation can be cut short at any moment without the state being wrong.

An animation never decides a value, it only shows it arriving.

A slide container moved by a HAND is the exception: its state waits for rest, and
what is shown follows the screen (the
[gestures skill](../gestures/SKILL.md#a-row-the-browser-scrolls)).

_Reference: `stepTarget` and `commitIfAnimating` in wheel.jsx, `pendingRollsRef`
in slide_container.jsx._

## Every press is answered at full strength

A press landing while the previous movement still plays must give **the same
sensation as the first one**. The tempting fixes all fail:

- _refusing the press_ feels stuck;
- _queuing it silently_ makes the user watch a replay of their inputs;
- _accelerating the movement a little_ feels mushy: the thing was already moving,
  and an answer one cannot tell from silence is silence.

What works depends on how the movement is driven:

- **A fixed-duration animation** cannot be re-aimed: finish what plays almost
  instantly and set off again. Finish it fast rather than cancel it, or it
  teleports. _Reference: `hurryTravel` in slide_container.jsx._
- **A spring chasing a target** kicks for free when the target moves one step
  further. Just never restart the loop on a press. _Reference: `glideTo` in
  wheel.jsx._
- **A movement the browser plays** (a snap after a finger) is taken over: it ends
  where it stands and a travel sets off from there (the
  [gestures skill](../gestures/SKILL.md#a-row-the-browser-scrolls)).

Two numbers verify it: the speed right after a mid-movement press matches the speed
after a first press, and N rapid presses settle in about the time of one press after
the last.

A container that cannot act yet (a looping window whose content has not rolled)
**queues** the presses in a list, not a single slot: three presses are three steps.

## An interrupted movement starts from where it IS

Never from where the previous one was heading. The traps:

- An animation with only a "to" keyframe starts from the _resting style_, not from
  the animation being replaced. Fetch the position on screen, **before** cancelling
  the running animation or writing the new resting value.
- Measure it with `getBoundingClientRect()`, not `getComputedStyle(el).translate`:
  between a px keyframe and a % one the computed value is a `calc()` that no simple
  parse survives.
- Measure against the **content box** of the box it moves in (subtract its
  `clientLeft`/`clientTop`). Against the border box, each interruption adds the
  border's width, and rapid back-and-forth drifts the whole track.
- An already-moving element gets `ease-out`, not `ease`, which would stall it.

## Until the target is known, keep the current size

When what comes next is still loading, its size is unknown. Do not animate towards the size of
"nothing" or of a default: the user sees two movements, often there and back, for a change that may
not exist. **Hold the size on screen, and move once, when the real target is known.**

- The current size is also the best guess: the next state usually resembles the one before it (a
  rainy day follows a rainy day).
- It holds even when the target was likely to differ: one late movement is better than an
  intermediate size that was never true.
- "Unknown" and "known to be empty" are two states, and the code must tell them apart. A boolean
  like `hasRain = Boolean(data?.rain)` merges them, and collapses the box at each load.
- "Known" includes a failure, and an answer that will never come: the box then goes to its empty size
  instead of holding forever.
- With nothing on screen before (a first display), there is no size to hold: see
  [First paint](#first-paint).

To verify, delay the answer and log the height at each frame: it is constant until the answer, then
goes one way only.

## The pace is the distance

Time scales with what is left to cover: a move interrupted a fifth of the way and
sent back takes a fifth of the time. Scale only ever shortens.

## One clock per movement

`transform` and `opacity` are animated by the compositor; `clip-path`, `height`,
`inset`, `background-position` and nearly everything else are painted by the main
thread. A movement that needs one of each in lockstep is correct only while the main
thread keeps up, and the busiest frame is the one that opens a panel, since it also
mounts its content. What the viewer gets then is not a stutter but a **different
animation**: one half plays, the other stands still.

- Redesign it so that only composited properties move: let the window's edge or a
  static ancestor's `overflow` do the cutting, or counter-translate an inner element
  rather than animating a clip.
- Where a painted property must animate alongside a composited one, say in a comment
  which case makes it necessary, and keep that case rare.
- Nothing JS reads can see this bug (see [Verifying](#verifying)).

_Reference: the slide family's cut in `layout/popup_css.js`, and its top comment._

## When the device cannot keep up

A movement arrives when and where it was asked to, with coarser steps if it must. It
never plays slower. Between a design that is better most of the time but awful in
some cases and one with no awful case, take the second.

So a movement played from JS counts time from the frames' own timestamps. A browser
saving power gives 30fps, and a clock counting 60Hz frames plays everything there at
half speed. Cap what one frame may play only at what such a screen gives a frame.

_Reference: `TRAVEL_FRAME_MAX_MS` in route_travel.jsx._

## View transitions

What the browser does to any view transition (unique names, the top layer, what
restyles the document, the two live frames, what goes blank on Android) is in
[view_transitions.md](../../../packages/frontend/navi/docs/view_transitions.md).
Read it first. What follows is what navi decides on top.

`document.startViewTransition` takes a callback that **makes the DOM change**, so only
whoever owns the change can call it:

- **A component that does not own the change never starts one**: it sees the change too
  late to capture the "before". It declares names and keyframes, and the application
  wraps its own state change. _Reference: `itemTransition` on List._
- **A component that DOES own it starts it itself.** _Reference: `beginTransition` in
  route_transition.jsx._
- **Start it with the function `ensureDocumentStartViewTransition()` returns**: it
  installs the API where missing, runs the update whatever happens, and swallows the
  rejection of a _skipped_ transition.
- **Keep the page out of it**: `:root { view-transition-name: none }`. By default the
  whole document becomes a picture, and a captured element
  [cannot be pointed at](../../../packages/frontend/navi/docs/view_transitions.md#an-element-captured-in-a-view-transition-cannot-be-pointed-at).
  **Unless the top layer is part of the movement**: it is
  [painted only through the root's picture](../../../packages/frontend/navi/docs/view_transitions.md#the-top-layer-is-painted-through-the-roots-picture).
  Then keep the root's name and pay the frozen page (_Reference: `popup_lift.js`_), or
  stand the top layer in with the real wall switched off for the same span (_Reference:
  `transition_furniture.js`_).

Before starting one:

- **The layout changes at once.** Snapshots are animated, not layout. To show the layout
  itself moving, animate the real property (WAAPI).
- **It holds the frame.** Another movement asked for in the same breath is stalled for the
  whole duration.
- **Do not transition a change nobody is looking at.**
- **Its start can restyle the whole document**: check a new rule on the root, or a new
  `::highlight()`, against
  [what makes a transition restyle the whole document](../../../packages/frontend/navi/docs/view_transitions.md#what-makes-a-transition-restyle-the-whole-document).
- **Everything in the update callback delays the first frame.** Build the state arriving and
  nothing else. The state being left is hidden, and taken down once the movement is over
  (`keepLeavingPages` in nav/route.jsx, and
  [what such a page must tolerate](../../../packages/frontend/navi/docs/route_transitions.md#the-page-being-left-stays-until-its-movement-is-over)).
  A hook that re-renders from a subscription asks `RoutePageContext`'s `isShown()` first:
  Preact renders a dirty component whatever its ancestors.
- **A name that depends on browser support is written in CSS**, never through
  `viewTransitionName` or an inline style, which cannot be put behind an `@supports`.

### Several elements in one movement: name them by role

A stylesheet reaches a captured element by its NAME and by nothing else. So when a movement
has parts to distribute (this one passes in front, that one dips behind), the role has to BE
the name, for the length of the transition.

- The name is written **before** the transition starts, when the old state is captured.
- It is written **through the render as well**, or the render inside the callback puts the
  plain name back.

### Add to the movement the browser already makes

The group's morph from the old box to the new one is the part worth keeping: setting
`animation-name` on `::view-transition-group` replaces it, and the element stops travelling.
What a style adds rides on `::view-transition-image-pair`, where a `translate` or a `scale`
composes with the morph. `z-index` on the group decides which of two crossing elements passes
in front.

A value that differs per occurrence is set on **`::view-transition`**, with
`setTransitionValue` (nav/transition_values.js). The pictures inherit from there and no element
of the document does; written on the document element, it would restyle the whole document in the
frame the old state is photographed. The one exception is a value JS has to read back: it stays on
the root, registered `inherits: false`, and is handed down with `--x: inherit` (the
`--navi-route-transition-*` of route_transition.jsx).

### What JS reads of a running transition, and what the screen shows

A composited animation is two things: the `Animation` object on the main thread, and the picture
the compositor draws. Everything JS reads describes the `Animation`. They part in these cases
(measured on Chromium 153 and WebKit 26.6, 2026-09-29):

- **A negative rate goes through `updatePlaybackRate()`.** In Chromium the `playbackRate` setter
  with a negative rate parks the picture at keyframe 0 while `currentTime` counts down. A positive
  rate is seamless either way.
- **A rate changed just before the main thread blocks jumps**, whichever way it is handed over: the
  picture keeps the old pace for the whole block, then jumps.
- **WebKit runs the browser's own `::view-transition-group` animation on the main thread**: it stops
  when the thread does.
- **Screenshots**: Chromium's show the screen, but wait for the main thread. WebKit's leave the
  `::view-transition-*` pictures out. A screencast shows the movement in both (CDP
  `Page.startScreencast`, WebKit's `page.screencast` at ~21 fps).

How far a travel visibly is, is computed from the clock THROUGH the easing curve, which sits on the
keyframes (`effect.getKeyframes()[0].easing`). _Reference: `visibleProgress` in
transition/view_transition_revert.js._

When a human reports a snap that every number says cannot happen, believe the human: the numbers
describe the `Animation`.

## What moves inside a box stays inside the box

The pictures of a transition are drawn in the top layer, side by side in a flat tree. **No `overflow`
in the document reaches them**, so something that moves further than its box is seen crossing the page.
Two ways to keep the box's edge:

- **The box IS what moves** (two pages sliding past each other): cut the box's own group,
  `::view-transition-group(name)`, with a `clip-path: inset(…)`: it reaches the pictures and the groups
  nested in it. Not with `overflow: clip`, on the group or on its image pair: Chrome then paints nothing of
  a page standing thousands of pixels down its scroll. _Reference: route_transition.jsx._
- **Things move INSIDE the box** (rows of a list): the box needs a picture of its own, and its contents
  drawn inside it, in a nested group:

  1. the box gets a `view-transition-name` and `view-transition-group: contain`;
  2. `::view-transition-group-children(name)` is told `overflow: clip`;
  3. the box's own `::view-transition-old/new` get `animation: none` and `mix-blend-mode: normal`, or it
     flickers onto itself.

  `view-transition-group: nearest` on a child is the other half: the child chooses its ancestor, for when
  the box must contain _these_ elements and not everything named inside it.

  _Reference: `itemTransition` in list.jsx (`.navi_list_transition`), demo
  `src/control/demos/12_list_demo.html`._

### Where a browser cannot nest, it must not animate

Nesting is **Chrome/Edge 140+ only**. Where a movement is only correct BECAUSE of the clipping, another
browser gets **no transition at all**: content flying across the page is worse than no animation.

**The support test belongs in the CSS, not in the JS.** Put the names inside `@supports`: nothing is named,
so nothing is captured, and the call, made unconditionally, animates nothing.

```css
@supports (view-transition-group: contain) {
  .box[data-item-transition] {
    view-transition-name: match-element; /* a name it does not have to choose */
    view-transition-class: my_box;
    view-transition-group: contain;

    [data-view-transition-name] {
      view-transition-name: attr(
        data-view-transition-name type(<custom-ident>)
      );
    }
  }
}
::view-transition-group-children(.my_box) {
  overflow: clip;
}
```

- **`match-element`** pairs old with new by the ELEMENT: for a box that is still itself across the change.
- **`attr(data-… type(<custom-ident>))`** pairs by what the attribute says: for anything whose identity is its
  data. Rows are recycled as a list scrolls, so `match-element` pairs the wrong two there.

The UA still names the root, so on a browser left out an unconditional call cross-fades the whole page. Turning
that off (`:root { view-transition-name: none }` under `@supports not`) speaks for the whole document, so it
**belongs to the application, never to a component**: navi documents it in `itemTransition`'s JSDoc.

## A movement a finger drives, when only the state has the second picture

Where the pages can be a row, they are one, and the browser moves it (the
[gestures skill](../gestures/SKILL.md)). What follows is for pages that cannot be, since a row breaks
`position: sticky` in the pages it holds: `navToHeld` in route_transition.jsx.

A swipe between two pages needs both, and a router mounts one. The way out: **the state leads and the picture
follows**. Change the state first, and hand the picture the browser kept of the "before" to the finger.

- **Scrub, do not translate.** The movement stays in CSS keyframes; the finger sets `currentTime` on the
  animations of the pseudo-elements.
- **Hold them from the first frame, in CSS** (`animation-play-state: paused` under an attribute set before the
  transition starts), not in JS when `ready` resolves: a quick swipe is over before that. Ask again for the
  animations on each move until there are some. The hold is `!important`, since the `animation` shorthand also
  writes the play state.
- **Under a finger, the hand says a distance, never a time.** It is turned into the clock through the movement's
  own curve (`scrubPictures`); scrubbed as a time, an eased movement runs ahead of the finger. Never change the
  curve halfway: that moves the picture by itself.
- **Cancelling is the same movement backwards**, over the DISTANCE and at the travel's own pace: rewound at `-1`,
  the way back collapses into the steep end of the curve and snaps. Hand the rate over with
  `updatePlaybackRate()`.
- **Put the state back UNDER the picture before dropping the picture**, or the state nobody asked for shows for
  one frame.
- **The change is a `replace`, not a `push`**: three swipes must not bury the way out under six entries.
- **What must follow the gesture is NAMED, not told**: a trait under a tab row gets its own
  `view-transition-name`.
- **A browser with no view transitions has no "before"**: read the gesture anyway and apply the change on release.
  Detect it before the polyfill is installed (it marks itself `isPolyfill`).

Traps:

- **Never wait for a frame inside the update callback**: the browser has stopped rendering until that promise
  settles, and the page hangs. Do not count microtasks either: the component that swaps the DOM says when it has.
  _Reference: `observeRouteRender` in route_render.js, `armRouteRenderWait` in route_transition.jsx._
- **A hold is not yours, it is the document's.** Starting a second transition skips the held one, and the second is
  born paused with nobody holding it: the page can no longer be touched. Release at the single place that knows a
  transition is about to start, the function `ensureDocumentStartViewTransition()` returns (`holdViewTransition` in
  start_view_transition_polyfill.js).
- **The capture frame and the frame after the pictures drop are live**
  ([view_transitions.md](../../../packages/frontend/navi/docs/view_transitions.md#two-frames-show-the-live-document)):
  doubt a flash under the press before doubting the movement.

## Which tool for which movement

| What moves                                           | Tool                        | Why                                                                   |
| ---------------------------------------------------- | --------------------------- | --------------------------------------------------------------------- |
| A track between two positions (slides)               | `element.animate()`         | Interruptible, and reports when it is over (`finished`)               |
| A wheel gliding to a row                             | rAF loop + spring           | The target moves while it plays                                       |
| Rows appearing/leaving/reordering                    | View transitions            | Nothing else animates a row that stops existing                       |
| A dragged clone                                      | `position: fixed` + popover | The top layer puts it over everything without bidding on z-index      |
| Two states only one of which can be mounted (routes) | View transition             | The picture of the "before" is the only place the second state exists |
| Pages a hand pushes along a row (RouteTravel)        | A row the browser scrolls   | Every page it crosses is mounted (the gestures skill)                 |
| A state flip (colour, opacity, frost)                | CSS transition              | Nothing to interrupt, nothing to await                                |

## First paint

Transitions and animations play on change, never on mount, and an already-open element re-rendering replays
nothing. In order of preference:

- **No transition at all**: a fixed overlay the content moves under, rather than a per-element state flip.
- **`@starting-style`**: the "from" state used _only_ the first time the element is displayed, with
  `transition-behavior: allow-discrete` when animating `display`/`overlay`. The choice whenever the from-state is a
  fixed style.
- **The reflow trick**, when the from-state depends on a layout box that only exists once shown: set
  `transition-property: none`, apply the "closed" state, force a layout read, then flip to the target state and
  restore `transition-property`. _Reference: `navi/src/layout/popover.jsx` (search
  `transitionProperty = "none"`), and the top comment of `navi/src/layout/popup_css.js`._
- **Gate on displayed, not mounted**. _Reference: `useDisplayedLayoutEffect`
  (`navi/src/utils/use_displayed_layout_effect.js`)._

## Verifying

Movement is measured, not eyeballed, once verification is asked for or has been earned (see
[.agents/instructions.md](../../instructions.md#constraints)). Drive the demo with Playwright and read the moving
property mid-travel, the pace (`element.getAnimations()[0].effect.getTiming()`), and the state attribute while the
pixels still move. "Each press is felt" is a speed spike in the samples right after the press.

Three cases need more:

- **Anything composited**, the pseudo-elements of a view transition first: the numbers describe the `Animation`, and
  the screen can play something else. Use a screencast.
- **Two properties that must agree, one composited and one painted**: every number JS reads shows them in step. In
  `page.evaluate`, trigger the movement then spin the thread for 400ms, and read the screencast frames that arrive
  during the block. A bug that shows at 300ms and vanishes with the movement slowed to 2s is this one.
- **A change that must leave a movement exactly as it was**: compare with the animations **pinned at the same time**
  (`animation.pause(); animation.currentTime = t`), then read the computed styles, the attributes on the root and the
  list of running animations, in Chrome and in WebKit. Sampled "N ms after it started", the numbers also move with how
  busy the thread was.

### A wrong frame only a phone shows

Nothing in the DOM is wrong and no desktop browser draws it. It is counted on the phone, and a zero means nothing until
the unfixed page fails on the same bench:

- **Make the control fail first.** Add what a real page has (composited rows, running animations, horizontal scrollers)
  until the defect shows nearly every time, then alternate the variants run by run.
- **A shape that never fails clears that shape only.** Ask what spares it, take that away, and see it fail.
- **Count on the frames, against the run's own last frame**: the element's box, separately its content, and the page
  around it.
- **Look at a frame that is counted before naming it**: what reads as a blank may be a movement without its fade.
- **Change one thing per variant.** What settles a cause is the variant without the suspect, not the one with a remedy.
- **Read the cause in the layers**: a layer that is new in the first frame, or has no drawn tile, is the one shown blank.

_Reference: `adb reverse` for the dev server, `adb forward tcp:<port> localabstract:chrome_devtools_remote`, then raw CDP.
`Page.startScreencast` with a small `maxWidth` gives many more frames. `Tracing.start` with
`disabled-by-default-viz.quads` gives `LayerTreeHostImpl` snapshots: `active_tree.layers` (`compositing_reason_ids`) and
`active_tiles` (`has_resource`). A variant injected as a `<style>` needs `!important`: navi's css is in
`adoptedStyleSheets`. What it found: `navi/docs/view_transitions.md`, "On Android, a captured element can be blank at
either end"._
