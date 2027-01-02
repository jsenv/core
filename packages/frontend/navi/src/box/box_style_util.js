import { getPositionedParent, mergeOneStyle, normalizeStyle } from "@jsenv/dom";

import {
  getAppHeight,
  getAppWidth,
  visualViewportHeightSignal,
  visualViewportWidthSignal,
  windowHeightSignal,
  windowWidthSignal,
} from "../layout/responsive.js";

const PASS_THROUGH = { name: "pass_through" };
const applyOnCSSProp = (cssStyle) => {
  return (value) => {
    return { [cssStyle]: value };
  };
};
const applyOnTwoCSSProps = (cssStyleA, cssStyleB) => {
  return (value) => {
    return {
      [cssStyleA]: value,
      [cssStyleB]: value,
    };
  };
};
const applyOnFourCSSProps = (cssStyleA, cssStyleB, cssStyleC, cssStyleD) => {
  return (value) => {
    if (typeof value === "string" && value.includes(" ")) {
      const [a, b = a, c = a, d = b] = splitSides(value);
      return {
        [cssStyleA]: a,
        [cssStyleB]: b,
        [cssStyleC]: c,
        [cssStyleD]: d,
      };
    }
    return {
      [cssStyleA]: value,
      [cssStyleB]: value,
      [cssStyleC]: value,
      [cssStyleD]: value,
    };
  };
};
// "0 6px" -> ["0", "6px"], a calc() or a var() kept whole.
export const splitSides = (value) => {
  const sides = [];
  let side = "";
  let depth = 0;
  for (const char of value) {
    if (char === " " && depth === 0) {
      if (side) {
        sides.push(side);
      }
      side = "";
      continue;
    }
    if (char === "(") {
      depth++;
    } else if (char === ")") {
      depth--;
    }
    side += char;
  }
  if (side) {
    sides.push(side);
  }
  return sides;
};
const applyToCssPropWhenTruthy = (
  cssProp,
  cssPropValue,
  cssPropValueOtherwise,
) => {
  return (value, styleContext) => {
    if (value) {
      return { [cssProp]: cssPropValue };
    }
    if (cssPropValueOtherwise === undefined) {
      return null;
    }
    if (value === undefined) {
      return null;
    }
    if (styleContext.styles[cssProp] !== undefined) {
      // keep any value previously set
      return null;
    }
    return { [cssProp]: cssPropValueOtherwise };
  };
};
const applyOnTwoProps = (propA, propB) => {
  return (value, context) => {
    const firstProp = All_PROPS[propA];
    const secondProp = All_PROPS[propB];
    const firstPropResult = firstProp(value, context);
    const secondPropResult = secondProp(value, context);
    if (firstPropResult && secondPropResult) {
      return {
        ...firstPropResult,
        ...secondPropResult,
      };
    }
    return firstPropResult || secondPropResult;
  };
};

// How much of the free space an expanding item claims next to its siblings:
// expand={30} between four expand={18} is the wide one in the middle. A bare
// `expand` claims one share, like everyone else asking for their part.
const expandWeight = (value) => {
  if (value === true || value === "") {
    return 1;
  }
  return value;
};

const LAYOUT_PROPS = {
  // all are handled by navi-attributes
  inline: () => {},
  block: () => {},
  flex: () => {},
  flexWrap: applyToCssPropWhenTruthy("flexWrap", "wrap", "nowrap"),
  grid: () => {},
  gridTemplateColumns: PASS_THROUGH,
  gridTemplateRows: PASS_THROUGH,
  gridAutoFlow: PASS_THROUGH,
  gridAutoColumns: PASS_THROUGH,
  gridAutoRows: PASS_THROUGH,
  containerType: PASS_THROUGH,
  containerName: PASS_THROUGH,
  display: PASS_THROUGH, // in case people write "display: none" (even if hidden prop is recommended)
  row: () => {},
  column: () => {},
};
const OUTER_PROPS = {
  // expanded into longhands (not PASS_THROUGH) so the shorthand "margin" CSS
  // property is never written to the DOM: setting element.style.margin resets
  // all four margin-* longhands, which would silently wipe out an explicit
  // marginLeft/marginRight/marginTop/marginBottom applied alongside it.
  margin: applyOnFourCSSProps(
    "marginTop",
    "marginRight",
    "marginBottom",
    "marginLeft",
  ),
  marginLeft: PASS_THROUGH,
  marginRight: PASS_THROUGH,
  marginTop: PASS_THROUGH,
  marginBottom: PASS_THROUGH,
  marginX: applyOnTwoCSSProps("marginLeft", "marginRight"),
  marginY: applyOnTwoCSSProps("marginTop", "marginBottom"),

  // not really related to flow but should be on the container element if any
  pointerEvents: PASS_THROUGH,
  touchAction: PASS_THROUGH,
  viewTransitionName: PASS_THROUGH,
  viewTransitionClass: PASS_THROUGH,
};
const INNER_PROPS = {
  // expanded into longhands for the same reason as "margin" above: the
  // shorthand would otherwise reset paddingLeft/Right/Top/Bottom when both
  // are applied on the same element (e.g. padding="xs" paddingLeft="m").
  padding: applyOnFourCSSProps(
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
  ),
  paddingLeft: PASS_THROUGH,
  paddingRight: PASS_THROUGH,
  paddingTop: PASS_THROUGH,
  paddingBottom: PASS_THROUGH,
  paddingX: applyOnTwoCSSProps("paddingLeft", "paddingRight"),
  paddingY: applyOnTwoCSSProps("paddingTop", "paddingBottom"),
};
const hasWidthHeight = (context) => {
  return (
    (context.styles.width || context.remainingProps.width) &&
    (context.styles.height || context.remainingProps.height)
  );
};
// The `stretch` sizing keyword: the containing block's width minus the box's
// own margins, so a box with a margin fills its row without leaving it (100%
// adds the margins on top). Spelled with the prefix because an inline style
// holds one value, and this is the one name Chromium, WebKit and Firefox all
// read (Firefox 155 has no unprefixed `stretch`).
const FILL_AVAILABLE_WIDTH = "-webkit-fill-available";
const DIMENSION_PROPS = {
  boxSizing: PASS_THROUGH,
  width: PASS_THROUGH,
  minWidth: PASS_THROUGH,
  maxWidth: PASS_THROUGH,
  height: PASS_THROUGH,
  minHeight: PASS_THROUGH,
  maxHeight: PASS_THROUGH,
  fieldSizing: PASS_THROUGH,
  square: (v, context) => {
    if (!v) {
      return null;
    }
    if (hasWidthHeight(context)) {
      // width/height are defined, remove aspect ratio, we explicitely allow rectanglular shapes
      return null;
    }
    return {
      aspectRatio: "1/1",
    };
  },
  circle: (v, context) => {
    if (!v) {
      return null;
    }
    return {
      aspectRatio: hasWidthHeight(context) ? undefined : "1/1",
      borderRadius: "100%",
    };
  },
  aspectRatio: PASS_THROUGH,
  expand: applyOnTwoProps("expandX", "expandY"),
  shrink: applyOnTwoProps("shrinkX", "shrinkY"),
  // apply after width/height to override if both are set
  expandX: (value, { parentBoxFlow }) => {
    if (!value) {
      return null;
    }
    const inHorizontalFlexFlow =
      parentBoxFlow === "flex-x" || parentBoxFlow === "inline-flex-x";
    if (inHorizontalFlexFlow) {
      if (value === "content") {
        // flex-basis stays auto: the item still takes the free space, but its
        // content size is what line-breaking sees — so in a flexWrap parent a
        // neighbor that no longer fits wraps to the next line. With basis 0%
        // (below) nothing ever wraps: every item claims a size of zero.
        return { flexGrow: 1 };
      }
      // Parent is flex-x: grow as flex item
      return { flexGrow: expandWeight(value), flexBasis: "0%" };
    }
    if (parentBoxFlow === "flex-y" || parentBoxFlow === "inline-flex-y") {
      // A width is what fills the cross axis; align-self stretch would do
      // the same but takes the parent's alignX away — a maxWidth-capped item
      // in an alignX="center" parent would then sit at the start instead of
      // in the middle.
      return {
        width: FILL_AVAILABLE_WIDTH,
      };
    }
    // Can't use flexGrow — parent is not flex-x
    return { width: FILL_AVAILABLE_WIDTH };
  },
  expandY: (value, { parentBoxFlow }) => {
    if (!value) {
      return null;
    }
    const inVerticalFlexFlow =
      parentBoxFlow === "flex-y" || parentBoxFlow === "inline-flex-y";
    if (inVerticalFlexFlow) {
      if (value === "content") {
        // Same as expandX="content": grow from the content size, so a
        // flexWrap parent can wrap.
        return { flexGrow: 1 };
      }
      // Parent is flex-y: grow as flex item
      return { flexGrow: expandWeight(value), flexBasis: "0%" };
    }
    if (parentBoxFlow === "flex-x" || parentBoxFlow === "inline-flex-x") {
      return {
        alignSelf: "stretch",
      };
    }
    // Can't use flexGrow — parent is not flex-y
    return { height: "100%" };
  },
  shrinkX: (value) => {
    if (!value || value === "0") {
      return { flexShrink: 0 };
    }
    return { flexShrink: 1, minWidth: 0 };
  },
  shrinkY: (value) => {
    if (!value || value === "0") {
      return { flexShrink: 0 };
    }
    return { flexShrink: 1, minHeight: 0 };
  },

  scaleX: (value) => {
    return { transform: `scaleX(${stringifyStyle(value, "scaleX")})` };
  },
  scaleY: (value) => {
    return { transform: `scaleY(${stringifyStyle(value, "scaleY")})` };
  },
  scale: (value) => {
    if (Array.isArray(value)) {
      const [x, y] = value;
      return { transform: `scale(${x}, ${y})` };
    }
    return { transform: `scale(${value})` };
  },
  scaleZ: (value) => {
    return { transform: `scaleZ(${value})` };
  },
};
const applyPositionSticky = applyToCssPropWhenTruthy(
  "position",
  "sticky",
  "static",
);
// A sticky box is one something scrolls under, which is what
// --navi-z-index-sticky names; without it the box is a positioned element at
// z-index: auto and loses to anything the page raised — a Group member holding
// focus (2) is seen passing in front of a sticky submit bar. Like Box's own
// header/footer, the band applies always and not only while stuck: a box
// written by an app is the generic case, it cannot read its own stuck state
// (see docs/z_index.md), and dropping to auto loses to a single
// position: relative. An explicit zIndex (including zIndex="auto") wins.
const stickyZIndex = (styleContext) => {
  if (
    styleContext.styles.zIndex !== undefined ||
    styleContext.remainingProps.zIndex !== undefined
  ) {
    return null;
  }
  return { zIndex: "var(--navi-z-index-sticky)" };
};
const POSITION_PROPS = {
  // For row, selfAlignX uses auto margins for positioning
  // NOTE: Auto margins only work effectively for positioning individual items.
  // When multiple adjacent items have the same auto margin alignment (e.g., selfAlignX="end"),
  // only the first item will be positioned as expected because subsequent items
  // will be positioned relative to the previous item's margins, not the container edge.
  selfAlignX: (value, { parentBoxFlow }) => {
    const inGridFlow =
      parentBoxFlow === "grid" || parentBoxFlow === "inline-grid";
    if (inGridFlow) {
      return { justifySelf: value };
    }

    const inVerticalFlexFlow =
      parentBoxFlow === "flex-y" || parentBoxFlow === "inline-flex-y";
    if (value === "start") {
      if (inVerticalFlexFlow) {
        return { alignSelf: "start" };
      }
      return { marginRight: "auto" };
    }
    if (value === "end") {
      if (inVerticalFlexFlow) {
        return { alignSelf: "end" };
      }
      return { marginLeft: "auto" };
    }
    if (value === "center") {
      if (inVerticalFlexFlow) {
        return { alignSelf: "center" };
      }
      return { marginLeft: "auto", marginRight: "auto" };
    }
    if (inVerticalFlexFlow && value !== "stretch") {
      return { alignSelf: value };
    }
    return undefined;
  },
  selfAlignY: (value, { parentBoxFlow }) => {
    const inGridFlow =
      parentBoxFlow === "grid" || parentBoxFlow === "inline-grid";
    if (inGridFlow) {
      return { alignSelf: value };
    }

    const inHorizontalFlexFlow =
      parentBoxFlow === "flex-x" || parentBoxFlow === "inline-flex-x";
    if (value === "start") {
      if (inHorizontalFlexFlow) {
        return { alignSelf: "start" };
      }
      return { marginBottom: "auto" };
    }
    if (value === "center") {
      if (inHorizontalFlexFlow) {
        return { alignSelf: "center" };
      }
      return { marginTop: "auto", marginBottom: "auto" };
    }
    if (value === "end") {
      if (inHorizontalFlexFlow) {
        return { alignSelf: "end" };
      }
      return { marginTop: "auto" };
    }
    return undefined;
  },
  position: (value, styleContext) => {
    if (value === "sticky") {
      return { position: "sticky", ...stickyZIndex(styleContext) };
    }
    return { position: value };
  },
  absolute: applyToCssPropWhenTruthy("position", "absolute", "static"),
  relative: applyToCssPropWhenTruthy("position", "relative", "static"),
  fixed: applyToCssPropWhenTruthy("position", "fixed", "static"),
  sticky: (value, styleContext) => {
    const positionStyles = applyPositionSticky(value, styleContext);
    if (!value) {
      return positionStyles;
    }
    return { ...positionStyles, ...stickyZIndex(styleContext) };
  },
  zIndex: PASS_THROUGH,
  // Keeps the zIndex values used inside this box local to it — see
  // docs/z_index.md: a z-index that opens no stacking context competes with
  // the whole page, fixed bars included.
  isolation: PASS_THROUGH,
  order: PASS_THROUGH,
  gridColumn: PASS_THROUGH,
  gridRow: PASS_THROUGH,
  left: (value) => {
    return { left: value === true ? 0 : value };
  },
  // Allow to write <Box sticky top /> instead of <Box sticky top="0" />
  top: (value) => {
    return { top: value === true ? 0 : value };
  },
  bottom: (value) => {
    return { bottom: value === true ? 0 : value };
  },
  right: (value) => {
    return { right: value === true ? 0 : value };
  },
  inset: (v) => {
    if (v === true) {
      return { inset: 0, width: "auto", height: "auto" };
    }
    return { inset: v };
  },

  transform: PASS_THROUGH,
  translateX: (value) => {
    return { transform: `translateX(${value})` };
  },
  translateY: (value) => {
    return { transform: `translateY(${value})` };
  },
  translate: (value) => {
    if (Array.isArray(value)) {
      const [x, y] = value;
      return { transform: `translate(${x}, ${y})` };
    }
    return { transform: `translate(${stringifyStyle(value, "translateX")})` };
  },
  rotateX: (value) => {
    return { transform: `rotateX(${value})` };
  },
  rotateY: (value) => {
    return { transform: `rotateY(${value})` };
  },
  rotateZ: (value) => {
    return { transform: `rotateZ(${value})` };
  },
  rotate: (value) => {
    return { transform: `rotate(${value})` };
  },
  skewX: (value) => {
    return { transform: `skewX(${value})` };
  },
  skewY: (value) => {
    return { transform: `skewY(${value})` };
  },
  skew: (value) => {
    if (Array.isArray(value)) {
      const [x, y] = value;
      return { transform: `skew(${x}, ${y})` };
    }
    return { transform: `skew(${value})` };
  },
};
// Only the inline axis has something to truncate here, so the clip must not
// constrain the block one: `hidden` would make the element a scroll container,
// whose flex automatic minimum size is 0, and a single line inside a column
// flex container shorter than 1lh then shrinks under its own line box and gets
// cut through the glyphs. `clip` keeps the content-based minimum, so the line
// overflows visibly instead. The margin leaves room for ink drawn outside the
// advance width; it starts from the padding box, having no hidden line to hold
// back the way lineClampStyles below does.
const singleLineEllipsisStyles = () => {
  return {
    overflow: "clip",
    // The `padding-box` keyword is redundant (it is the default box) but
    // Chromium drops the declaration when a bare calc() follows the property.
    overflowClipMargin: "padding-box calc((1lh - 1em) / 2)",
    textOverflow: "ellipsis",
    overflowWrap: "normal",
  };
};
// The lines beyond the clamp are still laid out, so the clip edge decides
// whether the top of the first hidden one is visible: the padding box lets it
// show inside the block-end padding, the content box ends the element right
// after its last visible line. That box also ends the inline axis at the last
// glyph's advance width, and a script or italic face draws past it, so the
// clip is pushed back out by the half-leading: room for ink that leaves the
// advance width on every side, still above the hidden line's own em box.
// `overflow-clip-margin` has no per-axis form, hence one length for all four.
const lineClampStyles = (value) => {
  return {
    "overflow": "clip",
    "overflowClipMargin": "content-box calc((1lh - 1em) / 2)",
    "display": "-webkit-box",
    "-webkit-box-orient": "vertical",
    "-webkit-line-clamp": value,
  };
};
const TYPO_PROPS = {
  font: applyOnCSSProp("fontFamily"),
  fontFamily: PASS_THROUGH,
  fontWeight: PASS_THROUGH,
  fontStretch: PASS_THROUGH,
  fontVariantNumeric: PASS_THROUGH,
  size: applyOnCSSProp("fontSize"),
  fontSize: PASS_THROUGH,
  bold: applyToCssPropWhenTruthy("fontWeight", "bold", "normal"),
  italic: applyToCssPropWhenTruthy("fontStyle", "italic", "normal"),
  underline: applyToCssPropWhenTruthy("textDecoration", "underline", "none"),
  underlineStyle: applyOnCSSProp("textDecorationStyle"),
  underlineColor: applyOnCSSProp("textDecorationColor"),
  underlineOffset: applyOnCSSProp("textUnderlineOffset"),
  textShadow: PASS_THROUGH,
  lineHeight: PASS_THROUGH,
  color: (value) => {
    return { color: resolveColorKeyword(value) };
  },
  noWrap: applyToCssPropWhenTruthy("whiteSpace", "nowrap", "normal"),
  pre: applyToCssPropWhenTruthy("whiteSpace", "pre", "normal"),
  preWrap: applyToCssPropWhenTruthy("whiteSpace", "pre-wrap", "normal"),
  preLine: applyToCssPropWhenTruthy("whiteSpace", "pre-line", "normal"),
  userSelect: PASS_THROUGH,
  capitalize: applyToCssPropWhenTruthy("textTransform", "capitalize", "none"),
  uppercase: applyToCssPropWhenTruthy("textTransform", "uppercase", "none"),
  lowercase: applyToCssPropWhenTruthy("textTransform", "lowercase", "none"),
  letterSpacing: PASS_THROUGH,
  textWrap: PASS_THROUGH,
  overflowWrap: PASS_THROUGH,
  // How many lines before truncation, for anything that is not a `Text`.
  // On a `Text`, `maxLines` is the prop to use and it does more than this
  // mapping (block display, min-width, white-space per tag) — see
  // docs/typography.md. `lineClamp` and `overflowEllipsis` below are the raw
  // one-to-one CSS mappings, kept for an element that opts out of `Text` and
  // still wants that exact CSS; `lineClamp: 1` is NOT single-line truncation.
  maxLines: (value) => {
    if (!value) {
      return null;
    }
    if (value === 1 || value === "1") {
      return singleLineEllipsisStyles();
    }
    return lineClampStyles(value);
  },
  overflowEllipsis: (value) => {
    if (!value) {
      return null;
    }
    return singleLineEllipsisStyles();
  },
  lineClamp: (value) => {
    if (!value) {
      return null;
    }
    return lineClampStyles(value);
  },
  /* A sized inline Box (a Text with a width) is a flex row the caller did not
     ask for, where the text runs are one anonymous item sized to their content:
     text-align alone moves nothing, the item is placed by justify-content. A
     flex row asked for keeps the two apart (Picker: textAlign is the text in
     the value slot, justify-content the slots). alignX, when given, wins. */
  textAlign: (value, { flexFromSize, remainingProps }) => {
    if (
      flexFromSize &&
      value !== "justify" &&
      remainingProps.alignX === undefined &&
      remainingProps.align === undefined
    ) {
      return { textAlign: value, justifyContent: value };
    }
    return { textAlign: value };
  },
  textBox: PASS_THROUGH,
  textBoxTrim: PASS_THROUGH,
  textBoxEdge: PASS_THROUGH,
  // Bare boolean preset for the CSS "trim-both cap alphabetic" combo: trims
  // the invisible space the font adds above/below a line (down to
  // cap-height/alphabetic baseline) so text visually hugs its box — the
  // combo from MDN's own text-box example, most useful for compact things
  // like buttons/badges/labels. Use textBox/textBoxTrim/textBoxEdge
  // directly for any other combination.
  textBoxCrop: applyToCssPropWhenTruthy("textBox", "trim-both cap alphabetic"),
};
const VISUAL_PROPS = {
  outline: PASS_THROUGH,
  outlineStyle: PASS_THROUGH,
  outlineColor: PASS_THROUGH,
  outlineWidth: PASS_THROUGH,
  boxDecorationBreak: PASS_THROUGH,
  boxShadow: PASS_THROUGH,
  background: (value) => {
    return { background: resolveSurfaceKeyword(value) };
  },
  backgroundColor: (value) => {
    return { backgroundColor: resolveSurfaceKeyword(value) };
  },
  backgroundImage: PASS_THROUGH,
  backgroundSize: PASS_THROUGH,
  border: PASS_THROUGH,
  borderTop: PASS_THROUGH,
  borderLeft: PASS_THROUGH,
  borderRight: PASS_THROUGH,
  borderBottom: PASS_THROUGH,
  borderWidth: PASS_THROUGH,
  borderColor: PASS_THROUGH,
  borderStyle: PASS_THROUGH,
  borderRadius: PASS_THROUGH,
  borderTopLeftRadius: PASS_THROUGH,
  borderTopRightRadius: PASS_THROUGH,
  borderBottomLeftRadius: PASS_THROUGH,
  borderBottomRightRadius: PASS_THROUGH,
  opacity: PASS_THROUGH,
  visibility: PASS_THROUGH,
  filter: PASS_THROUGH,
  cursor: PASS_THROUGH,
  transition: PASS_THROUGH,
  overflow: PASS_THROUGH,
  overflowX: PASS_THROUGH,
  overflowY: PASS_THROUGH,
  overflowClipMargin: PASS_THROUGH,
  overscrollBehavior: PASS_THROUGH,
  overscrollBehaviorX: PASS_THROUGH,
  overscrollBehaviorY: PASS_THROUGH,
  objectFit: PASS_THROUGH,
  objectPosition: PASS_THROUGH,
  accentColor: PASS_THROUGH,
  scrollbarWidth: PASS_THROUGH,
  scrollbarGutter: PASS_THROUGH,
  scrollMarginBlock: PASS_THROUGH,
  scrollMarginInline: PASS_THROUGH,
  scrollMargin: PASS_THROUGH,
};
const CONTENT_PROPS = {
  align: applyOnTwoProps("alignX", "alignY"),
  /* The value the caller named is always written out, even when it matches
     CSS's own initial value ("start" for justify-content, "stretch" for
     align-items). Skipping it as a no-op only holds for a bare element: a
     component whose stylesheet already centers its content (Picker in its icon
     variant, for one) would keep centering, and alignX="start" would silently
     do nothing — the one case where saying it explicitly matters most. */
  alignX: (value, { boxFlow }) => {
    if (boxFlow === "flex-y" || boxFlow === "inline-flex-y") {
      return { alignItems: value };
    }
    if (
      boxFlow === "flex-x" ||
      boxFlow === "inline-flex-x" ||
      // A grid container's inline axis (its own columns) is always the X
      // axis regardless of any row/column intent — unlike flex, grid has no
      // single main axis, so justify-content here is correct independent of
      // the flex-x/flex-y distinction above. See alignY's own matching
      // grid branch for the analogous Y-axis case.
      boxFlow === "grid" ||
      boxFlow === "inline-grid"
    ) {
      return { justifyContent: value };
    }
    return { textAlign: value };
  },
  alignY: (value, { boxFlow }) => {
    if (boxFlow === "flex-y" || boxFlow === "inline-flex-y") {
      return { justifyContent: value };
    }
    if (
      boxFlow === "flex-x" ||
      boxFlow === "inline-flex-x" ||
      // A grid container's block axis is always the Y axis regardless of
      // any row/column intent (see alignX's own matching comment) —
      // align-items controls how each item aligns within its own row
      // height, same as flex-x's cross axis.
      boxFlow === "grid" ||
      boxFlow === "inline-grid"
    ) {
      return { alignItems: value };
    }
    const verticalAlignMap = {
      center: "middle",
      start: "top",
      end: "bottom",
    };
    return {
      verticalAlign: verticalAlignMap[value] || value,
    };
  },
  spacing: (value, { boxFlow }) => {
    if (isSpacingHandledByLayout(boxFlow)) {
      return {
        gap: stringifySpacingStyle(value, "gap"),
      };
    }
    return undefined;
  },
  spacingX: (value, { boxFlow }) => {
    if (boxFlow === "flex-x" || boxFlow === "inline-flex-x") {
      return {
        gap: stringifySpacingStyle(value, "gap"),
      };
    }
    if (boxFlow === "grid" || boxFlow === "inline-grid") {
      return {
        columnGap: stringifySpacingStyle(value, "columnGap"),
      };
    }
    return undefined;
  },
  spacingY: (value, { boxFlow }) => {
    if (boxFlow === "flex-y" || boxFlow === "inline-flex-y") {
      return {
        gap: stringifySpacingStyle(value, "gap"),
      };
    }
    if (boxFlow === "grid" || boxFlow === "inline-grid") {
      return {
        rowGap: stringifySpacingStyle(value, "rowGap"),
      };
    }
    return undefined;
  },
};
const LAYOUT_HANDLING_SPACING_SET = new Set([
  "flex-x",
  "flex-y",
  "inline-flex-x",
  "inline-flex-y",
  "grid",
  "inline-grid",
]);
const isSpacingHandledByLayout = (boxFlow) => {
  return LAYOUT_HANDLING_SPACING_SET.has(boxFlow);
};

const All_PROPS = {
  ...LAYOUT_PROPS,
  ...OUTER_PROPS,
  ...INNER_PROPS,
  ...DIMENSION_PROPS,
  ...POSITION_PROPS,
  ...TYPO_PROPS,
  ...VISUAL_PROPS,
  ...CONTENT_PROPS,
};
// Annotated: a bundler cannot tell `new Set(Object.keys(...))` has no effect,
// and keeps it — with every style function of the props it names — in an app
// that renders no Box. For the same reason no set below is built by spreading
// another set: that is kept even annotated.
const LAYOUT_PROP_NAME_SET = /*#__PURE__*/ new Set(Object.keys(LAYOUT_PROPS));
// const OUTER_PROP_NAME_SET = new Set(Object.keys(OUTER_PROPS));
const INNER_PROP_NAME_SET = /*#__PURE__*/ new Set(Object.keys(INNER_PROPS));
// const DIMENSION_PROP_NAME_SET = new Set(Object.keys(DIMENSION_PROPS));
// const POSITION_PROP_NAME_SET = new Set(Object.keys(POSITION_PROPS));
const TYPO_PROP_NAME_SET = /*#__PURE__*/ new Set(Object.keys(TYPO_PROPS));
const VISUAL_PROP_NAME_SET = /*#__PURE__*/ new Set(Object.keys(VISUAL_PROPS));
const CONTENT_PROP_NAME_SET = /*#__PURE__*/ new Set(Object.keys(CONTENT_PROPS));
const STYLE_PROP_NAME_SET = /*#__PURE__*/ new Set(Object.keys(All_PROPS));
const SPACING_PROP_SET = new Set([
  "borderRadius",
  "spacing",
  "spacingX",
  "spacingY",
  "margin",
  "marginLeft",
  "marginRight",
  "marginTop",
  "marginBottom",
  "marginX",
  "marginY",
  "padding",
  "paddingLeft",
  "paddingRight",
  "paddingTop",
  "paddingBottom",
  "paddingX",
  "paddingY",
]);

// Along with the layout props.
const COPIED_ON_VISUAL_CHILD_PROP_SET = new Set([
  "expand",
  "expandX",
  "expandY",
  "shrink",
  "shrinkX",
  "shrinkY",
  "align",
  "alignX",
  "alignY",
  "minWidth",
  "minHeight",
]);
export const getVisualChildStylePropStrategy = (name) => {
  if (
    LAYOUT_PROP_NAME_SET.has(name) ||
    COPIED_ON_VISUAL_CHILD_PROP_SET.has(name)
  ) {
    return "copy";
  }
  if (
    INNER_PROP_NAME_SET.has(name) ||
    VISUAL_PROP_NAME_SET.has(name) ||
    CONTENT_PROP_NAME_SET.has(name)
  ) {
    return "forward";
  }
  return null;
};

export const isStyleProp = (name) => STYLE_PROP_NAME_SET.has(name);
export const isTypoProp = (name) => TYPO_PROP_NAME_SET.has(name);

const getStringifier = (key) => {
  if (SPACING_PROP_SET.has(key)) {
    return stringifySpacingStyle;
  }
  if (TYPO_PROP_NAME_SET.has(key)) {
    return stringifyTypoStyle;
  }
  return stringifyStyle;
};
export const stringifySpacingStyle = (size, property = "padding") => {
  return normalizeStyle(SIZE_MAP[size] || size, property, "css");
};
const stringifyTypoStyle = (size, property = "fontSize") => {
  return normalizeStyle(TYPO_SIZE_MAP[size] || size, property, "css");
};
const stringifyStyle = (
  value,
  name,
  // styleContext, context
) => {
  return normalizeStyle(value, name, "css");
};
export const getHowToHandleStyleProp = (name) => {
  const getStyle = All_PROPS[name];
  if (getStyle === PASS_THROUGH) {
    return null;
  }
  return getStyle;
};
// The css value `name` would take, written in the scale that style is read in:
// "s" on a spacing style is a length, "s" on a typo style is a font size, and a
// bare number gets the unit the style expects.
export const stringifyStyleValue = (value, name, styleContext) => {
  const stringifier = getStringifier(name);
  return stringifier(value, name, styleContext);
};
export const prepareStyleValue = (existingValue, value, name, styleContext) => {
  const cssValue = stringifyStyleValue(value, name, styleContext);
  const mergedValue = mergeOneStyle(existingValue, cssValue, name, "css");
  return mergedValue;
};

const withNegativeEntries = (map) => {
  const result = { ...map };
  for (const key of Object.keys(map)) {
    result[`-${key}`] = `calc(-1 * ${map[key]})`;
  }
  return result;
};

// Unified design scale using t-shirt sizes with rem units for accessibility.
// This scale is used for spacing to create visual harmony
// and consistent proportions throughout the design system.
const SIZE_MAP = /*#__PURE__*/ withNegativeEntries({
  xxs: "var(--navi-xxs)",
  xs: "var(--navi-xs)",
  s: "var(--navi-s)",
  m: "var(--navi-m)",
  l: "var(--navi-l)",
  xl: "var(--navi-xl)",
  xxl: "var(--navi-xxl)",
});
const TYPO_SIZE_MAP = /*#__PURE__*/ withNegativeEntries({
  xxs: "var(--navi-typo-xxs)",
  xs: "var(--navi-typo-xs)",
  s: "var(--navi-typo-s)",
  m: "var(--navi-typo-m)",
  l: "var(--navi-typo-l)",
  xl: "var(--navi-typo-xl)",
  xxl: "var(--navi-typo-xxl)",
});
const sizeSpacingKeySet = /*#__PURE__*/ new Set(Object.keys(SIZE_MAP));
export const isSizeSpacingKey = (key) => {
  return sizeSpacingKeySet.has(key);
};
// Viewport-relative units, resolved to pixels here because a JS consumer (popup
// positioning) needs an actual number, not a length only CSS can evaluate.
// "vvw"/"vvh" are navi's own: the *visual* viewport, which — unlike vw/dvw —
// shrinks when the mobile virtual keyboard opens (see layout/responsive.js), so
// they are what a popup meant to stay clear of the keyboard should use.
// "appw"/"apph" are the same thing narrowed to the app's own screen: the
// visual viewport minus the app's bands (--navi-app-inset-*), so identical to
// vvw/vvh until the app declares bands. A gap meant to read as "a small margin" must use these —
// 3vvw on a 1500px window is a 45px gap around a 600px app.
// Functions rather than the signals themselves: appw/apph are not a signal to
// read but a value to compute (a signal, then a CSS var read back). Reading the
// signal inside still registers the same dependency for a caller doing this
// during a render.
const VIEWPORT_UNIT_VALUES = {
  appw: getAppWidth,
  apph: getAppHeight,
  vvw: () => visualViewportWidthSignal.value,
  vvh: () => visualViewportHeightSignal.value,
  vw: () => windowWidthSignal.value,
  vh: () => windowHeightSignal.value,
  dvw: () => windowWidthSignal.value,
  dvh: () => windowHeightSignal.value,
};
const VIEWPORT_LENGTH_REGEX =
  /^(-?\d+(?:\.\d+)?)(appw|apph|vvw|vvh|dvw|dvh|vw|vh)$/;
const resolveViewportLength = (size) => {
  if (typeof size !== "string") {
    return null;
  }
  const match = VIEWPORT_LENGTH_REGEX.exec(size);
  if (!match) {
    return null;
  }
  const [, amount, unit] = match;
  return (parseFloat(amount) / 100) * VIEWPORT_UNIT_VALUES[unit]();
};

// "3cqw"/"2cqh" — a share of the container the given element lives in, the way
// vvw/vvh are a share of the viewport. The caller passes the element, not the
// container: which box actually contains it is a question with one answer
// (getPositionedParent), and asking every caller to answer it themselves is how
// two of them end up disagreeing. Resolved here rather than left to CSS because
// a caller asking for a number (a placement, a slot) cannot wait for the
// cascade, and a container query unit means nothing to getComputedStyle.
const CONTAINER_LENGTH_REGEX = /^(-?[0-9.]+)cq([wh])$/;
const resolveContainerLength = (size, element) => {
  if (typeof size !== "string") {
    return null;
  }
  const match = CONTAINER_LENGTH_REGEX.exec(size.trim());
  if (!match) {
    return null;
  }
  const [, amount, axis] = match;
  const container = element
    ? getPositionedParent(element)
    : document.documentElement;
  const containerSize =
    axis === "w" ? container.clientWidth : container.clientHeight;
  return (parseFloat(amount) / 100) * containerSize;
};

// "s", "-m" — the spacing scale, whose tokens are ems of the font where they
// apply: a length only CSS knows, handed back as the var() it maps to, which
// nothing can place with. Read off the given element (the root when none is),
// for a caller asking for a number.
const SCALE_WORD_REGEX = /^(-?)(xxs|xs|xl|xxl|[lms])$/;
const TOKEN_LENGTH_REGEX = /^(-?[\d.]+)(px|r?em)$/;
const resolveScaleLength = (size, element = document.documentElement) => {
  if (typeof size !== "string") {
    return null;
  }
  const match = SCALE_WORD_REGEX.exec(size);
  if (!match) {
    return null;
  }
  const [, sign, word] = match;
  const computedStyle = getComputedStyle(element);
  const token = computedStyle.getPropertyValue(`--navi-${word}`).trim();
  const tokenMatch = TOKEN_LENGTH_REGEX.exec(token);
  if (!tokenMatch) {
    return null;
  }
  const [, amount, unit] = tokenMatch;
  let unitInPx = 1;
  if (unit === "em") {
    unitInPx = parseFloat(computedStyle.fontSize);
  } else if (unit === "rem") {
    unitInPx = parseFloat(getComputedStyle(document.documentElement).fontSize);
  }
  const length = parseFloat(amount) * unitInPx;
  return sign ? -length : length;
};

export const resolveSpacingSize = (size, element, property = "padding") => {
  const viewportLength = resolveViewportLength(size);
  if (viewportLength !== null) {
    return viewportLength;
  }
  const containerLength = resolveContainerLength(size, element);
  if (containerLength !== null) {
    return containerLength;
  }
  const scaleLength = resolveScaleLength(size, element);
  if (scaleLength !== null) {
    return scaleLength;
  }
  return normalizeStyle(SIZE_MAP[size] || size, property, "js", element);
};
// Whether a spacing is nothing at all, answered without resolving it. A
// viewport or container length resolves through a computed-style read, and
// asked during a render that read forces the browser to compute the style of
// a tree still being built, stylesheets still being adopted. Zero is a fact
// about the number written, whatever the unit; a scale keyword is never zero.
export const isZeroSpacingSize = (size) => {
  if (typeof size === "number") {
    return size === 0;
  }
  if (typeof size !== "string") {
    return false;
  }
  return parseFloat(size) === 0;
};
export const resolveTypoSize = (size, element, property = "fontSize") => {
  return normalizeStyle(TYPO_SIZE_MAP[size] || size, property, "js", element);
};

const COLOR_KEYWORD_MAP = {
  primary: "var(--navi-color-primary)",
  secondary: "var(--navi-color-secondary)",
  emphasis: "var(--navi-color-emphasis)",
  discrete: "var(--navi-color-discrete)",
  hint: "var(--navi-color-hint)",
};
const resolveColorKeyword = (value) => {
  return COLOR_KEYWORD_MAP[value] || value;
};

// The two planes an app paints: the paper its content sits on, and the frame
// around it (see navi_css_vars.js). Named rather than derived at each call
// site, so a top bar and a side menu are the same plane without agreeing on a
// formula.
const SURFACE_KEYWORD_MAP = {
  surface: "var(--navi-surface-color)",
  chrome: "var(--navi-chrome-color)",
};
const resolveSurfaceKeyword = (value) => {
  return SURFACE_KEYWORD_MAP[value] || value;
};
