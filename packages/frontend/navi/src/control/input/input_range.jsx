import { useContext, useLayoutEffect, useRef } from "preact/hooks";

import { Box, BoxForwardedPropsContext } from "../../box/box.jsx";
import { LoadingOutline } from "../../graphic/loading/loading_outline.jsx";
import { useAccentColorAttributes } from "../../utils/use_accent_color_attributes.js";
import { useControlProps } from "../control_hooks.jsx";

const css = /* css */ `
  @layer navi {
    .navi_input_range {
      --border-radius: 6px;
      --border-width: var(--navi-control-border-width);
      /* Focus outline */
      --outline-border-radius: var(--navi-control-border-radius);
      --outline-width: var(--navi-focus-outline-width);
      --outline-offset: var(--outline-width);
      --outline-color: var(--navi-focus-outline-color);
      /* Focus outline end */
      --margin: 2px;
      --height: 8px;
      --thumb-size: 16px;
      --thumb-width: var(--thumb-size);
      --thumb-height: var(--thumb-size);
      --press-height: var(--thumb-height);
      --thumb-border-radius: 100%;
      --thumb-cursor: pointer;
      /* Range can contains text (legend etc) */
      --font-size: var(--navi-control-font-size);
      --font-family: var(--navi-control-font-family, inherit);

      --loader-color: var(--navi-loader-color);
      --accent-color: var(--navi-control-accent-color);
      --color-mix-light: black;
      --color-mix-dark: white;
      --color-mix: var(--color-mix-dark);

      --border-color: rgb(150, 150, 150);
      --track-border-color: color-mix(
        in srgb,
        var(--border-color) 35%,
        transparent
      );
      --background-color: #efefef;
      --fill-color: var(--accent-color);
      --thumb-color: var(--accent-color);
      /* Hover */
      --border-color-hover: color-mix(in srgb, var(--border-color) 75%, black);
      --track-border-color-hover: color-mix(
        in srgb,
        var(--track-border-color) 75%,
        black
      );
      --track-color-hover: color-mix(
        in srgb,
        var(--fill-color) 95%,
        var(--color-mix)
      );
      --fill-color-hover: color-mix(
        in srgb,
        var(--fill-color) 80%,
        var(--color-mix)
      );
      --thumb-color-hover: color-mix(
        in srgb,
        var(--thumb-color) 80%,
        var(--color-mix)
      );
      /* Pressed */
      --border-color-pressed: color-mix(
        in srgb,
        var(--border-color) 50%,
        transparent
      );
      --track-border-color-pressed: var(--border-color-pressed);
      --background-color-pressed: color-mix(
        in srgb,
        var(--background-color) 75%,
        white
      );
      --fill-color-pressed: color-mix(in srgb, var(--fill-color) 75%, white);
      --thumb-color-pressed: color-mix(in srgb, var(--thumb-color) 75%, white);
      /* Readonly */
      --border-color-readonly: color-mix(
        in srgb,
        var(--border-color) 30%,
        white
      );
      --track-border-color-readonly: var(--border-color);
      --background-color-readonly: var(--background-color);
      --fill-color-readonly: color-mix(in srgb, var(--fill-color) 30%, grey);
      --thumb-color-readonly: var(--fill-color-readonly);
      /* Disabled */
      --background-color-disabled: color-mix(
        in srgb,
        var(--background-color) 60%,
        transparent
      );
      --border-color-disabled: #b1b1b1;
      --track-border-color-disabled: var(--border-color-disabled);
      --fill-color-disabled: #cbcbcb;
      --thumb-color-disabled: #cbcbcb;
    }
  }

  .navi_input_range {
    --x-fill-ratio: 0;
    --x-border-color: var(--border-color);
    --x-track-border-color: var(--track-border-color);
    --x-background-color: var(--background-color);
    --x-fill-color: var(--fill-color);
    --x-thumb-color: var(--thumb-color);
    --x-thumb-border: none;
    --x-thumb-cursor: var(--thumb-cursor);
    /* Squared from the outside, corner by corner — resolved here once because
       what draws the frame is not this element but the three layers stacked
       below it (background, track, fill), which cannot take it by inherit the
       way a control with a single frame does. A range can arrive wrapped, so
       the ask travels down as inherited custom properties; each corner falls
       back to the track's own radius when nothing asks for anything. */
    --x-range-corner-top-left: var(
      --x-corner-top-left-radius,
      var(--border-radius)
    );
    --x-range-corner-top-right: var(
      --x-corner-top-right-radius,
      var(--border-radius)
    );
    --x-range-corner-bottom-right: var(
      --x-corner-bottom-right-radius,
      var(--border-radius)
    );
    --x-range-corner-bottom-left: var(
      --x-corner-bottom-left-radius,
      var(--border-radius)
    );

    position: relative;
    box-sizing: border-box;
    width: fit-content;
    height: var(--height);
    margin: var(--margin);
    flex-direction: row;
    align-items: center;
    font-size: var(--font-size);
    font-family: var(--font-family);
    /* The ring around the whole control, which follows the claim too: a range
       squared along a seam must not keep a rounded ring over it. */
    border-top-left-radius: var(
      --x-corner-top-left-radius,
      var(--outline-border-radius)
    );
    border-top-right-radius: var(
      --x-corner-top-right-radius,
      var(--outline-border-radius)
    );
    border-bottom-right-radius: var(
      --x-corner-bottom-right-radius,
      var(--outline-border-radius)
    );
    border-bottom-left-radius: var(
      --x-corner-bottom-left-radius,
      var(--outline-border-radius)
    );
    outline-width: var(--outline-width);
    outline-style: none;
    outline-color: var(--outline-color);
    outline-offset: var(--outline-offset);

    /* The press area. As wide as the drawing, since the value a press gives is
       read against this width; as tall as asked, centered on the line and
       overflowing the root, so that nothing moves around the range. */
    .navi_control_input {
      width: 100%;
      height: var(--press-height);
      margin: 0;
      opacity: 0;
      --webkit-appearance: none;
      min-width: inherit;
      font-size: inherit;
      appearance: none;

      /* Never painted (see .navi_input_range_thumb). Its width is the drawn
         thumb's, which the value a press gives depends on. Its height follows
         the press area for Safari on iOS, where a finger only starts a drag
         from inside this box (measured on iOS 26.5). */
      &::-webkit-slider-thumb {
        width: var(--thumb-width);
        height: var(--press-height);
        border-radius: var(--thumb-border-radius);
        -webkit-appearance: none;
        cursor: var(--x-thumb-cursor);
      }
    }

    /* Safari on iOS only starts a drag from inside the native thumb, too narrow
       for a finger once it is the size of the drawing. Scaled rather than sized:
       the value a press gives is read against its layout width. The clip keeps it
       off what is next to the range when it sits at an end of the line. */
    @media (pointer: coarse) {
      .navi_control_input {
        overflow: clip;

        &::-webkit-slider-thumb {
          transform: scaleX(3);
        }
      }
    }

    .navi_input_range_accent_probe {
      position: absolute;
      width: 0;
      height: 0;
      background-color: var(--accent-color);
      visibility: hidden;
      pointer-events: none;
    }

    .navi_input_range_background {
      position: absolute;
      width: 100%;
      height: var(--height);
      background: var(--x-background-color);
      border-width: var(--border-width);
      border-style: solid;
      border-color: var(--x-border-color);
      border-top-left-radius: var(--x-range-corner-top-left);
      border-top-right-radius: var(--x-range-corner-top-right);
      border-bottom-right-radius: var(--x-range-corner-bottom-right);
      border-bottom-left-radius: var(--x-range-corner-bottom-left);
    }
    .navi_input_range_track {
      position: absolute;
      box-sizing: border-box;
      width: 100%;
      height: var(--height);
      border-width: var(--border-width);
      border-style: solid;
      border-color: var(--x-track-border-color);
      border-top-left-radius: var(--x-range-corner-top-left);
      border-top-right-radius: var(--x-range-corner-top-right);
      border-bottom-right-radius: var(--x-range-corner-bottom-right);
      border-bottom-left-radius: var(--x-range-corner-bottom-left);
    }
    .navi_input_range_fill {
      position: absolute;
      width: 100%;
      height: var(--height);
      background: var(--x-fill-color);
      background-clip: content-box;
      border-top-left-radius: var(--x-range-corner-top-left);
      border-top-right-radius: var(--x-range-corner-top-right);
      border-bottom-right-radius: var(--x-range-corner-bottom-right);
      border-bottom-left-radius: var(--x-range-corner-bottom-left);
      /* A mask, not a clip-path: in a page, a clip-path takes a layer of its
         own when a route transition starts, the thumb over it another, and
         Chrome for Android can photograph them undrawn
         (docs/view_transitions.md). */
      -webkit-mask-image: linear-gradient(
        to right,
        #000 calc(var(--x-fill-ratio) * 100%),
        transparent 0
      );
      mask-image: linear-gradient(
        to right,
        #000 calc(var(--x-fill-ratio) * 100%),
        transparent 0
      );
    }
    .navi_input_range_thumb {
      position: absolute;
      left: calc(
        var(--x-fill-ratio) * (100% - var(--thumb-size)) + var(--thumb-size) / 2
      );
      width: var(--thumb-width);
      height: var(--thumb-height);
      background: var(--x-thumb-color);
      border: var(--x-thumb-border);
      border-radius: var(--thumb-border-radius);
      transform: translateX(-50%);
      cursor: var(--x-thumb-cursor);
    }
    .navi_input_range_focus_proxy {
      position: absolute;
      inset: 0;
      opacity: 0;
    }

    /* Hover */
    &[data-hover] {
      --x-border-color: var(--border-color-hover);
      --x-track-border-color: var(--track-border-color-hover);
      --x-fill-color: var(--fill-color-hover);
      --x-thumb-color: var(--thumb-color-hover);
    }
    /* Pressed */
    &[data-pressed] {
      --x-border-color: var(--border-color-pressed);
      --x-track-border-color: var(--track-border-color-pressed);
      --x-background-color: var(--background-color-pressed);
      --x-fill-color: var(--fill-color-pressed);
      --x-thumb-color: var(--thumb-color-pressed);
    }
    /* Focus */
    &[data-focus-visible] {
      outline-style: solid;
    }
    /* Readonly */
    &[data-readonly] {
      --x-background-color: var(--background-color-readonly);
      --x-track-border-color: var(--track-border-color-readonly);
      --x-border-color: var(--border-color-readonly);
      --x-fill-color: var(--fill-color-readonly);
      --x-thumb-color: var(--thumb-color-readonly);
      --x-thumb-cursor: default;
    }
    /* Disabled */
    &[data-disabled] {
      --x-background-color: var(--background-color-disabled);
      --x-border-color: var(--border-color-disabled);
      --x-track-border-color: var(--track-border-color-disabled);
      --x-fill-color: var(--fill-color-disabled);
      --x-thumb-color: var(--thumb-color-disabled);
      --x-thumb-cursor: default;
      --x-accent-color: var(--accent-color-disabled);
    }
    /* Callout (info, warning, error) */
    &[data-callout] {
    }

    &[data-accent-light] {
      --color-mix: var(--color-mix-light);
    }
    &[data-accent-very-light] {
      --background-color: rgba(0, 0, 0, 0.15);
      --track-border-color: rgba(0, 0, 0, 0.25);
    }
  }
`;

export const InputRange = (props) => {
  const defaultRef = useRef();
  props.ref = props.ref || defaultRef;

  return <InputRangeFieldInterface {...props} />;
};

const InputRangeFieldInterface = (props) => {
  import.meta.css = css;
  const { ref } = props;
  const updateFillRatio = () => {
    const input = ref.current;
    if (!input) {
      return;
    }
    const inputValue = input.value;
    const ratio = (inputValue - input.min) / (input.max - input.min);
    input.parentNode.style.setProperty("--x-fill-ratio", ratio);
  };
  const [rangeRootProps, rangeHostProps] = useControlProps(props, {
    controlType: "input",
  });
  const { basePseudoState } = rangeHostProps;
  const loading = basePseudoState[":-navi-loading"];

  const boxRef = useRef();
  useAccentColorAttributes(boxRef, props.accentColor, {
    elementSelector: ".navi_input_range_accent_probe",
  });

  return (
    <Box
      as="span"
      flex
      baseClassName="navi_input_range"
      styleCSSVars={RangeStyleCSSVars}
      pseudoStateSelector=".navi_control_input"
      visualSelector=".navi_control_input"
      pseudoClasses={RangePseudoClasses}
      pseudoElements={RangePseudoElements}
      data-callout-anchor=".navi_input_range_thumb"
      hasChildUsingForwardedProps
      {...rangeRootProps}
      basePseudoState={basePseudoState}
      ref={boxRef}
    >
      <span className="navi_input_range_accent_probe" aria-hidden="true" />
      <LoadingOutline
        loading={loading}
        color="var(--loader-color)"
        inset={-1}
      />
      <div className="navi_input_range_background" />
      <div className="navi_input_range_fill" />
      <div className="navi_input_range_track" />
      <div className="navi_input_range_thumb" data-callout-arrow-x="center" />
      <RangeNativeInput {...rangeHostProps} updateFillRatio={updateFillRatio} />
    </Box>
  );
};
const RangeNativeInput = (props) => {
  const { updateFillRatio } = props;
  const rangeBoxProps = useContext(BoxForwardedPropsContext);

  useLayoutEffect(() => {
    updateFillRatio();
  }, []);

  return (
    <Box
      {...props}
      {...rangeBoxProps}
      updateFillRatio={undefined}
      onnavi_ui_state_change={() => {
        updateFillRatio();
      }}
      as="input"
      type="range"
      baseClassName="navi_control_input"
    />
  );
};
const RangeStyleCSSVars = {
  "pressHeight": ["--press-height", "height"],
  "outlineWidth": "--outline-width",
  "borderRadius": "--border-radius",
  "borderColor": "--border-color",
  "backgroundColor": "--background-color",
  "accentColor": "--accent-color",
  ":hover": {
    borderColor: "--border-color-hover",
    backgroundColor: "--background-color-hover",
    fillColor: "--fill-color-hover",
    thumbColor: "--thumb-color-hover",
  },
  ":-navi-pressed": {
    borderColor: "--border-color-hover",
    backgroundColor: "--background-color-hover",
    fillColor: "--fill-color-pressed",
    thumbColor: "--thumb-color-pressed",
  },
  ":read-only": {
    borderColor: "--border-color-readonly",
    backgroundColor: "--background-color-readonly",
    fillColor: "--fill-color-readonly",
    thumbColor: "--thumb-color-readonly",
  },
  ":disabled": {
    borderColor: "--border-color-disabled",
    backgroundColor: "--background-color-disabled",
    fillColor: "--fill-color-disabled",
    thumbColor: "--thumb-color-disabled",
  },
};
const RangePseudoClasses = [
  ":hover",
  ":active",
  ":-navi-pressed",
  ":focus",
  ":focus-visible",
  ":read-only",
  ":disabled",
  ":-navi-loading",
];
const RangePseudoElements = ["::-navi-loader"];
