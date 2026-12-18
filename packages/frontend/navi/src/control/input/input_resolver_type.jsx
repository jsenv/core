import { useContext, useState } from "preact/hooks";

import { CloseSvg } from "@jsenv/navi/src/graphic/icons/close_svg.jsx";
import { EmailSvg } from "@jsenv/navi/src/graphic/icons/email_svg.jsx";
import { EyeClosedSvg } from "@jsenv/navi/src/graphic/icons/eye_closed_svg.jsx";
import { EyeSvg } from "@jsenv/navi/src/graphic/icons/eye_svg.jsx";
import { PhoneSvg } from "@jsenv/navi/src/graphic/icons/phone_svg.jsx";
import { SearchSvg } from "@jsenv/navi/src/graphic/icons/search_svg.jsx";
import {
  renderResolver,
  useNextResolver,
} from "@jsenv/navi/src/resolver/resolver.jsx";
import { buttonI18n } from "@jsenv/navi/src/text/navi_i18n.js";
import { Icon } from "@jsenv/navi/src/text/text.jsx";
import { Button } from "./button.jsx";
import { InputIconSlot, InputRightSlot } from "./input_components.jsx";
import { InputTextualContext } from "./input_textual_context.js";

// Which of the shapes below the field takes, or null for one that takes none.
const pickInputTypeShape = (props) => {
  // Opt-in for any other type: type="search" gets this shape for free, but a
  // control whose value is picked rather than typed (a picker façade) wants the
  // very same "icon while empty, clear button once filled" affordance without
  // pretending to be a search box.
  if (props.clearable && props.type !== "search") {
    return InputClearable;
  }
  if (props.type === "search") {
    return InputSearch;
  }
  if (props.type === "password" && props.revealable !== false) {
    return InputPassword;
  }
  if (props.type === "email") {
    return InputEmail;
  }
  if (props.type === "tel") {
    return InputTel;
  }
  if (props.type === "number") {
    return InputNumber;
  }
  if (props.type === "color") {
    return InputColor;
  }
  if (props.type === "datetime-local") {
    return InputDatetimeLocal;
  }
  return null;
};
const InputTypeShape = (props) => {
  return renderResolver(pickInputTypeShape(props), props);
};
export const InputTypeResolver = {
  when: (props) => pickInputTypeShape(props) !== null,
  resolver: InputTypeShape,
};

const InputSearch = (props) => {
  const Next = useNextResolver();

  return <Next ui={<InputSearchUI icon={props.icon} />} {...props} />;
};
const InputClearable = (props) => {
  const Next = useNextResolver();

  return (
    <Next
      ui={<InputSearchUI icon={props.icon === undefined ? null : props.icon} />}
      {...props}
      clearable={undefined}
    />
  );
};
const InputSearchUI = ({ icon }) => {
  const { value, id } = useContext(InputTextualContext);
  const searchIcon = icon === undefined ? <SearchSvg /> : icon;
  const hasValue = Boolean(value);

  if (!hasValue) {
    if (!searchIcon) {
      return null;
    }
    return <InputIconSlot>{searchIcon}</InputIconSlot>;
  }
  return (
    <InputRightSlot>
      <Button
        command="--navi-clear"
        commandFor={id}
        tabIndex="-1"
        navi-focus-delegate={id}
        icon
        variant="discrete"
      >
        {/* fillLine, like the search icon in InputIconSlot: the two take turns
            in the same slot, so they must occupy the same box (1lh square) or
            the input's fit-content width shifts when one replaces the other. */}
        <Icon fillLine>
          <CloseSvg />
        </Icon>
      </Button>
    </InputRightSlot>
  );
};
// The eye shows the value in clear and hides it again. Only `type` moves: the
// value, its validation and `autoComplete` stay those of a password field.
// Leaving the field masks it again, so a password shown to be checked is not
// left on screen. This resolver is picked from the app's `type`, which stays
// "password": only the type handed down changes, so the state survives it.
const InputPassword = (props) => {
  const Next = useNextResolver();
  const [revealed, setRevealed] = useState(false);
  const { onBlur } = props;

  return (
    <Next
      ui={
        <InputPasswordUI
          revealed={revealed}
          onToggle={() => {
            setRevealed((value) => !value);
          }}
        />
      }
      {...props}
      revealable={undefined}
      type={revealed ? "text" : "password"}
      onBlur={(e) => {
        onBlur?.(e);
        // Another window taking the keyboard blurs the field without the
        // person leaving it: comparing against a password manager keeps the
        // value shown.
        if (!document.hasFocus()) {
          return;
        }
        setRevealed(false);
      }}
    />
  );
};
// A Button with aria-pressed, where Button's `uiAction` doc asks a show/hide to
// be a checkbox drawn as a button: the slot is drawn and measured for a Button
// (its font, its 1lh line box, its hit area over the slot spacing — see
// input_css.js), and the state is navi's own, never bound by an app.
const InputPasswordUI = ({ revealed, onToggle }) => {
  const { id } = useContext(InputTextualContext);

  return (
    <InputRightSlot>
      <Button
        tabIndex="-1"
        navi-focus-delegate={id}
        icon
        variant="discrete"
        // Writes nothing to the field: a read-only or busy form around it does
        // not keep anyone from checking what was typed.
        whenSelfInteractionsBlocked="ignore"
        uiAction={onToggle}
        aria-label={buttonI18n("button.show_password")}
        aria-pressed={revealed ? "true" : "false"}
      >
        <Icon fillLine>{revealed ? <EyeClosedSvg /> : <EyeSvg />}</Icon>
      </Button>
    </InputRightSlot>
  );
};
const InputEmail = (props) => {
  const Next = useNextResolver();

  return (
    <Next
      ui={<InputTypeIconUI icon={props.icon} typeIcon={<EmailSvg />} />}
      {...props}
    />
  );
};
const InputTel = (props) => {
  const Next = useNextResolver();

  return (
    <Next
      ui={<InputTypeIconUI icon={props.icon} typeIcon={<PhoneSvg />} />}
      {...props}
    />
  );
};
// The type draws its own icon; `icon` replaces it, and `icon={null}` leaves the
// slot empty — for a caller drawing something of its own beside the field.
const InputTypeIconUI = ({ icon, typeIcon }) => {
  const iconToDraw = icon === undefined ? typeIcon : icon;
  if (!iconToDraw) {
    return null;
  }
  return <InputIconSlot>{iconToDraw}</InputIconSlot>;
};
const InputNumber = (props) => {
  const Next = useNextResolver();

  return <Next {...props} />;
};
const InputColor = (props) => {
  const Next = useNextResolver();

  return <Next {...props} />;
};
const InputDatetimeLocal = (props) => {
  const Next = useNextResolver();

  return <Next {...props} />;
};
