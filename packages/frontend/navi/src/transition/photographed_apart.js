/**
 * What navi stands over a kept element (kept_in_view.js) — a bar, a toast, a
 * modal — kept over its pictures for the length of a view transition.
 *
 * The browser draws the pictures of named elements over the one picture it
 * takes of the rest of the page, and what stands over the element at rest is in
 * that one. Named as well, it has a picture of its own, ranked as it is painted
 * at rest. So it is marked for the length of the transition, and the css that
 * names the items names what is marked (list.jsx):
 *
 * - A fixed bar paints outside its box, over the page: its shadow, a button
 *   standing up out of it. Its shadow alone is photographed; the bar whole when
 *   something stands out of it, which its shadow would be drawn over. Not in
 *   every case: a picture of the bar hides what the application stands over the
 *   bar (a banner, the dev server's ribbon).
 * - A popup in the top layer: a popover and the wall it paints, a toast, a
 *   callout, a dialog without a wall. One open in both states is shown by the
 *   picture of the state being left, held still, and not live: the browser gives
 *   up on the whole transition when an element it draws live is gone before the
 *   end, and a toast goes by itself.
 * - A modal cannot be named with its wall, which is a pseudo-element. The other
 *   way round: what the page holds under it is not named, and stays in the
 *   picture the modal is painted over.
 *
 * Left out:
 * - A popup with layer="local", in the page and maybe clipped there: its picture
 *   would not be.
 * - A popup opened while the pictures move: the browser reads the names once.
 */

import {
  FIXED_BAR_SELECTOR,
  measureRoomBetweenBars,
  measureVisibleRoom,
  TOP_LAYER_SELECTOR,
} from "./visible_room.js";

// Holds the name of the element's picture, which the css gives it.
const APART_ATTRIBUTE = "data-navi-photographed-apart";
// Worn by a popup whose picture stands for it: the css leaves it unpainted.
const HELD_ATTRIBUTE = "data-navi-picture-held";
// Read by the stylesheet naming the kept element, which then does not.
const UNDER_MODAL_ATTRIBUTE = "data-navi-under-modal";

// Worn by the root while the pages move, or a popup lifts. A route transition
// photographs bars and popups itself (nav/transition_furniture.js), and the
// picture of a popup lifting ranks where its anchor stood in the page: under
// whatever has a picture of its own.
const LEFT_ALONE_SELECTOR =
  "[data-navi-route-transition], [data-navi-popup-lift]";
// navi's own, and not all of what is shown as a popover: the copy a drag
// carries is in one too, and has a name already.
const POPUP_SELECTOR =
  ".navi_popover, .navi_popover_backdrop, .navi_dialog, .navi_callout";

let nameCount = 0;
const createName = () => {
  nameCount++;
  return `navi-photographed-apart-${nameCount}`;
};

// One transition at a time: starting one skips the one before, whose end comes
// after the marks of the new one are written, and must leave them.
let photographInProgress = null;

/**
 * @param {Map<Element, string>} nameByElementMap The kept elements.
 * @returns {{settleAfter: (updated: any) => Promise<any>, hold: () => void, release: () => void}|null}
 *   null when nothing in the page is kept, or drawn apart: the css names
 *   the kept elements only where groups can be nested.
 */
export const photographPageApart = (nameByElementMap) => {
  photographInProgress?.release();
  if (
    nameByElementMap.size === 0 ||
    !CSS.supports("view-transition-group", "contain")
  ) {
    return null;
  }
  const kept = Array.from(nameByElementMap.keys());
  const marked = new Map();
  const mark = (element, attribute, value = "") => {
    element.setAttribute(attribute, value);
    marked.set(element, attribute);
  };
  const unmark = (element) => {
    element.removeAttribute(marked.get(element));
    marked.delete(element);
  };
  const photographApart = (element) => {
    const name = createName();
    mark(element, APART_ATTRIBUTE, name);
    return name;
  };

  if (document.querySelector(":modal")) {
    for (const element of kept) {
      if (!element.closest(TOP_LAYER_SELECTOR)) {
        mark(element, UNDER_MODAL_ATTRIBUTE);
      }
    }
  }
  const leftAlone = document.documentElement.matches(LEFT_ALONE_SELECTOR);
  // The ones named, and so drawn over the page.
  const named = kept.filter((element) => !marked.has(element));
  const popupsLeaving = new Map();
  if (!leftAlone && named.length > 0) {
    // Everything is read before the first write: a read after it would have the
    // browser settle the page again.
    const barParts = findBarsOver(named).map((bar) =>
      holdsItsContent(bar) ? bar.querySelector(BAR_SHADOW_SELECTOR) : bar,
    );
    const popups = findPopupsOver(named, isShownInTopLayer);
    const rects = popups.map((popup) => popup.getBoundingClientRect());
    for (const barPart of barParts) {
      photographApart(barPart);
    }
    popups.forEach((popup, index) => {
      popupsLeaving.set(popup, {
        name: photographApart(popup),
        rect: rects[index],
      });
    });
  }
  const namesHeld = [];
  const holds = [];

  const photograph = {
    // The popups of the state arriving. One the update closed is let go of, and
    // its picture fades out; it can be shown still, for its exit. One the update
    // opened comes in live. One open in both is held, unless the picture is not
    // the whole of it: it has moved, or a kept element in it is drawn live.
    settleAfter: async (updated) => {
      const result = await updated;
      if (leftAlone) {
        return result;
      }
      // A popup opens in an effect of the render the update asked for, and no
      // promise says when that is done: past the microtasks, it is.
      await new Promise((resolve) => {
        setTimeout(resolve);
      });
      if (photographInProgress !== photograph) {
        return result;
      }
      const popupsArriving = findPopupsOver(
        named.filter((element) => element.isConnected),
        isOpenInTopLayer,
      );
      const rects = popupsArriving.map((popup) =>
        popup.getBoundingClientRect(),
      );
      for (const [popup, { name, rect }] of popupsLeaving) {
        const index = popupsArriving.indexOf(popup);
        if (index === -1) {
          unmark(popup);
        } else if (
          isSameRect(rects[index], rect) &&
          !named.some((element) => popup.contains(element))
        ) {
          unmark(popup);
          mark(popup, HELD_ATTRIBUTE);
          namesHeld.push(name);
        }
      }
      for (const popup of popupsArriving) {
        if (!popupsLeaving.has(popup)) {
          photographApart(popup);
        }
      }
      return result;
    },
    // Once the pictures are up: the browser fades out one that only the state
    // being left has.
    hold: () => {
      for (const name of namesHeld) {
        holds.push(
          document.documentElement.animate(
            { opacity: [1, 1] },
            {
              duration: 0,
              fill: "both",
              pseudoElement: `::view-transition-old(${name})`,
            },
          ),
        );
      }
    },
    release: () => {
      for (const hold of holds) {
        hold.cancel();
      }
      if (photographInProgress !== photograph) {
        return;
      }
      photographInProgress = null;
      for (const element of [...marked.keys()]) {
        unmark(element);
      }
    },
  };
  photographInProgress = photograph;
  return photograph;
};

/**
 * For a route transition, which names bars and popups itself: it reads a name on
 * one as the application's, and leaves it alone.
 */
export const givePageBack = () => {
  photographInProgress?.release();
};

const findBarsOver = (named) => {
  const someUnderBars = named.some(
    (element) =>
      !element.closest(TOP_LAYER_SELECTOR) &&
      !element.closest(FIXED_BAR_SELECTOR),
  );
  if (!someUnderBars) {
    return [];
  }
  return Array.from(document.querySelectorAll(FIXED_BAR_SELECTOR));
};

const BAR_SHADOW_SELECTOR = ":scope > .navi_fixed_bar_shadow";
// Whether nothing the bar holds stands out of it over the page.
const holdsItsContent = (bar) => {
  const area = bar.getAttribute("data-area");
  const barRect = bar.getBoundingClientRect();
  for (const descendant of bar.querySelectorAll("*")) {
    const rect = descendant.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      continue;
    }
    let overflow;
    if (area === "top") {
      overflow = rect.bottom - barRect.bottom;
    } else if (area === "bottom") {
      overflow = barRect.top - rect.top;
    } else if (area === "left") {
      overflow = rect.right - barRect.right;
    } else {
      overflow = barRect.left - rect.left;
    }
    // Under a pixel is a rounding of the layout. In the top layer, it is a
    // popup the bar opened, painted apart from it already.
    if (overflow >= 1 && !descendant.closest(TOP_LAYER_SELECTOR)) {
      return false;
    }
  }
  return true;
};

const findPopupsOver = (named, isShown) => {
  const modals = Array.from(document.querySelectorAll(":modal"));
  const popups = [];
  for (const popup of document.querySelectorAll(POPUP_SELECTOR)) {
    // Over every modal open, or under one of them: which of two is on top is
    // read nowhere, and inside is the one place that is always over.
    if (!modals.every((modal) => modal !== popup && modal.contains(popup))) {
      continue;
    }
    if (isShown(popup) && !paintsNothing(popup)) {
      popups.push(popup);
    }
  }
  // One of them covered is enough for all to be photographed: left in the page's
  // picture, one would be under the others whichever is on top.
  const someCovered = popups.some((popup) =>
    named.some((element) => !popup.contains(element)),
  );
  if (!someCovered) {
    return [];
  }
  return popups.filter((popup) => isWholeInPicture(popup, named));
};

const isOpenInTopLayer = (popup) => popup.matches(":popover-open");
// Its exit too: closed, and shown until it is over.
const isShownInTopLayer = (popup) =>
  isOpenInTopLayer(popup) || getComputedStyle(popup).overlay === "auto";

const isSameRect = (a, b) =>
  a.top === b.top &&
  a.left === b.left &&
  a.width === b.width &&
  a.height === b.height;

// A wall that only takes the presses: a picture the size of the screen, for
// nothing.
const paintsNothing = (popup) => {
  if (!popup.matches(".navi_popover_backdrop")) {
    return false;
  }
  const { backgroundColor, backgroundImage, backdropFilter } =
    getComputedStyle(popup);
  return (
    backgroundColor === "rgba(0, 0, 0, 0)" &&
    backgroundImage === "none" &&
    backdropFilter === "none"
  );
};

// A popup written inside a kept element (the menu of an item) has its picture in
// that element's, and is cut with it. One standing out of it stays in the page's
// picture, where what stands out is seen.
const isWholeInPicture = (popup, named) => {
  const holder = named.find((element) => element.contains(popup));
  if (!holder) {
    return true;
  }
  const room = measureVisibleRoom(holder, measureRoomBetweenBars());
  const holderRect = holder.getBoundingClientRect();
  const rect = popup.getBoundingClientRect();
  return (
    rect.top >= Math.max(room.top, holderRect.top) &&
    rect.right <= Math.min(room.right, holderRect.right) &&
    rect.bottom <= Math.min(room.bottom, holderRect.bottom) &&
    rect.left >= Math.max(room.left, holderRect.left)
  );
};
