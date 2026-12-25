/**
 * Core hooks for wiring navi field components to the action/validation system.
 *
 * Why this exists instead of using native events directly:
 *
 * 1. Preact maps `onChange` to the native `change` event, not `input`. For text inputs
 *    this means the handler fires only on blur, not on every keystroke. All navi fields
 *    use `onInput` internally and route through `dispatchRequestAction` so the behavior
 *    is consistent regardless of input type.
 *
 * 2. A typed field (text, number…) can opt into debounce with `actionDebounce`
 *    (ms). The input effect it installs (input_effect.js) handles the timing
 *    centrally rather than each component managing its own. A checkbox, a radio
 *    and a picker answer once per gesture and do not read it.
 */
import {
  chainEvent,
  findFocusDelegateTarget,
  getElementSignature,
  getKeyboardEventDefaultAction,
  suppressClickAfterGesture,
} from "@jsenv/dom";
import { computed, signal } from "@preact/signals";
import {
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";

import { RUNNING } from "@jsenv/navi/src/action/action_run_states.js";
import {
  createPlaceholderAction,
  useAction,
} from "@jsenv/navi/src/action/use_action.js";
import {
  isNetworkPolicyError,
  isWriteAction,
  isWriteVerb,
  useNetworkPolicyReason,
} from "@jsenv/navi/src/action/network_policy.js";
import { useExecuteAction } from "@jsenv/navi/src/action/use_execute_action.js";
import { isMatchingFocusVisible } from "@jsenv/navi/src/box/pseudo_styles.js";
import { useComposeElementRef } from "@jsenv/navi/src/box/ref_composition/use_element_ref.js";
import {
  dispatchRequestAction,
  runWhenActionSucceeded,
  tryActionAfterInteractionAllowed,
  watchActionCompletion,
} from "@jsenv/navi/src/control/rules/control_action.js";
import {
  dispatchRequestInteraction,
  onRequestInteraction,
} from "@jsenv/navi/src/control/rules/control_interaction.js";
import {
  isDebugNoop,
  useDebugAction,
  useDebugCommand,
  useDebugFocus,
  useDebugInteraction,
  useDebugUIState,
} from "@jsenv/navi/src/navi_debug.jsx";
import { pressOpensElsewhere } from "@jsenv/navi/src/nav/browser_integration/link_elsewhere.js";
import { compareTwoJsValues } from "@jsenv/navi/src/utils/compare_two_js_values.js";
import { stringifyForDisplay } from "@jsenv/navi/src/utils/stringify_for_display.js";
import { useAutoFocus } from "@jsenv/navi/src/utils/focus/use_auto_focus.js";
import { useGeneratedId } from "@jsenv/navi/src/utils/use_generated_id.js";
import { onNaviCommand, triggerNaviCommand } from "./commands.js";
import {
  SELF_INTERACTIONS_ATTRIBUTE,
  selfInteractionsAttributeValue,
  selfInteractionsIgnoreBlock,
} from "./self_interactions.js";
import { ParallelGuardContext } from "./parallel_guard.js";
import {
  ActionContext,
  ActionRequesterContext,
  controlAttributeFromProp,
  isControlProp,
  ControlIdContext,
  ControlNameContext,
  DisabledContext,
  LoadingContext,
  MessagePropsRefContext,
  ReadOnlyContext,
  ReadOnlyMessageContext,
  RequiredContext,
} from "./control_context.js";
import { findControlHost, findControlRoot } from "./control_dom.js";
import { interactionsDisputeThePress } from "./interaction/interactions.js";
import {
  publishControlStateToLabels,
  subscribeToControlLabels,
  unpublishControlStateToLabels,
} from "./control_label_state.js";
import { findControlProxyTarget } from "./control_proxy.js";
import {
  readControlValue,
  warnSignalAsState,
  warnSignalCollision,
} from "./control_value.js";
import {
  onUIStateControllerCreated,
  toDomValue,
} from "./controller_registry.js";
import { FormContext } from "./form_context.js";
import { addInputCancel, addInputEffect } from "./input_effect.js";
import { useTypedGroupAction } from "./typed_group_action.js";
import {
  ParentUIStateControllerContext,
  useUIFacadeStateController,
  useUIGroupStateController,
  useUIStateController,
} from "./ui_state_controller.js";
import {
  dispatchRequestRollbackUIState,
  dispatchRequestSetUIState,
  getUIStateFromElement,
} from "./ui_state_dom.js";

// Sentinel used as the initial value of lastActionValueRef.
// Distinct from undefined so that undefined (e.g. unchecked radio) can itself
// be stored as a valid "last action value" and trigger the dedup logic.
const NO_ACTION_YET = Symbol("no_action_yet");
// A control that left the page while its run was out — a popup's content
// unmounted by the close the run was optimistic about (mount="while-opened"),
// a parked subtree — is refused: no element hears the rollback, so the
// controller is asked directly. What it puts back still has a home: its bound
// signal, and the picker it was the popup of, which holds that value by then.
// A control knowing no last accepted value of its own (a group, but a Form)
// leaves it.
const rollBackLeftControl = (uiStateController, outcomeEvent) => {
  if (!uiStateController.rollBackAfterLeaving) {
    return;
  }
  const rollbackEvent = new CustomEvent("navi_rollback_ui_state", {
    detail: {},
  });
  chainEvent(rollbackEvent, outcomeEvent);
  const putBack = uiStateController.rollBackAfterLeaving(rollbackEvent);
  uiStateController.parentUIStateController?.takeBackFromLeftChild?.(
    putBack.uiState,
    rollbackEvent,
  );
};
// The groups that ARE one control made of parts: a press on a part, once its
// own run ended, runs the group's action (auto_group_action).
const AUTO_ACTION_GROUP_TYPE_SET = new Set([
  "radio_group",
  "checkbox_group",
  "wheel_group",
]);
// The groups that are one value written in several fields: the group itself
// hears its changes and says when one is worth its action (see
// typed_group_action.js).
const TYPED_GROUP_TYPE_SET = new Set(["duration_group", "spin_group"]);
// `event` is the change being answered. Nobody asked for this action: it is the
// group's own continuation of a press its part's gate already accepted. The
// gate still decides — a group told to send by its own `command` is already
// running that very action, and letting this through would run it a second time
// — but a refusal here is not reported, since the press it would answer went
// through.
const runGroupAction = (groupController, event, { requester } = {}) => {
  const groupEl = groupController.ref.current;
  if (!groupEl) {
    return;
  }
  const requestGroupAction = () =>
    dispatchRequestAction(groupEl, {
      event: event.detail?.eventChain?.[0] || event,
      name: "auto_group_action",
      requester: requester || groupEl,
      automatic: true,
    });
  // The group's command the same press left waiting for this action (see the
  // group's onUIAction in ui_state_controller.js), with the button's rule: it
  // runs once the action succeeded.
  const runCommand = groupController.takeCommandAwaitingAction(event);
  if (runCommand) {
    runWhenActionSucceeded(
      watchActionCompletion(groupEl, requestGroupAction),
      runCommand,
    );
    return;
  }
  requestGroupAction();
};

// The control types rendered as an element `<label for>` can name: HTML's
// labelable elements are button, input, select, textarea, output, meter and
// progress — a picker's trigger is one of them, a link or a details is not.
const CONTROL_TYPES_A_LABEL_CAN_POINT_AT = new Set([
  "button",
  "input",
  "select",
  "picker",
]);

// Resets field-specific contexts so nested fields inside this component
// don't inherit the current field's id, message props, or interface reporting.
// Sets ParentUIStateControllerContext to the leaf's own uiStateController so
// that a nested control sees its direct parent (the leaf) and can bubble up
// through it if the leaf rejects it.
export const ControlChildrenWrapper = ({ children, uiStateController }) => (
  <ParentUIStateControllerContext.Provider value={uiStateController}>
    <MessagePropsRefContext.Provider value={undefined}>
      <ControlIdContext.Provider value={undefined}>
        <RequiredContext.Provider value={undefined}>
          <ControlNameContext.Provider value={undefined}>
            {children}
          </ControlNameContext.Provider>
        </RequiredContext.Provider>
      </ControlIdContext.Provider>
    </MessagePropsRefContext.Provider>
  </ParentUIStateControllerContext.Provider>
);
export const ControlgroupChildrenWrapper = ({
  children,
  uiGroupStateController,
  name,
  required,
  disabled,
  readOnly,
  readOnlyMessage,
  loading,
  boundAction,
  actionRequesterSignal,
}) => (
  <MessagePropsRefContext.Provider value={undefined}>
    <ControlIdContext.Provider value={undefined}>
      <ParentUIStateControllerContext.Provider value={uiGroupStateController}>
        <ControlNameContext.Provider value={name}>
          <DisabledContext.Provider value={disabled}>
            <ReadOnlyProvider
              readOnly={readOnly}
              readOnlyMessage={readOnlyMessage}
            >
              <RequiredContext.Provider value={required}>
                <LoadingContext.Provider value={loading}>
                  <ActionContext.Provider value={boundAction}>
                    <ActionRequesterContext.Provider
                      value={actionRequesterSignal}
                    >
                      {children}
                    </ActionRequesterContext.Provider>
                  </ActionContext.Provider>
                </LoadingContext.Provider>
              </RequiredContext.Provider>
            </ReadOnlyProvider>
          </DisabledContext.Provider>
        </ControlNameContext.Provider>
      </ParentUIStateControllerContext.Provider>
    </ControlIdContext.Provider>
  </MessagePropsRefContext.Provider>
);
// What a control hands to what it holds about being read-only: the state, and
// the words it is said in. What it holds writes into it, so it is held for the
// same reason and says what the control says. Held by the network policy, it
// hands down the hold itself — read-only alone, what it holds would refuse in
// navi's generic words. Read-only, it hands down its readOnlyMessage, or the
// one it was handed.
export const readOnlyHandedDown = (uiStateController, readOnly) => {
  const { controlHostProps, props } = uiStateController;
  const readOnlyResolved =
    controlHostProps["data-readonly-reason"] === "network-policy"
      ? "network-policy"
      : readOnly;
  if (!readOnlyResolved) {
    return [readOnlyResolved, undefined];
  }
  return [
    readOnlyResolved,
    props.readOnlyMessage ?? uiStateController.readOnlyMessageFromAbove,
  ];
};
export const ReadOnlyProvider = ({ readOnly, readOnlyMessage, children }) => (
  <ReadOnlyContext.Provider value={readOnly}>
    <ReadOnlyMessageContext.Provider value={readOnlyMessage}>
      {children}
    </ReadOnlyMessageContext.Provider>
  </ReadOnlyContext.Provider>
);

// What the caller writes for these is called from the control's own reactions
// (see `reactions` below), so the split leaves them out of both sides.
const LISTENERS_CALLED_BY_REACTIONS = new Set([
  "onMouseDown",
  "onClick",
  "onKeyDown",
  "onPaste",
  "onInput",
]);
/**
 * Core hook for interactive field components (InputTextual, InputCheckbox, etc.).
 *
 * Sets up the full field lifecycle:
 * - Creates a UI state controller that manages state divergence between props and user interactions
 * - Binds the field's action to its current UI state via a signal
 * - Wires up all DOM event handlers (navi_set_ui_state, navi_reset_ui_state,
 *   navi_action_allowed, navi_action_abort, navi_action_error, navi_action_end, navi_cancel, etc.)
 * - Resolves inherited context (disabled, readOnly, required, loading) including action loading state
 * - Handles constraint validation and message props
 *
 * All state changes route through DOM events on the field element so that
 * external subscribers (e.g. useControlUIState, Selectable) receive every update.
 *
 * @param {object} options
 * @param {"host"|"root"} [options.listenersOn] Where the caller's DOM listeners
 *   (`onPointerDown`, `onFocus`…, never navi's own `onnavi_*`) land. `"host"`,
 *   the default, is right wherever the host is what the person presses and
 *   focuses: the field inside its box, or one element for both. `"root"` is for
 *   a control whose host is a hidden carrier, or whose root also holds what
 *   the control opens, so that a listener hears the control as a whole.
 *   `onMouseDown`, `onClick`, `onKeyDown`, `onPaste` and `onInput` stay the
 *   host's either way: the control's own reactions to them call them.
 * @param {"host"|"root"} [options.nameOn] Where `aria-label` and
 *   `aria-labelledby` land: where the role is. `"host"`, the default, for every
 *   control whose host is what is announced; `"root"` for a control whose role
 *   is on its root and whose host is an `aria-hidden` carrier (a wheel).
 * @returns {[controlRootProps, controlHostProps, { uiStateController }]}
 */
export const useControlProps = (
  props,
  { controlType, uiActionInternal, listenersOn = "host", nameOn = "host" },
) => {
  const debugUIState = useDebugUIState();
  const debugAction = useDebugAction();

  // This control answers for itself: whatever group it sits in expects nothing
  // from it and gives it nothing back. See useUIStateController, which is where
  // the whole of it happens.
  const { standalone } = props;

  const idDefault = useGeneratedId();
  // A Field's id is what its Label points at, so only a control a label can
  // point at (see the set) takes it. A link in the label's own text is a
  // control too, but never that target: taking the id would make two elements
  // answer for it, and the label would read the link's state as its control's.
  const fieldId = useContext(ControlIdContext);
  const labelable = CONTROL_TYPES_A_LABEL_CAN_POINT_AT.has(controlType);
  props.id = props.id || (labelable ? fieldId : undefined) || idDefault;
  const controlName = useContext(ControlNameContext);
  props.name = props.name || controlName;

  const isCheckable = isCheckableInput(controlType, props.type);
  const toDomProps = (newUIState) => {
    if (isCheckable) {
      const domValue = toDomValue(props.value, {
        controlType,
        id: props.id,
        type: props.type,
      });
      return {
        value: domValue,
        checked: newUIState !== undefined,
      };
    }

    const domValue = toDomValue(newUIState, {
      controlType,
      id: props.id,
      type: props.type,
      naviInputType: props["navi-input-type"],
      // How the value is WRITTEN where it is held one way and shown another —
      // a number on two digits ("07" for 7). See asControlHostValue.
      pad: props["navi-value-pad"],
    });
    return {
      value: domValue,
    };
  };
  const syncDomState = (newUIState, e) => {
    const el = props.ref.current;
    if (!el) {
      return;
    }
    // The field one is typing in is where the value comes FROM, and what is in
    // it already says this: writing it back in the form it is shown in ("07"
    // for a 7 just typed) would move the caret and stop the person mid-number.
    // What is shown is derived again when the field is left (see below).
    // Nobody types into a radio or a checkbox: its DOM value is the option it
    // stands for, and that follows the `value` prop, focused or not.
    if (
      !isCheckable &&
      document.activeElement === el &&
      readControlValue(el) === newUIState
    ) {
      return;
    }
    const domProps = toDomProps(newUIState);
    Object.assign(el, domProps);
    debugUIState(
      e,
      `syncDomState: updated to ${getElementSignature(el)}`,
      domProps,
    );
  };

  const controlInfo = createControlInfo(props, { controlType });
  const uiStateController = useUIStateController(props, {
    controlInfo,
    syncDomState,
    standalone,
    uiActionInternal,
  });
  // The `*Message` props of the Field around the control, which its own win
  // over (see getConstraintMessage). A ref, read when a message is asked for.
  uiStateController.fieldMessagePropsRef = useContext(MessagePropsRefContext);
  // After the controller: whether a group listens is asked of the parent it
  // registers into. Read by useInteractiveProps below.
  controlInfo.readOnlyUncontrolled = useReadOnlyUncontrolled(
    props,
    controlInfo,
    uiStateController,
  );
  // What the control draws is what it holds by itself, and this read is what
  // re-renders it when that changes. A button inheriting the value of the
  // control around it (a submit in a form, see ownUIStateSignal) draws none of
  // that value, it only hands it to its action: subscribed to it, every button
  // of a form would re-render at each change of any of its fields.
  // eslint-disable-next-line no-unused-expressions
  uiStateController.ownUIStateSignal.value;
  // Null without an action: what a press then runs is made at that press (see
  // actionOfPress), and a control nobody presses makes none.
  const boundAction = useAction(props.action, uiStateController.valueSignal, {
    verb: props.actionVerb,
    placeholder: false,
  });
  const [controlRootProps, controlHostProps] = useInteractiveProps(props, {
    uiStateController,
    boundAction,
    controlInfo,
    listenersOn,
    nameOn,
    listenersCalledByReactions: LISTENERS_CALLED_BY_REACTIONS,
  });

  reactions: {
    const debugInteraction = useDebugInteraction();
    const {
      ref,
      actionEvent,
      actionOnMouseDown = actionEvent === "mousedown",
      actionAfterChange = actionEvent === "change",
      actionDebounce,
    } = props;
    // Asking for the action on the press is only right while the press means
    // one thing. A gesture declared on the same control (interactions={{ grab,
    // land }}, a swipe, a hold) is still deciding what that press IS, so the
    // control waits for the click instead — see interactionsDisputeThePress.
    const actsOnMouseDown =
      actionOnMouseDown && !interactionsDisputeThePress(props.interactions);

    const transferFocusToTarget = (pointerEvent) => {
      const naviProxyTarget =
        findFocusDelegateTarget(pointerEvent.currentTarget) ||
        findControlProxyTarget(pointerEvent.currentTarget);
      if (!naviProxyTarget) {
        return false;
      }
      // We also transfer on click even if mousedown is there because:
      // - it's possible to receive a click without a mousedown (<label>)
      // - so it's possible to end up focused by the browser without having a chance to preventDefault on the mousedown
      // -> We do it also on click
      // No need to preventDefault here though
      // -> This ensure browser don't complain we try to focus a aria-hidden element
      // and ensure the focus ends up where it should
      if (pointerEvent.type === "mousedown") {
        pointerEvent.preventDefault();
      }
      naviProxyTarget.focus({ focusVisible: false });
      return true;
    };
    // A checkable drawn for another checkable (navi-control-proxy-for) holds
    // nothing of its own: what it paints comes from the control it stands for
    // (see proxy_mirror_state) and the press goes back the same way — dealt to
    // the real control, which is where the refusal, the action and the group
    // above it all answer, once. A button proxy is not in this case: its
    // command says what its press does.
    const transferPressToTarget = (clickEvent) => {
      if (!isCheckable) {
        return false;
      }
      const proxyTarget = findControlProxyTarget(clickEvent.currentTarget);
      if (!proxyTarget) {
        return false;
      }
      // Undoes the browser's toggle on the proxy: a tick it keeps on its own
      // is a selection nobody made.
      clickEvent.preventDefault();
      proxyTarget.click();
      return true;
    };
    const syncUIStateWithDOM = (e) => {
      const controlEl = e.currentTarget || uiStateController.ref.current;
      const value = readControlValue(controlEl);
      uiStateController.setUIState(value, e);
    };
    // trigger a no-op state update to ensure that any listeners (e.g. commands) are notified of the interaction
    // not every interaction is a uiAction
    // (arrow keys inside an input, tab etc -> not a ui action for instance)
    const triggerUIAction = (e) => {
      syncUIStateWithDOM(e);
    };

    const getDefaultEventReactionDefinitions = () => {
      const keyDownDefault = (e) => {
        const defaultAction = getKeyboardEventDefaultAction(e);
        if (defaultAction === "type" || defaultAction === "value_change") {
          return {
            name: `keydown to ${defaultAction}`,
            prevented: () => e.preventDefault(),
          };
        }
        if (defaultAction === "activate") {
          return {
            name: `keydown to activate`,
            prevented: () => e.preventDefault(),
            allowed: () => {
              triggerUIAction(e);
            },
          };
        }
        if (defaultAction === "scroll") {
          // on a readonly input arrow keys would scroll the page
          // which could be fine to let as is but I found disturbing that an interaction
          // the is usually caught by the control becomes a page scroll when readonly
          // I prefer input to keep eating this interaction while readonly
          return {
            name: `keydown to ${defaultAction}`,
            prevented: () => e.preventDefault(),
            // scrolling does not concern the value of the control so no need to trigger a uiAction
          };
        }
        // cursor_move (arrow keys on text), scroll (space to scroll), focus_nav (tab),
        // form_submit, dismiss, copy (ctrl+c), etc.
        // These don't interact with the field's value or activation → no validation needed.
        return null;
      };

      // Space activates a control — unless the key already means something
      // where it was pressed. Typing a space into a text field is not an
      // interaction anything else may claim: the field is what the user is
      // aiming at, and a control ABOVE it (a picker holding a search box, a
      // link wrapping one) stealing that key would swallow the character.
      const isSpaceToActivate = (e) => {
        if (e.key !== " ") {
          return false;
        }
        const defaultAction = getKeyboardEventDefaultAction(e);
        return defaultAction !== "type" && defaultAction !== "value_change";
      };

      if (controlType === "link") {
        // Nothing waits for a link's action: the press is a departure, and
        // the navigation goes whatever the action does — so its command goes
        // too, unlike a button's, which follows its action (see below).
        const onLinkInteractionAllowed = (e) => {
          triggerUIAction(e);
          const control = ref.current;
          if (!control) {
            return;
          }
          tryActionAfterInteractionAllowed(control, {
            event: e,
            action: actionOfPress(boundAction, uiStateController),
            requester: control,
          });
        };
        return {
          keyDown: (e) => {
            if (isSpaceToActivate(e)) {
              return {
                name: "space to click",
                allowed: () => {
                  ref.current.click();
                },
                always: () => {
                  e.preventDefault(); // prevent page scroll
                },
              };
            }
            if (getKeyboardEventDefaultAction(e) === "activate") {
              // Enter: the browser presses the link itself, with a click that
              // follows this keydown — and the click reaction below is where
              // the press is answered, once. A tab for a slide (no href) gets
              // no such click; Link answers Enter on its own there.
              return null;
            }
            return keyDownDefault(e);
          },
          click: (e) => {
            return {
              name: "click",
              allowed: () => {
                if (pressIsTheBrowsers(ref.current, e)) {
                  return;
                }
                onLinkInteractionAllowed(e);
              },
              prevented: () => {
                e.preventDefault();
              },
            };
          },
        };
      }

      if (controlType === "button") {
        const onButtonInteractionAllowed = (e) => {
          // A command that follows the control's OWN action has to wait for it:
          // `<Button action={remove} command="--navi-clear">` means "remove it,
          // then clear the field" — clearing first would empty the field over a
          // request that can still fail, and a confirm popup refusing the action
          // would leave the clear standing. Same rule the form counterpart
          // already has (data-after-send, see resolveAfterSend in commands.js).
          //
          // Armed here, around the ui action, because the command fires from
          // there (see the command trigger in ui_state_controller). A button is
          // where this arises: its press IS the ui action, the action and the
          // command, in one breath. A field's ui action and its action are two
          // different moments (typing, then change/blur): its command is kept
          // until the second (see commandAwaitingAction). So is that of a
          // picker with an action: that action is its answer, given as its
          // popup closes or with a change on its closed trigger, and its
          // command waits for it (see startAnswer in picker_custom.jsx and
          // picker_closed_change.js). And a group whose parts' presses run
          // its action — a selectable List, a RadioGroup: a press on a part
          // is a button's press, and the group's command waits for the
          // group's action (see the group's onUIAction).
          let deferredCommand = null;
          if (props.action && props.command) {
            uiStateController.commandDeferral = (runCommand) => {
              deferredCommand = runCommand;
            };
          }
          try {
            triggerUIAction(e);
          } finally {
            uiStateController.commandDeferral = null;
          }
          const control = ref.current;
          if (!control) {
            // What the button just did took the button away: a command that
            // navigates, a popup closing over it. There is no control left to
            // ask for an action, and nothing is lost by not asking — what the
            // press was for has already happened.
            return;
          }
          const completion = watchActionCompletion(control, () =>
            tryActionAfterInteractionAllowed(control, {
              event: e,
              action: actionOfPress(boundAction, uiStateController),
              requester: control,
            }),
          );
          if (!deferredCommand) {
            return;
          }
          if (uiStateController.optimistic) {
            // An optimistic button takes its action as done on its own word:
            // the command runs at once and the run goes on detached, the same
            // release the form counterpart gives the send (see --navi-send in
            // commands.js). Only a refused press has nothing to follow.
            if (completion.result !== false) {
              deferredCommand();
            }
            return;
          }
          runWhenActionSucceeded(completion, deferredCommand);
        };

        return {
          keyDown: (e) => {
            if (getKeyboardEventDefaultAction(e) === "activate") {
              // The browser presses the button itself — Enter clicks on
              // keydown, Space on keyup — and the click reaction below answers
              // that press, once: ui action, action and command together.
              return null;
            }
            return keyDownDefault(e);
          },
          mouseDown: (e) => {
            if (actsOnMouseDown) {
              return {
                name: "mousedown",
                allowed: () => {
                  if (pressIsTheBrowsers(ref.current, e)) {
                    return;
                  }
                  onButtonInteractionAllowed(e);
                },
                // The press is answered here, refusal included: the click it
                // leaves behind would otherwise follow the href of a
                // <Button route>. Not asked about again — a second refusal
                // reads as "got it" and dismisses the callout just shown.
                prevented: () => {
                  const clickSuppressionIsOver = suppressClickAfterGesture();
                  clickSuppressionIsOver();
                },
              };
            }
            return null;
          },
          click: (e) => {
            // A click no mousedown came before (the keyboard, a label) is a
            // press the mousedown reaction never saw.
            if (actsOnMouseDown && e.detail !== 0) {
              return null;
            }
            return {
              name: "click",
              allowed: () => {
                if (pressIsTheBrowsers(ref.current, e)) {
                  return;
                }
                onButtonInteractionAllowed(e);
              },
              // A refused press keeps nothing of the click's default: the href
              // of a <Button route> (rendered as <a>), a form submit, a
              // popovertarget.
              prevented: () => e.preventDefault(),
            };
          },
        };
      }

      if (controlType === "picker") {
        return {
          keyDown: (e) => {
            if (isSpaceToActivate(e)) {
              return {
                name: "space to click",
                allowed: () => {
                  ref.current.click();
                },
                always: () => {
                  e.preventDefault(); // prevent page scroll
                },
              };
            }
            return keyDownDefault(e);
          },
          input: (e) => {
            return {
              name: "input",
              allowed: () => syncUIStateWithDOM(e),
            };
          },
          naviChange: (e) => {
            return {
              name: "navi_change",
              allowed: () => {
                // The state, but only when nobody has read it yet. navi_change
                // is dispatched by input_effect, which listens to the very
                // "input" event the reaction above already answered — syncing
                // again there is the same gesture read twice, and uiAction fired
                // twice with it. Everything else it reports (a "change" with no
                // input before it: autocomplete, a value set from code, a form
                // restored; a paste; a reset) never reached that reaction, so
                // this is where those get in.
                if (e.type !== "input") {
                  syncUIStateWithDOM(e);
                }
                requestActionOnAllowed(e);
              },
            };
          },
        };
      }

      const enterToSend = (e) => {
        const control = e.currentTarget;
        return {
          name: "enter to send closest control group",
          bypassInteractivity: true, // allow to dispatch --navi-send even if readonly
          allowed: () => triggerNaviCommand(control, "--navi-send", e),
          // prevent dispatching click as result of this enter
          prevented: () => e.preventDefault(),
        };
      };

      if (controlType === "select") {
        return {
          keyDown: (e) => {
            if (e.key === "Enter") {
              return enterToSend(e);
            }
            if (getKeyboardEventDefaultAction(e) === "activate") {
              // Space opens the list. Nothing has been chosen at that point, so
              // there is no ui action to trigger — only whether the list is
              // allowed to open at all.
              return {
                name: "keydown to open the option list",
                prevented: () => e.preventDefault(),
              };
            }
            return null;
          },
          mouseDown: (e) => {
            // Same as the keydown above: opening the list is the interaction to
            // ask about, and refusing it is what keeps a read-only select shut.
            return {
              name: "mousedown to open the option list",
              prevented: () => e.preventDefault(),
            };
          },
          input: (e) => {
            return {
              name: "input",
              allowed: () => syncUIStateWithDOM(e),
              // The keyboard moves the selection on a closed select, and the
              // platform's own list can hand back a choice, both before anything
              // was asked. A refused change puts the element back on the state it
              // never left.
              prevented: () => syncDomState(uiStateController.uiState, e),
            };
          },
          naviChange: (e) => {
            return {
              name: "navi_change",
              allowed: () => requestActionOnAllowed(e),
            };
          },
        };
      }

      // A field with an action of its own has Enter answered already: the
      // input effect (input_effect.js) commits it on the keydown, and an action
      // run on every keystroke has nothing left to commit. --navi-send would
      // run that same action a second time. Nothing answers it under
      // actionEvent="custom", where the field's caller does.
      const enterAnsweredByInputEffect =
        Boolean(actionDebounce) ||
        (props.action !== undefined && actionEvent !== "custom");
      const keyDownDefaultOnInput = (e) => {
        if (e.key === "Enter") {
          if (props.enterSendsNothing || enterAnsweredByInputEffect) {
            // Nothing around the field hears it. The key is left to the
            // browser, so its own Enter still happens (WebKit takes the
            // highlighted datalist option on it): only the implicit
            // submission it may also cause is stopped.
            const form = ref.current.form;
            if (form) {
              refuseImplicitSubmission(form);
            }
            return null;
          }
          return enterToSend(e);
        }
        return keyDownDefault(e);
      };

      if (isCheckable) {
        const isRadio = props.type === "radio";

        // I've decided that enter on radio/checkbox would not submit form like browser does but
        // - trigger ui action on checked radio
        // - radio
        //      - check unchecked radio
        //      - trigger ui action on checked radio
        // - chekcbox: toggle checkbox (like space key does)
        // It's useful on selectable list, especially inside picker where it would be strange to
        // close picker on enter
        return {
          keyDown: (e) => {
            if (e.key === "Enter") {
              const inputEl = ref.current;
              const checked = inputEl.checked;
              const always = () => {
                if (inputEl.form) {
                  e.preventDefault();
                }
              };

              if (isRadio) {
                if (checked) {
                  if (props.deselectable) {
                    return {
                      name: "enter to uncheck radio",
                      allowed: () =>
                        dispatchRequestSetUIState(inputEl, undefined, {
                          event: e,
                        }),
                      always,
                    };
                  }
                  return {
                    name: "enter on checked radio",
                    allowed: () => triggerUIAction(e),
                    always,
                  };
                }
                return {
                  name: "enter to check radio",
                  allowed: () =>
                    dispatchRequestSetUIState(
                      inputEl,
                      uiStateController.value,
                      {
                        event: e,
                      },
                    ),
                  always,
                };
              }
              return {
                name: checked
                  ? "enter to uncheck checkbox"
                  : "enter to check checkbox",
                allowed: () =>
                  dispatchRequestSetUIState(
                    inputEl,
                    checked ? undefined : uiStateController.value,
                    { event: e },
                  ),
                always,
              };
            }
            if (isRadio && e.key === " ") {
              const inputEl = e.currentTarget;
              if (inputEl.checked) {
                if (props.deselectable) {
                  return {
                    name: "space to uncheck radio",
                    allowed: () =>
                      dispatchRequestSetUIState(inputEl, undefined, {
                        event: e,
                      }),
                  };
                }
                // allow space to still trigger uiState and commands
                // on checked radios (won't update the ui state but will notify of interaction)
                return {
                  name: "space to activate checked radio",
                  allowed: () => triggerUIAction(e),
                };
              }
              // let browser perform "space to check radio"
            }
            return keyDownDefault(e);
          },
          click: (e) => {
            // When a radio is already checked and gets clicked, the browser does NOT
            // fire an input event (state doesn't change), so syncUIStateWithDOM never
            // runs. We still want uiAction + command to fire. We can tell whether the
            // click is on an already-checked radio by comparing our own tracked
            // uiState (value when checked, undefined when not — see toDomProps) to
            // this radio's value: it's still the PRE-click value here, since it's
            // only updated later by the "input" handler. Reading the DOM `.checked`
            // instead would not work: the browser applies the checked toggle before
            // dispatching "click", so `.checked` is already the POST-click value
            // whether or not this was already the checked radio — and worse, a click
            // that lands on the <label> (not the <input>) never fires "mousedown" on
            // the input at all, so a DOM-snapshot-at-mousedown approach misses it.
            if (isRadio && uiStateController.uiState !== undefined) {
              if (props.deselectable) {
                // Not prevented: a prevented click has the browser put the
                // radio back to checked once the listeners are done. Left to
                // run, it changes nothing (the radio was checked already) and
                // reports nothing — a radio getting unchecked fires no input
                // event — so this is the one place the uncheck is said.
                return {
                  name: `click to uncheck radio`,
                  allowed: () =>
                    dispatchRequestSetUIState(ref.current, undefined, {
                      event: e,
                    }),
                  prevented: () => e.preventDefault(),
                };
              }
              return {
                name: `click on checked radio`,
                allowed: () => triggerUIAction(e),
                prevented: () => e.preventDefault(),
              };
            }
            return {
              name: `click on ${props.type}`,
              // click is requesting to check/uncheck from browser perspective
              // Do NOT call triggerUIAction here: the browser will fire its own "input" event
              // after the click which will sync the state and trigger uiAction.
              // Calling triggerUIAction here would dispatch a synthetic input + the browser
              // dispatches a real input → two uiAction calls for a single click.
              prevented: () => e.preventDefault(),
            };
          },
          input: (e) => {
            return {
              name: "input",
              allowed: () => {
                syncUIStateWithDOM(e);
                requestActionOnAllowed(e);
              },
            };
          },
        };
      }

      const isInputRange = controlType === "input" && props.type === "range";
      if (isInputRange) {
        return {
          keyDown: keyDownDefaultOnInput,
          mouseDown: (e) => {
            return {
              name: "mousedown",
              allowed: () => syncUIStateWithDOM(e),
            };
          },
          // Range fires "input" on pointer release, not during drag.
          // The dismissal behavior for ranges is handled differently and is excluded here.
          input: (e) => {
            return {
              name: "input",
              allowed: () => syncUIStateWithDOM(e),
            };
          },
          naviChange: (e) => {
            return {
              name: "navi_change",
              allowed: () => {
                requestActionOnAllowed(e);
              },
            };
          },
        };
      }

      const isInputTextual = controlType === "input";
      if (isInputTextual) {
        // What typing asks for: the field's own action, the command that
        // follows it, or the action of the group it is a part of
        // (auto_group_action, below). A field with none of them — most fields
        // of a form, which the form reads when it sends — asks nothing: a
        // placeholder action run at every keystroke would cost a request, its
        // events and two validation passes for nothing to run.
        const typingRequestsAction =
          Boolean(props.action) ||
          Boolean(props.command) ||
          AUTO_ACTION_GROUP_TYPE_SET.has(
            uiStateController.parentUIStateController?.controlType,
          );
        return {
          keyDown: (e) => {
            const blocked = uiStateController.rules.guard.checkKeydown(
              e,
              ref.current,
            );
            if (blocked) {
              e.preventDefault();
              return null;
            }
            return keyDownDefaultOnInput(e);
          },
          input: (e) => {
            return {
              name: "input",
              allowed: () => syncUIStateWithDOM(e),
            };
          },
          naviChange: typingRequestsAction
            ? (e) => {
                return {
                  name: "navi_change",
                  allowed: () => requestActionOnAllowed(e),
                };
              }
            : undefined,
        };
      }

      return null;
    };
    const defaultEventReactionDefinitions =
      getDefaultEventReactionDefinitions();
    const { eventReactionDefinitions } = props;
    const lastActionValueRef = useRef(NO_ACTION_YET);
    // What went out is remembered while it stands: a run refused or called
    // off sent nothing, and the same value asked again is a new request — a
    // date picked again after the server refused it.
    uiStateController.forgetLastActionValue = () => {
      lastActionValueRef.current = NO_ACTION_YET;
    };
    const requestActionOnAllowed = (e) => {
      if (actionEvent === "custom") {
        return false;
      }
      const control = ref.current;
      if (!control) {
        // The ui action the reaction ran a line earlier is free to take this
        // control away: a list row answering its popup's question closes it, and
        // mount="while-opened" unmounts the row. Nothing left to read a value
        // from, and what the press was for has already happened (the button and
        // link reactions bail on the same ground).
        return false;
      }
      const currentValue = readControlValue(control);
      // Not for checkables: the browser fires `input` only when the state
      // actually changes, so there is no double dispatch to guard against — and
      // a radio its sibling unchecked (radio_sibling_uncheck, no request) still
      // remembers the value it sent, which would refuse checking it again.
      if (!isCheckable) {
        const lastActionValue = lastActionValueRef.current;
        const valueSameAsLastAction =
          lastActionValue !== NO_ACTION_YET &&
          compareTwoJsValues(currentValue, lastActionValue);
        if (valueSameAsLastAction) {
          debugAction(e, `skipping action: value same as last action`);
          // Sent already, so what follows it has nothing to wait for.
          uiStateController.takeCommandAwaitingAction()?.();
          return false;
        }
      }
      const dispatched = tryActionAfterInteractionAllowed(control, {
        event: e,
        action: actionOfPress(boundAction, uiStateController),
        requester: control,
      });
      if (dispatched) {
        // Read again: the gate may have corrected the value (see applyAutoFix),
        // and what the next request is compared with is what went out.
        lastActionValueRef.current = readControlValue(control);
      }
      return dispatched;
    };

    // What the caller wrote runs from inside the gate when this control claims
    // the press: a plain `onClick` is DOM, and it would fire from a cross drawn
    // greyed by the read-only control the affordance sits in (see
    // self_interactions.js).
    const callerHandlerIsGated = Boolean(props.selfInteractions);
    const gateCallerHandler = (handler, e) => {
      if (!handler) {
        return undefined;
      }
      if (callerHandlerIsGated) {
        return handler;
      }
      handler(e);
      return undefined;
    };
    const applyEventReaction = (eventName, e, callerHandler) => {
      const defaultEventReactionDefinition =
        defaultEventReactionDefinitions?.[eventName];
      const customEventReactionDefinition =
        eventReactionDefinitions?.[eventName];
      const reaction =
        customEventReactionDefinition?.(e) ??
        defaultEventReactionDefinition?.(e);
      if (!reaction) {
        // No reaction means no gate: there is nothing here that could refuse the
        // caller's handler, so withholding it would only lose it.
        callerHandler?.(e);
        return false;
      }
      const {
        name,
        intent,
        bypassInteractivity = false,
        allowed,
        prevented,
        always,
      } = reaction;
      const control = ref.current;
      return dispatchRequestInteraction(control, {
        event: e,
        name,
        intent,
        bypassInteractivity,
        prevented: () => {
          debugInteraction(e, `interaction not allowed`);
          if (e.type === "keydown") {
            e.preventDefault();
          }
          prevented?.();
        },
        allowed: () => {
          callerHandler?.(e);
          allowed?.();
        },
        always,
      });
    };
    const onMouseDown = (e) => {
      applyEventReaction(
        "mouseDown",
        e,
        gateCallerHandler(props.onMouseDown, e),
      );
      transferFocusToTarget(e);
    };
    const onClick = (e) => {
      if (transferPressToTarget(e)) {
        props.onClick?.(e);
      } else {
        applyEventReaction("click", e, gateCallerHandler(props.onClick, e));
      }
      transferFocusToTarget(e);
    };
    const onKeyDown = (e) => {
      props.onKeyDown?.(e);
      applyEventReaction("keyDown", e);
    };
    const onInput = (e) => {
      props.onInput?.(e);
      applyEventReaction("input", e);
    };
    // a custom concept being combination of "input", "change" and may other events
    // this even if trigerred when value changes and can be controlled by actionDebounce and actionAfterChange
    const hasNaviChangeEventReaction = Boolean(
      eventReactionDefinitions?.naviChange ||
      defaultEventReactionDefinitions?.naviChange,
    );
    const isTypedField =
      controlType === "input" && !isCheckable && props.type !== "range";
    const refComposed = useInputListenersRef(ref, {
      uiStateController,
      applyEventReaction,
      isTypedField,
      actionEvent,
      actionAfterChange,
      actionDebounce,
      hasNaviChangeEventReaction,
      debugInteraction,
    });
    // A paste is spliced into the text of the field it lands in, and only a
    // typed field holds text. Any other host (a Details holding fields, a
    // select, a button) has nothing to splice it into: the caller's listener
    // is all it calls.
    const onPaste = isTypedField
      ? (e) => {
          props.onPaste?.(e);
          dispatchRequestInteraction(ref.current, {
            event: e,
            name: "paste",
            prevented: () => e.preventDefault(),
            allowed: () => {
              const pastedText = e.clipboardData?.getData("text") ?? "";
              const el = ref.current;
              const selStart = el.selectionStart ?? el.value.length;
              const selEnd = el.selectionEnd ?? el.value.length;
              const newValue =
                el.value.slice(0, selStart) +
                pastedText +
                el.value.slice(selEnd);
              const guardResult = uiStateController.rules.guard.checkUIState(
                newValue,
                e,
              );
              if (guardResult?.blocked) {
                e.preventDefault();
                return;
              }
              if (guardResult?.fixedValue !== undefined) {
                // Pass newValue (not fixedValue) so setUIState's guard shows the
                // truncation callout and applies the truncated value itself.
                e.preventDefault();
                uiStateController.setUIState(newValue, e);
                return;
              }
              // valid — let the browser paste; the input event will sync UI state
            },
          });
        }
      : props.onPaste;
    Object.assign(controlHostProps, {
      ref: refComposed,
      onMouseDown,
      onClick,
      onKeyDown,
      onPaste,
      onInput,
    });
    // A value written in a form of its own ("07" for the number 7) is derived
    // again when the field is left: while it is being typed into, what is in
    // the field is what the person is writing and nothing rewrites it (see
    // syncDomState). Only for such a control — for every other one the field
    // already shows exactly what is held, and there is nothing to derive.
    if (props["navi-value-pad"]) {
      const onBlurFromProps = controlHostProps.onBlur;
      controlHostProps.onBlur = (e) => {
        onBlurFromProps?.(e);
        // Read from the field: what was just typed is in there, whatever the
        // control has had time to settle on.
        const el = e.currentTarget;
        syncDomState(readControlValue(el), e);
      };
    }
    // Leaving the field is one of the two moments a value is committed — the
    // other being an action about to read it (see applyAutoFix). A constraint
    // allowed to correct the value puts it right here, so what the field
    // shows, what the counter counts and what a submit would send are one
    // thing well before the submit.
    if (controlType === "input") {
      const onBlurFromProps = controlHostProps.onBlur;
      controlHostProps.onBlur = (e) => {
        onBlurFromProps?.(e);
        const validation = uiStateController.rules.validation;
        if (validation.applyAutoFix(e)) {
          // The value moved without anyone typing: what the constraints had to
          // say about the old one is out of date, and so is what the controls
          // above read from this one.
          validation.syncValidity(e);
        }
      };
    }
  }

  // Its own, like syncDomState: a button's DOM value is not the value it
  // inherits from the control around it.
  const uiState = uiStateController.ownUIStateSignal.peek();
  const domProps = toDomProps(uiState);
  {
    // Same as syncDomState: a field being typed into keeps its own text, so a
    // render happening mid-number does not put the caret back at the end.
    const el = props.ref.current;
    if (
      el &&
      !isCheckable &&
      document.activeElement === el &&
      readControlValue(el) === uiState
    ) {
      domProps.value = el.value;
    }
  }
  Object.assign(controlHostProps, domProps);

  return [controlRootProps, controlHostProps, { uiStateController }];
};
/**
 * Whether the caller has told this control what it holds. Three ways, and only
 * three — the controlled `value`, the uncontrolled `defaultValue`, a bound
 * `signal` — the same three createControlInfo below reads, in that precedence
 * order, to seed the state.
 *
 * None of them and the control starts with nothing: whatever it ends up holding
 * has to come from somewhere else — a parent form distributing its own value,
 * or, for a picker, the control sitting in its popup (see
 * useUIFacadeStateController). Anyone who needs to know whether a control can
 * answer for itself before anything mounts asks this rather than re-listing the
 * props, which is how `signal` came to be forgotten.
 */
export const isControlValueGivenByProps = (props) =>
  Object.hasOwn(props, "value") ||
  Object.hasOwn(props, "defaultValue") ||
  Object.hasOwn(props, "signal");

const CONTROL_STATE_PROPS = [
  "value",
  "defaultValue",
  "checked",
  "defaultChecked",
  "open",
  "defaultOpen",
];

const createControlInfo = (props, { controlType }) => {
  warnSignalAsState(props, controlType, CONTROL_STATE_PROPS);
  let statePropName;
  let defaultStatePropName;
  let stateInitial;
  let readOnlySupported = false;
  let readOnlyOpens = false;
  let disabledSupported = false;
  let hasStateProp;
  let value;
  const typeProp = props.type || "text";
  // A bound signal: its value seeds the state, and onUIAction writes the state
  // back into it (see ui_state_controller.js). It replaces the value/checked prop
  // — reading it here makes the control re-render (and re-sync) when it changes.
  const signal = Object.hasOwn(props, "signal") ? props.signal : undefined;
  // For a checkbox/radio the signal holds the boolean checked state, not the value.
  let signalHoldsChecked = false;
  // What the signal says the control shows, re-read on every render. A signal
  // carrying a default of its own seeds `defaultValue` (resolveInputProps), so
  // such a control is uncontrolled — but the binding still has to work in both
  // directions: whoever writes the signal from the outside expects the control
  // to move. This is what the controller re-syncs on (see useUIStateController),
  // and an emptied signal puts the control back on its suggestion.
  let stateFromSignal;

  if (controlType === "input") {
    if (typeProp === "checkbox" || typeProp === "radio") {
      statePropName = "checked";
      defaultStatePropName = "defaultChecked";
      // "on" is what HTML sends for a checkbox given no value of its own — the
      // default of an ABSENT prop, not of a falsy one: `value={false}` and
      // `value={0}` are values, and two rows holding true and false are how a
      // list asks a yes/no question.
      value = props.value === undefined ? "on" : props.value;
      signalHoldsChecked = true;
      if (signal) {
        // The signal is the source of truth: a `checked` passed alongside is
        // ignored, not merged (warnSignalCollision says so in dev).
        warnSignalCollision(props, controlType, "checked");
        if (Object.hasOwn(props, "defaultChecked")) {
          // resolveInputProps may seed defaultChecked from a bound signal's
          // default — `false` included: the control stays uncontrolled and
          // follows the signal through stateFromSignal. As in
          // resolveValueState, a signal holding something wins over the
          // default: one read from the url, or written before the mount,
          // never changes after it, so starting on the default would show
          // the default for good.
          hasStateProp = false;
          const checked =
            signal.value !== undefined ? signal.value : props.defaultChecked;
          stateInitial = checked ? value : undefined;
          stateFromSignal = stateInitial;
        } else {
          // A bound signal with no resolved default: its live value seeds state.
          hasStateProp = true;
          stateInitial = signal.value ? value : undefined;
        }
      } else if (Object.hasOwn(props, "checked")) {
        hasStateProp = true;
        stateInitial = props.checked ? value : undefined;
      } else if (props.defaultChecked) {
        hasStateProp = false;
        stateInitial = value;
      } else {
        hasStateProp = false;
        stateInitial = undefined;
      }
    } else {
      statePropName = "value";
      defaultStatePropName = "defaultValue";
      ({ hasStateProp, stateInitial, stateFromSignal } = resolveValueState(
        props,
        controlType,
        signal,
      ));
      if (hasStateProp) {
        value = stateInitial;
      }

      readOnlySupported = INPUT_TYPE_SUPPORTING_READONLY_SET.has(typeProp);
    }

    disabledSupported = true;
  } else if (controlType === "button") {
    statePropName = "value";
    stateInitial = props.value;

    disabledSupported = true;
  } else if (controlType === "details") {
    statePropName = "open";
    defaultStatePropName = "defaultOpen";
    value = props.value || "open";
    // Held like a checkbox: the value while open, nothing while closed — the
    // shape the toggle writes back (see details.jsx).
    stateInitial = props.open || props.defaultOpen ? value : undefined;
  } else if (controlType === "picker" || controlType === "select") {
    statePropName = "value";
    defaultStatePropName = "defaultValue";
    ({ hasStateProp, stateInitial, stateFromSignal } = resolveValueState(
      props,
      controlType,
      signal,
    ));

    disabledSupported = true;
    // A native <select> has no readonly attribute. What says it is read-only is
    // aria-readonly plus a refused interaction — see the select reactions in
    // getDefaultEventReactionDefinitions.
    readOnlySupported =
      controlType === "picker" &&
      INPUT_TYPE_SUPPORTING_READONLY_SET.has(typeProp);
    // A picker's popup is content of its own — a plan with one tile ringed, a
    // wheel stopped on a time, a list showing what was chosen — so read-only
    // does not close it: it opens, and everything in it is held read-only in
    // turn (see the ReadOnlyContext in picker.jsx). Two pickers this is not
    // true of: one with no popup of its own, which opens the browser's and
    // cannot hold that read-only (see PickerNative), and one whose caller says
    // its popup is a form with nothing to read (openWhileReadOnly={false}).
    readOnlyOpens =
      controlType === "picker" &&
      props.children !== undefined &&
      props.openWhileReadOnly !== false;
  }

  // The suggestion the control starts on, as opposed to what it holds — what a
  // reset goes back to, and what tells a field left on its default from one
  // carrying an answer (see isUIStateHeld in held_ui_state.js).
  let defaultValue;
  if (!hasStateProp) {
    if (signalHoldsChecked) {
      defaultValue = props.defaultChecked ? value : undefined;
    } else if (Object.hasOwn(props, "defaultValue")) {
      defaultValue = props.defaultValue;
    }
  }

  return {
    controlType,
    statePropName,
    defaultStatePropName,
    hasStateProp,
    stateInitial,
    state: stateInitial,
    value,
    defaultValue,
    signal,
    signalHoldsChecked,
    stateFromSignal,

    readOnlySupported,
    readOnlyOpens,
    disabledSupported,
  };
};
// Who says what a value-holding control is worth — a bound signal, a `value`,
// a `defaultValue` — resolved the same way for every control holding one value
// (text input, picker, select). The checkbox/radio branch has its own
// resolution: `checked` speaks in booleans and translates to the value.
const resolveValueState = (props, controlType, signal) => {
  if (signal) {
    // The signal is the source of truth: a `value` passed alongside is
    // ignored, not merged (warnSignalCollision says so in dev).
    warnSignalCollision(props, controlType, "value");
    if (Object.hasOwn(props, "defaultValue")) {
      // A bound signal's own default is seeded into `defaultValue` (see
      // resolveInputProps), so such a control is uncontrolled-with-default;
      // the signal only receives write-backs (onUIAction).
      // A signal holding something wins over the default: `defaultValue` is
      // a suggestion of what to start from (and what a reset goes back to),
      // not an answer — while the signal's value IS the answer, restored
      // from the url or set by whoever owns it. Taking the default here
      // would show a suggestion in place of the value on every reload.
      const stateInitial =
        signal.value !== undefined ? signal.value : props.defaultValue;
      return {
        hasStateProp: false,
        stateInitial,
        stateFromSignal: stateInitial,
      };
    }
    // A plain bound signal with no default (e.g. Wheel): its live value
    // seeds and controls the state.
    return { hasStateProp: true, stateInitial: signal.value };
  }
  if (Object.hasOwn(props, "value")) {
    return { hasStateProp: true, stateInitial: props.value };
  }
  if (Object.hasOwn(props, "defaultValue")) {
    return { hasStateProp: false, stateInitial: props.defaultValue };
  }
  return { hasStateProp: false, stateInitial: undefined };
};
// color, radio, image, file etc do not support readonly
const INPUT_TYPE_SUPPORTING_READONLY_SET = new Set([
  "text",
  "date",
  "datetime-local",
  "email",
  "month",
  "number",
  "password",
  "search",
  "tel",
  "time",
  "url",
  "week",
]);
// Who, if anyone, is listening to what this control is worth: a handler of its
// own, a bound signal, a command — or the form/group around it, which is the
// one that will send the value and hand a new one back. Held apart from the
// warning below so a group can ask the same question a single control does: a
// control with a `value` and nobody listening cannot be changed by hand, and
// that is true whatever the control is.
// The group is asked, not assumed from a controller being above: a control in
// between may only pass registration along (a <Details> holds none of the
// values it folds), and a group may hand the control further up or drop it.
// `actionListens`: whether the control's `action` hears each change. It does
// for a field and for a group its parts run (a radio group, a selectable
// list); a form's or a ControlGroup's action hears the value at send only, and
// a controlled group shows its owner's value again at every render (see
// updateGroupControllerScope), so a change nobody else hears is put back.
const useIsControlListenedTo = (
  props,
  uiStateController,
  { actionListens = true } = {},
) => {
  const isProxy = Boolean(props["navi-control-proxy-for"]);
  const formContext = useContext(FormContext);
  const { parentUIStateController } = uiStateController;
  return Boolean(
    props.signal || // a bound signal is written back on uiAction → interactive
    props.uiAction ||
    (actionListens && props.action) ||
    formContext ||
    parentUIStateController?.collectsChild(uiStateController) ||
    isProxy ||
    props.command,
  );
};
const useReadOnlyUncontrolled = (props, controlInfo, uiStateController) => {
  const listenedTo = useIsControlListenedTo(props, uiStateController);
  const warnedRef = useRef(false);
  if (!controlInfo.hasStateProp) {
    return false;
  }
  if (listenedTo) {
    return false;
  }
  if (
    // explicit readonly is ok
    !props.readOnly &&
    import.meta.dev &&
    !warnedRef.current
  ) {
    warnedRef.current = true;
    const { controlType, statePropName, defaultStatePropName } = controlInfo;
    console.warn(
      `"${controlType}" is controlled by "${statePropName}" prop. Replace it by "${defaultStatePropName}" or pass "uiAction"/"action" to make field interactive.`,
    );
  }
  return true;
};

/**
 * Core hook for field group components (List selectable, CheckboxGroup, etc.).
 * - Creates a UI group state controller that aggregates child states into one group state
 * - Binds the group's action to the aggregated state signal
 * - Provides context to children: ParentUIStateController, ControlName, Disabled, ReadOnly,
 *   Required, Loading, Action, ActionRequester
 * - A reset or a rollback asked of the group reaches every monitored child
 *   through the group controller (resetUIState / rollbackUIState)
 * - Overrides `onnavi_action_allowed` to track the action requester
 *
 * @returns {[controlRootProps, controlgroupProps, controlgroupChildrenWrapperProps]}
 */
export const useControlgroupProps = (
  props,
  {
    controlType,
    stateType,
    childControlFilter,
    aggregateChildStates,
    distributeChildUIState,
    distributeChildStates,
    wantRequesterButtonState,
    uiActionInternal,
    allowCapture = false,
    cascadeValidationToChildren = false,
    // See useControlProps.
    listenersOn = "host",
  },
) => {
  const { action, standalone } = props;
  const isTypedGroup = TYPED_GROUP_TYPE_SET.has(controlType);
  const typedGroupAction = useTypedGroupAction(
    isTypedGroup && Boolean(action),
    runGroupAction,
  );

  const uiGroupStateController = useUIGroupStateController(props, controlType, {
    stateType,
    childControlFilter,
    aggregateChildStates,
    distributeChildUIState,
    distributeChildStates,
    wantRequesterButtonState,
    uiActionInternal: isTypedGroup
      ? typedGroupAction.onUIAction
      : uiActionInternal,
    allowCapture,
    cascadeValidationToChildren,
    standalone,
  });
  typedGroupAction.groupController = uiGroupStateController;
  if (isTypedGroup) {
    uiGroupStateController.forgetLastActionValue = typedGroupAction.forget;
    uiGroupStateController.holdsTypedChange = typedGroupAction.holdsTypedChange;
  }
  // Bound without reading the value: a group re-rendering at every change of
  // what it holds re-renders the controls under it with it.
  const boundAction = useAction(action, uiGroupStateController.uiStateSignal, {
    verb: props.actionVerb,
  });
  // Mirror single-input behaviour: a controlled value with nobody listening
  // makes the group read-only so children don't appear interactive when they
  // can't change. A form or a group collecting it IS someone listening — that
  // is what will send the value and hand a new one back.
  const changeRunsAction =
    isTypedGroup || AUTO_ACTION_GROUP_TYPE_SET.has(controlType);
  // Read by the group's command, which waits for that action (see
  // commandWaitsForGroupAction in ui_state_controller.js).
  uiGroupStateController.actionFollowsPartChange =
    changeRunsAction && Boolean(action);
  // See commanded_change.js. A typed group hears its own changes, a commanded
  // one included.
  uiGroupStateController.sendsCommandedChange =
    AUTO_ACTION_GROUP_TYPE_SET.has(controlType);
  const listenedTo = useIsControlListenedTo(props, uiGroupStateController, {
    actionListens: changeRunsAction,
  });
  const implicitReadOnlyWarnedRef = useRef(false);
  const implicitReadOnly = uiGroupStateController.hasValueProp && !listenedTo;
  if (implicitReadOnly && !props.readOnly) {
    if (import.meta.dev && !implicitReadOnlyWarnedRef.current) {
      implicitReadOnlyWarnedRef.current = true;
      console.warn(
        props.action
          ? `[${controlType}] is controlled (has "value" prop) and its "action" runs only when it is sent, so nothing hears a change made in it: it is read-only. ` +
              `Use "defaultValue" for a value it holds until sent, bind a "signal", or pass "uiAction" to take each change back into "value".`
          : `[${controlType}] is controlled (has "value" prop) but has no action handler. ` +
              `Use "defaultValue" for uncontrolled mode, or provide "action"/"uiAction".`,
      );
    }
    props.readOnly = true;
  }

  // Who pressed for the action the group is running, held in a SIGNAL and not
  // in render state: every control in the group reads it (to wear the group's
  // busy state when it is the one that asked), so as a plain context value a
  // new requester would force-re-render every one of them — a click on one row
  // of a selectable list re-rendering the whole list. The signal keeps the
  // context value stable; each control subscribes to its own "is it me"
  // computed (see loadingFromParent below), so a requester change re-renders
  // exactly the control it leaves and the one it lands on.
  const actionRequesterSignalRef = useRef(null);
  if (actionRequesterSignalRef.current === null) {
    actionRequesterSignalRef.current = signal(undefined);
  }
  const actionRequesterSignal = actionRequesterSignalRef.current;
  const [controlRootProps, controlgroupProps] = useInteractiveProps(props, {
    uiStateController: uiGroupStateController,
    boundAction,
    // here the state is derived from the children
    // so we don't have a value concept, nor readonly etc
    controlInfo: { controlType },
    listenersOn,
  });

  const { basePseudoState } = controlgroupProps;
  const disabled = basePseudoState[":disabled"];
  const [readOnly, readOnlyMessage] = readOnlyHandedDown(
    uiGroupStateController,
    basePseudoState[":read-only"],
  );
  const loading = basePseudoState[":-navi-loading"];

  const controlgroupChildrenWrapperProps = useMemo(
    () => ({
      uiGroupStateController,
      name: controlgroupProps.name,
      required: controlgroupProps.required,
      disabled,
      readOnly,
      readOnlyMessage,
      loading,
      boundAction,
      actionRequesterSignal,
    }),
    [
      uiGroupStateController,
      controlgroupProps.name,
      controlgroupProps.required,
      disabled,
      readOnly,
      readOnlyMessage,
      loading,
      boundAction,
      actionRequesterSignal,
    ],
  );

  return [
    controlRootProps,
    {
      ...controlgroupProps,
      "name": undefined, // useful to children, not the group itself
      "required": undefined, // useful to children, not the group itself
      // How many items the group accepts, read by its controller and by the
      // children asking whether there is still room for them. Not an attribute
      // any element wears: a <fieldset maxlength> means nothing.
      "maxLength": undefined,
      "onnavi_action_allowed": (e) => {
        actionRequesterSignal.value = e.detail.requester;
        if (isTypedGroup) {
          typedGroupAction.rest();
        }
        controlgroupProps.onnavi_action_allowed(e);
      },
      "navi-control-group": "",
    },
    controlgroupChildrenWrapperProps,
  ];
};

/**
 * What a control holds, read from the control itself.
 *
 * For a component built AROUND a control rather than instead of one — a
 * stepper wrapping a picker, a preview beside a field: the control keeps the
 * whole value story (`value` vs `defaultValue` vs `signal`, and what a form
 * makes of each), and this is how the wrapper knows what is in it without
 * having to tell that story a second time.
 *
 * Read from the DOM rather than from props on purpose: a value set from
 * anywhere — the control's own popup, a signal moved elsewhere, a paste —
 * comes back the same way, because every one of them ends in the same
 * navi_ui_state_change.
 *
 * @param {{current: HTMLElement}} ref - the control's own ref (the element
 *   given the `ref` prop, whatever the control renders around it).
 * @param {any} [uiStateInitial] - what to say before the control has mounted,
 *   which is the one moment the DOM cannot be asked.
 */
export const useControlUIState = (ref, uiStateInitial) => {
  const [uiState, setUIState] = useState(uiStateInitial);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return undefined;
    }
    return subscribeToControlUIState(element, setUIState);
  }, [ref]);
  return uiState;
};
/**
 * Calls `callback` with what the control `element` holds, right away and on
 * every change. Returns the teardown.
 */
export const subscribeToControlUIState = (element, callback) => {
  // The host, not the box around it: a control is a whole little tree (a
  // picker is a box holding an input) and the state is announced on the one
  // element that holds it. Same resolution every request goes through, see
  // ui_state_dom.js.
  const host = findControlHost(element) || element;
  // Asked once here rather than trusted from props: by the time this runs the
  // control has read its own value prop, its defaultValue and any signal it
  // was bound to, and settled which of them wins — the answer to that is on
  // the element.
  callback(getUIStateFromElement(host));
  const onUIStateChange = (e) => {
    callback(e.detail.value);
  };
  host.addEventListener("navi_ui_state_change", onUIStateChange);
  return () => {
    host.removeEventListener("navi_ui_state_change", onUIStateChange);
  };
};

/**
 * Like `useControlProps` but also establishes a 1:1 facade sync between the
 * picker's hidden input and the first child control inside the picker popup.
 *
 * Child → picker input: when the child's UI state changes, the picker input
 * is updated automatically (no `command="--navi-update"` needed on the child).
 *
 * Picker input → child: when the picker input is updated externally (e.g.
 * via `--navi-update` or `--navi-clear` from outside), the change is
 * propagated down to the child automatically.
 *
 * Returns a 3-tuple `[controlRootProps, controlHostProps, facadeChildrenProps]`.
 * Use `ControlFacadeChildrenWrapper` with the third element to wrap the popup
 * children — it resets field contexts and injects the facade controller:
 *
 * ```jsx
 * const [controlRootProps, controlHostProps, facadeChildrenProps] = useControlFacadeProps(props, options);
 * // …
 * <ControlFacadeChildrenWrapper {...facadeChildrenProps}>
 *   {children}
 * </ControlFacadeChildrenWrapper>
 * ```
 */
export const useControlFacadeProps = (props, options) => {
  const [controlRootProps, controlHostProps, { uiStateController }] =
    useControlProps(props, options);
  const facadeController = useUIFacadeStateController(props, uiStateController);
  return [controlRootProps, controlHostProps, { facadeController }];
};

/**
 * Wrapper for the popup children of a facade-backed picker.
 *
 * Resets all inherited field contexts (same as `ControlChildrenWrapper`) so
 * that children don't accidentally register as form participants of the outer
 * field. Additionally injects the facade controller as
 * `ParentUIStateControllerContext` so the first child control automatically
 * stays in sync with the picker input (bidirectional, without any explicit
 * `command` prop).
 *
 * Receives `facadeChildrenProps` — the third element of the tuple returned by
 * `useControlFacadeProps` — spread directly onto this component.
 */
export const ControlFacadeChildrenWrapper = ({
  children,
  facadeController,
}) => (
  <ControlChildrenWrapper uiStateController={facadeController}>
    {children}
  </ControlChildrenWrapper>
);

const useInteractiveProps = (
  props,
  {
    uiStateController,
    boundAction,
    controlInfo,
    listenersOn,
    nameOn,
    listenersCalledByReactions,
  },
) => {
  const { ref } = props;
  const [controlRootProps, controlHostProps] = splitControlProps(props, {
    listenersOn,
    nameOn,
    listenersCalledByReactions,
  });
  controlRootProps["navi-control"] = controlInfo.controlType;
  if (props.selfInteractions) {
    // One attribute, in the DOM, because that is where the claim is read from —
    // by the controls above and by the gesture readers below (see
    // self_interactions.js). The prop is the ergonomic form of it and nothing
    // more: an element an application draws itself writes the same attribute by
    // hand.
    controlRootProps[SELF_INTERACTIONS_ATTRIBUTE] =
      selfInteractionsAttributeValue(props.selfInteractions);
  }
  const { "navi-control-proxy-for": naviProxyFor } = props;
  controlHostProps["navi-control-proxy-for"] = naviProxyFor;
  controlHostProps["navi-control-host"] = controlInfo.controlType;

  const debugCommand = useDebugCommand();
  const debugAction = useDebugAction();
  const debugInteraction = useDebugInteraction();
  const debugFocus = useDebugFocus();

  // The very instance a run of this control is using, held in a SIGNAL because
  // the busy state below follows it: it is captured at navi_action_start and
  // released when the run settles (see onnavi_action_start).
  const runningActionSignalRef = useRef(null);
  if (runningActionSignalRef.current === null) {
    runningActionSignalRef.current = signal(null);
  }
  uiStateController.runningActionSignal = runningActionSignalRef.current;

  autofocus: {
    const { autoFocus, autoFocusVisible, autoFocusSelect } = props;
    const autoFocusProps = useAutoFocus(ref, autoFocus, {
      focusVisible: autoFocusVisible,
      autoSelect: autoFocusSelect,
    });
    Object.assign(controlHostProps, autoFocusProps);
  }
  main_props: {
    const { id, name, type } = props;
    Object.assign(controlHostProps, {
      id,
      name,
      type,
    });
  }
  control_state_props: {
    const controlDisabledFromAbove = useContext(DisabledContext);
    const controlReadOnlyFromAbove = useContext(ReadOnlyContext);
    const controlReadOnlyMessageFromAbove = useContext(ReadOnlyMessageContext);
    const controlRequired = useContext(RequiredContext);
    const controlLoadingFromAbove = useContext(LoadingContext);
    const isActionRequesterComputed = useIsActionRequesterComputed(ref);
    const parallelGuard = useContext(ParallelGuardContext);
    const parentAction = useContext(ActionContext);
    // The instance the run in flight is using when there is one, and only
    // then boundAction: boundAction can be a proxy following the UI state
    // signal, and that state moves while a run is out — a popup content
    // unmounting takes the group's value with it. The proxy would resolve to
    // the instance for the new value, which is idle, and the control would
    // stop waiting on a run that is still going. What it waits on is the run
    // it started, from navi_action_start to its settlement.
    const runningAction = uiStateController.runningActionSignal.value;
    // Only whether it runs: the whole status (useActionStatus) reads the params
    // too, which for a button inheriting its form's value are the form. A
    // control with no action of its own has none bound (null): nothing runs
    // until a press, and that run is runningAction.
    const actionRunning =
      (runningAction || boundAction)?.runningStateSignal.value === RUNNING;
    const networkPolicyReason = useNetworkPolicyReason();
    const {
      disabled,
      required,
      readOnly,
      loading,
      optimistic,
      actionStandalone,
      actionAbortable,
    } = props;

    // `whenSelfInteractionsBlocked="ignore"`: an affordance that writes nothing
    // to the control it sits in has no business inheriting that control's state
    // — a diskette saving a row into the reader's own address book stays
    // pressable on a game nobody may edit. Its own props still hold; only what
    // came from above is dropped (see self_interactions.js for the three modes).
    // A press that only leaves the popup it sits in writes nothing to the zone
    // around it either, so that zone being disabled, read-only or busy — or
    // holding a write the network policy keeps — does not hold it: the popup
    // answers the close itself. A read-only picker's popup then closes from its
    // own button as it does from a press outside, and refuses both alike when it
    // holds a change it cannot send or a run it cannot give up on.
    const zoneStateApplies =
      !selfInteractionsIgnoreBlock(props) &&
      !pressOnlyLeaves(controlInfo.controlType, props);
    // A press feeding nothing to the write around it — a travel, a page, a
    // uiAction, a function of its own — has nothing for the network policy to
    // keep: only its own verb holds it, as anywhere else. What the zone holds
    // for its own reasons (read-only, busy) still holds it.
    const asksNothingOfTheWrite = pressAsksNothingOfTheWrite(
      controlInfo.controlType,
      props,
      boundAction,
    );
    const controlDisabled = zoneStateApplies && controlDisabledFromAbove;
    const controlReadOnly =
      zoneStateApplies &&
      !(
        asksNothingOfTheWrite && controlReadOnlyFromAbove === "network-policy"
      ) &&
      controlReadOnlyFromAbove;
    const controlLoading = zoneStateApplies && controlLoadingFromAbove;

    const disabledResolved = disabled || controlDisabled;
    const requiredResolved = required || controlRequired;
    // Busy because the group above is running the action THIS control asked
    // for (a submit button wearing its form's submission), as opposed to busy
    // on its own say-so.
    const loadingFromParent = Boolean(
      controlLoading && isActionRequesterComputed?.value,
    );
    const loadingBase = loading || loadingFromParent;
    // Read-only because the selection above guards its length
    // (`maxLengthGuard`) and this one would make it longer: it can be pointed
    // at, focused and pressed — and answers why (see readonly_constraint.js) —
    // but cannot be taken.
    const readOnlyFromParentMaxLengthGuard = Boolean(
      zoneStateApplies &&
      uiStateController.parentUIStateController?.isChildBlockedByMaxLengthGuard?.(
        uiStateController,
      ),
    );
    // A write cannot leave under a network policy, so the control asking for
    // one — sitting in a form that does, or in what a held control holds (a
    // picker's popup) — refuses before the press and says why (see
    // network_policy.js): a press that looks accepted and fails after is what
    // the policy exists to avoid.
    const heldByNetworkPolicy =
      networkPolicyReason !== null &&
      ((boundAction !== null && isWriteAction(boundAction)) ||
        Boolean(
          zoneStateApplies &&
          !asksNothingOfTheWrite &&
          parentAction &&
          isWriteAction(parentAction),
        ) ||
        controlReadOnly === "network-policy");
    // Held back because the surface above already has as many runs in flight as
    // it allows (see parallel_guard.js). Only a control that would START one:
    // anything without an action of its own runs nothing and has nothing to
    // wait its turn for.
    const heldByParallelGuard = Boolean(
      zoneStateApplies &&
      parallelGuard &&
      props.action &&
      parallelGuard.blocks(uiStateController),
    );
    const readOnlyBase =
      readOnly ||
      controlReadOnly ||
      loadingBase ||
      readOnlyFromParentMaxLengthGuard ||
      heldByParallelGuard ||
      controlInfo.readOnlyUncontrolled ||
      heldByNetworkPolicy;
    // An optimistic control trusts its action to succeed: the state the user
    // just set stays visible and interactive while the action runs — no
    // loading, no readonly. On failure resetOnError rolls the state back and
    // the error callout says why.
    const actionLoading = optimistic ? false : actionRunning;
    const loadingResolved = loadingBase || actionLoading;
    const readOnlyResolved = readOnlyBase || actionLoading;
    // What READONLY_CONSTRAINT refuses for. The run of the control's own action
    // is BUSY_CONSTRAINT's, read live: readOnlyResolved is a render snapshot,
    // still read-only in the tick the run settles — the tick a form's
    // after-send `--navi-reset` asks the form to empty itself.
    uiStateController.readOnlyWithoutRun = Boolean(readOnlyBase);
    // The words of what made this control read-only from above, when it gave
    // some: read by READONLY_CONSTRAINT, and handed further down with the
    // read-only state (see readOnlyHandedDown).
    uiStateController.readOnlyMessageFromAbove = controlReadOnly
      ? controlReadOnlyMessageFromAbove
      : undefined;
    // Read-only, and what this control opens still opens: reading what is in
    // there changes nothing. Read by READONLY_CONSTRAINT, which lets an
    // interaction that only reads through on it.
    uiStateController.readOnlyOpens = Boolean(controlInfo.readOnlyOpens);
    // Both halves of "busy" that do not come from the bound action, kept apart
    // from each other and from it: BUSY_CONSTRAINT answers each from its own
    // live source rather than from the rendered aria-busy, which conflates all
    // three and is a frame behind. See its own comment.
    uiStateController.loadingFromOwnProp = Boolean(loading);
    // The group above waiting on something, which reaches every control in it:
    // each one is held for as long as that lasts, and "wait" is what they have
    // to say about it — not the read-only they wear to express it, which is a
    // settled word (see BUSY_CONSTRAINT and READONLY_CONSTRAINT).
    uiStateController.loadingFromAbove = Boolean(controlLoading);
    // Read by BUSY_CONSTRAINT: an optimistic control stays interactive while
    // its bound action runs (a new toggle replaces the run instead of waiting).
    uiStateController.optimistic = Boolean(optimistic);
    // Read by BUSY_CONSTRAINT: the wait belongs to this control alone. It is
    // busy for itself — the render, the second press, the callout — and nothing
    // above it is told, so a form still submits and a popup still closes over a
    // run that was meant to be left going.
    uiStateController.actionStandalone = Boolean(actionStandalone);
    // Read by BUSY_CONSTRAINT: the wait holds what is around it as always, and
    // the person waiting may end it — closing the popup this control holds
    // calls the run off instead of being refused (see popup_busy.js). Read off
    // the control the run belongs to, so a field or a submit inheriting a
    // form's wait inherits this with it.
    uiStateController.actionAbortable = Boolean(actionAbortable);
    useOwnRunAbortedOnLeave(uiStateController);
    useInteractionReportRefreshed(uiStateController, [
      disabledResolved,
      readOnlyResolved,
      loadingResolved,
      controlLoading,
    ]);

    Object.assign(controlHostProps, {
      "required": requiredResolved,
      "aria-busy": loadingResolved ? "true" : "false",
      "basePseudoState": {
        ":disabled": disabledResolved,
        ":read-only": readOnlyResolved,
        ":-navi-loading": loadingResolved,
        ...props.basePseudoState,
      },
    });
    if (controlInfo.readOnlySupported) {
      controlHostProps.readOnly = readOnlyResolved;
    } else {
      controlHostProps["aria-readonly"] = readOnlyResolved ? "true" : "false";
    }
    // Read by READONLY_CONSTRAINT to say how many runs are already out, and by
    // the action handlers below, which are where a run joins and leaves the
    // count (a labelled block away, hence through the controller). None for a
    // control without an action of its own, by the same rule as being held
    // back: what it runs (the noop every such control has, a link's
    // navigation) is nothing the guard counts, and would hold a slot for its
    // length.
    uiStateController.parallelGuard = props.action ? parallelGuard : null;
    if (heldByParallelGuard) {
      controlHostProps["data-readonly-reason"] = "parallel-guard";
    }
    if (heldByNetworkPolicy) {
      // Read by READONLY_CONSTRAINT; wins over any other reason the control
      // carries — nothing leaves, whatever else was holding it.
      controlHostProps["data-readonly-reason"] = "network-policy";
    }
    if (controlInfo.disabledSupported) {
      controlHostProps.disabled = disabledResolved;
    } else {
      controlHostProps["aria-disabled"] = disabledResolved ? "true" : "false";
      if (disabledResolved) {
        controlHostProps["inert"] = "";
      }
    }
    useControlStateToldToLabels(ref, {
      disabled: disabledResolved,
      readOnly: readOnlyResolved,
      required: requiredResolved,
      nameOn,
    });
    // Named on its root, the control is named by its labels' ids: they drop
    // their `for` for it (see control_label_state.js). A name the caller gives
    // wins.
    const labelledBy = useLabelledBy(nameOn === "root" ? props.id : undefined);
    if (
      labelledBy &&
      controlRootProps["aria-label"] === undefined &&
      controlRootProps["aria-labelledby"] === undefined
    ) {
      controlRootProps["aria-labelledby"] = labelledBy;
    }
  }
  ui_state_and_value: {
    const isCheckable = isCheckableInput(
      uiStateController.controlType,
      props.type,
    );
    Object.assign(controlHostProps, {
      onnavi_clear_ui_state: (e) => {
        uiStateController.clearUIState(e);
      },
      onnavi_reset_ui_state: (e) => {
        uiStateController.resetUIState(e);
      },
      onnavi_rollback_ui_state: (e) => {
        uiStateController.rollbackUIState(e);
      },
      onnavi_get_ui_state: (e) => {
        // `own`: what this control holds by itself, ignoring what a button
        // inherits from the control around it (see ownUIStateSignal).
        const uiStateSignal =
          e.detail.own && uiStateController.ownUIStateSignal
            ? uiStateController.ownUIStateSignal
            : uiStateController.uiStateSignal;
        e.detail.respondWith(uiStateSignal.peek());
      },
      onnavi_set_ui_state: (e) => {
        uiStateController.setUIState(e.detail.value, e);
      },
      onnavi_request_check: (e) => {
        if (isCheckable) {
          uiStateController.setUIState(uiStateController.value, e);
        } else {
          // warn?
        }
      },
      onnavi_request_uncheck: (e) => {
        if (isCheckable) {
          uiStateController.setUIState(undefined, e);
        } else {
          // warn?
        }
      },
    });
    // Mirror ui state handlers on the root so events dispatched on the root element
    // (e.g. from a commandfor targeting the picker button) reach the controller.
    Object.assign(controlRootProps, {
      onnavi_clear_ui_state: controlHostProps.onnavi_clear_ui_state,
      onnavi_reset_ui_state: controlHostProps.onnavi_reset_ui_state,
      onnavi_rollback_ui_state: controlHostProps.onnavi_rollback_ui_state,
      onnavi_get_ui_state: controlHostProps.onnavi_get_ui_state,
      onnavi_set_ui_state: controlHostProps.onnavi_set_ui_state,
      onnavi_request_check: controlHostProps.onnavi_request_check,
      onnavi_request_uncheck: controlHostProps.onnavi_request_uncheck,
    });
  }
  children_prop: {
    const { children } = props;
    // Children are returned raw so callers decide how to wrap them.
    // Use the returned ChildrenContextWrapper to reset field-specific contexts
    // (MessagePropsRef, ControlToInterface) around the content you render.
    Object.assign(controlHostProps, { children });
  }
  command_props: {
    Object.assign(controlHostProps, {
      onnavi_command: (e) => {
        props.onnavi_command?.(e);
        onNaviCommand(e, { debugCommand });
      },
    });
    // The control host (e.g. hidden input inside picker) listens for navi_command
    // via controlHostProps above. But when commandfor targets the control root (e.g.
    // the picker button), the event fires there instead. Putting onnavi_command on
    // controlRootProps — which ends up on the root element — lets the root handle it.
    // When root === host the spread order ensures
    // controlHostProps.onnavi_command takes precedence.
    Object.assign(controlRootProps, {
      onnavi_command: controlHostProps.onnavi_command,
    });
  }
  action_props: {
    const { action, actionErrorEffect, errorMapping } = props;
    const executeAction = useExecuteAction(ref, {
      errorEffect: actionErrorEffect,
      errorMapping,
    });
    // What the attribute says is that an action is there (see
    // findClosestControlWithAction); its text is a label. Peeked (toString),
    // because `.callSource` follows the params — for a button inheriting its
    // form's value, a re-render at every change of any field.
    const dataAction =
      action === undefined || boundAction === null
        ? undefined
        : String(boundAction);
    Object.assign(controlHostProps, {
      "data-action": dataAction,
    });
    Object.assign(controlRootProps, {
      "data-action": dataAction,
    });

    const {
      onCancel,
      cancelOnBlurInvalid,
      cancelOnEscape,
      onActionPrevented,
      onActionStart,
      onActionAborted,
      onActionError,
      onActionEnd,
      resetOnCancel,
      resetOnAbort,
      resetOnError,
      optimistic,
    } = props;
    // The DOM's word for the unconfirmed moment: an optimistic control paints
    // the value before the server accepts it, and stays interactive while the
    // run is out — aria-busy says "false" on purpose. This attribute is the
    // only trace of that moment, for an app that wants to dim or mark the
    // value until it is confirmed: `[data-optimistic]` on the control host and
    // its control root. Written at the run's boundaries rather than from
    // render: the bound action is a proxy following the UI state, so once the
    // state moves ahead of the running instance the proxy stops reporting the
    // run (same trap as the queue below).
    const syncOptimisticAttribute = (on) => {
      const el = ref.current;
      if (!el) {
        return;
      }
      const controlRoot = findControlRoot(el);
      const targets =
        controlRoot && controlRoot !== el ? [el, controlRoot] : [el];
      for (const target of targets) {
        if (on) {
          target.setAttribute("data-optimistic", "");
        } else {
          target.removeAttribute("data-optimistic");
        }
      }
    };
    const onFocusFromProps = controlHostProps.onFocus;
    Object.assign(controlHostProps, {
      onFocus: (e) => {
        onFocusFromProps?.(e);
        // Transfer programmatic focus to the delegate target (navi-focus-delegate or navi-control-proxy-for)
        const focusProxyTarget =
          findFocusDelegateTarget(e.currentTarget) ||
          findControlProxyTarget(e.currentTarget);
        if (focusProxyTarget) {
          const focusVisible = isMatchingFocusVisible(e.currentTarget);
          debugFocus(
            e,
            `focus event: redirecting to ${getElementSignature(focusProxyTarget)}.focus({ focusVisible: ${focusVisible} })`,
          );
          focusProxyTarget.focus({ focusVisible });
        }
      },
      onnavi_request_interaction: (e) => {
        onRequestInteraction(e, { debugInteraction });
      },
      onnavi_cancel: (e) => {
        const { reason } = e.detail;
        const isBlurInvalid = reason.startsWith("blur_invalid");

        if (resetOnCancel) {
          if (isBlurInvalid) {
            return;
          }
          dispatchRequestRollbackUIState(e.currentTarget, e);
          onCancel?.(e, reason);
          return;
        }
        if (isBlurInvalid) {
          if (!cancelOnBlurInvalid) {
            return;
          }
          if (
            // error prevent cancellation until the user closes it (or something closes it)
            e.detail.failedConstraintInfo.status === "error" &&
            e.detail.failedConstraintInfo.reportStatus !== "closed"
          ) {
            return;
          }
        }
        if (reason === "escape_key") {
          if (!cancelOnEscape) {
            return;
          }
        }
        onCancel?.(e, reason);
      },
      onnavi_action_prevented: onActionPrevented,
      onnavi_action_allowed: (e) => {
        if (e.detail.actionOrigin === "keyboard_shortcut") {
          // Run by the shortcut's own listener (see useKeyboardShortcuts).
          return;
        }
        if (e.detail.action === "auto") {
          // special case for the use case where form.requestSubmit is called
          e.detail.action = actionOfPress(boundAction, uiStateController);
        }
        // An optimistic control stays interactive while its action runs, so a
        // second request can arrive mid-run. The server must receive them in
        // order: the new request is queued (latest wins — the bound action
        // reads the UI state signal at run time, so what goes out is always
        // the current state) and goes out once the running one has truly
        // settled (see onnavi_action_start). The running action is asked to
        // abort — its outcome is already outdated — but aborting is only a
        // resource optimization (a fetch wired to the action's signal gets
        // cancelled): the server may have done the work anyway, and only the
        // settlement says which. So even aborted, the underlying work is
        // awaited before the queued request runs. See the abort section in
        // docs/actions.md.
        if (optimistic && uiStateController.actionInFlight) {
          debugAction(e, `queueing action (one already in flight)`);
          uiStateController.queuedActionAllowedEvent = e;
          // The instance captured at navi_action_start, NOT boundAction:
          // boundAction is a proxy following the UI state signal, and the UI
          // state has already moved to the new value by now — the proxy would
          // resolve to the instance for that new value, which is not the one
          // running.
          uiStateController.runningActionSignal
            .peek()
            ?.abort(`superseded by a newer request on this control`);
          return;
        }
        debugAction(e, `executing action ${e.detail.action.callSource}`);
        executeAction(e);
      },
      onnavi_action_start: (e) => {
        // The run this control currently waits on, identified by the
        // navi_action_allowed event that launched it (unique per execution,
        // carried by every navi_action_* event of that run).
        uiStateController.pendingActionEvent = e.detail.event;
        uiStateController.actionInFlight = true;
        // Given back to the guard it was counted in, whatever the control
        // holds by then: one that lost its action mid-run has no guard left
        // to name, and the slot would stay taken.
        const countedIn = uiStateController.parallelGuard;
        countedIn?.claim(uiStateController);
        // A group's is taken by whoever asks for its action (runGroupAction),
        // and a shortcut's run sends nothing of what the control holds.
        const runCommand =
          uiStateController.getChildControllers ||
          e.detail.actionOrigin === "keyboard_shortcut"
            ? null
            : uiStateController.takeCommandAwaitingAction();
        if (optimistic) {
          syncOptimisticAttribute(true);
        }
        // The very instance this run uses, resolved now — while the UI state
        // still holds the value the run was made for. detail.action may be a
        // proxy following that state, and by the time anyone wants to abort
        // this run (see the optimistic queue above), the state — and the
        // proxy's resolution — will have moved on.
        const runAction = e.detail.action;
        uiStateController.runningActionSignal.value =
          runAction.getCurrentAction?.() ?? runAction;
        // Fires when the run's underlying work has settled — even for an
        // aborted run, whose promise is awaited to completion (see
        // performRun in actions.js) — which is exactly what "the server is
        // done with it" means, and therefore when the queued request may go.
        e.detail.addSideEffect((outcome, outcomeEvent) => {
          uiStateController.actionInFlight = false;
          uiStateController.runningActionSignal.value = null;
          countedIn?.release(uiStateController);
          if (runCommand && !outcome.aborted && !("error" in outcome)) {
            // Once out of the batch settling the action: what the command
            // asks must not read it as still running (see
            // watchActionCompletion).
            queueMicrotask(runCommand);
          }
          // The outcome callbacks are told from here, the run's side effect,
          // and not from the onnavi_action_* handlers below: the run can
          // outlive this control (its own answer, written to a store the
          // parent reads, unmounts it one microtask before it settles), and
          // whoever wears the run — a parent's `loading` following these,
          // see 12_picker_card_demo.html — must hear it end all the same.
          // The handlers below keep what needs the element.
          if (outcome.aborted) {
            onActionAborted?.(outcomeEvent);
          } else if ("error" in outcome) {
            onActionError?.(outcome.error, outcomeEvent);
          } else {
            onActionEnd?.(outcome.data, outcomeEvent);
          }
          if (!ref.current) {
            // Left the page with the run out: the rollback the element
            // handlers below would have asked for has nobody to hear it.
            const rollsBack = outcome.aborted
              ? resetOnAbort &&
                !uiStateController.queuedActionAllowedEvent &&
                outcomeEvent.detail.event ===
                  uiStateController.pendingActionEvent
              : "error" in outcome && resetOnError;
            if (rollsBack) {
              rollBackLeftControl(uiStateController, outcomeEvent);
            }
          }
          const queuedEvent = uiStateController.queuedActionAllowedEvent;
          if (!queuedEvent) {
            syncOptimisticAttribute(false);
            return;
          }
          if (outcome.error) {
            // A failure abandons the queue: the UI is rolled back to the last
            // known state (resetOnError above), and what was queued was built
            // on top of the state that just failed.
            uiStateController.queuedActionAllowedEvent = null;
            syncOptimisticAttribute(false);
            return;
          }
          // A microtask later, not right here: this runs inside the batch()
          // that settles the action (see watchActionCompletion for the same
          // constraint).
          queueMicrotask(() => {
            // Cleared here, right before the dispatch, never earlier: between
            // the outcome and this microtask a render can slip in (the echo
            // of what the settled run committed), and the external-state gate
            // in ui_state_controller.js must still see work in flight or it
            // would overwrite the UI state the queued request is about to
            // send.
            uiStateController.queuedActionAllowedEvent = null;
            executeAction(queuedEvent);
          });
        });
        onActionStart?.(e);
      },
      onnavi_action_abort: (e) => {
        // Only an abort that leaves the control with nothing left to do may
        // reset the UI state. An abort whose run was superseded — a queued
        // request waits behind it (optimistic), or a newer run already
        // started — must leave the state alone: it belongs to the newer
        // request, resetting would throw away what the user just set.
        const superseded =
          Boolean(uiStateController.queuedActionAllowedEvent) ||
          e.detail.event !== uiStateController.pendingActionEvent;
        if (!superseded) {
          uiStateController.forgetLastActionValue?.();
        }
        if (resetOnAbort && !superseded) {
          dispatchRequestRollbackUIState(e.currentTarget, e);
        }
      },
      onnavi_action_error: (e) => {
        const { error } = e.detail;
        debugAction(e, `action error`, error);
        if (import.meta.dev) {
          warnOnWriteHeldAfterPress(uiStateController, e);
        }
        uiStateController.forgetLastActionValue?.();
        if (resetOnError) {
          dispatchRequestRollbackUIState(e.currentTarget, e);
        }
        uiStateController.onActionError(e);
      },
      onnavi_action_end: (e) => {
        if (!isDebugNoop(debugAction)) {
          debugAction(
            e,
            `action end with data: ${stringifyForDisplay(e.detail.data)}`,
          );
        }
        controlRootProps.onnavi_action_end?.(e);
        uiStateController.onActionEnd(e);

        // Auto-trigger the parent group's action after the leaf action
        // completes, for the groups that ARE one control made of parts: a
        // radio or checkbox group, a wheel group (an hour wheel settling is
        // the time settling). The parent has already aggregated the new
        // state by now, so uiStateSignal is correct. One level only: the
        // parent's own action end does not climb further unless that parent
        // is itself such a group.
        const parentController = uiStateController.parentUIStateController;
        if (
          parentController &&
          AUTO_ACTION_GROUP_TYPE_SET.has(parentController.controlType)
        ) {
          runGroupAction(parentController, e, {
            requester: e.detail.requester,
          });
        }
      },
    });
  }
  // controlHostProps is a curated subset of props with resolved values applied
  // (e.g. readOnly resolved from context + action loading). The constraints
  // read off uiStateController.controlHostProps at runtime (e.g. DISABLED_CONSTRAINT,
  // the readonly reason), so pointing the controller at controlHostProps keeps
  // those reads current without any extra bookkeeping.
  const firstRender = uiStateController.controlHostProps === undefined;
  uiStateController.controlHostProps = controlHostProps;
  // The action itself, not just what the last render made of it: its running
  // state is a signal and changes the instant the action settles, while
  // controlHostProps above is a snapshot of the render before that. Anything
  // asked "is this control busy?" in that same tick — the interaction gate, on
  // an action's own completion side effect — has to read the signal to get an
  // answer that is not one frame late (see BUSY_CONSTRAINT).
  uiStateController.boundAction = boundAction;
  // "This id is that controller", stated on every render: a Suspense boundary
  // parking a subtree runs every hook cleanup below it — the unregistration
  // included — while the controllers themselves survive, and readers look a
  // controller up by id while rendering, before any effect can run again.
  // Placed after controlHostProps is set, which the constraints read.
  onUIStateControllerCreated(uiStateController);
  if (firstRender) {
    uiStateController.rules.validation.checkValidity();
  }

  return [controlRootProps, controlHostProps];
};

/*
 * What a control keeps from one render to the next — a ref callback, an effect,
 * a computed — is created in the hooks below, each taking only what it reads,
 * and never in useControlProps or useInteractiveProps themselves. Their
 * handlers read `props`, and every closure created in a function holds the
 * same context (see useRenderScope in ui_state_controller.js): an effect
 * written there would keep the props of the render that created it, with their
 * children, for as long as its deps hold.
 */
const useInputListenersRef = (
  ref,
  {
    uiStateController,
    applyEventReaction,
    isTypedField,
    actionEvent,
    actionAfterChange,
    actionDebounce,
    hasNaviChangeEventReaction,
    debugInteraction,
  },
) => {
  // The input effect is installed once per element/options while the reaction
  // closures (boundAction, custom reactions) are per-render: read through a
  // ref so the effect always fires the current render's reaction.
  const applyEventReactionRef = useRef();
  applyEventReactionRef.current = applyEventReaction;
  const refCallback = useCallback(
    (field) => {
      const removeInputCancel = isTypedField
        ? addInputCancel(field, uiStateController)
        : undefined;
      const removeInputEffect =
        hasNaviChangeEventReaction && actionEvent !== "custom"
          ? addInputEffect(
              field,
              (e) => applyEventReactionRef.current("naviChange", e),
              {
                waitForChange: actionAfterChange,
                debounce: actionDebounce,
                debugInteraction,
              },
            )
          : undefined;
      return () => {
        removeInputCancel?.();
        removeInputEffect?.();
      };
    },
    [
      isTypedField,
      actionEvent,
      actionAfterChange,
      actionDebounce,
      hasNaviChangeEventReaction,
      ref,
    ],
  );
  return useComposeElementRef(refCallback, ref);
};
// Whether this control is the one whose press the group's action is wearing.
// The group holds that element in a SIGNAL (see useControlgroupProps),
// subscribed to through a per-control computed rather than read raw: `.value`
// read directly would re-render every control of the group on each new
// requester — the computed's boolean only changes for the control the requester
// leaves and the one it lands on.
const useIsActionRequesterComputed = (ref) => {
  const parentActionRequesterSignal = useContext(ActionRequesterContext);
  return useMemo(
    () =>
      parentActionRequesterSignal
        ? computed(() => parentActionRequesterSignal.value === ref.current)
        : null,
    [parentActionRequesterSignal],
  );
};
// Nobody is left waiting on a run declared givable-up once the control
// that started it leaves the page: called off as a closing popup would.
// Only the run it started itself (a field leaving a form that sends leaves
// the form's run alone), and only while it runs: an answer that removes
// the control has completed the run by the time the page renders it away.
// A suspension parking the page runs this cleanup too (preact parks a
// subtree by running its effect cleanups), so it counts as a leave.
const useOwnRunAbortedOnLeave = (uiStateController) => {
  useLayoutEffect(
    () => () => {
      if (!uiStateController.actionAbortable || uiStateController.optimistic) {
        return;
      }
      const ownRun = uiStateController.runningActionSignal.peek();
      if (ownRun && ownRun.runningStateSignal.peek() === RUNNING) {
        ownRun.abort("the control holding the run was removed");
      }
    },
    [uiStateController],
  );
};
// What the interaction rule last refused is only true while the control is
// held; the state it was read from moves with `interactivityDeps` (see
// refreshReport).
const useInteractionReportRefreshed = (
  uiStateController,
  interactivityDeps,
) => {
  useLayoutEffect(() => {
    uiStateController.rules.interaction.refreshReport(
      new CustomEvent("interactivity_change"),
    );
  }, [...interactivityDeps, uiStateController]);
};
// Inform any associated label of our state (connected, disabled, readOnly,
// required — a Label with requiredIndicator marks itself from it rather
// than being told twice what the control already knows), through both
// channels a label can be reached by: a DOM event on the labels the element
// itself hands over (a wrapping <label>, or a label[for] on a native form
// element), and a publication under this control's id for the labels that
// only know it by that (see control_label_state.js).
const useControlStateToldToLabels = (
  ref,
  { disabled, readOnly, required, nameOn },
) => {
  // The id is remembered rather than re-read at unmount time: ref.current is
  // often already null by then, and the labels subscribed under that id would
  // stay told about a control that no longer exists.
  const publishedIdRef = useRef(null);
  // The labels last told about this control are the ones told it is gone:
  // asked again at unmount, the DOM would scan the document once more per
  // control (see getAssociatedLabels), and a page of controls leaving
  // together pays it once each.
  const toldLabelsRef = useRef(NO_LABELS);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const readOnlyForced = element.hasAttribute("data-readonly-forced");
    const controlState = {
      disabled,
      readOnly: readOnlyForced ? false : readOnly,
      required,
      nameOn,
    };
    const labels = getAssociatedLabels(element);
    toldLabelsRef.current = labels;
    for (const label of labels) {
      label.dispatchEvent(
        new CustomEvent("navi_control_state", { detail: controlState }),
      );
    }
    publishedIdRef.current = element.id;
    publishControlStateToLabels(element.id, controlState);
  }, [disabled, readOnly, required, ref]);
  useLayoutEffect(() => {
    return () => {
      for (const label of toldLabelsRef.current) {
        label.dispatchEvent(new CustomEvent("navi_control_disconnected"));
      }
      unpublishControlStateToLabels(publishedIdRef.current);
    };
  }, []);
};
const useLabelledBy = (id) => {
  const [labelledBy, setLabelledBy] = useState();
  useLayoutEffect(() => {
    if (!id) {
      return undefined;
    }
    return subscribeToControlLabels(id, setLabelledBy);
  }, [id]);
  return labelledBy;
};

const NAME_ATTRIBUTE_SET = new Set(["aria-label", "aria-labelledby"]);
const splitControlProps = (
  props,
  { listenersOn, nameOn, listenersCalledByReactions },
) => {
  const { ref } = props;
  const controlHostProps = {
    ref,
  };
  const controlRootProps = {};
  for (const key of Object.keys(props)) {
    if (nameOn === "root" && NAME_ATTRIBUTE_SET.has(key)) {
      controlRootProps[key] = props[key];
      continue;
    }
    const attributeName = controlAttributeFromProp(key);
    if (attributeName) {
      controlHostProps[attributeName] = props[key];
      continue;
    }
    if (isControlProp(key)) {
      continue;
    }
    if (listenersCalledByReactions?.has(key)) {
      continue;
    }
    if (listenersOn === "host" && isDomListenerProp(key)) {
      controlHostProps[key] = props[key];
      continue;
    }
    controlRootProps[key] = props[key];
  }
  return [controlRootProps, controlHostProps];
};
// A press on a link the reader sends elsewhere — a new tab, a new window, a
// download (see pressOpensElsewhere) — is the browser's alone: the reader stays
// on this page, so nothing the press would do here runs, not the ui action,
// the command or the action. A button drawn as a link (`<Button route>`) is a
// link here. A refused press is still refused: only what it would run is left
// out.
const pressIsTheBrowsers = (control, event) =>
  Boolean(control?.matches("a[href]")) && pressOpensElsewhere(event);

// What a press leaving a popup asks for: closing it, or cancelling it. Only on
// a button or a link running nothing of its own — one with an action writes,
// wherever it then leads, and on a field or a form `command` is what follows
// the value it writes.
const LEAVING_COMMAND_SET = new Set(["--navi-close", "--navi-cancel"]);
const pressOnlyLeaves = (controlType, props) =>
  (controlType === "button" || controlType === "link") &&
  LEAVING_COMMAND_SET.has(props.command) &&
  !props.action;
// What these commands move reads only the person's place: the slide shown,
// the item pointed at, the scroll, the page (see commands.js).
const COMMANDS_ASKING_NOTHING_OF_THE_WRITE = new Set([
  "--navi-right",
  "--navi-left",
  "--navi-down",
  "--navi-up",
  "--navi-previous",
  "--navi-next",
  "--navi-first",
  "--navi-last",
  "--navi-go-to-slide",
  "--navi-back",
  "--navi-scroll",
  "--navi-nav-to",
  "--navi-nav-back",
  "--navi-nav-back-to",
]);

// A control held by a network policy refuses before the press and says why —
// when navi can see that its action writes. A function action is opaque: the
// write it calls is held only once the press went through, and the person
// reads a failure where a refusal was due. Said once per control, with the
// verb the policy held.
const writeHeldAfterPressWarnedSet = new WeakSet();
const warnOnWriteHeldAfterPress = (uiStateController, actionErrorEvent) => {
  const { error, action } = actionErrorEvent.detail;
  if (!isNetworkPolicyError(error) || !isWriteVerb(error.verb)) {
    return;
  }
  if (action && isWriteAction(action)) {
    return;
  }
  if (writeHeldAfterPressWarnedSet.has(uiStateController)) {
    return;
  }
  writeHeldAfterPressWarnedSet.add(uiStateController);
  const element = actionErrorEvent.currentTarget;
  console.warn(
    `[navi] the network policy held a ${error.verb} after the press on ${element ? getElementSignature(element) : `a "${uiStateController.controlType}"`}: its action is a function, and navi cannot see that it writes. ` +
      `Declare actionVerb="${error.verb}" on it, and it is held before the press, saying why (docs/network_policy.md).`,
  );
};

// What a press runs. A control with no action of its own runs one that does
// nothing: that run is what gives it navi_action_* events of its own (a group's
// part ending its run is when the group's action follows, see
// auto_group_action). Made at the first press that needs it, then kept with the
// control: its running state and an abort are this control's.
const actionOfPress = (boundAction, uiStateController) => {
  if (boundAction) {
    return boundAction;
  }
  let { placeholderAction } = uiStateController;
  if (!placeholderAction) {
    placeholderAction = createPlaceholderAction();
    uiStateController.placeholderAction = placeholderAction;
  }
  return placeholderAction;
};

// A press on a button or a link that feeds nothing to the write it sits in.
// A field always feeds it, and so does a command sending, updating or opening
// what holds it. An action of its own is held by its own verb — `actionVerb`
// on a function — wherever the button stands.
const pressAsksNothingOfTheWrite = (controlType, props, boundAction) => {
  if (controlType !== "button" && controlType !== "link") {
    return false;
  }
  const { command, action } = props;
  if (
    command &&
    !COMMANDS_ASKING_NOTHING_OF_THE_WRITE.has(command.split(":")[0])
  ) {
    return false;
  }
  if (action) {
    return !isWriteAction(boundAction);
  }
  return Boolean(
    command ||
    props.uiAction ||
    props.href !== undefined ||
    controlType === "link",
  );
};

// An Enter's implicit submission is the form's `submit`, fired from the key's
// default action within the task of its keydown. Stopped there rather than by
// preventing the keydown, which would cancel every default of that key at once
// (a datalist choice with the submission). Ahead of the form's own listeners:
// capture, on the form itself.
const refuseImplicitSubmission = (form) => {
  const onsubmit = (submitEvent) => {
    submitEvent.preventDefault();
    submitEvent.stopImmediatePropagation();
  };
  form.addEventListener("submit", onsubmit, { capture: true, once: true });
  setTimeout(() => {
    form.removeEventListener("submit", onsubmit, { capture: true });
  });
};

// `onPointerDown`, `onFocusOut`… but not navi's own events (`onnavi_command`),
// which keep the element they are dispatched on.
const isDomListenerProp = (key) => /^on[A-Z]/.test(key);

const isCheckableInput = (controlType, typeProp) =>
  controlType === "input" && (typeProp === "radio" || typeProp === "checkbox");

// The labels the DOM itself can hand over: a wrapping <label>, or a label[for]
// pointing at a native form element. Everything else — a label[for] on a
// non-native control — goes through control_label_state.js instead, which knows
// the pairing without asking the document for it.
// `element.labels` is answered by scanning the element's whole tree, per
// control, and a page mounting a hundred controls scans it a hundred times.
// The <label>s of a document are kept by the browser until its DOM changes, and
// a commit's layout effects all run on the same DOM: the ones naming this
// control (`label.control`, which is what `labels` is made of) are found among
// those few instead.
const NO_LABELS = [];
const getAssociatedLabels = (element) => {
  if (!element || !element.labels) {
    return NO_LABELS;
  }
  const root = element.getRootNode();
  if (root.nodeType !== Node.DOCUMENT_NODE) {
    return Array.from(element.labels);
  }
  let labels = NO_LABELS;
  for (const label of root.getElementsByTagName("label")) {
    if (label.control === element) {
      if (labels === NO_LABELS) {
        labels = [];
      }
      labels.push(label);
    }
  }
  return labels;
};
