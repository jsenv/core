import { computed, effect, signal, untracked } from "@preact/signals";

import { getActionPrivateProperties } from "../action/action_private_properties.js";
import { actionRunEffect } from "../action/action_run_effect.js";
import { IDLE, RUNNING } from "../action/action_run_states.js";
import { createAction } from "../action/actions.js";
import { isCode } from "../action/is_code.js";
import { addKeptValueSource } from "../action/kept_values.js";
import { prerunUnwatched } from "../action/run_unwatched.js";
import {
  getKeptReadKey,
  isKeepableRead,
  isRelationshipRead,
  shownRangeReadersSignal,
  takeKeptRead,
} from "../state/rest/kept_reads.js";
import { readStateAsIf } from "../state/state_signal.js";
import { afterPaint } from "../utils/after_paint.js";
import { compareTwoJsValues } from "../utils/compare_two_js_values.js";
import { warnUnknownOptions } from "../utils/warn_unknown_options.js";
import {
  registerRoutePreload,
  registerRouteReload,
  registerRouteStatePreload,
} from "./route.js";
import { afterPaintBoxesWaitingSignal } from "./after_paint_boxes.js";
import { listReadsSignal } from "./list_reads.js";
import { routeTransitionPlayingSignal } from "./route_transition_playing.js";
import { rowTravelsPlayingSignal } from "./row_travel_playing.js";

// Every route action, with whether it asks something of the address at the
// moment: its route matches and its params getter returns something.
const routeActionEntriesSignal = signal([]);
// What a route action is called in the page kept for the next document (see
// keepPageOnScreen): its place among the route actions declared, which the
// next document of the same build declares in the same order. A resource read
// has a name of its own and is kept by it; an action made from a callback is
// most often "anonymous", and several of them read the same page.
const keptNameWeakMap = new WeakMap();
export const getRouteActionKeptName = (routeAction) => {
  return keptNameWeakMap.get(routeAction);
};
// Shared by every route action without a `when`.
const NOT_GATED_SIGNAL = signal(false);
let activeRouteActionsPrevious = new Set();
/**
 * The route actions asking something for the page on screen: their route
 * matches and their params getter returns something — the running ones, not
 * every matching one, so an action bound to every page that asks only when a
 * popup is open over it counts while it is open. The page's code included (see
 * `activeRouteReadsSignal` for the set to rerun). Read by `keepPageOnScreen`.
 * The set is handed out again only when its members change.
 *
 * @type {import("@preact/signals").ReadonlySignal<Set<object>>}
 */
export const activeRouteActionsSignal = computed(() => {
  const active = new Set();
  for (const { routeAction, askingSignal } of routeActionEntriesSignal.value) {
    if (askingSignal.value) {
      active.add(routeAction);
    }
  }
  if (haveSameMembers(active, activeRouteActionsPrevious)) {
    return activeRouteActionsPrevious;
  }
  activeRouteActionsPrevious = active;
  return active;
});

/**
 * Calls back once the page on screen is at rest: every route action asking
 * something for it has answered, none running and none about to, every list on
 * screen reading its items has decided what to ask for and been answered (see
 * list_reads.js), every `<Box mount="after-paint">` has built what it holds,
 * no route transition is playing, no travel asked of a row either (a tab
 * pressed under a SlideContainer or a RouteTravel, see
 * row_travel_playing.js), and the browser has painted it. What is asked on
 * behalf of another page waits for that moment, and never competes with the
 * page's own reads or movement — `<RouteTravel prefetch>` asks its neighbours
 * then, and an app asks its other destinations the same way:
 *
 *   whenPageAtRest(() => TOURNAMENTS_PAGE.preload({}));
 *
 * Called back once; a read, a transition or a travel starting before the paint
 * makes it wait again. A read reset under the page — a DELETE of what it reads —
 * is not waited for: nothing asks it again while the page stays. A list
 * scrolled is waited for as long as the scroll makes it ask, and a read that
 * failed is over. What a `<Box mount="near">` builds after the paint, within
 * reach of what its scroller shows, is not waited for: one never brought within
 * reach is never built. A row moving under a hand is not watched: it can pause
 * between two screens for as long as it likes, and `<RouteTravel>` checks its
 * own. Neither is the connection: whether it is worth spending is the caller's
 * decision.
 *
 * @param {() => void} callback
 * @returns {() => void} cancel
 */
export const whenPageAtRest = (callback) => {
  let cancelWait;
  const wait = () => {
    let cancelPaint = null;
    const stop = effect(function () {
      if (pageIsArriving()) {
        return;
      }
      this.dispose();
      cancelPaint = afterPaint(() => {
        if (pageIsArriving()) {
          cancelWait = wait();
          return;
        }
        callback();
      });
    });
    return () => {
      stop();
      if (cancelPaint) {
        cancelPaint();
      }
    };
  };
  cancelWait = wait();
  return () => {
    cancelWait();
  };
};

const pageIsArriving = () => {
  if (routeTransitionPlayingSignal.value) {
    return true;
  }
  if (rowTravelsPlayingSignal.value) {
    return true;
  }
  for (const routeAction of activeRouteActionsSignal.value) {
    const runningState = routeAction.runningStateSignal.value;
    if (runningState === RUNNING) {
      return true;
    }
    // IDLE: asking, and run by an effect of the same batch that has not run
    // yet — unless the instance was reset (a DELETE of what the page reads,
    // isPrerun then saying "nobody holds this answer"): nothing runs it again,
    // and counting it would hold every wait for the page at rest until the
    // page leaves. A run starting right after a reset (a kept answer expired)
    // is still seen: the paint below asks again.
    if (runningState === IDLE && !routeAction.isPrerunSignal.value) {
      return true;
    }
  }
  // What the boxes build after the paint may read in turn: a list.
  if (afterPaintBoxesWaitingSignal.value > 0) {
    return true;
  }
  for (const listRead of listReadsSignal.value) {
    if (listRead.readingSignal.value && listRead.isOnScreen()) {
      return true;
    }
  }
  return false;
};

/**
 * Whether a route action of the page on screen waits for app state to ask: its
 * route matches and its `when` says no. Params that say no are not waiting:
 * they read the address, and this one asks nothing of the action — a later ask
 * is the page changing under the reader (a search typed), not arriving. Read
 * by the scroll restoration, which stays ready for it.
 *
 * @type {import("@preact/signals").ReadonlySignal<boolean>}
 */
export const routeActionYetToAskSignal = computed(() => {
  for (const { gatedSignal } of routeActionEntriesSignal.value) {
    if (gatedSignal.value) {
      return true;
    }
  }
  return false;
});

let activeRouteReadsPrevious = new Set();
/**
 * What to hand `rerunActions` to read the page on screen again, the app back
 * from the background: `activeRouteActionsSignal` without the page's code, and
 * the `GET_RANGE` readers the `<List.Items>` on screen read through — rerun, a
 * reader revalidates (its lists ask again for the window they draw, their rows
 * kept).
 *
 * A page's code has nothing to read again — a module does not change until a
 * deploy — and rerunning it is not free: a page reading its code the delegated
 * way (`useAsyncData(CODE)` under a `<Loading>`) leaves the document for the
 * frame the import takes, and its lists lose their scroll position. Code is
 * told by its answer: a function (the page component), a module namespace, or
 * a plain object or array holding one (`{ Page, maplibre }`). An import that
 * failed has none and stays in the set; rerun, it fails again at once, since
 * the document refuses a module it failed to fetch.
 *
 * @type {import("@preact/signals").ReadonlySignal<Set<object>>}
 */
export const activeRouteReadsSignal = computed(() => {
  const reads = new Set();
  for (const routeAction of activeRouteActionsSignal.value) {
    if (isCode(routeAction.valueSignal.value)) {
      continue;
    }
    reads.add(routeAction);
  }
  for (const rangeReader of shownRangeReadersSignal.value.keys()) {
    reads.add(rangeReader);
  }
  if (haveSameMembers(reads, activeRouteReadsPrevious)) {
    return activeRouteReadsPrevious;
  }
  activeRouteReadsPrevious = reads;
  return reads;
});

// Besides `when` and `prefetch`, what the binding reads (actionRunEffect,
// then bindParams).
const ROUTE_ACTION_BINDING_OPTIONS = new Set(["debounce", "inheritData"]);
/**
 * Binds an action to a route: it runs when the route matches, with the params
 * the effect reads off the address, runs again on a `reload()`, and is aborted
 * when the route is left, unless something else still asks for the same read
 * with the same params: another route action, a mounted `useAsyncData` with
 * `run: true`. Its data, its wait and its failure are read by the page through
 * `useAsyncData`.
 *
 * A page's CODE is declared the same way — the import is one more thing the
 * address asks for, started with the data rather than after it:
 *
 * ```js
 * const GAME_PAGE_CODE = routeAction(GAME_ROUTE, () =>
 *   import("./game_page.jsx").then((m) => m.GamePage),
 * );
 * ```
 *
 * An answer that is code is held for the life of the document, and neither a
 * `reload()` nor `activeRouteReadsSignal` asks it again: the callback runs
 * once per document, unless the import fails (see docs/dynamic_import.md).
 *
 * @param {object | object[]} routeOrRoutes - the route, or the routes, this
 *   action belongs to.
 * @param {object | Function} action - an action, or a function made into one.
 * @param {() => any} [paramsEffect] - what the action runs with, read off
 *   signals (the route's params, a search param): re-read when they change.
 *   Return a falsy value to run nothing. Without it the action asks nothing of
 *   the address, which is also what makes it worth fetching AHEAD of the
 *   arrival: a link to the route preruns it when the pointer or the focus
 *   reaches the link (see docs/dynamic_import.md). An action whose params
 *   come from the address is not prefetched by a link — a link's prefetch has
 *   no address. It is by the press that opens a popup bound to a state these
 *   params read: that address is the current one with the state set to the
 *   popup's value (see `prefetch` on Button). And by `route.preload(params)`,
 *   which names the address: what a `<RouteTravel prefetch>` asks of the pages
 *   on each side of the one on screen.
 * @param {object} [options]
 * @param {() => any} [options.when] - a condition on app state the action
 *   asks under, read off signals like the params: falsy, it runs nothing.
 *   Unlike a params function it leaves the action asking nothing of the
 *   address, so a link to the route still prefetches an action without
 *   params when the condition holds at that moment — a page's code only some
 *   readers may download (`() => meIsAdminSignal.value`). A condition reading
 *   the address belongs in the params: a link reads `when` as it is, not as
 *   the address it leads to will make it. It is also what a reload's scroll
 *   position waits for: the page is not whole while a `when` says no, whereas
 *   params that say no ask nothing on this page (see scroll_restoration.js).
 * @param {boolean} [options.prefetch=true] - `false` keeps the action from
 *   being prerun ahead of what asks for it, when the read is not worth a
 *   hover or a press that may not end in an opening.
 * @param {number} [options.debounce] - milliseconds the params must hold
 *   still before the action runs on them: a search param a field writes as
 *   the person types asks once typing stops (see `bindParams` in
 *   docs/actions.md).
 * @param {boolean} [options.inheritData] - whether the previous params' answer
 *   stands in until the next one lands, for this route action. By default what
 *   the action declares (see docs/actions.md, "While the next answer comes").
 */
export const routeAction = (
  routeOrRoutes,
  action,
  paramsEffect,
  { when, prefetch = true, ...options } = {},
) => {
  if (import.meta.dev) {
    warnUnknownOptions("routeAction", options, ROUTE_ACTION_BINDING_OPTIONS);
  }
  if (typeof action === "function") {
    action = createAction(action);
  }
  const routes = Array.isArray(routeOrRoutes) ? routeOrRoutes : [routeOrRoutes];
  const routeMatchingSignal =
    routes.length === 1
      ? routes[0].matchingSignal
      : anyMatchingRouteSignal(routes);
  const readParams = () => {
    if (when && !when()) {
      return null;
    }
    return paramsEffect ? paramsEffect() : true;
  };
  // The params getter is not read off its route: the signals it reads are
  // then nothing this action follows.
  const readParamsAsked = () => {
    if (!routeMatchingSignal.value) {
      return null;
    }
    return readParams();
  };
  const rootAction = rootActionOf(action);
  const keptName = `route_action#${routeActionEntriesSignal.peek().length} ${rootAction.name}`;
  // A relationship read keeps nothing (see isRelationshipRead).
  if (!isKeepableRead(rootAction) && !isRelationshipRead(rootAction)) {
    // Before the effect below: it may run the action at once.
    addKeptValueSource(rootAction, (params) =>
      takeKeptRead(getKeptReadKey(keptName, params)),
    );
  }
  const actionBoundToRoute = actionRunEffect(action, readParamsAsked, options);
  keptNameWeakMap.set(actionBoundToRoute, keptName);
  routeActionEntriesSignal.value = [
    ...routeActionEntriesSignal.peek(),
    {
      routeAction: actionBoundToRoute,
      askingSignal: computed(() => Boolean(readParamsAsked())),
      gatedSignal: when
        ? computed(() => Boolean(routeMatchingSignal.value) && !when())
        : NOT_GATED_SIGNAL,
    },
  ];
  for (const route of routes) {
    // Asked of the route's params as they are, like the effect asks them. A
    // page's code is not asked again (see activeRouteReadsSignal).
    registerRouteReload(route, () => {
      if (!untracked(readParamsAsked)) {
        return null;
      }
      if (isCode(actionBoundToRoute.valueSignal.peek())) {
        return null;
      }
      return actionBoundToRoute;
    });
  }
  if (prefetch) {
    for (const route of routes) {
      if (paramsEffect) {
        registerRouteStatePreload(route, (values) => {
          prefetchAsIf(action, readParams, readParamsAsked, values);
        });
      } else {
        registerRoutePreload(route, () => {
          if (!untracked(readParams)) {
            return;
          }
          prerunAhead(action.bindParams(true));
        });
      }
    }
  }
  return actionBoundToRoute;
};

// The params as they will read once the states hold what they are about to
// (see readStateAsIf), prerun only when they differ from what the action asks
// now: params the states leave alone are the ones it already runs on — or is
// meant not to, and a prerun would retry a FAILED one behind the screen's back.
// An action whose route does not match asks nothing: whatever its params read,
// the arrival runs it on them.
const prefetchAsIf = (action, readParams, readParamsAsked, values) => {
  const params = readStateAsIf(values, readParams);
  if (!params) {
    return;
  }
  if (compareTwoJsValues(params, untracked(readParamsAsked))) {
    return;
  }
  prerunAhead(action.bindParams(params));
};

// The instance prerun is the one the arrival runs on — the one bound to the
// params it reads (`true` for a param-less action) — so the arrival promotes
// it to a run. A prefetch that fails is not reported: nothing on screen asked
// for it, and the failure stays on the instance, where a run asks again — a
// FAILED action is run, only RUNNING and COMPLETED are left alone — and the
// arrival shows its own. It is left FAILED on purpose, not reset: a prerun is
// often still in flight when the arrival promotes it (the press that brings
// the arrival focuses the link, or is the one that asked), and a reset
// landing after that would pull the answer from under the page reading it.
const prerunAhead = (instance) => {
  prerunUnwatched(() => instance.prerun({ reason: "intent" }));
};

// I delibrately prefer the term "any" and avoid "some" so dev are not tempted to think
// "well I could just use array.some" and bypass this helper entirely, which would be incorrect:
// This helper does return if some/any route is matching but ensure all route matching signals are read (subscribed to)
// array.some would return as soon as it finds a match and would not subscribe to the rest of the signals.
export const anyMatchingRouteSignal = (routes) => {
  if (routes.length === 0) {
    return signal(false);
  }
  if (routes.length === 1) {
    const [route] = routes;
    return route.matchingSignal;
  }
  const anyMatchingSignal = computed(() => {
    let someMatching;
    for (const route of routes) {
      const matching = route.matchingSignal.value;
      if (matching) {
        someMatching = true;
      }
    }
    return someMatching;
  });
  return anyMatchingSignal;
};

const rootActionOf = (action) => {
  if (action.isProxy) {
    return rootActionOf(getActionPrivateProperties(action).currentAction);
  }
  return action.rootAction || action;
};

const haveSameMembers = (setA, setB) => {
  if (setA.size !== setB.size) {
    return false;
  }
  for (const value of setA) {
    if (!setB.has(value)) {
      return false;
    }
  }
  return true;
};
