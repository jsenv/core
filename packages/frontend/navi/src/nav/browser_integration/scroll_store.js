/**
 * Where the scroll positions of this document are kept: the document's own
 * (scroll_restoration.js) and those of the scrollers that say where they are
 * by name (named_scrollers.js).
 *
 * Kept per URL rather than per history entry: an entry has no name of its own
 * that survives a reload, and two entries on the same URL are the same place
 * to a reader. Kept for the addresses that can still be come back to (see
 * pruneAddressesLeftBehind), and in the session too, so a reload lands where
 * the browser would have landed — telling the browser not to (see
 * installScrollRestoration in scroll_restoration.js) is a promise to do the
 * whole job. Written whenever the document may end (see document_may_end.js):
 * a tab the system discards in the background is never told it is leaving.
 * Only a reload, a back/forward load or a discarded tab coming back finds
 * them: a document loaded fresh in the same tab — an address typed, a link
 * from outside — is an arrival, which the browser lands at its top (see
 * documentLoadIsReturn).
 *
 * Every position is kept under the address the routing shows, which can be
 * ahead of the browser's: a replace waiting for its state to settle has moved
 * the page and not yet `window.location` (see readShownUrl).
 *
 * Net: tests/list_reload_held_on_an_item (a tab discarded in the background).
 */

import { decodeUrlPart } from "../decode_url_part.js";
import { whenDocumentMayEnd } from "./document_may_end.js";

const STORAGE_KEY = "navi_scroll_positions";

// Both maps hold their addresses in the order they were last written, the
// latest last (see writeLatest).
export const positionByUrl = new Map();
// url -> (scroller name -> position). The position is whatever the scroller
// handed in: what it can put itself back on, in its own terms.
export const scrollerPositionsByUrl = new Map();

// The address the page is shown under, as the routing knows it (see
// followRoutingAddress): `window.location` lags behind a replace waiting
// for its state to settle (replaceAddressWhenSettled in either integration),
// and a scroll keyed by it meanwhile is written for the address being left.
// Resolved, as an address handed to navTo can be kept as it was given.
let readRoutingAddress = () => window.location.href;
// Told by the routing as it installs (see installScrollRestoration in
// scroll_restoration.js).
export const followRoutingAddress = (readAddress) => {
  readRoutingAddress = readAddress;
};
export const readShownUrl = () => {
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
export const keyOf = (url) => {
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
export const loadStore = () => {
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
  // and its lists alike (see forgetScrollersOnArrival in named_scrollers.js):
  // what the session kept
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
// The page wrote its own address anew (a state following the scroll, say): the
// reader never left the one it had, and the position kept there is only the
// last one read before the write. A return to it would land there, so it goes
// — unless another entry of the history holds that address, whose back needs
// it. Where the browser hides its entries that cannot be known, and the
// position stays. What the lists kept stays too, for a param that comes back:
// a return that finds no position of the document forgets it (see
// prepareLanding).
export const forgetAddressRewritten = (url) => {
  const navigation = window.navigation;
  if (!navigation || !navigation.currentEntry) {
    return;
  }
  const href = keyOf(url);
  const currentKey = navigation.currentEntry.key;
  for (const entry of navigation.entries()) {
    if (entry.key !== currentKey && entry.url && keyOf(entry.url) === href) {
      return;
    }
  }
  positionByUrl.delete(href);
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
export const writeLatest = (map, url, value) => {
  map.delete(url);
  map.set(url, value);
  if (map.size > pruneAtSize) {
    pruneAddressesLeftBehind();
  }
};

// Whether `url` is another page than `from`, the url being left: the path
// names the page, the search says what is drawn on or over it (see startAtTop
// in scroll_restoration.js). Also what decides whether a push carries the
// state of the page it keeps (see resolveEffectiveDocumentState).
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
