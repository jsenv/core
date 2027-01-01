import { Box } from "../box/box.jsx";

const css = /* css */ `
  .navi_visually_hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    white-space: nowrap;
    clip-path: inset(50%);
    overflow: hidden;
  }
`;

/**
 * Words a screen reader reads and the page does not show: what a drawing says
 * to the eye alone (the roof over a court, a crossed-out price).
 *
 * For the name of a control, `aria-label` on the control; for what a `badge`
 * means, `badgeLabel`.
 *
 * @type {import("preact").FunctionComponent<{
 *   as?: string,
 *   children?: import("preact").ComponentChildren,
 *   [key: string]: any,
 * }>}
 */
export const VisuallyHidden = ({ as = "span", children, ...rest }) => {
  import.meta.css = css;
  return (
    <Box as={as} {...rest} baseClassName="navi_visually_hidden">
      {children}
    </Box>
  );
};
