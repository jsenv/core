import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";

import { compareTwoJsValues } from "../utils/compare_two_js_values.js";

/**
 * A signal that follows an external value and can be written locally in between: when the
 * value changes, it wins over what was written. Compared by content, so a record read
 * again as a new but equal object leaves what is being typed alone.
 *
 * The model winning costs something when the model is fed by what the control saves: with
 * two writes in flight the control and the server can chase each other for ever. See
 * docs/state_binding.md#the-callback-also-fires-for-the-states-own-changes.
 *
 * @param {any} value - The external value to follow
 * @param {any} [initialValue] - What the signal starts on, `value` by default
 * @returns {import("@preact/signals").Signal}
 *
 * @example
 * const FileNameEditor = ({ file }) => {
 *   const nameSignal = useSignalSync(file.name);
 *   return <Editable valueSignal={nameSignal} action={renameFileAction} />;
 * };
 */

export const useSignalSync = (value, initialValue = value) => {
  const signal = useSignal(initialValue);
  const previousValueRef = useRef(value);

  // Only update signal when external value actually changes
  // This preserves user input between external changes
  const previousValue = previousValueRef.current;
  previousValueRef.current = value;
  if (!compareTwoJsValues(previousValue, value)) {
    signal.value = value; // Model takes precedence
  }

  return signal;
};
