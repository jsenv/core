/**
 * `"keyboard:ctrl+backspace"` — an interaction asked for with keys. The shortcut
 * itself is parsed and matched by `createOnKeyDownForShortcuts`.
 *
 * `interactions` are set up on a field's outer box while the key goes down in its
 * `<input>`. When that box IS the control, an ArrowUp declared on it is the field
 * saying what ArrowUp does there, so it takes the key from the caret. A field
 * inside a box that declares keys for something else (a row, a list) keeps every
 * key it has a use for, even when it is the only control in that box.
 *
 * A declared key that matches takes the key: its default does not happen, whether
 * the gate lets the interaction through or refuses it.
 */

import { createOnKeyDownForShortcuts } from "../../keyboard/keyboard_shortcuts.js";
import { findNearestControlHost, isControlRoot } from "../control_dom.js";
import { defineInteractionDetector } from "./interaction_registry.js";

const KEYBOARD_PREFIX = "keyboard:";

defineInteractionDetector({
  name: "keyboard",
  claims: (type) => type.startsWith(KEYBOARD_PREFIX),
  setup: (element, trigger, { types }) => {
    const shortcuts = {};
    for (const type of types) {
      shortcuts[type.slice(KEYBOARD_PREFIX.length)] = (keyboardEvent) => {
        trigger(type, keyboardEvent);
        keyboardEvent.preventDefault();
      };
    }
    const onKeyDown = createOnKeyDownForShortcuts(shortcuts, {
      // Only the control's own root speaks for its host: a box that wraps a
      // single control is reached by that control's gate, not handed its keys.
      ownsTarget: (target) =>
        isControlRoot(element) && target === findNearestControlHost(element),
    });
    element.addEventListener("keydown", onKeyDown);
    return () => {
      element.removeEventListener("keydown", onKeyDown);
    };
  },
});
