/**
 * A drag, and what it is FOR.
 *
 * What a hand does is always the same — pick the thing up, carry it, let go — so
 * the gesture is not what distinguishes these. What distinguishes them is the
 * outcome the caller asked for, and that is what `startDragTo` takes:
 *
 * - **move**: it stays where it was put. The element ITSELF travels and keeps the
 *   place the hand gave it.
 * - **reorder**: it takes a place in a list. A COPY travels while the original
 *   keeps its place in the layout, which is what makes the gesture possible at
 *   all — nothing else moves while the hand looks for a place, so there is a
 *   stable row of items to look between.
 * - **toss**: it is gotten rid of. The same copy, for the opposite reason: the
 *   original stays until the answer says it is really gone.
 * - **land**: it comes down ON something. Also a copy, and the closest to
 *   `reorder` — the difference is what a target IS: an item of a list is a place
 *   BETWEEN two others, whereas a square of a board is a place of its own, which
 *   may already be taken. So nothing is inserted and nothing is a no-op: the
 *   answer is "this one came down on that one", and what that means (take the
 *   place, swap the two, refuse) is the caller's. The answer says WHERE on it as
 *   well, which is all there is to say when the place is a surface — a plan, a
 *   map — with no element under the copy to name.
 * - **leave**: it is let go of AWAY from every place — off the plan it stood on,
 *   with nothing under it. Not a throw: slow and deliberate, judged after a
 *   landing was looked for and none was found. What that means is the caller's
 *   (the marker is removed, the court goes back to the row of unplaced ones).
 *
 * The caller lists which outcomes ITS element can answer, and only the machinery
 * those need runs: no copy for a move, no drop hint for something that can only be
 * thrown away, no landing looked for where nothing lands. `toss` and `leave` each
 * combine with `reorder`, with `land` and with each other (dropped on a row,
 * thrown off the screen, let go of beside the list); `leave` combines with `move`
 * as well — the element itself travels, and is either put down where it is or let
 * go of outside. `move` cannot combine with what carries a copy, and `reorder`
 * and `land` cannot both be true of one release.
 *
 * A press that would be one of the five and is NOT has its own entry:
 * `refuseDragTo` reads the same intent and tells the caller at the instant the
 * grab would have been acquired instead of starting anything — a locked object
 * that must not follow the hand, and must say so. It keeps the press where it
 * landed, except over a surface that pans, which was after it.
 *
 * `createDragToMoveGestureController` below is the layer under all of that — the
 * translation, the auto-scroll, the constraints — and stays usable on its own for
 * anything that is none of the five (a table column being dragged, a sticky
 * frontier being moved).
 */

import { getBoundingRect } from "../../position/bounding_rect.js";
import { getScrollBox, getScrollport } from "../../position/dom_coords.js";
import { createStyleController } from "../../style/style_controller.js";
import { suppressClickAfterGesture } from "../click_suppression.js";
import { readPressDown } from "../press_down.js";
import { takePress } from "../press_held.js";
import { getScrollContainer } from "../scroll/scroll_container.js";
import {
  DRAG_INTENT_THRESHOLD,
  dragAfterIntent,
  markDragSource,
  standDownFromPress,
} from "./drag_after_intent.js";
import { initDragConstraints } from "./drag_constraint.js";
import { createDragElementPositioner } from "./drag_element_positioner.js";
import {
  createDragGestureController,
  isPrimaryButtonEvent,
} from "./drag_gesture.js";
import {
  getDropTargetInfo,
  rectangleAreIntersecting,
} from "./drop_target_detection.js";
import { findPanZoomSurface } from "./pan_zoom.js";
import { applyStickyFrontiersToAutoScrollArea } from "./sticky_frontiers.js";

const dragStyleController = createStyleController("drag_to_move");

// How long the copy takes to leave the screen, and to come back. Written into the
// CSS below from here: the flight has to be waited for, and a duration living only
// in a stylesheet is a timing JS cannot read reliably.
const TOSS_DURATION_MS = 320;
// Far enough to be off any screen, in the direction the hand was going.
const TOSS_DISTANCE = 900;

const css = /* css */ `
  /* IT COSTS THE LIST NOTHING: the hint lands on the edge of a row, which for
     the last one is the very bottom of the scroll area — a line taking up room
     there would push the scrollable area a few pixels further and make a
     scrollbar appear (or hide the hint under it) exactly when one is trying to
     drop at the end. Being fixed is what avoids it: a fixed box has the
     viewport as containing block, so it is left out of the scrollable overflow
     of every ancestor and can overhang the list freely. Same for the clone it
     accompanies. */
  .navi_drop_hint {
    /* A popover, so it lands in the top layer: no z-index to bid against the
       page, and nothing it can be hidden behind. Shown BEFORE the clone, which
       is what puts the clone above it — the top layer stacks in the order
       things are shown, and the item being carried should pass over the line
       rather than under it. The UA styles for [popover] have to be undone:
       inset:0, margin:auto, a border and a background of its own. */
    position: fixed;
    inset: auto;
    top: var(--drop-hint-y);
    left: calc(var(--drop-target-left) + var(--drop-hint-margin-x, 0px));
    display: none;
    box-sizing: border-box;
    width: calc(var(--drop-target-width) - 2 * var(--drop-hint-margin-x, 0px));
    height: var(--drop-hint-size, 3px);
    margin: 0;
    padding: 0;
    color: inherit;
    background: var(--drop-hint-background-color, #4476ff);
    border: none;
    border-radius: var(--drop-hint-border-radius, 2px);
    transform: translateY(-50%);
    pointer-events: none;
    overflow: visible;
  }
  .navi_drop_hint[data-drop-edge]:popover-open {
    display: block;
  }
  .navi_drop_hint[data-drop-edge="top"] {
    --drop-hint-y: calc(
      var(--drop-target-top) - var(--drop-hint-margin-y, 0px)
    );
  }
  .navi_drop_hint[data-drop-edge="bottom"] {
    --drop-hint-y: calc(
      var(--drop-target-bottom) + var(--drop-hint-margin-y, 0px)
    );
  }
  /* Along a row the same line stands upright, in the gap beside the item and as
     tall as it. Each margin keeps its axis: --drop-hint-margin-x takes it into
     the gap, --drop-hint-margin-y shortens it. */
  .navi_drop_hint[data-drop-edge="left"],
  .navi_drop_hint[data-drop-edge="right"] {
    top: calc(var(--drop-target-top) + var(--drop-hint-margin-y, 0px));
    left: var(--drop-hint-x);
    width: var(--drop-hint-size, 3px);
    height: calc(
      var(--drop-target-height) - 2 * var(--drop-hint-margin-y, 0px)
    );
    transform: translateX(-50%);
  }
  .navi_drop_hint[data-drop-edge="left"] {
    --drop-hint-x: calc(
      var(--drop-target-left) - var(--drop-hint-margin-x, 0px)
    );
  }
  .navi_drop_hint[data-drop-edge="right"] {
    --drop-hint-x: calc(
      var(--drop-target-right) + var(--drop-hint-margin-x, 0px)
    );
  }
  /* A chevron at each end, pointing in: the line alone is easy to lose against
     a list of borders and separators, two arrows read as "here" at a glance
     (same idea as the table's column drop preview). They overhang the line,
     which costs nothing to a box left out of the scrollable area — and the more
     they stick out, the easier they are to spot. */
  .navi_drop_hint_cap {
    position: absolute;
    top: 50%;
    display: flex;
    color: var(--drop-hint-background-color, #4476ff);
    translate: 0 -50%;
  }
  .navi_drop_hint_cap svg {
    width: var(--drop-hint-arrow-size, 11px);
    height: var(--drop-hint-arrow-size, 11px);
  }
  .navi_drop_hint_cap[data-side="start"] {
    left: calc(-1 * var(--drop-hint-arrow-size, 11px));
    rotate: -90deg;
  }
  .navi_drop_hint_cap[data-side="end"] {
    right: calc(-1 * var(--drop-hint-arrow-size, 11px));
    rotate: 90deg;
  }
  .navi_drop_hint:is([data-drop-edge="left"], [data-drop-edge="right"])
    .navi_drop_hint_cap {
    right: auto;
    left: 50%;
    translate: -50% 0;
  }
  .navi_drop_hint:is([data-drop-edge="left"], [data-drop-edge="right"])
    .navi_drop_hint_cap[data-side="start"] {
    top: calc(-1 * var(--drop-hint-arrow-size, 11px));
    rotate: none;
  }
  .navi_drop_hint:is([data-drop-edge="left"], [data-drop-edge="right"])
    .navi_drop_hint_cap[data-side="end"] {
    top: auto;
    bottom: calc(-1 * var(--drop-hint-arrow-size, 11px));
    rotate: 180deg;
  }

  /* WHERE IT LANDS, when landing is ON a thing rather than between two: the
     place itself is lit up, because there is no gap to draw a line in. Fixed
     and in the top layer for the same reasons as the line above. */
  .navi_drop_surface {
    position: fixed;
    inset: auto;
    top: var(--drop-target-top);
    left: var(--drop-target-left);
    display: none;
    box-sizing: border-box;
    width: var(--drop-target-width);
    height: var(--drop-target-height);
    margin: 0;
    padding: 0;
    color: inherit;
    background: var(--drop-surface-background-color, rgba(68, 118, 255, 0.16));
    border: var(--drop-surface-border-width, 2px) solid
      var(--drop-surface-border-color, #4476ff);
    border-radius: var(--drop-surface-border-radius, 6px);
    pointer-events: none;
    overflow: visible;
  }
  .navi_drop_surface[data-drop-over]:popover-open {
    display: block;
  }

  /* WHO CAN START A DRAG, said in the cursor.
     A handle exists only to drag, so it shows the hand. A source does not, and
     the gesture must not claim its cursor: it drags only once the intent shows
     (a few pixels of travel, or a long press), a plain click on it stays a
     click, and it is usually something else FIRST — a link, a card one opens.
     The cursor says what the element is, and a hand insisting on the one thing
     it can also be would talk over that. So it is left alone — default, and not
     an I-beam, because dragging across the text does not select it (the gesture
     takes the pointer; see the selectstart refused in drag_gesture.js) — and
     whoever puts the drag there asks for the hand when a grab really is the
     first thing the element offers.
     An opted-out area keeps both its cursor and its selection, and never starts
     a drag (see the check in startDragTo); a popover or a dialog anchored in a
     source is one without having to say so.
     Controls inside a source keep their own cursor: cursor is inherited, and
     anything setting its own (a button's pointer) wins on itself.
     Only the resting cursor is set here: what it becomes once a drag is under
     way belongs to the gesture (see the backdrop in drag_gesture.js), the only
     thing that knows a drag actually started. */
  [data-drag-source] {
    cursor: default;
  }
  /* After the source: a handle with drag interactions of its own is its own
     source too, and is still a handle. */
  [data-drag-handle] {
    cursor: grab;
  }
  [data-drag-ignore],
  [data-self-interactions~="drag"],
  [data-self-interactions~="*"],
  [data-drag-source] [popover],
  [data-drag-source] dialog:not([navi-popup-group]:not(:modal)) {
    cursor: auto;
  }

  [navi-drag-clone-source] {
    visibility: hidden;
  }

  [navi-drag-clone-wrapper] {
    /* Also a popover (see .navi_drop_hint): in the top layer it is over the
       page whatever the page's own stacking is, and the coordinates it is
       given are viewport ones — which is what the pointer carrying it works
       in. Same UA-style reset as the hint. */
    position: fixed;
    inset: auto;
    top: var(--clone-top);
    left: var(--clone-left);
    box-sizing: border-box;
    width: var(--clone-width);
    height: var(--clone-height);
    margin: 0;
    padding: 0;
    color: inherit;
    background: transparent;
    border: none;
    /* Carries the chain down to the copy, for an item whose own radius is an
       "inherit" from the list around it. */
    border-radius: inherit;
    opacity: 0.95;
    pointer-events: none;
    /* Nothing in a copy being carried by a pointer is text to select: the
       selection belongs to the original, which is still in the page. This is the
       one place the rule is unconditional — an element that can be dragged is
       usually selectable too (a link is both), and forcing it there would take
       away a selection made from outside the element.  */
    user-select: none;
    overflow: visible;
  }

  /* On its way home and still the object: the hand can reach for it there, so
     there it takes the pointer — which it must not do at any other moment of the
     gesture, or it would hide what it is being dropped on. */
  [navi-drag-clone-wrapper][data-catchable] {
    pointer-events: auto;
  }

  /* Ce qui a été lancé continue dans la direction du geste jusqu'à sortir de
     l'écran; ce qui a été lâché dans le vide s'efface sur place (même attribut,
     sans translate). L'un comme l'autre revient par le même chemin si la
     réponse refuse. */
  [navi-drag-clone-wrapper][data-tossed] {
    transition:
      translate ${TOSS_DURATION_MS}ms ease-out,
      opacity ${TOSS_DURATION_MS}ms ease-out;
  }
  [navi-drag-clone-wrapper][data-tossed="away"] {
    opacity: 0;
  }

  /* Brought to a hand that pressed somewhere else (see handedOver): it stands
     under the finger and flies there from the element's box, on a translate the
     drag does not touch — the drag moves it with transform, so a finger moving
     meanwhile is followed while the gap closes. */
  [navi-drag-clone-wrapper][data-reaching] {
    transition: translate 0.2s ease-out;
  }
  @starting-style {
    [navi-drag-clone-wrapper][data-reaching] {
      translate: var(--clone-reach-from);
    }
  }

  [navi-drag-clone] {
    /* Where the copy sits in its wrapper is written inline on it, not here —
       see createDragClone. */
    /* Cast by the copy itself rather than by the box around it, so it takes the
       shape of the thing — a rounded row throws a rounded shadow. Its value is a
       var read on the copy, which IS the dragged element: what being carried
       looks like belongs to whoever owns the thing — a row lifted off a list
       wants this shadow, a sheet of paper leaving a board wants none, and its
       shade is a theme's business either way. */
    box-shadow: var(--drag-clone-shadow, 0 12px 28px rgba(0, 0, 0, 0.22));
    transform: scale(var(--drag-clone-scale, 1.03));
    transform-origin: var(--drag-origin);
    translate: none !important;
    transition:
      transform 0.15s cubic-bezier(0.34, 1.56, 0.64, 1),
      box-shadow 0.15s ease;
  }

  @starting-style {
    [navi-drag-clone] {
      box-shadow: none;
      transform: scale(1);
    }
  }
`;
// At module scope, not inside startDragTo: the cursor rules above say who
// can start a drag, and they have to be true BEFORE anyone drags anything.
import.meta.css = css;

// What a press must not be read from at all. `data-drag-ignore` is said by
// something whose press is its own business — a text one wants to select, a
// control that reads the pointer itself — and it means every gesture at once.
// `data-self-interactions` says a narrower thing, and says which: an element
// declaring the interactions that are ITS own, whatever it happens to sit
// inside, the rest being left to what it sits in. Only the ones naming `drag`
// take the grab away from the surface (see also DRAG_EXCLUDED_SELECTOR in
// drag_to_travel.js) — an affordance that took the click alone is one a finger
// may still pick the object up by, which is what it is for when it covers a real
// part of that object. A popover or a dialog says it without being asked: it is
// a layer OVER the surface, so a press in it is aimed at the layer — yet it
// stays a descendant of whatever it is anchored in (a callout next to a button,
// in the card that carries both), and the press bubbles through the surface as
// if it had landed on it.
// An idle PopupGroup is a closed <dialog> that is part of the page, not a layer
// over it (see @jsenv/navi's popup_group.jsx).
const DRAG_IGNORED_SELECTOR =
  '[data-drag-ignore],[data-self-interactions~="drag"],[data-self-interactions~="*"],[popover],dialog:not([navi-popup-group]:not(:modal))';

/**
 * Creates a gesture controller that moves elements via drag.
 *
 * Wraps `createDragGestureController` and adds:
 * - Element translation, on the `translate` property (or inside `transform`,
 *   see `positionProperty`), added to the translate the element already had
 * - Auto-scroll while dragging near scroll-container edges
 * - Constraints (area boundaries, obstacle elements)
 *
 * The returned controller exposes a `grab(options)` / `grabViaPointer(event, options)` method.
 * Key grab options:
 * - `element`: the element whose position drives layout calculations (constraints, auto-scroll).
 *   Sets `data-grabbed` during the drag.
 * - `referenceElement`: optional, defaults to `element`. The one whose scroll container is
 *   scrolled, and whose stickiness decides when auto-scroll may go back.
 * - `elementToMove`: optional different element to actually translate (e.g. a drag clone).
 *   If omitted, `element` is translated. The translate is read from `dragStyleController`
 *   at grab time so any pre-existing translate is accumulated rather than reset.
 *
 * Carried on `translate`, the element keeps everything else it is drawn with:
 * the element's matrix is translate, then rotate, then scale, then `transform`,
 * so the hand's translate applies outside a rotation or a scale of its own,
 * whether written as properties or inside `transform`, and lands exactly where
 * the hand is.
 *
 * @param {object} [options]
 * @param {boolean} [options.stickyFrontiers=true]
 *   Shrinks the auto-scroll area at sticky boundaries (elements with
 *   `data-drag-sticky-{left,right,top,bottom}-frontier`).
 * @param {boolean} [options.autoScroll=true]
 *   Whether the scroll container follows the element brought near its edge.
 *   `false` for a board whose places are all on screen and whose way out (a bin,
 *   a tray) lies past its edge: reaching for it would scroll the board instead.
 * @param {number} [options.autoScrollAreaPadding=0]
 *   Extra padding (px) subtracted from each edge of the auto-scroll trigger area.
 * @param {string|object|function} [options.areaConstraint="scroll"]
 *   Constrains where the element can be dragged.
 *   `"scroll"` — bounded by the full scroll area.
 *   `"scrollport"` — bounded by the visible viewport of the scroll container.
 *   `"none"` — no area constraint.
 *   `{left, top, right, bottom}` — fixed bounds (values may be functions receiving context).
 *   `function` — called each drag frame, must return a `{left,top,right,bottom}` object.
 * @param {Element} [options.obstaclesContainer]
 *   Container to look for obstacle elements in. Defaults to the scroll container.
 * @param {string} [options.obstacleAttributeName="data-drag-obstacle"]
 *   Attribute that marks obstacle elements.
 * @param {boolean} [options.showConstraintFeedbackLine=false]
 *   Renders a visual line when the pointer deviates from the element due to constraints.
 * @param {boolean} [options.showDebugMarkers=false]
 *   Renders debug markers for constraint regions.
 * @param {"translate"|"transform"} [options.positionProperty="translate"]
 *   Where the hand's translate is written. `"transform"` puts it first in the
 *   element's transform list, for a box whose `translate` property is already
 *   spoken for — the copy `startDragTo` carries, which travels on it to the
 *   hand and home. Inside `transform` it lands within a `rotate` or a `scale`
 *   property and comes out rotated and scaled (a warning says so in dev).
 * @param {"translate"|"manual"} [options.dragPositionEffect="translate"]
 *   Who puts the element where the hand is, while the hand is moving.
 *   - `"translate"`: this controller does (default), on `positionProperty`.
 *   - `"manual"`: nobody — the element stays where it was drawn, and whoever is
 *     told the gesture draws it. For a thing whose position is state.
 * @param {"commit"|"cancel"|"cancel-animated"|"manual"} [options.releasePositionEffect="commit"]
 *   Controls what happens to the translated position on release.
 *   - `"commit"`: bakes the translate into inline styles so the element stays put (default).
 *   - `"cancel"`: discards the translate so the element snaps back to its original position.
 *   - `"cancel-animated"`: same, travelling back to it over `cancelAnimationDuration`.
 *   - `"manual"`: does nothing — the caller settles it with
 *     `gestureInfo.cancelPosition()` or `gestureInfo.commitPosition()`.
 * @param {number} [options.cancelAnimationDuration=200]
 *   Duration (ms) of the way back for `"cancel-animated"`.
 * @param {string} [options.cancelAnimationEasing="ease-out"]
 *   Easing of the way back for `"cancel-animated"`.
 * @returns {object} Drag gesture controller with augmented `grab()` / `grabViaPointer()` methods.
 *
 * `gestureInfo` gains `cancelPosition()`, `commitPosition()` and
 * `cancelPositionAnimated({duration, easing})` — the last returns the `Animation`
 * playing the way back (`null` when the element was already home), so a caller
 * on `"manual"` can decide between thrown and put back, and still await the
 * landing.
 */
export const createDragToMoveGestureController = ({
  stickyFrontiers = true,
  autoScroll = true,
  autoScrollAreaPadding = 0,
  areaConstraint = "scroll",
  obstaclesContainer,
  obstacleAttributeName = "data-drag-obstacle",
  showConstraintFeedbackLine = false,
  showDebugMarkers = false,
  positionProperty = "translate",
  dragPositionEffect = "translate",
  releasePositionEffect = "commit",
  cancelAnimationDuration = 200,
  cancelAnimationEasing = "ease-out",
  ...options
} = {}) => {
  const initGrabToMoveElement = (
    dragGesture,
    { element, referenceElement, elementToMove, convertScrollablePosition },
  ) => {
    const scrollContainer = dragGesture.gestureInfo.scrollContainer;

    const direction = dragGesture.gestureInfo.direction;
    // elementImpacted is either an externally provided elementToMove (e.g. a drag clone)
    const elementImpacted = elementToMove || element;
    // elementImpacted is either an externally provided elementToMove
    // (e.g. a drag clone passed by the caller) or the element itself.
    // Capture any pre-existing translate so we can accumulate on top of it
    // rather than resetting it to zero on the first drag event.
    // Nothing is written on the element on "manual" (the caller draws it where
    // it goes), so there is nothing to accumulate on and nothing to read.
    const writesPosition = dragPositionEffect !== "manual";
    const carriesOnTranslate = positionProperty === "translate";
    const translateAtGrab =
      writesPosition && carriesOnTranslate
        ? readTranslateParts(
            dragStyleController.getUnderlyingValue(
              elementImpacted,
              "translate",
            ),
          )
        : null;
    const transformAtGrabOrNull =
      writesPosition && !carriesOnTranslate
        ? dragStyleController.getUnderlyingValue(elementImpacted, "transform")
        : null;
    // A transform that cannot be read as named parts (a complex 3D matrix)
    // comes back undefined: the drag then starts from a zero baseline.
    const transformAtGrab = transformAtGrabOrNull || {};
    const translateXAtGrab = transformAtGrab.translateX;
    const translateYAtGrab = transformAtGrab.translateY;
    if (import.meta.dev && writesPosition && !carriesOnTranslate) {
      warnAboutTransformsOutsideTransform(elementImpacted);
      if (!transformAtGrabOrNull) {
        console.warn(
          `The element being dragged has a transform that cannot be read as named parts: "${getComputedStyle(elementImpacted).transform}". The drag writes its own transform on the element, so that one is dropped while the element is held. Put it on a child element to keep it.`,
          elementImpacted,
        );
      }
    }

    const cancelPosition = () => {
      dragStyleController.clear(elementImpacted);
    };
    // Reading the property on either side of the clear is what lets this work
    // without knowing anything about the element: how it looked while held and
    // how it looks once let go are both just computed values, and the
    // animation has only to bridge the two.
    const cancelPositionAnimated = ({
      duration = cancelAnimationDuration,
      easing = cancelAnimationEasing,
    } = {}) => {
      const valueWhileHeld =
        getComputedStyle(elementImpacted)[positionProperty];
      cancelPosition();
      const valueAtRest = getComputedStyle(elementImpacted)[positionProperty];
      if (valueWhileHeld === valueAtRest) {
        return null;
      }
      // No fill: the element already sits at its resting position, the
      // animation only replays the way back to it.
      return elementImpacted.animate(
        [
          { [positionProperty]: valueWhileHeld },
          { [positionProperty]: valueAtRest },
        ],
        { duration, easing },
      );
    };
    const commitPosition = () => {
      dragStyleController.commit(elementImpacted);
    };
    dragGesture.gestureInfo.cancelPosition = cancelPosition;
    dragGesture.gestureInfo.cancelPositionAnimated = cancelPositionAnimated;
    dragGesture.gestureInfo.commitPosition = commitPosition;

    dragGesture.addReleaseCallback(() => {
      if (releasePositionEffect === "cancel") {
        cancelPosition();
      } else if (releasePositionEffect === "cancel-animated") {
        cancelPositionAnimated();
      } else if (releasePositionEffect === "commit") {
        commitPosition();
      }
      // "manual": caller handles cleanup, do nothing.
    });

    let elementWidth;
    let elementHeight;
    {
      const updateElementDimension = () => {
        const elementRect = getBoundingRect(element);
        elementWidth = elementRect.width;
        elementHeight = elementRect.height;
      };
      updateElementDimension();
      dragGesture.addBeforeDragCallback(updateElementDimension);
    }

    let scrollArea;
    {
      // Snapshot at grab time so that DOM mutations during dragging
      // (e.g. items shifting) don't change the scrollable boundary mid-drag.
      scrollArea = {
        left: 0,
        top: 0,
        right: scrollContainer.scrollWidth,
        bottom: scrollContainer.scrollHeight,
      };
    }

    let scrollport;
    let autoScrollArea;
    {
      // scrollBox is the fixed bounding rect of the scroll container viewport.
      // scrollport is recomputed before each drag event to account for scrolling.
      const scrollBox = getScrollBox(scrollContainer);
      const updateScrollportAndAutoScrollArea = () => {
        scrollport = getScrollport(scrollBox, scrollContainer);
        autoScrollArea = scrollport;
        if (stickyFrontiers) {
          autoScrollArea = applyStickyFrontiersToAutoScrollArea(
            autoScrollArea,
            {
              scrollContainer,
              direction,
              // dragGestureName,
            },
          );
        }
        if (autoScrollAreaPadding > 0) {
          autoScrollArea = {
            paddingLeft: autoScrollAreaPadding,
            paddingTop: autoScrollAreaPadding,
            paddingRight: autoScrollAreaPadding,
            paddingBottom: autoScrollAreaPadding,
            left: autoScrollArea.left + autoScrollAreaPadding,
            top: autoScrollArea.top + autoScrollAreaPadding,
            right: autoScrollArea.right - autoScrollAreaPadding,
            bottom: autoScrollArea.bottom - autoScrollAreaPadding,
          };
        }
      };
      updateScrollportAndAutoScrollArea();
      dragGesture.addBeforeDragCallback(updateScrollportAndAutoScrollArea);
    }

    // Set up dragging attribute
    element.setAttribute("data-grabbed", "");
    dragGesture.addReleaseCallback(() => {
      element.removeAttribute("data-grabbed");
    });

    // Will be used for dynamic constraints on sticky elements
    let hasCrossedScrollportLeftOnce = false;
    let hasCrossedScrollportTopOnce = false;
    const dragConstraints = initDragConstraints(dragGesture, {
      areaConstraint,
      obstaclesContainer: obstaclesContainer || scrollContainer,
      obstacleAttributeName,
      showConstraintFeedbackLine,
      showDebugMarkers,
      referenceElement,
    });
    dragGesture.addBeforeDragCallback(
      (layoutRequested, currentLayout, limitLayout, { dragEvent }) => {
        dragConstraints.applyConstraints(
          layoutRequested,
          currentLayout,
          limitLayout,
          {
            elementWidth,
            elementHeight,
            scrollArea,
            scrollport,
            hasCrossedScrollportLeftOnce,
            hasCrossedScrollportTopOnce,
            autoScrollArea,
            dragEvent,
          },
        );
      },
    );

    const dragToMove = (gestureInfo) => {
      const { isGoingDown, isGoingUp, isGoingLeft, isGoingRight, layout } =
        gestureInfo;
      const left = layout.left;
      const top = layout.top;
      const right = left + elementWidth;
      const bottom = top + elementHeight;

      auto_scroll: {
        hasCrossedScrollportLeftOnce =
          hasCrossedScrollportLeftOnce || left < scrollport.left;
        hasCrossedScrollportTopOnce =
          hasCrossedScrollportTopOnce || top < scrollport.top;
        if (!autoScroll) {
          break auto_scroll;
        }

        const getScrollMove = (axis) => {
          const isGoingPositive = axis === "x" ? isGoingRight : isGoingDown;
          if (isGoingPositive) {
            const elementEnd = axis === "x" ? right : bottom;
            const autoScrollAreaEnd =
              axis === "x" ? autoScrollArea.right : autoScrollArea.bottom;

            if (elementEnd <= autoScrollAreaEnd) {
              return 0;
            }
            const scrollAmountNeeded = elementEnd - autoScrollAreaEnd;
            return scrollAmountNeeded;
          }

          const isGoingNegative = axis === "x" ? isGoingLeft : isGoingUp;
          if (!isGoingNegative) {
            return 0;
          }

          const referenceOrEl = referenceElement || element;
          const canAutoScrollNegative =
            axis === "x"
              ? !referenceOrEl.hasAttribute("data-sticky-left") ||
                hasCrossedScrollportLeftOnce
              : !referenceOrEl.hasAttribute("data-sticky-top") ||
                hasCrossedScrollportTopOnce;
          if (!canAutoScrollNegative) {
            return 0;
          }

          const elementStart = axis === "x" ? left : top;
          const autoScrollAreaStart =
            axis === "x" ? autoScrollArea.left : autoScrollArea.top;
          if (elementStart >= autoScrollAreaStart) {
            return 0;
          }

          const scrollAmountNeeded = autoScrollAreaStart - elementStart;
          return -scrollAmountNeeded;
        };

        let scrollLeftTarget;
        let scrollTopTarget;
        if (direction.x) {
          const containerScrollLeftMove = getScrollMove("x");
          if (containerScrollLeftMove) {
            scrollLeftTarget =
              scrollContainer.scrollLeft + containerScrollLeftMove;
          }
        }
        if (direction.y) {
          const containerScrollTopMove = getScrollMove("y");
          if (containerScrollTopMove) {
            scrollTopTarget =
              scrollContainer.scrollTop + containerScrollTopMove;
          }
        }
        // now we know what to do, do it
        if (scrollLeftTarget !== undefined) {
          scrollContainer.scrollLeft = scrollLeftTarget;
        }
        if (scrollTopTarget !== undefined) {
          scrollContainer.scrollTop = scrollTopTarget;
        }
      }

      move: {
        if (dragPositionEffect === "manual") {
          // The element is drawn where it goes by whoever is being told the
          // gesture; a translate on top of that would move it twice.
          break move;
        }
        const { scrollableLeft, scrollableTop } = layout;
        const [positionedLeft, positionedTop] = convertScrollablePosition(
          scrollableLeft,
          scrollableTop,
        );
        if (carriesOnTranslate) {
          const { x, y, z } = translateAtGrab;
          const xMoved = direction.x
            ? addPixels(x, positionedLeft - dragGesture.gestureInfo.leftAtGrab)
            : x;
          const yMoved = direction.y
            ? addPixels(y, positionedTop - dragGesture.gestureInfo.topAtGrab)
            : y;
          dragStyleController.set(elementImpacted, {
            translate: z ? `${xMoved} ${yMoved} ${z}` : `${xMoved} ${yMoved}`,
          });
          break move;
        }
        // Build the transform to apply, preserving any transforms that were
        // already on the element before the grab (e.g. rotate from another
        // controller), and accumulating from the pre-grab translate baseline.
        // The translate keys are seeded HERE, before the spread, and not merely
        // assigned below: a transform object is serialized in key order, and in a
        // transform list every function transforms the frame of the ones after it.
        // A translate written after a rotate or a scale therefore travels rotated
        // and scaled — the element drifts away from the pointer, proportionally to
        // the distance covered. Dragging moves things on screen, so its translate
        // has to come first, whatever else the element carries. The spread still
        // wins on the value when the element already had a translate of its own.
        const transform = { translateX: 0, translateY: 0, ...transformAtGrab };
        if (direction.x) {
          const leftTarget = positionedLeft;
          const leftAtGrab = dragGesture.gestureInfo.leftAtGrab;
          const leftDelta = leftTarget - leftAtGrab;
          const translateX = translateXAtGrab
            ? translateXAtGrab + leftDelta
            : leftDelta;
          transform.translateX = translateX;
        }
        if (direction.y) {
          const topTarget = positionedTop;
          const topAtGrab = dragGesture.gestureInfo.topAtGrab;
          const topDelta = topTarget - topAtGrab;
          const translateY = translateYAtGrab
            ? translateYAtGrab + topDelta
            : topDelta;
          transform.translateY = translateY;
        }
        dragStyleController.set(elementImpacted, {
          transform,
        });
      }
    };
    dragGesture.addDragCallback(dragToMove);
  };

  const dragGestureController = createDragGestureController(options);
  const grab = dragGestureController.grab;
  dragGestureController.grab = ({
    element,
    referenceElement,
    elementToMove,
    // How far from `element` what moves starts, when it does not start over it
    // (a copy brought to a hand that pressed elsewhere, see handedOver). The
    // layout is then the box the hand holds, so constraints and auto-scroll
    // read what is seen; the translate is unaffected, it counts from the grab.
    grabOffset,
    event,
    ...rest
  } = {}) => {
    const scrollContainer = getScrollContainer(referenceElement || element);
    const [
      elementScrollableLeft,
      elementScrollableTop,
      convertScrollablePosition,
    ] = createDragElementPositioner(element, referenceElement, elementToMove);
    const dragGesture = grab({
      element,
      scrollContainer,
      layoutScrollableLeft: grabOffset
        ? elementScrollableLeft + grabOffset.x
        : elementScrollableLeft,
      layoutScrollableTop: grabOffset
        ? elementScrollableTop + grabOffset.y
        : elementScrollableTop,
      event,
      ...rest,
    });
    initGrabToMoveElement(dragGesture, {
      element,
      referenceElement,
      elementToMove,
      convertScrollablePosition,
    });
    return dragGesture;
  };

  return dragGestureController;
};

// The computed `translate` an element has of its own ("none", "10px",
// "10px 20px", "50% 0px 4px"), as the three parts the hand's movement is added
// to.
const readTranslateParts = (translate) => {
  if (!translate || translate === "none") {
    return { x: "0px", y: "0px", z: "" };
  }
  // Split on the spaces between the parts, not on those inside a calc().
  const parts = [];
  let part = "";
  let depth = 0;
  for (const char of translate) {
    if (char === " " && depth === 0) {
      if (part) {
        parts.push(part);
      }
      part = "";
      continue;
    }
    if (char === "(") {
      depth++;
    } else if (char === ")") {
      depth--;
    }
    part += char;
  }
  if (part) {
    parts.push(part);
  }
  const [x = "0px", y = "0px", z = ""] = parts;
  return { x, y, z };
};
// A movement in pixels added to a length: a sum when it is in pixels too, a
// calc() otherwise — a percentage is only resolved by the browser.
const addPixels = (length, pixels) => {
  if (/^-?[\d.]+(?:e-?\d+)?px$/.test(length)) {
    return `${parseFloat(length) + pixels}px`;
  }
  return `calc(${length} + ${pixels}px)`;
};

/*
 * `rotate` and `scale` set as individual properties are not part of `transform`:
 * the element's matrix is translate, then rotate, then scale, then `transform`.
 * A drag translate written in `transform` (positionProperty: "transform") lands
 * INSIDE them and comes out rotated and scaled — the element drifts away from
 * the pointer, a bit more at every pixel travelled.
 * Nothing written inside `transform` can compensate, and `getComputedStyle().transform`
 * does not show these properties, so the gesture cannot even see what is happening
 * to it: hence a warning, and the way out is to carry the decoration on a child
 * (what the drag clone of startDragTo does).
 * `translate` as an individual property is left alone — translations compose,
 * whatever their order.
 */
const warnAboutTransformsOutsideTransform = (element) => {
  const { rotate, scale } = getComputedStyle(element);
  const propertiesInTheWay = [];
  if (rotate !== "none") {
    propertiesInTheWay.push(`rotate: ${rotate}`);
  }
  if (scale !== "none") {
    propertiesInTheWay.push(`scale: ${scale}`);
  }
  if (propertiesInTheWay.length === 0) {
    return;
  }
  console.warn(
    `The element being dragged has ${propertiesInTheWay.join(" and ")} set as CSS ${propertiesInTheWay.length === 1 ? "property" : "properties"}, which applies outside "transform" and will distort the drag: the element will not follow the pointer. Put the rotation/scale on a child element, or express it inside "transform".`,
    element,
  );
};

/**
 * Starts a drag, for one or more of the outcomes listed.
 *
 * @param {PointerEvent} event The `pointerdown` that may become a drag.
 * @param {("move"|"reorder"|"toss"|"land"|"leave")[]} effects
 *   What letting go of this element can mean, and only what is listed is ever
 *   answered. `reorder`, `toss` and `land` carry a copy; `move` carries the
 *   element itself, and `leave` goes with either. Asking for `move` beside any of
 *   the three that carry a copy is asking one release to mean two things, and so
 *   is asking for `reorder` and `land`. A gesture taken away mid-air
 *   (`gestureInfo.cancelled`) means none of them, and what it carried goes back.
 * @param {object} [options]
 * @param {Element} [options.draggedElement=event.currentTarget]
 * @param {(detail: {gestureInfo: object, x: number, y: number}) => void} [options.onMoving]
 *   It is BEING moved: told on every frame of the gesture, with where it is now
 *   from the grab — the numbers `onMove` ends with, said all along. Declaring it
 *   says the position is the caller's: nothing here translates the element, so a
 *   thing drawn from state stays exactly where the caller draws it (a disc that
 *   may never leave its course), and there is nothing to hand over at the
 *   release. Told, not asked: what comes back is not waited on. Only on the move
 *   path — a copy is what travels for `reorder`/`land`/`toss`, and the original
 *   is not going anywhere to be told about.
 * @param {(detail: {gestureInfo: object, copy: Element, x: number, y: number, rect: DOMRect, toId: string|null|undefined}) => void} [options.onCarrying]
 *   The copy is being carried: told on every frame of a `reorder`, `land` or
 *   `toss` (and of a `leave` that carries a copy), with where the copy is and
 *   the place a release would take it to — what drawing something that
 *   follows the copy needs, and what `onMoving` is for the element itself.
 *   `rect` is the copy's box and `x`/`y` its centre, in the viewport, the point
 *   places are found at. `toId` is what the answer would get: for `land` the
 *   place it would come down on, for `reorder` the item it would go before
 *   (`null` at the end), `undefined` over no place. `copy` is the copy itself
 *   (`[navi-drag-clone]`), for what is written on it as it goes — the time it
 *   would land at. The same copy is handed to `onDragStart`, as its second
 *   argument's `copy`. Told, not asked: what comes back is not waited on.
 * @param {(detail: {gestureInfo: object, x: number, y: number}) => Promise|void} [options.onMove]
 *   It was put somewhere. It is left where the hand let go of it while this
 *   runs, and travels back if the promise rejects. Once it resolves the position
 *   has one owner: the caller's layout, when the caller drew the element
 *   somewhere while answering (a new `left`/`top` from state, a new `transform`,
 *   a node rebuilt), and the element's own translate otherwise, baked in — see
 *   settleMovedElement.
 * @param {(detail: {gestureInfo: object, x: number, y: number}) => Promise|void} [options.onLeave]
 *   It was let go of away from every place: beside `reorder` or `land`, away
 *   from all of their places; otherwise, out of `outsideOf`. Beside `move` the element
 *   itself is left where the hand put it while this runs, and the answer says
 *   what becomes of that position — let go of on a resolve (the caller has
 *   removed the thing, or drawn it where it goes back to), travelled home on a
 *   reject. Beside a copy, the copy fades where it was let go of and comes back
 *   if the promise rejects. Picked up and put straight back down is a cancel:
 *   it has to have gone somewhere to be away from anything.
 * @param {(detail: {outcome: "move"|"reorder"|"land"|"toss"|"leave"|null, refused: boolean, error?: any}) => void} [options.onCarryEnd]
 *   Whatever was carried is at rest: the copy gone and the original shown again,
 *   or the element settled where it stays — after the answer and the journey
 *   home a refusal takes. `refused` says the answer rejected, and `error` is what
 *   it rejected with, so it can be said on the element now that it stands where
 *   it was. Not told for a copy taken back in hand on its way home: that carry
 *   goes on, and its own end is told. Told, not asked.
 * @param {(detail: {gestureInfo: object, x: number, y: number, outcome: "move"|"reorder"|"land"|"toss"|"leave"|null}) => void} [options.onRelease]
 *   The hand let go — the mirror of `onDragStart`, and the one thing that is told
 *   whatever the release meant, a cancelled gesture included. `outcome` is what
 *   the release means, `null` when it means nothing; the answer to it runs after,
 *   so what is set up at the grab can be taken down here without waiting for it.
 *   Told, not asked: what comes back is not waited on.
 * @param {Element} [options.outsideOf] The box a `leave` is outside of, when
 *   nothing is a place. Left out, what can be seen of the scroll container.
 *   Judged on the carried box no longer overlapping it — not on the pointer,
 *   which is still well inside the frame when a small thing has just left it.
 * @param {Element} [options.containerElement=draggedElement.parentElement]
 *   Where the places are looked for with `itemSelector`, and where the drop hint
 *   is drawn. The parent covers a list and a board, whose items are siblings of
 *   what is carried; anything else has to be said — a palette beside the surface
 *   it fills, a piece drawn INSIDE the place it can be put back on.
 * @param {string} [options.itemSelector] What matches the items of the list.
 *   For a reorder, a match inside another match is an item of a list nested
 *   in it, and not a place. Left out, nothing is a place: no hint is drawn and
 *   no landing can be answered, which is what a drag that only ever throws the
 *   thing away asks for.
 * @param {"column"|"row"|"wrap"} [options.itemFlow] How the items of a
 *   reordered list are laid out: one under the other, side by side on one line,
 *   or side by side over as many lines as it takes (inline-blocks, a flex-wrap,
 *   a grid). A row runs in the writing direction of `containerElement`. It
 *   decides which side of an item the copy is read on and where the hint is
 *   drawn. Left out, it is read from where the items stand (see readItemFlow).
 * @param {function} [options.getItemId] `getItemId(element) → id`. An id rather
 *   than a DOM index, because the two do not match: a list draws fewer rows than
 *   it has, a search reorders them, and the structure may have holes.
 * @param {function} [options.onReorder]
 *   `onReorder(fromId, toId, syncCloneWithDropTarget, { ownToId })` — see its
 *   own note below.
 * @param {() => boolean} [options.isAnswerOut]
 *   Whether the caller still waits on an earlier `onReorder` or `onLand` of this
 *   same carry, its copy taken back in hand meanwhile. Let go of where the element
 *   stands, the copy is then reported too: that answer may be about to move the
 *   element.
 * @param {(detail: {gestureInfo: object}) => Promise|void} [options.onToss]
 *   It was thrown away. The copy leaves the screen while this runs and comes back
 *   if the promise rejects, because the thing still exists and the screen has to
 *   say so.
 * @param {(detail: {fromId: string, toId: string, x: number, y: number, width: number, height: number, syncCloneWithDropTarget: Function}, options: {onOwnPlace: boolean, findPlaceAgain: Function}) => Promise|void} [options.onLand]
 *   It came down on the element `toId` names, never null: nothing under the
 *   copy is a cancelled release. `x`/`y`/`width`/`height` say WHERE on it, which
 *   is the whole answer when the place is a surface — a plan, a map — with no
 *   element under the copy to name. The copy is held until what comes back
 *   settles, exactly like `onReorder`. `syncCloneWithDropTarget` takes an element
 *   when the place is not the shape of what stands on it: the copy then takes
 *   THAT box instead of the target's.
 *   `onOwnPlace`: that element is the one carried, a place itself, let go of where
 *   it stands — reported only under `isAnswerOut`. `findPlaceAgain()` is for a
 *   caller that answers later: the part of the detail that says the place, as it
 *   is by then, or null when nothing is there but the element.
 * @param {number} [options.tossDistance=110] How far a throw goes, in px.
 * @param {number} [options.tossSpeed=0.45] And how fast, in px/ms. BOTH are asked
 *   for: one without the other is moving the thing while hesitating, and nothing is
 *   thrown away on a hesitation. A throw is judged before any landing; a release
 *   with no place under it is `leave`'s, not a toss — there is no speed to it.
 * @param {boolean} [options.handedOver=false]
 *   `event` is a press held on something ELSE, handed to this element: a hold
 *   opened a popup, and what the popup holds is to be carried by the finger
 *   still down (see HANDED OVER below). Nothing happens when that press has
 *   ended in the meantime.
 *
 * HANDED OVER. The press did not land on the element, and the element may not
 * have existed when it did, so the three things a press on it would have said
 * are said otherwise. Where it landed is none of the element's business (no
 * opted-out area is looked for). Whether the hand means it was proved by the
 * hold that handed it over, so the carry starts at once. And where the hand is
 * has nothing to do with where the element stands, so the copy is brought to
 * the hand — centred on the finger, flying there from the element's box —
 * rather than following it from a distance. Where it was brought then stands
 * for the element's own place: over whatever the finger happened to be on, so
 * nothing counts as under it until the hand has taken it further than
 * `threshold`, and a release before that is a hand that changed its mind. The
 * pointer is taken on the element, away from what the finger first touched.
 * Only a copy can be brought
 * like that: `move` carries the element itself, which would leave its place
 * just by being handed a press, and is not started.
 *
 * Everything else is forwarded to `createDragToMoveGestureController`
 * (`areaConstraint`, `autoScroll`, `autoScrollAreaPadding`, `direction`…) and to `dragAfterIntent`
 * (`threshold`, `longPress`, `longPressDelay`, `longPressSlop`, `onPressStart`,
 * `onPressCancel`, `onPress`).
 *
 * About `onReorder`:
 * - `fromId`: id of the item that moved.
 * - `toId`: id of the item to insert before, or `null` to append at the end.
 * - `syncCloneWithDropTarget`: call it synchronously inside a
 *   `document.startViewTransition` callback, next to the DOM mutation, so the copy
 *   is captured at its landing position.
 * - `ownToId`: the `toId` of the place the element stands at. Let go of there,
 *   nothing changes: the two are the same only under `isAnswerOut`.
 * The gesture holds its copy until what `onReorder` returns settles, so returning
 * the transition is what makes the landing continuous.
 */
export const startDragTo = (
  event,
  effects,
  { draggedElement = event.currentTarget, ...options } = {},
) => {
  // An area that opted out of dragging (a text one wants to select, a control that
  // owns the gesture, a callout): the press there is none of our business. A
  // press handed over landed outside the element by construction.
  if (!options.handedOver && isPressIgnored(event.target, draggedElement)) {
    return undefined;
  }
  // A secondary button (right click and friends) is a context menu, not a grab.
  if (!isPrimaryButtonEvent(event)) {
    return undefined;
  }
  const canMove = effects.includes("move");
  const canReorder = effects.includes("reorder");
  const canToss = effects.includes("toss");
  const canLand = effects.includes("land");
  const canLeave = effects.includes("leave");
  // A `leave` on its own carries a copy too: nothing keeps the element where it
  // was put, so the original stays until the answer says it is gone — unless
  // `onMoving` says the caller is the one drawing it, which keeps it as surely as
  // a `move` would.
  const keepsTheElement = canMove || Boolean(options.onMoving);
  if (canReorder || canToss || canLand || (canLeave && !keepsTheElement)) {
    if (import.meta.dev && options.onMoving) {
      console.warn(
        `startDragTo: "onMoving" tells the element itself being carried, and "reorder"/"toss"/"land" carry a copy while the original stays where it is. Ignoring "onMoving".`,
      );
    }
    if (import.meta.dev && canMove) {
      console.warn(
        `startDragTo: "move" and "reorder"/"toss"/"land" cannot both answer one release — one keeps the element where it was put, the others carry a copy and put the original back. Ignoring "move".`,
      );
    }
    if (import.meta.dev && canReorder && canLand) {
      console.warn(
        `startDragTo: "reorder" and "land" cannot both answer one release — a release either takes a place between two items or comes down on one. "land" wins.`,
      );
    }
    return startDragToCarryCopy(event, {
      draggedElement,
      canReorder,
      canToss,
      canLand,
      canLeave,
      ...options,
    });
  }
  if (options.handedOver) {
    if (import.meta.dev) {
      console.warn(
        `startDragTo: a press handed over brings a copy to the hand, and "move"/"onMoving" carry the element itself — it would leave its place just by being handed the press. Nothing is carried.`,
      );
    }
    return undefined;
  }
  return startDragToMoveElement(event, {
    draggedElement,
    canMove,
    canLeave,
    ...options,
  });
};

/**
 * A press that WOULD be a drag, and is not.
 *
 * Recognized exactly as `startDragTo` recognizes it: the intent is established by
 * the same threshold — a mouse travelling a few pixels, a finger holding still,
 * or travelling those same few pixels inside a `[data-drag-on-contact]`. What
 * differs is what happens once it is established: nothing is grabbed, nothing
 * translates, and `onRefuse` is told at the instant the grab would have been
 * acquired.
 *
 * That instant is the whole point. An object that stays put under the hand and
 * says nothing reads as a screen that is broken, and the hand pulls harder; the
 * refusal has to be told where the grab would have been felt.
 *
 * WHAT IT GIVES UP, ALWAYS: the axes. Nothing is carried, so nothing is walked,
 * and everything that reads what a drag source walks to know what is left for
 * itself steps over this one (see standDownFromPress) — a swipe that starts on a
 * locked row is the swipe of the box it stands in, a drag that starts on a
 * pinned object pans the surface under it. A locked thing must not be a hole in
 * what holds it.
 *
 * WHAT IT KEEPS: the press, unless a surface that pans was after it. Over a list
 * or a page nobody else was, so the press is settled here like any gesture
 * settles one — the pointer is taken (a `longpress` on the same finger must not
 * answer afterwards), and the click the release leaves behind is swallowed:
 * something pulled and told to stay put must not also be clicked. A surface is
 * the one thing that takes it whole and in every direction, so there it is the
 * surface's and the refusal takes nothing at all: no pointer, no click, nothing
 * prevented.
 *
 * @param {PointerEvent} event The `pointerdown` that would have become a drag.
 * @param {object} [options]
 * @param {Element} [options.draggedElement=event.currentTarget]
 * @param {(detail: {event: PointerEvent}) => void} [options.onRefuse]
 *   The hand pulled and there is no drag. Told, not asked: what comes back is
 *   not waited on. There is no `gestureInfo` to go with it — no gesture was ever
 *   started — so `event` is the press it was refused from.
 *
 * Everything else is forwarded to `dragAfterIntent` (`threshold`, `longPress`,
 * `longPressDelay`, `longPressSlop`).
 */
export const refuseDragTo = (
  event,
  { draggedElement = event.currentTarget, onRefuse, ...options } = {},
) => {
  if (isPressIgnored(event.target, draggedElement)) {
    return;
  }
  if (!isPrimaryButtonEvent(event)) {
    return;
  }
  // Nothing will be carried, so no axis is walked: whatever reads a drag
  // source's axes to know what is left for itself must find none here.
  standDownFromPress(event, draggedElement);
  // And over a surface that pans, the press was never this element's to keep:
  // "this one cannot be carried" and "I want to look around" are two sentences,
  // and the hand says the second nine times out of ten — a thing that cannot be
  // taken hold of is exactly the one a finger rests on without thinking.
  const surfaceKeepsThePress = Boolean(findPanZoomSurface(draggedElement));
  if (!surfaceKeepsThePress) {
    event.preventDefault();
  }
  dragAfterIntent(
    event,
    () => {
      if (surfaceKeepsThePress) {
        // The surface is holding the hand: taking the pointer or the click from
        // it would be taking the gesture it is answering. The word is all that
        // is owed.
        onRefuse?.({ event });
        return null;
      }
      // Nothing is carried, and the press is taken all the same: taking it is
      // how a gesture says the press is settled, and another wait counting on the
      // same finger gives up (see takePress in press_held.js), even when the
      // finger landed on this very element. A `longpress` declared beside the
      // drag is answered by the grab when there is one; there must be no
      // difference when there is none.
      takePress(event, draggedElement);
      // And the click the browser fires afterwards belongs to what answered the
      // press, a refusal included: something pulled and told to stay put must not
      // also be clicked. Lifted at the release rather than with the click, which
      // comes after it (see suppressClickAfterGesture).
      const clickSuppressionIsOver = suppressClickAfterGesture();
      const endRefusal = () => {
        window.removeEventListener("pointerup", endRefusal, true);
        window.removeEventListener("pointercancel", endRefusal, true);
        if (draggedElement.hasPointerCapture(event.pointerId)) {
          draggedElement.releasePointerCapture(event.pointerId);
        }
        clickSuppressionIsOver();
      };
      window.addEventListener("pointerup", endRefusal, true);
      window.addEventListener("pointercancel", endRefusal, true);
      onRefuse?.({ event });
      // Nothing to hold: a falsy gesture is how dragAfterIntent is told there is
      // none.
      return null;
    },
    options,
  );
};

/**
 * The element ITSELF is carried, and keeps the place the hand gave it — or is let
 * go of away from it, when it can `leave`.
 *
 * No copy, unlike the others: what is being moved is the thing and not a
 * stand-in for it, so there is nothing to put back and nothing to reveal. What a
 * release means is read by resolveDropMeaning, as it is for a copy.
 */
const startDragToMoveElement = (
  event,
  {
    draggedElement,
    canMove,
    canLeave,
    onMoving,
    onMove,
    onLeave,
    onRelease,
    onCarryEnd,
    // A copy's, and nothing is copied here: taken out so it never reaches the
    // gesture below, which reads its options as its own.
    // eslint-disable-next-line no-unused-vars
    onCarrying,
    outsideOf,
    // A thing that can be let go of outside has to be able to get there. Same
    // reason and same shape as the default of the copy path below.
    areaConstraint = canLeave ? "none" : undefined,
    threshold,
    longPress,
    longPressDelay,
    longPressSlop,
    onPressStart,
    onPressCancel,
    onPress,
    ...options
  },
) => {
  event.preventDefault();
  return dragAfterIntent(
    event,
    () => {
      const gestureController = createDragToMoveGestureController({
        // Told while it happens is told to somebody who draws it: the position
        // is theirs from the first frame, so nothing here translates anything —
        // and there is nothing to settle at the release either (see below).
        dragPositionEffect: onMoving ? "manual" : "translate",
        releasePositionEffect: "manual",
        areaConstraint,
        ...options,
      });
      const dragGesture = gestureController.grabViaPointer(event, {
        element: draggedElement,
      });
      if (!dragGesture) {
        return null;
      }
      if (onMoving) {
        // Where it is now, from the grab — the same numbers `onMove` ends with,
        // said every frame instead of once. A caller adding up steps of its own
        // would drift, and would have nothing to re-read after a frame it
        // missed.
        dragGesture.addDragCallback((gestureInfo) => {
          const { xDelta, yDelta } = gestureInfo.layout;
          onMoving({ gestureInfo, x: xDelta, y: yDelta });
        });
      }
      dragGesture.addReleaseCallback(async (gestureInfo) => {
        const dropMeans = resolveDropMeaning({
          gestureInfo,
          releasedOutside: canLeave && isOutsideOf(gestureInfo, outsideOf),
          canMove,
          canLeave,
        });
        const { xDelta, yDelta } = gestureInfo.layout;
        onRelease?.({
          gestureInfo,
          x: xDelta,
          y: yDelta,
          outcome: dropMeans === "cancel" ? null : dropMeans,
        });
        if (dropMeans === "cancel") {
          // Nothing answers it: whatever the gesture translated goes home — and
          // there is nothing to take back when `onMoving` had the caller draw.
          await whenAnimationDone(gestureInfo.cancelPositionAnimated());
          onCarryEnd?.({ outcome: null, refused: false });
          return;
        }
        if (dropMeans === "leave") {
          // Left where the hand let go of it while the answer is asked — a thing
          // that snaps home with the request in flight says the gesture was not
          // understood. The answer then says what becomes of that position: let
          // go of on a resolve, since the caller has removed the thing or drawn
          // it where it goes back to; travelled home on a reject.
          try {
            await onLeave?.({ gestureInfo, x: xDelta, y: yDelta });
          } catch (error) {
            await whenAnimationDone(gestureInfo.cancelPositionAnimated());
            onCarryEnd?.({ outcome: dropMeans, refused: true, error });
            return;
          }
          gestureInfo.cancelPosition();
          onCarryEnd?.({ outcome: dropMeans, refused: false });
          return;
        }
        // Kept where the hand let go of it while the answer is asked — a thing
        // that snaps home with the request in flight says the gesture was not
        // understood — and settled once the answer is in.
        const layoutBeforeAnswer = readOwnLayout(draggedElement);
        try {
          await onMove?.({ gestureInfo, x: xDelta, y: yDelta });
        } catch (error) {
          await whenAnimationDone(gestureInfo.cancelPositionAnimated());
          onCarryEnd?.({ outcome: dropMeans, refused: true, error });
          return;
        }
        // Nothing was translated under `onMoving`, so there is nothing to keep
        // or to take back: who owns the position was settled when the gesture
        // was declared, rather than read off the element afterwards.
        if (!onMoving) {
          settleMovedElement(draggedElement, gestureInfo, layoutBeforeAnswer);
        }
        onCarryEnd?.({ outcome: dropMeans, refused: false });
      });
      return dragGesture;
    },
    {
      threshold,
      longPress,
      longPressDelay,
      longPressSlop,
      onPressStart,
      onPressCancel,
      onPress,
    },
  );
};

/**
 * Who holds the position of a moved element once the answer is in. Two owners
 * are possible and the element can only have one: the drag's own translate, for
 * a thing whose place is the hand's alone (a token on a free canvas), or the
 * caller's layout, for a thing drawn from state (a court at so many metres from
 * the place point, its `left`/`top` computed from that). Both kept, the thing
 * lands twice as far as the hand went.
 *
 * The answer does not say which, so the element is asked: drawn somewhere else
 * by the caller while the answer was given — a new `left`, a new inline
 * `transform`, a node thrown away and rebuilt — its layout holds the position
 * and the translate goes. Drawn nowhere, the translate is all there is, and it
 * is baked in. Read from the layout and never from the screen, so a page that
 * scrolled while the answer was awaited reads as nothing; and read from the
 * inline style rather than the computed one, which the translate itself is
 * part of.
 *
 * A caller that draws later than it answers (a store rendering on its own
 * schedule) has to make the answer wait for the draw: what is read here is what
 * has happened by then.
 */
const settleMovedElement = (element, gestureInfo, layoutBeforeAnswer) => {
  const layoutAfterAnswer = readOwnLayout(element);
  const drawnElsewhere =
    !layoutAfterAnswer.connected ||
    layoutAfterAnswer.offsetLeft !== layoutBeforeAnswer.offsetLeft ||
    layoutAfterAnswer.offsetTop !== layoutBeforeAnswer.offsetTop ||
    layoutAfterAnswer.transform !== layoutBeforeAnswer.transform ||
    layoutAfterAnswer.translate !== layoutBeforeAnswer.translate;
  if (drawnElsewhere) {
    gestureInfo.cancelPosition();
  } else {
    gestureInfo.commitPosition();
  }
};
const readOwnLayout = (element) => ({
  connected: element.isConnected,
  offsetLeft: element.offsetLeft,
  offsetTop: element.offsetTop,
  transform: element.style.transform,
  translate: element.style.translate,
});

// Far and fast, both at once: one without the other is moving the thing while
// hesitating, and nothing is thrown away on a hesitation — it comes back.
const TOSS_DISTANCE_TO_COMMIT = 110;
const TOSS_SPEED_TO_COMMIT = 0.45;

// What a release means, whether it carried the element itself or a copy: one
// reading, so a gesture taken away mid-air is nothing on both paths, and an
// outcome is answered only when the caller listed it.
const resolveDropMeaning = ({
  gestureInfo,
  hasDropTarget,
  releasedOutside,
  canMove,
  canReorder,
  canToss,
  canLand,
  canLeave,
  tossDistance = TOSS_DISTANCE_TO_COMMIT,
  tossSpeed = TOSS_SPEED_TO_COMMIT,
  // How far it may have been taken and still have been taken nowhere: not at
  // all for a carry that starts over its own place, the drag threshold for one
  // brought to a hand (see handedOver).
  stillWithin = 0,
}) => {
  if (gestureInfo.cancelled) {
    // Nobody let go of anything: the gesture was taken away mid-air (the
    // pointer cancelled, another gesture taking it). Where the thing happened
    // to be at that moment is not a place it was put.
    return "cancel";
  }
  if (canToss) {
    const { xDelta, yDelta } = gestureInfo.layout;
    const distance = Math.hypot(xDelta, yDelta);
    if (distance > tossDistance && gestureInfo.velocity > tossSpeed) {
      return "toss";
    }
  }
  if (hasDropTarget) {
    if (canLand) {
      return "land";
    }
    if (canReorder) {
      return "reorder";
    }
  }
  // It has to have gone somewhere to be put anywhere, or away from anything:
  // picked up and put straight back down is a hand that changed its mind.
  const { xDelta, yDelta } = gestureInfo.layout;
  if (Math.hypot(xDelta, yDelta) <= stillWithin) {
    return "cancel";
  }
  if (canLeave && releasedOutside) {
    // Let go of away from every place — off the plan and down, deliberate and
    // never a flick.
    return "leave";
  }
  if (canMove) {
    return "move";
  }
  return "cancel";
};

// Which edge of its anchor the reorder hint is drawn at, for each way the items
// can follow each other (see readItemFlow): before an item, the edge the flow
// comes in by; after the last one, the edge it leaves by.
const DROP_HINT_EDGES = {
  down: { before: "top", after: "bottom" },
  right: { before: "left", after: "right" },
  left: { before: "right", after: "left" },
};

/**
 * A COPY of the element is carried, and the original keeps its place in the
 * layout — which is what makes a reorder possible at all: nothing else moves
 * while the hand looks for a place, so there is a stable row of items to look
 * between. A landing on a place of a board is the same, and a throw uses that copy
 * for the opposite reason: the original stays until the answer says it is really
 * gone.
 */
const startDragToCarryCopy = (
  event,
  {
    draggedElement,
    canReorder,
    canToss,
    canLand,
    canLeave,
    // Something that can be thrown away, or let go of outside, has to be able to
    // LEAVE. The default of the layer below keeps what is dragged inside its
    // scroll area, which is right for a reorder (a row belongs to its list) and
    // makes a throw impossible — the copy hits the edge of the list and no
    // distance is ever covered, so no throw ever happens and no sideways movement
    // is even visible.
    // Destructured with the default here rather than written at the call below: a
    // caller passing `areaConstraint: undefined` (which is what saying nothing
    // through an options object looks like) would otherwise put the layer below
    // back on its own default and undo this.
    areaConstraint = canToss || canLeave ? "none" : undefined,
    containerElement = draggedElement.parentElement,
    itemSelector,
    itemFlow,
    getItemId,
    onReorder,
    isAnswerOut,
    onLand,
    onToss,
    onLeave,
    onRelease,
    onCarryEnd,
    onCarrying,
    outsideOf,
    tossDistance,
    tossSpeed,
    // A list runs one way and reordering walks it; a board has places all around,
    // so something landing on one of them goes wherever the hand takes it — and
    // so does something that can leave, whichever edge it leaves by.
    direction = canLand || canLeave
      ? { x: true, y: true }
      : { x: false, y: true },
    // Defaulted here rather than left to dragAfterIntent: a carry handed over
    // reads it too (see stillWithin).
    threshold = DRAG_INTENT_THRESHOLD,
    longPress,
    longPressDelay,
    longPressSlop,
    onPressStart,
    onPressCancel,
    onPress,
    handedOver,
    ...options
  },
) => {
  // An area that opted out of dragging (a text one wants to select, a control
  // that owns the gesture, a callout): the press there is none of our business.
  if (!handedOver && isPressIgnored(event.target, draggedElement)) {
    return undefined;
  }
  // A secondary button (right click and friends) is a context menu, not a grab.
  if (!isPrimaryButtonEvent(event)) {
    return undefined;
  }
  const flowSaid = resolveItemFlow(itemFlow, containerElement);
  // The container itself may be an item (a community holding its groups): it
  // is what holds this list, not an item the list is nested in.
  const isInsideAnotherItem = (item) => {
    const around = item.parentElement.closest(itemSelector);
    return (
      Boolean(around) &&
      around !== containerElement &&
      containerElement.contains(around)
    );
  };
  // Where the hand is, for a press handed over: its `pointerdown` says where it
  // WAS, before the hold and whatever the hold opened. Let go of meanwhile, it
  // is not picked up after the fact.
  const handedPointer = handedOver ? readPressDown(event) : null;
  if (handedOver && !handedPointer) {
    return undefined;
  }
  // One press, one carry — and the same carry over again when the hand comes back
  // for the copy while it is still flying home (see settleCloneBack). Nothing is
  // made twice in that case: it is the same copy, taken in hand again where it
  // had got to — by a press ON it, so never a press handed over.
  const startCarry = (
    pointerEvent,
    { cloneWrapperCaught, onCarryStart } = {},
  ) => {
    const handedTo = cloneWrapperCaught ? null : handedPointer;
    pointerEvent.preventDefault();
    return dragAfterIntent(
      pointerEvent,
      () => {
        // What the pointer would be held on left the page during the wait:
        // there is no grab (see grabViaPointer), so nothing is hidden for it.
        const heldOn = handedTo ? draggedElement : pointerEvent.target;
        if (!heldOn.isConnected) {
          return null;
        }
        // Here and nowhere else is where a press has turned into a carry — the
        // one moment both ways in (a finger held still, a mouse travelled)
        // agree on.
        onCarryStart?.();
        // From the element's centre to the finger: the copy is brought that far,
        // since the hand that pressed elsewhere has nothing to follow it from.
        const reach = handedTo
          ? measureReach(draggedElement, handedTo)
          : undefined;
        // …and has been taken nowhere until it is further from there than a
        // press travels to mean drag.
        const stillWithin = handedTo ? threshold : 0;
        const hasNotLeftHand = (gestureInfo) =>
          Boolean(handedTo) &&
          Math.hypot(gestureInfo.layout.xDelta, gestureInfo.layout.yDelta) <=
            stillWithin;
        const cloneWrapper =
          cloneWrapperCaught ||
          createDragClone(draggedElement, handedTo || pointerEvent, reach);
        if (cloneWrapperCaught) {
          liftDragClone(cloneWrapperCaught, pointerEvent);
        }
        draggedElement.setAttribute("navi-drag-clone-source", "");

        const gestureController = createDragToMoveGestureController({
          direction,
          // The wrapper's own `translate` carries its flights — to the hand
          // that pressed elsewhere, away when thrown, home when refused — and
          // nothing rotates or scales it: the hand goes in its transform.
          positionProperty: "transform",
          releasePositionEffect: "manual",
          areaConstraint,
          ...options,
          // What is held from here is the copy, and it is told with it: the
          // element itself stays where it was.
          onDragStart: options.onDragStart
            ? (gestureInfo) => {
                options.onDragStart(gestureInfo, {
                  copy: cloneWrapper.firstElementChild,
                });
              }
            : undefined,
        });
        const dragGesture = gestureController.grabViaPointer(
          pointerEvent,
          handedTo
            ? {
                element: draggedElement,
                elementToMove: cloneWrapper,
                // Counted from where the finger is now, so a release that
                // never moved it is still a hand that changed its mind.
                grabX: handedTo.clientX,
                grabY: handedTo.clientY,
                grabOffset: reach,
                // Off what the finger first touched, which the popup now
                // covers: the pointer is the carry's from here.
                pointerCaptureElement: draggedElement,
              }
            : {
                element: draggedElement,
                elementToMove: cloneWrapper,
                // Caught, it is wherever it had got to, and how far it can be
                // taken counts from there.
                grabOffset: cloneWrapperCaught
                  ? measureOffset(draggedElement, cloneWrapperCaught)
                  : undefined,
              },
        );
        // getDropTargetInfo uses gestureInfo.elementImpacted to compute the dragged rect.
        // Point it at the clone so drop detection tracks the clone's current position.
        dragGesture.gestureInfo.elementImpacted = cloneWrapper;

        // No place to land, no hint: an element that can only be thrown away has
        // nowhere to be put. What the hint LOOKS like follows what a place is here —
        // a line in the gap between two items, or the place itself lit up.
        const dropHintEl = canLand
          ? createDropSurface()
          : canReorder
            ? createDropHint()
            : null;
        if (dropHintEl) {
          // Among the places it lights up, which is where its own vars are set: the
          // shape of a drop hint is a property of the list or board it belongs to,
          // and reading it from there is inheritance rather than a hand-off. The
          // copy goes the other way (see createDragClone) — it is dressed by where
          // the thing it copies stands, which may be a palette far from here.
          containerElement.appendChild(dropHintEl);
        }
        // The hint first, the clone second: that order is what stacks them in the
        // top layer. A copy taken back in hand is already up there, and the hint
        // just went above it — shown again it returns to the top, where what the
        // hand carries belongs.
        dropHintEl?.showPopover();
        if (cloneWrapperCaught) {
          cloneWrapper.hidePopover();
        }
        cloneWrapper.showPopover();

        // currentBeforeElement: element before which the grabbed item will be inserted (null = end)
        // currentReleaseElement: the actual hovered drop target — used to snap the clone on release
        let currentBeforeElement;
        let currentReleaseElement;
        // the item the grabbed one stands before (null = last), as the list is drawn
        let ownBeforeElement;

        const clearDropHintDOM = () => {
          if (!dropHintEl) {
            return;
          }
          dropHintEl.removeAttribute("data-drop-edge");
          dropHintEl.removeAttribute("data-drop-over");
          dropHintEl.style.removeProperty("--drop-target-top");
          dropHintEl.style.removeProperty("--drop-target-bottom");
          dropHintEl.style.removeProperty("--drop-target-left");
          dropHintEl.style.removeProperty("--drop-target-right");
          dropHintEl.style.removeProperty("--drop-target-width");
          dropHintEl.style.removeProperty("--drop-target-height");
        };

        const clearDropHint = () => {
          currentBeforeElement = undefined;
          currentReleaseElement = undefined;
          clearDropHintDOM();
        };

        const findItems = () => {
          const allItems = [];
          const items = [];
          for (const el of containerElement.querySelectorAll(itemSelector)) {
            // A copy is a clone of an item, attributes included, and it lives in
            // this same parent: it matches the selector without being an item.
            // The one in hand, and those of earlier carries still waiting on
            // their answer. Excluded here rather than by stripping attributes
            // off the clone, because a custom itemSelector (a class, a tag)
            // would still match it.
            if (el.closest("[navi-drag-clone-wrapper]")) {
              continue;
            }
            // An item inside another item belongs to a list nested in it — the
            // groups of a community, the carried element's own included — and a
            // reorder takes a place among the items of ITS list. A board keeps
            // them: a piece standing on a surface is a place of its own.
            if (!canLand && isInsideAnotherItem(el)) {
              continue;
            }
            allItems.push(el);
            if (el !== draggedElement) {
              items.push(el);
            }
          }
          return { allItems, items };
        };
        // The place of a board the copy is over. A piece that is a place too
        // stands on its own, or the copy would be given to the neighbour it
        // touches — after the others: a surface under it is what it is over.
        const findPlaceOnBoard = (gestureInfo) => {
          const { allItems, items } = findItems();
          const places =
            allItems.length === items.length
              ? items
              : [...items, draggedElement];
          return getDropTargetInfo(gestureInfo, places);
        };

        dragGesture.addDragCallback((gestureInfo) => {
          if (!dropHintEl) {
            return;
          }
          // Brought to the hand, the copy starts over whatever the finger is on,
          // and a place found there is one it was never taken to — the release
          // frame included, which is how a hold let go of without moving would
          // land. Around where it was brought is its own place, as the element's
          // box is for a carry that starts there: nothing is under it yet.
          if (hasNotLeftHand(gestureInfo)) {
            clearDropHint();
            gestureInfo.dropTargetInfo = null;
            return;
          }
          if (canLand) {
            const placeInfo = findPlaceOnBoard(gestureInfo);
            gestureInfo.dropTargetInfo = placeInfo || null;
            // The whole element is the target, so which of its edges the copy came
            // in by says nothing: there is no gap to be on one side of.
            const dropElement = placeInfo ? placeInfo.element : null;
            if (
              !dropElement ||
              // Where it stands already, and nothing is about to move it.
              (dropElement === draggedElement && !isAnswerOut?.())
            ) {
              clearDropHint();
              return;
            }
            if (dropElement === currentReleaseElement) {
              return;
            }
            currentReleaseElement = dropElement;
            const dropRect = dropElement.getBoundingClientRect();
            dropHintEl.setAttribute("data-drop-over", "");
            dropHintEl.style.setProperty(
              "--drop-target-top",
              `${dropRect.top}px`,
            );
            dropHintEl.style.setProperty(
              "--drop-target-left",
              `${dropRect.left}px`,
            );
            dropHintEl.style.setProperty(
              "--drop-target-width",
              `${dropRect.width}px`,
            );
            dropHintEl.style.setProperty(
              "--drop-target-height",
              `${dropRect.height}px`,
            );
            return;
          }
          const { allItems, items } = findItems();
          const flow = flowSaid || readItemFlow(allItems);
          const dropTargetInfo = findPlaceInList(gestureInfo, items, flow);
          gestureInfo.dropTargetInfo = dropTargetInfo || null;
          if (!dropTargetInfo) {
            clearDropHint();
            return;
          }
          // Convert {element, side} to a beforeElement using the items array
          // (not nextElementSibling, which breaks if non-item elements exist between items).
          //   side "start" → insert before the hovered element
          //   side "end"   → insert before the next item (null = append at end)
          const hoveredIndex = items.indexOf(dropTargetInfo.element);
          const beforeElement =
            dropTargetInfo.side === "start"
              ? dropTargetInfo.element
              : (items[hoveredIndex + 1] ?? null);
          // Left where it stands, nothing changes — unless an earlier answer of
          // this carry is still out, and about to move it.
          const elementIndex = allItems.indexOf(draggedElement);
          ownBeforeElement = allItems[elementIndex + 1] ?? null;
          if (beforeElement === ownBeforeElement && !isAnswerOut?.()) {
            clearDropHint();
            return;
          }
          // Early return if nothing changed.
          const releaseElement = dropTargetInfo.element;
          if (
            beforeElement === currentBeforeElement &&
            releaseElement === currentReleaseElement
          ) {
            return;
          }
          currentBeforeElement = beforeElement;
          currentReleaseElement = releaseElement;
          // Update drop hint CSS vars.
          // beforeElement = null → insert at end (hint after last item)
          // beforeElement = X    → insert before X (hint at the edge of X the
          //                        flow comes in by)
          const anchorEl = beforeElement || items[items.length - 1];
          const anchorEdge =
            DROP_HINT_EDGES[flow][beforeElement !== null ? "before" : "after"];
          // Viewport coordinates, straight from the anchor row: the hint is fixed
          // in the page (see its CSS), so there is no container box to be relative
          // to and no scroll offset to add back.
          const anchorRect = anchorEl.getBoundingClientRect();
          dropHintEl.setAttribute("data-drop-edge", anchorEdge);
          dropHintEl.style.setProperty(
            "--drop-target-top",
            `${anchorRect.top}px`,
          );
          dropHintEl.style.setProperty(
            "--drop-target-bottom",
            `${anchorRect.bottom}px`,
          );
          dropHintEl.style.setProperty(
            "--drop-target-left",
            `${anchorRect.left}px`,
          );
          dropHintEl.style.setProperty(
            "--drop-target-right",
            `${anchorRect.right}px`,
          );
          dropHintEl.style.setProperty(
            "--drop-target-width",
            `${anchorRect.width}px`,
          );
          dropHintEl.style.setProperty(
            "--drop-target-height",
            `${anchorRect.height}px`,
          );
        });

        // After the callback above, which finds the place this frame is over.
        if (onCarrying) {
          dragGesture.addDragCallback((gestureInfo) => {
            const rect = cloneWrapper.getBoundingClientRect();
            const toId = canLand
              ? currentReleaseElement
                ? getItemId(currentReleaseElement)
                : undefined
              : currentBeforeElement === undefined
                ? undefined
                : currentBeforeElement
                  ? getItemId(currentBeforeElement)
                  : null;
            onCarrying({
              gestureInfo,
              copy: cloneWrapper.firstElementChild,
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
              rect,
              toId,
            });
          });
        }

        dragGesture.addReleaseCallback(async (gestureInfo) => {
          clearDropHintDOM();
          dropHintEl?.remove();
          // Let go of on its way to the hand: it is where the hand is, and from
          // there it goes wherever the answer sends it — on a translate of its
          // own, which the flight to the hand must not be holding.
          cloneWrapper.removeAttribute("data-reaching");

          // What THIS release means, from what the element said it can answer. A
          // throw is asked about first: it is the more insistent of the two, and a
          // hand that sent the thing across the screen has not asked for it to swap
          // places with whatever it happened to fly over.
          const hasDropTarget = canLand
            ? currentReleaseElement !== undefined
            : currentBeforeElement !== undefined;
          // "Away from every place" is the last frame's answer, not
          // `hasDropTarget`: a row let go of where it already was has no place
          // to INSERT it at and still has a place under it. With nothing that is
          // a place, it is out of the box the thing belongs to.
          const releasedOutside =
            canLeave &&
            (dropHintEl
              ? !gestureInfo.dropTargetInfo
              : isOutsideOf(gestureInfo, outsideOf));
          const dropMeans = resolveDropMeaning({
            gestureInfo,
            hasDropTarget,
            releasedOutside,
            canReorder,
            canToss,
            canLand,
            canLeave,
            tossDistance,
            tossSpeed,
            stillWithin,
          });
          // The hand has let go, and what that means is already known — the
          // answer to it has not run yet. Told, not asked: nothing here waits on
          // what comes back, because the outcome below is what the copy waits on.
          const { xDelta, yDelta } = gestureInfo.layout;
          onRelease?.({
            gestureInfo,
            x: xDelta,
            y: yDelta,
            outcome: dropMeans === "cancel" ? null : dropMeans,
          });

          // Let go of and still on the screen: from here until it is taken away
          // the copy can be taken back in hand (see letCopyBeCaught).
          const copyLetGoOf = letCopyBeCaught(
            cloneWrapper,
            (pointerDownEvent, whenCarried) =>
              startCarry(pointerDownEvent, {
                cloneWrapperCaught: cloneWrapper,
                onCarryStart: whenCarried,
              }),
          );

          // What the answer said no with, once the copy is home: told with the
          // end of the carry, where the original stands again.
          let refusal = null;
          const takeCopyHome = async () => {
            if (copyLetGoOf.isCaught()) {
              // Taken back in hand before the refusal came: it goes where that
              // hand takes it.
              return;
            }
            await settleCloneBack(cloneWrapper, draggedElement);
          };
          // The copy stops where the hand left it, and the answer is given a way to
          // take it the rest of the way — synchronously, inside a view transition, so
          // it is captured where it lands rather than where it was let go of.
          const landCopyOn = async (targetElement, answer) => {
            const clone = cloneWrapper.firstElementChild;
            let landingPlace = targetElement;
            // The place is the application's, and so is how long it lives: one
            // drawn only while something is carried may be taken away by the
            // release, before the answer lands the copy on it. Its box as the hand
            // let go on it is then the only one there is.
            const targetRectAtRelease = targetElement.getBoundingClientRect();
            // Bake the current visual position (transform included) into the CSS vars
            // so the copy stays where the user released it when the transform goes.
            setCloneViewportRect(cloneWrapper, cloneWrapper);
            gestureInfo.cancelPosition();
            // Where the copy comes down is not always the thing it came down ON: a
            // place of a board can be larger than what stands on it, and the copy
            // has to keep its own size and land where the item will be. Said with
            // an element, because the caller has one — the piece already standing
            // there, the empty slot waiting.
            const syncCloneWithDropTarget = (landingElement = landingPlace) => {
              if (copyLetGoOf.isCaught()) {
                // In a hand again: it is drawn where that hand has it.
                return;
              }
              if (
                landingElement === targetElement &&
                !targetElement.isConnected
              ) {
                writeCloneViewportRect(cloneWrapper, targetRectAtRelease);
              } else {
                setCloneViewportRect(cloneWrapper, landingElement);
              }
              // Removing this attr drops the CSS scale, so the browser captures the
              // copy at scale 1 as the "new" state.
              clone.removeAttribute("navi-drag-clone");
            };
            try {
              await answer(syncCloneWithDropTarget, (otherPlace) => {
                landingPlace = otherPlace;
              });
            } catch (error) {
              // Coming down on a place can be a QUESTION, and the answer may be
              // no. Refused, the thing is still where it was and the screen has
              // to say so: the copy takes the same journey home a refused throw
              // takes — from wherever it got to, which is where it visibly is.
              refusal = { error };
              await takeCopyHome();
            }
          };

          if (dropMeans === "toss") {
            // Bake the position the hand left it at, so the flight starts from
            // there rather than from where the clone was declared.
            setCloneViewportRect(cloneWrapper, cloneWrapper);
            gestureInfo.cancelPosition();
            const tossed = await tossCloneAway(
              cloneWrapper,
              gestureInfo,
              onToss,
            );
            if (!tossed.gone) {
              // It still exists, so the screen has to say so: the copy comes back
              // over the original, and taking it away then reveals the row in
              // place.
              refusal = { error: tossed.error };
              await takeCopyHome();
            }
          } else if (dropMeans === "leave") {
            setCloneViewportRect(cloneWrapper, cloneWrapper);
            gestureInfo.cancelPosition();
            const left = await letCloneGo(cloneWrapper, gestureInfo, onLeave);
            if (!left.gone) {
              refusal = { error: left.error };
              await takeCopyHome();
            }
          } else if (dropMeans === "land") {
            // Read before the copy is put down: landing bakes its position and
            // drops the transform, and where it came down is where the hand let
            // go of it.
            const releasePlace = currentReleaseElement;
            const releasePlaceDetail = {
              toId: getItemId(releasePlace),
              ...getRectInside(cloneWrapper, releasePlace),
            };
            await landCopyOn(
              releasePlace,
              (syncCloneWithDropTarget, landOnOtherPlace) => {
                // An answer that came in between may have moved a place that is a
                // piece itself: what the copy was let go of on is then the one
                // standing there. A zone is not moved by an answer, and stays the
                // one that was chosen wherever it is drawn.
                const findPlaceAgain = () => {
                  const onOwnPlace = releasePlace === draggedElement;
                  if (
                    !onOwnPlace &&
                    !releasePlace.hasAttribute("data-drag-source")
                  ) {
                    return releasePlaceDetail;
                  }
                  const placeInfo = findPlaceOnBoard({ element: cloneWrapper });
                  if (!placeInfo) {
                    return onOwnPlace ? null : releasePlaceDetail;
                  }
                  const placeElement = placeInfo.element;
                  if (placeElement === draggedElement) {
                    return null;
                  }
                  landOnOtherPlace(placeElement);
                  return {
                    toId: getItemId(placeElement),
                    ...getRectInside(cloneWrapper, placeElement),
                  };
                };
                return onLand(
                  {
                    fromId: getItemId(draggedElement),
                    ...releasePlaceDetail,
                    syncCloneWithDropTarget,
                  },
                  {
                    onOwnPlace: releasePlace === draggedElement,
                    findPlaceAgain,
                  },
                );
              },
            );
          } else if (dropMeans === "reorder") {
            await landCopyOn(currentReleaseElement, (syncCloneWithDropTarget) =>
              onReorder(
                getItemId(draggedElement),
                currentBeforeElement ? getItemId(currentBeforeElement) : null,
                syncCloneWithDropTarget,
                {
                  ownToId: ownBeforeElement
                    ? getItemId(ownBeforeElement)
                    : null,
                },
              ),
            );
          }
          if (await copyLetGoOf.settled()) {
            // In a hand again: the copy, and the place kept for it, are the new
            // gesture's — this one has nothing left to take away.
            return;
          }
          draggedElement.removeAttribute("navi-drag-clone-source");
          cloneWrapper.remove();
          onCarryEnd?.({
            outcome: dropMeans === "cancel" ? null : dropMeans,
            refused: Boolean(refusal),
            error: refusal?.error,
          });
        });

        return dragGesture;
      },
      {
        threshold,
        // A copy caught on its way home is not an ambiguous press: the hand
        // reached for something moving, and the press was already matched
        // against the copy's own box before it got here. The wait a finger is
        // asked for elsewhere tells a scroll from a drag, and there is no scroll
        // to tell it from — the copy covers that spot from the top layer. Asked
        // for anyway it cannot even be answered: the wait is about as long as the
        // journey, so the thing is home before the proof is done, while a mouse
        // takes it in five pixels.
        longPress: cloneWrapperCaught ? false : longPress,
        longPressDelay,
        longPressSlop,
        onPressStart,
        onPressCancel,
        onPress,
        handedOver: Boolean(handedTo),
      },
    );
  };
  return startCarry(event);
};

// Viewport coordinates, as getBoundingClientRect gives them: the clone is a
// fixed-position popover, so that is the space it lives in — and the one the
// pointer dragging it works in too.
const setCloneViewportRect = (cloneWrapper, el) => {
  writeCloneViewportRect(cloneWrapper, el.getBoundingClientRect());
};
const writeCloneViewportRect = (cloneWrapper, rect) => {
  cloneWrapper.style.setProperty("--clone-top", `${rect.top}px`);
  cloneWrapper.style.setProperty("--clone-left", `${rect.left}px`);
  cloneWrapper.style.setProperty("--clone-width", `${rect.width}px`);
  cloneWrapper.style.setProperty("--clone-height", `${rect.height}px`);
};

// Where one box sits inside another, in that other's own content: its border and
// its scroll are taken out, so the numbers say where IN the thing rather than
// where in what is visible of it at that moment.
const getRectInside = (element, containerElement) => {
  const rect = element.getBoundingClientRect();
  const containerRect = containerElement.getBoundingClientRect();
  return {
    x:
      rect.left -
      containerRect.left -
      containerElement.clientLeft +
      containerElement.scrollLeft,
    y:
      rect.top -
      containerRect.top -
      containerElement.clientTop +
      containerElement.scrollTop,
    width: rect.width,
    height: rect.height,
  };
};

// Creates the two-layer clone structure carried by reorder, land, toss and leave.
//
// Layer 1 — wrapper (navi-drag-clone-wrapper):
//   Positioned fixed via the --clone-* CSS vars, which also give it its size.
//   Moved every drag frame via dragStyleController.
//   It paints nothing, so it takes no view-transition-name: a name on it would
//   be a group with an empty image, and one more name to keep unique.
//
// Layer 2 — inner clone (navi-drag-clone):
//   A deep clone of the grabbed element, and what the eye follows — so it is
//   the one named: a view-transition-name of its own (navi-drag-clone-<n>),
//   and the view-transition-class navi-drag-clone that every copy shares.
//   Casts the shadow and applies transform: scale(var(--drag-clone-scale, 1.03))
//   via the CSS rule for [navi-drag-clone], giving the "lifted" feel. The
//   transform-origin is set to the grab point so the element expands naturally
//   from where the user clicked.
//   On release, the `navi-drag-clone` attribute is removed inside
//   startViewTransition to drop the scale back to 1 as the "new" state; the
//   name and the class stay, so the scale is morphed with the box rather than
//   cross-faded.

// The chevron is the one the table's column drop preview uses, rotated by the
// CSS above so each cap points into the line.
const dropHintTemplate = /* html */ `
  <div class="navi_drop_hint" popover="manual">
    <span class="navi_drop_hint_cap" data-side="start">
      <svg fill="currentColor" viewBox="0 0 30.727 30.727">
        <path
          d="M29.994,10.183L15.363,24.812L0.733,10.184c-0.977-0.978-0.977-2.561,0-3.536c0.977-0.977,2.559-0.976,3.536,0l11.095,11.093L26.461,6.647c0.977-0.976,2.559-0.976,3.535,0C30.971,7.624,30.971,9.206,29.994,10.183z"
        />
      </svg>
    </span>
    <span class="navi_drop_hint_cap" data-side="end">
      <svg fill="currentColor" viewBox="0 0 30.727 30.727">
        <path
          d="M29.994,10.183L15.363,24.812L0.733,10.184c-0.977-0.978-0.977-2.561,0-3.536c0.977-0.977,2.559-0.976,3.536,0l11.095,11.093L26.461,6.647c0.977-0.976,2.559-0.976,3.535,0C30.971,7.624,30.971,9.206,29.994,10.183z"
        />
      </svg>
    </span>
  </div>
`;
const createDropHint = () => {
  const div = document.createElement("div");
  div.innerHTML = dropHintTemplate.trim();
  return div.firstElementChild;
};

const createDropSurface = () => {
  const div = document.createElement("div");
  div.className = "navi_drop_surface";
  // Manual, like the copy it accompanies: it is opened and closed with the drag
  // and must survive an Escape or a click elsewhere.
  div.setAttribute("popover", "manual");
  return div;
};

/**
 * The way the items follow each other, from how the caller said they are laid
 * out (the `itemFlow` of startDragTo). A row runs the way the text of its list
 * does: from right to left under `direction: rtl`.
 */
const resolveItemFlow = (itemFlow, containerElement) => {
  if (itemFlow === undefined) {
    return undefined;
  }
  if (itemFlow === "column") {
    return "down";
  }
  if (itemFlow === "row" || itemFlow === "wrap") {
    return getComputedStyle(containerElement).direction === "rtl"
      ? "left"
      : "right";
  }
  if (import.meta.dev) {
    console.warn(
      `startDragTo: "itemFlow" is "column", "row" or "wrap", not "${itemFlow}". Read from where the items stand instead.`,
    );
  }
  return undefined;
};

/**
 * Which way the items of a list follow each other on screen: "down", or along a
 * line — a row, a wrapped row, a grid — "right", or "left" when it runs from
 * right to left. Read from where the items stand rather than declared: the
 * first item level with the one after it makes the list run sideways, and which
 * of the two is on the left says which way. Asked of the whole list, not of the
 * item under the copy: alone on the last line of a wrapped row, an item is level
 * with nothing and still part of a row.
 */
const readItemFlow = (items) => {
  let previousRect;
  for (const item of items) {
    const rect = item.getBoundingClientRect();
    // A box that takes no room stands on no line.
    if (rect.width === 0 && rect.height === 0) {
      continue;
    }
    if (previousRect && areLevel(previousRect, rect)) {
      return rect.left < previousRect.left ? "left" : "right";
    }
    previousRect = rect;
  }
  return "down";
};

// The middle of one within the height of the other. Overlapping is not enough:
// items stacked with a negative margin (a border shared between two) overlap by
// a pixel and are still one under the other.
const areLevel = (a, b) => {
  const aMiddle = a.top + a.height / 2;
  const bMiddle = b.top + b.height / 2;
  return (
    (bMiddle > a.top && bMiddle < a.bottom) ||
    (aMiddle > b.top && aMiddle < b.bottom)
  );
};

/**
 * The item the copy is at, and its `side` in the order of the list: "start" for
 * before it, "end" for after it.
 *
 * Down a list, the item under the copy, read by the copy's leading edge (see
 * getDropTargetInfo); over no item, above the first one is the start of the
 * list and below the last one its end.
 *
 * Along a row, the copy's middle decides, the way a click puts the caret in a
 * text: on the nearest line, before the first item whose middle it has not
 * reached. How high the copy is says which line and nothing more, its size
 * nothing at all — the leading edge assumes a copy as large as what it passes
 * over, and items of a row are as wide as their content: read by its edge, one
 * wider than its neighbour could never be put after it.
 */
const findPlaceInList = (gestureInfo, items, flow) => {
  const dragElementRect = gestureInfo.elementImpacted.getBoundingClientRect();
  if (flow !== "down") {
    return findPlaceOnNearestLine(dragElementRect, items, flow);
  }
  const dropTargetInfo = getDropTargetInfo(gestureInfo, items);
  if (dropTargetInfo) {
    return {
      element: dropTargetInfo.element,
      side: dropTargetInfo.elementSide.y,
    };
  }
  const firstItem = items[0];
  if (!firstItem) {
    return null;
  }
  const lastItem = items[items.length - 1];
  if (dragElementRect.bottom < firstItem.getBoundingClientRect().top) {
    return { element: firstItem, side: "start" };
  }
  if (dragElementRect.top > lastItem.getBoundingClientRect().bottom) {
    return { element: lastItem, side: "end" };
  }
  return null;
};

const findPlaceOnNearestLine = (dragElementRect, items, flow) => {
  const lines = [];
  let previousRect;
  for (const item of items) {
    const rect = item.getBoundingClientRect();
    // A box that takes no room stands on no line (see readItemFlow).
    if (rect.width === 0 && rect.height === 0) {
      continue;
    }
    if (!previousRect || !areLevel(previousRect, rect)) {
      lines.push({ top: rect.top, bottom: rect.bottom, entries: [] });
    }
    const line = lines[lines.length - 1];
    if (rect.top < line.top) {
      line.top = rect.top;
    }
    if (rect.bottom > line.bottom) {
      line.bottom = rect.bottom;
    }
    line.entries.push({ item, middle: rect.left + rect.width / 2 });
    previousRect = rect;
  }
  const dragMiddleY = dragElementRect.top + dragElementRect.height / 2;
  let nearestLine;
  let nearestDistance;
  for (const line of lines) {
    const distance =
      dragMiddleY < line.top
        ? line.top - dragMiddleY
        : dragMiddleY > line.bottom
          ? dragMiddleY - line.bottom
          : 0;
    if (nearestLine === undefined || distance < nearestDistance) {
      nearestLine = line;
      nearestDistance = distance;
    }
  }
  if (!nearestLine) {
    return null;
  }
  const dragMiddleX = dragElementRect.left + dragElementRect.width / 2;
  for (const { item, middle } of nearestLine.entries) {
    const notReached =
      flow === "right" ? middle > dragMiddleX : middle < dragMiddleX;
    if (notReached) {
      return { element: item, side: "start" };
    }
  }
  return { element: nearestLine.entries.at(-1).item, side: "end" };
};

/**
 * The copy leaves the screen the way it was thrown, and the caller says what that
 * meant. Resolves `{ gone: true }` when it is really gone, and with what the
 * answer refused with otherwise.
 *
 * The answer is asked for WHILE it flies rather than after: the thing is already
 * far away by the time the request lands, which is the whole point of a gesture
 * that means "get rid of this" — nobody waits to watch it go.
 */
const tossCloneAway = async (cloneWrapper, gestureInfo, onToss) => {
  const { xDelta, yDelta } = gestureInfo.layout;
  const distance = Math.hypot(xDelta, yDelta) || 1;
  cloneWrapper.dataset.tossed = "away";
  cloneWrapper.style.translate = `${(xDelta / distance) * TOSS_DISTANCE}px ${
    (yDelta / distance) * TOSS_DISTANCE
  }px`;
  try {
    await onToss?.({ gestureInfo });
    return { gone: true };
  } catch (error) {
    return { gone: false, error };
  }
};

/**
 * The copy fades where the hand let go of it, and the caller says what being let
 * go of there meant. Resolves like tossCloneAway.
 *
 * No flight, unlike a throw: nothing was thrown. The thing was put down over
 * nothing, and it goes from there — the same attribute as a throw, so that a
 * refusal brings it back the same way.
 */
const letCloneGo = async (cloneWrapper, gestureInfo, onLeave) => {
  cloneWrapper.dataset.tossed = "away";
  try {
    const { xDelta, yDelta } = gestureInfo.layout;
    await onLeave?.({ gestureInfo, x: xDelta, y: yDelta });
    return { gone: true };
  } catch (error) {
    return { gone: false, error };
  }
};

// Whether what is carried has left the box entirely. The box rather than the
// pointer: a small thing dragged past the edge of its frame has left it while
// the hand is still well inside.
const isOutsideOf = (gestureInfo, outsideOf) => {
  const carried = gestureInfo.elementImpacted || gestureInfo.element;
  const carriedRect = carried.getBoundingClientRect();
  const frameRect = outsideOf
    ? outsideOf.getBoundingClientRect()
    : getVisibleRect(gestureInfo.scrollContainer);
  return !rectangleAreIntersecting(carriedRect, frameRect);
};

// What can be seen of a scroll container, in viewport coordinates.
const getVisibleRect = (scrollContainer) => {
  if (scrollContainer === document.documentElement) {
    const { clientWidth, clientHeight } = scrollContainer;
    return { left: 0, top: 0, right: clientWidth, bottom: clientHeight };
  }
  const rect = scrollContainer.getBoundingClientRect();
  const left = rect.left + scrollContainer.clientLeft;
  const top = rect.top + scrollContainer.clientTop;
  return {
    left,
    top,
    right: left + scrollContainer.clientWidth,
    bottom: top + scrollContainer.clientHeight,
  };
};

/**
 * It comes back where it came from, and only then is taken away — which is what
 * makes the original reappear in place rather than blink back into it.
 *
 * Flown home on `translate` rather than by rewriting the position vars: the vars
 * hold where the hand let go, the transition is on translate, and moving the vars
 * would put the copy there instantly instead of taking it there.
 */
const settleCloneBack = (cloneWrapper, sourceElement) => {
  const sourceRect = sourceElement.getBoundingClientRect();
  const releaseLeft = parseFloat(
    cloneWrapper.style.getPropertyValue("--clone-left"),
  );
  const releaseTop = parseFloat(
    cloneWrapper.style.getPropertyValue("--clone-top"),
  );
  cloneWrapper.dataset.tossed = "back";
  cloneWrapper.style.translate = `${sourceRect.left - releaseLeft}px ${
    sourceRect.top - releaseTop
  }px`;
  return new Promise((resolve) => {
    setTimeout(resolve, TOSS_DURATION_MS);
  });
};

// The way home an element travels on its own (cancelPositionAnimated), waited
// out: what is said about it after is said where it stands again.
const whenAnimationDone = (animation) => {
  if (!animation) {
    return Promise.resolve();
  }
  return animation.finished.then(
    () => {},
    () => {},
  );
};

// The copies let go of and still on screen, in the order they were let go of:
// each one is above those before it in the top layer.
const copyLetGoOfArray = [];
/**
 * The copy is let go of, and it is still there: flying home, coming down on a
 * place, waiting on an answer. It is still the object for all that time — a hand
 * reaching for it there is reaching for the thing, and the answer is to give it
 * back.
 *
 * Left alone the press finds nothing: the copy does not take the pointer (it must
 * not, while it is carried, or it would hide what it is being dropped on) and the
 * original is hidden underneath it. The press falls through to the page, which
 * answers a held finger with the system context menu — on the very gesture that
 * meant "I am taking it back". So the copy takes the pointer for exactly this
 * stretch of the gesture, and for no other.
 *
 * It is not stopped where it is caught: it finishes what it was doing under the
 * hand and is picked up from wherever it got to, which is where it visibly is —
 * a press has to be held a moment before it counts as a carry, about as long as
 * these journeys last. What catching it does change is that the copy is not taken
 * away while a hand is on it: `settled()` waits the press out, so a carry has the
 * time to be born.
 *
 * THE PRESS IS READ AT THE DOCUMENT, and the copy's own box is only the shape it
 * is matched against. A press landing on it does not always reach it: an answer
 * that runs a view transition (which is the usual answer — it is what makes a
 * landing continuous) has the browser cover the page with its pictures, and every
 * press then goes to the document root whatever those pictures are told about
 * pointer events. Read from the document and matched against the box, it is
 * caught either way. Same reason, same shape as the box of travelling pages
 * (see route_travel.jsx in navi).
 *
 * @returns {{isCaught: function, settled: function}} `isCaught()` says whether the
 * copy was taken back in hand — and then it belongs to the new gesture, not to this
 * one. `settled()` resolves to the same, once no hand is on it.
 */
const letCopyBeCaught = (cloneWrapper, carryAgain) => {
  let caught = false;
  let pressIsOver = Promise.resolve();
  // From a press on the copy to its end, or to the carry it became, which refuses
  // its own moves from then on.
  let pressOnCopy = false;
  const letGoOf = { cloneWrapper };
  copyLetGoOfArray.push(letGoOf);
  const onPointerDown = (pointerDownEvent) => {
    if (!isPressWithin(pointerDownEvent, cloneWrapper)) {
      // Somewhere else on the page: this press is not about the copy.
      return;
    }
    const copiesAbove = copyLetGoOfArray.slice(
      copyLetGoOfArray.indexOf(letGoOf) + 1,
    );
    if (
      copiesAbove.some((above) =>
        isPressWithin(pointerDownEvent, above.cloneWrapper),
      )
    ) {
      // Two copies can stand on one place, each waiting on its answer: the hand
      // takes the one it sees.
      return;
    }
    let pressIsOverResolve;
    pressIsOver = new Promise((resolve) => {
      pressIsOverResolve = resolve;
    });
    const onPointerEnd = () => {
      window.removeEventListener("pointerup", onPointerEnd, true);
      window.removeEventListener("pointercancel", onPointerEnd, true);
      pressOnCopy = false;
      pressIsOverResolve();
    };
    pressOnCopy = true;
    window.addEventListener("pointerup", onPointerEnd, true);
    window.addEventListener("pointercancel", onPointerEnd, true);
    carryAgain(pointerDownEvent, () => {
      caught = true;
      onPointerEnd();
    });
  };
  // The attribute is what gives the copy the pointer (see the stylesheet): read
  // at the document or not, a press meant for the copy must land ON it, so the
  // gesture holds what it grabbed rather than whatever was behind.
  cloneWrapper.setAttribute("data-catchable", "");
  document.addEventListener("pointerdown", onPointerDown, true);
  // The touch half of the same reach, on the root, because a finger pressing
  // through the transition's pictures lands there as far as the browser is
  // concerned. A finger on the copy must not pan the page while its press waits to
  // become a carry: its moves are refused from the first, so the browser never
  // takes the touch, and two fingers still zoom. A press anywhere else keeps its
  // pan: this lasts as long as the answer, which may be a question asked in a
  // dialog that scrolls. Refused from a listener rather than said with a
  // touch-action on the root: Chrome resolves that into the style of every element
  // of the page, and set then taken off around a landing it restyled the whole
  // page twice (38ms each on 11 000 elements, CPU at 6x). Put down before the copy
  // sets off, since whether a touchmove can be refused is settled when the touch
  // begins: put down later, the press is still read, the carry still starts, and
  // the browser cancels the pointer one move afterwards — a copy that cannot be
  // caught with a finger and can with a mouse. In capture, so nothing below stops
  // it on its way.
  const refusePanOfCopyPress = (touchMoveEvent) => {
    if (
      pressOnCopy &&
      touchMoveEvent.touches.length === 1 &&
      touchMoveEvent.cancelable
    ) {
      touchMoveEvent.preventDefault();
    }
  };
  const root = document.documentElement;
  root.addEventListener("touchmove", refusePanOfCopyPress, {
    passive: false,
    capture: true,
  });

  return {
    isCaught: () => caught,
    settled: async () => {
      // A hand that lets go and presses again while the copy is still there is
      // one more press to wait out, not a press that was already over.
      let awaited;
      while (awaited !== pressIsOver) {
        awaited = pressIsOver;
        await awaited;
      }
      if (!caught) {
        cloneWrapper.removeAttribute("data-catchable");
      }
      copyLetGoOfArray.splice(copyLetGoOfArray.indexOf(letGoOf), 1);
      document.removeEventListener("pointerdown", onPointerDown, true);
      root.removeEventListener("touchmove", refusePanOfCopyPress, {
        capture: true,
      });
      return caught;
    },
  };
};

const isPressWithin = (pointerEvent, element) => {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  const { clientX, clientY } = pointerEvent;
  return (
    clientX >= left && clientX <= right && clientY >= top && clientY <= bottom
  );
};

// What a copy is given when it is picked up: the point it lifts FROM, and the
// lift itself. Both are lost by a copy that has already been let go of — a
// landing drops the lift (see syncCloneWithDropTarget) and the hand catching it
// again is somewhere else on it — so taking one back hands it both again.
const liftDragClone = (cloneWrapper, pointerEvent) => {
  const rect = cloneWrapper.getBoundingClientRect();
  cloneWrapper.style.setProperty(
    "--drag-origin",
    `${pointerEvent.clientX - rect.left}px ${pointerEvent.clientY - rect.top}px`,
  );
  cloneWrapper.firstElementChild.setAttribute("navi-drag-clone", "");
};

// From the centre of the element to the pointer, for a copy brought to a hand
// that pressed elsewhere (see handedOver): centred rather than held at the point
// the finger had on what it pressed, since that was another box.
const measureReach = (element, pointer) => {
  const rect = element.getBoundingClientRect();
  return {
    x: pointer.clientX - (rect.left + rect.width / 2),
    y: pointer.clientY - (rect.top + rect.height / 2),
  };
};

const measureOffset = (element, otherElement) => {
  const rect = element.getBoundingClientRect();
  const otherRect = otherElement.getBoundingClientRect();
  return { x: otherRect.left - rect.left, y: otherRect.top - rect.top };
};

let dragCloneCount = 0;
const createDragClone = (element, grabPoint, reach) => {
  const rect = element.getBoundingClientRect();
  // Over the element, or shifted to where the hand is (see measureReach).
  const left = reach ? rect.left + reach.x : rect.left;
  const top = reach ? rect.top + reach.y : rect.top;

  const wrapper = document.createElement("div");
  wrapper.setAttribute("navi-drag-clone-wrapper", "");
  // A copy can be caught on its way home (see settleCloneBack), which is a press
  // that may become a drag — so it carries what such a press needs, and it
  // carries it from the moment it exists: what a touch may do is decided when the
  // touch begins, and by then this has to have been true for a while.
  markDragSource(wrapper);
  // Manual: it is opened and closed with the drag, and must survive an Escape
  // or a click elsewhere (light dismiss would take it away mid-gesture).
  wrapper.setAttribute("popover", "manual");
  wrapper.style.setProperty("--clone-top", `${top}px`);
  wrapper.style.setProperty("--clone-left", `${left}px`);
  wrapper.style.setProperty("--clone-width", `${rect.width}px`);
  wrapper.style.setProperty("--clone-height", `${rect.height}px`);
  if (reach) {
    // It flies there from the element's box, so the eye follows what was
    // picked up rather than seeing it appear under the finger (see the
    // stylesheet).
    wrapper.style.setProperty(
      "--clone-reach-from",
      `${-reach.x}px ${-reach.y}px`,
    );
    wrapper.setAttribute("data-reaching", "");
  }
  // Grab point within the copy — used as transform-origin so the
  // scale expands from where the user clicked, not the element center.
  // These offsets are copy-relative so viewport coords are correct here.
  wrapper.style.setProperty(
    "--drag-origin",
    `${grabPoint.clientX - left}px ${grabPoint.clientY - top}px`,
  );
  const elementClone = element.cloneNode(true);
  // A deep copy copies the ids too, and two elements answering to one id is a
  // document that lies: getElementById picks whichever comes first, an anchor
  // resolves to the wrong one, a view-transition-name is claimed twice and the
  // transition is dropped. The copy is a picture of the thing, not another one of
  // it — so it answers to no name at all.
  elementClone.removeAttribute("id");
  for (const descendantWithId of elementClone.querySelectorAll("[id]")) {
    descendantWithId.removeAttribute("id");
  }
  elementClone.setAttribute("navi-drag-clone", "");
  // What is held is the copy, so it is the copy that must LOOK held: the caller
  // dresses `[data-grabbed]` on its own element once, and the copy is that element.
  // (The original wears it too, but it is hidden — see navi-drag-clone-source.)
  elementClone.setAttribute("data-grabbed", "");
  // A name of its own: a copy outlives its gesture while its answer is asked,
  // so two can be on screen at once, and a name claimed twice aborts the
  // transition. The class is what every copy shares — inline like the name,
  // since a landing takes the [navi-drag-clone] attribute off before the
  // capture its group's class is read from.
  dragCloneCount++;
  elementClone.style.viewTransitionName = `navi-drag-clone-${dragCloneCount}`;
  elementClone.style.viewTransitionClass = "navi-drag-clone";
  // The copy takes the wrapper's box, and nothing the page said about where the
  // ORIGINAL stands may place it: a piece drawn at "left: 40px; top: 130px" on
  // its board, a marker centred by a translate, a card pushed by a margin — the
  // deep copy carries all of that, inline styles included, and would sit that far
  // from the wrapper's corner, so from the hand. Written inline on the copy
  // because that is the one place that outranks both the inline values it copied
  // and any rule of the page's, without a stylesheet having to shout !important.
  elementClone.style.position = "absolute";
  elementClone.style.inset = "0";
  elementClone.style.margin = "0";
  elementClone.style.translate = "none";

  wrapper.appendChild(elementClone);
  // Beside the thing it copies, so it stands where that thing stands: every
  // inherited value and every custom property the original reads, the copy reads
  // too, and a rule written for an item in this list finds the copy as well. The
  // top layer is what lets it stay there — a popover is painted above the page
  // whatever its depth in the tree, and being fixed keeps it out of the
  // scrollable overflow of the list it sits in.
  element.parentElement.appendChild(wrapper);

  return wrapper;
};

// The nearest word about the press wins: an opted-out area INSIDE the dragged
// element takes the press away from it, one AROUND it does not — a list
// reordered inside a dialog, or a dialog carried by its own handle, is itself the
// last thing said before the finger. Another drag source inside it is such a
// word too: the press bubbles to both, and the one under the finger is the thing
// the hand took — a group reordered inside a community, carried or refused,
// never carries the community with it.
const PRESS_TAKEN_SELECTOR = `${DRAG_IGNORED_SELECTOR},[data-drag-source]`;
const isPressIgnored = (target, draggedElement) => {
  if (!target.closest) {
    return false;
  }
  const ignored = target.closest(PRESS_TAKEN_SELECTOR);
  return Boolean(ignored) && !ignored.contains(draggedElement);
};
