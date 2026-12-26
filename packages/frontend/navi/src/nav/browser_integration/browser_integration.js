import { computed } from "@preact/signals";
import {
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from "preact/hooks";

import { installReportDeadlineExtension } from "../../action/action_error_report.js";
import { updateActions } from "../../action/actions.js";
import { compareTwoJsValues } from "../../utils/compare_two_js_values.js";
import { notePageChange } from "../page_change.js";
import {
  addressesAreOnePlace,
  addressesHoldSameStates,
  setOnAllRouteReady,
  setRouteIntegration,
} from "../route.js";
import { RoutePageContext } from "../route_page_context.js";
import { observeRouteRender } from "../route_render.js";
import {
  documentIsBusySignal,
  routingWhile,
  windowIsLoadingSignal,
  workingWhile,
} from "./document_loading_signal.js";
import { canNavBackSignal } from "./document_back_and_forward.js";
import { documentStateSignal, isGeneratedId } from "./document_state_signal.js";
import { documentUrlSignal } from "./document_url_signal.js";
import { NAV_STATE_ENTERED_VALUE } from "./link_open.js";
import { setupBrowserIntegrationViaHistory } from "./via_history.js";
import { setupBrowserIntegrationViaNavigation } from "./via_navigation.js";

let updateRoutes;

const applyActions = (params) => {
  const updateActionsResult = updateActions(params);
  const { allResult, runningActionSet } = updateActionsResult;
  const pendingTaskNameArray = [];
  for (const runningAction of runningActionSet) {
    pendingTaskNameArray.push(runningAction.name);
  }
  workingWhile(() => allResult, pendingTaskNameArray);
  return updateActionsResult;
};
const applyRouting = (
  url,
  {
    globalAbortSignal,
    // state
    navigationType,
    isVisited,
    reason,
  },
) => {
  if (!updateRoutes) {
    // .init() not called yet
    // likely because code does not uses routing at all
    return {};
  }
  // The routes' actions follow the address by themselves (see routeAction):
  // what a navigation leaves to the routing is a reload, the one that asks
  // them again with the address unchanged.
  const { pageChanged, reloadSet } = updateRoutes(url, {
    navigationType,
    isVisited,
    // state,
  });
  if (pageChanged) {
    notePageChange();
  }
  if (!reloadSet || reloadSet.size === 0) {
    return {
      allResult: undefined,
      requestedResult: undefined,
    };
  }
  const updateActionsResult = updateActions({
    globalAbortSignal,
    // Not the navigation's own signal: the next navigation aborts that one, and
    // an action whose route still matches there would be left aborted — its
    // params do not change, so nothing would run it again.
    abortSignal: new AbortController().signal,
    rerunSet: reloadSet,
    reason,
  });
  const { allResult, runningActionSet } = updateActionsResult;
  const pendingTaskNameArray = [];
  for (const runningAction of runningActionSet) {
    pendingTaskNameArray.push(runningAction.name);
  }
  routingWhile(() => allResult, pendingTaskNameArray);
  return updateActionsResult;
};

// The history the app navigates through. via_history.js is what every browser
// gets today: Firefox has no window.navigation. via_navigation.js answers the
// same contract on the Navigation API and is meant to take over; an app asks
// for it with enableNavigationApi(), and the two are held to that contract by
// tests/browser_integration_contract. Created at its first use, or right after
// the modules importing navi have run their top level — which is where an app
// enables the other one — whichever comes first.
let navigationApiEnabled = false;
let browserIntegration = null;
const getBrowserIntegration = () => {
  if (!browserIntegration) {
    const setupBrowserIntegration =
      navigationApiEnabled && window.navigation
        ? setupBrowserIntegrationViaNavigation
        : setupBrowserIntegrationViaHistory;
    browserIntegration = setupBrowserIntegration({
      applyActions,
      applyRouting,
      // Routes are declared by the consumer and registered through
      // setOnAllRouteReady below, so "does this document route at all?" is
      // only answerable once that has run — hence a function, read at click
      // time rather than a value read at setup time.
      isRouting: () => Boolean(updateRoutes),
    });
  }
  return browserIntegration;
};
queueMicrotask(getBrowserIntegration);

/**
 * Navigates through the Navigation API (`window.navigation`) instead of the
 * History API, where the browser has it — elsewhere (Firefox) nothing changes.
 * Called at the top level of the app's entry, before `setupRoutes()`: the
 * history is taken in hand once, right after the modules have run.
 *
 * @example
 * import { enableNavigationApi, setupRoutes } from "@jsenv/navi";
 *
 * enableNavigationApi();
 * setupRoutes([HOME_ROUTE, GAME_ROUTE]);
 */
export const enableNavigationApi = () => {
  if (browserIntegration) {
    if (import.meta.dev) {
      console.warn(
        `enableNavigationApi() called once navi had already taken the history in hand, through ${browserIntegration.integration}: call it at the top level of the app's entry, before setupRoutes().`,
      );
    }
    return;
  }
  navigationApiEnabled = true;
};

/**
 * How long an error that nothing displayed is given before it is called
 * unhandled (see action_error_report.js, which knows the rule but not the DOM).
 *
 * A route action fails ON the url change, before its page exists: it is the
 * routing itself that will bring what displays the error, so the answer is only
 * final once the document has stopped moving AND the frame that paints what it
 * brought has been through. Anything faster tells an app displaying "you are
 * offline" that it displayed nothing.
 */
installReportDeadlineExtension((decide) => {
  const whenPainted = () => {
    // The frame that paints what routing brought, then the microtasks after it:
    // a render claiming the error is on either side of that paint, never later.
    requestAnimationFrame(() => {
      setTimeout(decide);
    });
  };
  if (!documentIsBusySignal.peek()) {
    whenPainted();
    return;
  }
  // Busy right now, so the synchronous first callback of subscribe() says
  // "busy" and is skipped; what unsubscribes below is a later one.
  const unsubscribe = documentIsBusySignal.subscribe((documentIsBusy) => {
    if (documentIsBusy) {
      return;
    }
    unsubscribe();
    whenPainted();
  });
});

setOnAllRouteReady((v) => {
  updateRoutes = v;
  getBrowserIntegration().init();
});
// Through navTo below, as any other navigation: a route asked for the address
// on display (ROUTE.navTo(paramsAlreadyThere)) pushes no entry the back button
// would return to without moving.
setRouteIntegration({
  navTo: (url, options) => navTo(url, options),
  readUrlOfEntryBehind: () => getBrowserIntegration().readUrlOfEntryBehind(),
  writeOnLanding: (amendUrl) =>
    getBrowserIntegration().writeOnLanding(amendUrl),
  navBack: (options) => getBrowserIntegration().navBack(options),
});

// "browser_history_api" or "browser_navigation_api".
export const navIntegratedVia = () => getBrowserIntegration().integration;
/**
 * Go to `target`, a url resolved against the address the document is at.
 *
 * @param {string} target
 * @param {object} [options]
 * @param {boolean} [options.replace] - Take the place of the current history
 *   entry rather than stacking on it (see `<Link replace>`).
 * @param {object} [options.state] - What the new entry holds (see useNavState).
 * @param {string|object} [options.routeTransition] - What this navigation asks
 *   of a route transition (see `<Link routeTransition>`). `"none"` also lands
 *   a `<RouteTravel>` row it moves without its travel.
 * @param {Element} [options.element] - The element pressed, when the call
 *   answers a press: the door a route transition of the application's own
 *   opens from (see docs/route_transitions.md, "A movement that opens from
 *   the element pressed"). A `<Link>` says it without being asked.
 * @param {boolean} [options.asReturn] - A push or a replace that is a return
 *   by meaning: the page lands where its address was last left — the
 *   document's offset, the lists' positions — as a back would bring it,
 *   instead of opening at its top. An address never left lands at the top as
 *   usual (see `<Link asReturn>`).
 * @param {boolean} [options.inPlace] - With `replace`: the address follows
 *   what the reader looks at, and they go nowhere — a row the application
 *   slides itself, its address written once the slide rests. The document
 *   stays at its offset and the lists at their positions, whatever the path,
 *   all of it kept under the new address. Without it, a replace to another
 *   path is an arrival at the top, as a push is.
 * @param {string|{id: string, type?: "push"|"replace"}} [options.open] - Land
 *   with one of the page's popups open, named the way its `navState` names it
 *   (`{ id: "results", type: "push" }`): the page's entry, then the popup's
 *   own as its opening would write it — closing it leaves the reader on the
 *   page, and Back then leaves the page. A popup whose open state is a url
 *   param needs none of this: it is in the address (`buildUrl`).
 */
export const navTo = (target, options) => {
  // Resolved against the address this document says it is at, not the one the
  // browser shows: a replace may be on its way there (see via_history.js).
  const currentUrl = documentUrlSignal.peek();
  const url = new URL(target, currentUrl).href;
  if (url === currentUrl && !options?.open) {
    if (options?.state === undefined) {
      return null;
    }
    // State-only update on same URL: skip if state is identical to current.
    const currentState = getBrowserIntegration().getDocumentState();
    if (compareTwoJsValues(options.state, currentState)) {
      return null;
    }
  }
  return getBrowserIntegration().navTo(url, options);
};
export const replaceUrl = (target, options = {}) => {
  return navTo(target, { ...options, replace: true });
};
export const stopLoad = (reason = "stopLoad() called") => {
  const windowIsLoading = windowIsLoadingSignal.value;
  if (windowIsLoading) {
    window.stop();
  }
  const documentIsBusy = documentIsBusySignal.value;
  if (documentIsBusy) {
    getBrowserIntegration().stop(reason);
  }
};
/**
 * Asks again for the page one is on, without reloading the document: the
 * actions of the routes matching the url run again (see routeAction), one that
 * failed included — what a "Retry" under a page that could not load calls.
 * The address, the history and the scroll stay as they are.
 *
 * Route actions only: a component's `useAsyncData(fn)`, or an action no route
 * reads, is not asked again. Nor does it bring back code whose `import()`
 * failed — the document refuses that address again without a request — so
 * the way out of a failed import is a fresh document,
 * `window.location.reload()` (docs/dynamic_import.md). Not the way out of an
 * identity change either — sign-out, another account: the stores, the
 * component reads and the lists' compositions stay, and they are the previous
 * person's (docs/resource.md, "An identity change is a fresh document").
 */
export const reload = () => getBrowserIntegration().reload();
/**
 * Go back to the screen this document came from.
 *
 * Only ever within this document: at the bottom of the stack (a url opened
 * cold — a shared link, a bookmark, a notification), the entry underneath
 * belongs to whoever sent the reader here, and going back there would take
 * them out of the app. Ask `canNavBackSignal`/`useCanNavBack()` to know which
 * of the two cases the arrow is in.
 *
 * @param {object} [options]
 * @param {string} [options.fallback]
 *   Where to land when there is nothing of this document behind. It takes the
 *   place of the current entry rather than stacking on it, and lands where
 *   its address was last left, as a back would (see `asReturn` on navTo).
 *   Without it, a navBack() with nowhere to go does nothing.
 * @param {{ url: string, state?: object }} [options.landOn]
 *   What the entry the back lands on reads once landed: its url, and its state
 *   (`undefined` keeps the state it has). Written over that entry within the
 *   back's own navigation, so the routes never see the entry as it was — the
 *   way a screen closed over a url keeps what was written to the url while it
 *   was open (see useNavState's leave()).
 * @returns {Promise<boolean>|undefined}
 *   When there is something to go back to: a promise resolved with `true`
 *   once the back has landed and been applied — the document url and state
 *   then say where it landed. A back preempted by another navigation, which
 *   lands nowhere, resolves `false` only under the Navigation API integration
 *   (see enableNavigationApi): the History API does not tell it
 *   apart. `undefined` otherwise — nothing happened, or the fallback took the
 *   current entry's place.
 */
export const navBack = (options) => getBrowserIntegration().navBack(options);
// Runs `callback` once the back navBack started has landed, at once when there
// is none: until then the document reads the entry that back is leaving, and
// a write made there is gone with it.
export const whenBackLanded = (callback) =>
  getBrowserIntegration().whenBackLanded(callback);
// Hands a write the press of a link asked for to the navigation that link
// starts (see the integrations' own carryByLinkNavigation): false, with
// nothing taken, when `event` is not a link's press still being answered.
export const carryByLinkNavigation = (event, pressWrite) =>
  getBrowserIntegration().carryByLinkNavigation(event, pressWrite);
/**
 * Go to `target` the way closing something pushed over the screen goes there (a
 * card over a map, a layer whose open state is a `history: "push"` param).
 *
 * - The entry behind is the place `target` names (the same page, with the same
 *   `history: "push"` states): back to it, landing on `target`. A tab switched
 *   while the layer was open stays as it is, where a plain `navBack()` brings
 *   back what that entry held.
 * - Anything else behind, nothing of this document behind, or an entry from
 *   before a reload: `target` takes the place of the current entry.
 *
 * @param {string} target - Where closing leads: the address one is at, without
 *   the layer (`ROUTE.buildUrl({ photo: undefined }, { amend: true })`).
 * @param {object} [options]
 * @param {boolean} [options.cancel] - The close is a cancel (Escape): back to the
 *   entry behind as it was, so what was changed while the layer was open goes
 *   back with it.
 * @returns {Promise<boolean>|undefined} What navBack returns: a promise when
 *   it goes back, `undefined` when `target` took the current entry's place.
 */
export const navBackTo = (target, options) =>
  whenBackLanded(() => navBackToNow(target, options));
const navBackToNow = (target, { cancel } = {}) => {
  const url = new URL(target, documentUrlSignal.peek()).href;
  const integration = getBrowserIntegration();
  const urlBehind = integration.readUrlOfEntryBehind();
  if (!urlBehind || !addressesAreOnePlace(url, urlBehind)) {
    // A back all the same: where `target` was last left (see link_return.js).
    navTo(url, { replace: true, asReturn: true });
    return undefined;
  }
  // The entry behind already reads as `target`, or is wanted as it reads:
  // routed as it is, with no replace over it.
  if (cancel || addressesHoldSameStates(url, urlBehind)) {
    return integration.navBack({ fallback: url });
  }
  return integration.navBack({ fallback: url, landOn: { url } });
};
export const navForward = () => getBrowserIntegration().navForward();
export const isVisited = (url) => getBrowserIntegration().isVisited(url);
export { visitedUrlsSignal } from "./visited_urls.js";

const idUsageMap = new Map();
// Keys found in the entry with nobody to claim them, already reported.
const orphanKeysReported = new Set();
const useNavStateWithWarnings = (id, options) => {
  const ownerRef = useRef(null);
  if (!ownerRef.current) {
    ownerRef.current = {};
  }
  const owner = ownerRef.current;

  // Claimed in the effect, never during render: only the effect has a cleanup
  // to give the id back, and a render is not always followed by its effects.
  // A page parked by a Suspense boundary (every hook cleanup run), rendered
  // again and taken down before the paint, leaves a render-time claim holding
  // the id for nobody — and the next mount reads a conflict.
  useEffect(() => {
    if (id === undefined) {
      return undefined;
    }
    const usage = idUsageMap.get(id);
    if (usage && usage.owner !== owner) {
      console.warn(
        `useNavState ID conflict detected!
ID "${id}" is already in use by another component.
This can cause UI state conflicts and unexpected behavior.
Two instances on screen need an id each. With one in the DOM, it was built twice: a key that changed while it was mounted, or a signal its popup reads written in a Picker's onOpen, which runs once the popup is built (seed that signal before the opening, see docs/popup_open.md).`,
      );
    } else {
      idUsageMap.set(id, { owner, stackTrace: new Error().stack });
    }
    scheduleOrphanGeneratedKeysCheck();
    return () => {
      if (idUsageMap.get(id)?.owner === owner) {
        idUsageMap.delete(id);
      }
    };
  }, [id]);

  return useNavStateBasic(id, options);
};

// A generated id (see isGeneratedId) names one mount. State written under one
// outlives that mount in the history entry — a page left with a popup open —
// and the mount coming back to the entry generates another id: the state is
// there, and nothing reads it. Reported when a component mounting on the entry
// finds such a key, the moment someone expected the state back.
//
// Checked once every effect of the flush has claimed its id: a component
// whose effect comes later in the same flush is not an orphan.
let orphanGeneratedKeysCheckScheduled = false;
const scheduleOrphanGeneratedKeysCheck = () => {
  if (orphanGeneratedKeysCheckScheduled) {
    return;
  }
  orphanGeneratedKeysCheckScheduled = true;
  queueMicrotask(() => {
    orphanGeneratedKeysCheckScheduled = false;
    warnAboutOrphanGeneratedKeys();
  });
};
const warnAboutOrphanGeneratedKeys = () => {
  const state = getBrowserIntegration().getDocumentState();
  if (!state) {
    return;
  }
  for (const key of Object.keys(state)) {
    if (
      !isGeneratedId(key) ||
      idUsageMap.has(key) ||
      orphanKeysReported.has(key)
    ) {
      continue;
    }
    orphanKeysReported.add(key);
    console.warn(
      `useNavState: this history entry holds "${key}", written by a component whose id was generated and that is not mounted anymore — a Picker without an id, a popup with navState and no id. A generated id names one mount, so nothing will read that state again: a popup open when this screen was left comes back closed. Give the component a stable id if it was meant to be found as it was.`,
    );
  }
};

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    idUsageMap.clear();
    orphanKeysReported.clear();
  });
}

const NO_OP = () => {};
const NO_ID_GIVEN = [undefined, NO_OP, NO_OP];
const countRenders = (count) => count + 1;
// What the computed below answers for a key the document state does not hold:
// key presence is the flag, and the value under a present key may be anything,
// undefined included.
const KEY_NOT_IN_STATE = Symbol("key_not_in_state");
const useNavStateBasic = (
  id,
  { debug, type = "replace", onLeave, defaultValue } = {},
) => {
  // Hooks must be called unconditionally — before the !id early return.
  //
  // Subscribed to this one key, through a computed, rather than to the state
  // as a whole: every popup with a nav state reads here, and a document state
  // is written whenever any of them opens — a list of forty names each with a
  // tooltip would re-render forty pickers, chains included, for the sheet
  // around them opening. The computed only wakes this component when what
  // sits under its own key changes.
  const keyValueComputed = useMemo(
    () =>
      computed(() => {
        const state = documentStateSignal.value;
        if (id && state && Object.hasOwn(state, id)) {
          return state[id];
        }
        return KEY_NOT_IN_STATE;
      }),
    [id],
  );
  const keyValue = keyValueComputed.value;
  // A page the address has left keeps reading the entry it was shown on until
  // it is taken down (kept hidden while a route transition plays): the new
  // entry would close what was open there — a Picker as a cancel — where the
  // same page taken down at once is only unmounted. Its render still happens:
  // the state is written before the routes say the page is left.
  const routePage = useContext(RoutePageContext);
  const keyValueReadRef = useRef(keyValue);
  const keyValueWithheld =
    keyValue !== keyValueReadRef.current &&
    routePage !== null &&
    !routePage.isShown();
  if (!keyValueWithheld) {
    keyValueReadRef.current = keyValue;
  }
  const keyValueRead = keyValueReadRef.current;
  // Owed rather than dropped, as in useAsyncData: the address can come back
  // before the container renders (a redirect straight back), and the page then
  // stays on screen.
  const [, rerender] = useReducer(countRenders, 0);
  useEffect(() => {
    if (!keyValueWithheld) {
      return undefined;
    }
    return observeRouteRender(() => {
      if (routePage.isShown()) {
        rerender();
      }
    });
  }, [keyValueWithheld]);
  const keyInState = keyValueRead !== KEY_NOT_IN_STATE;
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
  const prevKeyInStateRef = useRef(keyInState);
  // enteredRef tracks whether enter() was called without a matching leave() yet.
  // It lets the effect distinguish an external disappearance (back button → fire onLeave)
  // from a programmatic one (leave() already set it to false before the state updates).
  const enteredRef = useRef(false);
  // The enter() waiting for a back in flight to land (see whenBackLanded), so a
  // leave() asked before it lands calls it off, and so does an unmount: the
  // back may land on another page.
  const enterPendingRef = useRef(null);
  useEffect(() => {
    return () => {
      enterPendingRef.current = null;
    };
  }, []);
  useEffect(() => {
    const prevKeyInState = prevKeyInStateRef.current;
    prevKeyInStateRef.current = keyInState;
    // Read again: entered anew on the entry a back landed on, the key can be in
    // the state by the time this effect runs.
    const keyIsGone = keyValueComputed.peek() === KEY_NOT_IN_STATE;
    if (prevKeyInState && !keyInState && keyIsGone && enteredRef.current) {
      enteredRef.current = false;
      onLeaveRef.current?.();
    }
  }, [keyInState]);

  if (!id) {
    return NO_ID_GIVEN;
  }

  let effectiveType = type;
  // A push bakes the key into a history entry of its own, and an id naming a
  // render position (see isGeneratedId) can be claimed by two
  // mounts of this same page. A replace keeps the key on the entry the document
  // is already on, where the id at least names one render.
  if (type === "push" && isGeneratedId(id)) {
    if (import.meta.dev) {
      console.warn(
        `useNavState(${id}): this id looks auto-generated and type is "push" — falling back to "replace". A push history entry keyed by an unstable id won't survive a reload correctly, and could even collide with a different component's own auto-generated id. Pass a stable, explicit id to use type: "push".`,
      );
    }
    effectiveType = "replace";
  }

  const currentValue = keyInState ? keyValueRead : defaultValue;

  if (debug) {
    console.debug(`useNavState(${id}) current value is ${currentValue}`);
  }

  // enter(value): navigate TO this state (push or replace depending on type).
  // Calling enter() without a value stores "on" — the mere presence of the key
  // in the document state is enough to match; the value just allows associating
  // extra data with the entry when needed.
  //
  // Read and written on the entry the document lands on, as leave() is: entered
  // while another state's back is in flight (a popup of a group taking over
  // from the one that was open), it would copy and push over the entry that
  // back is leaving, and be taken down with it.
  const enter = (value = NAV_STATE_ENTERED_VALUE) => {
    const enterAsked = {};
    enterPendingRef.current = enterAsked;
    whenBackLanded(() => {
      if (enterPendingRef.current !== enterAsked) {
        return;
      }
      enterPendingRef.current = null;
      enterLandedEntry(value);
    });
  };
  const enterLandedEntry = (value) => {
    enteredRef.current = true;
    const currentStateCopy = getBrowserIntegration().getDocumentState() || {};
    if (Object.hasOwn(currentStateCopy, id) && currentStateCopy[id] === value) {
      return;
    }
    currentStateCopy[id] = value;
    navTo(documentUrlSignal.peek(), {
      replace: effectiveType !== "push",
      state: currentStateCopy,
    });
  };

  // leave(): navigate AWAY FROM this state (navBack in push mode, replace in replace mode).
  // isBack: when true (cancel close in push mode), the pushed entry is popped and
  //   everything written while it was entered (url, sibling state keys) is
  //   discarded with it. When false (confirmed close), those writes are kept —
  //   only this key is dropped.
  // Both push-mode closes pop the pushed entry. A keep-close that merely
  // rewrote it in place would leave two entries describing the same closed
  // screen — same url, same state — and the next back press would appear to do
  // nothing. So the keep path goes back like the cancel does, with what must
  // be kept written onto the entry the back lands on, in the same navigation:
  // a route param written while the state was entered is in the url being
  // kept, and a routing pass reading the entry behind as it was would take
  // that param for gone. Only with nothing of this document behind (the state
  // was entered on a cold-loaded url, navBack has nowhere to go) does it
  // rewrite in place.
  //
  // event: what asked for it. A leave the press of a link asks for (its
  //   --navi-close) is made by the navigation that link starts: the entry the
  //   link leads to does not hold the key, and every entry behind is left as
  //   the reader saw it — a back finds the state still entered.
  //
  // discard: writes that must not outlive the state (a popup's `ownSignals`),
  //   made where the leave puts them: before a kept url is read, once a back
  //   has landed, and not at all when a link's navigation carries the leave —
  //   the entry left keeps the state entered, and them with it.
  const leave = ({ isBack, event, discard = NO_OP } = {}) => {
    enteredRef.current = false;
    enterPendingRef.current = null;
    if (!Object.hasOwn(getBrowserIntegration().getDocumentState() || {}, id)) {
      // Left already, by the outside: a back press.
      discard();
      return;
    }
    if (
      event &&
      getBrowserIntegration().carryByLinkNavigation(event, {
        editState: (state) => {
          const stateWithoutKey = { ...state };
          delete stateWithoutKey[id];
          return stateWithoutKey;
        },
        otherwise: () => leaveEntry({ isBack, discard }),
      })
    ) {
      return;
    }
    leaveEntry({ isBack, discard });
  };
  // Read and written on the entry the document lands on: a leave asked while
  // another one's back is in flight (a popup closed with the one under it)
  // would otherwise carry that entry's url and state — the other key
  // included — onto the wrong one.
  const leaveEntry = ({ isBack, discard }) => {
    whenBackLanded(() => leaveLandedEntry({ isBack, discard }));
  };
  const leaveLandedEntry = ({ isBack, discard }) => {
    if (!Object.hasOwn(getBrowserIntegration().getDocumentState() || {}, id)) {
      return;
    }
    if (effectiveType === "push" && canNavBackSignal.peek() && isBack) {
      Promise.resolve(getBrowserIntegration().navBack()).then(discard);
      return;
    }
    discard();
    const currentStateCopy = getBrowserIntegration().getDocumentState() || {};
    if (effectiveType === "push" && canNavBackSignal.peek()) {
      delete currentStateCopy[id];
      getBrowserIntegration().navBack({
        landOn: { url: documentUrlSignal.peek(), state: currentStateCopy },
      });
      return;
    }
    delete currentStateCopy[id];
    navTo(documentUrlSignal.peek(), {
      replace: true,
      state: currentStateCopy,
    });
  };

  return [currentValue, enter, leave];
};

/**
 * Stores a named value in the browser's document state and returns it reactively.
 * The component re-renders whenever the value changes (navigation, back/forward button).
 * In a page the address has left — kept hidden while a route transition plays —
 * the value stays the one of the entry that page was shown on.
 *
 * @param {string} id
 *   Unique key used to store the value in document state. Must be stable across renders.
 *
 * @param {object} [options]
 * @param {"push"|"replace"} [options.type="replace"]
 *   Controls how enter() adds the state to browser history.
 *   - "push": creates a new history entry — pressing the back button removes it and calls onLeave.
 *   - "replace": updates the current history entry — no extra history entry is created.
 *   Silently downgraded to "replace" (with a dev-only console.warn) when `id`
 *   looks auto-generated (navi's own, or preact's useId()) — an unstable id baked
 *   into a pushed history entry won't survive a reload correctly, and could
 *   even collide with a different component's own auto-generated id. Pass a
 *   stable, explicit id to actually get "push" behavior.
 * @param {() => void} [options.onLeave]
 *   Called when the state key disappears **externally** — e.g. the user presses the browser
 *   back button. Not called when leave() is invoked programmatically.
 * @param {*} [options.defaultValue]
 *   Value returned when `id` is absent from document state. Defaults to `undefined`.
 *
 * @returns {[value, enter, leave]}
 *   - `value`: current value from document state, or `defaultValue` when the key is absent.
 *   - `enter(value = "on")`: navigate TO this state (stores `value` under `id`).
 *     Calling without an argument stores `"on"` — the presence of the key is enough to match;
 *     the value allows associating extra data when needed.
 *   - `leave()`: navigate AWAY FROM this state (removes `id` from document state,
 *     or goes back in history when `type` is "push").
 *     `leave({ event })` with the event that asked for it: asked by the press
 *     of a link that navigates, the key is left out of the entry the link
 *     leads to, and the entry it leaves keeps it. `leave({ discard })` makes
 *     writes that must not outlive the state (see the comment above leave()).
 */
export const useNavState = import.meta.dev
  ? useNavStateWithWarnings
  : useNavStateBasic;

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    idUsageMap.clear();
    orphanKeysReported.clear();
  });
}
