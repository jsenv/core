import { useContext } from "preact/hooks";

import { Box, BoxForwardedPropsContext } from "../../box/box.jsx";
import { splitSides } from "../../box/box_style_util.js";
import { BadgeMark, resolveBadgeLabel } from "../../graphic/badge_mark.jsx";
import { LoadingOutline } from "../../graphic/loading/loading_outline.jsx";
import {
  usePreloadOnIntent,
  usePreloadOpeningOnPress,
} from "../../nav/use_preload_on_intent.js";
import { LINK_DOCUMENT_ATTRIBUTE } from "../../nav/browser_integration/link_document.js";
import { LINK_OPEN_ATTRIBUTE } from "../../nav/browser_integration/link_open.js";
import { LINK_REPLACE_ATTRIBUTE } from "../../nav/browser_integration/link_replace.js";
import { LINK_RETURN_ATTRIBUTE } from "../../nav/browser_integration/link_return.js";
import { PRESSABLE_ATTRIBUTE } from "../../nav/transition_press.js";
import { writeRouteTransitionRequest } from "../../nav/route_transition_request.js";
import { Text, markAsOutsideTextFlow } from "../../text/text.jsx";
import { ControlChildrenWrapper, useControlProps } from "../control_hooks.jsx";

/**
 * We need the content to visually shrink (scale down) but the button interactive area MUST remain intact
 * Otherwise a click on the edges of the button cannot not trigger the click event (mouseup occurs outside the button)
 **/

/**
 * We have to re-define the CSS of button because getComputedStyle(button).borderColor returns
 * rgb(0, 0, 0) while being visually grey in chrome
 * So we redefine chrome styles so that loader can keep up with the actual color visible to the user
 */
const css = /* css */ `
  @layer navi {
    .navi_button {
      --button-border-radius: var(--navi-control-border-radius);
      --button-border-width: var(--navi-control-border-width);
      /* The name a Group reads its members' border width under (group.jsx). */
      --border-width: var(--button-border-width);
      --button-cta-background-color: var(--navi-accent-color);
      /* Focus outline */
      --button-outline-width: var(--navi-focus-outline-width);
      --button-outline-offset: calc(-0.5 * var(--button-outline-width));
      --button-outline-color: var(--navi-focus-outline-color);
      /* Focus outline end */
      --button-padding-x-default: var(--navi-button-padding-x-default);
      --button-padding-y-default: var(--navi-button-padding-y-default);
      --button-loader-color: var(--navi-loader-color);
      --button-border-color: var(--navi-control-border-color);
      --button-background-color: var(--navi-button-background-color);
      --button-color: currentColor;
      --button-cursor: pointer;
      --button-font-size: var(--navi-control-font-size);
      --button-font-family: var(
        --navi-button-font-family,
        var(--navi-control-font-family, inherit)
      );

      /* Hover */
      --button-border-color-hover: color-mix(
        in srgb,
        var(--button-border-color) 70%,
        black
      );
      --button-background-color-hover: color-mix(
        in srgb,
        var(--button-background-color) 95%,
        black
      );
      --button-color-hover: var(--button-color);
      /* Current: the button points at the page one is already on. Nothing by
         default — it is a nav item that wants to say so, not every button. */
      --button-border-color-current: var(--button-border-color);
      --button-background-color-current: var(--button-background-color);
      --button-color-current: var(--button-color);
      /* Applied: a --navi-update shortcut whose value is the one its target
         holds. Nothing by default either — the app says how its shortcuts
         show it. */
      --button-border-color-applied: var(--button-border-color);
      --button-background-color-applied: var(--button-background-color);
      --button-color-applied: var(--button-color);
      /* Pressed */
      --button-border-color-pressed: color-mix(
        in srgb,
        var(--button-border-color) 90%,
        black
      );
      /* Readonly */
      /* Fading toward the surface, not toward white: "washed out" means
         closer to the paper behind the button, whatever color that paper is
         (white here IS the surface only in the light theme). */
      --button-border-color-readonly: color-mix(
        in srgb,
        var(--button-border-color) 30%,
        var(--navi-surface-color)
      );
      --button-background-color-readonly: var(--button-background-color);
      --button-color-readonly: color-mix(
        in srgb,
        var(--button-color) 30%,
        transparent
      );
      /* Disabled */
      --button-border-color-disabled: var(--button-border-color-readonly);
      --button-background-color-disabled: var(
        --button-background-color-readonly
      );
      --button-color-disabled: var(--button-color-readonly);

      /* Here to be easy to override */
      /* Layered, this one and the typography below: display so box.jsx's
         unlayered [navi-box-flow] can put the button inline-flex, the font,
         its spacing and the line so an app's own button typography wins
         without having to go through the --button-* variables. */
      display: inline-block;
      /* The browser gives a <button> a font of its own, weight, slant and
         spacing included, where an <a> drawn as a button takes the page's:
         handed down by hand, so a label is written as its container says.
         First, because the shorthand sets the size, the face and the line
         too, and those three are the control's. */
      font: inherit;
      font-size: var(--button-font-size);
      font-family: var(--button-font-family);
      /* A form control comes with a line of its own from the browser, and that
         line is "normal": a label holding an emoji would then be taller than
         the same label without one. The page's line, like the page's font. */
      line-height: var(--navi-control-line-height);
      word-spacing: inherit;
      letter-spacing: inherit;
      /* What a touch may do on a button that says nothing else: a tap, at
         once (no double-tap zoom to wait for). Layered, because it is not
         paint: an interaction declared on the button (a swipe, a hold that
         follows the finger) says what a touch may do there, and its rule has
         to win (see interaction_press.js). */
      touch-action: manipulation;
    }

    /* A variant states what the caller did NOT: the frameless ones below move
       the DEFAULTS (--button-*) and never the resolved values (--x-button-*),
       so a backgroundColor/background/borderColor prop — which lands inline on
       this same element — still wins, and so does an app's own rule on the
       button, as it does over the defaults above. The per-state defaults are
       re-pointed at the base one too, otherwise the formulas above (hover = 5%
       black over the background, readonly = the same) would repaint a box the
       variant just took away. */

    /* discrete: background on hover, and nothing else — no box at rest (and no
       shrink where a pointer can hover, see below). */
    .navi_button[data-variant="discrete"] {
      --button-border-width: 0;
      --button-border-color: transparent;
      --button-border-color-hover: var(--button-border-color);
      --button-border-color-current: var(--button-border-color);
      --button-border-color-readonly: var(--button-border-color);
      --button-border-color-disabled: var(--button-border-color);
      --button-background-color: transparent;
      /* The hover wash is mixed INTO the background instead of replacing it:
         over the transparent default it is exactly the 8% of currentColor it
         has always been, and over a backgroundColor the caller gave it darkens
         that color rather than erasing it. */
      --button-background-color-hover: color-mix(
        in srgb,
        currentColor 8%,
        var(--button-background-color)
      );
      --button-background-color-readonly: var(--button-background-color);
      --button-background-color-disabled: var(--button-background-color);
    }
    /* bare: no frame at all — no border, no background even on hover, no
       padding, and the page's typography. For a control whose own drawing IS
       the button (a carousel bullet, a swatch, a badge), where a box around it
       would be the button showing through the only thing one is supposed to
       see. It stays a button in every other way: focusable, ringed on focus,
       commandable. */
    .navi_button[data-variant="bare"] {
      --button-padding-x-default: 0;
      --button-padding-y-default: 0;
      --button-border-width: 0;
      --button-border-color: transparent;
      --button-border-color-hover: var(--button-border-color);
      --button-border-color-current: var(--button-border-color);
      --button-border-color-readonly: var(--button-border-color);
      --button-border-color-disabled: var(--button-border-color);
      --button-background-color: transparent;
      --button-background-color-hover: var(--button-background-color);
      --button-background-color-readonly: var(--button-background-color);
      --button-background-color-disabled: var(--button-background-color);

      /* The drawing is the caller's, so it is written on the page's line at
         the page's size, aligned as the page aligns — the control font, the
         control line and the centred label belong to the drawings navi makes,
         which this one is not (a sentence wrapping in it would be centred).
         Layered like the button's own font: a rule of the app's own still
         wins. */
      font-size: inherit;
      font-family: inherit;
      text-align: inherit;
      line-height: inherit;
    }
    /* discrete-border: border on hover (drawn outside the layer, below) */
    .navi_button[data-variant="discrete-border"] {
      --button-background-color: transparent;
      --button-background-color-hover: var(--button-background-color);
      --button-background-color-readonly: var(--button-background-color);
      --button-background-color-disabled: var(--button-background-color);
    }
    /* border variant: no background, border only */
    .navi_button[data-variant="border"] {
      --button-background-color: transparent;
      --button-background-color-hover: color-mix(
        in srgb,
        currentColor 8%,
        var(--button-background-color)
      );
      --button-background-color-readonly: var(--button-background-color);
      --button-background-color-disabled: var(--button-background-color);
    }
    .navi_button[data-icon] {
      --button-padding: 0;
    }
    /* An svg with no size of its own, drawn in an icon button as navi's Icon
       draws one: 1em. Unsized, it has nothing to measure against once the
       button shrinks to fit its content (absolutely positioned, alone in a
       row), and the button comes out 0 × 0. Layered: a class sizing the svg
       wins. */
    .navi_button[data-icon] .navi_button_content > svg:not([width], [height]) {
      width: round(1em, 1px);
      height: round(1em, 1px);
    }
    /* An image laid straight in the button takes its corners, for a button whose
       face is a picture. Layered: css cannot tell that image from one drawn
       beside a label (a text next to it is no sibling a selector sees), so a
       class giving the image corners of its own, an avatar's round, wins. */
    .navi_button_content > img {
      border-radius: inherit;
    }
    /* cta: call-to-action — a filled button whose border matches its fill.
       Like the variants above it moves the DEFAULTS, so a backgroundColor /
       borderColor / color prop still wins; and its per-state formulas are
       re-pointed at the base variables, so they compose with whatever color it
       ends up filled with. A CTA lightens toward white where an ordinary
       button darkens toward black: it is already the darkest thing around. */
    .navi_button[data-cta] {
      --button-background-color: var(--button-cta-background-color);
      --button-border-color: var(--button-cta-background-color);
      --button-color: white;
      --button-background-color-hover: color-mix(
        in srgb,
        var(--button-background-color) 85%,
        white
      );
      --button-border-color-hover: color-mix(
        in srgb,
        var(--button-border-color) 85%,
        white
      );
      --button-background-color-readonly: color-mix(
        in srgb,
        var(--button-background-color) 50%,
        white
      );
      --button-border-color-readonly: color-mix(
        in srgb,
        var(--button-border-color) 50%,
        white
      );
      --button-background-color-disabled: color-mix(
        in srgb,
        var(--button-background-color) 40%,
        white
      );
      --button-border-color-disabled: color-mix(
        in srgb,
        var(--button-border-color) 40%,
        white
      );
      --button-color-disabled: color-mix(
        in srgb,
        var(--button-color) 60%,
        transparent
      );
    }

    /* The browser's own button look, taken away: navi draws the button in its
       frame — or, under contentDisplay="contents", the button's own box is the
       caller's drawing from edge to edge. In the layer, so a caller's border,
       padding or background on the button wins at any weight, whichever sheet
       came last. */
    .navi_button {
      padding: 0;
      background: none;
      border: none;
    }
    /* What the browser gives a <button> and not an <a>: a label centred.
       Layered as the browser's own is, so the bare variant above and an app's
       rule both win over it. */
    a.navi_button {
      text-align: center;
    }
  }

  a.navi_button {
    text-decoration: none;
  }

  .navi_button {
    --x-button-outline-offset: var(--button-outline-offset);
    --x-button-border-color: var(--button-border-color);
    /* The shorthand wins over the parts when it is given, which is what makes
       border="none" remove the line: the parts alone can only ever describe
       a border, never the absence of one. */
    --x-button-border: var(
      --button-border,
      var(--button-border-width) solid var(--x-button-border-color)
    );
    --x-button-background: var(--button-background);
    --x-button-background-color: var(--button-background-color);
    --x-button-color: var(--button-color);
    --x-button-cursor: var(--button-cursor);

    position: relative;
    box-sizing: border-box;
    color: var(--x-button-color);
    /* Squared from the outside, corner by corner: a Group asks the member it
       joins for square corners along the seam, and the button it means may
       arrive wrapped (in a tooltip, in a link), so the ask travels down as
       inherited custom properties rather than as a selector aimed at the
       button. Each corner falls back to the button's own radius when nothing
       asks for anything. */
    border-top-left-radius: var(
      --x-corner-top-left-radius,
      var(--button-border-radius)
    );
    border-top-right-radius: var(
      --x-corner-top-right-radius,
      var(--button-border-radius)
    );
    border-bottom-right-radius: var(
      --x-corner-bottom-right-radius,
      var(--button-border-radius)
    );
    border-bottom-left-radius: var(
      --x-corner-bottom-left-radius,
      var(--button-border-radius)
    );
    outline: none;
    cursor: var(--x-button-cursor);
    user-select: none;

    .navi_button_hit_area {
      position: absolute;
    }

    .navi_button_content {
      /* The ask stops here: this element is the button's frame, so what is
         inside it (a popover the button opens, a button of its own) is no
         longer at the seam. */
      --x-corner-top-left-radius: initial;
      --x-corner-top-right-radius: initial;
      --x-corner-bottom-right-radius: initial;
      --x-corner-bottom-left-radius: initial;

      position: relative;
      /* Written inline rather than here (see ButtonContent): the frame follows
         the button's display, and the caller is the only one who can say
         otherwise — contentDisplay="contents" takes the frame out of the
         layout. The declaration is kept as the value that would apply anyway,
         so the rule reads as what the element is. */
      display: inherit;
      box-sizing: border-box;
      /* The button's own ratio (its aspectRatio, an app's rule on it), which
         the frame fills. Not inherited by the button itself: that would give
         it the ratio of whatever box it sits in. */
      aspect-ratio: inherit;
      width: 100%;
      height: 100%;
      padding-top: var(
        --button-padding-top,
        var(
          --button-padding-y,
          var(--button-padding, var(--button-padding-y-default))
        )
      );
      padding-right: var(
        --button-padding-right,
        var(
          --button-padding-x,
          var(--button-padding, var(--button-padding-x-default))
        )
      );
      padding-bottom: var(
        --button-padding-bottom,
        var(
          --button-padding-y,
          var(--button-padding, var(--button-padding-y-default))
        )
      );
      padding-left: var(
        --button-padding-left,
        var(
          --button-padding-x,
          var(--button-padding, var(--button-padding-x-default))
        )
      );
      /* The frame is not a layout of its own: it takes the button's whole
         flow, not just its display — a flex or grid display alone says nothing
         about the direction things run in. Without these, a button laid out in
         a column by the app's own class would keep its children in a row: the
         column would apply to the frame, which holds exactly one child. */
      flex-direction: inherit;
      flex-wrap: inherit;
      align-items: inherit;
      justify-content: inherit;
      gap: inherit;
      color: inherit;
      vertical-align: inherit;
      /* A background prop is drawn as given, in every state: the states mix
         their colors from backgroundColor or the variant's, never from the
         shorthand — a gradient over a fill is invalid as a background-color,
         which then paints transparent over the shorthand's own color. */
      background: var(--x-button-background, var(--x-button-background-color));
      border: var(--x-button-border);
      border-radius: inherit;
      outline-width: var(--button-outline-width);
      outline-color: var(--button-outline-color);
      outline-offset: var(--button-outline-offset);
      transition-property: transform;
      transition-duration: 0.25s;
      transition-timing-function: cubic-bezier(0.2, 0, 0, 1);

      .navi_button_shadow {
        position: absolute;
        inset: calc(-1 * var(--x-button-outer-width));
        border-radius: inherit;
        pointer-events: none;
      }
    }
    /* background and backgroundColor both given: the shorthand's layers over
       the color, which follows the states. */
    &[data-background-color] .navi_button_content {
      background-color: var(--x-button-background-color);
    }

    /* Current */
    &[data-href-current] {
      --x-button-border-color: var(--button-border-color-current);
      --x-button-background-color: var(--button-background-color-current);
      --x-button-color: var(--button-color-current);
    }
    /* Applied */
    &[data-applied] {
      --x-button-border-color: var(--button-border-color-applied);
      --x-button-background-color: var(--button-background-color-applied);
      --x-button-color: var(--button-color-applied);
    }
    /* Hover */
    &[data-hover] {
      --x-button-border-color: var(--button-border-color-hover);
      --x-button-background-color: var(--button-background-color-hover);
      --x-button-color: var(--button-color-hover);
    }
    /* Pressed */
    &[data-pressed] {
      --x-button-outline-color: var(--button-border-color-pressed);
    }
    &[data-pressed] {
      .navi_button_content {
        transform: scale(0.9);
        /* A transition runs with the duration of the state it goes to: 100ms
           down, 250ms back up. The press is drawn 140ms at least
           (PRESS_SHOWN_AT_LEAST in pseudo_styles.js), so the shrink lands and
           rests 40ms before going back: a quick tap plays the whole way down
           and up, never a shrink cut short. */
        transition-duration: 0.1s;
      }
    }
    &[data-pressed] {
      .navi_button_shadow {
        box-shadow:
          inset 0 3px 6px rgba(0, 0, 0, 0.2),
          inset 0 1px 2px rgba(0, 0, 0, 0.3),
          inset 0 0 0 1px rgba(0, 0, 0, 0.1),
          inset 2px 0 4px rgba(0, 0, 0, 0.1),
          inset -2px 0 4px rgba(0, 0, 0, 0.1);
      }
    }
    /* Readonly */
    &[data-readonly] {
      --x-button-border-color: var(--button-border-color-readonly);
      --x-button-background-color: var(--button-background-color-readonly);
      --x-button-color: var(--button-color-readonly);
      --x-button-cursor: default;
    }
    /* Focus */
    &[data-focus-visible] {
      --x-button-border-color: transparent;

      .navi_button_content {
        outline-style: solid;
      }
    }
    /* The frame is out of the layout (contentDisplay="contents") and draws
       nothing any more, the focus ring included — so the button wears it
       itself, around its own box, which is the caller's drawing. */
    &[data-content-display="contents"] {
      &[data-focus-visible] {
        outline: var(--button-outline-width) solid var(--button-outline-color);
        outline-offset: var(--button-outline-offset);
      }
    }
    /* Disabled */
    &[data-disabled] {
      --x-button-border-color: var(--button-border-color-disabled);
      --x-button-background-color: var(--button-background-color-disabled);
      --x-button-color: var(--button-color-disabled);
      --x-button-cursor: default;

      /* Remove pressed effects */
      .navi_button_content {
        transform: none;

        .navi_button_shadow {
          box-shadow: none;
        }
      }
    }
    /* Callout (info, warning, error) */
    &[data-callout] {
      --x-button-border-color: var(--callout-color);
    }

    /* Variants: their defaults are in the layer above. */

    /* discrete: no shrink when pressed where a pointer can hover. What is
       drawn IS the content (a chevron, a number, a word), and shrinking it
       under a cursor reads as the content itself flinching rather than as a
       button being pressed; the wash on hover is what answers the press there.
       A touch screen has no hover, so the shrink stays: it is the only answer
       a finger gets. */
    &[data-variant="discrete"] {
      @media (hover: hover) {
        &[data-pressed] {
          .navi_button_content {
            transform: none;
          }
        }
      }
    }
    /* bare: no shrink at all — the drawing is the caller's, not a button's. */
    &[data-variant="bare"] {
      &[data-pressed] {
        .navi_button_content {
          transform: none;
        }
      }
    }
    &[data-variant="discrete-border"] {
      /* The border is the whole point of this variant: it is absent at rest
         and drawn on hover, so only the resting color goes transparent — the
         hover one keeps the @layer formula, now mixed from whatever
         borderColor the caller gave. A resolved value, not a default: it has
         to beat the unlayered resolution at the top of this rule. */
      --x-button-border-color: transparent;

      &[data-hover] {
        --x-button-border-color: var(--button-border-color-hover);
      }
      &[data-readonly],
      &[data-disabled] {
        --x-button-border-color: transparent;
      }
    }
    /* Last word on the shrink, over whatever the variant decided: the variant
       guesses from how the button is drawn, and that guess is wrong as soon as
       the content is a box of its own — a discrete button holding a filled
       pill reads as a button being pressed, not as its content flinching. */
    &[data-press-effect="scale"][data-pressed] {
      .navi_button_content {
        transform: scale(0.9);
      }
    }
    &[data-press-effect="none"][data-pressed] {
      .navi_button_content {
        transform: none;
      }
    }

    &[data-icon] {
      /* A width/height the caller gave it is a target area: the icon belongs
         in its middle, whatever the padding. Defaults the alignX/alignY props
         override; the content frame inherits both. */
      align-items: center;
      justify-content: center;
    }
  }
`;

export const ButtonUI = (props) => {
  import.meta.css = css;
  const {
    ref,

    // href/link
    href,
    target,
    rel,
    replace,
    asReturn,
    open,
    document: isDocument,
    routeTransition,
    pressableDuringRouteTransition,
    prefetch = true,

    // visual
    variant,
    pressEffect,
    icon,
    hitArea,
    cta,
    spacing,
    contentDisplay,
    // Who draws the loading outline. Left unsaid, the button does; "custom"
    // says someone else does — a button that is one half of a bigger control:
    // what is busy is the control, and the outline belongs around the whole
    // of it (see split_button.jsx).
    loadingOutline,
    badge,
    badgeLabel,
  } = props;
  const badgeLabelling = resolveBadgeLabel({
    badge,
    badgeLabel,
    ariaLabel: props["aria-label"],
  });
  const [
    buttonControlRootProps,
    buttonControlHostProps,
    controlChildrenWrapperProps,
  ] = useControlProps(props, {
    controlType: "button",
  });
  const { basePseudoState, children } = buttonControlHostProps;
  const loading = basePseudoState[":-navi-loading"];

  // Where the href leads next to the page one is on (the target, the rel, the
  // current state) is resolved above, by ButtonHrefResolver.
  const as = href === undefined ? "button" : "a";
  // What `data-href-current` paints, said to assistive tech as a link says it.
  const ariaCurrent =
    as === "a" && props.pseudoState?.[":-navi-href-current"]
      ? "page"
      : undefined;

  // Worn as an attribute, like a link's (see link_replace.js): read off the
  // anchor by the click handler, off the source by --navi-nav-to.
  const replaceRequest = replace ? { [LINK_REPLACE_ATTRIBUTE]: "" } : null;
  // The same for a push that is a return (see link_return.js), and for a page
  // reached with one of its popups open (see link_open.js).
  const returnRequest = asReturn ? { [LINK_RETURN_ATTRIBUTE]: "" } : null;
  const openRequest =
    open === undefined ? null : { [LINK_OPEN_ATTRIBUTE]: JSON.stringify(open) };

  // And this one says the address is another document of this origin, so the
  // press is the browser's (see link_document.js).
  const documentRequest = isDocument ? { [LINK_DOCUMENT_ATTRIBUTE]: "" } : null;

  // What this press asks of a route transition (see
  // route_transition_request.js): read off the anchor by the navigation, off
  // the source by --navi-nav-to.
  const routeTransitionRequest = writeRouteTransitionRequest(routeTransition);

  // Worn as an attribute too, and read at the document by whoever catches the
  // press a movement would have swallowed (see transition_press.js).
  const pressableRequest = pressableDuringRouteTransition
    ? { [PRESSABLE_ATTRIBUTE]: "" }
    : null;

  const visualSelector = ".navi_button_content";
  // Nothing to prefetch on the way to another document: the routes do not
  // lead there.
  usePreloadOnIntent(ref, href, isDocument ? false : prefetch);
  // A press the button refuses opens nothing: nothing to ask ahead for.
  const refusesPress =
    basePseudoState[":read-only"] || basePseudoState[":disabled"] || loading;
  usePreloadOpeningOnPress(ref, props.command, prefetch && !refusesPress);

  return (
    <Box
      inline
      block
      // An icon is laid out as a box rather than on a line of text that is not
      // there, which is also what makes alignX/alignY place it. Before the
      // caller's props, so their own flex direction wins.
      flex={icon ? "x" : undefined}
      aria-current={ariaCurrent}
      {...buttonControlRootProps}
      {...buttonControlHostProps}
      // eslint-disable-next-line react/no-children-prop
      children={undefined}
      // All button are forced to type="button" as a way to avoid form submission which
      // should always go through --navi-send command instead
      // without having to call preventDefault() on button clicks
      type="button"
      spacing={undefined}
      contentDisplay={undefined}
      hitArea={undefined}
      cta={undefined}
      pressEffect={undefined}
      loadingOutline={undefined}
      badge={undefined}
      badgeLabel={undefined}
      {...(badgeLabelling.ariaLabel
        ? { "aria-label": badgeLabelling.ariaLabel }
        : null)}
      ref={ref}
      as={as}
      href={href}
      target={target}
      rel={rel}
      replace={undefined}
      {...replaceRequest}
      asReturn={undefined}
      {...returnRequest}
      open={undefined}
      {...openRequest}
      document={undefined}
      {...documentRequest}
      routeTransition={undefined}
      {...routeTransitionRequest}
      pressableDuringRouteTransition={undefined}
      {...pressableRequest}
      prefetch={undefined}
      // Respond with the JS prop value directly so callers (e.g. resolveCommandValue)
      // get the original type instead of the DOM-coerced string (e.g. "[object Object]").
      onnavi_get_value={(e) => {
        e.detail.respondWith(props.value);
      }}
      // Same for what a command is about, when it is not the button's value
      // (see resolveCommandValue).
      onnavi_get_command_value={(e) => {
        e.detail.respondWith(props["command-value"]);
      }}
      onContextMenu={(e) => {
        if (as === "a") {
          // For link we keep context menu to allow "open in new tab" and other browser features
          return;
        }
        if (e.pointerType !== "touch") {
          // right click is allowed
          return;
        }
        // Suppress the native context menu triggered by long-press on touch devices.
        // Buttons have no meaningful context menu (no text to copy/paste/search),
        // and the long-press visual state would get stuck if we let the menu open.
        // Note: e.button === -1 is equivalent — it means no physical button triggered
        // the event, i.e. it was synthesized from a long-press gesture (right-click gives e.button === 2).
        e.preventDefault();
      }}
      data-variant={variant}
      data-content-display={contentDisplay}
      data-press-effect={pressEffect}
      data-icon={icon ? "" : undefined}
      data-cta={cta ? "" : undefined}
      data-background-color={
        props.backgroundColor === undefined ? undefined : ""
      }
      data-callout-arrow-x="center"
      // style management
      baseClassName="navi_button"
      styleCSSVars={ButtonStyleCSSVars}
      pseudoClasses={ButtonPseudoClasses}
      pseudoElements={ButtonPseudoElements}
      visualSelector={visualSelector}
      hasChildUsingForwardedProps
    >
      <LoadingOutline
        loading={loadingOutline === "custom" ? false : loading}
        inset={-1}
        color="var(--button-loader-color)"
      />
      {hitArea ? (
        // Before the frame, which is positioned too: what the button holds
        // stays above it.
        <span
          className="navi_button_hit_area"
          style={{ inset: insetFromHitArea(hitArea) }}
        />
      ) : null}
      <ControlChildrenWrapper {...controlChildrenWrapperProps}>
        <ButtonContent
          spacing={spacing}
          contentDisplay={contentDisplay}
          // The frame lays the children out in the button's flow: told so, a
          // `spacing` is its gap rather than a space one line tall. Not without
          // a frame: the button's box lays them out then.
          flex={
            contentDisplay === "contents"
              ? undefined
              : (props.flex ?? (icon ? "x" : undefined))
          }
          badge={badge}
          badgeLabelElement={badgeLabelling.labelElement}
        >
          {children}
        </ButtonContent>
      </ControlChildrenWrapper>
    </Box>
  );
};
// The sides are negated one by one: css cannot negate a shorthand. A bare 0 is
// a number to calc(), not a length, and would void the whole inset.
const insetFromHitArea = (hitArea) => {
  if (typeof hitArea === "number") {
    return `${-hitArea}px`;
  }
  return splitSides(hitArea)
    .map((side) => (side === "0" ? "0" : `calc(-1 * ${side})`))
    .join(" ");
};
// The frame the button draws around its children. Its display is written
// inline because it is the one thing about this element that must not be
// guessed from a stylesheet: it follows the button's own, and the caller is the
// only one who can say otherwise (contentDisplay, "contents" above all).
const ButtonContent = ({
  spacing,
  contentDisplay = "inherit",
  flex,
  badge,
  badgeLabelElement,
  children,
}) => {
  const boxForwardedProps = useContext(BoxForwardedPropsContext);
  return (
    <Text
      {...boxForwardedProps}
      display={contentDisplay}
      flex={flex}
      spacing={spacing}
      className="navi_button_content"
      // On the frame, which is positioned: its corner is the button's visible
      // one. Under contentDisplay="contents" the frame has no box, and the
      // button itself is what the mark is placed against.
      childrenOutsideFlow={
        badge ? (
          <>
            <BadgeMark badge={badge} />
            {badgeLabelElement}
          </>
        ) : null
      }
    >
      {children}
      <ButtonShadow />
    </Text>
  );
};
const ButtonStyleCSSVars = {
  "outlineWidth": "--button-outline-width",
  "borderWidth": "--button-border-width",
  "borderRadius": "--button-border-radius",
  "border": "--button-border",
  "paddingX": "--button-padding-x",
  "paddingY": "--button-padding-y",
  "paddingTop": "--button-padding-top",
  "paddingRight": "--button-padding-right",
  "paddingBottom": "--button-padding-bottom",
  "paddingLeft": "--button-padding-left",
  "borderColor": "--button-border-color",
  "background": "--button-background",
  "backgroundColor": "--button-background-color",
  "color": "--button-color",
  ":hover": {
    backgroundColor: "--button-background-color-hover",
    borderColor: "--button-border-color-hover",
    color: "--button-color-hover",
  },
  ":-navi-pressed": {
    borderColor: "--button-border-color-pressed",
  },
  ":-navi-href-current": {
    backgroundColor: "--button-background-color-current",
    borderColor: "--button-border-color-current",
    color: "--button-color-current",
  },
  ":-navi-applied": {
    backgroundColor: "--button-background-color-applied",
    borderColor: "--button-border-color-applied",
    color: "--button-color-applied",
  },
  ":read-only": {
    backgroundColor: "--button-background-color-readonly",
    borderColor: "--button-border-color-readonly",
    color: "--button-color-readonly",
  },
  ":disabled": {
    backgroundColor: "--button-background-color-disabled",
    borderColor: "--button-border-color-disabled",
    color: "--button-color-disabled",
  },
};
const ButtonPseudoClasses = [
  ":-navi-href-current",
  ":-navi-applied",
  ":hover",
  ":active",
  ":-navi-pressed",
  ":focus",
  ":focus-visible",
  ":read-only",
  ":disabled",
  ":-navi-loading",
];
const ButtonPseudoElements = ["::-navi-loader"];
const ButtonShadow = () => {
  return <span className="navi_button_shadow"></span>;
};
markAsOutsideTextFlow(ButtonShadow);
