import { keyMapping } from "./keyboard_key_meta.js";
import { isMac } from "./os.js";

/**
 * The `aria-keyshortcuts` value of a shortcut: `KeyboardEvent.key` names joined
 * by "+". Undefined for what the attribute cannot say: a range such as "a-z",
 * or "character".
 *
 * https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-keyshortcuts
 */
export const generateAriaKeyShortcuts = (key) => {
  let actualCombination;

  // Handle platform-specific combination objects
  if (typeof key === "object" && key !== null) {
    actualCombination = isMac ? key.mac : key.other;
  } else {
    actualCombination = key;
  }

  if (!actualCombination || actualCombination === "character") {
    return undefined;
  }
  const ariaKeys = [];
  for (const keyName of actualCombination.toLowerCase().split("+")) {
    if (KEY_RANGE_REGEX.test(keyName)) {
      return undefined;
    }
    ariaKeys.push(toAriaKey(normalizeKey(keyName)));
  }
  return ariaKeys.join("+");
};
const KEY_RANGE_REGEX = /^.-.$/;

const toAriaKey = (key) => {
  const ariaKey = ARIA_KEY_MAPPING[key];
  if (ariaKey) {
    return ariaKey;
  }
  if (key.length === 1) {
    return key;
  }
  // "enter" -> "Enter", "f1" -> "F1"
  return `${key[0].toUpperCase()}${key.slice(1)}`;
};
// Off a Mac, a shortcut written with "command" answers to Control (see
// generateCrossPlatformCombination in keyboard_shortcuts.js).
const COMMAND_ARIA_KEY = isMac ? "Meta" : "Control";
// The key a Mac labels "delete" is the Backspace one.
const DELETE_ARIA_KEY = isMac ? "Backspace" : "Delete";
const ARIA_KEY_MAPPING = {
  " ": "Space",
  "command": COMMAND_ARIA_KEY,
  "cmd": COMMAND_ARIA_KEY,
  "ctrl": "Control",
  "option": "Alt",
  "arrowup": "ArrowUp",
  "arrowdown": "ArrowDown",
  "arrowleft": "ArrowLeft",
  "arrowright": "ArrowRight",
  "pageup": "PageUp",
  "pagedown": "PageDown",
  "delete": DELETE_ARIA_KEY,
  "backspace": DELETE_ARIA_KEY,
};
const normalizeKey = (key) => {
  // Find the canonical form for this key
  for (const [canonicalKey, config] of Object.entries(keyMapping)) {
    const allKeys = [canonicalKey, ...config.alias];
    if (allKeys.includes(key)) {
      return canonicalKey;
    }
  }

  return key;
};
