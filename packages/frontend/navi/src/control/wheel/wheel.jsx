/*
 * Wheel — a single-value control rendered as an iOS-style scroll picker. A short
 * viewport shows the selected value in the middle with the neighbouring values
 * faded above/below (or left/right when `horizontal`). The selected value is
 * whichever item is closest to the center; the user changes it by scrolling,
 * dragging, clicking a neighbour, or with the arrow keys.
 *
 * A SPINBUTTON, NOT A RADIO GROUP. The whole wheel is one focusable element
 * (role=spinbutton, the container) whose value lives in an invisible input for
 * the form. Wheel.Item children only register their {value, label, itemProps}
 * with the wheel and render nothing; they carry no focusable input. The main-axis
 * arrows step the value by one row (a focus-free value change — no DOM focus moves
 * between rows, which is what makes keyboard nav cheap); the value updates
 * immediately while the selection glides to center.
 *
 * TWO LAYERS. The rows are rendered twice, one copy over the other, moved by the
 * same offset: a base layer wearing the fade (and, with `zoom`, scaled down),
 * and a center layer clipped to the emphasis band, painted in the wheel's own
 * colour. The emphasis therefore
 * belongs to the WINDOW rather than to a row — a row is emphasised over the part
 * of it that is inside the window, so it gains emphasis progressively as it
 * slides in, and a wheel resting between two rows still shows an emphasised
 * center. See .navi_wheel_layer in the CSS.
 *
 * VIRTUALIZED. The DOM is NOT the source of truth — the ordered tracked-item list
 * is. Only visibleCount + 2 <li> slots are rendered per layer (WheelWindow) and recycled: as
 * the wheel scrolls, each slot's content is refilled from trackedItems. The slots
 * re-render on demand — only when the wheel crosses a row (the window base index
 * changes) — never per frame; the per-frame motion is two custom properties
 * written on the viewport, inherited by both layers: --wheel-offset moves the
 * track, and --wheel-center-slot is the slot sitting at the center, from which
 * each row computes its own --wheel-distance in CSS (see applyOffset). Per frame,
 * the cost does not grow with the number of rows. All geometry is
 * computed from the value index and a measured uniform row size, not read off the
 * DOM.
 *
 * FRAMEWORK REUSE. value/defaultValue, action/uiAction, validation, states and
 * the readonly/disabled/busy callouts all come from the single-value control
 * facade (useControlFacadeProps → hidden input + facade container; see
 * picker.jsx). Wheel adds the scroll-picker rendering and these scroll behaviours:
 *   - scroll settles        → select the centered item
 *   - arrow key             → step + glide the new value to center
 *   - external value change  → scroll the selected item to center
 *
 * LOOP. A wheel wraps endlessly by default (`bounded` opts out, giving fixed
 * ends). Looping needs no extra rows: the window's slots wrap their value index
 * modulo the item count (wrapIndex), so the row after the last value shows the
 * first, seamlessly, in both directions. The position (pos) is folded back to the
 * canonical index * itemSize only when the wheel comes to rest (commitSelection),
 * never mid-glide — the transform stays bounded regardless because it is written
 * relative to the base the window currently shows (renderedBaseRef).
 *
 * ORIENTATION. Everything above is axis-agnostic: helpers read the main axis via
 * accessors (top/height vs left/width) chosen from `horizontal`, and the CSS has
 * a [data-horizontal] variant.
 */

import { signal, useSignal } from "@preact/signals";
import { createContext } from "preact";
import { useContext, useLayoutEffect, useRef } from "preact/hooks";
import {
  claimWheelGesture,
  dispatchPublicCustomEvent,
  findEvent,
  mergeTwoStyles,
  releaseWheelGesture,
  wheelGestureIsTakenFrom,
} from "@jsenv/dom";

import { Box } from "@jsenv/navi/src/box/box.jsx";
import { LoadingOutline } from "@jsenv/navi/src/graphic/loading/loading_outline.jsx";
import { compareTwoJsValues } from "@jsenv/navi/src/utils/compare_two_js_values.js";
import {
  ControlFacadeChildrenWrapper,
  ControlgroupChildrenWrapper,
  useControlFacadeProps,
  useControlgroupProps,
} from "../control_hooks.jsx";
import { getUIStateControllerById } from "../controller_registry.js";
import { seedDefaultValueFromSignal } from "../input/resolve_input_props.js";
import { dispatchRequestAction } from "../rules/control_action.js";
import { dispatchRequestInteraction } from "../rules/control_interaction.js";
import { dispatchRequestSetUIState } from "../ui_state_dom.js";
import { isDebugNoop, useDebugScroll } from "../../navi_debug.jsx";
import { useItemTracker } from "../../utils/item_tracker/use_item_tracker.js";
import { useDisplayedLayoutEffect } from "../../utils/use_displayed_layout_effect.js";
import { useGeneratedId } from "../../utils/use_generated_id.js";

const css = /* css */ `
  .navi_wheel_container {
    /* Row size and emphasis band are read together: the band is what a value
       must cross to lose its emphasis, and the row is how far it has to travel
       to swap with its neighbour. A row much taller than the band leaves a dead
       zone — a wheel resting between two rows emphasises NEITHER value, since
       both glyphs are outside the band. Keeping the row within ~1.2× the band
       removes it: whatever the position, something is always inside. */
    --wheel-item-height: round(1.8em, 1px);
    --wheel-emphasis-size: round(1.5em, 1px);
    --wheel-item-width: 3.5ch;
    --wheel-visible-count: 3;
    /* ONE colour to set: --wheel-color is the wheel's colour, worn by the value
       in the window. The neighbours are a washed-out version of it (blended
       toward transparent, then dimmed further by the fade), so tinting the
       wheel takes a single declaration and stays coherent. Override
       --wheel-neighbor-color for a neighbour colour of its own.

       READ THROUGH A FALLBACK, never declared here: a custom property set on an
       element always beats the one it inherits, whatever the specificity — so
       declaring the default on the container would make --wheel-color settable
       on the wheel and NOWHERE else, and a panel tinting the wheels it holds
       would silently do nothing. The default lives in the var() fallback
       instead; --wheel-*-resolved is what the rest of the file paints with, and
       is also where the readonly/disabled states put their own ink.

       Mixed toward TRANSPARENT rather than toward a surface colour: the wheel
       does not know what is behind it — a map, a photo, a frosted popup — and
       an opaque neighbour computed against a paper it isn't on is worse than
       one that lets that paper through.

       ON A DARK SURFACE INSIDE A LIGHT PAGE, say nothing here: light-dark()
       resolves against the color-scheme of the element that uses it, so
       color-scheme:dark on the panel turns the ink, the glass tint, the
       frame and the control border together — and the rest of what the panel
       holds with them. */
    --wheel-color-resolved: var(--wheel-color, light-dark(#111, #eee));
    --wheel-neighbor-color-resolved: var(
      --wheel-neighbor-color,
      color-mix(in srgb, var(--wheel-color-resolved) 45%, transparent)
    );

    position: relative; /* for the loading outline */
    display: inline-flex;
    color: var(--wheel-color-resolved);
    font-size: var(--navi-control-font-size);
    font-family: var(--navi-control-font-family, inherit);
    /* Bordered like every other control: the box a user can interact with is
       visible without having to hover or guess. border="none" opts out. */
    border: var(--navi-control-border-width) solid
      var(--navi-control-border-color);
    border-radius: var(--navi-control-border-radius);

    &:focus {
      /* Keyboard focus rings the center window only (see .navi_wheel_focus_ring) —
       the neighbours are just hints, so the ring belongs on the selected value,
       not the whole column. The spinbutton container is the focusable element, so
       suppress its own UA outline in favour of the ring. [data-focus-visible] lets
       a caller force the ring. */
      outline: none;
    }
    &[data-focus-visible] {
      .navi_wheel_focus_ring {
        outline: var(--navi-focus-outline-width) solid
          var(--navi-focus-outline-color);
        /* Inset so overflow: hidden on the viewport doesn't clip the ring. */
        outline-offset: calc(0.5 * var(--navi-focus-outline-width));
      }
    }

    /* Readonly dims the whole wheel; disabled dims it further. Both go through
       the resolved ink, so they win over a caller's --wheel-color and the
       neighbours follow along (they are mixed from it). */
    &[data-readonly] {
      --wheel-color-resolved: light-dark(#666, #999);
    }
    &[data-disabled] {
      --wheel-color-resolved: light-dark(
        rgba(0, 0, 0, 0.32),
        rgba(255, 255, 255, 0.38)
      );
    }
    &[data-readonly],
    &[data-disabled] {
      /* Rows can't take a click, so the wheel-level readonly callout is the only
         one — no per-row callouts fire. */
      .navi_wheel_item {
        pointer-events: none;
      }
    }
  }

  /* Holds the value for the form. Invisible and inert: it keeps a box (for the
     callout to anchor to) but never takes focus, pointer, or paint. */
  .navi_wheel_input {
    position: absolute;
    inset: 0;
    width: auto;
    height: auto;
    opacity: 0;
    appearance: none;
    pointer-events: none;
  }

  .navi_wheel_viewport {
    position: relative;
    /* Default before the first pointer move; updateCursor refines it to plain in
       the center window. The rows inherit this. */
    cursor: pointer;
    touch-action: none;
    /* No native scroll: the list track is positioned by transform (see
       renderPos). Overflow clips the off-center rows; touch-action:none routes
       drags to our pointer handlers instead of the browser's scroll. */
    overflow: hidden;
  }
  /* TWO COPIES OF THE SAME ROWS, stacked and moved together. The base layer
     paints every row in the neighbour colour and wears the fade (and, with
     [data-zoom], is the one scaled down); the center layer paints the same rows
     in the wheel's colour, cut to the emphasis band — so what is inside the
     band is emphasised and nothing else is. Cut by a mask, never a clip-path:
     in a page, a clip-path takes a layer of its own when a route transition
     starts, and Chrome for Android can photograph it undrawn
     (docs/view_transitions.md).
     Emphasis is thus a property of the WINDOW, not of a row: a row gains it
     progressively as it slides in — half in, half emphasised — which no
     per-row style could do, and it survives resting between two rows (where a
     fade alone leaves nothing emphasised at all). */
  .navi_wheel_layer[data-layer="base"] {
    color: var(--wheel-neighbor-color-resolved);
    /* In flow: this copy is what gives the viewport (and so the whole wheel,
       which is fit-content) its size — the center layer is an overlay on top of
       it and measures nothing.
       The fade belongs to this layer, not to the viewport: on the viewport it
       would dim the center layer too, and the window edges (where the gradient
       is already partly transparent) would wash the selected value out —
       exactly where it must be at full strength. no-repeat so the rows
       overflowing this box are masked out rather than showing a repeated
       gradient tile. */
    -webkit-mask-image: var(--wheel-fade);
    mask-image: var(--wheel-fade);
    -webkit-mask-repeat: no-repeat;
    mask-repeat: no-repeat;
  }
  .navi_wheel_layer[data-layer="center"] {
    position: absolute;
    inset: 0;
    color: var(--wheel-color-resolved);
    -webkit-mask-image: var(--wheel-band);
    mask-image: var(--wheel-band);
    -webkit-mask-repeat: no-repeat;
    mask-repeat: no-repeat;
    /* The base rows underneath take the clicks (this copy sits on top of them). */
    pointer-events: none;
  }
  .navi_wheel_list {
    display: flex;
    margin: 0;
    padding: 0;
    list-style: none;
    /* Virtual scroll position: JS writes --wheel-offset (px, already rounded to a
       whole pixel) on the viewport each frame — one write, inherited by both
       layers, so they can never drift apart — and CSS decides how to apply it.
       translate3d keeps the track on its own composited layer for smooth
       momentum/glide. */
    transform: translate3d(0, var(--wheel-offset, 0px), 0);
    /* NO will-change: transform. translate3d already composites the track;
       will-change additionally pins it to its own layer, which the glass panes'
       backdrop-filter then samples with a bright fringe (halo) around each glyph. */
  }

  /* A row past the bounds of its group (see WheelGroup's min/max): still
     there to scroll through, drawn pale like a chevron with nothing that way —
     landing on it brings the group back to the bound. Mixed from the ink it
     inherits, so it fades in either layer. */
  .navi_wheel_item[data-unavailable] {
    color: color-mix(in srgb, currentColor 35%, transparent);
  }

  /* type is informative metadata; a couple of types get a rendering hint.
     "integer" wants figures to line up column-to-column across rows. */
  .navi_wheel_container[data-wheel-type="integer"] {
    font-variant-numeric: tabular-nums;
  }

  .navi_wheel_item {
    /* The row's signed distance to the center, in rows: 0 on the centered
       row, ±1 on its neighbours, negative before the center, fractional while
       the wheel moves. --wheel-slot is fixed per recycled <li>; only
       --wheel-center-slot changes per frame, written once on the viewport, so
       a moving wheel costs no per-row write. The same in both layers. */
    --wheel-distance: calc(var(--wheel-slot) - var(--wheel-center-slot));

    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    /* NO colour here: a row takes it from the layer it belongs to (see
       .navi_wheel_layer), which is what makes the same row read as neighbour
       below and as selected above. */
    font-weight: 600;
    text-align: center;
    white-space: nowrap;
    /* Cursor is set on the viewport by pointer position (see updateCursor) and
       inherited here, so it stays fixed to the center window rather than flipping
       as rows scroll under the pointer. */
    user-select: none;
    /* NO content-visibility here, ever. content-visibility: auto was tried
       (to skip painting clipped rows) and it breaks the first opening of any
       popup holding a wheel: rows born inside a closed dialog are "skipped"
       with no last-remembered size, so they measure as empty (padding-only) on
       the open's own layout — the dialog positions itself against that width
       and visibly slides once the real width lands. The un-skip only happens
       at the next update-the-rendering step: no forced reflow can read the
       true size any earlier, making the bug unfixable from the dialog side.
       There is also nothing left to win: the window renders only
       visibleCount + 2 recycled rows, all in or against the viewport. */
  }

  /* Orientation-specific sizing/layout. The mask worn by the base layer: the
     neighbours dissolve progressively toward the edges, like a physical wheel
     curving away, and the emphasis band is cut clean out of it — inside the
     band only the center layer paints. Both jobs are one gradient because they
     run along the same axis; a second mask layer composited out would need
     mask-composite, whose prefixed Safari form takes different keywords.
     Cutting the band matters as soon as the two layers draw a row differently
     ([data-zoom] shrinks the base one): the glyphs no longer coincide, and the
     one underneath would show through as a grey ghost around the other. */
  .navi_wheel_container {
    --wheel-fade: linear-gradient(
      var(--wheel-fade-direction),
      transparent 0%,
      rgba(0, 0, 0, 0.6) 32%,
      #000 var(--wheel-band-inset),
      transparent var(--wheel-band-inset),
      transparent calc(100% - var(--wheel-band-inset)),
      #000 calc(100% - var(--wheel-band-inset)),
      rgba(0, 0, 0, 0.6) 68%,
      transparent 100%
    );
    /* The center layer's mask: the band alone. */
    --wheel-band: linear-gradient(
      var(--wheel-fade-direction),
      transparent var(--wheel-band-inset),
      #000 var(--wheel-band-inset),
      #000 calc(100% - var(--wheel-band-inset)),
      transparent calc(100% - var(--wheel-band-inset))
    );

    /* Two invisible panes cover the rows on each side of the center window, used
       only for optional effects (the fade already dims): [data-glass] frosts
       (blurs) them; [data-frame-border] lines the edge facing the window. The
       .navi_wheel_focus_ring outlines the window itself. Pane geometry, the ring
       geometry, and the frame edges are all orientation-specific, so they live in
       the branches below and reuse them. */
    .navi_wheel_pane {
      position: absolute;
      z-index: 1;
      border: 0 solid
        var(
          --wheel-frame-color,
          light-dark(rgba(0, 0, 0, 0.14), rgba(255, 255, 255, 0.18))
        );
      pointer-events: none;
    }
    .navi_wheel_focus_ring {
      position: absolute;
      z-index: 2;
      /* The wheel's own, whatever it was given: a ring with a radius of its own
         would go its own way the moment a caller rounds the wheel. */
      border-radius: inherit;
      pointer-events: none;
    }
    /* The loading outline (rendered as a container child, outside the viewport)
       tracks the center window like the focus ring, above the glass/fade so it
       is never dimmed. Geometry lives in the orientation branches. */
    .navi_wheel_outline_wrapper {
      position: absolute;
      z-index: 3;
      border-radius: inherit;
      pointer-events: none;
    }

    /* Zoom: the size difference is obtained by SHRINKING the base layer, never
       by growing the center one — the centered value keeps its natural size, so
       it can't spill over the wheel's border or into a neighbouring column, and
       the wheel needs no extra room to be zoomed. --wheel-zoom stays the ratio
       between centered and neighbour (1.3 = the center reads 30% bigger).
       Only the base layer is scaled, so a value is shrunk exactly over the part
       of it that is OUTSIDE the band: sliding into the center it grows from the
       edge inwards. The scale property (not transform) leaves the track's
       translate3d alone, and scaling each row about its own center keeps the row
       grid intact, so nothing in the geometry or the wrap math sees it. */
    &[data-zoom] .navi_wheel_layer[data-layer="base"] .navi_wheel_item {
      scale: calc(1 / var(--wheel-zoom, 1.3));
    }

    &[data-glass] .navi_wheel_pane {
      /* A faint frost tint under the blur flattens the halo a bare
         backdrop-filter leaves around dark glyphs; saturate revives the colours
         the blur washes out, for a truer glass look. Tune via --wheel-glass-*. */
      background: light-dark(
        rgba(255, 255, 255, var(--wheel-glass-tint, 0.3)),
        rgba(0, 0, 0, var(--wheel-glass-tint, 0.3))
      );
      backdrop-filter: blur(var(--wheel-glass-blur, 1.5px))
        saturate(var(--wheel-glass-saturate, 160%));
      -webkit-backdrop-filter: blur(var(--wheel-glass-blur, 1.5px))
        saturate(var(--wheel-glass-saturate, 160%));
    }

    &:not([data-horizontal]) {
      --wheel-fade-direction: to bottom;
      /* Distance from a viewport edge to the center window / to the emphasis
         band (the band is the narrower of the two, see --wheel-emphasis-size). */
      --wheel-window-inset: calc((100% - var(--wheel-item-height)) / 2);
      /* Around the GLYPH, not around the row: a row is taller than the digits
         it holds (line box + padding), so a row-sized band would keep a value
         fully emphasised for the first third of a scroll and only then start
         cutting it. Sized on the glyph, it starts changing as soon as the
         wheel moves. */
      --wheel-band-inset: calc((100% - var(--wheel-emphasis-size)) / 2);

      /* As wide as the rows ON SCREEN, which is not the same as "as wide as
         the widest value": the rows are a handful of recycled slots, so a wheel
         whose labels are not all the same width resizes as one scrolls — "9"
         becoming "10" widens it mid-glide, and whatever holds it (a popup)
         moves under the finger. Give such a wheel a width and the question is
         settled once; the per-row padding stays where it is, inside it, and
         stays scrollable. Digits are the case where this does not arise on its
         own: data-wheel-type="integer" makes them tabular above, so they all
         advance the same — until one of them takes a digit more. */
      width: fit-content;

      .navi_wheel_viewport {
        width: 100%;
        height: calc(var(--wheel-item-height) * var(--wheel-visible-count));
      }
      .navi_wheel_layer[data-layer="base"] {
        /* The fade must span the VIEWPORT, so the layer wearing it is the size
           of the viewport — its track (taller: visibleCount + 2 rows) overflows
           it and is clipped by the viewport. Only the cross axis (width) is left
           to the content, since that is what sizes the wheel. */
        height: 100%;
      }
      .navi_wheel_list {
        flex-direction: column;
      }
      .navi_wheel_item {
        /* Fixed main-axis size (height); the cross axis follows the content.
           box-sizing so per-item padding (below) doesn't grow the fixed row. */
        box-sizing: border-box;
        height: var(--wheel-item-height);
        padding-block: var(--navi-wheel-item-padding-main-default, 0px);
        /* No breathing room by default — the wheel shows its true content size.
           Spacing is the caller's choice, set PER ITEM (each Wheel.Item is a Box:
           paddingX here, since horizontal is the cross axis of a vertical wheel) so
           the padded area stays scrollable. Global defaults are the axis-named CSS
           vars — cross = perpendicular to scroll (the gap), main = along scroll. */
        padding-inline: var(--navi-wheel-item-padding-cross-default, 0px);
        /* A full-row line-height so the glyph's line box fills the (even) row
           height and centers on a WHOLE pixel. A "normal" line box is ~15px (odd):
           centered in a 32px row it lands on a .5 sub-pixel, and .5 rounds one way
           for this transformed track and the other for the static separators — a
           1px vertical misalignment. Matching var(--wheel-item-height) here and on
           the separators removes the .5. Vertical only: a horizontal wheel has no
           row height to fill, and forcing it would blow up the separator height. */
        line-height: var(--wheel-item-height);
      }
      .navi_wheel_pane {
        right: 0;
        left: 0;
        height: var(--wheel-window-inset);
        &[data-side="start"] {
          top: 0;
        }
        &[data-side="end"] {
          bottom: 0;
        }
      }
      .navi_wheel_focus_ring,
      .navi_wheel_outline_wrapper {
        top: var(--wheel-window-inset);
        right: 0;
        bottom: var(--wheel-window-inset);
        left: 0;
        height: auto;
      }
      &[data-frame-border] .navi_wheel_pane {
        &[data-side="start"] {
          border-bottom-width: 1px;
        }
        &[data-side="end"] {
          border-top-width: 1px;
        }
      }
    }

    &[data-horizontal] {
      --wheel-fade-direction: to right;
      /* A cell is about as wide as the value it holds, so the band is the whole
         cell (unlike the vertical case — see the note there). */
      --wheel-emphasis-size: var(--wheel-item-width);
      /* Distance from a viewport edge to the center window / to the emphasis
         band (see the vertical branch). */
      --wheel-window-inset: calc((100% - var(--wheel-item-width)) / 2);
      --wheel-band-inset: calc((100% - var(--wheel-emphasis-size)) / 2);

      /* The cross axis follows the rows on screen — same story as the vertical
         branch above, and the same answer: say a height when the rows are not
         all as tall as each other. */
      height: fit-content;

      .navi_wheel_viewport {
        width: calc(var(--wheel-item-width) * var(--wheel-visible-count));
        height: 100%;
      }
      .navi_wheel_layer[data-layer="base"] {
        /* Viewport-sized along the scroll axis so the fade spans it (see the
           vertical branch); the cross axis (height) follows the content. */
        width: 100%;
      }
      .navi_wheel_list {
        flex-direction: row;
        /* Horizontal wheels scroll along X (see --wheel-offset on the base rule). */
        transform: translate3d(var(--wheel-offset, 0px), 0, 0);
      }
      .navi_wheel_item {
        /* Fixed main-axis size (width); the cross axis (vertical here) follows the
           content. Same axis-named global defaults as the vertical branch, mapped
           to this orientation: cross = block (vertical), main = inline. 0 by
           default; opt in per item (paddingY here — see the vertical note). */
        box-sizing: border-box;
        width: var(--wheel-item-width);
        padding-block: var(--navi-wheel-item-padding-cross-default, 0px);
        padding-inline: var(--navi-wheel-item-padding-main-default, 0px);
      }
      .navi_wheel_pane {
        top: 0;
        bottom: 0;
        width: var(--wheel-window-inset);
        &[data-side="start"] {
          left: 0;
        }
        &[data-side="end"] {
          right: 0;
        }
      }
      .navi_wheel_focus_ring,
      .navi_wheel_outline_wrapper {
        top: 0;
        right: var(--wheel-window-inset);
        bottom: 0;
        left: var(--wheel-window-inset);
        width: auto;
      }
      &[data-frame-border] .navi_wheel_pane {
        &[data-side="start"] {
          border-right-width: 1px;
        }
        &[data-side="end"] {
          border-left-width: 1px;
        }
      }
    }
  }

  /* ── WheelGroup ─────────────────────────────────────────────────────────────
     Several wheels with separators (e.g. ":") between them. The separator column
     keeps its natural content width (small for ":", wide for a word like "hours")
     and is not scrollable. Spacing around a wheel is that wheel's own item padding
     (set per Wheel.Item, see .navi_wheel_item) so it stays scrollable — a group
     with no padding shows the wheels at their true content width. */
  .navi_wheel_group {
    display: inline-flex;
    align-items: center;
    /* ONE border around the whole group — hours, ":" and minutes are read as a
       single control, so each wheel drops its own (a box per column would cut
       the group into pieces and box the separator out of it). */
    border: var(--navi-control-border-width) solid
      var(--navi-control-border-color);
    border-radius: var(--navi-control-border-radius);

    .navi_wheel_container {
      border: none;
    }

    &:not([data-horizontal]) {
      /* Same full-row line-height as .navi_wheel_item so the glyph centers on a
         whole pixel and lands on the numbers' line (see the note there). Without
         it the separator sits ~1px off the transformed numbers. Vertical only: on
         a horizontal group it has no row height to fill and would over-tall the
         separator. */
      .navi_wheel_group_separator {
        line-height: var(--wheel-item-height);
      }
    }
    &[data-horizontal] {
      flex-direction: column;
      align-items: center;
    }
  }
  .navi_wheel_group_separator {
    /* Stretch to the group height (= the wheels' height) and center the content,
       landing it on the middle (selected) row and sharing the numbers' baseline
       (right for words / letters like "ZZ"). A sibling of the wheels, so it does
       NOT inherit their --wheel-item-height — re-expose it here (same value as
       .navi_wheel_container). */
    --wheel-item-height: round(1.8em, 1px);

    display: flex;
    align-items: center;
    align-self: stretch;
    justify-content: center;
    color: var(--wheel-color, light-dark(#111, #eee));
    font-weight: 600;
    font-size: var(--navi-control-font-size);
    font-family: var(--navi-control-font-family, inherit);
    white-space: nowrap;

    user-select: none;
  }
  /* SVG ":" (Wheel.Colon). Height ≈ the digits' cap height so the two dots
     span a similar range; centered in the row (flex) → dots on the numbers'
     optical center. Width follows the viewBox aspect. */
  .navi_wheel_colon {
    display: block;
    width: auto;
    height: round(1em, 1px);
  }
`;

// Fling physics (px per ms). WHEEL_MAX_VELOCITY caps the MOUSE-WHEEL settle
// projection (kept small — a notch shouldn't fling far). A touch/pointer drag
// fling goes through settle() instead and gets its own, much larger cap
// (WHEEL_FLING_MAX_VELOCITY) so a hard swipe carries across the list like a
// native scroller — a fast finger easily reaches 5-10 px/ms and shouldn't be
// clipped to a few rows. Each frame the velocity is multiplied by
// WHEEL_DECAY^(dt/16); closer to 1 coasts further. Below the snap threshold the
// settle loop switches from momentum to a spring that eases into the nearest
// row center; the spring factor is how far toward that center it moves per frame.
const WHEEL_MAX_VELOCITY = 1;
const WHEEL_FLING_MAX_VELOCITY = 10;
const WHEEL_DECAY = 0.95;
const WHEEL_SNAP_VELOCITY = 0.3;
const WHEEL_SPRING_FACTOR = 0.2;

// Mouse-wheel settle. Rather than waiting out a long idle and then springing to
// whichever row is nearest (which snaps BACKWARD when you overshot, and reads as a
// late correction), we snap almost immediately to the row the scroll was HEADING
// for — the current position biased by the last scroll velocity. WHEEL_SETTLE_DELAY
// is just long enough to tell one gesture from the next; WHEEL_MOMENTUM_MS is how
// far (in ms of travel) the velocity projects, so a faster flick lands a row ahead.
const WHEEL_SETTLE_DELAY = 50; // ms of idle that ends the wheel gesture
const WHEEL_MOMENTUM_MS = 55; // velocity projection horizon (px = velocity × this)
// A mouse-wheel gesture is a burst of wheel events spaced only a few ms apart.
// Once this wheel has claimed a gesture, keep swallowing that gesture's remaining
// events even if the pointer drifts off onto the page — otherwise the document
// scrolls under the leftover events, which feels broken. This is the max gap (ms)
// between events still counted as the same gesture; kept short so that once the
// browser stops sending events (gesture over) the page is free again almost
// immediately — a fresh gesture on the page scrolls normally.
const WHEEL_GESTURE_MAX_GAP = 50;

// Default glide speed (px/ms). Feeds the spring stiffness that chases the target
// on arrow keys / clicks (see glideSpringFactor); the demo can override it.
const WHEEL_GLIDE_SPEED = 0.16; // ≈ one row (32px) in ~200ms at rest

// aria-valuemin / aria-valuemax bounds when every item value is a number, else
// null. Assistive tech reads it as the spinbutton's range. No Math.min/Math.max:
// a plain scan is easier to follow.
const getNumericRange = (items) => {
  if (items.length === 0) {
    return null;
  }
  let min = items[0].value;
  let max = items[0].value;
  for (const item of items) {
    const { value } = item;
    if (typeof value !== "number") {
      return null;
    }
    if (value < min) {
      min = value;
    }
    if (value > max) {
      max = value;
    }
  }
  return { min, max };
};

// Wheel.Item registers its {value, label} here so WheelUI knows the full ordered
// list of items regardless of how children are wrapped (providers, fragments…).
// The position comes after the commit, from the marker each item leaves where it
// stands (see WheelUI).
const WheelItemTrackerContext = createContext(null);

// Lets a WheelGroup push shared presentation (glass, orientation) down to every
// Wheel inside it without threading the prop through each one.
const WheelGroupContext = createContext(null);

/**
 * Wheel — a scroll picker (see the file header). It is a single value control
 * (role=spinbutton), NOT a radio list: one focusable element, arrows change the
 * value, the value lives in one hidden input for the form. The visible rows are
 * presentational.
 *
 * A drag, a fling or the mouse wheel reports every row it crosses: a bound
 * `signal`, the value a `WheelGroup` or a form puts together, and `uiAction`
 * follow each one, and whatever reads them re-renders at that rate. `action`
 * runs once, on the row the wheel settles on.
 *
 * Its colours are tokens read from any ancestor: `--wheel-color` (the value's
 * ink), `--wheel-neighbor-color` (the rows around it — the ink at 45% by
 * default), `--wheel-frame-color`, and `--wheel-glass-tint`, `-blur`,
 * `-saturate` for the glass. The wheel paints no background. On a dark panel
 * inside a light page, `color-scheme: dark` on the panel turns its inks, its
 * glass and its frame, with the rest of the panel.
 *
 * Each row reads `--wheel-distance`, its signed distance to the center in rows
 * (0 centered, ±1 the neighbours, fractional while moving), in both layers. To
 * step sizes down toward the edges, scale what a row holds:
 * `scale: calc(1 - min(abs(var(--wheel-distance)), 2) * 0.2)`.
 *
 * @type {import("preact").FunctionComponent<{
 *   value?: any,
 *   defaultValue?: any,
 *   action?: (value: any) => void,
 *   uiAction?: (value: any) => void,
 *   visibleCount?: number,
 *   itemHeight?: number | string,
 *   itemWidth?: number | string,
 *   bounded?: boolean,
 *   horizontal?: boolean,
 *   zoom?: boolean | number,
 *   glideSpeed?: number,
 *   type?: string,
 *   name?: string,
 *   required?: boolean,
 *   readOnly?: boolean,
 *   disabled?: boolean,
 *   loading?: boolean,
 *   children?: import("preact").ComponentChildren,
 *   [key: string]: any,
 * }>}
 * @param {(value: any) => void} [props.action] - Runs once, on the row the wheel settles on.
 * @param {(value: any) => void} [props.uiAction] - Called at every row a drag, a fling or the mouse wheel crosses.
 * @param {number} [props.visibleCount=3] - Odd number of rows visible in the viewport (the center one is the selection).
 * @param {number|string} [props.itemHeight] - Main-axis size of a row when vertical (number = px). Defaults to the CSS var (1.8em).
 * @param {number|string} [props.itemWidth] - Main-axis size of a cell when horizontal (number = px). Defaults to the CSS var (3.5ch).
 * @param {number|string} [props.size] - Font size of the wheel: a size token ("s", "m", "l", "xl", …), a number (px), or a CSS length. Scales the digits and, since the row size is em-based, the row height too — a simple way to make the whole wheel bigger. An explicit itemHeight/itemWidth still overrides the row size.
 * @param {boolean} [props.bounded] - Give the wheel fixed ends instead of wrapping: it stops at the first/last value. By default the wheel loops endlessly (past the last value the first reappears, and vice-versa).
 * @param {boolean} [props.horizontal] - Lay the wheel out horizontally (scrolls left/right) instead of vertically.
 * @param {boolean} [props.glass] - Frost the neighbouring rows so the center reads as a clear "window" (iOS-picker style). Inherited from a WheelGroup.
 * @param {boolean} [props.frameBorder] - Line the center-window edges with a faint frame (off by default; independent of glass). Tune via --wheel-frame-color.
 * @param {boolean|number} [props.zoom] - Make the centered value stand out by size: the neighbours are drawn smaller, so a value grows as it slides into the window and shrinks as it leaves (the centered one keeps its natural size). `true` uses the default ratio (1.3); a number is the ratio itself (1.8 = the center reads 80% bigger than its neighbours). Inherited from a WheelGroup.
 * @param {number} [props.glideSpeed=0.16] - Speed (px/ms) of the programmatic glide used by arrow keys, taps, a value set with `--navi-update:smooth` and the navi_scroll "smooth" behavior. Lower = slower, more visible transitions; ≈0.16 covers one 32px row in 200ms.
 * @param {string} [props.type] - Informative value kind (e.g. "integer", "day"). Used only for rendering hints, like tabular figures for "integer".
 */
export const Wheel = (props) => {
  const refDefault = useRef(null);
  props.ref = props.ref || refDefault;

  return <WheelUI {...props} />;
};

// Wheel-only props: consumed here, must not leak onto the container DOM element.
const WHEEL_OWN_PROP_KEYS = [
  "visibleCount",
  "itemHeight",
  "itemWidth",
  "bounded",
  "horizontal",
  "glass",
  "frameBorder",
  "zoom",
  "glideSpeed",
  "type",
];

// Pointer drag, mouse-wheel, programmatic `navi_scroll`, and the document-level
// gesture guard: all the ways raw input drives the virtual position. Bound once
// to the viewport/container (re-bound only when orientation/loop/interactive
// change). A pure consumer of the animation core (setPos/settle/glideTo/… and the
// interaction gate) — it produces nothing the rest of the wheel needs back.
//
// Input: wheel + pointer drag drive the virtual position; a short idle after
// wheel, or the end of a drag's momentum, snaps to the nearest value. When the
// wheel is readonly/disabled/busy the interaction gate (attemptInteraction)
// shows the matching callout instead of moving, and traps the page scroll.
const useWheelInteractions = ({
  ref,
  isHorizontal,
  isLoop,
  interactive,
  posRef,
  trackedItemsRef,
  clampNumber,
  attemptInteraction,
  cancelAnim,
  setPos,
  snapPosToRow,
  getItemSize,
  viewportMain,
  settle,
  wheelSettle,
  glideTo,
  stepTarget,
  commitIfAnimating,
  debug,
}) => {
  useLayoutEffect(() => {
    const el = ref.current;
    const vp = el.querySelector(".navi_wheel_viewport");
    let settleTimer = null;
    // Last wheel event's scroll velocity (px/ms, signed) and timestamp, so the
    // settle can snap to the row the scroll was heading for (see wheelSettle).
    let wheelVelocity = 0;
    let lastWheelTime = 0;
    // Set on the first event of a gesture to force the settle onto the adjacent row
    // (native-like: the slightest scroll still snaps to the next item); null once
    // the gesture continues, so momentum projection takes over.
    let wheelForcedTarget = null;

    // Non-wheel settle (drag momentum, programmatic jump): spring to the nearest row.
    const scheduleSettle = () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => settle(vp, 0), 90);
    };
    // Wheel settle: fire soon after the last wheel event and land on the projected
    // row (velocity-biased), not after a long idle then a spring to nearest.
    const scheduleWheelSettle = () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(
        () => wheelSettle(vp, wheelVelocity, wheelForcedTarget),
        WHEEL_SETTLE_DELAY,
      );
    };

    // Once this wheel has claimed a wheel gesture, keep swallowing the rest of that
    // gesture's events even if the pointer drifts off onto the page — otherwise the
    // document scrolls under the leftover events, which feels broken (especially when
    // the wheel was readonly and only showed a callout). A document-level capture
    // listener preventDefaults wheel events that are NOT on our scroll surface (the
    // viewport `vp`); it self-removes once a gesture-length gap passes, so a
    // genuinely new gesture on the page scrolls normally. The check is `vp`, not
    // `el`: an event inside the container but outside the viewport (padding, the
    // overlays) isn't handled by our onWheel, so it too must be prevented or it
    // would scroll an ancestor.
    let gestureGuardTimer = null;
    const onDocumentWheel = (documentWheelEvent) => {
      if (vp.contains(documentWheelEvent.target)) {
        return; // on the scroll surface → its own onWheel handles it
      }
      if (documentWheelEvent.cancelable) {
        // cancelable=false during an inertial scroll the browser already owns;
        // preventDefault would be ignored with an intervention warning.
        documentWheelEvent.preventDefault();
      }
      keepClaimingGesture(); // the gesture continues elsewhere → keep swallowing it
    };
    const stopClaimingGesture = () => {
      clearTimeout(gestureGuardTimer);
      gestureGuardTimer = null;
      document.removeEventListener("wheel", onDocumentWheel, { capture: true });
      releaseWheelGesture(vp);
    };
    const keepClaimingGesture = () => {
      // Said out loud as well as swallowed: preventDefault only settles it with
      // the browser, and a box that travels with the wheel answers the burst
      // from a listener of its own — it asks who owns the gesture instead (see
      // wheel_gesture.js in @jsenv/dom).
      claimWheelGesture(vp, { delay: WHEEL_GESTURE_MAX_GAP });
      if (!gestureGuardTimer) {
        document.addEventListener("wheel", onDocumentWheel, {
          capture: true,
          passive: false,
        });
      }
      clearTimeout(gestureGuardTimer);
      gestureGuardTimer = setTimeout(
        stopClaimingGesture,
        WHEEL_GESTURE_MAX_GAP,
      );
    };

    const onWheel = (e) => {
      // The burst belongs to something else — a box that travels with the
      // wheel, another wheel the pointer has just left. It is theirs until the
      // events stop coming.
      if (wheelGestureIsTakenFrom(vp)) {
        return;
      }
      const raw = isHorizontal ? e.deltaX || e.deltaY : e.deltaY;
      if (!raw) {
        return;
      }
      // Normalise to pixels: line-mode → one row, page-mode → a viewport.
      let delta = raw;
      if (e.deltaMode === 1) {
        delta = raw * getItemSize(vp);
      } else if (e.deltaMode === 2) {
        delta = raw * viewportMain(vp);
      }
      // Cap one wheel step to a single row so a chunky mouse notch (often ~100px)
      // advances one value like a native picker, instead of jumping three. A
      // trackpad's small deltas stay under the cap and scroll smoothly.
      const itemSize = getItemSize(vp);
      if (delta > itemSize) {
        delta = itemSize;
      } else if (delta < -itemSize) {
        delta = -itemSize;
      }
      attemptInteraction({
        event: e,
        name: "scroll",
        allowed: () => {
          // Always trap the scroll (like overscroll-behavior: contain): the page
          // never scrolls from within a wheel, even at a bounded end. setPos clamps
          // a non-looping wheel, so an overscroll past the end is simply a no-op.
          e.preventDefault();
          cancelAnim();
          // Track the scroll velocity (px/ms, capped) so the settle lands on the row
          // the scroll was heading for. Clamp dt so a first event / long pause after
          // one doesn't blow the estimate up.
          const now = performance.now();
          const gap = now - lastWheelTime;
          const dt = clampNumber(gap, 8, 120);
          lastWheelTime = now;
          wheelVelocity = clampNumber(
            delta / dt,
            -WHEEL_MAX_VELOCITY,
            WHEEL_MAX_VELOCITY,
          );
          // First event of a fresh gesture: advance one item whatever the delta, so
          // even the lightest scroll snaps to the next (like native scroll-snap on a
          // section). Force the settle onto the adjacent row in the scroll direction.
          if (gap > WHEEL_GESTURE_MAX_GAP && itemSize > 0) {
            let target =
              snapPosToRow(vp, posRef.current) +
              (delta < 0 ? -itemSize : itemSize);
            if (!isLoop) {
              const count = trackedItemsRef.current.length;
              target = clampNumber(target, 0, (count - 1) * itemSize);
            }
            wheelForcedTarget = target;
          } else {
            wheelForcedTarget = null;
          }
          setPos(vp, posRef.current + delta, { live: true });
          scheduleWheelSettle();
          keepClaimingGesture();
        },
        prevented: () => {
          // Blocked (readonly/disabled/busy): the gate showed the callout; trap
          // the scroll so the page doesn't move under the control the user is
          // trying to use, now and for the rest of this gesture even off-element.
          e.preventDefault();
          keepClaimingGesture();
        },
      });
    };

    // Programmatic scroll: move by detail.delta px (and/or detail.items rows,
    // fractions allowed), then snap — mirroring element.scrollBy. behavior
    // "smooth" glides then snaps; otherwise it jumps and snaps like a wheel
    // tick. detail.settle === false skips the snap so the wheel stays parked
    // wherever it lands, including between two rows — the only way to hold an
    // in-between rendering still (a demo showing the fade mid-scroll, a visual
    // test). There is no native scroller to drive here, so this is the seam
    // external code (e.g. a demo comparing this wheel against a native
    // scroll-snap list) uses to move it.
    const onNaviScroll = (e) => {
      if (!e.detail) {
        return;
      }
      let delta = e.detail.delta || 0;
      if (e.detail.items) {
        delta += e.detail.items * getItemSize(vp);
      }
      if (!delta) {
        return;
      }
      attemptInteraction({
        event: e,
        name: "scroll",
        allowed: () => {
          cancelAnim();
          if (e.detail.behavior === "smooth") {
            // Glide to the nearest row after the nudge (a sub-row nudge springs
            // back); a whole-row/items delta already lands on a row.
            glideTo(vp, snapPosToRow(vp, posRef.current + delta));
          } else {
            setPos(vp, posRef.current + delta, {
              live: e.detail.settle !== false,
            });
            if (e.detail.settle !== false) {
              scheduleSettle();
            }
          }
        },
      });
    };

    // Cursor by POSITION, not by which row is under the pointer: the center
    // window (already-selected value) is a plain cursor, everywhere else is a
    // pointer (click to select). Set on the viewport — the rows inherit it — so a
    // fixed mouse doesn't flicker between default/pointer as rows scroll under it.
    const updateCursor = (e) => {
      if (!interactive) {
        vp.style.cursor = "default";
        return;
      }
      const rect = vp.getBoundingClientRect();
      const along = isHorizontal ? e.clientX - rect.left : e.clientY - rect.top;
      const size = isHorizontal ? rect.width : rect.height;
      const half = getItemSize(vp) / 2;
      const mid = size / 2;
      const inCenter = along >= mid - half && along <= mid + half;
      vp.style.cursor = inCenter ? "default" : "pointer";
    };

    let drag = null;
    const onPointerDown = (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) {
        return;
      }
      attemptInteraction({
        event: e,
        name: "select",
        allowed: () => {
          // Do NOT cancel the glide here: a click that isn't a drag should let the
          // in-flight glide keep running and just nudge its target (smooth, like
          // arrows). The glide is only cancelled once a real drag starts (below).
          const client = isHorizontal ? e.clientX : e.clientY;
          drag = {
            pointerId: e.pointerId,
            startClient: client,
            startPos: posRef.current,
            lastClient: client,
            lastTime: performance.now(),
            velocity: 0,
            moved: false,
            captured: false,
          };
          // Capture on pointerDOWN, not on first move: a fast drag can leave the
          // viewport before the first pointermove fires, and without capture the
          // pointerup then lands outside and is never caught — leaving `drag` set
          // so the wheel keeps scrolling after release. Capture routes every
          // move/up back here regardless of where the pointer goes.
          //
          // BUT only take EXPLICIT capture for mouse/pen. A touch pointer is
          // already implicitly captured to its pointerdown target (its move/up
          // keep targeting the viewport), so setPointerCapture would be
          // redundant. (The "tap a dialog button right after a fling does
          // nothing" bug is a separate browser-level tap suppression, handled by
          // preventing touchmove during the drag — see onTouchMove below.)
          if (e.pointerType === "touch") {
            debug(
              e,
              `pointer down: touch, implicit capture (id=${e.pointerId})`,
            );
          } else {
            try {
              vp.setPointerCapture(e.pointerId);
              drag.captured = true;
              debug(
                e,
                `pointer down: capture set (id=${e.pointerId}, ${e.pointerType})`,
              );
            } catch {
              // pointer already gone (e.g. released same tick) — nothing to capture.
              debug(e, `pointer down: capture FAILED (id=${e.pointerId})`);
            }
          }
        },
      });
    };
    const onPointerMove = (e) => {
      if (!drag) {
        updateCursor(e); // hovering (no button): keep the position cursor fresh
        return;
      }
      if (e.pointerId !== drag.pointerId) {
        return;
      }
      // Safety net for a missed pointerup: if the mouse button is no longer held
      // while we still think we're dragging, the release was lost (it can land
      // outside a capture, or be swallowed). End the drag now instead of letting
      // the wheel keep following the released pointer. Only for mouse — touch/pen
      // report buttons=0 during a normal move, so we rely on pointerup/cancel there.
      if (e.pointerType === "mouse" && e.buttons === 0) {
        endDrag(e);
        return;
      }
      const client = isHorizontal ? e.clientX : e.clientY;
      if (!drag.moved && Math.abs(client - drag.startClient) > 3) {
        // A real drag begins: stop the glide and re-anchor to here so the wheel
        // doesn't jump (startPos = the just-frozen position, startClient = now).
        drag.moved = true;
        const caught = cancelAnim();
        debug(e, caught ? "catch: grabbed a moving wheel" : "drag: start");
        drag.startPos = posRef.current;
        drag.startClient = client;
      }
      if (!drag.moved) {
        return;
      }
      const total = client - drag.startClient;
      const now = performance.now();
      const dt = now - drag.lastTime;
      if (dt > 0) {
        drag.velocity = (client - drag.lastClient) / dt;
      }
      drag.lastClient = client;
      drag.lastTime = now;
      // Finger down → content down → position decreases.
      setPos(vp, drag.startPos - total, { live: true });
    };
    const endDrag = (e) => {
      const wasDrag = drag.moved;
      const pointerId = drag.pointerId;
      let velocity = drag.velocity;
      // If the pointer sat still for a moment before release, don't fling: a stale
      // velocity from an earlier fast move would send the wheel gliding after the
      // user had already stopped. (No pointermove fires while still, so the last
      // computed velocity lingers.)
      if (performance.now() - drag.lastTime > 60) {
        velocity = 0;
      }
      const wasCaptured = drag.captured;
      if (wasCaptured) {
        try {
          vp.releasePointerCapture(pointerId);
        } catch {
          // capture already lost (e.g. the pointer is gone) — nothing to release.
        }
      }
      debug(
        e,
        `${e.type}: ${wasDrag ? "drag end" : "tap"}${wasCaptured ? `, capture released` : ``} (id=${pointerId})`,
      );
      drag = null;
      if (!wasDrag) {
        // A tap: step by the click's row-distance from the center window, NOT by
        // the item under the pointer. The pointer sits over a static zone while
        // rows scroll beneath it, so a fast series of clicks in the "one below"
        // zone each add +1 to the target and accumulate — the glide catches up.
        const rect = vp.getBoundingClientRect();
        const along = isHorizontal
          ? e.clientX - rect.left
          : e.clientY - rect.top;
        const size = isHorizontal ? rect.width : rect.height;
        const offset = Math.round((along - size / 2) / getItemSize(vp));
        if (offset !== 0) {
          stepTarget(vp, offset, e);
        } else {
          // Clicked the center zone: no step, but the pointerdown cancelled any
          // in-flight glide (freezing the position), so snap cleanly to the row.
          settle(vp, 0);
        }
        return;
      }
      // Position moves opposite to the finger.
      settle(vp, -velocity);
    };
    const onPointerUp = (e) => {
      if (!drag || e.pointerId !== drag.pointerId) {
        // e.g. the lostpointercapture that follows our own releasePointerCapture,
        // or a stray pointercancel — logged so the capture teardown is visible.
        debug(e, `${e.type}: no active drag (id=${e.pointerId})`);
        return;
      }
      endDrag(e);
    };

    // On Android Chrome a pointer-driven drag on a touch-action:none surface
    // leaves the browser in a state that swallows the NEXT quick tap's
    // synthesized `click` (a browser-level tap suppression, independent of navi).
    // Calling preventDefault on the touchmoves that make up the drag tells the
    // browser the touch is fully consumed, so a tap on e.g. a dialog's Confirm
    // button right after a fling still fires its click. Only while a drag is
    // active, and on touchmove (not touchstart) — the drag IS the move, and
    // preventing touchstart has wider side effects. Requires a non-passive
    // listener. See docs/mobile_touch.md.
    const onTouchMove = (e) => {
      // cancelable=false when the touch landed while a scroll was already in
      // progress (e.g. the page still coasting from a fling): the browser owns
      // that scroll, preventDefault would be a no-op and Chrome logs an
      // intervention warning for the attempt.
      if (drag && e.cancelable) {
        e.preventDefault();
      }
    };

    // A press ANYWHERE outside the wheel while it's coasting settles it now, so
    // that press (a tap on a dialog button, a click-outside) lands on a stable
    // surface instead of one a late momentum re-render would move. Capture phase
    // so it runs before the target's own handlers.
    const onDocumentPointerDown = (e) => {
      if (el.contains(e.target)) {
        return; // presses inside the wheel are handled by onPointerDown above
      }
      commitIfAnimating();
    };
    document.addEventListener("pointerdown", onDocumentPointerDown, {
      capture: true,
    });

    vp.addEventListener("wheel", onWheel, { passive: false });
    vp.addEventListener("pointerdown", onPointerDown);
    vp.addEventListener("pointermove", onPointerMove);
    vp.addEventListener("pointerup", onPointerUp);
    vp.addEventListener("pointercancel", onPointerUp);
    vp.addEventListener("touchmove", onTouchMove, { passive: false });
    // Losing capture (Esc, the browser stealing the pointer, a torn-down node)
    // ends the gesture too — otherwise the drag would stay latched.
    vp.addEventListener("lostpointercapture", onPointerUp);
    el.addEventListener("navi_scroll", onNaviScroll);
    return () => {
      clearTimeout(settleTimer);
      stopClaimingGesture();
      cancelAnim();
      document.removeEventListener("pointerdown", onDocumentPointerDown, {
        capture: true,
      });
      vp.removeEventListener("wheel", onWheel);
      vp.removeEventListener("pointerdown", onPointerDown);
      vp.removeEventListener("pointermove", onPointerMove);
      vp.removeEventListener("pointerup", onPointerUp);
      vp.removeEventListener("pointercancel", onPointerUp);
      vp.removeEventListener("touchmove", onTouchMove);
      vp.removeEventListener("lostpointercapture", onPointerUp);
      el.removeEventListener("navi_scroll", onNaviScroll);
    };
  }, [isLoop, isHorizontal, interactive]);
};

// Keyboard: the spinbutton container is the single focusable element. The
// main-axis arrows step the value by one row (a fast, focus-free value change,
// unlike a radio group that moves DOM focus per step); the value updates
// immediately (for AT) while the row glides to center. Home/End jump to the ends.
// Keys the wheel doesn't step on (Enter, Escape, …) are forwarded to the facade
// input handler so the wheel submits/cancels like any control. Cross-axis arrows
// are left for the WheelGroup to move focus between wheels.
const useWheelKeyboard = ({
  ref,
  isHorizontal,
  isLoop,
  interactive,
  trackedItemsRef,
  hostKeyDownRef,
  attemptInteraction,
  glideToIndex,
  stepTarget,
}) => {
  useLayoutEffect(() => {
    const el = ref.current;
    const vp = el.querySelector(".navi_wheel_viewport");
    const prevKey = isHorizontal ? "ArrowLeft" : "ArrowUp";
    const nextKey = isHorizontal ? "ArrowRight" : "ArrowDown";
    const stepKeys = new Set([prevKey, nextKey, "Home", "End"]);
    const onKeyDown = (e) => {
      if (!stepKeys.has(e.key)) {
        // Keys the wheel doesn't step on (Enter, Escape, …) go to the facade
        // input handler so the wheel behaves like any other control: Enter
        // submits the enclosing form or sends the enclosing picker, Escape
        // closes it. See hostKeyDownRef above.
        hostKeyDownRef.current?.(e);
        return;
      }
      // Swallow the key in both branches (so arrows never scroll the page); a
      // blocked wheel (readonly is focusable, so arrows can reach it) pops the
      // matching callout instead of stepping.
      attemptInteraction({
        event: e,
        name: "step",
        allowed: () => {
          e.preventDefault();
          if (e.key === "Home" || e.key === "End") {
            const count = trackedItemsRef.current.length;
            if (!count) {
              return;
            }
            glideToIndex(vp, e.key === "Home" ? 0 : count - 1, e);
          } else {
            // Steps from the TARGET, so a second press mid-glide accumulates (the
            // spring accelerates toward the farther target).
            stepTarget(vp, e.key === nextKey ? 1 : -1, e);
          }
        },
        prevented: () => {
          e.preventDefault();
        },
      });
    };
    el.addEventListener("keydown", onKeyDown);
    return () => {
      el.removeEventListener("keydown", onKeyDown);
    };
  }, [isHorizontal, interactive, isLoop]);
};

function WheelUI(props) {
  import.meta.css = css;
  const {
    ref,
    visibleCount = 3,
    itemHeight,
    itemWidth,
    bounded,
    horizontal,
    glass,
    frameBorder,
    zoom,
    glideSpeed = WHEEL_GLIDE_SPEED,
    type,
    style,
  } = props;
  const group = useContext(WheelGroupContext);
  const isHorizontal = Boolean(horizontal ?? group?.horizontal);
  // A wheel turns by default; `bounded` gives it fixed ends (no wrap).
  const isLoop = !bounded;
  // Glass: frost the neighbouring rows so the center reads as a clear "window"
  // (like the iOS picker). frameBorder lines the window edges (independent).
  // Both inherited from a WheelGroup so a whole group is styled with one prop.
  const showGlass = Boolean(glass ?? group?.glass);
  const showFrameBorder = Boolean(frameBorder ?? group?.frameBorder);
  // zoom: true takes the default factor, a number IS the factor (1.6 = 60%
  // bigger); either way it is inherited from a WheelGroup when not set here.
  const zoomResolved = zoom ?? group?.zoom;
  const showZoom = Boolean(zoomResolved);
  const zoomFactor =
    typeof zoomResolved === "number" ? zoomResolved : undefined;
  // A group bounded on its whole value (WheelGroup min/max) is told what this
  // wheel holds, and answers which of its rows go past the bound.
  const bounds = group?.bounds;
  const name = props.name;
  const boundsTracked = Boolean(bounds && name);
  if (boundsTracked) {
    bounds.register(name, ref);
  }
  const isRowUnavailable = boundsTracked
    ? (value) => bounds.isRowPastBound(name, value)
    : undefined;

  // Collect every Wheel.Item's {value, label, itemProps} in order, robustly
  // (children may be wrapped). This ordered list is the source of truth for the
  // whole wheel — the rendered rows are a small recycled window over it.
  const tracker = useItemTracker();
  // The order is read from the markers the items leave in the DOM, not from the
  // order they render in: an item whose props did not change may skip a render
  // (signals' shouldComponentUpdate), and a render count would then rank the
  // ones that did render first.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const ids = [];
    for (const marker of el.querySelectorAll("[data-navi-wheel-item]")) {
      ids.push(marker.getAttribute("data-navi-wheel-item"));
    }
    tracker.setOrder(ids);
  });
  const trackedItems = tracker.itemsSignal.value;
  const trackedItemsRef = useRef(trackedItems);
  trackedItemsRef.current = trackedItems;

  // Virtualization: render only visibleCount + 2 rows (one buffer each side to
  // cover the partial rows a scroll reveals + a re-render's one-frame lag) and
  // recycle them. `centerRowSignal` holds the row currently at the center
  // (round(pos / itemSize)); it changes only when the wheel crosses a row (not
  // every frame), so the window re-renders on demand, not per frame. WheelWindow
  // owns both its size and its top slot (base), derived from that row and from the
  // items it reads off the tracker itself — see its own comment. The per-frame
  // transform is imperative (--wheel-offset); renderedBaseRef mirrors the base the
  // DOM shows so the transform stays consistent with it.
  const centerRowSignal = useSignal(0);
  const renderedBaseRef = useRef(0);
  // Row size in px, measured once from a rendered slot (rows are uniform).
  const itemSizeRef = useRef(0);

  // A single value control backed by a hidden input (facade pattern, like
  // Picker): `ref` is the visible spinbutton container; `inputRef` the hidden
  // <input> holding the value for the form.
  //
  // type="navi_js" is what keeps the value TYPED end to end. Wheel.Item values
  // are arbitrary JS (numbers, ISO strings, day objects…); a plain text input
  // would let readControlValue read them back as DOM strings — the framework
  // re-syncs uiState from the input after every change, so `9` would come back as
  // "9" and action/aria would see a string. navi_js makes readControlValue return
  // the controller's real JS value instead (same mechanism Picker uses for its
  // complex values). The wheel's own `type` prop ("integer", "day"…) is a
  // rendering hint kept on the container (data-wheel-type), never on the input.
  const inputRef = useRef(null);
  // A signal with a default of its own seeds `defaultValue` here as it does on
  // an input or a picker (see seedDefaultValueFromSignal): the wheel then starts
  // on it while staying uncontrolled, so a form reads what it shows as an answer
  // one can send rather than as a value it already holds.
  seedDefaultValueFromSignal(props);
  const [controlRootProps, controlHostProps, { facadeController }] =
    useControlFacadeProps(
      {
        ...props,
        ref: inputRef,
        type: "navi_js",
        // uiAction fires live (every center-crossing, via setPos live reports);
        // the committed action must fire only when the wheel stabilizes. "custom"
        // stops setUIState from auto-firing the action on every value change, so
        // the live reports are uiAction-only; commitSelection then dispatches the
        // action explicitly on settle. A caller can still override actionEvent.
        actionEvent: props.actionEvent ?? "custom",
      },
      {
        controlType: "input",
        // The host is the hidden input carrying the value: the container is
        // what is focused and spun, and the spinbutton its name has to name.
        listenersOn: "root",
        nameOn: "root",
      },
    );
  const uiStateController = getUIStateControllerById(controlHostProps.id);
  // The action above waits for a settle, which a value set by a command does
  // not make (see commanded_change.js).
  uiStateController.sendsCommandedChange = props.actionEvent === undefined;
  const { basePseudoState, children } = controlHostProps;
  // The facade's own keydown handler (Enter → submit form / send picker, Escape
  // → close, …) is wired to the hidden input, which is never focused (focus is
  // on the spinbutton container). Held in a ref so the container's keydown
  // effect can forward the keys it doesn't handle to it — mirroring how
  // picker.jsx re-dispatches bubbling keydowns to its input. Recreated each
  // render, so a stable ref (not a dependency) keeps the effect from re-binding.
  const hostKeyDownRef = useRef();
  hostKeyDownRef.current = controlHostProps.onKeyDown;
  const loading = basePseudoState[":-navi-loading"];
  const readOnly = basePseudoState[":read-only"];
  const disabled = basePseudoState[":disabled"];
  // Scroll/arrows/clicks must not change a readonly, disabled or loading (busy)
  // wheel — the controlled value stays authoritative and any scroll springs back
  // to it. Interaction attempts still go through the gate (attemptInteraction) so
  // the matching readonly/disabled/busy callout is shown.
  const interactive = !readOnly && !disabled && !loading;
  // The typed selected value (see the navi_js note above): what the rest of the
  // file compares (compareTwoJsValues) and exposes (action/uiAction, aria).
  const currentValue = uiStateController.uiState;
  for (const key of WHEEL_OWN_PROP_KEYS) {
    delete controlRootProps[key];
  }

  // Wheel-motion lifecycle logging, under the navi "[scroll]" debug category
  // (enable via <NaviDebug debugScroll> / debugAll). Logs drag/catch/settle/
  // commit so the wheel's animation phases are readable — e.g. to see the
  // momentum window that follows a fling.
  const debugScroll = useDebugScroll();

  // Long-lived event effects (keydown, pointer/wheel) are bound once but read the
  // value and item list here; a plain closure would freeze the mount render's
  // values (empty item list, initial value) and later clear or mis-map the
  // selection. Refs keep the mapping helpers reading fresh data.
  const currentValueRef = useRef(currentValue);
  currentValueRef.current = currentValue;

  // Ask the framework to change the value; the controlled value / action flow
  // then updates uiState, which syncCenterToSelection reacts to. Callers reach
  // this only when interactive (the gate blocks readonly/disabled/busy upstream).
  const requestSelectValue = (newValue, event) => {
    if (compareTwoJsValues(newValue, currentValueRef.current)) {
      return;
    }
    dispatchRequestSetUIState(inputRef.current, newValue, { event });
  };

  // Gate a user gesture (scroll, drag, tap, arrow) through the framework's
  // interactivity check. When the wheel is readonly/disabled/busy the gate pops
  // the matching callout and runs `prevented`; otherwise it runs `allowed`. One
  // path covers all three blocked states. Params are forwarded to
  // dispatchRequestInteraction verbatim — { event, name, allowed, prevented }.
  //
  // Do NOT preventDefault the event before calling this: the gate refuses an
  // already-defaultPrevented event, so it would read every gesture as blocked.
  // preventDefault inside `allowed`/`prevented` once we know what to do with it.
  const attemptInteraction = (params) => {
    dispatchRequestInteraction(inputRef.current, params);
  };

  // Map a value to its index in the tracked list (the selection is one value,
  // located in the ordered data — not a DOM row). -1 when absent.
  const getIndexForValue = (value) => {
    return trackedItemsRef.current.findIndex((it) =>
      compareTwoJsValues(it.value, value),
    );
  };

  // What the spinbutton announces. currentValue is already the typed item value.
  // aria-valuenow carries it whether numeric or a short string (e.g. "M"); a
  // richer label ("Monday, July 28") goes on aria-valuetext. When every item is
  // numeric, aria-valuemin/valuemax bound the range for assistive tech.
  const selectedTracked = trackedItems.find((it) =>
    compareTwoJsValues(it.value, currentValue),
  );
  const ariaValueNow =
    typeof currentValue === "number" || typeof currentValue === "string"
      ? currentValue
      : undefined;
  let ariaValueText;
  if (selectedTracked && typeof selectedTracked.label === "string") {
    ariaValueText = selectedTracked.label;
  } else {
    ariaValueText = undefined;
  }
  const numericRange = getNumericRange(trackedItems);

  // The value index we are heading to (the glide/selection target). Guards the
  // effects so an external value change (or the initial mount) scrolls into place,
  // while our own scroll-driven selection does not scroll a second time. Holds the
  // TARGET so rapid inputs step from it and accumulate. null = nothing pending.
  const centeredIndexRef = useRef(null);
  // The wheel does NOT use native scroll. `posRef` is our own virtual scroll
  // position (px, main axis); the list track is translated by -pos. This is the
  // single source of truth, wrapped modulo the real-list extent in loop mode, so
  // there is no physical scroll edge to get stuck at.
  const posRef = useRef(0);
  // momentumRef: the fling/settle rAF (velocity decay → snap).
  const momentumRef = useRef(null);
  // The discrete glide is a spring toward targetPosRef: arrow keys and clicks set
  // the target (accumulating — each press/click moves it another row), and one
  // rAF loop (glideRef) chases it. The chase LAGS the target on purpose, so N fast
  // inputs land N rows away and the animation catches up; a farther target springs
  // faster, so a second press mid-glide reads as accelerating, not restarting.
  const targetPosRef = useRef(null);
  const glideRef = useRef(null);
  // Who aimed the running glide. A value set from outside (`--navi-update:smooth`)
  // is already committed by whoever set it: the wheel only catches up with it,
  // and its arrival must not be reported as a settle — no navi_wheel_settle, no
  // action. A user input is the opposite: its arrival IS the settle. Written at
  // every motion start (settle, glideTo).
  const glideFromOutsideRef = useRef(false);
  // How the value that just arrived asked to be shown. A set request can say
  // `behavior: "smooth"` (what `--navi-update:smooth` puts on it); the wheel
  // then scrolls to the value instead of swapping the digits. Read off the
  // navi_ui_state_change the controller dispatches — the request may have
  // reached this wheel through a group distributing to its children, so it is
  // looked up along the event chain. Consumed by the sync effect below.
  const pendingBehaviorRef = useRef(null);
  const onUIStateChange = (e) => {
    const setRequest = findEvent(e, "navi_set_ui_state");
    pendingBehaviorRef.current = setRequest ? setRequest.detail.behavior : null;
    if (boundsTracked) {
      bounds.report(name, e.detail.value);
    }
  };
  // What the wheel starts on, which no change announces.
  useLayoutEffect(() => {
    if (boundsTracked) {
      bounds.report(name, currentValueRef.current);
    }
  });
  // The glide loop is bound once (mount effect) but the speed can change live
  // (e.g. a demo control) — read it through a ref so it uses the latest.
  const glideSpeedRef = useRef(glideSpeed);
  glideSpeedRef.current = glideSpeed;

  const styleWithVars = {
    "--wheel-visible-count": visibleCount,
    ...(itemHeight === undefined
      ? {}
      : {
          "--wheel-item-height":
            typeof itemHeight === "number" ? `${itemHeight}px` : itemHeight,
        }),
    ...(itemWidth === undefined
      ? {}
      : {
          "--wheel-item-width":
            typeof itemWidth === "number" ? `${itemWidth}px` : itemWidth,
        }),
    ...(zoomFactor === undefined ? {} : { "--wheel-zoom": zoomFactor }),
    ...style,
  };

  // Main-axis size of the viewport, from the orientation. Cached like the row
  // size: applyOffset runs right after each window commit, where reading the
  // box would force a layout at every row crossing. The observer below keeps it
  // current; 0 (no box yet) is never kept, so the next read measures again.
  const viewportSizeRef = useRef(0);
  const measureViewportMain = (vp) =>
    isHorizontal ? vp.clientWidth : vp.clientHeight;
  const viewportMain = (vp) => {
    if (viewportSizeRef.current > 0) {
      return viewportSizeRef.current;
    }
    const size = measureViewportMain(vp);
    if (size > 0) {
      viewportSizeRef.current = size;
    }
    return size;
  };

  // Row size (px). Rows are uniform, so one measurement (cached) drives all the
  // geometry — positions are then computed from value indices, not read off the
  // DOM. Measured from a rendered window slot; refreshed while still 0.
  const getItemSize = (vp) => {
    if (itemSizeRef.current > 0) {
      return itemSizeRef.current;
    }
    const slot = vp.querySelector(".navi_wheel_item");
    const size = slot
      ? isHorizontal
        ? slot.offsetWidth
        : slot.offsetHeight
      : 0;
    if (size > 0) {
      itemSizeRef.current = size;
    }
    return size;
  };

  const getViewport = () => ref.current?.querySelector(".navi_wheel_viewport");

  const clampNumber = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  // An index wrapped into [0, count) when looping, else clamped.
  const wrapIndex = (index) => {
    const count = trackedItemsRef.current.length;
    if (count === 0) {
      return 0;
    }
    return isLoop
      ? ((index % count) + count) % count
      : clampNumber(index, 0, count - 1);
  };

  // Push the current position onto the track and re-render the recycled window ON
  // DEMAND. Every frame the transform (--wheel-offset) is updated imperatively
  // (cheap); the window's slot VALUES re-render only when the top value index
  // changes (i.e. we cross a row), via baseIndexSignal. renderedBaseRef mirrors
  // the base the DOM currently shows, so the imperative transform stays consistent
  // with it even when a re-render lags a frame — the buffer row absorbs the gap.
  // The transform that positions the track so the value at pos/itemSize sits in
  // the center window, given the base value the DOM currently shows
  // (renderedBaseRef). Snap to a whole pixel (a transformed row's text renders 1px
  // off a static element at a half-pixel; the separators share this line-height to
  // match the grid).
  const applyOffset = (vp) => {
    const size = getItemSize(vp);
    if (size === 0) {
      return;
    }
    const t =
      viewportMain(vp) / 2 -
      size / 2 -
      posRef.current +
      renderedBaseRef.current * size;
    // On the viewport, so both layers' tracks read the same value.
    vp.style.setProperty("--wheel-offset", `${Math.round(t)}px`);
    // Relative to the base the DOM shows, like the offset, so a row's
    // --wheel-distance matches where it is drawn even while a re-render lags.
    // Read off pos rather than the rounded offset: whole numbers at rest.
    const centerSlot = posRef.current / size - renderedBaseRef.current;
    vp.style.setProperty(
      "--wheel-center-slot",
      String(Math.round(centerSlot * 1000) / 1000),
    );
  };
  const renderPos = (vp) => {
    const size = getItemSize(vp);
    const count = trackedItemsRef.current.length;
    if (size === 0 || count === 0) {
      return;
    }
    // Publish the center row; WheelWindow turns it into the top slot (base). The
    // signal only fires on a row change, so the window re-renders on demand.
    const row = Math.round(posRef.current / size);
    if (row !== centerRowSignal.peek()) {
      centerRowSignal.value = row;
    }
    applyOffset(vp);
  };
  // The window subcomponent calls this once it has committed a new base to the
  // DOM: sync renderedBaseRef then re-apply the offset so the imperative transform
  // matches the freshly rendered rows within the same frame (no jump).
  const commitRenderedBase = (base) => {
    renderedBaseRef.current = base;
    const vp = getViewport();
    if (vp) {
      applyOffset(vp);
    }
  };
  // Refreshes the cached viewport size (see viewportMain). Read in the observer
  // callback, where the layout is already clean. A new size moves the center
  // window, so the offset is re-applied with it.
  useLayoutEffect(() => {
    const vp = getViewport();
    viewportSizeRef.current = 0;
    const resizeObserver = new ResizeObserver(() => {
      viewportSizeRef.current = measureViewportMain(vp);
      applyOffset(vp);
    });
    resizeObserver.observe(vp);
    return () => {
      resizeObserver.disconnect();
    };
  }, [isHorizontal]);

  // The value index at the center for the current position.
  const centeredIndex = (vp) => {
    const size = getItemSize(vp);
    return size === 0 ? 0 : wrapIndex(Math.round(posRef.current / size));
  };

  // The canonical position that centers value `index` (index * itemSize). For a
  // loop, glideTargetFor picks the copy nearest the current pos so a wrap goes the
  // short way round instead of unwinding the whole list.
  const centerPosFor = (vp, index) => index * getItemSize(vp);
  const glideTargetFor = (vp, index) => {
    const canonical = centerPosFor(vp, index);
    const span = trackedItemsRef.current.length * getItemSize(vp);
    if (!isLoop || span === 0) {
      return canonical;
    }
    return canonical + Math.round((posRef.current - canonical) / span) * span;
  };

  // Nearest whole-row position to `pos` (rows are spaced by itemSize).
  const snapPosToRow = (vp, pos) => {
    const size = getItemSize(vp);
    return size === 0 ? pos : Math.round(pos / size) * size;
  };

  // Bounded: clamp so the first/last value can't be scrolled past center. A loop
  // never clamps — its position is free and folds back to a canonical value on
  // settle (commitSelection) so it can't drift unbounded.
  const clampPos = (vp) => {
    const size = getItemSize(vp);
    const count = trackedItemsRef.current.length;
    if (count === 0 || size === 0) {
      return;
    }
    posRef.current = clampNumber(posRef.current, 0, (count - 1) * size);
  };

  // `live` (user scrubs: drag, momentum, wheel scroll) reports the value as each
  // item crosses the center, so uiAction tracks the wheel in real time — like
  // every other control. The committed action still fires only once it settles
  // (commitSelection). A programmatic move (centerOnIndex on an external value
  // sync) omits it, so scrolling the wheel into place doesn't echo the value
  // back out.
  const setPos = (vp, pos, { live = false } = {}) => {
    posRef.current = pos;
    if (!isLoop) {
      clampPos(vp);
    }
    renderPos(vp);
    if (live && interactive) {
      const index = centeredIndex(vp);
      if (index !== centeredIndexRef.current) {
        const item = trackedItemsRef.current[index];
        if (item) {
          // Keep centeredIndexRef in step so the every-render
          // syncCenterToSelection doesn't read this as an external change and
          // fight the in-progress motion.
          centeredIndexRef.current = index;
          requestSelectValue(item.value, new CustomEvent("navi_wheel_scrub"));
        }
      }
    }
  };

  // Returns whether it actually interrupted a motion in flight — lets the caller
  // tell a fresh gesture from one that "caught" a spinning/gliding wheel.
  const cancelAnim = () => {
    let interrupted = false;
    if (momentumRef.current !== null) {
      cancelAnimationFrame(momentumRef.current);
      momentumRef.current = null;
      interrupted = true;
    }
    if (glideRef.current !== null) {
      cancelAnimationFrame(glideRef.current);
      glideRef.current = null;
      targetPosRef.current = null;
      interrupted = true;
    }
    return interrupted;
  };

  // After motion stops: fold a looped position back to the centered value's
  // canonical spot (index*itemSize) so it can't drift unbounded, then select it.
  // The fold happens here at rest, atomically with the settle re-render, so the
  // window/transform stay consistent (no mid-glide fold).
  const commitSelection = (vp) => {
    const size = getItemSize(vp);
    const count = trackedItemsRef.current.length;
    if (size === 0 || count === 0) {
      return;
    }
    const index = centeredIndex(vp);
    if (isLoop) {
      posRef.current = index * size;
      renderPos(vp);
    }
    centeredIndexRef.current = index;
    if (!interactive || glideFromOutsideRef.current) {
      return;
    }
    const settleEvent = new CustomEvent("navi_wheel_settle");
    if (!isDebugNoop(debugScroll)) {
      debugScroll(
        `settle: committed → ${trackedItemsRef.current[index].value}`,
      );
    }
    requestSelectValue(trackedItemsRef.current[index].value, settleEvent);
    // The value is now stable → commit the action. The wheel runs actionEvent
    // "custom" (see the facade above) so setUIState during the motion only fired
    // uiAction; here we fire the action explicitly, once, on the settled value.
    const input = inputRef.current;
    if (input) {
      // Said out loud too, OUTSIDE the action pipeline: the action above goes
      // through the gates (validity included), and what listens to a settle
      // may be exactly the thing that RESTORES validity — a range's other
      // bound giving way (see TimeRangeWheel) cannot wait on a gate that
      // refuses invalid values. Bubbles, so a group holding this wheel hears
      // it without knowing where the wheel sits.
      dispatchPublicCustomEvent(input, "navi_wheel_settle", {
        value: trackedItemsRef.current[index].value,
        event: settleEvent,
      });
      dispatchRequestAction(input, { event: settleEvent });
    }
  };

  // If the wheel is still coasting (momentum or glide), stop and commit NOW.
  // Used when the user presses somewhere else: the coast keeps re-rendering the
  // surface for up to a second, and on touch the tap's `click` is dispatched a
  // beat after `pointerup` — long enough for one of those re-renders to move the
  // element under the pending click, so the browser drops it (visible on mobile:
  // press a dialog button right after a fling and nothing happens). Committing
  // on the press settles the DOM up front, before the tap completes.
  const commitIfAnimating = () => {
    const animating = momentumRef.current !== null || glideRef.current !== null;
    // Logs on every press outside the wheel — tells us whether a tap on a dialog
    // button lands while the wheel is still coasting (animating=true) or after it
    // already settled (animating=false), which decides where the dropped click
    // comes from.
    debugScroll(`external press while wheel animating=${animating}`);
    if (!animating) {
      return;
    }
    const vp = getViewport();
    if (!vp) {
      return;
    }
    cancelAnim();
    commitSelection(vp);
  };

  // Glide toward `target` with a spring: one rAF loop chases targetPosRef, moving
  // a fraction of the remaining distance each frame (so it eases out into place)
  // and continuing from wherever it is when the target moves (so a second input
  // mid-glide accelerates toward the farther target instead of restarting). The
  // position runs free (the window recycles values as it goes); it commits and
  // folds back to a canonical spot on arrival.
  const glideStep = (vp, prevTime) => {
    const now = performance.now();
    const dt = clampNumber(now - prevTime, 0, 32);
    const target = targetPosRef.current;
    if (target === null) {
      glideRef.current = null;
      return;
    }
    const dist = target - posRef.current;
    // < ~half a pixel from target → snap, commit, done.
    if (Math.abs(dist) < 0.4) {
      posRef.current = target;
      targetPosRef.current = null;
      glideRef.current = null;
      renderPos(vp);
      commitSelection(vp);
      return;
    }
    // Frame-rate-independent spring. Stiffness scales with glideSpeed so the demo
    // control still slows it down; a farther target moves faster (distance × factor).
    const factor = 1 - Math.pow(1 - glideSpringFactor(), dt / 16);
    posRef.current += dist * factor;
    renderPos(vp);
    glideRef.current = requestAnimationFrame(() => glideStep(vp, now));
  };
  // Spring stiffness (fraction of remaining distance per ~frame). Scales with the
  // glide speed so slower = gentler chase; clamped so it never crawls or snaps.
  const glideSpringFactor = () =>
    clampNumber(glideSpeedRef.current * 1.4, 0.06, 0.45);
  const glideTo = (vp, target, { fromOutside = false } = {}) => {
    // A discrete glide overrides any fling momentum.
    if (momentumRef.current !== null) {
      cancelAnimationFrame(momentumRef.current);
      momentumRef.current = null;
    }
    targetPosRef.current = target;
    // A user input anywhere in the movement makes its arrival a user settle;
    // an outside value re-aiming a glide the user started never takes that
    // away from them (their tap still has to be answered with a settle).
    if (glideRef.current === null || !fromOutside) {
      glideFromOutsideRef.current = fromOutside;
    }
    if (glideRef.current === null) {
      debugScroll("glide: start");
      glideRef.current = requestAnimationFrame(() =>
        glideStep(vp, performance.now()),
      );
    }
    // else: the loop is already running and will chase the updated target — no
    // restart, so rapid inputs read as one accelerating motion, not a stutter.
  };

  // Settle after user input (fling or idle): a single continuous motion that
  // decays the initial velocity, then — once slow — springs into the nearest row
  // center. Momentum and snap are the same loop, so it eases into place instead
  // of momentum-then-abrupt-jump. Velocity is capped so even a violent fling
  // overshoots only a handful of rows (a picker isn't a free-scrolling list).
  const settle = (vp, velocity) => {
    cancelAnim();
    glideFromOutsideRef.current = false;
    debugScroll(`settle: momentum start (v=${velocity}px/ms)`);
    // A drag fling: allow the full swipe velocity (see WHEEL_FLING_MAX_VELOCITY)
    // so a hard swipe carries across the list instead of being clipped to a few
    // rows. The mouse wheel never reaches here (it uses wheelSettle/glide).
    let v = clampNumber(
      velocity,
      -WHEEL_FLING_MAX_VELOCITY,
      WHEEL_FLING_MAX_VELOCITY,
    );
    let last = performance.now();
    let snapping = Math.abs(v) < WHEEL_SNAP_VELOCITY;
    const step = (now) => {
      const dt = clampNumber(now - last, 0, 32);
      last = now;
      if (!snapping) {
        v *= Math.pow(WHEEL_DECAY, dt / 16);
        setPos(vp, posRef.current + v * dt, { live: true });
        if (Math.abs(v) < WHEEL_SNAP_VELOCITY) {
          snapping = true;
        }
        momentumRef.current = requestAnimationFrame(step);
        return;
      }
      const snapTo = snapPosToRow(vp, posRef.current);
      const dist = snapTo - posRef.current;
      if (Math.abs(dist) < 0.4) {
        setPos(vp, snapTo, { live: true });
        momentumRef.current = null;
        commitSelection(vp);
        return;
      }
      setPos(vp, posRef.current + dist * WHEEL_SPRING_FACTOR, { live: true });
      momentumRef.current = requestAnimationFrame(step);
    };
    momentumRef.current = requestAnimationFrame(step);
  };

  // Wheel gesture end: land on the row the scroll was heading for. The position
  // is biased by the last scroll velocity before snapping, so a flick that stopped
  // just short of the next row still lands ON it (never snaps backward), and the
  // glide there decelerates as the motion dies — no separate spring-to-nearest, no
  // long idle wait. velocity is px/ms, signed with the scroll direction.
  // `forcedTarget` (px) overrides the projection — used by the first event of a
  // gesture to always advance one item, however small the delta (see onWheel).
  const wheelSettle = (vp, velocity, forcedTarget) => {
    cancelAnim();
    const size = getItemSize(vp);
    if (size === 0) {
      return;
    }
    let target =
      forcedTarget !== null && forcedTarget !== undefined
        ? forcedTarget
        : snapPosToRow(vp, posRef.current + velocity * WHEEL_MOMENTUM_MS);
    // Bounded: never glide past the first/last row. glideStep sets pos directly
    // (no setPos clamp), so a high leftover velocity — e.g. flicking hard to the
    // end then whipping the mouse off the wheel before it decays — would otherwise
    // project a target beyond the end and leave the wheel overscrolled there.
    if (!isLoop) {
      const count = trackedItemsRef.current.length;
      target = clampNumber(target, 0, (count - 1) * size);
    }
    glideTo(vp, target);
  };

  // Center value `index` for a value the wheel did not choose itself (first
  // display, a value set from outside). "smooth" glides to the nearest copy
  // (glideTargetFor) so a wrap goes the short way, and arrives silently (see
  // glideFromOutsideRef); "auto" puts the row in place at once, stopping
  // whatever was moving so no glide lands on top of it a frame later.
  const centerOnIndex = (vp, index, behavior) => {
    const target = glideTargetFor(vp, index);
    if (behavior === "smooth") {
      glideTo(vp, target, { fromOutside: true });
    } else {
      cancelAnim();
      setPos(vp, target);
    }
  };

  // Select value `index`: update the value immediately (so N inputs land N rows
  // away right now) and glide there (the animation lags and catches up).
  // centeredIndexRef holds the TARGET so the next input steps from it — rapid
  // inputs accumulate.
  const glideToIndex = (vp, index, event) => {
    centeredIndexRef.current = index;
    requestSelectValue(trackedItemsRef.current[index].value, event);
    glideTo(vp, glideTargetFor(vp, index));
  };
  // Index we are heading to (the target, not the mid-glide visual center).
  const currentTargetIndex = (vp) => {
    let index = centeredIndexRef.current;
    if (index === null) {
      index = getIndexForValue(currentValueRef.current);
    }
    if (index < 0 || index === null) {
      index = centeredIndex(vp);
    }
    if (index < 0) {
      index = 0;
    }
    return index;
  };
  // Move the target by `offset` rows (arrow key = ±1, click = its distance from
  // the center window). Relative to the current target so it accumulates.
  const stepTarget = (vp, offset, event) => {
    if (trackedItemsRef.current.length === 0) {
      return;
    }
    const index = currentTargetIndex(vp);
    glideToIndex(vp, wrapIndex(index + offset), event);
  };

  // Sync the center with the current value — used on first display and whenever
  // the controlled value changes from outside.
  const syncCenterToSelection = (viewportEl, behavior) => {
    // A fling in flight reports its own value at every row crossing and commits
    // on settle: the finger that threw it owns the wheel until then, and a value
    // arriving meanwhile is re-stated by the next crossing anyway. A glide is
    // different: its target is re-aimed below (glideTo never restarts the
    // loop), so a value set from outside mid-glide is where the wheel ends up.
    if (momentumRef.current !== null) {
      return;
    }
    if (trackedItemsRef.current.length === 0) {
      return;
    }
    // Without a box (display: none, rows not laid out yet) every position below
    // multiplies by an item size of 0: nothing can be placed. Leave
    // centeredIndexRef null rather than claim a row is centered, so the render
    // that brings the wheel back on screen doesn't read it as "already there".
    if (getItemSize(viewportEl) === 0) {
      centeredIndexRef.current = null;
      return;
    }
    let selectedIndex = getIndexForValue(currentValueRef.current);
    if (selectedIndex < 0) {
      selectedIndex = 0;
    }
    if (selectedIndex === centeredIndexRef.current) {
      return;
    }
    centeredIndexRef.current = selectedIndex;
    centerOnIndex(viewportEl, selectedIndex, behavior);
  };
  // The deferred re-center below fires a frame later, by which point the items
  // have registered and the value has resolved; a closure would still hold the
  // mount render's empty item list and re-center on the first row. A ref always
  // points at the current render's syncCenterToSelection.
  const syncCenterToSelectionRef = useRef(null);
  syncCenterToSelectionRef.current = syncCenterToSelection;

  // Initial centering — deferred until the wheel is on screen (offsets need real
  // layout, e.g. not inside a closed popover/dialog).
  useDisplayedLayoutEffect(
    ref,
    (el) => {
      const vp = el.querySelector(".navi_wheel_viewport");
      syncCenterToSelectionRef.current(vp, "auto");
      // Re-center once more after a frame: the first pass can run before the flex
      // rows get their final offsets (or before the items have registered), which
      // would leave the selected value off the center window until the first
      // interaction. Recompute from stable layout so it sits in the window from
      // the start.
      const rafId = requestAnimationFrame(() => {
        centeredIndexRef.current = null;
        syncCenterToSelectionRef.current(vp, "auto");
      });
      return () => {
        cancelAnimationFrame(rafId);
      };
    },
    [],
  );

  // React to controlled value changes coming from outside. The row is put in
  // place at once, unless the request asked for "smooth": the value is already
  // set for whoever reads it, and the wheel scrolls to it so the eye can follow
  // the change (a shortcut button under two wheels: which one moved, and by how
  // much). Never on the first centering (no target yet → nothing to glide from,
  // the displayed effect above handles it), nor under reduced motion.
  useLayoutEffect(() => {
    const requestedBehavior = pendingBehaviorRef.current;
    pendingBehaviorRef.current = null;
    const viewportEl = getViewport();
    if (!viewportEl) {
      return;
    }
    let behavior = "auto";
    if (requestedBehavior === "smooth" && centeredIndexRef.current !== null) {
      const prefersReducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      if (!prefersReducedMotion) {
        behavior = "smooth";
      }
    }
    syncCenterToSelection(viewportEl, behavior);
  });

  useWheelInteractions({
    ref,
    isHorizontal,
    isLoop,
    interactive,
    posRef,
    trackedItemsRef,
    clampNumber,
    attemptInteraction,
    cancelAnim,
    setPos,
    snapPosToRow,
    getItemSize,
    viewportMain,
    settle,
    wheelSettle,
    glideTo,
    stepTarget,
    commitIfAnimating,
    debug: debugScroll,
  });

  useWheelKeyboard({
    ref,
    isHorizontal,
    isLoop,
    interactive,
    trackedItemsRef,
    hostKeyDownRef,
    attemptInteraction,
    glideToIndex,
    stepTarget,
  });

  return (
    <Box
      ref={ref}
      // `size` flows through here (it isn't in WHEEL_OWN_PROP_KEYS): the Box
      // resolves it to font-size — a size token ("xl"), a number (px), or a CSS
      // length. Because the row height is em-based (--wheel-item-height), the
      // whole wheel scales with it. An explicit itemHeight/itemWidth still wins.
      {...controlRootProps}
      baseClassName="navi_wheel_container"
      // A spinbutton: one focusable element, arrows adjust the value. Disabled is
      // not focusable (no tabindex), but the wheel is deliberately NOT inert:
      // scroll/click still reach the interaction gate so the "disabled" callout
      // can be shown (inert would swallow the events silently).
      role="spinbutton"
      tabindex={disabled ? undefined : 0}
      aria-valuenow={ariaValueNow}
      aria-valuetext={ariaValueText}
      aria-valuemin={numericRange ? numericRange.min : undefined}
      aria-valuemax={numericRange ? numericRange.max : undefined}
      aria-disabled={disabled ? "true" : undefined}
      data-horizontal={isHorizontal ? "" : undefined}
      data-glass={showGlass ? "" : undefined}
      data-frame-border={showFrameBorder ? "" : undefined}
      data-zoom={showZoom ? "" : undefined}
      data-wheel-type={type || undefined}
      pseudoClasses={WHEEL_PSEUDO_CLASSES}
      basePseudoState={basePseudoState}
      style={styleWithVars}
    >
      {/* The value lives in this input for the form; the wheel is its facade. An
          invisible overlay (not type=hidden) so it keeps a box the readonly/error
          callout can anchor to. It is not the focus/pointer target: the container
          is the spinbutton, the rows take the clicks. */}
      <Box
        as="input"
        {...controlHostProps}
        onnavi_ui_state_change={onUIStateChange}
        tabindex={-1}
        aria-hidden="true"
        className="navi_wheel_input"
        // Ensure cannot show keyboard on mobile when focused
        readOnly
        data-readonly-forced=""
        // eslint-disable-next-line react/no-children-prop
        children={undefined}
      />
      <div className="navi_wheel_outline_wrapper">
        <LoadingOutline
          loading={loading}
          color="var(--navi-loader-color)"
          inset={-1}
        />
      </div>
      {/* The pointer is this wheel's own: it is spun with a finger, on the axis
          it turns, so a container that travels by drag must not take the
          gesture from under it (see drag_to_travel.js). */}
      <div className="navi_wheel_viewport" data-no-drag-travel="">
        <div className="navi_wheel_pane" data-side="start" />
        {/* Wheel.Item children register their {value,label,itemProps} here and
            render nothing (see WheelItem). The visible rows are the recycled
            window below, filled from that tracked list. */}
        <WheelItemTrackerContext.Provider value={tracker}>
          <ControlFacadeChildrenWrapper facadeController={facadeController}>
            {children}
          </ControlFacadeChildrenWrapper>
        </WheelItemTrackerContext.Provider>
        {/* The same rows twice (see .navi_wheel_layer): the base layer is what
            the user points at and what the fade dims; the center layer repeats
            them clipped to the center window, in the selected colour. */}
        <div className="navi_wheel_layer" data-layer="base">
          <ul className="navi_wheel_list">
            <WheelWindow
              centerRowSignal={centerRowSignal}
              visibleCount={visibleCount}
              tracker={tracker}
              isLoop={isLoop}
              isRowUnavailable={isRowUnavailable}
              onBaseCommit={commitRenderedBase}
            />
          </ul>
        </div>
        <div
          className="navi_wheel_layer"
          data-layer="center"
          aria-hidden="true"
        >
          <ul className="navi_wheel_list">
            <WheelWindow
              centerRowSignal={centerRowSignal}
              visibleCount={visibleCount}
              tracker={tracker}
              isLoop={isLoop}
              isRowUnavailable={isRowUnavailable}
            />
          </ul>
        </div>
        <div className="navi_wheel_pane" data-side="end" />
      </div>
      {/* Outside the viewport: the viewport's fade mask + glass panes must not
          dim the focus ring — it marks the center window, above all of it. */}
      <div className="navi_wheel_focus_ring" />
    </Box>
  );
}
const WHEEL_PSEUDO_CLASSES = [
  ":focus-within",
  ":focus-visible",
  ":read-only",
  ":disabled",
  ":-navi-loading",
];

// The recycled window: a fixed set of `windowSize` <li> slots (one per visible
// row + 2 buffer), keyed by slot position so each DOM node is reused and only its
// content re-renders. `base` (the top slot's value index) and windowSize are both
// derived here rather than upstream, from the items read straight off the tracker:
// this component renders right after the Wheel.Item children, which register
// during their own render, so it can draw the real rows in the very first commit.
// Taking them from the parent instead would mean drawing an empty wheel first (the
// parent renders before its children, and the tracker's signal only lands on a
// microtask) — a wheel with no width, which is enough to misplace whatever sizes
// itself on it, e.g. a dialog centered on its content.
// Each slot shows items[base + slot] (wrapped when looping). It reads
// centerRowSignal, so it re-renders ONLY when the wheel crosses a row, not every
// frame — the per-frame motion is the imperative transform in applyOffset. On each
// new base it calls onBaseCommit so the transform re-syncs to the freshly rendered
// rows same-frame.
const WheelWindow = ({
  centerRowSignal,
  visibleCount,
  tracker,
  isLoop,
  isRowUnavailable,
  onBaseCommit,
}) => {
  // Subscribing is what re-renders this window when items are added or removed
  // later; what to draw right now is read synchronously below.
  // eslint-disable-next-line no-unused-expressions
  tracker.itemsSignal.value;
  const trackedItems = tracker.peekItems();
  const count = trackedItems.length;
  // visibleCount + 2 (one buffer row each side), but never more rows than there
  // are values.
  let windowSize = visibleCount + 2;
  if (windowSize > count) {
    windowSize = count;
  }
  let base = centerRowSignal.value - Math.floor(windowSize / 2);
  // Non-loop: keep the window inside the value range so every slot maps to a real
  // value; the transform then leaves the blank runway above the first / below the
  // last value on its own (no rows are drawn there).
  if (!isLoop && count > 0) {
    base = base < 0 ? 0 : base > count - windowSize ? count - windowSize : base;
  }
  useLayoutEffect(() => {
    // Only the base layer reports; the center layer renders the same window
    // from the same inputs, so one report keeps the transform in sync for both.
    onBaseCommit?.(base);
  });
  const slots = [];
  for (let slot = 0; slot < windowSize; slot++) {
    let index = base + slot;
    if (isLoop) {
      index = ((index % count) + count) % count;
    }
    const item = trackedItems[index];
    slots.push(
      <Box
        as="li"
        key={slot}
        {...item.itemProps}
        baseClassName="navi_wheel_item"
        // Fixed for this recycled <li> (keyed by slot): see --wheel-distance.
        style={mergeTwoStyles(
          { "--wheel-slot": slot },
          item.itemProps.style,
          "css",
        )}
        data-unavailable={
          isRowUnavailable && isRowUnavailable(item.value) ? "" : undefined
        }
      >
        {item.label}
      </Box>,
    );
  }
  return slots;
};

/**
 * Wheel.Item — a value in a Wheel. Must be used inside <Wheel>.
 *
 * Registration only: it records its {value, label, itemProps} with the wheel and
 * renders no row, only a hidden marker the wheel reads its position from. The
 * wheel is virtualized — it renders a small recycled window of rows and fills
 * each from this tracked data — so the value list is the source of truth, not a
 * per-item DOM node. Selection lives on the wheel's value.
 *
 * @type {import("preact").FunctionComponent<{
 *   value: any,
 *   children?: import("preact").ComponentChildren,
 *   [key: string]: any,
 * }>}
 */
export const WheelItem = ({ value, id, children, ...rest }) => {
  const idDefault = useGeneratedId();
  const resolvedId = id || idDefault;
  // Wheel.Item must live inside a Wheel, so the context is always present.
  const tracker = useContext(WheelItemTrackerContext);
  tracker.useTrackItem({
    id: resolvedId,
    value,
    label: children,
    itemProps: rest,
  });
  return <span hidden data-navi-wheel-item={resolvedId} />;
};
Wheel.Item = WheelItem;

/**
 * WheelGroup — lays out several Wheels side by side with separators between
 * them (e.g. a "HH : MM : SS" time picker, or "9 hours 30 minutes").
 *
 * Put <Wheel> and <WheelGroup.Separator> as direct children. Separators take
 * their natural content width. No spacing by default; to add breathing room, pad
 * each Wheel.Item (it's a Box: paddingX="0.5ch") so the gap stays scrollable.
 * `spacing` is just the Box flex gap between children (a layout gap, not padding).
 *
 * @type {import("preact").FunctionComponent<{
 *   horizontal?: boolean,
 *   min?: { [wheelName: string]: any },
 *   max?: { [wheelName: string]: any },
 *   children?: import("preact").ComponentChildren,
 *   [key: string]: any,
 * }>}
 * @param {{ [wheelName: string]: any }} [props.min] - The smallest value the
 *   wheels may make together, said part by part — `{ hours: 0, minutes: 15 }`
 *   for "15 minutes at least". Compared in the order the wheels stand, each
 *   part with `<`, so a later part only counts while the earlier ones sit on
 *   the bound; a part the bound leaves out allows anything. The rows that would
 *   go past it are drawn pale, and a wheel landing past it brings the group
 *   back to it: with the hours on 0, the minute wheel landing on 0 glides to
 *   15. `max` is its twin ("21:00 at the latest").
 * @param {boolean} [props.horizontal] - Stack the (horizontal) wheels vertically instead of in a row.
 * @param {boolean} [props.glass] - Frost every wheel's neighbouring rows (see Wheel's glass prop) with one prop for the whole group.
 * @param {boolean} [props.frameBorder] - Line every wheel's center-window edges with a faint frame (off by default; independent of glass).
 * @param {boolean|number} [props.zoom] - Enlarge the centered value of every wheel (see Wheel's zoom prop) with one prop for the whole group.
 */
export const WheelGroup = (props) => {
  import.meta.css = css;
  // WheelGroup IS a control group: it aggregates its named wheels ("hours",
  // "minutes"…) into one object value, so it can sit directly inside a Form or a
  // Picker with no extra <ControlGroup> wrapper. The wheel-specific presentation
  // props are consumed here; the rest flow into the group hook.
  // `spacing` is NOT consumed here — it flows through to the underlying Box as a
  // plain flex gap between the wheels/separators (not a wheel concept).
  const { horizontal, glass, frameBorder, zoom, min, max, style } = props;
  const defaultRef = useRef(null);
  props.ref = props.ref || defaultRef;
  const groupRef = props.ref;
  const boundsRef = useRef(null);
  const bounded = min !== undefined || max !== undefined;
  if (bounded && !boundsRef.current) {
    boundsRef.current = createWheelGroupBounds();
  }
  const bounds = bounded ? boundsRef.current : null;
  if (bounds) {
    bounds.min = min;
    bounds.max = max;
  }
  // Brought back to the bound as a wheel settles past it, and before anything
  // hears that settle: in the capture phase, ahead of a listener on this very
  // element (TimeRangeWheel reading the whole time to keep its bounds apart),
  // and ahead of the action the wheel sends right after.
  useLayoutEffect(() => {
    if (!bounds) {
      return undefined;
    }
    const el = groupRef.current;
    const onSettle = (e) => {
      bounds.bringBackWithin(e);
    };
    el.addEventListener("navi_wheel_settle", onSettle, true);
    return () => {
      el.removeEventListener("navi_wheel_settle", onSettle, true);
    };
  }, [bounds]);

  // Named wheels aggregate into { hours, minutes, … }; a nameless wheel warns
  // (name it or it won't be in the value), same as any control group.
  //
  // `aggregateChildStates`/`distributeChildUIState` turn that into whatever the
  // group really is worth instead — a total in minutes, an ISO duration, a date
  // — one value in both directions, so the group can be driven by a single
  // `value`/`signal` and hand a single value back. Same mechanism InputDuration
  // uses for its own hour/minute/second fields (see input_duration.jsx); passed
  // through rather than fixed here because only the caller knows what two wheels
  // add up to.
  const [controlgroupRootProps, controlgroupProps, childrenWrapperProps] =
    useControlgroupProps(props, {
      allowCapture: true,
      wantRequesterButtonState: true,
      // Its own type, not the generic "control_group": the group IS one
      // control made of parts, and a wheel settling runs the group's own
      // action — the way a radio checking runs its group's (the auto group
      // action in control_hooks keys on this type).
      controlType: "wheel_group",
      stateType: "object",
      cascadeValidationToChildren: true,
      aggregateChildStates: props.aggregateChildStates,
      distributeChildUIState: props.distributeChildUIState,
      distributeChildStates: props.distributeChildStates,
    });
  const { children } = controlgroupProps;

  const groupStyle = {
    ...style,
  };

  // Cross-axis arrows move focus between wheels (the main axis stays within a
  // wheel, changing its value). A row of wheels → Left/Right hop columns; a
  // horizontal group stacks wheels → Up/Down hop rows. Focusing the next wheel's
  // spinbutton lets you go straight from hours to minutes.
  useLayoutEffect(() => {
    const el = groupRef.current;
    const prevKey = horizontal ? "ArrowUp" : "ArrowLeft";
    const nextKey = horizontal ? "ArrowDown" : "ArrowRight";
    const onKeyDown = (e) => {
      if (e.key !== prevKey && e.key !== nextKey) {
        return;
      }
      const active = document.activeElement;
      if (!active || !el.contains(active)) {
        return;
      }
      const currentWheel = active.closest(".navi_wheel_container");
      if (!currentWheel) {
        return;
      }
      const wheels = [...el.querySelectorAll(".navi_wheel_container")];
      const targetIndex =
        wheels.indexOf(currentWheel) + (e.key === nextKey ? 1 : -1);
      if (targetIndex < 0 || targetIndex >= wheels.length) {
        return;
      }
      const targetWheel = wheels[targetIndex];
      e.preventDefault();
      e.stopPropagation();
      targetWheel.focus();
    };
    el.addEventListener("keydown", onKeyDown, true);
    return () => {
      el.removeEventListener("keydown", onKeyDown, true);
    };
  }, [horizontal]);

  // A Box (not a plain div) so style props like border/padding work directly.
  return (
    <Box
      {...controlgroupRootProps}
      {...controlgroupProps}
      // The wheel-specific props are consumed here; blank them AFTER the spreads
      // (the group hook, not knowing them, would otherwise pass them through onto
      // the DOM as unknown attributes) — cleaner than mutating the props object.
      spacing={undefined}
      horizontal={undefined}
      glass={undefined}
      frameBorder={undefined}
      zoom={undefined}
      min={undefined}
      max={undefined}
      aggregateChildStates={undefined}
      distributeChildUIState={undefined}
      distributeChildStates={undefined}
      baseClassName="navi_wheel_group"
      data-horizontal={horizontal ? "" : undefined}
      style={groupStyle}
      pseudoClasses={WHEEL_GROUP_PSEUDO_CLASSES}
    >
      <WheelGroupContext.Provider
        value={{ glass, frameBorder, zoom, horizontal, bounds }}
      >
        <ControlgroupChildrenWrapper
          {...childrenWrapperProps}
          // Don't propagate the group name to children (an anonymous wheel would
          // otherwise inherit it) — each wheel is named individually.
          name={undefined}
        >
          {children}
        </ControlgroupChildrenWrapper>
      </WheelGroupContext.Provider>
    </Box>
  );
};
const WHEEL_GROUP_PSEUDO_CLASSES = [
  ":focus-within",
  ":read-only",
  ":disabled",
  ":-navi-loading",
];
/**
 * WheelGroup.Separator — content shown between wheels (":", a word, an icon…).
 * Its content sits in a one-row box that mirrors a wheel item — same full-row
 * line-height — so the glyph lands on the numbers' line (see .navi_wheel_item).
 *
 * @param {object} props
 */
const WheelGroupSeparator = ({ children, ...rest }) => {
  return (
    <Box
      as="span"
      {...rest}
      // baseClassName, not className: the latter would land after the spread and
      // drop whatever class the caller gave the separator.
      baseClassName="navi_wheel_group_separator"
      aria-hidden="true"
    >
      {children}
    </Box>
  );
};
WheelGroup.Separator = WheelGroupSeparator;

/**
 * Wheel.Colon — a ":" drawn as an SVG (not a separator; wrap it in a
 * WheelGroup.Separator to place it between wheels). A font colon sits on the
 * baseline (its dots hug the lower half of the digits, looking sunk); this one is
 * two dots symmetric about the SVG's middle, so — centered in the separator's row
 * like the numbers are in theirs — it lands on the numbers' optical center.
 */
const WheelColon = (props) => {
  return (
    <svg {...props} className="navi_wheel_colon" viewBox="0 0 8 24">
      <circle cx="4" cy="8" r="2" fill="currentColor" />
      <circle cx="4" cy="16" r="2" fill="currentColor" />
    </svg>
  );
};
Wheel.Colon = WheelColon;

// What a WheelGroup bounded on its whole value knows about its wheels: their
// order (the order they first render in, which is the order they stand in),
// what each holds, and where each is — to say which rows go past the bound,
// and to bring a wheel back to it. The parts are a signal so a wheel's rows
// are drawn again when another wheel of the group moves.
const createWheelGroupBounds = () => {
  const names = [];
  const refByName = new Map();
  const partsSignal = signal({});

  const bounds = {
    min: undefined,
    max: undefined,
    register: (name, ref) => {
      if (!refByName.has(name)) {
        names.push(name);
      }
      refByName.set(name, ref);
    },
    report: (name, value) => {
      const parts = partsSignal.peek();
      if (compareTwoJsValues(parts[name], value)) {
        return;
      }
      partsSignal.value = { ...parts, [name]: value };
    },
    // A row is past the bound when the value as far as that wheel — the wheels
    // before it as they stand, this row in place of this wheel — already is:
    // the wheels after it cannot bring it back.
    isRowPastBound: (name, value) => {
      const index = names.indexOf(name);
      if (index === -1) {
        return false;
      }
      // Read only when there are wheels before this one: the first wheel's
      // rows do not depend on the others, and need not be drawn again with them.
      const parts = index === 0 ? {} : partsSignal.value;
      const prefixNames = names.slice(0, index + 1);
      const prefix = { ...parts, [name]: value };
      return (
        comparePartsWithBound(prefix, bounds.min, prefixNames) < 0 ||
        comparePartsWithBound(prefix, bounds.max, prefixNames) > 0
      );
    },
    // Each wheel whose part differs from the bound's glides to it — said as a
    // value set from outside ("smooth"), so its arrival is no settle of its
    // own and runs no action: the wheel that settled past the bound runs it,
    // on the value brought back.
    bringBackWithin: (e) => {
      const parts = partsSignal.peek();
      let bound;
      if (comparePartsWithBound(parts, bounds.min, names) < 0) {
        bound = bounds.min;
      } else if (comparePartsWithBound(parts, bounds.max, names) > 0) {
        bound = bounds.max;
      } else {
        return;
      }
      for (const name of names) {
        if (!Object.prototype.hasOwnProperty.call(bound, name)) {
          continue;
        }
        if (compareTwoJsValues(parts[name], bound[name])) {
          continue;
        }
        const wheelEl = refByName.get(name).current;
        if (!wheelEl) {
          continue;
        }
        dispatchRequestSetUIState(wheelEl, bound[name], {
          event: e,
          behavior: "smooth",
        });
      }
    },
  };
  return bounds;
};

// Where the parts stand against a bound, part by part in `names` order: -1
// below it, 1 past it, 0 within. A part the bound leaves out, or one a wheel
// holds nothing for, ends the comparison — nothing after it can say more.
const comparePartsWithBound = (parts, bound, names) => {
  if (!bound) {
    return 0;
  }
  for (const name of names) {
    if (!Object.prototype.hasOwnProperty.call(bound, name)) {
      return 0;
    }
    const part = parts[name];
    if (part === undefined || part === null || part === "") {
      return 0;
    }
    const boundPart = bound[name];
    if (part < boundPart) {
      return -1;
    }
    if (part > boundPart) {
      return 1;
    }
  }
  return 0;
};
