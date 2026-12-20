/**
 * Elements whose picture stays inside what the page shows of them, in whatever
 * view transition is started (start_view_transition_polyfill.js).
 *
 * A named element is drawn above the whole page, outside the boxes clipping it
 * there and over the bars painted over it. Nested groups give what moves the
 * edge of the box holding it (see "What moves inside a box stays inside the
 * box" in the animations skill), but that box is a picture too: a list standing
 * taller than the scroller around it, half under a fixed bar, is drawn whole.
 * So its group is cut to the room the page leaves it, measured in each of the
 * two states.
 *
 * Measured rather than nested one level further up, in the box that clips it: a
 * name lifts that box out of the page for the movement, over whatever the page
 * paints over it, and the box is not navi's to name. A bar clips nothing, and
 * no nesting brings a picture back under it.
 *
 * A room is a rectangle, and what stands over the element does not always stop
 * at one: a bar's shadow, a toast (see photographed_apart.js).
 */

import { photographPageApart } from "./photographed_apart.js";
import { animateViewTransitionGroupClip } from "./view_transition_clip.js";
import { measureRoomBetweenBars, measureVisibleRoom } from "./visible_room.js";

const nameByElementMap = new Map();

/**
 * @param {Element} element
 * @param {string} name The `view-transition-name` its stylesheet gives it.
 * @returns {() => void}
 */
export const keepPictureInView = (element, name) => {
  nameByElementMap.set(element, name);
  return () => {
    nameByElementMap.delete(element);
  };
};

// What a transition does with them. Created right before it starts, which is
// when the names are settled; then `update` is its callback: the state being
// left is read once its pictures are taken, the change made, and the names
// settled for the state arriving. `clip` once the pictures of both states are
// up, `release` when the transition is over.
export const createPictureKeeper = () => {
  const apart = photographPageApart(nameByElementMap);
  let placesLeft = null;
  let clips = [];
  return {
    update: (updateCallback) => {
      placesLeft = readPlaces();
      if (!apart) {
        return updateCallback();
      }
      return apart.settleAfter(updateCallback());
    },
    clip: () => {
      apart?.hold();
      const placesArrived = readPlaces();
      const names = new Set([...placesLeft.keys(), ...placesArrived.keys()]);
      for (const name of names) {
        clips.push(
          animateViewTransitionGroupClip({
            name,
            from: placesLeft.get(name),
            to: placesArrived.get(name),
          }),
        );
      }
    },
    release: () => {
      apart?.release();
      for (const clip of clips) {
        clip.cancel();
      }
      clips = [];
    },
  };
};

const readPlaces = () => {
  const placeByNameMap = new Map();
  let roomBetweenBars = null;
  for (const [element, name] of nameByElementMap) {
    // The stylesheet decides whether the element is named (the browser, the
    // movement being played), and what is not displayed is not photographed.
    if (
      getComputedStyle(element).viewTransitionName !== name ||
      !element.checkVisibility()
    ) {
      continue;
    }
    if (!roomBetweenBars) {
      roomBetweenBars = measureRoomBetweenBars();
    }
    placeByNameMap.set(name, {
      box: element.getBoundingClientRect(),
      room: measureVisibleRoom(element, roomBetweenBars),
    });
  }
  return placeByNameMap;
};
