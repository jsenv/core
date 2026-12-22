/**
 * The box whose scroll is a BottomSheet's own. The sheet scrolls what it holds,
 * unless a body does it in its place: a `BottomSheet.Body` however deep it
 * stands (one per slide of a SlideContainer), or a `<Box body>` right in the
 * sheet, the role any scrolling Box gives its content (see box.jsx). Any other
 * box that scrolls in a sheet is a part of its content.
 *
 * A body has no open state of its own: it is open or closed with its sheet.
 * Not repeated on it as an aria-expanded: a command sent from inside looks for
 * the closest one, and would stop at the body.
 *
 * Read by the sheet, for what it does to its scroll, and by List, for the box
 * that scrolls it.
 */

const SHEET_SELECTOR = ".navi_bottom_sheet";
const BODY_SELECTOR =
  ".navi_bottom_sheet_body, .navi_bottom_sheet[data-scrollable] > [data-body]";

// The body `element` is in, itself included, or null.
export const closestBottomSheetBody = (element, sheetEl) => {
  const bodyEl = element.closest(BODY_SELECTOR);
  return bodyEl && sheetEl.contains(bodyEl) ? bodyEl : null;
};

export const getBottomSheetBodies = (sheetEl) => {
  return sheetEl.querySelectorAll(BODY_SELECTOR);
};

// The sheet `element` is a body of, or null when it is no such body.
export const getSheetOfBody = (element) => {
  return element.matches(BODY_SELECTOR)
    ? element.closest(SHEET_SELECTOR)
    : null;
};

// Whether the sheet around `element`, collapsed, has its boxes scroll nothing
// for the frame they need to be ready for a finger (see letGoOfScroll in
// bottom_sheet.jsx). Their overflow says nothing of them meanwhile.
export const isInSheetLettingGoOfScroll = (element) => {
  return Boolean(
    element.closest(
      `${SHEET_SELECTOR}[data-collapsed][data-letting-go-of-scroll]`,
    ),
  );
};
