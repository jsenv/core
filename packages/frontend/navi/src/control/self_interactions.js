/**
 * `selfInteractions` and `whenSelfInteractionsBlocked`: the interactions an element
 * takes for itself inside a zone that belongs to another control (a chip's cross in
 * a pressable row). When to use which, and `standalone` beside them:
 * docs/interactions.md.
 *
 * The claim is a list, and required: what is not named stays the zone's. Claiming
 * every gesture at once would be a hole in a carried card, at the place one grabs.
 *
 * It stands for three guards on one press, which an application gets wrong by hand:
 * the pointerdown where gestures are arbitrated, the mousedown where a picker opens,
 * the click where it opens when a gesture disputed the press.
 *
 * Where the zone is disabled or read-only, the question is whether the affordance
 * writes to the control it sits in: it does, and it goes (`"hide"`, the default) or
 * stays and refuses in its own words (`"refuse"`); it does not, and it is let
 * through (`"ignore"`).
 *
 * Whatever the mode, the affordance's own handler runs from inside its own gate
 * rather than from the DOM: an `onClick` would otherwise go off from a button drawn
 * greyed.
 */

import { useContext } from "preact/hooks";

import { DisabledContext, ReadOnlyContext } from "./control_context.js";

/**
 * The whole claim, in the DOM, on any element — a `<button>` an application
 * draws itself as much as a navi control. It is read from the outside and
 * nowhere else: by the controls above (below), and by the gesture readers
 * (@jsenv/dom's DRAG_EXCLUDED_SELECTOR and DRAG_IGNORED_SELECTOR), which is why
 * one attribute is enough and the `selfInteractions` prop only writes it.
 *
 * A space-separated list, so every reader picks its own word out of it with the
 * attribute selector the DOM already has for that: `[data-self-interactions~=
 * "drag"]`. Nobody parses anything, and a reader that knows nothing of the other
 * words is unaffected by them.
 */
export const SELF_INTERACTIONS_ATTRIBUTE = "data-self-interactions";

/**
 * Every word an element may claim. Small on purpose: a word exists here because
 * something reads it, and a reader is a whole family of gestures, not an event
 * name. `"click"` is the press-to-act chain (navi's own interaction gate, which
 * a keyboard activation goes through too); `"drag"` is being picked up or
 * carried (@jsenv/dom). `"*"` is all of them, present and future.
 */
const SELF_INTERACTION_SET = new Set(["click", "drag"]);
const ALL_SELF_INTERACTIONS = "*";

/**
 * The value to write in the DOM, and the one place a malformed claim is caught:
 * a word nobody reads is silent forever otherwise, which is exactly the trap
 * this API exists to remove.
 */
export const selfInteractionsAttributeValue = (selfInteractions) => {
  if (import.meta.dev) {
    if (selfInteractions === true) {
      console.warn(
        `selfInteractions must say WHICH interactions are this element's own, as a list: selfInteractions="click". Read as "${ALL_SELF_INTERACTIONS}" for now, which takes every gesture — including the drag of whatever the element sits in.`,
      );
    } else if (typeof selfInteractions === "string") {
      for (const word of selfInteractions.trim().split(/\s+/)) {
        if (word !== ALL_SELF_INTERACTIONS && !SELF_INTERACTION_SET.has(word)) {
          console.warn(
            `"${word}" is not an interaction an element can claim. Known: ${[...SELF_INTERACTION_SET].join(", ")}, ${ALL_SELF_INTERACTIONS}.`,
          );
        }
      }
    }
  }
  return typeof selfInteractions === "string"
    ? selfInteractions
    : ALL_SELF_INTERACTIONS;
};

const selfInteractionSelector = (interaction) =>
  `[${SELF_INTERACTIONS_ATTRIBUTE}~="${interaction}"],[${SELF_INTERACTIONS_ATTRIBUTE}~="${ALL_SELF_INTERACTIONS}"]`;

// What navi's own interaction gate answers to. The press-to-act chain is one
// thing said at three moments (pointerdown, mousedown, click), and a keyboard
// activation is a click too — so one word covers the lot.
const CLICK_SELECTOR = selfInteractionSelector("click");

/**
 * Whether `event` was aimed at an element below this control that claims the
 * press — in which case the control is not what the press was for and must not
 * answer it.
 *
 * Read from the event's target rather than from a mark left by a handler: the
 * question is "who is this press for", and the DOM between the pointer and the
 * control is the whole answer. Nothing is asked of the element itself, which is
 * what lets it be anything — a button, a link, a field, a bare element.
 *
 * The closest element CLAIMING THE PRESS wins, not the closest one claiming
 * anything: an affordance that took only the drag is transparent here, exactly
 * as it is to the drag readers when it took only the click.
 *
 * @param {Event} event The gesture being arbitrated.
 * @param {Element} controlHost The control asking whether the press is its own.
 * @param {Element} [requester] Who asked this control to act, when someone did
 *   — the source of a command, typically. The claim answers "was this press
 *   yours or the affordance's"; it says nothing about a request that affordance
 *   is making, and the answer there is always yes.
 */
export const isAimedAtSelfInteractionsBelow = (
  event,
  controlHost,
  requester,
) => {
  const target = event?.target;
  if (!target || typeof target.closest !== "function") {
    return false;
  }
  if (event.type === "keydown" || event.type === "keyup") {
    // A key is no press: the claim is the pointer's. An Escape pressed while
    // the focus rests on the claimer asks the controls around it — the sheet
    // it sits in closing.
    return false;
  }
  const claimer = target.closest(CLICK_SELECTOR);
  if (!claimer) {
    return false;
  }
  // The claim is against what is ABOVE it: the control that IS the claimer, and
  // any control living inside it, are being aimed at like anything else.
  if (claimer === controlHost || claimer.contains(controlHost)) {
    return false;
  }
  // The claimer is the one asking. Its claim took the press so IT would decide
  // what the press means, and this is that decision arriving — a clear cross
  // sending "--navi-clear" to the field it sits in. Stepping back here would be
  // the control refusing the very request the claim exists to let through.
  if (requester && (claimer === requester || claimer.contains(requester))) {
    return false;
  }
  // From the root rather than the host: a layered control (a picker holding an
  // input) has its gate on the input, and what the application drew sits beside
  // it, not in it.
  const controlRoot = controlHost.closest("[navi-control]") || controlHost;
  return controlRoot.contains(claimer);
};

/**
 * Whether the disabled and read-only of the zone around this element are about
 * its own interactions at all — see the modes at the top of this file.
 */
export const selfInteractionsIgnoreBlock = (props) =>
  props.whenSelfInteractionsBlocked === "ignore";

/**
 * Whether the affordance has nothing left to offer where it sits: it writes to
 * the control around it, and that control cannot be written to, so it goes.
 *
 * Read from disabled and read-only alone. Busy is not a block — it is read-only
 * that blocks, which a running action sets on its way (see readOnlyBase in
 * control_hooks.jsx); a zone busy without being read-only is a zone whose
 * interactions still work.
 */
export const useSelfInteractionsHidden = (props) => {
  const disabled = useContext(DisabledContext);
  const readOnly = useContext(ReadOnlyContext);
  const { selfInteractions, whenSelfInteractionsBlocked } = props;
  if (!selfInteractions) {
    return false;
  }
  if (
    whenSelfInteractionsBlocked &&
    whenSelfInteractionsBlocked !== "hide" // "refuse" stays and says why, "ignore" is not concerned
  ) {
    return false;
  }
  return Boolean(disabled || readOnly);
};
