/**
 * Keeps the moving image of a view transition inside what one sees of a room,
 * from one end of the movement to the other.
 *
 * A named element is drawn in the transition's own layer, above the whole
 * page: it crosses a sticky head it passed under, and leaves the scroller it
 * was in. Nothing of the page reaches it, since the page is only a picture
 * under it. So its image is clipped, all the way along, from the room seen
 * where its box leaves to the room seen where it arrives. The clip moves with
 * the browser's own morph: same duration, same easing, read off the group's
 * animation.
 *
 * Called once the transition's `ready` resolved: before that there is no group
 * to read.
 *
 * @param {object} options
 * @param {string} options.name The `view-transition-name` of the moving element.
 * @param {{top: number, right: number, bottom: number, left: number}} options.roomFrom
 *   What can be seen of the room where the box leaves from, in the viewport.
 * @param {{top: number, right: number, bottom: number, left: number}} options.roomTo
 *   The same, where it arrives.
 * @param {{top: number, right: number, bottom: number, left: number}} options.boxFrom
 *   The moving box where it leaves from, in the viewport.
 * @param {{top: number, right: number, bottom: number, left: number}} options.boxTo
 *   The moving box where it arrives.
 * @param {string} [options.cornersFrom] A `border-radius` for the clip at the
 *   start: the corners of the box it leaves.
 * @param {string} [options.cornersTo] The corners of the box it arrives on.
 *   Given with `cornersFrom`, or the clip keeps square corners.
 * @returns {Animation|null} null when the group has no animation: the
 *   transition was skipped, or nothing wears that name.
 */
export const animateViewTransitionClip = ({
  name,
  roomFrom,
  roomTo,
  boxFrom,
  boxTo,
  cornersFrom,
  cornersTo,
}) => {
  const groupAnimation = findGroupAnimation(name);
  if (!groupAnimation) {
    return null;
  }
  // Two keyframes are enough. The clip is written in the moving box's own
  // coordinates, and the box goes from one rectangle to the other along the
  // browser's easing: each inset is an affine function of that progress, so
  // keyframes on the group's clock follow the box exactly, the room sliding
  // from one end's to the other's. A negative inset, the box clear of that
  // edge, clips nothing.
  const { duration, easing } = readGroupPace(groupAnimation);
  const from = { clipPath: insetToRoom(roomFrom, boxFrom), easing };
  const to = { clipPath: insetToRoom(roomTo, boxTo) };
  if (cornersFrom !== undefined && cornersTo !== undefined) {
    from.borderRadius = cornersFrom;
    to.borderRadius = cornersTo;
  }
  return document.documentElement.animate([from, to], {
    duration,
    fill: "both",
    pseudoElement: `::view-transition-image-pair(${name})`,
  });
};

/**
 * The same clip on a whole group, what is nested in it included, for an element
 * that holds the moving ones rather than moving itself (see kept_in_view.js).
 *
 * An element only one of the two states has stands still: the browser animates
 * no group for it, and the one end it has is its clip for the whole movement.
 *
 * @param {object} options
 * @param {string} options.name
 * @param {{box: DOMRect, room: object}|undefined} options.from Where the element
 *   stands in the state being left, and what shows of it there.
 * @param {{box: DOMRect, room: object}|undefined} options.to The same, in the
 *   state arriving.
 * @returns {Animation} To be cancelled with the transition: it would go on
 *   applying its last value to the next picture wearing this name.
 */
export const animateViewTransitionGroupClip = ({ name, from, to }) => {
  const start = from || to;
  const end = to || from;
  const groupAnimation = findGroupAnimation(name);
  const { duration, easing } = groupAnimation
    ? readGroupPace(groupAnimation)
    : { duration: 0, easing: "linear" };
  return document.documentElement.animate(
    [
      { clipPath: insetToRoom(start.room, start.box), easing },
      { clipPath: insetToRoom(end.room, end.box) },
    ],
    {
      duration,
      fill: "both",
      pseudoElement: `::view-transition-group(${name})`,
    },
  );
};

const findGroupAnimation = (name) =>
  document
    .getAnimations()
    .find(
      (animation) =>
        animation.effect?.pseudoElement === `::view-transition-group(${name})`,
    );
// The easing is the one on the group's keyframes: a CSS animation carries it
// there, and the animation's own timing reads linear.
const readGroupPace = (groupAnimation) => {
  const { duration } = groupAnimation.effect.getTiming();
  const [firstKeyframe] = groupAnimation.effect.getKeyframes();
  return { duration, easing: firstKeyframe?.easing || "ease" };
};

const insetToRoom = (room, box) =>
  `inset(${room.top - box.top}px ${box.right - room.right}px ${box.bottom - room.bottom}px ${room.left - box.left}px)`;
