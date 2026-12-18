import { createIterableWeakSet } from "@jsenv/dom";
import { prefixFirstAndIndentRemainingLines } from "@jsenv/humanize";
import { computed, effect, signal, untracked } from "@preact/signals";

import { getDebouncedSignal } from "../state/debounce_signal.js";
import { parseCarries, writeCarriedRows } from "../state/rest/carried_rows.js";
import { batchWithEffectErrorsApart } from "../utils/batch_with_effect_errors_apart.js";
import { compareTwoJsValues } from "../utils/compare_two_js_values.js";
import { isSignal } from "../utils/is_signal.js";
import { createJsValueWeakMap } from "../utils/js_value_weak_map.js";
import { mergeTwoJsValues } from "../utils/merge_two_js_values.js";
import { stringifyForDisplay } from "../utils/stringify_for_display.js";
import { warnUnknownOptions } from "../utils/warn_unknown_options.js";
import { weakEffect } from "../utils/weak_effect.js";
import {
  getActionPrivateProperties,
  setActionPrivateProperties,
} from "./action_private_properties.js";
import {
  ABORTED,
  COMPLETED,
  FAILED,
  IDLE,
  RUNNING,
} from "./action_run_states.js";
import { markErrorAsPrerunFailure } from "./action_error_report.js";
import { pollAction } from "./action_poll.js";
import { takeKeptValue } from "./kept_values.js";
import { isRerunHeldByNetworkPolicy } from "./network_policy.js";
import { SYMBOL_OBJECT_SIGNAL } from "./symbol_object_signal.js";

/*
 * Actions: async callbacks wrapped in reactive state.
 *
 * An action owns a set of signals (params, runningState, error, value, data)
 * and moves through IDLE → RUNNING → COMPLETED / FAILED / ABORTED (see
 * action_run_states.js). `createAction(callback)` returns the root action;
 * `.bindParams(params)` derives child actions (one per params value, cached),
 * and binding a signal (or an object containing signals) returns an action
 * *proxy* that retargets itself to the right child action as the signal
 * changes (see createActionProxyFromSignal).
 *
 * How things run: prerun/run/rerun/reset never execute the action directly —
 * they go through `dispatchActions`, which the navigation integration can
 * replace via `setActionDispatcher` so that every action update participates
 * in the browser navigation lifecycle (abort signals, navigation events).
 * The default dispatcher calls `updateActions`, the single entry point that
 * resolves priorities between the four operation sets (reset > rerun > run >
 * prerun) and performs them.
 *
 * Memory design (the surprising part): by default nothing here keeps actions
 * alive. Child actions are held through ephemerons (createJsValueWeakMap) so a
 * child and its params are garbage-collected together, running actions live in
 * iterable *weak* sets, and a proxy follows its target through weakEffect.
 * Three consequences to be aware of:
 * - an action can exist in several places only if everyone shares the same
 *   instance (the caches above are what makes lookups return it);
 * - prerun actions may have no other reference yet, so
 *   prerunProtectionRegistry pins them until they answer;
 * - an answer is sure to outlive the screen that asked for it only where the
 *   question declared `keep` (createKeptAnswerRegistry); anything else is kept
 *   warm until the garbage collector takes its instance — the rule, not an
 *   accident: coming back finds it and asks nothing until then.
 *
 * What makes that design fragile: reading an action's signals from inside an
 * effect subscribes that effect to them, and the root action never dies — so
 * the effect, and everything its closure holds, never dies either. Stringifying
 * an action for a debug message is the easy way to do it by accident, which is
 * why toString peeks. The other way round holds too: an effect of the instance
 * reading its computed `dataSignal` keeps that computed subscribed to the store
 * rows it selects, and the store then holds the instance — which is why
 * action.data and its siblings are getters peeking at the signals.
 *
 * A failing run rejects, and writes its error into errorSignal as well. The
 * callers that cannot take a rejection — a run started from a signal effect, a
 * control that already draws the failure — swallow it where they start it, and
 * that is where an error nobody displayed is reported once, by one rule (see
 * run_unwatched.js and action_error_report.js).
 *
 * Blast radius: this file is the substrate of routing (route_action.js,
 * action_run_effect.js), resources (state/rest) and every control's `action`
 * prop. Its own unit tests cover almost none of that, so a change here is
 * verified against the consumers' nets: tests/route_tabs and
 * tests/route_transition_list_revisit (route actions), tests/deferred_command_target
 * (a control's `action`, a command deferred behind it) — browser — and
 * src/state/rest/tests (resources, node). src/action/*.test.js alone proves
 * nothing about routing or lists, and src/nav/tests never loads this file.
 */

// Params waiting to settle exist only under a debounced binding; every other
// action answers "no" so nobody has to check whether it can be asked.
const NOT_SETTLING_SIGNAL = signal(false);
// What a signal binding's params computed holds before its first evaluation.
const NO_COMBINED_PARAMS_YET = {};

let DEBUG = false;
export const enableDebugActions = () => {
  DEBUG = true;
};

let dispatchActions = (params) => {
  const { requestedResult } = updateActions({
    globalAbortSignal: new AbortController().signal,
    abortSignal: new AbortController().signal,
    ...params,
  });
  return requestedResult;
};

// What the four methods read off their argument (see updateActions); the sets
// are dispatchSingleAction's own.
const OPTIONS_RUN_READS = new Set([
  "reason",
  "event",
  "isReplace",
  "globalAbortSignal",
  "abortSignal",
  "abortSignalMap",
  "onComplete",
  "onAbort",
  "onError",
]);
const dispatchSingleAction = (action, method, options) => {
  if (import.meta.dev && options !== undefined) {
    warnParamsGivenToRun(action, method, options);
  }
  const requestedResult = dispatchActions({
    prerunSet: method === "prerun" ? new Set([action]) : undefined,
    runSet: method === "run" ? new Set([action]) : undefined,
    rerunSet: method === "rerun" ? new Set([action]) : undefined,
    resetSet: method === "reset" ? new Set([action]) : undefined,
    ...options,
  });
  if (requestedResult && typeof requestedResult.then === "function") {
    return requestedResult.then((resolvedResult) =>
      resolvedResult ? resolvedResult[0] : undefined,
    );
  }
  return requestedResult ? requestedResult[0] : undefined;
};
export const setActionDispatcher = (value) => {
  dispatchActions = value;
};

export const getActionDispatcher = () => dispatchActions;

// Where createAction's `dependencies` go: the resources know what a write is
// and when one lands (see item_lifecycle_manager.js), so they install this when
// they load — a dependency names a resource, which has always loaded first.
let registerActionDependencies = null;
export const setActionDependenciesRegistrar = (registrar) => {
  registerActionDependencies = registrar;
};

/**
 * Asks several actions again as one update — a "refresh everything", the app
 * back from the background. A `GET_RANGE` reader in the set holds no answer to
 * run again: the lists reading it ask again for the window they draw.
 *
 * @param {Iterable<object>} actionSet - actions, bindings or range readers
 * @param {object} [options] - handed to the dispatch (`reason`…)
 */
export const rerunActions = async (actionSet, options) => {
  const rerunSet = new Set();
  for (const actionOrReader of actionSet) {
    // A range reader keeps no answer to run again: the lists reading it ask
    // again for the window they draw (see resource_range_reader.js).
    if (actionOrReader.isRangeReader) {
      actionOrReader.revalidate();
      continue;
    }
    rerunSet.add(actionOrReader);
  }
  return dispatchActions({
    rerunSet,
    reason: "rerunActions was called",
    ...options,
  });
};

export const resetActions = async (actionSet, options) => {
  return dispatchActions({
    resetSet: actionSet,
    reason: "resetActions was called",
    ...options,
  });
};
export const abortRunningActions = (
  reason = "abortRunningActions was called",
) => {
  for (const runningAction of readRunningActionSet()) {
    runningAction.abort(reason);
  }
};

/**
 * Registry that keeps a prerun action from being garbage collected while its
 * run is out.
 *
 * When an action is prerun, it might not have any active references yet
 * (e.g., the component that will use it hasn't loaded yet due to dynamic
 * imports): held here, the run it started still lands on the instance that
 * component looks up.
 *
 * An action is let go of when its run settles (completed, failed or aborted),
 * when it is reset, or after 5 minutes for a run that never settles.
 */
const prerunProtectionRegistry = (() => {
  const protectedActionMap = new Map(); // action -> { timeoutId, timestamp }
  const PROTECTION_DURATION = 5 * 60 * 1000; // 5 minutes

  const unprotect = (action) => {
    const protection = protectedActionMap.get(action);
    if (protection) {
      clearTimeout(protection.timeoutId);
      protectedActionMap.delete(action);
      const elapsed = Date.now() - protection.timestamp;
      action.debug(`"${action}": GC protection removed after ${elapsed}ms`);
    }
  };

  return {
    protect(action) {
      // already protected: extend the protection
      if (protectedActionMap.has(action)) {
        const existing = protectedActionMap.get(action);
        clearTimeout(existing.timeoutId);
      }

      const timestamp = Date.now();
      const timeoutId = setTimeout(() => {
        unprotect(action);
        action.debug(
          `"${action}": prerun protection expired after ${PROTECTION_DURATION}ms`,
        );
      }, PROTECTION_DURATION);
      protectedActionMap.set(action, { timeoutId, timestamp });
      action.debug(
        `"${action}": protected from GC for ${PROTECTION_DURATION}ms`,
      );
    },

    unprotect,
  };
})();

/**
 * The answers a root action keeps once the screen that asked for them is gone.
 *
 * An action holds its answer for exactly as long as something references it, so
 * without this the lifetime of an answer is whatever the garbage collector
 * decides: coming back to a screen re-asks the same question, or does not,
 * depending on when a collection happened to run.
 *
 * Age is read when someone looks an answer up, never on a timer. A screen
 * nobody is on must not talk to the network, and an answer expiring under a
 * screen someone IS on would empty it mid-read.
 *
 * An expired answer stands in by default: it stays the instance's data, and
 * the next run or prerun asks again over it (updateActions), the way a rerun
 * does. It is the same question, only older, so it is drawn while the newer
 * answer comes rather than a blank. `standIn: false` resets it as soon as
 * someone looks it up: an answer worth nothing once old (a signed URL) must
 * not be read by a screen that only reads.
 */
const createKeptAnswerRegistry = ({ ms, max, standIn = true }) => {
  // insertion order is recency order: looking an answer up re-inserts it, so
  // the first key is always the least recently used one
  const answeredAtMap = new Map();

  return {
    keep: (action) => {
      answeredAtMap.delete(action);
      answeredAtMap.set(action, Date.now());
      if (max === undefined) {
        return;
      }
      while (answeredAtMap.size > max) {
        const [leastRecentlyUsed] = answeredAtMap.keys();
        answeredAtMap.delete(leastRecentlyUsed);
      }
    },

    drop: (action) => {
      answeredAtMap.delete(action);
    },

    touch: (action) => {
      const answeredAt = answeredAtMap.get(action);
      if (answeredAt === undefined) {
        return;
      }
      answeredAtMap.delete(action);
      if (!standIn && ms !== undefined && Date.now() - answeredAt > ms) {
        // reset rather than drop the instance: equal params must keep giving
        // the same action, otherwise whoever still holds this one would be
        // reading a different instance than whoever asks for it next.
        action.reset({ reason: "kept answer expired" });
        return;
      }
      answeredAtMap.set(action, answeredAt);
    },

    // Whether a run on this answer asks again over it. Under `standIn: false`
    // expiry is the lookup's business alone, which resets it.
    isExpired: (action) => {
      if (!standIn || ms === undefined) {
        return false;
      }
      const answeredAt = answeredAtMap.get(action);
      if (answeredAt === undefined) {
        return false;
      }
      return Date.now() - answeredAt > ms;
    },
  };
};

const formatActionSet = (actionSet, prefix = "") => {
  let message = prefix;
  for (const action of actionSet) {
    message += "\n";
    message += prefixFirstAndIndentRemainingLines(String(action), {
      prefix: "  -",
    });
  }
  return message;
};

const actionAbortMap = new Map();
const actionPromiseMap = new Map();
// Every instance that ran and was not reset since — for the dev inspector
// below and the DEBUG log of updateActions only: kept in dev, read nowhere a
// request goes through.
const activationWeakSet = createIterableWeakSet("activation");

// The instances with a run out, read where every request goes through. Not a
// walk over every instance that ever ran: the ones holding a promise in
// actionPromiseMap, which a run enters as it starts and leaves as it settles
// (completed, failed, aborted) or is reset.
const readRunningActionSet = () => {
  const runningSet = new Set();
  for (const action of actionPromiseMap.keys()) {
    if (action.runningStateSignal.peek() === RUNNING) {
      runningSet.add(action);
    }
  }
  return runningSet;
};

const getActivationInfo = () => {
  const runningSet = new Set();
  const settledSet = new Set();

  for (const action of activationWeakSet) {
    const runningState = action.runningStateSignal.peek();

    if (runningState === RUNNING) {
      runningSet.add(action);
    } else if (
      runningState === COMPLETED ||
      runningState === FAILED ||
      runningState === ABORTED
    ) {
      settledSet.add(action);
    } else {
      throw new Error(
        `An action in the activation weak set must be RUNNING, ABORTED, FAILED or COMPLETED, found "${runningState.id}" for action "${action}"`,
      );
    }
  }

  return {
    runningSet,
    settledSet,
  };
};

if (import.meta.dev) {
  window.__actions__ = {
    activationWeakSet,
    getActivationInfo,
    inspectActivations: () => {
      const activations = [];
      for (const action of activationWeakSet) {
        activations.push({
          name: action.name,
          runningState: action.runningState.id,
          error: action.error,
          data: action.data,
          params: action.params,
          isProxy: action.isProxy || false,
        });
      }
      console.table(activations);
      return activations;
    },
  };
}

export const updateActions = ({
  globalAbortSignal,
  abortSignal,
  isReplace = false,
  reason,
  event,
  prerunSet = new Set(),
  runSet = new Set(),
  rerunSet = new Set(),
  resetSet = new Set(),
  abortSignalMap = new Map(),
  onComplete,
  onAbort,
  onError,
} = {}) => {
  /*
   * Action update flow:
   *
   * Input: 4 sets of requested operations
   * - prerunSet: actions to prerun (background, low priority)
   * - runSet: actions to run (user-visible, medium priority)
   * - rerunSet: actions to force rerun (highest priority)
   * - resetSet: actions to reset/clear
   *
   * Priority resolution:
   * - reset always wins (explicit cleanup)
   * - rerun > run > prerun (rerun forces refresh even if already running)
   * - An action in multiple sets triggers warnings in dev mode
   *
   * Output: Internal operation sets that track what will actually happen
   * - willResetSet: actions that will be reset/cleared
   * - willPrerunSet: actions that will be prerun
   * - willRunSet: actions that will be run
   * - willPromoteSet: prerun actions that become run-requested
   * - stays*Set: actions that remain in their current state
   *
   * A proxy in any of the sets stands for the action it currently targets,
   * exactly as proxy.run()/rerun()/reset() do: what runs, and what
   * actionPromiseMap holds, is always the target. A proxy kept in there would
   * retarget on its own — to a never-run child once its params go falsy —
   * and the next update would find it IDLE while its target runs.
   */
  prerunSet = resolveActionProxies(prerunSet);
  runSet = resolveActionProxies(runSet);
  rerunSet = resolveActionProxies(rerunSet);
  resetSet = resolveActionProxies(resetSet);

  const runningSet = readRunningActionSet();

  // Warn about overlapping sets in development
  if (import.meta.dev) {
    const allSets = [
      { name: "prerun", set: prerunSet },
      { name: "run", set: runSet },
      { name: "rerun", set: rerunSet },
      { name: "reset", set: resetSet },
    ];

    for (let i = 0; i < allSets.length; i++) {
      for (let j = i + 1; j < allSets.length; j++) {
        const setA = allSets[i];
        const setB = allSets[j];
        for (const action of setA.set) {
          if (setB.set.has(action)) {
            console.warn(
              `Action "${action}" is found in both ${setA.name}Set and ${setB.name}Set. This may lead to unexpected behavior.`,
            );
          }
        }
      }
    }
  }

  if (import.meta.dev && DEBUG) {
    let argSource = `reason: ${JSON.stringify(reason)}`;
    if (isReplace) {
      argSource += `, isReplace: true`;
    }
    console.group(`updateActions({ ${argSource} })`);
    const lines = [
      ...(prerunSet.size ? [formatActionSet(prerunSet, "- prerun:")] : []),
      ...(runSet.size ? [formatActionSet(runSet, "- run:")] : []),
      ...(rerunSet.size ? [formatActionSet(rerunSet, "- rerun:")] : []),
      ...(resetSet.size ? [formatActionSet(resetSet, "- reset:")] : []),
    ];
    console.debug(
      `requested operations:
${lines.join("\n")}`,
    );
  }

  // Internal sets that track what operations will actually be performed
  const willResetSet = new Set();
  const willPrerunSet = new Set();
  const willRunSet = new Set();
  const willPromoteSet = new Set(); // prerun -> run requested
  // Asked for, already under way: the request adds no work, and answers with
  // the run that is already carrying it (see join_active_runs below).
  const willJoinSet = new Set();
  const staysRunningSet = new Set();
  const staysAbortedSet = new Set();
  const staysFailedSet = new Set();
  const staysCompletedSet = new Set();

  // Every decision below reads an action's state off its signals, peeked:
  // updates are asked from inside effects (a route's params, a binding's
  // lookup), which must not subscribe to the instances they ask about.

  // Step 1: Determine which actions will be reset
  collect_actions_to_reset: {
    for (const actionToReset of resetSet) {
      if (actionToReset.runningStateSignal.peek() !== IDLE) {
        willResetSet.add(actionToReset);
      }
    }
  }

  // Step 2: Process prerun, run, and rerun sets
  collect_actions_to_prerun_and_run: {
    const handleActionRequest = (
      action,
      requestType, // "prerun", "run", or "rerun"
    ) => {
      const isPrerun = requestType === "prerun";
      const runningState = action.runningStateSignal.peek();
      // A kept answer past its `ms` stands in: whoever runs it asks again over
      // it, as a rerun would (see createKeptAnswerRegistry).
      const isRerun =
        requestType === "rerun" ||
        (runningState === COMPLETED &&
          getActionPrivateProperties(action).answerExpired());

      if (
        isRerun &&
        runningState === COMPLETED &&
        !willResetSet.has(action) &&
        isRerunHeldByNetworkPolicy(action)
      ) {
        // A completed read is the answer under a network policy: rerunning it
        // would only ask the network again (see network_policy.js). Answered
        // with what it holds, as a run would be.
        action.debug(
          `"${action}": rerun held by the network policy, stays completed`,
        );
        willJoinSet.add(action);
        return;
      }
      if (runningState === RUNNING || runningState === COMPLETED) {
        // Action is already running/completed
        // By default, we don't interfere with already active actions
        // Unless it's a rerun or the action is also being reset
        if (isRerun || willResetSet.has(action)) {
          // Force reset first, then rerun/run
          willResetSet.add(action);
          if (isPrerun) {
            willPrerunSet.add(action);
          } else {
            willRunSet.add(action);
          }
        } else {
          // The request performs nothing, and still has to be answered: what
          // the caller asked for is the answer, not the running.
          willJoinSet.add(action);
          if (requestType === "run" && action.isPrerunSignal.peek()) {
            // A prerun's run, or its answer, becomes the one this run asked
            // for. A prerun that failed or was aborted carries nothing to
            // promote: it is run like any other, in the branches below.
            willPromoteSet.add(action);
          }
        }
      } else if (isPrerun) {
        willPrerunSet.add(action);
      } else {
        willRunSet.add(action);
      }
    };

    // Process prerunSet (lowest priority)
    for (const actionToPrerun of prerunSet) {
      if (runSet.has(actionToPrerun) || rerunSet.has(actionToPrerun)) {
        // run/rerun wins over prerun - skip prerun
        continue;
      }
      handleActionRequest(actionToPrerun, "prerun");
    }

    // Process runSet (medium priority)
    for (const actionToRun of runSet) {
      if (rerunSet.has(actionToRun)) {
        // rerun wins over run - skip run
        continue;
      }
      handleActionRequest(actionToRun, "run");
    }

    // Process rerunSet (highest priority)
    for (const actionToRerun of rerunSet) {
      handleActionRequest(actionToRerun, "rerun");
    }
  }
  const allThenableArray = [];

  // Step 3: Determine which actions will stay in their current state
  collect_actions_that_stay: {
    for (const actionRunning of runningSet) {
      if (willResetSet.has(actionRunning)) {
        // will be reset (aborted), we don't want to wait
      } else if (
        willRunSet.has(actionRunning) ||
        willPrerunSet.has(actionRunning)
      ) {
        // will be run, we'll wait for the new run promise
      } else {
        // an action that was running and not affected by this update
        const actionPromise = actionPromiseMap.get(actionRunning);
        allThenableArray.push(actionPromise);
        staysRunningSet.add(actionRunning);
      }
    }
    // What stays settled is only said in the DEBUG log below.
    const settledSet =
      import.meta.dev && DEBUG ? getActivationInfo().settledSet : [];
    for (const actionSettled of settledSet) {
      const runningState = actionSettled.runningStateSignal.peek();
      if (willResetSet.has(actionSettled)) {
        // will be reset
      } else if (runningState === ABORTED) {
        staysAbortedSet.add(actionSettled);
      } else if (runningState === FAILED) {
        staysFailedSet.add(actionSettled);
      } else {
        staysCompletedSet.add(actionSettled);
      }
    }
  }
  if (import.meta.dev && DEBUG) {
    const lines = [
      ...(willResetSet.size
        ? [formatActionSet(willResetSet, "- will reset:")]
        : []),
      ...(willPrerunSet.size
        ? [formatActionSet(willPrerunSet, "- will prerun:")]
        : []),
      ...(willPromoteSet.size
        ? [formatActionSet(willPromoteSet, "- will promote:")]
        : []),
      ...(willRunSet.size ? [formatActionSet(willRunSet, "- will run:")] : []),
      ...(staysRunningSet.size
        ? [formatActionSet(staysRunningSet, "- stays running:")]
        : []),
      ...(staysAbortedSet.size
        ? [formatActionSet(staysAbortedSet, "- stays aborted:")]
        : []),
      ...(staysFailedSet.size
        ? [formatActionSet(staysFailedSet, "- stays failed:")]
        : []),
      ...(staysCompletedSet.size
        ? [formatActionSet(staysCompletedSet, "- stays completed:")]
        : []),
    ];
    console.debug(`operations that will be performed:
${lines.join("\n")}`);
  }

  // Step 4: Execute resets
  execute_resets: {
    for (const actionToReset of willResetSet) {
      const actionToResetPrivateProperties =
        getActionPrivateProperties(actionToReset);
      actionToResetPrivateProperties.performReset({
        reason,
        event,
        willRunOrPrerun:
          willRunSet.has(actionToReset) || willPrerunSet.has(actionToReset),
      });
      if (import.meta.dev) {
        activationWeakSet.delete(actionToReset);
      }
    }
  }

  const resultArray = []; // Store results with their execution order
  let hasAsync = false;

  // Step 5: Execute preruns and runs
  execute_preruns_and_runs: {
    const onActionToRunOrPrerun = (actionToPrerunOrRun, isPrerun) => {
      const actionSpecificSignal = abortSignalMap.get(actionToPrerunOrRun);
      const effectiveSignal = actionSpecificSignal || abortSignal;

      const actionToRunPrivateProperties =
        getActionPrivateProperties(actionToPrerunOrRun);
      actionToRunPrivateProperties.answeredAsync = false;
      let performRunResult;
      try {
        performRunResult = actionToRunPrivateProperties.performRun({
          globalAbortSignal,
          abortSignal: effectiveSignal,
          reason,
          event,
          isPrerun,
          onComplete,
          onAbort,
          onError,
        });
      } catch (error) {
        // A synchronous callback that threw. Caught here so the update carries
        // on — the other actions of the same update have nothing to do with
        // this one — and given back further down to whoever asked for THIS
        // action, still as a throw.
        if (import.meta.dev) {
          activationWeakSet.add(actionToPrerunOrRun);
        }
        resultArray.push({ type: "sync_error", error });
        return;
      }
      if (import.meta.dev) {
        activationWeakSet.add(actionToPrerunOrRun);
      }

      if (performRunResult && typeof performRunResult.then === "function") {
        actionToRunPrivateProperties.answeredAsync = true;
        actionPromiseMap.set(actionToPrerunOrRun, performRunResult);
        allThenableArray.push(performRunResult);
        hasAsync = true;
        // Store async result with order info
        resultArray.push({
          type: "async",
          promise: performRunResult,
        });
      } else {
        // Store sync result with order info
        resultArray.push({
          type: "sync",
          result: performRunResult,
        });
      }
    };

    // Execute preruns
    for (const actionToPrerun of willPrerunSet) {
      onActionToRunOrPrerun(actionToPrerun, true);
    }

    // Execute runs
    for (const actionToRun of willRunSet) {
      onActionToRunOrPrerun(actionToRun, false);
    }

    // Execute promotions (prerun -> run requested)
    for (const actionToPromote of willPromoteSet) {
      writeActionState(() => {
        actionToPromote.isPrerunSignal.value = false;
      });
    }
  }

  // A run asked for an action that is already running, or that already holds
  // the answer, performs nothing — and answers all the same, with the run
  // that IS carrying it. `await action.run()` then means the same thing to
  // every caller: the second one waits for the first one's request and reads
  // the same data, instead of being handed `undefined` before the network has
  // said anything. It answers in the tense of that run: the answer of a run
  // that answered with a promise comes back as one, so `run().catch()` holds
  // whatever state the instance is in. See the run() JSDoc.
  join_active_runs: {
    for (const actionToJoin of willJoinSet) {
      const runningPromise = actionPromiseMap.get(actionToJoin);
      // Told how it ended, as a run tells whoever asked for it: a control
      // waiting on the outcome (its busy state, the slot a list's guard
      // lends it, the command deferred behind it) would wait forever.
      answerJoin(actionToJoin, runningPromise, {
        event,
        onComplete,
        onError,
        onAbort,
      });
      if (runningPromise) {
        hasAsync = true;
        resultArray.push({ type: "async", promise: runningPromise });
      } else if (getActionPrivateProperties(actionToJoin).answeredAsync) {
        hasAsync = true;
        resultArray.push({
          type: "async",
          promise: Promise.resolve(actionToJoin.dataSignal.peek()),
        });
      } else {
        resultArray.push({
          type: "sync",
          result: actionToJoin.dataSignal.peek(),
        });
      }
    }
  }
  if (import.meta.dev && DEBUG) {
    console.groupEnd();
  }

  // Calculate requestedResult based on the execution results
  let requestedResult;
  if (resultArray.length === 0) {
    requestedResult = null;
  } else if (hasAsync) {
    requestedResult = Promise.all(
      resultArray.map((item) => {
        if (item.type === "sync") {
          return item.result;
        }
        if (item.type === "sync_error") {
          return Promise.reject(item.error);
        }
        return item.promise;
      }),
    );
  } else {
    const itemFailed = resultArray.find((item) => item.type === "sync_error");
    if (itemFailed) {
      // Nothing of this update is left to do, so the failure can leave the way
      // it arrived: thrown, to the caller that asked for that action.
      throw itemFailed.error;
    }
    requestedResult = resultArray.map((item) => item.result);
  }

  // Settled rather than raced: a failure here is one outcome among several —
  // the other actions of the same update ran too, and "the update is over" must
  // not become "one of them failed". Waiting on this never rejects, which is
  // what lets a navigation be waited on (see via_navigation.js).
  const allResult = allThenableArray.length
    ? Promise.allSettled(allThenableArray)
    : null;
  const runningActionSet = new Set([...willPrerunSet, ...willRunSet]);
  return {
    requestedResult,
    allResult,
    runningActionSet,
  };
};

const answerJoin = (
  actionToJoin,
  runningPromise,
  { event, onComplete, onError, onAbort },
) => {
  if (!onComplete && !onError && !onAbort) {
    return;
  }
  if (!runningPromise) {
    onComplete?.(actionToJoin.dataSignal.peek(), actionToJoin);
    return;
  }
  runningPromise.then(
    (value) => {
      if (actionToJoin.runningStateSignal.peek() === COMPLETED) {
        onComplete?.(actionToJoin.dataSignal.peek(), actionToJoin);
        return;
      }
      // Aborted, or called off by a reset: the run settles with its reason.
      onAbort?.(value, { event, action: actionToJoin });
    },
    (error) => {
      onError?.(error, { event, action: actionToJoin });
    },
  );
};

// The params an object holding signals makes, as one signal — one per object of
// equal values (signals compared by reference), so equal bindings share it and
// what is derived from it (a debounced signal) is derived once. Undefined for
// an object holding no signal.
const signalOfParamsObjectMap = createJsValueWeakMap();
const readSignalOfParamsObject = (paramsObject) => {
  if (!isPlainObject(paramsObject)) {
    return undefined;
  }
  const existing = signalOfParamsObjectMap.get(paramsObject);
  if (existing) {
    return existing;
  }
  const readByKey = {};
  let holdsSignal = false;
  for (const key of Object.keys(paramsObject)) {
    const value = paramsObject[key];
    const valueSignal = isSignal(value)
      ? value
      : value
        ? value[SYMBOL_OBJECT_SIGNAL]
        : undefined;
    if (valueSignal) {
      holdsSignal = true;
      readByKey[key] = () => valueSignal.value;
    } else {
      readByKey[key] = () => value;
    }
  }
  if (!holdsSignal) {
    return undefined;
  }
  const paramsSignal = computed(() => {
    const params = {};
    for (const key of Object.keys(readByKey)) {
      params[key] = readByKey[key]();
    }
    return params;
  });
  signalOfParamsObjectMap.set(paramsObject, paramsSignal);
  return paramsSignal;
};

const resolveActionProxies = (actionSet) => {
  const resolvedSet = new Set();
  for (const action of actionSet) {
    resolvedSet.add(action.isProxy ? action.getCurrentAction() : action);
  }
  return resolvedSet;
};

export const NO_PARAMS = { __no_params__: true };
const mergeActionParams = (currentParams, newParams, action) => {
  if (newParams === null) {
    // `null` is a question that cannot be asked: a callback destructuring its
    // params throws on it. It is what a computed says when it has not got
    // enough to ask with, and "nothing to ask" is said with `undefined`
    // everywhere below (and by the run guards reading paramsSignal), so it
    // becomes that here, at the one door params coming from a binding go
    // through.
    newParams = undefined;
  }
  // The order of these two checks is load-bearing. Checking `undefined` first
  // looks symmetric — "no new params, keep whatever is there, NO_PARAMS
  // included" — and breaks routing: merge(NO_PARAMS, undefined) must yield
  // `undefined` so the proxy targets a runnable child, because NO_PARAMS means
  // "no params yet, nothing to run" to _updateTarget and the run-effect
  // machinery. With NO_PARAMS kept, a route action bound to a not-yet-matching
  // route resolves to no target and the page renders nothing
  // (tests/route_tabs is the net that catches it).
  if (currentParams === NO_PARAMS) {
    return newParams;
  }
  if (newParams === undefined) {
    // Every control binds its action to its UI state signal; a control that carries
    // no value (a button) has an undefined one. It contributes no params, which must
    // not be confused with "the params are undefined" — the params bound by
    // bindParams stay in place.
    return currentParams;
  }
  if (import.meta.dev) {
    warnParamsReplacedByValue(action, currentParams, newParams);
  }
  return mergeTwoJsValues(currentParams, newParams);
};
// A control's value merges over the params bound to the action it is handed,
// and one that is not an object replaces them: what they named is gone, and
// the call fails wherever it needed it, far from the binding that lost it.
const paramsReplacedWarnedSet = new Set();
const warnParamsReplacedByValue = (action, currentParams, newParams) => {
  if (
    typeof newParams === "object" ||
    !isPlainObject(currentParams) ||
    Object.keys(currentParams).length === 0
  ) {
    return;
  }
  if (paramsReplacedWarnedSet.has(action.name)) {
    return;
  }
  paramsReplacedWarnedSet.add(action.name);
  console.warn(
    `${action.name}: the params bound to it, ${stringifyForDisplay(currentParams)}, are replaced by ${stringifyForDisplay(newParams)} — the value of the control it was handed to, which is not an object — so ${action.name}(${stringifyForDisplay(newParams)}) runs without them. Pass a function keeping them in its closure, action={() => ${action.name}({ …, sure: true })}, or bind them where a value completes them (docs/actions.md, "The instance a control runs").`,
  );
};

// What createAction reads off the options (see warnUnknownOptions): a key it
// does not read would be accepted and do nothing.
const OPTIONS_CREATE_ACTION_READS = new Set([
  "keep",
  "carries",
  "dependencies",
  "name",
  "params",
  "isPrerun",
  "runningState",
  "error",
  "value",
  "resultToValue",
  "valueToData",
  "provisionalValue",
  "inheritData",
  "data",
  "meta",
  "completeSideEffect",
]);
const OPTIONS_CREATE_ACTION_HINTS = {
  rerunOn: `An action follows the writes it lists in "dependencies" (docs/actions.md, "Reruns").`,
};
const actionWeakMap = new WeakMap();
/**
 * Wraps an async callback into an action: a question, its answer, and the
 * signals saying where that answer is.
 *
 * @param {Function} callback
 * @param {object} [rootOptions]
 * @param {(params: any, action: object) => any} [rootOptions.provisionalValue] -
 *   a value the action holds while a run is in flight and it has none of its
 *   own, so a screen already knowing the answer draws it as a refresh rather
 *   than a first load (data_states.md). Called at the start of every run whose
 *   value is undefined; the answer replaces it as usual, and `undefined` means
 *   "nothing known". A resource `GET` uses it to draw the row its store holds.
 * @param {boolean} [rootOptions.inheritData=false] - `true`: a binding moving
 *   to new params starts the new instance holding the previous params' answer
 *   until its own lands (see createActionProxyFromSignal). For an answer that
 *   stands in while the next one comes (a list of search results), not for one
 *   that would say something false about the new params (a profile, drawn under
 *   the next person's name). A resource declares it for each of its reads:
 *   docs/resource.md, "What a read shows while its params move".
 * @param {{ ms?: number, max?: number, standIn?: boolean }} [rootOptions.keep] -
 *   how long an answer stays good once it has landed. Without it an answer
 *   lives exactly as long as something references it: the screen that asked
 *   goes away, and coming back asks the same question again at a moment
 *   nothing in the code decides.
 *
 *   `ms` counts from the moment the answer landed; `max` caps how many answers
 *   are held at once, the least recently looked-at going first. Age is read
 *   when someone looks, never on a timer — a screen nobody is on must not talk
 *   to the network. An expired answer stands in: the next `run()` or
 *   `prerun()` asks again as `rerun()` does, `data` still drawn while `loading`,
 *   and a failure leaves it there beside `error`. `standIn: false` is for an
 *   answer worth nothing once old (a signed URL): it is `reset()` as soon as
 *   someone looks it up, so a screen that only reads it never draws it.
 *
 *   It is declared here rather than on each binding because the answer to "how
 *   long is this still true?" belongs to the question: a court list is good for
 *   the session, a count of people watching grows on its own and is worth a few
 *   minutes, a payment status is worth nothing at all.
 *   A resource declares it for its reads: `resource()`'s `keep`.
 * @param {Array<Object | { resource: Object, on: string[] }> | (() => Array<Object | { resource: Object, on: string[] }>)} [rootOptions.dependencies] -
 *   the resources whose writes make the answer out of date — a count, a
 *   summary, anything read that is no row of a resource. After a listed write
 *   the instances that answered, or are still asking, ask again. Read as a
 *   resource's `dependencies` are: a resource listed bare counts every write,
 *   `{ resource, on: ["POST", "DELETE"] }` only the callbacks it names (a
 *   write named in that resource's `writes` included), and a function
 *   returning that list is called before the first request of any resource
 *   leaves; while a name it reads is not declared yet (a `run()` at the top of
 *   a module, above that declaration), it is read again before the next
 *   request. `reads` throws: an action is one question, asked again whole.
 * @param {Object<string, Object>} [rootOptions.carries] - which objects of the
 *   answer are rows of a resource, by path: `{ "clubs[].place": PLACE }` (a
 *   property, `[]` for each entry of an array, `.` between; `"[]"` alone for an
 *   answer that is a list of rows). Each answer writes them into that resource's
 *   store as a `.one()` child of it would be: a screen opening one of them draws
 *   the row at once (docs/resource.md, "An answer carrying rows of a resource").
 *   The answer keeps them as it came, plain objects. `null` or `undefined` on
 *   the way is skipped; an object without the resource's `idKey` is skipped with
 *   a warning. Writing those rows later reruns nothing: `dependencies` does.
 * @param {{ verb?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" }} [rootOptions.meta] -
 *   `verb` puts the action under the network policy (docs/network_policy.md).
 */
export const createAction = (callback, rootOptions = {}) => {
  const existing = actionWeakMap.get(callback);
  if (existing) {
    return existing;
  }
  if (import.meta.dev) {
    warnUnknownOptions(
      `createAction(${callback.name || "anonymous"})`,
      rootOptions,
      OPTIONS_CREATE_ACTION_READS,
      OPTIONS_CREATE_ACTION_HINTS,
    );
  }

  const keptAnswerRegistry = rootOptions.keep
    ? createKeptAnswerRegistry(rootOptions.keep)
    : null;
  const carriesLabel = `createAction(${callback.name || "anonymous"})`;
  const carriedArray = rootOptions.carries
    ? parseCarries(rootOptions.carries, carriesLabel)
    : null;
  let rootAction;

  const createActionCore = (options, { parentAction } = {}) => {
    let {
      name = callback.name || "anonymous",
      params,
      isPrerun = false,
      runningState = IDLE,
      error,
      value,
      resultToValue,
      valueToData,
      provisionalValue,
      inheritData = false,
      data,
      meta = {},
      completeSideEffect,
      // What a binding moving to these params hands over (inheritData, see
      // createActionProxyFromSignal): the instance starts on it, but it is
      // another question's answer, never this instance's own — a reset goes
      // back to the declared `value`, not to it.
      standInValue,
      standInError,
    } = options;
    if (!Object.hasOwn(options, "params")) {
      // even undefined should be respected it's only when not provided at all we use default
      params = NO_PARAMS;
    }
    if (value === undefined && data !== undefined) {
      value = data;
    }

    const valueInitial = value;
    const paramsSignal = signal(params);
    const isPrerunSignal = signal(isPrerun);
    const runningStateSignal = signal(runningState);
    // Whether what the instance holds is its own answer to its params: set
    // when a run completes, kept while it is asked again (a rerun keeps the
    // value), dropped by the reset that drops the value. What stands in for
    // an answer — a value inherited from other params, a provisional one, one
    // kept from the previous document — is set before any run completes, and
    // is not one (see readActionAsyncData).
    const answeredSignal = signal(false);
    const errorSignal = signal(
      standInError === undefined ? error : standInError,
    );
    const valueSignal = signal(
      standInValue === undefined ? valueInitial : standInValue,
    );
    const dataSignal = valueToData
      ? computed(() => valueToData(valueSignal.value))
      : valueSignal;

    const prerun = (options) => {
      action.debug(`${action}.prerun(${stringifyForDisplay(options)})`);
      return dispatchSingleAction(action, "prerun", options);
    };
    /**
     * Requests the action's data, and resolves with it.
     *
     * An action that is already RUNNING or COMPLETED already has it, so the
     * request starts nothing — it JOINS: the caller waits for the run that is
     * already carrying the question and reads the same answer. Which is what
     * makes `await action.run()` say one thing to every caller, whether it is
     * the one that asked first or the one that arrived while the request was
     * out. Use `rerun()` to force a fresh run ("refresh", "check now", any
     * explicit user intent to go back to the network).
     *
     * An asynchronous callback answers with a promise, joined or not:
     * `ACTION.run().catch(…)` holds in every state. A synchronous one answers
     * synchronously, and throws its failure.
     *
     * @param {{ reason?: string, event?: Event }} [options] - options, never
     *   params: the params are bound first, `ACTION.bindParams({ id }).run()`.
     */
    const run = (options) => {
      action.debug(`${action}.run(${stringifyForDisplay(options)})`);
      return dispatchSingleAction(action, "run", options);
    };
    /** Resets the action and runs it again, whatever state it is in. */
    const rerun = (options) => {
      action.debug(`${action}.rerun(${stringifyForDisplay(options)})`);
      return dispatchSingleAction(action, "rerun", options);
    };
    /**
     * Asks again every `every` ms until the answer is the one awaited, and
     * resolves with it: what code awaits when the server moves on its own — a
     * link made in another app, after the sheet that started it closed. The
     * rules are `useAsyncData`'s `poll`: no tick while the document is hidden
     * (one at once when it shows again), paused while a network policy answers
     * reads from the store, and each tick is a revalidation for the readers.
     * An action nobody ran is asked at once.
     *
     * Resolves with the data `until` accepted, or the data held when `for` ran
     * out; rejects with the error of a run that fails, and with the abort
     * reason when `signal` aborts or a newer `poll()` of this instance replaces
     * this one.
     *
     * @param {object} options
     * @param {number} options.every - milliseconds between the end of a run
     *   and the next ask.
     * @param {(data: any) => boolean} [options.until] - the answer awaited.
     * @param {number} [options.for] - milliseconds after which the poll gives
     *   up, resolving with what it holds.
     * @param {AbortSignal} [options.signal]
     * @returns {Promise<any>}
     */
    const poll = (options) => {
      return pollAction(action, options);
    };
    /**
     * Stop the action completely - this will:
     * 1. Abort if it's currently running
     * 2. Reset action running signal to IDLE state
     * 3. Clean up any resources and side effects
     * 4. Reset data/error to initial value
     */
    const reset = (options) => {
      return dispatchSingleAction(action, "reset", options);
    };
    const abort = (reason) => {
      if (runningStateSignal.peek() !== RUNNING) {
        return false;
      }
      const actionAbort = actionAbortMap.get(action);
      if (!actionAbort) {
        return false;
      }
      action.debug(`"${action}".abort(${reason})`);
      actionAbort(reason);
      return true;
    };

    let action;

    const childActionWeakSet = createIterableWeakSet("child_action");
    /*
     * Ephemeron behavior is critical here: actions must keep params alive.
     * Without this, bindParams(params) could create a new action while code
     * still references the old action with GC'd params. This would cause:
     * - Duplicate actions in activationWeakSet (old + new)
     * - Cache misses when looking up existing actions
     * - Subtle bugs where different parts of code use different action instances
     * The ephemeron pattern ensures params and actions have synchronized lifetimes.
     */
    const childActionWeakMap = createJsValueWeakMap();
    const _bindParams = (newParamsOrSignal, options = {}) => {
      // Case 1: a signal → proxy that retargets as the signal changes
      if (isSignal(newParamsOrSignal)) {
        // A getter builds a fresh object each time a signal it reads moves,
        // equal or not. Equal params are the same question: the previous
        // object is kept, so the binding's paramsSignal does not move and its
        // readers (useAsyncData) do not render again — the rule the debounced
        // binding follows too (debounce_signal.js).
        let combinedParamsPrevious = NO_COMBINED_PARAMS_YET;
        const combinedParamsSignal = computed(() => {
          const newParams = newParamsOrSignal.value;
          const result = mergeActionParams(params, newParams, action);
          if (
            combinedParamsPrevious !== NO_COMBINED_PARAMS_YET &&
            compareTwoJsValues(result, combinedParamsPrevious)
          ) {
            return combinedParamsPrevious;
          }
          combinedParamsPrevious = result;
          return result;
        });
        return createActionProxyFromSignal(
          action,
          combinedParamsSignal,
          options,
        );
      }

      // Case 2: a plain object → child action, or proxy when it contains signals
      if (isPlainObject(newParamsOrSignal)) {
        const staticParams = {};
        const signalMap = new Map();

        const keyArray = Object.keys(newParamsOrSignal);
        for (const key of keyArray) {
          const value = newParamsOrSignal[key];
          if (isSignal(value)) {
            signalMap.set(key, value);
          } else {
            const objectSignal = value ? value[SYMBOL_OBJECT_SIGNAL] : null;
            if (objectSignal) {
              signalMap.set(key, objectSignal);
            } else {
              staticParams[key] = value;
            }
          }
        }

        if (signalMap.size === 0) {
          // no signals: plain static merge
          if (
            params === null ||
            typeof params !== "object" ||
            params === NO_PARAMS
          ) {
            return createChildAction({
              ...options,
              params: newParamsOrSignal,
            });
          }
          const combinedParams = mergeActionParams(
            params,
            newParamsOrSignal,
            action,
          );
          if (combinedParams === params) {
            // Binding added nothing (mergeTwoJsValues returns the current
            // params by reference when the new ones change no key): equal
            // params must give the same instance, and the instance holding
            // these exact params is this action. A separate child here would
            // run with its own signals, invisible to whoever holds this one —
            // a <Button action={A}> runs through this path (its UI state
            // contributes no params), and useActionStatus(A) must see that run.
            return action;
          }
          return createChildAction({
            ...options,
            params: combinedParams,
          });
        }

        const combinedParamsSignal = computed(() => {
          const combinedParams = {};
          for (const key of keyArray) {
            const signalForThisKey = signalMap.get(key);
            if (signalForThisKey) {
              // eslint-disable-next-line signals/no-conditional-value-read
              combinedParams[key] = signalForThisKey.value;
            } else {
              combinedParams[key] = staticParams[key];
            }
          }
          return combinedParams;
        });
        return createActionProxyFromSignal(
          action,
          combinedParamsSignal,
          options,
        );
      }

      // Case 3: a primitive or non-plain object (DOM event, …) → child action
      return createChildAction({
        params: newParamsOrSignal,
        ...options,
      });
    };
    /**
     * The action instance for these params.
     *
     * @param {any} newParamsOrSignal - params, or a signal holding them (the
     *   result then retargets itself as the signal changes), or an object whose
     *   values may be signals. A signal with nothing to ask yet — a question
     *   computed from a form still missing a field — holds `undefined` or
     *   `null`: the instance then has no params, which is what
     *   `useAsyncData(action, { run: true })` reads to start nothing.
     * @param {object} [options]
     * @param {number} [options.debounce] - milliseconds the params must stay
     *   stable before the instance follows them. What it buys is a screen that
     *   owns its params — a search box, a picker — asking one question instead
     *   of one per keystroke, without an effect: the binding IS the delay.
     *   Only for a signal; params that cannot change have nothing to settle.
     *   During the delay the instance is still the previous one, holding the
     *   previous answer — `paramsSettlingSignal` is what says a newer one is
     *   coming, and `useAsyncData(action, { loading: true })` reads it.
     *   The instance follows where the signal settles, never a value it only
     *   passed through: a signal back where it started before the delay elapses
     *   asks nothing.
     * @param {boolean} [options.inheritData] - `inheritData` of createAction,
     *   said for this binding, which it overrides: one action can serve a search
     *   (the previous results stand in) and a page naming someone (they would be
     *   someone else's). Only for a signal; params that cannot change hand over
     *   nothing.
     */
    const bindParams = (newParamsOrSignal, options = {}) => {
      if (newParamsOrSignal === null) {
        // A signal's `null` becomes `undefined` in mergeActionParams; a static
        // one never goes through it, so it is said the same way here.
        newParamsOrSignal = undefined;
      }
      const { debounce, ...optionsWithoutDebounce } = options;
      if (debounce) {
        // An object holding signals moves with them, as a signal does: the
        // delay applies to the params it makes.
        const paramsSignal = isSignal(newParamsOrSignal)
          ? newParamsOrSignal
          : readSignalOfParamsObject(newParamsOrSignal);
        if (!paramsSignal) {
          console.warn(
            `bindParams({ debounce }) expects a signal or an object holding one, received ${typeof newParamsOrSignal}: params that cannot change have nothing to settle.`,
          );
        } else {
          // The delay lives in a signal derived from theirs, one per (signal,
          // delay): the cache below then keys on it like on any other signal,
          // so two call sites asking the same question with the same delay get
          // the one instance, and two different delays get two.
          const debouncedParamsSignal = getDebouncedSignal(
            paramsSignal,
            debounce,
          );
          return bindParams(debouncedParamsSignal, {
            ...optionsWithoutDebounce,
            syncParams: debouncedParamsSignal.flush,
            paramsSettlingSignal: debouncedParamsSignal.settlingSignal,
          });
        }
      }
      const bindingKey = readBindingKey(
        newParamsOrSignal,
        optionsWithoutDebounce,
      );
      const existingChildAction = childActionWeakMap.get(bindingKey);
      if (existingChildAction) {
        if (keptAnswerRegistry) {
          keptAnswerRegistry.touch(existingChildAction);
        }
        return existingChildAction;
      }
      const childAction = _bindParams(
        newParamsOrSignal,
        optionsWithoutDebounce,
      );
      childActionWeakMap.set(bindingKey, childAction);
      if (childAction !== action) {
        // binding that added nothing resolves to the action itself; it must
        // not enter its own child set or matchAllSelfOrDescendant would
        // traverse it forever (the cache above may still hold it: a plain
        // lookup, never traversed)
        childActionWeakSet.add(childAction);
      }

      return childAction;
    };

    // What a binding is cached under: its params — and, for one following
    // signals, what makes it behave otherwise: an `inheritData` other than
    // the action's, an `onChange` of its own. One signal bound twice that way
    // is two bindings, each keeping what it was asked for. Plain params stay
    // one instance whatever is said with them: they move nowhere and hand
    // nothing over.
    const readBindingKey = (
      paramsOrSignal,
      { inheritData: bindingInheritData, onChange: bindingOnChange },
    ) => {
      const inheritsLikeTheAction =
        bindingInheritData === undefined || bindingInheritData === inheritData;
      if (bindingOnChange === undefined && inheritsLikeTheAction) {
        return paramsOrSignal;
      }
      if (
        !isSignal(paramsOrSignal) &&
        !readSignalOfParamsObject(paramsOrSignal)
      ) {
        return paramsOrSignal;
      }
      return [
        paramsOrSignal,
        inheritsLikeTheAction ? inheritData : bindingInheritData,
        bindingOnChange,
      ];
    };

    const createChildAction = (childOptions) => {
      const childActionOptions = {
        ...rootOptions,
        ...childOptions,
        meta: {
          ...rootOptions.meta,
          ...childOptions.meta,
        },
      };
      const childAction = createActionCore(childActionOptions, {
        parentAction: action,
      });
      return childAction;
    };

    const matchAllSelfOrDescendant = (predicate) => {
      const matches = [];

      const traverse = (currentAction) => {
        if (currentAction.isProxy) {
          // proxy action should be ignored because the underlying action will be found anyway
          // and if we check the proxy action we'll end up with duplicates
          // (loading the proxy would load the action it proxies)
          // and as they are 2 different objects they would be added to the set
          return;
        }

        if (predicate(currentAction)) {
          matches.push(currentAction);
        }

        // Get child actions from the current action
        const currentActionPrivateProps =
          getActionPrivateProperties(currentAction);
        const childActionWeakSet = currentActionPrivateProps.childActionWeakSet;
        for (const childAction of childActionWeakSet) {
          traverse(childAction);
        }
      };

      traverse(action);
      return matches;
    };

    const actionNameSignal = signal(name);
    const actionCallSourceSignal = signal(
      generateActionCallSource(name, params),
    );

    // The action is a callable: `ACTION(params)` is `ACTION.bindParams(params).rerun()`
    action = function actionFunction(...args) {
      if (args.length === 0) {
        return action.rerun();
      }
      const boundAction = bindParams(...args);
      return boundAction.rerun();
    };
    Object.defineProperty(action, "name", {
      configurable: true,
      get() {
        return actionNameSignal.value;
      },
    });
    Object.defineProperty(action, "callSource", {
      configurable: true,
      get() {
        return actionCallSourceSignal.value;
      },
      set(v) {
        actionCallSourceSignal.value = v;
      },
    });
    // makes createAction(anAction) return the action itself
    actionWeakMap.set(action, action);

    // Assign all the action properties and methods to the function
    Object.assign(action, {
      isAction: true,
      callback,
      rootAction,
      parentAction,
      params,
      prerun,
      run,
      rerun,
      poll,
      reset,
      abort,
      bindParams,
      matchAllSelfOrDescendant,
      replaceParams: (newParams) => {
        const currentParams = paramsSignal.value;
        const nextParams = mergeActionParams(currentParams, newParams, action);
        if (nextParams === currentParams) {
          return false;
        }

        // Update the weak map BEFORE updating the signal
        // so that any code triggered by the signal update finds this action
        if (parentAction) {
          const parentActionPrivateProps =
            getActionPrivateProperties(parentAction);
          const parentChildActionWeakMap =
            parentActionPrivateProps.childActionWeakMap;
          parentChildActionWeakMap.delete(currentParams);
          parentChildActionWeakMap.set(nextParams, action);
        }

        params = nextParams;
        action.params = nextParams;
        action.callSource = generateActionCallSource(name, nextParams);
        paramsSignal.value = nextParams;
        return true;
      },
      // peek: an action gets stringified into debug messages built inside
      // effects, and subscribing there would keep those effects — and everything
      // their closures hold — alive for as long as the action itself.
      toString: () => actionCallSourceSignal.peek(),
      meta,
      debug: (...args) => {
        if (!import.meta.dev || (!meta.debug && !DEBUG)) {
          return;
        }
        console.debug(...args);
      },

      paramsSignal,
      paramsSettlingSignal: NOT_SETTLING_SIGNAL,
      runningStateSignal,
      isPrerunSignal,
      answeredSignal,
      valueSignal,
      dataSignal,
      errorSignal,
    });
    // The same state, read as plain properties by code that must not
    // subscribe: peeked when asked, so never a step behind the signals. Not
    // copied over by effects: an effect reading dataSignal keeps it subscribed
    // to the store rows it selects, and the store — alive as long as the page —
    // would then hold every instance that ever answered with a row.
    Object.defineProperties(action, {
      isPrerun: { enumerable: true, get: () => isPrerunSignal.peek() },
      runningState: { enumerable: true, get: () => runningStateSignal.peek() },
      aborted: {
        enumerable: true,
        get: () => runningStateSignal.peek() === ABORTED,
      },
      completed: {
        enumerable: true,
        get: () => runningStateSignal.peek() === COMPLETED,
      },
      answered: { enumerable: true, get: () => answeredSignal.peek() },
      error: { enumerable: true, get: () => errorSignal.peek() },
      value: { enumerable: true, get: () => valueSignal.peek() },
      data: { enumerable: true, get: () => dataSignal.peek() },
    });
    Object.preventExtensions(action);

    private_properties: {
      let completeSideEffectCleanup;
      // The run whose outcome is this instance's: the last one started, until
      // a reset says nobody holds an answer. A run called off that way keeps
      // going until its callback settles, and must find nothing of the
      // instance to write into by then (see settleCalledOff).
      let currentRun = null;

      const performRun = (runParams) => {
        const {
          globalAbortSignal,
          abortSignal,
          reason,
          event,
          isPrerun,
          onComplete,
          onAbort,
          onError,
        } = runParams;

        if (isPrerun) {
          prerunProtectionRegistry.protect(action);
        }

        const thisRun = {};
        currentRun = thisRun;
        const internalAbortController = new AbortController();
        const internalAbortSignal = internalAbortController.signal;
        const abort = (abortReason) => {
          if (currentRun !== thisRun) {
            // Called off already (see settleCalledOff): what fires here is a
            // signal of the update that started it, and the instance is
            // another run's, or idle.
            return;
          }
          writeActionState(() => {
            runningStateSignal.value = ABORTED;
          });
          internalAbortController.abort(abortReason);
          actionAbortMap.delete(action);
          if (isPrerun && (globalAbortSignal.aborted || abortSignal.aborted)) {
            prerunProtectionRegistry.unprotect(action);
          }
          if (import.meta.dev && DEBUG) {
            console.log(`"${action}" aborted (reason: ${abortReason})`);
          }
        };

        const onAbortFromSpecific = () => {
          abort(abortSignal.reason);
        };
        const onAbortFromGlobal = () => {
          abort(globalAbortSignal.reason);
        };

        if (abortSignal) {
          abortSignal.addEventListener("abort", onAbortFromSpecific);
        }
        if (globalAbortSignal) {
          globalAbortSignal.addEventListener("abort", onAbortFromGlobal);
        }

        actionAbortMap.set(action, abort);

        writeActionState(() => {
          if (valueSignal.peek() === undefined) {
            // An action saying nothing of its own may still have a value the
            // page kept from the previous document (see kept_values.js).
            const provisional = provisionalValue
              ? provisionalValue(params, action)
              : takeKeptValue(action, params);
            if (provisional !== undefined) {
              valueSignal.value = provisional;
            }
          }
          runningStateSignal.value = RUNNING;
          // What fills the instance says what it holds: an answer only a
          // prerun asked for is one nothing on screen has read yet, and the
          // run that asks for it next is promoted onto it (see updateActions).
          isPrerunSignal.value = isPrerun;
        });

        const args = [];
        // NO_PARAMS marks, inside this module, an instance nothing was bound
        // to. To the callback that is a call without params, as a button
        // pressing that instance makes it.
        args.push(params === NO_PARAMS ? undefined : params);
        args.push({
          reason,
          event,
          signal: internalAbortSignal,
          isPrerun,
          action,
        });

        let runResult;
        let rejected = false;
        let rejectedValue;
        const removeAbortListeners = () => {
          if (abortSignal) {
            abortSignal.removeEventListener("abort", onAbortFromSpecific);
          }
          if (globalAbortSignal) {
            globalAbortSignal.removeEventListener("abort", onAbortFromGlobal);
          }
        };
        // Reset away, or taken over by a newer run, while its callback was
        // out: what the callback settles with — the abort it honoured, an
        // answer, a failure — belongs to no one. It settles as an abort,
        // writing nothing: not the instance's state, not its value, not the
        // store a resource writes from it, not the maps holding the run that
        // replaced it.
        const settleCalledOff = () => {
          removeAbortListeners();
          const abortReason = internalAbortSignal.reason;
          onAbort?.(abortReason, { event, action, args });
          return abortReason;
        };
        const onRunEnd = () => {
          if (currentRun !== thisRun) {
            return settleCalledOff();
          }
          removeAbortListeners();
          prerunProtectionRegistry.unprotect(action);
          actionAbortMap.delete(action);
          actionPromiseMap.delete(action);
          /*
           * Critical: dataEffect, onComplete and completeSideEffect must be batched together to prevent
           * UI inconsistencies. The dataEffect might modify shared state (e.g.,
           * deleting items from a store), and onLoad callbacks might trigger
           * dependent action state changes.
           *
           * Without batching, the UI could render with partially updated state:
           * - dataEffect deletes a resource from the store
           * - UI renders immediately and tries to display the deleted resource
           * - onLoad hasn't yet updated dependent actions to loading state
           *
           * Example: When deleting a resource, we need to both update the store
           * AND put the action that loaded that resource back into loading state
           * before the UI attempts to render the now-missing resource.
           */

          writeActionState(() => {
            if (carriedArray) {
              writeCarriedRows(carriedArray, runResult, {
                answer: true,
                label: carriesLabel,
              });
            }
            const value = resultToValue
              ? resultToValue(runResult, action)
              : runResult;
            errorSignal.value = undefined;
            valueSignal.value = value;
            answeredSignal.value = true;
            runningStateSignal.value = COMPLETED;
            const data = dataSignal.value;
            onComplete?.(data, action);
            // The side effect of the previous answer ends with it: a rerun's
            // answer takes its place, and whatever the previous one took (a
            // scoped read counting on its owner's scope) is let go of.
            if (completeSideEffectCleanup) {
              completeSideEffectCleanup("answered again");
            }
            completeSideEffectCleanup = completeSideEffect?.(action);
          });
          if (keptAnswerRegistry) {
            keptAnswerRegistry.keep(action);
          }
          if (import.meta.dev && DEBUG) {
            console.log(`"${action}": completed`);
          }
          const data = dataSignal.peek();
          return data;
        };
        const onRunError = (error) => {
          removeAbortListeners();
          actionAbortMap.delete(action);
          actionPromiseMap.delete(action);
          // A settled prerun is pinned no longer: its answer, or its marked
          // failure, is what the screen it prepared reads when it comes.
          prerunProtectionRegistry.unprotect(action);
          // What a callback throws or rejects with can be anything —
          // `throw "nope"`, `Promise.reject()` — and only an object has a name
          // to read or takes the action that failed it.
          const errorIsObject =
            error !== null &&
            (typeof error === "object" || typeof error === "function");
          const isAbort =
            (internalAbortSignal.aborted &&
              error === internalAbortSignal.reason) ||
            (errorIsObject && error.name === "AbortError");
          if (isAbort) {
            writeActionState(() => {
              runningStateSignal.value = ABORTED;
            });
            onAbort?.(error, { event, action, args });
            return error;
          }
          if (import.meta.dev && DEBUG) {
            console.log(`"${action}": failed (error: ${error})`);
          }
          if (errorIsObject) {
            error.action = action;
          }
          // Read now rather than at the start of the run: a prerun joined by
          // the run its screen asked for was promoted onto it, and its failure
          // is that screen's own.
          if (isPrerunSignal.peek()) {
            markErrorAsPrerunFailure(error);
          }
          writeActionState(() => {
            errorSignal.value = error;
            runningStateSignal.value = FAILED;
            onError?.(error, { event, action, args });
          });

          // Handed back, not delivered: failRun decides whether this leaves as
          // a throw or as a rejection, because only the caller below knows
          // which of the two this run was. The error is in errorSignal either
          // way — a screen reads it there, whether or not anything was waiting.
          return error;
        };

        // A failure leaves the run the way it came: thrown when the callback
        // threw synchronously — code that knows this action is synchronous
        // writes a plain `try/catch` around the call and has to find it there —
        // and rejected when the run was asynchronous, since the throw below
        // then happens inside a `then`. An abort is neither: it settles with
        // its reason as its value, the way it always has.
        const failRun = (error) => {
          if (currentRun !== thisRun) {
            return settleCalledOff();
          }
          const errorSettled = onRunError(error);
          if (runningStateSignal.peek() === ABORTED) {
            return errorSettled;
          }
          throw errorSettled;
        };

        try {
          const thenableArray = [];
          const callbackResult = callback(...args);
          if (callbackResult && typeof callbackResult.then === "function") {
            thenableArray.push(
              callbackResult.then(
                (value) => {
                  runResult = value;
                },
                (e) => {
                  rejected = true;
                  rejectedValue = e;
                },
              ),
            );
          } else {
            runResult = callbackResult;
          }
          if (thenableArray.length === 0) {
            return onRunEnd();
          }
          return Promise.all(thenableArray).then(() => {
            if (rejected) {
              return failRun(rejectedValue);
            }
            // Turning the answer into a value can throw as well — a resource
            // write answering nothing to upsert. That fails the run, as the
            // catch below does when the callback answered synchronously.
            try {
              return onRunEnd();
            } catch (e) {
              return failRun(e);
            }
          });
        } catch (e) {
          return failRun(e);
        }
      };

      const performReset = ({ reason, willRunOrPrerun }) => {
        abort(reason);
        currentRun = null;
        if (import.meta.dev && DEBUG) {
          console.log(`"${action}": resetting (reason: ${reason})`);
        }

        prerunProtectionRegistry.unprotect(action);
        if (keptAnswerRegistry) {
          keptAnswerRegistry.drop(action);
        }

        if (completeSideEffectCleanup) {
          completeSideEffectCleanup(reason);
          completeSideEffectCleanup = undefined;
        }

        actionPromiseMap.delete(action);
        // A reset the same update follows with a run leaves the state to that
        // run: whoever follows the instance sees it go from what it held
        // straight to RUNNING, never through an IDLE nobody asked for — a poll
        // reading it as the end of its own run, a reader as an empty instance.
        if (willRunOrPrerun) {
          return;
        }
        writeActionState(() => {
          errorSignal.value = undefined;
          valueSignal.value = valueInitial;
          answeredSignal.value = false;
          isPrerunSignal.value = true;
          runningStateSignal.value = IDLE;
        });
      };

      const privateProperties = {
        valueInitial,
        provisionalValue,
        inheritData,
        keepsAnswers: keptAnswerRegistry !== null,
        answerExpired: () =>
          keptAnswerRegistry ? keptAnswerRegistry.isExpired(action) : false,
        // Whether the last run answered with a promise, written by
        // updateActions: the tense a run joining this instance answers in.
        answeredAsync: false,

        performRun,
        performReset,

        nameSignal: actionNameSignal,
        callSourceSignal: actionCallSourceSignal,

        childActionWeakSet,
        childActionWeakMap,
      };
      setActionPrivateProperties(action, privateProperties);
    }

    return action;
  };

  rootAction = createActionCore(rootOptions);
  actionWeakMap.set(callback, rootAction);
  const { dependencies } = rootOptions;
  if (dependencies) {
    if (!registerActionDependencies) {
      throw new Error(
        `createAction(${rootAction.name}): "dependencies" lists resources, and no resource was declared`,
      );
    }
    registerActionDependencies(rootAction, dependencies);
  }
  return rootAction;
};

/**
 * Creates an action proxy that automatically updates based on signal changes.
 *
 * @param {Object} action - The base action to proxy
 * @param {Signal} paramsSignal - Signal containing parameters for the action
 * @param {Object} options - Configuration options
 * @param {boolean} options.inheritData - Whether a new target action starts with the previous target's value
 *   and error, instead of nothing. Defaults to what the action declares (createAction).
 *   When true, the facade stays on the latest known data: `action.dataSignal.value` only changes when a
 *   new action completes, not when it starts loading. Code that needs to distinguish loading state can still
 *   check `action.runningState`, while code that just reads `action.data` always sees the most recent
 *   available data — even while a newer action is in flight.
 *   It also serves "Apply Filters" workflows where parameters change but the action only reruns on an
 *   explicit user trigger: the previous results remain visible until the new action completes.
 * @param {function} options.onChange - Optional callback triggered when the target action changes
 */
const createActionProxyFromSignal = (
  action,
  paramsSignal,
  {
    inheritData = getActionPrivateProperties(action).inheritData,
    onChange,
    syncParams,
    paramsSettlingSignal = NOT_SETTLING_SIGNAL,
  } = {},
) => {
  const actionTargetChangeCallbackSet = new Set();
  const onActionTargetChange = (callback) => {
    actionTargetChangeCallbackSet.add(callback);
    return () => {
      actionTargetChangeCallbackSet.delete(callback);
    };
  };
  const changeCleanupCallbackSet = new Set();
  const triggerTargetChange = (actionTarget, previousTarget, context) => {
    for (const changeCleanupCallback of changeCleanupCallbackSet) {
      changeCleanupCallback();
    }
    changeCleanupCallbackSet.clear();
    for (const callback of actionTargetChangeCallbackSet) {
      const returnValue = callback(actionTarget, previousTarget, context);
      if (typeof returnValue === "function") {
        changeCleanupCallbackSet.add(returnValue);
      }
    }
  };

  let actionTarget = null;
  let currentAction = action;
  let currentActionPrivateProperties = getActionPrivateProperties(action);
  let actionTargetPreviousWeakRef = null;
  // The action the proxy stands for, as a signal: what the proxy shows of it is
  // read through this (see proxySignal), so only a read follows the target.
  const currentActionSignal = signal(action);

  const createTarget = (params) => {
    // `undefined` is "nothing to ask": no answer is coming to replace a stand-in,
    // and that one instance is shared by every binding of the action.
    if (inheritData && params !== undefined) {
      const previousActionTarget = actionTargetPreviousWeakRef?.deref();
      const previousTarget = previousActionTarget || action;
      return action.bindParams(params, {
        standInError: previousTarget.errorSignal.peek(),
        standInValue: previousTarget.valueSignal.peek(),
      });
    }
    return action.bindParams(params);
  };

  let isUpdatingTarget = false;
  const _updateTarget = (context) => {
    if (isUpdatingTarget) {
      // likely syncParams caused the paramsSignal.value to update which
      // calls _updateTarget. But we are already in the middle of an update
      // likely cause by an explicit call to rerun for instance
      // so we want to keep that rerun intent and "ignore" this updateTarget call
      // so we don't end up running the action twice (once because we dispatch change without explicitRunIntent and one for the initial run intent)
      return;
    }
    isUpdatingTarget = true;
    action.debug(`${action}._updateTarget(${stringifyForDisplay(context)})`);
    if (syncParams) {
      syncParams();
    }
    isUpdatingTarget = false;

    const params = paramsSignal.peek();
    const proxyParams = proxyParamsSignal.peek();
    if (params !== proxyParams) {
      proxyParamsSignal.value = params;
    }
    const previousActionTarget = actionTargetPreviousWeakRef?.deref();

    if (params === NO_PARAMS) {
      actionTarget = null;
      currentAction = action;
      currentActionPrivateProperties = getActionPrivateProperties(action);
    } else {
      actionTarget = createTarget(params);
      if (previousActionTarget === actionTarget) {
        return;
      }
      currentAction = actionTarget;
      currentActionPrivateProperties = getActionPrivateProperties(actionTarget);
    }
    currentActionSignal.value = currentAction;

    actionTargetPreviousWeakRef = actionTarget
      ? new WeakRef(actionTarget)
      : null;
    triggerTargetChange(actionTarget, previousActionTarget, context);
  };

  const proxyMethod = (method, { explicitRunIntent } = {}) => {
    return (...args) => {
      /*
       * Ensure the proxy targets the correct action before method execution.
       * This prevents race conditions where external effects run before our
       * internal parameter synchronization effect. Using peek() avoids creating
       * reactive dependencies within this pass-through method.
       */
      _updateTarget({
        changeCause: "method_call",
        changeCauseDetail: method,
        explicitRunIntent,
      });
      return currentAction[method](...args);
    };
  };

  const nameSignal = signal(action.name);
  const callSourceSignal = signal(`[Proxy] ${action.callSource}`);
  const actionProxy = function actionProxyFunction() {
    return actionProxy.rerun();
  };
  Object.defineProperty(actionProxy, "name", {
    configurable: true,
    get() {
      return nameSignal.value;
    },
  });
  Object.defineProperty(actionProxy, "callSource", {
    configurable: true,
    get() {
      return callSourceSignal.value;
    },
  });
  actionWeakMap.set(actionProxy, actionProxy);

  // Following the params subscribes to them, and through them to whatever
  // they read: a component's computed params reading an app-level signal stay
  // reachable from that signal for as long as anything listens to them. So a
  // binding follows its params only while something reads what it says (a
  // mounted component, a run's subscriber), and catches up when read again;
  // unread, every method retargets first (see proxyMethod). A binding asked to
  // act on their changes (onChange: a route action, actionRunEffect) follows
  // them for as long as it exists.
  const followsParamsAlways = Boolean(onChange);
  let readerCount = 0;
  let stopFollowingParams = null;
  const readerWatchOptions = followsParamsAlways
    ? undefined
    : {
        watched: () => {
          readerCount++;
          if (readerCount === 1) {
            const stopMirroringParams = effect(() => {
              proxyParamsSignal.value = paramsSignal.value;
            });
            const stopRetargeting = effect(retargetOnParamsChange);
            stopFollowingParams = () => {
              stopMirroringParams();
              stopRetargeting();
            };
          }
        },
        unwatched: () => {
          readerCount--;
          if (readerCount === 0) {
            stopFollowingParams();
            stopFollowingParams = null;
          }
        },
      };

  // Create our own signal for params that we control completely
  const proxyParamsSignal = signal(paramsSignal.value);
  // What the proxy shows of a signal of the action it stands for: a computed of
  // that signal, through the target — so it follows the target only while
  // something reads it, and catches up when read again. Held by nothing it
  // does not read: a target outliving its proxy (the action's own instance for
  // `undefined`, a binding kept for a primitive, a kept answer) holds no
  // subscription back to the proxy, its params, or the control those come
  // from, once that control is gone.
  const proxySignal = (signalPropertyName) =>
    computed(
      () => currentActionSignal.value[signalPropertyName].value,
      readerWatchOptions,
    );

  // Params bound onto this binding make the action bound to both — these over
  // the ones it follows, as an instance's go over its action's — following the
  // signals of both: what a control does with the action it is given, and
  // actionRunEffect. Kept per params like the action's own bindings, since a
  // control binds its action again at every render.
  const bindingOnProxyWeakMap = createJsValueWeakMap();
  Object.assign(actionProxy, {
    isAction: true,
    isProxy: true,
    callback: undefined,
    params: undefined,
    prerun: proxyMethod("prerun", { explicitRunIntent: true }),
    run: proxyMethod("run", { explicitRunIntent: true }),
    rerun: proxyMethod("rerun", { explicitRunIntent: true }),
    poll: proxyMethod("poll", { explicitRunIntent: true }),
    reset: proxyMethod("reset", { explicitRunIntent: true }),
    abort: proxyMethod("abort", { explicitRunIntent: true }),
    matchAllSelfOrDescendant: proxyMethod("matchAllSelfOrDescendant"),
    getCurrentAction: () => {
      _updateTarget({
        changeCause: "get_current_action",
      });
      return currentAction;
    },
    bindParams: (newParamsOrSignal, options) => {
      const existingBinding = bindingOnProxyWeakMap.get(newParamsOrSignal);
      if (existingBinding) {
        return existingBinding;
      }
      const binding = action.bindParams(
        computed(() =>
          mergeActionParams(
            paramsSignal.value,
            readParamsHandedToBind(newParamsOrSignal),
            action,
          ),
        ),
        options,
      );
      bindingOnProxyWeakMap.set(newParamsOrSignal, binding);
      return binding;
    },
    replaceParams: null, // Will be set below
    toString: () => callSourceSignal.peek(), // peek: see the action's toString
    meta: action.meta,
    debug: action.debug,

    paramsSignal: proxyParamsSignal,
    paramsSettlingSignal,
    isPrerunSignal: proxySignal("isPrerunSignal"),
    runningStateSignal: proxySignal("runningStateSignal"),
    answeredSignal: proxySignal("answeredSignal"),
    errorSignal: proxySignal("errorSignal"),
    valueSignal: proxySignal("valueSignal"),
    dataSignal: proxySignal("dataSignal"),
  });
  // The same, read as plain properties: what the target holds at this moment,
  // read from it — the target keeps these up to date itself.
  const readTargetProperty = (propertyName) => currentAction[propertyName];
  for (const propertyName of [
    "isPrerun",
    "runningState",
    "aborted",
    "completed",
    "answered",
    "error",
    "value",
    "data",
  ]) {
    Object.defineProperty(actionProxy, propertyName, {
      configurable: true,
      enumerable: true,
      get: readTargetProperty.bind(null, propertyName),
    });
  }
  Object.preventExtensions(actionProxy);

  // What the proxy shows of the action it stands for is wired BEFORE the
  // effects below, because those resolve the first target as they are created:
  // a subscriber registered after them misses that first change and reads the
  // placeholders assigned above until a SECOND one happens. A proxy answering
  // `params: undefined` is then taken for a proxy holding no params, and
  // whoever asks it to run on truthy params does nothing (actionRunEffect's
  // onChange). The caller's own callback (onChange)
  // stay below on purpose: they are told about changes, not about the proxy
  // coming into existence.
  onActionTargetChange((actionTarget) => {
    const currentAction = actionTarget || action;
    nameSignal.value = `[Proxy] ${currentAction.name}`;
    callSourceSignal.value = `[Proxy] ${currentAction.callSource}`;
    actionProxy.callback = currentAction.callback;
    actionProxy.params = currentAction.params;
    actionProxy.meta = currentAction.meta;
  });

  proxy_private_props: {
    const proxyPrivateMethod = (method) => {
      return (...args) => currentActionPrivateProperties[method](...args);
    };
    const proxyPrivateProperties = {
      get currentAction() {
        return currentAction;
      },

      performRun: proxyPrivateMethod("performRun"),
      performReset: proxyPrivateMethod("performReset"),
    };
    onActionTargetChange(() => {
      proxyPrivateProperties.childActionWeakSet =
        currentActionPrivateProperties.childActionWeakSet;
    });
    setActionPrivateProperties(actionProxy, proxyPrivateProperties);
  }
  // Watch for changes in the original paramsSignal and update ours
  // (original signal wins over any replaceParams calls)
  const retargetOnParamsChange = () => {
    // eslint-disable-next-line no-unused-expressions
    proxyParamsSignal.value;
    _updateTarget({
      changeCause: "params_signal_change",
    });
  };
  if (followsParamsAlways) {
    weakEffect(
      [paramsSignal, proxyParamsSignal],
      (paramsSignalRef, proxyParamsSignalRef) => {
        const newParams = paramsSignalRef.value;
        proxyParamsSignalRef.value = newParams;
      },
    );
    weakEffect([action], retargetOnParamsChange);
  } else {
    // The first target is resolved now, as following would resolve it: the
    // subscribers wired above read what it says from the start (see
    // onActionTargetChange above). Untracked, as inside the effect that
    // resolves it otherwise: a binding is made during a render, which must
    // not subscribe to what retargeting reads.
    untracked(() => {
      _updateTarget({
        changeCause: "params_signal_change",
      });
    });
  }
  actionProxy.replaceParams = (newParams) => {
    if (currentAction === action) {
      const currentParams = proxyParamsSignal.value;
      const nextParams = mergeActionParams(currentParams, newParams, action);
      if (nextParams === currentParams) {
        return false;
      }
      proxyParamsSignal.value = nextParams;
      return true;
    }
    if (!currentAction.replaceParams(newParams)) {
      return false;
    }
    proxyParamsSignal.value = currentAction.paramsSignal.peek();
    return true;
  };

  if (onChange) {
    onActionTargetChange(
      (actionTarget, actionTargetPrevious, { explicitRunIntent }) => {
        onChange(actionTarget, actionTargetPrevious, { explicitRunIntent });
      },
    );
  }

  return actionProxy;
};

const generateActionCallSource = (name, params) => {
  if (params === NO_PARAMS) {
    return `${name}()`;
  }
  // Use stringifyForDisplay with asFunctionArgs option for the entire args array
  const argsString = stringifyForDisplay([params], 3, 0, {
    asFunctionArgs: true,
  });
  return `${name}${argsString}`;
};

// What params handed to bindParams say at this moment, read as a binding reads
// them (see _bindParams): a signal is its value, and so is each signal a plain
// object holds at its first level. Read inside a computed, it follows them.
const readParamsHandedToBind = (newParamsOrSignal) => {
  if (isSignal(newParamsOrSignal)) {
    return newParamsOrSignal.value;
  }
  if (!isPlainObject(newParamsOrSignal)) {
    return newParamsOrSignal;
  }
  const params = {};
  for (const key of Object.keys(newParamsOrSignal)) {
    const value = newParamsOrSignal[key];
    const valueSignal = isSignal(value)
      ? value
      : value
        ? value[SYMBOL_OBJECT_SIGNAL]
        : undefined;
    params[key] = valueSignal ? valueSignal.value : value;
  }
  return params;
};

const isPlainObject = (obj) => {
  if (typeof obj !== "object" || obj === null) {
    return false;
  }
  let proto = obj;
  while (Object.getPrototypeOf(proto) !== null) {
    proto = Object.getPrototypeOf(proto);
  }
  return (
    Object.getPrototypeOf(obj) === proto || Object.getPrototypeOf(obj) === null
  );
};

// run(), rerun(), prerun() and reset() take options. Params are what makes an
// instance, bound before it is asked (`ACTION.bindParams({ id }).run()`): handed
// to one of these methods, they land among the options and nothing reads them.
const runHandedNonObjectWarnedSet = new Set();
const warnParamsGivenToRun = (action, method, options) => {
  const where = `${action.name}.${method}()`;
  if (!isPlainObject(options)) {
    if (runHandedNonObjectWarnedSet.has(where)) {
      return;
    }
    runHandedNonObjectWarnedSet.add(where);
    console.warn(
      `${where} takes options, not params: ${stringifyForDisplay(options)} is read by nothing. Bind the params first: ${action.name}.bindParams(…).${method}().`,
    );
    return;
  }
  const hints = {};
  for (const key of Object.keys(options)) {
    if (!OPTIONS_RUN_READS.has(key)) {
      hints[key] =
        `${method}() takes options, not params: ${action.name}.bindParams({ ${key} }).${method}().`;
    }
  }
  warnUnknownOptions(where, options, OPTIONS_RUN_READS, hints);
};

// Every state write of a run (start, end, failure, abort, reset), batched. An
// effect those writes wake up that throws must not fail this run, leave it
// RUNNING or stop the update half way (see batchWithEffectErrorsApart). What
// `write` throws (resultToValue, onComplete…) is the run's, and goes on.
const writeActionState = batchWithEffectErrorsApart;

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    abortRunningActions();
  });
}
