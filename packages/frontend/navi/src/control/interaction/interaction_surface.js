/**
 * `pan` and `zoom`: a surface under the hand. What an application is told, and
 * `data-pan-after-hold`, `data-zoom-on-contact`, `[data-grabbed]`: docs/pan_zoom.md.
 *
 * The gesture is `installPanZoom`'s, in @jsenv/dom: the pointers, the capture, the
 * wheel burst, the click left behind, and the pan stepping back for what is
 * carried across the surface. This file says which names the element answers with,
 * hands the numbers over, and says in a callout which key zooms when a bare wheel
 * went to the page.
 *
 * `grab` and `release` are the words a carried element uses too. Declared without
 * `pan` or `zoom` they are a drag's, and the drag detector is the one that warns
 * (see interaction_drag.js).
 */

import { installPanZoom } from "@jsenv/dom";

import { isMac } from "../../keyboard/os.js";
import { interactionI18n } from "../../text/navi_i18n.js";
import { openCallout } from "../rules/callout/callout.js";
import { defineInteractionDetector } from "./interaction_registry.js";

const PAN = "pan";
const ZOOM = "zoom";
// The moments, shared word for word with a drag: what holds the hand differs,
// what is being told does not.
const GRAB = "grab";
const RELEASE = "release";
// The same attribute a carried element reads: how far a pointer travels before
// it is a gesture rather than a press.
const THRESHOLD_ATTRIBUTE = "data-drag-threshold";
// Whether a finger has to stand still before the surface is its own, and — at
// "kept" — whether that answer stands until the hand goes elsewhere. What a touch
// may do is settled when it lands, so the surface holds the mode in the DOM and
// changes it there itself; nothing here is re-read at the press.
const AFTER_HOLD_ATTRIBUTE = "data-pan-after-hold";
const AFTER_HOLD_KEPT = "kept";
// Whether a BARE wheel is the surface's whatever scrolls around it. The wheel's
// opposite of the attribute above: that one gives a gesture away, this one takes
// one back.
const ZOOM_ON_CONTACT_ATTRIBUTE = "data-zoom-on-contact";
// How long the word stays up after the last wheel of the burst it explains.
const WHEEL_HINT_DURATION = 2500;

defineInteractionDetector({
  name: "surface",
  claims: (type) =>
    type === PAN || type === ZOOM || type === GRAB || type === RELEASE,
  // A press on the surface may be a tap, a hold or the first finger of a pan or
  // a pinch, and nothing may read it as the first until the pointer has said
  // which.
  disputesPress: true,
  setup: (element, trigger, { types, readConfig }) => {
    const canPan = types.includes(PAN);
    const canZoom = types.includes(ZOOM);
    if (!canPan && !canZoom) {
      // Only moments, and no surface for them to be moments OF: the two words
      // are a drag's unless a surface is declared beside them, and the drag
      // detector is the one that says so. Nothing is installed here — a surface
      // that answers nothing would still take every touch that lands on it.
      return undefined;
    }
    const tellsWhenGrabbed = types.includes(GRAB);
    const tellsWhenReleased = types.includes(RELEASE);
    /*
     * The wheel that went to the page instead of zooming: a gesture that does
     * nothing where one expected something has to say why, and the key it is
     * waiting for is the whole message. Said once per burst and taken back on
     * its own, since nobody dismisses an answer to a wheel — and the burst has
     * no end but a silence, so the wait is renewed by every event of it.
     */
    let hint = null;
    let hintTimeout = null;
    const closeHint = () => {
      clearTimeout(hintTimeout);
      hintTimeout = null;
      const hintOpened = hint;
      hint = null;
      // `requestClose` and not `close`: the callout's own word for it, and the
      // one that runs its teardown (see callout.js).
      hintOpened?.requestClose(undefined, "wheel_gesture_over");
    };
    const sayTheWheelNeedsAKey = ({ event }) => {
      clearTimeout(hintTimeout);
      hintTimeout = setTimeout(closeHint, WHEEL_HINT_DURATION);
      if (hint) {
        return;
      }
      hint = openCallout(
        interactionI18n("interaction.zoom.needs_modifier", {
          key: isMac ? "⌘" : "Ctrl",
        }),
        {
          anchorElement: element,
          status: "info",
          openingEvent: event,
          // Nothing about it is a conversation: it is not focused, it has no
          // button to press, and what closes it is the hand going quiet.
          skipFocus: true,
          closeButton: false,
          closeByPressOutside: false,
          closeOnFocusLeave: false,
          onClose: () => {
            hint = null;
          },
        },
      );
    };

    const uninstall = installPanZoom(element, {
      threshold: readConfig(THRESHOLD_ATTRIBUTE, undefined),
      afterHold: readAfterHold(element),
      wheelZoom: element.closest(`[${ZOOM_ON_CONTACT_ATTRIBUTE}]`)
        ? "always"
        : "auto",
      onWheelLeftToPage: canZoom ? sayTheWheelNeedsAKey : undefined,
      onPan: canPan
        ? ({ event, x, y }) => trigger(PAN, event, { x, y })
        : undefined,
      onZoom: canZoom
        ? ({ event, factor, x, y }) => trigger(ZOOM, event, { factor, x, y })
        : undefined,
      // Told, not asked: what comes back is not waited on, and preventing the
      // event does not call the gesture off. `pointerType` because the hand that
      // took the surface is usually answered in kind — a phone vibrates where a
      // mouse has already seen the thing move.
      onGrab: tellsWhenGrabbed
        ? ({ event }) =>
            trigger(GRAB, event, { pointerType: event?.pointerType })
        : undefined,
      onRelease: tellsWhenReleased
        ? ({ event }) =>
            trigger(RELEASE, event, { pointerType: event?.pointerType })
        : undefined,
    });
    return () => {
      closeHint();
      uninstall();
    };
  },
});

const readAfterHold = (element) => {
  const holder = element.closest(`[${AFTER_HOLD_ATTRIBUTE}]`);
  if (!holder) {
    return false;
  }
  const value = holder.getAttribute(AFTER_HOLD_ATTRIBUTE);
  if (value === AFTER_HOLD_KEPT) {
    return AFTER_HOLD_KEPT;
  }
  if (import.meta.dev && value !== "" && value !== "true") {
    console.warn(
      `interactions: ${AFTER_HOLD_ATTRIBUTE}="${value}" is not a value the surface knows. Leave it empty for a wait before every pan, or say "${AFTER_HOLD_KEPT}" for one asked only until the surface is given the hand.`,
    );
  }
  return true;
};
