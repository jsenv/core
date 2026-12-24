/**
 * Edition in place: a value is read where it is written, and the field editing
 * it is drawn exactly on that spot.
 *
 * The read text stays in the DOM the whole time and the field is laid over it,
 * in absolute. That is what keeps the layout still: the text is what gives the
 * box its size (a table cell especially, whose width belongs to the whole
 * column), so taking it away would resize the box the moment one starts
 * editing. The field is there at all times too — inert and transparent until
 * edition starts — so appearing costs no mount. Where there are thousands of
 * them (the cells of a table), `fieldMount="editing"` waits for the first
 * edition.
 *
 * Being absolute, the field lands on the closest positioned ancestor. What it
 * takes for it to land ON the text and not merely near it is the contract
 * described on `Editable` below.
 */

import { getBorderSizes } from "@jsenv/dom";
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";

import { Box } from "../../box/box.jsx";
import { moveFocusTo } from "../../utils/focus/focus_transfer.js";
import { Input } from "../input/input.jsx";
import { Textarea } from "../input/textarea.jsx";
import { dispatchRequestRollbackUIState } from "../ui_state_dom.js";

const css = /* css */ `
  .navi_editable_wrapper {
    --inset-top: 0px;
    --inset-right: 0px;
    --inset-bottom: 0px;
    --inset-left: 0px;

    position: absolute;
    top: var(--inset-top);
    right: var(--inset-right);
    bottom: var(--inset-bottom);
    left: var(--inset-left);
    font-size: inherit;
    font-family: inherit;
    line-height: inherit;
    border-radius: inherit;
    opacity: 0;
    pointer-events: none;

    /* The field takes the place of the text, so the text is what decides how
       it is drawn — a control's own font (its size and family come from
       --navi-control-*) would make the value change size the moment one edits
       it. Unlayered, so it wins over the control's own sheet. */
    .navi_input {
      font-size: inherit;
      font-family: inherit;
      border-radius: inherit;
    }
    input,
    textarea {
      font-weight: inherit;
      font-size: inherit;
      font-family: inherit;
      text-align: inherit;
      line-height: inherit;
      border-radius: inherit;
    }

    &[data-editing] {
      opacity: 1;
      pointer-events: auto;
    }
  }
`;

/**
 * The state of "this thing is being edited", to hand to `Editable`.
 *
 * `startEditing` takes the event that asked for edition; `Editable` reads
 * `event.detail.initialValue` from it and types it into the field as a first
 * keystroke, which is how a table starts editing on a letter key instead of
 * losing that letter.
 */
export const useEditionController = () => {
  const [editing, editingSetter] = useState(null);
  const startEditing = useCallback((event) => {
    editingSetter((current) => {
      return current || { event };
    });
  }, []);
  const stopEditing = useCallback(() => {
    editingSetter(null);
  }, []);

  const prevEditingRef = useRef(editing);
  const editionJustEnded = prevEditingRef.current && !editing;
  prevEditingRef.current = editing;

  return { editing, startEditing, stopEditing, editionJustEnded };
};

/**
 * The value written in place, with the field that edits it drawn exactly over
 * it: same first character, same font, same box.
 *
 * `Editable` renders the text (`children`, or `value` in a `<span>`) and, next
 * to it, an absolutely positioned field. Landing that field on the text is a
 * contract with the element around it:
 *
 * 1. **That element must be positioned** (`position: relative`) and must be the
 *    one drawing the text. The field is absolute: it goes to the closest
 *    positioned ancestor, so `Editable` belongs where the text is, never lifted
 *    out of it.
 * 2. **The text must start at the same place in both.** The field covers the
 *    parent's border box, so repeat the parent's border and padding on `Editable`
 *    (`paddingLeft`, `paddingTop`, `borderWidth`, `borderRadius`), or the first
 *    character moves by the difference. A parent without a border needs
 *    `borderWidth="0"` here.
 * 3. **The field must fill that box**: `width="100%"` (or `expandX`), and
 *    `height="100%"` when the text sits in a box taller than a line.
 *
 * Don't declare a font on it: it is inherited from the text, and a size of its own
 * makes the value jump when one edits it.
 *
 * For reference, both ways of holding up that end: `Table`'s editable cells do
 * it in CSS (the `[data-editing] input` rules in `control/table/table_css.js`),
 * the demo `control/demos/action/8_editable_demo.html` does it with props.
 *
 * @type {import("preact").FunctionComponent<{
 *   children?: import("preact").ComponentChildren,
 *   action: Function | object,
 *   editing?: { event?: Event } | null,
 *   onEditEnd?: (detail: { success?: boolean, cancelled?: boolean, event: Event }) => void,
 *   name?: string,
 *   value?: any,
 *   valueSignal?: import("@preact/signals").Signal,
 *   constraints?: any,
 *   type?: string,
 *   multiline?: boolean,
 *   minRows?: number,
 *   maxRows?: number,
 *   required?: boolean,
 *   readOnly?: boolean,
 *   min?: number | string,
 *   max?: number | string,
 *   step?: number | string,
 *   minLength?: number,
 *   maxLength?: number,
 *   pattern?: string,
 *   wrapperProps?: object,
 *   autoFocusSelect?: boolean,
 *   fieldMount?: "always" | "editing",
 *   width?: string | number,
 *   height?: string | number,
 *   [key: string]: any,
 * }>}
 *
 * @param {Function|object} action
 *   What saves the value; it receives what was typed. Edition ends on its
 *   success, and a failure keeps the field open with what the user wrote.
 *
 * @param {{ event?: Event }|null} [editing]
 *   Whether the field is open, and what asked for it — the object
 *   `useEditionController` holds. Anything falsy leaves the text alone.
 *
 * @param {Function} [onEditEnd]
 *   Called once edition is over, whichever way it went: `success` after the
 *   action, `cancelled` on Escape, on Enter or a blur when nothing changed, or on
 *   a blur leaving an invalid value.
 *
 * @param {import("@preact/signals").Signal} [valueSignal]
 *   The value as a signal, when what is typed must be readable live by the rest
 *   of the page. It is written as the user types and restored to what it was on
 *   cancel; `value` alone is enough for the ordinary case.
 *
 * @param {boolean} [multiline] Edits in a `Textarea`: Enter makes a line, the
 *   value is saved when the field is left, Escape gives up. `minRows` /
 *   `maxRows` bound its height. `type`, `min`, `max`, `step` and `pattern` are
 *   dropped.
 * @param {boolean} [autoFocusSelect=true]
 *   Selects the whole value when the field opens, so typing replaces it. Turn
 *   it off to have the caret land in a value one comes to amend.
 *
 * @param {"always"|"editing"} [fieldMount="always"]
 *   `"editing"` mounts the field when edition first starts and keeps it from
 *   then on: what follows the edition (its action running, the focus given
 *   back) still needs it. Until then a form around has no such field.
 *
 * @param {object} [wrapperProps] Props for the positioned wrapper around the
 *   field (a stacking context, an inset to nudge). Every other unknown prop goes
 *   to the field.
 */
export const Editable = (props) => {
  import.meta.css = css;
  let {
    children,
    action,
    editing,
    name,
    value,
    valueSignal,
    onEditEnd,
    constraints,
    type,
    multiline,
    minRows,
    maxRows,
    required,
    readOnly,
    min,
    max,
    step,
    minLength,
    maxLength,
    pattern,
    wrapperProps,
    autoFocusSelect = true,
    fieldMount = "always",
    width,
    height,
    ...rest
  } = props;
  if (import.meta.dev && !action) {
    console.warn(`Editable requires an action prop`);
  }
  const defaultRef = useRef();
  const ref = props.ref || defaultRef;

  if (valueSignal) {
    value = valueSignal.value;
  }

  const fieldMountedRef = useRef(false);
  if (editing || fieldMount === "always") {
    fieldMountedRef.current = true;
  }
  const fieldMounted = fieldMountedRef.current;

  const editingPreviousRef = useRef(editing);
  const valueWhenEditStartRef = useRef(editing ? value : undefined);
  if (editingPreviousRef.current !== editing) {
    if (editing) {
      valueWhenEditStartRef.current = value; // Always store the external value
    }
    editingPreviousRef.current = editing;
  }

  // The field outlives an edition, so edition starting is when it arrives, and
  // Editable places the focus itself: a mount-time autofocus would only ever
  // see the first `editing`. Starting edition is a press aimed
  // at typing, so the field takes the keyboard whatever asked for it — a
  // click, Enter, a letter key.
  const focusedBeforeEditionRef = useRef(null);
  useLayoutEffect(() => {
    const field = ref.current;
    if (!editing) {
      const focusedBeforeEdition = focusedBeforeEditionRef.current;
      focusedBeforeEditionRef.current = null;
      if (!focusedBeforeEdition || !focusedBeforeEdition.isConnected) {
        return;
      }
      // The field just went inert while holding the focus (Enter, Escape, the
      // action ending): the focus goes back to where edition was asked from.
      // Focus the user took away, the blur that ended edition, stays where
      // they put it — on the body included.
      if (document.activeElement !== field) {
        return;
      }
      moveFocusTo(focusedBeforeEdition);
      return;
    }
    focusedBeforeEditionRef.current = document.activeElement;
    if (!valueSignal) {
      // An edition starts from the value, not from what a cancelled one left
      // typed in the field. Done before the focus: written into a focused
      // field, it would read as a change to send (see input_effect.js).
      dispatchRequestRollbackUIState(field, editing.event);
    }
    moveFocusTo(field);
    const initialValue = editing.event?.detail?.initialValue;
    if (initialValue !== undefined) {
      // The key that started edition is its first keystroke.
      field.value = initialValue;
      field.dispatchEvent(new CustomEvent("input", { bubbles: false }));
      return;
    }
    if (autoFocusSelect) {
      field.select();
      // Keep the beginning of the text visible instead of scrolling to the end
      field.scrollLeft = 0;
    }
  }, [editing]);

  const controlProps = {
    ref,
    ...rest,
    name,
    value,
    valueSignal,
    cancelOnEscape: true,
    cancelOnBlurInvalid: true,
    constraints,
    required,
    readOnly,
    minLength,
    maxLength,
    width,
    height,
    onCancel: (e) => {
      if (valueSignal) {
        valueSignal.value = valueWhenEditStartRef.current;
      }
      onEditEnd?.({
        cancelled: true,
        event: e,
      });
    },
    onKeyDown: (e) => {
      rest.onKeyDown?.(e);
      // Enter saves, and a value that did not change has nothing to save: the
      // action does not run, so nothing else would end the edition.
      if (
        editing &&
        e.key === "Enter" &&
        !multiline &&
        !e.isComposing &&
        fieldHoldsValue(e.target, valueWhenEditStartRef.current)
      ) {
        onEditEnd?.({
          cancelled: true,
          event: e,
        });
      }
    },
    onBlur: (e) => {
      if (!editing) {
        // The focus handed back once edition ended (see the effect above):
        // the edition is already over, this blur is its consequence.
        return;
      }
      if (fieldHoldsValue(e.target, valueWhenEditStartRef.current)) {
        onEditEnd?.({
          cancelled: true,
          event: e,
        });
        return;
      }
    },
    action: action || (() => {}),
    actionAfterChange: true,
    onActionEnd: (e) => {
      onEditEnd?.({
        success: true,
        event: e,
      });
    },
  };
  // What is typed on several lines goes into a textarea; the props that only
  // mean something to an <input> (its type and the bounds that come with it)
  // stay on that side.
  const control = multiline ? (
    <Textarea {...controlProps} minRows={minRows} maxRows={maxRows} />
  ) : (
    <Input
      {...controlProps}
      type={type}
      min={min}
      max={max}
      step={step}
      pattern={pattern}
    />
  );

  const wrapperRef = useRef();
  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }
    const parent = wrapper.parentElement;
    const borderSizes = getBorderSizes(parent);

    wrapper.style.setProperty("--inset-left", `-${borderSizes.left}px`);
    wrapper.style.setProperty("--inset-top", `-${borderSizes.top}px`);
    wrapper.style.setProperty("--inset-right", `-${borderSizes.right}px`);
    wrapper.style.setProperty("--inset-bottom", `-${borderSizes.bottom}px`);
  });

  return (
    <>
      {children || <span>{value}</span>}
      {fieldMounted && (
        <Box
          baseClassName="navi_editable_wrapper"
          ref={wrapperRef}
          {...wrapperProps}
          // inert ensure input while not editing that:
          // - input not focusable (via keyboard or anything)
          // - cannot be interacted with pointer (click, hover, etc)
          // - is ignored by screen readers
          inert={!editing}
          data-editing={editing ? "" : undefined}
        >
          {control}
        </Box>
      )}
    </>
  );
};

// Whether the field shows `value` as it was given. No value (undefined, null,
// NaN) is an empty field.
const fieldHoldsValue = (field, value) => {
  const valueIsEmpty =
    value === undefined ||
    value === null ||
    value === "" ||
    Number.isNaN(value);
  if (field.value === "") {
    // A number field reads "" too for a text it cannot read as a number.
    return valueIsEmpty && !field.validity.badInput;
  }
  if (valueIsEmpty) {
    return false;
  }
  if (field.type === "number") {
    return field.valueAsNumber === Number(value);
  }
  return field.value === String(value);
};
