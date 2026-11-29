/**
 * How many travels asked of a row are playing: a tab pressed under a
 * SlideContainer or a RouteTravel, the back button, whatever plays in its
 * `duration`. The page is not at rest while one plays (whenPageAtRest): what is
 * asked on behalf of another page would build or fetch in the middle of the
 * movement. A hand moving a row is not counted: it can pause between two screens
 * for as long as it likes.
 *
 * Apart from the rows so that whatever waits for the page to be at rest reads it
 * without bringing them along.
 */

import { signal } from "@preact/signals";

export const rowTravelsPlayingSignal = signal(0);

/**
 * @returns {() => void} the travel is over, whatever ended it. Told once: a
 *   second call does nothing.
 */
export const holdPageForRowTravel = () => {
  rowTravelsPlayingSignal.value++;
  let over = false;
  return () => {
    if (over) {
      return;
    }
    over = true;
    rowTravelsPlayingSignal.value--;
  };
};
