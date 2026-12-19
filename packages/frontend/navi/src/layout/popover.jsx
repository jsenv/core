/**
 * A popover is a surface, not a control: it holds no value, has no action and
 * aggregates nothing — same as Dialog, see dialog.jsx's own top comment for the
 * whole reasoning. Fields and a submit go in a `<Form>` inside it; the form
 * owns the answer, the popover owns where it is shown.
 *
 * A popup positioned via `anchor`/`positionArea`. Two real rendering
 * strategies live in this file, each its own component: `PopoverViaAttribute`
 * (native Popover API, top layer) and `PopoverCustom` (`position: absolute`
 * relative to its own nearest positioned ancestor, clipped by that
 * ancestor's own `overflow` unlike the top layer). Kept as two separate
 * components rather than one branching internally — their JSX already
 * diverges (`PopoverCustom` wraps its content in an extra clip-wrapper div)
 * and collapsing them would just mean re-splitting later. `layer` picks
 * between them directly and has no opinion on anchor resolution — a real
 * `anchor` always wins over `layer` and works with either renderer.
 * `aboveModals` keeps the via-attribute renderer and renders it through a
 * portal into a host that goes into the topmost modal (`PopoverAboveModals`,
 * see popup_above_modals.js for why the host moves and the popover does not).
 *
 * The backdrop (`pressOutside`) is a sibling, not a
 * descendant, of the real popover — a stacking-context root's own
 * background always paints below even its own negative-z-index children, so
 * a z-index trick on a descendant backdrop could never sit behind the
 * popover's own background. Its hide is deferred until the browser's
 * matching "click" fires when close was triggered by a mousedown (an
 * outside click) — hiding synchronously would make the mousedown's target
 * vanish before mouseup, silently dropping that click.
 *
 * `animation="auto"` resolves to "scaling" for a real anchor or a
 * dead-center placement, "sliding" otherwise. "scaling" is the auto-pick
 * (over "expanding") because it simply reads best in practice for a popup
 * opening. A `spawnFromPointer`-style option (growing from the pointer
 * position) was tried and dropped — it added motion that competed with the
 * popover's own content for attention.
 *
 * The via-attribute renderer defaults to `position: fixed`, overridden to
 * `absolute` only when there's a real anchor that itself scrolls with the
 * document: such an anchor needs the popover to scroll in lockstep with it
 * to stay visually attached, whereas `fixed` is the more direct way to stay
 * pinned to the viewport when there's no anchor (and avoids ever extending
 * the document's own scrollable area). When the anchor itself doesn't
 * scroll with the document — it's `position: fixed`, or nested inside
 * something that is, e.g. anchored to an element inside another top-layer
 * popover/modal dialog — staying `fixed` is correct *despite* having a real
 * anchor too, since the anchor never moves on scroll either; see
 * `data-anchor-scrolls` in openEffect/the CSS below for how that's detected
 * and applied.
 */

import {
  applyNewPosition,
  createPubSub,
  ELEMENT_SIZE_CHANGE,
  findEvent,
  findSelfOrAncestorFixedPosition,
  getPositionedParent,
  getBorderSizes,
  keepTouchRefusable,
  onAncestorReopen,
  parsePositionArea,
  pickPositionRelativeTo,
  snapToPixel,
  trapFocusInside,
  trapScrollInside,
  visibleRectEffect,
} from "@jsenv/dom";
import { createPortal } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef } from "preact/hooks";

import { onNaviCommand } from "../control/commands.js";
import {
  dispatchRequestInteraction,
  onRequestInteraction,
} from "../control/rules/control_interaction.js";
import {
  canGiveUpOnControlsHoldingPopup,
  findControlsHoldingPopup,
  giveUpOnControlsHoldingPopup,
} from "./popup_busy.js";
import { createCloseQuestion } from "./popup_close_question.js";
import { useAutoFocus } from "@jsenv/navi/src/utils/focus/use_auto_focus.js";
import { Box } from "../box/box.jsx";
import { resolveSpacingSize } from "../box/box_style_util.js";
import { createOnKeyDownForShortcuts } from "../keyboard/keyboard_shortcuts.js";
import {
  useDebugFocus,
  useDebugInteraction,
  useDebugPopup,
} from "../navi_debug.jsx";
import {
  openedDuringThisPress,
  UNMOUNT_EVENT_TYPE,
  useOpenController,
  useOpenPropsEffectOnOpenController,
} from "./open_controller.js";
import {
  pushPopupThemeColor,
  readBackdropColor,
  readPopupThemeColor,
} from "../nav/theme_color.js";
import { usePopupContentMount } from "./popup_content_mount.js";
import {
  installPopupLiftCss,
  liftPopupFromAnchor,
  resolveNamedLiftAnchor,
} from "./popup_lift.js";
import { usePopupStandIn } from "./popup_stand_in.js";
import { onFixedBarSpaceChange } from "./fixed_bar/fixed_bar_space.js";
import { getSafeAreaInsets } from "./responsive.js";
import { popupCss } from "./popup_css.js";
import { surfaceTextCss } from "./surface_text_css.js";
import { freezeSize, unfreezeSize } from "./freeze_size.js";
import { deferPlacementWhileCovered, enterCoverStack } from "./popup_cover.js";
import {
  ABOVE_MODALS_MOVE_EVENT,
  useAboveModalsHost,
} from "./popup_above_modals.js";
import {
  createSwipeToClose,
  SWIPE_AXIS_BY_SIDE,
  swipeAxesOf,
} from "./swipe_to_close.js";
import {
  armOutsidePressClose,
  armPointerDownOutsideClose,
  clearTextSelectionInside,
  dropPickerPopupProps,
  handlePressOnOutsideRegion,
  keepFocusedElementVisible,
  keepOutsideFieldFocused,
  mayHaveHiddenFocus,
  resolveAutoAnimationKind,
  resolveDirectionValue,
  suppressPointerEventsDuringTransition,
  warnAboutUnreachableOutsideRegions,
  warnPopupHasNoElementToOpen,
} from "./popup_shared.js";
import { PopupClose } from "./popup_close.jsx";
import { PopupGrip } from "./popup_grip.jsx";
import { PopupTitle, PopupTitleContext, usePopupName } from "./popup_title.jsx";
import { PopupValueContext } from "./popup_value.js";
import {
  closePopupGroupsInside,
  PopupGroupContext,
  readPressOutsideInPopupGroup,
  warnWallPropsInsidePopupGroup,
} from "./popup_group.jsx";
import { chainHandlers } from "../utils/chain_handlers.js";
import { useGeneratedId } from "../utils/use_generated_id.js";

// Custom renderer only (layer="local") — count of currently-open instances,
// see --popover-stack-order's own CSS comment for why a plain "last shown"
// default doesn't happen for free the way it does for the top-layer
// renderer. A live count (not an ever-growing counter) so the assigned
// order stays small and resets to 0 once nothing is open.
let openLocalPopoverCount = 0;

const css = /* css */ `
  /* jsenv-css-opaque: popupCss overlaps these rules, own sheet = cascade
     order depending on which popup renders first. */

  /* Not inherited: each is written on the popover or derived there — by its
     placement (the anchor box included; see popup_css.js for what inheriting
     would cost), by its opening (the stack order, which the backdrop gets a
     copy of) or from the minWidth/maxWidth/minHeight/maxHeight props — and
     read by the popover alone. Inherited, a popover nested in another popup
     would also open at the outer one's size. */
  @property --popover-stack-order {
    syntax: "*";
    inherits: false;
  }
  @property --anchor-width {
    syntax: "*";
    inherits: false;
  }
  @property --anchor-height {
    syntax: "*";
    inherits: false;
  }
  @property --anchor-inner-width {
    syntax: "*";
    inherits: false;
  }
  @property --anchor-inner-height {
    syntax: "*";
    inherits: false;
  }
  @property --popover-min-width {
    syntax: "*";
    inherits: false;
  }
  @property --popover-max-width {
    syntax: "*";
    inherits: false;
  }
  @property --popover-min-height {
    syntax: "*";
    inherits: false;
  }
  @property --popover-max-height {
    syntax: "*";
    inherits: false;
  }
  @property --popover-maxmax-height {
    syntax: "*";
    inherits: false;
  }
  @property --x-popover-max-width {
    syntax: "*";
    inherits: false;
  }
  @property --x-popover-max-height {
    syntax: "*";
    inherits: false;
  }

  @layer navi {
    .navi_popover {
      /* soft: user-configurable preferred max-height. Kept as a *default*
         rather than a value so an outer component can bridge its own prop into
         --popover-max-height without having to restate 300px (see picker). */
      --popover-max-height-default: 300px;
      /* --navi-app-*, not --navi-vvw/vvh: the app's own screen, which is the
         viewport unless the app declared a narrower one (navi_css_vars.js). */
      --popover-maxmax-height: calc(0.95 * var(--navi-app-height));
      --popover-maxmax-width: calc(0.95 * var(--navi-app-width));

      --popover-box-shadow: var(--navi-popup-box-shadow);
      --popover-border-radius: var(--navi-popup-border-radius);
      --popover-border-width: 1px;
      --popover-border-color: var(--navi-popup-border-color);
      --popover-outline-width: var(--navi-focus-outline-width);
      --popover-outline-offset: calc(-1 * var(--popover-outline-width));
      --popover-outline-color: var(--navi-focus-outline-color);
      --popover-background-color: var(--navi-popup-background-color);
    }
  }

  /* aboveModals (see popup_above_modals.js): the element standing where the
     popover is declared, and the host it is rendered in, which goes from there
     into the topmost modal and back. Neither draws: what they hold is in the
     top layer, or hidden. */
  .navi_above_modals_home,
  .navi_above_modals_host {
    display: contents;
  }

  /* Custom renderer only (see this file's top comment) — a plain,
     borderless div sized to exactly match the popover's own positioned
     ancestor (inset: 0 relative to it), existing solely to absorb the
     scrollable-overflow growth some browsers attribute to a translate/scale
     transform mid-animation: without this, a container with overflow:
     hidden/auto can transiently gain a scrollbar while the popover slides
     or scales into/out of place, even though the transform never actually
     moves its layout box. overflow: hidden here clips that growth before it
     ever reaches the real container, whose own geometry this wrapper
     matches exactly, so the wrapper itself never overflows in turn.
     pointer-events: none so the otherwise-empty space around the popover
     doesn't intercept clicks meant for whatever else lives in the same
     container — .navi_popover re-enables it below. */
  .navi_popover_clip_wrapper {
    position: absolute;
    inset: 0;
    /* Otherwise-invisible itself, but sits between the popover and its real
       positioned ancestor — a consumer styling border-radius: inherit on
       the popover itself (e.g. side_panel.jsx) would otherwise inherit
       this wrapper's own (unset) radius instead of the real ancestor's. */
    border-radius: inherit;
    pointer-events: none;
    overflow: hidden;

    .navi_popover {
      pointer-events: auto;
    }
  }

  .navi_popover {
    /* A popup renders inside its opener's own subtree, so a corner claimed from
       the outside (see group.jsx) would otherwise reach the controls in here.
       It stops at the popup: what a popup holds is never at a seam of the group
       its opener belongs to. */
    --x-corner-top-left-radius: initial;
    --x-corner-top-right-radius: initial;
    --x-corner-bottom-right-radius: initial;
    --x-corner-bottom-left-radius: initial;

    --x-popover-max-width: min(
      var(--popover-max-width, var(--popover-maxmax-width)),
      var(--container-position-remaining-width, var(--popover-maxmax-width)),
      var(--popover-maxmax-width)
    );
    --x-popover-max-height: min(
      var(--popover-max-height, var(--popover-max-height-default)),
      var(--container-position-remaining-height, var(--popover-maxmax-height)),
      var(--popover-maxmax-height)
    );

    /* Base default: also the custom renderer's own permanent value — its
       containing block is genuinely its nearest positioned ancestor,
       regardless of anchor. See the [popover] rules below for why the
       via-attribute renderer overrides this differently depending on
       whether it has a real anchor — this file's top comment has the full
       reasoning. */
    position: absolute;
    /* Laid out at its containing block's own origin and moved from there by a
       translate (applyNewPosition), never by left/top: a shrink-to-fit box
       placed with left is only ever as wide as what is left of the container
       to its right, and that width is what decides which side it gets placed
       on — see applyNewPosition's own doc. right/bottom stay auto: an inset
       there would over-constrain the box against the UA's margin: auto and
       re-center it. */
    inset: 0 auto auto 0;
    /* Custom renderer only: --popover-stack-order is set to
       openLocalPopoverCount on every open (see openEffect below) so the
       most-recently-opened local popover always outranks an earlier one,
       regardless of DOM position — a plain positioned div gets no free
       "last shown wins" the way the top-layer renderer does. */
    z-index: calc(var(--navi-z-index-popup) + var(--popover-stack-order, 0));
    min-width: min(var(--popover-min-width, 0px), var(--x-popover-max-width));
    max-width: var(--x-popover-max-width);
    min-height: min(
      var(--popover-min-height, 0px),
      var(--x-popover-max-height)
    );
    max-height: var(--x-popover-max-height);
    /* A new surface writes in its own ink, not in its container's — see
       --navi-popup-color. The UA only resets color on a [popover] element,
       and the local renderer is a plain div. */
    color: var(--navi-popup-color);
    background-color: var(--popover-background-color);
    border-width: var(--popover-border-width);
    border-style: solid;
    border-color: var(--popover-border-color);
    border-radius: var(--popover-border-radius);
    outline-width: var(--popover-outline-width);
    outline-color: var(--popover-outline-color);
    outline-offset: var(--popover-outline-offset);
    box-shadow: var(--popover-box-shadow);

    /* overflow is not declared here: the popover carries [data-scrollable]
       (see box.jsx), which is what makes it scroll — and what a
       header/footer/body inside it then rearranges. */
    overscroll-behavior: none;
    /* The placement is a translate, so the translate property is spoken for
       here (see applyNewPosition in visible_rect.js, which owns it and animates
       it itself through the Web Animations API rather than through this file's
       transitions — no shared transition-property to clobber, no propertyName
       to filter). An entrance animation moves the popover through scale and
       transform instead, which compose under it: see popup_css.js. */

    /* What a touch may do on a popover pushed sideways to close it (see
       swipe_to_close.js): the push takes the sideways axis, the page keeps the
       vertical scroll. A push up or down travels the way the page scrolls and
       cannot give that axis away: the browser keeps it, and the gesture is
       settled by keepTouchRefusable. */
    &[data-swipe-to-close~="left"],
    &[data-swipe-to-close~="right"] {
      touch-action: pan-y;
    }

    /* The clamped max, not --popover-maxmax-*: that one ignores what the
       placement left available, which reaches here through
       --container-position-remaining-* (see applyNewPosition) — the min()
       in --x-popover-max-* accounts for both. Mirrors Dialog's own
       data-expand-x/y rules. */
    &[data-expand-x] {
      width: var(--x-popover-max-width);
    }
    &[data-expand-y] {
      height: var(--x-popover-max-height);
    }

    /* The via-attribute renderer starts hidden for free (native UA default
       for any [popover] element, same as <dialog> without [open]) — the
       custom renderer is a plain div with no such native default, so
       without this it would flash visible for one frame on mount, before
       openEffect's own JS ever gets a chance to hide it. [navi-hidden] is
       set from usePopoverProps' own contentProps (recomputed from
       openController.openedInDom on every render, present from the very first
       one — see there for why), then toggled by plain
       removeAttribute/setAttribute in openEffect/close, never an explicit
       display override: removing the attribute just lets this rule stop
       matching, so whatever display the box would otherwise have applies
       on its own.

       Applies regardless of [popover] (not scoped to the custom renderer
       alone) and !important: CSS origin rules mean *any* author rule beats
       the UA stylesheet's own [popover]:not(:popover-open) default,
       regardless of specificity — a consumer combining layer="top" with
       another authored display property (e.g. Popup's own flex prop)
       silently defeats showPopover()/hidePopover()'s native hide otherwise,
       since nothing then actually toggles display back off when closed.
       This rule is the real, load-bearing hide mechanism whenever that
       happens; harmless/redundant the rest of the time. */
    &[navi-hidden] {
      display: none !important;
    }

    &[data-focus-visible],
    /* …or something filling it holds the keyboard and offers its ring to
       whoever holds it (data-focus-outline-delegate — a slide container says
       this, see slide_container.jsx). Its own ring would land on the very edge
       this popover already outlines, one pixel in, so the popover draws it
       instead. Direct children only: a delegate deeper in has its own box to
       ring, and this edge is not it. */
    &:has(> [data-focus-outline-delegate][data-focus-visible]) {
      outline-style: solid;
    }
    /* …and the delegate stands down. */
    > [data-focus-outline-delegate] {
      --navi-focus-outline-style: none;
    }

    /* The via-attribute renderer's own default: an element in the top layer
       always uses the initial containing block regardless of "position",
       so this is really "pinned to the viewport" either way — fixed is
       just the more direct way to say so. Overridden to absolute below only
       when data-anchor-scrolls is set — see this file's top comment, and
       that attribute's own JS-side comment in openEffect, for the full
       fixed-vs-absolute reasoning. The custom renderer (no [popover]
       attribute) never matches either of these rules, it's always the base
       "position: absolute" above. */
    &[popover] {
      position: fixed;
      /* The native top layer already gives "last shown wins" for free: the
         custom renderer's stack order has no say here. */
      z-index: unset;
      padding: 0;

      &[data-anchor-scrolls] {
        position: absolute;
      }
    }

    &[data-anchor-out-of-view] {
      opacity: 0;
      pointer-events: none;
    }
  }

  /* Sibling element, not a descendant of .navi_popover — see this file's
     top comment for why. */
  .navi_popover_backdrop {
    --popup-animation-duration: 0.18s;

    position: absolute;
    inset: 0;
    /* Custom renderer only: same var (and same value) as its own
       .navi_popover — see that rule's own comment. Ties within the same
       instance still resolve via DOM order (content rendered after its own
       backdrop, see this file's top comment), so this only needs to beat
       *other* popovers' own backdrop/content, not its own. */
    z-index: calc(var(--navi-z-index-popup) + var(--popover-stack-order, 0));
    margin: 0;
    padding: 0;
    /* What this backdrop paints, in two variables the rules below write as
       defaults — so the backdropColor/backdropFilter props, inline on this
       very element, beat all of them. Declared unconditionally first so a
       variable inherited from a dialog this popover was opened from can never
       reach the paint. A colour and a filter travel together everywhere a
       backdrop is painted: see navi_css_vars.js for why a blur is not tied to
       what an outside click does. */
    --backdrop-background: transparent;
    --backdrop-filter: none;
    background: var(--backdrop-background);
    border: none;
    backdrop-filter: var(--backdrop-filter);
    /* Always clickable while actually rendered (display: none/hidePopover()
       while genuinely closed already makes it non-interactive on its own)
       — an outside click should close the popover even while it's still
       animating in, not just once the entrance transition settles. Only
       the content itself (.navi_popover, via suppressPointerEventsDuringTransition
       in openEffect) gets pointer-events: none mid-transition. */
    pointer-events: auto;

    &[popover] {
      position: fixed;
      inset: 0;
      /* The native top layer already gives "last shown wins" for free —
         see .navi_popover's own identical rule. */
      z-index: unset;
      width: auto; /* user agent override */
      height: auto; /* user agent override */
    }

    /* Same reasoning/mechanism as .navi_popover's own rule above (including
       the unconditional-plus-!important reasoning) — a plain div, no native
       starting-hidden default to lean on for the custom renderer, and the
       same authored-CSS-beats-the-UA-stylesheet risk for the via-attribute
       one. */
    &[navi-hidden] {
      display: none !important;
    }

    /* Makes pressOutside have a visible impact on backdrop */
    &[data-press-outside="close"],
    &[data-press-outside="cancel"] {
      --backdrop-background: var(--navi-backdrop-close-background);
      --backdrop-filter: var(--navi-backdrop-close-backdrop-filter);
    }
    &[data-press-outside="capture"] {
      --backdrop-background: var(--navi-backdrop-capture-background);
      --backdrop-filter: var(--navi-backdrop-capture-backdrop-filter);
    }

    /* backdropVariant overrides whatever the effect above picked — same
       specificity (class + one attribute), so these have to stay *after*
       them to win. Only the paint changes: the element is still rendered
       and still pointer-events: auto, so an outside click keeps doing
       exactly what pressOutside says. */
    /* "lift": the wall a lifted popup brings (see navi_css_vars.js), asked
       for on its own — a popover whose own content is what must be looked at
       wants the page gone behind it, without moving out of anything. */
    &[data-backdrop-variant="lift"] {
      --backdrop-background: var(--navi-backdrop-lift-background);
      --backdrop-filter: var(--navi-backdrop-lift-backdrop-filter);
    }
    &[data-backdrop-variant="discrete"] {
      --backdrop-background: var(--navi-backdrop-discrete-background);
      --backdrop-filter: var(--navi-backdrop-discrete-backdrop-filter);
    }
    /* The one backdrop with nothing to blur through: "invisible" paints
       nothing at all, and a filter would still be seen. */
    &[data-backdrop-variant="invisible"] {
      --backdrop-background: transparent;
      --backdrop-filter: none;
    }

    /* navi-animation mirrors the content popover's own resolved value (set
       imperatively in openEffect) — the backdrop only ever fades, regardless
       of which kind it is (translate/scale wouldn't mean anything on it).
       display and overlay are included alongside opacity (+ allow-discrete)
       for the same reason popup_css.js's own .navi_popover rule includes them
       — see this file's top comment. They go together: display keeps the
       backdrop rendered during the exit, overlay keeps it in the top layer
       (hidePopover() is called synchronously, so without it the backdrop is
       evicted immediately and, being z-index: unset, loses to FixedBar and to
       any positioned element later in DOM order for the whole fade). */
    &[navi-animation] {
      opacity: 1;
      transition-property: display, overlay, opacity;
      transition-duration: var(--popup-animation-duration);
      transition-timing-function: ease;
      transition-behavior: allow-discrete;

      &[aria-expanded="false"] {
        opacity: 0;
      }
    }
  }

  /* A closing lift (animation={{ open, close: "lifting" }}, popup_lift.js) is
     the popover leaving as a picture, faded with the page's: the exit its
     opening arms would keep it rendered into the picture of the state it
     closes into. */
  :root[data-navi-popup-lift="closing"] {
    .navi_popover,
    .navi_popover_backdrop {
      transition: none;
    }
  }

  ${surfaceTextCss}
  ${popupCss}
`;

/**
 * An anchored (or container-docked) popup — via the native Popover API by
 * default (`layer="top"`, real top-layer stacking), or a plain positioned
 * div confined to a local container via `layer="local"`. See this file's
 * own top comment for the full architecture (positionArea grammar, anchor
 * resolution, backdrop mechanics, animation resolution).
 *
 * @param {object} props
 * @param {"top"|"local"} [props.layer="top"] - `"top"`: rendered via the
 *   native Popover API (`popover="manual"` + `showPopover()`), in the
 *   browser's own top layer. `"local"`: a plain `position: absolute` div,
 *   positioned relative to its own nearest positioned ancestor and clipped
 *   by it — genuinely confined to (and by) that container instead of the
 *   whole viewport. A real `anchor` works with either.
 * @param {string} [props.positionArea="bottom"] - Where to place the popover
 *   relative to its `anchor` (or its container, if there is none). Same
 *   grammar as `Dialog`'s own `positionArea` (see `parsePositionArea` in
 *   @jsenv/dom): a single compass token — `top`/`top-start`/
 *   `top-end`/`top-left`/`top-right`, `right`/`right-start`/`right-end`,
 *   `bottom`/`bottom-start`/`bottom-end`/`bottom-left`/`bottom-right`,
 *   `left`/`left-start`/`left-end`, or `center`. A bare token means no
 *   overlap with the anchor; wrap it in `inset(...)` (e.g. `inset(top)`,
 *   `inset(top-left)`) to overlap the anchor instead (edges touching or
 *   inside it).
 * @param {boolean|Array<"top"|"right"|"bottom"|"left">} [props.closeByDrag=false] -
 *   Pushing the popover out of its container closes it: it follows the pointer
 *   and, when released, finishes leaving or comes back to rest. `true` pushes
 *   it back through the edge it is docked to, the word `positionArea` leads
 *   with (`"bottom"`, `"bottom-start"`: pushed down; `"left-end"`: pushed
 *   left); a centred popover rests on no edge and is not pushed (warned in
 *   dev). A list names the sides it may leave by, and it leaves the way it was
 *   pushed: `["bottom", "left", "right"]` for a toast pushed back down behind
 *   the bar or thrown sideways. A popover placed against an anchor at its
 *   opening is not pushed either way (warned in dev). It is pushed from its
 *   whole surface, so it suits a popover holding little else: a button inside
 *   keeps its tap, and a press that turns into a push swallows the click it
 *   would have left. `<Popover.Grip />` draws the bar that says so. The close
 *   keeps, as a cross's does, unless `dragEffect` says otherwise. See
 *   docs/interactions.md for a swipe on the popover's own
 *   element, which does not move it.
 * @param {"close"|"cancel"} [props.dragEffect="close"] - What a push out by
 *   `closeByDrag` means: `"close"` keeps, as the cross does; `"cancel"` closes
 *   it as a cancel, as Escape does — for a popover whose only way out that
 *   keeps is a button of its own. A cancel is never asked about by
 *   `closeQuestion`.
 * @param {string} [props.positionAreaFixed] - Overrides `positionArea` once
 *   the popover has actually been positioned once, so a live reposition
 *   (e.g. anchor moved) doesn't jump to a different side.
 * @param {string} [props.positionAreaWhenAnchorIsInvalid="center"] - `positionArea`
 *   used instead, as a plain no-anchor dock, whenever a real anchor is too
 *   big to bother anchoring to (`isAnchorTooBig`, always checked — see
 *   `pickPositionRelativeTo`'s own doc in visible_rect.js).
 * @param {string|number} [props.marginWithContainer=0] - Extra spacing kept
 *   between the popover and the edges of its container: a number of px, a
 *   spacing word (`"s"`, read at the page's font size), a viewport length
 *   (`"3appw"`) or a container length (`"3cqw"`).
 * @param {string|number} [props.marginWithAnchor=0] - Extra spacing kept
 *   between the popover and the edges of its anchor, written the same way.
 * @param {"app"|"safe-area"} [props.container="app"] - The rectangle a
 *   `layer="top"` popover is placed in: docked against with no anchor,
 *   flipped and clamped within with one. `"app"`: the app's own screen, its
 *   fixed bars included — the popover covers them. `"safe-area"`: that screen
 *   less the bars and the device's own bands (`--navi-safe-area-inset-*`), for
 *   something docked over the page that must leave the bars uncovered, a
 *   toast. Followed live as a bar comes or goes. Still in the top layer, so
 *   above what the page holds. See docs/safe_area.md.
 * @param {boolean} [props.aboveModals] - Seen and usable over whatever modal
 *   is open, for a surface that says what just happened wherever the user is:
 *   a toast. A modal leaves everything outside it inert, a popover drawn above
 *   it included, so while one is open this popover lives in the topmost one, in
 *   the DOM too (it inherits from it), and goes back where it is declared once
 *   no modal is left — whether it opened before the modal or during it. Its
 *   content is not remounted by the move. Over a modal, `container="safe-area"`
 *   leaves the bars out: they are behind the wall. `layer="top"` only. See
 *   docs/z_index.md.
 * @param {boolean} [props.backdrop=true] - Whether anything is laid between
 *   the popover and the page at all — asked before what an outside press does
 *   and before how the backdrop is painted. `false` leaves the page
 *   reachable: a press outside closes the popover (per
 *   `pressOutside`) *and* is answered by whatever it landed
 *   on, in the same gesture — one press where a wall would have cost two. It
 *   is a `Popover`-level answer only for `"close"`/`"cancel"`; `"capture"` has
 *   nothing left to absorb without a wall, and `"ignore"` renders no wall anyway.
 *   See docs/popup_backdrop.md.
 * @param {"close"|"cancel"|"capture"|"ignore"} [props.pressOutside="ignore"]
 *   - `"ignore"` (default): no backdrop at all, outside presses pass straight
 *   through. `"close"` closes the popover on an outside press, `"cancel"`
 *   closes it as a cancel (what it holds reverts, as on Escape). `"capture"`
 *   absorbs the press (blurred glass) without closing. Note this
 *   default differs from `Dialog`'s own (`"close"`) — a popover is
 *   typically a lightweight, non-modal affordance. "Outside" is the popover's
 *   own border box; a see-through popover whose box is bigger than what it
 *   paints marks the difference with `data-navi-popup-outside` (see
 *   docs/popup_backdrop.md).
 * @param {"auto"|"lift"|"discrete"|"invisible"} [props.backdropVariant="auto"]
 *   - How visible the backdrop is, independently of what it does. `"auto"`:
 *   the paint `pressOutside` implies (dimmed for
 *   `"close"`/`"cancel"`, blurred glass for `"capture"`). `"lift"`: the
 *   opaque, blurred wall (`--navi-backdrop-lift-*`) a lifted popup brings,
 *   for content that is the thing to look at rather than a surface shown over
 *   a page still being read. `"discrete"`: a barely-there dim. `"invisible"`:
 *   fully transparent — a wall that is not seen, still rendered and still
 *   catching every outside click. This only
 *   changes how much the popover insists on being the thing you deal with;
 *   whether there is a wall to paint at all is `backdrop` above. Ignored when
 *   there is none (`pressOutside="ignore"`, or
 *   `backdrop={false}`).
 * @param {string} [props.backdropColor] - The wash painted over what is
 *   behind, for this popup alone: any CSS color (`"rgb(6 10 20 / 88%)"`).
 *   Wins over `backdropVariant` and over the theme tokens
 *   (`--navi-backdrop-*-background`), which is where the same choice goes
 *   when it is the whole app's.
 * @param {string} [props.backdropFilter] - What that same wash does to the
 *   picture underneath: `"blur(4px)"` to keep the page behind recognisable
 *   while it stops being readable. A `backdrop-filter` value, so
 *   `saturate()`/`grayscale()` work too. How far what is behind withdraws is
 *   a question of paint, not of what an outside click does — a backdrop that
 *   closes can blur.
 * @param {"auto"|string|false} [props.themeColor] - The colour the browser
 *   paints above the page (`<meta name="theme-color">`: Chrome's address bar
 *   on Android, an installed app's status bar) while this popover is open.
 *   `"auto"` is the backdrop laid over the colour the page asked for
 *   (`<Head>`), and the page's colour when there is no backdrop. A colour
 *   forces it; `false` leaves the page's colour alone. Left out, the
 *   `--navi-popup-theme-color` token decides, `"auto"` unless the app says
 *   otherwise. `layer="top"` only.
 * @param {boolean} [props.scrollCapture] - Traps scroll gestures inside the
 *   popover so the page/container behind it can't scroll while it's open.
 * @param {boolean} [props.focusCapture] - Traps Tab navigation inside the
 *   popover (see `focus_trap.js`).
 * @param {boolean|"auto"|"fading"|"scaling"|"sliding"|`slide-from-${string}`|"expanding"|`expand-${string}`|{open: boolean|"auto"|"fading"|"scaling"|"sliding"|`slide-from-${string}`|"expanding"|`expand-${string}`, close: "lifting"}} [props.animation]
 *   - `true`/`"auto"` resolves to `"scaling"` for a real anchor or a centered
 *   `positionArea`, and to a concrete `"slide-from-*"` direction otherwise.
 *   `"expanding"`/`"expand-*"` grow out of a real anchor (see popup_css.js).
 *   Any other explicit value is used as-is.
 *   - `{ open, close: "lifting" }`: opens with `open`, and the close lifts —
 *   the popover's `data-lift` node travels into `liftAnchor` (or back into
 *   the anchor the popover was placed against) while the popover fades out
 *   with the page, its own exit off. For a popover whose content is put away
 *   somewhere: "Later" on an invitation flies its icon into the settings
 *   wheel it can be found in again. Same movement as `Dialog`'s closing lift,
 *   see docs/popup_lift.md.
 * @param {"box"|"scene"} [props.lift="box"] - Under a closing lift, what the
 *   lifted node and the box it lands in are to each other (see `Dialog`'s own).
 * @param {Element|{current: Element}|string|((popupValue: any) => Element|{current: Element}|string)} [props.liftAnchor] -
 *   Under a closing lift, where the lifted node lands: read once the close is
 *   made — after `onClose` — and waited for a moment when the close itself
 *   renders it. A function is called with what the popover was open on. Left
 *   out, the anchor the popover was placed against.
 * @param {string} [props.animationDuration] - Maps to
 *   `--popup-animation-duration`.
 * @param {Element|{current: Element}|string} [props.anchor] - The element the
 *   popover is positioned relative to when the open itself names none — an
 *   anchor carried by the opening event (`e.detail.anchor`, what
 *   `triggerNaviCommand`'s own `anchor` option puts there) is about that one
 *   opening and comes first. Left out, the element that asked is used
 *   (`e.detail.source`), and with no anchor at all the popover docks to its
 *   container instead (viewport for `layer="top"`, positioned ancestor for
 *   `layer="local"`). A string is resolved via `document.getElementById` when
 *   the popover opens — mainly useful for `defaultOpen` (there's no triggering
 *   event/ref to read a real element from yet at that point, only an id known
 *   up front).
 * @param {"override"|"ignore"} [props.anchorCustomEventDetail="override"] -
 *   Whether the opening event is read at all: `"override"` (default) applies
 *   the order above, `"ignore"` leaves the `anchor` prop alone with it — a
 *   popover that must always open in the same place, whoever opened it.
 * @param {string} [props.minWidth] - Maps to `--popover-min-width`; clamped
 *   so it can never push the popover past `--popover-maxmax-width` (the
 *   viewport/container-spacing ceiling) regardless of how large a value is
 *   passed.
 * @param {string} [props.maxWidth] - Maps to `--popover-max-width`.
 * @param {string} [props.minHeight] - Maps to `--popover-min-height`, same
 *   clamping as `minWidth`.
 * @param {string} [props.maxHeight] - Maps to `--popover-max-height`.
 * @param {boolean} [props.expand] - Shorthand for both `expandX`/`expandY`
 *   below.
 * @param {boolean} [props.expandX] - Stretches the popover to
 *   `--x-popover-max-width` (`data-expand-x`) — the full width its own
 *   ceiling and the placement leave available — instead of its content
 *   width. Same meaning as `Dialog`'s own `expandX`.
 * @param {boolean} [props.expandY] - Same, vertically
 *   (`--x-popover-max-height`, `data-expand-y`).
 * @param {"auto"|"frozen"} [props.sizing="auto"] - `"auto"`: the popover
 *   follows its content for as long as it stays open. `"frozen"`: it is
 *   measured once and held at that size until it closes — what no longer fits
 *   (or no longer fills it) is the scroll's business. For a surface acted upon
 *   while it is open: emptying a list, swapping between two panels of
 *   different heights — the row being aimed at must not move under the
 *   pointer. The measure is taken at the first render where this says
 *   `"frozen"`, so a popover opening on skeletons can say
 *   `sizing={loading ? "auto" : "frozen"}` and be measured once the real
 *   content is there. The freeze writes a `height`/`width`, never a `min-*`:
 *   `maxHeight`/`maxWidth` and the container ceiling keep winning. Closing
 *   releases it — the next opening measures again.
 * @param {number} [props.tabIndex=-1] - Set on the popover element itself
 *   so `autoFocus="last-resort"` below has somewhere to land when the popover
 *   has no other focusable descendant of its own.
 * @param {boolean|"last-resort"|"restore"} [props.autoFocus="last-resort"] -
 *   Where the keyboard goes when this popover opens — one rung of the ladder in
 *   `docs/autofocus.md`, which is what to read for the whole of it.
 *   - `true` — the popover element itself takes the keyboard rather than the
 *     first focusable it holds; something inside that asks by name
 *     (`autoFocus`) still comes first. For a popover whose content is READ
 *     before it is filled: the focus starts at the top of the reading
 *     order and no virtual keyboard rises over it.
 *   - `"last-resort"` — the popover takes the keyboard only if it holds nothing
 *     focusable of its own.
 *   - `"restore"` — the popover stays out of the opening focus chain unless it
 *     held focus when it closed.
 *   - `false` — no focus transfer at all: whoever had the keyboard keeps it, at
 *     the opening, at the press on the wall that closes it, and at a press on
 *     the popover's own surface while a field outside is being typed in —
 *     suggestions under an input, a menu beside a message field. A control
 *     pressed inside still takes it; closing with the focus inside gives it
 *     back to the field that had it at the opening. The popover hears no key
 *     (Escape included): see "A popup opening beside a field being typed in"
 *     in `docs/autofocus.md`.
 *   Wherever the keyboard is a virtual one (a touch device), the surface is
 *   already what one arrives on: a popup is read before it is reached there, so
 *   the focus only leaves it for something that asked by name (`autoFocus` on
 *   that element, which outranks whatever the popover says).
 * @param {boolean} [props.open] - Controlled open state.
 * @param {import("@preact/signals").Signal<any>} [props.signal] - The open
 *   state said the way every navi control says it: the popover opens and closes
 *   to match the signal, and writes into it whenever it opens or closes on its
 *   own (Escape, light dismiss, a --navi-close command) — one binding to both
 *   drive the popover and know where it is, and the state stays where the app
 *   put it. Excludes `open`; `onOpen`/`onClose` still fire. A signal holding
 *   `true` at mount behaves like `defaultOpen`: the popover was already open,
 *   no entrance plays. A signal holding an id (one popover showing whichever card
 *   the address names) reads as open. The popover writes that id itself when
 *   what opens it carries one (`<Button value={id} command="--navi-open">`),
 *   unless `onOpen` wrote the signal or the signal holds a boolean.
 * @param {any} [props.value] - What `signal` holds while THIS popover is
 *   open, for several of them sharing one signal that says which is open
 *   (`?seat=<gameId>` over a list of cards): open while `signal.value` is this
 *   value, closed otherwise; opening writes it, closing writes `undefined`
 *   (a state signal's default). Without it the signal holds a boolean, or the
 *   id the popover is open on (see `signal`).
 * @param {import("@preact/signals").Signal<any>[]} [props.ownSignals] - State
 *   that belongs to this popover alone, emptied (written `undefined`) by every
 *   close, whatever closes it (see `Dialog`'s own `ownSignals`).
 * @param {boolean|"interaction"} [props.defaultOpen] - Uncontrolled, mount-only
 *   initial open state. `true` plays no entrance animation: the popover was
 *   already open when the page appeared, and nothing was ever shown as "closed"
 *   for the user to see it transition away from. `"interaction"` says the
 *   opposite — this popover is mounted *because* the user just asked for it, so
 *   the mount is the opening and the entrance plays like any other.
 * @param {(openEvent: CustomEvent) => void} [props.onOpen] - Called when it
 *   opens, BEFORE its content is built, positioned or shown. What it opens ON
 *   is in `openEvent.detail.value` — the value of whatever asked
 *   (`<Button value={radar.id} command="--navi-open" commandfor="…">`), or the
 *   `value` given to `triggerNaviCommand`. That order is the point: a popover that
 *   is "new" or "edit X" depending on the press must know which one it is
 *   before what it holds is rendered.
 * @param {(event: Event) => void} [props.onClose] - Called when the popover
 *   actually closes — not preventable: it is the close happening, not a
 *   request. What refuses a close is navi's: a control inside still
 *   running its action (see popup_busy.js for the runs that let it through),
 *   and the `closeQuestion` below while it is on screen.
 *   `event.detail.isCancel` says the close meant "revert", and
 *   `event.detail.isConfirm` that a `--navi-confirm` said yes, and
 *   `event.detail.isSend` that a send aimed at the popover itself closed it
 *   (a row's `--navi-send`). To await that answer from where the opening is
 *   decided, open it with `askPopup` instead.
 * @param {string|Element|{current: Element}|(() => string|Element|{current: Element}|undefined)} [props.closeQuestion] -
 *   A popup asked before a close that keeps — the cross, a press outside,
 *   a push through its edge — for a popover holding what only one of its
 *   buttons writes (a draft its footer applies). The popover stays on screen
 *   behind the question and the request is refused until it is answered: a
 *   yes in it (`--navi-confirm`, a send) closes the popover with `isConfirm`,
 *   a `--navi-cancel` in it closes the popover with `isCancel`, and any other
 *   way out of the question (Escape, a press outside it, its cross) returns
 *   to the popover. A cancel, a confirm, a send and a link's press are never
 *   asked about: they already say what they mean. A press outside a popover
 *   with `backdrop={false}` goes on to the page whatever the popover answers,
 *   so while there is a question to ask it leaves the popover open without
 *   asking. An id, an element or a ref; a function is called at each close
 *   request, for a popover that only knows then whether anything changed.
 *   Naming nothing: no question.
 * @param {boolean|string|{id?: string, type?: "push"|"replace"}} [props.navState] -
 *   Keeps the open state in the history entry, so a screen left and come back
 *   to finds this popup as it was — open, and without an entrance playing: it
 *   was already open when the page reappeared. `true` stores it under the
 *   popup's own `id`; a string names the key instead.
 *   `{ type: "push" }` also makes the opening a history entry of its own, so
 *   the back button closes the popup rather than leaving the screen — and a
 *   cancel (Escape) goes back, taking whatever was written to the url while it
 *   was open with it. The state belongs to the entry that wrote it: a
 *   navigation that stacks a new entry does not carry it along.
 * @param {object} [props.openController] - Advanced: an externally-owned
 *   open controller (see `open_controller.js`) for a caller that wants to
 *   drive open/close itself instead of `open`/`defaultOpen`/`onClose` (used
 *   by `picker_custom.jsx`).
 * @param {"always"|"idle"|"from-first-open"|"while-opened"} [props.mount] - When
 *   `children` are built and thrown away (see popup_content_mount.js).
 *   `"from-first-open"` (the default) builds them on the first open and keeps
 *   them afterwards — and the popover itself is built then too: until its first
 *   request (an open, a press on what opens it, its signal saying open) it is
 *   a bare `<div>` holding its id (see docs/popup_open.md). `"always"` builds them right away, for content something
 *   depends on while the popup is still closed: a value read off it, fields a
 *   surrounding form collects on submit, a size measured from outside.
 *   `"idle"` builds them in a browser idle moment after load — "always" minus
 *   the cost on the critical render. `"while-opened"` throws them away once
 *   the popup has finished closing, for content whose fresh state is its
 *   initial state: an edit left unsent at the close does not come back at
 *   the next opening (an untouched field needs none of this to show a new
 *   `defaultValue` — it follows one). Intent on the anchor (pointer
 *   entering it, focus landing in it) builds the content ahead of the click;
 *   under `"while-opened"`, only a press on what opens the popup does (a
 *   `--navi-open` button, a picker's trigger), never with an `onOpen`, and a
 *   press that does not open the popup throws it away.
 * @param {string} [props.openerAriaLabelledBy] - The id(s) naming what opened
 *   the popover: its accessible name when neither `aria-label`/`aria-labelledby`
 *   nor a `<Popover.Title>` names it. A Picker passes its trigger's.
 * @param {string} [props.openerAriaLabel] - The same, as a string. A popover
 *   something names — these, `aria-label`/`aria-labelledby`, a
 *   `<Popover.Title>` — is a `dialog`, unless given another `role`: a name on
 *   an element with no role is read by nobody.
 * @param {import("preact").ComponentChildren} props.children
 */
export const Popover = (props) => {
  import.meta.css = css;

  if (props.openController) {
    return <ControlledPopover {...props} />;
  }
  return <PopoverStandIn {...props} />;
};

// A popover nobody has asked for yet stands in as a bare element (see
// popup_stand_in.js), hidden by its class's own [navi-hidden] rule.
const PopoverStandIn = (props) => {
  const [builtReason, popoverRef, standInProps] = usePopupStandIn(props);
  if (builtReason !== null) {
    return (
      <UncontrolledPopover
        {...props}
        ref={popoverRef}
        defaultOpen={
          builtReason === "interaction" ? "interaction" : props.defaultOpen
        }
        // Built by intent on what opens it: the content comes with it, and
        // stays, as a "from-first-open" content does once built (see
        // popup_stand_in.js).
        mount={builtReason === "warm" ? "always" : props.mount}
      />
    );
  }
  return <div className="navi_popover" {...standInProps} />;
};

// No openController passed: this Popover is used declaratively (e.g. driven
// by --navi-toggle/--navi-open/--navi-close commands, or by the `open` prop)
// rather than owned by a parent component.
const UncontrolledPopover = (props) => {
  const debugPopup = useDebugPopup();
  // Resolved here rather than in usePopoverProps: the open handler below needs
  // the popover element to read what it holds.
  const defaultRef = useRef();
  props.ref = props.ref || defaultRef;
  const { ref } = props;
  // Read at the close, not captured at the opening: see UncontrolledDialog.
  const onCloseRef = useRef(null);
  onCloseRef.current = props.onClose;
  const closeQuestionRef = useRef(null);
  closeQuestionRef.current = props.closeQuestion;
  // Same as Dialog's own UncontrolledDialog, for the same reasons — see it for
  // the full story: a popover is a surface, so what it has to say about
  // closing is that what it contains must not be interrupted mid-action, and
  // the question its caller asks before a close that keeps.
  const openController = useOpenController((openEvent) => {
    const popoverEl = ref.current;
    debugPopup(openEvent, `popover opened`);
    const closeHeldByQuestion = createCloseQuestion(
      openController,
      () => closeQuestionRef.current,
    );

    return {
      onRequestClose: (requestCloseEvent) => {
        const controlsHolding = findControlsHoldingPopup(popoverEl);
        if (!canGiveUpOnControlsHoldingPopup(controlsHolding)) {
          dispatchRequestInteraction(controlsHolding[0].element, {
            event: requestCloseEvent,
            name: "popover request close",
          });
          requestCloseEvent.preventDefault();
          return;
        }
        if (closeHeldByQuestion(requestCloseEvent)) {
          requestCloseEvent.preventDefault();
          return;
        }
        // Every run holding it was declared givable-up (`actionAbortable`):
        // called off on the way out.
        giveUpOnControlsHoldingPopup(
          controlsHolding,
          "the popover holding the run was closed",
        );
      },
      onClose: (closeEvent) => {
        onCloseRef.current?.(closeEvent);
      },
    };
  });
  useOpenPropsEffectOnOpenController(openController, props);

  return (
    <ControlledPopover
      {...props}
      open={undefined}
      signal={undefined}
      value={undefined}
      defaultOpen={undefined}
      navState={undefined}
      ownSignals={undefined}
      onClose={undefined}
      closeQuestion={undefined}
      openController={openController}
      onnavi_request_open={(e) => {
        openController.open(e, {
          // Kept apart on purpose: an anchor is a place someone named, a
          // source is only who asked — see the anchor resolution in
          // usePopoverProps, where they sit on either side of the `anchor`
          // prop.
          anchor: e.detail?.anchor,
          source: e.detail?.source,
          // What the command was about — a `<Button value={id}>` that opened
          // this popup ON that id. Handed to `onOpen` before anything is
          // built (see open_controller.js).
          value: e.detail?.value,
        });
      }}
      // The press announcing that request (see announceOpeningPress in
      // commands.js), heard where the request is.
      onnavi_open_press={(e) => {
        openController.onOpeningPress?.(e);
      }}
      onnavi_request_close={(e) => {
        const closing = openController.requestClose(e, {
          isCancel: e.detail?.isCancel,
          isConfirm: e.detail?.isConfirm,
          isSend: e.detail?.isSend,
          requester: e.detail?.source,
        });
        if (!closing) {
          // Said back to whoever asked: --navi-close:all stops climbing here.
          e.preventDefault();
        }
      }}
    />
  );
};

// Picks which rendering strategy actually mounts, from `layer` alone (see
// this file's top comment) — done here, after the controlled/uncontrolled
// split above, so an openController is always already resolved by the time
// PopoverViaAttribute/PopoverCustom (and the usePopoverProps hook they
// share) ever run. `anchor` doesn't factor into this choice: the custom
// renderer is perfectly compatible with a real anchor too — it's still
// `position: absolute` relative to its own positioned ancestor either way,
// it just positions against the anchor's own edges instead of the
// ancestor's when one is given (see usePopoverProps' own real-anchor
// branch, and pickPositionRelativeTo's own `container` option in
// visible_rect.js for how the ancestor-relative coordinate conversion
// still applies regardless).
const ControlledPopover = (props) => {
  if (props.layer === "local") {
    if (import.meta.dev && props.aboveModals) {
      console.warn(
        `Popover: aboveModals is ignored with layer="local". A local popover is under the top layer, so under any modal: leave layer at "top" (container="safe-area" keeps it clear of the bars).`,
      );
    }
    return <PopoverCustom {...props} />;
  }
  if (props.aboveModals) {
    return <PopoverAboveModals {...props} />;
  }
  return <PopoverViaAttribute {...props} />;
};

// See this file's top comment for why this and PopoverCustom are two
// components sharing one hook, rather than one component branching
// internally.
const PopoverViaAttribute = (props) => {
  const [backdropProps, contentProps] = usePopoverProps(props);
  return (
    <>
      {backdropProps && <Box {...backdropProps} />}
      <Box {...contentProps} />
    </>
  );
};

// Rendered into a host that goes into the topmost modal while one is open,
// and stands in the home element otherwise (see popup_above_modals.js). The
// host first: its layout effect has it placed before the popover's own run.
const PopoverAboveModals = (props) => {
  const [hostEl, homeRef] = useAboveModalsHost();
  const [backdropProps, contentProps] = usePopoverProps(props);
  return (
    <>
      <div
        ref={homeRef}
        className="navi_above_modals_home"
        // eslint-disable-next-line react/no-unknown-property
        navi-out-of-flow=""
      />
      {createPortal(
        <>
          {backdropProps && <Box {...backdropProps} />}
          <Box {...contentProps} />
        </>,
        hostEl,
      )}
    </>
  );
};

const PopoverCustom = (props) => {
  const [backdropProps, contentProps] = usePopoverProps(props);
  return (
    <>
      {backdropProps && <Box {...backdropProps} />}
      {/* Own positioned ancestor for the popover below, not the backdrop —
          the backdrop only ever fades (no translate/scale), so it can never
          contribute overflow the way the popover's own slide/scale
          animation can (see this file's top comment for why that clip
          wrapper exists at all). */}
      <div
        className="navi_popover_clip_wrapper"
        // Out of flow like the popover it holds — see the popover's own
        // contentProps for what reads the marker.
        // eslint-disable-next-line react/no-unknown-property
        navi-out-of-flow=""
      >
        <Box {...contentProps} />
      </div>
    </>
  );
};

/**
 * Everything both rendering strategies share once an `openController` is
 * already resolved (by `ControlledPopover`'s callers above): focus/debug/id
 * plumbing, capture setup, animation-attribute resolution, the open-commit
 * sequence, the close handler, and the open/position/close sequence itself
 * — inlined here, branching on `isTopLayer` at each point the two renderers
 * genuinely differ (see this file's top comment for why it's inlined
 * rather than split into two functions). Returns `[backdropProps,
 * contentProps]` — two plain prop objects ready to spread onto a
 * backdrop/content element each.
 */
const usePopoverProps = (props) => {
  const backdropProps = {};
  const contentProps = {};
  const defaultRef = useRef();
  props.ref = props.ref || defaultRef;
  const {
    openController,
    // "top" (default) → via-attribute, in the browser's own top layer;
    // "local" → custom, resolved to the popover's own positioned ancestor.
    // Picks the rendering strategy directly — not an "anchor fallback", see
    // this file's top comment for why that distinction matters. Independent
    // of anchorProp — a real anchor works with either renderer.
    layer = "top",
    // see the positionArea grammar in the file's top comment
    positionArea = "bottom",
    positionAreaFixed,
    // positionArea used instead whenever a real anchor is too big to bother
    // anchoring to (pickPositionRelativeTo's own isAnchorTooBig, always
    // checked — see its doc in visible_rect.js) — forwarded as-is, same
    // "center" default.
    positionAreaWhenAnchorIsInvalid,
    marginWithContainer = 0,
    container = "app",
    // Read by ControlledPopover, which renders it into a host that follows
    // the modals, and by openEffect for what a move asks of an open popover.
    aboveModals,
    closeByDrag = false,
    // What a push out by closeByDrag means: keep, or cancel.
    dragEffect = "close",
    // "close"  → pointer press outside closes (a plain close = commit)
    // "cancel" → pointer press outside closes AS A CANCEL (revert)
    // "capture"→ absorb the press, stay open
    // "ignore"   → no backdrop
    pressOutside = "ignore",
    // Whether there is a wall between the popover and the page at all, asked
    // before what a press on it does (pressOutside) and
    // before how it is painted (backdropVariant below). false with a closing
    // effect is a press that both dismisses the popover and reaches whatever
    // it landed on.
    backdrop = true,
    // How loudly the backdrop says it is there — independent of what it
    // *does* (that's pressOutside above). "auto" keeps
    // the paint the effect implies; "lift" asks for the opaque wall, and
    // "discrete"/"invisible" tone it down or stop drawing it — none of them
    // gives up the outside click, a wall that is not seen is still a wall
    // (that is `backdrop` above).
    backdropVariant = "auto",
    // The paint itself, when the tokens behind backdropVariant are not what
    // this one popover wants. Named/forwarded rather than left in ...rest:
    // rest lands on the popover element, and these belong to its backdrop,
    // which is a sibling element (see this file's top comment).
    backdropColor,
    backdropFilter,
    // Read at the opening, with the backdrop it would otherwise be worked out
    // from (see openEffect).
    themeColor,
    scrollCapture,
    focusCapture,
    // "auto" (default) → the popover follows its content. "frozen" → measured
    // once, held at that size while open. See this prop's own JSDoc above.
    sizing = "auto",
    // Destructured (not left in ...rest) so they reach the DOM as the
    // data-expand-x/y attributes the CSS above reads, never as Box's own
    // expandX/expandY style props — a popover's fill is its clamped max
    // (--x-popover-max-*), not a percentage of whatever holds it.
    expand,
    expandX,
    expandY,
    animation: animationProp,
    // Read by the closing lift alone (see transitionChange below).
    lift = "box",
    liftAnchor,
    anchor,
    anchorCustomEventDetail = "override",
    marginWithAnchor = 0,
    // Makes the popover itself a valid focus target so
    // autoFocus="last-resort" below has somewhere to land when it contains
    // nothing focusable of its own — -1 keeps it out of the normal Tab order (it's only ever reached
    // programmatically).
    tabIndex = -1,
    // See use_auto_focus.js's own docs for why this must never reach the DOM
    // as a plain `autofocus` attribute — useAutoFocus below takes over
    // instead, so it's read here rather than left in `rest`.
    autoFocus = "last-resort",
    onKeyDown,
    // Read here (rather than left in `rest`) for two reasons: it must never
    // reach the DOM as an `onopen` attribute, and the controller — not this
    // render — is what calls it, at the one moment that makes it useful (see
    // openController.onOpen below).
    onOpen,
    children: childrenProp,
    mount,
    // Read by usePopupName below, never written on the element.
    openerAriaLabel,
    openerAriaLabelledBy,
    ...restGiven
  } = props;
  const rest = dropPickerPopupProps(restGiven, "Popover");
  // Assigned on every render, like openEffect below, so it always closes over
  // the latest prop. Called by openController.open() before the content is
  // built: what this popup opens ON is known before anything reads it.
  openController.onOpen = onOpen || null;
  const contentMounted = usePopupContentMount(openController, props.ref, {
    mount,
    anchor,
  });
  const [nameProps, registerTitle] = usePopupName({
    ariaLabel: rest["aria-label"],
    ariaLabelledBy: rest["aria-labelledby"],
    openerAriaLabel,
    openerAriaLabelledBy,
  });
  const children = contentMounted ? (
    <PopupValueContext.Provider value={openController.popupValueSignal}>
      <PopupTitleContext.Provider value={registerTitle}>
        {childrenProp}
      </PopupTitleContext.Provider>
    </PopupValueContext.Provider>
  ) : null;
  const isTopLayer = layer === "top";
  if (import.meta.dev && !isTopLayer && container !== "app") {
    console.warn(
      `Popover: container="${container}" is for layer="top". A layer="local" popover is placed in its positioned ancestor; put that ancestor where it should be.`,
    );
  }
  const placesInSafeArea = isTopLayer && container === "safe-area";
  const ref = props.ref;
  const backdropRef = useRef();
  // Disarms a still-pending backdrop hide from a previous close (see
  // armPointerDownOutsideClose below) — set at close time, read at the next
  // open, two separate invocations of openEffect that don't otherwise share
  // any scope, hence the ref.
  const disarmBackdropHideRef = useRef(null);
  const defaultId = useGeneratedId();
  const id = rest.id || defaultId;
  const backdropId = `${id}-backdrop`;
  const debugPopup = useDebugPopup();
  const debugFocus = useDebugFocus();
  const debugInteraction = useDebugInteraction();
  const autoFocusProps = useAutoFocus(ref, autoFocus);
  // `{ open, close: "lifting" }`: the opening is `open`, the close lifts. A
  // popover opens placed against its anchor, never out of it, so a plain
  // "lifting" plays no movement either way.
  const [animation, liftsOnClose] =
    animationProp !== null && typeof animationProp === "object"
      ? [animationProp.open, animationProp.close === "lifting"]
      : [animationProp === "lifting" ? undefined : animationProp, false];
  if (
    import.meta.dev &&
    animationProp !== null &&
    typeof animationProp === "object" &&
    animationProp.close !== undefined &&
    animationProp.close !== "lifting"
  ) {
    console.warn(
      `[navi] Popover animation={{ close: ${JSON.stringify(animationProp.close)} }}: "lifting" is the only close that differs from the opening; every other kind closes by playing the opening backwards.`,
    );
  }
  if (liftsOnClose) {
    installPopupLiftCss();
  }
  // animation={true} or "auto" always resolves to "sliding" or "scaling"
  // (see resolveAutoAnimationKind).
  const isAutoAnimation = animation === true || animation === "auto";

  // Inside a <PopupGroup> the wall is the group's (see popup_group.jsx): this
  // popover draws none, and the group decides what a press outside does.
  const popupGroup = useContext(PopupGroupContext);
  useLayoutEffect(() => {
    if (!popupGroup) {
      return undefined;
    }
    return popupGroup.register(openController);
  }, [popupGroup, openController]);
  const hasBackdrop = pressOutside !== "ignore" && backdrop && !popupGroup;
  const swipeToCloseSides = resolveSwipeToCloseSides(closeByDrag, positionArea);
  if (!popupGroup && !backdrop && pressOutside === "capture") {
    console.warn(
      `Popover: pressOutside="capture" needs a backdrop. Absorbing a press is what a wall does, and backdrop={false} takes it away — every press outside reaches the page, exactly as with "ignore".`,
    );
  }
  // positionPopover lives in openEffect's closure — created once, when the
  // popover opens. Reading the placement props through a ref instead of that
  // closure is what lets a change while open take effect on the spot (see the
  // reposition effect below) rather than only on the next opening.
  const positionPropsRef = useRef(null);
  positionPropsRef.current = {
    positionArea,
    positionAreaFixed,
    positionAreaWhenAnchorIsInvalid,
    marginWithAnchor,
    marginWithContainer,
    placesInSafeArea,
  };
  const repositionRef = useRef(null);
  useEffect(() => {
    repositionRef.current?.(
      new CustomEvent("position_props_change", { detail: {} }),
    );
  }, [
    positionArea,
    positionAreaFixed,
    positionAreaWhenAnchorIsInvalid,
    marginWithAnchor,
    marginWithContainer,
    placesInSafeArea,
  ]);
  // The freeze is taken where the value changes, not only at open time: a
  // popover showing skeletons first says sizing="auto" until its content is
  // there, and would otherwise be held at the size of the waiting state.
  // Opening while already "frozen" is openEffect's own case.
  useEffect(() => {
    const popoverEl = ref.current;
    if (!popoverEl || !openController.opened) {
      return;
    }
    if (sizing === "frozen") {
      freezeSize(popoverEl);
    } else {
      unfreezeSize(popoverEl);
    }
  }, [sizing]);
  // The custom renderer starts hidden from the stylesheet ([navi-hidden] on
  // .navi_popover/.navi_popover_backdrop above), never from a layout effect:
  // a plain div has no native hidden default the way [popover]/<dialog> do,
  // and an effect leaves a window where the browser paints it visible first.
  // aria-expanded starts "false" the same way, but via a static literal
  // JSX prop on contentProps/backdropProps below instead of a layout
  // effect — see that prop's own comment for why a *constant* value there
  // is safe to combine with the imperative setAttribute("aria-expanded", …)
  // toggling done elsewhere in this file (open/close), and for why it
  // needs to be present synchronously from the very first commit, not a
  // layout effect later: a descendant relying on useDisplayedLayoutEffect
  // (see that file) to detect "this ancestor just opened" checks for
  // aria-expanded's mere presence at its own, earlier-firing layout effect
  // (Preact fires child effects before parent effects) — if this file set
  // it via its own layout effect instead, that check would run too early
  // and see no aria-expanded at all yet, wrongly falling back to the
  // slower, flash-prone `toggle` event instead of the fast, pre-paint
  // MutationObserver path.

  // The close alone lifts (see popup_lift.js): the lifted node travels into
  // `liftAnchor`, read once the close is made — `onClose` may be what renders
  // it — or back into the anchor the popover was placed against.
  const anchorElementRef = useRef(null);
  openController.transitionChange = liftsOnClose
    ? (applyChange, { opened, event }) => {
        const popoverEl = ref.current;
        // A change a page change carries moves with that page (see
        // page_change.js).
        if (opened || !popoverEl || event.detail.silent) {
          applyChange();
          return;
        }
        liftPopupFromAnchor(
          popoverEl,
          liftAnchor
            ? () =>
                resolveNamedLiftAnchor(
                  liftAnchor,
                  openController.popupValueSignal.peek(),
                )
            : () => anchorElementRef.current,
          applyChange,
          { opened, lift, waitForAnchor: Boolean(liftAnchor) },
        );
      }
    : null;

  openController.getElement = () => ref.current;
  openController.openEffect = (e) => {
    const popoverEl = ref.current;
    // backdropEl is null when there is no wall (pressOutside "ignore", or
    // backdrop={false}): the backdrop isn't rendered at all then.
    const backdropEl = backdropRef.current;
    if (!popoverEl) {
      if (import.meta.dev) {
        warnPopupHasNoElementToOpen("popover");
      }
      return undefined;
    }
    if (import.meta.dev) {
      warnAboutUnreachableOutsideRegions(popoverEl);
    }
    if (
      import.meta.dev &&
      popupGroup &&
      (backdropColor ||
        backdropFilter ||
        (backdropVariant && backdropVariant !== "auto"))
    ) {
      warnWallPropsInsidePopupGroup("Popover");
    }
    // First, so the group already stands where it stands in the top layer
    // when this popover reads its anchor and shows itself above it.
    popupGroup?.engage({
      openController,
      popupElement: popoverEl,
      pressOutside,
      event: e,
    });

    // Set by useOpenControllerByProps for the very first open triggered by
    // `open`/`defaultOpen` already being truthy at mount — there's nothing
    // to visually transition away from (nothing was ever shown as "closed"
    // to the user), so this open skips the animation entirely instead of
    // playing it against a closed frame that was never actually seen. Set
    // too for an open the page changing carries: that page is its movement
    // (see page_change.js). See the final commit step below for how that's
    // done.
    const silent = Boolean(e.detail.silent);

    const [cleanup, addCleanup] = createPubSub(true);

    // An anchor works for either renderer: the custom renderer is still
    // `position: absolute` relative to its own positioned ancestor either way
    // — see pickPositionRelativeTo's own `container` option below for how the
    // ancestor-relative coordinate conversion still applies. Inlined rather
    // than a standalone function since it only has this one call site.
    const readsOpenDetail = anchorCustomEventDetail === "override";
    let anchorElement;
    if (readsOpenDetail && e.detail.anchor) {
      // An anchor named by the open is about THIS opening — a menu belongs at
      // the point the press happened, and the press knows that point while the
      // popover only knows what it was declared with. So it wins over the
      // `anchor` prop, which says where to open when nobody says.
      anchorElement = e.detail.anchor;
    } else if (typeof anchor === "string") {
      // Resolved at open time (not render time) via getElementById — mainly
      // for defaultOpen, where there's no triggering event/ref yet to read a
      // real element from, only an id known up front (e.g. a popover nested
      // inside another, anchored to an element rendered by that ancestor).
      anchorElement = document.getElementById(anchor);
      if (!anchorElement) {
        console.warn(`Popover: anchor="${anchor}" did not match any element`);
      }
    } else if (anchor) {
      // anchor prop is a ref or a DOM element — a ref is unwrapped even when
      // it holds nothing: falling back to the ref object itself would pass the
      // "is there an anchor?" test below with something that has no box.
      anchorElement = "current" in anchor ? anchor.current : anchor;
    } else if (readsOpenDetail) {
      // Nobody named a place and none was declared: the element that asked is
      // the element opened against.
      anchorElement = e.detail.source;
    }
    const hasAnchorElement = Boolean(anchorElement);
    anchorElementRef.current = anchorElement || null;
    if (import.meta.dev && swipeToCloseSides && hasAnchorElement) {
      console.warn(
        `Popover: closeByDrag is ignored, this opening placed the popover against an anchor rather than in its container. A popover pushed away has no anchor: anchorCustomEventDetail="ignore" and no anchor prop.`,
        anchorElement,
      );
    }
    // getPositionedParent already resolves to document.documentElement for
    // the via-attribute renderer on its own (popoverEl's own `popover`
    // attribute, present from render regardless of whether it's actually
    // open yet — see offset_parent.js's own doc) — no isTopLayer branch
    // needed here.
    const positionedAncestor = getPositionedParent(popoverEl);
    // Drives the via-attribute renderer's own position: fixed/absolute
    // switch (see this file's top comment) — set here, before any
    // positioning/measurement runs, so the first measurement already sees it.
    // True only for a real anchor that itself scrolls with the document —
    // that's the one case `absolute` (scrolling in lockstep with it) is
    // correct; not just "has an anchor at all", since an anchor that's
    // itself `position: fixed`, or nested inside something that is (e.g.
    // anchored to an element inside another top-layer popover/modal dialog,
    // which are always `position: fixed` — see popover.jsx's/dialog.jsx's
    // own `[popover]`/`[data-layer="top"]` rules), stays pinned to the
    // viewport regardless of document scroll too, so this popover must stay
    // `fixed` right alongside it instead — switching to `absolute` there
    // would make it drift away from an anchor that never actually moves.
    if (hasAnchorElement && !findSelfOrAncestorFixedPosition(anchorElement)) {
      popoverEl.setAttribute("data-anchor-scrolls", "");
    } else {
      popoverEl.removeAttribute("data-anchor-scrolls");
    }

    if (!isTopLayer) {
      // Assigned fresh on every open (including reopen) — see
      // --popover-stack-order's own CSS comment. Same value on the backdrop
      // below so this instance's own content/backdrop pair still resolves
      // their own tie via DOM order.
      const stackOrder = openLocalPopoverCount++;
      popoverEl.style.setProperty("--popover-stack-order", stackOrder);
      if (backdropEl) {
        backdropEl.style.setProperty("--popover-stack-order", stackOrder);
      }
    }

    const { parsedPositionArea, resolvedAnimationKind } =
      resolvePositionAreaAndAnimationKind({
        positionArea,
        isAutoAnimation,
        animation,
        animationAnchor: anchorElement,
      });

    // Suppressed until the popover is actually measured/positioned below —
    // see popup_css.js's top comment for why @starting-style can't drive the
    // opening transition (it needs the popover's actual resting position
    // already in place, which requires a layout box that only exists once
    // shown).
    popoverEl.style.transitionProperty = "none";

    if (backdropEl) {
      // Disarm a still-pending hide from a previous close: a click
      // arriving later must not hide the fresh instance this open is
      // about to show.
      disarmBackdropHideRef.current?.();
      disarmBackdropHideRef.current = null;
      // transitionProperty stays "none" here for both — reset later, in the
      // final commit step alongside popoverEl's own, so a `silent` open (see
      // above) can keep both elements' transitions suppressed right up until
      // after their aria-expanded flip, the same way it does for popoverEl.
      backdropEl.style.transitionProperty = "none";
      if (isTopLayer) {
        // Hidden first if a previous close's deferred hidePopover() (see
        // the close handler below) hasn't run yet — showPopover() throws
        // on an already-open element. Showing it fresh here (rather than
        // reusing an older still-open instance) resets its top-layer
        // position to right below whatever shows next, which matters when
        // other popovers already opened in between.
        if (backdropEl.matches(":popover-open")) {
          backdropEl.hidePopover();
        }
        // Same reflow trick as the real popover below (no @starting-style):
        // the backdrop's own fade needs a genuinely rendered "closed" frame
        // to transition from, not a jump straight from not-rendered to
        // aria-expanded="true". Shown *before* popoverEl below — the top
        // layer stacks later showPopover() calls above earlier ones, so the
        // backdrop must go first for the real popover to end up on top.
        backdropEl.showPopover();
        // Also cleared here, not just in the custom-renderer branch below:
        // showPopover() alone only wins over [navi-hidden] { display: none }
        // (see that rule's own comment) when nothing *else* authored also
        // sets display on this element — a consumer combining layer="top"
        // with e.g. Popup's own flex prop does exactly that, and CSS origin
        // rules mean *any* author rule beats the UA stylesheet's own
        // [popover]:not(:popover-open) default regardless of specificity,
        // so showPopover() toggling :popover-open alone isn't sufficient in
        // that case — this is the actual, load-bearing hide mechanism then.
        backdropEl.removeAttribute("navi-hidden");
        backdropEl.getBoundingClientRect();
      } else {
        backdropEl.removeAttribute("navi-hidden");
        backdropEl.getBoundingClientRect();
      }
      // aria-expanded stays "false" here — flipped later, once
      // navi-animation has actually been set on the backdrop (see the final
      // commit step below): flipping it here, before that attribute exists,
      // would mean the "closed"→"open" opacity change happens while the
      // CSS's own [navi-animation] rule doesn't match yet, so no transition
      // would ever play.
    }

    if (isTopLayer) {
      popoverEl.showPopover();
      // See the backdrop's own identical call above for why this is
      // needed even in the native/top-layer case, not just the custom
      // renderer's own branch below.
      popoverEl.removeAttribute("navi-hidden");
      // aria-expanded stays "false" here — transitions are still
      // suppressed, so this doesn't matter yet — and only flips once
      // positioned below. Shown *after* the backdrop above so it stacks on
      // top of it in the top layer.
    } else {
      // Not "showPopover()" — just making it visible again, synchronously,
      // so it's measurable below even though aria-expanded is still
      // "false" (see this file's top comment for why the two are
      // deliberately decoupled).
      popoverEl.removeAttribute("navi-hidden");
    }

    // What we observe for repositioning on resize/scroll/visibility
    // changes: the anchor itself whenever there's a real one (either
    // renderer), otherwise whatever we're docked against instead —
    // positionedAncestor already is document.documentElement for the
    // via-attribute renderer (see its own computation above).
    const effectiveAnchor = hasAnchorElement
      ? anchorElement
      : positionedAncestor;

    const positionPopover = (positionEvent) => {
      const {
        positionArea,
        positionAreaFixed,
        positionAreaWhenAnchorIsInvalid,
        marginWithAnchor,
        marginWithContainer,
        placesInSafeArea,
      } = positionPropsRef.current;
      // undefined keeps the app's own screen (setPlacementViewportInsets).
      // Read on the popover: inside a modal the band leaves the bars out.
      const viewportInsets = placesInSafeArea
        ? getSafeAreaInsets(popoverEl)
        : undefined;
      let position;

      if (hasAnchorElement) {
        const { width, height } = anchorElement.getBoundingClientRect();
        const {
          left: borderLeft,
          right: borderRight,
          top: borderTop,
          bottom: borderBottom,
        } = getBorderSizes(anchorElement);
        popoverEl.style.setProperty(
          "--anchor-width",
          `${snapToPixel(width)}px`,
        );
        popoverEl.style.setProperty(
          "--anchor-height",
          `${snapToPixel(height)}px`,
        );
        popoverEl.style.setProperty(
          "--anchor-inner-width",
          `${snapToPixel(width - borderLeft - borderRight)}px`,
        );
        popoverEl.style.setProperty(
          "--anchor-inner-height",
          `${snapToPixel(height - borderTop - borderBottom)}px`,
        );
        const minLeft = 1;
        // Cleared so pickPositionRelativeTo measures the popover's natural
        // (unconstrained) size — the flip threshold must compare against the
        // real content size, not one already truncated by a stale value.
        popoverEl.style.removeProperty("--container-position-remaining-height");
        popoverEl.style.removeProperty("--container-position-remaining-width");
        const pickOptions = {
          positionArea,
          positionAreaFixed,
          positionAreaWhenAnchorIsInvalid,
          marginWithAnchor: resolveMarginInPixels(
            marginWithAnchor,
            "marginWithAnchor",
          ),
          marginWithContainer: resolveMarginInPixels(
            marginWithContainer,
            "marginWithContainer",
          ),
          // Only meaningful for the custom renderer: popoverEl is always
          // position: absolute relative to its own positioned ancestor,
          // real anchor or not — this tells pickPositionRelativeTo to
          // convert the computed coordinates into that ancestor's own
          // local space instead of assuming document-relative absolute
          // (see its own doc in visible_rect.js). positionedAncestor is
          // already document.documentElement for the via-attribute
          // renderer, same as omitting `container` entirely would resolve
          // to on its own.
          container: positionedAncestor,
          viewportInsets,
          minLeft,
          event: positionEvent,
        };
        position = pickPositionRelativeTo(
          popoverEl,
          anchorElement,
          pickOptions,
        );
        position = { ...position, left: Math.max(position.left, minLeft) };
        applyNewPosition(popoverEl, position);
        // applyNewPosition above just set --container-position-remaining-
        // width/height to the real available space near the anchor —
        // narrower than the "natural" size just measured, whenever there
        // isn't enough room. If that actually changes the popover's own
        // rendered box (e.g. its text rewraps once truly constrained), the
        // position picked above was computed against the wrong (wider,
        // shorter) box — left uncorrected, it paints one frame too high/low
        // before ever getting a chance to fix itself, since the
        // ResizeObserver watching this same element for exactly that
        // (rectEffect.observeSize below) only reacts on the *next*
        // animation frame (see visible_rect.js's own observeSize comment
        // for why: reacting synchronously there would re-trigger the very
        // observer that just fired, the "ResizeObserver loop" it's built to
        // avoid). Re-measuring here instead, still without clearing the
        // constraint this time (unlike above — it's now the real, final
        // value, not a stale one), converges before this function ever
        // returns, so nothing gets painted in between.
        if (
          popoverEl.offsetWidth !== position.width ||
          popoverEl.offsetHeight !== position.height
        ) {
          position = pickPositionRelativeTo(
            popoverEl,
            anchorElement,
            pickOptions,
          );
          position = { ...position, left: Math.max(position.left, minLeft) };
          applyNewPosition(popoverEl, position);
        }
      } else {
        // No real anchor: dock against a container instead — omitting
        // pickPositionRelativeTo's own `anchor` argument entirely puts it
        // in its own container-docked mode (see its own doc for what that
        // changes). positionedAncestor is passed either way — already
        // document.documentElement for the via-attribute renderer (see its
        // own computation above), the real positioned ancestor for the
        // custom renderer, already computed above for visibleRectEffect's
        // own observation target regardless.
        const pickOptions = {
          positionArea,
          container: positionedAncestor,
          viewportInsets,
          marginWithContainer: resolveMarginInPixels(
            marginWithContainer,
            "marginWithContainer",
          ),
          event: positionEvent,
        };
        position = pickPositionRelativeTo(popoverEl, null, pickOptions);
        applyNewPosition(popoverEl, position);
        // Same reasoning as the real-anchor branch above — a first open
        // starts from the same unconstrained state (no
        // --container-position-remaining-width/height set yet either),
        // so the same rewrap-after-constraint mismatch can happen here too.
        if (
          popoverEl.offsetWidth !== position.width ||
          popoverEl.offsetHeight !== position.height
        ) {
          position = pickPositionRelativeTo(popoverEl, null, pickOptions);
          applyNewPosition(popoverEl, position);
        }
      }
      debugPopup(
        positionEvent,
        `positionPopover() -> left: ${position.left}, top: ${position.top}`,
      );
      // A descendant's own visibleRectEffect (visible_rect.js — e.g. a
      // Callout, or another nested Popover, anchored to something inside
      // this one) knowing to recheck its own position whenever this popover
      // itself moves is handled generically by applyNewPosition itself
      // (dispatches navi_position_change on every call) — nothing to do
      // here.
    };

    // With no backdrop of its own to catch a press, the popover hears an
    // outside one from the document and takes nothing from it: it closes, and
    // the press goes on to whatever it landed on (armOutsidePressClose). Not
    // inside a group: the group's wall is up, and the group hears the press.
    if (
      !hasBackdrop &&
      !popupGroup &&
      (pressOutside === "close" || pressOutside === "cancel")
    ) {
      addCleanup(
        armOutsidePressClose(popoverEl, {
          openController,
          pressOutside,
        }),
      );
    }
    if (scrollCapture) {
      addCleanup(
        trapScrollInside(popoverEl, {
          // A group's ::backdrop covers the page while this popover is open.
          backdrop: popupGroup ? true : backdropEl,
        }),
      );
    }
    if (focusCapture) {
      addCleanup(trapFocusInside(popoverEl, { debug: debugFocus }));
    }

    // Real top-layer stacking is call-order-based (see this file's own
    // "the top layer stacks later showPopover() calls above earlier ones"
    // comment) — so when a popover nests inside another openable ancestor
    // (a <dialog>, another popover, a <details>, or an [aria-expanded]
    // container) and that ancestor *closes and reopens* while we ourselves
    // stay open the whole time, the ancestor's own fresh showModal()/
    // showPopover() call ends up later than our own stale one, leaving us
    // stacked underneath it — even though we never actually closed (an
    // ancestor closing hides us for free via the normal "display: none
    // cascades through the top layer too" rule, no explicit hidePopover()
    // needed for that half). Deliberately does NOT go through
    // openController/requestClose — we're not being asked to close, only to
    // re-assert our own stacking position once the ancestor comes back.
    // Scoped to this one opening — "while we ourselves stay open the whole
    // time" above is the entire premise, so the observer must go with the
    // close (addCleanup), not outlive it. Left registered past the close it
    // keeps answering for an opening that is over: the next reopen of the
    // ancestor re-shows a popover the user closed, and once that ancestor is
    // one whose children unmount while it's closed (a <dialog> with
    // mount="while-opened" content), showPopover() lands on a detached node
    // and throws InvalidStateError from inside the MutationObserver callback.
    if (isTopLayer) {
      addCleanup(
        onAncestorReopen(popoverEl, () => {
          if (backdropEl?.matches(":popover-open")) {
            backdropEl.hidePopover();
          }
          backdropEl?.showPopover();
          if (popoverEl.matches(":popover-open")) {
            popoverEl.hidePopover();
          }
          popoverEl.showPopover();
        }),
      );
    }

    let anchorVisibilityRatio = 1;
    const placeUnlessAnchorOutOfView = (placeEvent) => {
      // Only a real anchor can meaningfully go "out of view" — gating on
      // document.documentElement's own visibilityRatio (used for
      // anchorless/docked popups) would wrongly skip positioning on a
      // tall page, since its ratio is often low even when nothing's
      // hidden. hasAnchorElement is already false for the custom
      // renderer, so this never triggers for it either.
      // A popover holding the focus stays shown and placed: hidden, it would
      // take what one is typing into out of sight — and the keyboard its own
      // field raised can be what covers the anchor.
      if (
        hasAnchorElement &&
        anchorVisibilityRatio <= 0.2 &&
        !popoverEl.contains(document.activeElement)
      ) {
        popoverEl.setAttribute("data-anchor-out-of-view", "");
        return false;
      }
      popoverEl.removeAttribute("data-anchor-out-of-view");
      positionPopover(placeEvent);
      return true;
    };
    const rectEffect = visibleRectEffect(
      effectiveAnchor,
      ({ visibilityRatio }, { event }) => {
        anchorVisibilityRatio = visibilityRatio;
        // Before the out-of-view rule: a keyboard going over the anchor, behind
        // the sheet that raised it, hides nothing.
        if (deferPlacementWhileCovered(popoverEl)) {
          return;
        }
        // Same as Dialog's own — a popup with a scrolling body and a footer
        // swallows the field it just got shorter around. See
        // keepFocusedElementVisible's own doc in popup_shared.js.
        if (placeUnlessAnchorOutOfView(event) && mayHaveHiddenFocus(event)) {
          keepFocusedElementVisible(popoverEl);
        }
      },
      {
        event: e,
        // it's ok for the popover to become unsync with the anchor size
        // (we could even argue it's a feature as it helps to keep the popover position stable)
        skipElementResize: true,
      },
    );
    // Re-run positioning whenever the popover's own content changes size
    // while open (e.g. an expand/collapse toggle inside it) — not just when
    // the anchor itself moves/resizes/re-anchors.
    rectEffect.observeSize(popoverEl);
    // A bar mounting or leaving moves the safe area and leaves the viewport as
    // it was, so rectEffect.check() would find nothing changed: placed
    // directly. "resize", so the popover glides to its new place.
    if (isTopLayer) {
      addCleanup(
        onFixedBarSpaceChange(() => {
          if (!positionPropsRef.current.placesInSafeArea) {
            return;
          }
          if (deferPlacementWhileCovered(popoverEl)) {
            return;
          }
          placeUnlessAnchorOutOfView(new CustomEvent("resize"));
        }),
      );
    }
    // Whatever its own backdrop: a modal dialog above leaves all of the page
    // inert, a popover without a wall included. layer="local" is left out, its
    // ceiling answers to its container.
    if (isTopLayer) {
      const enterCover = () =>
        enterCoverStack(popoverEl, {
          ceiling: "--popover-maxmax-height",
          holdsBelow: false,
          // "resize": see Dialog's own.
          place: () => {
            if (placeUnlessAnchorOutOfView(new CustomEvent("resize"))) {
              keepFocusedElementVisible(popoverEl);
            }
          },
        });
      let leaveCover = enterCover();
      addCleanup(() => {
        leaveCover();
      });
      if (aboveModals) {
        // Moved into a modal, or out of one, and shown again there (see
        // popup_above_modals.js): it is above that modal, which holds nothing
        // of it, so it goes back on top of the stack too. Placed again in the
        // band of the layer it is in, gliding there ("resize").
        const onAboveModalsMove = () => {
          leaveCover();
          leaveCover = enterCover();
          placeUnlessAnchorOutOfView(new CustomEvent("resize"));
        };
        popoverEl.addEventListener(ABOVE_MODALS_MOVE_EVENT, onAboveModalsMove);
        addCleanup(() => {
          popoverEl.removeEventListener(
            ABOVE_MODALS_MOVE_EVENT,
            onAboveModalsMove,
          );
        });
      }
    }
    // Content that sizes itself once on screen (a shrink-wrapped BadgeList)
    // says so, after the placement read it: placed again on the spot, where
    // observeSize answers a frame late. Stopped here, since a popup further up
    // holds this one out of flow and does not resize with it.
    const onContentSizeChange = (sizeChangeEvent) => {
      sizeChangeEvent.stopPropagation();
      rectEffect.check(new CustomEvent(ELEMENT_SIZE_CHANGE));
    };
    popoverEl.addEventListener("navi_size_change", onContentSizeChange);
    addCleanup(() => {
      popoverEl.removeEventListener("navi_size_change", onContentSizeChange);
    });
    // Exposed for the placement-props effect above, which needs to re-place an
    // already-open popover.
    repositionRef.current = (repositionEvent) => {
      // data-position-*-current pins an open popover to the side it first
      // resolved to, so scrolling or a content resize never makes it jump
      // (pickPositionRelativeTo reads it back and prefers it over the
      // requested area). A new placement request is precisely the case where
      // that memory must not win — drop it before re-resolving.
      popoverEl.removeAttribute("data-position-x-current");
      popoverEl.removeAttribute("data-position-y-current");
      positionPopover(repositionEvent);
    };
    addCleanup(() => {
      repositionRef.current = null;
    });
    // A descendant anchored to something inside this popover (a Callout, a
    // further-nested Popover) needing to know about this popover's own
    // repositioning transition — not just that the target changed
    // (navi_position_change above), but that a real, currently-playing
    // transition is moving it right now — is handled generically by
    // applyNewPosition itself (see its own notifyPositionTransition in
    // visible_rect.js), since positionPopover already goes through it
    // above; nothing to wire up here.
    addCleanup(() => {
      rectEffect.disconnect();
    });
    if (sizing === "frozen") {
      // After rectEffect's own setup, which has already placed the popover:
      // the caps that placement writes
      // (--container-position-remaining-*) are part of what decides the size
      // being taken, so measuring before it would freeze a box the popover
      // never actually had.
      freezeSize(popoverEl);
    }

    // "sliding"/"expanding" need a concrete direction (see
    // resolveDirectionValue) — resolved here, once, now that rectEffect's
    // own setup has already called positionPopover() above and the actual
    // position is known (pickPositionRelativeTo, for a real anchor, may
    // have picked a different side than requested, written onto
    // data-position-y/x-current — reading that back is what makes
    // "expanding" point the right way), and before transitions are
    // re-enabled below (same constraint as positioning itself). Mirrored
    // onto the backdrop too (see the backdrop's own CSS comment for why it
    // only ever fades regardless of which kind it is).
    let resolvedAnimation = resolvedAnimationKind;
    if (resolvedAnimationKind === "sliding") {
      resolvedAnimation =
        resolveDirectionValue(parsedPositionArea.y, parsedPositionArea.x, {
          prefix: "slide-from",
        }) ?? "slide-from-top";
    } else if (resolvedAnimationKind === "expanding") {
      resolvedAnimation =
        resolveDirectionValue(
          popoverEl.getAttribute("data-position-y-current"),
          popoverEl.getAttribute("data-position-x-current"),
          { prefix: "expand" },
        ) ?? "expand-up";
    }
    if (resolvedAnimation) {
      popoverEl.setAttribute("navi-animation", resolvedAnimation);
      backdropEl?.setAttribute("navi-animation", resolvedAnimation);
    } else {
      popoverEl.removeAttribute("navi-animation");
      backdropEl?.removeAttribute("navi-animation");
    }
    const hasCssTransitionAnimation = Boolean(resolvedAnimationKind);

    // The final step of open — commits the correctly positioned "closed"
    // frame set up above as a real rendered state (the reflow), re-enables
    // transitions, flips aria-expanded="true" (only then does the CSS
    // transition play, from that just-committed frame to the open one,
    // with no @starting-style involved at all — see popup_css.js's top
    // comment), suppresses pointer events until it settles, and transfers
    // focus in. Inlined rather than a standalone function since it only
    // has this one call site.
    //
    // `silent` (mounting already open, or carried by a page change) flips the
    // order instead: aria-expanded first, *then* re-enable transitions, with
    // its own forced reflow in between the two — without that reflow, the
    // browser coalesces "flip aria-expanded" and "re-enable transitions"
    // into a single style recalculation where, by the time anything is
    // actually computed, transitions are already back on — which is
    // transition-eligible against the earlier "closed" frame below and
    // plays the animation anyway, JS statement order notwithstanding.
    popoverEl.getBoundingClientRect();
    if (!silent) {
      // Re-enabled before the flip below, so the change is genuinely
      // transition-able when it happens. For `silent`, this happens further
      // down instead — after, not before, the flip.
      popoverEl.style.transitionProperty = "";
      if (backdropEl) {
        backdropEl.style.transitionProperty = "";
      }
    }
    popoverEl.setAttribute("aria-expanded", "true");
    // Backdrop flips here too, not in the earlier show block above — by now
    // navi-animation has already been set on it (right above), so this is
    // the first point its own opacity transition can actually fire.
    backdropEl?.setAttribute("aria-expanded", "true");
    if (silent) {
      // Commits the just-applied "open" state as its own observed frame,
      // still with transitions fully suppressed, before re-enabling them —
      // see the comment above for why this forced reflow can't be skipped.
      popoverEl.getBoundingClientRect();
      popoverEl.style.transitionProperty = "";
      if (backdropEl) {
        backdropEl.style.transitionProperty = "";
      }
    }
    // What the browser paints above the page goes with what is laid over its
    // top edge, from the start of the opening to the start of the closing: a
    // local popover's backdrop stops at its container.
    if (isTopLayer) {
      const popupThemeColor = readPopupThemeColor(popoverEl, themeColor);
      if (popupThemeColor !== "none") {
        addCleanup(
          pushPopupThemeColor({
            themeColor: popupThemeColor,
            backdropColor: backdropEl ? readBackdropColor(backdropEl) : null,
          }),
        );
      }
    }
    const cancelOpenInteractionSuppression =
      !silent && hasCssTransitionAnimation
        ? suppressPointerEventsDuringTransition(popoverEl)
        : null;
    // autoFocus={false}: opening moves no focus at all — whoever has the
    // keyboard keeps it (combobox-style suggestions under an input being
    // typed in). The element-level useAutoFocus hook is already a no-op for
    // false; this skips the open transfer too. Closing gives the focus back
    // only when something pressed inside took it from a field.
    const restoreFocus =
      autoFocus === false
        ? openController.leaveFocusOnOpen(popoverEl)
        : openController.transferFocusOnOpen(popoverEl);
    debugPopup(
      e,
      isTopLayer
        ? `openPopover() -> anchor: ${anchorElement?.tagName}, hasAnchorElement: ${hasAnchorElement}`
        : `openPopover() -> scroll-container (local)`,
    );

    // The close callback openEffect returns — also inlined for the same
    // reason: only ever built here.
    return (closeEvent) => {
      debugPopup(closeEvent, `closePopover()`);
      clearTextSelectionInside(popoverEl);
      // Closed by the navigation that puts another page on screen: it leaves
      // with that page, and plays no exit of its own (see page_change.js).
      const silent = Boolean(closeEvent.detail.silent);
      if (silent) {
        popoverEl.style.transitionProperty = "none";
        if (backdropEl) {
          backdropEl.style.transitionProperty = "none";
        }
      }
      popoverEl.setAttribute("aria-expanded", "false");
      // Set regardless of isTopLayer — see the open side's own identical
      // comment (openEffect above) for why hidePopover() alone isn't
      // reliably sufficient once a consumer's own CSS also sets display.
      popoverEl.setAttribute("navi-hidden", "");
      if (!findEvent(closeEvent, UNMOUNT_EVENT_TYPE)) {
        // Before its own focus restore: a group engaged inside it is the
        // topmost modal, and keeps everything else inert until it goes.
        closePopupGroupsInside(popoverEl, closeEvent);
      }
      if (isTopLayer) {
        // Left to its removal when the popover leaves the tree: that hides it
        // and hands the focus to nobody, where hidePopover() hands the focus
        // to whatever held it before the opening — often a trigger leaving in
        // the same commit (see giveFocusBackAfterCommit).
        if (!findEvent(closeEvent, UNMOUNT_EVENT_TYPE)) {
          popoverEl.hidePopover();
        }
      } else {
        openLocalPopoverCount = Math.max(0, openLocalPopoverCount - 1);
      }
      // The freeze only ever holds for one opening: the next one has its own
      // content to be measured against.
      unfreezeSize(popoverEl);
      // Not interactive while it's leaving either — cancel the open side's
      // still-pending suppression first, since a fresh one below fully
      // replaces it (nothing ever needs to cancel this one in turn: a
      // closed popover can stay non-interactive indefinitely, and the next
      // open is its own separate call with no way to reach back into this
      // one).
      cancelOpenInteractionSuppression?.();
      if (hasCssTransitionAnimation && !silent) {
        suppressPointerEventsDuringTransition(popoverEl);
      }
      if (backdropEl) {
        backdropEl.setAttribute("aria-expanded", "false");
        disarmBackdropHideRef.current = armPointerDownOutsideClose(
          closeEvent,
          () => {
            disarmBackdropHideRef.current = null;
            // Set regardless of isTopLayer — see openEffect's own identical
            // comment for why hidePopover() alone isn't reliably sufficient.
            backdropEl.setAttribute("navi-hidden", "");
            if (isTopLayer) {
              backdropEl.hidePopover();
            }
          },
        );
      }
      popupGroup?.release(openController, closeEvent);
      restoreFocus?.(closeEvent);

      // pickPositionRelativeTo (visible_rect.js) writes data-position-y/x-
      // current unconditionally on every call, and treats their mere
      // *presence* as "already positioned this session — stay on this
      // side unless it no longer fits" (its own anti-oscillation guard for
      // repositioning mid-open, e.g. on scroll/resize). Cleared on close so a
      // later reopen resolves fresh from the current positionArea/anchor
      // instead of staying sticky to a side left over from a previous open
      // (e.g. the container-aligned collapse from an anchorless silent open).
      popoverEl.removeAttribute("data-position-y-current");
      popoverEl.removeAttribute("data-position-x-current");

      cleanup();
      if (silent) {
        // The closed frame committed with nothing transitioning, before
        // transitions come back for the next opening.
        popoverEl.getBoundingClientRect();
        popoverEl.style.transitionProperty = "";
        if (backdropEl) {
          backdropEl.style.transitionProperty = "";
        }
      }
    };
  };

  const onKeyDownShortcuts = createOnKeyDownForShortcuts({
    escape: (e) => {
      if (!openController.opened) {
        return null;
      }
      return {
        name: "escape_to_cancel",
        allowed: () => {
          openController.requestClose(e, { isCancel: true });
        },
      };
    },
  });

  if (isTopLayer) {
    backdropProps["popover"] = "manual";
    contentProps["popover"] = "manual";
  } else {
    // A plain div is not a layer the gesture readers recognize on their own
    // the way [popover]/<dialog> are (see DRAG_IGNORED_SELECTOR in @jsenv/dom's
    // drag_to.js), so it says so itself: a press in it is never a grab of
    // whatever it is anchored in.
    backdropProps["data-drag-ignore"] = "";
    contentProps["data-drag-ignore"] = "";
  }
  Object.assign(backdropProps, {
    "ref": backdropRef,
    "id": backdropId,
    // Out of flow like the popup it belongs to — see the content element's own
    // note for what the marker is read by.
    "navi-out-of-flow": "",
    "baseClassName": "navi_popover_backdrop",
    "aria-hidden": "true",
    // Recomputed fresh on every render from openController.openedInDom (not a
    // frozen mount-time constant, same pattern as navi-hidden just below)
    // rather than driven through a mount-time layout effect — its own
    // actual open/close toggling is still done entirely imperatively
    // (setAttribute("aria-expanded", …) in openEffect/close), deliberately
    // outside Preact's render cycle, for the same
    // precise-ordering-relative-to-forced-reflows reasons as
    // navi-animation. That doesn't fight this prop: Preact only ever
    // writes a prop to the DOM when it differs from the previous render's
    // value (see diff/index.js's own oldProps[i] !== value check), so as
    // long as this always reflects the *current* truth, a re-render
    // between imperative toggles never stomps on them. What *does* matter
    // is that it's present in the DOM synchronously from the very first
    // commit (a plain prop is, no effect needed) — see
    // use_displayed_layout_effect.js's own comments for why a descendant
    // relying on aria-expanded's mere presence needs that.
    "aria-expanded": openController.openedInDom ? "true" : "false",
    // Read fresh on every render (not frozen at mount), so it stays
    // correct even across a re-render that happens to occur while open —
    // see contentProps' own identical prop just below for the full
    // reasoning (kept once, not repeated here). The wall outlives its popup
    // by the press that closed it (armPointerDownOutsideClose): a render
    // before that press's click must leave it up — a popup's owner commonly
    // renders on its close, in a microtask the release comes after.
    "navi-hidden":
      openController.openedInDom || disarmBackdropHideRef.current
        ? undefined
        : "",
    "styleCSSVars": POPUP_STYLE_CSS_VARS,
    "animationDuration": rest.animationDuration,
    "data-press-outside": pressOutside,
    "data-backdrop-variant": backdropVariant,
    backdropColor,
    backdropFilter,
    "onMouseDown": (mouseDownEvent) => {
      if (mouseDownEvent.button !== 0) {
        return;
      }
      // The release of the press that opened it is not somebody dismissing it
      // (see openedDuringThisPress).
      if (openedDuringThisPress(openController)) {
        return;
      }
      // A press inside the popover's bounding rect is a press on the popover
      // as far as the eye goes, even when the wall is what heard it: a corner
      // its border-radius cuts off, or the whole popover while a transition
      // keeps it out of hit-testing (see suppressPointerEventsDuringTransition).
      // It closes nothing, and its default would give the focus to the wall,
      // which holds none: whoever has the focus would lose it to nobody.
      const rect = ref.current.getBoundingClientRect();
      const isOutside =
        mouseDownEvent.clientX < rect.left ||
        mouseDownEvent.clientX > rect.right ||
        mouseDownEvent.clientY < rect.top ||
        mouseDownEvent.clientY > rect.bottom;
      if (!isOutside) {
        mouseDownEvent.preventDefault();
        return;
      }
      // "capture" absorbs the click so it doesn't reach whatever's
      // behind the popover, without closing it. "ignore" never reaches
      // here at all — the backdrop isn't rendered in that case.
      if (pressOutside === "capture") {
        mouseDownEvent.preventDefault();
        return;
      }
      // "close" commits (plain close), "cancel" reverts. Both dismiss.
      if (pressOutside === "close" || pressOutside === "cancel") {
        openController.requestClose(mouseDownEvent, {
          isCancel: pressOutside === "cancel",
        });
        return;
      }
    },
  });
  const swipeToClose = swipeToCloseSides
    ? createSwipeToClose(swipeToCloseSides, { effect: dragEffect })
    : null;
  Object.assign(contentProps, {
    id,
    tabIndex,
    "data-layer": layer,
    "data-container": placesInSafeArea ? "safe-area" : undefined,
    "data-expand-x": expand || expandX ? "" : undefined,
    "data-expand-y": expand || expandY ? "" : undefined,
    "navi-animation": isAutoAnimation ? undefined : animation,
    // See backdropProps' own identical prop above for the full reasoning
    // (kept once, not repeated here).
    "aria-expanded": openController.openedInDom ? "true" : "false",
    // Only load-bearing for the custom renderer (a plain div has no native
    // starting-hidden default) — present from this very first render so
    // there's no gap for the browser to ever paint it visible before
    // anything has actually opened it. Recomputed fresh on every render from
    // openController.openedInDom (not a frozen mount-time constant) — Preact
    // only touches the DOM for a prop whose value actually changed since
    // the last render, so as long as this always reflects the *current*
    // truth, it never fights the imperative
    // removeAttribute/setAttribute openEffect/close do directly.
    "navi-hidden": openController.openedInDom ? undefined : "",
    "styleCSSVars": POPUP_STYLE_CSS_VARS,
    ...rest,
    ...nameProps,
    // A <div> has no role, and a name on an element without one is read by
    // nobody: a popover something names is a dialog, unless told what else.
    "role":
      rest.role ??
      (nameProps["aria-labelledby"] === undefined &&
      nameProps["aria-label"] === undefined
        ? undefined
        : "dialog"),
    ...autoFocusProps,
    ref,
    // Not a control, but still something the rest of navi has to be able to
    // recognise: outside-click detection asks what a click landed in
    // ("[navi-control='dialog'], [navi-control='popover']"), and
    // --navi-open/--navi-close resolve their target this way.
    "navi-control": "popover",
    // The protocol every command target answers: a popover is layout, not a
    // control, and still has to answer --navi-open,
    // --navi-close and --navi-toggle, which are dispatched here and do not
    // bubble.
    "onnavi_command": chainHandlers((e) => {
      onNaviCommand(e);
    }, rest.onnavi_command),
    // Its own requests (Escape) are judged here — see the same listener in
    // dialog.jsx.
    "onnavi_request_interaction": (e) => {
      onRequestInteraction(e, { debugInteraction });
    },
    // A popup scrolls, and asking Box for that overflow is also what lets what
    // it contains claim header/footer/body (see box.jsx) — a popup is always a
    // scrolling area, so it says so once, here.
    "overflow": "auto",
    // A popup opens at its start. Its `id` would have Box keep where it was
    // scrolled, and nothing would forget it at the close: the element stays.
    "scrollResetOnNavigation": true,
    // Not a child on the line of whatever holds it: a popup renders inside its
    // opener's own subtree, so a Popover written next to the control that opens it
    // is a child of that control's own parent. A Group frames the children on
    // its line and this is not one of them — it is in the top layer, or
    // absolutely placed by its own code — so it says so once, here (group.jsx
    // reads this attribute to tell a member from anything else on its line).
    "navi-out-of-flow": "",
    "baseClassName": "navi_popover",
    "pseudoClasses": POPOVER_PSEUDO_CLASSES,
    // Where the outside begins when it is not the border box — see
    // handlePressOnOutsideRegion. Placed after ...rest so a caller's own
    // onMouseDown still runs.
    "onMouseDown": chainHandlers(rest.onMouseDown, (e) => {
      handlePressOnOutsideRegion(e, {
        popupEl: ref.current,
        openController,
        // In a group, the press the group's wall would get.
        pressOutside: popupGroup
          ? readPressOutsideInPopupGroup(pressOutside)
          : pressOutside,
      });
      if (autoFocus === false) {
        keepOutsideFieldFocused(e, ref.current);
      }
    }),
    "onKeyDown": (e) => {
      onKeyDown?.(e);
      onKeyDownShortcuts(e);
    },
    ...(swipeToClose
      ? {
          "data-swipe-to-close": swipeToCloseSides.join(" "),
          // The axes it travels on when pushed out, said to the shared gesture
          // layer before any finger lands (see side_panel.jsx, which says the
          // same for the same reasons).
          "data-drag-travel": swipeAxesOf(swipeToCloseSides),
          "data-travel-by-drag": swipeAxesOf(swipeToCloseSides),
          "onTouchMove": chainHandlers(rest.onTouchMove, keepTouchRefusable),
          "onPointerDown": chainHandlers(rest.onPointerDown, (e) => {
            // Placed against an anchor at this opening: it is not in its
            // container to be pushed out of (warned at the opening).
            if (!anchorElementRef.current) {
              swipeToClose(e);
            }
          }),
        }
      : null),
    // A popup opened from inside this one is in front of it, not a peer of
    // it: the group stops here.
    "children": popupGroup ? (
      <PopupGroupContext.Provider value={null}>
        {children}
      </PopupGroupContext.Provider>
    ) : (
      children
    ),
    // onnavi_request_open/onnavi_request_close/onnavi_open_press: for the
    // uncontrolled case,
    // already arrive here as plain props via ...rest (wired by
    // UncontrolledPopover above, forwarded through ControlledPopover's own
    // {...props} spread) — nothing extra to add here. A controlled caller
    // (picker_custom.jsx) wires its own equivalent handling
    // directly against its own openController instead.
  });

  return [hasBackdrop ? backdropProps : null, contentProps];
};

/* ============================================================
 * Shared helpers
 * ============================================================ */

const POPOVER_PSEUDO_CLASSES = [
  ":hover",
  ":active",
  ":focus",
  ":focus-visible",
  ":focus-within",
];

// Lets consumers pass animationDuration="0.5s"/borderRadius="8px" as regular
// props; Box maps them to the CSS vars for us (see box.jsx's styleCSSVars
// handling).
// The paint props go through the popover's own vars rather than the properties
// themselves, so the stylesheet keeps the last word on them (the same reason
// dialog.jsx gives for borderRadius).
const POPUP_STYLE_CSS_VARS = {
  animationDuration: "--popup-animation-duration",
  backdropColor: "--backdrop-background",
  backdropFilter: "--backdrop-filter",
  backgroundColor: "--popover-background-color",
  boxShadow: "--popover-box-shadow",
  borderWidth: "--popover-border-width",
  borderRadius: "--popover-border-radius",
  minWidth: "--popover-min-width",
  maxWidth: "--popover-max-width",
  minHeight: "--popover-min-height",
  maxHeight: "--popover-max-height",
};

/**
 * Shared by both renderers: parses `positionArea` and resolves
 * `animation="auto"`/`true`. `animationAnchor` is the real anchor element
 * for the via-attribute renderer's auto-animation resolution, or
 * `undefined` for the custom renderer (which never has one — see
 * resolveAutoAnimationKind's own comment).
 */
const resolvePositionAreaAndAnimationKind = ({
  positionArea,
  isAutoAnimation,
  animation,
  animationAnchor,
}) => {
  const positionAreaParseResult = parsePositionArea(positionArea);
  if (!positionAreaParseResult) {
    console.warn(`Popover: invalid positionArea="${positionArea}"`);
  }
  const parsedPositionArea = positionAreaParseResult ?? {
    y: "bottom",
    x: "center",
  };
  const resolvedAnimationKind = isAutoAnimation
    ? resolveAutoAnimationKind(animationAnchor, parsedPositionArea)
    : animation;
  return { parsedPositionArea, resolvedAnimationKind };
};

Popover.Close = PopupClose;
Popover.Grip = PopupGrip;
Popover.Title = PopupTitle;

// The sides a popover pushed away leaves by, or null when it is not pushed.
const resolveSwipeToCloseSides = (closeByDrag, positionArea) => {
  if (!closeByDrag) {
    return null;
  }
  if (Array.isArray(closeByDrag)) {
    const sides = closeByDrag.filter((side) => side in SWIPE_AXIS_BY_SIDE);
    if (import.meta.dev && sides.length !== closeByDrag.length) {
      console.warn(
        `Popover: closeByDrag={${JSON.stringify(closeByDrag)}} names something that is not a side; the sides are "top", "right", "bottom" and "left".`,
      );
    }
    return sides.length ? sides : null;
  }
  const side = dockedSideOf(positionArea);
  if (!side) {
    if (import.meta.dev) {
      console.warn(
        `Popover: closeByDrag with positionArea="${positionArea}" rests on no edge, so there is no way back to push it through. Dock it to one ("bottom", "top", "left", "right", or a token leading with one of them), or name the sides it leaves by: closeByDrag={["left", "right"]}.`,
      );
    }
    return null;
  }
  return [side];
};
const INSET_TOKEN_RE = /^inset\(\s*([a-z-]+)\s*\)$/;
// The edge a popover docked to its container rests on: the word its
// positionArea leads with, "bottom-start" resting on the bottom and "left-end"
// on the left. "center" rests on none.
const dockedSideOf = (positionArea) => {
  const token = INSET_TOKEN_RE.exec(positionArea)?.[1] ?? positionArea;
  const side = token.split("-")[0];
  return side in SWIPE_AXIS_BY_SIDE ? side : null;
};

// The placement needs pixels: a value only CSS could evaluate (a percentage, a
// calc()…) would put the popover at NaN, which is the top of the page.
const resolveMarginInPixels = (margin, name) => {
  const pixels = resolveSpacingSize(margin);
  if (typeof pixels === "number") {
    return pixels;
  }
  console.warn(
    `Popover: ${name}="${margin}" cannot be resolved to pixels. Use a number, a spacing word ("xs", "s", "m"…), a viewport length ("3appw", "3vvw") or a container length ("3cqw", "2cqh").`,
  );
  return 0;
};
