/**
 * The snap a hand left running on a scroller, ended before a scroll asked for
 * is written or played.
 *
 * A scroller with a `scroll-snap-type` goes on moving once the hand has let go
 * (a fling, then the snap it ends on: about 600ms in Chrome), and the browser
 * plays that movement off the main thread. Chrome ignores an instant write
 * meanwhile and overwrites it, carries on through `scroll-snap-type: none` and
 * `overflow: hidden`, and a smooth write loses to the snap on a short trip (see
 * docs/mobile_touch.md, "A snap keeps running after the finger"). What ends it
 * in every engine is a box that is no scroller for two frames, `overflow: clip`:
 * the compositor has nothing left to play it on. Given back, the scroller
 * stands where it stood with nothing written, but WebKit still reads it at 0
 * for the rest of that task: a position is written a frame later.
 *
 * Two levels:
 * - `takeScrollerFromSnap` / `giveScrollerBack`, for whoever decides itself
 *   that a hand left its row moving, holds what the row shows still meanwhile,
 *   and gives it back when it is done (SlideContainer at the end of the travel
 *   it plays instead, RouteTravel once the snap is over). The scroller wears
 *   `navi-taken-from-snap` while taken: the rule that takes it, and the css
 *   holding its content;
 * - `endSnapLeftRunning`, which does all of it for a scroller a lifted finger
 *   left moving (a List sent somewhere): its content held by offsets, given
 *   back after two frames, what was asked run a frame later.
 *
 * A box that is no scroller draws its content from its start, so its content is
 * held where the scroll position had it: by offsets rather than a transform,
 * which would capture what it holds in `position: fixed`. A sticky element in it
 * has no scroller to stick to meanwhile. And a finger landing meanwhile starts
 * no scroll in Safari, since the scroll view does not exist when it lands.
 */

import { forgetFlight, isLeftMovingByFinger } from "./scroll_in_flight.js";
import { writeStyles } from "./write_styles.js";

export const TAKEN_FROM_SNAP_ATTRIBUTE = "navi-taken-from-snap";

// The take is a rule, not the scroller's inline style, for the reason the
// wheel tail's hold is (see wheel_tail.js): a scroll lock saving the inline
// overflow it finds would write the take back as it ends, for good. The
// attribute doubled to win over that hold, which hides the overflow: a snap
// carries on through `overflow: hidden`.
const css = /* css */ `
  [navi-taken-from-snap][navi-taken-from-snap] {
    overflow: clip !important;
  }
`;
import.meta.css = css;

const takenSet = new WeakSet();
const endingMap = new Map();

/**
 * Makes `scrollerEl` no scroller until it is given back, which ends whatever
 * the browser plays on it once the compositor hears it (see afterSnapEnded).
 * Its content is the caller's to hold where it stands.
 *
 * @param {HTMLElement} scrollerEl
 */
export const takeScrollerFromSnap = (scrollerEl) => {
  if (takenSet.has(scrollerEl)) {
    return;
  }
  scrollerEl.setAttribute(TAKEN_FROM_SNAP_ATTRIBUTE, "");
  takenSet.add(scrollerEl);
};

/**
 * A scroller again, standing where it stood when taken. Does nothing when it
 * is not taken.
 *
 * @param {HTMLElement} scrollerEl
 */
export const giveScrollerBack = (scrollerEl) => {
  if (!takenSet.delete(scrollerEl)) {
    return;
  }
  scrollerEl.removeAttribute(TAKEN_FROM_SNAP_ATTRIBUTE);
  // What the browser was playing on it is over, whether or not a "scrollend"
  // comes to say so.
  forgetFlight(scrollerEl);
};

/**
 * Whether `scrollerEl` is taken: its overflow and its scroll position say
 * nothing of where it stands.
 *
 * @param {Element} scrollerEl
 * @returns {boolean}
 */
export const isTakenFromSnap = (scrollerEl) => takenSet.has(scrollerEl);

/**
 * Calls back once a scroller taken now can be given back: the snap is over.
 *
 * @param {() => void} callback
 */
export const afterSnapEnded = (callback) => {
  afterFrames(2, callback);
};

/**
 * Calls back once a scroller given back now keeps a position written to it.
 *
 * @param {() => void} callback
 */
export const afterGivenBack = (callback) => {
  afterFrames(1, callback);
};

/**
 * Ends the snap a lifted finger left running on `scrollerEl`, and calls `then`
 * once a position written to it is kept. Answers whether it is ending one:
 * when it is not, `then` is not called, and the scroll is the caller's to write
 * at once. Asked again while it ends, it calls this `then` too; asked from a
 * `then`, the snap is over.
 *
 * @param {HTMLElement} scrollerEl
 * @param {HTMLElement} contentEl what the scroller shows, held where it stands
 *   while the scroller is none
 * @param {() => void} then
 * @returns {boolean}
 */
export const endSnapLeftRunning = (scrollerEl, contentEl, then) => {
  const ending = endingMap.get(scrollerEl);
  if (ending) {
    if (ending.over) {
      return false;
    }
    ending.callbacks.push(then);
    return true;
  }
  if (isTakenFromSnap(scrollerEl) || !isLeftMovingByFinger(scrollerEl)) {
    return false;
  }
  if (window.getComputedStyle(scrollerEl).scrollSnapType === "none") {
    return false;
  }
  // Physical on purpose: in a right-to-left scroller scrollLeft is negative,
  // and the content then stood that far to the right of where it is drawn
  // unscrolled.
  const restoreContent = writeStyles(contentEl, {
    position: "relative",
    left: `${-scrollerEl.scrollLeft}px`,
    top: `${-scrollerEl.scrollTop}px`,
  });
  takeScrollerFromSnap(scrollerEl);
  const endingNow = { callbacks: [then], over: false };
  endingMap.set(scrollerEl, endingNow);
  afterSnapEnded(() => {
    giveScrollerBack(scrollerEl);
    restoreContent();
    afterGivenBack(() => {
      endingNow.over = true;
      try {
        for (const callback of endingNow.callbacks) {
          callback();
        }
      } finally {
        endingMap.delete(scrollerEl);
      }
    });
  });
  return true;
};

/**
 * Whether `endSnapLeftRunning` is at work on `scrollerEl`, the frame after it
 * is given back included: what it says meanwhile is not where it stands.
 *
 * @param {Element} scrollerEl
 * @returns {boolean}
 */
export const isEndingSnap = (scrollerEl) => {
  const ending = endingMap.get(scrollerEl);
  return Boolean(ending) && !ending.over;
};

const afterFrames = (count, callback) => {
  if (count === 0) {
    callback();
    return;
  }
  requestAnimationFrame(() => {
    afterFrames(count - 1, callback);
  });
};
