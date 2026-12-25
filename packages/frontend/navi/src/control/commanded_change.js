/**
 * What a `--navi-update` or a `--navi-clear` changes in a control is sent, when
 * that control has an `action`.
 *
 * A field sends it by itself: the command makes it dispatch an `input`, and
 * that is what its action answers. One whose action waits for it to be left
 * (`actionEvent="change"`) is told so when nobody is in it to leave it.
 *
 * Two kinds of control hear no such event:
 * - a picker, whose action waits for a close (see picker_closed_change.js);
 * - a control whose action is set off by what the person does in it, which the
 *   command goes past: a group by a press on one of its parts, a wheel by its
 *   settling. Those carry `sendsCommandedChange`, and are sent from here.
 *
 * Called by the commands only. Every other value put on such a control (a group
 * placing its children, a signal followed, a reset) is the control being told,
 * not asked.
 *
 * Returns null, or while the action it started is running, what to hand a
 * callback to for it to run once that action succeeded.
 */

import { chainEvent } from "@jsenv/dom";

import { findControlHost } from "./control_dom.js";
import { sendClosedPickerChange } from "./picker/picker_closed_change.js";
import {
  dispatchRequestAction,
  runWhenActionSucceeded,
  watchActionCompletion,
} from "./rules/control_action.js";
import { compareTwoJsValues } from "../utils/compare_two_js_values.js";

export const sendCommandedChange = (
  element,
  { event, name, requester, change },
) => {
  const controlHost = findControlHost(element) || element;
  const controller = controlHost.__uiStateController__;
  if (controller && isUnattendedFieldSentOnceLeft(controller, controlHost)) {
    const uiStateBefore = controller.uiState;
    change();
    if (!compareTwoJsValues(controller.uiState, uiStateBefore)) {
      controlHost.dispatchEvent(
        chainEvent(new Event("change", { bubbles: true }), event),
      );
    }
    return null;
  }
  if (!controller?.sendsCommandedChange) {
    sendClosedPickerChange(element, { event, name, requester, change });
    return null;
  }
  const uiStateBefore = controller.uiState;
  change();
  if (
    !someActionAnswers(controller) ||
    compareTwoJsValues(controller.uiState, uiStateBefore)
  ) {
    return null;
  }
  const requesterController = requester?.__uiStateController__;
  if (requesterController?.parentUIStateController === controller) {
    // A button standing in the group is one of its parts: the end of its press
    // runs the group's action already (auto_group_action in control_hooks.jsx).
    return null;
  }
  // The group's command, left waiting for the action by the change just made.
  const runCommand = controller.takeCommandAwaitingAction?.(event);
  if (requesterController?.props.action) {
    // `<Button action={remove} command="--navi-clear">`: the removal is the
    // request, and it succeeded; the command only brings the control in line.
    runCommand?.();
    return null;
  }
  const completion = watchActionCompletion(controlHost, () =>
    dispatchRequestAction(controlHost, { event, name, requester }),
  );
  let onSent = null;
  runWhenActionSucceeded(completion, () => {
    runCommand?.();
    onSent?.();
  });
  if (!completion.isRunning) {
    return null;
  }
  return (callback) => {
    onSent = callback;
  };
};

// With the focus in the field, leaving it sends what the command put there.
const isUnattendedFieldSentOnceLeft = (controller, controlHost) => {
  const { controlType, props } = controller;
  return (
    (controlType === "input" || controlType === "select") &&
    Boolean(props.action) &&
    props.actionEvent === "change" &&
    controlHost !== document.activeElement
  );
};

// Its own action, or the one of the group it is a part of, which the end of its
// own run sets off: a wheel in a time, a time in a range.
const someActionAnswers = (controller) => {
  if (controller.props.action) {
    return true;
  }
  const parentController = controller.parentUIStateController;
  return Boolean(
    parentController?.sendsCommandedChange &&
    someActionAnswers(parentController),
  );
};
