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
import { buttonI18n, errorI18n } from "@jsenv/navi/src/text/navi_i18n.js";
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
      message: error === true ? errorI18n("error.unspecified") : error,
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
 * Without `children`, opens the browser's own picker for the given `type`.
 * With `children`, opens them in a popover on a large screen, a dialog on a
 * narrow one. The popup is a `dialog` named by a `<Popup.Title>` in the children,
 * and the trigger answers to `combobox`, or `button` under `picksNothing`.
 *
 * `type="confirm"` asks "are you sure?" before running its `action`, then its
 * `command`: the popup is the question, `ui` the trigger's label.
 *
 * @type {import("preact").FunctionComponent<{
 *   type?: "date" | "month" | "week" | "time" | "datetime" | "duration" | "color" | "file" | "text" | "object" | "array" | "confirm" | "navi_time" | "navi_minute" | "navi_number" | "navi_percentage",
 *   value?: any,
 *   defaultValue?: any,
 *   signal?: import("@preact/signals").Signal<any>,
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
 *   canSendWhileUnchanged?: boolean,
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
 *   ownSignals?: import("@preact/signals").Signal<any>[],
 *   accept?: string,
 *   multiple?: boolean,
 *   maxLines?: number | false,
 *   slotSpacing?: number | string,
 *   pressPadding?: number | string,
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
 *   closeByDrag?: boolean | Array<"top" | "right" | "bottom" | "left">,
 *   closeQuestion?: string | Element | { current: Element } | (() => string | Element | { current: Element } | undefined),
 *   closeOnFocusOut?: boolean,
 *   backdrop?: boolean,
 *   backdropVariant?: "auto" | "lift" | "discrete" | "invisible",
 *   backdropColor?: string,
 *   backdropFilter?: string,
 *   themeColor?: "auto" | string | false,
 *   ref?: import("preact").RefObject<HTMLElement>,
 *   [key: string]: any,
 * }>}
 * @param {any} [value] What the picker holds, held by you; `signal` binds it
 *   both ways, `defaultValue` is where it starts (docs/control_value.md).
 * @param {Function} [action] Runs with the value once the popup closes on an
 *   answer that changed, or at once for a change made on the closed trigger (the
 *   clear cross, a paste). Never on a cancel.
 * @param {string} [command] What the answer leads to (a page to go to, the menu
 *   around the picker closing). With an `action` it runs once that action
 *   succeeded, and not after a cancel or a close that sends nothing. Without one,
 *   it goes with each change made on the trigger.
 * @param {boolean} [canSendWhileUnchanged] Run `action` even when the choice
 *   pressed inside the popup is the value already held: for a value that may
 *   need to be sent again (a channel whose account came unlinked).
 * @param {boolean} [clearable] A cross in the right slot while there is a value.
 *   The variants without a slot place a `<Picker.Clear />` in their `ui`.
 * @param {string|import("preact").ComponentChildren} [clearConfirm] The question
 *   asked before the cross clears anything. Answering no leaves the value as it
 *   was. A cut (Ctrl+X) then copies without clearing.
 * @param {boolean} [standalone] The picker answers for itself: not part of the
 *   value, reset or validation of the form or group around it.
 * @param {boolean} [picksNothing] The popup holds no value for the picker: a menu
 *   of actions, or a door onto something to look at. The trigger is a button with
 *   a label, without chevron or cross, and the controls in the popup are their
 *   own. `type="confirm"` implies it. See docs/popup_open.md, "The trigger wears
 *   the wait".
 * @param {boolean} [readOnly] Nothing can be changed, but the picker still opens
 *   so the popup can be read, its controls read-only in turn. Without `children`
 *   the browser's own picker cannot be held read-only, so the press is refused.
 * @param {boolean} [openWhileReadOnly=true] `false` makes `readOnly` refuse the
 *   open too, for a popup with nothing to read (a form, a menu). A busy picker
 *   follows the same rule.
 * @param {boolean|string} [error] Something went wrong around this picker (its
 *   content failed to load). Shown as a callout on the trigger, open or closed.
 *   Once dismissed, only a new `error` value shows another one.
 * @param {string} [accept] `type="file"`: which files the chooser offers
 *   (`"image/*"`). The picker holds the File chosen, an array of them with
 *   `multiple`, and sends it as the choice is made. `capture` is the input's.
 * @param {import("preact").ComponentChildren | "default" | import("preact").ComponentType} [ui]
 *   What the trigger draws in place of the value's default rendering. It replaces
 *   `placeholder` too, so it must say on its own that the picker is empty.
 *   `"default"` draws nothing in the slot.
 *   - As a component (`ui={MyCard}`) it receives `value`, `loading` and
 *     `interactive`; as an element (`ui={<MyCard game={game} />}`) it reads them
 *     with `usePickerState()`. The value is the answer just given, put back if the
 *     action fails (`resetOnError`).
 *   - Something interactive inside it takes its press back with
 *     `selfInteractions` (`data-self-interactions` on a plain element).
 *   - A string is written on the control line, like a Button's label. Other
 *     drawings are written on the page's line; under `variant="text"` the dotted
 *     underline reaches words only, not a flex box or an icon.
 *   - The icons and default drawings navi uses are on `Picker.UI`
 *     (`Picker.UI.CalendarSvg`, `Picker.UI.Date`…).
 * @param {"icon"|"circle"|"headless"|"discrete"|"button"|"border"|"discrete-border"|"text"|"bare"|"picker"} [variant]
 *   How the trigger is drawn; left out, a field with a chevron.
 *   - `"button"`, `"border"`, `"discrete-border"`: a Button's looks, no chevron.
 *     `"button"` is the default of `type="confirm"`.
 *   - `"discrete"`: no frame at rest, a wash on hover.
 *   - `"icon"`: one icon and no surface, the default of `mode="callout"`;
 *     `"circle"` (callout only) draws its status icon round.
 *   - `"text"`: a word in a sentence, underlined with dots.
 *   - `"bare"`: the trigger is the `ui` and measures exactly its box: no padding,
 *     no frame, no slot. A drawing with rounded corners says `borderRadius` on
 *     the picker too, for the focus ring.
 *   - `"headless"`: draws nothing and stretches over its positioned parent, for a
 *     picker placed inside the element that opens it.
 *   - `"picker"`: the field again, for a confirm or callout picker.
 * @param {boolean} [icon] The trigger is one icon (the `ui`, else the chevron),
 *   sized like a `<Button icon>`. It combines with `variant`, which still paints
 *   around it.
 * @param {boolean} [cta] A call to action: filled with the accent.
 * @param {number|false} [maxLines=1] How many lines the value may take before it
 *   is cut with an ellipsis; `false` clamps nothing. Ignored under
 *   `variant="text"` and `"bare"`: put `maxLines` on a `Text` in the `ui`.
 * @param {import("preact").ComponentChildren} [rightSlotIcon] An icon in place of
 *   the chevron, drawn `aria-hidden`. Pick one that still says the picker opens.
 * @param {number|string} [rightSlotIconSize="inherit"] How big the chevron, the
 *   icon or the cross is drawn.
 * @param {import("preact").ComponentChildren} [rightSlot] The same place, rendered
 *   as-is, for something interactive. `null` removes the slot and its gutter.
 * @param {number|string} [slotSpacing] Gap between the slot and the picker's edge.
 *   Half the horizontal padding by default.
 * @param {"end"|"start"|"hang-end"} [chevron] `variant="bare"` only: draws the
 *   chevron (or `rightSlotIcon`) after the drawing, before it, or after it and out
 *   of the flow, in the margin, so a drawing filling its line keeps its width.
 *   `--picker-chevron-hang: 0`, from a container query, brings it back into the
 *   line. Its colour is `--picker-icon-color`.
 * @param {number|string} [pressPadding] How far past the picker's box a press
 *   still opens it, for a `ui` painting outside its own box. It takes the presses
 *   aimed at what is next to it. Also `pressPaddingX`/`Y` and
 *   `pressPaddingTop`/`Right`/`Bottom`/`Left`.
 * @param {"custom"} [loadingOutline] `"custom"`: the picker draws no loading
 *   outline, someone else does (the `ui`, from `loading`, or a card around two
 *   nested pickers sharing one run). It is still busy and still shows the error.
 * @param {number} [loadingOutlineInset=-2] Where that outline runs, in px from the
 *   picker's box, negative being outside. Move it clear of a card's own border.
 * @param {"press"|"longpress"|"contextmenu"|string|string[]} [openOn="press"] What
 *   opens the popup: the press, or any interaction navi detects
 *   (docs/interactions.md). `["longpress", "contextmenu"]` is the hold on a phone
 *   and the right click at a desk. The press is then free for what the `ui` holds
 *   (a link, a button). The keyboard still opens it. A `readOnly` picker refuses
 *   a gesture, whatever `openWhileReadOnly` says.
 * @param {string} [id] Give one to a picker whose popup leads somewhere: coming
 *   back finds it open, and in dialog mode the opening is a history entry that
 *   Back closes. A generated id does neither.
 * @param {import("@preact/signals").Signal<any>} [openSignal] Holds whether the
 *   popup is open, both ways (`signal` being the picker's value). Bound to a
 *   search param, it reopens an item from the address. See docs/popup_open.md,
 *   "When the app holds the open state".
 * @param {any} [openValue] What `openSignal` holds while this picker is open, for
 *   several pickers sharing one signal. Closing writes `undefined`.
 * @param {import("@preact/signals").Signal<any>[]} [ownSignals] State that means
 *   nothing once the popup is closed: every close writes `undefined` into them.
 * @param {(openEvent: CustomEvent) => void} [onOpen] The popup opened, whatever
 *   asked for it. To know the user validated, use `action`.
 * @param {(closeEvent: CustomEvent) => void} [onClose] The popup closed;
 *   `closeEvent.detail.isCancel` tells a cancel from a close that keeps. The
 *   picker's value has already settled.
 * @param {"cancel"|"close"} [escapeEffect="cancel"] What Escape does: put back the
 *   value at open, or keep what was chosen. `"close"` is a last resort
 *   (docs/popup_open.md#escape-cancels-the-other-gestures-keep). For what a
 *   cancel undoes, see docs/popup_open.md#what-cancel-actually-undoes.
 * @param {"close"|"cancel"|"capture"} [pressOutside="close"] What a press outside
 *   does: close and keep, close and put back the value at open, or nothing.
 * @param {"close"|"cancel"} [dragEffect="close"] The same choice for a sheet
 *   pushed back through the edge it is docked to.
 * @param {boolean} [closeByDrag] Whether the popup can be pushed back through its
 *   edge: each mode's own default (see Popup).
 * @param {string|Element|{current: Element}|(() => string|Element|{current: Element}|undefined)} [closeQuestion]
 *   A popup asked before a close that keeps, for a draft in the popup
 *   (docs/popup_open.md).
 * @param {boolean} [closeOnFocusOut=false] Popover mode: cancel when the focus
 *   leaves the picker and its popup.
 * @param {"always"|"idle"|"from-first-open"|"while-opened"} [mount] When the
 *   popup's children are built (see Popup). By default at the first open, or
 *   earlier when the picker was told no value and something reads it: the value is
 *   then the one of the control in the popup.
 * @param {"popover"|"dialog"|"callout"} [mode] What the children open in. Left out,
 *   a popover on a large screen and a dialog on a narrow one (always a popover for
 *   `type="confirm"`). `"callout"` is a tooltip that opens on a press: a speech
 *   bubble with a status icon and an arrow on the trigger. It is `standalone`.
 * @param {string} [positionArea] Where the popup goes: around the trigger in
 *   popover mode (`"bottom-start"` by default, flipped when there is no room), in
 *   the viewport in dialog mode (`"center"`). Same grammar as Popover and Dialog.
 * @param {"nearby"|"overlay"} [popoverMode="nearby"] `"overlay"` lays the popover
 *   over the trigger.
 * @param {number|string} [popoverSpacing] Gap between the popover and the trigger,
 *   and by default the edges of its container: a number of px, a spacing word, or a
 *   length such as `"3appw"`. 5 by default, 0 under `popoverMode="overlay"`.
 * @param {number|string} [marginWithContainer] Minimum gap between the popup and
 *   the edges of what contains it, which also caps its size. Defaults to
 *   `popoverSpacing`, or to Dialog's own.
 * @param {boolean} [popupWidthFitContent] Lets a popover be narrower than its
 *   trigger. Dialogs never take the trigger's width.
 * @param {number|string} [popoverMaxHeight=300] Cap on the popover's height.
 * @param {number|string} [dialogMinWidth] Floor on the dialog's width;
 *   `dialogMinHeight` on its height.
 * @param {number|string} [dialogMaxWidth] Ceiling on the dialog's width, which
 *   `dialogExpand`/`dialogExpandX` grow up to; `dialogMaxHeight` on its height. A
 *   docked sheet ignores it.
 * @param {boolean} [dialogSizeFromAnchor] The dialog is as wide as the trigger: a
 *   card keeping its width once lifted.
 * @param {boolean|"top"|"bottom"} [dockedOnSmallTouchScreen] On a small touch
 *   screen the dialog is a sheet docked to the top edge (`true`, clear of the
 *   virtual keyboard) or the bottom one. Ignored by a popover.
 * @param {"accepted"} [keyboardInBottomSheet] Silences the dev warning about a
 *   `"bottom"` sheet holding a field.
 * @param {string} [popupBackgroundColor] The popup's surface, never taken from the
 *   trigger's `backgroundColor`. Also `popupBoxShadow` (`"none"` for a card that
 *   draws its own edges) and `popupBorderRadius` (the trigger's by default, unless
 *   that is a pill).
 * @param {boolean|"auto"|"fading"|"scaling"|"sliding"|"lifting"|`slide-from-${string}`} [animation]
 *   The popup's own (see Popover/Dialog). `"lifting"` morphs the trigger into the
 *   `data-lift` element of the popup, and back on close, behind an opaque blurred
 *   backdrop (docs/popup_lift.md). `{ open, close: "lifting" }` lifts the close
 *   alone. `animationDuration` sets the pace.
 * @param {"box"|"scene"} [lift="box"] Under `"lifting"`: `"box"` for a card that
 *   extends, `"scene"` for a thumbnail cut from the bigger view.
 * @param {Element|{current: Element}|string|((popupValue: any) => Element|{current: Element}|string)} [liftAnchor]
 *   Where a lifting close lands when that is not the trigger, read after `onClose`.
 *   A function receives what the popup was open on.
 * @param {boolean} [backdrop=true] `false` lays nothing between the popup and the
 *   page: a press outside closes the popup and reaches what it landed on. `false`
 *   by default under `mode="callout"`. Not read inside a `<PopupGroup>`, whose wall
 *   it is.
 * @param {"auto"|"lift"|"discrete"|"invisible"} [backdropVariant="auto"] How visible
 *   the backdrop is, whatever a press outside does; `backdropColor` and
 *   `backdropFilter` set its paint (docs/popup_backdrop.md).
 * @param {"auto"|string|false} [themeColor] The colour the browser paints above the
 *   page while the popup is open (see Dialog).
 * @param {import("preact").RefObject<HTMLElement>|HTMLElement} [anchor] What the
 *   popup hangs off when that is not the picker: the whole control its trigger is a
 *   piece of.
 * @param {boolean|"last-resort"|"restore"} [popupAutoFocus="last-resort"] Where the
 *   keyboard goes at open (`autoFocus` is about the trigger). `false` leaves it to
 *   the field typed in beside the picker, and needs `mode="popover"`: a dialog
 *   makes that field inert. See docs/autofocus.md.
 * @param {string} [popupTestId] `data-testid` of the popup element (a `data-testid`
 *   names the trigger).
 * @param {string} [popupAriaLabelledBy] What names the popup, with `popupAriaLabel`
 *   and `popupAriaDescribedBy`. Rarely needed: a `<Popup.Title>` in the children
 *   names it, else the trigger's own name does.
 * @param {"info"|"warning"|"error"|"success"|"none"} [calloutStatus]
 *   `mode="callout"`: its border, its icon, and whether a press outside closes it
 *   (an "error" stays). "info" by default, "none" under `variant="text"`.
 * @param {boolean} [calloutIcon] `mode="callout"`: whether the callout shows its
 *   status icon. Yes by default, no under `variant="text"`.
 * @param {boolean} [calloutCloseButton=true] `mode="callout"`: whether the callout
 *   has a cross.
 * @param {boolean|number} [calloutCloseByScroll=false] `mode="callout"`: close it
 *   once the page has scrolled under it, a number being that many px.
 * @param {import("preact").ComponentChildren} [message] `type="confirm"`: the
 *   question, "are you sure?" by default. To draw the whole popup, pass `children`: yes is then what
 *   carries `--navi-confirm`, no what closes (`--navi-cancel`).
 * @param {import("preact").ComponentChildren} [confirmLabel] `type="confirm"`:
 *   the yes button; `cancelLabel` the no button.
 * @param {"confirm"|"cancel"|"none"} [focusOnOpen="confirm"] `type="confirm"`:
 *   which button the keyboard lands on. `"cancel"` before something that cannot be undone.
 * @param {string} [confirmTestId] `type="confirm"`: `data-testid` of the yes
 *   button; `cancelTestId` of the no button.
 * @param {(confirmEvent: CustomEvent) => void} [onConfirm] The popup closed on a
 *   `--navi-confirm`. A picker of any type may listen.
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
