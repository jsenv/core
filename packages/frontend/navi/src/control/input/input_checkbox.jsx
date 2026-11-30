import { useRef } from "preact/hooks";

import { Box } from "../../box/box.jsx";
import { LoadingOutline } from "../../graphic/loading/loading_outline.jsx";
import { useAccentColorAttributes } from "../../utils/use_accent_color_attributes.js";
import { SwitchCSSVars, SwitchUI } from "./switch_ui.jsx";
import { useCheckableProps } from "./use_checkable_props.js";
import { useGeneratedId } from "../../utils/use_generated_id.js";

const css = /* css */ `
  @layer navi {
    .navi_checkbox {
      --border-radius: var(--navi-checkbox-border-radius);
      --border-width: var(--navi-control-border-width);
      /* Focus outline */
      --outline-width: var(--navi-focus-outline-width);
      --outline-offset: calc(0.5 * var(--outline-width));
      --outline-color: var(--navi-focus-outline-color);
      /* Focus outline end */
      --margin: 3px 3px 3px 4px;
      --font-size: var(--navi-control-font-size);
      --font-family: var(--navi-control-font-family, inherit);
      --width: round(1em, 1px);
      --height: round(1em, 1px);
      --loader-color: var(--navi-loader-color);
      --border-color: var(--navi-control-border-color);
      --background-color: white;
      --accent-color: var(--navi-control-accent-color);
      --background-color-checked: var(--accent-color);
      --border-color-checked: var(--accent-color);
      --checkmark-color: white;
      --cursor: pointer;
      --color-mix-light: black;
      --color-mix-dark: white;
      --color-mix: var(--color-mix-dark);

      /* Hover */
      --border-color-hover: color-mix(in srgb, var(--border-color) 60%, black);
      --border-color-hover-checked: color-mix(
        in srgb,
        var(--border-color-checked) 80%,
        var(--color-mix)
      );
      --background-color-hover: var(--background-color);
      --background-color-hover-checked: color-mix(
        in srgb,
        var(--background-color-checked) 80%,
        var(--color-mix)
      );
      /* Readonly */
      --border-color-readonly: color-mix(
        in srgb,
        var(--border-color) 30%,
        white
      );
      --border-color-readonly-checked: #d3d3d3;
      --background-color-readonly-checked: color-mix(
        in srgb,
        var(--background-color-checked) 30%,
        grey
      );
      --checkmark-color-readonly: #eeeeee;
      /* Disabled */
      --border-color-disabled: var(--border-color-readonly);
      --background-color-disabled: rgba(248, 248, 248, 0.7);
      --checkmark-color-disabled: #eeeeee;
      --border-color-disabled-checked: #d3d3d3;
      --background-color-disabled-checked: #d3d3d3;

      /* Button specific: the tokens a Button reads, so an app theming its
         buttons themes this one too. */
      --button-border-color: var(--navi-control-border-color);
      --button-background-color: var(--navi-button-background-color);
      --button-border-color-hover: color-mix(
        in srgb,
        var(--button-border-color) 70%,
        black
      );
      --button-background-color-hover: color-mix(
        in srgb,
        var(--button-background-color) 95%,
        black
      );
      --button-background-color-readonly: var(--button-background-color);
      --button-background-color-disabled: var(
        --button-background-color-readonly
      );
    }

    /* A variant moves the DEFAULTS and never the resolved values (--x-*), so
       a prop (inline on this element) and an app's own rule on the checkbox
       still win, as they do over the defaults above. */
    .navi_checkbox[data-variant="switch"] {
      --margin: var(--switch-margin);
      --width: var(--switch-outer-width);
      --height: unset;
      --border-radius: var(--switch-border-radius);
      --background-color: var(--switch-background-color);
      --background-color-hover: var(--switch-background-color-hover);
      --background-color-readonly: var(--switch-background-color-readonly);
      --background-color-disabled: var(--switch-background-color-disabled);
      --background-color-checked: var(--switch-background-color-checked);
      --background-color-hover-checked: var(
        --switch-background-color-hover-checked
      );
      --background-color-readonly-checked: var(
        --switch-background-color-readonly-checked
      );
      --background-color-disabled-checked: var(
        --switch-background-color-disabled-checked
      );
      --border-color: var(--switch-border-color);
      --border-color-hover: var(--switch-border-color-hover);
      --border-color-readonly: var(--switch-border-color-readonly);
      --border-color-disabled: var(--switch-border-color-disabled);
      --border-color-checked: var(--switch-border-color-checked);
      --border-color-hover-checked: var(--switch-border-color-hover-checked);
      --border-color-readonly-checked: var(
        --switch-border-color-readonly-checked
      );
      --border-color-disabled-checked: var(
        --switch-border-color-disabled-checked
      );
    }
    .navi_checkbox[data-variant="icon"] {
      --margin: 0;
      --width: auto;
      --height: auto;
    }
    .navi_checkbox[data-variant="button"] {
      --margin: 0;
      --width: auto;
      --height: auto;
      --font-family: var(
        --navi-button-font-family,
        var(--navi-control-font-family, inherit)
      );
      --border-color: var(--button-border-color);
      --border-color-hover: var(--button-border-color-hover);
      --background-color: var(--button-background-color);
      --background-color-hover: var(--button-background-color-hover);
      --background-color-readonly: var(--button-background-color-readonly);
      --background-color-disabled: var(--button-background-color-disabled);
    }
    /* Without words: a square around its checkmark or its icon, as big as
       that drawing. The checkmark says it is checked, so the square keeps the
       button's surface and the mark is drawn in the button's ink. */
    .navi_checkbox[data-variant="button"]:not([data-label]) {
      --button-padding-x-default: 0;
      --button-padding-y-default: 0;
      --border-color-checked: var(--button-border-color);
      --border-color-hover-checked: var(--button-border-color-hover);
      --background-color-checked: var(--button-background-color);
      --background-color-hover-checked: var(--button-background-color-hover);
      --checkmark-color: currentColor;
    }
    /* With words: the box of a Button — its padding, its radius (the
       checkbox cap is for a ~1em square) and the control line. Checked, it
       fills with the accent as any checkbox does: words that change say it
       too, but not every label changes. */
    .navi_checkbox[data-variant="button"][data-label] {
      --border-radius: var(--navi-control-border-radius);
      --button-padding-x-default: var(--navi-button-padding-x-default);
      --button-padding-y-default: var(--navi-button-padding-y-default);

      line-height: var(--navi-control-line-height);
    }
    /* buttonVariant="discrete": the Button's discrete (button_ui.jsx) — no
       box at rest, a wash on hover. Checked with words, it still fills. */
    .navi_checkbox[data-variant="button"][data-button-variant="discrete"] {
      --border-width: 0;
      --button-border-color: transparent;
      --button-border-color-hover: var(--button-border-color);
      --button-background-color: transparent;
      --button-background-color-hover: color-mix(
        in srgb,
        currentColor 8%,
        var(--button-background-color)
      );
    }
  }

  .navi_checkbox {
    --x-background-color: var(--background-color);
    --x-border-color: var(--border-color);
    --x-checkmark-color: var(--checkmark-color);
    --x-cursor: var(--cursor);

    position: relative;
    display: inline-flex;
    box-sizing: border-box;
    width: var(--width);
    min-width: var(--width); /* Do not allow to shrink */
    height: var(--height);
    min-height: var(--height); /* Do not allow to shrink */
    margin: var(--margin);
    font-size: var(--font-size);
    font-family: var(--font-family);
    background-color: var(--x-background-color);
    border-width: var(--border-width);
    border-style: solid;
    border-color: var(--x-border-color);
    /* Squared from the outside, corner by corner: a checkbox in a group can
       arrive wrapped (in a label, in a row carrying a state), and the ask then
       travels down as inherited custom properties rather than as a radius
       landing on this element. Each corner falls back to the checkbox's own
       radius when nothing asks for anything. */
    border-top-left-radius: var(
      --x-corner-top-left-radius,
      var(--border-radius)
    );
    border-top-right-radius: var(
      --x-corner-top-right-radius,
      var(--border-radius)
    );
    border-bottom-right-radius: var(
      --x-corner-bottom-right-radius,
      var(--border-radius)
    );
    border-bottom-left-radius: var(
      --x-corner-bottom-left-radius,
      var(--border-radius)
    );
    outline-width: var(--outline-width);
    outline-style: none;
    outline-color: var(--outline-color);
    outline-offset: var(--outline-offset);

    .navi_control_input {
      position: absolute;
      inset: 0;
      margin: 0;
      border: none;
      border-radius: inherit;
      opacity: 0;
      appearance: none; /* This allows border-radius to have an effect */
      cursor: var(--x-cursor);
    }

    .navi_checkbox_accent_probe {
      position: absolute;
      width: 0;
      height: 0;
      background-color: var(--accent-color);
      visibility: hidden;
      pointer-events: none;
    }

    .navi_checkbox_icon {
      display: flex;
      aspect-ratio: inherit;
      height: 1em;
      align-items: center;
      justify-content: center;
    }

    /* Focus */
    &[data-focus-visible] {
      z-index: 1;
      outline-style: solid;
    }
    /* Hover */
    &[data-hover] {
      --x-background-color: var(--background-color-hover);
      --x-border-color: var(--border-color-hover);

      &[data-checked] {
        --x-border-color: var(--border-color-hover-checked);
        --x-background-color: var(--background-color-hover-checked);
      }
    }
    /* Checked */
    &[data-checked] {
      --x-background-color: var(--background-color-checked);
      --x-border-color: var(--border-color-checked);
    }
    /* Readonly */
    &[data-readonly],
    &[data-readonly][data-hover] {
      --x-border-color: var(--border-color-readonly);
      --x-background-color: var(--background-color-readonly);
      --x-cursor: default;

      &[data-checked] {
        --x-border-color: var(--border-color-readonly-checked);
        --x-background-color: var(--background-color-readonly-checked);
        --x-checkmark-color: var(--checkmark-color-readonly);
      }
    }
    /* Disabled */
    &[data-disabled] {
      --x-border-color: var(--border-color-disabled);
      --x-background-color: var(--background-color-disabled);
      --x-cursor: default;

      &[data-checked] {
        --x-border-color: var(--border-color-disabled-checked);
        --x-background-color: var(--background-color-disabled-checked);
        --x-checkmark-color: var(--checkmark-color-disabled);
      }
    }

    /* Accent color adaptations */
    &[data-accent-light] {
      --color-mix: var(--color-mix-light);
    }

    /* The checkmark: in the checkbox, and in the button without words */
    .navi_checkbox_marker {
      opacity: 0;
      stroke: var(--x-checkmark-color);
      transform: scale(0.5);
    }
    &[data-checked] .navi_checkbox_marker {
      opacity: 1;
      transform: scale(1);
      transition-property: opacity, transform;
      transition-duration: 0.15s;
      transition-timing-function: ease;
    }

    /* Checkbox variant */
    &[data-variant="checkbox"] {
      .navi_checkbox_marker {
        width: 100%;
        height: 100%;
      }

      &[data-accent-very-light] {
        --x-background-color: rgba(0, 0, 0, 0.15);
        &[data-checked] {
          --x-background-color: var(--background-color-checked);
        }
      }
      &[data-accent-needs-dark-fg] {
        --x-checkmark-color: rgb(55, 55, 55);
      }
    }

    /* Switch variant */
    /* Its defaults are in the layer above. */
    &[data-variant="switch"] {
      --switch-outer-width: calc(var(--switch-width) + var(--switch-padding));

      position: relative;
      /* We compute ourselves the width + padding otherwise during */
      /* translation subpixel rounding makes the thumb feels too much to the right by 1px */
      /* We use !important to win over anything that would be set globally */
      box-sizing: content-box !important;
      min-width: var(--switch-outer-width);
      padding: var(--switch-padding);
      background-color: var(--x-background-color);
    }

    &[data-variant="icon"] {
      background: none;
      border: none;
    }

    &[data-variant="button"] {
      padding-top: var(
        --button-padding-top,
        var(
          --button-padding-y,
          var(--button-padding, var(--button-padding-y-default))
        )
      );
      padding-right: var(
        --button-padding-right,
        var(
          --button-padding-x,
          var(--button-padding, var(--button-padding-x-default))
        )
      );
      padding-bottom: var(
        --button-padding-bottom,
        var(
          --button-padding-y,
          var(--button-padding, var(--button-padding-y-default))
        )
      );
      padding-left: var(
        --button-padding-left,
        var(
          --button-padding-x,
          var(--button-padding, var(--button-padding-x-default))
        )
      );
      align-items: center;
      justify-content: center;

      /* The square is as big as what it holds, and an svg has no size of its
         own: the mark gets the 1em an icon gets. */
      .navi_checkbox_marker {
        width: 1em;
        height: 1em;
      }

      /* The words are written over the fill, in the ink the checkmark
         would have been drawn in. */
      &[data-label] {
        &[data-checked] .navi_checkbox_label {
          color: var(--x-checkmark-color);
        }
        &[data-accent-needs-dark-fg] {
          --x-checkmark-color: rgb(55, 55, 55);
        }
      }
    }
  }
`;

export const InputCheckbox = (props) => {
  const defaultRef = useRef();
  props.ref = props.ref || defaultRef;
  const valueWarnedRef = useRef(false);
  if (import.meta.dev && !valueWarnedRef.current) {
    // `true` is what `boolean` writes into `value` below, and Preact hands the
    // same props object back on a re-render the component triggers itself.
    if (props.boolean && props.value !== undefined && props.value !== true) {
      valueWarnedRef.current = true;
      console.warn(
        `[checkbox] "boolean" is true or false, its "value" is ignored: remove value={${JSON.stringify(props.value)}}.`,
      );
    } else if (!props.boolean && props.value === true) {
      valueWarnedRef.current = true;
      console.warn(
        `[checkbox] value={true} is a value like any other: unchecked is undefined. For a yes/no (true or false), use the "boolean" prop.`,
      );
    }
  }
  if (props.boolean) {
    props.value = true;
  } else if (props.value === undefined) {
    props.value = "on";
  }

  if (props.headless) {
    return <InputCheckboxHeadless {...props} headless={undefined} />;
  }
  return <InputCheckboxFieldInterface {...props} />;
};

const InputCheckboxHeadless = (props) => {
  const [checkboxRootProps, checkboxHostProps] = useCheckableProps(props);

  return (
    <RealInputCheckbox
      pseudoClasses={CheckboxPseudoClasses}
      navi-visually-hidden=""
      navi-focus-delegate=""
      aria-hidden="true"
      {...checkboxRootProps}
      {...checkboxHostProps}
    />
  );
};

const InputCheckboxFieldInterface = (props) => {
  import.meta.css = css;
  const [checkboxRootProps, checkboxHostProps] = useCheckableProps(props);
  const {
    icon,
    switch: switchProp,
    buttonVariant,
    variant = buttonVariant
      ? "button"
      : icon
        ? "icon"
        : switchProp
          ? "switch"
          : "checkbox", // "checkbox", "switch", "icon", "button"
    accentColor,
  } = props;
  const { basePseudoState, checked, children } = checkboxHostProps;
  const loading = basePseudoState[":-navi-loading"];
  // A checkbox drawn as a button can carry words — "Edit" / "Done", a
  // setting's name — which are its label and its accessible name: a mode one
  // toggles is a checkbox, not a button writing a signal on each press.
  const hasLabel =
    variant === "button" &&
    children !== undefined &&
    children !== null &&
    children !== false;
  const labelId = useGeneratedId();
  const boxRef = useRef();
  // The icon is the app's drawing, with no box around it: the checkbox paints
  // nothing with the accent.
  const accentPainted = variant !== "icon";
  useAccentColorAttributes(boxRef, accentColor, {
    elementSelector: ".navi_checkbox_accent_probe",
    enabled: accentPainted,
  });
  let visualVnode;
  if (variant === "icon" || icon) {
    visualVnode = (
      <div className="navi_checkbox_icon" aria-hidden="true">
        {Array.isArray(icon) ? icon[checked ? 1 : 0] : icon}
      </div>
    );
  } else if (variant === "switch") {
    visualVnode = <SwitchUI />;
  } else if (hasLabel) {
    visualVnode = null;
  } else {
    visualVnode = (
      <Box
        className="navi_checkbox_marker"
        as="svg"
        viewBox="0 0 12 12"
        aria-hidden="true"
      >
        <path d="M10.5 2L4.5 9L1.5 5.5" fill="none" strokeWidth="2" />
      </Box>
    );
  }

  return (
    <Box
      as="span"
      // A checkbox drawn as a button is square around its checkmark or its
      // icon, and as wide as its words when it has some (passing any custom
      // width/height disables the aspect ratio the square prop forces).
      square={variant === "button" && !hasLabel ? true : undefined}
      {...checkboxRootProps}
      ref={boxRef}
      variant={undefined}
      switch={undefined}
      icon={undefined}
      buttonVariant={undefined}
      data-variant={variant}
      data-button-variant={variant === "button" ? buttonVariant : undefined}
      data-label={hasLabel ? "" : undefined}
      baseClassName="navi_checkbox"
      pseudoStateSelector=".navi_control_input"
      styleCSSVars={
        variant === "switch"
          ? CheckboxSwitchStyleCSSVars
          : variant === "button"
            ? CheckboxButtonStyleCSSVars
            : CheckboxStyleCSSVars
      }
      basePseudoState={basePseudoState}
      pseudoClasses={CheckboxPseudoClasses}
      pseudoElements={CheckboxPseudoElements}
    >
      {accentPainted ? (
        <span className="navi_checkbox_accent_probe" aria-hidden="true" />
      ) : null}
      <LoadingOutline
        loading={loading}
        inset={-1}
        color="var(--loader-color)"
      />
      {visualVnode}
      {hasLabel ? (
        <span className="navi_checkbox_label" id={labelId}>
          {children}
        </span>
      ) : null}
      <RealInputCheckbox
        {...checkboxHostProps}
        switch={switchProp ? "" : undefined}
        // eslint-disable-next-line react/no-children-prop
        children={hasLabel ? undefined : children}
        aria-labelledby={
          hasLabel &&
          checkboxHostProps["aria-label"] === undefined &&
          checkboxHostProps["aria-labelledby"] === undefined
            ? labelId
            : checkboxHostProps["aria-labelledby"]
        }
      />
    </Box>
  );
};
const RealInputCheckbox = (props) => {
  return (
    <Box
      {...props}
      as="input"
      type="checkbox"
      baseClassName="navi_control_input"
      data-callout-arrow-x="center"
    />
  );
};
const CheckboxStyleCSSVars = {
  "width": "--width",
  "height": "--height",
  "outlineWidth": "--outline-width",
  "borderWidth": "--border-width",
  "backgroundColor": "--background-color",
  "borderColor": "--border-color",
  "accentColor": "--accent-color",
  ":hover": {
    backgroundColor: "--background-color-hover",
    borderColor: "--border-color-hover",
  },
  ":active": {
    borderColor: "--border-color-active",
  },
  ":read-only": {
    backgroundColor: "--background-color-readonly",
    borderColor: "--border-color-readonly",
  },
  ":disabled": {
    backgroundColor: "--background-color-disabled",
    borderColor: "--border-color-disabled",
  },
};
const CheckboxSwitchStyleCSSVars = {
  ...CheckboxStyleCSSVars,
  ...SwitchCSSVars,
};
const CheckboxButtonStyleCSSVars = {
  ...CheckboxStyleCSSVars,
  padding: "--button-padding",
  paddingX: "--button-padding-x",
  paddingY: "--button-padding-y",
  paddingTop: "--button-padding-top",
  paddingRight: "--button-padding-right",
  paddingBottom: "--button-padding-bottom",
  paddingLeft: "--button-padding-left",
};
const CheckboxPseudoClasses = [
  ":hover",
  ":active",
  ":focus",
  ":focus-visible",
  ":read-only",
  ":disabled",
  ":checked",
  ":-navi-loading",
];
const CheckboxPseudoElements = ["::-navi-loader", "::-navi-checkmark"];
