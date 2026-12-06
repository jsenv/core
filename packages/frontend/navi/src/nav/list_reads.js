/**
 * The lists reading their items from a source (`<List.Items itemsAction>`),
 * each saying whether it is reading and whether it is on screen. The page is
 * not at rest while a list on screen reads (whenPageAtRest): a page reads
 * through its lists as much as through its route actions, and a range reader is
 * not an action (see resource_range_reader.js).
 *
 * Reading starts as soon as the list draws a window, before anything is sent:
 * what it asks for that window is decided a moment later, and is often nothing.
 * A list deciding not to ask sends nothing and changes no state, so without
 * this, "it asked nothing" could not be told from "it has not asked yet".
 *
 * Apart from the lists so that whatever waits for the page to be at rest reads it
 * without bringing them along.
 */

import { signal } from "@preact/signals";

export const listReadsSignal = signal(new Set());

/**
 * @param {{
 *   readingSignal: import("@preact/signals").ReadonlySignal<boolean>,
 *   isOnScreen: () => boolean,
 * }} listRead
 * @returns {() => void} the list stopped reading for good: it left, or a
 *   Suspense boundary parked it.
 */
export const addListRead = (listRead) => {
  const listReads = new Set(listReadsSignal.peek());
  listReads.add(listRead);
  listReadsSignal.value = listReads;
  return () => {
    const listReadsAfter = new Set(listReadsSignal.peek());
    listReadsAfter.delete(listRead);
    listReadsSignal.value = listReadsAfter;
  };
};
