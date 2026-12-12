/**
 * Entry/exit animation CSS shared by Popover and Dialog.
 *
 * Relies on `transition-behavior: allow-discrete` so the browser keeps the
 * popover/dialog rendered (not `display: none`) for the duration of the exit
 * transition — no JS timing/animationend bookkeeping needed,
 * `showPopover()`/`hidePopover()` (or `showModal()`/`close()`) can stay
 * perfectly synchronous.
 *
 * Deliberately no `@starting-style`: the "closed" selectors below (keyed on
 * `[aria-expanded="false"]`) are what an entry transition needs to animate
 * *from* — but the popup's opener (popover.jsx) can only measure/position it
 * once it's actually rendered, which is later than the point at which
 * `@starting-style` would already have locked in its snapshot. Instead, the
 * opener commits the correctly-measured "closed" frame (transitions
 * suppressed) before flipping `aria-expanded` to `"true"` — an ordinary,
 * already-rendered state change that transitions normally, no special "just
 * born" handling needed.
 *
 * Both Popover and Dialog set `aria-expanded="true"`/`"false"` on themselves
 * (imperatively, in sync with showPopover()/hidePopover() or
 * showModal()/close()) so this file can key off a single "is currently
 * open/shown" selector without needing to know which one it's styling.
 *
 * Timing is a CSS variable (with a default below) rather than a JS constant,
 * so any consumer can override it per-instance from CSS (or via the
 * `animationDuration` prop, wired to --popup-animation-duration through
 * Box's styleCSSVars) without touching this file: `--popup-animation-duration`,
 * `--popup-scale-from`, `--popup-border-radius`. `slide-from-*`'s own
 * 100%-of-own-size distance is hardcoded for now rather than exposed as a
 * variable — fine to revisit if a consumer ever needs to override it.
 *
 * `[navi-fade-animation]` below is Dialog's own, independent fade mechanism —
 * driven by its own `fadeAnimation` prop, unrelated to any `animation` kind.
 * Popover doesn't use this attribute at all: each of its `navi-animation`
 * values gets its own opacity in/out written directly into its own rule
 * below (repeated per kind rather than factored into one shared selector),
 * so a kind's fade can diverge from the others later without disturbing
 * anything else.
 *
 * Whenever either attribute is active, `box-shadow` is also transitioned
 * to/from `none` (open/closed) — the consumer's own box-shadow (e.g.
 * Popover's `demo_popover_box` class) only takes effect once fully open, so
 * the shadow fades in/out along with the rest instead of looking flat while
 * the popup is still moving.
 *
 * `animation="fading"` (Popover): opacity only, no motion.
 *
 * `animation="slide-from-*"` (anchorReference/point mode only): a real
 * translate-based entrance, 8 directions (cardinal + 4 diagonals), each
 * 100%-of-own-size, cut on the side it comes from — at the edge of the area it
 * was placed in, so the part of the travel that happens outside that area is
 * not watched crossing it. It travels through `transform`, not through the
 * `translate` property, which belongs to the popup's own placement
 * (applyNewPosition in visible_rect.js — see its doc for why the placement is
 * a transform at all, and why it has to be the outermost one: the individual
 * transform properties apply translate, then rotate, then scale, then
 * `transform`, so both the travel here and the `scale` below compose *under* a
 * placement that stays where it was put).
 * Popover always resolves `animation="auto"`/`"sliding"`
 * to one of these concretely in JS (see popover.jsx's
 * `resolveDirectionValue`), so there's no bare `animation="sliding"`
 * selector here at all — a point/corner has no anchor edge to grow out of,
 * so it slides in instead. The word names *where it comes from*: placed
 * "top" (a point/corner), it slides in from the top.
 *
 * The cut is a `clip-path`, and a `clip-path` is painted by the main thread
 * while the `transform` it has to keep pace with runs on the compositor. Two
 * clocks: a busy frame — the one that mounts a full-screen panel's content is
 * exactly that — lets the box travel while the cut stands still, and the
 * popup is then revealed from the WRONG edge once the thread catches up
 * (measured by wematch, 2026-09-06: no panel at all for 120ms, then a panel
 * with its head missing, then the head arriving from below). So the cut is
 * taken only where it hides something the screen would otherwise show — the
 * band of glass beside an app narrowed with --navi-app-max-width, the fixed
 * bars beside a popover placed in the safe area — and is a constant
 * everywhere else: at layer="top" the viewport's own edge cuts the
 * travel on the compositor for free, and at layer="local" the clip wrapper
 * (a static ancestor, overflow: hidden) does. Where a band exists the cut
 * still animates and still can drift under load; the full answer there is a
 * static frame clipped at the band with the travel on an inner element, which
 * is a restructuring of the popup's box (the visual box, the shadow, the
 * placement translate, the swipe all move to the inner element), not taken.
 * See .agents/skills/animations/SKILL.md, "One clock per movement".
 *
 * `animation="expand-*"` (a real anchor only, explicit opt-in — "scaling"
 * reads better overall, see popover.jsx's top comment): grows out of the
 * anchor's own edge via `scale` + `transform-origin` instead of a translate, which
 * visually travels *through* the anchor element on its way in. 8 directions
 * (cardinal + 4 diagonals) — cardinal ones scale a single axis only
 * (`expand-up`/`expand-down`: Y only; `expand-left`/`expand-right`: X
 * only), diagonals scale both. The word names the motion/growth direction,
 * the opposite compass point from the point/corner family above: placed
 * "top" of the anchor, it grows *up*, away from the anchor (which sits
 * below it) — not "from the top".
 *
 * `animation="scaling"`: a plain `scale` transform, `--popup-scale-from`
 * (default 0.9) to `1`, uniform on both axes, no direction/edge involved.
 * Popover picks this automatically for `animation="auto"` for any real
 * anchor, or a point/corner placed dead-center (both positionArea axes
 * overlapping the anchor — there's no sensible direction to slide from in
 * that case).
 */

export const popupCss = /* css */ `
  /* Not inherited: what the placement writes on a popup (applyNewPosition in
     @jsenv/dom) and what the popup derives from it are read by the popup
     alone, for its own size and cut. Inherited, every element of its content
     carries a copy, and each placement restyles all of them before the first
     frame. A popup nested in another also stops reading the outer one's values
     where its own are unset. "*" keeps them untyped: var() substitutes them as
     it does an unregistered property. */
  @property --container-position-room-top {
    syntax: "*";
    inherits: false;
  }
  @property --container-position-room-right {
    syntax: "*";
    inherits: false;
  }
  @property --container-position-room-bottom {
    syntax: "*";
    inherits: false;
  }
  @property --container-position-room-left {
    syntax: "*";
    inherits: false;
  }
  @property --container-position-remaining-height {
    syntax: "*";
    inherits: false;
  }
  @property --container-position-remaining-width {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-cut-top-at-area {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-cut-right-at-area {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-cut-bottom-at-area {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-cut-left-at-area {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-cut-top {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-cut-right {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-cut-bottom {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-cut-left {
    syntax: "*";
    inherits: false;
  }

  @layer navi {
    .navi_popover,
    .navi_dialog {
      --popup-animation-duration: 0.18s;
      --popup-scale-from: 0.9;

      --popup-opacity-duration: var(--popup-animation-duration);
      --popup-translate-duration: var(--popup-animation-duration);
      --popup-scale-duration: var(--popup-animation-duration);
    }
    /* Whoever asked to see less motion gets the popup without its travel: a
       scale or a slide lands at once, and the fade a kind carries (scaling,
       expand-*) still plays — it moves nothing. */
    @media (prefers-reduced-motion: reduce) {
      .navi_popover,
      .navi_dialog {
        --popup-translate-duration: 0s;
        --popup-scale-duration: 0s;
      }
    }
  }

  .navi_popover,
  .navi_dialog {
    /* Where a travel may be cut, per side, in the popup's own coordinates.
       --container-position-room-* is how far past each of its own edges the
       popup may still paint before reaching the edge of the area it was placed
       in (applyNewPosition in @jsenv/dom), so the negated value puts a cut ON
       that edge; the rooms floor at 0, so the popup itself is never cut. Read
       by the slide family below and by swipe_to_close.js.

       The cut is taken only where that edge is NOT the window's own: past the
       area lies a band of glass (an app narrowed with --navi-app-max-width, a
       keyboard — layout/safe_area.js), and the band is what the cut hides.
       Where the band is 0 the window's edge already hides the travel, on the
       compositor, and the cut is pushed 100vmax out instead: the min() term is
       0 for a 0 band and 100vmax for any other, a step written without a
       branch. See this file's top comment for why an animated cut has to be
       that rare. */
    --x-popup-area-inset-top: var(--navi-app-inset-top, 0px);
    --x-popup-area-inset-right: var(--navi-app-inset-right, 0px);
    --x-popup-area-inset-bottom: var(--navi-app-inset-bottom, 0px);
    --x-popup-area-inset-left: var(--navi-app-inset-left, 0px);
    --x-popup-cut-top-at-area: calc(
      -1 * var(--container-position-room-top, 100vmax) - 100vmax +
        min(100vmax, var(--x-popup-area-inset-top) * 1000000)
    );
    --x-popup-cut-right-at-area: calc(
      -1 * var(--container-position-room-right, 100vmax) - 100vmax +
        min(100vmax, var(--x-popup-area-inset-right) * 1000000)
    );
    --x-popup-cut-bottom-at-area: calc(
      -1 * var(--container-position-room-bottom, 100vmax) - 100vmax +
        min(100vmax, var(--x-popup-area-inset-bottom) * 1000000)
    );
    --x-popup-cut-left-at-area: calc(
      -1 * var(--container-position-room-left, 100vmax) - 100vmax +
        min(100vmax, var(--x-popup-area-inset-left) * 1000000)
    );
    /* Placed in the safe area (Popover's container="safe-area"): past its edge
       lie the fixed bars, and a popup sliding in comes out from behind them. */
    &[data-container="safe-area"] {
      --x-popup-area-inset-top: var(--navi-safe-area-inset-top);
      --x-popup-area-inset-right: var(--navi-safe-area-inset-right);
      --x-popup-area-inset-bottom: var(--navi-safe-area-inset-bottom);
      --x-popup-area-inset-left: var(--navi-safe-area-inset-left);
    }
    /* The translate property is deliberately absent from this list — it
       carries where the popup stands, and applyNewPosition (visible_rect.js)
       owns it and drives its own transition through the Web Animations API
       instead of CSS, so it stays independent of whatever this list contains
       (no shared transition-property to clobber, no propertyName to filter).
       What moves here is transform, which composes under it. */
    &[navi-animation] {
      /* clip-path takes the translate's own duration, for the one cut that
         still moves (a band of glass beside the app — see this file's top
         comment for why every other cut is a constant). A constant cut, or a
         kind that sets none, has the same value on both sides of the change,
         which costs nothing. */
      transition-property:
        display, overlay, opacity, transform, scale, box-shadow, clip-path;
      transition-duration:
        var(--popup-animation-duration), var(--popup-animation-duration),
        var(--popup-opacity-duration), var(--popup-translate-duration),
        var(--popup-scale-duration), var(--popup-animation-duration),
        var(--popup-translate-duration);
      transition-timing-function: ease;
      transition-behavior: allow-discrete;
    }
    /* A local popup is clipped by its clip wrapper (a static ancestor sized to
       the container, overflow: hidden): nothing is left for a cut to hide. */
    &[data-layer="local"] {
      --x-popup-cut-top-at-area: -100vmax;
      --x-popup-cut-right-at-area: -100vmax;
      --x-popup-cut-bottom-at-area: -100vmax;
      --x-popup-cut-left-at-area: -100vmax;
    }

    /* box-shadow fades in/out alongside any animation kind, instead of
         staying flat while the popup is still moving. */
    &[aria-expanded="false"] {
      &[navi-animation] {
        box-shadow: none;
      }
    }

    /* fading — opacity only, no motion. */
    &[navi-animation="fading"] {
      opacity: 1;
      &[aria-expanded="false"] {
        opacity: 0;
      }
    }

    /* scaling — grows from --popup-scale-from (default 0.9) to full size,
         centered, no direction involved. */
    &[navi-animation="scaling"] {
      opacity: 1;
      transform: translate(0px, 0px);
      scale: 1;
      &[aria-expanded="false"] {
        opacity: 0;
        scale: var(--popup-scale-from);
      }
    }

    /* slide — anchorReference/point mode family: direction multipliers,
         one per concrete navi-animation value, 100%-of-own-size distance
         (see this file's top comment).
         Each also names the side(s) it comes from, as a cut placed on the edge
         of the area the popup was placed in — and ONLY those sides: a popup
         travelling down crosses the top edge of that area and no other, so
         cutting the three it never reaches would take away what it legitimately
         paints outside its own box (its shadow, a popup opened from inside it)
         for nothing. A drawer the width of the app is the case that shows it:
         its room to the left and right is zero, and cutting there would shave
         its sides flat. See the shared rule below for what the cut is. */
    &[navi-animation="slide-from-top"] {
      --x-popup-slide-x: 0;
      --x-popup-slide-y: -1;
      --x-popup-cut-top: var(--x-popup-cut-top-at-area);
    }
    &[navi-animation="slide-from-bottom"] {
      --x-popup-slide-x: 0;
      --x-popup-slide-y: 1;
      --x-popup-cut-bottom: var(--x-popup-cut-bottom-at-area);
    }
    &[navi-animation="slide-from-left"] {
      --x-popup-slide-x: -1;
      --x-popup-slide-y: 0;
      --x-popup-cut-left: var(--x-popup-cut-left-at-area);
    }
    &[navi-animation="slide-from-right"] {
      --x-popup-slide-x: 1;
      --x-popup-slide-y: 0;
      --x-popup-cut-right: var(--x-popup-cut-right-at-area);
    }
    &[navi-animation="slide-from-top-left"] {
      --x-popup-slide-x: -1;
      --x-popup-slide-y: -1;
      --x-popup-cut-top: var(--x-popup-cut-top-at-area);
      --x-popup-cut-left: var(--x-popup-cut-left-at-area);
    }
    &[navi-animation="slide-from-top-right"] {
      --x-popup-slide-x: 1;
      --x-popup-slide-y: -1;
      --x-popup-cut-top: var(--x-popup-cut-top-at-area);
      --x-popup-cut-right: var(--x-popup-cut-right-at-area);
    }
    &[navi-animation="slide-from-bottom-left"] {
      --x-popup-slide-x: -1;
      --x-popup-slide-y: 1;
      --x-popup-cut-bottom: var(--x-popup-cut-bottom-at-area);
      --x-popup-cut-left: var(--x-popup-cut-left-at-area);
    }
    &[navi-animation="slide-from-bottom-right"] {
      --x-popup-slide-x: 1;
      --x-popup-slide-y: 1;
      --x-popup-cut-bottom: var(--x-popup-cut-bottom-at-area);
      --x-popup-cut-right: var(--x-popup-cut-right-at-area);
    }
    &[navi-animation="slide-from-top"],
    &[navi-animation="slide-from-bottom"],
    &[navi-animation="slide-from-left"],
    &[navi-animation="slide-from-right"],
    &[navi-animation="slide-from-top-left"],
    &[navi-animation="slide-from-top-right"],
    &[navi-animation="slide-from-bottom-left"],
    &[navi-animation="slide-from-bottom-right"] {
      opacity: 1;
      /* Only the side(s) the travel comes from take a cut (see the direction
         rules above); the rest stay far outside the box, uncut. */
      --x-popup-travel-x: calc(var(--x-popup-slide-x, 0) * 100%);
      --x-popup-travel-y: calc(var(--x-popup-slide-y, -1) * 100%);
      clip-path: inset(
        var(--x-popup-cut-top, -100vmax) var(--x-popup-cut-right, -100vmax)
          var(--x-popup-cut-bottom, -100vmax) var(--x-popup-cut-left, -100vmax)
      );

      transform: translate(0px, 0px);

      /* No fade: the travel is the whole effect. Fading it out on top would
         make the popup disappear before it has finished leaving, which reads as
         two things happening rather than one movement. */
      &[aria-expanded="false"] {
        /* The travel added back to the cut: written in the popup's own
           coordinates, each edge then lands on the same viewport line at both
           ends of the transition — and so at every instant in between, the two
           interpolating over one duration and one easing. */
        clip-path: inset(
          calc(var(--x-popup-cut-top, -100vmax) - var(--x-popup-travel-y))
            calc(var(--x-popup-cut-right, -100vmax) + var(--x-popup-travel-x))
            calc(var(--x-popup-cut-bottom, -100vmax) + var(--x-popup-travel-y))
            calc(var(--x-popup-cut-left, -100vmax) - var(--x-popup-travel-x))
        );
        transform: translate(var(--x-popup-travel-x), var(--x-popup-travel-y));
      }
    }
  }

  .navi_popover {
    /* expand — real-anchor family (see this file's top comment): grows
         out of the anchor's own edge via transform-origin + scale.
         Cardinal directions scale a single axis only; diagonals scale
         both. */
    &[navi-animation="expand-up"] {
      opacity: 1;
      transform-origin: bottom;
      scale: 1 1;
      &[aria-expanded="false"] {
        opacity: 0;
        scale: 1 var(--popup-scale-from);
      }
    }
    &[navi-animation="expand-down"] {
      opacity: 1;
      transform-origin: top;
      scale: 1 1;
      &[aria-expanded="false"] {
        opacity: 0;
        scale: 1 var(--popup-scale-from);
      }
    }
    &[navi-animation="expand-left"] {
      opacity: 1;
      transform-origin: right;
      scale: 1 1;
      &[aria-expanded="false"] {
        opacity: 0;
        scale: var(--popup-scale-from) 1;
      }
    }
    &[navi-animation="expand-right"] {
      opacity: 1;
      transform-origin: left;
      scale: 1 1;
      &[aria-expanded="false"] {
        opacity: 0;
        scale: var(--popup-scale-from) 1;
      }
    }
    &[navi-animation="expand-up-left"] {
      opacity: 1;
      transform-origin: bottom right;
      scale: 1 1;
      &[aria-expanded="false"] {
        opacity: 0;
        scale: var(--popup-scale-from);
      }
    }
    &[navi-animation="expand-up-right"] {
      opacity: 1;
      transform-origin: bottom left;
      scale: 1 1;
      &[aria-expanded="false"] {
        opacity: 0;
        scale: var(--popup-scale-from);
      }
    }
    &[navi-animation="expand-down-left"] {
      opacity: 1;
      transform-origin: top right;
      scale: 1 1;
      &[aria-expanded="false"] {
        opacity: 0;
        scale: var(--popup-scale-from);
      }
    }
    &[navi-animation="expand-down-right"] {
      opacity: 1;
      transform-origin: top left;
      scale: 1 1;
      &[aria-expanded="false"] {
        opacity: 0;
        scale: var(--popup-scale-from);
      }
    }
  }

  /* While the PAGES are the ones moving, in a route transition, an open popup takes a picture of its own. The pictures of such a movement
     are drawn in the top layer, above everything the document paints, and a
     popup lives in the top layer too: uncaptured, it is simply covered for the
     length of the movement, so it disappears the instant its page starts to
     leave and lands abruptly when the arriving one settles. Captured, it is a
     group beside the pages, painted over them where it stands.

     The class is how navi reaches that picture afterwards: its clock below,
     and its place above the pages (the z-order in nav/route_transition.jsx).

     Whatever stands in the top layer, which is what the pictures cover: a
     popup mid-exit too (closed, still shown for its animation), whose exit
     then plays out over the pages. A popup with layer="local" is in its page,
     and travels in its page's picture. */
  :root[data-navi-route-transition] .navi_popover:popover-open,
  :root[data-navi-route-transition] .navi_dialog:is(:modal, :popover-open) {
    view-transition-class: navi_popup;
  }

  /* Kept in the layer its capture gives it, a little past the movement (see
     nav/route_transition.jsx). Let go as the pictures are dropped, its box joins
     a layer nothing is drawn in yet, and Chrome for Android shows the popup
     without it for a frame (docs/view_transitions.md). A modal dialog needs it
     too: its painted wall spares it, an invisible one does not. opacity rather
     than transform, which would make the popup what its position: fixed
     descendants are placed against. */
  :root[data-navi-route-transition-layers] .navi_popover:popover-open,
  :root[data-navi-route-transition-layers]
    .navi_dialog:is(:modal, :popover-open) {
    will-change: opacity;
  }

  /* The name, wherever nobody writes a better one. A movement played on an
     area names the popups standing over it itself, per element and in JS
     (nav/transition_furniture.js): only a real name tells the popup the two
     states SHARE — one element, one name, one group held where it stands —
     from the one a single state has, which belongs to that state's page and
     travels with it. A movement played on the whole document runs no such
     pass, so the popup takes an identity of its own and the browser fades it.

     An identity of its own (match-element), never a shared name: two popups on
     either side of a navigation are two different popups, and what is wanted is
     precisely that one goes and the other comes. A browser with no
     match-element takes no name and the pictures cover the popup. */
  @supports (view-transition-name: match-element) {
    :root[data-navi-route-transition]:not(
        [data-navi-route-transition-target="area"]
      )
      .navi_popover:popover-open,
    :root[data-navi-route-transition]:not(
        [data-navi-route-transition-target="area"]
      )
      .navi_dialog:is(:modal, :popover-open) {
      view-transition-name: match-element;
    }
  }

  /* On the same clock as the pages: a popup going in a quarter of the time the
     page it belongs to takes to leave is gone long before the page it was on. */
  :root[data-navi-route-transition]::view-transition-group(.navi_popup),
  :root[data-navi-route-transition]::view-transition-old(.navi_popup),
  :root[data-navi-route-transition]::view-transition-new(.navi_popup) {
    animation-duration: var(--navi-route-transition-duration, 300ms);
  }
`;
