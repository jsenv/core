/**
 * When a group that is ONE value written in several fields (InputDuration,
 * SpinGroup) runs its action.
 *
 * - Typed: once the keyboard leaves the group, or at Enter (which sends the
 *   group on its own). Not at each key, whose values are not all ones somebody
 *   meant ("1" on the way to "14"), nor when a field is left for the next one:
 *   a running action makes the group read-only, and the minutes would refuse
 *   what is being typed in them.
 * - Anything else (a chevron, an arrow key, a paste over the whole group): at
 *   once, since that value is one somebody meant, and under a finger it is
 *   reached without the keyboard ever being there to leave.
 */

import { findEvent } from "@jsenv/dom";
import { useLayoutEffect, useRef } from "preact/hooks";

import { compareTwoJsValues } from "../utils/compare_two_js_values.js";
import { findControlRoot } from "./control_dom.js";
import { somebodyActedOnTheGroup } from "./ui_state_controller.js";

const VALUE_UNKNOWN = Symbol("value_unknown");

/**
 * @param {boolean} follows Whether this group runs its action on a change.
 * @param {(groupController: object, event: Event) => void} runGroupAction
 */
export const useTypedGroupAction = (follows, runGroupAction) => {
  const typedGroupActionRef = useRef(null);
  if (!typedGroupActionRef.current) {
    typedGroupActionRef.current = createTypedGroupAction(runGroupAction);
  }
  const typedGroupAction = typedGroupActionRef.current;
  typedGroupAction.follows = follows;
  useTypedGroupLeft(typedGroupAction, follows);
  return typedGroupAction;
};

const useTypedGroupLeft = (typedGroupAction, follows) => {
  useLayoutEffect(() => {
    if (!follows) {
      return undefined;
    }
    const { groupController } = typedGroupAction;
    const groupEl = groupController.ref.current;
    const rootEl = findControlRoot(groupEl) || groupEl;
    typedGroupAction.rest();
    const onFocusIn = (e) => {
      if (!rootEl.contains(e.relatedTarget)) {
        typedGroupAction.enter();
      }
    };
    const onFocusOut = (e) => {
      if (rootEl.contains(e.relatedTarget)) {
        return;
      }
      if (rootEl.contains(document.activeElement)) {
        // The window lost the focus: the field has it back with the window.
        return;
      }
      if (rootEl.closest("[inert]")) {
        // Taken away by the page, not left by the user.
        return;
      }
      typedGroupAction.leave();
    };
    rootEl.addEventListener("focusin", onFocusIn);
    rootEl.addEventListener("focusout", onFocusOut);
    return () => {
      rootEl.removeEventListener("focusin", onFocusIn);
      rootEl.removeEventListener("focusout", onFocusOut);
    };
  }, [follows]);
};

const createTypedGroupAction = (runGroupAction) => {
  // What the group held the last time there was nothing to send.
  let valueAtRest = VALUE_UNKNOWN;
  let typedEvent = null;
  let stepEvent = null;
  // Outlives typedEvent when the run was refused: what is refused stays on
  // screen, to be corrected.
  let typedUnsent = false;

  const run = (event) => {
    const { groupController } = typedGroupAction;
    typedEvent = null;
    if (
      valueAtRest !== VALUE_UNKNOWN &&
      compareTwoJsValues(groupController.uiState, valueAtRest)
    ) {
      typedUnsent = false;
      return;
    }
    valueAtRest = groupController.uiState;
    runGroupAction(groupController, event);
  };

  const typedGroupAction = {
    follows: false,
    groupController: null,
    onUIAction: (uiState, e) => {
      if (!typedGroupAction.follows) {
        return;
      }
      if (!somebodyActedOnTheGroup(e)) {
        // While something typed waits, this may be that very value coming back
        // down to a controlled group: it still has to go out. A value the
        // owner put in its place (state_prop_change) leaves nothing to send.
        if (!typedEvent || e.type === "state_prop_change") {
          typedGroupAction.rest();
        }
        return;
      }
      if (findEvent(e, isTypingEvent)) {
        typedEvent = e;
        typedUnsent = true;
        return;
      }
      if (!stepEvent) {
        // Once the change is over: the group's command, set aside for this
        // action, is not there yet.
        queueMicrotask(() => {
          const event = stepEvent;
          stepEvent = null;
          run(event);
        });
      }
      stepEvent = e;
    },
    enter: () => {
      if (!typedEvent && valueAtRest !== VALUE_UNKNOWN) {
        typedGroupAction.rest();
      }
    },
    leave: () => {
      if (typedEvent) {
        run(typedEvent);
      }
    },
    // The value held is the one to compare the next change with: it was handed
    // to the group, or it just went out.
    rest: () => {
      typedEvent = null;
      typedUnsent = false;
      valueAtRest = typedGroupAction.groupController.uiState;
    },
    // A run refused or called off sent nothing: the same value is one to send.
    forget: () => {
      valueAtRest = VALUE_UNKNOWN;
    },
    holdsTypedChange: () => typedUnsent,
  };
  return typedGroupAction;
};

const isTypingEvent = (e) => e.type === "input" && e.isTrusted;
