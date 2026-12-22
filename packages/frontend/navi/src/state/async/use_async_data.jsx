// https://github.com/preactjs/preact/issues/4756

import { createContext, h } from "preact";
import { Suspense } from "preact/compat";
import {
  useContext,
  useEffect,
  useErrorBoundary,
  useLayoutEffect,
  useRef,
  useState,
} from "preact/hooks";

import {
  markErrorAsDisplayedBy,
  markErrorAsStoppingRender,
  markErrorAsTakenByRender,
  takePrerunFailure,
} from "../../action/action_error_report.js";
import {
  addActionAsker,
  isCalledOffForWantOfAskers,
  removeActionAsker,
} from "../../action/action_askers.js";
import {
  ABORTED,
  COMPLETED,
  FAILED,
  IDLE,
  RUNNING,
} from "../../action/action_run_states.js";
import { isPollRun, startPolling } from "../../action/action_poll.js";
import { getActionPrivateProperties } from "../../action/action_private_properties.js";
import { createAction } from "../../action/actions.js";
import { prerunUnwatched, runUnwatched } from "../../action/run_unwatched.js";
import { warnWhenNobodyRunsIt } from "../../action/warn_reader_nobody_runs.js";
import { compareTwoJsValues } from "../../utils/compare_two_js_values.js";
import { documentUrlSignal } from "../../nav/browser_integration/document_url_signal.js";
import { suspendScrollRecording } from "../../nav/browser_integration/scroll_restoration.js";
import {
  observeRouteRender,
  publishRouteRender,
} from "../../nav/route_render.js";
import { RoutePageContext } from "../../nav/route_page_context.js";
import { createLoadingPark, LoadingParkContext } from "./loading_park.js";
import { usePromiseAsyncData } from "./use_promise_async_data.js";

/**
 * Reads the current state of an action and returns `[data, loading, error, dismissError]`.
 *
 * By default (`loading` and `error` not set) the component suspends on load
 * and throws on failure, delegating both states to the nearest `<Loading>` and
 * `<ErrorBoundary>` ancestors. Pass `loading: true` or `error: true` to handle
 * either state directly inside the component instead.
 *
 * Return value: `[data, loading, error, dismissError]`
 * - `data`    — the action's last successful data, or `undefined` if it has never completed
 * - `loading` — `true` while the action is running (only when `loading: true` is passed)
 * - `error`   — the Error thrown by the action (only when `error: true` is passed)
 * - `dismissError` — takes that error out of what this hook returns, nothing else (only when `error: true` is passed)
 *
 * Stale data is always returned: the previous `data` remains available while
 * the action re-runs and after a run has failed, so a screen that had something
 * to show never has it taken away. What is drawn over it — a loading indicator,
 * the error, nothing — is entirely up to the component. A binding moving to other
 * params is another question: what it holds until its answer lands is what
 * `inheritData` says (createAction, docs/actions.md).
 *
 * `loading` covers the delay of a debounced binding
 * (`bindParams(paramsSignal, { debounce })`, `actionRunEffect({ debounce })`)
 * as well as the run itself: from the moment the params move, what is on screen
 * is the previous answer, and a screen showing "searching…" while someone types
 * needs to know it. Suspending has nothing to wait on during that delay, so
 * only `loading: true` reads it — the default keeps showing the previous answer
 * until the run really starts.
 *
 * When `loading` is not set (default), the component suspends until data is
 * ready, so `data` is always defined when the component renders and `loading`
 * is always `false`. Ready means an answer of its own: a rerun of what the
 * action already answered for these params keeps drawing that answer, a first
 * load and new params suspend. With `loading: true` the component never
 * suspends: every state — running, settling, params nobody has started yet, a
 * failure whose message was dismissed — comes back as a value, so the subtree
 * it draws is never parked under the boundary above (see docs/data_states.md).
 *
 * When `error` is not set (default), any action failure causes the component
 * to throw, so `error` is always `undefined` when the component renders. With
 * `error: true` the failure arrives beside the data the action already had — a
 * message on the content, not one in place of it. `dismissError()` removes the
 * message and nothing else: nothing is asked again, and what comes back is the
 * same state minus the error — the same data, or none at all when nothing ever
 * came back.
 *
 * `data === undefined` says there is nothing to show and `loading` says whether
 * anything is on its way: a skeleton reads both, or it claims a load nobody
 * started (see docs/data_states.md).
 *
 * @param {object | (() => Promise<any>) | Promise<any>} promiseOrAction -
 *   an action, or the request this component owns written as a function:
 *   made into an action once, on the first render, and kept for the life of
 *   the instance — so it may be written inline — with what it resolves to as
 *   the data and `run` implied. Code loaded on demand reads this way
 *   (`() => import("./plan.jsx").then((m) => m.Plan)`, see
 *   docs/dynamic_import.md), as does anything else asked for once per mount.
 * @param {{ loading?: true, error?: true, run?: true, prerun?: true, onLoad?: (data: any, context: {params: any}) => void, poll?: { every: number, until?: (data: any) => boolean, for?: number } }} [options]
 * @param {true} [options.run] - The fallback for data nothing else can ask for:
 *   this component owns the request and starts it, from the render that reads
 *   it. `loading` and `error` keep their meaning — delegated by default,
 *   handled inline when asked for — so a run started here suspends into
 *   `<Loading>` like any other.
 *
 *   A failure is shown, not asked again: a render that retried it would retry
 *   it in a loop while the network is down — that is `rerun()`'s job. Except a
 *   failure a prerun left (a `prerun: true` head start, a press that preran
 *   it): nothing on screen asked for that run, so this asks again, once.
 *
 *   While mounted, it asks for that instance as a route action does: a route
 *   action reading the same thing with the same params does not call the run
 *   off under it when its route is left. A run called off that way before
 *   this component was there to ask is asked again.
 *
 *   Prefer a `routeAction` wherever the parameter is one the address holds (a
 *   path param, a search param bound to a `stateSignal`), popup included: it is
 *   asked for when the address changes, with everything else that address
 *   needs, whereas this one cannot start before the component that draws it
 *   exists — one render late, and behind whatever gesture mounted it. What is
 *   left for `run` is the parameter chosen inside the component and dying with
 *   it — and any run that WRITES, whatever its parameter: an address asks again
 *   on every arrival, which is right for a read and wrong for a write (see
 *   docs/actions.md and docs/popup_open.md).
 * @param {true} [options.prerun] - A head start: this component starts a
 *   read that another one, mounted later, owns with `run: true` — the read
 *   leaves as soon as its params are known instead of once the owner exists.
 *   Started from the render like `run`, as a prerun: it draws none of it, so
 *   nothing suspends (no `<Loading>` needed) and a failure is neither thrown
 *   nor reported — the owner asks again. A head start still running when the
 *   owner reads it is the owner's wait.
 * @param {(data: any, context: {params: any}) => void} [options.onLoad] - what
 *   this screen does with the data ONCE, when it becomes known: seed the fields
 *   someone is about to edit, remember where a list was, focus something.
 *
 *   Fired once per set of params — never again for a rerun that brings the same
 *   thing back. That is the whole point of it: a save, a refresh, a poll all
 *   hand the data over again, and copying it a second time would overwrite what
 *   the person is in the middle of writing. The action knows what it ran with,
 *   so nobody has to guess the dependency.
 *
 *   Called from a layout effect, so what it writes belongs to the same tick as
 *   the render that got the data — a `<Form pristineKey>` taking its reference
 *   then sees the filled fields rather than the empty ones.
 * @param {{ every: number, until?: (data: any) => boolean, for?: number }} [options.poll] -
 *   Asks the question again every `every` milliseconds once it has an answer,
 *   for a state the server moves on its own (an email that may bounce, an
 *   account being linked elsewhere, a job's log). Only while this component is
 *   mounted and the document visible — once at once when it shows again — and
 *   never while a network policy answers reads from the store. Each tick is a
 *   revalidation, not a load: the answer held stays drawn and `loading` stays
 *   false until the new one lands. It stops for good when `until(data)` says
 *   so, when `for` milliseconds have passed, or on a failure — shown like any
 *   failed refresh, and asked again by `rerun()`, not by a timer. Code that
 *   awaits the answer, with no component mounted, calls `action.poll()`.
 * @returns {[data: unknown, loading: boolean, error: Error | undefined, dismissError: (() => void) | undefined]}
 *
 * @example <caption>Default — delegate both states (least code)</caption>
 * const [user] = useAsyncData(userAction);
 * // user is always defined here — never loading, never error
 *
 * @example <caption>Handle loading inline while keeping stale data</caption>
 * const [user, loading] = useAsyncData(userAction, { loading: true });
 * // First load:   user === undefined, loading === true  → show skeleton
 * // While refreshing: user === <stale>, loading === true → show stale + spinner
 * // Done:         user === <fresh>,   loading === false
 *
 * @example <caption>Handle error inline</caption>
 * const [user, , error] = useAsyncData(userAction, { error: true });
 * // A failed refresh keeps `user`: only a first load has nothing else to show.
 * if (error && user === undefined) return <ErrorCard message={error.message} />;
 *
 * @example <caption>Say the failure over the rows already on screen</caption>
 * const [items, , error, dismissError] = useAsyncData(listAction, { error: true });
 * // First failure: items === undefined  → only the message
 * // Failed refresh: items === <stale>   → the message above the rows
 * return (
 *   <>
 *     {error && <ErrorStrip error={error} onClose={dismissError} />}
 *     {items && <List items={items} />}
 *   </>
 * );
 */
export const useAsyncData = (
  promiseOrAction,
  { loading = "delegate", error = "delegate", run, prerun, onLoad, poll } = {},
) => {
  // The request this component owns, as a function: one action per instance,
  // made on the first render and kept — the function's identity changes on
  // every render when it is written inline, the action's does not.
  const ownActionRef = useRef(null);
  if (typeof promiseOrAction === "function" && !promiseOrAction.isAction) {
    if (!ownActionRef.current) {
      ownActionRef.current = createAction(promiseOrAction);
    }
    promiseOrAction = ownActionRef.current;
    run = true;
  }
  const isAction = Boolean(promiseOrAction && promiseOrAction.isAction);
  if (loading === true) {
    loading = "use";
  }
  if (error === true) {
    error = "use";
  }
  if (isAction) {
    return useActionAsyncData(promiseOrAction, {
      loadingEffect: loading,
      errorEffect: error,
      run,
      prerun,
      onLoad,
      poll,
    });
  }
  return usePromiseAsyncData(promiseOrAction, {
    loadingEffect: loading,
    errorEffect: error,
  });
};

// ─── useAction ────────────────────────────────────────────────────────────────

// subscribe() calls back at once with the value the signal holds; what these
// subscriptions are for is what changes after.
const subscribeToChanges = (signal, onChange) => {
  let initial = true;
  return signal.subscribe((value) => {
    if (initial) {
      initial = false;
      return;
    }
    onChange(value);
  });
};

const LoadingContext = createContext(null);
const WAITING = Symbol("waiting");
const actionPendingPromiseWeakMap = new WeakMap();
const dismissedActionWeakSet = new WeakSet();
const dismissedActionPendingPromiseWeakMap = new WeakMap();

const useActionAsyncData = (
  action,
  { loadingEffect, errorEffect, run, prerun, onLoad, poll },
) => {
  if (prerun) {
    // A head start draws none of what it starts, so it has no wait to
    // delegate.
    loadingEffect = "use";
  }
  const loadingRef = useContext(LoadingContext);
  // The boundary is where a suspension lands, so only the delegating path needs
  // one: `loading: true` draws the wait itself and never suspends.
  if (!loadingRef && loadingEffect !== "use") {
    throw new Error(
      `Missing <Loading>: useAsyncData delegates the wait, so it needs a <Loading> boundary above it — or "loading: true" to draw that wait here.`,
    );
  }
  useOnLoad(action, onLoad);
  usePoll(action, poll);
  const routePage = useContext(RoutePageContext);

  // `run: true` asks for the instance as long as this reader is mounted: a
  // binding sharing it whose route is left does not call the run off under it
  // (see action_askers.js). Asked through the binding itself, whose target
  // moves before this renders again.
  const askedRef = useRef(null);
  askedRef.current = run ? action : null;
  useLayoutEffect(() => {
    const asker = addActionAsker(() => askedRef.current);
    return () => {
      removeActionAsker(asker);
    };
  }, []);

  // The instance the binding points at, remembered from one render to the
  // next: a binding that comes back to params whose instance failed — a search
  // typed again after a network blip — asks again, as typing them the first
  // time did. Staying on the instance that just failed asks nothing (see
  // runIsOwed), and neither does a mount, which never switched to anything.
  // Read as it stands: getCurrentAction() would flush a debounced binding,
  // publishing every keystroke the moment it renders.
  const instance = action.isProxy
    ? getActionPrivateProperties(action).currentAction
    : action;
  const instanceRef = useRef(instance);
  const backOnFailure =
    instanceRef.current !== instance &&
    action.runningStateSignal.peek() === FAILED;
  instanceRef.current = instance;
  // A run called off because nothing asked for it any more, before this reader
  // was there to ask (mounting after, or suspended before its first commit):
  // nobody else will run it again. Not from a page the address has left, whose
  // own route action is what called it off.
  const calledOffBeforeThisReader =
    isCalledOffForWantOfAskers(action) && !(routePage && !routePage.isShown());
  // `run: true` — this component owns the request, so it is what starts it, and
  // it starts it from the render rather than from an effect: a component that
  // suspends has no effects, so a run written in one would be waiting for
  // itself. Asking twice costs nothing — a running or completed action is a
  // no-op — which is what makes starting it while rendering sound. From there
  // the wait is the ordinary one: suspended into <Loading>, or drawn by the
  // component under `loading: true`, exactly as for data someone else ran.
  if (
    run &&
    action.paramsSignal.peek() !== undefined &&
    (runIsOwed(action, instance) || backOnFailure || calledOffBeforeThisReader)
  ) {
    // Nothing waits on this run: the failure is held by the action, and this
    // hook is what reads it back.
    runUnwatched(() => action.run({ reason: "useAsyncData({ run: true })" }));
  }
  if (
    prerun &&
    (action.runningStateSignal.peek() === IDLE ||
      getActionPrivateProperties(instance).answerExpired()) &&
    action.paramsSignal.peek() !== undefined
  ) {
    prerunUnwatched(() =>
      action.prerun({ reason: "useAsyncData({ prerun: true })" }),
    );
  }

  // Use peek() instead of .value to avoid subscribing this component to the signal.
  // Reading .value would make Preact re-render the component reactively when the state
  // changes. When the action fails while Suspense is still holding the detached stale
  // DOM, this reactive re-render causes Suspense to move that stale DOM permanently
  // back into the document — the stale content then coexists with the error fallback
  // and never goes away. Manual subscription via useEffect + useState ensures
  // re-renders only happen after the pending promise resolves, at which point Suspense
  // has already processed the settlement and the detached DOM is discarded.
  const runningState = action.runningStateSignal.peek();
  const [, setTick] = useState(0);
  // What this render read of the action, for the subscriptions below to tell
  // a change that came between the render and them from none at all.
  const readRef = useRef(null);
  // What the last render handed back, or WAITING when it suspended: what a
  // page off the screen draws (see below).
  const lastReadRef = useRef(null);
  useEffect(() => {
    let stopOwingRender = null;
    const rerender = () => {
      // Not for a page the address has left: it is about to be taken down,
      // or hidden until the route transition leaving it is over, and its
      // route's action moving as that route stops matching would re-render
      // the whole page — inside the transition's update callback, where
      // every render delays the movement (see route_page_context.js).
      if (routePage && !routePage.isShown()) {
        // Owed rather than dropped: the address can come back before the
        // container renders (a redirect straight back), and the page then
        // stays on screen with what it read last.
        if (!stopOwingRender) {
          stopOwingRender = observeRouteRender(() => {
            if (routePage.isShown()) {
              rerender();
            }
          });
        }
        return;
      }
      if (stopOwingRender) {
        stopOwingRender();
        stopOwingRender = null;
      }
      setTick((n) => n + 1);
    };
    // A run under way is a new try: an error dismissed before it is not the
    // one it may end on.
    if (action.runningStateSignal.peek() === RUNNING) {
      dismissedActionWeakSet.delete(action);
    }
    const unsubscribeFromRunningState = subscribeToChanges(
      action.runningStateSignal,
      (state) => {
        if (state === RUNNING) {
          dismissedActionWeakSet.delete(action);
        }
        rerender();
      },
    );
    // The data does not come from this action's runs alone: dataSignal is a
    // computed over the resource store, so an other action writing that store
    // (a PUT upserting an item that a GET_MANY list already holds) changes the
    // data while this action stays COMPLETED. Subscribing here re-renders
    // through the same controlled path as the run state, instead of `.value`.
    const unsubscribeFromData = subscribeToChanges(action.dataSignal, rerender);
    // The params say WHICH question this is, and this hook reads them: to know
    // there is nothing to ask for, and to start the run it owns. A binding
    // retargeting from no question to a question — a filter chosen, a first
    // character typed — is announced by nothing above: a fresh target is IDLE
    // holding no data, the very state the hook already sees.
    const unsubscribeFromParams = subscribeToChanges(
      action.paramsSignal,
      rerender,
    );
    // A debounced binding waits before it retargets, so nothing above changes
    // while the delay runs — but what is on screen is already out of date.
    const unsubscribeFromParamsSettling = subscribeToChanges(
      action.paramsSettlingSignal,
      rerender,
    );
    // Subscribed once the browser has painted, so the action may have moved
    // since the render: a run that very render started may be over already,
    // and nothing would say so again. What the render read, against what is
    // there now — and nothing moved, nothing to draw again.
    const read = readRef.current;
    if (
      action.runningStateSignal.peek() !== read.runningState ||
      action.dataSignal.peek() !== read.data ||
      action.paramsSignal.peek() !== read.params ||
      action.paramsSettlingSignal.peek() !== read.settling
    ) {
      rerender();
    }
    return () => {
      unsubscribeFromRunningState();
      unsubscribeFromData();
      unsubscribeFromParams();
      unsubscribeFromParamsSettling();
      if (stopOwingRender) {
        stopOwingRender();
      }
    };
    // Bound to the action, not to the mount: params given as a plain object
    // make another action instance, and the component would otherwise stay
    // subscribed to the state of the one it no longer reads.
  }, [action, routePage]);

  // A page off the screen — kept while leaving, or a pane of a row the hand
  // left — still renders when a signal it reads directly moves, and its route
  // actions, asking nothing once their route stops matching, hold nothing to
  // read. It draws what it read last, and a reader that was waiting goes on
  // waiting. Shown again, it reads anew: the subscriptions above owe it that
  // render, and readRef keeps what they compare against.
  const lastRead = lastReadRef.current;
  const pageHidden =
    lastRead !== null &&
    routePage !== null &&
    (routePage.hasLeft() || routePage.leavingSignal.peek());
  if (pageHidden && lastRead !== WAITING) {
    return lastRead;
  }
  readRef.current = {
    runningState,
    data: action.dataSignal.peek(),
    params: action.paramsSignal.peek(),
    settling: action.paramsSettlingSignal.peek(),
  };
  try {
    const read = readActionAsyncData(action, {
      instance,
      runningState,
      loadingEffect,
      errorEffect,
      prerun,
      loadingRef,
      setTick,
      goOnWaiting: pageHidden,
    });
    lastReadRef.current = read;
    return read;
  } catch (thrown) {
    if (thrown instanceof Promise) {
      lastReadRef.current = WAITING;
    }
    throw thrown;
  }
};

// The tuple for the action as it stands, or a throw: the promise a delegated
// wait suspends on, the failure a delegated error stops the render with.
const readActionAsyncData = (
  action,
  {
    instance,
    runningState,
    loadingEffect,
    errorEffect,
    prerun,
    loadingRef,
    setTick,
    goOnWaiting,
  },
) => {
  // The params moved and the run has not started: under a debounce the action
  // is still the previous one, COMPLETED with the previous answer. There is no
  // run to await yet, so nothing can be suspended on — but a component drawing
  // its own wait can say the answer on screen is on its way out, which is the
  // whole reason it asked for `loading`.
  if (
    loadingEffect === "use" &&
    runningState !== FAILED &&
    action.paramsSettlingSignal.peek()
  ) {
    return [action.dataSignal.peek(), true, undefined];
  }

  // A poll's own rerun revalidates what is on screen (see usePoll): the
  // answer held stays drawn, and nothing is loading for whoever reads it.
  if (runningState === RUNNING && isPollRun(action)) {
    const dataHeld = action.dataSignal.peek();
    if (dataHeld !== undefined) {
      return [dataHeld, false, undefined];
    }
  }
  if (runningState === COMPLETED) {
    return [action.dataSignal.peek(), false, undefined];
  }
  // Asked again for what the instance has already answered — a refresh, a
  // dependency asking again, `.rerun()`: a wait handed to <Loading> would take
  // the subtree out of the document (see loading_park.js) for an answer that
  // only replaces the one on screen. So the answer held stays drawn, as for a
  // poll. Not what stands in for an answer — inherited from other params,
  // provisional, kept from the previous document: a first load and new params
  // still wait (see answeredSignal). A component drawing its own wait still says
  // `loading`.
  if (
    loadingEffect !== "use" &&
    (runningState === RUNNING || runningState === IDLE) &&
    instance.answeredSignal.peek()
  ) {
    const dataHeld = action.dataSignal.peek();
    if (dataHeld !== undefined) {
      return [dataHeld, false, undefined];
    }
  }
  // Called off (abort(), a route left with nothing else asking for it): nothing
  // is on its way until something runs it again. What it held stays drawn and
  // no wait is claimed. A delegated wait holding nothing has nothing to draw,
  // and suspends below until the next run.
  if (runningState === ABORTED) {
    const dataHeld = action.dataSignal.peek();
    if (dataHeld !== undefined || loadingEffect === "use") {
      return [dataHeld, false, undefined];
    }
  }
  if (runningState === FAILED) {
    if (prerun) {
      // Neither shown nor reported from a head start: the failure is the
      // owner's to ask again (see runIsOwed).
      return [action.dataSignal.peek(), false, undefined];
    }
    if (dismissedActionWeakSet.has(action)) {
      // Dismissing removes the error and nothing else: what is handed back is
      // the action's state without it — the data it holds, and no run in
      // progress. Holding nothing is one of those states, not a wait, so a
      // component drawing its own states gets it rather than being suspended
      // away from the retry it is offering.
      const staleData = action.dataSignal.peek();
      if (staleData !== undefined || loadingEffect === "use") {
        return [staleData, false, undefined];
      }
      // Nothing to hand over and the waits are delegated: there is no state
      // this component can draw, so it waits. The promise resolves on RUNNING
      // rather than never, so a run started from anywhere brings it back
      // through the ordinary loading path instead of leaving it stuck.
      let dismissedPromise = dismissedActionPendingPromiseWeakMap.get(action);
      if (!dismissedPromise) {
        dismissedPromise = new Promise((resolve) => {
          const unsubscribe = action.runningStateSignal.subscribe((state) => {
            if (state === RUNNING) {
              dismissedActionPendingPromiseWeakMap.delete(action);
              unsubscribe();
              resolve();
            }
          });
        });
        dismissedActionPendingPromiseWeakMap.set(action, dismissedPromise);
      }
      throw dismissedPromise;
    }
    const actionError = action.errorSignal.peek();
    // A render has it now, whichever way it goes from here (see
    // action_error_report.js): displayed below, or thrown to a boundary that
    // displays it — and if none does, the throw reaches window on its own.
    markErrorAsTakenByRender(actionError);
    if (errorEffect === "use") {
      // Handed to the component, which is what displays it from here on
      // (see action_error_report.js)
      markErrorAsDisplayedBy(actionError, "useAsyncData({ error: true })");
      const dismissError = () => {
        dismissedActionWeakSet.add(action);
        setTick((n) => n + 1);
      };
      // The previous answer is still there and a failed refresh does not unmake
      // it, so both are handed over: the component can say the failure over the
      // content it already has instead of choosing between the two.
      return [action.dataSignal.peek(), false, actionError, dismissError];
    }
    // Not marked: nothing is displayed yet — the boundary that catches this is
    // what says so, and only if it has something to show.
    //
    // And this render ends here: an action read further down — the one that was
    // going to display its own error — is never reached. Said out loud, so the
    // report does not blame the app for a failure nothing could take (see
    // action_error_report.js).
    markErrorAsStoppingRender(actionError);
    throw actionError;
  }

  // An action without params has nothing to run and no one to start it: this is
  // where a route action lands when its params getter returns false. It is not a
  // load in progress, so there is nothing to wait for — suspending here would
  // throw a promise that never settles, and the whole <Loading> subtree would
  // stay hidden for good, silently. Except for a reader whose page left the
  // screen while it waited: its boundary is already waiting on it, and the
  // route action asking nothing is the page gone, not an answer to draw.
  if (
    runningState !== RUNNING &&
    action.paramsSignal.peek() === undefined &&
    !goOnWaiting
  ) {
    return [action.dataSignal.peek(), false, undefined];
  }

  if (import.meta.dev && runningState === IDLE && !goOnWaiting) {
    warnWhenNobodyRunsIt(action, instance);
  }

  // `loading: true` says the component draws its own wait, so this hook never
  // suspends: running, or holding params nobody has started yet — a debounced
  // binding that just retargeted, a run this very render is about to issue. Either way what is on screen is not the current answer,
  // which is what `loading` says. Suspending would not draw a spinner: it parks
  // the subtree — out of the document with its state, its effects run again
  // when it comes back, what lives in the layout lost (see loading_park.js) —
  // by a hook the caller told to stay out of it.
  if (loadingEffect === "use") {
    return [action.dataSignal.peek(), true, undefined];
  }

  // IDLE or RUNNING with no answer of its own to draw, or called off holding
  // nothing, with loadingEffect: "delegate" — suspend
  const reason = runningState === RUNNING ? "loading" : "idle";
  loadingRef.current = { reason, action };
  let pendingPromise = actionPendingPromiseWeakMap.get(action);
  if (!pendingPromise) {
    pendingPromise = new Promise((resolve) => {
      const unsubscribe = action.runningStateSignal.subscribe((state) => {
        if (state === COMPLETED || state === FAILED) {
          actionPendingPromiseWeakMap.delete(action);
          unsubscribe();
          resolve();
        } else if (reason === "idle" && state === RUNNING) {
          // idle→running: unblock so loadingRef reason updates to "loading"
          actionPendingPromiseWeakMap.delete(action);
          unsubscribe();
          resolve();
        } else if (reason === "loading" && state === ABORTED) {
          // The run waited on was called off: drawn again, this reader asks
          // for it again when nothing else will (calledOffBeforeThisReader),
          // draws what the instance held, or waits for the next run as idle.
          actionPendingPromiseWeakMap.delete(action);
          unsubscribe();
          resolve();
        }
      });
    });
    actionPendingPromiseWeakMap.set(action, pendingPromise);
  }
  throw pendingPromise;
};

// What `run: true` starts from: an action nobody ran, a kept answer past its
// `ms` (asked again while it stands in), or one a prerun failed. Any other
// failure stays — a render retrying it would loop while the network is down —
// but nothing on screen asked for a prerun, so its failure is asked again,
// once: the mark is taken here, and the run started fails as its own.
const runIsOwed = (action, instance) => {
  const runningState = action.runningStateSignal.peek();
  if (runningState === IDLE) {
    return true;
  }
  if (runningState === COMPLETED) {
    return getActionPrivateProperties(instance).answerExpired();
  }
  if (runningState === FAILED) {
    return takePrerunFailure(action.errorSignal.peek());
  }
  return false;
};

// What a screen does with the data once, when it becomes known (see onLoad in
// the JSDoc above). Kept apart because the two questions it answers are not the
// ones the hook around it answers: WHEN — a layout effect, so a form taking its
// reference in the same tick sees what was written; and HOW OFTEN — once per set
// of params, which is the action's own answer to "is this another thing or the
// same one again".
const NOTHING_SEEDED = Symbol("nothing_seeded");
const useOnLoad = (action, onLoad) => {
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;
  const paramsSeededRef = useRef(NOTHING_SEEDED);
  useLayoutEffect(() => {
    const callback = onLoadRef.current;
    if (!callback) {
      return;
    }
    if (action.runningStateSignal.peek() !== COMPLETED) {
      return;
    }
    const data = action.dataSignal.peek();
    if (data === undefined) {
      return;
    }
    const params = action.paramsSignal.peek();
    const paramsSeeded = paramsSeededRef.current;
    if (
      paramsSeeded !== NOTHING_SEEDED &&
      compareTwoJsValues(params, paramsSeeded)
    ) {
      return;
    }
    paramsSeededRef.current = params;
    callback(data, { params });
  });
};

// Asking again on a timer what the server moves on its own (see `poll` in the
// JSDoc above), for as long as this reader is mounted: the rules are
// action_poll.js's, shared with `action.poll()`. The latest options count at
// each tick.
const usePoll = (action, poll) => {
  const pollRef = useRef(poll);
  pollRef.current = poll;
  const polling = Boolean(poll);
  // A binding is one object across all its params, and its params moving is
  // another question: one `until` ended on does not end the next.
  const params = action.paramsSignal.value;
  useEffect(() => {
    if (!polling) {
      return undefined;
    }
    return startPolling(action, () => pollRef.current, {
      reason: "useAsyncData({ poll })",
    });
    // Another question is polled on its own `until` and `for`.
  }, [action, polling, params]);
};

// ─── Loading ──────────────────────────────────────────────────────────────────
// Wraps Suspense. Provides LoadingContext so useAction can write the suspension
// reason. LoadingFallback reads that reason and subscribes to the action so it
// draws the fallback only while that action runs (not in the initial idle state).
let loadingWithoutChildrenWarned = false;
/**
 * A boundary, not an indicator: it catches the wait a `useAsyncData` below it
 * delegates, and draws `fallback` in place of its children while the action
 * that wait is for runs. Nothing for an idle action, nothing without
 * `fallback`, nothing at all without children — put it where the fallback
 * should land. A spinner beside a value is `<LoadingIndicator>`; a first load
 * is a skeleton (`<Text skeleton loading>`, see docs/data_states.md).
 *
 * @param {object} props
 * @param {import("preact").ComponentChildren} props.children - What may wait.
 * @param {import("preact").ComponentChildren | import("preact").ComponentType} [props.fallback] -
 *   What stands in for the children while the action runs: an element, or a
 *   component.
 */
export const Loading = ({ children, fallback }) => {
  if (
    import.meta.dev &&
    (children === undefined || children === null) &&
    !loadingWithoutChildrenWarned
  ) {
    loadingWithoutChildrenWarned = true;
    console.warn(
      `<Loading> without children draws nothing: it is the boundary a useAsyncData below it suspends into, not a spinner. A spinner is <LoadingIndicator>, a first load a skeleton (docs/data_states.md).`,
    );
  }
  const loadingRef = useRef({ reason: "idle", action: null });
  const parentPark = useContext(LoadingParkContext);
  const [park] = useState(() => createLoadingPark(parentPark));
  return (
    <LoadingContext.Provider value={loadingRef}>
      <LoadingParkContext.Provider value={park}>
        <Suspense
          fallback={
            <LoadingFallback
              loadingRef={loadingRef}
              park={park}
              fallback={fallback}
            />
          }
        >
          {children}
        </Suspense>
      </LoadingParkContext.Provider>
    </LoadingContext.Provider>
  );
};
const LoadingFallback = ({ loadingRef, park, fallback }) => {
  const [, setTick] = useState(0);
  const { action } = loadingRef.current;
  // Standing in for the subtree is the park (see loading_park.js). The
  // document scrolls over this instead of the page: a page taller than the
  // fallback clamps it, and that clamp is not the reader moving — written down,
  // the address would come back to it (see suspendScrollRecording). Only the
  // clamp: laid out by the next frame, said by a scroll event in the one after.
  useLayoutEffect(() => {
    park.park();
    const resumeScrollRecording = suspendScrollRecording();
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(resumeScrollRecording);
    });
    return () => {
      cancelAnimationFrame(frame);
      park.reveal();
      resumeScrollRecording();
    };
  }, []);
  useEffect(() => {
    if (!action) {
      return undefined;
    }
    return action.runningStateSignal.subscribe(() => {
      setTick((n) => n + 1);
    });
  }, [action]);
  // A page that suspends never gets to say it is on screen — its own effects
  // are held with it — so this says it for it: what the document shows of the
  // page arriving is this. Anyone waiting for the page to be there before
  // moving (a route transition about to have its picture taken) would otherwise wait for a render that cannot happen until the data does.
  useLayoutEffect(() => {
    publishRouteRender();
  });
  // A suspension nobody here wrote — preact/compat's lazy(), a promise thrown
  // by hand: the boundary holds the subtree and has nothing to say about it,
  // so the fallback is not drawn. Said out loud in dev rather than found by
  // reading this file; an import read through an action never lands here.
  if (import.meta.dev && !action) {
    console.warn(
      `<Loading> caught a suspension it cannot attribute to an action, so its fallback is not drawn. Read code loaded on demand through an action — a routeAction or useAsyncData(() => import(...)) — see docs/dynamic_import.md.`,
    );
  }
  if (loadingRef.current.reason !== "loading") {
    return null;
  }
  if (typeof fallback === "function") {
    return h(fallback);
  }
  return fallback;
};

// ─── ErrorBoundary ────────────────────────────────────────────────────────────
/**
 * Displays what its subtree throws — an action failure delegated by
 * `useAsyncData`, or any render error under it.
 *
 * Two things it gets right that a hand-written boundary rarely does, both
 * explained in docs/error_handling.md:
 *
 * - It marks the error as displayed ONLY when it actually displays it. The
 *   jsenv overlay skips an error carrying `__handled_by__`, so a mark set before
 *   knowing whether anything is rendered mutes an error that then continues up:
 *   a TypeError in a component becomes a blank page AND a silent one. Without a
 *   `fallback` there is nothing to display, so the error is left alone and
 *   continues up.
 *
 * - It resets on navigation, not only on rerun. Rerunning the failed action is
 *   one way out; going somewhere else is the common one. Without a reset on the
 *   document URL, the error stays in place of every page after it, including the
 *   ones that would render fine.
 *
 * @param {object} props
 * @param {Function|import("preact").VNode} [props.fallback] - what is displayed
 *   instead of the children: an element, or a component receiving
 *   `{ error, resetError }`. Without it the boundary is transparent.
 * @param {() => void} [props.onReset] - called when the fallback dismisses the
 *   error via its `resetError`.
 */
export const ErrorBoundary = ({ children, fallback, onReset }) => {
  const [error, resetError] = useErrorBoundary();
  const [dismissed, setDismissed] = useState(false);
  const cleanupRef = useRef();

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
    };
  }, []);

  // The error belongs to the page that failed: leaving it means leaving it
  // behind.
  useEffect(() => {
    if (!error) {
      return undefined;
    }
    const documentUrlWhenCaught = documentUrlSignal.peek();
    return documentUrlSignal.subscribe((documentUrl) => {
      // subscribe() calls back synchronously with the current value
      if (documentUrl === documentUrlWhenCaught) {
        return;
      }
      setDismissed(false);
      resetError();
    });
  }, [error]);

  if (error) {
    if (!fallback) {
      // Nothing to display means nothing handled: rethrow untouched so the
      // error reaches whoever can do something with it (an outer boundary, or
      // the dev overlay).
      throw error;
    }

    const action = error.action;
    if (action) {
      cleanupRef.current?.();
      cleanupRef.current = action.runningStateSignal.subscribe((state) => {
        if (state === RUNNING) {
          dismissedActionWeakSet.delete(action);
          setDismissed(false);
          resetError();
        }
      });

      const hasStaleData = action && action.dataSignal.peek() !== undefined;
      if (dismissed) {
        if (hasStaleData) {
          // Has stale data — children will render (useAction returns stale value)
          return children;
        }
      }
    } else if (dismissed) {
      // stop rendering the error
      return null;
    }
    const dismiss = () => {
      if (action) {
        dismissedActionWeakSet.add(action);
      }
      onReset?.();
      setDismissed(true);
      resetError();
    };
    markErrorAsDisplayedBy(error, "<ErrorBoundary>"); // displayed here, so nothing else has to
    if (typeof fallback === "function") {
      return h(fallback, { error, resetError: dismiss });
    }
    return fallback;
  }
  return children;
};
