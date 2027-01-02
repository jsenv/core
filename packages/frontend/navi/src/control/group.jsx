/**
 * A row or column of controls sharing one frame: the borders where two of them
 * meet are drawn once instead of twice, and only the outer corners stay
 * rounded. See docs/group.md.
 */

import { Box } from "@jsenv/navi/src/box/box.jsx";

const css = /* css */ `
  /* The seam of members that draw no border (--group-seam-width and
     --group-seam-color, read where they are set: on the group or around it).
     The member after a seam stands that far off, and its own shadow, shifted
     back by as much, fills the gap: a member's square corner on the seam side
     keeps the line straight, and the group's outer radii are the members' own.
     A rule offered back: a member painting a shadow of its own wins over it. */
  @layer navi {
    .navi_group:not([data-vertical])
      > :nth-child(n + 2 of :not([navi-out-of-flow])) {
      box-shadow: calc(var(--group-seam-width, 0px) * -1) 0 0 0
        var(--group-seam-color, transparent);
    }
    .navi_group[data-vertical] > :nth-child(n + 2 of :not([navi-out-of-flow])) {
      box-shadow: 0 calc(var(--group-seam-width, 0px) * -1) 0 0
        var(--group-seam-color, transparent);
    }

    /* The seam is asked of the members, not of what they hold: a group of
       bordered controls inside a member, or in the popup it opens, would take
       it for its own and stand its members apart. A member that is a group
       reads it on itself, and hands its own down. */
    .navi_group > :not(.navi_group) > * {
      --group-seam-width: initial;
      --group-seam-color: initial;
    }
  }

  .navi_group {
    --group-border-width: var(--navi-control-border-width);
    /* A seam reads the member's own --border-width, which a control declares
       on its root. A member that declares none would otherwise inherit one
       from around the group — the picker whose popup the group sits in — and
       take it for its own. */
    --border-width: initial;

    /* Two ways of asking for a square corner, and no selector ever reaching
       inside a member:
       - the property, on the member itself: a navi control declares the radius
         of its frame on its own root, and the inner element that draws that
         frame inherits it;
       - the custom property, which travels: a member can be an enrobage (a
         tooltip, a link) around the control that carries the frame, so the ask
         also goes down as --x-corner-*-radius, which a control reads as an
         override of its own radius. Private (the --x- prefix): navi's own
         controls answer it, an app never writes it. Whoever answers it also
         stops it (see .navi_button_content in button_ui.jsx), so a button
         deeper in — the clear cross in a picker's slot, the Save of a form in
         a popup the member opens — never mistakes itself for the seam.
       Both are asked of members only (see just below for what one is): the
       second one alone being reset by a popup would leave the first one
       reaching it. */

    /* What the group counts as a member — a child on its line, spelled
       :not([navi-out-of-flow]) here and at every seam below. Not every child
       is one. A popup renders inside its opener's own subtree — a Dialog
       written next to the Button that opens it lands as a child of the group
       itself, and brings its backdrop (and, for layer="local", its clip
       wrapper) along; a callout anchored on a <button> is mounted in that
       button's parent, which is the group too. All of them are out of flow:
       none is ever at a seam, and none is between two members either. Counted
       as members they take a corner meant for a real one — a dialog in the
       middle of a row comes out square — and, worse, they move the real ones:
       a row of one button plus the dialog it opens has no :only-child left, so
       the lone button squares the side it joins nothing on. Read off a marker
       the elements set themselves (see popover.jsx, dialog.jsx, callout.js)
       rather than named class by class here: a layout component knowing the
       private classes of every component that can open something is exactly
       what the corner claims above exist to avoid. */
    > *:not([navi-out-of-flow]) {
      /* Members overlap by the width of one border, so along each seam one of
         the two borders covers the other. Whichever member the user is on has
         to be the one on top: it is the one whose border changes color, and
         the one whose focus ring goes all the way around — half a ring, cut by
         the neighbour painted after it, is what this avoids. z-index needs a
         positioned element to mean anything, hence position: relative.
         Deliberately not paired with isolation: isolate — a stacking context
         here would also trap the layer="local" popup of a picker held in the
         group, which counts on its own band reaching the whole page (a popup in
         the top layer, the default, escapes any stacking context). What keeps
         these values from escaping is instead that everything they could reach
         is a band above them (see navi_z_indexes.js). */
      &:hover,
      &[data-hover] {
        position: relative;
        z-index: var(--navi-z-index-control-hovered);
      }

      /* Three spellings for one thing — the member showing a focus ring. Some
         controls take the focus on their own root (a button); others wrap a
         real input and draw the ring on their frame while the keyboard is held
         somewhere inside (a picker, a spin). The ring is what must not be
         sliced, so the member holding it is raised whether it wears the state
         itself or merely contains it. */
      &:focus-visible,
      &[data-focus-visible],
      &:has([data-focus-visible]) {
        position: relative;
        z-index: var(--navi-z-index-control-focused);
      }

      /* The member holding something open. Neither of the two above covers it:
         the click that opened the popup gives no focus ring, the focus itself
         left for the popup's content, and the pointer is free to travel to a
         neighbour — yet the member keeps the border color its open state gives
         it, and that border is exactly what the neighbour painted after it
         slices. Read as a state, not as a pseudo-class: :active only lasts as
         long as the button is held down, and while it is held :hover is true
         anyway, so it would add nothing here.

         :has, for the same reason as focus-visible above — the group member
         can be an enrobage around the control that expands — and reaching a
         popup held inline (a Popover with layer="local" renders inside its
         member) costs nothing: that popup only reads expanded while its own
         member is, which is the member this raises. A popup that is a child of
         the group itself wears aria-expanded too, and is not a member:
         position/z-index here would fight the placement it does its own way. */
      &[aria-expanded="true"],
      &:has([aria-expanded="true"]) {
        position: relative;
        z-index: var(--navi-z-index-control-expanded);
      }
    }

    /* Where two members meet: every member but the first has one before it,
       every member but the last one after it, counted among members only (the
       child list holds more, see above). A group of one — or of one member and
       the popup it opens — matches neither rule and keeps its own radius.
       Counted and never spelled "a member ~ a member": a sibling rule universal
       on both sides makes Chrome restyle everything under the group at each
       element inserted there, an open popup's whole content included. */

    /* Horizontal (default) */
    &:not([data-vertical]) {
      /* A member with a member before it: its left corners are on that seam,
         and it is the one pulled back so the two borders there become one
         line — same relationship, so the same rule. A seam width says the
         members draw no border: there is nothing to cover, they stand that
         far apart and the line fills the gap. */
      > :nth-child(n + 2 of :not([navi-out-of-flow])) {
        margin-left: var(
          --group-seam-width,
          calc(-1 * var(--border-width, var(--group-border-width)))
        );

        --x-corner-top-left-radius: 0;
        --x-corner-bottom-left-radius: 0;

        border-top-left-radius: 0 !important;
        border-bottom-left-radius: 0 !important;
      }

      /* A member with a member after it: its right corners are on that seam. */
      > :nth-last-child(n + 2 of :not([navi-out-of-flow])) {
        --x-corner-top-right-radius: 0;
        --x-corner-bottom-right-radius: 0;

        border-top-right-radius: 0 !important;
        border-bottom-right-radius: 0 !important;
      }
    }

    /* Vertical */
    &[data-vertical] {
      /* A member with a member above it — see the horizontal block's own
         comments, this is the same thing turned a quarter. */
      > :nth-child(n + 2 of :not([navi-out-of-flow])) {
        margin-top: var(
          --group-seam-width,
          calc(-1 * var(--border-width, var(--group-border-width)))
        );

        --x-corner-top-left-radius: 0;
        --x-corner-top-right-radius: 0;

        border-top-left-radius: 0 !important;
        border-top-right-radius: 0 !important;
      }

      /* A member with a member below it. */
      > :nth-last-child(n + 2 of :not([navi-out-of-flow])) {
        --x-corner-bottom-right-radius: 0;
        --x-corner-bottom-left-radius: 0;

        border-bottom-right-radius: 0 !important;
        border-bottom-left-radius: 0 !important;
      }
    }
  }
`;

const GROUP_STYLE_CSS_VARS = {
  seamColor: ["--group-seam-color", "color"],
  seamWidth: ["--group-seam-width", "borderWidth"],
};

/**
 * @type {import("preact").FunctionComponent<{
 *   row?: boolean,
 *   vertical?: boolean,
 *   seamColor?: string,
 *   seamWidth?: number | string,
 *   [key: string]: any,
 * }>}
 * @param {string} [seamColor] The line between two members that draw no border
 *   (a borderless SplitButton, two bare halves): the members stand
 *   `seamWidth` apart and the gap is painted this colour. Members with a border
 *   need none, their shared border is the seam. CSS: `--group-seam-color`.
 * @param {number|string} [seamWidth=1] How thick that line is, once
 *   `seamColor` is given. CSS: `--group-seam-width`.
 */
export const Group = ({
  children,
  row,
  vertical = row,
  seamColor,
  seamWidth = seamColor === undefined ? undefined : 1,
  ...props
}) => {
  import.meta.css = css;

  return (
    <Box
      baseClassName="navi_group"
      styleCSSVars={GROUP_STYLE_CSS_VARS}
      seamColor={seamColor}
      seamWidth={seamWidth}
      data-vertical={vertical ? "" : undefined}
      /* A group draws one frame around its members, so they must share their
         top and bottom edges. A block box lays them out inline, where they
         align on baselines instead: a member whose content carries no text —
         the swatch of a color picker — has no baseline of its own, the one
         synthesized from its bottom edge does not land where its neighbours'
         text does, and the member rides a few pixels off, slicing the frame.
         Flex aligns the edges, in both directions. */
      flex={vertical ? "y" : "x"}
      {...props}
    >
      {children}
    </Box>
  );
};
