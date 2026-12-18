// Reading does not run (docs/actions.md, "Reading an action"): a reader of an
// instance nobody asks for waits for good, and draws its wait — nothing under
// <Loading>, its own placeholder under `loading: true` — with no request and no
// message. Said in dev once the wait has lasted long enough to be nobody's:
// a run somebody starts moves the instance out of IDLE well before.
//
// A `loading: true` reader that never draws its wait looks the same from here
// as one that draws it for good, so it is not skipped: the message names
// useActionStatus, the reader that looks at the instance without waiting.

import { getActionPrivateProperties } from "./action_private_properties.js";
import { IDLE } from "./action_run_states.js";

const NOBODY_RUNS_DELAY = 2_000;
const watchedInstanceWeakSet = new WeakSet();

export const warnWhenNobodyRunsIt = (action, instance) => {
  if (watchedInstanceWeakSet.has(instance)) {
    return;
  }
  watchedInstanceWeakSet.add(instance);
  setTimeout(() => {
    if (instance.runningStateSignal.peek() !== IDLE) {
      return;
    }
    if (action.paramsSignal.peek() === undefined) {
      return;
    }
    // A binding gone to other params reads another instance, which says it
    // for itself.
    const read = action.isProxy
      ? getActionPrivateProperties(action).currentAction
      : action;
    if (read !== instance) {
      return;
    }
    console.warn(
      `useAsyncData waits on ${instance} and nothing runs it, so its wait is drawn for good. Reading does not run: start it before it is read (a routeAction, a <Button action>, a prerun), or say this reader owns it with useAsyncData(…, { run: true }). A reader that only looks at what another may have asked for, and draws no wait, reads useActionStatus(…).data, which never waits (docs/actions.md, "Reading an action").`,
    );
  }, NOBODY_RUNS_DELAY);
};
