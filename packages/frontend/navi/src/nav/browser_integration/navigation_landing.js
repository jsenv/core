/**
 * Where a navigation lands the reader, said by what kind of arrival it is: a
 * return puts the scrollers back where they were, a push or a replace to
 * another page starts the page at its top or on the element its address names,
 * a replace that keeps the page, or says it leaves the reader in place, stays
 * where it is.
 * One decision for both integrations (via_history.js, via_navigation.js).
 */

import { whenRenderingResumes } from "../rendering_hold.js";
import { landOnUrlTarget } from "../url_target/url_target.js";
import { forgetScrollersOnArrival, startReturn } from "./named_scrollers.js";
import {
  hasScrollPositionToReturnTo,
  isBroughtInByRow,
  restoreScrollPositionOnReturn,
  startAtTop,
  stayInPlace,
} from "./scroll_restoration.js";
import { isArrival } from "./scroll_store.js";

// Asked before the routing renders anything, it tells the page's own
// scrollers: a list arriving decides where it opens in its first render (see
// named_scrollers.js). A push or a replace that says it is a return keeps
// them (see link_return.js): a back that has no entry to go back to says so
// (navBack's fallback, navBackTo's). They are told of a return before it too:
// the routing can rewrite the address they are kept under (see startReturn).
// A `landing` is the back's return, whatever the replace that writes it (see
// navBack's `landOn`).
//
// What it returns moves the document, once the routing is applied. Never
// before the picture of a transition is taken, which would be of a page at its
// top (see rendering_hold.js), and after the history has been written, so the
// entry being left keeps the offset it is at. A return also waits for the
// page it returns to: an offset is clamped to whatever page the document holds
// when it is written. So does an arrival at an element, which has to be
// rendered to be landed on (see landOnUrlTarget).
//
// Pushed or replaced, another page is an arrival: what the history does with
// the entry being left says nothing of where the reader goes. A `<Link
// replace>`, a `redirectTo()` lead to a page they were not reading. A replace
// that keeps the page is the same place said differently — a param settling,
// a state written — and moving the reader for it would throw them out of a
// page they never left. Where they
// stay is written down for the new address (see stayInPlace). A push that
// keeps the pathname is read the same way, by startAtTop itself.
//
// A replace along a row of tabs is the reader browsing the row, which keeps
// each page where it was read (see isBroughtInByRow): the recording is deaf to
// this write, from the navigation's announcement at the latest. A push along
// it is an arrival like any other.
//
// A replace said `inPlace` is the address following what the reader looks at
// without going anywhere — a row the application slides itself, its address
// written once the slide rests — and stays, whatever the path (see navTo).
//
// A replace a signal writes on the path shown is the page saying anew where it
// is: the address it had was not left, and keeps no position to return to (see
// forgetAddressRewritten). Asked to return to an address without one, the page
// opens as an arrival, its lists included.
export const prepareLanding = (
  url,
  { navigationType, from, asReturn, inPlace, fromSignal, landing },
) => {
  const isReturn =
    navigationType === "traverse" ||
    landing ||
    ((navigationType === "push" || navigationType === "replace") &&
      asReturn &&
      hasScrollPositionToReturnTo(url, { from }));
  const arrives =
    !isReturn &&
    (navigationType === "push" ||
      (navigationType === "replace" &&
        !inPlace &&
        isArrival(url, { from }) &&
        !isBroughtInByRow(url)));
  if (isReturn) {
    startReturn(url);
  } else if (arrives) {
    forgetScrollersOnArrival(url, { from });
  }
  return () => {
    if (isReturn) {
      restoreScrollPositionOnReturn(url);
    } else if (arrives) {
      whenRenderingResumes(() => startAtTop(url, { from }));
      landOnUrlTarget(url, { from });
    } else if (navigationType === "replace") {
      const rewritten =
        fromSignal && !isArrival(url, { from }) && !isBroughtInByRow(url);
      stayInPlace(url, { rewrittenFrom: rewritten ? from : undefined });
    }
  };
};
