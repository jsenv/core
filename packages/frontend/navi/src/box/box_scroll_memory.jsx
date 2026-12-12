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
 * fits or the reader reaches for the box — moved afterwards, they would lose
 * their place. Nothing is recorded meanwhile: what scrolls the box then is the
 * clamp.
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
import { RoutePageContext } from "../nav/route_page_context.js";
import { LeaveWatcher } from "../utils/leave_watcher.jsx";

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
  // Set while an offset waits for the content it stands on.
  let stopWaiting = null;

  const onScroll = ({ target }) => {
    if (stopWaiting || !isScrollerOfBox(target, boxEl)) {
      return;
    }
    rememberScrollerPosition(name, {
      x: target.scrollLeft,
      y: target.scrollTop,
    });
  };
  // Captured: a scroll does not bubble, and the box's body may be what scrolls.
  boxEl.addEventListener("scroll", onScroll, { capture: true, passive: true });

  const putBack = (position) => {
    if (stopWaiting) {
      stopWaiting();
    }
    if (writePosition(boxEl, position)) {
      return;
    }
    const stopObserving = observeContentAndReader(boxEl, {
      onContentChange: () => {
        if (writePosition(boxEl, position)) {
          stopWaiting();
        }
      },
      onReaderReach: () => {
        stopWaiting();
      },
    });
    stopWaiting = () => {
      stopWaiting = null;
      stopObserving();
    };
  };

  return {
    putBack,
    stop: () => {
      boxEl.removeEventListener("scroll", onScroll, { capture: true });
      if (stopWaiting) {
        stopWaiting();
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

// Returns whether there is nothing left to wait for: the offset fits, or a list
// is placing itself in this box and its item says where the box goes.
const writePosition = (boxEl, { x, y }) => {
  const scrollerEl = getScrollerOfBox(boxEl);
  if (isScrollerHeld(scrollerEl)) {
    return true;
  }
  scrollerEl.scrollTo({ left: x, top: y, behavior: "instant" });
  // Not the offset read back: a snapping box lands beside the one written.
  // Measured without its sign, negative along x in a right-to-left box, and
  // to the pixel, as the sizes are rounded and the offset is not.
  const roomX = scrollerEl.scrollWidth - scrollerEl.clientWidth;
  const roomY = scrollerEl.scrollHeight - scrollerEl.clientHeight;
  return Math.abs(x) <= roomX + 1 && Math.abs(y) <= roomY + 1;
};

const READER_REACH_EVENTS = ["pointerdown", "wheel", "keydown"];
const observeContentAndReader = (boxEl, { onContentChange, onReaderReach }) => {
  const resizeObserver = new ResizeObserver(onContentChange);
  const observeSizes = () => {
    const scrollerEl = getScrollerOfBox(boxEl);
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
  mutationObserver.observe(boxEl, { childList: true, subtree: true });

  const onReach = (event) => {
    if (event.isTrusted) {
      onReaderReach();
    }
  };
  for (const type of READER_REACH_EVENTS) {
    boxEl.addEventListener(type, onReach, { capture: true, passive: true });
  }

  return () => {
    resizeObserver.disconnect();
    mutationObserver.disconnect();
    for (const type of READER_REACH_EVENTS) {
      boxEl.removeEventListener(type, onReach, { capture: true });
    }
  };
};
