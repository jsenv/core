/**
 * Pushing a popup docked to an edge (a side panel, a bottom sheet, a toast)
 * back the way it came in closes it: it follows the finger while it travels,
 * and letting go either finishes the departure or brings it back to rest —
 * whichever the travel was already heading to. A popup may be given other ways
 * out than that one: a toast is also thrown sideways.
 *
 * Reading the pointer is not done here: when a press becomes a gesture, which
 * axis it leans on, how fast it was going when it was let go, who else has a
 * claim on it (a field, a scroller with room left, a box inside the panel that
 * travels the same way) is one gesture system for the whole codebase
 * (@jsenv/dom's startDragToTravel). A panel closing is a travel of exactly one
 * box, out by one of the edges it may leave by and nowhere else — which is all
 * this file has to say.
 *
 * The release travel is driven here (Web Animations) rather than handed to the
 * exit transition the `animation` prop may install: its pace is what is left to
 * cover, which a CSS transition written for a full-size travel cannot know, and
 * two movements on the same property would contradict each other. So CSS
 * transitions are suppressed on the panel for the whole gesture, release
 * included, and restored once the panel has either left or come back.
 *
 * The same travel the other way round pulls a popup IN, from a handle on the
 * page (a swipe answered by --navi-open, see interaction_press.js): open from
 * the first pixel, held out by what is left to pull (holdPopupPulledIn).
 */

import { scrollRoomTowards, startDragToTravel } from "@jsenv/dom";

import { findOpenTarget, triggerNaviCommand } from "../control/commands.js";

// What a full-size release travel takes; a shorter one takes proportionally
// less, so the panel keeps the same speed whenever the finger let go.
const TRAVEL_DURATION = 220;

// Which way a popup leaving by each side travels — read by the panel itself to
// say so in the DOM, which is how a box travelling INSIDE it (a row of slides,
// a route travel) knows that axis is already walked.
export const SWIPE_AXIS_BY_SIDE = {
  left: "x",
  right: "x",
  top: "y",
  bottom: "y",
};
// Which way the finger pushes to send the panel out by each side, in screen
// coordinates: positive is right/down, the same sign the gesture reports.
const CLOSE_DIRECTION_BY_SIDE = { left: -1, right: 1, top: -1, bottom: 1 };

/**
 * The axes a popup leaving by `sides` travels on, as the gesture and the DOM
 * say them: "x", "y" or "xy".
 */
export const swipeAxesOf = (sides) => {
  const hasX = sides.some((side) => SWIPE_AXIS_BY_SIDE[side] === "x");
  const hasY = sides.some((side) => SWIPE_AXIS_BY_SIDE[side] === "y");
  if (hasX && hasY) {
    return "xy";
  }
  return hasX ? "x" : "y";
};

/**
 * Builds the `pointerdown` handler of a popup that leaves by any of `sides`:
 * usually the one edge it is docked to, the way it came in; a toast is also
 * thrown sideways, and leaves the way it was thrown.
 *
 * `grip` says where the gesture may start, as a selector the pressed element is
 * matched against with `closest`. A popup that names one is held THERE and
 * nowhere else: everything else it holds is content the finger came to operate,
 * and a press on it is that content's — including gestures of its own, which
 * this file has no way of knowing about. A popup that names no grip is pushed
 * from its whole surface, which only suits one made of nothing else (a side
 * panel showing a page, a toast).
 *
 * `effect` says what the push means once the popup is out: `"close"` is a
 * close that keeps, as its cross's; `"cancel"` is a cancel, as Escape's — for
 * a sheet only its own button keeps.
 *
 * The handler takes the element that travels as its second argument: the popup
 * itself by default, or a part of it resting on the edge — the sheet at the
 * bottom of a dialog filling the screen (see dialog.jsx). A part leaves through
 * the popup's own box, which clips it, and stays out of sight once the popup
 * closes: what the popup's closing plays (the picture a lift takes of it, a
 * fade) must not show it coming back. It is put back as the popup opens again.
 */
export const createSwipeToClose = (sides, { grip, effect = "close" } = {}) => {
  const command = effect === "cancel" ? "--navi-cancel" : "--navi-close";
  const axes = swipeAxesOf(sides);
  // The side a push along `axis` towards `sign` leaves by, if it leaves at all.
  const sideTowards = (axis, sign) =>
    sides.find(
      (side) =>
        SWIPE_AXIS_BY_SIDE[side] === axis &&
        CLOSE_DIRECTION_BY_SIDE[side] === sign,
    );

  return (pointerDownEvent, panelEl = pointerDownEvent.currentTarget) => {
    const popupEl = pointerDownEvent.currentTarget;
    if (popupEl.getAttribute("aria-expanded") !== "true") {
      return;
    }
    // A popup opens inside its opener's own subtree, so a press in a popup
    // nested in this one bubbles through here too: it is that popup's to push,
    // or nobody's.
    if (
      pointerDownEvent.target.closest(
        `[navi-control="dialog"], [navi-control="popover"]`,
      ) !== popupEl
    ) {
      return;
    }
    const isPart = panelEl !== popupEl;
    if (grip) {
      // Read from the press outwards rather than by looking the grip up in the
      // panel: a popup may hold several (a header and whatever else was marked
      // as one), and where they sit in it is the application's business.
      const gripEl = pointerDownEvent.target.closest(grip);
      if (!gripEl || !panelEl.contains(gripEl)) {
        return;
      }
    }

    // What holds the panel, once the finger has picked its axis (onStart).
    let hold;
    // How far the panel travels to be out, for each way it can go on that axis.
    const distanceOutBySign = new Map();

    const close = (event, out, span) => {
      triggerNaviCommand(popupEl, command, event);
      if (popupEl.getAttribute("aria-expanded") === "true") {
        // Refused: the panel is staying, so it goes back where it was.
        hold.travelTo(out, 0, span, hold.restore);
        return;
      }
      if (isPart) {
        restoreWhenOpened(popupEl, hold.restore);
        return;
      }
      hold.restore();
    };

    startDragToTravel(pointerDownEvent, {
      element: panelEl,
      axes,
      onStart: ({ axis: gestureAxis, sign, target }) => {
        const side = sideTowards(gestureAxis, sign);
        if (!side) {
          // Pushing the panel further in is not a travel: there is nowhere that
          // way, and reading it as one would make the panel lean at every
          // gesture that starts by going the wrong way.
          return false;
        }
        const size = distanceOut(panelEl, popupEl, side);
        if (!size) {
          return false;
        }
        // Something else with a better claim on the gesture: a scroller between
        // the finger and the panel, with room left that way.
        if (scrollRoomTowards(target, panelEl, gestureAxis, sign)) {
          return false;
        }
        hold = holdPanel(panelEl, { sides, axis: gestureAxis, isPart });
        distanceOutBySign.set(sign, size);
        const otherSide = sideTowards(gestureAxis, -sign);
        if (otherSide) {
          distanceOutBySign.set(
            -sign,
            distanceOut(panelEl, popupEl, otherSide),
          );
        }
        // Only the ways out lead anywhere: pulling towards a side the panel
        // does not leave by leans against a wall and comes back.
        return {
          size,
          travelBack: Boolean(sideTowards(gestureAxis, 1)),
          travelOn: Boolean(sideTowards(gestureAxis, -1)),
        };
      },
      onPull: ({ pulled }) => {
        hold.paint(pulled);
      },
      onEnd: ({ pulled, size, sign, travels, event }) => {
        if (travels) {
          const span = distanceOutBySign.get(sign);
          hold.travelTo(pulled, span * sign, span, () =>
            close(event, span * sign, span),
          );
          return;
        }
        hold.travelTo(pulled, 0, size, hold.restore);
      },
    });
  };
};

// The hand each panel is in, the last that took it.
const holdingByPanel = new WeakMap();
/**
 * A panel held by a hand: painted at a distance from where it rests, and sent
 * on its way once let go of. Its own transitions are off until `restore`.
 *
 * How far it stands from rest is a style — written on the panel while the
 * finger drives it, handed to the release travel as its two keyframes. The
 * gesture reports a distance in screen coordinates, which is exactly what a
 * translate takes; it goes through `transform` because the `translate` property
 * carries where the panel *stands* (applyNewPosition in visible_rect.js, which
 * owns it), so the pull composes under the placement instead of replacing it.
 */
const holdPanel = (panelEl, { sides, axis, isPart }) => {
  const styleAt = (distance) =>
    isPart
      ? { transform: translateOf(axis, distance) }
      : {
          transform: translateOf(axis, distance),
          clipPath: clipOf(sides, axis, distance),
        };
  const paint = (distance) => {
    Object.assign(panelEl.style, styleAt(distance));
  };
  panelEl.style.transitionProperty = "none";
  const holding = {};
  holdingByPanel.set(panelEl, holding);
  return {
    paint,
    restore: () => {
      // Taken again while it was still on its way: the panel is in that hand.
      if (holdingByPanel.get(panelEl) !== holding) {
        return;
      }
      holdingByPanel.delete(panelEl);
      panelEl.style.transform = "";
      panelEl.style.clipPath = "";
      panelEl.style.transitionProperty = "";
    },
    // The resting value is written first and the animation only covers the way
    // to it: both end on the same number, so nothing is seen changing when the
    // animation hands the panel back to its own style. `span` is the full travel
    // on that side, which the duration is a fraction of.
    travelTo: (from, to, span, onArrival) => {
      const covered = from > to ? from - to : to - from;
      paint(to);
      const animation = panelEl.animate([styleAt(from), styleAt(to)], {
        duration: (covered / span) * TRAVEL_DURATION,
        easing: "ease-out",
      });
      animation.finished.then(onArrival, () => {});
    },
  };
};

/**
 * The edge a popup pulled by a swipe comes in through: a hand going down brings
 * in what rests at the top.
 */
const sideBroughtInBy = (axis, sign) =>
  Object.keys(SWIPE_AXIS_BY_SIDE).find(
    (side) =>
      SWIPE_AXIS_BY_SIDE[side] === axis &&
      CLOSE_DIRECTION_BY_SIDE[side] === -sign,
  );

/**
 * The closed popup a --navi-open from `source` opens, when the hand going that
 * way can pull it in: one that leaves through that edge (`data-swipe-to-close`)
 * comes back in by it. Null otherwise. The popup must be built for the DOM to
 * say so (see popup_stand_in.js).
 */
export const findPopupPulledInBy = (source, axis, sign) => {
  const popupEl = findOpenTarget(source);
  const side = sideBroughtInBy(axis, sign);
  if (
    !popupEl ||
    popupEl.getAttribute("aria-expanded") === "true" ||
    !popupEl.matches(`[data-swipe-to-close~="${side}"]`)
  ) {
    return null;
  }
  return popupEl;
};

/**
 * Takes hold of a popup that has just been opened to be pulled in, all of it
 * still out. Called in the event that opened it, before anything is painted:
 * the entrance its `animation` started is given up, the hand is the entrance.
 *
 * @param {Element} popupEl
 * @param {{ axis: "x"|"y", sign: number, onLanded: () => void }} options
 *   `onLanded`: let go of, it went all the way in and is there to stay.
 * @returns {{ size: number, paint: (pulled: number) => void, letGo: (detail: {pulled: number, travels: boolean, event: Event}) => void }}
 *   `size` is what there is to pull for it to be in.
 */
export const holdPopupPulledIn = (popupEl, { axis, sign, onLanded }) => {
  const side = sideBroughtInBy(axis, sign);
  const hold = holdPanel(popupEl, { sides: [side], axis, isPart: false });
  // At rest while it is measured: an entrance may start it smaller.
  hold.paint(0);
  const size = distanceOut(popupEl, popupEl, side);
  const out = -size * sign;
  // Against the hand it resists like any travel with nothing that way, but
  // there is nothing to see past the edge.
  const distanceAt = (pulled) => (pulled * sign > 0 ? out + pulled : out);
  const isOpen = () => popupEl.getAttribute("aria-expanded") === "true";
  hold.paint(out);
  return {
    size,
    paint: (pulled) => {
      hold.paint(distanceAt(pulled));
    },
    letGo: ({ pulled, travels, event }) => {
      // Closed under the hand (Escape, a back): gone already.
      if (!isOpen()) {
        hold.restore();
        return;
      }
      if (travels) {
        hold.travelTo(distanceAt(pulled), 0, size, () => {
          hold.restore();
          onLanded();
        });
        return;
      }
      hold.travelTo(distanceAt(pulled), out, size, () => {
        if (isOpen()) {
          triggerNaviCommand(popupEl, "--navi-cancel", event);
        }
        if (isOpen()) {
          // Refused: it stays, so it comes in.
          hold.travelTo(out, 0, size, () => {
            hold.restore();
            onLanded();
          });
          return;
        }
        hold.restore();
      });
    },
  };
};

// What takes the popup out of sight: its own size, plus the gap a margin keeps
// between it and the edge it is pushed through — the room applyNewPosition
// publishes on that side. Travelling its size alone, a popup kept off its edge
// (a toast 12px above a bar) would stop with that much of itself still showing.
// A part of the popup is out of sight once past the popup's own edge, which
// clips it.
const distanceOut = (element, popupEl, side) => {
  const rect = element.getBoundingClientRect();
  if (element !== popupEl) {
    const popupRect = popupEl.getBoundingClientRect();
    if (side === "bottom") {
      return popupRect.bottom - rect.top;
    }
    if (side === "top") {
      return rect.bottom - popupRect.top;
    }
    if (side === "right") {
      return popupRect.right - rect.left;
    }
    return rect.right - popupRect.left;
  }
  const size = SWIPE_AXIS_BY_SIDE[side] === "x" ? rect.width : rect.height;
  const room = parseFloat(
    element.style.getPropertyValue(`--container-position-room-${side}`),
  );
  return Number.isNaN(room) ? size : size + room;
};
const restoreWhenOpened = (popupEl, restore) => {
  const observer = new MutationObserver(() => {
    if (popupEl.getAttribute("aria-expanded") !== "true") {
      return;
    }
    observer.disconnect();
    restore();
  });
  observer.observe(popupEl, { attributeFilter: ["aria-expanded"] });
};
const translateOf = (axis, distance) =>
  axis === "x"
    ? `translate(${distance}px, 0px)`
    : `translate(0px, ${distance}px)`;
// The same cut the entry/exit animation makes (popup_css.js), at a distance the
// finger decides instead of a transition: each edge the popup may leave by on
// the axis it travels, as popup_css.js placed it (--x-popup-cut-*-at-area — on
// the area's edge where a band of glass lies past it, 100vmax out where the
// window's own edge does the cutting), moved by what has been pulled towards
// it, so the cut holds that line while the box travels under it, whichever way.
// Every other side is left far outside the box — the pull never takes the popup
// past them, and cutting there would only shave what it legitimately paints
// outside its own box. Reading the policy from popup_css.js rather than the
// rooms keeps the release travel (a Web Animation on transform AND clip-path,
// two clocks) from animating a cut the entrance would not.
const UNCUT = "-100vmax";
const INSET_ORDER = ["top", "right", "bottom", "left"];
const clipOf = (sides, axis, distance) => {
  const insets = INSET_ORDER.map((side) => {
    if (!sides.includes(side) || SWIPE_AXIS_BY_SIDE[side] !== axis) {
      return UNCUT;
    }
    const towards = distance * CLOSE_DIRECTION_BY_SIDE[side];
    return `calc(var(--x-popup-cut-${side}-at-area, ${UNCUT}) + ${towards}px)`;
  });
  return `inset(${insets.join(" ")})`;
};
