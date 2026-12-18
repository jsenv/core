/**
 * Where a press really landed, for an element reading a gesture out of it.
 *
 * A popup is painted OVER the page and stays a DOM descendant of whatever it
 * was written in — a dialog inside the card that opens it, a callout beside the
 * button it belongs to. Its pointer and key events therefore bubble through
 * boxes it covers, and a box reading a gesture off one of them answers for
 * something nobody aimed at it: a finger held in a sheet opening the card
 * underneath the sheet, an arrow pressed in a sheet walking the slides behind it.
 *
 * The same list, read for the same reason, as the drag sources in @jsenv/dom
 * (see DRAG_IGNORED_SELECTOR in drag_to.js) and as the selection rule in
 * interaction_press.js: a layer over the element (`[popover]`, `dialog`), and
 * something saying its press is its own business (`data-drag-ignore`, which is
 * what a popup outside the top layer says for itself).
 */

// An idle PopupGroup is a closed <dialog> that is part of the page, not a layer
// over it (see popup_group.jsx).
const LAYER_OVER_SELECTOR =
  "[data-drag-ignore],[popover],dialog:not([navi-popup-group]:not(:modal))";

/**
 * The nearest word wins: a layer INSIDE the element takes the press away from
 * it, one AROUND it does not — an element that IS the dialog, or that sits in
 * one, goes on answering its own presses.
 *
 * @param {EventTarget} target Where the event says the press landed.
 * @param {Element} element The element reading a gesture out of that press.
 * @returns {boolean}
 */
export const isPressOnLayerOver = (target, element) => {
  if (!target || typeof target.closest !== "function") {
    return false;
  }
  const layer = target.closest(LAYER_OVER_SELECTOR);
  return Boolean(layer) && !layer.contains(element);
};

/*
 * The other way a press lands somewhere else than where the event says: a
 * control photographed by a route transition is deaf to the pointer, and a
 * finger on it lands on the document root (see transition_press.js). The
 * gestures declared on such a control, and around it, are read from the press
 * when navi hands it over — and only they: nothing is dispatched, so no other
 * listener hears a press the control never had.
 *
 * Each element reading gestures out of its presses says how here, for as long
 * as it reads them.
 */
const pressReaderByElement = new WeakMap();

/**
 * @param {Element} element
 * @param {(pointerDownEvent: PointerEvent) => void} readPress What the
 *   element's own pointerdown listener does.
 * @returns {() => void} Stops reading.
 */
export const registerPressReader = (element, readPress) => {
  pressReaderByElement.set(element, readPress);
  return () => {
    if (pressReaderByElement.get(element) === readPress) {
      pressReaderByElement.delete(element);
    }
  };
};

/**
 * The readers a press on `element` reaches, nearest first: the order a
 * pointerdown bubbles in, which is the order the gestures arbitrate in.
 *
 * @param {Element} element
 * @returns {Array<{element: Element, readPress: (pointerDownEvent: PointerEvent) => void}>}
 */
export const findPressReaders = (element) => {
  const readers = [];
  let node = element;
  while (node) {
    const readPress = pressReaderByElement.get(node);
    if (readPress) {
      readers.push({ element: node, readPress });
    }
    node = node.parentElement;
  }
  return readers;
};
