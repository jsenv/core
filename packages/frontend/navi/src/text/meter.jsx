import { useRef } from "preact/hooks";

import { Box } from "../box/box.jsx";
import { LoadingOutline } from "../graphic/loading/loading_outline.jsx";
import { useAccentColorAttributes } from "../utils/use_accent_color_attributes.js";
import { Quantity } from "./quantity.jsx";

const css = /* css */ `
  /* Typed so that [data-transition] can move the fill's edge: a mask's
     gradient does not interpolate, a length does. */
  @property --x-meter-fill-end {
    syntax: "<length-percentage>";
    inherits: false;
    initial-value: 0px;
  }

  @layer navi {
    .navi_meter {
      --loader-color: var(--navi-loader-color);
      --track-color: #efefef;
      --border-color: #cbcbcb;
      --border-width: 1px;
      --border-radius: 5px;
      --height: 1em;
      --width: 5em;

      /* Semantic fill colors, matching native meter on Chrome/macOS */
      --fill-color-optimum: light-dark(#0f7c0f, #4caf50);
      --fill-color-suboptimum: light-dark(#fdb900, #ffc107);
      --fill-color-even-less-good: light-dark(#d83b01, #f44336);

      --x-color: white;
      --x-shadow-color: black;
      --shadow-size: 0.5em;
    }
  }

  .navi_meter {
    position: relative;
    display: inline-flex;
    box-sizing: border-box;
    width: var(--width);
    height: var(--height);
    align-items: center;
    vertical-align: middle;

    .navi_meter_track_container {
      position: relative;
      width: 100%;
      height: calc(var(--height) * 0.5);
      border-radius: var(--border-radius);

      .navi_meter_track {
        position: absolute;
        inset: 0;
        background-color: var(--track-color);
        border: var(--border-width) solid var(--border-color);
        border-radius: inherit;
      }

      .navi_meter_fill {
        position: absolute;
        inset: 0;
        background-clip: content-box;
        background-color: var(--x-fill-color);
        border-width: var(--border-width);
        border-style: solid;
        border-color: transparent;
        border-radius: inherit;
        /* The ratio spans the content box: the fill paints inside its own
           transparent border, so measuring from the border box would eat
           --border-width out of an already tiny fill. */
        --x-meter-fill-end: calc(
          var(--border-width) + var(--x-fill-ratio, 0) *
            (100% - var(--border-width) * 2)
        );
        /* A mask, not a clip-path: in a page, a clip-path takes a layer of its
           own when a route transition starts, and Chrome for Android can
           photograph it undrawn (docs/view_transitions.md). */
        -webkit-mask-image: linear-gradient(
          to right,
          #000 var(--x-meter-fill-end),
          transparent 0
        );
        mask-image: linear-gradient(
          to right,
          #000 var(--x-meter-fill-end),
          transparent 0
        );
      }

      .navi_meter_caption {
        position: absolute;
        inset: 0;
        z-index: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--x-color);
        font-size: calc(var(--height) * 0.55);
        text-shadow:
          0 0 var(--shadow-size) var(--x-shadow-color),
          0 0 calc(var(--shadow-size) * 0.5) var(--x-shadow-color);
        white-space: nowrap;
        pointer-events: none;
        user-select: none;
      }
    }

    &[data-disabled] {
      opacity: 0.4;
    }

    &[data-accent-needs-dark-fg] {
      --x-color: black;
      --x-shadow-color: white;
    }

    /* When caption is shown, the track takes the full height */
    &[data-has-caption] {
      .navi_meter_track_container {
        height: var(--height);
      }
    }
    /* fillOnly: hide the empty track background */
    &[data-fill-only] {
      .navi_meter_track {
        background-color: transparent;
        border-color: transparent;
      }
    }
    &[data-fill-round] {
      .navi_meter_fill {
        width: calc(
          var(--x-fill-ratio) * (100% - var(--border-width) * 2) +
            var(--border-width) * 2
        );
        -webkit-mask-image: none;
        mask-image: none;
      }
    }
    /* borderless: remove border */
    &[data-borderless] {
      .navi_meter_track {
        border-color: transparent;
      }
    }
    &[data-transition] {
      .navi_meter_fill {
        transition: --x-meter-fill-end 0.4s ease;
      }
      &[data-fill-round] .navi_meter_fill {
        transition: width 0.4s ease;
      }
    }
  }
`;

/**
 * A level inside a range — a quota, a battery, how full a game is — drawn as a
 * track and its fill, announced as a `meter`.
 *
 * @type {import("preact").FunctionComponent<{
 *   value?: number,
 *   min?: number,
 *   max?: number,
 *   low?: number,
 *   high?: number,
 *   optimum?: number,
 *   caption?: import("preact").ComponentChildren,
 *   percentage?: boolean,
 *   fillOnly?: boolean,
 *   fillRound?: boolean,
 *   borderless?: boolean,
 *   transition?: boolean,
 *   loading?: boolean,
 *   readOnly?: boolean,
 *   disabled?: boolean,
 *   trackColor?: string,
 *   borderColor?: string,
 *   [key: string]: any,
 * }>}
 * @param {number} [value=0] Where the level stands, kept inside `min`/`max`.
 * @param {number} [min=0] The start of the range; `max` (1 by default) its end.
 * @param {number} [low] With `high` and `optimum`, which part of the range is
 *   good — the native `<meter>`'s rule: the fill is `--fill-color-optimum` in
 *   the region `optimum` is in, `--fill-color-suboptimum` one region away and
 *   `--fill-color-even-less-good` two away. Without `low` and `high` the whole
 *   range is optimum.
 * @param {import("preact").ComponentChildren} [caption] Written over the track,
 *   which then takes the meter's whole height; without one the track is half
 *   of it. A string caption is also the meter's accessible name.
 * @param {boolean} [percentage] The caption is the fill as a percentage, when
 *   no `caption` is given.
 * @param {boolean} [fillOnly] Only the fill is drawn, not the empty track
 *   behind it. Rounds the fill's end too (`fillRound`).
 * @param {boolean} [fillRound] The fill's end follows the track's radius
 *   rather than being cut straight.
 * @param {boolean} [borderless] The track's border is transparent; its width
 *   stays, so the fill keeps its inset.
 * @param {boolean} [transition] The fill moves to a new value instead of
 *   jumping there.
 */
export const Meter = ({
  value = 0,
  min = 0,
  max = 1,
  low,
  high,
  optimum,
  loading,
  readOnly,
  disabled,
  caption,
  percentage,
  fillOnly,
  fillRound = fillOnly,
  borderless,
  transition,
  style,
  ...rest
}) => {
  import.meta.css = css;
  const defaultRef = useRef();
  const ref = rest.ref || defaultRef;
  value = Number(value);
  min = Number(min);
  max = Number(max);
  if (low !== undefined) low = Number(low);
  if (high !== undefined) high = Number(high);
  if (optimum !== undefined) optimum = Number(optimum);
  const clampedValue = value < min ? min : value > max ? max : value;
  const fillRatio = max === min ? 0 : (clampedValue - min) / (max - min);
  let children = caption;
  if (children === undefined && percentage) {
    children = (
      <Quantity
        loading={loading}
        unit="%"
        unitSizeRatio="1"
        unitColor="inherit"
      >
        {Math.round(fillRatio * 100)}
      </Quantity>
    );
  }
  const level = getMeterLevel(clampedValue, min, max, low, high, optimum);
  const fillColorVar =
    level === "optimum"
      ? "var(--fill-color-optimum)"
      : level === "suboptimum"
        ? "var(--fill-color-suboptimum)"
        : "var(--fill-color-even-less-good)";

  // When fill covers less than half the track, the text center sits on the
  // empty track — use the track color for contrast. Otherwise use fill color.
  const backgroundElementSelector =
    fillRatio >= 0.5 ? ".navi_meter_fill" : ".navi_meter_track";
  useAccentColorAttributes(ref, null, {
    elementSelector: backgroundElementSelector,
  });

  return (
    <Box
      ref={ref}
      role="meter"
      aria-valuenow={clampedValue}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-label={typeof caption === "string" ? caption : undefined}
      baseClassName="navi_meter"
      styleCSSVars={MeterStyleCSSVars}
      basePseudoState={{
        ":read-only": readOnly,
        ":disabled": disabled,
        ":-navi-loading": loading,
        ":-navi-meter-optimum": level === "optimum",
        ":-navi-meter-suboptimum": level === "suboptimum",
        ":-navi-meter-even-less-good": level === "even-less-good",
      }}
      pseudoClasses={MeterPseudoClasses}
      data-has-caption={children !== undefined ? "" : undefined}
      data-fill-only={fillOnly ? "" : undefined}
      data-fill-round={fillRound ? "" : undefined}
      data-borderless={borderless ? "" : undefined}
      data-transition={transition ? "" : undefined}
      style={{
        "--x-fill-ratio": fillRatio,
        "--x-fill-color": fillColorVar,
        ...style,
      }}
      {...rest}
    >
      <span className="navi_meter_track_container">
        <LoadingOutline
          loading={loading}
          color="var(--loader-color)"
          inset={-1}
        />
        <span className="navi_meter_track" />
        <span className="navi_meter_fill" />
        {children && (
          <span className="navi_meter_caption" aria-hidden="true">
            {children}
          </span>
        )}
      </span>
    </Box>
  );
};
const MeterStyleCSSVars = {
  trackColor: "--track-color",
  borderColor: "--border-color",
  borderRadius: "--border-radius",
  height: "--height",
  width: "--width",
};
const MeterPseudoClasses = [
  ":hover",
  ":active",
  ":focus",
  ":focus-visible",
  ":read-only",
  ":disabled",
  ":-navi-loading",
  ":-navi-meter-optimum",
  ":-navi-meter-suboptimum",
  ":-navi-meter-even-less-good",
];

const getMeterLevel = (value, min, max, low, high, optimum) => {
  // Without low/high thresholds the whole range is one region → always optimum
  if (low === undefined && high === undefined) {
    return "optimum";
  }

  const effectiveLow = low !== undefined ? low : min;
  const effectiveHigh = high !== undefined ? high : max;
  const effectiveOptimum = optimum !== undefined ? optimum : (min + max) / 2;

  const getRegion = (v) => {
    if (v < effectiveLow) return 1; // below-low region
    if (v > effectiveHigh) return 3; // above-high region
    return 2; // middle region
  };

  const optimumRegion = getRegion(effectiveOptimum);
  const valueRegion = getRegion(value);
  const distance = Math.abs(optimumRegion - valueRegion);

  if (distance === 0) return "optimum";
  if (distance === 1) return "suboptimum";
  return "even-less-good";
};
