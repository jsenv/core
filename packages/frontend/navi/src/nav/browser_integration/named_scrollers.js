/**
 * The document is not the only scrollport of a page. A list scrolling itself
 * (a `<List expandY>` under a search field that stays put), a box scrolling
 * what it holds (a `<Box overflowX="auto">` of cards, see
 * box_scroll_memory.jsx) are left and come back to the same way, and the
 * browser never knew they were scrollports at all: those say where they are by
 * name (rememberScrollerPosition), under the same URL and for the same session
 * as the document's offset (see scroll_store.js), and ask it back when they
 * mount again (recallScrollerPosition) — or, still mounted, when the address
 * they are shown under is returned to (recallScrollerPositionOnReturn): where
 * a scroller opens is its address's, not its mount's. What a push means for
 * them is what it means for the document — an arrival opens at the top (see
 * startAtTop in scroll_restoration.js): the page arrived at has its named
 * positions dropped before its lists render, so a list recalls only on the way
 * back — or on a push that says it is one (see link_return.js). A scroller
 * that outlives a navigation — its page stays under a new address, or it lives
 * outside the page that changed — is shown under the new address too, and is
 * carried to it (see carryScrollersOnceRendered). An address can also be
 * rewritten by the return itself, before the page is there to ask: what it
 * kept follows it (see startReturn). A scroller that goes while its page stays
 * — a popup closing over the same address — has nothing to come back to, and
 * says so as it leaves (forgetScrollerUnlessPageLeft).
 *
 * Net: tests/list_reload_held_on_an_item (a named scroller after a reload).
 */

import { signal } from "@preact/signals";

import { whenPageRendered } from "../rendering_hold.js";
import {
  isArrival,
  keyOf,
  loadStore,
  readShownUrl,
  scrollerPositionsByUrl,
  writeLatest,
} from "./scroll_store.js";

// What each named scroller still mounted last said: its position and the url
// it said it under. What tells a scroller leaving a page that stays from one
// leaving with its page, and what one outliving a navigation is carried with.
const saidByScrollerName = new Map();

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
export const carryScrollersOnceRendered = (url) => {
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

// What an arrival (see isArrival) means for the page's own scrollers. The
// document is scrolled to its top once the page is there (see startAtTop in
// scroll_restoration.js); a list opens where it decides to in its first
// render, so what it must not find is dropped before the routing renders
// anything.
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
// there the reader's hand ends the return (see endReturnOnReaderReach): the
// address their press writes can be another place — a tab whose list goes by the
// same id — and nothing tells it from the same one said differently.
//
// `url` is where the page come back to is shown. The document's position,
// held by its restoration rather than looked up by an address, follows the
// address the same way (see moveRestoration in scroll_restoration.js).
let pendingReturn = null;
// Called before the routing of a return, as forgetScrollersOnArrival is before
// the routing of an arrival (see navigation_landing.js);
// restoreScrollersOnReturn comes after it.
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
export const markReturnDrawnOnceRendered = () => {
  const scrollerReturn = pendingReturn;
  if (!scrollerReturn) {
    // An arrival came first: the page returned to sent the reader elsewhere.
    return;
  }
  whenPageRendered(() => {
    scrollerReturn.drawn = true;
  });
};

// The scrollers' part of a traversal back to `href` (see
// restoreScrollPositionOnReturn in scroll_restoration.js): the ones still
// mounted under that address are told (see scrollerReturnSignal), the ones
// that outlive the page left are carried, and the return is drawn once the
// page is.
export const restoreScrollersOnReturn = (href) => {
  scrollerReturnSignal.value = pendingReturn;
  carryScrollersOnceRendered(href);
  markReturnDrawnOnceRendered();
};
// The scrollers' part of a url shown without the page changing (see
// stayInPlace in scroll_restoration.js): a return still waited for follows the
// address, and the scrollers that stay are carried to it.
export const scrollersStayInPlace = (href) => {
  if (pendingReturn) {
    moveReturn(pendingReturn, href);
  }
  carryScrollersOnceRendered(href);
};
// The reader's hand, once the page returned to is drawn (see
// installScrollRestoration in scroll_restoration.js).
export const endReturnOnReaderReach = () => {
  if (pendingReturn && pendingReturn.drawn) {
    pendingReturn = null;
  }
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
 * offset ahead is (see landingOffsetOf in scroll_restoration.js). Read only:
 * what the stand-in does is kept nowhere.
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
// is no return. Not for a scroller on a page being left (`routePage`, kept
// hidden while its route transition plays): the address returned to is not
// where it is shown. Taken back, the position is said under that address
// again: the one the scroller said under the address it leaves is not carried
// over it (see carryScrollersOnceRendered).
export const recallScrollerPositionOnReturn = (
  name,
  scrollerReturn,
  routePage,
) => {
  if (!scrollerReturn) {
    return undefined;
  }
  if (
    routePage !== null &&
    (routePage.hasLeft() || routePage.leavingSignal.peek())
  ) {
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

// A scroller given another name while it stays mounted: the one named before
// leaves, the one named now arrives, what an unmount and a mount would say
// (see forgetScrollerUnlessPageLeft). Where it opens, `opening` when nothing
// is kept under its new name: every scroller has an opening of its own, and a
// renamed one left where the name before had it would open on a place of
// another scroller.
export const renameScroller = (nameLeft, name, opening) => {
  forgetScrollerUnlessPageLeft(nameLeft);
  return recallScrollerPosition(name) ?? opening;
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
