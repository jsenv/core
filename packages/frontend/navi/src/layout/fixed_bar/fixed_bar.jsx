/**
 * A strip pinned to one edge of the window, and the space it takes back from
 * the content. What goes in it is none of its business — a nav, a title, a
 * toolbar, an action.
 *
 * The four things it is here to get right, each of which is a trap:
 *
 * 1. **`position: fixed`, never sticky.** A sticky element sticks to its
 *    nearest scrolling ancestor, and an app shell almost always has one (an
 *    `overflow` somewhere) — the bar would then stick inside that box and
 *    never to the window. Fixed, centered and bounded by `maxWidth`, it also
 *    stays lined up with the content on a wide screen. It is pinned to the
 *    app's rectangle rather than to the glass (`--navi-app-inset-*`, see
 *    layout/safe_area.js): an app that declares itself narrower than the window
 *    keeps its bars against its own edges.
 * 2. **It gives its space back.** Being fixed it covers the content: without a
 *    reserve the end of a long page stays under it, unreachable. It publishes
 *    what it takes on <html> — see fixed_bar_space.js. An edge holds ONE bar:
 *    bars sharing an edge are pinned to it one over the other, so the room
 *    given back is the largest of them and never their sum — which is what the
 *    two bars of a page transition need, and what makes a deliberately stacked
 *    second bar unexpressible. A second strip under the first belongs to the
 *    flow — see `area` in the JSDoc below.
 * 3. **It reaches under the notch.** `env(safe-area-inset-*)` is padding, so
 *    the content is pushed in while the background keeps running to the edge of
 *    the screen. Across the bar that inset is added to `width`/`height` too, so
 *    the size asked for is the size the content gets whatever the device does;
 *    along the bar it adds to the padding asked for. Note that every
 *    `env(safe-area-inset-*)` is 0 unless the page asks for it:
 *    `<meta name="viewport" content="…, viewport-fit=cover">`.
 * 4. **Its hairline is part of its box.** The line covers the content just as
 *    the bar does, so the room given back has to include it — a line drawn
 *    outside the box (a box-shadow, an outline) is a line the content scrolls
 *    under, and a line a page transition paints over. It is a real border,
 *    added to the size asked for exactly like the notch inset is, so the
 *    content still gets the size the prop names.
 * 5. **Its shadow is an element of its own**, cut at the bar's box on every side
 *    but the content's: a `box-shadow` on the bar would spill onto what stands
 *    beside it.
 */

import { useContext, useEffect, useLayoutEffect, useRef } from "preact/hooks";

import { Box } from "../../box/box.jsx";
import { RoutePageContext } from "../../nav/route_page_context.js";
import { requestFixedBarSpace, setFixedBarSpace } from "./fixed_bar_space.js";
import { answerPressesStoppingAFling } from "./fling_press.js";

const css = /* css */ `
  @layer navi {
    :root {
      --navi-fixed-bar-width: 56px;
      --navi-fixed-bar-height: 56px;
      --navi-fixed-bar-max-width: none;
      --navi-fixed-bar-background: var(--navi-surface-color);
      --navi-fixed-bar-border-width: 1px;
      --navi-fixed-bar-border-color: var(--navi-separator-color-default);
      /* Along the bar only — across it there is nothing to add, that direction
         is what the width/height prop names. None by default: a row of items
         sharing the whole strip is as common as a toolbar wanting air at its
         ends, and only the second can ask. */
      --navi-fixed-bar-padding: 0px;
      --navi-fixed-bar-shadow: none;
    }
  }

  .navi_fixed_bar {
    position: fixed;
    z-index: var(--navi-z-index-bar);
    display: flex;
    box-sizing: border-box;
    margin: auto;
    align-items: center;
    background: var(--navi-fixed-bar-background);

    /* Along the bar, the two insets that can bite into it there are added to
       the padding asked for: in landscape the notch is on a side, and a top bar
       whose padding ignored it would put its first item under it. */
    &[data-area="top"],
    &[data-area="bottom"] {
      right: var(--navi-app-inset-right);
      left: var(--navi-app-inset-left);
      /* No width of its own: pinned to both edges, the used width absorbs the
         padding instead of being inflated by it. max-width then narrows it and
         the auto margins re-center it. */
      max-width: var(--navi-fixed-bar-max-width);
      padding-right: calc(
        var(--navi-fixed-bar-padding-right, var(--navi-fixed-bar-padding)) +
          env(safe-area-inset-right)
      );
      padding-left: calc(
        var(--navi-fixed-bar-padding-left, var(--navi-fixed-bar-padding)) +
          env(safe-area-inset-left)
      );
    }
    &[data-area="left"],
    &[data-area="right"] {
      top: var(--navi-app-inset-top);
      bottom: var(--navi-app-inset-bottom);
      padding-top: calc(
        var(--navi-fixed-bar-padding-top, var(--navi-fixed-bar-padding)) +
          env(safe-area-inset-top)
      );
      padding-bottom: calc(
        var(--navi-fixed-bar-padding-bottom, var(--navi-fixed-bar-padding)) +
          env(safe-area-inset-bottom)
      );
      flex-direction: column;
    }

    /* Across the bar, the inset of the edge it is pinned to is padding AND is
       added to the size, and the hairline on the content side is added the
       same way: the background then runs under the notch, the line stands
       clear of the content, and the content keeps the whole width/height asked
       for. */
    &[data-area="top"] {
      top: var(--navi-app-inset-top);
      height: calc(
        var(--navi-fixed-bar-height) + env(safe-area-inset-top) +
          var(--navi-fixed-bar-border-width)
      );
      padding-top: env(safe-area-inset-top);
      border-bottom: var(--navi-fixed-bar-border-width) solid
        var(--navi-fixed-bar-border-color);
    }
    &[data-area="bottom"] {
      bottom: var(--navi-app-inset-bottom);
      height: calc(
        var(--navi-fixed-bar-height) + env(safe-area-inset-bottom) +
          var(--navi-fixed-bar-border-width)
      );
      padding-bottom: env(safe-area-inset-bottom);
      border-top: var(--navi-fixed-bar-border-width) solid
        var(--navi-fixed-bar-border-color);
    }
    &[data-area="left"] {
      left: var(--navi-app-inset-left);
      width: calc(
        var(--navi-fixed-bar-width) + env(safe-area-inset-left) +
          var(--navi-fixed-bar-border-width)
      );
      padding-left: env(safe-area-inset-left);
      border-right: var(--navi-fixed-bar-border-width) solid
        var(--navi-fixed-bar-border-color);
    }
    &[data-area="right"] {
      right: var(--navi-app-inset-right);
      width: calc(
        var(--navi-fixed-bar-width) + env(safe-area-inset-right) +
          var(--navi-fixed-bar-border-width)
      );
      padding-right: env(safe-area-inset-right);
      border-left: var(--navi-fixed-bar-border-width) solid
        var(--navi-fixed-bar-border-color);
    }

    /* Sized by what it holds: no size to add the inset and the hairline to,
       they stay padding and border around the content. */
    &[data-content-sized][data-area="top"],
    &[data-content-sized][data-area="bottom"] {
      height: auto;
    }
    &[data-content-sized][data-area="left"],
    &[data-content-sized][data-area="right"] {
      width: auto;
    }
  }

  /* The bar's whole box, hairline included, so the shadow falls from where the
     bar ends. Cut at that box on every side but the content's: it says the bar
     lies over the page, and beside a bar narrower than the window its blur
     would otherwise spill into the margins of the screen. */
  .navi_fixed_bar_shadow {
    position: absolute;
    inset: 0;
    /* Under every child of the bar, whatever its place in the bar: what stands
       out of the box stands over the shadow the box casts. */
    z-index: -1;
    border-radius: inherit;
    box-shadow: var(--navi-fixed-bar-shadow);
    /* The clip-path below gives the shadow a layer of its own during a route
       transition, even with no shadow to draw. This keeps it afterwards:
       merged back, the bar is blank for a frame on Chrome Android (see
       docs/view_transitions.md). Only a phone shows it. */
    will-change: transform;
    pointer-events: none;
  }
  .navi_fixed_bar[data-area="top"] > .navi_fixed_bar_shadow {
    bottom: calc(-1 * var(--navi-fixed-bar-border-width));
    clip-path: inset(0 0 -100vh 0);
  }
  .navi_fixed_bar[data-area="bottom"] > .navi_fixed_bar_shadow {
    top: calc(-1 * var(--navi-fixed-bar-border-width));
    clip-path: inset(-100vh 0 0 0);
  }
  .navi_fixed_bar[data-area="left"] > .navi_fixed_bar_shadow {
    right: calc(-1 * var(--navi-fixed-bar-border-width));
    clip-path: inset(0 -100vw 0 0);
  }
  .navi_fixed_bar[data-area="right"] > .navi_fixed_bar_shadow {
    left: calc(-1 * var(--navi-fixed-bar-border-width));
    clip-path: inset(0 0 0 -100vw);
  }
`;

const FixedBarStyleCSSVars = {
  // width/height go through the vars the size calc reads: written as plain
  // inline styles they would land on the border box and the safe-area inset
  // would eat into the size asked for.
  width: "--navi-fixed-bar-width",
  height: "--navi-fixed-bar-height",
  maxWidth: "--navi-fixed-bar-max-width",
  // Every side goes through a variable too: written inline, it would replace
  // the safe-area inset the stylesheet adds to it. A side across the bar is
  // read by no rule — that direction is the width/height.
  padding: "--navi-fixed-bar-padding",
  paddingTop: "--navi-fixed-bar-padding-top",
  paddingRight: "--navi-fixed-bar-padding-right",
  paddingBottom: "--navi-fixed-bar-padding-bottom",
  paddingLeft: "--navi-fixed-bar-padding-left",
  background: "--navi-fixed-bar-background",
  borderWidth: "--navi-fixed-bar-border-width",
  borderColor: "--navi-fixed-bar-border-color",
  shadow: ["--navi-fixed-bar-shadow", "boxShadow"],
};

/**
 * @type {import("preact").FunctionComponent<{
 *   area?: "top"|"bottom"|"left"|"right",
 *   width?: string|number,
 *   height?: string|number,
 *   maxWidth?: string|number,
 *   padding?: string|number,
 *   paddingX?: string|number,
 *   paddingY?: string|number,
 *   paddingTop?: string|number,
 *   paddingRight?: string|number,
 *   paddingBottom?: string|number,
 *   paddingLeft?: string|number,
 *   background?: string,
 *   border?: boolean,
 *   borderWidth?: string|number,
 *   borderColor?: string,
 *   shadow?: string,
 * }>}
 * @param {"top"|"bottom"|"left"|"right"} [props.area="top"] - Which edge of
 *   the window it is pinned to. One bar per edge: a second one does not stack
 *   under the first, it sits on it. A strip that stays under the bar (a status
 *   banner) belongs to the flow instead: `position: sticky` at
 *   `top: var(--navi-safe-area-inset-top)` — the bar of the moment, the notch
 *   and the app's own bands added up — and `useTransitionCover` on it, so the
 *   pictures of a route movement are cut at it (docs/safe_area.md, "A strip
 *   under a bar").
 * @param {string|number} [props.height] - For a bar on the top or bottom
 * @param {string|number} [props.width] - …and for one on a side. The safe-area
 *   inset is NOT part of it: it is added on top, so the content keeps the size
 *   asked for. `"auto"` sizes the bar by its content (the inset and the
 *   hairline around it), and the room given back follows that content: in the
 *   commit of a render that changed it; for a movement no render drives (a
 *   gesture, a transition), from its second frame on. Said on the prop only:
 *   the theme variables hold lengths.
 * @param {boolean} [props.border=true] - The hairline on the content side. It
 *   is added to the size rather than taken out of it, and counts in the room
 *   the bar gives back; give it a `borderWidth`/`borderColor`, or
 *   `border={false}` for none.
 * @param {string|number} [props.maxWidth] - Keeps the bar lined up with a
 *   content column narrower than the window (it stays centered).
 * @param {string|number} [props.padding=0] - Along the bar only: left/right on
 *   a top or bottom bar, top/bottom on a side one. Across it, the size is
 *   `height`/`width`. The same holds for `paddingX`/`paddingY` and each side:
 *   a side across the bar is ignored. Along the bar, the safe-area inset is
 *   added to it.
 * @param {string} [props.shadow] - What the bar casts over the content, in
 *   `box-shadow` syntax, cut at the bar's box on every side but the content's.
 *   Takes no room.
 */
export const FixedBar = ({
  children,
  area = "top",
  border = true,
  ...props
}) => {
  import.meta.css = css;

  const defaultRef = useRef();
  props.ref = props.ref || defaultRef;
  // Said with the width the border rule reads rather than with an attribute of
  // its own: the width is what the size calc adds, so a line asked away here
  // is a line that takes no room either.
  if (!border) {
    props.borderWidth = "0px";
  }
  const vertical = area === "left" || area === "right";
  // `auto` is a keyword, not a length: through the variable, the calc() adding
  // the inset and the hairline to it would be invalid.
  const acrossSizeProp = vertical ? "width" : "height";
  const contentSized = props[acrossSizeProp] === "auto";
  if (contentSized) {
    delete props[acrossSizeProp];
  }
  // Whichever of width/height crosses the edge the bar sits on is what the
  // content has to be given back — and the bar's border box already IS that:
  // the size it was given, the inset of that edge, and the hairline standing
  // between it and the content. Measured rather than
  // rebuilt as a calc() expression, so a size coming from anywhere — a prop, a
  // theme variable, the content itself — is reserved just the same, and each
  // `env()` inset stays the browser's business alone.
  const { ref } = props;

  const measureSpace = (barElement) => {
    const { width, height } = barElement.getBoundingClientRect();
    return vertical ? width : height;
  };

  // A bar in a page that is not on screen — a page of a RouteTravel row while
  // another is shown, one kept while leaving — takes no room: the room is the
  // page on screen's to give (see route_page_context.js). The page shown again,
  // its bar measures again.
  const routePage = useContext(RoutePageContext);
  const away =
    routePage !== null &&
    (routePage.leavingSignal.value || routePage.hasLeft());
  const awayRef = useRef(away);
  awayRef.current = away;

  // What a render did to the bar, taken by the measure below. The callback only
  // gets what no measure took: a change made outside a render, which is the
  // ResizeObserver's.
  const barChangesRef = useRef(null);
  useLayoutEffect(() => {
    const barElement = ref.current;
    if (!barElement) {
      return undefined;
    }
    const barChanges = new MutationObserver(() => {});
    barChanges.observe(barElement, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });
    barChangesRef.current = barChanges;
    return () => {
      barChanges.disconnect();
    };
  }, []);

  // A render that changed the bar — a size prop, the children, a variable set
  // on it — is measured in that same commit, before paint: no frame where the
  // content sits under the bar, and nothing written from inside an observer.
  // A render that left the bar as it was cannot have changed its size, and
  // measuring would force the layout of all that commit built around it. A
  // size changed from outside the bar (a theme variable on an ancestor) is the
  // ResizeObserver's, a frame later.
  const measuredAwayRef = useRef(null);
  useLayoutEffect(() => {
    const barElement = ref.current;
    if (!barElement) {
      return;
    }
    const changed = barChangesRef.current.takeRecords().length > 0;
    if (!changed && measuredAwayRef.current === away) {
      return;
    }
    measuredAwayRef.current = away;
    setFixedBarSpace(area, barElement, away ? null : measureSpace(barElement));
  });

  // What no render caused: a font loading late, content arriving from outside,
  // a rotation moving the notch, a gesture or a transition moving what the bar
  // holds. The callback only says the bar changed: the write cannot happen in
  // it, and fixed_bar_space.js measures the bar again in the frame it writes.
  useLayoutEffect(() => {
    const barElement = ref.current;
    if (!barElement) {
      return undefined;
    }
    const measure = () => measureSpace(barElement);
    const resizeObserver = new ResizeObserver(() => {
      if (awayRef.current) {
        return;
      }
      requestFixedBarSpace(area, barElement, measure);
    });
    resizeObserver.observe(barElement);
    return () => {
      resizeObserver.disconnect();
      setFixedBarSpace(area, barElement, null);
    };
  }, [area, vertical]);

  // The page scrolls under the bar, not the bar: a press stopping a fling is
  // aimed at what it touched here, though the browser keeps its click.
  useEffect(() => {
    const barElement = ref.current;
    if (!barElement) {
      return undefined;
    }
    return answerPressesStoppingAFling(barElement);
  }, []);

  return (
    <Box
      baseClassName="navi_fixed_bar"
      data-area={area}
      data-content-sized={contentSized ? "" : undefined}
      {...props}
      styleCSSVars={FixedBarStyleCSSVars}
    >
      {children}
      {/* Always there: a shadow given by the token alone is painted too, and a
          bar without one needs the layer (see will-change above). */}
      <span className="navi_fixed_bar_shadow" />
    </Box>
  );
};
