/**
 * A box that scrolls, given an `id`, comes back where it was left. Where it was
 * is kept by scroll_restoration.js, which also says what is a return and what
 * is an arrival; this says it there, and puts it back.
 *
 * Rendered by Box as its last child, and only by a box that scrolls and has a
 * name: the others pay nothing for it. Last, so that its layout effects run
 * after those of what the box holds: a list that scrolls this box and places
 * itself in it has said so by then (see holdScroller).
 *
 * The position is an offset in pixels. A box knows nothing of what it holds, so
 * what was read is not found again when the content changed meanwhile: that is
 * a List, which holds an item.
 *
 * An offset further than the content goes is clamped, and the content can come
 * after the box: an answer, a deferred child, a popup not displayed yet. So the
 * offset is written as far as it goes, and again as the content grows, until it
 * fits. Fitting is not the end of it: the box itself can still be laid out —
 * a bar leaving in the frame the page mounts resizes it — and the browser's
 * scroll anchoring then keeps a node still, which is not the offset kept (a
 * column-reverse box growing at its bottom edge moves its offset by that much).
 * Only one thing owns the scroll at a time: the position put back holds the box,
 * anchoring off, until it fits and the page is at rest (whenPageAtRest), or
 * until the reader reaches for the box — moved afterwards, they would lose their
 * place. Or until something else scrolls it — focus brought into it, a find in
 * page, the app: content that stays short of the offset never fits, and the
 * hold would take the box back at each change. Nothing else is recorded
 * meanwhile: what scrolls the box then is the hold's own write, or a clamp.
 */

import { useContext, useLayoutEffect, useRef } from "preact/hooks";

import {
  forgetScrollerUnlessPageLeft,
  isScrollerHeld,
  recallScrollerPosition,
  recallScrollerPositionOnReturn,
  rememberScrollerPosition,
  scrollerReturnSignal,
} from "../nav/browser_integration/scroll_restoration.js";
import { useWarnSharedScrollerName } from "../nav/browser_integration/scroller_name_warning.js";
import { whenPageAtRest } from "../nav/route_action.js";
import { RoutePageContext } from "../nav/route_page_context.js";
import { LeaveWatcher } from "../utils/leave_watcher.jsx";
import { isDocumentWheelTail } from "../utils/wheel_tail.js";

const START = { x: 0, y: 0 };

export const BoxScrollMemory = ({ boxRef, name }) => {
  const routePage = useContext(RoutePageContext);
  const scrollerReturn = scrollerReturnSignal.value;
  const scrollerReturnRef = useRef(scrollerReturn);
  const nameRef = useRef(null);
  const scrollRef = useRef(null);

  useLayoutEffect(() => {
    const boxScroll = followBoxScroll(boxRef.current, name);
    scrollRef.current = boxScroll;
    const nameLeft = nameRef.current;
    nameRef.current = name;
    // The box named before leaves, the one named now arrives, in the same
    // element: its offset is the other's.
    const renamed = nameLeft !== null && nameLeft !== name;
    if (renamed) {
      forgetScrollerUnlessPageLeft(nameLeft);
    }
    const position = recallScrollerPosition(name) || START;
    // Said without waiting for a scroll: a box never scrolled under this
    // address is come back to at its start, wherever it was pushed since.
    rememberScrollerPosition(name, position);
    // An element just inserted is at its start: writing it would only lay the
    // page out.
    if (renamed || position.x || position.y) {
      boxScroll.putBack(position);
    }
    return boxScroll.stop;
  }, [name]);

  // Still mounted when its address is returned to.
  useLayoutEffect(() => {
    if (scrollerReturnRef.current === scrollerReturn) {
      return;
    }
    scrollerReturnRef.current = scrollerReturn;
    if (
      routePage !== null &&
      (routePage.hasLeft() || routePage.leavingSignal.peek())
    ) {
      // On a page being left, kept hidden while its route transition plays: the
      // address returned to is not where it is shown.
      return;
    }
    const position = recallScrollerPositionOnReturn(name, scrollerReturn);
    if (position !== undefined) {
      scrollRef.current.putBack(position);
    }
  }, [scrollerReturn]);

  useWarnSharedScrollerName(name, { tag: "Box", remembers: true, ref: boxRef });

  return (
    <LeaveWatcher
      onLeave={() => {
        forgetScrollerUnlessPageLeft(nameRef.current);
      }}
    />
  );
};

const followBoxScroll = (boxEl, name) => {
  // Set while a position put back is the box's (see putBack), with where its
  // last write left the box.
  let stopHolding = null;
  let landed = null;

  const onScroll = ({ target }) => {
    if (!isScrollerOfBox(target, boxEl)) {
      return;
    }
    if (stopHolding) {
      if (isScrollOfHold(target, landed)) {
        return;
      }
      // Moved by something else: where it went is the box's place, and the
      // content arriving no longer takes it back.
      stopHolding();
    }
    rememberScrollerPosition(name, {
      x: target.scrollLeft,
      y: target.scrollTop,
    });
  };
  // Captured: a scroll does not bubble, and the box's body may be what scrolls.
  boxEl.addEventListener("scroll", onScroll, { capture: true, passive: true });

  // Anchoring stays out while the hold stands, as it does for a list holding
  // itself somewhere (list.jsx).
  const putBack = (position) => {
    if (stopHolding) {
      stopHolding();
    }
    const scrollerEl = getScrollerOfBox(boxEl);
    // A list placing itself in this box holds it (see holdScroller): its item
    // says where the box goes, and nothing is put back over it.
    if (isScrollerHeld(scrollerEl)) {
      return;
    }
    const write = () => {
      const fits = writePosition(scrollerEl, position);
      landed = { x: scrollerEl.scrollLeft, y: scrollerEl.scrollTop };
      return fits;
    };
    let fits = write();
    let atRest = false;
    let stopObservingContent = null;
    const endIfSettled = () => {
      if (fits && atRest) {
        stopHolding();
      }
    };
    if (!fits) {
      stopObservingContent = observeContent(scrollerEl, () => {
        if (isScrollerHeld(scrollerEl)) {
          stopHolding();
          return;
        }
        fits = write();
        if (fits) {
          stopObservingContent();
          stopObservingContent = null;
          endIfSettled();
        }
      });
    }
    const stopObservingReader = observeReaderReach(boxEl, () => {
      stopHolding();
    });
    const cancelRestWait = whenPageAtRest(() => {
      atRest = true;
      endIfSettled();
    });
    const overflowAnchorBefore = scrollerEl.style.overflowAnchor;
    scrollerEl.style.overflowAnchor = "none";
    stopHolding = () => {
      stopHolding = null;
      if (stopObservingContent) {
        stopObservingContent();
      }
      stopObservingReader();
      cancelRestWait();
      scrollerEl.style.overflowAnchor = overflowAnchorBefore;
    };
  };

  return {
    putBack,
    stop: () => {
      boxEl.removeEventListener("scroll", onScroll, { capture: true });
      if (stopHolding) {
        stopHolding();
      }
    },
  };
};

// With a body, the body is what scrolls (see [data-scrollable] in box.jsx).
const isScrollerOfBox = (element, boxEl) => {
  if (element === boxEl) {
    return true;
  }
  return element.parentNode === boxEl && element.hasAttribute("data-body");
};
const getScrollerOfBox = (boxEl) => {
  for (const child of boxEl.children) {
    if (child.hasAttribute("data-body")) {
      return child;
    }
  }
  return boxEl;
};

// Returns whether the offset fits in what the box holds.
const writePosition = (scrollerEl, { x, y }) => {
  scrollerEl.scrollTo({ left: x, top: y, behavior: "instant" });
  // Not the offset read back: a snapping box lands beside the one written.
  // Measured without its sign, negative along x in a right-to-left box, and
  // to the pixel, as the sizes are rounded and the offset is not.
  const roomX = scrollerEl.scrollWidth - scrollerEl.clientWidth;
  const roomY = scrollerEl.scrollHeight - scrollerEl.clientHeight;
  return Math.abs(x) <= roomX + 1 && Math.abs(y) <= roomY + 1;
};

// Whether the box stands where the hold put it: where its last write landed,
// or, the content shrinking under it, clamped to the end of a room gone short
// of that. Each axis on its own: one can be clamped and not the other.
const isScrollOfHold = (scrollerEl, landed) => {
  const roomX = scrollerEl.scrollWidth - scrollerEl.clientWidth;
  const roomY = scrollerEl.scrollHeight - scrollerEl.clientHeight;
  return (
    isHeldAlong(scrollerEl.scrollLeft, landed.x, roomX) &&
    isHeldAlong(scrollerEl.scrollTop, landed.y, roomY)
  );
};
// Without the sign and to the pixel, as writePosition measures.
const isHeldAlong = (offset, landed, room) => {
  if (Math.abs(offset - landed) < 1) {
    return true;
  }
  return Math.abs(landed) > room - 1 && Math.abs(offset) >= room - 1;
};

const observeContent = (scrollerEl, onContentChange) => {
  const resizeObserver = new ResizeObserver(onContentChange);
  const observeSizes = () => {
    // Its own size too: a box not displayed yet has no room at all.
    resizeObserver.observe(scrollerEl);
    for (const child of scrollerEl.children) {
      resizeObserver.observe(child);
    }
  };
  observeSizes();
  const mutationObserver = new MutationObserver(() => {
    observeSizes();
    onContentChange();
  });
  mutationObserver.observe(scrollerEl, { childList: true, subtree: true });
  return () => {
    resizeObserver.disconnect();
    mutationObserver.disconnect();
  };
};

const READER_REACH_EVENTS = ["pointerdown", "wheel", "keydown"];
const observeReaderReach = (boxEl, onReaderReach) => {
  const onReach = (event) => {
    // The momentum of a hand that let go on the page left is not a reach.
    if (event.isTrusted && !isDocumentWheelTail(event)) {
      onReaderReach();
    }
  };
  for (const type of READER_REACH_EVENTS) {
    boxEl.addEventListener(type, onReach, { capture: true, passive: true });
  }
  return () => {
    for (const type of READER_REACH_EVENTS) {
      boxEl.removeEventListener(type, onReach, { capture: true });
    }
  };
};
