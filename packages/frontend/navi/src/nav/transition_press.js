/**
 * The press that lands on a control the movement turned into a picture.
 *
 * A captured element is dead in both senses: it stops being painted where it
 * stands, and nothing hit-tests to it — the press falls through to the nearest
 * ancestor still being painted, whatever the pseudo-elements are told about
 * pointer events. For the pages that is the whole point: both are pictures of
 * somewhere the reader is no longer, or not yet.
 *
 * For the DOOR it is not. A page reached from the furniture — a gear in a top
 * bar, a "+" in a tab bar — is opened and closed by the same control, and that
 * control is standing exactly where its picture is drawn: the bar the two
 * states share is one group the browser holds still. So a press on it during
 * those few hundred milliseconds is aimed at what the reader can see, and
 * swallowing it makes the toggle feel stuck at the very moment it is being used
 * as one — press to open, press again to close.
 *
 * A control therefore may ask to keep answering, and while a route transition
 * plays the press is caught at the document and handed to it when it fell
 * inside its rectangle — which is where the hand thinks it pressed.
 *
 * Asked for, and then decided for each movement: the application says the
 * control may keep answering, navi says whether it stands where it is drawn
 * THIS time (pressLandsOnFurniture, transition_furniture.js). The same bar is
 * the frame for one pair of states and travels with its page for another, and a
 * control travelling has a rectangle where it WILL be, not where it is seen: a
 * press handed to it fires something the reader never aimed at — worse than the
 * press being lost. So is a press on a control a popup's picture stands over,
 * or one an open modal holds out of reach at rest: the press goes nowhere
 * rather than somewhere the reader did not aim. A control inside the area is
 * never furniture, and is warned about below.
 *
 * The click is re-aimed, not the pointer stream that leads to it: what has to
 * survive is the press meaning what it meant, and the press feedback is lost
 * anyway — the control is a picture, so nothing it paints for its own `:active`
 * state reaches the screen. Nothing is dispatched on the control: a pointerdown
 * sent there would reach every listener it has, the button's pressed look and
 * the application's own, each hearing a press the control never had.
 *
 * Except the gestures navi itself declared on the control or around it — a
 * swipe along the bar, a hold on one of its entries. A swipe is not a click
 * that comes late: it reads the whole stroke from the pointerdown, and a bar
 * swiped again while the movement of its last swipe finishes is the very case
 * where the hand is already moving. Those gestures are handed the press itself
 * (findPressReaders, press_target.js), read as landing on the control: the
 * same pointer, whose moves and lift they follow at the window as they do at
 * rest. And the finger keeps its stroke. It landed on the root, whose
 * touch-action lets the browser pan, and the browser takes a touch it may pan
 * a few pixels in: the pointer cancelled, the gesture dead. So the moves of
 * that one touch are refused at the root, by a listener put down when the
 * movement starts, since whether a touchmove can be refused is settled when
 * the touch begins (the same reach as letCopyBeCaught in @jsenv/dom). Not a
 * touch-action on the root: changed there, it restyles every element of the
 * page.
 */

import { findPressReaders } from "../control/interaction/press_target.js";
import { warnOnce } from "../utils/warn_once.js";
import { pressLandsOnFurniture } from "./transition_furniture.js";

// Worn by a control that keeps answering while the pages move. Written by
// <Link pressableDuringRouteTransition> / <Button pressableDuringRouteTransition>,
// and by hand on anything else — this module owns the name and does the reading.
export const PRESSABLE_ATTRIBUTE = "data-navi-route-transition-pressable";
const PRESSABLE_SELECTOR = `[${PRESSABLE_ATTRIBUTE}]`;
// What the pages live in, named here only to say so in a warning
// (route_transition.jsx owns it).
const AREA_ATTRIBUTE = "data-navi-route-transition-area";

let pressOwner = null;
// The finger whose press was handed to the gestures of a control, from its
// pointerdown to its lift: it may outlive the movement it landed in.
let touchHandedOver = null;
let refusingPan = false;

export const holdTransitionPress = (owner, areaElement) => {
  pressOwner = owner;
  // Adding the same listener twice is a no-op, so a movement taking over from
  // another needs nothing but the new owner.
  document.addEventListener("click", onDocumentClick, true);
  document.addEventListener("pointerdown", onDocumentPointerDown, true);
  // Only where there is a control to hand a touch to: the listener sends every
  // touch of the movement through the main thread before the browser may pan.
  if (document.querySelector(PRESSABLE_SELECTOR)) {
    refusePan();
  }
  if (import.meta.dev) {
    warnAboutPressablesThatMove(areaElement);
  }
};

export const releaseTransitionPress = (owner) => {
  if (owner !== pressOwner) {
    return;
  }
  pressOwner = null;
  document.removeEventListener("click", onDocumentClick, true);
  document.removeEventListener("pointerdown", onDocumentPointerDown, true);
  if (touchHandedOver === null) {
    stopRefusingPan();
  }
};

const onDocumentClick = (clickEvent) => {
  // A click of our own making, or one an application dispatched by hand: both
  // are already aimed, and re-aiming them by coordinates that mean nothing
  // (0, 0 for a synthetic click) would fire whatever sits in the corner.
  if (!clickEvent.isTrusted) {
    return;
  }
  const pressable = findPressableAimedAt(clickEvent);
  if (!pressable) {
    return;
  }
  // The document is not where this press was going. Stopped here so the
  // application sees ONE click, on the control it was aimed at, rather than
  // two: this one falling through and the one below.
  clickEvent.stopPropagation();
  const ClickEventConstructor = clickEvent.constructor;
  pressable.dispatchEvent(
    new ClickEventConstructor(clickEvent.type, clickEvent),
  );
};

// The press the gestures of a control read (see the top of this file). Its
// click, if it stays a tap, is re-aimed above like any other.
const onDocumentPointerDown = (pointerDownEvent) => {
  if (!pointerDownEvent.isTrusted || pointerDownEvent.button !== 0) {
    return;
  }
  const pressable = findPressableAimedAt(pointerDownEvent);
  if (!pressable) {
    return;
  }
  const { target, pointerId, pointerType } = pointerDownEvent;
  const readers = [];
  for (const reader of findPressReaders(pressable)) {
    // Around the root itself, the press reached it on its own.
    if (!reader.element.contains(target)) {
      readers.push(reader);
    }
  }
  if (readers.length === 0) {
    // Nothing reads a gesture there: the press can only be a tap.
    return;
  }
  if (pointerType === "touch") {
    // What the browser gives a finger at rest: a capture by what it landed on,
    // which the hold tells apart from one a gesture takes (see waitForPressHeld
    // in @jsenv/dom). Left on the root, it reads as the press taken away.
    pressable.setPointerCapture(pointerId);
    handTouchOver(pointerId);
  }
  const press = pressLandingOn(pointerDownEvent, pressable);
  for (const { readPress } of readers) {
    readPress(press);
  }
};

const findPressableAimedAt = ({ target, clientX, clientY }) => {
  const pressables = document.querySelectorAll(PRESSABLE_SELECTOR);
  if (pressables.length === 0) {
    return null;
  }
  for (const pressable of pressables) {
    if (pressable.contains(target)) {
      // It got there on its own: nothing has been photographed yet, or the
      // control is not part of what was.
      return null;
    }
  }
  for (const pressable of pressables) {
    const { left, right, top, bottom } = pressable.getBoundingClientRect();
    if (
      clientX < left ||
      clientX > right ||
      clientY < top ||
      clientY > bottom
    ) {
      continue;
    }
    if (
      !pressLandsOnFurniture(pressable, clientX, clientY) ||
      isOutOfReach(pressable)
    ) {
      // Under the finger in the layout, not where the reader sees it: what is
      // drawn there is something else, and the press is not this control's.
      continue;
    }
    return pressable;
  }
  return null;
};

// The press as the control would have had it at rest: the same event, the
// same pointer, landing on the control rather than on the root. Read through,
// never dispatched; what is called on it runs on the event itself.
const pressLandingOn = (pointerDownEvent, element) =>
  new Proxy(pointerDownEvent, {
    get: (event, key) => {
      if (key === "target") {
        return element;
      }
      const value = Reflect.get(event, key, event);
      return typeof value === "function" ? value.bind(event) : value;
    },
  });

const handTouchOver = (pointerId) => {
  touchHandedOver = pointerId;
  const onTouchOver = (pointerEvent) => {
    if (pointerEvent.pointerId !== pointerId) {
      return;
    }
    window.removeEventListener("pointerup", onTouchOver, true);
    window.removeEventListener("pointercancel", onTouchOver, true);
    if (touchHandedOver === pointerId) {
      touchHandedOver = null;
    }
    if (!pressOwner && touchHandedOver === null) {
      stopRefusingPan();
    }
  };
  window.addEventListener("pointerup", onTouchOver, true);
  window.addEventListener("pointercancel", onTouchOver, true);
};

// On the root and in capture, so nothing below stops it on its way; a press
// anywhere else keeps its pan, and two fingers still zoom.
const refusePanOfTouchHandedOver = (touchMoveEvent) => {
  if (
    touchHandedOver !== null &&
    touchMoveEvent.touches.length === 1 &&
    touchMoveEvent.cancelable
  ) {
    touchMoveEvent.preventDefault();
  }
};
const refusePan = () => {
  if (refusingPan) {
    return;
  }
  refusingPan = true;
  document.documentElement.addEventListener(
    "touchmove",
    refusePanOfTouchHandedOver,
    { passive: false, capture: true },
  );
};
const stopRefusingPan = () => {
  if (!refusingPan) {
    return;
  }
  refusingPan = false;
  document.documentElement.removeEventListener(
    "touchmove",
    refusePanOfTouchHandedOver,
    { capture: true },
  );
};

// What the pointer could not reach at rest either: inert, or outside an open
// modal. A press dispatched by hand goes through both, so they are asked here.
const isOutOfReach = (element) => {
  if (element.closest("[inert]")) {
    return true;
  }
  const modals = document.querySelectorAll(":modal");
  if (modals.length === 0) {
    return false;
  }
  for (const modal of modals) {
    if (modal.contains(element)) {
      return false;
    }
  }
  return true;
};

// Said once per kind (warnOnce): a control asking for this is one fact about
// the application, and repeating it every time the reader moves would bury it.
const warnAboutPressablesThatMove = (areaElement) => {
  const pressables = document.querySelectorAll(PRESSABLE_SELECTOR);
  if (pressables.length === 0) {
    return;
  }
  if (!areaElement) {
    warnOnce(
      "no-area",
      `A control asks to stay pressable during a route transition, but the movement plays on the whole document — so there is nothing standing still for it to be: every element is inside the one picture that travels, and its rectangle says where it will BE rather than where it is drawn. Wrap the pages in <RouteTransitionArea> so the movement plays on them and the furniture around them keeps its place.`,
    );
    return;
  }
  for (const pressable of pressables) {
    if (!areaElement.contains(pressable)) {
      continue;
    }
    warnOnce(
      "inside-area",
      `A control asking to stay pressable during a route transition stands inside the pages (the element marked ${AREA_ATTRIBUTE}), and the pages are what moves: its rectangle says where it will BE, not where it is drawn, so a press aimed at what is on screen would be handed to whatever ends up under the finger. Only the furniture around the pages stands still for the length of a movement.`,
    );
    return;
  }
};
