import { useRef } from "preact/hooks";

import { Box } from "../../box/box.jsx";
import { useFocusGroup } from "../../utils/focus/use_focus_group.js";
import {
  ControlgroupChildrenWrapper,
  useControlgroupProps,
} from "../control_hooks.jsx";
import { useGeneratedId } from "../../utils/use_generated_id.js";
import { RadioGroupSegmentedContext } from "./radio_group_context.js";

const css = /* css */ `
  @layer navi {
    .navi_radio_group[data-segmented] {
      --segmented-background-color: light-dark(#eef0f3, #2c2c2e);
      --segmented-border-radius: 10px;
      --segmented-padding: 3px;
      --segmented-duration: 220ms;

      --segment-padding-x: 0.75em;
      --segment-padding-y: 0.375em;
      --segment-color: currentColor;
      --segment-background-color-hover: color-mix(
        in srgb,
        currentColor 7%,
        transparent
      );
      --segment-color-checked: var(--segment-color);
      --segment-background-color-checked: light-dark(white, #636366);
      --segment-box-shadow-checked: 0 1px 2px rgba(0, 0, 0, 0.12);
      --segment-color-disabled: color-mix(
        in srgb,
        currentColor 35%,
        transparent
      );
      --segment-color-checked-disabled: var(--segment-color-disabled);
      --segment-background-color-checked-disabled: var(
        --segment-background-color-checked
      );
    }

    /* A fieldset comes with a frame, margins and the width of its content for
       a minimum: the group draws nothing until its props say so. */
    .navi_radio_group {
      min-width: 0;
      margin: 0;
      padding: 0;
      border: 0 solid;
    }
  }

  .navi_radio_group {
    &[data-callout] {
      border-color: var(--callout-color);
    }
  }

  .navi_radio_group[data-segmented] {
    /* One radius inside the other: both curves share their center. */
    --x-segment-border-radius: calc(
      var(--segmented-border-radius) - var(--segmented-padding)
    );

    position: relative;
    anchor-scope: --navi-segment-checked;
    padding: var(--segmented-padding);
    background-color: var(--segmented-background-color);
    border-radius: var(--segmented-border-radius);
    isolation: isolate;

    &[data-callout] {
      box-shadow: 0 0 0 1px var(--callout-color);
    }
  }

  [navi-segment] {
    display: inline-flex;
    box-sizing: border-box;
    padding: var(--segment-padding-y) var(--segment-padding-x);
    align-items: center;
    justify-content: center;
    gap: 0.375em;
    color: var(--segment-color);
    text-align: center;
    white-space: nowrap;
    border-radius: var(--x-segment-border-radius);
    transition: color var(--segmented-duration) ease;

    &[data-checked] {
      anchor-name: --navi-segment-checked;
      color: var(--segment-color-checked);
      font-weight: var(--segment-font-weight-checked, inherit);
    }
    &[data-hover]:not([data-checked], [data-disabled], [data-readonly]) {
      background-color: var(--segment-background-color-hover);
    }
    &[data-disabled] {
      color: var(--segment-color-disabled);

      &[data-checked] {
        color: var(--segment-color-checked-disabled);
      }
    }
  }
  /* Taking the width it is given, the group shares it out: equally, or what
     the words leave of it. */
  [data-segmented="expand"] [navi-segment] {
    min-width: 0;
    flex: 1 1 0;
  }
  [data-segmented="content"] [navi-segment] {
    flex: 1 0 auto;
  }

  /* One surface for the group, tied to the checked segment: changing the
     checked one moves its edges, which is what the transition plays.
     Nothing checked, nothing to tie to: it waits out of sight, above, where
     nothing scrolls. Not a :has([data-checked]), which Safari answers anew at
     each change, dropping the transition. */
  .navi_radio_group[data-segmented]::before {
    position: absolute;
    position-anchor: --navi-segment-checked;
    top: anchor(top, -9999px);
    right: anchor(right);
    bottom: anchor(bottom, 9999px);
    left: anchor(left);
    z-index: -1;
    background-color: var(--segment-background-color-checked);
    border-radius: var(--x-segment-border-radius);
    box-shadow: var(--segment-box-shadow-checked);
    transition-property: left, right;
    transition-duration: var(--segmented-duration);
    content: "";
  }
  .navi_radio_group[data-segmented]:has(
      [navi-segment][data-checked][data-disabled]
    )::before {
    background-color: var(--segment-background-color-checked-disabled);
  }
  /* Without anchors, each segment paints its own: right at once, no glide. */
  @supports not (anchor-scope: --navi-segment-checked) {
    .navi_radio_group[data-segmented]::before {
      content: none;
    }
    [navi-segment][data-checked] {
      background-color: var(--segment-background-color-checked);
      box-shadow: var(--segment-box-shadow-checked);

      &[data-disabled] {
        background-color: var(--segment-background-color-checked-disabled);
      }
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .navi_radio_group[data-segmented] {
      --segmented-duration: 0s;
    }
  }
`;

/**
 * A set of radios answering one question, holding the value of the one that is
 * checked.
 *
 * It renders a `<fieldset>` and hands its `name` down, so the radios inside are
 * plain `<Input type="radio" value="…">` with nothing else to declare — sharing
 * a name is what makes them exclusive. What it holds is said the way every
 * control says it — `value` / `defaultValue`, or a bound `signal` — and inside a
 * `<Form>` the group is one entry of the submitted params.
 *
 * ```jsx
 * <RadioGroup name="role" defaultValue="viewer" action={save}>
 *   <legend>Rôle</legend>
 *   <Field as="label"><Input type="radio" value="viewer" /> Lecteur</Field>
 *   <Field as="label"><Input type="radio" value="admin" /> Administrateur</Field>
 * </RadioGroup>
 * ```
 *
 * It draws no frame and takes no room of its own: `border`, `padding` and
 * `margin` give it some.
 *
 * See `<CheckboxGroup>` for the same shape holding an array.
 *
 * `segmented` draws it as one control of several positions, the checked one on
 * a surface that glides to the next. What a radio wraps is its words and its
 * accessible name, its `icon` stands before them:
 *
 * ```jsx
 * <RadioGroup segmented signal={coverSignal} aria-label="Terrains">
 *   <Input type="radio" value="all">Partout</Input>
 *   <Input type="radio" value="covered" icon={<Icon><RoofSvg /></Icon>}>Couvert</Input>
 * </RadioGroup>
 * ```
 *
 * @type {import("preact").FunctionComponent<{
 *   segmented?: boolean,
 *   viewTransition?: boolean | string | ((viewTransition: ViewTransition) => void),
 *   [key: string]: any,
 * }>}
 * @param {boolean} [props.segmented]
 *   As wide as its words; under `expandX`, as wide as its room, in equal parts
 *   (`expandX="content"`: each from the width of its words).
 *   `backgroundColor`, `borderRadius`, `padding` and `spacing` are the frame's.
 *   The segments are set by CSS variables on the group: `--segment-padding-x`,
 *   `--segment-padding-y`, `--segment-color`, `--segment-color-checked`,
 *   `--segment-background-color-checked`, `--segment-box-shadow-checked`,
 *   `--segment-font-weight-checked`… and the glide by `--segmented-duration`.
 *   A position that is not a radio (a picker's `ui`) wears `navi-segment`, and
 *   `data-checked` while it is the one.
 * @param {boolean|string|((viewTransition: ViewTransition) => void)} [props.viewTransition]
 *   A radio checked in the group plays as a view transition of the document:
 *   what reads the group's `signal`, or what its `uiAction` wrote, is seen
 *   going from where it was to where the new value puts it. navi starts the
 *   transition and names nothing: name what moves in CSS under
 *   `:root[data-navi-control-transition]`, worn until the movement is over and
 *   valued with the string given here. A function is called with the
 *   transition as it starts, the state being left still on screen. The
 *   radio's own checked look has changed already; nothing plays under reduced
 *   motion (docs/view_transitions.md).
 */
export const RadioGroup = (props) => {
  const refDefault = useRef(null);
  props.ref = props.ref || refDefault;
  const defaultName = useGeneratedId();
  props.name = props.name || `radio_group_${defaultName}`;
  const radioGroup = <RadioGroupInterface {...props} />;

  return radioGroup;
};

const RadioGroupInterface = (props) => {
  import.meta.css = css;
  const { ref, segmented, expandX } = props;
  const segmentedLook = !segmented
    ? undefined
    : !expandX
      ? "fit"
      : expandX === "content"
        ? "content"
        : "expand";
  const [radioGroupProps, remainingProps, childrenWrapperProps] =
    useControlgroupProps(
      {
        resetOnCancel: true,
        resetOnAbort: true,
        resetOnError: true,
        ...props,
      },
      {
        controlType: "radio_group",
      },
    );
  useFocusGroup(ref, { wrap: "both" });

  return (
    <Box
      as="fieldset"
      {...(segmented ? SEGMENTED_BOX_PROPS : undefined)}
      inline={segmentedLook === "fit" ? true : undefined}
      {...radioGroupProps}
      {...remainingProps}
      name={undefined}
      segmented={undefined}
      data-segmented={segmentedLook}
      styleCSSVars={segmented ? SegmentedStyleCSSVars : undefined}
      baseClassName="navi_radio_group"
      data-callout-point-to-border-box=""
    >
      <ControlgroupChildrenWrapper {...childrenWrapperProps}>
        <RadioGroupSegmentedContext.Provider value={Boolean(segmented)}>
          {props.children}
        </RadioGroupSegmentedContext.Provider>
      </ControlgroupChildrenWrapper>
    </Box>
  );
};
const SEGMENTED_BOX_PROPS = { flex: true, spacing: "2px" };
const SegmentedStyleCSSVars = {
  backgroundColor: "--segmented-background-color",
  borderRadius: "--segmented-border-radius",
  padding: "--segmented-padding",
};
