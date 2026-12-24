import { activeElementSignal, getKeyboardEventDefaultAction } from "@jsenv/dom";
import { effect, signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";

import { useAction } from "../action/use_action.js";
import { useExecuteAction } from "../action/use_execute_action.js";
import { isPressOnLayerOver } from "../control/interaction/press_target.js";
import {
  dispatchRequestAction,
  tryActionAfterInteractionAllowed,
} from "../control/rules/control_action.js";
import { dispatchRequestInteraction } from "../control/rules/control_interaction.js";
import { keyMapping } from "./keyboard_key_meta.js";
import { isMac } from "./os.js";
import { useActionEvents } from "./use_action_events.js";

export const activeShortcutsSignal = signal([]);
const shortcutsMap = new Map();

const areShortcutsEqual = (shortcutA, shortcutB) => {
  return (
    shortcutA.key === shortcutB.key &&
    shortcutA.description === shortcutB.description &&
    // What is shown of it is whether it may answer; a function, usually a new
    // one per render, is asked at the press.
    Boolean(shortcutA.enabled) === Boolean(shortcutB.enabled)
  );
};

const areShortcutArraysEqual = (arrayA, arrayB) => {
  if (arrayA.length !== arrayB.length) {
    return false;
  }

  for (let i = 0; i < arrayA.length; i++) {
    if (!areShortcutsEqual(arrayA[i], arrayB[i])) {
      return false;
    }
  }

  return true;
};

const updateActiveShortcuts = () => {
  const activeElement = activeElementSignal.peek();
  const currentActiveShortcuts = activeShortcutsSignal.peek();
  const activeShortcuts = [];
  for (const [element, { shortcuts }] of shortcutsMap) {
    if (element === activeElement || element.contains(activeElement)) {
      activeShortcuts.push(...shortcuts);
    }
  }

  // Only update if shortcuts have actually changed
  if (!areShortcutArraysEqual(currentActiveShortcuts, activeShortcuts)) {
    activeShortcutsSignal.value = activeShortcuts;
  }
};
effect(() => {
  // eslint-disable-next-line no-unused-expressions
  activeElementSignal.value;
  updateActiveShortcuts();
});
const addShortcuts = (element, shortcuts) => {
  shortcutsMap.set(element, { shortcuts });
  updateActiveShortcuts();
};
const removeShortcuts = (element) => {
  shortcutsMap.delete(element);
  updateActiveShortcuts();
};

/**
 * Runs actions on key presses, while the focus is on an element or inside it. A key the
 * focused element has a use for (typing, the caret of a field) stays its own, and one
 * pressed in a popup opened from there is not heard.
 *
 * @param {{ current: Element }} elementRef - What listens. It must be able to hold the
 *   focus, or contain what does.
 * @param {Array<{
 *   key: string | { mac: string, other: string } | ((event: KeyboardEvent) => string | undefined),
 *   action?: Function | object,
 *   handler?: (event: KeyboardEvent) => any,
 *   enabled?: boolean | ((event: KeyboardEvent) => boolean),
 *   description?: string,
 *   onStart?: Function,
 *   onAbort?: Function,
 *   onError?: Function,
 *   onEnd?: Function,
 * }>} shortcuts - The same number of them at every render: use `enabled` to turn one off.
 *   - `key`: a combination, `"command+shift+z"`. `command` is Control outside a Mac.
 *     `"a-z"` and `"0-9"` are ranges, pressed without a modifier; `"character"` is any
 *     key writing one, capitals and punctuation included, space excepted.
 *   - `action`: receives the keyboard event; while one runs, the others are not heard
 *     (`allowConcurrentActions`). `handler` replaces it: returning `false` prevents the
 *     browser's default.
 * @param {object} [options]
 * @param {string} [options.closestFocusableSelector] - Listen on this ancestor of the
 *   element rather than on it.
 * @param {boolean} [options.allowConcurrentActions]
 */
export const useKeyboardShortcuts = (
  elementRef,
  shortcuts,
  {
    onActionPrevented,
    onActionStart,
    onActionAbort,
    onActionError,
    onActionEnd,
    allowConcurrentActions,
    closestFocusableSelector,
  } = {},
) => {
  if (!elementRef) {
    throw new Error(
      "useKeyboardShortcuts requires an elementRef to attach shortcuts to.",
    );
  }

  const executeAction = useExecuteAction(elementRef);
  const shortcutActionIsBusyRef = useRef(false);
  useActionEvents(elementRef, {
    actionOrigin: "keyboard_shortcut",
    onPrevented: onActionPrevented,
    onAllowed: (actionEvent) => {
      const { shortcut } = actionEvent.detail.meta || {};
      if (!shortcut) {
        // not a shortcut (an other interaction triggered the action, don't request it again)
        return;
      }
      // action can be a function or an action object, whem a function we must "wrap" it in a function returning that function
      // otherwise setState would call that action immediately
      // setAction(() => actionEvent.detail.action);
      executeAction(actionEvent, {
        requester: document.activeElement,
      });
    },
    onStart: (e) => {
      const { shortcut } = e.detail.meta || {};
      if (!shortcut) {
        return;
      }
      if (!allowConcurrentActions) {
        shortcutActionIsBusyRef.current = true;
      }
      shortcut.onStart?.(e);
      onActionStart?.(e);
    },
    onAbort: (e) => {
      const { shortcut } = e.detail.meta || {};
      if (!shortcut) {
        return;
      }
      shortcutActionIsBusyRef.current = false;
      shortcut.onAbort?.(e);
      onActionAbort?.(e);
    },
    onError: (error, e) => {
      const { shortcut } = e.detail.meta || {};
      if (!shortcut) {
        return;
      }
      shortcutActionIsBusyRef.current = false;
      shortcut.onError?.(error, e);
      onActionError?.(error, e);
    },
    onEnd: (e) => {
      const { shortcut } = e.detail.meta || {};
      if (!shortcut) {
        return;
      }
      shortcutActionIsBusyRef.current = false;
      shortcut.onEnd?.(e);
      onActionEnd?.(e);
    },
  });

  for (const shortcut of shortcuts) {
    shortcut.action = useAction(shortcut.action);
  }
  const onKeyDown = createOnKeyDownForShortcutArray(shortcuts, {
    busyRef: shortcutActionIsBusyRef,
  });
  // One listener for as long as the element is the same, calling what the last
  // render made: the shortcuts are closures, new at each render.
  const onKeyDownRef = useRef();
  const uninstallRef = useRef();
  const installedOnRef = useRef();
  useEffect(() => {
    onKeyDownRef.current = onKeyDown;
    const element = elementRef.current;
    const focusableElement =
      element && closestFocusableSelector
        ? element.closest(closestFocusableSelector)
        : element;
    if (focusableElement !== installedOnRef.current) {
      uninstallRef.current?.();
      if (focusableElement) {
        const listener = (e) => onKeyDownRef.current(e);
        focusableElement.addEventListener("keydown", listener);
        installedOnRef.current = focusableElement;
        uninstallRef.current = () => {
          focusableElement.removeEventListener("keydown", listener);
          removeShortcuts(focusableElement);
          installedOnRef.current = undefined;
          uninstallRef.current = undefined;
        };
      }
    }
    if (focusableElement) {
      addShortcuts(focusableElement, shortcuts);
    }
  });
  useEffect(() => {
    return () => {
      uninstallRef.current?.();
    };
  }, []);
};

const createOnKeyDownForShortcutArray = (
  shortcuts,
  { busyRef, ownsTarget } = {},
) => {
  const shortcutsCopy = [];
  for (const shortcutCandidate of shortcuts) {
    shortcutsCopy.push({
      ...shortcutCandidate,
      handler: (keyboardEvent) => {
        if (shortcutCandidate.handler) {
          const returnValue = shortcutCandidate.handler(keyboardEvent);
          // A shortcut handler returns either a plain false/null/undefined
          // (no interaction to dispatch — e.g. the shortcut didn't apply
          // given some runtime check), or the same { name, allowed,
          // prevented, ... } shape dispatchRequestInteraction itself takes,
          // which needs an actual dispatch to ever run its `allowed`/
          // `prevented` callbacks.
          if (!returnValue || typeof returnValue !== "object") {
            return returnValue;
          }
          return dispatchRequestInteraction(keyboardEvent.currentTarget, {
            event: keyboardEvent,
            ...returnValue,
          });
        }
        if (busyRef?.current) {
          return false;
        }
        const { action } = shortcutCandidate;
        const actionWithEvent = action.bindParams(keyboardEvent);
        const element = keyboardEvent.currentTarget;
        const actionOptions = {
          event: keyboardEvent,
          requester: document.activeElement,
          action: actionWithEvent,
          actionOrigin: "keyboard_shortcut",
          meta: {
            shortcut: shortcutCandidate,
          },
        };
        if (element.__uiStateController__) {
          return dispatchRequestAction(element, {
            name: "keyboard_shortcut",
            ...actionOptions,
          });
        }
        // Not a control: there is no gate to ask.
        return tryActionAfterInteractionAllowed(element, actionOptions);
      },
    });
  }

  return (keyboardEvent) => {
    return applyKeyboardShortcuts(shortcutsCopy, keyboardEvent, {
      ownsTarget,
    });
  };
};
/**
 * A key pressed in a popup nested in the listening element is not offered to
 * these shortcuts: see applyKeyboardShortcuts.
 *
 * @param {object} shortcuts
 * @param {object} [options]
 * @param {(target: Element) => boolean} [options.ownsTarget] Whether a
 *   descendant the key was pressed in is one the shortcuts speak for, so its
 *   native behavior (the caret, typing) is theirs to take. Without it only the
 *   listening element itself is; a descendant keeps every key it has a use for.
 */
export const createOnKeyDownForShortcuts = (shortcuts, { ownsTarget } = {}) => {
  const shortcutsArray = [];
  for (const key of Object.keys(shortcuts)) {
    const value = shortcuts[key];
    const shortcut = { key };
    if (typeof value === "function") {
      shortcut.handler = value;
    } else if (typeof value === "object" && value !== null) {
      Object.assign(shortcut, value);
    }
    shortcutsArray.push(shortcut);
  }
  return createOnKeyDownForShortcutArray(shortcutsArray, { ownsTarget });
};

const applyKeyboardShortcuts = (shortcuts, keyboardEvent, { ownsTarget }) => {
  const currentTarget = keyboardEvent.currentTarget;
  const target = keyboardEvent.target;
  // A popup stays a DOM descendant of what it was written in, so a key pressed
  // in it bubbles through boxes the reader cannot reach while it is open. Those
  // boxes have no shortcut to answer it with: an arrow in a sheet does not walk
  // the slides behind it, and Escape closes the popup it was pressed in.
  if (isPressOnLayerOver(target, currentTarget)) {
    return null;
  }
  let canIntercept;
  if (target === currentTarget) {
    // the event occurs on the element itself so we are sure we won't interfere with native behaviors of child elements
    canIntercept = true;
  } else if (ownsTarget && ownsTarget(target)) {
    canIntercept = true;
  } else {
    // we need to check if the default action is something that we can allow to be intercepted
    const defaultAction = getKeyboardEventDefaultAction(keyboardEvent);
    canIntercept =
      !defaultAction ||
      defaultAction === "scroll" ||
      defaultAction === "dismiss";
  }
  if (!canIntercept) {
    return null;
  }
  for (const shortcutCandidate of shortcuts) {
    let { enabled = true, key } = shortcutCandidate;
    if (!enabled) {
      continue;
    }

    if (typeof key === "function") {
      const keyReturnValue = key(keyboardEvent);
      if (!keyReturnValue) {
        continue;
      }
      key = keyReturnValue;
    }
    if (!key) {
      console.error(shortcutCandidate);
      throw new TypeError(`key is required in keyboard shortcut, got ${key}`);
    }

    // Handle platform-specific combination objects
    let actualCombination;
    let crossPlatformCombination;
    if (typeof key === "object" && key !== null) {
      actualCombination = isMac ? key.mac : key.other;
    } else {
      actualCombination = key;
      if (containsPlatformSpecificKeys(key)) {
        crossPlatformCombination = generateCrossPlatformCombination(key);
      }
    }

    // Check both the actual combination and cross-platform combination
    const matchesActual =
      actualCombination &&
      keyboardEventIsMatchingKeyCombination(keyboardEvent, actualCombination);
    const matchesCrossPlatform =
      crossPlatformCombination &&
      crossPlatformCombination !== actualCombination &&
      keyboardEventIsMatchingKeyCombination(
        keyboardEvent,
        crossPlatformCombination,
      );

    if (!matchesActual && !matchesCrossPlatform) {
      continue;
    }
    if (typeof enabled === "function" && !enabled(keyboardEvent)) {
      continue;
    }
    const returnValue = shortcutCandidate.handler(keyboardEvent);
    if (returnValue === false) {
      keyboardEvent.preventDefault();
    }
    return returnValue;
  }
  return null;
};
const containsPlatformSpecificKeys = (combination) => {
  const lowerCombination = combination.toLowerCase();
  const macSpecificKeys = ["command", "cmd"];

  return macSpecificKeys.some((key) => lowerCombination.includes(key));
};
const generateCrossPlatformCombination = (combination) => {
  let crossPlatform = combination;

  if (isMac) {
    // No need to convert anything TO Windows/Linux-specific format since we're on Mac
    return null;
  }
  // If not on Mac but combination contains Mac-specific keys, generate Windows equivalent
  crossPlatform = crossPlatform.replace(/\bcommand\b/gi, "control");
  crossPlatform = crossPlatform.replace(/\bcmd\b/gi, "control");

  return crossPlatform;
};
const keyboardEventIsMatchingKeyCombination = (event, keyCombination) => {
  if (!event.key) {
    // Some keydown events carry no key at all — the browser synthesizes one
    // when a native autofill/search suggestion is clicked. No key, no match.
    return false;
  }
  if (keyCombination === "character") {
    return typesCharacter(event);
  }
  const keys = keyCombination.toLowerCase().split("+");
  const activeModifiers = new Set();
  for (const eventProperty of Object.keys(modifierKeyMapping)) {
    if (event[eventProperty]) {
      activeModifiers.add(eventProperty);
    }
  }

  for (const key of keys) {
    let modifierFound = false;

    // Check if this key is a modifier
    for (const [eventProperty, config] of Object.entries(modifierKeyMapping)) {
      const allNames = [...config.names];

      // Add Mac-specific names only if we're on Mac and they exist
      if (isMac && config.macNames) {
        allNames.push(...config.macNames);
      }

      if (allNames.includes(key)) {
        // Check if the corresponding event property is pressed
        if (!event[eventProperty]) {
          return false;
        }
        activeModifiers.delete(eventProperty);
        modifierFound = true;
        break;
      }
    }
    if (modifierFound) {
      continue;
    }

    // Check if it's a range pattern like "a-z" or "0-9"
    if (key.includes("-") && key.length === 3) {
      const [startChar, dash, endChar] = key;
      if (dash === "-") {
        // Only check ranges for single alphanumeric characters
        const eventKey = event.key.toLowerCase();
        if (eventKey.length !== 1) {
          return false; // Not a single character key
        }

        // Only allow a-z and 0-9 ranges
        const isValidRange =
          (startChar >= "a" && endChar <= "z") ||
          (startChar >= "0" && endChar <= "9");

        if (!isValidRange) {
          return false; // Invalid range pattern
        }

        const eventKeyCode = eventKey.charCodeAt(0);
        const startCode = startChar.charCodeAt(0);
        const endCode = endChar.charCodeAt(0);

        if (eventKeyCode >= startCode && eventKeyCode <= endCode) {
          continue; // Range matched
        }
        return false; // Range not matched
      }
    }

    // If it's not a modifier or range, check if it matches the actual key
    if (!isSameKey(event.key, key)) {
      return false;
    }
  }

  const activeModifierNotSpecified = activeModifiers.size > 0;
  // If any active modifier was not specified in the combination, reject the match
  if (activeModifierNotSpecified) {
    return false;
  }

  return true;
};
// Whether the key writes a character, space aside, whatever it takes to write
// it: Shift for a capital, Option on a Mac, AltGr elsewhere (which reads as
// Control and Alt on Windows).
const typesCharacter = (event) => {
  if (event.key === " " || Array.from(event.key).length !== 1) {
    return false;
  }
  if (event.metaKey) {
    return false;
  }
  if (event.getModifierState("AltGraph")) {
    return true;
  }
  return !event.ctrlKey && (isMac || !event.altKey);
};
// Configuration for mapping shortcut key names to browser event properties
const modifierKeyMapping = {
  metaKey: {
    names: ["meta"],
    macNames: ["command", "cmd"],
  },
  ctrlKey: {
    names: ["control", "ctrl"],
  },
  shiftKey: {
    names: ["shift"],
  },
  altKey: {
    names: ["alt"],
    macNames: ["option"],
  },
};
const isSameKey = (browserEventKey, key) => {
  browserEventKey = browserEventKey.toLowerCase();
  key = key.toLowerCase();

  if (browserEventKey === key) {
    return true;
  }

  // Check if either key is an alias for the other
  for (const [canonicalKey, config] of Object.entries(keyMapping)) {
    const allKeys = [canonicalKey, ...config.alias];
    if (allKeys.includes(browserEventKey) && allKeys.includes(key)) {
      return true;
    }
  }

  return false;
};
