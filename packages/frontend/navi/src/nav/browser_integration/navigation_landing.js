/**
 * Where a navigation lands the reader, said by what kind of arrival it is: a
 * return puts the scrollers back where they were, a push starts the page at
 * its top or on the element its address names, a replace stays where it is.
 * One decision for both integrations (via_history.js, via_navigation.js).
 */

import { whenRenderingResumes } from "../rendering_hold.js";
import { landOnUrlTarget } from "../url_target/url_target.js";
import { forgetScrollersOnArrival, startReturn } from "./named_scrollers.js";
import {
  hasScrollPositionToReturnTo,
  restoreScrollPositionOnReturn,
  startAtTop,
  stayInPlace,
} from "./scroll_restoration.js";

// Asked before the routing renders anything, it tells the page's own
// scrollers: a list arriving decides where it opens in its first render (see
// named_scrollers.js). A push that says it is a return keeps them (see
// link_return.js). They are told of a return before it too: the routing can
// rewrite the address they are kept under (see startReturn). A `landing` is
// the back's return, whatever the replace that writes it (see navBack's
// `landOn`).
//
// What it returns moves the document, once the routing is applied. Never
// before the picture of a transition is taken, which would be of a page at its
// top (see rendering_hold.js), and after the history has been written, so the
// entry being left keeps the offset it is at. A return also waits for the
// page it returns to: an offset is clamped to whatever page the document holds
// when it is written. So does an arrival at an element, which has to be
// rendered to be landed on (see landOnUrlTarget).
//
// A replace leaves the document where it is: it is the same place said
// differently — a param settling, a state written — and moving the reader for
// it would throw them out of a page they never left. Where they stay is
// written down for the new address (see stayInPlace). A push that keeps the
// pathname is read the same way, by startAtTop itself. The one replace that IS
// an arrival is a row of tabs travelling, and the row says so for itself (see
// route_travel.jsx): the recording is deaf to this write, from the
// navigation's announcement at the latest.
export const prepareLanding = (
  url,
  { navigationType, from, asReturn, landing },
) => {
  const isReturn =
    navigationType === "traverse" ||
    landing ||
    (navigationType === "push" &&
      asReturn &&
      hasScrollPositionToReturnTo(url, { from }));
  if (isReturn) {
    startReturn(url);
  } else if (navigationType === "push" && !asReturn) {
    forgetScrollersOnArrival(url, { from });
  }
  return () => {
    if (isReturn) {
      restoreScrollPositionOnReturn(url);
    } else if (navigationType === "push") {
      whenRenderingResumes(() => startAtTop(url, { from }));
      landOnUrlTarget(url, { from });
    } else if (navigationType === "replace") {
      stayInPlace(url);
    }
  };
};
