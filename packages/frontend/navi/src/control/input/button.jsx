import { useContext, useRef } from "preact/hooks";

import {
  createComponentResolver,
  useNextResolver,
} from "@jsenv/navi/src/resolver/resolver.jsx";
import { Box } from "@jsenv/navi/src/box/box.jsx";
import { buttonI18n } from "@jsenv/navi/src/text/navi_i18n.js";
import { FormContext } from "../form_context.js";
import { useCalloutRequestClose } from "../rules/callout/callout.jsx";
import { provideBusyAbortMessage } from "../rules/interaction/busy_abort_message.js";
import { useSelfInteractionsHidden } from "../self_interactions.js";
import { ButtonConfirmResolver } from "./button_confirm.jsx";
import { ButtonHrefResolver } from "./button_href.jsx";
import { ButtonRouteResolver } from "./button_route.jsx";
import { ButtonUI } from "./button_ui.jsx";
import { ButtonUpdateAppliedResolver } from "./button_update_applied.jsx";

const ButtonFirstResolver = (props) => {
  const Next = useNextResolver();
  const defaultRef = useRef(null);
  props.ref = props.ref || defaultRef;

  const selfInteractionsHidden = useSelfInteractionsHidden(props);

  if (selfInteractionsHidden) {
    return null;
  }
  return <Next {...props} />;
};

const ButtonCommandPropResolver = (props) => {
  const Next = useNextResolver();
  const form = useContext(FormContext);

  if (props.type === "submit") {
    props.type = "button";
    props.command = props.command || "--navi-send";
  }
  const command = props.command;
  // What follows a send THIS button asked for, overriding the form's own
  // `command` (see resolveAfterSend in commands.js). Named after the browser's
  // formaction/formmethod/formtarget, which are the same idea: a submit button
  // saying how its own submission differs. For a form with two ways out —
  // "save" stays, "delete" goes back to the list.
  const { formCommand } = props;
  props.formCommand = undefined;
  props["data-after-send"] = formCommand;

  // `readOnlyWhileFormUnchanged`: hold the send button back until the form
  // around it holds something new, so it says it is waiting instead of
  // accepting a press that would send nothing.
  //
  // Opt-in, because a press that sends nothing is usually still worth
  // accepting: in a dialog or a slide it closes the dialog / moves to the next
  // step all the same — the user IS done, there was simply nothing to send. It
  // is only in a form that goes nowhere on its own (one in the document) that
  // the press would visibly do nothing at all.
  //
  // Passed to Next rather than written onto props like everything else here:
  // these answer to something outside the button and flip back, and the props
  // object outlives the render (a button inside a form is the same vnode when
  // the form re-renders around it), so a write would never be undone.
  const heldByForm = Boolean(
    props.readOnlyWhileFormUnchanged &&
    command === "--navi-send" &&
    form?.changedSignal.value === false,
  );
  const readOnly = heldByForm ? true : props.readOnly;

  // Called fresh on every render (not a module-level object computed once
  // at import time) — buttonI18n(...) must be re-evaluated per call so a
  // Button using a command's built-in default label actually follows
  // setPreferredLanguage()/a "languagechange" event instead of staying
  // stuck with whatever language was active the first time this module was
  // imported.
  const getCommandDefaultProps = COMMAND_DEFAULT_PROPS_FACTORIES[command];
  if (getCommandDefaultProps) {
    const commandDefaultProps = getCommandDefaultProps();
    for (const key of Object.keys(commandDefaultProps)) {
      if (props[key] === undefined) {
        props[key] = commandDefaultProps[key];
      }
    }
  }

  return (
    <Next
      {...props}
      readOnlyWhileFormUnchanged={undefined}
      readOnly={readOnly}
      // Why it is read-only, for READONLY_CONSTRAINT to say the right thing:
      // read-only for some other reason (a caller's own prop, a read-only form
      // around it) must not be explained as "waiting for a change".
      data-readonly-reason={heldByForm ? "form-unchanged" : undefined}
    />
  );
};
const COMMAND_DEFAULT_PROPS_FACTORIES = {
  "--navi-clear": () => ({
    children: buttonI18n("button.clear"),
  }),
  "--navi-reset": () => ({
    children: buttonI18n("button.reset"),
  }),
  "--navi-define": () => ({
    children: buttonI18n("button.define"),
  }),
  "--navi-send": () => ({
    children: buttonI18n("button.send"),
    cta: true,
  }),
  "--navi-cancel": () => ({
    children: buttonI18n("button.cancel"),
  }),
  "--navi-confirm": () => ({
    children: buttonI18n("button.confirm"),
    cta: true,
  }),
  "--navi-close": () => ({
    children: buttonI18n("button.close"),
  }),
  "--navi-open": () => ({
    children: buttonI18n("button.open"),
  }),
};

/**
 * @type {import("preact").FunctionComponent<{
 *   selfInteractions?: string,
 *   whenSelfInteractionsBlocked?: "hide" | "refuse" | "ignore",
 *   replace?: boolean,
 *   asReturn?: boolean,
 *   open?: string | { id: string, type?: "push" | "replace" },
 *   routeTransition?: string | { type?: string, duration?: number | string, direction?: "forward" | "back" },
 *   document?: boolean,
 *   actionStandalone?: boolean,
 *   actionAbortable?: boolean,
 *   optimistic?: boolean,
 *   route?: object,
 *   routeParams?: object,
 *   amend?: boolean,
 *   current?: boolean,
 *   currentExcept?: object | object[],
 *   currentAlso?: object | object[],
 *   actionVerb?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
 *   badge?: boolean | import("preact").ComponentChildren,
 *   badgeLabel?: string,
 *   variant?: "discrete" | "bare" | "border" | "discrete-border",
 *   pressEffect?: "scale" | "none",
 *   icon?: boolean,
 *   hitArea?: number | string,
 *   cta?: boolean,
 *   action?: Function | object,
 *   uiAction?: (value: any, event: Event) => void,
 *   command?: string,
 *   commandFor?: string,
 *   formCommand?: string,
 *   readOnlyWhileFormUnchanged?: boolean,
 *   confirm?: boolean | import("preact").ComponentChildren,
 *   contentDisplay?: string,
 *   prefetch?: boolean,
 *   [key: string]: any,
 * }>}
 * @param {"discrete"|"bare"|"border"|"discrete-border"} [variant] How much of
 *   a button is drawn; left out, a framed grey button. Each moves only navi's
 *   defaults, so a color, border or background prop given beside it wins.
 *   - `"discrete"`: no frame at rest, a wash on hover.
 *   - `"bare"`: nothing at all — no frame, no padding, no wash, and the page's
 *     font, line and alignment: for a control whose own drawing is the button
 *     (a swatch, a bullet, a tile of the app's).
 *   - `"border"`: the border without the background; `"discrete-border"`: the
 *     border on hover only.
 *   The frame shrinks under the press, except under `"bare"`, and `"discrete"`
 *   where a pointer can hover. `pressEffect` says otherwise.
 * @param {"scale"|"none"} [pressEffect] Overrides the shrink the variant
 *   implies: `"scale"` for a bare or discrete button whose content is a box of
 *   its own (a filled pill), `"none"` for a framed one that must not move.
 * @param {boolean} [icon] The content is an icon: no padding, laid out as a box
 *   centred in the button (which `alignX`/`alignY` move). An `<svg>` given no
 *   `width`/`height` is drawn 1em, as navi's `Icon` draws one.
 * @param {number|string} [hitArea] How far around the button a press still
 *   counts, for one drawn too small for a thumb: a number of pixels, a length,
 *   or up to four of them in the order of `margin` (`"8px 28px 8px 7px"`).
 *   Nothing moves: the layout, the drawing and the focus ring keep the
 *   button's own box. An ancestor that hides its overflow cuts it.
 * @param {boolean} [cta] A call to action: filled with the accent
 *   (`--button-cta-background-color`), its label white.
 * @param {boolean|import("preact").ComponentChildren} [badge] A mark on the
 *   top-right corner of the button's frame, saying something waits where it
 *   leads: `badge={brokenCount > 0}`. `true` draws a dot, anything else is drawn
 *   as given. When the press area is larger than the glyph, put `badge` on the
 *   `<Icon>` instead. Painted by `--navi-badge-mark-color`, `-size`,
 *   `-ring-color` and `-ring-width`.
 * @param {string} [badgeLabel] What the mark means, joined to the button's
 *   name. Without it the mark is silent for assistive tech.
 * @param {object} [route] Where the press leads, as on a `<Link route>` (with
 *   `routeParams`): the button is an `<a>`, and says whether it is the page one
 *   is on (`[data-href-current]`, `aria-current="page"`). Without children it
 *   shows the route's address, unless `aria-label` names it.
 * @param {boolean} [amend] With `route`: the current address with
 *   `routeParams` changed, the rest kept, as on `<Link amend>`.
 * @param {boolean} [current] Forces that "current" state: `true` on, `false`
 *   off. Left out, it is read from the route (or the `href`).
 * @param {object|object[]} [currentExcept] Route(s) inside the button's own
 *   that are NOT it, and `currentAlso` route(s) beside it that are: what they
 *   mean on a `<Link>`.
 * @param {boolean} [replace] Takes the place of the current history entry, as
 *   `<Link replace>` does. For an `href`, a `route` or a `--navi-nav-to`
 *   command, like `asReturn`, `open` and `routeTransition` below.
 * @param {boolean} [asReturn] The page lands where its address was last left,
 *   as a back would bring it: `<Link asReturn>`.
 * @param {string|{id: string, type?: "push"|"replace"}} [open] Lands with one
 *   of the destination's popups open, named as its `navState` names it: `<Link
 *   open>`.
 * @param {string|{type?: string, duration?: number|string, direction?:
 *   "forward"|"back"}} [routeTransition] The transition of that one navigation
 *   (a type name, or an object also saying the pace or direction), over what the
 *   pair's relation says: `<Link routeTransition>`.
 * @param {boolean} [document] The `href` is another document of this origin
 *   (an admin panel with its own entry point): the browser loads it instead of
 *   the app's router showing its not-found screen. The button stays a real link.
 * @param {string} [commandFor] The id of what `command` acts on. The button is
 *   what a Popover is placed against and what a lifting Dialog lifts from;
 *   `navi-command-proxy-for="<id>"` names a part of it instead
 *   (docs/popup_open.md#the-anchor).
 * @param {boolean} [prefetch=true] Fetch the code of where this leads when the
 *   pointer or the focus arrives, ahead of the press; with a
 *   `--navi-open`/`--navi-toggle` command, what the popup reads is fetched at
 *   the press (docs/dynamic_import.md). `false` for a destination not worth it.
 * @param {boolean} [pressableDuringRouteTransition] Keep answering presses
 *   while a route transition plays, which otherwise makes the moving pictures
 *   deaf to the pointer: for a button that opened the page and must be able to
 *   close it at once.
 * @param {Function} [action] What the press runs. The button is busy while it
 *   runs, refuses a second press and draws the error on itself. Inside a
 *   `<Form>` or a group it receives the value around it, merged over the
 *   action's bound params; in a picker's popup it receives nothing
 *   (docs/actions.md#the-instance-a-control-runs). With an `href` or a `route`
 *   it runs before the navigation, which does not wait for it.
 * @param {"GET"|"POST"|"PUT"|"PATCH"|"DELETE"} [actionVerb] What a plain
 *   function `action` does to the server. A write verb puts the button under
 *   the network policy: held read-only up front, with the policy's message,
 *   instead of failing after the press (docs/network_policy.md). An action
 *   bound to a resource verb says it already.
 * @param {Function} [uiAction] The same press, for what cannot fail and takes
 *   no time: no busy state, no error drawn (docs/actions.md#action-or-uiaction).
 *   A button that stays pressed is a checkbox drawn as a button: `<Input
 *   type="checkbox" variant="button" signal>`.
 * @param {string} [formCommand] On a submit button: what follows the send,
 *   over the form's own `command` (docs/form_changed.md#what-follows-a-send).
 * @param {boolean} [readOnlyWhileFormUnchanged] On a submit button: read-only
 *   while the form has nothing to send, and says so.
 * @param {string} [selfInteractions] The interactions this button takes for
 *   itself inside a zone that belongs to another control (a chip's cross on a
 *   picker, an eye on a pressable row): `"click"` makes the press its own and
 *   leaves the grab to what it sits in, `"click drag"` takes both, `"*"` every
 *   gesture. See docs/interactions.md.
 * @param {"hide"|"refuse"|"ignore"} [whenSelfInteractionsBlocked] What it
 *   becomes where the zone around it is disabled or read-only: `"hide"`
 *   (default) removes it, `"refuse"` keeps it and explains with a callout,
 *   `"ignore"` lets it through, for an affordance that never writes to that
 *   control.
 * @param {boolean} [actionStandalone] The wait is this button's own: the form
 *   around it still submits, the popup it sits in still closes. For a run left
 *   running and watched from somewhere else, never for one whose answer can only
 *   be read here (docs/interactions.md#the-fourth-question-whose-wait-is-it).
 * @param {boolean} [optimistic] The action is taken as done: no busy state, a
 *   second press queues behind the run, and `command` runs at once, so a popup
 *   closes over the run. A failure is drawn on what surrounds the closed popup,
 *   unless the popup unmounted its content (`mount="while-opened"`). See
 *   docs/popup_open.md#closing-when-a-button-also-runs-an-action.
 * @param {boolean} [actionAbortable] The person waiting may give up: closing
 *   the popup aborts the run instead of being refused, and a second press offers
 *   to call it off. So does the button leaving the page. For a request that may
 *   never answer. The server may have done the work all the same, so use it only
 *   where the screen can be re-opened on the actual state
 *   (docs/actions.md#aborting-saves-resources-it-does-not-undo).
 * @param {boolean|import("preact").ComponentChildren} [confirm] Ask before
 *   doing it, in place: the first press replaces the button with this question
 *   and a yes/no pair, the second does it. `true` asks navi's default question.
 *   Escape or the focus leaving puts the button back; a failure keeps the
 *   question up. For a question needing a popup, use `<Picker type="confirm">`.
 * @param {import("preact").ComponentChildren} [confirmLabel] Label of the
 *   second press.
 * @param {import("preact").ComponentChildren} [cancelLabel] Label of the way
 *   out of the question.
 * @param {string} [confirmTestId] `data-testid` of the second press.
 * @param {string} [cancelTestId] `data-testid` of the way out.
 * @param {string} [contentDisplay] The display of the frame drawn around the
 *   children; the button's own by default. `"contents"` removes that frame from
 *   the layout, for a drawing that is the caller's from edge to edge: its
 *   padding, border, background and press shrink go with it.
 */
export const Button = /*#__PURE__*/ createComponentResolver([
  ButtonFirstResolver,
  ButtonRouteResolver,
  ButtonCommandPropResolver,
  ButtonUpdateAppliedResolver,
  ButtonConfirmResolver,
  ButtonHrefResolver,
  ButtonUI,
]);

// The way out a busy control offers when its wait may be called off (see
// busy_abort_message.js): filled from here, the one module that may import a
// Button without closing a cycle through the control hooks.
const BusyAbortMessage = ({ message, abort }) => {
  const requestClose = useCalloutRequestClose();
  return (
    <Box flex="x" alignY="center" spacing="s">
      <span>{message}</span>
      <Button
        uiAction={(value, e) => {
          abort();
          requestClose?.(e, "aborted");
        }}
      >
        {buttonI18n("button.abort_run")}
      </Button>
    </Box>
  );
};
provideBusyAbortMessage((message, abort) => (
  <BusyAbortMessage message={message} abort={abort} />
));
