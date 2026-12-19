/**
 * SplitButton — one action, several variants of it.
 *
 * The left half does the thing; the right half opens the list of the other
 * ways of doing it. What choosing means is the caller's call (`chooseEffect`):
 * the chosen way becomes what the button does, or it is done right away.
 *
 * Both halves are `<Button>`s, deliberately: the chevron half has to wear the
 * exact same paint as the label half for any `cta`/`variant`/`color` the
 * caller passes, and a `<Picker variant="icon">` next to a button paints from
 * its own set of custom properties — matching them would mean restating the
 * button's palette here and keeping the copy in step forever. So the popup
 * comes from a headless `<Picker>` sitting behind the chevron button, hung off
 * the whole split button (`anchor`) so the menu lines up with it.
 *
 * The busy state is worn by the control, not by the half that happens to be
 * running: one loading outline around both, which is why each half is told
 * `loadingOutline="custom"`.
 */

import { useRef, useState } from "preact/hooks";

import { Box } from "@jsenv/navi/src/box/box.jsx";
import { isTypoProp } from "@jsenv/navi/src/box/box_style_util.js";
import { ChevronDownSvg } from "@jsenv/navi/src/graphic/icons/chevron_updown_svg.jsx";
import { LoadingOutline } from "@jsenv/navi/src/graphic/loading/loading_outline.jsx";
import { Icon } from "@jsenv/navi/src/text/text.jsx";
import { buttonI18n } from "@jsenv/navi/src/text/navi_i18n.js";
import { useActionStatus } from "@jsenv/navi/src/action/use_action_status.js";
import { Group } from "../group.jsx";
import { List } from "../list/list.jsx";
import { Picker } from "../picker/picker.jsx";
import { Button } from "./button.jsx";
import { useGeneratedId } from "../../utils/use_generated_id.js";

const css = /* css */ `
  /* Around the pair rather than in it: the outline is drawn against this
     element and follows its corners, and a Group counts its own children to
     know which corners to square — an outline among them would be one of the
     halves. Hence a box holding a group, rather than the group itself. */
  .navi_split_button {
    position: relative;
    display: inline-flex;
    border-radius: var(--navi-control-border-radius);

    > .navi_group {
      flex: 1 1 auto;

      /* The main half (the chevron half sits in .navi_split_button_menu): a
         width given to the split button is the pair's, so what the chevron
         leaves goes to the main half rather than after the chevron. */
      > .navi_button {
        flex: 1 1 auto;
      }
    }
  }
  /* The chevron half is a button with a headless picker behind it: the picker
     box is inset: 0 of whatever is positioned above it, and that must be the
     chevron alone, not the whole split button. */
  .navi_split_button_menu {
    position: relative;
    display: flex;
    /* The group pulls this member back by its border width, but the border is
       the chevron half's, inside: that half is the one pulled back, by its own
       width, whatever variant or borderWidth it was given. */
    --border-width: 0px;

    > .navi_button {
      margin-left: calc(var(--border-width) * -1);
    }
  }
`;

/**
 * @type {import("preact").FunctionComponent<{
 *   options: Array<{value: any, label: import("preact").ComponentChildren, [key: string]: any}>,
 *   value?: any,
 *   defaultValue?: any,
 *   label?: import("preact").ComponentChildren,
 *   action?: (value: any, { event, signal }: { event: Event, signal: AbortSignal }) => void | Promise<void>,
 *   command?: string,
 *   commandFor?: string,
 *   prefetch?: boolean,
 *   onValueChange?: (value: any, { event }: { event: Event }) => void,
 *   chooseEffect?: "select" | "run",
 *   menuLabel?: string,
 *   menuIcon?: import("preact").ComponentChildren,
 *   menuIconSize?: number | string,
 *   menuTestId?: string,
 *   loading?: boolean,
 *   readOnly?: boolean,
 *   disabled?: boolean,
 *   cta?: boolean,
 *   variant?: string,
 *   color?: string,
 *   backgroundColor?: string,
 *   borderColor?: string,
 *   borderWidth?: number | string,
 *   borderRadius?: number | string,
 *   pressEffect?: "none" | string,
 *   mode?: "popover" | "dialog",
 *   popoverMode?: "nearby" | "overlay",
 *   positionArea?: string,
 *   popupWidthFitContent?: boolean,
 *   popoverMaxHeight?: number | string,
 *   dialogMinWidth?: number | string,
 *   dialogMinHeight?: number | string,
 *   dialogMaxWidth?: number | string,
 *   dialogMaxHeight?: number | string,
 *   dialogExpand?: boolean,
 *   dialogExpandX?: boolean,
 *   dialogExpandY?: boolean,
 *   dockedOnSmallTouchScreen?: boolean | "top" | "bottom",
 *   keyboardInBottomSheet?: "accepted",
 *   marginWithContainer?: number | string,
 *   backdrop?: boolean,
 *   backdropVariant?: "auto" | "lift" | "discrete" | "invisible",
 *   backdropColor?: string,
 *   backdropFilter?: string,
 *   pressOutside?: "close" | "cancel" | "capture",
 *   escapeEffect?: "cancel" | "close",
 *   popupLayer?: "top" | "local",
 *   popupAutoFocus?: boolean | "last-resort" | "restore",
 *   popupTestId?: string,
 *   seamColor?: string,
 *   seamWidth?: number | string,
 *   [key: string]: any,
 * }>}
 * @param {Array<{value: any, label: import("preact").ComponentChildren}>} options
 *   The ways of doing the thing, in the order the menu lists them. Anything
 *   else on an entry (`disabled`, `icon`, `padding`…) reaches its row.
 * @param {any} [value] Which entry the button stands for — the one it runs, and
 *   the one it is named after. `defaultValue` is the uncontrolled form; without
 *   either, the first entry.
 * @param {import("preact").ComponentChildren} [label] What the button says, when
 *   that is not the name of the entry it stands for — a button that keeps one
 *   name whatever the menu does.
 * @param {(value: any, { event, signal }) => void} [action] Do the thing, for
 *   the entry given. Pressed on the button it is the entry the button stands
 *   for; with `chooseEffect="run"` it is also the entry just chosen. Run as a
 *   navi action: the second argument is the run's (see docs/actions.md), the
 *   press being its `event`. Awaited: the whole split button is busy until it
 *   settles.
 * @param {string} [command] What a press on the button does once its `action`
 *   is done, as on a `<Button>` (with `commandFor`, and `command-value` when
 *   what the command is about is not the entry the button stands for). A
 *   split button whose button opens a popup says it here rather than from its
 *   `action`: the press is then read as an opening before it runs, and asks
 *   ahead for what the popup's opening reads (see `prefetch` on Button).
 * @param {"select"|"run"} [chooseEffect="select"] What choosing an entry does.
 *   "select" hands the button that entry, to be run by a press on it — for
 *   something one does again and again, where the last choice is the likely
 *   next one. "run" does it there and then and leaves the button alone — for a
 *   menu of one-offs around a primary action.
 * @param {string} [menuLabel] What the chevron half is called, for a screen
 *   reader and for the tooltip a long press raises.
 * @param {import("preact").ComponentChildren} [menuIcon] What the chevron half
 *   draws, in place of the chevron. It is the whole of what that half says, so
 *   pass something that still reads as "there is more here" — and say what,
 *   through `menuLabel`.
 * @param {number|string} [menuIconSize] How big that icon is drawn. Defaults to
 *   the button's own font size.
 * @param {string} [menuTestId] The `data-testid` of the chevron half, which
 *   navi builds and the caller has no other way to name.
 * @param {"popover"|"dialog"} [mode="popover"] What the menu is drawn as. A
 *   picker left to itself turns into a dialog on a small screen; a split
 *   button's menu stays hung off the button there, so this says popover unless
 *   the caller asks for the dialog back.
 * @param {string} [positionArea="bottom-end"] Where the menu goes — relative to
 *   the whole split button in popover mode, relative to the viewport in dialog
 *   mode. Same grammar as Picker/Popover. The default only applies to a
 *   popover; a dialog keeps Dialog's own "center".
 * @param {string} [seamColor] The line folding the two halves when they draw no
 *   border (Group's `seamColor`); `seamWidth` its thickness, 1px by default.
 *
 * Every other prop the Picker's popup answers to is forwarded as-is —
 * `dockedOnSmallTouchScreen`, `keyboardInBottomSheet`, `dialogExpand*`,
 * `dialogMinWidth`/`Height`, `dialogMaxWidth`/`Height`,
 * `marginWithContainer`, `popoverMode`, `popoverSpacing`, `popupLayer`,
 * `popupAutoFocus`, `popupTestId`, `popupWidthFitContent`,
 * `popoverMaxHeight`, `backdrop`,
 * `backdropVariant`, `backdropColor`, `backdropFilter`,
 * `pressOutside`, `escapeEffect`, `closeOnFocusOut`,
 * `scrollCapture`, `focusCapture`, `popupBackgroundColor`,
 * `popupBorderRadius`, `animation`. See picker.jsx for what each one says.
 * An `aria-*` attribute describes the button and reaches the main half
 * (`aria-describedby`, `aria-label`), `aria-hidden` excepted, which hides the
 * whole control. A mode one toggles is a checkbox drawn as a button
 * (`<Input type="checkbox" variant="button">`), not a main half wearing
 * `aria-pressed`. How the words are
 * written (`size`, `bold`, `lineHeight`, `noWrap`…) reaches both halves, and so
 * does vertical padding (`paddingY`, `paddingTop`, `paddingBottom`); the rest
 * of the padding is the main half's — the chevron half keeps its own, which
 * gives it its width. Anything else (`className`, `width`, margins, `data-*`)
 * lands on the split button's own box.
 */
export const SplitButton = (props) => {
  import.meta.css = css;

  const {
    options = [],
    value,
    defaultValue,
    label,
    action,
    command,
    commandFor,
    "command-value": commandValue,
    prefetch,
    onValueChange,
    chooseEffect = "select",
    menuLabel = buttonI18n("button.more_actions"),
    menuIcon = <ChevronDownSvg />,
    menuIconSize,
    menuTestId,
    loading,
    readOnly,
    disabled,
    // Shared paint: whatever the caller says about how the button looks is said
    // about both halves, or the seam shows.
    cta,
    variant,
    color,
    backgroundColor,
    borderColor,
    borderWidth,
    borderRadius,
    seamColor,
    seamWidth,
    // A split button is a frame the user's eye reads as one box; the left half
    // shrinking under the finger while the right half stays put breaks it.
    pressEffect = "none",
    id,
    ...rest
  } = props;
  // Everything the popup answers to travels to the Picker; an aria-* describes
  // the button a screen reader meets, which is the main half; how the words are
  // written and how far they sit from the edge belong to the halves, since a
  // Button has a size, a face, a line and a padding of its own, whatever the
  // box around it says; everything else is the split button's own box (margins,
  // width, data-*). Sorted by name rather than named one by one so a Picker
  // popup prop is forwarded by adding it to that list, not by threading it
  // through here.
  const [
    popupProps,
    buttonAriaProps,
    halfStyleProps,
    mainPaddingProps,
    boxProps,
  ] = sortRestProps(rest);
  // A split button is a control on the page, not a place one goes: its menu
  // hangs off it even on a phone, where a picker left to itself would decide a
  // small screen means a dialog. Passing mode="dialog" asks for that back.
  const mode = popupProps.mode === undefined ? "popover" : popupProps.mode;
  popupProps.mode = mode;
  // Read against the trigger in popover mode and against the VIEWPORT in
  // dialog mode, so this default only holds for the former — under the chevron
  // half, growing leftwards when the menu is wider than the button. A dialog
  // keeps Dialog's own "center".
  if (popupProps.positionArea === undefined && mode === "popover") {
    popupProps.positionArea = "bottom-end";
  }

  const idDefault = useGeneratedId();
  const idResolved = id || idDefault;
  const menuId = `${idResolved}_menu`;
  const rootRef = useRef(null);

  const [valueState, setValueState] = useState(
    defaultValue === undefined ? options[0]?.value : defaultValue,
  );
  const valueResolved = value === undefined ? valueState : value;
  const optionShown =
    options.find((option) => option.value === valueResolved) || options[0];

  // Busy is the control's, not the half that happens to be running: an action
  // given as a plain function is watched by running it from here, one given as
  // a navi action carries its own running state and is handed over untouched.
  const actionIsNaviAction = typeof action === "function" && action.isAction;
  const naviActionStatus = useActionStatus(
    actionIsNaviAction ? action : undefined,
  );
  const [actionRunning, setActionRunning] = useState(false);
  const runAction = async (...args) => {
    setActionRunning(true);
    try {
      return await action(...args);
    } finally {
      setActionRunning(false);
    }
  };
  const actionResolved = actionIsNaviAction
    ? action
    : action
      ? runAction
      : undefined;
  const loadingResolved = Boolean(
    loading || actionRunning || naviActionStatus.loading,
  );

  const halfProps = {
    cta,
    variant,
    color,
    backgroundColor,
    borderColor,
    borderWidth,
    borderRadius,
    ...halfStyleProps,
    pressEffect,
    loading: loadingResolved,
    readOnly,
    disabled,
    // The outline belongs around the pair, drawn below.
    loadingOutline: "custom",
  };

  return (
    <Box
      ref={rootRef}
      baseClassName="navi_split_button"
      borderRadius={borderRadius}
      {...boxProps}
    >
      <LoadingOutline
        loading={loadingResolved}
        inset={-1}
        color="var(--button-loader-color)"
      />
      <Group seamColor={seamColor} seamWidth={seamWidth}>
        <Button
          id={idResolved}
          value={valueResolved}
          action={actionResolved}
          command={command}
          commandFor={commandFor}
          command-value={commandValue}
          prefetch={prefetch}
          {...buttonAriaProps}
          {...mainPaddingProps}
          {...halfProps}
        >
          {label === undefined ? optionShown?.label : label}
        </Button>
        <div className="navi_split_button_menu">
          <Button
            icon
            paddingX="s"
            expandY
            aria-label={menuLabel}
            data-testid={menuTestId}
            command="--navi-open"
            commandFor={menuId}
            {...halfProps}
          >
            <Icon size={menuIconSize} lineOverflow="allow">
              {menuIcon}
            </Icon>
          </Button>
          <Picker
            id={menuId}
            variant="headless"
            standalone
            anchor={rootRef}
            {...popupProps}
            readOnly={readOnly}
            disabled={disabled}
            loading={loadingResolved}
            value={chooseEffect === "select" ? valueResolved : undefined}
            action={
              chooseEffect === "select"
                ? (chosenValue, event) => {
                    setValueState(chosenValue);
                    onValueChange?.(chosenValue, event);
                  }
                : undefined
            }
          >
            {chooseEffect === "select" ? (
              <List selectable command="--navi-send">
                {options.map((option, index) => {
                  const {
                    value: optionValue,
                    label: optionLabel,
                    ...optionRest
                  } = option;
                  return (
                    <List.Item
                      selectable
                      key={optionValue}
                      id={`${menuId}_${index}`}
                      index={index}
                      value={optionValue}
                      padding="s"
                      spacing="s"
                      {...optionRest}
                    >
                      {optionLabel}
                    </List.Item>
                  );
                })}
              </List>
            ) : (
              <List>
                {options.map((option, index) => {
                  const {
                    value: optionValue,
                    label: optionLabel,
                    ...optionRest
                  } = option;
                  return (
                    <List.Item
                      key={optionValue}
                      id={`${menuId}_${index}`}
                      index={index}
                      padding="0"
                    >
                      <Button
                        variant="bare"
                        expandX
                        alignX="start"
                        padding="s"
                        pressEffect="none"
                        command="--navi-close"
                        commandFor={menuId}
                        value={optionValue}
                        action={actionResolved}
                        {...optionRest}
                      >
                        {optionLabel}
                      </Button>
                    </List.Item>
                  );
                })}
              </List>
            )}
          </Picker>
        </div>
      </Group>
    </Box>
  );
};

// What the Picker's popup answers to — Picker's own popup props, named here so
// a caller reaches all of them through the split button (see picker.jsx's JSDoc
// for what each one says).
const POPUP_PROP_SET = new Set([
  "mode",
  "popupLayer",
  "popupAutoFocus",
  "popupTestId",
  "positionArea",
  "popoverMode",
  "popoverSpacing",
  "popupWidthFitContent",
  "popoverMaxHeight",
  "dialogMinWidth",
  "dialogMinHeight",
  "dialogMaxWidth",
  "dialogMaxHeight",
  "dialogExpand",
  "dialogExpandX",
  "dialogExpandY",
  "dockedOnSmallTouchScreen",
  "keyboardInBottomSheet",
  "marginWithContainer",
  "backdrop",
  "backdropVariant",
  "backdropColor",
  "backdropFilter",
  "pressOutside",
  "dragEffect",
  "escapeEffect",
  "closeOnFocusOut",
  "scrollCapture",
  "focusCapture",
  "popupBackgroundColor",
  "popupBorderRadius",
  "animation",
]);
// Vertical padding is said about both halves so they stay the same height; the
// horizontal one is the main half's alone, the chevron half's own (paddingX="s")
// being what gives it its width.
const HALF_PADDING_PROP_SET = new Set([
  "paddingY",
  "paddingTop",
  "paddingBottom",
]);
const MAIN_PADDING_PROP_SET = new Set([
  "padding",
  "paddingX",
  "paddingLeft",
  "paddingRight",
]);
const sortRestProps = (props) => {
  const popupProps = {};
  const buttonAriaProps = {};
  const halfStyleProps = {};
  const mainPaddingProps = {};
  const boxProps = {};
  for (const key of Object.keys(props)) {
    if (POPUP_PROP_SET.has(key)) {
      popupProps[key] = props[key];
    } else if (key.startsWith("aria-") && key !== "aria-hidden") {
      // aria-hidden hides a subtree rather than describing a button: on the
      // main half alone it would leave the chevron half exposed.
      buttonAriaProps[key] = props[key];
    } else if (isTypoProp(key) || HALF_PADDING_PROP_SET.has(key)) {
      halfStyleProps[key] = props[key];
    } else if (MAIN_PADDING_PROP_SET.has(key)) {
      mainPaddingProps[key] = props[key];
    } else {
      boxProps[key] = props[key];
    }
  }
  return [
    popupProps,
    buttonAriaProps,
    halfStyleProps,
    mainPaddingProps,
    boxProps,
  ];
};
