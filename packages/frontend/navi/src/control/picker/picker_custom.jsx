import {
  chainEvent,
  dispatchCustomEvent,
  findEvent,
  isPressDisputedByDrag,
  isTouchDrivenEvent,
} from "@jsenv/dom";
import { useContext, useLayoutEffect, useRef } from "preact/hooks";

import { Box } from "@jsenv/navi/src/box/box.jsx";
import { CalloutStatusIcon } from "../rules/callout/callout_status_icon.jsx";
import { isPressOnLayerOver } from "@jsenv/navi/src/control/interaction/press_target.js";
import { createOnKeyDownForShortcuts } from "@jsenv/navi/src/keyboard/keyboard_shortcuts.js";
import { useNavState } from "@jsenv/navi/src/nav/browser_integration/browser_integration.js";
import {
  isDebugNoop,
  useDebugFocus,
  useDebugPopup,
} from "@jsenv/navi/src/navi_debug.jsx";
import {
  createOwnSignalsDiscard,
  openedDuringThisPress,
  readPressCount,
  UNMOUNT_EVENT_TYPE,
  useOpenController,
  useOpenPropsEffectOnOpenController,
} from "@jsenv/navi/src/layout/open_controller.js";
import {
  closePopupGroupsInside,
  PopupGroupContext,
} from "@jsenv/navi/src/layout/popup_group.jsx";
import {
  PopupModeContext,
  useResolvedPopupMode,
} from "@jsenv/navi/src/layout/popup_mode.jsx";
import {
  MOUNT_DEFAULT,
  usePopupContentMount,
} from "@jsenv/navi/src/layout/popup_content_mount.js";
import { Popup } from "@jsenv/navi/src/layout/popup.jsx";
import { useControlledPopupStandIn } from "@jsenv/navi/src/layout/popup_stand_in.js";
import {
  canGiveUpOnControlsHoldingPopup,
  findControlsHoldingPopup,
  giveUpOnControlsHoldingPopup,
} from "@jsenv/navi/src/layout/popup_busy.js";
import { createCloseQuestion } from "@jsenv/navi/src/layout/popup_close_question.js";
import { PopupTitleContext } from "@jsenv/navi/src/layout/popup_title.jsx";
import { PopupValueContext } from "@jsenv/navi/src/layout/popup_value.js";
import { renderResolver } from "@jsenv/navi/src/resolver/resolver.jsx";
import { interactionsDisputeThePress } from "../interaction/interactions.js";
import { LONGPRESS_ATTRIBUTE } from "../interaction/interaction_press.js";
import { chainHandlers } from "../../utils/chain_handlers.js";
import { compareTwoJsValues } from "../../utils/compare_two_js_values.js";
import { stringifyForDisplay } from "../../utils/stringify_for_display.js";
import { useStableCallback } from "../../utils/use_stable_callback.js";
import { moveFocusTo } from "../../utils/focus/focus_transfer.js";
import { ControlIdContext } from "../control_context.js";
import { isControlValueGivenByProps } from "../control_hooks.jsx";
import {
  commitUIStateAsAnswer,
  isUIStateHeldPartByPart,
} from "../held_ui_state.js";
import { resolveNaviCommand } from "../commands.js";
import {
  dispatchRequestAction,
  runWhenActionSucceeded,
  watchActionCompletion,
} from "../rules/control_action.js";
import { createOpenToken } from "../rules/control_callout.js";
import {
  allowsInteraction,
  dispatchRequestInteraction,
} from "../rules/control_interaction.js";
import { getUIStateFromElement } from "../ui_state_dom.js";
import {
  followOutsideSinceOpen,
  ParentUIStateControllerContext,
  readStatesAtOpen,
} from "../ui_state_controller.js";
import {
  getPickerHostLabelId,
  getPickerInput,
  pickerUIIsNaviOwn,
} from "./picker_context.jsx";
import { renderPickerType } from "./picker_types.jsx";
import { useGeneratedId } from "../../utils/use_generated_id.js";

const css = /* css */ `
  /* Popover and Dialog size, pad and scroll themselves. What is written here
     is the little the trigger says about the popup it opens — its corners,
     its edge and its focus ring echo the field's — plus what is specific to a
     picker's popup: the cursor, the stacking, the list that scrolls inside.

     Keyed on the attribute the picker writes on its own popup, never on
     descent from the picker: the popup's content is a page of its own, and
     it holds other pickers and dialogs of other kinds (a SidePanel is a
     .navi_dialog). A rule reaching every popup below the picker would paint
     them all with what this picker says about ITS popup. For the same reason
     the caller's popup props (popupBackgroundColor, dialogMaxWidth…) are not
     vars on the picker at all — a var on the picker inherits into everything
     the popup holds, and the pickers in there would read it as their own —
     but props on the popup element, see renderPickerContentInsidePopup. */

  /* callout: the content is docked in the picker between two opens (see
     PickerCalloutPopup), where it is not shown. */
  .navi_picker_callout_dock > [data-picker-content] {
    display: none;
  }

  /* popover */
  .navi_popover[data-picker-popup] {
    --popover-border-radius: var(--picker-border-radius);
    --popover-border-width: var(--picker-border-width);
    --popover-border-color: var(--x-picker-border-color);
    --popover-outline-width: var(--picker-outline-width);
    --popover-outline-color: var(--picker-outline-color);
    cursor: default; /* Reset pointer cursor within the select */

    /* Popover itself has no opinion on its content's own layout (plain div,
       block by default) — the picker's content needs to stack vertically.
       Only while shown: an authored display on a closed popover would defeat
       the browser's own display: none (see [navi-hidden] in popover.jsx). */
    &:not([navi-hidden]) {
      display: flex;
      flex-direction: column;
    }

    /* A list that scrolls itself is what scrolls here: the popover around it
       neither scrolls nor clips. A rounded clip around the list would send
       every touch scroll start in it to the main thread (see the frame of
       .navi_list_container in list.jsx); at the picker's default radius, the
       corner of an item no longer clipped stays inside the curve. */
    &:has(
      > .navi_list_container:not([data-scroller], [data-overflow-visible])
    ) {
      overflow: visible;
    }

    /* The picker's own list, held as the popover's body. A List in the
       caller's content is not touched: it keeps its own width and corners,
       and passes on what it leaves over — to a row of slides it sits in, or
       to the popover scrolling around it. */
    > .navi_list_container {
      width: 100%;
      /* The list's radius var, not border-radius itself: the longhands it
         feeds are what read the --x-corner-*-radius claims coming from
         outside (a header/footer covering a corner, a flush body — see
         box.jsx). Writing the shorthand here would flatten those four
         longhands back to one curve and square nothing. */
      --list-border-radius: max(
        0px,
        var(--popover-border-radius) - var(--popover-border-width)
      );
      /* The popover does not scroll around this list (see above), so its own
         overscroll-behavior holds nothing back: the list has to. */
      overscroll-behavior: none;
    }
  }

  .navi_picker[navi-popover-mode="overlay"][aria-expanded="true"] {
    /* When sizes uses float AND the border uses border-radius it's possible it's possible to see some pixels
    of the underlying select borders. We hide them to ensure this cannot happen.  */
    border-color: transparent;
  }

  /* dialog */
  .navi_dialog[data-picker-popup] {
    --dialog-border-radius: var(--picker-border-radius);
    --dialog-border-color: var(--x-picker-border-color);
    --dialog-outline-width: var(--picker-outline-width);
    --dialog-outline-color: var(--picker-outline-color);

    /* Nothing bridges the trigger's width in here: a dialog does not follow
       its anchor's box by itself (dialog.jsx, sizeFromAnchor) — it is not
       visually attached to the trigger, so it is sized by its content;
       dialogMinWidth/dialogMinHeight are how a caller says otherwise, and
       dialogSizeFromAnchor how they ask for the trigger's own box. Only the
       cursor reset below is picker-specific here. */
    cursor: default; /* Reset pointer cursor within the select */

    /* Dialog already applies display: flex to [open] itself, but
       defaults to row — the picker's content needs to stack vertically. */
    &[open] {
      flex-direction: column;
    }

    /* Same as the popover branch above: the list scrolls itself, the dialog
       around it does not clip, and only the picker's own list is styled —
       its radius through the var, not the shorthand. */
    &:has(
      > .navi_list_container:not([data-scroller], [data-overflow-visible])
    ) {
      overflow: visible;
    }

    > .navi_list_container {
      width: 100%;
      --list-border-radius: max(
        0px,
        var(--dialog-border-radius) - var(--dialog-border-width)
      );
      overscroll-behavior: none;
    }
  }
`;

// The browser's own picker, or a popup of navi's: decided once the picker's
// type is settled (see PickerFirstResolver in picker.jsx, and the confirm and
// preset resolvers, which end here too). Called from the body of the resolver
// that settles it rather than standing as a step of the chain: a page of
// pickers would otherwise render one more component per picker, at every
// render, for a decision that is a branch.
export const renderPickerCustomOrNative = (props) => {
  import.meta.css = css;

  if (props.children === undefined) {
    return renderResolver(PickerNative, props);
  }
  if (props.mode === "callout") {
    // A tooltip is an icon one presses, unless told otherwise; "picker" asks
    // for the field-like drawing back. "circle" is the icon variant with the
    // status icon drawn round — a word about the trigger, not a drawing of its
    // own.
    if (props.variant === undefined) {
      props.variant = "icon";
    } else if (props.variant === "picker") {
      props.variant = undefined;
    }
    const circle = props.variant === "circle";
    if (circle) {
      props.variant = "icon";
    }
    // A door, never a field (see `standalone`): the form around it expects no
    // value from it. So the trigger answers to "button" — it is pressed to read
    // something, never typed into — the same thing a confirm picker says
    // through `picksNothing` (see picker.jsx). Said as the role here rather
    // than through that prop: `picksNothing` also takes the right slot away,
    // and the status icon a callout trigger draws sits in it.
    props.standalone = true;
    if (props.role === undefined) {
      props.role = "button";
    }
    // A word in a sentence asks for a plain tooltip — no icon in the callout,
    // no status color; an icon one presses is the callout's own status icon,
    // and says "info" like the callout it opens.
    if (props.calloutStatus === undefined) {
      props.calloutStatus = props.variant === "text" ? "none" : "info";
    }
    if (props.calloutIcon === undefined) {
      props.calloutIcon = props.variant !== "text";
    }
    // A door's content is never where its value comes from (see `standalone`
    // above), so nothing needs it before the first open: built then, like a
    // popup's. A name in a list wrapped in a tooltip is otherwise a card in
    // the DOM per name, and each one asks the layout whether it is on screen.
    if (props.mount === undefined) {
      props.mount = MOUNT_DEFAULT;
    }
    if (props.rightSlotIcon === undefined) {
      props.rightSlotIcon = (
        <CalloutStatusIcon
          status={props.calloutStatus}
          shape={circle ? "circle" : "square"}
        />
      );
    }
    // The arrow on the middle of what was pressed — an icon, a word — rather
    // than on where its text starts, which is where a callout points at a
    // field by default (see the anchor attributes in callout.js).
    if (props["data-callout-arrow-x"] === undefined) {
      props["data-callout-arrow-x"] = "center";
    }
  }
  if (props.type === undefined) {
    // A picker with a popup of its own holds whatever the control inside it
    // holds — a boolean, a number, an id — and a field with no type is read
    // back off the DOM, where every value is a string. "false" then matches no
    // row, the popup empties, and that emptiness climbs back into the picker:
    // a value survives its own round trip only while it is text. "navi_js" is
    // how a field says its value is a JS one, kept beside the DOM (see
    // controller_registry.js) — the same thing type="array"/"object" already
    // say for their shapes.
    return renderResolver(PickerCustom, { ...props, type: "navi_js" });
  }
  return renderResolver(PickerCustom, props);
};

const PickerNative = (props) => {
  return renderPickerType({
    ...props,
    // When the picker has its own action we want to run it when native "change" event occur (native picker dialog closes)
    // not on every change of color while user is selecting a color for instance
    // (it would cause too many calls and would likely not be what the user expects)
    // (uiAction can be used to react live)
    actionEvent: props.action ? "change" : undefined,
    resetOnCancel: true,
    resetOnAbort: true,
    resetOnError: true,
    onnavi_request_open: (e) => {
      const pickerEl = props.ref.current;
      const pickerInput = getPickerInput(pickerEl);
      if (!pickerInput) {
        e.preventDefault();
        return;
      }
      dispatchRequestInteraction(pickerInput, {
        event: e,
        name: "navi_request_open to show native picker",
        // No "read" intent here, unlike a picker holding a popup of its own
        // (see PickerCustom): the browser's picker cannot be held read-only,
        // whichever way its type falls. Where `readonly` applies (date, time,
        // month, number…) the input is not mutable and showPicker() refuses
        // it — there is nothing to open. Where it does not (color, file) the
        // browser opens all the same and writes whatever is chosen straight
        // into the input, which is read-only in name only. So a read-only
        // native picker says why instead, on the trigger.
        prevented: () => {
          e.preventDefault();
        },
        allowed: () => {
          showNativePicker(findNativePicker(pickerEl), e);
        },
      });
    },
    eventReactionDefinitions: {
      click: (e) => {
        return {
          name: "click to show native picker",
          prevented: () => {
            e.preventDefault();
          },
          allowed: () => {
            const pickerEl = props.ref.current;
            const pickerInput = getPickerInput(pickerEl);
            if (pickerInput.type === "color") {
              // nothing to do, color picker whole surface is opening the picker
            } else {
              // other picker might not open the picker when clicking the input surface (only the calendar picker for instance would open)
              showNativePicker(findNativePicker(pickerEl), e);
            }
          },
        };
      },
      // A file picker's input holds the File and opens nothing by itself
      // (see PickerFile in picker_types.jsx): Space and Enter open the
      // chooser, as they would open a file input.
      keyDown: (e) => {
        if (e.key !== " " && e.key !== "Enter") {
          return null;
        }
        const pickerEl = props.ref.current;
        const chooser = findFileChooser(pickerEl);
        if (!chooser) {
          return null;
        }
        return {
          name: "key to show file chooser",
          prevented: () => {
            e.preventDefault();
          },
          allowed: () => {
            e.preventDefault();
            showNativePicker(chooser, e);
          },
        };
      },
    },
  });
};

const PickerCustom = (props) => {
  const {
    ref,
    mode: modeProp,
    open,
    defaultOpen,
    // Where the app holds the open state, the way a Dialog's `signal`/`value`
    // do: `signal` and `value` are already the picker's answer. See the JSDoc.
    openSignal,
    openValue,
    // What Escape means for this picker. "cancel" (the default) puts back the
    // value the picker had at open and, for a dialog with an explicit id, goes
    // back in history — so everything written to the url while it was open
    // goes back too (see pickerNavType below).
    // "close" makes Escape say the same thing as clicking outside: keep what
    // was chosen, close the popup.
    escapeEffect = "cancel",
    // What a `--navi-confirm` said inside the popup means, once the popup has
    // closed on it. A confirm picker is the one saying something (see
    // picker_confirm.jsx): its press, deferred until the question is answered.
    onConfirm,
    // A choice pressed inside the popup runs `action` even when it is the one
    // the picker already held. See the JSDoc.
    canSendWhileUnchanged,
    // The popup's lifecycle, the same pair Dialog and Popover take. Taken on
    // the picker and chained into its own openController below: the picker
    // hands the popup that controller, and a controlled Dialog/Popover reads
    // no onOpen/onClose of its own.
    onOpen,
    onClose,
    // What opens the popup — the press, or an interaction navi detects
    // ("longpress", "contextmenu"…, or a list of them). See the JSDoc.
    openOn = "press",
  } = props;
  // Resolve the id the same way useControlProps does (own id > Field's id > generated id)
  // before computing popupId below, so two Pickers without an explicit id never collide.
  // Captured before the fallback chain below overwrites props.id — needed to
  // know whether the id actually came from the caller (stable) or from
  // useGeneratedId()/ControlIdContext (a generated id names one mount: a reload, or a
  // return to this page, generates another), see pickerNavType below.
  const hasExplicitId = Boolean(props.id);
  const idDefault = useGeneratedId();
  const controlId = useContext(ControlIdContext);
  props.id = props.id || controlId || idDefault;
  // Given no value, the picker holds what the control in its popup holds (see
  // the `mount` decision below) — and a group around it collects that from the
  // moment both exist. A picker that picks nothing holds none: its popup's
  // controls are never adopted (see canRegisterAsFacadeChild).
  const valueInPopup =
    !props.picksNothing && !isControlValueGivenByProps(props);
  // Asked of the chain, not read off the context: a control above may only
  // pass registration along (a <Details> holds none of the values it folds),
  // and a group may hand a picker further up or drop it. "picker" is what the
  // picker's own controller registers as (see picker.jsx).
  const parentController = useContext(ParentUIStateControllerContext);
  const answersToGroup =
    !props.standalone &&
    Boolean(parentController?.collectsChild({ controlType: "picker", props }));
  // Same narrow-container/maxWidth-compact heuristic Popup itself uses (see
  // popup_mode.jsx's own useResolvedPopupMode) — frozen for the lifetime of an opening
  // (computed when closed, stable while open, so a screen resize mid-session
  // doesn't switch between Popover and Dialog), with resetMode called from
  // this picker's own onClose below to re-evaluate on the *next* open.
  // The picker element locates the measurement: a popupLayer="local" popup is
  // confined to the picker's own positioned ancestor, so that box — not the
  // screen — is what "small" means for it.
  const [mode, resetMode] = useResolvedPopupMode(modeProp, props.maxWidth, {
    layer: props.popupLayer,
    elementRef: ref,
  });

  const pickerProps = {
    ...props,
  };
  // Consumed right here (useNavState's own defaultValue above) — not a
  // real DOM/Popup prop, so it must not travel any further down (would
  // otherwise leak through renderPickerContentInsidePopup's own ...rest).
  delete pickerProps.open;
  delete pickerProps.defaultOpen;
  delete pickerProps.openSignal;
  delete pickerProps.closeQuestion;
  delete pickerProps.ownSignals;
  delete pickerProps.openValue;
  delete pickerProps.escapeEffect;
  delete pickerProps.onConfirm;
  delete pickerProps.canSendWhileUnchanged;
  delete pickerProps.onOpen;
  delete pickerProps.onClose;
  delete pickerProps.openOn;
  // Read below for the popup alone; on the trigger it would land on the DOM as
  // an unknown attribute holding a ref object.
  delete pickerProps.anchor;
  const popupProps = {};
  Object.assign(pickerProps, {
    popupProps,
    actionEvent: "custom",
  });
  if (pickerProps.resetOnError === undefined) {
    // The picker's action fails after its popup closed on the value: nobody is
    // left mid-edit, so the value the server refused rolls back to the last
    // accepted one and the error callout says why — the same default
    // PickerNative takes.
    pickerProps.resetOnError = true;
  }
  if (pickerProps.resetOnAbort === undefined) {
    // Same reasoning for an action the app abandons (an AbortError, e.g. a
    // verification step the user dismissed): the popup is already closed, so
    // the abandoned value rolls back instead of staying selected in the list.
    pickerProps.resetOnAbort = true;
  }
  // ref
  const popupRef = useRef(null);
  // Set in the block below, read by the popup assembly at the end.
  let popupBuiltReason;
  let popupStandInProps;
  popupProps.ref = popupRef;
  // The `navi_request_confirm` a `--navi-confirm` dispatches right before its
  // `navi_request_close`: remembered here, answered once the popup has really
  // closed (see onClosed below) — a press that ran before the close would make
  // the picker busy, and a busy picker refuses the very close that follows.
  const confirmEventRef = useRef(null);
  // The close is built once per opening (see useOpenController below), but
  // these props answer how it ends: read through a ref, a render while open
  // (a sheet turned into the next question) is heard by the close.
  const closePropsRef = useRef(null);
  closePropsRef.current = {
    canSendWhileUnchanged,
    onConfirm,
    onClose,
    closeQuestion: props.closeQuestion,
    ownSignals: props.ownSignals,
  };
  // The press the trigger's mousedown answered (see its reactions below): the
  // click it ends with is that press, not a second question.
  const pressAnsweredAtMouseDownRef = useRef(null);
  // aria-controls + id
  const popupId = `${props.id}_picker_popup`;
  id: {
    Object.assign(pickerProps, {
      "aria-controls": popupId,
    });
    Object.assign(popupProps, {
      id: popupId,
    });
  }
  // aria-expanded + open close + interactions to open close
  open_close: {
    const debugFocus = useDebugFocus();
    const debugPopup = useDebugPopup();
    // In "dialog" mode with a stable, caller-provided id, enterExpanded()
    // pushes a history entry so the back button closes it. Every other case
    // (popover mode, or a dialog whose id was auto-generated via useGeneratedId()/
    // ControlIdContext) replaces the current history state instead — a
    // generated id names one mount, so pushing it would either leave an entry
    // nothing reads or, worse, collide with a different component's own
    // generated id (see useNavState's own fallback for the same concern,
    // applied here proactively for the id we control). What a generated id
    // costs either way: the state is written, and the mount coming back to
    // the page (or a reload) finds it under a key it does not have.
    const pickerNavType =
      mode === "dialog" && hasExplicitId ? "push" : "replace";
    // An `openSignal` holds the open state instead, history included (see
    // writeOpenedInSignal): the nav state is then asked for nothing.
    const [expanded, enterExpanded, leaveExpanded] = useNavState(
      openSignal ? undefined : popupId,
      {
        type: pickerNavType,
        defaultValue: open || defaultOpen ? "on" : undefined,
        // onLeave fires only when the state key disappears externally (back button/gesture most of the time).
        onLeave: () => {
          requestClose(new CustomEvent("navi_nav_away", { detail: {} }), {
            isCancel: true,
          });
        },
      },
    );
    // openController centralizes open/close decision-making (validation,
    // focus and value bookkeeping) for the picker. The returned
    // { onRequestClose, onClose } pair is the picker's reaction to close
    // requests — see createOpenController below for the full contract.
    const openController = useOpenController((openEvent) => {
      enterExpanded();

      let valueAtOpen = getPickerInputUIState(ref.current);
      // Whether that value is an ANSWER or only a suggestion. Controls of the
      // popup showing a defaultValue of THEIR OWN hold nothing, so closing on
      // them untouched IS the answer ("yes, 2h15") — the same rule Form applies
      // to an untouched field, part by part (see isUIStateHeldPartByPart). A
      // `defaultValue` on the picker is not that: it was placed on them, they
      // hold it, and looking at it sends nothing. Read at open, before anything
      // inside can change it.
      const pickerInput = getPickerInput(ref.current);
      const pickerController = pickerInput?.__uiStateController__;
      let heldAtOpen = isUIStateHeldPartByPart(pickerController);
      // What a cancel must not take back: see followOutsideSinceOpen.
      const statesAtOpen = pickerController
        ? readStatesAtOpen(pickerController)
        : null;
      // What the outside writes while the popup is open — the record re-read
      // as the sheet opens, landing after the read above — is not the
      // person's edit. Until they change something, what was there at open
      // follows it: a look and a close then send nothing, and a cancel goes
      // back to the record as it arrived.
      // A write the app makes in answer to the person — a seat chosen in a
      // sheet, a drag landed — arrives as the same event as that record, so
      // the event alone cannot end the following: a press or a key in the
      // picker does (its popup and the sheets opened from it stand in its
      // root). The press that opened it ended before these listeners.
      let editedSinceOpen = false;
      let actedSinceOpen = false;
      const noteActed = () => {
        actedSinceOpen = true;
      };
      const pickerRoot = ref.current;
      pickerRoot.addEventListener("pointerdown", noteActed, { capture: true });
      pickerRoot.addEventListener("keydown", noteActed, { capture: true });
      const followOutsideUntilEdited = (e) => {
        if (editedSinceOpen) {
          return;
        }
        if (actedSinceOpen || !isWrittenByTheOutside(e.detail.event)) {
          editedSinceOpen = true;
          return;
        }
        valueAtOpen = e.detail.value;
        heldAtOpen = isUIStateHeldPartByPart(pickerController);
      };
      pickerInput?.addEventListener(
        "navi_ui_state_change",
        followOutsideUntilEdited,
      );
      // What this opening's answer leads to — its action, a confirmed press —
      // kept by the close for onClosed: it starts from the screen the close
      // leaves, never under the popup still being written open.
      let startAnswerAction = null;
      let confirmEventOfClose = null;
      debugPopup(
        openEvent,
        `picker opened, store value at open`,
        valueAtOpen,
        heldAtOpen ? `(held)` : `(a suggestion, not an answer yet)`,
      );
      onOpen?.(openEvent);
      const closeHeldByQuestion = createCloseQuestion(
        openController,
        () => closePropsRef.current.closeQuestion,
      );

      return {
        onRequestClose: (requestCloseEvent) => {
          // A run inside the popup holds it, whatever the close means for the
          // value — read the way a Dialog or a Popover reads it (see
          // popup_busy.js): called off on the way out when every such run was
          // declared givable-up, refused otherwise.
          const popupEl = popupRef.current;
          const controlsHolding = popupEl
            ? findControlsHoldingPopup(popupEl)
            : [];
          if (!canGiveUpOnControlsHoldingPopup(controlsHolding)) {
            dispatchRequestInteraction(controlsHolding[0].element, {
              event: requestCloseEvent,
              name: "picker request close",
            });
            requestCloseEvent.preventDefault();
            confirmEventRef.current = null;
            return;
          }
          if (closeHeldByQuestion(requestCloseEvent)) {
            requestCloseEvent.preventDefault();
            return;
          }
          giveUpOnControlsHoldingPopup(
            controlsHolding,
            "the picker holding the run was closed",
          );
          if (requestCloseEvent.detail.isCancel) {
            // A cancel has no value to validate.
            return;
          }
          const pickerEl = ref.current;
          const inputEl = getPickerInput(pickerEl);
          // The picker's signal may have been written in this very tick (a
          // position found, then `--navi-close`): what it says is the value
          // at close, and reaches the picker as any outside write does.
          inputEl.__uiStateController__?.followBoundSignalNow?.();
          const valueAtClose = getUIStateFromElement(inputEl);
          if (
            compareTwoJsValues(valueAtClose, valueAtOpen) &&
            (heldAtOpen || valueAtOpen === undefined)
          ) {
            // Nothing to say on the way out, for one of two reasons. Either the
            // value was already held and has not moved — closing on it repeats
            // what was already the answer. Or there was never anything to
            // confirm: a picker holding nothing AND showing nothing (a menu of
            // gestures — no value, no defaultValue, no signal) has no
            // suggestion to accept, and confirming `undefined` cannot mean
            // anything. A popup whose controls show a defaultValue of their
            // own is untouched by this: closing on it still confirms it. One
            // showing the picker's own `defaultValue` holds it (see heldAtOpen).
            //
            // Unless the close is a choice PRESSED inside the popup (a row's
            // `--navi-send`, a `--navi-confirm`) on a picker that asked to
            // send while unchanged: the person picked what was already picked,
            // and for that picker the same value said again means something.
            // A press outside, Escape, the cross say nothing and keep skipping.
            const said =
              requestCloseEvent.detail.isSend || confirmEventRef.current;
            if (!(closePropsRef.current.canSendWhileUnchanged && said)) {
              // No action to run, but still allow the close.
              return;
            }
          }

          dispatchRequestAction(inputEl, {
            event: requestCloseEvent,
            name: "picker request close",
            prevented: () => {
              requestCloseEvent.preventDefault();
            },
            // Always report validation when the picker tries to close so the
            // user sees what is wrong, even if the picker has no action prop.
            reportOnInvalid: true,
            onInvalid: () => {
              requestCloseEvent.preventDefault();
            },
            startAction: (start) => {
              startAnswerAction = start;
            },
          });
          if (requestCloseEvent.defaultPrevented) {
            // Refused: the popup stays, and the yes that asked for this close
            // goes with the close it belonged to.
            confirmEventRef.current = null;
          }
        },
        onClose: (closeEvent) => {
          pickerInput?.removeEventListener(
            "navi_ui_state_change",
            followOutsideUntilEdited,
          );
          pickerRoot.removeEventListener("pointerdown", noteActed, {
            capture: true,
          });
          pickerRoot.removeEventListener("keydown", noteActed, {
            capture: true,
          });
          if (closeEvent.detail.isCancel) {
            const pickerEl = ref.current;
            const inputEl = getPickerInput(pickerEl);
            if (!isDebugNoop(debugPopup)) {
              debugPopup(
                closeEvent,
                `picker cancel, restoring value at open ${stringifyForDisplay(valueAtOpen)}`,
              );
            }
            // Put back from the inside ("cancel_rollback" is an internal event
            // type, see ui_state_controller.js): the answer was no, so nobody
            // acted — the picker is returned to the state its owner still
            // holds. Asked for the way a user would, the restore would read as
            // a gesture and fire the picker's `command`, sending a `<Picker
            // type="confirm" action command>` on the "then go there" half of a
            // gesture whose first half never ran.
            const rollbackEvent = new CustomEvent("cancel_rollback", {
              detail: {},
            });
            chainEvent(rollbackEvent, closeEvent);
            inputEl.__uiStateController__.setUIState(
              valueAtOpen,
              rollbackEvent,
            );
            if (statesAtOpen) {
              followOutsideSinceOpen(
                inputEl.__uiStateController__,
                statesAtOpen,
              );
            }
          } else if (!heldAtOpen) {
            // Confirmed a suggestion: nothing changed, so nothing has told the
            // control's own bound signal / uiAction that this is now the
            // answer. Say it here — this is the moment the suggestion becomes
            // one. Harmless when the value did change on the way: the state is
            // already what it is, and this only re-runs the same reaction.
            const inputEl = getPickerInput(ref.current);
            const valueAtClose = getUIStateFromElement(inputEl);
            const controller = inputEl?.__uiStateController__;
            if (controller?.controlHostProps.readOnly) {
              // Opened only to be read: what it shows stays the suggestion it
              // was. A look is not an answer, and the signal behind it is not
              // written by one.
              debugPopup(
                closeEvent,
                `picker is read-only -> nothing to commit`,
              );
            } else if (
              valueAtOpen === undefined &&
              compareTwoJsValues(valueAtClose, valueAtOpen)
            ) {
              // Same third case onRequestClose steps around: nothing held,
              // nothing shown, nothing picked. There is no suggestion here to
              // turn into an answer.
              debugPopup(
                closeEvent,
                `picker showed nothing -> nothing to commit`,
              );
            } else {
              debugPopup(
                closeEvent,
                `picker defined a suggestion -> commit it`,
              );
              commitUIStateAsAnswer(controller, closeEvent);
            }
          }
          confirmEventOfClose = closeEvent.detail.isCancel
            ? null
            : confirmEventRef.current;
          confirmEventRef.current = null;
          // After the value bookkeeping above — whoever listens reads the
          // picker's value as it ends up, committed or restored on a cancel —
          // and before leaveExpanded below, which is where the caller's
          // reaction runs for a Dialog too. A close that keeps goes back onto
          // the entry the popup was opened from while KEEPING the url as it
          // stands at that moment (see useNavState's leave()), so what onClose
          // spells into the address — a route param naming what was being
          // edited, cleared now that nothing is — has to be written before,
          // or the landing puts it back.
          closePropsRef.current.onClose?.(closeEvent);
          if (!openSignal) {
            // With an openSignal, the one writing it empties them (see
            // useOpenPropsEffectOnOpenController).
            leaveExpanded({
              isBack: closeEvent.detail.isCancel,
              discard: createOwnSignalsDiscard(
                closePropsRef.current.ownSignals,
              ),
            });
          }
          // Reset so the next opening re-evaluates screen size
          resetMode();
        },
        onClosed: (closeEvent) => {
          if (startAnswerAction) {
            startAnswer(ref.current, startAnswerAction, closeEvent);
          }
          if (confirmEventOfClose) {
            closePropsRef.current.onConfirm?.(confirmEventOfClose);
          }
        },
      };
    });
    // Whoever hears the Escape — this picker's trigger, its popup, the group
    // it stands in, its bubble — asks for a cancel; the controller reads it
    // with this (see escapeEffect in open_controller.js).
    openController.escapeEffect = escapeEffect;
    // scroll <button> of the picker into view when opening it
    // -> would be overriden by dialog.jsx or popover.jsx
    // so ideally openEffect should be either protective or a pubSub to allow multiple callbacks
    // openController.openEffect = () => {
    //   const pickerEl = ref.current;
    //   pickerEl.scrollIntoView({ block: "nearest" });
    // };
    const requestOpen = openController.open;
    const requestClose = openController.requestClose;
    // Same skip-if-already-matching / open-or-requestClose control flow as
    // useOpenControllerByProps (see open_controller.js). The picker's own
    // "open" comes from history state (expanded), or from the app's
    // `openSignal`, which the hook then also writes as the popup opens and
    // closes — exactly what it does for a Dialog's `signal`.
    const opened = useOpenPropsEffectOnOpenController(
      openController,
      openSignal
        ? {
            signal: openSignal,
            value: openValue,
            ownSignals: props.ownSignals,
            ...(Object.hasOwn(props, "open") ? { open } : {}),
          }
        : { open: Boolean(expanded) },
      "Picker",
    );

    const requestInteraction = (options) => {
      dispatchRequestInteraction(ref.current, options);
    };

    // What a drawing of the caller's calls as it reads the value (see
    // usePickerContext): the popup holding it, built while closed. Only when
    // `mount` is left to the picker — a caller who set it has said when.
    const requestValue = useStableCallback(() => {
      openController.buildContent();
    });
    // A picker whose value was never given to it reads it off the control in
    // its popup (see useUIFacadeStateController), so that control is built as
    // soon as something reads the value: at mount when the picker sees the
    // reader, otherwise when a drawing of the caller's asks (requestValue
    // above). Told a value — even an empty one — the picker pushes it down,
    // and the popup waits for its first open (see popup_content_mount.js).
    const popupMount =
      props.mount ??
      (valueInPopup && isPickerValueReadAtMount(props, answersToGroup)
        ? "always"
        : MOUNT_DEFAULT);
    // The popup stands in for itself until something needs it (see
    // useControlledPopupStandIn): an agenda whose every case opens a sheet of
    // its own is a picker per case, and would build a whole popup for each,
    // at every render of the page, for openings that mostly never come.
    // Needed from the start: open, its content wanted ahead of any opening,
    // an `openSignal`, whose press preload listens on the popup element from
    // the picker's mount (see useOpenPropsEffectOnOpenController). A callout
    // never stands in: its dock is the whole of it (see PickerCalloutPopup).
    [popupBuiltReason, popupStandInProps] = useControlledPopupStandIn(
      openController,
      {
        ref: popupRef,
        anchor: props.anchor || props.ref,
        needed:
          mode === "callout" ||
          popupMount !== MOUNT_DEFAULT ||
          Boolean(opened) ||
          Boolean(openSignal),
      },
    );
    Object.assign(pickerProps, {
      "requestValue":
        valueInPopup && props.mount === undefined ? requestValue : undefined,
      "aria-expanded": Boolean(opened),
      // Always a function: a control someone listens to is one that can be
      // changed (see useIsControlListenedTo), and the popup is what changes
      // this one.
      "uiAction": props.uiAction || noop,
      // The picker's own trigger also carries aria-expanded, so
      // resolveClosestExpandable() in commands.js can resolve *it* (not the
      // popup) as the target — e.g. a --navi-open/--navi-close/--navi-toggle
      // command whose source sits inside the trigger but outside the popup's
      // own content. Forward the request down to the popup so its
      // openController (registered above via onnavi_request_open/close on
      // popupProps) is the single place actually deciding open/close.
      "onnavi_request_open": (e) => {
        dispatchCustomEvent(popupRef.current, "navi_request_open", e.detail);
      },
      // And the press announcing that request (see announceOpeningPress in
      // commands.js), for the popup's content to be built on it.
      "onnavi_open_press": (e) => {
        dispatchCustomEvent(popupRef.current, "navi_open_press", e.detail);
      },
      "onnavi_request_close": (e) => {
        const closing = dispatchCustomEvent(
          popupRef.current,
          "navi_request_close",
          e.detail,
        );
        if (!closing) {
          e.preventDefault();
        }
      },
    });
    Object.assign(popupProps, {
      // The trigger, unless the caller names something else: a picker whose
      // trigger is a piece of a bigger control (the chevron half of a split
      // button) hangs its popup off the whole control instead.
      anchor: props.anchor || props.ref,
      openController,
      mount: popupMount,
      // Not on pickerProps (the trigger): commands.js's own
      // resolveClosestExpandable() does `el.closest("[aria-expanded]")` to
      // find where to dispatch navi_request_open/navi_request_close — and
      // the popup itself carries its own aria-expanded (see
      // popover.jsx/dialog.jsx), which is *closer* than the picker's own
      // aria-expanded for anything dispatched from inside the popup's own
      // content (e.g. a `command="--navi-close"` button rendered as
      // children here). That command lands on the popup element, not the
      // picker — so these listeners have to live here to ever see it.
      onnavi_request_open: (e) => {
        if (openController.opened) {
          return;
        }
        requestInteraction({
          event: e,
          name: "navi_request_open_event",
          // Showing what the picker already holds, in the shape only the popup
          // draws it in — nothing of the value is written on the way in. Every
          // way of opening below says the same, which is what lets a read-only
          // picker be opened and read while everything that would write it
          // (paste, cut, the clear cross) stays refused. Every way of closing
          // says "close". See READONLY_CONSTRAINT.
          intent: "read",
          allowed: () => {
            // What the open said travels with it: a picker opened from
            // somewhere else than its own trigger — an object on a map saying
            // `triggerNaviCommand(pickerEl, "--navi-open", event, { anchor,
            // value })` — is opened ON that anchor and told what it is about,
            // exactly as a Popover/Dialog opened by the same command would be.
            requestOpen(e, {
              anchor: e.detail?.anchor,
              source: e.detail?.source,
              value: e.detail?.value,
            });
          },
        });
      },
      // The press announcing that request (see announceOpeningPress in
      // commands.js), heard where the request is — here too for the same
      // reason. Nothing to gate: the announcer asked before saying it.
      onnavi_open_press: (e) => {
        openController.onOpeningPress?.(e);
      },
      onnavi_request_close: (e) => {
        // Nothing open, nothing to close, nothing to ask the trigger: the twin
        // of the open above.
        if (!openController.opened) {
          return;
        }
        requestInteraction({
          event: e,
          intent: "close",
          allowed: () => {
            const closing = requestClose(e, {
              isCancel: e.detail.isCancel,
              isConfirm: e.detail.isConfirm,
              isSend: e.detail.isSend,
              // Who asked — the button of a `--navi-close` —, read by onClose
              // as on a Dialog or a Popover.
              requester: e.detail.source,
            });
            if (!closing) {
              e.preventDefault();
            }
          },
          prevented: () => {
            confirmEventRef.current = null;
            // Not closing either way; said back to whoever asked.
            e.preventDefault();
          },
        });
      },
      // Said by the popup's own yes button, to the popup (the expandable
      // nearest to it) — see the `--navi-confirm` command.
      onnavi_request_confirm: (e) => {
        confirmEventRef.current = e;
      },
    });

    interactions: {
      // Inside a popup this picker holds — its own, or that of a picker sitting
      // on its façade (a confirm picker in the right slot): a press in there is
      // never a press on this trigger. The nearest content upward, contained
      // in this picker, rather than this picker's first content element: with
      // a picker in the slot, the first one in DOM order is the nested one.
      const isWithinPickerContent = (el) => {
        const pickerEl = ref.current;
        return pickerEl.contains(el.closest("[data-picker-content]"));
      };

      const onKeyDownShortcuts = createOnKeyDownForShortcuts({
        "a-z": (e) => {
          return {
            name: "letter key to open",
            intent: "read",
            allowed: () => {
              requestOpen(e);
            },
          };
        },
        "0-9": (e) => {
          return {
            name: "numeric key to open",
            intent: "read",
            allowed: () => {
              requestOpen(e);
            },
          };
        },
        "arrowdown": (e) => {
          return {
            name: "arrow_down_to_open",
            intent: "read",
            allowed: () => {
              requestOpen(e);
              e.preventDefault(); // prevent container scroll
            },
          };
        },
        "arrowup": (e) => {
          return {
            name: "arrow_up_to_open",
            intent: "read",
            allowed: () => {
              requestOpen(e);
              e.preventDefault(); // prevent container scroll
            },
          };
        },
        "space": (e) => {
          return {
            name: "space_to_open",
            intent: "read",
            allowed: () => {
              requestOpen(e);
              e.preventDefault(); // prevent scroll
            },
          };
        },
        "enter": (e) => {
          if (isWithinPickerContent(e.target)) {
            // Enter within popup should not try to re-open it
            // (enter within input would close popup and this one would try to re-open it)
            return null;
          }
          return {
            name: "enter_to_open",
            intent: "read",
            allowed: () => {
              requestOpen(e);
              e.preventDefault(); // prevent form submission
            },
          };
        },
        "escape": (e) => {
          if (!openController.opened) {
            return null;
          }
          return {
            name: "escape_to_cancel",
            intent: "close",
            allowed: () => {
              // Read with escapeEffect by the controller (see above).
              requestClose(e, { isCancel: true });
              e.preventDefault(); // prevent browser from closing the dialog (if any)
            },
          };
        },
      });

      // Opening on the press mimics the native select, and it is only right
      // while nothing else disputes that press. A gesture declared on the same
      // picker (interactions={{ land, grab }}) makes the finger going down the
      // beginning of something that is not yet a choice — opening there would
      // both answer for the user and take the press from the gesture, which
      // could then never form. So the picker steps back and opens on the click,
      // which the browser only delivers if the press stayed a press (a gesture
      // swallows the click it leaves behind).
      // Opening on something else than the press: the hold, the right click.
      // Declared on the picker itself, as the caller would declare their own,
      // so it is read and arbitrated like any other gesture — a swipe on the
      // same card takes the press a hold would have taken — and gated like one:
      // a read-only picker refuses it where the finger is. The press is then
      // nobody's: a tap on the card opens nothing (see the two reactions
      // below), and the keyboard keeps its own ways in (the shortcuts above).
      const openOnList = Array.isArray(openOn) ? openOn : [openOn];
      const opensOnPress = openOnList.includes("press");
      // Read here, not in the press reaction below: a closure reading `props`
      // puts it in this component's context, which every closure created in a
      // render shares, so the close handlers of an opening would keep that
      // render's children alive until the close.
      const leavesFocusAtOpen = props.popupAutoFocus === false;
      // A press on the trigger of a picker a press opens is announced as it
      // starts, as a --navi-open button announces its own (see
      // announceOpeningPress in commands.js). Only a press that can open it: a
      // picker opened by a hold says nothing on a tap, nor does one refusing
      // to open (read-only with openWhileReadOnly={false}, busy). The
      // interactivity is asked alone, not the whole gate: a drag source
      // cancels the pointerdown, and the click that opens still comes.
      if (opensOnPress) {
        const onOpeningPointerDown = (pointerdownEvent) => {
          const pickerEl = ref.current;
          if (
            pointerdownEvent.button !== 0 ||
            openController.opened ||
            isWithinPickerContent(pointerdownEvent.target) ||
            !allowsInteraction(pickerEl, { intent: "read" })
          ) {
            return;
          }
          dispatchCustomEvent(pickerEl, "navi_open_press", {
            event: pointerdownEvent,
          });
        };
        pickerProps.onPointerDown = chainHandlers(
          props.onPointerDown,
          onOpeningPointerDown,
        );
      }
      let interactions = props.interactions;
      if (!opensOnPress) {
        interactions = { ...interactions };
        for (const type of openOnList) {
          interactions[type] = (e) => {
            requestOpen(e);
          };
        }
        pickerProps.interactions = interactions;
        pickerProps["data-open-on"] = openOnList.join(" ");
      }
      const interactionsDispute = interactionsDisputeThePress(interactions);

      Object.assign(pickerProps, {
        eventReactionDefinitions: {
          mouseDown: (e) => {
            if (isWithinPickerContent(e.target)) {
              return null;
            }
            if (openController.opened) {
              // Closing stays on the press even then: a gesture starting on an
              // open picker wants the popup out of the way, and there is no
              // choice being taken from anyone.
              pressAnsweredAtMouseDownRef.current = readPressCount();
              return {
                name: "mousedown to close picker",
                intent: "close",
                allowed: () => requestClose(e, { isCancel: true }),
              };
            }
            if (!opensOnPress) {
              return null;
            }
            // The same dispute, said by a box AROUND the picker rather than
            // by the picker itself: a page that travels between tabs under the
            // finger, a panel that swipes closed, a card carried out of a
            // list. Asked of the DOM here rather than of the props at render,
            // because that is where such a box says what it travels by — and
            // asked at every press, since what the picker sits in is not the
            // picker's to know at mount.
            if (
              interactionsDispute ||
              isPressDisputedByDrag(e.target) ||
              isPressDisputedByHold(ref.current)
            ) {
              if (mode === "popover" && leavesFocusAtOpen) {
                // It opens at the click: until then this press would give the
                // trigger the focus the popup is told to leave where it is.
                e.preventDefault();
              }
              return null;
            }
            pressAnsweredAtMouseDownRef.current = readPressCount();
            return {
              name: "mousedown to open picker",
              intent: "read",
              allowed: () => {
                debugFocus(
                  e,
                  `prevent browser giving focus to button (mousedown.preventDefault())`,
                );
                requestOpen(e);
                e.preventDefault(); // the focus is the popup's to take, or to leave where it is (popupAutoFocus={false})
              },
            };
          },
          click: (e) => {
            if (isWithinPickerContent(e.target)) {
              return null;
            }
            // One press, one answer: the press its mousedown answered is only
            // ending. Asked again, a refusal still on screen would read this
            // click as "got it" and take its explanation down before a frame
            // is drawn — under a finger the mousedown and the click arrive
            // together, after touchend (see reportInteractivity).
            if (
              e.detail !== 0 &&
              pressAnsweredAtMouseDownRef.current === readPressCount()
            ) {
              e.preventDefault();
              return null;
            }
            // Still open at the click of a later press: that press brought no
            // mousedown to close on (a drag source cancelled its pointerdown),
            // so it closes here, as it opens here in that case. A mousedown
            // that came has closed it already; the press that opened it is
            // only ending.
            if (
              openController.opened &&
              !openedDuringThisPress(openController)
            ) {
              return {
                name: "click to close picker",
                intent: "close",
                prevented: () => {
                  e.preventDefault();
                },
                allowed: () => {
                  requestClose(e, { isCancel: true });
                  e.preventDefault();
                },
              };
            }
            if (!opensOnPress) {
              // Neither the tap, nor the click a hold leaves behind: the press
              // is not what opens this picker.
              return null;
            }
            // When a label is clicked it transfers focus to the select
            // in that case we want to open it (otherwise we have already opened on mousedown interaction)
            // And when a gesture disputes the press (see the two disputes
            // above), this is where the picker opens for real.
            return {
              name:
                e.detail === 0
                  ? "click (keyboard or progammatic) to open picker"
                  : "click to open picker",
              intent: "read",
              prevented: () => {
                e.preventDefault();
              },
              allowed: () => {
                requestOpen(e);
                e.preventDefault();
              },
            };
          },
          keyDown: (e) => {
            // Pressed in a popup this picker holds: the key is that popup's, and
            // `false` keeps it from the default reaction too, which would refuse
            // it on a read-only picker and take a Space from the button it was
            // pressed on.
            if (isPressOnLayerOver(e.target, e.currentTarget)) {
              return false;
            }
            // A shortcut that applies has been through the gate already, under
            // its own name and intent: the key is answered. Handed back as the
            // reaction, its boolean would be asked again, unnamed — as a write,
            // which a held picker refuses. `false` rather than null: null lets
            // the default reaction answer the same key a second time.
            const answered = onKeyDownShortcuts(e);
            if (answered === null || answered === undefined) {
              return null;
            }
            return false;
          },
        },
      });
    }
  }

  return renderPickerContentInsidePopup(
    { ...pickerProps, mode },
    popupBuiltReason,
    popupStandInProps,
  );
};

const noop = () => {};

// Whether something reads a picker's value before its popup has opened, as
// far as the picker sees from its own props: the drawing navi renders for it
// (its own, or the typed one PickerTypeResolver installs — `ui` is still unset
// here), one of navi's Picker.UI.*, a component handed `value`, the clear
// cross, a form submitting it by name, a group it answers to. A headless
// picker draws nothing, and an element `ui` is the caller's: it reads through
// usePickerContext, which asks for the value then.
const isPickerValueReadAtMount = (props, answersToGroup) => {
  if (props.name !== undefined || answersToGroup) {
    return true;
  }
  if (props.variant === "headless") {
    return false;
  }
  if (props.clearable) {
    return true;
  }
  const { ui } = props;
  return ui === undefined || typeof ui === "function" || pickerUIIsNaviOwn(ui);
};

// A hold declared on something AROUND the picker (a card opened by
// `openOn="longpress"`, holding this one in its drawing): the finger going
// down may be the start of that hold, so this picker opens on the click — which
// the hold, if it completes, swallows — rather than on the press. The picker's
// own hold (its `openOn`) is not "around" it, and has already stepped back.
const isPressDisputedByHold = (pickerEl) =>
  Boolean(pickerEl?.parentElement?.closest(`[${LONGPRESS_ATTRIBUTE}]`));

// The <label>s naming a picker's trigger, by id. Read off the document: it is
// the one place a label[for] and its control meet (navi's own Label carries an
// id for this). A label wrapping the picker is left out — it holds the trigger
// and the popup with it, and the popup would be named after its own content.
const getTriggerLabelIds = (pickerEl) => {
  const labels = pickerEl && getPickerInput(pickerEl)?.labels;
  if (!labels) {
    return undefined;
  }
  const ids = [];
  for (const label of labels) {
    if (label.id && !label.contains(pickerEl)) {
      ids.push(label.id);
    }
  }
  return ids.length === 0 ? undefined : ids.join(" ");
};
// What reaches the picker without a gesture of one of its controls: its `value`
// (or signal) moving, a default moving under it, and what its popup's controls
// are placed on as they mount. Read along the chain, never off the event alone:
// a control in the popup carries its change up to the picker as an event of its
// own (see the facade in ui_state_controller.js), chained to what caused it —
// an app writing that control's bound signal included. Whether that write
// answers the person is not in the event (see actedSinceOpen).
const OUTSIDE_WRITE_TYPE_SET = new Set([
  "state_prop_change",
  "initial_state_push",
  "facade_child_mount_sync",
  "outside_value_follow",
]);
const isWrittenByTheOutside = (e) => {
  if (!e) {
    return false;
  }
  return Boolean(
    findEvent(e, (event) => OUTSIDE_WRITE_TYPE_SET.has(event.type)),
  );
};
// The popup echoes the trigger's corners (see the CSS above), right for a
// length and wrong for a shape: a round trigger's 50% read on a sheet of
// another size is an ellipse, and a pill's 999px a stadium. A shape leaves the
// popup on the corners every popup has.
const PILL_RADIUS_MIN_PX = 100;
const isBorderRadiusAShape = (borderRadius) => {
  if (typeof borderRadius === "number") {
    return borderRadius >= PILL_RADIUS_MIN_PX;
  }
  if (typeof borderRadius !== "string") {
    return false;
  }
  const radius = borderRadius.trim();
  if (radius.endsWith("%")) {
    return true;
  }
  return radius.endsWith("px") && parseFloat(radius) >= PILL_RADIUS_MIN_PX;
};
const getPickerInputUIState = (pickerEl) => {
  const pickerInput = getPickerInput(pickerEl);
  return getUIStateFromElement(pickerInput);
};

// What the trigger is told and what its popup is given, split out of the
// picker's props — called from PickerCustom's body: a step of its own would be
// one more component per picker, at every render, for a split of props.
const renderPickerContentInsidePopup = (
  props,
  popupBuiltReason,
  popupStandInProps,
) => {
  const {
    popupProps,
    children,
    mode,
    pointerLock,
    scrollCapture,
    // No default here: Popover's own `focusCapture` is inactive by default,
    // and a popover-mode picker traps the focus only when asked to.
    focusCapture,
    // Popup documents its own `layer` as forwarded as-is to Dialog/Popover,
    // but popupProps is built explicitly here, so it only travels if named.
    // "popupLayer" rather than "layer": the picker itself is not the popup.
    popupLayer,
    // Same reason: `autoFocus` on the picker is about its trigger.
    popupAutoFocus,
    // Same reason: a `data-testid` on the picker names the trigger (see
    // docs/testid.md) — this one names the popup.
    popupTestId,
    // Same again for the accessible name: aria-label/aria-labelledby on the
    // picker name the trigger (see control_context.js), these the popup.
    popupAriaLabel,
    popupAriaLabelledBy,
    popupAriaDescribedBy,
    positionArea,
    popoverMode = "nearby",
    popoverSpacing = popoverMode === "nearby" ? 5 : 0,
    marginWithContainer,
    closeOnFocusOut = false,
    // Clicking outside the popup closes it and COMMITS by default (fires the
    // action if the value changed) — Escape still cancels. Pass "cancel" to make
    // clicking outside revert instead, or "capture" to keep it open.
    pressOutside = "close",
    // Named/forwarded rather than left in ...rest: rest goes to the picker
    // element itself, not the popup, and these belong to the popup.
    dragEffect,
    closeByDrag,
    backdrop,
    backdropVariant,
    backdropColor,
    backdropFilter,
    themeColor,
    dialogExpand,
    dialogExpandX,
    dialogExpandY,
    // Named like the Dialog prop it forwards, not prefixed like dialogExpand*
    // above: those exist because "expand" already means something on the picker
    // itself, and this one does not. Popover ignores it, same as Dialog ignores
    // marginWithAnchor.
    dockedOnSmallTouchScreen,
    keyboardInBottomSheet,
    // Same again: the dialog takes the trigger's box as a floor (Dialog's own
    // `sizeFromAnchor`) and, unless a dialogMaxWidth says otherwise, as a
    // ceiling (see maxWidth below) — what keeps a card its own width once
    // lifted.
    dialogSizeFromAnchor,
    // The caller's word on the popup's own box. Written on the popup element,
    // where Popover/Dialog map them to their own vars, rather than as vars on
    // the picker: a var on the picker inherits into everything the popup
    // holds, and the pickers in there would read it as their own.
    popupBackgroundColor,
    popupBorderRadius,
    popupBoxShadow,
    popoverMaxHeight,
    dialogBorderWidth,
    dialogMinWidth,
    dialogMinHeight,
    dialogMaxWidth,
    dialogMaxHeight,
    // The popover is at least as wide as the trigger. True when the CONTENT
    // should size it (a Wheel) instead of being stretched to the trigger.
    popupWidthFitContent,
    animation,
    lift,
    liftAnchor,
    animationDuration,
    // mode="callout": what the callout says about what it holds, and paints
    // in its border and icon — "none" for a plain tooltip (see the callout
    // defaults in renderPickerCustomOrNative). And whether it wears a cross: without
    // one it still closes on Escape, a click outside, or a --navi-close of the
    // content's own.
    calloutStatus,
    calloutIcon,
    calloutCloseButton,
    calloutCloseByScroll,
    ...rest
  } = props;
  const isPopover = mode === "popover";
  const isCallout = mode === "callout";
  // The trigger's name, in the order the browser reads it, for the popup to
  // take when neither the caller nor a <Popup.Title> names it: "Report this
  // book" is a fair name for the sheet it opens, "Start date" for a calendar.
  let openerAriaLabelledBy =
    rest["aria-labelledby"] ?? getPickerHostLabelId(props.id, props);
  let openerAriaLabel;
  if (openerAriaLabelledBy === undefined) {
    openerAriaLabel = rest["aria-label"];
    // Read only while open: the labels are a question for the document, and
    // a closed popup has nobody to announce it.
    if (openerAriaLabel === undefined && rest["aria-expanded"]) {
      openerAriaLabelledBy = getTriggerLabelIds(props.ref.current);
    }
  }

  let popup;
  if (isCallout) {
    popup = (
      <PickerCalloutPopup
        {...popupProps}
        pickerRef={props.ref}
        testId={popupTestId}
        status={calloutStatus}
        icon={calloutIcon}
        closeButton={calloutCloseButton}
        closeByScroll={calloutCloseByScroll}
        // Left unsaid, the callout's own default: no backdrop. It dims
        // nothing, so the page looks as pressable as it did before.
        backdrop={backdrop}
        pressOutside={pressOutside}
      >
        <PopupModeContext.Provider value={mode}>
          {/* A callout is read as its message: a title in there names
              nothing, and certainly not a popup around the picker. */}
          <PopupTitleContext.Provider value={null}>
            {children}
          </PopupTitleContext.Provider>
        </PopupModeContext.Provider>
      </PickerCalloutPopup>
    );
  } else if (popupBuiltReason === null) {
    // One bare <dialog> carrying what reaches a closed popup: the id the
    // trigger's aria-controls and a `commandfor` name, its test id, and the
    // requests the trigger forwards to it. The picker renders it in place of
    // everything it wraps its popup in (see PickerButton): nothing in there
    // has a reader until the popup is built.
    popup = (
      <dialog
        {...popupStandInProps}
        id={popupProps.id}
        data-testid={popupTestId}
        // navi's own events, heard through preact's on* props
        // eslint-disable-next-line react/no-unknown-property
        onnavi_request_open={popupProps.onnavi_request_open}
        // eslint-disable-next-line react/no-unknown-property
        onnavi_request_close={popupProps.onnavi_request_close}
        // eslint-disable-next-line react/no-unknown-property
        onnavi_request_confirm={popupProps.onnavi_request_confirm}
        // eslint-disable-next-line react/no-unknown-property
        onnavi_open_press={popupProps.onnavi_open_press}
      />
    );
  } else {
    popup = (
      <Popup
        {...popupProps}
        // Built by a warm: the content comes with it, and stays, as a
        // "from-first-open" content does once built.
        mount={popupBuiltReason === "warm" ? "always" : popupProps.mount}
        data-testid={popupTestId}
        // What the trigger's aria-haspopup announces; a <dialog> says it
        // for itself.
        role={isPopover ? "dialog" : undefined}
        aria-label={popupAriaLabel}
        aria-labelledby={popupAriaLabelledBy}
        aria-describedby={popupAriaDescribedBy}
        openerAriaLabel={openerAriaLabel}
        openerAriaLabelledBy={openerAriaLabelledBy}
        // What the CSS above keys on: this picker's own popup, and no other
        // popup below the picker.
        data-picker-popup=""
        backgroundColor={popupBackgroundColor}
        borderRadius={
          popupBorderRadius === undefined &&
          isBorderRadiusAShape(props.borderRadius)
            ? "var(--navi-popup-border-radius)"
            : popupBorderRadius
        }
        boxShadow={popupBoxShadow}
        borderWidth={isPopover ? undefined : dialogBorderWidth}
        minWidth={
          isPopover
            ? popupWidthFitContent
              ? undefined
              : "var(--anchor-width, 0px)"
            : dialogMinWidth
        }
        minHeight={isPopover ? undefined : dialogMinHeight}
        // As wide as the trigger under dialogSizeFromAnchor: Dialog's own
        // sizeFromAnchor is a floor, this is the ceiling. A dialogMaxWidth of
        // the caller's still wins.
        maxWidth={
          isPopover
            ? undefined
            : dialogMaxWidth === undefined && dialogSizeFromAnchor
              ? "var(--anchor-width)"
              : dialogMaxWidth
        }
        maxHeight={isPopover ? popoverMaxHeight : dialogMaxHeight}
        mode={mode}
        layer={popupLayer}
        autoFocus={popupAutoFocus}
        animation={animation}
        animationDuration={animationDuration}
        positionArea={
          isPopover
            ? (positionArea ??
              (popoverMode === "nearby" ? "bottom-start" : "inset(top-left)"))
            : positionArea
        }
        marginWithAnchor={isPopover ? popoverSpacing : undefined}
        marginWithContainer={
          marginWithContainer === undefined && isPopover
            ? popoverSpacing
            : marginWithContainer
        }
        scrollCapture={scrollCapture}
        pressOutside={pointerLock ? "capture" : pressOutside}
        dragEffect={dragEffect}
        closeByDrag={closeByDrag}
        backdrop={backdrop}
        backdropVariant={backdropVariant}
        backdropColor={backdropColor}
        backdropFilter={backdropFilter}
        themeColor={themeColor}
        focusCapture={isPopover ? focusCapture : undefined}
        expand={isPopover ? undefined : dialogExpand}
        expandX={isPopover ? undefined : dialogExpandX}
        expandY={isPopover ? undefined : dialogExpandY}
        dockedOnSmallTouchScreen={
          isPopover ? undefined : dockedOnSmallTouchScreen
        }
        keyboardInBottomSheet={isPopover ? undefined : keyboardInBottomSheet}
        sizeFromAnchor={isPopover ? undefined : dialogSizeFromAnchor}
        // A popover lifts on its close only (animation={{ open, close:
        // "lifting" }}), which is all these two are read for there.
        lift={lift}
        liftAnchor={liftAnchor}
      >
        {/* Let the popup content branch on the mode via usePopupMode(). */}
        <PopupModeContext.Provider value={mode}>
          {children}
        </PopupModeContext.Provider>
      </Popup>
    );
  }

  return renderPickerType({
    // A dialog in either mode: what a picker opens is content of the
    // caller's, never a listbox (a selectable List is a group of radios or
    // checkboxes). The popover says so with its role, below.
    "aria-haspopup": "dialog",
    "navi-popover-mode": isPopover ? popoverMode : undefined,
    ...rest,
    // On popupProps already (see the picker's popup assembly); they mean
    // nothing to the picker element.
    "mount": undefined,
    "onFocusOut": (e) => {
      if (!isPopover || !closeOnFocusOut) {
        return;
      }
      // Close when focus leaves the select entirely (not just moving between internal elements).
      // relatedTarget is the element receiving focus; if it's inside the select or the popup, keep open.
      const relatedTarget = e.relatedTarget;
      const pickerEl = props.ref.current;
      const popupEl = popupProps.ref.current;
      const focusStaysInside =
        (pickerEl && pickerEl.contains(relatedTarget)) ||
        (popupEl && popupEl.contains(relatedTarget));
      if (focusStaysInside) {
        return;
      }
      dispatchRequestInteraction(pickerEl, {
        event: e,
        name: "blur",
        category: "interaction",
        allowed: () => {
          popupProps.openController.requestClose(e, { isCancel: true });
        },
      });
    },
    "children": popup,
    // Read by PickerButton, which renders the stand-in alone.
    "popupStandsIn": popupBuiltReason === null && !isCallout,
  });
};

// One token per picker rather than per instance: a callout manager belongs to
// one control, so the key only has to be distinct from the other reasons that
// control may have to show a callout (a failing constraint, a busy refusal, its
// `error` prop). Those keep working on top of this one: opened while the
// content is up they take the callout over, and give it back when they go.
const PICKER_CALLOUT_CONTENT_TOKEN = createOpenToken();

/**
 * The popup of a `mode="callout"` picker: the picker's own callout — the one
 * its constraints speak in — showing the picker's children instead of a
 * message. A speech bubble on the trigger, for a tooltip that opens on a press.
 *
 * Wired the way Popover and Dialog are, through `openController.openEffect`:
 * opening adds a token to the picker's callout manager, whose cleanup removes
 * it. The callout has ways out of its own (its cross, a click outside, Escape,
 * focus leaving the picker) and says so through the token's `onClose`, which
 * closes the controller for real — the popup is already gone, there is no
 * choice left to offer `requestClose`.
 *
 * The content is rendered into an element this component owns, handed to the
 * callout as its message (a Node, appended as-is) and taken back when the
 * callout closes. Between two opens it is docked, hidden, in the span below:
 * in the document the whole time once built, so what it holds survives a
 * close, and what it measures of itself at mount (a computed color, a
 * light-dark() pair) resolves against a real ancestry. An element with no
 * document has no computed style, and a badge reading its own background
 * there would see nothing at all. When it is built is the popup's own `mount`
 * rule (see popup_content_mount.js) — the first open, for a callout. The
 * element carries data-picker-content: the callout is appended inside the
 * picker root, and a press in there must read as inside the popup, not on the
 * trigger.
 */
const PickerCalloutPopup = ({
  ref,
  id,
  anchor,
  openController,
  pickerRef,
  testId,
  status,
  icon,
  closeButton,
  closeByScroll,
  backdrop,
  pressOutside,
  onnavi_request_open,
  onnavi_request_close,
  onnavi_request_confirm,
  onnavi_open_press,
  mount,
  children: childrenProp,
}) => {
  const hostRef = useRef(null);
  // The dock is what the content finds as its openable ancestor (the
  // aria-expanded below), which is what the mount marks as being built for
  // its own opening.
  const contentMounted = usePopupContentMount(openController, ref, {
    mount,
    anchor,
  });
  const children = contentMounted ? (
    <PopupValueContext.Provider value={openController.popupValueSignal}>
      {childrenProp}
    </PopupValueContext.Provider>
  ) : null;
  // Inside a <PopupGroup> the wall is the group's (see popup_group.jsx): it
  // decides what a press outside the callout does, and the callout spends and
  // closes on none of its own.
  const popupGroup = useContext(PopupGroupContext);
  useLayoutEffect(() => {
    if (!popupGroup) {
      return undefined;
    }
    return popupGroup.register(openController);
  }, [popupGroup, openController]);
  // Reassigned on every render, like Popover's own, so it closes over the
  // latest props.
  openController.getElement = () => pickerRef.current;
  openController.openEffect = (openEvent) => {
    const pickerEl = pickerRef.current;
    const host = hostRef.current;
    // Where the content sits while the callout is closed (the span below);
    // the callout takes the element out of it and the cleanup puts it back.
    const dock = host.parentNode;
    const calloutManager =
      getPickerInput(pickerEl).__uiStateController__.rules.callout;
    // Only an anchor the caller named: left unsaid, the manager anchors on the
    // picker's own input — which is where the data-callout-* attributes a
    // caller puts on the picker land, and where the callout reads them.
    const anchorElement =
      anchor === pickerRef
        ? undefined
        : anchor && "current" in anchor
          ? anchor.current
          : anchor;
    // First, so the group already stands where it stands in the top layer
    // when the callout reads its anchor and shows itself above it.
    popupGroup?.engage({
      openController,
      // Drawn by the manager below, once the group stands.
      get popupElement() {
        return calloutManager.callout.element;
      },
      // What a data-navi-popup-inside names this popup by (aria-controls
      // names it too): the dock, not the callout drawn for it.
      popupId: id,
      pressOutside,
      event: openEvent,
      // A callout never holds the page still: a scroll is its own
      // closeByScroll's to answer.
      pageScrolls: true,
    });
    calloutManager.addOpenToken(PICKER_CALLOUT_CONTENT_TOKEN, {
      message: host,
      // The popup a `popupTestId` names is this callout: it is the surface the
      // picker opens, drawn by navi, so it is the one thing the caller cannot
      // name from its own children.
      testId,
      // "none" is the picker's word for it; the callout's is no status at all.
      status: status === "none" ? undefined : status,
      icon,
      closeButton,
      closeByScroll,
      backdrop: popupGroup ? false : backdrop,
      closeByPressOutside: popupGroup ? false : undefined,
      // Inside the group whatever it points at: what is not a descendant of
      // an engaged group is inert, a bubble drawn there included.
      containerElement: popupGroup ? pickerEl : undefined,
      anchorElement,
      // The request, chained to the press that made it: the callout reads the
      // mousedown off it to wait for the release before listening for a click
      // outside — the same gesture's own click would close it otherwise.
      event: openEvent,
      // Not skipped: the callout moves the focus into the picker when it is
      // elsewhere, which is what lets Escape find the callout right away.
      skipFocus: false,
      // An Escape the callout answered itself (the focus in the bubble) is
      // the picker's Escape (see escapeEffect in open_controller.js).
      onClose: ({ event, reason }) => {
        openController.close(event, { isCancel: reason === "escape_key" });
      },
    });
    // A --navi-confirm said inside the callout is aimed at the callout (its
    // aria-expanded), not at the element the picker listens on: carried over,
    // for a confirm picker whose question is a speech bubble.
    const calloutElement = calloutManager.callout.element;
    const forwardConfirm = (e) => {
      onnavi_request_confirm?.(e);
    };
    calloutElement.addEventListener("navi_request_confirm", forwardConfirm);
    // Said once the content is in the shown callout: what the content defers
    // until it is displayed (useDisplayedLayoutEffect, watching this attribute)
    // then measures it where it is drawn. Same call stack as the open, like
    // Popover's own — see observeAncestorOpenState in @jsenv/dom.
    dock.setAttribute("aria-expanded", "true");
    return (closeEvent) => {
      calloutElement.removeEventListener(
        "navi_request_confirm",
        forwardConfirm,
      );
      if (!findEvent(closeEvent, UNMOUNT_EVENT_TYPE)) {
        // Before the content goes back to the dock: a group engaged in there
        // would leave the top layer with it, its arbiter still listening.
        closePopupGroupsInside(calloutElement, closeEvent);
      }
      calloutManager.removeOpenToken(PICKER_CALLOUT_CONTENT_TOKEN, closeEvent);
      dock.appendChild(host);
      dock.setAttribute("aria-expanded", "false");
      popupGroup?.release(openController, closeEvent);
    };
  };

  return (
    // What the picker addresses (aria-controls, the request events it
    // forwards); the callout itself lives where the callout manager puts it.
    // aria-expanded here, on the dock rather than on the content element: the
    // openable ancestor the content finds at mount (the only time it looks),
    // and one that is no ancestor of the content once the callout holds it —
    // so a --navi-close said in there still resolves to the callout element,
    // the closest [aria-expanded] from the button. The open effect keeps it
    // current; preact leaves it alone, the prop never changes.
    <Box
      as="span"
      ref={ref}
      id={id}
      className="navi_picker_callout_dock"
      aria-expanded="false"
      style={{ display: "contents" }}
      onnavi_request_open={onnavi_request_open}
      onnavi_request_close={onnavi_request_close}
      onnavi_request_confirm={onnavi_request_confirm}
      onnavi_open_press={onnavi_open_press}
    >
      {/* A child of the span in the tree, and moved out of it by hand while
          the callout shows it: preact places a matched child again only when
          its siblings reorder, and this one has none. */}
      <div ref={hostRef} data-picker-content="">
        {/* A popup opened from inside the callout is in front of it, not a
            peer of it: the group stops here. */}
        {popupGroup ? (
          <PopupGroupContext.Provider value={null}>
            {children}
          </PopupGroupContext.Provider>
        ) : (
          children
        )}
      </div>
    </Box>
  );
};

// Under a finger the input is focused before the browser's picker is asked
// for: iOS presents a date/time input's picker as that input's own inputView,
// so what the tap focuses is what opens. showPicker() presents nothing there
// and throws nothing either, so the catch below cannot be what learns about
// it — and a synthetic click() does not focus a date input there.
// A departure from the coarse-pointer policy (see focus_transfer.js), argued
// here: the press asked for this input's picker, and the types whose focus
// would raise the on-screen keyboard instead are held readOnly already (see
// NON_MOBILE_KEYBOARD_TYPES in picker.jsx). No ring: nobody is about to type.
// Not with a mouse, where showPicker() presents the picker on its own: the
// keyboard stays where it was — a spin's middle, the button that sent the
// command — so one keeps going with the keys once the calendar closes, rather
// than on an input drawn behind (see the headless variant in picker.jsx).
// What the browser opens for a picker without a popup of navi's: its input,
// or — for a file, held as a JS value — the chooser beside it.
const findNativePicker = (pickerEl) => {
  return findFileChooser(pickerEl) || getPickerInput(pickerEl);
};
const findFileChooser = (pickerEl) => {
  return pickerEl.querySelector(".navi_picker_file_chooser");
};
const showNativePicker = (pickerInput, event) => {
  if (pickerInput.type === "file") {
    // WebKit presents nothing for a file input's showPicker() and throws
    // nothing, so the catch below never learns of it; a click, within the
    // press, opens the chooser in every engine.
    pickerInput.click();
    return;
  }
  if (findEvent(event, isTouchDrivenEvent)) {
    moveFocusTo(pickerInput, { focusVisible: false });
  }
  try {
    pickerInput.showPicker();
  } catch {
    pickerInput.click();
  }
};

// A `command` beside the picker's `action` is what the answer leads to (a menu
// around the picker closing): it runs once that action succeeded, never on a
// failure or an abort — a `<Button action command>`'s rule, which a change on
// the closed trigger follows too (see picker_closed_change.js). Aimed before
// the run: the answer may take the picker off the page, and a command resolved
// from a detached input finds nothing to aim at.
const startAnswer = (pickerEl, start, closeEvent) => {
  const inputEl = pickerEl ? getPickerInput(pickerEl) : null;
  const controller = inputEl?.__uiStateController__;
  const command = controller?.controlHostProps.command;
  if (!command || !controller.props.action) {
    start();
    return;
  }
  const runCommand = resolveNaviCommand(inputEl, command, closeEvent);
  const completion = watchActionCompletion(inputEl, start);
  if (runCommand) {
    runWhenActionSucceeded(completion, runCommand);
  }
};
