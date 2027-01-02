// TOFIX: select in data then reset, it reset to red/blue instead of red/blue/green

import { useRef } from "preact/hooks";

import { Box } from "../../box/box.jsx";
import { useFocusGroup } from "../../utils/focus/use_focus_group.js";
import {
  ControlgroupChildrenWrapper,
  useControlgroupProps,
} from "../control_hooks.jsx";
import { useGeneratedId } from "../../utils/use_generated_id.js";

const css = /* css */ `
  @layer navi {
    /* A fieldset comes with a frame, margins and the width of its content for
       a minimum: the group draws nothing until its props say so. */
    .navi_checkbox_group {
      min-width: 0;
      margin: 0;
      padding: 0;
      border: 0 solid;
    }
  }

  .navi_checkbox_group {
    &[data-callout] {
      border-color: var(--callout-color);
    }
  }
`;

/**
 * A set of checkboxes answering one question, holding the array of the values
 * that are checked.
 *
 * It renders a `<fieldset>` and hands its `name` down, so the boxes inside are
 * plain `<Input type="checkbox" value="…">` with nothing else to declare; each
 * value that is checked appears in the array, in the order the boxes are
 * written. What it holds is said the way every control says it — `value` /
 * `defaultValue` (an array), or a bound `signal` — and inside a `<Form>` the
 * group is one entry of the submitted params, an array.
 *
 * ```jsx
 * <CheckboxGroup name="permissions" defaultValue={["places.moderate"]} action={save}>
 *   <legend>Permissions</legend>
 *   <Field as="label"><Input type="checkbox" value="places.moderate" /> Modérer les lieux</Field>
 *   <Field as="label"><Input type="checkbox" value="games.list" /> Lister les parties</Field>
 * </CheckboxGroup>
 * ```
 *
 * It draws no frame and takes no room of its own: `border`, `padding` and
 * `margin` give it some.
 *
 * See `<RadioGroup>` for the same shape holding a single value.
 *
 * @type {import("preact").FunctionComponent<{
 *   maxLength?: number,
 *   maxLengthGuard?: number,
 *   viewTransition?: boolean | string | ((viewTransition: ViewTransition) => void),
 *   [key: string]: any,
 * }>}
 * @param {number} [props.maxLength]
 *   How many boxes the group accepts — the same word, and the same behaviour,
 *   as `maxLength` on a text field: a rule the group is judged against, not a
 *   wall. More checked boxes than that is allowed to exist and reported as
 *   invalid, which is what lets a value coming from elsewhere be shown and then
 *   corrected.
 * @param {number} [props.maxLengthGuard]
 *   The same limit, enforced as the boxes are checked: while the group holds as
 *   many as it accepts, the unchecked ones go read-only — still focusable and
 *   pressable, answering `"[max] max."` instead of checking — and `uiAction` is
 *   not called. The checked ones can always be unchecked, so a value that
 *   arrived too long can always be brought back under the limit. Implies
 *   `maxLength` for validity.
 * @param {boolean|string|((viewTransition: ViewTransition) => void)} [props.viewTransition]
 *   A box checked or unchecked in the group plays as a view transition of the
 *   document: what reads the group's `signal`, or what its `uiAction` wrote, is
 *   seen going from where it was to where the new value puts it. navi starts
 *   the transition and names nothing: name what moves in CSS under
 *   `:root[data-navi-control-transition]`, worn until the movement is over and
 *   valued with the string given here. A function is called with the
 *   transition as it starts, the state being left still on screen. The box's
 *   own checked look has changed already; nothing plays under reduced motion
 *   (docs/view_transitions.md).
 */
export const CheckboxGroup = (props) => {
  const refDefault = useRef(null);
  props.ref = props.ref || refDefault;
  const defaultName = useGeneratedId();
  props.name = props.name || `checkbox_group_${defaultName}`;
  const checkboxGroup = <CheckboxGroupInterface {...props} />;

  return checkboxGroup;
};

const CheckboxGroupInterface = (props) => {
  import.meta.css = css;
  const { ref } = props;
  const [checkboxGroupProps, remainingProps, childrenWrapperProps] =
    useControlgroupProps(
      {
        resetOnCancel: true,
        resetOnAbort: true,
        resetOnError: true,
        ...props,
      },
      {
        stateType: "array",
        controlType: "checkbox_group",
      },
    );
  useFocusGroup(ref, { wrap: "both" });

  return (
    <Box
      as="fieldset"
      {...checkboxGroupProps}
      {...remainingProps}
      name={undefined}
      baseClassName="navi_checkbox_group"
      navi-checkbox-list=""
      data-callout-point-to-border-box=""
    >
      <ControlgroupChildrenWrapper {...childrenWrapperProps}>
        {props.children}
      </ControlgroupChildrenWrapper>
    </Box>
  );
};
