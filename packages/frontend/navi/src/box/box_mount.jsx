/**
 * The content of a `<Box mount>` built later than the box itself, once a frame
 * is about to show it, then kept:
 * - `"after-paint"`: right after the first frame that shows the page, unless
 *   that frame would show the box. For the sections of a page that lie below
 *   its first screen.
 * - `"near"`: once the box that scrolls it shows it or brings it within reach.
 *   For the columns of a grid that scrolls sideways: past the screen there,
 *   what is never scrolled to is never built.
 *
 * The browser paints nothing until the render that builds a page has ended, and
 * what lies off the first screen weighs in that render as much as what is on
 * it. A deferred box is left empty in that render: the twin of a list's render
 * window (see `renderBudget` in list.jsx), for content that is not a list's
 * items.
 *
 * Where a box stands is measured, not taken from the caller. The caller cannot
 * know: a taller phone, a profile with nothing in its first section, a grid
 * opened on its tenth column, and the box it marked is on screen. So each box
 * looks where it stands in the animation callbacks of its first frame — laid
 * out, not yet painted — and one the frame would show is built there: content
 * appearing on screen is a pop-in. An after-paint box above the screen is built
 * there too: content growing ABOVE what is read pushes it down. Marking too
 * much costs a second render in that frame, never a wrong picture.
 *
 * A near box is judged by its own scroller (the root of its observer), not by
 * the window. In a row of slides, a grid on the slide next door is off screen
 * as a whole: judged by the window, it would build nothing until a hand drags
 * it in, and each column it shows would arrive during the drag. Its scroller
 * says which columns its own offset shows, and those are there before the
 * slide comes. Before the paint, a near box is built only when its scroller
 * shows it. The boxes of a commit are all read before any is built: a near box
 * holds its room, so building one moves no other. The margin past the
 * scroller's edges — half of its size on each side — is built after the paint,
 * by the observer's first answer, which only comes then. That margin keeps a
 * short scroll from reaching an empty box; a fling past it may show one for a
 * frame. Building from the scroll event, before its frame, was not taken: the
 * build would hold back the very frame the scroll is drawing.
 *
 * The document put back where it was read is the other frame that shows a box.
 * That offset is written by navi (see scroll_restoration.js), and written into
 * a document still missing an after-paint box's content it is clamped: the page
 * opens higher than it was left, and the bottom arrives under a page that has
 * already jumped. So whoever writes an arrival's offset builds first the boxes
 * that offset shows (buildDeferredBoxesAbove), in the same task — synchronously,
 * since what comes right after it (the offset) reads the layout. An arrival at
 * an element its address designates has no offset yet: it builds until the
 * element is there (buildDeferredBoxesUntil), then what the element's offset
 * shows.
 */

import { getScrollContainer } from "@jsenv/dom";
import { useLayoutEffect, useState } from "preact/hooks";

import { addAfterPaintBoxWaiting } from "../nav/after_paint_boxes.js";
import { afterPaint } from "../utils/after_paint.js";
import { flushSyncRendering } from "../utils/flush_sync_rendering.js";

const deferredBoxes = new Set();

export const MountAfterPaint = ({ boxRef, children }) => {
  const [built, setBuilt] = useState(false);
  useLayoutEffect(() => {
    let frame;
    let cancelAfterPaint;
    // The page is not at rest before what it holds is built.
    const stopHoldingThePage = addAfterPaintBoxWaiting();
    const stopWaiting = () => {
      deferredBoxes.delete(deferredBox);
      cancelAnimationFrame(frame);
      cancelAfterPaint();
      stopHoldingThePage();
    };
    // The first of the three that come — the offset of an arrival, the frame
    // finding the box on screen, the paint — builds it and cancels the others.
    const deferredBox = {
      getElement: () => boxRef.current,
      // What it holds pushes down what follows it: an offset anywhere below
      // its top lands on a document that needs it.
      isShownAbove: (bottom) => {
        const top = readTopInWindow(boxRef.current);
        return top !== null && top + window.scrollY < bottom;
      },
      build: () => {
        stopWaiting();
        setBuilt(true);
      },
    };
    deferredBoxes.add(deferredBox);
    // Requested before afterPaint's own frame callback, so the box is looked at
    // before that one turns the paint into a build.
    frame = requestAnimationFrame(() => {
      const top = readTopInWindow(boxRef.current);
      if (top !== null && top < window.innerHeight) {
        deferredBox.build();
      }
    });
    cancelAfterPaint = afterPaint(deferredBox.build);
    return stopWaiting;
  }, []);
  return built ? children : null;
};

export const MountNear = ({ boxRef, children }) => {
  const [built, setBuilt] = useState(false);
  useLayoutEffect(() => {
    // Found with the first frame's reads, or by an arrival coming before it.
    let root;
    const getRoot = () => {
      if (root === undefined) {
        root = readNearRoot(boxRef.current);
      }
      return root;
    };
    let stopObserving = null;
    const stopWaiting = () => {
      deferredBoxes.delete(deferredBox);
      stopLooking();
      if (stopObserving) {
        stopObserving();
        stopObserving = null;
      }
    };
    // The first of the three that come — the offset of an arrival, the first
    // frame finding it shown, the observer finding it within reach — builds it
    // and cancels the others.
    const deferredBox = {
      getElement: () => boxRef.current,
      // Only the document's offset can show it, and the box holds its room:
      // nothing below it moves when it is built.
      isShownAbove: (bottom) => {
        return getRoot() === null && isOnScreenEndingAt(boxRef.current, bottom);
      },
      isShownNow: () => isShownBy(boxRef.current, getRoot()),
      observe: () => {
        stopObserving = observeNear(
          boxRef.current,
          getRoot(),
          deferredBox.build,
        );
      },
      build: () => {
        stopWaiting();
        setBuilt(true);
      },
    };
    deferredBoxes.add(deferredBox);
    const stopLooking = lookInFirstFrame(deferredBox);
    return stopWaiting;
  }, []);
  return built ? children : null;
};

/**
 * Builds, now, every box still waiting that the document shows once scrolled so
 * that `bottom` (in the document's coordinates) is the bottom of the screen: an
 * after-paint box whose top is above `bottom`, a near box the document scrolls
 * and that screen shows. A near box in a scroller of its own is not the
 * document's offset's to build.
 *
 * Each box is read once those before it have their height. An after-paint box
 * has no height until it is built, so read together they would all stand at
 * the end of what is built, above `bottom` as soon as the offset is worth a
 * screen: a page of sections would be built whole before its first frame. A box
 * found below `bottom` waits: a build only pushes it further down, and where it
 * stands already makes the document tall enough for the offset.
 *
 * The walk follows the set live, in mount order: a box mounted by a build is
 * read too. One standing higher than boxes built before it (mounted later) can
 * leave a few built that the offset does not show, never one missing that it
 * does.
 *
 * Renders synchronously, so it must be called outside a Preact commit: a render
 * flushed from a layout effect runs inside the commit still walking the tree.
 */
export const buildDeferredBoxesAbove = (bottom) => {
  for (const deferredBox of deferredBoxes) {
    if (!deferredBox.isShownAbove(bottom)) {
      continue;
    }
    flushSyncRendering(() => {
      deferredBox.build();
    });
  }
};

/**
 * Builds, now, the boxes still waiting, in mount order, until `isFound` says
 * what is looked for is there. A box nothing draws is passed by: what it holds
 * would show nothing once built.
 *
 * Renders synchronously, like buildDeferredBoxesAbove.
 */
export const buildDeferredBoxesUntil = (isFound) => {
  for (const deferredBox of deferredBoxes) {
    if (isFound()) {
      return;
    }
    if (readTopInWindow(deferredBox.getElement()) === null) {
      continue;
    }
    flushSyncRendering(() => {
      deferredBox.build();
    });
  }
};

// The near boxes mounted since the last frame, looked at in the next one, each
// read before any is built: the frame lays the page out once for all of them.
// Their scrollers are found there too, with the other reads, and not in the
// commit that inserted them: a computed style read in the middle of that commit
// restyles all it built, before the layout effects that follow write again.
const firstFrameBoxes = new Set();
let firstFrame = null;
const lookInFirstFrame = (deferredBox) => {
  firstFrameBoxes.add(deferredBox);
  if (firstFrame === null) {
    firstFrame = requestAnimationFrame(lookAtFirstFrameBoxes);
  }
  return () => {
    firstFrameBoxes.delete(deferredBox);
  };
};
const lookAtFirstFrameBoxes = () => {
  firstFrame = null;
  const shown = [];
  const notShown = [];
  for (const deferredBox of firstFrameBoxes) {
    if (deferredBox.isShownNow()) {
      shown.push(deferredBox);
    } else {
      notShown.push(deferredBox);
    }
  }
  firstFrameBoxes.clear();
  for (const deferredBox of notShown) {
    deferredBox.observe();
  }
  for (const deferredBox of shown) {
    deferredBox.build();
  }
};

// The box that scrolls it, as the root of its observer. `hidden` counts:
// scrollLeft brings what it clips into view all the same.
const readNearRoot = (element) => {
  const scroller = getScrollContainer(element, { includeHidden: true });
  // The document is scrolled in the viewport, the observer's implicit root.
  if (!scroller || scroller === document.scrollingElement) {
    return null;
  }
  return scroller;
};

// Past every edge of what the scroller shows, in its own size.
const NEAR_MARGIN = "50%";
// One observer per scroller, for every near box it holds.
const nearObservers = new Map();
const observeNear = (element, root, build) => {
  let near = nearObservers.get(root);
  if (!near) {
    const builds = new Map();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) {
            continue;
          }
          // Unobserving leaves the entries already queued: a box built since
          // (in its first frame, by an arrival) has no build left here.
          const buildEntry = builds.get(entry.target);
          if (buildEntry) {
            buildEntry();
          }
        }
      },
      { root, rootMargin: NEAR_MARGIN },
    );
    near = { observer, builds };
    nearObservers.set(root, near);
  }
  near.builds.set(element, build);
  near.observer.observe(element);
  return () => {
    near.builds.delete(element);
    near.observer.unobserve(element);
    if (near.builds.size === 0) {
      near.observer.disconnect();
      nearObservers.delete(root);
    }
  };
};

// Whether what `root` shows (the viewport for null) meets the box.
const isShownBy = (element, root) => {
  const rect = readRect(element);
  if (!rect) {
    return false;
  }
  let viewLeft = 0;
  let viewTop = 0;
  let viewRight = window.innerWidth;
  let viewBottom = window.innerHeight;
  if (root) {
    const rootRect = root.getBoundingClientRect();
    viewLeft = rootRect.left + root.clientLeft;
    viewTop = rootRect.top + root.clientTop;
    viewRight = viewLeft + root.clientWidth;
    viewBottom = viewTop + root.clientHeight;
  }
  return (
    rect.right > viewLeft &&
    rect.left < viewRight &&
    rect.bottom > viewTop &&
    rect.top < viewBottom
  );
};

// Whether the screen ending at `bottom` (in the document's coordinates) meets
// the box.
const isOnScreenEndingAt = (element, bottom) => {
  const rect = readRect(element);
  if (!rect) {
    return false;
  }
  const top = rect.top + window.scrollY;
  return top < bottom && top + rect.height > bottom - window.innerHeight;
};

// null for a box nothing draws (a closed popup, a hidden tab): no frame shows
// it, wherever the document is.
const readRect = (element) => {
  if (!element || element.getClientRects().length === 0) {
    return null;
  }
  return element.getBoundingClientRect();
};
const readTopInWindow = (element) => {
  const rect = readRect(element);
  return rect ? rect.top : null;
};
