/**
 * A press that says something by NOT moving.
 *
 * A finger landing on an element is ambiguous — it may be a tap, a scroll, a
 * swipe — and the one unambiguous signal a finger can give is staying still:
 * travel is exactly what a scroll looks like, so it cannot be the sign. This
 * owns that wait, and only that: what the press then means (an object picked
 * up, a menu opened) belongs to whoever asked for it.
 *
 * The wait also has to hold off the system's own answer to the same gesture: a
 * FINGER held long enough IS the context-menu gesture, and Android's menu (around
 * 500ms) with the word under the finger selected, or iOS's callout, lands a tenth
 * of a second after the press was answered here. What of that is an event — the
 * menu, and the selection outside iOS — is refused below; what is not (iOS
 * selecting the word under the finger) is a stylesheet the caller writes on its
 * own elements — `-webkit-touch-callout: none` has to be true before the finger
 * lands, so it cannot be set from here.
 *
 * THE REFUSAL LASTS THE PRESS, NOT THE WAIT. The system's delay is the longer of
 * the two, so between the moment this wait gives up and the moment the finger
 * leaves there is a stretch where the menu is still coming — and the press is
 * abandoned far more often than it is held: the finger drifts, another gesture
 * takes the pointer, the browser takes the touch. Given back there, the refusal
 * is given back to a finger that is still down, and the menu it was there for is
 * exactly what arrives. So the finger holds the refusal until it leaves, and the
 * caller holds it for as long as what the press started is still going; the last
 * of the two to let go is what ends it.
 *
 * A mouse is a different matter and is left alone: its context menu comes from
 * the other button, not from this press, and refusing it would take the browser's
 * menu away from an element for no reason.
 */

/* How long the refusal outlives a touch the browser has taken for itself: enough
   to cover the menu that follows the taking (a tenth of a second, on both
   systems), and short enough that the hand cannot have started something else in
   it. */
const MENU_GRACE_AFTER_CANCEL = 300;

/* The presses a gesture has taken, and the holds still counting on each. Keyed
   by the `pointerdown` itself: every listener of one press is handed that same
   object, so a hold asked for further along the dispatch that took the press is
   told as surely as one already counting. */
const takenPressSet = new WeakSet();
const holdGiveUpsByPress = new WeakMap();

/* The gestures of a press that have not formed yet, told when a hold fires on
   it. The same press is read by every element it bubbles through, and a finger
   that has not moved has ruled none of them out: a row held still, inside a box
   that is swiped, would be followed by the box at the first pixel after the
   hold. */
const heldCallbacksByPress = new WeakMap();

/**
 * Tells a gesture still waiting for its first movement that the press has
 * turned out to be a hold, whichever element the hold was asked for on.
 *
 * Not for a gesture already formed: the movement that formed it is what a hold
 * gives up on, so the two cannot meet.
 *
 * @param {PointerEvent} pressEvent The `pointerdown` both are reading.
 * @param {() => void} callback
 * @returns {() => void} Stops listening.
 */
export const onPressBecomesHold = (pressEvent, callback) => {
  let heldCallbacks = heldCallbacksByPress.get(pressEvent);
  if (!heldCallbacks) {
    heldCallbacks = new Set();
    heldCallbacksByPress.set(pressEvent, heldCallbacks);
  }
  heldCallbacks.add(callback);
  return () => {
    heldCallbacks.delete(callback);
  };
};

/**
 * A gesture takes the press: the pointer is captured on `element`, and every
 * hold waiting on that press gives up — whatever the press turned out to be, it
 * is that gesture and not a hold.
 *
 * Said here rather than left to the capture, because the browser announces a
 * capture only when it MOVES. A finger lands already captured to what it touched
 * (see implicitCaptureHolder below): a gesture taking that same element changes
 * nothing the browser reports, and a hold listening for the capture alone
 * answers in the middle of the gesture that took its press.
 *
 * @param {PointerEvent} pressEvent The `pointerdown` of the press taken.
 * @param {Element} element What holds the pointer from here.
 */
export const takePress = (pressEvent, element) => {
  element.setPointerCapture(pressEvent.pointerId);
  takenPressSet.add(pressEvent);
  const holdGiveUps = holdGiveUpsByPress.get(pressEvent);
  if (!holdGiveUps) {
    return;
  }
  for (const giveUp of [...holdGiveUps]) {
    giveUp();
  }
};

/**
 * Waits for a press to be held still, then tells the caller.
 *
 * @param {PointerEvent} pressEvent The `pointerdown` that may become a hold.
 * @param {object} options
 * @param {number} [options.delay=400] How long (ms) the pointer must stay down.
 *   Kept under the system context-menu delay so the press is answered before
 *   the menu would have opened.
 * @param {number} [options.slop=8] How far (px) the pointer may drift during
 *   the wait — beyond it the finger is going somewhere, and a press answered in
 *   passing is a press nobody made.
 * @param {function} [options.onPressStart] The wait began (a cue that the press
 *   counts).
 * @param {function} [options.onPressCancel] The pointer moved or lifted before
 *   the wait was over, or another gesture took the press (see takePress).
 * @param {(pressEvent: PointerEvent, handle: {endPress: () => void}) => void} options.onPressHeld
 *   The wait completed. Whatever the press now means outlives this call — an
 *   object is being carried, a menu is open under the finger — so the caller
 *   owns the end of it and says when with `endPress`. That is the caller's half
 *   of what gives the context menu back; the finger leaving is the other half,
 *   and both have to have happened (see the top of this file).
 * @returns {{ cancel: () => void }}
 */
export const waitForPressHeld = (
  pressEvent,
  { delay = 400, slop = 8, onPressStart, onPressCancel, onPressHeld },
) => {
  const { pointerId, clientX, clientY } = pressEvent;

  /* The one capture that says nothing about the press. A finger is given a
     capture the moment it lands, by the browser and to the element it landed
     on, without anybody asking — and it is announced like any other, just
     before the first pointer event that follows. EVERY touch press has it, so it
     cannot be read as this one having been settled: read that way, the wait
     dies at the first pixel of a finger that was only resting on the glass,
     which is what a finger does. A mouse or a pen is given none.
     Known from the press, never asked with hasPointerCapture: the capture goes
     to the deepest element under the finger, and inside a shadow tree (the
     inner editor of every <input> and <textarea>, any web component) the
     element the page sees answers false, while the announcement reaches the
     page retargeted to it. */
  const implicitCaptureHolder =
    pressEvent.pointerType === "touch" ? pressEvent.target : null;

  const pressCleanupCallbacks = [];
  // Who is still holding the refusal. The finger holds it because the finger is
  // what the system's menu answers; the caller holds it from the moment the press
  // is handed over until it says the press is over.
  let fingerHoldsPress = pressEvent.pointerType === "touch";
  let answerHoldsPress = false;
  const endPressWhenNobodyHoldsIt = () => {
    if (fingerHoldsPress || answerHoldsPress) {
      return;
    }
    for (const pressCleanupCallback of pressCleanupCallbacks) {
      pressCleanupCallback();
    }
    pressCleanupCallbacks.length = 0;
  };
  const endPress = () => {
    answerHoldsPress = false;
    endPressWhenNobodyHoldsIt();
  };

  /* A FINGER held down is the system's own context-menu gesture, and the menu it
     raises, with the word it selects, lands on top of the answer this press was
     already given. A MOUSE is not: its context menu comes from the other button,
     has nothing to do with this press, and is the user asking for the browser's
     menu — so it is left alone, and only a touch press refuses it.
     The listeners go on window, in capture: what answers the press may cover the
     page (a drag backdrop, a popup), and both events are then aimed at that
     instead of at the element pressed. Which is also why the pressed element's
     own `user-select: none` does not cover the selection: the word selected is
     the one under the finger when the system answers, in what the hold opened.
     The drag of a link or an image is one more answer to the same held finger
     (Chrome on Android starts it before a hold completes, and cancels the
     pointer as it does), refused the same way. */
  if (pressEvent.pointerType === "touch") {
    const preventSystemAnswer = (event) => {
      event.preventDefault();
    };
    window.addEventListener("contextmenu", preventSystemAnswer, true);
    window.addEventListener("selectstart", preventSystemAnswer, true);
    window.addEventListener("dragstart", preventSystemAnswer, true);
    /* The finger letting go, watched for the length of the press rather than for
       the length of the wait: the wait can be over long before the hand is.
       A pointerCANCEL is not the hand letting go, it is the browser saying it is
       taking the touch for a gesture of its own — and on a press that stayed
       still, that gesture IS the menu. Nothing then says when the finger leaves
       (a cancelled touch gets no end of its own), so the refusal is held a moment
       longer, which is the moment the menu comes in. */
    let menuGraceTimeout;
    const onPressPointerEnd = (pointerEndEvent) => {
      if (pointerEndEvent.pointerId !== pointerId) {
        return;
      }
      if (pointerEndEvent.type === "pointercancel") {
        menuGraceTimeout = setTimeout(() => {
          fingerHoldsPress = false;
          endPressWhenNobodyHoldsIt();
        }, MENU_GRACE_AFTER_CANCEL);
        return;
      }
      fingerHoldsPress = false;
      endPressWhenNobodyHoldsIt();
    };
    window.addEventListener("pointerup", onPressPointerEnd, true);
    window.addEventListener("pointercancel", onPressPointerEnd, true);
    pressCleanupCallbacks.push(() => {
      clearTimeout(menuGraceTimeout);
      window.removeEventListener("contextmenu", preventSystemAnswer, true);
      window.removeEventListener("selectstart", preventSystemAnswer, true);
      window.removeEventListener("dragstart", preventSystemAnswer, true);
      window.removeEventListener("pointerup", onPressPointerEnd, true);
      window.removeEventListener("pointercancel", onPressPointerEnd, true);
    });
  }

  const countdownCleanupCallbacks = [];
  const endCountdown = () => {
    for (const countdownCleanupCallback of countdownCleanupCallbacks) {
      countdownCleanupCallback();
    }
    countdownCleanupCallbacks.length = 0;
  };

  const timeout = setTimeout(() => {
    endCountdown();
    // Whatever the press now means outlives the wait, so it holds the refusal
    // from here until the caller says it is over.
    answerHoldsPress = true;
    // Before the answer: what the hold starts may read this same press.
    const heldCallbacks = heldCallbacksByPress.get(pressEvent);
    if (heldCallbacks) {
      for (const heldCallback of [...heldCallbacks]) {
        heldCallback();
      }
    }
    onPressHeld(pressEvent, { endPress });
  }, delay);
  countdownCleanupCallbacks.push(() => {
    clearTimeout(timeout);
  });

  // The wait is over and the press is not: the finger may still be down, and the
  // menu it is about to be answered with is the one being refused — so endPress
  // here says the answer lets go, and the refusal outlives it until the hand does.
  const cancelPress = (pointerEvent) => {
    endCountdown();
    endPress();
    onPressCancel?.(pointerEvent);
  };
  const onPointerMove = (pointerMoveEvent) => {
    if (pointerMoveEvent.pointerId !== pointerId) {
      return;
    }
    const xDrift = Math.abs(pointerMoveEvent.clientX - clientX);
    const yDrift = Math.abs(pointerMoveEvent.clientY - clientY);
    if (xDrift < slop && yDrift < slop) {
      return;
    }
    // The finger is going somewhere: it is scrolling the page, or running down
    // the list. Letting the countdown survive would answer a press in passing.
    cancelPress(pointerMoveEvent);
  };
  const onPointerEnd = (pointerEndEvent) => {
    if (pointerEndEvent.pointerId !== pointerId) {
      return;
    }
    cancelPress(pointerEndEvent);
  };
  // Somebody else settled what this press is, and whatever it turned out to be,
  // it is not a hold. Two waits on one press is the ordinary case rather than an
  // odd one: an element that can be picked up AND held answers a finger with two
  // delays, the shorter one wins, and without this the longer one would answer a
  // hundred milliseconds into the carry. A gesture says it with takePress. Both
  // ways of hearing it go with the countdown, so the gesture THIS wait starts
  // (which takes the press from inside onPressHeld) never reaches them.
  let holdGiveUps = holdGiveUpsByPress.get(pressEvent);
  if (!holdGiveUps) {
    holdGiveUps = new Set();
    holdGiveUpsByPress.set(pressEvent, holdGiveUps);
  }
  holdGiveUps.add(cancelPress);
  // A gesture that captures the pointer without takePress: heard only when the
  // capture moves, the one it takes on the implicit holder being
  // indistinguishable from the browser's (see takePress).
  const onGotPointerCapture = (captureEvent) => {
    if (captureEvent.pointerId !== pointerId) {
      return;
    }
    if (captureEvent.target === implicitCaptureHolder) {
      // The capture the press was born with, not one somebody took (see above).
      return;
    }
    cancelPress(captureEvent);
  };
  // On window rather than on the element: the finger can leave it, and the
  // element itself can be taken out of the document while the press is waiting.
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerEnd);
  window.addEventListener("pointercancel", onPointerEnd);
  window.addEventListener("gotpointercapture", onGotPointerCapture, true);
  countdownCleanupCallbacks.push(() => {
    holdGiveUps.delete(cancelPress);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerEnd);
    window.removeEventListener("pointercancel", onPointerEnd);
    window.removeEventListener("gotpointercapture", onGotPointerCapture, true);
  });

  if (takenPressSet.has(pressEvent)) {
    // Taken before this wait was asked for, by a listener earlier in the same
    // dispatch: over before it began.
    cancelPress();
  } else {
    onPressStart?.(pressEvent);
  }

  return {
    cancel: () => {
      endCountdown();
      endPress();
    },
  };
};
