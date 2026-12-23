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
 * Calls back once, when the page on screen is at rest: its route actions and the
 * lists on screen have been answered, every `<Box mount="after-paint">` is built,
 * no route transition nor row travel is playing, and the browser has painted.
 * For what is asked on behalf of another page, which must not compete with this
 * one's own reads:
 *
 *   whenPageAtRest(() => TOURNAMENTS_PAGE.preload({}));
 *
 * Not waited for: a `<Box mount="near">`, which may never be built, and a row
 * moving under a hand. Whether the connection is worth spending is the caller's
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
 * Binds an action to a route: it runs when the route matches, runs again when
 * its params change or on a `reload()`, and is aborted when the route is left,
 * unless something else asks for the same read. The page reads its data, its wait
 * and its failure through `useAsyncData`.
 *
 * A page's CODE is declared the same way, and its callback runs once per
 * document (docs/dynamic_import.md):
 *
 * ```js
 * const GAME_PAGE_CODE = routeAction(GAME_ROUTE, () =>
 *   import("./game_page.jsx").then((m) => m.GamePage),
 * );
 * ```
 *
 * @param {object | object[]} routeOrRoutes - the route, or the routes, this
 *   action belongs to.
 * @param {object | Function} action - an action, or a function made into one.
 * @param {() => any} [paramsEffect] - what the action runs with, read off
 *   signals: re-read when they change, a falsy value runs nothing. Without it the
 *   action asks nothing of the address, so it is prerun when the pointer or the
 *   focus reaches a link to the route: give it one, even constant, when running
 *   ahead has an effect (a redirection).
 * @param {object} [options]
 * @param {() => any} [options.when] - a condition on app state (`() =>
 *   meIsAdminSignal.value`), read off signals: falsy, the action runs nothing.
 *   Unlike a params function it keeps the prefetch, and holds a reload's scroll
 *   position until it is true. A condition reading the address belongs in the
 *   params.
 * @param {boolean} [options.prefetch=true] - `false` keeps the action from being
 *   prerun ahead: by a link, by the press opening a popup bound to a state its
 *   params read, by `route.preload(params)`.
 * @param {number} [options.debounce] - milliseconds the params must hold still
 *   before the action runs on them: a search param a field writes.
 * @param {boolean} [options.inheritData] - whether the previous params' answer
 *   stands in until the next one lands. By default what the action declares (see
 *   docs/actions.md, "While the next answer comes").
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
