import { getStyle } from "../../style/dom_styles.js";
import { isDocumentElement } from "../../utils.js";

// `hidden` and `clip` both cut the content off and are two different things
// here, which is what `includeHidden` is about:
// - `hidden` IS a scroll container. Nothing scrolls it by hand, but keyboard
//   arrows and scrollTop/scrollLeft do, so whoever cares where an element can
//   be brought into view has to count it.
// - `clip` is not one. It clips and stops there: it has no scroll box at all,
//   and scrollTop/scrollLeft on it read back 0 whatever they are set to. That
//   is the whole reason a layout reaches for it (see navi's
//   docs/safe_area.md#a-document-wider-than-the-screen), so it is never
//   included, whatever the caller asks for.
// `visible` is the other non-scrolling value, and the only one on which the
// content still reaches the ancestors.
export const isScrollable = (element, { includeHidden } = {}) => {
  if (overflowGoesToViewport(element)) {
    return false;
  }
  if (canHaveVerticalScroll(element, { includeHidden })) {
    return true;
  }
  if (canHaveHorizontalScroll(element, { includeHidden })) {
    return true;
  }
  return false;
};

// Whether this element is what scrolls on that axis: it says it may (overflow)
// and it has somewhere to go (it overflows). Both are needed — an "auto" box
// whose content fits scrolls nothing, and `overflow-x: auto` alone makes the
// COMPUTED overflow-y auto too (CSS does not let one axis stay visible next to
// a scrolling one), so a box scrolling sideways declares a vertical scroll it
// will never do.
export const canScroll = (element, axis) => {
  if (!element || element.nodeType !== 1) {
    return false;
  }
  if (overflowGoesToViewport(element)) {
    return false;
  }
  const style = getComputedStyle(element);
  const overflow = axis === "x" ? style.overflowX : style.overflowY;
  if (overflow !== "auto" && overflow !== "scroll") {
    return false;
  }
  const scrollSize = axis === "x" ? element.scrollWidth : element.scrollHeight;
  const clientSize = axis === "x" ? element.clientWidth : element.clientHeight;
  // A pixel of slack: subpixel content rounds scrollSize up on boxes that have
  // nowhere to scroll to.
  return scrollSize - clientSize > 1;
};

/**
 * Where a scroller stands on `axis`, counted from the top (y) or the left (x)
 * of its range: `{ position, range }`, `position` between 0 and `range`.
 * scrollTop/scrollLeft count from the scroll origin instead, which is on the
 * right of a right-to-left box, at the bottom of a `column-reverse` column (a
 * log resting on its newest item): from there they read 0, then negative. Any
 * question about the room left one way or the other goes through this reading.
 */
export const readScrollFromTopLeft = (element, axis) => {
  const range =
    axis === "y"
      ? element.scrollHeight - element.clientHeight
      : element.scrollWidth - element.clientWidth;
  const position = axis === "y" ? element.scrollTop : element.scrollLeft;
  if (isScrollOriginAtTheEnd(getComputedStyle(element), axis)) {
    return { position: range + position, range };
  }
  return { position, range };
};
const isScrollOriginAtTheEnd = (
  { writingMode, direction, display, flexDirection, flexWrap },
  axis,
) => {
  const vertical =
    writingMode.startsWith("vertical") || writingMode.startsWith("sideways");
  let atTheEnd;
  if (!vertical) {
    atTheEnd = axis === "x" && direction === "rtl";
  } else if (axis === "x") {
    // Lines stacked from the right.
    atTheEnd = writingMode.endsWith("-rl");
  } else {
    // sideways-lr runs its text bottom to top.
    atTheEnd =
      writingMode === "sideways-lr" ? direction !== "rtl" : direction === "rtl";
  }
  // A reversed flex container starts at the other end of that axis: its main
  // axis for a reversed direction, its cross axis for wrap-reverse.
  if (display === "flex" || display === "inline-flex") {
    const inlineAxis = vertical ? "y" : "x";
    const blockAxis = vertical ? "x" : "y";
    const mainAxis = flexDirection.startsWith("row") ? inlineAxis : blockAxis;
    const reversed =
      axis === mainAxis
        ? flexDirection.endsWith("-reverse")
        : flexWrap === "wrap-reverse";
    if (reversed) {
      atTheEnd = !atTheEnd;
    }
  }
  return atTheEnd;
};

/**
 * Whether `element` is a <body> whose overflow belongs to the viewport: when
 * the root leaves its own overflow visible, the body's values are the
 * viewport's (CSS overflow propagation), and body itself neither scrolls nor
 * clips, whatever its computed overflow reads — `body { overflow-x: hidden }`
 * computes overflow-y to auto there. The viewport scrolls, through the
 * scrolling element.
 */
export const overflowGoesToViewport = (element) => {
  const { ownerDocument } = element;
  if (element !== ownerDocument.body) {
    return false;
  }
  const rootStyle = getComputedStyle(ownerDocument.documentElement);
  return rootStyle.overflowX === "visible" && rootStyle.overflowY === "visible";
};

// The viewport is the scroll container nothing declares: `overflow` computes to
// `visible` on the document element even while the page scrolls, so it is read
// from the size it has to go through — and from what a page locks itself with
// while something is open in front of it.
export const pageScrolls = (document, axis) => {
  const { documentElement, body, defaultView } = document;
  if (!documentElement || !defaultView) {
    return false;
  }
  for (const node of [documentElement, body]) {
    if (!node) {
      continue;
    }
    const style = defaultView.getComputedStyle(node);
    const overflow = axis === "x" ? style.overflowX : style.overflowY;
    if (overflow === "hidden" || overflow === "clip") {
      return false;
    }
  }
  const scroller = getScrollingElement(document) || documentElement;
  const scrollSize =
    axis === "x" ? scroller.scrollWidth : scroller.scrollHeight;
  const clientSize =
    axis === "x" ? scroller.clientWidth : scroller.clientHeight;
  return scrollSize - clientSize > 1;
};

const canHaveVerticalScroll = (element, { includeHidden }) => {
  const verticalOverflow = getStyle(element, "overflow-y");
  if (verticalOverflow === "visible") {
    // browser returns "visible" on documentElement even if it is scrollable
    if (isDocumentElement(element)) {
      return true;
    }
    return false;
  }
  if (verticalOverflow === "clip") {
    return false;
  }
  if (verticalOverflow === "hidden") {
    return includeHidden;
  }
  const overflow = getStyle(element, "overflow");
  if (overflow === "visible") {
    // browser returns "visible" on documentElement even if it is scrollable
    if (isDocumentElement(element)) {
      return true;
    }
    return false;
  }
  if (overflow === "clip") {
    return false;
  }
  if (overflow === "hidden") {
    return includeHidden;
  }
  return true; // "auto", "scroll"
};
const canHaveHorizontalScroll = (element, { includeHidden }) => {
  const horizontalOverflow = getStyle(element, "overflow-x");
  if (horizontalOverflow === "visible") {
    // browser returns "visible" on documentElement even if it is scrollable
    if (isDocumentElement(element)) {
      return true;
    }
    return false;
  }
  if (horizontalOverflow === "clip") {
    return false;
  }
  if (horizontalOverflow === "hidden") {
    return includeHidden;
  }
  const overflow = getStyle(element, "overflow");
  if (overflow === "visible") {
    if (isDocumentElement(element)) {
      // browser returns "visible" on documentElement even if it is scrollable
      return true;
    }
    return false;
  }
  if (overflow === "clip") {
    return false;
  }
  if (overflow === "hidden") {
    return includeHidden;
  }
  return true; // "auto", "scroll"
};

export const getScrollingElement = (document) => {
  const { scrollingElement } = document;
  if (scrollingElement) {
    return scrollingElement;
  }

  if (isCompliant(document)) {
    return document.documentElement;
  }

  const body = document.body;
  const isFrameset = body && !/body/i.test(body.tagName);
  const possiblyScrollingElement = isFrameset ? getNextBodyElement(body) : body;

  // If `body` is itself scrollable, it is not the `scrollingElement`.
  return possiblyScrollingElement && bodyIsScrollable(possiblyScrollingElement)
    ? null
    : possiblyScrollingElement;
};

const isHidden = (element) => {
  const display = getStyle(element, "display");
  if (display === "none") {
    return false;
  }

  if (
    display === "table-row" ||
    display === "table-group" ||
    display === "table-column"
  ) {
    return getStyle(element, "visibility") !== "collapsed";
  }

  return true;
};
const isCompliant = (document) => {
  // Note: document.compatMode can be toggle at runtime by document.write
  const isStandardsMode = /^CSS1/.test(document.compatMode);
  if (isStandardsMode) {
    return testScrollCompliance(document);
  }
  return false;
};
const testScrollCompliance = (document) => {
  const iframe = document.createElement("iframe");
  iframe.style.height = "1px";
  const parentNode = document.body || document.documentElement || document;
  parentNode.appendChild(iframe);
  const iframeDocument = iframe.contentWindow.document;
  iframeDocument.write('<!DOCTYPE html><div style="height:9999em">x</div>');
  iframeDocument.close();
  const scrollComplianceResult =
    iframeDocument.documentElement.scrollHeight >
    iframeDocument.body.scrollHeight;
  iframe.parentNode.removeChild(iframe);
  return scrollComplianceResult;
};
const getNextBodyElement = (frameset) => {
  // We use this function to be correct per spec in case `document.body` is
  // a `frameset` but there exists a later `body`. Since `document.body` is
  // a `frameset`, we know the root is an `html`, and there was no `body`
  // before the `frameset`, so we just need to look at siblings after the
  // `frameset`.
  let current = frameset;
  while ((current = current.nextSibling)) {
    if (current.nodeType === 1 && isBodyElement(current)) {
      return current;
    }
  }
  return null;
};
const isBodyElement = (element) => element.ownerDocument.body === element;
const bodyIsScrollable = (body) => {
  // a body element is scrollable if body and html are scrollable and rendered
  if (!isScrollable(body)) {
    return false;
  }
  if (isHidden(body)) {
    return false;
  }

  const documentElement = body.ownerDocument.documentElement;
  if (!isScrollable(documentElement)) {
    return false;
  }
  if (isHidden(documentElement)) {
    return false;
  }

  return true;
};
