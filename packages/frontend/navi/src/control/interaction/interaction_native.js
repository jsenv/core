/**
 * The interactions the browser already has an event for: the name IS the event
 * type. `dblclick` is left out on purpose, a finger never gets one: that is
 * `double_click`, counted from the pointer in interaction_press.js.
 *
 * `contextmenu` hides the browser's own menu, and only AFTER something answered: a
 * native interaction is the very event the gate reads, and a gate refuses what is
 * already `defaultPrevented`. Cancelled first, no right click would get through.
 *
 * An event bubbling out of a popup written inside the element is not the element's
 * (see isPressOnLayerOver).
 */

import { defineInteractionDetector } from "./interaction_registry.js";
import { isPressOnLayerOver } from "./press_target.js";

const NATIVE_TYPE_SET = new Set([
  "mousedown",
  "mouseup",
  "click",
  "contextmenu",
]);

defineInteractionDetector({
  name: "native",
  claims: (type) => NATIVE_TYPE_SET.has(type),
  setup: (element, trigger, { types }) => {
    const listeners = types.map((type) => {
      const listener = (nativeEvent) => {
        if (isPressOnLayerOver(nativeEvent.target, element)) {
          return;
        }
        const performed = trigger(type, nativeEvent);
        if (type === "contextmenu" && performed) {
          // Something answered the request, so the browser's own menu would only
          // cover it. Nothing answered (the gate refused, a listener said "not
          // this time"): the right click stays what it was, and opens the menu.
          nativeEvent.preventDefault();
        }
      };
      element.addEventListener(type, listener);
      return [type, listener];
    });
    return () => {
      for (const [type, listener] of listeners) {
        element.removeEventListener(type, listener);
      }
    };
  },
});
