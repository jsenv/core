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
 */

import { scrollRoomTowards } from "@jsenv/dom";

// What the rest of a scroll is worth while a page sits a rounding away from it.
const AT_REST_DISTANCE = 1;
// How long without a scroll event means the row stopped. The browser's word is
// not enough: Firefox says `scrollend` once, when the wheel goes quiet, some 200ms
// before its snap has finished and never again, and Safari before 26.2 does not
// say it at all.
const STOPPED_SILENCE = 150;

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
 * @param {(forward: boolean) => void} [options.onLeftToSnap] - a finger has lifted
 *   and the row moves: snapping plays out what the browser has decided and does not
 *   turn round, so this is where it is going. Heard once per lift, after `onScroll`.
 *   A trackpad has no lift, and never says this.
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
    onScroll({
      finger: touchedSinceStop,
      lifted: touchedSinceStop && !touching,
    });
    armSilence();
    if (!liftedAt) {
      return;
    }
    // A map moves along one axis at a time, so the two add up to the one it moves on.
    const moved =
      scroller.scrollLeft - liftedAt.left + (scroller.scrollTop - liftedAt.top);
    if (Math.abs(moved) < AT_REST_DISTANCE) {
      return;
    }
    liftedAt = null;
    onLeftToSnap?.(moved > 0);
  };
  const onTouchEnd = (touchEvent) => {
    touching = touchEvent.touches.length > 0;
    if (!touching) {
      liftedAt = { left: scroller.scrollLeft, top: scroller.scrollTop };
      armSilence();
    }
  };
  const onTouchStart = (touchEvent) => {
    touching = true;
    touchedSinceStop = true;
    liftedAt = null;
    clearTimeout(stoppedTimeout);
    const [touch] = touchEvent.touches;
    touchStart = touchAt = touch && { x: touch.clientX, y: touch.clientY };
    // Listened for on what the finger landed on, where the end of a touch is always
    // told: a page changing under the finger may have taken it out of the document by
    // then, and nothing comes up to the row from there.
    const { target } = touchEvent;
    const onMove = (moveEvent) => {
      const [movedTouch] = moveEvent.touches;
      if (movedTouch) {
        touchAt = { x: movedTouch.clientX, y: movedTouch.clientY };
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
    if (pointerEvent.pointerType !== "touch" || !touchStart) {
      return;
    }
    const dx = touchAt.x - touchStart.x;
    const dy = touchAt.y - touchStart.y;
    touchStart = null;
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
