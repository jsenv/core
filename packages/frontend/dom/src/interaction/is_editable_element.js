/**
 * Whether an element holds a caret and is typed in: a text-like input, a
 * textarea, anything editable.
 */
export const isEditableElement = (element) => {
  if (!element) {
    return false;
  }
  if (element.tagName === "TEXTAREA" || element.isContentEditable) {
    return true;
  }
  if (element.tagName === "INPUT") {
    return !NON_TYPING_INPUT_TYPES.has(element.type);
  }
  return false;
};
const NON_TYPING_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);
