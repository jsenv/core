/**
 * A drawer docked flush to a viewport (or container) edge, built on top of
 * `Popup`. Sizing, the perpendicular-axis fill, and the flush-edge
 * border-radius are all resolved by this file's own CSS (keyed off the
 * `navi-side`/`data-layer` attributes) rather than computed in JS — read
 * the CSS block below instead of expecting a JS equivalent of it here.
 *
 * `anchorCustomEventDetail="ignore"` is required, not cosmetic: without it
 * Popover docks next to whatever triggered the open instead of flush against
 * the edge. Dialog needs nothing here — it never sizes itself from an anchor
 * unless asked to (`sizeFromAnchor`, see dialog.jsx), which a side panel
 * never does: its `width`/`height` props are what size it.
 */
import { keepTouchRefusable, stringifyStyle } from "@jsenv/dom";

import { Box } from "../box/box.jsx";
import { withPropsClassName } from "../utils/with_props_class_name.js";
import { Popup } from "./popup.jsx";
import { dropPickerPopupProps } from "./popup_shared.js";
import { createSwipeToClose, SWIPE_AXIS_BY_SIDE } from "./swipe_to_close.js";

const css = /* css */ `
  .navi_side_panel {
    /* Side panel create a barriere with the content that is full size */
    /* So by default they don't have border-radius */
    --popup-border-radius: 0px;

    /* A panel's entrance crosses its whole size, docked to an edge of the
       screen: the same magnitude of movement as a page arriving, so the same
       clock as navi's route transitions (300ms), not the popover's 180ms,
       which suits a menu and turns a surface crossing the screen into an
       apparition. The \`animationDuration\` prop still wins. */
    --popup-animation-duration: 0.3s;

    /* Content-sized by default (each custom property is unset unless the
       matching \`width\`/\`height\` prop is passed, and var() falls back to
       "auto") — forced otherwise. Both set unconditionally regardless of
       \`side\`: whichever axis isn't the docked one gets overridden again
       below by the perpendicular-fill rules, at higher specificity, unless
       the corresponding prop was actually passed (see there for why an
       explicit value still wins even on that axis). */
    width: var(--navi-side-panel-width, auto);
    height: var(--navi-side-panel-height, auto);

    /* layer="top": the container is the app's own screen —
       \`--navi-app-height\`/\`--navi-app-width\` (see navi_css_vars.js), the
       visual viewport minus the bands an app declaring
       \`--navi-app-max-width\` asked for — so the perpendicular axis and the
       popup's own ceiling both track it instead of a plain 100%/100dvh,
       which follows the *layout* viewport — that doesn't shrink when e.g.
       the on-screen keyboard opens, unlike the *visible* one. Placement
       answers to the same rectangle (setPlacementViewportInsets, wired in
       navi_css_vars.js), so a docked panel sits flush against the app's own
       edge, not the window's. The viewport itself has no border-radius to
       inherit, hence 0 below rather than "inherit" (see layer="local"
       below). */
    &[data-layer="top"] {
      /* The ceiling a covered popup holds is written on one of the two
         maxmax-height, depending on its renderer (see popup_cover.js): the
         others read it, so that the panel's height is held with it. */
      --popover-maxmax-height: var(--navi-app-height);
      --popover-max-height: var(--popover-maxmax-height);
      --popover-maxmax-width: var(--navi-app-width);
      --dialog-maxmax-height: var(--popover-maxmax-height);
      --dialog-maxmax-width: var(--navi-app-width);

      &[navi-side="left"],
      &[navi-side="right"] {
        /* An explicit \`height\` prop still wins here (see the base rule
           above) — only the fallback (no \`height\` given) differs by layer.
           The ceiling declared above rather than --navi-app-height, the same
           value: it is the one held while a modal covers this panel (see
           popup_cover.js). */
        height: var(--navi-side-panel-height, var(--dialog-maxmax-height));
      }
      &[navi-side="top"],
      &[navi-side="bottom"] {
        width: var(--navi-side-panel-width, var(--navi-app-width));
      }
      &[navi-side="left"] {
        border-top-left-radius: 0;
        border-bottom-left-radius: 0;
      }
      &[navi-side="right"] {
        border-top-right-radius: 0;
        border-bottom-right-radius: 0;
      }
      &[navi-side="top"] {
        border-top-left-radius: 0;
        border-top-right-radius: 0;
      }
      &[navi-side="bottom"] {
        border-bottom-right-radius: 0;
        border-bottom-left-radius: 0;
      }
    }

    /* layer="local": the container is a real DOM ancestor, so plain 100%
       already tracks it correctly on the perpendicular axis — the popup's
       own ceiling there is neutralized instead (a comfortably large but
       still valid length, not "none": these vars feed a CSS min(), which
       treats "none" as invalid and falls back to its own initial value
       rather than using ours). The *docked* axis keeps a real ceiling
       though (90% of the container, a percentage resolving correctly here
       since the popup's own containing block, .navi_popover_clip_wrapper/
       .navi_dialog_clip_wrapper, is inset: 0 within that same container) —
       an oversized explicit width/height prop should shrink to fit rather
       than overflow the container or force it to scroll. The real
       container's own corner may itself be rounded, hence "inherit" below
       rather than 0 (see layer="top" above) — border-radius isn't
       naturally an inherited property, so this must be explicit. */
    &[data-layer="local"] {
      &[navi-side="left"],
      &[navi-side="right"] {
        --popover-maxmax-height: 100000px;
        --dialog-maxmax-height: 100000px;
        --popover-max-height: 100000px;
        --popover-maxmax-width: 90%;
        --dialog-maxmax-width: 90%;
        height: var(--navi-side-panel-height, 100%);
      }
      &[navi-side="top"],
      &[navi-side="bottom"] {
        --popover-maxmax-width: 100000px;
        --dialog-maxmax-width: 100000px;
        --popover-maxmax-height: 90%;
        --dialog-maxmax-height: 90%;
        --popover-max-height: 90%;
        width: var(--navi-side-panel-width, 100%);
      }
      &[navi-side="left"] {
        border-top-left-radius: inherit;
        border-bottom-left-radius: inherit;
      }
      &[navi-side="right"] {
        border-top-right-radius: inherit;
        border-bottom-right-radius: inherit;
      }
      &[navi-side="top"] {
        border-top-left-radius: inherit;
        border-top-right-radius: inherit;
      }
      &[navi-side="bottom"] {
        border-bottom-right-radius: inherit;
        border-bottom-left-radius: inherit;
      }
    }

    /* What a touch may do on a panel that closes by being pushed back (see
       swipe_to_close.js): a left/right panel scrolls its own content
       downwards and travels sideways, so the two never compete and the
       browser is told to leave the sideways one alone — which also keeps a
       swipe near the screen edge from being read as "go back" instead. A
       top/bottom panel travels the way it scrolls: nothing can be given away
       there without losing the scroll, so the gesture is settled by
       swipe_to_close.js's own reading of what is still scrollable, and the
       browser keeps both axes. */
    &[data-swipe-to-close][navi-side="left"],
    &[data-swipe-to-close][navi-side="right"] {
      touch-action: pan-y;
    }

    /* Sticky regardless of side: the panel's own content always stacks
       (and scrolls) top-to-bottom, whether the panel itself is docked to
       the left/right or the top/bottom of the viewport/container — so
       "top" for the head and "bottom" for the foot are the right offsets
       either way, not something that needs to vary with navi-side. Each
       needs its own opaque background since scrollable content otherwise
       shows through underneath while stuck. */
    .navi_side_panel_head,
    .navi_side_panel_foot {
      position: sticky;
      z-index: var(--navi-z-index-sticky);
      background-color: var(--navi-popup-background-color);
    }
    /* The separator token, not the popup border: these lines split two
       regions of the panel's own surface (the head/foot from what scrolls
       under them), they are not the panel's edge. */
    .navi_side_panel_head {
      top: 0;
      border-bottom: 1px solid var(--navi-separator-color-default);
    }
    .navi_side_panel_foot {
      bottom: 0;
      padding: 12px 16px;
      border-top: 1px solid var(--navi-separator-color-default);
    }
  }
`;

/**
 * A drawer flush against one edge of its container. A `Popup` underneath: its other
 * props (`signal`, `value`, `navState`, `ownSignals`, `defaultOpen`, `onOpen`,
 * `onClose`, `closeQuestion`, `mount`, `backdrop`…) are forwarded and mean what
 * they mean on `Dialog`/`Popover`. With none of them, a
 * `<Button command="--navi-toggle" commandFor={id}>` is enough.
 *
 * @param {object} props
 * @param {"left"|"right"|"top"|"bottom"} [props.side="right"] - The edge it is
 *   docked against.
 * @param {string|number} [props.width] - A number is px. By default, a
 *   `left`/`right` panel is as wide as its content and a `top`/`bottom` one fills
 *   its container.
 * @param {string|number} [props.height] - The same, the other way round.
 * @param {string|number} [props.minWidth]
 * @param {string|number} [props.minHeight]
 * @param {boolean} [props.expandX] - Fills the width allowed, for a `left`/`right`
 *   panel.
 * @param {boolean} [props.expandY] - Fills the height allowed, for a
 *   `top`/`bottom` panel. Give it (or a `height`) to a panel whose content may
 *   outgrow the screen: a scroller inside needs a definite height.
 * @param {"top"|"local"} [props.layer="top"] - `"top"`: against the app's screen.
 *   `"local"`: against the panel's positioned ancestor, which also clips it.
 * @param {boolean|"fading"} [props.animation] - Off by default, unlike
 *   `Dialog`/`Popover`. `true` slides in from `side`.
 * @param {boolean} [props.closeByPressOutside=false] - `true`: a press outside
 *   closes the panel, and Tab stays inside it. `false`: a press outside does not
 *   close it; in dialog mode its wall still absorbs the press, unless
 *   `backdrop={false}`. A card whose press must not close the panel says
 *   `data-navi-popup-inside={id}` (see docs/popup_backdrop.md).
 * @param {boolean} [props.closeByDrag=true] - Pushing the panel back towards its
 *   edge closes it, and a swipe answered by `--navi-open` pulls it in (see
 *   docs/popup_open.md, "Pulled in by hand").
 * @param {"close"|"cancel"} [props.dragEffect="close"] - What that push means:
 *   `"close"` keeps, `"cancel"` reverts, as Escape does.
 * @param {"dialog"|"popover"} [props.mode] - Forces the renderer, picked from the
 *   screen size otherwise. In dialog mode the panel is modal unless it says
 *   `backdrop={false}`.
 * @param {boolean} [props.open] - Controlled open state, one way. Prefer `signal`.
 * @param {import("@preact/signals").Signal<any>} [props.signal] - Two-way binding
 *   of the open state.
 * @param {any} [props.value] - What `signal` holds while this panel is open, for
 *   several sharing one signal.
 * @param {boolean} [props.defaultOpen] - Mount-only initial state.
 * @param {boolean|string|{id?: string, type?: "push"|"replace"}} [props.navState] -
 *   Keeps the open state in the history entry; `{ type: "push" }` makes the
 *   phone's back gesture close the panel.
 * @param {import("@preact/signals").Signal<any>[]} [props.ownSignals]
 * @param {string|Element|{current: Element}|(() => string|Element|{current: Element}|undefined)} [props.closeQuestion]
 * @param {(event: Event) => void} [props.onClose]
 * @param {import("preact").ComponentChildren} props.children - No built-in title or
 *   cross: place `<Popup.Title>`, which names the panel, and `<Popup.Close />`,
 *   usually in `SidePanel.Head`. A form sent inside closes the panel; one keeps
 *   editing in it with `command="--navi-void"` on the form (see
 *   docs/form_changed.md).
 */
export const SidePanel = ({
  open,
  signal,
  value,
  defaultOpen,
  onClose,
  children,
  side = "right",
  width,
  height,
  minWidth,
  minHeight,
  animation,
  closeByPressOutside = false,
  closeByDrag = true,
  dragEffect,
  mode,
  layer = "top",
  className,
  ...restGiven
}) => {
  import.meta.css = css;
  const rest = dropPickerPopupProps(restGiven, "SidePanel");

  const onSwipePointerDown = closeByDrag
    ? createSwipeToClose([side], { effect: dragEffect })
    : null;

  return (
    <Popup
      mode={mode}
      // Spread rather than written: the collision warning between `signal` and
      // `open` asks whether the prop is THERE, not what it holds, so a panel
      // handed a signal and nothing else would be told off for an `open` only
      // this line ever put on it.
      {...(open === undefined ? null : { open })}
      signal={signal}
      value={value}
      defaultOpen={defaultOpen}
      onClose={onClose}
      layer={layer}
      anchorCustomEventDetail="ignore"
      positionArea={side}
      // A side panel is flush against the edge it slides in from — none of
      // Dialog's own default gap with the container.
      marginWithContainer={0}
      // The panel is pushed from its whole surface, by the handler below: the
      // popup it is shown as must not arm a push of its own over it (a Dialog
      // flush on the top or bottom edge would).
      closeByDrag={false}
      animation={animation === true ? `slide-from-${side}` : animation}
      pressOutside={closeByPressOutside ? "close" : "ignore"}
      focusCapture={closeByPressOutside}
      minWidth={toCssLength(minWidth)}
      minHeight={toCssLength(minHeight)}
      className={withPropsClassName("navi_side_panel", className)}
      navi-side={side}
      data-swipe-to-close={closeByDrag ? side : undefined}
      // The axis the panel travels on when it is pushed back, said to the
      // shared gesture layer: it keeps the panel's scrolling from spilling onto
      // the page, and it is what a box travelling inside the panel reads to
      // know this axis is already walked (see @jsenv/dom's drag_to_travel).
      data-drag-travel={closeByDrag ? SWIPE_AXIS_BY_SIDE[side] : undefined}
      data-travel-by-drag={closeByDrag ? SWIPE_AXIS_BY_SIDE[side] : undefined}
      // A touch this panel may take has to be refusable before the finger
      // lands, or the browser can cancel the close gesture mid-swipe by
      // scrolling the panel's content — see keepTouchRefusable for why a JSX
      // prop is enough (an element-level touchmove listener is non-passive).
      onTouchMove={closeByDrag ? keepTouchRefusable : undefined}
      {...rest}
      onPointerDown={(pointerDownEvent) => {
        rest.onPointerDown?.(pointerDownEvent);
        onSwipePointerDown?.(pointerDownEvent);
      }}
      style={{
        "--navi-side-panel-width": toCssLength(width, "width"),
        "--navi-side-panel-height": toCssLength(height, "height"),
        ...rest.style,
      }}
    >
      {children}
    </Popup>
  );
};
// Same width/height normalization Box itself uses for its own styleCSSVars
// props (see box_style_util.js's own getStringifier) — bare numbers become
// px, percentages/calc()/CSS keywords pass through untouched.
const toCssLength = (value, propertyName) =>
  value === undefined || value === null
    ? undefined
    : stringifyStyle(value, propertyName);

/**
 * Stuck to the top of the panel's own scrollable area (`position: sticky`)
 * regardless of `side` — only the panel's content in between scrolls. No
 * built-in padding, title or close button. The usual row is the title, which
 * names the panel, and the cross (docs/popup_open.md, "Its name"):
 *
 * @example
 * <SidePanel.Head flex="x" alignY="center" padding="s">
 *   <Popup.Title expandX>Filters</Popup.Title>
 *   <Popup.Close />
 * </SidePanel.Head>
 *
 * @param {object} props
 * @param {string} [props.className] - Merged with the shared
 *   `"navi_side_panel_head"` class this file's own CSS targets.
 * @param {import("preact").ComponentChildren} props.children
 */
const SidePanelHead = (props) => (
  <Box baseClassName="navi_side_panel_head" {...props} />
);
/**
 * Stuck to the bottom of the panel's own scrollable area (`position:
 * sticky`) regardless of `side` — only the panel's content above scrolls.
 *
 * @param {object} props
 * @param {string} [props.className] - Merged with the shared
 *   `"navi_side_panel_foot"` class this file's own CSS targets.
 * @param {import("preact").ComponentChildren} props.children
 */
const SidePanelFoot = (props) => (
  <Box baseClassName="navi_side_panel_foot" {...props} />
);
SidePanel.Head = SidePanelHead;
SidePanel.Foot = SidePanelFoot;
