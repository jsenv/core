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
  const groupAnimation = document
    .getAnimations()
    .find(
      (animation) =>
        animation.effect?.pseudoElement === `::view-transition-group(${name})`,
    );
  if (!groupAnimation) {
    return null;
  }
  // Two keyframes are enough. The clip is written in the moving box's own
  // coordinates, and the box goes from one rectangle to the other along the
  // browser's easing: each inset is an affine function of that progress, so
  // keyframes on the group's clock follow the box exactly, the room sliding
  // from one end's to the other's. A negative inset, the box clear of that
  // edge, clips nothing.
  // The easing is the one on the group's keyframes: a CSS animation carries it
  // there, and the animation's own timing reads linear.
  const { duration } = groupAnimation.effect.getTiming();
  const [firstKeyframe] = groupAnimation.effect.getKeyframes();
  const easing = firstKeyframe?.easing || "ease";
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

const insetToRoom = (room, box) =>
  `inset(${room.top - box.top}px ${box.right - room.right}px ${box.bottom - room.bottom}px ${room.left - box.left}px)`;
