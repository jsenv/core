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
 * Kept per URL rather than per history entry: an entry has no name of its own
 * that survives a reload, and two entries on the same URL are the same place
 * to a reader. Kept for the addresses that can still be come back to (see
 * pruneAddressesLeftBehind), and in the session too, so a reload lands where
 * the browser would have landed — the flag above is a promise to do the whole
 * job. Written whenever the document may end (see document_may_end.js): a tab
 * the system discards in the background is never told it is leaving. Only a
 * reload, a back/forward load or a discarded tab coming back finds them: a
 * document loaded fresh in the same tab — an address typed, a link from
 * outside — is an arrival, which the browser lands at its top (see
 * documentLoadIsReturn).
 *
 * The document is not the only scrollport of a page. A list scrolling itself
 * (a `<List expandY>` under a search field that stays put), a box scrolling
 * what it holds (a `<Box overflowX="auto">` of cards, see
 * box_scroll_memory.jsx) are left and come back to the same way, and the
 * browser never knew they were scrollports at all: those say where they are by
 * name (rememberScrollerPosition), under the same URL and for the same session,
 * and ask it back when they mount again (recallScrollerPosition) — or, still
 * mounted, when the address they are shown under is returned to
 * (recallScrollerPositionOnReturn): where a
 * scroller opens is its address's, not its mount's. What a push means for
 * them is what it means for the document — an arrival opens at the top (see
 * startAtTop): the page arrived at has its named positions dropped before its
 * lists render, so a
 * list recalls only on the way back — or on a push that says it is one (see
 * link_return.js). A scroller that outlives a navigation —
 * its page stays under a new address, or it lives outside the page that
 * changed — is shown under the new address too, and is carried to it (see
 * carryScrollersOnceRendered). An address can also be rewritten by the return
 * itself, before the page is there to ask: what it kept follows it (see
 * startReturn). A scroller that goes while its page stays — a
 * popup closing over the same address — has nothing to come back to, and says
 * so as it leaves (forgetScrollerUnlessPageLeft).
 *
 * Every position is kept under the address the routing shows, which can be
 * ahead of the browser's: a replace waiting for its state to settle has moved
 * the page and not yet `window.location` (see readShownUrl).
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
 * lands where its kind says (see via_history.js), and one scrollport can be
 * shared by pages the browser is never told apart: a row of tabs replaces the
 * url under the same document, so the arrival — and the deafness the swap
 * needs, see suspendScrollRecording — is asked for by the row itself (see
 * route_travel.jsx).
 *
 * Net: tests/list_reload_held_on_an_item (a named scroller after a reload, a
 * tab discarded in the background). Nothing exercises the document's position
 * after a back, and this module does not load in node: it imports
 * box/box_mount.jsx.
 */

import { effect, signal } from "@preact/signals";
import { useContext, useLayoutEffect } from "preact/hooks";

import { FAILED, IDLE, RUNNING } from "../../action/action_run_states.js";
import { buildDeferredBoxesAbove } from "../../box/box_mount.jsx";
import { afterPaint } from "../../utils/after_paint.js";
import {
  holdOffWheelTail,
  isDocumentWheelTail,
} from "../../utils/wheel_tail.js";
import { decodeUrlPart } from "../decode_url_part.js";
import { whenPageRendered } from "../rendering_hold.js";
import { whenDocumentMayEnd } from "./document_may_end.js";
import {
  activeRouteActionsSignal,
  routeActionYetToAskSignal,
} from "../route_action.js";
import { RoutePageContext } from "../route_page_context.js";
import { observeRouteRender } from "../route_render.js";

const STORAGE_KEY = "navi_scroll_positions";

// Both maps hold their addresses in the order they were last written, the
// latest last (see writeLatest).
const positionByUrl = new Map();
// Where the document stands, as its scroll events last said, whoever it
// belongs to: what a url shown without the document moving is given (see
// stayInPlace). Null until the restoration is installed — nothing is recorded
// before.
let documentOffset = null;
// url -> (scroller name -> position). The position is whatever the scroller
// handed in: what it can put itself back on, in its own terms.
const scrollerPositionsByUrl = new Map();
// What each named scroller still mounted last said: its position and the url
// it said it under. What tells a scroller leaving a page that stays from one
// leaving with its page, and what one outliving a navigation is carried with.
const saidByScrollerName = new Map();

// The address the page is shown under, as the routing knows it (see
// installScrollRestoration): `window.location` lags behind a replace waiting
// for its state to settle (replaceAddressWhenSettled in either integration),
// and a scroll keyed by it meanwhile is written for the address being left.
// Resolved, as an address handed to navTo can be kept as it was given.
let readRoutingAddress = () => window.location.href;
const readShownUrl = () => {
  return keyOf(readRoutingAddress());
};

// The key a position is kept under: the address resolved, each part of its query
// decoded and encoded again as a route builds it. A param typed or pasted as
// written (`?list=with:owner-1`) and the same param built by a route
// (`?list=with%3Aowner-1`) are one value to the routing, so one place to come
// back to. Only the key: the address itself stays as written (see
// dropSearchParamsOnce in route.js). Commas stay as written, encoded or not: the
// routing splits an array on the raw ones (extractSearchParams).
const reencode = (part) => {
  const text = decodeUrlPart(part);
  // A part naming no text (a `%` alone) is kept as written, as the routing
  // keeps it.
  return text === null ? part : encodeURIComponent(text);
};
const reencodeSearchPair = (pair) => {
  const eqIndex = pair.indexOf("=");
  if (eqIndex === -1) {
    return reencode(pair);
  }
  const key = reencode(pair.slice(0, eqIndex));
  const value = pair
    .slice(eqIndex + 1)
    .split(",")
    .map(reencode)
    .join(",");
  return `${key}=${value}`;
};
const keyOf = (url) => {
  const urlObject = new URL(url, window.location.href);
  if (urlObject.search) {
    urlObject.search = urlObject.search
      .slice(1)
      .split("&")
      .map(reencodeSearchPair)
      .join("&");
  }
  return urlObject.href;
};

/**
 * Whether the document was loaded to come back to where the reader was — a
 * reload, a back or a forward into it, a tab the system discarded and the
 * reader came back to — rather than sent to its address.
 */
export const documentLoadIsReturn = () => {
  if (document.wasDiscarded) {
    return true;
  }
  const [navigationEntry] = performance.getEntriesByType("navigation");
  if (!navigationEntry) {
    return false;
  }
  return (
    navigationEntry.type === "reload" || navigationEntry.type === "back_forward"
  );
};
// Read as the document starts: the positions are loaded later, by whoever
// needs them first, and the page may have moved by then.
const urlArrivedAtByLoad = documentLoadIsReturn()
  ? null
  : keyOf(window.location.href);

// Read once, the first time anyone needs the positions: the document's
// restoration is installed by the routing, and a list remembering itself may
// mount in an app that never routes.
let storeLoaded = false;
const loadStore = () => {
  if (storeLoaded) {
    return;
  }
  storeLoaded = true;
  whenDocumentMayEnd(storePositions);
  let stored;
  try {
    stored = window.sessionStorage.getItem(STORAGE_KEY);
  } catch {
    // A session storage that refuses to answer (a private window, a policy) is
    // not a reason to lose the positions of THIS session.
    return;
  }
  if (!stored) {
    return;
  }
  try {
    const { document: documentPositions, scrollers } = JSON.parse(stored);
    for (const [url, position] of Object.entries(documentPositions || {})) {
      positionByUrl.set(keyOf(url), position);
    }
    for (const [url, positionByName] of Object.entries(scrollers || {})) {
      scrollerPositionsByUrl.set(
        keyOf(url),
        new Map(Object.entries(positionByName)),
      );
    }
  } catch {
    // Something else wrote there, or it was truncated.
  }
  // The address a fresh load arrived at is opened as an arrival, the document
  // and its lists alike (see forgetScrollersOnArrival): what the session kept
  // there is for a reload or a return.
  if (urlArrivedAtByLoad !== null) {
    positionByUrl.delete(urlArrivedAtByLoad);
    scrollerPositionsByUrl.delete(urlArrivedAtByLoad);
  }
  pruneAddressesLeftBehind();
};
const storePositions = () => {
  pruneAddressesLeftBehind();
  const scrollers = {};
  for (const [url, positionByName] of scrollerPositionsByUrl) {
    if (positionByName.size > 0) {
      scrollers[url] = Object.fromEntries(positionByName);
    }
  }
  try {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        document: Object.fromEntries(positionByUrl),
        scrollers,
      }),
    );
  } catch {
    // Full, or refused: the session is the only thing lost.
  }
};

// A position is kept for an address that can still be come back to. The
// history entries name most of them, and where the browser says which
// (window.navigation) every address they hold stays. A few the history no
// longer names are come back to all the same: a row of tabs replaces the
// address of the tab left, and pressing that tab again returns to it; a
// `<Link asReturn>` returns to wherever its address was last left. So the
// addresses last written stay besides, up to a count, and the rest go — the
// addresses a settling param wrote on its way, one per item a list passed,
// that nothing can return to. Without the browser saying which addresses its
// entries hold, the latest are kept, as many as a long session goes deep.
const ADDRESSES_UNNAMED_KEPT = 50;
const ADDRESSES_KEPT = 200;
const readAddressesNamedByHistory = () => {
  const navigation = window.navigation;
  // The API can answer a null entry for a document that plainly has one (iOS
  // Safari, see via_history.js): read as a browser without it.
  if (!navigation || !navigation.currentEntry) {
    return null;
  }
  const named = new Set();
  for (const entry of navigation.entries()) {
    if (entry.url) {
      named.add(keyOf(entry.url));
    }
  }
  return named;
};
const pruneAddressesLeftBehind = () => {
  const named = readAddressesNamedByHistory();
  const shown = readShownUrl();
  const limit = named ? ADDRESSES_UNNAMED_KEPT : ADDRESSES_KEPT;
  for (const map of [positionByUrl, scrollerPositionsByUrl]) {
    let kept = 0;
    const urlsLatestFirst = Array.from(map.keys()).reverse();
    for (const url of urlsLatestFirst) {
      if (url === shown || (named && named.has(url))) {
        continue;
      }
      kept++;
      if (kept > limit) {
        map.delete(url);
      }
    }
  }
  const largestSize =
    positionByUrl.size > scrollerPositionsByUrl.size
      ? positionByUrl.size
      : scrollerPositionsByUrl.size;
  pruneAtSize = largestSize + ADDRESSES_UNNAMED_KEPT;
};
// Written as the latest: what the count above keeps. Pruned as it grows too,
// for a session that is never hidden — once it has grown past what the last
// pruning kept, so a history deeper than the count is not pruned at every
// write.
let pruneAtSize = ADDRESSES_KEPT + ADDRESSES_UNNAMED_KEPT;
const writeLatest = (map, url, value) => {
  map.delete(url);
  map.set(url, value);
  if (map.size > pruneAtSize) {
    pruneAddressesLeftBehind();
  }
};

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
// reader's hand is what ends it.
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

// A row of pages the document scrolls (see route_travel.jsx) shows the page it
// brings in at the offset that page lands on, keeps the one it rests on where
// the reader left it, and writes the landing itself once it rests (see
// arriveAtScrollPosition). An arrival at one of its pages, or a return to one,
// is the row's to land: written by the routing, it moves the page being left
// for the whole travel. Each row answers for itself, with the address arrived
// at, once the routing has applied it.
const rowLandings = new Set();
export const registerRowLanding = (landsAt) => {
  rowLandings.add(landsAt);
  return () => {
    rowLandings.delete(landsAt);
  };
};
const isLandedByRow = (url) => {
  for (const landsAt of rowLandings) {
    if (landsAt(url)) {
      return true;
    }
  }
  return false;
};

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
  readRoutingAddress = readAddress;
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
  const onReaderReach = (event) => {
    if (!event.isTrusted || isDocumentWheelTail(event)) {
      return;
    }
    pendingRestoration = null;
    if (pendingReturn && pendingReturn.drawn) {
      pendingReturn = null;
    }
  };
  for (const type of ["pointerdown", "wheel", "keydown"]) {
    window.addEventListener(type, onReaderReach, {
      capture: true,
      passive: true,
    });
  }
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
// taken from that wheel as a page lands, until the wheel is over. Not where
// the room of its scrollbar cannot be kept (Chrome's classic scrollbars): the
// tail is left to it there.
const takeDocumentFromWheelTail = () => {
  holdOffWheelTail(document.scrollingElement);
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
  scrollerReturnSignal.value = pendingReturn;
  carryScrollersOnceRendered(href);
  markReturnDrawnOnceRendered();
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
// navigation does that on its own: a pushState creates its entry with whatever
// scroll happened to be there, so without this the page opens at the offset of
// the one before it — and that borrowed offset is what is then remembered FOR
// it, and handed back on the way forward.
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
  // registerRowLanding).
  if (isDocumentHeld() || isLandedByRow(url)) {
    return;
  }
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
};
// Where an arrival landed on the element its address designates (see
// landOnUrlTarget), written down for the reason startAtTop writes its top: a
// placement leaving the document at the offset it was at fires no scroll
// event, and the url would keep that top.
export const keepArrivalOffset = (url) => {
  writeLatest(positionByUrl, keyOf(url), {
    x: window.scrollX,
    y: window.scrollY,
  });
};
// Also what decides whether a push carries the state of the page it keeps
// (see resolveEffectiveDocumentState).
export const isArrival = (url, { from }) => {
  if (
    from !== undefined &&
    new URL(from, window.location.href).pathname ===
      new URL(url, window.location.href).pathname
  ) {
    return false;
  }
  return true;
};

// A url the page is shown under without changing: a replace, a push that
// keeps the page (see startAtTop). Nothing scrolls, so nothing says where the
// document stands under it — written down here, or a return to it would find
// nothing and keep the offset of the page being left.
//
// The offset as its scroll events last told it, not read again: a read here
// would lay the page out in the middle of a routing, once per address a
// settling param writes. Deaf with the recording: a row of tabs replaces the
// url as it travels, and the offset belongs to nobody until the row says where
// its tab lands (see arriveAtScrollPosition).
export const stayInPlace = (url) => {
  const href = keyOf(url);
  if (pendingReturn) {
    moveReturn(pendingReturn, href);
  }
  carryScrollersOnceRendered(href);
  if (
    documentOffset !== null &&
    !suspendCount &&
    !(pendingRestoration && pendingRestoration.url === href)
  ) {
    writeLatest(positionByUrl, href, documentOffset);
  }
};

// A scroller that outlives a navigation — its page stays under the new url, or
// it lives outside the page that changed (a sidebar list kept by every page) —
// is shown under that url as well, and says nothing there unless it moves: a
// return to it would find no position and open the list at its top. So it is
// carried, with the position it last said.
//
// Told apart once the navigation has rendered: until then a list about to be
// swapped out is as mounted as one that stays, and carried, its position is
// what a list of the same name arriving would read. By then one that left has
// said so (forgetScrollerUnlessPageLeft), and one that arrived has read its
// own and speaks under this url. One still mounted on its way out (a page kept
// hidden while its route transition plays) is carried, and forgets the copy as
// it unmounts under this url.
const carryScrollersOnceRendered = (url) => {
  whenPageRendered(() => {
    if (readShownUrl() !== url) {
      // Another navigation came first: what is mounted is shown under its url,
      // and its own carry says so.
      return;
    }
    for (const [name, said] of saidByScrollerName) {
      if (said.url === url) {
        continue;
      }
      writeScrollerPosition(url, name, said.position);
    }
  });
};

// A push that reads as a return (see link_return.js) lands where its address
// was last left, as a traversal does (restoreScrollPositionOnReturn) — when it
// was ever left: an address never read is an arrival like any other, and a push
// that keeps the page moves nothing either way.
export const hasScrollPositionToReturnTo = (url, { from }) => {
  if (!isArrival(url, { from })) {
    return false;
  }
  return positionByUrl.has(keyOf(url));
};

// The same arrival, for the page's own scrollers. The document is scrolled to
// its top once the page is there; a list opens where it decides to in its
// first render, so what it must not find is dropped before the routing
// renders anything.
export const forgetScrollersOnArrival = (url, { from } = {}) => {
  if (!isArrival(url, { from })) {
    return;
  }
  pendingReturn = null;
  scrollerPositionsByUrl.delete(keyOf(url));
};

// A return, until the reader takes over. The scrollers of the page it brings
// back ask for their position as they mount, under the address shown by then —
// and an app can rewrite the address before: inside the routing of the return, a
// param following what is on screen (a map's view) put back over the one the
// entry held; later, while a scroller waits for its data. The page come back to
// is the same, said differently, so what its address kept goes to the new one,
// over anything an older visit left there.
//
// Once the page is drawn, the scrollers it mounted speak for themselves (see
// carryScrollersOnceRendered): only the places still waited for move. And from
// there the reader's hand ends the return (see installScrollRestoration): the
// address their press writes can be another place — a tab whose list goes by the
// same id — and nothing tells it from the same one said differently.
//
// `url` is where the page come back to is shown. The document needs none of
// this: its position is held by the restoration, not looked up by an address
// (see startRestoration).
let pendingReturn = null;
// Called before the routing of a return, as forgetScrollersOnArrival is before
// the routing of an arrival; restoreScrollPositionOnReturn comes after it.
export const startReturn = (url) => {
  pendingReturn = { url: keyOf(url), drawn: false };
};
const moveReturn = (scrollerReturn, href) => {
  const { url, drawn } = scrollerReturn;
  if (url === href) {
    return;
  }
  if (isArrival(href, { from: url })) {
    // A redirection: another page, whose scrollers have places of their own.
    pendingReturn = null;
    return;
  }
  scrollerReturn.url = href;
  const keptByName = scrollerPositionsByUrl.get(url);
  if (!drawn) {
    writeLatest(scrollerPositionsByUrl, href, new Map(keptByName));
    return;
  }
  if (!keptByName) {
    return;
  }
  const positionByName = new Map(scrollerPositionsByUrl.get(href));
  for (const [name, position] of keptByName) {
    if (!saidByScrollerName.has(name)) {
      positionByName.set(name, position);
    }
  }
  writeLatest(scrollerPositionsByUrl, href, positionByName);
};
const markReturnDrawnOnceRendered = () => {
  const scrollerReturn = pendingReturn;
  if (!scrollerReturn) {
    // An arrival came first: the page returned to sent the reader elsewhere.
    return;
  }
  whenPageRendered(() => {
    scrollerReturn.drawn = true;
  });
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
};

export const rememberScrollerPosition = (name, position) => {
  loadStore();
  writeScrollerPosition(readShownUrl(), name, position);
};
const writeScrollerPosition = (url, name, position) => {
  const positionByName = scrollerPositionsByUrl.get(url) || new Map();
  writeLatest(scrollerPositionsByUrl, url, positionByName);
  positionByName.set(name, position);
  saidByScrollerName.set(name, { url, position });
};

export const recallScrollerPosition = (name) => {
  loadStore();
  const positionByName = scrollerPositionsByUrl.get(readShownUrl());
  if (!positionByName) {
    return undefined;
  }
  return positionByName.get(name);
};

/**
 * Where a scroller of a page not on screen opens, read ahead: the position a
 * `<List id={name}>` mounting under `page`'s address would put itself back on,
 * or `undefined` when nothing is kept there (never scrolled, or forgotten by an
 * arrival). For what stands in for the page until it is built — a `RouteTravel`
 * neighbour — to open its list where the page will, so the page replaces it
 * without moving:
 *
 * ```jsx
 * renderNeighbour={(page) => (
 *   <List defaultScrolled={scrolledAt(page, "clubs_list")}>…</List>
 * )}
 * ```
 *
 * The address is the one a hand bringing the page writes, as the document's
 * offset ahead is (see landingOffsetOf). Read only: what the stand-in does is
 * kept nowhere.
 *
 * @param {{route: object, params?: object}} page
 * @param {string} name - the `id` of the scroller on that page
 */
export const scrolledAt = (page, name) => {
  loadStore();
  const url = keyOf(page.route.buildUrl(page.params));
  const positionByName = scrollerPositionsByUrl.get(url);
  if (!positionByName) {
    return undefined;
  }
  return positionByName.get(name);
};

// A return to an address reaches the scrollers still mounted there too: a page
// kept under a search param that went and came back (`?list=b`, then back), a
// sidebar kept by every page. Each goes back where it was under that address,
// as one mounting there would (recallScrollerPosition) — where it opens is the
// address's, not the mount's. A new value per return (see startReturn), read by
// the scrollers that remember, so each re-renders once for it.
export const scrollerReturnSignal = signal(null);
// What `name` kept under the address returned to, when `scrollerReturn` is the
// return that put it on screen — a later navigation shows another address, and
// is no return. Taken back, the position is said under that address again: the
// one the scroller said under the address it leaves is not carried over it
// (see carryScrollersOnceRendered).
export const recallScrollerPositionOnReturn = (name, scrollerReturn) => {
  if (!scrollerReturn) {
    return undefined;
  }
  const url = readShownUrl();
  if (scrollerReturn.url !== url) {
    return undefined;
  }
  const position = recallScrollerPosition(name);
  if (position !== undefined) {
    saidByScrollerName.set(name, { url, position });
  }
  return position;
};

// Said by a scroller sent back to its start while it stays mounted: where it
// was is a place in what it no longer shows, so nothing is carried and nothing
// is come back to under this address until it says where it is again. What it
// said under another address stays, for the way back to that address.
export const forgetScrollerPosition = (name) => {
  loadStore();
  saidByScrollerName.delete(name);
  const positionByName = scrollerPositionsByUrl.get(readShownUrl());
  if (positionByName) {
    positionByName.delete(name);
  }
};

// Said by a scroller as it unmounts. Its page is being left when the url is
// already another one — the history is written before the page it names is
// taken down — and then its position is kept for the way back. The url still
// being the one it was last kept under means the page stays and the scroller
// alone goes (a popup closing, a section folding): there is no coming back to
// a place that was not left, and a position kept would greet the next mount
// under this address as a return.
export const forgetScrollerUnlessPageLeft = (name) => {
  const said = saidByScrollerName.get(name);
  if (said === undefined) {
    return;
  }
  saidByScrollerName.delete(name);
  const { url } = said;
  if (url !== readShownUrl()) {
    return;
  }
  const positionByName = scrollerPositionsByUrl.get(url);
  if (positionByName) {
    positionByName.delete(name);
  }
};
