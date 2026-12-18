import { toChildArray } from "preact";
import { useContext, useLayoutEffect, useRef } from "preact/hooks";

import { triggerNaviCommand } from "../../control/commands.js";
import { useControlProps } from "../../control/control_hooks.jsx";
import {
  SelectionContext,
  useSelectableElement,
} from "../../control/selection/selection.jsx";
import { BadgeMark, resolveBadgeLabel } from "../../graphic/badge_mark.jsx";
import { EmailSvg } from "../../graphic/icons/email_svg.jsx";
import {
  LinkBlankTargetSvg,
  LinkGithubSvg,
  LinkSmsSvg,
  ArrowTurnRightDownSvg,
} from "../../graphic/icons/link_svgs.jsx";
import { PhoneSvg } from "../../graphic/icons/phone_svg.jsx";
import { LoadingOutline } from "../../graphic/loading/loading_outline.jsx";
import { Icon, markAsOutsideTextFlow, Text } from "../../text/text.jsx";
import { documentUrlSignal } from "../browser_integration/document_url_signal.js";
import {
  getDefaultHrefTarget,
  getHrefTargetInfo,
  useHrefTargetFlag,
} from "../browser_integration/href_target_info.js";
import { usePreloadOnIntent } from "../use_preload_on_intent.js";
import { LINK_DOCUMENT_ATTRIBUTE } from "../browser_integration/link_document.js";
import { LINK_OPEN_ATTRIBUTE } from "../browser_integration/link_open.js";
import { LINK_REPLACE_ATTRIBUTE } from "../browser_integration/link_replace.js";
import { LINK_RETURN_ATTRIBUTE } from "../browser_integration/link_return.js";
import { PRESSABLE_ATTRIBUTE } from "../transition_press.js";
import { writeRouteTransitionRequest } from "../route_transition_request.js";
import { useIsVisited } from "../browser_integration/use_is_visited.js";
import { NavContext } from "./nav_context.js";
import { assertRoute } from "../route.js";
import { useRouteCurrent } from "../use_route_current.js";
import { useDimColorWhen } from "./use_dim_color.js";

/*
 * Apply opacity to child content, not the link element itself.
 *
 * Why not apply opacity directly to .navi_link?
 * - Would make focus outlines semi-transparent too (accessibility issue)
 * - We want dimmed text but full-opacity focus indicators for visibility
 *
 * This approach dims the content while preserving focus outline visibility.
 */
const css = /* css */ `
  @layer navi {
    .navi_link {
      --link-border-radius: unset;
      --link-outline-color: var(--navi-focus-outline-color);
      --link-loader-color: var(--navi-loader-color);
      --link-background: unset;
      --link-background-current: unset;
      --link-background-selected: light-dark(#bbdefb, #2563eb);
      --link-color: var(--navi-link-color);
      --link-color-visited: var(
        --navi-link-color-visited,
        color-mix(in srgb, var(--link-color), black 40%)
      );

      --link-color-pressed: var(--navi-link-color-pressed);
      --link-text-decoration: underline;
      --link-text-decoration-hover: var(--link-text-decoration);
      --link-cursor: pointer;
      --link-outline-width: 2px;

      /* How far to each side the glyphs of a bold-by-paint label are drawn
         (see currentEffectBold): the weight of the effect, and the one thing
         about it a caller may want to dial. */
      --link-current-effect-bold-thickness: 0.02em;

      --link-current-indicator-size: 2px;
      --link-current-indicator-spacing: 0;
      --link-current-indicator-color: var(--navi-link-current-indicator-color);
    }

    /* A variant moves the DEFAULTS and never the resolved values (--x-*), so
       a prop (inline on this element) and an app's own rule on the link still
       win, as they do over the defaults above. */
    .navi_link[data-variant="text"] {
      --link-color: unset;
      --link-text-decoration: none;
    }
    .navi_link[data-variant="icon"] {
      --link-color: unset;
      --link-text-decoration: none;
    }
    .navi_link[data-variant="tab"] {
      --link-background-hover: color-mix(
        in srgb,
        var(--link-background, transparent),
        var(--x-link-contrasting-color) 15%
      );
      --link-color: unset;
      --link-text-decoration: none;
    }
    /* The visited shade is navi's link color darkened. A color the caller
       gave (a prop, "inherit" included) is not one to darken: a white link on
       a navy pill would turn grey, and only once its address was opened.
       Over the theme's --navi-link-color-visited too, which is about the links
       in navi's color. */
    .navi_link[data-color-given] {
      --link-color-visited: var(--link-color);
    }
  }

  .navi_link {
    --x-link-contrasting-color: black;

    --x-link-background: var(--link-background-color, var(--link-background));
    --x-link-background-hover: var(
      --link-background-color-hover,
      var(--link-background-color, var(--link-background-hover))
    );
    --x-link-background-selected: var(
      --link-background-color-selected,
      var(--link-background-selected)
    );
    --x-link-background-current: var(
      --link-background-color-current,
      var(
        --link-background-current,
        var(--link-background-color, var(--link-background))
      )
    );
    --x-link-color: var(--link-color);
    --x-link-color-hover: var(--link-color-hover, var(--link-color));
    --x-link-color-visited: var(--link-color-visited);
    --x-link-color-current: var(--link-color-current);
    --x-link-color-pressed: var(--link-color-pressed);
    --x-link-text-decoration: var(--link-text-decoration);
    --x-link-text-decoration-hover: var(--link-text-decoration-hover);
    --x-link-cursor: var(--link-cursor);

    /* Resolve padding shorthands into directional vars */
    --x-link-padding-top: var(
      --link-padding-top,
      var(--link-padding-y, var(--link-padding, 0px))
    );
    --x-link-padding-right: var(
      --link-padding-right,
      var(--link-padding-x, var(--link-padding, 0px))
    );
    --x-link-padding-bottom: var(
      --link-padding-bottom,
      var(--link-padding-y, var(--link-padding, 0px))
    );
    --x-link-padding-left: var(
      --link-padding-left,
      var(--link-padding-x, var(--link-padding, 0px))
    );

    /* The one place the link's position is said: a state rule below must not
       repeat it (see [data-stretch]). */
    position: relative;
    padding-top: var(--x-link-padding-top);
    padding-right: var(--x-link-padding-right);
    padding-bottom: var(--x-link-padding-bottom);
    padding-left: var(--x-link-padding-left);
    color: var(--x-link-color);
    text-decoration: var(--x-link-text-decoration);
    background: var(--x-link-background);
    border-radius: var(--link-border-radius);
    outline-width: 0;
    outline-style: solid;
    outline-color: var(--link-outline-color);
    cursor: var(--x-link-cursor);

    .navi_current_indicator {
      position: absolute;
      z-index: 1;
      display: flex;
      background: transparent;
      border-radius: 0.1px;
    }
    &[data-current-indicator-position="top"] {
      margin-top: var(--link-current-indicator-spacing);

      .navi_current_indicator {
        top: 0;
        left: 0;
        width: 100%;
        height: var(--link-current-indicator-size);
      }
    }
    &[data-current-indicator-position="bottom"] {
      margin-bottom: var(--link-current-indicator-spacing);

      .navi_current_indicator {
        bottom: 0;
        left: 0;
        width: 100%;
        height: var(--link-current-indicator-size);
      }
    }
    &[data-current-indicator-position="left"] {
      margin-left: var(--link-current-indicator-spacing);

      .navi_current_indicator {
        top: 0;
        left: 0;
        width: var(--link-current-indicator-size);
        height: 100%;
      }
    }
    &[data-current-indicator-position="right"] {
      margin-right: var(--link-current-indicator-spacing);

      .navi_current_indicator {
        top: 0;
        right: 0;
        width: var(--link-current-indicator-size);
        height: 100%;
      }
    }

    [data-icon-text] {
      display: inline-block; /* Allow to skip the underlining */
    }

    /* Interactive */
    &[data-interactive] {
      cursor: pointer;
    }
    /* Visited */
    &[data-visited] {
      --x-link-color: var(--x-link-color-visited);
      &[data-anchor] {
        /* Visited is meant to help user see what links he already seen / what remains to discover */
        /* But anchor links are already in the area user is currently seeing */
        /* No need for a special color for visited anchors */
        --x-link-color: var(--link-color);
      }
    }
    &[data-anchor] {
      /* Usually better to have some spacing between the anchor and the scroll top */
      scroll-margin-block: calc(1em + var(--link-outline-width) + 1px);
    }
    /* Hover */
    &[data-hover] {
      --x-link-background: var(--x-link-background-hover);
      --x-link-color: var(--x-link-color-hover);
      --x-link-text-decoration: var(--x-link-text-decoration-hover);
    }
    &[data-focus-visible] {
      outline-width: var(--link-outline-width);
    }
    /* Pressed */
    &[data-pressed] {
      /* Redefine it otherwise [data-visited] prevails */
      --x-link-color: var(--x-link-color-pressed);
    }
    /* Current */
    &[data-href-current] {
      --x-link-color: var(--link-color-current);
      --x-link-cursor: default;
      --x-link-background: var(--x-link-background-current);

      &[data-anchor] {
        /* For anchor links, we want to keep the pointer cursor to indicate interactivity */
        /* as anchor link will still scroll to the section even if it's the current page */
        --x-link-cursor: pointer;
        --x-link-color: var(--link-color-current); /* override visited */
      }
      /* Two ways to become bold without the label changing width, and the
         attribute says which one was asked for.
         Painted: the glyphs are drawn a hair to each side of themselves rather
         than set in the bold face, so there is nothing to hold space for and
         the label stays ONE piece of text — which is what a test, a screen
         reader and textContent read to know where one is.
         Held: the real bold face, its width reserved by an invisible copy of
         the label rendered bold underneath (holdSpaceForStyle in text.jsx).
         True bold, at the price of the label appearing twice in textContent. */
      &[data-current-effect-bold="text-shadow"] {
        text-shadow:
          var(--link-current-effect-bold-thickness) 0 0 currentColor,
          calc(-1 * var(--link-current-effect-bold-thickness)) 0 0 currentColor;
      }
      &[data-current-effect-bold="hold-space"] {
        font-weight: bold;
      }
      .navi_current_indicator {
        background: var(--link-current-indicator-color);
      }
    }
    /* Selected */
    &[aria-selected] {
      input[type="checkbox"] {
        position: absolute;
        opacity: 0;
      }
    }
    &[data-selected] {
      --x-link-background: var(--x-link-background-selected);
      --x-link-color: var(--link-color-selected);
    }
    /* Focus */
    &[data-focus],
    &[data-focus-visible] {
      /* Ensure focus outline is above other elements. A slide Nav's bar
         (.navi_nav_indicator in nav.jsx) sits one step above this value. */
      z-index: 1;
    }
    /* Stretched: the hit area is a pseudo-element covering the nearest
       positioned ancestor, so the link itself is static — in every state. A
       state rule positioning the link would shrink the hit area back to the
       label for the length of a press: pointerdown on the row, pointerup on
       the label's box, and nothing navigates.
       No z-index in any state either: it applies to a flex or grid item
       whatever its position, and a focused link would lift the area above the
       controls written after it.
       The ring goes around what Enter opens, so it is drawn on that area and
       not on the link's box, which is 0 × 0 without children. Inside the area:
       as large as its ancestor, a ring outside it is cut by the ancestor's
       overflow or clip-path. */
    &[data-stretch] {
      position: static;
      z-index: auto;
      outline-width: 0;

      &::after {
        position: absolute;
        inset: 0;
        content: "";
      }

      &[data-focus-visible]::after {
        border-radius: var(--link-border-radius);
        outline: var(--link-outline-width) solid var(--link-outline-color);
        outline-offset: calc(-1 * var(--link-outline-width));
      }
    }
    /* Readonly */
    &[data-readonly] > * {
      opacity: 0.5;
    }
    /* Disabled */
    &[data-disabled] {
      pointer-events: none;
    }
    &[data-disabled] > * {
      opacity: 0.5;
    }
    /* Reveal on interaction */
    &[data-reveal-on-interaction] {
      --anchor-spacing: 0px; /* outline width + 1px */

      display: inline-flex;
      width: round(1em, 1px);
      height: round(1em, 1px);
      /* height: 1lh; */
      margin-right: var(--anchor-spacing);
      margin-left: round(calc(-1 * calc(1em + var(--anchor-spacing))), 1px);
      align-items: center;
      justify-content: center;
      font-size: 1em;
      text-decoration: none;
      opacity: 0;
      /* The anchor link is displayed only on :hover */
      /* So we "need" a visual indicator when it's shown by focus */
      /* (even if it's focused by mouse aka not :focus-visible) */
      /* otherwise we might wonder why we see this UI element */
      &[data-focus] {
        outline-width: 2px;
      }
      &[data-hover],
      &[data-focus],
      &[data-focus-visible] {
        opacity: 1;
      }
    }

    .anchor_icon {
      margin-left: -0.1em;
    }

    /* Variants: their defaults are in the layer above. */
    &[data-variant="tab"] {
      white-space: nowrap;
      user-select: none;

      &[data-current-effect-shadow][data-href-current] {
        --x-link-box-shadow-size: 0.1em;
        --x-link-box-shadow-halo: 0.3em;
        --x-link-shadow-color: color-mix(
          in srgb,
          var(--x-link-contrasting-color) 40%,
          transparent
        );

        box-shadow:
          inset 0 var(--x-link-box-shadow-size) var(--x-link-box-shadow-halo)
            var(--x-link-shadow-color),
          inset 0 calc(-1 * var(--x-link-box-shadow-size))
            var(--x-link-box-shadow-halo) var(--x-link-shadow-color),
          inset var(--x-link-box-shadow-size) 0 var(--x-link-box-shadow-halo)
            var(--x-link-shadow-color),
          inset calc(-1 * var(--x-link-box-shadow-size)) 0
            var(--x-link-box-shadow-halo) var(--x-link-shadow-color);
      }
    }
  }

  *:hover > .navi_link[data-reveal-on-interaction] {
    opacity: 1;
  }
`;

const LinkStyleCSSVars = {
  "outlineColor": "--link-outline-color",
  "borderRadius": "--link-border-radius",
  "padding": "--link-padding",
  "paddingX": "--link-padding-x",
  "paddingY": "--link-padding-y",
  "paddingTop": "--link-padding-top",
  "paddingRight": "--link-padding-right",
  "paddingBottom": "--link-padding-bottom",
  "paddingLeft": "--link-padding-left",
  "color": "--link-color",
  "cursor": "--link-cursor",
  "textDecoration": "--link-text-decoration",
  "background": "--link-background",
  "backgroundColor": "--link-background-color",
  ":hover": {
    background: "--link-background-hover",
    backgroundColor: "--link-background-color-hover",
    color: "--link-color-hover",
    textDecoration: "--link-text-decoration-hover",
  },
  ":-navi-pressed": {
    color: "--link-color-pressed",
  },
  ":-navi-href-current": {
    background: "--link-background-current",
    backgroundColor: "--link-background-color-current",
    color: "--link-color-current",
  },
  ":-navi-selected": {
    background: "--link-background-selected",
    backgroundColor: "--link-background-color-selected",
    color: "--link-color-selected",
  },
};
// A tab tells the <Nav> around it that it became, or stopped being, the
// current one: it re-renders alone when the address moves, and the row has
// things to do about it that no render of the row would do in time — bring
// that tab into sight, move the name its bar wears (see nav.jsx). Said after
// the commit, once the tab's current state is on the DOM, where the row reads
// it.
const useTellNavCurrent = (nav, current) => {
  const tabCurrentChanged = nav?.tabCurrentChanged;
  useLayoutEffect(() => {
    if (!tabCurrentChanged) {
      return undefined;
    }
    tabCurrentChanged();
    return tabCurrentChanged;
  }, [tabCurrentChanged, current]);
};

const LinkPseudoClasses = [
  ":hover",
  ":active",
  ":-navi-pressed",
  ":focus",
  ":focus-visible",
  ":read-only",
  ":disabled",
  ":visited",
  ":-navi-loading",
  ":-navi-href-internal",
  ":-navi-href-external",
  ":-navi-href-anchor",
  ":-navi-href-current",
  ":-navi-selected",
];
const LinkPseudoElements = ["::-navi-loader", "::-navi-indicator"];

/**
 * An anchor (`<a>`) rendered as a navi control: it carries the full control
 * facade (name/value, pseudo-state, disabled/readOnly/loading, selection when
 * inside a `SelectionContext`) on top of the native link behavior, plus
 * navi-specific styling hooks and href-derived state.
 *
 * Href-derived behavior (all computed from `href`, recomputed on navigation):
 * - internal vs external target (`data-href-internal`/`data-href-external`),
 *   with `target`/`rel` auto-defaulted unless explicitly set: `_blank` for a
 *   page of another site (`http:`/`https:`), `noopener noreferrer` for any
 *   external address, nothing otherwise.
 * - "current page" detection (`data-href-current`, `aria-current="page"`).
 * - anchor links (`href` starting with `#`) get `data-href-anchor`.
 * - an automatic end icon for `tel:`/`sms:`/`mailto:`/`github.com`, external
 *   (blank-target) links, and anchor links — each overridable/suppressible,
 *   and none when the link is drawn as an icon (`variant="icon"`, or children
 *   that are one `Icon` or `svg`).
 *
 * @param {object} props
 * @param {string} [props.href] - Destination. Also the default `value`, and
 *   (when `hrefFallback`) the default visible text.
 * @param {object} [props.route] - Renders via `route`
 *   instead of a raw `href`: the URL is built from the route (see
 *   `routeParams`) and "current" is derived from whether the route matches.
 * @param {object} [props.routeParams] - Params passed to `route.buildUrl`.
 * @param {boolean} [props.amend] - The link changes something about the page
 *   one is on — a step, a filter, a sheet opened over it — rather than leading
 *   to a page: its address is the one the reader is at with `routeParams`
 *   changed, the visit's `weak` params and the pairs no route declares kept
 *   (`routeParams={{ step: "recap" }}`; `{ step: undefined }` takes one out).
 *   What writing those states would make, and it follows the address. Without
 *   it, the link is built as from anywhere else, and a `weak` param it does not
 *   name is left at its default: a bar entry, "start over".
 * @param {string} [props.slide] - Makes this a tab for a slide rather than for
 *   a URL: the area of a `<SlideContainer>` it goes to. The container is the one
 *   the surrounding `<Nav slideContainer={id}>` names, and it is also what says
 *   whether this tab is the current one. Nothing is written to the URL — these
 *   are places within one screen, not pages of their own — so there is no href
 *   and the tab behaves like a button.
 * @param {string} [props.target] - Native anchor target; defaults from
 *   internal/external detection when omitted.
 * @param {string} [props.rel] - Native anchor rel; defaults to
 *   `"noopener noreferrer"` for external links when omitted.
 * @param {boolean} [props.anchor] - Marks this as an in-page anchor link:
 *   sets `data-anchor`, derives `id` from `href` (the part after `#`) when no
 *   `id` is given, drops the visited color, keeps a pointer cursor even when
 *   current, and defaults `hrefFallback` to `false` (no auto text). With no
 *   children it shows the anchor icon; give it children (e.g. `"#"`) to render
 *   those instead.
 * @param {string} [props.value] - Value emitted by the control facade
 *   (`navi_value`); defaults to `href`.
 * @param {boolean} [props.current] - Forces the "current" state: `true` on,
 *   `false` off. Left out, it is derived from the href/route.
 * @param {object|object[]} [props.currentExcept] -
 *   Route(s) inside this link's own that are NOT it: while one of them matches,
 *   the link is not current even though its route still is. A bar entry
 *   standing for a whole section, and one place under that section the entry
 *   does not stand for — settings reached from everywhere and shown over
 *   whatever the reader was on. Nothing about the routing changes: the url is
 *   in the section, only the link stops claiming "you are here".
 * @param {object|object[]} [props.currentAlso] -
 *   Route(s) other than this link's own that are it: the link is current while
 *   one of them matches, whatever its params. The other side of `currentExcept`
 *   — an entry standing for more than the one page it opens. `currentExcept`
 *   wins over it. A route link is current only while every param it names
 *   equals the address; one that stands for its route whatever the params (a
 *   tab opening the first video of a list, current on every video) names its
 *   own route here: `currentAlso={VIDEO_ROUTE}`.
 * @param {"text"|"icon"|"tab"} [props.variant] - Visual variant
 *   (`data-variant`); `"text"`/`"icon"` drop the link color/underline,
 *   `"tab"` renders a tab-like affordance.
 * @param {string} [props.color] - The link's color (`"inherit"`: the one of its
 *   surroundings). It holds once the address was visited: navi's darker
 *   visited shade is for links in navi's own color. A visited shade of this
 *   color is `--link-color-visited`. A color set by a class through
 *   `--link-color` is not seen as given, and darkens once visited: that class
 *   sets `--link-color-visited` too.
 * @param {boolean|"top"|"bottom"|"left"|"right"} [props.currentIndicator] - A
 *   bar drawn on the given edge (or bottom when `true`) while current.
 * @param {boolean|"text-shadow"|"hold-space"} [props.currentEffectBold] - Bold
 *   the label while current, without its width changing — a row of tabs must
 *   not jump when one becomes current. Which is a choice of two:
 *   - `"text-shadow"` (what `true` means): the weight is PAINTED, the glyphs
 *     drawn a hair to each side of themselves
 *     (`--link-current-effect-bold-thickness`). The label stays one piece of
 *     text, so `textContent` and anything reading it still see it once.
 *   - `"hold-space"`: the real bold face, its width held by an invisible copy
 *     of the label rendered bold underneath. True bold — and the label then
 *     appears TWICE in `textContent`, which a test asserting on the element's
 *     text reads (see `holdSpaceForStyle` in `text.jsx`).
 * @param {boolean} [props.currentEffectShadow] - Inset-shadow effect while
 *   current (used with `variant="tab"`).
 * @param {boolean|import("preact").ComponentChild} [props.startIcon] - Icon
 *   placed before the text.
 * @param {boolean|import("preact").ComponentChild} [props.endIcon] - Icon
 *   placed after the text; when omitted, an icon may be auto-chosen from the
 *   href (see above).
 * @param {boolean|import("preact").ComponentChild} [props.blankTargetIcon] -
 *   Override/suppress the auto external-link icon.
 * @param {boolean|import("preact").ComponentChild} [props.anchorIcon] -
 *   Controls the auto anchor icon shown for a childless anchor link:
 *   `true`/`undefined` uses the default chain SVG, `false` suppresses it, any
 *   other node replaces it. To render a plain `#` instead, prefer writing it as
 *   the link's children (`<Link anchor href="#x">#</Link>`).
 * @param {boolean|import("preact").ComponentChildren} [props.badge] - A mark
 *   across the top-right corner of the link saying something waits where it
 *   leads (a menu entry with a task to do). `true` draws a dot; anything else
 *   is drawn there as given. A `stretch` link marks the corner of its press
 *   area. On an icon the link holds, put `badge` on the `<Icon>`. Same mark and
 *   variables as Button's `badge`.
 * @param {string} [props.badgeLabel] - What the mark means, joined to the
 *   link's name (to its `aria-label` when it has one). Without it the mark is
 *   silent.
 * @param {boolean} [props.revealOnInteraction] - Hide the link until its
 *   container is hovered/focused (`data-reveal-on-interaction`), floating it
 *   out of flow — the "#" anchor-on-hover pattern (e.g. inside a `Title`).
 * @param {boolean} [props.stretch] - The press area is the nearest positioned
 *   ancestor, not the link's own box (`data-stretch`): a row that leads
 *   somewhere as a whole while only its name is the link — a button next to the
 *   name cannot live inside an `<a>`. The ancestor to cover says so itself
 *   (`<List.Item relative>`, `<Box relative>`), and nothing in between may be
 *   positioned; navi's `Text` is not. A control in the row that keeps its own
 *   press sits above the area when it is positioned and comes after the link
 *   (navi's `Button` is positioned); one written before the link is raised
 *   with a `z-index`. The link is never positioned itself, in any state. The
 *   focus ring is drawn inside the press area and cannot read the ancestor's
 *   radius: a rounded ancestor repeats it on the link
 *   (`<Link stretch borderRadius="m">`).
 * @param {boolean} [props.hrefFallback] - Use `href` as the visible text when
 *   no children are given; defaults to `true` unless `anchor`, or the link is
 *   named by `aria-label`/`aria-labelledby`.
 * @param {string|{type?: string, duration?: number|string, direction?: "forward"|"back"}} [props.routeTransition] -
 *   What pressing THIS link asks of a route transition, for that one
 *   navigation: a type name (`"slide-x"`, `"none"`, …), or an object to also
 *   say the pace or which way it plays. It overrides field by field what
 *   `defineRouteTransition` wrote for the pair — `{ direction: "back" }` keeps
 *   the pair's movement and only turns it round, which is what the rare way
 *   round a pair usually needs. Said nowhere else, the relations answer as
 *   they always do. `"none"` is no movement between pages at all: the
 *   transition cuts, and a `<RouteTravel>` row the press moves lands on its
 *   page without its travel.
 * @param {boolean} [props.pressableDuringRouteTransition] - Keep answering
 *   presses while a route transition plays. Everything a movement photographs
 *   goes deaf to the pointer for its whole length — a captured element is not
 *   painted where it stands, so nothing hit-tests to it — which is right for
 *   the pages and wrong for the door that opened them: a control in a bar the
 *   two states share is standing exactly where its picture is drawn, and a
 *   press on it is aimed at what the reader can see. A permission: navi hands
 *   the press over only when, for the movement playing, the control stands
 *   where it is drawn — in a bar both states share — never when its bar
 *   travels with a page (the same bar can do either, depending on the two
 *   pages), under a popup's picture, or out of reach of an open modal. The
 *   press is then lost rather than handed to what ends up under the finger.
 * @param {boolean} [props.replace] - Go to the destination by TAKING THE PLACE
 *   of the current history entry instead of stacking onto it: the link stays a
 *   link (an address, a middle click, the keyboard, `aria-current`), only the
 *   way there changes. What a row of tabs wants — the neighbour is a lateral
 *   move, not a step deeper, so the whole row weighs one entry and the back
 *   button leaves by where the reader came in.
 * @param {boolean} [props.asReturn] - The press is a return by meaning, though
 *   it stacks a new entry: the page lands where its address was last left —
 *   the document's offset, the positions its lists kept — as a back would
 *   bring it, instead of opening at its top. For an entry leading back to a
 *   screen whose address names where one was reading (a bar entry to a thread
 *   at `?at=<item>`). An address never left lands at the top as usual.
 * @param {string|{id: string, type?: "push"|"replace"}} [props.open] - Lands
 *   with one of the destination's popups open, named the way its `navState`
 *   names it (`open={{ id: "results", type: "push" }}`): the page's entry,
 *   then the popup's own as its opening would write it, so closing it leaves
 *   the reader on the page and Back then leaves the page. A popup whose open
 *   state is a url param needs none of this: it is in the address.
 * @param {boolean} [props.document] - The address is ANOTHER DOCUMENT of this
 *   origin — an admin panel, a status page, anything built as its own entry
 *   point — so the press is left to the browser and loads that page. Without
 *   it navi routes every same-origin address it can intercept, and one no
 *   route matches lands on the app's not-found screen. Said rather than
 *   guessed: "no route matches" is also what a typo in an in-app url looks
 *   like, and that one must show the not-found screen instead of silently
 *   reloading the app. The element stays a real link — an address in the
 *   status bar, a middle click, "open in new tab" — which is what navigating
 *   from an `action` costs; `target="_blank"` is a different thing, a new tab.
 *   Nothing is prefetched on the way there: the routes do not lead there.
 * @param {boolean} [props.prefetch=true] Fetch the code of where this leads when the
 *   pointer or the focus arrives, ahead of the press (see
 *   docs/dynamic_import.md): the route actions that ask nothing of the
 *   address — a page's code, a read without params — are prerun; one keyed by
 *   a param waits for the arrival. `false` for a destination not worth
 *   fetching on a hover.
 * @param {string} [props.command] - What the press asks of a control around
 *   the link — `"--navi-close"` on a link that leaves the sheet it is in.
 *   Triggered on the press, before the navigation. A popup it closes that
 *   keeps its open state in the history entry (`navState`) or in a `signal`
 *   is closed on the entry the navigation leads to: Back finds it open.
 * @param {Function} [props.action] - Work the press runs, before the
 *   navigation. Nothing waits for it — not the navigation, not `command`: what
 *   the next page must find has to be written synchronously (a draft in a
 *   signal), and a request goes on its own while the page changes. Work that
 *   decides the destination navigates itself, from a `<Button action>`.
 * @param {boolean} [props.preventDefault] - Call `event.preventDefault()` on
 *   click (navigation suppressed; `onClick` still runs).
 * @param {(event: MouseEvent) => void} [props.onClick]
 * @param {import("preact").ComponentChildren} [props.children] - Link content;
 *   falls back to the route's relative URL / `href` per the rules above.
 * @param {string} [props.name] - Control facade name (links may be nameless).
 * @param {boolean} [props.disabled]
 * @param {boolean} [props.readOnly]
 */
export const Link = (props) => {
  import.meta.css = css;

  if (props.route) {
    return <LinkWithRoute {...props} />;
  }
  if (import.meta.dev && (props.currentExcept || props.currentAlso)) {
    console.warn(
      `currentExcept/currentAlso amend what the link's own route says about being current, so they need a "route" prop.`,
    );
  }
  if (import.meta.dev && props.amend) {
    console.warn(
      `amend changes the params of the address a route builds, so it needs a "route" prop.`,
    );
  }
  return <LinkPlain {...props} />;
};
const LinkWithRoute = ({
  route,
  routeParams,
  amend,
  current,
  currentExcept,
  currentAlso,
  children,
  // Kept out of `rest`: spread after the route's url, an `href={undefined}`
  // riding along would erase it.
  href,
  ...rest
}) => {
  if (import.meta.dev) {
    assertRoute(route);
    if (href !== undefined) {
      console.warn(
        `A link with a "route" ignores its "href" (${href}): the route builds the address.`,
      );
    }
  }
  const url = route.buildUrl(routeParams, { amend });
  if (import.meta.dev) {
    for (const amendingRoute of [currentExcept, currentAlso].flat()) {
      if (amendingRoute) {
        assertRoute(amendingRoute);
      }
    }
  }
  const linkMatching = useRouteCurrent(route, routeParams, {
    except: currentExcept,
    also: currentAlso,
  });
  // Always a boolean from here: LinkPlain takes a given `current` as the
  // answer, so an href matching the address cannot relight what
  // currentExcept turned off.
  const innerCurrent = current ?? linkMatching;

  // What a childless link shows is LinkPlain's call (hrefFallback); a route
  // only says it the way its pattern writes it, not as the resolved href.
  return (
    <Link
      href={url}
      hrefText={route.buildRelativeUrl(routeParams, { amend })}
      current={innerCurrent}
      {...rest}
    >
      {children}
    </Link>
  );
};

const LinkPlain = (props) => {
  const defaultRef = useRef();
  props.ref = props.ref || defaultRef;
  const {
    href,
    target,
    rel,
    anchor,
    slide,
    value = href,

    // visual
    variant,
    current,
    currentIndicator,
    currentEffectBold,
    currentEffectShadow,
    blankTargetIcon,
    anchorIcon,
    startIcon,
    endIcon,
    badge,
    badgeLabel,
    revealOnInteraction = false,
    stretch,
    // The address stands in for a missing name: a link named by aria-label
    // (laid over a photo, a card) has one, and shows nothing.
    hrefFallback = !anchor &&
      props["aria-label"] === undefined &&
      props["aria-labelledby"] === undefined,
    hrefText = href,
    routeTransition,
    pressableDuringRouteTransition,
    replace,
    asReturn,
    open,
    document: isDocument,
    prefetch = true,

    children,
  } = props;
  // The anchor is named after its fragment: `#x`, or `/page#x`.
  const hashIndex = href ? href.indexOf("#") : -1;
  if (anchor && !props.id && hashIndex > -1) {
    props.id = href.slice(hashIndex + 1);
  }
  // A document link leads out of the routes, so there is nothing there to
  // prefetch — and the address would otherwise be preloaded against the very
  // routes it is escaping.
  usePreloadOnIntent(props.ref, href, isDocument ? false : prefetch);

  const selectionContext = useContext(SelectionContext);
  const nav = useContext(NavContext);
  const visited = useIsVisited(href);
  const { selection, selectionController } = selectionContext || {};
  const { selected } = useSelectableElement(props.ref, {
    selection,
    selectionController,
  });

  const [controlRootProps, controlHostProps] = useControlProps(props, {
    controlType: "link",
  });
  const { basePseudoState } = controlHostProps;
  const readOnly = basePseudoState[":read-only"];
  const disabled = basePseudoState[":disabled"];
  const loading = basePseudoState[":-navi-loading"];
  const shouldDimColor = readOnly || disabled;
  useDimColorWhen(props.ref, shouldDimColor);
  // Re-rendered when one of these flips, not at every address write (see
  // useHrefTargetFlag). Whether the href leaves the site does not depend on
  // the address.
  // Not followed when it cannot decide: a link told whether it is current (a
  // route link always is, see LinkWithRoute), a tab for a slide.
  const isCurrent = useHrefTargetFlag(href, "isCurrent", {
    enabled: current === undefined && !slide,
  });
  const isAnchor = useHrefTargetFlag(href, "isAnchor");
  const { isSameSite } = getHrefTargetInfo(href, documentUrlSignal.peek());
  // A tab that is a SLIDE is current when the container is on it — which the
  // <Nav> around reads off that container, so nothing here has to be told.
  const innerCurrent =
    current ?? (slide ? nav?.currentSlideArea === slide : isCurrent);
  useTellNavCurrent(nav, innerCurrent);
  controlHostProps.basePseudoState = {
    ...basePseudoState,
    ":visited": visited,
    ":-navi-href-internal": isSameSite,
    ":-navi-href-external": !isSameSite,
    ":-navi-href-anchor": isAnchor,
    ":-navi-href-current": innerCurrent,
    ":-navi-selected": selected,
  };

  const innerTarget =
    target === undefined
      ? getDefaultHrefTarget(href, documentUrlSignal.peek())
      : target;
  const innerRel =
    rel === undefined ? (isSameSite ? undefined : "noopener noreferrer") : rel;

  let innerEndIcon;
  if (endIcon === undefined) {
    // The automatic icons gloss a text with where it leads: a link drawn as an
    // icon already says it (a handset in a tel: link would get a second one).
    // What the caller gives in their place still shows.
    if (variant === "icon" || isOneIcon(children)) {
      innerEndIcon = innerTarget === "_blank" ? blankTargetIcon : anchorIcon;
    }
    // Check for special protocol or domain-specific icons first
    else if (href?.startsWith("tel:")) {
      innerEndIcon = (
        <Icon>
          <PhoneSvg />
        </Icon>
      );
    } else if (href?.startsWith("sms:")) {
      innerEndIcon = (
        <Icon>
          <LinkSmsSvg />
        </Icon>
      );
    } else if (href?.startsWith("mailto:")) {
      innerEndIcon = (
        <Icon>
          <EmailSvg />
        </Icon>
      );
    } else if (isGithubHref(href)) {
      innerEndIcon = (
        <Icon>
          <LinkGithubSvg />{" "}
        </Icon>
      );
    }
    // Fall back to default icon logic
    else if (innerTarget === "_blank") {
      if (blankTargetIcon === undefined) {
        innerEndIcon = (
          <Icon>
            <LinkBlankTargetSvg />{" "}
          </Icon>
        );
      } else {
        innerEndIcon = blankTargetIcon;
      }
    } else if (isAnchor) {
      if (anchorIcon === undefined) {
        if (anchor) {
          if (children) {
            // keep innerEndIcon unset, we got children
          } else {
            innerEndIcon = <Icon>#</Icon>;
          }
        } else {
          innerEndIcon = (
            <Icon className="anchor_icon" textAnchor="char-bottom" size="xs">
              <ArrowTurnRightDownSvg />
            </Icon>
          );
        }
      } else {
        innerEndIcon = anchorIcon;
      }
    } else {
      innerEndIcon = anchorIcon;
    }
  } else {
    innerEndIcon = endIcon;
  }

  // What this link asks of a route transition, worn as an attribute so that
  // the navigation reads it off the element being pressed (see
  // route_transition_request.js, which owns the name and does the reading).
  const routeTransitionRequest = writeRouteTransitionRequest(routeTransition);

  // Which way this link goes to the place it aims at, worn as an attribute so
  // that whoever answers the press reads it off the anchor (see
  // link_replace.js, which owns the name and does the reading).
  const replaceRequest = replace ? { [LINK_REPLACE_ATTRIBUTE]: "" } : null;
  // Same mouth for a push that is a return (see link_return.js).
  const returnRequest = asReturn ? { [LINK_RETURN_ATTRIBUTE]: "" } : null;
  // And for a page reached with one of its popups open (see link_open.js).
  const openRequest =
    open === undefined ? null : { [LINK_OPEN_ATTRIBUTE]: JSON.stringify(open) };

  // That this address is another document is the link's to say, worn where the
  // interception looks for it (see link_document.js).
  const documentRequest = isDocument ? { [LINK_DOCUMENT_ATTRIBUTE]: "" } : null;

  // `0` is content: only no content at all falls back to the address.
  const hasChildren =
    children !== undefined &&
    children !== null &&
    children !== false &&
    children !== "";
  const innerChildren = hasChildren
    ? children
    : hrefFallback
      ? hrefText
      : children;
  const startIconEl = startIcon;
  const endIconEl = innerEndIcon;
  const badgeLabelling = resolveBadgeLabel({
    badge,
    badgeLabel,
    ariaLabel: props["aria-label"],
  });

  // Bold by painting the glyphs unless asked for the bold face itself, because
  // that one costs a second copy of the label in the element's text (see the
  // css above).
  const currentEffectBoldTechnique =
    currentEffectBold === true ? "text-shadow" : currentEffectBold || undefined;

  // Where the bar goes: said here, or once for the whole row by the <Nav>
  // around this link.
  const currentIndicatorAsked = currentIndicator ?? nav?.currentIndicator;
  const currentIndicatorPosition =
    currentIndicatorAsked === true ? "bottom" : currentIndicatorAsked;
  const currentIndicatorEl =
    currentIndicatorPosition === "left" ||
    currentIndicatorPosition === "right" ||
    currentIndicatorPosition === "top" ||
    currentIndicatorPosition === "bottom" ? (
      <LinkCurrentIndicator />
    ) : null;

  const { onClick, preventDefault } = props;
  // Travelling there is the container's business, said as the command anything
  // else in the page would say it with: the tab knows the name of a slide and
  // the id of the box, and nothing more about either.
  const goToSlide = (element, event) => {
    triggerNaviCommand(element, `--navi-go-to-slide:${slide}`, event);
  };

  return (
    <Text
      as="a"
      color={anchor && !innerChildren ? "inherit" : undefined}
      {...controlRootProps}
      {...controlHostProps}
      // Everything this component reads for itself is taken off the way out:
      // what is left goes on the element, and a prop that means something here
      // means nothing to an <a>. Written one by one rather than pulled out of
      // props with a rest, because props is also what the control layer above
      // was handed.
      preventDefault={undefined}
      anchor={undefined}
      slide={undefined}
      revealOnInteraction={undefined}
      stretch={undefined}
      variant={undefined}
      current={undefined}
      currentExcept={undefined}
      currentAlso={undefined}
      currentIndicator={undefined}
      currentEffectBold={undefined}
      currentEffectShadow={undefined}
      blankTargetIcon={undefined}
      anchorIcon={undefined}
      startIcon={undefined}
      endIcon={undefined}
      badge={undefined}
      badgeLabel={undefined}
      {...(badgeLabelling.ariaLabel
        ? { "aria-label": badgeLabelling.ariaLabel }
        : null)}
      hrefFallback={undefined}
      hrefText={undefined}
      routeTransition={undefined}
      pressableDuringRouteTransition={undefined}
      replace={undefined}
      asReturn={undefined}
      open={undefined}
      document={undefined}
      prefetch={undefined}
      {...routeTransitionRequest}
      {...(pressableDuringRouteTransition
        ? { [PRESSABLE_ATTRIBUTE]: "" }
        : null)}
      {...replaceRequest}
      {...returnRequest}
      {...openRequest}
      {...documentRequest}
      // The control's own handlers first — the interaction gate, the caller's
      // onClick/onKeyDown, the command and the action — then what only a link
      // does. Written over the spread above, so they have to be called here.
      onClick={(e) => {
        controlHostProps.onClick(e);
        if (slide && !e.defaultPrevented) {
          goToSlide(e.currentTarget, e);
        }
        if (preventDefault) {
          e.preventDefault();
        }
      }}
      // A tab with no href is not a link the browser knows how to press: it is
      // focusable because it says so (tabIndex below) and it answers the two
      // keys a button answers, since that is what it behaves like.
      onKeyDown={(e) => {
        controlHostProps.onKeyDown(e);
        if (!slide || e.defaultPrevented) {
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          goToSlide(e.currentTarget, e);
        }
      }}
      href={href}
      rel={innerRel}
      target={innerTarget === "_self" ? undefined : innerTarget}
      // Which slide this tab is, and which box to say it to: read by the <Nav>
      // around it to place the row's own bar, and by the command above to find
      // the container across the document.
      data-slide-target={slide}
      commandfor={slide ? nav?.slideContainer : undefined}
      aria-controls={slide ? nav?.slideContainer : undefined}
      tabIndex={slide ? (props.tabIndex ?? 0) : props.tabIndex}
      role={slide ? "tab" : props.role}
      // The same reading the paint uses: what the link claims about being
      // where the reader is has to be one claim, said to the eye and to a
      // screen reader alike. A slide is not a page — that tab says it with
      // aria-selected below.
      aria-current={!slide && innerCurrent ? "page" : undefined}
      aria-selected={
        slide ? innerCurrent : selectionContext ? selected : undefined
      }
      data-value-event="navi_value"
      onnavi_value={(e) => {
        e.detail.setValue(value);
      }}
      holdSpaceForStyle={
        currentEffectBoldTechnique === "hold-space"
          ? { fontWeight: "bold" }
          : undefined
      }
      preventSpaceUnderlines
      // A trailing icon (the anchor arrow, the blank-target one) belongs to the
      // text it follows: without this the browser may break the line right
      // before it and leave it alone under a link long enough to wrap.
      attachLastChild={Boolean(endIconEl)}
      // Visual
      data-variant={variant}
      data-color-given={props.color === undefined ? undefined : ""}
      data-current-effect-bold={currentEffectBoldTechnique}
      data-current-effect-shadow={currentEffectShadow ? "" : undefined}
      data-current-indicator-position={currentIndicatorPosition}
      data-anchor={anchor ? "" : undefined}
      data-interactive={
        onClick || props.command || props.action ? "" : undefined
      }
      data-reveal-on-interaction={revealOnInteraction ? "" : undefined}
      data-stretch={stretch ? "" : undefined}
      baseClassName="navi_link"
      styleCSSVars={LinkStyleCSSVars}
      pseudoClasses={LinkPseudoClasses}
      pseudoElements={LinkPseudoElements}
      childrenOutsideFlow={
        <>
          <LoadingOutline
            loading={loading}
            inset={1}
            color="var(--link-loader-color)"
          />
          {currentIndicatorEl}
          <BadgeMark badge={badge} />
          {badgeLabelling.labelElement}
        </>
      }
    >
      {startIconEl}
      {innerChildren}
      {endIconEl}
    </Text>
  );
};

// Named by the <Nav> around the link when the link is current, from its CSS:
// that is what makes the bar glide from one tab to the next (see nav.jsx).
const LinkCurrentIndicator = () => {
  return <span className="navi_current_indicator" />;
};
markAsOutsideTextFlow(LinkCurrentIndicator);

// Children that are one icon and nothing else: navi's Icon, or an svg written
// as is. An svg drawn by a component of the app's cannot be told from here:
// that link says it with variant="icon".
const isOneIcon = (children) => {
  const items = toChildArray(children);
  if (items.length !== 1) {
    return false;
  }
  const [only] = items;
  return (
    typeof only === "object" && (only.type === Icon || only.type === "svg")
  );
};

// A link to GitHub by its host, not by a substring a path may hold.
const isGithubHref = (href) => {
  if (!href) {
    return false;
  }
  let hostname;
  try {
    hostname = new URL(href, window.location.href).hostname;
  } catch {
    return false;
  }
  return hostname === "github.com" || hostname.endsWith(".github.com");
};
