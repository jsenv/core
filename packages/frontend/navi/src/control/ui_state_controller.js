import {
  chainEvent,
  createPubSub,
  dispatchInternalCustomEvent,
  findEvent,
  getElementSignature,
} from "@jsenv/dom";
import { computed, signal } from "@preact/signals";
import { createContext } from "preact";
import { useContext, useLayoutEffect, useRef } from "preact/hooks";

import { holdRendering } from "../nav/rendering_hold.js";
import {
  isDebugNoop,
  useDebugFocus,
  useDebugInteraction,
  useDebugPopup,
  useDebugUIState,
} from "../navi_debug.jsx";
import { ensureDocumentStartViewTransition } from "../transition/start_view_transition_polyfill.js";
import { compareTwoJsValues } from "../utils/compare_two_js_values.js";
import { prefersReducedMotion } from "../utils/css_timing.js";
import { stringifyForDisplay } from "../utils/stringify_for_display.js";
import { warnOnce } from "../utils/warn_once.js";
import { resolveNaviCommand, triggerNaviCommand } from "./commands.js";
import { findControlRoot } from "./control_dom.js";
import { warnSignalCollision } from "./control_value.js";
import {
  findProxyControllers,
  getRadioSiblings,
  getUIStateControllerById,
  onUIStateControllerDestroyed,
} from "./controller_registry.js";
import { createControlRules } from "./rules/control_rules.js";

/**
 * Returns a stable object that is mutated across renders.
 * Closures that capture the returned reference always read current values
 * because the same object reference is reused — no stale captures.
 *
 * - `create(scope, config)` — called **once** on mount, with a scope already
 *   holding `liveValues`. Returns properties to assign to it. Use this to
 *   create anything that must live for the component's full lifetime: signals,
 *   pubsub pairs, the controller object itself, etc.
 *
 * - `update(scope, liveValues)` — called on every subsequent render, with a
 *   scope still holding the values of the render before; `liveValues` are
 *   assigned to it afterwards. Use this to sync the controller and run
 *   side-effectful logic like checking whether a controlled `state` prop
 *   changed.
 *
 * - `liveValues` — what this render says, read through the scope (`s.…`) by
 *   the controller's methods.
 *
 * - `config` — what `create` keeps for good: nothing that belongs to a render.
 *
 * `create` and `update` are declared at module level, never inline in the hook
 * that calls this. What `create` makes lives as long as the control, and
 * closures keep more than they read: V8 holds one context per function call,
 * shared by every closure created in it and in the functions it contains.
 * Created inside the hook, the controller's methods would keep its first call —
 * the props of the first render, their children, and the whole tree of vnodes
 * above them (a vnode points to its parent). For the same reason `create` never
 * puts a live value in a variable its closures read: they read `s`.
 */
const useRenderScope = (create, update, liveValues, config) => {
  const scopeRef = useRef();
  const existingScope = scopeRef.current;
  if (existingScope) {
    update(existingScope, liveValues);
    Object.assign(existingScope, liveValues);
    return existingScope;
  }
  const scope = { ...liveValues };
  scopeRef.current = scope;
  Object.assign(scope, create(scope, config));
  return scope;
};

/**
 * Minimal interface that any object placed in `ParentUIStateControllerContext` must satisfy.
 * Implemented by `useUIGroupStateController`, `useUIFacadeStateController`, and
 * `useUIStateController` (leaf controls act as transparent pass-throughs: they forward
 * registerChild/onChildUIAction/unregisterChild to their own parent).
 *
 * ```ts
 * interface UIStateController {
 *   id: string;
 *   controlType: string;          // Used for debug logging
 *   uiStateSignal: Signal | null; // What a button child with no value of its own inherits (null: nothing)
 *   registerChild(child): void;   // Called on child mount
 *   onChildUIAction(child, e, { stateChanged: boolean }): void; // Called when a child fires a UI action
 *   unregisterChild(child): void; // Called on child unmount
 *   onChildValueChange(child): boolean; // A radio/checkbox child given another `value`: placed again by the group? (false: it keeps its checked state)
 *   collectsChild(child): boolean; // Whether registerChild(child) would put it in a value, here or above
 *   props: Object;
 *   ref: Ref; // Used to dispatch DOM events
 *   getManagedControls(): UIStateController[]; // Returns controls whose validity is managed by this controller
 *   getInteractionBlockingControls(): UIStateController[]; // Subset of the above whose busy state also blocks interacting with this controller
 * }
 * ```
 */
export const ParentUIStateControllerContext = createContext();

/**
 * Manages the UI state of a single interactive leaf control (input, checkbox, radio, button…).
 *
 * **Leaf vs group**: a leaf control owns one atomic value (e.g. a string, a boolean).
 * Use `useUIGroupStateController` when multiple children aggregate into one value.
 *
 * **State vs UI state**:
 * - `state` — the last value acknowledged by the action/form (the "truth" coming from outside).
 * - `uiState` — what the user currently sees, which may diverge from `state` while an action
 *   is in flight or the user is mid-edit. On reset, uiState snaps back to state.
 *
 * **setUIState flow** (all state changes go through this path):
 * 1. Update DOM element value synchronously (avoids a re-render flash).
 * 2. Update `uiState` and the reactive signal.
 * 3. Uncheck radio siblings (radio-only).
 * 4. Dispatch `navi_ui_state_change` on the element so external subscribers stay in sync.
 * 5. Call `uiAction` + `uiActionInternal` + `command` (user-observable reactions).
 * 6. Notify the parent group controller (if any) via `onChildUIAction`.
 * 7. Dispatch a synthetic `input` event so `addInputEffect` / `navi_change` listeners fire.
 *
 * When `stateIsTheSame` (value didn't change):
 * - For **buttons**: still fires reactions (a click is always meaningful).
 * - For **radios**: fires reactions + notifies the parent group so it can fire its own
 *   `uiAction`/`command` (re-clicking an already-selected radio is a valid user gesture).
 * - For everything else: no-op.
 *
 * **internalBehavior events** (e.g. radio_sibling_uncheck, state_prop re-sync):
 * skip reactions and parent notification — they are programmatic, not user-initiated.
 *
 * The controller exposes `ref` so parent groups can dispatch DOM events on children
 * (e.g. `resetUIState` cascading `navi_reset_ui_state`).
 */
export const useUIStateController = (
  props,
  { controlInfo, syncDomState, uiActionInternal, standalone } = {},
) => {
  const debugPopup = useDebugPopup();
  const debugInteraction = useDebugInteraction();
  const debugUIState = useDebugUIState();
  const debugFocus = useDebugFocus();

  // The whole of `standalone`: with no parent to register into, the effect
  // below has nobody to call, and every question a group asks about its
  // children is asked about someone else. Read here rather than filtered by
  // each group shape in turn, so a control that answers for itself is out of
  // the value on the way up AND out of the reset, the validation cascade and
  // the distribution on the way down.
  const parentFromContext = useContext(ParentUIStateControllerContext);
  const parentUIStateController = standalone ? undefined : parentFromContext;
  const controlType = controlInfo.controlType;
  const emptyUIState = resolveEmptyUIState(props, controlType);

  const scope = useRenderScope(
    createLeafControllerScope,
    updateLeafControllerScope,
    {
      ref: props.ref,
      id: props.id,
      name: props.name,
      props,
      controlInfo,
      syncDomState,
      uiAction: props.uiAction,
      uiActionInternal,
      parentUIStateController,
      emptyUIState,
    },
    { debugPopup, debugInteraction, debugUIState, debugFocus },
  );
  scope.parentUiStateSignalHolder.value =
    parentUIStateController?.uiStateSignal ?? null;
  scope.emptyUIStateSignal.value = emptyUIState;

  const { controller } = scope;
  const controllerRef = controller.ref;
  useLayoutEffect(() => {
    const el = controllerRef.current;
    if (el) {
      el.__uiStateController__ = controller;
    }
    return () => {
      if (el && el.__uiStateController__ === controller) {
        delete el.__uiStateController__;
      }
    };
  }, [controllerRef]);
  // The registry entry lives as long as the component does. Registration is
  // done by the render (see useInteractiveProps); this cleanup is the only
  // thing that takes the entry away, so it must not follow the ref: a ref
  // identity change would run it right after the render that registered.
  useLayoutEffect(() => {
    return () => {
      onUIStateControllerDestroyed(controller);
    };
  }, []);

  const { parentUIStateController: parentController } = scope;
  useLayoutEffect(() => {
    if (!parentController) {
      return undefined;
    }

    debugUIState(
      `"${controlType}" registering into "${parentController.controlType}"`,
    );
    parentController.registerChild(controller);
    return () => {
      debugUIState(
        `"${controlType}" unregistering from "${parentController.controlType}"`,
      );
      parentController.unregisterChild(controller);
    };
  }, [parentController]);

  return controller;
};
const createLeafControllerScope = (
  s,
  { debugPopup, debugInteraction, debugUIState, debugFocus },
) => {
  const { controlType, stateInitial } = s.controlInfo;
  const isRadio = controlType === "input" && s.props.type === "radio";
  const parentUiStateSignalHolder = signal(
    s.parentUIStateController?.uiStateSignal ?? null,
  );
  if (!isDebugNoop(debugUIState)) {
    debugUIState(
      `Creating "${controlType}" ui state controller - initial state:`,
      stringifyForDisplay(stateInitial),
    );
  }
  const [publishUIState, subscribeUIState] = createPubSub();
  const ownUIStateSignal = signal(stateInitial);
  const inherit =
    controlType === "button" &&
    !s.controlInfo.hasStateProp &&
    s.parentUIStateController;
  const uiStateSignal = inherit
    ? computed(() => {
        const parentSig = parentUiStateSignalHolder.value;
        const parentUIState = parentSig?.value;
        const ownUIState = ownUIStateSignal.value;
        // A value of its own, `0` or `""` included, is the button's.
        return ownUIState === undefined ? parentUIState : ownUIState;
      })
    : ownUIStateSignal;
  // What the control is worth, which its action is bound to: what it
  // holds, or its own empty when it holds nothing. Apart from
  // uiStateSignal because unchecked is `undefined` there (the DOM reads any
  // other value as checked), while a yes/no unchecked is worth `false`.
  const emptyUIStateSignal = signal(s.emptyUIState);
  const valueSignal = computed(() =>
    uiStateOrEmpty(uiStateSignal.value, emptyUIStateSignal.value),
  );

  // The two-way half of a bound `signal` prop: setting it re-renders and
  // re-syncs via state_prop_change, but with the same value → guarded as a
  // no-op, so no loop. For a checkbox/radio the signal holds the boolean
  // checked state.
  const writeBoundSignal = (uiState) => {
    const boundSignal = s.controlInfo?.signal;
    if (!boundSignal) {
      return;
    }
    boundSignal.value = s.controlInfo.signalHoldsChecked
      ? uiState !== undefined
      : uiState;
  };

  const controller = {
    controlType,
    parentUIStateController: s.parentUIStateController,
    parentUiStateSignalHolder,
    isProxy: Boolean(s.props["navi-control-proxy-for"]),
    emptyUIState: s.emptyUIState,
    // Set here too, not only in `update` below: a control rendered once and
    // never re-rendered would otherwise never say whether it was GIVEN a
    // value (`value`, or a bound signal with no default of its own) or is
    // merely showing a suggestion (`defaultValue`) — a distinction Form
    // reads to decide what counts as already sent.
    hasStateProp: Boolean(s.controlInfo.hasStateProp),

    props: s.props,
    ref: s.ref,
    id: s.id,
    name: s.name,

    state: stateInitial,
    // Where a reset takes the control back (see resolveResetUIState):
    // what it was started on — its defaultValue, a value a group placed on
    // it as it registered — then each default it took. `state` moves on
    // with every value the outside accepts; this does not.
    startState: stateInitial,
    uiState: stateInitial,
    // What a bound signal last said — the change detector for writes coming
    // from the outside. Kept apart from `state` on purpose: `state` is the
    // last ACCEPTED value (the rollback target), and a signal echoing the
    // control's own unconfirmed write moves this field without moving it.
    stateFromSignalPrevious: stateInitial,
    uiStateSignal,
    // What this control holds by ITSELF — the same signal as above unless
    // it is a button inheriting from the control around it (see `inherit`).
    // "The value I am about" and "the value I was given" are two different
    // questions, and a button answering the first with the second is how a
    // travel command ended up carrying a picker's selection: see
    // resolveCommandValue in commands.js.
    ownUIStateSignal,
    valueSignal,
    value: s.controlInfo.value,
    // The suggestion this control started on — what tells a field showing
    // its default from one carrying an answer (see isUIStateHeld).
    defaultValue: s.controlInfo.defaultValue,
    // The default last put on screen, which lags `defaultValue` while an
    // edit holds a newer one back (see followDefaultValue).
    defaultValueTaken: s.controlInfo.defaultValue,

    facadeChild: null,
    // Set for the duration of one interaction by whatever wants the
    // command to wait for something (a button's own action, a closed
    // picker's change sent with its action) — see the command trigger in
    // onUIAction below.
    commandDeferral: null,
    // The command of a field whose value is not sent yet: the latest change's,
    // taken by the run that sends it (see onnavi_action_start in
    // control_hooks.jsx).
    commandAwaitingAction: null,
    takeCommandAwaitingAction: () => {
      const runCommand = controller.commandAwaitingAction;
      controller.commandAwaitingAction = null;
      return runCommand;
    },
    getManagedControls: () => {
      if (controller.facadeChild) {
        const child = controller.facadeChild;
        const childManaged = child.getManagedControls();
        if (childManaged.length > 0) {
          return childManaged;
        }
        return [child];
      }
      return [];
    },
    // A facade child lives inside the control's own popup, so it is out of
    // reach until that popup opens. Letting it block interaction would make
    // a picker whose content is loading impossible to open at all.
    getInteractionBlockingControls: () => [],
    // A named button joins the group's value as the one that asked for a
    // send — at its press, and at each send it stands as requester for.
    mergeIntoRequestingGroup: (e) => {
      mergeRequesterButtonIntoGroup(controller, e);
    },
    // `nothingToSend`: the control was acted on and holds what was accepted
    // already, so no action follows.
    onUIAction: (
      e,
      { skipCommand, skipBoundSignal, nothingToSend = false } = {},
    ) => {
      if (controlType === "button") {
        mergeRequesterButtonIntoGroup(controller, e);
      }
      // Trigger uiAction/command side effects without changing UI state.
      const currentUIState = controller.uiState;
      if (!skipBoundSignal) {
        writeBoundSignal(currentUIState);
      }
      s.uiActionInternal?.(currentUIState, e);
      if (s.uiAction) {
        const value = uiStateOrEmpty(currentUIState, controller.emptyUIState);
        debugUIState(`calling uiAction for ${controlType}`, value);
        s.uiAction(value, e);
      }
      if (!skipCommand) {
        const command = controller.controlHostProps.command;
        if (command) {
          const element = controller.ref.current;
          if (element) {
            debugUIState(
              `triggering command "${command}" for "${controlType}"`,
            );
            // What the press means may not be due yet: a button with an
            // action of its own runs the work first and lets its command
            // follow only once that work succeeded (see control_hooks).
            // The command is handed over rather than run; nobody claiming
            // it means now.
            //
            // Only the RUN waits. What the command aims at is decided here,
            // while the button is still in the document, because that is
            // what resolving reads — the popup around it, the control above
            // it — and the action it waits for is likely to re-render that
            // away before it succeeds. Resolved late, the command would
            // find nothing to aim at and be dropped (see
            // resolveNaviCommand).
            if (controller.commandDeferral) {
              const runCommand = resolveNaviCommand(element, command, e);
              if (runCommand) {
                controller.commandDeferral(runCommand);
              }
            } else if (
              !nothingToSend &&
              commandWaitsForFieldAction(controller, command)
            ) {
              controller.commandAwaitingAction =
                resolveNaviCommand(element, command, e) || null;
            } else {
              triggerNaviCommand(element, command, e);
            }
          }
        }
      }
    },
    setUIState: (newUIState, e) => {
      const guardResult = controller.rules.guard.checkUIState(newUIState, e);
      if (guardResult) {
        if (Object.hasOwn(guardResult, "fixedValue")) {
          newUIState = guardResult.fixedValue;
          // fall through — continue with truncated value (callout already shown by guard)
        } else {
          return false;
        }
      }
      const currentUIState = controller.uiState;
      // What a control is STARTED on is accepted, as its own defaultValue
      // would be: a value placed on it as it registers, or what a picker
      // takes up from its popup while it holds nothing of its own. A
      // rollback goes back there, and a control left on it holds no edit.
      if (!controller.hasStateProp) {
        if (
          e.type === "initial_state_push" ||
          (e.type === "facade_child_mount_sync" && !controller.holdsEdit())
        ) {
          controller.state = newUIState;
          if (!findEvent(e, "held_value_placed")) {
            controller.startState = newUIState;
          }
        }
      }
      // The outside moved the group or the picker around this control: its
      // share is as accepted as a value the outside gives it directly.
      if (
        isPropagateDownEvent(e) &&
        isMovedByTheOutside(e) &&
        (!controller.hasStateProp || controller.props.signal)
      ) {
        controller.state = newUIState;
      }
      const stateIsTheSame = compareTwoJsValues(newUIState, currentUIState);
      if (stateIsTheSame) {
        if (controlType === "button" || controlType === "link") {
          if (!isInternalEvent(e)) {
            controller.onUIAction(e);
          }
          return true;
        }
        if (!isDebugNoop(debugUIState)) {
          debugUIState(
            e,
            `${getElementSignature(e.currentTarget || controller.ref.current)}.setUIState(${stringifyForDisplay(newUIState)}, "${e.type}") -> state unchanged, no update needed`,
          );
        }
        if (
          controlType === "input" &&
          controller.controlHostProps.type === "radio" &&
          !isInternalEvent(e) &&
          // The input a change dispatches comes back through here with the
          // state already in place, and the group was told of that change
          // before it was dispatched: told again, it runs its uiAction and
          // its command twice for one Enter, one --navi-select.
          !syntheticInputEventSet.has(e)
        ) {
          s.parentUIStateController?.onChildUIAction(controller, e, {
            stateChanged: false,
          });
        }
        if (e.currentTarget === null) {
          // A stale/reused event (currentTarget is null) means this is a debounced
          // callback firing the original input event after a timeout. The state hasn't
          // changed and this is not a live user gesture — skip uiAction and command.
          return false;
        }
        if (isInternalEvent(e)) {
          // navi writing to the control itself — a value handed down, a
          // state prop syncing back what the UI already shows, a rollback
          // putting back what was there. Nobody acted, and the value did
          // not move either, so there is nothing left to report: skip
          // uiAction and command, as the button/link and radio branches
          // above already do.
          return false;
        }
        if (e.type === "change") {
          // "change" fires after "input" for native inputs (date, color, etc.).
          // The "input" event already updated the state and fired uiAction.
          // When state is unchanged here it means "input" already ran — skip to
          // avoid a duplicate uiAction on the same user gesture.
          return false;
        }
        controller.onUIAction(e, {
          // An "input" is a change its action still has to answer: the state
          // is in place already when this control dispatched it.
          // An edit refused, failed or not sent yet is not accepted either.
          nothingToSend: e.type !== "input" && !controller.holdsEdit(),
        });
        return false;
      }
      // Where the change somebody made starts: what it draws is photographed
      // (see photographChange).
      if (s.props.viewTransition && somebodyActed(e)) {
        photographChange(s.props.viewTransition);
      }
      // set immediatly (don't wait for preact re-render) so ui is in the right state for:
      // - side effect
      // - any "input" event that might be dispatched below
      // Read through the scope: syncDomState closes over the render's props
      // (ref, type, pad), so the mount-time one would write a stale element.
      s.syncDomState(newUIState, e);
      controller.uiState = newUIState;
      ownUIStateSignal.value = newUIState;
      const controlProxyFor =
        controller.controlHostProps["navi-control-proxy-for"];
      // Radio group: when a radio becomes checked, uncheck all siblings.
      // We only update their UIState — no parent notification, no synthetic
      // input event (the browser never fires input on the unchecked radios,
      // and we don't want to trigger their action flow with a stale DOM value).
      // Uses the in-memory registry instead of DOM queries so this works even
      // when sibling items are virtualized (not in the DOM).
      // Form scoping is preserved by comparing parentUIStateController references.
      // Checked, not truthy: a radio holding `false` (two rows asking a
      // yes/no) is as checked as one holding a name, and the row that was
      // checked before has to let go all the same.
      if (
        isRadio &&
        newUIState !== undefined &&
        controller.name &&
        !controlProxyFor
      ) {
        const siblings = getRadioSiblings(controller);
        if (siblings) {
          const siblingUncheckEvent = new CustomEvent("radio_sibling_uncheck", {
            detail: {},
          });
          chainEvent(siblingUncheckEvent, e);
          for (const siblingController of siblings) {
            if (siblingController === controller) {
              continue;
            }
            if (
              siblingController.parentUIStateController !==
              s.parentUIStateController
            ) {
              continue;
            }
            // Only the sibling that IS checked has anything to let go of.
            // Asked anyway, an already-unchecked sibling still runs the
            // tail of its own setUIState (uiAction and all) — and a group
            // of N radios then pays N-1 of those on every selection, which
            // is what made every row of a selectable list re-render per
            // click.
            if (siblingController.uiState === undefined) {
              continue;
            }
            siblingController.setUIState(undefined, siblingUncheckEvent);
          }
        }
      }
      if (!isDebugNoop(debugUIState)) {
        debugUIState(e, `publishUIState(${stringifyForDisplay(newUIState)})`);
      }
      publishUIState(newUIState, e);
      // A picker hands what it holds to the control in its popup — see
      // useUIFacadeStateController, which is what puts this here.
      controller.pushStateDownToFacadeChild?.(newUIState, e);
      const el = controller.ref.current;
      // Always notify the element that its UI state changed.
      // Listeners use this to stay in sync (e.g. input_effect.js tracks currentState,
      // useUIState subscribes for reactive updates). Separate from navi_set_ui_state
      // which is the command; navi_ui_state_change is the notification.
      if (el) {
        dispatchInternalCustomEvent(el, "navi_ui_state_change", {
          event: e,
          value: newUIState,
        });
      }
      if (!controlProxyFor) {
        // When this controller is a real input that has a visible proxy
        // (linked via `navi-control-proxy-for`), mirror the new state to the
        // proxy DOM synchronously. Otherwise the proxy would only catch up
        // later through a React re-render — visible as e.g. two radios
        // appearing checked at once between the real input update and the
        // next render (radio_sibling_uncheck case).
        // Every mounted controller that declared itself as a proxy for this
        // one. Communicates directly to them — no DOM query needed.
        const proxyControllerSet = findProxyControllers(s.id);
        if (proxyControllerSet) {
          for (const proxyController of proxyControllerSet) {
            const mirrorEvent = new CustomEvent("proxy_mirror_state", {
              detail: {},
            });
            chainEvent(mirrorEvent, e);
            proxyController.setUIState(newUIState, mirrorEvent);
          }
        }
      }
      if (isInternalEvent(e)) {
        if (isPropagateDownEvent(e)) {
          // A bound signal mirrors what the control holds, and what it
          // holds just changed — see isPropagateDownEvent.
          writeBoundSignal(newUIState);
        }
        if (import.meta.dev && e.type === "facade_child_mount_sync") {
          const wasEmptyString =
            currentUIState === "" && newUIState === undefined;
          const wasUndefinedNowEmpty =
            currentUIState === undefined && newUIState === "";
          if (wasEmptyString) {
            warnOnce(
              `[navi] Picker mount sync changed state from "" to undefined. ` +
                `This will call uiAction on mount, which is likely unintended. ` +
                `Initialise the signal with undefined instead of "" to avoid this.`,
            );
          } else if (wasUndefinedNowEmpty) {
            warnOnce(
              `[navi] Picker mount sync changed state from undefined to "". ` +
                `This will call uiAction on mount, which is likely unintended. ` +
                `The child component is emitting "" for an empty value — it should emit undefined instead.`,
            );
          }
        }
        // Still fire uiAction so external listeners (e.g. signals) stay in
        // sync, but do NOT fire the command and do NOT notify the parent —
        // both would cause an infinite loop when a parent cascades state
        // down to its children (child command would re-trigger the cascade).
        // What a group hands a control it builds (initial_state_push) is
        // one of those values: the control did not start on it, it moved
        // there, and a mirror that missed it would show the field empty
        // until the first key (a popup's fields at the opening).
        // A control following what it was given (state_prop_change, or
        // the outside moving its default: outside_value_follow) does not
        // write its bound signal either: the signal is what it follows.
        // The one write that would change it is an emptied signal refilled
        // with the suggestion the control fell back on — a state the app
        // just took back, put back by the control.
        controller.onUIAction(e, {
          skipCommand: true,
          skipBoundSignal:
            e.type === "state_prop_change" || e.type === "outside_value_follow",
        });
        if (
          e.type === "facade_propagate_up" ||
          e.type === "cancel_rollback" ||
          e.type === "navi_reset_ui_state" ||
          e.type === "navi_rollback_ui_state" ||
          e.type === "auto_fix"
        ) {
          // Exception: when the facade propagates a child state change up to the
          // real picker input, also notify the parent group (e.g. Form) so it
          // keeps its cached aggregated state in sync and fires its own uiAction.
          // This is consistent with how a direct Input inside a Form behaves:
          // the Form's uiAction fires on every value change.
          // A cancel takes the same road back: the Form was told what the
          // popup was picking, so it has to be told the picker went back to
          // where it opened, or it sends a value the user said no to. A
          // reset is that road too, for a field put back after its own
          // action failed.
          // A correction is the same story once more: the Form sends what
          // its fields add up to, and a field that just put its own value
          // right has to be counted for the corrected one.
          s.parentUIStateController?.onChildUIAction(controller, e, {
            stateChanged: true,
          });
        }
        if (
          e.type === "state_prop_change" &&
          s.parentUIStateController &&
          !s.parentUIStateController.hasStateProp
        ) {
          // Exception: state_prop_change only fires on a control following a
          // prop of its own — a controlled state/value prop (see hasStateProp
          // above), or the `value` of a radio/checkbox no group chooses (see
          // onChildValueChange) — groups never cascade state down into such
          // children (see shouldPropagateStateToChild/hasStateProp checks,
          // and choosesOption), so this change
          // can never be an echo of the parent's own cascade. The loop risk this
          // suppression exists for only applies when the parent itself just pushed
          // this value down, which requires the parent to be controlled (have its
          // own state/value prop). When the parent is "stateless" (uncontrolled),
          // notifying it is always safe and necessary — otherwise its aggregated
          // state silently drifts out of sync with this child.
          s.parentUIStateController.onChildUIAction(controller, e, {
            stateChanged: true,
          });
        }
        if (
          e.type === "outside_value_follow" ||
          (e.type === "facade_child_mount_sync" && isOutsideValueFollow(e))
        ) {
          // Heard the way a control mounting on that value would be:
          // silently, nobody acted. But heard, all the way up — a picker
          // whose popup followed tells its own group in turn — or what
          // the groups send is not what is on screen.
          s.parentUIStateController?.onChildUIAction(controller, e, {
            stateChanged: true,
            silent: true,
          });
        }
        return true;
      }
      s.parentUIStateController?.onChildUIAction(controller, e, {
        stateChanged: true,
      });
      if (controlProxyFor) {
        // Proxy: forward the state change to the real input.
        // Use a dedicated internal event so that when the real input's setUIState
        // sees stateIsTheSame=true (already updated by the real input's own flow),
        // it does NOT fire onChildUIAction(stateChanged=false) back
        // to the group — which would trigger the group action with a stale value.
        const targetController = getUIStateControllerById(controlProxyFor);
        if (targetController) {
          if (!isDebugNoop(debugUIState)) {
            debugUIState(
              e,
              `forwarding set_ui_state "${newUIState}" to ${getElementSignature(targetController.ref.current)}`,
            );
          }
          const forwardEvent = new CustomEvent("proxy_forward_set_ui_state", {
            detail: {},
          });
          chainEvent(forwardEvent, e);
          targetController.setUIState(newUIState, forwardEvent);
        }
      }
      // Dispatch a synthetic "input" event so external listeners see the new
      // value. Skip when an input event on this element already exists in the chain.
      let syntheticInputFired = false;
      if (el) {
        const existingInputEvent = findEvent(e, (eInChain) => {
          return eInChain.type === "input" && eInChain.target === el;
        });
        if (!existingInputEvent) {
          if (el.tagName === "INPUT") {
            if (el.type === "radio" || el.type === "checkbox") {
              debugUIState(
                e,
                "dispatching synthetic input event without data for checkbox/radio",
              );
              dispatchSyntheticInput(
                el,
                new Event("input", { bubbles: true }),
                e,
              );
              syntheticInputFired = true;
            } else {
              debugUIState(
                e,
                `dispatching synthetic input event with data "${newUIState}" for input`,
              );
              dispatchSyntheticInput(
                el,
                new InputEvent("input", {
                  bubbles: true,
                  cancelable: true,
                  inputType: "insertText",
                  data: newUIState,
                }),
                e,
              );
              syntheticInputFired = true;
            }
          } else if (el.tagName === "SELECT" || el.tagName === "TEXTAREA") {
            debugUIState(
              e,
              `dispatching synthetic input event for ${el.tagName.toLowerCase()} "${newUIState}"`,
            );
            // A plain Event, not an InputEvent: that is what the browser
            // itself fires on a select, and input_effect reads the value off
            // the element anyway.
            dispatchSyntheticInput(
              el,
              new Event("input", { bubbles: true }),
              e,
            );
            syntheticInputFired = true;
          }
        }
      }
      if (!syntheticInputFired) {
        // When a synthetic "input" event was dispatched, the stateIsTheSame path
        // already called onUIAction via the input event handler — skip here to
        // avoid a duplicate uiAction on the same user gesture.
        controller.onUIAction(e);
      }
      // Sync validity after state change: re-check constraints against the new value.
      // Internal events (programmatic) → silent check only.
      // User events → full sync (may open/close callout).
      if (isInternalEvent(e)) {
        controller.rules.validation.checkValidity({ event: e });
      } else {
        controller.rules.validation.syncValidity(e);
      }
      return true;
    },
    clearUIState: (e) => {
      controller.setUIState(resolveClearedUIState(controller), e);
      emptyUnreadableText(controller);
    },
    // Back to where the control starts. What it accepted meanwhile stays
    // the rollback target: a reset is a value put on the control, not one
    // the outside said yes to.
    resetUIState: (e) => {
      controller.commandAwaitingAction = null;
      const resetUIState = resolveResetUIState(controller);
      controller.setUIState(resetUIState, e);
      emptyUnreadableText(controller);
      // A bound signal mirrors what the control holds (see
      // PROPAGATE_DOWN_EVENT_SET), so it goes back too.
      writeBoundSignal(resetUIState);
      controller.followDefaultValue();
    },
    // Back to what the outside last accepted: the run that took the
    // value away failed or was called off, or the edit was cancelled.
    rollbackUIState: (e) => {
      controller.commandAwaitingAction = null;
      controller.setUIState(controller.state, e);
      emptyUnreadableText(controller);
      // What the control holds moved back, and a bound signal mirrors what
      // it holds (see PROPAGATE_DOWN_EVENT_SET). Left on the value the
      // rollback just undid — written there by the control itself at the
      // pick — the signal would hand it straight back on the next render,
      // and the refused value would win over the rollback.
      writeBoundSignal(controller.state);
      controller.followDefaultValue();
    },
    // The rollback of a control whose run was refused or called off after
    // it left the page (see rollBackLeftControl in control_hooks.jsx): no
    // element is left to hear it, but the control still knows what it
    // accepted, and its bound signal goes back with it. What it put back,
    // for the picker it was the popup of.
    rollBackAfterLeaving: (e) => {
      controller.rollbackUIState(e);
      return { uiState: controller.state };
    },
    // Something typed, picked or toggled since the value the outside last
    // gave or accepted.
    holdsEdit: () => {
      return !compareTwoJsValues(controller.uiState, controller.state);
    },
    // An uncontrolled control starts on its defaultValue, and a new one is
    // what it would start on if it were mounted again — a record saved
    // and handed back normalized, refreshed from elsewhere. It takes it
    // while it holds no edit. An edit is never undone; the default waits
    // for it to be accepted or rolled back.
    followDefaultValue: () => {
      // A bound signal carries its own default, followed through
      // stateFromSignal; a proxy shows the control it stands for.
      if (
        controller.hasStateProp ||
        controller.isProxy ||
        controller.props.signal
      ) {
        return;
      }
      const { defaultValue } = controller;
      if (compareTwoJsValues(defaultValue, controller.defaultValueTaken)) {
        return;
      }
      if (controller.holdsEdit()) {
        return;
      }
      controller.defaultValueTaken = defaultValue;
      controller.state = defaultValue;
      controller.startState = defaultValue;
      controller.setUIState(
        defaultValue,
        new CustomEvent("outside_value_follow", { detail: {} }),
      );
    },
    // A bound signal reaches the control at the render its write schedules.
    // A reader answering before that render (a picker closed in the tick its
    // signal was written) takes the signal now, through the render's own
    // rule; the render then finds nothing new. A checkbox's signal speaks in
    // booleans and is left to the render.
    followBoundSignalNow: () => {
      const { controlInfo } = s;
      const boundSignal = controlInfo.signal;
      if (!boundSignal || controlInfo.signalHoldsChecked) {
        return;
      }
      const signalValue = boundSignal.peek();
      const followingInfo = controlInfo.hasStateProp
        ? {
            ...controlInfo,
            state: signalValue,
            stateInitial: signalValue,
            value:
              controlInfo.controlType === "input"
                ? signalValue
                : controlInfo.value,
          }
        : {
            ...controlInfo,
            stateFromSignal:
              signalValue === undefined
                ? controller.props.defaultValue
                : signalValue,
          };
      updateLeafControllerScope(s, {
        props: s.props,
        controlInfo: followingInfo,
        emptyUIState: s.emptyUIState,
        parentUIStateController: s.parentUIStateController,
      });
    },
    // Read by the callout manager when it has nowhere else to point.
    getCalloutAnchorElement: (event) =>
      resolveCalloutAnchorElement(controller.ref.current, event),
    // What the outside said yes to becomes what is acknowledged, so it is
    // where a rollback goes back to: the value a run went out with when it
    // is that run's answer (`{ sentUIState }`), else what the control
    // shows. Not what it shows once a run answers: a newer value may be on
    // its way by then (typed meanwhile, queued behind an optimistic run),
    // and only its own answer settles it. Left alone for a control whose
    // value a `value`/`checked` prop GIVES — the prop is already its
    // truth. A bound signal is not such a prop: the control writes it.
    acknowledgeUIState: (answer) => {
      if (controller.hasStateProp && !controller.props.signal) {
        return;
      }
      // A picker told yes is told for what its popup shows too, the way a
      // group tells its children. First, so that a default one of them
      // takes on the way is part of what this control accepts below.
      controller.facadeChild?.acknowledgeUIState();
      controller.state =
        answer && Object.hasOwn(answer, "sentUIState")
          ? answer.sentUIState
          : controller.uiState;
      controller.followDefaultValue();
    },
    onActionEnd: (e) => {
      debugUIState(`"${controlType}" actionEnd called`);
      acknowledgeOwnAction(controller, e);
      controller.rules.validation.syncValidity(e);
    },
    onActionError: (e) => {
      debugUIState(`"${controlType}" actionError called`);
      controller.rules.validation.syncValidity(e, { report: true });
    },
    subscribe: subscribeUIState,
    // Leaf controls act as a transparent pass-through so that controls
    // nested inside them (e.g. an Input inside a List.Item) can bubble
    // up registration to the nearest group ancestor.
    registerChild: (childUIStateController, options) => {
      s.parentUIStateController?.registerChild(childUIStateController, options);
    },
    unregisterChild: (childUIStateController) => {
      s.parentUIStateController?.unregisterChild(childUIStateController);
    },
    onChildValueChange: (childUIStateController) =>
      Boolean(
        s.parentUIStateController?.onChildValueChange(childUIStateController),
      ),
    collectsChild: (childUIStateController) =>
      Boolean(s.parentUIStateController?.collectsChild(childUIStateController)),
    onChildUIAction: (childUIStateController, e, options) => {
      s.parentUIStateController?.onChildUIAction(
        childUIStateController,
        e,
        options,
      );
    },
  };
  const rules = createControlRules(controller, {
    debugPopup,
    debugInteraction,
    debugUIState,
    debugFocus,
  });
  controller.rules = rules;

  return {
    controller,
    parentUiStateSignalHolder,
    emptyUIStateSignal,
  };
};
const updateLeafControllerScope = (
  { controller },
  { props, controlInfo, emptyUIState, parentUIStateController },
) => {
  // Raw Preact props from the current render. These are the component's input props,
  // not the resolved/curated host props. useInteractiveProps overwrites
  // uiStateController.controlHostProps with the resolved subset on every render.
  controller.props = props;
  // Re-sync to this render's ref object. It's normally stable, but it can
  // legitimately change identity (e.g. switching from an internal fallback
  // ref to a forwarded one, or across an interrupted/resumed render such as
  // a Suspense boundary resolving) — if we kept the original ref forever,
  // `ref.current` would be stuck at whatever it was at creation time, even
  // after the controller has moved on to a different, live DOM node.
  controller.ref = props.ref;
  controller.id = props.id; // never supposed to change, not supported for now
  controller.name = props.name;
  controller.emptyUIState = emptyUIState;
  controller.parentUIStateController = parentUIStateController;
  const {
    value,
    defaultValue,
    hasStateProp,
    state,
    stateInitial,
    stateFromSignal,
  } = controlInfo;
  const valueMoved = !compareTwoJsValues(value, controller.value);
  controller.value = value;
  controller.defaultValue = defaultValue;
  // An optimistic control with work in flight keeps the user's intent on
  // screen: an incoming external state is the echo of an intermediate
  // commit (the first of two queued toggles landing), and the queued
  // request about to go out was built on top of the UI state —
  // overwriting it would both flash the superseded value and send it.
  // `controller.state` is still taken below: it is the last known good
  // state, the rollback target if the chain fails.
  const optimisticWorkInFlight = Boolean(
    props.optimistic &&
    (controller.actionInFlight || controller.queuedActionAllowedEvent),
  );
  if (hasStateProp) {
    controller.hasStateProp = true;
    const currentState = controller.state;
    if (!compareTwoJsValues(state, currentState)) {
      // A bound signal controls the state the way a `value` prop does —
      // and, unlike a `value`, it is written by the control itself at
      // every ui action. Read back here on a control that runs an action,
      // a signal matching the ui state is that echo (see the signal branch
      // below for the same rule on an uncontrolled control): `state` is
      // the rollback target, and taking the echo would make resetOnError
      // put back the very value the action is about to send, or has just
      // been refused. The action settles it — success acknowledges,
      // failure resets to what is kept here.
      const signalEchoesOwnWrite =
        Boolean(controlInfo.signal) &&
        Boolean(props.action) &&
        compareTwoJsValues(state, controller.uiState);
      if (!signalEchoesOwnWrite) {
        controller.state = state;
        if (!optimisticWorkInFlight) {
          controller.setUIState(state, new CustomEvent("state_prop_change"));
        }
      }
    }
  } else {
    if (controller.hasStateProp) {
      controller.hasStateProp = false;
      controller.state = stateInitial;
      controller.startState = stateInitial;
      controller.stateFromSignalPrevious = stateInitial;
    }
    if (controlInfo.signal) {
      // The other half of a bound signal: the control follows it when
      // something else writes it. Compared against what the signal last
      // said, never against the ui state — otherwise typing into an
      // uncontrolled control would be undone on the next render. A write
      // coming from the control itself lands here with the value already in
      // place, and setUIState treats an unchanged state as a no-op.
      if (
        !compareTwoJsValues(stateFromSignal, controller.stateFromSignalPrevious)
      ) {
        controller.stateFromSignalPrevious = stateFromSignal;
        // On a control that runs an action, a signal matching the ui state
        // is the echo of the control's own write (setUIState wrote the
        // signal at the press — for a picker, at the pick, before the
        // close even runs the action). `state` is the rollback target —
        // the last value the outside accepted — and the echo must not
        // become it: resetOnError would then "restore" the very value the
        // server is about to refuse. The action settles `state` on its
        // own: success acknowledges (state = uiState), failure resets to
        // the state kept here. A control with no action has no such
        // settlement, so it keeps following the signal.
        const signalEchoesOwnWrite =
          Boolean(props.action) &&
          compareTwoJsValues(stateFromSignal, controller.uiState);
        if (!signalEchoesOwnWrite) {
          controller.state = stateFromSignal;
          if (!optimisticWorkInFlight) {
            controller.setUIState(
              stateFromSignal,
              new CustomEvent("state_prop_change"),
            );
          }
        }
      }
    }
    if (valueMoved && controlInfo.signalHoldsChecked && !controlInfo.signal) {
      // A checked radio/checkbox holds its value, so what it held is said
      // in the old one. Among options a group chooses from, it is another
      // option, and the group places it. Otherwise it stays checked or
      // not, worth the new value — what HTML does — and so do the states a
      // rollback or a new default is compared with.
      const placedByGroup = Boolean(
        parentUIStateController?.onChildValueChange(controller),
      );
      if (!placedByGroup) {
        const sayInNewValue = (held) =>
          held === undefined ? undefined : value;
        controller.state = sayInNewValue(controller.state);
        controller.defaultValueTaken = sayInNewValue(
          controller.defaultValueTaken,
        );
        controller.setUIState(
          sayInNewValue(controller.uiState),
          new CustomEvent("state_prop_change"),
        );
      }
    }
    controller.followDefaultValue();
  }
};

const CANNOT_DERIVE = Symbol("cannot_derive");

// A child that groups other controls and was given no name of its own, holding
// an object — the only shape that can be merged into the object around it.
// A nameless LEAF (an input nobody named) is still a mistake and still warns.
const isNamelessGrouping = (child, uiState) =>
  typeof child.registerChild === "function" &&
  uiState !== null &&
  typeof uiState === "object" &&
  !Array.isArray(uiState);

// Is this value the empty the child writes when it holds nothing? Reading it
// back out of the object means the child holds nothing — which is `undefined`,
// not the empty itself (see the object group's distributeChildUIState below).
export const uiStateIsChildEmpty = (uiState, child) => {
  const { emptyUIState } = child;
  if (emptyUIState === undefined) {
    return false;
  }
  if (uiState === emptyUIState) {
    return true;
  }
  // The empties are shapes, not identities: what comes back down went through
  // a restore, a signal or an action and is a different array/object than the
  // EMPTY_ARRAY/EMPTY_OBJECT that went up.
  if (Array.isArray(emptyUIState)) {
    return Array.isArray(uiState) && uiState.length === 0;
  }
  if (typeof emptyUIState === "object" && emptyUIState !== null) {
    return (
      uiState !== null &&
      typeof uiState === "object" &&
      !Array.isArray(uiState) &&
      Object.keys(uiState).length === 0
    );
  }
  return false;
};

const firstDefinedChildUIState = (children) => {
  for (const child of children) {
    const childUIState = child.uiState;
    if (childUIState !== undefined) {
      return childUIState;
    }
  }
  return undefined;
};

// Where a control that cannot point at itself puts what it has to say.
//
// A control drawn by something ELSE answers for a box bigger than itself: a
// list row's selection is a visually hidden checkbox inside a whole pressable
// row, so a callout anchored on the control lands in the middle of that row,
// pointing at nothing. What the press landed on is what the sentence is about
// — another control in the same box takes it (the button that invites, the
// picker that opens), and the box itself takes what was aimed at the box.
//
// Answering null leaves the callout where it would have gone, which is also
// what a box asks for once and for all with `data-callout-anchor="item"`.
const resolveCalloutAnchorElement = (element, event) => {
  if (!element || !element.closest("[navi-visually-hidden]")) {
    return null;
  }
  const target = event?.target;
  if (!target || !target.closest) {
    return null;
  }
  const controlRoot = findControlRoot(element);
  if (
    !controlRoot ||
    controlRoot.getAttribute("data-callout-anchor") === "item"
  ) {
    return null;
  }
  const controlHost = target.closest("[navi-control-host]");
  if (
    !controlHost ||
    controlHost === element ||
    !controlRoot.contains(controlHost) ||
    controlHost.closest("[navi-visually-hidden]")
  ) {
    return null;
  }
  return controlHost;
};

/**
 * A named button says which button sent: its name and value join the value of
 * the group asking for it (a Form, a ControlGroup), as HTML's submitter does.
 * Written at the press, and again by every send for its own requester — the
 * stand-in for an Enter included (see sendCommand) — so a send says which
 * button asked for IT, never the one a refused press left behind.
 */
const mergeRequesterButtonIntoGroup = (buttonController, e) => {
  const buttonName = buttonController.controlHostProps.name;
  if (!buttonName) {
    return;
  }
  const parentController = buttonController.parentUIStateController;
  if (!parentController || !parentController.wantRequesterButtonState) {
    return;
  }
  const currentState = parentController.uiState;
  const buttonValue = buttonController.uiState;
  if (currentState && currentState[buttonName] === buttonValue) {
    return;
  }
  parentController.syncInternalState({
    ...currentState,
    [buttonName]: buttonValue,
  });
  // The sender's value is part of the answer, and whoever mirrors this group —
  // a picker, through its façade — reads the group's state, not its
  // children's: told the way a mount sync is (silently, nobody has answered
  // yet), so the send that follows finds the value there. Not through the
  // group's own onChange: that re-aggregates from the children, and a button
  // is not one.
  parentController.parentUIStateController?.onChildUIAction?.(
    parentController,
    e,
    { stateChanged: true, silent: true },
  );
};

// A run that came back with a yes settles what the control is worth — but only
// for the control the run BELONGS to. Anything with a `command` still fires its
// own navi_action_* events (it is given a placeholder action so they exist),
// and taking those for an acknowledgement is how a row would remember its own
// selection as accepted and hand it back on the group's rollback.
//
// What the run went out with is what is accepted, carried by the
// navi_action_allowed event that started it (see control_action.js).
const acknowledgeOwnAction = (controller, actionEndEvent) => {
  if (!controller.props.action) {
    return;
  }
  const actionAllowedEvent = actionEndEvent.detail.event;
  controller.acknowledgeUIState(
    actionAllowedEvent
      ? { sentUIState: actionAllowedEvent.detail.uiState }
      : undefined,
  );
};

// What a group of checkboxes or radios is worth is a claim about values, and
// a value whose box is not there cannot be contradicted by that box: a row
// scrolled out of a virtualized list, a filtered-out option, a whole page being
// parked while a route action reruns — its children leave one at a time, and
// each partial reading would otherwise be taken for the answer and written
// into whatever the group is bound to (an array signal emptied down to `[]`
// by its own unmount). `kept` is what the group holds as it is asked; a value
// in it stays until a DRAWN child carrying that value says otherwise.
//
// Read off the group rather than remembered here on purpose: a value put ON
// the group (a `value` prop, a signal, a reopened popup) replaces the whole
// selection, and a private memory would go on holding the rows it could not
// see being unselected.
const keptAndCheckedChildUIStates = (children, fallbackState, kept) => {
  const drawnValues = new Set(children.map((child) => child.props.value));
  const values = Array.isArray(kept)
    ? kept.filter((value) => !drawnValues.has(value))
    : [];
  for (const child of children) {
    if (child.uiState !== undefined) {
      values.push(child.uiState);
    }
  }
  return values.length === 0 ? undefined : values;
};
const keptOrFirstDefinedChildUIState = (children, fallbackState, kept) => {
  for (const child of children) {
    if (child.uiState !== undefined) {
      return child.uiState;
    }
  }
  // No drawn child claims it. If the child that held it IS drawn, it was really
  // deselected; if it is not, the group keeps what it holds.
  const keptIsDrawn = children.some((child) => child.props.value === kept);
  if (keptIsDrawn) {
    return undefined;
  }
  return kept;
};
// The same claim, for an object: a key whose control is not there cannot be
// contradicted by it — a slide not built yet (SlideContainer mount="near"), a
// row scrolled out, a page parked. A key of `kept` stays until a control of
// that name, there, says otherwise; a value put ON the group replaces the
// whole object, which is how a key is dropped on purpose.
const keptAndNamedChildUIStates = (children, fallbackState, kept) => {
  const groupValues =
    kept !== null && typeof kept === "object" && !Array.isArray(kept)
      ? { ...kept }
      : {};
  return Object.assign(
    groupValues,
    readNamedChildUIStates(children, { warnNameless: true }),
  );
};
// Reads `props.type` for the reason given above GROUP_DEFAULTS.
const isRadioControl = (child) =>
  child.controlType === "input" && child.props?.type === "radio";
// What the named controls among `children` say, one key each. A nameless
// GROUP is a grouping, not a value: it exists to hold its children together
// (a WheelGroup sharing navigation, a fieldset-ish cluster) without claiming a
// key of its own, so what its controls say is written as if they were here.
// Naming it is what turns the same group into one key — see ControlGroup's
// `name`. Only what its CONTROLS say: such a grouping is handed the whole
// object around it (see distributeChildUIState below) and keeps what they do
// not answer for, so merged whole it would carry its siblings' keys back up,
// stale.
const namelessChildWarnedSet = new WeakSet();
const readNamedChildUIStates = (children, { warnNameless }) => {
  const values = {};
  for (const child of children) {
    const { name } = child;
    // A control holding nothing writes its own empty, not a hole: the key is in
    // the object either way, and what is read from it keeps the shape the
    // reader was promised (see resolveEmptyUIState).
    const uiState = uiStateOrEmpty(child.uiState, child.emptyUIState);
    if (!name) {
      if (isNamelessGrouping(child, uiState)) {
        Object.assign(
          values,
          child.keepsUnansweredKeys
            ? readNamedChildUIStates(child.getChildControllers(), {
                warnNameless: false,
              })
            : uiState,
        );
        continue;
      }
      if (
        import.meta.dev &&
        warnNameless &&
        !namelessChildWarnedSet.has(child)
      ) {
        // Once per child: the group reads its children at every change.
        namelessChildWarnedSet.add(child);
        console.warn(
          "A group child is missing a name property, its state won't be included in the group state: give it a `name` if it is part of this answer, or `standalone` if it answers for itself (docs/form_changed.md).",
          child,
        );
      }
      continue;
    }
    // Radios sharing a name answer one key together: the checked one says it,
    // the others have nothing to say about it.
    if (
      isRadioControl(child) &&
      child.uiState === undefined &&
      Object.hasOwn(values, name)
    ) {
      continue;
    }
    values[name] = uiState;
  }
  return values;
};

const choosesEveryOption = () => true;
// The radio holding `groupUIState` is checked; its siblings are not.
const distributeToRadio = (groupUIState, childUIStateController) => {
  const childSelected = childUIStateController.props.value === groupUIState;
  if (childSelected) {
    return childUIStateController.props.value;
  }
  return undefined;
};

// Default aggregate/distribute implementations keyed by controlType or stateType.
// Looked up in useUIGroupStateController to fill in omitted aggregateChildStates /
// distributeChildUIState. If neither a default nor an explicit impl is found for a
// group, creation throws so the caller knows it must supply them.
// `choosesOption(child)`: whether what the group holds says which option a
// radio/checkbox child is (every one in a RadioGroup, the radios of one name in
// a form), rather than carrying what that child is worth (a lone checkbox in a
// form). Absent, every option. See onChildValueChange.
// The radio/checkbox filters read `props.type`, which controlHostProps copies:
// a child is also asked about while rendering, before its first render has
// built controlHostProps (see collectsChild).
const GROUP_DEFAULTS = {
  radio_group: {
    childControlFilter: isRadioControl,
    aggregateChildStates: keptOrFirstDefinedChildUIState,
    distributeChildUIState: distributeToRadio,
  },
  checkbox_group: {
    childControlFilter: (child) =>
      child.controlType === "input" && child.props?.type === "checkbox",
    aggregateChildStates: keptAndCheckedChildUIStates,
    distributeChildUIState: (newUIState, childUIStateController) => {
      const childSelected =
        Array.isArray(newUIState) &&
        newUIState.includes(childUIStateController.props.value);
      if (childSelected) {
        return childUIStateController.props.value;
      }
      return undefined;
    },
  },
  // One value, not an object: the group holds whatever its single meaningful
  // child holds. What a picker's popup does — the list inside it IS the value,
  // and naming it would only add a key nobody asked for. A popup containing a
  // real form uses "object" (the default) instead.
  single: {
    // The same exclusions canRegisterAsFacadeChild already makes below (the
    // picker façade asked the very same question: which child IS the value).
    // Buttons and links never hold one. A control *carrying* navi-list is the
    // search box driving some other list — not the list itself, which stays a
    // perfectly good single value here (one item, or the array a multiple list
    // exposes). Excluding the searcher is what leaves the list alone.
    childControlFilter: (child) => {
      if (child.controlType === "button" || child.controlType === "link") {
        return false;
      }
      if (child.props?.["navi-list"]) {
        return false;
      }
      return true;
    },
    aggregateChildStates: firstDefinedChildUIState,
    distributeChildUIState: (newUIState) => newUIState,
    choosesOption: () => false,
  },
  object: {
    // Buttons are not fields. HTML has always been clear about it: a submit
    // button's name/value is sent only when it is the one that submitted, which
    // is how a form offers two ways out ("save" / "delete") and still knows
    // which was pressed. Aggregated like the fields, every button would be in
    // the value at once and the last one would win — pressing Enter (which
    // sends through the FIRST submit button) would then carry the LAST button's
    // meaning. The one that was actually pressed writes itself in on its own,
    // through wantRequesterButtonState (see the button branch in
    // useUIStateController).
    childControlFilter: (child) => {
      return child.controlType !== "button" && child.controlType !== "link";
    },
    aggregateChildStates: keptAndNamedChildUIStates,
    choosesOption: isRadioControl,
    distributeChildUIState: (newUIState, child) => {
      const childName = child.name;
      if (
        childName &&
        newUIState !== null &&
        typeof newUIState === "object" &&
        Object.prototype.hasOwnProperty.call(newUIState, childName)
      ) {
        const childUIState = newUIState[childName];
        // The exact inverse of the empty aggregateChildStates wrote just
        // above: what a child holding nothing put into the object
        // must come back out as nothing. Handed back as-is it reads as a value
        // — a checkbox takes any state that is not `undefined` as checked,
        // `false` included (see the `checked` line in control_hooks'
        // toDomProps) — so restoring the object (a picker cancelling on Escape)
        // would check every box it contains, and the group would then re-derive
        // the `true` nobody said.
        if (uiStateIsChildEmpty(childUIState, child)) {
          return undefined;
        }
        // The key names one of the radios sharing it (see
        // readNamedChildUIStates): handed to each, it would check them all.
        if (isRadioControl(child)) {
          return distributeToRadio(childUIState, child);
        }
        return childUIState;
      }
      // Merged in on the way up (see above), so on the way down it takes the
      // whole object: its controls pick out their own keys, and it keeps the
      // rest for those of its controls that are not there yet.
      // Only for a child with no name of its own: the same condition the
      // aggregate applies before merging. A NAMED child holding an object (a
      // `type="object"` picker, say) answers for one key, and the object it is
      // not mentioned in says nothing about it — handing it the whole value
      // would make it hold the group.
      if (!childName && isNamelessGrouping(child, child.uiState)) {
        return newUIState;
      }
      if (
        newUIState !== null &&
        typeof newUIState === "object" &&
        Object.keys(newUIState).length === 0
      ) {
        // An object with nothing in it is not a partial answer, it is the
        // absence of one — a group being cleared — and every child empties. A
        // partial object leaves the children it does not name alone, which is
        // what CANNOT_DERIVE says below: a value that mentions `start` says
        // nothing about `end`, an empty one says there is no answer at all.
        return undefined;
      }
      return CANNOT_DERIVE;
    },
  },
};

/**
 * Manages the aggregated UI state of a group of child controls (radio list, checkbox list, etc.).
 *
 * Children register themselves automatically on mount and unregister on unmount.
 * Whenever a child fires a UI action, the group re-aggregates all child states
 * via `aggregateChildStates` and reacts accordingly.
 *
 * **What moves the group**:
 *
 * - `onChildUIAction(child, e, { stateChanged, silent })` — a child said something. When
 *   its state moved, the group re-aggregates and `applyState` tells everyone: the bound
 *   signal, the parent, `uiAction`, the command, `navi_ui_state_change`. When it did not
 *   (re-clicking the selected radio), only `onUIAction` runs. `silent` (a child mounting,
 *   unmounting) brings the group up to date without `uiAction` nor command.
 *
 * - `setUIState(newUIState, e)` — a value put ON the group (a parent, a picker,
 *   `--navi-update`): placed on the children, then told like the above, the command
 *   only when somebody asked for that value (`--navi-update`).
 *
 * - `syncInternalState(newUIState)` — moves the state and its signal, tells nobody else.
 *
 * The group's `action` is not run from here: it follows the child's own run
 * (`auto_group_action` in control_hooks.jsx).
 *
 * **Filtering**: `childControlFilter` can exclude certain child types from aggregation
 * (e.g. ignoring buttons inside a selectable list).
 *
 * **Aggregating**: `aggregateChildStates(children, fallbackState, stateNow)` — what the
 * children add up to. `fallbackState` is the empty of the declared `stateType`;
 * `stateNow` is what the group is worth as it is asked, which an aggregate reads to
 * answer for children that are not there (a selectable list whose selected row is not
 * drawn).
 */
export const useUIGroupStateController = (
  props,
  controlType,
  {
    stateType,
    childControlFilter,
    aggregateChildStates,
    distributeChildUIState,
    distributeChildStates,
    wantRequesterButtonState,
    uiActionInternal,
    allowCapture = false,
    cascadeValidationToChildren = false,
    standalone,
  },
) => {
  const debugPopup = useDebugPopup();
  const debugInteraction = useDebugInteraction();
  const debugUIGroup = useDebugUIState();
  const debugFocus = useDebugFocus();

  // What the group is worth is one key per child (or one item per child) only
  // as long as nobody said otherwise: a group with its own aggregate is worth
  // whatever IT says — a "HH:MM", an ISO duration — and the shape checks in
  // setUIState below are about the default shape, not about that one.
  const stateShapeIsTheDefaultOne =
    !aggregateChildStates && !distributeChildUIState && !distributeChildStates;
  const defaults = GROUP_DEFAULTS[controlType] ?? GROUP_DEFAULTS[stateType];
  const resolvedChildControlFilter =
    childControlFilter ?? defaults?.childControlFilter ?? null;
  const resolvedAggregateChildStates =
    aggregateChildStates ?? defaults?.aggregateChildStates;
  const resolvedDistributeChildUIState =
    distributeChildUIState ?? defaults?.distributeChildUIState;
  // The plural half of the pair: `aggregateChildStates` already sees all the
  // children at once, and a group whose value is not one key per child usually
  // needs the same view on the way down — which of four seats each player takes
  // cannot be decided one seat at a time. Given both, the plural one wins.
  const resolvedDistributeChildStates =
    distributeChildStates ?? defaults?.distributeChildStates;
  // See onChildValueChange. A distribute of the caller's own places such a
  // child the way it places one arriving.
  const resolvedChoosesOption =
    distributeChildUIState || distributeChildStates
      ? choosesEveryOption
      : (defaults?.choosesOption ?? choosesEveryOption);
  if (
    typeof resolvedAggregateChildStates !== "function" ||
    typeof resolvedDistributeChildUIState !== "function"
  ) {
    throw new Error(
      `No aggregate/distribute implementation found for controlType="${controlType}" stateType="${stateType}". ` +
        `Either use a known controlType/stateType or provide aggregateChildStates and distributeChildUIState explicitly.`,
    );
  }
  // See the leaf controller's own `standalone` above: the same opt-out, and a
  // group taking it also takes its whole subtree out — the controls inside it
  // register into IT, and it registers into nobody.
  const parentFromContext = useContext(ParentUIStateControllerContext);
  const parentUIStateController = standalone ? undefined : parentFromContext;
  // A bound signal seeds the group the way `defaultValue` does — uncontrolled,
  // with the signal's current value as what it starts on. Write-back is handled
  // by applyState's own boundSignal; the read half is below: children are
  // placed from it when they register, and again whenever it moves.
  const boundSignal = props.signal;
  // The signal is the source of truth, here as on a leaf control: a `value`
  // passed alongside is ignored, not merged. Both halves have to agree on that
  // — a group that placed its children from `value` while writing the user's
  // choice into the signal answered to two owners at once.
  if (boundSignal) {
    warnSignalCollision(props, controlType, "value");
  }
  const hasValueProp = !boundSignal && Object.hasOwn(props, "value");
  const hasOwnDefaultValueProp = Object.hasOwn(props, "defaultValue");
  const hasDefaultValueProp = hasOwnDefaultValueProp || Boolean(boundSignal);
  const { id, name, value, uiAction } = props;
  // A signal holding something wins over `defaultValue`: the default is a
  // suggestion of where to start (and where a reset goes back to), the signal's
  // value is the answer — same precedence a leaf control applies (see
  // control_hooks' own resolveControlInfo).
  const defaultValue =
    boundSignal && boundSignal.value !== undefined
      ? boundSignal.value
      : hasOwnDefaultValueProp
        ? props.defaultValue
        : boundSignal?.value;
  const ref = props.ref;
  const fallbackState =
    stateType === "array"
      ? EMPTY_ARRAY
      : stateType === "object"
        ? EMPTY_OBJECT
        : undefined;
  // A group told what it holds holds it from the start, before any child has
  // registered to show it: what it was given is the answer, and the children
  // are where that answer is shown (see stateGivenFromAbove).
  const stateInitial =
    hasValueProp && (value !== undefined || !stateShapeIsTheDefaultOne)
      ? value
      : hasDefaultValueProp && defaultValue !== undefined
        ? defaultValue
        : fallbackState;
  const groupIsRenderingRef = useRef(false);
  const pendingChangeRef = useRef(null);
  groupIsRenderingRef.current = true;
  pendingChangeRef.current = null;

  const scope = useRenderScope(
    createGroupControllerScope,
    updateGroupControllerScope,
    {
      ref,
      parentUIStateController,
      uiAction,
      uiActionInternal,
      id,
      name,
      value,
      defaultValue,
      hasValueProp,
      hasDefaultValueProp,
      // `props` is what writeBoundSignal reads to find the bound `signal`.
      // Missing here, a group whose component never re-renders between mount
      // and the first choice wrote nothing back into its signal — and said
      // nothing about it: the list showed the choice, the signal stayed empty.
      props,
    },
    {
      controlType,
      stateType,
      stateInitial,
      fallbackState,
      stateShapeIsTheDefaultOne,
      defaults,
      resolvedChildControlFilter,
      resolvedAggregateChildStates,
      resolvedDistributeChildUIState,
      resolvedDistributeChildStates,
      resolvedChoosesOption,
      wantRequesterButtonState,
      allowCapture,
      cascadeValidationToChildren,
      groupIsRenderingRef,
      pendingChangeRef,
      debugPopup,
      debugInteraction,
      debugUIGroup,
      debugFocus,
    },
  );

  const { controller } = scope;
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) {
      el.__uiStateController__ = controller;
    }
    return () => {
      if (el && el.__uiStateController__ === controller) {
        delete el.__uiStateController__;
      }
      onUIStateControllerDestroyed(controller);
    };
  }, []);

  const { parentUIStateController: parentController } = scope;
  useLayoutEffect(() => {
    if (!parentController) {
      return undefined;
    }

    debugUIGroup(
      `"${controlType}" registering into "${parentController.controlType}"`,
    );
    parentController.registerChild(controller);
    return () => {
      debugUIGroup(
        `"${controlType}" unregistering from "${parentController.controlType}"`,
      );
      parentController.unregisterChild(controller);
    };
  }, [parentController]);

  useLayoutEffect(() => {
    groupIsRenderingRef.current = false;
    // Its children have registered by now: the commit's count replaces what
    // was assumed while they had not.
    scope.countFields();
    const pendingChange = pendingChangeRef.current;
    if (pendingChange) {
      pendingChangeRef.current = null;
      const batchedEvent = new CustomEvent(
        `${controlType}_batched_ui_state_update`,
        { detail: {} },
      );
      chainEvent(batchedEvent, pendingChange.e);
      scope._onChange(batchedEvent, {
        notifyExternal: pendingChange.notifyExternal,
        actingChild: pendingChange.actingChild,
      });
    }
  });

  return controller;
};
const createGroupControllerScope = (
  s,
  {
    controlType,
    stateType,
    stateInitial,
    fallbackState,
    stateShapeIsTheDefaultOne,
    defaults,
    resolvedChildControlFilter,
    resolvedAggregateChildStates,
    resolvedDistributeChildUIState,
    resolvedDistributeChildStates,
    resolvedChoosesOption,
    wantRequesterButtonState,
    allowCapture,
    cascadeValidationToChildren,
    groupIsRenderingRef,
    pendingChangeRef,
    debugPopup,
    debugInteraction,
    debugUIGroup,
    debugFocus,
  },
) => {
  const childUIStateControllerArray = [];
  // Tracks children rejected by the filter and delegated upward (bubble-up).
  const delegatedChildren = new Map();
  const isMonitoringChild = (childUIStateController) => {
    if (childUIStateController.isProxy) {
      return false;
    }
    if (
      resolvedChildControlFilter &&
      !resolvedChildControlFilter(childUIStateController)
    ) {
      return false;
    }
    return true;
  };
  const shouldPropagateStateToChild = (childUIStateController) => {
    if (!isMonitoringChild(childUIStateController)) {
      return false;
    }
    if (childUIStateController.controlType === "button") {
      return false;
    }
    if (childUIStateController.controlType === "link") {
      return false;
    }
    return true;
  };

  debugUIGroup(
    `Creating "${controlType}" ui state controller (monitoring some descendants ui state(s))"`,
  );
  const [publishUIState, subscribeUIState] = createPubSub();
  const uiStateSignal = signal(stateInitial);
  // Whether one of its children answers — a field, a group of them — and
  // not only buttons and links. Assumed until the group's commit has
  // counted them, since they register after it rendered; then kept as they
  // come and go. A form reads it: holding no field, it has no answer to
  // measure a send against (see form.jsx).
  const holdsFieldSignal = signal(true);
  const countFields = () => {
    holdsFieldSignal.value = childUIStateControllerArray.some(
      shouldPropagateStateToChild,
    );
  };
  s.countFields = countFields;

  // What the group is worth right now, and what it keeps when there is
  // nobody to ask: a list whose items have not arrived yet, a popup built
  // at open, a group whose children are still mounting. Such a group has
  // no opinion — its aggregate falls back to the empty of its type, and
  // taking that for an answer is how a value handed to it evaporates on
  // the way in, and how that emptiness then travels back up to whoever
  // handed it (a picker showing its row as unanswered).
  //
  // `stateNow` is what the group is worth as it is asked: what it keeps
  // when there is nobody to ask, and what an aggregate reads to answer for
  // what its children do not say — a selection whose row is not drawn (see
  // ListSelectable) lives there and nowhere else.
  const aggregateGroupUIState = (stateNow) => {
    const someChildCanAnswer = childUIStateControllerArray.some(
      shouldPropagateStateToChild,
    );
    if (!someChildCanAnswer) {
      return stateNow;
    }
    const aggChildState = resolvedAggregateChildStates(
      childUIStateControllerArray,
      fallbackState,
      stateNow,
    );
    if (aggChildState !== undefined) {
      return aggChildState;
    }
    // A group with an aggregate of its own is the one who knows what its
    // children add up to, `undefined` included — half a time is not a time,
    // wheels nobody turned have settled nothing. Only the default shapes
    // fall back to the empty of their type, where "no child says anything"
    // and "the value is empty" are the same sentence.
    //
    // Not `fallbackState !== undefined`, tempting as it looks: `stateType`
    // is what the group's OWN shape would be, and a caller-supplied
    // aggregate is free to hold another one — TimeSpin and WheelTime are
    // "HH:MM" strings inside groups declared `stateType: "object"`, and
    // handing them `{}` for "unanswered" would empty a signal holding a
    // time. An aggregate that does want the empty of the declared type
    // takes it: it is handed `fallbackState` as its second argument (see
    // ListSelectable, which returns it for an emptied multiple list).
    return stateShapeIsTheDefaultOne ? fallbackState : undefined;
  };

  // onChange and applyState live inside init so they close over the stable
  // signals/pubsub without needing external refs.
  //
  // `stateNow`: what stands for the children that are not there, when it is
  // not what the group holds (a reset, a clear).
  const onChange = (e, { notifyExternal, actingChild, ...rest }) => {
    if (groupIsRenderingRef.current) {
      // Held until the layout effect below, WITH what it asked for: a child
      // whose bound signal was written from the outside changes during the
      // render that follows, and replaying that as a mount sync is what
      // makes a group silently drift — its own state comes up to date while
      // the form around it is never told anything moved. A real change
      // deferred alongside a mount sync stays a real change.
      const pendingChange = pendingChangeRef.current;
      pendingChangeRef.current = {
        // A default followed is not replaced by a mount deferred beside
        // it: the event is what lets the sync below read the children.
        e:
          pendingChange && isOutsideValueFollow(pendingChange.e)
            ? pendingChange.e
            : e,
        notifyExternal:
          pendingChange?.notifyExternal === true ? true : notifyExternal,
        actingChild,
      };
      return;
    }
    const { controller } = s;
    if (isOutsideValueFollow(e)) {
      // Not a partial reading: the child was there already and its value
      // moved, told by the outside. The group is worth what its children
      // show, whatever it was handed before — kept, the value it sends
      // would be one the screen no longer shows.
      controller.stateGivenFromAbove = false;
    }
    // A child mounting or unmounting is not somebody answering: while the
    // children of a group are still arriving, their aggregate is a partial
    // reading, and taking it for the truth is how the value the group was
    // given gets destroyed one row at a time — the first row to register
    // aggregates alone, the group drops to that, and every row after it is
    // placed from what is left. A group that derived its own value has
    // nothing to protect and aggregates as usual.
    const groupUIState =
      notifyExternal === "silent" && controller.stateGivenFromAbove
        ? controller.uiState
        : aggregateGroupUIState(
            Object.hasOwn(rest, "stateNow")
              ? rest.stateNow
              : controller.uiState,
          );
    if (!isDebugNoop(debugUIGroup)) {
      debugUIGroup(
        e,
        `${controlType}.getUIState -> ${stringifyForDisplay(groupUIState)}`,
      );
    }
    if (notifyExternal === true || notifyExternal === "if-it-moves") {
      if (
        notifyExternal === "if-it-moves" &&
        compareTwoJsValues(groupUIState, controller.announcedUIState)
      ) {
        // A child confirming what it already shows, to a group that has
        // already said it: the value arrived while the popup was open and
        // the group reacted then. One trip through a picker is one answer,
        // so there is nothing left to say here. Measured against what was
        // announced rather than against what the group holds — a picker
        // mounting into a form folds its suggestion into that silently, and
        // a value nobody was ever told is not one that has been said.
        return;
      }
      // Somebody answered: what the group is worth is what its children say
      // between them, from here on.
      controller.stateGivenFromAbove = false;
      if (resolvedDistributeChildStates) {
        if (compareTwoJsValues(groupUIState, controller.uiState)) {
          // The aggregate answered what the group already holds, which is
          // how such a group says "not yet, ask me again". Some gestures
          // cannot avoid an in-between — two people swapping seats means one
          // leaves before the other arrives — and the aggregate is where
          // that half-state is recognised. Placing the children from it
          // would undo the half of the gesture that has already landed, and
          // publishing it would hand a half-answer to the row above.
          return;
        }
        // A group answering for all its children at once holds ONE answer
        // its children are views OF, rather than a value that IS what they
        // said: a list saying who plays and four seats saying who sits
        // where. One view speaking moves the answer, so the others have to
        // show it again — the same rule as a child arriving after the value
        // did, for a child that was there when the value moved without it.
        // The one that just acted is left alone: it is where the user put
        // it.
        controller.placeChildrenUIState(
          groupUIState,
          new CustomEvent("propagate_down_set_ui_state", { detail: {} }),
          { except: actingChild },
        );
      }
      applyState(groupUIState, e, { actingChild });
    } else if (notifyExternal === "silent") {
      const uiStateBefore = controller.uiState;
      controller.syncInternalState(groupUIState);
      if (
        !controller.stateGivenFromAbove &&
        !compareTwoJsValues(groupUIState, uiStateBefore)
      ) {
        // A group that works out its own value gains a key when a control
        // arrives holding something — one revealed by a button, a picker
        // mounted once the screen has something to ask about. Nobody is
        // TOLD (that is what silent means: announcedUIState stays where it
        // was, no action runs), but a bound signal is not somebody being
        // told, it is where the value is read: left behind it says the
        // group holds less than it does, and the difference only surfaces
        // on send.
        //
        // Only when the value really moved, and only for a group that
        // derived it: one still showing a value it was handed holds that
        // value unchanged here (see above), and a child coming or going
        // without changing what the group is worth — a row scrolled out of
        // a virtualized list whose selection the aggregate keeps — has
        // nothing to write back.
        writeBoundSignal(groupUIState);
      }
      s.parentUIStateController?.onChildUIAction(controller, e, {
        stateChanged: true,
        silent: true,
      });
    } else {
      controller.syncInternalState(groupUIState);
      writeBoundSignal(groupUIState);
    }
  };

  // The two-way half of a bound `signal`: the same write a leaf control
  // makes from its own setUIState (see useUIStateController's boundSignal),
  // for a group whose value is its children's put together.
  //
  // Called from every path where what the group holds really moves:
  // applyState when the change is notified outward or arrives from above,
  // the mount/unmount syncs when the group only brings itself up to date.
  // Decided at each call site rather than guessed at here: a sync of a group
  // showing a value it was handed leaves the signal alone.
  const writeBoundSignal = (newUIState) => {
    const boundSignal = s.props?.signal;
    if (boundSignal) {
      boundSignal.value = newUIState;
    }
  };

  // What putting a value on a child comes down to, whichever way the group
  // worked out that value (one child at a time, or all of them at once).
  const placeOneChild = (childUIStateController, childNewState, e) => {
    if (
      childUIStateController.hasStateProp &&
      !childUIStateController.props.signal
    ) {
      // A child bound to a signal is placed like any other: bound is not
      // frozen, and the placement writes the signal, so both ends keep
      // saying the same thing. Only a child controlled by a `value` /
      // `checked` prop cannot be moved — its owner decides. Worth saying
      // out loud only when the two disagree: a child already showing what
      // the group would put there has lost nothing, and both being fed from
      // the same value is a legitimate way to write a group.
      if (!compareTwoJsValues(childNewState, childUIStateController.uiState)) {
        warnChildAnswersForItself(s.controller, childUIStateController);
      }
      return;
    }
    placingChildrenDepth++;
    try {
      childUIStateController.setUIState(childNewState, e);
    } finally {
      placingChildrenDepth--;
    }
  };
  // While the group puts values on its children (placing, resetting,
  // rolling back, clearing them), a nested group among them tells the
  // group its value moved, as it does when someone answers in it. That is
  // the group's own placement coming back: the group works out what it
  // holds once its children are placed, and taken for an answer the echo
  // would clear stateGivenFromAbove and run the group's uiAction and
  // command, then its parent's. A leaf handed a value tells nobody (see
  // useUIStateController); this is where a nested group's telling stops.
  let placingChildrenDepth = 0;
  const whilePlacingChildren = (place) => {
    placingChildrenDepth++;
    try {
      place();
    } finally {
      placingChildrenDepth--;
    }
  };

  // A reset, a rollback, a clear reaching every child that answers.
  const cascadeToChildren = (eventType, e, visitChild) => {
    const cascadeEvent = new CustomEvent(eventType, { detail: {} });
    chainEvent(cascadeEvent, e);
    whilePlacingChildren(() => {
      for (const child of childUIStateControllerArray) {
        if (shouldPropagateStateToChild(child)) {
          visitChild(child, cascadeEvent);
        }
      }
    });
  };
  // Where a reset takes the group when the group itself says it (see
  // resolveResetUIState for a leaf). `undefined`: each child knows its own.
  const resolveGroupStart = () => {
    const { props, hasValueProp, value } = s.controller;
    if (hasValueProp) {
      return value;
    }
    if (Object.hasOwn(props, "defaultValue")) {
      return props.defaultValue;
    }
    return props.signal?.options?.getDefaultValue(false);
  };

  const applyState = (
    newUIState,
    e,
    { skipCommand = false, actingChild } = {},
  ) => {
    const { controller } = s;
    const currentUIState = controller.uiState;
    // Where the change somebody made reaches the group: everything it draws
    // is photographed (see photographChange). The child that was pressed has
    // asked for its render already, which the hold catches all the same: it
    // is read when the render runs.
    if (
      s.props.viewTransition &&
      somebodyActed(e) &&
      !compareTwoJsValues(newUIState, currentUIState)
    ) {
      photographChange(s.props.viewTransition);
    }
    controller.uiState = newUIState;
    // What the outside was last told, which is not what the group is worth:
    // a child mounting into a group that derived its own value moves that
    // value through syncInternalState, deliberately without telling anybody
    // (see onChange). Only what goes through here has been said out loud.
    controller.announcedUIState = newUIState;
    uiStateSignal.value = newUIState;
    if (!isDebugNoop(debugUIGroup)) {
      debugUIGroup(
        e,
        `${controlType}.applyState(${stringifyForDisplay(newUIState)}, "${e.type}") -> updates from ${stringifyForDisplay(currentUIState)} to ${stringifyForDisplay(newUIState)}`,
      );
    }
    publishUIState(newUIState);
    writeBoundSignal(newUIState);
    s.parentUIStateController?.onChildUIAction(controller, e, {
      stateChanged: true,
    });
    controller.onUIAction(e, {
      skipCommand: skipCommand || nobodyActedOnTheGroup(e),
      skipBoundSignal: true,
      actingChild,
      // Asked of the group itself and already there: no action follows, so its
      // command has none to wait for.
      stateChanged:
        Boolean(actingChild) || !compareTwoJsValues(newUIState, currentUIState),
    });
    const el = controller.ref.current;
    if (el) {
      dispatchInternalCustomEvent(el, "navi_ui_state_change", {
        event: e,
        value: newUIState,
      });
    }
  };

  const controller = {
    controlType,
    // Published from the first render, like a leaf's: a group asks its
    // parent whether anyone listens before its first update.
    parentUIStateController: s.parentUIStateController,
    id: s.id,
    name: s.name,
    value: s.value,
    defaultValue: s.defaultValue,
    // Same as the leaf's (see useUIStateController): the default last
    // placed on the children, behind `defaultValue` while an edit waits.
    defaultValueTaken: s.defaultValue,
    hasValueProp: s.hasValueProp,
    hasDefaultValueProp: s.hasDefaultValueProp,
    props: s.props,
    uiState: stateInitial,
    announcedUIState: stateInitial,
    // Whether what the group holds was HANDED to it (a parent distributing,
    // a picker filling its popup, a value prop) rather than worked out from
    // its children. What it protects is read in onChange.
    stateGivenFromAbove: s.hasValueProp || s.hasDefaultValueProp,
    // Its value carries keys none of its controls answers for (see
    // keptAndNamedChildUIStates): a group merging it as a nameless
    // grouping reads its controls instead of its value.
    keepsUnansweredKeys:
      resolvedAggregateChildStates === keptAndNamedChildUIStates,
    uiStateSignal,
    holdsFieldSignal,
    wantRequesterButtonState,
    ref: s.ref,
    getPropFromState: (uiState) => uiState,
    distributeChildUIState: resolvedDistributeChildUIState,
    shapeIsTheDefaultOne: stateShapeIsTheDefaultOne,
    // `undefined` is how a group is emptied (a parent's object not naming it,
    // its signal or its `value` saying nothing): for the default shape, the
    // empty of its type — not a value of the wrong shape to refuse.
    inGroupShape: (groupUIState) => {
      if (groupUIState === undefined && stateShapeIsTheDefaultOne) {
        return fallbackState;
      }
      return groupUIState;
    },
    // One pass over every child, which is what a plural distribute needs:
    // it is asked once, sees the whole group, and answers for all of them.
    placeChildrenUIState: (groupUIState, e, { except } = {}) => {
      if (!resolvedDistributeChildStates) {
        for (const childUIStateController of childUIStateControllerArray) {
          controller.placeChildUIState(childUIStateController, groupUIState, e);
        }
        return;
      }
      const monitoredChildren = childUIStateControllerArray.filter(
        shouldPropagateStateToChild,
      );
      const stateByChild = resolvedDistributeChildStates(
        groupUIState,
        monitoredChildren,
      );
      if (!stateByChild) {
        return;
      }
      for (const childUIStateController of monitoredChildren) {
        if (childUIStateController === except) {
          continue;
        }
        if (!stateByChild.has(childUIStateController)) {
          // Not named by the answer: left where it is, the way
          // CANNOT_DERIVE leaves a child a per-child distribute says
          // nothing about.
          continue;
        }
        placeOneChild(
          childUIStateController,
          stateByChild.get(childUIStateController),
          e,
        );
      }
    },
    // Where the group puts a value on ONE child: the only place that knows
    // what each child gets, and the only one that sees a child it cannot
    // place — see warnChildAnswersForItself. Answers whether what the group
    // holds says anything about that child.
    placeChildUIState: (childUIStateController, groupUIState, e) => {
      if (!shouldPropagateStateToChild(childUIStateController)) {
        return false;
      }
      const childNewState = resolvedDistributeChildUIState(
        groupUIState,
        childUIStateController,
      );
      if (childNewState === CANNOT_DERIVE) {
        return false;
      }
      placeOneChild(childUIStateController, childNewState, e);
      return true;
    },
    setUIState: (newUIState, e) => {
      newUIState = controller.inGroupShape(newUIState);
      if (
        stateType === "object" &&
        stateShapeIsTheDefaultOne &&
        (newUIState === null || typeof newUIState !== "object")
      ) {
        console.warn(
          describeShapeRefused(controlType, "object", newUIState, s),
          newUIState,
        );
        return;
      }
      if (
        stateType === "array" &&
        stateShapeIsTheDefaultOne &&
        !Array.isArray(newUIState)
      ) {
        console.warn(
          describeShapeRefused(controlType, "array", newUIState, s),
          newUIState,
        );
        return;
      }
      controller.stateGivenFromAbove = true;
      const propagateEventType =
        e.type === "initial_state_push"
          ? "initial_state_push"
          : "propagate_down_set_ui_state";
      const propagateDownEvent = new CustomEvent(propagateEventType, {
        detail: {},
      });
      chainEvent(propagateDownEvent, e);
      controller.placeChildrenUIState(newUIState, propagateDownEvent);
      const groupUIState = aggregateGroupUIState(newUIState);
      if (e.type === "initial_state_push") {
        const moved = !compareTwoJsValues(groupUIState, controller.uiState);
        controller.syncInternalState(groupUIState);
        writeBoundSignal(groupUIState);
        if (moved) {
          // Heard as a leaf hears it (see useUIStateController): nobody
          // acted, but what the group holds moved.
          controller.onUIAction(e, { skipCommand: true });
        }
        return;
      }
      // The group's command follows what somebody asked of the group itself (a
      // `--navi-update`), not a value navi puts on it.
      applyState(groupUIState, e, { skipCommand: !e.detail?.commanded });
    },
    syncInternalState: (newUIState) => {
      const currentUIState = controller.uiState;
      if (newUIState === currentUIState) {
        return;
      }
      controller.uiState = newUIState;
      uiStateSignal.value = newUIState;
      publishUIState(newUIState);
    },
    onUIAction: (
      e,
      { skipCommand, skipBoundSignal, actingChild, stateChanged } = {},
    ) => {
      const currentUIState = controller.uiState;
      // The same write applyState/onChange make (see writeBoundSignal), for
      // the case where the state did not move but the user acted all the
      // same — a picker whose suggestion was confirmed untouched, say. A
      // leaf control writes its signal from its own onUIAction for exactly
      // this reason. Not for a value the group follows (its signal moved,
      // its `value` came back down): the signal is what it follows.
      if (!skipBoundSignal) {
        writeBoundSignal(currentUIState);
      }
      s.uiAction?.(currentUIState, e);
      s.uiActionInternal?.(currentUIState, e);
      const command = controller.props.command;
      if (!skipCommand && command) {
        const el = controller.ref.current;
        if (el) {
          // The command is the GROUP's — what it aims at is read around the
          // group, not around the child — but the child is who asked, and a
          // refusal is drawn on whoever asked (see triggerNaviCommand's
          // `requester`). Without it a list refusing a name says so at its
          // own foot, rows away from the name that was touched.
          const commandOptions = { requester: actingChild?.ref.current };
          if (stateChanged && commandWaitsForGroupAction(controller, command)) {
            // A press on a part of a group with an action is a button's
            // press: the choice, the action and the command in one breath,
            // and `<List action={pick} command="--navi-close">` means "pick,
            // then close". The action is the group's own continuation of the
            // part's run (auto_group_action in control_hooks), which takes
            // this command up and runs it once that action succeeded. Aimed
            // now, while the part is in the document (see the leaf
            // controller's commandDeferral for why the aim cannot wait), and
            // kept with the gesture it answers: an action that never ran
            // leaves a command the next gesture's action does not take.
            const runCommand = resolveNaviCommand(
              el,
              command,
              e,
              commandOptions,
            );
            controller.commandAwaitingAction = runCommand
              ? { initiator: initiatorOf(e), runCommand }
              : null;
          } else {
            triggerNaviCommand(el, command, e, commandOptions);
          }
        }
      }
    },
    commandAwaitingAction: null,
    // The command a gesture left waiting for the group's action, handed to
    // the action set off by that same gesture and to no other.
    takeCommandAwaitingAction: (e) => {
      const awaiting = controller.commandAwaitingAction;
      if (!awaiting || awaiting.initiator !== initiatorOf(e)) {
        return null;
      }
      controller.commandAwaitingAction = null;
      return awaiting.runCommand;
    },
    registerChild: (childUIStateController) => {
      if (!isMonitoringChild(childUIStateController)) {
        const currentParent = s.parentUIStateController;
        if (!allowCapture && currentParent) {
          delegatedChildren.set(childUIStateController, currentParent);
          currentParent.registerChild(childUIStateController);
        }
        return;
      }
      const childControlType = childUIStateController.controlType;
      childUIStateControllerArray.push(childUIStateController);
      countFields();
      debugUIGroup(
        `${controlType}.registerChild("${childControlType}") -> registered (total: ${childUIStateControllerArray.length})`,
      );
      // What the group HOLDS, not what it started on: a row scrolled back
      // into a virtualized list, a field shown again, shows the answer given
      // meanwhile. A group told what it holds places every child; one that
      // was not (a popup built at open, items loaded later) must actually
      // hold something, and the child have nothing of its own to show — one
      // arriving with its own default is answering, and the group is what
      // its answers add up to.
      const groupWasTold =
        controller.hasDefaultValueProp && controller.defaultValue !== undefined;
      const stateToPlaceChildFrom = controller.hasValueProp
        ? controller.value
        : groupWasTold ||
            (!uiStateHoldsNothing(controller.uiState) &&
              uiStateHoldsNothing(childUIStateController.uiState))
          ? controller.uiState
          : undefined;
      if (stateToPlaceChildFrom !== undefined) {
        const initialEvent = new CustomEvent("initial_state_push", {
          detail: {},
        });
        if (controller.props.signal || !controller.stateGivenFromAbove) {
          // An answer, not where the child starts: a reset does not go back
          // to it (see startState).
          chainEvent(initialEvent, new CustomEvent("held_value_placed"));
        }
        if (resolvedDistributeChildStates) {
          // A group answering for all its children at once has to be asked
          // again now that there is one more: what each of them shows may
          // depend on who else is there.
          controller.placeChildrenUIState(stateToPlaceChildFrom, initialEvent);
        } else {
          controller.placeChildUIState(
            childUIStateController,
            stateToPlaceChildFrom,
            initialEvent,
          );
        }
      }
      onChange(new CustomEvent(`${childControlType}_mount`), {
        notifyExternal: "silent",
      });
    },
    // A radio/checkbox given another value, when what the group holds
    // says which option it is: placed from that, the way one arriving is
    // placed above. Preact reusing a row for another option (rows keyed by
    // position) must show what a row built for it would.
    onChildValueChange: (childUIStateController) => {
      const delegatedTo = delegatedChildren.get(childUIStateController);
      if (delegatedTo) {
        return delegatedTo.onChildValueChange(childUIStateController);
      }
      if (!isMonitoringChild(childUIStateController)) {
        return false;
      }
      if (!resolvedChoosesOption(childUIStateController)) {
        return false;
      }
      const placeEvent = new CustomEvent("initial_state_push", {
        detail: {},
      });
      if (resolvedDistributeChildStates) {
        controller.placeChildrenUIState(controller.uiState, placeEvent);
      } else {
        controller.placeChildUIState(
          childUIStateController,
          controller.uiState,
          placeEvent,
        );
      }
      return true;
    },
    // registerChild above, asked ahead: monitored here, handed up, or
    // captured and dropped.
    collectsChild: (childUIStateController) => {
      if (isMonitoringChild(childUIStateController)) {
        return true;
      }
      const currentParent = s.parentUIStateController;
      if (allowCapture || !currentParent) {
        return false;
      }
      return currentParent.collectsChild(childUIStateController);
    },
    onChildUIAction: (
      childUIStateController,
      e,
      { stateChanged, silent, onlyIfGroupValueMoves },
    ) => {
      const delegatedTo = delegatedChildren.get(childUIStateController);
      if (delegatedTo) {
        delegatedTo.onChildUIAction(childUIStateController, e, {
          stateChanged,
          silent,
          onlyIfGroupValueMoves,
        });
        return;
      }
      if (!isMonitoringChild(childUIStateController)) {
        return;
      }
      if (placingChildrenDepth > 0) {
        // The echo of this group's own placement (see whilePlacingChildren).
        return;
      }
      const childControlType = childUIStateController.controlType;
      if (!isDebugNoop(debugUIGroup)) {
        debugUIGroup(
          `${controlType}.onChildUIAction("${childControlType}") stateChanged=${stateChanged} -> child state: ${stringifyForDisplay(
            childUIStateController.uiState,
          )}`,
        );
      }
      if (stateChanged) {
        onChange(e, {
          notifyExternal: silent
            ? "silent"
            : onlyIfGroupValueMoves
              ? "if-it-moves"
              : true,
          actingChild: childUIStateController,
        });
      } else {
        controller.onUIAction(e, { actingChild: childUIStateController });
      }
    },
    unregisterChild: (childUIStateController) => {
      const delegatedTo = delegatedChildren.get(childUIStateController);
      if (delegatedTo) {
        delegatedChildren.delete(childUIStateController);
        delegatedTo.unregisterChild(childUIStateController);
        return;
      }
      if (!isMonitoringChild(childUIStateController)) {
        return;
      }
      const childControlType = childUIStateController.controlType;
      const index = childUIStateControllerArray.indexOf(childUIStateController);
      if (index === -1) {
        debugUIGroup(
          `${controlType}.unregisterChild("${childControlType}") -> not found`,
        );
        return;
      }
      childUIStateControllerArray.splice(index, 1);
      countFields();
      debugUIGroup(
        `${controlType}.unregisterChild("${childControlType}") -> unregistered (remaining: ${childUIStateControllerArray.length})`,
      );
      onChange(new CustomEvent(`${childControlType}_unmount`), {
        notifyExternal: "silent",
      });
    },
    // Back to where the group starts: what it says itself, and for a child
    // it says nothing about, where that child starts. A key whose control is
    // not there goes back with the rest.
    resetUIState: (e) => {
      const groupStart = resolveGroupStart();
      if (groupStart !== undefined && resolvedDistributeChildStates) {
        const resetEvent = new CustomEvent("propagate_down_reset_ui_state", {
          detail: {},
        });
        chainEvent(resetEvent, e);
        controller.placeChildrenUIState(groupStart, resetEvent);
      } else {
        cascadeToChildren("propagate_down_reset_ui_state", e, (child, ev) => {
          if (
            groupStart === undefined ||
            !controller.placeChildUIState(child, groupStart, ev)
          ) {
            child.resetUIState(ev);
          }
        });
      }
      onChange(e, {
        notifyExternal: true,
        stateNow: groupStart === undefined ? fallbackState : groupStart,
      });
      controller.followDefaultValue();
    },
    rollbackUIState: (e) => {
      cascadeToChildren("propagate_down_rollback_ui_state", e, (child, ev) => {
        child.rollbackUIState(ev);
      });
      onChange(e, { notifyExternal: true });
      controller.followDefaultValue();
    },
    clearUIState: (e) => {
      cascadeToChildren("propagate_down_clear_ui_state", e, (child, ev) => {
        child.clearUIState(ev);
      });
      onChange(e, { notifyExternal: true, stateNow: fallbackState });
    },
    // The bound signal was emptied and the group has no default to go back
    // to: every child is back where it was before the signal said anything.
    placeChildrenFromNothing: (e) => {
      cascadeToChildren("propagate_down_reset_ui_state", e, (child, ev) => {
        child.resetUIState(ev);
      });
    },
    // The group was told yes, so what each of its parts shows is accepted
    // too: a group holds no value of its own — its rollback puts the
    // children back where they were (see rollbackUIState), and they can
    // only go back to what was acknowledged if they were told.
    acknowledgeUIState: () => {
      for (const c of childUIStateControllerArray) {
        if (shouldPropagateStateToChild(c)) {
          c.acknowledgeUIState();
        }
      }
      controller.followDefaultValue();
    },
    // A group holds no value of its own to have edited: it holds an edit
    // when one of its children does.
    holdsEdit: () => {
      return childUIStateControllerArray.some(
        (c) => shouldPropagateStateToChild(c) && c.holdsEdit(),
      );
    },
    // The leaf's rule (see useUIStateController), for a group given a
    // plain `defaultValue`: a new one is placed on the children the way
    // the first one was as they registered, while none of them holds an
    // edit — or, for an object, key by key (see placeAroundEdits). A
    // signal's own default is followed by the update below.
    followDefaultValue: () => {
      if (controller.hasValueProp || controller.props.signal) {
        return;
      }
      const { defaultValue } = controller;
      if (compareTwoJsValues(defaultValue, controller.defaultValueTaken)) {
        return;
      }
      const holdsEdit = controller.holdsEdit();
      if (holdsEdit && !controller.placeAroundEdits) {
        return;
      }
      controller.defaultValueTaken = defaultValue;
      const followEvent = new CustomEvent("outside_value_follow", {
        detail: {},
      });
      const placeEvent = new CustomEvent("initial_state_push", {
        detail: {},
      });
      chainEvent(placeEvent, followEvent);
      const newUIState =
        defaultValue === undefined ? fallbackState : defaultValue;
      if (holdsEdit) {
        controller.placeAroundEdits(newUIState, placeEvent);
      } else {
        controller.setUIState(newUIState, placeEvent);
      }
      s.parentUIStateController?.onChildUIAction(controller, followEvent, {
        stateChanged: true,
        silent: true,
      });
    },
    // An object's keys are separate answers, so a new default is taken
    // key by key: what nobody touched shows it, and a field holding an
    // edit keeps showing the edit, measured from then on against its
    // share of the default — where a rollback takes it, and what makes it
    // hold no edit once both say the same. Waiting for the edit instead
    // would send the old value of every other key with it: a record
    // someone else moved meanwhile, overwritten by an untouched field.
    // Not for one value spread over its children (a radio, a list): two
    // of them would each end up claiming it.
    placeAroundEdits:
      defaults === GROUP_DEFAULTS.object && stateShapeIsTheDefaultOne
        ? (newUIState, e) => {
            if (newUIState === undefined) {
              newUIState = fallbackState;
            }
            controller.stateGivenFromAbove = true;
            // An edit this group's run is sending is no edit any more: the
            // default arriving while the run is out is the answer it waits
            // for — a record saved, read back normalized.
            const sendingUIState = controller.actionInFlight
              ? controller.pendingActionEvent?.detail.uiState
              : undefined;
            for (const child of childUIStateControllerArray) {
              if (!shouldPropagateStateToChild(child)) {
                continue;
              }
              if (
                !child.holdsEdit() ||
                (sendingUIState !== undefined &&
                  compareTwoJsValues(
                    child.uiState,
                    resolvedDistributeChildUIState(sendingUIState, child),
                  ))
              ) {
                controller.placeChildUIState(child, newUIState, e);
                continue;
              }
              const childNewState = resolvedDistributeChildUIState(
                newUIState,
                child,
              );
              if (childNewState === CANNOT_DERIVE) {
                continue;
              }
              if (child.placeAroundEdits) {
                child.placeAroundEdits(childNewState, e);
                continue;
              }
              // Another kind of group goes on showing its edit as it stands.
              if (child.getChildControllers || child.hasStateProp) {
                continue;
              }
              // The default taken, behind the edit: where a rollback and a
              // reset of the field go from now on.
              child.state = childNewState;
              child.startState = childNewState;
            }
            controller.syncInternalState(aggregateGroupUIState(newUIState));
          }
        : undefined,
    onActionEnd: (e) => {
      acknowledgeOwnAction(controller, e);
      controller.rules.validation.syncValidity(e);
    },
    onActionError: (e) => {
      controller.rules.validation.syncValidity(e, { report: true });
    },
    // Whether `maxLengthGuard` stands between this child and the selection.
    // A guard on the gesture only: what the group already holds is left
    // alone, however long, and a selected child is never blocked — it must
    // stay takeable back. Read off the signal so the other children learn
    // about the group filling up and emptying again.
    isChildBlockedByMaxLengthGuard: (childUIStateController) => {
      const { maxLengthGuard } = controller.props;
      if (maxLengthGuard === undefined) {
        return false;
      }
      if (childUIStateController.uiState !== undefined) {
        return false;
      }
      const uiState = uiStateSignal.value;
      if (!Array.isArray(uiState)) {
        return false;
      }
      return uiState.length >= maxLengthGuard;
    },
    findChildById: (searchId) => {
      for (const c of childUIStateControllerArray) {
        if (c.id === searchId) {
          return c;
        }
      }
      return null;
    },
    getChildControllers: () => childUIStateControllerArray,
    getManagedControls: () => {
      if (!cascadeValidationToChildren) {
        return [];
      }
      return childUIStateControllerArray.slice();
    },
    // Group children sit next to the group itself: a busy one really does
    // prevent the group from acting as a whole.
    getInteractionBlockingControls: () => {
      return controller.getManagedControls();
    },
    subscribe: subscribeUIState,
  };
  const rules = createControlRules(controller, {
    debugPopup,
    debugInteraction,
    debugUIState: debugUIGroup,
    debugFocus,
  });
  controller.rules = rules;

  return {
    controller,
    _onChange: onChange,
  };
};
const updateGroupControllerScope = (
  { controller },
  {
    ref,
    parentUIStateController,
    id,
    name,
    value,
    defaultValue,
    hasValueProp,
    hasDefaultValueProp,
    props,
  },
) => {
  const prevDefaultValue = controller.defaultValue;
  const prevValue = controller.value;
  controller.props = props;
  // Published like a leaf's (see the leaf update above): a child's named
  // button reaches the group's owner through it (see the button branch of
  // onUIAction).
  controller.parentUIStateController = parentUIStateController;
  controller.ref = ref;
  controller.id = id;
  controller.name = name;
  controller.value = value;
  controller.defaultValue = defaultValue;
  controller.hasValueProp = hasValueProp;
  controller.hasDefaultValueProp = hasDefaultValueProp;
  // What the group holds, moved from outside — its `value` coming back
  // down, its signal written elsewhere — and heard as a leaf hears its own
  // (state_prop_change, see useUIStateController): its uiAction is told,
  // since uiAction mirrors the state whoever moved it (docs/actions.md);
  // no command, since nobody acted; the signal it follows left alone; and
  // nobody above told, as for a leaf.
  const placeChildrenFrom = (groupUIState, { emptied = false } = {}) => {
    const followEvent = new CustomEvent("state_prop_change", { detail: {} });
    const uiStateBefore = controller.uiState;
    if (emptied) {
      controller.placeChildrenFromNothing(followEvent);
    } else {
      const propagateDownEvent = new CustomEvent(
        "propagate_down_set_ui_state",
        { detail: {} },
      );
      chainEvent(propagateDownEvent, followEvent);
      controller.placeChildrenUIState(groupUIState, propagateDownEvent);
    }
    controller.syncInternalState(groupUIState);
    if (!compareTwoJsValues(controller.uiState, uiStateBefore)) {
      controller.onUIAction(followEvent, {
        skipCommand: true,
        skipBoundSignal: true,
      });
    }
  };
  // A controlled group goes on showing the value it is given. A child
  // answering for itself moves what the group is worth — that is what
  // `uiAction` reports — but the value stays the owner's, so the test is
  // against what the children are showing, not against the value handed
  // down last time. A popup reopened on another subject hands down the very
  // same empty value it did before, and the selection left inside it from
  // the previous opening is what has to go.
  //
  // Except while the group is asking about that very difference: the run in
  // flight carries what the user just chose, and the value is what the
  // owner holds until it answers. Putting the children back on it here
  // would take the choice off the screen on the first re-render — which the
  // run itself causes, by making the group busy — so the press would appear
  // to do nothing until the answer arrived, and the rollback on a refusal
  // would have nothing left to undo.
  //
  // The same for a change typed and not sent yet (see typed_group_action.js),
  // which would be erased between two keys; a new value from the owner still
  // wins over it.
  const askingAboutIt =
    controller.actionInFlight ||
    controller.queuedActionAllowedEvent ||
    (controller.holdsTypedChange?.() && compareTwoJsValues(value, prevValue));
  if (
    hasValueProp &&
    !askingAboutIt &&
    !compareTwoJsValues(controller.inGroupShape(value), controller.uiState)
  ) {
    placeChildrenFrom(controller.inGroupShape(value));
  }
  if (
    props.signal &&
    !hasValueProp &&
    !compareTwoJsValues(defaultValue, prevDefaultValue) &&
    !compareTwoJsValues(
      controller.inGroupShape(defaultValue),
      controller.uiState,
    )
  ) {
    // The signal moved from the outside: the children are placed from it
    // again, exactly as they were when they registered. Without this a
    // group would answer a write to its own signal by silently writing its
    // former value back over it on the next child interaction. What the
    // group wrote itself comes back here on the next render too, already
    // shown by its children: placing it again would set every child to
    // what it holds, at each keystroke.
    placeChildrenFrom(controller.inGroupShape(defaultValue), {
      emptied: defaultValue === undefined && controller.shapeIsTheDefaultOne,
    });
  }
  controller.followDefaultValue();
};
// Stable reference for an empty selection so the action always receives an
// array (never undefined) and callers don't get a new reference each render.
const EMPTY_ARRAY = [];
const EMPTY_OBJECT = {};

/**
 * Facade UI state controller — establishes a transparent 1:1 sync between
 * the picker's hidden input and the first child control inside the picker popup.
 *
 * **Relationship**: picker input ↔ first child (Input, ControlGroup, …)
 *
 * - Child → picker input: when the child's UI state changes, `onChildUIAction`
 *   sets the new value on the picker's own controller with a
 *   `facade_propagate_up` event: internal, so no command and no action
 *   pipeline run for it.
 *
 * - Picker input → child: the picker's controller calls
 *   `pushStateDownToFacadeChild`, handed to it during render so it is in place
 *   before any layout effect, which places the value on the child with
 *   `initial_state_push` or `propagate_down_set_ui_state`.
 *
 * The `updating` flag breaks the potential loop: the child changes → the
 * picker takes the value → it would push it back down → updating is true →
 * skipped.
 *
 * So a control placed inside the picker popup needs no
 * `command="--navi-update"` to reach the picker input.
 */
export const useUIFacadeStateController = (props, realUIStateController) => {
  const debugPopup = useDebugPopup();
  const debugInteraction = useDebugInteraction();
  const debugUIState = useDebugUIState();
  const debugFocus = useDebugFocus();

  // The facade controller's closures (registerChild/unregisterChild/onChildUIAction)
  // read `s.realUIStateController`: it can legitimately point to a different
  // controller instance on a later render (e.g. the picker's own controller
  // getting recreated).
  const scope = useRenderScope(
    createFacadeControllerScope,
    updateFacadeControllerScope,
    { realUIStateController, props },
    { debugPopup, debugInteraction, debugUIState, debugFocus },
  );

  return scope.controller;
};
const createFacadeControllerScope = (
  s,
  { debugPopup, debugInteraction, debugUIState, debugFocus },
) => {
  let firstChildController = null;
  // The picker and its child are being brought together: what one is told is
  // not to be sent back to the other. Given back whatever happens, a uiAction
  // throwing on the way included.
  let updating = false;
  const whileUpdating = (update) => {
    updating = true;
    try {
      update();
    } finally {
      updating = false;
    }
  };

  const canRegisterAsFacadeChild = (childController) => {
    if (s.props.picksNothing) {
      // The popup is a question, not a choice: a control in it (the "I
      // understand" checkbox gating a confirm) holds its own value, and
      // that value is not the picker's. Adopted, it would reach the
      // picker's action as its params, over whatever the caller bound.
      return false;
    }
    if (childController.controlType === "button") {
      return false;
    }
    if (childController.controlType === "link") {
      return false;
    }
    if (childController.controlType === "facade") {
      return false;
    }
    if (childController.isProxy) {
      return false;
    }
    if (childController.props["navi-list"]) {
      // Controls with navi-list act as list navigators driving some other
      // list, not as the picker's synced child.
      return false;
    }
    return true;
  };

  // Picker → child. Handed to the real controller during THIS render so it
  // is in place before any layout effect runs: the value a parent form
  // distributes reaches its children from their registration effect, which
  // fires before the picker's own effects — a façade that only started
  // listening from an effect of its own was told nothing, and the popup
  // opened empty on a value the picker already held.
  const pushStateDownToChild = (newUIState, e) => {
    if (updating) {
      return;
    }
    const child = firstChildController;
    if (!child) {
      return;
    }
    const propagateEventType =
      e.type === "initial_state_push"
        ? "initial_state_push"
        : "propagate_down_set_ui_state";
    const propagateDownEvent = new CustomEvent(propagateEventType, {
      detail: {},
    });
    chainEvent(propagateDownEvent, e);
    warnIfChildCannotHold(s.props, child, newUIState);
    whileUpdating(() => {
      child.setUIState(newUIState, propagateDownEvent);
    });
  };
  s.realUIStateController.pushStateDownToFacadeChild = pushStateDownToChild;

  const facadeUIStateController = {
    controlType: "facade",
    props: s.props,
    pushStateDownToChild,
    ref: s.realUIStateController.ref,
    // Nothing for a button in the popup to inherit. The picker's value is
    // what its one child holds, and a button is refused as that child
    // (canRegisterAsFacadeChild): it answers for itself. Handed the value,
    // its action would run with the picker's selection over the params it
    // was bound with — a "refresh" in a sort picker sending the sort order.
    uiStateSignal: null,
    controlHostProps: s.realUIStateController.controlHostProps,
    readOnlyWithoutRun: s.realUIStateController.readOnlyWithoutRun,
    registerChild: (child) => {
      if (!canRegisterAsFacadeChild(child)) {
        return;
      }
      const childType = child.controlType;
      if (firstChildController) {
        console.warn(
          `[navi] a second control ("${childType}"${child.name ? ` name="${child.name}"` : ""}) registered in the ${describePicker(s.props)} popup. ` +
            `A picker talks to ONE control: the first one receives the picker's whole value and is the only one read back, ` +
            `so this one is neither filled nor collected. ` +
            `A popup holding several values needs one group around them — wrap them in a <ControlGroup>, name each control inside it, and give the picker type="object". ` +
            `A control that answers for itself rather than for the picker — a search box, a list acting on every touch — says so with standalone and steps out of the way.`,
          child,
        );
      } else {
        debugUIState(
          `[useUIFacadeStateController] "${childType}"${child.name ? ` name="${child.name}"` : ""} registered as the first child in the picker facade.`,
        );
        firstChildController = child;
        s.realUIStateController.facadeChild = child;
        // If the picker already has a meaningful state (from value or defaultValue),
        // push it to the child on registration so it reflects the pre-set value.
        const initialState = s.realUIStateController.uiState;
        if (initialState !== undefined) {
          warnIfChildCannotHold(s.props, child, initialState);
          const initialEvent = new CustomEvent("initial_state_push", {
            detail: {},
          });
          whileUpdating(() => {
            child.setUIState(initialState, initialEvent);
          });
        }
      }
    },
    unregisterChild: (child) => {
      if (firstChildController === child) {
        firstChildController = null;
        s.realUIStateController.facadeChild = null;
      }
    },
    // The picker holds what its one child is worth (registerChild
    // above), not which option it is.
    onChildValueChange: () => false,
    // A refused child is not handed further up: the popup's controls
    // answer to the picker or to nobody.
    collectsChild: (child) => canRegisterAsFacadeChild(child),
    getManagedControls: () => {
      const child = firstChildController;
      if (!child) {
        return [];
      }
      return child.getManagedControls();
    },
    getInteractionBlockingControls: () => {
      const child = firstChildController;
      if (!child) {
        return [];
      }
      return child.getInteractionBlockingControls();
    },
    // The popup's control left the page with its run out — the close it
    // was optimistic about unmounted it (mount="while-opened") — and the
    // run was refused: what it rolled back to comes here, the picker
    // holding the value it adopted from it. A rollback, so nobody above
    // hears an answer (see nobodyActedOnTheGroup).
    takeBackFromLeftChild: (uiState, e) => {
      whileUpdating(() => {
        s.realUIStateController.setUIState(
          uiStateOrEmpty(uiState, s.realUIStateController.emptyUIState),
          e,
        );
      });
    },
    onChildUIAction: (child, e, { stateChanged, silent = false }) => {
      if (!stateChanged) {
        return;
      }
      if (child !== firstChildController) {
        return;
      }
      if (
        silent &&
        !isOutsideValueFollow(e) &&
        uiStateHoldsNothing(child.uiState)
      ) {
        // A silent sync means the child's own structure changed (children
        // mounted/unmounted), not that the user acted. A child that ends up
        // with no value there is one that currently *cannot* express one —
        // a <List loading> holds no items yet, a popup whose items are gone
        // aggregates to the empty array its stateType falls back to — which
        // must not read as the user clearing the picker, nor fire its
        // uiAction. And when the picker holds nothing either, there is
        // still nothing to adopt: the sync would only respell one nothing
        // as another (an array picker's [] becoming undefined, say) and
        // hand that to uiAction — an empty array picker opened its popup
        // and told its owner the value changed. A default followed down to
        // nothing is not that: the outside emptied a value the child held.
        return;
      }
      // Use a different event type for silent (mount/unmount) syncs so that
      // the picker's setUIState does not fire navi_change or action pipelines.
      const eventType = silent
        ? "facade_child_mount_sync"
        : "facade_propagate_up";
      const propagateUpEvent = new CustomEvent(eventType, {
        detail: {},
      });
      chainEvent(propagateUpEvent, e);
      // What the popup aggregates arrives in the popup's terms, where an
      // empty multiple list is `undefined`. The picker answers a question of
      // its own shape (see resolveEmptyUIState): a <Picker type="array">
      // whose last item was unselected holds [], the same thing clearing it
      // leaves — not a value that changes type on its owner the moment it
      // empties.
      const uiStateToAdopt = uiStateOrEmpty(
        child.uiState,
        s.realUIStateController.emptyUIState,
      );
      whileUpdating(() => {
        s.realUIStateController.setUIState(uiStateToAdopt, propagateUpEvent);
      });
    },
  };
  const rules = createControlRules(facadeUIStateController, {
    debugPopup,
    debugInteraction,
    debugUIState,
    debugFocus,
  });
  facadeUIStateController.rules = rules;

  // No initial checkValidity() here — the facade has no controlHostProps and no children
  // have registered yet, so any check would be a no-op. The real validity check happens
  // when child controllers trigger UI actions through the facade.
  return { controller: facadeUIStateController };
};
const updateFacadeControllerScope = (
  { controller },
  { realUIStateController, props },
) => {
  controller.props = props;
  controller.ref = realUIStateController.ref;
  controller.controlHostProps = realUIStateController.controlHostProps;
  controller.readOnlyWithoutRun = realUIStateController.readOnlyWithoutRun;
  controller.readOnlyMessageFromAbove =
    realUIStateController.readOnlyMessageFromAbove;
  realUIStateController.pushStateDownToFacadeChild =
    controller.pushStateDownToChild;
};

/**
 * What every control of a picker — the picker and the controls in its popup —
 * has been accepted on as the popup opens. Read back by followOutsideSinceOpen
 * when the popup is cancelled.
 */
export const readStatesAtOpen = (pickerController) => {
  const statesAtOpen = new Map();
  visitControllers(pickerController, (controller) => {
    if (Object.hasOwn(controller, "state")) {
      statesAtOpen.set(controller, controller.state);
    }
  });
  return statesAtOpen;
};

/**
 * A cancel puts back the value the picker held at open, which takes back
 * everything that moved since — and not only what the user moved: a record
 * refreshed while the popup was open, a default that arrived under a field
 * holding an edit. Those were not the user's to take back. Once the value at
 * open is back, each control the outside moved since shows what the outside
 * holds again, and a default left waiting on an edit is taken there.
 *
 * Children before the control around them: a picker given its value by its
 * owner has the last word over the controls in its popup.
 */
export const followOutsideSinceOpen = (pickerController, statesAtOpen) => {
  visitControllers(
    pickerController,
    (controller) => {
      if (
        statesAtOpen.has(controller) &&
        !compareTwoJsValues(controller.state, statesAtOpen.get(controller)) &&
        controller.holdsEdit()
      ) {
        controller.setUIState(
          controller.state,
          new CustomEvent("outside_value_follow", { detail: {} }),
        );
      }
      controller.followDefaultValue();
    },
    { childrenFirst: true },
  );
};

// A picker reaches the controls of its popup through its facade child, a group
// through the children it registered.
const visitControllers = (controller, visit, { childrenFirst } = {}) => {
  if (!childrenFirst) {
    visit(controller);
  }
  const children = controller.facadeChild
    ? [controller.facadeChild]
    : controller.getChildControllers?.() || [];
  for (const child of children) {
    visitControllers(child, visit, { childrenFirst });
  }
  if (childrenFirst) {
    visit(controller);
  }
};

const describePicker = (props) =>
  `<Picker${props.name ? ` name="${props.name}"` : ""}${props.type ? ` type="${props.type}"` : ""}>`;

// A group of the wrong shape is most often handed its value by the picker it is
// the popup of (initial_state_push): a picker carrying one id over a list that
// holds several. Said with the picker's name and the two shapes that work.
const describeShapeRefused = (controlType, expected, newUIState, s) => {
  const parent = s.parentUIStateController;
  const valueText = stringifyForDisplay(newUIState);
  if (parent?.controlType !== "facade") {
    return `[${controlType}] setUIState received a non-${expected} value: ${valueText} (expected an ${expected}). Ignoring.`;
  }
  return (
    `[navi] ${describePicker(parent.props)} hands its value to the "${controlType}"${s.name ? ` name="${s.name}"` : ""} in its popup, which holds an ${expected}: ${valueText} is not one, and is ignored. ` +
    `Either that control IS the picker's value — then the picker holds an ${expected} too (type="${expected}")${expected === "object" ? ", one named control per key" : ""} — ` +
    `or it answers for itself, acting on each touch with nothing reading it back: mark it standalone, and give the picker no value.`
  );
};

// A picker holding an object hands that object to the control in its popup, and
// a control that is not itself a group has nowhere to put it: it takes the
// object as its own value and writes it wherever it is bound — a signal, the
// url, which is where "[object Object]" comes from. Said out loud because
// nothing else will: the push succeeds, the control just shows nonsense.
const cannotHoldWarnedSet = new WeakSet();
const warnIfChildCannotHold = (props, child, newUIState) => {
  if (!import.meta.dev) {
    return;
  }
  if (newUIState === null || typeof newUIState !== "object") {
    return;
  }
  if (typeof child.registerChild === "function") {
    return;
  }
  if (cannotHoldWarnedSet.has(child)) {
    return;
  }
  cannotHoldWarnedSet.add(child);
  console.warn(
    `[navi] ${describePicker(props)} holds an object, but the "${child.controlType}"${child.name ? ` name="${child.name}"` : ""} in its popup holds a single value — it receives the object whole. ` +
      `The control inside a picker whose value is an object must be the group that shapes it: a <ControlGroup> (or a <Form>) with one named control per key, and type="object" on the picker.`,
    child,
  );
};

/**
 * The events navi makes for itself: a value handed down, followed, mirrored or
 * put back. Nobody acted on the control, so there is no command, no synthetic
 * input event (hence no action), and the parent is told only in the cases
 * setUIState names. `uiAction` hears the value move all the same.
 *
 * Anything not in this set is somebody acting, and triggers the full pipeline.
 */
const INTERNAL_EVENT_SET = new Set([
  "state_prop_change",
  "radio_sibling_uncheck",
  // Proxy forwarding to real input: prevents the real input from sending a
  // spurious stateChanged=false notification to the group when the proxy
  // forwards back a value the real input already holds.
  "proxy_forward_set_ui_state",
  // Real input mirroring state to its proxy: the proxy is a visual replica;
  // it should sync DOM only — no action pipeline, no group notification, no synthetic input.
  "proxy_mirror_state",
  // Facade propagating child group state up to the picker input: the facade
  // already handled parent notification; the picker input must not re-notify
  // upward (loop risk) and must not dispatch a synthetic input that would
  // fire onUIAction a second time.
  "facade_propagate_up",
  "propagate_down_set_ui_state",
  "propagate_down_reset_ui_state",
  "propagate_down_rollback_ui_state",
  "propagate_down_clear_ui_state",
  // Silent mount/unmount sync: state is propagated from child group → facade → picker input
  // so the picker knows the child's current value (e.g. for "store value at open"),
  // but no action pipeline, command, or synthetic input event should fire.
  "facade_child_mount_sync",
  // Facade pushing its current state (from value/defaultValue) down to the first child
  // on registration, and group pushing value/defaultValue to children on registerChild.
  // Nobody acted: no commands, no parent notification. The child's state did
  // move, so uiAction still hears it.
  "initial_state_push",
  // A picker's popup closed on a cancel (the no button, Escape, a click
  // outside): what the picker held at open goes back. Nobody acted — no
  // command — but the value really did move back, so uiAction and the parent
  // notification below still happen, exactly as they did on the way in (see
  // picker_custom.jsx's onClose).
  "cancel_rollback",
  // A value navi puts back (see ui_state_dom.js): a reset aimed here goes to
  // where the control starts, a rollback to what was last accepted — the
  // action failed or was aborted, the edit was cancelled. Nobody acted on the
  // control, so no command — a `<Picker type="confirm" action command>`
  // refused by the server would otherwise go where only its success leads.
  // Where the value moves, uiAction and the parent notification below still
  // happen, as for cancel_rollback.
  "navi_reset_ui_state",
  "navi_rollback_ui_state",
  // A constraint allowed to correct the value put it right as the value was
  // committed (see applyAutoFix). Nobody pressed anything, so no command and
  // no action of the control's own — but what it holds really did move, so
  // uiAction, the bound signal and the parent notification below all happen.
  "auto_fix",
  // A control put on a value the outside moved while nobody was editing it: a
  // new defaultValue (see followDefaultValue), or what a cancel puts back
  // (see followOutsideSinceOpen). Initialization arriving after mount: uiAction
  // hears the value move, nothing else fires, and the groups above hear it
  // silently.
  "outside_value_follow",
]);
const isInternalEvent = (e) => {
  return INTERNAL_EVENT_SET.has(e.type);
};
// What runs a group's command is someone answering in it — the leaf's rule:
// a value handed down, a reset, a rollback, a correction is nobody acting.
// Except a picker relaying its popup: facade_propagate_up is internal to the
// picker that relays it, and it carries the choice made in the popup — to the
// group above, someone answered.
const nobodyActedOnTheGroup = (e) => {
  return isInternalEvent(e) && e.type !== "facade_propagate_up";
};
// The same, all the way down the chain (see somebodyActed).
export const somebodyActedOnTheGroup = (e) => {
  return !findEvent(e, nobodyActedOnTheGroup);
};
const isOutsideValueFollow = (e) => {
  return Boolean(findEvent(e, "outside_value_follow"));
};
const isMovedByTheOutside = (e) => {
  return isOutsideValueFollow(e) || Boolean(findEvent(e, "state_prop_change"));
};
// Somebody acting, all the way down the chain: an event navi makes for itself
// is nobody acting even wrapped in another — a group catching up, after its
// render, with what a child heard from the outside.
const somebodyActed = (e) => {
  return !findEvent(e, isInternalEvent);
};
// The gesture an event descends from: the first of its chain (see chainEvent),
// or the event itself when nothing was chained to it.
const initiatorOf = (e) => {
  return e.detail?.eventChain?.[0] || e;
};
// Whether a group's command waits for the action a change of its sets off
// (see the group's onUIAction). Only where the parts' presses run the group's
// action (`actionFollowsPartChange`, set by useControlgroupProps).
const commandWaitsForGroupAction = (controller, command) => {
  return (
    controller.actionFollowsPartChange &&
    commandFollowsAction(controller, command)
  );
};
// The same for a field, whose action answers its change later: as it is left,
// after a pause, once a wheel settles. A button, a link and a picker hold their
// command themselves (see commandDeferral).
const commandWaitsForFieldAction = (controller, command) => {
  const { controlType, props } = controller;
  return (
    (controlType === "input" || controlType === "select") &&
    Boolean(props.action) &&
    commandFollowsAction(controller, command)
  );
};
// Not for an optimistic control, which takes its action as done at the press.
// Not for `--navi-send` either: from a control with an action it sends that
// control, so it IS that action, and the control's own run that follows is
// refused as already going.
const commandFollowsAction = (controller, command) => {
  return !controller.optimistic && command.split(":")[0] !== "--navi-send";
};

/**
 * A change somebody made on a control given `viewTransition`, played as a view
 * transition of the document.
 *
 * The control writes what the press changes itself, its bound signal included,
 * so whatever the application could start a transition from (`uiAction`, a
 * reader of the signal) hears of it once the new value is already asked to
 * render: Preact draws it in a microtask, and the browser takes the picture of
 * the state being left at the next frame — both pictures would show the new
 * state. So the control starts the transition, and holds the document's
 * rendering until that picture is taken (see rendering_hold.js): what the press
 * made Preact draw — the readers of the signal, what `uiAction` wrote, the
 * control's own rendered state — is drawn by the update, which gives the hold
 * back, before the new picture.
 *
 * Only the drawing waits. Writing the signal inside the update would hold the
 * value back with it: for a frame the signal would say the old value while the
 * control says the new one, and what `uiAction` wrote would still be drawn
 * before the first picture.
 *
 * navi names nothing: the root wears CONTROL_TRANSITION_ATTRIBUTE for the
 * length of the movement, and the application names what moves under it.
 */
const CONTROL_TRANSITION_ATTRIBUTE = "data-navi-control-transition";
// One transition per document: a newer one skips the one playing, whose end
// must not take the attribute off the one replacing it.
let controlTransitionPlaying = null;
const photographChange = (viewTransition) => {
  // A browser with no view transitions has no picture of before, and whoever
  // asked for less motion is answered with the change at once.
  if (
    !document.startViewTransition ||
    document.startViewTransition.isPolyfill ||
    prefersReducedMotion()
  ) {
    return;
  }
  const startViewTransition = ensureDocumentStartViewTransition();
  const giveBackRendering = holdRendering();
  const transition = startViewTransition(giveBackRendering);
  controlTransitionPlaying = transition;
  const root = document.documentElement;
  const end = () => {
    if (controlTransitionPlaying !== transition) {
      return;
    }
    controlTransitionPlaying = null;
    root.removeAttribute(CONTROL_TRANSITION_ATTRIBUTE);
  };
  transition.finished.then(end, end);
  // Before the root is written: a box of the state being left, read there,
  // costs no restyle in the press.
  if (typeof viewTransition === "function") {
    viewTransition(transition);
  }
  root.setAttribute(
    CONTROL_TRANSITION_ATTRIBUTE,
    typeof viewTransition === "string" ? viewTransition : "",
  );
};

/**
 * A value handed DOWN to a control by whoever owns it: a picker filling its
 * popup (on open, and again when Escape puts back what it held), a group
 * placing its children, a reset cascading through them.
 *
 * Internal, so no reaction fires — nobody acted. But the control's state really
 * did move, and a bound `signal` is that state's mirror rather than a reaction
 * to it: leaving it behind makes the app and the control disagree about what is
 * on screen, which is how a popup reopens on the tab the user cancelled out of.
 * The way UP is not part of this: a picker's own signal follows its popup
 * gesture by gesture through facade_propagate_up, and what waits for the close
 * is the picker's action (docs/control_value.md).
 */
const PROPAGATE_DOWN_EVENT_SET = new Set([
  "propagate_down_set_ui_state",
  "propagate_down_reset_ui_state",
  "propagate_down_rollback_ui_state",
  "propagate_down_clear_ui_state",
  // The FIRST value handed down is one too: a control placed as it registers
  // (a group filling a child that just arrived, a picker filling its popup)
  // holds it from that moment, and a signal that kept saying nothing would have
  // the app and the screen disagree from the very first paint.
  "initial_state_push",
]);
const isPropagateDownEvent = (e) => {
  return PROPAGATE_DOWN_EVENT_SET.has(e.type);
};

/**
 * The synthetic "input" event is how the new state reaches the outside world
 * (`uiAction` is called from the input handler it triggers). It carries what
 * caused the state change so a listener can tell a gesture apart from navi
 * talking to itself: `findEvent(e, "navi_clear_ui_state")` answers "the user
 * pressed the clear cross", the same way the facade hops are recognized.
 */
const syntheticInputEventSet = new WeakSet();
const dispatchSyntheticInput = (el, inputEvent, causeEvent) => {
  chainEvent(inputEvent, causeEvent);
  syntheticInputEventSet.add(inputEvent);
  el.dispatchEvent(inputEvent);
};

/**
 * Both ends claim the same state: the group was handed a value to place on its
 * children, and one of them answers for itself. The child wins and the group never moves
 * it — which on screen is a row that does not respond to being clicked, with
 * nothing said anywhere.
 *
 * A child following a signal is not that case: it is bound, not frozen, and
 * whoever writes the signal moves it.
 */
const childAnswersForItselfWarnedSet = new WeakSet();
const warnChildAnswersForItself = (groupController, child) => {
  if (!import.meta.dev) {
    return;
  }
  if (!groupController.stateGivenFromAbove) {
    // Nothing claims this child: a group with no value of its own is worth what
    // its children say between them, and a child answering for itself is how
    // that value gets built (a list whose rows carry `selected` and whose
    // `action` writes them back). The conflict is with a group being PLACED.
    return;
  }
  const childProps = child.props;
  if (childProps.signal) {
    return;
  }
  const statePropName = Object.hasOwn(childProps, "checked")
    ? "checked"
    : Object.hasOwn(childProps, "value")
      ? "value"
      : null;
  if (!statePropName) {
    return;
  }
  // Once per group: the mistake is made on all the rows at once and repeating
  // it per row buries the one line that matters.
  if (childAnswersForItselfWarnedSet.has(groupController)) {
    return;
  }
  childAnswersForItselfWarnedSet.add(groupController);
  const groupType = groupController.controlType;
  const isSelectableList =
    groupType === "checkbox_group" || groupType === "radio_group";
  const childDescription = isSelectableList
    ? "a <List.Item> declares `selected`"
    : `a "${child.controlType}"${child.name ? ` name="${child.name}"` : ""} declares \`${statePropName}\``;
  const groupDescription = isSelectableList ? "the list" : `the "${groupType}"`;
  // A prop SET to undefined is the same claim wearing a disguise, and the one
  // that costs the most to find: `checked={bound ? undefined : checked}` reads
  // like "no prop at all" and is not — the key being there is what makes the
  // control controlled, so it holds nothing, for good. Naming it is the whole
  // point of saying anything here.
  const advice =
    childProps[statePropName] === undefined
      ? `\`${statePropName}\` is undefined here, which is NOT the same as not passing it: the key being present is what makes a control controlled, so this one holds nothing and keeps holding nothing. ` +
        `Leave the prop out when the group is the one answering — {...(bound ? {} : { ${statePropName} })}.`
      : `Bind one end or the other, not both.`;
  console.warn(
    `[navi] ${childDescription} while ${groupDescription} around it is placed from a value — ${groupDescription} cannot move it, so clicking it changes nothing and what it shows never follows. ${advice}`,
    child,
  );
};

/**
 * What a control is worth when it holds nothing — nothing, in the shape of the
 * question it answers. A list of days nobody picked is an empty list, not an
 * empty string; a yes/no nobody said yes to is `false`. Without this the shape
 * changes under the reader as soon as the answer is empty, and the conversion
 * back gets written after the wrong value has already been sent.
 *
 * `undefined` means the control has no empty of its own — it is simply not
 * there, which is what an untouched date or an unchecked radio is.
 */
const resolveEmptyUIState = (props, controlType) => {
  if (controlType === "input" && props.type === "checkbox") {
    // A checkbox is a member of a set, the way HTML has it: checked it sends
    // its value ("on" by default), unchecked it sends nothing at all. Only one
    // declared `boolean` is a yes/no, and a yes/no nobody said yes to is
    // `false`.
    return props.boolean ? false : undefined;
  }
  const stateShape = props["navi-state-shape"];
  if (stateShape === "array") {
    return EMPTY_ARRAY;
  }
  if (stateShape === "object") {
    return EMPTY_OBJECT;
  }
  return undefined;
};

// What a control holding `uiState` is worth: its own empty when it holds
// nothing, so the reader gets the shape it was promised.
const uiStateOrEmpty = (uiState, emptyUIState) => {
  if (uiState === undefined && emptyUIState !== undefined) {
    return emptyUIState;
  }
  return uiState;
};

// Where a reset takes a control: where it starts. Given its value by a
// `value`/`checked` prop, it has nowhere else to go. Bound to a signal, it goes
// back to the default that signal declares — seeded as its defaultValue (see
// resolveInputProps) — or holds nothing when there is none. Otherwise back to
// what it was started on or last took as a default (startState).
const resolveResetUIState = (controller) => {
  if (controller.hasStateProp && !controller.props.signal) {
    return controller.state;
  }
  if (controller.props.signal) {
    return controller.defaultValue === undefined
      ? resolveClearedUIState(controller)
      : controller.defaultValue;
  }
  return controller.startState;
};

// A text the browser cannot read ("-" in a number field, half a date) is worth
// "" to it, as an empty field is. The control holding nothing already, taking
// its value away changes nothing, and the text stays on screen.
const emptyUnreadableText = (controller) => {
  const el = controller.ref.current;
  if (!el || !el.validity || !el.validity.badInput || el.value !== "") {
    return;
  }
  // Through a value: WebKit leaves half a date there when "" replaces "".
  el.valueAsNumber = 0;
  el.value = "";
};

// What a cleared control shows: its own empty, kept in the shape it was holding.
const resolveClearedUIState = (controller) => {
  const { controlType, props } = controller;
  if (
    controlType === "input" &&
    (props.type === "radio" || props.type === "checkbox")
  ) {
    // Unchecked is `undefined`: any other value reads as checked, `false`
    // included (see the `checked` line in control_hooks' toDomProps). What such
    // a control is worth once unchecked is `emptyUIState`, read where the value
    // is collected rather than stored here.
    return undefined;
  }
  const currentUIState = controller.uiState;
  if (controlType === "picker" && currentUIState === undefined) {
    // Nothing to take out: "" would be a change, and a closed picker sends
    // the changes made to it (see picker_closed_change.js).
    return undefined;
  }
  const { emptyUIState } = controller;
  if (emptyUIState !== undefined) {
    return emptyUIState;
  }
  if (Array.isArray(currentUIState)) {
    return EMPTY_ARRAY;
  }
  if (currentUIState !== null && typeof currentUIState === "object") {
    return EMPTY_OBJECT;
  }
  return "";
};

// What a control says when it has nothing to say: no value at all, the empty
// array/object a group falls back to while it has no child to aggregate — or a
// shape whose every part is itself nothing. That last one is what a group with
// an aggregate of its own produces before its children have arrived
// (`{ mode: undefined, levels: [] }` has two keys and says nothing), and
// reading it as an answer is how a popup opening empties the row above it.
export const uiStateHoldsNothing = (uiState) => {
  if (uiState === undefined) {
    return true;
  }
  if (Array.isArray(uiState)) {
    return uiState.every(uiStateHoldsNothing);
  }
  // A plain object is a group's answer, empty when every key is; any other
  // object is a value of its own — a File has no keys and holds a whole file.
  if (isPlainObject(uiState)) {
    return Object.values(uiState).every(uiStateHoldsNothing);
  }
  return false;
};
export const isPlainObject = (value) => {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
