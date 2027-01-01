import {
  chainEvent,
  findEvent,
  getKeyboardEventDefaultAction,
  isPressDrivenClick,
  isTouchDrivenEvent,
} from "@jsenv/dom";
import { effect, signal as createSignal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

import { useDebugInteraction } from "@jsenv/navi/src/navi_debug.jsx";
import {
  carryByLinkNavigation,
  navBackTo,
  useNavState,
  whenBackLanded,
} from "../nav/browser_integration/browser_integration.js";
import { documentUrlSignal } from "../nav/browser_integration/document_url_signal.js";
import {
  isRenderingPageChange,
  isRenderingShownByBrowser,
} from "../nav/page_change.js";
import { addressOfStateWrite, preloadState } from "../nav/route.js";
import {
  warnSignalAsState,
  warnSignalCollision,
} from "../control/control_value.js";
import {
  giveFocusBackAfterCommit,
  prepareFocusTransfer,
  markAutofocusRestoreOnClose,
  moveFocusTo,
} from "../utils/focus/focus_transfer.js";
import { isEditableTarget } from "@jsenv/navi/src/box/pseudo_styles.js";
import { useStableCallback } from "../utils/use_stable_callback.js";
import { takePopupAsk } from "./popup_ask_chain.js";

/*
 * How many presses the page has seen, and which one a popup opened during.
 *
 * A popup dismisses itself on a `mousedown` outside, and the release of a TOUCH
 * ends with mouse events too: a tap synthesizes `mousedown`, `mouseup` and
 * `click` after `touchend`, at the place the finger left. For a popup opened by
 * that same press — a menu under a held finger, which is what a long press is
 * for — the backdrop did not exist when the finger landed and does exist when it
 * leaves, so it is handed a press it never saw begin and reads it as somebody
 * dismissing it. The popup closes on the release of the press that opened it.
 *
 * What tells them apart is not the device and not the clock: it is whether
 * ANOTHER press has begun since the popup opened. So presses are counted — a
 * pointerdown is a press — and a popup remembers the count it opened at. Equal
 * counts mean no hand has been put down since, and the mouse events arriving are
 * the tail of the press that opened it. A compatibility mouse event never brings
 * a `pointerdown` of its own (the pointer events for that finger were fired when
 * it landed), which is exactly what makes the count stand still through it.
 *
 * Read at module scope, in capture, so it is true before any handler asks.
 */
let pressCount = 0;
document.addEventListener(
  "pointerdown",
  () => {
    pressCount++;
  },
  { capture: true },
);

/**
 * Whether the popup was opened by the press whose mouse events are landing now
 * — the one thing that must not dismiss it (see above).
 *
 * Asked by every path that dismisses on an outside press: the backdrop of both
 * renderers, the document-level listener a native dialog uses, and the outside
 * regions a caller declares inside its own box.
 */
export const openedDuringThisPress = (openController) =>
  openController.pressCountAtOpen === pressCount;

/**
 * Which press the events landing now belong to: the pointerdown, mousedown and
 * click of one press read the same count, a tap's compatibility events
 * included (see above). A click the keyboard makes brings no pointerdown, so it
 * reads the count of the last press: tell it apart by `event.detail === 0`.
 */
export const readPressCount = () => pressCount;

// How long a popup waits before handing the focus to a field, when giving it
// is what raises the on-screen keyboard.
//
// The focus is normally given as early as possible. But a popup places itself
// against the viewport, and on a phone the keyboard takes a third of that
// viewport away the moment a field receives focus — so the two landing in the
// same tick means the popup is still arriving when the room under it changes,
// and it re-places itself mid-entrance. Waiting lets it settle first, and the
// keyboard then shrinks a box that has stopped moving.
//
// Long enough to outlast an entrance transition rather than merely reaching
// the next frame: what has to be over is the popup MOVING, not one paint of
// it.
const FOCUS_DELAY_ON_KEYBOARD_MS = 250;

/**
 * Owns open/close decision-making for a popup (Dialog or Popover): guards
 * against duplicate requests and notifies the popup owner's own reactions.
 *
 * `controller.openEffect` is implemented by the controlled element (Dialog or
 * Popover), reassigned on every render so it always closes over the latest
 * props (scrollCapture, anchor, etc.). It performs whatever DOM side effects
 * are needed to make the element actually open (`showModal()`/`showPopover()`,
 * focus transfer, positioning, traps...) and returns its cleanup —
 * the matching side effects to sync back to closed (`close()`/
 * `hidePopover()`, releasing traps...). That cleanup is kept private to the
 * controller (not exposed as a property) and invoked when the popup actually
 * closes, however that happens.
 *
 * `controller.getElement` is assigned alongside it and answers with the
 * element that effect acts on, so a mount-time open can tell whether there is
 * anything in the document to open yet (see useOpenPropsEffectOnOpenController).
 *
 * Dialog/Popover also call `openController.requestClose(e, { isCancel })` for
 * their own internal triggers (backdrop click, Escape).
 *
 * `openHandler` is the popup owner's own business logic, passed once to
 * `createOpenController`. Its return value is
 * `{ onRequestClose, onClose, onClosed }`,
 * in the spirit of CloseWatcher
 * (https://developer.mozilla.org/en-US/docs/Web/API/CloseWatcher) but with
 * clearer naming than its cancel/close pair:
 * - `onRequestClose(e)`: about to close — call `e.preventDefault()` to stay
 *   open. Validation lives here.
 * - `onClose(e)`: actually closing, not preventable — final reactions live here.
 * - `onClosed(e)`: closed, the open state written where it is held, and a back
 *   that write asked for landed — what the close leads to starts here. A
 *   navigation made from here stacks on an entry that says the popup is
 *   closed. Made sooner, it would carry the popup open onto the new entry and
 *   leave the entry behind holding it open, for a back to find.
 *
 * The controller exposes matching action methods:
 * - `open()`: requests opening — calls the caller's `onOpen` (see below), then
 *   `mountContent`/`openEffect`, then `openHandler`.
 * - `requestClose()`: requests closing — calls `onRequestClose` then `onClose`
 *   and `onClosed`, stopping after the first if denied. The popup may choose
 *   to stay open, which is what a `false` return says (`true`: closed, or
 *   closed already).
 * - `close()`: closes for real — calls `onClose` and `onClosed`, skipping
 *   `onRequestClose` entirely. Used when there really is no choice (e.g. the
 *   popup unmounting).
 */
export const createOpenController = (
  openHandler,
  { debugInteraction } = {},
) => {
  let closeHandlers = null; // { onRequestClose, onClose, onClosed } returned by openHandler
  let openingInHand = null; // the opening not told yet (see open(), untilLanded)
  let openEffectCleanup = null; // function returned by openEffect, undoes its DOM side effects
  let focusedAtClose = null; // what held the focus when the close was decided, see performClose
  let pendingAsk = null; // the askPopup() this opening answers, see popup_ask.js

  // Set true while we're waiting to see whether the click that follows a
  // press-close will land back on whatever would reopen us — see
  // armSuppressNextOpenRequest below.
  let suppressNextOpenRequest = false;
  let disarmSuppressNextOpenRequest = null;
  // The press a press-close came from, for as long as that press lasts (see
  // open() for what it is read for).
  let pressCountAtPressClose = null;
  let releaseThisPress = null;
  const holdReopenForThisPress = (closeEvent) => {
    releaseThisPress?.();
    pressCountAtPressClose = pressCount;
    let timeout = null;
    const release = () => {
      clearTimeout(timeout);
      document.removeEventListener("click", onPressEnd, { capture: true });
      document.removeEventListener("pointercancel", onPressEnd, {
        capture: true,
      });
      document.removeEventListener("pointerdown", release, { capture: true });
      pressCountAtPressClose = null;
      releaseThisPress = null;
    };
    // Once the task the press ends in is over: every reaction to the closing
    // press is synchronous to it, while an open asked for later — a command a
    // button runs once its action resolves — is somebody asking again.
    const onPressEnd = () => {
      document.removeEventListener("click", onPressEnd, { capture: true });
      document.removeEventListener("pointercancel", onPressEnd, {
        capture: true,
      });
      timeout = setTimeout(release);
    };
    if (findEvent(closeEvent, "click")) {
      // Closed by the press's own click: a listener added during its dispatch
      // would only hear the next one.
      timeout = setTimeout(release);
    } else {
      document.addEventListener("click", onPressEnd, { capture: true });
      document.addEventListener("pointercancel", onPressEnd, {
        capture: true,
      });
    }
    // A press whose click was swallowed (a gesture) ends with the next one.
    document.addEventListener("pointerdown", release, { capture: true });
    releaseThisPress = release;
  };

  // When the popup closes because of a press (clicking the backdrop, or a
  // press outside a popup with no backdrop), the browser still dispatches the
  // matching "click" afterward. If that click lands back on the element that
  // triggers open() (e.g. the picker button), it would immediately reopen the
  // popup. We cannot preventDefault/stopPropagation the press to stop that —
  // the browser dispatches the click regardless.
  //
  // Instead: arm a capture-phase "click" listener on document. Capture fires
  // before the click reaches its target, so by the time any bubble-phase
  // click handler (e.g. the trigger button's onClick, which calls
  // controller.open()) runs, `suppressNextOpenRequest` is already true and
  // open() ignores the request — no need to know *which* element triggers
  // it. A bubble-phase listener (runs after everything else, once the click
  // reaches document) clears the flag if nothing consumed it, meaning this
  // click never resulted in an open() call. A timeout is a last-resort safety
  // net in case the click never reaches document at all (e.g. some ancestor
  // called stopPropagation()) — a *task*, never a microtask: a microtask
  // checkpoint runs between two listeners of the same trusted event dispatch,
  // so it would clear the flag before the bubble-phase handler this is meant
  // to block ever runs, which is precisely the case it exists for.
  //
  // And it lasts one press, which is what the next press lifts it for: a press
  // only SOMETIMES ends in a click. One that became a gesture has its click
  // suppressed on purpose (suppressClickAfterGesture in @jsenv/dom), and a
  // refused drag ends the same way — so an arming that waits for a click alone
  // waits forever, and the first real click after it, a new press seconds
  // later on anything at all, is the one ignored. A click is always preceded
  // by a press, so an arming that does not outlive one press can never reach
  // the click of another: the same rule click_suppression.js lifts its own
  // suppression by, and lifted here at the press rather than at its release
  // for the same reason it gives — the click comes AFTER the pointerup that
  // ends the press, so releasing there would let go one event too early.
  //
  // The arming press's own pointerdown is already dispatched by the time any
  // of this runs (a popup with no backdrop closes during that pointerdown; a
  // backdrop closes on the mousedown that follows it), so this listener only
  // ever hears a genuinely new press.
  const armSuppressNextOpenRequest = () => {
    disarmSuppressNextOpenRequest?.();
    let safetyTimeout = null;
    const disarm = () => {
      disarmSuppressNextOpenRequest = null;
      clearTimeout(safetyTimeout);
      document.removeEventListener("click", onCaptureClick, {
        capture: true,
      });
      document.removeEventListener("click", onBubbleClick);
      document.removeEventListener("pointerdown", onNextPress, {
        capture: true,
      });
      suppressNextOpenRequest = false;
    };
    const onCaptureClick = (clickEvent) => {
      if (!isPressDrivenClick(clickEvent)) {
        // A click nothing pressed for — Tab to the trigger, then Enter — is not
        // the one this press owes, and ignoring the open request behind it
        // would cost a keyboard user their activation. Left armed: the press's
        // own click may still be coming, and the next press lifts it either
        // way.
        return;
      }
      document.removeEventListener("click", onCaptureClick, {
        capture: true,
      });
      suppressNextOpenRequest = true;
      document.addEventListener("click", onBubbleClick);
      safetyTimeout = setTimeout(() => {
        suppressNextOpenRequest = false;
      });
    };
    const onBubbleClick = () => {
      disarm();
    };
    const onNextPress = () => {
      disarm();
    };
    disarmSuppressNextOpenRequest = disarm;
    document.addEventListener("click", onCaptureClick, { capture: true });
    document.addEventListener("pointerdown", onNextPress, { capture: true });
  };

  // The DOM change a popup asked to have photographed (see
  // controller.transitionChange), waiting for the browser to take the picture
  // of the state being left. Anything the controller is asked to do meanwhile
  // happens after it: the change is run on the spot, and the transition holding
  // it finds nothing left to do.
  let changeAwaitingTransition = null;
  const flushChangeAwaitingTransition = () => {
    const change = changeAwaitingTransition;
    if (!change) {
      return;
    }
    changeAwaitingTransition = null;
    change();
  };
  const runChange = (change, { opened, event }) => {
    // What the controller answers about itself is the decision, written before
    // the change runs, whatever runs it. Whoever asks meanwhile reads it: the
    // render an opening forces (onOpen, mountContent) reads the open state
    // the caller holds, and an onOpen writing the popup's own `signal` has
    // useOpenPropsEffectOnOpenController asking for this very opening — a
    // second one, nested in the first, if `opened` still said closed.
    controller.opened = opened;
    const applyChange = () => {
      // Recorded with the change itself: what the DOM shows is what a render
      // landing between the ask and the picture must draw (see `openedInDom`).
      // An opening records it inside the change, once its content is built
      // (see open() below).
      if (!opened) {
        controller.openedInDom = false;
      }
      change();
    };
    const { transitionChange } = controller;
    if (!transitionChange) {
      applyChange();
      return;
    }
    // A request arriving before the change lands runs it first rather than
    // reading a DOM that disagrees.
    changeAwaitingTransition = applyChange;
    transitionChange(
      () => {
        if (changeAwaitingTransition === applyChange) {
          flushChangeAwaitingTransition();
        }
      },
      { opened, event },
    );
  };

  const performClose = (closeEvent) => {
    // Read before any close effect touches the DOM: closing a native <dialog>
    // hands the focus back to whatever held it at showModal() time, so by the
    // time the close cleanup runs, the popup's content has already lost the
    // focus and could not be remembered for the next open.
    focusedAtClose = document.activeElement;

    // Here rather than in a close effect: it holds for a popup whose opening
    // moved no focus (autoFocus={false}), and a close effect may run a frame
    // later (see runChange), once the press has had its default.
    preventFocusByPress(closeEvent, debugInteraction);

    prevent_reopen: {
      // Either event means the same thing here — a press closed this popup and
      // its click is still to come. Two of them because a press whose
      // `pointerdown` was cancelled downstream (a drag source arbitrating it,
      // a control keeping the focus) never produces a `mousedown` at all, and
      // that is exactly the press a popup with no backdrop hears (see
      // armOutsidePressClose).
      const pressEvent =
        findEvent(closeEvent, "mousedown") ||
        findEvent(closeEvent, "pointerdown");
      if (pressEvent) {
        debugInteraction(
          closeEvent,
          `closed by ${pressEvent.type} -> ignore next click`,
        );
        armSuppressNextOpenRequest();
        holdReopenForThisPress(closeEvent);
        break prevent_reopen;
      }

      // The keyboard counterpart of the mousedown case above: a key press that
      // closes the popup and then goes on to activate the trigger, reopening it
      // on the spot. Space and Enter both get there, but not the same way and
      // not always — preventing the key unconditionally would eat presses that
      // were never going to activate anything (a space typed in a field, an
      // Enter the popup's own handler already consumed), so each is verified
      // before being prevented.

      // Space: pressed on the trigger itself, which still has focus (closing
      // does not move it away from an element outside the popup). The browser
      // turns that press into a click on keyup, and that click lands back on
      // the trigger. Asked of the browser's own default action rather than
      // guessed from the tag name: a space that scrolls, or types into a field
      // inside the popup, has no activation to prevent and preventing it would
      // swallow the scroll / the character.
      const spaceKeyEvent = findEvent(
        closeEvent,
        (e) => e.type === "keydown" && e.key === " ",
      );
      if (
        spaceKeyEvent &&
        getKeyboardEventDefaultAction(spaceKeyEvent) === "activate"
      ) {
        debugInteraction(
          closeEvent,
          `closed by space on <${spaceKeyEvent.target.tagName.toLowerCase()}> -> prevent the click it would produce (space.preventDefault())`,
        );
        // The browser won't dispatch the click, and our "space_to_open" sees
        // defaultPrevented too so it won't try to open the picker either.
        spaceKeyEvent.preventDefault();
        break prevent_reopen;
      }

      // Enter: pressed inside the popup (its own submit button, or implicit
      // submission from a field it contains). The popup closes synchronously
      // and focus is restored to the trigger, so the activation the browser
      // still owes this press is delivered to the trigger instead.
      //
      // Verified on two counts: the press still owes an activation (the
      // browser's default action for it is one — "activate" on a submit button,
      // "form_submit" on a field — and nothing has consumed it yet), and it came
      // from inside the popup. An Enter from outside is not this case at all.
      const enterKeyEvent = findEvent(
        closeEvent,
        (e) => e.type === "keydown" && e.key === "Enter",
      );
      if (
        enterKeyEvent &&
        !enterKeyEvent.defaultPrevented &&
        ENTER_ACTIVATING_DEFAULT_ACTION_SET.has(
          getKeyboardEventDefaultAction(enterKeyEvent),
        ) &&
        isInsideOpenPopup(enterKeyEvent.target)
      ) {
        debugInteraction(
          closeEvent,
          `closed by enter from inside the popup -> prevent the activation it would deliver to the trigger (enter.preventDefault())`,
        );
        enterKeyEvent.preventDefault();
        break prevent_reopen;
      }
    }

    runChange(
      () => {
        // Sync the DOM closed first (releasing the focus trap) — only then run
        // the owner's own reaction (onClose may restore focus to an element
        // outside the popup, which the focus trap would otherwise fight while
        // still active).
        openingInHand = null;
        openEffectCleanup?.(closeEvent);
        openEffectCleanup = null;
        const onClosed = closeHandlers?.onClosed;
        closeHandlers?.onClose?.(closeEvent);
        closeHandlers = null;
        // Last: the close effects above are what starts the exit transition the
        // content must outlive (see popup_content_mount.js).
        controller.unmountContent?.();
        controller.onOpenedChange?.(false, closeEvent);
        const ask = pendingAsk;
        pendingAsk = null;
        ask?.answer(closeEvent);
        if (onClosed) {
          whenBackLanded(() => onClosed(closeEvent));
        }
      },
      { opened: false, event: closeEvent },
    );
  };
  // A cancel an Escape asked for, read with what Escape means for this popup.
  const readCloseDetail = (e, detail) => {
    if (
      detail?.isCancel &&
      controller.escapeEffect !== "cancel" &&
      findEvent(e, isEscapeKeydown)
    ) {
      return { ...detail, isCancel: false };
    }
    return detail;
  };
  const controller = {
    opened: false,
    // Whether the popup was open as its tree left the document (see
    // useOpenController's safety net): a popup nobody holds open finds it
    // again once a park puts it back (see useOpenPropsEffectOnOpenController).
    openedAsTreeLeft: false,
    // What the DOM currently shows, as opposed to what the controller has
    // decided: the two differ for the frame a change spends waiting for the
    // browser to photograph the state being left (see runChange). A render
    // landing in that frame — a picker re-rendering because its action just
    // started — must draw THIS, or it paints the closed state before the
    // picture is taken and the movement has nothing to leave from.
    openedInDom: false,
    // Which press the popup opened during, written at every open (see
    // openedDuringThisPress). Never any press before there has been one.
    pressCountAtOpen: null,
    openEffect: null,
    // The element openEffect acts on, asked for before the mount-time open is
    // let through: it has to be in the document for showModal()/showPopover()
    // to be legal at all (see useOpenPropsEffectOnOpenController).
    getElement: null,
    // Set while the popup stands in for itself, its owner holding this
    // controller (see useControlledPopupStandIn in popup_stand_in.js): renders
    // the popup proper on the spot, which is what sets openEffect and
    // mountContent. Called first by open(), whose every step needs them.
    buildPopup: null,
    // Set by the controlled element (see popup_content_mount.js) when its
    // content is still waiting for a first open to be built. Called below,
    // before openEffect, so the popup measures and positions the real thing.
    mountContent: null,
    // Set alongside mountContent: the content asked for outside any opening,
    // by something that reads it while the popup is closed.
    buildContent: null,
    // The caller's own `onOpen`, set by Dialog/Popover from their props on
    // every render (like openEffect). Called BEFORE mountContent, so whatever
    // it decides — which record this dialog is opening on — is already true by
    // the time the content is built, positioned and shown. That order is the
    // whole point: learning it afterwards means the content mounted on the
    // previous subject first.
    onOpen: null,
    // Writes the value the opening carries where the caller keeps the open
    // state, when that says what the popup is open ON (set by
    // useOpenPropsEffectOnOpenController). Called right after `onOpen`, for
    // the same reason it runs that early: content reading the caller's signal
    // is built, and a lift takes its picture, on what the popup opens on.
    writeOpeningValue: null,
    // Whether a press opens the popup ON the value it carries, which nothing
    // knows before that press (set alongside writeOpeningValue).
    isOpenedOnPressValue: null,
    // What the popup is open ON, as its content reads it (usePopupValue in
    // popup_value.js): written at the opening, right after `onOpen`, and left
    // alone by the close, so the content keeps drawing it while it leaves.
    popupValueSignal: createSignal(undefined),
    // How the opening reads that value, set by whoever holds the open state
    // (see useOpenPropsEffectOnOpenController); left unset, the value the
    // opening carries (a --navi-open source's).
    readPopupValue: null,
    // What an Escape means for this popup, whoever heard the key — its own
    // shortcut, its trigger's, the group it stands in, a bubble's: a cancel
    // (what it holds reverts), unless its owner says otherwise (a Picker's
    // escapeEffect="close"). Read from the close the key asked for.
    escapeEffect: "cancel",
    // The counterpart, set only when the popup was told to throw its content
    // away on close (`mount="while-opened"`). Called from performClose above.
    unmountContent: null,
    // Set by the controlled element when the DOM change that opens or closes
    // it has to be photographed by the browser on both sides — a document view
    // transition, whose update callback is the only place that change can
    // happen (Dialog's animation="lifting", see popup_lift.js). Called with
    // the change and where it leads; running it is its job, and it may run it
    // a frame later than it was asked for. That delay is the reason a popup
    // cannot do this from the outside: `--navi-open` runs when navi runs it,
    // and a close arrives once the DOM already holds it.
    transitionChange: null,
    // Told whenever `opened` actually changes, whatever asked for it — an
    // interaction, a command, a prop — with the event that asked. What lets a
    // `signal` prop reflect the popup's real state, and a `navState` prop write
    // it into the history entry (see useOpenPropsEffectOnOpenController);
    // called once the open/close has fully happened rather than mid-sequence.
    onOpenedChange: null,
    open: (e, detail) => {
      // The refusals below read the decision (`opened`), which is written
      // before a change waiting for its view transition runs: a refused open
      // must not force that change through and take its picture away.
      if (controller.opened) {
        // Asked again while open: the opening still going on answers the
        // latest question.
        const ask = takePopupAsk(e);
        if (ask) {
          pendingAsk?.supersede(e);
          pendingAsk = ask;
        }
        return;
      }
      // Before the refusals below as well: they answer for a press that
      // closed the popup, and a popup still standing in was never open.
      controller.buildPopup?.();
      if (!controller.openEffect) {
        return;
      }
      if (suppressNextOpenRequest) {
        suppressNextOpenRequest = false;
        return;
      }
      if (
        pressCountAtPressClose === pressCount &&
        findEvent(e, isEventOfAPress)
      ) {
        // The press that closed it, heard again by what opens it. With nothing
        // between a popup and its own trigger (no wall, or a PopupGroup), the
        // press is still on its way when the popup closes, and the trigger's
        // own reaction to that same press asks to open it again: at its
        // mousedown, before the click the suppression above waits for — or at
        // the very click that closed it, whose suppression is armed during its
        // own dispatch and so only hears the next one.
        return;
      }
      flushChangeAwaitingTransition();
      const requestOpenEvent = new CustomEvent("navi_request_open", {
        detail: { event: e, ...detail },
        cancelable: true,
      });
      chainEvent(requestOpenEvent, e);
      // Taken now, while the asker still waits within its request: the change
      // below may run a frame later (see runChange).
      pendingAsk = takePopupAsk(requestOpenEvent);
      // we prepare focus transfer before actually opening the popover/dialog
      // because opnening dialog makes browser try to transfer focus (which ends up in document.body for instance)
      const focusTransfer = prepareFocusTransfer(
        requestOpenEvent,
        debugInteraction,
      );
      // What holds the focus, as it is. focusTransfer reads the element a
      // press landed on instead, where the focus would have gone: the right
      // answer for a transfer, the wrong one for an opening that moves no
      // focus (see leaveFocusOnOpen).
      const focusedAtOpen = document.activeElement;
      // The counterpart for an opening that leaves the focus where it is
      // (Popover's autoFocus={false}): the field being typed in beside the
      // popup keeps it. A control pressed inside takes it all the same, as it
      // does anywhere on the page, and the popup would then hide with it: the
      // field gets it back. Nothing to do when the focus is elsewhere by then,
      // or when no field had it.
      controller.leaveFocusOnOpen = (el) => {
        const field =
          isEditableTarget(focusedAtOpen) && !el.contains(focusedAtOpen)
            ? focusedAtOpen
            : null;
        return (closeEvent) => {
          if (!field) {
            return;
          }
          if (findEvent(closeEvent, "focusout")) {
            return;
          }
          // Read when the close was decided (see performClose): the close
          // effects hide the popup, and the focus with it.
          if (!focusedAtClose || !el.contains(focusedAtClose)) {
            return;
          }
          if (findEvent(closeEvent, UNMOUNT_EVENT_TYPE)) {
            giveFocusBackAfterCommit(field, () => {
              moveFocusTo(field);
            });
            return;
          }
          if (!field.isConnected) {
            return;
          }
          debugInteraction(
            closeEvent,
            `closed with the focus inside -> give it back to the field focused at open`,
          );
          moveFocusTo(field);
        };
      };
      controller.transferFocusOnOpen = (el) => {
        // requestOpenEvent, not the raw `e` — getFocusedBeforeTransfer needs
        // e.detail.eventChain (built by chainEvent above) to recover the
        // element a mousedown/click landed on. `e` itself is usually the raw
        // native event: its own `.detail` is a number (click count) on a
        // MouseEvent, so `e.detail.eventChain` is always undefined and the
        // mousedown/click branches below never matched — silently falling
        // back to `document.activeElement`, which is often `document.body`
        // once mousedown.preventDefault() has kept focus from landing
        // anywhere yet.

        // Two conditions, and both are about THIS opening rather than about
        // the device:
        // - the interaction: only a finger raises a virtual keyboard, and a
        //   hybrid tablet answers "coarse" to every device-level signal
        //   whichever of its two inputs was just used — the open event still
        //   remembers which one it was. An opening with no pointer in it at
        //   all (a keyboard shortcut, defaultOpen, an app calling open()) is
        //   not one either.
        // - the target: focusing a button raises nothing, so there is nothing
        //   to wait for and the focus stays immediate. Only a field the
        //   keyboard comes up for is worth delaying — which is why the
        //   decision is taken on the resolved target, inside transferFocus.
        const openedByTouch = Boolean(
          findEvent(requestOpenEvent, isTouchDrivenEvent),
        );
        const cancelPendingFocus = focusTransfer.transferFocus(e, el, {
          getDelay: (target) =>
            openedByTouch && isEditableTarget(target)
              ? FOCUS_DELAY_ON_KEYBOARD_MS
              : 0,
        });
        return (closeEvent) => {
          // Closed before the delay was up: the focus was never given, so it
          // must not be given now — to a field inside a popup on its way out,
          // raising the keyboard as it goes.
          cancelPendingFocus?.();
          markAutofocusRestoreOnClose(el, closeEvent, focusedAtClose);
          const focusoutEvent = findEvent(closeEvent, "focusout");
          if (focusoutEvent) {
            debugInteraction(
              closeEvent,
              `closed by focusout -> let focus go away`,
            );
          } else if (findEvent(closeEvent, UNMOUNT_EVENT_TYPE)) {
            // Left the tree: what held the focus before the opening may be
            // leaving with it (see giveFocusBackAfterCommit).
            giveFocusBackAfterCommit(focusTransfer.focusedElement, () => {
              focusTransfer.restoreFocus(closeEvent);
            });
          } else {
            focusTransfer.restoreFocus();
          }
        };
      };
      runChange(
        () => {
          // Before mountContent, which builds the content, and before
          // openEffect, which shows it: what the popup opens ON has to be
          // known before either (see `onOpen` above).
          controller.onOpen?.(requestOpenEvent);
          controller.writeOpeningValue?.(requestOpenEvent.detail.value);
          controller.popupValueSignal.value = controller.readPopupValue
            ? controller.readPopupValue(requestOpenEvent)
            : requestOpenEvent.detail.value;
          // After prepareFocusTransfer, which has to record what held the
          // focus before anything inside the popup can claim it, and before
          // openEffect, which measures the popup to place it.
          controller.mountContent?.();
          // Only now — after the content has been built, before openEffect
          // shows it. Dialog/Popover recompute aria-expanded and navi-hidden
          // from `openedInDom` on every render, and mountContent above renders
          // synchronously: flipping it any earlier commits an already-open DOM
          // (aria-expanded "true", navi-hidden gone) before openEffect has run
          // a single statement, so the "closed" frame it pins to transition
          // from is in fact the open one and the entrance animation has
          // nothing to play — on every first opening that builds its content.
          // It also gives the content it just built the opening it is
          // documented to observe — mounted while the popup reads as closed,
          // told it opened right after (see popup_content_mount.js and
          // use_displayed_layout_effect.js).
          controller.openedInDom = true;
          // Which press it opened during, so the release of that press is not
          // read as somebody dismissing it (see openedDuringThisPress).
          controller.pressCountAtOpen = pressCount;
          const openEffectReturnValue =
            controller.openEffect(requestOpenEvent) || null;
          openEffectCleanup = (closeEvent) => {
            openEffectReturnValue?.(closeEvent);
          };
          closeHandlers = openHandler(requestOpenEvent) || null;
          const tellOpened = () => {
            controller.onOpenedChange?.(true, requestOpenEvent);
          };
          const { untilLanded } = requestOpenEvent.detail;
          if (!untilLanded) {
            tellOpened();
            return;
          }
          // Pulled in by a hand that may take it back: nobody is told of an
          // opening that did not happen, and the address is written once the
          // hand is done rather than under it.
          openingInHand = requestOpenEvent;
          untilLanded(() => {
            if (openingInHand !== requestOpenEvent) {
              return;
            }
            openingInHand = null;
            tellOpened();
          });
        },
        { opened: true, event: requestOpenEvent },
      );
    },
    requestClose: (
      e = new CustomEvent("programmatic", { detail: {} }),
      detail,
    ) => {
      flushChangeAwaitingTransition();
      if (!controller.opened) {
        return true;
      }
      const requestCloseEvent = new CustomEvent("navi_request_close", {
        detail: { event: e, ...readCloseDetail(e, detail) },
        cancelable: true,
      });
      chainEvent(requestCloseEvent, e);
      closeHandlers?.onRequestClose?.(requestCloseEvent);
      // An Escape this popup answered, by closing or by refusing: dispatched
      // on, it would also be the browser's close request for a modal around
      // the popup (a PopupGroup, a dialog), closing what this popup kept open,
      // or what is still closing with it (a lifting dialog closes a frame
      // later).
      const escapeKeydown = findEvent(requestCloseEvent, isEscapeKeydown);
      if (escapeKeydown) {
        escapeKeydown.preventDefault();
      }
      if (requestCloseEvent.defaultPrevented) {
        // The native <dialog> "cancel" event (Escape key) closes the dialog
        // by default; prevent that default so denial actually keeps it open.
        const nativeCancelEvent = findEvent(requestCloseEvent, "cancel");
        if (nativeCancelEvent) {
          nativeCancelEvent.preventDefault();
        }
        // The focus stays where the refusal put it: a closeQuestion it opened,
        // a callout.
        preventFocusByPress(requestCloseEvent, debugInteraction);
        return false;
      }
      performClose(requestCloseEvent);
      return true;
    },
    close: (e = new CustomEvent("programmatic", { detail: {} }), detail) => {
      flushChangeAwaitingTransition();
      if (!controller.opened) {
        return;
      }
      const closeEvent = new CustomEvent("navi_close", {
        detail: { event: e, ...readCloseDetail(e, detail) },
      });
      chainEvent(closeEvent, e);
      // Skips onRequestClose entirely — there is no choice here.
      performClose(closeEvent);
    },
  };
  return controller;
};

// A press the popup answered, by closing or by staying, is spent: its default
// would give the focus to what was pressed — the wall, which holds none, so
// nobody — and take it from whoever has the keyboard.
//
// Only the mousedown, deliberately: a popup with no backdrop is closed by a
// `pointerdown` that belongs to the page (see armOutsidePressClose), and
// cancelling it would take away the very press it exists to let through — along
// with the click the page was going to answer. What that press lands on decides
// the focus then, as it would with no popup open at all.
const preventFocusByPress = (closeEvent, debugInteraction) => {
  const mousedownEvent = findEvent(closeEvent, "mousedown");
  if (!mousedownEvent) {
    return;
  }
  debugInteraction(
    closeEvent,
    "popup answered a mousedown -> prevent browser focus (mousedown.preventDefault())",
  );
  mousedownEvent.preventDefault();
};

// A click a keyboard made (detail 0) is not one: nothing pressed for it.
const isEscapeKeydown = (event) =>
  event.type === "keydown" && event.key === "Escape";

const isEventOfAPress = (event) =>
  event.type === "pointerdown" ||
  event.type === "mousedown" ||
  (event.type === "click" && event.detail > 0);

// Inside a popup that is open right now — the popup being closed, in practice,
// since that is the one the key press was delivered to.
const isInsideOpenPopup = (element) => {
  if (!element || element.nodeType !== 1) {
    return false;
  }
  // An engaged PopupGroup is open too, around peers that are not the popup.
  return Boolean(
    element.closest(
      "dialog[open]:not([navi-popup-group]), [popover]:popover-open",
    ),
  );
};

// What Enter is about to do when it is about to activate something: press the
// focused control, or submit the form around it. Anything else it can do
// (typing a newline, nothing at all) leaves no activation behind to land on the
// trigger once focus is restored.
const ENTER_ACTIVATING_DEFAULT_ACTION_SET = new Set([
  "activate",
  "form_submit",
]);

// What a popup leaving the tree while open closes on (see useOpenController).
// It closes from a cleanup, while the tree leaving with it is still in the
// document: whatever that close sets off can tell from this event that where
// the focus may go is only known once the commit is over.
export const UNMOUNT_EVENT_TYPE = "navi_unmount";

// Created once per popup instance: openHandler is wrapped in a stable callback
// so the controller identity never changes across renders, even though
// Dialog/Popover read fresh closures (scrollTrap, etc.) via
// openController.openEffect on every render.
export const useOpenController = (openHandler) => {
  const debugInteraction = useDebugInteraction();
  const stableOpenHandler = useStableCallback(openHandler);
  const controllerRef = useRef(null);
  if (!controllerRef.current) {
    controllerRef.current = createOpenController(stableOpenHandler, {
      debugInteraction,
    });
  }
  // Unmount safety net: if Dialog/Popover unmounts while still open (parent
  // removes it from the tree without going through requestClose()), there is
  // no choice to leave open — close it for real.
  useLayoutEffect(() => {
    return () => {
      // Nothing to photograph on the way out: the popup is leaving the
      // document, so a movement between its box and anything else would be
      // played on an element already detached by the time the browser gets to
      // it (see controller.transitionChange).
      controllerRef.current.transitionChange = null;
      // Leaving the tree is not being closed: whoever holds the open state
      // (`signal`, `navState`) keeps saying open, so the same popup put back
      // finds itself as it was — and with nobody holding it, the controller
      // keeps it. preact/compat's Suspense parks a suspended subtree by
      // running every hook cleanup in it, so a `<Loading>` above the popup
      // lands here for a wait it comes back from.
      controllerRef.current.onOpenedChange = null;
      controllerRef.current.openedAsTreeLeft = controllerRef.current.opened;
      controllerRef.current.close(
        new CustomEvent(UNMOUNT_EVENT_TYPE, { detail: {} }),
      );
    };
  }, []);
  return controllerRef.current;
};

// Nested popups that both mount already-open (`open`/`defaultOpen`) would
// otherwise stack in the wrong order: Preact fires layout effects
// child-first on mount, so a nested popup's own mount-open would call
// showPopover() before its ancestor's — and the top layer stacks *later*
// showPopover() calls above *earlier* ones (see popover.jsx's own openEffect
// comment) — leaving the ancestor on top instead of the nested popup, the
// opposite of what opening them one at a time (ancestor first, by real user
// interaction) would produce. Batching every mount-time silent open queued
// during the same commit's layout-effect phase into one microtask flush,
// then simply running them in *reverse* of their registration order fixes
// this — no need to compare DOM positions: since effects already fire
// child-first, tree-wide, for *any* ancestor/descendant pair the descendant
// is always queued before the ancestor, regardless of what else is in the
// tree, so reversing the whole batch always puts every ancestor before its
// own descendants. Works for any nesting depth for the same reason. Two
// unrelated (sibling) popups both mounting open also get reordered
// relative to each other, but there's no meaningful "correct" order between
// those anyway.
//
// The cancel this returns answers whether the open was still pending: a
// `<Loading>` above the popup can park the whole subtree between the effect
// and the flush (preact/compat's Suspense runs every hook cleanup of the
// suspended children and moves their dom into a detached <div>), and the flush
// would then be opening a popup whose element has left the document.
let pendingMountOpens = new Set();
let mountOpenFlushScheduled = false;
const scheduleMountOpen = (run) => {
  pendingMountOpens.add(run);
  if (!mountOpenFlushScheduled) {
    mountOpenFlushScheduled = true;
    queueMicrotask(() => {
      const entries = [...pendingMountOpens];
      pendingMountOpens = new Set();
      mountOpenFlushScheduled = false;
      for (let i = entries.length - 1; i >= 0; i--) {
        entries[i]();
      }
    });
  }
  return () => pendingMountOpens.delete(run);
};

// Where the popup's open state is kept, when it is kept anywhere: `navState`
// resolved to the `{ id, type }` useNavState wants.
//
// `true` takes the popup's own id — a popup a `--navi-open` command can name is
// a popup that already has a stable one, and that id is what identifies its
// open state too.
const NO_NAV_STATE = { id: undefined, type: "replace" };
const resolveNavStateProp = (navState, popupId, name) => {
  if (!navState) {
    return NO_NAV_STATE;
  }
  if (navState === true) {
    if (import.meta.dev && !popupId) {
      console.warn(
        `[navi] "${name}" got navState={true} but has no "id" to store its open state under. Give it an id, or pass the key as navState="some_id".`,
      );
    }
    return { id: popupId, type: "replace" };
  }
  if (typeof navState === "string") {
    return { id: navState, type: "replace" };
  }
  return { id: navState.id || popupId, type: navState.type || "replace" };
};

// What a write of the open state is worth in the history, when the signal
// holding it is bound to a url (a route's `searchParams`, see route.js). A
// plain signal has no `set` and takes the value as it always did.
const writeInSignal = (signal, value, { history }) => {
  if (signal.set) {
    signal.set(value, { history });
    return;
  }
  signal.value = value;
};

// The popup says where it is, into a `signal` the caller holds — and when that
// signal lives in a url, saying so is a navigation. It is worth exactly what
// the same move is worth when the open state lives in the history entry
// instead (see useNavState's own leave()):
// - the opening is worth what the state declares (`history: "push"` for a
//   popup one can back out of, the default replacement for one that merely
//   qualifies the screen one is on);
// - the closing is never an entry of its own, and never leaves the pushed
//   entry standing either. Stacking one would leave the entry that carries
//   the popup BEHIND the reader (their next back press walks straight back
//   into the popup they just closed); keeping the pushed entry would leave
//   two entries describing the same closed screen (their next back press
//   appears to do nothing).
// A cancel (Escape, the backdrop, --navi-cancel) goes back to before the
// opening, so everything else written to the url while the popup was open
// goes back with it. A close that is not a cancel goes back too, but keeps
// those writes: they are spelled into the url first (only the signal knows
// how "closed" reads there), and that url is written onto the entry the back
// lands on.
//
// What "open" is worth in the signal is `true`, or the popup's `value`
// when it has one: several popups then share one signal saying WHICH of them
// is open (`?seat=<gameId>` over a list of cards), and closed is the signal
// holding none of their values — `undefined`, which a state signal reads as
// its default.
//
// A popup without a `value` reads anything the signal holds — save `false`,
// `null` and `undefined` — as open: a single sheet bound to `?open=<id>` is
// open on whichever id the address names. Opened by something carrying that
// id, it writes it before its content is built (see writeOpeningValue). Past
// that, opening writes `true` only into a signal that reads closed: one its
// `onOpen` wrote is left alone. Closing writes `false` where the signal held
// `true`, so a boolean signal keeps its boolean, and `undefined` for anything
// else.
//
// `discard` empties what belongs to the popup alone (its `ownSignals`): before
// a keep-close reads the url it lands on, and once a back has landed — the
// entry behind may hold them too, written by an `onOpen` before the push.
//
// Read and written on the entry the document lands on: a close asked while
// another popup's back is in flight (a popup closed with the one under it)
// would otherwise read the url that back is leaving, and write onto it.
//
// A close the press of a link asks for (its --navi-close) is made by the
// navigation that link starts, as a navState's is: nothing is written before
// the link's own push, so the entry left keeps the popup open and a back
// finds it as the reader saw it. Once the link has landed, the close is made
// on that entry, where the address may still say open (a param lent by a
// route covering both pages, a link to the address one is at); one landing
// without the param has closed it already.
const writeOpenedInSignal = (signal, opened, event, popupValue, discard) => {
  const write = () => {
    whenBackLanded(() =>
      writeOpenedInLandedSignal(signal, opened, event, popupValue, discard),
    );
  };
  if (
    !opened &&
    event &&
    carryByLinkNavigation(event, { afterRouting: write, otherwise: write })
  ) {
    return;
  }
  write();
};
const writeOpenedInLandedSignal = (
  signal,
  opened,
  event,
  popupValue,
  discard = NO_DISCARD,
) => {
  const signalValue = signal.peek();
  if (readOpened(signalValue, popupValue) === opened) {
    // The signal already says so, meaning this open/close IS what it asked
    // for: a back press that took the popup out of the url, the application
    // writing it. Nothing to write back — and nothing to go back to either,
    // since the navigation navBack would undo is the one that asked for this.
    if (!opened) {
      discard();
    }
    return;
  }
  if (opened) {
    signal.value = readOpenValue(popupValue);
    return;
  }
  const closedValue = readClosedValue(signalValue);
  // The opening pushed an entry when the signal pushes and lives in the
  // address one is at. The close goes back over it only when the entry behind
  // is the page the popup closes onto; anything else — a url opened cold, a
  // link from another page that opened it, an entry from before a reload — and
  // the entry is rewritten in place (see navBackTo).
  const closedUrl =
    signal.options?.history === "push"
      ? addressOfStateWrite(signal, closedValue)
      : null;
  if (closedUrl && event?.detail?.isCancel) {
    Promise.resolve(navBackTo(closedUrl, { cancel: true })).then(discard);
    return;
  }
  discard();
  writeInSignal(signal, closedValue, { history: "replace" });
  if (closedUrl) {
    // The address this document says it is at: the one the browser shows may
    // be a replace behind it (see via_history.js).
    navBackTo(documentUrlSignal.peek());
  }
};
const NO_DISCARD = () => {};
// What a popup's `ownSignals` hold means nothing once it is closed: emptied
// the way its own open state is, `undefined` being a state signal's default
// and so out of the url. A signal already empty is not written again.
export const createOwnSignalsDiscard = (ownSignals) => {
  if (!ownSignals || ownSignals.length === 0) {
    return NO_DISCARD;
  }
  return () => {
    for (const ownSignal of ownSignals) {
      if (ownSignal.peek() !== undefined) {
        writeInSignal(ownSignal, undefined, { history: "replace" });
      }
    }
  };
};
export const readOpened = (signalValue, popupValue) => {
  if (popupValue === undefined) {
    return (
      signalValue !== undefined && signalValue !== null && signalValue !== false
    );
  }
  return signalValue === popupValue;
};
const readOpenValue = (popupValue) => {
  return popupValue === undefined ? true : popupValue;
};
const readClosedValue = (openSignalValue) => {
  return openSignalValue === true ? false : undefined;
};

// Whether the signal takes the value an opening carries (a --navi-open
// source's): a popup without a `value` of its own is open ON that one. A
// boolean signal says open or closed and nothing else: what the opening
// carries there is about something else (the tab a sheet opens on), for
// `onOpen` to read.
const takesOpeningValue = (signal, popupValue, openingValue) => {
  return (
    popupValue === undefined &&
    readOpened(openingValue) &&
    !holdsBoolean(signal)
  );
};
// Waits for a back in flight, as the write of the open state does (see
// writeOpenedInSignal), and so lands right before it. An `onOpen` that wrote
// the signal itself has said what the popup opens on.
const writeOpeningValueInSignal = (signal, popupValue, openingValue) => {
  whenBackLanded(() => {
    if (
      !readOpened(signal.peek()) &&
      takesOpeningValue(signal, popupValue, openingValue)
    ) {
      signal.value = openingValue;
    }
  });
};
/**
 * Asks for what the screen reads off a popup's `signal` once it is open (see
 * preloadState), at the press that will open it (see announceOpeningPress in
 * commands.js): what the opening writes there, an `onOpen` writing something
 * else aside, which cannot run ahead.
 *
 * @param {import("@preact/signals").Signal} signal
 * @param {any} popupValue The popup's own `value`.
 * @param {CustomEvent} openPressEvent The navi_open_press heard.
 */
export const preloadOpening = (signal, popupValue, openPressEvent) => {
  const pressValue = openPressEvent.detail.value;
  preloadState(
    signal,
    takesOpeningValue(signal, popupValue, pressValue)
      ? pressValue
      : readOpenValue(popupValue),
  );
};
// Declared so, or holding the `false` a boolean reads closed with.
const holdsBoolean = (signal) => {
  return signal.options?.type === "boolean" || signal.peek() === false;
};

/**
 * Keeps an open controller in sync with where the caller says the popup should
 * be: an `open`/`defaultOpen` pair, a `signal`, or a `navState` — the open
 * state written into the history entry, so a screen left and come back to finds
 * its popup as it was.
 *
 * Shared between `useOpenControllerByProps` below (Dialog/Popover driving their
 * own controller), `picker_custom.jsx` (which owns its controller but wants
 * the same skip-if-already-matching / open-or-requestClose control flow) and
 * `expandable.jsx` (open in flow rather than on a layer, same decision).
 *
 * @param {{ open: (e: Event, detail?: object) => void, requestClose: (e: Event, detail?: object) => void, opened: boolean }} openController
 * @param {{ id?: string, open?: boolean|"interaction", defaultOpen?: boolean|"interaction", signal?: import("@preact/signals").Signal, value?: any, navState?: boolean|string|{id?: string, type?: "push"|"replace"}, ownSignals?: import("@preact/signals").Signal[] }} props
 * @param {string} [name] What the dev warnings call the thing being opened.
 * @returns {boolean|undefined} Where whoever holds the open state says the
 *   popup is — what a trigger shows as its `aria-expanded` (a picker drives
 *   its controller through this hook without being a popup itself).
 */
export const useOpenPropsEffectOnOpenController = (
  openController,
  props,
  name = "popup",
) => {
  const { signal, value, defaultOpen, navState, ownSignals } = props;
  warnSignalAsState(props, name, ["open", "defaultOpen"]);
  const { id: navStateId, type: navStateType } = resolveNavStateProp(
    navState,
    props.id,
    name,
  );
  // Called unconditionally (it answers with no-ops for an absent id), like
  // every other hook here.
  const [navStateValue, enterNavState, leaveNavState] = useNavState(
    navStateId,
    { type: navStateType },
  );
  if (navStateId) {
    if (import.meta.dev && (signal || Object.hasOwn(props, "open"))) {
      const ignored = signal ? "signal" : "open";
      console.warn(
        `[navi] "${name}" got both "navState" and "${ignored}". "navState" is the source of truth; "${ignored}" is ignored. Pass only one.`,
      );
    }
  } else if (signal) {
    warnSignalCollision(props, name, "open");
  }
  // What the caller holds, however they hold it: the history entry when there
  // is a `navState`, an `open` they re-render themselves, or a `signal` this
  // hook also writes (see onOpenedChange below). Reading .value during render
  // is what subscribes the popup to a signal; reading the document state is
  // what subscribes it to the history entry, back button included.
  const open = navStateId
    ? Boolean(navStateValue)
    : signal
      ? readOpened(signal.value, value)
      : props.open;
  // What the signal holds while it reads open — `true`, the popup's `value`,
  // or the id a single sheet is open on. Put back when a close is refused,
  // since by then the signal has been written closed.
  const openSignalValueRef = useRef(undefined);
  if (signal && open) {
    openSignalValueRef.current = signal.value;
  }
  // What the popup is open ON (see usePopupValue): the id the signal names
  // when it holds more than "open", else the popup's own `value`, else what the
  // opening carries. Read once `onOpen` has run, which may write the signal.
  openController.readPopupValue = (requestOpenEvent) => {
    if (signal) {
      const signalValue = signal.peek();
      if (signalValue !== true && readOpened(signalValue, value)) {
        return signalValue;
      }
    }
    if (value !== undefined) {
      return value;
    }
    return requestOpenEvent.detail.value;
  };
  openController.writeOpeningValue = signal
    ? (openingValue) => {
        writeOpeningValueInSignal(signal, value, openingValue);
      }
    : null;
  openController.isOpenedOnPressValue = (openPressEvent) => {
    return value === undefined && openPressEvent.detail.value !== undefined;
  };
  // The signal walked to another id while open (a sheet's "next"): the
  // content follows it. Written closed, it is left alone — that is the close
  // starting, and the content still has its exit to draw.
  useLayoutEffect(() => {
    if (!signal) {
      return undefined;
    }
    return effect(() => {
      const signalValue = signal.value;
      if (
        openController.opened &&
        signalValue !== true &&
        readOpened(signalValue, value)
      ) {
        openController.popupValueSignal.value = signalValue;
      }
    });
  }, [signal, value]);
  // Assigned on every render, like openEffect, so it always closes over the
  // latest prop: a popup that opens or closes on its own (Escape, backdrop, a
  // --navi-close command) writes what happened where the caller keeps it, so
  // whoever holds it always reads where the popup is.
  //
  // What belongs to the popup alone (`ownSignals`) is emptied by the same
  // close, at the moment the one holding the open state says (see
  // writeOpenedInSignal): whichever way it closes, the address it leaves
  // behind holds nothing of it.
  const discardOwnSignals = createOwnSignalsDiscard(ownSignals);
  openController.onOpenedChange =
    navStateId || signal || ownSignals
      ? (opened, event) => {
          if (navStateId) {
            if (opened) {
              enterNavState();
            } else {
              // Under type "push" a cancel discards everything written while
              // the popup was open — it goes back with the entry; a confirmed
              // close keeps those writes (see useNavState's own leave()). A
              // close a link's press asked for is written by the navigation
              // the link starts.
              leaveNavState({
                isBack: Boolean(event?.detail?.isCancel),
                event,
                discard: discardOwnSignals,
              });
            }
          }
          if (signal) {
            writeOpenedInSignal(
              signal,
              opened,
              event,
              value,
              navStateId ? undefined : discardOwnSignals,
            );
          }
          if (!opened && !navStateId && !signal) {
            discardOwnSignals();
          }
        }
      : null;
  // A press that will open this popup has started: what the opening writes in
  // the signal is known before the release, so what the screen reads off it is
  // asked for now.
  useEffect(() => {
    if (!signal) {
      return undefined;
    }
    const element = openController.getElement?.();
    if (!element) {
      return undefined;
    }
    const onOpenPress = (openPressEvent) => {
      if (openController.opened) {
        return;
      }
      preloadOpening(signal, value, openPressEvent);
    };
    element.addEventListener("navi_open_press", onOpenPress);
    return () => {
      element.removeEventListener("navi_open_press", onOpenPress);
    };
  }, [signal, value]);
  // Tracks whether the effect below has ever run before — only the very
  // first run gets the "mount already open" treatment (`open` truthy from
  // the start, or the uncontrolled, mount-only `defaultOpen`); every
  // subsequent `open` change is a real, later toggle and animates like any
  // interactive open/close — unless a page change carries it (see below).
  const isFirstRunRef = useRef(true);
  // What `open` was on the previous run of the effect below. preact re-runs
  // an effect for a change of its deps — or for none at all, when a
  // `<Loading>` above the popup parked the subtree: preact/compat's Suspense
  // runs every hook cleanup in it and clears the deps of every effect, so the
  // next render of the parked component runs them all again. A run where
  // `open` did not change is that second kind, never a toggle.
  const lastRunOpenRef = useRef(undefined);
  // An open the popup is owed but cannot be given yet: the mount-time one,
  // from the first run below until the effect after it could schedule it, and
  // the one put back after a park (see above), which the same effect serves
  // once the element is in the document again.
  const mountOpenOwedRef = useRef(null);

  useLayoutEffect(() => {
    const isFirstRun = isFirstRunRef.current;
    isFirstRunRef.current = false;
    const openChanged = open !== lastRunOpenRef.current;
    lastRunOpenRef.current = open;
    // Opened or closed by the navigation that puts another page on screen: a
    // link inside the popup leading away, a back to the page it stood over.
    // The page changing is its movement, so it has none of its own — a route
    // transition carries it with its page, and without one it cuts with the
    // page (see page_change.js). So is a back the browser has shown moving: its
    // picture of the page without the popup already slid in.
    const carriedByPageChange =
      isRenderingPageChange() || isRenderingShownByBrowser();

    if (isFirstRun) {
      // "interaction" is said even over what the caller holds reading open: a
      // popup built by the request that opens it — a popup standing in until
      // its signal said open, see popup_stand_in.js — mounts BECAUSE
      // of that opening.
      const mountOpenReason =
        open && defaultOpen === "interaction"
          ? "interaction"
          : open || defaultOpen;
      if (mountOpenReason) {
        // Whether this popup being open is something that just happened, or
        // something that was already true when the page appeared. "interaction"
        // says the mount IS the opening — the popup exists because the user
        // just asked for it — so the entrance plays like any other open. Any
        // other truthy value means it was simply already open: nothing was ever
        // shown as "closed" for the user to see it transition away from, so the
        // entrance is skipped (`silent`, see popover.jsx's own openEffect).
        // A popup built by an opening a page change carries is silent too,
        // whatever built it: read now, the answer only holds for this render.
        const silent = mountOpenReason !== "interaction" || carriedByPageChange;
        mountOpenOwedRef.current = () =>
          openController.open(new CustomEvent("open_by_prop", { detail: {} }), {
            silent,
          });
      }
      return undefined;
    }

    const openedAsTreeLeft = openController.openedAsTreeLeft;
    openController.openedAsTreeLeft = false;
    if (open === undefined) {
      if (openedAsTreeLeft) {
        // Parked while open, and held open by the controller alone (see
        // useOpenController's safety net): owed the open a held one is owed
        // below, served once the dom is back in the page.
        mountOpenOwedRef.current = () =>
          openController.open(new CustomEvent("open_by_prop", { detail: {} }), {
            silent: true,
          });
      }
      return undefined;
    }
    // Skip when the controller is already in the desired state.
    // openController.opened is what the controller decided, written before an
    // opening renders anything (see runChange), so it is the authoritative
    // check against feedback loops — the popup's own onOpen writing its
    // `signal` included.
    if (open === openController.opened) {
      return undefined;
    }
    if (open) {
      if (!openChanged) {
        // The subtree was parked while the popup was open: the controller
        // closed when the element left the document (see useOpenController's
        // safety net), and whoever holds the open state still says open. Not
        // a toggle — an open owed until the dom is back in the page, where
        // the effect below serves it. Silent, like a mount-time open: the
        // popup was already shown, there is no closed state to enter from.
        // Returned here rather than falling through: the signal write below
        // would read the deferred open as a refused one and write the popup
        // closed.
        mountOpenOwedRef.current = () =>
          openController.open(new CustomEvent("open_by_prop", { detail: {} }), {
            silent: true,
          });
        return undefined;
      }
      openController.open(new CustomEvent("open_by_prop", { detail: {} }), {
        silent: carriedByPageChange,
      });
    } else {
      openController.requestClose(
        new CustomEvent("close_by_prop", { detail: {} }),
        { isCancel: true, silent: carriedByPageChange },
      );
    }
    // The request can be refused (a busy form denying the close): the popup
    // then stays where it was, and whoever holds the open state is told so —
    // otherwise it would keep saying "closed" about a popup still open.
    // Written over rather than stacked on: a refusal corrects the state that
    // asked, it is not a place one came from. Only on a refusal: an accepted
    // request already reads in the signal, and with a `value` what the
    // signal holds may be another popup's, which the write would erase.
    if (signal && openController.opened !== open) {
      writeInSignal(
        signal,
        openController.opened
          ? openSignalValueRef.current
          : readClosedValue(signal.peek()),
        { history: "replace" },
      );
    }
    if (navStateId && openController.opened) {
      enterNavState();
    }
    return undefined;
  }, [open]);

  // Schedules the owed open — on every render, until it can. It has to wait
  // for the element to be IN THE DOCUMENT, and a render does not guarantee
  // that: a `<Loading>` above the popup parks a suspended subtree by moving
  // its dom into a detached <div> while keeping its components alive
  // (preact/compat), so a run of the effect above can happen against dom that
  // is not in the page — where showModal() and showPopover() throw. The
  // boundary settling re-renders the subtree with its dom back, and that
  // render is the one that schedules.
  //
  // Deferred + batched (see scheduleMountOpen) rather than called directly,
  // so nested popups that both mount already-open end up stacked
  // ancestor-first instead of Preact's own child-first effect order. An open
  // still pending when this cleans up goes back to being owed: the parking
  // itself runs this cleanup, and the fresh run that follows re-asks.
  useLayoutEffect(() => {
    const mountOpen = mountOpenOwedRef.current;
    if (!mountOpen) {
      return undefined;
    }
    const element = openController.getElement?.();
    if (element && !element.isConnected) {
      return undefined;
    }
    mountOpenOwedRef.current = null;
    const cancelMountOpen = scheduleMountOpen(mountOpen);
    return () => {
      if (cancelMountOpen()) {
        mountOpenOwedRef.current = mountOpen;
      }
    };
  });
  return open;
};

export const useOpenControllerByProps = (props, name) => {
  const { onClose } = props;
  // Lets an uncontrolled consumer (no openController of its own) still react
  // to a self-initiated close (Escape, backdrop click, its own close button)
  // without having to own a controller just to observe it — onClose is
  // called on every real close, matching createOpenController's own
  // { onRequestClose, onClose } contract (never denies the close itself).
  const openController = useOpenController(() =>
    onClose ? { onClose } : undefined,
  );
  useOpenPropsEffectOnOpenController(openController, props, name);
  return openController;
};
