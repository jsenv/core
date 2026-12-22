import { createContext } from "preact";

import {
  CONSTRAINT_ATTRIBUTE_SET,
  constraintAttributeFromProp,
} from "./rules/constraint_attribute_set.js";
import { CONSTRAINT_MESSAGE_PROP_NAME_SET } from "./rules/constraint_message.js";

// prop that we'll set on the control.
// CONSTRAINT_ATTRIBUTE_SET is consulted through controlAttributeFromProp()
// rather than spread in here: a constraint registers into it when its own
// module evaluates, so anything read at module-eval time reads a set that is
// still filling up — and in a bundle, whichever constraint happens to evaluate
// last would silently lose its attribute.
export const CONTROL_ATTRIBUTE_SET = new Set([
  "ref",
  "children",
  "id",
  "name",
  "type",
  "value",
  "checked",
  "placeholder",
  "inputMode",
  "autoComplete",
  "spellcheck",
  "autoCorrect",
  "aria-controls",
  // Where the keys point and what typing offers, said by the element holding
  // the focus while it drives another one (a field driving a list, see
  // InputWithList): on any other element they say nothing.
  "aria-activedescendant",
  "aria-autocomplete",
  // The name goes where the role is: for most controls the root box has none,
  // so an aria-label left on it names nothing at all, while the host is what
  // the user focuses and what a screen reader announces (and what
  // getByRole({ name }) reads). A control whose role is on its root says so
  // with `nameOn: "root"` (see useControlProps).
  "aria-label",
  "aria-labelledby",
  "tabIndex",
  "command",
  "commandFor",
  "command-value", // not standard but make sense, allow to give param to the command in question
  "list",

  // "ui-action-target",
  "navi-input-type",
  "navi-value-pad",
  "navi-control-proxy-for",
  "navi-command-proxy-for",
  "navi-command-target",
  "onnavi_command",
  "onnavi_request_open",
  "onnavi_request_close",
  // The press announcing that request (see announceOpeningPress in
  // commands.js): heard where the request itself is.
  "onnavi_open_press",

  "data-callout-arrow-x",
  "data-callout-point-to-border-box",
  "data-callout-point-to-content-box",
  "data-callout-viewport-spacing",
  "data-callout-position",
  "data-callout-position-fixed",

  "data-testid", // playwright, cypress
  "data-separator", // used by InputGroup paste-to-fill
]);
// prop concerning control but that won't end up in the DOM if not inside CONTROL_ATTRIBUTE_SET
// (the constraint message props are too, see isControlProp)
export const CONTROL_PROP_SET = new Set([
  "action",
  // What a plain function `action` does to the server ("PATCH"…): the network
  // policy holds the control on it, as it does one bound to a resource verb.
  "actionVerb",
  "actionEvent",
  "actionAfterChange",
  "actionOnMouseDown",
  "actionDebounce",
  // A signal bound two-way to the control: its value seeds the control's state and
  // is written back on every uiAction. Precludes value/checked (see createControlInfo).
  "signal",
  "defaultValue",
  "defaultChecked",
  // A checked radio pressed again lets its value go — a group allowed to hold
  // nothing. Answered by the radio's own reactions (see control_hooks.jsx).
  "deselectable",
  "readOnly", // will depend wether readOnly is supported

  "loading",
  "basePseudoState",
  // App constraints this control must satisfy, on top of the ones navi ships:
  // `constraints={[MY_CONSTRAINT]}`. A constraint is an object, so it carries
  // its own parameters — nothing has to travel through an attribute. Read on
  // every check in control_validation.js; `registerGlobalConstraint` is the
  // same thing for every control at once.
  "constraints",

  // The interactions this element takes for itself inside a zone that belongs
  // to another control, and what becomes of it where they are blocked — see
  // self_interactions.js.
  "selfInteractions",
  "whenSelfInteractionsBlocked",

  "autoFocus",
  "autoFocusVisible",
  "autoFocusSelect",

  "eventReactionDefinitions",
  // Enter in this field sends nothing: no --navi-send to the group around it
  // (see keyDownDefaultOnInput in control_hooks.jsx).
  "enterSendsNothing",

  "onCancel",
  "cancelOnBlurInvalid",
  "cancelOnEscape",
  "onActionPrevented",
  "onActionStart",
  "onActionAborted",
  "onActionError",
  "actionErrorEffect",
  "errorMapping",
  "onActionEnd",

  "resetOnCancel",
  "resetOnAbort",
  "resetOnError",
  "optimistic",
  // The wait this control's action creates is its own: it renders busy and
  // refuses a second press, and nothing above it is told (see BUSY_CONSTRAINT).
  "actionStandalone",
  // The wait this control's action creates may be called off by the person
  // waiting: closing the popup it holds gives up on the run (see popup_busy.js).
  "actionAbortable",
  // A change somebody makes on this control plays as a view transition of the
  // document (see photographChange in ui_state_controller.js).
  "viewTransition",

  "charGuard",
  "maxLengthGuard",

  // A checkbox that is a yes/no: `true` checked, `false` unchecked, instead of
  // HTML's value-or-nothing (see resolveEmptyUIState).
  "boolean",

  // This control answers for itself: it registers into no group, no form and no
  // picker around it (see useUIStateController). It belongs here rather than
  // being deleted off `props` where it is read: props is the vnode's own object
  // and Preact hands the SAME one back on a re-render the component triggers
  // itself, so a prop deleted on the first render is simply gone on the second
  // — and the control, no longer standalone, walked into the group it had
  // stepped out of.
  "standalone",
]);

/**
 * The attribute a prop must be written as on the control host, `null` when the
 * prop is not one. A constraint attribute may be passed either way — as the
 * attribute itself (`data-no-emoji`) or as the prop it stands for (`noEmoji`).
 */
export const controlAttributeFromProp = (key) => {
  if (CONTROL_ATTRIBUTE_SET.has(key) || CONSTRAINT_ATTRIBUTE_SET.has(key)) {
    return key;
  }
  return constraintAttributeFromProp(key);
};

// Two sets asked rather than one built from both: spreading a set at module
// scope is a statement a bundler keeps, with all it references.
export const isControlProp = (key) =>
  isControlOnlyProp(key) || CONTROL_ATTRIBUTE_SET.has(key);

/**
 * Whether only a control reads this prop: what it runs, whose answer it is,
 * what it is checked against. The attributes of CONTROL_ATTRIBUTE_SET (`id`,
 * `data-testid`, `aria-label`) are left out, since any element carries them.
 * This is what a component holding a control inside a box of its own hands to
 * that control (see Spin).
 */
export const isControlOnlyProp = (key) =>
  CONTROL_PROP_SET.has(key) ||
  CONSTRAINT_MESSAGE_PROP_NAME_SET.has(key) ||
  CONSTRAINT_ATTRIBUTE_SET.has(key) ||
  constraintAttributeFromProp(key) !== null;

export const MessagePropsRefContext = createContext();

export const ControlIdContext = createContext();
export const ControlNameContext = createContext();
export const DisabledContext = createContext();
// Truthy when what is above is read-only, and "network-policy" when that is a
// write held by the network policy: what it holds is held in turn, and says
// so in the policy's words (see readOnlyHandedDown in control_hooks.jsx).
export const ReadOnlyContext = createContext();
// The words that go with it, when what handed read-only down gave some (its
// readOnlyMessage, or the ones it was handed in turn).
export const ReadOnlyMessageContext = createContext();
export const RequiredContext = createContext();
export const LoadingContext = createContext();
export const LoadingElementContext = createContext();

export const ActionContext = createContext();
export const ActionRequesterContext = createContext();
