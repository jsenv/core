/**
 * The fade at the edge of a scroller that has more past it (`edgeFade` on a
 * Box and on a List).
 *
 * Driven by a scroll timeline on the scroller itself: each edge fades in over
 * the first pixels hidden past it, so an edge with nothing behind is sharp, and
 * a box that does not overflow has no timeline and no fade. A browser without
 * scroll timelines draws every edge sharp: a fade standing there for good would
 * say there is more where there is not.
 *
 * One mask per axis, both on every scroller, and only the axis that scrolls is
 * animated: a cross axis that merely clips has a scroll range too as soon as a
 * pixel sticks out of it, and its timeline would fade that edge.
 */

const css = /* css */ `
  /* Registered: a keyframe interpolates a property only when its type is known.
     Not inherited: a scroller inside this one has its own edges. */
  @property --navi-edge-fade-size {
    syntax: "<length>";
    inherits: false;
    initial-value: 0px;
  }
  /* How much of the fade an edge shows, 0 to 1. Not its length: Firefox jumps
     from one end to the other when a keyframe reads a var(). */
  @property --x-edge-fade-top {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  @property --x-edge-fade-right {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  @property --x-edge-fade-bottom {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  @property --x-edge-fade-left {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  /* What stays put at an edge (the sticky header of a list): the fade starts
     past it. */
  @property --x-edge-fade-inset-top {
    syntax: "<length>";
    inherits: false;
    initial-value: 0px;
  }
  @property --x-edge-fade-inset-right {
    syntax: "<length>";
    inherits: false;
    initial-value: 0px;
  }
  @property --x-edge-fade-inset-bottom {
    syntax: "<length>";
    inherits: false;
    initial-value: 0px;
  }
  @property --x-edge-fade-inset-left {
    syntax: "<length>";
    inherits: false;
    initial-value: 0px;
  }

  @keyframes navi_edge_fade_top {
    to {
      --x-edge-fade-top: 1;
    }
  }
  @keyframes navi_edge_fade_right {
    to {
      --x-edge-fade-right: 1;
    }
  }
  @keyframes navi_edge_fade_bottom {
    to {
      --x-edge-fade-bottom: 1;
    }
  }
  @keyframes navi_edge_fade_left {
    to {
      --x-edge-fade-left: 1;
    }
  }

  @supports (animation-timeline: scroll()) {
    [data-edge-fade] {
      --x-edge-fade-start-range: 0px var(--navi-edge-fade-size);
      --x-edge-fade-end-range: calc(100% - var(--navi-edge-fade-size)) 100%;

      /* The focus ring of a scroller reached by Tab: outside the box, the mask
         would cut it. */
      outline-offset: calc(-1 * var(--navi-focus-outline-width));
      mask-composite: intersect;
      mask-image:
        linear-gradient(
          to bottom,
          #000 var(--x-edge-fade-inset-top),
          transparent var(--x-edge-fade-inset-top),
          #000
            calc(
              var(--x-edge-fade-inset-top) + var(--x-edge-fade-top) *
                var(--navi-edge-fade-size)
            ),
          #000
            calc(
              100% - var(--x-edge-fade-inset-bottom) - var(
                  --x-edge-fade-bottom
                ) *
                var(--navi-edge-fade-size)
            ),
          transparent calc(100% - var(--x-edge-fade-inset-bottom)),
          #000 calc(100% - var(--x-edge-fade-inset-bottom))
        ),
        linear-gradient(
          to right,
          #000 var(--x-edge-fade-inset-left),
          transparent var(--x-edge-fade-inset-left),
          #000
            calc(
              var(--x-edge-fade-inset-left) + var(--x-edge-fade-left) *
                var(--navi-edge-fade-size)
            ),
          #000
            calc(
              100% - var(--x-edge-fade-inset-right) - var(--x-edge-fade-right) *
                var(--navi-edge-fade-size)
            ),
          transparent calc(100% - var(--x-edge-fade-inset-right)),
          #000 calc(100% - var(--x-edge-fade-inset-right))
        );
      animation-duration: auto;
      animation-timing-function: linear;
      animation-fill-mode: both;
    }
    [data-edge-fade="x"] {
      animation-direction: normal, reverse;
      animation-name: navi_edge_fade_left, navi_edge_fade_right;
      animation-timeline: scroll(self x), scroll(self x);
      animation-range:
        var(--x-edge-fade-start-range), var(--x-edge-fade-end-range);

      &:dir(rtl) {
        animation-name: navi_edge_fade_right, navi_edge_fade_left;
      }
    }
    [data-edge-fade="y"] {
      animation-direction: normal, reverse;
      animation-name: navi_edge_fade_top, navi_edge_fade_bottom;
      animation-timeline: scroll(self y), scroll(self y);
      animation-range:
        var(--x-edge-fade-start-range), var(--x-edge-fade-end-range);
    }
    [data-edge-fade="xy"] {
      animation-direction: normal, reverse, normal, reverse;
      animation-name:
        navi_edge_fade_top, navi_edge_fade_bottom, navi_edge_fade_left,
        navi_edge_fade_right;
      animation-timeline:
        scroll(self y), scroll(self y), scroll(self x), scroll(self x);
      animation-range:
        var(--x-edge-fade-start-range), var(--x-edge-fade-end-range),
        var(--x-edge-fade-start-range), var(--x-edge-fade-end-range);

      &:dir(rtl) {
        animation-name:
          navi_edge_fade_top, navi_edge_fade_bottom, navi_edge_fade_right,
          navi_edge_fade_left;
      }
    }
  }
`;

const EDGE_FADE_SIZE_DEFAULT = "1.5rem";

/**
 * @param {boolean|number|string} edgeFade `true` for the default size.
 * @param {"x"|"y"|"xy"} axes The axes that scroll.
 * @returns {{attribute: string, size: string}|null} What goes in
 *   `data-edge-fade`, and the length to write in `--navi-edge-fade-size`.
 */
export const resolveEdgeFade = (edgeFade, axes) => {
  if (!edgeFade || !axes) {
    return null;
  }
  import.meta.css = css;
  return {
    attribute: axes,
    size:
      edgeFade === true
        ? EDGE_FADE_SIZE_DEFAULT
        : typeof edgeFade === "number"
          ? `${edgeFade}px`
          : edgeFade,
  };
};
