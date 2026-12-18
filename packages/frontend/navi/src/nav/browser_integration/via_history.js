import { findEvent } from "@jsenv/dom";

import { runUnwatched } from "../../action/run_unwatched.js";
import { setActionDispatcher } from "../../action/actions.js";
import { noteShownByBrowser } from "../page_change.js";
import { whenRenderingResumes } from "../rendering_hold.js";
import { addressesHoldSameStates, resolveRouteRedirection } from "../route.js";
import { isUrlOfThisDocument } from "../route_pattern.js";
import {
  forgetScrollersOnArrival,
  hasScrollPositionToReturnTo,
  installScrollRestoration,
  isArrival,
  restoreScrollPositionOnReturn,
  startAtTop,
  startReturn,
  stayInPlace,
} from "./scroll_restoration.js";
import {
  isTargetWriteInProgress,
  landOnUrlTarget,
  rearmUrlTarget,
} from "../url_target/url_target.js";
import { announceRouting, publishTraversalAsked } from "./before_routing.js";
import { whenDocumentMayEnd } from "./document_may_end.js";
import {
  canNavBackSignal,
  commitNavDepth,
  forgetRecordedUrlOfEntryLeft,
  NAV_DEPTH_STATE_KEY,
  readRecordedUrlOfEntryNextDoor,
  resolveNavDepth,
  stateWithNavDepthOnLoad,
} from "./document_back_and_forward.js";
import {
  applyPressWrites,
  documentStateSignal,
  dropGeneratedIdKeys,
  resolveEffectiveDocumentState,
  runPressWritesAfterRouting,
  updateDocumentState,
  writePressWritesHere,
} from "./document_state_signal.js";
import { documentUrlSignal, updateDocumentUrl } from "./document_url_signal.js";
import { getHrefTargetInfo } from "./href_target_info.js";
import { linkAsksForDocument } from "./link_document.js";
import { linkOpensElsewhere, pressOpensElsewhere } from "./link_elsewhere.js";
import {
  linkAsksToOpen,
  NAV_STATE_ENTERED_VALUE,
  readPageStateUnderPopup,
  resolveOpenOnArrival,
} from "./link_open.js";
import { linkAsksForReplace } from "./link_replace.js";
import { findPressedLink, readLinkHref } from "./pressed_link.js";
import { linkAsksForReturn } from "./link_return.js";
import {
  isUrlVisited,
  markUrlAsVisited,
  visitedUrlsSignal,
} from "./visited_urls.js";

export const setupBrowserIntegrationViaHistory = ({
  applyActions,
  applyRouting,
  isRouting,
}) => {
  let globalAbortController = new AbortController();
  const triggerGlobalAbort = (reason) => {
    globalAbortController.abort(reason);
    globalAbortController = new AbortController();
  };

  const dispatchActions = (params) => {
    const { requestedResult } = applyActions({
      globalAbortSignal: globalAbortController.signal,
      abortSignal: new AbortController().signal,
      ...params,
    });
    return requestedResult;
  };
  setActionDispatcher(dispatchActions);

  const getDocumentState = () => {
    const entryState = readEntryState();
    return entryState ? withoutVisitedSet({ ...entryState }) : null;
  };

  // Resolved against the address the document stands at (see readAddress).
  const isVisited = (url) => {
    return isUrlVisited(new URL(url, readAddress()).href);
  };

  // The one thing the History API cannot say and the Navigation API can, and
  // this document can for the entries it has seen: what stands NEXT to the
  // current entry. A link to the page one just came from is
  // morally a back — pushed, it grows the stack (A, B, A, B…) and lands at the
  // top; traversed, the stack stays what the reader thinks it is and the page
  // comes back where they left it. So a push whose destination is the entry
  // right behind (or right ahead) is turned into a traversal, and the whole
  // traverse machinery (routing, scroll, movement) answers it as if the
  // browser's own button had been pressed. The destination is that entry when
  // it holds the same states, however each address spells them (see
  // addressesHoldSameStates).
  //
  // Only towards entries of THIS document: a traversal to another document is
  // a full page load, which no press on a link asked for — the entries that
  // are ours are recorded as they are created, starting with the one this
  // document was loaded into.
  //
  // Read from the stack where the browser exposes it (window.navigation —
  // everywhere but Firefox today). The presence of window.navigation says
  // nothing about the entry: the spec makes currentEntry null in a document
  // that is not fully active, and iOS Safari answers null in a document that
  // plainly is (a booted app, minutes into a session). Without one, the
  // addresses this document recorded as it wrote its entries and landed on
  // them stand in (see document_back_and_forward.js).
  const sameDocumentEntryKeys = new Set();
  const rememberEntryIsOfThisDocument = () => {
    const currentEntry = window.navigation?.currentEntry;
    if (currentEntry) {
      sameDocumentEntryKeys.add(currentEntry.key);
    }
  };
  rememberEntryIsOfThisDocument();
  const urlOfEntryNextDoor = (delta) => {
    const currentEntry = window.navigation?.currentEntry;
    if (!currentEntry) {
      return readRecordedUrlOfEntryNextDoor(delta);
    }
    const entry = window.navigation.entries()[currentEntry.index + delta];
    if (!entry || !sameDocumentEntryKeys.has(entry.key)) {
      return null;
    }
    return entry.url;
  };
  const adjacentEntryDelta = (url) => {
    // Behind first: when the same page stands on both sides (A, B, A and one
    // is on B), a link to it reads as going back.
    for (const delta of [-1, 1]) {
      const urlNextDoor = urlOfEntryNextDoor(delta);
      if (urlNextDoor && addressesHoldSameStates(urlNextDoor, url)) {
        return delta;
      }
    }
    return 0;
  };
  // Where a back would land (see navBackTo, navBackToState in route.js).
  // Nothing while a back is in flight: the stack read here is the one around
  // the entry being left.
  const readUrlOfEntryBehind = () =>
    backInFlight ? null : urlOfEntryNextDoor(-1);

  const handleRoutingTask = (target, options) => {
    // Everything below this line reasons on the URL as a whole: it is compared
    // to the address, looked up in the history stack, written into the
    // document url signal and parsed there. A relative target ("/", "../x")
    // would silently lose every one of those — the browser would still resolve
    // it in pushState, but nothing else here would. So it is resolved once, at
    // the single door every navigation goes through, rather than by each caller
    // (navBack's fallback in particular arrives here raw).
    const url = new URL(target, readAddress()).href;
    // An address that only sends elsewhere never becomes anything here: asked
    // before the announcement, before the history write and before the routes,
    // so that what follows is entirely about where the reader is going (see
    // resolveRouteRedirection).
    const redirectionUrl = resolveRouteRedirection(url);
    if (redirectionUrl) {
      if (redirectionUrl === readAddress()) {
        // Asked to go where we already are: an address that redirects is never
        // the one being displayed, so there is nothing to go to and nothing to
        // stack on the history.
        writePressWritesHere(options.pressWrites);
        return undefined;
      }
      return handleRoutingTask(redirectionUrl, {
        ...options,
        reason: `${options.reason} (redirected from ${url})`,
        redirected: true,
      });
    }
    // A push to the place the document is at, with no state of its own for an
    // entry, takes the place of the entry: stacked, it would leave behind an
    // entry that a Back returns to without moving. The browser answers a link
    // to the address it shows the same way, and here the address may spell
    // that place another way too (see addressesHoldSameStates).
    if (
      options.navigationType === "push" &&
      options.state === undefined &&
      addressesHoldSameStates(url, readAddress())
    ) {
      options = { ...options, navigationType: "replace" };
    }
    // Decided before anything is announced: an elided push IS the traversal it
    // becomes, and the traversal will make its own announcements when the
    // browser answers — a before/after cycle here would be about a navigation
    // that never happens. A push with something of its own for its entry — a
    // state, what the press handed over (see carryByLinkNavigation) — is a
    // new entry, never one standing there already. So is a push a signal write
    // makes: the writes after it in the same move (a layer, then what is open
    // inside it) build on its address at once, and a traversal would only land
    // after they went to the entry being left.
    if (
      options.navigationType === "push" &&
      options.state === undefined &&
      !options.pressWrites &&
      !options.fromSignal
    ) {
      const delta = adjacentEntryDelta(url);
      if (delta !== 0) {
        // The press is still the press: what it asks of a route transition is
        // about this crossing, and the traversal is announced with it.
        elidedPressPending = {
          element: options.element,
          routeTransition: options.routeTransition,
        };
        publishTraversalAsked(elidedPressPending);
        // The entry being left carries the address the document is at.
        flushPendingReplace();
        if (delta === -1) {
          window.history.back();
        } else {
          window.history.forward();
        }
        return undefined;
      }
    }
    // A push or a replace onto the address already displayed changes the
    // entry's state and nothing the routes read (applyRoutingTask returns
    // before matching): announced to nobody. The announcements are for whoever
    // needs the page as it stands before a change — a hold on the rendering, a
    // picture for a transition — and there is no change to picture here; a hold
    // taken for it would only delay what the state write re-renders.
    if (isStateOnlyNavigation(url, options)) {
      return runUnwatched(() => applyRoutingTask(url, options));
    }
    // Before anything is written: the visited set, the URL and every route are
    // about to change, and this is the last moment the page still stands as it
    // was. And after, whichever way the change went out — so that whoever took
    // something at the first announcement has a definite place to give it back.
    // A navigation asked from inside this one's routing — a param put back, a
    // state written in reaction to the arrival — is part of it, and announced
    // by nobody (see announceRouting).
    //
    // Every caller below drops the value — a click handler has nothing to do
    // with what the routing returns — so a rejection here would become an
    // anonymous unhandled one, pointing at the navigation rather than at what
    // failed. Taken, and passed to the one place that knows what to do with an
    // error nobody displays (see run_unwatched.js).
    return announceRouting({ url, ...options }, () =>
      runUnwatched(() => applyRoutingTask(url, options)),
    );
  };

  const applyRoutingTask = (url, options) => {
    // Read before the history is written: the url the reader is being taken
    // away from, which is what decides where a push lands (see startAtTop) and
    // whether it carries the state (see resolveEffectiveDocumentState).
    const urlLeft = readAddress();
    const {
      reason,
      navigationType, // "load", "reload", "replace", "push", "traverse"
      redirected,
      landOn,
      debounce,
      pressWrites,
      asReturn,
    } = options;
    let { state } = options;

    // Where the entry being reached stands in this document's own stack —
    // decided before the state that carries it is built, and committed once
    // the entry is written: a write the browser refuses throws out of here
    // with nothing changed (see document_back_and_forward.js).
    const navDepthReached = resolveNavDepth(navigationType, state);

    if (navigationType === "push" || navigationType === "replace") {
      const effectiveState = applyPressWrites(
        resolveEffectiveDocumentState(state, {
          navigationType,
          isArrival: isArrival(url, { from: urlLeft }),
          currentState: getDocumentState(),
          sharedState: { [NAV_DEPTH_STATE_KEY]: navDepthReached.depth },
        }),
        pressWrites,
      );
      if (navigationType === "replace" && debounce && state === undefined) {
        // Nothing of its own for the entry: the address moves, the state is
        // carried over. The one kind of write allowed to lag, and only when
        // the state written asked for it (see replaceAddressWhenSettled).
        replaceAddressWhenSettled(effectiveState, url, debounce);
      } else {
        writeHistoryEntry(navigationType, effectiveState, url);
      }
      commitNavDepth(navDepthReached, url);
      rememberEntryIsOfThisDocument();
      updateDocumentUrl(url);
      updateDocumentState(effectiveState);
    } else {
      // traverse / reload: state comes from the history entry, no push/replace needed.
      if (landOn) {
        // The entry the back landed on, written over where it stands with
        // what must outlive the popped one (see navBack's `landOn`) — before
        // the routes read anything, so the only address they ever see is the
        // one being kept.
        state = resolveEffectiveDocumentState(landOn.state, {
          navigationType: "replace",
          currentState: state,
          sharedState: { [NAV_DEPTH_STATE_KEY]: navDepthReached.depth },
        });
        writeHistoryEntry("replace", state, url);
        rememberEntryIsOfThisDocument();
      } else if (redirected) {
        // The entry the browser is on names an address that only sends
        // elsewhere — a cold load on it, or a back into it. Written over where
        // it stands (the entry keeps its place in the stack, hence its state
        // and the depth in it): pressing back must not walk into it again.
        writeHistoryEntry("replace", state, url);
        rememberEntryIsOfThisDocument();
      }
      commitNavDepth(navDepthReached, url);
      // The history holds this address already: the entry was there to be
      // traversed to, or loaded.
      markUrlAsVisited(url);
      updateDocumentUrl(url);
      updateDocumentState(state);
    }

    // Skip route matching for state-only changes: push/replace to the same URL
    // (e.g. useNavState updating document state without changing the route).
    // Decided against the url left, read above before the history was written.
    if (isStateOnlyNavigation(url, options, urlLeft)) {
      runPressWritesAfterRouting(pressWrites);
      return undefined;
    }

    // The page's own scrollers are told of an arrival before the routing
    // renders anything: a list arriving decides where it opens in its first
    // render (see scroll_restoration.js). The document itself is moved once
    // the page is there, below. A push that says it is a return keeps them
    // (see link_return.js). They are told of a return before it too: the
    // routing can rewrite the address they are kept under (see startReturn).
    const isReturn =
      navigationType === "traverse" ||
      (navigationType === "push" &&
        asReturn &&
        hasScrollPositionToReturnTo(url, { from: urlLeft }));
    if (isReturn) {
      startReturn(url);
    } else if (navigationType === "push" && !asReturn) {
      forgetScrollersOnArrival(url, { from: urlLeft });
    }
    const { requestedResult } = applyRouting(url, {
      globalAbortSignal: globalAbortController.signal,
      reason,
      navigationType,
      isVisited,
      state,
    });
    runPressWritesAfterRouting(pressWrites);
    // Where the document lands, said by what kind of arrival this is. Never
    // before the picture of a transition is taken, which would be of a page
    // at its top (see rendering_hold.js), and after the history has been
    // written, so the entry being left keeps the offset it is at. A return
    // also waits for the page it returns to: an offset is clamped to whatever
    // page the document holds when it is written. So does an arrival at an
    // element, which has to be rendered to be landed on (see
    // landOnUrlTarget).
    //
    // A replace leaves the document where it is: it is the same place said
    // differently — a param settling, a state written — and moving the reader
    // for it would throw them out of a page they never left. Where they stay
    // is written down for the new address (see stayInPlace). A push that keeps
    // the pathname is read the same way, by startAtTop itself. The one replace
    // that IS an arrival is a row of tabs travelling, and the row says so for
    // itself (see route_travel.jsx) — from inside the routing above, which is
    // why the replace is written down after it.
    if (isReturn) {
      restoreScrollPositionOnReturn(url);
    } else if (navigationType === "push") {
      whenRenderingResumes(() => startAtTop(url, { from: urlLeft }));
      landOnUrlTarget(url, { from: urlLeft });
    } else if (navigationType === "replace") {
      stayInPlace(url);
    }
    return requestedResult;
  };

  // A press on a link is one navigation, and what the press asks of the
  // history entry is part of it: a popup the link's own command closes is
  // closed on the entry the link leads to, while the one it leaves keeps what
  // the reader was looking at — a back finds the popup open. The link's
  // listeners run before the routing is asked (below), so a write they make
  // is handed over, keyed by the click, rather than written onto the entry
  // being left. Once the link has been answered there is nothing to hand
  // over to: the navigation, when there was one, has already written its
  // entry, and a write lands there by itself.
  const linkPressWritesMap = new WeakMap();
  const answeredLinkClickSet = new WeakSet();
  const carryByLinkNavigation = (event, pressWrite) => {
    const clickEvent = findEvent(event, "click");
    if (
      !clickEvent ||
      clickEvent.eventPhase === Event.NONE ||
      answeredLinkClickSet.has(clickEvent) ||
      !clickEvent.target.closest("a")
    ) {
      return false;
    }
    const pressWrites = linkPressWritesMap.get(clickEvent);
    if (pressWrites) {
      pressWrites.push(pressWrite);
    } else {
      linkPressWritesMap.set(clickEvent, [pressWrite]);
    }
    return true;
  };

  // A click on a link is answered on the link itself, after the link's own
  // listeners: a navi control decides there whether the press is allowed — it
  // refuses with preventDefault from its click reaction — and runs its command
  // and its action; only then does the routing take the browser's place. This
  // is the order the Navigation API integration gets for free, where the
  // navigation starts once the click has been dispatched.
  const onLinkClick = (e) => {
    answeredLinkClickSet.add(e);
    const pressWrites = linkPressWritesMap.get(e);
    linkPressWritesMap.delete(e);
    if (!routeLinkClick(e, pressWrites)) {
      writePressWritesHere(pressWrites);
    }
  };
  const routeLinkClick = (e, pressWrites) => {
    if (pressOpensElsewhere(e)) {
      // A new tab, a new window, a download: the browser's (see
      // link_elsewhere.js).
      return false;
    }
    if (e.defaultPrevented) {
      // Refused — by the link itself, or by whoever came before it.
      return false;
    }
    const linkElement = e.currentTarget;
    if (linkElement.hasAttribute("data-readonly")) {
      return false;
    }
    if (linkOpensElsewhere(linkElement)) {
      // Another tab or window, or a download (see link_elsewhere.js).
      return false;
    }
    const href = readLinkHref(linkElement);
    const { isEmpty, isCurrent, isSameOrigin, isAnchor } =
      getHrefTargetInfo(href);
    if (isEmpty || !isSameOrigin) {
      // Let link to other origins be handled by the browser
      return false;
    }
    if (!isUrlOfThisDocument(href)) {
      // Outside the directory the document's addresses start in (see
      // setBaseUrl): another document of this origin, the browser's to load.
      return false;
    }
    if (isAnchor) {
      // Fragment navigation belongs to the browser: it owns the indicated
      // part of the document, and taking it over would cost `:target` and the
      // focus handling that come with it. The entry it makes is answered once
      // made (see answerFragmentNavigation).
      //
      // A push never waits for a replace that is settling: the browser stacks
      // the fragment on the address it holds, which must be the one shown.
      flushPendingReplace();
      // Firefox fires its "popstate" after this task, and none at all for
      // the `#id` the address already names — whose entry it still empties.
      setTimeout(answerFragmentNavigation);
      if (isCurrent) {
        // Except this one, which the browser answers with a scroll and
        // nothing else: same pathname, same hash, so no event and no url
        // change reaches whoever is waiting on the designated element.
        rearmUrlTarget();
      }
      return false;
    }
    if (linkAsksForDocument(linkElement)) {
      // The link says its address is another document of this origin (see
      // link_document.js). Routing to it would land on the fallback route
      // instead of loading the page.
      return false;
    }
    // Nothing here declared a route, so there is nothing to route to: the
    // page is a plain document and a link in it is a plain link. Taking it
    // over anyway would push the url and then have nothing to show for it —
    // the address bar moves and the page does not (see applyRouting's own
    // "not called yet" branch, which is where that used to end up).
    if (!isRouting()) {
      return false;
    }
    e.preventDefault();
    const linkRoutingOptions = {
      reason: `"click" on a[href="${href}"]`,
      // A link that takes the place of the current entry instead of stacking
      // on it says so on itself (see link_replace.js). One to the place the
      // document is at is taken as one at the door (see handleRoutingTask).
      navigationType: linkAsksForReplace(linkElement) ? "replace" : "push",
      asReturn: linkAsksForReturn(linkElement),
      // Who started it. Announced with the navigation because a press
      // carries things the url does not: what a link asks of a route
      // transition is the first of them (see route_transition.jsx). Read by
      // whoever knows what to do with it, and it is the anchor itself —
      // resolved here, where it already is.
      element: linkElement,
      pressWrites,
    };
    // A link to a page with one of its popups open (see link_open.js).
    const open = linkAsksToOpen(linkElement);
    if (open) {
      routeWithPopupOpen(href, linkRoutingOptions, open);
      return true;
    }
    handleRoutingTask(href, linkRoutingOptions);
    return true;
  };
  // The page's entry, then the one the popup's opening writes over it (see
  // link_open.js), both before anything renders: the popup reads its key
  // when the page mounts it.
  const routeWithPopupOpen = (url, options, open) => {
    const { id, type } = resolveOpenOnArrival(open);
    const urlLeft = readAddress();
    // Already on the page: only the popup's opening is left to write.
    const onThePage = addressesHoldSameStates(url, urlLeft);
    const pageState = readPageStateUnderPopup(url, {
      state: options.state,
      urlLeft,
      stateLeft: getDocumentState(),
    });
    if (type !== "push") {
      handleRoutingTask(url, {
        ...options,
        navigationType: onThePage ? "replace" : options.navigationType,
        state: { ...pageState, [id]: NAV_STATE_ENTERED_VALUE },
      });
      return;
    }
    if (!onThePage) {
      handleRoutingTask(url, { ...options, state: pageState });
    }
    // Where the page landed: a redirection may have taken it elsewhere.
    handleRoutingTask(readAddress(), {
      ...(onThePage ? options : null),
      reason: `${options.reason}, with "${id}" open`,
      navigationType: "push",
      state: { ...getDocumentState(), [id]: NAV_STATE_ENTERED_VALUE },
    });
  };
  // Wired from the capture phase on window, the first place a click is seen,
  // so that a link is answered whatever handler stops the click on its way up
  // (a card's own onClick). Wired on every click: a listener an element
  // already has is not added twice, and a link seen for the first time is
  // wired before the click reaches it. The click a gesture leaves behind
  // never gets this far — its suppressor (click_suppression.js in
  // @jsenv/dom) stops it on window, before anything below.
  window.addEventListener(
    "click",
    (e) => {
      const linkElement = findPressedLink(e);
      if (!linkElement) {
        return;
      }
      linkElement.addEventListener("click", onLinkClick);
    },
    { capture: true },
  );

  window.addEventListener(
    "submit",
    () => {
      // Handle form submissions?
      // Not needed yet
    },
    { capture: true },
  );

  // The browser's own scroll restoration is taken over here rather than left
  // to whoever navigates: it is a decision about the document, and the entry
  // being left must be recorded from the first pixel scrolled.
  installScrollRestoration({ readAddress });

  // The document is leaving, or may be killed in the background: what the
  // entry says about it has to be what the document says (see
  // replaceAddressWhenSettled).
  whenDocumentMayEnd(flushPendingReplace);

  // A fragment navigation within the page shown — a `#id` link, the address
  // bar, `location.hash` — is the browser's, and makes its entry itself: a new
  // one for another `#id`, the same one for the `#id` the address already
  // names, with no state in either case. Its "popstate" is no traversal: the
  // entry is answered as the push or the replace it is, with navi's state
  // written onto it (its depth, what is open on the page), the document url
  // following, nothing routed and no position put back — the page has not
  // changed, and the browser has just placed the element. Asked by the
  // "popstate", the "hashchange" and the click, whichever comes first: only an
  // entry with no state is answered.
  const isFragmentOfDocumentUrl = (url) => {
    return urlWithoutHash(url) === urlWithoutHash(documentUrlSignal.peek());
  };
  const answerFragmentNavigation = () => {
    if (window.history.state !== null) {
      return;
    }
    const url = window.location.href;
    if (!isFragmentOfDocumentUrl(url)) {
      return;
    }
    const navigationType =
      url === documentUrlSignal.peek() ? "replace" : "push";
    const navDepthReached = resolveNavDepth(navigationType);
    const state = {
      ...withoutVisitedSet(documentStateSignal.peek()),
      [NAV_DEPTH_STATE_KEY]: navDepthReached.depth,
    };
    writeHistoryEntryNow("replace", state, url);
    commitNavDepth(navDepthReached, url);
    rememberEntryIsOfThisDocument();
    updateDocumentUrl(url);
    updateDocumentState(state);
  };

  window.addEventListener("popstate", (popstateEvent) => {
    if (isTargetWriteInProgress()) {
      // The fragment navigation navi makes to set `:target` (see
      // url_target.js): the entry keeps its address and its state.
      return;
    }
    if (
      popstateEvent.state === null &&
      !backInFlight &&
      !elidedPressPending &&
      isFragmentOfDocumentUrl(window.location.href)
    ) {
      // The browser's fragment navigation (see answerFragmentNavigation).
      // Chrome and Safari also fire one for the `#id` the address already
      // names, with the entry and its state left as they were.
      answerFragmentNavigation();
      return;
    }
    // The entry a pending replace was for is no longer the current one, and
    // the History API has no way to write it (see replaceAddressWhenSettled):
    // it keeps an address written earlier, which is not the one recorded.
    if (pendingReplace) {
      forgetRecordedUrlOfEntryLeft();
    }
    dropPendingReplace();
    const url = window.location.href;
    const state = popstateEvent.state;
    if (popstateEvent.hasUAVisualTransition) {
      // The browser has shown this traversal moving already (see
      // page_change.js): what navi would play for it is played no more.
      noteShownByBrowser();
    }
    const landOn = landOnPending;
    landOnPending = null;
    const elidedPress = elidedPressPending;
    elidedPressPending = null;
    if (landOn) {
      handleRoutingTask(landOn.url, {
        reason: `"popstate" event for ${url}, landing on ${landOn.url}`,
        navigationType: "traverse",
        state,
        landOn,
      });
      return;
    }
    handleRoutingTask(url, {
      reason: `"popstate" event for ${url}`,
      navigationType: "traverse",
      state,
      ...elidedPress,
    });
  });

  // A fragment navigation is left to the browser (see the click handler above)
  // and answered as the entry it makes (see answerFragmentNavigation). A
  // traversal between two fragments of the page is a "popstate" like any
  // other; the document url follows whichever moved it.
  window.addEventListener("hashchange", () => {
    answerFragmentNavigation();
    updateDocumentUrl(window.location.href);
  });

  const navTo = async (
    url,
    {
      replace,
      state,
      routeTransition,
      debounce,
      asReturn,
      open,
      fromSignal,
      element,
    } = {},
  ) => {
    const routingOptions = {
      reason: `navTo called with "${url}"`,
      navigationType: replace ? "replace" : "push",
      state,
      // Made by a signal written into the url (see route.js writeValueInUrl):
      // such a push is never turned into a traversal (see handleRoutingTask).
      fromSignal,
      // A push that lands where its address was last left (see
      // link_return.js).
      asReturn,
      // Milliseconds the browser's address waits for this replace to settle
      // (see replaceAddressWhenSettled); said by the state being written
      // (stateSignal's `debounceUrl`), never assumed.
      debounce,
      // What this one navigation asks of a route transition, said by the call
      // that starts it rather than by an element — the programmatic half of
      // what a <Link routeTransition> says (see route_transition.jsx).
      routeTransition,
      // The element pressed, when the call answers a press: what a link click
      // announces as its anchor.
      element,
    };
    if (open) {
      routeWithPopupOpen(url, routingOptions, open);
      return;
    }
    handleRoutingTask(url, routingOptions);
  };

  const stop = (reason = "stop called") => {
    triggerGlobalAbort(reason);
  };

  const reload = () => {
    const url = readAddress();
    const state = readEntryState();
    handleRoutingTask(url, {
      reason: "reload called",
      navigationType: "reload",
      state,
    });
  };

  // What the next "popstate" writes over the entry it lands on, when a back
  // asked for it (see navBack's `landOn`). Read by the popstate listener,
  // which is the one place the landing is applied.
  let landOnPending = null;
  // The press a push to the entry next door was made by, when it was taken as
  // a traversal (see handleRoutingTask): announced with the "popstate" that
  // answers it, which has no press of its own.
  let elidedPressPending = null;
  // The back navBack asked for, from history.back() to the "popstate" that
  // answers it. Meanwhile the document still reads the entry being left (see
  // whenBackLanded).
  let backInFlight = null;
  const whenBackLanded = (callback) => {
    if (backInFlight) {
      return backInFlight.then(callback);
    }
    return callback();
  };
  // A second back asked before the first one landed (two popups closed in the
  // same handler) waits for it: the browser would queue both, but the landing
  // has one slot, and its `landOn` was read on the entry the first back leaves.
  const navBack = (options) => whenBackLanded(() => navBackNow(options));
  const navBackNow = ({ fallback, landOn } = {}) => {
    if (canNavBackSignal.peek()) {
      // Resolved once the back has landed: the "popstate" it is answered with
      // reaches the routing listener first (registered at setup, before this
      // one), so whoever awaits this reads a document url and state that
      // already say where it landed.
      const landedPromise = new Promise((resolve) => {
        const onPopstate = () => {
          if (isTargetWriteInProgress()) {
            return;
          }
          window.removeEventListener("popstate", onPopstate);
          backInFlight = null;
          resolve(true);
        };
        window.addEventListener("popstate", onPopstate);
      });
      backInFlight = landedPromise;
      landOnPending = landOn || null;
      // The entry being left carries the address the document is at: a
      // forward back to it finds what was typed there.
      flushPendingReplace();
      window.history.back();
      return landedPromise;
    }
    if (fallback === undefined) {
      return undefined;
    }
    // Replace, not push: pushing the fallback would put the screen just left
    // one press ahead, and the device's own back button would walk straight
    // back into it — a loop with no way out of the app.
    navTo(fallback, { replace: true });
    return undefined;
  };

  const navForward = () => {
    flushPendingReplace();
    window.history.forward();
  };

  const init = () => {
    const url = window.location.href;
    const stateOnEntry = window.history.state;
    const state = stateWithNavDepthOnLoad(
      withoutVisitedSet(dropGeneratedIdKeys(stateOnEntry)),
    );
    if (state !== stateOnEntry) {
      // The entry itself has to carry it, not just the document state:
      // getDocumentState() reads the entry back, every state write copies what
      // it finds there onto the next one, and a back returning here reads its
      // depth from it.
      writeHistoryEntry("replace", state, url);
    }
    handleRoutingTask(url, {
      reason: "routing initialization",
      navigationType: "load",
      state,
    });
  };

  return {
    integration: "browser_history_api",
    init,
    navTo,
    stop,
    reload,
    navBack,
    whenBackLanded,
    readUrlOfEntryBehind,
    navForward,
    getDocumentState,
    carryByLinkNavigation,
    isVisited,
    visitedUrlsSignal,
  };
};

// Browsers refuse an address written too often: WebKit throws a SecurityError
// past 100 writes per 10 seconds, Chromium and Firefox drop the write. A state
// bound to the url and written per frame gets there in under two seconds, and
// a developer working in Chromium never sees it. Every write goes through
// writeHistoryEntry so the rate is measured against the strictest budget
// before any browser refuses, and so a refusal names its cause rather than
// `replaceState`.
//
// The address is written when the state is, and a state written per frame is
// the app's to hold during the gesture (an address is not a recording of a
// gesture). The one exception is asked for by the state itself (stateSignal's
// `debounceUrl`): a value whose every intermediate IS a valid address — the
// centre of a panned map. Its replaces are debounced: the browser is written
// once the state has stayed still for that long, with the last value. Nothing
// else in the document waits for it: the routes, the signals and the renders
// have moved on the spot, and only the browser's copy of the address
// (`window.location`) is behind — which is why everything here reads the
// address through readAddress / readEntryState rather than from the browser.
//
// What never waits: a push (an entry the reader can come back to, which must
// stand on top of the address as it is, so a pending replace is written
// first), a write that puts something INTO the entry (a state written by
// useNavState, a landOn — a record, not a mirror), and the writes a traversal
// makes on the entry it lands on. A traversal DROPS a pending replace: the
// browser has already moved to another entry, and the History API cannot
// write the one just left. The address kept on it is the last one written.
const HISTORY_WRITE_BUDGET = 100;
const HISTORY_WRITE_WINDOW_MS = 10_000;
const ADDRESS_WRITE_ADVICE = `An address is not a recording of a gesture: a value dragged per frame belongs to the gesture, and the state bound to the url is written once, on release. A state whose every intermediate value is a valid address can declare debounceUrl (milliseconds) instead.`;
// What an entry's state holds is copied by the browser into each entry, and
// WebKit counts every pushed state against a budget per document.
const ENTRY_STATE_ADVICE = `An entry's state (useNavState values, what a link or navTo hands over) must be small and made of what structuredClone can copy: plain objects, arrays, strings, numbers, booleans.`;

// The replace waiting for the state to settle, and the address this document
// stands at meanwhile. Read by everything here that would otherwise read
// window.location.href or window.history.state: the document is at the
// pending address, the browser just does not say so yet.
let pendingReplace = null;
let pendingReplaceTimer = null;
const readAddress = () => {
  return pendingReplace ? pendingReplace.url : window.location.href;
};
const readEntryState = () => {
  return pendingReplace ? pendingReplace.state : window.history.state;
};
const replaceAddressWhenSettled = (state, url, debounce) => {
  if (pendingReplaceTimer !== null) {
    clearTimeout(pendingReplaceTimer);
  }
  pendingReplace = { state, url };
  pendingReplaceTimer = setTimeout(flushPendingReplace, debounce);
};
const flushPendingReplace = () => {
  const pending = pendingReplace;
  dropPendingReplace();
  if (pending) {
    writeHistoryEntryNow("replace", pending.state, pending.url);
  }
};
const dropPendingReplace = () => {
  pendingReplace = null;
  if (pendingReplaceTimer !== null) {
    clearTimeout(pendingReplaceTimer);
    pendingReplaceTimer = null;
  }
};
const writeHistoryEntry = (navigationType, state, url) => {
  if (pendingReplace) {
    if (pendingReplace.url === url) {
      // This write stands where the pending one would: its state was built on
      // the pending state (see readEntryState), so it says everything the
      // pending write had to say.
      dropPendingReplace();
    } else {
      flushPendingReplace();
    }
  }
  writeHistoryEntryNow(navigationType, state, url);
};
const writeHistoryEntryNow = (navigationType, state, url) => {
  noteHistoryWrite(url);
  try {
    if (navigationType === "push") {
      window.history.pushState(state, null, url);
    } else {
      window.history.replaceState(state, null, url);
    }
  } catch (e) {
    if (e.name === "SecurityError") {
      throw new Error(
        `The browser refused to write the address ${url}: ${e.message}. ${ADDRESS_WRITE_ADVICE}`,
        { cause: e },
      );
    }
    if (e.name === "QuotaExceededError" || e.name === "DataCloneError") {
      throw new Error(
        `The browser refused to store the history entry of ${url}: ${e.message}. ${ENTRY_STATE_ADVICE}`,
        { cause: e },
      );
    }
    throw e;
  }
  // In the history from now on (see visited_urls.js).
  markUrlAsVisited(url);
};
const noteHistoryWrite = import.meta.dev
  ? (() => {
      const writeTimes = [];
      let warned = false;
      return (url) => {
        if (warned) {
          return;
        }
        const now = performance.now();
        writeTimes.push(now);
        while (writeTimes[0] < now - HISTORY_WRITE_WINDOW_MS) {
          writeTimes.shift();
        }
        if (writeTimes.length < HISTORY_WRITE_BUDGET) {
          return;
        }
        warned = true;
        const seconds = ((now - writeTimes[0]) / 1000).toFixed(1);
        console.warn(
          `[navi] the address was written ${HISTORY_WRITE_BUDGET} times in ${seconds}s (last: ${url}). Safari refuses more than ${HISTORY_WRITE_BUDGET} writes per ${HISTORY_WRITE_WINDOW_MS / 1000}s with a SecurityError, and the state then runs ahead of the address. ${ADDRESS_WRITE_ADVICE}`,
        );
      };
    })()
  : () => {};

const urlWithoutHash = (url) => {
  const urlObject = new URL(url);
  urlObject.hash = "";
  return urlObject.href;
};

// An entry written by navi up to 0.30.53 holds the tab's visited set (see
// visited_urls.js), and every state write starts from the state of the entry
// it leaves: taken out of what is read there, it is copied no further.
const VISITED_SET_STATE_KEY = "jsenv_visited_urls";
const withoutVisitedSet = (state) => {
  if (!state || !Object.hasOwn(state, VISITED_SET_STATE_KEY)) {
    return state;
  }
  const stateWithoutVisitedSet = { ...state };
  delete stateWithoutVisitedSet[VISITED_SET_STATE_KEY];
  return stateWithoutVisitedSet;
};

// Read before the history is written, in both places that ask: a push or a
// replace onto the url already displayed. Never a traverse — the browser has
// already moved the address when a popstate is handled, so the comparison
// would say "same" about every back and forward.
const isStateOnlyNavigation = (
  url,
  { navigationType },
  urlLeft = readAddress(),
) =>
  url === urlLeft &&
  (navigationType === "push" || navigationType === "replace");
