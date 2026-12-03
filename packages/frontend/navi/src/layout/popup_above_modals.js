/**
 * A surface that stays seen and usable over whatever modal is open (Popover's
 * `aboveModals`): a toast, a snackbar. It says that something just happened,
 * and the user wants to know wherever they are.
 *
 * Drawn on top is not enough. A modal makes everything that is not its DOM
 * descendant inert, a popover shown after it included: painted above it, and
 * no press reaches it (measured in Chromium and WebKit). So the surface is
 * rendered into a box navi owns, the host, and the host goes where the topmost
 * modal is: appended to it while it is open, back where the surface is
 * declared once nothing modal is left. Taking the host out of the document
 * hides what it holds in the top layer, so whatever was shown is shown again,
 * which puts it above the modal it moved into.
 *
 * The host moves, the surface does not: Preact renders into the host through a
 * portal whose container never changes, so a move is a DOM move it never sees.
 * Nothing remounts, no entrance replays, a timer the content holds keeps
 * running. Not to be swapped for a portal into the modal itself, nor for a move
 * of a node Preact rendered: Preact remounts a portal whose container changes,
 * and its next diff puts a node it rendered back where it rendered it.
 *
 * A modal is counted when it is shown: Dialog and PopupGroup call
 * enterModalStack once their showModal() has run. Top-layer order is the order
 * things were shown in, so the last one in is the one on top.
 */

import { useLayoutEffect, useRef, useState } from "preact/hooks";

/**
 * Dispatched on each top-layer element of a host that moved, once it is shown
 * again: what the popup holding it has to redo for the layer it is now in.
 */
export const ABOVE_MODALS_MOVE_EVENT = "navi_above_modals_move";

const modalStack = [];
const hostSet = new Set();

/**
 * @param {HTMLDialogElement} modalEl - A dialog its showModal() just showed.
 * @returns {() => void} To call when it closes.
 */
export const enterModalStack = (modalEl) => {
  modalStack.push(modalEl);
  placeHosts();
  return () => {
    modalStack.splice(modalStack.indexOf(modalEl), 1);
    placeHosts();
  };
};

/**
 * The host a surface above the modals renders into, and a ref for the element
 * that stands where the surface is declared: the host goes back there when no
 * modal is open.
 *
 * @returns {[HTMLElement, { current: HTMLElement }]}
 */
export const useAboveModalsHost = () => {
  const homeRef = useRef();
  const [host] = useState(createHost);
  useLayoutEffect(() => {
    host.homeEl = homeRef.current;
    hostSet.add(host);
    placeHost(host);
    return () => {
      hostSet.delete(host);
      host.element.remove();
    };
  }, []);
  return [host.element, homeRef];
};

const createHost = () => {
  const element = document.createElement("div");
  element.className = "navi_above_modals_host";
  // It lands among a dialog's own children: see "Counting children" in
  // css_architecture.md.
  element.setAttribute("navi-out-of-flow", "");
  return { element, homeEl: null };
};

const placeHosts = () => {
  for (const host of hostSet) {
    placeHost(host);
  }
};

const placeHost = (host) => {
  const { element, homeEl } = host;
  const topModalEl = modalStack[modalStack.length - 1];
  // A modal the surface opened from inside itself is the one on top: the
  // surface is already its ancestor, and moving it would take that modal out
  // of the document.
  if (topModalEl && element.contains(topModalEl)) {
    return;
  }
  const placeEl = topModalEl || homeEl;
  if (element.parentNode === placeEl) {
    return;
  }
  // Read before the move: out of the document, a shown popover is hidden,
  // and no event says so.
  const shownEls = element.querySelectorAll(":popover-open");
  placeEl.appendChild(element);
  // In document order, the order they were shown in: a wall before its
  // popover, a popover before what it holds.
  for (const shownEl of shownEls) {
    shownEl.showPopover();
  }
  for (const shownEl of shownEls) {
    shownEl.dispatchEvent(new CustomEvent(ABOVE_MODALS_MOVE_EVENT));
  }
};
