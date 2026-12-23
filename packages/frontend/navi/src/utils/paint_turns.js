import { afterPaint } from "./after_paint.js";

// One queue for the whole page: two lists filling at once would each add their
// step to the same frame.
const waitingSet = new Set();
let cancelNextTurn = null;

/**
 * Calls back after a paint, one caller per paint, first asked first served. For
 * work nobody waits for, cut in steps: what the user does is answered between
 * two of them. A caller with more to do asks again.
 *
 * @param {() => void} callback - Asked twice before its turn, it is called once.
 * @returns {() => void} cancel
 */
export const askPaintTurn = (callback) => {
  waitingSet.add(callback);
  scheduleNextTurn();
  return () => {
    waitingSet.delete(callback);
    if (waitingSet.size === 0 && cancelNextTurn) {
      cancelNextTurn();
      cancelNextTurn = null;
    }
  };
};

const scheduleNextTurn = () => {
  if (cancelNextTurn || waitingSet.size === 0) {
    return;
  }
  cancelNextTurn = afterPaint(() => {
    cancelNextTurn = null;
    const [callback] = waitingSet;
    waitingSet.delete(callback);
    try {
      callback();
    } finally {
      scheduleNextTurn();
    }
  });
};
