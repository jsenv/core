/**
 * Where an element shows in the page, for a picture of it drawn by a view
 * transition: pictures are drawn above everything and outside the boxes
 * clipping the element in the page, so what hides part of it there has to be
 * given back to its picture (see popup_lift.js, kept_in_view.js).
 *
 * A room is in viewport coordinates, and bounded by the viewport on a side
 * nothing else bounds: the clip slides from one end's room to the other's (see
 * view_transition_clip.js), and a side open to infinity at one end would only
 * reach the other end's edge on the last frame.
 */

// The fixed bars (fixed_bar.jsx), painted over the page: a box in the page
// shows between them only, unless it is in a bar.
export const FIXED_BAR_SELECTOR = ".navi_fixed_bar";
// What is shown in the top layer: above the page and its bars, and clipped by
// nothing around it.
export const TOP_LAYER_SELECTOR = ":modal, :popover-open";

const measureViewport = () => {
  return {
    top: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
    left: 0,
  };
};

// The room the fixed bars leave in the viewport.
export const measureRoomBetweenBars = () => {
  const room = measureViewport();
  for (const bar of document.querySelectorAll(FIXED_BAR_SELECTOR)) {
    const rect = bar.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      // Not displayed (a bar the app keeps for narrow screens): its rectangle
      // stands at the viewport's origin, and would leave no room at all.
      continue;
    }
    const area = bar.getAttribute("data-area");
    if (area === "top" && rect.bottom > room.top) {
      room.top = rect.bottom;
    } else if (area === "bottom" && rect.top < room.bottom) {
      room.bottom = rect.top;
    } else if (area === "left" && rect.right > room.left) {
      room.left = rect.right;
    } else if (area === "right" && rect.left < room.right) {
      room.right = rect.left;
    }
  }
  return room;
};

// Where `element` shows. Its picture is drawn on its own, above everything and
// outside the boxes clipping it in the page, so what hides part of it there is
// given back to the picture: the overflow of each ancestor it is placed in (a
// scroller, a local dialog's frame, the popup holding it), and for a box under
// the bars the bars painted over it. Nothing around the top layer clips what
// is in it, and the bars are under it; a box in a bar is painted with it, not
// under it. A box scrolled out of its scroller's view gets a room it is not
// in: hidden at that end, it is hidden in its picture too, and comes out from
// behind that edge on the way.
export const measureVisibleRoom = (element, roomBetweenBars) => {
  const topLayerElement = element.closest(TOP_LAYER_SELECTOR);
  const underTheBars = !topLayerElement && !element.closest(FIXED_BAR_SELECTOR);
  const room = underTheBars ? { ...roomBetweenBars } : measureViewport();
  let position = getComputedStyle(element).position;
  let child = element;
  while (child !== topLayerElement) {
    const ancestor = child.parentElement;
    // Their overflow is the viewport's, or clips at the document's whole size:
    // nothing that hides a box.
    if (
      !ancestor ||
      ancestor === document.body ||
      ancestor === document.documentElement
    ) {
      break;
    }
    child = ancestor;
    const style = getComputedStyle(ancestor);
    // No box of its own: it neither clips nor places anything.
    if (style.display === "contents") {
      continue;
    }
    if (!placesBox(style, position)) {
      continue;
    }
    position = style.position;
    cutRoomToOverflow(room, ancestor, style);
  }
  return room;
};

// Whether a box positioned `position` is placed in the element of `style`, or
// in a box inside it, so that this element's overflow clips it: an absolute
// box escapes the static ancestors up to the positioned one it is placed
// against, a fixed box every ancestor up to one framing fixed boxes.
const placesBox = (style, position) => {
  if (position === "absolute") {
    return style.position !== "static" || framesFixedBoxes(style);
  }
  if (position === "fixed") {
    return framesFixedBoxes(style);
  }
  return true;
};

// What makes an element the frame of the fixed boxes inside it, the viewport
// being their frame otherwise: a transform, a filter, a containment.
const FIXED_FRAME_PROPERTIES = [
  "transform",
  "translate",
  "rotate",
  "scale",
  "perspective",
  "filter",
];
const framesFixedBoxes = (style) => {
  for (const property of FIXED_FRAME_PROPERTIES) {
    if (style[property] !== "none") {
      return true;
    }
  }
  return (
    /paint|layout|strict|content/.test(style.contain) ||
    /transform|perspective|filter/.test(style.willChange)
  );
};

// Cuts `room` to the padding box of `element` on each axis its overflow clips:
// what it holds shows there, its border and scrollbars stay outside. An inline
// box clips nothing, overflow not applying to it.
const cutRoomToOverflow = (room, element, style) => {
  const { overflowX, overflowY } = style;
  if (style.display === "inline") {
    return;
  }
  if (overflowX === "visible" && overflowY === "visible") {
    return;
  }
  const rect = element.getBoundingClientRect();
  const left = rect.left + element.clientLeft;
  const top = rect.top + element.clientTop;
  if (overflowY !== "visible") {
    const bottom = top + element.clientHeight;
    if (top > room.top) {
      room.top = top;
    }
    if (bottom < room.bottom) {
      room.bottom = bottom;
    }
  }
  if (overflowX !== "visible") {
    const right = left + element.clientWidth;
    if (left > room.left) {
      room.left = left;
    }
    if (right < room.right) {
      room.right = right;
    }
  }
};
