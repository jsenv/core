import { InputCheckbox } from "./input_checkbox.jsx";
import {
  InputClearSlot,
  InputIconSlot,
  InputLeftSlot,
  InputRightSlot,
  InputUnitSlot,
} from "./input_components.jsx";
import { InputRadio } from "./input_radio.jsx";
import { InputRange } from "./input_range.jsx";
import { InputTextual } from "./input_textual.jsx";
import { resolveInputProps } from "./resolve_input_props.js";

/**
 * @type {import("preact").FunctionComponent<{
 *   type?: string,
 *   icon?: import("preact").ComponentChildren | null,
 *   clearable?: boolean,
 *   revealable?: boolean,
 *   value?: any,
 *   signal?: import("@preact/signals").Signal,
 *   defaultValue?: any,
 *   action?: Function | object,
 *   actionEvent?: "change" | "mousedown" | "custom",
 *   actionDebounce?: number,
 *   uiAction?: (value: any, event: Event) => void,
 *   viewTransition?: boolean | string | ((viewTransition: ViewTransition) => void),
 *   optimistic?: boolean,
 *   resetOnError?: boolean,
 *   resetOnAbort?: boolean,
 *   resetOnCancel?: boolean,
 *   onCancel?: (event: Event, reason: "escape_key" | "blur_invalid") => void,
 *   cancelOnEscape?: boolean,
 *   cancelOnBlurInvalid?: boolean,
 *   standalone?: boolean,
 *   boolean?: boolean,
 *   selectOnPress?: boolean,
 *   enterSendsNothing?: boolean,
 *   pressHeight?: number | string,
 *   variant?: "checkbox" | "switch" | "icon" | "button",
 *   buttonVariant?: "discrete",
 *   actionVerb?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
 *   [key: string]: any,
 * }>}
 * @param {any} [value] On a checkbox, what it is worth checked (`"on"` when
 *   left out); unchecked it is `undefined`. See control_value.md, "What a
 *   checkbox is worth".
 * @param {boolean} [boolean] Makes a checkbox a yes/no: `true` checked, `false`
 *   unchecked, everywhere it hands its value. Takes no `value`.
 * @param {import("@preact/signals").Signal} [signal] Binds the value both ways:
 *   the field writes it, and writing it moves the field. A `stateSignal` also
 *   brings its type, bounds and default (docs/control_value.md).
 * @param {any} [defaultValue] Where the field starts, and where `--navi-reset`
 *   takes it back; a new one is followed while the field holds no edit.
 * @param {Function|object} [action] Runs with the value as it changes; in a
 *   textual field, at every keystroke unless `actionEvent="change"` or
 *   `actionDebounce` says otherwise. While it runs the field is read-only unless
 *   `optimistic`; a failure is drawn on it (docs/actions.md#action-or-uiaction).
 * @param {"change"|"mousedown"|"custom"} [actionEvent] When `action` runs:
 *   `"change"` at Enter or once the field is left holding a new value,
 *   `"mousedown"` at the press rather than its release, `"custom"` never by
 *   itself. Left out, at every change of the value.
 * @param {number} [actionDebounce] For a textual field: how long, in
 *   milliseconds, the value must stay still before `action` runs.
 * @param {Function} [uiAction] Told every value the field takes, whoever moved
 *   it; for what moves along with the value and cannot fail.
 * @param {boolean|string|((viewTransition: ViewTransition) => void)}
 *   [viewTransition] On a checkbox or radio standing alone (a group takes it for
 *   its own): a press changing it plays as a view transition of the document.
 *   navi names nothing: name what moves in CSS under
 *   `:root[data-navi-control-transition]`, valued with the string given here. A
 *   function receives the transition as it starts. See docs/view_transitions.md.
 * @param {boolean} [optimistic] The field stays interactive while its action
 *   runs, and wears `data-optimistic`: a newer value calls the running one off
 *   and goes out once it settled, so the latest wins.
 * @param {boolean} [resetOnError] A refused run puts back the last value
 *   accepted. On by default for a checkbox and a radio; a textual field keeps
 *   what was typed.
 * @param {boolean} [resetOnAbort] The same for a run called off, unless a newer
 *   value replaced it. On by default for a checkbox and a radio.
 * @param {boolean} [resetOnCancel] Escape puts back the last value accepted. On
 *   by default for a checkbox and a radio.
 * @param {Function} [onCancel] Told `(event, reason)` when the person gives up
 *   on what they typed: `"escape_key"` under `cancelOnEscape` or
 *   `resetOnCancel`, `"blur_invalid"` (leaving the field holding a refused
 *   value) under `cancelOnBlurInvalid`. What giving up does is the caller's:
 *   `Editable` ends its edition there.
 * @param {boolean} [standalone] The field answers for itself: not part of the
 *   value of the form or group around it, nor of its reset or validation.
 * @param {"checkbox"|"switch"|"icon"|"button"} [variant] How a checkbox is
 *   drawn. `"button"` is a button that stays pressed (a mode, show/hide, a
 *   setting), its children being its words and its accessible name; without
 *   children it is a square around its checkmark, or its `icon`, which takes an
 *   `[off, on]` pair. A radio inside a `<RadioGroup segmented>` is drawn as one
 *   of its positions, its children being its words and its accessible name.
 * @param {"discrete"} [buttonVariant] A checkbox drawn as that variant of
 *   `Button`, no box at rest and a wash on hover. Implies `variant="button"`.
 * @param {"GET"|"POST"|"PUT"|"PATCH"|"DELETE"} [actionVerb] What a plain
 *   function `action` does to the server. A write verb puts the field under
 *   the network policy: held read-only up front, with the policy's message,
 *   instead of failing after the change (docs/network_policy.md). An action
 *   bound to a resource verb says it already.
 * @param {import("preact").ComponentChildren|null} [icon] The icon of the
 *   types that draw one (`search`, `email`, `tel`): left out, the type's own;
 *   `null`, none. A `search` field shows the clear cross in its place once it
 *   holds a value. For an icon on the left, see `Input.UI`.
 * @param {boolean} [clearable] Gives any other type the same slot: the icon
 *   while empty (none, unless `icon` says otherwise), the clear cross once
 *   filled.
 * @param {boolean} [revealable] A `password` field carries an eye that shows
 *   the value in clear and hides it again; leaving the field hides it too.
 *   `false` takes the eye away. A `ui` passed by the app takes its slot.
 * @param {boolean} [selectOnPress] For a textual field whose value is usually
 *   replaced, like a browser's address bar: the first press selects the whole
 *   text, a second one places the caret. After a focus that came without a
 *   press, the first key typed replaces the text.
 * @param {boolean} [enterSendsNothing] Enter in this textual field sends
 *   nothing. By default it sends the form around it, or the picker whose popup
 *   holds it, `standalone` or not: this is for a field that only helps find the
 *   answer (docs/form_changed.md#a-control-that-answers-for-itself). The
 *   browser's own Enter (a datalist choice) is kept, except in a `<Form>`.
 * @param {number|string} [pressHeight] How tall a press counts on a range, the
 *   thumb's height by default. The press area only, centered on the line: it
 *   takes the presses aimed at what is next to it, so leave it room (`marginY`).
 *   `--press-height` in a `@media (pointer: coarse)` rule sets it for a finger
 *   alone. On iOS Safari a drag still has to start close to the thumb.
 */
export const Input = (props) => {
  resolveInputProps(props);

  const { type } = props;
  if (type === "radio") {
    return <InputRadio {...props} />;
  }
  if (type === "checkbox") {
    return <InputCheckbox {...props} />;
  }
  if (type === "range") {
    return <InputRange {...props} />;
  }
  return <InputTextual {...props} />;
};

/**
 * What an application puts inside the field's own box, beside the text: a
 * button, a unit, an icon of its own. Passed as `ui` — the slots place
 * themselves, the field keeps the room they take.
 *
 * A `ui` replaces everything the type draws in the box: a `search` field given
 * one has no magnifier and no clear cross but those it holds. `ClearSlot` is
 * that cross, for the `ui` to keep: it clears the field it stands in and draws
 * nothing while that field is empty.
 *
 * ```jsx
 * <Input
 *   type="search"
 *   ui={
 *     <>
 *       <Input.UI.IconSlot side="left">
 *         <SearchSvg />
 *       </Input.UI.IconSlot>
 *       <Input.UI.ClearSlot />
 *     </>
 *   }
 * />
 * ```
 *
 * They label the input, so a press lands on the field rather than blurring it —
 * except when the field is not focused yet, where the slot may take the focus
 * itself (a clear cross, a reveal-password eye). `IconSlot` sizes what it holds
 * on the line rather than on a character, and hides it from screen readers: a
 * button goes in a `LeftSlot` or a `RightSlot`. `UnitSlot` keeps its text on one
 * line.
 */
Input.UI = {
  LeftSlot: InputLeftSlot,
  RightSlot: InputRightSlot,
  IconSlot: InputIconSlot,
  ClearSlot: InputClearSlot,
  UnitSlot: InputUnitSlot,
};
