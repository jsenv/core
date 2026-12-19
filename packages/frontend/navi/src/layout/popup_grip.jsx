import { Box } from "../box/box.jsx";

const css = /* css */ `
  /* Whether what is around a grip is pushed by hand, said downwards by a
     variable: the nearest popup answers. A popup opened from a sheet sits inside
     it in the DOM, so "[data-swipe-to-close] .navi_popup_grip" would draw the
     grip of a centered dialog nobody can push. */
  [navi-control="dialog"],
  [navi-control="popover"] {
    --x-popup-grip-display: none;
  }
  [data-swipe-to-close] {
    --x-popup-grip-display: flex;
  }

  .navi_popup_grip {
    display: var(--x-popup-grip-display, none);
    box-sizing: border-box;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    cursor: grab;
    /* All of a press here is the push's: nothing to pan, nothing to select. */
    touch-action: none;
    user-select: none;

    /* Closed from the press, before it has moved enough to be a push (the
       cursor is then the document's, see drag_to_travel.js in @jsenv/dom). */
    &:active {
      cursor: grabbing;
    }
    &::before {
      width: 36px;
      height: 4px;
      flex-shrink: 0;
      background-color: currentColor;
      border-radius: 999px;
      content: "";
    }
  }

  @layer navi {
    /* Offered back: the room around the bar and its color are the sheet's own
       look, an app's class wins over them as the height and color props do. The
       color is the ink around the grip, faded. */
    .navi_popup_grip {
      height: 20px;
      color: color-mix(in srgb, currentColor 25%, transparent);
    }
  }
`;

/**
 * The bar that says the popup it sits in is pushed away by hand, and the handle
 * it is pushed by — reached as `<Popup.Grip />`, `<Dialog.Grip />` or
 * `<Popover.Grip />`. Drawn only where that push exists: a `Dialog` that is a
 * sheet, a `SidePanel` or a `Popover` with `closeByDrag`, a part marked
 * `data-swipe-to-close`. Anywhere else (the same dialog centered on a large
 * screen) it takes no room at all.
 *
 * It goes on the side opposite the edge the popup rests on: first in a bottom
 * sheet, last in a top one. A Box, so it takes every Box prop: `color` is the
 * color of the bar, `height` the room around it (20px by default, the bar in its
 * middle; a sheet held by nothing else wants a thumb's worth, `height="40px"`).
 *
 * @type {import("preact").FunctionComponent<Record<string, any>>}
 */
export const PopupGrip = (props) => {
  import.meta.css = css;
  return (
    <Box
      baseClassName="navi_popup_grip"
      data-swipe-grip=""
      // The same close is on Escape and on the popup's own controls.
      aria-hidden="true"
      {...props}
    />
  );
};
