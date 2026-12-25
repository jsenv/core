/**
 * What a gesture changes in a closed picker is sent at once.
 *
 * A picker's `action` waits for its popup to close: what is done in there is
 * one answer, given when the person is done. A change made while the popup is
 * closed — the clear cross, a chip's cross, a paste, a cut, a value proposed
 * from beside it (`--navi-update`), a file chosen — has no close coming, so
 * nothing would ever send it: the value moves on screen and the record behind
 * it stays. Each of those gestures hands its write to this; a failing action
 * puts the value back (resetOnError), as it does after a close.
 *
 * Called by gestures only. A value set without one — a bound signal followed, a
 * cancel or a failure rolled back — is the picker being told, not asked, which
 * is why this is not a reaction to every value set on a closed picker.
 *
 * The action is requested the way the close requests it, not through
 * `--navi-send`: a send also answers the surface around the control (a slide
 * moves on, an open dialog closes — see resolveAfterSend in commands.js), and a
 * cross pressed on a picker in a dialog is not the dialog being answered.
 *
 * A `command` beside the picker's `action` says what that action leads to, so
 * it runs once the action succeeded, and not at all when it is refused, fails
 * or is aborted — the rule a `<Button action command>` follows, and the one the
 * close follows (see onClosed in picker_custom.jsx). The write is handed in
 * rather than made before this is called because the command fires from the
 * write (see the command trigger in ui_state_controller.js): it is held there,
 * aimed at the gesture, and run once the action answered.
 */

import { findControlHost, findControlRoot } from "../control_dom.js";
import {
  dispatchRequestAction,
  runWhenActionSucceeded,
  watchActionCompletion,
} from "../rules/control_action.js";
import { compareTwoJsValues } from "../../utils/compare_two_js_values.js";

export const sendClosedPickerChange = (
  element,
  { event, name, requester, change },
) => {
  const controlHost = findControlHost(element) || element;
  const controlRoot = findControlRoot(controlHost);
  if (!controlRoot || controlRoot.getAttribute("navi-control") !== "picker") {
    change();
    return;
  }
  const controller = controlHost.__uiStateController__;
  if (!controller.props.action) {
    // Nothing to send, nothing for a command to wait for: it goes with the
    // change, as a field's does.
    change();
    return;
  }
  if (controlRoot.getAttribute("aria-expanded") === "true") {
    // Part of the answer the close will send: the command waits for the
    // action that close starts.
    changeHoldingCommand(controller, change);
    return;
  }
  // A picker that picks nothing (`type="confirm"`, a menu of actions) holds no
  // value its action would be sending: that action is the yes of its popup,
  // and a paste landing on the trigger must not say it, nor what follows it.
  if (controller.props.picksNothing) {
    changeHoldingCommand(controller, change);
    return;
  }
  // A source with an action of its own made the request already: `<Button
  // action={remove} command="--navi-clear">` runs the removal, and the command
  // that follows only brings the picker in line with it. Sending the picker's
  // action on top would ask twice — and the removal having succeeded, what
  // follows it may go with the change.
  if (requester?.__uiStateController__?.props.action) {
    change();
    return;
  }
  const uiStateBefore = controller.uiState;
  const runCommand = changeHoldingCommand(controller, change);
  if (compareTwoJsValues(controller.uiState, uiStateBefore)) {
    if (controller.actionInFlight) {
      // On its way already (optimistic), with its command behind it.
      return;
    }
    // Accepted already: nothing to send, nothing for the command to wait for.
    // A value whose action failed is still an edit, and goes again.
    if (!controller.holdsEdit()) {
      runCommand?.();
      return;
    }
  }
  // `requester`: the source of a command may have claimed the press to send
  // this very change (see isAimedAtSelfInteractionsBelow).
  const completion = watchActionCompletion(controlHost, () =>
    dispatchRequestAction(controlHost, { event, name, requester }),
  );
  if (runCommand) {
    runWhenActionSucceeded(completion, runCommand);
  }
};

// The command the write fires, handed over rather than run (see
// commandDeferral in ui_state_controller.js); null when it fired none.
const changeHoldingCommand = (controller, change) => {
  let heldCommand = null;
  controller.commandDeferral = (runCommand) => {
    heldCommand = runCommand;
  };
  try {
    change();
  } finally {
    controller.commandDeferral = null;
  }
  return heldCommand;
};
