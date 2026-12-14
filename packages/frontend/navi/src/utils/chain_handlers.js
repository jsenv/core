/**
 * Two handlers of one event as one, called in order. Either may be missing.
 *
 * For a component answering an event its caller may listen to as well. Made
 * here rather than written inline as `(e) => { rest.onClick?.(e); … }`: that
 * closure puts `rest` in the context of the component's render, which every
 * closure created there holds. A single one that outlives the render — an
 * effect whose deps do not move — then keeps the caller's props, children and
 * handlers of that render, for as long as the component is mounted (see
 * useRenderScope in control/ui_state_controller.js).
 *
 * @param {Function} [first]
 * @param {Function} [second]
 */
export const chainHandlers = (first, second) => {
  if (!first) {
    return second;
  }
  if (!second) {
    return first;
  }
  return (e) => {
    first(e);
    second(e);
  };
};
