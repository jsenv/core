/**
 * CSS durations and easing curves, for a movement played from JS that has to look
 * like one played by CSS: a row scrolled frame by frame next to a track animated by
 * the browser, a view transition walked back from where its curve has it.
 */

// Whether whoever looks asked their system for less motion. Read at the moment
// a movement would start, so a setting changed meanwhile is followed.
export const prefersReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// A duration read as a number of milliseconds: a CSS one ("300ms", "0.3s"), or
// a number — what the Web Animations API takes — which is milliseconds already,
// written bare in a string or not.
export const durationToMs = (duration) => {
  const number = parseFloat(duration);
  if (Number.isNaN(number)) {
    return 0;
  }
  const inSeconds = /\ds\s*$/i.test(String(duration));
  return inSeconds ? number * 1000 : number;
};

export const CSS_EASE = [0.25, 0.1, 0.25, 1];
export const CSS_EASE_OUT = [0, 0, 0.58, 1];

// A cubic-bezier curve, evaluated: time in, distance out. Solved numerically
// because the curve is parametric — two cubics sharing a parameter, with no closed
// form for one against the other. Twenty halvings put the answer well under a pixel
// of a screen-wide movement.
export const easedProgress = (x, [x1, y1, x2, y2]) => {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (low + high) / 2;
    if (bezierAxis(mid, x1, x2) < x) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return bezierAxis((low + high) / 2, y1, y2);
};

// The same curve read the other way: distance in, time out — where the clock
// of an eased movement stands once it has covered `y` of its way.
export const timeAtProgress = (y, [x1, y1, x2, y2]) => {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (low + high) / 2;
    if (bezierAxis(mid, y1, y2) < y) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return bezierAxis((low + high) / 2, x1, x2);
};

const NAMED_CURVES = {
  "ease": CSS_EASE,
  "ease-in": [0.42, 0, 1, 1],
  "ease-out": CSS_EASE_OUT,
  "ease-in-out": [0.42, 0, 0.58, 1],
};
// The curve an easing names, as the WAAPI serializes it (a keyword, or
// `cubic-bezier(…)`). Null for linear, and for what is not one cubic curve
// (`steps()`, `linear()` with stops): read as linear by the callers.
export const readEasingCurve = (easing) => {
  if (!easing) {
    return null;
  }
  const named = NAMED_CURVES[easing];
  if (named) {
    return named;
  }
  const match = /^cubic-bezier\(([^)]+)\)$/.exec(easing.trim());
  if (!match) {
    return null;
  }
  const curve = match[1].split(",").map((part) => parseFloat(part));
  if (curve.length !== 4 || curve.some((value) => Number.isNaN(value))) {
    return null;
  }
  return curve;
};

const bezierAxis = (s, a, b) =>
  3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
