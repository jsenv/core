/**
 * A row of pages the browser scrolls itself, and what is left to read from it.
 *
 * The hand is not interpreted here: the browser follows it, on its compositor,
 * and it alone knows what the page cannot be told (a notch from a trackpad, the
 * end of a stroke from its momentum, which scroller a stream is latched on). What
 * remains is reading where the row stands and when it has come to rest.
 *
 * Rows are measured off their pages rather than by rank and width: a row that
 * ends early (a page held, a SlideContainer's row ending at the neighbours of its
 * current slide) leaves what lies beyond out (`data-off-row`), and ranks would
 * then lie about where the others are. An `offsetLeft` is rounded,
 * but by half a pixel at most whatever the rank, which a rank multiplied by a
 * rounded width is not. It also ignores a transform: a row inside a popup still
 * growing into place measures as it will stand.
 *
 * Each scroller must be the offsetParent of its pages.
 *
 * A stroke that turns back is where the browser cannot be left to it. A row is cut
 * short at the neighbours of the screen a stroke sets off from, which holds a stroke
 * going one way to one screen; one that turned back has that screen in the middle of
 * what is left to cross, with only `scroll-snap-stop: always` to stop it there. Chrome
 * reads it from where the row stands some 50 to 95ms after the lift, and a row that
 * crosses the screen before that runs on to the one after. So such a lift is told
 * (`isOnItsWayBackTo`), and the row is taken from its momentum and brought back
 * (`durationOfWayBack`). A hand coming back rarely stops where it set off: carried a
 * little past it, the row is brought back too, or what momentum is left would take it to
 * the screen opposite.
 */

import { scrollRoomTowards } from "@jsenv/dom";

// What the rest of a scroll is worth while a page sits a rounding away from it.
const AT_REST_DISTANCE = 1;
// How long without a scroll event means the row stopped. The browser's word is
// not enough: Firefox says `scrollend` once, when the wheel goes quiet, some 200ms
// before its snap has finished and never again, and Safari before 26.2 does not
// say it at all.
const STOPPED_SILENCE = 150;
// How far a finger must have pulled one way for coming back to be a turn: past what a
// hand that only shook covers.
const TURN_PULL = 16;

const isOnRow = (page) =>
  page.offsetWidth > 0 && !page.hasAttribute("data-off-row");

// A page off the row is stacked under the one at rest, at its offsets: they
// cannot say the row rests on it. `sideways`: see readRowStretch.
export const restsOn = (scroller, page, { sideways } = {}) =>
  !page.hasAttribute("data-off-row") &&
  Math.abs(page.offsetLeft - scroller.scrollLeft) <= AT_REST_DISTANCE &&
  (sideways ||
    Math.abs(page.offsetTop - scroller.scrollTop) <= AT_REST_DISTANCE);

/**
 * @returns {Element|undefined} the page the row rests on, nothing while it stands
 *   between two: a hand can pause midway, and an engine may call that the end of
 *   a scroll.
 */
export const pageAtRest = (scroller, pages, options) =>
  pages.find((page) => isOnRow(page) && restsOn(scroller, page, options));

/**
 * Where the row stands between two neighbouring pages, on the side it has moved
 * to from `page`: a hand is not limited to the next one, so what it has passed
 * since is walked over. A map moves along one axis at a time, the one it has
 * moved furthest on.
 *
 * @param {object} [options]
 * @param {boolean} [options.sideways] - a row with one line, whatever `offsetTop` its
 *   pages read: a page pinned with `top` is still on it.
 * @returns {{base: Element, toward: Element|undefined, fraction: number, forward: boolean}}
 *   the last page the row has passed (`page` itself until then), the one after,
 *   and how far between the two from 0 to 1. Nothing `toward` past the last.
 */
export const readRowStretch = (scroller, pages, page, { sideways } = {}) => {
  const alongX =
    sideways ||
    Math.abs(scroller.scrollLeft - page.offsetLeft) >=
      Math.abs(scroller.scrollTop - page.offsetTop);
  const position = alongX ? "offsetLeft" : "offsetTop";
  const cross = alongX ? "offsetTop" : "offsetLeft";
  const scrolled = alongX ? scroller.scrollLeft : scroller.scrollTop;
  const forward = scrolled > page[position];
  const step = forward ? 1 : -1;
  const line = pages
    .filter(
      (candidate) =>
        isOnRow(candidate) && (sideways || candidate[cross] === page[cross]),
    )
    .sort((pageA, pageB) => pageA[position] - pageB[position]);
  let index = line.indexOf(page);
  let base = page;
  let toward = line[index + step];
  while (
    toward &&
    (forward ? toward[position] <= scrolled : toward[position] >= scrolled)
  ) {
    index += step;
    base = toward;
    toward = line[index + step];
  }
  const span = toward ? Math.abs(toward[position] - base[position]) : 0;
  const fraction = span ? Math.abs(scrolled - base[position]) / span : 0;
  return { base, toward, fraction, forward };
};

/**
 * Whether a lift sends the row back to `page`, the one its stroke set off from: the
 * finger pulled the row away from it, turned round, and let go before it was back, or
 * past it by less than half a box. Its momentum does not take it to the page opposite,
 * only a hand carrying it there does.
 *
 * @param {Element} page
 * @param {object} lift - what `onLeftToSnap` is told.
 * @returns {boolean}
 */
export const isOnItsWayBackTo = (page, lift) => {
  if (!lift.turnedBack) {
    return false;
  }
  return isHeadingTo(page, lift) || boxesFrom(page, lift) < 0.5;
};
const placeOn = (page, axis) =>
  axis === "x" ? page.offsetLeft : page.offsetTop;
const isHeadingTo = (page, { forward, axis, from }) => {
  const place = placeOn(page, axis);
  return forward ? from < place : from > place;
};
const boxesFrom = (page, { axis, from, box }) =>
  Math.abs(from - placeOn(page, axis)) / box;

// The longest a row takes to come back: a hand that lifts almost at rest.
export const WAY_BACK_MAX_MS = 300;
// How much faster than its mean speed an ease-out sets off (CSS_EASE_OUT).
const EASE_OUT_START = 1 / 0.58;
/**
 * How long a row sent back takes to stop, played on an ease-out: it goes on at the
 * speed the hand left it, slowing all the way. A hand that left it moving away gives it
 * no speed to go on at: it takes the longest.
 *
 * @param {number} boxes - what is left to cover.
 * @param {number} speed - in boxes per ms, negative away from the page (see
 *   `speedBackTo`). Not known (0): one box in WAY_BACK_MAX_MS.
 * @returns {number} ms
 */
export const durationOfWayBack = (boxes, speed) => {
  if (speed < 0) {
    return WAY_BACK_MAX_MS;
  }
  const duration =
    speed > 0 ? (boxes * EASE_OUT_START) / speed : boxes * WAY_BACK_MAX_MS;
  return duration > WAY_BACK_MAX_MS ? WAY_BACK_MAX_MS : duration;
};
/**
 * @param {Element} page
 * @param {object} lift - what `onLeftToSnap` is told.
 * @returns {number} the speed of the lift towards `page`, negative away from it.
 */
export const speedBackTo = (page, lift) =>
  isHeadingTo(page, lift) ? lift.speed : -lift.speed;

/**
 * @param {Element} scroller
 * @param {object} options
 * @param {(move: {finger: boolean, lifted: boolean}) => void} options.onScroll - the
 *   row moved. `finger`: a touch has come since the row last stopped, so a lift will
 *   say where it goes (`onLeftToSnap`). Without one (a trackpad, a wheel) nothing
 *   will. `lifted`: that finger has lifted and none has landed since: no hand moves
 *   the row, the snap the lift left running does.
 * @param {(event: Event|null, landing: {handLetGo: boolean}) => void} options.onLand -
 *   the row may have stopped. Read `pageAtRest` to know whether it stopped on a
 *   page. Heard more than once for one landing, so what it does must find nothing
 *   to do the second time. `handLetGo`: the hand is done with the row — the browser
 *   says the scroll ended, or a finger lifted and the row went still. Otherwise a
 *   hand may only be pausing (a trackpad's fingers resting, which nothing tells).
 * @param {(lift: {forward: boolean, turnedBack: boolean, axis: "x"|"y", from: number, box: number, speed: number, frameMs: number}) => void} [options.onLeftToSnap] -
 *   a finger has lifted and the row moves: snapping plays out what the browser has
 *   decided and does not turn round, so `forward` is where it is going. `turnedBack`:
 *   the finger had pulled the row the other way before (past TURN_PULL, or it lifted on
 *   that side). `from`: where the row stood on that axis at the lift. `box`: how long a
 *   page is on it, in px. `speed`: in boxes per ms, over the last frame, `frameMs` long.
 *   Heard once per lift, after `onScroll`. A trackpad has no lift, and never says this.
 * @param {() => void} [options.onFingerTakes] - a finger scrolls the row from here:
 *   the browser has taken its touch for a pan (pointercancel), along an axis the row
 *   scrolls on, and nothing inside the row has room that way. What the row was
 *   playing stops there, a snap a lift left running included, and a scroll position
 *   written now is kept. Before, the browser carries that snap on through a write
 *   and overwrites it; a touch alone does not stop it. Heard once per touch at most.
 * @returns {() => void} stop listening.
 */
export const watchRowScroll = (
  scroller,
  { onScroll, onLand, onLeftToSnap, onFingerTakes },
) => {
  let stoppedTimeout = null;
  let touching = false;
  let touchedSinceStop = false;
  let liftedAt = null;
  // Where the touch landed and where it last was, for the way it pans.
  let touchStart = null;
  let touchAt = null;
  // How far it has been from there, each way.
  let touchReach = null;
  let panTold = false;
  // Where the row stood at the last two frames that moved it, for its speed.
  let stood = null;
  let stoodBefore = null;
  const landOnSilence = () => {
    liftedAt = null;
    // A finger holding the row still: nothing has stopped.
    if (!touching) {
      const fingerLifted = touchedSinceStop;
      touchedSinceStop = false;
      onLand(null, { handLetGo: fingerLifted });
    }
  };
  const onScrollEnd = (scrollEndEvent) => {
    onLand(scrollEndEvent, { handLetGo: !touching });
  };
  const armSilence = () => {
    clearTimeout(stoppedTimeout);
    stoppedTimeout = setTimeout(landOnSilence, STOPPED_SILENCE);
  };
  const onScrollEvent = () => {
    stoodBefore = stood;
    stood = {
      left: scroller.scrollLeft,
      top: scroller.scrollTop,
      at: document.timeline.currentTime,
    };
    onScroll({
      finger: touchedSinceStop,
      lifted: touchedSinceStop && !touching,
    });
    armSilence();
    if (!liftedAt) {
      return;
    }
    const lift = liftedAt;
    const movedX = scroller.scrollLeft - lift.left;
    const movedY = scroller.scrollTop - lift.top;
    // A map moves along one axis at a time.
    const axis = Math.abs(movedX) >= Math.abs(movedY) ? "x" : "y";
    const moved = axis === "x" ? movedX : movedY;
    if (Math.abs(moved) < AT_REST_DISTANCE) {
      return;
    }
    liftedAt = null;
    const forward = moved > 0;
    const pulled = axis === "x" ? lift.pulledX : lift.pulledY;
    // The row scrolls against the finger: going forward, it was pulled the other way by
    // a finger gone right or down.
    const pulledOtherWay =
      axis === "x"
        ? forward
          ? touchReach.right
          : touchReach.left
        : forward
          ? touchReach.down
          : touchReach.up;
    onLeftToSnap?.({
      forward,
      // Read off the finger: the position the row is known to have at a lift is a
      // frame or two behind the finger's, and a row taken while it still snaps has
      // come from one side without the finger having turned.
      turnedBack: pulled * moved < 0 || pulledOtherWay >= TURN_PULL,
      axis,
      from: axis === "x" ? lift.left : lift.top,
      box: axis === "x" ? scroller.clientWidth : scroller.clientHeight,
      ...readPace(axis),
    });
  };
  const readPace = (axis) => {
    const frameMs = stoodBefore ? stood.at - stoodBefore.at : 0;
    const box = axis === "x" ? scroller.clientWidth : scroller.clientHeight;
    if (!frameMs || !box) {
      return { speed: 0, frameMs: 0 };
    }
    const side = axis === "x" ? "left" : "top";
    const boxes = Math.abs(stood[side] - stoodBefore[side]) / box;
    return { speed: boxes / frameMs, frameMs };
  };
  const onTouchEnd = (touchEvent) => {
    touching = touchEvent.touches.length > 0;
    if (!touching) {
      const [touch] = touchEvent.changedTouches;
      liftedAt = {
        left: scroller.scrollLeft,
        top: scroller.scrollTop,
        // How far the finger lifts from where it landed, as the row scrolls: against it.
        pulledX: touchStart.x - touch.clientX,
        pulledY: touchStart.y - touch.clientY,
      };
      armSilence();
    }
  };
  const onTouchStart = (touchEvent) => {
    touching = true;
    touchedSinceStop = true;
    liftedAt = null;
    clearTimeout(stoppedTimeout);
    panTold = false;
    const [touch] = touchEvent.touches;
    touchStart = touchAt = { x: touch.clientX, y: touch.clientY };
    touchReach = { left: 0, right: 0, up: 0, down: 0 };
    // Listened for on what the finger landed on, where the end of a touch is always
    // told: a page changing under the finger may have taken it out of the document by
    // then, and nothing comes up to the row from there.
    const { target } = touchEvent;
    const onMove = (moveEvent) => {
      const [movedTouch] = moveEvent.touches;
      if (movedTouch) {
        touchAt = { x: movedTouch.clientX, y: movedTouch.clientY };
        const dx = touchAt.x - touchStart.x;
        const dy = touchAt.y - touchStart.y;
        touchReach.left = Math.max(touchReach.left, -dx);
        touchReach.right = Math.max(touchReach.right, dx);
        touchReach.up = Math.max(touchReach.up, -dy);
        touchReach.down = Math.max(touchReach.down, dy);
      }
    };
    const onEnd = (endEvent) => {
      target.removeEventListener("touchmove", onMove);
      target.removeEventListener("touchend", onEnd);
      target.removeEventListener("touchcancel", onEnd);
      onTouchEnd(endEvent);
    };
    target.addEventListener("touchmove", onMove, { passive: true });
    target.addEventListener("touchend", onEnd, { passive: true });
    target.addEventListener("touchcancel", onEnd, { passive: true });
  };
  // Told after the move that set the pan off, which says its way.
  const onPointerCancel = (pointerEvent) => {
    if (pointerEvent.pointerType !== "touch" || !touchStart || panTold) {
      return;
    }
    panTold = true;
    const dx = touchAt.x - touchStart.x;
    const dy = touchAt.y - touchStart.y;
    const axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
    const { overflowX, overflowY } = getComputedStyle(scroller);
    const overflow = axis === "x" ? overflowX : overflowY;
    if (
      (overflow !== "auto" && overflow !== "scroll") ||
      scrollRoomTowards(
        pointerEvent.target,
        scroller,
        axis,
        Math.sign(axis === "x" ? dx : dy),
      )
    ) {
      return;
    }
    onFingerTakes?.();
  };
  scroller.addEventListener("scroll", onScrollEvent, { passive: true });
  scroller.addEventListener("scrollend", onScrollEnd);
  scroller.addEventListener("touchstart", onTouchStart, { passive: true });
  scroller.addEventListener("pointercancel", onPointerCancel);
  return () => {
    clearTimeout(stoppedTimeout);
    scroller.removeEventListener("scroll", onScrollEvent);
    scroller.removeEventListener("scrollend", onScrollEnd);
    scroller.removeEventListener("touchstart", onTouchStart);
    scroller.removeEventListener("pointercancel", onPointerCancel);
  };
};
