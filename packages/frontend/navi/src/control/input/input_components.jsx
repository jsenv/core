import { useContext } from "preact/hooks";

import { CloseSvg } from "@jsenv/navi/src/graphic/icons/close_svg.jsx";
import { buttonI18n } from "@jsenv/navi/src/text/navi_i18n.js";
import { Icon } from "@jsenv/navi/src/text/text.jsx";
import { ControlIdContext } from "../control_context.js";
import { Label } from "../field.jsx";
import { Button } from "./button.jsx";
import { InputTextualContext } from "./input_textual_context.js";

export const InputLeftSlot = (props) => {
  return <InputSlot {...props} side="left" />;
};
export const InputRightSlot = (props) => {
  return <InputSlot {...props} side="right" />;
};
export const InputIconSlot = ({ children, side = "right", ...props }) => {
  return (
    <InputSlot side={side}>
      {/* fillLine: what sits in a slot stands on its own — the magnifier of a
          search input reads as small and lost at the size of a letter, so it
          takes the height of the line rather than that of a character */}
      <Icon fillLine {...props}>
        {children}
      </Icon>
    </InputSlot>
  );
};
export const InputUnitSlot = ({ children, side = "right", ...props }) => {
  return (
    <InputSlot side={side} noWrap {...props}>
      {children}
    </InputSlot>
  );
};
export const InputClearSlot = ({ side = "right", ...props }) => {
  const { value, id } = useContext(InputTextualContext);
  if (!value) {
    return null;
  }
  return (
    <InputSlot side={side} {...props}>
      <Button
        command="--navi-clear"
        commandFor={id}
        tabIndex="-1"
        navi-focus-delegate={id}
        icon
        variant="discrete"
        aria-label={buttonI18n("button.clear")}
      >
        {/* fillLine, like the icon in InputIconSlot: the two take turns in the
            same slot of a search field, so they must occupy the same box (1lh
            square) or the input's fit-content width shifts when one replaces
            the other. */}
        <Icon fillLine>
          <CloseSvg />
        </Icon>
      </Button>
    </InputSlot>
  );
};

const InputSlot = ({ side, children, ...props }) => {
  const ctx = useContext(InputTextualContext);
  const { id, readOnly, disabled } = ctx || {};

  return (
    <Label
      htmlFor={id}
      className="navi_input_slot"
      disabled={disabled}
      readOnly={readOnly}
      data-readonly={readOnly}
      data-disabled={disabled}
      data-left={side === "left" ? "" : undefined}
      data-right={side === "right" ? "" : undefined}
      inline
      flex
      align="center"
      onMouseDown={(e) => {
        // Only prevent focus from leaving when the input already has focus.
        // If the input is not focused, let the mousedown proceed normally so
        // the slot element (e.g. a clear button) can receive focus itself.
        const inputEl = document.getElementById(id);
        if (inputEl && inputEl === document.activeElement) {
          e.preventDefault();
        }
      }}
      {...props}
    >
      {/* A Label hands its htmlFor to the controls inside it, for the label
          that wraps its control. The slot's control is the input, outside
          it: a button drawn here (a clear cross) is a control of its own and
          would otherwise take — and answer for — the input's id. */}
      <ControlIdContext.Provider value={undefined}>
        {children}
      </ControlIdContext.Provider>
    </Label>
  );
};
