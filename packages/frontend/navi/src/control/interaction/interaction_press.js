/**
 * What a press can turn out to be: a swipe, a hold, or one of two taps.
 *
 * One detector for all of them, because they dispute the SAME press and something
 * has to arbitrate them in one place — read apart, a hold that drifts three pixels
 * both opens the menu and starts putting the row away. A finger lands; it leaves
 * sideways (a swipe), it stays still (a hold), it lifts at once and comes back (a
 * double click), it lifts at once and stays away (a single click).
 *
 * Naming the interactions in `interactions` rather than letting one callback read
 * the pointer is what lets this know, BEFORE the first pixel, which of them the
 * element takes. Two things depend on knowing that early:
 *
 * - **The arbitration between nested boxes.** A row swiped sideways lives inside a
 *   container that travels sideways too, and the innermost box must take the axis
 *   it walks — read from the DOM at the press, and only from there (see axesLeftBy
 *   in @jsenv/dom). The axis comes from the name (`swipe_left` and `swipe_right`
 *   say `x`), so the attribute is written at render time. Written during the
 *   gesture it would arrive too late: a browser decides what a touch may do when
 *   the touch BEGINS. Same for `touch-action` and iOS's callout below, which is
 *   why they are a stylesheet and not a line of JS in the pointerdown.
 *
 * - **The click a gesture leaves behind.** A hold ends with a `pointerup`, so the
 *   browser follows it with a `click` on whatever the finger was over — a link,
 *   and the page navigates as well as opening the menu.
 *
 * A swipe makes the element follow the finger — there is nothing to decide about
 * that — and says where it is up to, for the caller to draw the rest with:
 *
 * - `--swipe-pulled`: how far it has come, signed, in px.
 * - `--swipe-progress`: the same as a fraction of the element, signed.
 *
 * Both inherit, so anything inside the element can read them.
 * - `[data-swiping="left|right|up|down"]`: which way, while a finger holds it.
 * - `[data-swipe-past-threshold]`: letting go now would go through with it.
 *
 * WHAT is revealed behind is the caller's: navi does not know what putting a row
 * away looks like. A trail is usually a child of the swiped element sized off
 * `--swipe-pulled`, which is what makes those values reachable from CSS at all — a
 * sibling could not read them.
 *
 * A swipe is its own gesture, not the drag-to-travel of a slide container: it
 * borrows the same reader (`startDragToTravel`, whose axis lock, resistance, flick
 * and click-swallowing are exactly what a swipe needs) with its own settings, and
 * it is those settings that differ — a third of a row rather than half a
 * screen, tuned per element with `data-swipe-threshold`.
 *
 * A hold does NOT take the context menu with it. Declaring one says what a held
 * FINGER does — a finger held down being the system's own context-menu gesture,
 * which is why that one is refused for the length of the press (see
 * waitForPressHeld). A
 * right click is not that press: it comes from the other button and it is the
 * user asking for the browser's menu, so it keeps opening it. An element that
 * wants the right click to do what the hold does says so, with `contextmenu`
 * beside it.
 *
 * It DOES take the selection, and so does a swipe: nothing under either is text
 * to select, because the browser answers that same press by selecting the word
 * under the thumb and leaves it selected once its menu is gone. What never
 * answered the press keeps its text — a field, a popover, a dialog (see the
 * stylesheet below).

 * And what never answered the press does not give up the GESTURE either. A
 * popup is painted above the page while staying a DOM descendant of what it was
 * opened from, so its presses bubble through boxes they were never aimed at:
 * none of the three gestures is read from one (see isPressOnLayerOver).
 *
 * A hold CAN open a popup while the finger is still down — a menu appearing under
 * a waiting finger, which is the native gesture. navi's Popover is `popover="manual"`
 * and owns its own dismissal, so the `pointerup` that ends the press is not read as
 * an interaction outside it (the browser's light dismiss, which would close it on
 * that very event, only applies to `popover="auto"`).
 *
 * A DOUBLE CLICK IS COUNTED FROM THE POINTER, which is the whole reason it is here
 * rather than in interaction_native.js beside the browser's own events. At the
 * finger there is no `dblclick`, and there is no second `click` either: two taps
 * in the same place are a gesture the browser keeps for itself (its own zoom), so
 * it withholds them. Counting presses is the only reading that means the same
 * thing under a finger and under a mouse — one name, `double_click`, for what a
 * hand does twice, whichever hand it is.
 *
 * The rhythm is ONE window, opened by the first press and lasting
 * `data-double-click-delay`: the second press has to land inside it, and within
 * `data-double-click-slop` of the first. So a press slow enough to be a hold
 * cannot start a double click, and a hold answered on the second press takes it
 * back — the two dispute that press and the hold, being the later answer, is the
 * one that has to say so.
 *
 * `single_click` is the same window read the other way: the tap that STAYED alone,
 * said once the window has closed on it. It is what an element declares when its
 * two answers are exclusive — a plan opening on the double must not also do
 * whatever a lone tap does on the way there — and it costs that wait, which is why
 * it is a name a caller picks rather than something a declared `double_click`
 * imposes on `click`. Declaring it hands the element's click over: the click each
 * tap leaves behind is swallowed, and `single_click` is what says it happened, so
 * a control wanting its action on a lone click asks for it there
 * (`single_click: "request_action"`). A click no press made — a keyboard
 * activation — is not held: nothing can double it.
 *
 * Neither has a keyboard equivalent, since there is no key meaning "twice". An
 * element only reachable that way needs something else offering the same thing: a
 * `"keyboard:…"` shortcut, a `contextmenu`, the control's own action.
 */

import {
  dragSourceThatStoodDown,
  getScrollContainer,
  isPressDrivenClick,
  keepTouchRefusable,
  scrollRoomTowards,
  startDragToTravel,
  suppressClickAfterGesture,
  waitForPressHeld,
  waitForTap,
} from "@jsenv/dom";

import { defineInteractionDetector } from "./interaction_registry.js";
import {
  findControlRefusingWrites,
  sayControlRefusal,
  sayHeldByNetworkPolicy,
  sayRefusal,
} from "./interaction_refusal.js";
import { isPressOnLayerOver, registerPressReader } from "./press_target.js";

// The axis each swipe names, which is the whole reason they are named rather than
// counted: an element that takes a horizontal swipe has to say so in the DOM
// before it is touched.
const AXIS_BY_SWIPE_TYPE = {
  swipe_left: "x",
  swipe_right: "x",
  swipe_up: "y",
  swipe_down: "y",
};
// Which way the content goes. A drag towards positive x moves the row right, which
// is a swipe right — and, for the travel underneath, the direction that brings in
// what comes BEFORE (`travelBack`).
const SWIPE_TYPE_BY_AXIS = {
  x: { positive: "swipe_right", negative: "swipe_left" },
  y: { positive: "swipe_down", negative: "swipe_up" },
};

// How much of the element has to be pulled for letting go to go through with it. A
// FRACTION and never a distance: the same gesture must mean the same thing on a
// phone and on a wide screen. Speed answers on its own on top of this — a brief
// flick counts whatever the distance covered.
const SWIPE_THRESHOLD_DEFAULT = 0.33;
// Under the system context-menu delay, so the press is answered before the menu it
// would otherwise open.
const LONGPRESS_DELAY_DEFAULT = 450;
// Past this the finger is going somewhere: it swipes, it does not hold.
const LONGPRESS_SLOP_DEFAULT = 8;
// The window a double click is counted in, opened by the FIRST press. Under the
// hold's delay on purpose: a pause longer than the wait navi calls "held" is
// longer than one gesture.
const DOUBLE_CLICK_DELAY_DEFAULT = 400;
// How far apart the two presses may be, and how far either of them may travel
// before it is a gesture rather than a tap. A fingertip and not a pixel: between
// the two the finger leaves the glass and lands again where it means to, which is
// a wider question than the hold's slop above (has this finger stood still?).
const DOUBLE_CLICK_SLOP_DEFAULT = 30;
// How long the element takes to reach where the gesture leaves it, or to come
// back. Written into the CSS below from here: the state is cleaned up when the
// movement is over, so a duration living only in the stylesheet would be a timing
// JS has to know and cannot read reliably.
const SETTLE_DURATION_MS = 200;

// Read off the element or off any ancestor carrying it, so a whole list is tuned
// in one place and a stylesheet can read the same value.
const SWIPE_THRESHOLD_ATTRIBUTE = "data-swipe-threshold";
const LONGPRESS_DELAY_ATTRIBUTE = "data-longpress-delay";
const LONGPRESS_SLOP_ATTRIBUTE = "data-longpress-slop";
const DOUBLE_CLICK_DELAY_ATTRIBUTE = "data-double-click-delay";
const DOUBLE_CLICK_SLOP_ATTRIBUTE = "data-double-click-slop";

// Which axes this element takes a swipe on, and that it takes a hold or counts
// taps: said in the DOM at render time, for the CSS below and for the boxes above
// to read.
const SWIPE_AXES_ATTRIBUTE = "data-swipe";
// A popup's `translate` is where it is placed, written inline by the placement
// (applyNewPosition in @jsenv/dom), and an inline declaration wins over the
// rule painting the pull: the swipe is answered with nothing following it.
// Moving a popup by hand is pushing it away, which swipe_to_close.js does by
// composing a transform under the placement.
const POPUP_ELEMENT_SELECTOR = `[navi-control="popover"], [navi-control="dialog"]`;
export const LONGPRESS_ATTRIBUTE = "data-longpress";
const DOUBLE_CLICK_ATTRIBUTE = "data-double-click";

const LONGPRESS = "longpress";
// What the held finger does next, told once the hold has fired: where it goes,
// and how it leaves. Declaring either makes the hold one that follows the
// finger (see LONGPRESS_FOLLOWS_VALUE).
const LONGPRESS_MOVE = "longpress_move";
const LONGPRESS_END = "longpress_end";
// The value data-longpress wears when the hold follows the finger.
const LONGPRESS_FOLLOWS_VALUE = "follow";
const DOUBLE_CLICK = "double_click";
const SINGLE_CLICK = "single_click";

import.meta.css = /* css */ `
  /* Declared, so the browser sees a NUMBER it can interpolate and calculate with:
     what a swipe reveals behind the element is drawn from this, and an undeclared
     custom property only ever jumps from one value to the next. Both inherited,
     because what is drawn from them is drawn by a CHILD of the swiped element:
     the trail behind a row is inside the row, and a value that stopped at the
     element itself would reach 0 exactly where it is read. */
  @property --swipe-progress {
    syntax: "<number>";
    inherits: true;
    initial-value: 0;
  }
  @property --swipe-pulled {
    syntax: "<length>";
    inherits: true;
    initial-value: 0px;
  }

  /* What a touch may do on an element that takes a swipe: the axis the swipe walks
     is taken, the other is left to the page — so a row is swiped sideways and the
     list still scrolls under the same finger. */
  [data-swipe="x"] {
    touch-action: pan-y;
  }
  [data-swipe="y"] {
    touch-action: pan-x;
  }
  [data-swipe="xy"] {
    touch-action: none;
  }
  /* A hold that follows the finger owns its movement once it fired, and the
     browser has to know before the finger lands: a touch-action read after that
     is not read. Left to the page, a thumb sliding on after the hold is taken
     for a scroll, and the browser cancels the pointer in the middle of the
     gesture. After the swipe rules, so a swipe declared beside it gives way. */
  [data-longpress="${LONGPRESS_FOLLOWS_VALUE}"] {
    touch-action: none;
  }

  /* Two taps in the same place are the browser's own zoom gesture, and a browser
     holding one back holds the click back with it. Taking that gesture is also
     what removes the delay a click is kept for while the browser waits to see a
     second tap. At zero specificity, so anything else saying what a touch may do
     here wins: the swipe above, a pan-zoom surface in its own stylesheet. */
  :where([data-double-click]) {
    touch-action: manipulation;
  }

  /* iOS shows its callout (Copy / Look Up) and selects the word under the finger on
     a press held still, and does not always route that through an event that can be
     refused. Same reason as the drag sources in @jsenv/dom: it has to be true
     before the finger lands. */
  [data-longpress] {
    -webkit-touch-callout: none;
  }

  /* And nothing under any of these gestures is text to select. Each answers the
     press itself — what a finger held still means, what a finger leaving sideways
     means, what a hand doing it twice means — while the browser answers that same
     press with a selection of its own: the word under the thumb, blue, with
     handles, still there once the press is over, and under a mouse the word a
     double click lands on. The callout above is the iOS half of it; this is what
     the other engines make of the same press, said to a mouse too, which cannot
     finish a selection begun where the press is a gesture.
     Prefixed too: Safari only took the property unprefixed at 17. */
  [data-longpress],
  [data-swipe],
  [data-double-click] {
    user-select: none;
    -webkit-user-select: none;
  }
  /* Except what never answered that press: something saying its press is its own
     business, a layer OVER the element, and a field, whose caret is placed by
     dragging through its text — a door that only looks like one has no text of its
     own to place a caret in. The same list, read for the same reason, as the drag
     sources in @jsenv/dom (see DRAG_IGNORED_SELECTOR in drag_to.js). A layer a
     hold opens under the finger is not selected by that same press: the hold
     refuses the selection until the finger lifts (see waitForPressHeld).
     Given as text and not as auto: auto computes to none under a parent that is
     none, so it would give back nothing. */
  :is([data-longpress], [data-swipe], [data-double-click])
    :is(
      [data-drag-ignore],
      [popover],
      dialog:not([navi-popup-group]:not(:modal))
    ),
  :is([data-longpress], [data-swipe], [data-double-click])
    :is(input:not([data-press-only]), textarea),
  :is([data-longpress], [data-swipe], [data-double-click])
    :is([contenteditable=""], [contenteditable="true"]) {
    user-select: text;
    -webkit-user-select: text;
  }

  /* The element follows the finger. The translate property rather than a transform,
     so whatever transform the element (or its theme) already has is left alone. */
  [data-swiping="left"],
  [data-swiping="right"] {
    translate: var(--swipe-pulled) 0;
  }
  [data-swiping="up"],
  [data-swiping="down"] {
    translate: 0 var(--swipe-pulled);
  }
  /* No transition while the finger holds it — the element is where the hand put
     it — and one when the hand lets go. */
  [data-swipe-settling] {
    transition: translate ${SETTLE_DURATION_MS}ms ease-out;
  }
`;

defineInteractionDetector({
  name: "press",
  claims: (type) =>
    type in AXIS_BY_SWIPE_TYPE ||
    type === LONGPRESS ||
    type === LONGPRESS_MOVE ||
    type === LONGPRESS_END ||
    type === DOUBLE_CLICK ||
    type === SINGLE_CLICK,
  // What a swipe's answer rejects with is said here, on the row once it is back
  // (see startSwipe).
  claimsRefusals: (type) => type in AXIS_BY_SWIPE_TYPE,
  // Every one of them is "what this press turns out to be": until it turns out,
  // the press is theirs.
  disputesPress: true,
  setup: (element, trigger, { types, readConfig, isHeldByNetworkPolicy }) => {
    let axes = "";
    for (const type of types) {
      const axis = AXIS_BY_SWIPE_TYPE[type];
      if (axis && !axes.includes(axis)) {
        axes += axis;
      }
    }
    const hasLongPressMove = types.includes(LONGPRESS_MOVE);
    const hasLongPressEnd = types.includes(LONGPRESS_END);
    const holdFollowsFinger = hasLongPressMove || hasLongPressEnd;
    // A move or an end declared alone still needs the hold they follow.
    const hasLongPress = types.includes(LONGPRESS) || holdFollowsFinger;
    const hasDoubleClick = types.includes(DOUBLE_CLICK);
    const hasSingleClick = types.includes(SINGLE_CLICK);
    const countsTaps = hasDoubleClick || hasSingleClick;
    if (import.meta.dev && hasSingleClick && !hasDoubleClick) {
      console.warn(
        `interactions: "${SINGLE_CLICK}" waits for a "${DOUBLE_CLICK}" that is not declared here, so all it does is answer a click late. Declare "${DOUBLE_CLICK}" beside it, or use "click".`,
      );
    }

    const undo = [];
    const mark = (attribute, value) => {
      element.setAttribute(attribute, value);
      undo.push(() => {
        element.removeAttribute(attribute);
      });
    };
    if (axes) {
      if (import.meta.dev && element.matches(POPUP_ELEMENT_SELECTOR)) {
        warnSwipeOnPopupElement(element);
      }
      mark(SWIPE_AXES_ATTRIBUTE, axes);
      // Read by the boxes ABOVE this one: an axis swiped here is not theirs to
      // travel (see axesLeftBy).
      mark("data-travel-by-drag", axes);
      // …and nothing inside hands its leftover scroll to the page while the
      // element is being pulled.
      mark("data-drag-travel", axes);

      // A link and an image are draggable without anyone asking, and a native
      // drag IS press-and-move: the browser claims the gesture, takes the pointer
      // events with it and paints a ghost of the row the hand is trying to swipe.
      // `draggable` refuses it on the element itself, before it starts; the drag
      // of a link or a thumbnail INSIDE it is refused by the travel reading the
      // press (startDragToTravel). The cost is stated rather than worked around:
      // an element that takes a swipe cannot also be dragged out of the page,
      // because there is one gesture and it cannot mean both.
      mark("draggable", "false");

      // A touch this element may take has to be refusable before the finger
      // lands, or the browser can cancel an established swipe mid-gesture by
      // scrolling the list around it along the axis touch-action leaves free —
      // same rule, same moment as the attributes above (see keepTouchRefusable).
      element.addEventListener("touchmove", keepTouchRefusable, {
        passive: false,
      });
      undo.push(() => {
        element.removeEventListener("touchmove", keepTouchRefusable);
      });
    }
    if (hasLongPress) {
      mark(
        LONGPRESS_ATTRIBUTE,
        holdFollowsFinger ? LONGPRESS_FOLLOWS_VALUE : "",
      );
    }
    if (countsTaps) {
      mark(DOUBLE_CLICK_ATTRIBUTE, "");
    }

    // The tap a next press may pair with, and the window it is waited for in. It
    // outlives the press that made it — which is what a double click IS — so it
    // lives here rather than in the pointerdown below.
    let firstTap = null;
    let tapWindowTimeout = null;
    let tapWait = null;
    const forgetTaps = () => {
      clearTimeout(tapWindowTimeout);
      tapWindowTimeout = null;
      firstTap = null;
      tapWait?.cancel();
      tapWait = null;
    };
    undo.push(forgetTaps);
    // The window closes on a tap nothing came back for. Counted from the press
    // that opened it rather than from the tap that ends it, so what the caller
    // tunes is one rhythm and not a press plus a pause — a press slow enough to be
    // a hold therefore closes its own window on the spot, and cannot start a
    // double click.
    const openTapWindow = (pressEvent, tapEvent, delay) => {
      firstTap = {
        at: pressEvent.timeStamp,
        x: tapEvent.clientX,
        y: tapEvent.clientY,
        pointerType: tapEvent.pointerType,
      };
      if (hasSingleClick) {
        // The element's click is navi's from here: it is held for the length of
        // the window and `single_click` is what says it happened (see the top of
        // this file).
        const clickSuppressionIsOver = suppressClickAfterGesture();
        clickSuppressionIsOver();
      }
      clearTimeout(tapWindowTimeout);
      tapWindowTimeout = setTimeout(
        () => {
          tapWindowTimeout = null;
          firstTap = null;
          if (hasSingleClick) {
            trigger(SINGLE_CLICK, tapEvent, {
              pointerType: tapEvent.pointerType,
            });
          }
        },
        delay - (tapEvent.timeStamp - pressEvent.timeStamp),
      );
    };

    if (hasSingleClick) {
      // A click no press made — a keyboard activation, an `element.click()`. The
      // window exists to find out whether a second press is coming, and there is
      // no press here, so it is not held: said at once, the way the browser's own
      // click would have been.
      const onClick = (clickEvent) => {
        if (isPressDrivenClick(clickEvent)) {
          // A press's own click, swallowed by the suppression armed at its tap:
          // it never reaches here, and if it does (the suppression having already
          // been spent) the tap has said it or is about to.
          return;
        }
        trigger(SINGLE_CLICK, clickEvent, {
          pointerType: clickEvent.pointerType,
        });
      };
      element.addEventListener("click", onClick);
      undo.push(() => {
        element.removeEventListener("click", onClick);
      });
    }

    const onPointerDown = (pointerDownEvent) => {
      if (pointerDownEvent.button !== 0) {
        return;
      }
      // A press aimed at a layer over this element, merely bubbling through it
      // — the same layers the stylesheet above hands the selection back to.
      if (isPressOnLayerOver(pointerDownEvent.target, element)) {
        return;
      }
      let swipe = null;
      let press = null;
      // Set below, with the hold; a no-op until then so the swipe can call it.
      let forgetInnerLongPress = () => {};

      if (countsTaps) {
        const delay = readConfig(
          DOUBLE_CLICK_DELAY_ATTRIBUTE,
          DOUBLE_CLICK_DELAY_DEFAULT,
        );
        const slop = readConfig(
          DOUBLE_CLICK_SLOP_ATTRIBUTE,
          DOUBLE_CLICK_SLOP_DEFAULT,
        );
        // Whether this press is the second of a pair is settled HERE, when it
        // lands, and not when it is let go of: the window is about where the
        // hand went and how soon, and a second press held a little longer than
        // the window would otherwise be answered as a lone click while it is
        // still down.
        const completesTheFirstTap =
          firstTap && continuesTap(firstTap, pointerDownEvent, delay, slop);
        if (completesTheFirstTap) {
          clearTimeout(tapWindowTimeout);
          tapWindowTimeout = null;
        } else {
          forgetTaps();
        }
        tapWait = waitForTap(pointerDownEvent, {
          slop,
          onTap: (tapEvent) => {
            tapWait = null;
            if (completesTheFirstTap) {
              firstTap = null;
              // The click this second press leaves behind was already answered,
              // by the gesture the two of them made. Armed and released at once:
              // the release does not lift the suppression, it says the gesture is
              // over (see suppressClickAfterGesture).
              const clickSuppressionIsOver = suppressClickAfterGesture();
              clickSuppressionIsOver();
              trigger(DOUBLE_CLICK, tapEvent, {
                pointerType: tapEvent.pointerType,
              });
              return;
            }
            openTapWindow(pointerDownEvent, tapEvent, delay);
          },
        });
      }

      if (axes) {
        swipe = startSwipe(pointerDownEvent, {
          element,
          axes,
          types,
          trigger,
          isHeldByNetworkPolicy,
          threshold: readConfig(
            SWIPE_THRESHOLD_ATTRIBUTE,
            SWIPE_THRESHOLD_DEFAULT,
          ),
          // The axis is the definitive word on what this press is: a finger that
          // has picked one is swiping, not holding. The slop below cancels most
          // holds before this (it is the smaller distance), but a press that
          // resolves the axis without drifting — a mouse, a flick — has to be
          // taken from the wait too.
          onSwipeStart: () => {
            press?.cancel();
            press = null;
            forgetInnerLongPress();
            // …and it is not a tap either, nor the second of a pair: the press
            // has left, and what it left is a swipe.
            forgetTaps();
          },
        });
      }
      // A press on something INSIDE this element that is picked up and
      // carried is that thing's, the same nearer word as the inner hold below:
      // a finger held still on a piece is the piece's own hold when it drags
      // by holding, and when it drags by distance it has decided nothing yet
      // at the delay — a hold answered there is a hold on a piece, and a carry
      // out of the same press the moment the hand moves. A surface that pans
      // steps back from the same source at the press (see pan_zoom.js).
      if (
        hasLongPress &&
        !isPressOnDragSourceInside(pointerDownEvent, element)
      ) {
        // A hold declared INSIDE this element, on this same press: the nearer
        // one answers, the way a click is the innermost target's, and this
        // wait is given up — two sheets opening from one hold is nobody's
        // intention. Delays being equal, the inner timer was set first (the
        // press reached it first) and fires first; the inner hold arrives here
        // as its own event, bubbling, before this timer runs.
        const onInnerLongPress = (longPressEvent) => {
          if (longPressEvent.target === element || !press) {
            return;
          }
          press.cancel();
          press = null;
          forgetInnerLongPress();
          warnOnceAboutHoldTakenByInner(element, longPressEvent.target);
        };
        forgetInnerLongPress = () => {
          element.removeEventListener("longpress", onInnerLongPress);
        };
        element.addEventListener("longpress", onInnerLongPress);
        press = waitForPressHeld(pointerDownEvent, {
          delay: readConfig(LONGPRESS_DELAY_ATTRIBUTE, LONGPRESS_DELAY_DEFAULT),
          slop: readConfig(LONGPRESS_SLOP_ATTRIBUTE, LONGPRESS_SLOP_DEFAULT),
          onPressCancel: forgetInnerLongPress,
          onPressHeld: (pressEvent, { endPress }) => {
            forgetInnerLongPress();
            // The hold won the arbitration: the swipe never got the distance it
            // needed, and must not get it from whatever the finger does next. The
            // double click loses the same way — a press held this long is the
            // hold's whether it is the first of a pair or the second.
            swipe?.stop();
            swipe = null;
            forgetTaps();
            const clickSuppressionIsOver = suppressClickAfterGesture();
            const { pointerId, pointerType } = pressEvent;
            // Measured from where the press landed: the hold fired within the
            // slop of it, and a gesture reading a distance (slide left to
            // cancel) means the distance from where the finger came down.
            const pointerAt = (pointerEvent) => ({
              pointerType,
              x: pointerEvent.clientX,
              y: pointerEvent.clientY,
              dx: pointerEvent.clientX - pressEvent.clientX,
              dy: pointerEvent.clientY - pressEvent.clientY,
            });
            // Window, in capture: what the hold opened may cover the element
            // (a sheet, a backdrop), and the finger's events are then aimed at
            // that. Not thinned to the frame: the browser already sends one
            // pointermove per frame at most.
            // Followed until the finger leaves, whatever becomes of the
            // element: the gesture is the finger's, and a hold often swaps
            // what it was made on (a record button giving way to the recorder
            // bar under the thumb). So these listeners are the press's, not
            // the detector's, and outlive its teardown; what they tell goes to
            // the callbacks declared last (see trigger). Unlike a carry, which
            // ends with its element (see grabViaPointer in @jsenv/dom): there
            // is an element to move, here only a finger to report.
            const onPointerMove = (pointerMoveEvent) => {
              if (pointerMoveEvent.pointerId !== pointerId) {
                return;
              }
              trigger(
                LONGPRESS_MOVE,
                pointerMoveEvent,
                pointerAt(pointerMoveEvent),
              );
            };
            const onPointerEnd = (pointerEndEvent) => {
              if (pointerEndEvent.pointerId !== pointerId) {
                return;
              }
              window.removeEventListener("pointermove", onPointerMove, true);
              window.removeEventListener("pointerup", onPointerEnd, true);
              window.removeEventListener("pointercancel", onPointerEnd, true);
              endPress();
              clickSuppressionIsOver();
              if (hasLongPressEnd) {
                trigger(LONGPRESS_END, pointerEndEvent, {
                  ...pointerAt(pointerEndEvent),
                  // The browser took the touch for a gesture of its own: the
                  // finger did not let go on purpose.
                  cancelled: pointerEndEvent.type === "pointercancel",
                });
              }
            };
            if (hasLongPressMove) {
              window.addEventListener("pointermove", onPointerMove, true);
            }
            window.addEventListener("pointerup", onPointerEnd, true);
            window.addEventListener("pointercancel", onPointerEnd, true);
            trigger("longpress", pressEvent, {
              pointerType,
            });
          },
        });
      }
    };
    element.addEventListener("pointerdown", onPointerDown);
    undo.push(() => {
      element.removeEventListener("pointerdown", onPointerDown);
    });
    // The same reading, for a press that cannot reach the element: a bar
    // photographed by a route transition, swiped through its picture (see
    // transition_press.js).
    undo.push(registerPressReader(element, onPointerDown));

    return () => {
      for (const undoOne of undo) {
        undoOne();
      }
    };
  },
});

// Said once per element, in dev: the hold declared here can never fire while
// the one inside it is declared, and nothing else would tell — the outer one
// simply never happens. Two holds on the same pixels are usually one hold too
// many (see interactions.md); the fix is on the caller's side, so it has to be
// named there.
const holdTakenWarnedSet = new WeakSet();
const warnOnceAboutHoldTakenByInner = (element, innerElement) => {
  if (!import.meta.dev || holdTakenWarnedSet.has(element)) {
    return;
  }
  holdTakenWarnedSet.add(element);
  console.warn(
    `interactions: the "longpress" declared on this element was taken by the "longpress" declared inside it — the nearer hold wins, and this one never fires while the inner one is declared. One hold, one meaning: give the two things two gestures (a hold and a click, say), or declare the hold on one element only.`,
    element,
    innerElement,
  );
};

const warnSwipeOnPopupElement = (element) => {
  console.warn(
    `interactions: a swipe declared on a popup's own element does not move it — its translate is where the popup is placed. A popup pushed away closes with closeByDrag (Popover, SidePanel; a docked Dialog sheet does it on its own); a swipe on something it holds is declared on that element.`,
    element,
  );
};

// The stroke whose state an element wears, from the moment it forms until the
// element is back at rest. One per element, not one per stroke: a stroke
// released hands the element its way home (a settle, and the state forgotten
// once there), and a stroke forming on it before that takes it over — what the
// one before had left to do there is dropped, or its timer would wipe the new
// stroke's state with the finger still down (two flicks in a row on a bar).
const strokeByElement = new WeakMap();

const startSwipe = (
  pointerDownEvent,
  {
    element,
    axes,
    types,
    trigger,
    isHeldByNetworkPolicy,
    threshold,
    onSwipeStart,
  },
) => {
  const stroke = { settleTimeout: null };
  const ownsElement = () => strokeByElement.get(element) === stroke;
  // How each declared side that would be turned down at the release is said,
  // read where the gesture forms: a side refused is a wall from the first
  // pixel, never a row that goes out and is told afterwards it could not.
  const refusalBySide = new Map();
  let refusalSaid = false;
  const paint = ({ pulled, progress, type }) => {
    element.style.setProperty("--swipe-pulled", `${pulled}px`);
    element.style.setProperty("--swipe-progress", progress);
    element.setAttribute("data-swiping", type.slice("swipe_".length));
    element.toggleAttribute(
      "data-swipe-past-threshold",
      Math.abs(progress) >= threshold,
    );
  };
  const forget = () => {
    if (!ownsElement()) {
      return;
    }
    clearTimeout(stroke.settleTimeout);
    strokeByElement.delete(element);
    element.removeAttribute("data-swiping");
    element.removeAttribute("data-swipe-past-threshold");
    element.removeAttribute("data-swipe-settling");
    element.style.removeProperty("--swipe-pulled");
    element.style.removeProperty("--swipe-progress");
  };
  // Where the gesture leaves the element, and later back to rest. Cleaned up on a
  // timeout rather than on transitionend: a swipe let go of at the very edge has
  // nothing left to move (the pull is clamped to the element's size), and a
  // movement that does not happen reports no end.
  const settleTo = ({ pulled, progress, type }, { thenForget = true } = {}) => {
    if (!ownsElement()) {
      return;
    }
    clearTimeout(stroke.settleTimeout);
    element.setAttribute("data-swipe-settling", "");
    paint({ pulled, progress, type });
    if (thenForget) {
      stroke.settleTimeout = setTimeout(forget, SETTLE_DURATION_MS);
    }
  };

  return startDragToTravel(pointerDownEvent, {
    element,
    axes,
    commitRatio: threshold,
    onStart: ({ axis, sign, target }) => {
      const { positive, negative } = SWIPE_TYPE_BY_AXIS[axis];
      const hasPositive = types.includes(positive);
      const hasNegative = types.includes(negative);
      if (!hasPositive && !hasNegative) {
        return false;
      }
      // A scroller between the finger and the element, with room left that
      // way, has the better claim: the press scrolls it, for the whole stroke.
      // One that starts where it has nothing left that way is the swipe's.
      if (scrollRoomTowards(target, element, axis, sign)) {
        return false;
      }
      const { width, height } = element.getBoundingClientRect();
      const size = axis === "x" ? width : height;
      if (!size) {
        return false;
      }
      onSwipeStart();
      const strokeBefore = strokeByElement.get(element);
      if (strokeBefore) {
        clearTimeout(strokeBefore.settleTimeout);
      }
      strokeByElement.set(element, stroke);
      element.removeAttribute("data-swipe-settling");
      // The gate the answer goes through, and the policy over a side that
      // writes: what they would turn down at the release they turn down now.
      const controlHost = findControlRefusingWrites(element);
      for (const type of [positive, negative]) {
        if (!types.includes(type)) {
          continue;
        }
        if (controlHost) {
          refusalBySide.set(type, () => {
            sayControlRefusal(controlHost, pointerDownEvent, type);
          });
        } else if (isHeldByNetworkPolicy(type)) {
          refusalBySide.set(type, () => {
            sayHeldByNetworkPolicy(element);
          });
        }
      }
      // A side nothing is declared for is not refused, it resists: the gesture is
      // answered (something moves) while saying there is nothing that way. A
      // side declared and turned down resists the same way, and says why.
      return {
        size,
        travelBack: hasPositive && !refusalBySide.has(positive),
        travelOn: hasNegative && !refusalBySide.has(negative),
      };
    },
    onPull: ({ axis, pulled, progress }) => {
      const type = swipeTypeOf(axis, pulled);
      paint({ pulled, progress, type });
      // Said once, the first time the hand leans on it: a refusal is an
      // answer to the hand, and the hand asked the moment it pulled that way.
      const sayRefusedSide = refusalBySide.get(type);
      if (sayRefusedSide && !refusalSaid) {
        refusalSaid = true;
        sayRefusedSide();
      }
    },
    onEnd: ({ axis, pulled, size, sign, travels, event }) => {
      const type = swipeTypeOf(axis, pulled);
      const restingPlace = { pulled: 0, progress: 0, type };
      if (!travels) {
        settleTo(restingPlace);
        return;
      }
      const laidOutAtRelease = readLaidOutAt(element, axis);
      // Out, and out is where it stays for as long as the answer takes: a row that
      // comes back and leaves again says the gesture was not understood.
      settleTo(
        { pulled: sign * size, progress: sign, type },
        { thenForget: false },
      );
      const pending = trigger(type, event, {
        axis,
        sign,
        pulled,
        size,
        progress: pulled / size,
      });
      if (!pending) {
        settleTo(restingPlace);
        return;
      }
      // However it ended, the element comes back to where its layout puts it,
      // from where it is drawn. A success is the caller's to answer (a list that
      // redemands its rows, a row that leaves, a bar growing under the row to
      // where the hand left it): its render, which comes before the answer
      // settles, may have moved the element, and then it does not travel twice.
      const comeBack = () => {
        // A stroke formed on the element while the answer was awaited: the
        // element is that stroke's, and so is its way home.
        if (!ownsElement()) {
          return;
        }
        if (!element.isConnected) {
          forget();
          return;
        }
        if (element.getClientRects().length) {
          const moved = readLaidOutAt(element, axis) - laidOutAtRelease;
          if (moved > 0.5 || moved < -0.5) {
            const drawnAt = readTranslate(element, axis) - moved;
            element.removeAttribute("data-swipe-settling");
            paint({ pulled: drawnAt, progress: drawnAt / size, type });
            // A read for its side effect: the settle below starts from the
            // place painted here.
            // eslint-disable-next-line no-void
            void element.offsetWidth;
          }
        }
        settleTo(restingPlace);
      };
      pending.then(comeBack, (error) => {
        comeBack();
        // Why, once the row is back where the words point: a row coming back
        // in silence reads as a gesture not understood, and it is tried again.
        setTimeout(() => {
          sayRefusal(element, error);
        }, SETTLE_DURATION_MS);
      });
    },
    // Nothing to put back: onGiveUp only ever comes from a press that never became
    // a swipe, so nothing was painted by it.
    onGiveUp: () => {},
  });
};

// Whether the press landed on a drag source strictly inside the element — the
// element itself being one is the other arrangement, where the grab answers
// the hold (see refuseDragTo in @jsenv/dom). A source that stood down from this
// press carries nothing, so it is no reason to hold back, and the walk goes on
// above it the way a surface's does.
const isPressOnDragSourceInside = (pointerDownEvent, element) => {
  const target = pointerDownEvent.target;
  if (!target || typeof target.closest !== "function") {
    return false;
  }
  let source = target.closest("[data-drag-source]");
  if (source && source === dragSourceThatStoodDown(pointerDownEvent)) {
    source = source.parentElement?.closest("[data-drag-source]") || null;
  }
  return Boolean(source) && source !== element && element.contains(source);
};

// Whether a press landing now completes the tap before it: the same hand, soon
// enough, and near enough. Axis by axis rather than as a distance, the way every
// other slop in this family is read.
const continuesTap = (tap, pointerDownEvent, delay, slop) => {
  if (pointerDownEvent.pointerType !== tap.pointerType) {
    return false;
  }
  if (pointerDownEvent.timeStamp - tap.at >= delay) {
    return false;
  }
  const xApart = Math.abs(pointerDownEvent.clientX - tap.x);
  const yApart = Math.abs(pointerDownEvent.clientY - tap.y);
  return xApart < slop && yApart < slop;
};

const swipeTypeOf = (axis, pulled) => {
  const { positive, negative } = SWIPE_TYPE_BY_AXIS[axis];
  return pulled > 0 ? positive : negative;
};

// Where the layout puts the element along `axis`, without the translate a swipe
// draws it with, in px of the content of what scrolls it: the reader scrolling
// while an answer is asked is not the element moving.
const readLaidOutAt = (element, axis) => {
  const rect = element.getBoundingClientRect();
  const drawnAt =
    (axis === "x" ? rect.left : rect.top) - readTranslate(element, axis);
  const scroller = getScrollContainer(element);
  if (
    !scroller ||
    scroller === document.scrollingElement ||
    scroller === document.documentElement
  ) {
    return drawnAt + (axis === "x" ? window.scrollX : window.scrollY);
  }
  const scrollerRect = scroller.getBoundingClientRect();
  const contentAt =
    axis === "x"
      ? scrollerRect.left + scroller.clientLeft - scroller.scrollLeft
      : scrollerRect.top + scroller.clientTop - scroller.scrollTop;
  return drawnAt - contentAt;
};
// The translate the element is drawn with along `axis`, a running settle
// included: px at both ends of it (see the rules painting the pull), so the
// computed value is a plain length.
const readTranslate = (element, axis) => {
  const { translate } = getComputedStyle(element);
  if (translate === "none") {
    return 0;
  }
  const [x, y = "0px"] = translate.split(" ");
  return parseFloat(axis === "x" ? x : y);
};
