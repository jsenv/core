/**
 * A value one steps through, one press at a time: what is chosen sits between
 * the way back and the way on, and the two of them are the whole control.
 *
 * `Spin` knows nothing about what it steps through. It is handed how to move
 * one step (`valueAtStep`), how to tell two values apart (`compareValues`) and
 * what to write for one (`renderValue`); everything else — the frame, the two
 * ways out, the ends one cannot go past, the value a form carries — is the
 * same whatever the value is. `DaySpin` and `NumberSpin` at the bottom are two
 * of those answers, and a caller can write a third.
 *
 * The middle is one of two things, and that is the only real fork here:
 *
 * - a value one PICKS (`DaySpin`): a headless picker holds it, pressing the
 *   middle opens it, and the three slides of a looping container show the one
 *   before, this one and the one after — a window over a row with no end.
 * - a value one TYPES (`editable`, `NumberSpin`): the middle IS the field.
 *   Nothing travels — one cannot slide what is being typed into — and the
 *   arrows step the value where the caret already is.
 *
 * A picker, so it lives here: what one presses in the middle IS a picker, and
 * the stepping is a way of showing it. It is headless and behind the three
 * slides — there is one value being chosen, so there is one picker for it.
 *
 * Two things take the keyboard and no more: the middle (the container in the
 * picking case, the field in the typing one) and nothing else — the chevrons
 * refuse it on purpose, which is what keeps the focus where the travel happens
 * instead of moving it into a slide that is about to leave.
 */

import { dispatchCustomEvent } from "@jsenv/dom";
import { createContext } from "preact";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";

import { Box } from "@jsenv/navi/src/box/box.jsx";
import {
  ChevronDownSvg,
  ChevronLeftSvg,
  ChevronRightSvg,
  ChevronUpSvg,
} from "@jsenv/navi/src/graphic/icons/chevron_stroke_svg.jsx";
import {
  Slide,
  SlideContainer,
} from "@jsenv/navi/src/layout/slide_container.jsx";
import { LoadingOutline } from "@jsenv/navi/src/graphic/loading/loading_outline.jsx";
import { Icon, Text } from "@jsenv/navi/src/text/text.jsx";
import { constraintI18n, spinI18n } from "@jsenv/navi/src/text/navi_i18n.js";
import { Time } from "@jsenv/navi/src/text/time.jsx";
import { todaySignal } from "@jsenv/navi/src/utils/clock.js";
import { useAutoFocus } from "@jsenv/navi/src/utils/focus/use_auto_focus.js";
import { triggerNaviCommand } from "../commands.js";
import { findControlHost } from "../control_dom.js";
import {
  DisabledContext,
  isControlOnlyProp,
  LoadingContext,
  ReadOnlyContext,
} from "../control_context.js";
import {
  ControlgroupChildrenWrapper,
  useControlUIState,
  useControlgroupProps,
} from "../control_hooks.jsx";
import { Input } from "../input/input.jsx";
import { useInputGroup } from "../input/use_input_group.js";
import { openCallout } from "../rules/callout/callout.js";
import { dispatchRequestInteraction } from "../rules/control_interaction.js";
import { getConstraintMessage } from "../rules/constraint_message.js";
import {
  MAX_CONSTRAINT,
  MIN_CONSTRAINT,
} from "../rules/validation/standard_constraints.js";
import {
  dispatchRequestSetUIState,
  getUIStateFromElement,
} from "../ui_state_dom.js";
import { Picker } from "./picker.jsx";
import { useGeneratedId } from "../../utils/use_generated_id.js";

const css = /* css */ `
  @layer navi {
    .navi_picker_spin {
      /* A picker one steps through is still a picker: what themes every picker
         padding themes this one too. */
      --picker-spin-padding-x-default: var(--navi-picker-padding-x-default);
      --picker-spin-padding-y-default: var(--navi-picker-padding-y-default);
    }
    /* Written in what it is written with, for a value one TYPES: a field is as
       wide as the digits in it and no wider, so the room around them has to
       come from here — and the two chevrons, which take the same, are then big
       enough to be aimed at with a finger. Said as a default, so a padding prop
       still wins. */
    .navi_picker_spin:has(> .navi_picker_spin_middle > .navi_input) {
      --picker-spin-padding-x-default: 0.6em;
      --picker-spin-padding-y-default: 0.25em;
    }
  }

  .navi_picker_spin {
    /* The padding is written on what is inside the box rather than on the box
       — the value takes all four sides, the two chevrons only the vertical ones
       — so the four sides are resolved once here, in the side-then-axis-then
       -shorthand order a Box resolves them in. What writes them: the padding
       props, through PICKER_SPIN_STYLE_CSS_VARS below. */
    --x-picker-spin-padding-top: var(
      --picker-spin-padding-top,
      var(
        --picker-spin-padding-y,
        var(--picker-spin-padding, var(--picker-spin-padding-y-default))
      )
    );
    --x-picker-spin-padding-right: var(
      --picker-spin-padding-right,
      var(
        --picker-spin-padding-x,
        var(--picker-spin-padding, var(--picker-spin-padding-x-default))
      )
    );
    --x-picker-spin-padding-bottom: var(
      --picker-spin-padding-bottom,
      var(
        --picker-spin-padding-y,
        var(--picker-spin-padding, var(--picker-spin-padding-y-default))
      )
    );
    --x-picker-spin-padding-left: var(
      --picker-spin-padding-left,
      var(
        --picker-spin-padding-x,
        var(--picker-spin-padding, var(--picker-spin-padding-x-default))
      )
    );
    /* What the loading outline is drawn around. */
    position: relative;
    /* Written in the control font, like the picker it wraps: the value and its
       two chevrons are a control, not running text. */
    font-size: var(--navi-control-font-size);
    font-family: var(--navi-control-font-family, inherit);
    /* Framed like every other control (see navi_css_vars.js): what one steps
       through is a value one edits, and a box around it is what says so. Said
       as CSS rather than as defaults on the Box, so borderWidth="0" or a radius
       of one's own still wins — an inline style beats a stylesheet. */
    border: var(--navi-control-border-width) solid
      var(--navi-control-border-color);
    /* Squared from the outside, corner by corner: a spin is not always the
       member a Group joins — it can arrive wrapped — so the ask travels down
       as inherited custom properties rather than as a radius landing on this
       element. The chevrons take these corners back by inherit (see below), so
       they follow. */
    border-top-left-radius: var(
      --x-corner-top-left-radius,
      var(--navi-control-border-radius)
    );
    border-top-right-radius: var(
      --x-corner-top-right-radius,
      var(--navi-control-border-radius)
    );
    border-bottom-right-radius: var(
      --x-corner-bottom-right-radius,
      var(--navi-control-border-radius)
    );
    border-bottom-left-radius: var(
      --x-corner-bottom-left-radius,
      var(--navi-control-border-radius)
    );
    outline-width: var(--navi-focus-outline-width);
    /* Just outside the border, never on it: the ring belongs to the whole
       control — the two chevrons included, since pressing one lands the
       keyboard here (see navi-focus-delegate below). */
    outline-color: var(--navi-focus-outline-color);
    outline-offset: 0px;
  }
  /* The middle holds the keyboard, and this box wears its ring: whatever is in
     there fills it, so a ring of its own would be drawn a pixel inside this
     border and two rings that close together read as a mistake. Same offer a
     dialog and a popover answer (data-focus-outline-delegate, see
     slide_container.jsx), and the same reply — the delegate stands down; a
     field says it with an outline of zero width instead (see Spin's own
     outlineWidth below).
     Said on this box too (the first selector): nothing focuses it for real —
     it is the middle that takes the keyboard — but it is where the ring is
     drawn, so a demo can hold it there and show what it looks like. */
  .navi_picker_spin[data-focus-visible],
  .navi_picker_spin:has([data-focus-outline-delegate][data-focus-visible]),
  .navi_picker_spin:has(.navi_input[data-focus-visible]) {
    outline-style: solid;
  }
  .navi_picker_spin [data-focus-outline-delegate] {
    --navi-focus-outline-style: none;
  }
  /* Same fading every navi control does when it is not to be touched (the
     border first, the words too once it is out of service): what is inside is
     three pieces of ours, so the box says it for all of them. */
  .navi_picker_spin[data-readonly] {
    border-color: color-mix(
      in srgb,
      var(--navi-control-border-color) 45%,
      transparent
    );

    [data-slide] {
      color: color-mix(in srgb, currentColor 60%, transparent);
    }
  }
  .navi_picker_spin[data-disabled] {
    color: color-mix(in srgb, currentColor 40%, transparent);
    border-color: color-mix(
      in srgb,
      var(--navi-control-border-color) 30%,
      transparent
    );
  }
  /* The middle, as a box of its own: the headless picker draws nothing and
     covers whatever is positioned around it, and THAT box is where the browser
     opens its calendar. Around the whole control it would open under a chevron;
     around the value it opens under the value one pressed. */
  .navi_picker_spin_middle {
    /* The ask stops here: the frame is the spin's box, and the picker or the
       field standing in the middle of it is behind that frame, not at a seam. */
    --x-corner-top-left-radius: initial;
    --x-corner-top-right-radius: initial;
    --x-corner-bottom-right-radius: initial;
    --x-corner-bottom-left-radius: initial;

    position: relative;
    display: flex;
    min-width: 0;
    flex: 1 1 0;
  }
  /* The hidden picker, centred and no wider than it needs to be: the browser
     opens its calendar from the box the input occupies, and it chooses which
     corner. Over the whole middle that choice is a coin toss between one end
     and the other; over a narrow box in the middle, whichever corner it picks
     is under the value one pressed. */
  .navi_picker_spin_middle > .navi_picker {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: min(100%, var(--picker-spin-picker-width, 12ch));
    translate: -50% 0;
  }
  /* A middle one types into is the field itself: it takes the whole room
     between the chevrons rather than sitting in the centre of it, so the
     caret is where the value is and a click anywhere in the middle lands in
     the field. */
  .navi_picker_spin_middle > .navi_input {
    min-width: 0;
    flex: 1 1 auto;
  }
  /* The same room around a value one TYPES as around one one picks (the
     [data-slide] rule below writes it there): without it the column is as
     narrow as the two digits in it, and a number pressed against both sides
     reads as a field too small for what it holds. Handed to the field as its
     own padding rather than kept by the middle: the field then IS the column —
     it fills it, and a click anywhere in it lands on the caret. */
  .navi_picker_spin_middle > .navi_input {
    --padding-right: var(--x-picker-spin-padding-right);
    --padding-left: var(--x-picker-spin-padding-left);
  }
  /* Where the padding lands: all four sides on the value, the two vertical
     ones on the chevrons below — the same number above and below is what makes
     the three one line rather than three boxes, while sideways it is the room
     between the value and the chevron it would otherwise touch. Not on the box
     itself: that would push the chevrons off the corners they are rounded by.

     Centred, always: the middle holds three values of three different lengths,
     and a value that starts where the last one ended reads as a jump. */
  .navi_picker_spin [data-slide] {
    padding-top: var(--x-picker-spin-padding-top);
    padding-right: var(--x-picker-spin-padding-right);
    padding-bottom: var(--x-picker-spin-padding-bottom);
    padding-left: var(--x-picker-spin-padding-left);
    text-align: center;
    overflow: hidden;
  }
  /* The middle opens the picker, so it says so under the pointer — and stops
     saying it the moment pressing it would only get an answer about why not. */
  .navi_picker_spin [data-slide-container] {
    cursor: pointer;
  }
  .navi_picker_spin[data-readonly] [data-slide-container],
  .navi_picker_spin[data-disabled] [data-slide-container] {
    cursor: default;
  }
  /* Kept inside its own slide: the three values share one cell, so anything
     sticking out would be written across the two beside it. A value too long
     for the box simply wraps — the box grows, and the words are all there; say
     maxLines to cut it instead, which the text itself knows how to do. */
  .navi_picker_spin [data-slide] > * {
    max-width: 100%;
    overflow: hidden;
  }
  /* As tall as one line of what it steps through — not half the box: what one
     presses is a chevron. Its height is its own, rather than the middle's, so a
     value that wraps does not turn the two into towers; the font is the one
     around it, so "one line" means the same on both sides. */
  .navi_picker_spin > .navi_picker_spin_way_out {
    box-sizing: border-box;
    height: calc(
      1lh + var(--x-picker-spin-padding-top) +
        var(--x-picker-spin-padding-bottom)
    );
    padding-top: var(--x-picker-spin-padding-top);
    padding-bottom: var(--x-picker-spin-padding-bottom);
    color: inherit;
    background: none;
    border: none;
    /* Square by default, and rounded back only where the box is rounded (see
       below): the corners that give onto the value have nothing to follow, and
       a radius there would show as a notch in the pressed background. */
    border-radius: 0;
    cursor: pointer;
    /* Pressed with a finger as readily as with a mouse: no double-tap zoom to
       wait for between two presses, and no word of the value getting selected
       under the finger of someone holding one down. */
    touch-action: manipulation;
    user-select: none;
    -webkit-user-select: none;
  }
  /* Said as data-hover rather than :hover: a touch browser synthesizes the
     enter and never the leave, so a CSS :hover would stay grey under the last
     chevron pressed until something else was touched. What tracks it (see
     pseudo_styles.js) knows there is no hover on such a device and simply does
     not set the attribute. */
  .navi_picker_spin > .navi_picker_spin_way_out[data-hover] {
    background: color-mix(in srgb, currentColor 8%, transparent);
  }
  /* Nothing that way: still there, still pressable — pressing it is how one
     learns why (see WayOut's own callout). */
  .navi_picker_spin > .navi_picker_spin_way_out[data-unavailable] {
    color: color-mix(in srgb, currentColor 35%, transparent);
  }
  /* …unless the spin says an end by leaving its chevron out
     (wayOutAtEnd="hidden"): the room is kept, so the value does not move, and
     a hidden box takes neither the pointer nor a place in what is read out. */
  .navi_picker_spin[data-way-out-at-end="hidden"]
    > .navi_picker_spin_way_out[data-at-end] {
    visibility: hidden;
  }
  .navi_picker_spin[data-readonly] > .navi_picker_spin_way_out,
  .navi_picker_spin[data-disabled] > .navi_picker_spin_way_out {
    cursor: default;
  }
  /* Square beside the value, full width above and below it: a way out is as
     wide as what it steps through when it sits across it. */
  .navi_picker_spin:not([data-vertical]) > .navi_picker_spin_way_out {
    aspect-ratio: 1;
    justify-content: center;
  }
  /* Standing up, a chevron takes the whole width and whatever height is left
     over: a box taller than the three pieces in it (a height of its own, room
     asked for around the value) would otherwise leave a strip of nothing
     between the chevron and the border, and one pressing what looks like the
     bottom of the box would hit nothing. */
  .navi_picker_spin[data-vertical] > .navi_picker_spin_way_out {
    width: 100%;
    height: auto;
    min-height: calc(
      1lh + var(--x-picker-spin-padding-top) +
        var(--x-picker-spin-padding-bottom)
    );
    flex: 1 0 auto;
    justify-content: center;
  }
  /* The corners of the box belong to what sits in them: a chevron in the corner
     of a rounded spin is rounded there too, and nowhere else — the two corners
     it does not own stay at the 0 above. Said with inherit rather than clipped
     away with overflow, which would cut the focus ring of the very button it
     rounds.
     Which chevron is which is asked of the chevron itself (data-way-out) rather
     than of its place among its siblings: the loading outline is a <span> too
     and it is written first, so :first-of-type named IT and the chevron at the
     start went unrounded. */
  .navi_picker_spin:not([data-vertical])
    > .navi_picker_spin_way_out[data-way-out="start"] {
    border-start-start-radius: inherit;
    border-end-start-radius: inherit;
  }
  .navi_picker_spin:not([data-vertical])
    > .navi_picker_spin_way_out[data-way-out="end"] {
    border-start-end-radius: inherit;
    border-end-end-radius: inherit;
  }
  .navi_picker_spin[data-vertical]
    > .navi_picker_spin_way_out[data-way-out="start"] {
    border-start-start-radius: inherit;
    border-start-end-radius: inherit;
  }
  .navi_picker_spin[data-vertical]
    > .navi_picker_spin_way_out[data-way-out="end"] {
    border-end-end-radius: inherit;
    border-end-start-radius: inherit;
  }

  /* ── SpinGroup ─────────────────────────────────────────────────────────────
     Several spins read as one value: an hour is "7h30", not a 7 next to a 30.
     So the frame goes around the group, the spins inside give theirs up, and
     what sits between them (an "h", a ":") is inside the frame with them. */
  .navi_spin_group {
    /* What the loading outline is drawn around. */
    position: relative;
    display: inline-flex;
    align-items: center;
    font-size: var(--navi-control-font-size);
    font-family: var(--navi-control-font-family, inherit);
    border: var(--navi-control-border-width) solid
      var(--navi-control-border-color);
    /* Squared from the outside, corner by corner (see .navi_picker_spin
       above): the group is the member a Group joins, and it can arrive
       wrapped. The spins inside give their radius up and take the corners of
       this one back through inherit, so they follow. */
    border-top-left-radius: var(
      --x-corner-top-left-radius,
      var(--navi-control-border-radius)
    );
    border-top-right-radius: var(
      --x-corner-top-right-radius,
      var(--navi-control-border-radius)
    );
    border-bottom-right-radius: var(
      --x-corner-bottom-right-radius,
      var(--navi-control-border-radius)
    );
    border-bottom-left-radius: var(
      --x-corner-bottom-left-radius,
      var(--navi-control-border-radius)
    );
    outline-width: var(--navi-focus-outline-width);
    outline-color: var(--navi-focus-outline-color);
    outline-offset: 0px;
  }
  /* A value one PICKS has nowhere of its own to wear a ring — its middle is a
     container that hands the ring over (data-focus-outline-delegate) — so the
     group wears it for that spin. A value one TYPES keeps its own, on the
     field: the spins in a group are edited one at a time, and the ring is what
     says which one the keyboard is in. */
  .navi_spin_group[data-focus-visible],
  .navi_spin_group:has([data-focus-outline-delegate][data-focus-visible]) {
    outline-style: solid;
  }
  .navi_spin_group .navi_picker_spin {
    border: none;
    border-radius: 0;
  }
  /* The corners of the group belong to the spins sitting in them, and through
     them to their chevrons, which are rounded by whatever their spin is. */
  .navi_spin_group > .navi_picker_spin:first-child {
    border-start-start-radius: inherit;
    border-end-start-radius: inherit;
  }
  .navi_spin_group > .navi_picker_spin:last-child {
    border-start-end-radius: inherit;
    border-end-end-radius: inherit;
  }
  .navi_spin_group .navi_picker_spin[data-focus-visible],
  .navi_spin_group
    .navi_picker_spin:has([data-focus-outline-delegate][data-focus-visible]),
  .navi_spin_group .navi_picker_spin:has(.navi_input[data-focus-visible]) {
    outline-style: none;
  }
  /* Fading the frame is the group's to do, since the frame is the group's. */
  .navi_spin_group[data-readonly],
  .navi_spin_group[data-loading] {
    border-color: color-mix(
      in srgb,
      var(--navi-control-border-color) 45%,
      transparent
    );
  }
  .navi_spin_group[data-disabled] {
    color: color-mix(in srgb, currentColor 40%, transparent);
    border-color: color-mix(
      in srgb,
      var(--navi-control-border-color) 30%,
      transparent
    );
  }
  /* As tall as the spins beside it, so what it says lands on their line. */
  .navi_spin_group_separator {
    display: flex;
    align-items: center;
    align-self: stretch;
    justify-content: center;
    color: inherit;
    white-space: nowrap;
    user-select: none;
  }
  /* The "h" fades with the values it sits between: it is one control, and a
     word left black beside two grey numbers reads as half a control out of
     service. Same mixes as the spins' own (see above). */
  .navi_spin_group[data-readonly] .navi_spin_group_separator,
  .navi_spin_group[data-loading] .navi_spin_group_separator {
    color: color-mix(in srgb, currentColor 60%, transparent);
  }
  .navi_spin_group[data-disabled] .navi_spin_group_separator {
    color: color-mix(in srgb, currentColor 40%, transparent);
  }
`;

// No travel waiting to be played. One array rather than a new one per render,
// so "nothing pending" compares equal to itself.
const TRAVELS_NONE = [];

/**
 * @type {import("preact").FunctionComponent<{
 *   value?: any,
 *   defaultValue?: any,
 *   signal?: import("@preact/signals").Signal<any>,
 *   name?: string,
 *   standalone?: boolean,
 *   min?: any,
 *   max?: any,
 *   minMessage?: any,
 *   maxMessage?: any,
 *   step?: number,
 *   type?: string,
 *   editable?: boolean,
 *   growsUpward?: boolean,
 *   fallbackValue?: any,
 *   options?: any[],
 *   loop?: boolean,
 *   valueAtStep?: (value: any, count: number) => any,
 *   compareValues?: (a: any, b: any) => number,
 *   wayOutAtEnd?: "muted" | "hidden",
 *   renderValue?: (value: any, context: { maxLines?: number }) => import("preact").ComponentChildren,
 *   controlProps?: object,
 *   duration?: number,
 *   vertical?: boolean,
 *   previousLabel?: string,
 *   nextLabel?: string,
 *   previousTestId?: string,
 *   nextTestId?: string,
 *   [key: string]: any,
 * }>}
 * @param {string} [previousTestId] The `data-testid` of the way out to the
 *   previous value, which navi builds and the caller has no other way to name.
 *   `nextTestId` is its twin.
 * @param {any} [value] The value shown. Held from above: `uiAction` says when
 *   it should move. Say `signal` for a two-way binding instead, or
 *   `defaultValue` to let the spin hold the value itself.
 * @param {(value: any, count: number) => any} [valueAtStep] What is `count`
 *   steps away from `value` — the whole of what a spin has to know about what
 *   it steps through. Called with -1 and +1 (times `step`) for the two ways
 *   out. `undefined` says there is nothing that way: the chevron is refused
 *   like one at `max`.
 * @param {any[]} [options] The values one steps through, in order — three
 *   ways to frame a picture, the sizes a shirt comes in. Says `valueAtStep`
 *   and `compareValues` (a value's place in the list), and the two ends are
 *   the first and the last. Values are told apart with `===`.
 * @param {boolean} [loop] With `options`: the list goes round, the step after
 *   the last value is the first.
 * @param {(a: any, b: any) => number} [compareValues] Which of two values comes
 *   first, the way a sort comparator answers. Only `min`/`max` need it, and the
 *   default compares them as they compare with `<` — which is what an ISO date
 *   wants and what a number does not.
 * @param {"muted"|"hidden"} [wayOutAtEnd="muted"] What the chevron at an end
 *   becomes. "muted" draws it pale and keeps it pressable, to say why nothing
 *   happens; "hidden" leaves it out, its room kept — for a short list where a
 *   pale chevron would still read as a way to go.
 * @param {any} [fallbackValue] What is shown when nobody said anything. The
 *   first of `options` when there are some; `DaySpin` and `NumberSpin` have
 *   theirs. Without one, a spin holding nothing shows nothing, and both ways out
 *   lead nowhere until a value arrives.
 * @param {string} [type="text"] What kind of value it is, handed to the control
 *   holding it — a picker's `type` ("date", "time"…) or an input's.
 * @param {boolean} [editable] The middle is typed into rather than pressed:
 *   the field IS the middle, and nothing travels. Without it the value is
 *   picked — a headless picker behind three slides that travel one step at a
 *   press.
 * @param {object} [controlProps] Anything else the control in the middle takes
 *   (`inputMode`, `maxLength`, `placeholder`…).
 * @param {boolean} [standalone] The spin answers for itself: it registers
 *   with no form, group or picker around it — a month header in a calendar
 *   whose answer is the day list below it.
 * @param {number} [step=1] How many steps a press covers.
 * @param {number} [duration=250] How long a travel takes, in milliseconds.
 * @param {any} [min] The first value one can reach; `max` is the last. Beyond
 *   them the travel simply does not happen and the chevron that way says so,
 *   in the words the control in the middle uses for a value past that end ("La
 *   date doit être au plus tard le 2 avril 2027", "Max 5"). A value the control
 *   has no such sentence for — what a plain `Spin` steps through — is "nothing
 *   after this one".
 * @param {any} [maxMessage] What is said at `max` instead: by the chevron
 *   refused there, by a travel asked past it, and by the control in the middle
 *   for a value past it (picked in the calendar, typed). `minMessage` is its
 *   twin at `min`.
 * @param {string} [padding] The room around the value, `paddingX`/`paddingY`
 *   and the four sides included. It goes on what is inside the box rather than
 *   on the box: above and below it is taken by the value AND by the two
 *   chevrons, which is what makes the three the same height; sideways it is the
 *   room between the value and the chevron beside it. Left unsaid it is the
 *   padding every picker takes (`--navi-picker-padding-x-default` and its `-y`
 *   twin), so a theme that spaces its fields spaces this one with them.
 * @param {number} [maxLines] How many lines the value may take before it is cut
 *   with an ellipsis — `maxLines={1}` keeps it on one line. Without it a value
 *   too long for the box wraps, and the box grows. Words `renderValue` returns
 *   are cut here; an element it returns is handed `maxLines` to honour.
 * @param {boolean} [vertical] The same control standing up: the ways out above
 *   and below rather than left and right.
 * @param {boolean} [growsUpward] Which end of a standing spin holds the value
 *   one steps up to. Off by default — what one walks through comes from below,
 *   the way the next line of a list does. On for a quantity: pressing ▲ has to
 *   mean a bigger number. Nothing to say about a spin lying down, where the way
 *   on is always to the right.
 * Everything a box takes is taken here too — `width`, `borderWidth`,
 * `borderRadius`, `backgroundColor`: this IS a box, and its corners are passed
 * on to the chevrons sitting in them. And everything a control takes:
 * `standalone`, `action`, `required` and the other rules with their messages
 * go to the control in the middle. `id`, `data-testid` and `aria-label` stay
 * on the box; `controlProps` says them to the control.
 */
export const Spin = ({
  value,
  defaultValue,
  uiAction,
  signal: signalProp,
  name,
  min,
  max,
  minMessage,
  maxMessage,
  step = 1,
  duration = 250,
  type = "text",
  editable,
  growsUpward,
  fallbackValue,
  options,
  loop,
  valueAtStep,
  compareValues,
  wayOutAtEnd = "muted",
  renderValue = renderValueDefault,
  controlProps,
  vertical,
  readOnly,
  disabled,
  loading,
  size,
  maxLines,
  previousLabel,
  nextLabel,
  previousTestId,
  nextTestId,
  ...rest
}) => {
  import.meta.css = css;
  if (options) {
    valueAtStep ??= (value, count) => optionAtStep(options, value, count, loop);
    compareValues ??= (a, b) => options.indexOf(a) - options.indexOf(b);
    fallbackValue ??= options[0];
  } else {
    compareValues ??= compareValuesDefault;
  }
  const id = useGeneratedId();
  const [boxProps, controlPropsFromSpin, containerFocusProps] = splitSpinProps(
    rest,
    { editable },
  );
  // What the group around it says, when there is one: how big the whole thing
  // is written is said once, on the group, and every spin in it follows.
  const group = useContext(SpinGroupContext);
  const sizeResolved = size ?? group?.size;
  const containerId = `${id}_values`;
  const controlId = `${id}_control`;
  // The control holds the value, and it is asked rather than shadowed:
  // `value`, `defaultValue` and `signal` are handed to it untouched (see
  // below), it settles which of them wins — and what a form makes of each —
  // and this reads the answer back. Nothing of that story is told twice.
  const controlRef = useRef();
  const middleRef = useRef();
  const valueHeld = useControlUIState(
    controlRef,
    value ?? defaultValue ?? signalProp?.peek(),
  );
  // A spin always shows a value, and empty is not one: the calendar has an
  // "erase" in it, and what comes back from it is "" rather than nothing —
  // which is a value as far as `??` is concerned and is not one as far as
  // `valueAtStep` is (a day made of an empty string is an invalid date, and
  // stepping away from it writes NaN into the control). So the fallback is
  // asked for here, once, for every kind of value a spin steps through.
  const valueShown =
    valueHeld === undefined || valueHeld === null || valueHeld === ""
      ? fallbackValue
      : valueHeld;

  // …and the other way round when a signal was handed over: a bound signal is
  // the value, wherever it is moved from — the url, a back/forward, a button
  // elsewhere on the page — and the control follows it. A control seeded from a
  // signal only writes back into it (see resolveInputProps), which is enough
  // for a field one only ever types into and not for a value that is also moved
  // from outside. A signal holding nothing is left alone: the control goes back
  // to the suggestion it started on by itself (see resolveValueState), and
  // asking it to reset would be an act of its own, written into the signal —
  // the signal could then never hold nothing while a spin is bound to it, and a
  // day the app took back would come back as today.
  const signalValue = signalProp ? signalProp.value : undefined;
  useControlFollowsSignalValue(controlRef, signalValue);

  // A step is a change made to the control, not beside it: it goes in the way a
  // paste or a pick from the calendar goes in, so the signal, the form and
  // `uiAction` all learn about it from the same place — and the event that
  // asked for it travels with it, which is how `uiAction` can tell a chevron
  // from the calendar.
  // What asked for the value being set, while it is being set: the control
  // announces the change as its own input event, which says nothing of what
  // started it — so it is held here for the length of the dispatch and handed
  // to uiAction below.
  const stepEventRef = useRef(null);
  const setValue = (valueNext, event) => {
    stepEventRef.current = event;
    try {
      dispatchRequestSetUIState(controlRef.current, valueNext, { event });
    } finally {
      stepEventRef.current = null;
    }
  };

  // Passed through rather than defaulted here: a prop nobody wrote must not
  // reach the control at all (it reads the presence of `value`, not its
  // content), so each is added only if it was given.
  const valueProps = {};
  if (value !== undefined) {
    valueProps.value = value;
  } else {
    if (signalProp) {
      valueProps.signal = signalProp;
    }
    // A value is always shown, so the control always HOLDS one: what was named,
    // or what the signal starts on, or the fallback. Said as a default rather
    // than as a value, so a form reads what is shown as an answer one can send
    // rather than as something it already holds — and said even when a signal
    // is bound, because a signal with nothing in it would otherwise leave the
    // control empty while the spin shows a value, and a form has nothing to
    // send about an empty field.
    valueProps.defaultValue =
      defaultValue ??
      signalProp?.options?.getDefaultValue?.(false) ??
      fallbackValue;
  }

  // Told from above as often as said here: a form running its action puts
  // every control inside it out of service (that is how the chevrons grey out
  // by themselves), and the value they sit around must fade with them — it is
  // one control, not a box with three moods.
  const readOnlyFromAbove = useContext(ReadOnlyContext);
  const loadingFromAbove = useContext(LoadingContext);
  const disabledFromAbove = useContext(DisabledContext);
  const loadingResolved = Boolean(loading || loadingFromAbove);
  const readOnlyResolved = Boolean(
    readOnly || readOnlyFromAbove || loadingResolved,
  );
  const disabledResolved = Boolean(disabled || disabledFromAbove);

  // The end of what one may reach, said the way the control in the middle
  // says it about a value past that end — its `minMessage`/`maxMessage`, or the
  // sentence its type has for the bound — so a chevron, the calendar and a
  // typed value refuse in the same words. Asked of the control at the press:
  // it is not there yet on the first render. `goingNext` is towards the bigger
  // values, whichever end of the box that is.
  const boundMessage = (goingNext) => {
    const constraint = goingNext ? MAX_CONSTRAINT : MIN_CONSTRAINT;
    const controlEl = controlRef.current;
    const controller = (findControlHost(controlEl) || controlEl)
      .__uiStateController__;
    const { message } = getConstraintMessage(
      controller,
      constraint,
      constraint.messageAtBound(controller),
      {},
    );
    return (
      message ??
      spinI18n(goingNext ? "spin.nothing_after" : "spin.nothing_before")
    );
  };

  // Why a chevron refuses, in its own words — and only when the reason is
  // ours: the end of what one may reach is something this control knows and
  // navi cannot guess. For everything else the reason belongs to the state the
  // whole control is in, and it is said about the control ("read-only",
  // "busy") rather than about the button, which is not what the user was
  // pressing.
  const wayOutMessage = (allowed, isNext) => {
    if (!allowed) {
      return boundMessage(isNext);
    }
    if (loadingResolved) {
      return constraintI18n("constraint.busy.default");
    }
    if (readOnlyResolved) {
      return constraintI18n("constraint.readonly.default");
    }
    return undefined;
  };

  // Nothing shown (no value, and no fallbackValue to show instead) has no
  // neighbours: nothing to step from, and both ways out lead nowhere.
  const valuePrevious =
    valueShown === undefined ? undefined : valueAtStep(valueShown, -step);
  const valueNext =
    valueShown === undefined ? undefined : valueAtStep(valueShown, step);
  const hasMin = min !== undefined && min !== "";
  const hasMax = max !== undefined && max !== "";
  // A step lands somewhere one may go: there is something that way, and it is
  // not past the end of what one may reach.
  const reachable = (valueStepped, goingNext) => {
    if (valueStepped === undefined) {
      return false;
    }
    if (goingNext) {
      return !hasMax || compareValues(valueStepped, max) <= 0;
    }
    return !hasMin || compareValues(valueStepped, min) >= 0;
  };
  const previousAllowed = reachable(valuePrevious, false);
  const nextAllowed = reachable(valueNext, true);

  // Where the keyboard is put back after a press on a chevron: whatever holds
  // it in this spin, so one can keep going with the keys where one was. Found
  // in the middle rather than by id — a field's id lands on the box around it,
  // and what takes the keyboard is the input inside.
  //
  // Not under a finger: focusing a field on a phone raises the on-screen
  // keyboard over half the page, and someone pressing a chevron is stepping
  // through values, not about to type one. With a mouse the opposite is true —
  // one presses once and then keeps going with the arrow keys — so the keyboard
  // is put back where it was. Which one it is comes from the pointer that
  // started the press (same convention as button_ui.jsx and
  // use_autoselect_read_only.js).
  const wayOutPointerTypeRef = useRef(null);
  // The container keeps its element to itself, so it is found by its id.
  const containerElementRef = {
    get current() {
      return document.getElementById(containerId);
    },
  };
  const focusMiddle = () => {
    if (wayOutPointerTypeRef.current === "touch") {
      return;
    }
    const target = editable
      ? middleRef.current?.querySelector(".navi_control_input")
      : document.getElementById(containerId);
    target?.focus({ preventScroll: true });
  };

  // Which end of a standing spin holds the value one steps UP to. A quantity
  // grows upwards — pressing ▲ on a number means a bigger number, and anything
  // else is read as a bug. What one walks through does the opposite: the day
  // after today arrives from below, the way the next line of a list does.
  const startIsNext = vertical && growsUpward;
  const valueAtStart = startIsNext ? valueNext : valuePrevious;
  const valueAtEnd = startIsNext ? valuePrevious : valueNext;
  const startAllowed = startIsNext ? nextAllowed : previousAllowed;
  const endAllowed = startIsNext ? previousAllowed : nextAllowed;

  // A value asked to be SEEN arriving (`--navi-update:smooth`): the spin plays
  // the travel a chevron would play and lets the value land with the slides, so
  // a shortcut under it reads as "go to that day" rather than "be that day".
  // Whatever the distance it is ONE travel — a spin is not a wheel, and three
  // weeks are read as "it moved forward" rather than as twenty-one slides — so
  // the slide arriving is the one that shows the value being travelled to.
  //
  // Queued rather than held one at a time: two shortcuts pressed in a row are
  // two travels, each landing on its own value, and the one being played is
  // always the head. And started from a layout effect rather than from the
  // request itself, so the arriving slide is written before the container
  // places it — started there, the first frame would show the neighbouring
  // value and swap to the target mid-flight.
  const [travelsPending, setTravelsPendingState] = useState(TRAVELS_NONE);
  const travelsPendingRef = useRef(TRAVELS_NONE);
  const travelPending = travelsPending[0];
  const setTravelsPending = (travels) => {
    travelsPendingRef.current = travels.length ? travels : TRAVELS_NONE;
    setTravelsPendingState(travelsPendingRef.current);
  };
  const onRequestSetUIStateRef = useRef();
  onRequestSetUIStateRef.current = (e) => {
    if (editable) {
      // Nothing travels around a field: the value is typed into the middle.
      return;
    }
    const { behavior, value: valueRequested } = e.detail;
    if (behavior !== "smooth") {
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // Whoever asked to see less motion is answered first: the value is swapped
      // in place, which is what `--navi-update` alone does.
      return;
    }
    if (
      valueRequested === undefined ||
      valueRequested === null ||
      valueRequested === ""
    ) {
      // Nowhere to travel to — the erase a calendar offers, say.
      return;
    }
    if (options && !options.includes(valueRequested)) {
      // Not a place on the list: nothing to travel along, the value is set.
      return;
    }
    const travelsQueued = travelsPendingRef.current;
    // Where the spin stands when this travel starts: behind the ones already
    // queued, rather than where the eye is now.
    const valueFrom = travelsQueued.length
      ? travelsQueued[travelsQueued.length - 1].value
      : valueShown;
    if (valueFrom === undefined) {
      // Nothing shown to travel from: the value is set in place.
      return;
    }
    const direction = compareValues(valueRequested, valueFrom);
    if (direction === 0) {
      return;
    }
    const goingNext = direction > 0;
    // Out of reach, in both the ways a value can be: past the end of what one
    // may reach, or one step past it — the first step of the travel is the very
    // one the chevron that way is refused.
    const outOfReach = goingNext
      ? (hasMax && compareValues(valueRequested, max) > 0) ||
        !reachable(valueAtStep(valueFrom, step), true)
      : (hasMin && compareValues(valueRequested, min) < 0) ||
        !reachable(valueAtStep(valueFrom, -step), false);
    if (outOfReach) {
      // The same refusal a chevron gives, in the same words — said at the value
      // rather than at the chevron that way, because the press was not on a
      // chevron: what was asked about is the value, and that is where the
      // answer belongs.
      e.preventDefault();
      e.stopPropagation();
      openCallout(boundMessage(goingNext), {
        anchorElement: middleRef.current,
        status: "info",
        openingEvent: e.detail.event ?? e,
      });
      return;
    }
    // Taken here and answered when the slides land (see onLoop): the control
    // must not be given the value on the way past, or there would be nothing
    // left to arrive.
    e.stopPropagation();
    // A direction on the map, the way a chevron says it (see wayOut): the
    // slides are laid out from start to end, so which value sits where is what
    // decides the way, not which value is bigger.
    const atStart = goingNext ? startIsNext : !startIsNext;
    const towardsEnd = atStart ? -1 : 1;
    setTravelsPending([
      ...travelsQueued,
      {
        value: valueRequested,
        area: atStart ? "start" : "end",
        dx: vertical ? 0 : towardsEnd,
        dy: vertical ? towardsEnd : 0,
        event: e.detail.event ?? e,
      },
    ]);
  };
  useSetUIStateRequestCaptured(middleRef, onRequestSetUIStateRef);
  useTravelPlayed(containerId, travelPending);
  // What the slide the travel is heading for shows: the value being travelled
  // TO, not the neighbour that place holds at rest — one travel covers the
  // whole distance, so the far value is what arrives.
  const valueDrawnAtStart =
    travelPending?.area === "start" ? travelPending.value : valueAtStart;
  const valueDrawnAtEnd =
    travelPending?.area === "end" ? travelPending.value : valueAtEnd;

  // Nothing is drawn where there is no value: past an end (valueAtStep said
  // there is nothing that way), or in the middle of a spin with nothing to
  // show. Words a renderer returns are cut at `maxLines` here; a renderer
  // drawing its own element is handed `maxLines` to honour.
  const drawValue = (valueToDraw) => {
    if (valueToDraw === undefined) {
      return null;
    }
    const drawn = renderValue(valueToDraw, { maxLines });
    if (
      maxLines !== undefined &&
      (typeof drawn === "string" || typeof drawn === "number")
    ) {
      return <Text maxLines={maxLines}>{drawn}</Text>;
    }
    return drawn;
  };

  const wayOut = (atStart) => {
    const isNext = atStart ? startIsNext : !startIsNext;
    const allowed = atStart ? startAllowed : endAllowed;
    return (
      <WayOut
        atStart={atStart}
        onPointerDown={(e) => {
          wayOutPointerTypeRef.current = e.pointerType;
        }}
        atEnd={!allowed}
        unavailable={!allowed || loadingResolved || readOnlyResolved}
        unavailableMessage={() => wayOutMessage(allowed, isNext)}
        label={
          isNext
            ? (nextLabel ?? spinI18n("spin.next"))
            : (previousLabel ?? spinI18n("spin.previous"))
        }
        testId={isNext ? nextTestId : previousTestId}
        onPress={(e) => {
          focusMiddle();
          if (editable) {
            setValue(atStart ? valueAtStart : valueAtEnd, e);
            return;
          }
          // A direction on the map, not a value: the slides are laid out from
          // start to end (see below), so the way out at the start walks
          // backwards through them whichever value sits there.
          const command = atStart
            ? vertical
              ? "--navi-up"
              : "--navi-left"
            : vertical
              ? "--navi-down"
              : "--navi-right";
          triggerNaviCommand(e.currentTarget, command, e);
        }}
        commandFor={editable ? undefined : containerId}
      >
        {atStart ? (
          vertical ? (
            <ChevronUpSvg />
          ) : (
            <ChevronLeftSvg />
          )
        ) : vertical ? (
          <ChevronDownSvg />
        ) : (
          <ChevronRightSvg />
        )}
      </WayOut>
    );
  };

  // Picked, the keyboard is the container's (see focusMiddle), so an autofocus
  // said to the spin is the container's to honour.
  const containerAutoFocusProps = useAutoFocus(
    containerElementRef,
    containerFocusProps.autoFocus,
    { focusVisible: containerFocusProps.autoFocusVisible },
  );

  return (
    <Box
      {...boxProps}
      baseClassName="navi_picker_spin"
      flex={vertical ? "y" : "x"}
      alignY="center"
      // The states this box draws itself: the ring above is the one that is
      // asked for by hand (pseudoState) as well as held for real.
      size={sizeResolved}
      pseudoClasses={PICKER_SPIN_PSEUDO_CLASSES}
      styleCSSVars={PICKER_SPIN_STYLE_CSS_VARS}
      data-vertical={vertical ? "" : undefined}
      data-readonly={readOnlyResolved ? "" : undefined}
      data-disabled={disabledResolved ? "" : undefined}
      data-way-out-at-end={wayOutAtEnd === "hidden" ? "hidden" : undefined}
    >
      {/* Around the whole box, the way a button wears it: the value is on its
          way somewhere, and it is the value one is looking at. */}
      <LoadingOutline
        loading={loading}
        color="var(--navi-loader-color)"
        inset={-2}
      />
      {wayOut(true)}
      <div className="navi_picker_spin_middle" ref={middleRef}>
        {editable ? (
          <Input
            ref={controlRef}
            type={type}
            name={name}
            {...controlPropsFromSpin}
            {...controlProps}
            {...valueProps}
            min={min}
            max={max}
            minMessage={minMessage}
            maxMessage={maxMessage}
            step={step}
            readOnly={readOnly}
            disabled={disabled}
            loading={loading}
            // The field is written as big as the box around it: a size that
            // only grew the chevrons would be half a size.
            size={sizeResolved}
            // No frame of its own inside a frame: the spin draws it (see the
            // CSS above). The ring is the spin's too — an outline of zero width
            // is how a field stands down without its focus state being touched
            // — except inside a group, where the frame belongs to the group and
            // the ring stays on the field: the spins are typed into one at a
            // time, and the ring is what says which one holds the keyboard.
            variant="discrete"
            outlineWidth={group ? undefined : "0"}
            textAlign="center"
            expandX
            // The arrow keys are the chevrons at the keyboard: one step the way
            // the spin steps (`valueAtStep`, round at the ends when it loops),
            // refused at a bound in the chevron's words. The field's own
            // stepping (input_resolver_mode) stands down on a prevented keydown.
            onKeyDown={(e) => {
              controlProps?.onKeyDown?.(e);
              if (e.defaultPrevented) {
                return;
              }
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") {
                return;
              }
              // Up is towards the bigger values however the spin lies: what a
              // field means by it, and what ▲ means on a NumberSpin.
              const isNext = e.key === "ArrowUp";
              if (!(isNext ? nextAllowed : previousAllowed)) {
                e.preventDefault();
                openCallout(boundMessage(isNext), {
                  anchorElement: middleRef.current,
                  status: "info",
                  openingEvent: e,
                });
                return;
              }
              dispatchRequestInteraction(e.currentTarget, {
                event: e,
                name: "--navi-arrow-up-down",
                prevented: () => e.preventDefault(),
                allowed: () => {
                  setValue(isNext ? valueNext : valuePrevious, e);
                  e.preventDefault();
                },
              });
            }}
            uiAction={(valueNext, event) => {
              uiAction?.(valueNext, stepEventRef.current ?? event);
            }}
          />
        ) : (
          <>
            {/* One picker for the three values, behind them: what a press on
                the value opens, and what holds the value for a form. */}
            <Picker
              ref={controlRef}
              id={controlId}
              type={type}
              variant="headless"
              name={name}
              {...controlPropsFromSpin}
              {...controlProps}
              // Whatever was said about the value, said to the picker: a
              // `value` it holds, a `signal` it follows, a `defaultValue` it
              // merely starts on — including what a form makes of the
              // difference (it HOLDS a value and has nothing to send back,
              // where a default is a suggestion and confirming it is an
              // answer).
              {...valueProps}
              min={min}
              max={max}
              minMessage={minMessage}
              maxMessage={maxMessage}
              readOnly={readOnly}
              disabled={disabled}
              loading={loading}
              uiAction={(valueNext, event) => {
                uiAction?.(valueNext, stepEventRef.current ?? event);
              }}
            />
            <SlideContainer
              id={containerId}
              {...containerAutoFocusProps}
              layout={vertical ? "column" : "row"}
              // What is left beside the two chevrons, whatever the values it
              // holds are long: a control that resizes as one steps through it
              // is a control one has to aim at twice.
              expandX
              defaultCurrent="current"
              duration={`${duration}ms`}
              // The three values are a window over an endless row: the
              // container plays the travel and comes back to the middle, and
              // the value moves one step here, in onLoop, as it lands.
              loop
              onLoop={({ dx, dy, event }) => {
                // A travel asked for by a VALUE (`--navi-update:smooth`):
                // that value is what lands, whatever the distance it covered,
                // and the press that asked for it is what says so to uiAction.
                // Recognized by that press: a chevron travel hurrying this one
                // along lands first and is a step of its own.
                const travelLanding = travelsPendingRef.current[0];
                if (
                  travelLanding &&
                  event?.detail?.event === travelLanding.event
                ) {
                  setTravelsPending(travelsPendingRef.current.slice(1));
                  setValue(travelLanding.value, travelLanding.event);
                  return;
                }
                // One step, whichever axis it came from: the map is a line, so
                // only one of the two is ever anything but zero. Towards the
                // end of the line is a step forward, unless the line was laid
                // out the other way round (startIsNext). The event goes with
                // it — it is what says a chevron (or an arrow key) asked for
                // this value.
                const towardsEnd = dx || dy;
                setValue(
                  valueAtStep(
                    valueShown,
                    (startIsNext ? -towardsEnd : towardsEnd) * step,
                  ),
                  event,
                );
              }}
              // The whole middle opens the picker — a command, like the
              // chevrons send one, and no button of its own: the value would
              // then be one more Tab stop, and the focus would follow it out of
              // the box as it travels.
              commandFor={controlId}
              // Sent whatever state the control is in: the picker is the one
              // that knows it cannot be opened right now, and refusing there is
              // what says so out loud (read-only, busy). Refusing here would be
              // a press that does nothing and explains nothing.
              // preventDefault, because a <Label> around the whole control
              // forwards a click to what it labels — the picker — and that
              // would open the calendar a second time, right after this command
              // did.
              onClick={(e) => {
                e.preventDefault();
                triggerNaviCommand(e.currentTarget, "--navi-open", e);
              }}
            >
              {/* Three places, not three values: "start" is the one above (or
                  to the left), whichever value the spin puts there. */}
              <Slide area="start" flex align="center">
                {drawValue(valueDrawnAtStart)}
              </Slide>
              <Slide
                area="current"
                flex
                align="center"
                // The values a min/max leaves out are simply not reachable: the
                // way out is closed on the slide being left, so a key, a
                // chevron and a command are all stopped by the same thing.
                preventNavPrevious={!startAllowed}
                preventNavNext={!endAllowed}
              >
                {drawValue(valueShown)}
              </Slide>
              <Slide area="end" flex align="center">
                {drawValue(valueDrawnAtEnd)}
              </Slide>
            </SlideContainer>
          </>
        )}
      </div>
      {wayOut(false)}
    </Box>
  );
};

// The effects of Spin, each in a hook of its own: what an effect closes over
// is kept until its deps change, and written in Spin that is everything the
// render holds — the props of the first one, for as long as the spin is there.
const useControlFollowsSignalValue = (controlRef, signalValue) => {
  useLayoutEffect(() => {
    const controlEl = controlRef.current;
    if (signalValue === undefined || !controlEl) {
      return;
    }
    // Asked of the control and not of what Spin last drew: the control is bound
    // to the signal too and has usually taken the value during this very
    // render. Set a second time, one move would be two uiActions.
    const valueHeld = getUIStateFromElement(
      findControlHost(controlEl) || controlEl,
    );
    if (signalValue !== valueHeld) {
      dispatchRequestSetUIState(controlEl, signalValue, {});
    }
  }, [signalValue]);
};
// On the way DOWN, and on the box holding the control rather than on the
// control: the request is dispatched AT the control host, where the controller
// is already listening, and the spin has to be able to take it before the value
// is set.
const useSetUIStateRequestCaptured = (middleRef, onRequestSetUIStateRef) => {
  useLayoutEffect(() => {
    const middleEl = middleRef.current;
    const onRequestSetUIState = (e) => {
      onRequestSetUIStateRef.current(e);
    };
    middleEl.addEventListener("navi_set_ui_state", onRequestSetUIState, true);
    return () => {
      middleEl.removeEventListener(
        "navi_set_ui_state",
        onRequestSetUIState,
        true,
      );
    };
  }, []);
};
const useTravelPlayed = (containerId, travelPending) => {
  useLayoutEffect(() => {
    if (!travelPending) {
      return;
    }
    // What `--navi-left` and friends ask the container for (see
    // registerSlideCommand): asked directly because the container already
    // carries a `commandfor` of its own — pressing the middle opens the picker
    // — so a command triggered from it would be about the picker.
    dispatchCustomEvent(
      document.getElementById(containerId),
      "navi_slide_move",
      {
        event: travelPending.event,
        dx: travelPending.dx,
        dy: travelPending.dy,
      },
    );
  }, [travelPending]);
};

// A way out is a place one presses, not a control: no <button>, on purpose.
// A <button> is labelable, so a <Label> wrapping the whole spin would bind
// to the first chevron instead of to the control — the thing that actually
// holds the value — and a form would carry two more controls that answer for
// nothing.
// It is not focusable either: the keyboard walks the values on the middle (see
// the container's own tabIndex, or the field's), where the arrows already mean
// this.
const WayOut = ({
  atStart,
  atEnd,
  commandFor,
  unavailable,
  unavailableMessage,
  label,
  testId,
  onPress,
  onPointerDown,
  children,
}) => {
  // Where the finger landed, to tell a press from the start of a scroll (see
  // onPointerUp below).
  const pointerDownRef = useRef(null);
  const press = (e) => {
    if (unavailable) {
      // Why it does nothing, said where one pressed: a control would have
      // done this through its own interaction gate, and this one has none.
      openCallout(unavailableMessage(), {
        anchorElement: e.currentTarget,
        status: "info",
        openingEvent: e,
      });
      return;
    }
    onPress(e);
  };

  return (
    <Box
      as="span"
      baseClassName="navi_picker_spin_way_out"
      // Which end of the box it sits in, said by the chevron rather than read
      // from its place among its siblings: that is what the corners it is
      // rounded by are keyed on (see the CSS above).
      data-way-out={atStart ? "start" : "end"}
      // Tracked rather than left to CSS :hover, which stays on after a tap on a
      // touch device (see the CSS above).
      pseudoClasses={WAY_OUT_PSEUDO_CLASSES}
      // Announced as a button because that is what it is to whoever cannot see
      // the chevron — and marked unavailable rather than removed when there is
      // nothing that way, so it keeps its place.
      role="button"
      aria-label={label}
      data-testid={testId}
      aria-disabled={unavailable ? "true" : undefined}
      data-unavailable={unavailable ? "" : undefined}
      // What makes it unavailable, when it is an end of what one may reach:
      // the one reason a spin may say by hiding the chevron (see the CSS).
      data-at-end={atEnd ? "" : undefined}
      // At the chevron, not beside it: a callout aims its arrow at where the
      // anchor's text starts, and there is no text here — only a glyph in the
      // middle of the box, which is what one pressed and what the answer is
      // about.
      data-callout-arrow-x="center"
      // Read by triggerNaviCommand below the same way it reads a button's own.
      commandfor={commandFor}
      flex
      align="center"
      // The press is answered on the pointer events below, and the click that
      // follows them is stopped here: a <Label> wrapping the whole control
      // forwards a click to what it labels, which would open the calendar on
      // the way past.
      onClick={(e) => {
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        onPointerDown(e);
        pointerDownRef.current = { x: e.clientX, y: e.clientY };
        if (e.pointerType === "touch") {
          return;
        }
        // No focus, no text selection: the keyboard is put on the middle below.
        // preventDefault on the pointer event rather than on the mouse one it is
        // followed by, since the press is answered here.
        e.preventDefault();
        press(e);
      }}
      // A finger is answered when it lifts, not when it lands: what starts on a
      // chevron may be a press or may be the beginning of a scroll, and only the
      // release tells the two apart. A mouse has no such doubt and is answered
      // above, as it goes down, which is what makes holding one feel immediate.
      onPointerUp={(e) => {
        if (e.pointerType !== "touch") {
          return;
        }
        const pointerDown = pointerDownRef.current;
        if (pointerDown) {
          const dx = e.clientX - pointerDown.x;
          const dy = e.clientY - pointerDown.y;
          if (dx * dx + dy * dy > WAY_OUT_TAP_SLOP * WAY_OUT_TAP_SLOP) {
            return;
          }
        }
        press(e);
      }}
      // A chevron has nothing to copy, look up or share: the menu a long press
      // opens on a phone would only get in the way of someone stepping through
      // values, and the pressed state under it would stay on once it opened.
      onContextMenu={(e) => {
        if (e.pointerType !== "touch") {
          // right click is allowed
          return;
        }
        e.preventDefault();
      }}
    >
      <Icon>{children}</Icon>
    </Box>
  );
};

// How far a finger may travel and still be pressing what it landed on, in
// pixels: past that it was scrolling the page.
const WAY_OUT_TAP_SLOP = 10;

const PICKER_SPIN_PSEUDO_CLASSES = [":hover", ":focus-visible"];
const WAY_OUT_PSEUDO_CLASSES = [":hover"];

// A padding written on this box would sit between its border and the chevrons,
// which are meant to reach the corners they are rounded by — so each padding
// prop becomes a variable instead, and the CSS above hands it to the value and
// to the chevrons themselves. Same trick, and same var chain, as Picker's.
const PICKER_SPIN_STYLE_CSS_VARS = {
  padding: "--picker-spin-padding",
  paddingX: "--picker-spin-padding-x",
  paddingY: "--picker-spin-padding-y",
  paddingTop: "--picker-spin-padding-top",
  paddingRight: "--picker-spin-padding-right",
  paddingBottom: "--picker-spin-padding-bottom",
  paddingLeft: "--picker-spin-padding-left",
};

// Two values compared the way `<` compares them: right for an ISO day, a time
// or anything else written so that its order IS its alphabetical order. A
// number is the exception, and NumberSpin below says so.
const compareValuesDefault = (a, b) => {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
};

const renderValueDefault = (value) => String(value ?? "");

// One step along a list: the value `count` places away, or nothing past either
// end unless the list goes round. A value not on the list stands before its
// first, so stepping on from it lands on the first.
const optionAtStep = (options, value, count, loop) => {
  const index = options.indexOf(value) + count;
  const length = options.length;
  if (loop) {
    return options[((index % length) + length) % length];
  }
  if (index < 0 || index >= length) {
    return undefined;
  }
  return options[index];
};

// Control props the box keeps: it draws the states (basePseudoState), and a
// press anywhere in it, a chevron included, is what `selfInteractions` claims.
const SPIN_BOX_CONTROL_PROP_SET = new Set([
  "basePseudoState",
  "selfInteractions",
  "whenSelfInteractionsBlocked",
]);
const AUTO_FOCUS_PROP_SET = new Set(["autoFocus", "autoFocusVisible"]);
// The box around the middle is no control, so what only a control reads goes
// to the one in the middle. An autofocus goes where the keyboard goes: the
// field when the value is typed, the container when it is picked, the picker
// behind the slides being aria-hidden.
const splitSpinProps = (props, { editable }) => {
  const boxProps = {};
  const controlProps = {};
  const containerFocusProps = {};
  for (const key of Object.keys(props)) {
    const value = props[key];
    if (SPIN_BOX_CONTROL_PROP_SET.has(key) || !isControlOnlyProp(key)) {
      boxProps[key] = value;
      continue;
    }
    if (!editable && AUTO_FOCUS_PROP_SET.has(key)) {
      containerFocusProps[key] = value;
      continue;
    }
    controlProps[key] = value;
  }
  return [boxProps, controlProps, containerFocusProps];
};

/**
 * Several spins read as one value: "7h30" is an hour, not a 7 beside a 30. The
 * frame goes around the group, the spins inside give theirs up, and what is
 * written between them — an "h", a ":", a word — sits inside the frame with
 * them.
 *
 * A group IS a control: its named spins aggregate into `{ hour: …, minute: … }`
 * for the form around it, and `aggregateChildStates`/`distributeChildUIState`
 * turn that into whatever the group is really worth instead ("07:30", a number
 * of minutes) — one value in both directions, so the group can be driven by a
 * single `value`/`signal` like any other control. `TimeSpin` is that, for a
 * time of day.
 *
 * @type {import("preact").FunctionComponent<{
 *   name?: string,
 *   value?: any,
 *   defaultValue?: any,
 *   signal?: import("@preact/signals").Signal<any>,
 *   aggregateChildStates?: (childUIStateControllers: any[]) => any,
 *   distributeChildUIState?: (groupState: any, childUIStateController: any) => any,
 *   children?: import("preact").ComponentChildren,
 *   [key: string]: any,
 * }>}
 * Everything a box takes is taken here too — `width`, `borderWidth`,
 * `borderRadius`, `backgroundColor`: the frame is the group's, and its corners
 * are passed on to the spins sitting in them.
 */
export const SpinGroup = (props) => {
  import.meta.css = css;
  const { size } = props;
  const defaultRef = useRef(null);
  props.ref = props.ref || defaultRef;
  const groupRef = props.ref;
  // Two digit fields side by side are filled the way a date or a code is: the
  // hour reaching its two digits moves on to the minutes, and Left/Right at
  // either end of a field walk between them.
  useInputGroup(groupRef);

  const [controlgroupRootProps, controlgroupProps, childrenWrapperProps] =
    useControlgroupProps(props, {
      allowCapture: true,
      wantRequesterButtonState: true,
      controlType: "control_group",
      stateType: "object",
      cascadeValidationToChildren: true,
      aggregateChildStates: props.aggregateChildStates,
      distributeChildUIState: props.distributeChildUIState,
      distributeChildStates: props.distributeChildStates,
    });
  const { children } = controlgroupProps;
  const { readOnly, disabled, loading } = childrenWrapperProps;

  return (
    <Box
      {...controlgroupRootProps}
      {...controlgroupProps}
      // Consumed by the group hook above; blanked after the spreads so they do
      // not reach the DOM as unknown attributes.
      aggregateChildStates={undefined}
      distributeChildUIState={undefined}
      distributeChildStates={undefined}
      baseClassName="navi_spin_group"
      pseudoClasses={SPIN_GROUP_PSEUDO_CLASSES}
      // What the frame and what sits between the spins are drawn from: the
      // spins fade themselves, and the group is what holds those two.
      data-readonly={readOnly ? "" : undefined}
      data-disabled={disabled ? "" : undefined}
      data-loading={loading ? "" : undefined}
    >
      {/* Around the whole group, the way a button wears it: the value on its
          way somewhere is the hour, not one of the two numbers in it. */}
      <LoadingOutline
        loading={loading}
        color="var(--navi-loader-color)"
        inset={-2}
      />
      <SpinGroupContext.Provider value={{ size }}>
        <ControlgroupChildrenWrapper
          {...childrenWrapperProps}
          // The group's name says where its value lands in the form; each spin
          // inside is named on its own.
          name={undefined}
        >
          {children}
        </ControlgroupChildrenWrapper>
      </SpinGroupContext.Provider>
    </Box>
  );
};

// Lets a group hand down what is said once for all the spins in it (how big
// they are written), and lets a spin know it is in one at all — which is what
// moves the frame and the focus ring off the spin and onto the group.
const SpinGroupContext = createContext(null);
const SPIN_GROUP_PSEUDO_CLASSES = [
  ":focus-within",
  // Nothing focuses the group for real — a spin inside it takes the keyboard —
  // but it is where the ring is drawn, so a demo can hold it there.
  ":focus-visible",
  ":read-only",
  ":disabled",
  ":-navi-loading",
];

/**
 * SpinGroup.Separator — what is written between two spins ("h", ":", a word).
 * It stands as tall as they do, so what it says lands on their line.
 */
const SpinGroupSeparator = ({ children, ...rest }) => (
  <Box
    as="span"
    {...rest}
    className="navi_spin_group_separator"
    aria-hidden="true"
  >
    {children}
  </Box>
);
SpinGroup.Separator = SpinGroupSeparator;

/**
 * A whole number one steps through and types into: the field IS the middle, so
 * the value can be typed as readily as stepped, and the two chevrons stand
 * above and below it by default — sideways they would be where the caret
 * moves — with the bigger number up top.
 *
 * @type {import("preact").FunctionComponent<{
 *   value?: number|string,
 *   defaultValue?: number|string,
 *   min?: number,
 *   max?: number,
 *   minMessage?: any,
 *   maxMessage?: any,
 *   step?: number,
 *   pad?: number,
 *   loop?: boolean,
 *   [key: string]: any,
 * }>}
 * @param {number} [min=0] The lowest number one can reach; `max` is the
 *   highest. They also bound what typing can produce, and how wide the field
 *   is asked to be (see `maxLength`).
 * @param {boolean} [loop] The numbers go round: the step after `max` is `min`,
 *   and the one before `min` is `max`. Both ends have to be known for that.
 * @param {number} [pad] How many digits the number is written on, zeroes in
 *   front of it: `pad={2}` writes 0 as "00". What an hour, a minute or a second
 *   is read as — a clock says "07:00", never "7:0". Only the way it is written:
 *   what the control holds, and what a form carries, is the number itself.
 */
export const NumberSpin = ({
  min = 0,
  max,
  step = 1,
  pad,
  loop,
  vertical = true,
  growsUpward = true,
  controlProps,
  ...rest
}) => (
  <Spin
    type="navi_number"
    editable
    growsUpward={growsUpward}
    min={min}
    max={max}
    step={step}
    vertical={vertical}
    fallbackValue={min}
    valueAtStep={(value, count) =>
      numberAtStep(value, count, { min, max, loop })
    }
    compareValues={(a, b) => Number(a) - Number(b)}
    controlProps={{
      // The numeric keypad on a phone, and — through
      // input_resolver_mode — the "this field is full" event a group of
      // fields moves along on (see useInputGroup).
      "inputMode": "numeric",
      "maxLength": numberMaxLength(max, pad),
      // What the number is HELD as stays a number; `pad` is how it is written
      // in the field (see asControlHostValue).
      "navi-value-pad": pad,
      ...controlProps,
    }}
    {...rest}
  />
);

// How many characters the field takes: what the biggest number is worth, or
// what the padding writes, whichever is longer.
const numberMaxLength = (max, pad) => {
  if (max === undefined) {
    return pad;
  }
  const maxLength = String(max).length;
  if (pad && pad > maxLength) {
    return pad;
  }
  return maxLength;
};

// One step away, bounds included: a step past `max` is a real number that
// simply is not allowed, and Spin is the one that reads it as "nothing that
// way" — clamping here would answer the chevron before it had a chance to say
// so. A field mid-edit holding nothing (or nothing numeric) starts from `min`.
//
// Unless the numbers go round: the step after the last one is the first, so
// the value handed back is always one Spin can reach and no chevron ever says
// there is nothing that way. Going round needs both ends to be known — a
// stretch open at one end has no other end to come back from.
const numberAtStep = (value, count, { min, max, loop }) => {
  const number = Number(value);
  if (value === "" || value === undefined || Number.isNaN(number)) {
    return min;
  }
  const numberNext = number + count;
  if (!loop || max === undefined) {
    return numberNext;
  }
  const valueCount = max - min + 1;
  const offset = numberNext - min;
  return min + (((offset % valueCount) + valueCount) % valueCount);
};

/**
 * A day one steps through: the date plus what it is to today when there is a
 * word for it, and a calendar behind it for the day that is far from here.
 *
 * @type {import("preact").FunctionComponent<{
 *   value?: string,
 *   defaultValue?: string,
 *   signal?: import("@preact/signals").Signal<string>,
 *   name?: string,
 *   min?: string,
 *   max?: string,
 *   minMessage?: any,
 *   maxMessage?: any,
 *   step?: number,
 *   lang?: string,
 *   format?: "long" | "short" | "numeric",
 *   renderDay?: (day: string, context: { lang?: string, format: "long" | "short" | "numeric", maxLines?: number }) => import("preact").ComponentChildren,
 *   [key: string]: any,
 * }>}
 * @param {string} [value] The day shown, as "YYYY-MM-DD".
 * @param {number} [step=1] How many days a press covers — 7 for a week at a
 *   time, and the label then names the day one lands on, as it always does.
 * @param {string} [min] The first day one can reach, as "YYYY-MM-DD"; `max` is
 *   the last.
 * @param {"long"|"short"|"numeric"} [format="long"] How the date is written.
 *   Long by default, since this is a control one reads rather than a column
 *   one scans; `short` where the room is not there.
 * @param {Function} [renderDay] What to write for a day. Defaults to the date
 *   plus what it is to today when there is a word for it ("samedi 8 août
 *   (demain)"), since a day near now is read as a distance from now before it
 *   is read as a date. Words returned are cut at the spin's `maxLines`; an
 *   element returned is handed `maxLines` to honour.
 */
export const DaySpin = ({
  min,
  max,
  step = 1,
  lang,
  format = "long",
  renderDay = renderDayDefault,
  ...rest
}) => (
  <Spin
    type="date"
    min={min}
    max={max}
    step={step}
    fallbackValue={firstDayAllowed({ min, max, step })}
    valueAtStep={addDays}
    renderValue={(day, { maxLines }) =>
      renderDay(day, { lang, format, maxLines })
    }
    {...rest}
  />
);

// The date, and what it is to today when that is something one has a word for:
// "samedi 8 août (demain)" says both where one is and how far that is, and only
// the second is read at a glance.
const renderDayDefault = (day, { lang, format, maxLines } = {}) => (
  <Time type="date" format={format} dayLabel lang={lang} maxLines={maxLines}>
    {day}
  </Time>
);

// The day one starts on when nobody said which: today, unless a min/max puts
// today out of reach — a control opening on a day it refuses to keep would be
// invalid before it has been touched. A step counts from `min`, so the day
// landed on is one the chevrons can actually reach. Read in DaySpin's render,
// so the day it falls back on moves at midnight.
const firstDayAllowed = ({ min, max, step }) => {
  const today = todaySignal.value;
  if (min && today < min) {
    return min;
  }
  if (max && today > max) {
    return alignOnStep(max, { min, step, down: true });
  }
  return alignOnStep(today, { min, step });
};

const alignOnStep = (day, { min, step, down }) => {
  if (!min || !step || step === 1) {
    return day;
  }
  const stepsAway = Math.round(
    (dayToDate(day) - dayToDate(min)) / (step * MS_PER_DAY),
  );
  const aligned = addDays(min, stepsAway * step);
  if (down && aligned > day) {
    return addDays(aligned, -step);
  }
  return aligned;
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const dayToDate = (day) => new Date(`${day}T00:00:00`);

const dateToDay = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const addDays = (day, count) => {
  const date = dayToDate(day);
  date.setDate(date.getDate() + count);
  return dateToDay(date);
};
