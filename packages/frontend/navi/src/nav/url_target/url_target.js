/**
 * The element the URL designates — the one whose id is the hash — shows itself
 * when it renders, not when the URL changes.
 *
 * The browser answers a fragment at two moments only: the end of the document
 * load, and each fragment navigation. In an app whose content comes from a
 * request, both are too early — the element does not exist yet, there is
 * nothing to scroll to, and the moment passes.
 *
 * `:target` is lost the same way: the browser sets it only as it answers a
 * fragment navigation, never for an element arriving after the load nor after
 * a pushState, and a pushState dropping the hash leaves it on the element
 * (measured in Chrome, Firefox and Safari). So this file answers the moment —
 * bringing the target under the reader's eyes, saying it just arrived — and
 * keeps `:target` on the element the URL names, which is the durable "this is
 * the one" state an app styles in CSS.
 *
 * Four decisions worth knowing before reading:
 *
 * - **navi places the target itself, on every arrival.** The scroll the
 *   browser would have done — target against the top edge, instantly — is
 *   applied here, after layout, so one rule holds whether the target was there
 *   all along or arrived late; `setUrlTargetOptions` lets an app pick another
 *   alignment, and a target (or a box around it) its own alignment, since a
 *   row a notification points at and an article of the terms do not land the
 *   same way. A page with nothing to scroll simply does not move, which is the
 *   whole of the "the list already fits on screen" case — the transient mark
 *   alone then says which one was meant.
 *
 * - **An arrival from another page is shown already on its target.** The
 *   answer waits for the document to be done working, which is after the
 *   picture a route transition takes of the page arriving (and after the first
 *   frame without one): the page would be seen at its top, then jumping. So
 *   the push places the target as soon as the page arriving has rendered, when
 *   it can be drawn by then (see landOnUrlTarget), and the answer only marks
 *   it — or places it again, when what grew above it has moved it. Always
 *   instantly: that is where the page arrives, not a movement within it. A
 *   smooth `behavior` is for a `#id` link to the page already shown, the one
 *   case where the scroll goes from here to there. A row of pages sliding the
 *   page in lands the document itself, as it rests (see registerRow):
 *   it brings the page in standing on its target, and lands there (see
 *   readUrlTargetLanding). With its data still on its way, the page comes in
 *   at its top, and the answer places the target once the row rests.
 *
 * - **A return is not an arrival.** A back, a forward or a reload lands where
 *   the reader was (scroll_restoration.js), as the browser itself does for a
 *   fragment it traverses to. The fragment then only says which element the
 *   URL names: `:target`, no scroll, no mark, no focus.
 *
 * - **Wait for the page, but not forever.** The element is answered once the
 *   document is done working (routes, actions): until then it may not exist
 *   yet, and when it does, what sits above it may still be drawn and push it
 *   down. Once the document has been idle for a moment, a month-old link to a
 *   deleted element simply brings nothing and the reader lands on the page —
 *   the right degradation.
 *
 * - **`:target` is written with a fragment navigation of navi's own.** No API
 *   sets it, so navi replaces the entry with the very address it is at, which
 *   the browser answers like any fragment navigation. Everything else such a
 *   navigation does is put back before anything paints, and the browser
 *   integrations ignore what it announces (see writeTarget).
 *
 * The case where no wait is needed is worth naming: when a list's skeleton
 * already knows the ids of its slice (they are in cache, or they come from the
 * URL), putting them on the placeholders is enough — the target then exists on
 * the very first render and is answered at once. On the placeholder: the row
 * has to be drawn into that same node for `:target` to stay on it.
 */

import { elementIsFocusable, getScrollContainer } from "@jsenv/dom";
import { computed, effect } from "@preact/signals";

import {
  buildDeferredBoxesAbove,
  buildDeferredBoxesUntil,
} from "../../box/box_mount.jsx";
import { observeBeforeRouting } from "../browser_integration/before_routing.js";
import { documentIsBusySignal } from "../browser_integration/document_loading_signal.js";
import { documentUrlSignal } from "../browser_integration/document_url_signal.js";
import {
  isDocumentHeld,
  isLandedByRow,
  keepArrivalOffset,
  landingOffsetOf,
} from "../browser_integration/scroll_restoration.js";
import {
  documentLoadIsReturn,
  isArrival,
} from "../browser_integration/scroll_store.js";
import { decodeUrlPart } from "../decode_url_part.js";
import { whenPageRendered, whenRenderingResumes } from "../rendering_hold.js";
import { moveFocusTo } from "../../utils/focus/focus_transfer.js";

const URL_TARGET_ATTRIBUTE = "data-url-target";
const URL_TARGET_BLOCK_ATTRIBUTE = "data-url-target-block";

const css = /* css */ `
  @layer navi {
    /* Layered whole: the mark is navi's suggestion for "here is what the URL
       pointed at", not something it needs. An app replaces it, or removes it
       with animation: none, from an unlayered rule of any weight. */
    [data-url-target] {
      animation: navi_url_target var(--navi-url-target-duration, 2000ms)
        ease-out;
    }

    @keyframes navi_url_target {
      from {
        box-shadow: 0 0 0 3px
          var(--navi-url-target-color, light-dark(#4476ff, #3b82f6));
      }
      to {
        box-shadow: 0 0 0 3px transparent;
      }
    }
  }
`;
import.meta.css = css;

let urlTargetOptions = {
  block: "start",
  behavior: "instant",
  markDuration: 2000,
  graceAfterIdle: 1000,
  maxWait: 10_000,
};

/**
 * Adjusts how navi answers the element designated by the URL hash.
 *
 * @param {object} options
 * @param {"start"|"center"|"end"|"nearest"|"auto"} [options.block="start"]
 *   Vertical alignment of the scroll. "start" by default — the alignment the
 *   browser itself uses when it answers a fragment. "auto" centres a target
 *   that fits its scrollport (less the scroll-padding a bar reserves), read
 *   with what is around it, and lands one taller on its top, where reading
 *   starts. A target says its own with `data-url-target-block` (same values),
 *   on itself or on a box around it — a list saying it once for its items —,
 *   read before this one.
 * @param {ScrollBehavior} [options.behavior="instant"]
 *   How a `#id` link to the page already shown scrolls to its target.
 *   "instant" by default, like the browser. When set to "smooth", it is
 *   overridden with "instant" under `prefers-reduced-motion: reduce`. A page
 *   arrived at from another one is placed on its target instantly, whatever
 *   this says: that is where it arrives, not a movement within it.
 * @param {number} [options.markDuration=2000]
 *   How long, in ms, the element carries `data-url-target`. Published to CSS as
 *   `--navi-url-target-duration`.
 * @param {number} [options.graceAfterIdle=1000]
 *   How long, in ms, to keep waiting for a target that has not arrived, counted
 *   from the moment the document stops working.
 * @param {number} [options.maxWait=10000]
 *   Longest wait, in ms, for a document that never stops working. The element
 *   is then answered as it stands, when it is there.
 */
export const setUrlTargetOptions = (options) => {
  urlTargetOptions = { ...urlTargetOptions, ...options };
  if (options.markDuration !== undefined) {
    document.documentElement.style.setProperty(
      "--navi-url-target-duration",
      `${options.markDuration}ms`,
    );
  }
};

const urlTargetIdSignal = computed(() => {
  const documentUrl = documentUrlSignal.value;
  return urlToTargetId(documentUrl);
});
/**
 * The id the URL hash designates, or "" when the URL designates none.
 * Reactive: a component reading it re-renders when the target changes.
 */
export const useUrlTargetId = () => {
  return urlTargetIdSignal.value;
};

let stopWaitingForCurrentTarget = null;
let currentTargetKey;
// The pathname of the url last armed: a target armed under another one is
// arrived at from another page.
let pathnameArmed = null;
// Where the arrival put its target (see landOnUrlTarget), for the answer that
// follows: { targetKey, element, documentTop }.
let arrivalPlacement = null;
// The key of an arrival whose target a row of pages lands, as it brings the
// page in (see readUrlTargetLanding, landRowOnUrlTarget).
let arrivalOwedToRow = null;

// The url the document is on its way back to — a back, a forward, a reload —
// where the reader was, as opposed to a place just sent to. Said by the
// navigation before it writes anything, and by the load for the first url.
let returningToUrl = documentLoadIsReturn() ? window.location.href : null;
observeBeforeRouting(({ url, navigationType }) => {
  returningToUrl = navigationType === "traverse" ? url : null;
});

/**
 * Answers the URL's target again, as if it had just been designated.
 *
 * Clicking the very link one is already on moves nothing — same pathname, same
 * hash, no history entry, no event — so nothing downstream would notice. The
 * reader did ask, again, to be taken to that element.
 */
export const rearmUrlTarget = () => {
  currentTargetKey = undefined;
  armUrlTarget(documentUrlSignal.peek(), { isReturn: false });
};

const armUrlTarget = (documentUrl, { isReturn }) => {
  const targetKey = urlToTargetKey(documentUrl);
  if (targetKey === currentTargetKey) {
    return;
  }
  currentTargetKey = targetKey;
  arrivalPlacement = null;
  if (arrivalOwedToRow !== targetKey) {
    arrivalOwedToRow = null;
  }
  const { pathname } = new URL(documentUrl);
  const arrivesFromAnotherPage = pathname !== pathnameArmed;
  pathnameArmed = pathname;
  if (stopWaitingForCurrentTarget) {
    stopWaitingForCurrentTarget();
    stopWaitingForCurrentTarget = null;
  }
  const targetId = urlToTargetId(documentUrl);
  // The browser leaves `:target` on the element a URL named once the URL has
  // stopped naming it — a pushState never touches it.
  const staleTarget = document.querySelector(":target");
  if (staleTarget && staleTarget.id !== targetId) {
    writeTarget(null);
  }
  if (!targetId) {
    return;
  }
  stopWaitingForCurrentTarget = waitForUrlTarget(documentUrl, (element) => {
    stopWaitingForCurrentTarget = null;
    if (!element.matches(":target")) {
      writeTarget(element);
    }
    if (isReturn) {
      // The offset put back by scroll_restoration.js is the reader's own: the
      // element is named by the URL, not arrived at.
      return;
    }
    if (!standsWhereArrivalPutIt(element, targetKey)) {
      placeUrlTarget(
        element,
        arrivesFromAnotherPage ? "instant" : readMovementBehavior(),
      );
    }
    markUrlTarget(element);
  });
};

/**
 * Lands a push arriving from another page on the element its address
 * designates, before the page is shown: inside the update callback of a route
 * transition, before its picture; in the frame, before it paints, without one.
 * Called right after the arrival asked for its top (startAtTop), which stays
 * when the element cannot be drawn yet — its data still on its way. The answer
 * (armUrlTarget) then brings it in once it renders, as for any arrival.
 */
export const landOnUrlTarget = (url, { from }) => {
  if (!urlDesignatesElement(url) || !isArrival(url, { from })) {
    return;
  }
  const targetKey = urlToTargetKey(url);
  if (isLandedByRow(url)) {
    // A row of pages slides the page in and lands the document as it rests:
    // placed during the travel, the page being left would move with it. The
    // row brings the page in on its target, and lands there.
    arrivalOwedToRow = targetKey;
    return;
  }
  whenPageRendered(() => {
    if (urlToTargetKey(documentUrlSignal.peek()) !== targetKey) {
      // Another navigation came first.
      return;
    }
    if (isDocumentHeld()) {
      // A list holding the document has placed it on the page arriving (see
      // holdScroller); the answer reveals the target from there.
      return;
    }
    landArrivalOnTarget(url, targetKey);
  });
};

/**
 * Lands the document on the target an arrival at `url` left to a row of pages
 * (see landOnUrlTarget), once the row rests on its page: right after the row
 * has landed the page where it lands without one (see endMovement in
 * route_travel.jsx), in the same task. Nothing when no target is owed, or when
 * the element is not drawn yet: the answer brings it in once it is.
 */
export const landRowOnUrlTarget = (url) => {
  const targetKey = urlToTargetKey(url);
  if (arrivalOwedToRow !== targetKey) {
    return;
  }
  arrivalOwedToRow = null;
  if (isDocumentHeld()) {
    return;
  }
  landArrivalOnTarget(url, targetKey);
};

const landArrivalOnTarget = (url, targetKey) => {
  const id = urlToTargetId(url);
  // A `<Box mount="after-paint">` the target is in would be built after the
  // first frame, the picture already taken.
  buildDeferredBoxesUntil(() => document.getElementById(id) !== null);
  const element = findUrlTarget(id);
  if (!element) {
    return;
  }
  buildDeferredBoxesAbove(readDocumentTop(element) + window.innerHeight);
  placeUrlTarget(element, "instant");
  keepArrivalOffset(url);
  arrivalPlacement = {
    targetKey,
    element,
    documentTop: readDocumentTop(element),
  };
};

/**
 * The document offset the target an arrival left to a row lands at (see
 * landRowOnUrlTarget), read before anything scrolls: the row brings the page
 * in standing there, so landing moves nothing. `box` is what the row moves,
 * off its place by its relative offset. Null when nothing is owed, when a list
 * holds the document (it places itself, see holdScroller), or when the element
 * is not in `box` yet — a page whose data is on its way comes in at its top.
 * Not clamped to where the document ends once the row rests: the row knows
 * what the page will be as long as.
 */
export const readUrlTargetLanding = (url, box) => {
  if (arrivalOwedToRow !== urlToTargetKey(url) || isDocumentHeld()) {
    return null;
  }
  const element = findUrlTarget(urlToTargetId(url));
  if (!element || !box.contains(element)) {
    return null;
  }
  const boxStyle = window.getComputedStyle(box);
  const boxOffset =
    boxStyle.position === "relative" ? parseFloat(boxStyle.top) || 0 : 0;
  const top = readDocumentTop(element) - boxOffset;
  return readAlignedOffset(element, top, landingOffsetOf(url));
};

// The document offset scrollIntoView puts `element` at, standing at `top` in
// the document, without scrolling: its alignment (see resolveTargetBlock), its
// scroll-margin, the band the document keeps free at its edges. `current` is
// where the document stands meanwhile, which "nearest" goes from.
const readAlignedOffset = (element, top, current) => {
  const scroller = document.scrollingElement;
  const scrollportHeight = scroller.clientHeight;
  const scrollerStyle = window.getComputedStyle(scroller);
  const paddingTop = resolveScrollPadding(
    scrollerStyle.scrollPaddingTop,
    scrollportHeight,
  );
  const paddingBottom = resolveScrollPadding(
    scrollerStyle.scrollPaddingBottom,
    scrollportHeight,
  );
  const elementStyle = window.getComputedStyle(element);
  const start = top - (parseFloat(elementStyle.scrollMarginTop) || 0);
  const end =
    top +
    element.getBoundingClientRect().height +
    (parseFloat(elementStyle.scrollMarginBottom) || 0);
  const room = scrollportHeight - paddingTop - paddingBottom;
  const atStart = start - paddingTop;
  const atEnd = end + paddingBottom - scrollportHeight;
  const block = resolveTargetBlock(element);
  let offset;
  if (block === "start") {
    offset = atStart;
  } else if (block === "end") {
    offset = atEnd;
  } else if (block === "center") {
    offset = (start + end - room) / 2 - paddingTop;
  } else {
    offset = readNearestOffset({
      start,
      end,
      room,
      atStart,
      atEnd,
      current,
      viewStart: current + paddingTop,
    });
  }
  return offset < 0 ? 0 : offset;
};
// "nearest" as scrollIntoView reads it: an element in view, or covering it,
// leaves the document where it is; otherwise the edge it is past is brought
// in, or the other one when it does not fit.
const readNearestOffset = ({
  start,
  end,
  room,
  atStart,
  atEnd,
  current,
  viewStart,
}) => {
  const size = end - start;
  const pastStart = start < viewStart;
  const pastEnd = end > viewStart + room;
  if (pastStart === pastEnd) {
    return current;
  }
  if (pastStart) {
    return size > room ? atEnd : atStart;
  }
  return size > room ? atStart : atEnd;
};

// The arrival placed it, and nothing has moved it in the document since —
// what drew above it while the page finished would have. The reader scrolling
// does not: the place is theirs then.
const standsWhereArrivalPutIt = (element, targetKey) => {
  const placement = arrivalPlacement;
  if (
    !placement ||
    placement.targetKey !== targetKey ||
    placement.element !== element
  ) {
    return false;
  }
  return Math.abs(readDocumentTop(element) - placement.documentTop) < 1;
};
const readDocumentTop = (element) => {
  return element.getBoundingClientRect().top + window.scrollY;
};

// The pathname and the hash, not the whole URL: a search param changing (a
// filter, a page) is still the same page and the same target, and must not make
// it answer a second time.
const urlToTargetKey = (url) => {
  const { pathname, hash } = new URL(url);
  return `${pathname}${hash}`;
};
const urlToTargetId = (url) => {
  const { hash } = new URL(url);
  return hash ? decodeFragment(hash.slice(1)) : "";
};
/**
 * Whether `url` designates an element (its hash names one). An arrival at such
 * an address is answered here, its focus included: whoever else would place
 * the focus for that arrival leaves it to this file (see route_focus.js).
 */
export const urlDesignatesElement = (url) => urlToTargetId(url) !== "";
// A fragment naming no text (see decodeUrlPart) is the id as written.
const decodeFragment = (fragment) => {
  return decodeUrlPart(fragment) ?? fragment;
};

// Calls `onSettled` with the element `url` designates once it can be answered:
// it exists, it shows something, and the document is done working. Found is
// not enough while the document works — what sits above it may still be drawn
// and push it down, and a page reusing a node of the page being left holds it
// before its own data has come. Nor while a row of pages slides the page in:
// the row lands the document as it rests (see registerRow), and the
// answer goes from there. The row resting takes its attributes off, which the
// observer hears.
//
// Confirmed at the next frame, once rendering has resumed: the render the last
// answer asked for has run by then, and a component starting its own run from
// that render has made the document busy again.
const waitForUrlTarget = (url, onSettled) => {
  const id = urlToTargetId(url);
  const { graceAfterIdle, maxWait } = urlTargetOptions;
  let stopped = false;
  let confirmationPending = false;
  let frame = null;
  let mutationObserver = null;
  let stopWatchingBusy = null;
  let idleTimeout = null;
  let maxWaitTimeout = null;

  const stopWaiting = () => {
    stopped = true;
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
    if (stopWatchingBusy) {
      stopWatchingBusy();
      stopWatchingBusy = null;
    }
    clearTimeout(idleTimeout);
    clearTimeout(maxWaitTimeout);
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  };

  const settle = (element) => {
    stopWaiting();
    onSettled(element);
  };
  const check = () => {
    if (
      confirmationPending ||
      documentIsBusySignal.peek() ||
      isLandedByRow(url) ||
      !findUrlTarget(id)
    ) {
      return;
    }
    confirmationPending = true;
    whenRenderingResumes(() => {
      if (stopped) {
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = null;
        confirmationPending = false;
        if (documentIsBusySignal.peek() || isLandedByRow(url)) {
          return;
        }
        const element = findUrlTarget(id);
        if (element) {
          settle(element);
        }
      });
    });
  };

  mutationObserver = new MutationObserver(check);
  // Every attribute, not only `id`: what shows an element that is already
  // there — a <details> opening, a tab panel losing its display: none — is an
  // attribute written somewhere above it, and nothing else says so.
  mutationObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
  });
  stopWatchingBusy = effect(() => {
    const documentIsBusy = documentIsBusySignal.value;
    clearTimeout(idleTimeout);
    if (documentIsBusy) {
      return;
    }
    check();
    // The grace is for an element that has not come; one already there and
    // waiting for rendering to resume, or for a row to rest (a travel longer
    // than the grace, a hand taking it over), is not given up on.
    idleTimeout = setTimeout(() => {
      if (confirmationPending) {
        return;
      }
      if (isLandedByRow(url) && findUrlTarget(id)) {
        return;
      }
      stopWaiting();
    }, graceAfterIdle);
  });
  // A document that never stops working: the element as it stands, when it is
  // there at all.
  maxWaitTimeout = setTimeout(() => {
    const element = findUrlTarget(id);
    if (element) {
      settle(element);
    } else {
      stopWaiting();
    }
  }, maxWait);

  return stopWaiting;
};

// The element with this id when it shows something.
const findUrlTarget = (id) => {
  const element = document.getElementById(id);
  if (!element) {
    return null;
  }
  // Rendered inside a closed tab, a folded details, a view that is not the
  // one on screen: the element exists but would show nothing.
  if (element.checkVisibility && !element.checkVisibility()) {
    return null;
  }
  // In a part navi keeps out of reach — a slide, a pane of a row not on
  // screen — it shows nothing either, though it is laid out: reaching it
  // would scroll the box holding it, which takes that scroll for a hand and
  // travels there, and navi opens nothing to reach a target.
  if (element.closest("[inert]")) {
    return null;
  }
  return element;
};

const placeUrlTarget = (element, behavior) => {
  element.scrollIntoView({
    block: resolveTargetBlock(element),
    behavior,
  });
};
const readMovementBehavior = () => {
  const { behavior } = urlTargetOptions;
  const prefersReducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  return prefersReducedMotion ? "instant" : behavior;
};

const markUrlTarget = (element) => {
  const { markDuration } = urlTargetOptions;
  // What the browser does when it handles a fragment itself: keyboard
  // navigation resumes from the target, not from the top of the document. With
  // a ring only on the keyboard, as for any arrival. A target that cannot take
  // the focus keeps the starting point the fragment navigation gave it.
  if (elementIsFocusable(element)) {
    moveFocusTo(element);
  }
  element.setAttribute(URL_TARGET_ATTRIBUTE, "");
  setTimeout(() => {
    element.removeAttribute(URL_TARGET_ATTRIBUTE);
  }, markDuration);
};

const resolveTargetBlock = (element) => {
  const blockHolder = element.closest(`[${URL_TARGET_BLOCK_ATTRIBUTE}]`);
  const block = blockHolder
    ? blockHolder.getAttribute(URL_TARGET_BLOCK_ATTRIBUTE)
    : urlTargetOptions.block;
  if (block !== "auto") {
    return block;
  }
  return fitsItsScrollport(element) ? "center" : "start";
};
// Against the scroller the element lands in, less the band it keeps free at
// its edges for a bar: the room the reader actually sees it in. Its own
// scroll-margin counts with it, since the alignment honours it.
const fitsItsScrollport = (element) => {
  // None for an id on the root itself: the document is what it lands in.
  const scrollContainer =
    getScrollContainer(element) || document.scrollingElement;
  const scrollportHeight = scrollContainer.clientHeight;
  const containerStyle = getComputedStyle(scrollContainer);
  const room =
    scrollportHeight -
    resolveScrollPadding(containerStyle.scrollPaddingTop, scrollportHeight) -
    resolveScrollPadding(containerStyle.scrollPaddingBottom, scrollportHeight);
  const elementStyle = getComputedStyle(element);
  const height =
    element.getBoundingClientRect().height +
    (parseFloat(elementStyle.scrollMarginTop) || 0) +
    (parseFloat(elementStyle.scrollMarginBottom) || 0);
  return height <= room;
};
const resolveScrollPadding = (value, scrollportSize) => {
  const number = parseFloat(value);
  if (Number.isNaN(number)) {
    return 0;
  }
  if (value.endsWith("%")) {
    return (number / 100) * scrollportSize;
  }
  return number;
};

let targetWriteInProgress = false;
/**
 * True while navi writes the browser's `:target`. The fragment navigation that
 * takes is announced like any other — a popstate, a navigate event, an entry
 * change — and names the address and the state the document is already at, so
 * whoever routes on those events leaves it alone.
 */
export const isTargetWriteInProgress = () => {
  return targetWriteInProgress;
};

// `:target` onto `element`, or off whatever holds it when `element` is null.
//
// A replace towards the address the browser is at: the browser answers it as a
// fragment navigation, and that is the only moment it sets `:target`. It also
// scrolls to what the fragment designates, resets the entry's states
// (history.state in Firefox, the Navigation API state everywhere) and fires a
// popstate (Chrome, Safari) and a navigate event. The address, both states and
// the scroll are put back in the same task, so nothing of it is painted; a
// running view transition is not skipped by it (measured in Chrome, Firefox
// and Safari).
// The focus is put back too: the fragment navigation focuses a target that can
// take it and takes the focus off anything else, synchronously (measured in
// Chrome, Firefox and Safari). The write is about `:target` and nothing more;
// what an arrival does with the focus is decided by whoever answers it
// (revealUrlTarget), and a return gives none.
const writeTarget = (element) => {
  const address = window.location.href;
  const focusedElement = document.activeElement;
  const focusWasVisible = Boolean(focusedElement?.matches(":focus-visible"));
  const historyState = window.history.state;
  const { navigation } = window;
  const entry = navigation ? navigation.currentEntry : null;
  const entryState = entry ? entry.getState() : undefined;
  const putScrollBack = captureScroll(element);
  const addressFragment = new URL(address).hash.slice(1);
  const addressTargetId = decodeFragment(addressFragment);

  let fragmentUrl;
  let silencedElement = null;
  if (element) {
    fragmentUrl =
      element.id === addressTargetId
        ? address
        : `${urlWithoutFragment(address)}#${encodeURIComponent(element.id)}`;
  } else if (addressFragment) {
    // The address itself, so the fragment does not change and no hashchange
    // follows; the element it names briefly without its id, so it designates
    // nothing.
    fragmentUrl = address;
    silencedElement = document.getElementById(addressTargetId);
  } else {
    // An empty fragment designates the top of the document; the scroll it
    // makes is put back with the others.
    fragmentUrl = `${address}#`;
  }

  targetWriteInProgress = true;
  try {
    if (silencedElement) {
      silencedElement.removeAttribute("id");
    }
    window.location.replace(fragmentUrl);
  } finally {
    if (silencedElement) {
      silencedElement.id = addressTargetId;
    }
    window.history.replaceState(historyState, null, address);
    // Only a state the entry had is put back: an entry nobody wrote one on
    // (via_history.js never does) has nothing to lose, and updateCurrentEntry
    // cannot say "none" — `state` is a required member, and undefined throws.
    if (entry && navigation.currentEntry && entryState !== undefined) {
      navigation.updateCurrentEntry({ state: entryState });
    }
    targetWriteInProgress = false;
  }
  putScrollBack();
  putFocusBack(focusedElement, focusWasVisible);
};

const putFocusBack = (focusedElement, focusWasVisible) => {
  const focusedNow = document.activeElement;
  if (focusedNow === focusedElement) {
    return;
  }
  if (!focusedElement || focusedElement === document.body) {
    focusedNow?.blur();
    return;
  }
  if (focusedElement.isConnected) {
    moveFocusTo(focusedElement, { focusVisible: focusWasVisible });
  }
};

// Every box a fragment navigation towards `element` may scroll: its ancestors,
// and the document.
const captureScroll = (element) => {
  const boxes = [];
  let box = element ? element.parentElement : null;
  while (box) {
    boxes.push(box);
    box = box.parentElement;
  }
  const { scrollingElement } = document;
  if (!boxes.includes(scrollingElement)) {
    boxes.push(scrollingElement);
  }
  const positions = boxes.map((box) => {
    return { box, left: box.scrollLeft, top: box.scrollTop };
  });
  return () => {
    for (const { box, left, top } of positions) {
      if (box.scrollLeft !== left || box.scrollTop !== top) {
        box.scrollTo({ left, top, behavior: "instant" });
      }
    }
  };
};

const urlWithoutFragment = (url) => {
  const urlObject = new URL(url);
  urlObject.hash = "";
  return urlObject.href;
};

effect(() => {
  const documentUrl = documentUrlSignal.value;
  const isReturn = returningToUrl === documentUrl;
  returningToUrl = null;
  armUrlTarget(documentUrl, { isReturn });
});
