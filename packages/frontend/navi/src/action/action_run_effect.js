import { computed, effect } from "@preact/signals";

import { stringifyForDisplay } from "../utils/stringify_for_display.js";
import { addActionAsker, callOffUnlessAsked } from "./action_askers.js";
import { getActionPrivateProperties } from "./action_private_properties.js";
import { RUNNING } from "./action_run_states.js";
import { createAction } from "./actions.js";
import { isCode } from "./is_code.js";
import { runUnwatched } from "./run_unwatched.js";

const askerByBindingWeakMap = new WeakMap();
// Code, once answered, for the life of the document: the module stays in the
// document's module map whatever happens to the action, so holding what the
// action made of it costs nothing more.
const codeInstanceSet = new Set();

/**
 * Reactively runs an action whenever the params derived from signals change.
 *
 * @param {object | Function} action - The action to run, or a function made into one.
 * @param {Function} deriveActionParamsFromSignals - A function that reads signals and returns
 *   the params to pass to the action. It is re-evaluated automatically whenever a signal it
 *   read changes. Return any falsy value — `false`, `null`, `undefined`, and so
 *   `0` and `""` too — to skip running the action: params the action runs with
 *   are an object, or a value that is not falsy.
 * @param {object} [options]
 * @param {number} [options.debounce] - When set, the action is only run once the derived params
 *   have been stable for this many milliseconds. Useful to avoid firing a backend call on every
 *   keystroke: set `debounce: 500` and the request is sent only after the user stops interacting
 *   with the filters for 500 ms. During that delay the action still holds the previous answer;
 *   `action.paramsSettlingSignal` is what says a newer one is coming, and
 *   `useAsyncData(action, { loading: true })` reads it. The run follows where
 *   the params settle, never a value they only passed through: params back
 *   where they started before the delay elapses run nothing.
 *
 *   Example — auto-refresh a result list while the user tweaks filters:
 *   ```js
 *   actionRunEffect(searchAction, () => ({
 *     query: querySignal.value,
 *     page: pageSignal.value,
 *   }), { debounce: 500 });
 *   ```
 *   The action will not fire while the user is actively changing filters; it fires once
 *   they pause for half a second.
 * @param {boolean} [options.inheritData] - whether the previous params' answer stands in until
 *   the next one lands. By default what the action declares (see `inheritData` on createAction).
 * @returns {object} the instance bound to the derived params: the one to read
 *   (`useAsyncData`), since the answer lands there and never on `action` itself.
 *   An answer that is code (an `import()`, see docs/dynamic_import.md) is held
 *   for the life of the document: the callback runs once, unless it fails.
 */
// The run is not awaited here, and a rejection nobody waits for is an unhandled
// one — in dev, an error overlay thrown over a page that is already saying what
// went wrong. Nothing is lost by dropping it: the failure is held by the action
// itself, and whoever reads it (useAsyncData, <Button action>) is what shows it.
export const actionRunEffect = (
  action,
  deriveActionParamsFromSignals,
  { debounce, ...options } = {},
) => {
  if (typeof action === "function") {
    action = createAction(action);
  }
  const actionParamsSignal = computed(() => {
    const params = deriveActionParamsFromSignals();
    action.debug(
      `Derived params for action "${action}": ${stringifyForDisplay(params)}`,
    );
    if (!params) {
      // normalize falsy values to undefined so that any falsy value ends up in the same state of "don't run the action"
      return undefined;
    }
    if (params && typeof params.then === "function") {
      {
        console.warn(
          `actionRunEffect second arg is returning a promise. This is not supported, the function should be sync and return params to give to the action`,
        );
      }
    }
    return params;
  });
  // Whether the getter asks for a run is read off what it returned, never off
  // the instances it moves between: an action handed here holding params of
  // its own (an instance, a binding) keeps them when the getter returns
  // nothing — and nothing must still run nothing; an instance reset under the
  // effect (a same-resource DELETE) reads as never run — and the next params
  // the getter asks for must still run.
  let asking = Boolean(actionParamsSignal.peek());
  const actionRunnedByThisEffect = action.bindParams(actionParamsSignal, {
    debounce,
    onChange: (actionTarget, actionTargetPrevious, { explicitRunIntent }) => {
      const askingBefore = asking;
      asking = Boolean(actionParamsSignal.peek());
      if (explicitRunIntent) {
        // The caller already issued an explicit run/rerun/prerun/reset/abort —
        // don't attempt to also auto-run from the params change to avoid double-runs.
        action.debug(
          `"${actionTarget}": explicit run intent detected -> skipping auto-run from params change`,
        );
        return;
      }
      if (!actionTargetPrevious && actionTarget) {
        // first run
        if (!asking) {
          // falsy params, don't run
          return;
        }
        runUnwatched(() =>
          actionTarget.run({ reason: "truthy params first run" }),
        );
        return;
      }

      if (actionTargetPrevious && actionTarget) {
        // params changed
        if (!asking) {
          // falsy params, don't run; the instance is shared by params, and
          // something else may still ask for it (see action_askers.js)
          callOffUnlessAsked(actionTargetPrevious, "abortOnFalsyParams");
          return;
        }
        if (!askingBefore) {
          // coming from falsy-params state: action may already be cached, avoid unnecessary rerun
          runUnwatched(() =>
            actionTarget.run({ reason: "params restored from falsy state" }),
          );
        } else if (
          getActionPrivateProperties(actionTarget).keepsAnswers ||
          actionTarget.isPrerunSignal.peek() ||
          actionTarget.runningStateSignal.peek() === RUNNING
        ) {
          // An answer older than its `keep` is asked again by this run, drawn
          // meanwhile (or reset by the lookup, under `standIn: false`); any
          // other is still good, and a prerun still out is joined rather than
          // asked again. So is an answer only a prerun asked for, kept or not:
          // asked ahead for this very arrival (a <RouteTravel prefetch>
          // neighbour), nothing has read it yet, and the run promotes it. And
          // so is a run already out for these params — another binding asked
          // them first: asked again, it would be called off and sent a second
          // time.
          runUnwatched(() => actionTarget.run({ reason: "params modified" }));
        } else {
          runUnwatched(() => actionTarget.rerun({ reason: "params modified" }));
        }
      }
    },
    ...options,
  });
  // Held from the moment it answers: once the getter asks nothing, the binding
  // holds its instance weakly, and a collection would run the callback again
  // when it asks again — for an import, a wait drawn while the module map
  // answers, and whatever the callback does besides importing done twice.
  effect(() => {
    if (!isCode(actionRunnedByThisEffect.valueSignal.value)) {
      return;
    }
    codeInstanceSet.add(
      getActionPrivateProperties(actionRunnedByThisEffect).currentAction,
    );
  });
  // Held by the binding, as long as it lives: askers are held weakly.
  askerByBindingWeakMap.set(
    actionRunnedByThisEffect,
    addActionAsker(() => (asking ? actionRunnedByThisEffect : null)),
  );
  if (asking) {
    runUnwatched(() =>
      actionRunnedByThisEffect.run({ reason: "initial truthy params" }),
    );
  }
  return actionRunnedByThisEffect;
};
