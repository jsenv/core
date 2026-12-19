import { performTabNavigation } from "@jsenv/dom";
import { useContext, useEffect, useRef } from "preact/hooks";

import { Box } from "@jsenv/navi/src/box/box.jsx";
import { stringifyStyleValue } from "@jsenv/navi/src/box/box_style_util.js";
import { ChevronDownSvg } from "@jsenv/navi/src/graphic/icons/chevron_updown_svg.jsx";
import { CloseSvg } from "@jsenv/navi/src/graphic/icons/close_svg.jsx";
import { LoadingOutline } from "@jsenv/navi/src/graphic/loading/loading_outline.jsx";
import {
  createComponentResolver,
  renderResolver,
} from "@jsenv/navi/src/resolver/resolver.jsx";
import { MaxLinesContext } from "@jsenv/navi/src/text/max_lines_context.js";
import { buttonI18n } from "@jsenv/navi/src/text/navi_i18n.js";
import { Icon, Text } from "@jsenv/navi/src/text/text.jsx";
import { compareTwoJsValues } from "@jsenv/navi/src/utils/compare_two_js_values.js";
import { renderSafe } from "@jsenv/navi/src/utils/render_safe.js";
import {
  ControlIdContext,
  ControlNameContext,
  ReadOnlyContext,
} from "../control_context.js";
import {
  ControlFacadeChildrenWrapper,
  readOnlyHandedDown,
  ReadOnlyProvider,
  useControlFacadeProps,
} from "../control_hooks.jsx";
import { getUIStateControllerById } from "../controller_registry.js";
import { uiStateHoldsNothing } from "../ui_state_controller.js";
import { Button } from "../input/button.jsx";
import { resolveInputProps } from "../input/resolve_input_props.js";
import { useAutoSelectReadOnly } from "../input/use_autoselect_read_only.js";
import { createOpenToken } from "../rules/control_callout.js";
import { dispatchRequestInteraction } from "../rules/control_interaction.js";
import {
  dispatchRequestClearUIState,
  dispatchRequestSetUIState,
  getUIStateFromElement,
} from "../ui_state_dom.js";
import { sendClosedPickerChange } from "./picker_closed_change.js";
import { PickerConfirmResolver } from "./picker_confirm.jsx";
import {
  getPickerHostLabelId,
  getPickerHostRole,
  PickerContext,
  pickerUIIsNaviOwn,
  usePickerContext,
} from "./picker_context.jsx";
import { renderPickerCustomOrNative } from "./picker_custom.jsx";
import { PICKER_PRESET_RESOLVER_MAP } from "./picker_preset.jsx";
import {
  PickerArrayUI,
  PickerChip,
  PickerColorUI,
  PickerObjectUI,
  PickerDatetimeUI,
  PickerDateUI,
  PickerDurationUI,
  PickerFileUI,
  PickerTimeUI,
  PickerWeekUI,
} from "./picker_types.jsx";
import { CalendarSvg } from "../../graphic/icons/calendar_svg.jsx";
import { ClockSvg } from "../../graphic/icons/clock_svg.jsx";
import { ColorSvg } from "../../graphic/icons/color_svg.jsx";
import { DurationSvg } from "../../graphic/icons/duration_svg.jsx";
import { FileSvg } from "../../graphic/icons/file_svg.jsx";
import { PencilSvg } from "../../graphic/icons/pencil_svg.jsx";

const css = /* css */ `
  /* The font size of what holds a picker, as a length: registered, the 1em
     below computes to the pixels of the element it is declared on — the
     picker's container — and reaches the popup as that, past the size the
     picker sets for its own trigger (see .navi_picker_content). */
  @property --navi-picker-container-font-size {
    syntax: "<length>";
    inherits: true;
    initial-value: 16px;
  }

  @layer navi {
    :where(:has(> .navi_picker)) {
      --navi-picker-container-font-size: 1em;
    }

    .navi_picker {
      --picker-border-radius: var(--navi-control-border-radius);
      --picker-border-width: var(--navi-control-border-width);
      /* The name a Group reads its members' border width under (group.jsx). */
      --border-width: var(--picker-border-width);
      /* Focus outline */
      --picker-outline-width: var(--navi-focus-outline-width);
      --picker-outline-offset: calc(-0.5 * var(--picker-outline-width));
      --picker-outline-color: var(--navi-focus-outline-color);
      /* Focus outline end */
      --picker-padding-x-default: var(--navi-picker-padding-x-default);
      --picker-padding-y-default: var(--navi-picker-padding-y-default);
      --picker-font-size: var(--navi-control-font-size);
      /* The trigger's weight, when it is given one: written on its frame
         rather than on this root, which also holds the popup (see
         .navi_picker_box). Declared on every root so a picker in a popup does
         not inherit the weight of the one that opened it. */
      --picker-font-weight: initial;
      --picker-font-family: var(--navi-control-font-family, inherit);
      --picker-loader-color: var(--navi-loader-color);
      --picker-cta-background-color: var(--navi-accent-color);
      --picker-border-color: var(--navi-control-border-color);
      --picker-background-color: white;
      --picker-color: currentColor;
      --picker-placeholder-color: var(--navi-placeholder-color);
      --picker-placeholder-font-weight: var(--navi-placeholder-font-weight);
      --picker-placeholder-font-style: var(--navi-placeholder-font-style);
      --picker-placeholder-font-size: var(--navi-placeholder-font-size);
      --picker-color-dimmed: color-mix(in srgb, currentColor 60%, transparent);
      /* Hover */
      --picker-border-color-hover: color-mix(
        in srgb,
        var(--picker-border-color) 70%,
        black
      );
      --picker-background-color-hover: color-mix(
        in srgb,
        var(--picker-background-color) 95%,
        black
      );
      /* Readonly */
      --picker-border-color-readonly: color-mix(
        in srgb,
        var(--picker-border-color) 45%,
        transparent
      );
      --picker-background-color-readonly: var(--picker-background-color);
      --picker-color-readonly: var(--picker-color-dimmed);
      /* Disabled */
      --picker-border-color-disabled: var(--picker-border-color-readonly);
      --picker-background-color-disabled: color-mix(
        in srgb,
        var(--picker-background-color) 95%,
        grey
      );
      --picker-color-disabled: var(--picker-color-dimmed);
      /* Icon */
      --picker-icon-color: #5e4e4e;
      --picker-icon-color-readonly: color-mix(
        in srgb,
        var(--picker-icon-color) 45%,
        transparent
      );
      --picker-icon-color-disabled: var(--picker-icon-color-readonly);
      --picker-icon-color-hover: var(--picker-icon-color);
      /* Where the slots sit INSIDE the box, visible only once the box is bigger
         than what it holds (a width/height the caller gave it). Distinct from
         textAlign, which places the text inside the value slot; this places the
         slots themselves. */
      --picker-align-x-default: flex-start;
      --picker-align-y-default: center;
      /* Unset by default: the text follows the column (see .navi_picker_value).
         Declared on every root all the same, so a picker in a popup does not
         inherit it from the variant around it. */
      --picker-text-align-default: initial;

      /* Layered, the font and the line: an app's own typography on the picker
         wins without having to go through the --picker-* variables, as on a
         button (see button_ui.jsx). */
      font-size: var(--picker-font-size);
      font-family: var(--picker-font-family);
      /* The control line, like the control font: a picker is drawn by hand next
         to inputs that sit on it, and its box is sized in lh — the same number
         of pixels, or a picker and an input in one row are not the same height
         and their text is not on the same row. */
      line-height: var(--navi-control-line-height);
    }

    /* A variant states what the caller did NOT: it moves the DEFAULTS
       (--picker-*) and never the resolved values (--x-picker-*), so a
       backgroundColor/borderColor/padding prop — which lands inline on this
       same element — still wins, and so does an app's own rule on the picker,
       as it does over the defaults above. The per-state defaults are
       re-pointed at the base one too, otherwise the formulas above (hover = 5%
       black over the background, disabled = 5% grey) would repaint a box the
       variant just took away. */
    /* icon: an icon trigger with nothing painted around it. The shape is the
       icon prop's, which this variant carries (see [data-icon] below); what it
       adds is the absence of a surface. */
    .navi_picker[data-variant="icon"] {
      --picker-border-width: 0px; /* must carry a unit (px) — used in calc() to offset the custom input overlay */
      --picker-border-color: transparent;
      --picker-border-color-hover: var(--picker-border-color);
      --picker-border-color-readonly: var(--picker-border-color);
      --picker-border-color-disabled: var(--picker-border-color);
      --picker-background-color: transparent;
      --picker-background-color-hover: var(--picker-background-color);
      --picker-background-color-readonly: var(--picker-background-color);
      --picker-background-color-disabled: var(--picker-background-color);
      --picker-icon-color: currentColor;
    }
    /* discrete: no box at rest, a background on hover — the same word Button
       uses, and the same drawing. What is read is the value, not the field
       around it; the chevron in the right slot is what still says it opens. */
    .navi_picker[data-variant="discrete"] {
      --picker-border-width: 0px; /* must carry a unit (px) — used in calc() to offset the custom input overlay */
      --picker-border-color: transparent;
      --picker-border-color-hover: var(--picker-border-color);
      --picker-border-color-readonly: var(--picker-border-color);
      --picker-border-color-disabled: var(--picker-border-color);
      --picker-background-color: transparent;
      /* The hover wash is mixed INTO the background instead of replacing it:
         over the transparent default it is exactly the 8% of currentColor it
         has always been, and over a backgroundColor the caller gave it darkens
         that color rather than erasing it. */
      --picker-background-color-hover: color-mix(
        in srgb,
        currentColor 8%,
        var(--picker-background-color)
      );
      --picker-background-color-readonly: var(--picker-background-color);
      --picker-background-color-disabled: var(--picker-background-color);
    }
    /* A picker that picks nothing draws a label where a value would be (see
       picksNothing): drawn discrete, it stands for a discrete Button, and its
       label is padded as that Button's is — its hover wash as wide. Not an
       icon trigger, whose box is its icon's (see [data-icon] below). */
    .navi_picker[data-variant="discrete"][data-picks-nothing]:not([data-icon]) {
      --picker-padding-x-default: var(--navi-button-padding-x-default);
      --picker-padding-y-default: var(--navi-button-padding-y-default);
    }
    .navi_picker[data-variant="headless"] {
      --picker-padding-x-default: 0;
      --picker-padding-y-default: 0;
      --picker-border-width: 0px; /* must carry a unit (px) — used in calc() to offset the custom input overlay */
      --picker-border-color: transparent;
      /* No focus ring either: the input behind is focused for the platform's
         sake (a tap opens iOS's picker by focusing it, see showNativePicker
         in picker_custom.jsx), and being editable it would ring on any focus
         (rule 1 in pseudo_styles.js). What shows the focus of a headless
         picker is whatever stands in front of it. */
      --picker-outline-width: 0px;
      --picker-border-color-hover: var(--picker-border-color);
      --picker-border-color-readonly: var(--picker-border-color);
      --picker-border-color-disabled: var(--picker-border-color);
      --picker-background-color: transparent;
      --picker-background-color-hover: var(--picker-background-color);
      --picker-background-color-readonly: var(--picker-background-color);
      --picker-background-color-disabled: var(--picker-background-color);
      --picker-icon-color: currentColor;
    }
    /* bare: the caller's drawing IS the trigger. No frame, no control line, no
       slot beside it, no clamp on it — the picker takes the size of what the ui
       draws, to the pixel, and does nothing to it but catch the press. What the
       drawing needs in it — the cross of a clearable — the drawing places
       itself (<Picker.Clear />). For a picker that is a whole piece of a layout
       (a column of a card, a tile) rather than a field: the same drawing can
       then sit alone somewhere else and be the same box in both places. */
    .navi_picker[data-variant="bare"] {
      --picker-padding-x-default: 0;
      --picker-padding-y-default: 0;
      /* The box holds the drawing rather than placing it inside itself: a
         height the caller gave the picker belongs to the drawing too. */
      --picker-align-y-default: stretch;
      --picker-border-width: 0px; /* must carry a unit (px) — used in calc() to offset the custom input overlay */
      --picker-border-color: transparent;
      --picker-border-color-hover: var(--picker-border-color);
      --picker-border-color-readonly: var(--picker-border-color);
      --picker-border-color-disabled: var(--picker-border-color);
      --picker-background-color: transparent;
      --picker-background-color-hover: var(--picker-background-color);
      --picker-background-color-readonly: var(--picker-background-color);
      --picker-background-color-disabled: var(--picker-background-color);
      --picker-icon-color: currentColor;

      /* The drawing is the caller's, so it is written on the page's line at
         the page's size — the control font and the control line belong to the
         field-like drawings, which this one is not. Layered with the root's
         font, which it has to beat: a rule of the app's own still wins. */
      font-size: inherit;
      font-family: inherit;
      line-height: inherit;
    }
    /* button: drawn as a Button is, from the same tokens (see button_ui.jsx
       and the --navi-button-* vars) — its surface, its padding, a centered
       label, its washed-out read-only and disabled — for a picker that IS a
       button with a popup behind it (a confirm). The value slot draws the
       label (the ui prop), and no slot follows it: nothing says "this opens",
       what it opens says it. Hover keeps the picker's own formulas, which are
       the button's already. */
    .navi_picker:is(
      [data-variant="button"],
      [data-variant="border"],
      [data-variant="discrete-border"]
    ) {
      --picker-padding-x-default: var(--navi-button-padding-x-default);
      --picker-padding-y-default: var(--navi-button-padding-y-default);
      --picker-font-family: var(
        --navi-button-font-family,
        var(--navi-control-font-family, inherit)
      );
      --picker-align-x-default: center;
      --picker-background-color: var(--navi-button-background-color);
      /* Read-only / disabled: fading toward the surface, not toward
         transparent — the button's own rule. */
      --picker-border-color-readonly: color-mix(
        in srgb,
        var(--picker-border-color) 30%,
        var(--navi-surface-color)
      );
      --picker-background-color-readonly: var(--picker-background-color);
      --picker-color-readonly: color-mix(
        in srgb,
        var(--picker-color) 30%,
        transparent
      );
      --picker-border-color-disabled: var(--picker-border-color-readonly);
      --picker-background-color-disabled: var(
        --picker-background-color-readonly
      );
      --picker-color-disabled: var(--picker-color-readonly);
      /* A label sits in the middle of its button, and it is the text that has
         to move: --picker-align-x-default centers the box, which already fills
         the button. */
      --picker-text-align-default: center;
    }
    /* border, discrete-border, cta: the Button's other looks, its formulas
       copied over (see button_ui.jsx) on top of "button" above, for a picker
       taking the place of a Button that opened a popup. */
    .navi_picker[data-variant="border"] {
      --picker-background-color: transparent;
      --picker-background-color-hover: color-mix(
        in srgb,
        currentColor 8%,
        var(--picker-background-color)
      );
      --picker-background-color-readonly: var(--picker-background-color);
      --picker-background-color-disabled: var(--picker-background-color);
    }
    /* Its border on hover only is drawn outside the layer, below. */
    .navi_picker[data-variant="discrete-border"] {
      --picker-background-color: transparent;
      --picker-background-color-hover: var(--picker-background-color);
      --picker-background-color-readonly: var(--picker-background-color);
      --picker-background-color-disabled: var(--picker-background-color);
    }
    .navi_picker[data-cta] {
      --picker-background-color: var(--picker-cta-background-color);
      --picker-border-color: var(--picker-cta-background-color);
      --picker-color: white;
      --picker-background-color-hover: color-mix(
        in srgb,
        var(--picker-background-color) 85%,
        white
      );
      --picker-border-color-hover: color-mix(
        in srgb,
        var(--picker-border-color) 85%,
        white
      );
      --picker-background-color-readonly: color-mix(
        in srgb,
        var(--picker-background-color) 50%,
        white
      );
      --picker-border-color-readonly: color-mix(
        in srgb,
        var(--picker-border-color) 50%,
        white
      );
      --picker-background-color-disabled: color-mix(
        in srgb,
        var(--picker-background-color) 40%,
        white
      );
      --picker-border-color-disabled: color-mix(
        in srgb,
        var(--picker-border-color) 40%,
        white
      );
      --picker-color-disabled: color-mix(
        in srgb,
        var(--picker-color) 60%,
        transparent
      );
    }
    /* text: a word in a sentence, marked by the dotted line under it — the way
       a term one can ask about is marked. No box, no slot; the font is the
       sentence's own, so the word sits in its line like the ones around it. */
    .navi_picker[data-variant="text"] {
      --picker-padding-x-default: 0;
      --picker-padding-y-default: 0;
      --picker-border-width: 0px; /* must carry a unit (px) — used in calc() to offset the custom input overlay */
      --picker-border-color: transparent;
      --picker-border-color-hover: var(--picker-border-color);
      --picker-border-color-readonly: var(--picker-border-color);
      --picker-border-color-disabled: var(--picker-border-color);
      --picker-background-color: transparent;
      --picker-background-color-hover: var(--picker-background-color);
      --picker-background-color-readonly: var(--picker-background-color);
      --picker-background-color-disabled: var(--picker-background-color);

      /* Layered with the root's font, which it has to beat: a rule of the
         app's own still wins. */
      font-size: inherit;
      font-family: inherit;
    }
    /* The trigger is one icon: its box is that icon's box plus whatever padding
       was asked for, and nothing else — no gutter for a slot it does not have,
       and none of the control line a field is held to. So it measures the same
       as <Button icon> and can stand in a row of icon buttons.
       A shape rather than a surface, like the button's own icon prop: it says
       nothing about the paint, so any variant can be drawn as one and keep its
       own (a discrete icon trigger keeps the discrete hover wash). After the
       variants on purpose — they move the same defaults, and the shape is the
       more precise ask. */
    .navi_picker[data-icon] {
      --picker-padding-x-default: 0;
      --picker-padding-y-default: 0;
      /* A width/height the caller gave it is a target area, not a text column:
         the icon belongs in its middle. A default, so alignX still wins. */
      --picker-align-x-default: center;
    }
  }

  .navi_picker {
    --x-picker-background-color: var(--picker-background-color);
    --x-picker-border-color: var(--picker-border-color);
    --x-picker-padding-top: var(
      --picker-padding-top,
      var(
        --picker-padding-y,
        var(--picker-padding, var(--picker-padding-y-default))
      )
    );
    --x-picker-padding-right: var(
      --picker-padding-right,
      var(
        --picker-padding-x,
        var(--picker-padding, var(--picker-padding-x-default))
      )
    );
    --x-picker-padding-left: var(
      --picker-padding-left,
      var(
        --picker-padding-x,
        var(--picker-padding, var(--picker-padding-x-default))
      )
    );
    --x-picker-padding-bottom: var(
      --picker-padding-bottom,
      var(
        --picker-padding-y,
        var(--picker-padding, var(--picker-padding-y-default))
      )
    );
    /* How far a press reaches past the box. Zero unless a caller asks: the
       press area IS the box — which under variant="bare" is the drawing's box
       to the pixel — and only a drawing that paints outside its own box has
       anything to add here (see pressPadding). No --picker-*-default behind
       these like the padding above: nothing is drawn out there, so no variant
       has a look to state about it. */
    --x-picker-press-padding-top: var(
      --picker-press-padding-top,
      var(--picker-press-padding-y, var(--picker-press-padding, 0px))
    );
    --x-picker-press-padding-right: var(
      --picker-press-padding-right,
      var(--picker-press-padding-x, var(--picker-press-padding, 0px))
    );
    --x-picker-press-padding-bottom: var(
      --picker-press-padding-bottom,
      var(--picker-press-padding-y, var(--picker-press-padding, 0px))
    );
    --x-picker-press-padding-left: var(
      --picker-press-padding-left,
      var(--picker-press-padding-x, var(--picker-press-padding, 0px))
    );
    /* What the picker itself hangs past its box on the right — the chevron of
       a bare picker with chevron="hang-end" — and the press follows out there
       on its own, on top of whatever pressPaddingRight asks for. */
    --x-picker-chevron-reach: 0px;
    --x-picker-color: var(--picker-color);
    --x-picker-icon-color: var(--picker-icon-color);
    --x-picker-align-x: var(--picker-align-x, var(--picker-align-x-default));
    --x-picker-align-y: var(--picker-align-y, var(--picker-align-y-default));

    /* Deliberately NOT positioned: the popup children live in here, and a
       layer="local" Popover/Dialog takes its nearest positioned ancestor as
       containing block — the trigger would cap it at the height of one line and
       clip it. Everything that needs a containing block (the custom-UI input
       overlay, the loading outline) lives in .navi_picker_box below instead.
       This element stays a real box so the sizing props a caller puts on the
       picker (minWidth, expandX…) still apply; the box just fills it. */
    display: inline-flex;
    box-sizing: border-box;
    max-width: 100%;
    /* Inherited properties stay on this root (the font and the line too, in
       the layer above): a caller's own size/color lands on this element, and
       re-declaring them on the box below would override what it would
       otherwise inherit. */
    color: var(--x-picker-color);
    text-align: inherit;
    /* The frame is drawn by the box, but its radius is declared here, on the
       control root, like every other navi control does — so anything styling
       the picker from the outside (a Group squaring the corners it joins) has
       one element to talk to, and the box follows.
       Corner by corner rather than as the shorthand: a picker is not always
       the member a Group joins — it can arrive wrapped (in a Box carrying a
       state, in a link, in a tooltip), and the ask then travels down as
       inherited custom properties instead of landing on this element as a
       radius. Each corner falls back to the picker's own radius when nothing
       asks for anything. */
    border-top-left-radius: var(
      --x-corner-top-left-radius,
      var(--picker-border-radius)
    );
    border-top-right-radius: var(
      --x-corner-top-right-radius,
      var(--picker-border-radius)
    );
    border-bottom-right-radius: var(
      --x-corner-bottom-right-radius,
      var(--picker-border-radius)
    );
    border-bottom-left-radius: var(
      --x-corner-bottom-left-radius,
      var(--picker-border-radius)
    );

    .navi_picker_box {
      /* The ask stops here: this element is the picker's frame, so nothing it
         holds is at the seam — the chevron and the clear cross in the slot, a
         button in a custom UI. */
      --x-corner-top-left-radius: initial;
      --x-corner-top-right-radius: initial;
      --x-corner-bottom-right-radius: initial;
      --x-corner-bottom-left-radius: initial;

      position: relative;
      display: inline-flex;
      box-sizing: border-box;
      min-width: 0;
      max-width: 100%;
      min-height: calc(
        1lh + var(--x-picker-padding-top) + var(--x-picker-padding-bottom)
      );
      padding-top: var(--x-picker-padding-top);
      padding-right: 0;
      padding-bottom: var(--x-picker-padding-bottom);
      padding-left: 0;
      flex: 1 1 auto;
      flex-direction: row;
      align-items: var(--x-picker-align-y);
      justify-content: var(--x-picker-align-x);
      font-weight: var(--picker-font-weight, inherit);
      background-color: var(--x-picker-background-color);
      border-width: var(--picker-border-width);
      border-style: solid;
      border-color: var(--x-picker-border-color);
      border-radius: inherit;
      outline-width: var(--picker-outline-width);
      outline-style: none;
      outline-color: var(--picker-outline-color);
      outline-offset: var(--picker-outline-offset);
      cursor: var(--x-picker-cursor, pointer);
      pointer-events: auto;
      /* user-select: none; */
    }

    .navi_picker_value {
      display: inline-block;
      min-width: 0;
      max-width: 100%;
      margin-top: calc(-1 * var(--x-picker-padding-top));
      margin-bottom: calc(-1 * var(--x-picker-padding-bottom));
      padding-top: var(--x-picker-padding-top);
      padding-right: var(--x-picker-padding-right);
      padding-bottom: var(--x-picker-padding-bottom);
      padding-left: var(--x-picker-padding-left);
      flex-grow: 1;
      justify-content: inherit;
      /* alignX places the value box inside the picker (justify-content on the
         box above); this is what places the TEXT inside that box, which is the
         same intention for a picker whose value is a word — the box fills the
         picker, so moving it alone moves nothing anyone can see.
         Two variables, not --x-picker-align-x: unset, the declaration is
         dropped and the text keeps the alignment of the column the picker sits
         in, which is what a field wants. A variant asking for its own says so
         with --picker-text-align-default. */
      text-align: var(--picker-align-x, var(--picker-text-align-default));
      pointer-events: none;
      user-select: none;

      /* The value the picker draws itself is the control's own text, at the
         control's font size: it keeps the control line, snapped to the pixel
         like the field around it. A caller's "ui" is the caller's own drawing
         of the control, and it is written on the page's line, as the number,
         so each text it holds keeps a line relative to its own size. The
         control line is a length (--navi-control-line-height), and inherited
         it would arrive as the control's pixels: a 14px label under an 18px
         picker's 23px line carries ~5px of leading above and below that no
         glyph occupies and nothing on screen explains. Same reason a popup
         takes the number — see .navi_popup in popup.jsx. A "ui" given as a
         string is no drawing: it is a label, written on the control line as a
         Button writes its own — and so is whatever a picker standing for a
         button draws in place of a value, an icon beside a word (see
         drawsLabel in PickerButton). */
      &[data-picker-facade="drawing"] {
        line-height: var(--navi-line-height);
      }

      &[navi-placeholder] {
        color: var(--picker-placeholder-color);
        font-style: var(--picker-placeholder-font-style);
        font-weight: var(--picker-placeholder-font-weight, inherit);
        font-size: var(--picker-placeholder-font-size);
      }

      /* A <BadgeList> caps its own rows: it renders the badges that fit and a
         "+N" badge for the rest, reading the number from MaxLinesContext right
         below. The picker must then not clamp on top of it — line-clamp turns
         the value into a -webkit-box and single-line truncation into a
         nowrap block, either of which takes the badge list out of the
         inline-flex layout it needs. maxLines writes those as inline styles on
         the element, hence !important. */
      &:has(.navi_badge_list) {
        display: inline-flex !important;
        -webkit-line-clamp: none !important;
        overflow: visible !important;
        -webkit-box-orient: horizontal !important;
        text-overflow: clip !important;
        white-space: normal !important;
      }

      /* The façade is transparent to the pointer — a press on what it draws
         means "open the picker". An element claiming the press is the exception,
         the same way the clear cross is one in the slot below: it says the press
         is aimed at IT, so it has to be reachable at all.
         Positioned as well as pointable: the input covering the box
         (see [navi-ui-custom] below) is absolute, so it paints over every
         static element of the façade whatever their pointer-events say — and
         the press then reaches the input, which is the picker. No offset, so
         nothing moves; this only puts that element in the same paint layer
         as the things it has to be reachable through. */
      [data-self-interactions~="click"],
      [data-self-interactions~="*"] {
        position: relative;
        pointer-events: auto;
      }
    }
    .navi_picker_right_slot {
      /* The field's own metrics, captured here, on the element that belongs to
         it: what sits in the slot can be a picker of its own (the confirm
         cross), and that one re-declares every --x-picker-* for itself — its
         hit area would then be measured against its own zero padding instead
         of the field's. Read by the ::before below. */
      --x-picker-slot-hit-y-top: var(--x-picker-padding-top);
      --x-picker-slot-hit-y-bottom: var(--x-picker-padding-bottom);
      --x-picker-slot-hit-x: var(
        --picker-slot-spacing,
        calc(var(--x-picker-padding-right) * 0.5)
      );

      display: inline-flex;
      height: 1em;
      height: 1lh;
      /* Half the horizontal padding by default, so what sits in the slot lines
         up with the gutter the value already has; slotSpacing overrides it */
      margin-right: var(
        --picker-slot-spacing,
        calc(var(--x-picker-padding-right) * 0.5)
      );
      flex-shrink: 0;
      align-items: center;
      /* On the value's first line, unless alignY says where: the slot is one
         line tall, and a value of several lines leaves it a place to choose. */
      align-self: var(--picker-align-y, flex-start);
      justify-content: center;
      color: var(--x-picker-icon-color);
      /* Transparent to the pointer: the chevron is decoration, and a click on
         it means "open the picker", which is what the input underneath does. */
      pointer-events: none;

      /* :not(...) — the slot is one line tall, and an icon fills it rather than
         stretching it. An icon that opted out of that cap (Icon's lineOverflow,
         which the slot's own icons use) is asking to be bigger than the line,
         so this must not put the cap back. */
      .navi_icon:not([data-line-overflow="allow"]) {
        max-height: 100%;
      }
      /* The clear cross is the exception — it is a real target with its own
         intention (clear, the opposite of open), so it takes its clicks back.
         A button, or a picker when the cross asks first (see clearConfirm). */
      .navi_button,
      .navi_picker {
        pointer-events: auto;
      }
      /* Drawn small but not small to hit: the spacing around the cross — the
         slot margins on the sides, the picker padding above and below —
         belongs to its clickable zone, the same zone the clear cross of an
         input claims. The visual stays untouched; only the hit area grows.
         On the box for a picker: the picker root is not positioned. */
      .navi_button,
      .navi_picker .navi_picker_box {
        &::before {
          position: absolute;
          top: calc(-1 * var(--x-picker-slot-hit-y-top));
          right: calc(-1 * var(--x-picker-slot-hit-x));
          bottom: calc(-1 * var(--x-picker-slot-hit-y-bottom));
          left: calc(-1 * var(--x-picker-slot-hit-x));
          content: "";
        }
      }
    }
    /* Every rule below that reads a state or a variant of this root reaches
       its own box only (direct children): the popup content is a descendant
       of the root, and a picker in there draws its own state, not this one's. */
    &[navi-single-line] {
      > .navi_picker_box > .navi_picker_right_slot {
        align-self: var(--x-picker-align-y);
      }
    }
    .navi_picker_input {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      background: none;
      border: none;
      border-radius: inherit;
      outline: none;
      cursor: inherit;
      pointer-events: auto;

      &::-webkit-calendar-picker-indicator {
        cursor: inherit;
      }
    }

    /* The hand is the press's promise: a click here opens this. A picker
       opening on something else — a hold, a right click, nothing at all — has
       no such promise to make, and cursor is inherited: under variant="bare"
       the hand would reach every pixel of a drawing the caller made, where a
       click answers only where they put a link or a button. data-open-on is
       written only when the press does not open the picker; a single_click
       still is a click, so it keeps the hand. */
    &[data-open-on]:not([data-open-on~="single_click"]) {
      --x-picker-cursor: auto;
    }

    /* A hold is the whole gesture: nothing under the finger is there to be
       selected, and the system's callout would answer the very press being
       waited on. Written here, before the finger lands, which is the only
       time it can be (see press_held.js in @jsenv/dom). */
    &[data-open-on~="longpress"] {
      -webkit-touch-callout: none;
      user-select: none;
    }
    /* A picker that does not open on the press has no reason to take the
       press: the invisible input steps aside and the drawing gets its pointer
       back — a link in it navigates, a button in it presses, with nothing to
       declare. The hold is read on the root, which the press still reaches
       by bubbling. */
    &[data-open-on] {
      /* Direct children only: a picker sitting in this drawing keeps its own
         input pressable, whatever this one opens on. */
      > .navi_picker_box > .navi_picker_input {
        pointer-events: none;
      }
      > .navi_picker_box > .navi_picker_value {
        pointer-events: auto;
      }
    }

    &[navi-ui-custom] {
      > .navi_picker_box > .navi_picker_input {
        position: absolute;
        /* This input IS the press area: what the picker draws is transparent to
           the pointer, and a press anywhere over this box is what opens the
           popup. So it covers the box — and whatever pressPadding* asks for
           around it, for a drawing that paints outside the box it measures. */
        top: calc(
          -1 * (var(--picker-border-width) + var(--x-picker-press-padding-top))
        );
        right: calc(
          -1 *
            (
              var(--picker-border-width) + var(--x-picker-press-padding-right) +
                var(--x-picker-chevron-reach)
            )
        );
        bottom: calc(
          -1 *
            (var(--picker-border-width) + var(--x-picker-press-padding-bottom))
        );
        left: calc(
          -1 * (var(--picker-border-width) + var(--x-picker-press-padding-left))
        );
        /* Reset width/height for input color */
        width: auto;
        height: auto;

        /* Nothing of this input is ever seen (opacity below) and its size is
           the four insets above — so its font is only ever read as the unit
           the lengths in them are written in. It has to be the picker's own,
           or an em of press padding means the UA's 13.33px Arial instead of
           the text the caller drew it against. */
        font: inherit;
        opacity: 0;
        appearance: none;
      }
    }

    /* What the props say about THIS picker's box stops at its box. Written as
       custom properties on the root, they would inherit into everything the
       popup holds, and a picker in there — one with no padding of its own to
       say — would read the outer picker's as its own. The attribute rather
       than the class: a callout-mode picker's content (see PickerCalloutPopup)
       sits under the same root and carries the attribute alone. Only the
       variables nothing redeclares on a picker root are listed: the ones
       every root declares (--picker-border-radius and the like) are already
       answered by the inner picker's own declaration. */
    [data-picker-content] {
      --picker-padding: initial;
      --picker-padding-x: initial;
      --picker-padding-y: initial;
      --picker-padding-top: initial;
      --picker-padding-right: initial;
      --picker-padding-bottom: initial;
      --picker-padding-left: initial;
      --picker-press-padding: initial;
      --picker-press-padding-x: initial;
      --picker-press-padding-y: initial;
      --picker-press-padding-top: initial;
      --picker-press-padding-right: initial;
      --picker-press-padding-bottom: initial;
      --picker-press-padding-left: initial;
      --picker-slot-spacing: initial;
      --picker-align-x: initial;
      --picker-align-y: initial;
    }

    .navi_picker_content {
      /* The other side of the frame: what a picker holds here is what its
         popup shows, and a popup is never at a seam. Popover and Dialog stop
         the ask at their own root too — this covers content that reaches the
         popup through neither. */
      --x-corner-top-left-radius: initial;
      --x-corner-top-right-radius: initial;
      --x-corner-bottom-right-radius: initial;
      --x-corner-bottom-left-radius: initial;

      display: contents;
      /* What opens from a control is a page of its own, not part of that
         control's type scale: it is written at the size and weight of what is
         around the picker, as a Dialog rendered there is, rather than
         inheriting the ones the picker itself is drawn at. A caller who sizes
         or bolds a picker for the façade it holds (so the padding, the corners
         and the chevron the picker draws in em land on the text the caller
         actually wrote) would otherwise take the popup with it: its title, and
         everything in it that does not state a size of its own. The controls
         in there state the control size themselves. The weight needs nothing
         here, the trigger's being written on its frame; the size stays on the
         picker's root, where the trigger's em need it, so the container's is
         read past it. Same reason the popup is written on the page's line
         rather than the control's — see .navi_popup in popup.jsx. */
      font-size: var(--navi-picker-container-font-size);
      text-align: initial; /* Don't inherit picker text align */
    }

    /* Hover */
    &[data-hover] {
      --x-picker-background-color: var(--picker-background-color-hover);
      --x-picker-border-color: var(--picker-border-color-hover);
      --x-picker-icon-color: var(--picker-icon-color-hover);
    }
    /* Readonly */
    &[data-readonly] {
      --x-picker-border-color: var(--picker-border-color-readonly);
      --x-picker-background-color: var(--picker-background-color-readonly);
      --x-picker-color: var(--picker-color-readonly);
      --x-picker-icon-color: var(--picker-icon-color-readonly);
      --x-picker-cursor: default;
    }
    /* Read-only and still opening, so it still says so under the pointer —
       as long as the pointer is what opens it (see the data-open-on rule
       above). Before the disabled block below on purpose: a disabled picker
       opens nothing, read-only or not. */
    &[data-readonly-opens]:not([data-open-on]) {
      --x-picker-cursor: pointer;
    }
    /* Held by the network policy, a caller's drawing keeps its ink: what it
       holds is not held with the picker (see faceReadOnly in PickerButton).
       Said on this root, which hands the ink down: --picker-color is
       currentColor, and only here is currentColor still the ink around the
       picker — on the drawing it would be the faded one this root wears. */
    &[data-readonly]:not([data-disabled]):has(
        > .navi_picker_box
          > .navi_picker_input[data-readonly-reason="network-policy"]
      ):has(
        > .navi_picker_box > .navi_picker_value[data-picker-facade="drawing"]
      ) {
      --x-picker-color: var(--picker-color);
    }
    /* Focus. The second selector is the state held by hand (pseudoState on
       the picker lands on this root, which is never focused for real): a demo
       showing the ring without a Tab press. */
    &[data-focus-within]:has(
        > .navi_picker_box > .navi_picker_input[data-focus-visible]
      ),
    &[data-focus-visible] {
      --x-picker-border-color: transparent;

      > .navi_picker_box {
        outline-style: solid;
      }
    }
    /* Disabled */
    &[data-disabled] {
      --x-picker-border-color: var(--picker-border-color-disabled);
      --x-picker-background-color: var(--picker-background-color-disabled);
      --x-picker-color: var(--picker-color-disabled);
      --x-picker-icon-color: var(--picker-icon-color-disabled);
      --x-picker-cursor: default;
    }
    /* discrete-border: the border is the whole point, absent at rest and
       drawn on hover — a resolved value, as on a Button (see button_ui.jsx),
       to beat the state rules above. Before the callout's, which still
       draws its line. */
    &[data-variant="discrete-border"] {
      --x-picker-border-color: transparent;

      &[data-hover] {
        --x-picker-border-color: var(--picker-border-color-hover);
      }
      &[data-readonly],
      &[data-disabled] {
        --x-picker-border-color: transparent;
      }
    }
    /* Callout (info, warning, error) */
    &[data-callout] {
      --x-picker-border-color: var(--callout-color);
    }

    /* Variants: their defaults are in the layer above. */
    &[data-variant="headless"] {
      > .navi_picker_box {
        position: absolute;
        inset: 0;
        z-index: -1;
      }
    }
    &[data-variant="bare"] {
      > .navi_picker_box {
        /* A field is at least one line tall whatever it holds; this is not a
           field, so its height is the drawing's and nothing else. */
        min-height: 0;
      }
      /* The drawing is held as a box, not written on a line. On a line it is
         given the LINE's height — the page's leading, not the drawing's — its
         own vertical padding is painted outside that line and adds nothing to
         it, and it is sat on a baseline instead of filling what the picker
         measured. An inline drawing (a <Badge>) is all three at once, and the
         box the picker reports is then not the one on screen. Same correction
         as the icon variant below, for the same reason. */
      > .navi_picker_box > .navi_picker_value[data-picker-facade] {
        display: flex;
        /* The drawing is aligned the way the picker itself is — stretch by
           default here, so a height given to the picker reaches the drawing. */
        align-items: var(--x-picker-align-y);
      }
      /* The slot a bare picker gets back with the chevron prop. It sits against the
         DRAWING, not against a frame: there is no padding for its gap to be
         half of, so the gap is slotSpacing outright, xxs by default, and it is
         on the drawing's side. Centered on the drawing rather than set on its
         first line: the drawing can be two lines tall, and the chevron says
         "this opens" about all of it. */
      > .navi_picker_box > .navi_picker_right_slot {
        margin-right: 0;
        margin-left: var(--picker-slot-spacing, var(--navi-xxs));
        align-self: center;
      }
      &[data-chevron="start"] > .navi_picker_box > .navi_picker_right_slot {
        margin-right: var(--picker-slot-spacing, var(--navi-xxs));
        margin-left: 0;
        order: -1;
      }
      /* In the margin beside the box: the box stays the drawing's, and what
         the drawing measures is what it measures when nothing opens. The slot
         stays in the flow after the drawing and a negative margin as wide as
         the chevron and its gap takes it back out of the box's size, so it
         follows the box's edge outward and never covers what the drawing wrote
         there. The press reaches it through --x-picker-chevron-reach (see the
         root) — the size is written on the box by the picker, from
         rightSlotIconSize. Both are multiplied by --picker-chevron-hang (1,
         unset), which an app sets to 0 — on the picker or around it, from a
         container query — to bring the chevron back into the line when the
         margin it hangs in is gone: one number, so no style query is needed
         to undo the two together. */
      &[data-chevron="hang-end"] > .navi_picker_box {
        --x-picker-chevron-reach: calc(
          (
              var(--x-picker-chevron-size) +
                var(--picker-slot-spacing, var(--navi-xxs))
            ) *
            var(--picker-chevron-hang, 1)
        );

        > .navi_picker_right_slot {
          /* Taken out of the box's height the same way: centered on the
             drawing, it adds no line to a drawing shorter than one. */
          margin-top: calc(-0.5lh * var(--picker-chevron-hang, 1));
          margin-right: calc(-1 * var(--x-picker-chevron-reach));
          margin-bottom: calc(-0.5lh * var(--picker-chevron-hang, 1));
        }
      }
    }
    &[data-variant="text"] {
      text-decoration: underline dotted;
      text-underline-offset: 0.2em;

      &[data-hover] {
        text-decoration-style: solid;
      }
    }
    /* The icon trigger (defaults in the layer above). */
    &[data-icon] {
      > .navi_picker_box {
        /* A field is at least one line tall whatever it holds; an icon is as
           tall as it is drawn. */
        min-height: 0;
      }
      /* The value holds nothing but the icon, so it takes the icon's width
         rather than the box's: the box's justify-content is then what places
         it, and alignX means something.
         And it holds it as a box rather than on a line. An icon dropped in an
         inline formatting context is given the LINE's height, not its own — the
         zero-width anchor <Text> measures against sits in that flow and makes
         the value one full line tall — so the trigger ends up taller than the
         icon by whatever leading the line carries, and the icon is then nudged
         onto a baseline no text is written on. A flex parent is also how
         TextAnchor is told there is no surrounding text to align to, so it
         stops correcting for one. This is what makes an icon trigger measure
         its drawing, the way .navi_button_content does under [data-icon]. */
      > .navi_picker_box > .navi_picker_value {
        display: inline-flex;
        flex-grow: 0;
        align-items: center;
      }
    }
  }
`;

const PickerButton = (props) => {
  import.meta.css = css;
  warnOnUnknownPickerType(props);
  warnOnUIDrawnByNobody(props);
  warnOnMaxLinesNotClamped(props);
  if (typeof props.maxLines === "string") {
    props.maxLines = parseInt(props.maxLines);
  }
  const {
    ref,
    variant,
    // The trigger is one icon — its box is that icon's, the way <Button icon>
    // means it. A shape, so it composes with the variant painting around it.
    icon,
    // A call to action, filled with the accent: what `cta` is on a Button.
    cta,
    rightSlotIcon,
    rightSlotIconSize = "inherit",
    // What goes in the right slot as-is — no <Icon> around it, so a caller can
    // put something interactive there. `rightSlotIcon` cannot: it is wrapped in
    // an <Icon>, which is aria-hidden, and a focusable node under aria-hidden is
    // invisible to assistive tech while still being reachable by tab.
    rightSlot,
    // A bare picker's chevron, and where it goes so the drawing keeps its box
    // (see the `chevron` doc). Left out, a bare picker draws no slot at all.
    chevron,
    placeholder,
    ui,
    maxLines: maxLinesProp = 1,
    // Adds a clear button to the right slot, the same one type="search" puts at
    // the end of an input: a picker holds a value the user chose, and unsetting
    // it should not require reopening the popup to hunt for a "none" entry.
    // Where navi puts it, which needs a slot to put it in: a variant without
    // one (bare above all) holds a <Picker.Clear /> in its own drawing instead
    // — the same cross, placed by whoever draws around it.
    clearable,
    // "Are you sure?" before the cross clears anything. A cross of three
    // millimetres at the edge of a touch screen, right where the chevron is
    // aimed at, is the button pressed by accident — and what it removes does
    // not come back. The cross is then a confirm picker (see
    // picker_confirm.jsx), and the clear only goes out on yes.
    clearConfirm,
    // Nothing is picked here: the popup asks a question rather than holding an
    // answer, so the trigger draws a label and never a value. Set by the
    // confirm resolver (see picker_confirm.jsx), which is the picker that is
    // one — a caller whose popup is a menu of actions says it for themselves.
    picksNothing,
    readOnly,
    error,
    // Who draws the loading outline. Left unsaid, the picker does, around its
    // own box; "custom" says someone else does — a bigger surface this box is
    // a piece of, waiting as a whole (see the `loadingOutline` doc).
    loadingOutline,
    // Where the outline runs, in px from the picker's box: negative is outside.
    loadingOutlineInset = -2,
    // Builds the popup this picker's value is read from, for a drawing that
    // reads it (see usePickerContext). Set by PickerCustom, only while that
    // value lives in the popup.
    requestValue,
    // `children` is the bare element the popup stands in as (see
    // renderPickerContentInsidePopup): nothing to wrap it in.
    popupStandsIn,
  } = props;
  // A word in a sentence is never truncated — and the clamp's overflow: hidden
  // would cut its dotted underline, which sits on the edge of the line box
  // (WebKit drops it or not depending on the subpixel position of the line).
  // A bare picker is not truncated either: the drawing it shows is the
  // caller's own, and clamping it would be the picker deciding the shape of
  // something it does not draw.
  const maxLines =
    variant === "text" || variant === "bare" || maxLinesProp === false
      ? undefined
      : maxLinesProp;
  const isSingleLine = maxLines === 1;
  // Same rule as the root: phrasing content inside a sentence.
  const ContentTag = variant === "text" ? "span" : "div";
  // One icon and nothing else: the trigger IS the drawing, so it has no slot
  // beside it and no line of text to be as tall as. `variant="icon"` says that
  // shape and "no surface either" in one word.
  const isIcon = Boolean(icon) || variant === "icon";
  // Who gets the right slot — the chevron saying "this opens", and the cross
  // replacing it once there is something to clear. Both are about a value, so
  // the slot follows the value and not the drawing: `picksNothing` has none to
  // announce and none to take back, whatever variant it is drawn in.
  // `rightSlot={null}` is the caller asking for no slot at all: the slot is a
  // box with a gutter of its own, so an empty one is a few pixels of nothing at
  // the end of the trigger, and the trigger's center is no longer its drawing's.
  // Then the drawings that hold no value beside them: an icon trigger IS its
  // icon, a headless one draws nothing, a button says what it opens with its
  // label, a word in a sentence has no room for furniture. Nor a picker
  // rendering the browser's own control ("default").
  // Nor a bare one, unless `chevron` says where: the picker is that drawing's
  // box to the pixel, so anything navi adds beside it either grows the box or
  // covers what the caller drew. The pieces are the caller's to place there
  // instead — a <Picker.Clear /> in their own layout (see
  // warnOnClearableWithoutSlot) — or the slot goes where the drawing is not:
  // after it, before it, or out of the flow altogether.
  const isBare = variant === "bare";
  const bareChevron = isBare && chevron !== undefined ? chevron : undefined;
  warnOnChevronOffBare(props, isBare);
  // The Button's own looks: a label, no slot after it.
  const drawnAsButton =
    variant === "button" ||
    variant === "border" ||
    variant === "discrete-border";
  // What a picker standing for a button draws in place of a value is its
  // label, whatever it is made of — an icon beside a word — and is written on
  // the control line, as a Button writes its own content. Not a bare drawing,
  // which is the page's, nor a word in a sentence, nor an icon trigger.
  const drawsLabel =
    (picksNothing || drawnAsButton) && !isBare && !isIcon && variant !== "text";
  const hasRightSlot =
    !picksNothing &&
    rightSlot !== null &&
    !isIcon &&
    variant !== "headless" &&
    !drawnAsButton &&
    variant !== "text" &&
    (!isBare || bareChevron !== undefined) &&
    ui !== "default";
  warnOnClearableWithoutSlot(props, hasRightSlot);
  // How far the press must follow a hanging chevron: its size, as a length the
  // input's inset can add up. "inherit" is 1em of the picker's own font, which
  // the input shares (font: inherit), so the em the icon is drawn in and the
  // em the reach is measured in are the same.
  const hangingChevronSize =
    bareChevron === "hang-end" && hasRightSlot
      ? rightSlotIconSize === "inherit"
        ? "1em"
        : stringifyStyleValue(rightSlotIconSize, "fontSize")
      : undefined;
  const inputRef = useRef(null);
  const [pickerRemainingProps, inputProps, facadeChildrenProps] =
    useControlFacadeProps(
      {
        ...props,
        ref: inputRef,
      },
      {
        controlType: "picker",
        // The root holds what the picker opens as well as its trigger: a
        // listener on the picker hears what bubbles out of the popup (the focus
        // leaving it, see picker_custom.jsx).
        listenersOn: "root",
      },
    );
  const uiStateController = getUIStateControllerById(inputProps.id);
  const value = uiStateController.uiState;
  const { basePseudoState, children } = inputProps;
  const loading = basePseudoState[":-navi-loading"];
  // The same chain useControlProps resolves (own prop first, then what the
  // group above says), for the two things it does not carry: the popup content,
  // which is read-only along with the picker, and the cursor, which stays a
  // pointer on a picker that still opens. A hold of the network policy goes
  // with it: what the popup changes is what the picker would send.
  const readOnlyFromAbove = useContext(ReadOnlyContext);
  const [readOnlyResolved, readOnlyMessageResolved] = readOnlyHandedDown(
    uiStateController,
    readOnly || readOnlyFromAbove,
  );
  // What a caller draws on the face (its `ui`, its right slot) is read-only
  // with the picker, and not held with it: the network policy holds what the
  // picker would send, which its popup changes. A card used as the trigger
  // keeps its links and buttons, each held for what it sends itself.
  const faceReadOnly = readOnly || readOnlyFromAbove;
  const faceReadOnlyMessage = faceReadOnly
    ? (props.readOnlyMessage ?? uiStateController.readOnlyMessageFromAbove)
    : undefined;
  // Read off the controller rather than worked out again: what makes a
  // read-only picker open is settled once, where the gate reads it (see
  // createControlInfo's readOnlyOpens). Needed here for the cursor.
  const readOnlyOpens =
    Boolean(readOnlyResolved) && uiStateController.readOnlyOpens;
  // Whether anything can still be changed — read by the clear cross below,
  // clearing being a modification like any other.
  const interactive =
    !basePseudoState[":disabled"] && !basePseudoState[":read-only"] && !loading;
  usePickerErrorCallout(uiStateController, error);
  const hostRole = getPickerHostRole(props);
  const hostLabelId = getPickerHostLabelId(inputProps.id, props);
  // What the picker knows about itself, for the pieces it does not place: the
  // drawings of its value (Picker.UI.*), and the affordances a caller may put
  // in their own `ui` (Picker.Clear) as much as the ones it puts in its slot.
  // `ui={MyCard}`: a component the picker renders itself, told what it holds.
  const UIComponent = typeof ui === "function" ? ui : null;
  const pickerContext = {
    value,
    placeholder,
    maxLines,
    id: inputProps.id,
    interactive,
    // Read-only, or held by the network policy — never busy: an action in
    // flight is not a value nobody may change (see the ReadOnlyProvider below).
    readOnly: Boolean(readOnlyResolved),
    loading,
    clearConfirm,
    requestValue,
  };
  // `--navi-select`/`--navi-unselect` about one entry of the list the picker
  // holds — a chip on the façade, a suggestion beside the field. Answered here
  // rather than by the control drawing that list in the popup, even though rows
  // are what such a control owns: a picker given its own value builds its popup
  // only on first open (see popup_content_mount.js), so before that there is no
  // such control at all — and building the whole popup to have someone to talk
  // to, for a cross, is the wrong price. The picker holds the value in the first
  // place and hands it down whenever the popup is built.
  //
  // Heard on both elements, like every request a control answers: a chip inside
  // the picker aims at its root (the parent control), one standing elsewhere
  // names it with `commandFor`, and the picker's id is on its input.
  const onRequestSelect = (e) => {
    requestPickerListEntry(ref.current, inputRef.current, e, "select");
  };
  const onRequestUnselect = (e) => {
    requestPickerListEntry(ref.current, inputRef.current, e, "unselect");
  };

  return (
    <Box
      // A word in a sentence (variant="text") sits in a <p>, where a <div> is
      // not allowed: phrasing content there, block content elsewhere.
      as={variant === "text" ? "span" : "div"}
      ref={ref}
      // The flow this element really has (.navi_picker is display:inline-flex).
      // Left unsaid, Box reads a <div> as block and resolves alignX into a
      // text-align — which is a different intention entirely (that one is the
      // textAlign prop, placing the text INSIDE the value slot).
      inline
      flex="x"
      baseClassName="navi_picker"
      pseudoClasses={PICKER_BUTTON_PSEUDO_CLASSES}
      data-variant={variant}
      data-picks-nothing={picksNothing ? "" : undefined}
      data-cta={cta ? "" : undefined}
      data-icon={isIcon ? "" : undefined}
      data-chevron={hasRightSlot ? bareChevron : undefined}
      navi-picker=""
      navi-single-line={isSingleLine ? "" : undefined}
      navi-ui-custom={ui === "default" ? undefined : ""}
      data-readonly-opens={readOnlyOpens ? "" : undefined}
      {...pickerRemainingProps}
      basePseudoState={basePseudoState}
      styleCSSVars={PickerStyleCSSVars}
      variant={undefined}
      cta={undefined}
      icon={undefined}
      // The caller's own role goes onto the host, beside the name (see
      // control_context.js): a role and a name on two different elements
      // name nothing at all. What the trigger opens is said there too, and
      // aria-haspopup with it. aria-expanded stays here as well: commands.js
      // and the CSS read the open state off the root (see
      // expandableRepeatedBy in commands.js).
      role={undefined}
      aria-haspopup={undefined}
      rightSlotIcon={undefined}
      rightSlotIconSize={undefined}
      rightSlot={undefined}
      chevron={undefined}
      clearConfirm={undefined}
      picksNothing={undefined}
      openWhileReadOnly={undefined}
      ui={undefined}
      maxLines={undefined}
      error={undefined}
      dayLabel={undefined}
      loadingOutline={undefined}
      loadingOutlineInset={undefined}
      requestValue={undefined}
      popupStandsIn={undefined}
      // This wrapper will receive keyboard event bubbling from the picker popup content
      // we re-dispatch on the input (to get escape to close for instance)
      onKeyDown={inputProps.onKeyDown}
      // in case request open/close (or the press announcing an open) are
      // dispatched on the control root -> redispatch them to the host
      onnavi_request_open={inputProps.onnavi_request_open}
      onnavi_request_close={inputProps.onnavi_request_close}
      onnavi_open_press={inputProps.onnavi_open_press}
      onnavi_request_select={onRequestSelect}
      onnavi_request_unselect={onRequestUnselect}
    >
      <span
        className="navi_picker_box"
        style={
          hangingChevronSize === undefined
            ? undefined
            : { "--x-picker-chevron-size": hangingChevronSize }
        }
      >
        <PickerContext.Provider value={pickerContext}>
          {variant === "headless" ? null : (
            <LoadingOutline
              loading={loadingOutline === "custom" ? false : loading}
              color="var(--picker-loader-color)"
              inset={loadingOutlineInset}
            />
          )}
          <PickerInput
            role={hostRole}
            aria-haspopup={props["aria-haspopup"]}
            aria-expanded={props["aria-expanded"]}
            aria-labelledby={hostLabelId}
            tabIndex={variant === "headless" ? -1 : undefined}
            aria-hidden={variant === "headless" ? "true" : undefined}
            {...inputProps}
            // eslint-disable-next-line react/no-children-prop
            children={undefined} // we will render children into the div
            ui={ui}
            onnavi_request_select={onRequestSelect}
            onnavi_request_unselect={onRequestUnselect}
            onCopy={(e) => {
              const pickerEl = ref.current;
              if (isWithinPickerContent(e.target, pickerEl)) {
                return;
              }
              const uiState = uiStateController.uiState;
              if (uiState === undefined) {
                return;
              }
              e.preventDefault();
              writePickerValueToClipboard(e.clipboardData, pickerEl, uiState);
            }}
            onCut={(e) => {
              const pickerEl = ref.current;
              if (isWithinPickerContent(e.target, pickerEl)) {
                return;
              }
              const uiState = uiStateController.uiState;
              if (uiState === undefined) {
                return;
              }
              // the copy part don't need control to be interactable
              writePickerValueToClipboard(e.clipboardData, pickerEl, uiState);
              e.preventDefault();
              // A picker that asks before its cross clears anything is not
              // emptied by a keystroke without the question: the cut copies,
              // and the value stays.
              if (clearConfirm !== undefined) {
                return;
              }
              // the clear ui state part need control to be interactable
              dispatchRequestInteraction(pickerEl, {
                event: e,
                name: "cut",
                allowed: () => {
                  sendClosedPickerChange(inputRef.current, {
                    event: e,
                    name: "cut",
                    change: () => {
                      dispatchRequestClearUIState(inputRef.current, e);
                    },
                  });
                },
              });
            }}
            onPaste={(e) => {
              const pickerEl = ref.current;
              if (isWithinPickerContent(e.target, pickerEl)) {
                // Don't intercept inside the picker popup content.
                return;
              }
              const naviData = e.clipboardData.getData("application/x-navi");
              let pasteValue;
              if (naviData) {
                try {
                  pasteValue = JSON.parse(naviData);
                } catch {
                  pasteValue = naviData;
                }
              } else {
                pasteValue = e.clipboardData.getData("text/plain");
              }
              dispatchRequestInteraction(pickerEl, {
                event: e,
                name: "paste",
                allowed: () => {
                  sendClosedPickerChange(inputRef.current, {
                    event: e,
                    name: "paste",
                    change: () => {
                      dispatchRequestSetUIState(inputRef.current, pasteValue, {
                        event: e,
                      });
                    },
                  });
                },
              });
              e.preventDefault();
            }}
          />
          {variant === "headless" || ui === "default" ? null : (
            <Text
              className="navi_picker_value"
              // Only when it names the trigger (see hostLabelId above).
              id={hostLabelId}
              // Tells the caller's own drawing of the control from the value
              // the picker draws itself, so each is written on its own line
              // (see .navi_picker_value in the CSS above).
              data-picker-facade={
                ui === undefined
                  ? undefined
                  : typeof ui === "string" ||
                      typeof ui === "number" ||
                      drawsLabel
                    ? "label"
                    : "drawing"
              }
              // A placeholder is the picker saying "nothing here yet" about
              // the value navi draws — the default rendering, or the one a
              // typed picker installs for itself. A button's label is not
              // that, however empty the picker behind it is, and neither is a
              // caller's own "ui": an empty value may be exactly what the
              // caller is drawing there ("no filter", "anywhere"), so how it
              // looks empty stays theirs (documented on the ui prop below).
              navi-placeholder={
                (ui === undefined || pickerUIIsNaviOwn(ui)) &&
                !drawnAsButton &&
                variant !== "text" &&
                uiStateHoldsNothing(value)
                  ? ""
                  : undefined
              }
              maxLines={maxLines}
            >
              <PickerOwnContent
                readOnly={faceReadOnly}
                readOnlyMessage={faceReadOnlyMessage}
              >
                {/* For what the picker cannot clamp itself: a <BadgeList>
                    wraps flex rows, which line-clamp never sees. */}
                <MaxLinesContext.Provider value={maxLines}>
                  {ui === undefined ? (
                    isIcon ? (
                      // An icon picker draws no value, so there is no slot
                      // beside it either — the icon that would have sat in
                      // that slot IS the trigger, and a caller's own `ui`
                      // replaces it like any other.
                      <Icon size={rightSlotIconSize} lineOverflow="allow">
                        {rightSlotIcon === undefined ? (
                          <ChevronDownSvg />
                        ) : (
                          rightSlotIcon
                        )}
                      </Icon>
                    ) : (
                      <PickerDefaultUI />
                    )
                  ) : UIComponent ? (
                    // Told what the picker HOLDS — the value it just closed
                    // on, before the server has said anything — so a façade
                    // shows the answer at once, and the wait with it. The
                    // same state usePickerState() hands an element (see the
                    // `ui` doc).
                    <UIComponent
                      value={value}
                      loading={loading}
                      interactive={interactive}
                    />
                  ) : (
                    ui
                  )}
                </MaxLinesContext.Provider>
              </PickerOwnContent>
            </Text>
          )}
          {hasRightSlot ? (
            <span className="navi_picker_right_slot">
              <PickerOwnContent
                readOnly={faceReadOnly}
                readOnlyMessage={faceReadOnlyMessage}
              >
                {clearable && pickerHasSomethingToClear(pickerContext) ? (
                  <PickerClear size={rightSlotIconSize} />
                ) : rightSlot === undefined ? (
                  // lineOverflow: what sits in the slot is an affordance, not a
                  // character — a caller asking for a bigger one wants it bigger,
                  // not capped at the height of the line it sits on
                  <Icon size={rightSlotIconSize} lineOverflow="allow">
                    {rightSlotIcon === undefined ? (
                      <ChevronDownSvg />
                    ) : (
                      rightSlotIcon
                    )}
                  </Icon>
                ) : (
                  rightSlot
                )}
              </PickerOwnContent>
            </span>
          ) : null}
        </PickerContext.Provider>
      </span>
      {popupStandsIn ? (
        children
      ) : (
        /* Read-only crosses into everything the picker is made of: what it
             really holds is drawn by controls of their own — in the popup,
             and on the façade where an application puts its own affordances
             (see PickerOwnContent) — and each of them refuses once told, in
             the picker's words when it gave some (readOnlyMessage), in its own
             otherwise. Said from the read-only state alone, never from the
             busy one — an action running for a moment is not the same thing as
             a value nobody may change. */
        <ReadOnlyProvider
          readOnly={readOnlyResolved}
          readOnlyMessage={readOnlyMessageResolved}
        >
          <ControlFacadeChildrenWrapper {...facadeChildrenProps}>
            {/* The attribute is what tells "inside this picker's popup" from
                  "on its façade" — read by this picker's own press handling and
                  by the command resolution in control_dom.js. */}
            <ContentTag className="navi_picker_content" data-picker-content="">
              {/* What the popup draws reads the value held right now too,
                    the draft included: a row saying it is the one chosen, a
                    preview, a Picker.Clear in the sheet. */}
              <PickerContext.Provider value={pickerContext}>
                {children}
              </PickerContext.Provider>
            </ContentTag>
          </ControlFacadeChildrenWrapper>
        </ReadOnlyProvider>
      )}
    </Box>
  );
};
/**
 * The cross that empties the picker it sits in — reached as `<Picker.Clear />`.
 *
 * It is the very cross `clearable` puts in the right slot — the same button,
 * wired the same way — for the drawings navi has no slot to put it in:
 * `variant="bare"` above all, where the drawing is the caller's and so is the
 * place the cross belongs in it, after a name or over a corner, at a size and
 * with an icon of its own.
 *
 * It goes when there is nothing to take out and when nothing can be changed, so
 * a caller places it once and never asks whether to draw it.
 *
 * @type {import("preact").FunctionComponent<{
 *   size?: number | string,
 *   children?: import("preact").ComponentChildren,
 * } & Record<string, any>>}
 * @param {number|string} [size="inherit"] How big the cross is drawn, as
 *   `<Icon size>` reads it — "inherit" takes the size of the text around it.
 * @param {import("preact").ComponentChildren} [children] The icon, in place of
 *   the cross. Anything else goes to the `<Button>` underneath (`variant`,
 *   `paddingX`, `aria-label`, …).
 */
const PickerClear = ({ size = "inherit", children, ...rest }) => {
  const pickerContext = usePickerContext();
  if (!pickerContext) {
    warnOnClearOutsidePicker();
    return null;
  }
  if (!pickerHasSomethingToClear(pickerContext)) {
    return null;
  }
  const { id, clearConfirm } = pickerContext;
  const icon = (
    // lineOverflow: the cross is an affordance, not a character — a caller
    // asking for a bigger one wants it bigger, not capped at the height of the
    // line it sits on.
    <Icon size={size} lineOverflow="allow">
      {children === undefined ? <CloseSvg /> : children}
    </Icon>
  );
  // The press is aimed AT the cross: clearing is the opposite intention to
  // opening, and the picker's box answers a press landing anywhere in it (see
  // self_interactions.js). Only the press: a picker drawn inside something one
  // carries is still carried by its cross.
  if (clearConfirm !== undefined) {
    return (
      // A picker on the façade of a picker: the cross opens the question, and
      // yes sends the clear to this picker's input.
      <Picker
        type="confirm"
        variant="icon"
        selfInteractions="click"
        ui={icon}
        message={clearConfirm}
        command="--navi-clear"
        commandFor={id}
        tabIndex="-1"
        aria-label={buttonI18n("button.clear")}
        {...rest}
      />
    );
  }
  return (
    <Button
      command="--navi-clear"
      commandFor={id}
      selfInteractions="click"
      tabIndex="-1"
      // No navi-focus-delegate, unlike the identical button inside an input:
      // handing focus back to the picker's own input is what opens the popup,
      // and clearing is the opposite intention.
      icon
      variant="discrete"
      // What is busy once the clear is sent is the picker — the value being
      // removed is the whole field's, and the picker already draws the wait
      // around all of it. Two outlines for one wait is one too many.
      loadingOutline="custom"
      // preventDefault, not just tabIndex="-1": a mousedown focuses its target
      // before any click happens, and this button should never hold focus at
      // all — the field keeps it.
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      flex
      align="center"
      aria-label={buttonI18n("button.clear")}
      {...rest}
    >
      {icon}
    </Button>
  );
};
// Clearing is a modification: nothing to offer on a picker whose value cannot
// be changed. Said here rather than left to the cross's own gate — the cross is
// a control of its own, so the picker's interaction gate finds IT and would let
// the press through: the tap aimed where the chevron sits would empty a field
// nothing else can touch.
const pickerHasSomethingToClear = ({ interactive, value }) => {
  if (!interactive) {
    return false;
  }
  // Holding what a clear leaves behind — "" for a scalar, the [] or {} of a
  // list or a group (resolveClearedUIState) — there is nothing to take out.
  // The same reading as the placeholder on the face.
  if (value === "") {
    return false;
  }
  return !uiStateHoldsNothing(value);
};
let clearOutsidePickerWarned = false;
const warnOnClearOutsidePicker = () => {
  if (!import.meta.dev || clearOutsidePickerWarned) {
    return;
  }
  clearOutsidePickerWarned = true;
  console.warn(
    `[navi] <Picker.Clear> outside a picker — it clears the picker it sits in, so it belongs in that picker's "ui" (or in its right slot, where "clearable" puts one for you). Nothing is drawn.`,
  );
};

// What the picker draws itself — the value it shows, the furniture in its slot,
// and whatever a caller puts in either — is not another control of the field
// around it: none of it may take the id (nor the name) a <Field> hands down,
// which is the picker's. Two controls under one id is one registry entry, and
// the one that unmounts first — the clear cross the moment the field it emptied
// is empty, a chip the moment its value is taken out — takes the picker's own
// entry with it, leaving the picker looking for a controller that is gone.
const PickerOwnContent = ({ readOnly, readOnlyMessage, children }) => (
  <ControlIdContext.Provider value={undefined}>
    <ControlNameContext.Provider value={undefined}>
      <ReadOnlyProvider readOnly={readOnly} readOnlyMessage={readOnlyMessage}>
        {children}
      </ReadOnlyProvider>
    </ControlNameContext.Provider>
  </ControlIdContext.Provider>
);

// `id` is what --navi-select/--navi-unselect carry (a list addresses its rows by
// id); asked of a picker, what they carry is one entry of the list the picker
// holds — the same thing a `<Picker.Chip value>` stands for.
const requestPickerListEntry = (pickerEl, pickerInputEl, e, goal) => {
  const uiState = getUIStateFromElement(pickerInputEl);
  if (!Array.isArray(uiState)) {
    if (import.meta.dev) {
      console.warn(
        `"--navi-${goal}" asked of a picker that does not hold a list — <Picker type="array">`,
        pickerEl,
      );
    }
    return;
  }
  const { id: entry, requester } = e.detail;
  const isThere = uiState.some((item) => compareTwoJsValues(item, entry));
  if (goal === "select" ? isThere : !isThere) {
    return;
  }
  const uiStateNext =
    goal === "select"
      ? [...uiState, entry]
      : uiState.filter((item) => !compareTwoJsValues(item, entry));
  dispatchRequestInteraction(pickerEl, {
    event: e,
    name: goal,
    prevented: () => e.preventDefault(),
    allowed: () => {
      sendClosedPickerChange(pickerInputEl, {
        event: e,
        name: goal,
        requester,
        change: () => {
          dispatchRequestSetUIState(pickerInputEl, uiStateNext, { event: e });
        },
      });
    },
  });
};

// The value rides along as JSON so a paste into another picker takes that very
// value back. A value with no JSON form (a cycle, a BigInt, a function) travels
// as its text only: a stand-in for it would paste as another value.
const writePickerValueToClipboard = (clipboardData, pickerEl, uiState) => {
  const displayText =
    pickerEl.querySelector(".navi_picker_value")?.textContent ??
    String(uiState);
  clipboardData.setData("text/plain", displayText);
  let json;
  try {
    json = JSON.stringify(uiState);
  } catch {
    return;
  }
  if (json === undefined) {
    return;
  }
  clipboardData.setData("application/x-navi", json);
};

// The nearest popup content upward, contained in this picker — see the same
// helper in picker_custom.jsx for why not this picker's first content element.
const isWithinPickerContent = (el, pickerEl) => {
  return pickerEl.contains(el.closest("[data-picker-content]"));
};

const PICKER_ERROR_TOKEN = createOpenToken();
// The `error` prop rides the control's own callout — the same surface already
// used for failing constraints — so a caller never has to decide where to put
// the message. It shows whether the popup is open or closed, and dismissing it
// discards that error: only a new `error` value raises another one.
const usePickerErrorCallout = (uiStateController, error) => {
  useEffect(() => {
    const { callout } = uiStateController.rules;
    const closeEvent = new CustomEvent("picker_error_cleared", { detail: {} });
    if (!error) {
      callout.removeOpenToken(PICKER_ERROR_TOKEN, closeEvent);
      return undefined;
    }
    callout.addOpenToken(PICKER_ERROR_TOKEN, {
      message: error === true ? "Something went wrong." : error,
      status: "error",
      skipFocus: true,
    });
    return () => {
      callout.removeOpenToken(PICKER_ERROR_TOKEN, closeEvent);
    };
  }, [error]);
};

const PickerInput = (props) => {
  const { ui, readOnly } = props;

  // After type resolution: force readOnly when the input type would open the
  // mobile keyboard. We also suppress the visual ":read-only" state so the
  // picker still looks interactive (it is — just not keyboard-typeable).
  const readOnlyForced = readOnly
    ? false
    : isOpeningKeyboardOnMobile(props.type);

  const autoSelectReadOnlyProps = useAutoSelectReadOnly(props);

  return (
    <Box
      as="input"
      {...props}
      readOnly={readOnlyForced ? true : readOnly}
      data-readonly-forced={readOnlyForced ? "" : undefined}
      // An <input> by tag and a door by nature: this one opens a popup on the
      // press and reads nothing at all as the pointer moves — no caret dragged
      // through it (the press selects the whole value and preventDefaults, see
      // useAutoSelectReadOnly), no content of its own to scroll. So the gesture
      // readers must not treat it as the field it looks like: without this, a
      // box that travels by drag refuses to travel from a picker, which is a
      // hole under the finger in the middle of a page (see PRESS_ONLY_ATTRIBUTE
      // in @jsenv/dom's drag_to_travel.js).
      data-press-only=""
      ui={undefined}
      className="navi_picker_input"
      pseudoClasses={PickerInputPseudoClasses}
      onKeyDown={(e) => {
        props.onKeyDown(e);
        if (e.key === "Enter") {
          // prevent form submission now that input can have focus
          e.preventDefault();
        } else if (e.key === "Tab" && ui !== "default") {
          // Ensure tab does not tab through the browser picker elements (like in input date)
          performTabNavigation(e);
        }
      }}
      {...autoSelectReadOnlyProps}
    />
  );
};
// Input types that open the software keyboard on mobile.
// When the picker's underlying input has one of these types, we force readOnly
// so tapping the picker doesn't open the keyboard (the picker manages its own UI).
const isOpeningKeyboardOnMobile = (type) => {
  if (NON_MOBILE_KEYBOARD_TYPES.has(type)) {
    return false;
  }
  return true; // default to text
};
const NON_MOBILE_KEYBOARD_TYPES = new Set([
  "date",
  "month",
  "week",
  "time",
  "datetime-local",
  "color",
]);

const PICKER_BUTTON_PSEUDO_CLASSES = [
  ":hover",
  ":focus",
  ":focus-visible",
  ":focus-within",
  ":read-only",
  ":disabled",
  ":-navi-loading",
  ":-navi-expanded",
  ":-navi-has-value",
];
const PickerInputPseudoClasses = [
  ":focus",
  ":focus-visible",
  ":read-only",
  ":disabled",
  ":-navi-loading",
  ":-navi-has-value",
  ":-navi-expanded",
];

// A pair is [the css variable, the style whose values the prop is written in]:
// slotSpacing takes what margin takes, pressPadding what padding takes — see
// box.jsx's readCSSVarEntry.
// What the props say about the picker's own box only. The popup props
// (popupBackgroundColor, dialogMaxWidth…) are handed to the popup element by
// picker_custom.jsx: a variable on the root inherits into everything the popup
// holds, and the pickers in there would read it as their own.
const PickerStyleCSSVars = {
  // Onto the trigger's frame rather than the root, which holds the popup too
  // (see --picker-font-weight).
  "fontWeight": "--picker-font-weight",
  "outlineWidth": "--picker-outline-width",
  "borderWidth": "--picker-border-width",
  "borderRadius": "--picker-border-radius",
  "slotSpacing": ["--picker-slot-spacing", "margin"],
  "pressPadding": ["--picker-press-padding", "padding"],
  "pressPaddingX": ["--picker-press-padding-x", "padding"],
  "pressPaddingY": ["--picker-press-padding-y", "padding"],
  "pressPaddingTop": ["--picker-press-padding-top", "padding"],
  "pressPaddingRight": ["--picker-press-padding-right", "padding"],
  "pressPaddingBottom": ["--picker-press-padding-bottom", "padding"],
  "pressPaddingLeft": ["--picker-press-padding-left", "padding"],
  // alignX/alignY resolve to these two on a flex-x box; naming the CSS style
  // (not the prop) is what styleCSSVars matches, so justifyContent/alignItems
  // passed directly land in the same variables.
  "justifyContent": "--picker-align-x",
  "alignItems": "--picker-align-y",
  "padding": "--picker-padding",
  "paddingX": "--picker-padding-x",
  "paddingY": "--picker-padding-y",
  "paddingTop": "--picker-padding-top",
  "paddingRight": "--picker-padding-right",
  "paddingBottom": "--picker-padding-bottom",
  "paddingLeft": "--picker-padding-left",
  "borderColor": "--picker-border-color",
  "backgroundColor": "--picker-background-color",
  "color": "--picker-color",
  ":hover": {
    backgroundColor: "--picker-background-color-hover",
    borderColor: "--picker-border-color-hover",
  },
  ":read-only": {
    backgroundColor: "--picker-background-color-readonly",
    borderColor: "--picker-border-color-readonly",
    color: "--picker-color-readonly",
  },
  ":disabled": {
    backgroundColor: "--picker-background-color-disabled",
    borderColor: "--picker-border-color-disabled",
    color: "--picker-color-disabled",
  },
};

const PickerDefaultUI = () => {
  const { value, placeholder } = usePickerContext();

  if (!value) {
    if (!placeholder) {
      return null;
    }
    return renderSafe(placeholder);
  }
  return renderSafe(value);
};

// The types a resolver of their own turns into another picker: a question
// (confirm), a preset drawing (navi_time, navi_minute). Reached from the head
// of the chain for those types only, rather than standing as steps in every
// picker's chain: a page of pickers would otherwise run them, at every render
// of each, to find out the type is not theirs. Each ends where every other
// picker goes from here (renderPickerCustomOrNative).
const PICKER_TYPE_RESOLVER_MAP = new Map([
  ["confirm", PickerConfirmResolver],
  ...PICKER_PRESET_RESOLVER_MAP,
]);

// Two steps, the head and the face: what comes between — the type that turns
// into another picker, the browser's picker or a popup of navi's, the drawing
// of a typed value — is decided by functions called from the head's body, each
// rendering the resolver it picks with `renderResolver`. A step that only
// routes is one more component per picker at every render (see resolver.jsx).
// resolveInputProps comes first, so a preset reads the min/max/step a bound
// signal fills in; a preset type therefore has no row in NAVI_TYPE_DEFAULTS
// (resolve_input_props.js).
const PickerFirstResolver = (props) => {
  const defaultRef = useRef(null);
  props.ref = props.ref || defaultRef;
  resolveInputProps(props, { controlType: "picker" });

  const TypeResolver = PICKER_TYPE_RESOLVER_MAP.get(props.type);
  if (TypeResolver) {
    return renderResolver(TypeResolver, props);
  }
  return renderPickerCustomOrNative(props);
};

// Every picker type is resolved into one of these before it gets here (see
// renderPickerType and resolveInputProps): a native input type, or navi_js
// for the ones whose value is a whole object. Anything else is a type nobody
// implements — the picker then behaves as a plain text one, silently, and an
// object value reaches the DOM as "[object Object]".
const PICKER_RESOLVED_TYPE_SET = new Set([
  "text",
  "search",
  "tel",
  "url",
  "email",
  "password",
  "number",
  "range",
  "date",
  "month",
  "week",
  "time",
  "datetime-local",
  "color",
  "file",
  "checkbox",
  "radio",
  "hidden",
  "navi_js",
]);
const pickerTypeWarnedSet = new Set();
// A headless picker draws nothing at all — no value, no slot — so anything a
// caller wrote for either is silently dropped. Said out loud, because a prop
// that renders nowhere looks exactly like a prop that does not work.
let uiDrawnByNobodyWarned = false;
const warnOnUIDrawnByNobody = (props) => {
  if (!import.meta.dev || uiDrawnByNobodyWarned) {
    return;
  }
  const { ui, variant } = props;
  if (variant !== "headless" || ui === undefined || ui === "default") {
    return;
  }
  if (pickerUIIsNaviOwn(ui)) {
    // What a `type` resolver puts there for a picker that did not name a
    // drawing (see picker_types.jsx). Nobody wrote it, so there is nobody to
    // tell that it is not drawn.
    return;
  }
  uiDrawnByNobodyWarned = true;
  console.warn(
    `[navi] <Picker variant="headless" ui={…}> — a headless picker draws nothing, so this "ui" is never rendered. ` +
      `For a trigger that is one icon of your own: <Picker variant="icon" ui={<YourSvg />}>.`,
  );
};

// `clearable` is "put the cross in the right slot", and a picker without one is
// handed the prop and drops it. Said out loud, because a caller asking for a
// cross and getting none has no way to tell "ignored here" from "broken".
const clearableWithoutSlotWarnedSet = new Set();
const warnOnClearableWithoutSlot = (props, hasRightSlot) => {
  if (!import.meta.dev) {
    return;
  }
  const { clearable, variant, icon, rightSlot, picksNothing } = props;
  if (!clearable || hasRightSlot) {
    return;
  }
  // What took the slot away: what the message names, and what makes two
  // pickers the same case.
  const cause = picksNothing
    ? "picks-nothing"
    : rightSlot === null
      ? "rightSlot={null}"
      : icon
        ? "icon"
        : `variant="${variant}"`;
  if (clearableWithoutSlotWarnedSet.has(cause)) {
    return;
  }
  clearableWithoutSlotWarnedSet.add(cause);
  if (picksNothing) {
    console.warn(
      `[navi] <Picker type="confirm" clearable> — a picker that picks nothing holds nothing to clear, so no cross is drawn.`,
    );
    return;
  }
  console.warn(
    `[navi] <Picker ${cause} clearable> — that leaves no right slot, so no cross is drawn. ` +
      `Draw it where it belongs instead: <Picker ${cause} ui={<YourDrawing>… <Picker.Clear /></YourDrawing>}>. ` +
      `It is the same cross, and it takes itself away when there is nothing left to clear.`,
  );
};

// A text or bare picker clamps nothing (see where maxLines is resolved), so a
// `maxLines` written on one is dropped without a word.
const maxLinesNotClampedWarnedSet = new Set();
const warnOnMaxLinesNotClamped = (props) => {
  if (!import.meta.dev) {
    return;
  }
  const { maxLines, variant } = props;
  if (
    maxLines === undefined ||
    maxLines === false ||
    (variant !== "text" && variant !== "bare")
  ) {
    return;
  }
  if (maxLinesNotClampedWarnedSet.has(variant)) {
    return;
  }
  maxLinesNotClampedWarnedSet.add(variant);
  console.warn(
    `[navi] <Picker variant="${variant}" maxLines={${maxLines}}> — a ${variant} picker clamps nothing: its drawing is the caller's own. ` +
      `Put maxLines on the Text in its ui: <Picker variant="${variant}" ui={<Text maxLines={${maxLines}}>…</Text>}>.`,
  );
};

let chevronOffBareWarned = false;
const warnOnChevronOffBare = (props, isBare) => {
  if (!import.meta.dev) {
    return;
  }
  const { chevron, variant } = props;
  if (chevron === undefined || isBare || chevronOffBareWarned) {
    return;
  }
  chevronOffBareWarned = true;
  console.warn(
    `[navi] <Picker variant="${variant}" chevron="${chevron}"> — \`chevron\` places the chevron of a bare picker, whose drawing has no slot beside it. ` +
      `This variant draws its chevron in its right slot already (rightSlotIcon, rightSlot to change it); \`chevron\` is ignored.`,
  );
};

const warnOnUnknownPickerType = (props) => {
  if (!import.meta.dev) {
    return;
  }
  const { type } = props;
  if (type === undefined || PICKER_RESOLVED_TYPE_SET.has(type)) {
    return;
  }
  if (pickerTypeWarnedSet.has(type)) {
    return;
  }
  pickerTypeWarnedSet.add(type);
  console.warn(
    `[navi] <Picker type="${type}"> — "${type}" is not a picker type. ` +
      `The picker holds a single text value instead, so an object given to it is written as "[object Object]". ` +
      `Types are: date, month, week, time, datetime, duration, color, file, text, array, object, confirm — ` +
      `"object" being the one for a popup holding several named controls.`,
  );
};

const PickerResolved = /*#__PURE__*/ createComponentResolver([
  PickerFirstResolver,
  PickerButton,
]);

const PickerUI = /*#__PURE__*/ Object.assign(PickerDefaultUI, {
  Date: PickerDateUI,
  Time: PickerTimeUI,
  Duration: PickerDurationUI,
  Week: PickerWeekUI,
  Datetime: PickerDatetimeUI,
  File: PickerFileUI,
  Color: PickerColorUI,
  Object: PickerObjectUI,
  Multiple: PickerArrayUI,

  PencilSvg,
  ChevronDownSvg,
  ClockSvg,
  DurationSvg,
  CalendarSvg,
  FileSvg,
  ColorSvg,
});

/**
 * Button-like trigger that opens a picker (native or custom popup) when clicked.
 *
 * Without `children`, opens the browser-native picker for the given `type`.
 * With `children`, opens a popover (desktop) or dialog (mobile) containing the children.
 * Pass `mode="popover"` or `mode="dialog"` to override the automatic choice.
 * Either way the popup is a `dialog`, named by a `<Popup.Title>` in the
 * children (see `popupAriaLabelledBy`), and the trigger answers to `combobox` —
 * `button` under `picksNothing` — with `aria-haspopup="dialog"` and
 * `aria-expanded` (see docs/testid.md).
 *
 * `type="confirm"` is the picker that asks "are you sure?" before doing what it
 * stands for: its popup is the question, `ui` its label, and yes runs its
 * `action` and triggers its `command` once the popup has closed (the command
 * follows the action, and only if it succeeded) — see
 * picker_confirm.jsx, and `message`, `confirmLabel`, `cancelLabel`,
 * `focusOnOpen` below.
 *
 * @type {import("preact").FunctionComponent<{
 *   type?: "date" | "month" | "week" | "time" | "datetime" | "duration" | "color" | "file" | "text" | "object" | "array" | "confirm" | "navi_time" | "navi_minute" | "navi_number" | "navi_percentage",
 *   value?: any,
 *   defaultValue?: any,
 *   name?: string,
 *   placeholder?: import("preact").ComponentChildren,
 *   ui?: import("preact").ComponentChildren | "default" | import("preact").ComponentType<{ value: any, loading: boolean, interactive: boolean }>,
 *   required?: boolean,
 *   min?: Date | string | number,
 *   max?: Date | string | number,
 *   step?: string | number,
 *   disabled?: boolean,
 *   readOnly?: boolean,
 *   openWhileReadOnly?: boolean,
 *   error?: boolean | string,
 *   uiAction?: (value: any, event: Event) => void,
 *   action?: (value: any, { event, signal }: { event: Event, signal: AbortSignal }) => void,
 *   command?: string,
 *   children?: import("preact").ComponentChildren,
 *   mode?: "popover" | "dialog" | "callout",
 *   openOn?: "press" | "longpress" | "contextmenu" | string | string[],
 *   animation?: boolean | "auto" | "fading" | "scaling" | "sliding" | "lifting" | `slide-from-${string}` | { open: boolean | "auto" | "fading" | "scaling" | "sliding" | `slide-from-${string}`, close: "lifting" },
 *   lift?: "box" | "scene",
 *   liftAnchor?: Element | { current: Element } | string | ((popupValue: any) => Element | { current: Element } | string),
 *   animationDuration?: string,
 *   calloutStatus?: "info" | "warning" | "error" | "success" | "none",
 *   calloutIcon?: boolean,
 *   calloutCloseButton?: boolean,
 *   calloutCloseByScroll?: boolean | number,
 *   popoverMode?: "nearby" | "overlay",
 *   popoverSpacing?: number | string,
 *   positionArea?: string,
 *   popupWidthFitContent?: boolean,
 *   loadingOutline?: "custom",
 *   loadingOutlineInset?: number,
 *   variant?: "icon" | "circle" | "headless" | "discrete" | "button" | "border" | "discrete-border" | "text" | "bare" | "picker",
 *   cta?: boolean,
 *   icon?: boolean,
 *   alignX?: "start" | "center" | "end",
 *   alignY?: "start" | "center" | "end" | "stretch",
 *   rightSlotIcon?: import("preact").ComponentChildren,
 *   rightSlotIconSize?: number | string,
 *   rightSlot?: import("preact").ComponentChildren,
 *   chevron?: "end" | "start" | "hang-end",
 *   clearConfirm?: string | import("preact").ComponentChildren,
 *   message?: import("preact").ComponentChildren,
 *   confirmLabel?: import("preact").ComponentChildren,
 *   cancelLabel?: import("preact").ComponentChildren,
 *   focusOnOpen?: "confirm" | "cancel" | "none",
 *   onConfirm?: (confirmEvent: CustomEvent) => void,
 *   onOpen?: (openEvent: CustomEvent) => void,
 *   onClose?: (closeEvent: CustomEvent) => void,
 *   openSignal?: import("@preact/signals").Signal<any>,
 *   openValue?: any,
 *   accept?: string,
 *   multiple?: boolean,
 *   maxLines?: number | false,
 *   slotSpacing?: number | string,
 *   popoverMaxHeight?: number | string,
 *   dialogMinWidth?: number | string,
 *   dialogMinHeight?: number | string,
 *   dialogMaxWidth?: number | string,
 *   dialogMaxHeight?: number | string,
 *   popupBackgroundColor?: string,
 *   popupBorderRadius?: number | string,
 *   popupBoxShadow?: string,
 *   dialogBorderWidth?: number | string,
 *   clearable?: boolean,
 *   picksNothing?: boolean,
 *   standalone?: boolean,
 *   popupLayer?: "top" | "local",
 *   popupAutoFocus?: boolean | "last-resort" | "restore",
 *   popupTestId?: string,
 *   popupAriaLabel?: string,
 *   popupAriaLabelledBy?: string,
 *   popupAriaDescribedBy?: string,
 *   confirmTestId?: string,
 *   cancelTestId?: string,
 *   mount?: "always" | "idle" | "from-first-open" | "while-opened",
 *   dialogExpand?: boolean,
 *   dialogExpandX?: boolean,
 *   dialogExpandY?: boolean,
 *   dialogSizeFromAnchor?: boolean,
 *   dockedOnSmallTouchScreen?: boolean | "top" | "bottom",
 *   keyboardInBottomSheet?: "accepted",
 *   marginWithContainer?: number | string,
 *   anchor?: import("preact").RefObject<HTMLElement> | HTMLElement,
 *   escapeEffect?: "cancel" | "close",
 *   pressOutside?: "close" | "cancel" | "capture",
 *   dragEffect?: "close" | "cancel",
 *   backdrop?: boolean,
 *   backdropVariant?: "auto" | "lift" | "discrete" | "invisible",
 *   backdropColor?: string,
 *   backdropFilter?: string,
 *   ref?: import("preact").RefObject<HTMLElement>,
 *   [key: string]: any,
 * }>}
 * @param {string} [popupBackgroundColor] The popup's surface. Left out it is
 *   the one every navi popup uses (`--navi-popup-background-color`, which
 *   follows the theme) — the trigger's own `backgroundColor` is not it, so a
 *   variant that paints the trigger transparent leaves the popup a real sheet.
 * @param {number|string} [popupBorderRadius] The popup's corners. Left out they
 *   echo the trigger's `borderRadius` when it is a length of corners; a shape
 *   (a percentage, a pill's 999px) leaves the popup on the corners every popup
 *   has.
 * @param {string} [popupBoxShadow] The popup's shadow, popover or dialog. Left
 *   out it is the one every navi popup casts. `"none"` for a popup that is
 *   not a sheet — a card lifted out of a page draws its own edges, and the
 *   popup only carries it (see `dialogSizeFromAnchor`).
 * @param {"press"|"longpress"|"contextmenu"|string|string[]} [openOn="press"]
 *   What opens the popup. The press, by default — the way a native select
 *   opens. Any other name is an interaction navi detects (see
 *   docs/interactions.md: `"longpress"`, `"contextmenu"`, `"double_click"`…), or
 *   a list of them — `["longpress", "contextmenu"]` is the hold on a phone and
 *   the right click at a desk. The picker declares it on itself, so it is
 *   arbitrated like any other gesture: a swipe on the same card takes the
 *   press a hold would have taken. A tap then opens nothing — the press stays
 *   free for what the `ui` holds: a link in the card navigates, a button in it
 *   presses, a picker in it opens on its own click, with nothing to declare
 *   (`selfInteractions` is for a drawing that DOES open on the press). The
 *   trigger says so under the mouse too: it drops the hand cursor, which is
 *   the press's promise, and every pixel of the drawing keeps the cursor it
 *   would have on its own. That is what lets a whole card be a picker without
 *   every touch on it opening the sheet — and the keyboard keeps its ways in
 *   (Enter, Space, the arrows). A hold declared INSIDE the card (`interactions={{ longpress }}`
 *   on something it holds) answers before this one: the nearer hold takes the
 *   press, the way a click is the innermost target's. Being a gesture, the open goes through
 *   the interaction gate as one: a `readOnly` picker refuses it and says so
 *   where the finger is, whatever `openWhileReadOnly` says.
 * @param {number|false} [maxLines=1] How many lines the value may take before
 *   it is cut with an ellipsis — `Text`'s `maxLines`, put on the value box, and
 *   granted to a `BadgeList` in the `ui`, which caps its rows to it (see
 *   max_lines_context.js). `variant="text"` and `variant="bare"` are not
 *   clamped: their drawing is the caller's own, a `Text` in the `ui` cuts
 *   itself with its own `maxLines`. `false` clamps nothing and keeps the
 *   page's wrapping, for a `ui` that lays itself out (two storeys, a label and
 *   its value). The chevron sits on the value's first line once it may take
 *   several; `alignY` places it (`alignY="center"`: on the middle of the
 *   value, however many lines it takes). See docs/typography.md.
 * @param {import("preact").ComponentChildren | "default" | import("preact").ComponentType} [ui] What the
 *   trigger draws in place of the value's default rendering (a date, a list
 *   joined by commas…) — and then all it draws: `placeholder` is not shown
 *   next to it, and an empty value is not greyed as a placeholder either: what
 *   this draws when the picker holds nothing may well be an answer ("no
 *   filter", "anywhere"), so its empty look is the caller's. A `ui` must
 *   therefore say on its own that the picker is empty, and take the same room
 *   empty as it does filled. A <BadgeList> gets both from its `fallback` — the
 *   placeholder text, as plain text, see docs/typography.md#badgelist.
 *   `"default"` draws nothing in the slot at all.
 *
 *   A string is a label, written on the control line as a Button writes its
 *   own — and so is the `ui` of a picker standing for a button
 *   (`picksNothing`, or the `"button"`, `"border"` and `"discrete-border"`
 *   variants), an icon beside a word. Any other drawing is written on the
 *   page's line as a number (`--navi-line-height`), so each text it holds
 *   keeps a line relative to its own size. Bare, text and icon triggers
 *   follow their own variant.
 *
 *   Under `variant="icon"` there is no value to draw, so this IS the trigger:
 *   left out it is the icon the right slot would have shown (`rightSlotIcon`,
 *   or the chevron), and given it is drawn instead — one icon of the caller's
 *   own, and nothing else. It keeps its drawing's width rather than the
 *   picker's: a drawing that paints a surface and must fill the picker is a
 *   `variant="bare"` one.
 *
 *   Under `variant="text"` the dotted underline is a text decoration: it reaches
 *   words written on the line, not a drawing laid out as a box of its own (an
 *   inline-flex `<Box>`, an `<Icon>`).
 *
 *   The drawings navi uses are there to reuse, in a `ui` or a `rightSlotIcon`:
 *   `Picker.UI.ChevronDownSvg`, `PencilSvg`, `ClockSvg`, `DurationSvg`,
 *   `CalendarSvg`, `FileSvg`, `ColorSvg`, beside each type's default drawing
 *   (`Picker.UI.Date`, `Picker.UI.Time`…).
 *
 *   Under `variant="bare"` it is the trigger as well, and the picker adds
 *   nothing around it: whatever this draws is what the picker measures. Its
 *   own padding, its own lines, its own corners — a `<Box>` here gives a
 *   picker the exact box that `<Box>` has on its own. Anything interactive
 *   inside it takes its clicks back with `data-self-interactions`, the press
 *   everywhere else opening the popup. There is no right slot beside it either,
 *   so what a field would have got from navi this drawing places itself: a
 *   `<Picker.Clear />` where the cross belongs, laid out like anything else it
 *   holds. What the picker catches the press over is that box and no more, so
 *   a drawing that paints outside it on purpose — an affordance in the margin
 *   beside it, out of the flow so the rest keeps its width — is drawn and
 *   opens nothing; `pressPadding` is how far the press area follows it out
 *   there. The chevron itself is the `chevron` prop's to draw and place.
 *
 *   A drawing that follows what the picker HOLDS — the value the popup just
 *   closed on, before the server has answered, the same state navi's own
 *   default `ui` reads, rolled back if the action fails (`resetOnError`) —
 *   reads it one of two ways. As a component, `ui={MyCard}`: the picker
 *   renders it and hands it `value`, `loading` and `interactive` as props.
 *   As an element, `ui={<MyCard game={game} />}`, with `usePickerState()`
 *   inside it returning the same three — for a drawing that needs props of
 *   its own as well. Either way a card shows the score the moment the sheet
 *   leaves and takes it back on a refusal, with nothing held by the caller.
 *   `loading` is the wait it wears meanwhile: navi draws its loading outline
 *   on every trigger, two pixels out of the box. On a card-sized
 *   `variant="bare"` that run sits on the card's own border and reads as a
 *   border blinking; `loadingOutlineInset` moves it clear of it. And when the
 *   picker's box is not the shape of what waits, `loadingOutline="custom"`
 *   lets the drawing draw the wait itself, from that flag or from
 *   `[data-loading]` on the picker root in css.
 * @param {boolean} [readOnly] Nothing in this picker can be changed — and it
 *   still opens, so what is in the popup can be read: everything in there is
 *   held read-only in turn, each control greying out and saying why on its own.
 *   Which is the point of opening it at all: a picker's answer often exists
 *   only in the shape the popup draws (a plan with one tile ringed, a wheel
 *   stopped on a time), and the trigger's one line is a summary of it, not the
 *   whole of it. The clear cross goes, closing commits nothing, and a `value`
 *   the popup would otherwise have confirmed stays a suggestion.
 *   A picker with no `children` opens the browser's own picker instead, and
 *   that one cannot be held read-only — so it goes on refusing (see
 *   PickerNative).
 * @param {boolean} [openWhileReadOnly=true] Pass false to make `readOnly`
 *   refuse the open as well, for a popup with nothing to read: a form of
 *   controls to fill in, a menu of gestures. Opening then only shows what is
 *   refused, so the picker says why on the trigger instead — where the
 *   interaction happened. A busy picker follows the same rule: it still
 *   opens to be read while its action runs, and with `false` the press is
 *   refused with the wait as its reason — what a card that is syncing wants
 *   for the sheet that would write it again.
 * @param {boolean|string} [error] Something went wrong around this picker (its
 *   content failed to load, its value could not be resolved…). Shown as a
 *   callout on the trigger, open or closed — the caller has nothing to place.
 *   Dismissing it discards that error; a new `error` value raises another one.
 * @param {string} [id] What the popup's open state is kept under in the
 *   history entry: a screen left and come back to finds the picker open, and
 *   in dialog mode the opening is an entry of its own, closed by the back
 *   button before the screen is left. Left out, the key is a generated id,
 *   which names one mount: the state survives neither leaving the screen nor a
 *   reload. A picker whose popup leads somewhere (a link inside it) has one.
 * @param {"popover"|"dialog"|"callout"} [mode] Which popup the children open
 *   in. Left out, a popover on a large screen and a dialog on a narrow one.
 *   `"callout"` shows them in the picker's own callout — the speech bubble its
 *   constraints speak in, with its status icon, its cross and its arrow on
 *   the trigger — for a tooltip that opens on a press. It closes the way a
 *   callout does: its cross, Escape, a click outside.
 * @param {"info"|"warning"|"error"|"success"|"none"} [calloutStatus]
 *   `mode="callout"`: what the callout says about what it holds — its border,
 *   its icon, and whether a click outside closes it (an "error" stays).
 *   `"none"` is a plain tooltip: no icon, a neutral frame. "info" by default,
 *   "none" under `variant="text"`. The trigger's default icon is the
 *   callout's own status icon in that status (see `CalloutStatusIcon`) — left
 *   out, the trigger is that icon; `variant="circle"` draws it round. The callout's arrow points at
 *   the middle of the trigger (`data-callout-arrow-x="center"` unless the
 *   picker says otherwise).
 * @param {boolean} [calloutIcon] `mode="callout"`: whether the callout shows
 *   its status icon beside what it holds. On by default, off under
 *   `variant="text"` — a word asks for a plain bubble — and never shown
 *   without a status, whatever this says.
 * @param {boolean} [calloutCloseButton=true] `mode="callout"`: pass false to
 *   take the cross off the callout. It still closes on Escape, a click
 *   outside, and a `--navi-close` from what it holds — for a tooltip that is
 *   read rather than dismissed. Off by nobody's default: a text trigger
 *   keeps the cross unless told not to.
 * @param {boolean|number} [calloutCloseByScroll=false] `mode="callout"`: close
 *   the callout once the page has scrolled under it — `true` for a short
 *   distance, a number for that many pixels. For a tooltip read in place,
 *   which scrolling away is done with.
 * @param {"nearby"|"overlay"} [popoverMode="nearby"] "overlay" lays the popover
 *   over the trigger, "nearby" leaves a small gap below it.
 * @param {number|string} [popoverSpacing] The gap kept between the popover
 *   and the trigger — and, unless `marginWithContainer` says otherwise,
 *   between the popover and the edges of its container: a number of px, a
 *   spacing word (`"s"`, read at the page's font size), a viewport length
 *   (`"3appw"`) or a container length (`"3cqw"`). Defaults to 5 under
 *   `popoverMode="nearby"`, 0 under `"overlay"`. Popover mode only.
 * @param {string} [positionArea] Where the popup goes — relative to the trigger
 *   in popover mode, relative to the viewport in dialog mode. Same grammar as
 *   Popover/Dialog's own `positionArea` ("top", "right-end", "inset(top-left)",
 *   …). Defaults to "bottom-start" in popover mode ("inset(top-left)" when
 *   popoverMode is "overlay"), and to Dialog's own "center" in dialog mode. A
 *   popover still flips to the opposite side on its own when there isn't
 *   enough room.
 * @param {boolean} [popupWidthFitContent] By default the popover is at least as
 *   wide as the trigger. Set this to let the content size it instead, so a
 *   popover narrower than the trigger stays narrow. Popover mode only — a
 *   dialog never takes the trigger's width to begin with (see
 *   `dialogMinWidth`).
 * @param {import("preact").ComponentChildren} [rightSlotIcon] What the right
 *   slot draws in place of the chevron. It is the whole slot, not an addition
 *   to it: the picker then no longer says on its own that it opens, so pass
 *   something that does. Decoration only — it is wrapped in an `<Icon>`, which
 *   is `aria-hidden`, so anything focusable in there would be reachable by tab
 *   while invisible to assistive tech. Use `rightSlot` for that.
 *
 *   The slot only exists beside a value. `variant="icon"` has none, so there is
 *   no slot either: the icon becomes the trigger itself and is drawn as the
 *   `ui` — which is also what a caller overrides to draw their own. Nothing
 *   else is drawn there, the clear cross included: one icon has room for one
 *   thing.

 *   `variant="bare"` has no slot either, for the same reason turned around: the
 *   picker is the drawing's box to the pixel, so nothing may be added beside it
 *   — the drawing holds what it needs (`<Picker.Clear />`) and places it. Its
 *   `chevron` prop is the exception: the slot, put where the drawing is not.
 * @param {"end"|"start"|"hang-end"} [chevron] `variant="bare"` only: the
 *   picker draws no chevron beside the drawing, so nothing says it opens; this
 *   draws one — the icon the right slot would hold, `rightSlotIcon` or the
 *   chevron, at `rightSlotIconSize`, `slotSpacing` away from the drawing (xxs
 *   by default), taking the clear cross's place under `clearable` like any
 *   slot — and says where, so the drawing keeps the box it has when nothing
 *   opens. Which side depends on where the drawing is anchored in its line.
 *   `"end"`: after it, in the flow — a label with room after it. `"start"`:
 *   before it — a label pushed against the right edge, which the chevron
 *   would otherwise push left by its width. `"hang-end"`: after it and OUT of
 *   the flow, in the margin beside the box — a drawing filling its whole
 *   line; the press follows it out there by its size plus its gap, on top of
 *   any `pressPaddingRight`. Where that margin is gone under a width only the
 *   app knows, `--picker-chevron-hang: 0` (on the picker or any element around
 *   it, from a container query) brings the chevron back into the line, press
 *   area included, as `"end"` draws it. The chevron is drawn in `--picker-icon-color`
 *   (`currentColor` here) and `--picker-icon-color-hover`; a dimmed one is
 *   `--picker-icon-color: color-mix(in srgb, currentColor 55%, transparent)`.
 * @param {import("preact").ComponentChildren} [rightSlot] Same place, rendered
 *   as-is: no `<Icon>` around it, nothing `aria-hidden`. This is where an
 *   interactive right slot goes. `null` takes the slot away entirely — the
 *   gutter it carries with it, so the trigger measures its drawing and centers
 *   on it.
 * @param {boolean} [picksNothing] The popup asks something rather than holding
 *   an answer, so the trigger draws a label and never a value: no chevron, no
 *   clear cross, in any variant, and under `variant="discrete"` the padding of
 *   a discrete Button — and the controls in the popup are their own
 *   (a checkbox gating the yes), never the picker's value, so a bound `action`
 *   keeps the params it was bound with. `type="confirm"` says it for itself; say it
 *   for a popup of your own that is a menu of actions rather than a choice —
 *   or a DOOR: a drawing that grows to be looked at (a weather scene, a plan),
 *   with no `action` at all. The picker is then a trigger and a popup, and
 *   nothing more: its close does nothing, and what it keeps from being a
 *   control is what a door still needs — the role of a button, the keyboard
 *   opening it, the anchor being itself, and one popup per instance without
 *   an id to wire. See "The trigger wears the wait" in docs/popup_open.md for
 *   when that beats a `Button` opening a shared `Dialog`.
 * @param {string|import("preact").ComponentChildren} [clearConfirm] The
 *   question asked before the clear cross clears anything — the `message` of
 *   the `<Picker type="confirm">` the cross then is, plain text or JSX. Asked
 *   BEFORE the ui state is emptied, so answering no leaves the field exactly
 *   as it was; answering yes clears and sends, and the picker's own action
 *   receives the cleared value like any other choice. A cut (Ctrl+X) on such a
 *   picker copies the value and leaves it in place: no clear without the
 *   question.
 * @param {"icon"|"headless"|"discrete"|"button"|"border"|"discrete-border"|"text"|"bare"|"picker"} [variant]
 *   How the trigger is drawn. `"button"` is a Button's drawing — surface,
 *   padding, a centered label, no chevron — and what a `type="confirm"` picker
 *   draws unless told otherwise: nothing is picked, the popup is a question.
 *   `"border"` and `"discrete-border"` are the Button's two other looks, from
 *   its own formulas: a picker swapped in for a Button that opened a popup
 *   looks the same at rest, on hover and read-only.
 *   `"text"` is a word in a sentence, underlined with dots, no box and no
 *   slot: what `mode="callout"` uses for a callout on a term rather than on an
 *   icon (`"icon"` being its default, with an info icon in place of the
 *   chevron). `"bare"` draws no trigger of its own at all: the `ui` is it, and
 *   the picker is exactly that drawing's box — no padding, no frame, no
 *   control line, no clamp — for a picker that is a whole piece of a layout
 *   rather than a field, and which must measure the same as the same drawing
 *   placed anywhere else. No right slot comes with it: a cross belongs inside
 *   that drawing, at the place and the size the drawing decides, so it is
 *   `<Picker.Clear />` the `ui` holds rather than `clearable` the picker
 *   takes. What navi still draws on that box — the focus ring, the loading
 *   outline — follows the picker's `borderRadius`, which stays the control's
 *   unless told: a drawing with corners of its own states them on the picker
 *   as well. `"headless"` draws nothing either, and is not the `ui`'s box but
 *   its parent's: it stretches to whatever positioned element holds it, for a
 *   picker put inside the thing that opens it (a button, a row) so that the
 *   popup hangs off that whole element. A picker opened from something it does
 *   not sit in — an object on a map saying
 *   `triggerNaviCommand(pickerEl, "--navi-open", event, { anchor, value })` —
 *   therefore wants an element of its own to stretch into rather than the
 *   nearest positioned ancestor it happens to find. `"picker"` asks a confirm
 *   or callout picker for the field-like drawing every other picker has.
 * @param {boolean} [cta] A call to action: filled with the accent, its border
 *   matching, as `cta` draws a Button — for a confirm picker that is a row's
 *   main action.
 * @param {"custom"} [loadingOutline] Who draws the loading outline while the
 *   action runs. Left unsaid, the picker does, around its own box. `"custom"`
 *   says someone else does — what it means on a `Button` too — for a picker
 *   that carries a wait drawn elsewhere: two nested pickers sharing one run
 *   (a score picker drawn inside the card an edit picker wraps, see
 *   `12_picker_card_demo.html`) are one wait, and one outline; and a
 *   `variant="bare"` whose box is not
 *   the shape of what waits (a card with a note pinned under it) leaves the
 *   outline to the card, which knows its own box. The wait itself is still
 *   worn: `aria-busy`, the busy refusal, the error callout, `[data-loading]`.
 * @param {number} [loadingOutlineInset=-2] Where the loading outline runs, in
 *   px from the picker's box — negative is outside. A field wants it right on
 *   its border; a card-sized trigger wants it a few pixels out, clear of the
 *   card's own frame, so it reads as a run around the card rather than as its
 *   border blinking.
 * @param {boolean} [icon] The trigger is one icon — the `ui`, or the chevron
 *   when there is none. Its box is that icon's box plus the padding asked for
 *   and nothing else: no right slot, and no control line to be as tall as, so
 *   it measures the same as `<Button icon>` and stands in a row of icon
 *   buttons. A shape, not a paint: the variant still decides what is drawn
 *   around it, so `variant="discrete" icon` is the discrete hover wash on an
 *   icon-sized square. `variant="icon"` is this shape with no surface at all.
 * @param {import("preact").ComponentChildren} [message] `type="confirm"`: the
 *   question, in the popup's default body — text, or JSX when it needs an
 *   emphasis, a link. Left out, a generic "are you sure?" in the current
 *   language. To draw the whole popup instead, pass `children`: yes is then
 *   whatever carries `--navi-confirm`, no whatever closes (`--navi-cancel`).
 * @param {import("preact").ComponentChildren} [confirmLabel] `type="confirm"`,
 *   default body: what the yes button reads. Defaults to the translated
 *   "Confirm".
 * @param {import("preact").ComponentChildren} [cancelLabel] Same, for the no
 *   button. Defaults to the translated "Cancel".
 * @param {"confirm"|"cancel"|"none"} [focusOnOpen="confirm"] `type="confirm"`,
 *   default body: which button the keyboard lands on when the popup opens.
 *   `"cancel"` is the careful choice before something that cannot be undone —
 *   a stray Enter then answers no.
 * @param {(confirmEvent: CustomEvent) => void} [onConfirm] Called once the
 *   popup has closed on a `--navi-confirm` said inside it. What a confirm
 *   picker uses to run its press; a picker of any type may listen too.
 * @param {boolean} [canSendWhileUnchanged] Run `action` when a choice pressed
 *   inside the popup — a row's `--navi-send`, a `--navi-confirm` — is the
 *   value the picker already held. By default that close runs nothing: the
 *   answer has not moved, so there is nothing new to say, same as `Form`.
 *   Set this for a picker whose value is a setting that can be valid while
 *   what it points to is not — a channel whose account came unlinked — so
 *   picking it again is how the person asks for it to be put right, and the
 *   action sees the same value and re-asks what there is to re-ask. A press
 *   outside, Escape and the cross still send nothing: nothing was pressed.
 * @param {string} [command] With an `action`, what that action leads to — the
 *   menu around the picker closing (`--navi-close`), a page to go to: it runs
 *   once the action succeeded, the one a close that keeps starts or the one a
 *   change on the closed trigger sends, and not at all on a refusal, a failure
 *   or an abort. Aimed when the answer is given, so a picker the answer takes
 *   off the page still reaches what it named; `--navi-close` aims at the
 *   surface the picker sits on, its own popup being closed by then. A close
 *   that sends nothing (a cancel, a value left as it was) runs no command.
 *   Without an `action` there is nothing to wait for: the command goes with
 *   each change made on the trigger, as a field's does.
 * @param {(openEvent: CustomEvent) => void} [onOpen] Called when the popup
 *   opens, whatever asked for it (a press, a command, history bringing it
 *   back). You most likely do NOT need this pair: "the user validated" is
 *   already `action` — it fires on every close that keeps (click outside, the
 *   cross, Enter, a `--navi-send` inside the popup) and never on a cancel.
 *   Reach for `onOpen`/`onClose` only for the one thing `action` cannot say:
 *   the popup being up at all, independent of the value — e.g. a derived
 *   computation held while the sheet is open, released on close.
 * @param {(closeEvent: CustomEvent) => void} [onClose] Called when the popup
 *   actually closes — not preventable, and (see `onOpen`) not the way to know
 *   the user validated: that is `action`. `closeEvent.detail.isCancel` tells a
 *   cancel (Escape, the back gesture) from a close that keeps. Fires after the
 *   picker's value has settled — committed, or restored on a cancel — so the
 *   value read in here is the one the picker ends up holding, and before the
 *   popup leaves the history entry it pushed, so a route param cleared in here
 *   is part of the url a close that keeps carries back.
 * @param {import("@preact/signals").Signal<any>} [openSignal] Where the app
 *   holds whether the popup is open, as a Dialog's `signal` does (a Picker's
 *   own `signal` is its value): the popup opens while the signal holds
 *   `openValue` (or anything but `undefined`/`null`/`false` without one) —
 *   from the address, a reload, Back — and the picker writes it as the popup
 *   opens and closes, a refused close included. A route's search param bound
 *   to it reopens an item edited in place (`?edit=<id>`), and route actions
 *   read it to load what the sheet needs while it is open
 *   (docs/popup_open.md, "When the app holds the open state").
 * @param {any} [openValue] What `openSignal` holds while this picker's popup
 *   is open: several pickers then share one signal saying which of them is
 *   (`<Picker openSignal={editedIdSignal} openValue={item.id}>` on every row).
 *   Closing writes `undefined`.
 * @param {string} [accept] `type="file"`: which files the chooser offers
 *   (`"image/*"`). A file picker holds the File chosen — an array of Files with
 *   `multiple` — and its `action` receives it as the choice is made: the
 *   trigger busy while it runs, the error said on it, the file it held before
 *   put back if it fails. A chooser closed without a choice sends nothing.
 *   Inside a picker's popup the File is what that picker holds too, sent as
 *   its popup closes.
 * @param {boolean} [multiple] `type="file"`: several files, held as an array.
 * @param {number|string} [rightSlotIconSize="inherit"] How big what sits in the
 *   right slot is drawn — the chevron, a `rightSlotIcon`, or the clear button's
 *   cross. "inherit" takes the picker's own font size.
 * @param {number|string} [slotSpacing] Gap kept between what sits in the right
 *   slot (the chevron, or the clear button) and the picker's own edge — same
 *   prop name Input uses for its own slots. Accepts a spacing token ("s",
 *   "m"…) like any other spacing prop, or a length. Defaults to half the
 *   horizontal padding.
 * @param {number|string} [pressPadding] How far a press counts as the trigger
 *   past the picker's own box — a spacing token ("s", "m"…) or a length, zero
 *   by default. What the picker draws is transparent to the pointer: the press
 *   lands on an invisible input covering the box, so the box is the whole
 *   answer to "does this open". That is right while what is drawn stays inside
 *   it, which is what `variant="bare"` measures. A `ui` that paints OUTSIDE
 *   its box on purpose — a chevron pushed into the margin beside it, so the
 *   label under it keeps the width it has when nothing opens — draws something
 *   nobody can press, and this is how far the press area goes to reach it. The
 *   press area only; nothing moves and nothing is drawn. Font-relative lengths
 *   are read against the picker's own text, so "0.75em" is the drawing's em.
 *   Only the sides that overhang: the area grows over whatever is next to the
 *   picker, and takes the presses aimed at it.
 * @param {number|string} [pressPaddingX] Same, left and right only;
 *   `pressPaddingY` top and bottom, `pressPaddingTop`/`Right`/`Bottom`/`Left`
 *   one side each.
 * @param {number|string} [popoverMaxHeight] Soft cap on the popover's height
 *   (default 300px). The popover shrinks below it when space is tight.
 * @param {number|string} [dialogMinWidth] Floor on the dialog's width. A dialog
 *   picker is not attached to its trigger and does not take its width (unlike
 *   the popover, which uses it as a floor) — this is how a dialog too narrow
 *   for what it holds is widened. Clamped by `dialogMaxWidth`/the container.
 * @param {number|string} [dialogMinHeight] Same, on the height.
 * @param {number|string} [dialogMaxWidth] Ceiling on the dialog's width, the
 *   one `dialogExpand`/`dialogExpandX` grows up to — what makes an expanded
 *   dialog a large sheet rather than a full screen. Capped in turn by the
 *   container minus `marginWithContainer`. Describes the centered shape only:
 *   a dialog docked by `dockedOnSmallTouchScreen` withdraws it and stays
 *   container-wide, so both can be stated at once.
 * @param {number|string} [dialogMaxHeight] Same, on the height.
 * @param {boolean|"auto"|"fading"|"scaling"|"sliding"|"lifting"|`slide-from-${string}`} [animation]
 *   The popup's own (see Popover/Dialog). `"lifting"` is the one a picker
 *   whose `ui` is a whole piece of the page wants: the popup is the browser
 *   morphing the trigger's box into what carries `data-lift` inside the popup
 *   (the popup itself when it carries it), and back on close. The trigger IS
 *   the anchor, so nothing has to be named for it — `dialogSizeFromAnchor`
 *   for a card that must keep its width on the way, left out for a drawing
 *   that opens precisely to get bigger. It brings an opaque, blurred backdrop
 *   with it (`--navi-backdrop-lift-*`); `backdropVariant="discrete"` asks for
 *   the light wash back.
 * @param {Element|{current: Element}|string|((popupValue: any) => Element|{current: Element}|string)} [liftAnchor] Where a
 *   lifting close lands when that is not the trigger (`animation="lifting"`
 *   in dialog mode, or `animation={{ open, close: "lifting" }}` in either
 *   mode, for a popup that opens the plain way and only lands on close: a
 *   popover's own exit is then the page's fade), read once the close is made
 *   (after `onClose`). A function is called with what the popup was open on
 *   (see `usePopupValue`).
 * @param {"box"|"scene"} [lift="box"] Dialog's own, under `animation="lifting"`:
 *   `"box"` for a card that extends (its top stays, the box uncovers the rest),
 *   `"scene"` for a thumbnail that is a band cut from the bigger view, as wide
 *   as it (each picture at the box's width, at the height the band was cut
 *   from — see Dialog's `lift`).
 * @param {string} [animationDuration] The popup's own (`--popup-animation-duration`).
 * @param {boolean} [dialogSizeFromAnchor] Dialog mode: the dialog is as wide
 *   as the trigger — its box as a floor (Dialog's own `sizeFromAnchor`) and
 *   as a ceiling, unless a `dialogMaxWidth` says otherwise. What keeps a card
 *   its own width once lifted out of the page (`animation="lifting"`, with
 *   `data-lift` on the card inside the popup): it moves, and nothing else
 *   about it changes. `dialogMaxWidth="var(--anchor-width)"` says the same
 *   ceiling by hand: the popup props are written on the dialog element, where
 *   that variable lives.
 * @param {boolean|"top"|"bottom"} [dockedOnSmallTouchScreen] Dialog mode,
 *   Dialog's own: on a small touch screen the dialog becomes a sheet docked
 *   full width to one edge — `true` or `"top"` the top edge, out of the
 *   virtual keyboard's way; `"bottom"` the bottom one, for a sheet that is
 *   read and tapped. Anywhere else it stays the centered box. Ignored in
 *   popover mode.
 * @param {"accepted"} [keyboardInBottomSheet] Dialog mode, Dialog's own: a
 *   `"bottom"` sheet holds a field on purpose, and the dev warning about it is
 *   silenced. Ignored in popover mode.
 * @param {"cancel"|"close"} [escapeEffect="cancel"] What Escape does to an open
 *   picker. "cancel" puts back the value the picker had at open, and a dialog
 *   picker with an explicit `id` (its opening being an entry of its own)
 *   also goes back in history — so anything written to the url while it was
 *   open (a route `stateSignal`, a search param) goes back with it. "close"
 *   makes Escape say what clicking outside says: keep what was chosen,
 *   close — a last resort, see
 *   docs/popup_open.md#escape-cancels-the-other-gestures-keep for why Escape
 *   should go on meaning cancel, and
 *   docs/popup_open.md#what-cancel-actually-undoes for what a cancel puts
 *   back.
 * @param {import("preact").RefObject<HTMLElement>|HTMLElement} [anchor] What
 *   the popup hangs off, when that is not the picker itself: a picker whose
 *   trigger is one piece of a bigger control (the chevron half of a split
 *   button) points at the whole control, so the popup lines up with it and is
 *   at least as wide as it.
 * @param {boolean} [standalone] - This picker answers for itself: it does not
 *   register with the control group around it, so what it holds never becomes
 *   part of that group's value and nothing that group does — distributing,
 *   resetting, validating — reaches it. For a door that only opens something,
 *   and for a picker that commits on its own inside a form.
 * @param {"close"|"cancel"|"capture"} [pressOutside="close"]
 *   What a press outside the popup does: close and keep ("close"), close and
 *   put back the value at open ("cancel"), or nothing at all ("capture"). The
 *   default is what gives a popup with no confirm button its way out that
 *   keeps — see the same section.
 * @param {"close"|"cancel"} [dragEffect="close"] What pushing the sheet back
 *   through the edge it rests on does (a dialog docked by
 *   `dockedOnSmallTouchScreen`, or placed flush on that edge): close and keep
 *   ("close"), or close and put back the value at open ("cancel"), as Escape
 *   does. With `pressOutside="cancel"` and a cross saying `--navi-cancel`, it
 *   makes a sheet whose own button is the only way out that keeps: everything
 *   else is putting the value back, and the action runs for nothing else.
 * @param {boolean} [backdrop=true] Whether anything is laid between the popup
 *   and the page at all. `false` lets a press outside both close the popup and
 *   reach whatever it landed on, in one gesture — for a picker opened over a
 *   page that stays as pressable as it looks (a plan, a map, a canvas), where a
 *   wall would spend the first press on dismissing. Honoured in every mode: a
 *   dialog with no wall is shown through the Popover API rather than
 *   `showModal()`, so a picker docked as a bottom sheet on a phone still
 *   leaves the plan behind it live. `false` by default under `mode="callout"`,
 *   a bubble that dims nothing; `true` there spends the press outside on
 *   closing it — the link under it not followed, the card under it not held —
 *   without a wall: the scroll a finger starts beside the bubble still
 *   scrolls. Not read inside a `<PopupGroup>`, whose wall it is.
 * @param {"auto"|"lift"|"discrete"|"invisible"} [backdropVariant="auto"] How
 *   visible the popup's backdrop is, independently of what a click outside
 *   does: `"auto"` is the paint `pressOutside` implies,
 *   `"lift"` the opaque blurred wall `animation="lifting"` brings, asked for
 *   without the movement, `"discrete"` a barely-there dim, `"invisible"` fully
 *   transparent — a wall that is not seen is still a wall, which is what
 *   `backdrop` above answers. For a picker that closes on an outside click
 *   without wanting to dim the page for it.
 * @param {string} [backdropColor] The wash the popup paints over what is
 *   behind, for this picker alone. See Dialog's own doc.
 * @param {string} [backdropFilter] What that wash does to the picture
 *   underneath (`"blur(4px)"`), independently of what a click outside does.
 *   See Dialog's own doc.
 * @param {number|string} [marginWithContainer] Minimum gap kept between the
 *   popup and the edges of what contains it (the viewport, or the picker's own
 *   positioned ancestor for `popupLayer="local"`). Caps the popup's size as
 *   well as its placement, so what an expanded dialog leaves visible around
 *   itself is set here. Defaults to `popoverSpacing` in popover mode, and to
 *   Dialog's own in dialog mode: `3appw` in the top layer, `3cqw` under
 *   `popupLayer="local"`, 0 for a dialog docked by
 *   `dockedOnSmallTouchScreen`.
 * @param {boolean|"last-resort"|"restore"} [popupAutoFocus="last-resort"] The
 *   popup's own `autoFocus` (see Popover's and Dialog's): where the keyboard
 *   goes when it opens. `autoFocus` on the picker itself is about its trigger.
 *   `false` leaves the keyboard to the field being typed in beside the picker,
 *   the press on the trigger included, and needs `mode="popover"`: a dialog,
 *   what a picker left to itself opens on a narrow screen, makes the page
 *   behind it inert, the field with it. See "A popup opening beside a field
 *   being typed in" in docs/autofocus.md. Not read by `mode="callout"`.
 * @param {string} [popupTestId] The `data-testid` of the popup element — the
 *   popover or dialog the children open in. A `data-testid` on the picker
 *   itself names the trigger (see docs/testid.md); this one is for a test that
 *   needs the popup's own box — its surface, its position, its backdrop — and
 *   not only what it holds, which a testid inside the children already names.
 *   Under `mode="callout"` it names the callout element — the control's own,
 *   shared with its constraint messages — while the children are shown in it.
 * @param {string} [popupAriaLabelledBy] The id(s) of what names the popup:
 *   `aria-labelledby` on the popup element, which is a dialog in either mode
 *   (the trigger says `aria-haspopup="dialog"`). `aria-label`/`aria-labelledby`
 *   on the picker itself name the trigger. Rarely needed: a `<Popup.Title>`
 *   in the children names the popup with nothing to wire, and without one
 *   the popup takes the trigger's own name — the picker's `aria-labelledby`,
 *   the label a picker that picks nothing draws, its `aria-label`, or the
 *   `<Label>`/`<label for>` pointing at it (one that has an id, and does not
 *   wrap the picker). A `mode="callout"` popup is read as its message.
 * @param {string} [popupAriaLabel] The same, as a string, for a popup whose
 *   title is not an element.
 * @param {string} [popupAriaDescribedBy] The id(s) of what describes the
 *   popup: `aria-describedby` on the popup element.
 * @param {string} [confirmTestId] `type="confirm"`, default body: the
 *   `data-testid` of the yes button; `cancelTestId` that of the no button.
 *   Both are elements navi builds, which a test may not name by class (see
 *   docs/testid.md).
 * @param {string} [cancelTestId]
 * @param {"always"|"idle"|"from-first-open"|"while-opened"} [mount] The popup's own
 *   (see Popup): when the children are built and thrown away. Left out, a
 *   picker told no value holds what the control they hold holds, and builds
 *   them as soon as that value is read: right away (`"always"`) when navi draws
 *   it (no `ui`, a `Picker.UI.*`, a component `ui`), when there is a clear
 *   cross, or when a form or group around the picker collects it; when an
 *   element `ui` calls `usePickerState()`. Read by nothing, it waits for the
 *   first open, like a picker told a value. A `picksNothing` picker (and so
 *   `type="confirm"`) never builds them early: its popup holds no value, there
 *   is nothing to read.
 */
// Assembled in pure expressions rather than written onto Picker afterwards
// (`Picker.Chip = PickerChip`): what createComponentResolver returns is an object
// a bundler cannot see through, so a property assigned to it later is a side
// effect it has to keep — and with it Picker, every UI and everything they
// import, in a bundle that never renders a picker. The annotations say these
// calls only create and return; an unused Picker then disappears whole.
export const Picker = /*#__PURE__*/ Object.assign(PickerResolved, {
  Chip: PickerChip,
  Clear: PickerClear,
  UI: PickerUI,
});
