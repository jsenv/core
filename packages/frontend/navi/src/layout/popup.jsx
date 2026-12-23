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
 * A `Dialog` on a small screen, a `Popover` otherwise, behind one API. Every prop
 * the two share means what it means on them (see their own doc); below is what
 * differs, or belongs to one of them only.
 *
 * @param {object} props
 * @param {"dialog"|"popover"} [props.mode] - Forces one of the two. Decided once
 *   either way: a screen resize never switches a mounted popup.
 * @param {string} [props.maxWidth] - Also read to decide the mode: a fixed length
 *   under 150px stays a popover on a small screen.
 * @param {"close"|"cancel"|"capture"|"ignore"} [props.pressOutside="close"]
 *   - `"close"` in both modes (a `Popover` alone defaults to `"ignore"`). With
 *   `"ignore"`, a `Dialog` keeps its wall while a `Popover` lets the press reach
 *   the page.
 * @param {boolean} [props.backdrop=true] - `false` lets a press outside both
 *   dismiss the popup and reach what it landed on, in either mode. See
 *   docs/popup_backdrop.md.
 * @param {boolean} [props.closeByDrag] - Each one's own default: a `Dialog` resting
 *   on the top or bottom edge is pushed back, a `Popover` is not. `<Popup.Grip />`
 *   is the bar that says so, drawn in whichever mode it can be pushed.
 * @param {string} [props.positionArea] - `"center"` by default for a `Dialog`,
 *   `"bottom"` for a `Popover`.
 * @param {boolean|"auto"|"fading"|"scaling"|"sliding"|`slide-from-${string}`|"expanding"|`expand-${string}`|"lifting"|{open: boolean|"auto"|"fading"|"scaling"|"sliding"|`slide-from-${string}`, close: "lifting"}} [props.animation]
 *   - `"expanding"`/`"expand-*"` are `Popover`'s; `"lifting"` is `Dialog`'s, and
 *   plays no movement in popover mode. `{ open, close: "lifting" }` works in both.
 * @param {boolean|"dialog"|"popover"} [props.scrollCapture] - A mode name traps the
 *   scroll in that mode only.
 * @param {boolean|"top"|"bottom"} [props.dockedOnSmallTouchScreen] - `Dialog` only.
 *   A popup meant to dock on a phone must not have a `maxWidth` that keeps it a
 *   popover.
 * @param {"accepted"} [props.keyboardInBottomSheet] - `Dialog` only.
 * @param {boolean} [props.sizeFromAnchor] - `Dialog` only.
 * @param {string|number} [props.marginWithAnchor] - `Popover` only.
 * @param {boolean} [props.focusCapture] - `Popover` only.
 * @param {string} [props.positionAreaFixed] - `Popover` only.
 * @param {string} [props.positionAreaWhenAnchorIsInvalid] - `Popover` only.
 * @param {boolean} [props.aboveModals] - `Popover` only: needs `mode="popover"`.
 * @param {"top"|"local"} [props.layer="top"]
 * @param {Element|{current: Element}|string} [props.anchor]
 * @param {"override"|"ignore"} [props.anchorCustomEventDetail="override"]
 * @param {string|number} [props.marginWithContainer]
 * @param {"close"|"cancel"} [props.dragEffect="close"]
 * @param {"auto"|"lift"|"discrete"|"invisible"} [props.backdropVariant="auto"]
 * @param {string} [props.backdropColor]
 * @param {string} [props.backdropFilter]
 * @param {"auto"|string|false} [props.themeColor]
 * @param {string} [props.animationDuration]
 * @param {"box"|"scene"} [props.lift="box"]
 * @param {Element|{current: Element}|string|((popupValue: any) => Element|{current: Element}|string)} [props.liftAnchor]
 * @param {string} [props.minWidth]
 * @param {string} [props.minHeight]
 * @param {string} [props.maxHeight]
 * @param {boolean} [props.expand]
 * @param {boolean} [props.expandX]
 * @param {boolean} [props.expandY]
 * @param {"auto"|"frozen"} [props.sizing="auto"]
 * @param {boolean|"last-resort"|"restore"} [props.autoFocus="last-resort"]
 * @param {boolean} [props.open]
 * @param {import("@preact/signals").Signal<any>} [props.signal]
 * @param {any} [props.value]
 * @param {import("@preact/signals").Signal<any>[]} [props.ownSignals]
 * @param {boolean|"interaction"} [props.defaultOpen]
 * @param {boolean|string|{id?: string, type?: "push"|"replace"}} [props.navState]
 * @param {(openEvent: CustomEvent) => void} [props.onOpen]
 * @param {(event: Event) => void} [props.onClose]
 * @param {string|Element|{current: Element}|(() => string|Element|{current: Element}|undefined)} [props.closeQuestion]
 * @param {"always"|"idle"|"from-first-open"|"while-opened"} [props.mount="from-first-open"]
 * @param {object} [props.openController]
 * @param {string} [props.openerAriaLabelledBy]
 * @param {string} [props.openerAriaLabel]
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
    aboveModals,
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

  // Naming the other mode says nothing about this one, which keeps its default
  // (a docked dialog captures the scroll).
  let scrollCaptureInMode = scrollCapture;
  if (scrollCapture === "dialog" || scrollCapture === "popover") {
    scrollCaptureInMode = scrollCapture === mode ? true : undefined;
  }

  if (mode === "dialog") {
    if (import.meta.dev && aboveModals) {
      warnAboveModalsInDialog();
    }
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
        scrollCapture={scrollCaptureInMode}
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
      scrollCapture={scrollCaptureInMode}
      positionAreaFixed={positionAreaFixed}
      aboveModals={aboveModals}
      className={withPropsClassName("navi_popup", className)}
      expand={expand}
      expandX={expandX}
      expandY={expandY}
    >
      {childrenWithMode}
    </Popover>
  );
};

let aboveModalsInDialogWarned = false;
const warnAboveModalsInDialog = () => {
  if (aboveModalsInDialogWarned) {
    return;
  }
  aboveModalsInDialogWarned = true;
  console.warn(
    `Popup: aboveModals is ignored in dialog mode. It is a Popover's: write mode="popover", or a <Popover>.`,
  );
};

Popup.Close = PopupClose;
Popup.Grip = PopupGrip;
Popup.Title = PopupTitle;
