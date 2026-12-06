/**
 * How many `<Box mount="after-paint">` still wait for the paint to build what
 * they hold. The page is not at rest until they have (whenPageAtRest): what
 * they hold is the page's own, and starts reading once built — a list below the
 * first screen asks for its items then. Counted from the box's commit, the wait
 * is there before the paint the build follows: one asked for by a wait that
 * started earlier would come first, and find nothing reading.
 *
 * A `<Box mount="near">` is not counted: one its scroller never brings within
 * reach is never built.
 *
 * Apart from the boxes so that whatever waits for the page to be at rest reads
 * it without bringing them along.
 */

import { signal } from "@preact/signals";

export const afterPaintBoxesWaitingSignal = signal(0);

/**
 * @returns {() => void} the box built what it holds, or left: called again, it
 *   does nothing.
 */
export const addAfterPaintBoxWaiting = () => {
  afterPaintBoxesWaitingSignal.value++;
  let done = false;
  return () => {
    if (done) {
      return;
    }
    done = true;
    afterPaintBoxesWaitingSignal.value--;
  };
};
