/**
 * A view transition already playing, walked back to where it started.
 *
 * The way back is not a second transition. A transition photographs the state
 * it leaves, so one started to undo another photographs the state being undone:
 * the pictures then animate FROM where the reader is TO where they were, which
 * is a way forward to somewhere, not a return. The same pictures are run
 * backwards instead, and the state is put back UNDER them before they are
 * dropped — the two are the same thing at the instant they are swapped, so
 * nothing is seen changing.
 *
 * The way back is paid for in DISTANCE, not in time. A movement is eased: at
 * half of its TIME the pictures have covered ~80% of their distance, so one
 * caught "half-way" by the eye has barely begun by the clock. Rewound at -1 it
 * plays those few milliseconds back through the steep end of the curve — nearly
 * the whole visible distance collapses into two frames, and what one sees is a
 * snap, not a return. So the pictures are walked over how far they LOOK from
 * where they are going, at the movement's own pace, each animation at the rate
 * that gets it there in that time.
 *
 * Where they visibly stand is computed from the clock THROUGH the easing curve:
 * a fraction of the way, whatever property carries it — getComputedStyle on
 * the pseudo-elements gives the animated value of each property, with nothing
 * saying how far along its keyframes that value is. The rates are handed over
 * with updatePlaybackRate: in Chromium, the playbackRate setter given a
 * negative rate puts the pictures at their start at once, and leaves them
 * there while the clock counts down.
 */

import {
  easedProgress,
  readEasingCurve,
  timeAtProgress,
} from "../utils/css_timing.js";

export const viewTransitionAnimations = () => {
  const animations = [];
  for (const animation of document.getAnimations()) {
    const pseudoElement = animation.effect?.pseudoElement;
    if (pseudoElement && pseudoElement.startsWith("::view-transition")) {
      animations.push(animation);
    }
  }
  return animations;
};

/**
 * The animation carrying the movement, not the first that comes: everything a
 * movement takes along is animated too — a bar held where it stands, a trait
 * under a tab row, a popup travelling with its page — each with a pace of its
 * own. A time read on one of those and turned into a fraction of ANOTHER lands
 * anywhere, over 1 more often than not, which reads as a movement already over.
 * The names are tried in order, so a caller can say "the pages, or the document
 * when the pages are the document".
 */
export const findLeadAnimation = (animations, leadNames) => {
  for (const leadName of leadNames) {
    const found = animations.find((candidate) =>
      candidate.effect?.pseudoElement?.includes(leadName),
    );
    if (found) {
      return found;
    }
  }
  return null;
};

// How far the pictures visibly are into their movement, between 0 and 1.
const visibleProgress = (animation) => {
  const timing = animation.effect.getComputedTiming();
  const duration = timing.delay + timing.activeDuration;
  if (!duration) {
    return null;
  }
  const temporal = animation.currentTime / duration;
  const curve = readKeyframeCurve(animation);
  const ratio = curve ? easedProgress(temporal, curve) : temporal;
  return { duration, ratio };
};

// The easing sits on the keyframes, where a CSS animation's
// animation-timing-function ends up.
const readKeyframeCurve = (animation) =>
  readEasingCurve(animation.effect.getKeyframes()[0]?.easing);

// A frame's worth of movement is not a movement: under it the pictures are home
// already, and a rate computed over it is a division by nearly nothing.
const ONE_FRAME = 17;

// How long the walk should take, and 0 where the movement cannot say — a lead
// nobody named, a duration of nothing. The rates below fall back to the
// movement's own pace there, which is the browser's answer and the only one
// left.
const walkTime = (animations, leadNames, remaining) => {
  const lead = findLeadAnimation(animations, leadNames);
  const visible = lead ? visibleProgress(lead) : null;
  if (!visible) {
    return 0;
  }
  const ratio = remaining ? 1 - visible.ratio : visible.ratio;
  return ratio * visible.duration;
};

/**
 * The pictures, sent back to the state the movement left. Returns false when
 * there are no pictures — a movement the browser skipped, or one whose
 * animations it has not created yet.
 */
export const walkPicturesHome = (animations, leadNames) => {
  if (animations.length === 0) {
    return false;
  }
  const wallTime = walkTime(animations, leadNames, false);
  for (const animation of animations) {
    const timeCovered = animation.currentTime;
    const rate =
      wallTime > ONE_FRAME && timeCovered > 0 ? -(timeCovered / wallTime) : -1;
    animation.updatePlaybackRate(rate);
  }
  return true;
};

/**
 * The pictures, sent on to the state the movement was going to — a way back
 * that is itself turned round, when the door is pressed a third time, or a
 * hand letting go past half the way. The same arithmetic read from the other
 * end: what is left to cover, walked at the movement's own pace — or in
 * `arriveIn` ms when the caller knows better (a hand thrown), a frame at least.
 */
export const walkPicturesOn = (animations, leadNames, { arriveIn } = {}) => {
  if (animations.length === 0) {
    return false;
  }
  const asked = arriveIn !== undefined;
  const wallTime = asked ? arriveIn : walkTime(animations, leadNames, true);
  for (const animation of animations) {
    const timing = animation.effect.getComputedTiming();
    const timeLeft =
      timing.delay + timing.activeDuration - animation.currentTime;
    let rate = 1;
    if (timeLeft > 0 && asked) {
      // Kept as asked, down to a frame.
      rate = timeLeft / (wallTime > ONE_FRAME ? wallTime : ONE_FRAME);
    } else if (timeLeft > 0 && wallTime > ONE_FRAME) {
      rate = timeLeft / wallTime;
    }
    animation.updatePlaybackRate(rate);
  }
  return true;
};

/**
 * The pictures, put where a hand says: `ratio` of the way, in distance. The
 * lead's curve turns that distance into its clock, and everything else the
 * movement carries stands at the same point of its own clock, as the CSS wrote
 * them to play together. Only pictures held still keep a time written here
 * (see the hold in route_transition.jsx).
 */
export const scrubPictures = (animations, leadNames, ratio) => {
  const lead = findLeadAnimation(animations, leadNames);
  const curve = lead ? readKeyframeCurve(lead) : null;
  const fraction = curve ? timeAtProgress(ratio, curve) : ratio;
  for (const animation of animations) {
    const timing = animation.effect.getComputedTiming();
    animation.currentTime = fraction * (timing.delay + timing.activeDuration);
  }
};

// A press landing while the pictures still walk: they are sent where they are
// going in a fifth of the time they have left, compounding press after press
// up to a pace past which nobody sees the difference (see hurryTravel in
// slide_container.jsx). Played out fast rather than dropped: dropped, they
// jump to where they were going.
const HURRY_FACTOR = 5;
const HURRY_RATE_MAX = 25;

/**
 * The pictures, hurried on to wherever they are walking — home or on. Returns
 * false when none is walking: nothing would ever arrive.
 */
export const hurryPictures = (animations) => {
  let hurried = false;
  for (const animation of animations) {
    if (animation.playState !== "running") {
      continue;
    }
    const rate = animation.playbackRate * HURRY_FACTOR;
    const pace = Math.min(Math.abs(rate), HURRY_RATE_MAX);
    animation.updatePlaybackRate(rate < 0 ? -pace : pace);
    hurried = true;
  }
  return hurried;
};

/**
 * When the pictures have arrived, whichever way they were walking. A rejection
 * is an outcome — animations cancelled by a transition that took this one's
 * place — and the caller finds nothing left to undo either way.
 */
export const whenPicturesArrived = (animations) => {
  if (animations.length === 0) {
    // Nothing to run — a transition the browser skipped, or one that never
    // became ready. There is no picture to undo either, so what the caller does
    // next is the state alone.
    return Promise.resolve();
  }
  return Promise.all(
    animations.map((animation) => animation.finished.catch(() => {})),
  );
};
