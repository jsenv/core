/**
 * A lightweight version of picker_custom.jsx's own Popover/Dialog switch —
 * no picker concepts (value/action tracking, keyboard letter/arrow-to-open
 * shortcuts, history-driven expanded state):
 * just picks between rendering a Popover or a Dialog and applies the shared
 * "popup box" look (padding, background, border-radius, box-shadow) to
 * whichever one it renders.
 *
 * Mode resolution (`useResolvedPopupMode`, popup_mode.jsx) is shared with picker_custom.jsx,
 * not just mirrored — the picker needs the resolved mode itself (for its own
 * mode-dependent history/ARIA handling), not just to pick which of Popover/
 * Dialog to render, so it calls the same hook directly instead of
 * duplicating the heuristic. `Popup` itself never resets it (no
 * open/close notion of its own to hook a reset into); the picker does, via
 * the hook's own `resetMode` return value, from its own onClose.
 *
 * `layer` (shared by both — picks the top-layer vs. local-container rendering
 * strategy either way) and `anchorCustomEventDetail` (shared too: Popover
 * resolves an anchor to position against, Dialog to size itself from under
 * `sizeFromAnchor` and to lift out of under `animation="lifting"`) pass
 * through untouched via `...rest` to whichever of Popover/Dialog renders.
 */

import { withPropsClassName } from "../utils/with_props_class_name.js";
import { Dialog } from "./dialog.jsx";
import { Popover } from "./popover.jsx";
import { PopupModeContext, useResolvedPopupMode } from "./popup_mode.jsx";
import { PopupClose } from "./popup_close.jsx";
import { PopupGrip } from "./popup_grip.jsx";
import { dropPickerPopupProps } from "./popup_shared.js";
import { PopupTitle } from "./popup_title.jsx";

const css = /* css */ `
  @layer navi {
    .navi_popup {
      --popup-border-radius: var(--navi-popup-border-radius);
      --popup-border-width: 1px;
      --popup-border-color: var(--navi-popup-border-color);

      /* A popup is a page of its own, opened from a control: it is written on
         the page's line, as the number, so each text it holds keeps a line
         relative to its own size. Its element sits under the control that
         opens it (a Picker holds its popup children inside its root), and
         line-height inherits as computed: the control's line is a length
         (--navi-control-line-height), and inherited it would arrive as that
         control's pixels — a 12px caption on an 18px picker's 23px rows.
         Layered, like the dialog padding below: both are what navi puts there
         in the absence of anything else, and an app writing its own line or
         its own popup padding is meant to win. */
      line-height: var(--navi-line-height);

      &.navi_popover {
        --popover-border-radius: var(--popup-border-radius);
        --popover-border-width: var(--popup-border-width);
        --popover-border-color: var(--popup-border-color);
      }

      &.navi_dialog {
        --dialog-border-radius: var(--popup-border-radius);
        --dialog-border-color: var(--popup-border-color);

        padding: 0;
      }
    }
  }
`;

/**
 * Renders a `Dialog` or a `Popover` behind one shared API, switching
 * automatically based on screen size (small screen → dialog, otherwise →
 * popover) unless `mode` is set explicitly. See this file's own top
 * comment for the full mode-resolution/prop-forwarding rationale.
 *
 * @param {object} props
 * @param {"dialog"|"popover"} [props.mode] - Forces one mode instead of the
 *   automatic small-screen/large-screen resolution. Frozen for the
 *   component instance's lifetime either way (see this file's top comment).
 * @param {"top"|"local"} [props.layer] - Forwarded as-is to whichever of
 *   `Dialog`/`Popover` renders — see either component's own doc.
 * @param {Element|{current: Element}} [props.anchor] - Forwarded as-is —
 *   positioning for `Popover`; for `Dialog`, the box it sizes from under
 *   `sizeFromAnchor` and lifts out of under `animation="lifting"`. In both,
 *   intent on the anchor warms the content (see `mount`).
 * @param {"override"|"ignore"} [props.anchorCustomEventDetail] - Forwarded
 *   as-is to both — what it governs differs (positioning for `Popover`,
 *   sizing and lifting for `Dialog`), but "ignore whatever anchor the
 *   triggering event carried" has to mean the same thing in either mode.
 * @param {string} [props.marginWithAnchor] - **Popover-only**, destructured
 *   out so it can't leak onto the real `<dialog>` element as a stray DOM
 *   attribute when `mode="dialog"` is picked.
 * @param {boolean} [props.focusCapture] - **Popover-only**, same guard.
 * @param {string} [props.positionAreaFixed] - **Popover-only**, same guard.
 * @param {string} [props.positionAreaWhenAnchorIsInvalid] - **Popover-only**,
 *   same guard.
 * @param {boolean|"top"|"bottom"} [props.dockedOnSmallTouchScreen] -
 *   **Dialog-only** (a popover is never a sheet), destructured out for the same reason
 *   turned around: it must not land on the popover element as a stray DOM
 *   attribute when the screen-size resolution picks `mode="popover"`. Where
 *   that resolution lands is what decides whether it applies at all, so a
 *   popup meant to dock on a phone must not declare itself compact — see
 *   `maxWidth` below.
 * @param {"accepted"} [props.keyboardInBottomSheet] - **Dialog-only**, same
 *   guard (see `Dialog`'s own).
 * @param {boolean} [props.sizeFromAnchor] - **Dialog-only**, same guard.
 * @param {"box"|"scene"} [props.lift] - Forwarded to both: what a lift's two
 *   boxes are to each other (see `Dialog`'s own). A popover reads it on a
 *   closing lift only.
 * @param {Element|{current: Element}|string|((popupValue: any) => Element|{current: Element}|string)} [props.liftAnchor] -
 *   Forwarded to both: where a closing lift lands (see `Dialog`'s own).
 * @param {string} [props.positionArea] - Forwarded as-is — `Dialog` and
 *   `Popover` have different own defaults (`"center"` vs. `"bottom"`),
 *   deliberately not homogenized here (each reads best for its own typical
 *   use case).
 * @param {"close"|"cancel"|"capture"|"ignore"} [props.pressOutside="close"]
 *   - Forwarded to whichever component renders, defaulted here to `"close"`
 *   specifically to override `Popover`'s own different default (`"ignore"`)
 *   — without this, the exact same `<Popup>` usage would behave
 *   differently (close on an outside press or not) purely based on which mode
 *   the screen-size check happens to pick, which defeats the point of
 *   having one shared API in the first place. Note this only says what a
 *   press outside *does*; whether it reaches the page at all is `backdrop`
 *   below. `"capture"` is a wall that absorbs the press without closing, in
 *   either mode. `"ignore"` is not the same in both: a `Dialog` keeps its
 *   wall, a `Popover` lays none and the press reaches the page.
 * @param {boolean} [props.closeByDrag] - Forwarded as-is, and left out it is
 *   each one's own default: a `Dialog` resting on the top or bottom edge is
 *   pushed back by its header and grips, a `Popover` is not pushed (see
 *   `Dialog`/`Popover`'s own `closeByDrag`). `<Popup.Grip />` is the bar that
 *   says it can be pushed, drawn in whichever mode it can.
 * @param {"close"|"cancel"} [props.dragEffect="close"] - Forwarded as-is: what
 *   a push out through the edge it rests on means, keep or cancel (see
 *   `Dialog`/`Popover`'s own `dragEffect`).
 * @param {boolean} [props.backdrop] - Whether anything is laid between the
 *   popup and the page at all: `false` lets a press outside both dismiss the
 *   popup and reach whatever it landed on, in one gesture. Forwarded as-is and
 *   honoured in either mode — a wall-less `Dialog` is shown through the
 *   Popover API rather than `showModal()` — so which mode the screen-size
 *   resolution picks says nothing about whether the page behind stays live.
 *   It is also what makes a sheet docked to an edge of a phone's screen
 *   (`dockedOnSmallTouchScreen`) non-modal.
 * @param {"auto"|"lift"|"discrete"|"invisible"} [props.backdropVariant] - Forwarded
 *   as-is to whichever component renders (both understand it identically):
 *   how visible the backdrop is, independently of what an outside click
 *   does — a wall that is not seen is still a wall (that is `backdrop`
 *   above). Unlike `pressOutside`, this one needs no
 *   default here — `"auto"` already means the same thing on both sides.
 * @param {string} [props.backdropColor] - Forwarded as-is (both understand it
 *   identically): the wash the backdrop paints over what is behind.
 * @param {string} [props.backdropFilter] - Forwarded as-is: what that wash
 *   does to the picture underneath, `"blur(4px)"` and the like.
 * @param {"auto"|string|false} [props.themeColor] - Forwarded as-is: the
 *   colour the browser paints above the page while the popup is open.
 *   `"auto"` works it out from what the popup lays over the top edge, a
 *   colour forces it, `false` leaves the page's colour alone. Left out, the
 *   `--navi-popup-theme-color` token decides.
 * @param {boolean|"auto"|"fading"|"scaling"|"sliding"|`slide-from-${string}`|"expanding"|`expand-${string}`|"lifting"|{open: boolean|"auto"|"fading"|"scaling"|"sliding"|`slide-from-${string}`, close: "lifting"}} [props.animation]
 *   - Forwarded to whichever renders — see either component's own doc.
 *   `"expanding"`/`"expand-*"` are `Popover`'s own; `"lifting"` is
 *   `Dialog`'s. A popover opens placed against its anchor, never out of it,
 *   so in popover mode `"lifting"` plays no movement (what a dialog does with
 *   no anchor to lift out of). `{ open, close: "lifting" }` lifts on the close
 *   in both modes: the popup opens with `open`, and its `data-lift` node
 *   travels into `liftAnchor` (or the anchor it opened from) as it closes.
 * @param {string} [props.animationDuration] - Forwarded as-is.
 * @param {string} [props.maxWidth] - Forwarded as-is to both; also read
 *   here directly to help decide the automatic `mode` (a fixed length under
 *   150px is treated as "compact", staying a popover even on a small screen —
 *   see `resolvePopupMode` for which lengths that reading accepts).
 * @param {string} [props.minWidth] - Forwarded as-is.
 * @param {string} [props.minHeight] - Forwarded as-is.
 * @param {string} [props.maxHeight] - Forwarded as-is.
 * @param {"auto"|"frozen"} [props.sizing] - Forwarded as-is to both, which
 *   understand it identically: `"frozen"` holds the surface at the size it was
 *   measured at while it stays open, so acting on what it contains moves the
 *   content and not the surface. See either component's own doc.
 * @param {boolean} [props.expand] - Shorthand for both `expandX`/`expandY`
 *   below.
 * @param {boolean} [props.expandX] - Stretches the popup to the full width
 *   its renderer allows (`data-expand-x`: `--x-dialog-max-width` /
 *   `--x-popover-max-width`) instead of its content width — same meaning
 *   whichever mode the screen-size resolution picks.
 * @param {boolean} [props.expandY] - Same, vertically (`data-expand-y`).
 * @param {boolean|"dialog"|"popover"} [props.scrollCapture] - Forwarded to
 *   both; a mode name traps scroll only when that mode is the one rendered.
 * @param {boolean} [props.open] - Forwarded as-is (controlled).
 * @param {import("@preact/signals").Signal<any>} [props.signal] -
 *   Forwarded as-is: one binding to both drive the popup's open state and
 *   know where it is (see `Dialog`/`Popover`'s own `signal`).
 * @param {any} [props.value] - Forwarded as-is: what `signal` holds while
 *   THIS popup is open, for several sharing one signal (see
 *   `Dialog`/`Popover`'s own `value`).
 * @param {import("@preact/signals").Signal<any>[]} [props.ownSignals] -
 *   Forwarded as-is: state emptied by every close (see `Dialog`'s own
 *   `ownSignals`).
 * @param {boolean} [props.defaultOpen] - Forwarded as-is (uncontrolled,
 *   mount-only).
 * @param {(event: Event) => void} [props.onClose] - Forwarded as-is.
 * @param {string|Element|{current: Element}|(() => string|Element|{current: Element}|undefined)} [props.closeQuestion] -
 *   Forwarded as-is (see `Dialog`/`Popover`'s own `closeQuestion`).
 * @param {object} [props.openController] - Forwarded as-is (advanced —
 *   see `open_controller.js`).
 * @param {string} [props.className] - Merged with the shared
 *   `"navi_popup"` class (see this file's own CSS) rather than replacing
 *   it.
 * @param {string} [props.openerAriaLabelledBy] - Forwarded as-is: the name the
 *   popup takes when neither `aria-label`/`aria-labelledby` nor a
 *   `<Popup.Title>` in `children` names it (see `Dialog`/`Popover`).
 * @param {string} [props.openerAriaLabel] - Forwarded as-is, same.
 * @param {"always"|"idle"|"from-first-open"|"while-opened"} [props.mount] - When
 *   `children` are built and thrown away (see popup_content_mount.js).
 *   `"from-first-open"` (the default) builds them on the first open and keeps
 *   them afterwards. `"always"` builds them right away, for content something
 *   depends on while the popup is still closed: a value read off it, fields a
 *   surrounding form collects on submit, a size measured from outside.
 *   `"idle"` builds them in a browser idle moment after load — `"always"`
 *   minus the cost on the critical render.
 *   `"while-opened"` throws them away once the popup has finished closing, for
 *   content whose fresh state is its initial state: an edit left unsent at
 *   the close does not come back at the next opening (an untouched field
 *   needs none of this to show a new `defaultValue` — it follows one).
 * @param {import("preact").ComponentChildren} props.children
 */
export const Popup = (props) => {
  import.meta.css = css;
  const {
    mode: modeProp,
    maxWidth,
    expand,
    expandX,
    expandY,
    className,
    children,
    // Both default here (not left to each component's own, *different*
    // default — Dialog's own is "close", Popover's own is "ignore") so the
    // exact same <Popup> usage behaves identically regardless of which
    // mode the automatic screen-size resolution happens to pick.
    pressOutside = "close",
    backdrop,
    animation,
    // Popover-only (see this component's own doc) — destructured out so
    // they're never part of ...rest, and therefore never forwarded to
    // Dialog below, where they'd otherwise leak onto the real <dialog>
    // element as stray, unrecognized DOM attributes.
    marginWithAnchor,
    focusCapture,
    scrollCapture,
    positionAreaFixed,
    positionAreaWhenAnchorIsInvalid,
    // Dialog-only, destructured out for the same reason: forwarded below only
    // in the dialog branch, so they never reach the popover element.
    dockedOnSmallTouchScreen,
    keyboardInBottomSheet,
    sizeFromAnchor,
    ...restGiven
  } = props;
  const rest = dropPickerPopupProps(restGiven, "Popup");

  const [mode] = useResolvedPopupMode(modeProp, maxWidth, {
    // layer stays in ...rest (forwarded as-is to Dialog/Popover); it is read
    // here too because a local popup measures its container, not the screen
    layer: rest.layer,
    elementRef: rest.ref,
  });
  // So the content can lay itself out per mode — see usePopupMode.
  const childrenWithMode = (
    <PopupModeContext.Provider value={mode}>
      {children}
    </PopupModeContext.Provider>
  );

  if (mode === "dialog") {
    return (
      <Dialog
        {...rest}
        dockedOnSmallTouchScreen={dockedOnSmallTouchScreen}
        keyboardInBottomSheet={keyboardInBottomSheet}
        sizeFromAnchor={sizeFromAnchor}
        animation={animation}
        maxWidth={maxWidth}
        pressOutside={pressOutside}
        backdrop={backdrop}
        className={withPropsClassName("navi_popup", className)}
        expand={expand}
        expandX={expandX}
        expandY={expandY}
        scrollCapture={scrollCapture === "dialog" || scrollCapture}
      >
        {childrenWithMode}
      </Dialog>
    );
  }
  return (
    <Popover
      {...rest}
      animation={animation}
      maxWidth={maxWidth}
      pressOutside={pressOutside}
      backdrop={backdrop}
      marginWithAnchor={marginWithAnchor}
      focusCapture={focusCapture}
      positionAreaWhenAnchorIsInvalid={positionAreaWhenAnchorIsInvalid}
      scrollCapture={scrollCapture === "popover" || scrollCapture}
      positionAreaFixed={positionAreaFixed}
      className={withPropsClassName("navi_popup", className)}
      expand={expand}
      expandX={expandX}
      expandY={expandY}
    >
      {childrenWithMode}
    </Popover>
  );
};

Popup.Close = PopupClose;
Popup.Grip = PopupGrip;
Popup.Title = PopupTitle;
