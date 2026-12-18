import { useRef } from "preact/hooks";

import { createAction } from "./actions.js";

// The action bound to the signal, without reading it: the caller is not
// re-rendered by the params (a control, a <details>). `verb` is what a plain
// function's action says it does to the server, which puts it under the network
// policy (docs/network_policy.md); an action object says it itself (meta.verb).
// Without an action, an action that does nothing stands in — or, with
// `placeholder: false`, null: for a caller making that stand-in only once it
// has something to run (createPlaceholderAction), which most never do.
export const useAction = (
  action,
  paramsSignal,
  { verb, placeholder = true } = {},
) => {
  return useBoundAction(action, paramsSignal, verb, placeholder);
};

// Not bound to the params signal: nothing reads what a placeholder runs with,
// and a proxy following the signal would retarget (a new child action for each
// new value) at every change — for every button of a form, at every change of
// any of its fields. One per caller, never shared: what a run does to it (its
// running state, an abort) is that caller's.
export const createPlaceholderAction = () => {
  return createAction(() => {}, { params: undefined });
};

const useBoundAction = (action, actionParamsSignal, verb, placeholder) => {
  // The cache gives an inline function a stable action identity across renders.
  // That identity is only wanted while `action` stays the same kind
  // (function to function); when the kind changes — none ↔ function ↔ action
  // object — each branch clears the other kind's refs so the control picks up
  // its new role instead of the action it was born with.
  const noopActionRef = useRef();
  const actionFromFunctionRef = useRef();
  const actionCallbackRef = useRef();

  if (!action) {
    actionFromFunctionRef.current = undefined;
    actionCallbackRef.current = undefined;
    if (!placeholder) {
      return null;
    }
    const existingNoopAction = noopActionRef.current;
    if (existingNoopAction) {
      return existingNoopAction;
    }
    const noopAction = createPlaceholderAction();
    noopActionRef.current = noopAction;
    return noopAction;
  }
  const isFunction = typeof action === "function";
  if (!isFunction) {
    throw new TypeError(
      `useBoundAction expects an action function or an action object, got: ${action}`,
    );
  }
  if (isFunctionButNotAnActionFunction(action)) {
    actionCallbackRef.current = action;
    const existingAction = actionFromFunctionRef.current;
    if (existingAction) {
      return existingAction;
    }
    const actionFromFunction = createAction(
      (...args) => {
        return actionCallbackRef.current?.(...args);
      },
      {
        name: action.name,
        // We don't want to give empty params by default
        // we want to give undefined for regular functions
        params: undefined,
        meta: verb === undefined ? undefined : { verb },
      },
    );
    if (!actionParamsSignal) {
      actionFromFunctionRef.current = actionFromFunction;
      return actionFromFunction;
    }
    const actionBoundToParams =
      actionFromFunction.bindParams(actionParamsSignal);
    actionFromFunctionRef.current = actionBoundToParams;
    return actionBoundToParams;
  }
  actionFromFunctionRef.current = undefined;
  actionCallbackRef.current = undefined;
  if (actionParamsSignal) {
    return action.bindParams(actionParamsSignal);
  }
  return action;
};

const isFunctionButNotAnActionFunction = (action) => {
  return typeof action === "function" && !action.isAction;
};
