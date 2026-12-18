/**
 * Interaction gate: decides whether a user interaction is allowed to proceed
 * based solely on the control's interactivity state (disabled / read-only / busy).
 *
 * Does NOT know about actions or validity — those are handled separately:
 * - Action dispatch + validity: `control_action.js` / `dispatchRequestAction`
 * - Validity checking: `control_validation.js`
 *
 * Each UI state controller gets its own instance, `controller.rules.interaction`
 * (created by `createControlInteraction`), beside `controller.rules.validation`.
 *
 * Flow:
 *   user interaction
 *   → dispatchRequestInteraction
 *   → "navi_request_interaction" event
 *   → onRequestInteraction
 *       → check disabled / read-only / busy (via controller.rules.interaction)
 *         against the interaction's `intent` ("write" by default, "read" for one
 *         that only shows what is already there, "close" for one leaving a popup
 *         — see READONLY_CONSTRAINT)
 *       → if blocked  → prevented()
 *       → if allowed  → allowed()
 *         → (in allowed callback) setUIState(value)
 *         → (in allowed callback) dispatchRequestAction(element, { action, event })
 */

import { dispatchInternalCustomEvent } from "@jsenv/dom";

import { findControlHost } from "../control_dom.js";
import { isAimedAtSelfInteractionsBelow } from "../self_interactions.js";
import { preventClickToExpand } from "./click_to_expand.js";
import { getConstraintMessage } from "./constraint_message.js";
import { createOpenToken } from "./control_callout.js";
import { busyAbortMessage } from "./interaction/busy_abort_message.js";
import {
  BUSY_CONSTRAINT,
  abortControlRun,
} from "./interaction/busy_constraint.js";
import { DISABLED_CONSTRAINT } from "./interaction/disabled_constraint.js";
import { READONLY_CONSTRAINT } from "./interaction/readonly_constraint.js";

const INTERACTION_TOKEN = createOpenToken();

const INTERACTION_CONSTRAINT_SET = new Set([
  DISABLED_CONSTRAINT,
  BUSY_CONSTRAINT,
  READONLY_CONSTRAINT,
]);

/**
 * Per-controller interactivity state manager.
 * Checks whether the control is currently interactive (not disabled/readonly/busy).
 * Shows a callout when interaction is blocked.
 * Knows nothing about validity or actions.
 *
 * @param {object} controller - The UI state controller.
 * @param {object} callout    - Shared callout manager from `controller.rules.callout`.
 */
export const createControlInteraction = (
  controller,
  { callout, debugInteraction },
) => {
  let interactionFailedConstraintInfo = null;
  let failingManagedInteraction = null;
  // The title this rule put on the element, if any (see checkInteractivity).
  let titleWritten = null;
  // The constraint this control last refused a press with, while that refusal
  // is on screen — what refreshReport has to take back once it stops holding.
  let reportedConstraint = null;

  const checkInteractivity = ({ event, intent = "write" } = {}) => {
    interactionFailedConstraintInfo = null;
    for (const constraint of INTERACTION_CONSTRAINT_SET) {
      const checkResult = constraint.check(controller, { intent });
      if (!checkResult) {
        continue;
      }
      const constraintInfo =
        typeof checkResult === "string"
          ? { message: checkResult }
          : checkResult;
      interactionFailedConstraintInfo = {
        name: constraint.name,
        constraint,
        ...constraintInfo,
      };
      break;
    }
    // Check managed controls — a non-interactable child blocks the parent,
    // UNLESS the child's failing constraint has `ignoredByParents: true`
    // (e.g. a disabled child inside a group should not prevent the group from acting).
    // Only the children that are reachable alongside the parent take part: a
    // picker's popup content is excluded, see getInteractionBlockingControls.
    failingManagedInteraction = null;
    if (!interactionFailedConstraintInfo) {
      for (const mc of controller.getInteractionBlockingControls()) {
        const mci = mc.rules.interaction;
        if (!mci) {
          continue;
        }
        const canInteract = mci.checkInteractivity({ event, intent });
        if (canInteract) {
          continue;
        }
        const failedInfo = mci.interactionFailedConstraintInfo;
        if (failedInfo?.ignoredByParents) {
          continue;
        }
        failingManagedInteraction = mci;
        break;
      }
    }

    // Keep title attribute in sync for accessibility.
    // Only off a check that asked the general question: a title is read
    // whenever a pointer rests on the element, so it says what is true of the
    // control as a whole. A check made for an interaction that only reads (a
    // read-only picker asked to open its popup) answers about that one
    // interaction — writing the title from it would take away the "read-only"
    // the first time someone opened the popup.
    const titleLess = !controller.controlHostProps?.title;
    if (intent === "write" && titleLess) {
      const element = controller.ref.current;
      if (element) {
        if (interactionFailedConstraintInfo) {
          // Only what stays true: a title is written once and read whenever the
          // pointer rests on the element, so a constraint that comes and goes
          // on its own (busy, see its own `transient`) would leave it telling a
          // story that ended — "this action is in progress" over a button that
          // has been idle for minutes. Those say what they have to say through
          // the callout, live, while it lasts.
          if (!interactionFailedConstraintInfo.constraint?.transient) {
            // The same message the callout would show, not the generated one:
            // a control that says why in its own words (readOnlyMessage and
            // friends) says it wherever the reason is read.
            const { message } = getConstraintMessage(
              controller,
              interactionFailedConstraintInfo.constraint,
              interactionFailedConstraintInfo.message,
              {},
            );
            element.setAttribute("title", message);
            // Remembered so it can be taken back below.
            titleWritten = message;
          }
        } else if (titleWritten !== null) {
          // Only what this rule wrote, and only if nothing has changed it since
          // — a title from validation (which owns its own, see
          // control_validation.js) or from anywhere else is not ours to remove.
          if (element.getAttribute("title") === titleWritten) {
            element.removeAttribute("title");
          }
          titleWritten = null;
        }
      }
    }

    const canInteract =
      !interactionFailedConstraintInfo && !failingManagedInteraction;
    // When the control can be interacted with, remove the interaction token
    // so the callout closes if no other tokens (e.g. validation) are active.
    if (canInteract) {
      callout.removeOpenToken(INTERACTION_TOKEN, event);
      reportedConstraint = null;
    }
    return canInteract;
  };

  // What this rule says out loud is a LIVE reading, and nothing else comes back
  // to correct it: busy stops being true on its own (see BUSY_CONSTRAINT's
  // `transient`), and read-only inherited from a group goes with the run that
  // set it. Read again whenever the control's interactivity moves, so a refusal
  // is taken back once what it says stops being true — a callout left open over
  // a control it no longer describes also sits on top of it and swallows the
  // next press.
  //
  // Only when something WAS said: reading a control that has refused nothing
  // would start writing titles nobody asked for.
  const refreshReport = (event) => {
    const constraintReported = reportedConstraint;
    if (!constraintReported && titleWritten === null) {
      return;
    }
    checkInteractivity({ event });
    if (!reportedConstraint) {
      return;
    }
    if (interactionFailedConstraintInfo?.constraint === constraintReported) {
      return;
    }
    // Held still, but by something else — and the press that was answered is
    // long over, so it is taken back rather than answered a second time.
    callout.removeOpenToken(INTERACTION_TOKEN, event);
    reportedConstraint = null;
  };

  const reportInteractivity = ({ event } = {}) => {
    if (failingManagedInteraction) {
      // Report on the specific child that is blocking, not the parent.
      failingManagedInteraction.reportInteractivity({ event });
      return;
    }
    const constraint = interactionFailedConstraintInfo.constraint;
    if (reportedConstraint === constraint) {
      // Pressed again while it still says why it refuses: that press is "got
      // it", not a question — the explanation goes rather than being repeated
      // (the press lands on the callout's own anchor, so it is no press outside
      // and nothing else would take it down).
      debugInteraction(
        event,
        `reportInteractivity (${interactionFailedConstraintInfo.name}) pressed again, dismiss`,
      );
      callout.removeOpenToken(INTERACTION_TOKEN, event);
      reportedConstraint = null;
      return;
    }
    reportedConstraint = constraint;
    debugInteraction(
      event,
      `reportInteractivity (${interactionFailedConstraintInfo.name})`,
    );
    let { message } = getConstraintMessage(
      controller,
      interactionFailedConstraintInfo.constraint,
      interactionFailedConstraintInfo.message,
      {},
    );
    if (interactionFailedConstraintInfo.abortable) {
      message = busyAbortMessage(message, () => {
        abortControlRun(controller, "called off from the busy control");
      });
    }
    callout.addOpenToken(INTERACTION_TOKEN, {
      message,
      status: interactionFailedConstraintInfo.status,
      anchorElement: interactionFailedConstraintInfo.target,
      event,
      skipFocus: true,
      // A refusal explains the press that just happened: once the page moves
      // on, so does the explanation.
      closeByScroll: true,
      // Dismissed (press outside, scroll): nothing is on screen anymore, and
      // the next press is a question again.
      onClose: () => {
        reportedConstraint = null;
      },
    });
  };

  const controlInteraction = {
    checkInteractivity,
    reportInteractivity,
    refreshReport,
  };
  Object.defineProperty(controlInteraction, "interactionFailedConstraintInfo", {
    get: () => interactionFailedConstraintInfo,
  });
  Object.defineProperty(controlInteraction, "failingManagedInteraction", {
    get: () => failingManagedInteraction,
  });
  return controlInteraction;
};

export const dispatchRequestInteraction = (
  element,
  {
    event,
    name = "",
    requester,
    prevented,
    allowed,
    always,
    ...detailRest
  } = {},
) => {
  const controlHost = findControlHost(element) || element;
  return dispatchInternalCustomEvent(controlHost, "navi_request_interaction", {
    event,
    name,
    requester,
    prevented,
    allowed,
    always,
    ...detailRest,
  });
};

/**
 * Whether the control `element` belongs to lets an interaction of this intent
 * through, asked ahead of the event the gate will judge, and silently: nothing
 * is reported, nothing runs. For what a press is about to lead to (see
 * announceOpeningPress in commands.js) — the press itself is not that event: a
 * drag source cancels a `pointerdown` whose click still comes and opens.
 *
 * @param {Element} element
 * @param {{ intent: "read" | "write" }} options
 * @returns {boolean}
 */
export const allowsInteraction = (element, { intent }) => {
  const controlHost = findControlHost(element) || element;
  const ci = controlHost.__uiStateController__?.rules.interaction;
  if (!ci) {
    return true;
  }
  return ci.checkInteractivity({ intent });
};

export const onRequestInteraction = (
  requestInteractionCustomEvent,
  { debugInteraction },
) => {
  const {
    event,
    name,
    // What this interaction would do to the control: write it, or only read it.
    // Everything writes unless it says otherwise — an interaction that merely
    // shows what is already there (opening a picker's popup) says "read", and
    // that is what a control held read-only can still let through. Closing that
    // popup says "close", which no state of the control refuses (see
    // READONLY_CONSTRAINT).
    intent = "write",
    bypassInteractivity = false,
    // navi continuing a gesture on its own rather than a user asking for
    // something: the decision still applies, the explanation does not (see
    // below).
    automatic = false,
    // Who asked, when the control is not answering the gesture on its own —
    // the source of a command (see the self-interactions step-back below).
    requester,
    prevented,
    allowed,
    always,
  } = requestInteractionCustomEvent.detail;

  const onPrevented = (reason) => {
    debugInteraction(event, `"${name}" prevented (${reason})`);
    requestInteractionCustomEvent.preventDefault();
    prevented?.();
    always?.();
  };

  // Not for an automatic follow-up: it continues a press the part's own gate
  // already took, and the key that started it was prevented by whoever
  // answered it — a field driving a list keeping its Enter, a radio keeping
  // Enter from submitting its form. Read here, that says "handled", not "not
  // for this control": Enter on an item would check it and never run the
  // group's action.
  if (event.defaultPrevented && !automatic) {
    onPrevented("event.defaultPrevented");
    return false;
  }

  if (POINTER_DOWN_TYPE_SET.has(event.type) && event.button !== 0) {
    onPrevented(`non-primary mouse button (${event.button})`);
    return false;
  }

  const currentTarget = requestInteractionCustomEvent.currentTarget;
  const controlHost = findControlHost(currentTarget) || currentTarget;

  // Aimed at something else that lives in this control's box: a chip's cross, an
  // eye, a diskette, claiming the press for itself (see self_interactions.js).
  // The press is that element's alone, and stepping back here — rather than
  // stopping the propagation over there — is what leaves the event whole for
  // everything that is not a navi interaction. Stepping back, not refusing: the
  // reaction never happened, so its `prevented`/`always` (an
  // `e.preventDefault()`, for most of them) have nothing to undo and would take
  // the press from the affordance itself.
  // Unless that element is the one asking: what it took the press to decide is
  // arriving here, and it is this control's to answer.
  if (isAimedAtSelfInteractionsBelow(event, controlHost, requester)) {
    debugInteraction(
      event,
      `"${name}" is for a self-interactions element below`,
    );
    requestInteractionCustomEvent.preventDefault();
    return false;
  }

  const controller = controlHost.__uiStateController__;

  if (controller && !bypassInteractivity) {
    const ci = controller?.rules.interaction;
    if (ci) {
      const canInteract = ci.checkInteractivity({ event, intent });
      if (!canInteract) {
        const failedInfo =
          ci.interactionFailedConstraintInfo ??
          ci.failingManagedInteraction?.interactionFailedConstraintInfo;
        const reason = failedInfo
          ? `failing interaction constraint "${failedInfo.name}"`
          : "not interactable";
        // A refusal is explained to whoever asked, and an automatic follow-up
        // has nobody waiting for one: a group whose action a part just asked
        // for is busy running exactly that (see auto_group_action in
        // control_hooks.jsx), so the follow-up is turned down — which is what
        // keeps the action from running twice — while the press that started
        // it went through. Saying "this element is busy" there answers an
        // accepted press with a refusal.
        if (!automatic) {
          ci.reportInteractivity({ event });
        }
        onPrevented(reason);
        return false;
      }
    }
  }

  debugInteraction(event, `"${name}" allowed`);
  allowed?.();
  always?.();
  // The click served this control; it must not serve a second time whatever
  // unfolds around it (see click_to_expand.js).
  preventClickToExpand(controlHost, event);
  return true;
};

const POINTER_DOWN_TYPE_SET = new Set(["pointerdown", "mousedown", "click"]);
