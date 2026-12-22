/**
 * The reader reaching for what scrolls: a hand put down on it, a wheel, a key.
 * Told by the hand rather than by a scroll event, which the page arriving or
 * content changing size fires as much as the reader does. An event made by
 * code is not the reader's, and neither is the momentum of a hand that let go
 * before (see isWheelTail).
 *
 * One reading for every scroll that gives way to the reader: the document's
 * position put back (scroll_restoration.js), a box's (box_scroll_memory.jsx),
 * a list's place and the reveal it waits on (list.jsx).
 */

import { isWheelTail } from "./wheel_tail.js";

const READER_REACH_EVENTS = ["pointerdown", "touchstart", "wheel", "keydown"];

/**
 * @param {EventTarget} target - what the reach is heard on, with everything it
 *   contains
 * @param {(event: Event) => void} onReach
 * @param {{ capture?: boolean }} [options] - capture (the default) hears the
 *   reach before whatever the event itself asks
 * @returns {() => void} stops listening
 */
export const observeReaderReach = (
  target,
  onReach,
  { capture = true } = {},
) => {
  const onEvent = (event) => {
    if (!event.isTrusted || isWheelTail(event)) {
      return;
    }
    onReach(event);
  };
  for (const type of READER_REACH_EVENTS) {
    target.addEventListener(type, onEvent, { capture, passive: true });
  }
  return () => {
    for (const type of READER_REACH_EVENTS) {
      target.removeEventListener(type, onEvent, { capture });
    }
  };
};
