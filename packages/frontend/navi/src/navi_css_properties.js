/**
 * Every custom property navi registers (`@property`) for the components whose
 * sheet is adopted when they first render.
 *
 * Registering a property makes the browser restyle the whole document, whoever
 * reads the property. Written in the sheet of the component, that is paid in
 * the middle of the page's life, each time a component shows for the first
 * time: a popup opening, a page being navigated to. Here, it is adopted with
 * the tokens, before anything is rendered.
 *
 * So a property a component registers goes here, its rules staying with the
 * component. The exception is a module that assigns its css as it is imported
 * (layout/safe_area.js, control/interaction/interaction_press.js).
 *
 * `syntax: "*"` keeps a property untyped: var() substitutes it as it does an
 * unregistered one, fallback included. Those are registered only to stop being
 * inherited.
 */

const css = /* css */ `
  /* ---- Popups: popup_css.js, dialog.jsx, popover.jsx ---- */

  /* Not inherited: what the placement writes on a popup (applyNewPosition in
     @jsenv/dom) and what the popup derives from it are read by the popup
     alone, for its own size and cut. Inherited, every element of its content
     carries a copy, and each placement restyles all of them before the first
     frame. A popup nested in another also stops reading the outer one's values
     where its own are unset. */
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

  /* Not inherited: each is written on the dialog or the popover, or derived
     there — by its placement (the anchor box included), by its opening (the
     stack order, which the backdrop gets a copy of) or from the
     minWidth/maxWidth/minHeight/maxHeight props — and read by it alone.
     Inherited, a popup nested in this one would also open at this one's
     size. */
  @property --anchor-width {
    syntax: "*";
    inherits: false;
  }
  @property --anchor-height {
    syntax: "*";
    inherits: false;
  }
  @property --anchor-inner-width {
    syntax: "*";
    inherits: false;
  }
  @property --anchor-inner-height {
    syntax: "*";
    inherits: false;
  }
  @property --dialog-stack-order {
    syntax: "*";
    inherits: false;
  }
  @property --dialog-min-width {
    syntax: "*";
    inherits: false;
  }
  @property --dialog-max-width {
    syntax: "*";
    inherits: false;
  }
  @property --dialog-min-height {
    syntax: "*";
    inherits: false;
  }
  @property --dialog-max-height {
    syntax: "*";
    inherits: false;
  }
  @property --x-dialog-container-spacing {
    syntax: "*";
    inherits: false;
  }
  @property --dialog-maxmax-width {
    syntax: "*";
    inherits: false;
  }
  @property --dialog-maxmax-height {
    syntax: "*";
    inherits: false;
  }
  @property --x-dialog-max-width {
    syntax: "*";
    inherits: false;
  }
  @property --x-dialog-max-height {
    syntax: "*";
    inherits: false;
  }
  @property --popover-stack-order {
    syntax: "*";
    inherits: false;
  }
  @property --popover-min-width {
    syntax: "*";
    inherits: false;
  }
  @property --popover-max-width {
    syntax: "*";
    inherits: false;
  }
  @property --popover-min-height {
    syntax: "*";
    inherits: false;
  }
  @property --popover-max-height {
    syntax: "*";
    inherits: false;
  }
  @property --popover-maxmax-height {
    syntax: "*";
    inherits: false;
  }
  @property --x-popover-max-width {
    syntax: "*";
    inherits: false;
  }
  @property --x-popover-max-height {
    syntax: "*";
    inherits: false;
  }

  /* ---- popup_group.jsx ---- */

  /* Not inherited: written on the group by its engagement (writePlacement)
     and read by the group alone — inherited, every write would restyle all it
     holds, on every scroll it follows. */
  @property --x-popup-group-top {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-group-left {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-group-width {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-group-height {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-group-padding {
    syntax: "*";
    inherits: false;
  }
  @property --x-popup-group-clip {
    syntax: "*";
    inherits: false;
  }

  /* ---- bottom_sheet.jsx ---- */

  /* Not inherited: each is written on the box that reads it, the sheet or a
     body. Inherited, a sheet opening, collapsing or let go would restyle every
     element it holds. */
  @property --x-bottom-sheet-height {
    syntax: "*";
    inherits: false;
  }
  @property --x-bottom-sheet-max-height {
    syntax: "*";
    inherits: false;
  }
  @property --x-bottom-sheet-collapsed-height {
    syntax: "*";
    inherits: false;
  }
  @property --x-bottom-sheet-body-grab-height {
    syntax: "*";
    inherits: false;
  }

  /* ---- slide_container.jsx ---- */

  /* Where the picture stands relative to the slide that is current, in boxes
     (see paintTravelProgress). Declared, so that it is a NUMBER the browser can
     interpolate: the trait an indicator draws has to travel with the slides,
     and an undeclared custom property only ever jumps from one value to the
     next. Inherited, so what a follower draws inside itself can read it, and 0
     by default — at rest there is nothing to lean towards. On the box itself it
     reaches its own pseudo-elements and its track, and stops at the slides (see
     [data-slide] there): what draws the travel is outside the slides. */
  @property --slide-travel-progress {
    syntax: "<number>";
    inherits: true;
    initial-value: 0;
  }

  /* ---- step_list.jsx, meter.jsx ---- */

  /* Typed so that the edge of the fill can be transitioned: a mask's gradient
     does not interpolate, a length does. */
  @property --x-step-list-fill-end {
    syntax: "<length>";
    inherits: false;
    initial-value: 0px;
  }
  @property --x-meter-fill-end {
    syntax: "<length-percentage>";
    inherits: false;
    initial-value: 0px;
  }

  /* ---- route_transition.jsx, transition_window.js ---- */

  /* The values a type of transition publishes: the only ones declared on the
     root rather than on ::view-transition, because JS reads them there (the
     covered page, the keyframes the furniture travels by — see
     transition_furniture.js), and an application's own type publishes them
     there too. Not inherited, though: a value every element inherits, changed
     on the root, restyles the whole document — and these change as the movement
     starts, in the frame the browser photographs the page being left. The
     pictures that play the keyframes take them explicitly; the covered page is
     read by JS alone. */
  @property --navi-route-transition-leave {
    syntax: "*";
    inherits: false;
  }
  @property --navi-route-transition-enter {
    syntax: "*";
    inherits: false;
  }
  @property --navi-route-transition-covered {
    syntax: "*";
    inherits: false;
  }

  @property --navi-transition-cover-top {
    syntax: "<length>";
    inherits: true;
    initial-value: 0px;
  }
  @property --navi-transition-cover-right {
    syntax: "<length>";
    inherits: true;
    initial-value: 0px;
  }
  @property --navi-transition-cover-bottom {
    syntax: "<length>";
    inherits: true;
    initial-value: 0px;
  }
  @property --navi-transition-cover-left {
    syntax: "<length>";
    inherits: true;
    initial-value: 0px;
  }

  /* ---- route_travel.jsx ---- */

  /* Written on what reads them (pinPanes, holdRowAt), not on the row: inherited,
     they would restyle every element of the pages as a movement begins. */
  @property --navi-route-row-pin {
    syntax: "*";
    inherits: false;
  }
  @property --navi-route-row-landing {
    syntax: "*";
    inherits: false;
  }
  @property --navi-route-row-stand {
    syntax: "*";
    inherits: false;
  }

  /* The column a page stands in, written by two hands on two properties: the row
     at rest says where a page belongs (writeRowAtRest), a travel where it stands
     while it plays (travelRowTo). The movement over, the travel's goes, and the
     row is set out again around the page it rests on. */
  @property --navi-route-row-column {
    syntax: "*";
    inherits: false;
  }
  @property --navi-route-row-travel-column {
    syntax: "*";
    inherits: false;
  }

  /* ---- list.jsx ---- */

  /* The height of a group's sticky label, written on the group once it is
     measured — as the group mounts — and read by the group's items alone (their
     scroll-margin). Inherited, it would be taken by every element in the group,
     and writing it would restyle all of them: a list's worth of items and
     everything inside each. Handed down the two levels that lead to the items
     instead. */
  @property --list-group-label-height {
    syntax: "<length>";
    inherits: false;
    initial-value: 0px;
  }

  /* ---- picker.jsx ---- */

  /* The font size of what holds a picker, as a length: registered, the 1em
     picker.jsx gives it computes to the pixels of the element it is declared
     on — the picker's container — and reaches the popup as that, past the size
     the picker sets for its own trigger (see .navi_picker_content). */
  @property --navi-picker-container-font-size {
    syntax: "<length>";
    inherits: true;
    initial-value: 16px;
  }

  /* ---- edge_fade.js ---- */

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
`;
import.meta.css = css;
