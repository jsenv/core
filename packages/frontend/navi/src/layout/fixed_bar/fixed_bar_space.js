/**
 * How much room the fixed bars take on each edge, published for the safe area
 * to add up (see layout/safe_area.js — it declares the four variables written
 * here, and what reads them reads the sum, never these).
 *
 * Measured rather than declared: a bar's size comes from a prop, a theme
 * variable, its own content or the device's notch, and only the used value
 * knows all four.
 *
 * Written once per task, after every bar has measured. The variable resizes
 * an ancestor of the bars — the scroll container takes its padding from it —
 * so a write landing between two measurements turns the second one into a
 * style recalc and a layout of the whole page. Sizes are queued, and the queue
 * lands in a microtask: still before the browser paints, so the content is
 * never seen under a bar, and after every read of the commit that queued them.
 */

import { createPubSub } from "@jsenv/dom";

// Several bars can share an edge — during a page transition the outgoing and
// the incoming one are both mounted. They are all pinned to that same edge, so
// they overlap: the room to give back is the largest of them, not their sum,
// and one leaving must leave the others' room in place.
const sizeMapByArea = new Map();
// What is currently on <html> for each area (absent = the variable is not set).
// Writing the value that is already there would invalidate layout for nothing,
// and several bars sharing an edge means most calls compute the same largest
// size again — the ones for the smaller bars, and the second half of a page
// transition.
const writtenValueByArea = new Map();
// Sizes said and not yet written. A bar saying its size twice before the write
// keeps the last word.
const pendingSizeMapByArea = new Map();
let flushMicrotaskQueued = false;
// Bars a ResizeObserver saw change, to measure at the start of the next frame.
const pendingMeasureMap = new Map();
let measureFrame = null;

// The safe area moves with these writes and no resize comes with them: what is
// placed in it (a Popover with container="safe-area") is told here.
const [publishFixedBarSpaceChange, subscribeFixedBarSpaceChange] =
  createPubSub();
export const onFixedBarSpaceChange = subscribeFixedBarSpaceChange;

// A size a render produced: a prop, the children or a theme variable changed
// the bar, and the room it takes is given back before that commit is painted.
/**
 * @param {"top"|"bottom"|"left"|"right"} area
 * @param {Element} barElement - Which bar this size belongs to.
 * @param {number|null} size - In px; `null` gives that bar's room back to the
 *   content.
 */
export const setFixedBarSpace = (area, barElement, size) => {
  // The render's word on that bar is the last one: a bar it gave back (null)
  // is not measured back in by a frame that comes after.
  pendingMeasureMap.delete(barElement);
  queueSize(area, barElement, size);
  if (flushMicrotaskQueued) {
    return;
  }
  flushMicrotaskQueued = true;
  queueMicrotask(() => {
    flushMicrotaskQueued = false;
    flushPendingSizes();
  });
};

// The sizes queued so far, written without waiting for the end of the task. The
// variable is on <html>: writing it restyles every element the document shows.
// For whoever knows a moment where that is next to nothing: a page being left
// just hidden, the page arriving in the document and not measured yet (see
// hideLeavingPage in route.jsx). Written after the page arriving has measured
// itself, all of it is styled twice.
export const writeFixedBarSpaceNow = () => {
  if (flushMicrotaskQueued) {
    flushPendingSizes();
  }
};

// A size nothing asked for: a ResizeObserver saw the bar change. Mutating
// layout from inside its callback is what makes the browser report
// "ResizeObserver loop completed with undelivered notifications", so the write
// waits for the next frame. Written with the size the observer saw, the room
// would stay a frame behind a bar in motion (a finger pulling what it holds, a
// transition). So the bar is measured again there, before that frame's layout,
// with the frame's own step in it: the page keeps in step with the bar from
// the second frame of a movement on.
/**
 * @param {"top"|"bottom"|"left"|"right"} area
 * @param {Element} barElement - Which bar this size belongs to.
 * @param {() => number} measure - The bar's size in px, read when the frame
 *   comes.
 */
export const requestFixedBarSpace = (area, barElement, measure) => {
  pendingMeasureMap.set(barElement, { area, measure });
  if (measureFrame !== null) {
    return;
  }
  measureFrame = requestAnimationFrame(() => {
    measureFrame = null;
    // Every bar is read before anything is written: one layout for the reads,
    // over what the frame changed so far, and not one per bar.
    for (const [pendingBarElement, pending] of pendingMeasureMap) {
      queueSize(pending.area, pendingBarElement, pending.measure());
    }
    pendingMeasureMap.clear();
    flushPendingSizes();
  });
};

const queueSize = (area, barElement, size) => {
  let pendingSizeMap = pendingSizeMapByArea.get(area);
  if (!pendingSizeMap) {
    pendingSizeMap = new Map();
    pendingSizeMapByArea.set(area, pendingSizeMap);
  }
  pendingSizeMap.set(barElement, size);
};

const flushPendingSizes = () => {
  let written = false;
  for (const [area, pendingSizeMap] of pendingSizeMapByArea) {
    for (const [barElement, size] of pendingSizeMap) {
      storeSize(area, barElement, size);
    }
    if (writeSpace(area)) {
      written = true;
    }
  }
  pendingSizeMapByArea.clear();
  if (written) {
    publishFixedBarSpaceChange();
  }
};

const storeSize = (area, barElement, size) => {
  let sizeMap = sizeMapByArea.get(area);
  if (!sizeMap) {
    sizeMap = new Map();
    sizeMapByArea.set(area, sizeMap);
  }
  if (size === null) {
    sizeMap.delete(barElement);
  } else {
    sizeMap.set(barElement, size);
  }
};

const writeSpace = (area) => {
  const sizeMap = sizeMapByArea.get(area);
  let largestSize = 0;
  for (const barSize of sizeMap.values()) {
    if (barSize > largestSize) {
      largestSize = barSize;
    }
  }
  const property = `--navi-fixed-bar-space-${area}`;
  const { style } = document.documentElement;
  if (sizeMap.size === 0) {
    if (!writtenValueByArea.has(area)) {
      return false;
    }
    writtenValueByArea.delete(area);
    style.removeProperty(property);
    return true;
  }
  const value = `${largestSize}px`;
  if (writtenValueByArea.get(area) === value) {
    return false;
  }
  writtenValueByArea.set(area, value);
  style.setProperty(property, value);
  return true;
};
