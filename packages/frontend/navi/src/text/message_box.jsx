import { createContext } from "preact";
import { useState } from "preact/hooks";

import { Box } from "../box/box.jsx";
import { Button } from "../control/input/button.jsx";
import { CloseSvg } from "../graphic/icons/close_svg.jsx";
import {
  ErrorSvg,
  InfoSvg,
  SuccessSvg,
  WarningSvg,
} from "../graphic/icons/level_svg.jsx";
import { withPropsClassName } from "../utils/with_props_class_name.js";
import { buttonI18n } from "./navi_i18n.js";
import { Icon, Text } from "./text.jsx";

const css = /* css */ `
  @layer navi {
    .navi_message_box {
      --background-color-info: var(--navi-info-color-light);
      --color-info: var(--navi-info-color);
      --background-color-success: var(--navi-success-color-light);
      --color-success: var(--navi-success-color);
      --background-color-warning: var(--navi-warning-color-light);
      --color-warning: var(--navi-warning-color);
      --background-color-error: var(--navi-error-color-light);
      --color-error: var(--navi-error-color);
    }
  }

  .navi_message_box {
    --x-message-background-color: var(--background-color-info);
    --x-message-color: var(--color-info);
    /* color: var(--x-color); */
    background-color: var(--x-message-background-color);

    > .navi_icon {
      flex-shrink: 0;
    }
  }

  .navi_message_box[data-status-info] {
    --x-message-background-color: var(--background-color-info);
    --x-message-color: var(--color-info);
  }
  .navi_message_box[data-status-success] {
    --x-message-background-color: var(--background-color-success);
    --x-message-color: var(--color-success);
  }
  .navi_message_box[data-status-warning] {
    --x-message-background-color: var(--background-color-warning);
    --x-message-color: var(--color-warning);
  }
  .navi_message_box[data-status-error] {
    --x-message-background-color: var(--background-color-error);
    --x-message-color: var(--color-error);
  }

  .navi_message_box[data-left-stripe] {
    border-left: 6px solid var(--x-message-color);
    border-top-left-radius: 6px;
    border-bottom-left-radius: 6px;
  }
`;

/**
 * A message in the flow of the page, colored by its status. For one that points at
 * something, see `Callout`.
 *
 * @type {import("preact").FunctionComponent<{
 *   status?: "info" | "success" | "warning" | "error",
 *   icon?: boolean | import("preact").ComponentChildren | import("preact").ComponentType,
 *   leftStripe?: boolean,
 *   onClose?: Function,
 *   padding?: number | string,
 *   children?: import("preact").ComponentChildren,
 *   [key: string]: any,
 * }>}
 * @param {"info"|"success"|"warning"|"error"} [status="info"] A warning or an error is
 *   announced at once by a screen reader (`role="alert"`), the others when it is idle.
 * @param {boolean|import("preact").ComponentChildren|import("preact").ComponentType} [icon]
 *   `true` draws the icon of the status.
 * @param {boolean} [leftStripe] A thick edge on the left. By default, when the message
 *   holds a `Title`.
 * @param {Function} [onClose] Draws a cross, which calls it. Taking the message away is
 *   yours to do.
 */
export const MessageBox = ({
  status = "info",
  padding = "s",
  icon,
  leftStripe,
  children,
  onClose,
  ...rest
}) => {
  import.meta.css = css;
  const [hasTitleChild, setHasTitleChild] = useState(false);
  const innerLeftStripe = leftStripe === undefined ? hasTitleChild : leftStripe;
  if (icon === true) {
    icon =
      status === "info" ? (
        <InfoSvg />
      ) : status === "success" ? (
        <SuccessSvg />
      ) : status === "warning" ? (
        <WarningSvg />
      ) : status === "error" ? (
        <ErrorSvg />
      ) : null;
  } else if (typeof icon === "function") {
    const Comp = icon;
    icon = <Comp />;
  }

  return (
    <Box
      as="div"
      role={status === "info" || status === "success" ? "status" : "alert"}
      data-left-stripe={innerLeftStripe ? "" : undefined}
      inline
      flex
      alignY="center"
      spacing="s"
      {...rest}
      className={withPropsClassName("navi_message_box", rest.className)}
      padding={padding}
      pseudoClasses={MessageBoxPseudoClasses}
      basePseudoState={{
        ":-navi-status-info": status === "info",
        ":-navi-status-success": status === "success",
        ":-navi-status-warning": status === "warning",
        ":-navi-status-error": status === "error",
      }}
    >
      <MessageBoxStatusContext.Provider value={status}>
        <MessageBoxReportTitleChildContext.Provider value={setHasTitleChild}>
          {icon && (
            <Icon
              color="var(--x-message-color)"
              height="1lh"
              maxHeight="auto"
              selfAlignY="start"
              aspectRatio="auto"
            >
              {icon}
            </Icon>
          )}
          <Text>{children}</Text>
          {onClose && (
            // A column as tall as the first line of the message, pinned to the
            // top, the button centered in it: the close button stays level
            // with the first line however many lines the message takes (same
            // layout as Callout).
            <Box
              flex
              alignY="center"
              height="1lh"
              selfAlignY="start"
              shrink={false}
            >
              <Button
                action={onClose}
                aria-label={buttonI18n("button.close")}
                icon
                border="none"
                style={{
                  ":hover": {
                    backgroundColor: "rgba(0, 0, 0, 0.1)",
                  },
                }}
              >
                <Icon>
                  <CloseSvg />
                </Icon>
              </Button>
            </Box>
          )}
        </MessageBoxReportTitleChildContext.Provider>
      </MessageBoxStatusContext.Provider>
    </Box>
  );
};
const MessageBoxPseudoClasses = [
  ":-navi-status-info",
  ":-navi-status-success",
  ":-navi-status-warning",
  ":-navi-status-error",
];
export const MessageBoxStatusContext = createContext();
export const MessageBoxReportTitleChildContext = createContext();
