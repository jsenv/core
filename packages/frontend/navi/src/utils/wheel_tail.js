/**
 * The wheel a hand has already let go of, kept off a scroll a press asked for.
 *
 * Thrown on a trackpad (or a Magic Mouse), a scroller keeps scrolling once the
 * fingers lift: the system sends wheel events for a second or two more, each
 * smaller than the last. A press meanwhile sending the scroller somewhere (a
 * tab bringing its list back to the start) is overtaken by them: the scroller
 * sets off, and the tail carries it back. Measured with trackpad events posted
 * through macOS, a smooth `scrollTo(0)` asked mid-tail ended 116px from the
 * top in Chrome 156 and 413px in WebKit 27.2. Firefox 157 is not concerned:
 * its own scroll wins over the tail.
 *
 * The tail cannot be refused. In Chrome and WebKit only the first wheel event
 * of a gesture is cancelable, and the rest are dispatched `cancelable: false`
 * whatever listens. So the scroller is taken from the wheel instead:
 * `overflow: hidden` until the tail is over. A script still scrolls it, the
 * wheel no longer does. Chrome then drops the rest of the tail; WebKit hands
 * it to the scroller around (the page, when the page can scroll). Given back
 * before the tail is over, the scroller is carried again from where it stands.
 * Chrome scrolls the tail off the main thread, where the hold arrives at the
 * next commit: a step already on its way still lands, after what the press
 * wrote that frame (2v2, Chrome 157: 50 to 140px, 12 runs in 20).
 *
 * `scrollbar-gutter: stable` keeps the room of the scrollbar the hold hides:
 * a list whose width changes reflows every item it draws. Where the room
 * cannot be kept (the document's own classic scrollbar, in Chrome 161: no
 * `scrollbar-gutter` on the root holds it), the scroller is left to the tail
 * rather than reflowed, unless the caller lets padding take the room (see
 * `padRoom`): the document taken as a page lands, whose content keeps its
 * width while the scrollbar is away.
 *
 * Held or not, the tail is heard to its end: its events are a hand that let
 * go, not one reaching for the page (see isWheelTail). The tail is over at the
 * first silence, or at the first event of a new gesture: fingers landing on the
 * trackpad end the momentum, and the new gesture's first event is the one that
 * is cancelable, some time after the tail's last. A cancelable event a frame
 * after the one before, going the same way, is still the tail: Firefox 162
 * makes the first event after a blocking listener appears cancelable, WebKit
 * 27.2 the first after the scroller it was latched on left the page.
 */

import { readWheelHand } from "./scroll_in_flight.js";

// A tail sends an event every frame until it dies out, and Chrome coalesces
// them while the main thread is busy: a gap this long is the end of it.
const WHEEL_SILENCE = 150;
// A tail's events come a frame or so apart, timed by the system; a new
// gesture's first event comes once fingers landed and moved, later than that.
const TAIL_STEP_GAP = 34;

// The hold is a rule, not the scroller's inline style. What else writes the
// overflow there — a scroll lock, a UI transition keeping an intermediate
// scrollbar away — saves the inline value it finds and writes it back as it
// ends: finding the hold's, it would write it back after the hold, for good.
// Important, so the overflow the scroller is given, inline too, gives way.
// The padding taking the room is a custom property inline, which nothing else
// writes.
const css = /* css */ `
  [navi-wheel-tail-held] {
    overflow: hidden !important;
  }
  [navi-wheel-tail-held="keep-room"] {
    scrollbar-gutter: stable !important;
  }
  [navi-wheel-tail-held="pad-room"] {
    padding-inline-end: var(--navi-wheel-tail-room) !important;
  }
`;
import.meta.css = css;
const HELD_ATTRIBUTE = "navi-wheel-tail-held";
const ROOM_PROPERTY = "--navi-wheel-tail-room";

// The tail heard, from a scroller asked to be taken from it to its end, with
// the scrollers held off it and its last event that moved. One wheel turns at
// a time: one tail.
let tail = null;

/**
 * Takes the scroller from a wheel still moving it, for the length of what the
 * wheel has left. Does nothing when no wheel is moving it. A wheel moving
 * another scroller is only heard to its end (see isWheelTail).
 *
 * @param {Element} scrollerEl
 * @param {{ padRoom?: boolean }} [options] `padRoom`: where the scrollbar's
 * room cannot be kept, padding takes it, rather than leaving the scroller to
 * the tail. What spans the viewport (`position: fixed`) still gains the room.
 */
export const holdOffWheelTail = (scrollerEl, { padRoom = false } = {}) => {
  if (tail && tail.held.has(scrollerEl)) {
    return;
  }
  const wheelHand = readWheelHand();
  if (!wheelHand || performance.now() - wheelHand.timeStamp > WHEEL_SILENCE) {
    return;
  }
  hearTail(wheelHand);
  if (wheelHand.scroller !== scrollerEl) {
    return;
  }
  const { clientWidth, clientHeight } = scrollerEl;
  // An application's own gutter is left as it is: it already keeps the room.
  const ownGutter =
    window.getComputedStyle(scrollerEl).scrollbarGutter !== "auto";
  scrollerEl.setAttribute(HELD_ATTRIBUTE, ownGutter ? "" : "keep-room");
  if (scrollerEl.clientHeight !== clientHeight) {
    scrollerEl.removeAttribute(HELD_ATTRIBUTE);
    return;
  }
  const roomGained = scrollerEl.clientWidth - clientWidth;
  if (roomGained !== 0) {
    if (!padRoom || roomGained < 0) {
      scrollerEl.removeAttribute(HELD_ATTRIBUTE);
      return;
    }
    const padding = parseFloat(
      window.getComputedStyle(scrollerEl).paddingInlineEnd,
    );
    scrollerEl.style.setProperty(ROOM_PROPERTY, `${padding + roomGained}px`);
    scrollerEl.setAttribute(HELD_ATTRIBUTE, "pad-room");
  }
  tail.held.add(scrollerEl);
};

/**
 * Whether the wheel events reaching `scrollerEl` are the tail it is held off:
 * a hand that let go, not one reaching for it.
 *
 * @param {Element} scrollerEl
 * @returns {boolean}
 */
export const isWheelTailHeld = (scrollerEl) =>
  tail !== null && tail.held.has(scrollerEl);

/**
 * Whether `event` is what is left of a hand that let go, while a tail is heard
 * (see holdOffWheelTail). One wheel turns at a time, and the first event of a
 * new gesture is the cancelable one (it ends the tail, see onWheel): a wheel
 * event that cannot be cancelled meanwhile, or that continues the tail, is the
 * tail, whatever it reaches — a box under the pointer as the page changed
 * included, and a scroller the tail could not be taken from.
 *
 * @param {Event} event
 * @returns {boolean}
 */
export const isWheelTail = (event) => {
  if (event.type !== "wheel" || tail === null) {
    return false;
  }
  return !event.cancelable || continuesTail(event);
};

const hearTail = (wheelHand) => {
  if (tail) {
    armSilence();
    return;
  }
  tail = {
    held: new Set(),
    silenceTimeout: null,
    last: {
      timeStamp: wheelHand.timeStamp,
      deltaX: wheelHand.deltaX,
      deltaY: wheelHand.deltaY,
    },
  };
  armSilence();
  // Not passive: whether an event is cancelable is what tells a new gesture,
  // and a page with no blocking listener gets none that are.
  window.addEventListener("wheel", onWheel, {
    capture: true,
    passive: false,
  });
};

const armSilence = () => {
  clearTimeout(tail.silenceTimeout);
  tail.silenceTimeout = setTimeout(endTail, WHEEL_SILENCE);
};

// A frame or so after the tail's last event, and going its way: no axis turns
// back, nor starts moving.
const continuesTail = (e) => {
  const { last } = tail;
  return (
    e.timeStamp - last.timeStamp <= TAIL_STEP_GAP &&
    goesOn(e.deltaX, last.deltaX) &&
    goesOn(e.deltaY, last.deltaY)
  );
};
const goesOn = (delta, lastDelta) => delta === 0 || delta * lastDelta > 0;

const onWheel = (e) => {
  const continues = continuesTail(e);
  if (e.deltaX !== 0 || e.deltaY !== 0) {
    tail.last = { timeStamp: e.timeStamp, deltaX: e.deltaX, deltaY: e.deltaY };
  }
  if (!e.cancelable) {
    armSilence();
    return;
  }
  // Which scroller a gesture goes to is decided at its first event, and a held
  // one is passed over for the one around it: refused here, a new gesture
  // starts at its next event, on the scroller given back. Refused as well, the
  // tail's own cancelable event, which the hold refuses anyway.
  for (const scrollerEl of tail.held) {
    if (scrollerEl.contains(e.target)) {
      e.preventDefault();
    }
  }
  if (continues) {
    armSilence();
    return;
  }
  endTail();
};

const endTail = () => {
  clearTimeout(tail.silenceTimeout);
  for (const scrollerEl of tail.held) {
    scrollerEl.removeAttribute(HELD_ATTRIBUTE);
    scrollerEl.style.removeProperty(ROOM_PROPERTY);
  }
  tail = null;
  window.removeEventListener("wheel", onWheel, { capture: true });
};
