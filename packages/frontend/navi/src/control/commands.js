import { chainEvent, dispatchCustomEvent } from "@jsenv/dom";

import {
  navBack,
  navBackTo,
  navTo,
} from "../nav/browser_integration/browser_integration.js";
import { afterPopupLift } from "../layout/popup_lift.js";
import { linkAsksToOpen } from "../nav/browser_integration/link_open.js";
import { linkAsksForReplace } from "../nav/browser_integration/link_replace.js";
import { linkAsksForReturn } from "../nav/browser_integration/link_return.js";
import { readRouteTransitionRequest } from "../nav/route_transition_request.js";
import { sendCommandedChange } from "./commanded_change.js";
import {
  findClosestControlWithAction,
  findControlHost,
  findControlRoot,
  getParentControl,
  isControlRoot,
} from "./control_dom.js";
import { readControlValue } from "./control_value.js";
import {
  dispatchRequestAction,
  runWhenActionSucceeded,
  watchActionCompletion,
} from "./rules/control_action.js";
import { dispatchRequestInteraction } from "./rules/control_interaction.js";
import {
  dispatchRequestClearUIState,
  dispatchRequestResetUIState,
  dispatchRequestSetUIState,
  getUIStateFromElement,
} from "./ui_state_dom.js";
import {
  readUpdateCommandModifiers,
  toggledValue,
} from "./update_command_value.js";

/**
 * Runs a navi command from JS. It is the LAST RESORT for a navi control: its
 * props say the same thing declaratively, read on the press, and go through
 * this very function, so a press that opens, closes, sends, updates or travels
 * needs none of this.
 *
 * ```jsx
 * <Button command="--navi-open" commandFor="note-dialog" value={42}>
 * ```
 *
 * `command` names it (`--navi-x:argument` when it needs an argument),
 * `commandFor` / `navi-command-target` says to whom, the source's own `value`
 * says what it is about (`command-value` when the source has a value meaning
 * something else). Reach for `triggerNaviCommand` when what decides is not a
 * press on a control carrying those props: a long press, the end of a drag, a
 * double-click, a keyboard shortcut, a server answer, an observer — or a press
 * on a plain element. There, `command`/`commandfor` are HTML's own invoker
 * commands, whose `command` event no navi popup listens to (see
 * docs/popup_open.md).
 *
 * @param {Element} element The element asking — the command's source, and the
 *   anchor a popup opens on unless `anchor` says otherwise.
 * @param {string} command
 * @param {Event} event What caused this. Mandatory: it is what makes a command
 *   traceable back to its origin — the debug panel groups everything a gesture
 *   set off under it, and the gates below read it to know whether the default
 *   was already prevented and which mouse button was pressed.
 *
 *   **Forward the event you were handed**, through every function between the
 *   handler and this call. Building a `CustomEvent` when a real gesture exists
 *   throws away what a popup reads: where to give the focus back, the button
 *   pressed, a default already prevented.
 *
 *   A `CustomEvent` is for the originless case (a timer, an action settling, a
 *   signal changing). It names what happened and chains to what preceded it:
 *     const expiredEvent = new CustomEvent("session_expired");
 *     chainEvent(expiredEvent, causeEvent); // when something did precede it
 *     triggerNaviCommand(dialogEl, "--navi-open", expiredEvent);
 * @param {object} [options]
 * @param {boolean} [options.optional] No suitable target is not a warning.
 * @param {any} [options.value] What the command is about, carried to whoever
 *   answers — and, for `--navi-open`/`--navi-toggle`, what the popup is opened
 *   ON: it reaches its `onOpen` before the popup builds anything. Left out, a
 *   source's own value (`<Button value={id}>`) is read instead.
 * @param {Element} [options.anchor] Where a popup this opens should be placed,
 *   when that is not the element asking: a menu opened by a press belongs at the
 *   point the press happened, and the row that was pressed is not that point.
 * @param {(land: () => void) => void} [options.untilLanded] For `--navi-open`:
 *   the popup opens in a hand that may still take it back. Whoever holds its open
 *   state (its `signal`, its `navState`) is told once `land` is called.
 * @param {Element} [options.control] The control the command is about, when the
 *   caller knows it rather than the DOM around the source: a form's own
 *   `command` is about the form, whichever field the send came from. Read by
 *   the commands aimed at a control (`--navi-reset`, `--navi-clear`).
 * @param {Element} [options.requester] Who asked, when that is not the source.
 *   A group triggers its own command from itself — what the command aims at is
 *   read around the group, not around the child — while the gesture was on one
 *   of its children, and what a refusal is about is that child. Same role as
 *   the submit button a form's send names: the action belongs to the control,
 *   the answer is drawn on whoever asked for it.
 */
export const triggerNaviCommand = (element, command, event, options) => {
  const run = resolveNaviCommand(element, command, event, options);
  return run ? run() : false;
};

/**
 * The same command, in its two moments: WHAT it aims at, decided here and now,
 * and what it then does, in the function returned. One caller needs them apart
 * — a button whose command waits for its own action (see the command trigger in
 * ui_state_controller.js) — and it needs it because resolution reads the DOM
 * AROUND the source: the closest expandable, the parent control, the slide it
 * stands in. An action that succeeds has usually re-rendered the tree it was
 * asked from, which is what an action is for, so by then the source is
 * detached: `closest` walks a subtree the popup is no longer in, and a command
 * that had a perfectly good target at the press finds none and is dropped with
 * a warning — the popup stays open over a request that went through.
 *
 * Freezing the target at the press is also what one means by it: the popup
 * pressed in is the popup to close, even when the press is what emptied it.
 * What the command DOES stays live — every handler reads the state it needs
 * inside its implementation, never while resolving.
 *
 * Returns undefined when there is nothing to run (unknown command, no target).
 * See triggerNaviCommand's jsdoc for the parameters.
 */
export const resolveNaviCommand = (
  element,
  command,
  event,
  { optional, value, anchor, requester, control, untilLanded } = {},
) => {
  if (!event) {
    throw new Error(
      `"${command}" triggered without an event: it is mandatory, a command must say what caused it. Forward the gesture that led here, or a CustomEvent naming the cause when no gesture did — see triggerNaviCommand's jsdoc.`,
    );
  }
  const commandHandler =
    NAVI_COMMANDS[command] || NAVI_COMMANDS[commandName(command)];
  if (!commandHandler) {
    console.warn(`Unknown command "${command}"`);
    return undefined;
  }
  // Check for explicit HTML target overrides early so a misconfigured commandfor
  // attribute (id not found) aborts immediately rather than silently falling back
  // to DOM resolution. Handlers receive this info via resolveExplicitTarget().
  const explicitTarget = resolveExplicitTarget(element);
  if (explicitTarget === null) {
    // attribute was present but target not found — already warned inside resolveExplicitTarget
    return undefined;
  }
  const execute = commandHandler(element, event, {
    // Whatever followed the colon: "--navi-go-to-slide:edit" → "edit".
    argument: command.includes(":") ? commandArgument(command) : undefined,
    anchor,
    // What the command is about, said by the caller rather than read off the
    // source: the attribute form has a `value` to read (`<Button value={id}>`),
    // a JS decision has none, and both must be able to say the same thing.
    value,
    requester,
    control,
    untilLanded,
  });
  if (!execute) {
    if (optional) {
      return undefined;
    }
    console.warn(
      `"${command}" triggered on element but no suitable target found`,
      element,
    );
    return undefined;
  }
  const { target, implementation, outlivesTarget } = execute;
  return () => {
    // Aimed at the press, run once an action succeeded (see
    // runWhenActionSucceeded in rules/control_action.js): a target that left
    // the document meanwhile has nobody to answer for it. A popup gone is
    // closed, a field gone has nothing to clear, and the listeners Preact
    // keeps on an unmounted element belong to a component that is gone.
    if (!outlivesTarget && !target.isConnected) {
      return false;
    }
    // The event is how the target takes part in what it was asked to do (a
    // popup closing on --navi-close also has its own things to do); the command
    // itself is the implementation, and it must not depend on someone
    // listening: a command that outlives its target has nobody there.
    const detail = {
      command,
      event,
      source: element,
      implementation,
      value,
      answered: false,
    };
    const dispatched = dispatchCustomEvent(target, "navi_command", detail);
    if (!detail.answered) {
      implementation();
    }
    return dispatched;
  };
};

// Returns the target explicitly declared via HTML attributes (commandfor / navi-command-target),
// or undefined when no such attribute is present.
// Returns null when the attribute is present but the target element was not found (already warned).
// Handlers must check for null explicitly — null || fallback() would silently ignore the error.
const resolveExplicitTarget = (element) => {
  const commandFor = element.getAttribute("commandfor");
  if (commandFor) {
    const target = document.getElementById(commandFor);
    if (!target) {
      console.warn(
        `command triggered on element with commandfor="${commandFor}" but no element with that id found`,
        element,
      );
      return null;
    }
    return target;
  }
  const naviCommandTarget = element.getAttribute("navi-command-target");
  if (naviCommandTarget === "parent-control") {
    const target = resolveFirstParentControl(element);
    return target;
  }
  if (naviCommandTarget === "child-control") {
    const target = resolveFirstChildControl(element);

    return target;
  }
  return undefined;
};
// The control around the source that a command can be about: one holding a
// value of its own. A popup is a control root too (it answers interactions,
// carries a callout), but it has no host of its own, and a control root whose
// first host belongs to a control nested in it is no better: taken for that
// host, a field sending --navi-update from inside it would set itself to what
// it already holds, which fires the command again, without end. Such a surface
// is walked past, up to the picker or the form.
export const resolveFirstParentControl = (el) => {
  let parentControl = getParentControl(el);
  while (parentControl && !ownsControlHost(parentControl)) {
    parentControl = getParentControl(parentControl);
  }
  return parentControl;
};
const ownsControlHost = (controlRoot) => {
  const controlHost = findControlHost(controlRoot);
  return (
    Boolean(controlHost) &&
    controlHost.closest("[navi-control]") === controlRoot
  );
};
const resolveFirstChildControl = (el) => {
  let startEl;
  if (isControlRoot(el)) {
    startEl = findControlHost(el) || el;
  } else {
    startEl = el;
  }
  return startEl.querySelector("[navi-control-host]");
};
// The element a popup command is about: the closest one keeping an open state.
const resolveClosestExpandable = (el) => {
  const expandable = el.closest("[aria-expanded]");
  if (!expandable) {
    return null;
  }
  return expandableRepeatedBy(expandable) || expandable;
};
// The expandable a close or a cancel is about. From a picker's host the walk
// lands on the picker itself (see expandableRepeatedBy), which is right while
// its popup is open: a pick closing it. Closed, the picker has nothing left to
// close, and its command is what the trigger says on the surface it sits on —
// a picker's command beside its action runs once its popup closed and that
// action succeeded, or after a change made on its closed trigger. That surface
// is the one meant, as for a send (resolvePopupAround).
const resolveExpandableToClose = (source) => {
  const expandable = resolveClosestExpandable(source);
  if (
    !expandable ||
    expandable === source ||
    findControlRoot(source) !== expandable ||
    hostedPopupIsOpen(source, expandable)
  ) {
    return expandable;
  }
  const parent = expandable.parentElement;
  return parent ? resolveClosestExpandable(parent) : null;
};
// Asked of the popup the host names (aria-controls) when it says, of the root
// otherwise: a popup writes its own aria-expanded as it opens and closes, the
// root repeats it at the next render — and what a close leads to starts before
// that render (a picker's answer and its command, in onClosed: see
// picker_custom.jsx).
const hostedPopupIsOpen = (host, controlRoot) => {
  const popupId = host.getAttribute("aria-controls");
  const popup = popupId ? document.getElementById(popupId) : null;
  const sayer = popup?.hasAttribute("aria-expanded") ? popup : controlRoot;
  return sayer.getAttribute("aria-expanded") === "true";
};
// The popup a decision taken inside it answers (a clear, a send). A section
// revealed in the page flow (<Expandable>, data-in-flow) is not one: it belongs
// to whatever holds it, a page or a popup, so the walk goes through it.
const POPUP_SELECTOR = "[aria-expanded]:not([data-in-flow])";
const resolveClosestPopup = (el) => {
  const popup = el.closest(POPUP_SELECTOR);
  if (!popup) {
    return null;
  }
  return expandableRepeatedBy(popup) || popup;
};
// A control's host repeats the aria-expanded of its root, beside its role, for
// assistive tech to read (a picker's <input>, a combobox or a button). The root
// is the expandable: the host is a leaf the walk lands on only when it is the
// source itself, and it carries the control's own `command`/`commandfor`, which
// a command resolved again from it (a close after a clear) would follow.
const expandableRepeatedBy = (el) => {
  const controlRoot = findControlRoot(el);
  if (
    controlRoot &&
    controlRoot !== el &&
    controlRoot.hasAttribute("aria-expanded")
  ) {
    return controlRoot;
  }
  return null;
};
// The surface a send is decided on: the popup holding the CONTROL that sends,
// never one that control is itself. A picker's own root carries aria-expanded
// for its popup, and a confirm picker pressed as a whole (see
// picker_confirm.jsx) sends from its input: what it answers is the surface
// around the picker, not the picker. Same for a popup told to send upward
// once it has closed (data-after-send="--navi-send"): the surface above it.
const resolvePopupAround = (source) => {
  const sender = findControlRoot(source) || source;
  const parent = sender.parentElement;
  return parent ? resolveClosestPopup(parent) : null;
};
// An element carrying navi-command-proxy-for="anchorId" stands in for that
// other element as the command's source when the source is forwarded to
// consumers (e.g. Popover reads a --navi-toggle/--navi-open request's source
// as its anchor) — useful for a trigger button that should open a popover
// anchored to some other, unrelated element rather than to itself.
const resolveCommandProxySource = (element) => {
  const proxyForId = element.getAttribute("navi-command-proxy-for");
  if (!proxyForId) {
    return element;
  }
  const proxyTarget = document.getElementById(proxyForId);
  if (!proxyTarget) {
    console.warn(
      `navi-command-proxy-for="${proxyForId}" but no element with that id found`,
      element,
    );
    return element;
  }
  return proxyTarget;
};
const resolveClosestControlWithAction = (el) => {
  return findClosestControlWithAction(el);
};
// Both can enclose the send's source: a form inside a dialog is a control with
// an action, inside a popup. The nearer one owns the send — a button inside
// that form means "submit this form", not "confirm the dialog around it", and
// the same button placed directly in the dialog means the opposite.
const resolveClosestSendTarget = (popup, controlWithAction) => {
  if (!popup || !controlWithAction) {
    return popup || controlWithAction;
  }
  return popup.contains(controlWithAction) ? controlWithAction : popup;
};

// An id that names something that is not a control — a layout box, a label, a
// wrapper the component never put it on. The command resolves, the update is
// sent, and nobody answers: the press appears to do nothing at all, which is the
// hardest possible thing to go looking for.
const warnOnTargetHoldingNoState = (command, source, target) => {
  if (!import.meta.dev) {
    return;
  }
  const controlHost = findControlHost(target) || target;
  if (controlHost.__uiStateController__) {
    return;
  }
  console.warn(
    `"${command}" found its target but that target holds no value: put the id on the control itself (a field, or the group/form around several of them).`,
    { source, target },
  );
};

const resolveCommandValue = (source, event) => {
  if (
    // event.detail can be a number for some native events
    event.detail &&
    typeof event.detail === "object" &&
    Object.hasOwn(event.detail, "value")
  ) {
    return event.detail.value;
  }
  if (source.hasAttribute("command-value")) {
    return readCommandValue(source);
  }
  if (source.type === "radio" || source.type === "checkbox") {
    // Use readControlValue so that radio/checkbox sources return their `value`
    // attribute (e.g. "Cherry") rather than the boolean checked state (true).
    // getUIStateFromElement would return true for a checked radio, which is
    // wrong when the command needs to propagate the selected item's identity.
    return readControlValue(source);
  }
  // What the SOURCE says, not what the control around it holds. A button with
  // no value of its own inherits one from the control it sits in — right for
  // `--navi-send` ("send what is around me"), wrong for a travel: a "+" button
  // inside a picker would say the travel is about the entry that picker has
  // selected, and the screen it opens would prefill a new entry with it.
  return getUIStateFromElement(source, { own: true });
};
// The value as it was given: a <Button command-value={12}> holds the number, an
// object, whatever the prop said, where its attribute can only say a string. A
// plain element carrying the attribute says that string.
const readCommandValue = (source) => {
  let responded = false;
  let value;
  dispatchCustomEvent(source, "navi_get_command_value", {
    respondWith: (jsValue) => {
      responded = true;
      value = jsValue;
    },
  });
  return responded ? value : source.getAttribute("command-value");
};

export const onNaviCommand = (e, { debugCommand = () => {} } = {}) => {
  const { command, event, source, implementation } = e.detail;
  if (typeof command !== "string") {
    console.warn(`navi_command event is missing detail.command`, e);
    return false;
  }
  if (typeof implementation !== "function") {
    console.warn(`navi_command event is missing detail.implementation`, e);
    return false;
  }
  e.detail.answered = true;
  const commandTarget = e.currentTarget;
  debugCommand(
    event,
    `"${command}" triggered on`,
    source,
    `targeting`,
    commandTarget,
  );
  return implementation();
};

// commandHandler(source, event, { argument, anchor, value, requester })
//   → { target, implementation } | undefined
// - Each handler calls resolveExplicitTarget(source) first, then falls back to
//   its own DOM resolution logic (closest expandable, parent control, etc.).
// - Returns undefined when no target can be found — this is a normal outcome for
//   some commands (e.g. --navi-send when the source is outside any navi context).
// - Returns { target, implementation } so dispatchNaviCommand can dispatch navi_command.
// - `outlivesTarget: true` when the implementation acts on the app rather than
//   on the target (leaving the page): it runs even once the target has left
//   the document — "delete this, then go back", from a row the delete removed.
// A command can carry an argument of its own, after a colon:
// "--navi-go-to-slide:edit" is the go-to-slide command, told where to go. It is
// part of the command because it says WHAT the command does — where a `value`
// says what it is about, and a source needs to be able to say both.
const commandName = (command) => command.split(":")[0];
const commandArgument = (command) => command.slice(command.indexOf(":") + 1);

const voidCommand = (source) => {
  const target =
    resolveExplicitTarget(source) || resolveFirstParentControl(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      // intentional no-op — useful to verify command dispatch in demos and tests
      return true;
    },
  };
};

/**
 * The element a `--navi-update` from `source` writes: the one its `commandfor`
 * names, or the control around it. Also what the source reads to say it is
 * applied (button_update_applied.jsx), so the mark lights on the very control a
 * press would write — a Spin's id, for one, is on the box around its control.
 * Silent: a `commandfor` naming nothing yet is a target still to mount, and the
 * press says so on its own (see triggerNaviCommand).
 */
export const resolveUpdateTarget = (source) => {
  const commandFor = source.getAttribute("commandfor");
  if (commandFor) {
    return document.getElementById(commandFor);
  }
  return resolveExplicitTarget(source) || resolveFirstParentControl(source);
};
// "--navi-update:smooth" asks the control to be SEEN moving to the value — a
// wheel scrolls to it rather than swapping its digits, a spin plays the travel
// its chevron would play — so a shortcut under a control shows which value it
// changed, and by how much. What that movement is, and whether the value
// travels with it, belongs to the control: see control_value.md.
// "--navi-update:toggle" takes the value back out when it is already there:
// on a multiple target its items join when not all are held and all leave
// when they are (see update_command_value.js). The two combine
// ("--navi-update:toggle:smooth").
const updateCommand = (source, event, { argument }) => {
  const { toggle, smooth } = readUpdateCommandModifiers(argument);
  const target = resolveUpdateTarget(source);
  if (!target) {
    return undefined;
  }
  warnOnTargetHoldingNoState("--navi-update", source, target);
  return {
    target,
    implementation: () => {
      dispatchRequestInteraction(target, {
        event,
        name: "--navi-update",
        // The source may have claimed the press to send this very command — see
        // the requester in onRequestInteraction.
        requester: source,
        prevented: () => event.preventDefault(),
        allowed: () => {
          const commandValue = resolveCommandValue(source, event);
          const valueToSet = toggle
            ? toggledValue(getUIStateFromElement(target), commandValue)
            : commandValue;
          sendCommandedChange(target, {
            event,
            name: "--navi-update",
            requester: source,
            change: () => {
              dispatchRequestSetUIState(target, valueToSet, {
                event,
                behavior: smooth ? "smooth" : undefined,
                commanded: true,
              });
            },
          });
        },
      });
    },
  };
};
const clearCommand = (source, event, { control }) => {
  const target =
    control ||
    resolveExplicitTarget(source) ||
    resolveFirstParentControl(source);
  if (!target) {
    return undefined;
  }
  const fromInput = source.closest(`[navi-control="input"]`);

  const performClear = (clearEvent) => {
    let whenSent = null;
    dispatchRequestInteraction(target, {
      event: clearEvent,
      name: "--navi-clear",
      // The source may have claimed the press to send this very command — see
      // the requester in onRequestInteraction.
      requester: source,
      prevented: () => clearEvent.preventDefault(),
      allowed: () => {
        whenSent = sendCommandedChange(target, {
          event: clearEvent,
          name: "--navi-clear",
          requester: source,
          change: () => {
            dispatchRequestClearUIState(target, clearEvent);
          },
        });
      },
    });

    if (fromInput) {
      // clearing input search should not close a popover/dialog
      return;
    }
    // Only what is open: the clear cross of a picker sits on the closed
    // trigger, with nothing to close. A clear pressed INSIDE an open popup is
    // the one this is for: it answers the popup, so the popup goes away. An
    // open section of the page is answered by nothing pressed in it.
    const popup = resolveClosestPopup(source);
    if (popup?.getAttribute("aria-expanded") !== "true") {
      return;
    }
    // Asked of the popup itself, not resolved again from the source: a
    // `commandfor` on the source belongs to the clear (the cross of a confirm
    // picker names the input it empties), and a close resolved from it would
    // aim at that input's picker — busy with the send it was just handed —
    // rather than at the popup the cross is in.
    const closePopup = () => {
      triggerNaviCommand(popup, "--navi-close", clearEvent, {
        optional: true,
      });
    };
    if (whenSent) {
      // The clear is being sent: closed now, the popup would refuse, held by
      // the control running it.
      whenSent(closePopup);
      return;
    }
    closePopup();
  };

  return {
    target,
    implementation: () => performClear(event),
  };
};
const resetCommand = (source, event, { control }) => {
  const target =
    control ||
    resolveExplicitTarget(source) ||
    resolveFirstParentControl(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      dispatchRequestInteraction(target, {
        event,
        name: "--navi-reset",
        // The source may have claimed the press to send this very command — see
        // the requester in onRequestInteraction.
        requester: source,
        prevented: () => event.preventDefault(),
        allowed: () => dispatchRequestResetUIState(target, event),
      });
    },
  };
};
/**
 * What a successful send does once the value is committed. The control says it
 * (`command` on a Form, kept in the DOM as data-after-send), and when it says
 * nothing the surface above it decides:
 * - a slide: it is told the step is done (`--navi-done`) and decides for itself
 *   what that means — what a finished step does to the walk is the slide's
 *   business, not the form's;
 * - an open popup: it closes. The popup was there for the duration of one
 *   decision, and the send just made it. A picker already does this when the
 *   send targets the popup itself (executeNaviDefine); a form inside one is the
 *   same act, a level down. A popup opened from another popup answers for
 *   itself only — say `data-after-send="--navi-send"` on the sending control
 *   to make the decision travel up to the surface holding it;
 * - the document: nothing. A form on a page stays where it is, open
 *   <Expandable> sections around it included (see resolveClosestPopup).
 */
// What follows a send that went through — and it is asked of the button that
// sent before the form it sent, because a form with two submit buttons has two
// answers: "save" stays, "delete" goes back to the list. Same shape as the
// browser's own formaction/formmethod, and the same shape the action already
// has (it is told which button requested it).
// What follows a send, and where it is aimed from: the element that asked for
// it — the submit button's own `formCommand`, else the form's `command`, else
// the surface's answer, found from the form. Whichever it is, it is about the
// form that sent (see the `control` handed to the command below): a
// `--navi-reset` is "empty itself", wherever the Enter was typed.
const resolveAfterSend = (target, requester, surface) => {
  const askedForByRequester = requester?.getAttribute?.("data-after-send");
  if (askedForByRequester) {
    return { command: askedForByRequester, from: requester };
  }
  const askedFor = target.getAttribute?.("data-after-send");
  if (askedFor) {
    return { command: askedFor, from: target };
  }
  if (!surface) {
    return undefined;
  }
  if (surface.hasAttribute("data-slide")) {
    return { command: "--navi-done", from: target };
  }
  if (surface.getAttribute("aria-expanded") === "true") {
    return { command: "--navi-close", from: target };
  }
  return undefined;
};
// The surface a send answers when the control says nothing. Found from above
// the target: a popup that IS the send target is handled on its own (see the
// aria-expanded branch in sendCommand), and must not answer twice.
const resolveSendSurface = (target) =>
  target.parentElement?.closest(`[data-slide], ${POPUP_SELECTOR}`);
// What follows a send is caused by the send, not by the gesture: the send
// answered the gesture and may have prevented it (an Enter must not also click
// the submit button, nor activate the trigger of the popup it closed), and a
// follow-up judged on that event is refused as a gesture someone cancelled.
// Chained, so the gesture stays readable behind it.
const createSentEvent = (event) => {
  const sentEvent = new CustomEvent("sent", { detail: {} });
  chainEvent(sentEvent, event);
  return sentEvent;
};

const sendCommand = (source, event, { requester }) => {
  const target =
    resolveExplicitTarget(source) ||
    resolveClosestSendTarget(
      resolvePopupAround(source),
      resolveClosestControlWithAction(source),
    );
  if (!target) {
    return undefined;
  }
  // What follows a send that went through, decided by where the control lives
  // rather than by what it is: the surface holding it is what the user is
  // looking at, and a decision just taken there is a reason to leave it. The
  // NEAREST surface answers, and only that one — a form inside a slide inside a
  // dialog goes back a slide, it does not also close the dialog.
  // send inside popup — the control itself when it sends from its host,
  // whose aria-expanded is its root's (see expandableRepeatedBy)
  if (
    target.getAttribute("aria-expanded") === "true" &&
    !expandableRepeatedBy(target)
  ) {
    return {
      target,
      implementation: () => {
        const result = executeNaviDefine(source, event, target);
        // Only what was explicitly asked for: the surface above a popup is not
        // answered by a decision taken inside it (see resolveAfterSend), so a
        // popup opened from another popup closes alone unless the send says
        // otherwise. Triggered from the target — the popup that just closed no
        // longer holds the source.
        const afterSend =
          source.getAttribute("data-after-send") ||
          target.getAttribute("data-after-send");
        if (afterSend) {
          triggerNaviCommand(target, afterSend, createSentEvent(event), {
            optional: true,
          });
        }
        return result;
      },
    };
  }

  // send inside a control with action
  const submitSelector = `button[type="submit"], input[type="submit"], input[type="image"], [command="--navi-send"]`;
  return {
    target,
    implementation: () => {
      // Who asked, taken from whoever triggered the command when it said so —
      // a group sends from itself and names the child the gesture was on (see
      // triggerNaviCommand's `requester`). Named means named: the stand-in
      // below is for a source nobody spoke for.
      let sendRequester = requester;
      if (!sendRequester) {
        sendRequester = source;
        if (!source.matches(submitSelector)) {
          // When present, use the first submit button as the requester, not the input.
          // This aligns with browser behavior where Enter in a text input triggers
          // the first submit button of the form, not the input itself.
          const firstButtonSubmitting = target.querySelector(submitSelector);
          if (firstButtonSubmitting) {
            sendRequester = firstButtonSubmitting;
          }
        }
      }
      // Nothing is committed when a constraint fails, so nothing is decided
      // and the popup must stay open — with the form still in front of the
      // user, showing what it is waiting for.
      let invalid = false;
      // What follows the send is aimed at the press, like a button's command
      // waiting for its action (see resolveNaviCommand): the send may take the
      // form out of the document (a form keyed on what it edits, a row that
      // moves once saved), and resolved from there it finds no popup to close.
      // Which command it is gets read again once the send went through: an
      // action that learned where to go from the response writes it on the
      // form while it runs (data-after-send). That one can only be aimed when
      // it is read.
      const surface = resolveSendSurface(target);
      const sentEvent = createSentEvent(event);
      const afterSendAtPress = resolveAfterSend(target, sendRequester, surface);
      const runAimedAtPress = afterSendAtPress
        ? resolveNaviCommand(
            afterSendAtPress.from,
            afterSendAtPress.command,
            sentEvent,
            { control: target },
          )
        : undefined;
      const runAfterSend = () => {
        const afterSend = resolveAfterSend(target, sendRequester, surface);
        if (!afterSend) {
          return;
        }
        if (afterSend.command === afterSendAtPress?.command) {
          runAimedAtPress?.();
          return;
        }
        triggerNaviCommand(afterSend.from, afterSend.command, sentEvent, {
          control: target,
        });
      };
      const completion = watchActionCompletion(target, () =>
        dispatchRequestAction(target, {
          onInvalid: () => {
            invalid = true;
          },
          event,
          name: "--navi-send",
          always: () => {
            const initiator =
              event.detail && typeof event.detail === "object"
                ? event.detail.eventChain[0]
                : event;
            const { form } = target;
            if (form) {
              // prevent form submission when clicking buttons or pressing enter on inputs
              initiator.preventDefault();
            } else if (
              initiator.type === "keydown" &&
              initiator.key === "Enter"
            ) {
              // prevent triggering click on such button, they are already performing submit
              // (this ensures enter inside a picker won't trigger picker button click)
              initiator.preventDefault();
            }
          },
          requester: sendRequester,
        }),
      );
      const sent = completion.result;
      if (sent === false || invalid) {
        return sent;
      }
      if (completion.isRunning) {
        // An optimistic control takes its send as done on its own word: what
        // follows it runs at once and the run goes on detached — still
        // watched, still able to fail, its error callout then drawn on what
        // surrounds the closed surface it was typed in (see openCallout's
        // anchor resolution in callout.js).
        const sendController = (findControlHost(target) || target)
          .__uiStateController__;
        if (sendController?.optimistic) {
          runAfterSend();
          return sent;
        }
      }
      // A send still committing has not finished: leaving now would take the
      // form off the screen mid-submission (a popup closing over its own
      // running action, a slide moving on before it is answered). One that
      // already settled — a synchronous action — has said how it went. Either
      // way what follows the send waits for it to be real, and a failure keeps
      // the form, its values and its error in front of the user.
      runWhenActionSucceeded(completion, runAfterSend);
      return sent;
    },
  };
};

// "What I was here for is done" — said to the surface the control lives in, not
// to the screen that should come next. What a finished step does to the walk is
// the slide's own business (mark it answered, move on), the same way closing
// would be the dialog's.
const doneCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || source.closest("[data-slide]");
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () =>
      dispatchCustomEvent(target, "navi_done", {
        event,
        source: resolveCommandProxySource(source),
      }),
  };
};

// Which slide is shown is the slide container's own business: a button says
// which way to go, not "show the slide with that id" — which is what lets them
// be rearranged without touching what drives them.
//
// A direction, not a step: slides are laid out on a map (see
// slide_container.jsx), and on a map "next" only means something when there is
// a single axis to walk. One vocabulary for both cases beats a second one that
// works half the time.
const slideCommand = (dx, dy) => (source, event) => {
  const target =
    resolveExplicitTarget(source) || source.closest("[data-slide-container]");
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () =>
      dispatchCustomEvent(target, "navi_slide_move", {
        event,
        dx,
        dy,
        // What the source was worth, carried along: a button that says which
        // entry it is about (value={{ name }}) sends that with the travel, and
        // the slide arriving keeps it — see Slide's own `useSlideValue`. Read
        // the same way every other command reads a value, so a source says it
        // in one way whatever the command.
        value: resolveCommandValue(source, event),
      }),
  };
};

// A step along a line, and the two ends of it. Said without an axis on purpose:
// a list is a line of items whichever way it is laid out, and a container of
// slides on a single row (or a single column) is one too — so the same four
// commands drive both, and the thing being driven reads them in its own terms.
// A map with two axes cannot answer "next" with a straight face: the four
// directions (--navi-left and friends) are what it is driven by.
//
// Two kinds of target, whichever is nearer: a list walks its items, a slide
// container walks its slides.
export const resolveWalkableTarget = (source) =>
  resolveExplicitTarget(source) ||
  source.closest("[navi-selectable], [data-slide-container]");

const walkCommand = (goal) => (source, event) => {
  const target = resolveWalkableTarget(source);
  if (!target) {
    return undefined;
  }
  const isList = target.hasAttribute("navi-selectable");
  return {
    target,
    implementation: () => {
      if (isList) {
        return dispatchCustomEvent(target, "navi_request_nav", {
          event,
          goal,
        });
      }
      if (goal === "first" || goal === "last") {
        return dispatchCustomEvent(target, "navi_slide_end", {
          event,
          last: goal === "last",
          value: resolveCommandValue(source, event),
        });
      }
      // A line of slides: onwards is to the right, or downwards when that is
      // where they are — which the container decides, not this.
      return dispatchCustomEvent(target, "navi_slide_step", {
        event,
        goal,
        value: resolveCommandValue(source, event),
      });
    },
  };
};

// "Take the thing one is on": choosing the item a list is pointing at, without
// naming it — the keyboard's own Enter, said as a command so a button can offer
// it too.
const activateCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || source.closest("[navi-selectable]");
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () =>
      dispatchCustomEvent(target, "navi_request_activate", { event }),
  };
};

// By name, when a direction cannot say it: a screen reached from several
// places, or from one that is not next to it on the map. The name is part of
// the command — `command="--navi-go-to-slide:edit"` — which leaves `value` for
// what every other command uses it for: what this is about. A source needs to
// be able to say both, and it says them in the two places that already mean
// those two things.
const goToSlideCommand = (source, event, { argument } = {}) => {
  const target =
    resolveExplicitTarget(source) || source.closest("[data-slide-container]");
  if (!target) {
    return undefined;
  }
  if (!argument) {
    console.warn(
      `--navi-go-to-slide needs the area to go to: --navi-go-to-slide:my_area`,
      source,
    );
    return undefined;
  }
  return {
    target,
    implementation: () =>
      dispatchCustomEvent(target, "navi_slide_go_to", {
        event,
        area: argument,
        value: resolveCommandValue(source, event),
      }),
  };
};

// Back where one came from — the slide that sent the user here, whichever way
// that was. What "back" means is a fact about the travel, not about the map: a
// screen reached from two places goes back to the one it was reached from, and
// no direction can say that.
const backCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || source.closest("[data-slide-container]");
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () =>
      dispatchCustomEvent(target, "navi_slide_back", { event }),
  };
};

// Where a press takes the user. The destination is the command's argument
// because it says WHAT the command does — "--navi-nav-to:/games/42" — which is how
// it can also be what follows a form submission: the form has answered its
// question, and the answer to "what now" is a page.
//
// A destination fixed at the call site, so it is for a page known before the
// send — which is what a form needs, since it must also know where to go when
// the press had nothing to send. A destination the response decides (a
// creation, whose id comes back with it) is the action's own business: it
// navigates itself.
const navToCommand = (source, event, { argument }) => {
  if (!argument) {
    console.warn(
      `[navi] "--navi-nav-to" needs a destination: --navi-nav-to:/the/url (relative to the current page, or absolute).`,
    );
    return undefined;
  }
  const target = resolveExplicitTarget(source) || source;
  return {
    target,
    outlivesTarget: true,
    // Which way there is worn by the source, as a link wears it (see
    // link_replace.js, link_return.js, link_open.js,
    // route_transition_request.js):
    // `<Button command="--navi-nav-to:/done" replace>`.
    implementation: () =>
      navTo(argument, {
        replace: linkAsksForReplace(source),
        asReturn: linkAsksForReturn(source),
        open: linkAsksToOpen(source),
        routeTransition: readRouteTransitionRequest(source),
        element: source,
      }),
  };
};

// Back to the screen the reader came from, with somewhere to land when there
// is none of ours behind — a url opened cold (see navBack). The fallback is
// the argument for the reason --navi-nav-to's destination is: it says WHAT the
// command does when there is nothing to go back to.
const navBackCommand = (source, event, { argument }) => {
  const target = resolveExplicitTarget(source) || source;
  return {
    target,
    outlivesTarget: true,
    implementation: () => navBack({ fallback: argument }),
  };
};

// A close: back when the entry behind is the place the argument names,
// landing on it, in place of the current entry otherwise (see navBackTo). Its
// argument is where the close leads in both cases.
const navBackToCommand = (source, event, { argument }) => {
  if (!argument) {
    console.warn(
      `[navi] "--navi-nav-back-to" needs the address a close leads to: --navi-nav-back-to:/the/url (relative to the current page, or absolute).`,
    );
    return undefined;
  }
  const target = resolveExplicitTarget(source) || source;
  return {
    target,
    outlivesTarget: true,
    implementation: () => navBackTo(argument),
  };
};

const toggleCommand = (source, event, { anchor, value } = {}) => {
  const target =
    resolveExplicitTarget(source) || resolveClosestExpandable(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      const isExpanded = target.getAttribute("aria-expanded") === "true";
      const customEventName = isExpanded
        ? "navi_request_close"
        : "navi_request_open";
      return dispatchCustomEvent(target, customEventName, {
        event,
        source: resolveCommandProxySource(source),
        anchor,
        // Same as --navi-open below: the half of the toggle that opens says
        // what it opens ON, and the half that closes carries it too so the
        // popup never has to ask which half it just heard.
        value: value === undefined ? resolveCommandValue(source, event) : value,
      });
    },
  };
};
// A popup that edits opens ON something, and the press is the only place that
// knows which one. It says it with `value` — "what this is about", as
// everywhere else — rather than with an argument, which says what the command
// DOES: "open" is already a complete instruction, unlike --navi-go-to-slide.
//   <Button value={radar.id} command="--navi-open" commandfor="radar-dialog">
// The popup is told before it opens — see Dialog/Popover's `onOpen`.
const openCommand = (source, event, { anchor, value, untilLanded } = {}) => {
  const target =
    resolveExplicitTarget(source) || resolveClosestExpandable(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      // The popup reads `anchor` first and falls back to the source (see
      // onnavi_request_open in popover.jsx): without an `anchor`, the element
      // asking is the element opened against.
      return dispatchCustomEvent(target, "navi_request_open", {
        event,
        source: resolveCommandProxySource(source),
        anchor,
        value: value === undefined ? resolveCommandValue(source, event) : value,
        untilLanded,
      });
    },
  };
};
/**
 * Tells the popup a source opens that a press on it has started, ahead of the
 * release that runs the command: what the opening will read can be asked for
 * now (see open_controller.js). A press rather than a hover, because what
 * that reads is keyed by the popup — one sheet per card — and a pointer
 * crossing a list of cards has chosen none of them; on a touch screen the
 * press is the first thing the finger says anyway.
 *
 * It carries the value the command will: a popup shared by every card learns
 * from the press which one it opens on.
 *
 * `scrolls: false`: the press cannot turn out to be a scroll (a handle that is
 * swiped), so what it warms does not wait to find out. `now`: the press has
 * become the opening, and what opens it reads the popup before it asks.
 *
 * The target is found the way --navi-open finds it, but silently: nothing
 * runs here, and a source with no target says so at the release.
 */
export const announceOpeningPress = (
  source,
  command,
  pointerdownEvent,
  { scrolls = true, now = false } = {},
) => {
  if (command !== "--navi-open" && command !== "--navi-toggle") {
    return;
  }
  const target = findOpenTarget(source);
  if (!target) {
    return;
  }
  dispatchCustomEvent(target, "navi_open_press", {
    event: pointerdownEvent,
    value: resolveCommandValue(source, pointerdownEvent),
    scrolls,
    now,
  });
};
/**
 * What a `--navi-open` from `source` opens, found the way the command finds it
 * but silently. Ask again after an opening: a popup opened for the first time
 * has just replaced the element standing in for it (see popup_stand_in.js).
 */
export const findOpenTarget = (source) => {
  const commandFor = source.getAttribute("commandfor");
  return commandFor
    ? document.getElementById(commandFor)
    : resolveExplicitTarget(source) || resolveClosestExpandable(source);
};
// "--navi-close:all" closes every expandable above the source, nearest first —
// a link leaving from a badge shown over a sheet leaves both. A surface that
// refuses (a form asking about its changes) keeps what is above it open too:
// one cannot be out of the sheet while still in the badge.
const closeCommand = (source, event, { argument }) => {
  const target =
    resolveExplicitTarget(source) || resolveExpandableToClose(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      const detail = { event, source: resolveCommandProxySource(source) };
      if (argument === "all") {
        return requestCloseUpward(target, detail);
      }
      return dispatchCustomEvent(target, "navi_request_close", detail);
    },
  };
};
const requestCloseUpward = (target, detail) => {
  let expandable = target;
  while (expandable) {
    const closing = dispatchCustomEvent(
      expandable,
      "navi_request_close",
      detail,
    );
    if (!closing) {
      return false;
    }
    const parent = expandable.parentElement;
    expandable = parent ? resolveClosestExpandable(parent) : null;
  }
  return true;
};
const cancelCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || resolveExpandableToClose(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      return dispatchCustomEvent(target, "navi_request_close", {
        event,
        source: resolveCommandProxySource(source),
        isCancel: true,
      });
    },
  };
};
// "Yes, do it" — said inside the popup of a confirm picker (see
// picker/picker_confirm.jsx), by its own yes button or by whatever a caller put
// there instead. Its counterpart is --navi-cancel; the difference between the
// two is this event, since both then close the popup, and a popup that closes
// without having said this is the answer "no".
const confirmCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || resolveClosestExpandable(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      const commandSource = resolveCommandProxySource(source);
      dispatchCustomEvent(target, "navi_request_confirm", {
        event,
        source: commandSource,
      });
      // Carried by the close too: a Dialog or a Popover answers the yes in
      // its onClose (detail.isConfirm), the twin of isCancel.
      return dispatchCustomEvent(target, "navi_request_close", {
        event,
        source: commandSource,
        isConfirm: true,
      });
    },
  };
};
const defineCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || resolveClosestExpandable(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => executeNaviDefine(source, event, target),
  };
};
// A send whose target is the popup itself: what is around the source IS the
// popup's answer, and a picker runs its action with that answer as it closes
// (see onRequestClose in picker_custom.jsx) — dispatching the action here too
// would run it twice. `isSend` tells this close from a dismissal (the cross,
// a press outside, Escape): the person pressed a choice, which a picker may
// act on even when the choice is the one it already held.
const executeNaviDefine = (source, event, target) => {
  return dispatchCustomEvent(target, "navi_request_close", {
    event,
    source: resolveCommandProxySource(source),
    isSend: true,
  });
};

// The place a list is sent to, said the way its `scrolled` says it — the list
// reads it (see List). "--navi-scroll:smooth" asks for the glide.
const scrollCommand = (source, event, { argument, value }) => {
  const target =
    resolveExplicitTarget(source) ||
    // The list sending it about itself, as List's JSDoc writes a scroll asked
    // by code: triggerNaviCommand(listEl, "--navi-scroll", event, { value }).
    (source.matches(".navi_list_container") ? source : null) ||
    resolveFirstParentControl(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      return dispatchCustomEvent(target, "navi_request_scroll", {
        event,
        to: value === undefined ? resolveCommandValue(source, event) : value,
        smooth: argument === "smooth",
      });
    },
  };
};
// The press a hand is still making, given to something that can be carried: a
// hold opened a popup, and what the popup holds is to follow that same finger
// without it lifting and pressing again. `event` is what the press set off (the
// popup's open event), and the press is read from its chain. Run once the popup
// has settled, which the caller cannot see: the carry measures its element and
// puts a copy in the top layer, neither of which holds while a transition is
// still moving the box (see afterPopupLift). What the carry then is — its
// outcomes, its refusal — is the element's (see interaction_drag.js).
const grabCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || source.closest("[data-drag-source]");
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      afterPopupLift(() => {
        // Taken away with the popup before it settled.
        if (!target.isConnected) {
          return;
        }
        dispatchCustomEvent(target, "navi_request_grab", { event });
      });
      return true;
    },
  };
};
const checkCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || resolveFirstParentControl(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      return dispatchCustomEvent(target, "navi_request_check", {
        event,
      });
    },
  };
};
const uncheckCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || resolveFirstParentControl(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      return dispatchCustomEvent(target, "navi_request_uncheck", {
        event,
      });
    },
  };
};
const selectCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || resolveFirstParentControl(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      return dispatchCustomEvent(target, "navi_request_select", {
        event,
        id: resolveCommandValue(source, event),
        requester: source,
      });
    },
  };
};
const unselectCommand = (source, event) => {
  const target =
    resolveExplicitTarget(source) || resolveFirstParentControl(source);
  if (!target) {
    return undefined;
  }
  return {
    target,
    implementation: () => {
      return dispatchCustomEvent(target, "navi_request_unselect", {
        event,
        id: resolveCommandValue(source, event),
        requester: source,
      });
    },
  };
};

// A literal rather than a registry filled by calls: handlers trigger commands
// themselves, so a registry they read keeps every registering call — and every
// handler — in the bundle of an app that never runs a command.
const NAVI_COMMANDS = {
  "--navi-void": voidCommand,
  "--navi-update": updateCommand,
  "--navi-clear": clearCommand,
  "--navi-reset": resetCommand,
  "--navi-send": sendCommand,
  "--navi-done": doneCommand,
  "--navi-right": slideCommand(1, 0),
  "--navi-left": slideCommand(-1, 0),
  "--navi-down": slideCommand(0, 1),
  "--navi-up": slideCommand(0, -1),
  "--navi-previous": walkCommand("previous"),
  "--navi-next": walkCommand("next"),
  "--navi-first": walkCommand("first"),
  "--navi-last": walkCommand("last"),
  "--navi-activate": activateCommand,
  "--navi-go-to-slide": goToSlideCommand,
  "--navi-back": backCommand,
  "--navi-nav-to": navToCommand,
  "--navi-nav-back": navBackCommand,
  "--navi-nav-back-to": navBackToCommand,
  "--navi-toggle": toggleCommand,
  "--navi-open": openCommand,
  "--navi-close": closeCommand,
  "--navi-cancel": cancelCommand,
  "--navi-confirm": confirmCommand,
  "--navi-define": defineCommand,
  "--navi-scroll": scrollCommand,
  "--navi-grab": grabCommand,
  "--navi-check": checkCommand,
  "--navi-uncheck": uncheckCommand,
  "--navi-select": selectCommand,
  "--navi-unselect": unselectCommand,
};
