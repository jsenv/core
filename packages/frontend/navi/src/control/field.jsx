import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";

import { Box } from "../box/box.jsx";
import { moveFocusTo } from "../utils/focus/focus_transfer.js";
import { useGeneratedId } from "../utils/use_generated_id.js";
import { ControlIdContext, MessagePropsRefContext } from "./control_context.js";
import { findControlRoot } from "./control_dom.js";
import {
  publishLabelToControl,
  subscribeToControlState,
} from "./control_label_state.js";
import { extractMessageAndRemainingProps } from "./rules/constraint_message.js";

const css = /* css */ `
  @layer navi {
    /* Layered on purpose, rules included: a Field and its Label are chrome an
       app restyles wholesale (its own label color, its own spacing), and
       nothing declared here is structural — a cursor, a dimmed color, and
       spacing that already has --spacing-with-control as its knob. So an app
       rule of any weight takes them back, no specificity games. */
    .navi_label {
      --label-required-indicator-color: var(--navi-color-danger, #b42318);

      &[data-control-connected] {
        cursor: pointer;
        user-select: none;
      }
      &[data-readonly],
      &[data-disabled] {
        color: rgba(0, 0, 0, 0.5);
        cursor: default;
      }

      .navi_label_required_indicator {
        /* not a space in the text: it would be part of what a double-click
           selects, and would collapse differently depending on the markup */
        padding-left: 0.25em;
        color: var(--label-required-indicator-color);
      }
    }

    [navi-field] {
      --spacing-with-control: var(--navi-xs);

      /* A switch keeps its own margin (--switch-margin): its variant writes
         --margin at this rule's weight, in this same layer, and sheet order
         would pick between the two. */
      .navi_checkbox:not([data-variant="switch"]) {
        --margin: 0;
      }
      .navi_radio {
        --margin: 0;
      }
    }

    /* Field container: padding on Label extends its interactive zone */
    :not(label)[navi-field] {
      > [navi-control] + .navi_label {
        padding-left: var(--spacing-with-control);
      }
      > .navi_label:first-child {
        padding-right: var(--spacing-with-control);
      }
      &[data-vertical] {
        > .navi_label:first-child {
          padding-right: 0;
          padding-bottom: var(--spacing-with-control);
        }
        > [navi-control] + .navi_label {
          padding-top: var(--spacing-with-control);
          padding-left: 0;
        }
      }
    }
  }
`;

/**
 * A label and its control, connected: the Field hands its id to the `Label`
 * inside it (`htmlFor`) and to the labelable control inside it (Input, Select,
 * Picker, Button) as its `id`, so a press on the label reaches the control
 * with nothing wired. The label shows the state its control reports — read-only,
 * disabled, required. Every `Box` prop is accepted too.
 *
 * @type {import("preact").FunctionComponent<{
 *   children?: import("preact").ComponentChildren,
 *   as?: "label" | string,
 *   fieldId?: string,
 *   flex?: boolean | "x" | "y",
 *   spacingWithControl?: string,
 *   [key: string]: any,
 * }>}
 *
 * @param {string} [fieldId]
 *   The id handed to the label and the control, instead of a generated one (an
 *   `id` is the wrapper's own DOM id).
 * @param {"label"} [as]
 *   `"label"`: the Field IS the label, wrapping its control — no id needed.
 * @param {string} [spacingWithControl]
 *   The space between the label and the control: `"xs"` by default, `"s"` with
 *   `as="label"`.
 * @param {string} [requiredMessage]
 *   Any constraint's `<name>Message` (`requiredMessage`, `minLengthMessage`…)
 *   applies to the control inside the Field, which can still say its own: the
 *   sentence is written once for the label and its control.
 *
 * @example
 * <Field flex spacingWithControl="s">
 *   <Label>Date de début</Label>
 *   <Input name="start_date" required />
 * </Field>
 */
export const Field = (props) => {
  import.meta.css = css;
  const refDefault = useRef();
  props.ref = props.ref || refDefault;
  const { as } = props;

  if (as === "label") {
    return <FieldAsLabel {...props} />;
  }
  return <FieldAsContainer {...props} />;
};

const FieldAsLabel = (props) => {
  const { spacingWithControl = "s", children } = props;
  const isVertical = props.flex === "y";

  return (
    <Label
      navi-field=""
      alignX={isVertical ? "start" : undefined}
      spacing={spacingWithControl}
      {...props}
      spacingWithControl={undefined}
      data-vertical={isVertical ? "" : undefined}
    >
      {children}
    </Label>
  );
};
const FieldCSSVars = {
  spacingWithControl: ["--spacing-with-control", "padding"],
};
const FieldAsContainer = (props) => {
  import.meta.css = css;
  const { children } = props;
  const isVertical = props.flex === "y";
  const [messageProps, remainingProps] = extractMessageAndRemainingProps({
    ...props,
    requiredIndicator: undefined,
  });
  const messagePropsRef = useRef();
  messagePropsRef.current = messageProps;
  const idDefault = useGeneratedId();
  props.fieldId = props.fieldId || `field_${idDefault}`;

  return (
    <Box
      navi-field=""
      styleCSSVars={FieldCSSVars}
      alignX={isVertical ? "start" : undefined}
      {...remainingProps}
      data-vertical={isVertical ? "" : undefined}
      fieldId={undefined}
    >
      <MessagePropsRefContext.Provider value={messagePropsRef}>
        <ControlIdContext.Provider value={props.fieldId}>
          {children}
        </ControlIdContext.Provider>
      </MessagePropsRefContext.Provider>
    </Box>
  );
};

const FIELD_PSEUDO_CLASSES = [
  ":hover",
  ":active",
  ":focus",
  ":focus-visible",
  ":read-only",
  ":disabled",
  ":-navi-loading",
];

/**
 * The text naming a control: inside a `Field` it points at the Field's control,
 * wrapping a control it names that one. It shows the state the control reports
 * (dimmed while read-only or disabled). Every `Box` prop is accepted too.
 *
 * @type {import("preact").FunctionComponent<{
 *   children?: import("preact").ComponentChildren,
 *   htmlFor?: string,
 *   requiredIndicator?: boolean | import("preact").ComponentChildren,
 *   [key: string]: any,
 * }>}
 *
 * @param {boolean | import("preact").ComponentChildren} [requiredIndicator]
 *   Marks the label while its control is required: `true` for the usual
 *   asterisk, or what to show. The control says it is required — the label
 *   only follows — so the mark never drifts from the constraint it announces.
 * @param {string} [requiredMessage]
 *   Any constraint's `<name>Message` applies to the control the label wraps or
 *   points at, as on a `Field`.
 */
export const Label = (props) => {
  import.meta.css = css;
  const { children, requiredIndicator } = props;
  const controlId = useContext(ControlIdContext);
  // What a popup opened from the control is named by (see getTriggerLabelIds
  // in picker_custom.jsx): aria-labelledby can only point at an id.
  const idDefault = useGeneratedId();
  props.id = props.id || `label_${idDefault}`;
  const [disabled, setDisabled] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [required, setRequired] = useState(false);
  const [connected, setConnected] = useState(false);
  const [namesControlRoot, setNamesControlRoot] = useState(false);
  // Set htmlFor only when we know the correct target id:
  //   - caller explicitly provided one (even undefined to opt out)
  //   - a parent Field provided one via ControlIdContext
  // When neither is present the label either wraps the control directly
  // (implicit HTML association) or is disconnected — either way, a
  // randomly generated id would point to nothing and cause confusion.
  if (!Object.hasOwn(props, "htmlFor") && controlId) {
    props.htmlFor = controlId;
  }
  const { htmlFor } = props;
  useControlStateById(htmlFor, {
    setConnected,
    setDisabled,
    setReadOnly,
    setRequired,
    setNamesControlRoot,
  });
  // A control whose role is on its root (a wheel) is named by this label's id
  // rather than by `for`, which can only point at its aria-hidden host (see
  // control_label_state.js).
  useLabelPublishedToControl(namesControlRoot ? htmlFor : undefined, props.id);
  // …and without `for`, the press that focuses the control is this label's
  // to answer. A press on something interactive inside the label stays that
  // thing's, as the browser does for a label[for].
  const onClickFocusingControlRoot = (e) => {
    props.onClick?.(e);
    if (e.defaultPrevented) {
      return;
    }
    const interactive = e.target.closest(
      "a[href], button, input, select, textarea, [tabindex]",
    );
    if (interactive && e.currentTarget.contains(interactive)) {
      return;
    }
    const host = document.getElementById(htmlFor);
    const controlRoot = host && findControlRoot(host);
    if (controlRoot) {
      moveFocusTo(controlRoot);
    }
  };
  const [messageProps, remainingProps] = extractMessageAndRemainingProps({
    ...props,
    requiredIndicator: undefined,
  });
  const messagePropsRef = useRef();
  messagePropsRef.current = messageProps;

  return (
    <Box
      as="label"
      baseClassName="navi_label"
      pseudoClasses={FIELD_PSEUDO_CLASSES}
      data-control-connected={connected ? "" : undefined}
      basePseudoState={{
        ":disabled": disabled,
        ":read-only": readOnly,
      }}
      {...remainingProps}
      htmlFor={namesControlRoot ? undefined : htmlFor}
      onClick={namesControlRoot ? onClickFocusingControlRoot : props.onClick}
      onnavi_control_state={(e) => {
        setConnected(true);
        setDisabled(e.detail.disabled);
        setReadOnly(e.detail.readOnly);
        setRequired(Boolean(e.detail.required));
      }}
      onnavi_control_disconnected={() => {
        setConnected(false);
        setDisabled(false);
        setReadOnly(false);
        setRequired(false);
      }}
    >
      <MessagePropsRefContext.Provider value={messagePropsRef}>
        <ControlIdContext.Provider value={props.htmlFor}>
          {children}
          {requiredIndicator && required && (
            // aria-hidden: the control carries `required`, which is what a
            // screen reader announces — the mark is there for the eye
            <span className="navi_label_required_indicator" aria-hidden="true">
              {requiredIndicator === true ? "*" : requiredIndicator}
            </span>
          )}
        </ControlIdContext.Provider>
      </MessagePropsRefContext.Provider>
    </Box>
  );
};

// The label's effects, each in a hook of its own that takes only what it
// reads: created in Label, next to handlers reading `props`, an effect would
// keep the props of the first render and the children in them for as long as
// the label is mounted (see useRenderScope in ui_state_controller.js).

// A label pointing at its control by id is not inside it and does not contain
// it, so nothing in the DOM links the two — the control publishes its state
// under that id and this is where the label picks it up (see
// control_label_state.js). A label that wraps its control instead is told
// through the navi_control_state event.
const useControlStateById = (
  controlId,
  { setConnected, setDisabled, setReadOnly, setRequired, setNamesControlRoot },
) => {
  useLayoutEffect(() => {
    if (!controlId) {
      return undefined;
    }
    return subscribeToControlState(controlId, (controlState) => {
      setConnected(Boolean(controlState));
      setDisabled(Boolean(controlState?.disabled));
      setReadOnly(Boolean(controlState?.readOnly));
      setRequired(Boolean(controlState?.required));
      setNamesControlRoot(controlState?.nameOn === "root");
    });
  }, [controlId]);
};
const useLabelPublishedToControl = (controlId, labelId) => {
  useLayoutEffect(() => {
    if (!controlId) {
      return undefined;
    }
    return publishLabelToControl(controlId, labelId);
  }, [controlId, labelId]);
};
