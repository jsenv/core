/**
 * `interactions`: which interactions an element answers, and with what. The prop,
 * its values and `{ answer, verb, optimistic }`: docs/interactions.md.
 *
 * This module holds the registry and no detector of its own: navi registers its
 * own through `defineInteractionDetector`, the way an application does (see
 * interactions.js).
 *
 * - A detector claims a SET of names, because interactions that share an input
 *   have to be arbitrated together: a swipe, a hold and a click dispute the same
 *   press.
 * - An interaction navi makes is DISPATCHED as an event of its own name, bubbling
 *   and cancelable, chained to the event it was read from. That is what puts it in
 *   the event an action receives, and what lets an ancestor say "not this time"
 *   with `preventDefault`.
 * - Everything goes through the gate of the nearest control, a callback included.
 */

import { chainEvent } from "@jsenv/dom";
import { useLayoutEffect } from "preact/hooks";

import { reportErrorIfNobodyDisplaysIt } from "../../action/action_error_report.js";
import { isWriteVerb, peekNetworkPolicy } from "../../action/network_policy.js";
import { warnUnknownOptions } from "../../utils/warn_unknown_options.js";
import { triggerNaviCommand } from "../commands.js";
import { findNearestControlHost } from "../control_dom.js";
import {
  dispatchRequestAction,
  watchActionCompletion,
} from "../rules/control_action.js";
import { dispatchRequestInteraction } from "../rules/control_interaction.js";
import {
  dispatchRequestSetUIState,
  getUIStateFromElement,
} from "../ui_state_dom.js";
import { sayHeldByNetworkPolicy } from "./interaction_refusal.js";

const detectors = [];

/**
 * Registers something that knows when an interaction happened, so that its names
 * work in `interactions` like navi's own.
 *
 * @param {object} definition
 * @param {string} definition.name For debugging and dev warnings.
 * @param {(type: string) => boolean} definition.claims Whether this detector
 *   reads that interaction name.
 * @param {(claimedTypes: string[], interactions: object) => object|null} [definition.implies]
 *   Interactions that come with the ones declared. What the caller declared wins.
 * @param {(element: Element, trigger: Function, context: object) => (void|Function)} definition.setup
 *   Called ONCE per element, not per render. Returns how to undo it.
 *
 *     setup: (element, trigger) => {
 *       const onClick = (event) => trigger(event);
 *       element.addEventListener("click", onClick);
 *       return () => {
 *         element.removeEventListener("click", onClick);
 *       };
 *     }
 *
 *   `trigger(type, originalEvent, detail)` says the interaction happened;
 *   `trigger(event)` is enough when a single name of the detector is declared. An
 *   event that already bears the interaction's name is not dispatched again.
 *
 *   It returns null when NOTHING RAN (the gate refused, no control to ask, the
 *   event was prevented), else a promise that settles as the effect does. A
 *   rejection is reported as an unhandled error unless `claimsRefusals`; rejecting
 *   with nothing is a silent refusal.
 *
 *   `context` holds:
 *   - `types`: the claimed names declared on this element;
 *   - `readConfig(attribute, defaultValue)`: a number read off the element or the
 *     nearest ancestor carrying the attribute;
 *   - `commandOf(type)`: the navi command the interaction answers with, if any;
 *   - `isRefused(type)`, `isDeclared(type)`, `isHeldByNetworkPolicy(type)`,
 *     `isOptimistic(type, detail)`: read from the latest render, so ask them when
 *     they matter, never at setup. `isDeclared` answers for any name, claimed or
 *     not. A gesture asks `isHeldByNetworkPolicy` before anything moves; one that
 *     does not ask is still held when the interaction happens.
 * @param {(type: string) => boolean} [definition.claimsRefusals] Whether this
 *   detector says itself what that interaction's callback rejected with.
 * @param {(type: string) => boolean} [definition.refusable] Whether that
 *   interaction can be declared `"refuse"`, which the detector then answers.
 * @param {boolean} [definition.disputesPress] Whether its interactions are still
 *   deciding what a press is while the finger is down. A control acting on the
 *   press then waits for the click.
 */
export const defineInteractionDetector = (definition) => {
  detectors.push(definition);
};

const REQUEST_ACTION = "request_action";
const REQUEST_UI_ACTION = "request_ui_action";
// Not an effect but the absence of one, answered by the detector that reads the
// interaction rather than from here.
const REFUSE = "refuse";

// A value declared as `{ answer, verb, optimistic }` rather than as its answer
// alone: everything reading what an interaction DOES reads the answer.
const DECLARATION_KEY_SET = new Set(["answer", "verb", "optimistic"]);
const isDeclarationObject = (value) =>
  value !== null && typeof value === "object";
const answerOf = (value) => (isDeclarationObject(value) ? value.answer : value);
const commandOf = (value) => {
  const answer = answerOf(value);
  return typeof answer === "string" && answer.startsWith("--navi-")
    ? answer
    : null;
};
// Asked when it matters, never remembered: the policy comes and goes while the
// listeners stay where they are.
const isHeldByNetworkPolicy = (value) =>
  isDeclarationObject(value) &&
  isWriteVerb(value.verb) &&
  peekNetworkPolicy() !== null;

/**
 * The interactions as declared, plus the ones they imply, minus the ones turned
 * off.
 *
 * A falsy effect means "not this one", so an interaction can be declared under a
 * condition — `{ swipe_right: canArchive && archive }` — without the caller
 * having to build the object in two steps.
 */
export const resolveInteractions = (interactions) => {
  if (!interactions) {
    return null;
  }
  let resolved = interactions;
  for (const detector of detectors) {
    if (!detector.implies) {
      continue;
    }
    const claimedTypes = Object.keys(resolved).filter(detector.claims);
    if (claimedTypes.length === 0) {
      continue;
    }
    const implied = detector.implies(claimedTypes, resolved);
    if (implied) {
      // Declared last so it wins: an implication is a default, and a caller who
      // said what that interaction does has already answered.
      resolved = { ...implied, ...resolved };
    }
  }
  const kept = {};
  let keptSome = false;
  for (const type of Object.keys(resolved)) {
    // `{ answer: canArchive && archive, verb }` is "not this one" as surely as
    // the answer written alone.
    if (answerOf(resolved[type])) {
      kept[type] = resolved[type];
      keptSome = true;
    }
  }
  if (!keptSome) {
    return null;
  }
  resolved = kept;
  if (import.meta.dev) {
    for (const type of Object.keys(resolved)) {
      const value = resolved[type];
      if (isDeclarationObject(value)) {
        warnUnknownOptions(
          `interactions "${type}"`,
          value,
          DECLARATION_KEY_SET,
        );
        if (value.verb !== undefined && !isWriteVerb(value.verb)) {
          console.warn(
            `interactions "${type}": "verb" says what the answer writes — "POST", "PUT", "PATCH" or "DELETE" — and "${value.verb}" is none of them, so nothing holds it under a network policy.`,
          );
        }
      }
      const detector = detectors.find((candidate) => candidate.claims(type));
      if (detector) {
        if (answerOf(value) === REFUSE && !detector.refusable?.(type)) {
          console.warn(
            `interactions: "${type}" is declared "refuse", and "${detector.name}" has no refusal to give — it reads the interaction and tells that it happened, which is all it can do. Give "${type}" something to do, or take it off.`,
          );
        }
        continue;
      }
      console.warn(
        `interactions: nothing knows how to detect "${type}". Register a detector for it with defineInteractionDetector, or use one of the interactions navi detects (${detectors.map((detector) => detector.name).join(", ")}).`,
      );
    }
  }
  return resolved;
};

/**
 * Whether the declared interactions are still deciding what the press is. A control
 * that acts on `mousedown` then waits for the `click`, which the browser only
 * delivers if the press stayed a press: answered on the spot, it would both take an
 * answer the user never gave and prevent the gesture from forming.
 */
export const interactionsDisputeThePress = (interactions) => {
  if (!interactions) {
    return false;
  }
  for (const type of Object.keys(interactions)) {
    if (!answerOf(interactions[type])) {
      // Same as resolveInteractions: a falsy effect means "not this one".
      continue;
    }
    for (const detector of detectors) {
      if (detector.disputesPress && detector.claims(type)) {
        return true;
      }
    }
  }
  return false;
};

/**
 * Installs the detectors for the interactions declared on an element, and takes
 * them down when they change or when it goes away.
 *
 * The control is found from the element (itself, an ancestor, or the one control it
 * wraps), which is what lets `interactions` live on a Box. Set up once per element:
 * WHEN an interaction happens is wired at mount, what it DOES is read through the
 * ref, so it is always the caller's latest render.
 *
 * @param {{current: Element}} ref The element the interactions are read on, and
 *   the one that moves under a swipe.
 * @param {{current: object|null}} interactionsRef What `resolveInteractions`
 *   returned, kept current by the caller.
 */
export const useInteractionsEffect = (ref, interactionsRef) => {
  // Which detectors to install, and under which names: the only change that has to
  // take everything down and put it back.
  const names = interactionsRef.current
    ? Object.keys(interactionsRef.current).sort().join(",")
    : "";

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !names) {
      return undefined;
    }
    const interactionsNow = () => interactionsRef.current || {};

    // Answers one interaction, and reports back what became of it: null when
    // nothing ran at all, else a promise that mirrors the effect (see the
    // trigger contract on defineInteractionDetector).
    const perform = (type, interactionEvent, detector) => {
      const declared = interactionsNow()[type];
      const effect = answerOf(declared);
      if (!effect) {
        return null;
      }
      if (effect === REFUSE) {
        // Nothing to run: a refusal is answered where the interaction is READ,
        // before it happens. A detector that asked (isRefused) never gets here, and
        // one that did not is told by the dev warning in resolveInteractions.
        return null;
      }
      if (isHeldByNetworkPolicy(declared)) {
        // A gesture's detector asks before anything moves; this is a shortcut,
        // a hold, or a policy that came on while the hand was down.
        sayHeldByNetworkPolicy(element);
        return null;
      }
      const controlHost = findNearestControlHost(element);
      const name = `interaction "${type}"`;
      if (effect === REQUEST_ACTION) {
        if (!controlHost) {
          if (import.meta.dev) {
            console.warn(
              `interactions: "${type}" asks for an action, but there is no control around it to ask. Put the interaction on a control (or on a box that wraps exactly one), or give it a callback.`,
            );
          }
          return null;
        }
        // "auto" rather than an action of our own: which action this is belongs
        // to the control, and it resolves it to whatever its `action` prop bound
        // (see onnavi_action_allowed).
        const completion = watchActionCompletion(controlHost, () =>
          dispatchRequestAction(controlHost, {
            event: interactionEvent,
            name,
            action: "auto",
            requester: controlHost,
          }),
        );
        if (completion.result === false) {
          // The gate turned the request down and has said why where it happened.
          return null;
        }
        if (!completion.isRunning) {
          // Synchronous: it is already done, and done is not refused.
          return settled(Promise.resolve());
        }
        return settled(
          new Promise((resolve, reject) => {
            completion.whenSettled((outcome) => {
              if (outcome.error) {
                reject(outcome.error);
              } else if (outcome.aborted) {
                // It did not happen, and nothing went wrong to say: a refusal
                // without a word.
                reject(undefined);
              } else {
                resolve(outcome.data);
              }
            });
          }),
        );
      }
      if (effect === REQUEST_UI_ACTION) {
        if (!controlHost) {
          if (import.meta.dev) {
            console.warn(
              `interactions: "${type}" asks for a ui action, but there is no control around it to ask.`,
            );
          }
          return null;
        }
        // The value it already holds, set again: a ui action is what says the
        // user acted, and everything listening for one (a command, a group
        // above) hears it whether or not the value moved.
        let allowed = false;
        dispatchRequestInteraction(controlHost, {
          event: interactionEvent,
          name,
          allowed: () => {
            allowed = true;
            dispatchRequestSetUIState(
              controlHost,
              getUIStateFromElement(controlHost),
              { event: interactionEvent },
            );
          },
        });
        return allowed ? settled(Promise.resolve()) : null;
      }
      const command = commandOf(declared);
      let ran = false;
      let returnValue;
      const run = () => {
        ran = true;
        returnValue = command
          ? triggerNaviCommand(element, command, interactionEvent, {
              untilLanded: interactionEvent.detail?.untilLanded,
            })
          : effect(interactionEvent);
      };
      // A control taken out of the document has no gate left to ask, and what
      // still arrives for it runs on the caller's word: a held finger is
      // followed after the button it pressed was swapped away (see
      // interaction_press.js).
      if (controlHost && controlHost.isConnected) {
        // Through the gate even for a callback of the caller's: a disabled or
        // read-only control must answer a swipe the way it answers a click, and
        // it is the control that knows it is.
        dispatchRequestInteraction(controlHost, {
          event: interactionEvent,
          name,
          allowed: run,
        });
      } else {
        run();
      }
      if (!ran) {
        return null;
      }
      const pending =
        returnValue && typeof returnValue.then === "function"
          ? returnValue
          : Promise.resolve(returnValue);
      if (detector.claimsRefusals?.(type)) {
        return settled(pending);
      }
      return reportUnclaimed(pending);
    };

    const cleanups = [];
    for (const detector of detectors) {
      const types = Object.keys(interactionsNow()).filter(detector.claims);
      if (types.length === 0) {
        continue;
      }
      const trigger = (typeOrEvent, originalEvent, detail) => {
        if (typeof typeOrEvent !== "string") {
          // trigger(event): the type is the detector's own, which only makes
          // sense when it has exactly one here.
          if (types.length !== 1) {
            throw new Error(
              `trigger(event) needs a single interaction to be unambiguous, and "${detector.name}" has ${types.length} here (${types.join(", ")}). Name it: trigger(type, event, detail).`,
            );
          }
          return trigger(types[0], typeOrEvent);
        }
        const type = typeOrEvent;
        if (originalEvent?.type === type) {
          // The interaction IS that event — a native one. Dispatching a second
          // event of the same name would be answering the same thing twice.
          return perform(type, originalEvent, detector);
        }
        const interactionEvent = new CustomEvent(type, {
          detail: { ...detail, event: originalEvent },
          bubbles: true,
          cancelable: true,
        });
        // The event the interaction was read from stays reachable from it:
        // `findEvent(actionEvent, "pointerdown")` still finds the press a hold
        // was made of.
        chainEvent(interactionEvent, originalEvent);
        if (!element.dispatchEvent(interactionEvent)) {
          return null;
        }
        return perform(type, interactionEvent, detector);
      };
      const cleanup = detector.setup(element, trigger, {
        types,
        readConfig: (attribute, defaultValue) =>
          readNumberFromDom(element, attribute, defaultValue),
        commandOf: (type) => commandOf(interactionsNow()[type]),
        isRefused: (type) => answerOf(interactionsNow()[type]) === REFUSE,
        isDeclared: (type) => Boolean(answerOf(interactionsNow()[type])),
        isHeldByNetworkPolicy: (type) =>
          isHeldByNetworkPolicy(interactionsNow()[type]),
        isOptimistic: (type, detail) => {
          const value = interactionsNow()[type];
          if (!isDeclarationObject(value)) {
            return false;
          }
          const { optimistic } = value;
          if (typeof optimistic === "function") {
            // Decided per outcome, by what it answers: asked without one (a
            // setup check), the declaration is what counts.
            return detail ? Boolean(optimistic(detail)) : true;
          }
          return Boolean(optimistic);
        },
      });
      if (typeof cleanup === "function") {
        cleanups.push(cleanup);
      }
    }
    return () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
    // `names` alone: what a detector DOES is read live off the ref, so a render
    // that changes only that must not take the wiring down and put it back.
  }, [names]);
};

// A rejection already said where it happened (a validation message on the
// control, a refusal the detector draws), or a refusal said with nothing. The
// promise handed out keeps rejecting, for a detector that has something to undo,
// but it is not "unhandled".
const settled = (promise) => {
  promise.catch(() => {});
  return promise;
};
// A caller's callback rejecting is the caller's error: swallowed, a TypeError in a
// swipe's callback would be a row coming back in silence. So it goes where every
// error nothing displays goes (see action_error_report.js). A detector still hears
// it through the promise handed out.
const reportUnclaimed = (promise) => {
  promise.catch((error) => {
    if (error === undefined || error === null) {
      return;
    }
    reportErrorIfNobodyDisplaysIt(error);
  });
  return promise;
};

const readNumberFromDom = (element, attribute, defaultValue) => {
  const holder = element.closest(`[${attribute}]`);
  if (!holder) {
    return defaultValue;
  }
  const value = parseFloat(holder.getAttribute(attribute));
  if (isNaN(value)) {
    return defaultValue;
  }
  return value;
};
