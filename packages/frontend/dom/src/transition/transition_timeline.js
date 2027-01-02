/**
 * What ticks the running transitions: one loop for the visual ones, one for the
 * others, each running only while something is registered on it.
 *
 * A loop left running for nothing is not free: a main frame asked for at every
 * frame restyles whatever CSS animation plays in the page, including those the
 * compositor would have played alone.
 */

const createTimeline = ({ requestTick, cancelTick, readTickTime }) => {
  const callbackSet = new Set();
  let tickRequest = null;
  // Requesting a tick is not enough for the tick time to be right: it has to
  // have come.
  let isTicking = false;

  const tick = () => {
    tickRequest = null;
    isTicking = true;
    for (const callback of callbackSet) {
      callback();
    }
    // A callback registered during the tick may have requested the next one.
    if (callbackSet.size && tickRequest === null) {
      tickRequest = requestTick(tick);
    }
  };

  return {
    add: (callback) => {
      callbackSet.add(callback);
      if (tickRequest === null) {
        tickRequest = requestTick(tick);
      }
    },
    remove: (callback) => {
      callbackSet.delete(callback);
      if (callbackSet.size) {
        return;
      }
      isTicking = false;
      if (tickRequest !== null) {
        cancelTick(tickRequest);
        tickRequest = null;
      }
    },
    // At rest the time of the last tick is arbitrarily old.
    getCurrentTime: () => {
      return isTicking ? readTickTime() : performance.now();
    },
  };
};

// The time of the frame, so that everything drawn in one frame agrees on it.
// Firefox stops this clock on a page that draws nothing.
const visualTimeline = createTimeline({
  requestTick: (tick) => requestAnimationFrame(tick),
  cancelTick: (request) => cancelAnimationFrame(request),
  readTickTime: () => document.timeline.currentTime,
});
// We need setTimeout to animate things like volume because requestAnimationFrame would be killed when tab is not visible
// while we might want to fadeout volume when leaving the page for instance
const backgroundTimeline = createTimeline({
  requestTick: (tick) => setTimeout(tick, 16), // roughly 60fps
  cancelTick: (request) => clearTimeout(request),
  readTickTime: () => performance.now(),
});
const timelineFor = (isVisual) => {
  return isVisual ? visualTimeline : backgroundTimeline;
};

export const getTimelineCurrentTime = (isVisual) => {
  return timelineFor(isVisual).getCurrentTime();
};
export const addOnTimeline = (callback, isVisual) => {
  timelineFor(isVisual).add(callback);
};
export const removeFromTimeline = (callback, isVisual) => {
  timelineFor(isVisual).remove(callback);
};
