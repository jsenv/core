/**
 * Where a page was left, given back when one comes back to it.
 *
 * The browser does this on its own, and gets it wrong here for a reason that
 * has nothing to do with it: it puts the offset back at the instant the entry
 * changes, when the document still holds the page being LEFT. A position
 * further down than that page is tall is clamped to its bottom and lost — so
 * coming back to a long page from a short one lands short, and the deeper one
 * was, the more is missing.
 *
 * So the browser is told to stop (`scrollRestoration = "manual"`) and the
 * position is put back once the page one is coming back to is really there —
 * through the same wait as everything else that must not happen before the
 * picture of a transition is taken (see rendering_hold.js): restored after the
 * picture, the page arriving would be photographed at the top and seen jumping
 * from it.
 *
 * Where the positions are kept, and for how long, is scroll_store.js's to
 * say; the scrollports other than the document are named_scrollers.js's.
 *
 * A page whose height depends on something still loading is not there at the
 * moment it is put back, and a position beyond what has arrived is clamped.
 * So it is written into what is there, as far as that goes, and written again
 * once the page is whole (see putBackMeanwhile). What navi knows a first render
 * left out, it waits for: a `<Box mount="after-paint">` is built before the
 * offset that shows it is written (see box_mount.jsx), and a reload or
 * a return waits for the route actions the page has nothing to draw for — its
 * code among them — including one whose `when` lets it ask after the position
 * is written (see stayForLateAsks). Anything else only the page knows, and it
 * says so (useHoldScrollRestoration). A wait can be long, so the reader
 * reaching for the page during it cancels the position: moved afterwards, they
 * would lose whatever they had started on.
 *
 * WHEN a page is arrived at is not decided here either. A document navigation
 * lands where its kind says (see navigation_landing.js), and one scrollport
 * can be shared by pages the browser is never told apart: a row of tabs
 * replaces the url under the same document, so the arrival — and the deafness
 * the swap needs, see suspendScrollRecording — is asked for by the row itself
 * (see route_travel.jsx).
 *
 * Nothing exercises the document's position after a back, and this module
 * does not load in node: it imports box/box_mount.jsx.
 */

import { effect, untracked } from "@preact/signals";
import { useContext, useLayoutEffect } from "preact/hooks";

import { FAILED, IDLE, RUNNING } from "../../action/action_run_states.js";
import { buildDeferredBoxesAbove } from "../../box/box_mount.jsx";
import { afterPaint } from "../../utils/after_paint.js";
import { observeReaderReach } from "../../utils/reader_reach.js";
import { holdOffWheelTail, isWheelTailHeld } from "../../utils/wheel_tail.js";
import { whenPageRendered } from "../rendering_hold.js";
import {
  activeRouteActionsSignal,
  routeActionYetToAskSignal,
} from "../route_action.js";
import { RoutePageContext } from "../route_page_context.js";
import { observeRouteRender } from "../route_render.js";
import {
  carryScrollersOnceRendered,
  endReturnOnReaderReach,
  markReturnDrawnOnceRendered,
  restoreScrollersOnReturn,
  scrollersStayInPlace,
  startReturn,
} from "./named_scrollers.js";
import {
  followRoutingAddress,
  isArrival,
  keyOf,
  loadStore,
  forgetAddressRewritten,
  positionByUrl,
  readShownUrl,
  writeLatest,
} from "./scroll_store.js";

// Where the document stands, as its scroll events last said, whoever it
// belongs to: what a url shown without the document moving is given (see
// stayInPlace). Null until the restoration is installed — nothing is recorded
// before.
let documentOffset = null;
// The document is one scrollport for every page put in it, so a page swapped
// under it for a shorter one is an offset the browser CLAMPS — and a clamp is
// a scroll event like any other. It is not the reader scrolling, and by the
// time it fires the url is already the arriving page's: written down, it is
// that page's own position that the page being left destroys.
//
// Only whoever swaps the page knows when that is happening, so the deafness is
// asked for from there and lasts exactly as long as the swap. Counted rather
// than flagged: two swaps overlap — a travel relaying into the next one under
// the same finger, a travel being undone while it plays.
let suspendCount = 0;
export const suspendScrollRecording = () => {
  suspendCount++;
  let resumed = false;
  return () => {
    if (resumed) {
      return;
    }
    resumed = true;
    suspendCount--;
  };
};

// The position a reload or a return is about to put back, until it is written
// into a page that will ask nothing more (see stayForLateAsks). Where the
// document lands is the last arrival's to say: an arrival decided meanwhile — a
// page that sends the reader elsewhere as it mounts — replaces it (see
// startAtTop), and must not be scrolled to where the return was going. So does
// the reader reaching for the page: where they are is theirs (see
// installScrollRestoration).
//
// Until then it is the position of its url, and nothing scrolling the
// document is recorded there: the page arriving clamps the offset, and so does
// the position written into a page still missing what it waits for (see
// putBackMeanwhile) — clamps, not the reader. A wait that fails ends nothing:
// the url keeps the position for the visit that brings the page back, and the
// reader's hand is what ends it. Its url is the address the page is shown
// under, rewritten on the way (see moveRestoration).
let pendingRestoration = null;
const startRestoration = (position, url) => {
  const restoration = { position, url, due: false };
  pendingRestoration = restoration;
  return restoration;
};
// Called once the page is there. Outside the commit that rendered it: what the
// offset shows may still have to be built (see scrollTo).
const putBack = (restoration) => {
  if (pendingRestoration !== restoration) {
    return;
  }
  restoration.due = true;
  if (isRestorationHeld()) {
    // The page is not whole yet: the last release puts it back.
    putBackMeanwhile(restoration);
    return;
  }
  if (isDocumentHeld() || isLandedByRow(restoration.url)) {
    pendingRestoration = null;
    return;
  }
  scrollTo(restoration.position);
  restoration.due = false;
  stayForLateAsks(restoration);
};

// A list scrolling the document that opens on a row puts the document where
// that row is, by measuring it (see placeWhereHeld in list.jsx). A list
// scrolling a box around it does the same to that box, whose own offset is kept
// too (see box_scroll_memory.jsx): what follows holds for both. The offset kept
// for the url is pixels of the page as it was drawn — and a list draws a window
// of its rows and holds the room of the others with fillers of an estimated
// height, so the same pixels now fall on other rows. Put back after the list
// has placed itself, they would undo it, in the very picture a route transition
// takes. So the list holds the document while it is placing itself, and the
// url's offset is not put back meanwhile. One hold per list: two lists can
// share one scroller.
//
// A hold is for the page its list is on, and mounted is not shown: a page kept
// while its route transition plays still has its list when the page returned to
// renders, and that list says nothing about where the page arriving goes. So a
// hold is taken with the list's page (RoutePageContext), asked whether it is
// shown when a position is due — `null` outside any route container: that list
// is on whatever page is shown. Not a url: which page an address shows is the
// routes' to say, and one page can be shown under several (its params moving
// under it).
//
// `place` puts the list where it holds itself, asked for when the scroller is
// due there and nothing of the list says so (see restoreScrollPosition).
const scrollerHolds = new Set();
export const holdScroller = (scroller, routePage, place) => {
  const hold = { scroller, routePage, place };
  scrollerHolds.add(hold);
  return () => {
    scrollerHolds.delete(hold);
  };
};
const readHoldsOn = (element) => {
  const holds = [];
  for (const hold of scrollerHolds) {
    const { scroller, routePage } = hold;
    if (scroller !== element) {
      continue;
    }
    if (routePage === null || routePage.isShown()) {
      holds.push(hold);
    }
  }
  return holds;
};
export const isScrollerHeld = (element) => readHoldsOn(element).length > 0;
export const isDocumentHeld = () => {
  return isScrollerHeld(document.scrollingElement);
};

// A row of pages (see route_travel.jsx) brings in the pages it holds, from
// the one it rests on: a replace along it is the reader browsing the row,
// which keeps each page where it was read (see prepareLanding). When the
// document is what it scrolls, it shows the page it brings in at the offset
// that page lands on, keeps the one it rests on where the reader left it, and
// writes the landing itself once it rests (see arriveAtScrollPosition). An
// arrival at one of its pages, or a return to one, is then the row's to land:
// written by the routing, or by the landing on the element its fragment
// designates (see url_target.js), it moves the page being left for the whole
// travel. Each row answers for itself, with the address, from the
// navigation's announcement on: `bringsIn(url)` is null for an address it does
// not bring in, `{ landsDocument }` otherwise.
const rows = new Set();
export const registerRow = (bringsIn) => {
  rows.add(bringsIn);
  return () => {
    rows.delete(bringsIn);
  };
};
export const isBroughtInByRow = (url) => someRowBringsIn(url, () => true);
export const isLandedByRow = (url) =>
  someRowBringsIn(url, (bringing) => bringing.landsDocument);
// Untracked, as isPageChangeAlongRow is (see page_change.js): a row builds its
// pages' urls from signals, and the navigation asking may be written by an
// effect, which would be subscribed to every route of the row.
const someRowBringsIn = (url, answers) =>
  untracked(() => {
    for (const bringsIn of rows) {
      const bringing = bringsIn(url);
      if (bringing && answers(bringing)) {
        return true;
      }
    }
    return false;
  });

// A position waiting for the page to be whole is written after the reader has
// seen the page at its top, and seen as a jump — after the movement, when a
// route transition photographs the page as soon as it renders, stand-ins and
// all. So it is also written into what is there meanwhile, as far as that goes
// (the browser clamps the rest), and again once the page is whole, when what
// it stands on has grown or shrunk.
const putBackMeanwhile = (restoration) => {
  // Out of whatever commit or effect is asking: see scrollTo.
  queueMicrotask(() => {
    if (
      pendingRestoration !== restoration ||
      isDocumentHeld() ||
      isLandedByRow(restoration.url)
    ) {
      return;
    }
    scrollTo(restoration.position);
  });
};

// What a page holds instead: not the place, which stays the url's, but the
// moment it is put back (see useHoldScrollRestoration). Several parts of one
// page can be waiting. A hold is its page's, as a list's hold on its scroller
// is (see holdScroller): a page mounted and not shown, a neighbour in a row of
// routes or a page kept while its route transition plays, holds nothing back.
const restorationHolds = new Set();
const isRestorationHeld = () => {
  for (const { routePage } of restorationHolds) {
    if (routePage === null || routePage.isShown()) {
      return true;
    }
  }
  return false;
};
const holdScrollRestoration = (routePage) => {
  const hold = { routePage };
  restorationHolds.add(hold);
  return () => {
    if (!restorationHolds.delete(hold)) {
      return;
    }
    if (isRestorationHeld()) {
      return;
    }
    const restoration = pendingRestoration;
    if (restoration && restoration.due) {
      // Released from the commit that drew what was missing.
      queueMicrotask(() => {
        putBack(restoration);
      });
    }
  };
};

/**
 * Says the page is not whole yet to the scroll position a reload or a
 * back/forward gives it: written into what the page shows meanwhile, it is
 * clamped to that height. Put back again after the commit in which `held`
 * turns false — unless the reader has reached for the page in the meantime (a
 * finger, a click, a wheel, a key), or gone elsewhere.
 *
 * The page's route actions are waited for without this — its code, a read
 * with no answer yet, one whose `when` holds later. This is for
 * what navi cannot see: a read the page starts itself, content whose height
 * arrives late.
 *
 * ```jsx
 * const [games] = useAsyncData(GAMES, { loading: true, run: true });
 * useHoldScrollRestoration(games === undefined);
 * ```
 *
 * @param {boolean} held - true while what sets the page's height is missing.
 *   A read that fails leaves it true, and nothing is written: the screen saying
 *   so is not the page the position was taken on, and the address keeps its
 *   position for the visit that brings the page back.
 */
export const useHoldScrollRestoration = (held) => {
  const routePage = useContext(RoutePageContext);
  useLayoutEffect(() => {
    if (!held) {
      return undefined;
    }
    return holdScrollRestoration(routePage);
  }, [held]);
};

let installed = false;
export const installScrollRestoration = ({ readAddress }) => {
  if (installed) {
    return;
  }
  installed = true;
  followRoutingAddress(readAddress);
  if (!("scrollRestoration" in window.history)) {
    return;
  }
  window.history.scrollRestoration = "manual";
  loadStore();
  documentOffset = { x: window.scrollX, y: window.scrollY };
  // Read as it happens rather than when leaving: a traverse changes the url
  // before anything here is told, so a position read then would be read for
  // the wrong page.
  window.addEventListener(
    "scroll",
    () => {
      documentOffset = { x: window.scrollX, y: window.scrollY };
      if (suspendCount) {
        return;
      }
      const url = readShownUrl();
      if (pendingRestoration && pendingRestoration.url === url) {
        return;
      }
      writeLatest(positionByUrl, url, documentOffset);
    },
    { passive: true },
  );
  // The reader taking over is told by their hand, not by a scroll event: the
  // page arriving clamps the document as much as they move it. Nor by the
  // momentum of a hand that let go on the page left (see
  // takeDocumentFromWheelTail).
  observeReaderReach(window, () => {
    pendingRestoration = null;
    landedAt = null;
    endReturnOnReaderReach();
  });
  const urlOnLoad = readShownUrl();
  startReturn(urlOnLoad);
  const stopListening = observeRouteRender(() => {
    stopListening();
    markReturnDrawnOnceRendered();
  });
  const positionOnLoad = positionByUrl.get(urlOnLoad);
  if (!positionOnLoad) {
    // The first page, where the browser landed it: no scroll event says so
    // (see stayInPlace).
    writeLatest(positionByUrl, urlOnLoad, documentOffset);
    return;
  }
  // What a reload asks for, now that the browser has been told not to do it.
  if (positionOnLoad.x || positionOnLoad.y) {
    restoreScrollPositionOnLoad(positionOnLoad, urlOnLoad);
  }
};

// The position is only meaningful once there is a page under it: at the first
// render of a route, unless that render had nothing to draw for one of the
// route actions asking — the page's code arriving on its own, a read the
// previous document did not keep. What it drew is their stand-in, a pending
// screen or a <Loading> fallback, which clamps the offset; so the position
// waits for their answers and the render that draws them.
//
// Nothing is written when one of them fails: the screen saying so is not the
// page the position was taken on, and the position stays for the reload that
// brings the page back.
const restoreScrollPositionOnLoad = (position, url) => {
  const restoration = startRestoration(position, url);
  const stopListening = observeRouteRender(() => {
    stopListening();
    putBackOnceAnswered(restoration);
  });
};

// Reads the actions to wait for at once: called from the commit of a render,
// the ones it had nothing to draw for are those still running then. An answer
// can start another read (params made of that answer), so the actions asking
// are read again before the position is written. So can a read called off on
// the way, its params rewritten (a replace settling them): the read asked for
// them instead is the one the page waits for.
//
// The same for a reload and a return: a return to a page this document has
// never drawn, or whose read was reset since, finds no answer either.
const putBackOnceAnswered = (restoration) => {
  const unanswered = readUnansweredRouteActions();
  if (unanswered.length === 0) {
    queueMicrotask(() => {
      putBack(restoration);
    });
    return;
  }
  putBackMeanwhile(restoration);
  // A reader drawing its own wait subscribes in an effect, after the first
  // paint (see afterPaint): an answer that came before is drawn only then.
  let waitCount = 2;
  const waitOver = () => {
    waitCount--;
    if (waitCount === 0) {
      whenPageRendered(() => {
        putBackOnceAnswered(restoration);
      });
    }
  };
  afterPaint(waitOver);
  whenSettled(unanswered, (failed) => {
    if (!failed) {
      waitOver();
    }
  });
};

const readUnansweredRouteActions = () => {
  const unanswered = [];
  for (const routeAction of activeRouteActionsSignal.peek()) {
    if (
      routeAction.runningStateSignal.peek() === RUNNING &&
      routeAction.dataSignal.peek() === undefined
    ) {
      unanswered.push(routeAction);
    }
  }
  return unanswered;
};

// A page can still be arriving after the position is written: an action whose
// `when` waits for app state not there yet (see routeActionYetToAskSignal). So
// a written position stays pending while one does: the next one that starts
// without an answer is waited for like the first ones, and the position put
// back once it is drawn. Params that say no are not waited for: the address
// asks nothing of the action, and one that asks later — a search typed — is
// the page moving on under the reader, not arriving. Not told when the
// restoration is dropped (pendingRestoration is no signal): it notices at its
// next run.
const stayForLateAsks = (restoration) => {
  effect(function () {
    let running = false;
    let starting = false;
    for (const routeAction of activeRouteActionsSignal.value) {
      // The state first: the data of an action neither running nor about to
      // is not followed.
      const runningState = routeAction.runningStateSignal.value;
      if (runningState !== RUNNING && runningState !== IDLE) {
        continue;
      }
      if (routeAction.dataSignal.value !== undefined) {
        continue;
      }
      if (runningState === RUNNING) {
        running = true;
      } else {
        // Asking, and run by an effect of the same batch that has not run yet.
        starting = true;
      }
    }
    const yetToAsk = routeActionYetToAskSignal.value;
    if (pendingRestoration !== restoration) {
      this.dispose();
      return;
    }
    if (running) {
      this.dispose();
      putBackOnceAnswered(restoration);
      return;
    }
    if (starting || yetToAsk) {
      return;
    }
    this.dispose();
    pendingRestoration = null;
  });
};

// Calls back once none of the actions is running, saying whether one of them
// failed.
const whenSettled = (actions, callback) => {
  const unsubscribes = [];
  const check = () => {
    let failed = false;
    for (const action of actions) {
      const state = action.runningStateSignal.peek();
      if (state === RUNNING) {
        return;
      }
      if (state === FAILED) {
        failed = true;
      }
    }
    for (const unsubscribe of unsubscribes) {
      unsubscribe();
    }
    callback(failed);
  };
  for (const action of actions) {
    unsubscribes.push(action.runningStateSignal.subscribe(check));
  }
};

// Nothing to put back is not the same as putting back the top: a page arrived
// at for the first time is startAtTop's business, and this must not step on it.
// Whether there was anything, for a caller who has an answer of its own for the
// page that has never been read.
//
// Written at once, never held (see useHoldScrollRestoration): a row of tabs
// measures its window right after.
const restoreScrollPosition = (url) => {
  pendingRestoration = null;
  const position = positionByUrl.get(keyOf(url));
  if (!position) {
    return false;
  }
  const holds = readHoldsOn(document.scrollingElement);
  if (holds.length > 0) {
    // There is a place to go back to, and the list holding the document on
    // that page puts it there (see holdScroller). Asked to: it placed itself
    // while the row was bringing its page in, pinned where it lands, and the
    // row coming to rest unpins the page without a commit of the list.
    for (const { place } of holds) {
      place();
    }
    return true;
  }
  scrollTo(position);
  return true;
};

// A trackpad thrown on the page being left goes on sending the wheel events of
// its momentum once the page has changed (see wheel_tail.js). They carry the
// page arriving off where it lands, and, heard as the reader's hand, cancel
// what a return puts back (see installScrollRestoration). So the document is
// taken from that wheel as a page lands, until the wheel is over. Where the
// room of its scrollbar cannot be kept (Chrome's classic scrollbars), padding
// takes it: the page is changing anyway, and the scrollbar comes back with the
// wheel's end, the content at the same width.
const takeDocumentFromWheelTail = () => {
  const { scrollingElement } = document;
  landedAt = null;
  holdOffWheelTail(scrollingElement, { padRoom: true });
  if (isWheelTailHeld(scrollingElement)) {
    landAgainOverWheelSteps();
  }
};
// Where the document was put as a page landed, for the frames after the hold
// (see landAgainOverWheelSteps). Null when something else places it — a list
// holding it, a row bringing the page in — and once the reader reaches for the
// page.
let landedAt = null;
// Chrome scrolls the tail off the main thread, and the hold reaches it at a
// commit: the steps already on their way still land, after what the landing
// wrote (Chrome 161: 49 to 76px, over the two frames after the hold). So the
// landing is written again over those frames; past them, the wheel no longer
// moves the document.
const WHEEL_STEP_FRAMES = 4;
const landAgainOverWheelSteps = () => {
  let frames = 0;
  const check = () => {
    frames++;
    if (
      landedAt &&
      (Math.abs(window.scrollX - landedAt.x) >= 1 ||
        Math.abs(window.scrollY - landedAt.y) >= 1)
    ) {
      window.scrollTo({
        top: landedAt.y,
        left: landedAt.x,
        behavior: "instant",
      });
    }
    if (frames < WHEEL_STEP_FRAMES) {
      requestAnimationFrame(check);
    }
  };
  requestAnimationFrame(check);
};

// A traversal back to `url`. The offset is written once the page returned to is
// rendered (see whenPageRendered): written sooner, the document still holds the
// page being left and clamps it to that height. Again once it has answered (see
// putBackOnceAnswered), when it rendered stand-ins (see putBackMeanwhile). The
// restoration owns the url's position from here: a page left taller than the
// one arriving is clamped by the render itself, under the url already
// returned to.
export const restoreScrollPositionOnReturn = (url) => {
  pendingRestoration = null;
  takeDocumentFromWheelTail();
  const href = keyOf(url);
  restoreScrollersOnReturn(href);
  const position = positionByUrl.get(href);
  if (!position) {
    return;
  }
  const restoration = startRestoration(position, href);
  whenPageRendered(() => {
    putBackOnceAnswered(restoration);
  });
};

// A page one arrives at for the first time starts at its top. Only a document
// navigation does that on its own: a pushState or a replaceState writes its
// entry with whatever scroll happened to be there, so without this the page
// opens at the offset of the one before it — and that borrowed offset is what
// is then remembered FOR it, and handed back on the way forward.
//
// Arrived at, which a push does not always mean. A push that keeps the pathname
// stacks an entry over the document the reader is scrolled in — a layer opened
// over the screen, a param whose values are places one came from (see
// navigation.md) — and the page under the new address is the one they never
// left. The path names the page; the search says what is drawn on or over it.
// So `from`, the url being left, tells an arrival from the same place said
// differently, and only the first is moved.
//
// A fragment does not make it less of an arrival. The browser finds nothing to
// scroll to after a pushState; url_target.js lands on the element right after
// this, when the page arriving can draw it already (see landOnUrlTarget), and
// otherwise brings it in once it renders, from this top — and when it never
// comes, the page is read from its top like any other.
//
// The document, because the document is the scrollport in the common case. An
// app that scrolls an element of its own scrolls it itself.
export const startAtTop = (url, { from } = {}) => {
  if (!isArrival(url, { from })) {
    stayInPlace(url);
    return;
  }
  pendingRestoration = null;
  takeDocumentFromWheelTail();
  const href = keyOf(url);
  carryScrollersOnceRendered(href);
  // Written down as well as done: a document already at its top fires no
  // scroll event, and a page left without ever being scrolled would have no
  // position to come back to — the return would keep the offset of the page
  // being left.
  writeLatest(positionByUrl, href, { x: 0, y: 0 });
  // A list holding the document is placing it itself (see holdScroller).
  // Called before the page arriving renders (see whenRenderingResumes), so not
  // one of its lists: one on a page the arrival carries over, or outside every
  // route container. A row bringing the page in lands it as it rests (see
  // registerRow).
  if (isDocumentHeld() || isLandedByRow(url)) {
    return;
  }
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  landedAt = { x: 0, y: 0 };
};
// Where an arrival landed on the element its address designates (see
// landOnUrlTarget), written down for the reason startAtTop writes its top: a
// placement leaving the document at the offset it was at fires no scroll
// event, and the url would keep that top.
export const keepArrivalOffset = (url) => {
  landedAt = { x: window.scrollX, y: window.scrollY };
  writeLatest(positionByUrl, keyOf(url), landedAt);
};
// A url the page is shown under without changing: a push or a replace that
// keeps the page (see startAtTop, prepareLanding). Nothing scrolls, so nothing
// says where the document stands under it — written down here, or a return to
// it would find nothing and keep the offset of the page being left.
//
// The offset as its scroll events last told it, not read again: a read here
// would lay the page out in the middle of a routing, once per address a
// settling param writes. Deaf with the recording: a row of tabs replaces the
// url as it travels, and the offset belongs to nobody until the row says where
// its tab lands (see arriveAtScrollPosition). A position still being put back
// is the url's already (see moveRestoration).
//
// `rewrittenFrom`: the address the page was shown under, when the page itself
// wrote the new one over it (see forgetAddressRewritten).
export const stayInPlace = (url, { rewrittenFrom } = {}) => {
  const href = keyOf(url);
  scrollersStayInPlace(href);
  if (pendingRestoration && pendingRestoration.url !== href) {
    moveRestoration(href);
  }
  if (documentOffset === null || suspendCount) {
    return;
  }
  if (!pendingRestoration) {
    writeLatest(positionByUrl, href, documentOffset);
  }
  if (rewrittenFrom !== undefined && keyOf(rewrittenFrom) !== href) {
    forgetAddressRewritten(rewrittenFrom);
  }
};
// A reload or a return still waited for follows the address, as the
// scrollers' return does (see moveReturn in named_scrollers.js): a param
// settling while the page is put back — the read it waits for called off and
// asked again — is the same page said differently. The position is the new
// address's from here, kept from what clamps the document meanwhile like the
// one it was written for: a wait that fails leaves it for the visit, or the
// reload, that brings the page back under the address it is shown under.
// Another page is a redirection, which the return was not going to.
const moveRestoration = (href) => {
  if (isArrival(href, { from: pendingRestoration.url })) {
    pendingRestoration = null;
    return;
  }
  pendingRestoration.url = href;
  writeLatest(positionByUrl, href, pendingRestoration.position);
};

// A push or a replace that reads as a return (see link_return.js) lands where
// its address was last left, as a traversal does
// (restoreScrollPositionOnReturn) — when it was ever left: an address never
// read is an arrival like any other, and one that keeps the page moves nothing
// either way. The address as written, search included: a param changed since
// shows something else, which opens like an arrival.
export const hasScrollPositionToReturnTo = (url, { from }) => {
  if (!isArrival(url, { from })) {
    return false;
  }
  return positionByUrl.has(keyOf(url));
};

// An arrival at a page whose scrollport is already showing another one: the
// tabs of a row share the document, and the offset on it is whichever tab was
// last read. Where this one was read, and its top when it never was — leaving
// the offset alone would seat the reader wherever the neighbour happened to
// be, so here "nothing recorded" and "stay" are not the same thing.
//
// Called outside a Preact commit only, like scrollTo: a row of tabs measures
// its window right after, so what the top shows is built first here rather
// than in the frame (see box_mount.jsx).
export const arriveAtScrollPosition = (url) => {
  takeDocumentFromWheelTail();
  if (restoreScrollPosition(url)) {
    return;
  }
  buildDeferredBoxesAbove(window.innerHeight);
  startAtTop(url);
};
// Where arriveAtScrollPosition puts the document for `url`, read ahead: the row
// shows a page it brings in at that offset for the whole movement, so landing
// moves nothing. A list holding the document places it itself (see
// holdScroller), somewhere nothing can read before it has.
export const landingOffsetOf = (url) => {
  const position = positionByUrl.get(keyOf(url));
  return position ? position.y : 0;
};

// What the offset shows is built first: written into a document still missing
// a deferred box, the offset is clamped (see box_mount.jsx). That build
// is a render of its own, so this is never called from inside a commit — a
// caller that learns the page is there from a layout effect (observeRouteRender)
// writes once that commit has ended.
const scrollTo = ({ x, y }) => {
  buildDeferredBoxesAbove(y + window.innerHeight);
  window.scrollTo({ top: y, left: x, behavior: "instant" });
  landedAt = { x, y };
};
